// How a new phone gets in by a number. It is signed in to an account and waits at that account's door, where it shows six digits. A person types them on
// a device that is in already, a computer or another phone, and that one lets it in. docs/cloud/protocol.md has all of it, under "At the door".
//
// The account service carries what the two say to each other, and nothing here relies on it: it may lie, and somebody else may be signed in to the same
// account. The digits are the password of an exchange (cpace.js) in which whoever takes the place of one end has one guess for each run. How many runs
// there are is up to the two ends, so the limits are kept here.
//
// The phone's browser and the daemon run this same file. What it needs is handed in:
//   ask(path, said, { signal }): sends something to the account service as this device, and gives the answer. It throws an error with a `code`: the service's,
//     "often" if there were too many requests, or "away" if no answer came. It is asked for the same again then: what is said twice counts once.
//   host: the account service's, as in its address. clock(): milliseconds. sleep(ms, signal): shorter if that is aborted. random(n): that many bytes.
import { Channel } from "./channel.js";
import { finish, start } from "./cpace.js";
import { fromB64u, toB64u } from "./encode.js";
import { LinkError } from "./link-base.js";
import { Cipher, bytes, concat } from "./noise.js";
import { hkdf, sha256 } from "./vendor/noble-cloud.js";

const NAME = "slash-rc door v1", VERSION = 1;
const ID = 16, POINT = 32, TAG = 64; // bytes
const SEC = 1e3, MINUTE = 60 * SEC;

// What each end allows, whatever the service says.
export const MOST = {
  doors: 5, // that a device tries a number at. Each is one guess for somebody who waits there without knowing it
  visits: 5, // that a phone answers for one number. Each is one guess as well
  numbers: 6, // that a phone shows before it stops
  codes: 20, // for one phone, together with the computers that couldn't be reached. As many as an account has fit into one message
  texts: 64, // that a phone reads for one number. The service passes on no more than that, and one that does would only keep the phone busy
};
const GOOD = 10 * MINUTE; // for a number
const WAIT = 25 * SEC; // the longest that the service holds a request, and that a phone may take to answer: somebody may have to wake it
const OTHERS = 5 * SEC; // for the others to answer, once the number was right for one
const OUTCOME = 12 * SEC; // for the device that got the last answer to come back with the right tag
const QUIET = MINUTE; // without a word from the device that lets this phone in
const GATHER = [1.5 * SEC, 4 * SEC, 8 * SEC, 8 * SEC, 8 * SEC]; // for codes, before those that are there go out together. The service takes 8 messages from one end in one run

const no = (code, words) => new LinkError(words, { code });
const pause = (ms, signal) => new Promise((done) => { const t = setTimeout(done, ms); signal?.addEventListener("abort", () => { clearTimeout(t); done(); }, { once: true }); });
const chance = (n) => crypto.getRandomValues(new Uint8Array(n));
const isId = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{22}$/.test(v);
const many = (v) => (Array.isArray(v) ? v : []);
const called = (v) => (typeof v === "string" ? v.replace(/\p{C}+/gu, " ").trim().slice(0, 40) : "");
const read = (text) => { try { return fromB64u(text); } catch { return new Uint8Array(0); } };
const seconds = (ms) => Math.max(1, Math.min(WAIT / SEC, Math.ceil(ms / SEC)));
// How long to wait before the same is asked again, for the nth time, after an error that may pass. 0 for any other.
const rest = ({ code }, n) => (code === "often" ? 12 * SEC : code === "away" || code === "later" ? Math.min(SEC * 2 ** n, 10 * SEC) : 0);

// Six digits, each number as likely as any other.
export function sixDigits(random = chance) {
  for (;;) {
    const n = random(4).reduce((all, byte) => all * 256 + byte, 0);
    if (n < 4294e6) return String(n % 1e6).padStart(6, "0");
  }
}

// One run, at one of its ends. mine: "visit" for the device that comes to a door, "door" for the phone that waits there.
export class Run {
  constructor({ number, host, door, visit, mine }) {
    Object.assign(this, { door, visit, mine, who: { password: number, channel: `${NAME}\0${host}`, sid: concat(fromB64u(door), fromB64u(visit)) } });
  }

  // Makes this end's message, `public`. secret: 32 random bytes, for this run alone.
  async begin(secret) {
    return Object.assign(this, await start(this.who, secret));
  }

  // With the other end's message there is a key: this end's `tag`, check() for the other one's, and seal() and open() for what comes after them. Throws if
  // that message makes the key predictable. What the other end has sealed isn't to be opened before its tag is right: one sealed text can be made to
  // open under many keys, and would be a guess at as many numbers.
  async meet(theirs) {
    const comes = this.mine === "visit", own = { public: this.public, about: this.mine }, other = { public: theirs, about: comes ? "door" : "visit" };
    const { key, tag, check } = await finish({ sid: this.who.sid, secret: this.secret, mine: comes ? "a" : "b", a: comes ? own : other, b: comes ? other : own });
    const way = (about) => new Cipher(hkdf(sha256, key, bytes(NAME), bytes(about), 32));
    const channel = new Channel({ tx: way(own.about), rx: way(other.about), hash: null }, { most: 4096 });
    return Object.assign(this, { tag, check, seal: (message) => channel.pack(message)[0], open: (frame) => channel.take(frame) });
  }
}

// What the two say, as text. First the device that comes: which version, and its point. The phone: its point, its tag, and sealed what it is called. Then
// the device again: its tag, and sealed who it is; after that only what is sealed.
export const comes = (run) => toB64u(concat(new Uint8Array([VERSION]), run.public));
export const answers = (run, message) => toB64u(concat(run.public, run.tag, run.seal(message)));
export const lets = (run, message) => toB64u(concat(run.tag, run.seal(message)));

// ---------- the phone that wants in ----------

export class Door {
  // name: what this phone is called. onNumber(digits): show them; with null there are none to show at the moment. onIn({ from, codes }): the number was
  // typed on a device called `from`, and these are the codes that have come from it since the last time, none at first. Each is a pairing code for this
  // phone alone and good for three minutes, so go to its computer at once.
  constructor({ ask, host, name, onNumber = () => {}, onIn = () => {}, clock = () => Date.now(), sleep = pause, random = chance }) {
    Object.assign(this, { ask, host, name, onNumber, onIn, clock, sleep, random, over: false, next: false, trying: null });
  }

  // Waits until somebody lets this phone in: { from, codes, missing, whole }. missing: what the computers are called that couldn't be reached. whole: false if the
  // other device broke off before it was done. null after leave(). Throws a LinkError with words for the person if nothing comes of it.
  async stand() {
    let door = null;
    try {
      for (let n = 0; n < MOST.numbers && !this.over; n++) {
        door = toB64u(this.random(ID));
        this.next = false;
        const got = await this.once(door, sixDigits(this.random));
        this.onNumber(null);
        if (got) return got;
      }
      if (this.over) return null;
      throw no("tries", "Nobody let this phone in with six numbers. If somebody else tried them, they are signed in to your account: sign out everywhere else on its page. Then start again.");
    } finally {
      if (door) this.ask("doors/leave", { door }, {}).catch(() => {}); // nobody waits for that: it would go by itself as well
    }
  }

  // A new number, because the person wants one. The app is back on screen, where what it waited for may be long dead. The person has gone elsewhere.
  again() { this.next = true; this.trying?.abort(); }
  wake() { this.trying?.abort(); }
  leave() { this.over = true; this.trying?.abort(); }

  // Asks until there is an answer. A phone loses its connection at times, and goes on where it was. Gives nothing if again() or leave() came first.
  async asks(path, said, ends) {
    for (let n = 0; !this.over && !this.next;) {
      const { signal } = this.trying = new AbortController();
      try { return await this.ask(path, said, { signal }) ?? {}; } catch (e) {
        if (signal.aborted) continue;
        const ms = rest(e, n++);
        if (!ms || this.clock() + ms > ends) throw e;
        await this.sleep(ms, signal);
      }
    }
    return null;
  }

  // Everything that is said at this door, one after the other, until `at.ends`, or until it is gone. at.say: what this phone says meanwhile.
  async* heard(at) {
    const have = new Map(); // how much of each visit
    for (let left = MOST.texts; this.clock() < at.ends;) {
      const now = this.clock(), say = at.say.splice(0);
      const got = await this.asks("doors/talk", { door: at.door, say, have: [...have], wait: seconds(at.ends - now) }, at.ends).catch((e) => { if (e.code !== "door") throw e; });
      if (!got) return;
      for (const visit of many(got.gone)) have.delete(visit);
      if (at.by && !have.has(at.by.visit)) return;
      for (const [visit, text] of many(got.said).map(many)) {
        if (!left--) return;
        if (!isId(visit)) continue;
        have.set(visit, (have.get(visit) ?? 0) + 1);
        yield [visit, text];
      }
      if (!many(got.said).length && this.clock() - now < SEC) await this.sleep(SEC); // it should have waited
    }
  }

  // One number, at a door of its own. Gives what came of it, or nothing if it takes another number.
  async once(door, number) {
    const at = { door, say: [], ends: this.clock() + GOOD, by: null }, runs = new Map(), got = { from: "", codes: [], missing: [], whole: false };
    let answered = 0;
    if (!await this.asks("doors", { door }, this.clock() + 15 * SEC)) return null;
    this.onNumber(number);
    for await (const [visit, text] of this.heard(at)) {
      let said = read(text);
      if (!runs.has(visit)) {
        const run = !at.by && answered < MOST.visits ? await this.answer({ number, host: this.host, door, visit, mine: "door" }, said) : null;
        runs.set(visit, run); // once for each of them, whatever comes under that name later
        if (!run) continue;
        at.say.push([visit, 0, answers(run, { k: "name", name: called(this.name) })]);
        if (++answered < MOST.visits) continue;
        this.onNumber(null);
        at.ends = Math.min(at.ends, this.clock() + OUTCOME);
        continue;
      }
      const run = runs.get(visit);
      if (!run || (at.by && at.by !== run)) continue;
      if (!at.by) {
        if (!await run.check(said.subarray(0, TAG))) { runs.set(visit, null); continue; }
        at.by = run;
        this.onNumber(null);
        said = said.subarray(TAG);
      }
      at.ends = this.clock() + QUIET;
      let message;
      try { message = run.open(said); } catch { throw no("changed", "Something between your devices changed what they said to each other. Start again, and tell whoever runs the account service."); }
      if (message.k !== "in") continue;
      const codes = many(message.codes).filter((code) => typeof code === "string").slice(0, MOST.codes - got.codes.length);
      got.from ||= called(message.from) || "your other device";
      got.codes.push(...codes);
      got.missing.push(...many(message.missing).slice(0, MOST.codes - got.missing.length).map(called));
      this.onIn({ from: got.from, codes });
      if (message.end) return { ...got, whole: true };
    }
    if (at.by && !got.codes.length && !this.over && !this.next) throw no("cut", `The connection to ${got.from} broke off. Start again with a new number.`);
    return at.by && got.codes.length ? got : null;
  }

  // The answer to somebody who came to the door, with a secret of its own. None for what nobody honest sends.
  async answer(who, said) {
    if (said.length !== 1 + POINT || said[0] !== VERSION) return null;
    const run = await new Run(who).begin(this.random(POINT));
    return run.meet(said.subarray(1)).catch(() => null);
  }
}

// ---------- the device that is in already ----------

export class Opener {
  // from: what this device is called. used: the numbers that were tried here, and when. Keep it, or this, for as long as the device runs.
  constructor({ ask, host, from, used = new Map(), clock = () => Date.now(), sleep = pause, random = chance }) {
    Object.assign(this, { ask, host, from, used, clock, sleep, random });
  }

  // Lets in the phone that shows this number, and gives what it is called: { name }. give({ name }, more) is called once the number has turned out to be right
  // for one phone. It makes the pairing codes, calls more({ codes, missing }) as they come, any number of times, and is done when there are no more. Of a code
  // only what stands behind the "#" goes along, which is all of it. Throws a LinkError with words for the person if nobody was let in.
  async letIn(typed, give, { signal } = {}) {
    const number = String(typed ?? "").replace(/[\s-]/g, "");
    if (!/^\d{6}$/.test(number)) throw no("number", "Type the six digits that the new phone shows.");
    for (const [one, at] of this.used) if (at + 6 * GOOD < this.clock()) this.used.delete(one);
    if (this.used.has(number)) throw no("used", "That number has been tried already. Get a new one on the phone, and type that.");
    this.used.set(number, this.clock());
    const run = await this.find(number, signal);
    let n = 0;
    const say = async (text) => {
      const { gone } = await this.asks("visits", { say: [[run.door, run.visit, ++n, text]], have: [[run.visit, 1]], wait: 0 }, signal, this.clock() + WAIT);
      if (many(gone).includes(run.visit)) throw no("gone", "The phone went away before it was in. Open slash-rc on it, and type the number that it shows now.");
    };
    await say(lets(run, { k: "in", from: called(this.from), codes: [] })); // at once, so that the phone knows
    const codes = [], missing = [], done = new AbortController();
    let left = MOST.codes;
    const more = (some) => {
      for (const [list, of, as] of [[codes, some.codes, (code) => code.slice(code.indexOf("#"))], [missing, some.missing, called]]) for (const one of many(of)) if (left-- > 0) list.push(as(one));
    };
    const given = (async () => give({ name: run.name }, more))().finally(() => done.abort());
    given.catch(() => {}); // it is looked at below
    for (const ms of GATHER) {
      if (!done.signal.aborted) await this.sleep(ms, done.signal);
      if (done.signal.aborted || !codes.length) continue;
      await say(toB64u(run.seal({ k: "in", codes: codes.splice(0) })));
    }
    const [{ reason }] = await Promise.allSettled([given]);
    await say(toB64u(run.seal({ k: "in", codes, missing, end: true }))); // also if there is none
    if (reason) throw reason;
    return { name: run.name };
  }

  // Goes to every door of the account with this number. It has to be right at exactly one of them.
  async find(number, signal) {
    let guessed = false; // somebody had a guess at this number
    try {
      const { doors } = await this.asks("look", {}, signal, this.clock() + WAIT), open = new Map(), right = [];
      for (const door of [...new Set(many(doors))].filter(isId).slice(0, MOST.doors)) {
        const run = await new Run({ number, host: this.host, door, visit: toB64u(this.random(ID)), mine: "visit" }).begin(this.random(POINT));
        open.set(run.visit, run);
      }
      if (!open.size) throw no("none", "No phone is waiting. Open slash-rc on the new phone and sign in to this account. It shows a number then.");
      let say = [...open.values()].map((run) => [run.door, run.visit, 0, comes(run)]), ends = this.clock() + WAIT, gone = 0;
      while (open.size && this.clock() < ends) {
        const now = this.clock(), before = open.size, got = await this.asks("visits", { say, have: [...open.keys()].map((visit) => [visit, 0]), wait: seconds(ends - now) }, signal, ends);
        say = [];
        for (const visit of many(got.gone)) if (open.delete(visit)) gone++;
        for (const [visit, text] of many(got.said).map(many)) {
          const run = open.get(visit), said = read(text);
          if (!open.delete(visit) || !await run.meet(said.subarray(0, POINT)).catch(() => null)) continue;
          guessed = true;
          if (!await run.check(said.subarray(POINT, POINT + TAG))) continue;
          try { run.name = called(run.open(said.subarray(POINT + TAG)).name) || "a phone"; } catch { /* it was changed on its way */ }
          right.push(run);
          ends = Math.min(ends, this.clock() + OTHERS);
        }
        if (open.size === before && this.clock() - now < SEC) await this.sleep(SEC, signal); // it should have waited
      }
      if (right.length > 1) throw no("two", "Two devices in this account show that number, so nobody was let in. Sign out everywhere else on your account's page. Then get a new number on the phone.");
      if (right[0]?.name) return right[0];
      if (right.length) throw no("changed", "Something between your devices changed what they said to each other, so nobody was let in. Get a new number on the phone, and tell whoever runs the account service.");
      if (guessed) throw no("wrong", "That isn't the number on the phone. Look again, and type the one that it shows now.");
      if (gone && !open.size) throw no("gone", "The phone has stopped waiting. Open slash-rc on it, and type the number that it shows now.");
      throw no("silent", "The phone didn't answer. Open slash-rc on it, leave it open, and type the number again.");
    } finally {
      if (!guessed) this.used.delete(number); // nobody has had anything from it
    }
  }

  async asks(path, said, signal, ends) {
    for (let n = 0; ; n++) {
      try { return await this.ask(path, said, { signal }) ?? {}; } catch (e) {
        const ms = signal?.aborted ? 0 : rest(e, n);
        if (!ms || this.clock() + ms > ends) throw e;
        await this.sleep(ms, signal);
      }
    }
  }
}
