// Claude Code. Its hooks report what happens and carry a phone's answer back (lib/hook.mjs), its transcript is the
// conversation (lib/transcript.mjs), and a message goes into the session's own inbox by way of a courier, a hook that stays
// running as a child of the session.
import crypto from "node:crypto";
import path from "node:path";
import { respond } from "../http.mjs";
import { pressEscape } from "../process.mjs";
import { TranscriptReader } from "../transcript.mjs";

const DENIED = "Denied from the phone.";
const STOPPED = "The user stopped this from their phone.";
const REJECTED = /^The user doesn't want to (?:proceed|take this action)/;

// The same call, whatever order its fields came in. A question comes back with its answers added, so only the questions count.
function callKey(tool, input) {
  const sort = (v) => (Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v);
  return `${tool} ${JSON.stringify(sort(tool === "AskUserQuestion" ? input?.questions : input) ?? null)}`;
}

const ruleText = (r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName);

// What the PermissionRequest hook prints for what a person chose on a phone.
function answer(a, rules, { how, answers }) {
  if (how === "denied") return { behavior: "deny", message: DENIED };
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
      interruptAt: 0, // when a phone asked to stop; honoured by the next tool call for a short while only
      stopping: null,
      wasIdle: true, // when the last prompt came in
      blockedAt: 0, // when a hook last stopped a prompt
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
        core.put(s, rec);
        // The transcript is the surest sign that a turn ended: an interrupt fires no hook on older versions.
        if (rec.kind === "turn") this.idle();
      },
      onRewrite: (list) => core.rewrite(s, list),
      onSignal: (e) => this.evidence(e),
    }).start();
  }

  close() {
    this.reader?.stop();
    clearTimeout(this.stopping);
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

  // Inside tmux an Escape key press stops Claude at once. Elsewhere it stops at its next tool call, and an open prompt that is
  // refused with "interrupt" ends the turn there and then.
  async interrupt(refused) {
    const { s } = this;
    this.interruptAt = Date.now();
    if (!(await pressEscape({ tmux: this.tmux, pid: s.pid }))) return refused ? "now" : "next";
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
      else if (this.core.delivered(this.s, body)) this.interruptAt = 0;
      return respond(res, 200, { ok: true });
    }
    if (route === "/local/event") {
      this.event(body);
      return respond(res, 200, { ok: true });
    }
    if (route === "/local/interrupt") return respond(res, 200, { interrupt: this.takeStop() });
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

  idle() {
    this.interruptAt = 0;
    clearTimeout(this.stopping);
    this.stopping = null;
    this.core.idle(this.s);
  }

  event(body) {
    const { core, s } = this;
    s.lastActivity = Date.now();
    switch (body.event) {
      case "prompt":
        if (body.at <= this.blockedAt) break;
        this.wasIdle = s.state === "idle";
        this.interruptAt = 0;
        return core.began(s);
      case "tooldone":
        this.evidence({ type: "result", id: body.id, tool: body.tool, input: body.input, error: body.ok === false });
        break;
      case "interrupted":
      case "stop":
      case "failed":
        core.closeAsks(s);
        this.idle();
        if (body.event !== "interrupted") core.finished(s, body.event === "stop" ? "done" : "failed");
        break;
      case "end":
        return core.turnOff(s.sid, { why: body.reason === "clear" ? "the conversation was cleared" : "the session ended" });
    }
    return core.changed(s);
  }

  // Asked by the hook before every tool call.
  takeStop() {
    const stop = this.interruptAt > Date.now() - 30e3;
    this.interruptAt = 0;
    return stop;
  }

  // The PermissionRequest hook: a promise of what it should print, and a way to say that it has gone. Null when no phone could
  // answer.
  permission({ tool_name: tool, tool_input: input, permission_suggestions: suggestions = [], cwd, agent_id, agent_type }, { permissionTimeoutSec, questionTimeoutSec }) {
    const { core, s } = this;
    const ask = tool === "AskUserQuestion" ? "question" : tool === "ExitPlanMode" ? "plan" : "permission";
    const rules = suggestions.filter((u) => u?.type === "addRules" && u.behavior === "allow" && Array.isArray(u.rules) && u.rules.length);
    const a = core.ask(s, { ask, tool, input, rule: rules.flatMap((u) => u.rules.map(ruleText)).join(", "), cwd, agent: agent_id ? agent_type || "a subagent" : "" }, ask === "question" ? questionTimeoutSec : permissionTimeoutSec);
    if (!a) return null;
    a.key = callKey(tool, input);
    return { result: a.result.then((d) => (d ? { decision: answer(a, rules, d) } : {})), close: () => core.settle(s, a, "computer") };
  }

  // What the session's own records say about a tool call. A prompt answered at the computer is closed on every phone at
  // once, and an answer sent from a phone is confirmed, or corrected when the computer had answered first: Claude Code
  // ignores the later answer without saying so.
  evidence(e) {
    const { core, s } = this;
    if (e.type === "blocked") { // a hook, ours or another plugin's, stopped a prompt before Claude saw it: no turn begins
      this.blockedAt = e.at;
      if (this.wasIdle) this.idle();
      return;
    }
    const key = callKey(e.tool, e.input);
    const mine = [...s.asks.values()].filter((a) => a.key === key);
    const sent = mine.filter((a) => a.done && !a.sure && a.by).at(-1);
    const a = sent || mine.find((x) => !x.done);
    if (!a) return;
    const text = e.text || "";
    const rejected = e.type === "result" && !!e.error && REJECTED.test(text);
    a.call = e.id || null;
    const elsewhere = a.ask === "question" ? "answered-computer" : rejected ? "denied-computer" : "allowed-computer";
    if (!sent) {
      if (e.type === "result" || a.ask !== "question") core.settle(s, a, elsewhere);
      return;
    }
    if (e.type === "started" && a.ask === "question") return; // it starts either way; the result says whose answers
    let applied;
    if (e.type === "started") applied = a.how.startsWith("allowed");
    else if (a.how === "stopped") applied = rejected || text.includes(STOPPED);
    else if (e.by) applied = e.by === "hook";
    else if (a.how === "denied") applied = !!e.error && text.includes(DENIED);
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
    c.wake = () => {
      const ready = c.res ? core.hand(s) : [];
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
