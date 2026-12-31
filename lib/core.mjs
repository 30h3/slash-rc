// The rules, in one place, whatever carries them.
//
// The core owns the sessions that have remote control on, their open prompts and the messages on their way in, and it
// decides what each paired phone may see and do. It knows nothing about HTTP, WebSockets or encryption: a transport
// (lib/lan.mjs on the home network, lib/cloud/ over the internet) authenticates a phone, then hands its requests to
// `api()` and its event stream to `attach()`. Nor does it know Claude Code, or any other tool: a session's driver
// (lib/harness/) reports what happens in the session, takes messages to it, and turns a person's choice into the tool's own terms.
//
// A session is shared per scope. `/slash-rc` shares it with phones paired on the home network ("lan"); `/slash-rc cloud`
// with phones paired through Cloud ("cloud"); `/slash-rc slack` and the like with people paired in that chat app (lib/chat/).
// A phone sees only sessions shared with its own kind, and to the core such a person is a phone.
//
// One phone can have two ways in: slash-rc's iPhone app has a button at home, "Use it away from home", which lets it in through Cloud as well. That way is
// called "away". It isn't a scope: what such a phone sees on it follows from what is shared at home (`open`). It has a pairing of its own for that, with
// `from`, its id at home.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gist } from "../web/plain.js";
import { drive } from "./harness/index.mjs";
import { GUEST, Guests } from "./guests.mjs";
import { Names } from "./names.mjs";
import { Numbers } from "./numbers.mjs";
import { Orders } from "./orders.mjs";
import { listOn, onFile, readJSON, readSession, safeId, writeJSON } from "./paths.mjs";
import { ownWords, passedOn, writtenBy } from "./passed.mjs";
import { PICTURES, PICTURE_ID, Pictures } from "./pictures.mjs";
import { sameProcess, startOf } from "./process.mjs";
import { SessionLog } from "./sessionlog.mjs";
import { Shown } from "./shown.mjs";

const rid = (n = 9) => crypto.randomBytes(n).toString("base64url");
const HOMEDIR = os.homedir();
const tilde = (p) => (p && (p === HOMEDIR || p.startsWith(`${HOMEDIR}/`)) ? `~${p.slice(HOMEDIR.length)}` : p || "");
// What a call was about, in the conversation: if that is a file in the session's folder, its path from there. A command stays as it is.
const near = (text, cwd) => {
  const rest = cwd && text.startsWith(`${cwd}/`) ? text.slice(cwd.length + 1) : "";
  return rest && !/\s/.test(rest) ? rest : /\s/.test(text) ? text : tilde(text);
};
const reply = (status, body) => ({ status, body });
const no = (status, code, error, more) => reply(status, { error, code, ...more });
const closed = () => no(404, "gone", "That session isn't shared with this phone any more.", { closed: true }); // and not only what was asked for
const tooLong = (what) => no(413, "long", `That ${what} is too long (${MAX_WORDS.toLocaleString("en-US")} characters at most).`);
const who = ({ id, name, app }) => ({ id, name, ...(app ? { app } : {}) }); // app: the chat app that a person did it in
const LARGE = 150 * 1024 * 1024; // bytes of whole pictures, films and files that go through Cloud in a day
const taken = (pictures) => (pictures?.length ? { pictures: pictures.map(({ id, type }) => ({ id, type })) } : {}); // along with a message

export const SCOPES = ["lan", "cloud", "slack", "teams", "gchat", "discord", "telegram"];
const WAYS = [...SCOPES, "away"], CHATS = SCOPES.slice(2), PHONES = ["lan", "cloud", "away"]; // the ways into a chat app, and those of a phone
const ITS = { lan: ["lan"], cloud: ["cloud"], away: ["lan", "cloud"] }; // where a session is shared that a phone sees which comes this way
const one = (dev) => dev.from || dev.id; // the same phone, whichever way it comes: what it wrote or answered on one is its own on the other
const none = () => Object.fromEntries(SCOPES.map((k) => [k, false]));
const MSG_ID = /^[A-Za-z0-9_-]{12,40}$/;
const MAX_ASK_BYTES = 200 * 1024; // of a prompt's input; a bigger one can only be decided at the computer
const MAX_WORDS = 20000; // characters in what a person writes, be it a message or an answer in their own words
const MAX_RULE = 2000; // characters of what "allow for this session" would allow; a longer one isn't offered
const MAX_OPEN_ASKS = 20;
const MAX_WAITING = 20; // messages waiting for a session to take them
const PRESENT_MS = 50e3; // a phone counts as there this long after it last spoke up
const KEEP_DONE_MS = 10 * 60e3; // how long an answered prompt stays around for phones that were away
const BRIEF_MS = 60e3; // a daemon that was gone for less than this has probably missed nothing
export const CLOSED_MS = 24 * 3600e3; // how long a session that a phone may still want stays there after it was closed

// Everything that a phone can ask, and everything that it can hear. What isn't on these lists there isn't: a request is refused before anything looks at it, and
// lib/guests.mjs says which of them are for somebody who only watches, so a new one isn't. :sid, :id: see PARTS.
export const ROUTES = [
  "GET /api/state", "POST /api/watch", "POST /api/here",
  "GET /api/devices", "POST /api/devices", "DELETE /api/devices/me", "DELETE /api/devices/:id",
  "POST /api/cloud", "POST /api/own", "GET /api/connections", "POST /api/chats/:chat", "POST /api/computer", "POST /api/guests", "DELETE /api/guests/:id",
  "GET /api/push", "POST /api/push", "DELETE /api/push",
  "POST /api/pending/:ask",
  ...["GET items", "GET output", "GET picture", "POST picture", "POST send", "POST check", "POST unsend", "POST interrupt", "POST off", "POST places", "POST name", "POST guests", "POST suggestion", "POST suggest", "POST unsuggest", "GET menu", "POST order"].map((r) => r.replace(" ", " /api/sessions/:sid/")),
];
export const EVENTS = ["hello", "session", "sync", "notice", "gone", "bye", "cloud", "connections", "computer", "suggestions", "order", "letin", "manages"];
const PARTS = { sid: "[A-Za-z0-9_-]{1,80}", id: "[A-Za-z0-9_-]{1,40}", ask: "[A-Za-z0-9_-]{6,20}", chat: "[a-z]{1,20}" };
const KNOWN = ROUTES.map((name) => [name, new RegExp(`^${name.replace(/:([a-z]+)/g, (_, part) => `(${PARTS[part]})`)}$`)]);
// Which of these a request is, and what stands in it: [name, part], or [] if it is none.
const routeOf = (at) => { for (const [name, re] of KNOWN) { const m = re.exec(at); if (m) return [name, m[1]]; } return []; };

// What was chosen for every question, in words, by question: options by their number, and something typed where that is allowed.
// Null unless each question has a valid answer. choices: [{ picked: [0, 2], other: "…" }], one per question.
function answersTo(questions, choices) {
  if (!Array.isArray(questions) || !questions.length || !Array.isArray(choices) || choices.length !== questions.length) return null;
  const answers = {};
  for (const [i, q] of questions.entries()) {
    const options = Array.isArray(q?.options) ? q.options : [];
    const { picked = [], other = "" } = choices[i] || {};
    if (!Array.isArray(picked) || typeof other !== "string" || (other.trim() && q?.other === false)) return null;
    if (picked.some((n) => !Number.isInteger(n) || !options[n]) || new Set(picked).size !== picked.length || (!q.multiSelect && picked.length + (other.trim() ? 1 : 0) > 1)) return null;
    const words = [...[...picked].sort((a, b) => a - b).map((n) => String(options[n].label)), other.trim()].filter(Boolean);
    if (!words.length) return null;
    answers[q.question] = words.join(", ");
  }
  return answers;
}

export class Core {
  constructor({ config, version = "", computer = "", log = () => {}, devices = {}, push = null, names = new Names(), letIn = "" }) {
    this.config = config;
    this.version = version;
    this.host = computer; // what this computer calls itself
    this.names = names; // … and what a person calls it, and its sessions
    this.log = log;
    this.devices = devices; // scope -> store of paired phones
    this.push = push;
    this.sessions = new Map();
    this.conns = new Map(); // open event streams, by id
    this.budgets = new Map(); // device id -> request budget
    this.large = { day: 0, sent: 0 }; // what of LARGE has gone today
    this.stale = new Set(); // sessions whose file says that more is shared than is: it couldn't be written, or deleted
    this.vanished = new Set(); // sessions that were shared when slash-rc ended, and whose tool had gone when it was back
    this.onScopes = []; // to call when what is shared, and where, may have changed
    this.cloud = null; // lib/cloud/cloud.mjs, if a relay is set up here
    this.chats = null; // lib/chat/index.mjs: `open` has the chat apps that are set up here
    this.news = { at: -Infinity, timer: null, also: new Set() }; // of what is connected: when the phones that show it last heard that it had changed
    this.guests = new Guests(this); // somebody else's phones, which see single sessions and are none of the phones here
    this.letIn = letIn; // the file with those who were let in during the last day, so that a phone that was away hears it also after a restart
    this.letIns = (letIn ? [readJSON(letIn, [])].flat() : []).filter((x) => typeof x?.id === "string" && typeof x.name === "string" && ["phone", "own", "guest"].includes(x.kind) && x.at <= Date.now());
    this.orders = new Orders(this); // to switch the model, or run a command
    this.numbers = new Numbers({ own: (id) => this.makeOwn(id), ended: (id) => this.relist(id) }); // of the phones that wait for somebody to type theirs here
    this.pictures = new Pictures({ log, held: () => [...this.sessions.values()].flatMap((s) => [...s.msgs.values()].filter((m) => m.state === "queued").flatMap((m) => (m.pictures || []).map((p) => `${s.sid}/${p.id}`))) });
    this.shown = new Shown({ log, changed: (sid, id) => { const s = this.sessions.get(sid), rec = s?.log.get(id); if (rec) s.log.put(this.dressed(s, rec)); } });
  }

  // ---------------------------------------------------------------- sessions

  // by: the phone that asks for it. Without one, somebody has typed it at the computer.
  turnOn(info, scope = "lan", by = "") {
    const sid = safeId(info.sid);
    const was = this.sessions.get(sid);
    if (was?.over) {
      this.turnOff(sid, { why: "it isn't shared this way any more", again: scope });
      info = { ...was.driver.keep(), ...info }; // so that what a phone has sent before is still known as that
    }
    let s = this.sessions.get(sid);
    if (!s) {
      s = {
        sid,
        cwd: info.cwd || "",
        title: info.title || "",
        pid: Number.isInteger(info.pid) ? info.pid : null, // the tool's process, and when it started
        born: info.born || "",
        inbox: info.inbox !== false, // whether this session can take a message from outside at all
        deaf: info.deaf || "", // what to say about it if it could once
        scopes: none(),
        homeOnly: false, // somebody has turned Cloud off for this one: it stays out of there, wherever else it is shared
        opened: {}, // chat app -> the phone that opened this one there (`one`), if nobody has typed the command for it since
        startedAt: info.startedAt || new Date().toISOString(),
        state: "idle",
        began: 0, // when the turn that is running began, or 0 if nothing says so
        lastActivity: Date.now(),
        asks: new Map(),
        msgs: new Map(),
        taken: new Set(), // message ids already accepted, so a repeated request isn't a second message
        refused: new Set(), // ids a phone was told aren't here: one that turns up late after that isn't taken
        decided: new Map(), // tool call id -> how it was decided, shown with the call
        since: Date.now(), // known to this daemon since
        timer: null,
        said: "",
        turns: 0,
        kept: false, // whether its file holds messages that wait
        over: null, // { at, why, words } once it was closed, if it stays on the phones for a while nevertheless
      };
      s.log = new SessionLog({ onChange: () => this.changed(s) });
      s.driver = drive(this, s, info);
      this.sessions.set(sid, s);
    } else {
      for (const k of ["cwd", "title"]) if (info[k]) s[k] = info[k];
      if (typeof info.inbox === "boolean") s.inbox = info.inbox;
      if (info.inbox) s.deaf = "";
      s.driver.update(info);
    }
    const more = scope === "lan" || scope === "cloud";
    if (scope && !by) delete s.opened[scope];
    else if (scope && !s.scopes[scope]) s.opened[scope] = by;
    if (scope && (!s.scopes[scope] || (more && s.homeOnly))) {
      s.scopes[scope] = true;
      if (more) s.homeOnly = false;
      s.said = ""; // news to that kind of phone
    }
    if (info.pid) this.knowProcess(s, info.pid);
    s.driver.start();
    if (!this.save(s) && !readSession(sid)) { // without it, its hooks would stay quiet
      this.turnOff(sid, { why: "it couldn't be shared" });
      throw new Error(`can't write to ${path.dirname(onFile(sid))}. Is the disk full?`);
    }
    this.changed(s);
    this.shared();
    return s;
  }

  // Sessions that were on when the daemon last stopped come back, if their tool is still running them.
  async restore() {
    for (const info of listOn()) {
      try {
        if (info.pid && !(await sameProcess(info.pid, info.born))) {
          this.vanished.add(info.sid);
          fs.rmSync(onFile(info.sid), { force: true });
          continue;
        }
        const scopes = info.scopes || { lan: true };
        const s = this.turnOn(info, null);
        // Not in a chat app that nobody is let in to: whoever comes next finds nothing of before. The number that it may have waited with is gone as well.
        for (const k of SCOPES) s.scopes[k] = !!scopes[k] && (!CHATS.includes(k) || !!this.devices[k]?.all.length);
        if (!SCOPES.some((k) => s.scopes[k])) {
          this.turnOff(s.sid, { why: "nobody is let in there" });
          continue;
        }
        for (const k of CHATS) if (s.scopes[k] && typeof info.opened?.[k] === "string") s.opened[k] = info.opened[k];
        s.homeOnly = info.homeOnly === true;
        s.watched = Array.isArray(info.watched) ? info.watched : []; // until the guests are back, see below
        const brief = Date.now() - info.savedAt < BRIEF_MS;
        if (info.busy && brief && !s.driver.turn && s.log.last?.kind !== "turn") s.state = "working"; // if its driver can't tell yet
        for (const m of Array.isArray(info.waiting) ? info.waiting : []) this.waitAgain(s, m, brief);
        this.save(s);
      } catch {
        /* a bad file */
      }
    }
    this.forsake(); // whoever it was can have been removed just before the end
    this.guests.restore();
    this.pictures.tidy();
    this.shown.tidy();
    this.shared();
  }

  shared() {
    for (const tell of this.onScopes) tell();
    this.relist();
  }

  // What it takes to go on after the daemon was started again: messages that nobody has taken yet as well. False if it can't be written, on a
  // full disk for example. What has happened stays as it is then; only the next start would know less. Somebody else's words stand there with the line that says
  // so, as the tool gets them: slash-rc 0.5.0 would take them for the person's own otherwise.
  save(s) {
    if (s.over) return this.saveOff(s.sid);
    const waiting = [...s.msgs.values()].filter((m) => m.state === "queued").map((m) => ({ id: m.id, text: m.author ? this.words(m) : m.text, ...taken(m.pictures), by: m.by, name: m.name, via: m.via, ts: m.ts })), watched = s.watched || this.guests.tags(s.sid);
    try {
      writeJSON(onFile(s.sid), { sid: s.sid, harness: s.driver.names.id, cwd: s.cwd, title: s.title, pid: s.pid, born: s.born, inbox: s.inbox, ...(s.deaf ? { deaf: s.deaf } : {}), startedAt: s.startedAt, scopes: s.scopes, ...(Object.keys(s.opened).length ? { opened: s.opened } : {}), ...(s.homeOnly ? { homeOnly: true } : {}), busy: s.state === "working", savedAt: Date.now(), ...(waiting.length ? { waiting } : {}), ...(watched.length ? { watched } : {}), ...s.driver.keep() });
    } catch (e) {
      this.log(`a session's state couldn't be written down (${e.code || "error"})`);
      return false;
    }
    s.kept = waiting.length > 0;
    this.stale.delete(s.sid);
    return true;
  }

  // A session, or one way to it, was turned off. False if that can't be written down: it would be on again after a restart.
  saveOff(sid) {
    const s = this.sessions.get(sid);
    this.stale.add(sid); // until it's done
    if (s && !s.over) return this.save(s);
    try {
      fs.rmSync(onFile(sid), { force: true });
      this.stale.delete(sid);
    } catch {
      try { fs.truncateSync(onFile(sid)); } catch { return false; } // an empty file says the same
    }
    return true;
  }

  // What couldn't be written down when something was turned off, or somebody was let in no more, once more.
  saveLate() {
    for (const sid of [...this.stale]) this.saveOff(sid);
    for (const store of Object.values(this.devices)) store.late?.();
  }

  // Just before the daemon stops.
  saveAll() {
    for (const s of this.sessions.values()) this.save(s);
    this.saveLate();
  }

  // Turns off for one scope whatever is shared there. With Cloud that is for every session what `/slash-rc cloud off` is for one, also for those that aren't shared
  // through it: they stay out of it. If one of them can't be written down, the others are off nevertheless.
  turnAllOff(scope, why) {
    this.orders.cleared.without(scope);
    const all = [...this.sessions.values()].filter((s) => s.scopes[scope] || scope === "cloud").map((s) => this.turnOff(s.sid, { scope, why }));
    if (all.includes("unwritten")) throw new Error("it's off, but that couldn't be written down. Is the disk full? It would be on again after a restart of slash-rc.");
  }

  // Turns a session off for one scope, for several (a list), or altogether. True, false if it wasn't on, or "unwritten": it is off, but would be on again if slash-rc
  // were started anew right now. That is tried again from time to time, and when somebody asks for the same once more. again: it was closed, and somebody
  // is sharing it anew, this way. Whoever sees it there is told.
  turnOff(sid, { scope = null, why = "turned off", again = "" } = {}) {
    const s = this.sessions.get(sid);
    if (!s) return this.saveOff(sid) ? false : "unwritten";
    const was = WAYS.filter((k) => this.open(s, k));
    // What was decided a moment ago gets there before the word that this is over.
    for (const c of this.conns.values()) if (c.mark?.sid === sid) this.sync(c);
    for (const k of SCOPES) if (!scope || [scope].flat().includes(k)) { s.scopes[k] = false; delete s.opened[k]; }
    if (scope === "cloud") s.homeOnly = true;
    // What the conversation hasn't shown. While the session goes on, that is only what came in this way, and what the tool has will still be read there.
    const on = SCOPES.some((k) => s.scopes[k]), lost = [...s.msgs.values()].filter((m) => !on || (was.includes(m.via) && !this.open(s, m.via) && m.state !== "handed" && m.state !== "sent"));
    for (const c of this.conns.values()) {
      if (this.sees(c.dev, s)) continue;
      if (c.mark?.sid === sid) c.mark = null;
      const back = again && this.sees(c.dev, { scopes: { [again]: true } });
      this.sayGone(c, sid, lost, was.includes(c.dev.via) ? { why: back ? "it is shared again: open it from the list" : why } : { late: true });
    }
    for (const m of lost) if (m.state === "queued") this.pictures.free(sid, m); // the tool may yet look for those of one it has taken
    const ended = this.guests.settle(sid); // nobody watches what has just been turned off for the phones
    let written;
    if (on) {
      for (const m of lost) if (m.state === "queued" && s.msgs.has(m.id)) this.failed(s, m); // it doesn't go to the tool now, and stays until its writer has heard of it
      this.changed(s);
      written = this.saveOff(sid);
    } else {
      this.sessions.delete(sid);
      written = this.saveOff(sid);
      for (const a of s.asks.values()) if (!a.done) this.settle(s, a, "off"); else if (a.held && !a.sure) this.confirm(s, a, "off");
      for (const a of s.asks.values()) clearTimeout(a.keep);
      for (const m of s.msgs.values()) clearTimeout(m.timer);
      this.pictures.leave(sid);
      this.shown.leave(sid);
      this.orders.end(sid);
      s.driver.close(why);
      this.log(`session off (${why})${written ? "" : ", but that couldn't be written down"}`);
    }
    this.shared();
    return (written && ended) || "unwritten";
  }

  // A session has ended. There are apps that end one by themselves while somebody still wants it. A driver has words for that (`closed`), and then the session
  // doesn't just vanish from the phones: it stays for a day, to be read, and says what happened and what to do. Nothing gets to it any more, and it is gone
  // as soon as somebody turns it off, or shares it again. In a chat it is over, for what was said there stays anyway.
  ended(s) {
    const { closed: { why, words } = { why: "the session ended" } } = s.driver, goOn = (scope) => `To go on, open it there and type /slash-rc${scope === "lan" ? "" : ` ${scope}`}`;
    if (!words) return this.turnOff(s.sid, { why });
    for (const k of CHATS) if (s.scopes[k]) this.turnOff(s.sid, { scope: k, why: `${why}. ${goOn(k)}` });
    if (this.sessions.get(s.sid) !== s) return true; // it was only there
    if (!this.audience(s).length) return this.turnOff(s.sid, { why });
    s.over = { at: Date.now(), why, words: `${words} ${goOn(s.scopes.lan ? "lan" : "cloud")}.` };
    this.guests.settle(s.sid);
    s.driver.close(why);
    this.saveOff(s.sid); // a restart of slash-rc ends that, too
    for (const a of [...s.asks.values()]) {
      if (!a.done) this.settle(s, a, "ended");
      else if (a.still || (a.held && !a.sure)) this.confirm(s, a, "ended");
    }
    for (const m of [...s.msgs.values()]) {
      clearTimeout(m.timer);
      if (m.state === "queued") this.failed(s, m);
      else if (m.state !== "failed") this.showMsg(s, Object.assign(m, { state: "unknown" }));
    }
    this.idle(s);
    s.log.put({ kind: "note", id: "closed", text: s.over.words, ts: new Date().toISOString() });
    this.changed(s);
    this.shared();
    this.log(`session closed (${why})`);
    return true;
  }

  // Tells a phone that it doesn't see a session any more, and how far its own ones among these messages had got, whichever way it wrote them: those in
  // `left` surely aren't with the tool, those in `maybe` may be. how: { why }, or { late: true } if it has heard already that the session is over. Then
  // this is only about the messages. Each is named once on a connection.
  sayGone(c, sid, msgs, how) {
    const theirs = msgs.filter((m) => m.phone === one(c.dev) && !c.told.has(m)), sure = (m) => m.state === "queued" || m.state === "failed";
    const [left, maybe] = [sure, (m) => !sure(m)].map((is) => theirs.filter(is).map(({ id, text, author, pictures, state, ts }) => ({ id, text, ...(author ? { author } : {}), ...taken(pictures), state, ts })));
    if (!how.late || theirs.length) c.send("gone", { sid, ...how, left, maybe });
    for (const m of theirs) c.told.add(m);
    if (c.hears) this.heard(c); // a chat keeps what it is told
  }

  // Somebody speaks up on their connection, so what was said on it before has got there, and nobody needs the messages any more that they were told
  // of. Until then those stay: a phone that has just fallen asleep hears nothing, and is told again when it is back.
  heard(c) {
    if (c.told.size) for (const s of this.sessions.values()) for (const m of [...s.msgs.values()]) if (c.told.has(m)) this.forgetMsg(s, m);
    c.told.clear();
  }

  // Messages whose way has been turned off, and that the tool didn't take, or nobody knows. Whoever wrote one can't see that here any more, so they
  // are told, if it turned out only now, or they weren't there before. On another way on which they still see the session, it is there.
  tellLate(s, conns = this.conns.values()) {
    const over = [...s.msgs.values()].filter((m) => !this.open(s, m.via) && (m.state === "failed" || m.state === "unknown"));
    if (over.length) for (const c of conns) if (!this.sees(c.dev, s)) this.sayGone(c, s.sid, over, { late: true });
  }

  // One that goes on, by its id.
  get(sid) {
    const s = this.sessions.get(sid);
    return s && !s.over ? s : null;
  }

  get live() {
    return [...this.sessions.values()].filter((s) => !s.over);
  }

  // Those that were closed. They count as shared for as long as a phone can read them.
  get closed() {
    return [...this.sessions.values()].filter((s) => s.over);
  }

  // state: "working", "waiting" (for an answer a phone can give), "computer" (for one that only counts there) or "idle".
  // turn: for how many milliseconds the turn has been running that isn't over, as of now, so that no two clocks have to agree.
  summary(s) {
    const asks = [...s.asks.values()], open = asks.filter((a) => !a.done), busy = s.state === "working", helpers = busy ? Number(s.driver.helping?.() || 0) : 0;
    const still = asks.filter((a) => a.still), mayAsk = !open.length && still.length > 0 && still.every((a) => a.mayAsk);
    const guests = this.guests.who(s.sid), name = this.names.of(s.sid), called = s.driver.title || s.title || path.basename(s.cwd || "") || s.driver.names.app;
    return {
      sid: s.sid,
      epoch: s.log.epoch,
      harness: s.driver.names,
      title: name || called,
      ...(name ? { name, called } : {}), // called: what it is without that
      cwd: tilde(s.cwd),
      state: open.length ? "waiting" : mayAsk ? "working" : still.length ? "computer" : s.state,
      ...(mayAsk ? { mayAsk } : {}), // or it asks at the computer: the tool doesn't tell
      waits: open.length ? { ask: open[0].ask, ...gist(open[0], s.driver.names), since: open[0].created, count: open.length } : null, // for the longest
      online: !s.over && s.driver.online(),
      inbox: s.inbox,
      ...(s.deaf ? { deaf: s.deaf } : {}),
      ...(s.over ? { over: s.over.words } : {}),
      turn: busy && s.began ? Math.max(0, Date.now() - s.began) : null,
      ...(helpers ? { helpers } : {}),
      ...(this.takesPictures(s) ? {} : { pictures: false }),
      ...(guests.length ? { guests } : {}), // who may watch
      orders: this.orders.of(s), // whether a phone can switch the model and run commands: "ok", or why not
      queued: [...s.msgs.values()].filter((m) => m.state === "queued").length,
      since: s.startedAt,
      lastActivity: s.lastActivity,
    };
  }

  // The process a session runs in, by which sweep() can tell that it has gone.
  async knowProcess(s, pid) {
    if (!Number.isInteger(pid) || pid < 2 || (s.pid === pid && s.born)) return;
    Object.assign(s, { pid, born: "" });
    s.born = (await startOf(pid)) || "";
    if (this.sessions.get(s.sid) === s) this.save(s);
  }

  // Sessions whose tool has gone without saying goodbye (a crash, a kill -9, a reboot).
  async sweep() {
    const now = Date.now();
    this.pictures.sweep(now);
    this.shown.sweep(now);
    this.guests.sweep(now);
    this.saveLate();
    for (const s of [...this.sessions.values()]) {
      if (s.over) {
        if (now - s.over.at > CLOSED_MS) this.turnOff(s.sid, { why: "it was closed a day ago" });
        continue;
      }
      const quiet = now - Math.max(s.driver.heardAt, s.since);
      const gone = s.pid ? quiet > 45e3 && !(await sameProcess(s.pid, s.born)) : quiet > 24 * 3600e3 && now - s.lastActivity > 24 * 3600e3;
      if (gone) { this.ended(s); continue; }
      this.changed(s); // it may have gone quiet
      if (s.kept) s.driver.deliver(); // what couldn't go because nothing could be written down
    }
  }

  // ---------------------------------------------------------------- what a driver reports

  // A record of the conversation is new, or changed. See docs/harness.md for the kinds. What it shows is in `from` (lib/shown.mjs).
  put(s, { msg, written, ...rec }) {
    s.lastActivity = Date.now();
    this.guests.taken(s, rec, this.waited(s, rec, msg), written);
    s.log.put(this.dressed(s, rec, true), { live: s.lastActivity });
    this.arrived(s, rec, msg);
  }

  // The whole conversation as the tool has it now: after a daemon restart, or when it was cut or rewritten.
  rewrite(s, list) {
    for (const { msg, written, ...rec } of list) this.guests.taken(s, rec, this.waited(s, rec, msg), written);
    s.log.reconcile(list.map(({ msg, written, ...rec }) => this.dressed(s, rec)));
    for (const rec of list) this.arrived(s, rec, rec.msg);
  }

  // at: when it did, or 0 if nothing says so.
  began(s, at = Date.now()) {
    this.answered(s);
    s.turns++;
    s.began = at;
    s.state = "working";
    this.changed(s);
  }

  // A turn has ended by itself: "done" or "failed". Whoever isn't at the computer may want to know.
  finished(s, what) {
    this.idle(s);
    const turn = s.turns;
    this.attention(s, what, () => s.turns === turn && s.state === "idle");
  }

  idle(s) {
    this.answered(s);
    if (s.state === "idle") return;
    s.state = "idle";
    this.changed(s);
  }

  // Prompts that only the computer could still answer: the session has moved on, so they were.
  answered(s) {
    for (const a of s.asks.values()) if (a.still && !a.agent) this.confirm(s, a, "computer");
  }

  // The turn is over, so its prompts are too: they fell with it if somebody stopped it. A subagent's may outlive it.
  closeAsks(s, how = "computer") {
    for (const a of [...s.asks.values()]) if (!a.done && !a.agent) this.settle(s, a, how);
  }

  // ---------------------------------------------------------------- names

  // What this computer is called, for the phones that are paired with it and nobody else.
  get computer() {
    return this.names.computer || this.host;
  }

  // Both throw if that is no name, or can't be written down, and give what it is called now. "" gives the name from before back.
  nameComputer(text) {
    this.names.callComputer(text);
    this.log("this computer has another name");
    this.cloud?.called?.(this.computer);
    for (const c of this.conns.values()) if (PHONES.includes(c.dev.via)) c.send("computer", { computer: this.computer });
    this.relist();
    return this.computer;
  }
  nameSession(s, text) {
    this.names.callSession(s.sid, text);
    this.log("a session has another name");
    this.changed(s);
    this.relist();
    return this.summary(s).title;
  }

  // The same from a phone. sid: of the session, or none for the computer.
  rename(dev, sid, { name }, own) {
    const refused = this.outOfTurn(dev, own), s = sid && this.sessions.get(sid);
    if (refused) return refused;
    if (sid && !(s && this.knows(dev, s))) return closed();
    try {
      return reply(200, { ok: true, ...(sid ? { title: this.nameSession(s, name) } : { computer: this.nameComputer(name) }) });
    } catch (e) {
      if (!e.code || !e.status) throw e;
      return no(e.status, e.code, e.message);
    }
  }

  // ---------------------------------------------------------------- phones: streams and presence

  // Whether a session can be seen by those who come this way. Which sessions a phone gets from away that a tap at home let in is decided here and
  // nowhere else: what is shared at home, unless somebody has turned Cloud off for that one, and what is shared through Cloud.
  open(s, via) {
    return !!s.scopes[via] || (via === "away" && (s.scopes.cloud || (s.scopes.lan && !s.homeOnly)));
  }

  sees(dev, s) {
    return !!s && this.open(s, dev.via);
  }

  // conn: { id, dev, send(event, data), close(), busy() }. busy() is true while the phone can't keep up; the transport
  // calls sync(conn) when it can again, and changes made meanwhile arrive as one. phone: false for a chat app's thread, which
  // says nothing about anybody being there. instead: the phone's last stream, which it has given up: what was sent on that and
  // comes in from now on is late.
  attach(conn, { watch = null, visible = true, phone = true, instead = "" } = {}) {
    if (conn.dev.via === "guest") return this.guests.attach(conn, { watch, visible });
    const old = this.conns.get(instead);
    if (old?.dev.id === conn.dev.id) {
      this.detach(old);
      old.close();
    }
    Object.assign(conn, { seen: phone ? Date.now() : 0, visible: visible !== false, mark: null, asked: 0, owed: false, told: new Set(), lists: false });
    this.conns.set(conn.id, conn);
    const all = this.visible(conn.dev), cloud = this.cloudFor(conn.dev);
    conn.manages = phone && this.manages(conn.dev);
    conn.cloud = JSON.stringify(cloud);
    conn.send("hello", { version: this.version, api: 1, computer: this.computer, pictures: PICTURES, stream: conn.id, device: this.devices[conn.dev.via]?.public(conn.dev) || conn.dev, sessions: all.map((s) => this.summary(s)), cloud, ...(conn.manages ? this.forManager(conn.dev) : {}) });
    // This phone may have just heard of something that changed() hasn't told the others yet. If that is undone before it does, it
    // still has to say so.
    for (const s of all) if (s.timer) s.said = "";
    if (phone) for (const s of this.sessions.values()) this.tellLate(s, [conn]);
    if (watch?.sid) this.watch(conn, watch);
  }

  // What only a phone that manages gets with its `hello`. By `suggestions`, also an empty list, an app knows that there can be guests here.
  forManager(dev) {
    return { ...(this.devices.guest ? { suggestions: this.guests.forPhone(dev) } : {}), orders: this.orders.forPhone(dev), letin: this.lately(dev) };
  }

  // Whoever is connected and may manage from now on, or may not any more, hears that at once, with what `hello` would have had.
  tellManages() {
    for (const c of this.conns.values()) {
      const may = c.manages !== undefined && this.manages(c.dev);
      if (c.manages === undefined || c.manages === may || (!may && !this.pairedNow(c.dev))) continue;
      c.manages = may;
      c.send("manages", { on: may, ...(may ? this.forManager(c.dev) : {}) });
    }
  }

  detach(conn) {
    this.guests.detach(conn);
    this.conns.delete(conn.id);
  }

  // Which session a stream follows, and from where. Only this one's conversation is sent. `n` counts up: requests can overtake
  // each other on the way, and only the latest says what is on screen.
  watch(conn, { sid, epoch, c, n = 0 } = {}) {
    if (n && n < conn.asked) return true;
    conn.asked = n || conn.asked;
    const s = typeof sid === "string" ? this.sessions.get(sid) : null;
    if (!this.sees(conn.dev, s)) {
      conn.mark = null;
      if (sid) conn.send("gone", { sid: String(sid).slice(0, 80), why: "not shared any more" });
      return false;
    }
    conn.mark = { sid, epoch, c };
    this.sync(conn, true);
    return true;
  }

  // always: the phone has asked, so it gets an answer even if there is nothing new.
  sync(conn, always = false) {
    if (conn.dev.via === "guest") return this.guests.sync(conn, always);
    const s = conn.mark && this.sessions.get(conn.mark.sid);
    if (!this.sees(conn.dev, s)) return;
    conn.owed ||= always;
    if (conn.busy?.()) return;
    if (!conn.owed && conn.mark.epoch === s.log.epoch && conn.mark.c === s.log.c) return;
    conn.owed = false;
    for (const m of s.log.since(conn.mark.epoch, conn.mark.c)) conn.send("sync", { sid: s.sid, ...m });
    conn.mark = { sid: s.sid, epoch: s.log.epoch, c: s.log.c };
  }

  // Gathers changes made close together into one message.
  changed(s) {
    s.timer ??= setTimeout(() => {
      s.timer = null;
      if (this.sessions.get(s.sid) !== s) return; // turned off meanwhile
      const sum = this.summary(s);
      const said = JSON.stringify({ ...sum, turn: sum.turn === null ? 0 : s.began, lastActivity: Math.floor(sum.lastActivity / 60e3) });
      if (said !== s.said) {
        s.said = said;
        this.emit(s, "session", sum);
      }
      for (const c of this.conns.values()) if (c.mark?.sid === s.sid) this.sync(c);
      this.guests.changed(s);
      this.tellLate(s);
    }, 20);
  }

  emit(s, event, data) {
    for (const c of this.conns.values()) if (this.sees(c.dev, s)) c.send(event, data);
  }

  // Tells something to those that see this session and may manage: the person's own.
  tellManagers(s, event, data) {
    for (const c of this.conns.values()) if (PHONES.includes(c.dev.via) && this.sees(c.dev, s) && this.manages(c.dev)) c.send(event, data);
  }

  // Somebody who watches has suggested something, and is waiting. A notification goes to those same phones, if none of them is looking in a few seconds.
  wanted(s, still) {
    setTimeout(() => {
      if (!this.push || this.sessions.get(s.sid) !== s || !still()) return;
      const all = PHONES.filter((via) => this.open(s, via)).flatMap((via) => (this.devices[via]?.all || []).map((d) => ({ ...d, via }))).filter((d) => this.manages(d)), looking = this.there(s), here = all.filter((d) => looking.has(one(d)));
      if (all.length && !here.length) this.push.notify({ phones: all, what: "suggested", project: path.basename(s.cwd || "") || s.driver.names.app, harness: s.driver.names });
    }, this.config.notify.delaySec * 1000).unref?.();
  }

  visible(dev) {
    return [...this.sessions.values()].filter((s) => this.sees(dev, s));
  }

  // The phones whose app has spoken up lately, by whichever way they come. An open socket alone proves nothing. s: only those where somebody is
  // looking, and could see this session.
  there(s = null) {
    const since = Date.now() - PRESENT_MS;
    return new Set([...this.conns.values()].filter((c) => c.seen > since && (!s || (c.visible && this.sees(c.dev, s)))).map((c) => one(c.dev)));
  }

  present(dev) {
    return this.there().has(one(dev));
  }

  phonesNow() {
    return this.there().size;
  }

  // Everybody who may see it. A phone that comes both ways is in it with both.
  audience(s) {
    return WAYS.filter((k) => this.open(s, k)).flatMap((k) => this.devices[k]?.all || []);
  }

  // Whether somebody away from the computer would hear of something now: in an app that is open, by a notification, or in a chat.
  reachable(s) {
    const near = new Set([...this.conns.values()].filter((c) => (c.hears ? c.hears() : c.seen > Date.now() - PRESENT_MS)).map((c) => c.dev.id));
    return !!this.config.notify.ntfy || this.audience(s).some((d) => near.has(d.id) || this.push?.reaches(d.id));
  }

  // Something wants a person. Open apps get a note at once. A push, for phones that asked for them and aren't looking, waits a
  // few seconds and goes only if it is `still` true: whoever sits at the computer has usually answered by then.
  attention(s, what, still = () => true) {
    this.emit(s, "notice", { sid: s.sid, what });
    if (!this.push) return;
    const told = new Set();
    const tell = (again) => {
      if (this.sessions.get(s.sid) !== s || !still()) return;
      const all = this.audience(s), looking = this.there(s), here = all.filter((d) => looking.has(one(d)));
      const phones = all.filter((d) => !here.includes(d) && !told.has(d.id));
      for (const d of phones) told.add(d.id);
      if (!again || phones.length) this.push.notify({ phones, here, what, project: path.basename(s.cwd || "") || s.title || s.driver.names.app, harness: s.driver.names });
      // A phone that lost its network a moment ago still counts as looking. If it is, nobody hears of this twice.
      if (!again && here.length) setTimeout(tell, PRESENT_MS, true).unref?.();
    };
    setTimeout(tell, this.config.notify.delaySec * 1000, false).unref?.();
  }

  // Cuts a phone off: its streams, what it had queued, its notifications. The transport's store has already forgotten it.
  drop(id, why = "revoked") {
    for (const c of [...this.conns.values()]) {
      if (c.dev.id !== id) continue;
      c.send("bye", { why });
      this.conns.delete(c.id);
      c.close();
    }
    for (const s of this.sessions.values()) {
      for (const m of [...s.msgs.values()]) {
        if (m.by !== id || m.state !== "queued") continue;
        this.forgetMsg(s, m);
        this.pictures.free(s.sid, m);
      }
    }
    this.pictures.forget(id);
    this.budgets.delete(id);
    this.push?.forget(id);
  }

  // Lets a phone in no more. false if nobody knows it, or "unwritten": see takeOff in lib/auth.mjs. It is cut off all the same. One that comes through
  // Cloud as well, by a tap at home, loses both ways. With the last person in a chat app every session there ends: whoever is let in next doesn't find it.
  revoke(id, why = "revoked") {
    const away = this.devices.away?.all || [], { from } = away.find((d) => d.id === id) || {};
    if (from) return this.revoke(from, why);
    if (this.guests.get(id)) return this.guests.remove(id, why);
    this.cloud?.forget(id);
    this.numbers.end(id);
    for (const k of WAYS) {
      let gone = this.devices[k]?.revoke(id);
      if (!gone) continue;
      for (const d of away) if (d.from === id) { this.devices.away.revoke(d.id); this.drop(d.id, why); }
      this.drop(id, why);
      this.tellCloud();
      this.relist();
      this.log(`device removed (${why})${gone === "unwritten" ? ", but that couldn't be written down" : ""}`);
      this.forsake();
      if (CHATS.includes(k) && !this.devices[k].all.length) try { this.turnAllOff(k, "nobody is let in there any more"); } catch { gone = "unwritten"; }
      return gone;
    }
    return false;
  }

  // What a phone has opened in a chat app goes with it: with a phone that isn't paired here any more, in no way. If it was somebody else who had that phone in
  // their hand, they had let the people there read along. What somebody has typed the command for stays. The lists say so each time, so it doesn't matter what has
  // changed them.
  forsake() {
    const all = [...this.sessions.values()].filter((s) => Object.keys(s.opened).length), phones = all.length && new Set(this.phones.map((p) => p.id));
    for (const s of all) for (const [scope, id] of Object.entries(s.opened)) if (!phones.has(id)) this.turnOff(s.sid, { scope, why: "the phone that had opened it here was removed" });
  }

  // Which phone has opened a session in which chat app, by name, for whoever asks at the computer: [{ place, name }].
  openers(s) {
    return Object.entries(s.opened).map(([place, id]) => ({ place, name: this.phones.find((p) => p.id === id)?.name || "a phone" }));
  }

  // Removes somebody, by `change()`. Returns what that gives, and what isn't open in a chat app any more because of it: [{ sid, title, place }], for whoever has
  // asked for it.
  closing(change) {
    const open = [...this.sessions.values()].flatMap((s) => CHATS.filter((k) => s.scopes[k]).map((place) => ({ s, title: this.summary(s).title, place }))), done = change();
    return [done, open.filter(({ s, place }) => !s.scopes[place]).map(({ s, title, place }) => ({ sid: s.sid, title, place }))];
  }

  // ---------------------------------------------------------------- "Use it away from home"

  // Cloud, for slash-rc's iPhone app: `on` if any phone comes from away by such a tap, `mine` if this one does, and how the connection to the relay is, in
  // words for somebody on a phone. null if no relay is set up here. undefined for everybody else, who has no such button: a browser's page comes over the
  // home network in the clear, and whoever changed it there once would be let in from anywhere.
  cloudFor(dev) {
    if (dev.via !== "away" && !(dev.via === "lan" && this.devices.lan.isApp?.(dev.id))) return undefined;
    if (!this.cloud) return null;
    const { all } = this.devices.away;
    return { on: all.length > 0, mine: all.some((d) => d.from === one(dev)), ...this.cloud.forPhone() };
  }

  // Tells them when that has changed.
  tellCloud() {
    for (const c of this.conns.values()) {
      const cloud = this.cloudFor(c.dev), said = JSON.stringify(cloud);
      if (said === c.cloud) continue;
      c.cloud = said;
      c.send("cloud", cloud);
    }
  }

  // Turning it on counts only from the app, on its open connection, at home: this computer itself isn't "at home", since Claude can send requests from
  // here as well. It gives the phone a code for that alone, unless it is in already. Turning it off counts from wherever that phone is. That the phone is one's
  // own, the tap doesn't say, whatever comes with it: that takes a number (`askNumber`).
  async useAway(dev, body, own) {
    const cloud = this.cloudFor(dev);
    if (cloud === undefined) return no(403, "app", "Only slash-rc's iPhone app can do that. In a browser it takes a code: type /slash-rc cloud on your computer.");
    if (body.on === false) {
      this.cloud?.forget(one(dev)); // and if it is just being let in
      const mine = this.devices.away?.all.filter((d) => d.from === one(dev)) || [], gone = mine.map((d) => this.devices.away.revoke(d.id));
      setImmediate(() => { for (const d of mine) this.cut(d); }); // after this answer is on its way
      return reply(200, { on: false, ...(gone.includes("unwritten") ? { unwritten: true } : {}) });
    }
    if (body.on !== true) return no(400, "on", "Turn it on or off.");
    if (dev.via !== "lan" || dev.at?.() !== "home") return no(403, "network", "Turn this on at home: this phone has to be on the same network as your computer, and not on a VPN.");
    if (!cloud) return no(409, "setup", "slash-rc Cloud isn't set up on your computer.");
    if (!own) return no(409, "late", "That came too late, so nothing was changed. Try again.");
    try {
      return reply(200, await this.cloud.letIn({ id: dev.id, name: dev.name }, body));
    } catch (e) {
      if (!e.code || !e.status) throw e;
      return no(e.status, e.code, e.message);
    }
  }

  // One that was let in by such a tap comes from away no more. It stays paired at home, and what it wrote from away is now as if it had come from there:
  // what waits goes on waiting, unless the session isn't shared at home.
  cut({ id, from }, why = "off") {
    const gone = this.devices.away.revoke(id);
    for (const s of this.sessions.values()) {
      const theirs = [...s.msgs.values()].filter((m) => m.by === id);
      for (const m of theirs) {
        Object.assign(m, { by: from, via: "lan" });
        if (m.state === "queued" && !this.open(s, "lan")) this.failed(s, m);
        else this.showMsg(s, m);
      }
      if (!theirs.length) continue;
      this.save(s);
      this.changed(s);
    }
    this.drop(id, why);
    this.numbers.end(from);
    this.tellCloud();
    this.relist();
    this.log(`a phone comes in at home only now (${why})`);
    return gone;
  }

  // ---------------------------------------------------------------- everything that is connected

  // Every phone that is paired here, as one, whichever ways it has, by the id that it has at home if it has one there. far: its pairing through Cloud, or null.
  // own: whether it is the person's own, as somebody has said here by typing its number. With one that is paired at home that is kept there, so it doesn't change
  // when the other way of that phone is turned off and on. by: the phone that let it in, if one did.
  get phones() {
    const { lan, cloud, away } = this.devices, far = away?.all || [];
    return [
      ...(lan?.all || []).map((d) => { const f = far.find((x) => x.from === d.id); return { ...d, far: f || null, ways: f ? ["home", "cloud"] : ["home"], own: lan.isOwn(d.id) }; }),
      ...(cloud?.all || []).map((d) => ({ ...d, far: d, ways: ["cloud"], own: cloud.isOwn(d.id), by: cloud.letInBy?.(d.id) || "" })),
    ];
  }

  // The phones that this one has let in, and those that they have, as far as they are still here: [{ id, name }]. Whoever found a phone may have let in one of
  // their own with it, so this is said when it is removed. One in between that has gone leaves no gap (revoke in lib/cloud/store.mjs).
  letInBy(id) {
    const all = this.phones, found = all.filter((p) => p.id === id || p.far?.id === id);
    for (const { id: by } of found) found.push(...all.filter((p) => p.by === by && !found.includes(p)));
    return found.slice(1).map((p) => ({ id: p.id, name: p.name }));
  }

  // Whether this phone reaches the computer from anywhere: it came in through Cloud, or it is slash-rc's iPhone app, at home, that has "Use it away from home" on. A
  // page that this computer serves at home doesn't: it comes over the network in the clear. Nor does anybody in a chat.
  reaches(dev) {
    return this.pairedNow(dev) && (dev.via !== "lan" || !!this.cloudFor(dev)?.mine);
  }

  // Whether it may see everything that is connected here, and end it: if it is one of the person's own as well. The stores say so each time, so one that was removed
  // a moment ago may nothing more, whatever of it is still on its way.
  manages(dev) {
    return this.reaches(dev) && this.phones.some((p) => p.id === one(dev) && p.own);
  }

  // "Manage studio from this phone", for one that is in already, let in by an older version or by a tap, and may not do that yet. It gets a number, for itself
  // alone, and shows it. Whoever types that here says that the phone is their own (`makeOwn`). Asking changes nothing.
  askNumber(dev, own) {
    if (!this.reaches(dev)) return no(403, "manage", "Only a phone that comes through slash-rc Cloud can do that. Type /slash-rc cloud on your computer.");
    const refused = this.outOfTurn(dev, own, true);
    if (refused) return refused;
    if (this.manages(dev)) return reply(200, { own: true });
    const others = [this.cloud, ...Object.values(this.chats?.open || {})];
    this.log("a phone waits for its number");
    return reply(200, this.numbers.give(one(dev), (number) => others.some((x) => x?.has(number))));
  }

  // A phone that manages lets one more in, whose number its person has typed there (web/door.js). It gets a code for that one alone, and it is written down which
  // phone it was. The new one is the person's own as well, and may do the same: so whoever has a phone that manages in their hand can let in one of theirs. The
  // other phones show that, and `letInBy` says it when the first one is removed.
  async letAnotherIn(dev, { name }, own) {
    const refused = this.outOfTurn(dev, own);
    if (refused) return refused;
    if (typeof name !== "string" || !name.trim()) return no(400, "name", "Something is wrong with that request, so nothing was changed.");
    try {
      return reply(200, await this.cloud.another({ name, by: one(dev), still: () => this.manages(dev) }));
    } catch (e) {
      if (!e.code || !e.status) throw e;
      return no(e.status, e.code, e.message);
    }
  }

  // The same for somebody else's phone, as a guest (lib/guests.mjs). It is a request of its own and not a word in the one above: slash-rc 0.5.0 wouldn't hear that
  // word, and give the phone a code that makes it one of the person's own.
  async letGuestIn(dev, { person, user }, own) {
    const refused = this.outOfTurn(dev, own);
    if (refused) return refused;
    if (typeof person !== "string" || typeof user !== "string") return no(400, "guest", "Something is wrong with that request, so nothing was changed.");
    if (!this.cloud?.guestCode) return no(409, "setup", "slash-rc Cloud isn't set up on your computer.");
    try {
      return reply(200, await this.cloud.guestCode({ person, user, by: one(dev), still: () => this.manages(dev) }));
    } catch (e) {
      if (!e.code || !e.status) throw e;
      return no(e.status, e.code, e.message);
    }
  }

  // Its number was typed here. No request of a phone comes to this, so none makes itself its owner's. Throws if it can't be written down, and nothing has changed
  // then.
  makeOwn(id) {
    const phone = this.phones.find((p) => p.id === id && p.far);
    if (!phone) return null;
    this.devices[phone.far.id === id ? "cloud" : "lan"].setOwn(id);
    this.log("a phone is the person's own now");
    this.entered("own", phone);
    this.relist();
    return phone;
  }

  // Somebody was let in just now, or may do more. The phones that manage hear who it was, whoever did it and wherever: a line that was typed at the computer can
  // have been changed on its way by a plugin there. One that isn't connected hears it when it is, for a day. kind: "phone", "own" (it manages from now on), "guest".
  entered(kind, { id, name, user }) {
    const x = { kind, name: kind === "guest" ? user : name, at: Date.now() };
    this.letIns = [...this.lately(), { ...x, id }].slice(-20);
    if (this.letIn) try { writeJSON(this.letIn, this.letIns); } catch (e) { this.log(`who was let in couldn't be written down (${e.code || "error"})`); }
    for (const conn of this.conns.values()) if (this.manages(conn.dev) && one(conn.dev) !== id && conn.dev.id !== id) conn.send("letin", x);
  }
  lately(dev = null) {
    const all = this.letIns.filter((x) => Date.now() - x.at < 24 * 3600e3);
    return dev ? all.filter((x) => x.id !== dev.id && x.id !== one(dev)).map(({ id, ...x }) => x) : all;
  }

  pairedNow(dev) {
    return PHONES.includes(dev.via) && !!this.devices[dev.via]?.all.some((d) => d.id === dev.id);
  }

  // Where a session is open. In a chat app it is only as long as somebody is let in there: one that still waits for the first of them is nowhere yet, as far as
  // the phones are concerned.
  places(s) {
    return SCOPES.filter((k) => s.scopes[k] && (!CHATS.includes(k) || this.devices[k].all.length));
  }

  // Whether this phone may know what a session is called. What is shared at home and nowhere else stays there: a phone that isn't at home learns of it only that
  // there is one. The same goes for one that somebody has taken out of Cloud. Otherwise it is out of the house already if it is open in a chat app, and what this
  // phone would see on its other way is no secret to it.
  knows(dev, s) {
    if (this.sees(dev, s) || !this.manages(dev)) return this.sees(dev, s);
    const chat = this.places(s).some((k) => CHATS.includes(k));
    return dev.via === "lan" ? chat || this.open(s, "away") : chat && !s.homeOnly;
  }

  // What is connected to this computer, as far as this phone may know: see docs/sync.md. One that may not manage gets what it has always seen, the phones that come
  // in as it does and its sessions, and hears nothing of any other way.
  connections(dev) {
    if (!this.pairedNow(dev)) return no(403, "unpaired", "This phone isn't paired with your computer any more.");
    const all = this.manages(dev), since = Date.now() - PRESENT_MS, its = ITS[dev.via].map((k) => (k === "lan" ? "home" : k));
    const here = new Set([...this.conns.values()].filter((c) => c.seen > since && (all || c.dev.via === dev.via)).map((c) => one(c.dev)));
    const phones = all ? this.phones : this.devices[dev.via].all.map((d) => ({ ...d, id: one(d), ways: its })), named = new Map(phones.map((p) => [p.id, p.name])), known = [...this.sessions.values()].filter((s) => this.knows(dev, s));
    return reply(200, {
      all, computer: this.computer, version: this.version, ...(this.numbers.waits(one(dev)) ? { waits: true } : {}),
      phones: phones.map(({ id, name, created, lastSeen, far, ways, own, by }) => ({
        id, name, created, lastSeen: [lastSeen, far?.lastSeen].filter(Boolean).sort().at(-1) || null, here: here.has(id), me: id === one(dev), ways, ...(all ? { own } : {}),
        ...(all && by ? { by: named.has(by) ? { id: by, name: named.get(by) } : { gone: true } } : {}),
      })),
      ...(all ? { chats: this.chats?.forPhone() || [], guests: this.guests.list((s) => this.knows(dev, s)) } : {}),
      sessions: known.map((s) => {
        const { sid, title, cwd } = this.summary(s), sees = this.sees(dev, s);
        const places = this.places(s).map((k) => (k === "lan" ? "home" : k)).filter((k) => all || its.includes(k));
        return { sid, title, ...(sees ? { cwd } : {}), sees, places, ...(all && Object.keys(s.opened).length ? { opened: { ...s.opened } } : {}), ...(s.over ? { over: true } : {}) };
      }),
      ...(all ? { others: [...this.sessions.values()].filter((s) => !known.includes(s) && this.places(s).length).length } : {}),
    });
  }

  // Something in there has changed. Whoever has asked for it on their connection, and may manage, hears that, and no more: they ask again if they are showing
  // it. Once a second at most, and then once for all that came meanwhile. also: a phone that hears it this once even if it may not manage: its number has ended.
  relist(also = "") {
    this.tellManages();
    const { news } = this;
    if (also) news.also.add(also);
    news.timer ??= setTimeout(() => {
      const { also: too } = Object.assign(news, { at: performance.now(), timer: null });
      news.also = new Set();
      for (const c of this.conns.values()) if (c.lists && (this.manages(c.dev) || too.has(one(c.dev)))) c.send("connections", {});
    }, Math.max(20, news.at + 1000 - performance.now()));
    news.timer.unref?.();
  }

  // What follows ends or opens something for somebody else. It counts only from a phone that may manage, and only on its own connection while that is open: what
  // was sent on one that has ended comes too late, and the phone has said by then that it didn't get here. On the way that it has at home it counts only from
  // there, as with the tap: that phone's key is in a file on this computer, so a command here could come with it. Why it doesn't count, or null.
  outOfTurn(dev, own, may = this.manages(dev)) {
    if (!may) return no(403, "manage", "Only your own phones can do that, and only those that reach your computer through slash-rc Cloud.");
    if (dev.via === "lan" && dev.at?.() !== "home") return no(403, "network", "Nothing was changed: that works on the same network as your computer and not on a VPN, or through slash-rc Cloud.");
    return own ? null : no(409, "late", "That came too late, so nothing was changed. Try again.");
  }

  // Another phone, whichever way it was paired: it loses all its ways. Never the one that asks, by neither of its ids: that one unpairs itself. Somebody in a
  // chat app isn't a phone.
  removePhone(dev, id, own) {
    const refused = this.outOfTurn(dev, own);
    if (refused) return refused;
    const among = (ways) => ways.flatMap((k) => this.devices[k]?.all || []).find((d) => d.id === id), phone = among(PHONES);
    if (phone && one(phone) === one(dev)) return no(409, "self", "That is this phone, which unpairs itself in its settings.");
    const knew = new Set([...this.sessions.values()].filter((s) => this.knows(dev, s)).map((s) => s.sid)), theirs = this.letInBy(id).filter((p) => p.id !== one(dev));
    const [gone, off] = this.closing(() => !among(CHATS) && this.revoke(id, "removed on another phone")); // also one that is gone, and that a full disk kept from being written down
    if (!gone) return no(404, "unknown", "That phone isn't paired with your computer any more.");
    const [closed, more] = [true, false].map((is) => off.filter(({ sid }) => knew.has(sid) === is)); // of what this phone didn't know it hears only how many there were
    return reply(200, { ok: true, unwritten: gone === "unwritten", closed, others: new Set(more.map(({ sid }) => sid)).size, ...(theirs.length ? { letIn: theirs } : {}) });
  }

  // Where a session is open. place: "phones", which is at home and through Cloud, for every phone, or a chat app. Off counts for whatever this phone may know of.
  // On is for a chat app alone, as if somebody had typed it at the computer, and only for a session that this phone sees and that goes on: nothing else can be
  // turned on from a phone. Nobody is let in by it who wasn't before. It is kept which phone it was, and ends with that one (`forsake`).
  movePlace(dev, sid, { place, on }, own) {
    const refused = this.outOfTurn(dev, own);
    if (refused) return refused;
    const s = this.sessions.get(sid), chat = CHATS.includes(place);
    if (!s || !this.knows(dev, s)) return closed();
    if (typeof on !== "boolean" || !(chat || place === "phones")) return no(400, "place", "Something is wrong with that request, so nothing was changed.");
    if (!on) {
      if (s.scopes[place] && !this.places(s).includes(place)) return reply(200, { ok: true, unwritten: false }); // it waits for somebody there, which this phone doesn't know
      const written = this.turnOff(sid, { scope: chat ? place : ["lan", "cloud"], why: "turned off from a phone" }) !== "unwritten";
      if (this.sessions.has(sid)) this.log(`a session was turned off from a phone (${place})`); // else that is said already
      return reply(200, { ok: true, unwritten: !written });
    }
    if (!chat) return no(403, "phones", "A phone can't share a session with phones. Type /slash-rc in that session, on your computer.");
    if (!this.sees(dev, s)) return closed();
    if (s.over) return no(409, "over", s.over.words);
    const there = this.chats?.open[place];
    if (!there) return no(409, "setup", `That chat app isn't set up on your computer. Type /slash-rc ${place} there.`);
    if (!this.devices[place].all.length) return no(409, "nobody", `Nobody is let in to ${there.app} yet. Type /slash-rc ${place} on your computer.`);
    try { this.turnOn({ sid }, place, one(dev)); } catch { return no(507, "room", "Your computer couldn't write that down. Its disk may be full."); }
    this.log(`a session was turned on from a phone (${place})`);
    return reply(200, { ok: true, unwritten: !this.save(s) });
  }

  // A chat app altogether: no session is there any more, and nobody is let in. Its bot stays set up, so whoever types /slash-rc slack at the computer gets a code.
  // Never on: letting somebody in takes that.
  endChat(dev, id, { on }, own) {
    const refused = this.outOfTurn(dev, own);
    if (refused) return refused;
    if (on !== false) return no(403, "on", "A phone can only turn a chat app off.");
    if (!CHATS.includes(id) || !this.chats?.open[id]) return no(409, "setup", "That chat app isn't set up on your computer.");
    const written = this.chats.empty(id, "turned off from a phone");
    this.log(`${id}: turned off from a phone`);
    return reply(200, { ok: true, unwritten: !written });
  }

  // ---------------------------------------------------------------- prompts and questions

  // Puts a permission prompt or a question in front of the phones. The computer's own dialog is open at the same time (or, with
  // `alone`, only after this), and the first valid answer wins. Returns null when no phone could see it. Otherwise `result` is a promise of the choice: null
  // when none came from here, or { how, answers, choices } with how "allowed", "allowed-session", "denied", "stopped", "answered".
  //   ask: "permission", "plan" or "question". rule: what "allow for this session" would allow, if the tool offers that.
  //   server: the MCP server the call goes to, where its name doesn't say so. notes: what the request doesn't say by itself.
  //   there: it was left to the computer (see `leftThere`), "sure" if it is certain that it is asked there. Nobody is called.
  //   agentOnly: a refusal ends the subagent that asks, and the main one goes on. unshown: a phone can neither allow nor answer it.
  ask(s, { ask, tool, server = "", input, rule = "", cwd = "", agent = "", agentOnly = false, alone = false, there = "", unshown = false, notes = [] }, seconds) {
    if (!this.audience(s).length) return null;
    if ([...s.asks.values()].filter((a) => !a.done).length >= MAX_OPEN_ASKS) return null;
    const size = Buffer.byteLength(JSON.stringify(input ?? null));
    const created = Date.now();
    const a = {
      id: rid(), ask, tool: String(tool || "").slice(0, 200), server, input, rule: rule.length > MAX_RULE ? "" : rule, agent, unshown, cut: !unshown && size > MAX_ASK_BYTES,
      created, expires: created + seconds * 1000, done: false,
    };
    a.result = new Promise((resolve) => { a.resolve = resolve; });
    a.timer = setTimeout(() => this.settle(s, a, "expired"), seconds * 1000);
    s.asks.set(a.id, a);
    if (there) return this.leftThere(s, a, there === "sure"), a;
    s.log.put({
      kind: "ask", id: a.id, state: "open", ask, tool: a.tool, input: a.cut || unshown ? null : input ?? null, ...(a.cut ? { cut: size } : {}), ...(unshown ? { unshown } : {}),
      ...(server ? { server } : {}), ...(a.rule ? { rule: a.rule } : {}),
      cwd: tilde(String(cwd || s.cwd)), ...(agent ? { agent: String(agent).slice(0, 80), ...(agentOnly ? { agentOnly } : {}) } : {}), ...(alone ? { alone } : {}),
      ...(notes.length ? { notes: notes.slice(0, 5).map((n) => String(n).slice(0, 1000)) } : {}), created, expires: a.expires,
    }, { pinned: true });
    this.attention(s, ask, () => !a.done);
    return a;
  }

  // Ends a prompt, once. `how` is what became of it; `sure` turns true when the tool shows that it took the answer. `still`: it is
  // open at the computer, though not here any more. dev: the phone that did it. held: whether that counted will show in a moment, and until
  // `confirm` says so nobody is told anything.
  settle(s, a, how, { result = null, dev = null, sure = true, held = false } = {}) {
    if (a.done) return false;
    Object.assign(a, { done: true, how, by: dev && who(dev), phone: dev && one(dev), sure, still: how === "left" || how === "expired", at: Date.now() });
    if (held) a.held = new Promise((resolve) => { a.known = resolve; });
    clearTimeout(a.timer);
    a.resolve(result);
    if (!held) this.record(s, a);
    const done = [...s.asks.values()].filter((x) => x.done);
    for (const x of done.slice(0, Math.max(0, done.length - 20))) this.forgetAsk(s, x);
    if (!a.still) this.keepAsk(s, a);
    return true;
  }

  // Only the computer has it now. Whether the tool asks there or does it without, by its own rules, nobody knows until it is over. A question is
  // always asked.
  leftThere(s, a, sure = false) {
    a.mayAsk = !sure && a.ask !== "question";
    if (!a.done) this.settle(s, a, "expired");
    else if (!a.sure) this.confirm(s, a, "expired");
    else this.changed(s);
  }

  // The tool shows what a phone's answer came to: it counted, or the computer was first (`instead` says how, or "expired" while it is
  // open there). Or it shows what became of a prompt that was left to the computer.
  confirm(s, a, instead = null, by = null) {
    const still = instead === "expired";
    if (still) clearTimeout(a.keep);
    else if (a.still) this.keepAsk(s, a);
    Object.assign(a, { sure: true, still }, instead ? { how: instead, by } : {});
    this.record(s, a);
    a.known?.();
  }

  keepAsk(s, a) {
    a.keep = setTimeout(() => this.forgetAsk(s, a), KEEP_DONE_MS);
    a.keep.unref?.();
  }

  // A record as phones get it. For a call: what it was about, and who allowed it. live: it has just happened.
  dressed(s, { from, ...rec }, live = false) {
    const passed = rec.kind === "user" && rec.text && this.guests.store && writtenBy(rec.text, this.guests.store.key);
    if (passed) rec = { ...rec, ...passed, via: "phone" };
    if (rec.kind !== "tool") return this.shown.dressed(s.sid, rec, from, live);
    const decided = s.decided.get(rec.id), picture = this.pictures.looked(s.sid, rec), summary = picture ? "the picture from the phone" : near(rec.summary || "", s.cwd);
    rec = { ...rec, ...(picture ? { does: "Look at the picture from the phone" } : {}), ...(summary ? { summary } : {}), ...(decided ? { decided } : {}) };
    return this.shown.dressed(s.sid, rec, picture ? null : from, live); // that one stands there already
  }

  record(s, a) {
    if (a.call) {
      s.decided.set(a.call, { how: a.how, ...(a.by ? { by: a.by.name } : {}), ...(a.by?.app ? { app: a.by.app } : {}) });
      if (s.decided.size > 500) s.decided.delete(s.decided.keys().next().value);
      const rec = s.log.get(a.call);
      if (rec) s.log.put(this.dressed(s, rec));
    }
    s.log.put({ kind: "ask", id: a.id, state: "done", ask: a.ask, tool: a.tool, how: a.how, sure: a.sure, ...(a.by ? { by: a.by } : {}), ...(a.after ? { after: a.after } : {}), created: a.created, at: a.at }, { pinned: true });
  }

  forgetAsk(s, a) {
    clearTimeout(a.keep);
    s.asks.delete(a.id);
    s.log.del(a.id);
  }

  decide(dev, id, body) {
    const s = typeof body.sid === "string" ? this.sessions.get(body.sid) : null;
    if (!this.sees(dev, s)) return closed();
    if (body.epoch !== s.log.epoch) return no(409, "epoch", "This session was reloaded. Look at it again before you answer.");
    const a = s.asks.get(id);
    if (!a) return no(410, "gone", "That request isn't open any more.");
    const answered = () => no(409, "resolved", "That was already answered.", { how: a.how, mine: !!a.by && a.phone === one(dev) });
    if (a.done) return a.held ? a.held.then(answered) : answered();
    if (Date.now() >= a.expires) {
      this.settle(s, a, "expired");
      return no(410, "expired", "That request has expired. Answer it at the computer.");
    }
    const send = (how, more = {}) => {
      Object.assign(a, more);
      this.settle(s, a, how, { result: how === "left" ? null : { how, ...more }, dev, sure: how === "left", held: !!s.driver.late?.(a, how) });
      this.log(`${a.ask} ${how} from ${dev.app || "a phone"}`);
      const said = () => (how === "left" || a.by ? reply(200, { ok: true, how }) : answered());
      return a.held ? a.held.then(said) : said();
    };
    if (body.decision === "leave") return send("left");
    const unseen = a.cut ? "is too long to show in full" : a.unshown ? "can't be shown here" : "";
    if (a.ask === "question" && body.decision !== "deny") {
      if (unseen) return no(409, "cut", `This question ${unseen}, so it can only be answered at the computer.`);
      const given = Array.isArray(body.choices) ? body.choices : [], questions = a.input?.questions;
      if (given.some((c) => typeof c?.other === "string" && c.other.trim().length > MAX_WORDS)) return tooLong("answer");
      const none = given.findIndex((c, i) => c?.pictures?.length && (questions?.[i]?.secret || questions?.[i]?.pictures === false));
      if (none >= 0) return no(409, "pictures", questions[none].secret ? "A picture can't go with an answer that stays hidden." : "A picture can't go with this answer. Take it out and send the words alone.");
      const { refused, pictures } = this.picturesFor(s, given.flatMap((c) => c?.pictures ?? []));
      if (refused) return refused;
      const choices = this.withPictures(s, body.choices, pictures), answers = answersTo(questions, choices);
      if (!answers) return no(400, "answers", "Answer every question first.");
      try { this.pictures.take(s.sid, { id: a.id, phone: one(dev), pictures }); } catch { return no(507, "room", "Your computer couldn't take this answer. Its disk may be full."); }
      this.pictures.out(s.sid, pictures);
      return send("answered", { answers, choices });
    }
    // A phone denies a question only if it can't show it. It alone knows whether it can, so this counts for every question, if the tool has a no for one.
    if (body.decision === "deny") return s.driver.refuses(a) ? send("denied") : no(409, "question", `A question can't be denied in ${s.driver.names.app}. Answer it at the computer, or stop ${s.driver.names.who}.`);
    if (body.decision !== "allow" && body.decision !== "session") return no(400, "decision", "Choose Allow or Deny.");
    // What can't be shown in full can't be allowed from here.
    if (unseen) return no(409, "cut", `This request ${unseen}, so it can only be allowed at the computer.`);
    if (body.decision === "allow") return send("allowed");
    return a.rule ? send("allowed-session") : no(400, "decision", `${s.driver.names.app} offered no rule for this one. Allow it once instead.`);
  }

  // ---------------------------------------------------------------- pictures

  takesPictures(s) {
    return !s.over && s.inbox && !!s.driver.look;
  }

  // A piece of one that a phone sends. It is in nobody's way until a message or an answer names it.
  picture(dev, s, body) {
    if (body.epoch !== s.log.epoch) return no(409, "epoch", "This session was reloaded, so your picture wasn't sent. Send it again.");
    if (typeof body.id !== "string" || !PICTURE_ID.test(body.id)) return no(400, "id", "The picture had no id.");
    if (!this.takesPictures(s)) return no(409, "pictures", `This ${s.driver.names.app} can't take pictures from a phone.`);
    return this.pictures.put(one(dev), s.sid, body);
  }

  // The ones that a message or an answer names, if it can have them all.
  picturesFor(s, ids = []) {
    const refused = (...why) => ({ refused: no(...why) });
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length) return refused(400, "picture", "Something is wrong with these pictures. Take them out and add them again.");
    if (!ids.length) return { pictures: [] };
    if (!this.takesPictures(s)) return refused(409, "pictures", `This ${s.driver.names.app} can't take pictures from a phone.`);
    if (ids.length > PICTURES.most) return refused(400, "many", `${PICTURES.most} pictures at most can go together.`);
    const pictures = ids.map((id) => this.pictures.find(s.sid, id)), missing = ids.filter((id, i) => !pictures[i]);
    return missing.length ? refused(409, "missing", `Your computer doesn't have ${ids.length > 1 ? "all of these pictures" : "this picture"} any more, so nothing was sent. Try again.`, { missing }) : { pictures };
  }

  // Answers in which the pictures stand as the tool gets them: behind what somebody wrote themselves.
  withPictures(s, choices, pictures) {
    if (!pictures.length) return choices;
    return choices.map((c) => {
      const { pictures: ids = [], other = "", ...rest } = c || {};
      return { ...rest, other: typeof other === "string" ? this.pictures.behind(s.sid, other.trim(), pictures.filter((p) => ids.includes(p.id)), s.driver.look) : other };
    });
  }

  // The one thing that nobody is asked about: a look at a picture that a person has just sent to this very session. file: the path that the tool
  // is about to open, if it is a tool that shows one file and does nothing else.
  mayRead(s, file) {
    return this.pictures.given(s.sid, file);
  }

  // ---------------------------------------------------------------- messages

  // What the tool gets of a message: the person's own words, or those of somebody who watches, with a line that says so.
  words(m) {
    return m.author ? passedOn(m.author, m.text, this.guests.store.key) : ownWords(m.text);
  }

  // Accepts a phone's message once per id. It waits here until the session takes it. author: whose words these are, if the person sends on what a guest has
  // suggested. No phone says that of a message: it comes from lib/guests.mjs alone.
  send(dev, s, body, author = "") {
    if (body.epoch !== s.log.epoch) return no(409, "epoch", "This session was reloaded, so your message wasn't sent. Check it and send it again.");
    const id = String(body.id || "");
    if (!MSG_ID.test(id)) return no(400, "id", "The message had no id.");
    if (s.taken.has(id)) return reply(200, { id, state: s.msgs.get(id)?.state || "delivered", again: true });
    if (s.refused.has(id)) return no(409, "late", "That message came too late, so it wasn't sent.");
    if (s.over) return no(409, "over", s.over.words);
    if (!s.inbox) return no(409, "inbox", s.deaf || `This ${s.driver.names.app} can't take messages from a phone.`);
    const text = String(body.text || "").replace(/\r\n?/g, "\n").trim();
    if (text.length > MAX_WORDS) return tooLong("message");
    const { refused, pictures } = this.picturesFor(s, body.pictures);
    if (refused) return refused;
    if (!text && !pictures.length) return no(400, "empty", "Type a message first.");
    if ([...s.msgs.values()].filter((m) => m.state === "queued").length >= MAX_WAITING) return no(429, "queue", "Too many messages are waiting already.");
    const m = { id, text, ...(author ? { author } : {}), ...taken(pictures), state: "queued", by: dev.id, phone: one(dev), name: dev.name, via: dev.via, ts: new Date().toISOString() };
    try { this.pictures.take(s.sid, m); } catch { return no(507, "room", "Your computer couldn't take this message. Its disk may be full."); }
    s.taken.add(id);
    if (s.taken.size > 1000) s.taken.delete(s.taken.values().next().value);
    s.msgs.set(id, m);
    this.showMsg(s, m);
    s.driver.deliver();
    if (m.state === "queued") this.save(s);
    return reply(200, { id, state: m.state });
  }

  // One that was waiting when the daemon stopped. Nobody had taken it, so it goes on waiting. After a while, though, it may not be
  // what its writer wants any more: they have to say so.
  waitAgain(s, { id, text, pictures = [], by, name, via, ts }, brief) {
    const dev = this.open(s, via) && this.devices[via]?.all.find((d) => d.id === by);
    if (!dev || !MSG_ID.test(id) || typeof text !== "string") return;
    const m = { id, text, ...(this.guests.store && writtenBy(text, this.guests.store.key)), ...taken(pictures), state: "queued", by, phone: one(dev), name, via, ts };
    s.taken.add(id);
    s.msgs.set(id, m);
    try { this.pictures.take(s.sid, m); } catch { brief = false; }
    if (brief) this.showMsg(s, m);
    else this.failed(s, m);
  }

  // Which of these messages the computer has accepted: for a phone whose request got no answer. The answer is final: a
  // request still on its way is refused when it arrives, so sending the message again can't make two of it.
  check(s, body) {
    if (body.epoch !== s.log.epoch) return no(409, "epoch", "This session was reloaded.");
    const ids = (Array.isArray(body.ids) ? body.ids : []).slice(0, 50).filter((id) => typeof id === "string" && MSG_ID.test(id));
    for (const id of ids) if (!s.taken.has(id)) s.refused.add(id);
    while (s.refused.size > 1000) s.refused.delete(s.refused.values().next().value);
    return reply(200, { taken: ids.filter((id) => s.taken.has(id)) });
  }

  showMsg(s, m) {
    s.log.put({ kind: "msg", id: m.id, text: m.text, ...(m.author ? { author: m.author } : {}), ...taken(m.pictures), state: m.state, by: { id: m.by, name: m.name }, ts: m.ts }, { pinned: true });
  }

  // The way in for messages has gone, and the session goes on without it. What still waits hasn't been sent, and won't be.
  deafened(s, words) {
    if (s.deaf === words) return;
    Object.assign(s, { inbox: false, deaf: words });
    for (const m of [...s.msgs.values()]) if (m.state === "queued") this.failed(s, m);
    this.save(s);
    this.changed(s);
  }

  // It surely isn't with the tool. Its pictures can go along with another one.
  failed(s, m) {
    m.state = "failed";
    this.pictures.free(s.sid, m);
    this.showMsg(s, m);
  }

  forgetMsg(s, m) {
    clearTimeout(m.timer);
    s.msgs.delete(m.id);
    s.log.del(m.id);
    if (s.kept && m.state === "queued") this.save(s);
  }

  // Takes a message back, or clears one whose delivery failed or is unknown. One that was handed over can't be taken back.
  unsend(s, body) {
    if (body.epoch !== s.log.epoch) return closed(); // and it is shared again
    const m = s.msgs.get(String(body.id || ""));
    if (!m) return no(404, "gone", "That message isn't waiting any more.");
    if (m.state === "handed" || m.state === "sent") return no(409, "sent", `It's already with ${s.driver.names.app}.`);
    if (m.state === "queued" && !this.outOfFile(s, [m], "back")) return no(507, "room", "Your computer can't take this back: its disk may be full. The message still waits.");
    this.forgetMsg(s, m);
    if (m.state !== "unknown") this.pictures.free(s.sid, m); // that one may be with the tool, which then looks for them
    return reply(200, { ok: true });
  }

  // Messages that wait get another state, and the session's file says so first: or one could go twice, or after it was taken back. While that
  // can't be written, they stay as they are.
  outOfFile(s, ready, state) {
    for (const m of ready) m.state = state;
    if (!s.kept || this.save(s)) return true;
    for (const m of ready) m.state = "queued";
    return false;
  }

  // The messages waiting for this session, which is taking them now. One whose picture somebody has deleted here meanwhile doesn't go without it.
  hand(s) {
    const waiting = [...s.msgs.values()].filter((m) => m.state === "queued"), ready = waiting.filter((m) => !m.pictures || this.pictures.files(s.sid, m.pictures).length === m.pictures.length);
    for (const m of waiting) if (!ready.includes(m)) this.failed(s, m);
    if (!this.outOfFile(s, ready, "handed")) return [];
    for (const m of ready) {
      this.pictures.out(s.sid, m.pictures);
      m.timer = setTimeout(() => { if (m.state === "handed") { m.state = "unknown"; this.showMsg(s, m); } }, 30e3);
      this.showMsg(s, m);
    }
    return ready;
  }

  // What was handed over to somebody who has gone may or may not have arrived. Only a person can send it again.
  unaccounted(s) {
    for (const m of s.msgs.values()) {
      if (m.state !== "handed") continue;
      clearTimeout(m.timer);
      m.state = "unknown";
      this.showMsg(s, m);
    }
  }

  // Which of the messages handed over the session accepted, and which it refused. True if it took any.
  delivered(s, { ids = [], failed = [] }) {
    let took = false;
    for (const m of [...s.msgs.values()]) {
      const ok = ids.includes(m.id);
      if (m.state === "queued" || (ok ? m.state === "failed" : !failed.includes(m.id))) continue; // one that failed since then stays so
      clearTimeout(m.timer);
      if (!ok) { this.failed(s, m); continue; }
      m.state = "sent";
      this.showMsg(s, m);
      took = true;
      if (s.state !== "working") s.began = Date.now(); // the turn that it begins says so itself in a moment
      s.state = "working";
    }
    this.changed(s);
    return took;
  }

  // The conversation shows it: a message from a phone is part of it now. `msg` says which: its id, or the mark that the tool's driver gave it.
  arrived(s, rec, msg) {
    const m = this.waited(s, rec, msg);
    if (m) this.forgetMsg(s, m);
  }
  waited(s, { kind, via, text = "", pictures }, msg) {
    return (kind === "user" && via === "phone" && this.handedOver(s, text, msg, pictures)) || null;
  }

  // The tool took it, but it never got into the conversation: something there, another plugin's hook for example, stopped it. If the tool
  // doesn't say which one, it was the last.
  bounced(s, text, msg) {
    const m = text === undefined ? [...s.msgs.values()].findLast((x) => x.state === "handed" || x.state === "sent") : this.handedOver(s, text, msg);
    if (!m) return;
    clearTimeout(m.timer);
    this.failed(s, m);
  }

  handedOver(s, text, msg, pictures) {
    const ids = (list = []) => list.map((p) => p.id).join();
    const same = (m) => m.state !== "queued" && ids(m.pictures) === ids(pictures) && (this.words(m).trim() === text.trim() || (text.length >= 20000 && this.words(m).startsWith(text.slice(0, 19000))));
    return [...s.msgs.values()].find(msg ? (m) => m.id === msg || m.mark === msg : same);
  }

  // ---------------------------------------------------------------- stop

  // Whether it stops now or before its next step depends on the tool. An open prompt is refused, which ends the turn in some. Only the
  // main turn is stopped: a subagent that works on its own goes on, and so does what it asks for.
  async stop(dev, s, body) {
    if (body.epoch !== s.log.epoch) return no(409, "epoch", "This session was reloaded. Look at it again first.");
    const open = [...s.asks.values()].filter((a) => !a.done && s.driver.stops(a));
    if (s.state === "idle" && !open.length) return reply(200, { ok: true, how: "idle" });
    for (const a of open) this.settle(s, a, "stopped", { result: { how: "stopped" }, dev });
    const how = await s.driver.interrupt(open.some((a) => !a.agent)); // one of a subagent ends only that
    if (!how) return no(409, "away", "The session can't be reached right now, so nothing was stopped.");
    this.log(`stop from ${dev.app || "a phone"} (${how})`);
    return reply(200, { ok: true, how, ...(s.driver.helping?.() ? { helpers: true } : {}) });
  }

  // ---------------------------------------------------------------- the API

  // keep: what has to be left for anything else.
  spend(dev, cost, keep = 0) {
    const now = Date.now(), [most, perSecond] = dev.via === "guest" ? [40, 4] : [60, 15];
    const b = this.budgets.get(dev.id) || { left: most, at: now };
    b.left = Math.min(most, b.left + ((now - b.at) / 1000) * perSecond);
    b.at = now;
    this.budgets.set(dev.id, b);
    if (b.left < cost + keep) return false;
    b.left -= cost;
    return true;
  }

  // A relay lets 256 MiB a day through for one computer and then hangs up on it, so with a few films every request and answer would stop as well. Whether
  // so many bytes more of a whole one leave enough for those, for all phones together. A day is the relay's: it begins at midnight UTC.
  roomFor(n) {
    const day = Math.floor(Date.now() / 864e5);
    if (this.large.day !== day) this.large = { day, sent: 0 };
    if (this.large.sent >= LARGE) return false;
    this.large.sent += n;
    return true;
  }

  // One request from an authenticated phone. `conn` is its stream, when the transport knows it.
  async api(dev, method, route, body = {}, conn = null) {
    // A picture takes many requests, one after the other. Those for a large file come as fast as the network lets them, so they leave some for an answer.
    const piece = route.endsWith("/picture");
    if (!this.spend(dev, piece ? 0.2 : 1, piece && method === "GET" ? 20 : 0)) return no(429, "slow", "Too many requests. Wait a moment.");
    const guest = dev.via === "guest", stream = (guest ? this.guests.conns : this.conns).get(conn ? conn.id : body.stream);
    const own = stream?.dev.id === dev.id ? stream : null;
    if (own?.seen) own.seen = Date.now();
    if (own && !guest) this.heard(own);
    const [at, part] = routeOf(`${method} ${route}`);
    // Somebody who only watches gets no further than this. What isn't on their list is refused, whatever it is, and nothing below ever answers them.
    if (guest) return GUEST.routes.has(at) ? this.guests.api(dev, at, part, body, own) : no(403, "guest", "Only whoever shares this session can do that.");
    if (!WAYS.includes(dev.via)) return no(403, "unpaired", "This phone isn't paired with your computer any more.");
    if (!at) return no(404, "route", "This version of slash-rc on your computer doesn't know that request.");

    if (at === "GET /api/state") return reply(200, { version: this.version, api: 1, device: this.devices[dev.via]?.public(dev) || dev, sessions: this.visible(dev).map((s) => this.summary(s)), pending: [], cloud: this.cloudFor(dev) });
    if (at === "POST /api/watch") return own ? reply(200, { ok: this.watch(own, body) || !body.sid }) : no(404, "stream", "That connection has closed.");
    if (at === "POST /api/here") {
      if (!own) return no(404, "stream", "That connection has closed.");
      if (typeof body.visible === "boolean") own.visible = body.visible;
      return reply(200, { ok: true });
    }
    if (at === "GET /api/devices") return reply(200, { devices: this.devices[dev.via].all, me: dev.id });
    if (at === "DELETE /api/devices/me") {
      setImmediate(() => this.revoke(dev.id, "unpaired on the phone")); // after this answer is on its way
      return reply(200, { ok: true });
    }
    if (at === "POST /api/cloud") return this.useAway(dev, body, own);
    if (at === "POST /api/own") return this.askNumber(dev, own);
    if (at === "POST /api/devices") return this.letAnotherIn(dev, body, own);
    if (at === "GET /api/connections") {
      if (own) own.lists = true;
      return this.connections(dev);
    }
    if (at === "POST /api/computer") return this.rename(dev, "", body, own);
    if (at === "DELETE /api/devices/:id") return this.removePhone(dev, part, own);
    if (at === "POST /api/guests") return this.letGuestIn(dev, body, own);
    if (at === "DELETE /api/guests/:id") return this.guests.removeBy(dev, part, own);
    if (at === "POST /api/sessions/:sid/guests") return this.guests.share(dev, part, body, own);
    if (at === "POST /api/sessions/:sid/suggestion") return this.guests.decide(dev, part, body, own);
    if (at === "POST /api/chats/:chat") return this.endChat(dev, part, body, own);
    if (at === "POST /api/sessions/:sid/places") return this.movePlace(dev, part, body, own);
    if (at === "POST /api/sessions/:sid/name") return this.rename(dev, part, body, own);
    if (route === "/api/push" && this.push) return this.push.api(dev, method, body);
    const pm = at === "POST /api/pending/:ask";
    if (pm && !body.epoch) return no(409, "reload", "slash-rc was updated on your computer. Close this page and open it again.");
    // Sent on a connection that has ended since, so the phone has already said that it didn't arrive.
    const late = () => no(409, "late", "That came too late, so it wasn't used. Choose again.");
    if (pm) return own ? this.decide(dev, part, body) : late();

    const [, what] = /\/:sid\/([a-z]+)$/.exec(at) || [], s = what ? this.sessions.get(part) : null;
    if (!what) return no(404, "route", "This version of slash-rc on your computer doesn't know that request.");
    if (!this.sees(dev, s)) return closed();
    if (what === "items" && method === "GET") {
      // A page from before this version asks without an epoch and expects the old shape.
      if (!body.epoch) return reply(200, { session: this.summary(s), items: [{ kind: "assistant", id: "updated", text: "slash-rc was updated on your computer. Close this page and open it again." }], pending: [], queued: [] });
      if (body.epoch !== s.log.epoch) return no(409, "epoch", "This session was reloaded.");
      return reply(200, s.log.before(Number(body.before) || Infinity));
    }
    if (what === "menu" && method === "GET") return this.orders.menu(dev, s);
    if (what === "output" && method === "GET") {
      const t = s.driver.output(String(body.id || ""));
      if (!t) return no(404, "gone", "That output isn't available any more.");
      const input = JSON.stringify(t.input ?? null, null, 2) || "";
      return reply(200, { output: t.output, input: input.length > 20000 ? `${input.slice(0, 20000)}\n…` : input });
    }
    if (what === "picture" && method === "GET") {
      const r = (await this.shown.back(s.sid, body)) || this.pictures.back(s.sid, body), whole = r.body.whole || (body.n !== undefined && body.as !== "middle");
      if (!["cloud", "away"].includes(dev.via) || !whole || !r.body.data || this.roomFor(r.body.data.length)) return r;
      return no(429, "enough", "That's enough for today through Cloud: requests and messages need the rest. At home there is no limit.");
    }
    if (method !== "POST") return no(404, "route", "No such request.");
    if (what === "order") return this.orders.give(dev, s, body, own);
    if (what === "picture") return this.picture(dev, s, body);
    if (what === "send") return this.send(dev, s, body);
    if (what === "check") return this.check(s, body);
    if (what === "unsend") return own ? this.unsend(s, body) : late();
    if (what === "interrupt") return own ? this.stop(dev, s, body) : late();
    if (what === "off") {
      // Everywhere, from one that may manage. Another one ends only what it sees itself, and isn't told whether the session goes on somewhere else.
      const written = this.turnOff(s.sid, { scope: this.manages(dev) ? null : ITS[dev.via], why: "turned off from a phone" }) !== "unwritten";
      if (this.sessions.has(s.sid)) this.log(`a session was turned off from a phone (${ITS[dev.via].join(", ")})`); // else that is said already
      return reply(200, { ok: true, unwritten: !written });
    }
    return no(404, "route", "No such request.");
  }
}
