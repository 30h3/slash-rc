// Hermes as far as the adapter can tell: the socket that says where its gateway is and lets a client in, the calls that the adapter makes,
// and what the gateway tells its clients, in the order of Hermes 1.1.1. Also what slash-rc's plugin has heard in there. What a test calls
// here stands for the model, or for the person at the terminal.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { PLUGIN } from "../../../adapters/hermes/session.mjs";
import { WebSocket } from "../../../lib/vendor/ws.mjs";
import { CUT_OFF, DENIED, KILLED, PICTURED, STEER, TIMED_OUT, WHY, WITHDRAWN, YIELDED, back, calls, closed, news, reply, row, stopped, typed } from "./recorded.mjs";

const PROTOCOL = "hermes-gateway-v1", KEY = "hermes-gateway-ticket.";
const LOOKS = new Set(["client.capabilities", "runtime.describe", "session.resume", "session.transcript", "session.export", "subagent.list", "config.get", "session.control.read", "plugin.slash-rc.heard", "plugin.slash-rc.folder"]);
const made = () => crypto.randomUUID().replaceAll("-", "");
const now = () => Date.now() / 1000;
// A row as somebody hears of it who doesn't open the session: without the calls in it, and those that hold nothing else aren't there.
const shown = ({ content, tool_calls, display_kind, ...m }) => {
  if (m.role === "tool") return { role: "tool", name: m.tool_name, tool_call_id: m.tool_call_id, timestamp: m.timestamp, row_kind: "message" };
  if (display_kind === "hidden" || !(content || m.reasoning)) return [];
  return { ...m, ...(display_kind ? { display_kind } : {}), text: content, row_kind: "message" };
};

export class Hermes {
  constructor(home, sid, messages = []) {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    Object.assign(this, {
      home, sid, messages, title: "Notes", cwd: "/work/atlas", api_mode: "chat_completions", busy: "interrupt", // what becomes of a message while it works
      deaf: false, // whether it doesn't get to read those: see redirect()
      reasoning: true, sections: {}, // whether the person sees what the model thinks: /reasoning says so, and in the other terminal also /verbose details
      replying: false, step: 0, thought: "", lately: "", // whether a reply has begun, and how many the turn has; what the model thinks in it, and has thought last
      words: "", offset: 0, joined: 0, segment: 0, // the reply that is being written since somebody last said something into it, all of it, and how often that was; how many had words before a call
      loop: null, // what somebody has set with /loop
      blind: false, copies: new Map(), along: new Map(), left: [], // whether the model can't see; its copies of pictures, what each message had, and those that go with the next one: see does()
      plugin: PLUGIN, // the version of slash-rc's that it has loaded, or null if that is off
      running: false, held: false, stops: 40, generation: 1, turn: "", pending: [], submitted: new Map(), calls: new Map(), prompts: new Map(), forms: new Map(), singles: new Set(), agents: new Map(),
      wanted: new Map(), heard: [], folders: {}, commandsHome: null, // for the plugin: what asks and how that ended, where a `cd` has led, and another home
      rows: messages.length, seq: 0, n: 0, clients: new Set(), others: new Set(), tickets: new Set(), log: [], declined: [], ran: [],
      refuse: () => null, // a test can say what goes wrong: an Error, another `{ result }`, maybe `after` some milliseconds, "silence", or "lost" when it is done but the answer doesn't arrive
      state: {}, // or that the gateway isn't ready
    });
  }

  // ---- how a client gets in

  async up(sock = path.join(this.home, "gateway.sock")) {
    this.epoch = made(); // another one every time: what it said before can't be asked for any more
    this.web = http.createServer().on("upgrade", (...a) => this.join(...a));
    this.web.on("connection", (c) => { this.others.add(c); c.on("close", () => this.others.delete(c)); }); // also programs that say nothing
    await new Promise((r) => { this.web.listen(0, "127.0.0.1", r); });
    this.port = this.web.address().port;
    this.door = net.createServer((c) => c.on("error", () => {}).once("data", (line) => c.end(`${JSON.stringify(this.control(JSON.parse(line)))}\n`)));
    await new Promise((r) => { this.door.listen(sock, r); });
    fs.chmodSync(sock, 0o600);
    return this;
  }

  control({ verb, params: { home } }) {
    const say = (more) => ({ ok: !more.error, protocol: 1, id: 1, ...more });
    if (this.refuse(verb)) return say({ error: this.refuse(verb).message });
    if (verb === "resolve-profile") {
      const endpoint = { profile_id: home, instance_id: this.epoch, authority_epoch: 1, runtime_protocol: 1, api_origin: `http://127.0.0.1:${this.port}`, ws_url: `ws://127.0.0.1:${this.port}/api/ws`, ws_protocol: PROTOCOL, ticket_protocol_prefix: KEY };
      return say({ result: { resolve_protocol: 1, state: "ready", reason_code: null, attachable: true, control: "self", endpoint, ...this.state } });
    }
    const ticket = made();
    this.tickets.add(ticket);
    return say({ result: { ticket, expires_in_seconds: 30, instance_id: this.epoch, profile_id: home, runtime_protocol: 1 } });
  }

  // A ticket lets one connection in, once.
  join(req, socket, head) {
    const [, ticket = ""] = req.headers["sec-websocket-protocol"].split(/,\s*/);
    if (!this.tickets.delete(ticket.slice(KEY.length))) return socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    const key = crypto.createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\nSec-WebSocket-Protocol: ${PROTOCOL}\r\n\r\n`);
    const ws = new WebSocket(null, undefined, {});
    ws.setSocket(socket, head, { maxPayload: 0 });
    ws.on("error", () => {});
    ws.on("close", () => this.clients.delete(ws));
    ws.on("message", (data) => this.take(ws, JSON.parse(data)));
    this.clients.add(ws);
    ws.send(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type: "gateway.ready", payload: {} } }));
  }

  // Everybody loses the connection, and can come back.
  drop() {
    for (const ws of this.clients) ws.terminate();
  }

  async down() {
    this.drop();
    await Promise.all([this.web, this.door].map((s) => new Promise((r) => { s.closeAllConnections?.(); s.close(r); })));
  }

  // ---- what it tells its clients

  emit(type, payload = {}, session_id = this.sid) {
    this.tell({ method: "event", params: { type, session_id, payload, replay_epoch: this.epoch, seq: ++this.seq } });
  }

  tell(m) {
    for (const ws of this.clients) ws.send(JSON.stringify({ jsonrpc: "2.0", ...m }));
  }

  play(events) {
    for (const { type, payload } of events) this.emit(type, payload);
  }

  about() {
    return { pending: this.pending, queue_held: this.held, running: this.running, execution_generation: this.generation, revision: this.generation };
  }

  info() {
    this.emit("session.info", { stored_session_id: this.sid, ...this.about() });
  }

  // ---- messages and turns

  keep(row) {
    this.messages.push({ ...row, timestamp: now() });
  }

  // Typed at the computer, or from another client. The same id isn't taken twice.
  submit(text, input_id = made(), more = {}) {
    const m = { admission_id: made(), sequence: ++this.n, status: "queued", outcome: null, execution_generation: null, input_id, text, controls: ["steer", "replace"], steering: false, client: null, automation: false, display_kind: null, ...more };
    if (!this.submitted.has(input_id)) {
      this.submitted.set(input_id, m);
      this.pending.push(m);
      this.info();
      if (!this.running && !this.held) this.next();
    }
    const { admission_id, sequence, status, outcome } = this.submitted.get(input_id);
    return { admission_id, sequence, status, outcome };
  }

  // Everything the person sent meanwhile goes into one turn. A report has one of its own.
  next() {
    const [first] = this.pending;
    if (!first) return;
    const batch = first.automation ? [first] : this.pending.filter((m) => !m.automation), { input_id, text, display_kind, display_text } = first;
    Object.assign(this, { running: true, turn: made(), generation: this.generation + 1, words: "", offset: 0, joined: 0, segment: 0, replying: false, step: 0, thought: "", lately: "" });
    this.emit("message.start", { turn_id: this.turn, ...(first.automation ? { display_kind, display_text, text } : { user_submission_id: input_id, ...(batch.length > 1 ? { user_prompt_deferred: true, user_prompt_batch: true } : { user_text: text }) }) });
    for (const m of batch) Object.assign(m, { status: "started", controls: [], execution_generation: this.generation });
    this.keep(first.automation ? news(++this.rows, display_kind, JSON.parse(input_id), text, display_text)
      : { ...typed(++this.rows, PICTURED(batch.map((m) => m.text).join("\n\n"), batch.flatMap((m) => this.along.get(m.input_id) || []), this), input_id, batch.length > 1 ? { submission_ids: batch.map((m) => m.input_id) } : {}), message_id: first.admission_id });
    this.info();
  }

  // The turn ends, and takes what it left open with it. What waited comes next.
  end(status = "complete", text = "", more = {}) {
    for (const id of this.prompts.keys()) this.settle(id);
    const mine = this.pending.filter((m) => m.status === "started"), steered = mine.filter((m) => m.steering), [own] = mine.filter((m) => !m.steering);
    if (status === "complete") this.replies(); else this.drops();
    this.keep(status === "complete" ? { ...reply(++this.rows, text), ...this.replied() } : status === "error" ? closed(++this.rows, text)
      : text ? { ...stopped(++this.rows), content: text, display_kind: undefined } : this.messages.at(-1).role === "user" ? closed(++this.rows) : stopped(++this.rows));
    this.calls.clear();
    this.emit("message.complete", { text, content: text, admission_id: own?.admission_id, outcome: status === "interrupted" ? "cancelled" : "completed", status, persisted_turn: { user_row_ids: Array(1 + steered.length + this.joined).fill(1), submission_id: own?.input_id, final_assistant_row_id: this.rows }, ...(this.lately ? { reasoning: this.lately } : {}), ...more });
    Object.assign(this, { running: false, pending: this.pending.filter((m) => m.status !== "started") });
    this.info();
    for (const m of steered) this.emit("message.complete", { text: "", content: "", admission_id: m.admission_id, outcome: "steered" });
    if (!this.held) this.next();
  }

  // Enter in the terminal while it works, or the same from another client. The reply that is being written ends there, and a command goes on
  // in the background. If that happens too often in one reply, the turn ends, and nobody has read the last one.
  redirect(text) {
    const submission_id = made(), about = { display_metadata: { submission_id } }, busy = [...this.calls.keys()];
    if (!this.running) throw Object.assign(new Error("nothing runs"), { code: 4001, reason: "execution_not_ready" });
    if (!this.deaf) {
      this.joined++;
      this.drops();
      this.step = 0;
      for (const key of busy) this.done(key, YIELDED);
      if (!busy.length) this.keep(row(++this.rows, "assistant", this.words.trim(), this.words ? {} : { display_kind: "hidden" }));
      this.keep(busy.length ? row(++this.rows, "user", STEER(text), { display_kind: "steer", ...about }) : row(++this.rows, "user", text, about));
      this.words = "";
    }
    return { status: "redirected", text, execution_generation: this.generation, authority_epoch: 1, submission_id };
  }

  // One that waits is read before the next step of the turn that runs.
  steer(admission_id) {
    const m = this.pending.find((x) => x.admission_id === admission_id && x.status === "queued");
    if (!m || !this.running) throw Object.assign(new Error("not queued"), { code: 4009 });
    Object.assign(m, { status: "started", steering: true, controls: [], execution_generation: this.generation });
    this.keep(row(++this.rows, "user", STEER(m.text), { display_kind: "steer" }));
    this.info();
  }

  // ---- what the model does

  // A reply begins with whatever is first in it. The words here are for the terminal's spinner, and nothing that the model thinks.
  replies() {
    if (this.replying) return;
    this.replying = true;
    this.emit("agent.step", { iteration: ++this.step });
    this.emit("thinking.delta", { text: "(⊙_⊙) reflecting..." });
  }

  // What the model thinks. Clients hear it in pieces if the person wants to see it, and Hermes keeps it with the reply in any case.
  thinks(...parts) {
    this.replies();
    for (const text of parts) {
      this.thought += text;
      if (this.reasoning) this.emit("reasoning.delta", { text });
    }
  }

  // The same from a model that doesn't stream, or that writes its thoughts into the reply: then this comes after the pieces.
  thinksAtOnce(text = this.thought) {
    this.replies();
    this.thought = text;
    if (this.reasoning) this.emit("reasoning.available", { text: text.trim().slice(0, 500) });
  }

  // The connection to the model breaks off while it thinks. Hermes asks once more, and doesn't say so.
  tears() {
    this.thought = "";
  }

  // Nothing comes of the reply, and Hermes doesn't keep what was thought in it: somebody stopped it or typed something into it, or it was
  // nothing but a thought.
  drops() {
    Object.assign(this, { replying: false, thought: "" });
  }

  // It is there. What Hermes keeps with it:
  replied() {
    const reasoning = this.thought.trim();
    this.drops();
    this.lately = reasoning || this.lately;
    return reasoning && { reasoning, reasoning_content: reasoning };
  }

  // One reply, with all the calls that it wants. One that needs a permission first doesn't begin before it has that.
  wants(list, agent) {
    const made = list.map(([name, args]) => [`call_${++this.n}`, name, args]), reply = calls(++this.rows, ...made);
    if (agent) this.agents.get(agent).messages.push(reply);
    else {
      this.replies();
      for (const [name] of list) this.emit("tool.generating", { name });
      const text = this.words.trim();
      this.keep({ ...reply, content: text, ...this.replied() });
      if (text) {
        this.emit("message.interim", { text, already_streamed: true, turn_id: this.turn, segment: this.segment });
        Object.assign(this, { words: "", offset: 0, segment: this.segment + 1 });
      }
    }
    for (const [key, name, args] of made) this.wanted.set(key, { name, args });
    return made.map(([key]) => key);
  }

  begin(key) {
    const { name, args } = this.wanted.get(key);
    this.calls.set(key, { name, args });
    this.emit("tool.start", { tool_id: key, name, context: "", tool_call_id: key, tool_name: name, args });
  }

  call(name, args, agent) {
    const [key] = this.wants([[name, args]], agent);
    if (agent) this.emit("subagent.tool", { ...this.agents.get(agent), messages: undefined, tool_name: name, tool_preview: "…" }); else this.begin(key);
    return key;
  }

  done(key, result, is_error = false) {
    const { name, args } = this.calls.get(key);
    this.calls.delete(key);
    this.keep(back(++this.rows, key, name, result));
    this.emit("tool.complete", { tool_id: key, name, context: "", tool_call_id: key, tool_name: name, args, is_error, result, duration_s: 1 });
  }

  says(...parts) {
    this.replies();
    for (const text of parts) {
      this.emit("message.delta", { text, turn_id: this.turn, segment: this.segment, offset: this.offset });
      this.offset += [...text].length;
      this.words += text;
    }
  }

  // A request for permission. Clients hear what is asked, and only the plugin hears who asks: `call`, which is a subagent's if there is an
  // `agent`. With a `tool` instead, it is a script, for something that it does. With neither, it is a rule, for a call that it names.
  ask(command, { call, agent, tool, ...more } = {}) {
    const p = { kind: "approval", prompt_id: made(), execution_generation: this.generation, command, description: "recursive delete", choices: ["once", "deny", "session", "always"], runs_on: "local", boundary: { host: "tool_host" }, why: WHY, timeout_s: 300, created_at: now(), deadline_at: now() + 300, ...more };
    this.prompts.set(p.prompt_id, { p, all: [this.hear(p.command, p.description, { call, agent, tool })] });
    this.emit("approval.request", p);
    return p.prompt_id;
  }

  // Somebody else wants the same just now. Hermes shows that only once.
  joins(id, who) {
    const { all } = this.prompts.get(id);
    all.push(this.hear(all[0].text, all[0].why, { ...who, joins: true }));
  }

  hear(text, why, { call = null, agent, tool = this.wanted.get(call)?.name ?? null, joins = false }) {
    const e = { id: made(), key: `agent:main:local:dm:${this.sid}`, text, why, tool, call, session: agent ? this.agents.get(agent).child_session_id : this.sid, helper: !!agent, joins, choice: null };
    this.heard.push(e);
    return e;
  }

  // The plugin hears how it ended, a moment after the clients hear that it did. "Once" is only for the one that asked first.
  over({ all }, choice) {
    setTimeout(() => { for (const e of choice === "once" ? all.slice(0, 1) : all) this.heard.push({ ...e, id: made(), choice }); }, 5);
  }

  // It has been answered, or falls. A command that is refused has its result at once. A script would go on after that.
  settle(id, choice) {
    const it = this.prompts.get(id), { p, all: [request] } = it, script = request.tool && !request.call, [of] = script ? [...this.calls].find(([, c]) => c.name === "execute_code") || [] : [request.call];
    this.prompts.delete(id);
    if (!choice && this.calls.has(of)) this.done(of, script ? KILLED : WITHDRAWN);
    this.emit("approval.settled", { prompt_id: id, execution_generation: p.execution_generation });
    this.over(it, choice || "cancelled");
    if (choice === "deny" && this.calls.has(of) && !script) this.done(of, DENIED);
    if (choice && (choice !== "deny" || script)) this.ran.push(p.command);
  }

  // Nobody has answered it, and Hermes goes on. Its clients hear nothing of that.
  expire(id) {
    const it = this.prompts.get(id), { call } = it.all[0];
    this.prompts.delete(id);
    this.over(it, "timeout");
    if (this.calls.has(call)) this.done(call, TIMED_OUT);
  }

  // Questions, in one form, as Hermes asks clients that know how to show it.
  question(...questions) {
    const id = `srq-${++this.n}`, params = { session_id: this.sid, questions: questions.map((q, i) => ({ qid: `q${i}`, multi_select: false, ...q })) };
    this.forms.set(id, { method: "clarify", params, answers: {} });
    this.tell({ id, method: "clarify", params });
    return id;
  }

  close(id, reason) {
    this.forms.delete(id);
    this.emit("request.cancel", { id, method: "clarify", reason });
  }

  // One question, as Hermes asks clients that don't know its forms. `closed` comes however it ended.
  single(question, more = {}) {
    const id = made();
    this.singles.add(id);
    this.emit("clarify.request", { kind: "clarify", prompt_id: id, execution_generation: this.generation, question, choices: [], multi_select: false, timeout_s: 90, created_at: now(), deadline_at: now() + 90, ...more });
    return id;
  }

  closed(id) {
    this.singles.delete(id);
    this.emit("clarify.settled", { prompt_id: id, execution_generation: this.generation });
  }

  // ---- subagents, which work in the background

  helper(goal, delegation_id = "deleg_1") {
    const a = { subagent_id: `sa-${++this.n}`, child_session_id: `child-${this.n}`, goal, delegation_id, tool_count: 0, last_tool: "", status: "running" };
    this.agents.set(a.subagent_id, { ...a, messages: [typed(1, goal)] }); // it has a conversation of its own
    this.emit("subagent.spawn_requested", { ...a, delegation_id: undefined, status: "queued" });
    this.emit("subagent.start", a);
    return a.subagent_id;
  }

  finish(id, status = "completed") {
    const { messages, ...a } = this.agents.get(id);
    this.agents.delete(id);
    this.emit("subagent.complete", { ...a, status });
  }

  // The model hears what they found: that begins a turn, or waits for the end of the one that runs.
  report(delegation_id = "deleg_1", display_text = "Subagent Task Completed: Look into it") {
    this.submit(`[ASYNC DELEGATION BATCH COMPLETE — ${delegation_id}]`, JSON.stringify(["async_delegation", delegation_id, ""]), { automation: true, display_kind: "async_delegation_complete", display_text });
  }

  // ---- the calls of its clients

  // What they asked it to do, apart from looking.
  asked(re = /./) {
    return this.log.filter(([method]) => !LOOKS.has(method) && re.test(method));
  }

  take(ws, { id, method, params }) {
    if (!method) return void this.declined.push(id);
    this.log.push([method, params]);
    const wrong = this.refuse(method, params);
    if (wrong === "silence") return;
    let answer;
    try {
      if (wrong instanceof Error) throw wrong;
      answer = { result: wrong?.result ?? this.does(method, params, ws) };
    } catch ({ code = 4000, message, reason }) {
      answer = { error: { code, message, data: { reason } } };
    }
    if (wrong === "lost") return ws.terminate();
    const say = () => ws.send(JSON.stringify({ jsonrpc: "2.0", id, ...answer }));
    if (wrong?.after) setTimeout(say, wrong.after); else say();
  }

  does(method, p, ws) {
    const child = method === "session.export" && [...this.agents.values()].find((a) => a.child_session_id === p.session_id);
    if (p.session_id && p.session_id !== this.sid && !child) throw Object.assign(new Error("session not found"), { code: 4001, reason: "not_found" });
    if (p.execution_generation && p.execution_generation !== this.generation) throw Object.assign(new Error("another turn runs"), { code: 4009, reason: "stale_generation" });
    switch (method) {
      case "client.capabilities": return { server_requests: ["clarify", "sudo"], canonical_clarify_batch: true };
      case "session.resume": return {
        session_id: this.sid, messages: this.messages, replay_epoch: this.epoch, last_sequence: this.seq, ...this.about(), info: { title: this.title, cwd: this.cwd, version: "1.1.1", api_mode: this.api_mode },
        prompts: [...this.prompts.values()].map(({ p }) => p), open_requests: [...this.forms].map(([id, { method: m, params }]) => ({ id, method: m, params })),
      };
      case "session.transcript": return { session_id: this.sid, rows: this.messages.slice(-p.limit).flatMap(shown) };
      case "session.export": return { format: "json", content: JSON.stringify({ id: p.session_id, messages: (child || this).messages }) };
      case "plugin.slash-rc.heard": if (this.plugin) return { version: this.plugin, heard: this.heard }; throw Object.assign(new Error("unknown method"), { code: -32601, reason: "unknown_method" });
      case "plugin.slash-rc.folder": return { cwd: this.folders[p.of] ?? null, home: this.commandsHome };
      case "subagent.list": return { subagents: [...this.agents.values()].map(({ messages, ...a }) => a) };
      case "config.get": return p.key === "full" ? { config: { display: { sections: this.sections } } } : { key: p.key, value: p.key === "busy" ? this.busy : this.reasoning ? "1" : "0", scope: "session" };
      case "session.control.read": return { control: { goal: null, loop: this.loop && { status: "active", mode: "interval", interval_seconds: 300, ticks_fired: 1, awaiting_response: false, ...this.loop }, heartbeat: null, revision: "", updated_at: now() } };
      // A picture goes with the next message, unless this client has said that it names those of each.
      case "runtime.describe": ws.names = true; return { capabilities: [] };
      case "image.attach_bytes": {
        const file = `${this.home}/cache/documents/native-inputs/${crypto.createHash("sha256").update(p.content_base64).digest("hex")}/upload_${++this.n}.png`;
        this.copies.set(file, Buffer.from(p.content_base64, "base64"));
        if (!ws.names) this.left.push(file);
        return { attached: true, path: file, mime: "image/png", name: path.basename(file), count: 1 };
      }
      case "prompt.submit": {
        const { attachments: all } = p;
        if (all && !(all.length && all.every((a) => this.copies.has(a.path) && a.mime))) throw Object.assign(new Error("invalid_params"), { code: -32602, reason: "invalid_params" });
        this.along.set(p.submission_id, all ? all.map((a) => a.path) : this.left.splice(0));
        return this.submit(p.text, p.submission_id);
      }
      case "prompt.steer_queued": return void this.steer(p.admission_id);
      case "session.redirect": return this.redirect(p.text);
      case "approval.respond": {
        const there = this.prompts.has(p.prompt_id);
        if (there) this.settle(p.prompt_id, p.choice);
        return { status: there ? "resolved" : "already_resolved", prompt_id: p.prompt_id };
      }
      case "clarify.lock": {
        const { answers, params } = this.forms.get(p.request_id) || {};
        if (!answers) return { status: "expired" };
        answers[p.question_id] = p.answer;
        const remaining = params.questions.map((q) => q.qid).filter((q) => !(q in answers));
        if (!remaining.length) this.close(p.request_id, "resolved");
        return { status: "ok", remaining };
      }
      case "clarify.respond": {
        const there = this.singles.has(p.prompt_id);
        if (there) this.closed(p.prompt_id);
        return { status: there ? "resolved" : "already_resolved", prompt_id: p.prompt_id };
      }
      // What waits for an answer only looks up now and then. An answer that comes before that still counts.
      case "session.interrupt": {
        const { generation } = this;
        setTimeout(() => {
          if (!this.running || this.generation !== generation) return;
          for (const id of this.prompts.keys()) this.settle(id);
          for (const id of this.forms.keys()) this.close(id, "interrupted");
          for (const [key, { name }] of this.calls) this.done(key, name === "execute_code" ? KILLED : CUT_OFF);
          this.end("interrupted");
        }, this.stops);
        return { execution_state: "running" };
      }
      // The same goes for this one. Hermes doesn't say then that the request is gone.
      case "subagent.interrupt": {
        const agent = this.agents.get(p.subagent_id);
        if (agent) setTimeout(() => {
          for (const [id, it] of this.prompts) if (it.all[0].session === agent.child_session_id) { this.prompts.delete(id); this.over(it, "cancelled"); }
          if (this.agents.has(p.subagent_id)) this.finish(p.subagent_id, "interrupted");
        }, 40);
        return { found: !!agent, subagent_id: p.subagent_id };
      }
      default: throw Object.assign(new Error(`unknown method: ${method}`), { code: -32601 });
    }
  }
}
