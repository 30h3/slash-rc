// The adapter for GitHub Copilot CLI, without Copilot: recordings of what it sends, and a stand-in that takes what it is told.
import { tempDir } from "./support/daemon.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { filled, form, permission, plan } from "../adapters/copilot/prompts.mjs";
import { Conversation } from "../adapters/copilot/records.mjs";
import { describe } from "../web/plain.js";
import * as rec from "./support/copilot/recordings.mjs";

// ---- the conversation

const read = (...events) => {
  const heard = [], talk = new Conversation({ put: (r) => heard.push(r), turn: (is) => heard.push(is) });
  for (const e of events.flat()) talk.take(e);
  return { talk, heard, recs: talk.records };
};
const brief = (recs) => recs.map((r) => [r.kind, r.state || r.via || (r.interrupted ? "interrupted" : ""), r.text ?? r.out ?? ""].filter(Boolean).join(" · "));

test("a turn as records: the messages, what each call came to, and the end", () => {
  const { talk, heard, recs } = read(rec.turn);
  assert.deepEqual(brief(recs), [
    "user · terminal · Say charts instead of maps",
    "assistant · I will look at it.",
    "tool · done · # Atlas\n\nMaps of the world.",
    "tool · error · ls: /nothing-here: No such file or directory\nexit code 1",
    "tool · done · --- a/work/atlas/README.md\n+++ b/work/atlas/README.md\n@@ -1,4 +1,4 @@\n # Atlas\n \n-Maps of the world.\n+Charts of the world.",
    "assistant · Done: it says charts now.",
    "turn",
  ]);
  assert.deepEqual(heard.filter((x) => typeof x === "string"), ["began", "done"]);
  assert.equal(talk.working, false);
  const growing = heard.filter((r) => r.id === "m2").map((r) => r.text);
  assert.deepEqual(growing, ["I will ", "I will look at it."], "a reply grows, a few times a second at most, under one id");
});

test("the history gives the same conversation as following it", () => {
  for (const [name, events] of Object.entries({ turn: rec.turn, busy: rec.busy, agent: rec.agent })) {
    const live = read(events), late = read(rec.kept(events));
    late.talk.finish();
    const same = (recs) => recs.map(({ ms, ts, ...r }) => r);
    assert.deepEqual(same(late.talk.records), same(live.recs), name);
  }
});

test("a phone's messages are marked, also in the history; what the background starts is a turn of its own", () => {
  const { recs } = read(rec.busy);
  assert.deepEqual(brief(recs), [
    "user · terminal · Run the tests",
    "tool · done · <command with shellId: 0 moved to background for a new user message. It is still running.>",
    "user · phone · And the README?",
    "assistant · That too.",
    "turn",
    "user · phone · Thanks",
    "assistant · You're welcome.",
    "turn",
    "assistant · The tests pass.",
    "turn",
  ]);
  assert.deepEqual(recs.filter((r) => r.via === "phone").map((r) => r.msg), ["msg-1", "msg-2"]);
});

test("a stop keeps what was written, and ends what ran", () => {
  const { heard, recs } = read(rec.stopped);
  assert.deepEqual(brief(recs), ["user · terminal · Count to a hundred", "tool · stopped", "assistant · One, two, three", "turn · interrupted"]);
  assert.equal(heard.at(-1), "stopped");
  assert.equal(heard.filter((x) => x === "stopped").length, 1);
});

test("a subagent's own work stays out", () => {
  const { talk, recs } = read(rec.agent);
  assert.deepEqual(brief(recs), ["user · terminal · Have somebody look around", "tool · done · Prompt to general-purpose agent (agent-1):\nLook around", "assistant · It works on it.", "turn"]);
  assert.equal(talk.agents.get("agent-1"), "looker");
});

test("the rest of what a session can have in it", () => {
  const { ev } = rec;
  const { heard, recs } = read(
    ev("tool.user_requested", { toolCallId: "u1", toolName: "local_shell", arguments: { command: "git status --short", description: "Execute shell command: git status --short" } }),
    ev("tool.execution_complete", { toolCallId: "u1", success: true, isUserRequested: true, shellExecution: { exitCode: 0 }, result: { content: "?? a.txt" } }),
    ev("user.message", { content: "Go on", messageId: "m1", delivery: "idle" }),
    ev("user.message", { content: "The text of a skill", messageId: "m2", source: "skill-maps" }),
    ev("tool.execution_start", { toolCallId: "p1", toolName: "apply_patch", arguments: "*** Begin Patch\n*** Update File: /work/atlas/a.txt\n@@\n-a\n+b\n*** Add File: /work/atlas/b.txt\n+b\n*** End Patch" }),
    ev("tool.execution_complete", { toolCallId: "p1", success: false, error: { message: "The user rejected this tool call. User feedback: Denied.", code: "denied" } }),
    ev("tool.execution_start", { toolCallId: "q1", toolName: "ask_user", arguments: rec.question }),
    ev("session.compaction_complete", { success: true }),
    ev("session.error", { errorType: "query", message: "400 the model is away", statusCode: 400 }),
    ev("assistant.idle"),
    ev("session.info", { infoType: "fork", message: 'Forked this session into "Go on (fork)" (cop-2).' }),
    ev("something.new", { of: "a later version" }),
  );
  assert.deepEqual(brief(recs), [
    "user · terminal · !git status --short",
    "tool · done · ?? a.txt",
    "user · terminal · Go on",
    "tool · error · The user rejected this tool call. User feedback: Denied.",
    "tool · running",
    "note · Copilot summarized the conversation so far, to make room.",
    "note · 400 the model is away",
    "turn",
    'note · Forked this session into "Go on (fork)" (cop-2). The terminal is in the new one now. This phone stays with this one, which goes on.',
  ]);
  assert.equal(recs[0].command, true);
  assert.deepEqual(recs.filter((r) => r.kind === "tool").map((r) => r.summary), [undefined, "/work/atlas/a.txt, /work/atlas/b.txt", "Which color?"]);
  assert.deepEqual(heard.filter((x) => typeof x === "string"), ["began", "failed"]);
});

test("a long conversation is cut to what a phone gets and one message can hold", () => {
  const { ev } = rec, long = [];
  for (let i = 0; i < 700; i++) long.push(ev("assistant.message", { messageId: `x${i}`, content: `${i} ${"é".repeat(9000)}` }));
  const { recs } = read(long);
  assert.ok(recs.length > 100 && recs.length <= 500, String(recs.length));
  assert.ok(Buffer.byteLength(JSON.stringify(recs)) < 3.2e6);
  assert.equal(recs.at(-1).id, "x699");
});

// ---- prompts

// As the phone lays it out: every label with its text.
const card = (event, call) => {
  const { tool, server = "", input, session, cwd } = permission(event, call, "/work/atlas"), d = describe(tool, input, { who: "Copilot", server });
  return { for: `${d.tool}${server ? ` from ${server}` : ""}`, ...Object.fromEntries([...d.blocks, ...d.params].map((b) => [b.label, b.text])), session: session?.rule, result: session?.result, cwd };
};

test("a permission prompt shows what the request carries, and offers for the session what Copilot offers", () => {
  const { prompts } = rec, bash = (command) => ({ name: "bash", args: { command, description: "What the model says", timeout: 5000 } });
  assert.deepEqual(card(prompts.command, bash("mkdir maps")), {
    for: "bash", Command: "mkdir maps && touch maps/a", "Copilot's description": "Make a place for them", "Time limit": "5 seconds", cwd: "/work/atlas",
    session: "`mkdir` and `touch` (including after resume)", result: { kind: "approve-for-session", approval: { kind: "commands", commandIdentifiers: ["mkdir", "touch"] } },
  });
  assert.equal(card(prompts.redirect).session, undefined, "Copilot offers nothing for this one");
  assert.deepEqual(card(prompts.url), {
    for: "bash", Command: "curl -sS http://192.0.2.1/x", "Copilot's description": "Fetch it", Address: "http://192.0.2.1/x", "Asks to": "access this URL", cwd: "/work/atlas",
    session: 'all URLs from "http://192.0.2.1" (including after resume)', result: { kind: "approve-for-session", domain: "http://192.0.2.1" },
  });
  assert.equal(card({ promptRequest: { ...prompts.url.promptRequest, url: "data:text/plain,x" } }).session, undefined, "an address of no site");
  assert.deepEqual(card(prompts.read, { name: "view", args: { path: "/work/other/a.txt" } }), {
    for: "view", Path: "/work/other/a.txt", "Asks to": "read outside the paths currently allowed for this session", cwd: undefined,
    session: "this path: /work/other/a.txt", result: { kind: "approve-for-session" },
  });
  assert.equal(card(prompts.path)["Asks to"], "read or write outside the paths currently allowed for this session");
  assert.deepEqual(card(prompts.mcp), {
    for: "create_ticket from tickets", title: "A", urgent: "yes", session: 'tool "Create ticket" from server "tickets"', cwd: undefined,
    result: { kind: "approve-for-session", approval: { kind: "mcp", serverName: "tickets", toolName: "create_ticket" } },
  });
  assert.deepEqual(card(prompts.hook), { for: "bash", Command: "npm publish", "Copilot's description": "Publish it", "A hook asks": "The policy wants you to look at this", session: undefined, result: undefined, cwd: "/work/atlas" });
  assert.equal(card(prompts.reload, { name: "extensions_reload", args: {} }).operation, "reload", "a kind that slash-rc doesn't know is shown as it is");
});

test("a change to a file is shown as it will be made", () => {
  const { prompts } = rec, all = { session: "all file operations (including after resume)", result: { kind: "approve-for-session", approval: { kind: "write" } }, cwd: undefined };
  assert.deepEqual(card(prompts.create, { name: "create", args: { path: "new.md", file_text: "something else" } }), { for: "create", File: "/work/atlas/new.md", "New contents": "# New\n", ...all });
  assert.deepEqual(card(prompts.edit, { name: "edit", args: { path: "README.md", old_str: "Maps", new_str: "Charts" } }), { for: "edit", File: "/work/atlas/README.md", Remove: "Maps", Add: "Charts", ...all });
  // Copilot is about to do something else than what the call said, so its own diff is what counts.
  const patch = "--- a/work/atlas/README.md\n+++ b/work/atlas/README.md\n@@ -1,4 +1,4 @@\n # Atlas\n \n-Maps of the world.\n+Charts of the world.";
  assert.deepEqual(card(prompts.edit, { name: "edit", args: { path: "README.md", old_str: "Atlas", new_str: "Globe" } }), { for: "apply_patch", Changes: patch, File: "/work/atlas/README.md", "Asks to": "Edit file", ...all });
  assert.equal(card(prompts.edit).Changes, patch, "nor without the call");
  assert.deepEqual(card(prompts.move), { for: "apply_patch", Changes: "--- a/work/atlas/a.txt\n+++ b/work/atlas/b.txt\n@@ -1,2 +1,2 @@\n-one\n+1\n two", File: "/work/atlas/b.txt", "Asks to": "Move and update file", ...all });
});

test("what makes a request more than it seems is on the card, and then it is for this once", () => {
  const { promptRequest: p, permissionRequest } = rec.prompts.command, c = (more, about) => card({ permissionRequest, promptRequest: { ...p, ...more }, ...about });
  const bypass = c({ requestSandboxBypass: true, requestSandboxBypassReason: "It needs the network" });
  assert.equal(bypass["Runs outside the sandbox"], "yes");
  assert.equal(bypass["Why outside the sandbox"], "It needs the network");
  assert.equal(bypass.session, undefined);
  assert.equal(c({ managedApprovalRequired: true }).session, undefined);
  assert.equal(c({ warning: "This command uses paths outside the allowed directories" }).Warning, "This command uses paths outside the allowed directories");
  assert.equal(c({}, { commandSummary: "Makes a folder and a file" })["Command summary (automatic, may be incomplete)"], "Makes a folder and a file");
  const dir = tempDir(), real = path.join(dir, "real.txt"), link = path.join(dir, "link.txt");
  fs.writeFileSync(real, "x"); fs.symlinkSync(real, link);
  const { promptRequest } = rec.prompts.read;
  assert.equal(card({ promptRequest: { ...promptRequest, paths: [link] } }).Path, `${link} → ${real}`, "where a link leads, as in the terminal");
  fs.rmSync(dir, { recursive: true });
});

test("a question or a form has every field, and only takes what fits", () => {
  const one = form(rec.question);
  assert.deepEqual(one.questions(), [{ header: "color", question: "Which color?", options: [{ label: "Red", description: "The default" }, { label: "Blue" }], multiSelect: false, other: true }]);
  assert.deepEqual(filled(one, [{ picked: [1], other: "" }]), { content: { color: "Blue" } });
  assert.deepEqual(filled(one, [{ picked: [], other: " a dark green " }]), { content: { color: "a dark green" } });

  const f = form(rec.fields), qs = f.questions();
  assert.deepEqual(qs.map((q) => [q.header, q.question, q.options.map((o) => o.label).join("/"), q.multiSelect]), [
    ["Mode", "How should I go on?", "Fast, less careful/Slow and careful/Leave this out", false],
    ["Parts", "Parts", "api/web/docs/Leave this out", true],
    ["How many", "Workers to start\n(a whole number)", "Leave this out", false],
    ["Are you sure", "Are you sure", "Yes/No/Leave this out", false],
  ]);
  const pick = (count) => [{ picked: [1] }, { picked: [0, 2], other: "more" }, count, { picked: [2] }];
  assert.deepEqual(filled(f, pick({ picked: [], other: "3" })), { content: { mode: "slow", parts: ["api", "docs", "more"], count: 3 } });
  assert.deepEqual(filled(f, pick({ picked: [0] })), { content: { mode: "slow", parts: ["api", "docs", "more"] } });
  for (const bad of ["three", "2.5"]) assert.match(filled(f, pick({ other: bad })).wrong, /How many has to be a whole number\.$/);
  assert.match(f.questions("“three” doesn't fit")[0].question, /^“three” doesn't fit\nHow should I go on\?$/);

  const t = form(rec.ticket);
  assert.deepEqual(t.questions().map((q) => [q.other, q.options.map((o) => o.label).join("/")]), [[false, "atlas/borealis"], [true, ""], [true, "main/Leave this out"]]);
  assert.match(t.questions()[1].question, /\(a number, at least 1 and at most 5\)/);
  assert.match(filled(t, [{ picked: [0] }, { other: "9" }, { picked: [0] }]).wrong, /at most 5/);
  assert.deepEqual(filled(t, [{ picked: [0] }, { other: "2.5" }, { picked: [0] }]), { content: { project: "atlas", days: 2.5, branch: "main" } });
  assert.equal(form({ mode: "url", message: "Sign in", url: "https://example.org/", requestedSchema: rec.ticket.requestedSchema }), null);
});

test("a plan started from a phone never turns on Autopilot", () => {
  assert.deepEqual(plan(rec.plan), { action: "interactive", input: { plan: rec.plan.planContent, summary: "Look, change, test", "“Start” means": "Accept plan and continue in Interactive execution mode" } });
  assert.equal(plan({ ...rec.plan, planContent: "", actions: ["autopilot", "exit_only"] }).action, "exit_only");
  assert.equal(plan({ ...rec.plan, planContent: "" }).input.plan, "Look, change, test");
  assert.equal(plan({ ...rec.plan, actions: ["autopilot"] }), null);
});
