// Joins a phone's WebSocket to its computer's and forwards the encrypted frames between them. It knows who may be joined and
// how much goes through, never what. docs/cloud/protocol.md describes the messages, docs/cloud/threat-model.md what this has to
// withstand. Everything is in memory: when the relay restarts, both ends connect again and the computers say anew who
// may reach them.
import crypto from "node:crypto";
import http from "node:http";
import { WebSocketServer } from "ws";
import { Admission } from "./admission.mjs";
import { addressKey, Bucket, clientAddress, isNobodys, networkOf, strangerJSON } from "./limits.mjs";
import { Metrics } from "./metrics.mjs";

export const PROTOCOL = "slash-rc.v1";
export const CLOSE = { DONE: 1000, RESTART: 1001, BUSY: 1013, BAD: 4400, WHO: 4401, SHUT: 4403, AWAY: 4404, SLOW: 4408, REPLACED: 4409, LIMIT: 4429, TAKEN: 4430 };
const WHY = { DAY: "day", CALLS: "calls" }; // which limit, for a phone that the computer lets in: until midnight UTC, or for a moment

const FRAME = 65535; // the longest message of any kind
const TALK = 4096; // the longest one meant for the relay itself
const EACH = 64; // bytes every frame counts for on top of its own, so that a flood of tiny ones isn't free
// Calls that a computer gets, a second and at once. Each key that may reach it has an equal share of OWN that nobody else can use up, and all of them have the
// rest. Together that has to stay below what slash-rc on a computer takes from a relay (`told` in lib/cloud/host.mjs), and older versions take 20, then one a second.
// A call that comes too early waits for its share instead of being refused, for a phone that loses the line twice in a row isn't one that means harm. Phones wait 15
// seconds at most to be let in, so there is time left for the computer.
const OWN = [0.8, 16], REST = [0.1, 2], HOLD_MS = 12e3;
const LIGHT = [1024, 16 * 1024]; // a second, and at once: whoever sends less than this never waits for the shared budget
const ID = /^[A-Za-z0-9_-]{22}$/, KEY = /^[A-Za-z0-9_-]{43}$/, SIG = /^[A-Za-z0-9_-]{86}$/;
const PHONES = new Set(["phone", "pair"]), COMPUTERS = new Set(["host", "link"]);

const is = (re, v) => typeof v === "string" && re.test(v);
const isKey = (v) => is(KEY, v) && Buffer.from(v, "base64url").toString("base64url") === v; // one spelling per key
const newId = () => crypto.randomBytes(16).toString("base64url");
const now = () => performance.now();
const today = () => Math.floor(Date.now() / 86400e3);

// A computer's room is named after its key, so only the holder of that key can open it.
export const roomOf = (key) => crypto.createHash("sha256").update("slash-rc room v1\0").update(Buffer.from(key, "base64url")).digest().subarray(0, 16).toString("base64url");

// What a client signs: good for one connection, to one relay, in one role.
const signed = (host, nonce, { as, room, c = "" }) => Buffer.from(["slash-rc relay v1", as, host, room, nonce, c].join("\0"));

export class Relay {
  constructor(config, { log = () => {} } = {}) {
    const L = config.limits;
    Object.assign(this, { config, L, log, draining: false });
    this.conns = new Set();
    this.unknown = 0; // connections that haven't signed in yet
    this.rooms = new Map(); // room id -> room
    this.addresses = new Map(); // address -> { open, fresh }
    this.usage = new Map(); // invite, room or network -> bytes forwarded today, the latest last
    this.day = today();
    this.budget = new Bucket(L.BYTES_PER_SEC, L.BURST_BYTES);
    this.queue = []; // senders waiting for that budget, first come first served
    this.buffered = 0; // bytes accepted and not yet passed on to the network
    this.metrics = new Metrics();
    this.metrics.gauge("connections", () => this.conns.size);
    this.metrics.gauge("rooms", () => this.rooms.size);
    this.metrics.gauge("pipes", () => [...this.conns].filter((c) => c.role === "link" && c.peer).length);
    this.metrics.gauge("buffered_bytes", () => this.buffered);
    this.admission = new Admission({ file: config.admissionFile, inviteKey: config.inviteKey, everyMs: config.admissionMs, log });
    this.admission.onChange = () => this.enforce();

    this.wss = new WebSocketServer({ noServer: true, clientTracking: false, maxPayload: FRAME, maxFragments: 64, perMessageDeflate: false, handleProtocols: () => PROTOCOL, closeTimeout: 5000 });
    this.server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 5000, requestTimeout: 5000, keepAliveTimeout: 1000, connectionsCheckingInterval: 1000 }, (req, res) => {
      res.writeHead(404, { "content-type": "text/plain", "cache-control": "no-store", connection: "close" }).end("Not found\n");
    });
    this.server.maxConnections = L.CONNECTIONS + 100;
    this.server.on("upgrade", (req, socket, head) => this.upgrade(req, socket, head));
    this.admin = http.createServer((req, res) => {
      const [status, text] = req.url === "/healthz" ? [200, "ok\n"] : req.url === "/readyz" ? (this.draining ? [503, "draining\n"] : [200, "ok\n"]) : req.url === "/metrics" ? [200, this.metrics.text()] : [404, "Not found\n"];
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end(text);
    });
    this.ticker = setInterval(() => this.tick(), 1000);
  }

  async listen() {
    const { bind, port, adminPort } = this.config;
    for (const [server, at] of [[this.server, port], [this.admin, adminPort]]) await new Promise((resolve, reject) => server.once("error", reject).listen(at, bind, resolve));
    return { port: this.server.address().port, adminPort: this.admin.address().port };
  }

  // ---------------------------------------------------------------- coming in

  upgrade(req, socket, head) {
    socket.on("error", () => {});
    const refuse = (status, why, wait = 0) => {
      this.metrics.add("refused_total", 1, `why="${why}"`);
      socket.setTimeout(2000, () => socket.destroy());
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n${wait ? `Retry-After: ${wait}\r\n` : ""}\r\n`);
    };
    const { host, origin } = req.headers;
    if (req.method !== "GET" || req.url !== "/v1") return refuse("404 Not Found", "path");
    if (host !== this.config.host) return refuse("421 Misdirected Request", "host");
    if (origin !== undefined && origin !== this.config.origin) return refuse("403 Forbidden", "origin");
    if (!String(req.headers["sec-websocket-protocol"] || "").split(",").some((p) => p.trim() === PROTOCOL)) return refuse("400 Bad Request", "protocol");
    if (this.draining) return refuse("503 Service Unavailable", "draining", 5);
    const address = addressKey(clientAddress(req, this.config));
    if (!this.welcome(address)) return refuse("429 Too Many Requests", "address", 30);
    if (this.conns.size >= this.L.CONNECTIONS || this.buffered > this.L.BUFFERS_BYTES) return refuse("503 Service Unavailable", "busy", 15);
    if (this.unknown >= this.L.UNKNOWN) this.makeRoom();
    this.wss.handleUpgrade(req, socket, head, (ws) => this.accept(ws, origin !== undefined, address));
  }

  // Every place for connections that haven't signed in is taken. Signing in takes a moment, so this is a flood: the network that
  // holds the most of them gives up its oldest. Otherwise one stranger with many addresses could keep everybody out.
  makeRoom() {
    const networks = new Map();
    for (const c of this.conns) if (c.state === "new") networks.set(networkOf(c.address), [...(networks.get(networkOf(c.address)) || []), c]);
    const [oldest] = [...networks.values()].reduce((a, b) => (b.length > a.length ? b : a), []);
    if (!oldest) return;
    this.close(oldest, CLOSE.BUSY);
    oldest.ws.terminate(); // no waiting for its goodbye
  }

  welcome(address) {
    const { CONNECTIONS_PER_ADDRESS: most, NEW_PER_ADDRESS_PER_MIN: perMin } = this.L;
    let a = this.addresses.get(address);
    if (!a) this.addresses.set(address, (a = { open: 0, fresh: new Bucket((perMin || 1) / 60, perMin || 1) }));
    if (most && a.open >= most) return false;
    if (!perMin) return true;
    if (a.fresh.wait() > 0 || a.fresh.left < 1) return false;
    a.fresh.take(1);
    return true;
  }

  accept(ws, browser, address) {
    const c = { ws, browser, address, state: "new", role: null, room: null, key: "", call: "", nonce: crypto.randomBytes(24).toString("base64url"), control: new Bucket(2, 30), light: new Bucket(...LIGHT), peer: null, holds: new Set(), pending: 0, moved: 0, slowSince: 0, heard: now(), missed: 0, pingAt: now() + this.L.PING_MS };
    this.conns.add(c);
    this.unknown++;
    this.addresses.get(address).open++;
    c.timer = setTimeout(() => this.close(c, CLOSE.WHO), this.L.SIGN_IN_MS);
    ws.on("message", (data, binary) => this.message(c, data, binary));
    // Pings are the relay's to send, and each gets one answer. A flood of either would be work, and memory, no budget counts.
    const control = () => c.control.take(1) > 0 && ws.terminate();
    ws.on("pong", () => { c.missed = 0; control(); });
    ws.on("ping", control);
    ws.on("error", () => {}); // a message that breaks the rules of WebSocket itself; ws closes the connection
    ws.on("close", () => this.gone(c));
    this.say(c, { t: "hello", v: 1, n: c.nonce });
  }

  say(c, message) {
    c.ws.send(JSON.stringify(message));
  }

  message(c, data, binary) {
    if (c.state === "over") return;
    c.heard = now();
    if (c.state === "joined") return binary ? this.forward(c, data) : this.close(c, CLOSE.BAD);
    if (binary || data.length > TALK) return this.close(c, CLOSE.BAD);
    let m;
    try { m = strangerJSON(data.toString("utf8")); } catch { /* not JSON, or none of ours */ }
    if (!m || typeof m !== "object") return this.close(c, CLOSE.BAD);
    if (c.state === "new") return this.signIn(c, m);
    if (c.role === "host") return this.told(c, m);
    this.close(c, CLOSE.BAD); // the others have nothing to say until they're joined
  }

  signIn(c, m) {
    if (m.t !== "auth" || !(PHONES.has(m.as) || COMPUTERS.has(m.as)) || !is(ID, m.room) || !isKey(m.key) || !is(SIG, m.sig) || (m.as === "link" ? !is(ID, m.c) : m.c !== undefined)) return this.close(c, CLOSE.BAD);
    let good = c.browser === PHONES.has(m.as) && (PHONES.has(m.as) || roomOf(m.key) === m.room) && !isNobodys(m.key);
    try {
      good &&= crypto.verify(null, signed(this.config.host, c.nonce, m), crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: m.key }, format: "jwk" }), Buffer.from(m.sig, "base64url"));
    } catch {
      good = false;
    }
    if (!good) return this.close(c, CLOSE.WHO);
    clearTimeout(c.timer);
    this.unknown--;
    Object.assign(c, { role: m.as, key: m.key, state: "in" });
    if (m.as === "host") return this.openRoom(c, m);
    if (m.as === "link") return this.pickUp(c, m);
    this.knock(c, m);
  }

  // ---------------------------------------------------------------- computers

  openRoom(c, { room, invite }) {
    const had = this.rooms.get(room), most = this.L.COMPUTERS_PER_NETWORK;
    const count = (what, value) => [...this.rooms.values()].filter((r) => r[what] === value).length;
    let { ticket = null, until = 0 } = had || {};
    // Where anybody gets in, new keys cost nothing. So what one party may have goes by the network it comes from.
    const network = this.admission.mode === "open" && most ? networkOf(c.address) : null;
    if (had) this.endRoom(had, CLOSE.REPLACED); // the same computer again: its old connection is dead, or about to be
    else {
      const a = this.admission.check(invite, this.rooms.size, (id) => count("ticket", id));
      if (!a.ok) return this.close(c, a.full ? CLOSE.BUSY : a.taken ? CLOSE.TAKEN : CLOSE.SHUT);
      if (network && count("network", network) >= most) return this.close(c, CLOSE.TAKEN);
      ({ invite: ticket, until } = a);
    }
    this.metrics.add("computers_total", 1, `how="${had ? "back" : "new"}"`);
    const r = { id: room, host: c, ticket, until, network, conns: new Set([c]), known: had?.known || new Set(), phones: new Set(), pair: null, calls: new Map(), budget: new Bucket(this.L.ROOM_BYTES_PER_SEC, this.L.ROOM_BURST_BYTES), talk: new Bucket(5, 30), own: had?.own || new Map(), rest: had?.rest || new Bucket(...REST) };
    this.rooms.set(room, r);
    c.room = r;
    this.say(c, { t: "ok", phones: this.L.PHONES_PER_ROOM });
  }

  // What a computer tells the relay: who may reach it, and that it won't take a call.
  told(c, m) {
    const r = c.room;
    if (r.talk.take(1) > 0) return this.close(c, CLOSE.LIMIT);
    if (m.t === "drop" && is(ID, m.c)) {
      const phone = r.calls.get(m.c);
      if (phone) this.close(phone, CLOSE.AWAY);
      return;
    }
    const { seq, phones, pair } = m;
    const fine = m.t === "acl" && Number.isSafeInteger(seq) && Array.isArray(phones) && phones.length <= this.L.PHONES_PER_ROOM && phones.every(isKey)
      && (pair === null || (pair && isKey(pair.key) && Number.isSafeInteger(pair.ttl) && pair.ttl > 0 && pair.ttl <= 900));
    if (!fine) return this.close(c, CLOSE.BAD);
    if (pair && pair.key !== r.pair?.key) this.metrics.add("pairing_codes_total");
    if (r.pair && phones.some((k) => !r.phones.has(k))) this.metrics.add("paired_total");
    r.phones = new Set(phones);
    r.pair = pair ? { key: pair.key, until: now() + pair.ttl * 1000 } : null;
    const keys = [...new Set([...phones, ...(pair ? [pair.key] : [])])], share = [OWN[0] / keys.length, Math.max(1, OWN[1] / keys.length)];
    r.own = new Map(keys.map((k) => [k, r.own.get(k) || new Bucket(...share)]));
    for (const b of r.own.values()) b.resize(...share);
    // Whoever isn't on the list any more is cut off at once.
    for (const x of [...r.conns]) if ((x.role === "phone" && !r.phones.has(x.key)) || (x.role === "pair" && x.key !== r.pair?.key)) this.close(x, CLOSE.AWAY);
    this.say(c, { t: "ack", seq });
  }

  pickUp(c, { room, c: call }) {
    const r = this.rooms.get(room), phone = r?.calls.get(call);
    if (!phone) return this.close(c, CLOSE.AWAY);
    r.calls.delete(call);
    clearTimeout(phone.timer);
    r.conns.add(c);
    Object.assign(c, { room: r, peer: phone, state: "joined" });
    Object.assign(phone, { peer: c, state: "joined" });
    // "back" is a phone that was here before since its computer connected: how often connections break and mend.
    this.metrics.add("joined_total", 1, `how="${phone.role === "pair" ? "pairing" : r.known.has(phone.key) ? "back" : "new"}"`);
    if (phone.role === "phone") r.known.add(phone.key);
    this.say(c, { t: "ok" });
    for (const x of [c, phone]) this.say(x, { t: "open" });
  }

  endRoom(r, code) {
    if (this.rooms.get(r.id) === r) this.rooms.delete(r.id);
    for (const c of [...r.conns]) this.close(c, c === r.host ? code : c.role === "link" ? CLOSE.DONE : CLOSE.AWAY);
  }

  // ---------------------------------------------------------------- phones

  // One answer for a computer that isn't connected and for one that doesn't know this phone: trying teaches nothing.
  knock(c, { as, room }) {
    const r = this.rooms.get(room);
    if (!r || !(as === "phone" ? r.phones.has(c.key) : r.pair?.key === c.key && r.pair.until > now())) return this.close(c, CLOSE.AWAY);
    const same = [...r.conns].filter((x) => x.role === as && x.key === c.key);
    if (this.spent(r)) return this.close(c, CLOSE.LIMIT, WHY.DAY);
    if (as === "pair" && same.length >= 3) return this.close(c, CLOSE.LIMIT, WHY.CALLS);
    if (as === "phone") for (const x of same) this.close(x, CLOSE.REPLACED);
    c.room = r;
    r.conns.add(c);
    this.say(c, { t: "ok" });
    this.call(c, now() + HOLD_MS);
  }

  // Passes a call on to the computer, once there is one left for this key. Whoever calls again and again only waits, and that costs the others nothing.
  call(c, until) {
    const r = c.room, own = r.own.get(c.key);
    if (!own?.pay(1) && !r.rest.pay(1)) {
      const wait = Math.ceil(Math.min(own?.until(1) ?? Infinity, r.rest.until(1)));
      if (now() + wait > until) return this.close(c, CLOSE.LIMIT, WHY.CALLS);
      c.timer = setTimeout(() => this.call(c, until), wait);
      return;
    }
    c.call = newId();
    r.calls.set(c.call, c);
    c.timer = setTimeout(() => this.close(c, CLOSE.AWAY), this.L.PICKUP_MS);
    this.say(r.host, { t: "call", c: c.call, as: c.role, key: c.key });
  }

  // ---------------------------------------------------------------- frames

  // Passes one frame on, then settles what it cost. A sender that is ahead of a budget, or of its reader, isn't read from until
  // that is made up, which its own network connection then feels: nothing is dropped, and little is ever held here.
  forward(c, data) {
    const to = c.peer, r = c.room, n = data.length;
    this.buffered += n;
    to.pending += n;
    to.ws.send(data, { binary: true }, () => {
      if (!to.pending) return; // it has closed, and that was settled then
      this.buffered -= n;
      to.pending -= n;
      if (to.slowSince && to.ws.bufferedAmount <= this.L.BUFFER_BYTES / 4) {
        to.slowSince = 0;
        if (to.peer) this.release(to.peer, "slow");
      }
    });
    (to.role === "link" ? c : to).moved += n;
    this.metrics.add("forwarded_bytes_total", n, to.role === "link" ? 'to="computer"' : 'to="phone"');
    this.metrics.add("forwarded_frames_total", 1, to.role === "link" ? 'to="computer"' : 'to="phone"');
    if (this.spent(r, n)) return this.close(to.role === "link" ? c : to, CLOSE.LIMIT, WHY.DAY);
    if (r.budget.take(n + EACH) > 0 && !c.holds.has("room")) {
      this.hold(c, "room");
      // What had already come in when it was held is still passed on, and may have cost more than there was.
      const look = () => {
        const wait = r.budget.wait();
        if (wait > 0 && c.holds.has("room")) setTimeout(look, Math.min(wait, 60e3));
        else this.release(c, "room");
      };
      look();
    }
    // While the shared budget is overdrawn those who send a lot take turns, and an approval or a phone coming back goes ahead.
    if (this.budget.take(n + EACH) > 0 && c.light.take(n + EACH) > 0 && !c.holds.has("all")) {
      this.hold(c, "all");
      this.queue.push(c);
      this.pump();
    }
    if (to.ws.bufferedAmount > this.L.BUFFER_BYTES || this.buffered > this.L.BUFFERS_BYTES) {
      to.slowSince ||= now();
      this.hold(c, "slow");
    }
  }

  hold(c, why) {
    if (!c.holds.size) c.ws.pause();
    c.holds.add(why);
    this.metrics.add("held_total", 1, `why="${why}"`);
  }

  release(c, why) {
    if (!c.holds.delete(why) || c.holds.size) return;
    c.missed = 0; // it couldn't answer a ping meanwhile
    c.ws.resume();
  }

  // Lets senders go on in the order they came, a few at a time, as the shared budget allows.
  pump() {
    if (this.pumping || !this.queue.length) return;
    this.pumping = setTimeout(() => {
      this.pumping = null;
      if (this.budget.wait() === 0) for (const c of this.queue.splice(0, Math.ceil(this.queue.length / 8))) this.release(c, "all");
      this.pump();
    }, Math.max(5, Math.min(this.budget.wait(), 1000)));
  }

  // Counts what a room has passed on, and says whether its day's allowance is gone: its own or its invite's, and its network's, which is
  // as much as all the computers it may have.
  spent(r, more = 0) {
    const day = this.L.ROOM_BYTES_PER_DAY, all = [[r.ticket || r.id, day]];
    if (r.network) all.push([r.network, day * this.L.COMPUTERS_PER_NETWORK]);
    let gone = false;
    for (const [who, most] of all) {
      const n = (this.usage.get(who) || 0) + more;
      if (more) { this.usage.delete(who); this.usage.set(who, n); }
      gone ||= n >= most;
    }
    while (this.usage.size > 5000) this.usage.delete(this.usage.keys().next().value);
    return gone;
  }

  // ---------------------------------------------------------------- going out

  close(c, code, why = "") {
    if (c.state === "over") return;
    c.state = "over"; // nothing it still sends counts
    if (this.draining) [code, why] = [CLOSE.RESTART, ""];
    this.metrics.add("closed_total", 1, `code="${code}"`);
    c.ws.close(code, why);
    this.leave(c);
  }

  // Its socket is gone.
  gone(c) {
    if (!this.conns.delete(c)) return;
    this.buffered -= c.pending;
    c.pending = 0;
    this.addresses.get(c.address).open--;
    if (c.state === "over") return;
    c.state = "over";
    this.metrics.add("closed_total", 1, 'code="left"');
    this.leave(c);
  }

  // Takes a connection out of everything it was part of.
  leave(c) {
    clearTimeout(c.timer);
    if (!c.role) this.unknown--;
    c.holds.clear();
    if (c.ws.isPaused) c.ws.resume(); // or it would never read the other side's goodbye
    const { peer, room } = c;
    if (peer) {
      c.peer = peer.peer = null;
      this.metrics.pipeEnded((c.role === "link" ? peer : c).moved);
      this.close(peer, peer.role === "link" ? CLOSE.DONE : CLOSE.AWAY);
    }
    if (!room) return;
    room.conns.delete(c);
    if (c.call) room.calls.delete(c.call);
    if (room.host === c) this.endRoom(room, CLOSE.AWAY);
  }

  tick() {
    const t = now();
    if (this.day !== today()) {
      this.day = today();
      this.usage.clear();
    }
    for (const c of [...this.conns]) {
      if (c.state === "over") continue;
      if (c.slowSince && t - c.slowSince > this.L.SLOW_MS) this.close(c, CLOSE.SLOW);
      else if (c.state === "joined" && t - Math.max(c.heard, c.peer.heard) > this.L.IDLE_MS) this.close(c, CLOSE.AWAY);
      else if (t >= c.pingAt && !c.holds.size) {
        if (c.missed >= 2) { c.ws.terminate(); continue; }
        c.missed++;
        c.pingAt = t + this.L.PING_MS;
        c.ws.ping();
      }
    }
    for (const r of [...this.rooms.values()]) if (r.until && Date.now() > r.until) this.endRoom(r, CLOSE.SHUT); // its invite has expired
    for (const [address, a] of this.addresses) if (!a.open && a.fresh.full) this.addresses.delete(address);
  }

  // The operator changed who is let in.
  enforce() {
    for (const r of [...this.rooms.values()]) if (this.admission.mode === "off" || (r.ticket && this.admission.denied.has(r.ticket))) this.endRoom(r, CLOSE.SHUT);
  }

  // Says goodbye to everyone, waits for them to go, and stops.
  async stop(ms = this.config.drainMs) {
    this.draining = true;
    for (const c of [...this.conns]) this.close(c, CLOSE.RESTART);
    for (const end = now() + ms; this.conns.size && now() < end;) await new Promise((r) => setTimeout(r, 25));
    for (const c of this.conns) c.ws.terminate();
    clearInterval(this.ticker);
    clearTimeout(this.pumping);
    this.admission.close();
    this.metrics.close();
    for (const s of [this.server, this.admin]) { s.close(); s.closeAllConnections(); }
  }
}
