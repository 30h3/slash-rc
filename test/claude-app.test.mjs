// A session in Claude's desktop app that has ended. The app ends one by itself, too, while somebody still wants it, so a phone keeps it and says so.
import { Daemon, sleep, tempDir, until } from "./support/daemon.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Core } from "../lib/core.mjs";
import { DEFAULTS, ensureHome, onFile } from "../lib/paths.mjs";
import { fromInbox, inApp, line, prompt, say, stopHooks } from "./support/transcripts.mjs";

ensureHome();
const CLOSED = /^This session was closed in the Claude app\. .+ To go on, open it there and type \/slash-rc\.$/;
const lines = [prompt(1, "p1", "Is it green?"), say(2, "m1", "All 214 tests pass."), stopHooks(3)].map(inApp);

// The slash-rc command, as somebody types it in a terminal: what it says, and how it ends.
const cli = (d, ...args) => new Promise((done) => {
  const child = spawn(path.join(d.dir, "slash-rc"), args, { env: { PATH: "/usr/bin:/bin", HOME: process.env.HOME }, stdio: ["ignore", "pipe", "ignore"] });
  let out = "";
  child.stdout.on("data", (c) => { out += c; });
  child.on("close", (code) => done({ out, code }));
});

test("closed in the app: the phones keep it, with what was said and what to do now, and nothing gets to it", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines }), p = await d.phone("A");
  await p.open("atlas");
  const left = s.ask("Bash", { command: "npm audit" }), other = await until(() => p.asks()[0], "a prompt");
  await p.answer(other, { decision: "leave" });
  await left.answer;
  const asked = s.ask("Bash", { command: "npm test" }), ask = await until(() => p.asks()[0], "the prompt");
  await p.send("And the linter?", { id: "waits-for-it-1" });
  s.write(inApp(say(5, "m2", "One more thing.")));
  await s.event("end", { reason: "other" });
  assert.deepEqual(await asked.answer, {});
  const sum = await until(() => p.sessions.get("atlas").over && p.sessions.get("atlas"), "the word");
  assert.match(sum.over, CLOSED);
  assert.deepEqual([sum.online, sum.state, sum.pictures], [false, "idle", false]);
  await until(() => p.view.recs.get("closed"), "the note");
  assert.deepEqual([p.view.recs.get("closed").text, p.view.recs.get(ask.id).how, p.view.recs.get(other.id).how, p.view.recs.get("waits-for-it-1").state], [sum.over, "ended", "ended", "failed"]);
  assert.ok(!p.events.some((e) => e.e === "gone"));
  await assert.rejects(() => p.send("Hello?", { id: "too-late-for-it" }), (e) => CLOSED.test(e.message));
  assert.equal((await p.post("interrupt")).how, "idle");
  // Another phone comes later. For the computer nothing is shared any more, and a hook that is late changes nothing.
  const q = await d.phone("B");
  await q.open("atlas");
  assert.deepEqual([...q.view.recs.values()].filter((x) => x.kind === "assistant").map((x) => x.text), ["All 214 tests pass.", "One more thing."]);
  assert.deepEqual([(await d.call("GET", "/local/status")).sessions, fs.existsSync(path.join(d.dir, "on", "atlas.json"))], [[], false]);
  assert.deepEqual(await s.event("prompt", { prompt: "p9" }), { off: true, exit: true });
  assert.equal(q.sessions.get("atlas").state, "idle");
  // Typed there again: it is shared anew, and what a phone had sent before is still from a phone.
  const again = await d.session("atlas", { lines: [...lines, inApp(fromInbox(4, `[phone ${s.nonce}][m1] And the docs?`))] });
  await until(() => p.events.some((e) => e.e === "gone") && p.sessions.get("atlas") && !p.sessions.get("atlas").over, "the session to be back");
  assert.equal(p.events.find((e) => e.e === "gone").d.why, "it is shared again: open it from the list");
  await q.open("atlas");
  assert.deepEqual([...q.view.recs.values()].filter((x) => x.kind === "user").map((x) => [x.text, x.via]), [["Is it green?", "terminal"], ["And the docs?", "phone"]]);
  // Somebody who has turned it off gets another tag: Claude was told that the one before isn't the user's any more.
  await d.call("POST", "/local/session/off", { sid: "atlas" });
  assert.notEqual((await d.session("atlas", { lines })).nonce, again.nonce);
  // And turned off, from a phone as well, it's gone.
  await s.event("end", { reason: "other" });
  await until(() => p.sessions.get("atlas")?.over, "the word");
  await p.open("atlas");
  await p.post("off");
  await until(() => !p.sessions.has("atlas") && !q.sessions.has("atlas"), "it to be gone");
});

test("it counts as shared for as long as a phone can read it: the command line says until when, and ends it", async (t) => {
  const d = await Daemon.start({ cloud: { relay: "ws://127.0.0.1:9/v1", app: "https://app.example.org/" } });
  t.after(() => d.stop());
  const s = await d.session("atlas-1", { lines }), p = await d.phone("A");
  await d.call("POST", "/local/session/on", { sid: "atlas-1", scope: "cloud" });
  await d.session("atlas-2", { lines });
  await until(() => p.sessions.size === 2, "both");
  await s.event("end", { reason: "other" });
  await until(() => p.sessions.get("atlas-1").over, "the word");
  const status = (await cli(d, "status")).out, [, when] = /readable on your phone until (\d{4}-\d\d-\d\d \d\d:\d\d)/.exec(status) || [];
  assert.match(status, /\nSessions under remote control \(1\):\n  atlas-2 .+\nClosed, and still shared for reading \(1\):\n  atlas-1 +atlas-1  closed in the Claude app, readable on your phone until .+  home\+cloud  \/work\/atlas-1\nStop sharing one now with: .+\/slash-rc off <id>\n$/);
  assert.ok(Math.abs(new Date(when) - Date.now() - 24 * 3600e3) < 2 * 60e3, when);
  assert.match((await cli(d, "cloud")).out, /\nSessions shared through it: 1, 1 of them closed \(.+slash-rc status says until when\)\n$/);
  assert.match((await cli(d, "skill", "atlas-2", "status")).out, /ON for this session.+ sessions shared in all: 2, 1 of them closed and only there to be read \(`.+slash-rc status` in a terminal lists them, and says how to end that\)\./);
  assert.match((await cli(d, "skill", "atlas-1", "status")).out, new RegExp(`OFF for this session\\. But it was closed in the Claude app, and the phones can read it until ${when}: /slash-rc off ends that now\\.`));
  // It takes no other session off the phones: Claude can run this, too.
  const [none, on, both] = [await cli(d, "off", "somewhere"), await cli(d, "off", "atlas-2"), await cli(d, "off")];
  assert.deepEqual([none, on, both].map((x) => [x.out, x.code]), [["No closed session with that id.\n", 1], ["That session goes on. Type /slash-rc off in it, or tap Stop sharing on your phone.\n", 1], [both.out, 0]]);
  assert.match(both.out, /^Usage: slash-rc off <id> /);
  assert.deepEqual([...p.sessions.keys()].sort(), ["atlas-1", "atlas-2"]);
  assert.deepEqual(await cli(d, "off", "atlas-1"), { out: "Your phones don't show atlas-1 any more.\n", code: 0 });
  await until(() => p.events.some((e) => e.e === "gone"), "the phone to hear it");
  assert.deepEqual([p.events.filter((e) => e.e === "gone").map((e) => e.d.why), [...p.sessions.keys()]], [["turned off with slash-rc off"], ["atlas-2"]]);
  assert.doesNotMatch((await cli(d, "status")).out, /Closed|slash-rc off/);
  assert.match((await cli(d, "cloud")).out, /\nSessions shared through it: 0\n$/);
});

// Without a daemon: the ways to see it, and the time.
function shared(t, { via = ["lan"], entry = inApp, ...more } = {}) {
  const sid = `app-${Math.random().toString(36).slice(2, 10)}`, file = path.join(tempDir(), `${sid}.jsonl`), dev = (k) => ({ id: `on-${k}`, name: k, via: k });
  const core = new Core({ config: structuredClone(DEFAULTS), devices: Object.fromEntries(via.map((k) => [k, { all: [dev(k)], public: (d) => d, isOwn: () => false }])) }), told = {};
  fs.writeFileSync(file, lines.map((e) => line(entry({ ...e, entrypoint: "cli" }))).join(""));
  for (const k of via) core.attach({ id: `c-${k}`, dev: dev(k), send: (e, d) => { if (e === "gone") (told[k] ??= []).push(d.why); }, close() {} });
  const on = (k) => core.turnOn({ sid, transcript: file, ...more }, k), s = via.map(on).pop();
  t.after(() => core.turnOff(sid));
  return { core, s, sid, told, on, there: () => core.sessions.has(sid) };
}

test("shared again: whoever sees it there is sent to the list, and for the others it is off", (t) => {
  const again = (way, via = ["lan", "cloud", "away"]) => {
    const c = shared(t, { via: ["lan", "cloud"] });
    for (const k of via.slice(2)) c.core.attach({ id: `c-${k}`, dev: { id: `on-${k}`, name: k, via: k }, send: (e, d) => { if (e === "gone") (c.told[k] ??= []).push(d.why); }, close() {} });
    c.s.driver.event({ event: "end", reason: "other" });
    assert.deepEqual(c.told, {});
    c.on(way);
    return via.map((k) => c.told[k]);
  };
  const back = ["it is shared again: open it from the list"], off = ["it isn't shared this way any more"];
  assert.deepEqual([again("lan"), again("cloud"), again("slack")], [[back, off, back], [off, back, back], [off, off, off]]);
});

test("in a chat it's over, and says what to type there; where nobody but a chat has it, altogether", (t) => {
  const c = shared(t, { via: ["cloud", "slack"] });
  c.s.driver.event({ event: "end", reason: "other" });
  assert.deepEqual(c.told, { slack: ["it was closed in the Claude app. To go on, open it there and type /slash-rc slack"] });
  assert.match(c.s.over.words, /type \/slash-rc cloud\.$/);
  const d = shared(t, { via: ["slack", "telegram"] });
  d.s.driver.event({ event: "end", reason: "other" });
  assert.deepEqual([d.there(), d.told.telegram], [false, ["it was closed in the Claude app. To go on, open it there and type /slash-rc telegram"]]);
  // No phone is paired that could show it.
  const e = shared(t);
  e.core.devices.lan.all = [];
  e.s.driver.event({ event: "end", reason: "other" });
  assert.equal(e.there(), false);
});

test("a session that somebody ended in a terminal, or a conversation that was cleared, is gone at once", (t) => {
  const c = shared(t, { entry: (e) => e }), d = shared(t);
  c.s.driver.event({ event: "end", reason: "prompt_input_exit" });
  d.s.driver.event({ event: "end", reason: "clear" });
  assert.deepEqual([c.there(), c.told.lan, d.there(), d.told.lan], [false, ["the session ended"], false, ["the conversation was cleared"]]);
});

test("the app has crashed, or was ended by force: the same, once that shows. A day later it's gone", async (t) => {
  const child = spawn("sleep", ["60"]);
  const c = shared(t, { pid: child.pid });
  await until(() => c.s.born, "when it started");
  child.kill("SIGKILL");
  await sleep(100);
  c.s.since = c.s.driver.heardAt = Date.now() - 60e3;
  await c.core.sweep();
  assert.ok(c.there() && c.s.over);
  assert.equal(fs.existsSync(onFile(c.sid)), false);
  c.core.saveAll();
  assert.equal(fs.existsSync(onFile(c.sid)), false, "a daemon that is started again knows nothing of it");
  c.s.over.at -= 23 * 3600e3;
  await c.core.sweep();
  assert.ok(c.there());
  c.s.over.at -= 2 * 3600e3;
  await c.core.sweep();
  assert.deepEqual([c.there(), c.told.lan], [false, ["it was closed a day ago"]]);
});
