// One session of OpenCode, followed for the daemon: what `Share` (lib/harness/client.mjs) asks for and has to be told.
//
// Events only say that something has changed. What it is now is asked of OpenCode, which has the whole conversation, half-written
// replies included. So an event that was missed, or came twice, leaves nothing wrong for longer than until the next one. Only the words of
// a thought that still goes on are nowhere but in the events: see read().
import { answer, calling, callOf, latest, notes, permission, prompt, questions, records } from "./records.mjs";

const GROWING_MS = 300; // how often a reply that is still being written is passed on
const AWAY_MS = 60e3; // how long OpenCode's server can be gone, as for an update, until the session counts as ended
const QUIET_MS = 24 * 3600e3; // how long a session stays shared when its terminal is closed and nothing happens in it
const MESSAGES = 200; // the most OpenCode gives at once
const RECORDS = 500; // the most the daemon keeps
const LISTED_MS = 200; // until a program's call is in the list of its calls: OpenCode brings that up to date every 100 ms
const NOBODY = "global"; // stands where a session's id would, on what an MCP server asks

const CHANGED = new Set(["session.text.ended", "session.reasoning.ended", "session.tool.input.started", "session.tool.called", "session.tool.success", "session.tool.failed", "session.step.ended", "session.step.failed", "session.retry.scheduled"]);
const GROWING = new Set(["session.text.delta", "session.tool.progress"]);
const ENDED = { "session.execution.succeeded": "done", "session.execution.failed": "failed", "session.execution.interrupted": "stopped" };

const sleep = (ms, value) => new Promise((resolve) => { setTimeout(resolve, ms, value); });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

export class Session {
  constructor(opencode, sid, { over = () => {} } = {}) {
    Object.assign(this, {
      opencode, sid, over, share: null, route: `/api/session/${sid}`, info: {}, recs: new Map(), notes: [], family: new Map([[sid, ""]]),
      asks: new Map(), asked: 0, halts: new Set(), // the open prompts, and whose turn a phone is ending: this session's or a subagent's
      cleared: new Set(), // requests that were made anew only to be refused: see permission()
      running: false, how: "", ended: 0, // whether it is at work itself, and how and when that ended last
      halted: false, // whether a phone has said that this is to end
      busy: false, began: 0, resting: null, // the turn as a phone sees it, which goes on while subagents work: see rest()
      stops: new Set(), // when a turn ended that was stopped, though subagents went on
      thinking: new Map(), // the words of thoughts that go on, by message and number: see read()
      grown: 0, heard: Date.now(), closed: 0, timer: null, done: false, line: new AbortController(), last: null,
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
    clearTimeout(this.resting);
    this.line.abort();
    this.over();
  }

  end(why) {
    this.share?.end(why);
    this.finish();
  }

  // How things stand: at the start, and whenever the connection to OpenCode's server is new.
  async load() {
    this.thinking.clear(); // some of it can have been missed
    const gone = (e) => { throw e.status === 404 ? Object.assign(new Error("OpenCode doesn't have this session any more."), { deleted: true }) : e; };
    const [info, active] = await Promise.all([this.opencode.get(this.route).catch(gone), this.active()]);
    const was = this.busy, { busy, idle } = info.time || {}; // when it began and ended last
    const running = active.includes(this.sid) && !(idle >= busy), how = this.stops.has(idle) ? "stopped" : ENDED[`session.execution.${info.outcome}`] || "done";
    Object.assign(this, { info, running, how, ended: idle, busy: running || (active.length > 0 && how !== "stopped") });
    const stopped = how === "stopped" && !running;
    if (stopped) this.stopped(active);
    this.began = this.busy ? this.began || busy || Date.now() : 0;
    if (this.busy && !was) this.share?.turn("began");
    await this.reload(this.busy || was);
    this.share?.about(this.about);
    if (!this.busy && was) this.share?.turn(how);
    for (const sid of [...this.halts]) this.fell(sid);
    await this.prompts(stopped && this.sid);
    await this.rest();
  }

  // The whole conversation again. After /undo OpenCode still has what was taken back, until something new is said, and only marks
  // where that begins. `busy`: whether a phone is to see the session at work after it.
  async reload(busy = this.busy) {
    const messages = (await this.opencode.get(`${this.route}/message?limit=${MESSAGES}&order=desc`)).reverse();
    const undone = this.info.revert ? messages.findIndex((m) => m.id === this.info.revert.messageID) : -1;
    const recs = this.read(undone < 0 ? messages : messages.slice(0, undone), { busy: this.busy, stops: this.stops });
    for (const n of this.notes) recs.splice(recs.findLastIndex((r) => r.ts <= n.ts) + 1, 0, n);
    const now = new Map(recs.slice(-RECORDS).map((r) => [r.id, r])), ids = [...now.keys()];
    if ([...this.recs.keys()].every((id, i) => id === ids[i])) return this.pass(now.values()); // it has only gone on
    this.recs = now;
    if (!this.share?.shared) return;
    this.share.say({ t: "all", recs: this.handlers.conversation() });
    if (busy) this.share.turn("began"); // the daemon takes it that nothing runs, until it hears otherwise
  }

  // The records of some messages. While a thought goes on, OpenCode has no words of it there, only in the events. And with a provider that
  // doesn't say where it ends, it goes on for as long as the model writes what comes after it, which can be a whole file.
  read(messages, how = this) {
    for (const m of messages) (m.content || []).filter((c) => c.type === "reasoning").forEach((c, i) => { c.text ||= this.thinking.get(`${m.id}/${i}`); });
    return records(messages, how);
  }

  // If the beginning of a thought was missed, its words come after what followed it. Then only the whole conversation can put it in its place.
  show(messages) {
    const recs = this.read(messages), late = recs.findIndex((r) => r.thought && !this.recs.has(r.id));
    if (late >= 0 && recs.slice(late).some((r) => this.recs.has(r.id))) return this.reload();
    this.pass(recs);
  }

  // Passes on which of these records are new or different.
  pass(recs) {
    for (const rec of recs) {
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
    if (type === "permission.asked") return this.permission(data, created);
    if (type === "permission.replied") return this.close(data.requestID, data.reply === "reject" ? "denied-computer" : "allowed-computer");
    if (type === "form.created") return data.form.sessionID === NOBODY ? this.prompts() : this.form(data.form);
    if (type === "form.replied") return this.close(data.id, "answered-computer");
    if (type === "form.cancelled") return this.close(data.id, "computer");
    const { sessionID: sid, reason } = data, mine = sid === this.sid;
    if (ENDED[type] && (mine || this.family.get(sid)) && reason !== "shutdown") return this.ends(sid, ENDED[type], created);
    // A program of the model's can end while something that it asked for is open. That falls, and OpenCode tells nobody.
    if (/^session\.tool\.(success|failed)$/.test(type) && this.asksOf(sid).length) await this.prompts();
    if (!mine || ENDED[type]) return; // it goes on when OpenCode's server is back
    this.heard = Date.now();
    const thought = `${data.assistantMessageID}/${data.ordinal}`;
    if (type === "session.reasoning.started") this.thinking.set(thought, "");
    if (type === "session.reasoning.delta" && this.thinking.has(thought)) this.thinking.set(thought, this.thinking.get(thought) + data.delta);
    if (type === "session.reasoning.ended") this.thinking.delete(thought);
    if (GROWING.has(type)) {
      if (Date.now() - this.grown < GROWING_MS) return;
      this.grown = Date.now();
    }
    if (GROWING.has(type) || CHANGED.has(type)) return this.show([await this.opencode.get(`${this.route}/message/${data.assistantMessageID}`)]);
    if (type === "session.inbox.delivered") return this.tail(); // with what came before it: see records() on the end of a turn
    if (type === "session.execution.started") {
      Object.assign(this, { running: true, halted: false });
      if (this.busy) return;
      Object.assign(this, { busy: true, began: created || Date.now() });
      this.share?.turn("began");
    } else if (/^session\.(renamed|moved|revert\..*)$/.test(type)) {
      this.info = await this.opencode.get(this.route);
      this.share?.about(this.about);
      if (type.startsWith("session.revert.")) await this.reload();
    } else if (/^session\.(shell|compaction)\./.test(type) && !type.endsWith(".delta")) await this.tail();
    else if (type === "session.deleted") this.end("the session was deleted");
  }

  // This session, or a subagent of it, has ended its turn.
  async ends(sid, how, ended) {
    if (sid === this.sid) {
      Object.assign(this, { heard: Date.now(), running: false, how, ended });
      if (how === "stopped") this.stopped(await this.active().catch(() => []));
      await this.tail().catch(() => {});
    }
    this.fell(sid);
    if (this.asksOf(sid).length) await this.prompts(how === "stopped" && sid);
    await this.rest();
  }

  // For a phone, the turn is over when nothing goes on any more. OpenCode runs subagents in the background, and what one reports when it
  // ends starts another turn. Right after its end a session can still be listed as active, so this looks again for a moment; whatever
  // really goes on is heard of when that ends. If it was stopped, though, it is over at once, and what a subagent reports begins a new one.
  async rest(again = 10) {
    clearTimeout(this.resting);
    if (!this.busy || this.running || this.done) return;
    if (this.how === "stopped" || !(await this.active().catch(() => [this.sid])).length) {
      this.busy = false;
      await this.tail().catch(() => {});
      this.began = 0;
      this.share?.turn(this.how);
    } else if (again) this.resting = setTimeout(() => { this.inTurn(() => this.rest(again - 1)).catch(() => {}); }, 100);
  }

  stopped(active) {
    this.how = "stopped";
    if (active.some((sid) => sid !== this.sid)) this.stops.add(this.ended);
  }

  async tail() {
    if (this.info.revert) return this.reload();
    return this.show((await this.opencode.get(`${this.route}/message?limit=20&order=desc`)).reverse());
  }

  // ---- its subagents, which are sessions of their own

  // The subagent's name, "" for the session itself, or null if that session has nothing to do with this one.
  async agent(sid) {
    if (!this.family.has(sid)) {
      const s = await this.opencode.get(`/api/session/${sid}`);
      this.family.set(sid, s.parentID && (await this.agent(s.parentID)) !== null ? s.agent || "subagent" : null);
    }
    return this.family.get(sid);
  }

  // Which of them are at work now, and this session itself, if it is.
  async active() {
    const sids = Object.keys(await this.opencode.get("/api/session/active"));
    const agents = await Promise.all(sids.map((sid) => this.agent(sid).catch((e) => { if (e.status) return null; throw e; })));
    return sids.filter((_, i) => agents[i] !== null);
  }

  // ---- prompts: this session's and its subagents'

  asksOf(sid) {
    return [...this.asks.values()].filter((a) => a.sid === sid);
  }

  // All that are open now. One that isn't any more fell with its turn, if that is the one that was `stopped`, or else was closed while
  // nobody listened. If another version of OpenCode has no such lists, or something in them makes no sense, that much stays at the
  // computer, and the rest goes on.
  async prompts(stopped) {
    const list = (what) => this.opencode.get(`/api/${what}${this.place}`).catch((e) => { if (e.status) return []; throw e; });
    const [permissions, forms] = await Promise.all([list("permission/request"), list("form")]), now = Date.now();
    const open = new Set([...permissions, ...forms].map((p) => p.id));
    for (const a of [...this.asks.values()]) if (!open.has(a.id)) this.close(a.id, a.sid === stopped ? "stopped" : "computer");
    for (const p of permissions) await this.permission(p, now).catch(() => {});
    for (const f of forms) await this.form(f).catch(() => {});
  }

  async permission(request, asked = Date.now()) {
    const { id, sessionID: sid, source } = request, agent = await this.agent(sid), route = `/api/session/${sid}`;
    if (agent === null || this.find(id) || this.cleared.has(id)) return;
    const read = async () => source && (await this.opencode.get(`${route}/message/${source.messageID}`).catch(() => null));
    const calls = (m) => m?.content?.find((c) => c.type === "tool" && c.id === source.id);
    let m = await read();
    if (calls(m)?.name === "execute") m = await sleep(asked + LISTED_MS - Date.now()).then(read);
    const part = calls(m);
    if (m && !agent) await this.show([m]); // the call is part of the conversation before anybody decides on it
    const send = (what, body) => this.opencode.send("POST", `${route}/${what}`, body), decide = (decision) => send(`permission/${id}/reply`, { decision });
    // When a turn is stopped, OpenCode drops its requests and tells nobody, so the terminal goes on showing them. Made anew under the same
    // id, and refused, one goes from there as well.
    const clear = async (again = true) => {
      this.cleared.add(id);
      await send("permission", request).catch((e) => { if (e.status !== 409) throw e; }); // it hasn't dropped this one yet
      await decide("reject").catch((e) => { if (e.status !== 404 || !again) throw e; return clear(false); }); // and now it has
    };
    // Without a word for the model this ends the turn, as Reject in the terminal does. But that waits until the model has written its reply
    // to the end, and runs what comes in it, so the turn is stopped as well. A program of the model's only gets an error and can go on, so
    // there that comes first, unless somebody at the computer was faster.
    const refuse = async () => {
      if (part?.name !== "execute") {
        await decide("reject");
        return send("interrupt").catch(() => ({}));
      }
      await this.opencode.get(`${route}/permission/${id}`);
      const said = await send("interrupt");
      clear().catch(() => {});
      return said;
    };
    const { cwd } = this.about, { why, files, ...card } = permission(request, part && { name: part.name, ...part.state }, cwd);
    this.open({
      id, sid, call: part && !agent ? callOf(source.messageID, source.id) : undefined, clear, refuse, accept: () => decide("once"),
      prompt: { ...card, cwd, notes: await notes({ why, files }, cwd), agent, agentOnly: !!agent },
    });
  }

  async form(form) {
    const { id, sessionID, metadata } = form;
    if (this.find(id) || this.recs.has(id)) return;
    const nobodys = sessionID === NOBODY, sid = nobodys ? await this.caller(metadata?.server) : sessionID, agent = sid ? await this.agent(sid) : null;
    if (agent === null) return;
    const prompt = questions(form), { messageID, id: call } = metadata?.tool || {}, route = `/api/session/${sessionID}/form/${id}`, at = nobodys ? this.place : "";
    if (!prompt) return this.note(id, `${nobodys ? `The MCP server ${metadata.server}` : "OpenCode"} asks for something that can only be answered at the computer.`);
    this.open({
      id, sid, call: messageID && !agent ? callOf(messageID, call) : undefined, prompt: { ...prompt, agent },
      accept: ({ choices }) => this.opencode.send("POST", `${route}/reply${at}`, { answer: answer(form, choices) }),
      clear: () => this.opencode.send("DELETE", route + at), // an MCP server's would stay open: OpenCode doesn't know whose turn it is for
    });
  }

  // Which session made the call that an MCP server's question is about. OpenCode doesn't know, and shows it in every terminal of that
  // folder. A phone sees only what belongs to this session, so there has to be a call to that server under way in it, or in a subagent.
  async caller(server) {
    for (const sid of await this.active()) if (calling(await this.opencode.get(`/api/session/${sid}/message?limit=20&order=desc`), server)) return sid;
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
    if (!ask || (this.halts.has(ask.sid) && !ask.answering)) return; // it falls with its turn: see fell()
    ask.close(how);
    if (!ask.answering) this.settle(ask, how);
  }

  settle(ask, how) {
    this.asks.delete(ask.prompt.id);
    this.share?.settled(ask.prompt.id, how, ask.call);
  }

  async answer(id, choice) {
    const ask = this.asks.get(id), { how } = choice;
    if (!ask || ask.answering || this.halts.has(ask.sid)) return;
    if (!["allowed", "answered", "denied"].includes(how)) return; // after "none" it stays open at the computer, and stop() sees to "stopped"
    const sent = how === "denied" ? this.halt(ask.sid, ask.refuse) : ask.accept(choice);
    ask.answering = sent.then(() => this.settle(ask, "applied"), async (e) => {
      // Either somebody at the computer was faster, or it didn't get through. If it is still open, the phone gets it again.
      this.settle(ask, e.status === 404 || e.status === 409 ? await Promise.race([ask.closed, sleep(1000, "computer")]) : "computer");
      await this.inTurn(() => this.prompts()).catch(() => {});
    });
    await ask.answering;
  }

  // Ends the turn of this session, or of a subagent, for a phone. Whatever else that one is asking for falls with it, so nothing else
  // decides about that until the end of the turn is heard of. Says whether there was a turn to stop.
  async halt(sid, stop) {
    this.halts.add(sid);
    if (sid === this.sid) this.halted = true;
    try {
      const { interrupted } = await stop();
      if (!interrupted) await this.inTurn(() => this.fell(sid)); // that was heard of already, or never will be
      return interrupted;
    } catch (e) {
      this.halts.delete(sid);
      if (sid === this.sid) this.halted = false;
      throw e;
    }
  }

  fell(sid) {
    const asks = this.halts.delete(sid) ? this.asksOf(sid).filter((a) => !a.answering) : [];
    for (const a of asks) this.settle(a, "stopped");
    (async () => { for (const a of asks) await a.clear().catch(() => {}); })();
  }

  // What Esc in the terminal does: the session's own turn ends, its subagents go on, and a message that was waiting gets its turn. One that
  // was queued for after the turn stays in the queue.
  async stop() {
    const interrupted = await this.halt(this.sid, () => this.opencode.send("POST", `${this.route}/interrupt?resume=true`));
    // If only its subagents are at work, there is nothing that OpenCode could stop, and nothing that it says. For a phone the turn ends here.
    if (!interrupted) await this.inTurn(async () => {
      if (!this.busy || this.running) return;
      this.stopped(await this.active());
      await this.rest();
    });
    return "now";
  }

  // ---- what a phone sends

  // OpenCode takes a message into its own queue when it is busy. The same id again is still the same message, so when there is
  // no answer it can be sent again. Whatever was decided before it comes first: a Deny leaves what is in the queue there.
  async message({ id, text, pictures }) {
    await Promise.all([...this.asks.values()].map((a) => a.answering));
    // What a phone is ending has to be over: OpenCode takes this for that turn otherwise, and now and then leaves it lying.
    for (const since = Date.now(); this.halted && this.running && Date.now() - since < 5000;) await sleep(20);
    for (let tries = 1, unsure = false; ; tries++) {
      try {
        return await this.opencode.send("POST", `${this.route}/prompt`, prompt(id, text, pictures));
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
