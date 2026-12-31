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
//   guest: { of, as }, two user names, for a guest's door: `of` lets in, `as` is the guest. They are part of the exchange, so each end has to have them from its own
//     person and not from what the service says about a door: the phone shows both beside its number, and at the device somebody says whose number they type.
//   clock(): milliseconds. sleep(ms, signal): shorter if that is aborted. random(n): that many bytes.
import { Channel } from "./channel.js";
import { finish, start } from "./cpace.js";
import { fromB64u, toB64u } from "./encode.js";
import { LinkError } from "./link-base.js";
import { Cipher, bytes, concat } from "./noise.js";
import { atGuestDoor, handleOf } from "./guest.js";
import { hkdf, sha256 } from "./vendor/noble-cloud.js";
import { atDoor } from "./words.js";

// The two kinds of door: for a phone of one's own account, and for a guest's. What both ends of a run make their key from begins with the name, so an end at the
// one kind never understands an end at the other. The phone doesn't even answer a first text that begins with another number than its kind's.
const OWN = { name: "slash-rc door v1", first: 1 }, GUEST = { name: "slash-rc guest door v1", first: 2 };
const kindOf = (guest) => (guest ? GUEST : OWN);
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
const AWAY = 20 * SEC; // that a phone hasn't looked at its door: whoever typed its number meanwhile may have given up. They wait for WAIT
const SLOW = 5 * SEC; // that an answer may take, apart from the time that the service holds a request
const QUIET = MINUTE; // without a word from the device that lets this phone in
const GATHER = [1.5 * SEC, 4 * SEC, 6 * SEC, 8.5 * SEC]; // for codes, before those that are there go out together: 20 seconds in all. The service takes 8 messages from one end in one run
const LAST = 15 * SEC; // for the phone's last word to arrive

// What an end throws, with the words that all apps share. account: whose door this is.
const errors = (at, account, guest) => (code, about) => {
  const known = { account: called(account), ...about };
  return new LinkError(guest ? atGuestDoor(at, code, known, guest) : atDoor(at, code, known), { code, data: about });
};
const checked = (guest) => { if (guest && ![guest.of, guest.as].every((name) => name && handleOf(name) === name)) throw new Error("a guest's door needs two user names"); return guest && { of: guest.of, as: guest.as }; };
const pause = (ms, signal) => new Promise((done) => { const t = setTimeout(done, ms); signal?.addEventListener("abort", () => { clearTimeout(t); done(); }, { once: true }); });
const chance = (n) => crypto.getRandomValues(new Uint8Array(n));
const isId = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{22}$/.test(v);
const many = (v) => (Array.isArray(v) ? v : []);
const called = (v) => (typeof v === "string" ? v.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 40).replace(/[\uD800-\uDBFF]$/, "") : ""); // without half a character at the end
const read = (text) => { try { return fromB64u(text); } catch { return new Uint8Array(0); } };
const kept = (store) => { if (!store?.load || !store.save) throw new Error("the door needs a store"); return store; };
const write = ({ store, no }, what) => { try { store.save(what); } catch { throw no("disk"); } };
const seconds = (ms) => Math.max(1, Math.min(WAIT / SEC, Math.ceil(ms / SEC)));
// An error that may pass: no connection, or a service that is in trouble or has had too much.
const passes = ({ code }) => code === "often" || code === "away" || code === "later";
// Says after each error of one request how long to wait before the same is asked again. 0 if that is of no use, or it was too much for the fifth time.
const patience = () => {
  let often = 0, failed = 0;
  return (e) => (!passes(e) || (e.code === "often" && ++often > 4) ? 0 : e.code === "often" ? 12 * SEC : Math.min(SEC * 2 ** failed++, 10 * SEC));
};

// Six digits, each number as likely as any other.
export function sixDigits(random = chance) {
  for (;;) {
    const n = random(4).reduce((all, byte) => all * 256 + byte, 0);
    if (n < 4294e6) return String(n % 1e6).padStart(6, "0");
  }
}

// One run, at one of its ends. mine: "visit" for the device that comes to a door, "door" for the phone that waits there.
export class Run {
  constructor({ number, host, door, visit, mine, guest }) {
    const kind = kindOf(checked(guest)), channel = [kind.name, host, ...(guest ? [guest.of, guest.as] : [])].join("\0");
    Object.assign(this, { door, visit, mine, kind, who: { password: number, channel, sid: concat(fromB64u(door), fromB64u(visit)) } });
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
    const way = (about) => new Cipher(hkdf(sha256, key, bytes(this.kind.name), bytes(about), 32));
    const channel = new Channel({ tx: way(own.about), rx: way(other.about), hash: null }, { most: 4096 });
    return Object.assign(this, { tag, check, seal: (message) => channel.pack(message)[0], open: (frame) => channel.take(frame) });
  }
}

// What the two say, as text. First the device that comes: which kind of door, and its point. The phone: its point, its tag, and sealed what it is called. Then
// the device again: its tag, and sealed who it is; after that only what is sealed. The phone's last word is sealed as well: how many codes it has.
export const comes = (run) => toB64u(concat(new Uint8Array([run.kind.first]), run.public));
export const answers = (run, message) => toB64u(concat(run.public, run.tag, run.seal(message)));
export const lets = (run, message) => toB64u(concat(run.tag, run.seal(message)));

// ---------- the phone that wants in ----------

export class Door {
  // name: what this phone is called. onNumber(digits): show them; with null there are none to show at the moment. onTried(n, { asleep }): somebody has come with
  // another number, for the nth time. Whether that was their own typing, only the person knows. asleep: it may have been the right one, typed while this phone was
  // asleep or without a connection, and whoever did that has given up. Then there is a new number at once. onIn({ from, codes }): the number was typed on a device
  // called `from`, and these are the codes that have come from it since the last time, none at first. Each is a pairing code for this phone alone and good for
  // three minutes, so go to its computer at once.
  constructor({ ask, host, name, account, guest, store, onNumber = () => {}, onTried = () => {}, onIn = () => {}, clock = () => Date.now(), sleep = pause, random = chance }) {
    Object.assign(this, { ask, host, name, guest: checked(guest), no: errors("phone", account, guest), store: kept(store), onNumber, onTried, onIn, clock, sleep, random, over: false, next: false, tapped: false, shows: null, trying: null, sent: 0, tries: 0, bad: 0, since: 0 });
  }

  // Waits until somebody lets this phone in: { from, codes, missing, whole }, with at least one code. missing: what the computers are called that couldn't be
  // reached. whole: false if the other device broke off before it was done. null after leave(). Throws a LinkError with words for the person if nothing comes of
  // it. tapped: a person has just asked for a number. Without that there is none for ten minutes after others have tried six in a row, also if the app
  // has started anew: each number that they come for is up to three guesses.
  async stand({ tapped = false } = {}) {
    const before = this.store.load();
    Object.assign(this, { tapped, tries: 0, bad: before?.numbers || 0, since: before?.at || 0 });
    let at = null;
    try {
      for (let n = 0; !this.over; n++) {
        if (this.tapped) { n = 0; this.tapped = false; this.anew(); }
        if (!(this.since + GOOD > this.clock())) this.bad = 0; // nobody has come for ten minutes
        if (this.bad >= MOST.numbers) throw this.no("tries");
        if (n >= MOST.numbers) throw this.no("nobody");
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
    const say = by ? [[by.visit, 1, toB64u(by.seal({ k: "got", codes: codes.length }))]] : [], ends = this.clock() + LAST, rest = patience();
    for (;;) {
      try { return await this.ask("doors/leave", { door, say }, {}); } catch (e) {
        const ms = by ? rest(e) : 0; // without a word the door goes by itself as well
        if (!ms || this.clock() + ms > ends) return null;
        await this.sleep(ms);
      }
    }
  }

  // Asks until there is an answer. A phone loses its connection at times, and goes on where it was. Gives nothing if again() or leave() came first.
  async asks(path, said, ends) {
    const rest = patience();
    while (!this.over && !this.next) {
      const { signal } = this.trying = new AbortController();
      this.sent = this.clock();
      try { return await this.ask(path, said, { signal }) ?? {}; } catch (e) {
        if (signal.aborted) continue;
        const ms = rest(e);
        if (!ms || this.clock() + ms > ends) throw e;
        await this.sleep(ms, signal);
      }
    }
    return null;
  }

  // Everything that is said at this door, one after the other, until `at.ends`. at.say: what this phone says meanwhile. With each text comes whether it may have
  // lain there for a while. What an answer brings at once was there before, and may have come since this phone last had one. What it brings later has just come: a
  // phone that is awake looks as long as the service holds its request. And one whose answer takes longer than that slept, or had no connection.
  async* heard(at) {
    const have = new Map(); // how much of each visit
    let looked = this.clock();
    for (let left = MOST.texts; this.clock() < at.ends;) {
      const now = this.clock(), say = at.say.splice(0), wait = seconds(at.ends - now);
      const got = await this.asks("doors/talk", { door: at.door, say, have: [...have], wait }, at.ends).catch((e) => {
        if (at.by && passes(e)) return null; // it is let in already, so what it has by now counts
        if (e.code !== "door") throw e;
        if (at.ends - this.clock() > MINUTE) throw this.no("place");
      });
      if (!got) return;
      const here = this.clock(), took = here - this.sent, old = took > wait * SEC + SLOW ? here - looked > AWAY : took < SLOW && this.sent - looked > AWAY;
      looked = here;
      for (const [visit, text] of many(got.said).map(many)) {
        if (!left--) return;
        if (!isId(visit)) continue;
        have.set(visit, (have.get(visit) ?? 0) + 1);
        yield [visit, text, old];
      }
      if (!many(got.said).length && this.clock() - now < SEC) await this.sleep(SEC); // it should have waited
    }
  }

  // One number, at a door of its own. Gives what came of it, or nothing if it takes another number.
  async once(at, number) {
    const { door } = at, runs = new Map(), told = new Set(), over = new AbortController(), got = { from: "", codes: at.codes, missing: [], whole: false };
    const allTried = () => runs.size === MOST.visits && told.size === MOST.visits;
    let anew = false;
    const tried = (visit, asleep = false) => {
      if (told.has(visit)) return;
      told.add(visit);
      this.onTried(++this.tries, { asleep });
      anew ||= asleep;
      if (anew && !at.by && told.size === runs.size) { this.next = true; this.trying?.abort(); } // whoever typed it was told to look here, and types the next one
    };
    const there = await this.asks("doors", { door, ...this.guest }, this.clock() + 15 * SEC).catch((e) => { throw this.guest && e.code === "handle" ? this.no("renamed") : this.guest && e.code === "person" ? this.no("stranger") : e; });
    if (!there) return null;
    this.show(number);
    try {
      for await (const [visit, text, old] of this.heard(at)) {
        let said = read(text);
        if (!runs.has(visit)) {
          if (at.by || runs.size === MOST.visits) continue;
          if (!runs.size) write(this, { numbers: ++this.bad, at: this.since = this.clock() }); // before anybody gets an answer
          const run = await this.answer({ number, host: this.host, door, visit, mine: "door", guest: this.guest }, said);
          runs.set(visit, run); // once for each of them, whatever they bring, and whatever comes under that name later
          if (run) {
            at.say.push([visit, 0, answers(run, { k: "name", name: called(this.name) })]);
            this.sleep(OUTCOME, over.signal).then(() => { if (!over.signal.aborted) tried(visit, old); }); // whoever had another number says nothing any more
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
        try { message = run.open(said); } catch { throw this.no("changed"); }
        if (message.k !== "in") continue;
        const codes = many(message.codes).filter((code) => typeof code === "string" && code[0] === "#").slice(0, MOST.codes - got.codes.length);
        got.from ||= called(message.from) || "your other device";
        got.codes.push(...codes);
        got.missing.push(...many(message.missing).slice(0, MOST.codes - got.missing.length).map(called));
        this.onIn({ from: got.from, codes });
        if (!message.end) continue;
        if (got.codes.length) return { ...got, whole: true };
        throw this.no("empty", { from: got.from, missing: got.missing });
      }
      if (!at.by || this.over || this.next) return at.by && got.codes.length ? got : null;
      if (!got.codes.length) throw this.no("cut", { from: got.from });
      return got;
    } finally {
      over.abort();
      if (!at.by && !this.over) for (const visit of runs.keys()) tried(visit);
    }
  }

  // The answer to somebody who came to the door, with a secret of its own. None for what nobody honest sends.
  async answer(who, said) {
    if (said.length !== 1 + POINT || said[0] !== kindOf(who.guest).first) return null;
    const run = await new Run(who).begin(this.random(POINT));
    return run.meet(said.subarray(1)).catch(() => null);
  }
}

// ---------- the device that is in already ----------

export class Opener {
  // from: what this device is called, which only a phone of the person's own hears. A guest's hears whose it is.
  constructor({ ask, host, from, account, guest, store, clock = () => Date.now(), sleep = pause, random = chance }) {
    Object.assign(this, { ask, host, from: guest ? `@${guest.of}` : from, guest: checked(guest), no: errors("device", account, guest), store: kept(store), clock, sleep, random });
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
  //
  // At a guest's door give() and the result also have guest: { id, as }. id is what the service calls the connection of the two people. Only codes for a guest may be
  // made then: what a code lets its phone do is settled where it is made.
  async letIn(typed, give, { signal } = {}) {
    const number = String(typed ?? "").replace(/[\s-]/g, "");
    if (!/^\d{6}$/.test(number)) throw this.no("number");
    const { tried } = this;
    if (tried.some(([one]) => one === number)) throw this.no("used");
    write(this, { tried: [...tried, [number, this.clock()]] });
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
        else if (many(gone).includes(run.visit)) throw this.no("gone", { right: true });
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
      (async () => give({ name: run.name, signal: stop.signal, ...run.guest }, more))().catch((e) => { failed = { e }; }).finally(() => { over = true; done.abort(); });
      for (const ms of GATHER) {
        if (!over) await this.sleep(ms, done.signal);
        if (over || word !== null) break;
        if (codes.length) await say({ k: "in", codes: codes.splice(0) });
      }
      if (!over) halt();
      // Also if there is none. Whether codes have arrived, the phone says.
      if (word === null) await say({ k: "in", codes, missing, end: true }, failed || !(sent + codes.length) ? 0 : LAST);
    } catch (e) {
      throw failed ? failed.e : passes(e) && !signal?.aborted ? this.no("cut", { phone: run.name }) : e;
    } finally {
      signal?.removeEventListener("abort", halt);
      if (!over) halt();
    }
    if (failed) throw failed.e;
    if (!sent) return { name: run.name, got: 0, ...run.guest };
    if (word === null) throw this.no("cut", { phone: run.name });
    if (!word) throw this.no("gone", { right: true });
    return { name: run.name, got: Math.min(word, sent), ...run.guest };
  }

  // How many codes the phone has, as it says at the end.
  word(run, text) {
    try {
      const { k, codes } = run.open(read(text));
      if (k === "got" && Number.isSafeInteger(codes) && codes >= 0) return codes;
    } catch { /* it was changed on its way */ }
    throw this.no("changed", { right: true });
  }

  // The doors at which a number is tried. Of one guest there is one, and those of others and of one's own account aren't touched.
  async doors(signal) {
    const { guest } = this, { doors, guests, handle } = await this.asks("look", {}, signal, this.clock() + WAIT);
    if (!guest) return [...new Set(many(doors))].filter(isId).slice(0, MOST.doors).map((door) => ({ door }));
    if (handle !== guest.of) throw this.no("renamed");
    return many(guests).map(many).filter(([door, as]) => isId(door) && as === guest.as).slice(0, 1).map(([door, as, id]) => ({ door, about: { guest: { id, as } } }));
  }

  // Goes to every door of the account with this number, or to a guest's. It has to be right at exactly one of them.
  async find(number, signal) {
    let guessed = false; // somebody had a guess at this number
    try {
      const open = new Map(), right = [];
      for (const { door, about } of await this.doors(signal)) {
        const run = await new Run({ number, host: this.host, door, visit: toB64u(this.random(ID)), mine: "visit", guest: this.guest }).begin(this.random(POINT));
        run.guest = about;
        open.set(run.visit, run);
      }
      if (!open.size) throw this.no("none");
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
      if (right.length > 1) throw this.no("two");
      if (right[0]?.name) return right[0];
      if (right.length) throw this.no("changed");
      if (silent) throw this.no("silent", { others: guessed });
      if (full) throw this.no("full");
      if (wrong) throw this.no("wrong");
      throw this.no("gone");
    } finally {
      if (!guessed) try { this.store.save({ tried: this.tried.filter(([one]) => one !== number) }); } catch { /* then it stays noted. Nobody has had anything from it */ }
    }
  }

  async asks(path, said, signal, ends) {
    const rest = patience();
    for (;;) {
      try { return await this.ask(path, said, { signal }) ?? {}; } catch (e) {
        const ms = signal?.aborted ? 0 : rest(e);
        if (!ms || this.clock() + ms > ends) throw e;
        await this.sleep(ms, signal);
      }
    }
  }
}
