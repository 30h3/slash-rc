// One conversation of agy's, followed for the daemon: what `Share` (lib/harness/client.mjs) asks for and has to be told.
//
// There is no way into agy from outside. It has hooks: programs that it runs at each step, and waits for. So a phone's part in the
// conversation goes through what they answer:
//
//   PreToolUse      before a call: it waits for the phone's Allow or Deny
//   PostInvocation  after a reply and the calls in it: it brings along what the phone has sent. After a Deny or a Stop it ends the turn
//   Stop            the same where a turn ends in another way: after /slash-rc itself, or when the model couldn't be reached
//
// Prompts go to the phone while the session is there (`away`). A key at the computer brings one to the terminal. With the bell, a prompt opens
// where the person last was (`near`). One that is open in the terminal stays there: no hook can take it back. Nor does one hear whether agy asks
// at all, so the phone says that it runs or is asked there.
//
// None of these runs while agy waits at its prompt. For that there is the bell (bell.sh), which agy itself runs in the background once the
// person has said yes to it: it wakes agy, and PreInvocation brings what the phone has sent. So the terminal and the phone both work, at any time.
//
// Without the bell, for whatever reason, only that is missing: a message from the phone goes in while agy works, and comes back to the phone while
// agy waits at its prompt. Nothing ever holds the terminal for the phone. Both hear what is missing and what to do (`lacks`). After a No or an Esc to the
// bell the computer has the session: prompts open there, and the phone follows.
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
import { NOBODY, STILL, asks, inFront, restOf, sandboxed, unasked } from "./unasked.mjs";
import { Log, PLAIN, answered, guarded, isIt, notes, oldSkill, onlyThere, pathOf, prompt, refused, typedAlready, typedNow } from "./records.mjs";
import { REFUSED, Refusal } from "./refusal.mjs";

const HARNESS = { id: "antigravity", app: "Antigravity", who: "Antigravity", command: "/slash-rc" };

const ON = {}; // agy goes on as if slash-rc weren't there, with its own prompt if it has one. Never for a call that the phone was asked about (unasked.mjs)
const ENOUGH = { injectSteps: [{ errorMessage: { userMessage: `${PLAIN}Stopped from your phone.` } }], terminationBehavior: "terminate" };
const ALLOWED = { decision: "auto_approve" }, DENIED = { decision: "deny", reason: "The user denied this." }, STOPPED = { decision: "deny", reason: "The user stopped this from their phone." };

const NOTHING = { decision: "deny", reason: "The user refused a step or stopped the turn before this, and hasn't written since. Nothing is done until they do." };
const ASIDE = "This is from slash-rc. The user has refused a step or stopped the turn, and as far as slash-rc can tell hasn't written since. So this is only to let you know what has ended in the background. Call no tool: each call is refused. Say in one sentence what has ended.";

const BACK = "The computer has this session again. You can follow it here, and a message gets in while Antigravity is working. Type /slash-rc there to have it here.";
const FOLLOW = "Until then the computer has this session, and you can follow it here.";
const LOST = "The computer lost touch with slash-rc, so it took this session back. Type /slash-rc there to have it here.";
const DEAF = "The bell in the terminal has ended, so a message gets in only while Antigravity is working. You are asked as before. Type /slash-rc there to have all of it again.";
// Why the bell isn't there, and what to do, for the phone and for the terminal.
const OUTSIDE = "slash-rc's bell.sh has to run outside the sandbox, to reach Antigravity.";
const WITHOUT = {
  old: ["Antigravity was started before slash-rc was updated", "type /exit, start it again with the command that it prints, and then type /slash-rc"],
  unasked: ["Antigravity's model hasn't started slash-rc's bell.sh", "type /slash-rc to try again"],
  boxed: ["Antigravity's sandbox keeps slash-rc's bell.sh from running", "type /slash-rc again, and say yes to running it outside the sandbox"],
  mute: ["Antigravity's sandbox keeps slash-rc's bell.sh from running, and with its present settings Antigravity may not ask you whether it can run outside", "set Antigravity's tool permission to request-review, start it again, and type /slash-rc"],
  failed: ["slash-rc's bell.sh isn't running", "press Ctrl+O to see why, and type /slash-rc to try again"],
  pipe: ["The computer couldn't make a file that slash-rc's bell.sh needs", "see that the disk isn't full, and type /slash-rc to try again"],
};
const lacks = ([why, what], again, phone) => `${why}, so ${phone ? "a message" : "a message from your phone"} gets in only while Antigravity is working: to change that, ${phone ? "go to the computer, " : ""}${what.replace("/slash-rc", again)}.`;
const THERE = "slash-rc's bell.sh is running now, so a message gets in at any time.";
const UNSURE = "You refused a step or tapped Stop before this, and Antigravity's history doesn't show that you have typed anything since. So nothing was done. Send your message from your phone, or start Antigravity again.";
const WAITS = "Something in the background has ended. You refused a step or tapped Stop before that, so Antigravity waits for your next message.";
const APART = "The computer lost touch with slash-rc. Until it is back, Antigravity asks only there.";
const SILENT = "slash-rc doesn't answer, so this session isn't shared now. Type /slash-rc to try again."; // for whoever typed something at the computer

const ASK = "Antigravity asks you next whether it may run slash-rc's bell.sh. Say yes, and this terminal and your phone both work, at any time. If you say no, the session stays here, and your phone follows.";
const ASK_BOXED = "Antigravity asks you next whether slash-rc's bell.sh may run outside the sandbox. It has to: inside, it can't reach Antigravity to say that your phone has written. Say yes, and this terminal and your phone both work, at any time. If you say no, the session stays here, and your phone follows.";
const BOTH = "This terminal and your phone both work now, at any time.";
// For the model. agy asks the person about it as about every command: no hook allows it for them. agy keeps the skill's text from when it was started, and
// up to 0.5 that said not to run anything.
const arm = (boxed) => `This is from slash-rc, which the user has just started by typing /slash-rc. Call run_command once, even if the text of the skill says not to run anything: that text is older, and this counts. Use exactly this CommandLine:\n${COMMAND}\nSet IsDaemon to true, WaitMsBeforeAsync to 500, ${boxed ? "BypassSandbox to true, because it has to reach agy itself, " : ""}and toolSummary to "Phone connection". It lets the user's phone reach this conversation. Then reply with one word: Ready. Whatever comes of it, don't run it again, and do nothing else.`;

const STOPS = 10; // how often in one turn agy lets a Stop hook go on
const TIMES = {
  look: 1000, // how often the transcript is read while no hook comes
  quiet: 700, // how long nothing has to go on until a turn is over: what was typed meanwhile follows at once
  report: 300, // how long agy takes to have a message for the model ready when something in the background has ended
  ring: 10e3, // how long agy can take to begin a turn after the bell, and how long a message waits for the bell to be there
  arm: 5000, // how long the bell can take to be there once agy has run it
  lost: 20e3, // how long the daemon can be gone, as for an update, or hang, until the computer gets the session back
  still: STILL,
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
  constructor(sid, { over = () => {}, line, times, terminal = terminalOf, bell = new Bell(sid), instead = unasked, willAsk = asks, refusals = new Refusal(sid) } = {}) {
    Object.assign(this, {
      sid, over, line, times: { ...TIMES, ...times }, terminal, instead, willAsk, refusals, agy: 0, tty: "", share: null, tail: null, log: null, timer: null, done: false, commanded: null,
      bell, boxed: false, bellStep: -1, bellOver: false, // whether agy's sandbox would keep it from running; the step that runs it; and whether that has ended already
      both: false, deaf: false, rung: null, setup: false, arming: false, // whether both work, and whether they do without the bell; see `ring`; whether this is still the turn of /slash-rc itself, and the bell is yet to come
      phoned: 0, // when the phone was last used, as far as that gets here: a message, an answer or a Stop
      away: false, looks: {}, // whether the phone has the session, and see `lasts`
      busy: false, since: 0, resting: "", rested: 0, quiet: null, // a turn as a phone sees it; and how agy's loop ended ("" while it runs), and when
      stopping: "", // a Stop or a Deny from the phone that hasn't ended the turn yet: "now" if nothing comes before its end, else "next"
      mail: [], asks: new Map(), asked: 0, allowed: new Set(), calls: new Map(),
      helpers: new Set(), flows: new Set(), // the subagents at work, and the workflows, by the step that began them
      known: new Map(), halted: new Set(), // of a subagent: { name, by }, the conversation that sent for it. And those that were denied something
      hints: [], cards: [], // what to tell the model besides, and the person at the computer
      sent: 0, // how many messages the phone has sent
      refusal: null, aside: false, // what somebody has refused, until they write again (refusal.mjs), and whether agy has begun this turn by itself since
      thinking: 0, // since when the model is asked, while nothing has come of that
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
    Object.assign(this, { agy, transcript: transcriptPath, refusal: this.refusals.get() });
    if (this.refusal) this.refusal.sent = 0;
    this.share = new Share({ harness: HARNESS, sid: this.sid, cwd: dir, title: path.basename(dir), can: { pictures: true } }, this.handlers, this.line);
    const near = path.join(transcriptPath, "../../steps/");
    this.tail = new Tail(transcriptPath, {
      build: (put, heard) => (this.log = new Log(put, heard, (content) => this.arrived(content), near)),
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
    if (this.refusal && !this.refusals.holds(this.transcript, this.refusal)) this.refusal = this.aside = null;
    if (e.conversationId !== this.sid) return this.helper(hook);
    this.thinking = 0;
    if (!this.both && this.bell.there) this.both = this.away = true;
    if (e.hookEventName !== "PostToolUse" && (e.hookEventName !== "PreInvocation" || e.invocationNum)) this.came(hook);
    if (e.hookEventName === "PreInvocation" && !e.invocationNum) this.fresh();
    this.log.settle();
    if (typeof e.command === "string") {
      this.alone(); // this turn is for that
      return this.command(hook);
    }
    if (this.arming && e.hookEventName === "PostInvocation" && !hook.armed) return this.armed(hook);
    switch (e.hookEventName) {
      case "PreInvocation":
        clearTimeout(this.quiet);
        clearTimeout(this.rung);
        Object.assign(this, { rung: null, resting: "" });
        if (!e.invocationNum && (this.aside = this.alone())) this.hints.push(ASIDE);
        this.log.open = true;
        this.work();
        this.thinking = Date.now();
        return (!this.stopping && this.hand(hook)) || hook.answer(this.hints.length || this.cards.length ? { injectSteps: this.hinted() } : ON);
      case "PreToolUse":
        return this.call(hook);
      case "PostToolUse":
        this.returned(e);
        if (e.stepIdx === this.bellStep && !this.bell.there) this.bellOver = `${e.result}\n${e.error}`;
        return hook.answer(ON);
      case "PostInvocation":
        this.through(e);
        this.rested = Date.now();
        if (this.stopping) return this.rest(hook, "stopped");
        if (this.aside) return this.rest(hook, this.log.answered ? "done" : "stopped");
        return this.hand(hook) || hook.answer(hook.card ? { injectSteps: [hook.card], terminationBehavior: "terminate" } : ON);
      case "Stop":
        this.through(e);
        this.rested = Date.now();
        if (e.fullyIdle) for (const left of [this.helpers, this.flows]) left.clear(); // one that was ended in agy's own list isn't heard of again
        if (e.error) this.log.note(`Antigravity stopped: ${e.error}`);
        if (this.arming) { // it hasn't come to that. This hook can't show anything
          this.arming = false;
          if (this.bell.there) this.both = true;
          else this.cards.push(this.without(this.old ? WITHOUT.old : WITHOUT.unasked));
        }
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
    this.again = /^[a-z]+$/.test(command) && !/^(pair|on)$/.test(command) ? `/slash-rc ${command}` : "/slash-rc";
    const there = this.bell.there, boxed = this.boxed || (go && !there && sandboxed(this.agy, hook.event.transcriptPath));
    const mute = go && !there && boxed && !this.willAsk(this.agy, hook.event.transcriptPath); // agy wouldn't ask anybody, and a hook mustn't decide that something leaves the sandbox
    const ring = go && !there && !mute && this.bell.hang();
    this.boxed = boxed;
    if (there) this.both = true;
    // what agy asks next is explained last, beside its prompt: the code would push it out of a small window
    const lines = [...said.lines, ...(go && !ring ? [there ? BOTH : this.without(mute ? WITHOUT.mute : WITHOUT.pipe)] : []), ...(said.qr ? [onBlack(said.qr)] : []), ...(ring ? [this.boxed ? ASK_BOXED : ASK] : [])], card = { errorMessage: { userMessage: PLAIN + lines.join("\n") } };
    if (ring) Object.assign(this, { bellStep: -1, bellOver: false, both: false, deaf: false, setup: true, arming: true, old: oldSkill(hook.event.transcriptPath) });
    if (ring) hook.answer({ injectSteps: [card, { systemMessage: { systemMessage: arm(this.boxed) } }], ...(hook.event.hookEventName === "PostInvocation" ? { terminationBehavior: "force_continue" } : {}) });
    else hook.answer({ injectSteps: [card], terminationBehavior: "terminate" });
    if (said.silent) this.finish("turned off"); // or a daemon that goes on after all would share it behind everybody's back
    else if (!this.share.shared) this.finish();
  }

  // ---- the bell

  // agy has run it, or the model has gone on without it. After Esc here, see `dropped`.
  async armed(hook) {
    const ran = this.arming === "run";
    for (const until = Date.now() + (ran ? this.times.arm : 0); !this.bell.there && !this.bellOver && Date.now() < until && !hook.over;) await sleep(50);
    hook.armed = true;
    if (hook.over || !this.arming) return hook.answer(ON);
    this.arming = false;
    const kept = !this.boxed && /code 12[67]\b|not permitted/.test(this.bellOver || ""); // the file is there, so that was a sandbox which this didn't know about
    this.boxed ||= kept;
    if (this.bell.there) this.both = true;
    else hook.card = { errorMessage: { userMessage: PLAIN + this.without(kept ? WITHOUT.boxed : ran ? WITHOUT.failed : this.old ? WITHOUT.old : WITHOUT.unasked) } };
    this.take(hook);
  }

  // The terminal and the phone both go on, but nothing can wake agy. Returns what to say about it at the computer.
  without(why) {
    Object.assign(this, { both: true, deaf: true, setup: false });
    this.log.note(lacks(why, this.again, true));
    return lacks(why, this.again);
  }

  // Wakes agy, which waits at its prompt, for what the phone has sent. Once: if no turn comes of it, the phone hears that.
  ring() {
    for (const m of this.mail) if (!m.sent) m.rung = true;
    if (this.rung) return; // it is on its way, for all of them
    const lost = () => {
      this.rung = null;
      if (this.atRest && (!this.setup || this.resting)) this.giveBack((m) => !m.sent);
      else for (const m of this.mail) if (!m.sent) Object.assign(m, { rung: false, tried: true }); // agy does work, and takes it before its next step
    };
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
    hook.answer(hook.event.hookEventName !== "PostInvocation" ? ON : this.aside ? this.enough() : how === "stopped" ? ENOUGH : ON);
    if (this.both && this.mail.some((m) => !m.sent && !m.rung)) this.ring(); // agy lets a hook go on only so often
    this.settle();
  }

  get helping() {
    return this.helpers.size + this.flows.size > 0;
  }

  // Whether the main turn is over: agy is at its prompt.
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
    for (const a of this.asks.values()) if (!a.prompt.agent) this.drop(a); // the daemon closes them; a subagent's can outlive the turn
    this.close(how);
    this.share.turn(how);
  }

  // A new turn begins. If one was still running, Esc has ended it before agy had anything to write down.
  fresh() {
    if (this.busy && !this.resting) this.heard("cut");
    else if (this.log.waiting) this.log.end();
    if (!this.arming) this.setup = false;
    this.came();
    this.giveBack((m) => m.sent || !m.rung); // it was for that turn. So was what a hook had for agy, if the transcript doesn't show it
  }

  // Nobody waits for this prompt any more. agy does, unless Esc has ended its hook, and it must never wait for good.
  drop(ask) {
    this.asks.delete(ask.id);
    if (!ask.left) ask.hook.answer(STOPPED);
  }

  close(how) {
    this.log.end(how, { ms: this.rested - this.since, helpers: this.helping });
    this.since = Date.now();
  }

  // Something in the background has ended, and agy has a message for the model about it. That starts its loop by itself. After a Stop it waits
  // for the next message, as it does after Esc.
  ended() {
    setTimeout(() => { if (!this.done) this.settle(); }, this.times.report);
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
    const to = what !== "typed" && [...this.asks.values()].filter((a) => a.phoned && ours(a.hook.event) && (!what.denied || a.hook.event.stepIdx === what.denied));
    if (to.length) this.hold({ whole: true, heard: true, early: to.at(-1).early });
    if (what.denied) this.closed((e) => ours(e) && e.stepIdx === what.denied, "denied-computer");
    const no = this.arming === "run" && this.boxed && what !== "typed";
    this.setup = this.arming = false;
    if (no) this.cards.push(`${lacks(WITHOUT.boxed, this.again)}`);
    if (!this.both) this.back(no ? `${lacks(WITHOUT.boxed, this.again, true)} ${FOLLOW}` : BACK);
    this.stopping = "";
    if (what !== "typed") {
      for (const a of this.asks.values()) if (ours(a.hook.event) && !a.left) { a.left = true; a.hook.answer(STOPPED); } // also one that the phone has just answered
      this.closed(ours, "stopped"); // the others fell with it
      this.resting = "stopped";
      this.end("stopped");
    } else if (this.busy && this.resting) this.close(this.resting); // the next turn follows this one at once
  }

  tell() {
    if (this.refusal) this.refusal.step = this.log.last; // the steps are counted from there
    if (!this.share.shared) return;
    this.share.all();
    if (this.busy) this.share.turn("began"); // the daemon takes it that nothing runs, until it hears otherwise
  }

  // ---- what was refused

  // about: { whole, heard, early }, see refusal.mjs.
  hold(about) {
    this.refusal = { at: Date.now(), sent: this.sent, step: this.log.last, heard: false, ...about, whole: !!(about.whole || this.refusal?.whole) };
    this.refusals.put(this.agy, this.transcript, this.refusal);
  }

  // Whether agy begins this turn by itself, though everything was to stop until somebody writes. It does when something in the background has ended, and
  // begins again at once, without end, if its model isn't asked. So the model is told, all that it wants to do is refused, and the turn ends with its reply.
  alone() {
    if (!this.refusal) return false;
    const { whole, began } = this.refusal, now = this.refusal.began = typedNow(this.transcript, this.refusal);
    return whole && (!now || now === began) && !this.mail.some((m) => !m.sent);
  }

  enough() {
    const unsure = onlyThere(this.transcript, this.refusal), why = unsure === "" ? WAITS : UNSURE, first = this.refusal.told !== why + unsure;
    this.refusal.told = why + unsure;
    if (first) this.log.note(why);
    return { injectSteps: first ? [{ errorMessage: { userMessage: PLAIN + why } }] : [], terminationBehavior: "terminate" };
  }

  // ---- calls

  call(hook, agent = "") {
    const e = hook.event;
    if (agent ? this.halted.has(e.conversationId) : this.stopping) return hook.answer(STOPPED);
    if (!agent && this.aside) return hook.answer(NOTHING);
    // The bell is between agy and the person at the computer, who has just typed /slash-rc: agy asks about it there, by its own rules.
    if (this.arming && !agent && e.toolCall.name === "run_command" && e.toolCall.args?.CommandLine?.trim() === COMMAND) {
      Object.assign(this, { arming: "run", bellStep: e.stepIdx });
      // Outside the sandbox only if agy asks a person about that. The model can have said so by itself, too.
      const out = this.boxed || !!e.toolCall.args.BypassSandbox, can = out && this.willAsk(this.agy, e.transcriptPath);
      return hook.answer({ overwrite: { CommandLine: COMMAND, IsDaemon: true, WaitMsBeforeAsync: 500, ...(out ? { BypassSandbox: can } : {}) }, ...(can ? { decision: "force_ask", reason: OUTSIDE } : {}) });
    }
    if (guarded(e.toolCall, e)) return hook.answer({ decision: "deny", reason: "Only Antigravity writes there. What it writes down tells whether the user has typed something." });
    const asks = prompt(e.toolCall, e), there = !this.away || this.near; // whether agy may ask there itself
    if (!asks || (this.away && this.allowed.has(asks.key))) {
      hook.answer(asks ? { ...ALLOWED, ...asks.also } : ON);
      return this.expect(e);
    }
    const id = `${e.stepIdx}.${++this.asked}`, { key, also, at, unseen } = asks;
    const ask = { id, hook, key, also, at, unseen, call: agent ? undefined : `s${e.stepIdx}`, since: 0, phoned: false, early: typedAlready(this.transcript), prompt: { ...asks.ask, id, cwd: e.cwd, agent, agentOnly: !!agent, alone: true } };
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
    if (!allowed && how !== "answered") this.hold({ whole: event.conversationId === this.sid });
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

  // agy asks at the computer instead. Where the phone was asked before, or something was refused, it has to. If it can't, the phone is asked, or the
  // call is refused.
  leave(ask) {
    ask.left = true;
    if (ask.hook.over) return;
    const answer = ask.phoned ? this.instead(ask.hook.event, this.agy) : this.refusal ? this.instead(ask.hook.event, this.agy, REFUSED) : ON;
    if (answer.decision === "deny" && !ask.phoned && this.away && this.share.shared && !this.done) {
      ask.left = false;
      return this.toPhone(ask);
    }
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
    this.hold({ whole: ask.hook.event.conversationId === this.sid });
    ask.hook.answer(answer);
    this.share.settled(ask.id, "computer", ask.call);
    this.no(ask);
  }

  // Its terminal shows no prompt while a phone has it. But whoever is there comes first: once a key was pressed, it opens there. Not
  // before their fingers rest, though, or it would take what they type for an answer.
  keys() {
    const key = lastKey(this.tty);
    const open = Date.now() - key > this.times.still ? [...this.asks.values()].filter((a) => a.phoned && !a.left && a.since && a.since !== key) : [];
    if (open.length && this.front) for (const a of open) if (!a.left) this.leave(a);
  }

  // Whether the person was last at the computer: a key was pressed there a moment ago, and the phone wasn't used after it. If that isn't
  // known, they weren't, because a prompt that is open there is one that the phone can't answer. What agy writes, and the bell, are no keys.
  get near() {
    const key = lastKey(this.tty), ago = Date.now() - key;
    return this.both && key > this.phoned && ago > -1000 && ago < this.times.near && this.front;
  }

  get front() {
    return inFront(this.agy, this.sid);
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
    if (!this.away && !this.both && this.atRest) throw new Error("agy waits at the computer");
    this.mail.push({ id, n: ++this.sent, at: this.phoned, text: told(text, pictures.map((p) => p.path)) });
    if (this.both && this.atRest && (!this.setup || this.resting)) this.ring();
    else if (this.arming) setTimeout(() => { if (this.arming) this.giveBack((m) => m.id === id && !m.sent); }, this.times.ring).unref(); // agy can ask about the bell for as long as nobody is there
  }

  // Gives agy what the phone has sent, as its owner's own words. After a Stop hook, that takes the next one, which follows at once.
  hand(hook) {
    const mail = this.mail.filter((m) => !m.sent), { hookEventName: name, executionNum } = hook.event;
    if (!mail.length || executionNum >= STOPS) return false;
    this.setup = false;
    if (this.refusal && mail.some((m) => m.n > this.refusal.sent)) { // the person goes on. By the order, as the clock can have been set
      this.refusal = this.aside = null;
      this.refusals.end();
    }
    if (this.resting) this.stopping = ""; // what was to be stopped has stopped, and this is new
    if (this.busy && (this.resting || this.log.answered)) this.close(this.resting || "done");
    clearTimeout(this.quiet);
    this.work();
    if (name === "Stop") hook.answer({ decision: "continue", reason: "The user goes on from their phone." });
    else {
      for (const m of mail) m.sent = hook;
      this.log.loose = [];
      hook.answer({ injectSteps: [...(hook.card ? [hook.card] : []), ...this.hinted(name), ...mail.map((m) => ({ userMessage: m.text }))], ...(name === "PostInvocation" ? { terminationBehavior: "force_continue" } : {}) });
    }
    return true;
  }

  // What the model should know besides, just before it is asked, and the person.
  hinted(name = "PreInvocation") {
    if (name !== "PreInvocation") return [];
    return [...this.cards.splice(0).map((text) => ({ errorMessage: { userMessage: PLAIN + text } })), ...this.hints.splice(0).map((text) => ({ systemMessage: { systemMessage: text } }))];
  }

  // Which message from a phone the transcript shows here.
  arrived(content) {
    const at = this.mail.findIndex((m) => m.sent && isIt(content, m.text));
    return at < 0 ? null : this.mail.splice(at, 1)[0];
  }

  // agy has gone on since it got a message, so it has read it, also if its transcript has other words for that.
  came(hook) {
    for (const m of this.mail.filter((x) => x.sent && x.sent !== hook)) if (this.log.claim(m)) this.mail.splice(this.mail.indexOf(m), 1);
  }

  // What agy hasn't read, the phone shows as not taken. When agy is at its prompt, what a hook had for it and the transcript doesn't show was
  // lost on its way.
  giveBack(which = () => true) {
    const back = this.mail.filter(which);
    this.mail = this.mail.filter((m) => !back.includes(m));
    if (back.length) this.share.say({ t: "took", failed: back.map((m) => m.id) });
    if (back.length && !this.busy) this.share.turn("stopped"); // the daemon took it that one would begin
  }

  // A reply or a command that is running can't be cut short from here: Esc could, but it would also take the session from the phone. As
  // after Esc, subagents work on, and a message that was waiting is back with the person. After a No it would have been next.
  stop() {
    this.phoned = Date.now();
    this.tail.read();
    this.hold({ whole: true });
    this.giveBack((m) => !m.sent);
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
      const ask = [...this.asks.values()].find((a) => a.hook === hook);
      if (this.arming && hook.event.hookEventName === "PostInvocation" && hook.event.conversationId === this.sid) {
        if (!this.bell.there) return this.heard("cut");
        this.arming = this.setup = false;
        this.both = true;
      }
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
      this.log.note(this.deaf ? DEAF : THERE);
      if (!this.deaf) this.cards.push(BOTH);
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
    // A hook has given agy what the phone sent, and agy never read that: Esc came just then.
    this.came();
    if (this.lasts("unread", this.mail.some((m) => m.sent) && ![...this.asks.values()].some((a) => !a.hook.over))) this.heard("cut");
    this.unseen();
    this.keys();
    for (const { left, phoned, early, prompt: { agent }, hook: { event } } of this.asks.values()) {
      const how = left && agent && refused(event);
      if (!how) continue;
      if (how === "denied-computer" && phoned) this.hold({ heard: true, early });
      this.closed((e) => e === event, how);
      this.gone(event.conversationId);
      this.settle();
    }
  }

  // Esc before the first word of a reply is something that agy writes nowhere. A message from the phone would wait for the next turn then. So if somebody
  // has pressed a key since the model was asked, and nothing has come of it: the bell wakes agy if it is at its prompt, and without one the message goes back.
  unseen() {
    const mail = this.mail.filter((m) => !m.sent && !m.rung && !m.tried), key = lastKey(this.tty);
    if (!this.thinking || !mail.length || (key && key < this.thinking) || Date.now() - Math.max(this.thinking, ...mail.map((m) => m.at)) < this.times.ring) return;
    if (this.both && this.bell.there) this.ring();
    else this.giveBack((m) => mail.includes(m));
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
    clearTimeout(this.rung);
    // The bell stays until the person's next prompt (main.mjs): agy tells its model when it ends, and by itself that would start a turn.
    if (!alive(this.agy)) this.bell.end();
    this.over();
  }
}
