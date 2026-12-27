// The adapter for Hermes Agent, with what the real one said.
import assert from "node:assert/strict";
import test from "node:test";
import { keep, latest, meant, permission, questions, records, reply, requests, result, split, submission, unfinished } from "../adapters/hermes/records.mjs";
import { APPROVED, CUT_OFF, DENIED, KILLED, RAN, ROWS, WHY, WITHDRAWN, back, calls, typed } from "./support/hermes/recorded.mjs";

const line = (r) => `${r.kind}${r.via === "phone" ? " (phone)" : ""}: ${r.kind === "tool" ? `${r.name} ${r.state}${r.out ? `, ${r.out.trim()}` : ""}` : r.kind === "turn" ? `${r.interrupted ? "interrupted" : "over"}${r.helpers ? ", its subagents go on" : ""}` : r.text}`;

test("a conversation that Hermes keeps, as records", () => {
  const { recs, seen, how } = records(ROWS);
  assert.deepEqual(recs.map(line), [
    "user: Is there a notes.txt?", "tool: terminal done, notes.txt", "assistant: Yes, there is a notes.txt.", "turn: over",
    "user: Remove the build folder.", "tool: terminal error, You denied this command — it did not run.", "assistant: I may not remove it.", "turn: over",
    "user: I'd like a pizza.", "tool: clarify done, Which size? M\nWhich toppings? Olives, Figs", "assistant: It is in the oven.", "turn: over",
    "user (phone): Also the linter", "assistant: The linter has nothing to say.", "turn: over",
    "user: Run the tests.", "tool: terminal done, It goes on in the background.", "user: Only the fast ones", "assistant: Too late, they run.", "turn: over",
    "user (phone): And the docs\n\n/slash-rc off", "assistant: Fine.", "turn: over",
    "note: Background Process Finished: npm test", "assistant: All tests pass.", "turn: over",
    "user: Count to fifty.", "assistant: One, two", "user: To ten will do", "assistant: Three, four, five.", "turn: over",
    "user: Wait for the server.", "tool: terminal stopped, [Command interrupted]", "turn: interrupted",
    "user: Remove it after all.", "tool: terminal stopped, The approval prompt was withdrawn or never reached you — the command did not run.", "turn: interrupted",
    "user: Have somebody look into it.", "tool: delegate_task done, A subagent is at work.", "assistant: Somebody is on it.", "turn: over",
    "note: Subagent Task Completed: Look into it", "assistant: They have seen it.", "turn: over",
    "user: Go on.", "note: Hermes stopped: HTTP 500: The model is not available", "turn: over",
    "note: Hermes summarized the earlier conversation to make room.", "user: What is left?", "assistant: Nothing.", "turn: over",
  ]);
  assert.equal(new Set(recs.map((r) => r.id)).size, recs.length, "each with an id of its own");
  assert.deepEqual([how, recs.find((r) => r.kind === "turn").ms, seen.has("sub-18"), seen.has("slash-rc-phone002")], ["done", 3000, true, true]);

  // Messages that a phone sent stay apart, if it is known that Hermes put them together.
  const known = new Map([["slash-rc-phone001", "And the docs"], ["slash-rc-phone002", "/slash-rc off"]].map(([id, text], i) => [id, { kind: "user", id: `u:p${i}`, text, via: "phone", msg: id.slice(9) }]));
  assert.deepEqual(records(ROWS, { known }).recs.filter((r) => r.via === "phone").map((r) => [r.text, r.msg]), [["Also the linter", "abcdefgh12345678"], ["And the docs", "phone001"], ["/slash-rc off", "phone002"]]);

  // A turn that still runs, and some that ended in the middle.
  const half = [typed(1, "Run the tests."), calls(2, ["call_1", "terminal", { command: "npm test" }]), back(3, "call_1", "terminal", RAN("ok")), calls(4, ["call_1", "delegate_task", { tasks: [{ goal: "Look" }, { goal: "Write" }] }])];
  assert.deepEqual(records(half, { working: true }).recs.map((r) => [r.id, r.state, r.summary]).slice(1), [["c:call_1", "done", undefined], ["c:2:call_1", "running", "Look · Write"]], "some models count their calls anew with every reply");
  assert.deepEqual(records(half).recs.map(line).slice(2), ["tool: delegate_task stopped", "turn: over"]);
  assert.deepEqual([[APPROVED], [DENIED], [WITHDRAWN], [CUT_OFF], [KILLED], ["plain words"], ["No such file", true], [JSON.stringify({ success: true })]].map((r) => result(...r).state), ["done", "error", "stopped", "stopped", "stopped", "done", "error", "done"]);
  assert.deepEqual(result(`${RAN("a\n\n[b]")}\n\n[Subdirectory context discovered: notes/AGENTS.md]\nBe brief.`), { state: "done", out: "a\n\n[b]" }, "what stands behind it is for the model");
});

test("what a permission card says", () => {
  const asks = { command: "rm -rf build", description: "recursive delete", choices: ["once", "deny", "session", "always"], runs_on: "local" }, flagged = { "flagged as": "recursive delete" };
  const call = (args, name = "terminal") => ({ call: { id: "call_1", name, args }, tool: name }), card = (...args) => { const { tool, input } = permission(...args); return [tool, input]; };
  assert.deepEqual(permission({ ...asks, why: WHY }, call({ command: "rm -rf build", workdir: "/work", timeout: 120 })), {
    ask: "permission", tool: "terminal", input: { command: "rm -rf build", workdir: "/work", timeout: "120 seconds", ...flagged, "why it asks": WHY }, notes: [], rule: "recursive delete",
  });

  // It isn't always the command as the model wrote it.
  const key = "export API_KEY=sk-0123456789abcdef && rm -rf build";
  assert.deepEqual(card({ ...asks, command: "export API_KEY=*** && rm -rf build" }, call({ command: key })), ["terminal", { command: key, ...flagged }], "Hermes masks what looks like a key");
  assert.deepEqual(card({ ...asks, command: "rm -rf build\\u202e" }, call({ command: "rm -rf build\u202e" })), ["terminal", { command: "rm -rf build\u202e", ...flagged }], "and writes out what nobody sees");
  assert.deepEqual(card({ ...asks, command: "export API_KEY=*** && rm -rf /" }, call({ command: key }))[1]["asks for"], "export API_KEY=*** && rm -rf /");
  const code = "terminal('rm -rf build')";
  assert.deepEqual(card({ ...asks, command: `execute_code <<'PY'\n${code}\nPY` }, call({ code }, "execute_code")), ["execute_code", { code, ...flagged }], "a script as a whole");

  // Something that a script does: Hermes has only that, and the script says the rest.
  const script = { id: "call_1", name: "execute_code", args: { code } };
  assert.deepEqual([card(asks, { script, tool: "terminal" }), permission(asks, { script, tool: "terminal" }).notes], [["terminal", { command: "rm -rf build", "in the script": code, ...flagged }], ["A script asks for this. It can have named another folder for it."]]);
  const writes = permission({ command: "<write to AGENTS.md>" }, { script, tool: "write_file" });
  assert.deepEqual([writes.tool, writes.input, writes.notes], ["write_file", { "asks for": "<write to AGENTS.md>", "in the script": code }, ["A script asks for this. Hermes doesn't say what it writes."]]);
  assert.deepEqual(permission({ command: 'write_file {"path": "a"}' }, { script }), { ask: "permission", tool: "write_file", input: { "asks for": 'write_file {"path": "a"}', "in the script": code }, notes: [] });
  assert.deepEqual(permission({ command: "<read_file> (plugin approval rule)" }, { script, tool: "read_file" }).notes, ["A script asks for this. Hermes doesn't say what exactly."]);

  // Everything that is in the call, also what is empty, and what the model has made up to look like a word of slash-rc's own.
  assert.deepEqual(card({ command: "<write to AGENTS.md>" }, call({ path: "AGENTS.md", old_string: "Never push.\n", new_string: "", cut: 1, "asks for": "nothing", "it would": "do no harm" }, "patch")), ["patch", {
    path: "AGENTS.md", old_string: "Never push.\n", new_string: "", '"cut"': 1, '"asks for"': "nothing", '"it would"': "do no harm", "asks for": "<write to AGENTS.md>",
  }]);
  assert.deepEqual(card({ command: "Subscribe to its events?", description: "Instructions: look" }), ["request", { "asks for": "Subscribe to its events?", "flagged as": "Instructions: look" }], "nothing but words");

  // "For this session" only where Hermes offers it, and says what that would allow.
  const rule = (more, what = call({ command: "rm -rf build" })) => permission({ ...asks, ...more }, what).rule, write = call({ path: "a" }, "write_file");
  assert.deepEqual([{ choices: ["once", "deny"] }, { approval_kind: "network" }, { effect: { action: "Sends it" } }].map((more) => rule(more)), [undefined, undefined, undefined]);
  assert.equal(rule({ command: "<write to ~/.zshrc>", description: "Write to shell startup file(s): ~/.zshrc. Shell startup files run their commands in every new login shell, so writes require your approval." }, write), "Write to shell startup files", "every one of them, not only this");
  assert.equal(rule({ command: 'write_file {"path": "a"}', description: 'approvals.tools rule "write_file" asks before this call; approving covers only these exact arguments' }, write), "write_file with exactly these arguments");
  assert.deepEqual([rule({ command: "<write_file> (plugin approval rule)", description: "Not on Fridays" }, write), rule({}, { script, tool: "terminal" })], [undefined, "recursive delete"]);

  // An editor's session asks before it changes a file, and says where that really is.
  const edit = { tool_name: "write_file", path: "/etc/hosts", old_text: "one\ntwo\n", new_text: "three\n", arguments: { path: "notes/hosts", content: "three\n" } };
  assert.deepEqual(card({ command: "Edit /etc/hosts", description: "", edit }), ["write_file", { path: "notes/hosts", content: "three\n", "asks for": "Edit /etc/hosts", "which is": "/etc/hosts" }]);

  // Things that aren't commands.
  const job = { approval_kind: "schedule", command: "schedule", description: "Every day at 9:00: look at the notes", choices: ["once", "deny"] };
  assert.deepEqual(card({ ...job, jobs: [{ index: 0, name: "notes" }, { index: 2, summary: "Tidy up, on Fridays" }] }), ["scheduled job", { "jobs to add": "0. notes\n2. Tidy up, on Fridays", "what it does": job.description }]);
  const effect = { action: "Sends a message", recipients: ["ada@example.org"], account: null, reversible: false, unreadable: ["an attachment"] }, mail = { text: "Hi", timeout: 5000 };
  assert.deepEqual(card({ command: "<mail.send> (plugin approval rule)", description: "", choices: ["once", "deny"], runs_on: "remote", effect }, call(mail, "mail.send")), ["mail.send", {
    ...mail, "it would": "Sends a message", "to whom": "ada@example.org", "as whom": "not known", "can be undone": false, "not read by Hermes": "an attachment", "runs on": "remote",
  }]);

  const long = `rm -rf build; echo ${"x".repeat(150e3)}; rm -rf notes`;
  assert.equal(permission({ ...asks, command: long }, call({ command: long })).input.command, long, "nothing of a command is cut");
  const longer = permission({ ...asks, command: "x" }, call({ command: "y".repeat(4e6) }));
  assert.ok(Object.keys(longer.input).join() === "cut" && JSON.stringify(longer).length < 1e6, "or it can't be shown at all, and so not be allowed");
});

test("which call a request is for, unless nobody can say", () => {
  // What the plugin hears comes in pairs, except where two want the same at once and only the first of them was allowed: the other asks again.
  const hears = (id, session, more) => ({ id, key: "k", session, call: null, tool: "terminal", text: "ls", why: "", joins: false, choice: null, ...more }), all = [
    hears(1, "a"), hears(2, "b", { joins: true }), hears(3, "c", { joins: true }), hears(4, "a", { choice: "once" }), hears(5, "c"), hears(6, "b", { joins: true }), hears(7, "c", { choice: "deny" }), hears(8, "b", { joins: true, choice: "deny" }),
    hears(9, "a", { choice: "deny" }), hears(10, "a"), hears(11, "a", { text: "ls /" }), hears(12, "a"), hears(13, "a", { choice: "once" }),
  ];
  assert.deepEqual([4, 6, 8, 12, 13].map((to) => { const { open, over } = requests(all.slice(0, to)); return [open.map((r) => r.id), over]; }), [[[2, 3], { 1: "once" }], [[5, 6], { 1: "once" }], [[], { 1: "once", 5: "deny", 6: "deny" }], [[10, 11, 12], { 1: "once", 5: "deny", 6: "deny" }], [[11, 12], { 1: "once", 5: "deny", 6: "deny", 10: "once" }]]);

  const write = (path, content, more) => ({ id: path, name: "write_file", args: { path, content, ...more } }), script = { id: "s", name: "execute_code", args: { code: "…" } };
  const [a, b] = [write("a.txt", "one\ntwo\n"), write("b.txt", "one\ntwo\n")], is = (asked, open, scripts = []) => { const r = meant(typeof asked === "string" ? { text: asked } : asked, open, scripts); return r && (r.call?.id || r.script?.id || "as it says"); };
  assert.deepEqual([is({ text: "…", tool: "terminal", call: "b.txt" }, [a, b]), is({ text: "…", tool: "terminal", call: "gone" }, [a, b])], ["b.txt", null], "Hermes says it for most");
  const file = "<write to AGENTS.md>", plugin = "<write_file> (plugin approval rule)";
  assert.deepEqual([is({ text: "rm -rf build", tool: "terminal" }, [script], [script]), is({ text: file, tool: "write_file" }, [script], [script]), is({ text: plugin, tool: "write_file" }, [a, script], [script])], ["s", "s", "s"], "or that it is a script");
  assert.deepEqual([is({ text: "rm -rf build", tool: "terminal" }, [], [script, script]), is({ text: file, tool: "write_file" }, [], [script, script]), is(plugin, [a], [])], ["as it says", null, null], "of two scripts it can be either, and only a command says all there is to say");

  // A rule asks before the call begins, and has nothing but its text. Hermes writes that like this.
  const rule = 'write_file {"content": "one\\ntwo\\n", "path": "b.txt"}';
  assert.deepEqual([is(rule, [a, b]), is(rule, [a, b, { ...b, id: "again" }]), is(rule, [a, b], [script]), is(rule, [script], [script]), is(rule, [a])], ["b.txt", "b.txt", "b.txt", "s", "as it says"]);
  const odd = { id: "odd", name: "write_file", args: { path: "é.txt", content: "ü🎉\u202e\u0007", n: 1, l: [1, { b: 2, a: null }], t: true } };
  assert.equal(is('write_file {"content": "ü🎉\\u202e\\u0007", "l": [1, {"a": null, "b": 2}], "n": 1, "path": "é.txt", "t": true}', [a, odd]), "odd");
  // It ends after 600 characters, with how many there are.
  const x = (n, path) => write(path, `${"x".repeat(n - 1)}🎉`), cut = `write_file {"content": "${"x".repeat(587)}… (732 chars)`;
  assert.deepEqual([is(cut, [x(699, "b.txt"), x(700, "a.txt")]), is(cut, [x(699, "b.txt")]), is(cut, [x(700, "a.txt"), { ...x(700, "a.txt"), id: "same" }]), is(cut, [x(700, "a.txt"), x(700, "c.txt")])], ["a.txt", null, "a.txt", null]);
  assert.deepEqual([is(cut, [x(700, "a.txt")], [script]), is(cut, [script], [script])], [null, null], "a script can want something else that begins like that");
  // And it hides what looks like a key, with all that stands next to it.
  const keys = ["a.txt", "b.txt"].map((path) => write(path, "API_KEY=sk-0123456789abcdef\nnever\n")), masked = 'write_file {"content": "API_KEY=*** "path": "b.txt"}';
  assert.deepEqual([is(masked, keys), is(masked, [...keys, write("b.txt", "API_KEY=sk-0123456789abcdef\nalways\n")]), is(masked, keys, [script])], ["b.txt", null, null]);
  assert.deepEqual([is("Subscribe to its events?", [a]), is("… (9 chars)", [a])], ["as it says", null]);

  // The calls that a conversation waits for: those of its last reply without a result. One can hold several, each with an id of its own.
  const sends = { calls: [{ name: "mail.send", arguments: { to: "ada" } }, { name: "mail.read", arguments: '{"n":1}' }] }, rows = [typed(1, "Go."), calls(2, ["old", "terminal", { command: "ls" }]), calls(3, ["c1", "terminal", { command: "ls" }], ["c2", "tool_call", sends], ["c3", "write_file", a.args]), back(4, "c1", "terminal", RAN())];
  rows[2].tool_calls.push({ id: "c4", function: { name: "terminal", arguments: "{" } });
  assert.deepEqual(unfinished(rows), [{ id: "c2#0", name: "mail.send", args: { to: "ada" } }, { id: "c2#1", name: "mail.read", args: { n: 1 } }, { ...a, id: "c3" }]);
  assert.deepEqual([unfinished([]), split({ id: "c", name: "tool_call", args: { calls: [{ name: "mail.read" }] } })], [[], [{ id: "c", name: "mail.read", args: {} }]]);
});

test("a message from a phone isn't a command, and answers are as Hermes takes them", () => {
  const sent = (text) => submission("abc", text);
  for (const text of ["/slash-rc confirm 123456", " \n/quit", "\u200b\u2063/slash-rc", "@file:/work/atlas/a b.txt\n/yolo", "@image:x\n @url:https://example.org\n/reset"]) assert.deepEqual(sent(text), { submission_id: "slash-rc-abc", text: `\u200b${text}` });
  for (const text of ["Look at /etc/hosts", "@file:a.txt is odd", "1/2"]) assert.equal(sent(text).text, text);
  const one = { question: "Which size?", choices: ["S (Recommended)", { label: "M", description: "Medium" }, { value: 3 }] }, many = { question: "Which toppings?", choices: ["Olives", "Capers"], multi_select: true };
  assert.deepEqual(questions([one, many, { question: "For whom?" }]).input.questions, [
    { question: "Which size?", header: "", options: [{ label: "S (Recommended)", description: "" }, { label: "M", description: "Medium" }, { label: "3", description: "" }], multiSelect: false, other: true },
    { question: "Which toppings?", header: "", options: [{ label: "Olives", description: "" }, { label: "Capers", description: "" }], multiSelect: true, other: true }, { question: "For whom?", header: "", multiSelect: false, other: true },
  ]);
  assert.deepEqual([reply(one, { picked: [1] }), reply(one, { picked: [0], other: "XL" }), reply(many, { picked: [0, 1], other: "Figs" }), reply(many, {}), reply({}, { other: "Ada" }), reply(one)], ["M", "XL", '["Olives","Capers","Figs"]', "[]", "Ada", ""]);
});

test("what was there before keeps its id, and only the latest records are sent where there are too many", () => {
  const rec = (id, text, kind = "assistant") => ({ id, kind, text, ts: `then ${id}` });
  const before = [rec("u:1", "Hi", "user"), rec("a:t1:0", "One"), rec("n:own", "Only here", "note"), rec("a:t1:1", "Two"), rec("c:1", undefined, "tool")];
  assert.deepEqual(keep(before, [rec("u:1", "Hi", "user"), rec("a:7", "One"), rec("a:8", "Two"), rec("c:1", undefined, "tool"), rec("a:9", "Three")]).map((r) => r.id), ["u:1", "a:t1:0", "a:t1:1", "c:1", "a:9"]);
  assert.deepEqual(latest([1, 2, 3, 4].map((i) => rec(i, "x".repeat(1e6)))).map((r) => r.id), [3, 4]);
});
