// One conversation of agy's, followed for the daemon: what `Share` (lib/harness/client.mjs) asks for and has to be told.
//
// There is no way into agy from outside. It has hooks: programs that it runs at each step, and waits for. So a phone's part in the
// conversation goes through what they answer:
//
//   PreToolUse      before a call: it waits for the phone's Allow or Deny
//   PostInvocation  after a reply and the calls in it: it brings along what the phone has sent. At the end of a turn, or after a Deny
//                   or a Stop, it waits for that, which keeps agy from asking the model again and from going back to its prompt
//   Stop            the same where a turn ends in another way: after /slash-rc itself, or when the model couldn't be reached
//
// That is what "the phone has the session" means here (`away`). Esc in the terminal ends whatever waits, and that is all this hears of
// it. The computer has the session then: prompts open there, agy goes back to its prompt, and the phone follows. Any other key only
// brings a prompt there that the phone has.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Share } from "../../lib/harness/client.mjs";
import { read } from "../../lib/harness/typed.mjs";
import { alive as answering } from "../../lib/local.mjs";
import { pictured, told } from "../../lib/pictures.mjs";
import { lastKey, terminalOf } from "../../lib/process.mjs";
import { onBlack } from "../../lib/qr.mjs";
import { Tail } from "../../lib/tail.mjs";
import { Log, PLAIN, answered, notes, pathOf, prompt, refused } from "./records.mjs";

const HARNESS = { id: "antigravity", app: "Antigravity", who: "Antigravity", command: "/slash-rc" };

const ON = {}; // agy goes on as if slash-rc weren't there, with its own prompt if it has one. Never for a call that the phone was asked about: see unasked
const ENOUGH = { injectSteps: [{ errorMessage: { userMessage: `${PLAIN}Stopped from your phone.` } }], terminationBehavior: "terminate" };
const ALLOWED = { decision: "auto_approve" }, DENIED = { decision: "deny", reason: "The user denied this." }, STOPPED = { decision: "deny", reason: "The user stopped this from their phone." };

const BACK = "The computer has this session again. You can follow it here, and a message gets in while Antigravity is working. Type /slash-rc there to have it here.";
const LOST = "The computer lost touch with slash-rc, so it took this session back. Type /slash-rc there to have it here.";
const SILENT = "slash-rc doesn't answer, so this session isn't shared now. Type /slash-rc to try again."; // for whoever typed something at the computer

const STOPS = 10; // how often in one turn agy lets a Stop hook go on
const TIMES = {
  look: 1000, // how often the transcript is read while no hook comes
  quiet: 700, // how long nothing has to go on until a turn is over: what was typed meanwhile follows at once
  report: 300, // how long agy takes to have a message for the model ready when something in the background has ended
  lost: 20e3, // how long the daemon can be gone, as for an update, or hang, until the computer gets the session back
  still: process.platform === "linux" ? 9e3 : 2e3, // how long no key is pressed at the computer until a prompt opens there (see lastKey)
  file: 5000, // when a call should have come back, unless agy asks about it: one for a file, or a command that agy doesn't wait for,
  other: 60e3, // and any other
};

// Whether somebody goes on from their phone now, after what they typed behind /slash-rc and the answer to it: the session is on, there is a
// code to scan, or the phone was let in. Not if they only had a look, or still have to type the number here that their phone shows.
export function forThePhone(text, lines) {
  return read(text).what !== "status" && /^(Remote control is (already )?on|Scan this|Paired:)/.test(lines[0]) && !lines.some((l) => l.includes("/slash-rc confirm "));
}

// The files that a process has open.
function openFiles(pid) {
  if (process.platform === "linux") return fs.readdirSync(`/proc/${pid}/fd`).flatMap((fd) => { try { return [fs.readlinkSync(`/proc/${pid}/fd/${fd}`)]; } catch { return []; } });
  return execFileSync("/usr/sbin/lsof", ["-nPw", "-a", "-p", String(pid), "-Fn"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter((l) => l[0] === "n").map((l) => l.slice(1));
}

// Whether agy asks when a hook tells it to. It does in every mode but `always-proceed`, which it has from how it was started, or from
// settings.json. It reads that when it starts, and again when it saves an "always allow"; /config changes both. agy writes to the file for other
// reasons, too. So if it is newer than this agy, what counts is what agy's log says that it started with, that the file says nothing else now, and
// that nobody has typed /config since, in any agy: history.jsonl has what was typed. What can't be told counts as no.
export function asks(agy, transcriptPath) {
  try {
    const now = Date.now(), said = execFileSync("ps", ["-ww", "-o", "etime=", "-o", "args=", "-p", String(agy)], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    const [, days = 0, hours = 0, minutes, seconds, args] = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s+(.*)/s.exec(said);
    if (/(^|\s)--?(dangerously-skip-permissions|settings|remote-agent)\b/.test(args)) return false;
    const began = now - 1000 * (((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds) + 1); // no later than it did
    const root = String(transcriptPath).split(`${path.sep}brain${path.sep}`)[0], file = path.join(root, "settings.json"), good = (mode) => ["", "request-review", "proceed-in-sandbox", "strict"].includes(mode);
    if (!good(JSON.parse(fs.readFileSync(file, "utf8")).toolPermission ?? "")) return false;
    if ([fs.statSync(file), fs.lstatSync(file)].every((s) => Math.max(s.mtimeMs, s.ctimeMs) < began)) return true;
    const log = fs.readFileSync(openFiles(agy).find((f) => /\/log\/cli-[^/]*\.log$/.test(f)), "utf8");
    if (!good(/^I.* CLI settings initialized: .*\btoolPermission=(.*)$/m.exec(log)[1])) return false; // the first one: nothing of the model's comes before it
    const typed = fs.readFileSync(path.join(root, "history.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.timestamp >= began);
    return typed.length > 0 && !typed.some((l) => /^\s*\/(config|settings)\b/.test(l.display)); // at least /slash-rc is in there
  } catch {
    return false;
  }
}

// The answer to agy when the phone was asked and nobody has allowed it there. An empty one would leave the call to agy, which does much without
// asking in `accept-edits`, `auto` and `always-proceed`. A question is asked in any case, and agy would first ask whether it may.
export const NOBODY = "The user's phone was asked about this, and nobody allowed it.";
export function unasked({ transcriptPath, toolCall }, agy) {
  if (toolCall.name === "ask_question") return ON;
  if (asks(agy, transcriptPath)) return { decision: "force_ask", reason: "Your phone was asked about this, and nobody has answered there." };
  return { decision: "deny", reason: `${NOBODY} Antigravity can't ask in the terminal, because its tool permission is always-proceed or can't be told. So this wasn't done, and nothing like it is until the user writes the next prompt. Tell them.` };
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

export class Session {
  // over(): there is nothing left to follow. For tests: `line`, another socket for Share, `times`, what says which terminal agy is in, and `unasked`.
  constructor(sid, { over = () => {}, line, times, terminal = terminalOf, instead = unasked } = {}) {
    Object.assign(this, {
      sid, over, line, times: { ...TIMES, ...times }, terminal, instead, agy: 0, tty: "", share: null, tail: null, log: null, timer: null, done: false, commanded: null,
      away: false, held: null, looks: {}, // whether the phone has the session, the hook that waits at the end of a turn, and see `lasts`
      busy: false, since: 0, resting: "", rested: 0, quiet: null, // a turn as a phone sees it; and how agy's loop ended ("" while it runs), and when
      stopping: "", // a Stop or a Deny from the phone that hasn't ended the turn yet: "now" if nothing comes before its end, else "next"
      mail: [], asks: new Map(), asked: 0, allowed: new Set(), calls: new Map(),
      helpers: new Set(), flows: new Set(), // the subagents at work, and the workflows, by the step that began them
      known: new Map(), halted: new Set(), // of a subagent: { name, by }, the conversation that sent for it. And those that were denied something
      news: false, round: 0, hints: [], // whether agy has something for the model from the background, how often it has asked it, and what to add
    });
  }

  // What Share asks for.
  get handlers() {
    return {
      conversation: () => [...this.log.recs.values()],
      working: () => this.busy,
      prompts: () => [...this.asks.values()].filter((a) => !a.left && a.prompt.notes).map((a) => a.prompt),
      message: (m) => this.message(m),
      answer: (id, a) => this.answer(id, a),
      stop: () => this.stop(),
      off: () => { if (!this.commanded) this.finish(); },
    };
  }

  // The first hook to come is the one that a person's /slash-rc has set off.
  begin({ agy, transcriptPath, workspacePaths, cwd = "" }) {
    const dir = workspacePaths?.[0] || cwd;
    this.agy = agy;
    this.share = new Share({ harness: HARNESS, sid: this.sid, cwd: dir, title: path.basename(dir), can: { pictures: true } }, this.handlers, this.line);
    const near = path.join(transcriptPath, "../../steps/");
    this.tail = new Tail(transcriptPath, {
      build: (put, heard) => (this.log = new Log(put, heard, (text) => this.arrived(text), near)),
      onRecord: (rec) => this.share.put(rec), onRewrite: () => this.tell(), onSignal: (what) => this.heard(what),
    }).start({ pollMs: this.times.look });
    this.timer = setInterval(() => this.look(), this.times.look);
    this.terminal(agy).then((tty) => { this.tty = tty; });
  }

  // One step of agy's, which waits until `hook.answer()`.
  take(hook) {
    const e = hook.event;
    if (!this.share) this.begin(e);
    this.tail.read(); // what led to this step has been written down by now
    if (e.conversationId !== this.sid) return this.helper(hook);
    if (e.hookEventName === "PreInvocation" && !e.invocationNum) this.fresh();
    this.log.settle();
    if (typeof e.command === "string") return this.command(hook);
    switch (e.hookEventName) {
      case "PreInvocation":
        clearTimeout(this.quiet);
        Object.assign(this, { resting: "", news: false, round: this.round + 1 });
        this.log.open = true;
        this.work();
        return (!this.stopping && this.hand(hook)) || hook.answer(this.hints.length ? { injectSteps: this.hinted() } : ON);
      case "PreToolUse":
        return this.call(hook);
      case "PostToolUse":
        this.returned(e);
        return hook.answer(ON);
      case "PostInvocation":
        this.through(e);
        this.rested = Date.now();
        if (this.stopping) return this.rest(hook, "stopped");
        if (this.away && this.log.answered) return this.rest(hook, "done");
        return this.hand(hook) || hook.answer(ON);
      case "Stop":
        this.through(e);
        this.rested = Date.now();
        if (e.fullyIdle) for (const left of [this.helpers, this.flows]) left.clear(); // one that was ended in agy's own list isn't heard of again
        if (e.error) this.log.note(`Antigravity stopped: ${e.error}`);
        if (e.executionNum >= STOPS) this.back();
        return this.rest(hook, e.error ? "failed" : this.stopping ? "stopped" : this.resting || "done");
      default:
        return hook.answer(ON);
    }
  }

  // What a person typed after /slash-rc. The answer is for them: agy shows it, and the model isn't asked.
  async command(hook) {
    const { command } = hook.event;
    let mine;
    const said = await new Promise((resolve) => {
      this.commanded = mine = resolve;
      this.share.command(command).catch((e) => ({ lines: [e.message] })).then(resolve);
    });
    if (this.commanded !== mine) return; // Esc, and something else was typed: that says how it goes on
    this.commanded = null;
    if (this.share.shared && forThePhone(command, said.lines) && !hook.over) this.away = true;
    const lines = [...said.lines, ...(this.away ? ["This session waits for your phone now. Press Esc to type here again."] : []), ...(said.qr ? [onBlack(said.qr)] : [])];
    hook.answer({ injectSteps: [{ errorMessage: { userMessage: PLAIN + lines.join("\n") } }], terminationBehavior: "terminate" });
    if (said.silent) this.finish("turned off"); // or a daemon that goes on after all would share it behind everybody's back
    else if (!this.share.shared) this.finish();
  }

  // ---- turns

  work() {
    if (this.busy) return;
    this.busy = true;
    this.since = Date.now();
    this.share.turn("began");
  }

  // agy's loop has come to its end, or would now.
  rest(hook, how) {
    this.resting = how;
    if (this.hand(hook)) return;
    if (how === "stopped") this.end(how);
    hook.on = how === "stopped" && hook.event.hookEventName === "PostInvocation" ? ENOUGH : ON;
    if (this.away) this.held = hook;
    else hook.answer(hook.on);
    if (this.news) this.wake();
    else this.settle();
  }

  get helping() {
    return this.helpers.size + this.flows.size > 0;
  }

  // Whether the main turn is over: agy is at its prompt, or would be if no hook held it.
  get atRest() {
    return !this.busy || !!this.resting;
  }

  // For a phone, a turn is done when nothing goes on any more. A subagent works on after the reply that sent for it, and what it reports
  // in the end starts agy's loop again. So does a workflow, which sends for subagents of its own.
  settle() {
    clearTimeout(this.quiet);
    if (this.resting && !this.helping) this.quiet = setTimeout(() => this.end(this.resting), this.times.quiet);
  }

  end(how) {
    clearTimeout(this.quiet);
    this.stopping = "";
    if (!this.away) this.giveBack(true);
    if (!this.busy) return;
    this.busy = false;
    for (const a of this.asks.values()) if (!a.prompt.agent) this.asks.delete(a.id); // the daemon closes them; a subagent's can outlive the turn
    if (how === "stopped") this.news = false;
    this.close(how);
    this.share.turn(how);
  }

  // A new turn begins. If one was still running, Esc has ended it before agy had anything to write down.
  fresh() {
    if (this.busy && !this.resting) this.heard("cut");
    else if (this.log.waiting) this.log.end();
  }

  close(how) {
    this.log.end(how, { ms: this.rested - this.since, helpers: this.helping });
    this.since = Date.now();
  }

  // Something in the background has ended, and agy has a message for the model about it. That starts its loop by itself, but not while
  // a hook holds it. After a Stop it waits for the next message, as it does after Esc.
  ended() {
    const { round } = this;
    setTimeout(() => {
      if (this.done) return;
      this.news ||= this.round === round && this.resting !== "stopped"; // or else it is on its way to the model
      if (this.news) this.wake();
      else this.settle();
    }, this.times.report);
  }

  wake() {
    const { held } = this;
    if (held?.on !== ON) return this.settle();
    Object.assign(this, { held: null, news: false });
    held.answer(held.event.hookEventName === "Stop" ? { decision: "continue", reason: "Something in the background has ended." } : held.on);
  }

  // What the transcript says besides the conversation.
  //   "cut"       Esc at the computer. It ends the turn, and no hook hears of it
  //   { denied }  a No there to what this step asked, which does the same
  //   "typed"     something new at the computer
  //   "rewound"   the person went back to an earlier point
  //   { ended }   a subagent that was ended there. agy says so at the main one's next step
  //   { began }   a workflow that goes on in the background
  heard(what) {
    if (what === "rewound") return this.tell();
    if (what.ended) return this.gone(what.ended);
    if (what.began) return this.flows.add(what.began);
    const ours = (e) => e.conversationId === this.sid;
    if (what.denied) this.closed((e) => ours(e) && e.stepIdx === what.denied, "denied-computer");
    this.back();
    this.stopping = "";
    if (what !== "typed") {
      this.closed(ours, "stopped"); // the others fell with it
      this.resting = "stopped";
      this.end("stopped");
    } else if (this.busy && this.resting) this.close(this.resting); // the next turn follows this one at once
  }

  tell() {
    if (!this.share.shared) return;
    this.share.all();
    if (this.busy) this.share.turn("began"); // the daemon takes it that nothing runs, until it hears otherwise
  }

  // ---- calls

  call(hook, agent = "") {
    const e = hook.event;
    if (agent ? this.halted.has(e.conversationId) : this.stopping) return hook.answer(STOPPED);
    const asks = this.away && prompt(e.toolCall, e);
    if (!asks || this.allowed.has(asks.key)) {
      hook.answer(asks ? { ...ALLOWED, ...asks.also } : ON);
      return this.expect(e);
    }
    const id = `${e.stepIdx}.${++this.asked}`, { key, also, at, unseen } = asks;
    const ask = { id, hook, key, also, at, unseen, call: agent ? undefined : `s${e.stepIdx}`, since: lastKey(this.tty), prompt: { ...asks.ask, id, cwd: e.cwd, agent, agentOnly: !!agent, alone: true } };
    this.asks.set(id, ask);
    hook.asked?.();
    this.offer(ask);
  }

  async offer(ask) {
    ask.prompt.notes = await notes(ask.hook.event, ask.unseen);
    if (this.asks.get(ask.id) === ask && !ask.left) this.share.ask(ask.prompt);
  }

  answer(id, { how, answers }) {
    const ask = this.asks.get(id);
    if (!ask || ask.left || ask.hook.over) return; // the computer was first, and the phone hears of that instead
    const allowed = how.startsWith("allowed"), { event } = ask.hook;
    if (how === "none" || (allowed && prompt(event.toolCall, event)?.at !== ask.at)) return this.leave(ask); // a link leads elsewhere by now
    this.asks.delete(id);
    if (how === "allowed-session" && ask.key) this.allowed.add(ask.key);
    ask.hook.answer(allowed ? { ...ALLOWED, ...ask.also } : how === "answered" ? { decision: "deny", reason: answered(answers) } : how === "stopped" ? STOPPED : DENIED);
    this.share.settled(id, "applied", ask.call);
    if (allowed) this.expect(event);
    else if (how !== "answered") this.no(ask);
  }

  // A Deny ends the turn there, as a No at the computer does: the model isn't to try another way. A hook can only refuse one call, so this
  // refuses whatever else the same reply wants, and `rest` keeps the model from being asked again. If a subagent asked, only that one stops.
  no({ hook: { event: { conversationId } } }) {
    if (conversationId !== this.sid) {
      const { name } = this.known.get(conversationId) || {};
      this.halted.add(conversationId);
      this.hints.push(`The user denied what ${name ? `the subagent "${name}"` : "a subagent"} was about to do, and it stopped there.`);
    } else this.stopping = "now";
    this.refuse(conversationId);
  }

  // Everything that one of the agents waits to be allowed. Whether there was anything.
  refuse(conversationId) {
    const asks = [...this.asks.values()].filter((a) => !a.left && a.hook.event.conversationId === conversationId);
    for (const a of asks) {
      this.asks.delete(a.id);
      a.hook.answer(STOPPED);
      this.share.settled(a.id, "stopped", a.call);
    }
    return asks.length > 0;
  }

  // agy asks at the computer instead. If it can't, the call is refused, and the turn ends as after a Deny: the model could try it once more.
  leave(ask) {
    ask.left = true;
    if (ask.hook.over) return;
    const answer = this.instead(ask.hook.event, this.agy), denied = answer.decision === "deny";
    ask.hook.answer(answer);
    this.share.settled(ask.id, denied ? "computer" : "expired", denied ? ask.call : undefined);
    if (!denied) return;
    this.asks.delete(ask.id);
    this.log.note("Your phone was asked, and nobody allowed it. Antigravity can't ask at the computer: its tool permission is always-proceed there, or it can't be told. So it wasn't done.");
    this.no(ask);
  }

  // Its terminal shows no prompt while a phone has it. But whoever is there comes first: once a key was pressed, it opens there. Not
  // before their fingers rest, though, or it would take what they type for an answer.
  keys() {
    const key = lastKey(this.tty);
    if (Date.now() - key > this.times.still) for (const a of this.asks.values()) if (!a.left && a.since && a.since !== key) this.leave(a);
  }

  // Even what the phone has allowed can make agy ask at the computer: a rule of the person's own says so, or it is a file that agy
  // guards. No hook hears of that. But then the call doesn't come back, and the phone should know why nothing happens.
  expect({ conversationId, toolCall: { id, name, args = {} } }) {
    if (!this.away) return;
    const { file, other } = this.times, ms = name === "run_command" ? file + (Number(args.WaitMsBeforeAsync) || 0) : /^(read|write|edit)_file$/.test(name) ? file : other;
    const what = name === "read_file" && pictured(pathOf(args.Path)) ? "the picture from the phone" : args.CommandLine || args.Path || args.ToolName || name;
    const timer = setTimeout(() => this.log.note(`Nothing has come of this yet: ${what}. Antigravity may be asking about it at the computer. A rule of yours can make it, or a file that it guards.`), ms);
    this.calls.set(`${conversationId} ${id}`, { conversationId, timer });
  }

  returned({ conversationId, stepIdx, toolCall: { id, name, args = {} }, result, error }) {
    this.forget((call, at) => at === `${conversationId} ${id}`);
    this.closed((e) => e.conversationId === conversationId && e.toolCall.id === id, name === "ask_question" ? "answered-computer" : error ? "computer" : "allowed-computer");
    if (name === "invoke_subagent") [...String(result).matchAll(/"conversationId": *"([\w-]+)"/g)].forEach(([, child], i) => {
      this.known.set(child, { name: String((args.Subagents?.[i] || args).Role || "subagent"), by: conversationId }); // one by one, or a list of them
      this.helpers.add(child);
    });
    if (name === "manage_subagents" && /^kill/.test(args.Action)) for (const id of args.ConversationIds || [...this.helpers]) this.gone(id); // no hook tells
    if (conversationId !== this.sid || !this.log.finished(stepIdx, result, error)) return;
    this.flows.delete(stepIdx);
    this.ended();
  }

  // All the calls of a reply have come back.
  through({ conversationId }) {
    this.forget((call) => call.conversationId === conversationId);
    this.closed((e) => e.conversationId === conversationId, "computer");
  }

  forget(which) {
    for (const [id, call] of this.calls) if (which(call, id)) { clearTimeout(call.timer); this.calls.delete(id); }
  }

  closed(which, how) {
    for (const a of this.asks.values()) if (a.left && which(a.hook.event)) { this.asks.delete(a.id); this.share.settled(a.id, how, a.call); }
  }

  // A subagent is a conversation of its own, with hooks of its own. A phone sees what it asks, and that something is going on.
  helper(hook) {
    const e = hook.event, { conversationId: id, hookEventName: name } = e;
    if (name === "PostToolUse") this.returned(e);
    else if (name === "Stop") {
      this.through(e);
      if (e.fullyIdle) { // or else it waits for a command of its own, and goes on after that
        this.gone(id);
        if (this.reports(id)) this.ended();
        else this.settle();
      }
    } else {
      this.helpers.add(id);
      if (this.resting !== "stopped") this.work();
      if (name === "PreToolUse") return this.call(hook, this.known.get(id)?.name || "whose name isn't known");
      if (name === "PostInvocation") this.through(e);
      if (name === "PostInvocation" && this.halted.has(id)) return hook.answer({ terminationBehavior: "terminate" });
    }
    hook.answer(ON);
  }

  // Whether agy has a message for the main model when this one ends. If another subagent sent for it, or a workflow, that one gets it.
  reports(id) {
    const { by } = this.known.get(id) || {};
    return by ? by === this.sid : !this.flows.size;
  }

  gone(id) {
    this.through({ conversationId: id });
    this.helpers.delete(id);
    this.halted.delete(id);
  }

  // ---- what a phone sends

  // agy takes it before its next step, however long this one lasts. If it doesn't come to that, `giveBack` says so. A hook can only give it words, so
  // there is a line for each picture.
  message({ id, text, pictures = [] }) {
    if (this.held?.over || (!this.away && this.atRest)) throw new Error("agy waits at the computer");
    this.mail.push({ id, text: told(text, pictures.map((p) => p.path)) });
    if (this.held) this.hand(this.held);
  }

  // Gives agy what the phone has sent, as its owner's own words. After a Stop hook, that takes the next one, which follows at once.
  hand(hook) {
    const mail = this.mail.filter((m) => !m.sent), { hookEventName: name, executionNum } = hook.event;
    if (!mail.length || executionNum >= STOPS) return false;
    if (this.held === hook) this.held = null;
    if (this.resting) this.stopping = ""; // what was to be stopped has stopped, and this is new
    if (this.busy && (this.resting || this.log.answered)) this.close(this.resting || "done");
    clearTimeout(this.quiet);
    this.work();
    if (name === "Stop") hook.answer({ decision: "continue", reason: "The user goes on from their phone." });
    else {
      for (const m of mail) m.sent = true;
      hook.answer({ injectSteps: [...this.hinted(name), ...mail.map((m) => ({ userMessage: m.text }))], ...(name === "PostInvocation" ? { terminationBehavior: "force_continue" } : {}) });
    }
    return true;
  }

  // What the model should know besides, just before it is asked.
  hinted(name = "PreInvocation") {
    return name === "PreInvocation" ? this.hints.splice(0).map((text) => ({ systemMessage: { systemMessage: text } })) : [];
  }

  // Which message from a phone the transcript shows here.
  arrived(text) {
    const at = this.mail.findIndex((m) => m.sent && m.text.trim() === text);
    return at < 0 ? "" : this.mail.splice(at, 1)[0].id;
  }

  // What agy hasn't read, the phone shows as not taken. `all`: agy is at its prompt, so what a hook had for it and the transcript doesn't
  // show was lost on its way.
  giveBack(all) {
    const back = this.mail.filter((m) => all || !m.sent);
    this.mail = this.mail.filter((m) => !back.includes(m));
    if (back.length) this.share.say({ t: "took", failed: back.map((m) => m.id) });
  }

  // A reply or a command that is running can't be cut short from here: Esc could, but it would also take the session from the phone. As
  // after Esc, subagents work on, and a message that was waiting is back with the person. After a No it would have been next.
  stop() {
    this.giveBack();
    if (!this.busy) return "now";
    if (this.resting) {
      this.resting = "stopped";
      this.end("stopped");
      return "now";
    }
    // A refused prompt ends the turn. The daemon has refused those it knew; one more can be on its way to it.
    const refused = this.refuse(this.sid) || this.stopping === "now", runs = [...this.calls.values()].some((c) => c.conversationId === this.sid);
    return (this.stopping = refused && !runs ? "now" : "next");
  }

  // ---- whose the session is

  // agy has ended a hook that was waiting: somebody pressed Esc, or agy itself is ending. A subagent's can also end with the subagent.
  dropped(hook) {
    setTimeout(() => {
      if (this.done) return;
      if (!alive(this.agy)) return this.finish("the session ended");
      if (this.held === hook) return this.back();
      const ask = [...this.asks.values()].find((a) => a.hook === hook);
      if (!ask) return; // agy has gone on since, with something new
      ask.left = true;
      if (hook.event.conversationId === this.sid) this.heard("cut");
      else this.closed((e) => e === hook.event, "computer");
    }, 100);
  }

  back(why = BACK) {
    if (!this.away) return;
    this.away = false;
    for (const a of this.asks.values()) if (!a.left) this.leave(a);
    this.held?.answer(this.held.on);
    this.held = null;
    if (this.atRest) this.giveBack(true);
    this.log.note(why);
  }

  // Whether this is so for longer than `times.lost` now. It counts looks: a computer that was asleep hasn't waited.
  lasts(what, so) {
    this.looks[what] = so ? (this.looks[what] || 0) + 1 : 0;
    return this.looks[what] * this.times.look > this.times.lost;
  }

  look() {
    if (!alive(this.agy)) return this.finish("the session ended");
    // While something waits for the daemon, that has to answer every few seconds. One that hangs keeps its line open.
    if (this.lasts("alone", this.away || this.commanded)) {
      this.commanded?.({ lines: [SILENT], silent: true });
      this.back(LOST);
    } else if (this.share.socket && this.looks.alone > 4) answering(this.share.sock).then((is) => { if (is) this.looks.alone = 0; });
    // The phone has the session, but no hook waits: Esc came just when the last one had its answer, and agy never read that.
    if (this.lasts("unread", this.away && this.atRest && !this.held)) this.heard("cut");
    this.keys();
    for (const { left, prompt: { agent }, hook: { event } } of this.asks.values()) {
      const how = left && agent && refused(event);
      if (!how) continue;
      this.closed((e) => e === event, how);
      this.gone(event.conversationId);
      this.settle();
    }
  }

  finish(why) {
    if (this.done) return;
    this.done = true;
    clearInterval(this.timer);
    clearTimeout(this.quiet);
    this.forget(() => true);
    this.tail?.stop();
    if (why) this.share?.end(why);
    for (const a of this.asks.values()) this.leave(a);
    this.held?.answer(this.held.on);
    this.over();
  }
}
