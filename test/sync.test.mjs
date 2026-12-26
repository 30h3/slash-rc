import "./support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { SessionLog } from "../lib/sessionlog.mjs";
import { SessionView } from "../web/sync.js";

const say = (id, text) => ({ kind: "assistant", id, text });
const catchUp = (view, log) => { const got = log.since(view.epoch, view.c); let put = 0, del = 0, reset = false; for (const m of got) { const r = view.apply(m); assert.ok(!r.gap); put += r.put.length; del += r.del.length; reset ||= r.reset; } return { put, del, reset, messages: got.length }; };
const same = (view, log) => assert.deepEqual([...view.recs.values()].sort((a, b) => a.o - b.o).map(({ o, c, ...r }) => r), [...log.recs.values()].filter((e) => view.recs.has(e.rec.id) || e.o >= view.first).sort((a, b) => a.o - b.o).map((e) => e.rec));

test("first open gets a bounded snapshot, exact as of one cursor", () => {
  const log = new SessionLog({ snapshotItems: 60 });
  for (let i = 0; i < 300; i++) log.put(say(`a${i}`, `text ${i}`));
  const v = new SessionView("s");
  assert.deepEqual(catchUp(v, log), { put: 60, del: 0, reset: true, messages: 1 });
  assert.equal(v.c, 300);
  assert.equal(v.older, "more");
  log.put(say("a299", "edited after the mark"));
  assert.deepEqual(catchUp(v, log), { put: 1, del: 0, reset: false, messages: 1 });
  assert.equal(v.recs.get("a299").text, "edited after the mark");
});

test("an unchanged reconnect carries no history", () => {
  const log = new SessionLog();
  for (let i = 0; i < 300; i++) log.put(say(`a${i}`, `text ${i}`));
  const v = new SessionView("s");
  catchUp(v, log);
  const [m, ...rest] = log.since(v.epoch, v.c);
  assert.equal(rest.length, 0);
  assert.deepEqual([m.put, m.del, m.reset], [[], [], undefined]);
});

test("one edit is one change, however often it was edited, and an equal put is none", () => {
  const log = new SessionLog();
  log.put(say("a", "one"));
  log.put(say("b", "two"));
  const v = new SessionView("s");
  catchUp(v, log);
  for (let i = 0; i < 20; i++) log.put(say("a", `one ${i}`));
  assert.equal(log.put(say("a", "one 19")), false);
  assert.deepEqual(catchUp(v, log), { put: 1, del: 0, reset: false, messages: 1 });
  assert.equal(v.recs.get("a").text, "one 19");
  assert.ok(v.recs.get("a").o < v.recs.get("b").o, "an edit keeps its place");
});

test("a missed range converges, in any split, without duplicates", () => {
  const log = new SessionLog({ deltaBytes: 400 });
  const v = new SessionView("s");
  catchUp(v, log);
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 60; round++) {
    for (let i = rnd(12); i >= 0; i--) {
      const id = `r${rnd(40)}`;
      if (rnd(5) === 0) log.del(id);
      else log.put(say(id, `v${round}-${i} ${"x".repeat(rnd(120))}`));
    }
    catchUp(v, log);
    same(v, log);
    assert.equal(v.recs.size, log.recs.size);
  }
});

test("duplicates are ignored and a gap asks again instead of guessing", () => {
  const log = new SessionLog();
  const v = new SessionView("s");
  catchUp(v, log);
  log.put(say("a", "1"));
  const [first] = log.since(v.epoch, 0);
  log.put(say("b", "2"));
  const [second] = log.since(v.epoch, 1);
  assert.ok(v.apply(second).gap, "the first change is missing");
  assert.equal(v.recs.size, 0);
  v.apply(first);
  assert.deepEqual(v.apply(first), { reset: false, put: [], del: [], gap: false });
  assert.equal(v.apply(second).put.length, 1);
  assert.equal(v.recs.size, 2);
  const [overlap] = log.since(v.epoch, 0);
  v.apply(overlap);
  assert.equal(v.recs.size, 2);
});

test("an expired cursor, another epoch and a cursor from the future all get a snapshot", () => {
  const log = new SessionLog({ maxItems: 50, snapshotItems: 20 });
  const v = new SessionView("s");
  log.put(say("early", "x"));
  catchUp(v, log);
  for (let i = 0; i < 100; i++) log.put(say(`a${i}`, `t${i}`));
  assert.ok(log.floor > v.c);
  const r = catchUp(v, log);
  assert.ok(r.reset && r.del === 1, "what left the window leaves the screen");
  assert.equal(v.recs.size, 20);
  assert.ok(log.since("another", v.c)[0].reset);
  assert.ok(log.since(v.epoch, log.c + 5)[0].reset);
  assert.ok(log.since(v.epoch, "12")[0].reset);
});

test("the window is bounded by count and by size; pinned records stay", () => {
  const log = new SessionLog({ maxItems: 10, maxBytes: 5000 });
  log.put({ kind: "ask", id: "p1", state: "open" }, { pinned: true });
  for (let i = 0; i < 50; i++) log.put(say(`a${i}`, "x"));
  assert.equal(log.items, 10);
  assert.ok(log.get("p1"));
  for (let i = 0; i < 5; i++) log.put(say(`big${i}`, "y".repeat(3000)));
  assert.ok(log.bytes <= 5000 + 3100 && log.items <= 2);
  assert.ok(log.snapshot().put.some((r) => r.id === "p1"));
  assert.equal(log.snapshot().older, "computer");
});

test("tombstones are bounded: a phone that missed too many gets a snapshot", () => {
  const log = new SessionLog({ maxGone: 5 });
  const v = new SessionView("s");
  for (let i = 0; i < 20; i++) log.put(say(`a${i}`, "x"));
  catchUp(v, log);
  for (let i = 0; i < 10; i++) log.del(`a${i}`);
  assert.ok(catchUp(v, log).reset);
  assert.equal(v.recs.size, 10);
});

test("a transcript read afresh changes only what differs and keeps the order", () => {
  const log = new SessionLog();
  const v = new SessionView("s");
  for (const id of ["a", "b", "c", "d"]) log.put(say(id, id));
  catchUp(v, log);
  log.reconcile([say("a", "a"), say("c", "changed"), say("d", "d"), say("e", "new")]);
  assert.deepEqual(catchUp(v, log), { put: 2, del: 1, reset: false, messages: 1 });
  assert.deepEqual([...v.recs.values()].sort((x, y) => x.o - y.o).map((r) => r.id), ["a", "c", "d", "e"]);
  log.reconcile([say("d", "d"), say("a", "a")]);
  catchUp(v, log);
  assert.deepEqual([...v.recs.values()].sort((x, y) => x.o - y.o).map((r) => r.id), ["d", "a"]);
});

test("earlier conversation comes a page at a time and doesn't move the cursor", () => {
  const log = new SessionLog({ snapshotItems: 30 });
  for (let i = 0; i < 100; i++) log.put(say(`a${i}`, `t${i}`));
  const v = new SessionView("s");
  catchUp(v, log);
  const at = v.c;
  assert.equal(v.prepend(log.before(v.first)).length, 30);
  assert.equal(v.prepend(log.before(v.first)).length, 30);
  assert.equal(v.prepend(log.before(v.first)).length, 10);
  assert.equal(v.older, false);
  assert.equal(v.recs.size, 100);
  assert.equal(v.c, at);
});
