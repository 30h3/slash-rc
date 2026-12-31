// This computer's connection to a relay: one outgoing WebSocket, open only while something is shared through Cloud or a code
// waits to be scanned. It tells the relay which phones may knock, and hears when one does.
import { isKey } from "../../web/encode.js";
import { FRAME, Line } from "../../web/relay.js";
import { commandName } from "../paths.mjs";

const QUIET_MS = 70e3; // the relay pings every 25 s; longer silence than this means the connection is dead
const CAP_MS = 60e3;
const MOST_CALLS = 12; // connections being set up at once, whatever a relay says
// And how many it can ask for: so many in one go, then one a second. A relay passes on 18 in one go, and after a restart as many again. The versions before took 20.
// Those that are turned away count for themselves, or whoever isn't let in would use up what the others have.
const CALLS = 60, CALL_MS = 1000;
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
// invite.
const SHUT = 4403;
export const why = (code, { invite }) => {
  const enter = `${commandName()} cloud invite <code>`;
  if (code !== SHUT) return WHY[code];
  if (invite) return `The relay doesn't take this computer's invite any more, or it is closed for now. A new invite goes in with ${enter}, in a terminal.`;
  return `The relay wants an invite, or it is closed for now. With a code from whoever runs it, in a terminal: ${enter}`;
};
const REASON = { 4401: "key", 4403: "pass", 4409: "twice", 4429: "limit", 4430: "full", 1013: "full" }; // the same in a word. Everything else is "offline"
const SLOW = { 4401: 300e3, 4403: 300e3, 4409: 60e3, 4429: 60e3, 4430: 60e3, 1013: 60e3 }; // no use trying these again at once
const failed = (detail, why) => Object.assign(new Error(detail), { why });
const RESTART_MS = 2.5e3; // when the relay restarts, computers come back within this, each at a moment of its own; phones after them

export class RelayHost {
  // list(): { phones: [keys], pair: { key, ttl } | null }. onCall(call): whether to take it; onLine(line, call): it's open.
  // passes(): the invites this computer has, the one to try first in front. onPass(pass, taken): whether the relay has taken this computer with that
  // one, or with none (""). fresh(): resolves to whether there is another by now, once none of them is good. shut(): what to say then, and why in a
  // word, if not what an invite needs. onState(): `state`, `detail` or `why` has changed. onFault(error): something here failed on what came in.
  constructor({ url, passes = () => [], identity, load, list, onCall, onLine, onPass = () => {}, fresh = async () => false, shut = () => null, onState = () => {}, onFault = () => {}, log = () => {}, random = Math.random }) {
    Object.assign(this, { url, passes, identity, load, list, onCall, onLine, onPass, fresh, shut, onState, onFault, log, random });
    Object.assign(this, { wanted: false, running: false, state: "off", detail: "", why: "", line: null, seq: 0, acked: 0, calls: 0, spare: CALLS, patience: CALLS, since: Date.now(), waiters: [], lines: new Set() });
  }

  // detail: a sentence for whoever sits at the computer. why: the same in a word.
  set(state, detail = "", why = "") {
    if (this.state === state && this.detail === detail) return;
    if (state !== this.state) this.log(`relay: ${state}`);
    Object.assign(this, { state, detail, why });
    this.onState();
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
    this.settle("Cloud was turned off.", "off");
    this.set("off");
  }

  hangUp() {
    for (const l of [...this.lines]) l.close();
    this.lines.clear();
  }

  // Comes back at once on a new connection, so that the relay goes by the newest pass. Nobody notices while no phone is here.
  again() {
    if (this.state !== "on" || this.lines.size) return;
    this.anew = true;
    this.line.close();
  }

  async run() {
    if (this.running) return this.wake?.();
    this.running = true;
    this.beat = setInterval(() => this.check(), 5000);
    this.tick = Date.now();
    let tries = 0;
    const tried = new Set(); // passes, since the last pause
    let asked = false; // for another one, since then
    try {
      try {
        this.WebSocket ??= await this.load();
      } catch (e) {
        this.wanted = false;
        this.set("refused", "Part of slash-rc is missing. Install the plugin again.", "offline");
        this.settle(this.detail, "offline");
        throw e;
      }
      while (this.wanted) {
        this.set("connecting", this.detail, this.why);
        const me = this.identity(), passes = this.passes(), pass = passes.find((p) => !tried.has(p)) || passes[0] || "";
        tried.add(pass);
        const line = (this.line = new Line(this.WebSocket, this.url, { as: "host", room: me.room, key: me.route, invite: pass || undefined }, OPTIONS));
        line.onText = (m) => this.told(line, m);
        line.onFault = this.onFault;
        this.answerPings(line);
        const up = await line.ready.then(() => true, () => false);
        if (up && this.wanted) {
          tries = 0;
          asked = false;
          this.heard = Date.now();
          this.onPass(pass, true);
          this.set("on");
          this.update();
        }
        const code = await line.closed;
        this.line = null;
        this.hangUp(); // the relay has let its phones go, or it is out of reach and so are they
        if (!this.wanted) break;
        if (this.anew) {
          this.anew = false;
          tried.clear();
          continue;
        }
        if (code === 4403 || code === 4430) { // not good, or in use on another computer
          this.onPass(pass, false);
          if (this.passes().some((p) => !tried.has(p))) continue; // another one may do
          if (code === SHUT && !asked) {
            asked = true; // or a relay that takes nobody would have this go round and round
            if (await this.fresh()) continue;
            if (!this.wanted) break;
          }
        }
        asked = false;
        tried.clear();
        tries++;
        const [said, reason] = (code === SHUT && this.shut()) || [];
        const text = said || why(code, { invite: pass }) || (up ? "The connection to the relay was lost. Trying again." : "The relay can't be reached. Trying again."), word = reason || REASON[code] || "offline";
        this.set(SLOW[code] ? "refused" : "down", text, word);
        if (SLOW[code] || tries > 2) this.settle(text, word); // a person may be waiting to hear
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

  // Sends the list of phones as it is now. Resolves once the relay has it; rejects when it refuses, or can't be reached in time, with `why` in a word.
  update(ms = 0) {
    if (this.line?.over === false && this.state === "on") this.line.say({ t: "acl", seq: ++this.seq, ...this.list() });
    if (!ms) return undefined;
    const want = this.state === "on" ? this.seq : this.seq + 1;
    return new Promise((resolve, reject) => {
      const w = { want, resolve, reject };
      w.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        reject(failed(this.detail || "The relay can't be reached. Check this computer's internet connection and the relay's address.", this.why || "offline"));
      }, ms);
      this.waiters.push(w);
    });
  }

  settle(detail = "", why = "") {
    for (const w of this.waiters.filter((x) => detail || x.want <= this.acked)) {
      clearTimeout(w.timer);
      this.waiters.splice(this.waiters.indexOf(w), 1);
      detail ? w.reject(failed(detail, why)) : w.resolve();
    }
  }

  told(line, m) {
    if (m.t === "ack" && Number.isSafeInteger(m.seq)) {
      this.acked = Math.max(this.acked, Math.min(m.seq, this.seq));
      return this.settle();
    }
    if (m.t !== "call" || typeof m.c !== "string" || !ID.test(m.c) || !isKey(m.key) || (m.as !== "phone" && m.as !== "pair")) return undefined;
    const call = { c: m.c, as: m.as, key: m.key }, now = Date.now();
    for (const what of ["spare", "patience"]) this[what] = Math.min(CALLS, this[what] + (now - this.since) / CALL_MS);
    this.since = now;
    // An honest relay never asks for that much. Every refusal is an answer as well, so there is an end to those too.
    if (this.patience < 1 || line.ws.bufferedAmount > UNREAD) return line.end(4400);
    if (this.calls >= MOST_CALLS || this.spare < 1 || !this.onCall(call)) {
      this.patience--;
      return line.say({ t: "drop", c: m.c });
    }
    this.spare--;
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
