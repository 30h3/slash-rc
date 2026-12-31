// People who watch a session: somebody else's phones, which the person here has let in once and shares single sessions with.
//
// A guest gets nothing by itself. Their phone isn't among this computer's phones (`via: "guest"` is none of the ways that lib/core.mjs knows), their
// connections aren't among its connections, and what they may ask and hear is on the list right below and nowhere else. So a request, an event, a kind of
// record or a field that somebody adds to slash-rc is closed to them until it is on there. Nor do they count as present: nobody waits for them.
//
// A session is shared with a guest from a moment on, or with everything so far. What was there before that moment stays out of every answer: of the page
// before, of what comes after a gap or a restart, of the output of a step, of files and pictures. It is told by when a record began, and by its id if it was
// there already, and both are written down. What nobody can tell the age of stays out as well. So does a session's title, which the tools make from what was
// said first.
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

export const MOST_WORDS = 2000; // characters of a suggestion
const MOST_OPEN = 5, MOST_AN_HOUR = 30; // of one guest
const HOUR = 3600e3;
const LARGE = 40 * 1024 * 1024; // bytes of pictures and files that go to guests in a day, of those that go through Cloud at all
const PRESENT_MS = 50e3; // as in lib/core.mjs
const MSG_ID = /^[A-Za-z0-9_-]{12,40}$/;
const rid = (n = 12) => crypto.randomBytes(n).toString("base64url");
const reply = (status, body) => ({ status, body });
const no = (status, code, error, more) => reply(status, { error, code, ...more });
const closed = () => no(404, "gone", "That session isn't shared with you any more.", { closed: true });
const notHere = () => no(404, "gone", "That isn't there for you to see.");
const odd = (code) => no(400, code, "Something is wrong with that request, so nothing was changed.");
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
    // conns: their open connections, by id. shares: sid -> the id of a guest -> { all, at, before, tag }. ideas: what they have suggested, by its id here.
    Object.assign(this, { core, conns: new Map(), shares: new Map(), ideas: new Map(), large: { day: 0, sent: 0 } });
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
    const share = { all, at: Date.now(), before: new Set(all ? [] : s.log.recs.keys()), tag: rid(6) }, was = this.shares.get(s.sid), now = new Map(was).set(id, share);
    this.shares.set(s.sid, now);
    if (!this.write()) {
      if (was) this.shares.set(s.sid, was); else this.shares.delete(s.sid);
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

  write() {
    if (!this.store) return true;
    const all = {};
    for (const [sid, of] of this.shares) all[sid] = { startedAt: this.core.sessions.get(sid)?.startedAt || "", who: Object.fromEntries([...of].map(([id, x]) => [id, { all: x.all, at: x.at, before: [...x.before], tag: x.tag }])) };
    return this.store.keep(all);
  }
  late() {
    this.store?.late();
    return !this.store?.unwritten?.size;
  }

  // After a restart. Only for a session that is still the same: one that was turned off and shared again meanwhile, by whatever version, has begun at another time.
  restore() {
    const kept = this.store?.shares || {};
    for (const [sid, { startedAt, who } = {}] of Object.entries(kept)) {
      const s = this.core.sessions.get(sid);
      if (!s || s.startedAt !== startedAt || !this.may(s) || !who || typeof who !== "object") continue;
      const of = new Map(Object.entries(who).filter(([id, x]) => this.get(id) && x?.at > 0 && typeof x.tag === "string" && Array.isArray(x.before)).map(([id, x]) => [id, { all: x.all === true, at: x.at, before: new Set(x.before), tag: x.tag }]));
      if (of.size) this.shares.set(sid, of);
    }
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
    if (!share) return no(507, "room", "Your computer couldn't write that down, so nothing was shared. Its disk may be full.");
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

  // For the log (lib/sessionlog.mjs): what this guest gets of an entry there, or null.
  sight({ all, at, before }) {
    return ({ rec, live }) => {
      const fields = Object.hasOwn(GUEST.records, rec.kind) && GUEST.records[rec.kind];
      if (!fields) return null;
      const seen = pick(rec, fields);
      if (rec.kind === "ask") { // what is open now, whenever that began, but then without its tool
        if (all || rec.created >= at) return seen;
        delete seen.tool;
        return rec.state === "open" || rec.at >= at ? seen : null;
      }
      const began = rec.ts ? Date.parse(rec.ts) : live;
      return all || (rec.kind !== "note" && !before.has(rec.id) && began >= at) ? seen : null;
    };
  }

  // One entry that they see, by what is in it.
  sees(s, share, has) {
    const see = this.sight(share);
    for (const e of s.log.recs.values()) { const rec = see(e); if (rec && has(rec)) return rec; }
    return null;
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
    const epoch = this.epoch(s, share), all = s.log.since(mark.epoch === epoch ? s.log.epoch : "", mark.c, this.sight(share));
    // What they don't see is no news. Their place stays where it was then, or the next piece wouldn't fit.
    if (!conn.owed && all.every((m) => !m.reset && !m.put.length && !m.del.length)) return;
    conn.owed = false;
    for (const m of all) conn.send("sync", { sid: s.sid, ...m, epoch });
    conn.mark = { sid: s.sid, epoch, c: s.log.c };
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
    if (at.endsWith("/items")) {
      const epoch = this.epoch(s, share);
      if (body.epoch !== epoch) return no(409, "epoch", "This session was reloaded.");
      return reply(200, { ...s.log.before(Number(body.before) || Infinity, this.sight(share)), epoch });
    }
    if (at.endsWith("/output")) {
      const id = String(body.id || ""), t = this.sees(s, share, (r) => r.kind === "tool" && r.id === id) && s.driver.output(id);
      if (!t) return notHere();
      const input = JSON.stringify(t.input ?? null, null, 2) || "";
      return reply(200, { output: t.output, input: input.length > 20000 ? `${input.slice(0, 20000)}\n…` : input });
    }
    if (at.endsWith("/picture")) {
      const { id, n, as } = body;
      if (typeof id !== "string" || !this.sees(s, share, (r) => [...(r.pictures || []), ...(r.files || [])].some((p) => p.id === id))) return notHere();
      if (!this.roomFor(0)) return no(429, "enough", "That's enough for today: there is only so much that your friend's computer can send through Cloud in a day.");
      const r = (await core.shown.back(s.sid, { id, n, as })) || core.pictures.back(s.sid, { id, n, as });
      if (!this.of(sid, dev.guest)) return closed(); // it has ended while this was read
      if (r.body.data) { this.roomFor(r.body.data.length); core.roomFor(r.body.data.length); }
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

  // Whether so many bytes more are all right for today.
  roomFor(n) {
    const day = Math.floor(Date.now() / 864e5);
    if (this.large.day !== day) this.large = { day, sent: 0 };
    if (this.large.sent >= LARGE) return false;
    this.large.sent += n;
    return true;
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
    if (what === "send") {
      const how = x.text.startsWith("/") ? "me" : as; // a command has nobody's name on it
      const r = core.send(dev, s, { epoch, id: x.message, text: x.text }, how === "them" ? x.user : "");
      if (r.status !== 200) return r;
      x.as = how;
    }
    this.become(x, becomes);
    return reply(200, { ok: true, ...said() });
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

