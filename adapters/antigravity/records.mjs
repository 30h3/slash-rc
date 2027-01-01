// What agy writes down of a conversation (the transcript, whose path every hook is given), and what its model wants to do, in the words of
// docs/harness.md.
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathNotes } from "../../lib/pathnotes.mjs";
import { clipped } from "../../lib/pictures.mjs";
import { MAX_TEXT, MAX_THOUGHT, clip } from "../../lib/transcript.mjs";
import { rootOf } from "./unasked.mjs";

const MOST = 3e6; // bytes of one prompt
const RECORDS = 500; // the most the daemon keeps
const RECENT = 512 * 1024; // bytes at the end of a transcript, enough to have what was typed last
export const PLAIN = "\x1b[39m"; // agy prints what a hook says to the person in red, unless this comes first

const cut = (s) => (s.length > MAX_TEXT ? clip(s, MAX_TEXT - 100) : s);
const small = (input) => JSON.parse(JSON.stringify(input ?? {}, (_, v) => (typeof v === "string" ? cut(v) : v)));
const iso = (ms = Date.now()) => new Date(ms || 0).toISOString();

// What a person typed, or a hook said for them, without what agy adds for the model.
const said = ({ content = "" }) => (/<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>(?=\n<|\n?$)/.exec(content)?.[1] ?? content).trim();

// A message from a phone, without what agy leaves out of it. And whether a line of agy's is this one: its words can have agy's own marks in them.
const seen = (text) => text.replace(/\r\n?/g, "\n").replace(/(?![\t\n])\p{Cc}/gu, "").trim();
export const isIt = (content, text) => bare(content).startsWith(bare(`<USER_REQUEST>${text}</USER_REQUEST>`));

const COMMAND = /^\/slash-rc(?:\s+([\s\S]*))?$/;

function recent(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const { size } = fs.fstatSync(fd), from = Math.max(0, size - RECENT), bytes = Buffer.alloc(size - from);
    fs.readSync(fd, bytes, 0, bytes.length, from);
    return lines(bytes.toString("utf8"));
  } catch {
    return [];
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
const lines = (text) => text.split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });

// Whether agy gives its model another text for /slash-rc than the one here now. It reads that when it starts, and writes down what the model gets.
export function oldSkill(transcriptPath) {
  const given = /\nHere are its contents:\n([\s\S]*?)<\/SKILL>/.exec(recent(transcriptPath).findLast((s) => s.type === "USER_INPUT" && COMMAND.test(said(s)))?.content)?.[1];
  return !!given && given.trim() !== fs.readFileSync(new URL("skill/SKILL.md", import.meta.url), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").trim();
}

// The last step that is in a transcript.
export const lastStep = (transcriptPath) => recent(transcriptPath).at(-1)?.step_index;

// How many prompts somebody has typed in the terminal in this conversation, for hook.sh, which counts them the same way.
export function prompts(transcriptPath) {
  const here = `"conversationId":"${sidOf(transcriptPath)}"`; // what was typed after a / or a ! has a type
  try { return fs.readFileSync(historyOf(transcriptPath), "utf8").split("\n").filter((l) => l.includes(here) && !l.includes('"type":"')).length; } catch { return 0; }
}

// A text as it can be compared with what agy made of it: agy leaves out nearly all characters that can't be seen, and turns half an emoji into another one.
const bare = (text) => String(text).replace(/[\p{C}\s\uFFFD]/gu, "");

// What was typed in agy's terminal in this conversation, and when. agy writes it down at once, also for what has to wait until a turn is over. Only this shows
// that somebody has typed something: the transcript is in a folder where the model can write without asking.
const sidOf = (transcriptPath) => String(transcriptPath).split(`${path.sep}brain${path.sep}`)[1]?.split(path.sep)[0];
const historyOf = (transcriptPath) => path.join(rootOf(transcriptPath), "history.jsonl");
function history(transcriptPath) {
  const sid = sidOf(transcriptPath);
  let text = "";
  try { text = fs.readFileSync(historyOf(transcriptPath), "utf8"); } catch { /* nobody has typed anything, or an older agy */ }
  return lines(text).filter((l) => typeof l?.display === "string" && Number.isSafeInteger(l.timestamp) && l.timestamp >= 1e9 && l.conversationId === sid && l.type !== "shell");
}
// What agy's history has already: every number in it that can be a time. A line whose time was there isn't new, whatever else it says. In some modes the model can
// write in there as well, with any date, and in ways that only agy reads, such as "Display" for "display". An agy that ends, also another one, writes them all
// down as its own, sorts the file by date and cuts it down to 2000 lines. So neither the place of a line nor how it looks says anything.
export function typedAlready(transcriptPath) {
  try { return [...new Set(fs.readFileSync(historyOf(transcriptPath), "utf8").match(/\d{9,}/g))]; } catch { return []; }
}

// Says of a line whether it came after a refusal (refusal.mjs): it wasn't there yet. The clock can have been set since, so that isn't asked.
// slash-rc hears a moment later of a No or Esc at the computer. Then a line from that moment counts too, if it wasn't there when the phone was asked.
// Of a refusal that hook.sh has written down, only the number of prompts is known.
const HEARD = 2e3;
function lateFor({ at, known, count = 0, heard, early = known }, transcriptPath) {
  if (!Array.isArray(known)) { const more = prompts(transcriptPath) > count; return () => more; }
  const then = new Set(known), before = new Set(early), time = (l) => String(l.timestamp);
  return (l) => !then.has(time(l)) || (!!heard && l.timestamp > at - HEARD && l.timestamp <= at && !before.has(time(l)));
}
// The line there that a typed step of the transcript is. Its words can differ, as after a paste: then it is the last prompt since.
const lineOf = (all, s, late) => all.findLast((l) => bare(l.display) === bare(said(s)) && l.timestamp < Date.parse(s.created_at) + 1000) || all.findLast((l) => late(l) && !l.type && !COMMAND.test(l.display));
const typedHere = (s) => s.type === "USER_INPUT" && s.source === "USER_EXPLICIT";
const sinceThen = (s, { at, step = Infinity }) => typedHere(s) && (s.step_index > step || Date.parse(s.created_at) > at); // created_at is to the second

// Whether somebody has typed a prompt in the terminal since a refusal. One that was waiting there already doesn't count, and /slash-rc is none.
export function typedSince(transcriptPath, about) {
  const steps = recent(transcriptPath).filter((s) => sinceThen(s, about) && !COMMAND.test(said(s)));
  if (!steps.length) return false;
  const own = history(transcriptPath), late = lateFor(about, transcriptPath);
  return steps.some((s) => { const l = lineOf(own, s, late); return !!l && late(l); });
}

// The last typed line since a refusal, if only the transcript has it: its step, or "". Then either agy's history isn't where it was, or the model made it up.
export function onlyThere(transcriptPath, about) {
  const own = history(transcriptPath), late = lateFor(about, transcriptPath), came = (s) => { const l = lineOf(own, s, late); return !!l && late(l); };
  return recent(transcriptPath).findLast((s) => sinceThen(s, about) && !COMMAND.test(said(s)) && !came(s))?.step_index ?? "";
}

// What somebody has typed since a refusal that the turn can be for which begins now: its step, or when it was typed if agy hasn't written it down yet, as when
// a report goes in together with it. "" if there is nothing, and agy begins this turn by itself. So it does if that is what the last turn was for.
export function typedNow(transcriptPath, about) {
  const own = history(transcriptPath), late = lateFor(about, transcriptPath), steps = recent(transcriptPath), last = steps.findLast((s) => !/^(SYSTEM|ERROR)_MESSAGE$/.test(s.type));
  if (last && sinceThen(last, about) && lineOf(own, last, late)) return `s${last.step_index}`;
  const known = new Set(steps.filter(typedHere).map((s) => bare(said(s))));
  return String(own.findLast((l) => late(l) && !known.has(bare(l.display)))?.timestamp ?? "");
}

// Whether this would change what agy itself writes down about its conversations. Nothing needs that, and a refusal goes by it.
export function guarded({ name, args = {} }, { transcriptPath }) {
  if (!FILE.test(name) || name === "read_file") return false;
  const at = real(pathOf(args.Path)), root = real(rootOf(transcriptPath));
  return !!at && !!root && /^(history\.jsonl|brain\/[^/]+\/\.system_generated(\/.*)?)$/.test(path.relative(root.toLowerCase(), at.toLowerCase()));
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
const ESC = /canceled by user/;
const FOR_THE_MODEL = /^tool call denied by pre-tool hook: |^(?:Created At: .*\n)?(?:Completed At: .*\n)?(?:Command exited with code 0\.\s*)?(?:Command output:\n)?/;
const ANSWERED = "The user has answered this on their phone:";
const TASK = /sender=\S+\/task-(\d+) .*? content=(?:Task id .* finished with result:\n)?([\s\S]*?)(?:\nLog: .*)?\n<\/SYSTEM_MESSAGE>/;
const ENDED = /sender=system \S+ content=Subagent "([\w-]+)" has been explicitly canceled by the user/;

// The pictures of a step, as entries for its record. agy keeps a copy of each beside the transcript, whether its model looked at a file, an MCP
// server's tool returned it or somebody pasted it. Of a large one from a server there is only a line in the result, which says where the copy is.
// near: where agy keeps those of this conversation. Any other place is only what a page or a server says.
const SAVED = /^\[Resource offloaded to (file:.*\/\.system_generated\/steps\/(\d+)\/media_\d+\.(?:png|jpe?g|webp|gif))\]$\n?/gm;
function shots({ media = [], content = "", step_index: n, type }, near) {
  const saved = type === "GENERIC" ? [...content.matchAll(SAVED)].filter(([, uri, step]) => Number(step) === n && pathOf(uri).startsWith(near)) : [];
  const all = saved.length ? saved.map(([, uri]) => uri) : media.filter((m) => /^image\/(?:png|jpe?g|webp|gif)$/.test(m.mime_type)).map((m) => m.uri);
  return all.map((uri) => ({ path: pathOf(uri) })).filter((x) => x.path);
}

// What agy calls an artifact: a file that its model wrote for the person. Null for any other, for one that waits for their yes, which stays text in the
// conversation, and if the file has changed since. Then this version is gone, and the step says what was done.
function artifact({ name, args = {} }, ts) {
  const { UserFacing, RequestFeedback, Summary = "" } = args.ArtifactMetadata || {}, file = pathOf(args.Path), text = String(args.Content ?? "");
  if (!UserFacing || RequestFeedback || !file) return null;
  const entry = name === "write_file" ? text && { data: Buffer.from(text).toString("base64") } : unchanged(file, ts) && { path: file };
  return entry ? { ...(Summary ? { text: cut(String(Summary)) } : {}), files: [{ ...entry, name: path.basename(file) }] } : null;
}
const unchanged = (file, ts) => { try { return fs.statSync(file).mtimeMs <= Date.parse(ts) + 5000; } catch { return false; } };

// A picture that agy's model has made. This is by agy's own words only: making one needs an account. The prompt for it is no caption.
function made({ name }, { content }) {
  const file = name === "generate_image" && pathOf(/^Generated image is saved at (.+)\.$/m.exec(content)?.[1]);
  return file ? { files: [{ path: file, name: path.basename(file) }] } : null;
}

// One line for a call: what it runs or touches. agy's names for that aren't the ones that slash-rc knows by itself.
const summary = ({ CommandLine, Path, query, Prompt, Message, toolSummary }) => CommandLine ?? (pathOf(Path) || Path) ?? query ?? Prompt ?? Message ?? toolSummary;

function call(n, { name, args = {} }, state, out, ts) {
  const mcp = name === "call_mcp_tool", input = small(mcp ? args.Arguments : args), about = clip(String(summary(args) ?? "").replace(/\s+/g, " "), 300);
  return { kind: "tool", id: `s${n}`, name: mcp ? `mcp__${args.ServerName}__${args.ToolName}` : name, input, ...(about ? { summary: about } : {}), state, ...(out ? { out: cut(out) } : {}), ts };
}

// The records of one conversation, as its transcript grows. A line is a step, with a number, and a call's result is a step of its own: as
// many after the reply as the call is in it. After a rewind in the terminal, the numbers go on from where it went back to.
export class Log {
  // put(record): one is new, or different now. heard(what): what else there is, see session.mjs. sentBy(content): the message from a phone that
  // this is, { id, text }. near: the folder of its steps.
  constructor(put, heard, sentBy, near) {
    Object.assign(this, { tell: put, heard, sentBy, near, recs: new Map(), calls: new Map(), behind: new Map(), notes: 0, last: -1, open: false, answered: false, waiting: null, loose: [] }); // loose: the records of messages from a phone that nobody knew, see `claim`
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
    const here = s.source === "USER_EXPLICIT", sent = here ? null : this.sentBy(String(s.content)), text = sent ? seen(sent.text) : said(s), command = here && COMMAND.test(text), msg = sent?.id, pictures = shots(s, this.near);
    if (n <= this.last) this.rewind(n);
    if (here) this.heard("typed");
    if (this.answered) this.end();
    this.waiting = () => {
      if (!command) this.open = true;
      this.answered = false;
      this.put({ kind: "user", id: `s${n}`, text: clipped(text, cut), ...(pictures.length ? { pictures } : {}), via: here ? "terminal" : "phone", ...(msg ? { msg } : {}), ...(command ? { command } : {}), ts });
      if (!here && !msg) this.loose.push(`s${n}`);
    };
    if (!here || !this.open) this.settle();
  }

  // agy has read this message, and wrote it down in words that it can't be told by: it is the first one that nobody knew. False if there is none.
  claim({ id, text }) {
    this.settle();
    const rec = this.recs.get(this.loose.shift());
    if (rec) this.put({ ...rec, text: clipped(seen(text), cut), msg: id });
    return !!rec;
  }

  // Something typed while a turn seems to be running went into it, as "send immediately" does, or else the turn was cut short before agy
  // had anything to write down. agy's next step shows which, and the text waits for that, to come after the end of the turn if there is one.
  settle() {
    const { waiting } = this;
    this.waiting = null;
    waiting?.();
  }

  reply(s, n, ts) {
    const calls = s.tool_calls || [], esc = ESC.test(s.error), thought = typeof s.thinking === "string" ? s.thinking.trim() : "";
    this.open = true;
    this.answered = false;
    // A try that failed: the connection broke, or the reply was too long or not allowed. agy has thrown all of it away, and asks again.
    if (s.status === "ERROR" && !esc) return;
    if (thought && !esc) this.put({ kind: "assistant", thought: true, id: `h${n}`, text: clip(thought, MAX_THOUGHT), ts }); // Esc takes a thought off the screen, too
    if (s.content) this.put({ kind: "assistant", id: `s${n}`, text: cut(s.content), ts });
    calls.forEach((c, i) => {
      const at = n + 1 + i, { UserFacing, RequestFeedback } = c.args?.ArtifactMetadata || {}, plan = UserFacing && RequestFeedback && c.args.Content;
      this.calls.set(at, c);
      this.put(call(at, c, "running", "", ts));
      if (plan) this.put({ kind: "assistant", id: `p${at}`, text: cut(plan), ts }); // a file that the person is to read now, and say yes to
    });
    this.answered = !calls.length && s.status === "DONE";
    if (esc) this.halt("cut");
  }

  result(s, n, ts) {
    const c = this.calls.get(n), no = NO.test(s.error);
    if (!c) return;
    this.calls.delete(n);
    if (s.status === "RUNNING") this.behind.set(n, c);
    if (s.status === "RUNNING" && c.name === "run_workflow") this.heard({ began: n });
    const pictures = shots(s, this.near), said = (s.error || s.content || "").replace(FOR_THE_MODEL, "");
    const out = no ? "Denied at the computer." : s.status === "RUNNING" ? "This goes on in the background." : pictures.length ? said.replace(SAVED, "").trimEnd() : said;
    const state = out.startsWith(ANSWERED) ? "done" : s.exit_code ? "error" : STATE[s.status] || "error", shows = state === "done" && (artifact(c, ts) || made(c, s));
    this.put(shows ? { kind: "shown", id: `s${n}`, ...shows, ts } : { ...call(n, c, state, out, ts), ...(pictures.length ? { pictures } : {}) });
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

// The path that a parameter names. agy takes a whole one, or the address of a file on this computer, where %2e is a dot. "" for anything
// else: agy refuses nearly all of that, and nobody can tell where it leads.
export function pathOf(v) {
  if (typeof v !== "string") return "";
  const [, address] = /^file:\/\/(?:localhost)?(\/[^?#]*)$/.exec(v) || [];
  try {
    const p = address ? decodeURIComponent(address) : v;
    return path.isAbsolute(p) ? path.resolve(p) : "";
  } catch {
    return "";
  }
}

const FILE = /^(read|write|edit)_file$/;
const folders = ({ cwd = "", workspacePaths = [] }) => (workspacePaths.length ? workspacePaths : [cwd]);

// What a file holds that agy would run as a workflow; "" if it wouldn't.
function script(file) {
  try {
    const s = fs.statSync(file);
    return s.isFile() && s.size <= 1 << 20 ? fs.readFileSync(file, "utf8") : "";
  } catch {
    return "";
  }
}

// How often each part that an edit_file is to replace is in the file, as agy counts; null if that can't be told soon.
function matches(file, { Target, Edits = [{ Target }] }) {
  const same = (s) => s.replaceAll("\r\n", "\n");
  const count = async () => {
    const s = await fs.promises.stat(file);
    if (!s.isFile() || s.size > 5e6) return null;
    const text = same(await fs.promises.readFile(file, "utf8"));
    return Edits.map((e) => (e.Target ? text.split(same(e.Target)).length - 1 : 0));
  };
  return Promise.race([count().catch(() => null), sleep(400, null, { ref: false })]);
}

// What a phone is asked before agy does it: { ask, key }, or null if agy never asks about it either. Those are the actions that agy lists
// as "Ask" (https://antigravity.google/docs/permissions): commands, files outside the project, changes to files, MCP servers and pages on
// the web. A rule, a mode or its sandbox can make it ask less. A hook isn't told, so a phone may be asked where the terminal wouldn't.
//
// `rule` is what "Allow for this session" allows, and `key` is how that is remembered. `also` goes with an Allow, so that agy gets what was
// looked at and shown here, however the model spelled it. `at` is where a file really is, now. `unseen`: it is a program whose text couldn't
// be read.
export function prompt({ name, args = {} }, { cwd = "", workspacePaths = [], artifactDirectoryPath = "", transcriptPath = "" }) {
  const project = folders({ cwd, workspacePaths });
  const ask = (rule, tool = name, input = args, more = {}) => ({ ask: { ask: "permission", tool, input: whole(input), ...(rule ? { rule } : {}), ...more }, key: rule && [cwd, name, rule].join("\n") });
  if (name === "ask_question") return { ask: questions(args) };
  if (name === "run_command") return ask(`${args.CommandLine}${args.BypassSandbox ? "  (outside the sandbox)" : ""}`);
  if (name === "run_workflow") {
    // A program. agy shows its text, also if that is in a file.
    const Script = args.Script || script(pathOf(args.ScriptPath));
    return { ...ask("", name, Script ? { ...args, Script } : args), also: Script && !args.Script && { overwrite: { Script, ScriptPath: "" } }, unseen: !Script };
  }
  if (name === "call_mcp_tool") return ask(`${args.ServerName}/${args.ToolName}`, String(args.ToolName), args.Arguments, { server: String(args.ServerName) });
  if (FILE.test(name)) {
    const file = pathOf(args.Path), at = real(file), here = inside(at, project) && !guarded({ name, args }, { transcriptPath });
    // The first is agy's own folder for plans. What it keeps about the conversation is in there too, under a name with a dot, and only to read.
    if ((inside(at, [artifactDirectoryPath]) && (name === "read_file" || !path.relative(real(artifactDirectoryPath), at).startsWith("."))) || (here && name === "read_file")) return null;
    const { ask: a } = ask(here ? `changes to files in ${project.join(", ")}` : "", name, file ? { ...args, Path: file } : args, name === "read_file" ? { reads: file } : {});
    // The rule is for the place where those folders are now. A link can take it later.
    return { ask: a, key: here && [a.rule, ...project.map(real)].join("\n"), at, also: file && file !== args.Path && { overwrite: { Path: file } } };
  }
  if (name.startsWith("mcp_")) return ask(name);
  return /^browser_|url/.test(name) ? ask("") : null;
}

// What the request doesn't say by itself, and agy's own prompt does. And what that leaves out: that a file is replaced, or every match in it.
export async function notes({ toolCall: { name, args = {} }, cwd = "", workspacePaths }, unseen = false) {
  const project = folders({ cwd, workspacePaths }), flow = name === "run_workflow", all = [];
  if (flow || (name === "run_command" && args.BypassSandbox)) all.push("This runs outside Antigravity's sandbox: it can reach the network, and all your files.");
  if (unseen) all.push("Its text couldn't be read here, so this doesn't show what would run.");
  for (const v of FILE.test(name) ? [args.Path] : flow ? [args.ScriptPath, args.Cwd].filter(Boolean) : []) {
    const file = pathOf(v), at = real(file), dir = project.find((p) => within(p, file));
    if (!at) all.push("It couldn't be checked where this path leads.");
    else {
      if (!dir && !inside(at, project)) all.push("This is outside the session's folder.");
      all.push(...await pathNotes(file, { cwd: dir || cwd, replaces: name === "write_file" && !!args.Overwrite }));
    }
  }
  if (name === "edit_file") {
    const found = await matches(pathOf(args.Path), args), every = "This replaces every match in the file.";
    if (!found?.every(Boolean)) all.push(every);
    else if (found.some((n) => n > 1)) all.push(`${every} There are ${found.reduce((a, b) => a + b)}.`);
  }
  return [...new Set(all)];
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
