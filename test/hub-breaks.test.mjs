// One bot for a whole company: connections that break, and computers that go away and come back. Nothing may come twice, and nobody may think that
// something got there if it didn't.
import "./support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { MARK } from "../lib/chat/hub.mjs";
import { fakeSession } from "./support/chat.mjs";
import { sleep, until } from "./support/daemon.mjs";
import { ADA, EVE, HEAD, asks, broken, computer, heard, next, note, numberIn, raw, rawFor, shared, startHub, titled } from "./support/hub.mjs";

const post = (m) => m.t === "call" && m.do === "post", is = (kind) => (m) => m.t === "event" && m.kind === kind;

const UNCLEAR = /broke just then, so it isn't clear whether .* got there\. Look before you do it again\.$/;

test("a connection that breaks around a post: it's there once, wherever it broke", async (t) => {
  const h = await startHub(t), { s, thread } = await shared(t, h);
  const said = (text) => h.app.texts(thread).filter((x) => x === `computer: ${text}`).length;
  for (const [what, from, fits, how] of [
    ["before it got to the hub", "computer", post, "lose"],
    ["just after", "computer", post, "last"],
    ["before the answer got back", "hub", (m) => m.t === "result" && m.ref, "lose"],
    ["just after that", "hub", (m) => m.t === "result" && m.ref, "last"],
  ]) {
    const w = h.wire.once(from, fits, how);
    s.typed(what);
    s.typed(`${what}, and the next`);
    await until(() => said(`${what}, and the next`), what);
    assert.deepEqual([w.done, said(what), said(`${what}, and the next`)], [true, 1, 1], what);
  }
  // The same for a new thread, which would be the worst to have twice.
  for (const how of ["lose", "last"]) {
    const w = h.wire.once("hub", (m) => m.t === "result" && m.ref, how), sid = `new-${how}`;
    fakeSession(h.computer.core, sid).typed("Hello");
    await until(() => h.app.texts([...h.app.posts.values()].find((p) => p.card.title === sid)?.ref).length > 1, "its first message");
    assert.deepEqual([w.done, [...h.app.posts.values()].filter((p) => p.card.kind === "session" && p.card.title === sid).length], [true, 1]);
  }
});

// Pictures that take several pieces to get to the hub.
const LARGE = { text: 400, ask: 1200, files: { most: 4, caption: 100, picture: { types: ["image/png"], bytes: 5e6 } } };

test("files, wherever a connection breaks or the hub falls over: they are there once, and whole", async (t) => {
  const h = await startHub(t, { options: { limits: LARGE } }), { s, thread, core: { shown } } = await shared(t, h), pieces = () => h.wire.seen.filter(({ from, m }) => from === "computer" && m.do === "parcel").length;
  const second = (m) => m.do === "parcel" && m.at > 0, message = (m) => m.do === "post" && !!m.parcel, falls = () => { h.crash(); return "lose"; };
  for (const [what, from, fits, how, most] of [
    ["before the second piece got to the hub", "computer", second, "lose", 4],
    ["just after", "computer", second, "last", 4],
    ["before the message got there", "computer", message, "lose", 3],
    ["just after that", "computer", message, "last", 3],
    ["before the answer got back", "hub", (m) => m.t === "result" && m.ref, "lose", 3],
    ["the hub falls over when it has some of it", "computer", second, falls, 6],
    ["and when it has all of it", "computer", message, falls, 6],
  ]) {
    const f = shown.add(`${what}.png`, { size: 120e3 }), had = pieces(), w = h.wire.once(from, fits, how);
    s.shows([f]);
    s.typed(`After ${what}`);
    await until(() => w.done, what);
    if (how === falls) {
      await h.up();
      await h.ready();
    }
    await until(() => h.app.texts(thread).includes(`computer: After ${what}`), what);
    const there = h.app.in(thread).filter((p) => p.card.files?.[0].id === f.id);
    assert.deepEqual(there.map((p) => p.sums), [[crypto.createHash("sha256").update(fs.readFileSync(shown.all.get(f.id).is.path)).digest("hex")]], what);
    assert.ok(pieces() - had <= most, `${what}: ${pieces() - had} pieces`);
  }
});

test("files that the chat app doesn't take at once: the next try has the very same card, by which the module knows what is there, and nothing else waits", async (t) => {
  const h = await startHub(t, { options: { limits: LARGE } }), { s, core, thread } = await shared(t, h, { ms: { files: 100 } }), other = fakeSession(core, "borealis"), cards = [], add = (name) => core.shown.add(name, { size: 60e3 });
  await titled(h, "borealis");
  let ms = 300;
  h.app.files = (card) => { cards.push(card); if (card.files[0].name === "a.png" && ms) throw Object.assign(new Error("wait"), { code: "slow_down", retryMs: ms }); };
  s.shows([add("a.png")]);
  await until(() => cards.length, "the first try");
  ms = 0;
  other.shows([add("b.png")]); // takes its place at the hub
  await until(() => cards.length === 3, "the next one");
  assert.deepEqual(cards.map((c) => c.files[0].name), ["a.png", "b.png", "a.png"]);
  assert.equal(cards[2], cards[0]);
  ms = 60e3;
  s.shows([add("a.png")]);
  s.typed("This doesn't wait for a minute");
  await until(() => h.app.texts(thread).includes("computer: This doesn't wait for a minute"), "it");
  ms = 0;
  await h.app.write(ADA, "Are you there?", { thread });
  await until(() => h.app.in(thread).filter((p) => p.card.kind === "files").length === 2, "the picture, as soon as they have written something");
});

test("an answer, and a message that is only possible after it, arrive in one packet: one is dealt with after the other", async (t) => {
  const h = await startHub(t), c = computer(t, h);
  await c.link();
  h.wire.once("hub", (m) => m.t === "result" && m.ref, (m, line) => {
    const { _socket: socket } = line.computer;
    socket.cork();
    setTimeout(() => socket.uncork(), 150);
    return "";
  });
  const s = fakeSession(c.core, "atlas"), { ref: thread } = await titled(h, "atlas");
  assert.deepEqual(await h.app.write(ADA, "Go on", { thread }), []);
  assert.deepEqual(heard(s), ["Go on"]);
});

test("somebody who was told that the hub can't be reached, and has put their network right, needn't wait for a timer", async (t) => {
  for (const [shut, ms] of [[true, 300], ["silent", 1200]]) { // what has had no answer for a second is given up for another try
    const h = await startHub(t), { service } = computer(t, h, { times: { hello: 60e3, pause: 60e3, longest: 60e3 } });
    h.wire.shut = shut;
    service.start();
    await assert.rejects(service.reach(ms), { message: `The hub at ${h.url} can't be reached right now. Check this computer's internet connection, then try again.` });
    h.wire.shut = false;
    const from = Date.now();
    await service.reach();
    assert.ok(Date.now() - from < 2000);
  }
});

test("a hub that can't be reached for a while: what was posted before isn't posted again, and the rest comes later", async (t) => {
  const h = await startHub(t), c = await shared(t, h, { times: { away: 60 } }), said = () => h.app.texts(c.thread).slice(1);
  h.wire.once("hub", (m) => m.t === "result" && m.ref, () => { h.wire.shut = true; return "lose"; }); // done, but nobody hears it
  c.s.typed("One");
  await until(() => said().length, "the first");
  c.s.typed("Two");
  await until(() => /can't be reached/.test(c.chat.status().text), "the bridge to give up on it for now");
  await sleep(150);
  h.wire.shut = false;
  await until(() => said().length > 1, "the rest");
  await sleep(300);
  assert.deepEqual(said(), ["computer: One", "computer: Two"]);
});

test("a connection that breaks around what somebody writes or presses: it's done once at most, and they hear when it isn't clear", async (t) => {
  const h = await startHub(t, { times: { done: 300 } }), { s, thread } = await shared(t, h), message = is("message"), got = (m) => m.t === "got", done = (m) => m.t === "done";
  for (const [text, from, fits, how, arrives, told] of [
    ["lost before it got there", "hub", message, "lose", 0, UNCLEAR],
    ["broken just after it got there", "hub", message, "last", 1, null],
    ["lost when the computer said that it has it", "computer", got, "lose", 1, UNCLEAR],
    ["broken just after that", "computer", got, "last", 1, /^$/],
    ["lost when the computer was through with it", "computer", done, "lose", 1, /^$/],
  ]) {
    const w = h.wire.once(from, fits, how), said = (await h.app.write(ADA, text, { thread })).join();
    assert.ok(w.done, text);
    if (told) assert.match(said, told, text);
    await sleep(60);
    assert.equal(heard(s).filter((x) => x === text).length, arrives, text);
  }
  // A press is the same. Whatever became of it, a request is answered once.
  for (const [from, fits, how] of [["hub", is("press"), "lose"], ["computer", got, "lose"]]) {
    const had = h.app.find("ask"), asked = s.asks({}), card = await next(h, "ask", had);
    h.wire.once(from, fits, how);
    assert.match((await h.app.press(ADA, card, "Allow once"))[0], UNCLEAR);
    if (!asked.done) assert.deepEqual(await h.app.press(ADA, card, "Allow once"), [], "it can be pressed again");
    assert.deepEqual(await asked.result, { how: "allowed" });
    await until(() => card.card.kind === "done", "its buttons to go");
  }
  // What the hub says to the person can be on its way as well.
  h.wire.once("computer", (m) => m.do === "reply", "lose");
  const said = await h.app.write(ADA, "stop", { thread });
  await until(() => said.length, "the answer, over the next connection");
  assert.deepEqual(said, ["Example isn't working right now."]);
});

test("the change of connections, again and again: nothing is lost, nothing comes twice, and it's all in order", async (t) => {
  const h = await startHub(t), c = await shared(t, h), { s, thread } = c, typed = [], wrote = [];
  h.hub.config.renewMs = 60; // instead of 50 minutes
  await broken(h);
  await until(() => c.chat.state === "on", "the next one");
  h.wire.seen.length = 0;
  for (let i = 0; i < 40; i++) {
    s.typed(`Line ${i}`);
    typed.push(`computer: Line ${i}`);
    wrote.push(`Message ${i}`);
    assert.deepEqual(await h.app.write(ADA, `Message ${i}`, { thread }), []);
    assert.equal(c.chat.state, "on");
    await sleep(15);
  }
  await until(() => h.app.texts(thread).includes("computer: Line 39"), "the last line");
  const changes = h.wire.seen.filter((x) => x.m.t === "old").length;
  assert.ok(changes > 5, `${changes} changes`);
  assert.deepEqual([h.app.texts(thread).filter((x) => /Line/.test(x)), heard(s)], [typed, wrote]);
  const calls = h.wire.seen.filter((x) => x.from === "computer" && x.m.t === "call").map((x) => x.m.id);
  assert.equal(new Set(calls).size, calls.length, "what was on its way over the old one was waited for, and not asked again");
  await until(() => h.wire.lines.size <= 2 && h.bot.links.size === 1, "the old connections to go");
});

test("a connection that is dead and doesn't say so is noticed at both ends", async (t) => {
  const h = await startHub(t, { times: { ping: 100 } }), { s, thread } = await shared(t, h, { times: { silent: 500, beat: 50 } });
  for (const l of h.wire.lines) l.dies();
  s.typed("Into the void");
  assert.match((await h.app.write(ADA, "Are you there?", { thread }))[0], /isn't clear whether your message got there/);
  await until(() => h.app.texts(thread).includes("computer: Into the void"), "it to arrive another way");
  await h.app.write(ADA, "And now?", { thread });
  await until(() => heard(s).includes("And now?"), "the message");
  assert.deepEqual(heard(s), ["And now?"]);
  assert.equal(h.app.texts(thread).filter((x) => /void/.test(x)).length, 1);
  const deaf = await raw(h, { deaf: true });
  await deaf.signIn();
  assert.equal(await deaf.ended(), 1006);
});

test("what was lying here while this computer slept isn't acted on once it wakes, however new the hub says it is", async (t) => {
  const h = await startHub(t, { times: { got: 150 } }), { s, thread, service } = await shared(t, h), asked = s.asks({}), card = await next(h, "ask"), sleeps = () => { service.tick -= 60e3; return ""; }; // that long since it last looked at the clock
  for (const what of ["press", "message"]) {
    h.wire.once("hub", is(what), sleeps);
    assert.match((await (what === "press" ? h.app.press(ADA, card, "Allow once") : h.app.write(ADA, "Go on", { thread })))[0], UNCLEAR);
    await until(() => service.line, "the next connection");
  }
  // Two of them: the hub had given up on the press when the message came.
  let press = null;
  h.wire.once("hub", is("press"), (m, line) => { press = () => line.computer.send(JSON.stringify(m)); return "drop"; });
  assert.match((await h.app.press(ADA, card, "Allow once"))[0], UNCLEAR);
  h.wire.once("hub", is("message"), () => { sleeps(); press(); return ""; });
  assert.match((await h.app.write(ADA, "Go on", { thread }))[0], UNCLEAR);
  await until(() => service.line, "the next connection");
  assert.deepEqual([asked.done, heard(s)], [false, []]);
  assert.deepEqual([await h.app.press(ADA, card, "Allow once"), await asked.result], [[], { how: "allowed" }]);
});

test("a press that had to wait for its computer still says when it was made, and how long after the message appeared", async (t) => {
  const h = await startHub(t, { times: { back: 5000 } }), x = await rawFor(h, ADA, "desk"), { ref: thread } = await x.call("open", { card: HEAD });
  await x.call("post", { thread, card: asks("atlas") });
  x.ws.terminate();
  await until(() => !h.bot.of(ADA)[0].line, "it to be away");
  const at = Date.now() - 2000, pressed = h.app.press(ADA, h.app.find("ask"), "Allow once", { at, after: 1234.4 });
  await sleep(500);
  const y = await raw(h);
  await y.signIn({ key: x.key });
  y.say({ t: "mine", threads: [{ ref: thread }], marks: [], asks: ["r1"] });
  const { id, age, after } = await y.next((m) => m.t === "event", "the press"), off = Date.now() - age - at;
  assert.ok(age > 2400 && off >= 0 && off < 300, `${age} ms old, ${off} ms off`);
  assert.equal(after, 1234, "by the chat app's own clock, so nothing on the way changes it");
  for (const is of ["got", "done"]) y.say({ t: is, id });
  assert.deepEqual(await pressed, []);
  const seen = new Set([id]), told = async (what) => {
    const m = await y.next((x) => x.t === "event" && !seen.has(x.id), "the next event");
    seen.add(m.id);
    for (const is of ["got", "done"]) y.say({ t: is, id: m.id });
    await what;
    return m;
  };
  assert.ok(!("after" in (await told(h.app.press(ADA, h.app.find("ask"), "Allow once")))), "an app that doesn't say: then the computer counts for itself");
  assert.equal((await told(h.app.write(ADA, "Blue", { thread: h.app.find("session").ref, after: 0 }))).after, 0, "written before there was a question to answer");
});

test("what is written while a computer comes back gets there in the order it was written, also if nobody knows yet whose thread it is", async (t) => {
  const h = await startHub(t, { times: { look: 80, first: 3000, back: 3000 } }), { s, thread } = await shared(t, h);
  for (let i = 0; i < 12; i++) {
    await broken(h);
    const all = [h.app.write(ADA, `${i}: delete the old folder`, { thread })];
    await sleep(15 + 5 * i);
    all.push(h.app.write(ADA, `${i}: no, wait, keep it`, { thread }));
    assert.deepEqual((await Promise.all(all)).flat(), []);
    assert.deepEqual(heard(s).slice(-2), [`${i}: delete the old folder`, `${i}: no, wait, keep it`]);
  }
  // A hub that has just started doesn't know this thread. By the time of the second message it does.
  h.wire.shut = true;
  h.crash();
  await h.up({ more: { look: 500 } });
  await h.ready();
  const first = h.app.write(ADA, "Delete it", { thread });
  await sleep(20);
  h.wire.shut = false;
  await until(() => h.bot.of(ADA)[0].line, "the computer");
  assert.deepEqual([await h.app.write(ADA, "Keep it", { thread }), await first, heard(s).slice(-2)], [[], [], ["Delete it", "Keep it"]]);
  assert.equal(h.bot.turns.size, 0);
});

test("what waits for one computer doesn't hold up what is for another", async (t) => {
  const h = await startHub(t, { times: { back: 800 } }), a = await shared(t, h), b = await shared(t, h, { sid: "borealis", name: "laptop" }), asked = b.s.asks({}), card = await next(h, "ask");
  a.chat.stop();
  await until(() => h.bot.of(ADA).filter((l) => l.line).length === 1, "one of them to go");
  h.bot.of(ADA).find((l) => !l.line).left = Date.now(); // as if its connection had broken
  const over = [], first = h.app.write(ADA, "for atlas", { thread: a.thread }).then((said) => { over.push("atlas"); return said; });
  assert.deepEqual([await h.app.press(ADA, card, "Allow once"), await asked.result], [[], { how: "allowed" }]);
  over.push("borealis");
  assert.match((await first)[0], /^desk isn't connected right now/);
  assert.deepEqual(over, ["borealis", "atlas"]);
});

test("something that doesn't say how old it is counts as late", async (t) => {
  const h = await startHub(t), { s, thread } = await shared(t, h);
  h.wire.once("hub", is("message"), ({ age, ...m }, line) => { line.computer.send(JSON.stringify(m)); return "drop"; });
  assert.match((await h.app.write(ADA, "How old am I?", { thread }))[0], /^Your computer was away when you wrote this/);
  assert.deepEqual(heard(s), []);
});

test("a computer that is away: what is written for it isn't kept, and the chat says so", async (t) => {
  const h = await startHub(t), { s, thread, chat } = await shared(t, h), asked = s.asks({}), card = await next(h, "ask");
  h.wire.shut = true;
  await broken(h);
  const before = Date.now();
  assert.match((await h.app.write(ADA, "Are you there?", { thread }))[0], /^desk isn't connected right now, so your message wasn't passed on\./);
  assert.ok(Date.now() - before > 250, "it gets a moment to come back");
  assert.match((await h.app.press(ADA, card, "Allow once"))[0], /^desk isn't connected right now, so nothing was done\./);
  h.wire.shut = false;
  await until(() => chat.state === "on", "the connection");
  await sleep(50);
  assert.deepEqual([heard(s), asked.done], [[], false], "nothing of it comes later");
  // One that is back in a moment gets it all the same.
  await broken(h);
  assert.deepEqual(await h.app.write(ADA, "And now?", { thread }), []);
  assert.deepEqual(heard(s), ["And now?"]);
});

test("why something can't be done gets to the computer as the chat app's module said it", async (t) => {
  const h = await startHub(t), { service, thread } = await shared(t, h), { ref } = h.computer.store.threads[0].kept;
  for (const [why, what] of [[{ code: "THREAD_GONE", gone: true }, () => service.post(ref, note("x"))], [{ code: "INVALID", never: true }, () => service.edit(ref, ref, HEAD)], [{ code: "SLOW", retryMs: 5000 }, () => service.post(ref, note("y"))], [{ code: "BLOCKED", retryMs: 5 * 3600e3 }, () => service.status(ref, "x")]]) {
    h.app.broken = Object.assign(new Error("in words that aren't for a log"), why);
    const { name, message, stack, answered, ...got } = await what().then(() => assert.fail("it can't have worked"), (e) => ({ ...e }));
    assert.deepEqual([got, answered], [why, true]);
  }
  h.app.broken = null;
  assert.ok(h.app.texts(thread).length === 1 && !/in words/.test(h.log()));
});

test("while nobody can hear of anything in the chat, a computer knows that, and why", async (t) => {
  const h = await startHub(t, { times: { again: 60e3 } }), c = await shared(t, h, { ms: { short: 150 } }), hears = () => c.core.reachable(c.s.s), is = (state) => until(() => c.chat.state === state, state);
  assert.equal(hears(), true);
  // The hub is there, and its bot has no connection.
  h.app.on.state("connecting", "in words for whoever runs the hub");
  await is("connecting");
  assert.deepEqual([hears(), c.chat.status().text], [true, "The hub has no connection to Slack right now. It goes on trying."], "it can be back in a moment");
  await until(() => !hears(), "it not to count any more");
  h.app.back();
  await is("on");
  assert.equal(hears(), true);
  // Its keys are no good any more. Only whoever runs the hub can do something about that.
  h.app.on.state("refused", "in words for whoever runs the hub");
  await is("refused");
  const why = `Slack doesn't take the bot of the hub at ${h.url} any more. Whoever runs the hub has to look after that.`;
  assert.deepEqual([hears(), c.chat.status().text], [false, why]);
  fakeSession(c.core, "borealis");
  await sleep(100);
  assert.deepEqual([c.chat.state, c.chat.status().text], ["refused", why], "the same for whoever shares something now");
  await assert.rejects(c.chat.pair(), { message: why });
  h.app.back();
  await is("on");
  assert.equal(hears(), true);
  // The hub is gone.
  h.wire.shut = true;
  h.wire.cut();
  await is("connecting");
  await until(() => !hears(), "it not to count any more");
  h.wire.shut = false;
  await is("on");
  assert.equal(hears(), true);
});

for (const [how, why] of [["and the chat app says when to come back", { retryMs: 60e3 }], ["and the chat app says no more than that", {}]]) {
  test(`somebody who had blocked the bot, ${how}, takes that back and writes: all their computers go on at once`, async (t) => {
    const h = await startHub(t), a = await shared(t, h), b = await shared(t, h, { sid: "borealis", name: "laptop" }), e = await shared(t, h, { who: EVE, sid: "cygnus", name: "tower" }), said = (x) => h.app.texts(x.thread).at(-1);
    h.app.broken = Object.assign(new Error("blocked"), { code: "blocked", ...why });
    for (const { s, chat } of [a, b, e]) { // one after the other: the hub may know by then that it needn't try
      s.says("It's done.");
      s.done();
      await until(() => [...chat.threads.values()][0].fails, "it to be turned down");
    }
    if (why.retryMs) assert.equal(h.log().match(/"not done",.*"what":"post"/g)?.length, 2, "one try for each person, not for each computer");
    h.app.broken = null;
    const from = Date.now();
    await h.app.write(ADA, "Are you there?", { thread: a.thread });
    await until(() => said(a) === "tool: It's done." && said(b) === "tool: It's done.", "what both had to say");
    assert.ok(Date.now() - from < 2500);
    assert.deepEqual([heard(a.s), heard(b.s)], [["Are you there?"], []]);
    assert.notEqual(said(e), "tool: It's done.", "somebody else's chat may still be closed");
  });
}

test("what a computer answers is said once, though it hears nothing of that and tries again", async (t) => {
  const h = await startHub(t), c = await shared(t, h, { times: { away: 60 }, ms: { say: [250, 250, 250] } }), said = [], ids = [];
  h.wire.rules.push((from, m) => { if (from === "computer" && m.do === "reply") ids.push(m.id); return ""; });
  h.wire.once("hub", (m) => m.t === "result" && m.id === ids[0], () => { h.wire.shut = true; setTimeout(() => { h.wire.shut = false; }, 120); return "lose"; });
  const from = Date.now();
  await h.app.on.message(h.app.event(ADA, { text: " ", thread: c.thread, reply: async (text) => { said.push(text); } }));
  assert.ok(Date.now() - from < 1500, "the computer has it, and that's all that whatever comes next has to wait for");
  await until(() => ids.length > 1, "it to try again");
  await sleep(300);
  assert.deepEqual([said, new Set(ids).size], [["Only text can be passed on."], 1]);
  const x = await rawFor(h, EVE, "tower");
  assert.deepEqual((await x.call("reply", { event: "x".repeat(22), text: "Too late" })).error, { code: "TOO_LATE", never: true });
});

test("what the hub itself has to say is said again if it got lost, and isn't if nobody can hear it", async (t) => {
  const h = await startHub(t), got = [];
  const ask = async (who, why) => { let fails = 2; const n = got.push(0) - 1; await h.app.on.message(h.app.event(who, { text: "hello", reply: async (text) => { got[n]++; if (fails-- > 0) throw Object.assign(new Error("lost"), why); assert.ok(numberIn(text)); } })); await sleep(250); return got[n]; };
  assert.deepEqual([await ask(ADA, { code: "ECONNRESET" }), await ask(EVE, { code: "BLOCKED", never: true })], [3, 1]);
  assert.match(h.log(), /"event":"unanswered","app":"slack","code":"BLOCKED"/);
});

test("a change that was still under way when the connection broke doesn't come after the next one", async (t) => {
  const h = await startHub(t), { service } = await shared(t, h, { times: { away: 60 } }), { ref } = h.computer.store.threads[0].kept, { app } = h, { edit } = app, waits = [];
  const as = (state) => ({ ...HEAD, state }), now = () => app.posts.get(ref.slice(MARK)).card.state;
  app.edit = async (...how) => { await new Promise((r) => { waits.push(r); }); return edit.apply(app, how); }; // the chat app takes its time
  const first = service.edit(ref, ref, as("Working"));
  await until(() => waits.length, "it to be under way");
  h.wire.shut = true;
  h.wire.cut();
  await assert.rejects(first, { code: "away" });
  h.wire.shut = false;
  await until(() => service.line, "the next connection");
  const second = service.edit(ref, ref, as("Waiting for you"));
  await sleep(100);
  assert.equal(waits.length, 1, "it waits for the one before");
  waits[0]();
  await until(() => waits.length === 2, "its turn");
  waits[1]();
  await second;
  assert.equal(now(), "Waiting for you");
  assert.equal(h.bot.of(ADA)[0].edits.size, 0);
});
