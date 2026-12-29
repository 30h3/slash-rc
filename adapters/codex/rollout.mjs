// A session in the ChatGPT app, as it shows from outside: the file that its Codex writes while it works, one JSON object a line, and what its hooks
// are told. Nobody else can join that Codex, but this says the same in the words of Codex's server, so that translate.mjs and session.mjs do for the
// app what they do for the terminal. Nothing here talks to anybody. The file isn't documented; this was tried with the Codex 0.180.0-alpha.5.1 that
// is in the app 26.1218.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { permissions } from "./translate.mjs";

const MOST_HEAD = 4e6, MOST_END = 8e6; // bytes that are read of a file's first line, and at its end

const plain = (at) => { try { return String(at).startsWith("file://") ? fileURLToPath(at) : at; } catch { return at; } };
const lines = (text) => text.split("\n").flatMap((l) => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } }); // one can be cut, or only half written

function part(file, most, end) {
  const fd = fs.openSync(file, "r");
  try {
    const { size } = fs.fstatSync(fd), some = Buffer.alloc(Math.min(size, most));
    return some.toString("utf8", 0, fs.readSync(fd, some, 0, some.length, end ? size - some.length : 0));
  } finally {
    fs.closeSync(fd);
  }
}

// What a file says of itself in its first line, such as which session it is of.
export function head(file) {
  const [first] = part(file, MOST_HEAD).split("\n", 1);
  return JSON.parse(first).payload;
}

// ---- who typed it

// What the app says began a turn when somebody sent a line from its input field: at once, or after it had waited there. It has other words for
// everything else that begins one, such as a tool of its own for the model, a schedule, or a program that uses Codex's queue.
const TYPED = new Set(["composer", "composer_queue", "composer_queue_run_now"]);
const ENDS = new Set(["task_complete", "turn_aborted"]), SAID = new Set(["user_message", "agent_message", "agent_reasoning"]);

// Whether a turn has anything in it but what Codex tells its model beforehand.
const something = ({ type, payload: p }) => (type === "event_msg" ? ENDS.has(p.type) || SAID.has(p.type) || (p.type === "item_completed" && p.item?.type !== "ContextCompaction")
  : type === "response_item" && (p.type !== "message" || p.role === "assistant"));

// How the turn stands in which Codex asks a hook about a line: `typed` if a person's typing began it with this very line, `busy` if it was running
// already. null if the file doesn't say, or not yet, or if it is another session's. Codex writes down what began a turn before it asks. A subagent's
// turn has the word from the turn that it works for, so it has to be nobody's.
export function turnOf(file, turn, sid) {
  let busy = false;
  if (head(file).id !== sid) return null;
  for (const o of lines(part(file, MOST_END, true)).reverse()) {
    const { type, turn_id: id, turn_attribution: by } = o.payload || {};
    if (type === "task_started") return id !== turn ? null : { busy, typed: !busy && !!by && TYPED.has(by.turn_trigger) && !by.parent_turn_id && !by.initiating_agent_path && by.root_turn_id === turn };
    busy ||= something(o);
  }
  return null;
}

// The turn that runs at the end of a file, or null.
export function running(file) {
  for (const { payload: p } of lines(part(file, MOST_END, true)).reverse()) if (ENDS.has(p?.type) || p?.type === "task_started") return p.type === "task_started" ? p.turn_id : null;
  return null;
}

// ---- what is in it

const PARTS = { local_image: (c) => ({ type: "localImage", path: plain(c.path) }), image: (c) => ({ type: "image", url: c.image_url }) };
const parts = (all) => (all || []).map((c) => PARTS[c.type]?.(c) || c);

const ITEMS = {
  UserMessage: (i) => ({ type: "userMessage", clientId: i.client_id, content: parts(i.content) }),
  AgentMessage: (i) => ({ type: "agentMessage", text: i.content.map((c) => c.text ?? "").join("") }),
  Plan: (i) => ({ type: "plan", text: i.text }),
  Reasoning: (i) => ({ type: "reasoning", summary: i.summary_text, content: i.raw_content }),
  CommandExecution: (i) => ({ type: "commandExecution", command: i.command, cwd: plain(i.cwd), aggregatedOutput: i.aggregated_output, exitCode: i.exit_code, source: i.source }),
  FileChange: (i) => ({ type: "fileChange", changes: Object.entries(i.changes).map(([path, c]) => ({ path, kind: { type: c.type, move_path: c.move_path }, diff: c.content ?? c.unified_diff ?? "" })) }),
  McpToolCall: (i) => ({ type: "mcpToolCall", server: i.server, tool: i.tool, arguments: i.arguments, result: i.result, error: i.error }),
  DynamicToolCall: (i) => ({ type: "dynamicToolCall", tool: i.tool, arguments: i.arguments, contentItems: i.content_items }),
  CollabAgentToolCall: (i) => ({ type: "collabAgentToolCall", tool: i.tool, prompt: i.prompt }),
  SubAgentActivity: (i) => ({ type: "subAgentActivity", kind: i.kind, agentThreadId: i.agent_thread_id, agentPath: i.agent_path }),
  WebSearch: (i) => ({ type: "webSearch", query: i.query, action: i.action }),
  ImageView: (i) => ({ type: "imageView", path: plain(i.path) }),
  ImageGeneration: (i) => ({ type: "imageGeneration", revisedPrompt: i.revised_prompt, result: i.result, savedPath: i.saved_path, failure: i.failure }),
  FunctionCallOutput: (i) => ({ type: "functionCallOutput", kind: i.kind, output: i.output }),
  HookPrompt: (i) => ({ type: "hookPrompt", fragments: i.fragments }),
  EnteredReviewMode: (i) => ({ type: "enteredReviewMode", review: i.user_facing_hint }),
  ContextCompaction: () => ({ type: "contextCompaction" }),
};
const status = (s) => (s === "in_progress" ? "inProgress" : s);

// What stands before the output of a command in what the model gets of it.
const HEADER = /^(?:Chunk ID: .*\n)?Wall time: .*\n(?:Process exited with code (-?\d+)\n)?(?:Process running with session ID .*\n)?(?:Original token count: .*\n)?Output:\n?/;

export class Rollout {
  // tell(method, params): what Codex's server would say to a client. `old`: the file is of the older kind, which sessions from before have. There a
  // message is an event of its own, and a call is there only as the model made it.
  constructor(sid, tell, { old = false } = {}) {
    Object.assign(this, { sid, tell, old, turn: null, root: null, reviewer: "user", calls: new Map() }); // root: the main session's turn that it works for. calls: those that haven't come back, by id
  }

  entry(line, at) {
    const { type, timestamp, payload: p } = JSON.parse(line), { sid: threadId } = this, ms = Date.parse(timestamp);
    const item = (i) => this.tell("item/completed", { threadId, turnId: p.turn_id || this.turn, item: { startedAtMs: ms, completedAtMs: ms, ...i } });
    if (type === "session_meta") this.old = p.history_mode !== "paginated";
    if (type === "turn_context") this.reviewer = p.approvals_reviewer || "user"; // who says yes or no: the person, or a model that Codex asks
    if (type === "response_item") return this.call(p, item, ms);
    if (type !== "event_msg") return;
    switch (p.type) {
      case "task_started":
        Object.assign(this, { turn: p.turn_id, root: p.root_turn_id });
        return this.tell("turn/started", { threadId, turn: { id: p.turn_id, rootTurnId: p.root_turn_id } });
      case "task_complete":
      case "turn_aborted":
        return this.tell("turn/completed", { threadId, turn: { id: p.turn_id || this.turn, status: p.type === "turn_aborted" ? "interrupted" : p.error ? "failed" : "completed", error: p.error, completedAt: p.completed_at, durationMs: p.duration_ms } });
      case "item_completed": {
        const { id, type: kind, status: how } = p.item, more = ITEMS[kind]?.(p.item);
        return more && item({ ...more, id, status: status(how), startedAtMs: p.started_at_ms ?? ms, completedAtMs: p.completed_at_ms ?? ms });
      }
    }
    if (!this.old) return;
    if (p.type === "user_message") return item({ id: `at-${at}`, type: "userMessage", clientId: p.client_id, content: [...parts((p.local_images || []).map((path) => ({ type: "local_image", path }))), ...parts((p.images || []).map((image_url) => ({ type: "image", image_url }))), { type: "text", text: p.message, text_elements: p.text_elements }] });
    if (p.type === "agent_message") return item({ id: `at-${at}`, type: "agentMessage", text: p.message.trim() });
    if (p.type === "agent_reasoning") return item({ id: `at-${at}`, type: "reasoning", summary: [p.text] });
  }

  // The model's calls and what came back. Each file has them, but only an older one has nothing else.
  call(p, item, ms) {
    const { call_id: id } = p, there = this.calls.get(id);
    if (p.type === "function_call" || p.type === "custom_tool_call") {
      this.calls.set(id, { name: p.name, text: p.arguments ?? p.input ?? "", ms });
      if (p.name === "update_plan" && p.arguments) this.tell("turn/plan/updated", { threadId: this.sid, turnId: this.turn, plan: JSON.parse(p.arguments).plan });
    } else if (p.type === "web_search_call" && this.old) {
      item({ id: p.id || `web-${ms}`, type: "webSearch", query: p.action?.query, action: p.action });
    } else if (there && /_output$/.test(p.type)) {
      this.calls.delete(id);
      this.tell("call/over", { threadId: this.sid, id, name: there.name });
      const what = this.old && made(there);
      if (!what) return;
      const text = typeof p.output === "string" ? p.output : (p.output || []).map((c) => c.text ?? "").filter(Boolean).join("\n"), code = Number(HEADER.exec(text)?.[1] ?? 0);
      item({ ...what, id, type: "dynamicToolCall", status: code ? "failed" : "completed", startedAtMs: there.ms, contentItems: [{ type: "inputText", text: `${text.replace(HEADER, "")}${code ? `\n(exit code ${code})` : ""}`.trim() }] });
    }
  }

  // Whether a call that waits for a yes wants more than its sandbox allows and than the hook is told: the hook hears of a command, and whether it runs
  // outside the sandbox, but not of single permissions beyond it.
  get wantsMore() {
    return [...this.calls.values()].some((c) => c.text.includes("additional_permissions"));
  }
}

// A call in an older file as a step, or null for one that shows in another way: a question and a plan do, and what a script did was told by the hooks.
function made({ name, text }) {
  if (["request_user_input", "update_plan", "exec", "wait"].includes(name) || /_async$/.test(name)) return null;
  if (name === "apply_patch") return { tool: name, arguments: { patch: bare(text) } };
  let input;
  try { input = JSON.parse(text || "{}"); } catch { input = { input: text }; }
  if (name === "write_stdin" && !input.chars) return null; // it only waits
  return { tool: name, arguments: input.cmd ? { command: input.cmd, ...(input.workdir ? { workdir: input.workdir } : {}) } : input };
}

// ---- what a hook is told

const bare = (patch) => /^\*\*\* Begin Patch\n([\s\S]*?)\n?\*\*\* End Patch\s*$/.exec(patch)?.[1] ?? patch;

// A call that is about to run, as the item that the file has once it is over. null for one that gets none: nobody would hear how it ended.
export function begins({ tool_name: tool, tool_input: input, tool_use_id: id, cwd }) {
  const item = (more) => ({ ...more, id, status: "inProgress", startedAtMs: Date.now() });
  if (tool === "Bash") return item({ type: "commandExecution", command: input.command, cwd });
  if (tool === "apply_patch") return item({ type: "dynamicToolCall", tool, arguments: { patch: bare(input.command) } });
  if (tool.startsWith("mcp__")) return item({ type: "dynamicToolCall", tool, arguments: input });
  if (/wait_agent$/.test(tool)) return item({ type: "collabAgentToolCall", tool: "wait" });
  return null;
}

// What Codex wants a person's yes for, as a prompt for a phone: { ask, tool, input, cwd, rule? }, as in docs/harness.md, or { app: why } for what only
// the app can ask. `key` is how "allow for this session" is remembered, which `rule` says: Codex keeps nothing of a hook's yes, so session's memory it is.
// `wantsMore`: see Rollout.
export function request({ tool_name: tool, tool_input: { description, ...input }, cwd }, wantsMore = false) {
  const about = description ? { description } : {};
  const ask = (name, what, rule) => ({ ask: { ask: "permission", tool: name, input: { ...what, ...about }, cwd, ...(rule ? { rule } : {}) }, ...(rule ? { key: JSON.stringify([tool, cwd, rule]) } : {}) });
  if (tool === "Bash") {
    const { command, sandbox_permissions: beyond, ...more } = input, out = beyond === "require_escalated";
    if (wantsMore && !out) return { app: `permissions beyond the sandbox for a command, which slash-rc can't show: ${command}` };
    // A command that runs already and wants to connect somewhere looks the same, but for the words that Codex puts there. It gets no rule.
    const rule = /^network-access /.test(description || "") ? "" : `${command}${out ? "  (outside the sandbox)" : ""}`;
    return ask("exec_command", { command, ...(beyond ? { "extra permissions": out ? "outside the sandbox" : beyond } : {}), ...more }, rule);
  }
  if (tool === "apply_patch") return ask(tool, { patch: bare(input.command) });
  if (tool === "write_stdin") {
    const { chars, session_id: terminal, additional_permissions: more, sandbox_permissions: beyond } = input, extra = more ? permissions(more) : "";
    if (more && !extra) return { app: "permissions for a running program that slash-rc can't show" };
    return ask(tool, { input: chars, terminal: String(terminal ?? ""), ...(extra || beyond === "require_escalated" ? { "extra permissions": extra || "outside the sandbox" } : {}) });
  }
  if (tool === "request_permissions") {
    const what = permissions(input.permissions);
    return what ? ask(tool, { "for the rest of this turn": what, ...(input.reason ? { description: input.reason } : {}) }) : { app: "permissions that slash-rc can't show" };
  }
  const { 1: server, 2: name } = /^mcp__(.+?)__(.+)$/.exec(tool) || [];
  const whole = description === undefined ? input : { description, ...input }; // there it is one of the tool's own
  if (server) return { ask: { ask: "permission", server, tool: name, input: whole, cwd, rule: `any call of ${name} while this session is shared` }, key: JSON.stringify([tool]) };
  return { ask: { ask: "permission", tool, input: whole, cwd } };
}

// The questions of a call, as a phone gets them, and what it answered, in words for the model: Codex takes no answer from a hook, only a reason why the
// question isn't asked.
export const questions = ({ tool_input: { questions: all } }) => ({
  ask: "question", tool: "request_user_input",
  input: { questions: all.map((q) => ({ question: q.question, header: q.header, ...(q.options?.length ? { options: q.options, other: true } : {}), multiSelect: false, ...(q.is_secret || q.isSecret ? { secret: true } : {}) })) },
});
export const answered = (all, answers) => ["The user has answered this already, on their phone. Go on with these answers, and don't ask again:", ...all.map((q) => `${q.question}\n${answers[q.question] ?? "(no answer)"}`)].join("\n\n");
