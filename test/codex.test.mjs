// The adapter for Codex CLI, held to what a real one sent (test/support/codex.mjs): how its server's words become a conversation and
// prompts, a shared session from the first line typed to the last, and what goes into Codex and out again.
import { Daemon, ROOT, sleep, tempDir, until } from "./support/daemon.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { AppServer } from "../adapters/codex/app-server.mjs";
import { Session, terminal } from "../adapters/codex/session.mjs";
import { answer, cut, ending, patch, permissions, prompt, record, refused, steps, thoughts, typed } from "../adapters/codex/translate.mjs";
import { describe } from "../web/plain.js";
import { begun, Codex, CWD, HELPER, ITEMS, kept, PHOTO, PLANNING, REQUESTS, shortened, SHOT, SID } from "./support/codex.mjs";
import { like, pictureId } from "./support/pictures.mjs";

const BIN = path.join(ROOT, "bin", "slash-rc.mjs"), HOOK = path.join(ROOT, "adapters", "codex", "hook.sh");
let d, p;
test.before(async () => { d = await Daemon.start(); p = await d.phone("iPhone"); });
test.after(() => d.stop());

// ---- words

test("only a line that begins with $slash-rc is for slash-rc", () => {
  for (const [line, rest] of [["$slash-rc", ""], ["$slash-rc cloud pair ", "cloud pair"], [" /slash-rc off", "off"], ["$slash-rc:slash-rc status", "status"], ["$slash-rc confirm 123 456", "confirm 123 456"]]) assert.equal(typed(line), rest, line);
  for (const line of ["what does $slash-rc do?", "$slash-rcs", "slash-rc off", "$slash-rc-old off", "", null]) assert.equal(typed(line), null, line);
});

test("Codex's items as records", () => {
  const as = (item, more) => { const { id, ts, ...rec } = record(item, { cwd: CWD, ...more }); assert.equal(id, item.id); assert.equal(Date.parse(ts), item.startedAtMs); return rec; };
  assert.deepEqual(as(ITEMS.typed), { kind: "user", text: "Run the tests", via: "terminal" });
  assert.deepEqual(as(ITEMS.phone), { kind: "user", text: "Also the linter", via: "phone", msg: "p5xgg95os4800000" });
  assert.deepEqual(as(ITEMS.shown), { kind: "user", text: "Like this", pictures: [{ path: "/home/ada/.slash-rc/pictures/atlas/k3J9xQ2mV7rT1bN5wY8z.png" }], via: "phone", msg: "q7yhh06pt5900000" });
  assert.deepEqual(as(ITEMS.reply), { kind: "assistant", text: "**All pass.**" });
  assert.deepEqual(as(ITEMS.ran), { kind: "tool", name: "exec_command", input: { command: "npm test", workdir: CWD }, state: "done", out: "ok 1\nok 2" });
  assert.equal(as(begun(ITEMS.ran), { over: false }).state, "running");
  assert.deepEqual([as(ITEMS.failed).state, as(ITEMS.failed).out], ["error", "no\n(exit code 3)"]);
  assert.equal(as(ITEMS.refused).state, "stopped");
  assert.deepEqual(as(ITEMS.added), { kind: "tool", name: "apply_patch", input: { patch: "*** Add File: note.txt\n+first line" }, state: "done", summary: "note.txt" });
  assert.equal(as(ITEMS.changed).input.patch, "*** Update File: note.txt\n@@ -1 +1 @@\n-first line\n+second line");
  assert.equal(patch([{ path: `${CWD}/a`, kind: { type: "delete" }, diff: "x\ny\n" }, { path: "/etc/b", kind: { type: "update", move_path: `${CWD}/c` }, diff: "@@ -1 +1 @@\n-1\n+2\n" }], CWD), "*** Delete File: a\n-x\n-y\n*** Update File: /etc/b\n*** Move to: c\n@@ -1 +1 @@\n-1\n+2");
  assert.deepEqual(as(ITEMS.noted), { kind: "tool", name: "mcp__notes__add_note", input: { text: "buy milk", tag: "home" }, state: "done", out: "noted: buy milk" });
  assert.deepEqual(as(ITEMS.helper), { kind: "note", text: "Subagent /root/writer: started" });
  assert.deepEqual(as(ITEMS.waited), { kind: "tool", name: "wait", input: {}, state: "done", summary: "subagents" });
  assert.equal(as(ITEMS.summary).kind, "note");
  assert.deepEqual(as(ITEMS.thought, { see: "summaries" }), { kind: "assistant", thought: true, text: "**Looking at the tests**\n\nI run them first." });
  const seen = (see) => ["twofold", "sealed", "blank", "raw"].map((x) => record(ITEMS[x], { see })?.text), both = "**First part**\n\nOne thing.\n\n**Second part**\n\nAnother.";
  assert.deepEqual([{ hide_agent_reasoning: false, show_raw_agent_reasoning: null }, { show_raw_agent_reasoning: true }, { hide_agent_reasoning: true, show_raw_agent_reasoning: true }].map(thoughts), ["summaries", "all", "none"]);
  assert.deepEqual(seen("summaries"), [both, undefined, undefined, undefined], "Codex's server sends the rest as well, but its terminal doesn't show it");
  assert.deepEqual(seen("all"), [`${both}\n\nAll of it, as it was thought.`, undefined, undefined, "I talk to myself."]);
  assert.deepEqual(seen("none").concat(seen()), Array(8).fill(undefined));
  assert.equal(record(ITEMS.twofold, { see: "all", over: false }), null, "nor half a thought");
  assert.equal(record({ type: "somethingNew", id: "x" }), null);
  const failed = ending({ id: "t1", status: "failed", completedAt: 1798322215, durationMs: 12, error: { message: '{"error":{"message":"the model is overloaded","type":"x"}}' } });
  assert.deepEqual(failed.map((r) => r.text || r.ms), ["Codex stopped: the model is overloaded", 12]);
  assert.equal(ending({ id: "t1", status: "interrupted" })[0].interrupted, true);
  assert.deepEqual([steps({ turnId: "t1", plan: [{ step: "Read", status: "completed" }, { step: "Fix", status: "inProgress" }, { step: "Run", status: "pending" }] })].map((r) => [r.summary, r.out]), [["1 of 3: Fix", "✔ Read\n→ Fix\n· Run"]]);
});

test("the pictures in Codex's items: those that its model looked at, and those that somebody pasted", () => {
  const as = (item, more) => { const { name, state, out, text, pictures } = record(item, { cwd: CWD, ...more }); return [name || text, state, out, pictures]; }, [one, two] = [SHOT, PHOTO].map((b) => ({ data: b.toString("base64") }));
  assert.deepEqual(as(ITEMS.looked), ["view_image", "done", undefined, [{ path: `${CWD}/shot.png` }]]);
  assert.deepEqual(as(ITEMS.snapped), ["mcp__camera__two_snaps", "done", "before and after", [one, two]]);
  assert.deepEqual(as(begun(ITEMS.snapped), { over: false }), ["mcp__camera__two_snaps", "running", "", undefined]);
  assert.deepEqual(as(ITEMS.reported), ["mcp__camera__report", "done", "The report is made\n[application/pdf]\nhttps://example.org/report.pdf", undefined]);
  const parts = [{ type: "inputText", text: "there" }, { type: "inputImage", imageUrl: `data:image/png;base64,${one.data}` }, { type: "inputImage", imageUrl: "https://example.org/a.png" }, { type: "inputImage", imageUrl: "data:image/svg+xml;base64,PHN2Zz4=" }];
  assert.deepEqual(as({ type: "dynamicToolCall", id: "c", tool: "look", arguments: {}, status: "completed", contentItems: parts }), ["look", "done", "there\n[image]\n[image]", [one]], "nothing is loaded from the web");

  // A long result comes without its middle. A picture in it is lost then, unless the session's file has it; its words are still words.
  const long = { ...ITEMS.snapped, result: { content: [{ type: "text", text: 'a "large" one\nand' }, { type: "image", data: "iVBORw0K".repeat(200), mimeType: "image/png" }, { type: "text", text: "at 390 px" }] } }, once = shortened(long, 300);
  assert.match(once.result.content[0].text, /^\{"content":\[.*…\d+ chars truncated….*\}$/s);
  assert.deepEqual(as(once).slice(1), ["done", 'a "large" one\nand\n[image]\nat 390 px', undefined]);
  assert.deepEqual(as(shortened(once, 280)).slice(1, 3), ["done", 'a "large" one\nand\n[image]\nat 390 px'], "cut once more, which is how Codex keeps it");
  assert.match(as(shortened(long, 90))[2], /^a \\"lar.*…\d+ chars truncated…/, "in the middle of a word");
  assert.deepEqual(as({ ...once, kept: [{ type: "input_text", text: "a large one" }, { type: "input_image", image_url: `data:image/png;base64,${one.data}` }] }).slice(1), ["done", "a large one", [one]]);
  const text = '{"content":[{"type":"text","text":"mine"}]}', mine = { ...ITEMS.snapped, result: { content: [{ type: "text", text }] } };
  assert.deepEqual([as(mine)[2], cut(mine), cut(once), cut({ ...once, kept: [] }), cut(begun(once)), cut(ITEMS.ran)], [text, false, true, false, false, false], "a tool may well return something like it");

  const [file, words] = ITEMS.pasted.content, said = (...content) => { const { text, pictures = [], via } = record({ ...ITEMS.pasted, content }); return [text, pictures.length, via]; }, mark = (text, ...marks) => ({ type: "text", text, text_elements: marks.map((placeholder) => ({ byteRange: { start: 0, end: 10 }, placeholder })) });
  assert.deepEqual([record(ITEMS.pasted).pictures, said(file, words)], [[{ path: `${CWD}/codex-clipboard-a1B2c3.png` }], ["Why is it blue?", 1, "terminal"]]);
  assert.deepEqual(said(file, mark("[Image #1]", "[Image #1]")), ["", 1, "terminal"], "nothing but a picture");
  assert.deepEqual(said(file, file, mark("[Image #1] [Image #2] Compare", "[Image #1]", "[Image #2]")), ["Compare", 2, "terminal"]);
  assert.deepEqual(said(file, mark("Why is [Image #1] blue?", "[Image #1]")), ["Why is [Image #1] blue?", 1, "terminal"], "there it means something");
  assert.deepEqual(said(mark("[Image #1] is what I typed")), ["[Image #1] is what I typed", 0, "terminal"]);
  assert.deepEqual(said({ type: "image", url: "https://example.org/a.png" }, mark("Look")), ["[image]\nLook", 0, "terminal"]);
  assert.deepEqual(said({ type: "image", fileId: "file_1" }, { type: "image", url: `data:image/png;base64,${one.data}` }), ["[image]", 1, "terminal"]);

  // One that Codex made is for the person: it takes the place of the step, and what the model had asked for isn't said below it.
  const drawn = (more, how) => { const { id, ...rec } = record({ ...ITEMS.drawn, ...more }, how); assert.equal(id, ITEMS.drawn.id); return rec; };
  assert.deepEqual(drawn(), { kind: "shown", ts: "2026-12-28T16:39:01.000Z", files: [{ path: `${CWD}/ig_0a1b2c3d.png` }] });
  assert.deepEqual(drawn({ savedPath: undefined, result: one.data }).files, [one]);
  assert.deepEqual([drawn({}, { over: false }), drawn({ status: "failed" }), drawn({ savedPath: undefined })].map((r) => [r.kind, r.state, r.input]), [["tool", "done"], ["tool", "error"], ["tool", "done"]].map((r) => [...r, { prompt: "A red and blue flag" }]));
  const limit = drawn({ status: "failed", failure: { type: "usageLimitExceeded", limitId: "x", resetsAt: null } });
  assert.deepEqual([limit.kind, limit.state, limit.out], ["tool", "error", "usage limit exceeded"]);
});

test("Codex's requests as prompts, and a phone's answers in its words", () => {
  const see = ([method, params], item) => prompt(method, params, { item, cwd: CWD });
  const say = ([method, params], how, choices) => answer(method, params, { how, choices });
  assert.deepEqual(see(REQUESTS.command, ITEMS.refused), { ask: "permission", tool: "exec_command", input: { command: "rm -rf build", description: "A clean start" }, cwd: CWD });
  assert.deepEqual(["allowed", "denied"].map((how) => say(REQUESTS.command, how).decision), ["accept", "cancel"], "a no that ends the turn");
  const runs = (command) => see([REQUESTS.command[0], { ...REQUESTS.command[1], command }]).input.command;
  assert.deepEqual(["/bin/sh -c 'ls'", "/opt/homebrew/bin/bash -lc 'ls'", "/bin/zsh -lc 'echo \"a b\"'"].map(runs), ["ls", "ls", 'echo "a b"'], "the shell around it is left out");
  for (const own of ["/tmp/x/sh -c 'ls'", "./sh -c 'ls'", "sh -c 'ls'", "/bin/../tmp/sh -c 'ls'", "/bin/sh -c 'ls' more"]) assert.equal(runs(own), own, "but not a program of the model's own with that name");
  // Codex's lasting choice, which writes a rule to a file, is never offered. One for the session is, in the terminal's words.
  const [method, params] = REQUESTS.command, lasts = { ...params, availableDecisions: ["accept", "acceptForSession", "cancel"] };
  assert.equal(see([method, lasts]).rule, `rm -rf build ("don't ask again for this command in this session")`);
  assert.equal(say([method, lasts], "allowed-session").decision, "acceptForSession");
  assert.equal(see(REQUESTS.more).input["extra permissions"], "network");
  assert.deepEqual(see([method, { ...lasts, command: null, networkApprovalContext: { host: "example.org", protocol: "https" } }], ITEMS.ran), { part: true, ask: "permission", tool: "network access", input: { url: "https://example.org", "asked by": "npm test", description: "A clean start" }, cwd: CWD, rule: 'any connection to example.org ("allow this host for this conversation")' });
  assert.deepEqual(see(REQUESTS.input).input, { input: "hello there\n", terminal: "80501", description: "Send input to an existing terminal." });
  assert.deepEqual(see(REQUESTS.change, ITEMS.changed), { ask: "permission", tool: "apply_patch", input: { patch: "*** Update File: note.txt\n@@ -1 +1 @@\n-first line\n+second line" }, cwd: CWD, rule: `any change to note.txt ("don't ask again for these files")` });
  assert.match(see(REQUESTS.change).terminal, /before this session was shared/, "never a change that can't be shown");

  const wants = "network; read `/work/shared`; write `/work/notes`";
  assert.deepEqual(see(REQUESTS.permissions), { ask: "permission", tool: "request_permissions", input: { "for the rest of this turn": wants, description: "To write the notes" }, cwd: CWD, rule: `${wants} ("grant these permissions for this session")` });
  assert.deepEqual(say(REQUESTS.permissions, "allowed"), { permissions: REQUESTS.permissions[1].permissions, scope: "turn" });
  assert.equal(say(REQUESTS.permissions, "allowed-session").scope, "session");
  assert.equal(say(REQUESTS.permissions, "denied"), null, "Codex has no such no here, so the turn is stopped");

  assert.deepEqual(see(REQUESTS.mcp, ITEMS.noted), { ask: "permission", server: "notes", tool: "add_note", input: { text: "buy milk", tag: "home" }, rule: 'any call of add_note ("remember this choice for this session")' });
  assert.deepEqual(["allowed", "allowed-session"].map((how) => say(REQUESTS.mcp, how)), [{ action: "accept", content: null }, { action: "accept", content: null, _meta: { persist: "session" } }]);
  assert.deepEqual(["t1", null].map((turnId) => say([REQUESTS.mcp[0], { ...REQUESTS.mcp[1], turnId }], "denied")), [null, { action: "cancel", content: null }], "nor here, unless there is no turn");
  assert.deepEqual(see(REQUESTS.leave), { ask: "permission", server: "notes", tool: "request", input: { message: "Send the notes to the printer?" } });
  assert.match(see(REQUESTS.form).terminal, /the MCP server notes: Who is it for\?/);

  const { questions } = see(REQUESTS.question).input;
  assert.deepEqual(questions.map((q) => [q.question, q.options.length, q.other]), [["Which color do you want?", 2, true], ["How big?", 2, true]]);
  assert.deepEqual(say(REQUESTS.question, "answered", [{ picked: [1], other: "" }, { picked: [], other: "Medium" }]), { answers: { color: { answers: ["Blue"] }, size: { answers: ["None of the above", "user_note: Medium"] } } });
  assert.equal(prompt("account/chatgptAuthTokens/refresh", {}), null, "not for a person");
  // On the phone each part has its label; the names of an MCP server's stay as they are.
  const net = { ...params, environmentId: "devbox", additionalPermissions: REQUESTS.more[1].additionalPermissions, networkApprovalContext: { host: "example.org", protocol: "https" } };
  const labels = (request, item) => { const { tool, input, server } = see(request, item), d = describe(tool, input, { id: "codex", who: "Codex", server }); return [...d.blocks, ...d.params.map((q) => (q.warn ? { label: `${q.label} (!)` } : q))].map((q) => q.label); };
  assert.deepEqual(labels(REQUESTS.command), ["Command", "Codex says"]);
  assert.deepEqual(labels([method, net], ITEMS.ran), ["Address", "Asked by", "Extra permissions (!)", "Codex says", "Environment"]);
  assert.deepEqual(labels(REQUESTS.input), ["Types into a running program", "Terminal", "Codex says"]);
  assert.deepEqual(labels([REQUESTS.change[0], { ...REQUESTS.change[1], grantRoot: "/work/notes", reason: "To write there" }], ITEMS.changed), ["Changes", "Also allows writing in (!)", "Codex says"]);
  assert.deepEqual(labels(REQUESTS.permissions), ["For the rest of this turn", "Codex says"]);
  assert.deepEqual(labels(REQUESTS.mcp, ITEMS.noted), ["text", "tag"]);
  assert.deepEqual([ITEMS.refused, ITEMS.failed, ITEMS.ran, { ...ITEMS.noted, status: "failed", error: { message: "user rejected MCP tool call" } }].map(refused), [true, false, false, true]);
  // Nothing that would be allowed goes unsaid: not what is only said the older way, and not a kind that is new to us.
  assert.equal(permissions({ network: { enabled: true }, fileSystem: { read: null, write: ["/work/notes"] } }), "network; write `/work/notes`");
  assert.equal(permissions({ fileSystem: { entries: [{ access: "execute", path: { type: "path", path: "/work/tools" } }, { access: "deny", path: { type: "glob_pattern", pattern: "**/*.key" } }] } }), "deny read glob `**/*.key`; execute `/work/tools`");
});

// ---- a shared session

const turn = (id, items, more) => ({ id, itemsView: "full", status: "completed", error: null, startedAt: 1798322210, completedAt: 1798322215, durationMs: 4200, items, ...more });
const BEFORE = [turn("t1", [ITEMS.typed, ITEMS.thought, ITEMS.ran, ITEMS.reply])];
const quick = { settle: 30, rejoin: 50, watch: 50 };

// A session in Codex's server, shared by somebody at the terminal and open on the phone.
async function shared(t, { codex: how = {}, ...more } = {}) {
  const home = tempDir("rc-codex-"), codex = Object.assign(await new Codex(home).up(), { turns: BEFORE }, how), over = [];
  const s = new Session({ sid: SID, version: "0.0.0", open: (o) => AppServer.open({ ...o, home }), line: { sock: d.sock, start: async () => {} }, times: quick, ended: () => over.push(true), ...more });
  t.after(async () => { s.end("the test is over"); await codex.down(); fs.rmSync(home, { recursive: true, force: true }); await until(() => !p.sessions.has(SID), "the end of it"); });
  await s.join();
  const said = await s.share.command("");
  s.watch();
  await until(() => p.sessions.has(SID), "the session on the phone");
  await p.open(SID);
  await until(() => p.records().length, "the conversation");
  return { codex, s, said, over };
}
const open = (what = () => true) => until(() => p.asks().find(what), "a prompt on the phone");
const closed = async (a) => { const r = await until(() => p.asks("done").find((x) => x.id === a.id && x.sure), "the prompt to close"); return r.by ? `${r.how} by ${r.by.name}` : r.how; };
const answered = (codex, id) => until(() => codex.answers.find((a) => a.id === id), "Codex to be answered").then((a) => a.result);
const state = (is) => until(() => p.sessions.get(SID)?.state === is, `the session to be ${is}`);
// told(): what the phone has been told since the last time, once the session has been at work and is idle: states, and notices. With false
// it needn't have been.
function ear() {
  let from = p.events.length;
  return async (worked = true) => {
    let is = "";
    if (worked) await until(() => p.events.slice(from).some(({ e, d }) => e === "session" && d.state === "working"), "it to be at work");
    await state("idle");
    await sleep(3 * quick.settle);
    const all = p.events.slice(from).flatMap(({ e, d: x }) => (e === "notice" ? [`"${x.what}"`] : e === "session" && x.state !== is ? [(is = x.state)] : []));
    from = p.events.length;
    return all.join(" ");
  };
}

test("a phone sees the conversation so far and follows it, and what it sends arrives once", async (t) => {
  const { codex, said } = await shared(t);
  assert.match(said.lines[0], /^Remote control is on for this session\. \$slash-rc off turns it off\.$/);
  assert.deepEqual(codex.called("initialize")[0].clientInfo, { name: "slash_rc", title: "slash-rc", version: "0.0.0" });
  assert.deepEqual([p.sessions.get(SID).title, p.sessions.get(SID).cwd], ["Fix the tests", CWD]);
  assert.deepEqual(p.records().map((r) => (r.thought ? "thought" : r.kind)), ["user", "thought", "assistant", "tool", "turn"], "in the order it began");

  await p.send("Also the linter");
  const [sent] = await until(() => codex.called("turn/start")[0] && codex.called("turn/start"), "the message");
  assert.deepEqual([sent.threadId, sent.input], [SID, [{ type: "text", text: "Also the linter" }]]);
  const lint = { ...ITEMS.ran, id: "exec-lint", command: "/bin/zsh -lc 'npm run lint'" }, reply = { ...ITEMS.reply, id: "msg_2", text: "Clean." };
  codex.begins({ ...ITEMS.phone, clientId: sent.clientUserMessageId });
  codex.starts(lint);
  await until(() => p.records("tool").at(-1).state === "running" && !p.records("msg").length, "the message in the conversation, and the call");
  assert.equal(p.records("user").filter((r) => r.text === "Also the linter").length, 1);
  await state("working");
  codex.prints(lint, "no ");
  codex.prints(lint, "errors\n");
  await until(() => p.records("tool").at(-1).out === "no errors", "output while it runs");
  await p.send("And push nothing");
  await until(() => codex.called("turn/start").length === 2, "a message during the turn");
  codex.finishes({ ...lint, aggregatedOutput: "no errors\n" });
  codex.starts(reply);
  codex.writes(reply, "Cle");
  await until(() => p.records("assistant").at(-1).text === "Cle", "the reply as it grows");
  codex.finishes(reply);
  codex.ends();
  await state("idle");
  assert.deepEqual(p.records().filter((r) => r.kind !== "msg").slice(-3).map((r) => [r.kind, r.text ?? r.ms ?? r.state]), [["tool", "done"], ["assistant", "Clean."], ["turn", 4200]]);

  // It is summing up, and takes no message now. Codex keeps it for later.
  codex.refuse["turn/start"] = "cannot steer a compact turn";
  codex.begins();
  codex.starts(ITEMS.summary);
  await until(() => p.records("msg").length === 1, "the message of before");
  await p.send("Then stop there");
  assert.equal((await until(() => codex.called("thread/queue/add")[0], "the queue")).input[0].text, "Then stop there");
  codex.finishes(ITEMS.summary);
  codex.ends();
  await until(() => p.records("note").length, "the note that it was summed up");
  await p.send("Nobody takes this");
  await until(() => p.records("msg").find((m) => m.text === "Nobody takes this")?.state === "failed", "to hear that it failed");
  codex.tell("thread/name/updated", { threadName: "Lint" });
  await until(() => p.sessions.get(SID).title === "Lint", "the new name");
});

test("pictures from a phone go into Codex as its own kind of picture, also when it queues them", async (t) => {
  const { codex } = await shared(t), ids = [pictureId(), pictureId()], file = (id) => ({ type: "localImage", path: path.join(d.dir, "pictures", SID, `${id}.png`) });
  assert.equal("pictures" in p.sessions.get(SID), false);
  for (const id of ids) await p.picture(like("image/png", 700), { id });
  await p.send("Like this", { pictures: [ids[0]] });
  const [sent] = await until(() => codex.called("turn/start")[0] && codex.called("turn/start"), "the message");
  assert.deepEqual(sent.input, [{ type: "text", text: "Like this" }, file(ids[0])]);
  assert.ok(fs.existsSync(sent.input[1].path));
  codex.begins({ ...ITEMS.shown, clientId: sent.clientUserMessageId, content: [ITEMS.shown.content[0], file(ids[0])] });
  const said = await until(() => p.records("user").find((r) => r.text === "Like this"), "the message in the conversation");
  assert.deepEqual([said.pictures, p.records("msg")], [[{ id: ids[0], type: "image/png" }], []]);
  codex.refuse["turn/start"] = "cannot steer a compact turn";
  codex.starts(ITEMS.summary);
  await p.send("", { pictures: [ids[1]] });
  assert.deepEqual((await until(() => codex.called("thread/queue/add")[0], "the queue")).input, [file(ids[1])]);
});

test("a phone sees what the model looks at, what somebody pastes and what Codex makes, as it was then", async (t) => {
  const dir = tempDir("rc-codex-"), at = (name) => path.join(dir, name), b64 = (b) => b.toString("base64"), long = new Date(ITEMS.typed.startedAtMs);
  for (const [name, bytes] of [["shot.png", SHOT], ["pasted.jpg", PHOTO], ["drawn.png", SHOT]]) { fs.writeFileSync(at(name), bytes); fs.utimesSync(at(name), long, long); }
  const looked = { ...ITEMS.looked, path: at("shot.png") }, pasted = { ...ITEMS.pasted, content: [{ type: "localImage", path: at("pasted.jpg") }, ITEMS.pasted.content[1]] }, drawn = { ...ITEMS.drawn, savedPath: at("drawn.png") };
  const { codex, s } = await shared(t, { codex: { turns: [turn("t1", [pasted, looked, ITEMS.snapped, drawn])] } });
  const rec = (id) => p.view.recs.get(id), shape = (list) => list?.map(({ name, type, w, h }) => [name, type, w, h]);
  const has = async (list, n) => Buffer.from((await p.link.request("GET", `/api/sessions/${SID}/picture`, { id: list[n].id, n: 0 })).data, "base64url");
  await until(() => rec(drawn.id)?.files?.[0].w && rec(looked.id).pictures?.[0].w, "what was there before");
  assert.deepEqual([rec(pasted.id).text, shape(rec(pasted.id).pictures), shape(rec(looked.id).pictures), shape(rec(ITEMS.snapped.id).pictures)],
    ["Why is it blue?", [[undefined, "image/jpeg", 40, 30]], [[undefined, "image/png", 32, 20]], [[undefined, "image/png", 32, 20], [undefined, "image/jpeg", 40, 30]]]);
  assert.deepEqual([rec(drawn.id).kind, shape(rec(drawn.id).files)], ["shown", [["drawn.png", "image/png", 32, 20]]]);

  // One that is used again: a phone gets what the model saw.
  codex.begins();
  fs.writeFileSync(at("shot.png"), SHOT);
  codex.does({ ...looked, id: "call_3", startedAtMs: Date.now() });
  await until(() => rec("call_3")?.pictures?.[0].w, "a look at it now");
  fs.writeFileSync(at("shot.png"), PHOTO);
  assert.equal(b64(await has(rec("call_3").pictures, 0)), b64(SHOT));
  codex.does({ ...drawn, id: "ig_2", startedAtMs: Date.now(), completedAtMs: Date.now(), savedPath: undefined, result: b64(PHOTO) });
  await until(() => rec("ig_2")?.kind === "shown", "a new one");
  assert.deepEqual(shape(rec("ig_2").files), [["picture.jpeg", "image/jpeg", 40, 30]]);
  codex.ends();
  await state("idle");
  // All of it is said again after a break, and none of it is another picture then.
  const all = () => p.records().filter((r) => r.kind !== "note").map((r) => [r.id, r.pictures, r.files]), was = all(), { socket } = s.share;
  socket.destroy();
  await until(() => s.share.socket && s.share.socket !== socket, "the line to be back");
  s.note("It is back");
  await until(() => p.records("note").length, "what came after it");
  assert.deepEqual(all(), was);
  assert.equal(b64(await has(rec("call_3").pictures, 0)), b64(SHOT));
});

test("what Codex's server cuts short, and a picture whose file has changed, come from the session's own file", async (t) => {
  const dir = tempDir("rc-codex-"), at = (name) => path.join(dir, name), as = (item, id) => ({ ...item, id }), shot = as({ ...ITEMS.looked, path: at("shot.png") }, "call_1"), gone = as({ ...ITEMS.looked, path: at("none.png") }, "call_2");
  fs.writeFileSync(at("shot.png"), PHOTO); // since then
  const [two, three, lost] = ["call_3", "call_4", "exec-5"].map((id) => as(ITEMS.snapped, id)), words = (text) => ({ ...as(ITEMS.noted, "call_6"), result: { content: [{ type: "text", text }] } });
  fs.writeFileSync(at("rollout.jsonl"), `{"type":"session_meta"}\n${kept(two)}{"half a line\n${kept(words("cut for the model"))}${kept(shot)}${kept(as(shot, "call_9"))}\n`);
  const { codex } = await shared(t, { codex: { file: at("rollout.jsonl"), turns: [turn("t1", [ITEMS.typed, shot, gone, shortened(two, 400), shortened(lost, 400), shortened(words("milk ".repeat(200)), 400)])] } });
  const rec = (id) => p.view.recs.get(id), shape = (id) => rec(id)?.pictures?.map(({ type, w, h }) => [type, w, h]), both = [["image/png", 32, 20], ["image/jpeg", 40, 30]];
  await until(() => shape("call_3")?.length === 2 && shape("call_1"), "what was there before");
  assert.deepEqual([shape("call_1"), shape("call_2"), shape("call_3"), rec("call_3").out], [[["image/png", 32, 20]], undefined, both, "before and after"]);
  assert.deepEqual([shape("exec-5"), rec("exec-5").out], [undefined, "[image]"], "a program of the model's called that one, and there it isn't");
  assert.match(rec("call_6").out, /^milk milk .*…\d+ chars truncated….* milk $/, "of words the server has more");
  // One that has just come is in the file a moment later.
  codex.begins();
  codex.does(shortened(three, 400));
  await until(() => rec("call_4")?.out === "[image]", "the step");
  fs.appendFileSync(at("rollout.jsonl"), kept(three));
  await until(() => shape("call_4")?.length === 2, "its pictures");
  assert.deepEqual([shape("call_4"), rec("call_4").out, rec("call_4").state], [both, "before and after", "done"]);
});

test("a prompt is open in both places: the first answer counts, and the phone hears whose it was", async (t) => {
  const { codex, s } = await shared(t);
  codex.begins();
  const ask = async (item, request) => { codex.starts(item); const id = codex.asks(request); return { id, a: await open() }; };
  const run = (id) => ({ ...ITEMS.refused, id, status: "completed" }), about = (id) => [REQUESTS.command[0], { ...REQUESTS.command[1], itemId: id }];

  let { id, a } = await ask(run("c1"), about("c1"));
  assert.deepEqual([a.tool, a.input.command, a.input.description, a.rule], ["exec_command", "rm -rf build", "A clean start", undefined]);
  await p.answer(a, { decision: "allow" });
  assert.deepEqual(await answered(codex, id), { decision: "accept" });
  codex.settles(id);
  codex.finishes(run("c1"));
  assert.equal(await closed(a), "allowed by iPhone");
  assert.equal(p.records("tool").at(-1).decided.how, "allowed");

  ({ id, a } = await ask(run("c3"), about("c3")));
  codex.settles(id); // yes at the terminal, and it runs
  assert.equal(await closed(a), "allowed-computer");
  ({ id, a } = await ask(run("c4"), about("c4")));
  codex.falls(id); // no
  assert.equal(await closed(a), "denied-computer");
  await state("idle");

  codex.begins();
  ({ id, a } = await ask(run("c5"), about("c5"))); // both, and the terminal was first
  await p.answer(a, { decision: "allow" });
  await answered(codex, id);
  codex.falls(id);
  assert.equal(await closed(a), "denied-computer");
  codex.begins();
  ({ id, a } = await ask(run("c2"), about("c2")));
  await p.answer(a, { decision: "deny" });
  await answered(codex, id);
  codex.settles(id);
  assert.equal(await closed(a), "allowed-computer", "and it runs");

  // Left to the computer, it isn't over: the phone hears what came of it there.
  const leave = async (n) => {
    ({ id, a } = await ask(run(n), about(n)));
    const { length } = codex.answers;
    await p.answer(a, { decision: "leave" });
    await state("computer");
    await sleep(50);
    assert.equal(codex.answers.length, length, "Codex hears nothing of it");
  };
  const became = (how) => until(() => p.view.recs.get(a.id).how === how, how);
  await leave("c6");
  codex.settles(id);
  codex.finishes(run("c6"));
  await became("allowed-computer");
  await state("working");
  await leave("c7");
  codex.falls(id);
  await became("denied-computer");
  await state("idle");
  const now = codex.begins();
  await leave("c8");
  codex.before["turn/interrupt"] = () => codex.falls();
  await p.post("interrupt"); // and nobody said no
  await became("stopped");
  await state("idle");
  assert.equal(codex.called("turn/interrupt")[0].turnId, now);
  codex.begins();

  ({ id, a } = await ask(ITEMS.changed, REQUESTS.change));
  await p.answer(a, { decision: "session" });
  assert.deepEqual(await answered(codex, id), { decision: "acceptForSession" });
  codex.settles(id);
  assert.equal(await closed(a), "allowed-session by iPhone");

  // What isn't about a call: nothing but its end shows that the terminal was first. So an answer that comes after that hasn't counted.
  for (const [request, said, how] of [[REQUESTS.permissions, { decision: "deny" }, "computer"], [REQUESTS.permissions, { decision: "allow" }, "computer"], [REQUESTS.question, { decision: "answer", choices: [{ picked: [0], other: "" }, { picked: [0], other: "" }] }, "answered-computer"]]) {
    const { length } = codex.answers, times = s.times;
    s.times = { ...times, settle: 5000 };
    id = codex.asks(request);
    a = await open();
    codex.settles(id);
    await until(() => [...s.asks.values()][0].timer, "its end there");
    await p.answer(a, said);
    assert.equal(await closed(a), how);
    s.times = times;
    assert.deepEqual([codex.answers.length, codex.called("turn/interrupt").length], [length, 1]);
  }

  // A subagent's prompt is for the person too. The rest of what it does isn't.
  codex.does(ITEMS.helper);
  codex.starts(run("h1"), { threadId: HELPER });
  id = codex.asks(about("h1"), { threadId: HELPER });
  a = await open();
  assert.equal(a.agent, "/root/writer");
  codex.settles(id, { threadId: HELPER });
  codex.finishes(run("h1"), { threadId: HELPER });
  assert.equal(await closed(a), "allowed-computer");
  assert.equal(p.records("tool").find((r) => r.id === "h1"), undefined);

  codex.asks(REQUESTS.form);
  await until(() => /^Codex asks in the terminal for .*Who is it for\?\nThat can only be answered there\.$/.test(p.records("note").at(-1).text), "the note");
  await sleep(50);
  assert.deepEqual([p.asks().length, codex.answers.length], [0, 4], "and it is left to the terminal");
  codex.ends();
  await state("idle");
});

test("Deny ends the turn that asked, as No does in the terminal, and what else it asked falls with it", async (t) => {
  const { codex } = await shared(t);
  const about = ([method, params], itemId) => [method, { ...params, itemId }], from = p.events.length;
  const shows = (id) => { const r = p.records("tool").find((x) => x.id === id); return `${r.state}, ${r.decided?.how} by ${r.decided?.by}`; };
  const deny = async () => { const a = await open(); await p.answer(a, { decision: "deny" }); return a; };
  const stops = () => codex.called("turn/interrupt");

  // For commands and changes Codex has a no that ends the turn.
  codex.begins(ITEMS.typed);
  const [first] = ["a1", "a2"].map((id) => { codex.starts({ ...ITEMS.refused, id }); return codex.asks(about(REQUESTS.command, id), { command: `make ${id}` }); });
  const [a, b] = [await open((x) => x.input.command === "make a1"), await open((x) => x.input.command === "make a2")];
  await p.answer(a, { decision: "deny" });
  assert.deepEqual(await answered(codex, first), { decision: "cancel" });
  codex.falls(first);
  assert.deepEqual([await closed(a), await closed(b)], ["denied by iPhone", "stopped"], "nobody at the computer said no to the other one");
  await state("idle");
  assert.equal(shows("a1"), "stopped, denied by iPhone");
  let id, c;
  const change = (n) => { codex.begins(); codex.starts({ ...ITEMS.changed, id: n }); id = codex.asks(about(REQUESTS.change, n)); };
  change("e1");
  c = await deny();
  assert.deepEqual(await answered(codex, id), { decision: "cancel" });
  codex.falls(id);
  assert.equal(await closed(c), "denied by iPhone");
  assert.equal(shows("e1"), "stopped, denied by iPhone");
  for (const [n, no, how] of [["e2", true, "denied-computer"], ["e3", false, "stopped"]]) { // No in the terminal, or Escape before it asks there
    await state("idle");
    change(n);
    c = await open();
    codex.falls(no ? id : undefined);
    assert.equal(await closed(c), how);
  }
  await state("idle");
  assert.equal(stops().length, 0);

  // After a no to a call of an MCP server, or to permissions, it would go on. So it gets none, and its turn is stopped.
  codex.before["turn/interrupt"] = () => codex.falls();
  for (const [request, item] of [[REQUESTS.mcp, { ...ITEMS.noted, id: "m1" }], [REQUESTS.permissions]]) {
    const now = codex.begins(), { length } = codex.answers;
    if (item) codex.starts(item);
    codex.asks(request);
    c = await deny();
    assert.equal(await closed(c), "denied by iPhone");
    await state("idle");
    assert.deepEqual([stops().at(-1), codex.answers.length], [{ threadId: SID, turnId: now }, length]);
    assert.equal(shows(item?.id || request[1].itemId), "stopped, denied by iPhone");
  }

  // A subagent's turn ends, and the main one goes on.
  const main = codex.begins(ITEMS.helper), its = { threadId: HELPER, turnId: "h1" };
  codex.starts({ ...ITEMS.refused, id: "b1" }, its);
  id = codex.asks(about(REQUESTS.command, "b1"), its);
  c = await deny();
  assert.deepEqual([c.agent, c.agentOnly, await answered(codex, id)], ["/root/writer", true, { decision: "cancel" }]);
  codex.falls(id, its);
  assert.equal(await closed(c), "denied by iPhone");
  const others = { threadId: "another", turnId: "h9" }, mine = { threadId: HELPER, turnId: "h2" };
  codex.before["turn/interrupt"] = () => codex.falls(undefined, mine);
  codex.starts({ ...ITEMS.noted, id: "b2" }, others);
  codex.starts({ ...ITEMS.noted, id: "b3" }, mine); // the same call as the other one's, which is over first
  codex.asks(REQUESTS.mcp, mine);
  await open();
  codex.finishes({ ...ITEMS.noted, id: "b2" }, others);
  c = await deny();
  assert.equal(await closed(c), "denied by iPhone");
  assert.deepEqual(stops().at(-1), mine);
  assert.deepEqual([codex.turn, p.sessions.get(SID).state], [main, "working"]);
  codex.ends();
  await state("idle");
  const told = p.events.slice(from).filter(({ e }) => e === "notice").map(({ d: x }) => x.what);
  assert.deepEqual(told.filter((what) => what !== "permission"), ["done"], "a no of one's own is no news");
});

test("questions and plans", async (t) => {
  const { codex } = await shared(t);
  codex.begins();
  let id = codex.asks(REQUESTS.question), a = await open();
  await p.answer(a, { choices: [{ picked: [1], other: "" }, { picked: [], other: "Medium" }] });
  assert.deepEqual((await answered(codex, id)).answers.color, { answers: ["Blue"] });
  codex.settles(id);
  assert.equal(await closed(a), "answered by iPhone");
  assert.match(p.records("tool").at(-1).out, /Blue\nMedium/);
  const secret = { id: "key", header: "Key", question: "What is the key?", isOther: false, isSecret: true, options: null };
  id = codex.asks([REQUESTS.question[0], { ...REQUESTS.question[1], itemId: "q0", questions: [secret, REQUESTS.question[1].questions[0]] }]);
  a = await open();
  await p.answer(a, { choices: [{ picked: [], other: "tr0ub4dor" }, { picked: [1], other: "" }] });
  assert.deepEqual((await answered(codex, id)).answers.key, { answers: ["user_note: tr0ub4dor"] });
  codex.settles(id);
  await closed(a);
  assert.match(p.records("tool").at(-1).out, /^•+\nBlue$/);
  assert.doesNotMatch(JSON.stringify(p.events), /tr0ub4dor/, "on no phone, not even the one that it came from");
  id = codex.asks([REQUESTS.question[0], { ...REQUESTS.question[1], itemId: "q2" }]);
  a = await open();
  codex.settles(id);
  assert.equal(await closed(a), "answered-computer");
  id = codex.asks([REQUESTS.question[0], { ...REQUESTS.question[1], itemId: "q3" }]);
  a = await open();
  codex.settles(id);
  codex.ends("interrupted"); // Escape
  assert.equal(await closed(a), "computer");
  assert.equal(p.records("tool").at(-1).state, "stopped");

  // Codex's terminal asks about a plan by itself. The phone can start it too, with what is set outside Plan mode.
  codex.tell("thread/settings/updated", { threadSettings: { collaborationMode: PLANNING } });
  const planned = async (n) => { const plan = { ...ITEMS.plan, id: `p${n}` }; codex.begins(); codex.does(plan); codex.ends(); return open((x) => x.ask === "plan"); };
  a = await planned(1);
  assert.match(a.input.plan, /step one/);
  await p.answer(a, { decision: "deny" });
  assert.equal(await closed(a), "denied by iPhone");
  assert.equal(codex.called("turn/start").length, 0);
  a = await planned(2);
  await p.answer(a, { decision: "allow" });
  const start = await until(() => codex.called("turn/start")[0], "the start");
  assert.deepEqual([start.input[0].text, start.collaborationMode], ["Implement the plan.", { mode: "default", settings: { model: "fake-code", reasoning_effort: "high", developer_instructions: null } }]);
  await until(() => /Esc there closes/.test(p.records("note").at(-1)?.text), "the note about the terminal's question");
  codex.begins({ ...ITEMS.phone, id: "u2", clientId: start.clientUserMessageId, content: [{ type: "text", text: "Implement the plan." }] });
  assert.equal(await closed(a), "allowed by iPhone");
  codex.ends();
  a = await planned(3);
  codex.begins({ ...ITEMS.typed, id: "u3", content: [{ type: "text", text: "Implement the plan." }] });
  assert.equal(await closed(a), "allowed-computer");
  codex.ends();
  a = await planned(4);
  await p.answer(a, { decision: "leave" });
  await state("computer");
  codex.begins({ ...ITEMS.typed, id: "u4" }); // something else than yes
  await until(() => p.view.recs.get(a.id).how === "computer", "the plan to be over");
  await state("working");
  codex.ends();
  await state("idle");
});

test("shared for the first time in Plan mode: a plan still starts with the person's own effort", async (t) => {
  const { codex } = await shared(t, { codex: { mode: PLANNING, effort: "low" } });
  codex.begins();
  codex.does(ITEMS.plan);
  codex.ends();
  await p.answer(await open(), { decision: "allow" });
  assert.equal((await until(() => codex.called("turn/start")[0], "the start")).collaborationMode.settings.reasoning_effort, "low");
});

test("Stop, and what no phone may do", async (t) => {
  const { codex } = await shared(t);
  const server = { ...ITEMS.ran, id: "server", command: "/bin/zsh -lc 'npm start'", processId: "7001" }, tool = (id) => p.records("tool").find((r) => r.id === id);
  codex.begins(ITEMS.typed);
  codex.starts(server); // it goes on after this turn
  codex.ends();
  await state("idle");
  const now = codex.begins();
  codex.starts(ITEMS.ran);
  codex.starts({ ...ITEMS.noted, id: "m1" });
  await state("working");
  codex.running = [server, ITEMS.ran];
  codex.before["turn/interrupt"] = () => codex.ends("interrupted"); // it answers when the turn is over
  codex.before["thread/backgroundTerminals/terminate"] = () => { codex.turn = now; codex.finishes({ ...ITEMS.ran, status: "failed", exitCode: -1 }); };
  await p.post("interrupt");
  assert.deepEqual(codex.called("turn/interrupt"), [{ threadId: SID, turnId: now }]);
  await state("idle");
  await until(() => tool(ITEMS.ran.id).state === "stopped", "the command to end with it");
  assert.deepEqual(codex.called("thread/backgroundTerminals/terminate"), [{ threadId: SID, processId: ITEMS.ran.processId }]);
  assert.deepEqual([tool("m1").state, tool("server").state, p.records("note").length], ["stopped", "running", 0]);
  assert.equal(p.records("turn").at(-1).interrupted, true);

  // Escape in the terminal leaves commands running, and so does a Codex that can't end them.
  codex.before = {};
  const leaves = /^Codex leaves this running in the background: npm (?:test|start)\n\/stop in the terminal ends it\.$/;
  codex.begins();
  codex.starts({ ...ITEMS.ran, id: "left-1" });
  codex.ends("interrupted");
  assert.match((await until(() => p.records("note")[0], "the note")).text, leaves);
  await state("idle");
  codex.refuse["thread/backgroundTerminals/list"] = "unknown method";
  codex.before["turn/interrupt"] = () => codex.ends("interrupted");
  codex.begins();
  codex.starts({ ...ITEMS.ran, id: "left-2" });
  await state("working");
  await p.post("interrupt");
  assert.match((await until(() => p.records("note")[1], "the second note")).text, leaves);
  assert.equal(codex.called("thread/backgroundTerminals/terminate").length, 1);
  await state("idle");
  for (const line of ["$slash-rc off", "/slash-rc confirm 123456"]) {
    await p.send(line);
    await until(() => p.records("msg").find((m) => m.text === line)?.state === "failed", "the message to be refused");
  }
  assert.match(p.records("note").at(-1).text, /\$slash-rc works only when it is typed at the computer/);
  assert.equal(codex.called("turn/start").length, 0);
  codex.tell("something/new", { item: null });
  codex.tell("item/started", { turnId: now });
  codex.begins({ ...ITEMS.typed, id: "after" });
  await until(() => p.records("user").find((r) => r.id === "after"), "the rest, after events that nobody knows");
});

test("turns that follow each other, are stopped or fail: the phone hears of an end once, and only if nothing follows", async (t) => {
  const { codex } = await shared(t), told = ear();
  let n = 0;
  const line = () => ({ ...ITEMS.typed, id: `line-${++n}` });

  codex.begins(line());
  codex.ends();
  codex.begins(line()); // it waited in the terminal, queued with Tab
  codex.ends();
  codex.begins(); // the same, and a hook takes its time with it
  await sleep(3 * quick.settle);
  codex.does(line());
  codex.ends();
  codex.begins(); // $slash-rc status in the queue: Codex makes a turn of that, which stays empty
  codex.ends();
  assert.equal(await told(), 'working "done" idle');

  codex.begins(line());
  await state("working");
  codex.ends("interrupted");
  assert.equal(await told(), "working idle", "nobody needs to hear that they stopped it");
  codex.begins(line());
  await state("working");
  codex.ends("interrupted");
  codex.begins(line()); // and a very short one right after it
  codex.ends();
  assert.equal(await told(), 'working "done" idle');

  const down = "unexpected status 503 Service Unavailable";
  codex.begins(line());
  codex.fails(down, "Reconnecting... 1/5");
  codex.starts(ITEMS.ran); // once is nothing to talk about
  assert.equal(p.records("note").length, 0);
  for (let i = 1; i <= 5; i++) codex.fails(down, `Reconnecting... ${i}/5`);
  codex.fails(down);
  codex.ends("failed", { message: down });
  assert.equal(await told(), 'working "failed" idle');
  assert.deepEqual(p.records("note").map((r) => r.text), [`Codex gets no answer from its model, and keeps trying: ${down}`, `Codex stopped: ${down}`]);
});

test("Stop as a turn ends counts for the one that waited behind it, and for nothing that comes later", async (t) => {
  const { codex } = await shared(t, { times: { ...quick, settle: 400 } });
  const line = (id) => ({ ...ITEMS.typed, id }), stops = () => codex.called("turn/interrupt").map((x) => x.turnId);
  const stopped = () => { codex.before["turn/interrupt"] = () => codex.ends("interrupted"); };
  stopped();
  codex.begins(line("a1"));
  await state("working");
  codex.ends();
  await p.post("interrupt"); // between the two
  const a = codex.begins(line("a2"));
  await until(() => stops().length === 1, "the second to be stopped");
  await state("idle");

  const b = codex.begins(line("b1"));
  await state("working");
  codex.refuse["turn/interrupt"] = "no active turn to interrupt"; // it ended while the Stop was on its way
  codex.before["turn/interrupt"] = () => { codex.refuse = {}; stopped(); codex.ends(); codex.begins(line("b2")); };
  const c = codex.coming();
  await p.post("interrupt");
  await until(() => stops().length === 3, "the second to be stopped again");
  assert.deepEqual(stops(), [a, b, c]);
  await state("idle");

  codex.begins(line("c1"));
  await state("working");
  codex.ends();
  await p.post("interrupt");
  await p.send("Go on with this"); // whoever sends that after a Stop wants it
  codex.begins({ ...ITEMS.phone, id: "c2" });
  await sleep(50);
  codex.ends();
  await state("idle");
  codex.begins(ITEMS.plan); // and a plan is turned down with Stop, a while before the next line
  codex.ends();
  await open();
  await p.post("interrupt");
  await sleep(500);
  codex.begins(line("d1"));
  await sleep(50);
  codex.ends();
  await state("idle");
  assert.equal(stops().length, 3);
});

test("Stop is for the main turn: its subagents go on, and what they ask stays open", async (t) => {
  const { codex } = await shared(t);
  const now = codex.begins(ITEMS.typed, ITEMS.helper), its = codex.helps("h1");
  codex.starts({ ...ITEMS.ran, id: "b1" }, its);
  const id = codex.asks([REQUESTS.command[0], { ...REQUESTS.command[1], itemId: "b1" }], its), theirs = await open((a) => a.agent);
  codex.starts(ITEMS.refused);
  codex.asks(REQUESTS.command);
  const own = await open((a) => !a.agent);
  codex.before["turn/interrupt"] = () => codex.falls();
  await p.post("interrupt");
  assert.equal(await closed(own), "stopped by iPhone");
  await until(() => p.records("turn").at(-1).interrupted, "the end of the turn");
  await sleep(3 * quick.settle);
  assert.deepEqual([p.sessions.get(SID).state, p.asks().map((a) => a.agent)], ["waiting", ["/root/writer"]]);
  assert.deepEqual([codex.called("turn/interrupt"), codex.answers], [[{ threadId: SID, turnId: now }], []]);

  await p.answer(theirs, { decision: "allow" });
  assert.deepEqual(await answered(codex, id), { decision: "accept" });
  codex.settles(id, its);
  codex.finishes({ ...ITEMS.ran, id: "b1" }, its);
  assert.equal(await closed(theirs), "allowed by iPhone");
  await state("idle");
});

test("a session is done when its subagents are; after a Stop nobody waits for them", async (t) => {
  const { codex } = await shared(t), told = ear(), over = (its) => codex.ends("completed", null, its);
  const line = (id) => ({ ...ITEMS.typed, id }), end = () => { const { interrupted, helpers } = p.records("turn").at(-1); return [interrupted, helpers]; };
  codex.begins(line("a"));
  const one = codex.helps("h1"), two = codex.helps("h2", "another");
  over(codex.helps("h3", "a third")); // before the main one, which is nothing special
  codex.ends();
  await until(() => end()[1], "the end of the main one");
  codex.begins(line("b")); // the person goes on in the meantime
  codex.ends();
  over(two);
  await sleep(3 * quick.settle);
  assert.deepEqual([p.sessions.get(SID).state, ...end()], ["working", undefined, true]);
  over(one);
  assert.equal(await told(), 'working "done" idle');
  assert.equal(p.records("turn").some((r) => r.helpers), false);

  codex.before["turn/interrupt"] = () => codex.falls();
  const turn3 = codex.begins(line("c")), three = codex.helps("h4");
  await state("working");
  await p.post("interrupt");
  assert.equal(await told(), "working idle");
  assert.deepEqual(end(), [true, true]);
  codex.helps("h9", "a subagent of that one", turn3);
  codex.begins(line("next"));
  codex.ends();
  assert.equal(await told(), 'working "done" idle', "without waiting for them");
  over(three);
  assert.equal(await told(false), "", "nothing more has to happen");
  assert.equal(p.records("turn").at(-2).helpers, true);

  const turn4 = codex.begins(line("d")), four = codex.helps("h5");
  codex.ends();
  await until(() => end()[1], "the end of the main one");
  await sleep(3 * quick.settle);
  await p.post("interrupt"); // when only it is at work
  assert.equal(await told(), "working idle");
  assert.equal(codex.called("turn/interrupt").length, 1);
  codex.begins(line("e"));
  codex.helps("h6", "elsewhere", "a turn of somebody else's");
  codex.helps("h7", "a subagent of the fourth", turn4);
  codex.ends();
  over(four);
  assert.equal(await told(), 'working "done" idle');

  codex.begins(line("f"));
  codex.helps("h8");
  codex.ends("failed", { message: "no such model" });
  assert.equal(await told(), 'working "failed" idle');
  assert.deepEqual(end(), [undefined, undefined], "nobody would take that back when they are done");
});

test("subagents that were open before the session was shared: the phone hears of them, too", async (t) => {
  const others = {
    [HELPER]: { id: "h1", rootTurnId: "t1", status: "inProgress", items: [begun(ITEMS.changed)] },
    rests: { id: "h0", rootTurnId: "t1", status: "completed", items: [] },
    else: { id: "o1", rootTurnId: "o1", status: "inProgress", items: [] },
  };
  const its = { threadId: HELPER, turnId: "h1" }, [method, params] = REQUESTS.change, what = { ...params, ...its };
  const how = { loaded: [SID, ...Object.keys(others), "brief"], others, refuse: { brief: "ephemeral threads do not support thread/turns/list" } };
  const from = p.events.length;
  for (const [status, then] of [["completed", "working"], ["interrupted", "idle"]]) {
    const { codex, s } = await shared(t, { codex: { ...how, open: new Map([[90, { method, ...what }]]), turns: [turn("t1", [ITEMS.typed, ITEMS.helper], { status })] } });
    const a = await open();
    assert.deepEqual([a.agent, a.input.patch.split("\n")[0]], ["/root/writer", "*** Update File: note.txt"]);
    assert.deepEqual(codex.called("thread/resume").map((x) => x.threadId).sort(), [SID, HELPER, "rests"].sort());
    codex.tell(method, what, { id: 90 }); // it says that again to whoever opens the session it is about
    await p.answer(a, { decision: "allow" });
    assert.deepEqual(await answered(codex, 90), { decision: "accept" });
    codex.settles(90, its);
    codex.finishes(ITEMS.changed, its);
    assert.equal(await closed(a), "allowed by iPhone");
    assert.equal(p.asks().length, 0);
    await state(then); // the main one's turn is over, and nobody waits if it was stopped
    codex.ends("completed", null, its);
    await state("idle");
    await sleep(3 * quick.settle);
    s.end("next");
    await until(() => !p.sessions.has(SID), "the end of it");
  }
  assert.deepEqual(p.events.slice(from).filter(({ e }) => e === "notice").map(({ d: x }) => x.what), ["permission", "done", "permission"]);
});

test("a message that Codex took and then didn't use: the phone hears that nobody got it", async (t) => {
  const { codex } = await shared(t);
  const is = (text, how) => until(() => p.records("msg").find((m) => m.text === text)?.state === how, `"${text}" to be ${how}`);
  const last = () => p.records("note").at(-1)?.text;
  codex.before["turn/interrupt"] = () => codex.ends("interrupted");
  codex.begins(ITEMS.typed);
  codex.starts(ITEMS.ran);
  await state("working");
  await p.send("Also the docs"); // it waits for the next step
  await is("Also the docs", "sent");
  await p.post("interrupt");
  await is("Also the docs", "failed");
  await state("idle");

  // While it sums up, Codex keeps messages in a queue. After a Stop they would wait there for the end of some later turn.
  codex.refuse["turn/start"] = "cannot steer a compact turn";
  codex.begins();
  codex.starts(ITEMS.summary);
  await state("working");
  await p.send("Then the tests");
  await is("Then the tests", "sent");
  await p.post("interrupt");
  await is("Then the tests", "failed");
  assert.match(codex.called("thread/queue/delete")[0].queuedSubmissionId, /^queued-/);
  await state("idle");

  // A hook of the person's own doesn't let it through, so the turn stays empty.
  codex.refuse = {};
  const notes = p.records("note").length;
  await p.send("Something forbidden");
  await is("Something forbidden", "sent");
  await state("working");
  codex.begins();
  codex.blocks("Not that word.");
  codex.ends();
  await is("Something forbidden", "failed");
  await state("idle");
  assert.equal(last(), "A hook in Codex didn't let that message through: Not that word.");
  codex.before["turn/start"] = () => { codex.begins(); codex.blocks("Nor that one."); codex.ends(); }; // all of it before Codex has answered
  await p.send("Forbidden again");
  await is("Forbidden again", "failed");
  assert.equal(last(), "A hook in Codex didn't let that message through: Nor that one.");
  codex.begins();
  codex.blocks("the QR code", "slash-rc"); // our own hook, which is nobody's business
  codex.ends();
  await sleep(3 * quick.settle);
  assert.equal(p.records("note").length, notes + 2);
  assert.equal(p.sessions.get(SID).state, "idle");
});

test("Codex's server and slash-rc's daemon may both go and come back", async (t) => {
  const { codex, over } = await shared(t);
  codex.begins({ ...ITEMS.typed, id: "u5" });
  codex.starts(ITEMS.refused);
  codex.asks(REQUESTS.command);
  const a = await open();
  await d.kill();
  await d.up();
  const again = await until(() => p.link.live && p.asks()[0], "the prompt again", 15e3);
  assert.notEqual(again.id, a.id, "a new one: an old answer can't be for it");
  assert.equal(p.records("user").filter((r) => r.id === "u5").length, 1);

  await codex.down();
  assert.equal(await closed(again), "computer");
  codex.turns = [...BEFORE, turn("t2", [{ ...ITEMS.typed, id: "u5" }], { status: "interrupted" })];
  await codex.up();
  await until(() => codex.called("thread/resume").length === 2, "it to join again");
  await state("idle");
  assert.equal(p.records("user").length, 2);
  await p.send("Go on");
  await until(() => codex.called("turn/start").length, "a message to the new one");
  assert.deepEqual(over, []);
});

test("what the model thinks comes between the steps where it was thought, and once", async (t) => {
  const { codex } = await shared(t);
  const now = (from = 0) => p.records().slice(from).map((r) => (r.thought ? r.text.split("\n")[0] : r.kind)), n = p.records().length;
  const user = { ...ITEMS.typed, id: "u5" }, ran = { ...ITEMS.ran, id: "c5" }, last = { ...ITEMS.thought, id: "rs_5", summary: ["**Nothing failed**"] };
  const items = [user, ITEMS.twofold, ran, ITEMS.sealed, ITEMS.blank, ITEMS.raw, last].map((item, i) => ({ ...item, startedAtMs: 1798322300000 + 100 * i, completedAtMs: 1798322300050 + 100 * i }));
  const id = codex.begins(...items); // and says nothing more
  const told = ear();
  codex.ends();
  assert.equal(await told(), 'working "done" idle', "a turn that ends with a thought is done like any other");
  const all = ["user", "**First part**", "tool", "**Nothing failed**", "turn"];
  assert.deepEqual(now(n), all);

  // The server starts again and the conversation is read once more: with the same thoughts, and one that nobody has heard of.
  await codex.down();
  codex.turns = [...BEFORE, turn(id, items), turn("t9", [{ ...ITEMS.typed, id: "u9" }, { ...ITEMS.thought, id: "rs_9", summary: ["**Meanwhile**"] }])];
  await codex.up();
  await until(() => now().includes("**Meanwhile**"), "what came meanwhile");
  await d.kill(); // and slash-rc's daemon
  await d.up();
  await until(() => p.link.live && p.records().length, "the phone to be back", 15e3);
  assert.deepEqual(now(n), [...all, "user", "**Meanwhile**", "turn"]);
});

test("who has Codex hide what its model thinks doesn't find it on the phone", async (t) => {
  const { codex } = await shared(t, { codex: { config: { hide_agent_reasoning: true, show_raw_agent_reasoning: true } } });
  codex.begins(ITEMS.twofold, { ...ITEMS.ran, id: "c5" }, ITEMS.raw);
  codex.ends();
  await until(() => p.records("turn").length === 2, "the end of it");
  assert.deepEqual(p.records().map((r) => r.kind), ["user", "assistant", "tool", "turn", "tool", "turn"]);
  assert.ok(!p.records().some((r) => r.thought));
});

test("shared in the middle of a turn: the phone knows for how long that has been running", async (t) => {
  const began = Math.floor(Date.now() / 1000) - 90;
  await shared(t, { codex: { turns: [...BEFORE, turn("t9", [{ ...ITEMS.typed, id: "u9" }], { status: "inProgress", startedAt: began, completedAt: null, durationMs: null })] } });
  await until(() => p.sessions.get(SID).state === "working", "the turn");
  const { turn: ms } = p.sessions.get(SID);
  assert.ok(ms >= 89e3 && ms < 120e3, `${ms} ms`);
});

test("a terminal that closes, a session that ends, and one that can't be joined", async (t) => {
  const box = spawn("sleep", ["60"], { stdio: "ignore" });
  const { codex, over } = await shared(t, { terminal: box.pid, codex: { turns: Array.from({ length: 120 }, (_, i) => turn(`t${i}`, [{ ...ITEMS.typed, id: `u${i}` }, { ...ITEMS.reply, id: `r${i}` }])) } });
  assert.equal(codex.called("thread/turns/list").length, 2, "older turns, as far as a phone sees them");
  assert.equal(p.records().at(-1).id, "turn-t119");
  box.kill();
  assert.match((await until(() => p.records("note").at(-1), "the note")).text, /^The terminal was closed\. The session goes on.*\n.*codex resume 01a2/);
  assert.deepEqual(over, []);
  codex.tell("thread/closed", {});
  await until(() => over.length && !p.sessions.has(SID), "the end");

  const home = tempDir("rc-codex-"), other = Object.assign(await new Codex(home).up(), { loaded: ["another"] });
  const join = (at) => new Session({ sid: SID, open: (o) => AppServer.open({ ...o, home: at }) }).join().then(() => "joined", (e) => (e.alone ? "alone" : e.message));
  assert.equal(await join(home), "alone", "it isn't in the server");
  assert.equal(await join(path.join(home, "nothing")), "alone", "there is no server");
  Object.assign(other, { loaded: [SID], refuse: { "thread/resume": "unknown field" } });
  assert.equal(await join(home), "unknown field");
  await until(() => !other.clients.size, "it to hang up");
  await other.down();
  fs.rmSync(home, { recursive: true, force: true });
});

// ---- what Codex starts

// In the background: Codex's stand-in is in this process, and has to go on.
const run = (file, args, { input = "", env = {} } = {}) => new Promise((resolve) => {
  const child = spawn(file, args, { env: { PATH: process.env.PATH, ...env }, stdio: ["pipe", "pipe", "pipe"] }), out = { stdout: "", stderr: "" };
  for (const k of ["stdout", "stderr"]) child[k].setEncoding("utf8").on("data", (s) => { out[k] += s; });
  child.on("close", (status) => resolve({ status, ...out }));
  child.stdin.on("error", () => {}).end(input);
});
const ps = (dir, table) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "ps"), `#!/bin/sh\ncat <<'E'\n${table}\nE\n`, { mode: 0o755 }); return `${dir}:${process.env.PATH}`; };
const said = (prompt, more) => JSON.stringify({ session_id: SID, turn_id: "00000000-0000-7000-8000-000000000001", transcript_path: null, cwd: CWD, hook_event_name: "UserPromptSubmit", model: "fake-code", permission_mode: "default", prompt, ...more });

test("the hook lets everything pass but $slash-rc, and says so if slash-rc can't start", async () => {
  const home = tempDir(), launcher = path.join(home, "slash-rc"), hook = path.join(home, "current", "adapters", "codex", "hook.sh");
  fs.symlinkSync(ROOT, path.join(home, "current"));
  fs.writeFileSync(launcher, "#!/bin/sh\nprintf '%s: ' \"$*\"; cat\n", { mode: 0o755 });
  for (const line of ["Run the tests", 'what is $slash-rc? "prompt":"$slash-rc off"', "", "slash-rc"]) assert.deepEqual(await run(hook, [], { input: said(line) }), { status: 0, stdout: "", stderr: "" }, line);
  for (const line of ["$slash-rc", "$slash-rc confirm 123456", "/slash-rc off", "$slash-rc:slash-rc"]) assert.equal((await run(hook, [], { input: said(line) })).stdout, `adapter codex hook: ${said(line)}\n`);
  fs.writeFileSync(launcher, "#!/bin/sh\nexit 127\n", { mode: 0o755 });
  const { status, stdout } = await run(hook, [], { input: said("$slash-rc") });
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(stdout), { decision: "block", reason: "slash-rc could not start. It needs Node 20 or later: https://nodejs.org" });
  fs.rmSync(home, { recursive: true, force: true });
});

test("the companion knows where the session is: in a workspace in the cloud there's no code, and somebody who is there from afar hears how far one reaches", async (t) => {
  const home = tempDir("rc-codex-"), codex = await new Codex(home).up(), away = await Daemon.start({ pairFrom: [] });
  t.after(async () => { await codex.down(); await away.stop(); fs.rmSync(home, { recursive: true, force: true }); });
  const env = { HOME: home, CODEX_HOME: home, PATH: ps(path.join(home, "bin"), `  ${process.pid}     1 null     codex`) };
  const type = async (line, vars) => { codex.typed(line); return JSON.parse((await run(process.execPath, [BIN, "adapter", "codex", "hook"], { input: said(line), env: { ...env, ...vars } })).stdout).systemMessage; };
  const none = await type("$slash-rc pair", { SLASH_RC_HOME: away.dir, CODESPACES: "true" });
  assert.match(none, /^There is no code for this\.\nA phone can't reach this session directly: it runs in the cloud/);
  assert.doesNotMatch(none, /[▀▄█]/);
  assert.match(await type("$slash-rc pair", { SLASH_RC_HOME: d.dir, SSH_CONNECTION: "8.8.8.8 50000 192.168.1.20 22" }), /\nIf your phone isn't on the same network as this computer, the code won't open there\./);
});

test("typed in a terminal, from the hook to the end of sharing; and nobody but a person can", async (t) => {
  const home = tempDir("rc-codex-"), codex = Object.assign(await new Codex(home).up(), { turns: BEFORE });
  t.after(async () => { await codex.down(); await d.call("POST", "/local/session/off", { sid: SID }).catch(() => {}); fs.rmSync(home, { recursive: true, force: true }); });
  const env = { HOME: home, CODEX_HOME: home, SLASH_RC_HOME: d.dir, PATH: ps(path.join(home, "bin"), `  ${process.pid}     1 null     codex`) };
  const send = async (line, more, vars) => { const { stdout } = await run(process.execPath, [BIN, "adapter", "codex", "hook"], { input: said(line, more), env: { ...env, ...vars } }); return stdout && JSON.parse(stdout); };
  const type = (line, more, vars) => { codex.typed(line, { picked: line === "$slash-rc" }); return send(line, more, vars); };
  const later = { turn_id: "ffffffff-0000-7000-8000-000000000001" }, nobody = /nobody typed that in a Codex terminal/;

  codex.typed("Hello", { sid: HELPER });
  assert.match((await send("$slash-rc status")).systemMessage, /Remote control is off/, "a history that doesn't know this session: any key has to do");
  assert.equal(await type("Run the tests"), "");
  assert.equal(await send("$slash-rc", { agent_id: HELPER }), "", "a subagent's task");
  assert.match((await send("$slash-rc", {}, { CODEX_THREAD_ID: SID })).reason, /only a person can type \$slash-rc/);
  await type("$slash-rc status");
  codex.typed("$slash-rc", { sid: HELPER });
  setTimeout(() => codex.typed("$slash-rc slack status"), 600);
  const [queued, early, slow] = await Promise.all([send("$slash-rc"), send("$slash-rc status", later), send("$slash-rc slack status")]);
  assert.match(queued.systemMessage, nobody, "from codex queue, right after a key was pressed");
  assert.match(early.systemMessage, nobody, "typed long before");
  assert.match(slow.systemMessage, /Remote control is off/, "written down a moment later");
  const own = { PATH: ps(path.join(home, "own"), "  100     1 ??       codex\n  101   100 zero     codex") };
  assert.match((await type("$slash-rc status", {}, own)).systemMessage, nobody, "in a terminal that Codex itself opened");
  codex.history = "none"; // the person wants none kept
  assert.match((await send("$slash-rc cloud status")).systemMessage, /Remote control is off/, "any key has to do then too");
  assert.match((await send("$slash-rc", later)).systemMessage, nobody, "long after the last one");
  codex.history = "save-all";
  assert.match((await type("$slash-rc", { turn_id: "4711" })).systemMessage, /doesn't know its way around this version of Codex/);
  assert.equal(p.sessions.has(SID), false);

  assert.match((await type("$slash-rc pair")).systemMessage, /[▀▄█]{8}/);
  const on = await type("$slash-rc");
  assert.deepEqual([on.decision, on.reason], ["block", "That was for slash-rc. Codex's model didn't get it."]);
  assert.match(on.systemMessage, /^Remote control is on for this session\. \$slash-rc off turns it off\./);
  await until(() => p.sessions.has(SID), "the session on the phone");
  await p.open(SID);
  await until(() => p.records().length === 5, "the conversation");
  await until(() => codex.clients.size === 1, "one companion");

  // During a turn "block" would end it, so the line goes on, with a word to the model.
  const turn_id = codex.begins({ ...ITEMS.typed, id: "u9" });
  codex.turns = [...BEFORE, turn(turn_id, [{ ...ITEMS.typed, id: "u9" }], { status: "inProgress" })];
  const during = await type("$slash-rc status", { turn_id });
  assert.equal(during.decision, undefined);
  assert.match(during.systemMessage, /Remote control is on for this session/);
  assert.match(during.hookSpecificOutput.additionalContext, /isn't for you/);
  assert.doesNotMatch(during.hookSpecificOutput.additionalContext, /http/);
  assert.equal((await type("$slash-rc confirm 123456", { turn_id })).decision, "block", "the model never gets the number");

  assert.match((await type("$slash-rc off", { turn_id })).systemMessage, /Remote control is off/);
  await until(() => !p.sessions.has(SID) && !codex.clients.size, "the companion to leave");
  await codex.down();
  const all = (lines, re) => lines.map(async (line) => assert.match((await type(line)).systemMessage, re, line));
  await Promise.all([
    ...all(["$slash-rc", "$slash-rc slack", "$slash-rc cloud pair", "$slash-rc on off"], /can't share this session: Codex runs it on its own.*--no-daemon, --remote.*codex resume 01a2/s),
    ...all(["$slash-rc status", "$slash-rc cloud off"], /Remote control is off for this session/),
    ...all(["$slash-rc mine nobody", "$slash-rc guest nobody"], /No phone here has that name or id\./),
  ]);
});

test("the terminal somebody typed in: not one that Codex opened, and no guess if the computer doesn't say", () => {
  const dir = tempDir(), was = process.env.PATH;
  const look = (table) => { process.env.PATH = ps(dir, table); try { return terminal(); } finally { process.env.PATH = was; } };
  const own = ["  100     1 ??       /opt/codex/bin/codex", "  101   100 zero     /bin/zsh", "  102   101 zero     codex", "  103     1 null     vim"];
  assert.equal(look(own.join("\n")), null);
  assert.deepEqual(look([...own, "  200    50 null     /opt/codex/bin/codex"].join("\n")), { pid: 200, read: fs.statSync("/dev/null").atimeMs });
  assert.equal(look("  200    50 nowhere  codex"), undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- into Codex, and out again

test("installing adds three entries and a skill, and uninstalling leaves what was there before", () => {
  const home = tempDir(), at = (...f) => path.join(home, ".codex", ...f), read = (f) => fs.readFileSync(at(f), "utf8");
  const env = { PATH: process.env.PATH, HOME: home, SLASH_RC_HOME: path.join(home, ".slash-rc") };
  const cli = (...args) => spawnSync(process.execPath, [BIN, ...args, "codex"], { encoding: "utf8", env });
  assert.match(cli("install").stdout, /There is no ~\/\.codex yet\. Start Codex once/);
  fs.mkdirSync(at());

  const first = cli("install");
  assert.match(first.stdout, /\$slash-rc is in Codex CLI now:.*It asks once whether you trust the new hooks.*In the ChatGPT app/s);
  assert.equal(cli("install").status, 0);
  const all = JSON.parse(read("hooks.json")).hooks, hook = "~/.slash-rc/current/adapters/codex/hook.sh", phone = (statusMessage) => [{ hooks: [{ type: "command", command: `test ! -d ~/.slash-rc/codex-app || ${hook}`, timeout: 3700, statusMessage }] }];
  assert.deepEqual(all, { // twice, and each is there once
    UserPromptSubmit: [{ hooks: [{ type: "command", command: `test ! -x ${hook} || ${hook}`, timeout: 30, statusMessage: "slash-rc" }] }], // word for word as before: people have trusted it
    PreToolUse: phone("slash-rc: Stop, and questions, on your phone"),
    PermissionRequest: phone("slash-rc: asking on your phone"),
  });
  // The two for the app start nothing at all while no session is shared from there, also where slash-rc is gone.
  for (const f of [home, path.join(home, "elsewhere")]) assert.deepEqual(["PreToolUse", "PermissionRequest"].map((e) => { const { status, stdout, stderr } = spawnSync("/bin/sh", ["-c", all[e][0].hooks[0].command], { encoding: "utf8", input: "{}", env: { PATH: "/none", HOME: f } }); return [status, stdout, stderr]; }), [[0, "", ""], [0, "", ""]]);
  // As Codex runs it; CODEX_CI, so that it answers at once.
  const works = () => assert.match(spawnSync("/bin/sh", ["-c", JSON.parse(read("hooks.json")).hooks.UserPromptSubmit.at(-1).hooks[0].command], { encoding: "utf8", input: said("$slash-rc"), env: { ...env, CODEX_CI: "1" } }).stdout, /only a person can type/);
  works();
  assert.ok(fs.lstatSync(at("skills", "slash-rc", "SKILL.md")).isFile());
  assert.match(cli("uninstall").stdout, /taken out of Codex CLI/);
  assert.deepEqual(fs.readdirSync(at()), []);
  assert.match(cli("uninstall").stdout, /wasn't in Codex CLI/);
  env.SLASH_RC_HOME = path.join(home, "it's my state");
  cli("install");
  works();
  cli("uninstall");
  env.SLASH_RC_HOME = path.join(home, ".slash-rc");

  // With hooks and settings of the person's own, and what Codex writes when somebody trusts a hook.
  const mine = { hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "~/log.sh" }] }], PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "~/look.sh" }] }], Stop: [{ hooks: [{ type: "command", command: "~/done.sh" }] }] } };
  const trust = (n, event = "user_prompt_submit") => `\n[hooks.state."${at("hooks.json")}:${event}:${n}:0"]\ntrusted_hash = "sha256:${n}"\n`;
  const config = `model = "fake-code"\n\n[hooks.state]\n${trust(0)}\n[tui]\ntheme = "x"\n`;
  fs.writeFileSync(at("hooks.json"), JSON.stringify(mine, null, "\t"), { mode: 0o644 });
  fs.writeFileSync(at("config.toml"), config);
  cli("install");
  for (const event of ["UserPromptSubmit", "PreToolUse"]) assert.deepEqual(JSON.parse(read("hooks.json")).hooks[event][0], mine.hooks[event][0]);
  fs.writeFileSync(at("config.toml"), config.replace("\n[tui]", `${trust(1)}${trust(1, "pre_tool_use")}${trust(0, "permission_request")}\n[tui]`));
  assert.match(cli("uninstall").stdout, /its entries, and in config\.toml that you trusted them/);
  assert.equal(read("hooks.json"), JSON.stringify(mine, null, "\t"));
  assert.equal(fs.statSync(at("hooks.json")).mode & 0o777, 0o644);
  assert.equal(read("config.toml"), config);

  // Somebody who has it from before the app had anything of it: the entry that they trust stays, and the others come to it.
  const before = { hooks: { UserPromptSubmit: [...mine.hooks.UserPromptSubmit, all.UserPromptSubmit[0]] } };
  fs.writeFileSync(at("hooks.json"), JSON.stringify(before));
  assert.match(cli("install").stdout, /one each under PreToolUse and PermissionRequest/);
  assert.deepEqual(JSON.parse(read("hooks.json")).hooks, { ...before.hooks, PreToolUse: all.PreToolUse, PermissionRequest: all.PermissionRequest });
  assert.match(cli("uninstall").stdout, /its entries\n/);
  assert.deepEqual(JSON.parse(read("hooks.json")), { hooks: { UserPromptSubmit: mine.hooks.UserPromptSubmit } });

  fs.writeFileSync(at("hooks.json"), '{"hooks": [oops');
  const broken = cli("install");
  assert.equal(broken.status, 1);
  assert.match(broken.stdout + broken.stderr, /nothing was changed/);
  assert.equal(read("hooks.json"), '{"hooks": [oops');
  fs.rmSync(at("hooks.json"));
  fs.writeFileSync(at("config.toml"), '[plugins."slash-rc@slash-rc"]\nenabled = true\n');
  assert.match(cli("install").stdout, /as a plugin already/);
  assert.equal(fs.existsSync(at("hooks.json")), false);
  fs.rmSync(home, { recursive: true, force: true });
});

test("the plugin for Codex: this version, its own hook and skill, and nothing of Claude Code's", () => {
  const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8")), plugin = read(".codex-plugin/plugin.json");
  assert.equal(plugin.version, read("package.json").version);
  const { hooks } = read(plugin.hooks);
  assert.deepEqual(Object.entries(hooks).map(([event, groups]) => [event, groups.map((g) => g.hooks.map((h) => h.command.replace("$PLUGIN_ROOT", ROOT)))]), [["UserPromptSubmit", [[`"${HOOK}"`]]], ...["PreToolUse", "PermissionRequest"].map((event) => [event, [[`test ! -d ~/.slash-rc/codex-app || "${HOOK}"`]]])]);
  assert.ok(fs.statSync(HOOK).mode & 0o100, "it can be started");
  const skill = path.join(ROOT, plugin.skills, "slash-rc");
  assert.match(fs.readFileSync(path.join(skill, "SKILL.md"), "utf8"), /^---\nname: slash-rc\ndescription: /);
  assert.match(fs.readFileSync(path.join(skill, "agents", "openai.yaml"), "utf8"), /allow_implicit_invocation: false/);
});
