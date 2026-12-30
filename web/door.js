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
//   host: the account service's, as in its address. account: the account's name, for what is said to the person. Two people who are signed in to two accounts
//     see it there at once.
//   store: { load(), save(x) } keeps plain JSON for this device, also when it starts anew. load() gives what save() got last, or null, and save() throws if
//     it can't write. How often a number may be guessed at depends on it, so nothing is let in without it.
//   clock(): milliseconds. sleep(ms, signal): shorter if that is aborted. random(n): that many bytes.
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
  doors: 3, // that a device tries a number at. Each is one guess for somebody who waits there without knowing it
  visits: 3, // that a phone lets come for one number, whatever they bring. Each is one guess as well
  numbers: 6, // that a phone shows before it stops, and that others may have come for before only a person can go on
  codes: 20, // for one phone, together with the computers that couldn't be reached. As many as an account has fit into one message
  texts: 24, // that a phone reads for one number. The service passes on no more than that, and one that does would only keep the phone busy
};
const GOOD = 10 * MINUTE; // for a number. What was tried is remembered for as long
const WAIT = 25 * SEC; // the longest that the service holds a request, and that a phone may take to answer: somebody may have to wake it
const OTHERS = 5 * SEC; // for the others to answer, once the number was right for one
const OUTCOME = 12 * SEC; // for the device that got the last answer to come back with the right tag
const QUIET = MINUTE; // without a word from the device that lets this phone in
const GATHER = [1.5 * SEC, 4 * SEC, 6 * SEC, 8.5 * SEC]; // for codes, before those that are there go out together: 20 seconds in all. The service takes 8 messages from one end in one run
const LAST = 15 * SEC; // for the phone's last word to arrive

const no = (code, words) => new LinkError(words, { code });
const pause = (ms, signal) => new Promise((done) => { const t = setTimeout(done, ms); signal?.addEventListener("abort", () => { clearTimeout(t); done(); }, { once: true }); });
const chance = (n) => crypto.getRandomValues(new Uint8Array(n));
const isId = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{22}$/.test(v);
const many = (v) => (Array.isArray(v) ? v : []);
const called = (v) => (typeof v === "string" ? v.replace(/\p{C}+/gu, " ").trim().slice(0, 40) : "");
const read = (text) => { try { return fromB64u(text); } catch { return new Uint8Array(0); } };
const whose = (account) => (called(account) ? `${called(account)}'s account` : "this account");
const kept = (store) => { if (!store?.load || !store.save) throw new Error("the door needs a store"); return store; };
const write = (store, what) => { try { store.save(what); } catch { throw no("disk", "This device couldn't write down that a number was tried, and without that nothing is let in. It may be full: make some room on it, then start again."); } };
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
// the device again: its tag, and sealed who it is; after that only what is sealed. The phone's last word is sealed as well: how many codes it has.
export const comes = (run) => toB64u(concat(new Uint8Array([VERSION]), run.public));
export const answers = (run, message) => toB64u(concat(run.public, run.tag, run.seal(message)));
export const lets = (run, message) => toB64u(concat(run.tag, run.seal(message)));

// ---------- the phone that wants in ----------

export class Door {
  // name: what this phone is called. onNumber(digits): show them; with null there are none to show at the moment. onTried(n): somebody has come with another
  // number, for the nth time. Whether that was their own typing, only the person knows. onIn({ from, codes }): the number was typed on a device called `from`,
  // and these are the codes that have come from it since the last time, none at first. Each is a pairing code for this phone alone and good for three
  // minutes, so go to its computer at once.
  constructor({ ask, host, name, account, store, onNumber = () => {}, onTried = () => {}, onIn = () => {}, clock = () => Date.now(), sleep = pause, random = chance }) {
    Object.assign(this, { ask, host, name, whose: whose(account), store: kept(store), onNumber, onTried, onIn, clock, sleep, random, over: false, next: false, tapped: false, shows: null, trying: null, tries: 0, bad: 0 });
  }

  // Waits until somebody lets this phone in: { from, codes, missing, whole }, with at least one code. missing: what the computers are called that couldn't be
  // reached. whole: false if the other device broke off before it was done. null after leave(). Throws a LinkError with words for the person if nothing comes of
  // it. tapped: a person has just asked for a number. Without that there is none for ten minutes after others have tried six in a row, also if the app
  // has started anew: each number that they come for is up to three guesses.
  async stand({ tapped = false } = {}) {
    const before = this.store.load();
    Object.assign(this, { tapped, tries: 0, bad: before?.at + GOOD > this.clock() ? before.numbers : 0 });
    let at = null;
    try {
      for (let n = 0; !this.over; n++) {
        if (this.tapped) { n = 0; this.tapped = false; this.anew(); }
        if (this.bad >= MOST.numbers) throw no("tries", `Others keep coming to this phone with numbers that aren't its own. If that isn't you, somebody else is signed in to ${this.whose}: sign out everywhere else on its page. Then start again.`);
        if (n >= MOST.numbers) throw no("nobody", "Nobody has typed this phone's number. Start again when you have a device at hand that is in already.");
        this.next = false;
        at = { door: toB64u(this.random(ID)), say: [], ends: this.clock() + GOOD, by: null, codes: [] };
        const got = await this.once(at, sixDigits(this.random)).finally(() => this.show(null));
        if (got) return got;
      }
      return null;
    } finally {
      if (at) this.bye(at);
    }
  }

  // A new number, because the person wants one. The app is back on screen, where what it waited for may be long dead. The person has gone elsewhere.
  again() { this.next = this.tapped = true; this.trying?.abort(); }
  wake() { this.trying?.abort(); }
  leave() { this.over = true; this.trying?.abort(); }

  // Of the numbers that others have come for, none counts any more.
  anew() { this.bad = 0; try { this.store.save(null); } catch { /* then they count for some minutes more */ } }

  show(number) { if (number !== this.shows) this.onNumber(this.shows = number); }

  // This phone leaves the door. If somebody let it in, they hear how many codes it has. Nobody waits for that here.
  async bye({ door, by, codes }) {
    const say = by ? [[by.visit, 1, toB64u(by.seal({ k: "got", codes: codes.length }))]] : [], ends = this.clock() + LAST;
    for (let n = 0; ; n++) {
      try { return await this.ask("doors/leave", { door, say }, {}); } catch (e) {
        const ms = by ? rest(e, n) : 0; // without a word the door goes by itself as well
        if (!ms || this.clock() + ms > ends) return null;
        await this.sleep(ms);
      }
    }
  }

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

  // Everything that is said at this door, one after the other, until `at.ends`. at.say: what this phone says meanwhile.
  async* heard(at) {
    const have = new Map(); // how much of each visit
    for (let left = MOST.texts; this.clock() < at.ends;) {
      const now = this.clock(), say = at.say.splice(0);
      const got = await this.asks("doors/talk", { door: at.door, say, have: [...have], wait: seconds(at.ends - now) }, at.ends).catch((e) => {
        if (e.code !== "door") throw e;
        if (at.ends - this.clock() > MINUTE) throw no("place", `Too many devices are waiting in ${this.whose}, so this phone has lost its place. If they aren't yours, sign out everywhere else on its page. Then start again.`);
      });
      if (!got) return;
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
  async once(at, number) {
    const { door } = at, runs = new Map(), told = new Set(), over = new AbortController(), got = { from: "", codes: at.codes, missing: [], whole: false };
    const tried = (visit) => { if (!told.has(visit)) { told.add(visit); this.onTried(++this.tries); } }, allTried = () => runs.size === MOST.visits && told.size === MOST.visits;
    if (!await this.asks("doors", { door }, this.clock() + 15 * SEC)) return null;
    this.show(number);
    try {
      for await (const [visit, text] of this.heard(at)) {
        let said = read(text);
        if (!runs.has(visit)) {
          if (at.by || runs.size === MOST.visits) continue;
          if (!runs.size) write(this.store, { numbers: ++this.bad, at: this.clock() }); // before anybody gets an answer
          const run = await this.answer({ number, host: this.host, door, visit, mine: "door" }, said);
          runs.set(visit, run); // once for each of them, whatever they bring, and whatever comes under that name later
          if (run) {
            at.say.push([visit, 0, answers(run, { k: "name", name: called(this.name) })]);
            this.sleep(OUTCOME, over.signal).then(() => { if (!over.signal.aborted) tried(visit); }); // whoever had another number says nothing any more
          } else tried(visit);
          if (runs.size < MOST.visits) continue;
          this.show(null);
          at.ends = Math.min(at.ends, this.clock() + OUTCOME);
          if (allTried()) return null;
          continue;
        }
        const run = runs.get(visit);
        if (!run || (at.by && at.by !== run)) continue;
        if (!at.by) {
          if (!await run.check(said.subarray(0, TAG))) {
            runs.set(visit, null);
            tried(visit);
            if (allTried()) return null;
            continue;
          }
          at.by = run;
          over.abort();
          this.show(null);
          this.anew();
          for (const other of runs.keys()) if (other !== visit) tried(other);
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
        if (!message.end) continue;
        if (got.codes.length) return { ...got, whole: true };
        throw new LinkError(`The number was right, but ${got.from} couldn't reach any of your computers${got.missing.length ? `: ${got.missing.join(", ")}` : ""}. Turn one on, then start again with a new number.`, { code: "empty", data: { from: got.from, missing: got.missing } });
      }
      if (!at.by || this.over || this.next) return at.by && got.codes.length ? got : null;
      if (!got.codes.length) throw no("cut", `The connection to ${got.from} broke off. Start again with a new number.`);
      return got;
    } finally {
      over.abort();
      if (!at.by && !this.over) for (const visit of runs.keys()) tried(visit);
    }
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
  // from: what this device is called.
  constructor({ ask, host, from, account, store, clock = () => Date.now(), sleep = pause, random = chance }) {
    Object.assign(this, { ask, host, from, whose: whose(account), store: kept(store), clock, sleep, random });
  }

  // The numbers that were typed here in the last ten minutes, and when.
  get tried() { return many(this.store.load()?.tried).map(many).filter(([, at]) => at + GOOD > this.clock()); }

  // Lets in the phone that shows this number, and gives { name, got }: what it is called, and how many codes it says that it has. Throws a LinkError with words
  // for the person if nobody was let in, or if the phone hasn't said that.
  //
  // give({ name, signal }, more) is called once the number has turned out to be right for one phone. It makes the pairing codes, calls more({ codes, missing })
  // as they come, any number of times, and is done when there are no more. Of a code only what stands behind the "#" goes along, which is all of it. After 20
  // seconds, or if the phone leaves, `signal` aborts, and what comes later goes nowhere. If letIn() throws once give() was called, some codes may have
  // arrived: whoever made them has to withdraw them.
  async letIn(typed, give, { signal } = {}) {
    const number = String(typed ?? "").replace(/[\s-]/g, "");
    if (!/^\d{6}$/.test(number)) throw no("number", "Type the six digits that the new phone shows.");
    const { tried } = this;
    if (tried.some(([one]) => one === number)) throw no("used", "That number has been tried already. Get a new one on the phone, and type that.");
    write(this.store, { tried: [...tried, [number, this.clock()]] });
    const run = await this.find(number, signal), codes = [], missing = [], done = new AbortController(), stop = new AbortController();
    let n = 0, sent = 0, left = MOST.codes, over = false, failed = null, word = null; // word: the phone's last one, how many codes it has
    // Says one thing more, and hears the phone's last word if it is there, or comes within `wait` milliseconds.
    const say = async (message, wait = 0) => {
      const text = n ? toB64u(run.seal(message)) : lets(run, message), ends = this.clock() + wait;
      sent += message.codes.length;
      for (let all = [[run.door, run.visit, ++n, text]]; word === null; all = []) {
        const now = this.clock(), { said, gone } = await this.asks("visits", { say: all, have: [[run.door, run.visit, 1]], wait: wait && seconds(ends - now) }, signal, now + WAIT);
        const last = many(said).map(many).find(([visit]) => visit === run.visit);
        if (last) word = this.word(run, last[1]);
        else if (many(gone).includes(run.visit)) throw no("gone", "The phone went away before it was in. Open slash-rc on it, and type the number that it shows now.");
        else if (this.clock() >= ends) return;
        else if (this.clock() - now < SEC) await this.sleep(SEC, signal); // it should have waited
      }
    };
    const more = (some) => {
      for (const [list, of, as] of [[codes, some.codes, (code) => code.slice(code.indexOf("#"))], [missing, some.missing, called]]) for (const one of many(of)) if (!stop.signal.aborted && left-- > 0) list.push(as(one));
    };
    const halt = () => stop.abort();
    signal?.addEventListener("abort", halt, { once: true });
    try {
      await say({ k: "in", from: called(this.from), codes: [] }); // at once, so that the phone knows
      (async () => give({ name: run.name, signal: stop.signal }, more))().catch((e) => { failed = { e }; }).finally(() => { over = true; done.abort(); });
      for (const ms of GATHER) {
        if (!over) await this.sleep(ms, done.signal);
        if (over || word !== null) break;
        if (codes.length) await say({ k: "in", codes: codes.splice(0) });
      }
      if (!over) halt();
      // Also if there is none. Whether codes have arrived, the phone says.
      if (word === null) await say({ k: "in", codes, missing, end: true }, failed || !(sent + codes.length) ? 0 : LAST);
    } finally {
      signal?.removeEventListener("abort", halt);
      if (!over) halt();
    }
    if (failed) throw failed.e;
    if (!sent) return { name: run.name, got: 0 };
    if (word === null) throw no("cut", `${run.name} was let in, but it hasn't said that it got anything. Look at it. If it isn't in, get a new number there, and type that one.`);
    if (!word) throw no("gone", "The phone went away before it was in. Open slash-rc on it, and type the number that it shows now.");
    return { name: run.name, got: Math.min(word, sent) };
  }

  // How many codes the phone has, as it says at the end.
  word(run, text) {
    try {
      const { k, codes } = run.open(read(text));
      if (k === "got" && Number.isSafeInteger(codes) && codes >= 0) return codes;
    } catch { /* it was changed on its way */ }
    throw no("changed", "Something between your devices changed what they said to each other. If the phone isn't in, get a new number there, and tell whoever runs the account service.");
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
      if (!open.size) throw no("none", `No phone is waiting in ${this.whose}. Open slash-rc on the new phone, and sign in to that account. It shows a number then.`);
      let say = [...open.values()].map((run) => [run.door, run.visit, 0, comes(run)]), ends = this.clock() + WAIT, wrong = 0, full = 0, silent = 0;
      while (open.size && this.clock() < ends) {
        const now = this.clock(), before = open.size, got = await this.asks("visits", { say, have: [...open.values()].map((run) => [run.door, run.visit, 0]), wait: seconds(ends - now) }, signal, ends);
        say = [];
        for (const visit of many(got.gone)) open.delete(visit);
        for (const visit of many(got.full)) if (open.delete(visit)) full++;
        for (const [visit, text] of many(got.said).map(many)) {
          const run = open.get(visit), said = read(text);
          if (!open.delete(visit)) continue;
          if (!await run.meet(said.subarray(0, POINT)).catch(() => null)) { silent++; continue; } // nothing that a phone would say
          guessed = true;
          if (!await run.check(said.subarray(POINT, POINT + TAG))) { wrong++; continue; }
          try { run.name = called(run.open(said.subarray(POINT + TAG)).name) || "a phone"; } catch { /* it was changed on its way */ }
          right.push(run);
          ends = Math.min(ends, this.clock() + OTHERS);
        }
        if (open.size === before && this.clock() - now < SEC) await this.sleep(SEC, signal); // it should have waited
      }
      silent += open.size;
      if (right.length > 1) throw no("two", `Two devices in ${this.whose} show that number, so nobody was let in. Sign out everywhere else on its page. Then get a new number on the phone.`);
      if (right[0]?.name) return right[0];
      if (right.length) throw no("changed", "Something between your devices changed what they said to each other, so nobody was let in. Get a new number on the phone, and tell whoever runs the account service.");
      if (full) throw no("full", `Numbers were typed for that phone before, so it takes a new one now. Type the one that it shows next. If that wasn't you, somebody else is signed in to ${this.whose}: sign out everywhere else on its page.`);
      if (silent && guessed) throw no("silent", `One phone in ${this.whose} answered, and that isn't its number. Another one didn't answer: it may be asleep. Open slash-rc on it, get a new number there, and type that one.`);
      if (silent) throw no("silent", `The phone that waits in ${this.whose} didn't answer: it may be asleep. Open slash-rc on it, leave it open, and type the number again.`);
      if (wrong) throw no("wrong", `That isn't the number of the phone that waits in ${this.whose}. Look again, and type the one that it shows now.`);
      throw no("gone", "The phone has stopped waiting. Open slash-rc on it, and type the number that it shows now.");
    } finally {
      if (!guessed) try { this.store.save({ tried: this.tried.filter(([one]) => one !== number) }); } catch { /* then it stays noted. Nobody has had anything from it */ }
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
