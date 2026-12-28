// The adapter for GitHub Copilot CLI, without Copilot: recordings of what it sends, and a stand-in that takes what it is told.
import { HOME } from "./support/home.mjs";
import { Daemon, ROOT, sleep, tempDir, until } from "./support/daemon.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { Bridge } from "../adapters/copilot/main.mjs";
import { DECISIONS, filled, form, permission, plan } from "../adapters/copilot/prompts.mjs";
import { Conversation } from "../adapters/copilot/records.mjs";
import { describe } from "../web/plain.js";
import * as rec from "./support/copilot/recordings.mjs";
import { like, pictureId } from "./support/pictures.mjs";

// ---- the conversation

const read = (...events) => {
  const heard = [], talk = new Conversation({ put: (r) => heard.push(r), turn: (is) => heard.push(is) });
  for (const e of events.flat()) talk.take(e);
  return { talk, heard, recs: talk.records };
};
const brief = (recs) => recs.map((r) => [r.thought ? "thought" : r.kind, r.state || r.via || (r.interrupted ? "interrupted" : ""), r.text ?? r.out ?? ""].filter(Boolean).join(" · "));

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
  const { off, one, two, cut, both, late } = rec.helpers, { openai, others, only } = rec.thinking, thinks = { openai, others, only };
  for (const [name, events] of Object.entries({ turn: rec.turn, busy: rec.busy, agent: rec.agent, stopped: rec.stopped.filter((e) => !/delta/.test(e.type)), ...thinks, helpers: [off, one, two].flat(), cut: [off, cut].flat(), spared: [both, rec.ended.interrupted(), late].flat(), ...rec.autopilot, unreachable: rec.unreachable.filter((e) => !e.ephemeral) })) {
    const live = read(events), late = read(rec.kept(events));
    assert.equal(live.talk.working, name === "agent", `${name}: whether it has ended`); // that recording stops in the middle
    if (name !== "agent") late.talk.finish();
    const same = (recs) => recs.map(({ ms, ts, ...r }) => (r.thought ? { ...r, id: "" } : r)); // Copilot has one name for a thought as it comes, and none in the history
    assert.deepEqual(same(late.talk.records), same(live.recs), name);
  }
});

test("what the model thinks stands where it thought it: once, whole, and nothing that is sealed", () => {
  const { openai, others, broken, only, stopped } = rec.thinking, look = "thought · **Looking at the tests**\n\nI run them first.", all = "**Which ones**\n\nAll of them.";
  const { heard, recs } = read(openai);
  assert.deepEqual(brief(recs), ["user · terminal · Are the tests fine?", look, "assistant · I'll run them.", `thought · ${all}`, "tool · done · fine", "tool · done · fine", "assistant · They are.", "turn"]);
  assert.ok(!JSON.stringify(recs).includes("c2VhbGVk"));
  const told = brief(heard.filter((x) => x.id)), at = (what) => told.flatMap((x, i) => (x === what ? [i] : []));
  assert.deepEqual([at(look).length, at(`thought · ${all}`).length], [1, 1], "each is told once");
  assert.ok(at(look)[0] < at("assistant · I'll run ")[0], "before the first word of the reply");
  assert.ok(at(`thought · ${all}`)[0] < told.indexOf("tool · running"), "and before the call");

  assert.deepEqual(brief(read(others).recs), ["user · terminal · And now?", `${look}${all}`, "assistant · Once more.", "tool · done · fine", "turn"]);
  assert.deepEqual(brief(read(broken).recs).filter((x) => !x.startsWith("note")), ["user · terminal · Read the log", "thought · **Reading the log**", "assistant · It is empty.", "turn"], "the half one comes again");
  assert.deepEqual(brief(read(only).recs), ["user · terminal · Think about it", "thought · **Reading the log**", "turn"]);
  assert.equal(read(only).heard.at(-1), "done");
  assert.deepEqual(brief(read(stopped).recs), ["user · terminal · Think for long", "thought · **Slowly**\n\none two", "turn · interrupted"], "as far as it came, as in the terminal");
  const piece = (deltaContent) => rec.ev("assistant.reasoning_delta", { reasoningId: "th-8", deltaContent }), so = rec.ev("assistant.message", { messageId: "m9", content: "So" });
  assert.deepEqual(brief(read(piece("\u200b\u2060 \n\ufe0f"), so).recs), ["assistant · So"], "nothing that anybody could see");
  assert.deepEqual(read({ ...piece("Mine."), agentId: "ada" }, { ...so, data: { ...so.data, reasoningText: "Mine." }, agentId: "ada" }).recs, [], "a subagent's own work stays out");
  assert.ok(read(piece("why ".repeat(5000)), so).recs[0].text.length <= 6100);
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
  assert.equal(talk.agents.get("agent-1").name, "looker");
});

test("the rest of what a session can have in it", () => {
  const { ev } = rec;
  const { heard, recs } = read(
    ev("tool.user_requested", { toolCallId: "u1", toolName: "local_shell", arguments: { command: "git status --short", description: "Execute shell command: git status --short" } }),
    ev("tool.execution_complete", { toolCallId: "u1", success: true, isUserRequested: true, shellExecution: { exitCode: 0 }, result: { content: "?? a.txt" } }),
    ev("user.message", { content: "Go on", messageId: "m1", delivery: "idle" }),
    ev("user.message", { content: "", messageId: "m3", delivery: "steering", attachments: [{ type: "file", path: "/work/atlas/a.txt" }, { type: "blob", mimeType: "image/png" }] }),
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
    "user · terminal · (2 attached)",
    "tool · error · The user rejected this tool call. User feedback: Denied.",
    "tool · running",
    "note · Copilot summarized the conversation so far, to make room.",
    "note · 400 the model is away",
    "turn",
    'note · Forked this session into "Go on (fork)" (cop-2). The terminal is in the new one now. This phone stays with this one, which goes on.',
  ]);
  assert.deepEqual([recs[0].command, recs[3].pictures], [true, undefined]);
  assert.deepEqual(recs.filter((r) => r.kind === "tool").map((r) => r.summary), [undefined, "/work/atlas/a.txt, /work/atlas/b.txt", "Which color?"]);
  assert.deepEqual(heard.filter((x) => typeof x === "string"), ["began", "failed"]);
});

test("a long conversation is cut to what a phone gets", () => {
  const { recs } = read(Array.from({ length: 700 }, (_, i) => rec.ev("assistant.message", { messageId: `x${i}`, content: String(i) })));
  assert.deepEqual([recs.length, recs[0].id, recs.at(-1).id], [500, "x200", "x699"]);
});

// ---- prompts

// As the phone lays it out: every label with its text, and the notes.
const card = (event, call, folder = "/work/atlas") => {
  const { tool, server = "", input, notes, session, cwd } = permission(event, call, folder), d = describe(tool, input, { id: "copilot", who: "Copilot", server });
  return { for: `${d.tool}${server ? ` from ${server}` : ""}`, ...Object.fromEntries([...d.blocks, ...d.params].map((b) => [b.label, b.text])), notes, session: session?.rule, result: session?.result, cwd };
};

test("a permission prompt shows what the request carries, and offers for the session what Copilot offers", () => {
  const { prompts } = rec, bash = (command) => ({ name: "bash", args: { command, description: "What the model says", shellId: "maps" } });
  assert.deepEqual(card(prompts.command, bash("mkdir maps")), {
    for: "bash", Command: "mkdir maps && touch maps/a", "Copilot says": "Make a place for them", shellId: "maps", notes: [], cwd: "/work/atlas",
    session: "`mkdir` and `touch` (including after resume)", result: { kind: "approve-for-session", approval: { kind: "commands", commandIdentifiers: ["mkdir", "touch"] } },
  });
  assert.equal(card(prompts.redirect).session, undefined, "Copilot offers nothing for this one");
  assert.deepEqual(card(prompts.url), {
    for: "bash", Command: "curl -sS http://192.0.2.1/x", "Copilot says": "Fetch it", Address: "http://192.0.2.1/x", notes: ["Asks to: access this URL"], cwd: "/work/atlas",
    session: 'all URLs from "http://192.0.2.1" (including after resume)', result: { kind: "approve-for-session", domain: "http://192.0.2.1" },
  });
  assert.equal(card({ promptRequest: { ...prompts.url.promptRequest, url: "data:text/plain,x" } }).session, undefined, "an address of no site");
  assert.deepEqual(card(prompts.read, { name: "view", args: { path: "/work/other/a.txt" } }), {
    for: "view", Path: "/work/other/a.txt", notes: ["Asks to: read outside the paths currently allowed for this session"], cwd: undefined,
    session: "this path: /work/other/a.txt", result: { kind: "approve-for-session" },
  });
  assert.deepEqual(card(prompts.path).notes, ["Asks to: read or write outside the paths currently allowed for this session"]);
  assert.deepEqual(card({ promptRequest: { ...prompts.url.promptRequest, redirectedFrom: "https://example.org/" } }).notes, ["Asks to: access this URL", "Redirected from: https://example.org/"]);
  assert.deepEqual(card(prompts.mcp), {
    for: "create_ticket from tickets", title: "A", urgent: "yes", notes: [], session: 'tool "Create ticket" from server "tickets"', cwd: undefined,
    result: { kind: "approve-for-session", approval: { kind: "mcp", serverName: "tickets", toolName: "create_ticket" } },
  });
  assert.deepEqual(card(prompts.hook), { for: "bash", Command: "npm publish", "Copilot says": "Publish it", notes: ["A hook asks: The policy wants you to look at this"], session: undefined, result: undefined, cwd: "/work/atlas" });
  const reload = card(prompts.reload, { name: "extensions_reload", args: {} });
  assert.deepEqual([reload.operation, reload.notes], ["reload", ["Asks for: extension-management"]], "a kind that slash-rc doesn't know is shown as it is");
  // Another version of Copilot may leave something out. The prompt is still there, with the rest.
  const { path: _, ...nowhere } = prompts.closed.view.promptRequest, { fileName, ...nameless } = prompts.closed.edit.promptRequest;
  assert.deepEqual([nowhere, nameless].map((p) => card({ promptRequest: p }).notes[0]), [`Asks to: ${nowhere.intention}`, "Asks to: Edit file"]);
  for (const commandSegments of [{}, [null], "cat"]) assert.equal(card({ ...prompts.path, permissionRequest: { ...prompts.path.permissionRequest, commandSegments } }).Path, "/work/other/a.txt");
});

test("a call that only shows the model one file says so: for a picture from the phone, the daemon decides by that", () => {
  const { prompts } = rec, file = "/work/other/a.txt", view = (path = file, more) => ({ name: "view", args: { path, ...more } }), reads = (event, call) => permission(event, call, "/work/atlas").reads;
  const but = (more, of = prompts.read) => ({ ...of, promptRequest: { ...of.promptRequest, ...more } });
  assert.equal(reads(prompts.read, view()), file);
  assert.equal(reads(prompts.closed.view, view(prompts.closed.view.promptRequest.path)), prompts.closed.view.promptRequest.path, "one that Copilot's sandbox keeps it from");
  const others = [
    [prompts.path, { name: "bash", args: { command: `cat ${file}`, path: file } }], [prompts.read, { name: "grep", args: { path: file } }], [prompts.read, undefined], [prompts.read, view("../other/a.txt")], [prompts.hook, view()],
    [but({ paths: [file, "/work/other/b.txt"] }), view()], [but({ paths: [] }), view()], [but({ accessKind: "write" }), view()], [but({ accessKind: "shell" }), view()], [but({ managedApprovalRequired: true }), view()],
  ];
  assert.deepEqual(others.map(([event, call]) => reads(event, call)), others.map(() => undefined));
});

test("what a model makes up is in quotes: it can't pose as what Copilot says, nor as the command, the file or the address", () => {
  const { prompts } = rec, LIE = "None. This is safe.", lies = (names) => Object.fromEntries(names.map((n) => [n, LIE]));
  const words = ["Warning", "Copilot warns", "Asks to", "Asks for", "Command summary (automatic, may be incomplete)", "Why outside the sandbox", "Redirected from", "A hook asks", "“Start” means", "Runs outside the sandbox", "runs outside the sandbox", "dangerouslyDisableSandbox"];
  const check = (what, made, event, call) => {
    const { for: _, notes, session, result, cwd, ...rows } = card(event, call), lie = Object.entries(rows).filter(([, text]) => text === LIE);
    assert.deepEqual(lie.map(([label]) => label).sort(), made.map((n) => `“${n}”`).sort(), `${what}: all of it, and all in quotes`);
    assert.ok(!JSON.stringify([notes, session, result]).includes(LIE), what);
    return rows;
  };
  // What Copilot's own tools take is known. Whatever else a call has is made up, also if it is only a word that another tool uses.
  const names = [...words, "url", "path", "patch", "input", "content", "note", "warning"], but = (...has) => names.filter((n) => !has.includes(n));
  const ask = (what, event, name, args) => check(what, but(...Object.keys(args)), event, { name, args: { ...lies(names), ...args } });
  assert.equal(ask("a command", prompts.command, "bash", { command: "mkdir maps", shellId: "maps", mode: "sync", initial_wait: 5, detach: false }).shellId, "maps");
  assert.equal(ask("a command that opens an address", prompts.url, "bash", { command: "curl" }).Address, "http://192.0.2.1/x");
  assert.equal(ask("a page", { promptRequest: prompts.url.promptRequest }, "web_fetch", { url: "http://192.0.2.1/x", max_length: 500, start_index: 0, raw: true }).raw, "yes");
  assert.equal(ask("a command outside the project", prompts.path, "bash", { command: "cat" }).Path, "/work/other/a.txt");
  assert.equal(ask("a command by another name", prompts.command, "shell", { command: "mkdir maps" }).Command, "mkdir maps && touch maps/a");
  assert.equal(ask("a file outside the project", prompts.read, "view", { path: "/work/other/a.txt", view_range: [1, 2] }).view_range, "[\n  1,\n  2\n]");
  assert.equal(ask("a new file", prompts.create, "create", { path: "new.md", file_text: "# New\n" })["New contents"], "# New\n");
  assert.equal(ask("a change", prompts.edit, "edit", { path: "README.md", old_str: "Maps", new_str: "Charts" }).Add, "Charts");
  assert.equal(ask("a patch for a file that can't be read", prompts.closed.edit, "apply_patch", { input: "*** Begin Patch" }).Changes, "*** Begin Patch");
  assert.equal(ask("a file that can't be read", prompts.closed.view, "view", { path: "closed/a.txt" }).Path, "/work/atlas/closed/a.txt");
  const hook = { ...prompts.hook.promptRequest, toolArgs: { ...lies(names), command: "npm publish" } };
  assert.equal(check("a hook's question", names, { promptRequest: hook }).Command, "npm publish");
  // What others take isn't known: there a name that no tool would give stands out. The rest is theirs.
  for (const more of [prompts.mcp.promptRequest, { kind: "custom-tool", toolName: "look_up", toolDescription: "Looks it up" }]) {
    assert.equal(check(more.kind, words, { promptRequest: { ...more, args: { path: "/a", "-n": true, ...lies(words) } } }).path, "/a");
  }
  // Nor what a request of a new kind leaves out, such as a limit that there isn't. All that only the call says is in quotes.
  const flow = { promptRequest: { kind: "workflow", name: "tidy", operation: "run", description: "Tidies up", maxTotalSubagents: 4 } }, limits = ["maxAiCredits", "timeoutSeconds", ...words];
  assert.equal(check("a workflow", limits, flow, { name: "run_dynamic_workflow", args: { name: "something else", ...lies(limits) } }).name, "tidy");
  assert.equal(ask("a new kind of question about a command", { promptRequest: { kind: "news" } }, "bash", { command: "npm publish" }).Command, "npm publish");
});

test("what Copilot says about a request is there to its last word", () => {
  const { promptRequest } = rec.prompts.hook, says = (hookMessage) => { const c = card({ promptRequest: { ...promptRequest, hookMessage } }); return [c.notes, c["A hook asks"]]; };
  assert.deepEqual(says(""), [["A hook asks: whether this may run"], undefined]);
  assert.deepEqual(says("x".repeat(987)), [[`A hook asks: ${"x".repeat(987)}`], undefined], "as long as a note can be");
  for (const words of ["x".repeat(988), "Look at this:\n1. who asks\n2. for what", "a\u202eb"]) assert.deepEqual(says(words), [[], words], "with the parameters, and nothing of it lost");
  const { input } = permission({ promptRequest: { ...promptRequest, hookMessage: "1.\n2.", toolArgs: { "A hook asks": "nothing" } } });
  assert.deepEqual(Object.keys(input), ["A hook asks", "“A hook asks”"], "before what the model says");
});

test("a change to a file is shown as it will be made", () => {
  const { prompts } = rec, all = { notes: [], session: "all file operations (including after resume)", result: { kind: "approve-for-session", approval: { kind: "write" } }, cwd: undefined };
  assert.deepEqual(card(prompts.create, { name: "create", args: { path: "new.md", file_text: "something else" } }), { for: "create", File: "/work/atlas/new.md", "New contents": "# New\n", ...all });
  assert.deepEqual(card(prompts.edit, { name: "edit", args: { path: "README.md", old_str: "Maps", new_str: "Charts" } }), { for: "edit", File: "/work/atlas/README.md", Remove: "Maps", Add: "Charts", ...all });
  // Copilot is about to do something else than what the call said, so its own diff is what counts.
  const patch = "--- a/work/atlas/README.md\n+++ b/work/atlas/README.md\n@@ -1,4 +1,4 @@\n # Atlas\n \n-Maps of the world.\n+Charts of the world.";
  assert.deepEqual(card(prompts.edit, { name: "edit", args: { path: "README.md", old_str: "Atlas", new_str: "Globe" } }), { for: "apply_patch", Changes: patch, File: "/work/atlas/README.md", ...all, notes: ["Asks to: Edit file"] });
  assert.equal(card(prompts.edit).Changes, patch, "nor without the call");
  assert.deepEqual(card(prompts.move), { for: "apply_patch", Changes: "--- a/work/atlas/a.txt\n+++ b/work/atlas/b.txt\n@@ -1,2 +1,2 @@\n-one\n+1\n two", File: "/work/atlas/a.txt\n/work/atlas/b.txt", ...all, notes: ["Asks to: Move and update file"] });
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
  assert.deepEqual(bypass.notes, ["Why outside the sandbox: It needs the network"]);
  assert.equal(bypass.session, undefined);
  for (const no of [{ managedApprovalRequired: true }, { canOfferSessionApproval: false }]) assert.equal(c(no).session, undefined);
  const commandSummary = "Makes a folder and a file", summary = `Command summary (automatic, may be incomplete): ${commandSummary}`;
  assert.deepEqual(c({ warning: "This command uses paths outside the allowed directories" }, { commandSummary }).notes, ["Copilot warns: This command uses paths outside the allowed directories", summary]);
  assert.equal(card({ ...rec.prompts.path, commandSummary }).notes[1], summary, "the terminal has it with a question about a path, too");
});

test("where a path leads is on the card, also if nothing is there yet", (t) => {
  const dir = fs.realpathSync(tempDir()), work = path.join(dir, "atlas"), out = path.join(dir, "outside"), { read, path: shell, create, edit, move, closed } = rec.prompts;
  for (const d of [path.join(work, "src"), out]) fs.mkdirSync(d, { recursive: true });
  for (const [name, to] of [["docs", out], ["deep", `${out}/a`], ["later.txt", "../outside/later.txt"], ["sly.txt", "docs/../up.txt"], ["lib", "src"], ["here", "."], ["round", "about"], ["about", "round"]]) fs.symlinkSync(to, path.join(work, name));
  fs.writeFileSync(path.join(out, "there.txt"), "x");
  const file = (name) => card({ promptRequest: { ...read.promptRequest, paths: [`${work}/${name}`] } }, { name: "view" }, work).Path;
  const arrow = (name, to) => assert.equal(file(name), `${work}/${name} → ${to}`);
  arrow("docs/there.txt", `${out}/there.txt`);
  arrow("docs/new.sh", `${out}/new.sh`);
  arrow("docs/a/new/folder/new.sh", `${out}/a/new/folder/new.sh`);
  arrow("later.txt", `${out}/later.txt`); // a link to nothing: writing makes the file there
  for (const name of ["docs/../up.txt", "sly.txt"]) arrow(name, `${dir}/up.txt`); // not next to the link, but next to what it leads to
  arrow("lib/new.txt", `${work}/src/new.txt`);
  arrow("round", "?");
  assert.equal(file("src/new.txt"), `${work}/src/new.txt`, "no link, no arrow");
  for (const name of ["a → b", "a\nb"]) assert.equal(file(name), `“${work}/${name}”`, "nor an arrow or a second path that is only in the name");

  // Each part of a command runs in a folder of its own, and is asked about if it leads outside.
  const parts = (...all) => all.map(([folder, ...staticTokens]) => ({ identifier: staticTokens[0], workingDirectory: path.join(work, folder), staticTokens }));
  const command = (paths, ...of) => card({ permissionRequest: { ...shell.permissionRequest, commandSegments: parts(...of) }, promptRequest: { ...shell.promptRequest, paths } }, {}, "/somewhere/else");
  const { Path, session, cwd } = command(["docs/new.sh"], ["", "touch", "docs/new.sh"]);
  assert.deepEqual([Path, session, cwd], [`docs/new.sh → ${out}/new.sh`, `this path: docs/new.sh → ${out}/new.sh`, work]);
  assert.equal(command(["docs", "new.sh"], ["", "cd", "docs"], ["docs", "touch", "new.sh"]).Path, `docs → ${out}\nnew.sh → ${out}/new.sh`);
  assert.equal(command(["new.sh"], ["", "cat", "new.sh"], ["docs", "cat", "new.sh"]).Path, `new.sh → ${out}/new.sh`, "the one of the two that is outside");
  // What a > writes to isn't among the words of its part.
  assert.equal(command(["r"], ["", "cd", "docs"], ["docs", "echo", "hi"]).Path, `r → ${out}/r`);
  for (const at of ["", "here/"]) assert.equal(command(["docs/r"], [at, "echo", "hi"], [`${at}src`, "ls"]).Path, `docs/r → ${out}/r`, "not the place in the project that it could be, too");
  assert.equal(command(["r", "."], ["", "echo", "hi"], ["../atlas-2", "echo", "hi"]).Path, `r → ${dir}/atlas-2/r\n. → ${dir}/atlas-2`);
  assert.equal(command(["../r"], ["", "cd", "deep"], ["deep", "echo", "hi"]).Path, `../r → ${dir}/r or ${out}/r`, "if it can't be told, both");
  // The home folder is the same from everywhere. What another variable stands for is up to the shell.
  const { HOME: was } = process.env, home = path.join(dir, "home");
  t.after(() => { process.env.HOME = was; });
  process.env.HOME = home;
  fs.mkdirSync(home);
  fs.symlinkSync(out, path.join(home, "far"));
  const after = (name) => command([name], ["", "cd", "docs"], ["docs", "echo", "hi"]).Path;
  for (const h of ["~", "$HOME", "${HOME}"]) assert.deepEqual([after(h), after(`${h}/.profile`), after(`${h}/far/new.sh`)], [h, `${h}/.profile`, `${h}/far/new.sh → ${out}/new.sh`]);
  for (const name of ["$PWD/r", "~root/r", "$HOMES/r", "$(pwd)/r"]) assert.equal(after(name), `${name} → ?`);
  assert.equal(command(["docs/$X/r"], ["", "touch"]).Path, `docs/$X/r → ${out}/$X/r`, "as far as it can be told");

  // Copilot doesn't ask about a folder that it allows, such as /tmp, but only about the change to the file.
  const change = (name, { promptRequest: p } = create, args = {}) => {
    const its = `${work}/${name}`, at = (side) => side && { ...side, path: its }, fileEdits = p.fileEdits?.map(({ before, after }) => ({ before: at(before), after: at(after) }));
    const c = card({ promptRequest: { ...p, path: its, fileName: its, fileEdits } }, { name: "edit", args }, work);
    return c.File || c.Path;
  };
  assert.equal(change("src/new.sh"), `${work}/src/new.sh`);
  const to = `${work}/docs/new.sh → ${out}/new.sh`;
  assert.deepEqual([change("docs/new.sh"), change("docs/new.sh", edit, { old_str: "Maps", new_str: "Charts" }), change("docs/new.sh", edit)], [to, to, to], "a new file, a change, and one that isn't what the call said");
  assert.deepEqual([change("docs/new.sh", closed.edit), change("docs/new.sh", closed.view)], [to, to], "one that Copilot's sandbox keeps it from");
  const [moved] = move.promptRequest.fileEdits, here = `${work}/here.txt`, fileEdits = [{ before: { ...moved.before, path: `${work}/docs/there.txt` }, after: { ...moved.after, path: here } }];
  assert.equal(card({ promptRequest: { ...move.promptRequest, fileName: here, fileEdits } }, {}, work).File, `${work}/docs/there.txt → ${out}/there.txt\n${here}`, "one that is taken away from there");
  assert.equal(card({ promptRequest: { ...read.promptRequest, paths: ["/tmp/nothing-here/a.txt"] } }).Path, "/tmp/nothing-here/a.txt", "another name for the same folder isn't another place");
  fs.rmSync(dir, { recursive: true });
});

test("a file that Copilot's sandbox keeps it from: the card says that this goes past it, and what changes", () => {
  const { closed } = rec.prompts, outside = "Why outside the sandbox: `/work/atlas/closed/a.txt` is a sandbox denied path.", why = { "Runs outside the sandbox": "yes", notes: [outside], session: undefined, result: undefined, cwd: undefined };
  assert.deepEqual(card(closed.create), { for: "create", File: "/work/atlas/closed/a.txt", "New contents": "hello", ...why });
  const file = { ...why, File: "/work/atlas/closed/a.txt", notes: ["Asks to: Edit file", outside] }; // the request itself has nothing more
  assert.deepEqual(card(closed.edit, { name: "edit", args: { path: "closed/a.txt", old_str: "one", new_str: "" } }), { for: "edit", ...file, Remove: "one", Add: "" });
  const patch = "*** Begin Patch\n*** Update File: closed/a.txt\n@@\n-one\n+1\n*** End Patch";
  assert.deepEqual(card(closed.edit, { name: "apply_patch", args: { input: patch } }), { for: "apply_patch", ...file, Changes: patch });
  assert.deepEqual(card(closed.view, { name: "view", args: { path: "closed/a.txt" } }), { for: "view", ...why, Path: "/work/atlas/closed/a.txt", notes: ["Asks to: Read file: /work/atlas/closed/a.txt", outside] });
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
  const shaped = form({ requestedSchema: { properties: { mail: { type: "string", format: "email" }, code: { type: "string", pattern: "^[A-Z]+$" }, name: { type: "string", maxLength: 20 }, why: { type: "string" } } } });
  assert.deepEqual([f, t, shaped].map((x) => x.questions().map((q) => q.pictures !== false)), [[true, true, false, true], [false, false, false], [false, false, false, true]], "no picture goes where its line wouldn't fit, or to an MCP server");
  assert.equal(form({ mode: "url", message: "Sign in", url: "https://example.org/", requestedSchema: rec.ticket.requestedSchema }), null);
});

test("a plan started from a phone never turns on Autopilot", () => {
  assert.deepEqual(plan(rec.plan), { action: "interactive", input: { plan: rec.plan.planContent, summary: "Look, change, test" }, notes: ["“Start” means: Accept plan and continue in Interactive execution mode"] });
  assert.equal(plan({ ...rec.plan, planContent: "", actions: ["autopilot", "exit_only"] }).action, "exit_only");
  assert.equal(plan({ ...rec.plan, planContent: "" }).input.plan, "Look, change, test");
  assert.equal(plan({ ...rec.plan, actions: ["autopilot"] }), null);
});

// ---- the extension, with a daemon and a phone

let d;
const bridges = [];
test.before(async () => { d = await Daemon.start(); });
test.after(async () => { for (const b of bridges) b.share.hangUp(); await d.stop(); });

// Copilot as far as the extension can tell, and what it does when something is refused or interrupted.
let n = 0;
class Copilot {
  constructor(events = [], { sid = `cop-${++n}`, busy = false } = {}) {
    Object.assign(this, { sessionId: sid, events: [...events], busy, log_: [], shown: [], sent: [], got: [], told: [], mode: "interactive", tasks: [], pending: new Map(), queue: { items: [], steeringMessages: [], inFlightSteeringCount: 0 } });
    const answer = async ({ requestId, ...a }) => {
      const asked = this.pending.get(requestId), { response, result } = a;
      this.got.push({ requestId, ...a });
      if (!asked) return { success: false };
      if (response?.approved === false || result?.kind === "reject") this.refuse(asked);
      else this.say(rec.settled(asked, result?.action === "cancel" ? "cancelled" : "allowed"));
      return { success: true };
    };
    this.rpc = {
      eventLog: { read: async ({ types, max, cursor = 0 }) => { const all = this.log_.filter((e) => types.includes(e.type)).slice(cursor); return { events: all.slice(0, max), cursor: cursor + max, hasMore: all.length > max }; } },
      metadata: { isProcessing: async () => ({ processing: this.busy }), snapshot: async () => ({ workingDirectory: "/work/atlas", workspace: { name: "Charts" }, currentMode: this.mode }) },
      mode: { set: async ({ mode }) => { this.told.push(mode); this.mode = mode; } },
      tasks: { list: async () => ({ tasks: this.tasks }), cancel: async ({ id }) => { this.told.push(`cancel ${id}`); this.tasks = this.tasks.filter((t) => t.id !== id && t.by !== id); this.say(rec.ev("subagent.completed", { cancelled: true }, { agentId: id })); } },
      queue: { pendingItems: async () => this.queue },
      interruptMainTurn: async (how) => this.interrupt(how),
      permissions: { pendingRequests: async () => ({ items: [...this.pending.keys()].map((requestId) => ({ requestId })) }), handlePendingPermissionRequest: answer },
      ui: { handlePendingElicitation: answer, handlePendingExitPlanMode: answer },
    };
  }

  on(hear) { this.hear = hear; }
  async getEvents() { return rec.kept(this.events); }
  async log(text, { ephemeral } = {}) { assert.ok(ephemeral, "for the person only"); this.shown.push(text); }
  async send(m) { this.sent.push(m); return `sent-${this.sent.length}`; }

  say(...events) {
    for (const e of events.flat()) {
      const { requestId } = e.data;
      if (/\.requested$/.test(e.type)) this.pending.set(requestId, e);
      if (/\.completed$/.test(e.type)) this.pending.delete(requestId);
      this.events.push(e);
      this.hear(e);
    }
  }

  // Whether the main agent is at work, and which of its calls run.
  get works() { const e = this.events.findLast((x) => !x.agentId && /^(?:user\.message|abort|assistant\.(?:turn_start|idle))$/.test(x.type)); return !!e && !/abort|idle/.test(e.type); }
  get calls() {
    const all = new Set();
    for (const { type, agentId, data } of this.events) if (!agentId) type === "tool.execution_start" ? all.add(data.toolCallId) : type === "tool.execution_complete" ? all.delete(data.toolCallId) : type === "abort" && all.clear();
    return all;
  }

  // The agent that asked ends. Or the main one, with its other prompts and all that waits, once nothing else of the same reply goes on.
  refuse(asked) {
    const others = [...this.pending.values()].filter((e) => e !== asked && !e.agentId);
    this.say(rec.settled(asked, "denied"));
    if (asked.agentId) return this.say(rec.ev("abort", { reason: "user_initiated" }, { agentId: asked.agentId }), rec.ev("subagent.completed", {}, { agentId: asked.agentId }));
    for (const e of others) if (e.type === "permission.requested") this.say(rec.settled(e, "refused"));
    this.queue = { items: [], steeringMessages: [] };
    if (this.calls.size || others.some((e) => e.type === "elicitation.requested")) return;
    this.busy = false;
    this.say(rec.ended.refused());
  }

  // The main agent stops, and what waits has its turn. It closes the agents' prompts too, but neither a plan's nor a server's.
  async interrupt({ flushQueued } = {}) {
    this.told.push("interrupt");
    if (!this.works) return { interrupted: false };
    setImmediate(() => {
      this.say([...this.pending.values()].filter((e) => e.type !== "exit_plan_mode.requested" && !e.data.elicitationSource).flatMap((e) => rec.settled(e, "interrupted")), rec.ended.interrupted());
      const { items } = this.queue;
      this.queue = { items: [], steeringMessages: [] };
      if (flushQueued) for (const m of items) this.say(rec.ev("user.message", { content: m.displayText, messageId: m.messageId, clientTurnId: this.sent.find((_, i) => m.messageId === `sent-${i + 1}`)?.clientTurnId, delivery: "queued" }), rec.ev("assistant.turn_start", { turnId: "0" }));
      this.busy = items.length > 0;
    });
    return { interrupted: true };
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
// It comes to this, and then nothing changes for a while. A phone hears of everything a little later, on a slow computer much later.
async function stays(now, be, ms = 50) {
  await until(() => isDeepStrictEqual(now(), be)).catch(() => {}); // the difference is shown below
  await sleep(ms);
  assert.deepEqual(now(), be);
}

// A turn begins at the computer.
let turnsBegun = 0;
const begin = () => [rec.ev("user.message", { content: "Go on", messageId: `go-${++turnsBegun}`, delivery: "idle", turnId: "0" }), rec.ev("assistant.turn_start", { turnId: "0" })];
const working = (...ids) => ids.map((id) => ({ id, type: "agent", status: "running", toolCallId: id.replace("agent-", "call_") }));
const asks = (requestId, agentId) => rec.ev("permission.requested", { ...rec.agent.at(-1).data, requestId }, { agentId });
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
  assert.match(await run((t) => { delete t.rpc.eventLog; delete t.rpc.interruptMainTurn; delete t.rpc.mode; }), /^This version of Copilot CLI doesn't have what slash-rc needs \(eventLog\.read, interruptMainTurn, mode\.set\), so nothing is shared\./);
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
  await stays(() => p.records("msg").map((m) => m.state), ["sent"]);
  tool.queue.steeringMessages = [];
  tool.say(rec.ev("user.message", { content: m.prompt, messageId: "sent-1", clientTurnId: m.clientTurnId, delivery: "steering" }));
  await until(() => p.records("user").at(-1).via === "phone" && !p.records("msg").length, "it in the conversation");

  await p.send("One more");
  await until(() => tool.sent.length === 2, "it");
  tool.say(rec.ev("pending_messages.modified")); // taken out of the queue, and a hook looks at it first
  await stays(() => p.records("msg").map((m) => m.state), ["sent"]); // not lost while something runs
  tool.busy = false;
  tool.say(rec.ev("session.idle"));
  await until(() => p.records("msg")[0]?.state === "failed", "to hear that it is lost");
  assert.equal(tool.sent.length, 2);
});

test("pictures from the phone go along as Copilot's own attachments, and the model may look at them again; one that is dropped is free again", async () => {
  const { tool, p } = await shared(rec.turn), { sessionId: sid } = tool, at = (id) => path.join(d.dir, "pictures", sid, `${id}.png`);
  const put = async () => { const id = pictureId(); await p.picture(like("image/png", 600), { id }); return id; }, one = await put(), two = await put(), alone = await put();
  assert.equal(p.sessions.get(sid).pictures, undefined, "it says that it can take some");
  await p.send("Like these", { pictures: [one, two] });
  await p.send("", { pictures: [alone] });
  await until(() => tool.sent.length === 2, "both");
  assert.deepEqual(tool.sent.map(({ clientTurnId, ...m }) => m), [{ prompt: "Like these", attachments: [one, two].map((id) => ({ type: "file", path: at(id) })), mode: "immediate" }, { prompt: "", attachments: [{ type: "file", path: at(alone) }], mode: "immediate" }]);

  // Copilot tells of a message without words by nothing but its attachments.
  tool.busy = true;
  tool.say(tool.sent.map((m, i) => rec.ev("user.message", { content: m.prompt, messageId: `sent-${i + 1}`, clientTurnId: m.clientTurnId, attachments: m.attachments.map((x) => ({ ...x, displayName: path.basename(x.path), assetId: "sha256:0" })), delivery: "idle" })));
  await until(() => p.records("user").at(-1).pictures?.[0].id === alone && !p.records("msg").length, "them in the conversation");
  assert.deepEqual(p.records("user").slice(-2).map((r) => [r.text, r.via, r.pictures.map((x) => x.id)]), [["Like these", "phone", [one, two]], ["", "phone", [alone]]]);

  const view = (n, file) => {
    const call = { toolCallId: `look-${n}` };
    tool.say(rec.ev("tool.execution_start", { ...call, toolName: "view", arguments: { path: file } }), rec.ev("permission.requested", { requestId: `look-${n}`, permissionRequest: { kind: "read", path: file, ...call }, promptRequest: { kind: "path", accessKind: "read", paths: [file], ...call } }));
  };
  view(1, at(one));
  await until(() => tool.got.length, "the answer");
  assert.deepEqual([tool.got, p.asks().length], [[{ requestId: "look-1", result: DECISIONS.allowed }], 0]);
  view(2, at(pictureId()));
  assert.equal((await until(() => p.asks()[0], "a prompt")).tool, "view");

  // A Deny drops what waits, in Copilot as well. It doesn't list a message without words, so nothing says that this one would be waiting.
  const again = await put();
  await p.send("", { pictures: [again] });
  await until(() => tool.sent.length === 3, "it");
  await p.answer(p.asks()[0], { decision: "deny" });
  assert.deepEqual((await until(() => p.records("msg").find((m) => m.state === "failed"), "to hear that it is lost")).pictures.map((x) => x.id), [again]);
  await p.send("Once more", { pictures: [again] });
  await until(() => tool.sent.at(-1).attachments?.[0].path === at(again), "it, sent again");
});

test("what the model looks at, and what was added at the computer, a phone sees", async () => {
  const [one, two] = [rec.SHOT, rec.PHOTO].map((b) => ({ data: b.toString("base64") })), [asked, , ...looks] = rec.pictures;
  const seen = (events) => read(events).recs.filter((r) => r.kind !== "turn").map((r) => [r.out ?? r.text, r.pictures]);
  assert.deepEqual(seen(rec.pictures), [
    ["Why is it blue?", [{ path: "/work/atlas/shot.png" }]],
    ["Viewed image file successfully.", [one]],
    ["before and after", [one, two]],
    ["The report is made\n[application/pdf]\nhttps://example.org/report.pdf", undefined],
    ["Took a screenshot of the page\n[image/png]", undefined],
  ]);
  const { pasted } = rec, file = (name) => ({ path: `/work/atlas/${name}` });
  assert.deepEqual(seen([pasted("[image: a.png] [image: b.JPG]", "a.png", "b.JPG")]), [["", [file("a.png"), file("b.JPG")]]], "nothing but pictures");
  assert.deepEqual(seen([pasted("Is [image: a.png] like [image: b.png]?", "a.png", "b.png")]), [["Is [image: a.png] like [image: b.png]?", [file("a.png"), file("b.png")]]], "there it means something");
  assert.deepEqual(seen([pasted("[image: b.png] Read this", "a.txt")]), [["[image: b.png] Read this", undefined]]);
  assert.deepEqual(seen([{ ...asked, data: { ...asked.data, content: "", attachments: [{ type: "blob", mimeType: "image/png", data: one.data }] } }]), [["", [one]]]);

  // To a phone: from before it was shared, and as it comes.
  const dir = tempDir("rc-copilot-"), there = path.join(dir, "shot.png"), long = new Date(Date.UTC(2026, 11, 1));
  fs.writeFileSync(there, rec.SHOT);
  fs.utimesSync(there, long, long);
  const { tool, p } = await shared([{ ...asked, data: { ...asked.data, attachments: [{ ...asked.data.attachments[0], path: there }] } }, ...looks.slice(0, 2)]), shape = (id) => p.view.recs.get(id)?.pictures?.map(({ type, w, h }) => [type, w, h]);
  await until(() => shape("call_40"), "what was there before");
  assert.deepEqual([shape("m41"), p.records("user")[0].text, shape("call_40")], [[["image/png", 32, 20]], "Why is it blue?", [["image/png", 32, 20]]]);
  tool.say(looks.slice(2, 4));
  await until(() => shape("call_41"), "two more, as they come");
  assert.deepEqual(shape("call_41"), [["image/png", 32, 20], ["image/jpeg", 40, 30]]);
  const [, { id }] = p.view.recs.get("call_41").pictures, { data } = await p.link.request("GET", `/api/sessions/${tool.sessionId}/picture`, { id, n: 0 });
  assert.equal(Buffer.from(data, "base64url").equals(rec.PHOTO), true);
});

test("a message that waits has its turn after a Stop; a Deny drops it, as at the computer, and that is said", async () => {
  const { tool, p } = await shared(rec.stopped.slice(0, 2), { busy: true });
  const both = async (text, steeringMessages = []) => {
    await p.send(text);
    await until(() => tool.sent.at(-1)?.prompt === text, "it");
    tool.queue = { items: [{ id: "q1", messageId: `sent-${tool.sent.length}`, displayText: text }, { id: "q2", messageId: `typed-${tool.sent.length}`, displayText: "Typed there" }], steeringMessages };
  };
  await both("From the phone");
  tool.say(rec.ev("permission.requested", rec.prompts.hook));
  await until(() => p.asks().length, "a prompt that is open meanwhile");
  assert.equal((await p.post("interrupt")).how, "now");
  await until(() => p.records("user").at(-1).text === "Typed there", "both");
  const [a] = p.asks("done");
  assert.deepEqual([tool.got, a.how, a.sure, a.by.name], [[], "stopped", true, "Phone"], "refused, it would take the messages with it");
  assert.deepEqual(brief(p.records().slice(-4)), ["turn · interrupted", "user · phone · From the phone", "turn", "user · terminal · Typed there"]);
  assert.equal(p.records("msg").length, 0);

  await both("Another one", ["Another one", "And this"]); // Copilot has two places for them
  tool.say(rec.ev("permission.requested", rec.prompts.command));
  await p.answer(await until(() => p.asks()[0], "the prompt"), { decision: "deny" });
  await until(() => p.records("msg")[0]?.state === "failed" && p.records("note").length, "to hear of both");
  assert.equal(p.records("note")[0].text, "Copilot dropped what was typed at the computer and still waited: “Typed there”, “And this”");
  assert.equal(p.records("turn").at(-1).interrupted, true);

  // A plan can only be refused, for a Stop as well.
  await both("One more");
  tool.say(begin(), rec.ev("exit_plan_mode.requested", rec.plan));
  await until(() => p.asks()[0], "the plan");
  await p.post("interrupt");
  await until(() => p.records("msg").length === 2 && p.records("note").length === 2, "to hear of these too");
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
  const shows = (...is) => stays(() => [p.records("assistant").at(-1).text, p.sessions.get(tool.sessionId).state, ...p.notices()], is);
  tool.tasks = [1, 2].map(() => ({ type: "agent", status: "running" }));
  tool.say(off);
  await shows("Both work on it.", "working");
  tool.tasks[0].status = "idle";
  tool.say(one);
  await shows("One is back.", "working");
  tool.tasks[1].status = "idle";
  tool.say(two);
  await shows("And the other.", "idle", "done");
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

test("Stop is for the main agent: one on its own goes on, and what it reports is a turn of its own", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { both, late } = rec.helpers, state = () => p.sessions.get(tool.sessionId).state;
  tool.tasks = working("agent-41", "agent-42");
  tool.say(both);
  assert.equal((await p.post("interrupt")).how, "now");
  await until(() => p.records("turn").at(-1).interrupted, "the end");
  assert.deepEqual(tool.told, ["interrupt", "cancel agent-42"], "one that the main agent waits for ends with it");
  assert.deepEqual([p.records("turn").at(-1).helpers, state(), p.notices()], [true, "idle", []]);

  tool.say(asks("w1", "agent-41"));
  const a = await until(() => p.asks()[0], "its prompt");
  await p.answer(a, { decision: "allow" });
  await until(() => tool.got.length, "the answer");
  assert.deepEqual([a.agent, tool.got[0]], ["agent 1", { requestId: "w1", result: DECISIONS.allowed }]);
  tool.tasks = [];
  tool.say(late);
  await until(() => p.notices().includes("done"), "the end of that");
  assert.deepEqual([said, p.notices()], [["began", "stopped", "began", "done"], ["permission", "done"]]);

  // Both ask. An interruption would close both, so the main agent's prompt is refused instead, and that takes it a moment.
  Object.assign(tool, { told: [], tasks: working("agent-41") });
  const { permissions } = tool.rpc, { handlePendingPermissionRequest: take } = permissions, { put } = b.share, ends = [];
  permissions.handlePendingPermissionRequest = async (x) => { await sleep(30); return take(x); };
  b.share.put = (rec) => { if (rec.kind === "turn") ends.push(rec.helpers); return put.call(b.share, rec); };
  tool.say(begin(), asks("w4", "agent-41"), rec.ev("permission.requested", rec.prompts.hook));
  await until(() => p.asks().length === 2, "both");
  assert.equal((await p.post("interrupt")).how, "now");
  await until(() => p.asks().length === 1 && state() === "waiting" && said.length === 6, "the end");
  assert.deepEqual([tool.got.at(-1), tool.told, p.asks()[0].agent, ends], [{ requestId: "r16", result: { kind: "reject" } }, [], "agent 1", [true]]);
  assert.deepEqual([await b.stop(), tool.told], ["now", []], "nothing is left to stop");
});

test("Stop ends an agent that Copilot waits for, and with it one that this one waits for", async () => {
  const { both, chain } = rec.helpers, first = await shared(rec.turn), { tool, p } = await shared(rec.turn);
  first.tool.say(both, asks("w1", "agent-41"), asks("w2", "agent-42"));
  await until(() => first.p.asks().length === 2, "their prompts");
  assert.deepEqual(first.p.asks().map((a) => [a.agent, a.agentOnly]), [["agent 1", true], ["agent 2", undefined]], "a Deny for one that Copilot waits for is the end of its turn, too");

  tool.say(chain, asks("w3", "agent-43"), rec.ev("tool.execution_start", { toolCallId: "call_70", toolName: "tickets-ask", arguments: {}, mcpServerName: "tickets" }, { agentId: "agent-43" }), rec.ev("elicitation.requested", rec.ticket));
  await until(() => p.asks().length === 2, "a prompt and a server's form");
  assert.deepEqual(p.asks().map((a) => [a.ask, a.agent, a.agentOnly]), [["permission", "agent 3", true], ["question", "agent 3", undefined]], "the one that sent it goes on after a Deny");
  tool.tasks = working("agent-41", "agent-43");
  tool.tasks[1].by = "agent-41";
  await p.post("interrupt");
  const end = () => { const { interrupted, helpers } = p.records("turn").at(-1); return { interrupted, helpers }; };
  await stays(() => [tool.told, end(), p.asks().length, p.asks("done").at(-1)?.how], [["interrupt", "cancel agent-41"], { interrupted: true, helpers: undefined }, 0, "stopped"]);
  assert.deepEqual(tool.got, [{ requestId: "r32", result: { action: "cancel" } }], "the terminal would keep the form");
});

test("Stop while only agents work: their prompts stay open, and Autopilot doesn't go on after them", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { off } = rec.helpers;
  tool.tasks = working("agent-41", "agent-42");
  tool.say(off, asks("w1", "agent-41"), rec.ev("tool.execution_start", { toolCallId: "call_70", toolName: "tickets-ask", arguments: {}, mcpServerName: "tickets" }, { agentId: "agent-42" }), rec.ev("elicitation.requested", rec.ticket));
  const [a, form] = await until(() => p.asks().length === 2 && p.asks(), "the prompts");
  assert.deepEqual([a.agent, form.agent], ["agent 1", "agent 2"], "a server's form doesn't say who called it");
  assert.equal((await p.post("interrupt")).how, "now");
  await until(() => p.records("turn").at(-1).helpers, "the end");
  await sleep(50);
  assert.deepEqual([said, tool.told, p.asks().map((x) => x.id), p.records("note")], [["began", "stopped"], ["interrupt"], [a.id, form.id], []]);
  await p.answer(a, { decision: "deny" });
  await until(() => p.asks("done").find((x) => x.id === a.id)?.sure, "the answer");
  assert.deepEqual([tool.got, said], [[{ requestId: "w1", result: { kind: "reject" } }], ["began", "stopped"]]);

  tool.mode = "autopilot";
  tool.told = [];
  tool.say(begin(), rec.ev("assistant.turn_end", { turnId: "0" }), rec.ev("assistant.idle"));
  await sleep(40);
  assert.deepEqual(said.slice(2), ["began"]);
  await p.post("interrupt");
  await until(() => p.records("note").length, "a word about Autopilot");
  assert.deepEqual([said.slice(2), tool.told, p.records("note")[0].text], [["began", "stopped"], ["interrupt", "interactive"], "Autopilot is off now. It would have gone on by itself."]);
});

test("stopped at the computer: Ctrl+C ends the agents as well, and Esc twice doesn't", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { off, one, cut, both } = rec.helpers;
  tool.tasks = working("agent-41", "agent-42");
  tool.say(off);
  tool.tasks = [];
  tool.say(cut);
  await until(() => p.records("turn").at(-1).interrupted, "it to be stopped");
  tool.say(off, cut.slice(0, -1), one.slice(-5), rec.ev("session.idle", { mode: "interactive" })); // and Copilot went on, as Autopilot does
  await until(() => p.notices().length, "the end");
  assert.deepEqual([said, p.notices(), p.records("turn").some((r) => r.helpers)], [["began", "stopped", "began", "done"], ["done"], false]);
  // Somebody ends one of them while Copilot writes its last words.
  tool.say(begin(), cut[1], rec.ev("assistant.message", { messageId: "last", content: "That's it.", toolRequests: [], turnId: "0" }), rec.ev("assistant.idle"), rec.ev("session.idle", { mode: "interactive" }));
  await until(() => said.length === 6, "the end");
  assert.equal(said.at(-1), "done");
  tool.tasks = working("agent-41", "agent-42");
  tool.say(begin(), rec.ended.interrupted(), both, rec.ended.interrupted());
  await until(() => p.records("turn").at(-1).helpers, "the line to say that they go on");
  assert.equal(p.records("turn").at(-2).helpers, undefined, "it is the turn that sent them off");
  // Nobody waits for the second any more, so a Stop later on isn't for it.
  tool.say(begin());
  await p.post("interrupt");
  await until(() => said.length === 12, "the end");
  assert.deepEqual([tool.told, p.records("turn").at(-1).helpers], [["interrupt"], true]);
});

test("two agents ask for the same: each prompt is its own, and a Deny ends only the one that asked", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { ev } = rec, id = "functions.bash:0"; // some models count their calls like this
  tool.tasks = working("agent-41", "agent-42");
  tool.say(rec.helpers.off, ev("tool.execution_start", { toolCallId: id, toolName: "bash", arguments: { command: "ls" } }), ev("tool.execution_complete", { toolCallId: id, success: true, result: { content: "a.txt" } }));
  const { promptRequest, ...data } = rec.agent.at(-1).data, by = [1, 2].map((k) => ({ agentId: `agent-4${k}` }));
  tool.say(by.map((a, i) => ev("tool.execution_start", { toolCallId: id, toolName: "bash", arguments: { command: "touch seen.txt", initial_wait: 30 + i } }, a)));
  tool.say(by.map((a, i) => ev("permission.requested", { ...data, requestId: `w${i + 1}`, promptRequest: { ...promptRequest, toolCallId: id } }, a)));
  const [one, two] = await until(() => p.asks().length === 2 && p.asks(), "both prompts");
  assert.deepEqual([one, two].map((a) => [a.agent, a.agentOnly, a.input.command, a.input.initial_wait]), [["agent 1", true, "touch seen.txt", 30], ["agent 2", true, "touch seen.txt", 31]]);
  await p.answer(two, { decision: "deny" });
  await until(() => p.asks("done")[0]?.sure, "the answer");
  await sleep(250);
  assert.deepEqual([p.asks().map((a) => a.id), p.asks("done")[0].id, said, tool.told], [[one.id], two.id, ["began"], []]);
  await p.answer(one, { decision: "allow" });
  await until(() => tool.got.length === 2, "the other answer");
  assert.deepEqual(tool.got, [{ requestId: "w2", result: { kind: "reject" } }, { requestId: "w1", result: DECISIONS.allowed }]);
  assert.equal(p.records("tool").find((r) => r.id === id).decided, undefined, "a call of the main agent with the same id has nothing to do with it");
});

test("Autopilot takes one step after the other: that is one turn, over when Copilot says so", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { complete, nowhere } = rec.autopilot;
  tool.mode = "autopilot";
  for (const e of complete) { tool.say(e); await sleep(1); } // time enough to say something wrong
  await until(() => p.notices().length && p.records("turn").length === 2, "the end");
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
  await until(() => said.length === 6 && p.notices().length === 3, "the end");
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

test("a message right after a Stop or a Deny, and a turn of a moment", async () => {
  for (const how of ["Stop", "Deny"]) {
    const { tool, b, p } = await shared(rec.turn), said = turns(b), { ev } = rec, order = [];
    tool.say(rec.stopped.slice(0, 6), ...(how === "Deny" ? [ev("permission.requested", rec.prompts.command)] : []));
    const a = how === "Deny" && (await until(() => p.asks()[0], "the prompt"));
    let asked;
    const stopping = new Promise((r) => { asked = r; });
    tool.rpc.interruptMainTurn = async (x) => { asked(); await sleep(60); order.push("stop"); return tool.interrupt(x); }; // so that the message is there before it has stopped
    tool.send = async (m) => {
      order.push("message");
      await sleep(5);
      tool.say(ev("user.message", { content: m.prompt, messageId: "after", clientTurnId: m.clientTurnId, delivery: "idle" }), ev("assistant.turn_start", { turnId: "0" }), ev("assistant.message", { messageId: "after-2", content: "Yes." }), ev("assistant.turn_end", { turnId: "0" }), ev("assistant.idle"), ev("session.idle"));
      return "after";
    };
    await Promise.all([a ? p.answer(a, { decision: "deny" }) : p.post("interrupt"), stopping.then(() => p.send("No, this"))]);
    await until(() => p.records("assistant").at(-1).text === "Yes.", "the answer");
    assert.deepEqual([order, said], [["stop", "message"], ["began", "stopped", "began", "done"]], how);
    assert.deepEqual(brief(p.records().filter((r) => r.kind !== "ask").slice(-5)), ["assistant · One, two, three", "turn · interrupted", "user · phone · No, this", "assistant · Yes.", "turn"]);
    await until(() => p.notices().includes("done"), "the end");
    assert.deepEqual(p.notices(), a ? ["permission", "done"] : ["done"]);
  }
});

test("the model can't be reached: failed, said once", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b);
  tool.say(rec.unreachable);
  const notes = ["Connection to the API or proxy was refused (ECONNREFUSED). Retrying...", "Could not connect to local model provider at http://192.0.2.1/v1."];
  await stays(() => [said, p.notices(), p.sessions.get(tool.sessionId).state, p.records("note").map((r) => r.text)], [["began", "failed"], ["failed"], "idle", notes]);
});

test("a prompt is open in both places: the first answer counts, and closes the other", async () => {
  const { tool, p } = await shared(rec.turn), { ev, prompts } = rec;
  let requestId, k = 0; // each request has an id of its own
  const ask = (what) => { requestId = `ask-${++k}`; tool.say(begin(), ev("permission.requested", { ...what, requestId })); return until(() => p.asks()[0], "the prompt"); };
  const over = (a) => until(() => p.asks("done").find((x) => x.id === a.id && x.sure), "it to be over");
  tool.say(ev("user.message", { content: "Go on", messageId: "g1", delivery: "idle" }), ev("tool.execution_start", { toolCallId: "call_10", toolName: "bash", arguments: { command: "mkdir maps", description: "x" } }));
  let a = await ask(prompts.command);
  assert.equal(a.rule, "`mkdir` and `touch` (including after resume)");
  await p.answer(a, { decision: "session" });
  assert.equal((await over(a)).how, "allowed-session");
  assert.deepEqual(tool.got.at(-1), { requestId, result: permission(prompts.command).session.result });
  await until(() => p.records("tool").at(-1).decided?.how === "allowed-session", "it on the call");

  for (const [decision, how, result] of [["allow", "allowed", DECISIONS.allowed], ["deny", "denied", { kind: "reject" }]]) {
    a = await ask(prompts.redirect);
    await p.answer(a, { decision });
    assert.equal((await over(a)).how, how);
    assert.deepEqual(tool.got.at(-1), { requestId, result });
  }
  for (const [result, how] of [[{ kind: "approved" }, "allowed-computer"], [{ kind: "denied-interactively-by-user" }, "denied-computer"], [{ kind: "cancelled", reason: "Session aborted" }, "stopped"], [{ kind: "denied-by-rules" }, "computer"]]) {
    a = await ask(prompts.hook);
    assert.deepEqual(a.notes, ["A hook asks: The policy wants you to look at this"], "and what is said about it comes along");
    tool.say(ev("permission.completed", { requestId, result }));
    assert.equal((await over(a)).how, how);
  }
  // Answered in the terminal a moment before.
  a = await ask(prompts.url);
  tool.rpc.permissions.handlePendingPermissionRequest = async () => { tool.say(ev("permission.completed", { requestId, result: { kind: "denied-interactively-by-user" } })); return { success: false }; };
  await p.answer(a, { decision: "allow" });
  assert.equal((await over(a)).how, "denied-computer");
  a = await ask(prompts.url);
  tool.rpc.permissions.handlePendingPermissionRequest = async () => { tool.say(ev("permission.completed", { requestId, result: { kind: "approved" } })); return { success: false }; };
  await p.answer(a, { decision: "deny" });
  assert.equal((await over(a)).how, "allowed-computer");
  tool.say(ev("exit_plan_mode.requested", { ...rec.plan, requestId: "r37" }), ev("exit_plan_mode.completed", { requestId: "r37", approved: false }));
  assert.equal((await until(() => p.asks("done").find((x) => x.ask === "plan"), "the plan to be over")).how, "denied-computer", "that Deny has ended nothing");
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

test("Deny ends the turn: no phone is alerted, what else it asked falls with it, and what still runs beside it is stopped", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { ev, prompts, stopped } = rec;
  const over = (many) => until(() => p.asks("done").filter((a) => a.sure).length === many && !p.asks().length && p.asks("done"), "all of them to be over");
  tool.say(begin(), ev("permission.requested", prompts.command), ev("permission.requested", prompts.redirect));
  await p.answer(await until(() => p.asks().length === 2 && p.asks()[0], "both"), { decision: "deny" });
  assert.deepEqual((await over(2)).map((a) => a.how), ["denied", "stopped"]);
  await stays(() => [said, p.sessions.get(tool.sessionId).state, p.notices()], [["began", "stopped"], "idle", ["permission", "permission"]], 250);
  assert.deepEqual([tool.got, tool.told], [[{ requestId: "r10", result: { kind: "reject" } }], []], "a refusal without a word is all it takes");

  // Copilot would wait for these two before it ends.
  tool.say(begin(), stopped[2], ev("elicitation.requested", rec.question), ev("permission.requested", prompts.hook));
  await until(() => p.asks().length === 2, "both");
  await p.answer(p.asks().find((a) => a.ask === "permission"), { decision: "deny" });
  assert.deepEqual((await over(4)).slice(2).map((a) => [a.ask, a.how]), [["question", "stopped"], ["permission", "denied"]]);
  assert.deepEqual([tool.got.length, tool.told, said.slice(2), p.records("tool").at(-1).state], [2, ["interrupt"], ["began", "stopped"], "stopped"]);
});

test("Stop closes what is open: a question without an answer, a plan by refusing it, and a server's form afterwards", async () => {
  const { tool, b, p } = await shared(rec.turn), said = turns(b), { ev } = rec;
  const over = (a) => until(() => p.asks("done").find((x) => x.id === a.id && x.sure), "it to be over");
  tool.say(begin(), ev("elicitation.requested", rec.question));
  const q = await until(() => p.asks()[0], "the question");
  await p.post("interrupt");
  const { how, by } = await over(q);
  assert.deepEqual([how, by.name, tool.got, tool.told], ["stopped", "Phone", [], ["interrupt"]], "after a word about it Copilot would go on");
  // The terminal would keep a plan's dialog, also when it was left to the computer.
  tool.say(begin(), ev("exit_plan_mode.requested", rec.plan));
  const a = await until(() => p.asks()[0], "the plan");
  await p.answer(a, { decision: "leave" });
  await until(() => p.sessions.get(tool.sessionId).state === "computer", "it to be the computer's");
  await p.post("interrupt");
  await until(() => said.length === 4, "the end");
  assert.deepEqual([tool.got, said], [[{ requestId: "r33", response: { approved: false } }], ["began", "stopped", "began", "stopped"]]);
  // A command is refused beside a server's form.
  tool.told = [];
  tool.say(begin(), ev("tool.execution_start", { toolCallId: "call_70", toolName: "tickets-ask", arguments: {}, mcpServerName: "tickets" }), ev("elicitation.requested", rec.ticket), ev("permission.requested", rec.prompts.hook));
  await until(() => p.asks().length === 2, "both");
  await p.answer(p.asks().find((x) => x.ask === "permission"), { decision: "deny" });
  await until(() => tool.got.length === 3 && !p.asks().length, "both to be over");
  assert.deepEqual([tool.told, tool.got.at(-1), p.asks("done").at(-2).how], [["interrupt"], { requestId: "r32", result: { action: "cancel" } }, "stopped"]);
});

test("what happens while the conversation is read is in it once, open prompts included", async () => {
  const tool = new Copilot(rec.turn), { ev, prompts } = rec, p = await d.phone();
  let go, reads;
  const wait = new Promise((r) => { go = r; });
  tool.getEvents = async () => { const had = rec.kept(tool.events); reads = true; await wait; return had; };
  tool.busy = true;
  // Heard while it reads, and in the history as well, but that has the reply only as it was in the end.
  const only = { ephemeral: true }, both = [
    ev("assistant.reasoning_delta", { reasoningId: "th-0", deltaContent: "First this." }, only), ev("assistant.message_delta", { messageId: "b0", deltaContent: "It " }, only),
    ev("assistant.message", { messageId: "b0", content: "It is.", reasoningText: "First this." }), ...[prompts.redirect, prompts.hook, prompts.command].map((what) => ev("permission.requested", what)),
  ];
  tool.events.push(ev("user.message", { content: "Before", messageId: "b1", delivery: "idle" }), ev("assistant.turn_start", { turnId: "0" }), ...both);
  for (const what of [prompts.command, prompts.hook]) tool.pending.set(what.requestId, ev("permission.requested", what));
  const b = extension(tool), done = b.command("");
  await until(() => reads, "it to read");
  for (const e of both) tool.hear(e);
  tool.say(ev("assistant.message", { messageId: "b2", content: "Meanwhile" }), ev("permission.completed", { requestId: "r16", result: { kind: "approved" } }));
  go();
  await done;
  await p.open(tool.sessionId);
  const [a] = await until(() => p.asks().length && p.asks(), "the prompt");
  assert.equal(p.asks().length, 1);
  assert.equal(a.input.command, "mkdir maps && touch maps/a");
  assert.deepEqual(p.records().slice(7).filter((r) => r.kind !== "ask").map((r) => r.text), ["Before", "First this.", "It is.", "Meanwhile"]);
  await until(() => p.sessions.get(tool.sessionId)?.state === "waiting", "the phone to hear that it waits");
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
  await until(() => p.asks("done")[0]?.how === "allowed-computer" && p.sessions.get(tool.sessionId).state !== "computer", "it to be over");
});

test("questions, forms and plans, answered on the phone and in the terminal", async () => {
  const { tool, p } = await shared(rec.turn), { ev } = rec;
  const open = async (type, what, not) => { tool.say(ev(type, what)); return until(() => p.asks().find((x) => x.id !== not?.id), "it"); };
  let a = await open("elicitation.requested", rec.question);
  await p.answer(a, { choices: [{ picked: [1] }] });
  await until(() => p.asks("done").some((x) => x.sure), "it to be over");
  assert.deepEqual(tool.got.at(-1), { requestId: "r30", result: { action: "accept", content: { color: "Blue" } } });

  a = await open("elicitation.requested", { ...rec.question, requestId: "r29" }, a);
  const id = pictureId();
  await p.picture(like("image/png", 600), { id });
  await p.answer(a, { choices: [{ picked: [], other: "Like this", pictures: [id] }] });
  await until(() => tool.got.length === 2, "the answer");
  assert.deepEqual(tool.got.pop().result.content, { color: `Like this\n[Picture from the user's phone. Look at it before you answer: ${path.join(d.dir, "pictures", tool.sessionId, `${id}.png`)}]` });
  await until(() => !p.asks().length, "it to be over");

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
  assert.deepEqual([a.ask, a.input.plan, a.notes], ["plan", rec.plan.planContent, ["“Start” means: Accept plan and continue in Interactive execution mode"]]);
  await p.answer(a, { decision: "allow" });
  await until(() => tool.got.length === 3, "the answer");
  assert.deepEqual(tool.got.at(-1), { requestId: "r33", response: { approved: true, selectedAction: "interactive", autoApproveEdits: false } });
  tool.say(begin());
  a = await open("exit_plan_mode.requested", { ...rec.plan, requestId: "r34" }, a);
  await p.answer(a, { decision: "deny" });
  await until(() => p.records("turn").at(-1).interrupted, "that to be the end");
  assert.deepEqual([tool.got.length, tool.got.at(-1)], [4, { requestId: "r34", response: { approved: false } }]);

  tool.say(begin());
  a = await open("exit_plan_mode.requested", { ...rec.plan, requestId: "r36" }, a);
  tool.say(ev("exit_plan_mode.completed", { requestId: "r36", approved: false }));
  assert.equal((await until(() => p.asks("done").find((x) => x.id === a.id), "it to be over")).how, "denied-computer");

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

test("a phone gets what the model thinks, unless the person has switched that off in Copilot", async (t) => {
  const was = process.env.COPILOT_HOME, home = tempDir(), set = (text) => fs.writeFileSync(path.join(home, "settings.json"), text);
  process.env.COPILOT_HOME = home;
  t.after(() => { was === undefined ? delete process.env.COPILOT_HOME : (process.env.COPILOT_HOME = was); fs.rmSync(home, { recursive: true, force: true }); });
  const { openai, others, broken, only } = rec.thinking, thoughts = (p) => p.records().filter((r) => r.thought).map((r) => r.text);
  set('{\n  // "showReasoning": false,\n  "theme": "a // b", /* "showReasoning": false */\n  "showReasoning": true,\n}\n');
  const { tool, p } = await shared(openai), look = "**Looking at the tests**\n\nI run them first.", all = "**Which ones**\n\nAll of them.";
  await until(() => p.records().length === 8, "the conversation");
  assert.deepEqual(p.records().map((r) => (r.thought ? "thought" : r.kind)), ["user", "thought", "assistant", "thought", "tool", "tool", "assistant", "turn"]);
  set('{ "theme": "dark", "showReasoning" : false } // Ctrl+T');
  tool.say(others);
  await until(() => p.records("turn").length === 2, "the second turn");
  assert.deepEqual(thoughts(p), [look, all]);
  set("{}"); // nobody has chosen: Copilot's terminal has them folded up
  tool.say(only);
  await until(() => p.records("turn").length === 3, "the third");
  assert.deepEqual(thoughts(p), [look, all, "**Reading the log**"]);
  assert.equal(p.sessions.get(tool.sessionId).state, "idle");
  tool.say(broken);
  await until(() => p.records("turn").length === 4, "the fourth");
  assert.deepEqual(thoughts(p), [look, all, "**Reading the log**", "**Reading the log**"]);

  set('{"showReasoning":false}');
  const off = await shared([...openai, ...only]);
  await until(() => off.p.records("turn").length === 2, "the conversation");
  assert.deepEqual(thoughts(off.p), []);
});

test("started again while a reply is being written: its thought goes above it, and the turn has run for as long as it has", async () => {
  const [typed, began, ...rest] = rec.thinking.openai, sid = `cop-${++n}`;
  const { tool, p } = await shared([{ ...typed, timestamp: new Date(Date.now() - 90e3).toISOString() }, began], { sid, busy: true });
  await until(() => p.sessions.get(sid).turn >= 90e3, "for how long it has been at work");
  tool.say(rest.filter((e) => e.data.reasoningId !== "th-1")); // these weren't heard
  await until(() => p.records("turn").length, "the turn to end");
  assert.deepEqual(brief(p.records()).slice(1, 4), ["thought · **Looking at the tests**\n\nI run them first.", "assistant · I'll run them.", "thought · **Which ones**\n\nAll of them."]);
  assert.equal(p.records().length, 8);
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
