// This computer's connection to a relay: one outgoing WebSocket, open only while something is shared through Cloud or a code
// waits to be scanned. It tells the relay which phones may knock, and hears when one does.
import { isKey } from "../../web/encode.js";
import { FRAME, Line } from "../../web/relay.js";
import { PUBLIC, commandName } from "../paths.mjs";

const QUIET_MS = 70e3; // the relay pings every 25 s; longer silence than this means the connection is dead
const CAP_MS = 60e3;
const MOST_CALLS = 12; // connections being set up at once, whatever a relay says
const CALLS = 20, CALL_MS = 1000; // and how many it can ask for: so many in one go, then one a second
const UNREAD = 64 * 1024; // bytes of answers a relay may leave unread before this computer hangs up
const OPTIONS = { perMessageDeflate: false, maxPayload: FRAME, maxFragments: 64, handshakeTimeout: 10e3, closeTimeout: 3000, autoPong: false, headers: { "User-Agent": "slash-rc" } }; // a relay behind Cloudflare may refuse whoever doesn't say what they are
const ID = /^[A-Za-z0-9_-]{22}$/;

// What to tell the person, by the code the relay hung up with.
const WHY = {
  4401: "The relay didn't accept this computer's key. Check the relay's address in config.json.",
  4409: "Another copy of slash-rc with the same keys is connected instead of this one.",
  4429: "The relay cut this computer off for sending too much. Trying again later.",
  4430: "This relay has as many computers connected as one invite, or one network, may have at a time. Trying again later.",
  1013: "The relay is full right now. Trying again later.",
};
// The relay turns a computer away with a code and doesn't say why, on purpose. What to do about it depends on whether this computer has an
// invite, and on whose relay it is.
const SHUT = 4403;
export const why = (code, { invite, url }) => {
  const enter = `${commandName()} cloud invite <code>`, here = url === PUBLIC.relay;
  if (here && code === 1013) return "slash-rc Cloud is full right now. This computer tries again by itself.";
  if (here && code === 4430) return "slash-rc Cloud has as many computers from your network as one network may have at a time. This one tries again by itself.";
  if (code !== SHUT) return WHY[code];
  if (invite) return `The relay doesn't take this computer's invite any more, or it is closed for now. A new invite goes in with ${enter}, in a terminal.`;
  if (here) return `slash-rc Cloud isn't taking new computers right now. This one tries again by itself. If you have an invite: ${enter}, in a terminal.`;
  return `The relay wants an invite, or it is closed for now. With a code from whoever runs it, in a terminal: ${enter}`;
};
const SLOW = { 4401: 300e3, 4403: 300e3, 4409: 60e3, 4429: 60e3, 4430: 60e3, 1013: 60e3 }; // no use trying these again at once
const RESTART_MS = 2.5e3; // when the relay restarts, computers come back within this, each at a moment of its own; phones after them

export class RelayHost {
  // list(): { phones: [keys], pair: { key, ttl } | null }. onCall(call): whether to take it; onLine(line, call): it's open.
  // onFault(error): something here failed on what came in.
  constructor({ url, invite = "", identity, load, list, onCall, onLine, onFault = () => {}, log = () => {}, random = Math.random }) {
    Object.assign(this, { url, invite, identity, load, list, onCall, onLine, onFault, log, random });
    Object.assign(this, { wanted: false, running: false, state: "off", detail: "", line: null, seq: 0, acked: 0, calls: 0, spare: CALLS, since: Date.now(), waiters: [], lines: new Set() });
  }

  set(state, detail = "") {
    if (this.state === state && this.detail === detail) return;
    if (state !== this.state) this.log(`relay: ${state}`);
    Object.assign(this, { state, detail });
  }

  start() {
    this.wanted = true;
    this.run();
  }

  // Lets go of the relay, and of every phone that came through it.
  stop() {
    this.wanted = false;
    this.line?.close();
    this.hangUp();
    this.wake?.();
    this.settle(new Error("Cloud was turned off."));
    this.set("off");
  }

  hangUp() {
    for (const l of [...this.lines]) l.close();
    this.lines.clear();
  }

  async run() {
    if (this.running) return this.wake?.();
    this.running = true;
    this.beat = setInterval(() => this.check(), 5000);
    this.tick = Date.now();
    let tries = 0;
    try {
      try {
        this.WebSocket ??= await this.load();
      } catch (e) {
        this.wanted = false;
        this.set("refused", "Part of slash-rc is missing. Install the plugin again.");
        this.settle(new Error(this.detail));
        throw e;
      }
      while (this.wanted) {
        this.set("connecting", this.detail);
        const me = this.identity();
        const line = (this.line = new Line(this.WebSocket, this.url, { as: "host", room: me.room, key: me.route, invite: this.invite || undefined }, OPTIONS));
        line.onText = (m) => this.told(line, m);
        line.onFault = this.onFault;
        this.answerPings(line);
        const up = await line.ready.then(() => true, () => false);
        if (up && this.wanted) {
          tries = 0;
          this.heard = Date.now();
          this.set("on");
          this.update();
        }
        const code = await line.closed;
        this.line = null;
        this.hangUp(); // the relay has let its phones go, or it is out of reach and so are they
        if (!this.wanted) break;
        tries++;
        const text = why(code, this) || (up ? "The connection to the relay was lost. Trying again." : "The relay can't be reached. Trying again.");
        this.set(SLOW[code] ? "refused" : "down", text);
        if (SLOW[code] || tries > 2) this.settle(new Error(text)); // a person may be waiting to hear
        const wait = this.hurry ? 0 : code === 1001 ? 300 + RESTART_MS * this.random() : Math.max(SLOW[code] || 0, Math.min(CAP_MS, 1000 * 2 ** Math.min(tries, 7))) * (0.5 + this.random() / 2);
        this.hurry = false;
        await new Promise((resolve) => {
          const t = setTimeout(resolve, wait);
          this.wake = () => { clearTimeout(t); resolve(); };
        });
        this.wake = null;
      }
    } finally {
      clearInterval(this.beat);
      this.running = false;
      if (this.wanted) this.run(); // asked for again while it was ending
    }
  }

  // By hand, so that a relay which sends pings without end and reads nothing can't fill this computer's memory with the answers.
  answerPings(line) {
    line.ws.on("ping", (data) => {
      this.heard = Date.now();
      if (line.ws.bufferedAmount > UNREAD) line.end(1006);
      else if (!line.over) line.ws.pong(data);
    });
  }

  // A computer that slept, or a network that went away, says nothing: silence is the only sign.
  check() {
    const now = Date.now(), slept = now - this.tick > 20e3;
    this.tick = now;
    if (this.state === "on" && (slept || now - this.heard > QUIET_MS)) {
      this.hurry = true;
      this.line?.end(1006);
    } else if (slept) this.wake?.();
  }

  // Sends the list of phones as it is now. Resolves once the relay has it; rejects when it refuses, or can't be reached in time.
  update(ms = 0) {
    if (this.line?.over === false && this.state === "on") this.line.say({ t: "acl", seq: ++this.seq, ...this.list() });
    if (!ms) return undefined;
    const want = this.state === "on" ? this.seq : this.seq + 1;
    return new Promise((resolve, reject) => {
      const w = { want, resolve, reject };
      w.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        reject(new Error(this.detail || "The relay can't be reached. Check this computer's internet connection and the relay's address."));
      }, ms);
      this.waiters.push(w);
    });
  }

  settle(error = null) {
    for (const w of this.waiters.filter((x) => error || x.want <= this.acked)) {
      clearTimeout(w.timer);
      this.waiters.splice(this.waiters.indexOf(w), 1);
      error ? w.reject(error) : w.resolve();
    }
  }

  told(line, m) {
    if (m.t === "ack" && Number.isSafeInteger(m.seq)) {
      this.acked = Math.max(this.acked, Math.min(m.seq, this.seq));
      return this.settle();
    }
    if (m.t !== "call" || typeof m.c !== "string" || !ID.test(m.c) || !isKey(m.key) || (m.as !== "phone" && m.as !== "pair")) return undefined;
    const call = { c: m.c, as: m.as, key: m.key }, now = Date.now();
    this.spare = Math.min(CALLS, this.spare + (now - this.since) / CALL_MS) - 1;
    this.since = now;
    // An honest relay never asks for that much. Every refusal is an answer as well, so there is an end to those too.
    if (this.spare < -CALLS || line.ws.bufferedAmount > UNREAD) return line.end(4400);
    if (this.calls >= MOST_CALLS || this.spare < 0 || !this.onCall(call)) return line.say({ t: "drop", c: m.c });
    return this.pickUp(call);
  }

  async pickUp(call) {
    const me = this.identity();
    this.calls++;
    const line = new Line(this.WebSocket, this.url, { as: "link", room: me.room, key: me.route, c: call.c }, OPTIONS);
    line.onFault = this.onFault;
    this.answerPings(line);
    this.lines.add(line);
    line.closed.then(() => this.lines.delete(line));
    try {
      await line.ready;
      this.onLine(line, call);
    } catch {
      /* the phone left, or the relay did */
    } finally {
      this.calls--;
    }
  }
}
