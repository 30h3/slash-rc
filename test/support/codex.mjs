// Codex CLI, for tests that have to run without it: what its server really sent to a second client, cut down and cleaned by hand, and a
// stand-in for that server, which says it again. Recorded with Codex CLI 0.180.0 and a scripted model.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocket } from "../../lib/vendor/ws.mjs";
import { jpegHead, png } from "./pictures.mjs";

export const SID = "01a2b45b-4355-7c50-932a-e6c74acd587a";
export const HELPER = "01a2b45c-347b-7792-a0cb-caf601ffb5ba"; // the session of a subagent
export const CWD = "/work/atlas";

// ---- what there is in a conversation

const at = (startedAtMs, ms = 0) => ({ startedAtMs, completedAtMs: startedAtMs + ms });
const message = { moderation: null, phase: null, memoryCitation: null, delivery: null, questions: null, fileEnvironment: null };
const command = { type: "commandExecution", pluginId: null, scriptPath: null, cwd: CWD, processId: null, source: "agent", exitCode: null, durationMs: null, aggregatedOutput: null };
const mcp = { type: "mcpToolCall", server: "notes", environmentId: null, appContext: null, mcpAppUi: null, pluginId: null, readOnlyHint: false, error: null };
const text = (words) => [{ type: "text", text: words, text_elements: [] }];
export const [SHOT, PHOTO] = [png(32, 20), jpegHead(40, 30)]; // small ones, in the place of those that were recorded
const image = (bytes, mimeType) => ({ type: "image", data: bytes.toString("base64"), mimeType });

export const ITEMS = {
  typed: { type: "userMessage", id: "01a2b45b-4686-71b2-9331-f968006ccc50", clientId: "914c011a-b553-4c69-9cba-7cbff8f01ae5", content: text("Run the tests"), ...at(1798322210439) },
  phone: { type: "userMessage", id: "01a2b45b-4b1d-7dd2-9e37-391b5241f871", clientId: "slash-rc:p5xgg95os4800000", content: text("Also the linter"), ...at(1798322211613) },
  shown: { type: "userMessage", id: "01a2bb14-863a-7741-aa03-97b171983fce", clientId: "slash-rc:q7yhh06pt5900000", content: [...text("Like this"), { type: "localImage", path: "/home/ada/.slash-rc/pictures/atlas/k3J9xQ2mV7rT1bN5wY8z.png" }], ...at(1798434940203) },
  thought: { type: "reasoning", id: "rs_my4ym26k4f1u1d", summary: ["**Looking at the tests**\n\nI run them first."], content: [], ...at(1798322210441, 2) },
  twofold: { type: "reasoning", id: "rs_my6qr3xw48ritu", summary: ["**First part**\n\nOne thing.", "**Second part**\n\nAnother."], content: ["All of it, as it was thought."], ...at(1798322212441, 83) },
  sealed: { type: "reasoning", id: "rs_my6qr4pj4llro6", summary: [], content: [], ...at(1798322212543, 1) }, // encrypted, and there is no summary
  blank: { type: "reasoning", id: "rs_my6qr713tgcx29", summary: [""], content: [], ...at(1798322212545, 13) },
  raw: { type: "reasoning", id: "rs_my6qr5ha855e9k", summary: [], content: ["I talk to myself."], ...at(1798322212560, 85) }, // which Codex's own terminal doesn't show, unless it is told to
  reply: { type: "agentMessage", id: "msg_my4ym26k4f1u1d", text: "**All pass.**", ...message, ...at(1798322210444, 26) },
  ran: { ...command, id: "exec-8b50c595-1979-455f-b127-024c792a48c3", command: "/bin/zsh -lc 'npm test'", processId: "73969", source: "unifiedExecStartup", status: "completed", commandActions: [{ type: "unknown", command: "npm test" }], aggregatedOutput: "ok 1\nok 2\n", exitCode: 0, durationMs: 1010, ...at(1798322212519, 1450) },
  failed: { ...command, id: "exec-7fc012b1-7ddf-4c89-a741-5ae274208356", command: "/bin/zsh -lc 'echo no >&2; exit 3'", processId: "19008", source: "unifiedExecStartup", status: "failed", commandActions: [{ type: "unknown", command: "echo no >&2; exit 3" }], aggregatedOutput: "no\n", exitCode: 3, durationMs: 0, ...at(1798322215018) },
  refused: { ...command, id: "exec-f256a1ec-684b-445d-8321-6f725a5b5bdc", command: "/bin/zsh -lc 'rm -rf build'", status: "declined", commandActions: [{ type: "unknown", command: "rm -rf build" }], ...at(1798322217267, 25) },
  added: { type: "fileChange", id: "call_my4ym8abyqd6n4", changes: [{ path: `${CWD}/note.txt`, kind: { type: "add" }, diff: "first line\n" }], status: "completed", ...at(1798322218356, 72) },
  changed: { type: "fileChange", id: "call_my4ym94reb89hm", changes: [{ path: `${CWD}/note.txt`, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-first line\n+second line\n" }], status: "completed", ...at(1798322219452, 38) },
  noted: { ...mcp, id: "exec-bed9beef-9706-480d-bfcb-b066874c27b7", tool: "add_note", status: "completed", arguments: { text: "buy milk", tag: "home" }, result: { content: [{ type: "text", text: "noted: buy milk" }], structuredContent: null, _meta: null }, durationMs: 0, ...at(1798322263940, 25) },
  plan: { type: "plan", id: "01a2b45b-856d-7e91-8b5a-7c47a5f7fc2a", text: "# Plan\n\n- step one\n- step two\n", ...at(1798322226559, 63) },
  helper: { type: "subAgentActivity", model: "fake-code", reasoningEffort: "low", id: "call_my4ynd6hu7imf1", kind: "started", agentThreadId: HELPER, agentPath: "/root/writer", ...at(1798322271357, 1) },
  waited: { type: "collabAgentToolCall", id: "call_my4ynd6sz3dzhy", tool: "wait", status: "completed", senderThreadId: SID, receiverThreadIds: [], prompt: null, model: null, reasoningEffort: null, agentsStates: {}, ...at(1798322271366, 180) },
  summary: { type: "contextCompaction", id: "01a2b45c-8db6-7a72-9483-1243906a8e36", ...at(1798322294198, 267) },
  // Pictures: one that the model looked at, two from an MCP server's tool, a report from another, and one that was pasted in the terminal.
  looked: { type: "imageView", id: "call_my7hpibz5e0bwp", path: `${CWD}/shot.png`, ...at(1798475216402) },
  snapped: { ...mcp, server: "camera", id: "call_my7hpjocbo482r", tool: "two_snaps", readOnlyHint: true, status: "completed", arguments: {}, result: { content: [image(SHOT, "image/png"), { type: "text", text: "before and after" }, image(PHOTO, "image/jpeg")], structuredContent: null, _meta: null }, durationMs: 0, ...at(1798475218142) },
  reported: { ...mcp, server: "camera", id: "call_my7hpkcd6ugu2x", tool: "report", readOnlyHint: true, status: "completed", arguments: {}, result: { content: [{ type: "text", text: "The report is made" }, { type: "resource", resource: { uri: "file:///report.pdf", mimeType: "application/pdf", blob: "JVBERi0xLjQK" } }, { type: "resource_link", uri: "https://example.org/report.pdf", name: "report.pdf", mimeType: "application/pdf", size: 193 }], structuredContent: null, _meta: null }, durationMs: 0, ...at(1798475219006, 1) },
  pasted: { type: "userMessage", id: "01a2bd84-3c1f-7a10-8f1e-52d1f0f6a7c4", clientId: "5f0c0a52-7a53-4d5e-9c37-0a4f6f0a1b2c", content: [{ type: "localImage", detail: null, path: `${CWD}/codex-clipboard-a1B2c3.png` }, { type: "text", text: "[Image #1]  Why is it blue?", text_elements: [{ byteRange: { start: 0, end: 10 }, placeholder: "[Image #1]" }] }], ...at(1798475900000) },
  // Not recorded: Codex's model makes pictures only with a ChatGPT account. This is what Codex's own types say (codex app-server generate-ts).
  drawn: { type: "imageGeneration", id: "ig_0a1b2c3d", status: "completed", revisedPrompt: "A red and blue flag", failure: null, savedPath: `${CWD}/ig_0a1b2c3d.png`, generationId: null, result: "", ...at(1798475920000, 21000) },
};

// The same before it is finished.
export const begun = (item) => ({ ...item, completedAtMs: null, ...(item.status ? { status: "inProgress" } : {}), ...("text" in item ? { text: "" } : {}), ...("aggregatedOutput" in item ? { aggregatedOutput: null, exitCode: null } : {}), ...("result" in item ? { result: null } : {}), ...("summary" in item ? { summary: [], content: [] } : {}) });

// What Codex's server makes of a long result of an MCP server's tool: `most` characters of it as JSON, without its middle.
export function shortened(item, most) {
  const whole = JSON.stringify({ content: item.result.content }), half = Math.floor(most / 2);
  return { ...item, result: { ...item.result, content: [{ type: "text", text: `${whole.slice(0, half)}…${whole.length - 2 * half} chars truncated…${whole.slice(-half)}` }] } };
}

// How the session's own file has what the model was given as the result of a call: whole, and as the model gets it.
const TIME = { type: "input_text", text: "Wall time: 0.0198 seconds\nOutput:" };
export const kept = (item) => {
  const image = (type, data) => ({ type: "input_image", image_url: `data:${type};base64,${data}`, detail: "original" });
  const output = item.type === "imageView" ? [image("image/png", SHOT.toString("base64"))] : [TIME, ...item.result.content.map((c) => (c.type === "image" ? image(c.mimeType, c.data) : { type: "input_text", text: c.text ?? JSON.stringify(c) }))];
  return `${JSON.stringify({ timestamp: "2026-12-28T16:54:36.433Z", ordinal: 113, type: "response_item", payload: { type: "function_call_output", id: `fco_${item.id}`, call_id: item.id, output, internal_chat_message_metadata_passthrough: { turn_id: "t1" } }, metadata: { client_authored: false } })}\n`;
};

// ---- what it asks

const about = { threadId: SID, startedAtMs: 1798322215978, environmentId: "local" };
const mode = (kind, effort) => ({ mode: kind, settings: { model: "fake-code", reasoning_effort: effort, developer_instructions: "# …" } });
export const PLANNING = mode("plan", "medium"), WORKING = mode("default", "high");

export const REQUESTS = {
  command: ["item/commandExecution/requestApproval", { kind: "command", ...about, itemId: ITEMS.refused.id, reason: "A clean start", command: "/bin/zsh -lc 'rm -rf build'", cwd: CWD, commandActions: [{ type: "unknown", command: "rm -rf build" }], proposedExecpolicyAmendment: ["rm", "-rf", "build"], availableDecisions: ["accept", { acceptWithExecpolicyAmendment: { execpolicy_amendment: ["rm", "-rf", "build"] } }, "cancel"] }],
  more: ["item/commandExecution/requestApproval", { kind: "command", ...about, itemId: "exec-a655c1f5-23fa-4833-ac23-8736cd5bb6fa", reason: "To look at the page", command: "/bin/zsh -lc 'curl -s http://192.0.2.7/'", cwd: CWD, commandActions: [{ type: "unknown", command: "curl -s http://192.0.2.7/" }], additionalPermissions: { network: { enabled: true }, fileSystem: null }, proposedExecpolicyAmendment: ["curl", "-s", "http://192.0.2.7/"], availableDecisions: ["accept", "cancel"] }],
  input: ["item/commandExecution/requestApproval", { kind: "writeStdin", ...about, itemId: "exec-23d029ea-d5d7-4561-9ff6-0969e2a94767", approvalId: "exec-08bdc008-8203-4cc5-a085-62f7c14ef8de", reason: "Send input to an existing terminal.", command: "write_stdin --session-id 80501 'hello there\n'", cwd: CWD, commandActions: [{ type: "unknown", command: "write_stdin --session-id 80501 'hello there\n'" }], availableDecisions: ["accept", "cancel"] }],
  change: ["item/fileChange/requestApproval", { threadId: SID, itemId: ITEMS.changed.id, startedAtMs: 1798322219452, reason: null, grantRoot: null }],
  permissions: ["item/permissions/requestApproval", { ...about, itemId: "call_my4ynbp9ydyo3x", cwd: CWD, reason: "To write the notes", permissions: { network: { enabled: true }, fileSystem: { read: ["/work/shared"], write: ["/work/notes"], entries: [{ path: { type: "path", path: "/work/shared" }, access: "read" }, { path: { type: "path", path: "/work/notes" }, access: "write" }] } } }],
  mcp: ["mcpServer/elicitation/request", { threadId: SID, serverName: "notes", environmentId: null, mode: "form", _meta: { codex_approval_kind: "mcp_tool_call", persist: ["session", "always"], tool_name: "add_note", tool_annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }, tool_description: "Adds a note.", tool_params: { text: "buy milk", tag: "home" }, tool_params_display: [{ name: "tag", value: "home", display_name: "tag" }, { name: "text", value: "buy milk", display_name: "text" }] }, message: 'Allow the notes MCP server to run tool "add_note"?', requestedSchema: { type: "object", properties: {} } }],
  leave: ["mcpServer/elicitation/request", { threadId: SID, serverName: "notes", environmentId: null, mode: "form", _meta: null, message: "Send the notes to the printer?", requestedSchema: { type: "object", properties: {} } }],
  form: ["mcpServer/elicitation/request", { threadId: SID, serverName: "notes", environmentId: null, mode: "form", _meta: null, message: "Who is it for?", requestedSchema: { type: "object", properties: { name: { type: "string", title: "Name", description: "First name" } }, required: ["name"] } }],
  question: ["item/tool/requestUserInput", { threadId: SID, itemId: "call_my4ymdw2kzt56w", questions: [{ id: "color", header: "Color", question: "Which color do you want?", isOther: true, isSecret: false, options: [{ label: "Red (Recommended)", description: "Warm" }, { label: "Blue", description: "Cool" }] }, { id: "size", header: "Size", question: "How big?", isOther: true, isSecret: false, options: [{ label: "Small", description: "Fits a pocket" }, { label: "Large", description: "Does not" }] }], isBlocking: true, autoResolutionMs: null }],
};

// ---- the server

export class Codex {
  // home: a throwaway $CODEX_HOME
  constructor(home) {
    Object.assign(this, {
      home, sock: path.join(home, "s"), file: null, clients: new Set(), calls: [], answers: [], silent: false, turn: null, next: null, n: 0,
      loaded: [SID], name: "Fix the tests", mode: WORKING, effort: "high", history: "save-all",
      begun: new Map(), open: new Map(), // the calls that aren't over, and what it asks, its subagents too, by id
      turns: [], // as it has them, the oldest first
      others: {}, // the latest turn of other sessions, by session, for a client that looks
      running: [], // the commands that run, as items
      config: { hide_agent_reasoning: false, show_raw_agent_reasoning: null, model_reasoning_summary: null }, // what it says of a person's settings, besides
      refuse: {}, // the reason, by method or by session
      before: {}, // what happens before it answers, by method
    });
  }

  async up() {
    this.server = http.createServer().on("upgrade", (req, socket, head) => {
      const key = crypto.createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
      const ws = new WebSocket(null, undefined, {}); // the library's own way to be the server's side
      ws.setSocket(socket, head, { maxPayload: 0 });
      this.clients.add(ws);
      ws.on("close", () => this.clients.delete(ws));
      ws.on("message", (data) => this.take(ws, JSON.parse(data)));
    });
    await new Promise((r) => { this.server.listen(this.sock, r); });
    const link = path.join(this.home, "app-server-control", "app-server-control.sock"); // a link to a short path, as Codex makes it
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.rmSync(link, { force: true });
    fs.symlinkSync(this.sock, link);
    return this;
  }

  async down() {
    for (const ws of this.clients) ws.terminate();
    await new Promise((r) => { this.server.close(r); });
    fs.rmSync(this.sock, { force: true });
    for (const all of [this.begun, this.open]) all.clear();
  }

  take(ws, { id, method, params, result }) {
    if (id === undefined) return;
    if (!method) return this.answers.push({ id, result });
    this.calls.push({ method, params });
    if (this.silent) return;
    const no = this.refuse[method] || this.refuse[params.threadId];
    const said = JSON.stringify(no ? { id, error: { code: -32600, message: no } } : { id, result: this.reply(method, params) });
    this.before[method]?.();
    ws.send(said);
    if (method === "thread/resume") for (const [k, { method: asked, ...what }] of this.open) if (what.threadId === params.threadId) ws.send(JSON.stringify({ id: k, method: asked, params: what }));
  }

  reply(method, p) {
    const other = this.others[p.threadId];
    const page = (from) => ({ data: this.turns.slice(Math.max(0, from - 50), from).reverse(), nextCursor: from > 50 ? String(from - 50) : null, backwardsCursor: null });
    switch (method) {
      case "thread/loaded/list": return { data: this.loaded, nextCursor: null };
      case "thread/resume": return other ? { thread: { id: p.threadId, status: { type: other.status === "inProgress" ? "active" : "idle" } } } : { thread: { id: SID, name: this.name, cwd: CWD, path: this.file, turns: [] }, model: "fake-code", cwd: CWD, collaborationMode: this.mode, initialTurnsPage: page(this.turns.length) };
      case "thread/turns/list": return other ? { data: [other], nextCursor: null } : page(Number(p.cursor));
      case "turn/start": return { turn: { id: this.turn || this.coming(), items: [], status: "inProgress" } }; // the one that it went into
      case "thread/queue/add": return { queuedSubmission: { id: `queued-${++this.n}`, input: p.input, clientUserMessageId: p.clientUserMessageId } };
      case "thread/queue/delete": return { deleted: true };
      case "thread/backgroundTerminals/list": return { data: this.running.map(({ id, processId, command: c, cwd }) => ({ itemId: id, processId, command: c, cwd })), nextCursor: null };
      case "thread/backgroundTerminals/terminate": return { terminated: this.running.some((x) => x.processId === p.processId) };
      case "config/read": return { config: { ...this.config, model: "fake-code", model_reasoning_effort: this.effort, history: { persistence: this.history, max_bytes: null } } };
      default: return {};
    }
  }

  // Somebody sends a line in a terminal, which writes it down. (Nobody does that for a line that a program sends.) `picked`: they took
  // the name from the list that opens after a "$".
  typed(text, { sid = SID, picked = false } = {}) {
    const words = picked ? text.replace("$slash-rc", `[$slash-rc](${this.home}/skills/slash-rc/SKILL.md)`) : text;
    fs.appendFileSync(path.join(this.home, "history.jsonl"), `${JSON.stringify({ session_id: sid, ts: Math.floor(Date.now() / 1000), text: words })}\n`);
  }

  called(method) { return this.calls.filter((c) => c.method === method).map((c) => c.params); }

  // ---- what it tells everybody who listens

  tell(method, params, more = {}) { for (const ws of this.clients) ws.send(JSON.stringify({ method, params: { threadId: SID, ...params }, ...more })); }

  coming() { return (this.next ??= `01a2b45b-${String(++this.n).padStart(4, "0")}-7000-8000-000000000000`); }

  begins(...items) {
    this.turn = this.coming();
    this.next = null;
    this.tell("turn/started", { turn: { id: this.turn, rootTurnId: this.turn, items: [], itemsView: "notLoaded", status: "inProgress", error: null, startedAt: 1798322211, completedAt: null, durationMs: null } });
    for (const item of items) this.does(item);
    return this.turn;
  }

  // A subagent's turn, for a main one. Returns { threadId, turnId }: `more` for what happens in it.
  helps(turnId, threadId = HELPER, rootTurnId = this.turn) {
    this.tell("thread/status/changed", { threadId, status: { type: "active", activeFlags: [] } });
    this.tell("turn/started", { threadId, turn: { id: turnId, rootTurnId, items: [], itemsView: "notLoaded", status: "inProgress", error: null, startedAt: 1798322212, completedAt: null, durationMs: null } });
    return { threadId, turnId };
  }

  starts(item, more) { this.begun.set(item.id, item); this.tell("item/started", { item: begun(item), turnId: this.turn, startedAtMs: item.startedAtMs, ...more }); }
  finishes(item, more) { this.begun.delete(item.id); this.tell("item/completed", { item, turnId: this.turn, contentTokenCount: null, completedAtMs: item.completedAtMs, ...more }); }
  does(item) { this.starts(item); this.finishes(item); }
  writes(item, delta) { this.tell("item/agentMessage/delta", { turnId: this.turn, itemId: item.id, delta }); }
  prints(item, delta) { this.tell("item/commandExecution/outputDelta", { turnId: this.turn, itemId: item.id, delta }); }

  ends(status = "completed", error = null, { turnId = this.turn, ...more } = {}) {
    if (more.threadId) this.tell("thread/status/changed", { ...more, status: { type: "idle" } });
    this.tell("turn/completed", { turn: { id: turnId, items: [], itemsView: "notLoaded", status, error, startedAt: 1798322211, completedAt: 1798322215, durationMs: 4200 }, ...more });
    if (turnId === this.turn) this.turn = null;
  }

  // Somebody said no to `id` in a way that ends the turn, or stopped the turn. Then a command that waited is over, and refused; a change,
  // or a call of an MCP server, just stays as it was. Of the prompts that fell, one of Codex's own closes before the turn's end, others after.
  falls(id, more = {}) {
    const all = [...this.open].filter(([, x]) => x.turnId === (more.turnId ?? this.turn));
    const close = (own) => { for (const [k, x] of all) if (k !== id && /permissions|requestUserInput/.test(x.method) === own) this.settles(k, more); };
    if (id !== undefined) this.settles(id, more);
    for (const [, { method, itemId }] of all) if (/command/.test(method) && this.begun.has(itemId)) this.finishes({ ...this.begun.get(itemId), status: "declined" }, more);
    close(true);
    this.ends("interrupted", null, more);
    close(false);
  }

  // The model doesn't answer. Codex tries again, or gives up.
  fails(message, again = null) {
    this.tell("error", { turnId: this.turn, willRetry: !!again, error: { message: again || message, additionalDetails: again ? message : null, codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 503 } }, misalignment: null } });
  }

  // A hook has looked at a message, and doesn't let it through.
  blocks(reason, statusMessage = null) {
    this.tell("hook/completed", { turnId: this.turn, run: { id: "user-prompt-submit:0", eventName: "userPromptSubmit", handlerType: "command", source: "user", status: "blocked", statusMessage, durationMs: 5, entries: [{ kind: "feedback", text: reason }] } });
  }

  asks([method, params], more = {}) {
    const id = this.n++, what = { turnId: this.turn, ...params, ...more };
    this.open.set(id, { method, ...what });
    this.tell(method, what, { id });
    return id;
  }

  // Somebody has answered; Codex doesn't say who.
  settles(id, more) { this.open.delete(id); this.tell("serverRequest/resolved", { requestId: id, ...more }); }
}
