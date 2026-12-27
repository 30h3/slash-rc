// Permission prompts, questions and Stop: the first valid answer wins, once, and nothing but a person's answer allows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Daemon, sleep, until } from "./support/daemon.mjs";
import { launched, prompt, refused, result, stopped, turn, use, user } from "./support/transcripts.mjs";

// Asks as the hook does; `shown` is what a phone should see of it.
const hook = (s, tool, input, more) => Object.assign(s.ask(tool, input, more), { shown: input });
const RULE = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test" }], behavior: "allow", destination: "localSettings" }];
const started = (id, name, input) => ({ type: "call-started", toolUseId: id, name, input });

let d, s, a, b;
test.before(async () => {
  d = await Daemon.start();
  s = await d.session("atlas", { lines: [user(1, "Run the tests")] });
  a = await d.phone("A");
  b = await d.phone("B");
  await a.open("atlas");
  await b.open("atlas");
});
test.after(() => d.stop());

// The open prompt a hook just asked, on this phone.
const open = (p, h) => until(() => p.asks().find((r) => JSON.stringify(r.input ?? r.cut) === JSON.stringify(h.shown)), "the prompt");
const closed = (p, id) => until(() => { const r = p.view.recs.get(id); return (!r || r.state === "done") && (r || {}); }, "the prompt to close");

test("allow: one answer, seen by the other phone at once, and confirmed by the session", async () => {
  const input = { command: "npm test", description: "Run the tests" };
  const h = hook(s, "Bash", input, { permission_suggestions: RULE });
  const ask = await open(a, h);
  await open(b, h);
  assert.deepEqual(ask.input, input);
  assert.equal(ask.rule, "Bash(npm test)");
  assert.equal(ask.cwd, "/work/atlas");
  assert.equal(a.sessions.get("atlas").state, "waiting");

  const both = await Promise.allSettled([a.answer(ask, { decision: "allow" }), b.answer(ask, { decision: "deny" })]);
  assert.equal(both.filter((r) => r.status === "fulfilled").length, 1, "one of two simultaneous answers counts");
  const lost = both.find((r) => r.status === "rejected").reason;
  assert.equal(lost.code, "resolved");
  const { decision } = await h.answer;
  const how = both[0].status === "fulfilled" ? "allowed" : "denied";
  assert.equal(decision.behavior, how === "allowed" ? "allow" : "deny");
  for (const p of [a, b]) assert.equal((await closed(p, ask.id)).how, how);
  await assert.rejects(a.answer(ask, { decision: "allow" }), (e) => e.code === "resolved", "and it can't be answered again");
});

test("allow, then the session shows the call ran: confirmed, and shown with the call", async () => {
  const input = { command: "npm run build" };
  const h = hook(s, "Bash", input);
  const ask = await open(a, h);
  await a.answer(ask, { decision: "allow" });
  assert.deepEqual(await h.answer, { decision: { behavior: "allow" } });
  assert.equal((await closed(b, ask.id)).sure, false);
  s.write(use(20, "m20", "toolu_20", "Bash", input), result(21, "toolu_20", "built"));
  await until(() => b.view.recs.get(ask.id)?.sure, "the confirmation");
  await until(() => b.view.recs.get("toolu_20")?.decided, "the call to say who allowed it");
  assert.deepEqual(b.view.recs.get("toolu_20").decided, { how: "allowed", by: "A" });
});

test("deny ends the turn, as No does at the computer, and what was open beside it falls with it", async () => {
  const input = { command: "rm -rf build" }, state = () => b.sessions.get("atlas").state;
  s.write(prompt(30, "deny-1", "Clean up"), use(31, "m31", "toolu_31", "Bash", input), use(32, "m31", "toolu_32", "Bash", { command: "ls" }));
  await until(() => state() === "working", "the turn");
  const h = hook(s, "Bash", input), beside = hook(s, "Bash", { command: "ls" });
  const ask = await open(a, h), other = await open(a, beside);
  await a.answer(ask, { decision: "deny" });
  assert.deepEqual(await h.answer, { decision: { behavior: "deny", message: "Denied from the phone.", interrupt: true } });
  beside.cancel();
  assert.equal((await closed(b, other.id)).how, "stopped", "nobody at the computer did that");
  // Claude Code writes that down in its own words, the same as for a No at the computer.
  s.write(refused(33, "toolu_31"), refused(34, "toolu_32"), stopped(35, "deny-1"));
  await until(() => b.view.recs.get(ask.id)?.sure, "the confirmation");
  assert.deepEqual([b.view.recs.get(ask.id).how, b.view.recs.get("toolu_31").decided], ["denied", { how: "denied", by: "A" }]);
  await until(() => state() === "idle", "Claude to wait for what to do instead");
});

test("the computer allowed it before the phone's Deny arrived: the phone is told so", async () => {
  const input = { command: "make" };
  const h = hook(s, "Bash", input), ask = await open(a, h);
  await a.answer(ask, { decision: "deny" });
  s.write(use(36, "m36", "toolu_36", "Bash", input), result(37, "toolu_36", "built"));
  await until(() => b.view.recs.get(ask.id)?.sure, "the correction");
  assert.equal(b.view.recs.get(ask.id).how, "allowed-computer");
  s.write(turn(38));
});

test("two subagents that ask for the same: what is heard of one says nothing about the other", async () => {
  const input = { command: "npm run lint" }, asks = [];
  for (const id of ["a1", "a2"]) {
    const h = hook(s, "Bash", input, { agent_id: id, agent_type: "Explore" });
    asks.push({ h, ask: await until(() => a.asks().find((r) => r.input?.command === input.command && !asks.some((x) => x.ask.id === r.id)), "the prompt") });
  }
  await a.answer(asks[0].ask, { decision: "allow" });
  await a.answer(asks[1].ask, { decision: "deny" });
  assert.deepEqual([(await asks[0].h.answer).decision.behavior, (await asks[1].h.answer).decision.behavior], ["allow", "deny"]);
  await s.event("tooldone", { id: "toolu_a1", tool: "Bash", input, agent: "a1", ok: true });
  await until(() => a.view.recs.get(asks[0].ask.id)?.sure, "the confirmation");
  const how = (n) => a.view.recs.get(asks[n].ask.id).how;
  assert.deepEqual([how(0), how(1)], ["allowed", "denied"]);
});

test("allowing for the session adds the shown rule for this session only", async () => {
  const h = hook(s, "Bash", { command: "npm test" }, { permission_suggestions: [...RULE, { type: "setMode", mode: "bypassPermissions", destination: "session" }, { type: "addDirectories", directories: ["/"], destination: "session" }] });
  await a.answer(await open(a, h), { decision: "session" });
  assert.deepEqual((await h.answer).decision, { behavior: "allow", updatedPermissions: [{ type: "addRules", rules: RULE[0].rules, behavior: "allow", destination: "session" }] });

  const plain = hook(s, "Bash", { command: "ls" });
  const ask = await open(a, plain);
  await assert.rejects(a.answer(ask, { decision: "session" }), (e) => e.status === 400, "no rule was offered, so there is none to add");
  await a.answer(ask, { decision: "deny" });
  await plain.answer;
});

test("a rule too long to show in full isn't offered", async () => {
  const long = [{ ...RULE[0], rules: Array.from({ length: 100 }, (_, i) => ({ toolName: "Bash", ruleContent: `a rather long command number ${i}` })) }];
  const h = hook(s, "Bash", { command: "many rules" }, { permission_suggestions: long });
  const ask = await open(a, h);
  assert.equal(ask.rule, undefined);
  await assert.rejects(a.answer(ask, { decision: "session" }), (e) => e.status === 400);
  await a.answer(ask, { decision: "allow" });
  assert.deepEqual(await h.answer, { decision: { behavior: "allow" } });
});

test("answered at the computer first: every phone closes, and a late answer changes nothing", async () => {
  const input = { command: "git push" };
  const h = hook(s, "Bash", input);
  const ask = await open(a, h);
  s.write(started("toolu_30", "Bash", input));
  assert.equal((await closed(a, ask.id)).how, "allowed-computer");
  assert.equal((await closed(b, ask.id)).how, "allowed-computer");
  assert.deepEqual(await h.answer, {}, "the hook gives no decision of its own");
  await assert.rejects(a.answer(ask, { decision: "deny" }), (e) => e.code === "resolved" && e.data.how === "allowed-computer");
});

test("a phone's answer that arrived second is corrected, not claimed", async () => {
  const input = { command: "git status" };
  const h = hook(s, "Bash", input);
  const ask = await open(a, h);
  await a.answer(ask, { decision: "allow" });
  await h.answer;
  s.write(use(40, "m40", "toolu_40", "Bash", input), result(41, "toolu_40", "The user doesn't want to proceed with this tool use.", true));
  const seen = await until(() => a.view.recs.get(ask.id)?.sure && a.view.recs.get(ask.id), "the correction");
  assert.equal(seen.how, "denied-computer");
  assert.equal(seen.by, undefined);
});

test("two identical prompts: evidence for one closes one", async () => {
  const input = { command: "make" };
  const one = hook(s, "Bash", input);
  const two = hook(s, "Bash", input);
  await until(() => a.asks().length === 2, "both prompts");
  s.write(started("toolu_50", "Bash", input));
  await until(() => a.asks().length === 1, "one to close");
  await sleep(100);
  assert.equal(a.asks().length, 1);
  await a.answer(a.asks()[0], { decision: "deny" });
  const answers = await Promise.all([one.answer, two.answer]);
  assert.deepEqual(answers.map((r) => r.decision?.behavior || "none").sort(), ["deny", "none"]);
});

test("a question: every part needs an answer; the original questions go back with it", async () => {
  const questions = [
    { question: "Which test runner?", header: "Runner", options: [{ label: "node:test" }, { label: "Vitest" }], multiSelect: false },
    { question: "Which checks?", header: "Checks", options: [{ label: "Lint" }, { label: "Types" }], multiSelect: true },
  ];
  const h = hook(s, "AskUserQuestion", { questions });
  const ask = await open(a, h);
  assert.equal(ask.ask, "question");
  const { since, ...waits } = a.sessions.get("atlas").waits;
  assert.deepEqual([waits, Math.abs(Date.now() - since) < 5e3], [{ ask: "question", text: "Which test runner?", code: false, count: 1 }, true], "the list of sessions says what waits");
  const both = { picked: [1, 0] };
  for (const [choices, why] of [
    [undefined, "nothing"], [[{ picked: [1] }], "one of two"], [[{ picked: [0] }, { picked: [] }], "an empty one"], [[{ picked: [0] }, { other: "  " }], "blank words"],
    [[{ picked: [0, 1] }, both], "two where one is asked for"], [[{ picked: [2] }, both], "an option that isn't there"], [[{ picked: [0] }, { picked: [0, 0] }], "one twice"],
    [[{ picked: ["0"] }, both], "a number in words"], [[{ picked: [0] }, both, both], "one too many"], [[null, both], "no answer at all"], [[{ picked: [0], other: "Mocha" }, both], "words beside the one that is chosen"],
  ]) await assert.rejects(a.answer(ask, { choices }), (e) => e.status === 400, why);
  await assert.rejects(a.answer(ask, { decision: "allow" }), (e) => e.status === 400, "a bare allow isn't an answer");
  await a.answer(ask, { choices: [{ picked: [0] }, { ...both, other: " and spelling " }] });
  assert.deepEqual(await h.answer, { decision: { behavior: "allow", updatedInput: { questions, answers: { "Which test runner?": "node:test", "Which checks?": "Lint, Types, and spelling" } } } });
});

test("an answer in one's own words can be as long as a message, and counts whatever the transcript shows of it", async () => {
  const questions = ["What happened?", "What did you expect?"].map((question) => ({ question, options: [{ label: "Nothing" }, { label: "Something" }], multiSelect: false }));
  const h = hook(s, "AskUserQuestion", { questions }), ask = await open(a, h), most = "It says so. ".repeat(2000).slice(0, 19999), after = [{ other: "It works" }];
  await assert.rejects(a.answer(ask, { choices: [{ other: `${most}!!` }, ...after] }), (e) => e.code === "long" && e.message === "That answer is too long (20,000 characters at most).");
  await a.answer(ask, { choices: [{ other: ` ${most}!\n` }, ...after] });
  const answers = { "What happened?": `${most}!`, "What did you expect?": "It works" };
  assert.deepEqual(await h.answer, { decision: { behavior: "allow", updatedInput: { questions, answers } } });
  // Older versions don't write down who answered.
  s.write(use(60, "m60", "toolu_60", "AskUserQuestion", { questions }), { ...result(61, "toolu_60", `The user answered: ${Object.entries(answers).map(([q, v]) => `"${q}"="${v}"`).join(", ")}.`), toolUseResult: { questions, answers } });
  assert.equal((await until(() => a.view.recs.get(ask.id)?.sure && a.view.recs.get(ask.id), "the confirmation")).how, "answered");
  // And if somebody at the computer was first, with an answer that begins the same.
  const again = hook(s, "AskUserQuestion", { questions: questions.slice(1) }), other = await open(a, again);
  await a.answer(other, { choices: [{ other: "It works" }] });
  await again.answer;
  s.write(use(62, "m62", "toolu_62", "AskUserQuestion", { questions: questions.slice(1) }), { ...result(63, "toolu_62", `The user answered: "What did you expect?"="It works, at last".`), toolUseResult: { questions: questions.slice(1), answers: { "What did you expect?": "It works, at last" } } });
  assert.equal((await until(() => a.view.recs.get(other.id)?.sure && a.view.recs.get(other.id), "the correction")).how, "answered-computer");
});

test("left for the computer, cancelled, or expired: closed everywhere with no decision", async (t) => {
  const left = hook(s, "Bash", { command: "one" });
  const first = await open(a, left);
  await a.answer(first, { decision: "leave" });
  assert.deepEqual(await left.answer, {});
  assert.equal((await closed(b, first.id)).how, "left");

  const cancelled = hook(s, "Bash", { command: "two" });
  const second = await open(a, cancelled);
  cancelled.cancel();
  assert.equal((await closed(a, second.id)).how, "computer");
  await assert.rejects(a.answer(second, { decision: "allow" }), (e) => e.code === "resolved");

  const quick = await Daemon.start({ permissionTimeoutSec: 0.4, questionTimeoutSec: 0.4 });
  t.after(() => quick.stop());
  const qs = await quick.session("quick");
  const p = await quick.phone();
  await p.open("quick");
  const h = hook(qs, "Bash", { command: "three" });
  const third = await open(p, h);
  assert.deepEqual(await h.answer, {}, "time running out decides nothing");
  assert.equal((await closed(p, third.id)).how, "expired");
  await assert.rejects(p.answer(third, { decision: "allow" }), (e) => e.code === "resolved");
});

test("phones going away grant nothing; the prompt waits and the last one can still answer", async () => {
  const h = hook(s, "Bash", { command: "npm publish" });
  const ask = await open(a, h);
  await a.drop();
  await b.drop();
  let settled = false;
  h.answer.then(() => { settled = true; });
  await sleep(250);
  assert.equal(settled, false);
  await a.connect();
  await open(a, h);
  await a.answer(ask, { decision: "deny" });
  assert.equal((await h.answer).decision.behavior, "deny");
  await b.connect();
  await until(() => b.view.recs.get(ask.id)?.state !== "open", "the other phone to learn it was answered");
});

test("a request too long to show in full can be denied from a phone, not allowed", async () => {
  const input = { file_path: "/work/atlas/big.txt", content: "x".repeat(210 * 1024) };
  const h = Object.assign(s.ask("Write", input), { shown: JSON.stringify(input).length });
  const ask = await open(a, h);
  assert.equal(ask.input, null);
  assert.ok(ask.cut > 200 * 1024);
  await assert.rejects(a.answer(ask, { decision: "allow" }), (e) => e.code === "cut");
  await a.answer(ask, { decision: "deny" });
  assert.equal((await h.answer).decision.behavior, "deny");
});

test("a question too long to show can be denied from a phone, not answered", async () => {
  const questions = [{ question: "Which layout?", options: ["One", "Two", "Three"].map((label) => ({ label, preview: "x".repeat(70 * 1024) })), multiSelect: false }];
  const h = Object.assign(s.ask("AskUserQuestion", { questions }), { shown: JSON.stringify({ questions }).length }), ask = await open(a, h);
  assert.deepEqual([ask.ask, ask.input], ["question", null]);
  for (const choices of [[{ picked: [0] }], [{ other: "The first one" }], undefined]) await assert.rejects(a.answer(ask, { choices }), (e) => e.code === "cut" && e.message === "This question is too long to show in full, so it can only be answered at the computer.");
  await a.answer(ask, { decision: "deny" });
  assert.deepEqual(await h.answer, { decision: { behavior: "deny", message: "Denied from the phone.", interrupt: true } });
  s.write(use(70, "m70", "toolu_70", "AskUserQuestion", { questions }), refused(71, "toolu_70"), stopped(72, "layout-1"));
  assert.equal((await until(() => a.view.recs.get(ask.id)?.sure && a.view.recs.get(ask.id), "the confirmation")).how, "denied");
});

test("stop with a prompt open refuses it and ends the turn; without tmux it otherwise waits for the next tool call", async () => {
  await s.event("prompt");
  const h = hook(s, "Bash", { command: "sleep 100" });
  const ask = await open(a, h);
  assert.equal((await a.post("interrupt")).how, "now");
  const { decision } = await h.answer;
  assert.equal(decision.behavior, "deny");
  assert.equal(decision.interrupt, true);
  assert.equal((await closed(b, ask.id)).how, "stopped");

  await s.event("interrupted");
  assert.equal((await a.post("interrupt")).how, "idle");
  const asked = async (prompt) => (await d.call("GET", `/local/interrupt?sid=atlas&prompt=${prompt}`)).interrupt;
  await s.event("prompt", { prompt: "p1" });
  assert.equal((await a.post("interrupt")).how, "next");
  assert.deepEqual([await asked("p1"), await asked("p1")], [true, true], "every call of that turn");
  await s.event("prompt", { prompt: "p2" });
  assert.equal(await asked("p2"), false, "a new prompt isn't stopped by an old Stop");
  await s.event("stop", { prompt: "p2" });
});

test("Stop is for Claude's turn: a helper in the background goes on, and what it asks for stays open", async () => {
  s.write(prompt(40, "stop-1", "Look around"), use(41, "m41", "toolu_41", "Agent", { description: "Look" }), launched(42, "toolu_41", "back"), use(43, "m43", "toolu_43", "Agent", { description: "Look here" }));
  await until(() => a.view.recs.get("toolu_43"), "the transcript");
  const back = hook(s, "Bash", { command: "in the background" }, { agent_id: "back", agent_type: "Explore" });
  const front = hook(s, "Bash", { command: "waited for" }, { agent_id: "front", agent_type: "Explore" });
  const one = await open(a, back), two = await open(a, front);
  assert.equal((await a.post("interrupt")).how, "next", "refusing a subagent ends only that, so Claude itself stops at its next step");
  assert.equal((await front.answer).decision.interrupt, true);
  assert.equal((await closed(a, two.id)).how, "stopped");
  assert.equal(a.view.recs.get(one.id).state, "open");
  const asked = async (agent) => (await d.call("GET", `/local/interrupt?sid=atlas&prompt=stop-1&agent=${agent}`)).interrupt;
  assert.deepEqual([await asked("back"), await asked("front"), await asked("")], [false, true, true]);
  await s.event("interrupted", { prompt: "stop-1" });
  await until(() => a.sessions.get("atlas").state !== "working", "the turn to end");
  assert.equal(a.view.recs.get(one.id).state, "open");
  await a.answer(one, { decision: "allow" });
  assert.equal((await back.answer).decision.behavior, "allow");
});

// For a helper in the background Claude Code opens its own dialog only when the hook is over.
test("what a helper in the background asks for doesn't stay hidden from the computer", async (t) => {
  const e = await Daemon.start();
  t.after(() => e.stop());
  const es = await e.session("helped", { lines: [prompt(1, "p1", "Go"), use(2, "m1", "t1", "Agent", { description: "Look" }), launched(3, "t1", "a1")] });
  const asks = (command, more = {}) => es.ask("Bash", { command }, { agent_id: "a1", agent_type: "Explore", ...more });
  const p = await e.phone("A");
  await p.open("helped");
  // Somebody would hear of it on the phone: it waits there, and says how the computer comes to ask.
  const one = asks("one", { notes: ["A link takes this to ~/elsewhere."] });
  const first = await until(() => p.asks()[0], "the prompt");
  assert.deepEqual([first.agent, first.agentOnly, first.alone, first.notes], ["Explore", true, true, ["A link takes this to ~/elsewhere."]]);
  let over = false;
  one.answer.then(() => { over = true; });
  await sleep(1300);
  assert.equal(over, false);
  await p.answer(first, { decision: "allow" });
  assert.equal((await one.answer).decision.behavior, "allow");
  // The app is closed, and this phone gets no notifications: the terminal has to ask.
  const two = asks("two");
  const second = await until(() => p.asks().find((a) => a.input.command === "two"), "the prompt");
  await p.drop();
  const quick = asks("three");
  assert.deepEqual([await two.answer, await quick.answer], [{}, {}]);
  await p.connect();
  assert.deepEqual([(await until(() => p.view.recs.get(second.id)?.how && p.view.recs.get(second.id), "the word")).how, p.asks().length], ["expired", 0]);
  // Claude itself, or a helper it waits for: the terminal shows those anyway.
  const own = es.ask("Bash", { command: "four" });
  assert.equal((await until(() => p.asks()[0], "the prompt")).alone, undefined);
  own.cancel();
});

test("with nobody paired, the hook returns at once and the terminal carries on", async (t) => {
  const e = await Daemon.start();
  t.after(() => e.stop());
  const alone = await e.session("alone");
  const at = Date.now();
  assert.deepEqual(await hook(alone, "Bash", { command: "ls" }).answer, {});
  assert.ok(Date.now() - at < 1000);
});
