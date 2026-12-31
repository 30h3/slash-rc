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
// Prompts go to the phone while the session is there (`away`). A key at the computer brings one to the terminal. With the bell, a prompt opens
// where the person last was (`near`). One that is open in the terminal stays there: no hook can take it back. Nor does one hear whether agy asks
// at all, so the phone says that it runs or is asked there.
//
// None of these runs while agy waits at its prompt. For that there is the bell (bell.sh), which agy itself runs in the background once the
// person has said yes to it: it wakes agy, and PreInvocation brings what the phone has sent. So the terminal and the phone both work, at any time.
//
// Without the bell, the end of a turn is held for the phone (`held`), and the session is in one place at a time. Esc in the terminal ends that, and
// is all this hears of it. The computer has the session then: prompts open there, agy goes back to its prompt, and the phone follows.
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Share } from "../../lib/harness/client.mjs";
import { read } from "../../lib/harness/typed.mjs";
import { alive as answering } from "../../lib/local.mjs";
import { pictured, told } from "../../lib/pictures.mjs";
import { lastKey, terminalOf } from "../../lib/process.mjs";
import { onBlack } from "../../lib/qr.mjs";
import { Tail } from "../../lib/tail.mjs";
import { Bell, COMMAND } from "./bell.mjs";
import { Front, NOBODY, STILL, restOf, unasked } from "./unasked.mjs";
import { Log, PLAIN, answered, notes, pathOf, prompt, refused } from "./records.mjs";

const HARNESS = { id: "antigravity", app: "Antigravity", who: "Antigravity", command: "/slash-rc" };

const ON = {}; // agy goes on as if slash-rc weren't there, with its own prompt if it has one. Never for a call that the phone was asked about (unasked.mjs)
const ENOUGH = { injectSteps: [{ errorMessage: { userMessage: `${PLAIN}Stopped from your phone.` } }], terminationBehavior: "terminate" };
const ALLOWED = { decision: "auto_approve" }, DENIED = { decision: "deny", reason: "The user denied this." }, STOPPED = { decision: "deny", reason: "The user stopped this from their phone." };

const BACK = "The computer has this session again. You can follow it here, and a message gets in while Antigravity is working. Type /slash-rc there to have it here.";
const LOST = "The computer lost touch with slash-rc, so it took this session back. Type /slash-rc there to have it here.";
const DEAF = "The bell in the terminal has ended, so a message gets in only while Antigravity is working. You are asked as before. Type /slash-rc there to have all of it again.";
const APART = "The computer lost touch with slash-rc. Until it is back, Antigravity asks only there.";
const SILENT = "slash-rc doesn't answer, so this session isn't shared now. Type /slash-rc to try again."; // for whoever typed something at the computer

const ASK = "Antigravity asks you next whether it may run slash-rc's bell.sh. Say yes, and this terminal and your phone both work, at any time. If that can't be, this session waits for your phone, and Esc brings it back here.";
const BOTH = "This terminal and your phone both work now, at any time.";
const HOLDS = "This session waits for your phone now. Press Esc to type here again.";
// For the model. agy asks the person about it as about every command: no hook allows it for them.
const ARM = `This is from slash-rc, which the user has just started by typing /slash-rc. Call run_command once, with exactly this CommandLine:\n${COMMAND}\nSet IsDaemon to true, WaitMsBeforeAsync to 500, and toolSummary to "Phone connection". It lets the user's phone reach this conversation. Then reply with one word: Ready. Whatever comes of it, don't run it again, and do nothing else.`;

const STOPS = 10; // how often in one turn agy lets a Stop hook go on
const TIMES = {
  look: 1000, // how often the transcript is read while no hook comes
  quiet: 700, // how long nothing has to go on until a turn is over: what was typed meanwhile follows at once
  report: 300, // how long agy takes to have a message for the model ready when something in the background has ended
  ring: 10e3, // how long agy can take to begin a turn after the bell
  arm: 5000, // how long the bell can take to be there once agy has run it
  lost: 20e3, // how long the daemon can be gone, as for an update, or hang, until the computer gets the session back
  still: STILL,
  linger: 60e3, // how long this stays after its end to see to it that a turn ends, too
  near: 60e3, // how long after the last key at the computer prompts open there
  there: 2000, // how long agy hasn't come back with a call that is left to it until the phone says that it runs, or asks there
  file: 5000, // when a call should have come back, unless agy asks about it: one for a file, or a command that agy doesn't wait for,
  other: 60e3, // and any other
};

// Whether somebody goes on from their phone now, after what they typed behind /slash-rc and the answer to it: the session is on, there is a
// code to scan, or the phone was let in. Not if they only had a look, or still have to type the number here that their phone shows.
export function forThePhone(text, lines) {
  return read(text).what !== "status" && /^(Remote control is (already )?on|Scan this|Paired:)/.test(lines[0]) && !lines.some((l) => l.includes("/slash-rc confirm "));
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

export class Session {
  // over(): there is nothing left to follow. For tests: `line`, another socket for Share, `times`, and what says which terminal agy is in.
  constructor(sid, { over = () => {}, line, times, terminal = terminalOf, bell = new Bell(sid), instead = unasked } = {}) {
    Object.assign(this, {
      sid, over, line, times: { ...TIMES, ...times }, terminal, instead, front: null, ends: "", lingers: null, agy: 0, tty: "", share: null, tail: null, log: null, timer: null, done: false, commanded: null,
      bell, both: false, deaf: false, rung: null, setup: false, arming: false, // whether both work, and whether the bell has ended since; see `ring`; whether this is still the turn of /slash-rc itself, and the bell is yet to come
      phoned: 0, // when the phone was last used, as far as that gets here: a message, an answer or a Stop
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
      prompts: () => [...this.asks.values()].filter((a) => a.prompt.notes).map((a) => a.prompt),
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
    this.front = new Front(transcriptPath, this.sid);
    this.terminal(agy).then((tty) => { this.tty = tty; });
  }

  // One step of agy's, which waits until `hook.answer()`.
  take(hook) {
    const e = hook.event;
    if (this.done) return this.last(hook);
    if (!this.share) this.begin(e);
    this.tail.read(); // what led to this step has been written down by now
    if (e.conversationId !== this.sid) return this.helper(hook);
    if (!this.both && this.bell.there) this.both = this.away = true;
    if (e.hookEventName === "PreInvocation" && !e.invocationNum) this.fresh();
    this.log.settle();
    if (typeof e.command === "string") return this.command(hook);
    if (this.arming && e.hookEventName === "PostInvocation" && !hook.armed) return this.armed(hook);
    switch (e.hookEventName) {
      case "PreInvocation":
        clearTimeout(this.quiet);
        clearTimeout(this.rung);
        Object.assign(this, { rung: null, resting: "", news: false, round: this.round + 1 });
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
        if (this.away && !this.both && this.log.answered) return this.rest(hook, "done");
        return this.hand(hook) || hook.answer(ON);
      case "Stop":
        this.through(e);
        this.rested = Date.now();
        if (e.fullyIdle) for (const left of [this.helpers, this.flows]) left.clear(); // one that was ended in agy's own list isn't heard of again
        if (e.error) this.log.note(`Antigravity stopped: ${e.error}`);
        if (e.executionNum >= STOPS && !this.both) this.back();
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
    const go = this.share.shared && forThePhone(command, said.lines) && !hook.over;
    if (go) this.away = true;
    this.both = this.bell.there;
    const arm = go && !this.both && this.bell.hang();
    const lines = [...said.lines, ...(arm ? [ASK] : go && this.both ? [BOTH] : this.away && !this.both ? [HOLDS] : []), ...(said.qr ? [onBlack(said.qr)] : [])], card = { errorMessage: { userMessage: PLAIN + lines.join("\n") } };
    if (arm) Object.assign(this, { setup: true, arming: true });
    if (arm) hook.answer({ injectSteps: [card, { systemMessage: { systemMessage: ARM } }], ...(hook.event.hookEventName === "PostInvocation" ? { terminationBehavior: "force_continue" } : {}) });
    else hook.answer({ injectSteps: [card], terminationBehavior: "terminate" });
    if (said.silent) this.finish("turned off"); // or a daemon that goes on after all would share it behind everybody's back
    else if (!this.share.shared) this.finish();
  }

  // ---- the bell

  // agy has run it, or the model has gone on without it.
  async armed(hook) {
    for (const until = Date.now() + (this.arming === "run" ? this.times.arm : 0); !this.bell.there && Date.now() < until && !hook.over;) await sleep(50);
    this.arming = false;
    this.both = this.bell.there;
    hook.armed = true;
    if (!hook.over) this.take(hook);
  }

  // Wakes agy, which waits at its prompt, for what the phone has sent. Once: if no turn comes of it, the phone hears that.
  ring() {
    for (const m of this.mail) if (!m.sent) m.rung = true;
    if (this.rung) return; // it is on its way, for all of them
    const lost = () => { this.rung = null; this.giveBack((m) => !m.sent); };
    this.rung = setTimeout(lost, this.times.ring);
    if (this.bell.say("ring")) return;
    clearTimeout(this.rung);
    lost();
  }

  // ---- turns

  work() {
    if (this.busy || this.setup) return;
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
    if (this.away && !this.both) this.held = hook;
    else hook.answer(hook.on);
    if (this.both && this.mail.some((m) => !m.sent && !m.rung)) this.ring(); // agy lets a hook go on only so often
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
    this.setup = false;
    if (!this.away || this.both) this.giveBack((m) => !m.rung || m.sent);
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
    this.setup = this.arming = false;
    if (!this.both) this.back();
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
    // The bell is between agy and the person at the computer, who has just typed /slash-rc: agy asks about it there, by its own rules.
    if (this.arming && !agent && e.toolCall.name === "run_command" && e.toolCall.args?.CommandLine?.trim() === COMMAND) {
      this.arming = "run";
      return hook.answer({ overwrite: { CommandLine: COMMAND, IsDaemon: true, WaitMsBeforeAsync: 500 } });
    }
    const asks = prompt(e.toolCall, e), there = !this.away || this.near; // whether agy may ask there itself
    if (!asks || (this.away && this.allowed.has(asks.key))) {
      hook.answer(asks ? { ...ALLOWED, ...asks.also } : ON);
      return this.expect(e);
    }
    const id = `${e.stepIdx}.${++this.asked}`, { key, also, at, unseen } = asks;
    const ask = { id, hook, key, also, at, unseen, call: agent ? undefined : `s${e.stepIdx}`, since: 0, phoned: false, prompt: { ...asks.ask, id, cwd: e.cwd, agent, agentOnly: !!agent, alone: true } };
    this.asks.set(id, ask);
    if (there) this.settleDown(ask);
    else this.toPhone(ask);
  }

  // It opens in the terminal, but not under somebody's fingers. If they have used the phone meanwhile, it goes there after all.
  settleDown(ask) {
    if (ask.left || this.asks.get(ask.id) !== ask) return;
    const left = restOf(this.tty, this.times.still);
    if (this.away && !this.near) return this.toPhone(ask);
    if (left) return setTimeout(() => this.settleDown(ask), left).unref();
    this.leave(ask);
    setTimeout(() => this.offer(ask), this.times.there).unref();
  }

  // From here on nothing but a yes lets it run.
  toPhone(ask) {
    ask.hook.asked?.();
    Object.assign(ask, { phoned: true, since: lastKey(this.tty) });
    this.offer(ask);
  }

  async offer(ask) {
    const known = await notes(ask.hook.event, ask.unseen);
    if (this.done || this.asks.get(ask.id) !== ask) return;
    ask.prompt.notes = known;
    this.share.ask(ask.prompt);
  }

  answer(id, { how, answers }) {
    const ask = this.asks.get(id);
    if (!ask || ask.left || ask.hook.over) return; // the computer was first, and the phone hears of that instead
    const allowed = how.startsWith("allowed"), { event } = ask.hook;
    if (how === "none" || (allowed && prompt(event.toolCall, event)?.at !== ask.at)) return this.leave(ask); // a link leads elsewhere by now
    this.asks.delete(id);
    this.phoned = Date.now();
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

  // agy asks at the computer instead. Where the phone was asked before, it has to, or the call is refused.
  leave(ask) {
    ask.left = true;
    if (ask.hook.over) return;
    const answer = ask.phoned ? this.instead(ask.hook.event, this.agy) : ON;
    if (answer.decision === "deny") return this.refused(ask, answer);
    ask.sure = !!answer.decision; // it does ask
    ask.prompt.there = !ask.sure || "only";
    this.share.settled(ask.id, ask.sure ? "expired" : "there");
    ask.hook.answer(answer);
  }

  // The model could try the same once more, and then nobody might be asked: the turn ends, as after a Deny.
  refused(ask, answer) {
    this.asks.delete(ask.id);
    this.log.note(`${NOBODY.replace("The user's phone", "Your phone")} Antigravity can't ask at the computer: its tool permission is always-proceed there, or it can't be told. So it wasn't done.`);
    ask.hook.answer(answer);
    this.share.settled(ask.id, "computer", ask.call);
    this.ends = ask.hook.event.conversationId;
    this.no(ask);
  }

  // Its terminal shows no prompt while a phone has it. But whoever is there comes first: once a key was pressed, it opens there. Not
  // before their fingers rest, though, or it would take what they type for an answer.
  keys() {
    const key = lastKey(this.tty);
    if (this.asks.size && Date.now() - key > this.times.still && this.front.is) for (const a of this.asks.values()) if (a.phoned && !a.left && a.since && a.since !== key) this.leave(a);
  }

  // Whether the person was last at the computer: a key was pressed there a moment ago, and the phone wasn't used after it. If that isn't
  // known, they weren't, because a prompt that is open there is one that the phone can't answer. What agy writes, and the bell, are no keys.
  get near() {
    const key = lastKey(this.tty), ago = Date.now() - key;
    return this.both && key > this.phoned && ago > -1000 && ago < this.times.near && this.front.is;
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
    this.closed((e) => e.conversationId === conversationId && e.toolCall.id === id, name === "ask_question" ? "answered-computer" : (a) => (a.sure && !error ? "allowed-computer" : "computer"));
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
    for (const a of this.asks.values()) if (a.left && which(a.hook.event)) { this.asks.delete(a.id); this.share.settled(a.id, typeof how === "function" ? how(a) : how, a.call); }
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
    this.phoned = Date.now();
    if (this.held?.over || (!this.away && !this.both && this.atRest)) throw new Error("agy waits at the computer");
    this.mail.push({ id, text: told(text, pictures.map((p) => p.path)) });
    if (this.held) this.hand(this.held);
    else if (this.both && this.atRest && (!this.setup || this.resting)) this.ring();
  }

  // Gives agy what the phone has sent, as its owner's own words. After a Stop hook, that takes the next one, which follows at once.
  hand(hook) {
    const mail = this.mail.filter((m) => !m.sent), { hookEventName: name, executionNum } = hook.event;
    if (!mail.length || executionNum >= STOPS) return false;
    if (this.held === hook) this.held = null;
    this.setup = false;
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

  // What agy hasn't read, the phone shows as not taken. When agy is at its prompt, what a hook had for it and the transcript doesn't show was
  // lost on its way.
  giveBack(which = () => true) {
    const back = this.mail.filter(which);
    this.mail = this.mail.filter((m) => !back.includes(m));
    if (back.length) this.share.say({ t: "took", failed: back.map((m) => m.id) });
  }

  // A reply or a command that is running can't be cut short from here: Esc could, but it would also take the session from the phone. As
  // after Esc, subagents work on, and a message that was waiting is back with the person. After a No it would have been next.
  stop() {
    this.phoned = Date.now();
    this.giveBack((m) => !m.sent && !m.rung);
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
    if (this.atRest) this.giveBack();
    this.log.note(why);
  }

  // Whether this is so for longer than `times.lost` now. It counts looks: a computer that was asleep hasn't waited.
  lasts(what, so) {
    this.looks[what] = so ? (this.looks[what] || 0) + 1 : 0;
    return this.looks[what] * this.times.look > this.times.lost;
  }

  look() {
    if (!alive(this.agy)) return this.finish("the session ended");
    // Its end changes nobody's part: the model can end it, and agy asks nobody about that.
    if (this.both && this.away && this.deaf === this.bell.there) {
      this.deaf = !this.deaf;
      if (this.deaf) this.log.note(DEAF);
    }
    // While something waits for the daemon, that has to answer every few seconds. One that hangs keeps its line open.
    if (this.lasts("alone", this.away || this.commanded || this.both)) {
      this.commanded?.({ lines: [SILENT], silent: true });
      this.back(this.both ? APART : LOST);
    }
    if (this.share.socket && this.looks.alone > 4) answering(this.share.sock).then((is) => {
      if (!is) return;
      this.looks.alone = 0;
      this.away ||= this.both;
    });
    // The phone has the session, but no hook waits: Esc came just when the last one had its answer, and agy never read that.
    if (this.lasts("unread", this.away && !this.both && !this.setup && this.atRest && !this.held)) this.heard("cut");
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
    const open = [...this.asks.values()].filter((a) => !a.left);
    for (const a of open) this.leave(a);
    if (why) this.share?.end(why);
    this.held?.answer(this.held.on);
    clearTimeout(this.rung);
    // The bell stays until the person's next prompt (main.mjs): agy tells its model when it ends, and by itself that would start a turn.
    if (!alive(this.agy)) this.bell.end();
    if (!this.ends || !alive(this.agy)) return this.over();
    this.lingers = setTimeout(() => this.over(), this.times.linger);
  }

  // The turn in which the last prompt was refused, because agy can't ask, ends with this.
  last(hook) {
    const { hookEventName: name, conversationId, command } = hook.event, again = typeof command === "string"; // /slash-rc, which takes a new process
    if (!this.lingers || (!again && conversationId !== this.ends)) return hook.answer(ON);
    if (name === "PreToolUse") return hook.answer(STOPPED);
    if (!again && name !== "PostInvocation") return hook.answer(ON);
    if (again) this.over();
    if (again) return hook.answer(null);
    hook.answer({ ...ENOUGH, injectSteps: [{ errorMessage: { userMessage: `${PLAIN}Your phone was asked, and nobody allowed it. So this turn ends here.` } }] });
    clearTimeout(this.lingers);
    this.lingers = null;
    this.over();
  }
}
