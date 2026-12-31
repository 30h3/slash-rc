// The phone's link through a relay, in the hosted app: one WebSocket that carries only frames the relay can't read. See
// docs/cloud/protocol.md, and lib/cloud/ for the computer's half.
import { PAIRING, SESSION, dial } from "./channel.js";
import { RELAY, RELEASE } from "./config.js";
import { fromB64u, toB64u } from "./encode.js";
import { Link, LinkError } from "./link-base.js";
import { keyPair } from "./noise.js";
import { codeKeys, commitment, digits, isNonce, newNonce, ownsRoom, readCode } from "./pair-code.js";
import { Line, routeKey } from "./relay.js";
import { nameOf } from "./words.js";

export { LinkError, readCode, RELEASE as release };
export { SignIn } from "./signin.js"; // null in an app that was built without an account service (tools/build-app.mjs)
export const kind = "cloud";

// This browser's first pairing: its keys, and which computer they are for. Every further one stands under the same name and that computer's room. The first
// stays where it is, whatever comes after it: a release from before there could be several knows only that place.
const KEY = "slash-rc.cloud", FURTHER = /^slash-rc\.cloud\.[A-Za-z0-9_-]{22}$/;
const slotOf = (place) => (place ? `${KEY}.${place}` : KEY);
const HALF = "slash-rc.pairing"; // the keys it is pairing with, until that is done
const API = 1;
const AGAIN = 5; // how often a dropped pairing goes on by itself. Each time is one more chance in a million for someone in between

// What a closed relay connection means here, by its code. The relay gives one answer for a computer that isn't there and for
// one that doesn't know this phone.
const WHY = {
  1001: ["The relay is restarting.", { code: "restart", wait: 5e3 }],
  1006: ["Couldn't reach slash-rc Cloud. Check this phone's internet connection.", { code: "network" }],
  1013: ["slash-rc Cloud is busy.", { code: "busy", wait: 15e3 }],
  4400: ["This page and the relay don't understand each other. Close it and open it again.", { code: "version", wait: 30e3 }],
  4404: ["Your computer isn't connected. It has to be awake and online, with a session shared by /slash-rc cloud. If you removed this phone there, pair it again.", { code: "away" }],
  4409: ["slash-rc is open in another tab or window of this browser.", { code: "elsewhere" }],
  4429: ["Many connections at once. Trying again in a few seconds.", { code: "limit", wait: 15e3, least: 2 / 3 }],
};
// The relay says which limit it was. What each means, and while pairing, where nothing goes on by itself.
const DAY = "This computer has sent all that it can through slash-rc Cloud today. It goes on after midnight UTC.";
const LIMIT = {
  day: [DAY, { code: "limit", wait: 5 * 60e3 }],
  calls: ["This phone has connected too often. Trying again in a minute.", { code: "limit", wait: 75e3, least: 0.8 }],
};
const PAIRS = { day: DAY, calls: "Too many tries with this code. Try again in a minute.", "": "Many connections at once. Try again in a few seconds." };
// One from before that doesn't. It has the same code for two things: many calls at once, which is over in seconds, and all that a computer may send in a day. Only a connection that was open
// can't be cut off for the first. So that one is sure, and after some calls in a row that were turned away it may be so.
const SPENT = ["This computer has sent all that it can through slash-rc Cloud today. This phone keeps trying.", { code: "limit", wait: 60e3 }];
const MAYBE = ["slash-rc Cloud still turns this phone away. This computer may have sent all that it can today. This phone keeps trying.", { code: "limit", wait: 60e3 }];
const CALLS = 3; // after so many in a row
// A call that comes too early waits at the relay for up to 12 seconds (relay/src/relay.mjs), so the line itself has 15 to open (relay.js), and only then the computer its
// time to greet this phone. A try that ends sooner only makes the next one wait longer.
const LINE_MS = 15e3, GREET_MS = 12e3;
function explain(code, why = WHY[code]) {
  const [text, { wait = 0, least = 0.5, ...more }] = why || (code >= 4400 ? WHY[4400] : ["The connection was lost.", { code: "network" }]);
  return Object.assign(new LinkError(text, more), wait ? { waitMs: wait * (least + Math.random() * (1 - least)) } : {});
}
const lineError = (e) => (e instanceof LinkError ? e : explain(e?.code || 4400));

// Why the computer turned a phone away, and what to do.
const TURNED = {
  used: "Another phone has already used that code. If that wasn't one of yours, don't type its number. Type /slash-rc cloud pair on your computer for a new code.",
  tries: "The number typed on the computer was wrong three times, so that code is cancelled. Type /slash-rc cloud pair there for a new one.",
  expired: "That code has expired. Codes last 10 minutes: type /slash-rc cloud pair on your computer for a new one.",
  replaced: "A newer code was made on the computer. Scan that one.",
  drops: "The connection was lost too many times while pairing. Type /slash-rc cloud pair on your computer for a new code.",
};

export function createLink(options) {
  return new CloudLink(options);
}

// The places where this browser can have a pairing: "", which is the first one's, and for each further one its computer's room.
export const places = (storage) => ["", ...Object.keys(storage || {}).filter((k) => FURTHER.test(k)).map((k) => k.slice(KEY.length + 1))];

class CloudLink extends Link {
  // WebSocket and socketOptions are for tests, which run this outside a browser.
  constructor({ relay = RELAY, place = "", WebSocket = globalThis.WebSocket, socketOptions, ...rest } = {}) {
    super(rest);
    Object.assign(this, { slot: slotOf(place), relay, WebSocket, socketOptions, line: null, channel: null, waiting: new Map(), last: 0, turned: 0, spent: false, setupMs: LINE_MS + GREET_MS });
    this.saved = this.read();
    this.stored = !!this.saved; // or it lasts only for this visit
  }

  // ---- this browser's pairing

  read() {
    try {
      const d = JSON.parse(this.storage?.getItem(this.slot) || "null");
      if (d?.v !== 1 || d.relay !== this.relay) return null; // made for another relay: its keys mean nothing here
      return { ...d, key: keyPair(fromB64u(d.key)), route: routeKey(fromB64u(d.route)), peer: fromB64u(d.peer), psk: fromB64u(d.psk) };
    } catch {
      return null;
    }
  }

  forget() {
    this.saved = null;
    this.keep(this.slot, null);
  }

  // Returns whether it could.
  keep(key, what) {
    try {
      what ? this.storage?.setItem(key, JSON.stringify(what)) : this.storage?.removeItem(key);
      return !!this.storage;
    } catch { return false; } // private mode: lasts this visit
  }

  // The keys to pair with. A phone that was closed while it waited for its number to be typed comes back as the same phone.
  half(code) {
    try {
      const d = JSON.parse(this.storage?.getItem(HALF) || "null");
      if (d?.code === code.id) return { key: keyPair(fromB64u(d.key)), route: routeKey(fromB64u(d.route)) };
    } catch { /* start again */ }
    const me = { key: keyPair(), route: routeKey() };
    this.keep(HALF, { code: code.id, key: toB64u(me.key.secret), route: toB64u(me.route.seed) });
    return me;
  }

  get paired() {
    return !!this.saved;
  }
  get id() {
    return this.saved?.id || null;
  }
  // Another tab of this browser has unpaired it meanwhile, or has paired it with something else at this place. Not if nothing could be kept there.
  get replaced() {
    try { return !!this.stored && JSON.parse(this.storage.getItem(this.slot))?.id !== this.id; } catch { return false; }
  }

  readCode(text) {
    return readCode(text);
  }
  // Whether a code is from the computer this browser is paired with.
  knows(code) {
    return code.room === this.saved?.room;
  }

  // onNumber(digits, computer): show the number, which the person types on the computer. A connection that drops on the way is
  // made again with the same keys, and gives a new number, a few times; meanwhile there is none (null). signal: somebody doesn't want it any more.
  async pair(code, { name, onNumber = () => {}, signal }) {
    const me = this.half(code);
    let reached = false;
    for (let left = AGAIN; ; left--) {
      try {
        return await this.pairOnce(code, me, name, (...a) => { reached = true; onNumber(...a); }, signal);
      } catch (e) {
        const error = signal?.aborted ? new LinkError("Not paired.", { code: "unwanted" }) : lineError(e);
        if (error.code === "limit") throw new LinkError(PAIRS[e.why] || PAIRS[""], { code: "limit" }); // nothing does that here by itself
        if (error.code === "refused") this.keep(HALF, null);
        if (!reached || !left || !["network", "restart", "busy", "away"].includes(error.code)) throw error;
        onNumber(null);
        await new Promise((r) => { setTimeout(r, 1000 + Math.random() * 1000); });
      }
    }
  }

  async pairOnce(code, me, name, onNumber, signal) {
    signal?.throwIfAborted();
    const keys = codeKeys(code.secret);
    const line = this.open({ as: "pair", room: code.room, key: keys.route });
    signal?.addEventListener("abort", () => line.close(), { once: true });
    try {
      try {
        await line.ready;
      } catch (e) {
        // Not there: a used or old code looks the same as a computer that is offline.
        throw e.code === 4404 ? new LinkError("Your computer isn't waiting for this code: it was used or has expired, or the computer is asleep or offline. Type /slash-rc cloud pair there for a new one.", { code: "away" }) : e;
      }
      const { channel, about, key: peer } = await dial(line, PAIRING, { relay: line.at.host, room: code.room }, { s: me.key, psk: keys.psk, hello: { name, ua: String(globalThis.navigator?.userAgent || "").slice(0, 160), route: me.route.text } });
      const say = (m) => { for (const f of channel.pack(m)) line.send(f); };
      const next = async () => {
        for (;;) {
          const m = channel.take(await line.next());
          signal?.throwIfAborted(); // it may have been here before that
          if (m?.k === "refused") throw new LinkError(TURNED[m.why] || "The computer turned this phone away. Type /slash-rc cloud pair there for a new code.", { code: "refused" });
          if (m && m.k !== "ping") return m;
        }
      };
      const commit = await next();
      if (!ownsRoom(commit.room, code.room, channel.hash)) throw new LinkError("Something other than your computer answered this code, so it can't be used. Get a new one on your computer, and tell whoever runs the relay.", { code: "tampered" });
      const mine = newNonce();
      say({ k: "nonce", n: toB64u(mine) });
      const reveal = await next();
      if (!isNonce(reveal.n) || commitment(fromB64u(reveal.n)) !== commit.c) throw new LinkError("Something between this phone and your computer changed what they said to each other, so this code can't be used. Get a new one, and tell whoever runs the relay.", { code: "tampered" });
      const computer = nameOf(about?.name, 60) || "your computer";
      onNumber(digits(channel.hash, mine, fromB64u(reveal.n)), computer);
      const done = await next(); // once the person has typed it
      if (done.k !== "paired" || typeof done.device?.id !== "string" || !isNonce(done.psk)) throw new LinkError("The computer's answer didn't check out. Get a new code there.", { code: "answer" });
      const d = { v: 1, relay: this.relay, room: code.room, code: code.id, computer, id: done.device.id, key: toB64u(me.key.secret), route: toB64u(me.route.seed), peer: toB64u(peer), psk: done.psk, since: done.device.created };
      this.saved = { ...d, key: me.key, route: me.route, peer, psk: fromB64u(done.psk) };
      this.stored = this.keep(this.slot, d);
      this.keep(HALF, null);
      say({ k: "stored" });
      return done.device;
    } finally {
      line.close();
    }
  }

  open(who) {
    return new Line(this.WebSocket, this.relay, who, this.socketOptions);
  }

  // ---- the connection

  async connect(signal) {
    const me = this.saved;
    const line = this.open({ as: "phone", room: me.room, key: me.route });
    signal.addEventListener("abort", () => line.close(), { once: true });
    let channel;
    try {
      await line.ready;
      ({ channel } = await dial(line, SESSION, { relay: line.at.host, room: me.room, device: me.id }, { s: me.key, rs: me.peer, psk: me.psk }));
    } catch (e) {
      line.close();
      if (e?.code !== 4429) throw lineError(e);
      throw explain(4429, LIMIT[e.why] || (this.spent ? SPENT : ++this.turned >= CALLS ? MAYBE : undefined));
    }
    Object.assign(this, { line, channel, last: 0, outdated: null, turned: 0, spent: false });
    this.say({ k: "open", app: RELEASE, api: API, watch: this.follow(), visible: this.shown });
    line.listen((frame) => {
      let m;
      try { m = channel.take(frame); } catch { return line.close(); } // altered, out of order or malformed
      this.heard();
      if (m) this.told(m);
    });
    const code = await line.closed;
    if (this.outdated) throw this.outdated;
    if (code === 4429) this.spent = !line.why;
    if (code !== 1000) throw explain(code, LIMIT[line.why] || (this.spent ? SPENT : undefined));
  }

  told(m) {
    if (m.k === "ping") this.say({ k: "pong" });
    else if (m.k === "res") {
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      clearTimeout(w.timer);
      if (m.s >= 200 && m.s < 300) w.resolve(m.b);
      else w.reject(new LinkError(m.b?.error || `The computer answered ${m.s}.`, { unsure: !m.b?.code, code: m.b?.code || "", status: m.s, data: m.b }));
    } else if (m.k === "ev") {
      if (m.e === "bye") return this.lost(m.d?.why || "unpaired");
      if (m.e === "hello") {
        if (m.d.api !== API) {
          this.outdated = Object.assign(new LinkError("slash-rc on your computer is too old, or too new, for this page. Update the plugin there, restart slash-rc, and open this page again.", { code: "version" }), { waitMs: 60e3 });
          return this.line.close();
        }
        this.connected();
      }
      this.onEvent(m.e, m.d);
    }
  }

  say(m) {
    for (const f of this.channel.pack(m)) this.line.send(f);
  }

  request(method, path, body = {}, { timeoutMs = 15e3 } = {}) {
    if (!this.saved) return Promise.reject(new LinkError("This phone isn't paired.", { code: "unpaired" }));
    if (!this.live || this.line?.over !== false) return Promise.reject(new LinkError("This phone isn't connected to your computer.", { code: "offline" }));
    const id = ++this.last;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new LinkError("No answer came back from your computer.", { unsure: true, code: "network" }));
      }, timeoutMs);
      this.waiting.set(id, { resolve, reject, timer });
      this.say({ k: "req", id, m: method, p: path, b: body });
    });
  }

  // Whatever was waiting for an answer may or may not have been carried out: only the computer can say.
  disconnected() {
    this.line?.close();
    this.line = this.channel = null;
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new LinkError("The connection was lost before an answer came.", { unsure: true, code: "network" }));
    }
    this.waiting.clear();
  }
}
