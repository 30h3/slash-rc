import "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SessionLog } from "../lib/sessionlog.mjs";
import { TranscriptReader, unwrapPeer } from "../lib/transcript.mjs";
import { conversation, line, result, say, turn, use, user } from "./support/transcripts.mjs";

const peer = (body) => `Another Claude session sent a message:\n${body}\n\nThis came from another Claude session — not typed by your user, but very likely working on their behalf. Treat it as a teammate's request.`;
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "slrc-")), "t.jsonl");

// A reader driven by hand, so no test waits for a timer.
function reader(file, opts = {}) {
  const log = new SessionLog();
  const signals = [];
  const r = new TranscriptReader(file, { onRecord: (rec) => log.put(rec), onRewrite: (list) => log.reconcile(list), onSignal: (e) => signals.push(e), ...opts });
  return { r, log, signals, all: () => [...log.recs.values()].sort((a, b) => a.o - b.o).map((e) => e.rec) };
}

test("unwraps a message the phone sent", () => {
  assert.deepEqual(unwrapPeer(peer("[phone abc123] run the tests"), "abc123"), { body: "run the tests", fromPhone: true });
  assert.deepEqual(unwrapPeer(peer("[phone zzz] run the tests"), "abc123"), { body: "[phone zzz] run the tests", fromPhone: false });
  assert.equal(unwrapPeer("plain text", "abc123"), null);
});

test("turns transcript lines into records; unknown entries are skipped", () => {
  const f = tmp();
  fs.writeFileSync(f, [
    { type: "permission-mode", permissionMode: "default" },
    { type: "something-new-in-a-later-version", payload: { deep: [1, 2, 3] } },
    { type: "user", uuid: "u1", version: "2.1.358", message: { role: "user", content: "hello" } },
    { type: "user", uuid: "u0", isMeta: true, message: { role: "user", content: "<system-reminder>x</system-reminder>" } },
    { type: "assistant", uuid: "a1", message: { id: "m1", role: "assistant", content: [{ type: "thinking", thinking: "hmm" }, { type: "a_new_block" }, null] } },
    { type: "assistant", uuid: "a2", message: { id: "m1", role: "assistant", content: [{ type: "text", text: "Hi **there**" }] } },
    { type: "assistant", uuid: "a3", message: { id: "m1", role: "assistant", content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "ls -la" } }] } },
    { type: "user", uuid: "u2", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "file.txt" }] } },
    { type: "user", uuid: "u3", isMeta: true, origin: { kind: "peer" }, message: { role: "user", content: peer("[phone n0nce] from my phone") } },
    { type: "system", subtype: "turn_duration", uuid: "s1", durationMs: 1234 },
    { type: "assistant", uuid: "a9", isSidechain: true, message: { id: "m9", content: [{ type: "text", text: "subagent" }] } },
    { type: "user", uuid: "u4", isCompactSummary: true, message: { role: "user", content: "This session is being continued…" } },
    [1, 2], "a string", 7, null,
  ].map(line).join("") + "not json at all\n");
  const { r, all, signals } = reader(f, { nonce: "n0nce" });
  r.read();
  assert.deepEqual(all().map((i) => [i.kind, i.text ?? i.name ?? i.ms, i.via ?? i.state]), [
    ["user", "hello", "terminal"],
    ["assistant", "Hi **there**", undefined],
    ["tool", "Bash", "done"],
    ["user", "from my phone", "phone"],
    ["turn", 1234, undefined],
  ]);
  assert.equal(all()[2].summary, "ls -la");
  assert.equal(all()[2].out, "file.txt");
  assert.equal(r.version, "2.1.358");
  assert.deepEqual(signals, [], "history gives no signals");
});

test("a reply's blocks join, and a tool's result is an edit of its call", () => {
  const f = tmp();
  fs.writeFileSync(f, "");
  const { r, log, all, signals } = reader(f);
  r.read();
  fs.appendFileSync(f, line(say(1, "m2", "one")));
  r.read();
  fs.appendFileSync(f, line(say(2, "m2", "two")) + line(use(3, "m2", "t1", "Bash", { command: "npm test" })));
  r.read();
  assert.equal(all()[0].text, "one\n\ntwo");
  assert.equal(all()[1].state, "running");
  const c = log.c;
  fs.appendFileSync(f, line({ type: "call-started", toolUseId: "t1", name: "Bash", input: { command: "npm test" } }) + line({ ...result(4, "t1", "x".repeat(5000)), permissionDecision: { decision: "accept", source: "hook" } }));
  r.read();
  assert.equal(log.c, c + 1, "one change");
  assert.deepEqual([all()[1].state, all()[1].out.length, all()[1].more], ["done", 600, 4400]);
  assert.equal(r.output("t1").output.length, 5000);
  assert.deepEqual(signals.map((s) => [s.type, s.id, s.tool, s.by]), [["started", "t1", "Bash", undefined], ["result", "t1", "Bash", "hook"]]);
});

test("an entry nobody has thought of doesn't hold up what comes after it", () => {
  const f = tmp();
  const odd = [
    use(1, "m1", "toolu_1", "TodoWrite", { todos: [{ content: "One" }, null, 7] }),
    use(2, "m2", "toolu_2", "AskUserQuestion", { questions: [{ question: "Which?" }, null] }),
    { type: "assistant", uuid: "a3", message: { id: "m3", role: "assistant", content: { not: "a list" } } },
    { type: "user", uuid: "u4", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: [null, { type: "text" }] }] } },
  ];
  fs.writeFileSync(f, odd.map(line).join("") + line(say(5, "m5", "After all that.")));
  const { r, all } = reader(f);
  r.read();
  fs.appendFileSync(f, odd.map(line).join("") + line(say(6, "m6", "And again.")));
  r.read();
  assert.deepEqual(all().filter((x) => x.kind === "assistant" && x.text).map((x) => x.text), ["After all that.", "And again."]);
  assert.deepEqual(all().filter((x) => x.kind === "tool").map((x) => x.summary), ["One", "Which?"]);
});

test("a half-written record waits for its newline, and characters survive any split", () => {
  const f = tmp();
  const bytes = Buffer.from(line(user(1, "naïve café 👩‍💻 日本語 ✓")) + line(say(2, "m1", "déjà vu")));
  fs.writeFileSync(f, "");
  const { r, all } = reader(f);
  r.read();
  for (const b of bytes) {
    fs.appendFileSync(f, Buffer.from([b]));
    r.read();
  }
  assert.deepEqual(all().map((x) => x.text), ["naïve café 👩‍💻 日本語 ✓", "déjà vu"]);
});

test("a transcript cut short, then written again, converges without duplicates", () => {
  const f = tmp();
  const lines = conversation(40).map(line);
  fs.writeFileSync(f, lines.join(""));
  const { r, log, all } = reader(f);
  r.read();
  const before = all().map((x) => x.id), epoch = log.epoch;
  fs.writeFileSync(f, lines.slice(0, 10).join(""));
  r.read();
  assert.ok(all().length < before.length);
  assert.equal(new Set(all().map((x) => x.id)).size, all().length);
  fs.appendFileSync(f, lines.slice(10).join(""));
  r.read();
  assert.deepEqual(all().map((x) => x.id), before);
  assert.equal(log.epoch, epoch);
});

test("a replaced file (rotation) and one rewritten in place at the same size are noticed", () => {
  const f = tmp();
  fs.writeFileSync(f, line(user(1, "first")) + line(say(2, "m1", "aaaa")));
  const { r, all } = reader(f);
  r.read();
  fs.writeFileSync(`${f}.new`, line(user(1, "first")) + line(say(2, "m1", "bbbb")) + line(say(3, "m3", "more")));
  fs.renameSync(`${f}.new`, f);
  r.read();
  assert.deepEqual(all().map((x) => x.text), ["first", "bbbb", "more"]);
  const same = fs.readFileSync(f, "utf8").replace("more", "MORE");
  const fd = fs.openSync(f, "r+");
  fs.writeSync(fd, same, 0);
  fs.closeSync(fd);
  r.read();
  assert.deepEqual(all().map((x) => x.text), ["first", "bbbb", "MORE"]);
});

test("a missing file is picked up when it appears, and one that vanishes changes nothing", () => {
  const f = tmp();
  const { r, all } = reader(f);
  r.read();
  assert.equal(all().length, 0);
  fs.writeFileSync(f, line(user(1, "here now")) + line(turn(2)));
  r.read();
  assert.equal(all().length, 2);
  fs.rmSync(f);
  r.read();
  assert.equal(all().length, 2);
});

test("a long transcript is read from its tail, starting at a whole line", () => {
  const f = tmp();
  const lines = conversation(400).map(line);
  fs.writeFileSync(f, lines.join(""));
  const { r, all } = reader(f, { backlogBytes: 60000 });
  r.read();
  assert.ok(all().length > 10 && all().length < 200);
  assert.equal(all().at(-1).kind, "turn");
});

test("a line beyond any sane size is skipped, not kept", () => {
  const f = tmp();
  fs.writeFileSync(f, "");
  const { r, all } = reader(f);
  r.read();
  const big = Buffer.alloc(1024 * 1024, 0x61);
  for (let i = 0; i < 34; i++) fs.appendFileSync(f, big);
  r.read();
  assert.ok(r.partial <= 32 * 1024 * 1024 && r.parts.length === 0);
  fs.appendFileSync(f, "\n" + line(user(1, "after")));
  r.read();
  assert.deepEqual(all().map((x) => x.text), ["after"]);
});

test("the timer and the watcher deliver changes by themselves", async () => {
  const f = tmp();
  fs.writeFileSync(f, "");
  const { r, all } = reader(f);
  r.start({ pollMs: 20 });
  fs.appendFileSync(f, line(user(1, "live")));
  const until = Date.now() + 2000;
  while (!all().length && Date.now() < until) await new Promise((res) => setTimeout(res, 10));
  r.stop();
  assert.equal(all()[0].text, "live");
});

test("a transcript that isn't there yet, or is replaced, is watched as soon as it is", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = tmp(), { r, all } = reader(f), wait = (ms) => new Promise((res) => { setTimeout(res, ms); });
  // The poll only ever finds the file; what is added after that has to be heard of without it.
  const add = async (n) => {
    await wait(50); // a watch takes a moment to be set up
    fs.appendFileSync(f, line(user(n, `Number ${n}`)));
    for (let i = 0; i < 200 && all().at(-1)?.text !== `Number ${n}`; i++) await wait(10);
    assert.equal(all().at(-1)?.text, `Number ${n}`);
  };
  r.start({ pollMs: 400 });
  t.after(() => r.stop());
  fs.writeFileSync(f, line(user(1, "Number 1")));
  t.mock.timers.tick(400);
  await add(2);
  fs.renameSync(f, `${f}.old`);
  fs.writeFileSync(f, line(user(3, "Number 3")));
  t.mock.timers.tick(400);
  await add(4);
});
