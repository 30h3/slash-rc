// The Codex that runs inside the ChatGPT app, for tests that have to do without it, as slash-rc gets to see it: the file that it writes of a session, what
// it tells its hooks, its queue, and the second Codex that slash-rc starts for a moment. Its words were recorded with the Codex 0.180.0-alpha.5.1 of the
// app 26.1218 and a scripted model, then cut down and cleaned by hand.
import "./home.mjs"; // before anything of slash-rc's
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { follow, step, typedInApp } from "../../adapters/codex/app.mjs";
import { typed } from "../../adapters/codex/translate.mjs";
import { P } from "../../lib/paths.mjs";

export const CWD = "/work/atlas";
const id = () => crypto.randomUUID();
const HOOKS = ["preToolUse", "permissionRequest"].map((eventName) => ({ eventName, command: "test ! -d ~/.slash-rc/codex-app || ~/.slash-rc/current/adapters/codex/hook.sh", enabled: true, trustStatus: "trusted" }));
export const QUICK = { look: 20, still: 700, signs: 5000, lost: 400, taken: 300, watch: 20, settle: 40 };

export class AppCodex {
  // dir: where its files are. history: the turns so far, as Codex's server tells them, the oldest first. old: whether the file is of the older kind.
  constructor(dir, { history = [], old = false, sid = id(), title = "Fix the login", hooks = HOOKS } = {}) {
    Object.assign(this, { dir, sid, old, history, title, hooks, file: path.join(dir, `rollout-2026-12-28T10-00-00-${sid}.jsonl`), turn: null, queue: [], asked: [], opened: [], used: { front: false, at: 1 }, reviewer: "user", agents: {} });
    this.process = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e3)"], { stdio: "ignore" });
    this.head();
  }

  head(file = this.file, sid = this.sid) {
    this.file = this.agents[sid] ? this.file : file;
    fs.writeFileSync(file, `${JSON.stringify({ timestamp: new Date().toISOString(), type: "session_meta", payload: { id: sid, session_id: this.sid, cwd: CWD, originator: "Codex Desktop", history_mode: this.old ? "legacy" : "paginated" } })}\n`);
  }

  // ---- its file

  write(type, payload, file = this.file) {
    fs.appendFileSync(file, `${JSON.stringify({ timestamp: new Date().toISOString(), type, payload })}\n`);
  }

  // A turn begins. by: what the app says began it; none, if it says nothing.
  begin(by = "composer", more = {}, file) {
    const turn_id = this.turn = id(), root = more.parent_turn_id ? more.root_turn_id : turn_id;
    this.write("event_msg", { type: "task_started", ...(by ? { turn_attribution: { turn_id, turn_trigger: by, parent_turn_id: null, initiating_agent_path: null, root_turn_id: root, ...more } } : {}), turn_id, root_turn_id: root, started_at: Math.floor(Date.now() / 1000) }, file);
    this.write("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>…</environment_context>" }] }, file);
    this.write("turn_context", { turn_id, cwd: CWD, approvals_reviewer: this.reviewer }, file);
    return turn_id;
  }

  item(type, more, { turn = this.turn, file } = {}) {
    const now = Date.now(), item = { type, id: id(), ...more };
    this.write("event_msg", { type: "item_completed", thread_id: this.sid, turn_id: turn, item, started_at_ms: now - 5, completed_at_ms: now }, file);
    return item.id;
  }

  said(text, client_id = id()) {
    this.write("response_item", { type: "message", role: "user", content: [{ type: "input_text", text }] });
    if (this.old) this.write("event_msg", { type: "user_message", client_id, message: text, images: [], local_images: [], text_elements: [] });
    else this.item("UserMessage", { client_id, content: [{ type: "text", text, text_elements: [] }] });
  }

  reply(text) {
    if (this.old) this.write("event_msg", { type: "agent_message", message: text, phase: null });
    else this.item("AgentMessage", { content: [{ type: "Text", text }] });
  }

  ran(command, more = {}, at) {
    return this.item("CommandExecution", { command: ["/bin/zsh", "-lc", command], cwd: `file://${CWD}`, source: "unified_exec_startup", aggregated_output: "", exit_code: 0, status: "completed", ...more }, at);
  }

  end(how = "task_complete", more = {}, { turn = this.turn, file } = {}) {
    this.write("event_msg", { type: how, turn_id: turn, root_turn_id: turn, ...(how === "turn_aborted" ? { reason: "interrupted" } : { last_agent_message: null }), completed_at: Math.floor(Date.now() / 1000), duration_ms: 12, ...more }, file);
  }

  // A subagent begins, in a file of its own.
  agent(name, sid = id()) {
    const file = path.join(this.dir, `rollout-2026-12-28T10-00-01-${sid}.jsonl`), main = this.turn;
    this.agents[sid] = file;
    this.head(file, sid);
    const turn = this.begin("composer", { parent_turn_id: main, initiating_agent_path: "/root", root_turn_id: main }, file);
    this.turn = main;
    this.item("SubAgentActivity", { kind: "started", agent_thread_id: sid, agent_path: `/root/${name}` });
    return { sid, file, turn };
  }

  // ---- its hooks

  event(name, more = {}) {
    return { session_id: this.sid, turn_id: this.turn, transcript_path: this.file, cwd: CWD, hook_event_name: name, model: "fake-code", permission_mode: "default", ...more };
  }

  // What the hook answers. pid: the Codex that has started it.
  hook(name, more, pid = this.process.pid) {
    return step(this.event(name, more), async () => pid);
  }

  // What any program on this computer can say to the process that follows the session. answer: what comes back. end(): it hangs up before that.
  tells(event) {
    let text = "", socket;
    const answer = new Promise((resolve) => {
      socket = net.connect(path.join(path.dirname(P.sock), `${this.sid.slice(-8)}.app`), () => socket.write(`${JSON.stringify(event)}\n`));
      socket.on("error", () => {}).on("data", (chunk) => { text += chunk; }).on("close", () => resolve(text.trim() ? JSON.parse(text) : null));
    });
    return { answer, end: () => socket.destroy() };
  }

  // The same as hook(), for one that Codex ends before it has answered.
  waiting(name, more) {
    return this.tells({ ...this.event(name, more), codex: this.process.pid });
  }

  // A command: the model's call, the hook before it, and, if it wants to leave its sandbox, the one that asks. Resolves with what the last one says.
  async command(command, { asks = true, agent, ...more } = {}) {
    const call = id(), at = agent ? { agent_id: agent.sid, agent_type: "default", turn_id: agent.turn, transcript_path: agent.file } : {};
    this.write("response_item", { type: "function_call", name: "exec_command", call_id: call, arguments: JSON.stringify({ cmd: command, ...more }) }, agent?.file);
    const first = await this.hook("PreToolUse", { tool_name: "Bash", tool_input: { command }, tool_use_id: call, ...at });
    if (!asks || first?.hookSpecificOutput) return { call, says: first };
    return { call, says: await this.hook("PermissionRequest", { tool_name: "Bash", tool_input: { command, description: "May I?", sandbox_permissions: "require_escalated" }, ...at }) };
  }

  // ---- the person at the app

  // Types a line that is for slash-rc. Resolves with what the hook says to Codex, which then ends the turn if the line was blocked.
  async types(line, { by = "composer", busy = false } = {}) {
    if (!busy) this.begin(by);
    const said = await typedInApp(this.event("UserPromptSubmit", { prompt: line }), typed(line), this.process.pid, { open: (page) => this.opened.push(page) });
    if (said.decision === "block") this.end();
    return said;
  }

  // How this computer sees the app that has started it, and this process below that. signed: whether the app is OpenAI's.
  see(signed = true) {
    const all = [{ pid: 7, parent: 1, program: "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT" }, { pid: this.process.pid, parent: 7, program: "codex" }, { pid: process.pid, parent: this.process.pid, program: "node" }];
    return { processes: async () => new Map(all.map((p) => [p.pid, p])), words: async () => "codex app-server", signed: async () => signed };
  }

  // The process that follows a session, but in this one.
  follow(more = {}) {
    const server = follow(this.sid, "0.0.0", { own: () => this.own(), there: async () => this.used, times: QUICK, see: this.see(), line: { start: async () => {} }, exit: () => { this.left = true; server.close(); }, ...more });
    return this;
  }

  // ---- its queue, and the second Codex

  own() {
    const does = {
      "thread/turns/list": () => ({ data: [...this.history].reverse(), nextCursor: null }),
      "thread/read": () => ({ thread: { id: this.sid, name: this.title, cwd: CWD, path: this.file } }),
      "config/read": () => ({ config: {} }),
      "hooks/list": () => ({ data: [{ cwd: CWD, hooks: this.hooks }] }),
      "thread/queue/add": (p) => { const queuedSubmission = { id: id(), ...p }; this.queue.push(queuedSubmission); return { queuedSubmission }; },
      "thread/queue/delete": ({ queuedSubmissionId }) => { const n = this.queue.length; this.queue = this.queue.filter((q) => q.id !== queuedSubmissionId); return { deleted: this.queue.length < n }; },
    };
    return { hello: async () => {}, close: () => {}, call: async (method, p) => { this.asked.push({ method, ...p }); return structuredClone(does[method](p)); } };
  }

  // It takes the next message, in a turn of its own.
  takes() {
    const { input, clientUserMessageId } = this.queue.shift();
    this.begin("queue");
    this.said(input[0].text, clientUserMessageId);
  }

  quit() {
    this.process.kill();
  }
}

// The second Codex as a program, for what only a process shows. It answers with what `answers` has for each method.
export function program(dir, answers) {
  const file = path.join(dir, "codex");
  fs.writeFileSync(file, `#!${process.execPath}
const fs = require("fs"), answers = ${JSON.stringify(answers)};
fs.appendFileSync(${JSON.stringify(`${file}.log`)}, JSON.stringify(process.argv.slice(2)) + "\\n");
require("readline").createInterface({ input: process.stdin }).on("line", (l) => {
  const { id, method } = JSON.parse(l);
  if (id !== undefined) process.stdout.write(JSON.stringify(answers[method] ? { id, result: answers[method] } : { id, error: { code: -32600, message: "no " + method } }) + "\\n");
}).on("close", () => process.exit());
`, { mode: 0o755 });
  return file;
}
