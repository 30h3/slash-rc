// One pairing code for slash-rc Cloud, from the moment it is shown until a phone has its keys.
//
// Scanning isn't enough to get in. The phone and this computer each work out the same six-digit number from their encrypted
// connection; the phone shows it, and the person types it here. This side never shows it, so nothing that reads this
// computer's screen or its logs can pass it on. The first phone to scan claims the code. It may lose its connection and come
// back, which gives a new number, a few times at most.
//
// A code that is shown nowhere is different: slash-rc's iPhone app asked for it at home, by a tap, and got it over its sealed connection there, or it went
// sealed to one new phone whose number a person has typed. So nobody else can have it, and whoever comes with it is let in at once.
import crypto from "node:crypto";
import { PAIRING, answer } from "../../web/channel.js";
import { fromB64u, isKey, toB64u } from "../../web/encode.js";
import { claimOf, codeKeys, commitment, digits, isNonce, newNonce, proveRoom } from "../../web/pair-code.js";
import { inAlready, letIn } from "./words.mjs";

const TRIES = 3; // wrong numbers
const DROPS = 6; // connections
const KEEP_MS = 20e3;

export class CloudPairing {
  // known: the phone that this code is for, if it is shown nowhere: { name }, with `id`, what it has at home, or with `own`, that it is the person's own, and `by`,
  // which phone let it in. Or with `guest`, { person, user, of }, for a guest's phone: that is settled here and now, and nothing that the phone says changes it. who: which phone asked for the code. add(phone): keeps the phone and returns it with its id and keys.
  // fresh: it was made while this computer was in no account. onEnd(why): the code is over.
  constructor({ minutes, command, computer, version, known = null, fresh = false, add, remove, onEnd, log = () => {} }) {
    this.secret = new Uint8Array(crypto.randomBytes(32));
    Object.assign(this, codeKeys(this.secret), { command, computer, version, known, fresh, add, remove, onEnd, log, expires: Date.now() + minutes * 60e3 });
    Object.assign(this, { phone: null, number: null, wrong: 0, drops: 0, device: null, stored: false, line: null, over: "" });
    this.timer = setTimeout(() => this.end("expired"), minutes * 60e3);
    this.timer.unref?.();
    this.done = new Promise((resolve) => { this.settle = resolve; }); // true once the phone has its keys
  }

  get ttl() {
    return Math.max(1, Math.ceil((this.expires - Date.now()) / 1000));
  }
  // What brings this computer into an account, once somebody has said yes on the phone that scanned the code. A secret like the code.
  get claim() {
    return claimOf(this.secret);
  }

  // A phone that scanned the code, over a line the relay joined. `me`: this computer's keys.
  async serve(line, who, me) {
    if (this.over || ++this.drops > DROPS) {
      if (!this.over) this.end("drops");
      return line.close();
    }
    const slow = setTimeout(() => line.close(), 15e3);
    try {
      const { channel, about, key } = await answer(line, PAIRING, who, { s: me.noise, psk: this.psk, hello: { name: this.known?.guest ? `@${this.known.guest.of}` : this.computer, v: this.version } }); // a guest doesn't hear what a computer is called that shares nothing with them
      const say = (m) => { for (const f of channel.pack(m)) line.send(f); };
      const next = async () => { for (;;) { const m = channel.take(await line.next()); if (m) return m; } };
      const id = toB64u(key);
      if (this.phone && this.phone.key !== id) {
        this.log("a second phone tried a pairing code");
        say({ k: "refused", why: "used" });
        return line.close();
      }
      if (!isKey(about?.route)) return line.close(); // a relay would refuse it, and the whole list with it
      this.phone ??= { key: id, route: about.route, name: String(about.name || ""), ua: String(about.ua || "") };
      this.line?.close(); // its earlier connection
      Object.assign(this, { line, say, number: null });
      const mine = newNonce();
      say({ k: "commit", c: commitment(mine), room: proveRoom(me.route, channel.hash) });
      const theirs = await next();
      if (theirs.k !== "nonce" || !isNonce(theirs.n)) return line.close();
      say({ k: "reveal", n: toB64u(mine) });
      if (this.over || this.line !== line) return line.close();
      clearTimeout(slow);
      const { id: from, name, own, by, guest } = this.known || {};
      if (this.known) this.device ??= this.add({ ...this.phone, ...(guest ? { guest } : { name, from, own, by }) });
      else this.number = digits(channel.hash, fromB64u(theirs.n), mine);
      if (this.device) this.hand(); // or it was let in while its connection was gone
      else this.log("a phone scanned the pairing code");
      const alive = setInterval(() => say({ k: "ping" }), KEEP_MS);
      try {
        for (;;) {
          const m = await next();
          if (m.k !== "stored" || !this.device) continue;
          this.stored = true;
          return this.end("paired");
        }
      } finally {
        clearInterval(alive);
      }
    } catch (e) {
      if (e.code === "room") this.end("room"); // the phone hears why
      line.close(); // cut off, altered, or somebody without the code
    } finally {
      clearTimeout(slow);
      if (this.line === line) Object.assign(this, { line: null, number: null });
    }
    return undefined;
  }

  hand() {
    this.say({ k: "paired", device: { id: this.device.id, name: this.device.name, created: this.device.created }, psk: this.device.psk });
  }

  // The number the person read off their phone. Whoever types that here says that the phone is their own.
  async confirm(text) {
    if (this.known) return { ok: false, message: "No code is waiting for a number." };
    if (this.device) return { ok: true, message: inAlready(this.device) };
    if (!/^\d{6}$/.test(text)) return { ok: false, message: `Type the 6-digit number your phone shows, as in ${this.command} confirm 123456.` };
    if (!this.phone) return { ok: false, message: "No phone has scanned the code yet. Scan it first: your phone then shows a number." };
    if (!this.number) return { ok: false, message: "Your phone lost its connection. Open slash-rc on it again and use the number it shows then." };
    if (text !== this.number) {
      if (++this.wrong >= TRIES) {
        this.end("tries");
        return { ok: false, wrong: true, message: `That was the third wrong number, so the code is cancelled and the phone was turned away. Type ${this.command} cloud pair for a new one.` };
      }
      const left = TRIES - this.wrong;
      return { ok: false, wrong: true, message: `That isn't the number on your phone. Look again: ${left === 1 ? "one try is" : `${left} tries are`} left.` };
    }
    this.device = this.add({ ...this.phone, own: true });
    this.hand();
    await Promise.race([this.done, new Promise((r) => { setTimeout(r, 5000).unref?.(); })]);
    return { ok: true, message: letIn(this.device, this.stored ? "" : "It seems to have lost its connection: open slash-rc on it again to finish. ") };
  }

  // The phone came in with its new keys. It has them, then, even if its last word while pairing was lost.
  arrived(id) {
    if (this.device?.id !== id) return;
    this.stored = true;
    this.end("paired");
  }

  end(why) {
    if (this.over) return;
    this.over = why;
    clearTimeout(this.timer);
    if (this.line && why !== "paired") this.say({ k: "refused", why });
    this.line?.close();
    if (this.device && !this.stored) this.remove(this.device); // it never got its keys, so it could never come in
    this.settle(this.stored);
    this.onEnd(why);
  }
}
