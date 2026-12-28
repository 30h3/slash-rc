// What arrives late, twice, or in another order than it was sent, and what a phone that is slow or gone gets to know.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Core } from "../lib/core.mjs";
import { DEFAULTS, ensureHome } from "../lib/paths.mjs";
import { Daemon, sleep, until } from "./support/daemon.mjs";
import { result, say, use, user } from "./support/transcripts.mjs";

ensureHome();

// Keeps back the phone's next request to a path, as a stalled network would, and sends it when told to.
function hold(p, path) {
  const { fetch } = p.link;
  let send, sent;
  const held = new Promise((r) => { sent = r; });
  p.link.fetch = function (to, ...rest) {
    if (!to.endsWith(path)) return fetch.call(this, to, ...rest);
    p.link.fetch = fetch;
    return new Promise((resolve, reject) => { send = () => fetch.call(this, to, ...rest).then(resolve, reject); sent(); });
  };
  return { held, release: () => send() };
}

// The phone gives up its connection and gets another.
async function reconnect(p) {
  const n = p.events.filter((x) => x.e === "hello").length;
  p.link.retry();
  await until(() => p.events.filter((x) => x.e === "hello").length > n && p.link.live, "the phone to be back");
}

test("a choice, or a Stop, sent on a connection the phone has given up isn't used any more", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines: [user(1, "Go")] }), p = await d.phone(), other = await d.phone("B");
  await p.open("atlas");
  const h = s.ask("Bash", { command: "rm -rf ./data" });
  const ask = await until(() => p.asks()[0], "the prompt");
  const choice = hold(p, `/api/pending/${ask.id}`), late = p.answer(ask, { decision: "allow" });
  await choice.held;
  await reconnect(p);
  choice.release();
  await assert.rejects(late, (e) => e.code === "late" && !e.unsure);
  assert.equal(p.view.recs.get(ask.id).state, "open");

  await s.event("prompt", { at: Date.now() });
  const stop = hold(p, "/interrupt"), stopping = p.post("interrupt");
  await stop.held;
  await reconnect(p);
  stop.release();
  await assert.rejects(stopping, (e) => e.code === "late");
  assert.equal((await d.call("GET", "/local/interrupt?sid=atlas")).interrupt, false);
  assert.equal(p.view.recs.get(ask.id).state, "open");
  // Nobody else's connection is closed by naming it.
  const theirs = other.link.stream;
  p.link.stream = theirs;
  p.link.disconnected();
  await reconnect(p);
  await other.link.request("POST", "/api/here", {});
  assert.equal(other.link.stream, theirs);
  assert.equal((await p.answer(ask, { decision: "deny" })).how, "denied");
  assert.equal((await h.answer).decision.behavior, "deny");
});

test("a message is taken back only on the connection where somebody asked for that", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  await d.session("atlas", { lines: [user(1, "Go")] });
  const p = await d.phone(), id = "message-0001";
  await p.open("atlas");
  await p.send("Never mind", { id });
  await until(() => p.view.recs.get(id), "the message to wait");
  // The phone hears nothing, and says so. If this one still took it back, "Send again" would find nothing to send.
  const back = hold(p, "/unsend"), late = p.post("unsend", { id });
  await back.held;
  await reconnect(p);
  back.release();
  await assert.rejects(late, (e) => e.code === "late" && !e.unsure);
  assert.equal(p.view.recs.get(id).state, "queued");
  await p.post("unsend", { id });
  await until(() => !p.view.recs.has(id), "it to be taken back");
});

test("requests that say what is on screen can overtake each other: the latest counts", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  await d.session("atlas", { lines: [user(1, "One")] });
  const b = await d.session("borealis", { lines: [user(2, "Two")] }), p = await d.phone();
  await p.open("atlas");
  const slow = hold(p, "/api/watch"), first = p.link.watch();
  await slow.held;
  await p.open("borealis");
  slow.release();
  await first;
  b.write(say(3, "m3", "Here."));
  await until(() => p.view.recs.get("m3:t"), "what is new in the session on screen");
});

test("Stop counts however long the tool takes, and what is written after it waits for the turn to end", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines: [user(1, "Go")] }), p = await d.phone();
  await p.open("atlas");
  const c = s.courier();
  await s.event("prompt", { at: Date.now() });
  await until(() => p.sessions.get("atlas").online && p.sessions.get("atlas").state === "working", "the turn");
  assert.equal((await p.post("interrupt")).how, "next");
  await p.send("Do this instead", { id: "message-0001" });
  await sleep(150);
  assert.deepEqual([c.got, p.view.recs.get("message-0001").state], [[], "queued"]);
  assert.equal((await d.call("GET", "/local/interrupt?sid=atlas")).interrupt, true);
  await s.event("interrupted");
  await until(() => c.got.length === 1, "the message");
  await until(() => p.sessions.get("atlas").state === "working", "the turn it starts");
  assert.equal((await d.call("GET", "/local/interrupt?sid=atlas")).interrupt, false, "which nobody has stopped");
  c.running = false;
});

test("the same command twice: what is still heard of the first doesn't answer for the second", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines: [user(1, "Go")] }), p = await d.phone(), input = { command: "npm test" };
  await p.open("atlas");
  const h = s.ask("Bash", input);
  await p.answer(await until(() => p.asks()[0], "the prompt"), { decision: "allow" });
  await h.answer;
  s.write(use(2, "m2", "toolu_1", "Bash", input));
  await s.event("tooldone", { id: "toolu_1", tool: "Bash", input, ok: true });
  await until(() => p.asks("done")[0]?.sure, "the confirmation");
  s.ask("Bash", input);
  const second = await until(() => p.asks()[0], "the second prompt");
  s.write(result(3, "toolu_1", "ok"));
  await until(() => p.view.recs.get("toolu_1")?.state === "done", "the first one's output");
  await sleep(100);
  assert.equal(p.view.recs.get(second.id).state, "open");
  await s.event("tooldone", { id: "toolu_2", tool: "Bash", input, ok: true });
  await until(() => p.view.recs.get(second.id).how === "allowed-computer", "the second one's own");
});

test("a prompt that only the computer can answer any more is still a prompt", async (t) => {
  const d = await Daemon.start({ permissionTimeoutSec: 1 });
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines: [user(1, "Go")] }), p = await d.phone(), state = () => p.sessions.get("atlas").state;
  await p.open("atlas");
  await s.event("prompt", { at: Date.now() });
  // Left to it, and allowed there.
  s.ask("Bash", { command: "npm test" });
  const left = await until(() => p.asks()[0], "the prompt");
  await p.answer(left, { decision: "leave" });
  await until(() => state() === "computer", "the session to say where it is asked");
  s.write(use(2, "m2", "toolu_1", "Bash", { command: "npm test" }), result(3, "toolu_1", "ok"));
  await until(() => state() === "working", "it to go on");
  assert.equal(p.view.recs.get(left.id).how, "allowed-computer");
  // Too late for the phone, and then the turn was stopped there.
  s.ask("Bash", { command: "npm run lint" });
  const old = await until(() => p.asks()[0], "the prompt");
  await until(() => state() === "computer", "it to expire", 3000);
  await s.event("interrupted");
  await until(() => state() === "idle", "the end");
  assert.deepEqual([p.view.recs.get(old.id).how, p.notices()], ["computer", ["permission", "permission"]]);
});

// ---- without a network: a core, and the phones around it

const core = (devices, more) => new Core({ config: structuredClone(DEFAULTS), devices, ...more });
const store = (...ids) => ({ all: ids.map((id) => ({ id, name: id })), public: (d) => d });
const stream = (c, dev, more = {}) => { const conn = { id: `c-${dev.id}`, dev, got: [], send(e, d) { this.got.push([e, d]); }, close() {}, ...more }; c.attach(conn); return conn; };

test("a phone that asks while its connection is full gets the answer when there is room", (t) => {
  const c = core({ lan: store("a") }), s = c.turnOn({ sid: "late-1", title: "atlas" });
  t.after(() => c.turnOff("late-1"));
  let full = false;
  const a = stream(c, { id: "a", name: "a", via: "lan" }, { busy: () => full });
  c.watch(a, { sid: "late-1", n: 1 });
  const { epoch, c: at } = a.got.at(-1)[1];
  full = true;
  c.watch(a, { sid: "late-1", epoch, c: at, n: 2 });
  c.sync(a);
  const n = a.got.length;
  full = false;
  c.sync(a);
  assert.deepEqual([a.got.length, a.got.at(-1)[0], a.got.at(-1)[1].from, s.log.c], [n + 1, "sync", at, at]);
  c.sync(a);
  assert.equal(a.got.length, n + 1, "once");
});

test("a phone that lost its network a moment before a prompt hears of it all the same", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.UTC(2026, 0, 5) });
  const told = [], push = { notify: ({ phones, here, what }) => told.push([phones.map((x) => x.id), here.length > 0, what]), forget() {} };
  const c = core({ lan: store("a", "b", "c") }, { push }), s = c.turnOn({ sid: "late-2", title: "atlas" });
  t.after(() => c.turnOff("late-2"));
  const here = Object.fromEntries(["a", "b"].map((id) => [id, stream(c, { id, name: id, via: "lan" })]));
  t.mock.timers.tick(5e3);
  const a = c.ask(s, { ask: "permission", tool: "Bash", input: { command: "npm test" } }, 3600);
  t.mock.timers.tick(10e3);
  assert.deepEqual(told, [[["c"], true, "permission"]], "two of them seem to be looking");
  here.b.seen = Date.now() + 40e3; // the other one goes on saying so
  t.mock.timers.tick(50e3);
  assert.deepEqual(told.slice(1), [[["a"], true, "permission"]]);
  t.mock.timers.tick(200e3);
  assert.equal(told.length, 2, "and nobody hears of it twice");
  c.settle(s, a, "computer");
});

test("what waits for a session goes with the way it came in", (t) => {
  const c = core({ lan: store("a"), cloud: store("b") });
  const s = c.turnOn({ sid: "late-3", title: "atlas" });
  c.turnOn({ sid: "late-3" }, "cloud");
  t.after(() => c.turnOff("late-3"));
  const send = (by, id, text = "Hello") => { assert.equal(c.send({ id: by, name: by, via: by === "a" ? "lan" : "cloud" }, s, { epoch: s.log.epoch, id, text }).status, 200); return { id, text }; };
  const refused = send("b", "message-refused", "Refuse this"), sent = send("b", "message-sent"), lost = send("b", "message-lost"), also = send("a", "message-refused-a");
  assert.equal(c.hand(s).length, 4);
  c.delivered(s, { ids: [sent.id], failed: [refused.id, also.id] });
  c.unaccounted(s);
  for (const by of ["a", "b"]) send(by, `message-from-${by}`);
  const a = stream(c, { id: "a", name: "a", via: "lan" }), b = stream(c, { id: "b", name: "b", via: "cloud" }), gone = (conn) => conn.got.filter(([e]) => e === "gone").map(([, d]) => d.left);
  c.turnOff("late-3", { scope: "cloud" });
  assert.deepEqual([...s.msgs.values()].map((m) => [m.id, m.state]), [[sent.id, "sent"], [lost.id, "unknown"], [also.id, "failed"], ["message-from-a", "queued"]], "it goes on, and will still read what it has");
  assert.deepEqual([gone(a), gone(b)], [[], [[{ ...refused, state: "failed" }, { id: "message-from-b", text: "Hello", state: "queued" }]]], "each is told what became of its own");
  c.turnOff("late-3");
  assert.deepEqual(gone(a), [[{ ...also, state: "failed" }, { id: "message-from-a", text: "Hello", state: "queued" }]]);
  assert.equal(gone(b).length, 1);
});

test("one answer to a question that takes one", (t) => {
  const c = core({ lan: store("a") }), s = c.turnOn({ sid: "late-4", title: "atlas" }), dev = { id: "a", name: "a", via: "lan" };
  t.after(() => c.turnOff("late-4"));
  const questions = [{ question: "Which one?", options: [{ label: "PostgreSQL" }, { label: "SQLite" }] }];
  const a = c.ask(s, { ask: "question", tool: "AskUserQuestion", input: { questions } }, 60);
  const answer = (choice) => c.decide(dev, a.id, { sid: "late-4", epoch: s.log.epoch, choices: [choice] });
  assert.equal(answer({ picked: [0], other: "MySQL" }).body.code, "answers");
  assert.equal(answer({ picked: [0], other: " " }).status, 200);
  const many = c.ask(s, { ask: "question", tool: "AskUserQuestion", input: { questions: [{ ...questions[0], multiSelect: true }] } }, 60);
  assert.equal(c.decide(dev, many.id, { sid: "late-4", epoch: s.log.epoch, choices: [{ picked: [0], other: "MySQL" }] }).status, 200);
});
