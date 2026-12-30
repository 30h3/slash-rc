// "Manage studio from this phone": a phone that is in already, and comes through Cloud, gets a number from this computer and shows it. Whoever types that number
// here says by it that the phone is their own (`manages` in lib/core.mjs). So nobody has to say by a name which phone they mean: a phone chooses that itself.
//
// The number goes to that phone alone, over its own connection. This computer shows it nowhere, writes it down nowhere and tells it to nobody else, so what
// runs here, reads its screen or was put on a schedule can't know it.
import crypto from "node:crypto";
import { yoursNow } from "./cloud/words.mjs";

const GOOD_MS = 10 * 60e3, TRIES = 3; // wrong numbers

export class Numbers {
  // own(phone): writes down that it is the person's own, and gives { id, name }, or null if there is no such phone. ended(phone): its number isn't good any more.
  constructor({ own, ended }) {
    Object.assign(this, { own, ended, all: new Map() }); // by phone: { number, expires, wrong, timer }
  }

  // Those that are good right now, [phone, …] each. Time goes on while a computer sleeps, and a timer doesn't, so the clock counts as well.
  get good() {
    return [...this.all].filter(([, a]) => a.expires > Date.now());
  }

  waits(phone) {
    return this.good.some(([id]) => id === phone);
  }

  has(number) {
    return this.good.some(([, a]) => a.number === number);
  }

  // A new number for this phone, in place of the one that it had. taken(n): whether somebody else waits with that one, who would be let in with it.
  give(phone, taken) {
    this.drop(phone);
    let number;
    do number = String(crypto.randomInt(1e6)).padStart(6, "0"); while (this.has(number) || taken(number));
    const expires = Date.now() + GOOD_MS, timer = setTimeout(() => this.end(phone), GOOD_MS);
    timer.unref?.();
    this.all.set(phone, { number, expires, wrong: 0, timer });
    return { number, expires };
  }

  // The number that a person typed. Once it was right it is used up. If that can't be written down this throws, and it is still good. A wrong one counts for each
  // phone that waits.
  confirm(text) {
    if (!/^\d{6}$/.test(text)) return { ok: false, message: "Type the 6-digit number that your phone shows." };
    const { good } = this, [id] = good.find(([, a]) => a.number === text) || [];
    if (id) {
      const phone = this.own(id);
      this.drop(id);
      return phone ? { ok: true, message: yoursNow(phone) } : { ok: false, message: "That phone isn't paired with this computer any more." };
    }
    for (const [phone, a] of good) if (++a.wrong >= TRIES) this.end(phone);
    const left = TRIES - Math.min(...good.map(([, a]) => a.wrong));
    return { ok: false, wrong: true, message: left ? `That isn't the number on your phone. Look again: ${left === 1 ? "one try is" : `${left} tries are`} left.` : "That was the third wrong number, so it isn't good any more. Your phone can show you a new one." };
  }

  drop(phone) {
    clearTimeout(this.all.get(phone)?.timer);
    return this.all.delete(phone);
  }

  end(phone) {
    if (this.drop(phone)) this.ended(phone);
  }
}
