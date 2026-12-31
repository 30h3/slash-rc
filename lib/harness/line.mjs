// Every tool but Claude Code: its adapter, a plugin inside the tool or a small process beside it, keeps a connection open to
// the daemon and says what happens in the session. docs/harness.md describes what the two say to each other.
//
// An adapter runs as the same user, so it isn't an attacker. It can have bugs, though, and its tool can change, so what it
// sends is checked and cut to size before it reaches a phone, and what makes no sense is refused in words.
import crypto from "node:crypto";
import path from "node:path";
import { sameProcess } from "../process.mjs";
import { outdated, proven } from "../proof.mjs";
import { LOOK, PICTURES, parted, pictured, retold } from "../pictures.mjs";
import { pageOf } from "../shown.mjs";
import { MAX_OUT, MAX_TEXT, MAX_THOUGHT, clip, toolSummary, toolWords } from "../transcript.mjs";
import { allowed, harmless } from "./typed.mjs";

export const PROTOCOL = "slash-rc/1"; // the name in the Upgrade header
const MAX_LINE = 32 * 1024 * 1024; // pictures can be in one
const LONG_LINE = 1024 * 1024; // … and only one of these at a time: the next waits until the pictures of this one are on the disk
const MAX_RECORDS = 500; // of a whole conversation; the daemon keeps no more than that either
const MAX_OUTPUTS = 200; // tool calls whose full output is kept for a phone that asks
const MAX_FILES = 200; // of one record that are looked at. A phone gets fewer, and how many more there are
const STOP_MS = 3000; // how long an adapter has to say when its tool stops

const VIA = new Set(["terminal", "phone", "chat", "peer"]);
const STATES = new Set(["running", "done", "error", "stopped"]);
const CLOSED = new Set(["allowed-computer", "denied-computer", "answered-computer", "computer", "stopped", "timeout", "expired", "there"]);

const bad = (what) => Object.assign(new Error(what), { said: true });
const line = (v, n) => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, n) : "");
const newKey = () => crypto.randomBytes(12).toString("base64url");
const text = (v, n = MAX_TEXT) => (typeof v === "string" ? clip(v, n) : "");
const when = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? null : new Date(t).toISOString(); };
const sidOf = (v) => { if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(v)) throw bad("sid is 1 to 80 letters, digits, _ or -"); return v; };
function idOf(v) {
  if (typeof v !== "string" || !v || v.length > 200) throw bad("a record or prompt needs an id of 1 to 200 characters");
  return v;
}

// The files or pictures that a record shows, for lib/shown.mjs: each by its path, as base64, or as the one that was at this place before. What they
// are, their bytes say. One that makes no sense keeps its place, because the others are known by theirs.
function source(x) {
  const name = line(x?.name, 400);
  if (x?.again === true) return { again: true, name };
  if (typeof x?.path === "string" && path.isAbsolute(x.path)) return { path: x.path, name };
  const data = typeof x?.data === "string" ? Buffer.from(x.data, "base64") : "";
  return data.length ? { data, name } : null;
}
const sources = (list) => (Array.isArray(list) ? list : []).slice(0, MAX_FILES).map(source);
const showing = (from) => (from.some(Boolean) ? { from } : {});

// { id, app, who, command }: the tool's name, what it is called in a sentence, and what a person types there for /slash-rc.
export function namesOf(h) {
  const app = line(h?.app, 40);
  if (typeof h?.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,30}$/.test(h.id) || h.id === "claude" || !app) throw bad("harness needs { id, app, who }");
  return { id: h.id, app, who: line(h.who, 40) || app, command: line(h.command, 40) || "/slash-rc" };
}

export class Line {
  constructor(core, s, info) {
    // The key is for the adapter that shares the session now, so that it can come back. A tool that was started again has none. The key is in a file,
    // too, so it takes a proof as well (lib/proof.mjs), but for an adapter that has never shown one: it's from before an update. That is `proves`.
    Object.assign(this, { core, s, names: namesOf(info.harness), key: info.key || newKey(), pictures: info.pictures === true, proves: info.proves === true, conn: null, leftAt: Date.now(), asks: new Map(), outputs: new Map(), stopping: null });
  }

  // ---- what the core asks

  update({ pictures, proves }) {
    if (typeof pictures === "boolean") this.pictures = pictures;
    if (proves) this.proves = true;
  }

  keep() {
    return { harness: this.names, key: this.key, ...(this.pictures ? { pictures: true } : {}), ...(this.proves ? { proves: true } : {}) };
  }

  // What to say about a picture where only words go: in the answer to a question. "" if the adapter has no way for pictures at all.
  get look() {
    return this.pictures ? LOOK : "";
  }

  start() {}

  online() {
    return !!this.conn;
  }

  get heardAt() {
    return this.conn ? Date.now() : this.leftAt;
  }

  output(id) {
    return this.outputs.get(id) || null;
  }

  deliver() {
    if (this.conn) for (const m of this.core.hand(this.s)) this.conn.say({ t: "message", id: m.id, text: this.core.words(m), by: m.name, ...(m.pictures ? { pictures: this.core.pictures.files(this.s.sid, m.pictures) } : {}) });
  }

  // Whether Stop refuses this prompt. One of a subagent that ends with the turn closes when the adapter says so.
  stops(ask) {
    return !ask.agent;
  }

  // Whether it can be denied. Not a question: most of these tools have no such answer to one, and would go on with another.
  refuses(ask) {
    return ask.ask !== "question";
  }

  // "now", "next" (before its next step), or null if it can't be stopped, or nobody is there to do it. The adapter hears first which prompts are
  // refused.
  async interrupt() {
    await null; // for those answers to go out (ask)
    if (!this.conn) return null;
    this.stopping?.("next");
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.stopping?.("next"), STOP_MS);
      this.stopping = (how) => { clearTimeout(timer); this.stopping = null; resolve(how); };
      this.conn.say({ t: "stop" });
    });
  }

  close(why) {
    this.conn?.say({ t: "off", why });
    this.conn = null;
  }

  // ---- the adapter's connection

  attach(conn) {
    if (this.conn === conn) return;
    if (this.conn) {
      const old = this.conn;
      this.detach(old);
      old.say({ t: "off", why: "this session was shared again from somewhere else" });
    }
    this.conn = conn;
    this.core.changed(this.s);
  }

  // It has gone, and its prompts with it: only the computer can answer them now.
  detach(conn) {
    if (this.conn !== conn) return;
    this.conn = null;
    this.leftAt = Date.now();
    this.stopping?.(null);
    for (const a of this.asks.values()) if (!this.core.settle(this.s, a, "computer") && a.still) this.core.confirm(this.s, a, "computer");
    this.asks.clear();
    this.core.unaccounted(this.s);
    this.core.changed(this.s);
  }

  take(m) {
    const { core, s } = this;
    switch (m.t) {
      case "put":
        return core.put(s, this.record(m.rec));
      case "all":
        if (!Array.isArray(m.recs)) throw bad("all needs recs");
        core.rewrite(s, m.recs.slice(-MAX_RECORDS).map((r) => this.record(r)));
        core.idle(s); // if a turn is running, it says so next
        return this.deliver(); // the adapter is ready
      case "turn":
        return this.turn(m.is, m.at);
      case "ask":
        return this.ask(m);
      case "settled":
        return this.settled(m);
      case "took":
        return core.delivered(s, { ids: Array.isArray(m.ids) ? m.ids : [], failed: Array.isArray(m.failed) ? m.failed : [] });
      case "stopping":
        return this.stopping?.(m.how === "no" ? null : m.how === "now" ? "now" : "next");
      case "about":
        for (const k of ["title", "cwd"]) if (typeof m[k] === "string") s[k] = line(m[k], 400);
        core.save(s);
        return core.changed(s);
      case "end":
        return core.turnOff(s.sid, { why: line(m.why, 100) || "the session ended" });
      default:
        throw bad(`no such message: ${line(m.t, 40)}`);
    }
  }

  // at: when it began. An adapter that says nothing about it means now, and one that says null doesn't know.
  turn(is, at) {
    const { core, s } = this;
    if (is === "began") return core.began(s, at === undefined ? Date.now() : Date.parse(at) || 0);
    if (!["done", "failed", "stopped"].includes(is)) throw bad("turn is began, done, failed or stopped");
    core.closeAsks(s, is === "stopped" ? "stopped" : "computer");
    if (is === "stopped") return core.idle(s);
    return s.state === "idle" ? undefined : core.finished(s, is);
  }

  // A prompt that stays open in the tool too. The answer goes back once, whatever it is: "none" means that none comes from here.
  ask({ id, ask, tool, server, input, reads, rule, cwd, agent, agentOnly, alone, there, unshown, notes, until }) {
    const { core, s } = this;
    idOf(id);
    if (!["permission", "plan", "question"].includes(ask)) throw bad("ask is permission, plan or question");
    if (ask === "question" && unshown !== true && !(Array.isArray(input?.questions) && input.questions.length && input.questions.every((q) => typeof q?.question === "string"))) throw bad("a question needs input.questions, each with a question");
    if (this.asks.has(id)) return; // said twice
    const { conn } = this;
    if (ask === "permission" && !there && core.mayRead(s, reads)) return conn.say({ t: "answer", id, how: "allowed" });
    const { permissionTimeoutSec, questionTimeoutSec } = core.config;
    const most = ask === "question" ? questionTimeoutSec : permissionTimeoutSec, left = (Date.parse(until) - Date.now()) / 1000; // NaN if it waits for good
    const a = core.ask(s, { ask, tool: line(tool, 200), server: line(server, 80), input, rule: text(rule), cwd: line(cwd, 400), agent: line(agent, 80), agentOnly: agentOnly === true, alone: alone === true, there: there === "only" ? "sure" : there === true ? "maybe" : "", unshown: unshown === true, notes: Array.isArray(notes) ? notes.slice(0, 5).map((n) => line(n, 1000)).filter(Boolean) : [] }, left < most ? Math.max(left, 0) : most);
    if (!a) return conn.say({ t: "answer", id, how: "none" });
    this.asks.set(id, a);
    a.result.then((d) => {
      if (this.conn === conn) conn.say({ t: "answer", id, ...(d || { how: "none" }), ...(d && a.by ? { by: a.by.name } : {}) });
      // While it is open at the computer, what comes of it is still news.
      const forget = () => { if (a.still && this.conn === conn) later(); else if (this.asks.get(id) === a) this.asks.delete(id); };
      const later = () => setTimeout(forget, 10 * 60e3).unref();
      later();
    });
  }

  // What became of a prompt in the tool: answered there, or, after an answer from a phone, whether that one counted.
  settled({ id, how, call, after }) {
    const { core, s } = this;
    const a = this.asks.get(id);
    if (!a) return;
    if (how !== "applied" && !CLOSED.has(how)) throw bad("settled how: applied, allowed-computer, denied-computer, answered-computer, computer, stopped, timeout, expired or there");
    if (typeof call === "string") a.call = call;
    if (how === "timeout" && after >= 1) a.after = Math.round(after);
    if (how === "there") return a.done && a.sure && !a.still ? undefined : core.leftThere(s, a);
    if (!a.done) return how === "applied" ? undefined : core.settle(s, a, how);
    if (!a.sure || (a.still && how !== "expired")) core.confirm(s, a, how === "applied" ? null : how);
  }

  // One record of the conversation as a phone gets it.
  record(r) {
    const id = idOf(r?.id), ts = when(r.ts);
    switch (r.kind) {
      case "user": { // its pictures: files that the tool was given from a phone, or lines behind the words. Any others somebody gave it at the computer
        const all = Array.isArray(r.pictures) ? r.pictures : [], phones = (p) => pictured(typeof p === "string" ? p : p?.path);
        const via = VIA.has(r.via) ? r.via : "terminal", said = parted(typeof r.text === "string" ? r.text : ""), pictures = [...all.map(phones).filter(Boolean), ...(said.pictures || [])].slice(0, PICTURES.most);
        return { kind: "user", id, text: text(said.text), ...(pictures.length ? { pictures } : {}), ...showing(sources(all.map((p) => (phones(p) ? null : p)))), via: via === "terminal" && said.pictures ? "phone" : via, ...(r.command ? { command: true } : {}), ts, ...(typeof r.msg === "string" ? { msg: r.msg } : {}) };
      }
      case "shown": {
        const from = sources(r.files), page = r.page && typeof r.page === "object" ? pageOf(r.page) : null, words = text(r.text);
        if (!from.some(Boolean) && !page) throw bad("shown needs files, each with a path or data, or a page with an https address");
        return { kind: "shown", id, ...(words ? { text: words } : {}), ...(page ? { page } : {}), ...showing(from), ts };
      }
      case "assistant":
        return r.thought ? { kind: "assistant", thought: true, id, text: text(r.text, MAX_THOUGHT), ts } : { kind: "assistant", id, text: text(r.text), ts };
      case "note":
        return { kind: "note", id, text: text(r.text), ts };
      case "turn":
        return { kind: "turn", id, ...(Number.isFinite(r.ms) ? { ms: r.ms } : {}), ...(r.interrupted ? { interrupted: true } : {}), ...(r.helpers ? { helpers: true } : {}), ts };
      case "tool": {
        const out = text(typeof r.out === "string" ? retold(r.out) : ""), name = line(r.name, 100) || "Tool";
        this.outputs.delete(id);
        this.outputs.set(id, { output: out, input: r.input });
        if (this.outputs.size > MAX_OUTPUTS) this.outputs.delete(this.outputs.keys().next().value);
        const does = line(r.does, 200) || toolWords(name, r.input);
        return { kind: "tool", id, name, ...(does ? { does } : {}), summary: line(r.summary, 300) || toolSummary(name, r.input), state: STATES.has(r.state) ? r.state : "done", ...(out ? { out: out.slice(0, MAX_OUT) } : {}), ...(out.length > MAX_OUT ? { more: out.length - MAX_OUT } : {}), ...showing(sources(r.pictures)), ts };
      }
      default:
        throw bad(`no such kind of record: ${line(r.kind, 40)}`);
    }
  }
}

// One adapter's connection, on the daemon's private socket. It says hello for its session first, then what a person typed after
// /slash-rc. Only that can share a session: an adapter that comes back finds its session as it was, and one that is new to it
// (the tool was started again) finds that it isn't shared any more.
export function serveLine(socket, head, { core, command, version }) {
  let parts = [], size = 0, hello = null, greeted = Promise.resolve();
  const conn = {
    say(m) { if (!socket.destroyed) socket.write(`${JSON.stringify(m)}\n`); },
    get sid() { return hello?.sid || null; },
    // Shares the session and makes this its connection. back: it had the session before. Otherwise somebody has asked for that here, and whoever
    // had it until now doesn't take it back when it finds the daemon again.
    on(scope, back = false) {
      const was = core.get(hello.sid)?.driver;
      if (was && !back && was.conn !== conn) was.key = newKey();
      const s = core.turnOn(hello, scope);
      s.driver.attach(conn);
      core.knowProcess(s, hello.pid);
      conn.say({ t: "on", scopes: s.scopes, key: s.driver.key });
      return s;
    },
  };
  const mine = () => { const s = hello && core.get(hello.sid); return s?.driver.conn === conn ? s : null; };

  async function take(m) {
    if (m?.t === "hello") {
      hello = { sid: sidOf(m.sid), harness: namesOf(m.harness), cwd: line(m.cwd, 400), title: line(m.title, 200), pid: Number.isInteger(m.pid) && m.pid > 1 ? m.pid : null, inbox: m.can?.message !== false, pictures: m.can?.pictures === true, afar: m.afar === true, workspace: m.workspace === true };
      const s = core.get(hello.sid);
      if (s && s.driver.names.id !== hello.harness.id) { hello = null; throw bad("another tool has a session with this id"); }
      if (proven(m.proof)) hello.proves = true;
      const back = !!s && s.driver.key === m.key && (hello.proves || !s.driver.proves);
      // With most tools, what somebody types after /slash-rc comes from a process of its own. The one that shared the session comes back by
      // itself in a moment, if it is still there.
      const lives = s && !back && s.pid && s.pid !== hello.pid && (await sameProcess(s.pid, s.born));
      if (s && !back && !lives && !s.driver.conn) core.turnOff(s.sid, { why: "the session was started again" });
      conn.say({ t: "hello", version, shared: back });
      if (back) conn.on(null, true);
      return;
    }
    if (!hello) throw bad("say hello first");
    if (m?.t === "command") {
      const { app, command: typed } = hello.harness;
      if (!allowed(m.text, m.proof)) return conn.say({ t: "said", lines: outdated(app, typed) });
      if (!harmless(m.text)) hello.proves = true;
      return conn.say({ t: "said", ...(await command(conn, hello, m.text)) });
    }
    const s = mine();
    if (s) s.driver.take(m);
    else if (m?.t !== "stopping") conn.say({ t: "off", why: "this session isn't shared" });
  }

  function read(chunk) {
    for (let from = 0; ;) {
      const at = chunk.indexOf(10, from);
      const part = chunk.subarray(from, at < 0 ? undefined : at);
      size += part.length;
      if (size > MAX_LINE) { conn.say({ t: "no", error: "a message can have 32 MiB at most" }); return socket.destroy(); }
      parts.push(part);
      if (at < 0) return;
      const whole = Buffer.concat(parts).toString("utf8"), long = size > LONG_LINE;
      parts = [];
      size = 0;
      from = at + 1;
      if (!whole.trim()) continue;
      let m;
      try { m = JSON.parse(whole); } catch { conn.say({ t: "no", error: "not JSON" }); continue; }
      // What comes after a hello waits until that has been dealt with.
      const done = (m?.t === "hello" ? take(m) : greeted.then(() => take(m))).catch((e) => conn.say({ t: "no", to: line(m?.t, 40), error: e.said || e.status ? e.message : "that didn't work" }));
      if (m?.t === "hello") greeted = done;
      if (!long) continue;
      socket.pause();
      done.then(() => core.shown.kept()).then(() => socket.resume());
    }
  }

  socket.setTimeout(0);
  socket.on("error", () => {});
  socket.on("end", () => socket.end()); // the other side hung up
  socket.on("close", () => mine()?.driver.detach(conn));
  socket.on("data", read);
  if (head?.length) read(head);
}
