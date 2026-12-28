// OpenClaw's gateway, as far as the adapter can tell, with one session and its subagents. Everybody hears of everything here, also of
// what the real one keeps from a client that asked for one session.
import crypto from "node:crypto";
import http from "node:http";
import { WebSocket } from "../../../lib/vendor/ws.mjs";
import { answered, file, typed } from "./recorded.mjs";

export const TOKEN = "an-invented-token", KEY = "agent:main:main";
const within = (seconds) => ({ createdAtMs: Date.now(), expiresAtMs: Date.now() + seconds * 1000 });

export class Gateway {
  // alias: what approvals call the session. Only the "global" one has two names. level: what somebody set with /reasoning.
  constructor({ key = KEY, alias = key, sid = crypto.randomUUID(), policy = {}, uploads = true, level } = {}) {
    Object.assign(this, {
      key, alias, sid, port: 0, clients: new Set(), log: [],
      messages: [], history: 1, // which history: when it is another one, old cursors are worth nothing
      row: { key, sessionId: sid, isMain: true, status: "done", hasActiveRun: false, activeRunIds: [], lifecycleRevision: "1", effectiveQueueMode: "steer", ...(level ? { reasoningLevel: level } : {}) },
      writing: null, thinking: "", waiting: [], approvals: new Map(), questions: new Map(), commands: ["status", "slash-rc"],
      rows: {}, // other sessions, and subagents
      open: ["openclaw-tui"], // what somebody has open at the computer
      policy: { tickIntervalMs: 30000, maxPayload: 26214400, attachments: { maxBytes: 19464192, maxImageBytes: 6291456 }, ...policy }, uploads, // uploads: whether its settings allow files
      refuse: {}, silent: new Set(), before: {}, // by method: the reason, no answer at all, and what happens before one
    });
  }

  async up(port = 0) {
    this.server = http.createServer().on("upgrade", (req, socket, head) => {
      const key = crypto.createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
      const ws = new WebSocket(null, undefined, {}); // the library's own way to be the server's side
      ws.setSocket(socket, head, { maxPayload: 0 });
      this.clients.add(ws);
      ws.on("close", () => this.clients.delete(ws));
      ws.on("message", (data) => this.take(ws, JSON.parse(data)));
      ws.send(JSON.stringify({ type: "event", event: "connect.challenge", payload: { nonce: "1" } }));
    });
    await new Promise((r) => { this.server.listen(port, "127.0.0.1", r); });
    this.port = this.server.address().port;
    return this;
  }

  async down() {
    for (const ws of this.clients) ws.terminate();
    this.server.closeAllConnections();
    await new Promise((r) => { this.server.close(r); });
  }

  get at() {
    return { client: "openclaw-tui", host: "127.0.0.1", port: this.port, auth: { token: TOKEN }, key: this.key, sid: this.sid, agent: "main", folder: "/work/atlas" };
  }

  // What it was asked, by method: the parameters.
  asked(...methods) {
    return this.log.filter(([m]) => methods.includes(m)).map(([m, p]) => (methods.length > 1 ? [m, p] : p));
  }

  take(ws, { id, method, params: p = {} }) {
    this.log.push([method, p]);
    if (method === "connect") ws.caps = p.caps;
    if (this.silent.has(method)) return;
    this.before[method]?.(p);
    let answer;
    try {
      if (this.refuse[method]) throw new Error(this.refuse[method]);
      answer = { ok: true, payload: this.reply(method, p) };
    } catch (e) {
      answer = { ok: false, error: { code: "INVALID_REQUEST", message: e.message, details: e.details } };
    }
    ws.send(JSON.stringify({ type: "res", id, ...answer }));
  }

  reply(method, p) {
    switch (method) {
      case "connect":
        if (p.auth?.token !== TOKEN) throw new Error("unauthorized: gateway token mismatch");
        return { type: "hello-ok", protocol: 4, server: { version: "2026.12.21" }, snapshot: { presence: this.presence }, policy: this.policy };
      case "sessions.messages.subscribe":
        return { subscribed: true, key: this.key, approvalReplay: { sessionKey: this.alias, approvals: this.pending().filter((a) => a.sessionKey === this.alias).map((a) => a.approval), truncated: false } };
      case "chat.history": return this.read(p);
      case "chat.send": return this.send(p);
      case "chat.abort": return this.abort(p);
      case "chat.inject": if (p.sessionKey === this.key) this.add(answered(p.label ? `[${p.label}]\n\n${p.message}` : p.message)); return { ok: true };
      case "exec.approval.list": case "plugin.approval.list": return this.pending(method.split(".")[0]).map(({ approval, request }) => ({ id: approval.id, request }));
      case "approval.get": return { approval: this.approvals.get(p.id).approval, ...(p.includeReviewEvidence ? { reviewEvidence: this.approvals.get(p.id).whole } : {}) };
      case "approval.resolve": {
        const { approval } = this.approvals.get(p.id), applied = approval.status === "pending";
        if (applied) this.close(p.id, p.decision === "deny" ? "denied" : "allowed", "user");
        return { applied, approval };
      }
      case "question.list": return { questions: [...this.questions.values()] };
      case "question.resolve": this.over(p.id, { status: "answered", answers: p.answers }); return { status: "answered" };
      case "sessions.describe": return { session: this.rows[p.key] ? { key: p.key, ...this.rows[p.key] } : null };
      case "commands.list": return { commands: this.commands.map((name) => ({ name, textAliases: [`/${name}`] })) };
      default: throw new Error(`unknown method: ${method}`);
    }
  }

  read({ cursor }) {
    const [history, from] = (cursor || "").split("/"), about = { deltaCursor: `${this.history}/${this.messages.length}`, sessionInfo: { ...this.row, activeLeafEntryId: this.messages.at(-1)?.__openclaw.id ?? null }, pendingInputs: { items: this.waiting }, ...(this.writing ? { inFlightRun: this.writing } : {}) };
    if (!cursor) return { sessionKey: this.key, messages: this.messages, ...about };
    return Number(history) === this.history ? { kind: "delta", messages: this.messages.slice(from).map((message) => ({ message })), ...about } : { kind: "reset" };
  }

  // ---- what happens in the session

  event(event, payload, to = this.clients) {
    for (const ws of to) ws.send(JSON.stringify({ type: "event", event, payload }));
  }

  // Those who say that somebody is there to answer.
  get askers() {
    return [...this.clients].filter((ws) => ws.caps?.includes("approvals"));
  }

  chat(runId, state, more = {}) {
    this.event("chat", { runId, sessionKey: this.key, agentId: "main", state, ...more });
  }

  add(...messages) {
    this.messages.push(...messages);
    this.event("session.message", { sessionKey: this.key, agentId: "main" });
  }

  begin(run, ...messages) {
    Object.assign(this.row, { hasActiveRun: true, activeRunIds: [run], status: "running" });
    this.add(...messages);
    if (!messages.some((m) => m.__openclaw.contextFreeCommand)) this.chat(run, "status", { phase: "starting_model" }); // the model hears nothing of a command
  }

  end(run, state = "final", ...messages) {
    Object.assign(this.row, { hasActiveRun: false, activeRunIds: [], status: { final: "done", aborted: "killed", error: "failed" }[state] });
    this.writing = null;
    this.add(...messages);
    this.chat(run, state);
  }

  // A reply that is being written: `all` of it, of which `more` is new. When it begins, it comes as a message, too.
  write(runId, all, more = all) {
    this.chat(runId, "delta", { ...(this.writing?.text ? {} : { message: { role: "assistant", content: [{ type: "text", text: all }] } }), deltaText: more });
    this.writing = { runId, text: all };
  }

  // What it thinks before that, as it comes: `all` of it so far. Everybody gets that, whatever /reasoning says, and nobody hears when a
  // thought is over.
  think(runId, all, itemId = "i1") {
    this.thinking = itemId;
    this.event("agent", { runId, sessionKey: this.key, agentId: "main", stream: "thinking", data: { text: all, delta: all, itemId } });
  }

  // A reply is over, or has broken off: the history has it now, and what was sent of it is taken back.
  store(runId, message) {
    if (this.thinking) this.event("agent", { runId, sessionKey: this.key, agentId: "main", stream: "thinking", data: { phase: "persisted", itemId: this.thinking, messageId: message.__openclaw.id, messageRunId: runId } });
    Object.assign(this, { writing: null, thinking: "" });
    this.chat(runId, "delta", { message: { role: "assistant", content: [{ type: "text", text: "" }] }, deltaText: "", replace: true });
    this.add(message);
  }

  // The dashboard rewinds it, or switches to another version, which only works while nothing runs: from now on these are its messages.
  // Whoever follows only this session hears nothing of that.
  rewind(messages) {
    Object.assign(this, { messages, history: this.history + 1 });
    this.row.lifecycleRevision = crypto.randomUUID();
  }

  // Under the same name it does nothing a second time. What comes while it works joins the run that is on. A client can say which
  // message has to be part of the conversation still, but not with "steer".
  send({ message, attachments = [], idempotencyKey: run, queueMode, expectedLeafEntryId: last }) {
    if (attachments.length && !this.uploads) throw Object.assign(new Error("File and image uploads are disabled by gateway.uploads.enabled"), { details: { code: "UPLOADS_DISABLED" } });
    if (queueMode !== "steer" && last && !this.messages.some((m) => m.__openclaw.id === last)) throw Object.assign(new Error("active branch changed; review and retry"), { details: { reason: "active-leaf-changed" } });
    if (this.messages.some((m) => m.idempotencyKey === `${run}:user`)) return { runId: run };
    const [on] = this.row.activeRunIds, said = typed(message, run, on, attachments.map((a) => file(a.fileName, a.mimeType)));
    if (on) this.add(said); else this.begin(run, said);
    return { runId: run };
  }

  // Ends one run and what it asks, or that of a subagent.
  abort({ sessionKey, runId }) {
    const mine = sessionKey === this.key, run = runId || this.row.activeRunIds[0];
    for (const { approval, request } of this.pending()) if (request.runId === run) this.close(approval.id, "cancelled", "run-aborted");
    for (const q of [...this.questions.values()]) if (q.runId === run) this.over(q.id, { status: "cancelled", resolvedBy: "run-abort" });
    if (mine) this.end(run, "aborted");
    return { ok: true, aborted: true, runIds: [run] };
  }

  get presence() {
    return [{ host: "computer", mode: "gateway", reason: "self" }, ...this.open.map((clientId) => ({ clientId, mode: "ui", reason: "connect" }))];
  }

  // ---- what it asks

  pending(kind) {
    return [...this.approvals.values()].filter(({ approval: a }) => a.status === "pending" && (!kind || a.presentation.kind === kind));
  }

  // sessionKey: whom it concerns. That is this session for one of its subagents' too. waits: for so many seconds.
  ask([presentation, request], { id = crypto.randomUUID(), whole, sessionKey = this.alias, waits = 1800 } = {}) {
    const { kind } = presentation, times = within(waits);
    this.approvals.set(id, { approval: { id, status: "pending", presentation, ...times }, request, whole, sessionKey });
    this.event("session.approval", { sessionKey, sourceSessionKey: request.sessionKey, phase: "pending", approval: this.approvals.get(id).approval });
    this.event(`${kind}.approval.requested`, { approvalKind: kind, id, request, ...times }, this.askers);
    return id;
  }

  close(id, status, reason) {
    const { approval, request, sessionKey } = this.approvals.get(id);
    Object.assign(approval, { status, reason });
    this.event("session.approval", { sessionKey, sourceSessionKey: request.sessionKey, phase: "terminal", approval });
  }

  question(questions, { id = `ask_${crypto.randomUUID()}`, run = "r1", sessionKey = this.key, ...more } = {}) {
    const q = { id, questions, sessionKey, runId: run, status: "pending", ...within(900), ...more };
    this.questions.set(id, q);
    this.event("question.requested", q);
    return id;
  }

  over(id, how) {
    this.questions.delete(id);
    this.event("question.resolved", { id, ...how });
  }
}
