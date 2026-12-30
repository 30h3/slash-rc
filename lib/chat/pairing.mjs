// Pairing somebody in a chat app, the way a phone is paired through Cloud: who writes to the bot while the computer waits for
// it gets a number of their own, and is let in when that number is typed on this computer. The computer never shows it, so
// nothing that reads its screen or runs on it can let anybody in, and neither can writing to the bot.
import crypto from "node:crypto";

const TRIES = 3; // wrong numbers
const MOST = 10; // people who may ask: anybody in a workspace can write to a bot

export class ChatPairing {
  constructor({ minutes, onEnd }) {
    Object.assign(this, { onEnd, expires: Date.now() + minutes * 60e3, asked: new Map(), wrong: 0, over: "" });
    this.timer = setTimeout(() => this.end("expired"), minutes * 60e3);
    this.timer.unref?.();
  }

  // The number for somebody who wrote to the bot, the same one each time they do. Null when too many have.
  number(who, reply) {
    const key = `${who.team} ${who.id}`;
    if (!this.asked.has(key)) {
      if (this.asked.size >= MOST) return null;
      let n;
      do n = String(crypto.randomInt(1e6)).padStart(6, "0"); while (this.has(n));
      this.asked.set(key, { who, number: n });
    }
    const a = this.asked.get(key);
    a.reply = reply;
    return a.number;
  }

  // Whether somebody has this number.
  has(number) {
    return [...this.asked.values()].some((a) => a.number === number);
  }

  // Who has the number that was typed, once: `add` writes them down. If that throws, the number is still good. A wrong one counts.
  take(text, add = () => {}) {
    const typed = Buffer.from(text.padEnd(6).slice(0, 6));
    const a = [...this.asked.values()].find((x) => crypto.timingSafeEqual(Buffer.from(x.number), typed));
    if (a) {
      a.person = add(a.who);
      this.end("paired");
    } else if (++this.wrong >= TRIES) this.end("tries");
    return a || null;
  }

  get left() {
    return TRIES - this.wrong;
  }

  end(why) {
    if (this.over) return;
    this.over = why;
    clearTimeout(this.timer);
    this.onEnd(why);
  }
}
