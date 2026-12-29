// One chat app's bot in the hub, and the computers that are linked to people there. What is decided here is whose something is: which
// computer gets what somebody writes or presses, and what a computer may touch in the chat. docs/chat-hub.md has the messages.
import crypto from "node:crypto";
import { cleanName } from "../../lib/auth.mjs";
import { received } from "../../lib/chat/cards.mjs";
import { CLOSE, MARK } from "../../lib/chat/hub.mjs";
import { Bucket } from "../../relay/src/limits.mjs";

const FRESH = 60e3; // what took longer than this to get here isn't acted on, as on a person's computer
const CARD = 48 * 1024; // bytes in the largest message that a computer may post
const MOST = { threads: 500, marks: 5000, asks: 500, events: 200, results: 6000, places: 2000, numbers: 300, lines: 3, tried: 20 };
const BURST = 3 * 1024 * 1024; // bytes of files that a computer can send as fast as it likes
const LEAST = 16 * 1024; // bytes in a piece of them, on average, apart from the last of each file: a piece takes up some memory of its own as well
const TRIES = 3; // wrong numbers, and a computer has to start again
const LONG = 30e3; // if the chat app says to come back after so long, or longer, it's about the person's chat: they have blocked the bot, say
const HELP = "https://github.com/30h3/slash-rc";
const OWN = /^\s*(?:(link)|(unlink)(?:\s+(.{1,60}?))?)([\s.!]*)$/i; // what people say to the hub itself, and how they end it

export const ID = /^[\w-]{22}$/;
const REF = /^[\w-]{22}./; // a mark, and the chat app's own
const ASK = /^[\w-]{1,64}$/;
const NOT_THEIRS = "-"; // a thread that isn't one of the computer's: no reference looks like this

export const fail = (code, more) => Object.assign(new Error(code), { code, ...more });
export const word = (e) => (/^[A-Za-z][\w-]{1,48}$/.test(e?.code || "") ? e.code : /^\w{2,40}$/.test(e?.name || "") ? e.name : "error"); // for the log, and for the computer
export const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const same = (a, b) => { const [x, y] = [Buffer.from(a), Buffer.from(b)]; return x.length === y.length && crypto.timingSafeEqual(x, y); };
const personOf = ({ id, team }) => JSON.stringify([team, id]);
const list = (names) => names.join(", ").replace(/, ([^,]*)$/, " and $1");
// Puts it last in a map or set that keeps the last so many.
export const keep = (all, most, key, ...value) => {
  all.delete(key);
  all instanceof Map ? all.set(key, ...value) : all.add(key);
  if (all.size > most) all.delete(all.keys().next().value);
};
// Takes one from each of these budgets and returns 0. If one of them is used up, nothing is taken, and it returns how long to wait.
export const room = (...budgets) => {
  const wait = Math.max(...budgets.map((b) => (b.refill(), ((1 - b.left) / b.rate) * 1000)));
  if (wait > 0) return Math.ceil(wait);
  for (const b of budgets) b.take(1);
  return 0;
};

// ---- a computer that is linked to one person

export class Link {
  constructor(bot, { id, user, team, key, name, created }) {
    Object.assign(this, { bot, id, user, team, key, name, created, lines: new Set(), left: 0, calling: 0 });
    this.threads = new Map(); // its threads that aren't over, by the chat app's own references: what each is called
    this.marks = new Set(); // its messages in the chat, and those threads and older ones, by the marks they were given
    this.asks = new Set(); // its open requests, by the ids that their buttons have
    this.edits = new Map(); // changes to its messages that are under way, by the chat app's own references
    this.events = new Map(); // what it was given to deal with, by id: { reply, line, got, done }
    this.results = new Map(); // what came of its calls, by id: { at, line, got }
    this.held = false; // whether something couldn't be done, so that it may be waiting to try again
    this.budget = new Bucket(bot.hub.L.CALLS_PER_SEC, 25 * bot.hub.L.CALLS_PER_SEC);
    this.parcel = null; // the files of its next message, as they come: { id, of, got, parts, at, quit, busy }
    this.tried = new Map(); // messages with files that didn't get through, by the parcel's id: the next try has to have the very same card
    this.pace = new Bucket(bot.hub.L.FILE_KB_PER_SEC * 1024, BURST);
  }

  // The person it is linked to.
  get who() {
    return { id: this.user, team: this.team };
  }

  // The newest connection that has said what is its own.
  get line() {
    return [...this.lines].findLast((l) => l.ready);
  }

  // Whether it may well be back in a moment.
  get awaited() {
    const { hub } = this.bot, now = Date.now();
    return now - this.left < hub.times.back || now - hub.since < hub.times.first;
  }

  join(line) {
    line.link = this;
    line.bytes = new Bucket(64 * 1024 + 2 * this.pace.rate, 2 * BURST); // files take a third more in a message than they are long
    this.lines.add(line);
    for (const l of [...this.lines].slice(0, -MOST.lines)) l.close(CLOSE.DONE);
  }

  lost(line, code) {
    const had = !!this.line;
    this.lines.delete(line);
    if (had && !this.line && code !== CLOSE.DONE) this.left = Date.now(); // it didn't mean to go
    if (!this.line && code === CLOSE.DONE && !this.parcel?.busy) this.parcel = null;
    // Whether these got there isn't clear, unless it has said so. Then there's nothing more to wait for: what comes after them would wait, too.
    for (const e of this.events.values()) if (e.line === line) { e.got(false); e.done(); }
  }

  // What this computer has in the chat, after it has connected. What is another's is worth nothing here: a thread has to have this one's
  // mark, and a mark that this one never got doesn't fit anything.
  mine(line, { threads, marks, asks, more, place }) {
    const all = (v, most, is) => Array.isArray(v) && v.length <= most && v.every((x) => is.test(x));
    if (!Array.isArray(threads) || !all(threads.map((x) => x?.ref), MOST.threads, REF) || !all(marks, MOST.marks, ID) || !all(asks, MOST.asks, ASK)) return false;
    const news = threads.filter(({ ref }) => this.fits(ref) && !this.threads.has(ref.slice(MARK)));
    for (const { ref, head } of news) this.began(ref.slice(MARK), head);
    if (news.length) this.bot.missedIn(news.map(({ ref }) => ref.slice(MARK)));
    for (const m of marks) keep(this.marks, MOST.marks, m);
    for (const a of asks) keep(this.asks, MOST.asks, a);
    if (place) this.bot.placed(this, place);
    if (!more) this.here(line);
    return true;
  }

  // Its newest connection. The one before it goes once everything has been answered that came over it.
  here(line) {
    line.ready = true;
    for (const l of this.lines) if (l !== line) l.say({ t: "old" });
  }

  // ---- references. A computer gets the chat app's own with a mark in front that only this hub can make, and that is good for this
  // app, person and computer only. It is always the same, so the computer can compare them, and they outlive the hub.

  mark(ref) {
    return this.bot.hub.mac("ref", this.bot.id, this.team, this.user, this.key, ref);
  }

  give(ref) {
    const mark = this.mark(ref);
    keep(this.marks, MOST.marks, mark);
    return mark + ref;
  }

  // The same for a thread, which is one of the computer's until it's over. head: the card that its first message shows.
  began(ref, head) {
    keep(this.threads, MOST.threads, ref, Object.fromEntries(["title", "tool", "folder"].map((k) => [k, words(head?.[k], 200)])));
    return this.give(ref);
  }

  fits(given) {
    return typeof given === "string" && given.length > MARK && given.length < 500 && same(this.mark(given.slice(MARK)), given.slice(0, MARK));
  }

  take(given) {
    if (!this.fits(given)) throw fail("NOT_YOURS", { gone: true });
    return given.slice(MARK);
  }

  has(ref) {
    return !!ref && this.marks.has(this.mark(ref));
  }

  // ---- what it wants done. Each call has an id. When a connection breaks, the computer asks again under the same one, and gets to hear
  // what came of it: nothing is done twice.

  // The error that says so if the chat app doesn't want this to be tried again yet, or null. what: files have a time of their own, so that nothing
  // else waits for them.
  later(what) {
    const { until, code } = this.bot.later.get(personOf(this.who))?.[what] || {}, retryMs = until - Date.now();
    if (!(retryMs > 0)) return null;
    this.held = true;
    return fail(code, { retryMs });
  }

  async call(line, m, answer, no) {
    const { bot, results } = this, { hub } = bot, now = Date.now(), person = personOf(this.who), what = m.do === "post" && m.parcel !== undefined ? "parcel" : m.do;
    let r = results.get(m.id);
    if (!r) {
      // Without its files it isn't begun, so once they are here the computer can ask for it under the same id.
      const not = this.later(what) || (what === "parcel" && this.parcel?.id !== m.parcel && fail("NO_PARCEL"));
      if (not) return no(not);
      const mine = bot.of(this.who), under = mine.reduce((n, l) => n + l.calling, 0);
      const retryMs = under >= hub.L.CALLS_AT_ONCE ? 2000 : room(this.budget, bot.share(this));
      if (retryMs) {
        hub.count(`limit, calls, computer ${this.id}`);
        return no(fail("SLOW", { retryMs }));
      }
      this.calling++;
      r = { at: now, got: Promise.resolve().then(() => DO[m.do](this, m)).finally(() => { this.calling--; }) };
      r.got.catch((e) => {
        this.held = true;
        hub.log("not done", { app: bot.id, computer: this.id, what, code: word(e) });
        if (e.retryMs >= LONG) keep(bot.later, MOST.places, person, { ...bot.later.get(person), [what]: { until: Date.now() + e.retryMs, code: word(e) } });
      });
      for (const [id, had] of results) if (now - had.at > hub.times.keep) results.delete(id); else break;
      keep(results, MOST.results, m.id, r);
    }
    r.line = line; // whoever asked last gets the answer
    return r.got.then((got) => r.line === line && answer(got), (e) => r.line === line && no(e));
  }

  // The same for the same call, also for the hub that comes after this one. Where the chat app takes such an id, a call that was
  // carried out just before a hub died isn't carried out again.
  once(m) {
    const h = Buffer.from(this.bot.hub.mac("call", this.id, m.id), "base64url");
    h[6] = (h[6] & 15) | 64;
    h[8] = (h[8] & 63) | 128;
    return { id: h.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-") };
  }

  // ---- files. They come ahead of their message, in pieces and one after the other: that is a parcel. It's in the hub's memory until the message is
  // there, and each computer has one at a time.

  // Takes in a piece. Returns how long the computer has to wait with the next one, in milliseconds.
  bring({ parcel: id, at, of, data }) {
    const { bot } = this, bad = () => fail("BAD_PARCEL", { never: true });
    if (!ID.test(id) || ![at, of].every(Number.isSafeInteger) || at < 0 || of < 1 || typeof data !== "string") throw bad();
    if (this.parcel?.id !== id) {
      const later = this.later("parcel");
      if (at) throw fail("NO_PARCEL"); // another hub had the beginning of it, or it had to wait for too long
      if (of > bot.carries) throw fail("TOO_LONG", { never: true });
      if (later) throw later;
      if (this.parcel?.busy || !bot.roomFor(this, of)) {
        bot.hub.count(`limit, files, computer ${this.id}`);
        throw fail("SLOW", { retryMs: 2000 });
      }
      this.parcel = { id, of, got: 0, parts: [], at: 0, quit: new AbortController(), busy: false };
    }
    const p = this.parcel, bytes = Buffer.from(data, "base64"), end = at + bytes.length;
    if (of !== p.of || !bytes.length || end > of || (at !== p.got && end > p.got) || p.parts.length > 20 + of / LEAST) throw bad();
    if (at === p.got) { // or else it was here already
      p.parts.push(new Blob([bytes]));
      p.got = end;
      this.pace.take(bytes.length);
    }
    p.at = Date.now();
    return Math.ceil(this.pace.wait());
  }

  // Posts a message with the files that came ahead of it: post(card, signal). By the card a module knows what is there from an earlier try.
  async deliver(first, post) {
    const p = this.parcel, { files: can } = this.bot.limits, c = this.tried.get(p.id) || first, whole = new Blob(p.parts);
    const fits = ({ as, type, size }) => !!can?.[as] && size > 0 && size <= can[as].bytes && (!can[as].types || can[as].types.includes(type));
    if (p.busy) throw fail("SLOW", { retryMs: 1000 });
    if (p.got !== p.of || c.files.reduce((n, f) => n + f.size, 0) !== p.of || c.files.length > can?.most || !c.files.every(fits) || c.text.length > can.caption) throw fail("BAD_PARCEL", { never: true });
    c.files.reduce((at, f) => { f.blob = whole.slice(at, at + f.size, f.type); return at + f.size; }, 0);
    p.busy = true;
    try {
      const got = await post(c, p.quit.signal);
      this.done(p);
      return got;
    } catch (e) {
      if (e.never || e.gone || p.quit.signal.aborted) this.done(p);
      else keep(this.tried, MOST.tried, p.id, c);
      throw e;
    } finally {
      Object.assign(p, { busy: false, at: Date.now() });
      for (const f of c.files) f.blob = null;
    }
  }

  done(p) {
    this.tried.delete(p.id);
    if (this.parcel === p) this.parcel = null;
  }

  // Not wanted any more: its session is over there.
  drop(id) {
    const p = this.parcel;
    if (p?.id !== id) return;
    p.quit.abort("stopped");
    if (!p.busy) this.done(p);
  }

  // ---- what its person does. It is handed over once and never again. If the connection breaks before the computer says that it has it,
  // nobody can know whether it has. True if it has.

  async pass(kind, id, e, flat) {
    const { times } = this.bot.hub, { line } = this, mine = (ref) => (!ref ? null : this.has(ref) ? this.give(ref) : NOT_THEIRS), now = Date.now(), age = now - e.at;
    const event = { reply: e.reply, line }, got = new Promise((r) => { event.got = r; }), done = new Promise((r) => { event.done = r; });
    keep(this.events, MOST.events, id, event);
    const { place, ...who } = e.who, packed = this.bot.pack(e.who);
    line.say({
      t: "event", id, kind, age: Number.isFinite(age) ? Math.round(age) : 1e9, thread: mine(e.thread), about: mine(e.about), flat, who: { id: who.id, team: who.team, name: String(who.name || ""), ...packed },
      ...(kind === "message" ? { text: String(e.text ?? "") } : kind === "press" ? { value: String(e.value ?? ""), ...(e.choices ? { choices: e.choices } : {}) } : {}), ...(Number.isFinite(e.after) ? { after: Math.round(e.after) } : {}),
      ...(Number.isFinite(e.until) ? { until: Math.round(now - e.until) } : {}),
    });
    let late = setTimeout(() => line.cut("silent"), times.got);
    const has = await got;
    clearTimeout(late);
    if (!has) return false;
    late = setTimeout(event.done, times.done);
    await done;
    clearTimeout(late);
    return true;
  }
}

// What a linked computer can have done. `person` in open() is the one it is linked to, whoever it names.
function card(link, m, first = false) {
  const c = received(m.card);
  if (!c || first !== (c.kind === "session") || (c.kind === "files") !== (m.do === "post" && m.parcel !== undefined)) throw fail("BAD_CARD", { never: true });
  if (Buffer.byteLength(JSON.stringify(c)) > CARD || (c.kind === "text" && c.text.length > link.bot.service.limits.text)) throw fail("TOO_LONG", { never: true });
  return c;
}
const words = (text, most) => String(text ?? "").slice(0, most);
export const DO = {
  async open(link, m) {
    const { service } = link.bot, c = card(link, m, true), { who } = link;
    return { ref: link.began(await service.open({ ...who, ...link.bot.placeOf(who) }, c, link.once(m)), c) };
  },
  async post(link, m) {
    const thread = link.take(m.thread), c = card(link, m);
    if (c.id) keep(link.asks, MOST.asks, c.id); // before it is there: a press can be quicker than the answer to this
    const post = (is, signal) => link.bot.service.post(thread, is, { ...link.once(m), signal }), got = await (c.kind === "files" ? link.deliver(c, post) : post(c));
    return { ref: Array.isArray(got) ? got.map((ref) => link.give(ref)) : link.give(got) };
  },
  // One after the other for each message, as the modules expect it. A computer that had lost its connection can want the next change while
  // the one before is still under way, and that one mustn't come last.
  async edit(link, m) {
    const thread = link.take(m.thread), ref = link.take(m.ref), c = card(link, m, ref === thread), before = link.edits.get(ref);
    const work = (async () => { await before?.catch(() => {}); return link.bot.service.edit(thread, ref, c); })();
    link.edits.set(ref, work);
    await work.finally(() => { if (link.edits.get(ref) === work) link.edits.delete(ref); });
    if (ref === thread) c.over ? link.threads.delete(thread) : link.began(thread, c);
    return {};
  },
  async status(link, m) {
    await link.bot.service.status(link.take(m.thread), words(m.text, 300));
    return {};
  },
  // An answer to what somebody wrote or pressed, right there. If that was before this hub started, it goes into the thread.
  async reply(link, m) {
    const e = link.events.get(m.event), text = words(m.text, 1500);
    if (e) await e.reply(text);
    else if (m.thread) await link.bot.service.post(link.take(m.thread), { kind: "text", from: "note", text, notice: text, title: "", who: "slash-rc" }, link.once(m));
    else throw fail("TOO_LATE", { never: true });
    return {};
  },
};

// What is done at once. A computer can ask for it before it is linked, too, and to be linked to somebody else.
export const LINK = {
  link: (bot, line, m) => bot.take(line, m.number),
  yes: (bot, line, m) => bot.accept(line, m),
  leave(bot, line) {
    if (line.link) bot.forget(line.link, "computer");
    return {};
  },
  drop(bot, { link }, m) {
    link?.drop(m.parcel);
    return {};
  },
  // Whoever shares a session is there, and may have opened their chat again. With a bot of their own it would be tried now, too.
  anew(bot, { link }) {
    if (link) bot.later.delete(personOf(link.who));
    return {};
  },
};

// ---- one chat app's bot

export class Bot {
  constructor(hub, id, account, Service) {
    Object.assign(this, { hub, id, account, state: "connecting", why: "", refused: 0, taking: 0, links: new Map(), numbers: new Map(), places: new Map(), shares: new Map(), asked: new Map() });
    this.later = new Map(); // people whose chat is to be left alone for now, by all of their computers: with what, until when, and why
    this.turns = new Map(); // by person: what is to be handed to a computer, in the order it came: { link, over }
    const on = (kind) => (e) => {
      this.taking++;
      return this.event(kind, e).catch((x) => hub.log("not taken in", { app: id, what: kind, code: word(x) })).finally(() => { this.taking--; });
    };
    this.service = new Service({
      ...hub.options, account, hub: true, log: (what) => hub.log("bot", { app: id, what }), people: () => this.people, own: (text) => OWN.test(text), listed: (who) => !!this.asked.get(personOf(who))?.listed,
      refs: () => [...this.links.values()].flatMap((l) => [...l.threads.keys()]), head: (ref) => [...this.links.values()].map((l) => l.threads.get(ref)).find(Boolean) || null,
      on: { state: (state, detail) => this.became(state, detail), message: on("message"), press: on("press"), stop: on("stop") },
    });
  }

  became(state, detail = "") {
    if (state !== this.state || detail !== this.why) this.hub.log("bot is", { app: this.id, state, ...(detail ? { why: detail } : {}) });
    Object.assign(this, { state, why: detail });
    clearTimeout(this.retry);
    if (state === "on") {
      this.refused = 0;
      this.later.clear();
    }
    if (state === "refused") this.retry = setTimeout(() => this.hub.phase === "on" && this.service.start(), Math.min(this.hub.times.again * 2 ** this.refused++, this.hub.times.seldom));
    for (const l of this.links.values()) for (const x of l.lines) x.say({ t: "state", state });
  }

  stop() {
    clearTimeout(this.retry);
    this.service.stop();
  }

  // What the chat app takes in a message, and of files no more than this hub carries.
  get limits() {
    const { files, ...limits } = this.service.limits, most = this.carries, cut = (x) => x && { ...x, bytes: Math.min(x.bytes, most) };
    return files ? { ...limits, files: { ...files, together: Math.min(files.together || most, most), picture: cut(files.picture), film: cut(files.film), file: cut(files.file) } } : limits;
  }
  // Bytes in the files of one message.
  get carries() {
    const { FILE_MB, FILES_MB } = this.hub.L;
    return Math.min(FILE_MB, FILES_MB / 2) * 1e6;
  }
  // Whether the hub has room for so many bytes of files from this computer.
  roomFor(link, bytes) {
    const sum = (links) => links.reduce((n, l) => n + (l === link ? 0 : l.parcel?.of || 0), bytes), most = this.hub.L.FILES_MB * 1e6;
    return sum(this.of(link.who)) <= most / 2 && sum([...this.hub.bots.values()].flatMap((b) => [...b.links.values()])) <= most;
  }

  // Everybody the module may have to write to: whoever has a computer here, and whoever has just written.
  get people() {
    const all = new Map([...this.links.values()].map((l) => [personOf(l.who), l.who]));
    for (const [person, who] of this.places) all.set(person, who);
    return [...all.values()];
  }
  of(who) {
    return [...this.links.values()].filter((l) => l.user === who.id && l.team === who.team);
  }
  // The one that they call by its name. end: what came after that, which can be a part of it, as in "desk!".
  named(who, name, end) {
    const theirs = this.of(who), called = (what) => theirs.find((l) => l.name.toLowerCase() === cleanName(what).toLowerCase());
    return name ? called(name + end) || called(name) : undefined;
  }
  // Threads that this hub hears of only now, since their computer has come back. Some chat apps have to be asked what was written there while
  // no hub was at work.
  async missedIn(refs) {
    try { await this.service.missedIn?.(refs, this.hub.before); } catch (x) { this.hub.log("not taken in", { app: this.id, what: "what was missed", code: word(x) }); }
  }
  // What one person's computers may ask for together.
  share({ user: id, team }) {
    const person = personOf({ id, team }), rate = 2 * this.hub.L.CALLS_PER_SEC;
    if (!this.shares.has(person)) this.shares.set(person, new Bucket(rate, 25 * rate));
    return this.shares.get(person);
  }

  // What the chat app wants to know to write to somebody, where it wants more than their id. The hub sends its own pass to that address, so
  // a computer, which keeps it for the hub that comes after this one, gets it with a mark that nobody else can make.
  placeOf(who) {
    const place = this.places.get(personOf(who))?.place;
    return place ? { place } : {};
  }
  pack(who) {
    return who.place ? { place: { is: who.place, mark: this.hub.mac("place", this.id, who.team, who.id, JSON.stringify(who.place)) } } : {};
  }
  placed({ user: id, team }, { is, mark }) {
    const person = personOf({ id, team });
    if (!is || typeof is !== "object" || typeof mark !== "string" || !same(this.hub.mac("place", this.id, team, id, JSON.stringify(is)), mark) || this.places.has(person)) return;
    keep(this.places, MOST.places, person, { id, team, place: is });
  }

  // ---- what people do

  async event(kind, e) {
    const { hub } = this, { who } = e, flat = this.service.threads === false; // as it is in this person's chat, just now
    if (who.place) keep(this.places, MOST.places, personOf(who), { id: who.id, team: who.team, place: who.place });
    this.wake(who);
    // The same after this hub has started again, so that a computer notices when the chat app repeats something.
    const id = hub.mac("event", this.id, String(e.id));
    if (!hub.first(id)) return undefined;
    const say = (text) => this.say(e, text);
    if (kind === "message") {
      const [, link, unlink, name = "", end] = OWN.exec(e.text) || [], alone = !this.owner(kind, e), one = this.named(who, name, end);
      if (e.asks || (alone && (link || unlink || !this.of(who).length)) || (this.inThread && one)) return this.serve(e, !!unlink && { name, one }, say);
    }
    const { link, why, passed } = await this.inTurn(who, this.owner(kind, e), async () => {
      const found = await this.find(kind, e, flat);
      return { ...found, passed: found.link?.pass(kind, id, e, flat) };
    });
    if (link && (await passed)) return undefined;
    hub.log("not passed on", { app: this.id, what: kind, why: link ? "unclear" : "away" });
    return say(why || `The connection to ${link.name} broke just then, so it isn't clear whether ${kind === "message" ? "your message" : "this"} got there. Look before you do it again.`);
  }

  // What the hub itself has to say to somebody. Like the bridge, it waits for the first try only.
  say(e, text, [ms, ...more] = this.hub.times.say) {
    return Promise.resolve(e.reply(text)).catch((x) => {
      if (ms && !x.gone && !x.never) setTimeout(() => this.say(e, text, more), Math.max(ms, x.retryMs || 0)).unref();
      else this.hub.log("unanswered", { app: this.id, code: word(x) });
    });
  }

  // Their chat with the bot is open: they may have blocked it for a while. The computer that gets what they wrote tries at once what it
  // held back. To the others it looks as if the bot's connection was back, so they do that as well.
  wake(who) {
    this.later.delete(personOf(who));
    if (this.state !== "on") return;
    for (const l of this.of(who)) if (l.held) {
      l.held = false;
      for (const state of ["connecting", "on"]) l.line?.say({ t: "state", state });
    }
  }

  // The computer whose thread it is, as far as the hub knows, or whose message was answered, or whose request a button belongs to.
  owner(kind, e) {
    const theirs = this.of(e.who), ask = kind === "press" ? String(e.value ?? "").split(":")[0] : "";
    return theirs.find((l) => l.has(e.thread)) || theirs.find((l) => l.has(e.about)) || (ask && theirs.find((l) => l.asks.has(ask))) || null;
  }

  // Several things that wait for a computer look for it at different moments. Without this, what somebody wrote last, to take back what was before
  // it, could get there first. So each waits for those before it, unless the two are known to be for different computers.
  async inTurn(who, link, hand) {
    const person = personOf(who), all = this.turns.get(person) || [], mine = { link };
    mine.over = Promise.allSettled(all.filter((x) => !x.link || !link || x.link === link).map((x) => x.over)).then(hand);
    this.turns.set(person, [...all, mine]);
    try {
      return await mine.over;
    } finally {
      const left = this.turns.get(person).filter((x) => x !== mine);
      left.length ? this.turns.set(person, left) : this.turns.delete(person);
    }
  }

  // The computer that gets it: { link }. Or the words that say why it isn't passed on: { why }. A computer that was here a moment ago, or
  // that a hub which has only just started hasn't heard from yet, gets some time to come back.
  async find(kind, e, flat) {
    const { times } = this.hub, inside = kind !== "message" || !!e.thread || !!e.about;
    for (;;) {
      const theirs = this.of(e.who), link = this.owner(kind, e), here = theirs.filter((l) => l.line);
      if (link?.line) return { link };
      if (!link && here.length === 1 && (theirs.length === 1 || !inside)) return { link: here[0] };
      if (!link && here.length > 1 && !inside) return { why: `${list(here.map((l) => l.name))} are ${here.length > 2 ? "all" : "both"} connected, so it isn't clear which one you mean. ${flat ? "Reply to one of a session's messages." : "Write in a session's thread."}` };
      if (this.hub.phase !== "on" || !(link ? [link] : theirs).some((l) => !l.line && l.awaited)) return { why: this.whyNot(kind, link, inside && here.length === theirs.length) };
      await sleep(times.look);
    }
  }

  whyNot(kind, link, gone) {
    const not = kind === "message" ? "your message wasn't passed on" : "nothing was done";
    if (link) return `${link.name} isn't connected right now, so ${not}. Try again once it is, or go to the computer.`;
    if (gone) return kind === "press" ? "That request isn't open here any more." : `That session isn't shared any more, so ${not}.`;
    return `No computer of yours is connected for this right now, so ${not}. A computer is connected while a session is shared there: /slash-rc ${this.id}, or $slash-rc ${this.id} in Codex. To add another one, write: link`;
  }

  // ---- linking. Whoever writes to the bot gets a number, which does nothing until it is typed at a computer. The computer is told whose it
  // is, and asks its person whether that's right. So a number that somebody was talked into typing is noticed.

  // Where nobody can write to the bot alone, what is for the hub itself is said in a session's thread, or in the app's own way.
  get inThread() {
    return this.service.about.ask ? " in a session's thread" : "";
  }
  linkedHere(all) {
    return `Linked here: ${all.map((l) => `${l.name} (since ${l.created.slice(0, 10)})`).join(", ")}. To take one away, write unlink and its name${this.inThread}, as in: unlink ${all[0].name}`;
  }

  // What people say to the hub itself.
  serve({ who, at }, unlink, say) {
    if (!this.asked.has(personOf(who))) keep(this.asked, MOST.places, personOf(who), new Bucket(1 / 20, 8));
    const asked = this.asked.get(personOf(who)), { told } = asked;
    Object.assign(asked, { listed: this.listed(who), told: room(asked) > 0 });
    if (asked.told) { // anybody can write to a bot, all day long, and hears once that it's too much
      this.hub.count("limit, questions");
      return told ? undefined : say("That was a lot at once, so nothing was done. Wait a minute, then write it again.");
    }
    if (!(Math.abs(Date.now() - at) < FRESH)) return say("That took a while to get here, so nothing was done. Write it again.");
    return unlink ? this.unlink(who, unlink, say) : this.offer(who, say);
  }

  // Whether they are on the list, if there is one.
  listed({ address = "" }) {
    const { people } = this.hub.config, is = address.toLowerCase();
    return !people.length || people.some((p) => (p.startsWith("*") ? is.endsWith(p.slice(1)) : is === p));
  }

  offer(who, say) {
    const { hub } = this, now = Date.now(), theirs = this.of(who), { COMPUTERS_PER_PERSON: most } = hub.L;
    if (!this.listed(who)) return say(`Only people on its list can use this bot, and you aren't there. Whoever runs it can add you${who.address ? `: ${who.address}` : ""}.`);
    if (theirs.length >= most) return say(`${theirs.length} computers of yours are linked, which is the most. ${this.linkedHere(theirs)}`);
    for (const [n, had] of this.numbers) if (had.until <= now) this.numbers.delete(n);
    let [n, has] = [...this.numbers].find(([, x]) => personOf(x.who) === personOf(who) && !x.key && x.until - now > hub.times.number / 5) || [];
    if (!has) {
      if (this.numbers.size >= MOST.numbers) return say("Too many people are linking a computer right now. Try again in ten minutes.");
      do n = String(crypto.randomInt(1e6)).padStart(6, "0"); while (this.numbers.has(n));
      this.numbers.set(n, (has = { until: now + hub.times.number }));
      hub.log("number given", { app: this.id });
    }
    Object.assign(has, { who, say });
    const minutes = Math.round((has.until - now) / 60e3);
    return say([
      `${theirs.length ? "Your number for another computer" : "This bot brings your coding sessions here. Your number for a computer"} is ${n.slice(0, 3)} ${n.slice(3)}. It works for ${minutes} minute${minutes === 1 ? "" : "s"}.`,
      `1. On that computer, type /slash-rc ${this.id} in a session. In Codex it's $slash-rc ${this.id}. If there's no such command, install slash-rc first: ${HELP}`,
      `2. If it doesn't ask for the number, paste this into a terminal there: ~/.slash-rc/slash-rc ${this.id} join ${hub.config.address}`,
      "Never type a number that somebody else gives you.",
      ...(theirs.length ? [this.linkedHere(theirs)] : []),
    ].join("\n"));
  }

  // A number that was typed at a computer: whose it is. It works for one computer only.
  take(line, typed) {
    // Whoever sits next to a linked computer has a limit of their own. Everybody else shares one more, which strangers can use up.
    const { hub } = this, budgets = [hub.wrongFrom(line.address), ...([...hub.lines].some((l) => l.link && l.address === line.address) ? [] : [hub.wrong])];
    if (budgets.some((b) => (b.refill(), b.left < 1))) throw fail("MANY");
    const n = this.numbers.get(String(typed));
    if (!n || n.until <= Date.now() || (n.key && n.key !== line.key)) {
      for (const b of budgets) b.take(1);
      hub.log("wrong number", { app: this.id });
      line.wrong = (line.wrong + 1) % TRIES;
      throw fail(line.wrong ? "WRONG" : "TRIES");
    }
    // One that was typed there before counts no more: somebody may have said that it isn't theirs.
    for (const [other, x] of this.numbers) if (x !== n && x.key === line.key) this.numbers.delete(other);
    n.key = line.key;
    return { who: this.told(n.who) };
  }
  // Somebody, as a computer gets to know them.
  told({ id, team, name = "", address = "", place }) {
    return { id, team, name: String(name), address: String(address), ...this.pack({ id, team, place }) };
  }

  // Its person has said that it's them. asked: whom they were asked about there. Nobody else is linked, whatever may have gone wrong.
  // command: what they type there to share a session.
  accept(line, { who: asked, name: called, command }) {
    const { hub } = this, { link: is } = line, person = personOf(asked || {}), [number, n] = [...this.numbers].find(([, x]) => x.key === line.key && x.until > Date.now()) || [];
    if (!n && is && personOf(is.who) === person) return { name: is.name, who: is.who }; // it was linked, and only the answer got lost
    if (!n) throw fail("LATE");
    if (personOf(n.who) !== person) throw fail("OTHER");
    const { who } = n, id = hub.idOf(this.id, line.key), had = this.links.get(id), others = this.of(who).filter((l) => l !== had);
    if (others.length >= hub.L.COMPUTERS_PER_PERSON) throw fail("FULL");
    const base = cleanName(called, 40, "computer"), taken = new Set(others.map((l) => l.name.toLowerCase()));
    let name = base;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    const kept = { id, app: this.id, user: who.id, team: who.team, key: line.key, name, created: new Date().toISOString() };
    hub.state.keep(kept);
    hub.known.add(id);
    this.numbers.delete(number);
    let link = had && personOf(had.who) === personOf(who) ? Object.assign(had, { name }) : null;
    if (!link) {
      if (had) this.forget(had, "", line);
      this.links.set(id, (link = new Link(this, kept)));
    }
    if (line.link !== link) {
      link.join(line);
      link.here(line); // there is nothing of its own yet
    }
    clearTimeout(line.timer);
    hub.log("linked", { app: this.id });
    n.say(`${name} is linked. A session that you share there with ${/^[/$][\w-]{1,30}$/.test(command) ? command : "/slash-rc"} ${this.id} shows up here. If you didn't do this, write${this.inThread}: unlink ${name}`);
    return { name, who: this.told(who) };
  }

  unlink(who, { name, one }, say) {
    const theirs = this.of(who);
    if (one) {
      this.forget(one, "person");
      return say(`${one.name} is unlinked. It can't see or write anything here any more.`);
    }
    if (!theirs.length) return say("No computer of yours is linked here.");
    return say(`${name ? "No computer of yours has that name. " : ""}${this.linkedHere(theirs)}`);
  }

  // `but`: a connection that goes on, because that computer has just been linked to somebody else.
  forget(link, by, but = null) {
    this.links.delete(link.id);
    if (!but) {
      this.hub.state.drop(link.id);
      this.hub.known.delete(link.id);
    }
    for (const l of link.lines) if (l !== but) {
      l.say({ t: "unlinked" });
      l.stranger();
    }
    link.lines.clear();
    link.parcel?.quit.abort("stopped"); // what is on its way into the chat just now doesn't get there any more
    link.parcel = null;
    for (const e of link.events.values()) e.got(false);
    if (by) this.hub.log("unlinked", { app: this.id, by });
  }
}
