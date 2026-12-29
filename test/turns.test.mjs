// When Claude is working and when it is done, from what Claude Code's hooks and its transcript say. Neither tells everything, and
// they come in any order. Each case is what 2.1.248, 2.1.296 and 2.1.358 were seen to do.
import { sleep, tempDir, until } from "./support/daemon.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Core } from "../lib/core.mjs";
import { isStop, printOf } from "../lib/local.mjs";
import { DEFAULTS, ensureHome } from "../lib/paths.mjs";
import { untagged } from "../lib/transcript.mjs";
import { went } from "../web/words.js";
import { apiError, cutShort, fromInbox, goOn, inApp, inQueue, launched, line, meanwhile, prompt, readMeanwhile, refused, reported, result, say, stopHooks, stopped, turn, use, user } from "./support/transcripts.mjs";

ensureHome();
let made = 0;
// A session, its transcript, and a phone that notes what it is told.
function claude(t, lines = [], more = {}) {
  const dir = tempDir(), sid = `turns-${++made}`, file = path.join(dir, `${sid}.jsonl`);
  const core = new Core({ config: structuredClone(DEFAULTS), devices: { lan: { all: [{ id: "a", name: "a", via: "lan" }], public: (d) => d } } });
  const told = [];
  const phone = { id: "c", dev: { id: "a", name: "a", via: "lan" }, send: (e, d) => { if (e === "notice") told.push(d.what); }, close() {} };
  core.attach(phone);
  const write = (...l) => fs.appendFileSync(file, l.map(line).join(""));
  write(...lines);
  const s = core.turnOn({ sid, transcript: file, ...more }), { driver } = s;
  t.after(() => { core.turnOff(sid); fs.rmSync(dir, { recursive: true, force: true }); });
  return {
    core, s, driver, told, phone,
    write: (...l) => { write(...l); driver.reader.read(); },
    hook: (event, id, extra) => driver.event({ event, prompt: id, ...extra }),
    is: (state, notices = told) => assert.deepEqual([core.summary(s).state, told], [state, notices]),
  };
}

// What a phone sends to such a session, by way of its courier. got: the messages as Claude Code gets them.
function inbox({ core, s, driver }) {
  const got = [], dev = { id: "a", name: "a", via: "lan" };
  const courier = () => driver.courierAsks("c1", ({ messages = [], exit }) => { got.push(...messages.map((m) => m.text)); if (!exit) courier(); });
  courier();
  return { got, send: (id, text) => core.send(dev, s, { id, epoch: s.log.epoch, text }), state: (id) => s.msgs.get(id)?.state };
}

test("a phone that connects just as something changes hears when that is over, too", async (t) => {
  const c = claude(t), heard = [];
  c.write(prompt(1, "p1", "Go"));
  c.hook("prompt", "p1");
  await sleep(40); // the others know now that it works
  const a = c.core.ask(c.s, { ask: "permission", tool: "Bash", input: { command: "make" } });
  const note = (sessions) => heard.push(sessions[0].state);
  c.core.attach({ id: "late", dev: { id: "a", name: "a", via: "lan" }, send: (e, d) => { if (e === "hello") note(d.sessions); if (e === "session") note([d]); }, close() {} });
  c.core.settle(c.s, a, "computer");
  await sleep(40);
  assert.deepEqual(heard, ["waiting", "working"]);
});

test("a turn as it usually goes: one beginning, one end, one notice, whoever tells first", (t) => {
  for (const order of ["hooks last", "hooks first"]) {
    const c = claude(t);
    if (order === "hooks first") c.hook("prompt", "p1");
    c.write(prompt(1, "p1", "Go"));
    if (order === "hooks last") c.hook("prompt", "p1");
    c.is("working", []);
    c.write(say(2, "m1", "Done."));
    if (order === "hooks first") c.hook("stop", "p1");
    c.is("working", []); // the transcript hasn't ended it yet
    c.write(turn(3));
    if (order === "hooks last") c.hook("stop", "p1");
    c.is("idle", ["done"]);
    // What is still heard of it changes nothing.
    c.hook("prompt", "p1");
    c.hook("stop", "p1");
    assert.equal(c.driver.toStop("p1", false), false);
    c.is("idle", ["done"]);
  }
});

test("a message typed while Claude works gets a turn of its own, and no hook announces it", (t) => {
  const c = claude(t);
  c.write(prompt(1, "p1", "Go"));
  c.hook("prompt", "p1");
  c.hook("prompt", "p1"); // it was typed: this hook names the turn that is running
  c.write(say(2, "m1", "One."), turn(3), prompt(4, "p2", "And then this"));
  c.hook("stop", "p1");
  c.is("working", ["done"]);
  assert.equal(c.s.turns, 2, "so nobody's phone rings for the first one");
  c.write(say(5, "m2", "Two."), turn(6));
  c.hook("stop", "p2");
  c.is("idle", ["done", "done"]);
});

test("another plugin's hook that won't let Claude stop: it goes on until the transcript says otherwise", (t) => {
  const c = claude(t);
  c.write(prompt(1, "p1", "Go"));
  for (let k = 0; k < 3; k++) {
    c.write(say(2 + 4 * k, `m${k}`, "Finished."));
    c.hook("stop", "p1");
    c.write(goOn(3 + 4 * k, "p1", "The tests don't pass yet."));
    c.is("working", []);
  }
  c.write(turn(30));
  c.hook("stop", "p1");
  c.is("idle", ["done"]);
});

test("without a word from the transcript, the Stop hook ends the turn, and a tool call shows that it went on", (t) => {
  const c = claude(t);
  c.hook("prompt", "p1");
  c.is("working", []);
  c.hook("stop", "p1");
  c.is("idle", ["done"]);
  assert.equal(c.driver.toStop("p1", true), false);
  c.is("idle", ["done"]); // a subagent can outlive the turn
  assert.equal(c.driver.toStop("p1", false), false);
  c.is("working", ["done"]);
  c.hook("stop", "p1");
  c.is("idle", ["done", "done"]);
});

test("a transcript that never writes the end down has the hook's word for it, later", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = claude(t);
  c.write(prompt(1, "p1", "Go"), say(2, "m1", "Done."));
  c.hook("stop", "p1");
  t.mock.timers.tick(9000);
  c.is("working", []);
  t.mock.timers.tick(2000);
  c.is("idle", ["done"]);
  c.write(goOn(3, "p1", "Slow tests, and they fail."));
  c.is("working", ["done"]);
  c.write(turn(4));
  c.is("idle", ["done", "done"]);
});

test("stopped at the computer, and a turn of a moment right after it", (t) => {
  // Older versions run no hook for that.
  const c = claude(t);
  c.write(prompt(1, "p1", "Go"));
  c.hook("prompt", "p1");
  c.write(stopped(2, "p1"));
  c.is("idle", []);
  c.write(prompt(3, "p2", "Better"), say(4, "m2", "Yes."), turn(5));
  c.hook("prompt", "p2");
  c.hook("stop", "p2");
  c.is("idle", ["done"]);
  // On newer ones there is a hook, and it can be late.
  c.write(prompt(6, "p3", "Go on"));
  c.write(stopped(7, "p3"), prompt(8, "p4", "No, this"));
  c.hook("interrupted", "p3");
  c.is("working", ["done"]);
  c.hook("interrupted", "p4");
  c.is("idle", ["done"]);
});

test("the model can't be reached: failed, said once", (t) => {
  // 2.1.248 and 2.1.296 write the end of such a turn down like any other, before the hook says what it was.
  const old = claude(t);
  old.write(prompt(1, "p1", "Go"), apiError(2, "m1"), turn(3));
  old.hook("failed", "p1");
  old.is("idle", ["failed"]);
  // 2.1.358 doesn't.
  const now = claude(t);
  now.write(prompt(1, "p1", "Go"), apiError(2, "m1"));
  now.is("working", []);
  now.hook("failed", "p1");
  now.is("idle", ["failed"]);
  now.write(prompt(3, "p2", "Again"), say(4, "m2", "Here."), turn(5));
  now.is("idle", ["failed", "done"]);
});

test("Stop from a phone is for every call of that turn, whichever comes first, and for no other turn's", async (t) => {
  const c = claude(t);
  c.write(prompt(1, "p1", "Go"), use(2, "m1", "t1", "Agent", { description: "Look around" }), launched(3, "t1", "a1"), use(4, "m2", "t2", "Agent", { description: "Look here" }));
  await c.driver.interrupt(false);
  assert.equal(c.driver.toStop("p1", "a2"), true, "that of a subagent Claude waits for");
  assert.equal(c.driver.toStop("p1", "a1"), false, "one that works in the background goes on");
  assert.equal(c.driver.toStop("p0", "a2"), false, "one that an earlier turn left running");
  assert.equal(c.driver.toStop("p1", ""), true, "Claude's own");
  assert.equal(c.driver.toStop("p1", ""), true, "and the one next to it");
  c.write(result(5, "t2", "Nothing here."));
  assert.equal(c.driver.toStop("p1", "a3"), false, "Claude waits for no subagent, so this one belongs to one of those in the background");
  c.hook("interrupted", "p1");
  c.is("idle", []);
  assert.equal(c.driver.toStop("p1", ""), false);
  // The turn had ended by itself before any call, and the next one is running.
  c.write(prompt(6, "p2", "More"), ...readMeanwhile(7, "a1"));
  await c.driver.interrupt(false);
  c.write(turn(8), prompt(9, "p3", "Typed meanwhile"));
  assert.equal(c.driver.toStop("p3", ""), false);
  c.is("working", ["done"]);
});

const blocked = (text, at = Date.now()) => ({ type: "system", subtype: "informational", content: `UserPromptSubmit operation blocked by hook:\nnot today${text ? `\n\nOriginal prompt: ${text}` : ""}`, timestamp: new Date(at).toISOString() });

test("a prompt that a hook stops begins nothing, whether its transcript or our own hook is the first to tell", (t) => {
  const c = claude(t, [prompt(1, "p1", "Go"), turn(2)]), typed = (id, text) => c.hook("prompt", id, { at: Date.now(), print: printOf(text) });
  typed("p2", "Go\n");
  c.is("working", []);
  c.write(blocked("Go"));
  c.is("idle", []);
  // The other hook was done before ours had begun.
  c.write(blocked("Go", Date.now() - 60));
  typed("p3", "Go\n");
  c.is("idle", []);
  // The same words again, and this time nobody stops them. Later still, somebody does.
  typed("p4", "Go");
  c.is("working", []);
  c.write(prompt(3, "p4", "Go"), blocked("Go"));
  c.is("working", []); // that was another one, and Claude goes on with this
  typed("p5", "Go");
  c.write(say(4, "m1", "Fine."), turn(5));
  c.is("idle", ["done"]);
  // Twice the same at once, in either order.
  c.write(blocked("Twice"), blocked("Twice"));
  typed("p6", "Twice");
  typed("p7", "Twice");
  c.is("idle", ["done"]);
  typed("p8", "Twice");
  typed("p9", "Twice");
  c.write(blocked("Twice"), blocked("Twice"));
  c.is("idle", ["done"]);
});

test("a prompt that a hook stops, where its words aren't known: the times tell", (t) => {
  const c = claude(t, [prompt(1, "p1", "Go"), turn(2)]);
  c.hook("prompt", "p2"); // from a session that has been open since before an update
  c.write(blocked("Go"));
  c.is("idle", []);
  c.write(blocked(""));
  c.hook("prompt", "p3", { at: Date.now() - 5, print: printOf("Go") });
  c.is("idle", []);
  c.hook("prompt", "p4", { at: Date.now() + 5, print: printOf("Go") });
  c.is("working", []);
  c.write(blocked(""));
  c.is("idle", []);
});

test("commands Claude never sees begin and end nothing, and one it does see does", (t) => {
  const c = claude(t, [prompt(1, "p1", "Go"), turn(2)]);
  const context = { ...user(3, "## Context usage"), promptId: "p2", isMeta: true };
  c.write(context);
  c.is("idle", []);
  c.write(prompt(4, "p3", "Go"), { ...context, uuid: "again", promptId: "p4" }, say(5, "m3", "Working on it."));
  assert.equal(c.driver.turn, "p3");
  c.write(turn(6));
  c.is("idle", ["done"]);
  // "!ls": 2.1.248 doesn't mark it, but Claude answers.
  c.write({ ...user(7, "<bash-input>ls</bash-input>"), promptId: "p5" }, { ...user(8, "<bash-stdout>a.txt</bash-stdout>"), promptId: "p5" });
  c.write(say(9, "m5", "One file."));
  c.is("working", ["done"]);
  assert.equal(c.driver.turn, "p5");
  c.write(turn(10));
  c.is("idle", ["done", "done"]);
});

test("read again after a restart, the transcript tells whether the last turn is running", (t) => {
  const call = [prompt(1, "p1", "Go"), use(2, "m1", "toolu_1", "Bash", { command: "npm test" })];
  claude(t, call).is("working", []);
  claude(t, [...call, result(3, "toolu_1", "ok"), say(4, "m2", "Fine.")]).is("working", []);
  claude(t, [...call, result(3, "toolu_1", "ok"), say(4, "m2", "Fine."), turn(5)]).is("idle", []);
  claude(t, [...call, stopped(3, "p1")]).is("idle", []);
  claude(t, [prompt(1, "p1", "Go"), apiError(2, "m1")]).is("idle", []);
  // Hooks about what is history by now.
  const c = claude(t, [...call, turn(3), prompt(4, "p2", "Next")]);
  c.hook("stop", "p1");
  c.is("working", []);
});

test("the hooks of version 0.1.0, in a session that was open during an update, don't say which turn they mean", (t) => {
  const c = claude(t);
  c.hook("prompt");
  c.is("working", []);
  c.write(prompt(1, "p1", "Go"), say(2, "m1", "Done."), turn(3));
  c.hook("stop");
  c.is("idle", ["done"]);
  c.write(prompt(4, "p2", "More"));
  c.hook("prompt");
  assert.equal(c.driver.toStop("", ""), false);
  c.write(stopped(5, "p2"));
  c.is("idle", ["done"]);
  c.hook("prompt");
  c.hook("failed");
  c.is("idle", ["done", "failed"]);
  const alone = claude(t); // before there is a transcript
  alone.hook("prompt");
  alone.driver.evidence({ type: "blocked", at: Date.now() });
  alone.is("idle", []);
});

// Subagents and workflows that work in the background: Claude ends its turn, and begins another by itself when one has reported.
const send = (n, tool, id, more) => [use(n, `m-${tool}`, tool, "Agent", { description: "Check the parser" }), launched(n + 1, tool, id, more)];
const ends = (c) => c.s.log.snapshot().put.filter((r) => r.kind === "turn").map(({ interrupted = false, helpers = false }) => [interrupted, helpers]);

test("done only when the helpers are done, too, whoever tells first", (t) => {
  for (const order of ["hooks last", "hooks first"]) {
    const c = claude(t);
    const over = (n, id, helpers) => { if (order === "hooks first") c.hook("stop", id, { helpers }); c.write(turn(n)); if (order === "hooks last") c.hook("stop", id, { helpers }); };
    c.write(prompt(1, "p1", "Go"), ...send(2, "t1", "a1"), ...send(4, "t2", "w1", { taskId: "w1", taskType: "local_workflow" }), say(6, "m3", "They are on it."));
    over(7, "p1", ["a1", "w1"]);
    c.is("working", []);
    assert.deepEqual(ends(c), [[false, true]]);
    // One has reported, and the other works on.
    c.hook("prompt", "p2");
    c.write(reported(8, "p2", "a1"), say(9, "m4", "That one is fine."));
    over(10, "p2", ["w1"]);
    c.is("working", []);
    c.write(reported(11, "p3", "w1"), say(12, "m5", "All fine."));
    c.hook("prompt", "p3");
    over(13, "p3", []);
    c.is("idle", ["done"]);
    assert.deepEqual(ends(c), [[false, true], [false, true], [false, false]]);
  }
});

test("for how long the turn has been running: from when it began, or not at all if nothing says so", async (t) => {
  const ago = (sec, entry) => ({ ...entry, timestamp: new Date(Date.now() - sec * 1000).toISOString() });
  const ms = (c) => c.core.summary(c.s).turn, near = (got, sec) => assert.ok(got >= sec * 1000 - 50 && got < sec * 1000 + 2000, `${got} ms, not about ${sec} s`);
  // Shared in the middle of one, or read again after a restart: the transcript says when it began.
  const c = claude(t, [ago(90, prompt(1, "p1", "Go")), ago(80, say(2, "m1", "Looking.")), ago(70, meanwhile(3, "and quickly"))]);
  near(ms(c), 90);
  c.hook("prompt", "p1"); // late
  near(ms(c), 90);
  c.write(turn(4));
  assert.equal(ms(c), null);
  // The hook says it first.
  c.hook("prompt", "p2");
  near(ms(c), 0);
  c.write(ago(30, prompt(5, "p2", "Again")));
  near(ms(c), 0);
  // The part of the file that is read begins later: nobody knows, and an entry in the middle of it isn't the beginning.
  const long = claude(t, [ago(20, { ...say(1, "m1", "Still at it.") }), ago(10, goOn(2, "p1", "Not yet"))]);
  assert.deepEqual([long.core.summary(long.s).state, ms(long)], ["working", null]);
  // The next turn begins without a word that this one is over. Phones hear of that, and nothing of time that only goes by.
  const told = [];
  c.core.attach({ id: "p", dev: { id: "a", name: "a", via: "lan" }, send: (e, d) => { if (e === "session") told.push(d.turn); }, close() {} });
  await sleep(40);
  told.length = 0;
  c.core.changed(c.s);
  await sleep(60);
  assert.deepEqual(told, []);
  c.write(ago(5, prompt(6, "p3", "One more")));
  await sleep(60);
  assert.equal(told.length, 1);
  near(told[0], 5);
});

test("a message from a phone begins one: the time is its own, and not that of the one before", (t) => {
  const c = claude(t, [{ ...prompt(1, "p1", "Go"), timestamp: new Date(Date.now() - 90e3).toISOString() }]), { got, send } = inbox(c);
  c.write(turn(2));
  assert.equal(c.core.summary(c.s).turn, null);
  send("one-more-thing-1", "One more thing");
  c.core.delivered(c.s, { ids: ["one-more-thing-1"] });
  assert.equal(got.length, 1);
  const { state, turn: ms } = c.core.summary(c.s);
  assert.deepEqual([state, ms !== null && ms < 1000], ["working", true], `${ms} ms`);
});

test("how many helpers work in the background, and no time while only they do", (t) => {
  const c = claude(t), says = () => { const { state, turn: ms, helpers } = c.core.summary(c.s); return [state, ms === null, helpers]; };
  c.write(prompt(1, "p1", "Go"), ...send(2, "t1", "a1"), ...send(4, "t2", "a2"));
  assert.deepEqual(says(), ["working", false, 2]);
  c.write(turn(6));
  c.hook("stop", "p1", { helpers: ["a1", "a2"] });
  assert.deepEqual(says(), ["working", true, 2]);
  c.write(reported(7, "p2", "a1"));
  assert.deepEqual(says(), ["working", false, 1]);
  c.write(...readMeanwhile(8, "a2"), turn(9));
  c.hook("stop", "p2", { helpers: [] });
  assert.deepEqual(says(), ["idle", true, undefined]);
});

test("a session goes by its own name, and by its folder's until it has one", (t) => {
  const c = claude(t, [], { cwd: "/work/atlas" }), name = () => c.core.summary(c.s).title;
  assert.equal(name(), "atlas");
  c.write(prompt(1, "p1", "Go"), { type: "ai-title", aiTitle: "Fix the parser" });
  assert.equal(name(), "Fix the parser");
  c.core.turnOn({ sid: c.s.sid, title: "atlas" }); // /slash-rc again
  assert.equal(name(), "Fix the parser");
});

test("a helper that reports while Claude still works isn't waited for", (t) => {
  const c = claude(t);
  c.write(prompt(1, "p1", "Go"), ...send(2, "t1", "a1"), ...readMeanwhile(4, "a1"), say(5, "m2", "All fine."), turn(6));
  c.is("idle", ["done"]);
  c.hook("stop", "p1", { helpers: [] });
  c.is("idle", ["done"]);
  // Sent off again.
  c.write(prompt(7, "p2", "Ask it once more"), use(8, "m3", "t2", "SendMessage", { to: "a1" }), { ...result(9, "t2", "Resuming agent"), toolUseResult: { success: true, resumedAgentId: "a1" } }, turn(10));
  c.is("working", ["done"]);
});

test("Stop while only helpers work: the turn is over, they go on, and what they report begins the next", async (t) => {
  const c = claude(t, [], { tmux: { pane: "%nowhere", socket: "/nowhere" } });
  c.write(prompt(1, "p1", "Go"), ...send(2, "t1", "a1"), say(4, "m2", "It is on it."), turn(5));
  c.hook("stop", "p1", { helpers: ["a1"] });
  c.is("working", []);
  assert.equal(await c.driver.interrupt(false), "now");
  c.is("idle", []);
  assert.equal(c.driver.toStop("p1", "a1"), false);
  c.hook("stop", "p1", { helpers: ["a1"] }); // late
  c.is("idle", []);
  c.write(reported(6, "p2", "a1"));
  c.is("working", []);
  c.write(turn(7));
  c.is("idle", ["done"]);
  // Stopped in the middle of a turn: the same, and the phone is told that they go on.
  c.write(prompt(8, "p3", "Again"), ...send(9, "t2", "a2"), stopped(11, "p3"));
  c.is("idle", ["done"]);
  assert.deepEqual(ends(c).at(-1), [true, true]);
  // Outside tmux a Stop waits for the next call. If none comes, the turn ends by itself, and whoever stopped it isn't told "done" while a helper works.
  const d = claude(t);
  d.write(prompt(1, "p1", "Go"), ...send(2, "t1", "a1"));
  assert.equal(await d.driver.interrupt(false), "next");
  d.write(say(4, "m2", "It is on it."), turn(5));
  d.is("idle", []);
});

test("helpers from before the session was shared: the Stop hook tells whether they still work", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const before = [prompt(1, "p0", "Go"), ...send(2, "t1", "a1"), turn(4)];
  const next = (c) => c.write(prompt(5, "p1", "And this"), say(6, "m2", "Yes."), turn(7));
  const c = claude(t, before);
  c.is("idle", []);
  next(c);
  c.is("working", []);
  assert.deepEqual(ends(c), [[false, false], [false, false]]);
  c.hook("stop", "p1", { helpers: ["a1"] });
  c.is("working", []);
  assert.deepEqual(ends(c), [[false, false], [false, true]]);
  c.write(reported(8, "p2", "a1"), turn(9));
  c.hook("stop", "p2", { helpers: [] });
  c.is("idle", ["done"]);
  // It went with an earlier run of Claude Code.
  const gone = claude(t, before);
  next(gone);
  gone.hook("stop", "p1", { helpers: [] });
  gone.is("idle", ["done"]);
  // No word from the hook at all.
  const mute = claude(t, before);
  next(mute);
  mute.is("working", []);
  t.mock.timers.tick(10e3);
  mute.is("idle", ["done"]);
  assert.deepEqual(ends(mute), [[false, false], [false, false]]);
});

test("the last helper is gone and Claude has nothing more to do: done, a little later", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = claude(t);
  c.write(prompt(1, "p1", "Go"), ...send(2, "t1", "a1"), turn(4));
  c.hook("stop", "p1", { helpers: ["a1"] });
  c.write(readMeanwhile(5, "a1")[0]); // taken off Claude's list unread
  c.is("working", []);
  t.mock.timers.tick(10e3);
  c.is("idle", ["done"]);
  assert.deepEqual(ends(c), [[false, false]]);
});

test("a message from a phone that another plugin's hook stops: not delivered, and Claude isn't at work", (t) => {
  const c = claude(t), { got, send, state } = inbox(c);
  c.write(prompt(1, "p1", "Go"), turn(2));
  send("blocked-message-1", "The key is hunter2");
  c.core.delivered(c.s, { ids: ["blocked-message-1"] });
  c.is("working", ["done"]);
  c.write(blocked(got[0]));
  c.is("idle", ["done"]);
  assert.equal(state("blocked-message-1"), "failed");
  // The courier's word that Claude has it can come after that.
  send("blocked-message-2", "It is hunter3");
  c.write({ ...blocked(got[1]), uuid: "second" });
  c.core.delivered(c.s, { ids: ["blocked-message-2"] });
  c.is("idle", ["done"]);
  assert.equal(state("blocked-message-2"), "failed");
  // The same words once more: this time nothing stops them, and the one that was stopped stays that.
  send("blocked-message-3", "It is hunter3");
  c.core.delivered(c.s, { ids: ["blocked-message-3"] });
  c.write(fromInbox(3, got[2]));
  assert.deepEqual([state("blocked-message-2"), state("blocked-message-3")], ["failed", undefined]);
});

test("two messages from a phone that Claude's desktop app joins to one prompt: both have arrived, or both were stopped", (t) => {
  const c = claude(t, [prompt(1, "p1", "Go")].map(inApp)), { got, send, state } = inbox(c), both = (n) => [send(`joined-one-${n}`, "First question"), send(`joined-two-${n}`, "Second question"), c.core.delivered(c.s, { ids: [`joined-one-${n}`, `joined-two-${n}`] })];
  both(1);
  assert.deepEqual([state("joined-one-1"), state("joined-two-1")], ["sent", "sent"]);
  c.write(inApp(stopHooks(2)), inApp({ ...fromInbox(3, got.join("\n")), promptId: "p2", isMeta: true }));
  assert.deepEqual([state("joined-one-1"), state("joined-two-1")], [undefined, undefined]);
  assert.deepEqual([...c.s.log.recs.values()].map((e) => e.rec).filter((r) => r.via === "phone").map((r) => r.text), ["First question", "Second question"]);
  c.write(inApp(say(4, "m1", "Both, then.")), inApp(stopHooks(5)));
  both(2);
  c.write(inApp(blocked(got.slice(2).join("\n"))));
  assert.deepEqual([state("joined-one-2"), state("joined-two-2")], ["failed", "failed"]);
});

test("a message from a phone that Claude Code itself drops: not delivered, and Claude isn't at work", (t) => {
  const c = claude(t), { got, send, state } = inbox(c);
  const dropped = (n) => ({ type: "system", subtype: "informational", level: "warning", uuid: `dropped-${n}`, timestamp: new Date().toISOString(), content: "Dropped a peer message from unknown: identical to the previous message from this sender." });
  c.write(prompt(1, "p1", "Go"), turn(2));
  c.write(dropped(0)); // somebody else's, when no message is on its way
  c.is("idle", ["done"]);
  send("dropped-message-1", "Go on");
  c.core.delivered(c.s, { ids: ["dropped-message-1"] });
  c.write({ ...fromInbox(3, got[0]), promptId: "p2" }, say(3.5, "m1", "Going on."), turn(4));
  c.is("idle", ["done", "done"]);
  send("dropped-message-2", "Go on");
  c.core.delivered(c.s, { ids: ["dropped-message-2"] });
  c.is("working", ["done", "done"]);
  c.write(dropped(1));
  c.is("idle", ["done", "done"]);
  assert.equal(state("dropped-message-2"), "failed");
  // While Claude works on something, it goes on.
  c.write(prompt(5, "p3", "Go"));
  send("dropped-message-3", "Go on");
  c.core.delivered(c.s, { ids: ["dropped-message-3"] });
  c.write(dropped(2));
  c.is("working", ["done", "done"]);
  assert.equal(state("dropped-message-3"), "failed");
});

// Claude Code's own dialog for a helper in the background waits for our hook, so the terminal says nothing while a phone has the prompt.
test("what a helper in the background asks for goes to the computer as soon as somebody is there, or no phone is", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const c = claude(t, [prompt(1, "p1", "Go"), ...send(2, "t1", "a1"), use(4, "m9", "t9", "Agent", { description: "Look here" })]);
  // A terminal's access time is when a key was last pressed there.
  const dir = tempDir(), tty = path.join(dir, "tty"), key = (at = Date.now()) => fs.utimesSync(tty, at / 1000, at / 1000);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(tty, "");
  key(Date.now() - 60e3);
  Object.assign(c.driver, { terminal: async () => tty, restMs: 2000 });
  c.phone.hears = () => true; // it is there all the time
  const pass = async (sec) => { for (let i = 0; i < sec * 2; i++) { t.mock.timers.tick(500); await new Promise(setImmediate); } };
  const ask = async (agent_id) => {
    const h = { out: null }, { result } = c.driver.permission({ tool_name: "Bash", tool_input: { command: "make" }, agent_id, agent_type: "Explore" }, { permissionTimeoutSec: 3600, questionTimeoutSec: 3600 });
    result.then((r) => { h.out = r; });
    h.a = [...c.s.asks.values()].at(-1);
    await pass(1);
    return h;
  };
  // Nobody is at the computer. A key pressed there long before says nothing, and neither does the one we press for a Stop.
  const one = await ask("a1");
  await pass(20);
  c.driver.pressed = Date.now();
  key(Date.now() + 40);
  await pass(10);
  assert.equal(one.out, null);
  // One sign and then nothing: the terminal said by itself that its window isn't in front any more. Somebody has gone, not come.
  for (let i = 0; i < 2; i++) { key(); await pass(40); }
  assert.equal(one.out, null);
  // Somebody types: the dialog would take that for an answer, so it waits until they rest.
  for (let i = 0; i < 5; i++) { key(); await pass(1); }
  assert.equal(one.out, null);
  await pass(3);
  assert.deepEqual([one.out, one.a.how, one.a.still], [{}, "expired", true]);
  // For one that Claude waits for, the terminal's dialog is there all the time.
  const beside = await ask("a2");
  key();
  await pass(5);
  assert.equal(beside.out, null);
  // The phone has gone, and gets no notifications.
  const two = await ask("a1");
  assert.equal(two.out, null);
  c.core.detach(c.phone);
  await pass(1);
  const three = await ask("a1");
  assert.deepEqual([two.out, three.out, beside.out], [{}, {}, null]);
  // With notifications the prompt stays for the phone.
  c.core.push = { reaches: () => true, notify() {} };
  const four = await ask("a1");
  await pass(100);
  assert.equal(four.out, null);
  c.core.settle(c.s, four.a, "computer");
  c.core.settle(c.s, beside.a, "computer");
});

test("a No at the computer to what a helper asks: nothing says so but the helper's end", async (t) => {
  for (const end of ["the transcript", "the Stop hook", "all of them are gone"]) {
    const c = claude(t, [prompt(1, "p1", "Go"), ...send(2, "t1", "a1")]);
    const asked = c.driver.permission({ tool_name: "Bash", tool_input: { command: "make" }, agent_id: end === "all of them are gone" ? "sent-off-by-a1" : "a1", agent_type: "Explore" }, { permissionTimeoutSec: 3600, questionTimeoutSec: 3600 });
    const a = [...c.s.asks.values()].at(-1);
    c.core.settle(c.s, a, "expired"); // it is open in the terminal now
    assert.deepEqual(await asked.result, {});
    c.write(say(4, "m2", "It is on it."), turn(5));
    c.hook("stop", "p1", { helpers: ["a1"] });
    c.is("computer", ["permission"]);
    if (end === "the transcript") c.write(reported(6, "p2", "a1"), turn(7));
    else c.hook("stop", "p1", { helpers: [] });
    assert.deepEqual([a.how, a.still], ["computer", false], end);
    assert.notEqual(c.core.summary(c.s).state, "computer");
  }
  // Claude waits for this one, whose prompt is open in the terminal all the time. Another's end says nothing about it.
  const c = claude(t, [prompt(1, "p1", "Go"), ...send(2, "t1", "a1"), use(4, "m9", "t9", "Agent", { description: "Look here" })]);
  c.driver.permission({ tool_name: "Bash", tool_input: { command: "make" }, agent_id: "a2", agent_type: "Explore" }, { permissionTimeoutSec: 3600, questionTimeoutSec: 3600 });
  const a = [...c.s.asks.values()].at(-1);
  c.core.settle(c.s, a, "expired");
  c.write(reported(6, "p2", "a1"));
  assert.deepEqual([a.how, a.still], ["expired", true]);
  c.is("computer", ["permission"]);
});

// Stop in tmux is a key press, and nobody can say who gets it. A stand-in for tmux, and for the ps that tells who is in front there.
function inTmux(t, c) {
  const dir = tempDir(), log = path.join(dir, "keys"), { PATH } = process.env;
  fs.writeFileSync(log, "");
  fs.writeFileSync(path.join(dir, "mode"), "0");
  fs.writeFileSync(path.join(dir, "tmux"), `#!/bin/sh\ncd "${dir}"; case "$*" in *display-message*) echo "/dev/ttys009 $(cat mode)";; *) echo "$*" >> keys;; esac\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "ps"), "#!/bin/sh\necho 'ttys009 S+'\n", { mode: 0o755 });
  process.env.PATH = `${dir}:${PATH}`;
  t.after(() => { process.env.PATH = PATH; fs.rmSync(dir, { recursive: true, force: true }); });
  Object.assign(c.s, { pid: process.pid });
  Object.assign(c.driver, { tmux: { pane: "%1", socket: "/s" }, keyMs: 150, quietMs: 500 });
  return { keys: () => fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => l.replace("-S /s send-keys -t %1 ", "")), mode: (m) => fs.writeFileSync(path.join(dir, "mode"), String(m)) };
}
const at = [prompt(1, "p1", "Go"), use(2, "m1", "t1", "Bash", { command: "make" })]; // in the middle of a command

test("Stop in tmux: the key is pressed until the turn is over, and only that counts", async (t) => {
  const c = claude(t, at), tmux = inTmux(t, c);
  // Vim's INSERT mode, or an open menu, takes the first one.
  const said = c.driver.interrupt(false), again = c.driver.interrupt(false); // somebody taps twice
  await until(() => tmux.keys().length === 2, "a second key press");
  c.write(stopped(3, "p1"));
  assert.deepEqual([await said, await again, tmux.keys()], ["now", "now", ["Escape", "Escape"]]);
  c.is("idle", []);
  // Scrolled back: tmux would take it.
  c.write(prompt(4, "p2", "And now"), use(5, "m2", "t2", "Bash", { command: "make" }));
  tmux.mode(1);
  const next = c.driver.interrupt(false);
  await until(() => tmux.keys().length === 4, "the key press");
  c.write(stopped(6, "p2"));
  assert.deepEqual([await next, tmux.keys().slice(2)], ["now", ["-X cancel", "Escape"]]);
});

test("Stop in tmux when nothing takes the key: the turn goes on, says so, and ends before its next tool call", async (t) => {
  const c = claude(t, at), tmux = inTmux(t, c);
  assert.equal(await c.driver.interrupt(false), "next");
  assert.equal(tmux.keys().length, 3);
  await sleep(700);
  c.is("working", []); // the command still runs
  const dev = { id: "a", name: "a", via: "lan" }, taken = [];
  c.driver.courierAsks("c1", (r) => taken.push(...(r.messages || [])));
  c.core.send(dev, c.s, { id: "what-comes-next-1", epoch: c.s.log.epoch, text: "Try it the other way" });
  assert.deepEqual(taken, [], "that is for the next turn");
  c.write(result(3, "t1", "ok"));
  assert.equal(c.driver.toStop("p1", ""), true);
  c.hook("interrupted", "p1");
  assert.equal(taken.length, 1);
  c.hook("prompt", "p2");
  assert.equal(c.driver.toStop("p2", ""), false, "that was for the one before");
});

test("Stop in tmux while a helper's prompt is open there: it isn't answered by that", async (t) => {
  const c = claude(t, [prompt(1, "p1", "Go"), ...send(2, "t0", "a1"), use(4, "m1", "t1", "Bash", { command: "make" })]), tmux = inTmux(t, c);
  c.driver.permission({ tool_name: "Bash", tool_input: { command: "touch x" }, agent_id: "a1", agent_type: "Explore" }, { permissionTimeoutSec: 3600, questionTimeoutSec: 3600 });
  c.core.settle(c.s, [...c.s.asks.values()].at(-1), "expired");
  assert.deepEqual([await c.driver.interrupt(false), tmux.keys()], ["next", []]);
  assert.equal(c.driver.toStop("p1", ""), true);
  // One that Claude waits for ends with the turn.
  const d = claude(t, [prompt(1, "p1", "Go"), use(2, "m1", "t1", "Agent", { description: "Look here" })]), other = inTmux(t, d);
  d.driver.permission({ tool_name: "Bash", tool_input: { command: "touch x" }, agent_id: "a2", agent_type: "Explore" }, { permissionTimeoutSec: 3600, questionTimeoutSec: 3600 });
  d.core.settle(d.s, [...d.s.asks.values()].at(-1), "expired");
  const said = d.driver.interrupt(false);
  await until(() => other.keys().length, "a key press");
  d.write(stopped(3, "p1"));
  assert.equal(await said, "now");
});

// Claude's desktop app has no terminal. There the courier puts a line into the session's inbox that ends the turn.
test("Stop in Claude's desktop app: one line for that turn, now or never, and the next one goes on", async (t) => {
  const c = claude(t, at.map(inApp)), got = [], app = (...l) => c.write(...l.map(inApp));
  let leave = null;
  const poll = () => { leave = c.driver.courierAsks("c1", ({ stop, messages = [], exit }) => { got.push(...[stop, ...messages].filter(Boolean)); if (!exit) poll(); }); };
  c.driver.keyMs = 200;
  poll();
  const said = c.driver.interrupt(false), again = c.driver.interrupt(false); // somebody taps twice
  await until(() => got.length, "the line");
  assert.ok(isStop(got[0].text, c.driver.nonce) && !isStop(got[0].text, "another"), got[0].text);
  assert.ok(got[0].until > Date.now() && got[0].until <= Date.now() + 1000, "for a courier that sleeps in between it's over");
  app(cutShort(3));
  assert.deepEqual([await said, await again], ["now", "now"]);
  c.is("idle", []);
  // A command that runs ends first. Until then another tap adds nothing, and what is written waits.
  app(prompt(4, "p2", "And now"), use(5, "m2", "t2", "Bash", { command: "make" }));
  const waits = c.driver.interrupt(false);
  await until(() => got.length === 2, "its line");
  app(inQueue(5.5, got[1].text));
  assert.deepEqual([await waits, await c.driver.interrupt(false), got.length], ["next", "next", 2]);
  assert.notEqual(got[1].text, got[0].text, "Claude Code drops a line that it has just had");
  c.core.send({ id: "a", name: "a", via: "lan" }, c.s, { id: "what-comes-next-2", epoch: c.s.log.epoch, text: "Try it the other way" });
  c.is("working", []);
  assert.equal(c.driver.toStop("p2", ""), true, "and should the line do nothing, the next tool call is stopped");
  app(result(6, "t2", "ok"), cutShort(7));
  c.is("idle", []);
  assert.equal(untagged(got[2]?.text, c.driver.nonce)?.text, "Try it the other way");
  // No courier is there in time. It gets no old line later, for a turn that nobody has stopped.
  c.core.forgetMsg(c.s, [...c.s.msgs.values()][0]);
  leave();
  app(prompt(8, "p3", "Go on"), use(9, "m3", "t3", "Bash", { command: "make" }));
  assert.equal(await c.driver.interrupt(false), "next");
  app(result(10, "t3", "ok"), stopHooks(11), prompt(12, "p4", "And on"));
  poll();
  assert.equal(got.length, 3);
  c.is("working", ["done"]);
  // A turn that the hook has told of and the transcript never will.
  c.hook("prompt", "p5");
  const last = c.driver.interrupt(false);
  await until(() => got.length === 4, "its line");
  app(cutShort(13));
  assert.equal(await last, "now");
  c.is("idle", ["done"]);
  c.hook("prompt", "p6");
  app(cutShort(14)); // whatever this was, nobody has stopped that one
  c.hook("halted");
  c.is("working", ["done"]);
  // The hook that keeps the line from Claude says so as well, should a version write it down in other words.
  const more = c.driver.interrupt(false);
  await until(() => got.length === 5, "its line");
  c.hook("halted");
  assert.equal(await more, "now");
  app(cutShort(15));
  c.is("idle", ["done"]);
});

test("Stop in Claude's desktop app when its line gets lost on the way: another tap sends a new one", async (t) => {
  const c = claude(t, at.map(inApp)), got = [], app = (...l) => c.write(...l.map(inApp));
  const poll = () => c.driver.courierAsks("c1", ({ stop, exit }) => { if (stop) got.push({ ...stop, at: Date.now() }); if (!exit) poll(); });
  Object.assign(c.driver, { keyMs: 100, lostMs: 500 });
  poll();
  // The courier was too late with it, or the inbox didn't take it: nothing says so but that it isn't there.
  assert.deepEqual([await c.driver.interrupt(false), got.length], ["next", 1]);
  assert.deepEqual([await c.driver.interrupt(false), got.length], ["next", 2]);
  assert.ok(got[1].at - got[0].at >= 500, "not before the first one had its time");
  assert.notEqual(got[1].text, got[0].text);
  // This one is there. However long it has to wait for a command, no third one comes: it could end a later turn.
  app(inQueue(3, got[1].text));
  await sleep(550);
  assert.deepEqual([await c.driver.interrupt(false), got.length], ["next", 2]);
  app(cutShort(4));
  c.is("idle", []);
});

test("Claude Code drops the line of a Stop: that is no message's fault, and the next tap sends another at once", async (t) => {
  const c = claude(t, at.map(inApp)), got = [], state = () => c.s.msgs.get("sent-before-that")?.state;
  const poll = () => c.driver.courierAsks("c1", ({ stop, messages = [], exit }) => { got.push(...[stop, ...messages].filter(Boolean)); if (!exit) poll(); });
  const dropped = (when) => inApp({ type: "system", subtype: "informational", level: "warning", uuid: `dropped-${when}`, timestamp: new Date(when).toISOString(), content: "Dropped a peer message from unknown: too many messages" });
  c.driver.keyMs = 100;
  poll();
  c.core.send({ id: "a", name: "a", via: "lan" }, c.s, { id: "sent-before-that", epoch: c.s.log.epoch, text: "And the docs, please" });
  c.core.delivered(c.s, { ids: ["sent-before-that"] });
  await c.driver.interrupt(false);
  assert.equal(got.length, 2);
  c.write(dropped(Date.now()));
  assert.deepEqual([state(), c.core.summary(c.s).state], ["sent", "working"]);
  const began = Date.now();
  await c.driver.interrupt(false);
  assert.ok(got.length === 3 && Date.now() - began < 1000);
  // What was dropped before the line went was the message.
  c.write(dropped(Date.now() - 5e3));
  assert.equal(state(), "failed");
});

test("a terminal gets no such line", async (t) => {
  const c = claude(t, at.map((e) => ({ ...e, entrypoint: "cli" }))), got = [];
  c.driver.keyMs = 50;
  c.driver.courierAsks("c1", (r) => got.push(r));
  assert.deepEqual([await c.driver.interrupt(false), got], ["next", []]);
});

test("Claude's desktop app shows what a helper in the background asks for at once: a phone has it beside that, however many people are there", async (t) => {
  const c = claude(t, [prompt(1, "p1", "Go"), ...send(2, "t1", "a1")].map(inApp));
  let looked = 0;
  c.driver.terminal = async () => { looked++; return null; };
  c.driver.permission({ tool_name: "Bash", tool_input: { command: "make" }, agent_id: "a1", agent_type: "Explore" }, { permissionTimeoutSec: 3600, questionTimeoutSec: 3600 });
  const a = [...c.s.asks.values()].at(-1);
  c.core.detach(c.phone);
  await sleep(50);
  assert.deepEqual([a.done, looked, "alone" in c.s.log.get(a.id)], [false, 0, false]);
  c.core.settle(c.s, a, "computer");
});

test("a No in Claude's desktop app to what a helper asks: its own transcript has it, or its end", async (t) => {
  const c = claude(t, [prompt(1, "p1", "Go"), ...send(2, "t1", "a1"), ...send(4, "t2", "a2")].map(inApp)), dir = path.join(c.driver.transcript.slice(0, -6), "subagents"), file = path.join(dir, "agent-a1.jsonl");
  const ask = (agent_id, command) => { c.driver.permission({ tool_name: "Bash", tool_input: { command }, agent_id, agent_type: "Explore" }, { permissionTimeoutSec: 3600, questionTimeoutSec: 3600 }); return [...c.s.asks.values()].at(-1); };
  const now = (e, at = Date.now()) => ({ ...e, isSidechain: true, timestamp: new Date(at).toISOString() }), call = (n, tool, command) => use(n, `m${n}`, tool, "Bash", { command });
  fs.mkdirSync(dir, { recursive: true });
  // The same command was refused before, and another one comes back while this is open.
  fs.writeFileSync(file, [now(call(6, "t6", "make"), Date.now() - 9e3), now(refused(7, "t6"), Date.now() - 5e3)].map(line).join(""));
  const one = ask("a1", "make");
  fs.appendFileSync(file, [now(call(8, "t8", "ls")), now(call(9, "t9", "make")), now(result(10, "t8", "ok"))].map(line).join(""));
  await sleep(700);
  assert.equal(one.done, false);
  fs.appendFileSync(file, line(now(refused(11, "t9"))));
  await until(() => one.done, "the word");
  assert.equal(one.how, "denied-computer");
  // Another tool's words for it.
  const own = ask("a1", "make lint");
  fs.appendFileSync(file, [now(call(20, "t20", "make lint")), now({ ...result(21, "t20", "Not like this.", true), permissionDecision: { decision: "reject", source: "user_reject" } })].map(line).join(""));
  await until(() => own.done, "the word");
  assert.equal(own.how, "denied-computer");
  // Nothing of it is there to be read.
  const two = ask("a2", "make"), other = ask("a1", "make install");
  c.write(reported(12, "p2", "a2"));
  assert.deepEqual([two.how, other.done], ["computer", false]);
  // The No is there, and in the same moment the helper has ended.
  fs.appendFileSync(file, [now(call(22, "t22", "make install")), now(refused(23, "t22"))].map(line).join(""));
  c.write(reported(24, "p3", "a1"));
  assert.equal(other.how, "denied-computer");
});

// How each end of a call was seen to be written down in the app by 2.1.358, and what older versions have of it: only the words.
const NO = "The user doesn't want to proceed with this tool use. The tool use was rejected.", LOST = "Tool permission request failed: AbortError: Tool permission stream closed before response received";
const by = (decision, source, more) => ({ permissionDecision: { decision, source, reasonCode: "unknown" }, toolDenialKind: decision === "reject" ? "permission-rule" : undefined, ...more });
const ENDS = [
  // What it was; its words; what else the entry has; what a request was that no phone decided; what comes of a phone's Allow, and of its Deny.
  ["allowed there", "ok", by("accept", "user_temporary"), "allowed-computer", "allowed-computer", "allowed-computer"],
  ["allowed there, and it failed", "Exit code 1\nmake: ***", by("accept", "user_temporary"), "allowed-computer", "allowed-computer", "allowed-computer"],
  ["allowed there, and stopped while it ran", NO, { toolDenialKind: "user-rejected", toolCallEnded: "stopped_during_run" }, "allowed-computer", "allowed", "allowed-computer"],
  ["a No there, or the hook's", NO, { toolDenialKind: "user-rejected" }, "denied-computer", "denied-computer", "denied"],
  ["a No there, in other words", "Not like this.", by("reject", "user_reject"), "denied-computer", "denied-computer", "denied-computer"],
  ["a No of another plugin's hook", "The lab says no.", by("reject", "hook"), "denied-computer", "denied-computer", "denied"],
  ["stopped with its turn", "Tool permission request aborted", by("reject", "user_abort"), "stopped", "stopped", "stopped"],
  ["stopped before it ran", NO, { toolDenialKind: "user-rejected", toolDenialBeforeRun: true, toolCallEnded: "stopped_before_run" }, "stopped", "stopped", "stopped"],
  ["the app closed the session", LOST, by("reject", "config", { toolDenialUnanswered: "stream-closed" }), "ended", "ended", "ended"],
  ["nobody answered, for another reason", "Nobody was there.", { toolDenialKind: "permission-rule", toolDenialUnanswered: "another-reason" }, "computer", "computer", "computer"],
  ["refused by the app itself, with nobody's word", "The app reported that nobody answered this question.", by("reject", "config"), "computer", "computer", "computer"],
  ["older: allowed there, and it failed", "Exit code 2", {}, "allowed-computer", "allowed", "allowed-computer"],
  ["older: stopped", "Tool permission request aborted", {}, "stopped", "stopped", "stopped"],
  ["older: closed", LOST, {}, "ended", "ended", "ended"],
  ["older: an error that doesn't say", "Something went wrong.", {}, "computer", "allowed", "computer"],
];

test("a request counts as allowed only if the call ran, whatever else became of it", (t) => {
  const dev = { id: "a", name: "a", via: "lan" }, times = { permissionTimeoutSec: 3600, questionTimeoutSec: 3600 };
  // before: what a phone did with the request before the transcript had the result.
  const became = ([, text, more], before, [tool, input] = ["Bash", { command: "make" }]) => {
    const c = claude(t, [prompt(1, "p1", "Go")].map(inApp));
    c.driver.permission({ tool_name: tool, tool_input: input }, times);
    const a = [...c.s.asks.values()].at(-1);
    if (before) assert.equal(c.core.decide(dev, a.id, { sid: c.s.sid, epoch: c.s.log.epoch, decision: before }).status, 200);
    c.write(...[use(2, "m1", "t1", tool, input), { ...result(3, "t1", text, text !== "ok"), ...more }].map(inApp));
    const { decided, ...step } = c.s.log.get("t1"), card = c.s.log.get(a.id);
    assert.deepEqual([decided?.how, card.sure, !!card.by], [card.how, true, /^(allowed|denied)$/.test(card.how)], text);
    // Only what ran can have failed. One that nobody is known to have decided is an error, as its result says.
    if (step.state === "error") assert.equal(went({ ...step, decided }), /^(allowed.*|computer|answered.*)$/.test(card.how) ? "error" : "stopped");
    return card.how;
  };
  for (const end of ENDS) {
    const [what, , , how, allow, deny] = end;
    assert.deepEqual([null, "leave", "allow", "deny"].map((before) => became(end, before)), [how, how, allow, deny], what);
    // A question that nobody answered isn't answered.
    assert.equal(became(end, "leave", ["AskUserQuestion", { questions: [{ question: "Which one?", options: [{ label: "A" }, { label: "B" }] }] }]), how === "allowed-computer" ? "answered-computer" : how, `a question: ${what}`);
  }
});

test("a question that somebody skipped, or that nobody answered in time, wasn't answered", (t) => {
  const [q, r] = ["Which one?", "Which other?"], questions = [q, r].map((question) => ({ question, options: [{ label: "A" }, { label: "B" }] })), waited = { questions, answers: {}, afkTimeoutMs: 300000 };
  const became = (toolUseResult, answered) => {
    const c = claude(t, [prompt(1, "p1", "Go")].map(inApp)), done = () => c.hook("tooldone", "p1", { id: "t1", tool: "AskUserQuestion", input: { questions }, ok: true });
    c.driver.permission({ tool_name: "AskUserQuestion", tool_input: { questions } }, { permissionTimeoutSec: 3600, questionTimeoutSec: 3600 });
    const [a] = c.s.asks.values();
    if (answered) c.core.decide({ id: "a", name: "a", via: "lan" }, a.id, { sid: c.s.sid, epoch: c.s.log.epoch, choices: [{ picked: [0] }, { picked: [0] }] });
    done(); // the tool has run, whoever answered: this word can come before the other one, or after it
    c.write(...[use(2, "m1", "t1", "AskUserQuestion", { questions }), { ...result(3, "t1", "…"), ...by("accept", "user_temporary"), toolUseResult }].map(inApp));
    done();
    const { how, after } = c.s.log.get(a.id);
    return [how, after];
  };
  const skipped = { [q]: { unanswered: "skipped" }, [r]: { unanswered: "dismissed" } }, answers = { [q]: "[No preference]", [r]: "[User dismissed]" };
  assert.deepEqual([
    became({ questions, answers: { [q]: "B", [r]: "A" } }), became({ questions, answers, annotations: skipped }), became({ questions, answers: { ...answers, [r]: "A" }, annotations: { [q]: skipped[q] } }), became(waited), became(waited, true),
  ], [["answered-computer", undefined], ["computer", undefined], ["answered-computer", undefined], ["timeout", 300], ["timeout", 300]]);
});

test("an error that doesn't say what became of the request, and then the hook that runs only after a call ran", (t) => {
  const c = claude(t, [prompt(1, "p1", "Go")].map(inApp)), input = { command: "make" };
  c.driver.permission({ tool_name: "Bash", tool_input: input }, { permissionTimeoutSec: 3600, questionTimeoutSec: 3600 });
  const [a] = c.s.asks.values();
  c.write(...[use(2, "m1", "t1", "Bash", input), result(3, "t1", "Something went wrong.", true)].map(inApp));
  assert.equal(a.how, "computer");
  c.hook("tooldone", "p1", { id: "t1", tool: "Bash", input, ok: false });
  assert.deepEqual([a.how, c.s.log.get("t1").decided.how], ["allowed-computer", "allowed-computer"]);
});

test("a phone's No to what a helper asks in Claude's desktop app: nobody hears that it counted before that shows", async (t) => {
  const c = claude(t, [prompt(1, "p1", "Go"), ...send(2, "t1", "a1")].map(inApp)), dir = path.join(c.driver.transcript.slice(0, -6), "subagents"), file = path.join(dir, "agent-a1.jsonl"), told = [];
  const put = c.s.log.put.bind(c.s.log), says = (a) => c.s.log.get(a.id);
  c.s.log.put = (rec, more) => { if (rec.kind === "ask") told.push(rec.how ?? rec.state); return put(rec, more); };
  const write = (e) => fs.appendFileSync(file, line({ ...e, isSidechain: true, timestamp: new Date().toISOString() }));
  const ask = (n, command, agent_id = "a1") => {
    c.driver.permission({ tool_name: "Bash", tool_input: { command }, agent_id, agent_type: "Explore" }, { permissionTimeoutSec: 3600, questionTimeoutSec: 3600 });
    if (agent_id === "a1") write(use(n, `m${n}`, `t${n}`, "Bash", { command }));
    told.length = 0;
    return [...c.s.asks.values()].at(-1);
  };
  const no = (a, id = "a") => c.core.decide({ id, name: id, via: "lan" }, a.id, { sid: c.s.sid, epoch: c.s.log.epoch, decision: "deny" });
  c.driver.saysMs = 600;
  fs.mkdirSync(dir, { recursive: true });
  // It counts, and that is written down at once.
  const one = ask(6, "make"), first = no(one), second = no(one, "b");
  assert.deepEqual(await one.result, { how: "denied" }, "the hook has it without a wait");
  await sleep(150);
  assert.deepEqual([says(one).state, told], ["open", []]);
  write(refused(7, "t6"));
  assert.deepEqual(await first, { status: 200, body: { ok: true, how: "denied" } });
  const { status, body } = await second;
  assert.deepEqual([status, body.code, body.how, body.mine, says(one).sure, says(one).by.name, told], [409, "resolved", "denied", false, true, "a", ["denied"]]);
  // Somebody had allowed it in the app. Until the command has ended nothing says so but that the No has done nothing.
  const two = ask(8, "make install"), late = await no(two);
  assert.deepEqual([late.status, late.body.code, late.body.how, says(two).by], [409, "resolved", "answered-computer", undefined]);
  c.hook("tooldone", "p1", { id: "t8", tool: "Bash", input: { command: "make install" }, agent: "a1", ok: true });
  assert.deepEqual([says(two).how, told], ["allowed-computer", ["answered-computer", "allowed-computer"]]);
  // It did count, and took longer than that.
  const three = ask(9, "make dist");
  assert.equal((await no(three)).body.how, "answered-computer");
  write(refused(10, "t9"));
  await until(() => says(three).how === "denied", "the correction");
  assert.deepEqual([says(three).by.name, told], ["a", ["answered-computer", "denied"]]);
  // A name that can't be that of a file: nothing would tell, so nobody waits for it.
  assert.deepEqual(no(ask(11, "make docs", "../a1")).body, { ok: true, how: "denied" });
  // The session is closed before anybody knows.
  const last = no(ask(12, "make clean"));
  c.driver.event({ event: "end", reason: "other" });
  assert.deepEqual([(await last).body.how, told], ["ended", ["ended"]]);
});

test("Stop in tmux before Claude has said anything, which older versions leave no trace of", async (t) => {
  const c = claude(t, [prompt(1, "p1", "Go")]), tmux = inTmux(t, c), began = Date.now();
  assert.equal(await c.driver.interrupt(false), "next");
  await until(() => c.core.summary(c.s).state === "idle", "it to count as stopped");
  assert.ok(Date.now() - began > 480);
  assert.equal(tmux.keys().length, 3);
  // It was only slow to begin, and something else had taken the keys.
  c.write(use(2, "m1", "t1", "Bash", { command: "make" }));
  c.is("working", []);
  assert.equal(c.driver.toStop("p1", ""), true);
});
