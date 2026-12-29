// $slash-rc in the ChatGPT app, with a stand-in for the app's Codex (test/support/codex-app.mjs) and slash-rc's real daemon: whose line counts, what a
// phone sees, and what it can do through Codex's hooks and its queue. What Codex itself does with a hook's answer was tried with the real one.
import { Daemon, ROOT, freePort, sleep, tempDir, until, within } from "./support/daemon.mjs";
import { HOME } from "./support/home.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { AppServer } from "../adapters/codex/app-server.mjs";
import { appAbove, appOf, step } from "../adapters/codex/app.mjs";
import { Rollout, begins, head, request, running, turnOf } from "../adapters/codex/rollout.mjs";
import { prove, proven } from "../lib/proof.mjs";
import { AppCodex, CWD, QUICK, program } from "./support/codex-app.mjs";
import { ITEMS } from "./support/codex.mjs";

const MARKS = path.join(HOME, "codex-app"), dir = tempDir();
const HISTORY = [{ id: "before", status: "completed", items: [ITEMS.typed, ITEMS.reply], startedAt: 1798322210, completedAt: 1798322211, durationMs: 31 }];
let d, p;
test.before(async () => {
  process.setMaxListeners(40); // each follower listens for the end of its process, and here they are all in one
  d = new Daemon(HOME, await freePort(), {});
  await d.up();
  p = await d.phone("iPhone");
});
test.after(() => d.stop());

// A session that somebody shares from the app, open on the phone.
async function shared(t, more, how) {
  const codex = new AppCodex(dir, { history: HISTORY, ...more }).follow(how);
  t.after(async () => { codex.quit(); await until(() => codex.left, "the follower to leave"); });
  codex.says = await codex.types("$slash-rc");
  await until(() => p.sessions.get(codex.sid)?.state === "idle", "the session on the phone");
  await p.open(codex.sid);
  return codex;
}
const seen = (from = 0) => p.records().slice(from).map((r) => [r.kind, r.text ?? r.name ?? r.ask ?? "", r.state, r.how].filter(Boolean).join(" "));
const has = (words, what = words) => until(() => seen().some((s) => s.includes(words)), what);
const had = new Set(), asked = () => until(() => p.asks().find((a) => !had.has(a.id)), "a prompt on the phone").then((a) => { had.add(a.id); return a; }); // the next one
const closed = (a) => until(() => p.records("ask").find((x) => x.id === a.id && x.state !== "open")?.how, "the prompt to close");
const verdict = (says) => says?.hookSpecificOutput?.decision?.behavior || says?.hookSpecificOutput?.permissionDecision || (says && !Object.keys(says).length ? "goes on" : says);
const why = (says) => says.hookSpecificOutput.decision?.message || says.hookSpecificOutput.permissionDecisionReason;

// ---- whose line counts

test("the app is known by who signed it and by who started it, and a terminal's Codex isn't it", async () => {
  const APP = "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT", HELPER = "/Applications/ChatGPT.app/Contents/Helpers/ChatGPT Helper.app/Contents/MacOS/ChatGPT Helper", CODEX = "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex";
  const look = (rows, { words = "codex -c features.x=true app-server --analytics-default-enabled", signed = () => true } = {}) => {
    const all = new Map(rows.map(([pid, parent, program]) => [pid, { pid, parent, program }])), asks = [];
    const see = { processes: async () => all, words: async () => words, signed: async (pid, name) => { asks.push(`${pid} ${name}`); return signed(pid); } };
    return appAbove(rows.at(-1)[0], see).then(async (codex) => ({ codex, app: await appOf(codex ?? rows.findLast(([, , program]) => /codex$/.test(program))?.[0], see), asks }));
  };
  const chain = [[700, 1, APP], [710, 700, HELPER], [720, 710, CODEX], [730, 720, "/bin/zsh"], [731, 730, "/bin/sh"], [732, 731, "node"]];
  const { codex, app, asks } = await look(chain);
  assert.deepEqual([codex, app.pid, app.app, app.program, asks], [720, 720, 700, CODEX, ["700 com.openai.codex", "710 com.openai.codex.helper"]]);
  assert.equal((await look([chain[0], [720, 700, CODEX], ...chain.slice(3)])).app.app, 700, "without the helper");
  for (const [what, rows, more] of [
    ["the app isn't OpenAI's", chain, { signed: (pid) => pid !== 700 }],
    ["the helper isn't", chain, { signed: (pid) => pid !== 710 }],
  ]) assert.deepEqual(await look(rows, more).then((x) => [x.codex, x.app]), [720, null], what);
  for (const [what, rows, more] of [
    ["a terminal's", [[50, 1, "/sbin/launchd"], [60, 50, "/bin/zsh"], [70, 60, "/opt/codex/bin/codex"], [80, 70, "/bin/sh"]], { words: "codex" }],
    ["one that a command in the app has started", [...chain.slice(0, 4), [740, 730, CODEX], [750, 740, "/bin/sh"]]],
    ["the app's other Codex, for sessions elsewhere", chain, { words: "codex exec-server --remote wss://example.org" }],
    ["one with a name like the app's, started by hand", [[60, 5, "/bin/zsh"], [700, 60, APP], ...chain.slice(1)]],
    ["no Codex at all", [[60, 1, "/bin/zsh"], [70, 60, "node"]]],
  ]) assert.deepEqual(await look(rows, more).then((x) => [x.codex, x.app]), [null, null], what);
  assert.equal(await appAbove(732, { processes: async () => new Map(), words: async () => "", signed: async () => true }), null, "the computer doesn't say");
});

test("a person's typing is what the session's file says it is", () => {
  const codex = new AppCodex(dir), of = (sid = codex.sid) => turnOf(codex.file, sid);
  for (const by of ["composer", "composer_queue", "composer_queue_run_now"]) assert.deepEqual([codex.begin(by), of()], [codex.turn, { turn: codex.turn, busy: false, typed: true }], by);
  for (const [what, by, more] of [["nothing said", null], ["the queue, where a phone's messages are", "queue"], ["a schedule", "automation"], ["a tool of the app's", "send_message_to_thread"], ["a subagent", "composer", { parent_turn_id: "x", initiating_agent_path: "/root", root_turn_id: "x" }], ["a subagent of nobody's", "composer", { initiating_agent_path: "/root" }]]) assert.deepEqual([codex.begin(by, more), of()], [codex.turn, { turn: codex.turn, busy: false, typed: false }], what);
  codex.begin();
  assert.equal(of("another"), null, "another session's file");
  codex.item("ContextCompaction", {});
  assert.equal(of().typed, true, "Codex can tidy up before it asks");
  codex.write("response_item", { type: "function_call", name: "exec_command", call_id: "c", arguments: "{}" });
  assert.deepEqual(of(), { turn: codex.turn, busy: true, typed: false }, "the model has been at work: the line was typed into a turn that runs, or a command says so");
  codex.end();
  assert.equal(of().typed, false);
  assert.throws(() => turnOf(path.join(dir, "none"), codex.sid));
  assert.equal(running(codex.file), null);
  assert.equal(running((codex.begin(), codex.file)), codex.turn);
  codex.quit();
});

test("nobody else can share it: not a queue, not somebody whose app can't be told, not while Codex works", async (t) => {
  const codex = new AppCodex(dir).follow(), on = async () => (await d.call("GET", "/local/status")).sessions.some((s) => s.sid === codex.sid);
  t.after(async () => { codex.quit(); await until(() => codex.left, "the follower to leave"); });
  for (const by of ["queue", "automation", null]) {
    const said = await codex.types("$slash-rc", { by });
    assert.equal(said.decision, "block");
    assert.match(said.reason, /nobody typed that into the ChatGPT app's message field just now, so nothing was changed\.\nIf you did, type \$slash-rc again/);
  }
  assert.match((await codex.types("$slash-rc confirm 123456", { by: "queue" })).reason, /nobody typed that/);
  codex.begin();
  codex.said("Fix the login");
  const busy = await codex.types("$slash-rc cloud", { busy: true });
  assert.equal(busy.decision, undefined, "blocking it would end what Codex does");
  assert.match(busy.hookSpecificOutput.additionalContext, /was for slash-rc.*Nothing has come of it.*ask them to type \$slash-rc again once you are done/s);
  const number = await codex.types("$slash-rc confirm 123456", { busy: true });
  assert.equal(number.decision, "block", "the model mustn't have the number");
  assert.match(number.reason, /Codex stopped, so that its model doesn't get the number/);
  assert.equal(await on(), false);
  assert.equal(codex.asked.length, 0, "and nothing was started for any of it");
  assert.match((await codex.types("$slash-rc status", { by: "queue" })).reason, /^Remote control is off for this session/, "which does no harm");
  assert.equal(await on(), false);
  assert.equal(fs.existsSync(MARKS), false);
});

test("the process that shares it takes nobody's word: a command of the model's can say what a hook says", async (t) => {
  const codex = new AppCodex(dir), on = async () => (await d.call("GET", "/local/status")).sessions.some((s) => s.sid === codex.sid);
  t.after(() => codex.quit());
  const says = async (more = {}, how = {}) => {
    codex.left = false;
    codex.follow(how);
    const { lines } = await codex.tells({ command: "", codex: codex.process.pid, proof: prove(), ...more }).answer;
    assert.equal(await on(), false);
    await until(() => codex.left, "it to leave");
    return lines[0];
  };
  codex.begin();
  assert.match(await says({}, { see: codex.see(false) }), /can't make sure that it is the ChatGPT app/);
  assert.match(await says({ codex: process.pid }), /nobody typed that/, "another Codex than the one that it was started by");
  const early = path.join(dir, "early.jsonl");
  fs.copyFileSync(codex.file, early);
  codex.said("Fix the login");
  codex.write("response_item", { type: "function_call", name: "exec_command", call_id: "c", arguments: "{}" });
  assert.match(await says(), /nobody typed that/, "the model is at work");
  assert.match(await says({ file: early, transcript_path: early, turn: codex.turn, cwd: CWD }), /nobody typed that/, "and nobody can show it another file, as it was or as they would like it to be");
  codex.end();

  // It can wait for the next line that somebody types, and say that it was this one. The file shows which it was a moment later.
  codex.left = false;
  codex.follow();
  codex.begin();
  const { answer } = codex.tells({ command: "", codex: codex.process.pid, proof: prove() });
  assert.match((await answer).lines[0], /^Remote control is on/);
  codex.said("Go on");
  await until(() => codex.left, "it to end");
  assert.equal(await on(), false);
});

test("a line for the process that shares it comes with a proof, which a command in Codex's sandbox can't have", async (t) => {
  const codex = new AppCodex(dir).follow(), on = async () => (await d.call("GET", "/local/status")).sessions.some((s) => s.sid === codex.sid);
  t.after(async () => { codex.quit(); await until(() => codex.left, "the follower to leave"); });
  codex.begin();
  const used = prove(), pid = codex.process.pid;
  assert.ok(proven(used));
  prove();
  const no = { nothing: undefined, "a wrong one": "0".repeat(64), "one that was used": used, "the name of somebody else's file": fs.readdirSync(path.join(HOME, "proof"))[0] };
  const refused = async (command) => { for (const [what, proof] of Object.entries(no)) assert.match((await codex.tells({ command, codex: pid, proof }).answer).lines[0], /^slash-rc has been updated\. Type \$slash-rc off, then \$slash-rc again\.$/, `${command}: ${what}`); };
  for (const command of ["", "pair", "cloud", "confirm 123456"]) await refused(command);
  assert.deepEqual([codex.asked.length, await on(), codex.left], [0, false, undefined], "nothing was started for that, and the line that somebody types next is still heard");
  assert.match((await codex.tells({ command: "status", codex: pid }).answer).lines[0], /^Remote control is off/);

  await until(() => codex.left, "it to leave, as nothing is shared");
  codex.left = false;
  codex.follow();
  assert.match((await codex.types("$slash-rc")).reason, /^Remote control is on/);
  await refused("pair");
  assert.equal(await on(), true, "and what is shared stays shared");
  assert.match((await codex.tells({ command: "off", codex: pid }).answer).lines[0], /off/);
});

// ---- the hook's first few milliseconds

test("the hook starts nothing for a session that isn't shared", () => {
  const home = tempDir(), state = path.join(home, ".slash-rc"), hook = path.join(state, "current", "adapters", "codex", "hook.sh"), trace = path.join(home, "started");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "adapters", "codex", "hook.sh"), hook);
  fs.writeFileSync(path.join(state, "slash-rc"), `#!/bin/sh\necho "$@" >> ${trace}\ncat > /dev/null\necho '{"started":true}'\n`, { mode: 0o755 });
  const run = (event) => { const { status, stdout } = spawnSync("/bin/sh", [hook], { input: JSON.stringify(event), encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } }); assert.equal(status, 0); return stdout.trim(); };
  const tool = { session_id: "01a2-atlas", turn_id: "t", hook_event_name: "PreToolUse", tool_name: "mcp__x__ask", tool_input: { prompt: "$slash-rc", session_id: "01a2-other" } };
  assert.equal(run(tool), "", "a tool's argument with that name isn't a person's line");
  fs.mkdirSync(path.join(state, "codex-app"));
  fs.writeFileSync(path.join(state, "codex-app", "01a2-other"), "1");
  assert.equal(run(tool), "", "another session is shared");
  assert.equal(run({ ...tool, session_id: "../../x" }), "");
  assert.equal(run({ ...tool, hook_event_name: "UserPromptSubmit", tool_input: undefined, prompt: "Go on" }), "");
  assert.equal(fs.existsSync(trace), false);
  fs.writeFileSync(path.join(state, "codex-app", "01a2-atlas"), "1");
  assert.equal(run(tool), '{"started":true}');
  assert.equal(run({ session_id: "01a2-new", hook_event_name: "UserPromptSubmit", prompt: "[$slash-rc](/skills/slash-rc/SKILL.md) status" }), '{"started":true}');
  assert.equal(fs.readFileSync(trace, "utf8"), "adapter codex hook\nadapter codex hook\n");
  fs.writeFileSync(path.join(state, "slash-rc"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  assert.equal(run(tool), "", "it breaks nothing if slash-rc can't start");
  assert.match(run({ session_id: "01a2-new", hook_event_name: "UserPromptSubmit", prompt: "$slash-rc" }), /slash-rc could not start/);
});

test("without anybody who follows it a session's hooks let Codex go on", async () => {
  fs.mkdirSync(MARKS, { recursive: true });
  fs.writeFileSync(path.join(MARKS, "left-behind"), "1");
  assert.equal(await step({ session_id: "left-behind", hook_event_name: "PreToolUse" }, async () => 1), null);
  assert.equal(fs.existsSync(MARKS), false, "and the next one doesn't even look");
  assert.equal(await step({ session_id: "never-there", hook_event_name: "PreToolUse" }), null);
});

// ---- what the file says

test("the session's file in the words of Codex's server", () => {
  const read = (codex) => { const said = [], r = new Rollout(codex.sid, (...m) => said.push(m)); fs.readFileSync(codex.file, "utf8").trim().split("\n").forEach((l, n) => r.entry(l, n)); return { said, r, items: said.filter(([m]) => m === "item/completed").map(([, x]) => x.item) }; };
  const codex = new AppCodex(dir);
  codex.begin();
  codex.said("Run the tests", "slash-rc:p5xgg95os4800000");
  codex.item("Reasoning", { summary_text: ["**Looking**"], raw_content: [] });
  codex.write("response_item", { type: "function_call", name: "exec_command", call_id: "c1", arguments: '{"cmd":"npm test"}' });
  codex.ran("npm test", { id: "c1", aggregated_output: "ok 1\n" });
  codex.write("response_item", { type: "function_call_output", call_id: "c1", output: "Output:\nok 1\n" });
  codex.item("FileChange", { changes: { [`${CWD}/a.txt`]: { type: "add", content: "one\n" }, [`${CWD}/b.txt`]: { type: "update", unified_diff: "@@ -1 +1 @@\n-1\n+2\n", move_path: null } }, status: "completed" });
  codex.item("McpToolCall", { server: "notes", tool: "add_note", arguments: { text: "milk" }, status: "completed", result: { content: [{ type: "text", text: "noted" }] } });
  codex.item("SubAgentActivity", { kind: "started", agent_thread_id: "helper", agent_path: "/root/writer" });
  codex.item("SomethingNew", {});
  codex.write("response_item", { type: "function_call", name: "update_plan", call_id: "c2", arguments: '{"plan":[{"step":"Read","status":"in_progress"}]}' });
  codex.write("response_item", { type: "function_call", name: "exec_command", call_id: "c3", arguments: '{"cmd":"make","additional_permissions":{"network":{"enabled":true}}}' });
  codex.reply("All pass.");
  const { said, r, items } = read(codex);
  assert.deepEqual(items.map((i) => i.type), ["userMessage", "reasoning", "commandExecution", "fileChange", "mcpToolCall", "subAgentActivity", "agentMessage"]);
  assert.deepEqual([items[0].clientId, items[0].content[0].text, items[2].command.at(-1), items[2].cwd, items[2].aggregatedOutput, items[6].text], ["slash-rc:p5xgg95os4800000", "Run the tests", "npm test", CWD, "ok 1\n", "All pass."]);
  assert.deepEqual(items[3].changes[1], { path: `${CWD}/b.txt`, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-1\n+2\n" });
  assert.deepEqual(said.filter(([m]) => !m.startsWith("item/")).map(([m]) => m), ["turn/started", "call/over", "turn/plan/updated"]);
  assert.equal(r.wantsMore, true, "a call that waits wants more than the hook is told");
  codex.end("task_complete", { error: { message: "the model is overloaded" } });
  assert.deepEqual(read(codex).said.at(-1)[1].turn.status, "failed");
  codex.quit();

  // An older session has the messages as events, and of its calls only what the model wrote and got back.
  const old = new AppCodex(dir, { old: true });
  old.begin();
  old.said("Run the tests");
  const calls = [["exec_command", '{"cmd":"npm test","workdir":"/work/atlas"}', "Chunk ID: 1a\nWall time: 0.1 seconds\nProcess exited with code 2\nOutput:\nno\n"], ["write_stdin", '{"session_id":1,"chars":""}', "Output:\n"], ["request_user_input", "{}", "{}"], ["notes_add", '{"text":"milk"}', "noted"]];
  calls.forEach(([name, args, output], n) => { old.write("response_item", { type: "function_call", name, call_id: `o${n}`, arguments: args }); old.write("response_item", { type: "function_call_output", call_id: `o${n}`, output }); });
  old.write("response_item", { type: "custom_tool_call", name: "apply_patch", call_id: "o9", input: "*** Begin Patch\n*** Add File: a.txt\n+one\n*** End Patch\n" });
  old.write("response_item", { type: "custom_tool_call_output", call_id: "o9", output: "Exit code: 0\nWall time: 0 seconds\nOutput:\nSuccess" });
  old.reply("Done.");
  const was = read(old);
  assert.equal(head(old.file).history_mode, "legacy");
  assert.deepEqual(was.items.map((i) => [i.type, i.tool || i.text || i.content[0].text, i.status].filter(Boolean).join(" ")), ["userMessage Run the tests", "dynamicToolCall exec_command failed", "dynamicToolCall notes_add completed", "dynamicToolCall apply_patch completed", "agentMessage Done."]);
  assert.deepEqual([was.items[1].arguments, was.items[1].contentItems[0].text, was.items[3].arguments.patch], [{ command: "npm test", workdir: CWD }, "no\n\n(exit code 2)", "*** Add File: a.txt\n+one"]);
  old.quit();
});

test("what Codex wants a yes for, as a prompt; and what only the app can ask", () => {
  const of = (tool_name, tool_input, more) => request({ tool_name, tool_input, cwd: CWD }, more);
  const { ask, key } = of("Bash", { command: "rm -rf build", description: "To start afresh", sandbox_permissions: "require_escalated" });
  assert.deepEqual(ask, { ask: "permission", tool: "exec_command", input: { command: "rm -rf build", "extra permissions": "outside the sandbox", description: "To start afresh" }, cwd: CWD, rule: "rm -rf build  (outside the sandbox)" });
  assert.notEqual(of("Bash", { command: "rm -rf build" }).key, key, "a yes for the one in the sandbox isn't one for outside");
  const net = of("Bash", { command: "npm ci", description: "network-access https://example.org" });
  assert.deepEqual([net.ask.rule, net.key, net.ask.input.description], [undefined, undefined, "network-access https://example.org"], "what connects is shown, and never allowed for longer");
  assert.match(of("Bash", { command: "make" }, true).app, /permissions beyond the sandbox/);
  assert.deepEqual(of("apply_patch", { command: "*** Begin Patch\n*** Add File: a\n+1\n*** End Patch" }).ask.input, { patch: "*** Add File: a\n+1" });
  const mcp = of("mcp__notes__add_note", { text: "milk", description: "for the shop" });
  assert.deepEqual([mcp.ask.server, mcp.ask.tool, mcp.ask.input, mcp.ask.rule], ["notes", "add_note", { description: "for the shop", text: "milk" }, "any call of add_note while this session is shared"]);
  assert.match(of("request_permissions", { permissions: { something: "new" } }).app, /can't show/);
  assert.deepEqual(of("something_new", { a: 1 }).ask, { ask: "permission", tool: "something_new", input: { a: 1 }, cwd: CWD });
  assert.equal(begins({ tool_name: "collaborationspawn_agent", tool_input: {}, tool_use_id: "x" }), null, "nothing would say how it ended");
});

// ---- a shared session

test("typed in the app: the code is on a page, the phone sees what was and what comes, and off", async (t) => {
  const codex = await shared(t);
  assert.equal(codex.says.decision, "block", "so the model doesn't get it");
  assert.match(codex.says.reason, /^Remote control is on for this session\. \$slash-rc off turns it off\.\nPrompts open on your phone first\. As soon as you use this app, they open here\.\n/);
  const s = p.sessions.get(codex.sid);
  assert.deepEqual([s.title, s.cwd, s.harness.app, s.harness.who], ["Fix the login", CWD, "ChatGPT", "Codex"]);
  assert.deepEqual(seen(), ["user Run the tests", "assistant **All pass.**", "turn"]);
  assert.ok(fs.existsSync(path.join(MARKS, codex.sid)));
  const pair = await codex.types("$slash-rc pair");
  assert.match(pair.reason, /The code is on a page that has just opened in your browser\.\nScan this with your phone's camera/);
  assert.deepEqual(codex.opened, [path.join(HOME, "pair.html")]);

  codex.begin();
  codex.said("And the linter");
  await until(() => p.sessions.get(codex.sid).state === "working", "it to work");
  const { call } = await codex.command("npm run lint", { asks: false });
  await has("tool exec_command running");
  codex.ran("npm run lint", { id: call, aggregated_output: "clean\n" });
  codex.reply("Clean.");
  codex.end();
  await until(() => p.sessions.get(codex.sid).state === "idle", "the end of the turn");
  assert.deepEqual(seen(3), ["user And the linter", "tool exec_command done", "assistant Clean.", "turn"]);
  assert.equal(p.records("tool")[0].out, "clean");

  codex.begin();
  codex.said("Go on");
  const off = await codex.types("$slash-rc off", { busy: true });
  assert.match(off.hookSpecificOutput.additionalContext, /has been dealt with: Remote control is off for this session\. Carry on/, "off works at any time");
  await until(() => codex.left && !p.sessions.has(codex.sid), "the end of it");
  assert.equal(fs.existsSync(MARKS), false);
});

test("a prompt is on the phone, and the app shows it only once somebody uses it", async (t) => {
  const codex = await shared(t);
  codex.begin();
  codex.said("Clean up");
  let run = codex.command("rm -rf build"), a = await asked();
  assert.deepEqual([a.tool, a.input.command, a.alone, a.rule], ["exec_command", "rm -rf build", true, "rm -rf build  (outside the sandbox)"]);
  assert.equal(p.sessions.get(codex.sid).state, "waiting");
  await p.answer(a, { decision: "allow" });
  assert.equal(verdict((await run).says), "allow");
  assert.equal(await closed(a), "allowed");
  codex.ran("rm -rf build", { id: (await run).call });
  await has("tool exec_command done");

  // For this session: the same command, and nothing else.
  run = codex.command("make");
  await p.answer(await asked(), { decision: "session" });
  assert.equal(verdict((await run).says), "allow");
  assert.equal(verdict((await codex.command("make")).says), "allow");
  assert.equal(p.records("ask").length, 2, "nobody was asked again");
  run = codex.command("make install");
  a = await asked();

  // Somebody touches the computer once, or uses another program: that is nobody at the app. Somebody who types there gets it, when their hands rest.
  codex.used = { front: true, at: Date.now() };
  await sleep(150);
  for (let i = 0; i < 4; i++) { await sleep(400); codex.used = { front: false, at: Date.now() }; }
  assert.equal(p.asks().length, 1);
  for (let i = 0; i < 4; i++) { codex.used = { front: true, at: Date.now() }; assert.equal(p.asks().length, 1, "not while they type"); await sleep(520); }
  assert.deepEqual((await run).says, {}, "Codex asks in the app now");
  assert.equal(await closed(a), "expired");
  codex.ran("make install", { id: (await run).call });
  await until(() => p.records("ask").find((x) => x.id === a.id).how === "allowed-computer", "what came of it there");

  for (const [what, no] of [["the computer doesn't say who uses it", () => { codex.used = null; }], ["nobody would hear of it on a phone", () => p.drop()]]) {
    codex.used = { front: false, at: 1 };
    await no();
    assert.deepEqual((await codex.command(`echo ${what}`)).says, {}, what);
  }
  await p.connect();
});

test("a subagent's file is the one in Codex's own folder: it tells what a command wants beyond its sandbox, which a phone has to see", async (t) => {
  const codex = await shared(t), sid = crypto.randomUUID(), name = `rollout-2026-12-28T10-00-01-${sid}.jsonl`, made = path.join(tempDir(), name), link = path.join(tempDir(), name);
  codex.begin();
  codex.agents[sid] = made;
  codex.head(made, sid);
  fs.symlinkSync(made, link);
  const event = (file, more) => codex.event("PreToolUse", { tool_name: "Bash", tool_input: { command: "true" }, tool_use_id: "call_0", agent_id: sid, agent_type: "default", transcript_path: file, ...more });
  for (const file of [made, link, codex.file]) await codex.tells({ ...event(file), codex: codex.process.pid }).answer; // a command of the model's, before Codex's own hook

  const agent = codex.agent("scout", sid), at = { agent_id: sid, agent_type: "default", turn_id: agent.turn, transcript_path: agent.file };
  codex.write("response_item", { type: "function_call", name: "exec_command", call_id: "call_1", arguments: '{"cmd":"make","additional_permissions":{"network":{"enabled":true}}}' }, agent.file);
  assert.equal(verdict(await within(codex.hook("PermissionRequest", { tool_name: "Bash", tool_input: { command: "make" }, ...at }), "Codex to ask in the app", 5e3)), "goes on");
  assert.deepEqual(p.asks(), []);
  await has("Codex asks in the ChatGPT app for permissions beyond the sandbox");
});

test("a no ends it: nothing runs any more in that turn, and only there", async (t) => {
  const codex = await shared(t);
  codex.begin();
  codex.said("Clean up");
  const run = codex.command("rm -rf /work"), a = await asked();
  await p.answer(a, { decision: "deny" });
  assert.deepEqual([verdict((await run).says), why((await run).says)], ["deny", "The user denied this."]);
  const { says } = await codex.command("find /work -delete");
  assert.equal(verdict(says), "deny", "nor in another way");
  assert.match(why(says), /The user has stopped this turn/);
  assert.equal(p.records("ask").length, 1);
  codex.reply("I leave it.");
  codex.end();
  await until(() => p.records("turn").at(-1)?.interrupted, "the turn to count as stopped");
  assert.deepEqual(seen(3), ["user Clean up", "tool exec_command stopped", "ask permission done denied", "assistant I leave it.", "turn"]);
  codex.begin();
  assert.equal(verdict((await codex.command("ls", { asks: false })).says), "goes on", "the next turn is a new one");
});

test("questions are answered on the phone or in the app", async (t) => {
  const codex = await shared(t), QUESTIONS = [{ id: "color", header: "Color", question: "Which color?", options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "Cool" }] }, { id: "size", header: "Size", question: "How big?", options: [] }];
  const question = (n) => codex.hook("PreToolUse", { tool_name: "request_user_input", tool_input: { questions: QUESTIONS }, tool_use_id: `q${n}` });
  codex.begin();
  codex.said("Paint it");
  let run = question(1), a = await asked();
  assert.deepEqual([a.ask, a.input.questions.map((q) => q.question)], ["question", ["Which color?", "How big?"]]);
  await p.answer(a, { choices: [{ picked: [1], other: "" }, { picked: [], other: "Medium" }] });
  assert.equal(why(await run), "The user has answered this already, on their phone. Go on with these answers, and don't ask again:\n\nWhich color?\nBlue\n\nHow big?\nMedium");
  assert.equal(await closed(a), "answered");
  codex.write("response_item", { type: "function_call", name: "request_user_input", call_id: "q2", arguments: "{}" });
  run = question(2);
  a = await asked();
  await p.answer(a, { decision: "leave" });
  assert.deepEqual(await run, {}, "somebody goes to the computer for it");
  codex.write("response_item", { type: "function_call_output", call_id: "q2", output: '{"answers":{}}' });
  await until(() => p.records("ask").find((x) => x.id === a.id).how === "answered-computer", "the answer there");
  codex.item("Plan", { text: "# Plan\n\n- paint" });
  codex.end();
  await has("The ChatGPT app asks whether to go ahead with this plan. Only somebody there can say yes.");
});

test("Stop: nothing more runs, also not in a subagent, and a message after it gets its turn", async (t) => {
  const codex = await shared(t);
  codex.begin();
  codex.said("Build it all");
  const agent = codex.agent("helper"), run = codex.command("make docs", { agent }), a = await asked();
  assert.deepEqual([a.agent, a.agentOnly], ["/root/helper", true]);
  assert.equal((await p.post("interrupt")).how, "next");
  assert.equal(verdict((await run).says), "deny");
  assert.equal(await closed(a), "stopped");
  assert.equal(verdict((await codex.command("make", { asks: false })).says), "deny");
  assert.equal(verdict((await codex.command("make more", { asks: false, agent })).says), "deny");
  codex.end();
  await until(() => p.sessions.get(codex.sid).state === "idle", "the end");
  assert.equal(p.records("turn").at(-1).interrupted, true);
  await p.send("Only the docs");
  await until(() => codex.queue.length, "the message in Codex's queue");
  codex.takes();
  assert.equal(verdict((await codex.command("make docs", { asks: false })).says), "goes on");
  codex.reply("Done.");
  codex.end();
  await has("assistant Done.");

  // The main one is done, and a subagent isn't. Refusing what that one asks ends its turn, and nobody else's.
  codex.begin();
  codex.said("Once more");
  const late = codex.agent("late");
  codex.end();
  const last = codex.command("make late", { agent: late }), b = await asked();
  assert.equal(p.sessions.get(codex.sid).state, "waiting");
  await p.answer(b, { decision: "deny" });
  assert.equal(verdict((await last).says), "deny");
  await until(() => p.sessions.get(codex.sid).state === "working", "the subagent to be all that is left");
  codex.end("task_complete", {}, late);
  await until(() => p.sessions.get(codex.sid).state === "idle", "the subagent's end");
});

test("Stop in the app: what a phone was asked never ran, and Codex's queue rests", async (t) => {
  const codex = await shared(t);
  codex.begin();
  codex.said("Build it");
  await codex.command("sleep 60", { asks: false });
  await has("tool exec_command running");
  codex.write("response_item", { type: "function_call", name: "exec_command", call_id: "c9", arguments: "{}" });
  assert.equal(verdict(await codex.hook("PreToolUse", { tool_name: "Bash", tool_input: { command: "make" }, tool_use_id: "c9" })), "goes on");
  const waits = codex.waiting("PermissionRequest", { tool_name: "Bash", tool_input: { command: "make" } }), a = await asked();
  await p.send("One more thing");
  await until(() => codex.queue.length, "the message in the queue");
  waits.end();
  codex.end("turn_aborted");
  assert.equal(await closed(a), "stopped");
  await has("Codex leaves this running in the background: sleep 60");
  assert.deepEqual(p.records("tool").map((r) => r.state), ["running", "stopped"]);
  await until(() => p.records("msg").some((m) => m.state === "failed"), "the message to come back");
  assert.equal(codex.queue.length, 0, "Codex would take it only after the next line there, and nobody expects it by then");
  await p.send("Hello?").catch(() => {});
  await has("It takes messages from here again once something was typed there.");
  codex.begin();
  codex.said("Go on");
  codex.end();
  await has("user Go on");
  await p.send("Now?");
  await until(() => codex.queue.length, "it to take one again");
});

test("a message is Codex's once, and comes back if Codex doesn't take it", async (t) => {
  const codex = await shared(t);
  await p.send("Hello there");
  await until(() => codex.queue.length, "the message in the queue");
  const [{ input, clientUserMessageId, threadId }] = codex.queue;
  assert.deepEqual([threadId, input, /^slash-rc:/.test(clientUserMessageId)], [codex.sid, [{ type: "text", text: "Hello there" }], true]);
  codex.takes();
  codex.reply("Hi.");
  codex.end();
  await has("assistant Hi.");
  assert.deepEqual(seen(3), ["user Hello there", "assistant Hi.", "turn"], "it isn't there twice");
  await p.send("Are you there?");
  await until(() => codex.queue.length, "the next one");
  await until(() => p.records("msg").some((m) => m.state === "failed"), "it to come back");
  assert.equal(codex.queue.length, 0);
  await has("Codex didn't take that message from its queue, so it is back here.");
  await p.send("$slash-rc off").catch(() => {});
  await has("$slash-rc works only when it is typed at the computer.");
  assert.equal(codex.queue.length, 0);
  assert.ok(p.sessions.has(codex.sid));
});

test("the daemon away for a moment, and for longer", async (t) => {
  let codex = await shared(t, {}, { times: { ...QUICK, lost: 20e3 } });
  codex.begin();
  codex.said("Clean up");
  const run = codex.command("rm -rf build");
  await asked();
  await d.kill();
  await d.up();
  await until(() => p.link.live && p.sessions.get(codex.sid), "the phone and the session to be back", 30e3);
  await p.open(codex.sid);
  const a = await asked();
  await p.answer(a, { decision: "allow" });
  assert.equal(verdict((await run).says), "allow");

  codex = await shared(t);
  codex.begin();
  const next = codex.command("make");
  await asked();
  await d.kill();
  assert.deepEqual((await next).says, {}, "the app asks");
  const from = Date.now();
  assert.deepEqual((await codex.command("make install")).says, {});
  assert.ok(Date.now() - from < QUICK.lost, "the next one doesn't wait for it again");
  await d.up();
  await until(() => p.link.live && p.sessions.get(codex.sid), "both to be back", 30e3);
});

test("another file, another Codex, and the end of the app", async (t) => {
  const codex = await shared(t);
  codex.begin();
  codex.said("Not this");
  codex.end();
  await has("user Not this");
  const mine = codex.file, made = path.join(dir, "made-up.jsonl");
  fs.copyFileSync(mine, made);
  codex.file = made;
  codex.said("Made up");
  codex.file = mine;
  await codex.hook("UserPromptSubmit", { prompt: "x", transcript_path: made }); // so says a command of the model's
  await until(() => codex.asked.at(-1).method === "thread/read", "Codex to be asked");
  codex.head(path.join(dir, `rollout-2026-12-28T11-00-00-${codex.sid}.jsonl`)); // somebody went back to an earlier point
  codex.begin();
  assert.equal(await codex.hook("UserPromptSubmit", { prompt: "But this" }).then(verdict), "goes on");
  codex.said("But this");
  await has("user But this");
  assert.deepEqual(seen(), ["user Run the tests", "assistant **All pass.**", "turn", "user But this"]);
  await until(() => p.sessions.get(codex.sid).state === "working", "it to work");
  assert.deepEqual(await codex.hook("PreToolUse", { tool_name: "Bash", tool_input: { command: "ls" }, tool_use_id: "x" }, 1), {}, "the terminal's Codex goes its own way");
  await until(() => codex.left && !p.sessions.has(codex.sid), "it to end");
  assert.equal(p.events.filter((e) => e.e === "gone").at(-1).d.why, "it was opened in another Codex");

  const two = await shared(t);
  two.begin();
  const run = two.command("make");
  await asked();
  two.quit();
  assert.deepEqual((await run).says, {});
  await until(() => two.left && !p.sessions.has(two.sid), "it to end");
  assert.equal(p.events.filter((e) => e.e === "gone").at(-1).d.why, "the ChatGPT app was closed");
});

test("hooks that aren't there, that nobody trusts yet, or that Codex doesn't know: the app says it and the phone, whose Stop doesn't pretend", async (t) => {
  const two = (trustStatus) => ["preToolUse", "permissionRequest"].map((eventName) => ({ eventName, command: "~/.slash-rc/current/adapters/codex/hook.sh", enabled: true, trustStatus }));
  const stops = async (codex, how) => {
    await until(() => p.sessions.get(codex.sid)?.state === "working", "it to work");
    const said = await p.post("interrupt").catch((e) => e);
    return how ? assert.equal(said.how, how) : assert.match(said.message, /nothing was stopped/);
  };
  const missing = await shared(t, { hooks: [] });
  assert.match(missing.says.reason, /\nPrompts, questions and Stop stay in this app, because two of slash-rc's hooks aren't in Codex yet\. This adds them: .*slash-rc install codex\n/);
  await has("Prompts, questions and Stop stay in the ChatGPT app, because two of slash-rc's hooks aren't in Codex yet.");
  missing.begin();
  missing.said("Run the tests");
  await stops(missing);
  missing.end();
  await until(() => p.records("turn").length === 2, "the end of the turn");
  assert.ok(!p.records("turn").at(-1).interrupted, "it went on to its end");
  missing.hooks = two("untrusted");
  assert.match((await missing.types("$slash-rc status")).reason, /stay in this app until you trust slash-rc's hooks, in Settings > Hooks\./);
  await has("Prompts, questions and Stop stay in the ChatGPT app until you trust slash-rc's hooks");

  // Somebody allows them in the app, and Codex runs them from then on. The phone hears of it from whatever comes first: Stop, a hook, or what is typed.
  missing.hooks = two("trusted");
  missing.begin();
  missing.said("Run them now");
  await stops(missing, "next");
  await has("Prompts open on the phone first now, and Stop works.");
  assert.equal((await missing.command("npm test", { asks: false })).says.hookSpecificOutput.permissionDecision, "deny");
  const untrusted = await shared(t, { hooks: two("untrusted") });
  assert.match(untrusted.says.reason, /stay in this app until you trust slash-rc's hooks/);
  untrusted.hooks = two("trusted");
  untrusted.begin();
  untrusted.said("Run the tests");
  await untrusted.command("npm test", { asks: false });
  await has("Prompts open on the phone first now, and Stop works.");
  untrusted.end();
  assert.match((await untrusted.types("$slash-rc status")).reason, /\nPrompts open on your phone first\./);

  const running = await shared(t);
  running.begin();
  running.said("Run the tests");
  await stops(running, "next"); // nobody can know better yet
  running.ran("npm test");
  await has("Prompts, questions and Stop stay in the ChatGPT app, because Codex has been running since before slash-rc's hooks were there.");
  await stops(running);
  running.end();
  await until(() => p.records("turn").length === 2, "the end of the turn");
  assert.ok(!p.records("turn").at(-1).interrupted);
  assert.match((await running.types("$slash-rc status")).reason, /\nPrompts, questions and Stop stay in this app, because Codex has been running since before .* Quit the app, open it again and type \$slash-rc once more\.\n/);
});

test("a session of the older kind: what was refused doesn't count as done", async (t) => {
  const codex = await shared(t, { old: true });
  codex.begin();
  codex.said("Clean up");
  const run = codex.command("rm -rf build");
  await p.answer(await asked(), { decision: "deny" });
  const { call } = await run, other = await codex.command("rm -r build", { asks: false });
  for (const c of [call, other.call]) codex.write("response_item", { type: "function_call_output", call_id: c, output: "Command blocked by PreToolUse hook" });
  codex.reply("I leave it.");
  codex.end();
  await has("assistant I leave it.");
  assert.deepEqual(p.records("tool").map((r) => r.state), ["stopped", "stopped"]);
});

test("as a process: the first line starts it, and it shares nothing for a program that isn't the app", async () => {
  const codex = new AppCodex(dir), was = process.argv[1], ours = () => spawnSync("ps", ["-axwwo", "command="], { encoding: "utf8" }).stdout.includes(`adapter codex app ${codex.sid}`);
  process.argv[1] = path.join(ROOT, "bin", "slash-rc.mjs");
  try {
    assert.match((await codex.types("$slash-rc")).reason, /can't make sure that it is the ChatGPT app/);
    await until(() => !ours(), "it to end");
    assert.match((await codex.types("$slash-rc status")).reason, /^Remote control is off for this session/);
    await until(() => !ours(), "it to end");
  } finally {
    process.argv[1] = was;
    codex.quit();
  }
  assert.equal(p.sessions.has(codex.sid), false);
});

test("a Codex of our own, for a moment", async () => {
  const home = tempDir(), file = program(home, { initialize: {}, "thread/read": { thread: { name: "Fix the login" } } });
  const own = AppServer.own(file, { home });
  await own.hello("0");
  assert.equal((await own.call("thread/read", {})).thread.name, "Fix the login");
  await assert.rejects(own.call("thread/delete", {}), (e) => e.refused);
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.log`, "utf8")), ["-c", 'cli_auth_credentials_store="ephemeral"', "app-server"], "it leaves the person's sign-in alone");
  own.close();
  await until(() => own.line.open === false, "it to close");
  await assert.rejects(AppServer.own(path.join(home, "none"), { home }).hello("0"));
});
