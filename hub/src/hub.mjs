// The hub: one bot for a whole company. It has the connection to the chat app, hands on what people write and press there to their own
// computers, and posts what those want to tell them. What it decides is whose something is, and nothing else. Who may see a session,
// what came too late, and that only a button allows anything, is decided on each computer, by lib/chat/bridge.mjs, as with a bot of
// one's own. This file has the server and its connections, bot.mjs what is done with what comes over them. docs/chat-hub.md has the
// messages, and what this has to withstand.
import crypto from "node:crypto";
import http from "node:http";
import { CLOSE, FRAME, PROTOCOL, signed } from "../../lib/chat/hub.mjs";
import { moduleOf } from "../../lib/chat/words.mjs";
import { addressKey, Bucket, clientAddress, isNobodys, networkOf, strangerJSON } from "../../relay/src/limits.mjs";
import { isKey } from "../../web/encode.js";
import { WebSocketServer } from "../vendor/ws.mjs";
import { Bot, DO, ID, LINK, Link, fail, keep, room, sleep, word } from "./bot.mjs";
import { State } from "./state.mjs";

const TIMES = {
  signIn: 10e3, // for a new connection to say which computer it is
  stranger: 15 * 60e3, // for a computer that isn't linked: longer than a number works
  number: 10 * 60e3, // how long a number works
  ping: 25e3, // two that aren't answered, and the connection is dead
  got: 10e3, // for a computer to say that an event has arrived
  done: 60e3, // … and that it's through with it
  back: 15e3, // for a computer that was here a moment ago to come back, before an event for it counts as not passed on
  first: 45e3, // the same for all of them, when the hub has only just started
  look: 250, // between two looks whether it's there
  keep: 10 * 60e3, // for how long the hub knows what came of a call
  parcel: 5 * 60e3, // for files to wait for their message, or for another try of it
  again: 20e3, seldom: 600e3, // between two tries when the chat app has refused the bot: twice as long each time, up to this
  say: [2e3, 10e3, 30e3], // … and when somebody is to be answered. A network that has only just come back often fails once
  minute: 60e3, // between two looks into the folder, whether somebody has unlinked a computer there
  poll: 5e3, handover: 15e3, sign: 120e3, stale: 300e3, // see begin()
  drain: 4e3, // at the end, for what is under way
};
const WAITING = 1024 * 1024; // bytes that a connection hasn't taken yet
const SEEN = 5000; // events, to notice one that comes again
const BYTES = [64 * 1024, 1024 * 1024]; // that somebody who isn't linked can send: a second, and at once
const SIGNATURE = /^[\w-]{86}$/;
const random = (n = 16) => crypto.randomBytes(n).toString("base64url");

// ---- one connection from a computer

class Line {
  constructor(hub, ws, address) {
    Object.assign(this, { hub, ws, address, nonce: random(24), bot: null, key: "", link: null, state: "new", since: Date.now(), wrong: 0, missed: 0 });
    Object.assign(this, { control: new Bucket(2, 30), bytes: new Bucket(...BYTES), calls: new Bucket(1, 20) });
    this.timer = setTimeout(() => this.close(CLOSE.BAD), hub.times.signIn);
    ws.on("message", (data, binary) => this.hear(data, binary));
    // Pings are the hub's to send, and each gets one answer.
    ws.on("pong", () => { this.missed = 0; this.count(); });
    ws.on("ping", () => this.count());
    ws.on("error", () => {}); // what breaks the rules of WebSocket itself; "close" comes after it
    ws.on("close", (code) => this.gone(code));
    this.say({ t: "hello", n: this.nonce });
  }

  count() {
    if (this.control.take(1) > 0) this.ws.terminate();
  }

  // It belongs to nobody here, or not yet: time to link it, and no more.
  stranger() {
    Object.assign(this, { link: null, ready: false, bytes: new Bucket(...BYTES), timer: setTimeout(() => this.close(CLOSE.BUSY), this.hub.times.stranger) });
  }

  say(message) {
    if (this.state === "over") return;
    this.ws.send(JSON.stringify(message), () => {});
    if (this.ws.bufferedAmount > WAITING) this.cut("slow");
  }

  close(code) {
    if (this.state === "over") return;
    this.ws.close(code);
    this.gone(code);
  }

  cut(why) {
    this.hub.count(`cut off, ${why}`);
    this.ws.terminate();
    this.gone(1006);
  }

  gone(code) {
    if (this.state === "over") return;
    this.state = "over";
    clearTimeout(this.timer);
    this.hub.lines.delete(this);
    this.link?.lost(this, code);
  }

  hear(data, binary) {
    if (this.state === "over") return;
    if (this.bytes.take(data.length + 64) > 0) {
      this.hub.count(`limit, bytes, ${this.link ? `computer ${this.link.id}` : "a stranger"}`);
      this.close(CLOSE.LIMIT);
      return;
    }
    try {
      const text = data.toString("utf8"), m = this.link ? JSON.parse(text) : strangerJSON(text);
      if (m === undefined && this.state === "in") return; // from one that isn't linked any more, and was on its way still
      if (binary || this.told(m) === false) this.close(CLOSE.BAD);
    } catch (e) { // whatever a computer sends, it ends no more than its own connection
      this.hub.count(`not understood, ${word(e)}`);
      this.close(CLOSE.BAD);
    }
  }

  // False if it's nothing that a computer says, or not now.
  told(m) {
    if (this.state === "new") return this.hub.signIn(this, m);
    if (this.state !== "in") return false; // it has to wait for its welcome
    // What a hub that is about to go hasn't begun, the next one does: the computer asks it again. An answer to somebody has to come now.
    if (m.t === "call" && ID.test(m.id)) return void ((this.hub.phase === "on" || m.do === "reply") && this.call(m));
    // From one that isn't linked any more, the rest may have been on its way still.
    if (m.t === "mine") return this.link?.mine(this, m);
    if (m.t === "got" || m.t === "done") return void this.link?.events.get(m.id)?.[m.t](true);
    return false;
  }

  async call(m) {
    const answer = (got) => this.say({ t: "result", id: m.id, ...got }), no = (e) => answer({ error: { code: word(e), ...(e.retryMs > 0 ? { retryMs: e.retryMs } : {}), ...(e.gone ? { gone: true } : {}), ...(e.never ? { never: true } : {}), ...(e.lacks ? { lacks: String(e.lacks).slice(0, 500) } : {}) } });
    if (this.link && Object.hasOwn(DO, m.do)) return this.link.call(this, m, answer, no);
    try {
      // The computer sends the next piece once it has this answer, so that's how it is slowed down.
      if (this.link && m.do === "parcel") return void setTimeout(answer, this.link.bring(m), {}).unref();
      const retryMs = room(this.calls);
      if (retryMs) throw fail("SLOW", { retryMs });
      if (!Object.hasOwn(LINK, m.do)) throw fail("NOT_LINKED");
      answer(LINK[m.do](this.bot, this, m));
    } catch (e) {
      no(e);
    }
    return undefined;
  }
}

// ---- the hub

export class Hub {
  // get: a chat app's module. What follows is for tests.
  constructor(config, { log = () => {}, get = (id) => import(moduleOf(id).href), options = {}, times = {} } = {}) {
    const L = config.limits;
    Object.assign(this, { config, L, log, get, options, times: { ...TIMES, ...times }, state: new State(config.folder), id: random(), phase: "waiting", since: 0, before: 0 });
    Object.assign(this, { bots: new Map(), lines: new Set(), waiting: new Set(), known: new Set(), seen: new Set(), counts: {}, wrongs: new Map(), wrong: new Bucket(L.WRONG_NUMBERS / 600, L.WRONG_NUMBERS), said: "" });
    this.wss = new WebSocketServer({ noServer: true, clientTracking: false, maxPayload: FRAME, maxFragments: 64, perMessageDeflate: false, handleProtocols: () => PROTOCOL, closeTimeout: 3000 });
    this.server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 5000, requestTimeout: 5000, keepAliveTimeout: 1000, connectionsCheckingInterval: 1000 }, (req, res) => this.request(req, res));
    this.server.maxConnections = L.CONNECTIONS + 100;
    this.server.on("upgrade", (req, socket, head) => this.upgrade(req, socket, head));
  }

  async listen() {
    this.secret = this.state.secret();
    for (const [id, account] of Object.entries(this.config.apps)) this.bots.set(id, new Bot(this, id, account, (await this.get(id)).Service));
    await new Promise((resolve, reject) => { this.server.once("error", reject).listen(this.config.port, this.config.bind, resolve); });
    const { poll, ping, minute } = this.times;
    this.timers = [[() => this.watch(), poll], [() => this.ping(), ping], [() => this.tidy(), minute]].map(([what, ms]) => setInterval(what, ms));
    this.begin();
    return { port: this.server.address().port };
  }

  // Only this hub can make it, and for the same thing it's always the same.
  mac(...what) {
    return crypto.createHmac("sha256", this.secret).update(JSON.stringify(what)).digest().subarray(0, 16).toString("base64url");
  }
  idOf(app, key) {
    return crypto.createHash("sha256").update(JSON.stringify([app, key])).digest("hex").slice(0, 16);
  }
  // What can happen often is only counted, and said once a minute.
  count(what) {
    this.counts[what] = (this.counts[what] || 0) + 1;
  }
  // Chat apps repeat an event when they aren't sure that it arrived. True the first time only.
  first(id) {
    const is = !this.seen.has(id);
    if (is) keep(this.seen, SEEN, id);
    return is;
  }
  wrongFrom(address) {
    const most = this.L.WRONG_NUMBERS_PER_ADDRESS;
    if (!this.wrongs.has(address)) keep(this.wrongs, 10e3, address, new Bucket(most / 600, most));
    return this.wrongs.get(address);
  }

  // ---- one hub at a time. Cloud Run starts a new one before it stops the old one, which can go on for an hour while computers are connected
  // to it. Each would then get some of what people write, and know some of the computers. So a hub that starts writes its name into the
  // folder. The one before it, which looks there every few seconds, finishes what it's doing, stops, and says so there. The new one waits
  // for that, though not forever, because the other one may be gone.

  async begin() {
    this.phase = "waiting";
    let had = null;
    try {
      had = this.state.atWork;
      this.sign();
      if (had && had.id !== this.id && !had.over && Date.now() - had.at < this.times.stale) {
        this.log("waiting for the hub before this one to stop");
        for (const end = Date.now() + this.times.handover; this.phase === "waiting" && Date.now() < end && this.state.replaced !== had.id;) await sleep(this.times.look);
        if (this.phase !== "waiting") return undefined;
        const is = this.state.atWork?.id;
        if (is === had.id) return this.begin(); // it was just then saying that it's still there
        if (is !== this.id) return void this.idle();
      }
      this.known.clear(); // it may have been at work before, and somebody may have linked or unlinked a computer since
      this.load();
    } catch (e) { // it may pass: watch() tries again
      this.log("the folder can't be used", { code: word(e) });
      this.phase = "idle";
      return undefined;
    }
    Object.assign(this, { phase: "on", since: Date.now(), before: had?.at || Date.now() });
    this.log("at work", { computers: [...this.bots.values()].reduce((n, b) => n + b.links.size, 0) });
    for (const b of this.bots.values()) b.service.start();
    for (const welcome of this.waiting) welcome();
    this.waiting.clear();
    return undefined;
  }

  sign(over = false) {
    this.signed = Date.now();
    this.state.atWork = { id: this.id, at: this.signed, over };
  }

  watch() {
    const is = this.state.atWork, now = Date.now();
    if (this.phase === "on" && is && is.id !== this.id && !is.over) return this.idle();
    if (this.phase === "on" && now - this.signed > this.times.sign) {
      try { this.sign(); } catch (e) { this.log("the folder can't be used", { code: word(e) }); }
    }
    // The one that took over has gone, or never got to work.
    if (this.phase === "idle" && !this.finishing && (!is || is.over || is.id === this.id || now - is.at > this.times.stale)) return void this.begin();
    return undefined;
  }

  async idle() {
    this.phase = "idle";
    this.log("another hub has taken over");
    await this.finish();
    try { this.state.replaced = this.id; } catch { /* then that one waits a little longer */ }
  }

  // Takes in nothing more, lets what is under way finish, for a moment, and sends the computers on to the next hub.
  finish() {
    const bots = [...this.bots.values()], { drain } = this.times, end = Date.now() + drain, busy = () => bots.some((b) => b.taking || [...b.links.values()].some((l) => l.calling));
    this.waiting.clear();
    this.finishing ??= (async () => {
      await Promise.race([Promise.allSettled(bots.map(async (b) => b.service.beforeStop?.())), sleep(drain)]);
      while (busy() && Date.now() < end) await sleep(50);
      for (const b of bots) b.stop();
      for (const l of [...this.lines]) l.close(CLOSE.MOVED);
      this.finishing = null;
    })();
    return this.finishing;
  }

  // What the folder says about who is linked. Whoever runs the hub can take a file away there: `unlink`.
  load() {
    const { ids } = this.state;
    for (const b of this.bots.values()) for (const l of b.links.values()) if (!ids.includes(l.id)) b.forget(l, "operator");
    for (const id of ids) {
      if (this.known.has(id)) continue;
      const c = this.state.computer(id), bot = this.bots.get(c?.app);
      this.known.add(id);
      if (bot && c.team === bot.account.team) bot.links.set(id, new Link(bot, c));
    }
  }

  tidy() {
    if (this.phase !== "on") return;
    try { this.load(); } catch (e) { this.log("the folder can't be used", { code: word(e) }); }
    const links = [...this.bots.values()].flatMap((b) => [...b.links.values()]), now = { connections: this.lines.size, connected: links.filter((l) => l.line).length, computers: links.length }, said = JSON.stringify(now);
    if (said !== this.said) this.log("now", now);
    this.said = said;
    if (Object.keys(this.counts).length) this.log("in the last minute", this.counts);
    this.counts = {};
    for (const b of this.bots.values()) for (const [person, share] of b.shares) if (share.full) b.shares.delete(person);
    for (const l of links) if (l.parcel && !l.parcel.busy && Date.now() - l.parcel.at > this.times.parcel) l.parcel = null;
  }

  ping() {
    for (const l of [...this.lines]) {
      if (l.missed >= 2) l.cut("silent");
      else {
        l.missed++;
        l.ws.ping();
      }
    }
  }

  // For good. It says so, and the next one needn't wait.
  async stop() {
    if (this.phase === "over") return;
    const worked = this.phase === "on";
    this.phase = "over";
    for (const t of this.timers || []) clearInterval(t);
    this.server.close();
    await this.finish();
    try { if (worked && this.state.atWork?.id === this.id) this.sign(true); } catch { /* then the next one waits */ }
    this.server.closeAllConnections();
  }

  // ---- coming in

  // Whose hub this is, for the person who is about to link a computer, and whether it's at work, for whoever set it up.
  request(req, res) {
    const say = (status, body) => res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", connection: "close" }).end(`${JSON.stringify(body)}\n`);
    if (req.url !== "/health" || req.method !== "GET") return say(404, { error: "Not found" });
    return say(200, { hub: "slash-rc", apps: Object.fromEntries([...this.bots].map(([id, b]) => [id, { bot: b.service.about.bot, where: b.service.about.where, state: this.phase === "on" ? b.state : this.phase }])) });
  }

  addressOf(req) {
    // Cloud Run puts the address it sees at the end of this header. What is before that is only what somebody claimed.
    const on = this.config.cloudRun && String(req.headers["x-forwarded-for"] || "").split(",").at(-1).trim();
    return addressKey(on || clientAddress(req, this.config));
  }

  upgrade(req, socket, head) {
    socket.on("error", () => {});
    const refuse = (status, why, wait = 0) => {
      this.count(`refused, ${why}`);
      socket.setTimeout(2000, () => socket.destroy());
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n${wait ? `Retry-After: ${wait}\r\n` : ""}\r\n`);
    };
    if (req.method !== "GET" || req.url !== "/v1") return refuse("404 Not Found", "path");
    if (req.headers.origin !== undefined) return refuse("403 Forbidden", "a web page"); // no computer sends one, and every browser does
    if (!String(req.headers["sec-websocket-protocol"] || "").split(",").some((p) => p.trim() === PROTOCOL)) return refuse("400 Bad Request", "protocol");
    if (this.phase === "idle" || this.phase === "over") return refuse("503 Service Unavailable", "not at work", 5);
    // Somebody who hasn't said yet who they are never takes the place of whoever comes next: that may be a computer that is linked.
    const fresh = [...this.lines].filter((l) => !l.key), full = this.lines.size >= this.L.CONNECTIONS;
    if (full && !fresh.length) return refuse("429 Too Many Requests", "full", 15); // as Cloud Run itself answers when it has no room
    // Saying who one is takes a moment only. So too many who haven't are a flood.
    if (full || fresh.length >= this.L.UNKNOWN) this.oldest(fresh).cut("flood");
    return this.wss.handleUpgrade(req, socket, head, (ws) => this.lines.add(new Line(this, ws, this.addressOf(req))));
  }

  // Who makes room for whoever comes next: the oldest from the network that has the most of these. If the next one had to wait instead,
  // somebody with many addresses could keep everybody out.
  oldest(lines) {
    const networks = new Map();
    for (const l of lines) networks.set(networkOf(l.address), [...(networks.get(networkOf(l.address)) || []), l]);
    return [...networks.values()].reduce((a, b) => (b.length > a.length ? b : a))[0];
  }

  signIn(line, m) {
    if (m.t !== "sign" || !isKey(m.key) || !SIGNATURE.test(m.sig)) return false;
    const bot = this.bots.get(m.app);
    if (!bot) return line.close(CLOSE.NONE);
    let good = false;
    try {
      good = !isNobodys(m.key) && crypto.verify(null, signed(this.config.address, m.app, line.nonce, m.key), crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: m.key }, format: "jwk" }), Buffer.from(m.sig, "base64url"));
    } catch { /* not a key */ }
    if (!good) return line.close(CLOSE.WHO);
    clearTimeout(line.timer);
    Object.assign(line, { bot, key: m.key, state: "known" });
    if (this.phase === "on") return this.welcome(line);
    return void this.waiting.add(() => this.welcome(line));
  }

  welcome(line) {
    if (line.state !== "known") return undefined;
    const { bot } = line, link = bot.links.get(this.idOf(bot.id, line.key)), { limits } = bot, { about } = bot.service;
    if (!link) {
      // Whoever wants to link a computer gets in. If there are too many, one goes that hasn't got a right number yet.
      const strangers = [...this.lines].filter((l) => l !== line && l.state === "in" && !l.link);
      if (strangers.length >= this.L.STRANGERS) {
        const typed = new Set([...this.bots.values()].flatMap((b) => [...b.numbers.values()].map((n) => n.key))), others = strangers.filter((l) => !typed.has(l.key));
        this.count("limit, not linked");
        if (!others.length) return line.close(CLOSE.BUSY);
        this.oldest(others).close(CLOSE.BUSY);
      }
      line.stranger();
    }
    line.state = "in";
    link?.join(line);
    return line.say({ t: "welcome", who: link ? { id: link.user, team: link.team } : null, about: { bot: about.bot, where: about.where, url: about.url, chat: about.chat, ask: about.ask }, limits, state: bot.state, renew: this.config.renewMs, ...(bot.service.remembers ? { forms: this.id } : {}), ...(bot.service.replies ? { replies: true } : {}) });
  }
}
