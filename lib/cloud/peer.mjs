// One paired phone, connected through a relay: opens and seals its frames, and hands its requests to the core.
import crypto from "node:crypto";
import { SESSION, answer } from "../../web/channel.js";

const PING_MS = 20e3; // a phone takes 50 s of silence for a lost connection
const FIRST_MS = 10e3; // to finish the handshake and say hello
const LOST_MS = 150e3; // without a word from the phone, which answers every ping
const WINDOW = 128 * 1024; // sent, and not yet known to have arrived: over this, the rest of a conversation waits
const MOST_WAITING = 4 * 1024 * 1024; // a phone that far behind takes nothing in, or won't say so
const MOST_OPEN = 16; // requests being answered at once
const METHODS = new Set(["GET", "POST", "DELETE"]);

export class Peer {
  // still(): whether the phone is paired, asked again at every step. onUp(): it has proved who it is.
  constructor({ line, dev, core, still, onUp, log = () => {} }) {
    Object.assign(this, { line, dev, core, still, onUp, log, up: false, last: 0, open: 0, heard: Date.now(), sent: 0, aside: 0, asked: 0, got: 0, had: 0, marks: [], full: false });
    line.closed.then(() => this.gone());
  }

  async serve(who, { s, rs, psk }) {
    const first = setTimeout(() => this.line.close(), FIRST_MS);
    try {
      this.channel = (await answer(this.line, SESSION, who, { s, rs, psk })).channel;
      this.line.listen((frame) => this.frame(frame));
      while (!this.up && !this.line.over) await Promise.race([this.line.closed, new Promise((r) => { this.ready = r; })]);
    } catch {
      this.line.close(); // not the phone it should be, or a replayed or altered handshake
    } finally {
      clearTimeout(first);
    }
  }

  // The phone answers every ping in turn, so an answer says that all that was sent before that ping has arrived. The networks
  // and the relay in between can hold megabytes, and a prompt sent behind those would come too late to be any use.
  // aside: a piece of a picture or a file. Those don't fill the window: two that load at once would keep it full until both are here, and a prompt
  // would wait as long.
  say(m, aside = false) {
    for (const f of this.channel.pack(m)) {
      if (!this.counts(f.length)) return;
      this.line.send(f);
      this.sent += f.length;
      if (aside) this.aside += f.length;
    }
    if (m.k !== "ping" && this.sent - this.asked >= WINDOW / 4) this.ping();
    if (this.sent - this.got > MOST_WAITING) this.line.close();
  }

  // A guest's bytes, both ways (`spent` in lib/guests.mjs). With the last of them the line is closed.
  counts(n) {
    if (this.dev.via !== "guest" || this.core.guests.spent(n, this.dev.guest)) return true;
    this.line.close();
    return false;
  }

  ping() {
    this.marks.push([(this.asked = this.sent), this.sent - this.aside]);
    this.say({ k: "ping" });
  }

  get waiting() {
    return this.sent - this.aside - this.had;
  }

  pong() {
    [this.got, this.had] = this.marks.shift() ?? [this.got, this.had];
    if (!this.full || this.waiting > WINDOW / 2) return;
    this.full = false;
    this.core.sync(this.conn);
  }

  frame(f) {
    let m;
    if (!this.counts(f.length)) return undefined;
    try { m = this.channel.take(f); } catch { return this.line.close(); }
    if (!m) return undefined;
    this.heard = Date.now();
    if (!this.still()) return this.line.close();
    // Only now is it sure that this is the phone, here and now: a recorded handshake can be sent again, but not finished.
    if (!this.up) return m.k === "open" ? this.attach(m) : this.line.close();
    if (m.k === "req") return this.request(m);
    if (m.k === "pong") this.pong();
    if (m.k === "ping") this.say({ k: "pong" });
    return undefined; // or a kind from a newer app
  }

  attach(m) {
    this.up = true;
    this.ready?.();
    this.onUp(this);
    this.conn = {
      id: crypto.randomBytes(9).toString("base64url"),
      dev: this.dev,
      send: (e, d) => this.say({ k: "ev", e, d }),
      busy: () => (this.full ||= this.waiting > WINDOW),
      close: () => this.line.close(),
    };
    this.beat = setInterval(() => (Date.now() - this.heard > LOST_MS ? this.line.close() : this.ping()), PING_MS);
    this.core.attach(this.conn, { watch: m.watch && typeof m.watch === "object" ? m.watch : null, visible: m.visible !== false });
  }

  async request({ id, m, p, b }) {
    // Numbers go up, so nothing is answered twice.
    if (!Number.isSafeInteger(id) || id <= this.last || !METHODS.has(m) || typeof p !== "string" || p.length > 200) return this.line.close();
    this.last = id;
    if (this.open >= MOST_OPEN) return this.say({ k: "res", id, s: 429, b: { error: "Too many requests. Wait a moment.", code: "slow" } });
    this.open++;
    let out;
    try {
      out = await this.core.api(this.dev, m, p, b && typeof b === "object" && !Array.isArray(b) ? b : {}, this.conn);
    } catch (e) {
      this.log("error answering a phone", e);
      out = { status: 500, body: { error: "Something went wrong on the computer." } };
    } finally {
      this.open--;
    }
    if (!this.line.over) this.say({ k: "res", id, s: out.status, b: out.body }, m === "GET" && p.endsWith("/picture"));
    return undefined;
  }

  gone() {
    clearInterval(this.beat);
    if (this.conn) this.core.detach(this.conn);
  }
}
