// Claude Code. Its hooks report what happens and carry a phone's answer back (lib/hook.mjs), its transcript is the
// conversation (lib/transcript.mjs), and a message goes into the session's own inbox by way of a courier, a hook that stays
// running as a child of the session.
import crypto from "node:crypto";
import path from "node:path";
import { respond } from "../http.mjs";
import { lastKey, pressEscape, terminalOf } from "../process.mjs";
import { TranscriptReader } from "../transcript.mjs";

const DENIED = "Denied from the phone.";
const STOPPED = "The user stopped this from their phone.";
const REJECTED = /^The user doesn't want to (?:proceed|take this action)/;
const END_MS = 10e3; // how long the transcript has to show that a turn has ended after a hook said so

// The same call, whatever order its fields came in, and of the same subagent. A question comes back with its answers added, so only
// the questions count.
function callKey(tool, input, agent = "") {
  const sort = (v) => (Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v);
  return `${agent} ${tool} ${JSON.stringify(sort(tool === "AskUserQuestion" ? input?.questions : input) ?? null)}`;
}

const ruleText = (r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName);

// What the PermissionRequest hook prints for what a person chose on a phone. A refusal does what No does at the computer: with
// "interrupt" Claude's turn ends there and it waits to be told what to do instead. In a subagent it ends only that, and Claude hears of it.
function answer(a, rules, { how, answers }) {
  if (how === "denied") return { behavior: "deny", message: DENIED, interrupt: true };
  if (how === "stopped") return { behavior: "deny", message: STOPPED, interrupt: true };
  if (how === "answered") return { behavior: "allow", updatedInput: { ...a.input, answers } };
  const allow = { behavior: "allow", ...(a.ask === "plan" ? { updatedInput: a.input } : {}) };
  // Only for this session: a tap on a phone never writes to a settings file.
  if (how === "allowed-session") allow.updatedPermissions = rules.map((u) => ({ type: "addRules", rules: u.rules, behavior: "allow", destination: "session" }));
  return allow;
}

export class ClaudeCode {
  constructor(core, s, info) {
    Object.assign(this, {
      core, s,
      nonce: info.nonce || crypto.randomBytes(6).toString("base64url").replace(/[-_]/g, "x"), // marks a message as a phone's
      transcript: info.transcript || "",
      tmux: info.tmux || null,
      reader: null,
      courier: null, // { cid, res, wake }
      heardAt: 0, // when the courier last asked for messages
      interruptAt: 0, // when a phone asked to stop; the next tool call of this turn honours it
      stopping: null,
      turn: "", // the last turn that began, by the id of its prompt
      turns: new Map(), // the ones heard of -> whether they are over for good
      written: "", // the last one in the transcript
      ending: null,
      blockedAt: 0, // when a hook last stopped a prompt
      refusedAt: 0, // when a phone last stopped the turn, or refused what Claude asked
      helpers: new Map(), // subagents and workflows at work in the background, by id -> false if that is only known from before
      resting: false, // Claude has ended its turn, and they go on
      end: null, // the record of the last turn's end
      pressed: 0, // when we last pressed a key in its terminal
      restMs: process.platform === "linux" ? 9e3 : 2e3, // how long no key is pressed there before somebody counts as not typing (see lastKey)
    });
  }

  get names() {
    return { id: "claude", app: "Claude Code", who: "Claude" };
  }

  // ---- what the core asks

  update({ transcript, tmux }) {
    if (transcript) this.transcript = transcript;
    if (tmux) this.tmux = tmux;
  }

  // What to know again after the daemon restarts.
  keep() {
    return { nonce: this.nonce, transcript: this.transcript, tmux: this.tmux };
  }

  start() {
    const { core, s } = this;
    if (!this.transcript || this.reader) return;
    this.reader = new TranscriptReader(this.transcript, {
      nonce: this.nonce,
      onRecord: (rec) => {
        if (rec.kind === "turn") this.end = rec;
        core.put(s, this.helping() && rec.kind === "turn" ? { ...rec, helpers: true } : rec);
      },
      onRewrite: (list) => {
        core.rewrite(s, list);
        this.caughtUp(this.reader.builder);
      },
      onSignal: (e) => this.evidence(e),
    });
    this.reader.start();
  }

  close() {
    this.reader?.stop();
    clearTimeout(this.stopping);
    clearTimeout(this.ending);
    this.courier?.res?.({ exit: true });
  }

  online() {
    return this.heardAt > Date.now() - 45e3;
  }

  output(id) {
    return this.reader?.output(id) || null;
  }

  // Messages are waiting: the courier takes them when it next asks, or now if it is waiting for some.
  deliver() {
    this.courier?.wake?.();
  }

  // Whether Stop refuses this prompt too: not if it is a helper's that works in the background.
  stops(ask) {
    return !ask.agent || this.waitsFor(ask.helper);
  }

  // Whether Claude waits for this subagent, which then ends with the turn. The transcript shows who was sent off to work in the
  // background. The ones it doesn't know were sent off by those, or by a workflow.
  waitsFor(id) {
    const { builder } = this.reader || {};
    return !!builder && !builder.sent.has(id) && builder.waits();
  }

  // Inside tmux an Escape key press stops Claude at once. Elsewhere it stops at its next tool call, and an open prompt that is
  // refused with "interrupt" ends the turn there and then. Helpers in the background go on, and Claude hears from them.
  async interrupt(refused) {
    const { s } = this;
    this.refusedAt = Date.now();
    if (this.resting) {
      this.idle(); // it only waited for them
      return "now";
    }
    this.interruptAt = Date.now();
    if (!(await pressEscape({ tmux: this.tmux, pid: s.pid }))) return refused ? "now" : "next";
    this.pressed = Date.now(); // that key was ours
    // Older versions leave no trace when Claude is stopped before it said anything.
    const at = s.lastActivity;
    clearTimeout(this.stopping);
    this.stopping = setTimeout(() => { if (s.lastActivity === at) this.idle(); }, 5e3);
    return "now";
  }

  // ---- what its hooks say

  // A request from one of them, on the daemon's private socket.
  async hook(route, { body, query, res, config }) {
    this.foundTranscript(body.transcript || query.get("transcript"));
    if (route === "/local/courier") {
      this.core.knowProcess(this.s, Number(query.get("pid"))); // the courier's parent, which is Claude Code itself
      const gone = this.courierAsks(query.get("cid") || "", (r) => respond(res, 200, r));
      if (gone) res.on("close", gone);
      return;
    }
    if (route === "/local/delivered") {
      if (body.ok === false) this.core.unaccounted(this.s); // a courier from before an update, which doesn't say which ones went
      else this.core.delivered(this.s, body);
      return respond(res, 200, { ok: true });
    }
    if (route === "/local/event") {
      this.event(body);
      return respond(res, 200, { ok: true });
    }
    if (route === "/local/interrupt") return respond(res, 200, { interrupt: this.toStop(query.get("prompt") || "", query.get("agent") || "") });
    if (route === "/local/permission") {
      const asked = this.permission(body, config);
      if (!asked) return respond(res, 200, {}); // nobody to ask
      res.on("close", asked.close); // the hook was cancelled: Esc, or Claude Code's own timeout
      return respond(res, 200, await asked.result);
    }
    respond(res, 404, { error: "no such route" });
  }

  // A session turned on by its very first message had no transcript file yet; its hooks know the path.
  foundTranscript(file) {
    if (this.transcript || typeof file !== "string" || !path.isAbsolute(file) || path.basename(file) !== `${this.s.sid}.jsonl`) return;
    this.transcript = file;
    this.start();
    this.core.save(this.s);
  }

  // ---- turns. Hooks tell of them and so does the transcript, and neither of everything: no hook runs for a message that was typed
  // while Claude worked and gets a turn of its own, or when Claude is stopped on an older version. They come in any order, each hook
  // being a process of its own. Both name the prompt that began a turn, so that is how turns are told apart: one begins once, ends
  // once, and what is heard of an earlier one changes nothing. Hooks of slash-rc 0.1.0, in a session that was open during an
  // update, name none and are taken to mean the last one.

  running(prompt) {
    const known = this.turns.has(prompt);
    if (this.turns.get(prompt) || (known && prompt !== this.turn)) return;
    clearTimeout(this.ending);
    if (this.s.state === "working" && !this.resting && (!prompt || prompt === this.turn)) return;
    if (!known) this.interruptAt = 0; // that was for the one before
    this.resting = false;
    this.end = null;
    this.know(prompt, false);
    this.core.began(this.s);
    this.deliver();
  }

  // how: "done", "failed", or "stopped" by a person, who needn't be told. An end that isn't sure can still turn out to be none.
  ended(prompt, how, sure = true) {
    const known = this.turns.has(prompt), last = !known || prompt === this.turn;
    if (this.turns.get(prompt)) return;
    if (known) this.turns.set(prompt, sure);
    if (!last) return;
    const news = this.s.state !== "idle" || (!!prompt && !known);
    clearTimeout(this.ending);
    if (prompt) this.know(prompt, sure);
    this.core.closeAsks(this.s, how === "stopped" ? "stopped" : "computer");
    if (how === "done" && this.helpers.size) {
      if (news && !this.interruptAt) return this.rest();
      how = "stopped"; // whoever stopped it doesn't wait for them
    }
    this.idle();
    if (news && how !== "stopped") this.core.finished(this.s, how);
  }

  // ---- helpers: subagents and workflows that work in the background. Claude ends its turn while they do, and begins another when one
  // has reported. It is done only when they are, so until then the session goes on working. The transcript shows them go and come
  // back, and the Stop hook says how many there are.

  helping() {
    for (const sure of this.helpers.values()) if (sure) return true;
    return false;
  }

  rest() {
    this.resting = true;
    if (this.s.state !== "working") this.core.began(this.s); // its end is all that was heard of this turn
    if (!this.helping()) this.wait(); // the ones from before may have gone with an earlier run of Claude Code: the hook will say
  }

  // Time enough for the Stop hook to run, or for Claude to begin its next turn.
  wait() {
    clearTimeout(this.ending);
    this.ending = setTimeout(() => this.rested(), END_MS);
    this.ending.unref?.();
  }

  // They are done, too, and Claude had nothing more to do.
  rested() {
    if (!this.resting) return;
    if (this.end) this.core.put(this.s, this.end);
    this.idle();
    this.core.finished(this.s, "done");
  }

  helper({ id, out }) {
    if (out) this.helpers.set(id, true);
    else if (this.helpers.delete(id) && this.resting && !this.helpers.size) this.wait();
  }

  // The ones at work when Claude ended this turn, as Claude Code counts them.
  counted(prompt, ids) {
    if (!Array.isArray(ids) || (this.turns.has(prompt) && prompt !== this.turn)) return;
    this.helpers = new Map(ids.map((id) => [id, true]));
    if (!this.resting) return;
    clearTimeout(this.ending);
    if (!ids.length) this.rested();
    else if (this.end) this.core.put(this.s, { ...this.end, helpers: true });
  }

  know(prompt, over) {
    this.turn = prompt;
    if (!prompt) return;
    this.turns.set(prompt, over);
    if (this.turns.size > 200) this.turns.delete(this.turns.keys().next().value);
  }

  // What the transcript says when it is first read, or read again. Its last turn may be running.
  caughtUp({ prompts, last, out }) {
    for (const id of out) if (!this.helpers.has(id)) this.helpers.set(id, false);
    if (!last) return;
    for (const p of prompts) if (p !== last.prompt) this.turns.set(p, true);
    this.written = last.prompt;
    if (last.over) this.ended(last.prompt, "stopped");
    else this.running(last.prompt);
  }

  idle() {
    this.interruptAt = 0;
    this.resting = false;
    clearTimeout(this.stopping);
    this.stopping = null;
    this.core.idle(this.s);
    this.deliver();
  }

  event(body) {
    const { core, s } = this, { prompt = "" } = body;
    s.lastActivity = Date.now();
    switch (body.event) {
      case "prompt":
        if (!(body.at <= this.blockedAt)) this.running(prompt);
        break;
      case "tooldone":
        this.evidence({ type: "result", id: body.id, tool: body.tool, input: body.input, agent: body.agent, error: body.ok === false });
        break;
      case "interrupted":
        this.ended(prompt, "stopped");
        break;
      case "failed":
        this.ended(prompt, "failed");
        break;
      case "stop":
        this.counted(prompt, body.helpers);
        // Another plugin's hook may be about to have Claude go on, so the transcript has the last word on a turn it tells of.
        if (!prompt || prompt !== this.written) this.ended(prompt, "done", !prompt);
        else if (!this.turns.get(prompt)) {
          clearTimeout(this.ending);
          this.ending = setTimeout(() => this.ended(prompt, "done", false), END_MS);
          this.ending.unref?.();
        }
        break;
      case "end":
        return core.turnOff(s.sid, { why: body.reason === "clear" ? "the conversation was cleared" : "the session ended" });
    }
    return core.changed(s);
  }

  // Asked by the hook before every tool call. A Stop is for every call of its turn until that has ended: the first one may be that
  // of a subagent Claude waits for, and Claude would go on.
  toStop(prompt, agent) {
    if (prompt && !agent) this.running(prompt);
    return this.interruptAt > 0 && (!prompt || prompt === this.turn) && (!agent || this.waitsFor(agent));
  }

  // The PermissionRequest hook: a promise of what it should print, and a way to say that it has gone. Null when no phone could
  // answer.
  permission({ tool_name: tool, tool_input: input, permission_suggestions: suggestions = [], cwd, agent_id, agent_type, notes }, { permissionTimeoutSec, questionTimeoutSec }) {
    const { core, s } = this;
    const ask = tool === "AskUserQuestion" ? "question" : tool === "ExitPlanMode" ? "plan" : "permission";
    const rules = suggestions.filter((u) => u?.type === "addRules" && u.behavior === "allow" && Array.isArray(u.rules) && u.rules.length);
    const alone = !!agent_id && !this.waitsFor(agent_id);
    const a = core.ask(s, { ask, tool, input, rule: rules.flatMap((u) => u.rules.map(ruleText)).join(", "), cwd, agent: agent_id ? agent_type || "a subagent" : "", agentOnly: true, alone, notes: Array.isArray(notes) ? notes : [] }, ask === "question" ? questionTimeoutSec : permissionTimeoutSec);
    if (!a) return null;
    Object.assign(a, { key: callKey(tool, input, agent_id), helper: agent_id || "" });
    if (alone) this.lend(a);
    const result = a.result.then((d) => {
      if (!agent_id && (d?.how === "denied" || d?.how === "stopped")) this.refusedAt = Date.now();
      return d ? { decision: answer(a, rules, d) } : {};
    });
    // One that was open when a phone refused another, or stopped the turn, fell with that. Nobody closed it at the computer.
    return { result, close: () => core.settle(s, a, !agent_id && a.created <= this.refusedAt ? "stopped" : "computer") };
  }

  terminal() {
    return terminalOf(this.s.pid);
  }

  // For a subagent in the background Claude Code opens its own dialog only when the hook is over, and until then its terminal says
  // nothing. So a phone has such a prompt only while somebody would hear of it there, and until somebody touches a key at the
  // computer. Not before their fingers rest, though: the dialog would take what they type for an answer.
  async lend(a) {
    const { core, s } = this, tty = await this.terminal();
    let before = lastKey(tty);
    const look = () => {
      if (a.done) return;
      const key = lastKey(tty);
      if (Math.abs(key - this.pressed) < 2000) before = key;
      if (!core.reachable(s) || (key !== before && Date.now() - key > this.restMs)) return core.settle(s, a, "expired");
      setTimeout(look, 1000).unref();
    };
    look();
  }

  // What the session's own records say about a tool call. A prompt answered at the computer is closed on every phone at
  // once, and an answer sent from a phone is confirmed, or corrected when the computer had answered first: Claude Code
  // ignores the later answer without saying so.
  evidence(e) {
    const { core, s } = this;
    if (e.type === "helper") return this.helper(e);
    if (e.type === "turn") {
      if (e.prompt) this.written = e.prompt;
      return e.state === "on" ? this.running(e.prompt) : this.ended(e.prompt, e.state);
    }
    if (e.type === "blocked") { // a hook, ours or another plugin's, stopped a prompt before Claude saw it: no turn begins
      this.blockedAt = e.at;
      const own = `[phone ${this.nonce}] `;
      if (e.text?.startsWith(own)) core.bounced(s, e.text.slice(own.length));
      if (!this.turn || this.turn !== this.written) this.ended(this.turn, "stopped");
      else if (this.turns.get(this.turn) && !this.resting) this.idle(); // a message from a phone counts as work from the moment it is handed over
      return;
    }
    const key = callKey(e.tool, e.input, e.agent);
    const mine = [...s.asks.values()].filter((a) => a.key === key);
    if (e.id && mine.some((a) => a.call === e.id && a.done && a.sure && !a.still)) return; // more about a call whose prompt is settled
    const sent = mine.filter((a) => a.done && !a.sure && a.by).at(-1);
    const a = sent || mine.find((x) => !x.done || x.still);
    if (!a) return;
    const text = e.text || "";
    const rejected = e.type === "result" && !!e.error && REJECTED.test(text);
    a.call = e.id || null;
    const elsewhere = a.ask === "question" ? "answered-computer" : rejected ? "denied-computer" : "allowed-computer";
    if (e.type === "started" && a.ask === "question") return; // it starts either way; the result says whose answers
    if (a.still) return core.confirm(s, a, elsewhere);
    if (!sent) return void core.settle(s, a, elsewhere);
    let applied;
    if (e.type === "started") applied = a.how.startsWith("allowed");
    else if (a.how === "denied" || a.how === "stopped") applied = rejected || text.includes(a.how === "denied" ? DENIED : STOPPED);
    else if (e.by) applied = e.by === "hook";
    else if (a.how === "answered") applied = !text || Object.values(a.answers || {}).every((v) => text.includes(v));
    else applied = !rejected;
    core.confirm(s, a, applied ? null : elsewhere);
  }

  // The courier asks for messages; `respond` answers its long poll. One courier per session: a second is told to leave while
  // the first is still polling. What an earlier one took and never accounted for may or may not have reached Claude, so it is
  // marked unknown and only a person can send it again.
  courierAsks(cid, respond) {
    const { core, s } = this, now = Date.now();
    if (this.courier && this.courier.cid !== cid && (this.courier.res || this.heardAt > now - 5e3)) return respond({ exit: true, reason: "another courier" });
    if (this.courier?.cid !== cid) core.unaccounted(s);
    this.heardAt = now;
    const c = (this.courier = { cid, res: null, wake: null });
    const say = (body) => { if (c.res) { c.res = null; clearTimeout(c.timer); respond(body); } };
    c.res = say;
    // What was written after a Stop is about what comes next, so it waits until this turn has ended.
    c.wake = () => {
      const ready = c.res && !this.interruptAt ? core.hand(s) : [];
      if (ready.length) say({ messages: ready.map((m) => ({ id: m.id, text: `[phone ${this.nonce}] ${m.text}` })) });
    };
    c.timer = setTimeout(() => say({}), 25e3);
    core.changed(s);
    c.wake();
    // Called when the poll's connection closes: without an answer, the courier died.
    return () => {
      if (!c.res) return;
      c.res = null;
      clearTimeout(c.timer);
      this.heardAt = Math.min(this.heardAt, Date.now() - 40e3);
      setTimeout(() => core.changed(s), 6e3).unref?.();
    };
  }
}
