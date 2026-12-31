// Claude Code. Its hooks report what happens and carry a phone's answer back (lib/hook.mjs), its transcript is the
// conversation (lib/transcript.mjs), and a message goes into the session's own inbox by way of a courier, a hook that stays
// running as a child of the session.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { respond } from "../http.mjs";
import { printOf, stopLine } from "../local.mjs";
import { menuOf } from "../orders.mjs";
import { older } from "../paths.mjs";
import { lastKey, pressEscape, terminalOf } from "../process.mjs";
import { proven } from "../proof.mjs";
import { TranscriptReader, cameBack, tagged, untaggedAll } from "../transcript.mjs";

const DENIED = "Denied from the phone.";
const STOPPED = "The user stopped this from their phone.";
const END_MS = 10e3; // how long the transcript has to show that a turn has ended after a hook said so
const SOON_MS = 10e3; // how long the mod has to come, after a session was shared or slash-rc started
const ANOTHER = { exit: true, reason: "another courier" };
const KEYS = 3; // how often Escape is pressed for one Stop
const SIGNS_MS = 30e3; // signs of somebody at the computer belong together for that long
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
      courier: null, // { cid, res, wake, shown }
      proves: info.proves === true, // whether it has to show a proof (lib/proof.mjs). Not in a session that has been shared since before that came
      heardAt: 0, // when the courier last asked for messages
      mod: { mid: "", res: null, wake: null, heardAt: 0, menu: menuOf(), timer: null }, // slash-rc's part inside Claude Code: when it last asked for orders, and what it said there is
      since: Date.now(),
      interruptAt: 0, // when a phone asked to stop; the next tool call of this turn honours it
      stopping: null, // a Stop that is under way: a promise of how it goes
      halting: null, // the turn for which the courier is to put a line into the inbox that ends it, in Claude's desktop app, as long as a Stop waits for that
      line: null, // … and the last such line: { turn, at, there }, with there: the session has it
      lostMs: 2e3, // how long that has to get there, until another tap on Stop sends a new one
      quiet: null,
      keyMs: 1300, // how long Claude has to show that it has stopped before the key is pressed again. Two within a second mean something else
      quietMs: 5e3, // … and how long without a sign of it until it counts as stopped anyway
      saysMs: 2e3, // how long a phone's No to a subagent has to show in Claude's desktop app, until it counts as too late
      turn: "", // the last turn that began, by the id of its prompt
      turns: new Map(), // the ones heard of -> whether they are over for good
      written: "", // the last one in the transcript
      ending: null,
      typed: new Map(), // the prompts that a hook has told of and the transcript hasn't yet: id -> print, or "" if it didn't say
      barred: [], // and the other way round, the ones that another plugin's hook stopped: { print, at, until }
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

  // Its name for the session, or yours. It has none before the first answer.
  get title() {
    return this.reader?.title || "";
  }

  // Whether it runs in Claude's desktop app, as everything says that is written there. It has no terminal, and a dialog for every prompt at once.
  get inApp() {
    return /^claude-desktop/.test(this.reader?.builder?.entrypoint || "");
  }

  // What a phone is told when the session has ended, if it stays there then (`ended` in the core). The app ends the process of one that isn't on its screen
  // when it wants the memory, or after a while, and starts another once somebody opens it. It doesn't tell whether it was that, or a person.
  get closed() {
    return this.inApp ? { why: "it was closed in the Claude app", words: "This session was closed in the Claude app. The app also does that by itself, with sessions that aren't on its screen." } : undefined;
  }

  // What to say about a picture: its inbox takes nothing but words.
  get look() {
    return "Look at it with the Read tool before you answer";
  }

  // ---- what the core asks

  update({ transcript, tmux }) {
    if (transcript) this.transcript = transcript;
    if (tmux) this.tmux = tmux;
  }

  // What to know again after the daemon restarts.
  keep() {
    return { nonce: this.nonce, transcript: this.transcript, tmux: this.tmux, ...(this.proves ? { proves: true } : {}) };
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
    this.missing(SOON_MS + 100);
  }

  close() {
    this.reader?.stop();
    clearTimeout(this.quiet);
    clearTimeout(this.ending);
    this.courier?.res?.({ exit: true });
    clearTimeout(this.mod.timer);
    this.mod.res?.({ exit: true });
  }

  online() {
    return this.heardAt > Date.now() - 45e3;
  }

  output(id) {
    return this.reader?.output(id) || null;
  }

  // ---- orders, by way of slash-rc's mod, which runs inside Claude Code (hooks/mod.mjs)

  // Whether it can switch the model and run commands: "ok", or why not (lib/orders.mjs).
  takesOrders() {
    if (this.mod.heardAt > Date.now() - 45e3) return "ok";
    const { version = "" } = this.reader?.builder || {};
    if (version && older(version, this.inApp ? "2.1.286" : "2.1.287")) return "old"; // no mods there
    return Date.now() - this.since < SOON_MS ? "soon" : "mods";
  }

  get menu() {
    return this.mod.menu;
  }

  // There is one, or there may be. The mod takes it when it next asks, or now if it is waiting for one.
  order() {
    this.mod.wake?.();
  }

  // The mod asks for one, and says how those went that it had. `respond` answers its long poll. There is one mod in a session: when Claude Code loads its plugins
  // again the new one takes over, and nobody can say how that went which the old one had.
  modAsks({ mid, menu, did }, respond) {
    const { core, s, mod } = this, anew = mod.mid !== mid;
    if (did) {
      if (!anew) core.orders.went(s.sid, did);
      return respond({}); // it waits for the next one with another request
    }
    mod.res?.(anew ? { exit: true } : {});
    if (anew) core.orders.lost(s.sid);
    if (menu) mod.menu = menuOf(menu);
    Object.assign(mod, { mid, heardAt: Date.now() });
    const say = (body) => { if (mod.res === say) { mod.res = null; clearTimeout(timer); respond(body); } }, timer = setTimeout(() => say({}), 25e3);
    mod.res = say;
    mod.wake = () => { const order = mod.res && core.orders.next(s.sid, mid); if (order) mod.res({ order }); };
    core.changed(s);
    mod.wake();
    return () => {
      if (mod.res !== say) return;
      mod.res = null;
      clearTimeout(timer);
      mod.heardAt = Math.min(mod.heardAt, Date.now() - 40e3); // it comes back in a moment, or Claude Code has ended
      this.missing(6e3);
    };
  }

  // Looks again after a while whether the mod is there.
  missing(ms) {
    clearTimeout(this.mod.timer);
    this.mod.timer = setTimeout(() => {
      if (this.takesOrders() !== "ok") this.core.orders.lost(this.s.sid);
      this.core.changed(this.s);
    }, ms);
    this.mod.timer.unref?.();
  }

  // Messages are waiting: the courier takes them when it next asks, or now if it is waiting for some.
  deliver() {
    this.courier?.wake?.();
  }

  // Whether Stop refuses this prompt too: not if it is a helper's that works in the background.
  stops(ask) {
    return !ask.agent || this.waitsFor(ask.helper);
  }

  // Whether it can be denied. A question as well: that ends the turn, as Escape in the question does at the computer.
  refuses() {
    return true;
  }

  // Whether it is only clear a moment later that such an answer of a phone counted (`follow`). Until then nobody is told.
  late(a, how) {
    return how === "denied" && !!a.look;
  }

  // Whether Claude waits for this subagent, which then ends with the turn. The transcript shows who was sent off to work in the
  // background. The ones it doesn't know were sent off by those, or by a workflow.
  waitsFor(id) {
    const { builder } = this.reader || {};
    return !!builder && !builder.sent.has(id) && builder.waits();
  }

  // Inside tmux an Escape key press stops Claude at once, and in Claude's desktop app a line in the session's inbox. Elsewhere it stops at its
  // next tool call, and an open prompt that is refused with "interrupt" ends the turn there and then. Helpers in the background go on, and
  // Claude hears from them.
  interrupt(refused) {
    return (this.stopping ??= this.halt(refused).finally(() => { this.stopping = null; }));
  }

  // "now" if the turn has ended, and "next" if it will before its next tool call.
  async halt(refused) {
    const { s, turn } = this;
    this.refusedAt = Date.now();
    if (this.resting) {
      this.idle(); // it only waited for them
      return "now";
    }
    this.interruptAt = Date.now();
    const over = () => s.state === "idle" || this.turn !== turn;
    const soon = async () => { for (const end = Date.now() + this.keyMs; !over() && Date.now() < end;) await sleep(50); };
    if (refused) await soon();
    // The key goes to whatever is in front there: an open menu takes it to close, and vim's INSERT mode to end. So it counts only once
    // the turn is over, and is pressed again until then. The prompt of a helper that goes on would take it for a No, which nobody said.
    const inTheWay = () => [...s.asks.values()].some((a) => a.still && a.helper && !this.waitsFor(a.helper));
    let keys = 0, first = 0, at = 0;
    while (keys < KEYS && !over() && !inTheWay() && (await pressEscape({ tmux: this.tmux, pid: s.pid }))) {
      this.pressed = Date.now(); // that key was ours
      if (!keys++) [first, at] = [this.pressed, s.lastActivity];
      await soon();
    }
    // That a line can go before everything else, and ends the turn, isn't documented. If it ever does nothing, Claude stops at its next tool call.
    // A command that is running ends first, and one line that waits for that is enough: a second one could end a later turn. But one that never got into
    // the session, because the courier was late with it, say, has been lost, and the next tap sends another.
    if (this.inApp && !over()) {
      const mine = () => (this.line?.turn === turn ? this.line : null);
      while (mine() && !mine().there && !over() && Date.now() - mine().at < this.lostMs) await sleep(50);
      if (!over() && !mine()?.there) {
        this.halting = turn;
        this.courier?.wake?.();
        await soon();
        this.halting = null; // for later it isn't
      }
    }
    if (over()) return "now";
    // Older versions leave no trace when Claude is stopped before it said anything. If it does go on, its next tool call is stopped.
    const { last } = this.reader?.builder || {};
    clearTimeout(this.quiet);
    if (keys && !(last?.prompt === this.turn && last.said)) this.quiet = setTimeout(() => { if (s.lastActivity === at) this.idle(); }, Math.max(0, first + this.quietMs - Date.now()));
    return refused && !keys ? "now" : "next";
  }

  // ---- what its hooks say

  // A request from one of them, on the daemon's private socket.
  async hook(route, { body, query, res, config, proof }) {
    // What a phone sends is for the session's own courier, and not for a command of the model's that says it was one.
    const courier = route === "/local/courier" || route === "/local/delivered", shown = courier && proven(proof);
    if (courier && this.proves && !shown) return respond(res, 200, { exit: true, reason: "no proof" });
    this.foundTranscript(body.transcript || query.get("transcript"));
    if (route === "/local/courier") {
      this.core.knowProcess(this.s, Number(query.get("pid"))); // the courier's parent, which is Claude Code itself
      if (query.get("lost")) {
        if (this.elsewhere(query.get("cid") || "")) return respond(res, 200, ANOTHER); // the session's own courier has an inbox
        this.core.deafened(this.s, `This session can't take messages any more: your computer has cleared away the file they come in by. ${this.inApp ? "Close the session in the Claude app, open it again" : "End Claude Code there, open the session again with claude --resume"}, and type /slash-rc. Until then you can follow it and answer its prompts.`);
        return respond(res, 200, { exit: true, reason: "no inbox" });
      }
      const gone = this.courierAsks(query.get("cid") || "", (r) => respond(res, 200, r), shown);
      if (gone) res.on("close", gone);
      return;
    }
    if (route === "/local/mod") {
      if (!proven(proof)) return respond(res, 200, { exit: true, reason: "no proof" });
      if (typeof body.mid !== "string" || !body.mid) return respond(res, 400, { error: "mid" });
      const gone = this.modAsks(body, (r) => respond(res, 200, r));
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
    // Before every call. read: the file it is about to look at, if that may be a picture from a phone.
    if (route === "/local/interrupt") return respond(res, 200, { interrupt: this.toStop(query.get("prompt") || "", query.get("agent") || ""), allow: this.core.mayRead(this.s, query.get("read")) });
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

  // at: when the turn began, or 0 if nothing says so.
  running(prompt, at = Date.now()) {
    const known = this.turns.has(prompt);
    if (this.turns.get(prompt) || (known && prompt !== this.turn)) return;
    clearTimeout(this.ending);
    if (this.s.state === "working" && !this.resting && (!prompt || prompt === this.turn)) return;
    if (!known) this.interruptAt = 0; // that was for the one before
    this.resting = false;
    this.end = null;
    this.know(prompt, false);
    this.core.began(this.s, at);
    this.deliver();
  }

  // how: "done", "failed", or "stopped" by a person, who needn't be told. An end that isn't sure can still turn out to be none.
  ended(prompt, how, sure = true) {
    const known = this.turns.has(prompt), last = !known || prompt === this.turn;
    if (this.turns.get(prompt)) return;
    if (known) this.turns.set(prompt, sure);
    if (!last) return;
    if (prompt && !known) this.interruptAt = 0; // that was for the one before
    const news = this.s.state !== "idle" || (!!prompt && !known);
    clearTimeout(this.ending);
    if (prompt) this.know(prompt, sure);
    this.core.closeAsks(this.s, how === "stopped" ? "stopped" : "computer");
    if (how === "done" && this.helpers.size) {
      if (news && !this.interruptAt) return this.rest();
      how = "stopped"; // whoever stopped it doesn't wait for them
    }
    if (sure) this.interruptAt = 0;
    this.idle();
    if (news && how !== "stopped") this.core.finished(this.s, how);
  }

  // ---- helpers: subagents and workflows that work in the background. Claude ends its turn while they do, and begins another when one
  // has reported. It is done only when they are, so until then the session goes on working. The transcript shows them go and come
  // back, and the Stop hook says how many there are.

  helping() {
    return [...this.helpers.values()].filter(Boolean).length;
  }

  rest() {
    this.resting = true;
    if (this.s.state !== "working") this.core.began(this.s, 0); // its end is all that was heard of this turn
    this.s.began = 0; // no turn is running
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
    if (out) return void this.helpers.set(id, true);
    const had = this.helpers.delete(id);
    this.left((helper) => helper === id);
    if (had && this.resting && !this.helpers.size) this.wait();
  }

  // Helpers that have ended ask nothing any more. After a No at the computer nothing else says that this one did.
  left(ended) {
    const gone = (id) => ended(id) || (!this.helpers.size && !this.waitsFor(id));
    for (const a of [...this.s.asks.values()].filter((x) => x.helper)) {
      if (gone(a.helper)) a.look?.(); // its own transcript may say more
      if (a.still && gone(a.helper)) this.core.confirm(this.s, a, "computer");
      else if (!a.done && ended(a.helper)) this.core.settle(this.s, a, "computer");
    }
  }

  // The ones at work when Claude ended this turn, as Claude Code counts them.
  counted(prompt, ids) {
    if (!Array.isArray(ids) || (this.turns.has(prompt) && prompt !== this.turn)) return;
    const had = this.helpers;
    this.helpers = new Map(ids.map((id) => [id, true]));
    this.left((helper) => had.has(helper) && !this.helpers.has(helper));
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
    this.core.changed(this.s); // it may have a name now
    for (const id of out) if (!this.helpers.has(id)) this.helpers.set(id, false);
    if (!last) return;
    for (const p of prompts) if (p !== last.prompt) this.turns.set(p, true);
    this.written = last.prompt;
    if (last.over) this.ended(last.prompt, "stopped");
    else this.running(last.prompt, last.at);
  }

  idle() {
    this.resting = false;
    clearTimeout(this.quiet);
    this.core.idle(this.s);
    this.deliver();
  }

  event(body) {
    const { core, s } = this, { prompt = "" } = body;
    s.lastActivity = Date.now();
    switch (body.event) {
      case "prompt": {
        const now = Date.now();
        this.barred = this.barred.filter((b) => b.until > now);
        const i = this.barred.findIndex((b) => (b.print && body.print ? b.print === body.print : body.at <= b.at));
        if (i >= 0) this.barred.splice(i, 1); // it never got to Claude
        else {
          if (prompt && !this.turns.has(prompt)) this.typed.set(prompt, body.print || "");
          if (this.typed.size > 50) this.typed.delete(this.typed.keys().next().value);
          this.running(prompt);
        }
        break;
      }
      case "tooldone": // so it had started, however it went: no such hook runs for a call that was refused
        this.evidence({ type: "started", id: body.id, tool: body.tool, input: body.input, agent: body.agent });
        break;
      case "interrupted":
        this.ended(prompt, "stopped");
        break;
      case "halted":
        this.evidence({ type: "halted" });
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
        this.reader?.read(); // the last words may have been written just now
        if (body.reason === "clear") core.orders.cleared.ended(s);
        return body.reason === "clear" ? core.turnOff(s.sid, { why: "the conversation was cleared" }) : core.ended(s);
    }
    return core.changed(s);
  }

  // Asked by the hook before every tool call. A Stop is for every call of its turn until that has ended: the first one may be that
  // of a subagent Claude waits for, and Claude would go on.
  toStop(prompt, agent) {
    this.typed.delete(prompt); // it did get to Claude
    if (prompt && !agent) this.running(prompt);
    return this.interruptAt > 0 && (!prompt || prompt === this.turn) && (!agent || this.waitsFor(agent));
  }

  // The PermissionRequest hook: a promise of what it should print, and a way to say that it has gone. Null when no phone could
  // answer.
  permission({ tool_name: tool, tool_input: input, permission_suggestions: suggestions = [], cwd, agent_id, agent_type, notes }, { permissionTimeoutSec, questionTimeoutSec }) {
    const { core, s } = this;
    if (tool === "Read" && core.mayRead(s, input?.file_path)) return { result: Promise.resolve({ decision: { behavior: "allow" } }), close() {} }; // a hook from before an update doesn't say so earlier
    const ask = tool === "AskUserQuestion" ? "question" : tool === "ExitPlanMode" ? "plan" : "permission";
    const rules = suggestions.filter((u) => u?.type === "addRules" && u.behavior === "allow" && Array.isArray(u.rules) && u.rules.length);
    const alone = !!agent_id && !this.waitsFor(agent_id) && !this.inApp;
    const a = core.ask(s, { ask, tool, input, rule: rules.flatMap((u) => u.rules.map(ruleText)).join(", "), cwd, agent: agent_id ? agent_type || "a subagent" : "", agentOnly: true, alone, notes: Array.isArray(notes) ? notes : [] }, ask === "question" ? questionTimeoutSec : permissionTimeoutSec);
    if (!a) return null;
    Object.assign(a, { key: callKey(tool, input, agent_id), helper: agent_id || "" });
    if (alone) this.lend(a);
    else if (agent_id && this.inApp) this.follow(a);
    const result = a.result.then((d) => {
      if (!agent_id && (d?.how === "denied" || d?.how === "stopped")) this.refusedAt = Date.now();
      return d ? { decision: answer(a, rules, d) } : {};
    });
    // One that was open when a phone refused another, or stopped the turn, fell with that. Nobody closed it at the computer.
    return { result, close: () => core.settle(s, a, !agent_id && a.created <= this.refusedAt ? "stopped" : "computer") };
  }

  // In Claude's desktop app our hook goes on after somebody has answered there. A No to a helper is in the transcript that it has of its own, at once. An
  // Allow is nowhere until the call has ended. So if a phone's No isn't there a moment later, somebody had answered in the app, and how will show then.
  follow(a) {
    const { core, s } = this;
    if (!/^[\w-]+$/.test(a.helper)) return;
    const file = path.join(this.transcript.replace(/\.jsonl$/, ""), "subagents", `agent-${a.helper}.jsonl`);
    let size = 0, timer = null;
    const look = () => {
      clearTimeout(timer);
      if (s.asks.get(a.id) !== a || (a.done && a.sure && !a.still && !a.tried) || core.get(s.sid) !== s) return;
      try {
        const now = fs.statSync(file).size;
        if (now !== size) for (const r of cameBack(file, a.created)) this.evidence({ ...r, agent: a.helper });
        size = now;
      } catch { /* its end will tell */ }
      const waits = a.held && !a.sure;
      if (waits && Date.now() - a.at > this.saysMs) {
        a.tried = a.by;
        core.confirm(s, a, "answered-computer");
      }
      timer = setTimeout(look, waits ? 100 : 500);
      timer.unref();
    };
    a.look = look;
    a.result.then(look);
    look();
  }

  terminal() {
    return terminalOf(this.s.pid);
  }

  // For a subagent in the background Claude Code in a terminal opens its own dialog only when the hook is over, and until then says
  // nothing. So a phone has such a prompt only while somebody would hear of it there, and until somebody types at the computer.
  // Not before their fingers rest, though: the dialog would take what they type for an answer. One sign and then silence is nobody:
  // terminals tell Claude Code by themselves that their window isn't in front any more, as when somebody locks the screen and goes.
  async lend(a) {
    const { core, s } = this, tty = await this.terminal();
    let last = lastKey(tty), signs = [];
    const look = () => {
      if (a.done) return;
      const key = lastKey(tty), now = Date.now();
      if (key !== last && Math.abs(key - this.pressed) >= 2000) signs.push(key);
      last = key;
      signs = signs.filter((t) => t > now - SIGNS_MS);
      if (!core.reachable(s) || (signs.at(-1) - signs[0] >= 1000 && now - key > this.restMs)) return core.settle(s, a, "expired");
      setTimeout(look, 1000).unref();
    };
    look();
  }

  // What the session's own records say about a tool call. A prompt answered at the computer is closed on every phone at
  // once, and an answer sent from a phone is confirmed, or corrected when the computer had answered first: Claude Code
  // ignores the later answer without saying so. Nothing counts as allowed there that didn't run.
  evidence(e) {
    const { core, s } = this;
    if (e.type === "helper") return this.helper(e);
    if (e.type === "title") return core.changed(s);
    if (e.type === "command") return core.orders.ran(s.sid, e.name.replace(/^\//, ""), e.args, e.by);
    if (e.type === "turn") {
      if (e.prompt) this.written = e.prompt;
      this.typed.delete(e.prompt);
      return e.state === "on" ? this.running(e.prompt, e.at) : this.ended(e.prompt, e.state);
    }
    if (e.type === "stopping") return void (this.line && (this.line.there = true));
    if (e.type === "halted") return void (this.turn === this.line?.turn && this.ended(this.turn, "stopped")); // our line has come up, so what it was for is over
    if (e.type === "blocked") { // a hook, ours or another plugin's, stopped a prompt before Claude saw it: no turn begins
      const print = e.text ? printOf(e.text) : "";
      for (const m of untaggedAll(e.text || "", this.nonce)) core.bounced(s, m.text, m.msg);
      const told = [...this.typed].findLast(([, p]) => !p || !print || p === print)?.[0];
      if (told) this.typed.delete(told);
      else this.barred.push({ print, at: e.at, until: Date.now() + END_MS }); // the hook that tells of it is the slower one
      if (told ? told === this.turn : !this.turn) this.ended(this.turn, "stopped");
      else if (this.turns.get(this.turn) && !this.resting) this.idle(); // a message from a phone counts as work from the moment it is handed over
      return;
    }
    if (e.type === "dropped") { // Claude Code itself didn't want what it got last from here, too much at once, say
      if (this.line && !this.line.there && e.at >= this.line.at) return void (this.line = null); // that was a Stop
      core.bounced(s); // a phone's message: no turn begins
      if (this.turns.get(this.turn) && !this.resting) this.idle();
      return;
    }
    const key = callKey(e.tool, e.input, e.agent);
    const mine = [...s.asks.values()].filter((a) => a.key === key);
    const text = e.text || "", ran = e.type === "started" || e.became === "ran", refused = e.became === "refused";
    const settled = e.id && mine.find((a) => a.call === e.id && a.done && a.sure && !a.still);
    if (settled && !(ran && settled.how === "computer")) return; // more about a call whose prompt is settled, unless that was only a guess
    const sent = mine.filter((a) => a.done && !a.sure && a.by).at(-1);
    const a = settled || sent || mine.find((x) => !x.done || x.still || x.tried);
    if (!a || (e.type === "started" && a.ask === "question")) return; // a question starts either way; the result says whose answers, and whether there are any
    a.call = e.id || null;
    const elsewhere = ran ? (a.ask === "question" ? "answered-computer" : "allowed-computer") : { refused: "denied-computer", stopped: "stopped", open: "ended", timeout: "timeout" }[e.became] || "computer";
    if (e.after) a.after = e.after;
    if (a.tried) { // a phone said No, and that had shown no effect
      const { tried } = a;
      a.tried = null;
      return refused && e.by !== "user_reject" ? core.confirm(s, a, "denied", tried) : core.confirm(s, a, elsewhere);
    }
    if (settled || a.still) return core.confirm(s, a, elsewhere);
    if (!sent) return void core.settle(s, a, elsewhere);
    const no = a.how === "denied" || a.how === "stopped";
    let applied;
    if (no) applied = text.includes(a.how === "denied" ? DENIED : STOPPED) || (refused && e.by !== "user_reject");
    else if (e.became === "") applied = a.how !== "answered"; // an error, and nothing says that it didn't run
    else if (!ran) applied = false;
    else if (e.by) applied = e.by === "hook";
    else applied = a.how !== "answered" || !text || Object.entries(a.answers || {}).every(([q, v]) => (e.answers ? e.answers[q] === v : text.includes(v)));
    core.confirm(s, a, applied ? null : elsewhere);
  }

  // Whether another courier than this one is at work for the session.
  elsewhere(cid) {
    const was = this.courier;
    return !!was && was.cid !== cid && (!!was.res || this.heardAt > Date.now() - 5e3);
  }

  // The courier asks for messages; `respond` answers its long poll. One courier per session: a second is told to leave while
  // the first is still polling. What an earlier one took and never accounted for may or may not have reached Claude, so it is
  // marked unknown and only a person can send it again. shown: this one had a proof. It takes over from one that has none, once that is waiting, and
  // from then on it takes a proof.
  courierAsks(cid, respond, shown = false) {
    const { core, s } = this, now = Date.now(), was = this.courier;
    if (this.elsewhere(cid)) {
      if (!shown || was.shown || !was.res) return respond(ANOTHER);
      was.res(ANOTHER);
    }
    if (shown && !this.proves) {
      this.proves = true;
      core.save(s);
    }
    if (this.courier?.cid !== cid) core.unaccounted(s);
    this.heardAt = now;
    const c = (this.courier = { cid, res: null, wake: null, shown });
    const say = (body) => { if (c.res) { c.res = null; clearTimeout(c.timer); respond(body); } };
    c.res = say;
    // What was written after a Stop is about what comes next, so it waits until this turn has ended.
    c.wake = () => {
      if (c.res && this.halting !== null && this.halting === this.turn && s.state !== "idle") {
        [this.halting, this.line] = [null, { turn: this.turn, at: Date.now(), there: false }]; // once
        return say({ stop: { text: stopLine(this.nonce), until: Date.now() + 1000 } });
      }
      const ready = c.res && !(this.interruptAt && s.state !== "idle") ? core.hand(s) : [];
      if (ready.length) this.line = null; // from now on these are what went last
      for (const m of ready) m.mark = crypto.randomBytes(3).toString("hex");
      if (ready.length) say({ messages: ready.map((m) => ({ id: m.id, text: tagged(this.nonce, { mark: m.mark, text: core.pictures.behind(s.sid, core.words(m), m.pictures, this.look) }) })) });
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
