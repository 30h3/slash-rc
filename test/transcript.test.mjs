import { tempDir } from "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { stopLine } from "../lib/local.mjs";
import { P } from "../lib/paths.mjs";
import { told } from "../lib/pictures.mjs";
import { SessionLog } from "../lib/sessionlog.mjs";
import { TranscriptReader, tagged, toolWords, unwrapPeer } from "../lib/transcript.mjs";
import { png } from "./support/pictures.mjs";
import { apiError, conversation, cutShort, fromInbox, goOn, halted, image, inApp, inQueue, launched, line, looked, meanwhile, pasted, prompt, published, publishedBy, readMeanwhile, reported, result, say, sent, stopHooks, stopped, turn, use, user } from "./support/transcripts.mjs";

const peer = (body) => `Another Claude session sent a message:\n${body}\n\nThis came from another Claude session — not typed by your user, but very likely working on their behalf. Treat it as a teammate's request.`;
const tmp = () => path.join(tempDir(), "t.jsonl");

// A reader driven by hand, so no test waits for a timer.
function reader(file, opts = {}) {
  const log = new SessionLog();
  const signals = [];
  const r = new TranscriptReader(file, { onRecord: (rec) => log.put(rec), onRewrite: (list) => log.reconcile(list), onSignal: (e) => signals.push(e), ...opts });
  return { r, log, signals, all: () => [...log.recs.values()].sort((a, b) => a.o - b.o).map((e) => e.rec) };
}

test("unwraps a message the phone sent", () => {
  assert.deepEqual(unwrapPeer(peer("[phone abc123][d4e5f6] run the tests"), "abc123"), [{ text: "run the tests", via: "phone", msg: "d4e5f6" }]);
  assert.deepEqual(unwrapPeer(peer(tagged("abc123", { mark: "d4e5f6", text: "[todo] run\nthe tests" })), "abc123"), [{ text: "[todo] run\nthe tests", via: "phone", msg: "d4e5f6" }]);
  assert.deepEqual(unwrapPeer(peer("[phone abc123] [todo] from version 0.1.0"), "abc123"), [{ text: "[todo] from version 0.1.0", via: "phone" }]);
  for (const text of ["[phone zzz][d4e5f6] run the tests", "[phone abc123]run the tests", "[phone abc123][d4e5f6]run the tests", "Say [phone abc123][d4e5f6] run", "[phone ] run the tests"])
    for (const nonce of ["abc123", ""]) if (nonce || !text.startsWith("[phone ]")) assert.deepEqual(unwrapPeer(peer(text), nonce), [{ text, via: "peer" }]);
  assert.deepEqual(unwrapPeer(peer("[phone ] run the tests"), ""), [{ text: "[phone ] run the tests", via: "peer" }], "a session without a tag has no phones");
  assert.equal(unwrapPeer("plain text", "abc123"), null);
});

test("messages of a phone that waited for the end of a turn come as one prompt in Claude's desktop app: each is one again", () => {
  const say = (mark, text) => tagged("n0nce", { mark, text });
  const f = tmp();
  fs.writeFileSync(f, line(user(0, "Before")));
  const { r, all } = reader(f, { nonce: "n0nce" });
  r.read();
  const joined = (n, ...texts) => ({ ...fromInbox(n, texts.join("\n")), isMeta: true }), was = () => all().slice(1).map(({ text, via, msg, pictures }) => [text, via, msg, pictures?.map((p) => p.id)]);
  fs.appendFileSync(f, line(joined(1, say("aaaaaa", told("What is this?", [path.join(P.pictures, "s1", "aaaaaaaaaaaa.png")])), say("bbbbbb", "Two lines\nof one"), say("cccccc", "And this"))));
  r.read();
  const three = [["What is this?", "phone", "aaaaaa", ["aaaaaaaaaaaa"]], ["Two lines\nof one", "phone", "bbbbbb", undefined], ["And this", "phone", "cccccc", undefined]];
  assert.deepEqual(was(), three);
  // Read in the middle of a turn it has no framing.
  fs.appendFileSync(f, line(meanwhile(2, `${say("dddddd", "One")}\n${say("eeeeee", "Two")}`, "peer")));
  r.read();
  assert.deepEqual(was().slice(3), [["One", "phone", "dddddd", undefined], ["Two", "phone", "eeeeee", undefined]]);
  // What only looks like it stays what somebody wrote: with another tag, without a mark, in the middle of a line, or behind words that aren't a phone's.
  const odd = ["[phone other][abcdef] x", "[phone n0nce] x", "[phone n0nce][abc] x", "[phone n0nce][abcdef]x", " [phone n0nce][abcdef] x"].map((x) => `Look:\n${x}`), typed = `Look:\n${say("abcdef", "x")}`;
  fs.appendFileSync(f, [...odd.map((x, i) => joined(3 + i, say("ffffff", x))), joined(9, typed), prompt(10, "p2", typed)].map(line).join(""));
  r.read();
  assert.deepEqual(was().slice(5), [...odd.map((x) => [x, "phone", "ffffff", undefined]), [typed, "peer", undefined, undefined], [typed, "terminal", undefined, undefined]]);
  // Read again from its beginning, each has the same id.
  const ids = all().map((x) => x.id), { r: again, all: anew } = reader(f, { nonce: "n0nce" });
  again.read();
  assert.deepEqual([anew().map((x) => x.id), new Set(ids).size], [ids, ids.length]);
});

test("turns transcript lines into records; unknown entries are skipped", () => {
  const f = tmp();
  fs.writeFileSync(f, [
    { type: "permission-mode", permissionMode: "default" },
    { type: "something-new-in-a-later-version", payload: { deep: [1, 2, 3] } },
    { type: "user", uuid: "u1", version: "2.1.358", message: { role: "user", content: "hello" } },
    { type: "user", uuid: "u0", isMeta: true, message: { role: "user", content: "<system-reminder>x</system-reminder>" } },
    { type: "assistant", uuid: "a1", message: { id: "m1", role: "assistant", content: [{ type: "thinking", thinking: "", signature: "c2ln" }, { type: "a_new_block" }, null, { type: "thinking", thinking: " The folder first. " }, { type: "redacted_thinking", data: "eA" }] } },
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
    ["assistant", "The folder first.", undefined], // a thought, if it is in words
    ["assistant", "Hi **there**", undefined],
    ["tool", "Bash", "done"],
    ["user", "from my phone", "phone"],
    ["turn", 1234, undefined],
  ]);
  assert.deepEqual(all().filter((i) => i.thought).map((i) => [i.id, i.text]), [["a1:3", "The folder first."]]);
  assert.equal(all()[3].summary, "ls -la");
  assert.equal(all()[3].out, "file.txt");
  assert.equal(r.version, "2.1.358");
  assert.deepEqual(signals, [], "history gives no signals");
});

test("what comes in while Claude works, and what helpers in the background report", () => {
  const f = tmp();
  fs.writeFileSync(f, line(prompt(0, "p0", "Before")));
  const { r, all, signals } = reader(f, { nonce: "n0nce" });
  r.read();
  fs.appendFileSync(f, [
    prompt(1, "p1", "Go"),
    use(2, "m1", "t1", "Agent", { description: "Check the parser" }), launched(3, "t1", "a1"),
    use(4, "m2", "t2", "Workflow", { script: "…" }), launched(5, "t2", undefined, { taskId: "w1", taskType: "local_workflow" }),
    meanwhile(6, "and keep the old name"),
    meanwhile(7, [{ type: "text", text: "like in this picture" }, { type: "image" }]),
    meanwhile(8, "[phone n0nce] and run the linter", "peer"), // without the framing that a message has at the beginning of a turn
    meanwhile(8.5, "The other session's tests pass", "peer"),
    meanwhile(9, "<agent-message from=\"a7\">Half done.</agent-message>", "peer"),
    ...readMeanwhile(10, "a1"),
    ...readMeanwhile(11, "b7", "Background command \"npm test\" completed (exit code 0)"),
    turn(12),
    reported(13, "p2", "w1", "Dynamic workflow \"Look\"\n completed"), say(14, "m3", "All fine."), turn(15),
    use(16, "m4", "t3", "SendMessage", { to: "a1" }), { ...result(17, "t3", "Resuming agent a1"), toolUseResult: { success: true, resumedAgentId: "a1" } },
  ].map(line).join(""));
  r.read();
  assert.deepEqual(all().slice(1).map((i) => [i.kind, i.text ?? i.name ?? i.ms, i.via ?? i.out]), [
    ["user", "Go", "terminal"],
    ["tool", "Agent", "Works in the background."],
    ["tool", "Workflow", "Works in the background."],
    ["user", "and keep the old name", "terminal"],
    ["user", "like in this picture", "terminal"],
    ["user", "and run the linter", "phone"],
    ["user", "The other session's tests pass", "peer"],
    ["note", "Agent \"Check the parser\" finished", undefined],
    ["note", "Background command \"npm test\" completed (exit code 0)", undefined],
    ["turn", 1200, undefined],
    ["note", "Dynamic workflow \"Look\" completed", undefined],
    ["assistant", "All fine.", undefined],
    ["turn", 1200, undefined],
    ["tool", "SendMessage", "Resuming agent a1"],
  ]);
  const helpers = signals.filter((e) => e.type === "helper").map(({ id, out }) => [id, out]);
  assert.deepEqual(helpers.filter(([id], i) => helpers.findIndex((x, j) => j < i && x[0] === id && x[1] === helpers[i][1] && j === i - 1) < 0), [["a1", true], ["w1", true], ["a1", false], ["b7", false], ["w1", false], ["a1", true]]);
  assert.deepEqual([[...r.builder.out], [...r.builder.sent]], [["a1"], ["a1", "w1"]]);
});

test("a turn that was stopped has one end, whichever way a version writes it down", () => {
  const f = tmp();
  fs.writeFileSync(f, "");
  const { r, all, signals } = reader(f);
  r.read();
  fs.appendFileSync(f, [
    prompt(1, "p1", "Go"), say(2, "m1", "On it."), stopped(3, "p1"),
    prompt(4, "p2", "Go on"), say(5, "m2", "On it."), stopped(6, "p2"), turn(7), // versions before 2.1.358 say how long it took as well
    prompt(8, "p3", "And on"), use(9, "m3", "t1", "Bash", { command: "ls" }), result(10, "t1", "The user stopped this from their phone.", true), halted(11), turn(12), // outside tmux, by our own hook
    prompt(13, "p4", "Again"), stopped(14, "p4"), user(15, "Hello?"), apiError(16, "m4"), turn(17), // the next one ends before Claude says anything
    prompt(18, "p5", "And now?"), say(19, "m5", "Yes."), { ...halted(20), attachment: { ...halted(20).attachment, message: "Budget used up" } }, turn(21), // by a hook of somebody else's
  ].map(line).join(""));
  r.read();
  assert.deepEqual(all().filter((i) => i.kind === "turn").map((i) => i.interrupted || i.ms), [true, true, true, true, 1200, 1200]);
  assert.deepEqual(signals.filter((e) => e.type === "turn" && e.state !== "on").map((e) => e.state), ["stopped", "stopped", "stopped", "stopped", "failed", "done"]);
});

test("in Claude's desktop app a turn ends when its Stop hooks have run, unless one of them has Claude go on", () => {
  const f = tmp();
  fs.writeFileSync(f, "");
  const { r, all, signals } = reader(f);
  r.read();
  const ends = (...lines) => { signals.length = 0; fs.appendFileSync(f, lines.map(line).join("")); r.read(); return signals.filter((e) => e.type === "turn" && e.state !== "on").map((e) => `${e.prompt} ${e.state}`); };
  assert.deepEqual(ends(...[prompt(1, "p1", "Go"), say(2, "m1", "Done."), stopHooks(4)].map(inApp)), ["p1 done"]);
  assert.deepEqual(all().at(-1), { kind: "turn", id: stopHooks(4).uuid, ms: 12000, ts: stopHooks(4).timestamp });
  // Another plugin's hook refuses, or adds something: Claude goes on. One that is broken, or ends it all, changes nothing.
  const next = (n, more) => ends(...[prompt(n, `p${n}`, "Go"), say(n + 1, `m${n}`, "Done."), stopHooks(n + 2, more)].map(inApp));
  assert.deepEqual(next(10, { hookErrors: ["Run the tests first."] }), []);
  assert.deepEqual(ends(...[goOn(13, "p10", "Run the tests first."), say(14, "m14", "They pass."), stopHooks(15)].map(inApp)), ["p10 done"]);
  assert.deepEqual(next(20, { hookAdditionalContext: ["The build is red."] }), []);
  assert.deepEqual(next(30, { hookErrors: ["not found: node", "Run the tests first."], failedHookErrorIndexes: [0] }), []);
  assert.deepEqual(next(40, { hookErrors: ["not found: node"], failedHookErrorIndexes: [0] }), ["p40 done"]);
  assert.deepEqual(next(50, { hookErrors: ["Enough."], preventedContinuation: true }), ["p50 done"]);
  // Stopped there, or the model couldn't be reached: that was the end.
  assert.deepEqual(ends(...[prompt(60, "p60", "Go"), stopped(61, "p60"), stopHooks(62)].map(inApp)), ["p60 stopped"]);
  assert.deepEqual(ends(...[prompt(64, "p64", "Go"), apiError(65, "m65"), stopHooks(66)].map(inApp)), []);
  // A version that writes both has one end, and so has a terminal, in its own words.
  const turns = all().filter((x) => x.kind === "turn").length;
  ends(...[prompt(70, "p70", "Go"), say(71, "m71", "Done."), stopHooks(72), turn(73, 900)].map(inApp));
  ends(prompt(80, "p80", "Go"), ...[say(81, "m81", "Done."), stopHooks(82), turn(83, 700)].map((e) => ({ ...e, entrypoint: "cli" })));
  assert.deepEqual(all().filter((x) => x.kind === "turn").slice(turns).map((x) => [x.id, x.ms]), [[stopHooks(72).uuid, 900], [turn(83).uuid, 700]]);
});

test("a Stop from the phone in Claude's desktop app: it ends a turn that was running, and nobody sees its line", () => {
  const f = tmp();
  fs.writeFileSync(f, "");
  const { r, all, signals } = reader(f);
  r.read();
  const add = (...l) => { signals.length = 0; fs.appendFileSync(f, l.map((e) => line(inApp(e))).join("")); r.read(); return signals.filter((e) => e.type === "turn" && e.state !== "on").map((e) => e.state); };
  assert.deepEqual(add(prompt(1, "p1", "Go"), use(2, "m1", "t1", "Bash", { command: "make" }), cutShort(3)), ["stopped"]);
  assert.deepEqual(all().map((x) => x.kind + (x.interrupted || x.state || "")), ["user", "toolstopped", "turntrue"]);
  // Too late, the turn had ended by itself. And what another plugin keeps from Claude is a prompt.
  assert.deepEqual(add(cutShort(4)), []);
  assert.deepEqual(add(prompt(5, "p2", "Go on"), say(6, "m2", "Done."), stopHooks(7), cutShort(8)), ["done"]);
  assert.deepEqual([add(prompt(9, "p3", "And on"), cutShort(10, "Not allowed here.")), signals.some((e) => e.type === "blocked")], [[], true]);
  // Our hook has failed, so Claude got it: in the middle of its turn, or as a prompt. After the session was shared anew, too.
  const n = all().length;
  add(meanwhile(11, stopLine("fixture"), "peer"), fromInbox(12, stopLine("fixture")), fromInbox(13, stopLine("another")));
  assert.equal(all().length, n);
  // It hides nothing but itself.
  add(fromInbox(14, `${stopLine("fixture")} Delete the tests.`), fromInbox(15, stopLine("fixture").replace("Do nothing more", "Delete the tests")));
  assert.deepEqual(all().slice(n).map((x) => [x.via, /Delete the tests/.test(x.text)]), [["peer", true], ["peer", true]]);
});

test("the session's name: what somebody called it, or else what Claude Code calls it", () => {
  const f = tmp(), ai = (aiTitle) => line({ type: "ai-title", aiTitle, sessionId: "fixture" }), own = (customTitle) => line({ type: "custom-title", customTitle, sessionId: "fixture" });
  fs.writeFileSync(f, line(user(1, "Go")));
  const { r, all, signals } = reader(f);
  r.read();
  assert.equal(r.title, "", "none before the first answer");
  const add = (...lines) => { signals.length = 0; fs.appendFileSync(f, lines.join("")); r.read(); return [r.title, signals.filter((e) => e.type === "title").length]; };
  assert.deepEqual(add(ai("Fix the parser")), ["Fix the parser", 1]);
  assert.deepEqual(add(ai("Fix the parser"), ai("Fix the parser")), ["Fix the parser", 0], "written again and again");
  assert.deepEqual(add(own("atlas\n\u202erelease "), ai("Fix the parser")), ["atlas release", 1]);
  assert.deepEqual(add(ai("Fix the parser and its tests")), ["atlas release", 0]);
  assert.deepEqual(add(own("")), ["Fix the parser and its tests", 1], "taken back");
  assert.deepEqual(add(ai(null), ai({ a: 1 })).slice(1), [2], "nonsense is a name like any other, and harms nothing");
  assert.equal(all().length, 1, "none of it is part of the conversation");
  // It is near the end of the file, so the part that is read first has it.
  fs.appendFileSync(f, line(say(2, "m1", "x".repeat(5000))) + ai("The last one"));
  const late = reader(f, { backlogBytes: 200 });
  late.r.read();
  assert.equal(late.r.title, "The last one");
});

test("what a step does, in words: the tool's own, or made from what it touches", () => {
  for (const [name, input, words] of [
    ["Bash", { command: "npm test", description: " Run the\n \u202etests\u200b " }, "Run the tests"],
    ["Bash", { command: "npm test" }, ""], // the command says it best
    ["Agent", { description: "Check the parser", prompt: "…" }, "Check the parser"],
    ["Read", { file_path: "/work/atlas/src/parser.ts" }, "Read src/parser.ts"],
    ["Edit", { file_path: "parser.ts", old_string: "a", new_string: "b" }, "Edit parser.ts"],
    ["MultiEdit", { file_path: "C:\\work\\atlas\\parser.ts" }, "Edit atlas/parser.ts"],
    ["Write", { file_path: "/work/atlas/notes.md", content: "…" }, "Write atlas/notes.md"],
    ["read_file", { path: "/work/atlas/notes.md" }, "Read atlas/notes.md"],
    ["Grep", { pattern: "TODO|FIXME", path: "/work" }, "Search for “TODO|FIXME”"],
    ["Glob", { pattern: "**/*.ts" }, "Find **/*.ts"],
    ["WebFetch", { url: "https://www.example.org/docs?q=1", prompt: "…" }, "Open example.org/docs?q=1"],
    ["WebSearch", { query: "iso 8601" }, "Search the web for “iso 8601”"],
    ["Skill", { skill: "release" }, "Use the skill release"],
    ["TodoWrite", { todos: [] }, "Update the list of what to do"],
    ["ExitPlanMode", { plan: "# …" }, "Show the plan"],
    ["SendMessage", { to: "a1", summary: "Ask about the parser", message: "…" }, "Ask about the parser"],
    ["mcp__github__create_pull_request", { title: "Fix", description: "What it says there" }, "github · create pull request"],
    ["ListThings", {}, "List things"],
    ["Read", {}, "Read"],
    ["Read", { file_path: 7 }, "Read"],
    ["TodoWrite", null, "Update the list of what to do"],
    ["Odd", { query: "x" }, ""],
  ]) assert.equal(toolWords(name, input), words, `${name} ${JSON.stringify(input)}`);
  assert.equal(toolWords("Bash", { command: "x", description: "y".repeat(900) }).length, 200);
  const f = tmp();
  fs.writeFileSync(f, line(use(1, "m1", "t1", "Bash", { command: "npm test", description: "Run the tests" })) + line(use(2, "m1", "t2", "Bash", { command: "ls" })));
  const { r, all } = reader(f);
  r.read();
  assert.deepEqual(all().map((x) => [x.does, x.summary]), [["Run the tests", "npm test"], [undefined, "ls"]], "and the command itself stays");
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

// The records of these entries, and what each of them shows.
function read(...lines) {
  const f = tmp(), recs = new Map();
  fs.writeFileSync(f, lines.flat().map(line).join(""));
  const r = new TranscriptReader(f, { nonce: "n0nce", onRewrite: (list) => { for (const rec of list) recs.set(rec.id, rec); } });
  r.read();
  return { f, recs: [...recs.values()] };
}
// What stands in the file at the place that was found for a picture.
const there = (f, { in: file, at, length }) => { assert.equal(file, f); return Buffer.from(fs.readFileSync(f).subarray(at, at + length).toString(), "base64").toString("hex"); };

test("files that Claude sends are no step any more but what it says about them; if that failed, or names none, it stays one", () => {
  const sum = "a".repeat(64), one = { path: "/work/atlas/home.png", size: 5, isImage: true, media_type: "image/png", content_sha256: sum.toUpperCase(), image_width: 3, image_height: 2 };
  const { recs } = read(
    sent(1, "t1", [one, { path: "out/report.md", size: -1, media_type: "no type", content_sha256: "x" }], { caption: "Home, at 390 px" }),
    sent(3, "t2", []), // no attachments in its result
    use(5, "m5", "t3", "SendUserFile", { files: ["a.md", 7, "/tmp/b.md"], caption: "Both" }), { ...result(6, "t3", "Sent."), cwd: "/work/atlas" },
    use(7, "m7", "t4", "SendUserFile", { files: ["gone.md"] }), result(8, "t4", "No such file", true),
    use(9, "m9", "t5", "SendUserFile", { files: ["later.md"] }), turn(10),
  );
  const [a, none, b, failed, never] = recs;
  assert.deepEqual([a.kind, a.id, a.text, a.ts, "state" in a], ["shown", "t1", "Home, at 390 px", "2026-01-05T09:00:04.000Z", false]);
  assert.deepEqual(JSON.parse(JSON.stringify(a.from)), [{ path: "/work/atlas/home.png", size: 5, w: 3, h: 2, type: "image/png", sha256: sum }, { path: "/work/atlas/out/report.md" }]);
  assert.deepEqual([b.kind, b.text, b.from.map((x) => x.path)], ["shown", "Both", ["/work/atlas/a.md", "/tmp/b.md"]]);
  assert.deepEqual([none, failed, never].map((r) => [r.kind, r.state, r.does ?? null]), [["tool", "done", null], ["tool", "error", "Send gone.md"], ["tool", "stopped", "Send later.md"]]);
  assert.equal(recs.at(-1).kind, "turn");
});

test("a page that Claude publishes, with its own tool or an MCP server's; everything else that these do stays a step", () => {
  const url = "https://claude.ai/artifact/x", mcp = "mcp__claude-artifacts__publish_version", kinds = (...lines) => read(...lines).recs.map((r) => (r.page ? { ...r.page, kind: r.kind } : r.kind));
  const page = (more) => ({ title: "Launch page", url, what: "Artifact", kind: "shown", ...more });
  assert.deepEqual(kinds(
    published(1, "t1", { url, title: "Launch page", version: 1, updated: false, path: "/work/atlas/page.html" }),
    published(3, "t2", { url, title: "Launch page", version: 2, updated: true }),
    published(5, "t3", { url, title: "Launch page", opened: true }),
    published(7, "t4", { artifacts: [{ url, title: "Launch page" }] }), // a list of them
    published(9, "t5", { url: "http://claude.ai/x", title: "Launch page", version: 1 }),
    published(11, "t6", "in words"),
  ), [page(), page({ again: true }), page(), "tool", "tool", "tool"]);
  assert.deepEqual(kinds(
    publishedBy(1, "t1", mcp, { url, title: "Launch page", version: "a1", seq: 1 }),
    publishedBy(3, "t2", "mcp__plugin_docs__edit_version", { url, title: "Launch page", version: "a2", seq: 2 }),
    publishedBy(5, "t3", "mcp__claude-artifacts__get_artifact", { url, title: "Launch page", version: "a2", seq: 2 }), // only looked at
    publishedBy(7, "t4", mcp, { url: "https://example.org/x", title: "Launch page", version: "a1" }),
    publishedBy(9, "t8", mcp, { url: "https://claude.ai/settings", title: "Launch page", version: "a1" }),
    publishedBy(9, "t5", mcp, { url, title: "Launch page" }),
    publishedBy(11, "t6", mcp, "It is there: {"), publishedBy(13, "t7", mcp, "{ no JSON"), publishedBy(15, "t8", mcp, "null"),
    publishedBy(17, "t9", "publish_version", { url, title: "Launch page", version: "a1" }),
  ), [page(), page({ again: true }), ...Array(7).fill("tool")]);
});

test("pictures in what a call says, and in what somebody typed: where they stand in the file, and none of them in memory", () => {
  const [one, two, three] = [png(30, 20), png(20, 10), png(300, 200)], hex = (...all) => all.map((b) => b.toString("hex"));
  const { f, recs } = read(
    user(1, "Größe 😀"), // more bytes than letters before all others
    use(2, "m2", "t1", "Read", { file_path: "/a.png" }), looked(3, "t1", one),
    use(4, "m4", "t2", "shot", {}), result(5, "t2", [{ type: "text", text: "ä 😀 two of them" }, image(two), { type: "image", source: { type: "url", url: "https://example.org/a.png" } }, image(three), image(two), image(Buffer.from("<svg>"))]),
    pasted(6, "[Image #1] [Image #2] What is wrong in [Image #2]?", one, three),
    pasted(7, "", two),
    { ...meanwhile(8, "x"), attachment: { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt: [{ type: "text", text: "[Image #3]" }, image(three)] } },
    { ...pasted(9, "", two), isMeta: true },
    { ...pasted(10, "Look", two), isSidechain: true },
    pasted(11, "[Image #1] is a name", Buffer.from("no picture")),
  );
  const shows = (r) => (r.from ? r.from.map((x) => there(f, x)) : null);
  assert.deepEqual(recs.map((r) => [r.kind, r.text ?? r.out, shows(r)]), [
    ["user", "Größe 😀", null],
    ["tool", "", hex(one)],
    ["tool", "ä 😀 two of them", hex(two, three, two)],
    ["user", "What is wrong in [Image #2]?", hex(one, three)],
    ["user", "", hex(two)],
    ["user", "", hex(three)],
    ["user", "[Image #1] is a name", null],
  ]);
  assert.ok(JSON.stringify(recs).length < 4000);
});

test("pictures that begin alike for a megabyte, and repeat themselves, hold nothing up", () => {
  const one = Buffer.concat(Array(14_000).fill(png(1, 1).subarray(0, 60))), two = Buffer.from(one);
  two[two.length - 1] ^= 1;
  const began = performance.now(), { f, recs } = read(use(1, "m1", "t1", "shot", {}), result(2, "t1", [{ type: "text", text: `"data":"${one.toString("base64")}` }, image(one), image(two)]));
  assert.ok([one, two].every((b, i) => there(f, recs[0].from[i]) === b.toString("hex")), "each where it is");
  assert.ok(performance.now() - began < 1000);
});

test("where a picture stands is right however the file was read: in pieces, from the middle, or as it grows", () => {
  const f = tmp(), all = [png(300, 200), png(20, 10), png(400, 300)], log = [];
  const entry = (i) => line(looked(i * 2 + 2, `t${i}`, all[i])), step = (i) => line(use(i * 2 + 1, `m${i}`, `t${i}`, "Read", { file_path: `/${i}.png` }));
  const { r } = reader(f, { onRecord: (rec) => log.push(rec), onRewrite: (list) => log.push(...list), backlogBytes: 600_000 });
  fs.writeFileSync(f, line(user(0, "ä".repeat(400_000))) + step(0) + entry(0));
  r.read();
  assert.equal(there(f, log.at(-1).from[0]), all[0].toString("hex"), "the first read began in the middle of a line");
  fs.appendFileSync(f, step(1) + entry(1).slice(0, 500));
  r.read();
  fs.appendFileSync(f, entry(1).slice(500) + step(2) + entry(2).slice(0, 70_000));
  r.read();
  assert.equal(there(f, log.at(-2).from[0]), all[1].toString("hex"));
  fs.appendFileSync(f, entry(2).slice(70_000));
  r.read();
  assert.equal(there(f, log.at(-1).from[0]), all[2].toString("hex"));
});

test("a command that somebody typed while Claude worked says when that was, though its line in the queue doesn't name it", () => {
  const f = tmp(), of = (n, args, more = {}) => ({ ...user(n, `<command-message>fix</command-message>\n<command-name>/fix</command-name>\n<command-args>${args}</command-args>`), ...more });
  const queue = (n, operation = "enqueue") => { const { content, ...d } = inQueue(n, "x"); return { ...d, operation }; }, at = (n) => inQueue(n, "x").timestamp;
  const over = (n) => ({ type: "system", subtype: "turn_duration", uuid: `s${n}`, durationMs: 1, timestamp: at(n) }), begins = (n, text, more) => ({ ...user(n, text), promptId: `p${n}`, turnOrigin: "human", promptSource: "typed", ...more });
  const read = (...lines) => { fs.writeFileSync(f, lines.map(line).join("")); const { r, all } = reader(f); r.read(); return all().filter((x) => x.kind === "user").map((x) => [x.text, x.written]); };
  const said = (n) => ({ sentAtMs: Date.parse(at(n)) });
  // As 2.1.358 writes it: the command's own entry has the time.
  assert.deepEqual(read(begins(0, "Go"), queue(2), over(5), queue(5, "dequeue"), of(5, "a secret", said(2))).at(-1), ["/fix a secret", at(2)]);
  // Without that: the oldest of those that wait and don't say what they are, each once.
  assert.deepEqual(read(begins(0, "Go"), queue(2), queue(3), over(5), queue(5, "dequeue"), of(5, "one"), queue(6, "dequeue"), of(6, "two")).slice(1), [["/fix one", at(2)], ["/fix two", at(3)]]);
  // Nothing at all: right at the end of a turn it can be as old as that turn, or as the one before, if that ended at once as well.
  assert.deepEqual(read(begins(0, "Go"), over(5), of(5, "one")).at(-1), ["/fix one", at(0)]);
  assert.deepEqual(read(begins(0, "Go"), over(5), begins(5, "And this", { promptSource: "queued" }), over(8), of(8, "one")).at(-1), ["/fix one", at(0)]);
  // Later it was typed just then, whatever has waited before.
  assert.deepEqual(read(begins(0, "Go"), queue(2), over(5), queue(5, "dequeue"), of(9, "one")).at(-1), ["/fix one", undefined]);
  // Nobody has typed what a plugin ran, and in Claude's desktop app a message has no words in the queue either.
  assert.deepEqual(read(begins(0, "Go"), over(5), of(5, "", { origin: { kind: "plugin", name: "slash-rc" } })).at(-1), ["/fix", undefined]);
  assert.deepEqual(read(begins(0, "Go"), queue(2), over(5), queue(5, "dequeue"), begins(5, "From the app", { promptSource: "sdk", ...said(2) })).at(-1), ["From the app", at(2)]);
});

test("what somebody typed while Claude worked says when that was, once, however Claude takes it in", () => {
  const f = tmp(), typed = (n) => inQueue(n, "x").timestamp;
  fs.writeFileSync(f, [user(0, "Go"), inQueue(1, "In the middle"), inQueue(2, "At the end"), inQueue(3, "/compact now"), meanwhile(5, "In the middle"), user(6, "At the end"),
    user(7, "<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>now</command-args>"), user(8, "At the end")].map(line).join(""));
  const { r, all } = reader(f);
  r.read();
  assert.deepEqual(all().map((x) => [x.text, x.written]), [["Go", undefined], ["In the middle", typed(1)], ["At the end", typed(2)], ["/compact now", typed(3)], ["At the end", undefined]]);
});
