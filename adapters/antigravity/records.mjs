// What agy writes down of a conversation (the transcript, whose path every hook is given), and what its model wants to do, in the words of
// docs/harness.md.
import fs from "node:fs";
import path from "node:path";
import { pathNotes } from "../../lib/pathnotes.mjs";
import { MAX_TEXT, clip } from "../../lib/transcript.mjs";

const MOST = 3e6; // bytes for one message to the daemon, which takes 4 MiB
const RECORDS = 500; // the most the daemon keeps
const RECENT = 512 * 1024; // bytes at the end of a transcript, enough to have what was typed last
export const PLAIN = "\x1b[39m"; // agy prints what a hook says to the person in red, unless this comes first

const cut = (s) => (s.length > MAX_TEXT ? clip(s, MAX_TEXT - 100) : s);
const small = (input) => JSON.parse(JSON.stringify(input ?? {}, (_, v) => (typeof v === "string" ? cut(v) : v)));
const iso = (ms = Date.now()) => new Date(ms || 0).toISOString();

// What a person typed, or a hook said for them, without what agy adds for the model.
const said = ({ content = "" }) => (/<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>(?=\n<|\n?$)/.exec(content)?.[1] ?? content).trim();

const COMMAND = /^\/slash-rc(?:\s+([\s\S]*))?$/;

function recent(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const { size } = fs.fstatSync(fd), from = Math.max(0, size - RECENT), bytes = Buffer.alloc(size - from);
    fs.readSync(fd, bytes, 0, bytes.length, from);
    return bytes.toString("utf8").split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  } catch {
    return [];
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// What a person has just typed after /slash-rc; null if this is something else, undefined if agy hasn't written it down yet.
//
// With every step agy says what the user's latest message is, and a phone's messages are the user's too. Its transcript says where each
// came from: USER_EXPLICIT is what was typed in the terminal. agy goes on naming the command in later steps, but then it is over.
//
// Usually that is before the model is asked. But when a report from the background goes in together with what was typed, agy runs that
// hook too early to show it. The one after the reply does.
export function typed({ hookEventName, conversationId, rootConversationId = conversationId, lastUserInput, transcriptPath }) {
  const words = /^P(re|ost)Invocation$/.test(hookEventName) && conversationId === rootConversationId && COMMAND.exec(String(lastUserInput ?? "").trim());
  if (!words) return null;
  const steps = recent(transcriptPath), at = steps.findLastIndex((s) => s.type === "USER_INPUT");
  if (at < 0 || said(steps[at]) !== words[0]) return undefined;
  const since = steps.slice(at + 1).filter((s) => s.type !== "SYSTEM_MESSAGE");
  const now = hookEventName === "PreInvocation" ? !since.length : since.length === 1 && since[0].type === "PLANNER_RESPONSE" && !since[0].tool_calls?.length;
  return steps[at].source === "USER_EXPLICIT" && now ? words[1] || "" : null;
}

// ---- the conversation

const STATE = { DONE: "done", RUNNING: "running", CANCELED: "stopped" }; // whatever else there is didn't work
const NO = /user denied permission/; // the answer to a prompt at the computer, which ends the turn there, or the subagent that asked
const FOR_THE_MODEL = /^tool call denied by pre-tool hook: |^(?:Created At: .*\n)?(?:Completed At: .*\n)?(?:Command exited with code 0\.\s*)?(?:Command output:\n)?/;
const ANSWERED = "The user has answered this on their phone:";
const TASK = /sender=\S+\/task-(\d+) .*? content=(?:Task id .* finished with result:\n)?([\s\S]*?)(?:\nLog: .*)?\n<\/SYSTEM_MESSAGE>/;
const ENDED = /sender=system \S+ content=Subagent "([\w-]+)" has been explicitly canceled by the user/;

// One line for a call: what it runs or touches. agy's names for that aren't the ones that slash-rc knows by itself.
const summary = ({ CommandLine, Path, query, Prompt, Message, toolSummary }) => CommandLine ?? Path ?? query ?? Prompt ?? Message ?? toolSummary;

function call(n, { name, args = {} }, state, out, ts) {
  const mcp = name === "call_mcp_tool", input = small(mcp ? args.Arguments : args), about = clip(String(summary(args) ?? "").replace(/\s+/g, " "), 300);
  return { kind: "tool", id: `s${n}`, name: mcp ? `mcp__${args.ServerName}__${args.ToolName}` : name, input, ...(about ? { summary: about } : {}), state, ...(out ? { out: cut(out) } : {}), ts };
}

// The records of one conversation, as its transcript grows. A line is a step, with a number, and a call's result is a step of its own: as
// many after the reply as the call is in it. After a rewind in the terminal, the numbers go on from where it went back to.
export class Log {
  // put(record): one is new, or different now. heard(what): what else there is, see session.mjs. sentBy(text): the id of the message from
  // a phone that this is.
  constructor(put, heard, sentBy) {
    Object.assign(this, { tell: put, heard, sentBy, recs: new Map(), calls: new Map(), behind: new Map(), notes: 0, last: -1, open: false, answered: false, waiting: null });
  }

  put(rec) {
    this.recs.set(rec.id, rec);
    if (this.recs.size > RECORDS) this.recs.delete(this.recs.keys().next().value);
    this.tell(rec);
  }

  note(text) {
    this.put({ kind: "note", id: `n${this.last}.${++this.notes}`, text: cut(text), ts: iso() });
  }

  entry(line) {
    const s = JSON.parse(line), n = s.step_index, ts = iso(Date.parse(s.created_at));
    if (!Number.isInteger(n)) return;
    this.settle();
    if (s.type === "USER_INPUT") this.input(s, n, ts);
    else if (s.type === "PLANNER_RESPONSE") this.reply(s, n, ts);
    else if (s.type === "GENERIC") this.result(s, n, ts);
    else if (s.type === "SYSTEM_MESSAGE") this.system(s);
    else if (s.type === "ERROR_MESSAGE" && s.error && !s.error.startsWith(PLAIN)) this.note(s.error); // another plugin's
    this.last = Math.max(this.last, n);
  }

  input(s, n, ts) {
    const text = said(s), here = s.source === "USER_EXPLICIT", command = here && COMMAND.test(text), msg = here ? "" : this.sentBy(text);
    if (n <= this.last) this.rewind(n);
    if (here) this.heard("typed");
    if (this.answered) this.end();
    this.waiting = () => {
      if (!command) this.open = true;
      this.answered = false;
      this.put({ kind: "user", id: `s${n}`, text: cut(text), via: here ? "terminal" : "phone", ...(msg ? { msg } : {}), ...(command ? { command } : {}), ts });
    };
    if (!here || !this.open) this.settle();
  }

  // Something typed while a turn seems to be running went into it, as "send immediately" does, or else the turn was cut short before agy
  // had anything to write down. agy's next step shows which, and the text waits for that, to come after the end of the turn if there is one.
  settle() {
    const { waiting } = this;
    this.waiting = null;
    waiting?.();
  }

  reply(s, n, ts) {
    const calls = s.tool_calls || [];
    this.open = true;
    if (s.content) this.put({ kind: "assistant", id: `s${n}`, text: cut(s.content), ts });
    calls.forEach((c, i) => {
      const at = n + 1 + i, plan = c.args?.ArtifactMetadata?.UserFacing && c.args.Content;
      this.calls.set(at, c);
      this.put(call(at, c, "running", "", ts));
      if (plan) this.put({ kind: "assistant", id: `p${at}`, text: cut(plan), ts }); // a plan is a file that the person is to read
    });
    this.answered = !calls.length && s.status === "DONE";
    if (s.error_code === 2) this.halt("cut");
  }

  result(s, n, ts) {
    const c = this.calls.get(n), no = NO.test(s.error);
    if (!c) return;
    this.calls.delete(n);
    if (s.status === "RUNNING") this.behind.set(n, c);
    if (s.status === "RUNNING" && c.name === "run_workflow") this.heard({ began: n });
    const out = no ? "Denied at the computer." : s.status === "RUNNING" ? "This goes on in the background." : (s.error || s.content || "").replace(FOR_THE_MODEL, "");
    this.put(call(n, c, out.startsWith(ANSWERED) ? "done" : s.exit_code ? "error" : STATE[s.status] || "error", out, ts));
    if (no || s.status === "CANCELED") this.halt(no ? { denied: n } : "cut");
  }

  system(s) {
    const [, n, out] = TASK.exec(s.content) || [], [, ended] = ENDED.exec(s.content) || [];
    if (n) this.finished(Number(n), out);
    if (ended) this.heard({ ended });
  }

  // A call that went on in the background has ended. There is no line for that where the call is.
  finished(n, out = "", error = "") {
    const c = this.behind.get(n);
    if (!c) return false;
    this.behind.delete(n);
    this.put(call(n, c, error || /exited with code [1-9]/.test(out) ? "error" : "done", error || out.replace(/^Duration: .*\n/, "").replace(FOR_THE_MODEL, ""), iso()));
    return true;
  }

  // The end of a turn, which agy doesn't write down either, nor how long it took. Without a reply at its end, it was interrupted. After
  // one that failed there is a note.
  end(how = this.answered ? "done" : "stopped", { ms, helpers } = {}) {
    if (!this.open) return;
    for (const [n, c] of this.calls) this.put(call(n, c, "stopped", "", iso()));
    this.calls.clear();
    if (how !== "failed") this.put({ kind: "turn", id: `t${this.last}`, ...(how === "stopped" ? { interrupted: true } : { ms }), ...(helpers ? { helpers } : {}), ts: iso() });
    this.open = this.answered = false;
  }

  halt(why) {
    this.heard(why);
    this.end("stopped");
  }

  rewind(n) {
    for (const id of this.recs.keys()) if (Number.parseInt(id.slice(1), 10) >= n) this.recs.delete(id);
    for (const steps of [this.calls, this.behind]) for (const at of steps.keys()) if (at >= n) steps.delete(at);
    this.last = n - 1;
    this.open = false;
    this.heard("rewound");
  }
}

// What became of a subagent's call that agy asked about at the computer; "" if it is still open there, or was allowed. No hook tells of a No,
// or that the subagent was ended in agy's own list, but its own transcript does.
export function refused({ transcriptPath, stepIdx }) {
  const s = recent(transcriptPath).findLast((x) => x.type === "GENERIC" && x.step_index === stepIdx);
  return NO.test(s?.error) ? "denied-computer" : s?.status === "CANCELED" ? "computer" : "";
}

// The latest records that fit into one message.
export function latest(recs) {
  let from = recs.length, left = MOST;
  while (from > 0 && (left -= Buffer.byteLength(JSON.stringify(recs[from - 1]))) > 0) from--;
  return recs.slice(from);
}

// ---- prompts

// Where a path ends when every link in it is followed, also if there is nothing there yet.
function follow(p) {
  try {
    return fs.realpathSync(p);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    const at = path.join(follow(path.dirname(p)), path.basename(p));
    let link;
    try { link = fs.readlinkSync(at); } catch { return at; }
    return follow(path.resolve(path.dirname(at), link));
  }
}
const real = (p) => { try { return p && follow(p); } catch { return ""; } }; // "" if that can't be told
const within = (dir, file) => !/^\.\.(\/|$)/.test(path.relative(dir, file));
const inside = (at, dirs) => !!at && dirs.map(real).some((dir) => dir && within(dir, at));

// What a call is about to touch, and the folders it may.
const FILE = /^(read|write|edit)_file$/;
const where = ({ name, args = {} }, { cwd = "", workspacePaths = [] }) => ({ file: FILE.test(name) ? path.resolve(cwd, String(args.Path)) : "", project: workspacePaths.length ? workspacePaths : [cwd] });

// What a file holds that agy would run as a workflow; "" if it wouldn't, or if there is more to it than that text.
function script(file) {
  try {
    const s = fs.statSync(file), more = fs.existsSync(path.join(path.dirname(file), "workflow.json"));
    return s.isFile() && s.size <= 1 << 20 && !more ? fs.readFileSync(file, "utf8") : "";
  } catch {
    return "";
  }
}

// What a phone is asked before agy does it: { ask, key }, or null if agy never asks about it either. Those are the actions that agy lists
// as "Ask" (https://antigravity.google/docs/permissions): commands, files outside the project, changes to files, MCP servers and pages on
// the web. A rule, a mode or its sandbox can make it ask less. A hook isn't told, so a phone may be asked where the terminal wouldn't.
//
// `rule` is what "Allow for this session" allows, and `key` is how that is remembered. `also` goes with an Allow.
export function prompt({ name, args = {} }, { cwd = "", workspacePaths = [], artifactDirectoryPath = "" }) {
  const { file, project } = where({ name, args }, { cwd, workspacePaths });
  const ask = (rule, tool = name, input = args, more = {}) => ({ ask: { ask: "permission", tool, input: whole(input), ...(rule ? { rule } : {}), ...more }, key: rule && [cwd, name, rule].join("\n") });
  if (name === "ask_question") return { ask: questions(args) };
  if (name === "run_command") return ask(`${args.CommandLine}${args.BypassSandbox ? "  (outside the sandbox)" : ""}`);
  if (name === "run_workflow") {
    // A program. agy shows its text, also if that is in a file, and then what was shown has to be what runs.
    const Script = args.Script || script(path.resolve(cwd, String(args.ScriptPath)));
    return Script ? { ...ask("", name, { ...args, Script }), also: args.ScriptPath && { overwrite: { Script, ScriptPath: "" } } } : null;
  }
  if (name === "call_mcp_tool") return ask(`${args.ServerName}/${args.ToolName}`, String(args.ToolName), args.Arguments, { server: String(args.ServerName) });
  if (file) {
    const at = real(file), here = inside(at, project);
    if (inside(at, [artifactDirectoryPath]) || (here && name === "read_file")) return null; // the first is agy's own folder for plans
    const { ask: a } = ask(here ? `changes to files in ${project.join(", ")}` : "");
    return { ask: a, key: a.rule };
  }
  if (name.startsWith("mcp_")) return ask(name);
  return /^browser_|url/.test(name) ? ask("") : null;
}

// What the request doesn't say by itself, and agy's own prompt does. And what that leaves out: that a file is replaced.
export async function notes({ toolCall: { name, args = {} }, cwd = "", workspacePaths }) {
  if (name === "run_workflow" || (name === "run_command" && args.BypassSandbox)) return ["This runs outside Antigravity's sandbox: it can reach the network, and all your files."];
  const { file, project } = where({ name, args }, { cwd, workspacePaths }), dir = project.find((p) => within(p, file));
  if (!file) return [];
  const more = await pathNotes(file, { cwd: dir || cwd, replaces: name === "write_file" && !!args.Overwrite });
  return dir || inside(real(file), project) ? more : ["This is outside the session's folder.", ...more];
}

// A request that is too long for one message can't be shown, and so can't be allowed from a phone: enough of it goes there to say so.
function whole(input = {}) {
  const text = JSON.stringify(input);
  return Buffer.byteLength(text) < MOST ? input : { cut: text.slice(0, 300e3) };
}

const questions = ({ questions: list = [] }) => ({
  ask: "question", tool: "ask_question",
  input: { questions: list.map((q) => ({ question: q.question, header: "", options: q.options.map((label) => ({ label, description: "" })), multiSelect: !!q.is_multi_select, other: true })) },
});

// For the model. A hook can only refuse a question, and this is why it did.
export const answered = (answers) => `${ANSWERED}\n${Object.entries(answers).map(([question, answer]) => `${question} ${answer}`).join("\n")}`;
