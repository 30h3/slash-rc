// A shared session in the ChatGPT app. Nobody else can join the Codex that runs in there, so there are three ways to it instead:
//
//   the session's file   says what happens, a moment after it did (rollout.mjs)
//   Codex's hooks        wait before each step for what this answers. That is a phone's part in it: a yes, a no, an answer to a question, and Stop
//   Codex's queue        takes a phone's messages, from a second Codex of ours that lives for a moment. The same one says what was there before
//
// What the phone sees is put together as for the terminal, by the class that this one builds on. Codex asks its hook first, and the app shows nothing
// before that has answered. So a prompt is in one place at a time: on the phone, until somebody uses the app.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { call } from "../../lib/local.mjs";
import { commandName } from "../../lib/paths.mjs";
import { exists, sameProcess } from "../../lib/process.mjs";
import { Tail } from "../../lib/tail.mjs";
import { clip } from "../../lib/transcript.mjs";
import { AppServer, codexHome } from "./app-server.mjs";
import { Rollout, answered, begins, head, questions, request, running } from "./rollout.mjs";
import { PAGE, Session } from "./session.mjs";
import { shown, thoughts, typed } from "./translate.mjs";

const HARNESS = { id: "codex", app: "ChatGPT", who: "Codex", command: "$slash-rc" };

const TIMES = {
  look: 1000, // how often it looks whether somebody uses the app, while a phone has a prompt
  still: 2000, // how long their hands have to rest then, until the app asks: its dialog would take what they type for an answer
  signs: 30e3, // how far apart two signs of somebody can be
  lost: 20e3, // how long slash-rc's daemon can be gone, as for an update, or hang, until the app asks what a phone was asked
  taken: 25e3, // how long an idle Codex can leave a message in its queue. It looks every ten seconds
  watch: 1000,
};

const ON = {}; // Codex goes on as if slash-rc weren't there: it asks in the app, if it has to ask
const ALLOW = { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } };
const DENIED = "The user denied this.", STOPPED = "The user has stopped this turn. Nothing more runs in it. End it now, without trying another way.";
const refusal = ({ hook_event_name: name }, why) => ({ hookSpecificOutput: { hookEventName: name, ...(name === "PermissionRequest" ? { decision: { behavior: "deny", message: why } } : { permissionDecision: "deny", permissionDecisionReason: why }) } });

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const same = (a, b) => { try { return fs.realpathSync(a) === fs.realpathSync(b); } catch { return false; } };

// A session's file, if it lies in one of these folders of Codex's, where nothing else writes. Whose it is, is in its name.
const own = (file, sid, dirs) => {
  try {
    const real = fs.realpathSync(file);
    return real.endsWith(`-${sid}.jsonl`) && dirs.some((dir) => real.startsWith(`${fs.realpathSync(dir)}${path.sep}`)) ? real : null;
  } catch { return null; }
};
const day = (t) => [t.getFullYear(), t.getMonth() + 1, t.getDate()].map((n) => String(n).padStart(2, "0")).join(path.sep);

// Why Codex doesn't run the two hooks that a phone's part in it needs. Both have to know it then, who sits at the computer and who holds the phone.
const HOOKS = {
  missing: () => `, because two of slash-rc's hooks aren't in Codex yet. This adds them: ${commandName()} install codex`,
  untrusted: () => " until you trust slash-rc's hooks, in Settings > Hooks.",
  late: () => ", because Codex has been running since before slash-rc's hooks were there. Quit the app, open it again and type $slash-rc once more.",
};
const stay = (app, why) => `Prompts, questions and Stop stay in ${app}${HOOKS[why]()}`;

export class AppSession extends Session {
  // app: the Codex that the app runs, { pid, born, program }. there(): whether the app is in front, and when somebody last touched this computer:
  // { front, at }, or null if it doesn't say. own(): a server of ours, for a moment. The last two are others in the tests. ended(rest): sharing
  // is over, and `rest` is what this still has to do.
  constructor({ app, there, own = () => AppServer.own(app.program), times, ended = () => {}, ...rest }) {
    super({ ...rest, harness: HARNESS, times: { ...TIMES, ...times }, ended: () => ended(Promise.race([this.back(), sleep(3000)]).catch(() => {})) });
    Object.assign(this, {
      app, there, own, moments: Promise.resolve(), // the last thing that a server of ours was started for
      tail: null, rollout: null, loading: false,
      agentsAt: new Map(), // the files of subagents, by thread: { tail, rollout }
      refused: new Set(), allowed: new Set(), // the turns for which nothing runs any more, and what a phone has allowed for this session
      never: new Set(), // the calls that were refused, by id: in an older file they come back like any other
      rests: false, restedAt: 0, // whether somebody stopped Codex in the app: it leaves its queue alone then. And when the last turn was over
      typedIn: null, // the turn whose beginning was the last line of $slash-rc
      looking: null, // see look()
      hooks: "", heardOne: false, asked: null, // see HOOKS. Whether one of them has come yet, and the turn in which one made it ask again
      guarding: false, silent: 0, // see guard(). And since when slash-rc's daemon hasn't answered
    });
  }

  // ---- what was said, and what is

  // Asks a server of our own, one thing after the other.
  moment(run) {
    const next = this.moments.then(async () => {
      const codex = this.own();
      try { await codex.hello(this.version); return await run(codex); } finally { codex.close(); }
    });
    this.moments = next.catch(() => {});
    return next;
  }

  // Reads the conversation so far, and follows its file from here on. Which that is, Codex says, and not a hook: a command of the model's could say
  // what a hook says, and have written a file of its own.
  async join() {
    const early = [];
    let hear = (...m) => early.push(m), again = false, rollout, runs;
    const { turns, thread, config, hooks } = await this.moment(async (codex) => {
      const { thread } = await codex.call("thread/read", { threadId: this.sid }), file = thread.path, cwd = thread.cwd || this.cwd;
      rollout = new Rollout(this.sid, (...m) => hear(...m), { old: head(file).history_mode !== "paginated" });
      this.tail?.stop();
      Object.assign(this, { file, cwd, rollout, loading: true });
      this.tail = new Tail(file, { build: () => rollout, backlogBytes: 0, onRewrite: () => { if (again) this.moved(); again = true; } }).start();
      runs = rollout.turn = running(file);
      return {
        thread,
        turns: await this.pages(codex, await codex.call("thread/turns/list", { threadId: this.sid, ...PAGE })),
        config: (await codex.call("config/read", { cwd })).config,
        hooks: await this.hooked(codex),
      };
    }).catch((e) => { if (rollout && this.rollout === rollout) this.loading = false; throw e; });
    if (this.rollout !== rollout) return; // it has moved on
    this.share.about({ title: thread.name || "", cwd: this.cwd });
    this.see = thoughts(config);
    if (hooks || this.hooks !== "late") this.hooks = hooks;
    for (const t of turns) if (t.id === runs) t.status = "inProgress"; // in the app, which another server doesn't know
    await this.recall(turns.flatMap((t) => t.items));
    this.recs.clear();
    this.read(turns.reverse());
    if (this.hooks) this.note(stay("the ChatGPT app", this.hooks));
    this.loading = false;
    hear = (...m) => { try { this.heard(...m); } catch { /* not one we know: Codex may have changed, and the rest still counts */ } };
    for (const m of early) hear(...m);
    if (!this.helpers.size || this.turn || this.last) return;
    this.last = "done"; // the main one is, but not its subagents
    this.share.turn("began");
  }

  // Somebody who goes back to an earlier point in the app gets a new file.
  async look() {
    const { thread } = await this.moment((codex) => codex.call("thread/read", { threadId: this.sid }));
    if (!same(thread.path, this.file)) await this.moved();
  }

  moved() {
    const tell = () => {
      this.share.all();
      if (this.turn || this.last) this.share.turn("began"); // the daemon takes it that nothing runs, until it hears otherwise
    };
    return this.join().then(tell, () => this.note("slash-rc can't read this session's file any more. Type $slash-rc in the ChatGPT app again."));
  }

  put(rec) {
    if (this.loading) this.recs.set(rec.id, rec);
    else super.put(rec);
  }

  heard(method, p) {
    const mine = p.threadId === this.sid;
    if (method === "call/over") return mine && this.returned(p);
    if (method === "turn/started" && mine) this.rests = false;
    if (method === "turn/completed" && mine) {
      Object.assign(this, { rests: p.turn.status === "interrupted", restedAt: Date.now() });
      if (this.refused.has(p.turn.id) && p.turn.status === "completed") p.turn.status = "interrupted"; // see interrupt()
    }
    super.heard(method, p);
    if (method === "turn/completed" && !mine) super.heard("thread/status/changed", { threadId: p.threadId, status: { type: "idle" } });
    if (method === "item/completed" && mine) this.unhooked(p.item);
    // A line of $slash-rc is taken out before it becomes a message. So somebody typed another one, and a command of the model's has said that it was this.
    if (method === "item/completed" && mine && p.turnId === this.typedIn && p.item.type === "userMessage" && typed(p.item.content.at(-1)?.text) === null) this.end("nobody typed $slash-rc");
  }

  // How it is with the two hooks, by Codex's list of them: see HOOKS.
  async hooked(codex) {
    const { data } = await codex.call("hooks/list", { cwds: [this.cwd] }), all = data.flatMap((d) => d.hooks).filter((h) => h.command?.includes("/adapters/codex/hook.sh"));
    const two = ["preToolUse", "permissionRequest"].map((event) => all.find((h) => h.eventName === event));
    return two.some((h) => !h) ? "missing" : two.some((h) => !h.enabled || !["trusted", "managed"].includes(h.trustStatus)) ? "untrusted" : "";
  }

  // Asks again if Codex didn't run them. Once somebody has trusted them in the app, it does, also in a session that is open. came: one of them is here.
  async again(came = false) {
    if (!this.hooks || (this.hooks === "late" && !came)) return;
    const hooks = await this.moment((codex) => this.hooked(codex)).catch(() => this.hooks);
    if (hooks === this.hooks) return;
    this.hooks = hooks;
    this.note(hooks ? stay("the ChatGPT app", hooks) : "Prompts open on the phone first now, and Stop works.");
  }

  // They can be there and trusted while Codex, which was running already, doesn't know them yet. A Stop has done nothing then.
  unhooked({ type, source }) {
    if (this.heardOne || this.hooks || !this.share.shared || !["commandExecution", "fileChange"].includes(type) || source === "user_shell") return;
    this.hooks = "late";
    this.refused.clear();
    this.note(stay("the ChatGPT app", this.hooks));
  }

  // Subagents have files of their own. What they do there stays out of this conversation, but it isn't done before they are.
  take(item, over, turn, thread) {
    if (over && this.never.has(item.id)) item.status = "declined";
    super.take(item, over, turn, thread);
    if (item.type === "subAgentActivity" && item.kind === "started") this.along(item.agentThreadId);
  }

  // said: the file that a hook names. A command of the model's can say what a hook says, and what else a command wants is in there (wantsMore).
  along(agent, said) {
    if (this.agentsAt.has(agent)) return;
    const here = path.dirname(this.file), all = path.join(codexHome(), "sessions");
    let file = own(said, agent, [here, all]);
    for (const dir of file ? [] : new Set([here, path.join(all, day(new Date()))])) {
      try { file ||= fs.readdirSync(dir).filter((f) => f.endsWith(`-${agent}.jsonl`)).map((f) => path.join(dir, f))[0]; } catch { /* there is none yet */ }
    }
    if (!file) return;
    const rollout = new Rollout(agent, (...m) => { try { this.heard(...m); } catch { /* see join() */ } });
    this.agentsAt.set(agent, { rollout, tail: new Tail(file, { build: () => rollout }) });
    this.agentsAt.get(agent).tail.start({ pollMs: this.times.look });
  }

  // What stays running when a turn was stopped. The app shows it and can end it; a phone can't.
  left(item) {
    const what = clip(shown(item.command), 200);
    this.put({ kind: "note", id: `on-${item.id}`, text: item.unsure ? `The ChatGPT app had asked about this command. If somebody allowed it, it goes on in the background: ${what}` : `Codex leaves this running in the background: ${what}` });
  }

  offer() {
    this.note("The ChatGPT app asks whether to go ahead with this plan. Only somebody there can say yes. A message from here goes on planning.");
  }

  // ---- what Codex's hooks ask

  // One of them, which waits for step.answer(). step.event: what Codex told it.
  hook(step) {
    const { hook_event_name: name, agent_id: agent, transcript_path: file } = step.event;
    if (agent) this.along(agent, file);
    else if (file && !same(file, this.file)) this.looking ??= this.look().catch(() => {}).finally(() => { this.looking = null; });
    this.tail.read(); // what led to this has been written down by now
    this.agentsAt.get(agent)?.tail.read();
    if (name !== "PreToolUse" && name !== "PermissionRequest") return step.answer(ON);
    this.heardOne = true;
    if (this.hooks && this.asked !== step.event.turn_id) {
      this.asked = step.event.turn_id;
      this.again(true);
    }
    step.root = agent ? this.agentsAt.get(agent)?.rollout.root : step.event.turn_id;
    if (!this.refused.has(step.event.turn_id) && !this.refused.has(step.root)) return name === "PreToolUse" ? this.before(step) : this.permission(step);
    this.never.add(step.event.tool_use_id);
    return step.answer(refusal(step.event, STOPPED));
  }

  // Every call comes by here before it runs. The file has it only once it is over.
  before(step) {
    const { event: e } = step;
    if (e.tool_name === "request_user_input") return this.lend(step, questions(e));
    step.answer(ON);
    const item = begins(e);
    if (item) this.heard("item/started", { threadId: e.agent_id || this.sid, turnId: e.turn_id, item });
  }

  permission(step) {
    const { event: e } = step, rollout = this.agentsAt.get(e.agent_id)?.rollout || this.rollout;
    if (rollout.reviewer !== "user") return step.answer(ON); // Codex asks a model first, as this person has it set
    const { app, ask, key } = request(e, rollout.wantsMore);
    if (app) this.note(`Codex asks in the ChatGPT app for ${clip(app, 300)}\nThat can only be answered there.`);
    if (app) return step.answer(ON);
    if (key && this.allowed.has(key)) return step.answer(ALLOW);
    this.lend(step, ask, key);
  }

  // The phone has it from here on, and the app shows nothing.
  lend(step, what, key) {
    const { event: e } = step, agent = e.agent_id, thread = agent || this.sid;
    const same = (i) => i.thread === thread && i.status === "inProgress" && (i.type === "commandExecution" ? e.tool_name === "Bash" && i.command === e.tool_input.command : i.tool === e.tool_name);
    const item = e.tool_use_id || [...this.items.values()].filter(same).at(-1)?.id; // the hook that asks for a yes doesn't say which call it is about
    const ask = { id: crypto.randomUUID(), ...what, alone: true, ...(agent ? { agent: this.agents.get(agent) || "subagent", agentOnly: true } : {}) };
    const own = !agent && ask.ask === "question" ? { kind: "tool", id: item, ts: new Date().toISOString(), name: ask.tool, input: ask.input, state: "running" } : null;
    if (!agent) this.begin(e.turn_id);
    this.asks.set(ask.id, { ask, key, step, item, own, call: agent ? undefined : item, params: { threadId: thread, turnId: e.turn_id }, said: null, chosen: null });
    if (own) this.put(own);
    this.share.ask(ask);
    this.guard();
  }

  get lent() {
    return [...this.asks.values()].filter((a) => a.step && !a.left && !a.said);
  }

  // Somebody chose on a phone.
  answer(id, chosen) {
    const a = this.asks.get(id), { how } = chosen;
    if (!a || a.said || a.left || a.step.over) return; // the app was first, and the phone hears of that instead
    if (how === "none") return this.toApp(a);
    const { event: e } = a.step, no = how === "denied" || how === "stopped";
    Object.assign(a, { said: how, chosen });
    if (how === "allowed-session" && a.key) this.allowed.add(a.key);
    a.step.answer(how === "answered" ? refusal(e, answered(e.tool_input.questions, chosen.answers)) : no ? refusal(e, how === "denied" ? DENIED : STOPPED) : ALLOW);
    this.close(id, "applied");
    if (!no) return;
    this.declined(a);
    this.refuse(e.turn_id);
  }

  // The app asks now. What comes of it shows in the file.
  toApp(a) {
    if (a.said || a.left) return;
    Object.assign(a, { left: true, timer: true }); // as if Codex had closed it and the call were still to show how: see settle()
    this.share.settled(a.ask.id, "expired");
    a.step.answer(ON);
  }

  // Whether what a phone was asked stays there: while somebody would hear of it, and until somebody uses the app. One sign of that and then none is
  // nobody, as when somebody bumps into the desk.
  async guard() {
    if (this.guarding) return;
    this.guarding = true;
    const { look, still, signs: apart, lost } = this.times;
    for (let last = null, signs = []; this.lent.length; await sleep(look)) {
      const [now, hears] = await Promise.all([this.there(), this.hears()]), at = Date.now();
      this.silent = hears === null || (this.silent && !hears) ? this.silent || at : 0; // when the daemon is back, phones need a moment as well
      if (now?.front && last !== null && now.at > last + 500) signs.push(now.at); // the computer says it in whole milliseconds, more or less
      last = now && Math.max(last ?? 0, now.at);
      signs = signs.filter((t) => t > at - apart);
      const somebody = signs.at(-1) - signs[0] >= 1000 && at - now.at > still;
      if (!now || somebody || (hears === false && !this.silent) || (this.silent && at - this.silent > lost)) for (const a of this.lent) this.toApp(a);
    }
    this.guarding = false;
  }

  // Whether anybody would hear of a prompt on a phone now. null if slash-rc's daemon doesn't answer.
  hears() {
    return call("GET", "/local/status", undefined, { sock: this.share.sock }).then(({ sessions }) => sessions.find((s) => s.sid === this.sid)?.hears ?? true, () => null);
  }

  // Codex has ended a hook that waited: because its turn is over, which the file says in a moment, or because its time was up. Then the app asks.
  dropped(step) {
    const a = this.lent.find((x) => x.step === step);
    if (a) setTimeout(() => this.toApp(a), this.times.settle);
  }

  // A call has come back. That closes what the app asked about it, if nothing else in the file has.
  returned({ id, name }) {
    for (const [key, a] of this.asks) if (a.left && a.item === id) this.close(key, a.ask.ask === "question" ? "answered-computer" : "computer");
    if (name !== "exec" || !this.rollout.old) return;
    for (const i of [...this.items.values()]) if (i.thread === this.sid && i.id.startsWith("exec-")) this.take({ ...i, status: "completed" }, true, i.turn); // what a script did, in an older file
  }

  // A turn is over, and what it asked with it. What a phone was still asked about has never run. Of what the app asked, the file doesn't say.
  fell(turn) {
    for (const [key, a] of this.asks) {
      if (a.params?.turnId !== turn.id) continue;
      this.close(key, a.left ? "computer" : "stopped");
      if (!a.left) this.declined(a);
      else if (this.items.has(a.item)) this.items.get(a.item).unsure = true;
    }
    for (const i of this.items.values()) if (i.turn === turn.id && i.thread !== this.sid && i.type !== "commandExecution") this.items.delete(i.id);
  }

  // The call that was refused gets no end in the file.
  declined({ item, params: { turnId } }) {
    const call = this.items.get(item);
    this.never.add(item);
    if (call) this.take({ ...call, status: "declined" }, true, turnId, call.thread);
  }

  // Nothing runs in that turn any more, nor in a subagent that works for it. A hook can't end a turn, but then Codex's model comes to an end by itself.
  refuse(turnId) {
    this.refused.add(turnId);
    for (const a of this.lent.filter((x) => x.params.turnId === turnId || x.step.root === turnId)) {
      a.step.answer(refusal(a.step.event, STOPPED));
      this.close(a.ask.id, "stopped");
      this.declined(a);
    }
  }

  interrupt(threadId, turnId) {
    this.refuse(turnId);
  }

  // As after Escape in the terminal, a message that was waiting is back with the person.
  async stop() {
    await this.again();
    if (this.hooks) return "no"; // Codex wouldn't hear of it
    const runs = this.latest || this.helpers.size;
    this.back().catch(() => {});
    if (!this.latest) for (const agent of this.helpers) this.refuse(this.agentsAt.get(agent)?.rollout.root);
    await super.stop();
    return runs ? "next" : "now";
  }

  // ---- what a phone sends

  // Codex takes it when the turn that runs is over, or within ten seconds.
  async message(m) {
    const { id } = m, say = this.worded(m);
    if (this.rests) {
      this.note("Somebody stopped Codex in the ChatGPT app. It takes messages from here again once something was typed there.");
      throw new Error("Codex's queue rests");
    }
    let asked = false;
    this.missed = 0;
    this.sent.set(id, { at: Date.now() });
    const { queuedSubmission } = await this.moment((codex) => { asked = true; return codex.call("thread/queue/add", say); }).catch((e) => {
      if (asked && !e.refused) return new Promise(() => {}); // it may have arrived all the same. The phone says so after a while, and a person decides
      this.sent.delete(id);
      throw e;
    });
    if (this.sent.has(id)) this.sent.set(id, { queuedSubmission, at: Date.now() }); // or else it's in the conversation already
  }

  // Takes back what Codex hasn't read yet. Resolves with how many messages that were.
  async back(which = () => true) {
    const waits = [...this.sent].filter(([, m]) => m.queuedSubmission && !m.back && which(m));
    if (!waits.length) return 0;
    for (const [, m] of waits) m.back = true; // it's on its way
    let n = 0;
    await this.moment(async (codex) => {
      for (const [id, m] of waits) {
        const { deleted } = await codex.call("thread/queue/delete", { threadId: this.sid, queuedSubmissionId: m.queuedSubmission.id });
        if (deleted) n++, this.drop(id); // or else Codex was quicker, and it shows in the conversation
      }
    }).finally(() => { for (const [, m] of waits) m.back = false; });
    return n;
  }

  unqueue() {
    if (this.rests) this.back().catch(() => {});
  }

  // ---- how long it lasts

  // What a person typed at the computer, and the answer to it. turn: the one that began with it.
  async command(text, turn = null) {
    this.typedIn = turn;
    const said = await this.share.command(text).catch((e) => ({ lines: [`slash-rc: ${e.message}`] }));
    if (!this.share.shared || !/^Remote control is (?:already )?on/.test(said.lines[0])) return said;
    await this.again();
    return { ...said, lines: [said.lines[0], this.hooks ? stay("this app", this.hooks) : "Prompts open on your phone first. As soon as you use this app, they open here.", ...said.lines.slice(1)] };
  }

  watch() {
    let n = 0, away = 0;
    this.watcher ??= setInterval(async () => {
      const { watch, taken } = this.times, { pid, born } = this.app;
      if (!exists(pid) || (++n % 60 === 0 && !(await sameProcess(pid, born)))) return this.end("the ChatGPT app was closed");
      away = this.share.socket ? 0 : away + watch;
      if (away > 15 * 60e3) return this.end("slash-rc was stopped");
      const late = this.latest ? 0 : await this.back((m) => Date.now() - Math.max(m.at, this.restedAt) > taken).catch(() => 0);
      if (late) this.note("Codex didn't take that message from its queue, so it is back here. It does when the session is open in the ChatGPT app.");
    }, this.times.watch);
  }

  end(why) {
    if (this.over) return;
    for (const a of this.lent) this.toApp(a);
    for (const { tail } of [this, ...this.agentsAt.values()]) tail?.stop();
    super.end(why);
  }
}
