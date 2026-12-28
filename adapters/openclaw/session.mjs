// One session of OpenClaw, followed for the daemon: what `Share` (lib/harness/client.mjs) asks for and has to be told.
//
// Events only say that something has changed. What it is now is asked of OpenClaw's history of the session, which goes on from where it
// was read last. So an event that was missed, or came twice, leaves nothing wrong for longer than until the next one.
import fs from "node:fs";
import { onFile } from "../../lib/paths.mjs";
import { told } from "../../lib/pictures.mjs";
import { Gateway } from "./gateway.mjs";
import { plain } from "./plugin/index.js";
import { answers, approval, callIn, cut, files, latest, nameOf, questions, readable, records, saidIn, shortened, textIdOf, textOf, thought, thoughtIdOf, thoughtIn, timeOf, visible, workOf } from "./records.mjs";

const TIMES = {
  soon: 25, // events come in bunches
  growing: 300, // how often a reply that is still being written is passed on
  report: 1500, // how long after a subagent's end its report may start another run
  look: 5000, // how often to look while it works and nothing is heard
  ending: 200, // … once a run is over, but OpenClaw still counts it as active
  rest: 10e3, // … and while nothing runs: that is when somebody can rewind the conversation, and OpenClaw doesn't say so
  unseen: 3000, // how long after that a message from a phone may have been written to what was there before
  retry: 1000, // how long until the gateway is tried again
  away: 120e3, // how long it can be gone, as for an update, until the session counts as ended
  closed: 10e3, // how long nobody has OpenClaw open at the computer until the phone is told
  missing: 30e3, // how long OpenClaw has no /slash-rc until that counts
  quiet: 24 * 3600e3, // how long a session stays shared after it was closed at the computer when nothing happens in it
};
const MESSAGES = 200; // how much of a long conversation is read
const CHARS = 25_000; // … and of one message: more than a phone sends, with the lines that can be behind it
const RECORDS = 500; // the most the daemon keeps
const SHOWN = 4000; // characters of a command that fit into a terminal

const SCOPES = ["operator.read", "operator.write", "operator.approvals", "operator.questions", "operator.admin"];
const CAPS = ["session-scoped-events", "session-scoped-stream-deltas"]; // nothing of what other sessions say
const HERE = new Set(["openclaw-tui", "openclaw-control-ui"]); // what a person at the computer has open
const ELSEWHERE = "OpenClaw asks for something that can only be answered at the computer.";
const REWOUND = "This conversation was just rewound at the computer, or switched to another version, so your message wasn't passed on. Check what is there now, and send it again if it still fits.";
const ENDS = { final: "done", aborted: "stopped", error: "failed", killed: "stopped", failed: "failed" };

// What became of a prompt that isn't open any more, if it wasn't a phone: a person at the computer answered it, it fell with its turn,
// OpenClaw stopped waiting, or it just closed.
const outcome = ({ status, reason, resolvedBy }) => {
  if (reason === "run-aborted" || resolvedBy === "run-abort") return "stopped";
  return { answered: "answered-computer", expired: "timeout" }[status] || (reason === "user" && { allowed: "allowed-computer", denied: "denied-computer" }[status]) || "computer";
};

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const gist = (m) => JSON.stringify({ ...m, __openclaw: { ...m.__openclaw, transcriptPosition: 0, seq: 0 } }); // a message, but for where it is
const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);

export class Session {
  // at: { host, port, auth, key, sid, agent, folder }, as the plugin says it. gone(): there is nothing left to follow. times: for tests.
  constructor(at, { gone = () => {}, times } = {}) {
    Object.assign(this, {
      at, gone, times: { ...TIMES, ...times }, share: null, gateway: null, asker: null, // the two connections: see attend()
      who: { sessionKey: at.key, ...(at.key === "global" ? { agentId: at.agent } : {}) }, alias: at.key, // alias: approvals have a longer name for the "global" one
      messages: [], cursor: "", revision: "", row: {}, began: "", recs: new Map(), notes: [], joined: new Map(), asks: new Map(), asked: 0, shown: new Set(), // shown: approvals that the terminal has a line about
      sent: new Map(), posting: Promise.resolve(), // sent: messages from phones that OpenClaw has taken, by the name they have there
      works: new Set(), ends: new Map(), ended: new Set(), // the runs that the model has a part in, how they ended, and which ended a turn
      busy: false, running: false, run: "", since: 0, helped: 0, rewound: 0, soon: null, again: null, // run: the one that is on, or was last; since: when the turn began that is on
      thought: null, draft: null, grown: 0, growing: null, // the thought that came last, and the reply that is being written: see grow()
      heard: Date.now(), closed: 0, closing: null, terminals: false, missing: null, timer: null, done: false, last: null,
    });
  }

  // What Share asks for.
  get handlers() {
    return {
      conversation: () => latest([...this.recs.values()]),
      working: () => this.busy,
      prompts: () => [...this.asks.values()].map((a) => a.prompt),
      message: (m) => this.message(m),
      answer: (id, a) => this.answer(id, a),
      stop: () => this.stop(),
      off: () => this.finish(),
    };
  }

  // OpenClaw has no name for a session that somebody just began in the terminal. What it began with is one.
  get about() {
    const { label, derivedTitle, displayName, isMain, cwd } = this.row, { agent, folder } = this.at;
    const main = isMain && `Main session${agent && agent !== "main" ? ` of ${agent}` : ""}`;
    return { title: label || derivedTitle || main || displayName || this.began || "Session", cwd: cwd || folder || "" };
  }

  // Follows it from now on. Resolves once everything so far is known.
  start() {
    return new Promise((resolve, reject) => { this.follow(resolve).catch(reject); });
  }

  async follow(ready) {
    for (let known = false, away = 0; !this.done; await sleep(this.times.retry)) {
      try {
        const event = (name, payload) => this.take(name, payload || {});
        this.gateway = await Gateway.open(this.at, { scopes: SCOPES, caps: [...CAPS, "tool-events"], event });
        await this.inTurn(() => this.load());
        if (known) this.check().catch(() => {});
        [known, away] = [true, 0];
        ready();
        await this.gateway.closed;
      } catch (e) {
        if (this.done) return;
        if (!known) throw e.said ? new Error(`OpenClaw's gateway doesn't let slash-rc follow this session: ${e.message}`) : e;
        if (e.said && /unauthorized|AUTH/i.test(`${e.code} ${e.message}`)) return this.end("OpenClaw's gateway has another token or password now");
        this.gateway?.close();
      }
      away ||= Date.now();
      if (Date.now() - away > this.times.away) return this.end("OpenClaw's gateway stopped");
    }
  }

  // One thing after the other, so that nothing is decided on what was true a moment ago.
  inTurn(work) {
    return (this.last = Promise.resolve(this.last).then(work, work));
  }

  call(method, params) {
    return this.gateway.call(method, params);
  }

  finish() {
    if (this.done) return;
    this.done = true;
    clearInterval(this.timer);
    for (const t of ["soon", "again", "growing", "closing", "missing"]) clearTimeout(this[t]);
    this.leave();
    this.gateway?.close();
    this.gone();
  }

  end(why) {
    this.share?.end(why);
    this.finish();
  }

  // ---- following

  // How things stand: at the start, and whenever the connection is new.
  async load() {
    const { approvalReplay } = await this.call("sessions.messages.subscribe", { key: this.at.key, ...(this.who.agentId ? { agentId: this.who.agentId } : {}), includeApprovals: true });
    this.alias = approvalReplay?.sessionKey || this.at.key;
    Object.assign(this, { cursor: "", thought: null });
    await this.look();
    this.present(this.gateway.hello.snapshot?.presence);
    const { questions: asked = [] } = await this.call("question.list").catch(() => ({}));
    const open = new Set([...(approvalReplay?.approvals || []), ...asked].map((p) => p.id));
    for (const a of [...this.asks.values()]) if (!open.has(a.id)) this.close(a.id, "computer");
    for (const a of approvalReplay?.approvals || []) await this.approval(a).catch(() => {});
    for (const q of asked) await this.question(q).catch(() => {});
  }

  take(event, p) {
    if (event === "presence") return this.present(p.presence);
    if (event === "plugins.changed") return this.check().catch(() => {});
    if (event === "question.resolved") return this.inTurn(() => this.close(p.id, outcome(p)));
    if (![this.at.key, this.alias].includes(p.sessionKey) || (this.who.agentId && p.agentId && p.agentId !== this.who.agentId)) return; // another session's
    this.heard = Date.now();
    switch (event) {
      case "socket.drain":
        return this.end(p.reason === "delete" ? "the session was deleted" : "the conversation was cleared");
      case "session.approval":
        return this.inTurn(() => (p.phase === "pending" ? this.approval(p.approval, p.sourceSessionKey) : p.phase === "terminal" && this.close(p.approval.id, outcome(p.approval)))).catch(() => {});
      case "question.requested":
        return this.inTurn(() => this.question(p)).catch(() => {});
      case "agent":
        this.works.add(p.runId);
        this.attend(); // a quick model can ask before the next look is done
        if (p.stream === "thinking") this.thought = { run: p.runId, text: readable(p.data?.text) }; // all of it so far, and nothing once the history has it
        if (!["lifecycle", "item"].includes(p.stream)) return;
        break;
      case "chat":
        if (p.state === "delta") return this.grow(p);
        if (p.retry) this.note(`${p.runId}/again`, `OpenClaw gets no answer from its model (${p.retry.reason.replaceAll("_", " ")}). It keeps trying for a while.`);
        if (p.state === "status") this.works.add(p.runId);
        else this.ends.set(p.runId, ENDS[p.state]);
    }
    this.changed();
  }

  // Looks again in a moment.
  changed(ms = this.times.soon) {
    if (this.done) return;
    if (ms === this.times.soon) return (this.soon ||= setTimeout(() => { this.soon = null; this.inTurn(() => this.look()).catch(() => this.changed(this.times.look)); }, ms));
    clearTimeout(this.again);
    this.again = setTimeout(() => { this.changed(); }, ms);
  }

  // Reads on, or everything again if OpenClaw says so. It has another revision when it was cleared, rewound, or switched to another version.
  async look() {
    const h = await this.call("chat.history", { ...this.who, maxChars: CHARS, ...(this.cursor ? { cursor: this.cursor } : { limit: MESSAGES }) });
    if (this.done) return;
    const row = h.sessionInfo || {}, { lifecycleRevision: revision = "" } = row, before = this.about, another = !!this.revision && !!revision && revision !== this.revision;
    if (h.kind === "reset" || (another && this.cursor)) {
      if (!this.cursor) throw new Error("OpenClaw's history makes no sense");
      this.cursor = "";
      return this.look();
    }
    // The same object for the same message, so that an unchanged record is easy to tell.
    const known = new Map(this.messages.map((m) => [m.__openclaw?.id, m])), kept = (m) => { const k = known.get(m.__openclaw?.id); return k && gist(k) === gist(m) ? k : m; };
    const fresh = this.cursor ? h.messages.map((m) => m.message) : h.messages.map(kept);
    if (another && !this.rewind(fresh)) return this.end("the conversation was cleared");
    Object.assign(this, { row, revision: revision || this.revision, messages: this.cursor ? [...this.messages, ...fresh].slice(-2 * MESSAGES) : fresh, cursor: h.deltaCursor });
    for (const m of fresh) if (workOf(m)) this.works.add(workOf(m));
    // One that was waiting can be dropped, by /stop in the terminal for example.
    for (const { runId, state } of h.pendingInputs?.items || []) if (state === "cancelled" && this.sent.has(runId)) {
      this.share?.say({ t: "took", failed: [this.sent.get(runId)] });
      this.sent.delete(runId);
    }
    this.began ||= textOf(this.messages.find((m) => workOf(m) && textOf(m.content).trim())?.content).trim().split("\n")[0].replace(/^(.{59}).{2,}/u, "$1…");
    if (!same(before, this.about)) this.share?.about(this.about);
    this.stand(row, h.inFlightRun);
  }

  // It goes on with these messages, if any of them is from before. None of those is news. What was said about the part that is gone goes too.
  // An earlier /reset leaves an entry, which isn't a message.
  rewind(messages) {
    const last = timeOf(this.messages.at(-1)), old = messages.filter((m) => timeOf(m) <= last && m.__openclaw?.kind !== "reset"), gone = this.messages.find((m) => !messages.includes(m));
    if (!old.length) return false;
    this.ended.add(records(old, { joined: this.joined }).run);
    if (gone) this.notes = this.notes.filter((n) => Date.parse(n.ts) < timeOf(gone));
    Object.assign(this, { draft: null, rewound: Date.now() });
    return true;
  }

  // Whether it works, and what is new. A command like /status is a run for OpenClaw too, and so is /slash-rc: only runs that the model
  // has a part in count.
  stand({ hasActiveRun, activeRunIds: ids, hasActiveSubagentRun, status }, now) {
    if (now?.text) this.works.add(now.runId);
    if (ids?.length > 1 && !ids.some((id) => this.works.has(id))) for (const id of ids) this.works.add(id);
    const running = !!hasActiveRun && (!ids || ids.some((id) => this.works.has(id))), was = this.busy;
    if (running) this.run = now?.runId || ids?.find((id) => this.works.has(id)) || this.run; // one that is ending has no name any more
    this.helped = hasActiveSubagentRun ? Date.now() : running ? 0 : this.helped;
    // Subagents are part of the turn, and what one of them reports starts another run a moment after it has ended. But a turn that a
    // person stopped is over, whatever they still do.
    const helped = this.ends.get(this.run) !== "stopped" && (!!hasActiveSubagentRun || (was && Date.now() - this.helped < this.times.report));
    Object.assign(this, { running, busy: running || helped });
    if (this.busy && !was) this.share?.turn("began");
    this.write(running && now);
    const run = this.show(was || this.busy);
    if (this.busy) {
      this.attend();
      return this.changed(!running ? this.times.report : this.ends.has(this.run) ? this.times.ending : this.times.look);
    }
    this.changed(this.times.rest);
    this.leave();
    const quick = !was && !!run && !this.ended.has(run); // it began and ended since the last look
    this.ended.add(run);
    if (quick) {
      this.run = run;
      this.share?.turn("began");
    } else if (!was) return;
    this.share?.turn(this.ends.get(this.run) || ENDS[status] || "done");
  }

  // All records as they are now, and the latest run of the model's. Only what is new or different goes out, unless something before it
  // has changed. `going`: the daemon hasn't heard of the turn's end yet.
  show(going) {
    const recs = records(this.messages, { ends: this.ends, ended: this.ended, joined: this.joined, busy: this.busy, going: this.running ? this.run : "", helped: !!this.row.hasActiveSubagentRun, sees: (run) => this.sees(run) });
    this.since = recs.since;
    for (const n of this.notes) recs.splice(recs.findLastIndex((r) => r.ts <= n.ts) + 1, 0, n);
    if (this.draft?.text) recs.splice(recs.findLastIndex((r) => r.id !== `${this.draft.run}/end`) + 1, 0, ...this.half());
    const now = new Map(recs.slice(-RECORDS).map((r) => [r.id, r])), ids = [...now.keys()], had = [...this.recs.keys()];
    const from = Math.max(0, had.indexOf(ids[0])), on = had.slice(from).every((id, i) => id === ids[i]), before = this.recs;
    this.recs = now;
    if (on) for (const r of now.values()) { const b = before.get(r.id); if (!b || !same(b, r)) this.share?.put(r); }
    else if (this.share?.shared) {
      this.share.say({ t: "all", recs: this.handlers.conversation() });
      if (going) this.share.turn("began"); // the daemon takes it that nothing runs, until it hears otherwise
    }
    return recs.run;
  }

  // Which thoughts somebody gets to see is what OpenClaw has /reasoning for: all of them, those of the run that is going on, or none, which
  // is how it comes. Its dashboard goes by the same.
  sees(run) {
    const level = this.row.reasoningLevel ?? this.row.reasoningDefault;
    return level === "on" || (level === "stream" && this.running && run === this.run);
  }

  // ---- a reply that is still being written: `draft` is the nth thing said in its run

  // OpenClaw sends what is added, and at times all of it again: at the end that is nothing, because the reply is in the history then.
  grow({ runId: run, message, deltaText = "", replace }) {
    this.works.add(run);
    const all = message ? textOf(message.content) : replace ? deltaText : null, { draft } = this, mine = draft?.run === run;
    if (all !== null || mine) this.draft = { ...(mine && draft.text ? draft : this.begun(run)), text: all ?? draft.text + deltaText };
    if (!this.draft?.text) return this.changed();
    this.growing ||= setTimeout(() => {
      this.growing = null;
      this.inTurn(() => { if (this.draft?.text && !this.soon && this.busy) for (const rec of this.half()) this.keep(rec); });
    }, Math.max(0, this.grown + this.times.growing - Date.now()));
  }

  // What comes before the first word is a whole thought. With a call after it, the history has it at once, but a reply can take a while.
  begun(run) {
    return { run, ...this.next(run), thought: this.thought?.run === run && this.thought.text, ts: new Date().toISOString() };
  }

  // Which text of a run's comes next, and which thought: those before are in the history.
  next(run) {
    return { n: saidIn(this.messages, run), t: thoughtIn(this.messages, run) };
  }

  // `now` is what OpenClaw says is being written. A reply that was cut off gets into the history a little later: it stays until then.
  write(now) {
    const { draft } = this, stored = draft && saidIn(this.messages, draft.run) > draft.n;
    if (draft && now?.runId === draft.run && now.text) Object.assign(draft, this.next(draft.run));
    else if (now?.text) this.draft = { ...this.begun(now.runId), text: now.text };
    else if (stored || this.ends.get(draft?.run) !== "stopped") this.draft = null;
  }

  half() {
    const { run, n, t, thought: before, text, ts } = this.draft, id = textIdOf(run, n);
    return [...(before && this.sees(run) ? [thought(thoughtIdOf(run, t), before, ts)] : []), { kind: "assistant", id, text: cut(text), ts: this.recs.get(id)?.ts || ts }];
  }

  keep(rec) {
    const had = this.recs.get(rec.id);
    if (had && same(had, rec)) return;
    this.grown = Date.now();
    this.recs.set(rec.id, rec);
    this.share?.put(rec);
  }

  note(id, text) {
    if (this.notes.some((n) => n.id === id)) return;
    const rec = { kind: "note", id, text, ts: new Date().toISOString() };
    this.notes.push(rec);
    this.recs.set(id, rec);
    this.share?.put(rec);
  }

  // ---- prompts: this session's and its subagents'

  // OpenClaw only asks whether a command may run while somebody is there to answer, and its terminal doesn't count as that: without
  // anybody it refuses at once. So a second connection says that somebody is, for as long as this session works. It is another one
  // because it gets to hear of everything that any session asks: of that, only elsewhere() reads anything.
  attend() {
    if (!this.share?.shared || this.asker || this.done) return this.asker;
    const event = (name, p) => { if (name === "exec.approval.requested") this.elsewhere(p).catch(() => {}); };
    const asker = Gateway.open(this.at, { scopes: ["operator.admin"], caps: [...CAPS, "approvals"], event });
    const gone = () => { if (this.asker === asker) this.asker = null; };
    asker.then((g) => g.closed.then(gone), gone);
    return (this.asker = asker);
  }

  leave() {
    this.asker?.then((g) => g.close(), () => {});
    this.asker = null;
  }

  // Where a request comes from: `rows` are the subagents up to the session that a person talks to, and `ours` says whether that is this
  // one. OpenClaw also passes on here what a session asks that was only begun from this one in its dashboard: that is another conversation.
  async above(key) {
    const rows = [], ours = () => [this.at.key, this.alias].includes(key);
    for (; key && !ours() && rows.length < 9; key = rows.at(-1)?.spawnedBy) rows.push((await this.call("sessions.describe", { key })).session);
    return { rows, ours: ours() };
  }

  async approval(a, source) {
    const { id, presentation } = a, { kind } = presentation;
    if (this.find(id) || this.recs.has(id)) return;
    const { request } = ["exec", "plugin"].includes(kind) ? (await this.call(`${kind}.approval.list`)).find((p) => p.id === id) || {} : { request: null };
    if (request === undefined) return; // it has been answered since
    const { rows, ours } = await this.above(request?.sessionKey || source || this.at.key), mine = !rows.length; // or a subagent's
    if (!ours) return;
    const { reviewEvidence } = shortened(presentation) ? await this.call("approval.get", { id, includeReviewEvidence: true }) : {};
    if (mine) await this.look(); // the call is part of the conversation before anybody decides on it
    const { call, rec } = mine ? callIn(this.messages, request?.runId, request?.toolCallId) : {}, prompt = await approval(a, request, call, reviewEvidence, this.about.cwd);
    if (!prompt) return this.note(id, ELSEWHERE);
    this.open({
      id, call: rec, of: a, prompt: { ...prompt, cwd: request.cwd || this.about.cwd, agent: mine ? "" : rows[0].label || "subagent", agentOnly: !mine },
      reply: async ({ how }) => {
        // A person's No also ends the turn, or the subagent that asked. That goes first, and takes the prompt with it: refused alone,
        // the model would go on at once.
        const ended = how === "denied" && this.abort(mine ? this.who : { sessionKey: request.sessionKey }, request.runId).then(() => true, () => false);
        const { applied, approval: now } = await this.call("approval.resolve", { id, kind, decision: how === "allowed" ? "allow-once" : "deny" });
        return applied || ((await ended) && now.status === "cancelled") ? "applied" : outcome(now);
      },
    });
    if (kind === "exec" && this.at.client === "openclaw-tui") await this.tell(id, prompt);
  }

  // Its other sessions wait, too, while attend() says that somebody is there, where OpenClaw would have refused at once. So whoever sits
  // at one gets the same line there. Nothing of it goes to the daemon, and so none to a phone.
  async elsewhere({ id, request }) {
    // A chat app's or a scheduled job's has no terminal, and the dashboard shows a dialog of its own.
    if (request.turnSourceChannel !== "webchat" || !this.terminals) return;
    const { rows, ours } = await this.above(request.sessionKey), at = rows.at(-1);
    if (ours || !at || fs.existsSync(onFile(at.sessionId))) return; // that is for approval(), here or for the other session that is shared
    const { approval: a } = await this.call("approval.get", { id }), prompt = a.status === "pending" && await approval(a, request);
    if (prompt) await this.tell(id, prompt, { sessionKey: at.key });
  }

  // OpenClaw's terminal shows nothing of a command that waits for an answer. This is a line for it that the model never gets, with all
  // of the request: nobody should allow what they can't see. Only the command can have several lines, in a frame of its own: what else
  // the model says there, in its title for one, could look like more of slash-rc's own words. When the terminal reads the history anew, it
  // shows all lines like this once more at the end, answered or not: hence the time.
  async tell(id, { input: { command, ...rest }, notes }, who = this.who) {
    if (this.shown.has(id)) return;
    this.shown.add(id);
    const more = [...notes.map((n) => n.replace(/\s*\n\s*/g, " ")), ...Object.entries(rest).map(([name, v]) => `${name}: ${typeof v === "string" ? v : JSON.stringify(v)}`)].map((l) => plain(visible(l)));
    const what = visible(command || "", "\n"), fence = "`".repeat(Math.max(2, ...(what.match(/`+/g) || []).map((m) => m.length)) + 1);
    const here = who === this.who, asks = `${clock(Date.now())}: OpenClaw asks whether it may run`, answer = `/approve ${id.slice(0, 8)} allow-once (or: deny)`;
    const message = !what || [what, ...more].join("\n").length > SHOWN
      ? `${asks} a command that is too long to show here. Read it ${here ? "on your phone or " : ""}in the dashboard.`
      : [`${asks} this:\n\n${fence}\n${what}\n${fence}`, ...(more.length ? [more.join("  \n")] : []), here ? `Answer on your phone, or type here: ${answer}` : `Type here to answer: ${answer}. This session isn't on your phone.`].join("\n\n");
    await this.call("chat.inject", { ...who, label: "slash-rc", message }).catch(() => {});
  }

  // While a turn runs, what /slash-rc answers comes as a side result (see plugin/index.js), and OpenClaw's dashboard shows none.
  async line(lines) {
    if (this.at.client !== "openclaw-control-ui") return;
    const gateway = this.gateway || (await Gateway.open(this.at, { scopes: ["operator.admin"], caps: [] }).catch(() => null));
    await gateway?.call("chat.inject", { ...this.who, label: "slash-rc", message: lines.map(plain).join("\n\n") }).catch(() => {});
    if (gateway !== this.gateway) gateway?.close();
  }

  async question(q) {
    if (q.sessionKey !== this.at.key || this.find(q.id) || this.recs.has(q.id)) return;
    await this.look();
    const prompt = questions(q);
    if (!prompt) return this.note(q.id, ELSEWHERE);
    const part = this.messages.findLast((m) => m.role === "assistant" && m.__openclaw?.runId === q.runId)?.content?.findLast?.((c) => c.type === "toolCall");
    this.open({
      id: q.id, call: part && callIn(this.messages, q.runId, part.id).rec, of: q, prompt: { ...prompt, agent: "" },
      reply: ({ choices }) => this.call("question.resolve", { id: q.id, answers: answers(q, choices) }).then(() => "applied"),
    });
  }

  find(id) {
    return [...this.asks.values()].find((a) => a.id === id);
  }

  // The daemon wants an id only once, and a prompt can come back: see answer(). `of` says how long OpenClaw waits. A phone has a second
  // more, so that it hears from OpenClaw how it ended.
  open(ask) {
    const { createdAtMs: from, expiresAtMs: to } = ask.of;
    ask.after = (to - from) / 1000;
    Object.assign(ask.prompt, { id: `${ask.id}.${++this.asked}`, ...(to ? { until: new Date(to + 1000).toISOString() } : {}) });
    this.asks.set(ask.prompt.id, ask);
    this.share?.ask(ask.prompt);
  }

  // OpenClaw says that a prompt isn't open any more. If a phone's answer is on its way there, answer() finds out whose it was.
  close(id, how) {
    const ask = this.find(id);
    if (ask) ask.how = how;
    if (ask && !ask.answering) this.settle(ask, ask.stopped ? "applied" : how);
  }

  settle(ask, how) {
    this.asks.delete(ask.prompt.id);
    this.share?.settled(ask.prompt.id, how, ask.call, ask.after);
  }

  // Nothing is allowed by anything but a person's "allowed" for this very prompt.
  async answer(id, choice) {
    const ask = this.asks.get(id);
    if (ask && choice.how === "stopped") ask.stopped = true; // it goes with the turn: see stop()
    if (!ask || ask.answering || !["allowed", "denied", "answered"].includes(choice.how)) return; // "none": it stays open at the computer
    ask.answering = ask.reply(choice).then((how) => this.settle(ask, how), async () => {
      // Either somebody at the computer was faster, or it didn't get through. If it is still open, the phone gets it again.
      await sleep(ask.how ? 0 : 500);
      this.settle(ask, ask.how || "computer");
      if (!ask.how) await this.inTurn(() => this.load()).catch(() => {});
    });
    await ask.answering;
  }

  // Ends one run, as Esc does in OpenClaw's terminal: with its commands, and with the subagents that this run sent for. Subagents of
  // earlier runs go on, and a message that was waiting gets its turn.
  abort(who, run) {
    return this.call("chat.abort", { ...who, ...(run ? { runId: run } : { preserveSideRuns: true }) });
  }

  async stop() {
    await this.inTurn(() => this.look());
    if (this.running) await this.abort(this.who, this.run);
    else if (this.busy) this.note(`stop.${Date.now()}`, "A subagent is still working, and Stop leaves it alone. In OpenClaw's terminal, /stop ends those too.");
    if (this.busy) this.ends.set(this.run, "stopped");
    for (const a of [...this.asks.values()].filter((x) => x.stopped)) this.settle(a, "applied");
    this.inTurn(() => this.load()).catch(() => {}); // if OpenClaw still asks something, the phone hears of it again
    return "now";
  }

  // ---- what a phone sends

  // One after the other: of two that get there at the same moment, OpenClaw loses both.
  message(m) {
    const sent = this.posting.then(() => this.post(m));
    this.posting = sent.catch(() => {});
    return sent.then((known) => (known ? undefined : new Promise(() => {})));
  }

  // It never counts as a command there. OpenClaw runs the same name only once. If there is no answer, nobody knows whether it has it,
  // and the phone says so, until it turns up in the conversation.
  //
  // It was written to what the phone had on screen, and doesn't run if that has been rewound. For a message that begins a turn OpenClaw
  // makes sure of it itself: it is told what has to be in the conversation still. While a turn runs, nobody can rewind it.
  //
  // Its pictures go along as files. If they are too large for that, or OpenClaw's settings don't allow any, there is a line with the path for each.
  async post({ id, text, pictures = [] }) {
    const name = nameOf(id), late = () => { this.note(`${name}/late`, REWOUND); throw new Error(REWOUND); };
    await this.attend()?.catch(() => {});
    await this.inTurn(() => this.look());
    if (Date.now() - this.rewound < this.times.unseen) late();
    const { hasActiveRun, effectiveQueueMode: queueMode = "steer", activeLeafEntryId: last } = this.row;
    const along = files(pictures, this.gateway.hello.policy), send = (attachments) => this.call("chat.send", {
      ...this.who, expectedSessionId: this.at.sid, message: attachments ? text : told(text, pictures.map((p) => p.path)), ...(attachments?.length ? { attachments } : {}), idempotencyKey: name,
      ...(hasActiveRun || !last ? { queueMode } : { expectedLeafEntryId: last }), suppressCommandInterpretation: true,
    });
    this.sent.set(name, id);
    try {
      const { runId } = await send(along).catch((e) => { if (e.details?.code === "UPLOADS_DISABLED") return send(null); throw e; });
      if (runId) this.works.add(runId);
      this.changed();
      return true;
    } catch (e) {
      if (e.details?.reason === "active-leaf-changed") await this.inTurn(() => this.look()).then(late, late);
      if (e.said || e.unsent) throw e;
      return false;
    }
  }

  // ---- what is open at the computer

  // The session lives in OpenClaw's gateway, so closing the terminal or the dashboard doesn't end it.
  present(list) {
    if (!Array.isArray(list)) return;
    const open = list.filter((p) => HERE.has(p.clientId) && p.reason !== "disconnect").map((p) => p.clientId);
    this.terminals = open.includes("openclaw-tui");
    if (open.length) {
      clearTimeout(this.closing);
      [this.closing, this.closed] = [null, 0];
    } else this.closing ||= setTimeout(() => {
      this.closed = Date.now();
      this.note("closed", "OpenClaw was closed at the computer. Its gateway keeps the session, so it goes on, and you can go on using it from here.");
    }, this.times.closed);
  }

  // Once OpenClaw has no /slash-rc any more, nobody at the computer could turn this off there. It has to be missing twice, because a
  // gateway that has only just started doesn't know its plugins yet.
  async check(again = false) {
    const { commands } = await this.call("commands.list");
    if (this.done || commands.some((c) => c.name === "slash-rc")) return;
    if (again) return this.end("slash-rc was taken out of OpenClaw");
    clearTimeout(this.missing);
    this.missing = setTimeout(() => { this.check(true).catch(() => {}); }, this.times.missing);
  }

  // Shared from now on.
  watch() {
    if (this.busy) this.attend();
    this.timer = setInterval(() => { if (this.closed && Date.now() - Math.max(this.closed, this.heard) > this.times.quiet) this.end("nothing happened in it for a day"); }, 60e3);
  }
}
