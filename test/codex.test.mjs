// The adapter for Codex CLI, held to what a real one sent (test/support/codex.mjs): how its server's words become a conversation and
// prompts.
import "./support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { answer, ending, patch, prompt, record, refused, steps, typed } from "../adapters/codex/translate.mjs";
import { begun, CWD, ITEMS, REQUESTS } from "./support/codex.mjs";

// ---- words

test("only a line that begins with $slash-rc is for slash-rc", () => {
  for (const [line, rest] of [["$slash-rc", ""], ["$slash-rc cloud pair ", "cloud pair"], [" /slash-rc off", "off"], ["$slash-rc:slash-rc status", "status"], ["$slash-rc confirm 123 456", "confirm 123 456"]]) assert.equal(typed(line), rest, line);
  for (const line of ["what does $slash-rc do?", "$slash-rcs", "slash-rc off", "$slash-rc-old off", "", null]) assert.equal(typed(line), null, line);
});

test("Codex's items as records", () => {
  const as = (item, more) => { const { id, ts, ...rec } = record(item, { cwd: CWD, ...more }); assert.equal(id, item.id); assert.equal(Date.parse(ts), item.startedAtMs); return rec; };
  assert.deepEqual(as(ITEMS.typed), { kind: "user", text: "Run the tests", via: "terminal" });
  assert.deepEqual(as(ITEMS.phone), { kind: "user", text: "Also the linter", via: "phone", msg: "p5xgg95os4800000" });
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
  assert.equal(record(ITEMS.thought), null, "what the model thinks stays there");
  assert.equal(record({ type: "somethingNew", id: "x" }), null);
  const failed = ending({ id: "t1", status: "failed", completedAt: 1798322215, durationMs: 12, error: { message: '{"error":{"message":"the model is overloaded","type":"x"}}' } });
  assert.deepEqual(failed.map((r) => r.text || r.ms), ["Codex stopped: the model is overloaded", 12]);
  assert.equal(ending({ id: "t1", status: "interrupted" })[0].interrupted, true);
  assert.deepEqual([steps({ turnId: "t1", plan: [{ step: "Read", status: "completed" }, { step: "Fix", status: "inProgress" }, { step: "Run", status: "pending" }] })].map((r) => [r.summary, r.out]), [["1 of 3: Fix", "✔ Read\n→ Fix\n· Run"]]);
});

test("Codex's requests as prompts, and a phone's answers in its words", () => {
  const see = ([method, params], item) => prompt(method, params, { item, cwd: CWD });
  const say = ([method, params], how, choices) => answer(method, params, { how, choices });
  assert.deepEqual(see(REQUESTS.command, ITEMS.refused), { ask: "permission", tool: "exec_command", input: { command: "rm -rf build", description: "A clean start" }, cwd: CWD });
  assert.deepEqual(["allowed", "denied", "stopped"].map((how) => say(REQUESTS.command, how).decision), ["accept", "decline", "cancel"]);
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
  assert.deepEqual(say(REQUESTS.permissions, "denied"), { permissions: {}, scope: "turn" });

  assert.deepEqual(see(REQUESTS.mcp, ITEMS.noted), { ask: "permission", server: "notes", tool: "add_note", input: { text: "buy milk", tag: "home" }, rule: 'any call of add_note ("remember this choice for this session")' });
  assert.deepEqual(["allowed", "allowed-session", "denied", "stopped"].map((how) => say(REQUESTS.mcp, how)), [{ action: "accept", content: null }, { action: "accept", content: null, _meta: { persist: "session" } }, { action: "decline", content: null }, { action: "cancel", content: null }]);
  assert.deepEqual(see(REQUESTS.leave), { ask: "permission", server: "notes", tool: "request", input: { message: "Send the notes to the printer?" } });
  assert.match(see(REQUESTS.form).terminal, /the MCP server notes: Who is it for\?/);

  const { questions } = see(REQUESTS.question).input;
  assert.deepEqual(questions.map((q) => [q.question, q.options.length, q.other]), [["Which color do you want?", 2, true], ["How big?", 2, true]]);
  assert.deepEqual(say(REQUESTS.question, "answered", [{ picked: [1], other: "" }, { picked: [], other: "Medium" }]), { answers: { color: { answers: ["Blue"] }, size: { answers: ["None of the above", "user_note: Medium"] } } });
  assert.equal(prompt("account/chatgptAuthTokens/refresh", {}), null, "not for a person");
  assert.deepEqual([ITEMS.refused, ITEMS.failed, ITEMS.ran, { ...ITEMS.noted, status: "failed", error: { message: "user rejected MCP tool call" } }].map(refused), [true, false, false, true]);
});
