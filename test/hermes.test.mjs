// The adapter for Hermes Agent. Hermes is played by support/hermes/gateway.mjs, with what the real one said; the daemon, the phone and the
// adapter's own process are real.
import { Daemon, ROOT, hidesItsOwn, sleep, until } from "./support/daemon.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import promises from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { Share } from "../lib/harness/client.mjs";
import { describe as lay } from "../web/plain.js";
import { linux, onlyPeople } from "../adapters/hermes/clients.mjs";
import { Gateway } from "../adapters/hermes/gateway.mjs";
import { files, isCommand, iso, keep, latest, meant, noted, permission, questions, records, reply, requests, result, split, submission, unfinished } from "../adapters/hermes/records.mjs";
import { PLUGIN, Session } from "../adapters/hermes/session.mjs";
import { ANSWERS, APPROVED, CUT_OFF, DENIED, HELPED, HELPED_HEARD, HELPER, KILLED, LOOKED, PICTURED, RAN, ROWS, SENT, TURN, TURN_HEARD, WHY, WITHDRAWN, back, calls, closed, reply as reply_, row, thinking, typed } from "./support/hermes/recorded.mjs";
import { Hermes } from "./support/hermes/gateway.mjs";
import { pictureId, png, small } from "./support/pictures.mjs";

const BIN = path.join(ROOT, "bin", "slash-rc.mjs");
let d, dir, n = 0;
const running = [], pids = new Set();
test.before(async () => { d = await Daemon.start(); dir = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "rc-")); }); // short: there are sockets in it
test.after(async () => {
  for (const pid of pids) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
  for (const { h, s } of running) { s?.finish(); s?.share?.hangUp(); await h.down(); }
  await d.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

// Hermes with one session.
async function hermes(messages = []) {
  const h = await new Hermes(path.join(dir, String(++n)), `local-${n}`, [...messages]).up(), it = { h, sid: h.sid };
  running.push(it);
  return it;
}

// The same, shared, and open on a phone. `more`: how it differs from the usual.
async function shared(messages, more) {
  const it = await hermes(messages), { h, sid } = it, s = it.s = new Session(new Gateway(h.home), sid);
  Object.assign(h, more);
  await s.start();
  s.share = new Share({ harness: { id: "hermes", app: "Hermes Agent", who: "Hermes" }, sid, ...s.about, can: { pictures: s.gateway.pictures } }, s.handlers, { sock: d.sock, start: async () => {} });
  await s.share.command("");
  const p = await d.phone(), seen = new Set();
  await p.open(sid);
  // The next prompt that this test hasn't dealt with yet.
  const card = async () => { const a = await until(() => p.asks().find((x) => !seen.has(x.id)), "the prompt"); seen.add(a.id); return a; };
  // What the phone was told since the last time this was called: each new state, and notices in brackets.
  let from = p.events.length, now = p.sessions.get(sid).state;
  const told = () => {
    const out = [], news = p.events.slice(from).filter(({ d: about }) => about?.sid === sid);
    from = p.events.length;
    for (const { e, d: about } of news) {
      if (e === "notice") out.push(`(${about.what})`);
      if (e === "session" && about.state !== now) out.push(now = about.state);
    }
    return out.join(" ");
  };
  const state = () => p.sessions.get(sid).state;
  return {
    ...it, p, card, told, state,
    closed: (a) => until(() => { const r = p.view.recs.get(a.id); return r.state !== "open" && r.sure !== false && r.how; }, "it to close", 8000),
    is: (what) => until(() => state() === what, `it to be ${what}`, 8000),
  };
}

const line = (r) => `${r.thought ? "thought" : r.kind}${r.via === "phone" ? " (phone)" : ""}: ${r.kind === "tool" ? `${r.name} ${r.state}${r.out ? `, ${r.out.trim()}` : ""}` : r.kind === "turn" ? `${r.interrupted ? "interrupted" : "over"}${r.helpers ? ", its subagents go on" : ""}` : r.text}`;
const lines = (p) => p.records().filter((r) => r.kind !== "ask").map(line);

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

  // What went into a turn: by the id that Hermes gave it, where there is one. If not, the words say whose it is, but people say the same
  // thing twice, and what a phone has only just sent isn't what somebody said before.
  const twice = [typed(1, "Count."), row(2, "assistant", "One"), row(3, "user", "Go on"), row(4, "assistant", "Two"), row(5, "user", "Go on", { display_metadata: { submission_id: "h5" } }), reply(6, "Three")];
  const sent = (at, id = "slash-rc-phone001") => new Map([[id, { text: "Go on", ts: iso(twice[at].timestamp) }]]), whose = (more, rows = twice) => records(rows, more).recs.filter((r) => r.text === "Go on").map((r) => r.msg || r.via);
  assert.deepEqual([{}, { handed: sent(2) }, { handed: sent(5) }, { known: sent(1), given: new Map([["h5", ["slash-rc-phone001"]]]) }].map((more) => whose(more)), [["terminal", "terminal"], ["phone001", "terminal"], ["terminal", "terminal"], ["terminal", undefined]]);
  assert.deepEqual(whose({ handed: new Map([...sent(1), ...sent(2, "slash-rc-phone002")]) }, twice.slice(0, 4)), ["phone002"], "the latest that it can be, if Hermes has made room meanwhile");
  assert.deepEqual(records([typed(1, "Slower\nTo ten", "h1"), reply(2, "One")], { known: new Map(known), given: new Map([["h1", ["slash-rc-phone001", "slash-rc-phone002"]]]) }).recs.slice(0, 2).map((r) => r.msg), ["phone001", "phone002"], "and two that were left over in one");

  // How a turn ended. Hermes closes one like a failure if somebody stops it before the model has said anything.
  const ends = (last, more) => { const { recs: [, ...rest], how: end } = records([typed(1, "Go on."), last], more); return [end, ...rest.map(line)]; }, NOT = "note: Your request was not processed. Send it again if you still want me to carry it out.";
  assert.deepEqual(ends(closed(2)), ["stopped", NOT, "turn: interrupted"]);
  assert.deepEqual(ends(closed(2, "No model.")), ["failed", "note: Hermes stopped: No model.", "turn: over"]);
  assert.deepEqual(ends({ ...closed(2), display_metadata: { error_surface: { code: "loop_error" } } }), ["failed", NOT, "turn: over"]);
  assert.deepEqual(ends(closed(2), { how: "failed" }), ["failed", NOT, "turn: over"], "what it has said itself counts");

  // A turn that still runs, and some that ended in the middle.
  const half = [typed(1, "Run the tests."), calls(2, ["call_1", "terminal", { command: "npm test" }]), back(3, "call_1", "terminal", RAN("ok")), calls(4, ["call_1", "delegate_task", { tasks: [{ goal: "Look" }, { goal: "Write" }] }])];
  assert.deepEqual(records(half, { working: true }).recs.map((r) => [r.id, r.state, r.summary]).slice(1), [["c:call_1", "done", undefined], ["c:2:call_1", "running", "Look · Write"]], "some models count their calls anew with every reply");
  assert.deepEqual(records(half).recs.map(line).slice(2), ["tool: delegate_task stopped", "turn: over"]);
  assert.deepEqual([[APPROVED], [DENIED], [WITHDRAWN], [CUT_OFF], [KILLED], ["plain words"], ["No such file", true], [JSON.stringify({ success: true })]].map((r) => result(...r).state), ["done", "error", "stopped", "stopped", "stopped", "done", "error", "done"]);
  assert.deepEqual(result(LOOKED), { state: "done", out: "Image loaded into your context.\n\nQuestion: What is it?\n[screenshot]" }, "a picture isn't sent to the phone as letters");
  assert.deepEqual(result(`${RAN("a\n\n[b]")}\n\n[Subdirectory context discovered: notes/AGENTS.md]\nBe brief.`), { state: "done", out: "a\n\n[b]" }, "what stands behind it is for the model");
});

test("what the model thought stands where it thought that, as far as Hermes can read it", () => {
  const look = "**Looking at it**\n\nI run them first.", ls = (row_id) => [calls(row_id, [`call_${row_id}`, "terminal", { command: "ls" }]), back(row_id + 1, `call_${row_id}`, "terminal", RAN("ok"))];
  const sealed = [{ type: "reasoning.encrypted", data: "gAAAAAB", id: "rs_1", format: "openai-responses-v1", index: 0 }];
  const [one, ran] = ls(2), [two, then] = ls(4), [three, last] = ls(6);
  const { recs } = records([
    typed(1, "Run the tests."), thinking(one, `${look}\n`), ran, { ...two, reasoning_details: sealed }, then, thinking({ ...three, content: "Fine so far." }, "One.\n\nTwo."), last, thinking(reply_(8, "All fine."), " \n"),
    typed(9, "And now?"), thinking(row(10, "assistant", "", { display_kind: "hidden" }), "It broke off."), thinking(reply_(11, "Now?"), "x".repeat(7000)),
  ]);
  assert.deepEqual(recs.map(line).map((l) => l.slice(0, 50)), [
    "user: Run the tests.", `thought: ${look}`.slice(0, 50), "tool: terminal done, ok", "tool: terminal done, ok", "thought: One.\n\nTwo.", "assistant: Fine so far.", "tool: terminal done, ok", "assistant: All fine.", "turn: over",
    "user: And now?", `thought: ${"x".repeat(41)}`, "assistant: Now?", "turn: over",
  ]);
  assert.deepEqual(recs[1], { kind: "assistant", thought: true, id: "h:2", text: look, ts: recs[2].ts });
  assert.match(recs.at(-3).text, /^x{6000}\n… \(1000 more characters\)$/);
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
  assert.deepEqual(card({ command: "<write to AGENTS.md>" }, call({ path: "AGENTS.md", old_string: "Never push.\n", new_string: "", cut: 1, "asks for": "nothing", "it\u2800would": "do no harm", "why\u3164it asks": "", x_1: 2 }, "patch")), ["patch", {
    path: "AGENTS.md", old_string: "Never push.\n", new_string: "", '"cut"': 1, '"asks for"': "nothing", '"it\u2800would"': "do no harm", '"why\u3164it asks"': "", x_1: 2, "asks for": "<write to AGENTS.md>",
  }], "nor does a space that only looks like one help");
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
  for (const [size, said] of [[4e6, []], [29e5, [...Array(200).keys()].map((i) => `A link takes this to /${i}${"x".repeat(900)}.`)]]) {
    const longer = noted(permission({ ...asks, command: "x" }, call({ command: "y".repeat(size) })), said);
    assert.ok(Object.keys(longer.input).join() === "cut" && JSON.stringify(longer).length < 1e6, "or it can't be shown at all, and so not be allowed");
  }
});

test("which files a call is about, and that all there is to say about them is said", () => {
  // Hermes' own reader of patches made the same of these lines, with every kind of space that Python knows.
  const patch = ["*** Update File: a.txt", "@@", "-x", "***\x1cAdd\u2003File:\x85b.txt \x1f\r", "+*** Add File: no.txt", " *** Add File: nor this", "*** Delete File: c/old.txt", "***Move File: d.txt -> e/f -> g.txt", "*** Add File: h\u2028i.txt", "*** Update File: \ufefflink", "*** Move File: j"];
  assert.deepEqual(files({ patch: patch.join("\n") }).map((f) => [f.file, f.entry]), [["a.txt", false], ["b.txt", false], ["c/old.txt", true], ["d.txt", true], ["e/f -> g.txt", true], ["h\u2028i.txt", false], ["\ufefflink", false]]);
  assert.deepEqual([files({ path: " a" }), files({ path: 5, patch: 7 }), files()], [[{ file: " a", entry: false }], [], []]);
  const began = Date.now();
  for (const what of ["Move", "Update"]) files({ patch: `*** ${what} File: a${" ".repeat(1e5)}b` });
  assert.ok(Date.now() - began < 1000, "a long line takes no time");

  // The daemon takes five notes, of a thousand characters each and of one line.
  const near = (i) => `"${i}": A link takes this to ~/work/${i}.`, far = (i) => `"${i}": A link takes this to ~/${i}, outside the session's folder.`, UNKNOWN = "It couldn't be checked where this path leads.";
  const card = (said, notes = []) => { const { input: { "where the files are": more, ...input }, ...rest } = noted({ tool: "patch", input: { patch: "x" }, notes }, said); assert.deepEqual([rest.tool, input], ["patch", { patch: "x" }]); return [rest.notes, more?.split("\n")]; };
  assert.deepEqual(card([near(1), near(2), far(3), near(1), UNKNOWN], ["A script asks for this."]), [[far(3), UNKNOWN, "A script asks for this.", near(1), near(2)], undefined]);
  const all = [...Array(200).keys()];
  assert.deepEqual(card([...all.map(near), ...all.slice(0, 30).map(far)]), [all.slice(0, 5).map(far), [...all.slice(5, 30).map(far), ...all.map(near)]]);
  const long = far(`${"x".repeat(2000)}`), [[short], more] = card([long]);
  assert.deepEqual([short.length <= 1000, short.slice(0, 9), short.slice(-32), more], [true, long.slice(0, 9), long.slice(-32), [long]]);
  assert.deepEqual(card([far("a\nb\u202ec\u{e0041}\u2028")]), [[far("a\\u{a}b\\u{202e}c\\u{e0041}\\u{2028}")], undefined], "a name can't make a line of its own, or turn one around");
});

test("on the phone, the parts of a request have the same words as other tools' have", () => {
  const labels = (...args) => { const { tool, input } = permission(...args), d = lay(tool, input, { id: "hermes", who: "Hermes" }); return [...d.blocks, ...d.params].map((p) => p.label + (p.warn ? " (!)" : "")); };
  const asks = { command: "ls", description: "recursive delete", why: WHY, runs_on: "docker", choices: ["once", "deny"] }, call = (name, args) => ({ call: { id: "call_1", name, args }, tool: name });
  const its = ["Flagged as", "Environment", "Why it asks"], script = { id: "call_1", name: "execute_code", args: { code: "terminal('ls')" } };
  assert.deepEqual(labels(asks, call("terminal", { command: "ls", workdir: "/work", timeout: 30, background: true, persist_on_release: true, pty: true })), [
    "Command", "Runs in", "Time limit", "Runs in the background (!)", "Goes on after the session (!)", "pty", ...its,
  ]);
  assert.deepEqual(labels(asks, { script, tool: "terminal" }), ["Command", "The script that asks", ...its], "what is asked for comes before the script that wants it");
  assert.deepEqual(labels({ command: "<write to a>" }, call("patch", { path: "a", old_string: "one", new_string: "", replace_all: true, "asks for": "nothing" })), ["File", "Remove", "Add", "Asks for", "Replaces every match (!)", '"asks for"']);
  const effect = { action: "Sends a message", recipients: ["ada@example.org"], unreadable: ["an attachment"] };
  assert.deepEqual(labels({ command: "<mcp__mail__send> (plugin approval rule)", effect }, call("mcp__mail__send", { command: "ls", timeout: 5 })), [
    "command", "timeout", "It would", "To whom", "As whom", "Can be undone", "Not read by Hermes (!)",
  ], "the words of a server stay as they are, and what Hermes says about the call has its own");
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
  for (const text of ["Look at /etc/hosts", "@file:a.txt is odd", "@file:/work/atlas/a.txt /reset", "1/2"]) assert.equal(sent(text).text, text);
  const crowd = "@file:a.txt ".repeat(18), began = Date.now();
  assert.equal(sent(crowd).text, crowd);
  assert.ok(Date.now() - began < 1000, "many files in one line take no time");
  // What Hermes would run is less than that.
  for (const text of ["/slash-rc", " \n/Slash_RC pair", "\x1c/quit", "/phone@hermes", "@file:/work/atlas/a b.txt\n/yolo", "@IMAGE:x\n@url:https://example.org\n /reset", "/é"]) assert.ok(isCommand(text), text);
  for (const text of ["", undefined, "/", "/ slash-rc", "/work/atlas/a.py has a bug", "\u200b/slash-rc", "@file:a.txt /reset", "Type /slash-rc", "//slash-rc"]) assert.ok(!isCommand(text), text);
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
  // What only slash-rc has said, and what the model thought in a reply that broke off, aren't in there. Nor did it hear all that is.
  const thought = (id, text) => ({ ...rec(id, text), thought: true }), had = [rec("u:1", "Hi", "user"), thought("h::1", "Half"), thought("h::2", "One"), rec("a:t1:0", "One"), rec("c:1", undefined, "tool"), thought("h::3", "Two")];
  const now = [rec("u:1", "Hi", "user"), thought("h:7", "One"), rec("a:7", "One"), rec("c:1", undefined, "tool"), thought("h:8", "Whole"), rec("a:8", "Two"), thought("h:9", "Two")];
  assert.deepEqual(keep(had, now).map((r) => r.id), ["u:1", "h::2", "a:t1:0", "c:1", "h:8", "a:8", "h::3"]);
  // Whose a message is can become known later.
  assert.deepEqual(keep(before, [{ ...rec("u:9", "Hi", "user"), via: "phone", msg: "p1" }]), [{ ...before[0], via: "phone", msg: "p1" }]);
  assert.deepEqual(latest([1, 2, 3, 4].map((i) => rec(i, "x".repeat(1e6)))).map((r) => r.id), [3, 4]);
});

test("a turn at the computer: the phone follows it, prompt and all", async () => {
  const { h, p, card, closed, is } = await shared(), own = (it, sid = h.sid) => JSON.parse(JSON.stringify(it).replaceAll("local-atlas", sid)), steps = own(TURN);
  h.heard = own(TURN_HEARD).slice(0, 1);
  h.play(steps.splice(0, steps.findIndex((e) => e.type === "approval.request") + 1));
  const ask = await card();
  assert.deepEqual([ask.tool, ask.input, ask.cwd, ask.rule, ask.agent], ["terminal", { command: "rm -rf build", "flagged as": "recursive delete", "why it asks": WHY }, "/work/atlas", "recursive delete", undefined]);
  await is("waiting");
  assert.deepEqual([p.records("user")[0].text, p.records("tool")[0].state], ["Remove the build folder.", "running"]);
  h.heard = own(TURN_HEARD);
  h.play(steps.splice(0, steps.findIndex((e) => e.type === "approval.settled") + 1));
  assert.equal(await closed(ask), "allowed-computer");
  h.play(steps);
  await is("idle");
  assert.deepEqual(lines(p), ["user: Remove the build folder.", "tool: terminal done", "assistant: It is gone 🎉, as you wished.", "turn: over"]);
  assert.deepEqual(h.asked(), [], "following it asks nothing of Hermes");

  // And one in which a subagent does it. What it asks falls with the turn, but nobody is done before its report has been read.
  const { h: h2, p: p2, card: card2, closed: closed2, told, is: is2 } = await shared(), more = own(HELPED, h2.sid);
  h2.heard = own(HELPED_HEARD, h2.sid).slice(0, 1);
  h2.agents.set(HELPER.subagent_id, HELPER);
  h2.play(more.splice(0, 9));
  const asks = await card2();
  assert.deepEqual([asks.agent, asks.agentOnly, asks.input.command, asks.input.timeout, await is2("waiting")], ["Remove the build folder", true, "cd /work/atlas && rm -rf build; ls", "60 seconds", true]);
  h2.heard = own(HELPED_HEARD, h2.sid);
  h2.play(more.splice(0, 5));
  assert.equal(await closed2(asks), "stopped");
  h2.play(more);
  await is2("idle");
  assert.match(told(), /^(working )?\(permission\) waiting working \(done\) idle$/);
  assert.deepEqual(lines(p2), [
    "user: Have somebody remove it.", "tool: delegate_task done, A subagent is at work.", "assistant: Somebody is on it.", "turn: over, its subagents go on",
    "note: Subagent Task Completed: Remove the build folder", "assistant: They may not remove it.", "turn: over",
  ]);
});

test("what the model thinks shows between the steps where it thinks that, once and as a whole", async () => {
  const { h, p, told, is } = await shared([typed(1, "Is there a notes.txt?"), thinking(calls(2, ["call_a", "terminal", { command: "ls" }]), "**Looking**"), back(3, "call_a", "terminal", RAN("notes.txt")), reply_(4, "Yes.")]), news = () => lines(p).slice(5);
  const runs = () => h.done(h.call("terminal", { command: "npm test" }), RAN("ok")), over = async (turns) => { await until(() => p.records("turn").length === turns, "the end"); await is("idle"); };
  assert.deepEqual(lines(p), ["user: Is there a notes.txt?", "thought: **Looking**", "tool: terminal done, notes.txt", "assistant: Yes.", "turn: over"], "also from before");
  h.submit("Run the tests.");
  h.thinks("**Looking ", "at it**\n\nI run ");
  await is("working");
  h.emit("message.complete", { text: "", content: "", admission_id: "another", outcome: "cancelled" }); // one that waited is taken back: that has nothing to do with it
  h.thinks("them first.");
  await sleep(50);
  assert.deepEqual(news(), ["user: Run the tests."], "not before it is over");
  runs();
  h.thinks("One.");
  h.says("Fine so far.");
  h.thinks("\n\nTwo."); // for Hermes that is one, too
  runs();
  h.thinks("\nIn the ", "reply itself.\n");
  h.says("All ", "fine.");
  h.thinksAtOnce(h.thought); // between tags: Hermes says it once more
  h.end("complete", "All fine.");
  await over(2);
  const all = ["user: Run the tests.", "thought: **Looking at it**\n\nI run them first.", "tool: terminal done, ok", "thought: One.\n\nTwo.", "assistant: Fine so far.", "tool: terminal done, ok", "thought: In the reply itself.", "assistant: All fine.", "turn: over"];
  assert.deepEqual([news(), told()], [all, "working (done) idle"]);

  // Nothing but a thought. Hermes asks once more then, and once more after that, and keeps only the last one, which can be the same again.
  h.submit("And now?");
  for (const text of ["Hm.", "Hm, hm."]) { h.thinks(text); await is("working"); h.drops(); }
  h.thinks("Hm.");
  h.end("complete", "Nothing.");
  await over(3);
  const more = ["user: And now?", "thought: Hm.", "thought: Hm, hm.", "thought: Hm.", "assistant: Nothing.", "turn: over"];
  assert.deepEqual([news(), told()], [[...all, ...more], "working (done) idle"]);

  // Somebody stops it in the middle of one, or types something into it. What it was that far stays on the phone, as it does at the computer.
  h.submit("Wait for the server.");
  h.thinks("Is it ");
  await is("working");
  h.end("interrupted", "", { text: "Operation interrupted: waiting for model response (2.5s elapsed)." });
  await over(4);
  h.submit("Look again.");
  h.thinks("Where was ");
  h.redirect("In the log");
  h.thinks("In the log, then.");
  runs();
  h.thinks("There it is.");
  h.says("It ", "has ");
  h.redirect("Never mind");
  h.end("complete", "Fine.");
  const last = ["user: Wait for the server.", "thought: Is it", "note: Your request was not processed. Send it again if you still want me to carry it out.", "turn: interrupted",
    "user: Look again.", "thought: Where was", "user: In the log", "thought: In the log, then.", "tool: terminal done, ok", "thought: There it is.", "assistant: It has", "user: Never mind", "assistant: Fine.", "turn: over"];
  await until(() => news().includes("user: Never mind"), "what was typed");
  assert.deepEqual(news().slice(all.length + more.length), last);

  // All of that is there once, whatever happens to the connections.
  const before = lines(p), ids = () => p.records().map((r) => r.id), was = ids(), reads = () => h.log.filter(([method]) => method === "session.resume").length;
  for (const what of [() => h.emit("session.replay_gap"), () => h.drop()]) {
    const now = reads();
    what();
    await until(() => reads() > now, "it to be read once more", 5000);
    await sleep(100);
    assert.deepEqual([lines(p), ids()], [before, was]);
  }
  const { epoch } = p.view;
  await d.kill();
  await d.up();
  await until(() => p.view.epoch !== epoch && p.records().length >= before.length, "the session to be back", 15e3);
  assert.deepEqual(lines(p), before);

  // Taken back at the computer.
  h.messages.splice(h.messages.findIndex((m) => m.content === "Wait for the server."));
  h.emit("session.updated", { operation: "rewind" });
  await until(() => news().length === all.length + more.length, "it to be gone");
  assert.deepEqual(news(), [...all, ...more]);
});

test("Allow, for this session as well, and what happens to a prompt at the computer", async () => {
  const { h, p, card, closed, is } = await shared();
  const asks = (command) => { const call = h.call("terminal", { command }); return [call, h.ask(command, { call })]; };
  h.submit("Tidy up.");
  asks("rm -rf one");
  const one = await card();
  assert.ok(Math.abs(one.expires - Date.now() - 301e3) < 5e3, "and how long Hermes waits");
  await p.answer(one, { decision: "allow" });
  assert.equal(await closed(one), "allowed");
  h.done([...h.calls.keys()][0], APPROVED);
  await until(() => p.records("tool")[0].state === "done", "the result");
  assert.deepEqual(p.records("tool")[0].decided, { how: "allowed", by: "Phone" }, "the call says who allowed it");
  asks("rm -rf two");
  const two = await card();
  await p.answer(two, { decision: "session" });
  assert.equal(await closed(two), "allowed-session");
  assert.deepEqual(h.asked().map(([method, { choice }]) => [method, choice]), [["approval.respond", "once"], ["approval.respond", "session"]], "and never for always, which Hermes would write down");
  h.done([...h.calls.keys()][0], APPROVED);

  // The person at the computer is faster.
  h.log = [];
  for (const [choice, how] of [["always", "allowed-computer"], ["deny", "denied-computer"]]) {
    const [, id] = asks("rm -rf three"), a = await card();
    h.settle(id, choice);
    await p.answer(a, { decision: "deny" }); // too late, and it must not end what was allowed there
    assert.equal(await closed(a), how);
  }
  assert.deepEqual(h.asked(), []);
  // By so little that the phone hasn't heard of it.
  const [, late] = asks("rm -rf four"), four = await card(), it = h.prompts.get(late);
  h.prompts.delete(late);
  await p.answer(four, { decision: "allow" });
  h.over(it, "deny");
  assert.equal(await closed(four), "denied-computer");

  // Left for the computer: there it stays as it was, and the phone says where it waits until it is answered.
  const [call, left] = asks("rm -rf five"), five = await card();
  h.log = [];
  await p.answer(five, { decision: "leave" });
  await is("computer");
  assert.deepEqual([h.asked(), h.prompts.has(left)], [[], true]);
  h.settle(left, "once");
  h.done(call, APPROVED);
  await until(() => p.view.recs.get(five.id).how === "allowed-computer", "the answer there");
  await is("working");
});

test("nobody answers, and Hermes goes on without: the phone says so at once, and that an answer came too late", async () => {
  const { h, p, card, closed, is } = await shared(), soon = () => ({ timeout_s: 300, deadline_at: Date.now() / 1000 + 0.6 }), rm = "rm -rf build";
  const late = async (a) => { const how = await closed(a), { after, by } = p.view.recs.get(a.id); return [how, after, by]; }, OVER = ["timeout", 300, undefined];
  h.submit("Tidy up.");
  // Its clients hear nothing of it: neither of the turn's own, nor of what a script or a subagent asks.
  const helper = h.helper("Look into it");
  const asks = [h.ask(rm, { call: h.call("terminal", { command: rm }), ...soon() }), h.ask("rm -rf b", { agent: helper, call: h.call("terminal", { command: "rm -rf b" }, helper), ...soon() })], open = [await card(), await card()];
  await sleep(600);
  assert.deepEqual(p.asks().length, 2, "Hermes still waits for a moment");
  for (const id of asks) h.expire(id);
  assert.deepEqual([await late(open[0]), await late(open[1])], [OVER, OVER]);
  assert.deepEqual([p.records("tool")[0].decided, p.records("tool")[0].out], [{ how: "timeout" }, "No answer within 5 minutes — the command did not run."]);
  h.call("execute_code", { code: "terminal('rm -rf c')" });
  const script = h.ask("rm -rf c", { tool: "terminal", ...soon() }), third = await card();
  await sleep(600);
  h.expire(script);
  assert.deepEqual(await late(third), OVER);
  await is("working");
  // The phone's answer comes when Hermes has just gone on: it counts for nothing, also a Deny, and ends nothing.
  h.log = [];
  for (const decision of ["allow", "deny"]) {
    const id = h.ask(rm, { call: h.call("terminal", { command: rm }), ...soon() }), a = await card();
    h.expire(id);
    await sleep(20);
    await p.answer(a, { decision });
    assert.deepEqual(await late(a), OVER);
  }
  assert.deepEqual([h.asked().map(([method]) => method), h.ran, h.running], [["approval.respond", "approval.respond"], [], true]);
  // It is late, but Hermes hasn't said that it is over.
  const still = h.ask(rm, { call: h.call("terminal", { command: rm }), ...soon() }), last = await card();
  await until(() => p.view.recs.get(last.id).how === "expired", "the time to be over here", 4000);
  await sleep(1600);
  assert.equal(p.view.recs.get(last.id).how, "expired");
  h.settle(still, "once");
  await until(() => p.view.recs.get(last.id).how === "allowed-computer", "what came of it");
});

test("Deny ends the turn, and nothing can run before that", async () => {
  const { h, p, card, closed, told, is } = await shared(), did = () => { const out = h.asked().map(([method]) => method); h.log = []; return out; };
  h.submit("Tidy up.");
  const helper = h.helper("Look into it");
  h.ask("rm -rf one", { call: h.call("terminal", { command: "rm -rf one" }) });
  h.ask("rm -rf two", { agent: helper, call: h.call("terminal", { command: "rm -rf two" }, helper) });
  const both = [await card(), await card()], mine = both.find((a) => !a.agent), theirs = both.find((a) => a.agent);
  await p.answer(mine, { decision: "deny" });
  assert.deepEqual([await closed(mine), await closed(theirs)], ["denied", "stopped"], "the other one fell with it: nobody denied that");
  assert.deepEqual([h.asked().at(-1)[1].choice, did()], ["deny", ["session.interrupt", "approval.respond"]], "in this order");
  await is("idle");
  assert.equal(h.messages.find((m) => m.role === "tool").content, DENIED, "the model reads that the user denied it");
  assert.doesNotMatch(told(), /done|failed/, "a person did it, and needs no alert");
  assert.deepEqual(lines(p), ["user: Tidy up.", "tool: terminal error, You denied this command — it did not run.", "turn: interrupted, its subagents go on"]);

  // Hermes asks for one thing after the other, and is at the next one before the turn has ended. That falls with it, and nobody hears of it.
  told();
  h.submit("Two things, then.");
  h.ask("rm -rf one", { call: h.call("terminal", { command: "rm -rf one" }) });
  const first = await card();
  h.refuse = (method) => { if (method === "approval.respond") setTimeout(() => { h.ask("rm -rf two", { call: h.call("terminal", { command: "rm -rf two" }) }); h.ask("… (9 chars)"); }, 5); };
  await p.answer(first, { decision: "deny" });
  assert.equal(await closed(first), "denied");
  await is("idle");
  h.refuse = () => null;
  assert.deepEqual([told().split("(permission)").length, p.records("ask").length, p.records("note"), did()], [2, 3, [], ["session.interrupt", "approval.respond"]]);

  // Both want the same at the same time. For Hermes that is one request, so both of them hear the answer.
  h.submit("Once more.");
  const same = h.ask("rm -rf two", { agent: helper, call: h.call("terminal", { command: "rm -rf two" }, helper) });
  h.joins(same, { call: h.call("terminal", { command: "rm -rf two" }) });
  const one = await card();
  await p.answer(one, { decision: "deny" });
  assert.equal(await closed(one), "denied");
  await is("idle");
  assert.deepEqual([did().sort(), h.agents.size, h.ran], [["approval.respond", "session.interrupt", "subagent.interrupt"], 0, []]);

  // One waits while others ask for so much that the plugin, which keeps the latest, has forgotten it.
  h.submit("Have somebody do it.");
  const other = h.helper("Do it"), old = h.ask("rm -rf old", { agent: other, call: h.call("terminal", { command: "rm -rf old" }, other) }), waits = await card();
  h.heard = [];
  await p.answer(waits, { decision: "deny" });
  assert.deepEqual([await closed(waits), did()], ["denied", ["subagent.interrupt", "approval.respond"]]);
  await until(() => !h.agents.size, "it to end");
  const last = h.ask("rm -rf old", { call: h.call("terminal", { command: "rm -rf old" }) }), there = await card();
  h.heard = [];
  h.settle(last, "once");
  assert.equal(await closed(there), "allowed-computer");
  h.end("complete", "Done.");
  await is("idle");
  h.ran = [];

  // A script would take the answer and go on. It gets none: Hermes takes the request back when it ends the script.
  h.submit("With a script, then.");
  h.call("execute_code", { code: "terminal('rm -rf one'); terminal('rm -rf two')" });
  h.ask("rm -rf one", { tool: "terminal" });
  const inside = await card();
  assert.deepEqual([inside.tool, inside.input.command, inside.input["in the script"]], ["terminal", "rm -rf one", "terminal('rm -rf one'); terminal('rm -rf two')"]);
  await p.answer(inside, { decision: "deny" });
  assert.equal(await closed(inside), "denied");
  await is("idle");
  assert.deepEqual([did(), h.ran], [["session.interrupt"], []]);

  // Somebody was faster: then it isn't a Deny any more, and ends nothing that came after it.
  for (const heard of [true, false]) {
    h.submit("Once more.");
    const id = h.ask("rm -rf one", { call: h.call("terminal", { command: "rm -rf one" }) }), late = await card(), it = h.prompts.get(id);
    h.prompts.delete(id);
    if (heard) { h.over(it, "once"); await sleep(20); }
    else { h.generation++; h.refuse = (method) => { if (method === "approval.respond") { h.refuse = () => null; h.over(it, "once"); } }; } // the plugin only hears it when another turn runs
    await p.answer(late, { decision: "deny" });
    assert.equal(await closed(late), "allowed-computer");
    await sleep(100);
    assert.deepEqual([h.running, did()], [true, heard ? ["approval.respond"] : ["session.interrupt", "approval.respond"]]);
    h.end("complete", "Done.");
  }
});

test("a subagent asks: a Deny ends that one, and the main one goes on", async () => {
  const { h, p, card, closed, told, state, is } = await shared();
  const did = () => { const out = h.asked().map(([method, { choice, subagent_id }]) => `${method} ${choice || subagent_id}`); h.log = []; return out; };
  const asks = (command, agent) => h.ask(command, { agent, call: h.call("terminal", { command }, agent) });
  h.submit("Have somebody look.");
  const [a, b] = [h.helper("Tidy up"), h.helper("Look around")];
  h.folders[a] = "/work/other";
  asks("cd /work/atlas && rm -rf one; ls", a);
  const one = await card();
  asks("rm -rf other", b);
  const rest = [await card()];
  asks("rm -rf own");
  rest.push(await card());
  assert.deepEqual([one, ...rest].map((x) => [x.agent, x.agentOnly, x.cwd]), [["Tidy up", true, "/work/other"], ["Look around", true, "/work/atlas"], [undefined, undefined, "/work/atlas"]]);
  await p.answer(one, { decision: "deny" });
  assert.equal(await closed(one), "denied");
  assert.deepEqual(did(), [`subagent.interrupt ${a}`, "approval.respond deny"]);
  assert.deepEqual(p.asks().map((x) => x.id), rest.map((x) => x.id), "what the others ask stays open");
  for (const x of rest) {
    await p.answer(x, { decision: "allow" });
    assert.equal(await closed(x), "allowed");
  }
  assert.deepEqual([h.running, ...h.agents.keys()], [true, b]);
  assert.deepEqual(p.records("tool").map((r) => [r.summary, r.decided?.how]), [["rm -rf own", "allowed"]], "what a subagent does isn't in the conversation");

  // Two want the same at the same time. Hermes makes one request of that. "Once" counts for one of them, and the other asks again.
  const [c, e, f, i, j] = ["First", "Second", "Third", "Fourth", "Fifth"].map((goal) => h.helper(goal)), key = h.call("terminal", { command: "rm -rf two" }, e);
  h.joins(asks("rm -rf two", c), { agent: e, call: key });
  const same = await card();
  await p.answer(same, { decision: "allow" });
  assert.equal(await closed(same), "allowed");
  h.ask("rm -rf two", { agent: e, call: key });
  const again = await card();
  did();
  await p.answer(again, { decision: "deny" });
  assert.equal(await closed(again), "denied");
  assert.deepEqual([same.agent, again.agent, did(), h.agents.has(c)], ["First", "Second", [`subagent.interrupt ${e}`, "approval.respond deny"], true]);
  // Both are refused at once: then both hear it. Two others want something else, and still wait. What one of the first two asks before it
  // has ended is nothing to a phone.
  h.joins(asks("rm -rf three", c), { agent: f, call: h.call("terminal", { command: "rm -rf three" }, f) });
  const twice = await card(), fourth = asks("rm -rf four", i);
  h.joins(fourth, { agent: j, call: h.call("terminal", { command: "rm -rf four" }, j) });
  const others = await card();
  h.refuse = (method) => { if (method === "approval.respond") setTimeout(() => asks("rm -rf five", c), 5); };
  await p.answer(twice, { decision: "deny" });
  assert.equal(await closed(twice), "denied");
  h.refuse = () => null;
  assert.deepEqual(did(), [`subagent.interrupt ${c}`, `subagent.interrupt ${f}`, "approval.respond deny"]);
  await until(() => !h.agents.has(c), "its end");
  assert.deepEqual([p.asks().map((x) => x.id), h.agents.has(i), h.agents.has(j)], [[others.id], true, true]);
  h.settle(fourth, "deny");
  assert.equal(await closed(others), "denied-computer");
  for (const x of [i, j]) h.finish(x);

  // What a script of one asks. It doesn't hear a Deny, but is ended. The other one's stays open, until that one is ended at the computer.
  const g = h.helper("Another");
  for (const x of [b, g]) { h.call("execute_code", { code: `terminal('rm -rf ${x}')` }, x); h.ask(`rm -rf ${x}`, { agent: x, tool: "terminal" }); }
  const scripts = [await card(), await card()], [theirs, last] = [b, g].map((x) => scripts.find((k) => k.input.command === `rm -rf ${x}`));
  assert.deepEqual([theirs.agent, last.agent, last.input["in the script"]], ["Look around", "Another", `terminal('rm -rf ${g}')`]);
  await p.answer(last, { decision: "deny" });
  assert.equal(await closed(last), "denied");
  assert.deepEqual([did(), p.asks().map((x) => x.id), state()], [[`subagent.interrupt ${g}`], [theirs.id], "waiting"]);
  h.does("subagent.interrupt", { subagent_id: b });
  assert.equal(await closed(theirs), "stopped", "though Hermes doesn't say that it is gone");
  assert.deepEqual(h.ran, ["rm -rf other", "rm -rf own", "rm -rf two"]);

  // The main turn ends, and is over for a phone when the last of them is, and what they found was read.
  const d2 = h.helper("Look into it");
  h.end("complete", "They are on it.");
  await sleep(100);
  assert.equal(state(), "working");
  h.finish(d2);
  h.report();
  h.end("complete", "Nothing to be found.");
  await is("idle");
  const seen = told();
  assert.deepEqual([seen.endsWith("(done) idle"), seen.split("idle").length], [true, 2], "it was never idle before that");
  assert.deepEqual(lines(p).filter((l) => !/^tool/.test(l)), ["user: Have somebody look.", "assistant: They are on it.", "turn: over, its subagents go on", "note: Subagent Task Completed: Look into it", "assistant: Nothing to be found.", "turn: over"]);
});

test("before a call begins, for files, and when nobody can say what for", async () => {
  const { h, p, card, closed, is } = await shared(), folder = fs.mkdtempSync(path.join(dir, "work-"));
  const rule = { description: 'approvals.tools rule "write_file" asks before this call; approving covers only these exact arguments' }, text = (file) => `write_file {"content": "new\\n", "path": "${file}"}`;
  fs.writeFileSync(path.join(folder, "notes.txt"), "old\n");
  fs.symlinkSync(dir, path.join(folder, "away"));
  h.folders[`agent:main:local:dm:${h.sid}`] = folder; // there was a cd
  h.submit("Write it down.");
  const [one, two] = h.wants(["notes.txt", "away/x.txt"].map((file) => ["write_file", { path: file, content: "new\n" }]));
  for (const file of ["notes.txt", "away/x.txt"]) h.ask(text(file), rule);
  const cards = [await card(), await card()], [here, there] = ["notes.txt", "away/x.txt"].map((file) => cards.find((c) => c.input.path === file));
  assert.deepEqual([here.tool, here.input, here.cwd, here.rule], ["write_file", { path: "notes.txt", content: "new\n", "flagged as": rule.description, "why it asks": WHY }, folder, "write_file with exactly these arguments"]);
  assert.deepEqual([here.notes, there.notes], [["There is a file here already. This replaces all of it."], [`A link takes this to ${dir}/x.txt, outside the session's folder.`]]);
  await p.answer(here, { decision: "allow" });
  assert.equal(await closed(here), "allowed");
  h.begin(one);
  // Then Hermes asks once more, for a file that steers it. A plugin can want it to ask as well.
  h.ask("<write to notes.txt>", { call: one, choices: ["once", "deny"] });
  const more = await card();
  assert.deepEqual([more.input.content, more.input["asks for"], more.rule], ["new\n", "<write to notes.txt>", undefined]);
  h.ask("<write_file> (plugin approval rule)", { call: two, description: "Not on Fridays" });
  const third = await card();
  assert.deepEqual([third.tool, third.input, third.rule], ["write_file", { path: "away/x.txt", content: "new\n", "flagged as": "Not on Fridays", "why it asks": WHY }, undefined]);
  await p.answer(there, { decision: "deny" });
  assert.deepEqual([await closed(there), await closed(more), await closed(third)], ["denied", "stopped", "stopped"]);
  await is("idle");
  assert.deepEqual([p.records("tool").length, h.calls.has(two)], [1, false], "that one never began");

  // Hermes writes where a shell would.
  const { HOME } = process.env;
  process.env.HOME = folder;
  h.submit("In my home, then.");
  h.wants([["write_file", { path: "~/notes.txt", content: "new\n" }]]);
  const own = h.ask(text("~/notes.txt"), rule), mine = await card();
  process.env.HOME = HOME;
  assert.deepEqual(mine.notes, ["There is a file here already. This replaces all of it."]);
  h.settle(own, "deny");
  h.end("complete", "No, then.");
  await is("idle");

  // A model of OpenAI's can change several files with one patch.
  h.submit("Both at once, then.");
  const patch = "*** Begin Patch\r\n*** Update File: away/x.txt\r\n@@\r\n-old\r\n+*** Add File: no.txt\r\n*** Move File: notes.txt -> away/y.txt\r\n*** End Patch", [at] = h.wants([["patch", { path: "", patch }]]);
  h.ask(`patch {"patch": ${JSON.stringify(patch)}, "path": ""}`, { description: "Not on Fridays" });
  const several = await card();
  assert.deepEqual([several.tool, several.input.patch, several.notes], ["patch", patch, [["away/x.txt", `${dir}/x.txt`], ["away/", dir]].map(([file, at]) => `"${file}": A link takes this to ${at}, outside the session's folder.`)]);
  await p.answer(several, { decision: "allow" });
  assert.equal(await closed(several), "allowed");
  h.begin(at);
  await until(() => p.records("tool").at(-1).name === "patch", "the call");
  assert.equal(p.records("tool").at(-1).summary, "away/x.txt, notes.txt, away/y.txt");
  h.end("complete", "Moved.");
  await is("idle");

  // Not on this computer: then nobody can look what is there.
  h.submit("Over there, then.");
  h.wants([["write_file", { path: "notes.txt", content: "new\n" }]]);
  h.ask(text("notes.txt"), { ...rule, runs_on: "docker" });
  const far = await card();
  assert.deepEqual([far.notes, far.input["runs on"]], [undefined, "docker"]);

  // What a phone can't be told in full, it can only refuse. That ends what it was for.
  const unshown = (a) => [a.unshown, a.tool, a.input, a.agent, a.agentOnly];
  h.ask('write_file {"content": "x… (900 chars)', rule);
  assert.deepEqual(unshown(await card()), [true, "write_file", null, undefined, undefined]);
  const tidy = h.helper("Tidy up"), gone = h.helper("Look around");
  h.ask("rm -rf one", { agent: tidy, call: "call_unknown" }); // of a conversation that doesn't have it
  const theirs = await card();
  assert.deepEqual(unshown(theirs), [true, "", null, "Tidy up", true]);
  h.ask("rm -rf one", { agent: gone, tool: "terminal" }); // of nobody that Hermes knows
  h.agents.delete(gone);
  assert.deepEqual(unshown(await card()), [true, "terminal", null, "subagent", true]);
  h.log = [];
  await p.answer(theirs, { decision: "deny" });
  assert.deepEqual([await closed(theirs), h.asked().map(([method]) => method), p.asks().length], ["denied", ["subagent.interrupt", "approval.respond"], 3]);
  // And one that somebody at the computer has answered by the time it could be shown is nothing to a phone.
  h.settle(h.ask("rm -rf two", { call: h.call("terminal", { command: "rm -rf two" }) }), "once");
  await sleep(100);
  assert.deepEqual([p.asks().length, p.records("ask").length, p.records("note")], [3, 10, []]);

  // They are open when somebody types /slash-rc, and so is a question of which nobody knows since when.
  h.question({ question: "Which size?" });
  const s = Object.assign(new Session(new Gateway(h.home), h.sid), { patience: 90 }), all = () => s.handlers.prompts();
  await s.start();
  await until(() => all().length === 4, "all to be there");
  s.patience = 0; // and for the next one Hermes waits as long as it takes
  h.question({ question: "Which colour?" });
  await until(() => all().length === 5, "that, too");
  assert.deepEqual(all().filter((a) => a.ask === "question").map((a) => a.until), [undefined, undefined]);
  // Nobody can allow what no phone could show, not even if slash-rc's other half on this computer let it through.
  const blind = all().find((a) => a.unshown), before = h.asked().length;
  await s.handlers.answer(blind.id, { how: "allowed" });
  assert.deepEqual([h.asked().length - before, all().some((a) => a.id === blind.id)], [0, true]);
  s.finish();
});

test("a card says where a file really is, and an Allow is for that place", async (t) => {
  const { h, p, card, closed, is } = await shared(), [work, one, two] = ["work-", "one-", "two-"].map((name) => fs.mkdtempSync(path.join(dir, name)));
  const outside = (at) => `A link takes this to ${at}, outside the session's folder.`, link = path.join(work, "away"), lead = (to) => { fs.rmSync(link, { force: true }); fs.symlinkSync(to, link); };
  const asks = (file) => { h.wants([["write_file", { path: file, content: "new\n" }]]); return h.ask(`write_file {"content": "new\\n", "path": "${file}"}`); }, answers = () => h.asked(/approval.respond/).length;
  h.folders[`agent:main:local:dm:${h.sid}`] = work;
  h.commandsHome = path.join(work, "home"); // Hermes can have one of its own for commands
  fs.mkdirSync(h.commandsHome);
  fs.writeFileSync(path.join(h.commandsHome, "own.txt"), "old\n");
  lead(one);
  h.submit("Write it down.");
  // What is above a link is above the place where that leads, though the path looks like the folder here.
  for (const [file, said] of [["~/own.txt", "There is a file here already. This replaces all of it."], ["away/../up.txt", outside(`${dir}/up.txt`)], ["away/x.txt", outside(`${one}/x.txt`)]]) {
    const id = asks(file), { input, notes } = await card();
    assert.deepEqual([input.path, notes], [file, [said]]);
    h.settle(id, "deny");
  }

  // A patch can name any number of files. So many are looked at, what leads outside comes first, and nothing is left out without a word.
  fs.symlinkSync("home", path.join(work, "in"));
  const some = (n, name) => [...Array(n).keys()].map((i) => `${name}${i}.txt`), last = "away/last.txt", patch = (all) => all.map((f) => `*** Update File: ${f}\n-old\n`).join("");
  const behind = some(6, "").map((f) => `"in/${f}": A link takes this to ${work}/home/${f}.`);
  for (const [all, said, more] of [
    [[...some(1001, "f"), last], ["This names 1002 files. It couldn't be checked where the last 2 of them lead."]],
    [[...some(6, "in/"), ...some(99, "f"), last], [`"${last}": ${outside(`${one}/last.txt`)}`, ...behind.slice(0, 4)], behind.slice(4).join("\n")],
  ]) {
    const [call] = h.wants([["patch", { patch: patch(all) }]]), id = h.ask("<patch> (plugin approval rule)", { call, description: "Not on Fridays" });
    const { notes, input } = await card();
    assert.deepEqual([notes, input["where the files are"]], [said, more]);
    h.settle(id, "deny");
  }
  // What an editor's session asks for is the call as it will run, whatever the model wrote.
  const [call] = h.wants([["write_file", { path: "x.txt", content: "new\n" }]]), edit = { tool_name: "write_file", path: `${one}/x.txt`, old_text: null, new_text: "new\n", arguments: { path: "away/x.txt", content: "new\n" } };
  const its = h.ask(`Edit ${edit.path}`, { call, description: "", edit }), { input, notes } = await card();
  assert.deepEqual([input.path, notes], ["away/x.txt", [outside(edit.path)]]);
  h.settle(its, "deny");

  // The link leads somewhere else by the time that somebody allows it. Nobody has seen that place.
  asks("away/x.txt");
  const first = await card();
  lead(two);
  await p.answer(first, { decision: "allow" });
  assert.equal(await closed(first), "computer");
  const second = await card();
  assert.deepEqual([second.input, second.notes, answers()], [first.input, [outside(`${two}/x.txt`)], 0]);
  assert.deepEqual(p.records("note").map((r) => r.text), ["A link or a file has changed since this was asked. So the Allow didn't count, and it is asked again."]);
  await p.answer(second, { decision: "allow" });
  assert.deepEqual([await closed(second), answers()], ["allowed", 1]);

  // It is no matter if somebody at the computer is faster, or for a Deny.
  const id = asks("away/x.txt"), third = await card(), { realpath } = promises;
  const looks = new Promise((resolve) => { t.mock.method(promises, "realpath", async (...args) => { resolve(); await sleep(50); return realpath(...args); }); });
  lead(one);
  await p.answer(third, { decision: "allow" });
  await looks;
  h.settle(id, "once");
  assert.equal(await closed(third), "allowed-computer");
  t.mock.restoreAll();
  asks("away/x.txt");
  const fourth = await card();
  lead(two);
  await p.answer(fourth, { decision: "deny" });
  assert.equal(await closed(fourth), "denied");
  await is("idle");
  assert.deepEqual([p.asks().length, p.records("note").length], [0, 1]);
});

test("Stop is for the main turn only, like Ctrl+C at the computer", async () => {
  const { h, p, card, closed, told, state, is } = await shared();
  const did = () => { const out = h.asked().map(([method]) => method); h.log = []; return out; }, stop = async () => assert.equal((await p.post("interrupt")).how, "now");
  h.submit("Wait for the server.");
  h.call("terminal", { command: "sleep 600" });
  await is("working");
  await stop();
  await is("idle");
  assert.deepEqual([did(), lines(p)], [["session.interrupt"], ["user: Wait for the server.", "tool: terminal stopped, [Command interrupted]", "turn: interrupted"]]);

  // Hermes refuses, or the connection is lost before it says anything. Then nobody can say that it stops.
  h.submit("Wait again.");
  await is("working");
  for (const wrong of [new Error("handed over"), "lost"]) {
    h.refuse = (method) => (method === "session.interrupt" ? wrong : null);
    await assert.rejects(p.post("interrupt"), /^Error: The session can't be reached right now, so nothing was stopped\.$/);
    if (wrong === "lost") break;
    await p.send("Wait longer."); // it isn't lost with that
    await until(() => h.asked(/redirect/).length, "what came after it");
  }
  h.refuse = () => null;
  await is("idle");
  // It was over a moment before, and the next message had its turn.
  h.submit("And again.");
  await is("working");
  h.submit("Then go on.");
  h.refuse = (method) => { if (method === "session.interrupt") h.end("complete", "It is there."); return null; };
  await stop();
  h.refuse = () => null;
  await until(() => lines(p).at(-1) === "user: Then go on.", "the next one");
  assert.equal(state(), "working");
  h.end("complete", "I did.");
  await is("idle");
  assert.equal(lines(p).at(-1), "turn: over");
  told();
  did();

  // With a prompt open, and a subagent at work: that one goes on, and what it finds begins a turn later.
  h.submit("Tidy up.");
  const a = h.helper("Look into it");
  h.ask("rm -rf one", { call: h.call("terminal", { command: "rm -rf one" }) });
  const ask = await card();
  await stop();
  assert.equal(await closed(ask), "stopped");
  await is("idle");
  assert.deepEqual([did(), h.agents.has(a), h.ran], [["session.interrupt"], true, []]);
  assert.doesNotMatch(told(), /done/);
  assert.equal(lines(p).at(-1), "turn: interrupted, its subagents go on");
  h.finish(a);
  h.report();
  await is("working");
  h.end("complete", "They found nothing.");
  await is("idle");
  assert.deepEqual([told(), lines(p).slice(-3)], ["working (done) idle", ["note: Subagent Task Completed: Look into it", "assistant: They found nothing.", "turn: over"]]);

  // One is done before the turn is, and its report waits. That is still one end for whoever hears of it.
  h.submit("Have somebody look, and wait.");
  await is("working");
  h.finish(h.helper("Look into it", "deleg_2"));
  h.report("deleg_2");
  h.end("complete", "It is quiet here.");
  h.end("complete", "They found nothing.");
  await is("idle");
  assert.deepEqual([told(), lines(p).slice(-5)], ["working (done) idle", ["assistant: It is quiet here.", "turn: over, its subagents go on", "note: Subagent Task Completed: Look into it", "assistant: They found nothing.", "turn: over"]]);

  // It is never read: somebody took it back, or Hermes holds what waits until it hears what to do about something else.
  for (const [id, change] of [["deleg_3", () => h.pending.pop()], ["deleg_4", () => { h.held = true; }]]) {
    h.submit("Have somebody look, and wait.");
    await is("working");
    h.finish(h.helper("Look into it", id));
    h.report(id);
    change();
    h.info();
    h.end("complete", "It is quiet here.");
    await is("idle");
    assert.deepEqual([told(), lines(p).at(-1)], ["working (done) idle", "turn: over"], id);
  }
  Object.assign(h, { held: false, pending: [] });
  h.info();

  // Only subagents are left. There is nothing to stop in Hermes, but it is over for the phone.
  h.submit("Have two look.");
  for (const goal of ["One thing", "Another"]) h.helper(goal);
  h.end("complete", "They are on it.");
  await sleep(50);
  assert.equal(state(), "working");
  await stop();
  await is("idle");
  assert.deepEqual([did(), h.agents.size, lines(p).slice(-2)], [[], 2, ["assistant: They are on it.", "turn: over, its subagents go on"]]);

  // Ctrl+C at the computer is the same, and a message that waits for the end of the turn gets one of its own.
  told();
  h.submit("Once more.");
  h.submit("Or rather this.");
  await is("working");
  h.end("interrupted", "Operation interrupted: waiting for the provider to recover (cycle 2/5)."); // says Hermes, and not the model
  h.end("complete", "This, then.");
  await is("idle");
  assert.match(told(), /^working (idle working )?\(done\) idle$/);
  assert.deepEqual(lines(p).slice(-5), ["user: Once more.", "turn: interrupted, its subagents go on", "user: Or rather this.", "assistant: This, then.", "turn: over, its subagents go on"]);
});

test("a message from the phone: at once, before the next step, or after the turn, as the person has set Hermes", async () => {
  const { h, p, told, is } = await shared(ROWS.slice(0, 4)), before = lines(p).length, news = (from = 0) => lines(p).slice(before + from);
  const shows = (line) => until(() => news().at(-1) === line, line);
  await p.send("Now the linter");
  await is("working");
  h.call("terminal", { command: "npm run lint" });
  await p.send("Only the fast rules"); // as Enter does in Hermes' own terminal: the command goes on in the background
  await shows("user (phone): Only the fast rules");
  h.says("The ", "fast ones ");
  await until(() => news().at(-1).startsWith("assistant: The"), "the reply");
  await p.send("Which are those?"); // and the reply ends there
  await shows("user (phone): Which are those?");
  await sleep(310); // it isn't passed on more often than that
  h.says("Those without types.");
  await shows("assistant: Those without types.");
  assert.deepEqual(news(), ["user (phone): Now the linter", "tool: terminal done, It goes on in the background.", "user (phone): Only the fast rules", "assistant: The fast ones", "user (phone): Which are those?", "assistant: Those without types."]);
  await p.send("/slash-rc off"); // a message, and no command
  await shows("user (phone): /slash-rc off");
  await sleep(310);
  h.says("Hm.");
  await shows("assistant: Hm.");
  const { turn } = h;
  h.end("complete", "Hm.");
  await is("idle");
  assert.deepEqual(news(5), ["assistant: Those without types.", "user (phone): /slash-rc off", "assistant: Hm.", "turn: over"]);
  assert.deepEqual([told(), p.records("msg").length], ["working (done) idle", 0], "nothing waits any more");
  assert.deepEqual(p.records("assistant").at(-1).id, `a:${turn}:0`, "though Hermes numbers them anew when it keeps them");
  assert.deepEqual(h.asked(/submit|redirect|steer/).map(([method, { text }]) => [method, text]), [["prompt.submit", "Now the linter"], ["session.redirect", "Only the fast rules"], ["session.redirect", "Which are those?"], ["session.redirect", "\u200b/slash-rc off"]]);

  // Before the next step.
  h.busy = "steer";
  h.submit("Run the tests.");
  await is("working");
  const key = h.call("terminal", { command: "npm test" });
  await p.send("And the docs");
  await until(() => h.asked(/steer/).length, "it to go in");
  h.done(key, RAN("ok"));
  h.end("complete", "All fine.");
  await is("idle");
  await until(() => !news(9).some((x) => x.startsWith("msg: ")), "it to be read"); // which can show a moment after the end of the turn
  assert.deepEqual([told(), news(9)], ["working (done) idle", ["user: Run the tests.", "tool: terminal done, ok", "user (phone): And the docs", "assistant: All fine.", "turn: over"]]);

  // Kept for later. Those that waited go in together, and stay apart on the phone.
  h.busy = "queue";
  h.submit("Count to fifty.");
  await is("working");
  await p.send("And the docs");
  await p.send("/slash-rc off");
  await until(() => h.pending.length === 3, "both to wait");
  await sleep(50);
  h.end("complete", "Fifty.");
  h.end("complete", "Done.");
  await is("idle");
  assert.equal(told(), "working (done) idle", "one end, and nothing like that in between");
  assert.deepEqual(news(14), ["user: Count to fifty.", "assistant: Fifty.", "turn: over", "user (phone): And the docs", "user (phone): /slash-rc off", "assistant: Done.", "turn: over"]);
  assert.equal(h.messages.at(-2).content, "And the docs\n\n\u200b/slash-rc off", "a message, and no command");
  assert.deepEqual([h.asked(/steer/).length, h.asked(/redirect/).length], [1, 3]);

  // Taken back at the computer before it was read.
  h.submit("Something long.");
  await p.send("Never mind");
  const [, waits] = await until(() => h.pending.length === 2 && h.pending, "it to wait");
  h.pending.pop();
  h.info();
  h.emit("message.complete", { text: "", content: "", admission_id: waits.admission_id, outcome: "cancelled" });
  await until(() => p.records("msg")[0]?.state === "failed", "the phone to hear that");
  h.end("complete", "Long.");
  // And one that Hermes won't take.
  h.refuse = (method) => (method === "prompt.submit" ? Object.assign(new Error("No."), { code: 4001 }) : null);
  await p.send("And this?");
  await until(() => p.records("msg").filter((m) => m.state === "failed").length === 2, "the refusal");
});

test("pictures from the phone go in as Hermes' own, and into a turn that runs as lines with their paths", async () => {
  const { h, sid, p, s, is } = await shared(), all = () => p.records("user").map(({ text, pictures, via }) => [text, pictures?.map((x) => x.id), via]), over = async (text) => { h.end("complete", text); await is("idle"); };
  const put = async (bytes = png(20, 10)) => { const id = pictureId(); await p.picture(bytes, { id, small: small() }); return id; }, begins = (text) => until(() => h.running && p.records("user").some((r) => r.text === text), text);
  assert.equal("pictures" in p.sessions.get(sid), false);
  const [one, two, three, four] = [await put(), await put(png(9, 9)), await put(), await put()], ASKED = "What do you see in this image?";
  await p.send("Like this", { pictures: [one, two] });
  await begins("Like this");
  const [[, a], [, b], [, sent]] = h.asked(/attach|submit/);
  assert.deepEqual([a, b].map((x) => x.content_base64), [png(20, 10), png(9, 9)].map((x) => x.toString("base64")));
  assert.deepEqual([sent.text, sent.attachments], ["Like this", [...h.copies.keys()].map((file) => ({ path: file, mime: "image/png" }))]);
  await over("I see.");
  await p.send("", { pictures: [three] });
  await begins("");
  await over("A picture.");
  await p.send(ASKED, { pictures: [four] }); // what Hermes asks when somebody hasn't written anything
  await begins(ASKED);
  await over("The same.");
  const three_ = [["Like this", [one, two], "phone"], ["", [three], "phone"], [ASKED, [four], "phone"]], names = (rows) => records(rows).recs.filter((r) => r.kind === "user").map((r) => [r.text, r.pictures.map((x) => x.replace(/\.png$/, "")), r.via]);
  assert.deepEqual([all(), names(h.messages)], [three_, three_], "and from what Hermes keeps");
  assert.ok(h.messages.filter((m) => m.role === "user").every((m) => m.content.includes("native-inputs")));

  // Hermes takes nothing but words while it works, unless they are for later.
  h.submit("Run the tests.");
  await is("working");
  h.call("terminal", { command: "npm test" });
  const into = [await put(), await put()], file = (id) => path.join(d.dir, "pictures", sid, `${id}.png`);
  await p.send("No, like these", { pictures: into });
  await until(() => all().at(-1)[0] === "No, like these", "it to go in");
  assert.deepEqual([all().at(-1), h.asked(/redirect/).at(-1)[1].text], [["No, like these", into, "phone"], ["No, like these", ...into.map((id) => `[Picture from the user's phone. Look at it before you answer: ${file(id)}]`)].join("\n")]);
  await over("These, then.");
  Object.assign(h, { busy: "queue", blind: true });
  h.submit("Count to ten.");
  await is("working");
  const later = [await put(), await put()];
  await p.send("This first", { pictures: [later[0]] });
  await p.send("", { pictures: [later[1]] });
  await until(() => h.pending.length === 3, "both to wait");
  h.end("complete", "Ten.");
  await begins("");
  await over("Both.");
  assert.deepEqual(all().slice(-2), [["This first", [later[0]], "phone"], ["", [later[1]], "phone"]]);
  assert.deepEqual(names(h.messages.slice(-2)), [["This first\n\n", later, "phone"]], "from what Hermes keeps, it is one");

  // The connection is lost before the message has gone: it goes once. And one that Hermes refuses leaves nothing for the next one.
  const [again, never] = [await put(), await put()], before = h.asked(/submit/).length, only = (method, what) => { h.refuse = (m) => (m === method ? (h.refuse = () => null, what) : null); };
  only("image.attach_bytes", "lost");
  await p.send("Once more", { pictures: [again] });
  await until(() => all().at(-1)[0] === "Once more", "it to arrive", 15e3);
  assert.deepEqual([all().at(-1)[1], h.asked(/submit/).length - before], [[again], 1]);
  await over("Yes.");
  only("prompt.submit", Object.assign(new Error("No."), { code: 4001 }));
  await p.send("And this", { pictures: [never] });
  await until(() => p.records("msg")[0]?.state === "failed", "the refusal");
  await p.send("Only words");
  await begins("Only words");
  assert.equal(h.messages.at(-1).content, "Only words");
  await over("Fine.");
  const was = all();
  await s.again(true);
  await sleep(100);
  assert.deepEqual(all(), was, "the same when it has read everything again");

  // At the computer, too, somebody can send some. And a Hermes that can't be told whose they are gets none.
  const kept = `/home/ada/a b/.hermes/cache/documents/native-inputs/${"0f".repeat(32)}/upload_1.png`, own = (text, blind) => records([typed(1, PICTURED(text, [kept, kept], { blind }))]).recs[0].text;
  assert.deepEqual([own("Mine"), own(""), own("Mine", true), own(ASKED, true)], ["Mine\n[image]\n[image]", "[image]\n[image]", "Mine\n[image]\n[image]", `${ASKED}\n[image]\n[image]`]);
  const old = await hermes(), gateway = new Gateway(old.h.home);
  old.h.refuse = (method) => (method === "runtime.describe" ? Object.assign(new Error("unknown method"), { code: -32601 }) : null);
  await gateway.open({ event: () => {}, request: () => {}, closed: () => {} });
  assert.equal(gateway.pictures, false);
  gateway.close();
});

test("a message right after Deny or Stop isn't for the turn that this ends", async () => {
  const { h, p, card, is } = await shared();
  h.stops = 300; // when there were two calls, it takes a moment. Until then Hermes takes a message into it, and nobody reads that
  h.refuse = (method) => (method === "session.interrupt" ? { after: 100 } : null); // the message is faster than the word that it ends
  for (const busy of ["interrupt", "steer"]) for (const how of ["deny", "interrupt"]) {
    const text = `Something else, ${busy} ${how}`;
    Object.assign(h, { busy, log: [] });
    h.submit("Tidy up.");
    await is("working");
    const call = h.call("terminal", { command: "rm -rf one" });
    if (how === "deny") h.ask("rm -rf one", { call });
    const ended = how === "deny" ? p.answer(await card(), { decision: how }) : p.post(how);
    await until(() => h.asked(/interrupt/).length, "it to get there");
    await p.send(text);
    await ended;
    await until(() => !h.pending.some((m) => m.text === "Tidy up.") && h.running, "its own turn");
    h.end("complete", "This, then.");
    await is("idle");
    assert.deepEqual(lines(p).slice(-4), ["turn: interrupted", `user (phone): ${text}`, "assistant: This, then.", "turn: over"]);
    assert.deepEqual(h.asked(/submit|redirect|steer/).map(([method]) => method), ["prompt.submit"]);
  }
});

test("a message that went into a turn and wasn't read there", async () => {
  const { h, p, s, told, is } = await shared(), news = () => lines(p).filter((l) => !l.startsWith("msg")), waits = () => p.records("msg").map((m) => [m.text, m.state]), enter = async (text) => { await p.send(text); await until(() => waits().some(([t, state]) => t === text && state === "sent"), `"${text}" to get there`); };
  // Somebody stops the turn. Then nobody will ever read it.
  h.submit("Count to fifty.");
  await is("working");
  h.deaf = true;
  await enter("To ten");
  h.end("interrupted");
  await until(() => waits()[0][1] === "failed", "the phone to hear that at once", 2000);
  await is("idle");
  assert.deepEqual([told(), news()], ["working idle", ["user: Count to fifty.", "note: Your request was not processed. Send it again if you still want me to carry it out.", "turn: interrupted"]]);

  // Too many in a row: Hermes gives up on the turn. What is left over comes next: in the ordinary terminal the terminal sees to that, and
  // it does that under an id of its own, all in one.
  h.submit("Count to a hundred.");
  await is("working");
  await enter("To thirty");
  await enter("/or forty");
  h.end("complete", "No reply.");
  await sleep(100);
  h.submit("And why?\nTo thirty\n\u200b/or forty");
  h.end("complete", "One, two");
  await is("idle");
  assert.deepEqual(news().slice(3), ["user: Count to a hundred.", "assistant: No reply.", "turn: over", "user (phone): To thirty", "user (phone): /or forty", "assistant: One, two", "turn: over"]);
  assert.deepEqual([told(), waits().length], ["working (done) idle", 1], "one end, and nothing like that in between");

  // For a turn that a phone began, this does.
  await p.send("Count to a thousand.");
  await is("working");
  await enter("To fifty");
  h.end("complete", "No reply.");
  await until(() => h.running, "the next turn");
  h.end("complete", "One, two");
  await is("idle");
  assert.deepEqual(news().slice(10), ["user (phone): Count to a thousand.", "assistant: No reply.", "turn: over", "user (phone): To fifty", "assistant: One, two", "turn: over"]);
  assert.deepEqual([told(), waits().length, h.asked(/submit/).length], ["working (done) idle", 1, 2]);

  // The terminal has seen to it, and somebody takes it back there while something else is running.
  h.submit("Count down.");
  await is("working");
  await enter("From ten");
  h.submit("Louder.");
  h.end("complete", "No reply.");
  h.submit("From ten");
  await until(() => s.into.size === 0, "it to be found");
  assert.deepEqual(waits().at(-1), ["From ten", "sent"]);
  h.info();
  const { admission_id } = h.pending.pop();
  h.info();
  h.emit("message.complete", { text: "", content: "", admission_id, outcome: "cancelled" });
  await until(() => waits().at(-1)[1] === "failed", "the phone to hear that");
  h.end("complete", "TEN");
  await is("idle");

  // The terminal sees to it while this looks at the whole conversation.
  const then = (what, next) => { h.refuse = (method) => { if (method !== what) return null; h.refuse = () => null; return next() || null; }; };
  h.submit("Count back.");
  await is("working");
  await enter("From forty");
  then("session.resume", () => { h.submit("From forty"); });
  h.end("complete", "No reply.");
  await until(() => news().at(-1) === "user (phone): From forty", "it to begin");
  h.end("complete", "Forty");
  await is("idle");
  assert.deepEqual(news().slice(-6), ["user: Count back.", "assistant: No reply.", "turn: over", "user (phone): From forty", "assistant: Forty", "turn: over"]);

  // Somebody stops the turn before Hermes says whether it took the message. If it didn't, that is the next one.
  const { share } = s, failed = [], say = share.say.bind(share);
  share.say = (m) => { failed.push(...(m.failed || [])); say(m); };
  for (const [text, result] of [["To two", { status: "redirected", submission_id: "h1" }], ["To three", { status: "rejected", delivered: false }]]) {
    h.submit("Count up.");
    await is("working");
    then("session.redirect", () => { h.end("interrupted", "One"); return { result, after: 200 }; });
    await p.send(text);
    await until(() => failed.length && (text === "To two" || news().at(-1) === "user (phone): To three"), text);
  }
  assert.equal(failed.length, 1);
  h.end("complete", "One, two, three");
  await is("idle");

  // The model isn't there. What Hermes keeps of that turn doesn't say so, but Hermes does.
  told();
  h.deaf = false;
  h.submit("Count down.");
  await is("working");
  await p.send("From five");
  await until(() => news().at(-1) === "user (phone): From five", "it to be read");
  h.end("error", "");
  await is("idle");
  assert.deepEqual([told(), news().slice(-4)], ["working (failed) idle", ["user: Count down.", "user (phone): From five", "note: Your request was not processed. Send it again if you still want me to carry it out.", "turn: over"]]);
});

test("each turn ends once, also a short one after one that was stopped, and one without an answer from the model", async () => {
  const { h, p, s, told, is } = await shared();
  h.submit("Count to fifty.");
  await is("working");
  h.says("One, ", "two");
  h.end("interrupted", "One, two");
  h.submit("Short?");
  h.end("complete", "Short.");
  await until(() => p.records("turn").length === 2, "both ends");
  await is("idle");
  assert.deepEqual(lines(p), ["user: Count to fifty.", "assistant: One, two", "turn: interrupted", "user: Short?", "assistant: Short.", "turn: over"]);
  assert.match(told(), /^working (idle working )?\(done\) idle$/);
  // One ends while this looks at the whole conversation, and the one before was stopped.
  h.submit("Count on.");
  h.end("interrupted", "Three");
  h.submit("Once more.");
  await until(() => lines(p).at(-1) === "user: Once more.", "the next one");
  h.refuse = (method) => { if (method === "session.resume") { h.refuse = () => null; h.end("complete", "Four"); } return null; };
  s.again();
  await is("idle");
  assert.deepEqual(lines(p).splice(6), ["user: Count on.", "assistant: Three", "turn: interrupted", "user: Once more.", "assistant: Four", "turn: over"]);
  told();

  h.submit("Go on.");
  for (const cycle of [1, 2, 3]) h.emit("status.update", { kind: "lifecycle", text: `⏳ Provider temporarily unavailable — retrying automatically in 18s (cycle ${cycle}/5); press Esc to stop` });
  await is("working");
  h.end("error", "custom returned a server error on all 1 attempts — the provider is failing.\n\nProvider said: HTTP 500: The model is not available\n\nYour request was not processed.");
  await is("idle");
  assert.equal(told(), "working (failed) idle");
  assert.deepEqual(lines(p).slice(12), ["user: Go on.", "note: Hermes gets no answer from the model, and is trying again.", "note: Hermes stopped: HTTP 500: The model is not available", "turn: over"]);

  // What was running when somebody typed /slash-rc still is, also if that is only a subagent.
  const joins = async () => {
    const s = new Session(new Gateway(h.home), h.sid), { working, conversation } = s.handlers;
    await s.start();
    s.finish();
    return [working(), line(conversation().at(-1))];
  };
  h.submit("Something long.");
  assert.deepEqual(await joins(), [true, "user: Something long."]);
  h.helper("Look into it");
  h.end("complete", "Somebody is on it.");
  assert.deepEqual(await joins(), [true, "turn: over, its subagents go on"]);
});

test("questions, and what only the computer can answer", async () => {
  const { h, s, p, card, closed, told, is } = await shared(), size = { question: "Which size?", choices: ["S (Recommended)", "M"] }, more = { question: "Which toppings?", choices: ["Olives", "Capers"], multi_select: true };
  s.others(1);
  s.patience = 90;
  h.submit("Pizza, please.");
  const key = h.call("clarify", { questions: [size, more] });
  h.question(size, more);
  const two = await card();
  assert.deepEqual(two.input.questions.map((q) => [q.question, q.options.map((o) => o.label), q.multiSelect, q.other]), [["Which size?", ["S (Recommended)", "M"], false, true], ["Which toppings?", ["Olives", "Capers"], true, true]]);
  assert.ok(Math.abs(two.expires - Date.now() - 91e3) < 5e3, "and how long Hermes waits");
  await p.answer(two, { choices: [{ picked: [1] }, { picked: [0], other: "Figs" }] });
  assert.equal(await closed(two), "answered");
  assert.deepEqual(h.asked(/clarify/).map(([, { question_id, answer }]) => [question_id, answer]), [["q0", "M"], ["q1", '["Olives","Figs"]']]);
  h.done(key, JSON.stringify({ responses: [], outcome: "submitted" }));
  // Also from the terminal, which closes one as if it was answered when somebody presses Esc, or when its own time is over.
  const after = (a) => p.view.recs.get(a.id).after, choices = [{ other: "Ada" }], ask = () => h.call("clarify", { questions: [size] });
  const ends = [["resolved", "submitted", "answered-computer"], ["resolved", "timed_out", "timeout"], ["resolved", "cancelled", "computer"], ["timeout", "timed_out", "timeout", 90], ["interrupted", "cancelled", "stopped"]];
  for (const [reason, outcome, how, waited] of ends) {
    const of = ask(), id = h.question(size), a = await card();
    h.close(id, reason);
    h.done(of, ANSWERS(outcome, [size.question, size.choices, outcome === "submitted" ? "M" : null]));
    assert.deepEqual([await closed(a), after(a)], [how, waited], reason);
  }
  assert.deepEqual(p.records("tool").slice(-2).map((r) => [r.out, r.decided, r.outcome]), [["Which size? (no answer in time)", { how: "timeout" }, undefined], ["Which size? (no answer)", { how: "stopped" }, undefined]]);
  // As it asks clients that don't know its forms. Those hear that it is closed, and not why.
  const old = h.single("For whom?"), a = await card();
  await p.answer(a, { choices });
  assert.equal(await closed(a), "answered");
  assert.deepEqual(h.asked(/respond/).at(-1)[1], { session_id: h.sid, execution_generation: h.generation, prompt_id: old, answer: "Ada" });
  // How long Hermes has waited is only said if it waited until the end.
  for (const [outcome, how, waited, left = 90] of [["submitted", "answered-computer"], ["timed_out", "timeout", 90, 0.5], ["timed_out", "timeout"]]) {
    const of = ask(), id = h.single("For whom?", { deadline_at: Date.now() / 1000 + left }), b = await card();
    h.closed(id);
    h.done(of, ANSWERS(outcome, ["For whom?", null, null]));
    assert.deepEqual([await closed(b), after(b)], [how, waited]);
  }
  // The phone's answer is on its way when that happens. Then it doesn't count, whatever Hermes calls that.
  for (const [reason, outcome, how, waited] of [...ends, [null, "timed_out", "timeout"]]) {
    const of = ask(), id = reason ? h.question(size) : h.single("For whom?"), b = await card();
    h.refuse = (method) => {
      if (!/^clarify/.test(method)) return;
      if (reason) h.close(id, reason); else h.closed(id);
      h.done(of, ANSWERS(outcome, [size.question, size.choices, null]));
    };
    await p.answer(b, { choices });
    assert.deepEqual([await closed(b), after(b)], [how, waited], `too late: ${reason}`);
  }
  h.refuse = () => {};

  // Things for windows, or of another session, which it leaves to Hermes' other clients without a word. And a password: a phone hears of
  // that, but the command has been allowed by then. Not even an interrupt keeps Hermes from starting it, so there is nothing to refuse.
  h.tell({ id: "srq-b", method: "window.read", params: { session_id: h.sid } });
  h.tell({ id: "srq-c", method: "clarify", params: { session_id: "local-other", questions: [size] } });
  h.tell({ id: "srq-d", method: "sudo", params: { session_id: "local-other" } });
  told();
  const secret = (id, method) => { h.forms.set(id, { method, params: { session_id: h.sid, command: "sudo ls" } }); h.tell({ id, method, params: { session_id: h.sid, command: "sudo ls" } }); };
  for (const [reason, how] of [["resolved", "computer"], ["timeout", "timeout"], ["interrupted", "stopped"]]) {
    secret(`srq-${how}`, "sudo");
    const b = await card();
    assert.deepEqual([b.ask, b.tool, b.unshown, b.input, b.notes], ["question", "sudo", true, null, ["It needs a password."]]);
    h.close(`srq-${how}`, reason);
    assert.equal(await closed(b), how);
  }
  assert.deepEqual([h.declined, told()], [["srq-b", "srq-c", "srq-d", "srq-computer", "srq-timeout", "srq-stopped"], "(question) waiting working (question) waiting working (question) waiting working"], "each is news");
  secret("srq-z", "vault.code");
  const code = await card();
  h.log = [];
  h.emit("session.replay_gap"); // the same one is still open then
  await until(() => h.log.some(([method]) => method === "subagent.list"), "it to look again");
  await sleep(100);
  assert.deepEqual(p.asks().map((a) => a.id), [code.id]);
  h.log = [];
  await assert.rejects(p.answer(code, { decision: "deny" }), /can't be denied/);
  assert.deepEqual(h.asked(), []);
  await p.post("interrupt");
  assert.deepEqual([await closed(code), h.asked().map(([method]) => method)], ["stopped", ["session.interrupt"]]);
  await is("idle");
  assert.deepEqual([p.asks(), p.records("note")], [[], []]);

  // In a turn that a phone began, the ordinary terminal shows none of it. Whoever goes to the computer would look for it in vain.
  await p.send("Install the linter.");
  await is("working");
  secret("srq-far", "sudo");
  const nowhere = /^This turn began away from the computer, so Hermes' ordinary terminal doesn't show this\. hermes --tui does\.$/, far = await card();
  assert.deepEqual([far.notes[0], far.notes.length], ["It needs a password.", 2]);
  assert.match(far.notes[1], nowhere);
  h.close("srq-far", "resolved");
  await closed(far);
  h.ask('write_file {"content": "x… (900 chars)', { rule_key: "write", kind: "rule" });
  const blind = await card();
  assert.deepEqual([blind.ask, blind.unshown, blind.notes.length], ["permission", true, 1]);
  assert.match(blind.notes[0], nowhere);
});

test("what changes besides: another title, less of the conversation, and none at all", async () => {
  const { h, s, p, sid } = await shared(ROWS.slice(0, 4));
  h.emit("session.updated", { operation: "rename", title: "The build folder" });
  await until(() => p.sessions.get(sid).title === "The build folder", "the title");
  const before = lines(p);
  h.submit("Count to fifty.");
  h.end("interrupted", "One, two");
  await until(() => lines(p).at(-1) === "turn: interrupted", "a turn that somebody stops");
  h.messages.splice(4);
  h.emit("session.updated", { operation: "rewind" }); // /undo
  await until(() => p.records("user").length === 1, "it to be taken back");
  assert.deepEqual(lines(p), before);
  h.emit("status.update", { kind: "compacted", text: "" });
  await until(() => p.records("note").length, "the note");
  h.messages.splice(0, 4, ...ROWS.slice(43));
  h.emit("session.replay_gap");
  await until(() => p.records("user")[0]?.text === "What is left?", "the rest");
  assert.deepEqual(lines(p), ["user: What is left?", "assistant: Nothing.", "turn: over", "note: Hermes summarized the earlier conversation to make room."], "that was said once, where it happened");
  // What happens while it loads isn't lost, and what is in there already isn't said again. Nor is what happens in another session.
  h.refuse = (method) => {
    if (method === "session.resume") { h.submit("Meanwhile."); h.end("complete", "Yes?"); }
    if (method === "subagent.list") { h.emit("message.interim", { text: "Not here", turn_id: "t", segment: 0 }, "local-other"); h.submit("And this."); }
  };
  h.emit("session.replay_gap");
  await until(() => p.records("user").length === 3, "both");
  h.refuse = () => null;
  assert.deepEqual(lines(p).slice(-5), ["note: Hermes summarized the earlier conversation to make room.", "user: Meanwhile.", "assistant: Yes?", "turn: over", "user: And this."]);
  h.emit("session.updated", { operation: "delete" });
  await until(() => s.done && !p.sessions.has(sid), "the end");
});

test("the daemon restarts: everything is there again, and nothing is said twice", async () => {
  const { h, p, is } = await shared(ROWS.slice(0, 4));
  await p.send("Remove the build folder.");
  await until(() => p.records("user").length === 2, "the message");
  const id = h.ask("rm -rf build", { call: h.call("terminal", { command: "rm -rf build" }) });
  await until(() => p.asks().length, "the prompt");
  const { epoch } = p.view, before = lines(p);
  await d.kill();
  assert.ok(h.prompts.has(id), "at the computer it stays as it was");
  await d.up();
  await until(() => p.view.epoch !== epoch && p.asks().length, "the session to be back", 15e3);
  assert.deepEqual([lines(p), h.asked().map(([method]) => method)], [before, ["prompt.submit"]]);
  await is("waiting");
  await p.answer(p.asks()[0], { decision: "allow" });
  await until(() => h.ran.length, "the answer");
});

// ---- the command

const env = () => ({ PATH: process.env.PATH, HOME: dir, LANG: "en_US.UTF-8", SLASH_RC_HOME: d.dir });
const gone = (pid) => { try { process.kill(pid, 0); return false; } catch { return true; } };

// What the plugin starts when somebody types the command. Here this test is the gateway that it runs in. `sent`, `clients`: what the plugin
// saw when the command came.
function type(h, text, { version = PLUGIN, platform = "local", patience = 90, sent = true, clients = [...(h.others || [])].map((c) => c.remotePort), more = {} } = {}) {
  const c = spawn(process.execPath, [BIN, "adapter", "hermes"], { stdio: ["pipe", "pipe", "inherit"], env: { ...env(), ...more } });
  pids.add(c.pid);
  const tell = (what) => c.stdin.write(`${JSON.stringify(what)}\n`), said = new Promise((resolve) => { readline.createInterface({ input: c.stdout }).once("line", (l) => resolve(JSON.parse(l))); });
  tell({ version, pid: process.pid, clients, sent, text, sid: h.sid, home: h.home, platform, patience });
  return { pid: c.pid, tell, hangUp: () => c.stdin.end(), says: async () => { const { say, stays } = await said; return [say, stays]; } };
}

// A program that is connected to Hermes. A person's own is started by a shell that leaves at once, so that this test isn't above it. `args`:
// another program, which takes the port at its end. `via`: one that starts it.
async function terminal(h, { name = "node", own = true, more = {}, args, via = [] } = {}) {
  const bin = path.join(dir, "bin"), file = path.join(bin, name), before = new Set(h.others);
  fs.mkdirSync(bin, { recursive: true });
  if (!fs.existsSync(file)) fs.symlinkSync(process.execPath, file);
  const all = [...via, ...(args || [file, "-e", 'require("net").connect(Number(process.argv[1]), "127.0.0.1").on("close", () => process.exit()); setTimeout(() => {}, 60e3)']), String(h.port)], o = { stdio: "ignore", env: { ...env(), ...more } };
  if (own) spawnSync("/bin/sh", ["-c", '"$@" >/dev/null 2>&1 &', "sh", ...all], o); else spawn(all[0], all.slice(1), o);
  const socket = await until(() => [...h.others].find((c) => !before.has(c)), "it to connect"), port = socket.remotePort;
  return { port, close: async () => { socket.destroy(); await until(() => !h.others.has(socket), "it to be gone"); } }; // it ends with that
}

test("who may share a session: a person, and nobody for the model", async () => {
  // How it is done on Linux, where files say what commands say on a Mac.
  const proc = path.join(dir, "proc"), tcp = (from, to, state, inode) => `   0: 0100007F:${from.toString(16)} 0100007F:${to.toString(16)} ${state} 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1 0000000000000000 20 4 30 10 -1`;
  fs.mkdirSync(path.join(proc, "net"), { recursive: true });
  fs.writeFileSync(path.join(proc, "net", "tcp"), ["  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode", tcp(4711, 0, "0A", 1), tcp(4711, 5001, "01", 2), tcp(5001, 4711, "01", 3), tcp(4711, 5002, "06", 4)].join("\n"));
  const lives = (pid, above, name, inodes, args, vars) => {
    fs.mkdirSync(path.join(proc, String(pid), "fd"), { recursive: true });
    fs.writeFileSync(path.join(proc, String(pid), "stat"), `${pid} (${name}) S ${above} ${pid} 0 0 -1`);
    fs.writeFileSync(path.join(proc, String(pid), "cmdline"), args.map((a) => `${a}\0`).join(""));
    fs.writeFileSync(path.join(proc, String(pid), "environ"), vars.map((a) => `${a}\0`).join(""));
    inodes.forEach((x, i) => fs.symlinkSync(`socket:[${x}]`, path.join(proc, String(pid), "fd", String(i + 3))));
  };
  lives(50, 1, "python3) S (x", [1, 2], ["python3", "-m", "gateway"], []);
  lives(60, 40, "hermes", [3], ["python3.14", "/home/ada/.local/bin/hermes"], ["HOME=/home/ada", "AI_AGENT=hermes-agent"]);
  lives(61, 50, "env", [], ["node", "client.js"], []);
  const files = linux(proc);
  assert.deepEqual([await files.connections(), await files.programs()], [[[4711, 0, 50], [4711, 5001, 50], [5001, 4711, 60]], [[50, 1, "python3) S (x"], [60, 40, "hermes"], [61, 50, "env"]]]);
  assert.deepEqual(await files.started(60), ["python3.14 /home/ada/.local/bin/hermes", "HOME=/home/ada AI_AGENT=hermes-agent"]);
  assert.deepEqual([await files.started(61), await files.started(62)], [["node client.js", ""], ["", ""]], "nothing in it, or nobody there");

  // Who is connected, and how they were started: 50 is the gateway, and this program is one more client. The client 60 has the port 5060.
  const me = process.pid, ends = (from, to, pid, other) => [[from, to, pid], [to, from, other]];
  const check = (clients, { sockets = [], above = {}, started = {}, ports = [], listener = 50, ...computer } = {}) => onlyPeople({ port: 4711, pid: 50 }, [...clients.map((pid) => 5000 + pid), ...ports], [70], {
    connections: async () => [[4711, 0, listener], ...ends(5000, 4711, me, 50), ...clients.flatMap((pid) => ends(5000 + pid, 4711, pid, 50)), ...sockets],
    programs: async () => Object.entries({ [me]: 50, 50: 1, 60: 40, 40: 1, 61: 1, 70: 50, ...above }).map(([pid, up]) => [Number(pid), up, `tool-${pid}`]),
    started: async (pid) => [`python3.14 ${pid}`, started[pid] ?? "HOME=/home/ada AI_AGENT=hermes-agent HERMES_AGENT=true"], ...computer,
  });
  assert.deepEqual(await check([60, 70]), ["python3.14 60"], "its own terminals, and what slash-rc has there for another session");
  const no = /^Error: Only a person can share a session, and a program that an AI tool started is connected to Hermes right now: tool-61 \(process 61\)\. Type it again when that has ended\.$/;
  await assert.rejects(check([60, 61], { above: { 61: 62, 62: 50 } }), no, "below the gateway, as everything that the model runs");
  for (const mark of ["HERMES_TURN_LINEAGE=1", "HERMES_DELEGATED_CHILD_CONTEXT=x", "HERMES_KANBAN_TASK=7", "CLAUDECODE=1"]) await assert.rejects(check([61], { started: { 61: `HOME=/home/ada ${mark}` } }), no, mark);

  // What can't be seen isn't a person's.
  const unseen = (who) => new RegExp(`^Error: slash-rc can't see who started ${who}, which is connected to Hermes, so it can't tell whether a person typed this\\. Type it again when that has ended\\.$`);
  await assert.rejects(check([60, 61], { started: { 61: "" } }), unseen("tool-61 \\(process 61\\)"), "what started it");
  await assert.rejects(check([61], { started: { 61: "" }, programs: async () => [[me, 50, "node"], [61, 1, `\u001b[2Jé${"x".repeat(80)}`]] }), unseen("\\?\\[2J\\?x{55} \\(process 61\\)"), "and a name is only a name");
  await assert.rejects(check([61], { programs: async () => [[me, 50, "node"]] }), unseen("a program \\(process 61\\)"), "what is above it");
  await assert.rejects(check([60], { ports: [5061] }), /^Error: A program hung up on Hermes when this was typed, and slash-rc can't see any more which one, so it can't tell whether a person typed this\. Type it again\.$/);
  await assert.rejects(check([60], { ports: [5061], sockets: [[4711, 5061, 50]] }), /^Error: Somebody is connected to Hermes whom slash-rc can't see, from another computer for example, so .+ Type it again when that has ended\.$/);
  const blind = /^Error: slash-rc can't see who is connected to Hermes, so it can't tell whether a person typed this\. With plugins\.isolation: host in Hermes' settings, that is always so\.$/;
  for (const [none, how] of [[[]], [[60], { connections: async () => [] }], [[60], { programs: async () => [] }], [[60], { connections: async () => [...ends(5000, 4711, me, 50), ...ends(5060, 4711, 60, 50)] }]]) await assert.rejects(check(none, how), blind);
  // With webapp.isolate_listener, a child of the gateway waits at its port.
  assert.deepEqual(await check([60], { listener: 51, above: { 51: 50 } }), ["python3.14 60"]);
  await assert.rejects(check([60], { listener: 51, above: { 51: 1 } }), blind, "that is somebody else");

  // Another one with the gateway's number isn't the gateway: a program can wait at the same port of another address.
  await assert.rejects(check([61], { sockets: [[4711, 0, 61]], above: { 61: 50 } }), no);
  // `hermes serve` passes on what others send, so it counts, and whoever is behind it.
  const relay = (pid, other) => [[8080, 0, 60], ...ends(5900, 8080, pid, 60).slice(other ? 1 : 0)];
  assert.deepEqual(await check([60], { sockets: relay(63), above: { 63: 1 } }), ["python3.14 60", "python3.14 63"]);
  await assert.rejects(check([60], { sockets: relay(61), above: { 61: 50 } }), no);
  await assert.rejects(check([60], { sockets: relay(61, "elsewhere") }), /^Error: Somebody is connected to Hermes whom slash-rc can't see/);
});

const PYTHON = ["python3", "python"].find((name) => spawnSync(name, ["-c", ""]).status === 0);

test("the plugin notes who is connected before it starts anything, whether one of them sent the command, and who has the session open", { skip: PYTHON ? false : "needs Python" }, () => {
  // As installed: a link into slash-rc's own folder, and the command in there. That one keeps what it is told, and has an answer.
  const own = path.join(dir, "installed"), state = path.join(own, "state"), file = path.join(own, "__init__.py");
  fs.mkdirSync(state, { recursive: true });
  fs.symlinkSync(ROOT, path.join(state, "current"));
  fs.symlinkSync(path.join(state, "current", "adapters", "hermes", "plugin", "__init__.py"), file);
  const knows = path.join(own, "knows"), from = "8.8.8.8 50000 192.168.1.20 22";
  fs.writeFileSync(path.join(state, "slash-rc"), `#!/bin/sh\nread -r line; printf '%s\\n' "$line" >'${path.join(own, "handed")}'\nprintf '%s|' "$CODESPACES" "$SSH_CONNECTION" "$EXAMPLE_API_KEY" >'${knows}'\necho '{"say": "Done.", "stays": false}'\n`, { mode: 0o755 });
  const { pid, stdout, stderr, status } = spawnSync(PYTHON, ["-B", path.join(ROOT, "test", "support", "hermes", "plugin.py"), file], { encoding: "utf8", env: { ...process.env, CODESPACES: "true", SSH_CONNECTION: from, EXAMPLE_API_KEY: "none of its business" } });
  assert.equal(status, 0, stderr);
  assert.equal(fs.readFileSync(knows, "utf8"), `true|${from}||`, "where the session is, and no keys");
  const about = { version: PLUGIN, pid, text: "pair", sid: "local-1", home: "/home/ada/.hermes", platform: "local", patience: null };
  const all = stdout.trim().split("\n").map(JSON.parse);
  assert.deepEqual(all.splice(-4), [{ version: PLUGIN, heard: [] }, [2, 2, null, null], { cwd: "/work/atlas", home: "/home/ada/.hermes/home" }, { cwd: null, home: null }]);
  assert.deepEqual(all.map(([said, handed]) => [said, { ...handed, clients: handed.clients.sort() }]), [
    { clients: [5001, 5002], sent: true }, // from Hermes' own list
    { clients: [5001], sent: false },
    { clients: [5003], sent: null }, // from the gateway's own sockets
    { clients: [], sent: null },
  ].map((seen) => ["Done.", { ...about, ...seen }]));
});

// Somebody has a session open in Hermes' terminal, or in what `who` says, and types that. Whether it is shared then, and what it said.
async function typing(text, { who, first = () => {}, ...o } = {}) {
  const { h } = await hermes(), own = await terminal(h, who), more = await first(h, own), typed = type(h, text, { ...o, ...more });
  const [say, stays] = await typed.says(), on = (await d.call("GET", "/local/status")).sessions.some((x) => x.sid === h.sid);
  assert.equal(stays, on);
  if (on) await type(h, "off").says();
  await own.close();
  return on ? "shared" : say;
}

const ONLY = "Only a person can share a session", TERMINAL = `${ONLY}: open it in Hermes' terminal, and type /slash-rc there.`;
const STARTED = new RegExp(`^${ONLY}, and a program that an AI tool started is connected to Hermes right now: \\S+ \\(process \\d+\\)\\. Type it again when that has ended\\.$`);

test("typed by somebody who isn't at Hermes' terminal, it says why not", async () => {
  assert.deepEqual(await Promise.all([
    typing("", { more: { HERMES_TURN_LINEAGE: "1" } }), typing("confirm 123456", { more: { CLAUDECODE: "1" } }), // in a shell that Hermes' model has, or another tool's
    typing("", { platform: "telegram" }), typing("", { sent: false }), typing(""),
  ]), [`${ONLY}: type /slash-rc in Hermes.`, `${ONLY}: type /slash-rc in Hermes.`, "Type /slash-rc at the computer that Hermes runs on, in Hermes' own terminal. It shares the session that is open there.", TERMINAL, "shared"]);

  // The gateway has loaded the plugin before slash-rc was updated.
  const [here, there, off] = await Promise.all([["", { first: async (h) => h.down() }], ["slack"], ["off"]].map(([text, more]) => typing(text, { version: null, ...more })));
  for (const say of [here, there]) assert.match(say, /^slash-rc was updated, but Hermes still has the part of it from before\.\nType this in another window, and then \/slash-rc here again: \S*slash-rc install hermes$/);
  assert.equal(off, "Remote control is off for this session.");

  // Somebody else is connected who isn't a person, or who can't be seen.
  const nobody = { via: ["/usr/bin/env", "-i"] }, gone = async (h) => { const other = await terminal(h); await other.close(); return { clients: [...h.others, { remotePort: other.port }].map((c) => c.remotePort) }; };
  const [below, marked, hidden, left] = await Promise.all([typing("", { who: { own: false } }), typing("", { who: { more: { HERMES_TURN_LINEAGE: "1" } } }), typing("", { who: nobody }), typing("", { first: gone })]);
  assert.match(below, STARTED);
  assert.match(marked, STARTED);
  assert.match(hidden, /^slash-rc can't see who started \S+ \(process \d+\), which is connected to Hermes, so it can't tell whether a person typed this\. Type it again when that has ended\.$/);
  assert.match(left, /^A program hung up on Hermes when this was typed, and slash-rc can't see any more which one, so it can't tell whether a person typed this\. Type it again\.$/);
  // macOS says of no program of its own what it was started with. Where it does, that one counts like any other.
  if (process.platform === "darwin") {
    const perl = (more) => typing("", { who: { more, args: ["/usr/bin/perl", "-MIO::Socket::INET", "-e", 'my $s = IO::Socket::INET->new("127.0.0.1:$ARGV[0]"); <$s>'] } });
    if (await hidesItsOwn()) assert.match(await perl(), /^slash-rc can't see who started perl\S* \(process \d+\), which is connected to Hermes/);
    else assert.deepEqual([await perl(), STARTED.test(await perl({ HERMES_TURN_LINEAGE: "1" }))], ["shared", true]);
  }

  // Hermes is at a message with a command in it, whatever that is called. A path is none.
  const at = (text) => ({ sent: null, first: (h) => void h.submit(text) }), message = `${ONLY}. Hermes is at a message with a command in it right now, so this may have come from there. Type /slash-rc in Hermes' terminal when that is done.`;
  assert.deepEqual(await Promise.all(["/slash_rc", "/Slash-RC pair", "@file:notes.txt\n /phone", "/work/atlas/a.py has a bug"].map((text) => typing("", at(text)))), [message, message, message, "shared"]);
  // A loop can have a command in it, too, and a person's own terminal enters that.
  const every = (prompt, ago) => ({ first: (h) => { h.loop = { prompt, last_fired_at: Date.now() / 1000 - ago }; } }), loop = `${ONLY}. A /loop entered a command here just now, so this may have come from there. Type /slash-rc again in a moment, or after /loop stop.`;
  assert.deepEqual(await Promise.all([every("/slash_rc", 0), every("/phone", 5), every("/recap", 60), every("Look at the log", 0)].map((o) => typing("", o))), [loop, loop, "shared", "shared"]);
});

test("only turning it off, and asking about it, is for everybody", async () => {
  const model = { who: { own: false } }, message = { sent: false };
  for (const text of ["pair off", "pair status", "on off", "confirm off", `cloud${" ".repeat(200)}off`]) {
    const [connected, asMessage] = await Promise.all([typing(text, model), typing(text, message)]);
    assert.match(connected, STARTED, text);
    assert.equal(asMessage, TERMINAL, text);
  }
  const off = "Remote control is off for this session.", status = /^Remote control is off for this session/;
  for (const how of [model, message]) {
    const said = await Promise.all(["off", " STOP ", "cloud off", "slack status", "status"].map((text) => typing(text, how)));
    assert.deepEqual(said.slice(0, 3), [off, off, off]);
    for (const text of said.slice(3)) assert.match(text, status);
  }

  // Without a gateway to follow it at, nothing can be shared, also not into a chat. Turning it off, or asking, needs none.
  const nowhere = { sid: "local-nowhere", home: path.join(dir, "nowhere") }, at = async (text) => (await type(nowhere, text).says())[0];
  const [lan, slack, ended, asked] = await Promise.all(["", "slack", "off", "status"].map(at));
  assert.deepEqual([lan, slack, ended], ["Hermes' gateway isn't running, and slash-rc can only follow a session there.", lan, off]);
  assert.match(asked, status);
});

// These have to wait for seconds, so they do it together.
test("waiting", { concurrency: true }, (t) => Promise.all([
  t.test("a message gets in once, whatever happens to the answer", async () => {
    const { h, p, sid } = await shared(ROWS.slice(0, 4));
    let lost = 0;
    h.refuse = (method) => (method === "prompt.submit" && !lost++ ? "lost" : null);
    await p.send("Also the linter", { id: "abcdefgh00000001" });
    await until(() => h.asked(/submit/).length === 2 && !p.records("msg").length, "the second try", 8000);
    const [first, second] = h.asked(/submit/).map(([, params]) => params);
    assert.deepEqual(first, second);
    assert.deepEqual([first.submission_id, first.text, h.messages.filter((m) => m.content === "Also the linter").length], ["slash-rc-abcdefgh00000001", "Also the linter", 1]);
    assert.deepEqual([p.records("user").map((r) => r.via), p.sessions.get(sid).online], [["terminal", "phone"], true]);
  }),

  t.test("a message for a turn that can't be told anything yet, or not any more: it gets in once, or nobody knows", async () => {
    const { h, p, is } = await shared(), tries = () => h.asked(/submit|redirect|steer/).map(([method]) => method.split(".")[1]).join(" "), shows = (line) => until(() => lines(p).at(-1) === line, line);
    const no = (reason) => Object.assign(new Error("No."), { code: 4001, reason }), rejected = (more) => ({ result: { status: "rejected", ...more } });
    for (const [i, [answers, went]] of [
      [[no("execution_not_ready"), rejected({ delivered: false })], "redirect redirect redirect"], // it has only just begun
      [[rejected()], "redirect submit steer_queued"], // it is between two steps, says Hermes
      [[no("unsupported_control")], "redirect submit steer_queued"],
      [[no("stale_generation"), rejected(), no("session_idle")], "redirect redirect submit steer_queued steer_queued"],
    ].entries()) {
      h.submit("Run the tests.");
      await is("working");
      h.log = [];
      h.refuse = (method) => (/redirect|steer/.test(method) ? answers.shift() : null);
      await p.send(`Faster, ${i}`);
      await shows(`user (phone): Faster, ${i}`);
      assert.equal(tries(), went);
      h.end("complete", "Fine.");
      await is("idle");
      assert.deepEqual([lines(p).slice(-4), p.records("msg").length], [["user: Run the tests.", `user (phone): Faster, ${i}`, "assistant: Fine.", "turn: over"], 0]);
    }
    // The second of two doesn't overtake the first. And somebody at the computer can say the same as a phone.
    h.submit("Run the tests.");
    await is("working");
    const once = [no("execution_not_ready")];
    h.refuse = (method) => (/redirect/.test(method) ? once.shift() : null);
    await p.send("First");
    await p.send("Second");
    await shows("user (phone): Second");
    h.redirect("Third");
    await p.send("Third");
    await until(() => lines(p).filter((l) => /Third/.test(l)).length === 2, "both");
    assert.deepEqual(lines(p).slice(-4), ["user (phone): First", "user (phone): Second", "user: Third", "user (phone): Third"]);
    h.end("complete", "Fine.");
    await is("idle");

    // "Stop" is for the voice, where Hermes reads something out.
    h.submit("Read it to me.");
    await is("working");
    h.refuse = (method) => (/redirect/.test(method) ? { result: { voice_stopped: true } } : null);
    h.log = [];
    await p.send("stop");
    await until(() => p.records("msg")[0]?.state === "sent", "it to count");
    h.refuse = () => null;
    h.end("complete", "It says");
    await is("idle");
    assert.equal(tries(), "redirect");

    // Nobody knows: the answer is lost, or Hermes itself says so, with Codex. Then it isn't sent again. If it is in, the phone sees that.
    const unsure = async (text, wrong) => {
      h.submit("Run the tests.");
      await is("working");
      h.log = [];
      h.refuse = (method) => (/redirect/.test(method) ? wrong : null);
      await p.send(text);
      await until(() => tries() === "redirect", "it to be sent");
      h.refuse = () => null;
      await sleep(300);
    }, waits = () => p.records("msg").map((m) => [m.text, m.state]).slice(1);
    await unsure("/only A", "lost");
    await until(() => lines(p).includes("user (phone): /only A"), "it to show", 8000);
    h.end("complete", "Fine.");
    await is("idle");
    assert.deepEqual([tries(), waits()], ["redirect", []]);
    h.api_mode = "codex_app_server";
    h.drop(); // it hears of that when it comes back
    await until(() => h.log.filter(([method]) => method === "session.resume").length > 1, "it to come back", 5000);
    await unsure("Only B", rejected());
    h.end("complete", "Fine.");
    await is("idle");
    assert.deepEqual([tries(), waits()], ["redirect", [["Only B", "handed"]]]);
  }),

  t.test("what a turn left unread, and the terminal isn't there any more to see to it", async () => {
    const { h, p, told, is, state } = await shared(), msg = () => p.records("msg")[0]?.state;
    h.submit("Count to fifty.");
    await is("working");
    h.deaf = true;
    await p.send("To ten");
    await until(() => msg() === "sent", "it to get there");
    h.end("complete", "No reply.");
    await sleep(1500);
    assert.deepEqual([state(), msg()], ["working", "sent"], "it can still come");
    await until(() => msg() === "failed", "the phone to hear that nobody has it", 8000);
    await is("idle");
    assert.equal(told(), "working (done) idle");
  }),

  t.test("what is typed into a running turn shows on the phone before that ends", async () => {
    const { h, p, state } = await shared();
    h.submit("Run the tests.");
    const key = h.call("terminal", { command: "npm test" });
    h.steer(h.submit("Only the fast ones", "sub-typed").admission_id);
    h.done(key, RAN("ok"));
    await until(() => p.records("user").length === 2, "it", 4000);
    assert.deepEqual([state(), lines(p)], ["working", ["user: Run the tests.", "tool: terminal done, ok", "user: Only the fast ones"]]);
    // And one that was typed into a reply, which ends there and goes on after it.
    h.says("Two of ", "them ");
    await until(() => p.records("assistant").length, "the reply");
    h.messages.push({ ...reply_(++h.rows, "Two of them"), finish_reason: undefined }, { role: "user", content: "Which?", row_id: ++h.rows, timestamp: Date.now() / 1000, display_metadata: { submission_id: "sub-into" } });
    h.emit("message.delta", { text: "failed.", turn_id: h.turn, segment: 0, offset: 12 });
    await until(() => p.records("user").length === 3, "that, too", 4000);
    h.emit("message.delta", { text: " It was", turn_id: h.turn, segment: 0, offset: 19 });
    await until(() => lines(p).at(-1) === "assistant: failed. It was", "the rest of it, and nothing twice");
    h.end("complete", "Two of them failed: A and B.");
    await until(() => state() === "idle", "the end");
    assert.deepEqual(lines(p).slice(2), ["user: Only the fast ones", "assistant: Two of them", "user: Which?", "assistant: Two of them failed: A and B.", "turn: over"]);
  }),

  t.test("what the model thinks is put right with what Hermes keeps, if something came twice or not at all", async () => {
    // Some models begin to count their calls again with every reply, so an earlier call can have the same id.
    const { h, p } = await shared([typed(1, "Is there a notes.txt?"), thinking(calls(2, ["call_2", "terminal", { command: "ls" }]), "Earlier."), back(3, "call_2", "terminal", RAN("notes.txt")), reply_(4, "Yes.")]), news = () => lines(p).slice(5);
    const has = (...all) => until(() => all.every((l) => news().includes(l)), all.join(", "), 5000), runs = () => h.done(h.call("terminal", { command: "npm test" }), RAN("ok"));
    const away = async (meanwhile) => { const { length } = h.log; h.drop(); meanwhile(); await until(() => h.log.slice(length).some(([method]) => method === "session.resume"), "it to come back", 5000); await sleep(100); };
    h.submit("Run the tests.");
    h.thinks("Half a ");
    h.tears(); // Hermes asks the model once more, and says nothing of it: at the computer it reads like that, too
    h.thinks("Half a thought.");
    runs();
    h.thinksAtOnce("x".repeat(700)); // of one that doesn't stream, Hermes tells no more than the beginning
    runs();
    for (const text of ["\n", "Half", "Half of what?"]) { h.thinks(text); runs(); } // nothing of these is missing, though one is a part of others
    await has("thought: Half a Half a thought.", `thought: ${"x".repeat(500)}`);
    await has("thought: Half a thought.", `thought: ${"x".repeat(700)}`);
    const ran = "tool: terminal done, ok", all = ["user: Run the tests.", "thought: Half a thought.", ran, `thought: ${"x".repeat(700)}`, ran, ran, "thought: Half", ran, "thought: Half of what?", ran];
    assert.deepEqual(news(), all);
    h.thinks("From the beginning ");
    await away(() => h.thinks("over the middle "));
    h.thinks("to the end.");
    h.says("Fine.");
    await has("thought: to the end.");
    h.end("complete", "Fine.");
    await has("thought: From the beginning over the middle to the end.");
    all.push("thought: From the beginning over the middle to the end.", "assistant: Fine.", "turn: over");
    assert.deepEqual(news(), all);

    // The reply came to its end while nobody heard it.
    h.submit("And now?");
    h.thinks("Half ");
    h.tears();
    h.thinks("Half of it.");
    h.says("Now ");
    await has("thought: Half Half of it.");
    await away(() => h.end("complete", "Now it is."));
    all.push("user: And now?", "thought: Half of it.", "assistant: Now it is.", "turn: over");
    assert.deepEqual(news(), all);

    // The gateway has left something out, and says so: here the end of a reply, and the beginning of the next one.
    h.submit("And then?");
    h.thinks("Nothing.");
    h.says("Let me see.");
    await until(() => news().filter((l) => /^thought/.test(l)).length === 7, "the first thought");
    const { tell } = h;
    h.tell = () => {};
    runs();
    h.thinks("Or ");
    h.tell = tell;
    h.emit("session.replay_gap");
    await sleep(100);
    h.thinks("is there?");
    runs();
    await has("thought: Or is there?");
    h.end("complete", "Nothing.");
    all.push("user: And then?", "thought: Nothing.", "assistant: Let me see.", "tool: terminal done, ok", "thought: Or is there?", "tool: terminal done, ok", "assistant: Nothing.", "turn: over");
    await until(() => p.records("turn").length === 4, "the end");
    assert.deepEqual(news(), all);

    // Whenever something is typed into the turn, all of it is read once more, wherever the next reply is by then.
    const types = async (text, meanwhile = () => {}) => {
      const key = h.call("terminal", { command: "npm test" });
      h.steer(h.submit(text).admission_id);
      h.done(key, RAN("ok"));
      meanwhile();
      await until(() => news().includes(`user: ${text}`), text, 5000);
    }, during = (what, call = "session.resume") => { h.refuse = (method) => { if (method === call) { h.refuse = () => null; what(); } return null; }; };
    h.submit("Once more.");
    h.thinks("Two of them.");
    await types("Only the fast ones", () => { h.thinks("Which are they?"); h.says("These "); });
    assert.ok(news().includes("thought: Which are they?"), "the words that belong to it aren't over yet");
    await types("And the slow ones", () => { h.thinks("And "); during(() => h.thinks("which ")); });
    h.thinks("are those?");
    let key;
    await types("And the others", () => { h.thinks("Half "); h.tears(); h.thinks("Half of them."); during(() => { [key] = h.wants([["terminal", { command: "npm test" }]]); }); });
    h.begin(key);
    await sleep(50);
    h.done(key, RAN("ok"));
    h.end("complete", "Two of them.");
    await until(() => p.records("turn").length === 5, "the end");
    assert.deepEqual(news().slice(all.length), ["user: Once more.", "thought: Two of them.", ran, "user: Only the fast ones", "thought: Which are they?", "assistant: These", ran, "user: And the slow ones",
      "thought: And which are those?", ran, "user: And the others", "thought: Half of them.", ran, "assistant: Two of them.", "turn: over"]);
    // What ends while it looks at what Hermes keeps is right after the next look, and nothing has to happen for that.
    during(() => { h.thinks("Half of "); h.tears(); h.thinks("Half of that."); h.end("complete", "That's it."); }, "session.transcript");
    h.submit("And now?");
    await has("thought: Half of Half of that.");
    await has("thought: Half of that.");
    for (const wrong of ["And are those?", "Half Half of them."]) assert.ok(!JSON.stringify(p.events).includes(wrong), "it is right from the start, though it was read in the middle of that");
    // By the time that answer comes, all of it can have been read once more. The thought has another id since then, and doesn't come twice.
    await until(() => p.records("turn").length === 6, "the end");
    const { length } = h.log;
    h.refuse = (method) => (method === "session.transcript" ? { after: 600 } : null);
    h.submit("And that?");
    h.thinks("Half of ");
    h.tears();
    h.thinks("Half of it all.");
    runs();
    await until(() => h.log.slice(length).some(([method]) => method === "session.transcript"), "the look", 5000);
    h.emit("session.replay_gap");
    await has("thought: Half of it all.");
    await sleep(900);
    h.refuse = () => null;
    assert.deepEqual(news().slice(-3), ["user: And that?", "thought: Half of it all.", ran]);
  }),

  t.test("what Hermes doesn't show at the computer of what the model thinks, a phone doesn't get either", async () => {
    const { h, p } = await shared([typed(1, "Is there a notes.txt?"), thinking(reply_(2, "Yes."), "Before.")], { reasoning: false }), news = () => lines(p).slice(3);
    // It counts from the next reply on.
    const asks = async (text, thinks) => { h.submit(text); h.replies(); await sleep(50); thinks(); h.end("complete", "Fine."); await until(() => news().includes(`user: ${text}`) && news().at(-1) === "turn: over", "the end"); };
    assert.deepEqual(lines(p), ["user: Is there a notes.txt?", "assistant: Yes.", "turn: over"]);
    await asks("One", () => h.thinks("Nobody sees this.")); // /reasoning hide
    Object.assign(h, { reasoning: true, sections: { thinking: "hidden" } }); // /verbose details thinking hidden. Then clients hear it all the same
    await asks("Two", () => h.thinks("Nor this."));
    h.sections = { thinking: "collapsed" };
    await asks("Three", () => h.thinks("But this."));
    await asks("Four", () => { h.thinks("Up to "); h.reasoning = false; h.thinks("here."); });
    const all = ["user: One", "assistant: Fine.", "turn: over", "user: Two", "assistant: Fine.", "turn: over", "user: Three", "thought: But this.", "assistant: Fine.", "turn: over", "user: Four", "thought: Up to", "assistant: Fine.", "turn: over"];
    await sleep(2000);
    assert.deepEqual(news(), all, "nor does it find the rest in what Hermes keeps");
    h.emit("session.replay_gap");
    await asks("Five", () => h.thinks("Nobody sees this either."));
    assert.deepEqual(news().filter((l) => /^thought/.test(l) && l !== "thought: Up to"), ["thought: But this."], "what was there stays");
  }),

  t.test("Hermes' gateway restarts: what happened meanwhile is seen, also that the session is gone", async () => {
    const { h, s, p, sid, state, closed } = await shared();
    h.submit("Remove the build folder.");
    h.ask("rm -rf build", { call: h.call("terminal", { command: "rm -rf build" }) });
    const ask = await until(() => p.asks()[0], "the prompt");
    await h.down();
    Object.assign(h, { running: false, pending: [], messages: ROWS.slice(4, 8), prompts: new Map(), calls: new Map(), heard: [] });
    await h.up(); // somewhere else
    assert.equal(await closed(ask), "computer");
    await until(() => state() === "idle" && p.records("assistant").length, "it to be back");
    assert.deepEqual(lines(p).at(-2), "assistant: I may not remove it.");
    // Somebody stops a turn, and then the connection is lost. What came after that wasn't stopped.
    h.submit("Count to fifty.");
    h.end("interrupted", "One, two");
    await until(() => lines(p).at(-1) === "turn: interrupted", "the end of it");
    await h.down();
    h.messages.push(typed(101, "Is it gone?"), reply_(102, "It is."));
    await h.up();
    await until(() => lines(p).at(-2) === "assistant: It is.", "it to be back again", 8000);
    assert.equal(lines(p).at(-1), "turn: over");
    // It crashed in the middle of a turn, and waits for somebody to say what is to become of that.
    await h.down();
    h.pending = [{ admission_id: "m9", input_id: "sub-9", text: "Go on.", status: "unknown" }];
    h.held = true;
    await h.up();
    await until(() => p.records("note").some((r) => /doesn't know how that ended/.test(r.text)), "the note", 8000);
    assert.equal(state(), "idle");
    await p.send("Anybody there?"); // Hermes keeps it for later, so nothing works on it
    await until(() => h.pending.length === 2, "it to wait there");
    await sleep(200);
    assert.equal(state(), "idle");
    await h.down();
    h.sid = "local-another";
    await h.up();
    await until(() => s.done && !p.sessions.has(sid), "the end", 8000);
  }),

  t.test("Hermes has another version of the plugin than before, or none: what is shared ends, and says why", async () => {
    const again = async ({ h }) => { await h.down(); await h.up(); }, asks = async ({ h }) => { h.submit("Tidy up."); h.ask("rm -rf build", { call: h.call("terminal", { command: "rm -rf build" }) }); }, minute = async ({ s }) => s.quiet();
    await Promise.all([again, asks, minute].flatMap((then) => [[PLUGIN + 1, then], [null, then]]).map(async ([plugin, then]) => {
      const one = await shared(), { h, s, p, sid } = one;
      h.plugin = plugin;
      await then(one);
      await until(() => s.done && !p.sessions.has(sid), "the end", 8000);
      assert.equal(p.events.find(({ e, d: about }) => e === "gone" && about.sid === sid).d.why, plugin ? "slash-rc was updated in Hermes" : "slash-rc was turned off in Hermes");
      assert.deepEqual(p.asks(), []);
    }));
    // It is only loaded again: off, and a second later on.
    const one = await shared(), { h, s, p, card } = one;
    h.plugin = null;
    await asks(one);
    await sleep(1000);
    assert.deepEqual([s.done, p.asks()], [false, []]);
    h.plugin = PLUGIN;
    assert.equal((await card()).input.command, "rm -rf build");
  }),

  t.test("the connection is lost, but the gateway isn't: what was answered meanwhile, and an answer that didn't get there", async () => {
    const { h, p, card, closed, state } = await shared();
    h.submit("Tidy up.");
    const asks = (command) => h.ask(command, { call: h.call("terminal", { command }) }), one = asks("rm -rf one"), there = await card();
    h.drop();
    h.settle(one, "once");
    assert.equal(await closed(there), "allowed-computer");
    const two = asks("rm -rf two"), lost = await card();
    h.refuse = (method) => { if (method !== "approval.respond") return null; h.refuse = () => null; h.drop(); return "silence"; };
    await p.answer(lost, { decision: "allow" });
    assert.equal(await closed(lost), "computer");
    const again = await card();
    assert.deepEqual([again.input.command, h.prompts.has(two), state()], ["rm -rf two", true, "waiting"]);
    await p.answer(again, { decision: "allow" });
    assert.deepEqual([await closed(again), h.ran], ["allowed", ["rm -rf one", "rm -rf two"]]);
    // Before it has found out what a request is for. That one comes again, too, and whole.
    h.refuse = (method) => { if (method !== "plugin.slash-rc.heard") return null; h.refuse = () => null; h.drop(); return "silence"; };
    asks("rm -rf three");
    assert.equal((await card()).input?.command, "rm -rf three");
  }),

  t.test("a request that the plugin never heard of, and two that look the same: only the computer can allow it", async () => {
    const { h, p, card, closed, is } = await shared(), unshown = (a) => [a.unshown, a.input, a.agent];
    h.submit("Tidy up.");
    const command = "export API_KEY=*** && rm -rf one", asks = (key, agent) => h.ask(command, { agent, call: h.call("terminal", { command: command.replace("***", key) }, agent) });
    asks("sk-0123456789abcdef");
    asks("sk-fedcba9876543210", h.helper("Tidy up"));
    for (const _ of [1, 2]) assert.deepEqual(unshown(await card()), [true, null, undefined]);
    h.end("complete", "Not that way.");
    await until(() => !p.asks().length, "both to close");
    h.submit("One after the other, then."); // that is clear
    for (const [i, agent] of [undefined, h.helper("Tidy up")].entries()) {
      asks(`sk-${i}123456789abcdef`, agent);
      await until(() => p.asks().length === i + 1, "its card");
    }
    assert.deepEqual(p.asks().map((a) => [a.agent, a.input.command.slice(15, 20)]).sort(), [[undefined, "sk-01"], ["Tidy up", "sk-11"]]);
    for (const id of h.prompts.keys()) h.settle(id, "deny");
    await until(() => !p.asks().length, "both to close");
    // It can be refused all the same, and that ends the turn.
    h.log = [];
    h.ask("rm -rf one", { call: h.call("terminal", { command: "rm -rf one" }) });
    h.heard = [];
    const one = await until(() => p.asks()[0], "that one", 4000);
    assert.deepEqual(unshown(one), [true, null, undefined]);
    await p.answer(one, { decision: "deny" });
    assert.deepEqual([await closed(one), h.asked().map(([method]) => method), h.ran], ["denied", ["session.interrupt", "approval.respond"], []]);
    await is("idle");
    // A script would go on with the answer, and it may be one that asks.
    h.submit("With a script, then.");
    h.call("execute_code", { code: "terminal('rm -rf one'); terminal('rm -rf two')" });
    h.ask("rm -rf one", { tool: "terminal" });
    Object.assign(h, { heard: [], log: [] });
    const inside = await until(() => p.asks()[0], "that as well", 4000);
    await p.answer(inside, { decision: "deny" });
    assert.deepEqual([await closed(inside), h.asked().map(([method]) => method), h.ran], ["denied", ["session.interrupt"], []]);
    await is("idle");
  }),

  t.test("a subagent whose report never comes holds the turn up for a few seconds only", async () => {
    const { h, p, told, is, state } = await shared();
    h.submit("Have somebody look.");
    const a = h.helper("Look into it");
    h.end("complete", "Somebody is on it.");
    h.finish(a);
    await sleep(1000);
    assert.deepEqual([state(), lines(p).at(-1)], ["working", "turn: over, its subagents go on"]);
    await is("idle");
    assert.deepEqual([told(), lines(p).at(-1)], ["working (done) idle", "turn: over"]);
  }),

  t.test("typed in the terminal: the session is shared, goes on when that is closed, and ends with off", async () => {
    const { h, sid } = await hermes(ROWS.slice(0, 4)), p = await d.phone(), own = await terminal(h, { name: "python3.14" });
    // It asks something for 40 of its 90 seconds already.
    h.submit("Pizza, please.");
    const asks = h.call("clarify", { questions: [{ question: "Which size?" }] }), form = h.question({ question: "Which size?" });
    for (const m of h.messages.slice(-2)) m.timestamp -= 40;
    const first = type(h, ""), [say, stays] = await first.says();
    assert.equal(stays, true);
    assert.match(say, /^Remote control is on for this session\. \/slash-rc off turns it off\.\n[^]*When you have allowed or denied something on the phone, press Enter in the\nordinary terminal before you type anything else\. /);
    first.tell([1, 90]);
    await p.open(sid);
    const { expires } = await until(() => p.asks()[0], "the question");
    assert.ok(Math.abs(expires - Date.now() - 51e3) < 5e3, "and how long Hermes still waits");
    await until(() => p.sessions.get(sid)?.turn >= 40e3, "and since when it has been at work");
    assert.equal((await until(() => p.sessions.get(sid), "the session in the phone's list")).pictures, undefined, "pictures can go there");
    h.close(form, "resolved");
    h.done(asks, ANSWERS("submitted", ["Which size?", null, "M"]));
    h.end("complete", "It is in the oven.");
    await until(() => lines(p).at(-1) === "turn: over", "the end of the turn");
    assert.deepEqual(lines(p), ["user: Is there a notes.txt?", "tool: terminal done, notes.txt", "assistant: Yes, there is a notes.txt.", "turn: over", "user: Pizza, please.", "tool: clarify done, Which size? M", "assistant: It is in the oven.", "turn: over"]);
    own.close();
    first.tell([0, 90]);
    await until(() => p.records("note").some((r) => /^The terminal was closed, or went on to another session\. Hermes keeps this one/.test(r.text)), "the note");
    await p.send("Still there?");
    await until(() => h.messages.some((m) => m.content === "Still there?"), "the message");
    const { says } = type(h, "status"), pair = type(h, "pair");
    assert.match((await says())[0], /^Remote control is on for this session/);
    assert.match((await pair.says())[0], /\n\n\u001b\[[^]*[▀▄█]/, "the code, for the person at the terminal");
    assert.deepEqual(await type(h, "off").says(), ["Remote control is off for this session.", false]);
    await until(() => gone(first.pid), "its process to end");
    assert.ok(!p.sessions.has(sid));
  }),
]));

test("nobody has it open, and nothing happens in it for a day: then it ends", async () => {
  const { h, s, p, sid } = await shared(), day = 25 * 3600e3;
  s.others(0);
  assert.ok(![...s.recs.values()].some((r) => r.kind === "note"), "nobody had it open: there is nothing to say about that");
  s.others(1);
  s.others(null); // the gateway is gone, so nobody can say
  s.closed -= day;
  s.quiet();
  await sleep(50);
  assert.ok(!s.done && p.sessions.get(sid).online, "something happened");
  s.heard -= day;
  s.quiet();
  await until(() => s.done && !p.sessions.has(sid), "the end");
  assert.equal(h.clients.size, 0);
});

test("a gateway that doesn't come back ends it", async (t) => {
  const { h, s, p, sid } = await shared(), { now } = Date;
  await h.down();
  await until(() => !s.here, "it to notice");
  t.mock.method(Date, "now", () => now() + 120e3);
  await until(() => s.done && !p.sessions.has(sid), "the end");
});

test("the way to the gateway: only what nobody else could have changed, and a ticket that nobody sees", async () => {
  const { h, sid } = await hermes(), sock = path.join(h.home, "gateway.sock");
  const open = async (home = h.home) => { const s = new Session(new Gateway(home), sid); try { await s.start(); return s.about.title; } finally { s.finish(); } };
  assert.equal(await open(), "Notes");
  assert.equal(h.tickets.size, 0, "it is used up");
  const wrong = async (how, re, back) => { how(); await assert.rejects(open(), (e) => re.test(e) && !/ticket\./.test(e.stack)); back(); };
  const own = /^Error: Somebody else could have changed .*, so slash-rc doesn't use it\.$/;
  await wrong(() => fs.chmodSync(sock, 0o666), own, () => fs.chmodSync(sock, 0o600));
  await wrong(() => fs.chmodSync(h.home, 0o777), own, () => fs.chmodSync(h.home, 0o700));
  await wrong(() => { h.state = { state: "starting", attachable: false }; }, /isn't ready: it says "starting"\. Try again in a moment\.$/, () => { h.state = {}; });
  const refuses = (what, message) => () => { h.refuse = (verb) => (verb === what ? new Error(message) : null); }, not = () => { h.refuse = () => null; };
  await wrong(refuses("resolve-profile", "unknown verb: 'resolve-profile'"), /^Error: This Hermes is too old for slash-rc, which needs version 1\.1 or later\. To update it: hermes update$/, not);
  await wrong(refuses("session-ticket", "wrong instance"), /^Error: Hermes' gateway doesn't let slash-rc in: wrong instance$/, not);
  await wrong(() => { h.tickets.delete = () => false; }, /^Error: Hermes' gateway hung up\.$/, () => { delete h.tickets.delete; });

  // A profile can have its sessions in the gateway of the main one, unless that says it has nothing to do with it.
  const profile = path.join(h.home, "profiles", "work");
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  assert.equal(await open(profile), "Notes");
  h.state = { attachable: false, reason_code: "profile_mismatch" };
  await assert.rejects(open(profile), /^Error: Hermes' gateway isn't running, and slash-rc can only follow a session there\.$/);
  h.state = {};
  // One that crashed leaves its socket behind.
  const door = net.createServer();
  await new Promise((r) => { door.listen(path.join(profile, "s"), r); });
  fs.renameSync(path.join(profile, "s"), path.join(profile, "gateway.sock"));
  fs.chmodSync(path.join(profile, "gateway.sock"), 0o600);
  await new Promise((r) => { door.close(r); });
  assert.equal(await open(profile), "Notes");

  // Where the path would be too long for a socket, a file leads to it.
  const folder = path.join(dir, `hermes-gw-${createHash("sha256").update(h.home).digest("hex").slice(0, 16)}`), file = `${sock}.path`;
  await h.down();
  fs.mkdirSync(folder, { mode: 0o700 });
  fs.writeFileSync(file, `${folder}/control.sock\n`, { mode: 0o600 });
  await h.up(path.join(folder, "control.sock"));
  assert.equal(await open(), "Notes");
  fs.writeFileSync(file, `${dir}/control.sock\n`);
  await assert.rejects(open(), /gateway\.sock\.path doesn't lead to Hermes' gateway\.$/);
});

test("installing: a folder with two links, which lead through ~/.slash-rc/current, and nothing left after uninstalling", async () => {
  const home = path.join(dir, "home"), bin = path.join(home, "bin"), state = path.join(home, ".slash-rc"), own = path.join(home, ".hermes"), plugin = path.join(own, "plugins", "slash-rc");
  const cli = (what) => { const r = spawnSync(process.execPath, [BIN, what, "hermes"], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, SLASH_RC_HOME: state } }); return { ...r, said: r.stdout + r.stderr }; };
  // Hermes' own command as far as this goes.
  const version = (v) => fs.writeFileSync(path.join(bin, "hermes"), `#!/bin/sh\n[ "$1" = --version ] && echo "Hermes Agent v${v} (2026.9.24)" && exit\necho "$*" >>"$HOME/asked"\n[ "$2" = remove ] && rm -r "$HOME/.hermes/plugins/$3"\necho "Hermes: $2"\n[ "$2" = disable ] && [ -f "$HOME/offline" ] && printf 'Traceback\\n\\033[31mError: no internet\\033[0m\\n' >&2 && exit 1\nexit 0\n`, { mode: 0o755 });
  fs.mkdirSync(bin, { recursive: true });
  const none = cli("install");
  assert.deepEqual([none.status, /There is no Hermes here: ~\/\.hermes doesn't exist\. Start it once first\. Nothing was changed\./.test(none.said)], [1, true]);
  fs.mkdirSync(path.join(own, "plugins", "mine"), { recursive: true });
  fs.writeFileSync(path.join(own, "config.yaml"), "# mine\n");
  version("0.19.0");
  assert.match(cli("install").said, /This is Hermes 0\.19\.0, and slash-rc needs 1\.1 or later\. To update it: hermes update\. Nothing was changed\./);
  assert.deepEqual(fs.readdirSync(path.join(own, "plugins")), ["mine"]);

  version("1.1.1");
  const { status, stdout } = cli("install");
  assert.equal(status, 0);
  assert.match(stdout, /^Hermes: enable\nHermes has slash-rc among its plugins now: ~\/\.hermes\/plugins\/slash-rc, with links to ~\/\.slash-rc\/current\/adapters\/hermes\/plugin\.\nIt is on, too\. Type \/slash-rc in Hermes, also in one that is open already\.\n/);
  assert.match(cli("install").said, /^Hermes: enable\nHermes has slash-rc among its plugins now: /, "again: it may have been updated");
  // Hermes can refuse to load it anew. Then it says that, and another way, or it would send people round in a circle.
  fs.writeFileSync(path.join(home, "offline"), "");
  assert.match(cli("install").said, /^Hermes: enable\nHermes has slash-rc .+\nIf one is open, it still has the part of it from before, because it didn't let go of that: Error: no internet\nQuit Hermes, type this, and start it again: hermes gateway stop\n/);
  fs.rmSync(path.join(home, "offline"));
  fs.writeFileSync(path.join(home, "asked"), ["enable", "disable", "enable", ""].join(" slash-rc\n").replace(/^(?=.)/gm, "plugins "));
  assert.deepEqual(fs.readdirSync(plugin).sort(), ["__init__.py", "plugin.yaml"]);
  for (const f of ["__init__.py", "plugin.yaml"]) assert.equal(fs.realpathSync(path.join(plugin, f)), path.join(ROOT, "adapters", "hermes", "plugin", f));
  assert.equal(/^version: (.+)$/m.exec(fs.readFileSync(path.join(plugin, "plugin.yaml"), "utf8"))[1], JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version);
  // It finds the command by where its link leads.
  const code = fs.readFileSync(path.join(plugin, "__init__.py"), "utf8"), [, up] = /os\.readlink\(__file__\)\)\.parents\[(\d)\] \/ "slash-rc"/.exec(code);
  const launcher = path.join(fs.readlinkSync(path.join(plugin, "__init__.py")), ...Array(Number(up) + 1).fill(".."), "slash-rc");
  assert.deepEqual([launcher, fs.existsSync(launcher)], [path.join(state, "slash-rc"), true]);

  assert.match(cli("uninstall").said, /^Hermes: remove\nTook \/slash-rc out of Hermes: ~\/\.hermes\/plugins\/slash-rc is gone, and so is its entry in Hermes' settings\.\n$/);
  assert.deepEqual(fs.readFileSync(path.join(home, "asked"), "utf8").trim().split("\n"), ["plugins enable slash-rc", "plugins disable slash-rc", "plugins enable slash-rc", "plugins remove slash-rc"]);
  assert.deepEqual([fs.readdirSync(path.join(own, "plugins")), fs.readFileSync(path.join(own, "config.yaml"), "utf8")], [["mine"], "# mine\n"]);
  assert.match(cli("uninstall").said, /Nothing was changed\./);

  // Without its command, slash-rc does what it can, and says what is left to do.
  fs.rmSync(path.join(bin, "hermes"));
  assert.match(cli("install").said, /The hermes command wasn't found, so it isn't on yet\. Type this yourself, and then \/slash-rc in Hermes: hermes plugins enable slash-rc/);
  assert.match(cli("uninstall").said, /is gone\.\nHermes didn't take it off its list\. It does no harm there\. To do that yourself, take the line "- slash-rc" out of ~\/\.hermes\/config\.yaml\./);
  assert.ok(!fs.existsSync(plugin));
  fs.mkdirSync(plugin);
  const taken = cli("install");
  assert.deepEqual([taken.status, /There is something else at ~\/\.hermes\/plugins\/slash-rc\. Nothing was changed\./.test(taken.said)], [1, true]);
  assert.match(cli("uninstall").said, /Nothing was changed\./);
  assert.ok(fs.existsSync(plugin));
});
