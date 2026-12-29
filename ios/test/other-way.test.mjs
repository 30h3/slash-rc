// An open conversation goes on over the other way to its computer by itself: through slash-rc Cloud when the phone leaves home, and at home when Cloud
// goes. Against a real computer and a real relay. It stays the same screen, nothing in it is lost, and nothing is done twice.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { sleep, tempDir, until } from "../../test/support/daemon.mjs";
import { png } from "../../test/support/pictures.mjs";
import { conversation, say, sent, turn } from "../../test/support/transcripts.mjs";
import { build } from "./program.mjs";
import { World, named, toast } from "./world.mjs";

const skip = build() || false;
const YET = "Your choice hasn't reached the computer yet. Choose again: whichever arrives first counts.";
const QUESTION = { questions: [
  { question: "Which database?", header: "Database", options: [{ label: "SQLite", description: "" }, { label: "Postgres", description: "" }], multiSelect: false },
  { question: "What should it be called?", header: "Name", options: [{ label: "atlas", description: "" }, { label: "scout", description: "" }], multiSelect: false },
] };

// A session that was opened at home, on a phone that has tapped "Use it away from home". `far`: the way through Cloud. `c`: who takes the messages.
async function studio(t, { courier = false, ...more } = {}) {
  const w = await World.start(t, { away: true, config: named("studio"), ...more }), { p, s } = w;
  if (courier) { w.c = s.courier(); t.after(() => { w.c.running = false; }); }
  await p.do("use away", { on: p.on });
  w.far = (await until(async () => (await p.computers()).find((c) => c.way === "cloud" && c.state === "live"), "the way through Cloud", 15e3)).on;
  return w;
}

// Out of the Wi-Fi, which nobody tells the connections that are there, at home and through Cloud. `out`: the phone knows that it has none, and has the
// mobile network.
const leave = async (w, { out = true } = {}) => { w.wire.vanish(); if (out) { w.out.strand(); await w.p.do("out", { out }); } };
const comeHome = async (w) => { w.wire.appear(); await w.p.do("out", { out: false }); await w.p.do("retry", { on: w.p.on }); await w.p.live(); };
const goesOn = (p, on, ms = 10e3) => p.sees((x) => x.on === on && x.ready && x, "it to go on over the other way", ms);
const outcome = (h) => { const o = { is: null }; h.answer.then((a) => { o.is = a.decision?.behavior ?? a; }); return o; };
const texts = (c) => c.got.map((m) => m.text.replace(/^\[phone \S+\]\[\w+\] /, ""));
const picture = (width = 60, height = 40) => { const file = path.join(tempDir(), "one.png"); fs.writeFileSync(file, png(width, height, { at: () => [0, 1, 2].map(() => Math.random() * 256) })); return file; };

test("whoever leaves home goes on in the session they have open, through Cloud, on the same screen", { skip }, async (t) => {
  const w = await studio(t), { p, s, far } = w;
  await p.do("attach", { files: [picture()] });
  await p.do("type", { text: "Half a sentence" });
  const before = await p.sees((x) => x.pictures[0]?.ready && x, "the picture"), syncs = p.news.length;
  await leave(w);
  const now = await goesOn(p, far, 3e3);
  assert.deepEqual([now.one === before.one, now.draft, now.pictures, now.items], [true, "Half a sentence", before.pictures, before.items]);
  // The computer goes on from what this phone has, and doesn't read it all out again.
  assert.deepEqual(p.news.slice(syncs).filter((m) => m.e === "sync").map((m) => [m.on, m.change.reset, m.change.put.length]), [[far, false, 0]]);
  s.write(say(3, "m3", "Said while you were out."));
  await p.sees((x) => x.items.some((i) => i.text === "Said while you were out."), "what comes next");
  await p.do("send");
  await p.sees((x) => x.items.some((i) => i.text === "Half a sentence" && i.pictures.length === 1) && x.draft === "", "what was in the box to go");
  assert.deepEqual(await p.toasts(), []);

  // Home again: a conversation stays where it is while that is there. When Cloud goes, it goes on at home.
  await comeHome(w);
  await sleep(2000);
  await p.do("open", { on: p.on, session: "atlas" }); // a tap on a notice about it, which came from home
  await sleep(300);
  assert.deepEqual([(await p.screen()).on, (await p.screen()).one], [far, before.one]);
  w.out.cut();
  const home = await goesOn(p, p.on, 6e3);
  assert.deepEqual([home.one, home.items.filter((i) => i.text === "Half a sentence").length, await p.toasts()], [before.one, 1, []]);
  assert.equal((await p.do("list")).otherWay, null);
});

test("a short gap in the Wi-Fi changes nothing, also if the phone is on another network in it, and a longer one does, also if the phone doesn't know that it's out", { skip }, async (t) => {
  const w = await studio(t), { p, far } = w, seen = new Set();
  const look = async (ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) seen.add((await p.screen()).on); };
  const network = async () => { await p.do("out", { out: true }); await look(1000); await p.do("out", { out: false }); await look(1000); };
  for (const gap of [() => look(500), network]) {
    w.wire.cut();
    await gap();
    await w.wire.mend();
    await p.do("retry", { on: p.on });
    await p.live();
    await look(2000);
    assert.deepEqual([...seen], [p.on]);
  }
  w.wire.cut();
  const from = Date.now();
  await goesOn(p, far, 5e3);
  assert.ok(Date.now() - from > 1200, "not at once");
});

test("the app comes to the front after a long lock: at home the conversation stays there, also if Cloud is back first. Outside it goes on, once somebody looks", { skip }, async (t) => {
  const w = await studio(t), { p, far } = w, { one } = await p.screen(), stands = async () => { const s = await p.screen(); return [s.on, s.one, s.ready]; };
  await p.do("visible", { visible: false });
  w.wire.cut();
  w.out.cut();
  await until(async () => (await p.computers()).every((c) => c.state !== "live"), "both to be gone", 15e3);
  await w.out.mend();
  await p.live(far);
  await sleep(2000);
  w.wire.which = /\/stream$/;
  w.wire.hold();
  await w.wire.mend();
  await p.do("visible", { visible: true });
  await sleep(1000);
  assert.deepEqual(await stands(), [p.on, one, false]);
  w.wire.release();
  await p.live();
  await sleep(2000);
  assert.deepEqual(await stands(), [p.on, one, true]);

  await p.do("visible", { visible: false });
  await leave(w);
  await p.live(far);
  await sleep(2000);
  assert.deepEqual(await stands(), [p.on, one, false]);
  const from = Date.now();
  await p.do("visible", { visible: true });
  assert.equal((await goesOn(p, far, 5e3)).one, one);
  assert.ok(Date.now() - from > 1200, "not at once");
});

test("both ways are gone, and Cloud is there first: it goes on there, and the word for the connection is all that changes", { skip }, async (t) => {
  const w = await studio(t), { p, far } = w, { one } = await p.screen();
  w.out.cut();
  await leave(w);
  await until(async () => (await p.computers()).every((c) => c.state !== "live"), "both to be gone", 15e3);
  const trouble = async () => (await p.computer((await p.screen()).on)).trouble;
  assert.equal((await p.screen()).on, p.on);
  await w.out.mend();
  const said = new Set();
  await until(async () => { said.add(await trouble()); return (await p.screen()).on === far; }, "it to go on there", 15e3);
  assert.deepEqual([[...said].filter((x) => /only at home|open this session again/.test(x)), (await goesOn(p, far)).one, await trouble()], [[], one, null]);
});

test("a session that isn't shared through Cloud stays, and says so. Once it is, it goes on there", { skip }, async (t) => {
  const w = await studio(t), { p, d, far } = w;
  await d.call("POST", "/local/session/off", { sid: "atlas", scope: "cloud" });
  await until(async () => !(await p.computer(far)).sessions.length, "it to go from there");
  await p.do("type", { text: "Half a sentence" });
  w.wire.cut();
  await p.do("out", { out: true });
  await until(async () => (await p.computer()).trouble === "This session is shared only at home.", "the phone to say it", 25e3);
  assert.deepEqual([(await p.screen()).on, (await p.screen()).draft], [p.on, "Half a sentence"]);
  await d.call("POST", "/local/session/on", { sid: "atlas", scope: "cloud" });
  assert.equal((await goesOn(p, far)).draft, "Half a sentence");
});

for (const arrives of [true, false]) {
  test(`a message that was on its way ${arrives ? "and got there is there once" : "and didn't get there: the app says so, and it goes once somebody sends it again"}`, { skip }, async (t) => {
    const w = await studio(t, { courier: true }), { p, c, far } = w;
    if (arrives) w.wire.lose = "time"; else w.wire.hold();
    p.do("send", { text: "From the door" });
    await until(() => (arrives ? c.got.length : w.wire.held), "it to be on its way");
    await leave(w);
    await goesOn(p, far);
    const all = async (n) => { await sleep(500); return [texts(c), (await p.screen()).items.filter((i) => i.text === "From the door").map((i) => i.state)]; };
    if (!arrives) {
      const { id, words } = await p.sees((x) => x.items.find((i) => i.text === "From the door" && i.state === "notsent"), "the app to say so");
      assert.equal(words, "Not sent: it didn't reach your computer.");
      w.wire.release(); // what comes that late doesn't count
      assert.deepEqual(await all(), [[], ["notsent"]]);
      await p.do("again", { message: id });
      await until(() => c.got.length, "it");
    }
    assert.deepEqual([await all(), await p.toasts()], [[["From the door"], ["sent"]], []]);
    await comeHome(w);
    w.out.cut();
    await goesOn(p, p.on);
    assert.deepEqual([await all(), await p.toasts()], [[["From the door"], ["sent"]], []]);
  });
}

for (const how of ["it got there", "it didn't get there", "it gets there late"]) {
  test(`Allow was on its way, and ${how}`, { skip }, async (t) => {
    const w = await studio(t), { p, s, far } = w, h = s.ask("Bash", { command: "git push" }), is = outcome(h), card = await p.card();
    w.wire.which = /\/pending\//;
    if (how === "it got there") w.wire.lose = "time"; else w.wire.hold();
    p.choose(card, "allow");
    await until(() => (how === "it got there" ? is.is : w.wire.held), "it to be on its way");
    await leave(w);
    if (how === "it got there") {
      assert.equal((await p.card((x) => x.ending)).ending, "Allowed"); // on this phone, although it has another id there
      return;
    }
    const again = await p.sees((x) => x.cards.find((k) => k.open), "it to be asked again", 3e3);
    // Nothing goes by itself, and what still waited at home has been given up before anybody is asked again.
    assert.deepEqual([again.problem, w.wire.left, is.is, (await p.screen()).on], [YET, 1, null, far]);
    if (how === "it gets there late") {
      w.wire.release(); // what the network had taken already
      assert.equal((await p.card((x) => x.ending)).ending, "Allowed");
      assert.equal(is.is, "allow");
      return;
    }
    await p.choose(again, "deny");
    assert.deepEqual([(await p.card((x) => x.ending)).ending, is.is], ["Denied", "deny"]);
    w.wire.release();
    await sleep(300);
    assert.deepEqual([is.is, await p.toasts()], ["deny", []]);
  });
}

for (const arrives of [true, false]) {
  test(`a Deny with words was on its way${arrives ? "" : ", and didn't get there"}: the words don't go by themselves`, { skip }, async (t) => {
    const w = await studio(t, { courier: true }), { p, c, s, far } = w, h = s.ask("Bash", { command: "git push" }), is = outcome(h);
    await p.card();
    w.wire.which = /\/pending\//;
    if (arrives) w.wire.lose = "time"; else w.wire.hold();
    p.do("send", { text: "Don't push yet" });
    await until(() => (arrives ? is.is : w.wire.held), "it to be on its way");
    assert.equal((await p.screen()).draft, "");
    await leave(w);
    await goesOn(p, far);
    await p.sees((x) => x.draft === "Don't push yet", "the words to be in the box");
    if (arrives) await toast(p, /Your message wasn't sent/); // about a request that is over. They are asked before it goes
    else await p.card((x) => x.open && x.problem === YET);
    await sleep(300);
    assert.deepEqual([texts(c), (await p.screen()).items.filter((i) => i.kind === "message")], [[], []]);
    await p.do("send");
    if (arrives) { assert.equal((await p.screen()).doubt[0], "That has been answered already"); await p.do("send", { sure: true }); }
    await until(() => c.got.length, "the words", 15e3);
    w.wire.release();
    await sleep(300);
    assert.deepEqual([is.is, texts(c), (await p.screen()).draft], ["deny", ["Don't push yet"], ""]);
  });
}

test("a request that is open stays as it is, with what has been chosen and written in it", { skip }, async (t) => {
  const w = await studio(t), { p, s, far } = w, h = s.ask("AskUserQuestion", QUESTION), { id } = await p.card();
  await p.do("pick", { card: id, option: 1 });
  await p.do("turn", { card: id, page: 1 });
  await p.do("attach", { files: [picture()] });
  await p.sees((x) => x.pictures[0]?.ready, "the picture");
  await p.do("type", { text: "scout, as on the board" });
  const { status, ...before } = await p.card();
  await leave(w);
  const now = await goesOn(p, far), { status: _, ...after } = now.cards[0];
  assert.deepEqual([after, now.draft, now.pictures.length, await p.toasts()], [before, "scout, as on the board", 1, []]);
  await p.do("send");
  const { updatedInput } = (await h.answer).decision;
  assert.deepEqual([updatedInput.answers["Which database?"], /^scout, as on the board/.test(updatedInput.answers["What should it be called?"])], ["Postgres", true]);
});

test("an answer whose pictures were on their way stays in the card, and goes when somebody sends it", { skip }, async (t) => {
  const w = await studio(t), { p, s, far } = w, h = s.ask("AskUserQuestion", { questions: QUESTION.questions.slice(0, 1) }), is = outcome(h);
  await p.card();
  await p.do("attach", { files: [picture(700, 500)] });
  await p.sees((x) => x.pictures[0]?.ready, "the picture");
  w.wire.which = /\/picture$/;
  w.wire.hold();
  p.do("send", { text: "The one in the picture" });
  await until(() => w.wire.held, "the picture to be on its way");
  await leave(w);
  const card = await p.card((x) => x.open && x.problem);
  assert.deepEqual([(await p.screen()).on, card.problem, card.answers[0].words, card.answers[0].pictures.length, is.is], [far, "Not sent: the pictures didn't reach your computer. Try again.", "The one in the picture", 1, null]);
  await p.choose(card, "answer");
  assert.equal(is.is ?? (await h.answer).decision.behavior, "allow");
});

test("a Stop that was on its way isn't repeated", { skip }, async (t) => {
  const w = await studio(t), { p, s, d, far } = w;
  await s.event("prompt", { at: Date.now() });
  await p.sees((x) => x.stops, "something to stop");
  w.wire.which = /\/interrupt$/;
  w.wire.hold();
  p.do("stop");
  await until(() => w.wire.held, "it to be on its way");
  await leave(w);
  await goesOn(p, far);
  assert.deepEqual(await toast(p, /Couldn't stop it/), ["Couldn't stop it", "The connection was lost before an answer came."]);
  await sleep(300);
  assert.equal((await d.call("GET", "/local/interrupt?sid=atlas")).interrupt, false);
  await p.do("stop");
  await toast(p, /^Stopping /);
});

test("what is only read comes over the other way, without a word about it: earlier messages, and a file from where it was", { skip }, async (t) => {
  const w = await studio(t, { open: false }), { p, far } = w, file = path.join(tempDir(), "Offer.pdf"), bytes = Buffer.concat([Buffer.from("%PDF-1.7\n"), crypto.randomBytes(900_000)]);
  fs.writeFileSync(file, bytes);
  const long = await w.session("long", { lines: conversation(120) });
  await p.open("long");
  long.write(...sent(900, "s1", [{ path: file, size: bytes.length }]), turn(902));
  const { id } = await p.sees((x) => x.items.find((i) => i.shown)?.shown.files[0], "the file"), before = (await p.screen()).items, sends = w.wire.sent;
  const coming = p.do("fetch", { file: id });
  while (w.wire.sent - sends < 2500) await sleep(1);
  w.wire.which = /\/(items|picture)$/;
  w.wire.hold();
  const earlier = p.do("earlier");
  await until(() => w.wire.held === 2, "both questions to be on their way");
  await leave(w);
  const { path: at, told } = await coming;
  await earlier;
  const now = await p.screen();
  assert.deepEqual([now.on, fs.readFileSync(at).equals(bytes), told.length, new Set(told).size, now.items.length > before.length, now.items.at(-1).id, await p.toasts()], [far, true, told.length, told.length, true, before.at(-1).id, []]);
});

for (const out of [true, false]) {
  test(`the session is closed ${out ? "while the phone is on the other way" : "with both ways connected"}: a message that waited is in the box again, once`, { skip }, async (t) => {
    const w = await studio(t), { p, d, far } = w;
    await p.do("send", { text: "Then the tests" });
    await p.sees((x) => x.items.some((i) => i.text === "Then the tests" && i.state === "queued"), "it to wait there");
    if (out) { await leave(w); await goesOn(p, far); }
    await d.call("POST", "/local/session/off", { sid: "atlas" });
    await toast(p, /Session closed/);
    await toast(p, /wasn't delivered/);
    if (out) await comeHome(w);
    await sleep(500);
    assert.equal((await p.toasts()).filter(([title]) => /delivered/.test(title)).length, 1);
    await d.call("POST", "/local/session/on", { sid: "atlas", scope: "lan" });
    await p.open("atlas");
    assert.equal((await p.screen()).draft, "Then the tests");
  });
}

test("Cloud is turned off while a session is open through it at home: it goes on there, on the same screen", { skip }, async (t) => {
  const w = await studio(t), { p, far } = w, { one } = await p.screen();
  await leave(w);
  await goesOn(p, far);
  await comeHome(w);
  await p.do("type", { text: "Half a sentence" });
  await p.do("stop away", { on: far });
  const now = await goesOn(p, p.on, 3e3);
  assert.deepEqual([now.one, now.draft, (await p.computers()).length, await p.toasts()], [one, "Half a sentence", 1, []]);
});
