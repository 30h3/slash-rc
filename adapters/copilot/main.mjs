// slash-rc inside GitHub Copilot CLI: an extension, which is a process that Copilot starts when somebody types /slash-rc in a
// session (extensions/slash-rc/) and ends with it. It holds the connection to the daemon itself.
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Share } from "../../lib/harness/client.mjs";
import { readSession } from "../../lib/paths.mjs";
import { inATool } from "../../lib/person.mjs";
import { copilot } from "./install.mjs";
import { DECISIONS, filled, form, permission, plan } from "./prompts.mjs";
import { Conversation, PHONE } from "./records.mjs";

const HARNESS = { id: "copilot", app: "GitHub Copilot CLI", who: "Copilot" };
const TRIED = "1.0.129";
// Extensions are experimental, and so is all of this. If something is missing, /slash-rc says so and does nothing.
const NEEDS = ["eventLog.read", "metadata.isProcessing", "metadata.snapshot", "queue.pendingItems", "interruptMainTurn", "permissions.pendingRequests", "permissions.handlePendingPermissionRequest", "ui.handlePendingElicitation", "ui.handlePendingExitPlanMode", "mode.set"];
const MOST_ASKED = 3e6; // bytes of a request in one message to the daemon, which takes 4 MiB
const REFUSE_MS = 150; // for Autopilot to refuse something by itself, which takes it a few
const END_MS = 200; // for a refusal to end the turn, which takes it as long

const now = () => new Date().toISOString();

// Whether the person wants to see what the model thinks. Ctrl+T in Copilot's terminal is the switch, and writes it down at once. As
// long as nobody has touched it, the terminal has each thought in a line of its own, one click away.
function thinks() {
  try {
    const all = fs.readFileSync(path.join(copilot(), "settings.json"), "utf8").replace(/("(?:[^"\\]|\\.)*")|\/\/.*|\/\*[^]*?\*\//g, "$1"); // without the comments
    return !/"showReasoning"\s*:\s*false/.test(all);
  } catch { return true; }
}

export class Bridge {
  constructor(session, { env = process.env, pid = Number(env.COPILOT_EXTENSION_PARENT_PID) || process.ppid, countMs = 1000, ...line } = {}) {
    Object.assign(this, { session, rpc: session.rpc, env, pid, countMs, talk: null, waiting: new Map(), recount: null, ending: null, open: new Map(), early: [], over: false });
    this.share = new Share({ harness: HARNESS, sid: session.sessionId, cwd: process.cwd(), pid, can: { pictures: true } }, {
      conversation: () => this.talk.records,
      working: () => this.talk.working,
      prompts: () => [...this.open.values()].map((p) => p.card),
      message: (m) => this.message(m),
      answer: (id, a) => this.answer(id, a),
      stop: () => this.stop(),
      off: (why) => { if (!why.includes("/slash-rc")) this.show([`Remote control is off for this session: ${why}.`]).catch(() => {}); },
    }, line);
    session.on((e) => { this.early ? this.early.push(e) : this.hear(e); });
    this.ready = this.start();
    this.ready.catch(() => {}); // the command says it
  }

  // ---- the command

  async command(args = "") {
    try {
      const why = await this.refusal();
      if (why) return await this.show([why]);
      await this.ready.catch(() => (this.ready = this.start()));
      const { lines, qr } = await this.share.command(args);
      await this.show(lines, qr);
    } catch (e) {
      await this.show([/slash-rc/.test(e.message) ? e.message : `slash-rc: ${e.message}`]).catch(() => {});
    }
  }

  // For whoever sits at the terminal: Copilot neither keeps it nor gives it to the model.
  show(lines, qr) {
    return this.session.log([...lines, ...(qr ? [`\`\`\`\n${qr}\n\`\`\``] : [])].join("\n\n"), { ephemeral: true });
  }

  // Only a person's own typing may share a session. A model can put a command on a schedule, and Copilot then runs it as if it
  // had been typed; it can also start another Copilot in its shell. Where this can't tell, nothing is shared.
  async refusal() {
    const lacks = NEEDS.filter((name) => typeof name.split(".").reduce((o, k) => o?.[k], this.rpc) !== "function");
    if (lacks.length) return `This version of Copilot CLI doesn't have what slash-rc needs (${lacks.join(", ")}), so nothing is shared. slash-rc was tried with ${TRIED}.`;
    if (inATool(this.env)) return "An agent started this Copilot, so /slash-rc does nothing here. It works in one that you started yourself.";
    const scheduled = new Set();
    for (let cursor, more = true; more;) {
      const read = await this.rpc.eventLog.read({ types: ["command.queued", "command.completed"], max: 1000, ...(cursor ? { cursor } : {}) });
      for (const { type, data } of read.events) type === "command.completed" ? scheduled.delete(data.requestId) : data.scheduled && scheduled.add(data.requestId);
      more = read.hasMore && read.cursor !== cursor;
      cursor = read.cursor;
    }
    return scheduled.size ? "A schedule ran this /slash-rc, so it did nothing. Only a person can type it." : "";
  }

  // ---- what happens in the session

  async start() {
    await this.load(async (history, talk) => {
      for (const e of history) if (e.type.startsWith("permission.")) this.prompt(e, talk);
      const [{ items }, { workingDirectory, workspace }] = await Promise.all([this.rpc.permissions.pendingRequests(), this.rpc.metadata.snapshot()]);
      for (const id of this.open.keys()) if (!items.some((x) => x.requestId === id)) this.open.delete(id);
      this.share.about({ title: workspace?.name || "", ...(workingDirectory ? { cwd: workingDirectory } : {}) });
    });
    this.comeBack();
  }

  // The conversation as Copilot has it now, from its first message on. What happens meanwhile waits, and is taken once.
  async load(more = async () => {}) {
    this.early ||= [];
    let had = new Set();
    try {
      const sees = thinks(), history = await this.session.getEvents(), talk = new Conversation({ thinks: () => sees });
      for (const e of history) talk.take(e);
      if (!(await this.rpc.metadata.isProcessing()).processing && !(await this.agents()).length) talk.finish();
      await more(history, talk);
      had = new Set(history.map((e) => e.id));
      this.talk = Object.assign(talk, { put: (rec) => this.share.put(rec), turn: (is) => this.turned(is), again: () => this.retell(), thinks });
      if (talk.run) this.share.began ||= new Date(talk.run.at).toISOString(); // Copilot has started this again in the middle of a turn
    } finally {
      const { early } = this;
      this.early = null;
      // What came before the last event of the history is over, also what isn't in there: the pieces of a reply that it has whole.
      for (const e of early.slice(early.findLastIndex((x) => had.has(x.id)) + 1)) this.hear(e);
    }
  }

  // Copilot has only started this extension again (after /cd, or for another extension's sake). The session is the same, and so
  // is the process it runs in: it is still the one that a person shared.
  comeBack() {
    const was = readSession(this.session.sessionId);
    if (was?.harness?.id !== HARNESS.id || was.pid !== this.pid || !was.key) return;
    Object.assign(this.share, { key: was.key, shared: true });
    this.share.lost();
  }

  // The agents at work. The turn goes on as long, as Copilot's terminal has it too ("Waiting for background agents"). A command in the
  // background doesn't count: that may be a server.
  async agents() {
    try {
      return (await this.rpc.tasks.list()).tasks.filter((t) => t.type === "agent" && t.status === "running");
    } catch { return []; } // the turn then ends when the main agent rests
  }

  // Whether agents go on after the main one. Those that it waits for end with it.
  goOn(agents) { return agents.some((t) => !this.talk.tied(t.id)); }

  // The main agent has nothing more to do for now. If nothing else runs either, Copilot says that itself, right after this. In
  // Autopilot it takes the next step, until it says that this is over.
  async rests({ run } = this.talk) {
    if (!run?.landed && (await this.rpc.metadata.snapshot()).currentMode === "autopilot") return;
    if (!(await this.agents()).length && this.talk.run === run) this.talk.finish();
  }

  // A turn that was stopped is over, even if agents still work. When one is done it wakes the main one up, and that is a new turn.
  turned(is) {
    const { end } = this.talk;
    this.share.turn(is);
    if (is === "stopped" && !end.helpers) setTimeout(() => this.spared(end), this.countMs);
  }

  // At the computer Ctrl+C ends them too, and Esc twice doesn't.
  async spared(end) {
    if ((await this.agents()).length && !this.talk.working && this.talk.end === end) this.talk.add({ ...end, helpers: true });
  }

  hear(e) {
    const { type, data: d = {} } = e;
    try {
      this.talk.take(e);
      this.prompt(e, this.talk);
      if (type === "user.message") this.waiting.delete(d.messageId);
      if (type === "session.title_changed") this.share.about({ title: String(d.title || "") });
      if (type === "session.context_changed" && d.cwd) this.share.about({ cwd: d.cwd });
      if (type === "session.shutdown") this.over = true;
      if (/^(?:pending_messages\.modified|abort|assistant\.idle|session\.idle)$/.test(type)) this.count();
      if ((type === "assistant.idle" && !d.aborted) || type === "session.autopilot_stopped") this.rests().catch(() => {});
      if (type === "session.snapshot_rewind") this.load().then(() => this.retell()).catch(() => {});
    } catch { /* an event that has changed its shape costs no more than itself */ }
  }

  retell() {
    if (!this.share.shared) return;
    this.share.say({ t: "all", recs: this.talk.records });
    if (this.talk.working) this.share.turn("began");
  }

  // ---- messages and Stop

  async message({ id, text, pictures = [] }) {
    await this.ending; // what was written after a Stop or a Deny is about what comes next
    const attachments = pictures.map((p) => ({ type: "file", path: p.path }));
    const messageId = await this.session.send({ prompt: text, ...(attachments.length ? { attachments } : {}), mode: "immediate", clientTurnId: `${PHONE}${id}` });
    if (!this.talk.recs.has(messageId)) this.waiting.set(messageId, { id, text });
  }

  // Copilot drops what waits when something is refused, and a hook can turn a message away. Once nothing runs any more, a phone's
  // message that neither waits nor is in the conversation is lost, and the phone that sent it hears of it.
  count() {
    clearTimeout(this.recount);
    if (this.waiting.size) this.recount = setTimeout(() => this.missing().catch(() => {}), this.countMs);
  }

  async missing() {
    const [{ processing }, { items, steeringMessages }] = await Promise.all([this.rpc.metadata.isProcessing(), this.rpc.queue.pendingItems()]);
    if (processing) return; // counted again when that is over
    for (const [messageId, { id, text }] of [...this.waiting]) {
      if (items.some((x) => x.messageId === messageId) || steeringMessages.includes(text)) continue;
      this.waiting.delete(messageId);
      this.share.say({ t: "took", failed: [id] });
    }
  }

  // What was typed at the computer and waits.
  async typed() {
    const { items = [], steeringMessages = [] } = await this.rpc.queue.pendingItems().catch(() => ({}));
    const phones = [...this.waiting.values()].map((m) => m.text);
    return [...items.filter((x) => !this.waiting.has(x.messageId)).map((x) => x.displayText), ...steeringMessages.filter((t) => !phones.includes(t))];
  }

  stop() {
    const done = this.halt(this.ending);
    this.ending = done.catch(() => {});
    return done;
  }

  async halt(refused, { run } = this.talk) {
    await refused;
    if (!run || this.talk.run !== run) return "now"; // that was enough, and what runs by now is a new turn
    if ((await this.interrupt(run)) || this.talk.run !== run) return "now";
    this.talk.finish("stopped"); // the main agent only waited for the others
    if ((await this.rpc.metadata.snapshot()).currentMode !== "autopilot") return "now";
    await this.rpc.mode.set({ mode: "interactive" }); // nothing else keeps it from going on by itself after them
    this.talk.note(`mode-${Date.now()}`, now(), "Autopilot is off now. It would have gone on by itself.");
    return "now";
  }

  // What Esc twice does in the terminal: the main agent stops, those it sent off go on, and a message that waits gets its turn. Returns
  // whether the main one was at work.
  async interrupt(run) {
    const { talk } = this, agents = await this.agents(), awaited = agents.filter((t) => talk.waiting(t.id) === "main"); // with these end those that they wait for
    run.ending = { helpers: this.goOn(agents) };
    // It closes prompts and Copilot's own questions, but the terminal would keep two dialogs: a plan's, which can only be refused before,
    // and that of a server's form, which can be closed when nothing goes on after it any more.
    const open = [...this.open], forms = open.filter(([, p]) => p.card.server && p.card.ask === "question" && (!p.by || talk.tied(p.by)));
    for (const [, p] of open) if (p.card.ask === "plan") await p.reply({ how: "stopped" }).catch(() => {});
    const { interrupted } = await this.rpc.interruptMainTurn({ flushQueued: true });
    await Promise.all(awaited.map((t) => this.rpc.tasks.cancel({ id: t.id }).catch(() => {})));
    for (const [requestId, p] of forms) {
      this.closed(requestId, "stopped");
      await p.reply({ how: "stopped" }).catch(() => {});
    }
    return interrupted;
  }

  // ---- prompts: open here and in the terminal, where the first answer closes both

  prompt({ type, id, timestamp, agentId, data: d = {} }, talk) {
    const by = agentId || talk.behind(d.elicitationSource), agent = by ? talk.agents.get(by)?.name || "a subagent" : "";
    const { requestId } = d, { permissions, ui } = this.rpc;
    const fell = talk.run?.ending && "stopped"; // with the turn that a phone ends, and nobody at the computer did it
    switch (type) {
      case "permission.requested": {
        if (d.resolvedByHook) return;
        const call = d.promptRequest?.toolCallId;
        const { session, ...card } = permission(d, talk.asked(by, call), this.share.me.cwd);
        return this.ask(requestId, call, { ask: "permission", ...card, ...(session ? { rule: session.rule } : {}), agent, agentOnly: !!by && talk.waiting(by) !== "main" },
          ({ how }) => permissions.handlePendingPermissionRequest({ requestId, result: how === "allowed-session" ? session.result : DECISIONS[how] }),
          { by, wait: d.agentMode === "autopilot" ? REFUSE_MS : 0 });
      }
      case "permission.completed": {
        const [, yes, no, cut] = /^(approved)|^(denied-interactively)|^(cancelled)/.exec(d.result?.kind) || [];
        return this.closed(requestId, yes ? "allowed-computer" : no ? "denied-computer" : cut ? "stopped" : "computer");
      }
      case "exit_plan_mode.requested": {
        const p = plan(d);
        return p && this.ask(requestId, d.toolCallId, { ask: "plan", tool: "exit_plan_mode", input: p.input, notes: p.notes, agent },
          ({ how }) => ui.handlePendingExitPlanMode({ requestId, response: how === "allowed" ? { approved: true, selectedAction: p.action, autoApproveEdits: false } : { approved: false } }), { by });
      }
      case "exit_plan_mode.completed":
        return this.closed(requestId, d.approved ? "allowed-computer" : fell || "denied-computer");
      case "elicitation.requested": {
        const f = form(d);
        return f ? this.question(d, f, { by, agent }) : talk.note(id, timestamp, `${d.elicitationSource || "Copilot"} asks for something that can only be done at the computer: ${[d.message, d.url].filter(Boolean).join(" ")}`);
      }
      case "elicitation.completed":
        return this.closed(requestId, d.action === "accept" ? "answered-computer" : fell || "computer");
    }
  }

  // An answer that doesn't fit, such as a word for a number, is asked for again.
  question(d, f, { by, agent }, wrong = "", n = 1) {
    this.ask(d.requestId, d.toolCallId, { ask: "question", tool: "ask_user", server: d.elicitationSource || "", input: { questions: f.questions(wrong) }, agent }, ({ how, choices }) => {
      const { content, wrong: why } = how === "answered" ? filled(f, choices) : {};
      if (why) return this.question(d, f, { by, agent }, why, n + 1);
      return this.rpc.ui.handlePendingElicitation({ requestId: d.requestId, result: content ? { action: "accept", content } : { action: "cancel" } });
    }, { by, n });
  }

  // by: the id of the agent that asks, if it isn't the main one
  ask(requestId, call, card, reply, { by, n = 1, wait = 0 }) {
    const id = `${requestId}.${n}`, whole = JSON.stringify(card.input);
    // Nobody can allow one this long from a phone. The daemon says so there, if it gets less than it can take.
    if (Buffer.byteLength(whole) > MOST_ASKED) card.input = { input: whole.slice(0, MOST_ASKED / 8) };
    const p = { id, by, call: by ? undefined : call, reply: async (a) => reply(a), card: { ...card, id }, busy: false, over: "" };
    this.open.set(requestId, p);
    if (this.early) return; // said with all the rest
    if (wait) setTimeout(() => this.open.get(requestId) === p && this.share.ask(p.card), wait);
    else this.share.ask(p.card);
  }

  closed(requestId, how) {
    const p = this.open.get(requestId);
    if (!p) return;
    this.open.delete(requestId);
    p.over = how;
    if (!p.busy && !this.early) this.share.settled(p.id, how, p.call);
  }

  async answer(id, a) {
    const p = [...this.open.values()].find((x) => x.id === id);
    if (!p || a.how === "none") return; // closed by now, or left to the computer
    if (a.how !== "denied" && a.how !== "stopped") return this.pass(p, a);
    // A Stop closes these, and a message that waits then has its turn. It would close what agents ask as well, though, and that is to stay.
    const left = p.card.ask === "question" || (p.card.ask === "permission" && a.how === "stopped" && ![...this.open.values()].some((x) => x.by));
    if (left) return; // a question in any case: after a "cancel" from here Copilot would go on
    this.ending = Promise.allSettled([this.ending, this.refuse(p, a)]);
  }

  // Whether Copilot takes the answer.
  async pass(p, a) {
    p.busy = true;
    const took = await p.reply(a).catch(() => ({}));
    p.busy = false;
    if (!took) return this.share.settled(p.id, "applied"); // taken, and asked again
    this.share.settled(p.id, took.success || p.over === a.how ? "applied" : p.over || "computer", p.call);
    if (!took.success && !p.over) this.talk.note(`${p.id}-open`, now(), "Copilot didn't take this answer from a phone. The prompt is still open at the computer.");
    return took.success;
  }

  // Copilot ends the turn when something in it is refused, or the agent that asked. But it waits for the other calls of the same reply,
  // and those are ended here. It also drops what waits for its turn, as after Esc on the prompt.
  async refuse(p, a) {
    const { run } = this.talk, main = run && !p.by, [typed, agents] = await Promise.all([this.typed(), this.agents()]);
    if (main) run.ending = { helpers: this.goOn(agents) };
    if (!(await this.pass(p, a)) && p.over !== "stopped") { // answered at the computer a moment before, or still open there
      if (main) run.ending = null;
      return;
    }
    await sleep(END_MS);
    if (main && this.talk.run === run) await this.interrupt(run);
    if (!typed.length || this.talk.run === run) return;
    const left = await this.typed(), gone = typed.filter((t) => !left.includes(t));
    if (gone.length) this.talk.note(`${p.id}-dropped`, now(), `Copilot dropped what was typed at the computer and still waited: ${gone.map((t) => `“${t.slice(0, 200)}”`).join(", ")}`);
  }

  // ---- the end

  // Copilot ends its extensions with the session, but also to start them again. In the second case it still answers.
  async leave() {
    const stays = !this.over && (await Promise.race([this.rpc.metadata.isProcessing().then(() => true, () => false), sleep(300, false)]));
    stays ? this.share.hangUp() : this.share.end();
    await sleep(100); // for the last words to get through
  }
}

export async function run(joinSession) {
  if (typeof joinSession !== "function") return console.log("This part of slash-rc runs inside GitHub Copilot CLI, which starts it when you type /slash-rc there.");
  let bridge;
  const session = await joinSession({
    events: { streaming: true, includeSubAgentStreamingEvents: false },
    permissions: { onRequest: async () => ({ kind: "no-result" }) }, // leaves each prompt to the terminal; without this Copilot takes no answer from here
    interaction: { commands: [{ name: "slash-rc", description: "Follow and steer this session from your phone", handler: ({ args }) => bridge.command(args) }] },
  });
  bridge = new Bridge(session);
  let leaving;
  const leave = () => { leaving ||= bridge.leave().finally(() => process.exit(0)); };
  process.once("SIGTERM", leave);
  process.stdin.once("end", leave); // Copilot has gone without a word
}
