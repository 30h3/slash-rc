// What arrives late, twice, or in another order than it was sent, and what a phone that is slow or gone gets to know.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Core } from "../lib/core.mjs";
import { DEFAULTS, ensureHome, onFile, P, readSession } from "../lib/paths.mjs";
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
const store = (...ids) => ({ all: ids.map((id) => ({ id, name: id })), public: (d) => d, isOwn: () => false });
const stream = (c, dev, more = {}) => { const conn = { id: `c-${dev.id}`, dev, got: [], send(e, d) { this.got.push([e, d]); }, close() {}, ...more }; c.attach(conn); return conn; };
const gone = (conn) => conn.got.filter(([e]) => e === "gone").map(([, d]) => d);
const speaks = (c, conn) => c.api(conn.dev, "POST", "/api/here", {}, conn); // as an open app does from time to time
// Messages of "a", who is at home, and of others, who come through Cloud. Returns what a phone is told about one, but for how far it got.
const sending = (c, s) => (by, id, text = "Hello") => {
  assert.equal(c.send({ id: by, name: by, via: by === "a" ? "lan" : "cloud" }, s, { epoch: s.log.epoch, id, text }).status, 200);
  return { id, text, ts: s.msgs.get(id).ts };
};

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

test("what waits for a session goes with the way it came in", async (t) => {
  const c = core({ lan: store("a"), cloud: store("b") });
  const s = c.turnOn({ sid: "late-3", title: "atlas" });
  c.turnOn({ sid: "late-3" }, "cloud");
  t.after(() => c.turnOff("late-3"));
  const send = sending(c, s), refused = send("b", "message-refused", "Refuse this"), sent = send("b", "message-sent"), lost = send("b", "message-lost"), also = send("a", "message-refused-a");
  assert.equal(c.hand(s).length, 4);
  c.delivered(s, { ids: [sent.id], failed: [refused.id, also.id] });
  c.unaccounted(s);
  const [waits, too] = ["b", "a"].map((by) => send(by, `message-from-${by}`)), a = stream(c, { id: "a", name: "a", via: "lan" }), b = stream(c, { id: "b", name: "b", via: "cloud" });
  c.turnOff("late-3", { scope: "cloud", why: "turned off" });
  await speaks(c, b);
  assert.deepEqual([...s.msgs.values()].map((m) => [m.id, m.state]), [[sent.id, "sent"], [also.id, "failed"], [too.id, "queued"]], "it goes on, and will still read what it has");
  assert.deepEqual([gone(a), gone(b)], [[], [{ sid: "late-3", why: "turned off", left: [{ ...refused, state: "failed" }, { ...waits, state: "queued" }], maybe: [{ ...lost, state: "unknown" }] }]], "each is told what became of its own");
  c.turnOff("late-3");
  assert.deepEqual(gone(a), [{ sid: "late-3", why: "turned off", left: [{ ...also, state: "failed" }, { ...too, state: "queued" }], maybe: [] }]);
});

test("whoever can't see a session any more still hears what became of their messages, and nothing else of it", async (t) => {
  const c = core({ lan: store("a"), cloud: store("b", "x", "y") }), s = c.turnOn({ sid: "late-5", title: "atlas" });
  c.turnOn({ sid: "late-5" }, "cloud");
  t.after(() => c.turnOff("late-5"));
  const send = sending(c, s), words = ["refuse", "lose", "bounce", "read", "keep"], [refused, lost, bounced, read, kept] = words.map((w) => send("b", `message-${w}`, `Now ${w} this`)), theirs = send("x", "message-of-x");
  assert.equal(c.hand(s).length, 6);
  c.delivered(s, { ids: [bounced, read, kept, theirs].map((m) => m.id) });
  const [a, b, x, y] = ["a", "b", "x", "y"].map((id) => stream(c, { id, name: id, via: id === "a" ? "lan" : "cloud" }));
  c.turnOff("late-5", { scope: "cloud", why: "turned off" });
  const over = { sid: "late-5", why: "turned off", left: [], maybe: [] }, late = (more) => ({ sid: "late-5", late: true, left: [], maybe: [], ...more });
  assert.deepEqual([a, b, x, y].map(gone), [[], [over], [over], [over]], "what the tool has isn't lost");
  // Only now does it turn out what became of these.
  c.delivered(s, { failed: [refused.id] });
  c.unaccounted(s);
  c.bounced(s, bounced.text, bounced.id);
  c.put(s, { kind: "user", id: "r1", text: read.text, via: "phone", msg: read.id });
  await until(() => gone(b).length > 1, "the word");
  assert.deepEqual(gone(b).slice(1), [late({ left: [{ ...refused, state: "failed" }, { ...bounced, state: "failed" }], maybe: [{ ...lost, state: "unknown" }] })], "of all of them at once");
  await speaks(c, b);
  assert.deepEqual([...s.msgs.keys()], [kept.id, theirs.id], "that is all there is to say about them");
  c.turnOff("late-5", { why: "the session ended" });
  assert.deepEqual([gone(b).slice(2), gone(x).slice(1), gone(y).slice(1)], [[late({ maybe: [{ ...kept, state: "sent" }] })], [late({ maybe: [{ ...theirs, state: "sent" }] })], []], "each about its own, and nobody who has none");
  assert.deepEqual(gone(a), [{ ...over, why: "the session ended" }]);
  assert.deepEqual([b, x, y].map((conn) => conn.got.filter(([e]) => e !== "gone").map(([e]) => e)), [["hello"], ["hello"], ["hello"]]);
});

test("a phone that sees the session again, or is away, hears of its messages where it can", async (t) => {
  const c = core({ lan: store("a"), cloud: store("b") }), s = c.turnOn({ sid: "late-6", title: "atlas" }), cloud = (on) => (on ? c.turnOn({ sid: "late-6" }, "cloud") : c.turnOff("late-6", { scope: "cloud" }));
  cloud(true);
  t.after(() => c.turnOff("late-6"));
  const send = sending(c, s), one = send("b", "message-first"), two = send("b", "message-second"), dev = { id: "b", name: "b", via: "cloud" }, before = stream(c, dev);
  c.hand(s);
  cloud(false);
  cloud(true);
  c.delivered(s, { failed: [one.id] });
  await sleep(50);
  assert.deepEqual([gone(before).length, s.log.get(one.id).state], [1, "failed"], "it is there to be seen, as it is");
  // Nobody is there to be told, so the message stays until somebody is.
  c.detach(before);
  cloud(false);
  c.delivered(s, { failed: [two.id] });
  await sleep(50);
  const after = stream(c, dev);
  assert.deepEqual([gone(before).length, after.got.map(([e]) => e), gone(after)], [1, ["hello", "gone"], [{ sid: "late-6", late: true, left: [one, two].map((m) => ({ ...m, state: "failed" })), maybe: [] }]]);
  await speaks(c, after);
  assert.deepEqual([gone(stream(c, dev)), s.msgs.size], [[], 0], "once");
});

test("what somebody wrote isn't gone without a word if their way was turned off while they were away", async (t) => {
  const c = core({ lan: store("a"), cloud: store("b") }), s = c.turnOn({ sid: "late-8", title: "atlas" }), cloud = (on) => (on ? c.turnOn({ sid: "late-8" }, "cloud") : c.turnOff("late-8", { scope: "cloud", why: "turned off" }));
  t.after(() => c.turnOff("late-8"));
  const send = sending(c, s), dev = { id: "b", name: "b", via: "cloud" }, how = (all) => all.map((m) => s.log.get(m.id)?.state), lying = ["failed", "unknown", "failed"];
  const write = (n) => {
    cloud(true);
    const [refused, lost] = ["refused", "lost"].map((w) => send("b", `message-${w}-${n}`));
    c.hand(s);
    c.delivered(s, { failed: [refused.id] });
    c.unaccounted(s);
    return [refused, lost, send("b", `message-waits-${n}`)];
  };
  const word = ([refused, lost, waits], how, state = "failed") => ({ sid: "late-8", ...how, left: [{ ...refused, state: "failed" }, { ...waits, state }], maybe: [{ ...lost, state: "unknown" }] });
  // Its way is on again before they are back: it is there to be seen.
  const one = write(1);
  cloud(false);
  assert.deepEqual([how(one), c.hand(s), readSession("late-8").waiting], [lying, [], undefined], "none of it goes to the tool any more");
  cloud(true);
  const back = stream(c, dev);
  assert.deepEqual([gone(back), how(one)], [[], lying]);
  for (const m of one) c.unsend(s, { epoch: s.log.epoch, id: m.id });
  // Their phone has just fallen asleep, and the computer doesn't know that yet. What it says gets nowhere.
  const two = write(2);
  cloud(false);
  await sleep(50);
  assert.deepEqual([gone(back), how(two)], [[word(two, { why: "turned off" }, "queued")], lying]);
  const awake = stream(c, dev);
  assert.deepEqual(gone(awake), [word(two, { late: true })]);
  // Awake, it says something from time to time. So it has heard this, also if its way is on again by then.
  cloud(true);
  await speaks(c, awake);
  assert.deepEqual([how(two), s.msgs.size, gone(stream(c, dev))], [[undefined, undefined, undefined], 0, []]);
});

test("a phone that comes from home and from away hears on either way what became of all it wrote, and nobody else does", async (t) => {
  const ways = { lan: { id: "a", name: "Ada", via: "lan" }, away: { id: "a2", name: "Ada", via: "away", from: "a" } }, other = { id: "b", name: "Ada", via: "cloud" };
  const c = core({ lan: store("a"), cloud: store("b"), away: { ...store(), all: [ways.away] } });
  for (const [wrote, hears] of [["lan", "away"], ["away", "lan"]]) {
    const sid = `late-9-${wrote}`, s = c.turnOn({ sid, title: "atlas" });
    c.turnOn({ sid }, "cloud");
    const send = (id) => { assert.equal(c.send(ways[wrote], s, { epoch: s.log.epoch, id, text: "Hello" }).status, 200); return { id, text: "Hello", ts: s.msgs.get(id).ts }; };
    const [handed, waits] = [send(`message-handed-${wrote}`), (c.hand(s), send(`message-waits-${wrote}`))], phone = stream(c, ways[hears]), colleague = stream(c, other);
    assert.deepEqual([...s.msgs.values()].map((m) => m.state), ["handed", "queued"]);
    c.turnOff(sid, { why: "the session ended" });
    assert.deepEqual(gone(phone), [{ sid, why: "the session ended", left: [{ ...waits, state: "queued" }], maybe: [{ ...handed, state: "handed" }] }], `written ${wrote}, heard ${hears}`);
    assert.deepEqual(gone(colleague), [{ sid, why: "the session ended", left: [], maybe: [] }]);
    for (const conn of [phone, colleague]) c.detach(conn);
  }
  // One way is turned off for a session, and the phone still sees it on the other: there it is in the conversation, and nobody is told that it's gone.
  const s = c.turnOn({ sid: "late-9", title: "atlas" }), [home, away] = ["lan", "away"].map((k) => stream(c, ways[k]));
  t.after(() => c.turnOff("late-9"));
  for (const k of ["lan", "away"]) c.send(ways[k], s, { epoch: s.log.epoch, id: `message-from-${k}`, text: "Hello" });
  c.turnOff("late-9", { scope: "cloud", why: "turned off" });
  await sleep(50);
  assert.deepEqual([gone(home), gone(away).map((d) => [d.why, d.left.map((m) => m.id), d.maybe])], [[], [["turned off", ["message-from-away"], []]]]);
  assert.deepEqual([...s.msgs.values()].map((m) => [m.id, m.state]), [["message-from-lan", "queued"], ["message-from-away", "failed"]], "what came in at home goes on waiting");
  await speaks(c, away);
  assert.deepEqual([...s.msgs.keys()], ["message-from-lan"]);
});

test("what couldn't be written down when something was turned off is, as soon as it can be", async (t) => {
  const c = core({ lan: store("a"), cloud: store("b") }), s = c.turnOn({ sid: "late-7", title: "atlas" }), file = onFile("late-7");
  c.turnOn({ sid: "late-7" }, "cloud");
  const waits = sending(c, s)("b", "message-waits");
  t.after(() => { fs.chmodSync(P.on, 0o700); c.turnOff("late-7"); });
  const written = () => { const { scopes, waiting = [] } = readSession("late-7") || { scopes: {} }; return [scopes.lan, scopes.cloud, waiting.map((m) => m.id)]; };
  const off = async (how) => {
    fs.chmodSync(file, 0o400);
    fs.chmodSync(P.on, 0o500);
    const said = c.turnOff("late-7", how), before = written();
    fs.chmodSync(P.on, 0o700);
    await c.sweep();
    return [said, before, written()];
  };
  assert.deepEqual(await off({ scope: "cloud" }), ["unwritten", [true, true, [waits.id]], [true, false, []]]);
  assert.deepEqual(await off(), ["unwritten", [true, false, []], [undefined, undefined, []]]);
  assert.equal(fs.existsSync(file), false);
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
