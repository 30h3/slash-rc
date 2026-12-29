// OpenCode's server as far as the adapter can tell: the routes it uses, and the events that come with them, as OpenCode 2.6.7 does
// it. What the test calls here stands for the model, or for the person at the terminal.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const PASSWORD = "opensesame";

export class Service {
  constructor(state, session) {
    fs.mkdirSync(path.join(state, "opencode"), { recursive: true });
    Object.assign(this, {
      file: path.join(state, "opencode", "service.json"), session, sessions: new Map([[session.id, session]]), messages: [], inbox: [], taken: new Set(),
      active: false, lingers: 0, writing: false, written: () => {}, // whether the session is at work, and the model still at its reply; when it has finished that
      late: 1, stopping: new Set(), // how many ms it takes to stop a turn (null: none), and those that are being stopped
      helpers: new Map(), reports: 0, // the subagents at work, with their messages
      permissions: [], anew: new Set(), forms: [], terminal: new Set(), // what is open, and the ids of the prompts that the terminal shows
      ran: [], // what went on although it was refused
      log: [], watching: new Set(), refuse: null,
    });
  }

  async up() {
    this.server = http.createServer((req, res) => this.take(req, res).catch((e) => res.destroy(e)));
    await new Promise((r) => { this.server.listen(0, "127.0.0.1", r); });
    fs.writeFileSync(this.file, JSON.stringify({ url: `http://127.0.0.1:${this.server.address().port}`, pid: process.pid, password: PASSWORD }));
    return this;
  }

  // Everybody loses the connection, or only the one for `events`, and can come back.
  drop(what) {
    if (what === "events") for (const res of this.watching) res.destroy();
    else this.server.closeAllConnections();
    this.watching.clear();
  }

  down() {
    this.drop();
    return new Promise((r) => { this.server.close(r); });
  }

  emit(type, data = {}, created = Date.now()) {
    if (/^(permission\.asked|form\.created)$/.test(type)) this.terminal.add((data.form || data).id);
    if (/^(permission\.replied|form\.(replied|cancelled))$/.test(type)) this.terminal.delete(data.requestID || data.id);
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

  begin(created = Date.now()) {
    this.active = true;
    this.session.time.busy = created;
    this.emit("session.execution.started", { sessionID: this.session.id }, created);
  }

  // OpenCode says the same time everywhere: in the session, in its message and in the event.
  end(outcome, created = Date.now()) {
    this.active = false;
    this.session.outcome = outcome;
    this.session.time.idle = created;
    this.put({ id: `msg_end${this.messages.length}`, type: "idle", outcome, time: { created } });
    this.emit(`session.execution.${outcome}`, { sessionID: this.session.id }, created);
  }

  // A message reaches the model. While it works, one waits in the inbox for that.
  deliver(message) {
    this.put(message);
    this.emit("session.inbox.delivered", { sessionID: this.session.id, inboxID: message.id });
  }

  // A subagent is a session of its own and works in the background. When it ends, however that was, it wakes the one that sent for it.
  helper(id, { agent = "reviewer", messages = [] } = {}) {
    this.sessions.set(id, { id, agent, parentID: this.session.id });
    this.helpers.set(id, messages);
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

  // An answer to a request, from the terminal or from a client. Refusing one without a word for the model ends the turn, but only when the
  // model has written its reply to the end, and what comes in that still runs. A program of the model's hears of it and goes on, and with
  // a word the model does, and the others of the same reply are refused as well.
  reply(id, { decision, message }) {
    const p = this.permissions.find((x) => x.id === id);
    if (!p) return false;
    const { sessionID: sid, source } = p, others = (x) => message && x.sessionID === sid && x.source?.messageID === source?.messageID;
    const gone = this.permissions.filter((x) => x === p || others(x));
    this.permissions = this.permissions.filter((x) => !gone.includes(x));
    for (const x of gone) this.emit("permission.replied", { sessionID: sid, requestID: x.id, reply: decision });
    if (this.anew.delete(id) || decision !== "reject" || !this.works(sid) || this.stopping.has(sid)) return true; // nobody waits for it, or it is Allow
    const by = this.of(sid).find((m) => m.id === source?.messageID)?.content.find((c) => c.id === source.id)?.name;
    if (message || by === "execute") this.ran.push(message ? "the model" : "the program");
    else if (this.writing) this.written = () => { if (this.works(sid)) this.ran.push("the rest of the reply"); };
    else this.stop(sid);
    return true;
  }

  works(sid) {
    return sid === this.session.id ? this.active : this.helpers.has(sid);
  }

  of(sid) {
    return sid === this.session.id ? this.messages : this.helpers.get(sid) || [];
  }

  // Ends the turn of a session, in a moment, and says whether there was one to end. Its questions are cancelled. Its requests go too, but
  // nobody is told, and the terminal goes on showing them.
  stop(sid, then = () => {}) {
    if (!this.works(sid) || this.stopping.has(sid)) return false;
    const now = () => {
      this.stopping.delete(sid);
      this.permissions = this.permissions.filter((x) => x.sessionID !== sid);
      for (const f of this.forms.filter((x) => x.sessionID === sid)) this.close(f.id, "form.cancelled");
      if (sid === this.session.id) this.end("interrupted"); else this.report(sid, "interrupted");
      then();
    };
    this.stopping.add(sid);
    if (this.late === null) now(); else setTimeout(now, this.late);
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
    const say = (status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(status === 200 ? JSON.stringify({ data }) : status === 204 ? "" : "{}"); };
    if (req.headers.authorization !== `Basic ${Buffer.from(`opencode:${PASSWORD}`).toString("base64")}`) return say(401);
    this.log.push([method, url.pathname + (method === "GET" ? "" : url.search), body]);
    const how = await this.refuse?.(method, url.pathname, body);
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
      return say(200, Object.fromEntries([...(own ? [this.session.id] : []), ...this.helpers.keys()].map((x) => [x, { type: "running" }])));
    }
    const [, sid, what, id, verb] = /^\/api\/session\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(url.pathname) || [];
    const answered = () => say(this.close(id, method === "DELETE" ? "form.cancelled" : "form.replied") ? 204 : 404);
    if (sid === "global" && what === "form" && url.searchParams.get("location[directory]") === this.session.location.directory) return answered();
    if (!this.sessions.has(sid)) return say(404);
    if (!what) return say(200, this.sessions.get(sid));
    const one = (list) => { const x = list.find((y) => y.id === id); return x ? say(200, x) : say(404); };
    if (what === "message" && id) return one(this.of(sid));
    if (what === "message") return say(200, this.of(sid).slice(-Number(url.searchParams.get("limit"))).reverse());
    if (what === "permission" && verb === "reply") return say(this.reply(id, body) ? 204 : 404);
    if (what === "permission" && id) return one(this.permissions);
    if (what === "permission") { // a client can make a request, too, though nobody waits for the answer
      if (this.permissions.some((x) => x.id === body.id)) return say(409);
      this.anew.add(body.id);
      this.ask(body);
      return say(200, { id: body.id, effect: "ask" });
    }
    if (what === "form") return answered();
    if (what === "interrupt") {
      const next = () => {
        const steers = url.searchParams.get("resume") === "true" ? this.inbox.filter((m) => m.delivery === "steer") : []; // what was queued for after the turn stays there
        if (!steers.length) return;
        this.inbox = this.inbox.filter((m) => !steers.includes(m));
        this.begin();
        for (const m of steers) this.deliver(m);
      };
      const interrupted = this.stop(sid, next);
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ interrupted }));
    }
    if (what === "inbox") return say(200, this.inbox);
    if (what === "prompt") {
      // One id is taken once, however often it comes.
      if (!this.taken.has(body.id)) {
        this.taken.add(body.id);
        if (!this.active) this.begin();
        // It reads the files at once, and keeps them with where they came from.
        const files = body.files?.map(({ uri, name }) => ({ data: fs.readFileSync(new URL(uri)).toString("base64"), mime: "image/png", source: { type: "uri", uri }, name }));
        this.deliver({ id: body.id, type: "user", text: body.text, ...(files ? { files } : {}), metadata: body.metadata, time: { created: Date.now() } });
      }
      if (this.refuse?.("answer", url.pathname)) return res.destroy();
      return say(200, { id: body.id });
    }
    say(404);
  }
}
