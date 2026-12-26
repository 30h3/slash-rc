// One session of OpenCode, followed for the daemon: what `Share` (lib/harness/client.mjs) asks for and has to be told.
//
// Events only say that something has changed. What it is now is asked of OpenCode, which has the whole conversation, half-written
// replies included. So an event that was missed, or came twice, leaves nothing wrong for longer than until the next one.
import { answer, calling, callOf, latest, permission, prompt, questions, records } from "./records.mjs";

const GROWING_MS = 300; // how often a reply that is still being written is passed on
const AWAY_MS = 60e3; // how long OpenCode's server can be gone, as for an update, until the session counts as ended
const QUIET_MS = 24 * 3600e3; // how long a session stays shared when its terminal is closed and nothing happens in it
const MESSAGES = 200; // the most OpenCode gives at once
const RECORDS = 500; // the most the daemon keeps
const NOBODY = "global"; // stands where a session's id would, on what an MCP server asks

const CHANGED = new Set(["session.text.ended", "session.tool.called", "session.tool.success", "session.tool.failed", "session.step.ended", "session.step.failed"]);
const GROWING = new Set(["session.text.delta", "session.tool.progress"]);
const ENDED = { "session.execution.succeeded": "done", "session.execution.failed": "failed", "session.execution.interrupted": "stopped" };

// OpenCode ends the turn when a request is refused without a word. With one, the model reads it and goes on. (Refusing one of several
// calls without a word would leave a dead prompt in the terminal, see stop().)
const DECISION = { allowed: { decision: "once" }, denied: { decision: "reject", message: "The user denied this." }, stopped: { decision: "reject" } };

const sleep = (ms, value) => new Promise((resolve) => { setTimeout(resolve, ms, value); });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

export class Session {
  constructor(opencode, sid, { over = () => {} } = {}) {
    Object.assign(this, {
      opencode, sid, over, share: null, route: `/api/session/${sid}`, info: {}, busy: false, began: 0, recs: new Map(), notes: [],
      asks: new Map(), asked: 0, family: new Map([[sid, ""]]), grown: 0, heard: Date.now(), closed: 0, timer: null, done: false, line: new AbortController(), last: null,
    });
  }

  // What Share asks for.
  get handlers() {
    return {
      conversation: () => latest([...this.recs.values()]),
      working: () => this.busy,
      prompts: () => [...this.asks.values()].map((a) => a.prompt),
      message: (m) => this.message(m),
      answer: (id, a) => this.answer(id, a),
      stop: () => this.stop(),
      off: () => this.finish(),
    };
  }

  get about() {
    return { title: this.info.title || "", cwd: this.info.location?.directory || "" };
  }

  get place() {
    return `?location[directory]=${encodeURIComponent(this.about.cwd)}`;
  }

  // Follows it from now on. Resolves once everything so far is known.
  start() {
    return new Promise((resolve, reject) => { this.follow(resolve).catch(reject); });
  }

  async follow(ready) {
    for (let known = false, away = 0; !this.done; await sleep(1000)) {
      try {
        for await (const event of this.opencode.events(this.line.signal)) {
          if (event.type === "server.connected") {
            await this.inTurn(() => this.load());
            [known, away] = [true, 0];
            ready();
          } else await this.inTurn(() => this.take(event)).catch(() => {}); // the end of the turn looks at everything again
        }
      } catch (e) {
        if (this.done) return;
        if (!known) throw e.deleted || !e.status ? e : new Error(`This version of OpenCode works differently from what slash-rc expects: ${e.message}.`);
        if (e.deleted) return this.end("the session was deleted");
      }
      away ||= Date.now();
      if (Date.now() - away > AWAY_MS) return this.end("OpenCode's server stopped");
    }
  }

  // One thing after the other, so that nothing is decided on what was true a moment ago.
  inTurn(work) {
    return (this.last = Promise.resolve(this.last).then(work, work));
  }

  finish() {
    if (this.done) return;
    this.done = true;
    clearInterval(this.timer);
    this.line.abort();
    this.over();
  }

  end(why) {
    this.share?.end(why);
    this.finish();
  }

  // How things stand: at the start, and whenever the connection to OpenCode's server is new.
  async load() {
    const gone = (e) => { throw e.status === 404 ? Object.assign(new Error("OpenCode doesn't have this session any more."), { deleted: true }) : e; };
    const [info, active] = await Promise.all([this.opencode.get(this.route).catch(gone), this.opencode.get("/api/session/active")]);
    this.info = info;
    const was = this.busy;
    this.busy = !!active[this.sid];
    this.began = this.busy ? this.began || info.time?.busy || Date.now() : 0;
    await this.reload();
    this.share?.about(this.about);
    if (this.busy && !was) this.share?.turn("began");
    if (!this.busy && was) this.share?.turn({ failed: "failed", interrupted: "stopped" }[info.outcome] || "done");
    await this.prompts();
  }

  // The whole conversation again. After /undo OpenCode still has what was taken back, until something new is said, and only marks
  // where that begins.
  async reload() {
    const messages = (await this.opencode.get(`${this.route}/message?limit=${MESSAGES}&order=desc`)).reverse();
    const undone = this.info.revert ? messages.findIndex((m) => m.id === this.info.revert.messageID) : -1;
    const recs = records(undone < 0 ? messages : messages.slice(0, undone));
    for (const n of this.notes) recs.splice(recs.findLastIndex((r) => r.ts <= n.ts) + 1, 0, n);
    this.recs = new Map(recs.slice(-RECORDS).map((r) => [r.id, r]));
    if (this.share?.shared) this.share.say({ t: "all", recs: this.handlers.conversation() });
  }

  // Passes on what is new or different in these messages.
  show(messages) {
    for (const rec of records(messages, this.began)) {
      const before = this.recs.get(rec.id);
      if (before && (rec.kind === "turn" || JSON.stringify(before) === JSON.stringify(rec))) continue;
      this.recs.set(rec.id, rec);
      if (this.recs.size > RECORDS) this.recs.delete(this.recs.keys().next().value);
      this.share?.put(rec);
    }
  }

  note(id, text) {
    const rec = { kind: "note", id, text, ts: new Date().toISOString() };
    this.notes.push(rec);
    this.recs.set(id, rec);
    this.share?.put(rec);
  }

  async take({ type, data = {}, created }) {
    if (type === "permission.asked") return this.permission(data);
    if (type === "permission.replied") return this.close(data.requestID, data.reply === "reject" ? "denied-computer" : "allowed-computer");
    if (type === "form.created") return data.form.sessionID === NOBODY ? this.prompts() : this.form(data.form);
    if (type === "form.replied") return this.close(data.id, "answered-computer");
    if (type === "form.cancelled") return this.close(data.id, "computer");
    if (data.sessionID !== this.sid) return;
    this.heard = Date.now();
    if (GROWING.has(type)) {
      if (Date.now() - this.grown < GROWING_MS) return;
      this.grown = Date.now();
    }
    if (GROWING.has(type) || CHANGED.has(type)) return this.show([await this.opencode.get(`${this.route}/message/${data.assistantMessageID}`)]);
    if (type === "session.inbox.delivered") return this.show([await this.opencode.get(`${this.route}/message/${data.inboxID}`)]);
    if (type === "session.execution.started") {
      if (!this.busy) this.share?.turn("began");
      [this.busy, this.began] = [true, created || Date.now()];
    } else if (ENDED[type]) {
      await this.tail();
      if (this.asks.size) await this.prompts(); // OpenCode doesn't always say that a request has gone with its turn
      if (this.busy) this.share?.turn(ENDED[type]);
      [this.busy, this.began] = [false, 0];
    } else if (/^session\.(renamed|moved|revert\..*)$/.test(type)) {
      this.info = await this.opencode.get(this.route);
      this.share?.about(this.about);
      if (type.startsWith("session.revert.")) await this.reload();
    } else if (/^session\.(shell|compaction)\./.test(type) && !type.endsWith(".delta")) await this.tail();
    else if (type === "session.deleted") this.end("the session was deleted");
  }

  async tail() {
    if (this.info.revert) return this.reload();
    this.show((await this.opencode.get(`${this.route}/message?limit=20&order=desc`)).reverse());
  }

  // ---- prompts: this session's, and those of its subagents, which are sessions of their own

  // The subagent's name, "" for the session itself, or null if that session has nothing to do with this one.
  async agent(sid) {
    if (!this.family.has(sid)) {
      const s = await this.opencode.get(`/api/session/${sid}`);
      this.family.set(sid, s.parentID && (await this.agent(s.parentID)) !== null ? s.agent || "subagent" : null);
    }
    return this.family.get(sid);
  }

  // All that are open now. One that isn't any more was closed while nobody listened. If another version of OpenCode has no such lists,
  // or something in them makes no sense, that much stays at the computer, and the rest goes on.
  async prompts() {
    const list = (what) => this.opencode.get(`/api/${what}${this.place}`).catch((e) => { if (e.status) return []; throw e; });
    const [permissions, forms] = await Promise.all([list("permission/request"), list("form")]);
    const open = new Set([...permissions, ...forms].map((p) => p.id));
    for (const a of [...this.asks.values()]) if (!open.has(a.id)) this.close(a.id, "computer");
    for (const p of permissions) await this.permission(p).catch(() => {});
    for (const f of forms) await this.form(f).catch(() => {});
  }

  async permission(request) {
    const { id, sessionID, source } = request, agent = await this.agent(sessionID);
    if (agent === null || this.find(id)) return;
    const m = source && (await this.opencode.get(`/api/session/${sessionID}/message/${source.messageID}`).catch(() => null));
    const part = m?.content?.find((c) => c.type === "tool" && c.id === source.id);
    if (m && !agent) this.show([m]); // the call is part of the conversation before anybody decides on it
    this.open({
      id, batch: source?.messageID, call: part && !agent ? callOf(source.messageID, source.id) : undefined,
      prompt: { ...permission(request, part && { name: part.name, ...part.state }), cwd: this.about.cwd, agent },
      reply: ({ how }, others) => DECISION[how] && this.opencode.send("POST", `/api/session/${sessionID}/permission/${id}/reply`, DECISION[others && how === "stopped" ? "denied" : how]),
    });
  }

  async form(form) {
    const { id, sessionID, metadata } = form;
    if (this.find(id) || this.recs.has(id)) return;
    const nobodys = sessionID === NOBODY, agent = await (nobodys ? this.caller(metadata?.server) : this.agent(sessionID));
    if (agent === null) return;
    const prompt = questions(form), { messageID, id: call } = metadata?.tool || {}, route = `/api/session/${sessionID}/form/${id}`, at = nobodys ? this.place : "";
    if (!prompt) return this.note(id, `${nobodys ? `The MCP server ${metadata.server}` : "OpenCode"} asks for something that can only be answered at the computer.`);
    this.open({
      id, call: messageID && !agent ? callOf(messageID, call) : undefined, prompt: { ...prompt, agent },
      reply: ({ how, choices }) => (how === "answered" ? this.opencode.send("POST", `${route}/reply${at}`, { answer: answer(form, choices) }) : how === "stopped" && this.opencode.send("DELETE", route + at)),
    });
  }

  // Whose call an MCP server's question is about, as agent() says it. OpenCode doesn't know, and shows it in every terminal of that folder.
  // A phone sees only what belongs to this session, so there has to be a call to that server under way in it, or in a subagent of it.
  async caller(server) {
    for (const sid of Object.keys(await this.opencode.get("/api/session/active"))) {
      const agent = await this.agent(sid);
      if (agent !== null && calling(await this.opencode.get(`/api/session/${sid}/message?limit=20&order=desc`), server)) return agent;
    }
    return null;
  }

  find(id) {
    return [...this.asks.values()].find((a) => a.id === id);
  }

  // The daemon wants an id only once, and a prompt can come back: see answer().
  open(ask) {
    ask.prompt.id = `${ask.id}.${++this.asked}`;
    ask.closed = new Promise((resolve) => { ask.close = resolve; });
    this.asks.set(ask.prompt.id, ask);
    this.share?.ask(ask.prompt);
  }

  // OpenCode says that a prompt isn't open any more. If a phone's answer is on its way there, answer() finds out whose it was.
  close(id, how) {
    const ask = this.find(id);
    if (!ask) return;
    ask.close(ask.swept && how === "denied-computer" ? "computer" : how); // nobody at the computer did that
    if (!ask.answering) return ask.closed.then((h) => this.settle(ask, h));
  }

  settle(ask, how) {
    this.asks.delete(ask.prompt.id);
    this.share?.settled(ask.prompt.id, how, ask.call);
  }

  async answer(id, choice) {
    const ask = this.asks.get(id);
    if (!ask || ask.answering || ask.swept) return;
    // Refusing one call refuses the others that the model made in the same breath.
    const others = [...this.asks.values()].filter((a) => a !== ask && ask.batch && a.batch === ask.batch);
    if (DECISION[choice.how]?.decision === "reject") for (const a of others) a.swept = true;
    const sent = ask.reply(choice, others.length);
    if (!sent) return; // "none": it stays open at the computer
    ask.answering = sent.then(() => this.settle(ask, "applied"), async (e) => {
      // Either somebody at the computer was faster, or it didn't get through. If it is still open, the phone gets it again.
      this.settle(ask, e.status === 404 || e.status === 409 ? await Promise.race([ask.closed, sleep(1000, "computer")]) : "computer");
      await this.inTurn(() => this.prompts()).catch(() => {});
    });
    await ask.answering;
  }

  // Open requests are refused first, and only then the turn is stopped: OpenCode drops a request that an interrupt overtakes without
  // telling its terminal, which then goes on showing it. `resume` is what Esc in the terminal does too: a message that was waiting for
  // its turn gets it.
  async stop() {
    for (const id of this.asks.keys()) this.answer(id, { how: "stopped" });
    await Promise.all([...this.asks.values()].map((a) => a.answering));
    await this.opencode.send("POST", `${this.route}/interrupt?resume=true`);
    return "now";
  }

  // ---- what a phone sends

  // OpenCode takes a message into its own queue when it is busy. The same id again is still the same message, so when there is
  // no answer it can be sent again.
  async message({ id, text }) {
    for (let tries = 1, unsure = false; ; tries++) {
      try {
        return await this.opencode.send("POST", `${this.route}/prompt`, prompt(id, text));
      } catch (e) {
        if (e.status) throw e; // refused
        unsure ||= e.cause?.code !== "ECONNREFUSED";
        if (tries === 3) {
          if (!unsure) throw e;
          return new Promise(() => {}); // it may have arrived: the phone says that it isn't known
        }
        await sleep(1000);
      }
    }
  }

  // ---- the terminal it was shared from

  // The session lives in OpenCode's server, so closing the terminal doesn't end it.
  watch(terminal) {
    this.timer = setInterval(() => {
      if (!this.closed && !alive(terminal)) {
        this.closed = Date.now();
        this.note("terminal-closed", "The terminal was closed. OpenCode keeps the session, so it goes on, and you can go on using it from here.");
      }
      if (this.closed && Date.now() - Math.max(this.closed, this.heard) > QUIET_MS) this.end("nothing happened in it for a day");
    }, 2000);
  }
}
