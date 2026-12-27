// When Claude is working and when it is done, from what Claude Code's hooks and its transcript say. Neither tells everything, and
// they come in any order. Each case is what 2.1.248, 2.1.296 and 2.1.358 were seen to do.
import { sleep, tempDir } from "./support/daemon.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Core } from "../lib/core.mjs";
import { DEFAULTS, ensureHome } from "../lib/paths.mjs";
import { apiError, goOn, line, prompt, result, say, stopped, turn, use, user } from "./support/transcripts.mjs";

ensureHome();
let made = 0;
// A session, its transcript, and a phone that notes what it is told.
function claude(t, lines = [], more = {}) {
  const dir = tempDir(), sid = `turns-${++made}`, file = path.join(dir, `${sid}.jsonl`);
  const core = new Core({ config: structuredClone(DEFAULTS), devices: { lan: { all: [{ id: "a", name: "a", via: "lan" }], public: (d) => d } } });
  const told = [];
  core.attach({ id: "c", dev: { id: "a", name: "a", via: "lan" }, send: (e, d) => { if (e === "notice") told.push(d.what); }, close() {} });
  const write = (...l) => fs.appendFileSync(file, l.map(line).join(""));
  write(...lines);
  const s = core.turnOn({ sid, transcript: file, ...more }), { driver } = s;
  t.after(() => { core.turnOff(sid); fs.rmSync(dir, { recursive: true, force: true }); });
  return {
    core, s, driver, told,
    write: (...l) => { write(...l); driver.reader.read(); },
    hook: (event, id, extra) => driver.event({ event, prompt: id, ...extra }),
    is: (state, notices = told) => assert.deepEqual([core.summary(s).state, told], [state, notices]),
  };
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
  c.write(prompt(1, "p1", "Go"));
  await c.driver.interrupt(false);
  assert.equal(c.driver.toStop("p1", true), true, "a subagent's");
  assert.equal(c.driver.toStop("p0", true), false, "one that an earlier turn left running");
  assert.equal(c.driver.toStop("p1", false), true, "Claude's own");
  assert.equal(c.driver.toStop("p1", false), true, "and the one next to it");
  c.hook("interrupted", "p1");
  c.is("idle", []);
  assert.equal(c.driver.toStop("p1", true), false);
  // The turn had ended by itself before any call, and the next one is running.
  c.write(prompt(2, "p2", "More"));
  await c.driver.interrupt(false);
  c.write(turn(3), prompt(4, "p3", "Typed meanwhile"));
  assert.equal(c.driver.toStop("p3", false), false);
  c.is("working", ["done"]);
});

test("a prompt that a hook stops begins nothing", (t) => {
  const blocked = { type: "system", subtype: "informational", content: "UserPromptSubmit operation blocked by hook:\nnot today\n\nOriginal prompt: Go", timestamp: new Date().toISOString() };
  const c = claude(t, [prompt(1, "p1", "Go"), turn(2)]);
  c.hook("prompt", "p2");
  c.is("working", []);
  c.write(blocked);
  c.is("idle", []);
  c.hook("prompt", "p3", { at: Date.parse(blocked.timestamp) - 5 }); // the same, the other way round
  c.is("idle", []);
  // While Claude works, that goes on.
  c.write(prompt(3, "p4", "Go"));
  c.hook("prompt", "p4");
  c.write(blocked);
  c.is("working", []);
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
  assert.equal(c.driver.toStop("", false), false);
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
