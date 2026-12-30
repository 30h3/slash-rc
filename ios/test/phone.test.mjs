// The iPhone app without its screens, against a real daemon, at home and through a real relay: what a person sees, what they do,
// and what can go wrong between a finger and the computer.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { sleep, until } from "../../test/support/daemon.mjs";
import { png } from "../../test/support/pictures.mjs";
import { Tool } from "../../test/support/tool.mjs";
import { fromInbox, inApp, launched, prompt, result, say, stopHooks, turn, use, user } from "../../test/support/transcripts.mjs";
import { VERDICT } from "../../web/words.js";
import { Phone } from "./phone.mjs";
import { Player, build, sleeps } from "./program.mjs";
import { taken } from "./somebody.mjs";
import { World, think, toast } from "./world.mjs";

const skip = build() || false;
const rule = (ruleContent) => ({ permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent }], behavior: "allow", destination: "localSettings" }] });
const outcome = (h) => { const o = { is: null }; h.answer.then((a) => { o.is = a; }); return o; }; // null while it is open
const text = (i) => i.text || i.calls?.map((c) => c.name).join();
const speckled = () => [0, 1, 2].map(() => Math.random() * 256); // a colour that nothing can make smaller
const pictureFile = (t, bytes) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-picture-")), file = path.join(dir, "one.png");
  fs.writeFileSync(file, bytes);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return file;
};

// Which words those are is in web/words.js, for both. Here they are read by another engine.
test("a yes or no in words is one on the iPhone whenever it is one in the web app", { skip }, async () => {
  const p = new Player(), parts = ["yes", "No", "OK", "don\u2019t", "s\u00ed", "\u0434\u0430", "\u{1f44d}", "\u{1f44d}\u{1f3fd}", "\u2705\ufe0f", "go", "ahead", "sounds", "it", "And", "now", "use", "yarn", "1"], joints = [" ", ", ", "! ", ""];
  let yes = 0;
  for (let i = 0; i < 1500; i++) {
    const text = Array.from({ length: 1 + (i % 4) }, (_, n) => parts[(i * (7 + 4 * n) + n) % parts.length]).join(joints[(i >> 2) % 4]) + ["", "?", " "][i % 3], is = VERDICT.test(text);
    assert.equal(await p.do("verdict", { text }), is, JSON.stringify(text));
    if (is) yes++;
  }
  assert.ok(yes > 300 && yes < 1200, `${yes} of them are`);
  assert.deepEqual([await p.do("verdict", { text: "And now?" }), await p.do("verdict", { text: "now go" })], [false, true]);
});

test("a tool that stops waiting for an answer: the phone says that, and whether its own came too late", { skip }, async (t) => {
  const { d, p } = await World.start(t, { open: false }), tool = new Tool(d), ask = (id) => tool.ask({ ask: "permission", tool: "shell", input: { command: "npm test" }, id });
  t.after(() => tool.share.hangUp());
  await tool.share.command("");
  await until(async () => (await p.computer()).sessions.some((s) => s.id === tool.sid), "the session");
  await p.open(tool.sid);
  tool.share.turn("began");
  tool.say({ kind: "tool", id: "t1", name: "shell", input: { command: "npm test" }, state: "running" });
  ask("p1");
  await p.card();
  tool.share.settled("p1", "timeout", "t1", 300);
  assert.equal((await p.card((x) => x.ending)).ending, "Nobody answered in time. Example waited 5 minutes, then went on without an answer");
  // Nobody denied it, and it didn't fail either.
  tool.say({ kind: "tool", id: "t1", name: "shell", input: { command: "npm test" }, state: "error" });
  await p.sees((x) => x.items.some((i) => i.calls?.some((c) => c.sign === "stopped" && c.says.startsWith("Nobody answered in time, "))), "the step");
  await p.sees((x) => !x.cards.length, "the card to go", 10e3);
  ask("p2");
  await p.choose(await p.card(), "allow");
  await tool.answer("p2");
  tool.share.settled("p2", "timeout");
  await p.card((x) => x.ending === "Nobody answered in time. Example went on without an answer. Your answer came too late");
});

test("a question that takes no pictures: one that is in the box already stays there and says why, and goes with what is said next", { skip }, async (t) => {
  const { d, p } = await World.start(t, { open: false }), tool = new Tool(d, { can: { message: true, pictures: true } });
  t.after(() => tool.share.hangUp());
  await tool.share.command("");
  await until(async () => (await p.computer()).sessions.some((s) => s.id === tool.sid), "the session");
  await p.open(tool.sid);
  await p.do("attach", { files: [pictureFile(t, png(300, 200))] });
  await p.sees((x) => x.pictures[0]?.ready, "it to be ready");
  const before = await p.do("choosing");
  tool.ask({ id: "q1", ask: "question", tool: "form", input: { questions: [{ question: "How many?", pictures: false }] } });
  await p.card();
  const x = await p.sees((x) => !x.takesPictures && x, "the box to take none");
  assert.deepEqual([x.note, x.pictures.length], ["This question takes no pictures.", 1]);
  // One that somebody was about to choose when the question came up is for something else, too. One that they paste now isn't taken.
  await p.do("attach", { files: [pictureFile(t, png(20, 30))], about: before });
  const [, late] = (await p.sees((x) => x.pictures.length === 2 && x.pictures[1].ready && x, "the other one to be ready")).pictures;
  assert.deepEqual([(await p.screen()).note, await p.toasts()], ["This question takes no pictures.", []]);
  await p.do("take out", { picture: late.id });
  await p.do("attach", { files: [pictureFile(t, png(20, 30))] });
  assert.deepEqual(await toast(p, /^Couldn't add/), ["Couldn't add a picture", "This question takes no pictures."]);
  assert.equal((await p.screen()).pictures.length, 1);
  await p.do("send", { text: "3" });
  await sleep(200);
  assert.deepEqual([(await p.screen()).draft, tool.answers], ["3", []], "it doesn't go without the picture");
  tool.share.settled("q1", "answered-computer");
  await p.sees((x) => x.takesPictures && x.note !== "This question takes no pictures.", "the box to take them again", 10e3);
  await p.do("send");
  assert.equal((await p.screen()).doubt?.[0], "That has been answered already", "the 3 was for the question, though the picture wasn't");
  await p.do("cancel");
  await p.do("type", { text: "" });
  await p.do("send"); // the picture alone, which was for nothing else
  await until(() => tool.got.length, "the message", 15e3);
  assert.deepEqual([tool.got[0].text, tool.got[0].pictures.map((y) => y.type)], ["", ["image/png"]]);
});

test("a picture that was chosen for one question isn't part of the answer to the next one, however that is typed", { skip }, async (t) => {
  const { p, s } = await World.start(t), file = pictureFile(t, png(40, 30));
  const ask = async (question) => { const q = s.ask("AskUserQuestion", { questions: [{ question, header: "Which", options: [{ label: "One" }, { label: "Two" }] }] }); await p.sees((x) => x.cards.length === 1 && x.cards[0].open && x.cards[0].questions[0].startsWith(question), question, 15e3); return q; };
  for (const [before, typed] of [["", ["Neither of them"]], ["", ["N", "Ne", "Neither of them"]], ["Like this", ["N", "Ne", "Neither of them"]]]) {
    const logo = await ask("Which logo do you want?");
    if (before) await p.do("type", { text: before });
    await p.do("attach", { files: [file] });
    await p.sees((x) => x.pictures[0]?.ready, "it to be ready");
    logo.cancel(); // answered at the computer
    const list = await ask("Which customers may I write to?"), is = outcome(list);
    for (const text of typed) await p.do("type", { text });
    await p.do("send");
    const { doubt, pictures } = await p.screen();
    assert.deepEqual([doubt?.[0], is.is], ["Another question is open now", null], `${before} ${typed}`);
    // Without the picture it is only what they have just written.
    await p.do("cancel");
    await p.do("take out", { picture: pictures[0].id });
    await p.do("send");
    await until(() => is.is, "the answer", 15e3);
    assert.deepEqual(is.is.decision.updatedInput.answers, { "Which customers may I write to?": "Neither of them" });
    await p.sees((x) => !x.cards.length, "the card to go", 10e3);
  }
  // One was chosen for the session, and one for a question that is over by now.
  await p.do("attach", { files: [file] });
  const logo = await ask("Which logo do you want?");
  await p.do("attach", { files: [file] });
  await p.sees((x) => x.pictures.length === 2 && x.pictures.every((y) => y.ready), "both to be ready");
  logo.cancel();
  await p.sees((x) => !x.cards.length, "the card to go", 10e3);
  await p.do("send");
  const { doubt, pictures } = await p.screen();
  assert.equal(doubt?.[0], "That has been answered already");
  // Without the one for the question, nothing is in the box that was for something else.
  await p.do("cancel");
  await p.do("take out", { picture: pictures[1].id });
  await p.do("send");
  await p.sees((x) => x.items.some((i) => i.kind === "message" && i.pictures.join() === pictures[0].id), "the other one to go", 15e3);
});

test("a message comes back into the box beside words for a question: each part goes only where it was meant to", { skip }, async (t) => {
  const { p, s, wire } = await World.start(t), long = "It says so. ".repeat(2000).trim();
  wire.hold();
  await p.do("send", { text: long }); // longer than the computer takes
  await until(() => wire.held, "it to be on its way");
  const q = s.ask("AskUserQuestion", { questions: [{ question: "How many servers may go?", header: "Servers", options: [{ label: "One" }, { label: "Two" }] }] }), is = outcome(q);
  await p.sees((x) => x.cards.length === 1 && x.cards[0].open, "the question", 15e3);
  await p.do("type", { text: "3" });
  wire.release();
  assert.match((await toast(p, /^Not sent/))[1], /too long/);
  assert.equal((await p.screen()).draft, `${long}\n\n3`);
  await p.do("send");
  assert.equal((await p.screen()).doubt?.[0], "A question came up", "the message wasn't an answer");
  await p.do("cancel");
  q.cancel(); // answered at the computer
  await p.sees((x) => !x.cards.some((c) => c.open), "it to be over", 15e3);
  await p.do("send");
  assert.equal((await p.screen()).doubt?.[0], "That has been answered already", "the 3 was one");
  assert.notEqual(is.is?.decision?.behavior, "allow");
});

test("a message comes back into the box while a request is being denied: only what was written for that goes, and the rest stays", { skip }, async (t) => {
  const w = await World.start(t), { p, s, wire } = w, c = s.courier(), long = "It says so. ".repeat(2000).trim();
  t.after(() => { c.running = false; });
  const box = async () => { const { draft, pictures } = await p.screen(); return [draft, pictures.length]; };
  const last = async () => { const m = (await p.screen()).items.at(-1); return [m.text, m.words, m.pictures.length]; }, wasnt = async () => (await p.toasts()).filter((x) => /wasn't sent/.test(x[0]));
  wire.lose = "time"; // it is longer than the computer takes, but its answer to that is late
  await p.do("send", { text: long });
  await until(() => wire.lost, "it to be on its way");
  const first = s.ask("Bash", { command: "git push" });
  await p.card();
  wire.which = /\/pending\//;
  wire.hold();
  const sent = p.do("send", { text: "Don't push yet" });
  await until(() => wire.held, "the Deny to be on its way");
  assert.deepEqual([await box(), await last()], [["", 0], ["Don't push yet", "Sending…", 0]]);
  await p.do("type", { text: "And then" }); // what they write now is about what comes after that
  assert.equal((await p.screen()).note, null, "it won't deny anything");
  wire.speak();
  assert.match((await toast(p, /^Not sent/))[1], /too long/);
  wire.release();
  await sent;
  assert.equal((await first.answer).decision.behavior, "deny");
  await until(() => c.got.length, "the words", 15e3);
  assert.match(c.got[0].text, /\] Don't push yet$/);
  assert.deepEqual(await box(), [`${long}\n\nAnd then`, 0]);
  // The Deny doesn't get there: all of it is in the box again, and still about that request.
  await p.do("type", { text: "" });
  await p.sees((x) => !x.cards.length, "the card to go", 10e3);
  const second = s.ask("Bash", { command: "make" });
  await p.card();
  await p.do("type", { text: "Tag it first" });
  await p.do("attach", { files: [pictureFile(t, png(40, 30))] });
  await p.sees((x) => x.pictures[0]?.ready, "the picture to be ready");
  const lost = async (since) => {
    wire.hold();
    const sent = p.do("send");
    await until(() => wire.held, "the Deny to be on its way");
    const waits = await last();
    if (since) await p.do("type", { text: since });
    await w.reconnect();
    wire.release();
    await sent;
    await p.card((x) => x.open && /Choose again\.$/.test(x.problem));
    return waits;
  };
  assert.deepEqual([await lost(), await box()], [["Tag it first", "Sending the picture…", 1], ["Tag it first", 1]]);
  assert.deepEqual((await p.screen()).items.filter((i) => i.kind === "message" && i.text === "Tag it first"), []);
  // Once more, and for a moment the phone can't tell whether it got there.
  const unclear = async () => { wire.lose = "request"; await p.do("send"); await p.card((x) => x.open && /Choose again\.$/.test(x.problem)); };
  await unclear();
  assert.deepEqual(await box(), ["Tag it first", 1]);
  await p.do("send");
  assert.equal((await p.screen()).doubt, null, "it was for this request");
  assert.equal((await second.answer).decision.behavior, "deny");
  await until(() => c.got.length === 2, "the words", 15e3);
  assert.deepEqual([await box(), await wasnt()], [["", 0], []], "the note about the first try doesn't come after the second");
  // Nor does it if they allow it after all. And the words come back above what they have written since.
  await p.sees((x) => !x.cards.length, "the card to go", 10e3);
  const third = s.ask("Bash", { command: "make install" });
  await p.card();
  await p.do("type", { text: "Not there" });
  await lost("And then");
  assert.deepEqual(await box(), ["Not there\n\nAnd then", 0]);
  for (const text of ["", "Not there"]) await p.do("type", { text });
  await unclear();
  await p.choose(await p.card(), "allow");
  assert.equal((await third.answer).decision.behavior, "allow");
  assert.deepEqual([await box(), await wasnt()], [["Not there", 0], []]);
});

test("a picture and its words are taken back while a request is being denied: that is denied, and nothing else goes", { skip }, async (t) => {
  const { p, s, wire } = await World.start(t), c = s.courier(), h = s.ask("Bash", { command: "git push" });
  t.after(() => { c.running = false; });
  await p.card();
  await p.do("attach", { files: [pictureFile(t, png(40, 30))] });
  await p.sees((x) => x.pictures[0]?.ready, "the picture to be ready");
  wire.which = /\/pending\//;
  wire.hold();
  const sent = p.do("send", { text: "Like this" });
  await until(() => wire.held, "the Deny to be on its way");
  const { id, back } = (await p.screen()).items.at(-1);
  assert.ok(back);
  await p.do("discard", { message: id });
  wire.release();
  await sent;
  assert.equal((await h.answer).decision.behavior, "deny");
  await sleep(500);
  const { draft, pictures, items } = await p.screen();
  assert.deepEqual([draft, pictures.length, items.filter((i) => i.kind === "message").length, c.got.length], ["Like this", 1, 0, 0]);
});

test("a request is over before the answer to its Deny is there: what is written next doesn't overtake the words that wait for that", { skip }, async (t) => {
  const { p, s, wire } = await World.start(t), c = s.courier(), got = () => c.got.map((m) => m.text.replace(/^\[phone \S+\]\[\w+\] /, "")), box = async () => (await p.screen()).draft;
  t.after(() => { c.running = false; });
  wire.which = /\/pending\//;
  const denied = async (command, text) => { // the computer's news says so already. Only its answer to this phone is late
    const a = s.ask("Bash", { command });
    await p.sees((x) => x.cards.some((y) => y.current && y.open && y.gist === command), command);
    wire.lose = "time";
    const sent = p.do("send", { text });
    assert.equal((await a.answer).decision.behavior, "deny");
    await p.sees((x) => !x.cards.some((y) => y.gist === command && !y.ending), "it to be over");
    return { sent };
  };
  const first = await denied("git push", "Don't push yet");
  await p.do("send", { text: "Run the tests first" });
  assert.equal(await box(), "Run the tests first", "it waits in the box, where it can still be changed");
  wire.speak();
  await first.sent;
  await p.do("send");
  await until(() => got().length === 2, "both", 15e3);
  // The same with words that deny the next request.
  const second = await denied("make", "Use the other target"), next = s.ask("Bash", { command: "make install" }), is = outcome(next);
  await p.sees((x) => x.cards.some((y) => y.current && y.open && y.gist === "make install"), "the next one");
  await p.do("send", { text: "Nor install it" });
  await sleep(300);
  assert.deepEqual([await box(), is.is], ["Nor install it", null]);
  wire.speak();
  await second.sent;
  await p.do("send");
  assert.equal((await next.answer).decision.behavior, "deny");
  await until(() => got().length === 4, "all four", 15e3);
  assert.deepEqual(got(), ["Don't push yet", "Run the tests first", "Use the other target", "Nor install it"]);
});

// Whether the computer's answer to what is on its way comes before its word that the session is closed. At home it can.
const orders = [false, true];
const closing = async ({ d, p, wire }, isAnswerFirst, sent) => {
  await until(() => wire.held, "it to be on its way");
  if (isAnswerFirst) wire.hush();
  await d.call("POST", "/local/session/off", { sid: "atlas" });
  if (!isAnswerFirst) await toast(p, /^Session closed/);
  wire.release();
  await sent;
  if (isAnswerFirst) {
    await sleep(100);
    assert.deepEqual([await p.toasts(), (await p.screen()).draft], [[], ""], "nothing before that");
  }
  wire.speak();
  await toast(p, /^Session closed/);
};
const draft = async (w) => { await w.session("atlas"); return (await w.p.open("atlas")).draft; };

test("a session closes while a request is being denied: what was written for that is in the box again, once, below what waited, whichever word comes first", { skip }, async (t) => {
  for (const isAnswerFirst of orders) {
    const w = await World.start(t), { p, s, wire } = w, both = "Look at the tests first\n\nDon't push yet";
    await p.do("send", { text: "Look at the tests first" });
    await p.sees((x) => x.items.some((i) => i.state === "queued"), "it to wait at the computer");
    s.ask("Bash", { command: "git push" });
    await p.card();
    wire.which = /\/pending\//;
    wire.hold();
    await closing(w, isAnswerFirst, p.do("send", { text: "Don't push yet" }));
    assert.deepEqual(await p.toasts(), [["Session closed", "Turned off."], ["2 messages weren't delivered", `“${both}”`]]);
    assert.equal(await draft(w), both);
  }
});

test("a session closes while a request is being denied, and is shared again before the phone hears of it: what was written for that waits for nothing", { skip }, async (t) => {
  const p = new Phone(), ask = { id: "p1", kind: "ask", state: "open", ask: "permission", tool: "Bash", input: { command: "git push" }, expires: Date.now() + 3600e3 };
  const c = await taken(p, t, { records: [ask], on: (url) => (url.startsWith("/api/pending/") ? { status: 404, body: { code: "gone", error: "That session isn't shared with this phone any more.", closed: true } } : null) });
  await p.card();
  await p.do("send", { text: "Don't push yet" });
  c.say("sync", { sid: "s", epoch: "f", reset: true, from: 0, c: 1, put: [], del: [], older: "none" });
  assert.equal((await p.message("Don't push yet")).state, "notsent");
  await p.sees((x) => !x.cards.length, "the request to go", 10e3);
  await p.do("send", { text: "Go on" });
  await until(() => c.asked.some((x) => x.endsWith("/send")), "that to go");
});

test("a session closes while a question is being answered: what was written is in the box again, and nobody says that the question had been answered", { skip }, async (t) => {
  for (const isAnswerFirst of orders) {
    const w = await World.start(t), { p, s, wire } = w;
    s.ask("AskUserQuestion", { questions: [{ question: "How many servers?", header: "Servers", options: [{ label: "One" }, { label: "Two" }] }] });
    await p.card();
    wire.which = /\/pending\//;
    wire.hold();
    await closing(w, isAnswerFirst, p.do("send", { text: "Three" }));
    assert.deepEqual(await p.toasts(), [["Session closed", "Turned off."]]);
    assert.equal(await draft(w), "Three");
  }
});

test("a session closes while two messages are on their way: both are in the box again as they were written, whichever word comes first", { skip }, async (t) => {
  for (const isAnswerFirst of orders) {
    const w = await World.start(t), { p, wire } = w, both = "Delete the old branches\n\nThen deploy";
    wire.hold();
    await p.do("send", { text: "Delete the old branches" });
    await until(() => wire.held, "the first to be on its way");
    const second = p.do("send", { text: "Then deploy" });
    await p.sees((x) => x.items.some((i) => i.text === "Then deploy"), "the second to wait behind it"); // or the screen may be gone before somebody could have tapped
    await closing(w, isAnswerFirst, second);
    assert.deepEqual(await toast(p, /deliver/), [`2 messages ${isAnswerFirst ? "weren't" : "may not have been"} delivered`, `“${both}”`]);
    assert.equal(await draft(w), both);
  }
});

test("a session closes while the pictures of a message are on their way: its words haven't gone, and all of it is in the box again", { skip }, async (t) => {
  const w = await World.start(t), { d, p, wire } = w;
  await p.do("attach", { files: [pictureFile(t, png(700, 500))] });
  await p.sees((x) => x.pictures[0]?.ready, "it to be ready");
  wire.which = /\/picture$/;
  wire.hold();
  const sent = p.do("send", { text: "Look" });
  await until(() => wire.held, "the picture to be on its way");
  await d.call("POST", "/local/session/off", { sid: "atlas" });
  assert.deepEqual(await toast(p, /^Your message/), ["Your message wasn't delivered", "“Look”"]);
  wire.release();
  await sent;
  w.s = await w.session("atlas");
  const { draft, pictures } = await p.open("atlas");
  assert.deepEqual([draft, pictures.map((x) => x.ready)], ["Look", [true]]);
});

// "s": the only session of the computer in somebody.mjs.
const shared = async (p, c) => { c.greet([{ sid: "s", epoch: "e", title: "atlas", cwd: "/work/atlas", online: true, inbox: true, state: "idle", harness: { id: "claude" } }]); return (await p.open("s")).draft; };
const mine = (id, state, text) => ({ id, kind: "msg", by: { id: "aaaaaaaaaaaa", name: "iPhone" }, text, state });

test("a session that can't take messages any more: the app says it in its computer's words", { skip }, async (t) => {
  const p = new Phone(), deaf = "This session can't take messages any more: open it again.";
  await taken(p, t, { session: { inbox: false, deaf } });
  assert.equal(await until(async () => (await p.screen())?.note, "the note"), deaf);
});

test("a session closes: what the conversation never showed is in the box again, and the app says whether that can have got there", { skip }, async (t) => {
  const NOT = "Your message wasn't delivered", MAYBE = "Your message may not have been delivered", p = new Phone(), c = await taken(p, t);
  let n = 0;
  const some = (states, isOld) => states?.map((state) => ({ id: `m${++n}`, text: `Ticket ${n} gets the old prices`, state, ...(isOld ? {} : { ts: new Date(1.8e12 + n).toISOString() }) }));
  const closes = async (gone, [title, ...about]) => {
    c.say("gone", { sid: "s", ...gone });
    const words = about.map((m) => m.text).join("\n\n");
    assert.deepEqual(await until(async () => (await p.toasts()).find((x) => x[1].includes(words)), "the notice"), [title, `“${words}”`]);
    return words;
  };
  for (const [left, maybe, title] of [
    [["queued"], [], NOT], [["failed"], [], NOT], [[], ["handed"], MAYBE], [[], ["sent"], MAYBE], [[], ["unknown"], MAYBE],
    [["failed", "queued"], [], "2 messages weren't delivered"], [["failed"], ["sent"], "2 messages may not have been delivered"],
    // An older computer has one list for all, and one from before that tells only of those that waited.
    [["queued"], undefined, NOT], [["sent"], undefined, MAYBE], [["read aloud"], undefined, MAYBE], [["sent", "failed"], undefined, "2 messages may not have been delivered"], [[undefined], undefined, NOT],
  ]) {
    const gone = { why: "the session has ended", left: some(left, !maybe), maybe: some(maybe) };
    const words = await closes(gone, [title, ...gone.left, ...gone.maybe ?? []]);
    assert.equal(await shared(p, c), words);
    await p.do("type", { text: "" });
  }
  // Of one that was being handed over then it says later what became of it. Nothing closes once more, and once is enough for each.
  c.say("gone", { sid: "s", why: "turned off", left: [], maybe: [] });
  await toast(p, /^Session closed Turned off/);
  const [one, two] = some(["failed", "unknown"]);
  await closes({ late: true, left: [one], maybe: [] }, [NOT, one]);
  await closes({ late: true, left: [one], maybe: [two] }, [MAYBE, two]);
  assert.deepEqual((await p.toasts()).map(([title]) => title), ["Session closed", NOT, MAYBE]);
  assert.equal(await shared(p, c), `${two.text}\n\n${one.text}`);
});

test("only the way that a phone uses is turned off: it hears later what became of a message that Claude was just being given, once", { skip }, async (t) => {
  // The session goes on through Cloud. Nobody is at that relay.
  const w = await World.start(t, { config: { cloud: { relay: "ws://127.0.0.1:9/v1", app: "http://127.0.0.1:9/" } } }), { d, p, wire } = w;
  const turn = (how, scope) => d.call("POST", `/local/session/${how}`, { sid: "atlas", scope }), refuses = (failed) => d.call("POST", "/local/delivered", { sid: "atlas", failed });
  const said = async (about) => { await sleep(300); return (await p.toasts()).filter((x) => x[1].includes(about)).map(([title]) => title); };
  const box = async () => { await turn("on", "lan"); const x = await p.open("atlas"); return [x.draft, x.items.filter((i) => i.kind === "message").length]; };
  // Claude takes everything, and says so only of the logs.
  const takes = (s) => s.courier("c1", { take: (m) => (/logs/.test(m.text) ? "ids" : null) });
  const send = async (text, state) => { await p.do("send", { text }); return (await p.sees((x) => x.items.find((i) => i.text === text && i.state === state), state, 15e3)).id; };
  takes(w.s);
  await turn("on", "cloud");

  const refused = await send("Then deploy", "handed");
  await turn("off", "lan");
  await toast(p, /^Session closed Turned off/);
  assert.deepEqual(await said("deploy"), []);
  await refuses([refused]);
  await toast(p, /deploy/);
  assert.deepEqual([await said("deploy"), await said("Turned off"), await box()], [["Your message wasn't delivered"], ["Session closed"], ["Then deploy", 0]]);

  // Claude has this one, and ends before it reads it.
  await p.do("type", { text: "" });
  await send("Look at the logs", "sent");
  await turn("off", "lan");
  assert.deepEqual(await said("logs"), []);
  await turn("off");
  await toast(p, /logs/);
  assert.deepEqual(await said("logs"), ["Your message may not have been delivered"]);

  // The phone is away meanwhile, and gives up what it knew of. What it hears then is about words that are in the box already.
  takes(await w.session("atlas"));
  await turn("on", "cloud");
  await p.open("atlas");
  await p.do("type", { text: "" });
  const lost = await send("And tell the team", "handed");
  wire.cut();
  await until(async () => (await p.computer()).state !== "live", "the phone to notice");
  await turn("off", "lan");
  await refuses([lost]);
  await wire.mend();
  await p.do("retry");
  await p.live();
  await toast(p, /team/);
  assert.deepEqual([await said("team"), await box()], [["Your message may not have been delivered"], ["And tell the team", 0]]);

  // On the list the app has nothing to ask for. The computer can't tell whether its word got there, and says it again on the next connection.
  for (const [text, isAway] of [["Then the docs", false], ["Then the tests", true]]) {
    await p.do("type", { text: "" });
    const id = await send(text, "handed"), named = () => p.news.filter((x) => x.e === "gone" && x.data.left?.some((m) => m.id === id)).length;
    await p.do("open", { on: p.on });
    await turn("off", "lan");
    await refuses([id]);
    await toast(p, new RegExp(text));
    wire.cut();
    if (isAway) await p.do("visible", { visible: false }); // on a connection that still carries, this would tell the computer that its word got there
    await until(async () => (await p.computer()).state !== "live", "the phone to notice");
    await wire.mend();
    if (isAway) await p.do("visible", { visible: true });
    await p.do("retry");
    await until(() => named() === 2, "the computer to say it again", 15e3);
    assert.deepEqual([await said(text), await box()], [["Your message wasn't delivered"], [text, 0]]);
  }
});

test("a session closes, and the computer doesn't say what became of a message: then it is what the phone knew last", { skip }, async (t) => {
  const NOT = "Your message wasn't delivered", MAYBE = "Your message may not have been delivered";
  for (const [how, closes] of [
    ["the phone was away", (c) => c.greet([])],
    ["it is an older computer", (c) => c.say("gone", { sid: "s", why: "the session has ended", left: [] })],
    ["the phone asked for a session that isn't there", (c) => c.say("gone", { sid: "s", why: "not shared any more" })],
  ]) for (const [state, title] of [["queued", MAYBE], ["failed", NOT], ["handed", MAYBE], ["sent", MAYBE], ["unknown", MAYBE]]) {
    const p = new Phone(), words = `It was ${state}`, c = await taken(p, t, { records: [mine("m1", state, words)] });
    closes(c);
    assert.deepEqual(await toast(p, /deliver/), [title, `“${words}”`], how);
    assert.equal(await shared(p, c), words);
  }
  // One that names all of them leaves it out if it is in the conversation, or will be.
  const p = new Phone(), c = await taken(p, t, { records: [mine("m1", "sent", "It was sent")] });
  c.say("gone", { sid: "s", why: "turned off", left: [], maybe: [] });
  await toast(p, /^Session closed/);
  assert.equal(await shared(p, c), "");
  assert.equal((await p.toasts()).length, 1);
});

test("a session is turned off from the phone, which says so if the computer can't write that down: it would be on again after a restart", { skip }, async (t) => {
  for (const unwritten of [undefined, false, true]) { // an older computer doesn't say
    const p = new Phone(), c = await taken(p, t, { on: (url) => {
      if (url !== "/api/sessions/s/off") return null;
      c.say("gone", { sid: "s", why: "turned off from a phone", left: [], maybe: [] });
      return { body: { ok: true, unwritten } };
    } });
    await p.do("stopSharing");
    const all = [["Session closed", "Turned off from a phone."], ["Your computer couldn't write that down", "The session is off. It would be on again after a restart of slash-rc. Is the disk full?"]];
    assert.deepEqual((await p.toasts()).sort(), all.slice(0, unwritten ? 2 : 1)); // the answer can be there before the word that it's over
  }
});

test("a session closes while a message is to be sent again: its words are in the box again, once, and nothing else is said about it", { skip }, async (t) => {
  const NO = { status: 404, body: { code: "gone", error: "That session isn't shared with this phone any more." } }, CLOSED = { status: 404, body: { ...NO.body, closed: true } }, words = "Ticket 4711 gets the old prices";
  // Whether the computer still has it by then, and what it answers. Without an answer the phone starts a new connection. At home the answer can be
  // there before the word that the session is closed, by so many ms: only an older computer doesn't say in it that this is why.
  for (const [has, answer, ahead] of [[true, NO], [false, { status: 200, body: { ok: true } }], [false, NO], [true, null], [false, null], [true, NO, 100], [false, NO, 100], [true, CLOSED], [true, CLOSED, 600]]) {
    const p = new Phone();
    let say;
    const c = await taken(p, t, { records: [mine("m1", "failed", words)], async on(url, b, res) {
      if (!url.endsWith("/unsend")) return;
      await new Promise((r) => { say = r; });
      return answer ?? void res.destroy();
    } });
    const again = p.do("again", { message: "m1" });
    await until(() => say, "the computer to be asked for it");
    if (ahead) { say(); await sleep(ahead); }
    c.say("gone", { sid: "s", why: "the session has ended", left: has ? [{ id: "m1", text: words, state: "failed" }] : [] });
    await toast(p, /deliver/);
    say();
    await again;
    await sleep(100);
    assert.deepEqual(await p.toasts(), [["Session closed", "The session has ended."], ["Your message wasn't delivered", `“${words}”`]]);
    assert.equal(await shared(p, c), words);
    assert.ok(!c.asked.some((x) => x.endsWith("/send")));
  }
});

test("the same with a real computer: its answer says that the whole session is over, whichever of the two words comes first", { skip }, async (t) => {
  const text = "Ticket 4711 gets the old prices";
  for (const isAnswerFirst of [false, true]) {
    const w = await World.start(t), { p, d, wire } = w, c = w.s.courier("c1", { take: () => "failed" });
    await w.session("production");
    await p.do("send", { text });
    const { id } = await p.sees((x) => x.items.find((i) => i.state === "failed"), "it to be refused");
    c.running = false;
    wire.which = /\/unsend$/;
    wire.hold();
    const again = p.do("again", { message: id });
    await until(() => wire.held, "the computer to be asked for it");
    if (isAnswerFirst) wire.hush();
    await d.call("POST", "/local/session/off", { sid: "atlas" });
    if (!isAnswerFirst) await toast(p, /deliver/);
    wire.release();
    await again;
    await sleep(600);
    if (isAnswerFirst) assert.deepEqual(await p.toasts(), []);
    wire.speak();
    await toast(p, /deliver/);
    assert.deepEqual((await p.toasts()).map(([title]) => title), ["Session closed", "Your message wasn't delivered"]);
    await w.session("atlas");
    assert.equal((await p.open("atlas")).draft, text);
  }
});

test("what is written after “Send again” waits until the computer has let go of the old message, or it would get there first", { skip }, async (t) => {
  const { p, s, wire } = await World.start(t);
  let refuse = 1;
  const c = s.courier("c1", { take: () => (refuse-- > 0 ? "failed" : "ids") }), got = () => c.got.map((m) => m.text.replace(/^\[phone \S+\]\[\w+\] /, "")), box = async () => { const { draft, canSend } = await p.screen(); return [draft, canSend]; };
  t.after(() => { c.running = false; });
  await p.do("send", { text: "Delete the old branches" });
  const { id } = await p.sees((x) => x.items.find((i) => i.state === "failed"), "it to be refused");
  wire.which = /\/unsend$/;
  wire.hold();
  const again = p.do("again", { message: id });
  await until(() => wire.held, "the computer to be asked for it");
  await p.do("again", { message: id }); // nothing seems to happen, so somebody taps once more
  await p.do("send", { text: "Go ahead" });
  assert.deepEqual([await box(), wire.held], [["Go ahead", false], 1]);
  wire.release();
  await again;
  assert.deepEqual(await box(), ["Go ahead", true]);
  await p.do("send");
  await until(() => c.got.length > 2, "both", 15e3);
  assert.deepEqual(got(), ["Delete the old branches", "Delete the old branches", "Go ahead"]);
});

test("a picture that nobody has any more, or that this phone can't put back: its words are in the box again, and it says to choose the picture again", { skip }, async (t) => {
  const w = await World.start(t), { d, p, s, wire } = w, folder = path.join(d.dir, "pictures", s.sid);
  const empty = () => { for (const f of fs.readdirSync(folder)) fs.rmSync(path.join(folder, f)); };
  const send = async (text) => { await p.do("attach", { files: [pictureFile(t, png(700, 500))] }); await p.sees((x) => x.pictures[0]?.ready, "it to be ready"); await p.do("send", { text }); };
  const waits = (text) => p.sees((x) => x.items.some((i) => i.text === text && i.state === "queued"), `"${text}" to wait`, 15e3);
  // Somebody deletes it on the computer before the words are there. This phone has a copy, so it can go again.
  wire.hold();
  const sent = send("The button is cut off");
  await until(() => wire.held, "the words to be on their way", 15e3);
  empty();
  wire.release();
  await sent;
  const { id } = await p.sees((x) => x.items.find((i) => i.state === "notsent"), "it to say so", 15e3);
  await p.do("again", { message: id });
  await waits("The button is cut off");
  await send("And so is this one");
  await waits("And so is this one");
  // The tool takes neither, and the app has been ended since: its copies are gone.
  const c = s.courier("c1", { take: () => { c.running = false; return "failed"; } }), q = new Phone();
  await p.sees((x) => x.items.filter((i) => i.state === "failed").length === 2, "both to have failed", 15e3);
  await p.do("drop", { on: p.on });
  await q.do("add", { entry: p.news.findLast((n) => n.e === "added").entry });
  q.on = q.news.findLast((n) => n.e === "added").on;
  await q.do("connect", { on: q.on });
  await q.open("atlas");
  const other = await d.phone("Another phone"), again = async (text) => q.do("again", { message: (await q.message(text)).id });
  await other.open("atlas");
  for (let n = 1; n <= 20; n++) await other.send(`Number ${n}`);
  await again("The button is cut off");
  assert.deepEqual(await toast(q, /^Not sent .*many/), ["Not sent", "Too many messages are waiting already. Choose the pictures again."]);
  assert.equal((await q.screen()).draft, "The button is cut off");
  empty();
  await again("And so is this one");
  assert.deepEqual(await toast(q, /^Not sent .*picture any more/), ["Not sent", "Your computer doesn't have this picture any more, so nothing was sent. Choose the pictures again."]);
  assert.equal((await q.screen()).draft, "And so is this one\n\nThe button is cut off");
  await q.sees((x) => !x.items.some((i) => /^(failed|notsent)$/.test(i.state)), "neither to be left among the messages");
});

test("a message with a picture that nobody confirmed goes again, also when the app was ended since and its copy of the picture is gone", { skip }, async (t) => {
  const { p, s } = await World.start(t), first = s.courier("c1", { take: () => { first.running = false; return null; } });
  await p.do("attach", { files: [pictureFile(t, png(700, 500))] });
  const [{ id }] = (await p.sees((x) => x.pictures[0]?.ready && x, "it to be ready")).pictures;
  await p.do("send", { text: "The button is cut off" });
  await until(() => first.got.length, "it to be handed over", 15e3);
  // Its terminal was closed just then, and the session goes on in another one.
  let c = null;
  await until(async () => { c = s.courier("c2"); await sleep(400); return !c.exit; }, "the next one to listen", 15e3);
  t.after(() => { c.running = false; });
  const q = new Phone();
  await p.do("drop", { on: p.on });
  await q.do("add", { entry: p.news.findLast((n) => n.e === "added").entry });
  q.on = q.news.findLast((n) => n.e === "added").on;
  await q.do("connect", { on: q.on });
  await q.open("atlas");
  const lost = await q.sees((x) => x.items.find((i) => i.state === "unknown"), "it to be unconfirmed");
  assert.deepEqual([lost.words, lost.pictures], ["Not confirmed: it may have reached Claude. Check above before you send it again.", [id]]);
  await q.do("again", { message: lost.id });
  await until(() => c.got.length, "the message", 15e3);
  assert.equal(path.basename(/before you answer: (\/[^\]]+)\]/.exec(c.got[0].text)[1]), `${id}.png`);
});

test("a message that arrived stays on the screen until the conversation has it", { skip }, async (t) => {
  const w = await World.start(t), { p, wire } = w, shown = async () => (await p.screen()).items.filter((i) => i.kind === "message").map((i) => [i.text, i.state]);
  wire.hush();
  wire.lose = "answer";
  await p.do("send", { text: "Delete the old branch" });
  await until(() => wire.seen.some((x) => x.endsWith("/check")), "the phone to ask whether it arrived", 15e3);
  await until(async () => (await shown())[0]?.[1] !== "unsure", "the answer");
  await sleep(300);
  assert.deepEqual(await shown(), [["Delete the old branch", "accepted"]], "nobody writes it a second time");
  wire.speak();
  await until(async () => isDeepStrictEqual(await shown(), [["Delete the old branch", "queued"]]), "it to show as the computer has it");
  // The next ones are in the conversation already when all of that comes anew, and only then the computer says that it has them: by its answer,
  // or when it is asked. Nothing more comes about them.
  const c = w.s.courier(), taken = async (text) => { await until(() => c.got.at(-1)?.text.endsWith(text), "the session to take it", 15e3); w.s.write(fromInbox(20 + c.got.length, c.got.at(-1).text)); };
  t.after(() => { c.running = false; });
  await taken("Delete the old branch");
  await until(async () => !(await shown()).length, "the conversation to have it", 15e3);
  for (const [text, lose, state] of [["And the new one", "answer", "unsure"], ["Thanks", "time", "sending"]]) {
    Object.assign(wire, { which: /\/(send|check)$/, lost: 0, lose });
    wire.hush();
    await p.do("send", { text });
    await until(() => wire.lost, "it to be on its way", 15e3);
    if (lose === "answer") {
      wire.hold();
      await until(() => wire.held, "the phone to ask", 15e3);
    }
    const said = (x) => x.ready && x.items.some((i) => i.kind === "user" && i.text === text), other = await w.phone("Another");
    await taken(text);
    await other.open("atlas");
    await other.sees(said, "the conversation to have it", 15e3);
    await p.do("open", { on: p.on, session: "atlas", fresh: true });
    await p.do("retry");
    await p.sees(said, "it to come back", 15e3);
    assert.deepEqual(await shown(), [[text, state]]);
    lose === "answer" ? wire.release() : wire.speak();
    await until(async () => (await shown())[0]?.[1] !== state, "the computer to say so", 15e3);
    assert.deepEqual(await shown(), [], `${text}: it shows once`);
  }
});

test("a message that waits behind another one stays on the screen when it goes, though the conversation was read anew meanwhile", { skip }, async (t) => {
  const { d, p, wire } = await World.start(t), shown = async () => (await p.screen()).items.filter((i) => i.kind === "message").map((i) => [i.text, i.state]);
  await p.do("attach", { files: [pictureFile(t, png(700, 500))] });
  await p.sees((x) => x.pictures[0]?.ready, "it to be ready");
  wire.which = /\/picture$/;
  wire.hold();
  await p.do("send", { text: "Look" });
  await until(() => wire.held, "the picture to be on its way");
  await p.do("send", { text: "Is it the same on the iPad?" });
  await p.do("open", { on: p.on, session: "atlas", fresh: true });
  await p.sees((x) => x.ready, "the conversation again");
  wire.hush(); // the computer's own word on both is late
  wire.release();
  await until(async () => (await d.call("GET", "/local/status")).sessions[0].queued === 2, "both to be there", 15e3);
  await sleep(300);
  assert.deepEqual(await shown(), [["Look", "accepted"], ["Is it the same on the iPad?", "accepted"]]);
  wire.speak();
  await until(async () => isDeepStrictEqual(await shown(), [["Look", "queued"], ["Is it the same on the iPad?", "queued"]]), "both to show as the computer has them");
});

test("the computer has a message, and the phone loses the connection before it hears more: if the session is closed by then, it says so", { skip }, async (t) => {
  const w = await World.start(t), { d, p, wire } = w, off = () => d.call("POST", "/local/session/off", { sid: "atlas" });
  await w.session("production");
  const taken = async (text) => { wire.hush(); await p.do("send", { text }); await until(async () => (await p.message(text)).state === "accepted", "the computer to have it"); };
  await taken("The customer wants the old prices");
  wire.cut();
  await off();
  await wire.mend();
  await p.do("retry");
  assert.deepEqual(await toast(p, /^Your message/), ["Your message may not have been delivered", "“The customer wants the old prices”"]);
  w.s = await w.session("atlas");
  assert.equal((await p.open("atlas")).draft, "The customer wants the old prices");
  // If the phone is there, the computer says how far each has got. The tool has taken this one, and the conversation hasn't shown it.
  await p.do("type", { text: "" });
  const c = w.s.courier();
  t.after(() => { c.running = false; });
  await taken("Thanks");
  await p.do("open", { on: p.on, session: "production" });
  await until(() => c.got.length, "the session to take it", 15e3);
  await off();
  wire.speak();
  await until(async () => !(await p.computer()).sessions.some((x) => x.id === "atlas"), "it to be closed", 15e3);
  await sleep(200);
  assert.deepEqual((await p.toasts()).filter((x) => /Thanks/.test(x.join())), [["Your message may not have been delivered", "“Thanks”"]]);
});

test("what was written behind a message goes if that one got there, also when its answer is lost, but not if it failed or somebody took it back", { skip }, async (t) => {
  const { p, s, d, wire } = await World.start(t), other = await d.phone("Another phone"), got = (c) => c.got.map((m) => m.text.split("] ")[1]);
  await other.open("atlas");
  // The first of two: its answer is late, and the computer shows it. Then something becomes of it, and the answer never comes, or only then.
  const two = async (one, behind, then, answers = false) => {
    wire.lose = "time";
    await p.do("send", { text: one });
    const { id } = await p.sees((x) => x.items.find((i) => i.text === one && /^(queued|handed|sent|failed)$/.test(i.state)), `"${one}" to show`);
    await p.do("send", { text: behind });
    await then(id);
    answers ? wire.speak() : wire.swallow();
  };
  const gone = (id) => p.sees((x) => !x.items.some((i) => i.id === id), "it to be gone");
  const stays = async (text) => assert.equal((await p.sees((x) => x.items.find((i) => i.text === text && i.state === "notsent"), `"${text}" to say that it didn't go`, 15e3)).words, "Not sent: it didn't reach your computer.");
  const back = { "taken back here": (id) => p.do("discard", { message: id }), "taken back elsewhere": (id) => other.post("unsend", { id }) };
  for (const [what, take] of Object.entries(back)) for (const answers of [false, true]) {
    const behind = `Go ahead, ${what}${answers ? ", and answered then" : ""}`;
    await two("Delete the old branches", behind, async (id) => { await take(id); await gone(id); }, answers);
    await stays(behind);
  }
  // Its answer comes while it is being taken back.
  await two("Delete the old branches", "Go ahead", async (id) => {
    wire.which = /\/unsend$/;
    wire.hold();
    const taken = p.do("discard", { message: id });
    await until(() => wire.held, "that to be on its way");
    wire.speak();
    await sleep(200);
    wire.release();
    await taken;
    wire.which = /\/send$/;
  });
  await stays("Go ahead");
  let how = "failed";
  const c = s.courier("c1", { take: () => how });
  t.after(() => { c.running = false; });
  await two("Restart staging", "Then the tests", () => p.sees((x) => x.items.some((i) => i.text === "Restart staging" && i.state === "failed"), "it to have failed"));
  await stays("Then the tests");
  assert.deepEqual(got(c), ["Restart staging"]);

  how = "ids";
  await two("Now the tags", "And push", () => p.sees((x) => x.items.some((i) => i.text === "Now the tags" && i.state === "sent"), "it to show as sent"));
  await until(() => c.got.length === 3, "the one behind it", 15e3);
  await two("Then the docs", "And publish them", async (id) => {
    await until(() => c.got.length === 4, "it to arrive");
    s.write(fromInbox(40, c.got.at(-1).text));
    await gone(id);
    await p.sees((x) => x.items.some((i) => i.kind === "user" && i.text === "Then the docs"), "it to be in the conversation");
  });
  await until(() => c.got.length === 5, "the one behind it", 15e3);
  assert.deepEqual(got(c).slice(1), ["Now the tags", "And push", "Then the docs", "And publish them"]);
});

test("a computer whose disk is full takes no picture along: all of it stays on the phone, and goes once there is room", { skip }, async (t) => {
  const { p, s, d, wire } = await World.start(t), dir = path.join(d.dir, "pictures", "atlas"), picture = pictureFile(t, png(60, 40));
  t.after(() => { try { fs.chmodSync(dir, 0o700); } catch { /* it has gone */ } });
  const attach = async () => { await p.do("attach", { files: [picture] }); await p.sees((x) => x.pictures[0]?.ready, "it to be ready"); };
  // Its pictures are there, and nothing more can be written when the rest comes.
  const full = async (which, send) => {
    wire.which = which;
    wire.hold();
    const sent = send();
    await until(() => wire.held, "the rest to be on its way");
    fs.chmodSync(dir, 0o500);
    wire.release();
    await sent;
  };
  await attach();
  await full(/\/send$/, () => p.do("send", { text: "Look" }));
  assert.deepEqual(await toast(p, /^Not sent/), ["Not sent", "Your computer couldn't take this message. Its disk may be full."]);
  const { draft, pictures, items } = await p.screen();
  assert.deepEqual([draft, pictures.length, items.some((i) => i.kind === "message")], ["Look", 1, false]);
  fs.chmodSync(dir, 0o700);
  await p.do("send");
  await p.sees((x) => x.items.some((i) => i.text === "Look" && i.state === "queued"), "it to go", 15e3);

  const q = s.ask("AskUserQuestion", { questions: [{ question: "Which header?", header: "Header", options: [{ label: "Red" }, { label: "Blue" }] }] }), is = outcome(q);
  await p.card();
  await attach();
  await full(/\/pending\//, () => p.do("send", { text: "Like this one" }));
  const card = await p.card((x) => x.problem);
  assert.deepEqual([card.problem, is.is], ["Your computer couldn't take this answer. Its disk may be full.", null]);
  fs.chmodSync(dir, 0o700);
  await p.choose(card, "answer");
  assert.match((await q.answer).decision.updatedInput.answers["Which header?"], /^Like this one/);
});

test("a phone that sleeps for longer than a moment: what waited doesn't go when it wakes up, and one tap sends it again", { skip }, async (t) => {
  const { p, s, wire: w } = await World.start(t), c = s.courier(), file = pictureFile(t, png(700, 500, { at: speckled })), became = async () => (await p.screen()).items.filter((i) => i.kind === "message").map((i) => [i.text, i.state]);
  t.after(() => { c.running = false; });
  w.which = /\/picture$/;
  w.hold();
  await p.do("attach", { files: [file] });
  await p.sees((x) => x.pictures[0]?.ready, "it to be ready");
  await p.do("send", { text: "Delete only what is marked here" });
  await p.do("send", { text: "Go ahead" });
  const q = s.ask("AskUserQuestion", { questions: [{ question: "Which one?", header: "Which", options: [{ label: "Red" }, { label: "Blue" }] }] }), is = outcome(q);
  const card = await p.card();
  await p.do("attach", { files: [file] });
  await p.sees((x) => x.pictures[0]?.ready, "it to be ready");
  const sent = p.do("send", { text: "Like this one" });
  await until(() => w.held === 2, "both pictures to be on their way");
  await sleeps(21);
  w.release();
  await sent;
  assert.equal(p.news.filter((m) => m.e === "hello").length, 1, "it is still the same connection");
  assert.equal((await p.card()).problem, "Not sent: the pictures didn't reach your computer. Try again.");
  await until(async () => isDeepStrictEqual(await became(), [["Delete only what is marked here", "notsent"], ["Go ahead", "notsent"]]), "both to say that they didn't go");
  await sleep(500);
  assert.deepEqual([c.got.length, is.is], [0, null]);
  await p.choose(card, "answer");
  assert.match((await q.answer).decision.updatedInput.answers["Which one?"], /^Like this one/);
  for (const m of (await p.screen()).items.filter((i) => i.kind === "message")) await p.do("again", { message: m.id });
  await until(() => c.got.length === 2, "both");
  assert.deepEqual(c.got.map((m) => /Go ahead/.test(m.text)), [false, true]);
});

test("a message is sent again while the connection goes: nothing goes by itself, and its words aren't lost", { skip }, async (t) => {
  let refuse = 3;
  const w = await World.start(t), { p, s, wire } = w, c = s.courier("c1", { take: () => (refuse-- > 0 ? "failed" : "ids") });
  t.after(() => { c.running = false; });
  const fails = async (text) => { await p.do("send", { text }); return p.sees((x) => x.items.find((i) => i.text === text && i.state === "failed"), `"${text}" to have failed`, 15e3); };
  const waits = (text, state) => p.sees((x) => { const all = x.items.filter((i) => i.text === text); return x.ready && all.length === 1 && all[0].state === state && all[0]; }, `"${text}" to be there once, and to say that it didn't go`, 15e3);
  // The connection that somebody wanted this on is over when it gets there: the computer doesn't let go of the old one.
  const one = await fails("Restart staging");
  wire.which = /\/unsend$/;
  wire.hold();
  const again = p.do("again", { message: one.id });
  await until(() => wire.held, "it to be on its way");
  await w.reconnect();
  wire.release();
  await again;
  await toast(p, /^Couldn't do that That came too late, so it wasn't used\./);
  await waits("Restart staging", "failed");
  // Or its answer is lost. Whether it has let go of it or not, which only the next connection tells: here it stays what it was.
  const two = await fails("Then the tests"), three = await fails("Then the docs");
  for (const [m, lose] of [[two, "answer"], [three, "request"]]) {
    wire.hush();
    wire.lose = lose;
    await p.do("again", { message: m.id });
    await toast(p, /^Couldn't do that Couldn't reach your computer\.$/);
    await waits(m.text, "failed");
  }
  await sleep(300);
  assert.equal(c.got.length, 3, "the three that failed");
  for (const { text } of [one, two, three]) {
    await p.do("again", { message: (await waits(text, "failed")).id });
    await until(() => c.got.length > 3 && c.got.at(-1).text.endsWith(text), "it to go once somebody wants that", 15e3);
  }
  assert.equal(c.got.length, 6);
  await p.sees((x) => !x.items.some((i) => i.state === "failed"), "none of the old ones to be left");
});

test("an older computer lets go of a message also when the connection that this was asked for on is over: the message stays on the phone, and doesn't go by itself", { skip }, async (t) => {
  const records = [mine("m1", "failed", "Restart staging")], p = new Phone();
  let say;
  const c = await taken(p, t, { records, async on(url) { if (url.endsWith("/unsend")) await new Promise((r) => { say = r; }); } });
  const again = p.do("again", { message: "m1" }), hellos = () => p.news.filter((m) => m.e === "hello").length, before = hellos();
  await until(() => say, "it to be on its way");
  records.length = 0;
  await p.do("retry");
  await until(() => hellos() > before, "the phone to be back");
  say();
  await again;
  const [m] = (await p.sees((x) => x.ready && x.items.some((i) => i.state === "notsent") && x, "it to say that it didn't go")).items;
  assert.equal(m.text, "Restart staging");
  await sleep(300);
  assert.ok(!c.asked.some((x) => x.endsWith("/send")));
  await p.do("again", { message: m.id });
  await until(() => c.asked.filter((x) => x.endsWith("/send")).length === 1, "it to go once somebody wants that");
});

for (const cloud of [false, true]) {
  const on = (name, run, options = {}) => test(`${cloud ? "through a relay" : "at home"}: ${name}`, { skip, ...options }, (t) => run(t, (more) => World.start(t, { cloud, ...more })));

  on("a session is read, followed, and written to", async (t, world) => {
    const { p, s, d } = await world({ open: false });
    const c = await until(async () => { const c = await p.computer(); return c.sessions.length && c; }, "the list");
    assert.deepEqual([c.state, c.sessions], ["live", [{ id: "atlas", state: "Not reachable", waits: null }]]);
    assert.equal(c.name, (await import("node:os")).hostname().split(".")[0]);
    assert.deepEqual((await p.open("atlas")).items.map(text), ["Hello", "Hi there."]);
    s.write(use(3, "m3", "t1", "Bash", { command: "npm test" }), use(4, "m4", "t2", "Read", { file_path: "a.txt" }), result(5, "t1", "12 tests passed"), say(6, "m6", "All pass."));
    const now = await p.sees((x) => x.items.length === 4, "the reply");
    assert.deepEqual(now.items.map(text), ["Hello", "Hi there.", "Bash,Read", "All pass."]);
    assert.match(await p.do("output", { call: "t1" }), /12 tests passed/);

    // What the model thinks stands where it was thought, and is no answer.
    s.write(think(7, "m7", "The changelog is missing."), use(8, "m8", "t3", "Read", { file_path: "b.txt" }), think(9, "m9", "It has no entry yet."));
    const thinks = await p.sees((x) => x.items.length === 7, "what it thinks");
    assert.deepEqual(thinks.items.slice(4).map((i) => [text(i), !!i.thought]), [["The changelog is missing.", true], ["Read", false], ["It has no entry yet.", true]]);
    assert.equal(thinks.latest, "All pass.");

    // A message while it is busy.
    await p.do("send", { text: "  Run the linter too  " });
    assert.equal((await p.sees((x) => x.items.find((i) => i.state === "queued"), "the message to wait")).words, "Waiting for the session");
    const courier = s.courier();
    await until(() => courier.got.length, "it to arrive");
    s.write(fromInbox(40, courier.got[0].text));
    await p.sees((x) => !x.items.some((i) => i.kind === "message"), "it to be part of the conversation");
    assert.equal((await p.screen()).items.filter((i) => text(i) === "Run the linter too").length, 1);
    assert.equal(courier.got.length, 1);
    courier.running = false;
    assert.deepEqual((await d.call("GET", "/local/status")).devices.map((x) => x.name), ["iPhone"]);
  });

  on("a prompt is allowed, denied, allowed for the session, or left to the computer", async (t, world) => {
    const { p, s } = await world();
    const one = s.ask("Bash", { command: "npm test \u202e--zone=UTC", description: "Run the tests" }, rule("npm test *"));
    let c = await p.card();
    assert.deepEqual([c.title, c.open, c.whole, c.rule, c.blocks], ["Run this command?", true, true, true, ["npm test [right-to-left override]--zone=UTC"]]);
    assert.deepEqual(c.warnings, ["Has a character you couldn't see. It is marked by number, like U+200B."]);
    assert.match(c.status, /^Connected to .+\. It asks there too: the first answer counts\.$/);
    await p.choose(c, "allow");
    assert.equal((await one.answer).decision.behavior, "allow");
    assert.equal((await p.card()).ending, "Allowed");
    await p.sees((x) => !x.cards.length, "the card to go");

    const two = s.ask("Bash", { command: "git push --force" });
    c = await p.card();
    assert.equal(c.rule, false, "nothing to allow for the session");
    await p.choose(c, "session");
    await p.choose(c, "deny");
    assert.equal((await two.answer).decision.behavior, "deny");
    assert.equal((await p.card()).ending, "Denied");

    const three = s.ask("Bash", { command: "npm test" }, rule("npm test *"));
    await p.choose(await p.card((x) => x.current && !x.ending), "session");
    assert.equal((await three.answer).decision.updatedPermissions[0].destination, "session");

    const four = s.ask("Bash", { command: "npm run lint" });
    await p.choose(await p.card((x) => x.current && !x.ending), "leave");
    assert.deepEqual(await four.answer, {});
    assert.equal((await p.card((x) => x.blocks[0] === "npm run lint")).ending, "Left for the computer");
  });

  on("a plan and questions", async (t, world) => {
    const { p, s } = await world();
    const plan = s.ask("ExitPlanMode", { plan: "1. Read\n2. Write" });
    let c = await p.card();
    assert.deepEqual([c.kind, c.title, c.blocks], ["plan", "Start on this plan?", ["1. Read\n2. Write"]]);
    await p.choose(c, "allow");
    assert.equal((await plan.answer).decision.behavior, "allow");

    const ask = () => s.ask("AskUserQuestion", { questions: [
      { question: "Which zones?", header: "Zones", multiSelect: true, options: [{ label: "UTC", description: "CI" }, { label: "New York", description: "Here" }] },
      { question: "Which database?", header: "DB", options: [{ label: "SQLite" }, { label: "Postgres" }] },
    ] });
    let h = ask();
    c = await p.card((x) => x.kind === "question");
    assert.deepEqual([c.title, c.questions, c.page], ["Claude has 2 questions", ["Which zones?", "Which database?"], 0]);
    assert.equal(await p.choose(c, "answer", { answers: [{ picked: [0] }] }), null, "one has no answer yet");
    await p.choose(c, "answer", { answers: [{ picked: [1, 0, 0] }, { picked: [0], other: " DuckDB, please " }] });
    assert.deepEqual((await h.answer).decision.updatedInput.answers, { "Which zones?": "UTC, New York", "Which database?": "DuckDB, please" });
    assert.equal((await p.card((x) => x.kind === "question")).ending, "Answered");
    await p.sees((x) => !x.cards.length, "the card to go");

    // In one's own words, from the message box: each goes to the question that is on the screen.
    h = ask();
    c = await p.card((x) => x.kind === "question");
    await p.do("type", { text: "Whatever the server uses" });
    let screen = await p.screen();
    assert.deepEqual([screen.hint, screen.note, screen.sends], ["Or answer in your own words", "Sending this answers the question above.", "Send answer"]);
    await p.do("send", { text: "Whatever the server uses" });
    assert.equal((await p.card()).page, 1);
    await p.do("send", { text: "yes" });
    assert.deepEqual((await h.answer).decision.updatedInput.answers, { "Which zones?": "Whatever the server uses", "Which database?": "yes" });
    screen = await p.screen();
    assert.deepEqual([screen.items.filter((i) => i.kind === "message").length, screen.hint], [0, "Message Claude"]);
    await p.sees((x) => !x.cards.length, "the card to go");

    // Two that take no words from the message box, and a way out.
    await s.event("prompt", { at: Date.now() });
    h = s.ask("AskUserQuestion", { questions: [{ question: "Which key?", options: [{ label: "The old one" }], other: false }, { question: "Its passphrase?", options: [], secret: true }] });
    c = await p.card((x) => x.kind === "question");
    await p.do("send", { text: "Neither" });
    screen = await p.screen();
    assert.deepEqual([screen.draft, screen.hint, screen.note, screen.stops], ["Neither", "Choose above", "This question takes only the answers above.", false]);
    p.choose(c, "stop");
    assert.equal((await h.answer).decision.behavior, "deny");
    assert.equal((await p.card((x) => x.id === c.id && x.ending)).ending, "Stopped");
    await toast(p, /^Stopping /);
  });

  on("several requests: one is open, the others wait below it, and the list has the one that has waited longest", async (t, world) => {
    const { p, s } = await world();
    const first = s.ask("Bash", { command: "npm test\nnpm run lint" });
    await p.card();
    s.ask("Write", { file_path: "src/retry.js", content: "a" });
    s.ask("mcp__zones__list", {});
    let { cards } = await p.sees((x) => x.cards.length === 3 && x, "all three");
    assert.deepEqual(cards.map((c) => [c.title, c.gist, c.current]), [["Run this command?", "npm test\nnpm run lint", true], ["Write this file?", "src/retry.js", false], ["Allow list?", "list", false]]);
    assert.deepEqual((await p.computer()).sessions, [{ id: "atlas", state: "Needs you", waits: "npm test\nnpm run lint" }]);
    await p.do("turn", { card: cards[2].id });
    ({ cards } = await p.screen());
    assert.deepEqual(cards.map((c) => c.current), [false, false, true]);
    await p.choose(cards[2], "deny");
    await p.sees((x) => x.cards.length === 2 && x.cards[0].current, "the first to be open again");
    await p.choose(cards[0], "allow");
    assert.equal((await first.answer).decision.behavior, "allow");
    await p.sees((x) => x.cards.length === 1 && x.cards[0].current && x.cards[0].title === "Write this file?", "the one that is left");
  });

  on("words while a request is open deny it and go to the session, but never allow anything", async (t, world) => {
    const w = await world(), { p, s, d } = w, courier = s.courier();
    const h = s.ask("Bash", { command: "rm -rf ./data" }), is = outcome(h);
    await p.card();
    assert.deepEqual([(await p.screen()).hint, (await p.screen()).note], ["Tell Claude what to do instead", null]);
    for (const text of ["yes", "OK!", "Yes, go ahead.", "Not now", "no"]) await p.do("send", { text });
    await toast(p, /^Nothing was sent A yes or no in words doesn't count here/);
    let screen = await p.screen();
    assert.deepEqual([is.is, courier.got.length, screen.draft, screen.note, screen.sends], [null, 0, "no", "Sending this denies the request and tells Claude this.", "Deny and send"]);
    await p.do("send", { text: "Only ./data/tmp" });
    assert.equal((await h.answer).decision.behavior, "deny");
    await until(() => courier.got.length, "the words");
    assert.match(courier.got[0].text, /\] Only \.\/data\/tmp$/);
    assert.equal((await p.screen()).draft, "");

    // The Deny doesn't arrive, or somebody has allowed it meanwhile: then the words go nowhere, and stay where they were typed.
    w.wire.which = /\/pending\//;
    const next = s.ask("Bash", { command: "make" });
    await p.card((x) => x.current && !x.ending);
    w.wire.lose = "request";
    await p.do("send", { text: "Tag it first" });
    await p.card((x) => x.open && /Choose again\.$/.test(x.problem));
    assert.deepEqual([(await p.screen()).draft, courier.got.length], ["Tag it first", 1]);
    const other = await w.phone("Other phone");
    await other.open("atlas");
    const theirs = await other.card();
    // Both at once. If this phone's Deny is the second, its words were about something that is over.
    const [, , { decision }] = await Promise.all([other.choose(theirs, "allow"), p.do("send"), next.answer]);
    screen = await p.screen();
    if (decision.behavior === "allow") {
      await toast(p, /^Your message wasn't sent The request had been answered already/);
      assert.deepEqual([screen.draft, courier.got.length], ["Tag it first", 1]);
    } else {
      assert.equal(screen.draft, "");
      await until(() => courier.got.length === 2, "the words");
    }
    assert.equal((await d.call("GET", "/local/status")).sessions[0].queued, 0);
    courier.running = false;
  });

  on("words begun for one request don't go to the next, nor out as a message, unless somebody says so", async (t, world) => {
    const { p, s } = await world(), courier = s.courier();
    const ask = async (command) => { const h = s.ask("Bash", { command }); return [h, await p.card((x) => x.blocks[0] === command)]; };
    const send = (sure = false) => p.do("send", { sure }), screen = () => p.screen();
    const said = (n) => until(() => courier.got.length === n && courier.got[n - 1].text.split("] ")[1], "the words");

    // Begun before anything was asked.
    await p.do("type", { text: "Use the staging server" });
    const [first, one] = await ask("rm -rf ./data"), is = outcome(first);
    await send();
    let now = await screen();
    assert.deepEqual(now.doubt, ["A request came up", "Run this command?", "rm -rf ./data", "Sending this denies the request and tells Claude this.", "Deny and send"]);
    assert.deepEqual([now.draft, is.is, courier.got.length], ["Use the staging server", null, 0]);
    await p.do("cancel");
    await sleep(100);
    now = await screen();
    assert.deepEqual([now.doubt, now.draft, is.is, courier.got.length], [null, "Use the staging server", null, 0], "nothing happens after Cancel");
    // More words don't make them about something else, nor does a phone that corrects them, but others in place of all of them do.
    for (const text of ["Use the staging server, please", "use the staging server please.", "Please, use the staging server", "We have one for staging", "W"]) {
      await p.do("type", { text });
      await send();
      assert.equal((await screen()).doubt?.[0], "A request came up", text);
      await p.do("cancel");
    }
    for (const text of ["O", "Only ./data/tmp"]) await p.do("type", { text });
    await send();
    assert.equal((await first.answer).decision.behavior, "deny");
    assert.equal(await said(1), "Only ./data/tmp");
    await p.sees((x) => !x.cards.length, "the card to go");

    // Begun for one that was answered at the computer, while another took its place, and that one is answered while the phone asks.
    const [second] = await ask("make");
    await p.do("type", { text: "Tag it first" });
    const [third] = await ask("npm publish"), left = outcome(third);
    second.cancel();
    await p.card((x) => x.current && !x.ending && x.blocks[0] === "npm publish");
    await send();
    assert.deepEqual((await screen()).doubt.slice(0, 3), ["Another request is open now", "Run this command?", "npm publish"]);
    const [fourth, next] = await ask("git push");
    third.cancel();
    await p.card((x) => x.current && x.id === next.id);
    const open = outcome(fourth);
    await send(true);
    now = await screen();
    assert.deepEqual([now.doubt.slice(0, 3), now.draft, open.is, left.is, courier.got.length], [["Another request is open now", "Run this command?", "git push"], "Tag it first", null, "cancelled", 1], "it asks again");
    await send(true);
    assert.equal((await fourth.answer).decision.behavior, "deny");
    assert.equal(await said(2), "Tag it first");
    await p.sees((x) => !x.cards.length, "the card to go");

    // Or nothing took its place.
    const [fifth] = await ask("make install");
    await p.do("type", { text: "Not as root" });
    fifth.cancel();
    await p.sees((x) => !x.cards.length, "the card to go", 10e3);
    await send();
    now = await screen();
    assert.deepEqual([now.doubt, courier.got.length], [["That has been answered already", "Send this to Claude as a message?", "Send"], 2]);
    await send(true);
    assert.equal(await said(3), "Not as root");
    assert.deepEqual([(await screen()).draft, (await screen()).doubt], ["", null]);

    // Asked, asked again because the next one came up meanwhile, and then something else is written in its place: that is for what is open.
    const [sixth] = await ask("make clean");
    await p.do("type", { text: "Keep the cache" });
    sixth.cancel();
    await p.sees((x) => !x.cards.length, "the card to go", 10e3);
    await send();
    const [seventh] = await ask("make dist"), last = outcome(seventh);
    await send(true);
    assert.equal((await screen()).doubt?.[0], "A request came up");
    await p.do("cancel");
    for (const text of ["O", "Only the docs"]) await p.do("type", { text });
    await send();
    assert.equal((await until(() => last.is, "it to be denied", 15e3)).decision.behavior, "deny");
    assert.equal(await said(4), "Only the docs");
    await p.sees((x) => !x.cards.length, "the card to go");

    // A question is one too.
    await p.do("type", { text: "SQLite is fine" });
    const which = s.ask("AskUserQuestion", { questions: [{ question: "Which database?", options: [{ label: "Postgres" }] }] });
    await p.card((x) => x.kind === "question");
    await send();
    assert.deepEqual((await screen()).doubt, ["A question came up", "Claude has a question", "Which database?", "Sending this answers the question above.", "Send answer"]);
    await send(true);
    assert.deepEqual((await which.answer).decision.updatedInput.answers, { "Which database?": "SQLite is fine" });
    assert.equal(one.title, "Run this command?");
    courier.running = false;
  });

  on("an answer in one's own words that didn't count is in the message box again, but not what nobody should read", async (t, world) => {
    const w = await world(), { p, s } = w;
    const ask = (...questions) => s.ask("AskUserQuestion", { questions });
    const zones = { question: "Which zones?", options: [{ label: "UTC" }] }, key = { question: "Its passphrase?", options: [], secret: true }, base = { question: "Which database?", options: [{ label: "SQLite" }] };
    // Written, and before it was sent the question is answered elsewhere.
    let h = ask(zones, key, base);
    let c = await p.card((x) => x.kind === "question");
    await p.choose(c, "answer", { answers: [{ other: "Whatever the server uses" }, { other: "correct horse" }, { other: "" }] });
    await p.do("type", { text: "And then" });
    h.cancel();
    await toast(p, /^Your answer wasn't sent The question had been answered already\. What you wrote is in the message box\.$/);
    assert.equal((await p.screen()).draft, "Whatever the server uses\n\nAnd then");
    await p.sees((x) => !x.cards.length, "the card to go", 10e3);
    // It was meant for that question, so it doesn't go out as a message by itself.
    await p.do("send");
    assert.equal((await p.screen()).doubt[0], "That has been answered already");
    await p.do("cancel");
    await p.do("type", { text: "" });

    // Somebody looks at another session meanwhile.
    h = ask(zones, key, base);
    await p.do("type", { text: "" });
    c = await p.card((x) => x.kind === "question" && !x.ending);
    await p.choose(c, "answer", { answers: [{ other: "New York" }, { other: "correct horse" }, { other: "" }] });
    await w.session("borealis");
    await p.open("borealis");
    assert.equal((await p.screen()).draft, "", "it stays with its own session");
    await p.open("atlas");
    c = await p.card((x) => x.kind === "question" && !x.ending);
    assert.deepEqual([(await p.screen()).draft, c.page], ["New York", 0]);
    await p.do("send"); // and is still about this question
    await until(async () => (await p.card((x) => x.id === c.id)).page === 1, "the next one");
    assert.equal((await p.screen()).draft, "");
    h.cancel();
  });

  on("a Deny that counted although its answer was lost: the words with it stay, and the phone says so", async (t, world) => {
    const w = await world(), { p, s } = w, courier = s.courier();
    w.wire.which = /\/pending\//;
    const h = s.ask("Bash", { command: "rm -rf ./data" }), c = await p.card();
    w.wire.lose = "answer";
    p.do("send", { text: "Only ./data/tmp" });
    assert.equal((await h.answer).decision.behavior, "deny");
    assert.match((await p.card((x) => x.id === c.id && x.ending)).ending, /^Denied/);
    await toast(p, /^Your message wasn't sent The request had been answered already\. The message is still in the box\.$/);
    await sleep(200);
    assert.deepEqual([(await p.screen()).draft, courier.got.length], ["Only ./data/tmp", 0]);
    courier.running = false;
  });

  on("what can't be shown here, or done, can only be refused", async (t, world) => {
    const w = await world({ open: false }), { p, d } = w, tool = new Tool(d);
    t.after(() => tool.share.hangUp());
    await tool.share.command(cloud ? "cloud" : "");
    await until(async () => (await p.computer()).sessions.some((x) => x.id === tool.sid), "the session");
    await p.open(tool.sid);
    tool.share.turn("began");
    tool.ask({ id: "p1", ask: "permission", tool: "sudo", input: { prompt: "Password:" }, rule: "sudo *", unshown: true, notes: ["It needs a password."] });
    const c = await p.card();
    assert.deepEqual([c.title, c.whole, c.rule, c.blocks, c.warnings], ["Allow sudo?", false, false, [], ["This request can't be shown here, so it can only be allowed at the computer.", "It needs a password."]]);
    assert.deepEqual((await p.computer()).sessions.find((x) => x.id === tool.sid).state, "Needs you");
    for (const choice of ["allow", "session"]) assert.equal(await p.choose(c, choice), null);
    assert.equal(await p.choose(c, "deny"), "denied");
    assert.equal((await tool.answer("p1")).how, "denied");
    await p.sees((x) => !x.cards.length, "the card to go");

    // A question then says nothing but its notes. Nobody can refuse it here, no words are an answer to it, and there is no first answer that counts.
    tool.ask({ id: "p2", ask: "question", tool: "sudo", unshown: true, notes: ["It needs a password.", "This turn began away from the computer."] });
    const q = await p.card();
    assert.deepEqual([q.kind, q.title, q.gist, q.whole, q.blocks, q.questions], ["question", "Example has a question", "", false, [], []]);
    assert.deepEqual(q.warnings, ["This question can't be shown here, so it can only be answered at the computer.", "It needs a password.", "This turn began away from the computer."]);
    assert.match(q.status, /^Connected to [^.]+\.$/);
    assert.deepEqual(await p.do("send", { text: "hunter2" }).then(() => p.screen()).then((x) => [x.draft, x.hint, x.doubt, x.note]), ["hunter2", "Answer at the computer", null, "This question can't be answered here. Example waits for an answer at the computer."]);
    for (const choice of ["allow", "deny", "answer"]) assert.equal(await p.choose(q, choice), null, choice);
    assert.deepEqual([tool.got, tool.answers.length], [[], 1], "nothing has gone out");
    p.choose(q, "stop");
    await until(() => tool.stops === 1, "the stop");
    assert.equal((await tool.answer("p2")).how, "stopped");

    // The name of this program is in small letters at the beginning of a sentence, too.
    tool.share.end("slash-rc was updated in Example Tool");
    await toast(p, /^Session closed slash-rc was updated in Example Tool\.$/);
  });

  on("a question that can't be shown is still called one, and leaves two ways: the computer, or Stop", async (t, world) => {
    const { p, s } = await world(), options = [{ label: "One" }, { label: "Two" }];
    // Words begun before anything was asked, and it comes up while the phone asks whether they are for what came first.
    await p.do("type", { text: "The first one" });
    const before = s.ask("Bash", { command: "ls" });
    await p.card();
    await p.do("send");
    assert.equal((await p.screen()).doubt[1], "Run this command?");
    const long = s.ask("AskUserQuestion", { questions: [{ question: "x".repeat(210 * 1024), options }] });
    await p.sees((x) => x.cards.length === 2, "both");
    before.cancel();
    let c = await p.card((x) => x.current && x.kind === "question");
    await p.do("send", { sure: true });
    assert.deepEqual([(await p.screen()).doubt, (await p.screen()).draft], [null, "The first one"]);
    assert.deepEqual([c.kind, c.title, c.gist, c.whole, c.questions, c.warnings.length], ["question", "Claude has a question", "", false, [], 1]);
    assert.match(c.warnings[0], /^This question is too long to show here \(2\d\d KB\), so it can only be answered at the computer\.$/);
    // Words are no answer to it either.
    await p.do("send", { text: "The first one" });
    const screen = await p.screen();
    assert.deepEqual([screen.draft, screen.hint, screen.note], ["The first one", "Answer at the computer", "This question can't be answered here. Claude waits for an answer at the computer."]);
    for (const choice of ["allow", "deny", "answer"]) assert.equal(await p.choose(c, choice), null, choice);
    assert.equal(await p.choose(c, "leave"), "left");
    assert.deepEqual(await long.answer, {}, "it stays open at the computer");
    await p.sees((x) => !x.cards.length, "the card to go");
    // One that this version of the app can't lay out.
    const odd = s.ask("AskUserQuestion", { questions: [null] });
    c = await p.card();
    assert.deepEqual([c.title, c.warnings], ["Claude has a question", ["This question can't be shown here, so it can only be answered at the computer."]]);
    p.choose(c, "stop");
    assert.equal((await odd.answer).decision.behavior, "deny");
  });

  on("an answer in one's own words can be as long as a message, and a longer one says so", async (t, world) => {
    const { p, s } = await world(), h = s.ask("AskUserQuestion", { questions: [{ question: "What happened?", options: [{ label: "Nothing" }, { label: "Something" }] }] });
    const most = "It says so. ".repeat(2000).slice(0, 19999);
    await p.card();
    await p.do("send", { text: `${most}!!` });
    assert.equal((await p.card((x) => x.problem)).problem, "That answer is too long (20,000 characters at most).");
    await p.do("send", { text: `${most}!` });
    assert.equal((await h.answer).decision.updatedInput.answers["What happened?"], `${most}!`);
  });

  on("a session that takes no messages can be followed, and its prompts answered", async (t, world) => {
    const w = await world({ open: false }), { p } = w, s = await w.session("borealis", { inbox: false });
    await until(async () => (await p.computer()).sessions.length === 2, "the session");
    await p.open("borealis");
    await p.do("send", { text: "Hello" });
    let screen = await p.screen();
    assert.deepEqual([screen.deaf, screen.draft, screen.items.some((i) => i.kind === "message")], [true, "Hello", false]);
    assert.match(screen.note, /^This Claude Code can't take messages from a phone: that needs version .+ You can follow it and answer its prompts\.$/);
    const ask = s.ask("Bash", { command: "npm test" });
    await p.do("send", { text: "Not that" });
    screen = await p.screen();
    assert.deepEqual([screen.deaf, screen.draft], [true, "Not that"]);
    await p.choose(await p.card(), "allow");
    assert.equal((await ask.answer).decision.behavior, "allow");
    // An answer doesn't go the way that messages go.
    const h = s.ask("AskUserQuestion", { questions: [{ question: "Which database?", options: [{ label: "SQLite" }] }] });
    await p.card((x) => x.kind === "question" && x.current);
    assert.equal((await p.screen()).deaf, false);
    await p.do("send", { text: "DuckDB" });
    assert.deepEqual((await h.answer).decision.updatedInput.answers, { "Which database?": "DuckDB" });
  });

  on("a session that Claude's desktop app has closed can be read, and says what to do now", async (t, world) => {
    const w = await world({ open: false }), { p } = w, lines = [prompt(1, "p1", "What is left?"), say(3, "m1", "Two things."), stopHooks(5)].map(inApp), s = await w.session("borealis", { lines });
    await until(async () => (await p.computer()).sessions.length === 2, "the session");
    await p.open("borealis");
    await s.event("end", { reason: "other" });
    const closed = (i) => /^This session was closed in the Claude app\. .+ open it there and type \/slash-rc\b/.test(i.text);
    let screen;
    await until(async () => { screen = await p.screen(); return screen.deaf && screen.items.some(closed); }, "it to be closed, and to say so"); // two events
    assert.equal(screen.note, "This session is closed: nothing can be sent to it.");
    assert.equal(screen.items.filter(closed).length, 1);
    assert.ok(screen.items.some((i) => i.text === "Two things."));
    await p.do("send", { text: "The retries first" });
    screen = await p.screen();
    assert.deepEqual([screen.draft, screen.items.some((i) => i.kind === "message")], ["The retries first", false]);
    // Shared again, it takes what was written meanwhile.
    (await w.session("borealis", { lines })).courier();
    await until(async () => (await p.computer()).sessions.some((x) => x.id === "borealis" && x.state !== "offline"), "it to be back");
    await p.open("borealis");
    await until(async () => { screen = await p.screen(); return !screen.deaf; }, "the box");
    assert.deepEqual([screen.draft, screen.note || ""], ["The retries first", ""]);
  });

  on("answered at the computer, or on another phone first: this one says so, and its own late choice changes nothing", async (t, world) => {
    const w = await world({ config: { permissionTimeoutSec: 2 } }), { p, s } = w;
    s.write(use(3, "m3", "t1", "Bash", { command: "make" }));
    s.ask("Bash", { command: "make" });
    await p.card();
    s.write(result(4, "t1", "built"), turn(5));
    assert.equal((await p.card((x) => x.ending)).ending, "Allowed at the computer");
    await p.sees((x) => !x.cards.length, "the card to go");

    const other = await w.phone("Other phone");
    await other.open("atlas");
    const h = s.ask("Bash", { command: "make install" });
    const [mine, theirs] = [await p.card(), await other.card()];
    // Both at once: one of them counts.
    const [, answer] = await Promise.all([other.choose(theirs, "deny"), h.answer, p.choose(mine, "allow")]);
    const denied = answer.decision.behavior === "deny";
    await p.card((x) => x.id === mine.id && x.ending === (denied ? "Denied on Other phone" : "Allowed"));
    await other.card((x) => x.id === mine.id && x.ending === (denied ? "Denied" : "Allowed on iPhone"));

    // Nobody answers for as long as the tool waits.
    await p.sees((x) => !x.cards.length, "the card to go");
    s.ask("Bash", { command: "make clean" });
    assert.equal((await p.card((x) => x.blocks[0] === "make clean" && x.ending)).ending, "Only open at the computer now");
  });

  on("a choice that comes in late isn't used, and one that is lost can be made again", async (t, world) => {
    const w = await world(), { p, s } = w;
    w.wire.which = /\/pending\//;
    const h = s.ask("Bash", { command: "rm -rf ./data" }), is = outcome(h);
    let c = await p.card();
    w.wire.hold();
    p.choose(c, "allow");
    await until(() => w.wire.held, "the choice to be on its way");
    await w.reconnect();
    w.wire.release();
    await p.card((x) => /Choose again\.$/.test(x.problem));
    await sleep(200);
    assert.equal(is.is, null, "not allowed by what arrived after that");

    c = await p.card((x) => x.open);
    w.wire.lose = "request";
    await p.choose(c, "allow");
    await p.card((x) => x.open && x.problem === "Your choice didn't reach the computer. Choose again.");
    assert.deepEqual([w.wire.lost, is.is], [1, null]);
    await p.choose(await p.card(), "deny");
    assert.equal((await h.answer).decision.behavior, "deny");

    // One that did arrive, only the answer didn't.
    const next = s.ask("Bash", { command: "npm test" });
    c = await p.card((x) => x.current && !x.ending);
    w.wire.lose = "answer";
    p.choose(c, "allow");
    assert.equal((await next.answer).decision.behavior, "allow");
    assert.match((await p.card((x) => x.id === c.id && x.ending)).ending, /^Allowed/);
    if (!cloud) assert.equal(w.wire.seen.filter((x) => x === `/api/pending/${c.id}`).length, 1, "it went once");
  });

  on("Stop: one that comes in late stops nothing, and what is written after one goes after it", async (t, world) => {
    const w = await world(), { p, s, d } = w;
    w.wire.which = /\/interrupt$/;
    await p.do("stop");
    await toast(p, /Nothing to stop/);
    await s.event("prompt", { at: Date.now() });
    w.wire.hold();
    p.do("stop");
    await until(() => w.wire.held, "it to be on its way");
    await w.reconnect();
    const h = s.ask("Bash", { command: "npm test" }), is = outcome(h);
    await p.card();
    w.wire.release();
    await toast(p, /Couldn't stop it/);
    await sleep(200);
    assert.deepEqual([is.is, (await d.call("GET", "/local/interrupt?sid=atlas")).interrupt], [null, false]);

    await p.choose(await p.card(), "allow");
    assert.equal((await h.answer).decision.behavior, "allow");

    const waits = async () => (await d.call("GET", "/local/status")).sessions.find((x) => x.sid === "atlas").queued;
    w.wire.hold();
    p.do("stop");
    await until(() => w.wire.held, "it to be on its way");
    p.do("send", { text: "No, the other one" });
    await sleep(300);
    assert.equal(await waits(), 0, "it isn't there before the Stop");
    w.wire.release();
    await until(async () => (await waits()) === 1, "the message");
    await toast(p, /^Stopping /);

    // Without a word from the computer nobody knows whether it was stopped, and what was meant for after that doesn't go.
    w.wire.lose = "answer";
    p.do("stop");
    await until(() => w.wire.lost, "the Stop to be on its way");
    await p.do("send", { text: "Now the tests" });
    await p.sees((x) => x.items.some((i) => i.text === "Now the tests" && i.state === "notsent"), "what was written after it to stay here", 20e3);
    assert.equal(await waits(), 1);
    s.write(turn(9));
  });

  // docs/sync.md: "Nothing is done twice".
  on("what was written behind a message doesn't go without it, or by itself on another connection", async (t, world) => {
    const w = await world(), { p, s } = w, c = s.courier(), got = () => c.got.map((m) => m.text.split("] ")[1]), lost = (text) => p.sees((x) => x.items.find((i) => i.text === text && i.state === "notsent"), `"${text}" to say that it didn't go`, 30e3);
    t.after(() => { c.running = false; });
    w.wire.hold();
    await p.do("send", { text: "Delete only the branches on this list" });
    await until(() => w.wire.held, "the first to be on its way");
    await p.do("send", { text: "Go ahead" });
    await w.reconnect();
    w.wire.release(); // so the first gets there, at home at least, but on a connection that this phone has given up
    const { id, words } = await lost("Go ahead");
    assert.equal(words, "Not sent: it didn't reach your computer.");
    if (!cloud) await until(() => got().includes("Delete only the branches on this list"), "the first");
    await sleep(500);
    assert.ok(!got().includes("Go ahead"), "nothing goes by itself");
    await p.do("again", { message: id }); // they have seen what became of the other one
    await until(() => got().at(-1) === "Go ahead", "it to go once somebody wants that", 15e3);
    await p.do("send", { text: "And push" });
    await until(() => got().at(-1) === "And push", "what somebody writes now to go as ever", 15e3);
  });

  on("the last line says for how long the turn has been going on and what it is at, and nobody stops subagents that go on after it", async (t, world) => {
    const { p, s } = await world(), c = s.courier(), line = (is) => p.sees((x) => is.test(x.live ?? "") && x, `the line ${is}`);
    t.after(() => { c.running = false; });
    await s.event("prompt", { at: Date.now() });
    assert.equal((await line(/^\ds · Thinking…$/)).stops, true);
    s.write(use(40, "m40", "t40", "Agent", { description: "Check the parser", prompt: "…" }), launched(41, "t40", "h1"), use(42, "m40", "t42", "Bash", { command: "npm test", description: "Run the tests" }));
    const { calls } = (await line(/^\ds · Working… · 1 subagent at work$/)).items.at(-1);
    assert.deepEqual(calls.map((c) => c.does), ["Check the parser", "Run the tests"]);
    s.write(result(43, "t42", "ok"), say(44, "m44", "One still looks at it."), turn(45));
    await s.event("stop", { at: Date.now() });
    assert.equal((await line(/^1 subagent at work$/)).stops, false);
  });

  on("what a subagent asks: the box is for that, and what stops the turn stands with it", async (t, world) => {
    const { p, s, d } = await world(), c = s.courier();
    t.after(() => { c.running = false; });
    await s.event("prompt", { at: Date.now() });
    s.write(use(40, "m40", "t40", "Agent", { description: "Check the parser", prompt: "…" }), launched(41, "t40", "h1"));
    await p.sees((x) => x.stops, "the turn");
    const h = s.ask("Bash", { command: "ls" }, { agent_id: "h1", agent_type: "Explore" }), is = outcome(h), card = await p.card();
    assert.deepEqual([(await p.screen()).stops, card.hasStop], [false, true]);
    p.choose(card, "stop");
    await until(async () => (await d.call("GET", "/local/interrupt?sid=atlas")).interrupt || void (await sleep(50)), "Claude to be stopped");
    await toast(p, /^Stopping .* Its subagents go on\.$/);
    assert.equal(is.is, null, "nobody has answered what the subagent asks");
    await p.choose(await p.card((x) => x.open), "allow");
    assert.equal((await h.answer).decision.behavior, "allow");
    // An ordinary one has no such button: Deny does it.
    s.ask("Bash", { command: "ls -l" });
    const ordinary = await p.card((x) => !x.ending);
    assert.equal(ordinary.hasStop, false);
    await p.choose(ordinary, "deny");
    // One that is cut has it, too: nobody can deny it and tell Claude why. And with the turn it goes, since the subagent goes on.
    const long = s.ask("Write", { file_path: "/work/atlas/a.md", content: "x".repeat(400_000) }, { agent_id: "h1", agent_type: "Explore" }), cut = await p.card((x) => !x.ending);
    assert.deepEqual([cut.whole, cut.hasStop], [false, true]);
    s.write(say(44, "m44", "One still looks at it."), turn(45));
    await s.event("stop", { at: Date.now() });
    await p.sees((x) => !x.cards.find((y) => y.id === cut.id).hasStop, "nothing left to stop");
    long.cancel();
  });

  on("a message whose answer is lost is checked, not repeated", async (t, world) => {
    const w = await world(), { p } = w;
    w.wire.lose = "answer";
    await p.do("send", { text: "Arrived after all" });
    await until(() => w.wire.lost === 1, "the answer to be lost");
    assert.equal((await p.sees((x) => x.items.find((i) => i.state === "queued"), "it to show as the computer has it", 15e3)).text, "Arrived after all");
    w.wire.lose = "request";
    await p.do("send", { text: "Never arrived" });
    const lost = await p.sees((x) => x.items.find((i) => i.state === "notsent"), "it to say so", 15e3);
    assert.equal(lost.words, "Not sent: it didn't reach your computer.");
    await sleep(200);
    const all = async () => (await p.screen()).items.filter((i) => i.kind === "message").map((i) => [i.text, i.state]);
    assert.deepEqual(await all(), [["Arrived after all", "queued"], ["Never arrived", "notsent"]], "nothing was sent again by itself");
    await p.do("again", { message: lost.id });
    await until(async () => (await all()).every(([, state]) => state === "queued"), "the new one");
    assert.equal((await all()).length, 2);
    await p.do("discard", { message: (await p.message("Never arrived")).id });
    await until(async () => (await all()).length === 1, "it to be taken back");
  });

  on("pictures go along with a message: whole, no larger than they have to be, with nothing in them that they don't show, and another phone sees them", async (t, world) => {
    const w = await world(), { p, s } = w, c = s.courier(), shot = pictureFile(t, png(2600, 1300, { text: "taken at home" })), noise = pictureFile(t, png(700, 500, { at: speckled }));
    t.after(() => { c.running = false; });
    assert.equal((await p.screen()).takesPictures, true);
    await p.do("attach", { files: [shot, shot, noise] });
    let x = await p.sees((x) => x.pictures.length === 3 && x.pictures.every((y) => y.ready) && x, "all three to be ready", 15e3);
    await p.do("take out", { picture: x.pictures[1].id });
    const ids = (await p.screen()).pictures.map((y) => y.id);
    assert.deepEqual(ids, [x.pictures[0].id, x.pictures[2].id]);
    await p.do("send", { text: "The button is cut off" });
    x = await p.screen();
    assert.deepEqual([x.draft, x.pictures, x.items.at(-1).pictures], ["", [], ids], "they are in the conversation at once");
    await until(() => c.got.length, "the message", 60e3);
    const files = [...c.got[0].text.matchAll(/before you answer: (\/[^\]]+)\]/g)].map((m) => m[1]), [one, two] = files.map((f) => fs.readFileSync(f));
    assert.match(c.got[0].text, /\] The button is cut off\n\[Picture from the user's phone\./);
    assert.deepEqual(files.map((f) => path.basename(f)), ids.map((id) => `${id}.png`));
    assert.deepEqual([one.readUInt32BE(16), one.readUInt32BE(20), one.includes("taken at home"), two.readUInt32BE(16)], [2000, 1000, false, 700]);
    await p.sees((x) => x.items.at(-1).state === "sent", "it to show as sent");
    s.write(fromInbox(20, c.got[0].text));
    await p.sees((x) => x.items.at(-1).kind === "user" && x.items.at(-1).text === "The button is cut off" && x.items.at(-1).pictures.join() === ids.join(), "it as part of the conversation");

    const q = await w.phone("Another");
    await q.open("atlas");
    await q.sees((x) => x.items.at(-1).pictures?.length === 2, "the pictures there");
    const small = await q.do("look", { picture: ids[1] }), whole = await q.do("look", { picture: ids[1], whole: true });
    assert.ok(small.small > 500 && small.small <= 40_000 && small.whole === null, "a small one first");
    assert.ok(Buffer.from(whole.whole, "base64").equals(two), "and the picture itself for whoever wants it");
    fs.rmSync(files[0]);
    await assert.rejects(q.do("look", { picture: ids[0], whole: true }), (e) => e.code === "gone");
  });

  on("a connection that breaks while a picture is on its way: nothing is sent, and once somebody says so, the picture goes on where it was", async (t, world) => {
    const w = await world(), { p, s } = w, c = s.courier(), file = pictureFile(t, png(700, 500, { at: speckled }));
    const all = fs.statSync(file).size * (cloud ? 4 / 3 : 16 / 9); // on its way it is in letters, and at home a sealed body is that once more
    t.after(() => { c.running = false; });
    await p.do("attach", { files: [file] });
    await p.sees((x) => x.pictures[0]?.ready, "it to be ready");
    const before = w.wire.sent;
    w.wire.which = /\/picture$/;
    await p.do("send", { text: "Look" });
    await p.do("send", { text: "And go ahead" });
    await until(() => w.wire.sent - before > all * 0.6, "most of it to be sent", 30e3);
    w.wire.lose = "request";
    const lost = await p.sees((x) => x.items.filter((i) => i.state === "notsent").length === 2 && x.items.find((i) => i.text === "Look"), "both to say so", 30e3);
    assert.equal(lost.words, "Not sent: it didn't reach your computer.");
    await p.live();
    await sleep(500);
    assert.equal(c.got.length, 0, "nothing went by itself");
    const again = w.wire.sent;
    await p.do("again", { message: lost.id });
    await until(() => c.got.length, "the message", 30e3);
    assert.ok(w.wire.sent - again < all * 0.7, `the part that was there didn't go again: ${w.wire.sent - again} of ${Math.round(all)}`);
    assert.equal(fs.readFileSync(/before you answer: (\/[^\]]+)\]/.exec(c.got[0].text)[1]).readUInt32BE(16), 700);
    await sleep(300);
    assert.equal(c.got.length, 1);
  });

  on("a message that waits while somebody deletes its picture on the computer doesn't go without it, and can be sent again with it", async (t, world) => {
    const { d, p, s } = await world();
    await p.do("attach", { files: [pictureFile(t, png(700, 500))] });
    const [{ id }] = (await p.sees((x) => x.pictures[0]?.ready && x, "it to be ready")).pictures;
    await p.do("send", { text: "Look" });
    await p.sees((x) => x.items.at(-1).state === "queued", "it to wait", 15e3);
    const folder = path.join(d.dir, "pictures", s.sid);
    for (const f of fs.readdirSync(folder)) fs.rmSync(path.join(folder, f));
    const c = s.courier();
    t.after(() => { c.running = false; });
    const m = await p.sees((x) => x.items.find((i) => i.state === "failed"), "it to say so", 15e3);
    assert.deepEqual([m.words, m.pictures, c.got.length], ["Claude Code didn't take it.", [id], 0]);
    await p.do("again", { message: m.id });
    await until(() => c.got.length, "the message", 15e3);
    assert.equal(fs.readFileSync(/before you answer: (\/[^\]]+)\]/.exec(c.got[0].text)[1]).readUInt32BE(16), 700);
  });

  on("a message that is taken back while its pictures are on their way is in the box again, with them", async (t, world) => {
    const w = await world(), { p, s } = w, c = s.courier(), file = pictureFile(t, png(700, 500, { at: speckled }));
    t.after(() => { c.running = false; });
    await p.do("attach", { files: [file] });
    const [{ id }] = (await p.sees((x) => x.pictures[0]?.ready && x, "it to be ready")).pictures;
    w.wire.which = /\/picture$/;
    w.wire.hold();
    await p.do("send", { text: "Look" });
    await until(() => w.wire.held, "a piece to be held up");
    const m = await p.message("Look");
    assert.equal(m.words, "Sending the picture…");
    await p.do("discard", { message: m.id });
    const x = await p.sees((x) => x.draft === "Look" && x, "the words");
    assert.deepEqual([x.pictures, x.items.filter((i) => i.kind === "message")], [[{ id, ready: true }], []]);
    w.wire.release();
    await sleep(500);
    assert.equal(c.got.length, 0);
  });

  on("a request is denied and a question answered with a picture, and a tool that takes none is offered none", async (t, world) => {
    const all = await world(), { p, s, d, wire: w } = all, c = s.courier(), file = pictureFile(t, png(40, 30));
    t.after(() => { c.running = false; });
    const a = s.ask("Bash", { command: "npm test" });
    await p.card();
    await p.do("attach", { files: [file] });
    const [{ id }] = (await p.sees((x) => x.pictures[0]?.ready && x, "it to be ready")).pictures;
    assert.equal((await p.screen()).note, "Sending this denies the request and tells Claude this.");
    await p.do("send", { text: "" });
    assert.equal((await a.answer).decision.behavior, "deny");
    await until(() => c.got.length, "the picture", 15e3);
    assert.ok(c.got[0].text.includes(`${id}.png]`));
    await p.sees((x) => !x.cards.length, "the card to go", 10e3);

    const q = s.ask("AskUserQuestion", { questions: [{ question: "Which colour?", header: "Colour", options: [{ label: "Red" }, { label: "Blue" }] }] }), is = outcome(q);
    const card = await p.card((x) => x.kind === "question" && x.open);
    await p.do("attach", { files: [file] });
    const [{ id: other }] = (await p.sees((x) => x.pictures[0]?.ready && x, "it to be ready")).pictures;
    // Taken back while the picture is on its way: nothing of it goes, and it is in the box again.
    w.which = /\/picture$/;
    w.hold();
    const first = p.do("send", { text: "Like that one" });
    await until(() => w.held, "the picture to be on its way");
    assert.equal((await p.card((x) => x.sending)).status, "Sending the picture…");
    await p.do("rewrite", { card: card.id });
    w.release();
    await first;
    const back = await p.screen();
    assert.deepEqual([back.draft, back.pictures, is.is, back.cards[0].problem], ["Like that one", [{ id: other, ready: true }], null, null]);
    // An option in place of it ends that as well.
    w.held = 0;
    w.hold();
    const second = p.do("send", { text: "No, like this" });
    await until(() => w.held, "the picture to be on its way");
    await p.do("pick", { card: card.id, option: 1 });
    const red = await p.card();
    assert.deepEqual([red.sending, red.answers, red.problem], [false, [{ picked: [1], words: "", pictures: [] }], null]);
    w.release();
    await second;
    await sleep(300);
    assert.equal(is.is, null);
    // And it counts on the connection it was given on.
    await p.do("attach", { files: [file] });
    const [{ id: third }] = (await p.sees((x) => x.pictures[0]?.ready && x, "it to be ready")).pictures;
    w.held = 0;
    w.hold();
    const lost = p.do("send", { text: "Like this one" });
    await until(() => w.held, "the picture to be on its way");
    await all.reconnect();
    w.release();
    await lost;
    const kept = await p.card();
    assert.deepEqual([kept.problem, kept.answers, is.is], ["Not sent: the pictures didn't reach your computer. Try again.", [{ picked: [], words: "Like this one", pictures: [third] }], null]);
    await p.choose(kept, "answer");
    const { "Which colour?": said } = (await q.answer).decision.updatedInput.answers;
    assert.ok(said.startsWith("Like this one") && said.includes(`${third}.png]`), said);
    assert.equal(c.got.length, 1);

    const tool = new Tool(d);
    t.after(() => tool.share.hangUp());
    await tool.share.command(cloud ? "cloud" : "");
    await until(async () => (await p.computer()).sessions.some((x) => x.id === tool.sid), "the other session");
    await p.open(tool.sid);
    assert.equal((await p.screen()).takesPictures, false);
  });

  on("a request that comes up while somebody chooses a picture: it was chosen for something else, so they are asked", async (t, world) => {
    const { p, s } = await world(), c = s.courier(), file = pictureFile(t, png(40, 30));
    t.after(() => { c.running = false; });
    const before = await p.do("choosing"), a = s.ask("Bash", { command: "npm test" }), is = outcome(a);
    const { id } = await p.card();
    await p.do("attach", { files: [file], about: before });
    await p.sees((x) => x.pictures[0]?.ready, "it to be ready");
    await p.do("send");
    assert.deepEqual([(await p.screen()).doubt, is.is], [["A request came up", "Run this command?", "npm test", "Sending this denies the request and tells Claude this.", "Deny and send"], null]);
    await p.do("cancel");
    // Chosen while the request was there, it is about that.
    await p.do("take out", { picture: (await p.screen()).pictures[0].id });
    assert.equal(await p.do("choosing"), id);
    await p.do("attach", { files: [file], about: id });
    await p.sees((x) => x.pictures[0]?.ready, "it to be ready");
    await p.do("send");
    assert.equal((await a.answer).decision.behavior, "deny");
    await until(() => c.got.length, "the picture", 15e3);
  });

  on("what was chosen stays as it is while it is on its way", async (t, world) => {
    const { p, s, wire: w } = await world(), q = s.ask("AskUserQuestion", { questions: [{ question: "Which colour?", header: "Colour", options: [{ label: "Red" }, { label: "Blue" }] }] }), card = await p.card();
    await p.do("pick", { card: card.id, option: 0 });
    w.which = /\/pending\//;
    w.hold();
    const sent = p.choose(card, "answer");
    await until(() => w.held, "the answer to be on its way");
    await p.do("pick", { card: card.id, option: 1 });
    const now = await p.card();
    assert.deepEqual([now.sending, now.answers[0].picked], [true, [0]]);
    w.release();
    await sent;
    assert.deepEqual((await q.answer).decision.updatedInput.answers, { "Which colour?": "Red" });
  });

  on("two messages written in a row arrive in that order", async (t, world) => {
    const w = await world(), { p, s } = w, c = s.courier();
    w.wire.hold();
    await p.do("send", { text: "Delete the old migrations" });
    await until(() => w.wire.held, "the first to be on its way");
    await p.do("send", { text: "Not those from this year" });
    await sleep(100);
    if (!cloud) assert.equal(w.wire.held, 1, "the second waits for the first");
    w.wire.release();
    await until(() => c.got.length === 2, "both");
    assert.deepEqual(c.got.map((m) => m.text.split("] ")[1]), ["Delete the old migrations", "Not those from this year"]);
    c.running = false;
  });

  on("the computer's slash-rc is started again: what waited goes on waiting, and what was on its way says so", async (t, world) => {
    const w = await world(), { p, s } = w;
    await p.do("send", { text: "Then run the linter" });
    await p.sees((x) => x.items.some((i) => i.state === "queued"), "it to wait");
    await w.restart();
    await p.sees((x) => x.ready && x.items.some((i) => i.state === "queued"), "it to be waiting still");
    const c = s.courier("c1", { take: () => { c.running = false; return null; } }); // takes it, and nothing more is heard
    await until(() => c.got.length, "it to be handed over");
    await p.sees((x) => x.items.some((i) => i.words === "Handing it to Claude Code…"), "the phone to say so");
    await w.restart();
    const maybe = (text) => p.sees((x) => x.items.find((i) => i.text === text && i.state === "maybe"), "it to be unsure"), words = "Not confirmed: this session was reloaded, and Claude may already have it. Check above before you send it again.";
    assert.equal((await maybe("Then run the linter")).words, words);
    assert.deepEqual([(await p.screen()).items.filter((i) => i.text === "Then run the linter").length, c.got.length], [1, 1]);
    // The same if it was only closed and shared again while the phone was away.
    await p.do("send", { text: "And the tests" });
    await p.sees((x) => x.items.some((i) => i.text === "And the tests" && i.state === "queued"), "it to wait");
    w.wire.cut();
    await until(async () => (await p.computer()).state !== "live", "the phone to notice", 15e3);
    await w.d.call("POST", "/local/session/off", { sid: "atlas" });
    w.s = await w.session("atlas");
    await w.wire.mend();
    await p.do("retry");
    await p.live();
    assert.equal((await maybe("And the tests")).words, words);
  });

  on("a session that closes says what it didn't take, and gives the words back", async (t, world) => {
    const w = await world(), { p, d } = w;
    await w.session("production"); // or a computer has no reason to be at the relay
    for (const away of [false, true]) {
      await p.do("send", { text: "Then run the linter" });
      await p.sees((x) => x.items.some((i) => i.state === "queued"), "it to wait");
      await p.do("type", { text: "And then" });
      if (away) await w.restart(() => fs.rmSync(path.join(d.dir, "on", "atlas.json")));
      else await d.call("POST", "/local/session/off", { sid: "atlas" });
      await toast(p, away ? /Your message may not have been delivered .*Then run the linter/ : /Your message wasn't delivered .*Then run the linter/);
      assert.equal(await p.screen(), null, "nothing is on screen");
      w.s = await w.session("atlas");
      assert.equal((await p.open("atlas")).draft, "Then run the linter\n\nAnd then");
    }
  });

  on("the computer's slash-rc is started again, and the session closes before it is on the screen anew: what the computer has forgotten isn't gone without a word", async (t, world) => {
    const w = await world(), { p, d } = w, all = ["Look at the logs", "Then deploy"], c = w.s.courier("c1", { take: () => { c.running = false; return "ids"; } });
    await w.session("production");
    for (const [i, text] of all.entries()) {
      await p.do("send", { text });
      await p.sees((x) => x.items.some((m) => m.text === text && m.state === ["sent", "queued"][i]), text, 15e3);
    }
    await p.do("open", { on: p.on });
    await w.restart();
    await d.call("POST", "/local/session/off", { sid: "atlas" });
    assert.deepEqual(await toast(p, /deliver/), ["2 messages may not have been delivered", `“${all.join("\n\n")}”`]);
    w.s = await w.session("atlas");
    assert.equal((await p.open("atlas")).draft, all.join("\n\n"));
  });

  on("so does one that closes with what Claude refused, or took and never read, and the app says what may have got there", async (t, world) => {
    const w = await world(), { p, d } = w;
    await w.session("production");
    for (const [state, take, title] of [["failed", "failed", "Your message wasn't delivered"], ["handed", null, "Your message may not have been delivered"], ["sent", "ids", "Your message may not have been delivered"]]) {
      const c = w.s.courier(`c-${state}`, { take: () => take }), text = `This one is ${state}`;
      await p.do("send", { text });
      await p.sees((x) => x.items.some((i) => i.text === text && i.state === state), state, 15e3);
      c.running = false;
      await d.call("POST", "/local/session/off", { sid: "atlas" });
      assert.deepEqual(await toast(p, new RegExp(text)), [title, `“${text}”`]);
      w.s = await w.session("atlas");
      assert.equal((await p.open("atlas")).draft, text);
      await p.do("type", { text: "" });
    }
  });

  on("nothing can be answered while the phone is cut off, and what happened meanwhile shows", async (t, world) => {
    const w = await world(), { p, s, d } = w;
    const h = s.ask("Bash", { command: "make deploy" });
    const c = await p.card((x) => x.open);
    await d.kill();
    await p.card((x) => !x.open);
    await p.choose(c, "allow");
    await p.do("send", { text: "Never mind" });
    assert.deepEqual([(await p.screen()).items.some((i) => i.kind === "message"), await h.answer], [false, "cancelled"], "neither is kept for later");
    await d.up();
    await p.do("retry");
    await p.live();
    assert.equal((await p.card((x) => x.ending)).ending, "Closed at the computer");
  });

  on("a session that was on screen before is asked only for what is new", async (t, world) => {
    const w = await world(), { p, s } = w, other = await w.session("borealis");
    await p.open("borealis");
    s.write(say(3, "m3", "Meanwhile."));
    p.news.length = 0;
    assert.deepEqual((await p.open("atlas")).items.map(text), ["Hello", "Hi there.", "Meanwhile."]);
    const [first] = p.news.filter((m) => m.e === "sync");
    assert.deepEqual([first.data.reset, first.data.put.map((r) => r.text)], [undefined, ["Meanwhile."]]);
    // What goes on in the other one comes as a note, with no words of it.
    other.ask("Bash", { command: "npm test" });
    await toast(p, /Claude wants permission borealis/);
  });
}
