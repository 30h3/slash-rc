// A shared session: on one side a second client of Codex's server, next to the terminal; on the other the line to slash-rc's daemon.
// It lives in a small process of its own (main.mjs), which ends when sharing does.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Share, gist } from "../../lib/harness/client.mjs";
import { clip } from "../../lib/transcript.mjs";
import { AppServer, codexHome } from "./app-server.mjs";
import { FROM_PHONE, answer, cut, ending, prompt, record, refused, shown, steps, thoughts, typed } from "./translate.mjs";

export const HARNESS = { id: "codex", app: "Codex CLI", who: "Codex", command: "$slash-rc" };

const MOST_RECORDS = 500; // the daemon keeps no more
const MOST_ASK = 1e6; // of one prompt. It can't be allowed from a phone long before that
const MOST_INPUT = 1e6; // of what was typed last
const MOST_FILE = 64e6, MOST_GIVEN = 32e6; // bytes at the end of a session's own file that are looked through, and of the results that are taken from there
const LATER_MS = [50, 250, 1000, 3000]; // when a result that has just come is looked for there
const GROW_MS = 400; // how often a reply that is being written is passed on
const IMPLEMENT = "Implement the plan."; // what the terminal sends when somebody says yes to a plan

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const no = (how) => how === "denied" || how === "stopped";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

// The terminal that was typed in last, of those with Codex in them: { pid, read }, `read` being when. null if there is none, undefined
// if this computer doesn't say. A terminal that Codex opened for its model doesn't count.
export function terminal() {
  try {
    const ps = execFileSync("ps", ["-axo", "pid=,ppid=,tty=,comm="], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    const all = new Map([...ps.matchAll(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/gm)].map(([, pid, parent, tty, name]) => [pid, { pid: Number(pid), parent, tty, codex: /^codex/.test(path.basename(name)) }]));
    const server = (p) => p && (p.codex && p.tty.startsWith("?") || server(all.get(p.parent)));
    const open = [...all.values()].filter((p) => p.codex && !p.tty.startsWith("?") && !server(all.get(p.parent)));
    return open.map(({ pid, tty }) => ({ pid, read: fs.statSync(`/dev/${tty}`).atimeMs })).sort((a, b) => b.read - a.read)[0] || null;
  } catch {
    return undefined;
  }
}

// What people sent last in Codex's terminals, in any session: { session_id, ts, text }, with ts in seconds.
function sent() {
  const file = fs.openSync(path.join(codexHome(), "history.jsonl"), "r");
  try {
    const { size } = fs.fstatSync(file), end = Buffer.alloc(Math.min(size, MOST_INPUT));
    fs.readSync(file, end, 0, end.length, size - end.length);
    return end.toString("utf8").split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); // the first can be cut
  } finally {
    fs.closeSync(file);
  }
}

// What the model was given as the results of these calls, by their ids, from the end of the session's own file. The latest first, as many as there is
// room for. A line begins {"timestamp":…,"type":"response_item","payload":{"type":"function_call_output","id":…,"call_id":…
async function given(file, ids) {
  const wanted = new Set(ids), found = new Map(), f = await fs.promises.open(file, "r");
  try {
    const { size } = await f.stat(), end = Buffer.alloc(Math.min(size, MOST_FILE));
    const { bytesRead } = await f.read(end, 0, end.length, size - end.length);
    for (let to = bytesRead, room = MOST_GIVEN; to > 0 && wanted.size && room > 0;) {
      const from = end.lastIndexOf(10, to - 1) + 1, id = /"type":"function_call_output".*?"call_id":"([^"]+)"/.exec(end.toString("latin1", from, Math.min(from + 600, to)))?.[1];
      if (wanted.delete(id)) {
        room -= to - from;
        try {
          const { output } = JSON.parse(end.toString("utf8", from, to)).payload, all = typeof output === "string" ? [{ type: "input_text", text: output }] : output;
          const parts = all.map((c) => (c.type === "input_text" ? { ...c, text: c.text.replace(/^Wall time: [\d.]+ seconds\nOutput:\n?/, "") } : c)); // which Codex puts before it
          found.set(id, parts.filter((c) => c.text !== ""));
        } catch { /* its beginning isn't there, or it is something else by now */ }
      }
      to = from - 1;
    }
  } finally {
    await f.close();
  }
  return found;
}

export const PAGE = { limit: 50, sortDirection: "desc", itemsView: "full" }; // of a session's turns

export class Session {
  // terminal: the pid of the one it was shared from. ended(): sharing is over. harness: see app-session.mjs. open and line are there for the tests.
  constructor({ sid, cwd = "", version = "", terminal: pid = null, ended = () => {}, harness = HARNESS, open = AppServer.open, line, times = {} }) {
    Object.assign(this, {
      sid, cwd, version, terminal: pid, ended, open, over: false, codex: null, file: null, // the last: where Codex keeps the session
      times: { settle: 300, rejoin: 3000, watch: 3000, ...times },
      latest: null, // the id of the turn that runs, even if nothing happened in it yet: $slash-rc makes one that stays empty
      turn: null, // the same, once something did
      last: null, // how the turn before that went, until it is clear whether another one follows
      gone: null, // the id of the one that ended last
      stopped: null, // the id of the one that a phone ended last, with Stop or Deny
      missed: 0, // when a phone's Stop found none to stop, because one had just ended
      plan: null, // what the running turn planned
      recs: new Map(), // the conversation, by id
      items: new Map(), // what Codex has begun and not finished, its subagents too: each with its turn and session
      agents: new Map(), // the names of subagents, by thread
      helpers: new Set(), // the threads of those that work for this session, which isn't done before they are
      turns: new Map(), // this session's turns, by id: whether it waits for the subagents of that one. Not after a Stop
      asks: new Map(), // open prompts, by Codex's id for them
      sent: new Map(), // messages from phones that Codex took and the conversation doesn't show yet, by id: where it put them
      tries: 0, // how often in a row its model didn't answer
      blocked: "", // what a hook said that didn't let a message into the running turn
      model: null, effort: undefined, // what Codex works with. Plan mode has an effort of its own, which this isn't
      see: "none", // how much this person sees of what the model thinks
      due: new Set(), timer: null, lull: null, watcher: null,
    });
    this.share = new Share({ harness, sid, cwd, can: { pictures: true } }, {
      conversation: () => this.conversation(),
      working: () => !!(this.turn || this.last),
      prompts: () => [...this.asks.values()].filter((a) => !a.said && !a.left).map((a) => a.ask),
      message: (m) => this.message(m),
      answer: (id, chosen) => this.answer(id, chosen),
      stop: () => this.stop(),
      off: () => this.end(),
    }, line);
  }

  // ---- Codex's side

  // Joins the session as Codex's server has it open, and reads the conversation so far. It never opens one itself: that would be a
  // second copy beside the terminal's.
  async join() {
    const early = [];
    let hear = (...m) => early.push(m), codex = null;
    const alone = (e) => { throw Object.assign(e, { alone: true }); };
    codex = await this.open({ heard: (...m) => hear(...m), gone: () => { if (codex && this.codex === codex) this.lost(); } }).catch(alone);
    try {
      await codex.hello(this.version);
      const { data: open } = await codex.call("thread/loaded/list");
      if (!open.includes(this.sid)) alone(new Error("the session isn't open there"));
      const now = await codex.call("thread/resume", { threadId: this.sid, excludeTurns: true, initialTurnsPage: PAGE });
      const turns = await this.pages(codex, now.initialTurnsPage);
      this.cwd = now.thread.cwd || this.cwd;
      this.file = now.thread.path;
      this.settings(now.collaborationMode);
      this.share.about({ title: now.thread.name || "", cwd: this.cwd });
      this.see = thoughts((await codex.call("config/read", { cwd: this.cwd })).config);
      await this.recall(turns.flatMap((t) => t.items));
      this.read(turns.reverse());
    } catch (e) {
      codex.close();
      throw e;
    }
    this.codex = codex;
    // An event this doesn't understand is skipped: Codex may have changed, and the rest still counts.
    hear = (...m) => { try { this.heard(...m); } catch { /* not one we know */ } };
    for (const m of early) hear(...m);
    this.look().catch(() => {}); // nobody has to wait for that
  }

  // The latest turns, the newest first: those on the first page, and as many more as a phone can see.
  async pages(codex, first) {
    const turns = [];
    for (let p = first, n = 0; ; p = await codex.call("thread/turns/list", { threadId: this.sid, cursor: p.nextCursor, ...PAGE })) {
      turns.push(...p.data);
      n += p.data.reduce((sum, t) => sum + t.items.length + 1, 0);
      if (!p.nextCursor || n >= MOST_RECORDS) return turns;
    }
  }

  // Codex tells a client about subagents that begin while it is there. Those that were open before, it has to look for and open too, as
  // Codex's terminal does, or it hears nothing of what they do and ask.
  async look() {
    const { data: open } = await this.codex.call("thread/loaded/list");
    await Promise.allSettled(open.filter((id) => id !== this.sid).map(async (threadId) => {
      const { data: [turn] } = await this.codex.call("thread/turns/list", { threadId, limit: 1, sortDirection: "desc", itemsView: "full" });
      if (!this.turns.has(turn?.rootTurnId)) return; // it works for somebody else
      const works = turn.status === "inProgress" && this.turns.get(turn.rootTurnId);
      if (turn.status === "inProgress") for (const item of turn.items) this.take(item, item.completedAtMs != null, turn.id, threadId);
      if (works) this.helpers.add(threadId); // before the next line: its end may come right behind the answer
      const now = await this.codex.call("thread/resume", { threadId, excludeTurns: true }).catch(() => null);
      if (now?.thread.status.type !== "active") this.helpers.delete(threadId);
    }));
    if (!this.helpers.size || this.latest || this.last) return this.rest();
    this.last = "done"; // the main one is, but not they
    const end = [...this.recs.values()].at(-1);
    if (end?.kind === "turn") this.put({ ...end, helpers: true });
    this.share.turn("began");
  }

  // Whether that line was typed for this session, from that time on: a terminal writes down what is sent there, and nothing else does.
  // undefined if nothing is (history.persistence), or not in this file, or not in this way any more.
  async typed(text, from) {
    const { config } = await this.codex.call("config/read", { cwd: this.cwd });
    if (config.history?.persistence !== "save-all") return undefined;
    let mine = [];
    for (let i = 0; i < 10; i++) { // it does so while Codex starts the hook
      mine = sent().filter((e) => e.session_id === this.sid);
      if (mine.some((e) => e.ts * 1000 > from && typed(e.text) === text)) return true;
      await sleep(100);
    }
    return mine.length ? false : undefined;
  }

  // The conversation as Codex has it, oldest turn first.
  read(turns) {
    const now = turns.at(-1)?.status === "inProgress" ? turns.at(-1) : null;
    if (this.turn && this.turn !== now?.id) this.finish({ status: "interrupted", ...turns.find((t) => t.id === this.turn) });
    this.items.clear();
    this.helpers.clear();
    this.latest = now?.id || null;
    for (const t of turns) {
      this.turns.set(t.id, t.status !== "interrupted" && t.status !== "failed");
      if (!t.items.length) continue;
      if (t === now) {
        if (t.startedAt) this.share.began ||= new Date(t.startedAt * 1000).toISOString(); // it can have been running for a while
        this.begin(t.id);
      }
      const items = [...t.items].sort((a, b) => a.startedAtMs - b.startedAtMs || 0); // they come as they were finished
      for (const item of items) this.take(item, t !== now || item.completedAtMs != null, t.id);
      if (t !== now) for (const rec of ending(t)) this.put(rec);
    }
    this.unused((id) => id !== now?.id);
    this.rest();
  }

  heard(method, p, id) {
    if (id !== undefined) return this.asked(id, method, p);
    const mine = p.threadId === this.sid;
    switch (method) {
      case "item/started":
      case "item/completed": {
        const { item } = p, over = method === "item/completed";
        this.flush(); // what was said before it comes first
        if (mine) this.begin(p.turnId, item);
        if (mine) this.tries = 0;
        this.take(item, over, p.turnId, p.threadId);
        if (over) for (const [key, a] of this.asks) if (a.item === item.id) this.settle(key, { refusal: refused(item), fell: refused(item) && !a.timer });
        if (over && mine && cut(item)) this.later(item).catch(() => {});
        return;
      }
      case "item/agentMessage/delta":
      case "item/plan/delta":
        return this.grow(p, "text");
      case "item/commandExecution/outputDelta":
        return this.grow(p, "aggregatedOutput");
      case "serverRequest/resolved":
        return this.resolved(p.requestId);
    }
    if (!mine) return this.helped(method, p);
    switch (method) {
      case "turn/started":
        this.latest = p.turn.id;
        this.turns.set(p.turn.id, true);
        this.blocked = "";
        clearTimeout(this.lull);
        if (Date.now() - this.missed < this.times.settle) this.stop().catch(() => {}); // it was queued behind the one that ended
        return;
      case "turn/completed":
        if (p.turn.id === this.turn) this.finish(p.turn);
        if (p.turn.id === this.latest) this.latest = null;
        if (p.turn.id === this.stopped && p.turn.status !== "interrupted") this.missed = Date.now();
        this.gone = p.turn.id;
        this.unused((id) => id === p.turn.id);
        if (p.turn.status === "interrupted") this.unqueue();
        return this.rest();
      case "error": // once is nothing to talk about. Without a network it tries for ever; if it gives up, the end of the turn says why
        if (p.willRetry && ++this.tries === 2) this.note(`Codex gets no answer from its model, and keeps trying: ${p.error.additionalDetails || p.error.message}`);
        return;
      case "hook/completed": // ours says no to $slash-rc, which is as it should be
        if (p.run.eventName === "userPromptSubmit" && p.run.status === "blocked" && p.run.statusMessage !== "slash-rc") this.blocked = p.run.entries.map((e) => e.text).join("\n");
        return;
      case "turn/plan/updated":
        return this.put(steps(p));
      case "thread/name/updated":
        return this.share.about({ title: p.threadName || "" });
      case "thread/settings/updated":
        return this.settings(p.threadSettings.collaborationMode);
      case "thread/closed":
      case "thread/archived":
      case "thread/deleted":
        return this.end("Codex closed the session");
    }
  }

  // A subagent has a session of its own in Codex's server, and each of its turns names the main one that it works for.
  helped(method, p) {
    switch (method) {
      case "turn/started":
        if (this.turns.get(p.turn.rootTurnId)) this.helpers.add(p.threadId);
        return;
      case "turn/completed":
        return this.fell(p.turn);
      case "thread/status/changed":
        if (p.status.type !== "active" && this.helpers.delete(p.threadId)) this.rest();
    }
  }

  // The server has gone: an update, or somebody restarted it. The terminal finds the new one and opens the session there again, and
  // this follows after it. (The first client a server hears of names it towards the model's provider, and that should be Codex.)
  async lost() {
    for (const key of [...this.asks.keys()]) this.close(key, "computer");
    for (let i = 0; i < 20; i++) {
      await sleep(this.times.rejoin);
      if (this.over) return;
      if (this.terminal && !alive(this.terminal)) break;
      try { return await this.join(); } catch { /* not back yet */ }
    }
    this.end("Codex's server stopped");
  }

  // ---- the conversation

  begin(id, item) {
    if (id !== this.latest || this.turn === id) return;
    this.turn = id;
    this.last = this.plan = null;
    const yes = item?.type === "userMessage" && item.content?.[0]?.text === IMPLEMENT;
    if (this.asks.has("plan")) this.close("plan", this.asks.get("plan").said ? "applied" : yes ? "allowed-computer" : "computer");
    this.share.turn("began");
  }

  // What a subagent does, in a session of its own, stays out of this conversation.
  take(item, over, turn, thread = this.sid) {
    if (over && this.items.get(item.id)?.ended) item.status = "interrupted"; // by a phone's Stop, so it didn't fail
    if (over) this.items.delete(item.id);
    else this.items.set(item.id, Object.assign(item, { turn, thread }));
    if (item.type === "subAgentActivity") this.agents.set(item.agentThreadId, item.agentPath);
    if (thread !== this.sid) return;
    if (item.type === "plan" && over) this.plan = item;
    this.due.delete(item.id);
    const rec = record(item, { cwd: this.cwd, over, see: this.see });
    if (rec) this.put(rec);
    if (rec?.msg) this.sent.delete(rec.msg);
  }

  // The pictures of these that the server doesn't have, or not any more: in a long result, and in a file that has changed since the model looked at it, or
  // is gone. The session's file has both as the model got them. Resolves with what there is in it.
  async recall(items) {
    const gone = (i) => { try { return fs.statSync(i.path).mtimeMs > i.startedAtMs + 5000; } catch { return true; } };
    const lost = new Map(items.filter((i) => cut(i) || (i.type === "imageView" && gone(i))).map((i) => [i.id, i]));
    const there = lost.size && this.file ? await given(this.file, lost.keys()).catch(() => new Map()) : new Map();
    for (const [id, parts] of there) if (parts.some((c) => c.type === "input_image")) lost.get(id).kept = parts; // of mere words the server has more
    return there;
  }

  // One that has come just now is there a moment later.
  async later(item) {
    for (const ms of LATER_MS) {
      await sleep(ms);
      if (!(await this.recall([item])).has(item.id)) continue;
      if (item.kept && this.recs.has(item.id)) this.put(record(item, { cwd: this.cwd, see: this.see }));
      return;
    }
  }

  put(rec) {
    const before = this.recs.get(rec.id);
    if (before && gist(before) === gist(rec)) return;
    this.recs.set(rec.id, rec);
    if (this.recs.size > MOST_RECORDS) this.recs.delete(this.recs.keys().next().value);
    this.share.put(rec);
  }

  note(text) {
    this.put({ kind: "note", id: `note-${crypto.randomUUID()}`, ts: new Date().toISOString(), text });
  }

  grow({ itemId, delta }, field) {
    const item = this.items.get(itemId);
    if (item?.thread !== this.sid) return;
    item[field] = `${item[field] || ""}${delta}`.slice(0, MOST_ASK);
    this.due.add(itemId);
    this.timer ??= setTimeout(() => this.flush(), GROW_MS);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    for (const id of [...this.due]) if (this.items.has(id)) this.take(this.items.get(id), false, this.items.get(id).turn);
    this.due.clear();
  }

  conversation() {
    this.flush();
    return [...this.recs.values()];
  }

  finish(turn) {
    this.flush();
    if (turn.status === "interrupted") this.turn = null; // a question that closed with it wasn't answered
    this.fell(turn);
    this.turn = null;
    for (const item of [...this.items.values()].filter((i) => i.thread === this.sid)) {
      if (item.type !== "commandExecution") {
        this.items.delete(item.id);
        const rec = record(item, { cwd: this.cwd, over: false });
        if (rec?.kind === "tool") this.put({ ...rec, state: "stopped" });
      } else if (turn.status === "interrupted" && item.turn === turn.id) this.left(item, turn.id === this.stopped);
    }
    for (const rec of ending(turn, turn.status !== "failed" && !!this.helpers.size)) this.put(rec);
    this.last = { failed: "failed", interrupted: "stopped" }[turn.status] || "done";
    if (this.last !== "done") this.leave();
  }

  // Its subagents go on, with those that they start, and nobody waits for them any more.
  leave() {
    for (const id of this.turns.keys()) this.turns.set(id, false);
    this.helpers.clear();
  }

  // A command of a turn that was stopped still runs. Escape in the terminal leaves it in the background, and /stop ends it there. A phone
  // has no /stop, so its Stop ends the command as well.
  async left(item, end) {
    if (end) {
      item.ended = true;
      const what = { threadId: this.sid };
      const ended = await this.codex.call("thread/backgroundTerminals/list", what)
        .then(({ data }) => this.codex.call("thread/backgroundTerminals/terminate", { ...what, processId: data.find((x) => x.itemId === item.id).processId }))
        .then(({ terminated }) => terminated, () => false);
      if (ended || !this.items.has(item.id)) return;
      item.ended = false;
    }
    this.put({ kind: "note", id: `on-${item.id}`, text: `Codex leaves this running in the background: ${clip(shown(item.command), 200)}\n/stop in the terminal ends it.` });
  }

  // A line that waited in the terminal gets a turn of its own after this one. Codex's server doesn't know before, but then it begins
  // within a few milliseconds. So a phone hears that a turn is over a moment later, and only if nothing has begun. "done" waits for the
  // subagents too, and the last of them comes back here; but the terminal asks about a plan right away.
  rest() {
    clearTimeout(this.lull);
    if (!this.last) return;
    this.lull = setTimeout(() => {
      const how = this.last, plan = how === "done" && this.plan;
      if (how === "done" && !plan) {
        if (this.helpers.size) return;
        for (const rec of [...this.recs.values()]) if (rec.helpers && !rec.interrupted) this.put({ ...rec, helpers: undefined });
      }
      this.last = null;
      this.share.turn(how);
      if (plan) this.offer();
    }, this.times.settle);
  }

  // ---- prompts

  asked(key, method, p) {
    if (this.asks.has(key)) return; // Codex says it again to whoever opens the session it is about
    const mine = p.threadId === this.sid, { tool_name: tool, tool_params: params } = p._meta || {};
    const calls = tool ? [...this.items.values()].filter((i) => i.thread === p.threadId && i.type === "mcpToolCall" && i.server === p.serverName && i.tool === tool) : [];
    const item = this.items.get(p.itemId) || calls.find((i) => same(i.arguments, params)) || calls[0];
    const { terminal: why, part, ...what } = prompt(method, p, { item, cwd: this.cwd }) || {};
    if (!what.ask && !why) return; // not for a person. Any answer, even an error, would take it from the client that it is for
    if (mine) this.begin(p.turnId);
    if (why) return this.note(`Codex asks in the terminal for ${why}\nThat can only be answered there.`);
    if (JSON.stringify(what.input).length > MOST_ASK) what.input = { "too long to show": JSON.stringify(what.input).slice(0, MOST_ASK) };
    const ask = { id: crypto.randomUUID(), ...what, ...(mine ? {} : { agent: this.agents.get(p.threadId) || "subagent", agentOnly: true }) };
    // Codex shows no call for a question, or for permissions that its model asks for.
    const own = mine && !item && p.itemId ? { kind: "tool", id: p.itemId, ts: new Date().toISOString(), name: what.tool, input: what.input, state: "running" } : null;
    const about = part ? undefined : item?.id;
    this.asks.set(key, { ask, method, params: p, item: about, call: mine ? about || own?.id : undefined, own, said: null, chosen: null });
    if (own) this.put(own);
    this.share.ask(ask);
  }

  // The terminal asks about a plan by itself, after the turn, and its server doesn't know. So this does the same.
  offer() {
    const ask = { id: crypto.randomUUID(), ask: "plan", tool: "plan", input: { plan: this.plan.text } };
    this.asks.set("plan", { ask, said: null });
    this.share.ask(ask);
  }

  // Somebody chose on a phone. Codex takes the first answer it gets, so whether it is this one shows in what comes next.
  answer(id, chosen) {
    const [key, a] = [...this.asks].find(([, x]) => x.ask.id === id) || [];
    if (!a || a.said || chosen.how === "none") return;
    if (a.timer && !a.item) return this.settle(key); // the terminal was first, and nothing else will show it (see resolved)
    Object.assign(a, { said: chosen.how, chosen });
    if (key !== "plan") {
      if (chosen.how === "stopped") return; // stop() follows, and that ends the turn
      const result = answer(a.method, a.params, chosen);
      if (result) return this.codex.answer(key, result);
      return a.timer ? undefined : this.interrupt(a.params.threadId, a.params.turnId); // unless the terminal was first
    }
    if (chosen.how !== "allowed") return this.close(key, "applied");
    return this.implement().then(
      () => this.note("The terminal still asks whether to implement the plan. Esc there closes that question; Yes would start it again."),
      () => this.close(key, "computer"),
    );
  }

  // The terminal's "Yes, implement this plan": out of Plan mode, and back to the effort that is set outside it.
  async implement() {
    this.effort ??= (await this.codex.call("config/read", { cwd: this.cwd })).config.model_reasoning_effort ?? null;
    const settings = { model: this.model, reasoning_effort: this.effort, developer_instructions: null }; // null: Codex's own for the mode
    await this.codex.call("turn/start", { threadId: this.sid, input: [{ type: "text", text: IMPLEMENT }], clientUserMessageId: `${FROM_PHONE}plan`, collaborationMode: { mode: "default", settings } });
  }

  settings(now) {
    if (!now) return; // an older server doesn't say
    this.model = now.settings.model;
    if (now.mode !== "plan") this.effort = now.settings.reasoning_effort;
  }

  // Codex tells every client that a prompt is closed, but not who closed it or how. The call it was about shows that: a refused one is
  // over right before or after this, and anything else means that it runs.
  resolved(key) {
    const a = this.asks.get(key);
    if (a) a.timer = setTimeout(() => this.settle(key), this.times.settle);
  }

  // A turn is over, and what it asked with it. A prompt that Codex closes only after that fell; before it, somebody answered. But one of
  // Codex's own, such as a question, it always closes before. And a change that was refused gets no end of its own.
  fell(turn) {
    for (const [key, a] of this.asks) {
      if (a.params?.turnId !== turn.id) continue;
      this.settle(key, { refusal: a.method === "item/fileChange/requestApproval", fell: !a.timer || (!a.item && turn.id === this.stopped) });
    }
    for (const i of this.items.values()) if (i.turn === turn.id && i.thread !== this.sid && i.type !== "commandExecution") this.items.delete(i.id);
  }

  // refusal: the call it was about was refused. fell: nobody answered it, but its turn was ended, or another of its prompts refused.
  settle(key, { refusal = false, fell = false } = {}) {
    const a = this.asks.get(key);
    if (a.said && ((!a.item && !fell) || no(a.said) === (refusal || fell))) this.close(key, "applied"); // it went as the phone said
    else if (fell) this.close(key, "stopped");
    else if (a.item) this.close(key, refusal ? "denied-computer" : "allowed-computer");
    else this.close(key, a.ask.ask === "question" && this.turn ? "answered-computer" : "computer");
  }

  close(key, how) {
    const a = this.asks.get(key);
    if (!a) return;
    clearTimeout(a.timer);
    this.asks.delete(key);
    if (how === "applied" && no(a.said) && a.params) this.stopped = a.params.turnId;
    if (a.own) {
      const words = a.said === "answered" && how === "applied" ? a.ask.input.questions.map((q) => (q.secret ? "••••••" : a.chosen.answers[q.question])).join("\n") : "";
      // How the terminal answered a request for permissions stays open, unless the turn ended with it.
      const done = how === "applied" ? !no(a.said) : how === "answered-computer" || (how === "computer" && a.ask.ask === "permission" && !!this.turn);
      this.put({ ...a.own, state: done ? "done" : "stopped", ...(words ? { out: words } : {}) });
    }
    this.share.settled(a.ask.id, how, a.call);
  }

  // ---- what a phone sends

  // A message in the words of Codex's server.
  worded({ id, text, pictures = [] }) {
    if (typed(text) !== null) {
      this.note(`${HARNESS.command} works only when it is typed at the computer.`);
      throw new Error("not from a phone");
    }
    return { threadId: this.sid, input: [...(text ? [{ type: "text", text }] : []), ...pictures.map(({ path: file }) => ({ type: "localImage", path: file }))], clientUserMessageId: FROM_PHONE + id };
  }

  // turn/start begins a turn, or goes into the one that runs, at its next step. The answer says which turn that is.
  async message(m) {
    const { id } = m, say = this.worded(m);
    // Without an answer it may have arrived all the same. The phone says so after a while, and a person decides.
    const unclear = (e) => { if (e.refused) throw e; return new Promise(() => {}); };
    this.sent.set(id, {});
    this.missed = 0; // whoever sends something after a Stop wants it
    const where = await this.codex.call("turn/start", say).catch((e) => {
      if (!e.refused || !this.latest) return unclear(e);
      return this.codex.call("thread/queue/add", say).catch(unclear); // it is summing up, or reviewing, and takes messages after that
    }).catch((e) => { this.sent.delete(id); throw e; });
    if (!this.sent.has(id)) return; // it's in the conversation already
    this.sent.set(id, where);
    if (where.turn?.id !== this.gone) return;
    this.drop(id);
    throw new Error("that turn is over, and this wasn't in it");
  }

  // Messages that went into a turn which is over, and never showed: it was stopped before its next step, or a hook of the person's own
  // said no.
  unused(over) {
    for (const [id, { turn }] of this.sent) {
      if (!turn || !over(turn.id)) continue;
      this.drop(id);
      this.last ??= "stopped"; // the phone was told that Codex works on it
    }
  }

  // Codex's own queue rests after a Stop. It would go on when some later turn is over, and by then nobody expects that.
  unqueue() {
    for (const [id, { queuedSubmission: waits }] of this.sent) if (waits) this.codex.call("thread/queue/delete", { threadId: this.sid, queuedSubmissionId: waits.id }).then(({ deleted }) => deleted && this.drop(id), () => {});
  }

  drop(id) {
    this.sent.delete(id);
    this.share.say({ t: "took", failed: [id] }); // the daemon takes that back, too
    if (this.blocked) this.note(`A hook in Codex didn't let that message through: ${this.blocked}`);
  }

  // Escape in the terminal: the turn ends, and its subagents go on. If only they were at work, nobody waits for them from now on.
  async stop() {
    this.missed = this.latest ? 0 : Date.now();
    if (!this.latest) {
      if (this.helpers.size) this.last = "stopped";
      this.leave();
      this.rest();
      return "now";
    }
    this.stopped = this.latest;
    await this.interrupt(this.sid, this.latest);
    return "now";
  }

  // It refuses if the turn is over already.
  interrupt(threadId, turnId) {
    return this.codex.call("turn/interrupt", { threadId, turnId }).catch((e) => { if (!e.refused) throw e; });
  }

  // ---- how long it lasts

  // Codex keeps a session open when its terminal closes, and as long as this follows it. So this looks after both ends: it says that
  // the terminal has gone, and it leaves when the daemon stays away.
  watch() {
    let away = 0, left = false;
    this.watcher = setInterval(() => {
      if (this.terminal && !alive(this.terminal)) {
        this.terminal = null;
        left = true;
        this.note(`The terminal was closed. The session goes on, and this phone can still use it.\nTo see it in a terminal again: codex resume ${this.sid}`);
      }
      away = this.share.socket ? 0 : away + this.times.watch;
      if (away > (left ? 60e3 : 15 * 60e3)) this.end("slash-rc was stopped");
    }, this.times.watch);
  }

  end(why) {
    if (this.over) return;
    this.over = true;
    clearInterval(this.watcher);
    clearTimeout(this.timer);
    clearTimeout(this.lull);
    if (why) this.share.end(why);
    this.codex?.close();
    this.ended();
  }
}
