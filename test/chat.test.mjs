// Sharing a session in a chat app: who gets in, what is shown there, and what a person can do from it. The chat app is a
// stand-in; each real one has tests of its own for how it is spoken to.
import "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { askCard, doneCard, questionCard, received, split } from "../lib/chat/cards.mjs";
import { rich as discord } from "../lib/chat/discord.mjs";
import { rich as gchat } from "../lib/chat/gchat.mjs";
import { hubAt, newAccount } from "../lib/chat/hub.mjs";
import { Chats } from "../lib/chat/index.mjs";
import { setUp as walkThrough } from "../lib/chat/setup.mjs";
import { draw as teams } from "../lib/chat/teams.mjs";
import { draw as telegram } from "../lib/chat/telegram.mjs";
import { chatWith, clock, howToPair } from "../lib/chat/words.mjs";
import { Core } from "../lib/core.mjs";
import { createCommand } from "../lib/harness/command.mjs";
import { passedOn } from "../lib/passed.mjs";
import { DEFAULTS } from "../lib/paths.mjs";
import { render } from "../web/markdown.js";
import { isDeep } from "../web/plain.js";
import { ADA, EVE, FakeChat, FakeHub, between, fakeSession, setUp } from "./support/chat.mjs";
import { sleep, tempDir, until } from "./support/daemon.mjs";

// With a company's hub in between (test/hub-bridge.test.mjs), who gets in and what a stranger is told is the hub's, which has tests of its own.
const own = between.hub ? test.skip : test, stranger = between.hub ? /^This bot brings your coding sessions here/ : /^This bot only talks to the person it belongs to\.$/;

const texts = (app, thread) => app.texts(thread);
const first = (app) => app.find("session");
// The prompt or question that was posted after `last`.
const next = (app, kind, last) => until(() => { const p = app.find(kind); return p !== last && p; }, `the next ${kind}`);
const quiet = async (app) => { for (let n = -1; n !== app.calls.length;) { n = app.calls.length; await sleep(350); } };

own("nobody gets in by writing to the bot: a number does, typed on the computer", async (t) => {
  const { chat, app, store, core } = await setUp(t, { dir: tempDir() });
  assert.equal(chat.state, "off", "nothing is shared, so nothing is connected");
  fakeSession(core);
  await sleep(20);
  assert.equal(chat.state, "off", "nobody is paired yet");

  assert.equal((await chat.pair()).where, "Example workspace");
  await until(() => chat.state === "on", "the connection");
  assert.match((await chat.confirm("123456")).message, /Nobody has written to slash-rc/);
  const [toAda] = await app.write(ADA, "hi"), [toEve] = await app.write(EVE, "let me in");
  const number = (s) => /(\d{3}) (\d{3})/.exec(s).slice(1).join("");
  assert.notEqual(number(toAda), number(toEve));
  assert.match(toAda, new RegExp(`/slash-rc confirm ${number(toAda)} at your computer`));
  assert.equal(number((await app.write(ADA, "again"))[0]), number(toAda), "the same one each time");
  assert.equal(store.all.length, 0, "writing alone does nothing");
  assert.match((await chat.confirm("12")).message, /6-digit number/);

  const wrong = ["000000", "000001", "000002"].filter((n) => n !== number(toAda) && n !== number(toEve))[0];
  assert.match((await chat.confirm(wrong)).message, /2 tries are left/);
  const ok = await chat.confirm(number(toAda));
  assert.deepEqual([ok.ok, store.all.map((p) => p.name)], [true, ["Ada"]]);
  assert.equal(chat.pairing, null, "one code lets in one person");
  assert.deepEqual(await app.write(EVE, "and me?"), ["This bot only talks to the person it belongs to."]);
  assert.deepEqual(await app.write(EVE, "hello?"), [], "said once, not every time");
  await until(() => first(app), "the session's thread");
  assert.equal(first(app).card.to.id, ADA.id);
});

own("a number is still good after the computer couldn't write down who has it", async (t) => {
  const { chat, app, store, core } = await setUp(t, { dir: tempDir() });
  fakeSession(core);
  chat.pair();
  await until(() => chat.state === "on", "the connection");
  const [said] = await app.write(ADA, "hi"), n = /(\d{3}) (\d{3})/.exec(said).slice(1).join(""), inTheWay = `${store.file}.${process.pid}.tmp`; // where it is written first
  fs.mkdirSync(inTheWay);
  await assert.rejects(async () => chat.confirm(n), { code: "room" });
  assert.deepEqual([store.all.length, !!chat.pairing], [0, true]);
  fs.rmdirSync(inTheWay);
  assert.deepEqual([(await chat.confirm(n)).ok, store.all.map((p) => p.name), chat.pairing], [true, ["Ada"], null]);
});

own("people are told where to go and what to do there, where that isn't writing to the bot in private", async (t) => {
  const about = { bot: "slash-rc", where: "Ada's server", url: "https://chat.example.org/general", chat: "#general", ask: "Type /pair there" };
  const { chat, app } = await setUp(t, { dir: tempDir() }), usual = (await setUp(t, { dir: tempDir() })).chat;
  app.about = about;
  assert.deepEqual(howToPair("Slack", await chat.pair(), "Then type it here").slice(0, 2), ["In Slack, open #general (Ada's server): https://chat.example.org/general", "Type /pair there. It answers with a 6-digit number."]);
  assert.deepEqual(howToPair("Slack", await usual.pair(), "Then type it here").slice(0, 2), ["In Slack, open your private chat with slash-rc (Example workspace): https://chat.example.org/bot", "Send it any message. It answers with a 6-digit number."]);
  assert.equal((await chat.confirm("123456")).message, "slash-rc hasn't given anybody a number in Slack yet. Type /pair there: it answers with one.");
  assert.deepEqual([chatWith(chat.status()), chatWith(usual.status()), chatWith(usual.status(), "the")], ["#general", "your private chat with slash-rc", "the private chat with slash-rc"]);
  assert.ok(!("chat" in usual.status()) && !("ask" in usual.status()));
  // Whoever asks there for a number gets one like anybody who writes, until they are paired.
  const [said] = await app.write(ADA, "", { asks: true });
  assert.equal((await chat.confirm(/(\d{3}) (\d{3})/.exec(said).slice(1).join(""))).ok, true);
  assert.deepEqual(await app.write(ADA, "", { asks: true }), ["You're paired already. Each session that you share here gets a thread."]);
});

own("when too many have asked for a number, the next one hears what to do", async (t) => {
  const { app, chat } = await setUp(t, { dir: tempDir() });
  chat.pair("/slash-rc");
  await until(() => chat.state === "on", "the connection");
  for (let i = 0; i < 10; i++) assert.match((await app.write({ id: `X${i}`, team: "T1", name: "Somebody" }, "hello"))[0], /^Your number is \d{3} \d{3}\./);
  assert.deepEqual(await app.write(ADA, "hi"), ["Too many people have asked for a number. If this bot is yours, type /slash-rc slack pair at your computer to start again."]);
  chat.pair("/slash-rc");
  assert.match((await app.write(ADA, "hi"))[0], /^Your number is /);
});

own("a pairing ends with the third wrong number, when it is replaced, and when its time is up", async (t) => {
  const { chat, app } = await setUp(t, { dir: tempDir(), minutes: 0.003 });
  chat.minutes = 10;
  chat.pair();
  await until(() => chat.state === "on", "the connection");
  const [said] = await app.write(ADA, "hi"), n = /(\d{3}) (\d{3})/.exec(said).slice(1).join("");
  const wrong = n === "000000" ? "000001" : "000000";
  await chat.confirm(wrong);
  await chat.confirm(wrong);
  assert.match((await chat.confirm(wrong)).message, /third wrong number/);
  assert.equal(chat.pairing, null);
  chat.pair();
  const old = chat.pairing;
  await app.write(ADA, "hi");
  chat.pair();
  assert.equal(old.over, "replaced");
  assert.equal(chat.pairing.asked.size, 0, "a number from before is worth nothing");
  chat.minutes = 0.003;
  chat.pair();
  await until(() => !chat.pairing, "the time to be up");
  assert.deepEqual(await app.write(ADA, "hi"), ["This bot only talks to the person it belongs to."]);
});

test("a thread shows what was said, the answers and prompts, and keeps a tool's output out", async (t) => {
  const { chat, app, core, pair, store } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core);
  s.typed("An old question");
  s.says("An old answer");
  s.typed("Is it ready?");
  s.says("It is.");
  s.done();
  await pair();
  const head = await until(() => first(app), "the thread");
  assert.deepEqual([head.card.title, head.card.tool, head.card.folder, head.card.state], ["atlas", "Example Tool", "/work/atlas", "Ready"]);
  await quiet(app);
  assert.deepEqual(texts(app, head.ref), ["[session]", "tool: It is."], "only the last answer, to go on from there");

  s.typed("Run the tests");
  s.works();
  s.says("I'll run them now.");
  s.tool("running", "c1");
  s.tool("done", "c1");
  s.tool("done", "c2");
  await until(() => /2 steps so far/.test(app.doing), "the steps");
  assert.equal(first(app).card.state, "Working");
  s.says("All 12 pass.", "a9");
  await quiet(app);
  assert.deepEqual(texts(app, head.ref).slice(2), ["computer: Run the tests"], "what it says on the way isn't its answer");
  s.done();
  await until(() => texts(app, head.ref).length === 4, "the answer");
  s.says("All 12 pass. Two were slow.", "a9");
  await until(() => /slow/.test(texts(app, head.ref).at(-1)), "the edit");
  assert.deepEqual(texts(app, head.ref).slice(2), ["computer: Run the tests", "tool: All 12 pass. Two were slow."]);
  assert.equal(app.doing, "");
  assert.equal(first(app).card.state, "Ready");
  assert.ok(!JSON.stringify([...app.posts.values()]).includes("SECRET OUTPUT"));
  assert.ok(!fs.readFileSync(store.file, "utf8").includes("12 pass"), "no word of a conversation is kept");
  assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);
  assert.equal(chat.status().text, "Connected to Slack.");
});

test("with \"all\" each step shows too, and with \"alerts\" only that it's done", async (t) => {
  for (const [show, want] of [["all", ["computer: Go", "tool: First I look.", "step: shell: npm test", "tool: Done."]], ["alerts", ["note: Example is done."]]]) {
    const { app, core, pair } = await setUp(t, { dir: tempDir(), show });
    const s = fakeSession(core);
    await pair();
    const head = await until(() => first(app), "the thread");
    s.typed("Go");
    s.works();
    s.says("First I look.");
    s.tool();
    s.says("Done.");
    s.done();
    await until(() => texts(app, head.ref).length > want.length, `${show}: ${want.length} messages`);
    await quiet(app);
    assert.deepEqual(texts(app, head.ref).slice(1), want);
  }
});

test("a prompt can be allowed or denied by the paired person, once, and by nobody else", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core);
  await pair();
  await until(() => first(app), "the thread");
  s.works();
  s.says("I want to delete the old build.");
  const a = s.asks({ input: { command: "rm -rf build\u200b", timeout: 60000 }, rule: "rm *", cwd: "/work/atlas" });
  const post = await until(() => app.find("ask"), "the prompt");
  assert.deepEqual(app.texts(post.thread).slice(-2), ["tool: I want to delete the old build.", "[ask]"], "what it said before asking comes first");
  assert.deepEqual([post.card.title, post.card.notice], ["Allow shell?", "Example Tool asks for permission."], "a locked phone shows no name that isn't ours");
  assert.deepEqual([post.card.blocks, post.card.bare], [[{ label: "Command", text: "rm -rf build⟦U+200B zero-width space⟧" }], false]);
  assert.deepEqual(post.card.more, [{ label: "Time limit", text: "60 seconds", words: true }]);
  assert.deepEqual(post.card.place, [{ text: "shell in " }, { text: "atlas", strong: true }, { text: ", /work/atlas" }]);
  assert.match(post.card.flags[0], /a character you couldn't see/);
  assert.equal(post.card.rule, "rm *");
  assert.deepEqual(post.card.buttons.map((b) => [b.label, b.style]), [["Deny", ""], ["Allow once", "primary"], ["Allow for this session", ""], ["Answer at the computer", ""]]);
  assert.deepEqual(await app.press(EVE, post, "Allow once"), between.hub ? ["That request isn't open here any more."] : []);
  assert.equal(a.done, false, "somebody else's press does nothing");
  for (const word of ["yes", "yes, allow it", "OK!", "allow", "No.", "Don’t do it, please"]) assert.deepEqual(await app.write(ADA, word, { thread: post.thread }), ["Nothing was done: a yes or no in words doesn't count here. Use the buttons, or write what Example should do instead."]);
  assert.deepEqual([a.done, s.got.filter((m) => m.t === "message")], [false, []], "and neither does a yes or no in words");

  const [one, two] = await Promise.all([app.press(ADA, post, "Allow once"), app.press(ADA, post, "Deny")]);
  assert.deepEqual([await a.result, one, two], [{ how: "allowed" }, [], ["That was already answered."]]);
  await until(() => post.card.kind === "done", "the buttons to go");
  assert.deepEqual([post.card.title, post.card.how, post.card.good, post.card.buttons], ["Allow shell?", "Allowed", true, undefined]);

  const b = s.asks({ rule: "npm test" });
  const again = await next(app, "ask", post);
  await app.press(ADA, again, "Allow for this session");
  assert.deepEqual(await b.result, { how: "allowed-session" });
  const c = s.asks({});
  const third = await next(app, "ask", again);
  assert.deepEqual(third.card.buttons.map((x) => x.label), ["Deny", "Allow once", "Answer at the computer"], "no rule, no such button");
  await app.press(ADA, third, "Answer at the computer");
  assert.equal(await c.result, null, "nothing was chosen for the tool");
  await until(() => third.card.how === "Left for the computer", "the word");
});

own("a request is worded as on the phone: what it asks, from where, who asks, and what to be careful about", () => {
  const s = { title: "atlas", harness: { id: "claude", app: "Claude Code", who: "Claude" } }, line = (c) => c.place.map((p) => (p.strong ? `*${p.text}*` : p.text)).join("");
  const card = (a) => {
    const c = askCard({ id: "r1", ask: "permission", tool: "Bash", cwd: "/work/atlas", expires: 5, ...a }, s, 3000);
    assert.deepEqual(received(c), c);
    return c;
  };
  const run = card({ input: { command: "npm test", description: "Runs the tests", timeout: 60000, dangerouslyDisableSandbox: true, run_in_background: true }, notes: ["Look twice."] });
  assert.deepEqual([run.title, run.notice, run.who, run.bare, line(run), run.by], ["Run this command?", "Run this command?", "Claude", true, "Bash in *atlas*, /work/atlas", undefined]);
  assert.deepEqual(run.flags, ["Look twice.", "Runs outside the sandbox.", "Runs in the background."], "what to be careful about comes before the command");
  assert.deepEqual(run.more, [{ label: "Claude says", text: "Runs the tests", words: true }, { label: "Waits at most", text: "60 seconds", words: true }]);
  const helper = card({ input: { command: "ls" }, agent: "reviewer", agentOnly: true });
  assert.equal(helper.by, "Asked by a subagent, reviewer. Deny ends only that one.");
  const other = card({ tool: "mcp__tickets__create\u200b_issue", input: { title: "A\nB" } });
  assert.deepEqual([other.title, other.notice, other.bare, line(other)], ["Allow create⟦U+200B zero-width space⟧_issue?", "Claude Code asks for permission.", false, "create⟦U+200B zero-width space⟧_issue from the tickets MCP server in *atlas*, /work/atlas"]);
  const plan = card({ ask: "plan", tool: "ExitPlanMode", input: { plan: "# First\nThen" } });
  assert.deepEqual([plan.title, plan.notice, plan.bare, line(plan), plan.buttons.map((b) => b.label)], ["Start on this plan?", "Start on this plan?", true, "In *atlas*, /work/atlas", ["Keep planning", "Start", "Answer at the computer"]]);
  const none = card({ ask: "plan", tool: "ExitPlanMode", input: {} });
  assert.deepEqual([none.blocks, none.flags], [[], ["Claude sent no plan with this request. Read its last reply before you decide."]]);
  const unshown = card({ tool: "deploy", input: null, unshown: true, notes: ["It replaces a file."] });
  assert.deepEqual([unshown.title, unshown.flags, unshown.buttons.map((b) => b.label)], ["Allow deploy?", ["This request can't be shown here, so it can only be allowed at the computer.", "It replaces a file."], ["Deny", "Answer at the computer"]]);
  assert.equal(line(card({ input: { command: "ls" }, cwd: "/work/a\nb" })), "Bash in *atlas*, /work/a⟦U+000A line break⟧b", "what stands in one line stays in one");
});

// While a permission is asked for, words say what to do instead: it is denied, and once that counts they are passed on. As in the phone app.
const HOW = "Nothing was done: a yes or no in words doesn't count here. Use the buttons, or write what Example should do instead.";
const passed = (s) => s.got.filter((m) => m.t === "message").map((m) => m.text);

own("a card that is over has one line of what was asked, and of the answer, and says how much more there was", () => {
  const s = { title: "atlas", harness: { id: "claude", app: "Claude Code", who: "Claude" } }, ada = { id: "ada", name: "Ada" };
  const asked = (tool, input, ask = "permission") => doneCard(askCard({ id: "aaaaaaaaaaaa", ask, tool, input }, s, 1e5), { how: "allowed", by: ada }, "ada").what;
  const answered = (said) => doneCard(questionCard({ id: "aaaaaaaaaaaa", input: { questions: [{ question: "What happened?\nIn a word." }] } }, s, [new Set()]), { how: "answered", by: ada }, "ada", said);
  assert.equal(asked("Bash", { command: "ls build", description: "Looks" }), "ls build");
  assert.equal(asked("Bash", { command: "\ncd build\nrm -rf ../data\n\ngit push --force\n" }), "cd build ⟦… and 2 more lines⟧");
  assert.equal(asked("Edit", { file_path: "/work/atlas/a.txt", old_string: "one", new_string: "two\nthree" }), "/work/atlas/a.txt ⟦… and 3 more lines⟧");
  assert.equal(asked("ExitPlanMode", { plan: "# Tidy up\n\n1. Look\n2. Leap" }, "plan"), "# Tidy up ⟦… and 2 more lines⟧");
  assert.equal(asked("Bash", { command: `echo ${"x".repeat(300)}` }), `echo ${"x".repeat(195)} ⟦… and 105 more characters⟧`);
  assert.equal(asked("Bash", { command: `${"x".repeat(190)}\u200b${"y".repeat(9)}\nls` }), `${"x".repeat(190)} ⟦… and 34 more characters and 1 more line⟧`, "a mark of ours is there whole, or not at all");
  assert.equal(asked("some_tool", { a: 1 }), "");
  assert.deepEqual([answered("Nothing").how, answered("It broke\nand then\nit didn't").how, answered("").how], ["Answered: Nothing", "Answered: It broke ⟦… and 2 more lines⟧", "Answered"]);
  assert.equal(answered("").what, "What happened? ⟦… and 1 more line⟧");
});

test("what somebody writes while a permission is asked for denies it, and tells the tool what to do instead", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core);
  await pair();
  await until(() => first(app), "the thread");
  s.typed("Clean up");
  s.works();
  const a = s.asks({ input: { command: "rm -rf build" } }), post = await until(() => app.find("ask"), "the prompt"), { thread } = post, order = [];
  a.result.then((r) => order.push(r.how));
  const say = s.s.driver.conn.say;
  s.s.driver.conn.say = (m) => { if (m.t === "message") order.push("the words"); return say(m); };
  assert.deepEqual(await app.write(ADA, "Yes, go ahead!", { thread }), [HOW]);
  assert.deepEqual([a.done, passed(s)], [false, []]);
  assert.deepEqual(await app.write(ADA, "Yes, but only the old ones", { thread }), []);
  assert.deepEqual([await a.result, passed(s), order], [{ how: "denied" }, ["Yes, but only the old ones"], ["denied", "the words"]], "first the one, then the other");
  await until(() => post.card.kind === "done", "the buttons to go");
  assert.deepEqual([post.card.how, post.card.good], ["Denied", false]);
  // It stops there, and isn't followed by "write what it should do instead": that has been said.
  core.put(s.s, { kind: "turn", id: "t1", ms: 10, interrupted: true, ts: new Date().toISOString() });
  s.typed("Yes, but only the old ones", "phone");
  s.says("Only the old ones, then.");
  s.done();
  await until(() => app.texts(thread).includes("tool: Only the old ones, then."), "the answer");
  assert.deepEqual(app.texts(thread).slice(2), ["[done]", "tool: Only the old ones, then."]);
  // The next time that it stops, they are asked again.
  s.typed("Go on");
  core.put(s.s, { kind: "turn", id: "t2", ms: 10, interrupted: true, ts: new Date().toISOString() });
  core.finished(s.s, "done");
  await until(() => app.texts(thread).at(-1) === "note: Stopped. Write what Example should do instead.", "the word about it");
});

test("a plan is turned down with what is wrong about it, and a subagent's request leaves the rest at work", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core);
  await pair();
  const a = s.asks({ ask: "plan", tool: "plan", input: { plan: "# All of it" } }), post = await until(() => app.find("ask"), "the plan"), { thread } = post;
  await app.write(ADA, "Leave the tests out", { thread });
  assert.deepEqual([await a.result, passed(s)], [{ how: "denied" }, ["Leave the tests out"]]);
  const b = s.asks({ agent: "reviewer", agentOnly: true });
  await next(app, "ask", post);
  await app.write(ADA, "Look at the other folder", { thread });
  assert.deepEqual([await b.result, passed(s).at(-1)], [{ how: "denied" }, "Look at the other folder"]);
  s.typed("Look at the other folder", "phone");
  core.put(s.s, { kind: "turn", id: "t1", ms: 10, interrupted: true, ts: new Date().toISOString() });
  core.finished(s.s, "done");
  await until(() => app.texts(thread).at(-1) === "note: Stopped. Write what Example should do instead.", "Claude itself was stopped later, and that's another matter");
});

test("with more than one request open, words aren't taken for either, unless they answer one", async (t) => {
  for (const threads of [true, false]) {
    const { app, core, pair } = await setUp(t, { dir: tempDir(), options: { threads } }), s = fakeSession(core);
    await pair();
    const a = s.asks({ input: { command: "one" } }), one = await until(() => app.find("ask"), "a prompt"), b = s.asks({ input: { command: "two" } }), two = await next(app, "ask", one), { thread } = one;
    assert.deepEqual(await app.write(ADA, "Use pnpm", threads ? { thread } : {}), [`2 requests are open, so it isn't clear which one that is about, and nothing was done. ${threads ? "Use the buttons first." : "Reply to the one you mean, or use the buttons."}`]);
    assert.deepEqual([a.done, b.done, passed(s)], [false, false, []]);
    if (!threads) {
      assert.deepEqual(await app.write(ADA, "ok", { about: two.ref }), [HOW]);
      await app.write(ADA, "Use pnpm", { about: two.ref });
      assert.deepEqual([a.done, await b.result, passed(s)], [false, { how: "denied" }, ["Use pnpm"]]);
    } else await app.press(ADA, two, "Allow once");
    await app.write(ADA, "Not that one either", threads ? { thread } : {});
    assert.deepEqual([await a.result, passed(s).at(-1)], [{ how: "denied" }, "Not that one either"]);
    // A question beside a permission: the same.
    const c = s.asks({}), third = await next(app, "ask", two), q = s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Which one?" }] } });
    await until(() => app.find("question"), "the question");
    assert.match((await app.write(ADA, "The blue one", threads ? { thread } : {}))[0], /^2 requests are open/);
    assert.deepEqual([c.done, q.done], [false, false]);
    await app.press(ADA, third, "Deny");
    await app.write(ADA, "The blue one", threads ? { thread } : {});
    assert.deepEqual((await q.result).answers, { "Which one?": "The blue one" });
    core.turnOff("atlas");
  }
});

test("words that say what to do instead go nowhere if the request was answered meanwhile, and say so if they get lost", async (t) => {
  const { app, core, chat, pair } = await setUp(t, { dir: tempDir(), readMs: 100 }), s = fakeSession(core);
  await pair();
  await until(() => first(app), "the thread");
  const a = s.asks({}), post = await until(() => app.find("ask"), "the prompt"), { thread } = post, there = () => until(() => [...chat.threads.values()][0].asks.get([...s.s.asks.keys()].at(-1))?.there, "the word that it's there");
  await there();
  await app.write(ADA, "Sent before it could be read", { thread });
  assert.deepEqual([a.done, passed(s)], [false, ["Sent before it could be read"]], "that was about something else");
  await sleep(110);
  core.settle(s.s, a, "allowed-computer"); // a moment before the chat knows
  assert.deepEqual(await app.write(ADA, "Only the docs", { thread }), ["That was already answered. What you wrote wasn't passed on. Send it again if it still fits."]);
  assert.equal(passed(s).length, 1);
  await until(() => post.card.kind === "done", "it to close");

  // Several parts of one long text, all at once: the first denies, and they get there in their order.
  const b = s.asks({});
  await next(app, "ask", post);
  await there();
  await sleep(110);
  await Promise.all(["Part 1", "Part 2", "Part 3"].map((x) => app.write(ADA, x, { thread })));
  assert.deepEqual([await b.result, passed(s).slice(1)], [{ how: "denied" }, ["Part 1", "Part 2", "Part 3"]]);

  // Too long for a message: it is denied, and they hear that the rest didn't get through.
  await until(() => app.find("ask") === undefined, "it to close");
  const c = s.asks({});
  await until(() => app.find("ask"), "another");
  await there();
  await sleep(110);
  assert.deepEqual(await app.write(ADA, "x".repeat(20001), { thread }), ["Denied, but what you wrote wasn't passed on. That message is too long (20,000 characters at most)."]);
  assert.deepEqual([await c.result, passed(s).length], [{ how: "denied" }, 4]);
  core.put(s.s, { kind: "turn", id: "t1", ms: 10, interrupted: true, ts: new Date().toISOString() });
  core.finished(s.s, "done");
  await until(() => app.texts(thread).at(-1) === "note: Stopped. Write what Example should do instead.", "it to ask again");
});

const AGAIN = "What you wrote wasn't passed on. Send it again if it still fits.";
// A question as a tool asks it. What isn't said about it is as usual: one answer, or one's own words.
const asking = (s, ...questions) => s.asks({ ask: "question", tool: "ask", input: { questions: questions.map((q) => ({ options: [{ label: "One" }, { label: "Two" }], ...q })) } });

test("what replies to another message than the request is a message: it denies nothing, and answers nothing", async (t) => {
  for (const threads of [true, false]) {
    const { app, core, pair } = await setUp(t, { dir: tempDir(), options: { threads } }), s = fakeSession(core);
    await pair();
    await until(() => first(app), "the thread");
    s.says("The old logs are gone. Shall I look at the backups later?");
    const older = await until(() => app.find("text"), "the answer"), write = (text, about) => app.write(ADA, text, { ...(threads ? { thread: older.thread } : {}), about });
    const a = s.asks({ input: { command: "git push" } }), post = await until(() => app.find("ask"), "the prompt");
    for (const text of ["No, leave the backups alone", "Yes"]) assert.deepEqual(await write(text, older.ref), ["Passed on as a message. The request is still open."]);
    assert.deepEqual([a.done, passed(s)], [false, ["No, leave the backups alone", "Yes"]]);
    // The first message of the thread is about all of it.
    assert.deepEqual(await write("Use the other branch", first(app).ref), []);
    assert.deepEqual([await a.result, passed(s).at(-1)], [{ how: "denied" }, "Use the other branch"]);
    await until(() => post.card.kind === "done", "it to close");

    const b = asking(s, { question: "The live database, or the copy?" }), question = await until(() => app.find("question"), "the question");
    for (const about of [older.ref, post.ref]) assert.deepEqual(await write("Yes, do that", about), ["Passed on as a message. The question is still open."]);
    assert.deepEqual([b.done, passed(s).length], [false, 5]);
    assert.deepEqual(await write("The copy", question.ref), []);
    assert.deepEqual([(await b.result).answers, passed(s).length], [{ "The live database, or the copy?": "The copy" }, 5]);
    core.turnOff("atlas");
  }
});

test("a request says how one's own words get to it: with a reply where something else is open, and not at all where the tool takes none", async (t) => {
  for (const threads of [true, false]) {
    const { app, core, pair } = await setUp(t, { dir: tempDir(), options: { threads, replies: true } }), s = fakeSession(core), says = ({ card }) => [card.reply, card.deaf, card.previews];
    await pair();
    const a = s.asks({}), one = await until(() => app.find("ask"), "a prompt"), write = (text, about) => app.write(ADA, text, { ...(threads ? { thread: one.thread } : {}), about });
    const b = asking(s, { question: "Which ones?", multiSelect: true, options: [{ label: "This", preview: "| a |" }, { label: "That" }] }), two = await until(() => app.find("question"), "the question");
    assert.deepEqual([says(one), says(two)], [[undefined, undefined, undefined], [true, undefined, true]]);
    assert.deepEqual(await write("The first"), ["2 requests are open, so it isn't clear which one that is about, and nothing was done. Reply to the one you mean, or use the buttons."]);
    // A form that changes goes on saying so.
    await app.press(ADA, two, "This");
    await until(() => two.card.questions[0].options[0].on, "the tick");
    assert.deepEqual(says(two), [true, undefined, true]);
    await write("Only the docs", one.ref);
    assert.deepEqual([await a.result, b.done], [{ how: "denied" }, false]);
    await write("Neither of them", two.ref);
    assert.deepEqual((await b.result).answers, { "Which ones?": "Neither of them" });
    await until(() => two.card.kind === "done", "both to close");
    // Two that come at once. After that one session beside another, which matters where they are all in one chat.
    s.asks({});
    s.asks({});
    await until(() => [...app.posts.values()].filter((p) => p.card.kind === "ask").length === 2, "both");
    assert.deepEqual([says(app.find("ask", 0)), says(app.find("ask"))], [[true, undefined, undefined], [true, undefined, undefined]]);
    const deaf = fakeSession(core, "borealis", { inbox: false });
    await until(() => [...app.posts.values()].filter((p) => p.card.kind === "session").length === 2, "its thread");
    deaf.asks({ input: { command: "make" } });
    const third = await until(() => { const p = app.find("ask"); return p.card.place.at(-2)?.text === "borealis" && p; }, "its prompt");
    assert.deepEqual(says(third), [threads ? undefined : true, true, undefined]);
    for (const sid of ["atlas", "borealis"]) core.turnOff(sid);
  }
});

test("where a form or several questions are open, words go nowhere, and it's said what is still open", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core);
  await pair();
  const a = asking(s, { question: "Where?" }, { question: "When?" }), form = await until(() => app.find("question"), "the form"), write = (text, about = null) => app.write(ADA, text, { thread: form.thread, about });
  assert.deepEqual(await write("In the attic"), ["The form is still open, so what you wrote wasn't passed on. Answer its questions first."]);
  const b = asking(s, { question: "Which ones?", multiSelect: true, other: false }), list = await next(app, "question", form);
  assert.deepEqual(await write("All of them"), ["2 questions are open, so it isn't clear which one that is about, and nothing was done. Use the buttons first."]);
  assert.deepEqual(await write("All of them", list.ref), ["The question takes only the answers that it shows, so what you wrote wasn't passed on. Use the buttons first."]);
  assert.deepEqual([a.done, b.done, passed(s)], [false, false, []]);
});

test("where the tool takes no messages, words deny nothing, and answer what is asked", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core, "atlas", { inbox: false });
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread"), write = (text) => app.write(ADA, text, { thread });
  assert.deepEqual(await write("How far are you?"), ["Not sent. This Example Tool can't take messages from a phone."]);
  const a = s.asks({}), post = await until(() => app.find("ask"), "the prompt");
  assert.deepEqual(await write("Only the staging branch"), ["This Example Tool can't take messages from a phone, so nothing was done. Use the buttons."]);
  assert.deepEqual(await write("ok"), ["Nothing was done: a yes or no in words doesn't count here. Use the buttons."]);
  assert.equal(a.done, false);
  await app.press(ADA, post, "Deny");
  await until(() => post.card.kind === "done", "it to close");
  const b = asking(s, { question: "Which branch?" });
  await until(() => app.find("question"), "the question");
  assert.deepEqual(await write("The staging branch"), []);
  assert.deepEqual([(await b.result).answers, passed(s)], [{ "Which branch?": "The staging branch" }, []]);
});

test("what was written before somebody could see that a request was over, or that another had taken its place, goes nowhere", async (t) => {
  const readMs = 400, { app, core, chat, pair } = await setUp(t, { dir: tempDir(), readMs }), s = fakeSession(core);
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread"), write = (text, at = Date.now()) => app.write(ADA, text, { thread, at });
  // When it got there, and when it said that it was over.
  const there = (a) => until(() => [...chat.threads.values()][0].asks.get(a.id)?.there, "the word that it's there"), over = (post) => until(() => post.card.kind === "done" && Date.now(), "it to close");
  const a = s.asks({}), one = await there(a), post = app.find("ask");
  core.settle(s.s, a, "allowed-computer");
  const shut = await over(post);
  assert.deepEqual(await write("Only the docs", one + readMs / 2), [], "it was on its way before the request could be read, and so about something else");
  assert.deepEqual(await write("Only the docs", Math.max(shut, one + readMs)), [`That request isn't open here any more. Allowed at the computer. ${AGAIN}`]);
  assert.deepEqual(passed(s), ["Only the docs"]);
  await sleep(readMs + 10);
  assert.deepEqual(await write("Only the docs, please"), [], "and once more, they mean it as it is now");

  // Another one has taken its place, and nobody can have read that yet.
  const b = s.asks({}), two = await there(b), other = app.find("ask");
  core.settle(s.s, b, "denied-computer");
  const c = asking(s, { question: "Migrate the live database?" });
  await over(other);
  await there(c);
  assert.deepEqual(await write("Yes, but not on Friday", two + readMs), [`That request isn't open here any more. Denied at the computer. ${AGAIN}`]);
  assert.deepEqual([c.done, passed(s).length], [false, 2]);

  // One that fell with its turn is no answer that somebody missed. The tool waits for exactly these words.
  const question = app.find("question");
  core.settle(s.s, c, "stopped");
  assert.deepEqual(await write("Only the copy", Math.max(await over(question), Date.now() + readMs)), []);
  assert.deepEqual(passed(s).at(-1), "Only the copy");
});

test("if one part of a long text wasn't passed on, the rest isn't either, and that is said once", async (t) => {
  const { app, core, chat, pair } = await setUp(t, { dir: tempDir(), readMs: 300 }), s = fakeSession(core);
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread"), write = (text, at = Date.now()) => app.write(ADA, text, { thread, at });
  const readable = async (a) => { await until(() => [...chat.threads.values()][0].asks.get(a.id)?.there, "the word that it's there"); await sleep(310); };
  const parts = () => Promise.all([write("Not before I am back:"), write("delete the old tables, then push")]);
  // Answered at the computer a moment before, whether the chat has heard of that or not.
  for (const wait of [0, 100]) {
    const a = s.asks({});
    await readable(a);
    core.settle(s.s, a, "allowed-computer");
    await sleep(wait);
    const said = await parts();
    assert.deepEqual([said.map((x) => x.length), said[0][0].endsWith(AGAIN), passed(s)], [[1, 0], true, []], said[0][0]);
    // What stands below that, but can't have been written with that in mind, would look as if it had got through.
    await sleep(30);
    assert.deepEqual(await write("and tell me when it's done"), ["That wasn't passed on either."]);
    await sleep(310);
  }
  const b = asking(s, { question: "Which tables?" });
  await readable(b);
  core.settle(s.s, b, "answered-computer");
  assert.deepEqual([await parts(), passed(s)], [[[`That was already answered. ${AGAIN}`], []], []]);
  await sleep(310);
  // Too long, or too much at once: whatever the reason.
  assert.deepEqual(await Promise.all([write("x".repeat(20001)), write("and push")]), [["Not sent. That message is too long (20,000 characters at most)."], []]);
  await sleep(310);
  assert.deepEqual([await write("Now push"), passed(s)], [[], ["Now push"]]);
});

test("where an app's times are whole seconds, what is written just after something went nowhere isn't dropped without a word", async (t) => {
  const { app, core, chat, pair } = await setUp(t, { dir: tempDir(), readMs: 300 }), s = fakeSession(core);
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread"), since = Date.now(), write = (text) => app.write(ADA, text, { thread, at: since, until: Date.now() });
  asking(s, { question: "Where?" }, { question: "When?" });
  await until(() => [...chat.threads.values()][0].asks.values().next().value?.there, "the form to be there");
  await sleep(310);
  assert.deepEqual(await app.write(ADA, "In the attic", { thread }), ["The form is still open, so what you wrote wasn't passed on. Answer its questions first."]);
  await sleep(30);
  assert.deepEqual([await write("or in the cellar"), passed(s)], [["That wasn't passed on either."], []]);
});

test("once somebody has answered a request, what they write next is a message, however long the thread takes to show that", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core), send = app.post.bind(app);
  await pair();
  const a = s.asks({}), post = await until(() => app.find("ask"), "the prompt"), { thread } = post;
  let held = 0, go;
  const answer = new Promise((r) => { go = r; });
  app.post = async (...x) => { held++; await answer; return send(...x); };
  s.typed("At the computer");
  await until(() => held, "a post that gets no answer");
  await app.press(ADA, post, "Allow once");
  assert.deepEqual(await a.result, { how: "allowed" });
  assert.deepEqual(await app.write(ADA, "Go on", { thread }), []);
  await app.write(ADA, "And look at the docs", { thread });
  assert.deepEqual([post.card.kind, passed(s)], ["ask", ["Go on", "And look at the docs"]]);
  go();
  await until(() => post.card.kind === "done", "the thread to say so");
});

test("a press can be quicker than the answer to the call that posted the card", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core), post = app.post.bind(app);
  await pair();
  await until(() => first(app), "the session's thread");
  app.post = async (thread, card) => { const ref = await post(thread, card); await sleep(200); return ref; };
  const a = s.asks({}), p = await until(() => app.find("ask"), "the prompt");
  assert.deepEqual(await app.press(ADA, p, "Allow once"), []);
  assert.deepEqual(await a.result, { how: "allowed" });
  await until(() => p.card.kind === "done", "it to close");
  app.broken = Object.assign(new Error("away"), { retryMs: 20 });
  const b = s.asks({});
  await sleep(400);
  app.broken = null;
  assert.deepEqual(await app.press(ADA, await next(app, "ask", p), "Deny"), [], "one that couldn't be posted is posted later");
  assert.deepEqual(await b.result, { how: "denied" });
  // The card gets there, but not the answer to the call: nobody knows its reference, so a tap on it changes no message.
  const edited = [], edit = app.edit.bind(app);
  app.edit = (thread, ref, card) => { edited.push(ref); return edit(thread, ref, card); };
  app.post = async (thread, card) => { await post(thread, card); app.post = post; await sleep(100); throw Object.assign(new Error("lost"), { retryMs: 20 }); };
  const c = s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Which ones?", options: [{ label: "One" }, { label: "Two" }], multiSelect: true, other: false }] } });
  const lost = await until(() => app.find("question"), "the question");
  await app.press(ADA, lost, "One");
  const again = await next(app, "question", lost);
  await app.press(ADA, again, "Two");
  assert.deepEqual(await app.press(ADA, again, "Send answer"), []);
  assert.deepEqual((await c.result).answers, { "Which ones?": "Two" });
  assert.ok(edited.length && edited.every(Boolean));
});

test("what is written while a request is on its way is passed on at once, and once that is there, they hear that it's still open", async (t) => {
  const { app, core, chat, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core), post = app.post.bind(app), took = () => s.got.filter((m) => m.t === "message").map((m) => m.text);
  await pair();
  await until(() => first(app), "the session's thread");
  let go;
  app.post = async (thread, card) => { const ref = await post(thread, card); await new Promise((r) => { go = r; }); return ref; }; // it's on their screen, and nobody has said so yet
  const a = s.asks({}), p = await until(() => app.find("ask"), "the prompt"), said = Promise.all(["Use yarn", "And be quick"].map((text) => app.write(ADA, text, { thread: p.thread })));
  await until(() => took().length === 2, "both");
  assert.deepEqual([took(), a.done], [["Use yarn", "And be quick"], false], "in the order in which they came");
  app.post = post;
  go();
  assert.deepEqual(await said, [["Passed on as a message. The request is still open."], ["Passed on as a message. The request is still open."]]);
  await app.press(ADA, p, "Deny");
  assert.deepEqual(await a.result, { how: "denied" });
  // If the chat app doesn't say so in time, there is nothing to tell. Neither is there if it has been answered by then.
  chat.ms.posted = 50;
  app.post = async (thread, card) => { const ref = await post(thread, card); await sleep(300); return ref; };
  const b = s.asks({}), two = await next(app, "ask", p);
  assert.deepEqual(await app.write(ADA, "The tests are slow today", { thread: p.thread }), []);
  chat.ms.posted = 5000;
  const late = app.write(ADA, "They always are", { thread: p.thread });
  await app.press(ADA, two, "Deny");
  assert.deepEqual([await b.result, await late, took().length], [{ how: "denied" }, [], 4]);
});

test("in a form, what somebody writes takes the place of the one option they chose", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core), options = [{ label: "One" }, { label: "Two" }];
  await pair();
  const a = s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Which one?", options }, { question: "Which ones?", options, multiSelect: true }, { question: "Which?", options }] } });
  const p = await until(() => app.find("question"), "the questions");
  assert.deepEqual(await app.press(ADA, p, "Send answers", { value: p.card.id, choices: [{ picked: [0], other: "Three" }, { picked: [0], other: "Three" }, { picked: [1], other: " " }] }), []);
  assert.deepEqual((await a.result).answers, { "Which one?": "Three", "Which ones?": "One, Three", "Which?": "Two" });
});

test("a press that comes late, twice, or after the computer answered changes nothing", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core);
  await pair();
  const a = s.asks({});
  const post = await until(() => app.find("ask"), "the prompt");
  for (const at of [Date.now() - 120e3, Date.now() + 120e3, undefined, NaN]) assert.match((await app.press(ADA, post, "Allow once", { at }))[0], /was away/);
  assert.equal(a.done, false);
  const e = app.event(ADA, { value: post.card.buttons.find((b) => b.label === "Deny").value, thread: post.thread });
  await Promise.all([app.on.press(e), app.on.press(e)]);
  assert.deepEqual([await a.result, e.said], [{ how: "denied" }, []]);

  const b = s.asks({});
  const other = await next(app, "ask", post), was = structuredClone(other);
  core.settle(s.s, b, "allowed-computer");
  await until(() => other.card.kind === "done", "it to close");
  assert.equal(other.card.how, "Allowed at the computer");
  assert.deepEqual(await app.press(ADA, was, "Deny"), ["That request isn't open here any more. Allowed at the computer."]);
});

test("a card says what became of it, also when the computer turns out to have been first", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core);
  await pair();
  const a = s.asks({ input: { command: "rm -rf build" } }), post = await until(() => app.find("ask"), "the prompt");
  await app.press(ADA, post, "Deny");
  assert.deepEqual(await a.result, { how: "denied" });
  await until(() => post.card.how === "Denied", "it to close");
  core.confirm(s.s, a, "allowed-computer"); // it had been allowed there a moment before, and the command ran
  await until(() => post.card.how === "Allowed at the computer", "the truth");
  assert.deepEqual([post.card.good, post.card.what], [true, "rm -rf build"]);

  const late = s.asks({}), third = await next(app, "ask", post), was = structuredClone(third);
  core.settle(s.s, Object.assign(late, { after: 300 }), "timeout");
  await until(() => third.card.kind === "done", "it to close");
  assert.deepEqual([third.card.how, third.card.good], ["Nobody answered in time. Example waited 5 minutes, then went on without an answer", false]);
  assert.deepEqual(await app.press(ADA, was, "Allow once"), ["That request isn't open here any more. Nobody answered in time. Example waited 5 minutes, then went on without an answer."]);

  const b = s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Which colour?", options: [{ label: "Red" }] }] } }), other = await until(() => app.find("question"), "the question");
  await app.write(ADA, "Blue\u200b,\nplease", { thread: other.thread });
  await b.result;
  await until(() => other.card.kind === "done", "it to close");
  assert.equal(other.card.how, "Answered: Blue⟦U+200B zero-width space⟧, ⟦… and 1 more line⟧", "what was taken for the answer, in case it was meant for something else");
});

test("what was on its way before a request could be read is neither the answer to it nor a decision", async (t) => {
  const { app, core, pair, chat } = await setUp(t, { dir: tempDir(), readMs: 300 }), s = fakeSession(core), took = () => s.got.filter((m) => m.t === "message").map((m) => m.text);
  await pair();
  await until(() => first(app), "the thread");
  const a = s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Migrate the live database?" }] } }), post = await until(() => app.find("question"), "the question"), { thread } = post;
  await until(() => [...chat.threads.values()][0].asks.get(a.id)?.there, "the word that it's there");
  await app.write(ADA, "Yes, and go on", { thread, at: Date.now() - 20e3 });
  await app.write(ADA, "Now", { thread });
  assert.deepEqual([a.done, took()], [false, ["Yes, and go on", "Now"]]);
  assert.deepEqual(await app.press(ADA, post, "Answer at the computer"), ["That request had only just appeared, so nothing was done. Choose again."]);
  await sleep(310);
  await app.write(ADA, "Only the copy", { thread });
  assert.deepEqual([(await a.result).answers, took().length], [{ "Migrate the live database?": "Only the copy" }, 2]);

  // Where the app says itself how long the message had been there, that counts, whatever the time here.
  const b = s.asks({}), prompt = await until(() => app.find("ask"), "the prompt");
  assert.match((await app.press(ADA, prompt, "Allow once", { after: 299, at: Date.now() + 900 }))[0], /only just appeared/);
  assert.equal(b.done, false);
  assert.deepEqual(await app.press(ADA, prompt, "Allow once", { after: 300 }), []);
  assert.deepEqual(await b.result, { how: "allowed" });
});

test("what the chat app wouldn't show can't be answered there, in words either", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core);
  await pair();
  app.picky = (card) => card.kind === "question" || card.kind === "ask";
  const a = s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Drop the old table?" }] } });
  const line = await until(() => [...app.posts.values()].find((p) => /can't be shown here/.test(p.card.text)), "a line instead");
  assert.equal(line.card.text, "Example needs you, for something that can't be shown here. Open slash-rc on your phone, or answer at the computer.");
  await app.write(ADA, "Please also run the linter", { thread: line.thread });
  assert.deepEqual([a.done, s.got.filter((m) => m.t === "message").map((m) => m.text)], [false, ["Please also run the linter"]]);
  const b = s.asks({});
  await until(() => app.texts(line.thread).filter((x) => /can't be shown here/.test(x)).length === 2, "another line");
  assert.deepEqual(await app.press(ADA, { ...line, card: { buttons: [{ label: "Allow", value: `${b.id}:allow` }] } }, "Allow"), ["That request isn't open here any more."]);
  assert.equal(b.done, false);
});

test("a long request shows its beginning, says how much more there is and where, and can be allowed", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core), long = `${"echo more\n".repeat(300)}rm -rf build`;
  await pair();
  const a = s.asks({ input: { command: long }, rule: "echo *" });
  const post = await until(() => app.find("ask"), "the prompt"), [{ text }] = post.card.blocks, lines = Number(/^(\d+) more lines don't fit here\. Read them in slash-rc on your phone, or at the computer\.$/.exec(post.card.flags.at(-1))[1]);
  assert.equal(text, `${"echo more\n".repeat(301 - lines)}⟦… and ${lines} more lines⟧`, "after a line, and how many there are");
  assert.ok(lines < 220 && post.card.rule === "echo *");
  assert.deepEqual(post.card.buttons.map((b) => [b.label, b.style]), [["Deny", ""], ["Allow once", "primary"], ["Allow for this session", ""], ["Answer at the computer", ""]]);
  await app.press(ADA, post, "Allow once");
  assert.deepEqual(await a.result, { how: "allowed" });
  await until(() => post.card.kind === "done", "the buttons to go");
  assert.equal(post.card.what, "echo more ⟦… and 300 more lines⟧", "of all of it");
  // The phone app hasn't got all of this either.
  s.asks({ input: { command: "x".repeat(210 * 1024) } });
  const cut = await next(app, "ask", post);
  assert.deepEqual([cut.card.flags, cut.card.blocks, cut.card.buttons.map((b) => b.label)], [["This request is too long to show in full, so it can only be allowed at the computer."], [], ["Deny", "Answer at the computer"]]);
});

test("where a chat app turns down a request, there is less of it, and a line instead if it won't have any", async (t) => {
  const { app, core, lines, pair } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core), size = (card) => card.blocks[0].text.length;
  await pair();
  app.picky = (card) => card.kind === "ask" && size(card) > 500;
  const a = s.asks({ input: { command: "echo more\n".repeat(80) } }), post = await until(() => app.find("ask"), "the prompt");
  assert.ok(size(post.card) < 400 && /^\d+ more lines don't fit here/.test(post.card.flags[0]));
  await app.press(ADA, post, "Allow once");
  assert.deepEqual(await a.result, { how: "allowed" });
  await until(() => post.card.kind === "done", "the buttons to go");
  assert.equal(lines.filter((l) => /turned down/.test(l)).length, 1);
  app.picky = (card) => card.kind === "ask";
  s.asks({ input: { command: "npm test" } }); // there can't be less of it, so it is tried once
  await until(() => /can't be shown here/.test(texts(app, post.thread).at(-1)), "a line instead");
  assert.equal(lines.filter((l) => /turned down/.test(l)).length, 2);
});

own("the room in a chat goes to what counts most, and what is cut says where", () => {
  const s = { title: "atlas", harness: { id: "claude", app: "Claude Code", who: "Claude" } };
  const card = (tool, input, room = 1000, more = {}) => askCard({ id: "r1", ask: "permission", tool, cwd: "/work/atlas", expires: 5, input, ...more }, s, room);
  const size = (c) => [...c.blocks, ...c.more].reduce((n, p) => n + p.label.length + p.text.length, 0);
  // What is short stays whole, whatever is long beside it.
  const edit = card("Edit", { file_path: "/work/atlas/a.txt", old_string: "one\ntwo", new_string: "three\n".repeat(400), replace_all: true });
  assert.deepEqual(edit.blocks.slice(0, 2).map((b) => b.text), ["/work/atlas/a.txt", "one\ntwo"]);
  assert.match(edit.blocks[2].text, /^(three\n){90,140}⟦… and (\d+) more lines⟧$/);
  assert.deepEqual([edit.flags[0], /^(\d+) more lines/.exec(edit.flags[1])[1]], ["Replaces every match.", /and (\d+) more/.exec(edit.blocks[2].text)[1]]);
  // A line that is longer than the room, with a mark where it would be cut: that isn't cut in two.
  const line = card("Bash", { command: `echo ${"x".repeat(400)}${"\u200b".repeat(60)}\nrm -rf build` }), [{ text }] = line.blocks;
  assert.match(text, /^echo x{400}(⟦U\+200B zero-width space⟧)+ ⟦… and \d+ more characters and 1 more line⟧$/);
  assert.match(line.flags[0], /^Has 60 characters you couldn't see, written out in ⟦ ⟧, here or in the rest\.$/);
  assert.match(line.flags[1], /^\d+ more characters and 1 more line don't fit here\. Read them in slash-rc on your phone, or at the computer\.$/);
  // Nor is it cut from the letter that it is about, wherever the room ends.
  for (let n = 300; n < 340; n++) {
    const { text } = card("Bash", { command: `${"x".repeat(n)} p\u0430yload${"y".repeat(900)}` }, 500).blocks[0];
    assert.ok(!text.includes("\u0430") || text.includes("\u0430⟦U+0430, not a Latin letter⟧"), text);
  }
  // Dozens of parts: something of the first, and of the last only that they are there.
  const many = card("mcp__tickets__create", Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`field ${i}`, "x".repeat(i ? 50 : 5000)])));
  assert.ok(many.more[0].label === "field 0" && many.more.length > 4 && many.more.length < 20, `${many.more.length}`);
  assert.match(many.flags[0], new RegExp(`^\\d+ more characters and ${80 - many.more.length} more lines don't fit here`));
  for (const c of [edit, line, many]) assert.ok(size(c) > 800 && size(c) < 1000 && c.buttons.some((b) => b.label === "Allow once"), `${size(c)}`);
  // With next to no room there is something of the command all the same. And a rule is there with all of its words, or not at all.
  const rule = "npm run a-very-long-name *".repeat(20), small = card("Bash", { command: "echo more\n".repeat(50) }, 100, { rule }), large = card("Bash", { command: "ls" }, 1000, { rule });
  assert.match(small.blocks[0].text, /^(echo more\n){5,}⟦… and \d+ more lines⟧$/);
  assert.deepEqual([small.rule, small.buttons.length, large.rule, large.buttons.length], ["", 3, rule, 4]);
});

test("a command with letters that run from right to left says that its order can look different", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core), flags = async (a) => {
    const last = app.find("ask"), b = s.asks(a), post = await next(app, "ask", last);
    core.settle(s.s, b, "computer");
    return post.card.flags.filter((f) => /^Has letters that run from right to left\./.test(f)).length;
  };
  await pair();
  assert.equal(await flags({ input: { command: "cat \u05d0 > \u05d1" } }), 1);
  assert.equal(await flags({ input: { command: "ls" }, rule: "rm \u0645*" }), 1);
  assert.equal(await flags({ input: { command: "cat ä ж 日 > b" }, rule: "cat *" }), 0);
  assert.equal(await flags({ ask: "plan", tool: "plan", input: { plan: "# \u05d0" } }), 0, "nothing of a plan runs");
});

test("a question that is too long for the chat is only pointed out", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core);
  await pair();
  const a = s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Which one?", options: Array.from({ length: 8 }, (_, i) => ({ label: `Option ${i}`, description: "x".repeat(200) })) }] } });
  const head = await until(() => first(app), "the thread");
  const last = (text) => until(() => texts(app, head.ref).at(-1) === `note: ${text}`, text);
  await last("Example has a question that is too long to show here. Answer in slash-rc on your phone, or at the computer.");
  assert.deepEqual([app.find("question"), a.done], [undefined, false]);
  assert.deepEqual([await app.write(ADA, "The second", { thread: head.ref }), passed(s)], [["What you wrote wasn't passed on. Example has a question that is too long to show here. Answer in slash-rc on your phone, or at the computer."], []]);
  s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Which one?", options: [{ label: "A", description: "x".repeat(210 * 1024) }] }] } });
  await last("Example has a question that is too long to show here, or in slash-rc on your phone. Answer at the computer.");
});

test("an answer in one's own words can be as long as a message, and one that is longer goes nowhere, with a word on why", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core);
  await pair();
  const a = s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "What happened?" }] } }), post = await until(() => app.find("question"), "the question"), most = `${"It says so. ".repeat(2000).slice(0, 19999)}!`;
  await sleep(700);
  assert.deepEqual(await app.write(ADA, `${most}!`, { thread: post.thread }), ["That answer is too long (20,000 characters at most)."]);
  await sleep(700);
  assert.deepEqual([await app.write(ADA, most, { thread: post.thread }), (await a.result).answers, passed(s)], [[], { "What happened?": most }, []]);
});

test("questions: one choice, several, one's own words, and secrets stay out", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core);
  await pair();
  const colour = { question: "Which colour?", header: "Colour", options: [{ label: "Red", description: "Warm" }, { label: "Blue" }] };
  const a = s.asks({ ask: "question", tool: "ask", input: { questions: [colour] } });
  let post = await until(() => app.find("question"), "the question");
  assert.deepEqual([post.card.title, post.card.quick, post.card.questions[0].typed], ["Example has a question", true, true]);
  await app.press(ADA, post, "Blue");
  assert.deepEqual((await a.result).answers, { "Which colour?": "Blue" });
  await until(() => post.card.kind === "done", "it to close");

  const b = s.asks({ ask: "question", tool: "ask", input: { questions: [colour] } });
  post = await until(() => app.find("question"), "the second question");
  await app.write(ADA, "Green, please", { thread: post.thread });
  assert.deepEqual((await b.result).answers, { "Which colour?": "Green, please" });
  assert.deepEqual(s.got.filter((m) => m.t === "message"), [], "it was the answer, not a message");

  // Some apps send a long text in parts, and somebody can write twice in a second.
  const e = s.asks({ ask: "question", tool: "ask", input: { questions: [{ ...colour, question: "And now?" }] } });
  post = await next(app, "question", post);
  assert.deepEqual(await Promise.all(["Blue, but only", "for the door"].map((text) => app.write(ADA, text, { thread: post.thread }))), [[], []]);
  assert.deepEqual([(await e.result).answers, s.got.filter((m) => m.t === "message").map((m) => m.text)], [{ "And now?": "Blue, but only" }, ["for the door"]]);

  const c = s.asks({ ask: "question", tool: "ask", input: { questions: [{ ...colour, question: "Which ones?", multiSelect: true }, { question: "How many?", options: [{ label: "1" }, { label: "2" }], other: false }] } });
  post = await next(app, "question", post);
  assert.equal(post.card.title, "Example has 2 questions");
  await app.press(ADA, post, "Red");
  await app.press(ADA, post, "Blue");
  assert.deepEqual(await app.press(ADA, post, "Send answers"), ["Choose an answer to every question first."]);
  await app.press(ADA, post, "1");
  await app.press(ADA, post, "2");
  assert.deepEqual(post.card.questions.map((q) => q.options.map((o) => o.on)), [[true, true], [false, true]]);
  await app.press(ADA, post, "Send answers");
  assert.deepEqual((await c.result).answers, { "Which ones?": "Red, Blue", "How many?": "2" });

  // What can only be answered elsewhere: nothing that is written about it goes to the model, whether it's a reply or not, and also when it's over.
  const d = s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Password?", secret: true }] } }), passed = () => s.got.filter((m) => m.t === "message").map((m) => m.text);
  const note = await until(() => [...app.posts.values()].find((p) => /asks for something secret/.test(p.card.text)), "the note"), before = passed();
  const NO = "What you wrote wasn't passed on. If it was something secret, delete it here.", ELSEWHERE = `${NO} Example asks for something secret, and Example Tool isn't the only one who would read it here. Answer in slash-rc on your phone, or at the computer.`;
  assert.deepEqual([await app.write(ADA, "hunter2", { thread: post.thread }), await app.write(ADA, "hunter2", { thread: post.thread, about: note.ref })], [[ELSEWHERE], [ELSEWHERE]]);
  assert.deepEqual([d.done, passed()], [false, before], "typed here, it isn't taken for the answer either");
  core.settle(s.s, s.s.asks.get(d.id), "computer");
  await until(() => note.card.text === "Example had a question that couldn't be answered here. Closed at the computer.", "the note to say that it's over");
  assert.deepEqual(await app.write(ADA, "hunter2", { thread: post.thread, about: note.ref }), [`${NO} That question isn't open any more.`]);
  await app.write(ADA, "Go on", { thread: post.thread });
  assert.deepEqual(passed(), [...before, "Go on"]);

  const only = s.asks({ ask: "question", tool: "sudo", input: null, unshown: true, notes: ["It needs a password.", "It is for \u202egnp.exe"] });
  const CANT = "Example has a question that can't be shown here, or in slash-rc on your phone. Answer at the computer. It needs a password. It is for ⟦U+202E right-to-left override⟧gnp.exe";
  await until(() => app.texts(post.thread).at(-1) === `note: ${CANT}`, "that note");
  assert.deepEqual(await app.write(ADA, "hunter3", { thread: post.thread }), [`${NO} ${CANT}`]);
  assert.deepEqual([only.done, passed().at(-1)], [false, "Go on"]);
});

// In Telegram and Discord, how far somebody has come in a form is only in the module's memory. At a company's hub that goes when it is started again.
test("a form that its module has forgotten starts again: what was chosen in it counts for nothing, and nothing is sent without Send", async (t) => {
  const x = await setUp(t, { dir: tempDir(), readMs: 200, options: { remembers: true } }), s = fakeSession(x.core), took = () => s.got.filter((m) => m.t === "message").map((m) => m.text);
  const app = () => x.h?.app || x.app, forget = async () => { if (!x.h) return x.app.on.forgot(); x.h.crash(); await x.h.up(); return x.h.ready(); };
  await x.pair();
  const ask = (question) => s.asks({ ask: "question", tool: "ask", input: { questions: [question] } }), many = { multiSelect: true, options: [{ label: "Types" }, { label: "Links" }] };
  const [a, b, c, d] = [ask({ question: "Which checks?", ...many }), ask({ question: "Now?", options: [{ label: "Yes" }], other: false }), s.asks({}), ask({ question: "Which files?", ...many })];
  const posts = await until(() => [a, b, c, d].every((r) => [...x.chat.threads.values()][0]?.asks.get(r.id)?.there) && [...app().posts.values()].filter((p) => ["ask", "question"].includes(p.card.kind)), "all four");
  const [checks, now, prompt, files] = posts, AGAIN = ["That form had to start again, so nothing was sent. Choose once more."];
  await forget();
  await until(() => checks.edits && now.edits && files.edits, "the questions to be sent again");
  assert.deepEqual(posts.map((p) => p.edits), [1, 1, 0, 1], "and not the prompt");
  await sleep(210);
  assert.deepEqual([await app().press(ADA, checks, "Types"), await app().press(ADA, checks, "Send answer")], [AGAIN, AGAIN], "one that the module doesn't know, or it would come with what was chosen");
  await until(() => checks.edits > 1, "it to start again");
  assert.deepEqual([a.done, checks.card.questions[0].options.map((o) => o.on)], [false, [false, false]]);
  // What takes one tap needs no memory, and neither does what isn't answered here.
  assert.deepEqual([await app().press(ADA, now, "Yes"), await app().press(ADA, files, "Answer at the computer"), await app().press(ADA, prompt, "Deny")], [[], [], []]);
  assert.deepEqual([(await b.result).answers, await c.result, await d.result], [{ "Now?": "Yes" }, { how: "denied" }, null]);

  await until(() => [now, prompt, files].every((p) => p.card.kind === "done"), "those to close");

  // Until the new one can be read, what they write is still about the old one.
  app().unedited = Object.assign(new Error("busy"), { retryMs: 150 });
  await forget();
  await until(() => [...x.chat.threads.values()][0].asks.get(a.id).there === 0, "it to start again");
  const { thread } = checks, words = (text) => app().write(ADA, text, { thread });
  assert.deepEqual(await words("And the links"), ["The form above had to start again, so what you wrote wasn't passed on. Choose once more, or send it again."]);
  app().unedited = null;
  await until(() => [...x.chat.threads.values()][0].asks.get(a.id).there, "it to be there");
  await sleep(210);
  assert.deepEqual([a.done, took()], [false, []]);
  assert.deepEqual(await app().press(ADA, checks, "Send answer", { value: a.id, choices: [{ picked: [1], other: "" }] }), []);
  assert.deepEqual((await a.result).answers, { "Which checks?": "Links" });
  await until(() => checks.card.kind === "done", "it to close");
  assert.deepEqual(posts.map((p) => p.card.kind), ["done", "done", "done", "done"], "what is over stays over");
});

test("messages reach the session once, in order, and only from its own thread", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const one = fakeSession(core, "atlas"), two = fakeSession(core, "borealis");
  await pair();
  await until(() => [...app.posts.values()].filter((p) => p.card.kind === "session").length === 2, "two threads");
  const thread = [...app.posts.values()].find((p) => p.card.title === "atlas").ref;
  const e = app.event(ADA, { text: "Hello\nthere", thread });
  await app.on.message(e);
  await app.on.message(e);
  await app.write(ADA, "And this", { thread });
  const took = () => one.got.filter((m) => m.t === "message");
  await until(() => took().length === 2, "both");
  assert.deepEqual(took().map((m) => [m.text, m.by]), [["Hello\nthere", "Ada"], ["And this", "Ada"]]);
  assert.equal(two.got.filter((m) => m.t === "message").length, 0);
  one.typed("Hello\nthere", "phone", { msg: took()[0].id });
  one.typed("Typed at the desk");
  one.typed("From my phone", "phone");
  one.typed("From the tool's own chat app", "chat");
  await until(() => texts(app, thread).length === 4, "what they didn't write here");
  assert.deepEqual(texts(app, thread).slice(1), ["computer: Typed at the desk", "phone: From my phone", "note: From another chat: “From the tool's own chat app”"]);

  assert.match((await app.write(ADA, "Which one?"))[0], /Write in a session's thread/);
  assert.match((await app.write(ADA, "Hey", { thread: "m999" }))[0], /isn't shared any more/);
  assert.match((await app.write(ADA, "Old", { thread, at: Date.now() - 3600e3 }))[0], /Send it again/);
  assert.match((await app.write(ADA, " ", { thread }))[0], /Only text/);
  await sleep(50);
  assert.equal(took().length, 2);

  const [m] = [...one.s.msgs.values()].filter((x) => x.text === "And this");
  core.delivered(one.s, { failed: [m.id] });
  await until(() => /Not delivered: “And this”/.test(texts(app, thread).at(-1)), "the note");
});

test("when a session ends, the thread says which messages it never showed, and nothing twice", async (t) => {
  const { app, core, pair, chat } = await setUp(t, { dir: tempDir() }), s = fakeSession(core);
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread"), notes = () => texts(app, thread).filter((x) => x.startsWith("note: "));
  const write = async (text) => {
    await app.write(ADA, text, { thread });
    return until(() => [...s.s.msgs.values()].find((m) => m.text === text), text);
  };
  const [read, refused, unclear] = [await write("Read this"), await write("Refuse this"), await write("Lose this")];
  core.delivered(s.s, { ids: [read.id], failed: [refused.id] });
  s.typed("Read this", "phone", { msg: read.id });
  core.unaccounted(s.s);
  await until(() => notes().length === 2, "what is known by now");
  const said = [/^note: Not delivered: “Refuse this”\. Send it again/, /^note: It isn't clear whether this arrived: “Lose this”\./];
  for (const [i, x] of said.entries()) assert.match(notes()[i], x);
  assert.equal(unclear.state, "unknown");
  core.delivered(s.s, { ids: [(await write("Take this")).id] });
  // The word about one of them is on its way when the session ends, and nothing has been said yet about another.
  const { post } = app, last = await write("Refuse this, too");
  let go, trying = false;
  const gate = new Promise((r) => { go = r; });
  app.post = async (...a) => { trying = true; await gate; return post.apply(app, a); };
  core.delivered(s.s, { failed: [last.id] });
  await until(() => trying, "the thread to be told");
  core.delivered(s.s, { failed: [(await write("Refuse this as well")).id] });
  s.s.driver.detach(s.s.driver.conn);
  await write("Wait with this");
  core.turnOff("atlas", { why: "the session ended" });
  go();
  await until(() => first(app).card.over && !chat.threads.size, "the last word");
  assert.deepEqual(notes().slice(2), ["note: Not delivered: “Refuse this, too”. Send it again if you still want to.", "note: May not have been delivered: “Take this”", "note: Not delivered: “Refuse this as well”", "note: Not delivered: “Wait with this”"]);
  assert.deepEqual(app.in(thread).filter((x) => x.card.from === "note").slice(-3).map((x) => x.card.notice), ["A message may not have been delivered.", "A message wasn't delivered.", "A message wasn't delivered."]);
});

test("Stop, by the chat app's own button or in a word", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core);
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread");
  assert.deepEqual(await app.write(ADA, "stop", { thread }), ["Example isn't working right now."]);
  s.works();
  const said = app.write(ADA, "Stop.", { thread });
  await until(() => s.got.some((m) => m.t === "stop"), "the stop");
  s.s.driver.take({ t: "stopping", how: "now" });
  assert.deepEqual(await said, ["Stopping."]);
  const e = app.event(ADA, { thread }), pressed = app.on.stop(e);
  await until(() => s.got.filter((m) => m.t === "stop").length === 2, "the second stop");
  s.s.driver.take({ t: "stopping", how: "next" });
  await pressed;
  assert.deepEqual(e.said, ["Example stops before its next step."]);
  assert.match((await app.write(EVE, "stop", { thread })).join(), stranger);
});

test("a break or a restart loses nothing, repeats nothing and allows nothing", async (t) => {
  const dir = tempDir();
  const { chat, app, core, pair } = await setUp(t, { dir });
  const s = fakeSession(core);
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread");
  app.drop();
  s.typed("While it was away");
  s.says("Answered.");
  s.done();
  const a = s.asks({});
  await sleep(300);
  assert.equal(texts(app, thread).length, 1);
  assert.match(chat.status().text, /was lost|has no connection/);
  app.broken = Object.assign(new Error("slow down"), { code: "ratelimited", retryMs: 30 });
  app.back();
  await sleep(400);
  assert.equal(texts(app, thread).length, 1);
  app.broken = null;
  await until(() => texts(app, thread).length === 4, "the rest");
  assert.deepEqual(texts(app, thread).slice(1), ["computer: While it was away", "tool: Answered.", "[ask]"]);
  assert.equal(a.done, false);
  s.s.driver.detach(s.s.driver.conn);
  await until(() => ![...chat.threads.values()][0].session.online, "it to be out of reach");
  assert.deepEqual(await app.write(ADA, "Then the linter", { thread }), ["Denied. The session can't be reached right now. Your message waits until it can."]);
  chat.stop();

  // The daemon again: the same session and prompts of its own, and the same thread.
  const later = await setUp(t, { dir, core });
  core.settle(s.s, a, "computer");
  core.forgetAsk(s.s, a);
  later.app.posts = app.posts;
  later.app.n = 500;
  await until(() => later.app.calls.length, "a sign of life");
  await quiet(later.app);
  s.typed("Then the linter", "phone", { msg: [...s.s.msgs.keys()][0] }); // it got there after all, and is in the thread already
  s.says("Still here.");
  await until(() => /Still here/.test(texts(later.app, thread).at(-1)), "the next answer");
  await quiet(later.app);
  assert.equal([...app.posts.values()].filter((p) => p.card.kind === "session").length, 1);
  assert.deepEqual(texts(later.app, thread).slice(1), ["computer: While it was away", "tool: Answered.", "[done]", "tool: Still here."]);
});

own("a refusal is final until the person shares again: then it's tried once more", async (t) => {
  const { chat, app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core);
  await pair();
  await until(() => first(app), "the session's thread");
  app.stop();
  app.on.state("refused", "Turn it on in the settings, then share again.");
  assert.match(chat.status().text, /Turn it on/);
  s.says("Nobody hears this yet.");
  s.done();
  await sleep(300);
  assert.deepEqual([chat.state, app.starts], ["refused", 1], "nothing that happens in the session tries again");
  fakeSession(core); // the same one, shared again
  await until(() => texts(app, first(app).ref).includes("tool: Nobody hears this yet."), "the answer");
  assert.deepEqual([chat.state, app.starts], ["on", 2]);
});

test("off ends it there: the thread says so, its buttons go, and the connection closes", async (t) => {
  const dir = tempDir(), { app, core, pair, store, chat } = await setUp(t, { dir });
  const s = fakeSession(core);
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread");
  s.s.driver.detach(s.s.driver.conn);
  await app.write(ADA, "Then the linter", { thread });
  s.asks({});
  const post = await until(() => app.find("ask"), "the prompt");
  core.turnOff("atlas", { scope: "slack", why: "turned off with /slash-rc slack off" });
  await until(() => first(app).card.over && !chat.threads.size, "the last word");
  assert.equal(texts(app, post.thread).at(-1), "note: Not delivered: “Then the linter”");
  assert.deepEqual([first(app).card.state, first(app).card.over], ["Not shared any more", "turned off with /slash-rc slack off"]);
  assert.equal(post.card.how, "Remote control was turned off");
  assert.deepEqual(store.data.threads, {});
  assert.match((await app.write(ADA, "Hello?", { thread: post.thread }))[0], /No session is shared here/);
  assert.equal(chat.threads.size, 0);

  // Unpairing somebody does the same, whoever else is there.
  fakeSession(core, "borealis");
  await until(() => first(app).card.title === "borealis", "the next session");
  core.revoke(store.all[0].id);
  await until(() => first(app).card.over && !chat.threads.size, "the last word");
  assert.equal(store.all.length, 0);
});

test("a session that ended while the daemon was away is closed in the chat as well", async (t) => {
  const dir = tempDir(), a = await setUp(t, { dir });
  const s = fakeSession(a.core);
  await a.pair();
  s.asks({});
  await until(() => a.app.find("ask"), "the prompt");
  await until(() => Object.keys(Object.values(Object.values(a.store.data.threads)[0])[0].asks).length, "it to be noted");
  a.chat.stop();
  const b = await setUp(t, { dir });
  b.app.posts = a.app.posts;
  b.core.vanished.add("atlas"); // as restore() finds it
  fakeSession(b.core, "borealis");
  const old = [...b.app.posts.values()].find((p) => p.card.title === "atlas");
  await until(() => old.card.over, "the old thread to be closed");
  assert.equal(old.card.over, "the session ended");
  assert.equal([...b.app.posts.values()].filter((p) => p.card.kind === "ask").length, 0);
  await until(() => String(Object.values(b.store.data.threads).flatMap(Object.keys)) === "borealis", "it to be forgotten");
});

test("where a chat app has no threads, a message belongs to the session it answers", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir(), options: { threads: false } });
  const one = fakeSession(core, "atlas");
  await pair();
  await until(() => first(app), "the first session");
  await app.write(ADA, "Only one here");
  await until(() => one.got.some((m) => m.text === "Only one here"), "the message");
  const two = fakeSession(core, "borealis");
  await until(() => first(app).card.title === "borealis", "the second session");
  assert.match((await app.write(ADA, "For whom?"))[0], /Reply to one of its messages/);
  await app.write(ADA, "For you", { about: first(app).ref });
  await until(() => two.got.some((m) => m.text === "For you"), "the message");
  assert.ok(!one.got.some((m) => m.text === "For you"));

  // That goes for each of them: what was typed at the computer, an answer, a request that is over.
  one.typed("Run the tests");
  one.says("They pass.");
  const a = one.asks({});
  await until(() => app.find("ask"), "the prompt");
  const request = app.find("ask").ref;
  await app.press(ADA, app.find("ask"), "Allow once");
  await until(() => a.done, "it to be settled");
  await quiet(app);
  const from = (who) => [...app.posts.values()].find((p) => p.card.from === who)?.ref, refs = [from("computer"), from("tool"), request];
  for (const [i, about] of refs.entries()) {
    assert.ok(about);
    await app.write(ADA, `About ${i}`, { about });
    await until(() => one.got.some((m) => m.text === `About ${i}`), `message ${i}`);
  }
  assert.ok(!two.got.some((m) => /About/.test(m.text)));
  assert.match((await app.write(ADA, "Old", { about: "nobody's" }))[0], /^What you replied to isn't from a session that is shared here, so your message went nowhere\./);
  core.turnOff("atlas", { scope: "slack" });
  await until(() => [...app.posts.values()].some((p) => p.card.title === "atlas" && p.card.over), "the end of it");
  await until(async () => (await app.write(ADA, "Still there?", { about: request }))[0] === "That session isn't shared any more, so your message went nowhere.", "the right word about it");
  assert.ok(!two.got.some((m) => /there/.test(m.text)));
});

own("what a chat app needs to write to somebody is kept with them, the newest, and with nobody else", async (t) => {
  const dir = tempDir(), { chat, app, core, pair, store } = await setUp(t, { dir });
  const from = (who, url) => ({ ...who, place: { url } });
  fakeSession(core);
  await pair(from(ADA, "https://one.example.org"));
  const head = await until(() => first(app), "the thread");
  assert.deepEqual(head.card.to, { id: "U1", team: "T1", place: { url: "https://one.example.org" } });
  await app.write(from(EVE, "https://eve.example.org"), "hi");
  await app.write(from(ADA, "https://two.example.org"), "Hello", { thread: head.ref });
  await app.write(ADA, "And again", { thread: head.ref });
  assert.deepEqual(app.people(), [{ id: "U1", team: "T1", place: { url: "https://two.example.org" } }]);
  assert.deepEqual(Object.keys(store.all[0]), ["id", "name", "created", "lastSeen"], "nobody else is told");
  chat.stop();

  const later = await setUp(t, { dir, core });
  assert.equal(later.app.people()[0].place.url, "https://two.example.org");
  core.revoke(later.store.all[0].id);
  assert.deepEqual(later.app.people(), []);
  assert.ok(!fs.readFileSync(store.file, "utf8").includes("example.org"));
});

test("a chat app can ask which threads there are, and what they are called, also after a restart", async (t) => {
  const dir = tempDir(), { chat, app, core, store, pair } = await setUp(t, { dir });
  fakeSession(core, "atlas");
  fakeSession(core, "borealis");
  assert.deepEqual(app.refs(), []);
  await pair();
  await until(() => app.refs().length === 2 && store.threads.filter((x) => x.kept.ref).length === 2, "both threads, on both sides if there is a hub");
  const heads = [...app.posts.values()].filter((p) => p.card.kind === "session");
  assert.deepEqual(app.refs().sort(), heads.map((p) => p.ref).sort());
  const names = (of) => heads.map((p) => { const { title, folder } = of.head(p.ref); return `${title} in ${folder}`; }).sort();
  assert.deepEqual([names(app), app.head("m999")], [["atlas in /work/atlas", "borealis in /work/borealis"], null]);
  chat.stop();

  const later = await setUp(t, { dir, core });
  later.app.posts = app.posts;
  assert.deepEqual(later.app.refs().sort(), heads.map((p) => p.ref).sort(), "before there is a connection, too");
  assert.deepEqual(names(later.app), ["atlas in /work/atlas", "borealis in /work/borealis"]);
  await until(() => later.chat.state === "on", "the connection");
  core.turnOff("atlas", { scope: "slack" });
  await until(() => later.app.refs().length === 1, "one to be over");
  assert.deepEqual(later.app.refs(), [heads.find((p) => p.card.title === "borealis").ref]);
});

test("the same chat can have threads on a computer and none on a phone", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const one = fakeSession(core, "atlas"), two = fakeSession(core, "borealis");
  await pair();
  const thread = async (title) => (await until(() => [...app.posts.values()].find((p) => p.card.title === title && p.card.kind === "session"), title)).ref;
  const atlas = await thread("atlas");
  await thread("borealis");
  one.typed("Run the tests");
  await until(() => app.texts(atlas).length, "the message in its thread");
  await quiet(app);
  const { ref } = app.in(atlas).at(-1);
  app.threads = false; // this one is written on the phone
  await app.write(ADA, "Only the fast ones", { about: ref });
  await until(() => one.got.some((m) => m.text === "Only the fast ones"), "the message");
  assert.equal(two.got.length, 0);
});

own("a long text is cut between words, and a block of code stays one", () => {
  assert.deepEqual(split("short", 100), ["short"]);
  const code = `Look:\n\n\`\`\`js\n${"const a = 1;\n".repeat(30)}\`\`\`\n\nDone.`;
  const parts = split(code, 200);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 200 && (p.match(/```/g) || []).length % 2 === 0), JSON.stringify(parts));
  assert.equal(parts.join("\n").match(/const a = 1;/g).length, 30);
  const words = split("word ".repeat(200), 100);
  assert.ok(words.slice(0, 5).every((p) => p.length <= 100 && /^(word )*word$/.test(p)));
  assert.match(split("x".repeat(5000), 100).at(-1), /too long to show here/);
});

own("set up, asked for and forgotten through the command, the same words in every tool", async (t) => {
  const dir = tempDir(), config = { ...structuredClone(DEFAULTS), pairFrom: ["127.0.0.0/8"] }, lines = []; // at home, wherever this runs
  const chats = new Chats({ config, computer: "desk", log: (l) => lines.push(l), folder: dir, get: async () => ({ Service: FakeChat }) });
  const core = new Core({ config, computer: "desk", devices: chats.devices });
  await chats.use(core);
  t.after(() => { chats.stop(); core.turnOff("atlas"); });
  const command = createCommand({ core, config, devices: chats.devices, cloud: null, chats, pair: (sid, scope, name) => (scope === "lan" ? { terminalQr: "▀", page: "/pair.html", expires: Date.now() + 6e5 } : chats.open[scope].pair(name)), confirm: (text) => chats.open.slack.confirm(text.replace(/\D/g, "")) });
  const hello = { sid: "atlas", harness: { id: "example", app: "Example Tool", who: "Example", command: "$slash-rc" } };
  const conn = { on: (scope) => core.turnOn({ sid: "atlas", title: "atlas", harness: hello.harness }, scope) };
  const type = async (text) => (await command(conn, hello, text)).lines.join("\n");

  assert.match(await type("slack"), /Slack isn't set up|doesn't come with Slack/);
  assert.equal(core.get("atlas"), null, "so nothing is shared");
  await chats.setUp("slack", { token: "not-a-real-key" });
  const said = await type("slack");
  assert.match(said, /^Remote control is on for this session, in Slack\. \$slash-rc slack off turns it off\.\nIn Slack, open your private chat with slash-rc \(Example workspace\)/);
  assert.match(said, /Type that number here: \$slash-rc confirm <number>\. It works until/);
  await until(() => chats.open.slack.state === "on", "the connection");
  const [number] = await FakeChat.last.write(ADA, "hi");
  assert.match(number, /Type \$slash-rc confirm \d{6} at your computer, where you typed \$slash-rc slack/);
  assert.match(await type(`confirm ${/(\d{3}) (\d{3})/.exec(number)[0]}`), /^Paired: Ada in Slack\. They can see and steer what you share with \$slash-rc slack, and allow commands there, which run as you\.$/);
  assert.match(await type("slack"), /already on .*\nLook for it in Slack/);
  assert.match(await type("status"), /on for this session, in Slack\.\n(.*\n)*Slack: Connected to Slack\. Paired: Ada\./);
  assert.match(await type(""), /^Remote control is on for this session\. \$slash-rc off/);
  assert.match(await type("slack off"), /no longer shared in Slack\. It still is at home\./);

  await type("slack");
  await until(() => FakeChat.last.posts.size, "a thread");
  await chats.forget("slack");
  assert.deepEqual([core.get("atlas").scopes.slack, core.get("atlas").scopes.lan, chats.open.slack], [false, true, undefined]);
  assert.deepEqual(JSON.parse(fs.readFileSync(`${dir}/chat-slack.json`, "utf8")), { account: null, people: [], threads: {}, events: [] });
  assert.ok(!lines.join().includes("not-a-real-key"));
});

test("setting up: what doesn't work is said, also while a module waits for the person, and an empty line stops", async () => {
  const said = [], typed = ["short", "not-a-real-key", "not-a-real-key", ""], tried = [];
  const setup = {
    steps: ({ computer, command }) => [`Make a bot for ${computer}. ${command} is waiting.`],
    fields: [{ key: "token", label: "Token", secret: true, looks: /^not-a/, wrong: "That isn't a token." }],
    async check(values, { say }) {
      tried.push(values);
      say("Open this link.");
      throw new Error("Nobody opened it.");
    },
  };
  await assert.rejects(walkThrough("teams", { print: (l = "") => said.push(l), command: "slash-rc", computer: "desk", ask: async () => typed.shift(), get: async () => ({ setup }) }), /Stopped\. Nothing was changed\./);
  assert.deepEqual(tried, [{ token: "not-a-real-key" }, { token: "not-a-real-key" }]);
  assert.match(said[0], /can read what goes through it/);
  assert.deepEqual(said.slice(said.indexOf("Make a bot for desk. slash-rc is waiting.")), ["Make a bot for desk. slash-rc is waiting.", "", "That isn't a token.", ...Array(2).fill(["Open this link.", "That didn't work: Nobody opened it.", "Once it's solved, type them again. An empty line stops."]).flat()]);
});

test("setting up: once somebody is paired, and not before, the app's own advice comes with what to do next", async () => {
  const said = [], typed = ["not-a-real-key", "yes", "123 456", "654 321"], sent = [];
  const setup = {
    steps: () => ["Make a bot."],
    fields: [{ key: "token", label: "Token", secret: true }, { key: "loud", label: "Does it ring?" }],
    check: async ({ token }) => ({ team: "T1", bot: "B1", token }),
    after: ({ loud }) => [`It rings: ${loud}.`, "The app's settings change that."],
  };
  const send = async (method, route, body) => {
    sent.push([route, body]);
    if (route === "/local/confirm") return body.code === "654321" ? { ok: true, message: "Paired: Ada in Teams." } : { ok: false, message: "That number isn't right." };
    return route.endsWith("/pair") ? { bot: "slash-rc", expires: Date.now() + 6e5 } : {};
  };
  await walkThrough("teams", { print: (l = "") => said.push(l), command: "slash-rc", computer: "desk", ask: async () => typed.shift(), get: async () => ({ setup }), start: async () => sent.push("started"), send });
  assert.deepEqual(sent, ["started", ["/local/chat/teams/account", { account: { team: "T1", bot: "B1", token: "not-a-real-key" } }], ["/local/chat/teams/pair", {}], ["/local/confirm", { code: "123456" }], ["/local/confirm", { code: "654321" }]]);
  assert.deepEqual(said.slice(-5, -1), ["That number isn't right.", "Paired: Ada in Teams.", "It rings: yes.", "The app's settings change that."]);
  assert.match(said.at(-1), /^Now type \/slash-rc teams in a session/);
  assert.ok(!said.join().includes("not-a-real-key"));
});

test("what couldn't be changed or posted in the chat is done later, and nothing waits behind what never works", async (t) => {
  const { app, core, pair, lines } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core);
  await pair();
  const a = s.asks({});
  const post = await until(() => app.find("ask"), "the prompt");
  app.unedited = Object.assign(new Error("slow down"), { code: "ratelimited", retryMs: 40 });
  await app.press(ADA, post, "Allow once");
  assert.deepEqual(await a.result, { how: "allowed" });
  await sleep(400);
  assert.equal(post.card.kind, "ask");
  assert.deepEqual(await app.press(ADA, post, "Deny"), ["That request isn't open here any more. Allowed."]);
  app.unedited = null;
  await until(() => post.card.kind === "done", "the buttons to go after all");

  // A card this app turns down for good.
  app.picky = (card) => card.kind === "ask";
  const b = s.asks({});
  await until(() => /needs you, for something that can't be shown here/.test(texts(app, post.thread).at(-1)), "a line instead");
  core.settle(s.s, b, "computer");
  s.typed("Go on");
  s.says("On it.");
  s.done();
  await until(() => texts(app, post.thread).at(-1) === "tool: On it.", "what came after it");
  assert.match(lines.join(), /slack: a message was turned down \(invalid\)/);
});

test("changes wait for themselves only: what is new gets there meanwhile, and only the last state is drawn", async (t) => {
  const { app, core, pair, lines } = await setUp(t, { dir: tempDir() }), s = fakeSession(core);
  await pair();
  const head = await until(() => first(app), "the thread");
  await quiet(app);
  app.unedited = Object.assign(new Error("slow down"), { code: "ratelimited", retryMs: 60e3 });
  s.works();
  await until(() => lines.some((l) => /couldn't change a message \(ratelimited\)/.test(l)), "a change that has to wait");
  const since = Date.now(), a = s.asks({}), post = await until(() => app.find("ask"), "the prompt");
  assert.ok(Date.now() - since < 1500);
  await app.press(ADA, post, "Allow once");
  assert.deepEqual(await a.result, { how: "allowed" });
  s.says("Done.");
  s.done();
  await until(() => texts(app, head.ref).at(-1) === "tool: Done.", "the answer");
  assert.deepEqual([head.card.state, head.edits, post.card.kind], ["Ready", 0, "ask"]);
  app.unedited = null;
  s.works();
  await sleep(300);
  assert.equal(head.edits, 0, "it was told how long to wait");
  app.drop();
  app.back();
  await until(() => head.card.state === "Working" && post.card.kind === "done", "both changes, with a new connection");
  assert.deepEqual([head.edits, post.edits], [1, 1]);
  s.done();
  app.unedited = Object.assign(new Error("slow down"), { retryMs: 200 });
  core.turnOff("atlas", { scope: "slack" });
  await sleep(100);
  app.unedited = null;
  await until(() => head.card.state === "Not shared any more", "the goodbye, once there's room for it");
});

test("a goodbye that didn't get through comes later, and says what was decided and what wasn't delivered", async (t) => {
  const { app, core, chat, pair, store } = await setUp(t, { dir: tempDir(), ms: { retry: 40, tidy: 300 } }), s = fakeSession(core), other = fakeSession(core, "borealis");
  await pair();
  s.s.driver.detach(s.s.driver.conn);
  await app.write(ADA, "Then the linter", { thread: (await until(() => [...app.posts.values()].find((p) => p.card.title === "atlas"), "the thread")).ref });
  const a = s.asks({ input: { command: "rm -rf build" } }), b = s.asks({ input: { command: "npm test" } });
  const [one, two] = await until(() => { const all = [...app.posts.values()].filter((p) => p.card.kind === "ask"); return all.length === 2 && all; }, "the prompts");
  await quiet(app);
  app.unedited = Object.assign(new Error("slow down"), { code: "slow-down", retryMs: 60e3 });
  await app.press(ADA, one, "Allow once");
  assert.deepEqual(await a.result, { how: "allowed" });
  app.unedited = Object.assign(new Error("lost"), { code: "ECONNRESET" });
  core.turnOff("atlas");
  const head = app.posts.get(one.thread);
  await until(() => ![...chat.threads.values()].some((x) => x.sid === "atlas"), "it to be over here");
  assert.deepEqual([b.how, one.card.kind, two.card.kind, head.card.over], ["off", "ask", "ask", undefined]);
  assert.equal(chat.state, "on", "the other session keeps the connection up");
  app.unedited = null;
  await until(() => head.card.over, "the goodbye, although nothing connected anew");
  assert.deepEqual([one.card.how, one.card.what, two.card.kind, head.card.over], ["Allowed", "rm -rf build", "done", "turned off"]);
  assert.equal(texts(app, one.thread).filter((x) => /Not delivered/.test(x)).join(), "note: Not delivered: “Then the linter”");
  await until(() => store.threads.map((x) => x.sid).join() === "borealis", "it to be forgotten");
  other.says("Still here.");
  other.done();
  await until(() => [...app.posts.values()].some((p) => p.card.text === "Still here."), "the other session goes on");
});

test("a session that is shared again before its goodbye got through goes on in its thread, with what was still to be said", async (t) => {
  const { app, core, chat, pair, store } = await setUp(t, { dir: tempDir(), ms: { retry: 20, tidy: 60e3 } }), s = fakeSession(core);
  fakeSession(core, "borealis");
  await pair();
  s.s.driver.detach(s.s.driver.conn);
  await app.write(ADA, "Then the linter", { thread: (await until(() => [...app.posts.values()].find((p) => p.card.title === "atlas"), "the thread")).ref });
  const a = s.asks({ input: { command: "rm -rf build" } }), post = await until(() => app.find("ask"), "the prompt"), { thread } = post, head = app.posts.get(thread);
  await quiet(app);
  app.unedited = Object.assign(new Error("lost"), { code: "ECONNRESET", retryMs: 60e3 });
  const n = app.log.length;
  app.broken = app.unedited;
  await app.press(ADA, post, "Allow once");
  assert.deepEqual(await a.result, { how: "allowed" });
  core.turnOff("atlas");
  await until(() => ![...chat.threads.values()].some((x) => x.sid === "atlas"), "it to be over here");
  assert.equal(app.log.length, n, "nothing got there");
  Object.assign(app, { broken: null, unedited: null });
  const again = fakeSession(core);
  again.says("Here again.");
  again.done();
  await until(() => texts(app, thread).includes("tool: Here again."), "the same thread to go on");
  await until(() => post.card.kind === "done", "the card to say what was decided");
  assert.deepEqual([post.card.how, head.card.over, texts(app, thread).filter((x) => /Not delivered/.test(x))], ["Allowed", undefined, ["note: Not delivered: “Then the linter”"]]);
  assert.equal(store.threads.filter((x) => x.sid === "atlas").length, 1);

  // Nearly all of the goodbye gets through, so the thread says already that it's over.
  await quiet(app);
  const { status } = app;
  app.status = async () => { throw Object.assign(new Error("lost"), { code: "ECONNRESET", retryMs: 20e3 }); };
  core.turnOff("atlas");
  await until(() => head.card.over && ![...chat.threads.values()].some((x) => x.sid === "atlas"), "most of the goodbye");
  app.status = status;
  fakeSession(core).done();
  await until(() => !head.card.over, "the thread to say that it goes on");
});

test("what is to be said of a message is said once the chat can be reached, also if its session closed once more by then, or slash-rc was started again", async (t) => {
  for (const restart of [false, true]) {
    const dir = tempDir(), ms = { retry: 20, tidy: 60e3 }, a = await setUp(t, { dir, ms }), s = fakeSession(a.core);
    fakeSession(a.core, "borealis");
    await a.pair();
    const { ref: thread } = await until(() => [...a.app.posts.values()].find((p) => p.card.title === "atlas"), "the thread");
    s.s.driver.detach(s.s.driver.conn);
    await a.app.write(ADA, "Then the linter", { thread });
    await quiet(a.app);
    a.app.broken = Object.assign(new Error("lost"), { code: "ECONNRESET", retryMs: 20e3 });
    for (let n = 0; n < 2; n++) {
      if (n) fakeSession(a.core);
      a.core.turnOff("atlas");
      await until(() => ![...a.chat.threads.values()].some((x) => x.sid === "atlas"), "it to be over here");
    }
    a.app.broken = null;
    let { app, store } = a;
    if (restart) {
      a.chat.stop();
      ({ app, store } = await setUp(t, { dir, ms }).then((b) => { fakeSession(b.core, "borealis"); return b; }));
      Object.assign(app, { posts: a.app.posts, n: 500 });
    } else {
      app.drop();
      app.back();
    }
    await until(() => app.posts.get(thread).card.over, "the goodbye");
    assert.deepEqual(texts(app, thread).filter((x) => x.startsWith("note: ")), ["note: Not delivered: “Then the linter”"], restart ? "after a restart" : "");
    await until(() => store.threads.map((x) => x.sid).join() === "borealis", "it to be forgotten");
  }
});

test("a session that is shared again while its late goodbye is being said gets a thread of its own once that is over, and nothing is said twice", async (t) => {
  const { app, core, chat, pair, store } = await setUp(t, { dir: tempDir(), ms: { retry: 20, tidy: 60e3 } }), s = fakeSession(core), heads = () => [...app.posts.values()].filter((p) => p.card.kind === "session" && p.card.title === "atlas");
  fakeSession(core, "borealis");
  await pair();
  const { ref: thread } = await until(() => heads()[0], "the thread");
  s.s.driver.detach(s.s.driver.conn);
  for (const text of ["Then the linter", "And the tests"]) await app.write(ADA, text, { thread });
  await quiet(app);
  app.broken = Object.assign(new Error("lost"), { code: "ECONNRESET", retryMs: 20e3 });
  const kept = () => store.threads.filter((x) => x.sid === "atlas").map((x) => x.kept.ref), [old] = kept();
  core.turnOff("atlas");
  await until(() => ![...chat.threads.values()].some((x) => x.sid === "atlas"), "it to be over here");
  app.broken = null;
  const { post } = app;
  let go, trying = false;
  const gate = new Promise((r) => { go = r; });
  app.post = async (...a) => { trying = true; await gate; return post.apply(app, a); };
  app.drop();
  app.back();
  await until(() => trying, "the goodbye to begin");
  const again = fakeSession(core);
  again.says("Here again.");
  again.done();
  await sleep(100);
  go();
  await until(() => heads().length === 2 && texts(app, heads()[1].ref).includes("tool: Here again."), "the new thread");
  assert.deepEqual(texts(app, thread).filter((x) => x.startsWith("note: ")), ["note: Not delivered: “Then the linter”", "note: Not delivered: “And the tests”"]);
  assert.deepEqual(heads().map((p) => !!p.card.over), [true, false]);
  assert.deepEqual(kept().map((ref) => !!ref && ref !== old), [true], "it goes on in the new one after a restart as well");
});

test("where only the chat was turned off, what becomes of a message later is said in the thread where it was written", async (t) => {
  const { app, core, chat, pair, store } = await setUp(t, { dir: tempDir(), ms: { linger: 50 } }), slack = (on) => (on ? core.turnOn({ sid: "atlas" }, "slack") : core.turnOff("atlas", { scope: "slack" }));
  let s, thread, n = 0;
  const notes = () => texts(app, thread).filter((x) => x.startsWith("note: ")), over = () => until(() => chat.state === "off", "nothing more to be said");
  const share = async () => {
    s = fakeSession(core);
    core.turnOn({ sid: "atlas" }, "lan");
    if (!n++) await pair();
    ({ ref: thread } = await until(() => app.find("session", n - 1), "the thread"));
  };
  const write = async (text) => {
    await app.write(ADA, text, { thread });
    return until(() => [...s.s.msgs.values()].find((m) => m.text === text), text);
  };
  await share();
  const [refused, taken] = [await write("Refuse this"), await write("Take this")];
  core.delivered(s.s, { ids: [taken.id] });
  slack(false);
  await over();
  assert.deepEqual([notes(), app.posts.get(thread).card.over], [[], "turned off"], "nobody knows yet");
  core.delivered(s.s, { failed: [refused.id] });
  await until(() => notes().length, "the word");
  await over();
  core.turnOff("atlas", { why: "the session ended" });
  await until(() => notes().length > 1, "the last word");
  await over();
  assert.deepEqual([notes(), app.posts.get(thread).card.over, store.data.threads], [["note: Not delivered: “Refuse this”", "note: May not have been delivered: “Take this”"], "turned off", {}]);

  // The chat is on again, off and on, and the session closes before its next thread is there.
  await share();
  core.delivered(s.s, { ids: [(await write("Take this, too")).id] });
  slack(false);
  await over();
  slack(true);
  slack(false);
  await until(() => !chat.threads.size, "that to be over");
  slack(true);
  core.turnOff("atlas", { why: "the session ended" });
  await until(() => notes().length, "the word");
  await over();
  assert.deepEqual([notes(), app.find("session", 2), store.data.threads], [["note: May not have been delivered: “Take this, too”"], undefined, {}]);
});

test("an answer that got lost is given again, and what the person does is a reason to try at once", async (t) => {
  const { app, core, chat, pair } = await setUp(t, { dir: tempDir(), ms: { say: [30, 60, 90] } }), s = fakeSession(core);
  await pair();
  await until(() => first(app), "the thread");
  await quiet(app);
  // "Which session?", say, to somebody whose network has only just come back.
  const said = [];
  let fails = 2;
  await app.on.message(app.event(ADA, { text: "Hello?", thread: "elsewhere", reply: async (text) => { if (fails-- > 0) throw Object.assign(new Error("lost"), { code: "ECONNRESET" }); said.push(text); } }));
  await until(() => said.length, "the answer after all");
  await sleep(200);
  assert.deepEqual([said.length, fails], [1, -1], "once, and then no more");
  let tries = 0;
  await app.on.message(app.event(ADA, { text: "Hello?", thread: "elsewhere", reply: async () => { tries++; throw Object.assign(new Error("gone"), { gone: true }); } }));
  await sleep(250);
  assert.equal(tries, 1, "nobody can hear it there any more");

  // They had blocked the bot, take that back, and write.
  app.broken = Object.assign(new Error("blocked"), { code: "blocked", retryMs: 60e3 });
  s.says("It's done.");
  s.done();
  await until(() => [...chat.threads.values()][0].fails, "a post that failed");
  app.broken = null;
  const before = Date.now();
  await app.write(ADA, "Are you there?", { thread: first(app).ref });
  await until(() => texts(app, first(app).ref).includes("tool: It's done."), "what it had to say");
  assert.ok(Date.now() - before < 1500);
});

test("a chat counts as somebody who could answer only while something gets there", async (t) => {
  const { app, core, chat, pair } = await setUp(t, { dir: tempDir(), ms: { short: 200, retry: 50 } }), s = fakeSession(core), hears = () => core.reachable(s.s);
  await pair();
  await until(() => first(app), "the thread");
  await quiet(app);
  assert.equal(hears(), true);
  app.on.state("connecting", "The chat app can't be reached. Trying again.");
  assert.equal(hears(), true, "it can be back in a moment");
  await sleep(250);
  assert.equal(hears(), false);
  app.back();
  await until(hears, "the connection");
  app.on.state("refused", "The chat app doesn't accept the bot's keys any more.");
  await until(() => chat.state === "refused", "it to hear that");
  assert.equal(hears(), false, "nobody hears of it there, however long it waits");
  fakeSession(core); // the same one, shared again
  await until(() => chat.state === "on", "the connection");
  assert.equal(hears(), true);
  // The same where the connection is up, but the person has blocked the bot.
  app.broken = Object.assign(new Error("blocked"), { code: "blocked" });
  s.says("Hello");
  s.done();
  await until(() => [...chat.threads.values()][0].fails, "a post that failed");
  assert.equal(hears(), true);
  await sleep(250);
  assert.equal(hears(), false);
  app.broken = null;
  await until(hears, "a post that got there");
});

test("how long the chat app says to wait isn't shortened by what the session does", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core), post = app.post.bind(app);
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread");
  await quiet(app);
  let tries = 0;
  app.post = async () => { tries++; throw Object.assign(new Error("not now"), { code: "blocked", retryMs: 300e3 }); };
  for (let i = 0; i < 6; i++) {
    s.typed(`Step ${i}`);
    await sleep(120);
  }
  assert.equal(tries, 1);
  app.post = post;
  app.drop();
  app.back();
  await until(() => texts(app, thread).at(-1) === "computer: Step 5", "all of it, with a new connection");
  assert.equal(texts(app, thread).length, 7);
});

test("a notification says that there is something, and not what", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir(), show: "all" }), s = fakeSession(core);
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread");
  s.typed("Move the SECRET plans");
  s.typed("SECRET, too", "phone");
  s.tool("done", undefined, { summary: "cat SECRET" });
  core.put(s.s, { kind: "assistant", thought: true, id: "th1", text: "The SECRET must be in there.", ts: new Date().toISOString() }); // stays between the tool and the phones
  s.says("The SECRET is 7.");
  core.put(s.s, { kind: "note", id: "n1", text: "Example leaves this running: cat SECRET", ts: new Date().toISOString() });
  s.done({ interrupted: true });
  await until(() => /^note: Stopped\./.test(texts(app, thread).at(-1)), "all of it");
  await app.write(ADA, "Look at SECRET", { thread });
  const [m] = await until(() => s.s.msgs.size && [...s.s.msgs.values()], "the message");
  core.delivered(s.s, { failed: [m.id] });
  await until(() => /Not delivered: “Look at SECRET”/.test(texts(app, thread).at(-1)), "the word that it didn't get there");
  assert.ok(!texts(app, thread).some((x) => /must be in there/.test(x)));
  assert.deepEqual(app.in(thread).slice(1).map((p) => p.card.notice), [
    "Something was typed at the computer.", "Something was sent from elsewhere.", "Example is working.", "Example answered.", "slash-rc has a note for you.",
    "Stopped. Write what Example should do instead.", "A message wasn't delivered.",
  ]);
});

test("a message with pictures from the phone says how many there were", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() }), s = fakeSession(core), picture = (id) => ({ id: id.repeat(22), type: "image/jpeg" });
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread");
  s.typed("Why is it cut off?", "phone", { pictures: [picture("a"), picture("b")] });
  s.typed("", "phone", { pictures: [picture("c")] });
  await until(() => texts(app, thread).length === 3, "both of them");
  assert.deepEqual(texts(app, thread).slice(1), ["phone: Why is it cut off?\n\n(with 2 pictures)", "phone: (with a picture)"]);
});

test("a long text that is held up in the middle goes on from there", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core);
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread");
  const text = Array.from({ length: 80 }, (_, i) => `Part ${i} of it.`).join(" "), parts = split(text, 400), seen = [];
  assert.ok(parts.length > 2);
  for (const [from, say] of [["computer", () => s.typed(text)], ["tool", () => { s.says(text); s.done(); }]]) {
    app.picky = () => { // the second message still gets there, the third doesn't
      if (app.in(thread).length === seen.length + 2) app.broken = Object.assign(new Error("slow down"), { code: "ratelimited", retryMs: 40 });
    };
    say();
    await until(() => app.broken, "the middle of it");
    await sleep(100);
    app.broken = app.picky = null;
    seen.push(...parts.map((p) => `${from}: ${p}`));
    await until(() => texts(app, thread).at(-1) === seen.at(-1), "the end of it");
    assert.deepEqual(texts(app, thread).slice(1), seen);
  }
});

test("a thread that somebody removed is started again, with what is still open", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core);
  await pair();
  s.typed("Hello");
  s.says("Hi.");
  s.done();
  const { ref: thread } = await until(() => first(app), "the thread");
  const a = s.asks({});
  await until(() => app.find("ask"), "the prompt");
  app.removed = new Set([thread]);
  s.typed("Is it there?");
  const head = await until(() => { const p = first(app); return p.ref !== thread && p; }, "another thread");
  await until(() => app.texts(head.ref).includes("[ask]"), "the prompt in it");
  await app.press(ADA, app.find("ask"), "Deny");
  assert.deepEqual(await a.result, { how: "denied" });
});

test("a thread that is started again while the tool works says so from the start", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core);
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread");
  s.works();
  await until(() => app.doing === "Working", "the word that it works");
  app.removed = new Set([thread]);
  s.typed("Is it there?");
  const head = await until(() => { const p = first(app); return p.ref !== thread && p; }, "another thread");
  await until(() => app.doingIn === head.ref, "the same word there");
  assert.equal(app.doing, "Working");
});

test("a thread that was removed, or can't be changed any more, needs no goodbye", async (t) => {
  const { app, core, pair, store } = await setUp(t, { dir: tempDir() });
  await pair();
  for (const [sid, why] of [["atlas", "gone"], ["borealis", "never"]]) {
    app.unedited = null;
    fakeSession(core, sid).asks({});
    await until(() => app.find("ask")?.card.place[1].text === sid, "its prompt");
    app.unedited = Object.assign(new Error(why), { [why]: true });
    core.turnOff(sid, { scope: "slack" });
    await until(() => !store.threads.length, "it to be forgotten");
  }
});

test("a long answer that grew changes only the messages that differ", async (t) => {
  const { app, core, pair } = await setUp(t, { dir: tempDir() });
  const s = fakeSession(core);
  const start = "First part of it. ".repeat(20).trim();
  s.says(start, "a1");
  s.done();
  await pair();
  const { ref: thread } = await until(() => first(app), "the thread");
  await until(() => app.in(thread).length === 2, "the answer");
  await quiet(app);
  s.says(`${start}\n\n${"Second part of it. ".repeat(18).trim()}`, "a1");
  await until(() => app.in(thread).length === 3, "the second part");
  await quiet(app);
  s.says(`${start}\n\n${"Second part of it. ".repeat(18).trim()} And more.`, "a1");
  await until(() => /And more/.test(texts(app, thread).at(-1)), "the change");
  assert.deepEqual(app.in(thread).slice(1).map((p) => p.edits), [0, 1]);
});

test("strangers leave no trace, and a chat isn't a phone", async (t) => {
  const { app, core, pair, store } = await setUp(t, { dir: tempDir() });
  fakeSession(core);
  await pair();
  await until(() => first(app), "the thread");
  const before = fs.readFileSync(store.file, "utf8");
  for (let i = 0; i < 400; i++) await app.on.message(app.event(EVE, { text: "hi" }));
  assert.equal(fs.readFileSync(store.file, "utf8"), before);
  assert.equal(core.phonesNow(), 0);
});

test("a text that nests dozens deep is shown as it is, and holds nothing up", () => {
  const since = performance.now(), as = (from, text) => ({ kind: "text", from, text, notice: "Example answered.", title: "atlas", who: "Example" });
  for (const deep of [`${"> ".repeat(2300)}x\nx`, `${">".repeat(4000)} x\nx`, `Look:\n${"- ".repeat(2300)}x\nx`, `  ${"1. * ".repeat(900)}x\n   x`]) {
    assert.equal(isDeep(deep), true);
    assert.equal(render(deep), `<p class="md-raw">${deep.replaceAll(">", "&gt;")}</p>`);
    assert.ok(gchat(deep).join("").replaceAll("&gt;", ">").replace(/<br>|\s/g, "").includes(deep.trim().slice(-300).replace(/\s/g, "")));
    for (const text of [discord(deep), telegram(as("tool", deep.slice(0, 3000))).text]) assert.ok(text.length > 2900);
    assert.ok(teams(as("tool", deep)).attachments);
  }
  assert.ok(performance.now() - since < 1500);
  for (const usual of ["> > > quoted", `${"  ".repeat(12)}- far in`, "- - a", "-".repeat(400), "1. a\n2. b", `${"a > ".repeat(90)}b`, `| ${"a | ".repeat(60)}\n|${"---|".repeat(60)}`, "* * *".repeat(20)]) assert.equal(isDeep(usual), false, usual);
});

test("stars and underscores that nothing closes hold nothing up, and take nothing from the others", () => {
  const as = (text) => ({ kind: "text", from: "tool", text, notice: "Example answered.", title: "atlas", who: "Example" });
  for (const open of ["_\u0301", "\u0301(*"]) {
    const text = open.repeat(15000 / open.length);
    for (const [who, draw] of Object.entries({ phone: () => render(text), discord: () => discord(text), teams: () => teams(as(text)), gchat: () => gchat(text), telegram: () => assert.throws(() => telegram(as(text)), { code: "TOO_BIG" }) })) {
      const from = performance.now();
      draw();
      const ms = Math.round(performance.now() - from);
      assert.ok(ms < 5000, `${who}, ${JSON.stringify(open)}: ${ms} ms`); // a small part of that, unless the computer is very busy
    }
  }
  const usual = `${"a_name_of_something, 2 * 3, 2 ** 3, _so_, ".repeat(300)}${"*.js ".repeat(150)}**bold** and _said_`;
  assert.match(render(usual), /<strong>bold<\/strong> and <em>said<\/em><\/p>/);
  assert.equal(render("*.js ".repeat(300) + "**bold**"), `<p>${"*.js ".repeat(300)}**bold**</p>\n`);
});

test("a time says of which zone it is, for whoever reads it somewhere else", () => {
  const had = process.env.TZ;
  try {
    process.env.TZ = "UTC";
    assert.match(clock(Date.UTC(2026, 11, 26, 14, 35)), /^(?:2:35 PM|14:35) UTC$/);
    process.env.TZ = "America/New_York";
    assert.match(clock(Date.UTC(2026, 11, 26, 14, 35)), /^(?:9:35 AM|09:35) (?:EST|GMT-5)$/);
  } finally {
    if (had === undefined) delete process.env.TZ; else process.env.TZ = had;
  }
});

own("another bot, or another workspace, starts from nothing; new keys for the same one don't", async (t) => {
  const dir = tempDir(), config = structuredClone(DEFAULTS);
  const chats = new Chats({ config, computer: "desk", folder: dir, get: async () => ({ Service: FakeChat }) });
  const core = new Core({ config, computer: "desk", devices: chats.devices });
  await chats.use(core);
  t.after(() => { chats.stop(); core.turnOff("atlas"); });
  const first = { token: "not-a-real-key", bot: "B1", team: "T1" };
  await chats.setUp("slack", first);
  chats.devices.slack.add(ADA);
  assert.equal(chats.open.slack.service.aloud, false);
  config.chat.aloud = true;
  await chats.setUp("slack", { ...first, token: "not-a-real-key-either" });
  assert.deepEqual([chats.devices.slack.all.length, chats.open.slack.service.aloud], [1, true]);
  fakeSession(core);
  await until(() => FakeChat.last.posts.size, "a thread");
  const old = FakeChat.last;
  await chats.setUp("slack", { ...first, bot: "B2" });
  assert.deepEqual([chats.devices.slack.all, chats.devices.slack.data.threads, chats.devices.slack.account.bot], [[], {}, "B2"]);
  assert.ok(old.find("session").card.over, "the old bot said goodbye");
  assert.equal(core.get("atlas"), null, "and the session isn't shared there any more");
});

// ---- a company's bot, which is on a server of theirs. What the hub does with it is in test/hub.test.mjs.

own("a card from somebody else's computer is one as they are made here, or it's none", () => {
  const deny = { value: "r1:deny", label: "Deny", style: "" }, button = { value: "r1:allow", label: "Allow once", style: "primary" }, place = [{ text: "Bash in " }, { text: "atlas", strong: true }], option = { value: "r1:pick:0:0", label: "Red", about: "", on: false };
  const ask = { kind: "ask", id: "r1", title: "Allow Bash?", notice: "Claude Code asks for permission.", who: "Claude", flags: ["Look"], bare: false, blocks: [{ label: "Command", text: "ls", sign: "+" }], more: [{ label: "timeout", text: "5", words: true }], rule: "ls", place, by: "Asked by a subagent, x.", until: 5, alone: true, buttons: [deny, button] };
  const question = { kind: "question", id: "r1", title: "A question", who: "Claude", place, until: 5, alone: true, quick: true, questions: [{ header: "", text: "Which?", several: false, typed: true, options: [option] }], buttons: [{ ...button, value: "r1:leave" }] };
  const text = { kind: "text", from: "tool", text: "Done.", notice: "Example answered.", title: "atlas", who: "Example", aloud: true }, head = { kind: "session", title: "atlas", tool: "Example", folder: "~", state: "Ready", over: "Bye" };
  // Each part of it in turn as nothing, and as something else than it is: what gets through?
  const free = (card) => {
    const c = structuredClone(card), found = [], walk = (at, path) => {
      for (const [k, was] of Object.entries(at)) {
        for (const v of [undefined, 7, "x", true, {}, [7]]) if (typeof v !== typeof was || typeof v === "object") { at[k] = v; if (received(c)) found.push(`${path}${k}${v === undefined ? "" : ` as ${JSON.stringify(v)}`}`); }
        at[k] = was;
        if (typeof was === "object") walk(was, `${path}${k}.`);
      }
    };
    walk(c, "");
    return found;
  };
  for (const [card, may] of [[ask, ["blocks.0.sign", "more.0.words", "place.1.strong", "by", "until", "alone"]], [question, ["place.1.strong", "until", "alone"]], [text, ["aloud"]], [head, ["over"]], [{ kind: "done", title: "A request", what: "ls", how: "Allowed", good: true }, []]]) {
    assert.deepEqual(received(card), card);
    assert.deepEqual(received({ ...card, later: "from a newer version" }), card);
    assert.deepEqual(free(card), may, card.kind);
  }
  assert.deepEqual(received({ ...ask, buttons: [deny, { ...button, url: "https://evil.example.net" }] }), ask);
  for (const card of [text, ask]) assert.equal(received({ ...card, notice: "" }), null, "a locked phone would show the words instead");
  assert.equal(received({ ...ask, buttons: [button] }), null, "a request that nobody can turn down");
  // Nothing on it stands for something else than itself.
  for (const value of ["r2:allow", "r1:maybe", "allow", "r1:pick:0:0", "r1:allow:x", "stop"]) assert.equal(received({ ...ask, buttons: [deny, { ...button, value }] }), null, value);
  for (const value of ["r2:pick:0:0", "r1:pick:0:1", "r1:pick:1:0", "r1:allow"]) assert.equal(received({ ...question, questions: [{ ...question.questions[0], options: [{ ...option, value }] }] }), null, value);
  assert.equal(received({ ...ask, id: "r 1", buttons: [{ ...deny, value: "r 1:deny" }] }), null);
});

own("with a company's bot a number says whose it is, and only a yes lets them in", async (t) => {
  const { chat, app, store, core, lines } = await setUp(t, { dir: tempDir(), Service: FakeHub, account: { hub: "https://hub.example.org", key: "not-a-real-key" } });
  const names = () => store.all.map((p) => p.name);
  app.away = true;
  await assert.rejects(chat.pair(), { status: 503, message: "The hub is full right now." });
  assert.equal(chat.pairing, null, "nobody waits for a number that can't come");
  app.away = false;
  assert.equal((await chat.pair()).hub, "https://hub.example.org");
  for (const early of ["yes", "no", "12"]) assert.match((await chat.confirm(early)).message, /^Type the 6-digit number that slash-rc sent you.* None yet\? Send slash-rc the word “link”: it answers with one\.$/);

  const eves = await chat.confirm("222222"); // which Eve has talked Ada into typing
  assert.deepEqual([eves.ok, eves.ask], [false, "eve@example.org (“Eve”)"]);
  assert.match(eves.message, /^That is eve@example\.org \(“Eve”\) in Slack\. Is that you\? \/slash-rc confirm yes links this computer to them: they can then see and steer what you share with \/slash-rc slack, and allow commands there, which run as you\. If it isn't you:/);
  assert.match((await chat.confirm("no")).message, /^Then nothing was linked\./);
  assert.deepEqual([names(), app.done, chat.pairing], [[], [], null]);

  await chat.pair();
  await chat.confirm("222222");
  await chat.confirm("000000"); // a yes after this isn't about Eve any more
  assert.equal((await chat.confirm("yes")).ok, false);
  await chat.pair("$slash-rc"); // as in Codex
  await chat.confirm("111111");
  app.linked = { name: "Ada L.", address: "ada.l@example.org" }; // what counts is whom the hub says it has linked, and not what is remembered here
  assert.match((await chat.confirm("yes")).message, /^Linked: ada\.l@example\.org \(“Ada L\.”\) in Slack\. They can see and steer what you share with \$slash-rc slack, and allow commands there, which run as you\. There, this computer is called desk 2\.$/);
  app.linked = null;
  assert.deepEqual([names(), app.done, chat.status().hub], [["Ada L."], ["linked desk, $slash-rc"], "https://hub.example.org"]);
  const s = fakeSession(core);
  await until(() => first(app), "the thread");
  s.asks({});
  const ask = await until(() => app.find("ask"), "the prompt");
  await until(() => app.kept()[0]?.asks.length, "it to be kept");
  const [{ head, ...kept }] = app.kept();
  assert.deepEqual([head.title, kept], ["atlas", { ref: first(app).ref, mine: [ask.ref], asks: [ask.card.id] }]);

  await chat.pair();
  await chat.confirm("222222");
  await chat.confirm("yes");
  assert.deepEqual(names(), ["Eve"], "it belongs to one of them at a time");
  assert.equal(core.get("atlas")?.scopes.slack, true, "somebody has just typed whose it is now, and what is shared there is for them");
  await until(() => app.find("session", 0).card.over && app.find("session", 1)?.card.to?.id === EVE.id, "the goodbye to Ada, and a thread for Eve");
  app.on.left();
  assert.deepEqual([names(), store.data.threads, core.get("atlas")], [[], {}, null], "nobody is there, so nothing is shared there");
  assert.match((await app.write(EVE, "hello?"))[0], /^This computer doesn't know you any more\./);
  await chat.pair();
  app.wrong = 1;
  assert.deepEqual([(await chat.confirm("000000")).message, !!chat.pairing], ["That isn't a number of mine.", true]);
  assert.deepEqual([(await chat.confirm("000000")).message, !!chat.pairing], ["That isn't a number of mine. Type /slash-rc slack pair to start again.", false]);
  assert.doesNotMatch(lines.join("\n"), /Ada|Eve|@example|\d{6}/);
});

own("a hub's address in config.json is enough, unless the person has a bot of their own", async (t) => {
  const dir = tempDir(), lines = [];
  const open = async (hubs) => {
    const config = { ...structuredClone(DEFAULTS), chat: { show: "answers", hubs } };
    const chats = new Chats({ config, computer: "desk", log: (l) => lines.push(l), folder: dir, get: async (id) => (id === "hub" ? { Service: FakeHub, hubAt, newAccount } : { Service: FakeChat }) });
    await chats.use(new Core({ config, computer: "desk", devices: chats.devices }));
    t.after(() => chats.stop());
    return { chats, store: chats.devices.slack };
  };
  let { chats, store } = await open({ slack: "http://hub.example.org" });
  assert.deepEqual([store.account, lines.at(-1)], [null, "slack: couldn't be started (BAD_HUB)"], "never without encryption");
  await assert.rejects(chats.join("slack", "https://hub.example.org/else"), { status: 400 });

  ({ chats, store } = await open({ slack: "https://hub.example.org" }));
  const { key } = store.account;
  assert.deepEqual([store.account.hub, chats.open.slack.hub, key.length > 60], ["https://hub.example.org", "https://hub.example.org", true]);
  store.add(ADA);
  ({ chats, store } = await open({ slack: "https://hub.example.org" }));
  assert.deepEqual([store.account.key, store.all.length], [key, 1], "the same one after a restart");
  ({ chats, store } = await open({ slack: "https://new.example.org" }));
  assert.deepEqual([store.account.hub, store.account.key === key, store.all.length], ["https://new.example.org", false, 0], "another hub starts from nothing");

  await chats.setUp("slack", { token: "not-a-real-key", bot: "B1", team: "T1" });
  store.add(ADA);
  ({ chats, store } = await open({ slack: "https://new.example.org" }));
  assert.deepEqual([store.account.bot, chats.open.slack.hub, store.all.length], ["B1", "", 1], "their own counts more");
  await chats.join("slack", "https://hub.example.org"); // which they typed themselves
  assert.deepEqual([store.account.hub, store.all.length], ["https://hub.example.org", 0]);
  store.add(ADA);
  const service = FakeChat.last;
  await chats.forget("slack");
  assert.deepEqual([service.done, store.account], [["left"], null], "and the hub hears of it");
});

test("what a guest suggested and the person sent on stands in the chat as that guest's", async (t) => {
  const { core, app, pair } = await setUp(t, { dir: tempDir() });
  await pair();
  const s = fakeSession(core), key = "a-key";
  core.devices.guest = { key, phones: () => [], all: [], get: () => null };
  const { thread } = await until(() => first(app), "the first message");
  s.typed(passedOn("bob", "Try the *other*\nbranch", key), "phone");
  await until(() => app.texts(thread).some((x) => x.includes("Try the")), "their words");
  assert.equal(app.texts(thread).at(-1), "phone: bob, sent on by you:\nTry the *other*\nbranch");
});
