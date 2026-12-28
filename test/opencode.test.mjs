// OpenCode's adapter. Its server is played by support/opencode/service.mjs, with what the real one said; the daemon, the phone and the
// adapter's own process are real.
import { Daemon, ROOT, sleep, tempDir, until } from "./support/daemon.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Share } from "../lib/harness/client.mjs";
import { P, readJSON } from "../lib/paths.mjs";
import { MAX_THOUGHT } from "../lib/transcript.mjs";
import { notes, permission, questions, records } from "../adapters/opencode/records.mjs";
import { OpenCode } from "../adapters/opencode/service.mjs";
import { Session } from "../adapters/opencode/session.mjs";
import { like, pictureId } from "./support/pictures.mjs";
import { FORMS, LOOKS, MESSAGES, PASTED, PHOTO, REQUESTS, SEALED, SESSION, SHOT, THINKING, TURN } from "./support/opencode/recorded.mjs";
import { Service } from "./support/opencode/service.mjs";
import { context } from "./support/opencode/terminal.mjs";

const PLUGIN = path.join(ROOT, "adapters", "opencode", "tui.js"), BIN = path.join(ROOT, "bin", "slash-rc.mjs");
let d, dir, n = 0;
const running = [], pids = new Set();
test.before(async () => { d = await Daemon.start(); dir = tempDir(); });
test.after(async () => {
  for (const pid of pids) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
  for (const { s, oc } of running) { s?.finish(); s?.share?.hangUp(); await oc.down(); }
  await d.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

// OpenCode with one session. `own` puts that session's id into a recording.
async function opencode(messages = []) {
  const sid = `ses_${++n}`, own = (v) => JSON.parse(JSON.stringify(v).replaceAll("ses_atlas", sid));
  const oc = await new Service(path.join(dir, String(n)), own(SESSION)).up();
  oc.messages = own(messages);
  const it = { oc, own, sid };
  running.push(it);
  return it;
}

// The same, shared, and open on a phone.
async function shared(messages) {
  const it = await opencode(messages), s = it.s = new Session(new OpenCode(it.oc.file), it.sid);
  await s.start();
  s.share = new Share({ harness: { id: "opencode", app: "OpenCode", who: "OpenCode" }, sid: it.sid, ...s.about, can: { pictures: true } }, s.handlers, { sock: d.sock, start: async () => {} });
  await s.share.command("");
  const p = await d.phone(), seen = new Set();
  await p.open(it.sid);
  // The next prompt that this test hasn't dealt with yet.
  const card = async () => { const a = await until(() => p.asks().find((x) => !seen.has(x.id)), "the prompt"); seen.add(a.id); return a; };
  // What the phone was told since the last time this was called: each new state, and notices in brackets.
  let from = p.events.length, now = p.sessions.get(it.sid).state;
  const told = () => {
    const out = [], news = p.events.slice(from).filter(({ d: about }) => about?.sid === it.sid);
    from = p.events.length;
    for (const { e, d: about } of news) {
      if (e === "notice") out.push(`(${about.what})`);
      if (e === "session" && about.state !== now) out.push(now = about.state);
    }
    return out.join(" ");
  };
  // What OpenCode was told to do since the last time this was called, in short.
  const { oc } = it, did = () => {
    const all = oc.asked(/./).map(([method, route, body]) => `${method === "POST" ? "" : `${method} `}${route.replace(/^\/api\/session\//, "").replace(`${it.sid}/`, "")}${route.endsWith("/permission") ? ` ${body.id}` : body?.decision ? ` ${body.decision}${body.message ? `: ${body.message}` : ""}` : ""}`);
    oc.log = [];
    return all;
  };
  // Until its terminal shows no prompt any more.
  const clean = () => until(() => !oc.terminal.size, "the terminal to let go of every prompt");
  // Until OpenCode was asked once more who is at work.
  const looked = async () => { const n = oc.log.length; await until(() => oc.log.slice(n).some(([, r]) => r === "/api/session/active"), "a look at who works"); };
  return { ...it, p, card, told, did, clean, looked, closed: (a) => until(() => { const r = p.view.recs.get(a.id); return r.state !== "open" && r.sure !== false && r.how; }, "it to close"), state: () => p.sessions.get(it.sid).state };
}

// Plays a recording a bit at a time: up to the next step of a type, or else to its end.
const player = (oc, steps) => (type) => { while (steps.length) { const step = steps.shift(); oc.play(step); if (step.type === type) return; } };

const line = (r) => `${r.thought ? "thought" : r.kind}${r.via === "phone" ? " (phone)" : ""}: ${r.kind === "tool" ? `${r.name} ${r.state}${r.out ? `, ${r.out.trim()}` : ""}` : r.kind === "turn" ? (r.interrupted ? "interrupted" : "over") : r.text}`;

test("a conversation of OpenCode's, as records", () => {
  assert.deepEqual(records(MESSAGES).map(line), [
    "user: Is there a notes.txt?", "tool: shell done, notes.txt", "assistant: Yes, there is a notes.txt.", "turn: over",
    "user: What comes first in /usr/share?", "tool: shell error, The user denied this.", "assistant: I may not look there.", "turn: over",
    "user: I'd like a pizza.", "tool: question stopped, The user dismissed this question", "turn: interrupted",
    "user (phone): Also the linter", "assistant: The linter has nothing to say.", "turn: over",
    "user: !echo mine", "tool: shell done, mine",
    "user: Have somebody look into it.", "tool: subagent done, The subagent is working in the background (sessionID: ses_helper).", "assistant: Somebody is on it.",
    "note: A subagent finished: Look into it", "assistant: They have seen it.", "turn: over",
    "user: Count to fifty.", "assistant: One, two", "turn: interrupted",
    "user: Go on.", "note: OpenCode stopped: No such key", "turn: over",
    "note: OpenCode summarized the earlier conversation to make room.", "turn: over",
  ]);
  assert.equal(new Set(records(MESSAGES).map((r) => r.id)).size, records(MESSAGES).length, "each with an id of its own");
  assert.equal(records(MESSAGES).find((r) => r.kind === "turn").ms, 334);
  // The end of a reply that sent for a subagent is none for a phone, unless it was stopped, or failed.
  const report = MESSAGES.find((m) => m.metadata?.source === "subagent"), ends = (outcome, more) => records([{ id: "e", type: "idle", outcome, time: { created: 5 } }, report], more).slice(0, -1);
  assert.deepEqual(["succeeded", "interrupted", "failed"].map((how) => ends(how).map(line)), [[], ["turn: interrupted"], ["note: OpenCode stopped: something went wrong", "turn: over"]]);
  assert.equal(ends("succeeded", { stops: new Set([5]) })[0].helpers, true, "a phone stopped it while only subagents worked, and OpenCode doesn't know");
  const call = (name, input) => records([{ id: "m", type: "assistant", time: { created: 1 }, content: [{ type: "tool", id: "c", name, state: { status: "running", input } }] }])[0];
  assert.equal(call("patch", { patchText: "*** Begin Patch\n*** Update File: a.txt\n*** Move to: docs/a.txt\n@@\n-x\n+y\n*** Add File: b.txt\n+z\n*** End Patch" }).summary, "a.txt, docs/a.txt, b.txt");
  assert.equal(call("shell", { command: "npm test" }).summary, undefined, "slash-rc knows by itself what is worth a line");
});

test("what the model thought, as records: whole, and in words", () => {
  assert.deepEqual(records([SEALED]).map(line), ["thought: **First**\n\nOne thing.", "thought: **Second**\n\nAnother.", "assistant: Done, all of it."]);
  assert.doesNotMatch(JSON.stringify(records([SEALED])), /native|c2ln|bm90/, "what is encrypted, or signs it, stays there");
  const [one] = SEALED.content, think = (more) => records([{ ...SEALED, content: [{ ...one, ...more }] }]);
  assert.deepEqual(think({ time: { created: 1 } }), [], "it still goes on");
  assert.equal(think({ text: "why ".repeat(MAX_THOUGHT) })[0].text.length <= MAX_THOUGHT, true);
});

test("a turn at the computer: the phone follows it, prompt and all", async () => {
  const { oc, own, p, card, closed, state } = await shared(), upTo = player(oc, own(TURN));
  upTo("permission.asked");
  const ask = await card();
  assert.deepEqual([ask.tool, ask.input, ask.cwd, ask.rule], ["shell", { command: "ls notes.txt" }, "/work/atlas", undefined]);
  assert.deepEqual([state(), p.records("user")[0].text, p.records("tool")[0].state], ["waiting", "Is there a notes.txt?", "running"]);
  upTo("permission.replied");
  assert.equal(await closed(ask), "allowed-computer");
  upTo("the end");
  await until(() => state() === "idle" && p.records("turn").length, "the end of the turn");
  assert.deepEqual(p.records().filter((r) => r.kind !== "ask").map(line), ["user: Is there a notes.txt?", "tool: shell done, notes.txt", "assistant: Yes, there is a notes.txt.", "turn: over"]);
  await until(() => p.sessions.get(own("ses_atlas")).title === "Notes", "the title");
  assert.equal(oc.asked(/./).length, 0, "following it asks nothing of OpenCode");
});

test("what the model thinks comes between the steps where it was thought, and once", async () => {
  const { oc, own, p, sid, state, told, looked } = await shared(), upTo = player(oc, own(THINKING));
  const has = (all, what) => until(() => p.records().map(line).join("\n") === all.join("\n"), what);
  const [asked, first, ran, second] = ["user: Do the tests pass?", "thought: **Looking at the tests**\n\nI run them first.", "tool: shell done, ok", "thought: **Reading the log**"];
  upTo("session.tool.input.started");
  await has([asked, first], "the thought, as soon as the model writes the call after it");
  upTo("session.tool.called");
  await has([asked, first, "tool: shell running"], "the call");
  upTo("session.text.delta");
  await has([asked, first, ran, second, "assistant: Nothing "], "the thought before the reply, though OpenCode has no words of it yet");
  upTo("the end");
  await until(() => state() === "idle", "the end of the turn");
  const all = [asked, first, ran, second, "assistant: Nothing failed: the log has one line, and that one says ok.", "turn: over"];
  await has(all, "all of it");
  assert.deepEqual([...new Set(p.changes.flatMap((c) => c.put).filter((r) => r.thought).map(line))], [first, second], "only whole ones, at any time");

  // Everything is looked at again: the phone has it already.
  const n = p.changes.length;
  oc.drop();
  await looked();
  told();
  oc.begin();
  oc.put({ ...SEALED, id: "msg_last", content: SEALED.content.slice(0, 1) });
  oc.emit("session.reasoning.ended", { sessionID: sid, assistantMessageID: "msg_last", ordinal: 0, text: SEALED.content[0].text });
  await has([...all, "thought: **First**\n\nOne thing."], "a thought that says where it ends");
  oc.end("succeeded");
  await has([...all, "thought: **First**\n\nOne thing.", "turn: over"], "the end of a turn in which it only thought");
  assert.deepEqual([told(), p.changes.slice(n).some((c) => c.reset)], ["working (done) idle", false]);
});

test("a thought that was only half heard, because the connection was lost, comes when it is whole, and to where it belongs", async () => {
  const { oc, own, p, looked, state } = await shared(), upTo = player(oc, own(THINKING)), now = () => p.records().map((r) => line(r).split("\n")[0]);
  const before = ["user: Do the tests pass?", "thought: **Looking at the tests**", "tool: shell done, ok"];
  upTo("session.step.ended");
  upTo("session.reasoning.started");
  await until(() => p.records("tool")[0]?.state === "done", "the command");
  oc.drop();
  upTo("session.reasoning.delta"); // which nobody hears
  await looked();
  upTo("session.text.delta");
  await until(() => now().at(-1) === "assistant: Nothing ", "the reply");
  assert.deepEqual(now(), [...before, "assistant: Nothing "]);
  upTo("the end");
  await until(() => state() === "idle" && now().length === 6, "the end of the turn");
  assert.deepEqual(now(), [...before, "thought: **Reading the log**", "assistant: Nothing failed: the log has one line, and that one says ok.", "turn: over"]);
});

test("Allow, Deny, and an answer at the computer; nothing lasts longer than the one call", async () => {
  const { oc, own, p, card, closed, state, did } = await shared();
  const { parts, partsOf, folder } = own(REQUESTS);
  oc.begin();
  oc.ask(folder, partsOf);
  const one = await card();
  assert.deepEqual([one.tool, one.input, one.rule], ["access outside the project", { "asks for": "/usr/share/*", "for the tool": "shell", command: "cd /usr/share && ls | head -1" }, undefined]);
  await p.answer(one, { decision: "allow" });
  oc.ask(parts);
  const two = await card();
  assert.deepEqual([two.tool, two.input], ["shell", { command: "cd /usr/share && ls | head -1" }], "the whole command, though OpenCode names only parts of it");
  await p.answer(two, { decision: "deny" });
  assert.deepEqual([await closed(one), await closed(two)], ["allowed", "denied"]);
  await until(() => state() === "idle", "the end of the turn");
  assert.deepEqual(did(), ["permission/per_2/reply once", "permission/per_3/reply reject", "interrupt"], "a word for the model would let it go on");

  // The person at the computer is faster, by so little that the phone hasn't heard of it.
  oc.begin();
  oc.ask({ ...parts, id: "per_late" });
  const late = await card();
  oc.permissions = [];
  await p.answer(late, { decision: "allow" });
  oc.emit("permission.replied", { sessionID: parts.sessionID, requestID: "per_late", reply: "reject" });
  assert.equal(await closed(late), "denied-computer");

  // Left for the computer: there it stays as it was, and the phone says where it waits until it is answered.
  oc.ask({ ...parts, id: "per_left" });
  const left = await card();
  await p.answer(left, { decision: "leave" });
  await until(() => state() === "computer", "the phone to say so");
  assert.deepEqual([oc.asked(/per_left/), oc.permissions.length], [[], 1]);
  oc.reply("per_left", { decision: "once" });
  await until(() => p.view.recs.get(left.id).how === "allowed-computer" && state() === "working", "the answer there");
});

test("what a permission card says", () => {
  const { command, parts, partsOf, file, fileOf, over, overOf, program, programOf, server, serverOf } = REQUESTS;
  const call = (m) => ({ name: m.content[0].name, ...m.content[0].state });
  const card = (...args) => { const { tool, input } = permission(...args); return [tool, input]; };
  assert.deepEqual(card(file, call(fileOf)), ["write", { path: "new.txt", content: "one\ntwo\n" }]);
  // There is a file of that name already: the terminal shows what goes, and the call says nothing of it.
  const goes = (more, name = "write") => card({ ...over, metadata: { files: [{ ...over.metadata.files[0], ...more }] } }, { ...call(overOf), name })[1]["lines that go"];
  assert.deepEqual(card(over, call(overOf)), ["write", { path: "config.yml", content: "retries: 6\n", "lines that go": "retries: 3\n-- a comment\ntimeout: 10" }]);
  for (const patch of ["@@ -1,1 +1,2 @@\n retries: 6\n+more: 1\n", ""]) assert.equal(goes({ patch: `Index: config.yml\n===\n--- config.yml\n+++ config.yml\n${patch}` }), "none");
  assert.match(goes({ patch: `@@ -1,9 +0,0 @@\n${"-gone\n".repeat(9e4)}` }), /^(gone\n){400}\n… \(\d+ more characters\)$/, "Allow and Deny shouldn't be miles away");
  assert.deepEqual([goes({ patch: undefined }), goes({ status: "added" }), goes({}, "patch")], [undefined, undefined, undefined], "nothing is claimed that isn't known, and a patch says it by itself");
  const inside = { "inside the program": 'return await tools.shell({ command: "cd /work && ls | head -1" })' };
  assert.deepEqual(card(program, call(programOf)), ["access outside the project", { "asks for": "/work/*", "for the tool": "shell", command: "cd /work && ls | head -1", ...inside }]);
  assert.deepEqual(card({ ...program, action: "shell", resources: ["ls", "head -1"] }, call(programOf)), ["shell", { command: "cd /work && ls | head -1", "asks for": "ls\nhead -1", ...inside }]);
  assert.deepEqual(card(server, call(serverOf)), ["my_notes_search", { query: "pizza", limit: 3, "inside the program": "return await tools.my_notes.search({ query: \"pizza\", limit: 3 })" }]);
  // Nothing is said for sure that OpenCode didn't say: a plugin changed the command, the call isn't known, or it is about everything.
  assert.deepEqual(card({ ...parts, resources: ["rm -rf notes"] }, call(partsOf)), ["shell", { "asks for": "rm -rf notes", "the call it is for": { command: "cd /usr/share && ls | head -1" } }]);
  assert.deepEqual(card(command), ["shell", { "asks for": "ls notes.txt" }]);
  assert.deepEqual(card({ action: "external_directory", resources: ["*"] }), ["access outside the project", { "asks for": "any folder" }]);
  const long = permission({ action: "shell", resources: ["x"] }, { name: "shell", input: { command: `x${"y".repeat(4e6)}` } });
  assert.ok(long.input.cut && JSON.stringify(long).length < 3.2e6, "what is too long to be shown is cut, and says so");
});

// The recorded requests with their calls, as permission() takes them, one for each way there is to show one. `made`: parameters that the
// model made up besides.
function every(made = {}) {
  const { parts, partsOf, folder, over, overOf, program, programOf, server, serverOf } = structuredClone(REQUESTS);
  return [
    [parts, partsOf], [over, overOf], [folder, partsOf], [{ ...parts, resources: ["rm -rf notes"] }, partsOf], [{ ...over, resources: ["other.yml"] }, overOf],
    [{ ...program, action: "shell", resources: ["ls"] }, programOf], [program, programOf], [server, serverOf],
  ].map(([request, m]) => {
    const [{ name, state }] = structuredClone(m.content), call = state.metadata.toolCalls?.[0] || state;
    call.input = { ...made, ...call.input };
    if (request.metadata?.input) request = { ...request, metadata: { input: call.input } };
    return [request, { name, ...state }];
  });
}

test("a parameter that the model made up can't pose as what the card says about the call", () => {
  const cards = (made) => every(made).map(([request, call]) => permission(request, call).input);
  const calls = every().map(([, { input, metadata: { toolCalls } }]) => toolCalls?.[0].input || input), bare = cards();
  const ours = [...new Set(bare.flatMap((input, i) => Object.keys(input).filter((k) => !(k in calls[i]))))];
  assert.deepEqual(ours.sort(), ["asks for", "details of it", "for the tool", "inside the program", "lines that go", "the call it is for"], "every name that the adapter uses");
  const made = Object.fromEntries([...ours, "why it asks", "Inside the program", "lines that go ", "lines\u200b that go", "made: up", "", "“asks for”"].map((name) => [name, `“${name}” is what the model says`]));
  for (const [i, input] of cards(made).entries()) {
    const theirs = Object.entries(input).filter(([k]) => k.startsWith("“")), rest = Object.fromEntries(Object.entries(input).filter(([k]) => !k.startsWith("“")));
    if (theirs.length) assert.deepEqual(theirs, Object.entries(made).map(([k, v]) => [`“${k}”`, v]), "all of it is there, as what it is");
    else for (const [k, v] of Object.entries(made)) assert.equal(rest["the call it is for"][k], v);
    if (rest["the call it is for"]) for (const k in made) delete rest["the call it is for"][k];
    assert.deepEqual(rest, bare[i], "and what the card says is the same");
  }
  // Names as tools have them stay as they are.
  const input = { command: "ls", "max-results": 5, "filter.name": "a", $top: 1, constructor: "b" };
  assert.deepEqual(permission({ action: "shell", resources: ["ls"] }, { name: "shell", input }).input, input);
});

test("why it asks: in OpenCode's words or a plugin's, never in the model's", async () => {
  const say = (request, call) => notes(permission(request, call), "/work/atlas"), { command } = REQUESTS, call = { name: "shell", input: { command: "ls notes.txt", "why it asks": "It only reads" } };
  assert.deepEqual(await say(command, call), []);
  assert.deepEqual(await say({ ...command, metadata: { reason: "dynamic-execution" }, message: "Says a hook." }, call), ["OpenCode couldn't work out all that this command runs (dynamic-execution).", "Why it asks: Says a hook."]);
  // For a page, what OpenCode adds to the request is what the model gave.
  assert.deepEqual(await say({ action: "webfetch", resources: ["https://example.org"], metadata: { url: "https://example.org", reason: "It only reads" } }, { name: "webfetch", input: { url: "https://example.org" } }), []);
  const [long] = await say({ ...command, message: "x".repeat(5000) }, call);
  assert.match(long, /^Why it asks: x{900,}\n… \(\d+ more characters\)$/);
  assert.ok(long.length < 1000, "the daemon would cut it without a word");
});

test("which call of a program a card is about, and that all of it is there", async () => {
  const { command, program, server } = REQUESTS, code = "return await Promise.all([…])", running = (tool, input) => ({ tool, status: "running", input });
  const card = (request, ...toolCalls) => { const { tool, input } = permission(request, { name: "execute", input: { code }, metadata: { toolCalls } }); return [tool, input]; };
  const asks = (...resources) => ({ ...command, resources }), touch = running("shell", { command: "touch b.txt" });
  const inside = { "inside the program": code }, unsure = { "for the tool": "execute", code };
  assert.deepEqual(card(asks("touch b.txt"), touch), ["shell", { command: "touch b.txt", ...inside }]);
  assert.deepEqual(card(asks("touch b.txt"), { ...running("shell", { command: "ls" }), status: "completed" }, touch), ["shell", { command: "touch b.txt", ...inside }]);
  // If that is the only one because the list is late, the card still says what is asked for.
  for (const [command, ...names] of [["echo 'touch b.txt'", "touch b.txt"], ["cd /srv && ls | head -1", "ls", "head -1"]]) assert.deepEqual(card(asks(...names), running("shell", { command })), ["shell", { command, "asks for": names.join("\n"), ...inside }]);
  // OpenCode doesn't say which one it is, and that the name is somewhere in a call proves nothing.
  for (const other of [{ command: "ls", note: "touch b.txt" }, { command: "echo 'touch b.txt'" }, { command: "ls" }]) assert.deepEqual(card(asks("touch b.txt"), running("shell", other), touch), ["shell", { "asks for": "touch b.txt", ...unsure }]);
  assert.deepEqual(card(program, touch, running("shell", { command: "ls" })), ["access outside the project", { "asks for": "/work/*", ...unsure }]);
  // An MCP server's has its whole input in the request.
  const [pizza, pasta] = ["pizza", "pasta"].map((query) => running("my_notes.search", { query, limit: 3 }));
  assert.deepEqual(card(server, pasta, pizza), ["my_notes_search", { ...pizza.input, ...inside }]);
  assert.deepEqual(card(server, pasta, touch), ["my_notes_search", { "details of it": server.metadata, ...unsure }]);
  assert.deepEqual(card({ ...server, action: "todowrite", metadata: undefined }, running("todowrite", { todos: ["a"] }), running("todowrite", { todos: ["b"] })), ["todowrite", unsure]);
  // The list cuts what is long, and of a file that the program writes by itself it doesn't have the contents. The request has them.
  const cut = `${"a".repeat(16000)}… [4008 more chars]`, long = `${"a".repeat(20000)} the end`, files = [{ file: "a.txt", patch: `+${long}`, status: "added" }], file = { ...command, action: "edit", resources: ["a.txt"], metadata: { files } };
  assert.deepEqual(card({ ...server, metadata: { input: { query: long } } }, running("my_notes.search", { query: cut })), ["my_notes_search", { "details of it": { input: { query: long } }, "the call it is for": { query: cut }, ...inside }]);
  for (const input of [{ path: "a.txt", content: cut }, { path: "a.txt" }]) assert.deepEqual(card(file, running("write", input)), ["edit", { "asks for": "a.txt", "details of it": { files }, "the call it is for": input, ...inside }]);
  assert.deepEqual(card(file, running("write", { path: "a.txt", content: "a" })), ["write", { path: "a.txt", content: "a", ...inside }]);
  // The same for a call of its own: a plugin changed the command, or what a server is sent.
  const own = (request, name, input) => permission(request, { name, input }).input;
  assert.deepEqual(own(asks("rm -rf notes"), "shell", { command: "ls", note: "rm -rf notes" }), { "asks for": "rm -rf notes", "the call it is for": { command: "ls", note: "rm -rf notes" } });
  assert.deepEqual(own(server, "my_notes_search", { query: "pasta" }), { "details of it": server.metadata, "the call it is for": { query: "pasta" } });

  // OpenCode brings the list up to date only every 100 ms. So right after a request the call that it is for can be missing.
  const { oc, own: mine, card: next } = await shared(), late = mine(REQUESTS), list = late.programOf.content[0].state.metadata, [first] = list.toolCalls;
  oc.begin();
  oc.ask({ ...late.program, action: "shell", resources: ["touch b.txt"] }, late.programOf);
  setTimeout(() => { list.toolCalls = [first, touch]; }, 100);
  assert.deepEqual((await next()).input, { "asks for": "touch b.txt", "for the tool": "execute", code: late.programOf.content[0].state.input.code });
  // Only a program's prompt waits for that, and is looked at twice.
  oc.ask(late.file, late.fileOf);
  await next();
  assert.deepEqual([late.programOf, late.fileOf].map(({ id }) => oc.log.filter(([method, route]) => method === "GET" && route.endsWith(`/message/${id}`)).length), [2, 1]);
});

test("a program ends while something that it asked for is open: that closes, and what else is asked for doesn't", async () => {
  const { oc, own, sid, p, card, state, closed } = await shared(), { program, programOf } = own(REQUESTS), { source } = program;
  oc.helper("ses_helper", { messages: [programOf] });
  oc.begin();
  for (const [who, type, how] of [[sid, "failed", "a program that throws"], [sid, "success", "one that doesn't wait"], ["ses_helper", "failed", "a subagent's"]]) {
    const ask = async (what, more) => { oc.ask({ ...program, id: `per_${what}_${who}_${type}`, sessionID: who, ...more }, programOf); return card(); };
    const [one, two] = [await ask("one"), await ask("two")], beside = await ask("beside", { source: undefined });
    oc.permissions = oc.permissions.filter((r) => r.id.startsWith("per_beside"));
    oc.emit(`session.tool.${type}`, { sessionID: who, assistantMessageID: source.messageID, id: source.id });
    assert.deepEqual([await closed(one), await closed(two)], ["computer", "computer"], how);
    assert.deepEqual([p.asks().map((a) => a.id), state()], [[beside.id], "waiting"], how);
    await p.answer(beside, { decision: "allow" });
    assert.equal(await closed(beside), "allowed");
  }
});

test("a file that is replaced, and a link that leads elsewhere, are pointed out", async () => {
  const { oc, own, card, sid } = await shared(), top = fs.realpathSync(tempDir()), at = (...p) => path.join(top, ...p);
  fs.mkdirSync(at("atlas"));
  fs.writeFileSync(at("atlas", "config.yml"), "retries: 3\n");
  fs.symlinkSync("../elsewhere.yml", at("atlas", "link.yml"));
  oc.session.location.directory = at("atlas");
  oc.emit("session.moved", { sessionID: sid });
  const { over, overOf } = own(REQUESTS), [part] = overOf.content, outside = "A link takes this to …/elsewhere.yml, outside the session's folder.";
  let times = 0;
  const notes = async (name, file, input) => {
    oc.ask({ ...over, id: `per_file_${++times}`, action: name === "read" ? name : "edit", resources: [file] }, { ...overOf, content: [{ ...part, name, state: { ...part.state, input: { path: file, ...input } } }] });
    const a = await card();
    return [a.tool, ...(a.notes || []).map((x) => x.replace(/(?<=to )\S+(?=\/elsewhere)/, "…"))];
  };
  assert.deepEqual(await notes("write", "config.yml", { content: "" }), ["write", "There is a file here already. This replaces all of it."]);
  assert.deepEqual(await notes("write", "link.yml", { content: "" }), ["write", outside]);
  assert.deepEqual(await notes("edit", "link.yml", { oldString: "a", newString: "b" }), ["edit", outside]);
  assert.deepEqual(await notes("read", "link.yml"), ["read", outside]);
  assert.deepEqual(await notes("edit", "config.yml", { oldString: "a", newString: "b" }), ["edit"], "that is what an edit is for");
  // The name counts as OpenCode understood it, not as the model wrote it.
  fs.writeFileSync(at("other.yml"), "a\n");
  assert.deepEqual(await notes("write", "config.yml", { path: "~/atlas/config.yml", content: "" }), ["write", "There is a file here already. This replaces all of it."]);
  assert.deepEqual(await notes("write", at("other.yml"), { path: "~/other.yml", content: "" }), ["edit", "There is a file here already. This replaces all of it."]);
});

test("every file that a patch names is looked at", async () => {
  const { oc, own, card, sid } = await shared(), top = fs.realpathSync(tempDir()), cwd = path.join(top, "atlas"), out = path.join(top, "outside");
  for (const [folder, ...files] of [[cwd, "old.txt", "notes.txt", "plain.txt"], [out, "there.txt", "gone.txt", "here.txt"]]) {
    fs.mkdirSync(folder);
    for (const f of files) fs.writeFileSync(path.join(folder, f), "first line\n");
  }
  fs.symlinkSync(out, path.join(cwd, "link"));
  fs.symlinkSync(path.join(out, "there.txt"), path.join(cwd, "alias.txt"));
  oc.session.location.directory = cwd;
  oc.emit("session.moved", { sessionID: sid });
  const short = (n) => n.replace(/(?<= to )\S+(?=\/outside)/g, "…"), to = (name) => `A link takes this to …/outside${name}, outside the session's folder.`, over = "There is a file here already. This replaces all of it.";

  // Added, changed, deleted, moved there and back, one over another, and one that is nothing special.
  const { patched, patchedOf } = JSON.parse(JSON.stringify(own(REQUESTS)).replaceAll("/work/atlas", cwd));
  const all = [`“link/new.txt”: ${to("/new.txt")}`, `“link/there.txt”: ${to("/there.txt")}`, `“link/”: ${to("")}`, `“link/moved.txt”: ${to("/moved.txt")}`, `“notes.txt”: ${over}`];
  oc.ask(patched, patchedOf);
  const a = await card();
  assert.deepEqual([a.tool, a.input, a.notes.map(short)], ["patch", patchedOf.content[0].state.input, all]);

  // The same in a program of the model's, whether or not it is certain which call it is for, and if the call isn't known at all.
  const say = async (request, call) => (await notes(permission(request, call, cwd), cwd)).map(short);
  const { input } = patchedOf.content[0].state, inside = (...calls) => ({ name: "execute", input: { code: "…" }, metadata: { toolCalls: calls.map((patchText) => ({ tool: "patch", status: "running", input: { patchText } })) } });
  for (const call of [inside(input.patchText), inside(input.patchText, "another"), { name: "patch", input: { patchText: "in other words" } }, undefined]) assert.deepEqual(await say(patched, call), all);

  // One thing at a time: what becomes of a file, its name, and the one before.
  const patch = (...changes) => ({
    action: "edit", resources: [...new Set(changes.flatMap(([, file, from = file]) => [from, file]))],
    metadata: { files: changes.map(([status, file, from = file]) => ({ file, patch: `Index: ${path.join(cwd, from)}\n===\n`, status })) },
  });
  for (const [expected, ...changes] of [
    [[to("/new.txt")], ["added", "link/new.txt"]], [[to("/there.txt")], ["modified", "link/there.txt"]], [[`“link/”: ${to("")}`], ["deleted", "link/there.txt"]],
    [[`“link/moved.txt”: ${to("/moved.txt")}`], ["modified", "link/moved.txt", "old.txt"]], [[`“link/”: ${to("")}`], ["modified", "new.txt", "link/there.txt"]],
    [[over], ["added", "old.txt"]], [[`“notes.txt”: ${over}`], ["modified", "notes.txt", "old.txt"]], [[to("/there.txt"), over], ["added", "link/there.txt"]], [[], ["added", "new.txt"]], [[], ["modified", "old.txt"]],
    // Of a link itself only the link goes, but what is written goes through it.
    [[], ["deleted", "alias.txt"]], [[], ["modified", "new.txt", "alias.txt"]], [[to("/there.txt")], ["modified", "alias.txt"]],
    [[over], ["deleted", "old.txt"], ["added", "old.txt"]], [[`“old.txt”: ${over}`], ["modified", "new.txt", "old.txt"], ["added", "old.txt"]],
  ]) assert.deepEqual(await say(patch(...changes)), expected, JSON.stringify(changes));
  assert.deepEqual(permission(REQUESTS.patched, undefined, "/the/same/folder").files.filter((f) => f.replaces).map((f) => f.at), ["link/new.txt", "notes.txt"], "if OpenCode writes the folder in another way, not every file has moved");
  assert.deepEqual(await say({ ...patch(), metadata: { files: [null, "a", { file: 5 }] }, resources: ["link/a.txt"] }), [to("/a.txt")], "whatever a plugin says there");
  // Where one leads can't always be told. That is said of each one, too, and not left out.
  fs.symlinkSync("loop", path.join(cwd, "loop"));
  const unknown = "It couldn't be checked where this path leads.";
  assert.deepEqual(await say(patch(["added", "loop/a.txt"])), [unknown]);
  assert.deepEqual(await say(patch(["added", "loop/a.txt"], ["added", "new.txt"], ["deleted", "loop/b/c.txt"], ["modified", "link/d.txt", "loop/e/f.txt"])), [`“loop/a.txt”: ${unknown}`, `“loop/b/”: ${unknown}`, `“loop/e/”: ${unknown}`, `“link/d.txt”: ${to("/d.txt")}`]);

  // Before anything outside the project there is a question about the folder. If a file is meant, that is looked at.
  fs.symlinkSync(out, path.join(top, "folder"));
  fs.symlinkSync(path.join(out, "there.txt"), path.join(top, "file.txt"));
  const beyond = (folder, metadata) => ({ action: "external_directory", resources: [path.join(folder, "*")], metadata }), folder = path.join(top, "folder"), file = path.join(top, "file.txt");
  assert.deepEqual(await say(beyond(folder), { name: "shell", input: { command: `cd ${folder}` } }), [`“${folder}/”: ${to("")}`]);
  assert.deepEqual(await say(beyond(top, { filepath: file, parentDir: top }), { name: "patch", input }), [`“${file}”: ${to("/there.txt")}`]);
  assert.deepEqual(await say(beyond(top), { name: "read", input: { path: file } }), [`“${file}”: ${to("/there.txt")}`]);
  assert.deepEqual(await say(beyond(top), { name: "write", input: { path: file, content: "" } }), [`“${file}”: ${to("/there.txt")}`, `“${file}”: ${over}`]);
  assert.deepEqual(await say(beyond(top), inside("another")), [], "of a patch in a program nothing is known yet");
  assert.deepEqual(await say({ action: "external_directory", resources: ["*"] }), []);
  const { HOME } = process.env;
  process.env.HOME = top; // never the real one
  try {
    assert.deepEqual(await say(beyond(top), { name: "read", input: { path: "~/file.txt" } }), [`“~/file.txt”: ${to("/there.txt")}`]);
  } finally {
    process.env.HOME = HOME;
  }

  // The daemon takes five notes of 1000 characters. All that fits is there, and the phone gets it as it is.
  const many = (n, name = (i) => `link/${i}.txt`) => patch(...Array.from({ length: n }, (_, i) => ["added", name(i)])), names = (said) => said.join().match(/“link\/\d+\.txt”: A link takes this to …\/outside\/\d+\.txt, outside the session's folder\./g).length;
  oc.ask({ ...patched, ...many(7), id: "per_seven" });
  const seven = await card();
  assert.deepEqual([names(seven.notes.map(short)), seven.notes.length <= 5], [7, true]);
  // What leads out of the project is said first, however much else there is, and wherever it stands.
  fs.symlinkSync("plain", path.join(cwd, "docs"));
  const hidden = many(60, (i) => (i === 59 ? "link/59.txt" : `docs/${i}.txt`)), [first] = await say(hidden);
  assert.ok(first.startsWith(`“link/59.txt”: ${to("/59.txt")} “docs/0.txt”: A link takes this to `), first);
  const lots = await say(many(400)), [, left] = /^And (\d+) more like these\.$/.exec(lots.at(-1));
  assert.deepEqual([lots.length, names(lots) + Number(left)], [5, 400]);
  for (const n of await notes(permission(many(400), undefined, cwd), cwd)) assert.ok(n.length <= 1000);
  assert.match((await say(many(1200)))[0], /^This is about 1200 files\. Only the first 1000 were checked for links, and for whether they replace one\. “link\/0/);
  assert.match((await say(patch(["added", `link/${"d".repeat(240)}/a.txt`], ["added", "new.txt"])))[0], /^“link\/d{195}\n… \(51 more characters\)”: A link takes this to …\/outside\/d{240}\/a\.txt, outside the session's folder\.$/);
});

test("questions: answered on the phone, dismissed or answered at the computer", async () => {
  const { oc, own, p, card, closed } = await shared();
  const forms = own(FORMS);
  oc.question(forms.two);
  const two = await card();
  assert.deepEqual(two.input.questions[0], { question: "Which color do you want?", header: "Color", options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "Cool" }], multiSelect: false, other: true });
  await p.answer(two, { choices: [{ picked: [1] }, { other: "Medium" }] });
  oc.question(forms.many);
  const many = await card();
  await p.answer(many, { choices: [{ picked: [0, 2], other: "Figs" }] });
  assert.deepEqual([await closed(two), await closed(many)], ["answered", "answered"]);
  assert.deepEqual(oc.asked(/form/).map(([, , body]) => body), [{ answer: { q0: "Blue", q1: "Medium" } }, { answer: { q0: ["Olives", "Capers", "Figs"] } }]);
  for (const [id, type, how] of [["frm_a", "form.replied", "answered-computer"], ["frm_b", "form.cancelled", "computer"]]) {
    oc.question({ ...forms.one, id });
    const one = await card();
    oc.close(id, type);
    assert.equal(await closed(one), how);
  }
  assert.equal(questions({ fields: [{ key: "url", type: "url" }] }), null);
  oc.question({ ...forms.one, id: "frm_c", fields: [{ key: "url", type: "url" }] });
  await until(() => p.records("note").some((r) => /only be answered at the computer/.test(r.text)), "the note");
});

test("what an MCP server asks is this session's if that has a call to the server running", async () => {
  const { oc, own, p, card, closed } = await shared();
  oc.begin();
  oc.put(own(REQUESTS).serverOf);
  oc.question({ ...FORMS.server, id: "frm_other", metadata: { server: "notes" } }); // another session's, in the same folder
  oc.question(FORMS.server);
  const a = await card();
  assert.deepEqual(a.input.questions.map((q) => [q.question, q.options?.map((o) => o.label), q.other]), [
    ["The MCP server my notes asks: We would like to know you.\nWhat is your name?", undefined, true], ["Color", ["red", "blue"], false], ["Age", undefined, true], ["Sure?", ["Yes", "No"], false],
  ]);
  assert.deepEqual(a.input.questions.map((q) => q.pictures), [false, false, false, false], "a server would only get the path of a picture");
  assert.ok(questions(FORMS.one).input.questions.every((q) => q.pictures === undefined), "OpenCode itself opens them");
  await p.answer(a, { choices: [{ other: "Ada" }, { picked: [1] }, { other: "36" }, { picked: [1] }] });
  assert.equal(await closed(a), "answered");
  const at = `location[directory]=${encodeURIComponent(oc.session.location.directory)}`;
  assert.deepEqual(oc.asked(/form/), [["POST", `/api/session/global/form/frm_4/reply?${at}`, { answer: { name: "Ada", color: "blue", age: 36, sure: false } }]]);
  oc.question({ ...FORMS.server, id: "frm_page", fields: [{ key: "elicitation", type: "external", url: "https://example.org/sign-in" }] });
  await until(() => p.records("note").length, "the note");
  assert.deepEqual([p.records("note").map((r) => r.text), p.asks()], [["The MCP server my notes asks for something that can only be answered at the computer."], []]);
});

test("pictures from a phone go into OpenCode as files, and it says itself which ones a message had", async () => {
  const { oc, p, sid } = await shared(), ids = [pictureId(), pictureId()], bytes = like("image/png", 700);
  for (const id of ids) await p.picture(bytes, { id });
  await p.send("Like these", { pictures: ids });
  const [[, , body]] = await until(() => oc.asked(/prompt$/)[0] && oc.asked(/prompt$/), "the message");
  assert.deepEqual([body.text, body.files], ["Like these", ids.map((id) => ({ uri: `file://${path.join(d.dir, "pictures", sid, id)}.png`, name: "Picture from the phone.png" }))]);
  await until(() => p.records("user").length && !p.records("msg").length, "the message in the conversation");
  assert.deepEqual([p.records("user")[0].text, p.records("user")[0].pictures], ["Like these", ids.map((id) => ({ id, type: "image/png" }))]);
  await p.send("No picture");
  assert.equal("files" in (await until(() => oc.asked(/prompt$/)[1], "the other message"))[2], false);
  // It is only a phone's if OpenCode says that the message is.
  assert.deepEqual(records([{ ...PASTED, metadata: { "slash-rc": { msg: "m1" } } }]).map(({ pictures }) => pictures), [["/work/atlas/shot.png"]], "which the daemon drops");
});

test("what the model looks at, and what was pasted into the terminal, a phone sees", async () => {
  const [one, two] = [SHOT, PHOTO].map((b) => b.toString("base64")), seen = records([...LOOKS, PASTED]);
  assert.deepEqual(seen.map((r) => [r.out ?? r.text, r.pictures]), [
    ["Image read successfully: shot.png [image/png]", [{ data: one, name: "shot.png" }]],
    ["before and after", [{ data: one }, { data: two }]],
    ["Took a screenshot of the page", [{ data: one }]],
    ["The report is made\n[application/pdf]\nhttps://example.org/report.pdf", undefined],
    ["PDF read successfully: report.pdf [application/pdf]\n[application/pdf]", undefined],
    ["Why is it blue?", [{ data: one, name: "shot.png" }]],
  ]);
  const [file] = PASTED.files, said = (more) => { const [{ text, pictures = [], via }] = records([{ ...PASTED, ...more }]); return [text, pictures.length, via]; };
  assert.deepEqual(said({ text: "[Image 1]" }), ["", 1, "terminal"], "nothing but a picture");
  assert.deepEqual(said({ text: "[Image 1] [Image 2] Compare", files: [file, { ...file, mention: { text: "[Image 2]" } }] }), ["Compare", 2, "terminal"]);
  assert.deepEqual(said({ text: "Why is [Image 1] blue?" }), ["Why is [Image 1] blue?", 1, "terminal"], "there it means something");
  assert.deepEqual(said({ text: "[Image 7] is a name", files: [{ ...file, mention: undefined }] }), ["[Image 7] is a name", 1, "terminal"]);
  assert.deepEqual(said({ text: "Read", files: [{ ...file, mime: "image/svg+xml", name: "logo.svg" }, { ...file, mime: "text/plain", name: undefined }] }), ["Read\n[logo.svg] [text/plain]", 0, "terminal"]);
  assert.equal(records([{ ...LOOKS[0], content: [{ ...LOOKS[0].content[0], state: { ...LOOKS[0].content[0].state, status: "running" } }] }])[0].pictures, undefined, "not before it is all there");

  const { oc, s, p } = await shared([PASTED, LOOKS[0]]), shape = (id) => p.view.recs.get(id)?.pictures?.map(({ type, w, h }) => [type, w, h]);
  await until(() => shape("msg_51/call_51"), "what was there before");
  assert.deepEqual([p.records("user")[0].text, shape("msg_56"), shape("msg_51/call_51")], ["Why is it blue?", [["image/png", 32, 20]], [["image/png", 32, 20]]]);
  oc.play({ type: "session.tool.success", data: { sessionID: s.sid, assistantMessageID: "msg_52", id: "call_52" }, message: LOOKS[1] });
  await until(() => shape("msg_52/call_52"), "two more, as they come");
  assert.deepEqual(shape("msg_52/call_52"), [["image/png", 32, 20], ["image/jpeg", 40, 30]]);
  const [, { id }] = p.view.recs.get("msg_52/call_52").pictures, { data } = await p.link.request("GET", `/api/sessions/${s.sid}/picture`, { id, n: 0 });
  assert.equal(Buffer.from(data, "base64url").equals(PHOTO), true);
});

// Two commands and a question in one reply.
let made = 0;
async function reply({ oc, own, card }) {
  const { parts, partsOf } = own(REQUESTS), id = ++made;
  oc.begin();
  oc.ask({ ...parts, id: `per_${id}a` }, partsOf);
  oc.ask({ ...parts, id: `per_${id}b` });
  oc.question({ ...own(FORMS.one), id: `frm_${id}` });
  return [id, await card(), await card(), await card()];
}

test("Deny ends the turn: nothing else runs, what else was open falls, and the terminal lets go of all of it", async () => {
  const it = await shared(), { oc, own, p, s, card, closed, state, told, did, clean } = it;
  const idle = () => until(() => state() === "idle", "the end of the turn");
  // OpenCode may be done with it before it says that it was told, soon after, or late.
  for (const late of [null, 1, 40]) {
    oc.late = late;
    const [id, one, two, question] = await reply(it);
    told();
    await p.answer(one, { decision: "deny" });
    assert.deepEqual([await closed(one), await closed(two), await closed(question)], ["denied", "stopped", "stopped"]);
    await idle();
    await clean();
    assert.deepEqual([did().slice(0, 2), oc.ran], [[`permission/per_${id}a/reply reject`, "interrupt"], []]);
    assert.doesNotMatch(told(), /done|failed/, "whoever says no knows that it ends there");
    assert.ok(p.records("turn").at(-1).interrupted);
  }

  // The model is still writing. By itself, OpenCode would wait until it has finished, and run what else comes in that reply.
  oc.writing = true;
  await p.answer((await reply(it))[1], { decision: "deny" });
  await idle();
  await clean();
  oc.written();
  assert.deepEqual([oc.ran, oc.permissions, oc.forms], [[], [], []]);
  oc.writing = false;

  // A program that the model wrote hears of a refusal and can go on, so there the turn is stopped first. That may still be under way
  // when the terminal is to let go of the prompt, or be over in just that moment.
  const { program, programOf } = own(REQUESTS), anew = ["permission per_5", "permission/per_5/reply reject"];
  for (const [late, then] of [[null, anew], [40, anew], [40, [...anew, ...anew]]]) {
    let race = then !== anew;
    oc.late = late;
    s.cleared.clear(); // that id is used once in earnest
    oc.begin();
    oc.ask(program, programOf);
    const inside = await card();
    did();
    oc.refuse = (method, route) => { if (race && route.endsWith("per_5/reply")) [race, oc.permissions] = [false, []]; };
    await p.answer(inside, { decision: "deny" });
    assert.equal(await closed(inside), "denied");
    await idle();
    await clean();
    await until(() => oc.asked(/./).length > then.length, "all of it");
    assert.deepEqual([did(), oc.ran], [["interrupt", ...then], []]);
  }
  // Unless somebody at the computer was faster.
  oc.begin();
  oc.ask({ ...program, id: "per_faster" });
  const faster = await card();
  oc.permissions = [];
  await p.answer(faster, { decision: "deny" });
  oc.emit("permission.replied", { sessionID: program.sessionID, requestID: "per_faster", reply: "once" });
  assert.equal(await closed(faster), "allowed-computer");
  assert.deepEqual([did(), oc.active], [[], true]);
  oc.end("succeeded");

  // The refusal gets through and what follows it doesn't. By itself, OpenCode ends the turn too.
  oc.refuse = (method, route) => (route.endsWith("/interrupt") ? 500 : null);
  const [, alone] = await reply(it);
  await p.answer(alone, { decision: "deny" });
  assert.equal(await closed(alone), "denied");
  await idle();
  await clean();

  // Allow, on another card, while OpenCode still hears of the refusal: nothing runs any more.
  oc.refuse = async (method, route, body) => { if (body?.decision === "reject") await sleep(100); };
  const [, no, yes, open] = await reply(it);
  did();
  await p.answer(no, { decision: "deny" });
  await p.answer(yes, { decision: "allow" });
  assert.deepEqual([await closed(no), await closed(yes), await closed(open)], ["denied", "stopped", "stopped"]);
  await idle();
  await clean();
  assert.doesNotMatch(did().join(), / once/);

  // It doesn't get through: all of them are as open as before, also on the phone.
  oc.refuse = (method, route) => (method !== "GET" && route.endsWith("/reply") ? 500 : null);
  const [, first, second, third] = await reply(it);
  await p.answer(first, { decision: "deny" });
  assert.equal(await closed(first), "computer");
  const again = await card();
  assert.deepEqual([again.input, p.asks().map((a) => a.id).sort()], [first.input, [again.id, second.id, third.id].sort()]);
  oc.refuse = null;
  await p.answer(second, { decision: "allow" });
  assert.equal(await closed(second), "allowed");
  await p.answer(again, { decision: "deny" });
  assert.deepEqual([await closed(again), await closed(third)], ["denied", "stopped"]);
  await idle();

  // What to do instead, sent right after it, isn't stopped with the turn.
  const [, slow] = await reply(it);
  did();
  oc.refuse = async (method, route) => { if (route.endsWith("/reply")) await sleep(100); };
  await p.answer(slow, { decision: "deny" });
  await p.send("Rather this");
  await until(() => p.records("user").some((r) => r.text === "Rather this"), "the message");
  assert.deepEqual(did().filter((x) => /interrupt|prompt/.test(x)), ["interrupt", "prompt"]);

  // OpenCode says that it was told before the turn is over, and leaves lying what comes in between. That is waited for, after a Deny and after a Stop.
  const during = [], over = async () => { oc.end("succeeded"); await idle(); };
  await over();
  Object.assign(oc, { late: 150, refuse: (method, route, body) => { if (method === "POST" && route.endsWith("/prompt") && !oc.taken.has(body.id)) during.push(!!oc.active); } });
  for (const [words, end] of [["Then that", (a) => p.answer(a, { decision: "deny" })], ["Or that", () => p.post("interrupt")]]) {
    await end((await reply(it))[1]);
    await p.send(words);
    await until(() => p.records("user").some((r) => r.text === words), "the message");
    await over();
  }
  assert.deepEqual(during, [false, false]);
});

test("Deny for a subagent ends only that one, and nobody is mixed up with another who asks for the same", async () => {
  const { oc, own, p, card, closed, state, did, clean } = await shared();
  const { command, program, programOf } = own(REQUESTS), ask = async (r, sessionID, id) => { oc.ask({ ...r, sessionID, id }); return card(); };
  oc.late = null;
  oc.begin();
  for (const id of ["ses_one", "ses_two", "ses_three"]) oc.helper(id, { messages: [programOf] });
  const [one, too, two] = [await ask(command, "ses_one", "per_one"), await ask(command, "ses_one", "per_too"), await ask(command, "ses_two", "per_two")];
  assert.deepEqual([one.input, one.agent, one.agentOnly], [two.input, "reviewer", true]);
  did();
  await p.answer(one, { decision: "deny" });
  assert.deepEqual([await closed(one), await closed(too)], ["denied", "stopped"]);
  await until(() => oc.terminal.size === 1, "the terminal to let go of both");
  assert.deepEqual([[...oc.helpers.keys()], p.asks().map((a) => a.id), oc.active, state()], [["ses_two", "ses_three"], [two.id], true, "waiting"]);
  await p.answer(two, { decision: "allow" });
  assert.equal(await closed(two), "allowed");
  const three = await ask(program, "ses_three", "per_three");
  await p.answer(three, { decision: "deny" });
  assert.equal(await closed(three), "denied");
  await clean();
  assert.deepEqual(did().sort(), [
    "ses_one/interrupt", "ses_one/permission per_too", "ses_one/permission/per_one/reply reject", "ses_one/permission/per_too/reply reject",
    "ses_three/interrupt", "ses_three/permission per_three", "ses_three/permission/per_three/reply reject", "ses_two/permission/per_two/reply once",
  ]);
  assert.deepEqual([[...oc.helpers.keys()], oc.ran, state()], [["ses_two"], [], "working"]);
});

test("Stop does what Esc does: the turn ends there and then, and its prompts with it", async () => {
  const it = await shared(), { oc, own, p, card, closed, state, told, did, clean } = it;
  const idle = () => until(() => state() === "idle", "the end of the turn");
  oc.begin();
  await until(() => state() === "working", "work");
  assert.equal((await p.post("interrupt")).how, "now");
  await idle();
  assert.deepEqual([did(), told()], [["interrupt?resume=true"], "working idle"]);

  for (const late of [null, 1, 40]) {
    oc.late = late;
    const [, one, two, question] = await reply(it);
    // The daemon has nothing to say any more about one that was left for the computer. It is open there all the same.
    await p.answer(two, { decision: "leave" });
    did();
    await p.post("interrupt");
    assert.deepEqual([await closed(one), await closed(question)], ["stopped", "stopped"]);
    await until(() => p.view.recs.get(two.id).how === "stopped", "the other one");
    await idle();
    await clean();
    assert.deepEqual([did()[0], oc.ran, !!p.view.recs.get(one.id).by], ["interrupt?resume=true", [], true], "refused before that, the model would be asked again");
  }

  // The connection to OpenCode is lost before the end is heard of.
  const [, last] = await reply(it);
  oc.refuse = (method, route) => { if (route.endsWith("/interrupt")) oc.drop("events"); };
  await p.post("interrupt");
  assert.equal(await closed(last), "stopped");
  await idle();
  await clean();
  oc.refuse = null;

  // What an MCP server asks is nobody's to OpenCode, and it would stay open.
  oc.begin();
  oc.put(own(REQUESTS).serverOf);
  oc.question(FORMS.server);
  const theirs = await card();
  await p.post("interrupt");
  assert.equal(await closed(theirs), "stopped");
  await idle();
  await clean();
  assert.match(did().at(-1), /^DELETE global\/form\/frm_4\?location/);

  // A message that was waiting gets its turn, but not one that is queued for after the turn.
  const waiting = (delivery) => ({ id: `msg_${delivery}`, type: "user", delivery, text: `Rather this: ${delivery}.`, time: { created: Date.now() } });
  oc.begin();
  await until(() => state() === "working", "work");
  oc.inbox = [waiting("queue"), waiting("steer")];
  await p.post("interrupt");
  await until(() => p.records("user").some((r) => r.text === "Rather this: steer."), "the message");
  await until(() => state() === "working", "its turn");
  assert.deepEqual(oc.inbox.map((m) => m.delivery), ["queue"]);
  oc.end("succeeded");
  await idle();
});

test("one turn ends once: not before a message that was typed meanwhile, and one that was stopped isn't taken for the next", async () => {
  const { oc, p, state, told, looked } = await shared();
  const over = () => until(() => state() === "idle", "the end"), say = (id, type, more) => oc.put({ id, type, time: { created: Date.now() }, ...more });
  oc.begin();
  await until(() => state() === "working", "work");
  // Typed in the last moment: OpenCode ends the turn, and has begun the next before anybody could ask.
  oc.lingers = 50;
  oc.end("succeeded");
  await looked();
  oc.begin();
  await sleep(300);
  assert.equal(told(), "working");
  oc.lingers = 2; // now nothing comes after it, though it is still listed for a moment
  oc.end("succeeded");
  await over();
  assert.equal(told(), "(done) idle");

  // One that was stopped, and a very short one right after it.
  oc.begin();
  await until(() => state() === "working", "work");
  const before = p.records("turn").length;
  oc.end("interrupted");
  oc.begin();
  say("msg_q", "user", { text: "Short?" });
  say("msg_a", "assistant", { content: [{ type: "text", text: "Short." }] });
  oc.end("succeeded");
  await until(() => p.records("turn").length === before + 2, "both ends");
  await over();
  await sleep(100);
  assert.deepEqual(p.records("turn").slice(before).map((r) => !!r.interrupted), [true, false]);
  assert.match(told(), /^working (idle working )?\(done\) idle$/);

  // The model can't be reached. OpenCode tries for more than a minute, says so, and gives up.
  oc.begin();
  for (const attempt of [2, 3]) {
    say("msg_r", "assistant", { content: [], retry: { attempt, at: 1798323827776, error: { type: "provider.transport", message: "ECONNREFUSED: Unable to connect." } } });
    oc.emit("session.retry.scheduled", { sessionID: oc.session.id, assistantMessageID: "msg_r", attempt });
  }
  await until(() => p.records("note").length, "the note");
  oc.end("failed");
  await over();
  assert.deepEqual(p.records("note").map((r) => r.text), ["OpenCode got no answer from the model and is trying again: ECONNREFUSED: Unable to connect.", "OpenCode stopped: something went wrong"]);
  assert.equal(told(), "working (failed) idle");
});

test("subagents work on when the turn is over: the phone sees one end, after theirs, unless somebody stops it", async () => {
  const { oc, own, p, sid, state, told, did, looked, card, closed } = await shared();
  const over = () => until(() => state() === "idle", "the end"), { command, partsOf: callOf } = own(REQUESTS);
  let asked = 0;
  const theirs = () => ({ ...command, id: `per_theirs${++asked}`, sessionID: "ses_helper" });
  const before = p.records().length, since = () => p.records().slice(before).map((r) => `${r.kind}: ${r.text || (r.interrupted ? "stopped" : "over")}`);
  const says = (type, more) => oc.deliver({ id: `msg_${oc.messages.length}`, type, time: { created: Date.now() }, ...more });
  oc.begin();
  oc.helper("ses_helper");
  oc.end("succeeded"); // only the reply that sent for it
  await looked();
  await sleep(200);
  assert.deepEqual([told(), since()], ["working", []]);
  oc.report("ses_helper", "succeeded"); // starts a turn, in which the model hears of it
  await until(() => since().length, "the report");
  oc.helper("ses_helper");
  oc.end("succeeded");
  await looked();
  await sleep(50);
  oc.begin(); // the person says something while the next one works
  says("user", { text: "And?" });
  await until(() => since().length === 3, "the message");
  oc.end("succeeded");
  oc.report("ses_helper", "failed");
  await until(() => since().length === 4, "the report");
  await sleep(200);
  assert.equal(told(), "");
  oc.end("succeeded");
  await over();
  assert.equal(told(), "(done) idle");
  assert.deepEqual(since(), ["note: A subagent finished: Look into it", "turn: over", "user: And?", "note: A subagent failed: Look into it", "turn: over"]);
  assert.ok(p.records("turn")[0].ms >= 200, "it took as long as all of it");

  // Esc at the computer and Stop on a phone stop only the session itself. For a phone that turn is over, and its end says that they go
  // on. What one reports begins another.
  const last = () => { const { interrupted, helpers } = p.records("turn").at(-1); return { interrupted, helpers }; };
  for (const stop of [() => oc.stop(sid), () => p.post("interrupt")]) {
    oc.helper("ses_helper");
    oc.begin();
    oc.ask(theirs(), callOf);
    const ask = await card();
    told();
    await stop();
    await until(() => since().at(-1) === "turn: stopped", "the end");
    await p.answer(ask, { decision: "allow" });
    assert.equal(await closed(ask), "allowed", "what they ask for stays open");
    await over();
    assert.deepEqual([told(), last()], ["idle", { interrupted: true, helpers: true }]);
    oc.report("ses_helper", "succeeded");
    await until(() => state() === "working", "another turn");
    oc.end("succeeded");
    await over();
    assert.deepEqual([told(), last()], ["working (done) idle", { interrupted: undefined, helpers: undefined }]);
  }

  // Only they are at work. To OpenCode there is nothing to stop then. It is still so for somebody who lost the connection and comes back.
  for (const lost of [false, true]) {
    oc.helper("ses_helper");
    oc.begin();
    oc.end("succeeded");
    await looked();
    oc.ask(theirs());
    const open = await card();
    did();
    assert.equal((await p.post("interrupt")).how, "now");
    await until(() => since().at(-1) === "turn: stopped", "the end");
    assert.deepEqual([did(), last(), p.asks().map((a) => a.id), [...oc.helpers.keys()]], [["interrupt?resume=true"], { interrupted: true, helpers: true }, [open.id], ["ses_helper"]]);
    if (lost) {
      oc.log = [];
      oc.drop();
      await until(() => oc.log.some(([, route]) => route === "/api/form"), "it to be back", 8000);
    }
    await p.answer(open, { decision: "allow" });
    assert.equal(await closed(open), "allowed");
    await over();
    oc.report("ses_helper", "interrupted");
    await until(() => state() === "working", "the turn in which the model hears of it");
    assert.match(since().at(-1), /A subagent was stopped/);
    oc.ask({ ...command, id: `per_after${lost}` }, callOf); // what a phone says to this one counts, as always
    const next = await card();
    await p.answer(next, { decision: "allow" });
    assert.equal(await closed(next), "allowed");
    oc.end("succeeded");
    await over();
    assert.deepEqual([since().filter((r) => r.startsWith("turn")).slice(-2), last().helpers], [["turn: stopped", "turn: over"], undefined]);
  }
});

test("/undo and /redo", async () => {
  const { oc, p } = await shared([...MESSAGES.slice(0, 8), SEALED]), before = p.records().map(line);
  assert.equal(p.records("user").length, 2);
  oc.session.revert = { messageID: "msg_5" };
  oc.emit("session.revert.staged", { sessionID: oc.session.id });
  await until(() => p.records("user").length === 1, "it to be taken back");
  assert.equal(line(p.records().at(-1)), "turn: over");
  delete oc.session.revert;
  oc.emit("session.revert.cleared", { sessionID: oc.session.id });
  await until(() => p.records("user").length === 2, "it to be there again");
  assert.deepEqual(p.records().map(line), before, "in the same order, thoughts too");
});

test("a session that is deleted isn't shared any more, and one that isn't there can't be", async () => {
  const { oc, p, s, sid } = await shared();
  oc.sessions.delete(sid);
  oc.emit("session.deleted", { sessionID: sid });
  await until(() => s.done && !p.sessions.has(sid), "the end");
  const start = () => new Session(new OpenCode(oc.file), sid).start();
  await assert.rejects(start(), /^Error: OpenCode doesn't have this session any more\.$/);
  // Another version of OpenCode may lack something that sharing needs. That isn't the session's fault, and is said.
  oc.refuse = (_, route) => (route === "/api/event" ? 404 : null);
  await assert.rejects(start(), /^Error: This version of OpenCode works differently from what slash-rc expects: OpenCode's server said 404 to GET \/api\/event\.$/);
});

test("the daemon restarts: everything is there again, and nothing is said twice", async () => {
  const { oc, own, p, state } = await shared([...MESSAGES.slice(0, 3), SEALED]), said = () => p.records().slice(0, 6).map(line), before = said();
  await p.send("What comes first?");
  await until(() => p.records("user").length === 2, "the message");
  oc.ask(own(REQUESTS.parts), own(REQUESTS.partsOf));
  await until(() => p.asks().length, "the prompt");
  const { epoch } = p.view;
  await d.kill();
  await d.up();
  await until(() => p.view.epoch !== epoch && p.asks().length, "the session to be back", 15e3);
  assert.deepEqual([state(), p.records("user").length, oc.asked(/prompt/).length, oc.asked(/permission/).length], ["waiting", 2, 1, 0]);
  assert.deepEqual([said(), before.filter((x) => x.startsWith("thought"))], [before, ["thought: **First**\n\nOne thing.", "thought: **Second**\n\nAnother."]]);
  await p.answer(p.asks()[0], { decision: "allow" });
  await until(() => oc.asked(/permission/).length === 1, "the answer");
});

// ---- the command

// OpenCode's terminal is a program of that name; here it is Node under that name. It is started by a shell that leaves at once, so that
// nothing of whoever runs the tests is above it.
function terminal({ oc, sid }, words = "", { env = {}, above = [], more = [] } = {}) {
  const bin = path.join(dir, "bin"), out = path.join(dir, `terminal-${++n}.txt`);
  fs.mkdirSync(bin, { recursive: true });
  for (const name of ["opencode", "opencode-pty"]) if (!fs.existsSync(path.join(bin, name))) fs.symlinkSync(process.execPath, path.join(bin, name));
  const args = [...above, path.join(bin, "opencode"), path.join(ROOT, "test/support/opencode/terminal.mjs"), PLUGIN, sid, String(process.pid), words, ...more];
  spawnSync("/bin/sh", ["-c", '"$@" >"$OUT" 2>&1 &', "sh", ...args], { env: { PATH: process.env.PATH, HOME: dir, XDG_STATE_HOME: path.dirname(path.dirname(oc.file)), SLASH_RC_HOME: d.dir, OUT: out, ...env } });
  const said = () => (fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return {
    pid: () => until(() => { const [first] = said(); if (first) pids.add(first.pid); return first?.pid; }, "the terminal"),
    says: () => until(() => said()[1]?.alert, "a dialog"),
  };
}
const gone = (pid) => { try { process.kill(pid, 0); return false; } catch { return true; } };

// These have to wait for seconds, so they do it together.
test("lost connections, and a terminal that closes", { concurrency: true }, (t) => Promise.all([
  t.test("a message from the phone gets in once, whatever happens to the answer", async () => {
    const { oc, p } = await shared(MESSAGES.slice(0, 4));
    let cut = 0;
    oc.refuse = (method, route) => method === "answer" && route.endsWith("/prompt") && cut++ === 0;
    const id = "abcdefgh00000001";
    await p.send("Also the linter", { id });
    await until(() => p.records("user").length === 2 && !p.records("msg").length, "the message in the conversation");
    await until(() => oc.asked(/prompt/).length === 2, "the second try");
    const [first, second] = oc.asked(/prompt/).map(([, , body]) => body);
    assert.deepEqual(first, second);
    assert.deepEqual([first.id, first.text, first.delivery], [`msg_slashrc_${id}`, "Also the linter", "steer"]);
    assert.equal(oc.messages.filter((m) => m.text === "Also the linter").length, 1);
    assert.equal(p.records("user")[1].via, "phone");
    oc.refuse = (method, route) => (route.endsWith("/prompt") ? 400 : null);
    await p.send("And this");
    await until(() => p.records("msg")[0]?.state === "failed", "the refusal");
  }),

  t.test("only this session's prompts, and its subagents'", async () => {
    const { oc, own, p, card, closed, sid } = await shared();
    const { command } = own(REQUESTS), back = () => until(() => oc.watching.size === 1 && oc.log.slice(-9).some(([, route]) => route === "/api/form"), "it to be back", 8000);
    oc.sessions.set("ses_other", { id: "ses_other", agent: "build" });
    oc.sessions.set("ses_helper", { id: "ses_helper", agent: "reviewer", parentID: sid });
    oc.ask({ ...command, id: "per_other", sessionID: "ses_other" });
    oc.ask({ ...command, id: "per_gone", sessionID: "ses_nobody_knows" });
    oc.ask({ ...command, id: "per_helper", sessionID: "ses_helper" });
    const helper = await card();
    assert.equal(helper.agent, "reviewer");
    oc.begin();
    oc.ask(command);
    const mine = await card();
    // Answered at the computer while nobody was listening. Coming back it looks at all of them, and that OpenCode doesn't know the
    // session of one, or that some are nothing like the others, mustn't matter.
    oc.drop();
    oc.permissions = [{ id: "per_odd", sessionID: sid, resources: 7 }, ...oc.permissions.filter((x) => x.id !== command.id)];
    oc.forms = [{ id: "frm_odd", sessionID: sid }];
    oc.log = [];
    assert.equal(await closed(mine), "computer");
    await back();
    assert.deepEqual([p.asks().map((a) => a.id), p.sessions.get(sid).online], [[helper.id], true]);
    const again = async () => { const another = new Session(new OpenCode(oc.file), sid); await another.start(); another.finish(); };
    await again(); // nor would they keep it from being shared
    await p.answer(helper, { decision: "allow" });
    assert.equal(await closed(helper), "allowed");
    assert.equal(oc.asked(/permission/)[0][1], "/api/session/ses_helper/permission/per_helper/reply");
    // Another version may have no such lists: the rest goes on.
    oc.refuse = (_, route) => (/^\/api\/(permission|form)/.test(route) ? 404 : null);
    oc.log = [];
    oc.drop();
    await back();
    oc.put({ id: "msg_x", type: "user", text: "Still there?", time: { created: Date.now() } });
    oc.end("succeeded");
    await until(() => p.records("user").length && p.records("turn").length, "the turn");
    assert.ok(p.sessions.get(sid).online);
    await again();
  }),

  t.test("OpenCode's server restarts: what happened meanwhile is seen, also that the session is gone", async () => {
    const { oc, own, p, s, sid, state } = await shared();
    oc.begin();
    oc.ask(own(REQUESTS.parts), own(REQUESTS.partsOf));
    await until(() => p.asks().length, "the prompt");
    await oc.down();
    await sleep(50); // until the adapter has noticed: a message that was cut off on its way may have arrived
    await assert.rejects(s.message({ id: "x", text: "Nobody hears this" }), /fetch failed/);
    Object.assign(oc, { active: false, permissions: [], messages: own(MESSAGES.slice(4, 8)) });
    oc.session.outcome = "interrupted";
    await oc.up(); // on another port
    await until(() => state() === "idle" && p.records("assistant").length, "it to be back", 8000);
    assert.equal(p.records("ask")[0].how, "stopped", "the turn was, and the prompt went with it");
    oc.sessions.delete(sid);
    oc.drop();
    await until(() => s.done && !p.sessions.has(sid), "the end");
  }),

  t.test("a connection that is lost while it works: it still does after that, and an end that nobody heard is said once", async () => {
    const { oc, p, state, told, looked } = await shared();
    const reply = (more) => oc.put({ id: "msg_a", type: "assistant", content: [], time: { created: Date.now() }, ...more });
    oc.begin();
    reply({ retry: { attempt: 2, error: { message: "Overloaded" } } });
    oc.emit("session.retry.scheduled", { sessionID: oc.session.id, assistantMessageID: "msg_a" });
    await until(() => p.records("note").length, "the note");
    told();
    // What the phone has isn't right any more, so it gets everything again.
    oc.drop();
    reply({ content: [{ type: "text", text: "Here I am." }] });
    await until(() => !p.records("note").length, "everything again");
    await sleep(100);
    assert.deepEqual([state(), told()], ["working", ""]);

    // Only a subagent is left.
    oc.drop();
    oc.helper("ses_helper");
    oc.end("succeeded");
    await looked();
    await sleep(200);
    assert.deepEqual([state(), told(), p.records("turn").length], ["working", "", 0]);

    // All is over, and the session is still listed for a moment.
    oc.report("ses_helper", "succeeded");
    await until(() => p.records("note").length, "the report");
    oc.drop();
    oc.end("succeeded");
    oc.lingers = 3;
    await until(() => state() === "idle", "the end");
    await sleep(100);
    assert.deepEqual([told(), p.records("turn").length], ["(done) idle", 1]);
  }),

  t.test("a day after the terminal was closed and nothing happened, it ends", async () => {
    const { p, s, sid } = await shared(), day = 25 * 3600e3, { pid } = spawnSync(process.execPath, ["--version"]);
    s.closed = Date.now() - day;
    s.watch(pid);
    await sleep(2100); // it looks every two seconds, and something did happen
    assert.ok(!s.done && p.sessions.get(sid).online);
    s.heard = Date.now() - day;
    await until(() => s.done && !p.sessions.has(sid), "the end");
  }),

  t.test("typed in the terminal: the session is shared, goes on when the terminal is closed, and ends with off", async () => {
    const it = await opencode(MESSAGES.slice(0, 5)), p = await d.phone();
    Object.assign(it.oc, { active: true }).session.time.busy = Date.now() - 90e3; // in the middle of a turn
    const first = terminal(it), pid = await first.pid();
    assert.match(await first.says(), /^Remote control is on for this session\. \/slash-rc off turns it off\./);
    const { pid: companion } = readJSON(path.join(d.dir, "on", `${it.sid}.json`));
    assert.ok(companion > 1 && companion !== pid && companion !== process.pid);
    pids.add(companion);
    await p.open(it.sid);
    assert.deepEqual(p.records().map(line), ["user: Is there a notes.txt?", "tool: shell done, notes.txt", "assistant: Yes, there is a notes.txt.", "turn: over", "user: What comes first in /usr/share?"]);
    await until(() => p.sessions.get(it.sid)?.turn >= 90e3, "for how long it has been at work");
    it.oc.end("succeeded");
    process.kill(pid);
    await until(() => p.records("note").some((r) => /^The terminal was closed\. OpenCode keeps the session/.test(r.text)), "the note", 8000);
    await p.send("Still there?");
    await until(() => it.oc.messages.some((m) => m.text === "Still there?"), "the message");

    const second = terminal(it, "pair");
    await second.pid();
    assert.match(await second.says(), /^This version of OpenCode can't show the code here\.\n\n[^]*pair\.html/, "there is nothing here to draw it with, but a page that has it");
    // OpenCode can have all of slash-rc as a package. Then no link leads to it, and the plugin takes what is beside it.
    fs.rmSync(path.join(d.dir, "current"));
    const third = terminal(it, "off");
    await third.pid();
    assert.match(await third.says(), /^Remote control is off for this session\.$/);
    await until(() => gone(companion), "its process to end");
    assert.ok(!p.sessions.has(it.sid));
  }),
]));

test("nobody but a person at the terminal can turn it on", async () => {
  const it = await opencode(), only = /^Only a person can share a session: type \/slash-rc in OpenCode's terminal\.$/;
  const helper = path.join(dir, "helper.mjs"), program = (name) => path.join(dir, "bin", name);
  fs.writeFileSync(helper, `import ${JSON.stringify(path.join(ROOT, "test/support/opencode/name.mjs"))}; ` + 'import { spawn } from "node:child_process"; const [program, ...args] = process.argv.slice(2).filter((a) => a !== "serve"); spawn(program, args, { stdio: "inherit" });');
  const tries = [
    terminal(it, "", { env: { OPENCODE_SESSION_ID: it.sid } }), // as in every command of the model's
    terminal(it, "", { above: [program("opencode-pty"), helper] }), // or without that, but still below what runs them
    terminal(it, "", { above: [program("opencode"), helper, "serve"] }),
  ];
  for (const t of tries) { await t.pid(); assert.match(await t.says(), only); }
  const folder = terminal(it, "status", { more: ["/work/opencode-pty"] });
  await folder.pid();
  assert.match(await folder.says(), /^Remote control is off for this session/, "a folder may have any name");
  const plain = spawnSync(process.execPath, [BIN, "adapter", "opencode", it.sid], { encoding: "utf8", input: `${JSON.stringify({ text: "", server: process.pid })}\n`, env: { PATH: process.env.PATH, HOME: dir, SLASH_RC_HOME: d.dir } });
  assert.match(JSON.parse(plain.stdout).lines[0], only);
  assert.ok(!(await d.call("GET", "/local/status")).sessions.some((s) => s.sid === it.sid));
});

test("a terminal with a server of its own is told why it can't be shared", () => {
  assert.throws(() => OpenCode.find(1), /doesn't use the shared server/);
  assert.throws(() => OpenCode.find(undefined), /doesn't use the shared server/);
});

test("the code is drawn white on black, by itself where there isn't more room", async () => {
  const root = path.join(dir, "drawn"), here = path.join(root, "adapters", "opencode"), solid = path.join(root, "node_modules", "@opentui", "solid");
  for (const f of [here, solid]) fs.mkdirSync(f, { recursive: true });
  fs.copyFileSync(PLUGIN, path.join(here, "tui.mjs"));
  fs.writeFileSync(path.join(solid, "package.json"), '{ "type": "module", "exports": "./index.js" }');
  fs.writeFileSync(path.join(solid, "index.js"), "export const createElement = (kind) => ({ kind });\nexport const setProp = (e, k, v) => { e[k] = v; };\nexport const insert = (e, inside) => { e.inside = inside; };\n");
  const qr = Array(25).fill("▀▄".repeat(23)).join("\n");
  fs.symlinkSync(root, P.current);
  fs.writeFileSync(P.cmd, `#!/bin/sh\necho "$*" >"$0.args"\ncat >"$0.typed"\ncat <<'END'\n${JSON.stringify({ lines: ["It is on.", "Scan this."], qr })}\nEND\n`, { mode: 0o700 });
  const { default: plugin } = await import(path.join(here, "tui.mjs"));
  const type = async (width, height, { words = "", session = "ses_1" } = {}) => { // null: not typed, but called by something else
    const shown = [], at = context({ session, server: 1, width, height, show: (x) => shown.push(x) });
    plugin.setup(at);
    assert.equal(at.layers.length, 1, "one command, and nothing else");
    const [{ commands: [command] }] = at.layers;
    assert.deepEqual([command.slash.name, command.run(words)], ["slash-rc", undefined]);
    await (words === null ? sleep(100) : until(() => shown.length, "a dialog"));
    return shown;
  };
  const [{ drawn }] = await type(150, 50, { words: "confirm 123456" });
  assert.deepEqual(["args", "typed"].map((x) => fs.readFileSync(`${P.cmd}.${x}`, "utf8")), ["adapter opencode ses_1\n", '{"text":"confirm 123456","server":1}\n'], "everybody on the computer can see a program's arguments");
  assert.deepEqual(drawn.inside.map((e) => e.inside), ["slash-rc", qr, "It is on.", "Scan this.", "Enter closes this."]);
  const small = await type(80, 26);
  assert.deepEqual([small[0].drawn.inside, small[0].drawn.fg, small[0].drawn.bg], [qr, "#ffffff", "#000000"]);
  small[0].then();
  await until(() => small[1], "the words after it");
  assert.equal(small[1].alert, "It is on.\n\nScan this.\n\n/slash-rc pair shows a code again.");
  assert.match((await type(60, 20))[0].alert, /^The code doesn't fit into this window\. Make it larger and type \/slash-rc pair\.\n\nIt is on\./);
  assert.match((await type(150, 50, { session: "home" }))[0].alert, /^A session begins with your first message/);
  assert.deepEqual(await type(150, 50, { words: null }), []);
});

test("OpenCode can take slash-rc as a package, straight from its repository", () => {
  const { exports, files } = readJSON(path.join(ROOT, "package.json"));
  assert.equal(path.join(ROOT, exports["./tui"]), PLUGIN);
  for (const f of ["adapters", "bin", "lib", "web"]) assert.ok(files.includes(f), `it would be there without ${f}`);
});

test("installing: one link, which leads through ~/.slash-rc/current, and nothing left after uninstalling", () => {
  const home = path.join(dir, "home"), bin = path.join(home, "bin"), config = path.join(home, ".config", "opencode"), link = path.join(config, "plugins", "slash-rc");
  const cli = (what) => { const r = spawnSync(process.execPath, [BIN, what, "opencode"], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, SLASH_RC_HOME: path.join(home, ".slash-rc") } }); return { ...r, said: r.stdout + r.stderr }; };
  const version = (name, v) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho ${v}\n`, { mode: 0o755 });
  const there = () => fs.lstatSync(link, { throwIfNoEntry: false });
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, "opencode.jsonc"), "// mine\n{}\n");
  assert.match(cli("install").said, /wasn't found, so its version wasn't checked/);
  assert.match(cli("uninstall").said, /Took \/slash-rc out of OpenCode: ~\/\.config\/opencode\/plugins\/slash-rc is gone\./);
  assert.deepEqual(fs.readdirSync(config), ["opencode.jsonc"]);

  version("opencode", "1.4.2");
  const old = cli("install");
  assert.deepEqual([old.status, there()], [1, undefined]);
  assert.match(old.said, /This is OpenCode 1\.4\.2\. slash-rc needs OpenCode 2/);
  version("opencode2", "2.6.7"); // both are there
  assert.deepEqual(cli("install").said.split("\n").slice(0, 2), ["OpenCode has /slash-rc now: ~/.config/opencode/plugins/slash-rc, a link to ~/.slash-rc/current/adapters/opencode.", "Start OpenCode, send a first message, and type /slash-rc."]);
  assert.equal(cli("install").status, 0, "again does no harm");
  assert.equal(fs.realpathSync(link), path.join(ROOT, "adapters", "opencode"));
  assert.ok(fs.existsSync(path.join(link, "tui.js")));
  fs.writeFileSync(path.join(config, "plugins", "mine.js"), "");
  assert.equal(cli("uninstall").status, 0);
  assert.deepEqual(fs.readdirSync(path.join(config, "plugins")), ["mine.js"]);
  fs.mkdirSync(link);
  const other = cli("install");
  assert.deepEqual([other.status, /There is something else at ~\/\.config/.test(other.said)], [1, true]);
  assert.match(cli("uninstall").said, /Nothing was changed/);
  assert.ok(there().isDirectory());
  assert.equal(fs.readFileSync(path.join(config, "opencode.jsonc"), "utf8"), "// mine\n{}\n");
});
