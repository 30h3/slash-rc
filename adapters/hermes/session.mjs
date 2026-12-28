// One session of Hermes, followed for the daemon: what `Share` (lib/harness/client.mjs) asks for and has to be told.
//
// Hermes gives a client the whole conversation when it opens a session, and from then on tells it what happens, in order. If that has a
// hole, or the connection was lost, this begins again with the whole conversation.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { pathNotes } from "../../lib/pathnotes.mjs";
import { told } from "../../lib/pictures.mjs";
import { NEWS, ROOM, allow, asksFor, call, failure, files, iso, keep, latest, line, meant, message, noted, permission, phones, questions, records, reply, requests, result, split, submission, thought, toolOf, turn, unfinished } from "./records.mjs";

// The version of plugin/ that belongs to this. An update of slash-rc changes both, but Hermes' gateway keeps the plugin that it has loaded,
// and starts the newest one of this.
export const PLUGIN = 1;

const GROWING_MS = 300; // how often a reply that is still being written is passed on
const LOOK_MS = 1500; // how often it looks for what was typed into a running turn, while something happens in it: see look()
const AWAY_MS = 60e3; // how long the gateway can be gone, as for an update, until the session counts as ended
const OFF_MS = 5000; // how long the plugin can be off: `slash-rc install hermes` turns it off and on, which took a second, when this was written
const QUIET_MS = 24 * 3600e3; // how long a session stays shared when nobody has it open and nothing happens in it
const REPORT_MS = 5000; // how long Hermes can take to tell the model what a subagent did: about a second, when this was written
const KNOWN_MS = 1000; // how long the plugin can take to hear of a request, or of its end: a few milliseconds, when this was written
const LATE_MS = 100; // how long after its time is over this asks what became of a request
const BACK_MS = 3000; // how long Hermes can take to take a request back when what asked was stopped: at most a second, when this was written
const TRY_MS = 20e3; // how long a message is sent again and again: longer than a gateway needs to start
const SOON_MS = 200; // how soon it looks or asks again where that is a matter of moments
const BEGINS_MS = 5000; // how long a turn can take to begin, and until it can be told something: a second at most, when this was written
const RECORDS = 500; // the most the daemon keeps
const MANY = 1000; // files in one patch: where these lead is looked up

const CHOICE = { allowed: "once", "allowed-session": "session", denied: "deny" };
const HOW = { complete: "done", interrupted: "stopped", error: "failed" };
const ENDED = { once: "allowed-computer", session: "allowed-computer", always: "allowed-computer", deny: "denied-computer", cancelled: "stopped", timeout: "timeout" };
const OUTCOME = { submitted: "answered-computer", timed_out: "timeout" };
const SCRIPT = /^(?:execute_code|browser_exec)$/; // what can ask for something in the middle
const THOUGHT = /^(?:agent\.step|message\.(?:start|delta|interim|complete)|reasoning\.available|tool\.(?:start|generating))$/; // then a thought is over: see thinks()
const REPLIED = /^(?:agent\.step|message\.(?:start|complete)|tool\.start)$/; // and then all of the reply is there, or never will be
const FILES = new Set(["write_file", "patch", "read_file", "search_files"]);
const EARLY = new Set(["execution_not_ready", "stale_generation", "steer_unavailable", "session_idle"]); // a turn can't be told anything yet, or not any more
const NEVER = new Set(["unsupported_control", "unknown_method", "invalid_params", "runtime_draining", "runtime_retired"]); // nor at all: nobody has read it
const PERSONAL = { // what Hermes asks a person, besides questions
  sudo: "It needs a password.", secret: "It needs a key or something else that is secret.",
  "vault.unlock_prompt": "It needs the password of your password manager.", "vault.save_login": "It needs a login for a website.", "vault.code": "It needs a code for a login.",
};
const FAR = "This turn began away from the computer, so Hermes' ordinary terminal doesn't show this. hermes --tui does.";

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const refused = (e) => { if (!e.code) throw e; return false; }; // Hermes has said no. Without a code nobody knows what became of it

// What the paths of these files don't say by themselves, as Hermes takes them. Where there are several, each has its name in front.
async function paths(all, { cwd, home, replaces }) {
  const found = await Promise.all(all.slice(0, MANY).map(async ({ file, entry }) => {
    const at = entry ? `${path.dirname(file)}/` : file;
    const said = await pathNotes(at.replace(/^~(?=\/|$)/, () => home), { cwd, replaces, links: true });
    return entry || all.length > 1 ? said.map((n) => `${JSON.stringify(at)}: ${n}`) : said;
  }));
  return [...(all.length > MANY ? [`This names ${all.length} files. It couldn't be checked where the last ${all.length - MANY} of them lead.`] : []), ...found.flat()];
}

export class Session {
  constructor(gateway, sid, { over = () => {} } = {}) {
    Object.assign(this, {
      gateway, sid, over, share: null, about: { title: "", cwd: "" }, here: false, done: false, loads: Promise.resolve(), early: null, looking: null,
      recs: new Map(), notes: [], known: new Map(), handed: new Map(), given: new Map(), seen: new Set(), stored: new Set(), named: null, calls: new Map(), asks: new Map(), asked: 0, claimed: new Map(),
      running: false, generation: 0, waiting: [], held: false, // what Hermes works on, and what waits for its turn
      halted: new Set(), // turns, by their generation, and subagents that a phone has ended
      sent: new Map(), sending: Promise.resolve(), // messages from phones that wait in Hermes, by its own id for them; the last one of all
      into: new Map(), ends: new Map(), // those that went into a turn and don't show in it yet, and who sees to them once that is over
      agents: new Map(), reports: new Map(), // subagents at work; what they did and the model hasn't heard about yet: see expect() and info()
      shows: false, thinking: null, thoughts: 0, loose: [], broken: new Set(), // whether Hermes shows what the model thinks, and what it thinks now; how many thoughts there were, which of them to compare with what Hermes keeps, and which it doesn't keep: see thinks()
      reply: null, grown: 0, began: 0, last: null, how: null, busy: false, // the turn, the line at the end of the last one, and how a phone sees it: see rest()
      heard: Date.now(), closed: 0, open: false, patience: 0, timer: null,
    });
  }

  // What Share asks for.
  get handlers() {
    return {
      conversation: () => latest([...this.recs.values()]),
      working: () => this.busy,
      prompts: () => [...this.asks.values()].flatMap((a) => a.prompt || []),
      message: (m) => this.message(m),
      answer: (id, a) => this.answer(id, a),
      stop: () => this.stop(),
      off: () => this.finish(),
    };
  }

  // ---- the connection to Hermes

  async start() {
    await this.gateway.open({ event: (e) => this.event(e), request: (r) => this.request(r), closed: () => { if (this.here) this.lost(); } });
    await this.knows(); // that gateway may have been started again, with another version of the plugin
    await this.load();
    this.here = true;
    this.timer ??= setInterval(() => this.quiet(), 60e3);
  }

  // The gateway may be back in a moment, after an update for example. Then it has the session as it was.
  async lost() {
    Object.assign(this, { here: false, how: null });
    this.thinks("message.start", {}, true); // whatever comes next, what the model thought then may be over
    for (const since = Date.now(); !this.done && Date.now() - since < AWAY_MS;) {
      await sleep(1000);
      try { return await this.start(); } catch (e) {
        this.gateway.close();
        if (e.reason === "not_found") return this.end("the session was deleted");
      }
    }
    this.end("Hermes' gateway stopped");
  }

  finish() {
    if (this.done) return;
    this.done = true;
    this.here = false;
    for (const t of [this.timer, this.looking, ...this.reports.values()]) clearTimeout(t);
    this.gateway.close();
    this.over();
  }

  end(why) {
    if (this.done) return;
    this.share?.end(why);
    this.finish();
  }

  // Once more from the start: something is missing, or isn't there any more. If that fails, so does the connection, and lost() goes on.
  // `other`: the last turn may not be the one any more that this has heard the end of.
  again(other = false) {
    if (other) this.how = null;
    this.loads = this.loads.then(() => this.here && this.load()).catch(() => this.gateway.ws?.close());
    return this.loads;
  }

  // Everything as it is now. What happens while the answer is on its way is looked at after it.
  async load() {
    this.early = [];
    const s = await this.gateway.call("session.resume", { session_id: this.sid }, 30e3);
    const { subagents = [] } = await this.gateway.call("subagent.list", { session_id: this.sid }).catch(() => ({}));
    await this.sees();
    const had = [...this.recs.keys()], old = (m) => m.replay_epoch === s.replay_epoch && m.seq <= s.last_sequence;
    for (const m of this.early) if (!m.method && old(m)) this.thinks(m.type, m.payload, true); // what isn't over yet isn't in there
    Object.assign(this, { running: !!s.running, generation: s.execution_generation ?? this.generation });
    this.claim(s.pending);
    const { recs: kept, named, calls, seen, began, how } = records(s.messages, { working: s.running, how: this.how, known: this.known, handed: this.handed, given: this.given });
    for (const r of kept) this.into.delete(r.msg);
    for (const m of this.into.values()) if (this.missed(m)) this.unread(m);
    const news = (r) => r.text === ROOM && this.recs.size > 0 && !this.recs.has(r.id); // `notes` has that already, from when it happened
    const recs = keep([...this.recs.values()].filter((r) => r.id !== this.reply?.id && !this.broken.has(r.id)), kept.filter((r) => !news(r))) // the reply still grows
      .filter((r) => !r.thought || this.shows || this.recs.has(r.id)); // what a phone has seen stays there
    for (const n of this.notes) recs.splice(recs.findLastIndex((r) => r.ts <= n.ts) + 1, 0, n);
    if (s.messages.at(-1)?.role === "assistant") this.thinking = null; // that reply is there already, and the rest of what happened with it comes in a moment
    for (const id of this.broken) { // it stays behind what it was behind, unless there is one now that this hadn't heard of
      const i = recs.findIndex((r) => r.id === had[had.indexOf(id) - 1]) + 1, next = recs[i];
      if (i && !recs.some((r) => r.id === id) && (!next?.thought || this.recs.has(next.id))) recs.splice(i, 0, this.recs.get(id));
    }
    const now = this.recs.get(this.thinking?.id);
    if (now) recs.push(now);
    const words = s.running ? recs.slice(recs.findLastIndex((r) => r.kind === "turn") + 1).filter((r) => r.kind === "assistant" && !r.thought).map((r) => r.text) : [];
    if (this.reply) { // what comes after the last thing that was said into it
      let rest = this.reply.text;
      for (const w of words) if (rest.trimStart().startsWith(w)) rest = rest.trimStart().slice(w.length);
      this.reply.from = this.reply.text.length - rest.length;
    }
    Object.assign(this, {
      codex: s.info?.api_mode === "codex_app_server",
      named, about: { title: s.info?.title || "", cwd: s.info?.cwd || "" }, recs: new Map(recs.slice(-RECORDS).map((r) => [r.id, r])),
      calls: new Map([...calls].map(([id, { rec, name, args }]) => [id, { rec: rec.id, name, args }])),
      seen, stored: new Set(words), began: s.running ? began || this.began : 0, last: null, loose: [],
      agents: new Map(subagents.map((a) => [a.subagent_id, { batch: a.delegation_id, alone: this.agents.get(a.subagent_id)?.alone ?? (!s.running && how === "stopped") }])),
    });
    if (!s.running) {
      this.how = how;
      const last = [...this.recs.values()].findLast((r) => r.kind === "turn");
      if (last) this.recs.set(last.id, this.last = this.ending(last));
    }
    if (this.share?.shared) {
      this.share.say({ t: "all", recs: this.handlers.conversation() });
      if (this.busy) this.share.turn("began"); // the daemon takes it that nothing runs, until it hears otherwise
      this.share.about(this.about);
    }
    const open = new Set([...(s.prompts || []).map((p) => p.prompt_id), ...(s.open_requests || []).map((r) => r.id)]);
    for (const a of [...this.asks.values()]) if (!open.has(a.key)) this.closing(a.key);
    this.info(s);
    for (const p of s.prompts || []) this.take({ type: `${p.kind || "approval"}.request`, payload: p });
    const { early } = this, asking = [...this.calls.values()].find((c) => c.name === "clarify"), since = Date.parse(this.recs.get(asking?.rec)?.ts);
    this.early = null;
    for (const m of s.open_requests || []) this.request(m, since);
    for (const m of early) if (m.method) this.request(m); else if (!old(m)) this.take(m);
  }

  event(e) {
    if (e.session_id !== this.sid) return;
    if (this.early) this.early.push(e);
    else this.take(e);
  }

  // What Hermes wants to know from its clients. Of all that, only questions can go to a phone. Passwords can't, so a phone only hears of them.
  // Nobody can refuse them: the command has been allowed by then. Without its password, and after an interrupt, too, Hermes still starts it.
  // The rest is for windows.
  // `since`: when it began to wait, which it doesn't say. NaN if nobody knows.
  request(m, since = Date.now()) {
    if (this.early) return void this.early.push(m);
    const { method, id, params: p = {} } = m, mine = p.session_id === this.sid;
    if (method === "clarify" && mine && p.questions?.length) {
      const wait = this.patience > 0 ? { deadline_at: since / 1000 + this.patience, timeout_s: this.patience } : {};
      return this.question(id, p.questions, (q, answer) => this.gateway.call("clarify.lock", { request_id: id, question_id: q.qid, answer }), wait);
    }
    this.gateway.decline(m);
    if (mine && PERSONAL[method] && !this.find(id)) this.show(this.add({ key: id, can: () => false }), { ask: "question", tool: method, unshown: true, cwd: this.about.cwd, notes: [PERSONAL[method], ...this.far] });
  }

  // What is typed at the computer while Hermes works goes into the turn that runs, and so does a message from a phone. Hermes keeps it
  // with the rest of the conversation, but doesn't tell its clients.
  look(soon = false) {
    if (soon) this.looking = clearTimeout(this.looking);
    this.looking ??= setTimeout(async () => {
      const { loose } = this;
      this.loose = [];
      try {
        const { rows } = await this.gateway.call("session.transcript", { session_id: this.sid, order: "latest", limit: 20 });
        if (rows.some((r) => r.role === "user" && this.own(r.display_metadata?.submission_id ?? r.row_id).some((id) => !this.seen.has(id)))) await this.again();
        else await this.whole(rows, loose);
      } catch { /* it comes at the end of the turn then: see completed() */ }
      this.looking = null;
      if (this.loose.length) this.look(); // it came meanwhile, and nothing may come after it
    }, soon ? SOON_MS : LOOK_MS);
  }

  // What it was that Hermes keeps under this id: see enter() and claim().
  own(id) {
    return this.given.get(id) ?? [id];
  }

  // ---- what happens

  take({ type, payload: p = {} }) {
    this.heard = Date.now();
    if (this.running) this.look();
    this.thinks(type, p);
    switch (type) {
      case "session.info": return this.info(p);
      case "session.updated": return this.updated(p);
      case "session.replay_gap":
        this.thinks("message.start", {}, true); // see lost()
        return void this.again(true);
      case "message.start": return this.started(p);
      case "message.delta": return this.grow(p);
      case "message.interim": return this.says(`a:${p.turn_id}:${p.segment}`, p.text); // words before a call
      case "message.complete": return this.completed(p);
      case "tool.start": return this.called(p);
      case "tool.complete": return this.returned(p);
      case "status.update":
        if (/retrying automatically/.test(p.text)) this.put({ kind: "note", id: `n:${this.generation}:again`, text: "Hermes gets no answer from the model, and is trying again.", ts: iso() });
        if (p.kind === "compacted") this.note(`n:room:${Date.now()}`, ROOM);
        return undefined;
      case "approval.request": return this.permission(p);
      case "clarify.request": // one question, as Hermes asks clients that don't know its forms
        return this.question(p.prompt_id, [p], (q, answer) => this.gateway.call("clarify.respond", { session_id: this.sid, execution_generation: p.execution_generation, prompt_id: p.prompt_id, answer }), p);
      case "approval.settled": case "approval.cancelled": case "clarify.settled": return this.closing(p.prompt_id);
      case "request.cancel": return this.closing(p.id, { interrupted: "stopped", timeout: "timeout" }[p.reason]);
      case "subagent.spawn_requested": case "subagent.start":
        this.agents.set(p.subagent_id, { batch: p.delegation_id });
        return this.rest();
      case "subagent.complete": {
        const { alone } = this.agents.get(p.subagent_id) || {};
        this.agents.delete(p.subagent_id);
        for (const a of this.asks.values()) if (a.who === p.subagent_id) this.closing(a.key); // Hermes doesn't always say so
        if (!alone && p.delegation_id && ![...this.agents.values()].some((a) => a.batch === p.delegation_id)) this.expect(p.delegation_id);
        return this.rest();
      }
    }
  }

  // What Hermes works on, and what waits: every message says so once more when something about it changes.
  info(p) {
    if (typeof p.title === "string") this.titled(p.title);
    if (!Array.isArray(p.pending)) return;
    Object.assign(this, { running: !!p.running, generation: p.execution_generation ?? this.generation, waiting: p.pending, held: !!p.queue_held });
    this.claim(p.pending);
    for (const m of p.pending) {
      const mine = phones(this.own(m.input_id));
      for (const id of mine) this.into.delete(id);
      if (mine.length && m.status === "queued") this.sent.set(m.admission_id, mine);
      if (m.status === "started" && !m.steering) this.said(m);
      else if (m.status === "started" && !this.handed.has(m.input_id)) this.handed.set(m.input_id, { text: m.text, ts: iso() });
    }
    for (const [id, timer] of this.reports) { // if it has come, it waits here until the turn that runs is over
      const report = p.pending.find((m) => m.automation && String(m.input_id).includes(`"${id}"`));
      if (!report && timer) continue;
      clearTimeout(timer);
      if (report?.status === "queued" && !this.held) this.reports.set(id, 0); else this.reports.delete(id);
    }
    if (p.pending.some((m) => m.status === "unknown")) this.note("n:unknown", "Hermes was restarted in the middle of a turn and doesn't know how that ended. It goes on once you say at the computer what to do about it.");
    this.rest();
  }

  // What waits stays there until somebody at the computer says what to do.
  get stuck() {
    return this.held || this.waiting.some((m) => m.status === "unknown");
  }

  // Whether Hermes works on something, or is about to.
  get works() {
    return this.running || (this.waiting.length > 0 && !this.stuck);
  }

  // Whether subagents still work for the turn, or the model hasn't heard yet what they did.
  get helped() {
    return this.reports.size > 0 || [...this.agents.values()].some((a) => !a.alone);
  }

  // For a phone, Hermes is done when nothing goes on any more: no message waits, and no subagent has anything left to do or to say. All of
  // that is known by Hermes' own ids. Only if the model never hears of one, a clock ends the wait: see expect() and unread().
  rest() {
    const works = this.works || this.helped || this.into.size > 0;
    if (works === this.busy) return;
    this.busy = works;
    if (works) return void this.share?.turn("began");
    if (this.last) this.put(this.ending(this.last));
    this.share?.turn(this.how || "done");
  }

  // The line at the end of a turn. It says whether subagents work on.
  ending(rec) {
    return { ...rec, helpers: this.helped || this.agents.size > 0 || undefined };
  }

  expect(delegation) {
    clearTimeout(this.reports.get(delegation));
    this.reports.set(delegation, setTimeout(() => { this.reports.delete(delegation); this.rest(); }, REPORT_MS));
  }

  updated({ operation, title, summary }) {
    if (operation === "rename") this.titled(title);
    else if (operation === "compress" && summary && !summary.noop && !summary.aborted) this.note(`n:room:${Date.now()}`, ROOM);
    else if (operation === "delete") this.end("the session was deleted");
    else if (["rewind", "reset", "import"].includes(operation)) this.again(true); // some of it is gone
  }

  titled(title) {
    if (!title || title === this.about.title) return;
    this.about.title = title;
    this.share?.about({ title });
  }

  // ---- the conversation

  put(rec) {
    const before = this.recs.get(rec.id);
    if (before) rec = { ...rec, ts: before.ts };
    if (JSON.stringify(before) === JSON.stringify(rec)) return;
    this.recs.set(rec.id, rec);
    if (this.recs.size > RECORDS) this.recs.delete(this.recs.keys().next().value);
    this.share?.put(rec);
  }

  // Something of slash-rc's own to say, which Hermes doesn't have.
  note(id, text) {
    if (this.recs.has(id)) return;
    const rec = { kind: "note", id, text, ts: iso() };
    this.notes.push(rec);
    this.put(rec);
  }

  // A message whose turn has come. Those that had to wait begin one turn together.
  said({ admission_id: id, input_id: submitted, text, automation, display_kind: kind }) {
    for (const own of this.own(submitted)) this.seen.add(own);
    this.sent.delete(id);
    if (automation || kind || this.recs.has(`u:${id}`) || this.known.has(submitted)) return;
    if (this.given.has(submitted)) return this.own(submitted).forEach((own) => this.put(this.known.get(own)));
    const rec = message(id, text, submitted, iso());
    this.known.set(submitted, rec);
    this.put(rec);
  }

  // Whether a person at Hermes' terminals sees what the model thinks. /reasoning is for both of them, and /verbose details for hermes --tui.
  async sees() {
    const get = (key) => this.gateway.call("config.get", { session_id: this.sid, key }).catch(() => ({}));
    const [{ value }, { config }] = await Promise.all([get("show_reasoning"), get("full")]);
    return (this.shows = value === "1" && config?.display?.sections?.thinking !== "hidden");
  }

  // What the model thinks comes in pieces, and Hermes doesn't say when that is over: something else comes then. A phone gets it at that
  // moment, as one record for each reply, also if there were words in between: Hermes keeps it like that. `missed`: what has happened is in
  // the conversation that load() has got, or nobody knows it.
  thinks(type, { text, status } = {}, missed = false) {
    if (type === "agent.step" && !missed) this.sees(); // a person can change that at any time, and it counts from the next reply on
    if (type === "reasoning.delta" || (type === "reasoning.available" && !this.thinking)) { // the second is all of it: once more, or because the model doesn't stream
      const t = this.thinking ??= { id: `h::${++this.thoughts}`, text: "" };
      t.text += text || "";
    }
    const t = this.thinking;
    if (!t || !THOUGHT.test(type) || (type === "message.complete" && !status)) return; // see completed()
    if (this.shows && !missed && t.told !== t.text && t.text.trim()) this.put(thought(t.id, t.told = t.text, iso()));
    if (!REPLIED.test(type)) return;
    this.thinking = null;
    if (!t.told) return;
    if (type === "tool.start" || status === "complete") this.loose.push(t); // Hermes has kept that reply by now
    else this.broken.add(t.id); // and this one it doesn't, or not with this
  }

  // What a phone got can be half of it and then all of it, if the connection to the model broke off in between. It can lack the end, if the
  // model doesn't stream, or the beginning, if this came to it in the middle. What Hermes keeps is right. It doesn't say which one this is,
  // but the one is always a part of the other. Short ones are a part of several, so it is the one that is nearest in length.
  async whole(rows, loose) {
    const kept = rows.map((r) => (r.reasoning || "").trim()).filter(Boolean);
    const right = loose.flatMap(({ id, text }) => {
      const heard = text.trim(), off = (k) => Math.abs(k.length - heard.length);
      const [all] = kept.filter((k) => k.includes(heard) || heard.includes(k)).sort((a, b) => off(a) - off(b)), rec = thought(id, all);
      return all && rec.text !== this.recs.get(id)?.text ? rec : [];
    });
    if (right.length && await this.sees()) for (const rec of right) if (this.recs.has(rec.id)) this.put(rec);
  }

  started({ turn_id: id, display_kind: kind, display_text: text }) {
    Object.assign(this, { reply: null, began: Date.now(), last: null, how: null });
    if (NEWS.has(kind) && text) this.put({ kind: "note", id: `n:${id}`, text, ts: iso() });
  }

  says(id, text) {
    const words = String(text ?? "").trim();
    if (id === this.reply?.id) this.reply = null;
    if (words && !this.stored.delete(words)) this.put({ kind: "assistant", id, text: words, ts: iso() });
  }

  // A reply while it is written, unless this came to it in the middle. Then it shows once it is whole.
  grow({ text, turn_id: id, segment, offset }) {
    if (!text) return;
    if (this.reply?.id !== `a:${id}:${segment}`) this.reply = { id: `a:${id}:${segment}`, text: "", at: 0, from: 0 };
    const r = this.reply;
    if (r.at !== offset) return void (r.at = -1);
    r.text += text;
    r.at += [...text].length;
    const words = r.text.slice(r.from).trim();
    if (!words || Date.now() - this.grown < GROWING_MS) return;
    this.grown = Date.now();
    this.put({ kind: "assistant", id: r.id, text: words, ts: iso() });
  }

  completed({ text, status, outcome, admission_id: id, persisted_turn: kept }) {
    if (!status) { // not a turn, but a message that waited and won't have one: it went into the running turn, or was taken back at the computer
      const failed = this.sent.get(id);
      if (outcome === "cancelled" && failed) setTimeout(() => this.share?.say({ t: "took", failed })); // after the daemon heard that it arrived
      return void this.sent.delete(id);
    }
    const interrupted = status === "interrupted";
    if (status === "error") this.put({ kind: "note", id: `n:${id}:why`, text: failure(text), ts: iso() });
    else if (!interrupted || this.reply) this.says(this.reply?.id || `a:${id}:end`, text || this.reply?.text); // if not, it is Hermes that says so
    for (const c of this.calls.values()) this.put({ ...this.recs.get(c.rec), state: "stopped" });
    this.calls.clear();
    this.how = HOW[status] || "done";
    this.put(this.last = this.ending(turn(id, { interrupted, ms: this.began && Date.now() - this.began }, iso())));
    if (interrupted) this.leave();
    if (this.into.size) this.ends.set(this.generation, interrupted ? "nobody" : phones(kept?.submission_id).length ? "phone" : "terminal"); // see unread()
    if (kept?.user_row_ids?.length > 1 || this.into.size) this.again(); // something was typed into it: see look()
  }

  called({ tool_call_id: id, name, args }) {
    if (this.calls.has(id)) return; // the conversation had it already
    const rec = this.named(id);
    this.calls.set(id, { rec, name, args });
    this.put(call(rec, name, args, iso()));
  }

  returned({ tool_call_id: id, name, args, result: text, is_error: failed }) {
    const c = this.calls.get(id);
    if (!c) return; // the same
    this.calls.delete(id);
    this.put({ ...(this.recs.get(c.rec) || call(c.rec, name, args, iso())), ...result(text, failed) });
  }

  // ---- prompts

  find(key) {
    return [...this.asks.values()].find((a) => a.key === key);
  }

  // Something to answer that has just come up. The daemon wants an id only once, and a prompt can come back: see load(). `at` is when Hermes
  // stops waiting, and `after` how long that is, in seconds.
  add(a) {
    a.id = `${a.key}.${++this.asked}`;
    this.asks.set(a.id, a);
    return a;
  }

  // `until` is a second later, so that a phone hears from Hermes how it ended.
  show(a, prompt) {
    if (!this.asks.has(a.id)) return; // it has closed meanwhile
    a.prompt = { ...prompt, id: a.id, ...(a.at ? { until: iso(a.at + 1) } : {}) };
    this.share?.ask(a.prompt);
    if (a.request && a.at) setTimeout(() => this.late(a), Math.min(a.at * 1000 - Date.now() + LATE_MS, 2 ** 31 - 1)).unref();
  }

  // What there is to say about something that only the computer can answer, if the terminal there may not show it.
  get far() {
    const all = [...this.recs.values()], first = all.slice(all.findLastIndex((r) => r.kind === "turn") + 1).find((r) => r.kind === "user");
    return first?.via === "phone" ? [FAR] : [];
  }

  // What a phone can't show. The person hears of it there all the same, and can refuse it, which ends the turn.
  unshown(a, tool = "") {
    a.can = ({ how }) => how === "denied";
    a.script ??= [...this.calls.values()].some((c) => SCRIPT.test(c.name)); // it may be one that asks: see answer()
    this.show(a, { ask: "permission", tool, input: null, unshown: true, cwd: this.about.cwd, ...a.by, notes: this.far });
  }

  // How long Hermes has waited is only said if that is certain. The clock of the ordinary terminal can be set shorter (see ended()), and a
  // question can be older than this session's share.
  settle(a, how) {
    this.asks.delete(a.id);
    const whole = a.how === "timeout" || a.at * 1000 < Date.now() + 1000;
    if (a.prompt) this.share?.settled(a.id, how, a.call, whole ? a.after : undefined);
  }

  // What slash-rc's plugin in Hermes knows about the requests for permission in this session, and the clients aren't told: see plugin/. It says
  // which version it is with that. Hermes loads its plugins again when any of them is turned on or off, and this one may have been updated by
  // then, or be the one. In both cases, what is shared ends.
  async knows() {
    for (const since = Date.now(); ; await sleep(SOON_MS)) {
      const { version, heard } = await this.gateway.call("plugin.slash-rc.heard", { session_id: this.sid }).catch((e) => { if (e.reason !== "unknown_method") throw e; return {}; });
      if (version === PLUGIN) return heard;
      if (!version && Date.now() - since < OFF_MS) continue;
      const why = version ? "slash-rc was updated in Hermes" : "slash-rc was turned off in Hermes";
      this.end(why);
      throw new Error(why);
    }
  }

  // `pick` says what is wanted of that. The plugin can hear of something a moment after this does. It keeps only the latest: what is open here
  // and older than that goes in front.
  async plugin(pick) {
    for (const since = Date.now(); ; await sleep(50)) {
      const heard = await this.knows(), has = new Set(heard.map((r) => r.id));
      const older = [...this.asks.values()].flatMap((a) => (a.request && !has.has(a.request.id) ? a.request : []));
      const found = pick(requests([...older, ...heard]));
      if (found !== undefined || Date.now() - since > KNOWN_MS) return found;
    }
  }

  // Between a Deny and the end of what it was for, Hermes can still ask for the next thing, which falls in a moment: nobody needs to hear of
  // that.
  permission(p) {
    if (this.find(p.prompt_id)) return;
    const { prompt_id, execution_generation: turn } = p, over = () => this.halted.has(turn) || this.halted.has(a.who), a = this.add({
      key: prompt_id, at: p.deadline_at, after: p.timeout_s,
      can: ({ how }) => !!CHOICE[how],
      reply: async ({ how }) => (await this.gateway.call("approval.respond", { session_id: this.sid, execution_generation: turn, prompt_id, ...allow(p, CHOICE[how]) })).status === "resolved",
      halt: () => this.halt(a, turn), again: () => this.permission(p),
    });
    this.card(a, p).then((card) => { if (!over()) this.show(a, card); }, () => {
      if (!this.gateway.ws) this.asks.delete(a.id); // without a connection, it comes again: see load()
      else if (!over()) this.unshown(a, a.request && toolOf(a.request));
    });
  }

  // The time for a request is over. Then Hermes goes on and tells its plugins, but its clients only once something else is asked, or at the
  // end of the turn.
  async late(a) {
    const how = this.asks.has(a.id) && await this.plugin(({ over }) => over[a.request.id]).catch(() => undefined);
    if (how && this.asks.has(a.id) && !a.answered) this.closing(a.key);
  }

  // The card for a request: all of the call that it is for, and whose that is. An error, if either can't be told for certain. A call that
  // runs is known here. One of a subagent, or one that only begins once it is allowed, is in the conversation.
  async card(a, p) {
    const mine = (o) => !o.joins && o.text === p.command && o.why === p.description && (this.claimed.get(o.id) ?? a.key) === a.key;
    const request = await this.plugin(({ open }) => { const [r, twin] = open.filter(mine); return twin ? undefined : r; }); // Hermes masks keys, so two can look the same
    if (!request) throw new Error("The plugin doesn't know it.");
    a.request = request;
    this.claimed.set(request.id, a.key);
    const { helper, session, call: id, tool, key } = request, agent = helper && await this.agent(session);
    if (helper) a.by = { agent: line(agent?.goal).slice(0, 80) || "subagent", agentOnly: true };
    if (helper && !agent) throw new Error("Nobody knows whose it is.");
    const runs = agent ? [] : [...this.calls].flatMap(([own, c]) => split({ ...c, id: own }));
    const open = !agent && (id ? runs.some((c) => c.id === id) : tool) ? runs : await this.unfinished(agent ? session : this.sid);
    const scripts = (agent ? open : runs).filter((c) => SCRIPT.test(c.name)), what = meant(request, open, scripts);
    Object.assign(a, { who: agent?.subagent_id, script: scripts.length > 0, call: agent ? undefined : this.calls.get(id)?.rec });
    if (!what) throw new Error("Nobody knows which call it is for.");

    const at = await this.gateway.call("plugin.slash-rc.folder", { session_id: this.sid, of: a.who || key }), cwd = at.cwd || this.about.cwd;
    const { name, args } = asksFor(p, what.call), here = (p.runs_on || "local") === "local" && FILES.has(name);
    a.look = () => paths(here ? files(args) : [], { cwd, home: at.home || os.homedir(), replaces: name === "write_file" });
    a.seen = await a.look();
    return { ...noted(permission(p, { ...what, tool }), a.seen), cwd, ...a.by };
  }

  // The calls that a conversation waits for, as the model wrote them.
  async unfinished(session) {
    const { content } = await this.gateway.call("session.export", { session_id: session });
    return unfinished(JSON.parse(content).messages);
  }

  // The subagent that a conversation belongs to.
  async agent(session) {
    const { subagents } = await this.gateway.call("subagent.list", { session_id: this.sid });
    return subagents.find((s) => session && s.child_session_id === session);
  }

  question(key, list, say, { deadline_at: at, timeout_s: after }) {
    if (this.find(key)) return;
    this.show(this.add({
      key, at, after, call: [...this.calls.values()].find((c) => c.name === "clarify")?.rec,
      can: ({ how }) => how === "answered",
      reply: async ({ choices = [] }) => {
        for (const [i, q] of list.entries()) if (!["ok", "resolved"].includes((await say(q, reply(q, choices[i]))).status)) return false;
        return true;
      },
    }), { ...questions(list), cwd: this.about.cwd, agent: "" });
  }

  // How a prompt ended that wasn't answered from a phone, or not in time. Of a request, the plugin knows. Of a question, the result of the call
  // says it, which comes right after: the ordinary terminal has a clock of its own, and closes one that ran out as if somebody had answered.
  async ended(a) {
    if (a.how) return a.how;
    if (a.request) return ENDED[await this.plugin(({ over }) => over[a.request.id]).catch(refused)] || "computer";
    for (const since = Date.now(); a.call && Date.now() - since < KNOWN_MS; await sleep(50)) {
      const { outcome } = this.recs.get(a.call) || {};
      if (outcome) return OUTCOME[outcome] || "computer";
    }
    return "computer";
  }

  // Hermes says that a prompt has closed, and maybe how.
  async closing(key, how) {
    const a = this.find(key);
    if (!a) return;
    a.how ??= how;
    if (a.answered) return void a.back?.();
    if (a.closing) return;
    a.closing = true;
    how = await this.ended(a).catch(() => "computer");
    if (this.asks.has(a.id)) this.settle(a, how);
  }

  async interrupt(turn) {
    await this.gateway.call("session.interrupt", { session_id: this.sid, execution_generation: turn });
    return !!this.halted.add(turn);
  }

  // What a Deny ends: the turn, or the subagent that asks. Several can ask for the same at once. For Hermes that is one request, and all of
  // them hear the answer, so all of them end. Whether it did: somebody at the computer may have been faster. If nobody knows who asks, it is
  // the turn.
  async halt(a, turn) {
    if (!a.request) return this.interrupt(turn).catch(refused);
    const open = await this.plugin((k) => k.open), from = open.findIndex((r) => r.id === a.request.id), first = open[from];
    const all = first ? open.slice(from).filter((r) => r === first || (r.joins && r.text === first.text && r.why === first.why)) : [];
    const end = async ({ helper, session }) => {
      if (!helper) return this.interrupt(turn);
      const { subagent_id: id } = (await this.agent(session)) || {}, { found } = id ? await this.gateway.call("subagent.interrupt", { session_id: this.sid, subagent_id: id }) : {};
      if (found) this.halted.add(id);
      return !!found;
    };
    const [ended = false] = await Promise.all(all.map((r) => end(r).catch(refused)));
    return ended;
  }

  // In Hermes, a denied command leaves the turn running, and the model could try another way. A Deny from a phone ends it. The interrupt goes
  // first, because Hermes begins nothing else after that, and the answer right behind it: what waits for that looks up only once a second, so
  // the model still reads that the user denied it. A script that asks in the middle would use the answer to go on: it only gets one if Hermes
  // doesn't take the request back.
  async answer(id, choice) {
    const a = this.asks.get(id);
    if (!a || a.answered || a.closing) return;
    if (!a.can(choice)) return; // it stays open at the computer, or falls with the turn: stop() comes next
    a.answered = true;
    let over = false;
    const back = new Promise((resolve) => { a.back = () => { over = true; resolve(true); }; });
    try {
      // Hermes looks where a link leads only once this is allowed. If that has changed since the card was made, a person has to see it first.
      if (a.look && choice.how !== "denied" && !isDeepStrictEqual(await a.look(), a.seen) && !over) return this.anew(a);
      const halted = choice.how === "denied" && await (this.halting = a.halt());
      const counted = (halted && a.script && await Promise.race([back, sleep(BACK_MS)])) || await a.reply(choice).catch(refused);
      const how = counted || halted ? "applied" : await this.ended(a); // or somebody was faster
      if (this.asks.has(id)) this.settle(a, how);
    } catch { if (this.asks.has(id)) this.settle(a, "computer"); } // the connection is gone. If it is still open then, it comes again: see load()
  }

  // The same request again, with a card of its own.
  anew(a) {
    if (!this.asks.has(a.id)) return;
    this.settle(a, "computer");
    this.note(`n:${a.id}`, "A link or a file has changed since this was asked. So the Allow didn't count, and it is asked again.");
    a.again();
  }

  // Like Ctrl+C in Hermes' terminals: it takes back what is being asked, the command doesn't run, and a message that waits gets its turn. If
  // Hermes says no, or nothing any more, a phone doesn't hear that it stops. Unless it is only that this turn is over.
  async stop() {
    if (this.running) {
      try { await (this.halting = this.interrupt(this.generation)); } catch (e) { if (e.reason !== "stale_generation") return "no"; }
    } else {
      this.how = "stopped";
      this.leave();
      this.rest();
    }
    return "now";
  }

  // Whoever stops a turn doesn't wait for its subagents. Hermes leaves them at work, and what they find begins a turn later.
  leave() {
    for (const a of this.agents.values()) a.alone = true;
    for (const t of this.reports.values()) clearTimeout(t);
    this.reports.clear();
  }

  // ---- what a phone sends

  // One after the other, as they were written. Where nobody can know whether one has arrived, this never says that it has: the phone tells.
  message({ id, text, pictures = [] }) {
    const since = Date.now(), sent = this.sending.then(() => this.enter({ id, text, pictures, since }));
    this.sending = sent.catch(() => {}).then(() => sleep(SOON_MS)); // until it shows what the first one began
    return sent.then((known) => known || new Promise(() => {}));
  }

  // Like Enter in Hermes' own terminals, as the person has set it there with /busy. Hermes reads what is said while it works at once: it
  // drops the reply that it is writing, and a command goes on in the background ("interrupt"). Or before its next step ("steer"), or as a
  // turn of its own after this one ("queue").
  async enter(m) {
    await this.halting?.catch(() => {}); // what comes after Deny or Stop isn't for the turn that this ends: see tell()
    const busy = this.works && (await this.gateway.call("config.get", { session_id: this.sid, key: "busy" }).catch(() => ({}))).value;
    if (busy && busy !== "queue") m = { ...m, text: told(m.text, m.pictures.map((p) => p.path)), pictures: [] }; // only words can go into a turn that runs
    const into = busy === "interrupt" ? await this.redirect(m) : null;
    if (into !== null) return into;
    const row = await this.submit(m);
    if (!row) return false;
    if (this.stuck) setTimeout(() => this.share?.turn("stopped")); // after the daemon heard that it arrived, and took it that a turn begins
    if (busy && busy !== "queue") this.tell(() => this.gateway.call("prompt.steer_queued", { session_id: this.sid, admission_id: row.admission_id })).catch(() => {});
    return true;
  }

  // Into the turn that runs, at once. Hermes gives it an id of its own, so it can't be sent a second time. Whether it is in: true, false if
  // nobody can know, and null if it isn't, because the turn is over, or between two steps.
  async redirect(m) {
    const { submission_id: ours, text } = submission(m.id, m.text), ask = (turn) => this.gateway.call("session.redirect", { session_id: this.sid, execution_generation: turn, text });
    this.into.set(m.id, m);
    this.known.set(ours, message(ours, text, ours, iso()));
    const r = await this.tell(() => ask(m.turn = this.generation)).catch(() => ({}));
    if (r?.submission_id) this.given.set(r.submission_id, [ours]);
    if (r?.status === "redirected") {
      m.in = true;
      if (this.missed(m)) this.again(); else this.look(true);
      return true;
    }
    this.into.delete(m.id);
    this.rest();
    if (r?.voice_stopped) return true; // it was "stop", and Hermes was reading something out
    if (r && (r.status !== "rejected" || this.codex)) return false; // with Codex, says Hermes, one that is rejected can be in all the same
    this.known.delete(ours);
    return null;
  }

  // Whether the turn is over that a message went into.
  missed(m) {
    return !!m.in && !(this.running && this.generation === m.turn);
  }

  // The turn that this went into is over and hasn't read it. If somebody has stopped that, the message is lost. If not, there were too many
  // in a row, each of which made Hermes begin its reply again, and it says that the last one comes next. The ordinary terminal sees to that
  // at once, if it is still there, but not for a turn that a phone began: that is up to this.
  unread(m) {
    const { id, text, turn } = m, next = this.ends.get(turn), lost = () => {
      if (this.done || !this.into.delete(id)) return;
      this.share?.say({ t: "took", failed: [id] });
      this.rest();
    };
    if (next === "nobody") return lost();
    if (next !== "phone") return void setTimeout(lost, BEGINS_MS).unref();
    this.known.delete(submission(id, text).submission_id);
    this.submit({ id, text, since: Date.now() }).then((row) => row || lost(), lost);
  }

  // What the terminal submits then has an id of its own, and all that was left over in it.
  claim(pending = []) {
    const left = [...this.into.values()].filter((m) => this.missed(m)).map((m) => submission(m.id, m.text));
    for (const { input_id: id, text } of pending) {
      const mine = phones(id).length ? [] : left.filter((m) => `\n${text}\n`.includes(`\n${m.text}\n`));
      if (mine.length) this.given.set(id, mine.map((m) => m.submission_id));
    }
  }

  // Tells the turn that runs something, or the one that begins as soon as that can be told anything. Null if nobody got it. One that a phone
  // has just ended isn't told any more: Hermes would take that, and the model never answers it.
  async tell(ask) {
    for (const since = Date.now(); this.works && !this.halted.has(this.generation) && Date.now() - since < BEGINS_MS; await sleep(SOON_MS)) {
      try {
        const r = await ask();
        if (r.delivered !== false) return r;
      } catch (e) {
        if (e.unsent || NEVER.has(e.reason)) return null;
        if (!EARLY.has(e.reason)) throw e;
      }
    }
    return null;
  }

  // Under the same id Hermes takes a message only once. So when no answer comes, it can be sent again, also to a gateway that was started
  // again meanwhile. Null, if nobody can know then whether it is in.
  async submit({ id, text, pictures = [], since }) {
    const batch = this.gateway.able.canonical_clarify_batch ? { clarify_batch: true } : {}; // several questions in one form, as from its own terminals
    for (let unsure = false; ;) {
      try {
        if (!this.here) throw Object.assign(new Error("Hermes' gateway isn't there."), { unsent: true });
        const attachments = await this.attach(pictures);
        return await this.gateway.call("prompt.submit", { session_id: this.sid, ...submission(id, text, pictures), ...batch, ...(attachments.length ? { attachments } : {}) });
      } catch (e) {
        if (e.code) throw e; // refused
        unsure ||= !e.unsent;
        if (this.done || Date.now() - since > TRY_MS) {
          if (!unsure) throw e;
          return null;
        }
        await sleep(1000);
      }
    }
  }

  // Hermes makes a copy of each picture, and that is what a message names. Until one does, nothing has been said: if this fails, it can be
  // done again.
  async attach(pictures) {
    const all = [];
    for (const p of pictures) {
      const made = await this.gateway.call("image.attach_bytes", { session_id: this.sid, content_base64: fs.readFileSync(p.path, "base64") }, 30e3)
        .catch((e) => { throw Object.assign(e, { unsent: true }); });
      all.push({ path: made.path, mime: made.mime });
    }
    return all;
  }

  // ---- who else has it open

  // Once a minute.
  quiet() {
    if (this.closed && Date.now() - Math.max(this.closed, this.heard) > QUIET_MS) return this.end("nothing happened in it for a day");
    this.knows().catch(() => {}); // whether it is still the same plugin
  }

  // Hermes keeps a session when its terminal is closed or goes on to another one. `n` is how many have it open, or null if that can't be
  // told, or not any more because the gateway was started again.
  others(n) {
    if (n > 0) return void Object.assign(this, { open: true, closed: 0 });
    if (this.closed) return;
    this.closed = Date.now();
    if (n === 0 && this.open) this.note(`n:closed:${this.closed}`, "The terminal was closed, or went on to another session. Hermes keeps this one, so it goes on, and you can go on using it from here.");
  }
}
