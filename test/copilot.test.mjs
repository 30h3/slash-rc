// The adapter for GitHub Copilot CLI, without Copilot: recordings of what it sends, and a stand-in that takes what it is told.
import { HOME } from "./support/home.mjs";
import { Daemon, ROOT, sleep, tempDir, until } from "./support/daemon.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { Bridge } from "../adapters/copilot/main.mjs";
import { DECISIONS, filled, form, permission, plan } from "../adapters/copilot/prompts.mjs";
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
  const { off, one, two, cut } = rec.helpers;
  for (const [name, events] of Object.entries({ turn: rec.turn, busy: rec.busy, agent: rec.agent, stopped: rec.stopped.filter((e) => !/delta/.test(e.type)), helpers: [off, one, two].flat(), cut: [off, cut].flat(), ...rec.autopilot, unreachable: rec.unreachable.filter((e) => !e.ephemeral) })) {
    const live = read(events), late = read(rec.kept(events));
    assert.equal(live.talk.working, name === "agent", `${name}: whether it has ended`); // that recording stops in the middle
    if (name !== "agent") late.talk.finish();
    const same = (recs) => recs.map(({ ms, ts, ...r }) => r);
    assert.deepEqual(same(late.talk.records), same(live.recs), name);
  }
});

test("a phone's messages are marked, also in the history; one turn follows the other without a word of being done", () => {
  const { heard, recs } = read(rec.busy);
  assert.deepEqual(brief(recs), [
    "user · terminal · Run the tests",
    "tool · done · <command with shellId: 0 moved to background for a new user message. It is still running.>",
    "user · phone · And the README?",
    "assistant · That too.",
    "turn",
    "user · phone · Thanks",
    "assistant · You're welcome.",
    "tool · done · 28 passed",
    "assistant · The tests pass.",
    "turn",
  ]);
  assert.deepEqual(heard.filter((x) => typeof x === "string"), ["began", "began", "done"]);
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
  assert.deepEqual(brief(recs), ["user · terminal · Have somebody look around", "tool · done · Prompt to general-purpose agent (agent-1):\nLook around", "assistant · It works on it."]);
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
    ev("session.idle"),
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
  const { prompts } = rec, bash = (command) => ({ name: "bash", args: { command, description: "What the model says", shellId: "maps" } });
  assert.deepEqual(card(prompts.command, bash("mkdir maps")), {
    for: "bash", Command: "mkdir maps && touch maps/a", "Copilot's description": "Make a place for them", shellId: "maps", cwd: "/work/atlas",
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

test("a long change is on the card to its last line", () => {
  const { promptRequest } = rec.prompts.move, lines = Array.from({ length: 4000 }, (_, i) => `+line ${i}`);
  const { Changes } = card({ promptRequest: { ...promptRequest, diff: `${promptRequest.diff}${lines.join("\n")}\n+the last line\n` } });
  assert.ok(Changes.length > 40000, String(Changes.length));
  assert.deepEqual(Changes.split("\n").slice(-4001), [...lines, "+the last line"]);
});

test("what makes a request more than it seems is on the card, and then it is for this once", () => {
  const { promptRequest: p, permissionRequest } = rec.prompts.command, c = (more, about) => card({ permissionRequest, promptRequest: { ...p, ...more }, ...about });
  const bypass = c({ requestSandboxBypass: true, requestSandboxBypassReason: "It needs the network" });
  assert.equal(bypass["Runs outside the sandbox"], "yes");
  assert.equal(bypass["Why outside the sandbox"], "It needs the network");
  assert.equal(bypass.session, undefined);
  for (const no of [{ managedApprovalRequired: true }, { canOfferSessionApproval: false }]) assert.equal(c(no).session, undefined);
  assert.equal(c({ warning: "This command uses paths outside the allowed directories" }).Warning, "This command uses paths outside the allowed directories");
  assert.equal(c({}, { commandSummary: "Makes a folder and a file" })["Command summary (automatic, may be incomplete)"], "Makes a folder and a file");
  const dir = tempDir(), real = path.join(dir, "real.txt"), link = path.join(dir, "link.txt");
  fs.writeFileSync(real, "x"); fs.symlinkSync(real, link);
  const { promptRequest } = rec.prompts.read;
  assert.equal(card({ promptRequest: { ...promptRequest, paths: [link] } }).Path, `${link} → ${real}`, "where a link leads, as in the terminal");
  fs.rmSync(dir, { recursive: true });
});

test("a file that Copilot's sandbox keeps it from: the card says that this goes past it, and what changes", () => {
  const { closed } = rec.prompts, why = { "Runs outside the sandbox": "yes", "Why outside the sandbox": "`/work/atlas/closed/a.txt` is a sandbox denied path.", session: undefined, result: undefined, cwd: undefined };
  assert.deepEqual(card(closed.create), { for: "create", File: "/work/atlas/closed/a.txt", "New contents": "hello", ...why });
  const file = { File: "/work/atlas/closed/a.txt", "Asks to": "Edit file" }; // the request itself has nothing more
  assert.deepEqual(card(closed.edit, { name: "edit", args: { path: "closed/a.txt", old_str: "one", new_str: "" } }), { for: "edit", ...file, Remove: "one", Add: "", ...why });
  const patch = "*** Begin Patch\n*** Update File: closed/a.txt\n@@\n-one\n+1\n*** End Patch";
  assert.deepEqual(card(closed.edit, { name: "apply_patch", args: { input: patch } }), { for: "apply_patch", ...file, Changes: patch, ...why });
  assert.deepEqual(card(closed.view, { name: "view", args: { path: "closed/a.txt" } }), { for: "view", Path: "/work/atlas/closed/a.txt", intention: "Read file: /work/atlas/closed/a.txt", "Asks for": "read", ...why });
});

test("a question or a form has every field, and only takes what fits", () => {
  const one = form(rec.question);
  assert.deepEqual(one.questions(), [{ header: "color", question: "Which color?", options: [{ label: "Red", description: "The default" }, { label: "Blue" }], multiSelect: false, other: true }]);
  assert.deepEqual(filled(one, [{ picked: [1], other: "" }]), { content: { color: "Blue" } });
  assert.deepEqual(filled(one, [{ picked: [], other: " a dark green " }]), { content: { color: "a dark green" } });

  const f = form(rec.fields), qs = f.questions();
  assert.deepEqual(qs.map((q) => [q.header, q.question, q.options.map((o) => o.label).join("/"), q.multiSelect]), [
    ["Mode", "How should I go on?", "Fast, less careful/Slow and careful/Leave this out", false],
    [undefined, "Parts", "api/web/docs/Leave this out", true], // a name says itself once
    ["How many", "Workers to start\n(a whole number)", "Leave this out", false],
    [undefined, "Are you sure", "Yes/No/Leave this out", false],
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

// ---- the extension, with a daemon and a phone

let d;
const bridges = [];
test.before(async () => { d = await Daemon.start(); });
test.after(async () => { for (const b of bridges) b.share.hangUp(); await d.stop(); });

// Copilot as far as the extension can tell.
let n = 0;
class Copilot {
  constructor(events = [], { sid = `cop-${++n}`, busy = false } = {}) {
    Object.assign(this, { sessionId: sid, events: [...events], busy, log_: [], shown: [], sent: [], got: [], aborts: 0, mode: "interactive", tasks: [], pending: new Set(), queue: { items: [], steeringMessages: [], inFlightSteeringCount: 0 }, takes: true });
    const answer = (what) => async ({ requestId, ...a }) => { this.got.push({ requestId, ...a }); if (this.takes instanceof Error) throw this.takes; return { success: this.takes && this.pending.delete(requestId) }; };
    this.rpc = {
      eventLog: { read: async ({ types, max, cursor = 0 }) => { const all = this.log_.filter((e) => types.includes(e.type)).slice(cursor); return { events: all.slice(0, max), cursor: cursor + max, hasMore: all.length > max }; } },
      metadata: { isProcessing: async () => ({ processing: this.busy }), snapshot: async () => ({ workingDirectory: "/work/atlas", workspace: { name: "Charts" }, currentMode: this.mode }) },
      tasks: { list: async () => ({ tasks: this.tasks }) },
      queue: { pendingItems: async () => this.queue },
      permissions: { pendingRequests: async () => ({ items: [...this.pending].map((requestId) => ({ requestId })) }), handlePendingPermissionRequest: answer() },
      ui: { handlePendingElicitation: answer(), handlePendingExitPlanMode: answer() },
    };
  }

  on(hear) { this.hear = hear; }
  async getEvents() { return rec.kept(this.events); }
  async log(text, { ephemeral } = {}) { assert.ok(ephemeral, "for the person only"); this.shown.push(text); }
  async send(m) { this.sent.push(m); return `sent-${this.sent.length}`; }
  async abort() { this.aborts++; this.say(rec.ev("abort", { reason: "user_initiated" }), rec.ev("assistant.turn_end", { turnId: "0" }), rec.ev("assistant.idle", { aborted: true }), rec.ev("session.idle", { aborted: true })); }

  say(...events) {
    for (const e of events.flat()) {
      const { requestId } = e.data;
      if (/\.requested$/.test(e.type)) this.pending.add(requestId);
      if (/\.completed$/.test(e.type)) this.pending.delete(requestId);
      this.events.push(e);
      this.hear(e);
    }
  }
}

function extension(tool, more = {}) {
  const b = new Bridge(tool, { env: {}, pid: process.pid, countMs: 20, sock: d.sock, start: async () => {}, ...more });
  bridges.push(b);
  return b;
}
async function shared(events, more) {
  const tool = new Copilot(events, more), b = extension(tool);
  await b.command("");
  const p = await d.phone();
  await p.open(tool.sessionId);
  return { tool, b, p };
}
const sessions = async () => (await d.call("GET", "/local/status")).sessions.map((s) => s.sid);
// What the extension says about turns from now on.
function turns({ share }) {
  const said = [], { say } = share;
  share.say = (m) => { if (m.t === "turn") said.push(m.is); return say.call(share, m); };
  return said;
}

test("/slash-rc shows its answer and the code to the person, and a phone gets the conversation so far", async () => {
  const tool = new Copilot(rec.turn), b = extension(tool);
  await sleep(30);
  assert.equal(b.share.socket, null, "nothing connects before it is typed");
  await b.command("");
  assert.match(tool.shown[0], /^Remote control is on for this session\. \/slash-rc off turns it off\.\n\nScan this [\s\S]+\n\n```\n[\s▀▄█]+\n```$/);
  const p = await d.phone();
  await p.open(tool.sessionId);
  await until(() => p.records().length === 7, "the conversation");
  const s = p.sessions.get(tool.sessionId);
  assert.deepEqual([s.harness, s.title, s.state], [{ id: "copilot", app: "GitHub Copilot CLI", who: "Copilot", command: "/slash-rc" }, "Charts", "idle"]);
  tool.say(rec.ev("session.title_changed", { title: "Better charts" }), rec.ev("user.message", { content: "More", messageId: "new-1", delivery: "idle" }), rec.ev("assistant.turn_start", { turnId: "0" }));
  await until(() => p.sessions.get(tool.sessionId).state === "working", "the next turn");
  assert.equal(p.sessions.get(tool.sessionId).title, "Better charts");
  await b.command("off");
  assert.equal(tool.shown.at(-1), "Remote control is off for this session.");
  assert.ok(!(await sessions()).includes(tool.sessionId));
  await b.command("");
  await until(() => p.sessions.get(tool.sessionId)?.online, "it to be shared again");
  await p.open(tool.sessionId);
  await p.post("off");
  await until(() => tool.shown.at(-1) === "Remote control is off for this session: turned off from a phone.", "the terminal to say so");
  await b.command("status");
  assert.match(tool.shown.at(-1), /^Remote control is off for this session\./);
  assert.equal(b.share.socket, null, "and it hangs up");
});

test("only a person can type it: not a schedule, not in a Copilot that an agent started, not where that can't be told", async () => {
  const run = async (set, more) => { const tool = new Copilot(rec.turn); set(tool); const b = extension(tool, more); for (const text of ["", "confirm 123456"]) await b.command(text); assert.ok(!(await sessions()).includes(tool.sessionId)); assert.equal(tool.shown.length, 2); assert.equal(tool.shown[0], tool.shown[1]); return tool.shown[0]; };
  assert.equal(await run((t) => { t.log_ = rec.scheduled; }), "A schedule ran this /slash-rc, so it did nothing. Only a person can type it.");
  const many = Array.from({ length: 1500 }, (_, i) => rec.ev("command.completed", { requestId: `x${i}` }));
  assert.match(await run((t) => { t.log_ = [...many, ...rec.scheduled]; }), /^A schedule ran this/, "however long the log is");
  for (const k of ["COPILOT_CLI", "CLAUDECODE"]) assert.match(await run(() => {}, { env: { [k]: "1" } }), /^An agent started this Copilot, so \/slash-rc does nothing here\./);
  assert.equal(await run((t) => { t.rpc.eventLog.read = async () => { throw new Error("no such log"); }; }), "slash-rc: no such log");
  assert.match(await run((t) => { delete t.rpc.eventLog; delete t.rpc.ui.handlePendingElicitation; }), /^This version of Copilot CLI doesn't have what slash-rc needs \(eventLog\.read, ui\.handlePendingElicitation\), so nothing is shared\./);
  assert.equal(await run(() => {}, { sock: "/nowhere", start: async () => { throw new Error("slash-rc needs Node 20 or later on this computer"); } }), "slash-rc needs Node 20 or later on this computer");
  const tool = new Copilot(rec.turn), b = extension(tool);
  tool.log_ = rec.typed;
  await b.command("");
  assert.ok((await sessions()).includes(tool.sessionId), "a person's own typing after a schedule works");
});

test("a message goes in once, as a person's own words; one that Copilot drops is said to be lost", async () => {
  const { tool, p } = await shared(rec.turn);
  await p.send("/slash-rc off");
  const [m] = await until(() => tool.sent.length && tool.sent, "it");
  assert.deepEqual({ ...m, clientTurnId: "" }, { prompt: "/slash-rc off", mode: "immediate", clientTurnId: "" });
  assert.ok((await sessions()).includes(tool.sessionId), "as text, not as a command");
  tool.busy = true;
  tool.queue.steeringMessages = [m.prompt];
  tool.say(rec.ev("pending_messages.modified"));
  await sleep(60);
  assert.equal(p.records("msg")[0].state, "sent");
  tool.queue.steeringMessages = [];
  tool.say(rec.ev("user.message", { content: m.prompt, messageId: "sent-1", clientTurnId: m.clientTurnId, delivery: "steering" }));
  await until(() => p.records("user").at(-1).via === "phone" && !p.records("msg").length, "it in the conversation");

  await p.send("One more");
  await until(() => tool.sent.length === 2, "it");
  tool.say(rec.ev("pending_messages.modified")); // taken out of the queue, and a hook looks at it first
  await sleep(60);
  assert.equal(p.records("msg")[0].state, "sent", "not lost while something runs");
  tool.busy = false;
  tool.say(rec.ev("session.idle"));
  await until(() => p.records("msg")[0]?.state === "failed", "to hear that it is lost");
  assert.equal(tool.sent.length, 2);
});

test("Stop ends the turn, and says what was dropped that somebody had typed", async () => {
  const { tool, p } = await shared(rec.stopped.slice(0, 6), { busy: true });
  await p.send("From the phone");
  await until(() => tool.sent.length, "it");
  tool.queue = { items: [{ id: "q1", messageId: "sent-1", displayText: "From the phone" }, { id: "q2", messageId: "typed-1", displayText: "Typed there" }], steeringMessages: [] };
  tool.abort = async () => { tool.queue = { items: [], steeringMessages: [] }; tool.busy = false; await Copilot.prototype.abort.call(tool); };
  assert.equal((await p.post("interrupt")).how, "now");
  await until(() => p.records("msg")[0]?.state === "failed" && p.records("note").length, "both");
  assert.equal(p.records("note")[0].text, "Stopping also dropped what was typed at the computer and still waited: “Typed there”");
  assert.equal(p.records("turn").at(-1).interrupted, true);
});

test("a turn that follows at once, and a command left in the background", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), rest = rec.busy.findIndex((e) => e.type === "assistant.idle");
  tool.say(rec.busy.slice(0, rest));
  assert.deepEqual(said, ["began", "began"], "nobody is told that it is done, or ready, in between");
  tool.tasks = [{ type: "agent", status: "idle" }, { type: "shell", status: "running", attachmentMode: "attached" }];
  tool.say(rec.busy[rest]);
  await until(() => said.length === 3, "the end"); // the command may be a server
  tool.say(rec.busy.slice(rest + 1));
  assert.deepEqual(said, ["began", "began", "done", "began", "done"]);
  await until(() => p.notices().length === 2, "both ends");
  // A message that comes while the extension asks what still runs.
  const next = (k) => [rec.ev("user.message", { content: "More", messageId: `more-${k}`, delivery: "idle" }), rec.ev("assistant.turn_start", { turnId: "0" })];
  tool.say(next(1), rec.ev("assistant.turn_end", { turnId: "0" }), rec.ev("assistant.idle"), next(2));
  await sleep(40);
  assert.deepEqual(said.slice(5), ["began", "began"]);
  delete tool.rpc.tasks; // in another version of Copilot
  tool.say(rec.ev("assistant.turn_end", { turnId: "0" }), rec.ev("assistant.idle"));
  await until(() => said.at(-1) === "done", "the end all the same");
});

test("while an agent works in the background, the turn goes on; its end isn't the turn's", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { off, one, two } = rec.helpers;
  const state = async () => { await sleep(40); return [p.sessions.get(tool.sessionId).state, ...p.notices()]; };
  tool.tasks = [1, 2].map(() => ({ type: "agent", status: "running" }));
  tool.say(off);
  assert.deepEqual(await state(), ["working"]);
  tool.tasks[0].status = "idle";
  tool.say(one);
  assert.deepEqual(await state(), ["working"]);
  tool.tasks[1].status = "idle";
  tool.say(two);
  assert.deepEqual(await state(), ["idle", "done"]);
  assert.deepEqual(said, ["began", "done"]);
  assert.deepEqual(brief(p.records().slice(-9)), [
    "user · terminal · Have two of them look around",
    "tool · done · Agent started in background with agent_id: agent-41.", "tool · done · Agent started in background with agent_id: agent-42.",
    "assistant · Both work on it.",
    "tool · done · Agent is idle (waiting for messages). agent_id: agent-41", "assistant · One is back.",
    "tool · done · Agent is idle (waiting for messages). agent_id: agent-42", "assistant · And the other.",
    "turn",
  ]);
  // Shared in the middle of it.
  const late = new Copilot([...rec.turn, ...off]);
  late.tasks = [{ type: "agent", status: "running" }];
  await extension(late).command("");
  await until(() => p.sessions.get(late.sessionId)?.state === "working", "the other one");
});

test("Stop ends what the agents do as well, and what is heard of them afterwards changes nothing", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { off, one } = rec.helpers;
  tool.tasks = [{ type: "agent", status: "running" }];
  tool.say(off);
  await sleep(40);
  assert.equal((await p.post("interrupt")).how, "now");
  assert.equal(tool.aborts, 1);
  tool.say(one.filter((e) => e.agentId));
  await sleep(40);
  assert.deepEqual([said, p.sessions.get(tool.sessionId).state, p.notices()], [["began", "stopped"], "idle", []]);
  assert.equal(p.records("turn").at(-1).interrupted, true);
});

test("Ctrl+C at the computer, when only agents work, is a stop as well", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { off, one, cut } = rec.helpers;
  tool.tasks = [{ type: "agent", status: "running" }];
  tool.say(off, cut);
  await until(() => p.records("turn").at(-1).interrupted, "it to be stopped");
  tool.say(off, cut.slice(0, -1), one.slice(-5), rec.ev("session.idle", { mode: "interactive" })); // and Copilot went on, as Autopilot does
  await until(() => p.notices().length, "the end");
  assert.deepEqual([said, p.notices()], [["began", "stopped", "began", "done"], ["done"]]);
});

test("Autopilot takes one step after the other: that is one turn, over when Copilot says so", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { complete, nowhere } = rec.autopilot;
  tool.mode = "autopilot";
  for (const e of complete) { tool.say(e); await sleep(1); } // time enough to say something wrong
  await until(() => p.notices().length && p.records().at(-1).kind === "turn", "the end");
  assert.deepEqual([said, p.notices()], [["began", "done"], ["done"]]);
  assert.deepEqual(brief(p.records().slice(-5)), ["user · terminal · Do all of it", "assistant · Step 1.", "assistant · Step 2.", "assistant · All of it is **done**.", "turn"]);

  // It gives up while a command still runs, and while an agent still works.
  tool.tasks = [{ type: "shell", status: "running", attachmentMode: "attached" }];
  tool.say(nowhere.slice(0, -1));
  await until(() => said.length === 4, "the end");
  tool.tasks = [{ type: "agent", status: "running" }];
  tool.say(nowhere.slice(0, -1).map((e) => ({ ...e, id: `${e.id}-2` })));
  await sleep(40);
  assert.deepEqual(said.slice(2), ["began", "done", "began"]);
  tool.tasks = [];
  tool.say(rec.helpers.one.find((e) => e.type === "subagent.completed"), rec.ev("assistant.idle"));
  await until(() => said.length === 6, "the end");
  assert.equal(said.at(-1), "done");
  assert.equal(p.records("note").at(-1).text, "Autopilot stopped after repeated turns without successful tool progress.");

  // Where it may not ask, it refuses by itself at once, which is nothing for a phone. A prompt that stays is.
  const wants = (requestId) => rec.ev("permission.requested", { ...rec.prompts.command, agentMode: "autopilot", requestId });
  tool.say(wants("a1"), rec.ev("permission.completed", { requestId: "a1", result: { kind: "denied-no-approval-rule-and-could-not-request-from-user" } }), wants("a2"));
  await until(() => p.asks().length, "the second");
  assert.deepEqual([p.records("ask").length, p.notices().slice(3)], [1, ["permission"]]);
  tool.say(rec.ev("permission.completed", { requestId: "a2", result: { kind: "approved" } }));

  // Its reviewer doesn't agree that everything is done.
  tool.say(rec.ev("session.task_complete", { summary: "All but one.", success: false, outcome: "continue", reason: "One action was blocked." }));
  await until(() => p.records("note").at(-1).text === "Not accepted as complete: One action was blocked.", "the reason");
  assert.equal(p.records("assistant").at(-1).text, "All but one.");

  // Somebody leaves Autopilot in the middle of it. An idle session is between two steps only if it is in Autopilot.
  tool.say(complete.slice(0, 5), rec.ev("session.idle", { mode: "autopilot" }));
  await sleep(40);
  assert.deepEqual(said.slice(6), ["began"]);
  tool.mode = "interactive";
  tool.say(rec.ev("session.idle", { mode: "interactive" }));
  assert.deepEqual(said.slice(6), ["began", "done"]);
});

test("a message right after a Stop, and a turn of a moment", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { ev } = rec, order = [];
  tool.say(rec.stopped.slice(0, 6));
  let asked;
  const stopping = new Promise((r) => { asked = r; });
  tool.rpc.queue.pendingItems = async () => { asked(); await sleep(60); return tool.queue; }; // so that the message is there before it has stopped
  tool.abort = async () => { order.push("stop"); await Copilot.prototype.abort.call(tool); };
  tool.send = async (m) => {
    order.push("message");
    tool.say(ev("user.message", { content: m.prompt, messageId: "after", clientTurnId: m.clientTurnId, delivery: "idle" }), ev("assistant.turn_start", { turnId: "0" }), ev("assistant.message", { messageId: "after-2", content: "Yes." }), ev("assistant.turn_end", { turnId: "0" }), ev("assistant.idle"), ev("session.idle"));
    return "after";
  };
  await Promise.all([p.post("interrupt"), stopping.then(() => p.send("No, this"))]);
  await until(() => p.records("assistant").at(-1).text === "Yes.", "the answer");
  assert.deepEqual([order, said], [["stop", "message"], ["began", "stopped", "began", "done"]]);
  assert.deepEqual(brief(p.records().slice(-5)), ["assistant · One, two, three", "turn · interrupted", "user · phone · No, this", "assistant · Yes.", "turn"]);
  await until(() => p.notices().length, "the end");
  assert.deepEqual(p.notices(), ["done"]);
});

test("the model can't be reached: failed, said once", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b);
  tool.say(rec.unreachable);
  await until(() => p.notices().length, "to hear of it");
  await sleep(40);
  assert.deepEqual([said, p.notices(), p.sessions.get(tool.sessionId).state], [["began", "failed"], ["failed"], "idle"]);
  assert.deepEqual(p.records("note").map((r) => r.text), ["Connection to the API or proxy was refused (ECONNREFUSED). Retrying...", "Could not connect to local model provider at http://192.0.2.1/v1."]);
});

test("a prompt is open in both places: the first answer counts, and closes the other", async () => {
  const { tool, p } = await shared(rec.turn), { ev, prompts } = rec;
  let requestId, k = 0; // each request has an id of its own
  const ask = (what) => { requestId = `ask-${++k}`; tool.say(ev("permission.requested", { ...what, requestId })); return until(() => p.asks()[0], "the prompt"); };
  const over = (a) => until(() => p.asks("done").find((x) => x.id === a.id && x.sure), "it to be over");
  tool.say(ev("user.message", { content: "Go on", messageId: "g1", delivery: "idle" }), ev("tool.execution_start", { toolCallId: "call_10", toolName: "bash", arguments: { command: "mkdir maps", description: "x" } }));
  let a = await ask(prompts.command);
  assert.equal(a.rule, "`mkdir` and `touch` (including after resume)");
  await p.answer(a, { decision: "session" });
  assert.equal((await over(a)).how, "allowed-session");
  assert.deepEqual(tool.got.at(-1), { requestId, result: permission(prompts.command).session.result });
  await until(() => p.records("tool").at(-1).decided?.how === "allowed-session", "it on the call");

  for (const [decision, how, result] of [["allow", "allowed", DECISIONS.allowed], ["deny", "denied", { kind: "reject", feedback: "Denied." }]]) {
    a = await ask(prompts.redirect);
    await p.answer(a, { decision });
    assert.equal((await over(a)).how, how);
    assert.deepEqual(tool.got.at(-1), { requestId, result });
  }
  for (const [result, how] of [[{ kind: "approved" }, "allowed-computer"], [{ kind: "denied-interactively-by-user" }, "denied-computer"], [{ kind: "cancelled", reason: "Session aborted" }, "computer"]]) {
    a = await ask(prompts.hook);
    tool.say(ev("permission.completed", { requestId, result }));
    assert.equal((await over(a)).how, how);
  }
  // Answered in the terminal a moment before.
  a = await ask(prompts.url);
  tool.rpc.permissions.handlePendingPermissionRequest = async () => { tool.say(ev("permission.completed", { requestId, result: { kind: "denied-interactively-by-user" } })); return { success: false }; };
  await p.answer(a, { decision: "allow" });
  assert.equal((await over(a)).how, "denied-computer");
  // Copilot doesn't take it: the terminal's own prompt is still there.
  a = await ask(prompts.path);
  tool.rpc.permissions.handlePendingPermissionRequest = async () => { throw new Error("not from an extension"); };
  await p.answer(a, { decision: "allow" });
  assert.equal((await over(a)).how, "computer");
  await until(() => /didn't take this answer from a phone\. The prompt is still open at the computer\./.test(p.records("note").at(-1)?.text), "to be told");
  // One that a hook or Copilot itself has settled is nobody's to answer.
  const before = p.asks().length + p.asks("done").length;
  tool.say(ev("permission.requested", { ...prompts.command, resolvedByHook: true }));
  await sleep(50);
  assert.equal(p.asks().length + p.asks("done").length, before);
});

test("what happens while the conversation is read is in it once, open prompts included", async () => {
  const tool = new Copilot(rec.turn), { ev, prompts } = rec;
  let go;
  const wait = new Promise((r) => { go = r; });
  tool.getEvents = async () => { const had = rec.kept(tool.events); await wait; return had; };
  tool.busy = true;
  tool.events.push(ev("user.message", { content: "Before", messageId: "b1", delivery: "idle" }), ev("assistant.turn_start", { turnId: "0" }), ev("permission.requested", prompts.redirect), ev("permission.requested", prompts.hook), ev("permission.requested", prompts.command));
  tool.pending.add("r10");
  tool.pending.add("r16");
  const b = extension(tool), done = b.command("");
  await sleep(20);
  tool.say(ev("assistant.message", { messageId: "b2", content: "Meanwhile" }), ev("permission.completed", { requestId: "r16", result: { kind: "approved" } }));
  tool.hear(tool.events.findLast((e) => e.type === "user.message")); // heard and in the history
  go();
  await done;
  const p = await d.phone();
  await p.open(tool.sessionId);
  const [a] = await until(() => p.asks().length && p.asks(), "the prompt");
  assert.equal(p.asks().length, 1);
  assert.equal(a.input.command, "mkdir maps && touch maps/a");
  assert.deepEqual(p.records().slice(7).filter((r) => r.kind !== "ask").map((r) => r.text), ["Before", "Meanwhile"]);
  assert.equal(p.sessions.get(tool.sessionId).state, "waiting");
});

test("a request that is too long for one message is still there, and can only be denied from a phone", async () => {
  const { tool, p } = await shared(rec.turn), { promptRequest } = rec.prompts.create, content = "x".repeat(5e6);
  tool.say(rec.ev("permission.requested", { requestId: "long", promptRequest: { ...promptRequest, fileEdits: [{ after: { path: "/work/atlas/new.md", content } }] } }));
  const a = await until(() => p.asks()[0], "the prompt");
  await p.answer(a, { decision: "allow" }).catch(() => {});
  await sleep(50);
  assert.deepEqual(tool.got, []);
  await p.answer(a, { decision: "deny" });
  await until(() => tool.got.length === 1, "the answer");
  assert.equal(tool.got[0].result.kind, "reject");
});

test("leaving a prompt to the computer, and a subagent's prompt", async () => {
  const { tool, p } = await shared(rec.turn);
  tool.say(rec.agent);
  const a = await until(() => p.asks()[0], "the prompt");
  assert.equal(a.agent, "looker");
  await p.answer(a, { decision: "leave" });
  await until(() => p.sessions.get(tool.sessionId).state === "computer", "it to be the computer's");
  assert.deepEqual(tool.got, []);
  assert.ok(tool.pending.has("r2"));
  tool.say(rec.ev("permission.completed", { requestId: "r2", result: { kind: "approved" } }, { agentId: "agent-1" }));
  await until(() => p.sessions.get(tool.sessionId).state !== "computer", "it to be over");
  assert.equal(p.asks("done")[0].how, "allowed-computer");
});

test("questions, forms and plans, answered on the phone and in the terminal", async () => {
  const { tool, p } = await shared(rec.turn), { ev } = rec;
  const open = async (type, what, not) => { tool.say(ev(type, what)); return until(() => p.asks().find((x) => x.id !== not?.id), "it"); };
  let a = await open("elicitation.requested", rec.question);
  await p.answer(a, { choices: [{ picked: [1] }] });
  await until(() => p.asks("done").some((x) => x.sure), "it to be over");
  assert.deepEqual(tool.got.at(-1), { requestId: "r30", result: { action: "accept", content: { color: "Blue" } } });

  a = await open("elicitation.requested", rec.fields);
  const choices = (other) => ({ choices: [{ picked: [0] }, { picked: [3] }, { picked: [], other }, { picked: [0] }] });
  await p.answer(a, choices("three"));
  const again = await until(() => p.asks().find((x) => x.id !== a.id), "it again"), first = a.id;
  await until(() => p.asks("done").find((x) => x.id === first)?.sure, "the first one to be settled");
  assert.match(again.input.questions[0].question, /^“three” doesn't fit: How many has to be a whole number\.\nHow should I go on\?$/);
  assert.equal(tool.got.length, 1, "Copilot didn't get that");
  await p.answer(again, choices("3"));
  await until(() => tool.got.length === 2, "the answer");
  assert.deepEqual(tool.got.at(-1).result.content, { mode: "fast", count: 3, sure: true });

  a = await open("elicitation.requested", rec.ticket, again);
  assert.equal(a.server, "tickets");
  tool.say(ev("elicitation.completed", { requestId: "r32", action: "accept", content: { project: "atlas" } }));
  assert.equal((await until(() => p.asks("done").find((x) => x.id === a.id), "it to be over")).how, "answered-computer");

  a = await open("exit_plan_mode.requested", rec.plan);
  assert.deepEqual([a.ask, a.input.plan], ["plan", rec.plan.planContent]);
  await p.answer(a, { decision: "allow" });
  await until(() => tool.got.length === 3, "the answer");
  assert.deepEqual(tool.got.at(-1), { requestId: "r33", response: { approved: true, selectedAction: "interactive", autoApproveEdits: false } });
  a = await open("exit_plan_mode.requested", { ...rec.plan, requestId: "r34" }, a);
  await p.answer(a, { decision: "deny" });
  await until(() => tool.got.length === 4, "the answer");
  assert.deepEqual(tool.got.at(-1), { requestId: "r34", response: { approved: false } });

  tool.say(ev("elicitation.requested", { requestId: "r35", mode: "url", message: "Sign in to tickets", url: "https://example.org/sign-in", elicitationSource: "tickets" }));
  await until(() => p.records("note").at(-1)?.text === "tickets asks for something that can only be done at the computer: Sign in to tickets https://example.org/sign-in", "the note");
});

test("the daemon comes back: the same session, its open prompt, and nothing twice", async () => {
  const { tool, p } = await shared(rec.turn);
  tool.say(rec.ev("permission.requested", rec.prompts.command));
  await until(() => p.asks()[0], "the prompt");
  const was = p.records().filter((r) => r.kind !== "ask").map((r) => r.id);
  await d.kill();
  tool.say(rec.ev("assistant.message", { messageId: "meanwhile", content: "Said while nobody listened" }));
  await d.up();
  await until(() => p.link.live && p.sessions.get(tool.sessionId)?.online, "it to be back", 8000);
  await p.open(tool.sessionId);
  const a = await until(() => p.asks()[0], "the prompt");
  assert.deepEqual(p.records().filter((r) => r.kind !== "ask").map((r) => r.id), [...was, "meanwhile"]);
  await p.answer(a, { decision: "allow" });
  await until(() => tool.got.length === 1, "the answer");
});

test("Copilot starts the extension again: the session is still shared, by its own process only", async () => {
  const { tool, b, p } = await shared(rec.turn), sid = tool.sessionId;
  const state = JSON.parse(fs.readFileSync(path.join(d.dir, "on", `${sid}.json`), "utf8"));
  // Extension and daemon have one state folder. Here each has its own, so this puts there what the extension finds.
  const found = (s) => { fs.mkdirSync(path.join(HOME, "on"), { recursive: true }); fs.writeFileSync(path.join(HOME, "on", `${sid}.json`), JSON.stringify(s)); };
  await b.leave(); // Copilot still answers, so the session goes on
  await sleep(50);
  assert.ok((await sessions()).includes(sid));
  found(state);
  const again = extension(new Copilot([...rec.turn, ...rec.busy], { sid }));
  await until(() => p.sessions.get(sid)?.online && p.records().length > 7, "it to be back");
  assert.equal(p.records("user").at(-1).text, "Thanks");
  again.over = true; // now it has ended
  await again.leave();
  await until(async () => !(await sessions()).includes(sid), "it to be gone");
  // Resumed in another process, or somebody else's: a person has to type it again.
  for (const other of [{ ...state, pid: 1 }, { ...state, key: "" }, { ...state, harness: { id: "claude" } }]) {
    found(other);
    const x = extension(new Copilot(rec.turn, { sid }));
    await x.ready;
    assert.equal(x.share.shared, false);
  }
});

test("it says goodbye when Copilot doesn't answer any more", async () => {
  const { tool, b } = await shared(rec.turn);
  tool.rpc.metadata.isProcessing = async () => { throw new Error("SERVER_SHUTTING_DOWN"); };
  await b.leave();
  assert.ok(!(await sessions()).includes(tool.sessionId));
});

test("a rewind takes away what came after, on the phone too", async () => {
  const { tool, p } = await shared([...rec.turn, ...rec.busy]);
  await until(() => p.records("assistant").length === 5, "all of it");
  const rewind = (events, busy) => { Object.assign(tool, { events, busy }); tool.hear(rec.ev("session.snapshot_rewind", { upToEventId: "event-1", eventsRemoved: 9 })); };
  rewind([...rec.turn], false);
  await until(() => p.records().length === 7, "less of it");
  assert.equal(p.sessions.get(tool.sessionId).state, "idle");
  rewind(rec.turn.slice(0, -4), true); // not that it lets anybody do that while it works
  await until(() => p.records().length === 5 && p.sessions.get(tool.sessionId).state === "working", "it to be at work");
});

// ---- installing it

test("installing puts in two small files, and taking it out leaves the rest as it was", () => {
  const home = tempDir(), copilot = path.join(home, ".copilot"), state = path.join(home, ".slash-rc"), mine = path.join(copilot, "extensions", "slash-rc");
  const cli = (...args) => { const r = spawnSync(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), ...args], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, SLASH_RC_HOME: state } }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const files = { "settings.json": '{ // mine\n  "theme": "dark"\n}\n', "extensions/other/extension.mjs": "// somebody else's\n" };
  const approvals = (more = []) => ({ locations: { "/work/atlas": { tool_approvals: [{ kind: "commands", commandIdentifiers: ["git status"] }, ...more] }, ...(more.length ? { "/work/other": { tool_approvals: more } } : {}) } });
  const allowed = [{ kind: "extension-permission-access", extensionName: "user:slash-rc" }];
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(copilot, name)), { recursive: true }); fs.writeFileSync(path.join(copilot, name), text); }
  assert.match(cli("uninstall", "copilot"), /isn't in GitHub Copilot CLI/);

  const said = cli("install", "copilot");
  for (const step of ["/settings experimental on", "/slash-rc", 'user:slash-rc"']) assert.ok(said.includes(step), step);
  assert.match(cli("install"), /copilot +GitHub Copilot CLI +\(installed\)/);
  assert.deepEqual(fs.readdirSync(mine).sort(), ["extension.json", "extension.mjs"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(mine, "extension.json"), "utf8")), { version: 1, initialization: "module", commands: [{ name: "slash-rc", description: "Follow and steer this session from your phone" }] });
  assert.match(fs.readFileSync(path.join(mine, "extension.mjs"), "utf8"), /current\/adapters\/copilot\/main\.mjs/);
  cli("install", "copilot"); // over itself

  // As Copilot runs it, with its SDK: the files work from where they are, and say so when slash-rc is gone.
  const sdk = path.join(copilot, "node_modules", "@microsoft", "copilot-sdk");
  fs.mkdirSync(sdk, { recursive: true });
  fs.writeFileSync(path.join(sdk, "package.json"), JSON.stringify({ name: "@microsoft/copilot-sdk", type: "module", exports: { "./extension": "./extension.js" } }));
  fs.writeFileSync(path.join(sdk, "extension.js"), `export async function joinSession({ interaction, permissions }) {
    const run = () => Promise.resolve(interaction.commands[0].handler({ args: "status" })).then(() => process.exit(0));
    setTimeout(run, 20);
    return { sessionId: "s1", rpc: {}, on() {}, getEvents: async () => [], log: async (text) => console.log(interaction.commands[0].name, !!permissions, text) };
  }`);
  const launch = () => spawnSync(process.execPath, [path.join(mine, "extension.mjs")], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home }, input: "" });
  assert.match(launch().stdout, /^slash-rc true This version of Copilot CLI doesn't have what slash-rc needs/);
  fs.renameSync(path.join(state, "current"), path.join(state, "away"));
  assert.match(launch().stdout, /^slash-rc false slash-rc isn't where it was when it was put in here\. Put it in again: slash-rc install copilot/);

  fs.writeFileSync(path.join(copilot, "permissions-config.json"), JSON.stringify(approvals(allowed)), { mode: 0o600 });
  assert.match(cli("uninstall", "copilot"), /is no longer in GitHub Copilot CLI/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(copilot, "permissions-config.json"), "utf8")), approvals());
  assert.equal(fs.statSync(path.join(copilot, "permissions-config.json")).mode & 0o777, 0o600);
  assert.ok(!fs.existsSync(mine));
  for (const [name, text] of Object.entries(files)) assert.equal(fs.readFileSync(path.join(copilot, name), "utf8"), text);

  // In a home that had nothing of Copilot's, nothing stays.
  fs.rmSync(copilot, { recursive: true });
  cli("install", "copilot");
  cli("uninstall", "copilot");
  assert.ok(!fs.existsSync(copilot));
  fs.rmSync(home, { recursive: true });
});

test("the plugin for Copilot brings the extension, and nothing of the one for Claude Code", () => {
  const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, ".github", "plugin", "plugin.json"), "utf8"));
  assert.equal(plugin.name, "slash-rc");
  assert.ok(fs.existsSync(path.join(ROOT, plugin.extensions, "slash-rc", "extension.mjs")));
  assert.deepEqual([plugin.skills, plugin.hooks], [[], {}]);
  assert.ok(fs.existsSync(path.join(ROOT, plugin.extensions, "slash-rc", "../../main.mjs")), "where the extension looks for it");
});
