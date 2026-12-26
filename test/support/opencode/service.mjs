// OpenCode's server as far as the adapter can tell: the routes it uses, and the events that come with them, as OpenCode 2.6.7 does
// it. What the test calls here stands for the model, or for the person at the terminal.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const PASSWORD = "opensesame";

export class Service {
  constructor(state, session) {
    fs.mkdirSync(path.join(state, "opencode"), { recursive: true });
    Object.assign(this, { file: path.join(state, "opencode", "service.json"), session, sessions: new Map([[session.id, session]]), messages: [], active: false, lingers: 0, helpers: new Set(), reports: 0, inbox: [], permissions: [], forms: [], taken: new Set(), log: [], watching: new Set(), refuse: null });
  }

  async up() {
    this.server = http.createServer((req, res) => this.take(req, res).catch((e) => res.destroy(e)));
    await new Promise((r) => { this.server.listen(0, "127.0.0.1", r); });
    fs.writeFileSync(this.file, JSON.stringify({ url: `http://127.0.0.1:${this.server.address().port}`, pid: process.pid, password: PASSWORD }));
    return this;
  }

  // Everybody loses the connection, and can come back.
  drop() {
    this.server.closeAllConnections();
    this.watching.clear();
  }

  down() {
    this.drop();
    return new Promise((r) => { this.server.close(r); });
  }

  emit(type, data = {}, created = Date.now()) {
    for (const res of this.watching) res.write(`data: ${JSON.stringify({ id: "evt_1", type, created, data })}\n\n`);
  }

  // A message, new or as it is now.
  put(message) {
    const i = this.messages.findIndex((m) => m.id === message.id);
    if (i < 0) this.messages.push(message); else this.messages[i] = message;
  }

  // One step of a recording.
  play({ type, data, message, created }) {
    if (message) this.put(message);
    if (type === "permission.asked") this.permissions.push(data);
    if (type === "permission.replied") this.permissions = this.permissions.filter((p) => p.id !== data.requestID);
    if (type === "session.execution.started") Object.assign(this, { active: true }).session.time.busy = created;
    if (type === "session.execution.succeeded") this.end("succeeded", created);
    else this.emit(type, data, created);
  }

  begin() {
    this.active = true;
    this.session.time.busy = Date.now();
    this.emit("session.execution.started", { sessionID: this.session.id });
  }

  end(outcome, created) {
    this.active = false;
    this.session.outcome = outcome;
    this.session.time.idle = created || Date.now();
    this.put({ id: `msg_end${this.messages.length}`, type: "idle", outcome, time: { created: created || Date.now() } });
    this.emit(`session.execution.${outcome}`, { sessionID: this.session.id }, created);
  }

  // A message reaches the model. While it works, one waits in the inbox for that.
  deliver(message) {
    this.put(message);
    this.emit("session.inbox.delivered", { sessionID: this.session.id, inboxID: message.id });
  }

  // A subagent is a session of its own and works in the background. When it ends, however that was, it wakes the one that sent for it.
  helper(id, agent = "reviewer") {
    this.sessions.set(id, { id, agent, parentID: this.session.id });
    this.helpers.add(id);
  }

  report(id, outcome) {
    this.helpers.delete(id);
    this.emit(`session.execution.${outcome}`, { sessionID: id });
    const report = { id: `msg_report${this.reports++}`, type: "synthetic", delivery: "steer", description: "Look into it", text: "<background-result>", metadata: { source: "subagent", state: { succeeded: "completed", failed: "error", interrupted: "cancelled" }[outcome] }, time: { created: Date.now() } };
    if (this.active) return this.inbox.push(report);
    this.begin();
    this.deliver(report);
  }

  ask(request, message) {
    if (message) this.put(message);
    this.permissions.push(request);
    this.emit("permission.asked", request);
  }

  // An answer to a request, from the terminal or from a client. Refusing one refuses the others of the same reply. Without a word for
  // the model it also ends the turn, so quickly that the others go in silence.
  reply(id, { decision, message }) {
    const p = this.permissions.find((x) => x.id === id);
    if (!p) return false;
    const gone = this.permissions.filter((x) => x === p || (decision === "reject" && x.source?.messageID === p.source?.messageID));
    this.permissions = this.permissions.filter((x) => !gone.includes(x));
    for (const x of decision === "reject" && !message ? [p] : gone) this.emit("permission.replied", { sessionID: x.sessionID, requestID: x.id, reply: decision });
    if (decision === "reject" && !message && this.active) this.end("interrupted");
    return true;
  }

  question(form) {
    this.forms.push(form);
    this.emit("form.created", { form });
  }

  close(id, type) {
    const form = this.forms.find((f) => f.id === id);
    if (!form) return false;
    this.forms = this.forms.filter((f) => f !== form);
    this.emit(type, { id, sessionID: form.sessionID });
    return true;
  }

  // What clients asked it to do, as [method, route, body].
  asked(re) {
    return this.log.filter(([method, route]) => method !== "GET" && re.test(route));
  }

  async take(req, res) {
    let raw = "";
    for await (const c of req) raw += c;
    const url = new URL(req.url, "http://localhost"), body = raw ? JSON.parse(raw) : undefined, { method } = req;
    const say = (status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(status === 200 ? JSON.stringify({ data }) : "{}"); };
    if (req.headers.authorization !== `Basic ${Buffer.from(`opencode:${PASSWORD}`).toString("base64")}`) return say(401);
    this.log.push([method, url.pathname + (method === "GET" ? "" : url.search), body]);
    const how = this.refuse?.(method, url.pathname);
    if (how) return how === "hang up" ? res.destroy() : say(how);
    if (url.pathname === "/api/event") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ id: "evt_0", type: "server.connected", data: {} })}\n\n: heartbeat\n\n`);
      this.watching.add(res);
      return res.on("close", () => this.watching.delete(res));
    }
    if (url.pathname === "/api/permission/request") return say(200, this.permissions);
    if (url.pathname === "/api/form") return say(200, this.forms);
    if (url.pathname === "/api/session/active") {
      // Right after its end a session can still be listed: `lingers` says how many times.
      const own = this.active || (this.lingers > 0 && this.lingers--);
      return say(200, Object.fromEntries([...(own ? [this.session.id] : []), ...this.helpers].map((x) => [x, { type: "running" }])));
    }
    const [, sid, what, id, verb] = /^\/api\/session\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(url.pathname) || [];
    const answered = () => (this.close(id, method === "DELETE" ? "form.cancelled" : "form.replied") ? say(200, true) : say(404));
    if (sid === "global" && what === "form" && url.searchParams.get("location[directory]") === this.session.location.directory) return answered();
    if (!this.sessions.has(sid)) return say(404);
    if (!what) return say(200, this.sessions.get(sid));
    const mine = sid === this.session.id ? this.messages : [];
    if (what === "message" && id) return mine.some((m) => m.id === id) ? say(200, mine.find((m) => m.id === id)) : say(404);
    if (what === "message") return say(200, mine.slice(-Number(url.searchParams.get("limit"))).reverse());
    if (what === "permission" && verb === "reply") return this.reply(id, body) ? say(200, true) : say(404);
    if (what === "form") return answered();
    if (what === "interrupt") {
      say(200, true);
      if (this.helpers.has(sid)) return this.report(sid, "interrupted");
      if (this.active) this.end("interrupted");
      const steers = this.inbox.filter((m) => m.delivery === "steer"); // what was queued for after the turn stays there
      if (url.searchParams.get("resume") !== "true" || !steers.length) return;
      this.inbox = this.inbox.filter((m) => !steers.includes(m));
      this.begin();
      for (const m of steers) this.deliver(m);
      return;
    }
    if (what === "inbox") return say(200, this.inbox);
    if (what === "prompt") {
      // One id is taken once, however often it comes.
      if (!this.taken.has(body.id)) {
        this.taken.add(body.id);
        if (!this.active) this.begin();
        this.deliver({ id: body.id, type: "user", text: body.text, metadata: body.metadata, time: { created: Date.now() } });
      }
      if (this.refuse?.("answer", url.pathname)) return res.destroy();
      return say(200, { id: body.id });
    }
    say(404);
  }
}
