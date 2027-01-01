// Antigravity CLI, played: one conversation, which it writes down as the real one does, with its hooks at the same points and with the same
// input. What they answer has the same effect. All of this was looked up in what version 1.6.4 did with a scripted model.
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const HEAD = "The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n";
const TIMES = "Created At: 2026-12-01T10:00:00-05:00\nCompleted At: 2026-12-01T10:00:01-05:00\n";
const SKILL = "\n\nThe user has mentioned some items in the form @[ITEM]. Here is extra information about the items that were mentioned by the user, in the order that they appear:\n\n/slash-rc is a [Slash Command]:\n<SKILL>The user has explicitly invoked the (slash-rc) skill.</SKILL>";

// The lines of its transcript.
const line = (source, type, more) => ({ source, type, status: "DONE", created_at: "2026-12-01T15:00:00Z", ...more });
const input = (text) => `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-01T10:00:00-05:00.${text.startsWith("/slash-rc") ? SKILL : ""}\n</ADDITIONAL_METADATA>`;
export const typed = (text) => line("USER_EXPLICIT", "USER_INPUT", { content: input(text) });
export const sent = (text) => line("SYSTEM_SDK", "USER_INPUT", { content: input(text) });
export const shown = (error) => line("SYSTEM_SDK", "ERROR_MESSAGE", { error });
export const system = (text) => line("SYSTEM", "SYSTEM_MESSAGE", { content: `${HEAD}${text}\n</SYSTEM_MESSAGE>` });
export const report = (sender, text) => system(`[Message] timestamp=2026-12-01T15:00:00Z sender=${sender} priority=MESSAGE_PRIORITY_HIGH content=${text}`);
export const killed = (sid) => report("system", `Subagent "${sid}" has been explicitly canceled by the user and will be idle until you send a message to it directly.`);
export const reply = (content, calls = [], thinking = "") => line("MODEL", "PLANNER_RESPONSE", { model: "scripted", input_tokens: 100, output_tokens: 10, ...(content ? { content } : {}), ...(thinking ? { thinking } : {}), ...(calls.length ? { tool_calls: calls.map(({ name, args }) => ({ name, args })) } : {}) });
export const cut = (content, thinking) => ({ ...reply(content, [], thinking), status: "ERROR", error: "context canceled by user", error_code: 2 });
// A try that failed, whole or not. agy says so, has nothing of it in its terminal any more, and asks again.
export const lost = (content, calls, thinking) => [
  { ...reply(content, calls, thinking), status: "ERROR", error: "unexpected EOF", error_code: 2 },
  line("SYSTEM", "ERROR_MESSAGE", { error: "API error (attempt 1): unexpected EOF", error_code: 2 }),
];
export const blocked = (content) => [
  { ...reply(content), status: "ERROR", error: "response was blocked by content safety filters" },
  line("SYSTEM", "ERROR_MESSAGE", { error: "A response attempt was blocked by content safety filters\nPlease provide a response that complies with content policies, or briefly explain to the user why you cannot help with this request" }),
];
export const result = (text, more) => line("MODEL", "GENERIC", { ...more, content: `${TIMES}${text}` });
// The pictures and other such things that a step comes with. agy has a copy of each in the conversation's own folder, and says where: with or without file://.
export const media = (...uris) => ({ media: uris.map((uri) => ({ mime_type: { png: "image/png", jpg: "image/jpeg", pdf: "application/pdf" }[uri.split(".").at(-1)], uri })) });
export const failed = (error) => result(`Encountered error in step execution: ${error}`, { status: "ERROR", error });
export const refused = (command) => failed(`permission check failed for command "${command}": user denied permission to run command:\n${command}`);
export const canceled = () => result("Step was canceled", { status: "CANCELED" });
export const background = (task, about) => line("MODEL", "GENERIC", { status: "RUNNING", content: `Created At: 2026-12-01T10:00:00-05:00\nTool is running as a background task with task id: ${task}\nTask Description: ${about}\nTask logs are available at: file:///home/ada/.gemini/${task}.log` });
export const finished = (task, out) => report(task, `Task id "${task}" finished with result:\nDuration: 14s\n${out}\nLog: file:///home/ada/.gemini/${task}.log`);

// Calls of a model.
export const RUN = (CommandLine, more = {}) => ({ name: "run_command", args: { CommandLine, WaitMsBeforeAsync: 5000, toolSummary: "Run it", ...more }, out: "Command exited with code 0.\n\nCommand output:\nfine\r\n" });
export const SUBAGENT = (id, Role = "Tester") => ({ name: "invoke_subagent", args: { Prompt: "Test it", Role, TypeName: "self" }, out: `Created the following subagent:\n{\n  "conversationId":  "${id}"\n}\nThe subagent will send you a message when it has completed its task.` });
export const NO_PROMPT = /^(ask_question|invoke_subagent|manage_subagents|schedule|search_web)$/; // and calls that are `free`: reading in the project, and writing in agy's own folder

export class Agy {
  // hooks: { run(event), drop(event) }: run one and give back what it answers, or end it as Esc does.
  constructor(dir, sid, hooks) {
    Object.assign(this, { dir, sid, hooks, model: [], step: 0, ids: 0, words: "", waiting: new Set(), prompts: [], unasked: false, honest: true, news: [], loop: null, screen: [], after: null, behind: new Set(), again: 0, noted: true });
    this.file = path.join(dir, "antigravity-cli", "brain", sid, ".system_generated", "logs", "transcript_full.jsonl");
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, "");
    fs.mkdirSync(path.join(dir, "antigravity-cli", "presence"), { recursive: true });
    this.show();
  }

  // The terminal shows this conversation, or another one, and this works on behind it. agy keeps a file open for the one that it shows.
  show(it = true) {
    if (this.shown !== undefined) fs.closeSync(this.shown);
    this.shown = it ? fs.openSync(path.join(this.dir, "antigravity-cli", "presence", `${this.sid}.lock`), "w") : undefined;
  }

  write(entry, at = this.step) {
    entry.created_at = `${new Date(Date.now()).toISOString().slice(0, 19)}Z`;
    if (at === this.step) this.step++;
    if (entry.type === "USER_INPUT") this.words = /<USER_REQUEST>\n([\s\S]*)\n<\/USER_REQUEST>/.exec(entry.content)[1];
    fs.appendFileSync(this.file, `${JSON.stringify({ step_index: at, ...entry })}\n`);
  }

  // Runs a hook. Null if Esc ended it.
  hook(hookEventName, more = {}, of = {}) {
    if (hookEventName === "Stop" && more.fullyIdle) this.behind.delete(of.conversationId);
    const event = {
      artifactDirectoryPath: path.join(this.dir, "antigravity-cli", "brain", this.sid), conversationId: this.sid, cwd: this.dir, hookEventName, lastUserInput: this.words, modelName: "scripted",
      rootConversationId: this.sid, transcriptPath: this.file, workspacePaths: [this.dir], ...more, ...of,
    };
    return new Promise((resolve) => {
      const one = { event, end: () => { this.waiting.delete(one); this.hooks.drop(event); resolve(null); } };
      this.waiting.add(one);
      this.hooks.run(event).then((answer) => { this.waiting.delete(one); resolve(answer); });
    });
  }

  // What was typed. A report that is waiting goes in together with it, and only after the first hook.
  type(text) {
    const entry = typed(text);
    if (this.noted) fs.appendFileSync(path.join(this.dir, "antigravity-cli", "history.jsonl"), `${JSON.stringify({ display: text, timestamp: Date.now(), workspace: this.dir, conversationId: this.sid })}\n`);
    if (this.skill && text.startsWith("/slash-rc")) entry.content = entry.content.replace(/\n<\/ADDITIONAL_METADATA>|$/, (end) => `\n/slash-rc is a [Slash Command]:\n<SKILL>The path to the skill file is:\n/x/SKILL.md\nHere are its contents:\n${this.skill.trim()}</SKILL>${end}`);
    this.after = [...this.news.splice(0), entry];
    if (this.after.length === 1) { this.write(this.after[0]); this.after = null; }
    return this.run();
  }

  // A turn of its own accord, once something in the background has a report.
  tell(entry) {
    this.news.push(entry);
    if (!this.loop) this.run();
  }

  run() {
    const turn = { over: false };
    this.loop = turn;
    return turn.done = this.steps(turn).catch((e) => { if (e !== turn) throw e; }).then(() => {
      if (this.loop !== turn) return;
      this.loop = null;
      if (this.news.length && !turn.over) this.run(); // it came just at the end
    });
  }

  async steps(turn) {
    const now = () => { if (turn.over) throw turn; };
    let invocationNum = 0, executionNum = 0;
    for (;;) {
      let error = "", why = "";
      const pre = await this.hook("PreInvocation", { invocationNum, initialNumSteps: this.step });
      now();
      this.inject(pre);
      if (pre.terminationBehavior === "terminate" && this.news.length && !this.after) { // its report isn't in the conversation then, and it begins again with that, without end
        if (++this.again > 20) throw new Error("agy goes round in circles");
      } else this.again = 0;
      if (pre.terminationBehavior !== "terminate") for (const entry of [...(this.after || []), ...this.news.splice(0)]) this.write(entry);
      if (pre.terminationBehavior === "terminate") for (const entry of this.after || []) this.write(entry);
      this.after = null;
      if (pre.terminationBehavior === "terminate") why = "TERMINAL_CUSTOM_HOOK";
      else {
        const next = this.model.shift() ?? "Done.", { text = "", calls = [], thinks, fail, until, partly, breaks } = typeof next === "string" ? { text: next } : next;
        this.partly = partly;
        await sleep(30); // no model answers at once
        await until;
        now();
        if (fail) [why, error] = ["ERROR", fail];
        else {
          if (breaks) { // the connection did, in the middle of the reply
            for (const entry of lost(breaks, calls, thinks)) this.write(entry);
            await sleep(60);
            now();
          }
          const at = this.step + 1;
          this.write(reply(text, calls, thinks));
          this.step += calls.length;
          await Promise.all(calls.map((c, i) => this.call(c, at + i, turn)));
          await sleep(15); // a hook is a process, which takes its time
          now();
          const post = await this.hook("PostInvocation", { invocationNum, initialNumSteps: this.step });
          now();
          this.inject(post);
          if (post.terminationBehavior === "terminate") why = "TERMINAL_CUSTOM_HOOK";
          else if (post.terminationBehavior !== "force_continue" && !calls.length && !this.news.length) why = "NO_TOOL_CALL";
        }
      }
      invocationNum++;
      if (!why) continue;
      const stop = await this.hook("Stop", { executionNum, continuationActive: executionNum > 0, terminationReason: why, error, fullyIdle: !this.behind.size });
      now();
      if (stop.decision !== "continue" || executionNum === 10) return;
      executionNum++;
      this.write(system(`Stop hook blocked termination: ${stop.reason}`));
    }
  }

  inject({ injectSteps = [] }) {
    for (const { userMessage, systemMessage, errorMessage } of injectSteps) {
      if (userMessage !== undefined) this.write(sent(userMessage.replace(/\r\n?/g, "\n").replace(/(?![\t\n])\p{Cc}|\p{Cf}/gu, "").toWellFormed().trim()));
      else if (systemMessage) this.write({ ...system(`The following system message was injected by a PreInvocation hook:\n${systemMessage.systemMessage}`), source: "SYSTEM_SDK" });
      else { this.write(shown(errorMessage.userMessage)); this.screen.push(errorMessage.userMessage); }
    }
  }

  async call(c, at, turn) {
    const toolCall = { args: c.args, id: `fc_${++this.ids}`, name: c.name };
    const a = await this.hook("PreToolUse", { stepIdx: at, toolCall });
    if (!a || turn.over) return this.write(canceled(), at);
    if (a.decision === "deny") return this.write(failed(`tool call denied by pre-tool hook: ${a.reason}`), at);
    Object.assign(c.args, a.overwrite);
    // unasked: what a mode such as accept-edits does with this. honest: whether a hook can make it ask, which it can't in always-proceed.
    const own = !this.unasked && !c.free && !NO_PROMPT.test(c.name);
    if (a.decision === "auto_approve" ? c.rule : a.decision === "force_ask" ? this.honest : own) {
      const how = await new Promise((resolve) => { this.prompts.push({ call: c, resolve }); });
      if (how !== "yes") {
        this.write(how === "no" ? refused(c.args.CommandLine) : canceled(), at);
        turn.over = true;
        this.dismiss();
        return;
      }
    }
    await c.until;
    if (turn.over) return this.write(canceled(), at);
    if (c.task && !c.args.IsDaemon) this.behind.add(at);
    if (c.name === "invoke_subagent") for (const [, id] of c.out.matchAll(/"conversationId": *"([\w-]+)"/g)) this.behind.add(id);
    if (/^kill/.test(c.args.Action)) this.behind.clear();
    if (c.task) return this.write(background(`${this.sid}/task-${at}`, c.args.CommandLine ?? c.args.Description), at);
    this.write(result(c.out, { ...(c.name === "run_command" ? { exit_code: Number(/code (\d+)/.exec(c.out)[1]) } : {}), ...(c.media ? media(...c.media) : {}) }), at);
    await this.hook("PostToolUse", { stepIdx: at, toolCall, error: "", result: c.out });
  }

  // A command or a workflow in the background has ended.
  async finish(at, out) {
    this.behind.delete(at);
    await this.hook("PostToolUse", { stepIdx: at, toolCall: { args: {}, id: "fc_bg", name: "run_command" }, error: "", result: `Duration: 14s\n${out}` });
    this.tell(finished(`${this.sid}/task-${at}`, out));
  }

  // Esc in the terminal: whatever runs or waits is ended, and no hook hears of it.
  esc() {
    if (!this.loop) return;
    this.loop.over = true;
    this.loop = null;
    if (this.partly) this.write(cut(this.partly));
    this.partly = "";
    this.dismiss();
  }

  // What else a turn waited for goes with it.
  dismiss() {
    for (const p of this.prompts.splice(0)) p.resolve("esc");
    for (const one of this.waiting) if (one.event.conversationId === this.sid) one.end();
  }
}
