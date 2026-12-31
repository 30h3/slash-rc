// People who watch a session: somebody else's phones, which the person here has let in once and shares single sessions with.
//
// A guest gets nothing by itself. Their phone isn't among this computer's phones (`via: "guest"` is none of the ways that lib/core.mjs knows), their
// connections aren't among its connections, and what they may ask and hear is on the list right below and nowhere else. So a request, an event, a kind of
// record or a field that somebody adds to slash-rc is closed to them until it is on there. Nor do they count as present: nobody waits for them.
//
// A session is shared with a guest from a moment on, or with everything so far. What was there before that moment stays out of every answer: of the page
// before, of what comes after a gap or a restart, of the output of a step, of files and pictures. It is told by when a record began, and by its id if it was
// there already, and both are written down. A message counts from when it was written, however long the tool took to read it. What nobody can tell the age of
// stays out as well. So does a session's title, which the tools make from what was said first, and how much there was.
//
// That something waits for an answer a guest sees, but not what: of a step that may still have to be allowed they get its name alone.
//
// A guest can suggest a message. It waits here and nowhere else, until a phone that manages sends it or an hour has gone by. Then it goes in as a message of that phone's.
import crypto from "node:crypto";

export const GUEST = {
  routes: new Set([
    "GET /api/state", "POST /api/watch", "POST /api/here", "DELETE /api/devices/me",
    "GET /api/push", "POST /api/push", "DELETE /api/push", // about the notifications of the phone that asks, and no other
    ...["GET items", "GET output", "GET picture", "POST suggest", "POST unsuggest"].map((r) => r.replace(" ", " /api/sessions/:sid/")),
  ]),
  events: new Set(["hello", "session", "sync", "gone", "bye", "suggestions"]),
  // By kind, what they get of a record. A message on its way isn't in here: it shows once it is in the conversation.
  records: {
    user: ["id", "kind", "text", "via", "command", "pictures", "author", "ts"],
    assistant: ["id", "kind", "text", "thought", "ts"],
    tool: ["id", "kind", "name", "does", "summary", "state", "out", "more", "pictures", "ts"],
    shown: ["id", "kind", "text", "files", "more", "page", "ts"],
    turn: ["id", "kind", "ms", "interrupted", "helpers", "ts"],
    ask: ["id", "kind", "state", "ask", "tool", "how", "created", "at"],
    note: ["id", "kind", "text", "ts"], // only with everything so far: it can be about something from before, as what a helper reports is
  },
};

export const OTHER = "somebody else"; // no user name has a space in it
export const MOST_WORDS = 2000; // characters of a suggestion
const MOST_OPEN = 5, MOST_AN_HOUR = 30; // of one guest
const HOUR = 3600e3;
const LARGE = 40 * 1024 * 1024; // bytes of pictures and files that go to guests in a day, of those that go through Cloud at all
// All bytes that go between here and guests in a day. A relay lets 256 MiB through for one computer, then nobody gets to it until midnight UTC. With what
// lib/core.mjs lets the phones here have of large files, 150 MiB, that leaves these phones 42 for everything else. EASY: from there on a guest gets only what is new.
export const MOST_A_DAY = 64 * 1024 * 1024;
const today = () => Math.floor(Date.now() / 864e5); // a day is the relay's

// An amount for a day that several guests share. Half of it is in equal parts, one for each, which nobody else can use up. The other half is for whoever comes first.
class Day {
  constructor(most) {
    Object.assign(this, { most, day: 0, used: new Map() });
  }
  add(id, n) {
    if (this.day !== today()) Object.assign(this, { day: today(), used: new Map() });
    this.used.set(id, (this.used.get(id) || 0) + n);
  }
  // What one of them still has, and `part`, what is theirs alone. all: the ids of the guests that there are now. What others have used counts for the common half.
  left(id, all) {
    const used = this.day === today() ? this.used : new Map(), part = this.most / 2 / Math.max(1, all.length);
    let common = this.most / 2, own = part, total = this.most;
    for (const [one, n] of used) {
      total -= n;
      common -= all.includes(one) ? Math.max(0, n - part) : n;
      if (one === id) own = Math.max(0, part - n);
    }
    return { left: Math.min(total, own + Math.max(0, common)), part };
  }
}
const STILL = new Set(["left", "expired"]); // a request that is over here, and open at the computer (`settle` in lib/core.mjs)
const PRESENT_MS = 50e3; // as in lib/core.mjs
const MSG_ID = /^[A-Za-z0-9_-]{12,40}$/;
const rid = (n = 12) => crypto.randomBytes(n).toString("base64url");
const reply = (status, body) => ({ status, body });
const no = (status, code, error, more) => reply(status, { error, code, ...more });
const closed = () => no(404, "gone", "That session isn't shared with you any more.", { closed: true });
const notHere = () => no(404, "gone", "That isn't there for you to see.");
const odd = (code) => no(400, code, "Something is wrong with that request, so nothing was changed.");
const enough = () => no(429, "enough", "That's enough for today: there is only so much that your friend's computer can send through Cloud in a day.");
const pick = (rec, fields) => Object.fromEntries(fields.filter((k) => rec[k] !== undefined).map((k) => [k, rec[k]]));

// What can't be seen: control characters, marks that change the direction of text, and characters that a model reads and nobody else. Some of them belong to an emoji.
const HIDDEN = /[0-9#*]\ufe0f\u20e3|\p{Extended_Pictographic}[\u{1f3fb}-\u{1f3ff}]?\ufe0f?(?:\u200d\p{Extended_Pictographic}[\u{1f3fb}-\u{1f3ff}]?\ufe0f?)*|(?![\n\t])[\u2800\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
const isHidden = (m) => /^[\u2800\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(m);
// A guest's words as they would go to the session, without any of that: { text, marked }. marked: with a sign for each, or "" if there was none.
export function clearly(raw) {
  const all = raw.toWellFormed().replace(/\r\n?/g, "\n"), as = (sign) => all.replace(HIDDEN, (m) => (isHidden(m) ? sign(m) : m)).replace(/\n{4,}/g, "\n\n\n").trim();
  const text = as(() => ""), marked = as((m) => `⟨U+${m.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}⟩`);
  return { text, marked: marked === text ? "" : marked };
}

export class Guests {
  // A guest is `dev.guest`: whoever the account service has connected with the person here, by the id of that connection. `dev.id` is which of their phones it is.
  constructor(core) {
    // conns: their open connections, by id. shares: sid -> the id of a guest -> { all, at, before, waits, tag }. ideas: what they have suggested, by its id here.
    Object.assign(this, { core, conns: new Map(), shares: new Map(), ideas: new Map(), large: new Day(LARGE), went: new Day(MOST_A_DAY) });
  }

  // Who has been let in: lib/cloud/guests.mjs, or nobody.
  get store() {
    return this.core.devices.guest || null;
  }
  get(id) {
    return this.store?.get(id) || null;
  }

  // ---------------------------------------------------------------- what is shared with whom

  of(sid, id) {
    return (this.get(id) && this.shares.get(sid)?.get(id)) || null;
  }

  // Whether a session can be shared with anybody at all: only while it goes on and phones have it, and nobody has turned Cloud off for it, for that is the
  // way that a guest comes.
  may(s) {
    return this.core.sessions.get(s.sid) === s && !s.over && !s.homeOnly && (s.scopes.lan || s.scopes.cloud);
  }

  // Shares it. all: with everything so far. Said twice it begins once. Null if it can't be written down, and then nothing has changed.
  begin(s, id, all) {
    const had = this.of(s.sid, id);
    if (had?.all === all) return had;
    // tag: it is in the epoch that this guest's phone hears, so that what it has from before never mixes with this.
    // waits: messages that are written and that the tool hasn't read yet, by a mark of their words. So they are known also after a restart, which forgets the messages.
    const waits = all ? [] : [...s.msgs.values()].filter((m) => m.state !== "failed").map((m) => this.markOf(this.core.words(m)));
    const share = { all, at: Date.now(), before: new Set(all ? [] : s.log.recs.keys()), waits, tag: rid(6) }, was = this.shares.get(s.sid), now = new Map(was).set(id, share);
    this.shares.set(s.sid, now);
    const written = this.write(true);
    if (!written || !this.core.save(s)) { // the session's own file says so as well, see `restore`
      if (was) this.shares.set(s.sid, was); else this.shares.delete(s.sid);
      if (written) this.write();
      return null;
    }
    this.core.log("a session is shared with a guest");
    for (const c of this.conns.values()) if (c.dev.guest === id) this.tell(c, s);
    if (!this.watching(s.sid, id)) for (const p of this.store.phones(id)) this.core.push?.deliver(p.id, "shared");
    this.told(s);
    return share;
  }

  // Ends it. True, false if it wasn't shared with them, or "unwritten".
  end(sid, id) {
    const of = this.shares.get(sid), s = this.core.sessions.get(sid);
    if (!of?.delete(id)) return this.store?.unwritten?.size ? this.late() || "unwritten" : false;
    if (!of.size) this.shares.delete(sid);
    for (const x of this.ideas.values()) if (x.sid === sid && x.guest === id && x.state === "open") this.become(x, "over");
    for (const c of this.conns.values()) {
      if (c.dev.guest !== id) continue;
      if (c.mark?.sid === sid) c.mark = null;
      c.said.delete(sid);
      c.send("gone", { sid, why: "it isn't shared with you any more", left: [], maybe: [] });
    }
    this.core.log("a session isn't shared with a guest any more");
    if (s) this.told(s);
    return this.write() || "unwritten";
  }

  // Something about a session is otherwise. What can't be shared any more isn't. False if that couldn't be written down.
  settle(sid) {
    const s = this.core.sessions.get(sid);
    return s && this.may(s) ? true : [...(this.shares.get(sid)?.keys() || [])].map((id) => this.end(sid, id)).every((x) => x !== "unwritten");
  }

  // Who may watch it has changed: the phones here hear it, and it may be a reason to connect.
  told(s) {
    this.core.changed(s);
    this.core.shared();
  }

  markOf(text) {
    return crypto.createHmac("sha256", this.store.key).update(text.trim().slice(0, 19000)).digest("base64url").slice(0, 16);
  }

  // Something that a person wrote has come into the conversation. For whom it was written before the sharing began, it is from before, whenever the tool has
  // taken it. m: the message that it was, if a phone sent it and this is known. written: when, if the tool says so.
  taken(s, { id, kind, text = "" }, m, written = "") {
    if (kind !== "user" || !this.shares.has(s.sid)) return;
    const at = [m?.ts, written].map((x) => Date.parse(x || "")).filter(Boolean), mark = this.markOf(text);
    let news = false;
    for (const x of this.shares.get(s.sid).values()) {
      if (x.all || x.before.has(id)) continue;
      const n = x.waits.indexOf(mark);
      if (n < 0 && !at.some((t) => t < x.at)) continue;
      if (n >= 0) x.waits.splice(n, 1);
      x.before.add(id);
      news = true;
    }
    if (news) this.write();
  }

  // fresh: something begins with this. If it can't be written down now, it isn't later either.
  write(fresh = false) {
    if (!this.store) return true;
    const all = {};
    for (const [sid, of] of this.shares) all[sid] = { startedAt: this.core.sessions.get(sid)?.startedAt || "", who: Object.fromEntries([...of].map(([id, x]) => [id, { all: x.all, at: x.at, before: [...x.before], waits: x.waits, tag: x.tag }])) };
    return this.store.keep(all, fresh);
  }
  late() {
    this.store?.late();
    return !this.store?.unwritten?.size;
  }

  // What a session's own file has of this (`save` in the core): the tags. Slash-rc 0.5.0 leaves out what it doesn't know as soon as it writes that file.
  tags(sid) {
    return [...(this.shares.get(sid)?.values() || [])].map((x) => x.tag);
  }

  // After a restart. Only for a session that is still the same: one that was turned off and shared again meanwhile, by whatever version, has begun at another time.
  // And only if no older version has had it meanwhile: with that, Cloud can have been off for the session, which ends this.
  restore() {
    const kept = this.store?.shares || {};
    for (const [sid, { startedAt, who } = {}] of Object.entries(kept)) {
      const s = this.core.sessions.get(sid);
      if (!s || s.startedAt !== startedAt || !this.may(s) || !who || typeof who !== "object") continue;
      const of = new Map(Object.entries(who).filter(([id, x]) => this.get(id) && x?.at > 0 && typeof x.tag === "string" && Array.isArray(x.before) && s.watched?.includes(x.tag)).map(([id, x]) => [id, { all: x.all === true, at: x.at, before: new Set(x.before), waits: Array.isArray(x.waits) ? x.waits : [], tag: x.tag }]));
      if (of.size) this.shares.set(sid, of);
    }
    for (const s of this.core.sessions.values()) delete s.watched;
    if (Object.keys(kept).length) this.write();
  }

  // Whoever isn't to be let in any more loses it all, on each of their phones. True, false if nobody knows them, or "unwritten".
  remove(id, why = "revoked") {
    this.core.cloud?.forget?.(id); // a code that is on its way to a phone of theirs
    if (!this.store?.unwritten?.has(id) && !this.get(id)) return false;
    const phones = this.store.phones(id);
    for (const sid of [...this.shares.keys()]) if (this.shares.get(sid).has(id)) this.end(sid, id);
    const gone = this.store.revoke(id);
    for (const p of phones) this.drop(p.id, why);
    for (const [key, x] of this.ideas) if (x.guest === id) this.ideas.delete(key);
    this.core.shared();
    this.core.log(`a guest was removed (${why})${gone === "unwritten" ? ", but that couldn't be written down" : ""}`);
    return gone;
  }

  // One of their phones goes. With the last one they do.
  leave({ id, guest }) {
    if (this.store.phones(guest).every((p) => p.id === id)) return this.remove(guest, "unpaired on the phone");
    const gone = this.store.revokePhone(id);
    this.drop(id, "unpaired on the phone");
    this.core.relist();
    return gone;
  }

  drop(id, why) {
    for (const c of [...this.conns.values()]) {
      if (c.dev.id !== id) continue;
      c.send("bye", { why });
      this.conns.delete(c.id);
      c.close();
    }
    this.core.budgets.delete(id);
    this.core.push?.forget(id);
  }

  // ---------------------------------------------------------------- what the phones here see of them

  // Whether they have it open right now, as far as their app has said so lately.
  watching(sid, id) {
    const since = Date.now() - PRESENT_MS;
    return [...this.conns.values()].some((c) => c.dev.guest === id && c.visible && c.seen > since && c.mark?.sid === sid);
  }

  // Who may watch this session: for its summary.
  who(sid) {
    return [...(this.shares.get(sid) || [])].filter(([id]) => this.get(id)).map(([id, x]) => ({ id, user: this.get(id).user, all: x.all, since: new Date(x.at).toISOString(), here: this.watching(sid, id) }));
  }

  // Everybody who has been let in, and what is shared with them. knows(s): whether whoever asks may know of that session.
  list(knows = () => true) {
    const since = Date.now() - PRESENT_MS;
    return (this.store?.all || []).map(({ id, user, created, lastSeen }) => {
      const theirs = [...this.shares].filter(([, of]) => of.has(id)).map(([sid, of]) => ({ s: this.core.sessions.get(sid), x: of.get(id) })).filter(({ s }) => s), known = theirs.filter(({ s }) => knows(s));
      return {
        id, user, created, lastSeen, here: [...this.conns.values()].some((c) => c.dev.guest === id && c.seen > since),
        sessions: known.map(({ s, x }) => ({ sid: s.sid, all: x.all, since: new Date(x.at).toISOString() })), ...(known.length < theirs.length ? { more: theirs.length - known.length } : {}),
      };
    });
  }

  // From a phone that manages: shares a session with a guest, or ends that.
  async share(dev, sid, body, own) {
    const { guest, on, all = false } = body, { core } = this;
    if (on === true && !core.outOfTurn(dev, own)) await core.cloud?.stillConnected?.(4e3); // whoever isn't connected with the person any more is gone then
    const refused = core.outOfTurn(dev, own && core.conns.get(own.id)), s = core.sessions.get(sid);
    if (refused) return refused;
    if (!s || !(on === false ? core.knows(dev, s) : core.sees(dev, s))) return no(404, "gone", "That session isn't shared with this phone any more.", { closed: true });
    if (typeof guest !== "string" || typeof on !== "boolean" || typeof all !== "boolean") return odd("guest");
    if (!on) return reply(200, { ok: true, unwritten: this.end(sid, guest) === "unwritten" });
    return this.offer(s, guest, all);
  }

  // The same for whoever sits at the computer.
  offer(s, id, all) {
    if (!this.store) return no(409, "setup", "slash-rc Cloud isn't set up on your computer.");
    if (!this.get(id)) return no(404, "unknown", "Your computer doesn't let that person in any more.");
    if (s.over) return no(409, "over", s.over.words);
    if (!this.may(s)) return no(409, "cloud", "Cloud is turned off for this session, and somebody who watches comes through it. Type /slash-rc cloud in it first.");
    const share = this.begin(s, id, all);
    if (!share) return no(507, "room", "Your computer couldn't write that down, so nothing has changed. Its disk may be full.");
    return reply(200, { ok: true, title: this.title(s, share), all: share.all, since: new Date(share.at).toISOString() });
  }

  removeBy(dev, id, own) {
    const refused = this.core.outOfTurn(dev, own);
    if (refused) return refused;
    const gone = this.remove(id, "removed by whoever let you in");
    return gone ? reply(200, { ok: true, unwritten: gone === "unwritten" }) : no(404, "unknown", "Your computer doesn't let that person in any more.");
  }

  // ---------------------------------------------------------------- what a guest sees

  // Without everything so far, the title that a tool has made stays here.
  title(s, { all }) {
    return all ? this.core.summary(s).title : this.core.names.of(s.sid) || `${s.driver.names.app} session`;
  }

  summary(s, share) {
    const { sid, harness, state, waits, online, turn, helpers, lastActivity } = this.core.summary(s);
    return {
      sid, epoch: this.epoch(s, share), guest: true, computer: this.core.computer, owner: this.core.cloud?.account?.handle || "", harness, title: this.title(s, share), state,
      waits: waits && { ask: waits.ask, since: waits.since, count: waits.count }, online, turn, ...(helpers ? { helpers } : {}), all: share.all,
      since: new Date(share.at).toISOString(), suggest: s.inbox, lastActivity: Math.max(lastActivity, share.at), inbox: false, pictures: false, queued: 0, cwd: "",
    };
  }

  epoch(s, { tag }) {
    return `${s.log.epoch}.${tag}`;
  }

  // For the log (lib/sessionlog.mjs): what this guest gets of an entry there, or null. Whom somebody else's words are from isn't theirs to know.
  sight(s, { all, at, before }, guest) {
    const me = this.get(guest)?.user, open = new Set([...s.asks.values()].filter((a) => (!a.done || a.still) && a.call).map((a) => a.call));
    return ({ rec, live }) => {
      const fields = Object.hasOwn(GUEST.records, rec.kind) && GUEST.records[rec.kind];
      if (!fields) return null;
      const seen = pick(rec, fields);
      if (rec.kind === "ask") { // what is open now, whenever that began, but then without its tool
        if (all || rec.created >= at) return seen;
        delete seen.tool;
        return rec.state === "open" || rec.at >= at ? seen : null;
      }
      if (seen.author && seen.author !== me) seen.author = OTHER;
      if (rec.kind === "tool" && open.has(rec.id)) return null;
      // A tool writes down a call before it asks whether it may, and no other sign comes of a step that nobody has to allow until it is done.
      if (rec.kind === "tool" && rec.state === "running" && (!rec.decided || STILL.has(rec.decided.how))) for (const k of Object.keys(seen)) if (!["id", "kind", "name", "state", "ts"].includes(k)) delete seen[k];
      const began = rec.ts ? Date.parse(rec.ts) : live;
      return all || (rec.kind !== "note" && !before.has(rec.id) && began >= at) ? seen : null;
    };
  }

  // One entry that they see, by what is in it.
  sees(s, share, guest, has) {
    const see = this.sight(s, share, guest);
    for (const e of s.log.recs.values()) { const rec = see(e); if (rec && has(rec)) return rec; }
    return null;
  }

  // Places and changes count up from the beginning of the session, so to a guest they would tell how much came before. They get them from another number on.
  from(s, share) {
    if (share.all) return { o: 0, c: 0 };
    if (share.from?.epoch !== s.log.epoch) share.from = { epoch: s.log.epoch, o: crypto.randomInt(1, 2 ** 40), c: crypto.randomInt(1, 2 ** 40) };
    return share.from;
  }
  moved({ o, c }, m) {
    return { ...m, ...(m.c === undefined ? {} : { c: m.c + c }), ...(m.from ? { from: m.from + c } : {}), put: m.put.map((r) => ({ ...r, o: r.o + o, c: r.c + c })) };
  }

  mine(dev) {
    return [...this.shares.keys()].map((sid) => ({ s: this.core.sessions.get(sid), share: this.of(sid, dev.guest) })).filter(({ s, share }) => s && share);
  }

  // conn: as for `attach` in the core. Whatever is said on it goes by the list first.
  attach(conn, { watch = null, visible = true } = {}) {
    const say = conn.send.bind(conn), { dev } = conn;
    Object.assign(conn, { seen: Date.now(), visible: visible !== false, mark: null, asked: 0, owed: false, said: new Map(), send: (e, d) => { if (GUEST.events.has(e)) say(e, d); } });
    this.conns.set(conn.id, conn);
    const all = this.mine(dev);
    for (const { s, share } of all) conn.said.set(s.sid, this.gist(s, this.summary(s, share)));
    conn.send("hello", { version: this.core.version, api: 1, guest: true, computer: "", stream: conn.id, device: this.device(dev), sessions: all.map(({ s, share }) => this.summary(s, share)), suggestions: this.theirs(dev) });
    if (watch?.sid) this.watch(conn, watch);
  }
  detach(conn) {
    if (!this.conns.delete(conn.id)) return;
    const s = this.core.sessions.get(conn.mark?.sid);
    if (s) this.core.changed(s);
  }

  device({ id, guest }) {
    const { created = "", lastSeen = null } = this.store?.phone(id) || {};
    return { id, name: this.get(guest)?.user || "", created, lastSeen };
  }

  watch(conn, { sid, epoch, c, n = 0 } = {}) {
    if (n && n < conn.asked) return true;
    conn.asked = n || conn.asked;
    const s = typeof sid === "string" ? this.core.sessions.get(sid) : null, was = this.core.sessions.get(conn.mark?.sid), share = s && this.of(sid, conn.dev.guest);
    conn.mark = share ? { sid, epoch, c } : null;
    for (const x of new Set([was, share && s])) if (x) this.core.changed(x); // the phones here see who is there
    if (!share) {
      if (sid) conn.send("gone", { sid: String(sid).slice(0, 80), why: "not shared any more" });
      return false;
    }
    this.sync(conn, true);
    return true;
  }

  sync(conn, always = false) {
    const { mark } = conn, s = mark && this.core.sessions.get(mark.sid), share = s && this.of(s.sid, conn.dev.guest);
    if (!share) return;
    conn.owed ||= always;
    if (conn.busy?.()) return;
    const epoch = this.epoch(s, share), by = this.from(s, share), all = s.log.since(mark.epoch === epoch ? s.log.epoch : "", mark.c - by.c, this.sight(s, share, conn.dev.guest));
    // What they don't see is no news. Their place stays where it was then, or the next piece wouldn't fit.
    if (!conn.owed && all.every((m) => !m.reset && !m.put.length && !m.del.length)) return;
    conn.owed = false;
    for (const m of all) conn.send("sync", { sid: s.sid, ...this.moved(by, m), epoch });
    conn.mark = { sid: s.sid, epoch, c: s.log.c + by.c };
  }

  gist(s, sum) {
    return JSON.stringify({ ...sum, turn: sum.turn === null ? 0 : s.began, lastActivity: Math.floor(sum.lastActivity / 60e3) });
  }

  // Its summary, if there is something new in it.
  tell(conn, s) {
    const share = this.of(s.sid, conn.dev.guest);
    if (!share) return;
    const sum = this.summary(s, share), said = this.gist(s, sum);
    if (conn.said.get(s.sid) !== said) {
      conn.said.set(s.sid, said);
      conn.send("session", sum);
    }
    if (conn.mark?.sid === s.sid) this.sync(conn);
  }
  changed(s) {
    if (this.shares.has(s.sid)) for (const c of this.conns.values()) this.tell(c, s);
  }

  // ---------------------------------------------------------------- what they can ask

  // at: one of GUEST.routes, as the core has seen to.
  async api(dev, at, sid, body, own) {
    const { core } = this;
    if (at === "GET /api/state") return reply(200, { version: core.version, api: 1, guest: true, device: this.device(dev), sessions: this.mine(dev).map(({ s, share }) => this.summary(s, share)), suggestions: this.theirs(dev) });
    if (at === "POST /api/watch") return own ? reply(200, { ok: this.watch(own, body) || !body.sid }) : no(404, "stream", "That connection has closed.");
    if (at === "POST /api/here") {
      if (!own) return no(404, "stream", "That connection has closed.");
      if (typeof body.visible === "boolean") own.visible = body.visible;
      const s = core.sessions.get(own.mark?.sid);
      if (s) core.changed(s);
      return reply(200, { ok: true });
    }
    if (at === "DELETE /api/devices/me") {
      setImmediate(() => this.leave(dev)); // after this answer is on its way
      return reply(200, { ok: true });
    }
    if (at.endsWith(" /api/push") && core.push) return core.push.api(dev, at.split(" ")[0], body);
    const s = sid ? core.sessions.get(sid) : null, share = s && this.of(sid, dev.guest);
    if (!share) return closed();
    if (at.startsWith("GET ") && this.isScarce(dev.guest)) return enough();
    if (at.endsWith("/items")) {
      const epoch = this.epoch(s, share), by = this.from(s, share), before = Number(body.before) || Infinity;
      if (body.epoch !== epoch) return no(409, "epoch", "This session was reloaded.");
      return reply(200, { ...this.moved(by, s.log.before(before - by.o, this.sight(s, share, dev.guest))), epoch });
    }
    if (at.endsWith("/output")) {
      const id = String(body.id || ""), t = this.sees(s, share, dev.guest, (r) => r.kind === "tool" && r.id === id && (r.state !== "running" || r.summary !== undefined)) && s.driver.output(id);
      if (!t) return notHere();
      const input = JSON.stringify(t.input ?? null, null, 2) || "";
      return reply(200, { output: t.output, input: input.length > 20000 ? `${input.slice(0, 20000)}\n…` : input });
    }
    if (at.endsWith("/picture")) {
      const { id, n, as } = body;
      if (typeof id !== "string" || !this.sees(s, share, dev.guest, (r) => [...(r.pictures || []), ...(r.files || [])].some((p) => p.id === id))) return notHere();
      if (!this.roomFor(0, dev.guest)) return enough();
      const r = (await core.shown.back(s.sid, { id, n, as })) || core.pictures.back(s.sid, { id, n, as });
      if (!this.of(sid, dev.guest)) return closed(); // it has ended while this was read
      if (r.body.data) { this.roomFor(r.body.data.length, dev.guest); core.roomFor(r.body.data.length); }
      return r;
    }
    if (at.endsWith("/suggest")) return own ? this.suggest(dev, s, body) : no(409, "late", "That came too late, so it wasn't sent. Try again.");
    if (at.endsWith("/unsuggest")) {
      const x = [...this.ideas.values()].find((i) => i.guest === dev.guest && i.sid === sid && i.key === body.id);
      if (x?.state !== "open") return no(410, "gone", "That suggestion isn't open any more.", x ? { state: x.state } : {});
      this.ideas.delete(x.id);
      this.news(x);
      return reply(200, { ok: true });
    }
    return no(403, "guest", "Only whoever shares this session can do that.");
  }

  // Who has a share of what there is for a day.
  get everyone() {
    return (this.store?.all || []).map((g) => g.id);
  }

  // Whether so many bytes more are all right for today, for this guest.
  roomFor(n, id) {
    if (this.large.left(id, this.everyone).left <= 0) return false;
    this.large.add(id, n);
    return true;
  }

  // Bytes that have gone between here and a guest, whatever they were. False once that is all they get today: then they don't get in until tomorrow.
  spent(n, id) {
    this.went.add(id, n);
    return this.went.left(id, this.everyone).left > 0;
  }
  // There isn't much left: from here on a guest gets only what is new.
  isScarce(id) {
    const { left, part } = this.went.left(id, this.everyone);
    return left <= part / 2;
  }

  // ---------------------------------------------------------------- suggestions

  suggest(dev, s, { id, text }) {
    if (typeof id !== "string" || !MSG_ID.test(id)) return odd("id");
    const theirs = [...this.ideas.values()].filter((x) => x.guest === dev.guest), had = theirs.find((x) => x.key === id);
    if (had) return had.sid === s.sid ? reply(200, { ok: true, id, state: had.state, again: true }) : odd("id");
    if (!s.inbox) return no(409, "inbox", "This session can't take messages from a phone.");
    if (typeof text !== "string") return odd("empty");
    if (text.length > MOST_WORDS * 4) return this.tooLong();
    const said = clearly(text), now = Date.now();
    if (!said.text) return no(400, "empty", "Write something first.");
    if (said.text.length > MOST_WORDS) return this.tooLong();
    if (theirs.filter((x) => x.state === "open").length >= MOST_OPEN) return no(429, "open", `${MOST_OPEN} of your suggestions are open already. Take one back, or wait until somebody has read them.`);
    this.times ??= new Map();
    const lately = (this.times.get(dev.guest) || []).filter((t) => now - t < HOUR);
    if (lately.length >= MOST_AN_HOUR) return no(429, "often", "That's a lot of suggestions. Wait a while.");
    this.times.set(dev.guest, [...lately, now]);
    // message: the id that it has once it is sent. So it is one message, however often somebody taps.
    const x = { id: rid(), message: rid(), key: id, sid: s.sid, guest: dev.guest, user: this.get(dev.guest).user, ...said, at: now, until: now + HOUR, state: "open" };
    x.timer = setTimeout(() => this.become(x, "over"), HOUR);
    x.timer.unref?.();
    this.ideas.set(x.id, x);
    this.core.log("a guest suggests something");
    this.news(x);
    this.core.wanted(s, () => x.state === "open");
    return reply(200, { ok: true, id, state: "open" });
  }
  tooLong() {
    return no(413, "long", `That is too long (${MOST_WORDS.toLocaleString("en-US")} characters at most).`);
  }

  become(x, state) {
    if (x.state !== "open") return;
    clearTimeout(x.timer);
    Object.assign(x, { state, done: Date.now() });
    this.news(x);
  }

  // From a phone that manages. What it has sent is a message of its own (`send` in the core), of which the core takes one by that id.
  decide(dev, sid, { id, do: what, as = "them", epoch }, own) {
    const { core } = this, refused = core.outOfTurn(dev, own), s = core.sessions.get(sid), x = this.ideas.get(String(id || ""));
    if (refused) return refused;
    if (!core.sees(dev, s)) return no(404, "gone", "That session isn't shared with this phone any more.", { closed: true });
    if (what !== "send" && what !== "dismiss") return odd("do");
    if (as !== "them" && as !== "me") return odd("as");
    if (x?.sid !== sid) return no(410, "gone", "That suggestion isn't open any more.");
    const becomes = what === "send" ? "sent" : "dismissed", said = () => ({ state: x.state, ...(x.as ? { as: x.as } : {}) });
    if (x.state === becomes) return reply(200, { ok: true, ...said(), again: true });
    if (x.state === "open" && Date.now() >= x.until) this.become(x, "over");
    if (x.state !== "open") return no(410, "gone", "That suggestion isn't open any more.", { state: x.state });
    // Whose words they are the tool is told, also of a text that begins like a command: as a message none is run, and it isn't the person's own. Only an order is.
    // The name of a command, with a tool that a phone can give orders to, or could: it runs as if the phone had chosen it from the list, or it doesn't.
    const [, name] = /^\/(\S+)$/.exec(x.text) || [];
    if (what === "send" && name && core.orders.of(s) !== "tool") {
      const r = core.orders.give(dev, s, { id: x.message, epoch, do: "command", name }, own);
      if (r.status !== 200) return r;
      x.as = "me";
    } else if (what === "send") {
      const r = core.send(dev, s, { epoch, id: x.message, text: x.text }, as === "them" ? x.user : "");
      if (r.status !== 200) return r;
      x.as = as;
    }
    this.become(x, becomes);
    return reply(200, { ok: true, ...said() });
  }

  // It was sent as an order, and that wasn't carried out: so it is open again, if there is still time. order: the id that it had. Another try is another order.
  again(order) {
    const x = [...this.ideas.values()].find((i) => i.message === order && i.state === "sent");
    if (!x || !this.of(x.sid, x.guest)) return;
    const left = x.until - Date.now();
    Object.assign(x, { state: "open", message: rid() });
    delete x.as;
    delete x.done;
    if (left <= 0) return this.become(x, "over");
    x.timer = setTimeout(() => this.become(x, "over"), left);
    x.timer.unref?.();
    this.news(x);
  }

  // What is open for a session, for the phones that manage. And a guest's own, all of them.
  open(sid) {
    return [...this.ideas.values()].filter((x) => x.sid === sid && x.state === "open").map(({ id, user, guest, text, marked, at, until }) => ({ id, user, guest, text, ...(marked ? { marked } : {}), at, until }));
  }
  theirs({ guest: id }, sid = "") {
    const by = new Map(sid ? [[sid, []]] : []);
    for (const x of this.ideas.values()) if (x.guest === id && (!sid || x.sid === sid) && this.of(x.sid, id)) by.set(x.sid, [...(by.get(x.sid) || []), { id: x.key, text: x.text, state: x.state, at: x.at, until: x.until }]);
    return [...by].map(([s, list]) => ({ sid: s, list }));
  }
  // For a phone that manages, with its `hello`.
  forPhone(dev) {
    return [...this.core.sessions.values()].filter((s) => this.core.sees(dev, s)).map(({ sid }) => ({ sid, list: this.open(sid) })).filter((x) => x.list.length);
  }

  news({ sid, guest }) {
    const s = this.core.sessions.get(sid);
    if (s) this.core.tellManagers(s, "suggestions", { sid, list: this.open(sid) });
    for (const c of this.conns.values()) if (c.dev.guest === guest && this.of(sid, guest)) c.send("suggestions", this.theirs(c.dev, sid)[0]);
  }

  // Now and then.
  sweep(now = Date.now()) {
    for (const [key, x] of this.ideas) if (x.state !== "open" && now - x.done > HOUR) this.ideas.delete(key);
    for (const [id, times] of this.times || []) if (times.every((t) => now - t > HOUR)) this.times.delete(id);
  }
}

