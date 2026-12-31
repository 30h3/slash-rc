// The hooks as Claude Code runs them: the commands from the plugin's own files, real processes, a stand-in inbox.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { Daemon, ROOT, freePort, sleep, tempDir, until } from "./support/daemon.mjs";
import { callPerson, isStop, stopLine } from "../lib/local.mjs";
import { HALTED, untagged } from "../lib/transcript.mjs";
import { base, every, files, find, run } from "./support/hook.mjs";
import { cutShort, inApp, prompt, use } from "./support/transcripts.mjs";

test("the plugins and the package have the same version: a new one is what replaces a running daemon", () => {
  const version = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8")).version;
  for (const f of [".claude-plugin/plugin.json", ".github/plugin/plugin.json"]) assert.equal(version(f), version("package.json"), f);
});

test("events an older Claude Code doesn't know are kept out of hooks.json", () => {
  assert.deepEqual(Object.keys(files[1]), ["Interrupt"]);
  assert.ok(!("Interrupt" in files[0]));
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, ".claude-plugin/plugin.json"), "utf8")).hooks, "./hooks/newer.json");
});

test("while nothing is shared, every hook ends at once without starting Node", async (t) => {
  const home = tempDir();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const noNode = tempDir();
  t.after(() => fs.rmSync(noNode, { recursive: true, force: true }));
  fs.writeFileSync(path.join(noNode, "node"), `#!/bin/sh\ntouch "${home}/node-ran"\n`, { mode: 0o755 });
  for (const h of every.filter((x) => !x.args)) {
    const r = await run(h, base("s", h.event), { home, env: { PATH: `${noNode}:/usr/bin:/bin` } }).done;
    assert.deepEqual([r.code, r.out, r.err], [0, "", ""], h.event);
  }
  assert.equal(fs.existsSync(path.join(home, "node-ran")), false);
  // The two that start Node are for the /slash-rc command alone.
  const direct = every.filter((x) => x.args);
  assert.deepEqual(direct.map((h) => h.event), ["UserPromptExpansion", "UserPromptExpansion"]);
  for (const h of direct) assert.deepEqual((await run(h, base("s", h.event, { command_name: "other", command_args: "" }), { home }).done).out, "");
  assert.equal(fs.existsSync(path.join(home, "rcd.sock")), false, "and no daemon started");
});

test("with the daemon gone, no hook gets in the way", async (t) => {
  const home = tempDir();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, "on"));
  fs.writeFileSync(path.join(home, "on", "s.json"), JSON.stringify({ sid: "s" }));
  const mark = path.join(home, "on", "s.json");
  const env = { CLAUDE_CODE_MESSAGING_SOCKET: home };
  const all = (pick, more = {}) => Promise.all(every.filter((h) => !h.args && pick(h)).map(async (h) => {
    const r = await run(h, base("s", h.event, { tool_name: "Bash", tool_input: { command: "ls" } }), { home, env: { ...env, ...more } }).done;
    assert.deepEqual([r.code, r.out, r.err], [0, "", ""], h.command.split(" ").at(-1));
  }));
  // Killed, so that its pid file is still there. A courier would wait for it only if it had known it.
  fs.writeFileSync(path.join(home, "rcd.pid"), "1");
  await all((h) => !/ (start|end)$/.test(h.command));
  assert.ok(fs.existsSync(mark));
  // Stopped: all but the two that clean up do without Node altogether.
  fs.rmSync(path.join(home, "rcd.pid"));
  const noNode = tempDir();
  t.after(() => fs.rmSync(noNode, { recursive: true, force: true }));
  fs.writeFileSync(path.join(noNode, "node"), `#!/bin/sh\necho "$@" >&2\n`, { mode: 0o755 });
  await all((h) => !/ (start|end)$/.test(h.command), { PATH: `${noNode}:/usr/bin:/bin` });
  // A session that has ended, or starts again, isn't shared until /slash-rc is typed again, daemon or not.
  for (const [event, role, more] of [["SessionEnd", "end", { reason: "other" }], ["SessionStart", "start", { source: "resume" }]]) {
    fs.writeFileSync(mark, JSON.stringify({ sid: "s" }));
    assert.equal((await run(find(event, role), base("s", event, more), { home }).done).code, 0);
    assert.equal(fs.existsSync(mark), false, role);
  }
});

test("a daemon that dies in the middle of an answer, or gives a long one", async (t) => {
  const home = tempDir();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, "on"));
  fs.writeFileSync(path.join(home, "on", "s.json"), JSON.stringify({ sid: "s" }));
  fs.writeFileSync(path.join(home, "rcd.pid"), "1");
  let answer = (c) => c.destroy();
  const server = net.createServer((c) => { c.on("error", () => {}); c.once("data", () => answer(c)); });
  await new Promise((r) => { server.listen(path.join(home, "rcd.sock"), r); });
  t.after(() => server.close());
  answer = (c) => { c.write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 400\r\n\r\n{\"interrupt\""); setTimeout(() => c.destroy(), 50); };
  const pre = await run(find("PreToolUse", "pretool"), base("s", "PreToolUse", { tool_name: "Bash", tool_input: {} }), { home }).done;
  assert.deepEqual([pre.code, pre.out, pre.err], [0, "", ""]);
  // More than a pipe holds.
  const decision = { behavior: "allow", updatedInput: { plan: "Step by step. ".repeat(20000) } };
  answer = (c) => { const body = JSON.stringify({ decision }); c.end(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`); };
  const r = await run(find("PermissionRequest", "permission"), base("s", "PermissionRequest", { tool_name: "ExitPlanMode", tool_input: {} }), { home }).done;
  assert.deepEqual(r.json.hookSpecificOutput.decision, decision);
});

test("a call that waits for a person: it lasts as long as the daemon answers, and not longer", async (t) => {
  const dir = tempDir(), sock = path.join(dir, "s"), pings = [];
  let answer = null, awake = true;
  const server = http.createServer((req, res) => {
    if (req.url === "/ask") return void (answer = () => res.end('{"decision":"allow"}'));
    pings.push(Date.now());
    if (awake) res.end('{"version":"0.0.0"}');
  }).listen(sock);
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const ask = () => callPerson("POST", "/ask", {}, { sock, beatMs: 30, timeoutMs: 60e3 });
  const one = ask();
  await until(() => pings.length > 5, "some signs of life");
  answer();
  assert.deepEqual(await one, { decision: "allow" });
  const { length } = pings;
  await sleep(100);
  assert.ok(pings.length <= length + 1, "and then it is quiet");
  // It hangs: the connection stays, and nothing comes.
  awake = false;
  await assert.rejects(ask(), { name: "AbortError" });
});

test("the hooks of a shared session", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas");
  const p = await d.phone("A");
  await p.open("atlas");
  const env = { home: d.dir };

  await t.test("a permission prompt prints the phone's decision", async () => {
    const h = run(find("PermissionRequest", "permission"), base("atlas", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm test" } }), env);
    const ask = await until(() => p.asks()[0], "the prompt");
    await p.answer(ask, { decision: "allow" });
    const r = await h.done;
    assert.equal(r.code, 0);
    assert.deepEqual(r.json, { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
  });

  await t.test("cancelled by Claude Code: the prompt closes on the phone", async () => {
    const h = run(find("PermissionRequest", "permission"), base("atlas", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm run lint" } }), env);
    const ask = await until(() => p.asks()[0], "the prompt");
    h.child.kill("SIGTERM");
    await until(() => p.view.recs.get(ask.id)?.state !== "open", "it to close");
    assert.equal((await h.done).out, "");
  });

  await t.test("Stop from the phone ends the turn at the next tool call, also when that of a subagent Claude waits for comes first", async () => {
    s.write(prompt(1, "p1", "Go"), use(2, "m1", "t1", "Agent", { description: "Look around" }));
    await until(() => p.view.recs.get("t1"), "the transcript");
    const state = () => p.sessions.get("atlas").state, before = find("PreToolUse", "pretool");
    const calls = (more) => run(before, base("atlas", "PreToolUse", { prompt_id: "p1", tool_name: "Bash", tool_input: { command: "ls" }, ...more }), env).done;
    await run(find("UserPromptSubmit", "prompt"), base("atlas", "UserPromptSubmit", { prompt_id: "p1" }), env).done;
    await until(() => state() === "working", "the turn");
    await p.post("interrupt");
    assert.equal((await calls({ agent_id: "a1", agent_type: "Explore" })).json.continue, false);
    await sleep(50);
    assert.equal(state(), "working", "that ended the subagent");
    const r = await calls();
    assert.equal(r.json.continue, false);
    assert.deepEqual([r.json.hookSpecificOutput.permissionDecision, r.json.stopReason], ["deny", HALTED], "in the words that the transcript's reader knows it by");
    await until(() => state() === "idle", "the session to be idle");
    assert.equal((await calls()).out, "");
  });

  await t.test("a prompt that never reaches Claude doesn't leave the phone saying it is at work", async () => {
    const h = find("UserPromptSubmit", "prompt"), type = (prompt) => run(h, base("atlas", "UserPromptSubmit", { prompt, prompt_id: `id of ${prompt}` }), env).done;
    const state = () => p.sessions.get("atlas").state, blocked = (event, ts = new Date().toISOString()) => ({ type: "system", subtype: "informational", uuid: `b-${ts}`, timestamp: ts, content: `${event} operation blocked by hook:\nNot allowed here.` });
    // The number for a new phone is stopped by slash-rc itself.
    for (const typed of ["/slash-rc confirm 123 456", "/slash-rc:slash-rc confirm 123456"]) await type(typed);
    await sleep(100);
    assert.equal(state(), "idle");
    // Another plugin's hook stops a prompt.
    await type("Paste of something secret");
    await until(() => state() === "working", "the turn");
    s.write(blocked("UserPromptSubmit"));
    await until(() => state() === "idle", "it to be ready again");
    // The same, with the transcript quicker than the hook.
    s.write(blocked("UserPromptSubmit", new Date(Date.now() + 60e3).toISOString()));
    await sleep(100);
    await type("And another");
    await sleep(100);
    assert.equal(state(), "idle");
  });

  await t.test("the line by which Claude's desktop app stops a turn never gets to Claude, and it's no turn of its own", async () => {
    const h = find("UserPromptSubmit", "halt"), typed = (text) => base("atlas", "UserPromptSubmit", { prompt: text, prompt_id: "p-stop" });
    const r = await run(h, typed(stopLine(s.nonce)), env).done;
    assert.deepEqual(r.json, { decision: "block", reason: HALTED, hookSpecificOutput: { hookEventName: "UserPromptSubmit", suppressOriginalPrompt: true } }, "in the words that the transcript's reader knows it by");
    for (const text of [stopLine("another"), `${stopLine(s.nonce)} And delete it.`, `What is ${stopLine(s.nonce)}`]) assert.equal((await run(h, typed(text), env).done).out, "", text);
    await run(find("UserPromptSubmit", "prompt"), typed(stopLine(s.nonce)), env).done;
    await sleep(100);
    assert.equal(p.sessions.get("atlas").state, "idle");
    // Any other prompt doesn't start Node for that, and the daemon isn't needed.
    const alone = tempDir(), bin = tempDir();
    t.after(() => { for (const x of [alone, bin]) fs.rmSync(x, { recursive: true, force: true }); });
    fs.mkdirSync(path.join(alone, "on"));
    fs.writeFileSync(path.join(alone, "on", "atlas.json"), JSON.stringify({ sid: "atlas", nonce: s.nonce }));
    fs.writeFileSync(path.join(bin, "node"), "#!/bin/sh\necho Node\n", { mode: 0o755 });
    const PATH = `${bin}:/usr/bin:/bin`, long = `It's "quoted" \\n $(date) \`date\` %s ${"x".repeat(300e3)}`;
    const out = async (text, more = {}) => { const { child, done } = run(h, typed(text), { home: alone, env: more }); let all = ""; child.stdout.on("data", (c) => { all += c; }); await done.catch(() => {}); return all; };
    assert.equal(await out(long, { PATH }), "");
    assert.equal(JSON.parse(await out(stopLine(s.nonce))).decision, "block");
  });

  await t.test("the courier posts each message to the inbox once, with the session's token", async () => {
    const sock = path.join(d.dir, "inbox.sock");
    const posts = [];
    const inbox = net.createServer((c) => { let buf = ""; c.on("data", (b) => { buf += b; }); c.on("end", () => { posts.push(buf.trim().split("\n").map((l) => JSON.parse(l))); c.end(); }); });
    await new Promise((r) => inbox.listen(sock, r));
    const h = run(find("UserPromptSubmit", "courier"), base("atlas", "UserPromptSubmit"), { home: d.dir, env: { CLAUDE_CODE_MESSAGING_SOCKET: sock, CLAUDE_CODE_MESSAGING_TOKEN: "fixture-token" } });
    await until(() => p.sessions.get("atlas").online, "the courier");
    await p.send("Also run the linter", { id: "hook-message-1" });
    await until(() => p.view.recs.get("hook-message-1")?.state === "sent", "delivery");
    const { content } = posts[0][1].message;
    assert.equal(untagged(content, s.nonce)?.text, "Also run the linter");
    assert.deepEqual(posts, [[{ type: "auth", token: "fixture-token" }, { type: "user", message: { role: "user", content } }]]);
    // A Stop in Claude's desktop app, which goes before everything else.
    s.write(inApp(prompt(20, "p20", "Go")), inApp(use(21, "m21", "t21", "Bash", { command: "make" })));
    await until(() => p.view.recs.get("t21"), "the turn");
    const stop = p.post("interrupt");
    await until(() => posts.length === 2, "the line");
    assert.ok(isStop(posts[1][1].message.content, s.nonce));
    assert.deepEqual([posts[1][0], posts[1][1].priority], [{ type: "auth", token: "fixture-token" }, "now"]);
    s.write(inApp(cutShort(22)));
    assert.equal((await stop).how, "now");
    assert.ok(![...p.view.recs.values()].some((x) => /slash-rc stop/.test(JSON.stringify(x))));
    // An inbox that goes away with half of it.
    inbox.close();
    fs.rmSync(sock, { force: true });
    const rude = net.createServer({ pauseOnConnect: true }, (c) => { c.on("error", () => {}); setTimeout(() => c.destroy(), 20); });
    await new Promise((r) => { rude.listen(sock, r); });
    t.after(() => rude.close());
    await p.send("x".repeat(19000), { id: "hook-message-2" });
    await until(() => p.view.recs.get("hook-message-2")?.state === "failed", "it to be told");
    // A second courier (the next prompt starts one) leaves by itself.
    assert.equal((await run(find("Stop", "courier"), base("atlas", "Stop"), { home: d.dir, env: { CLAUDE_CODE_MESSAGING_SOCKET: sock } }).done).code, 0);
    await d.call("POST", "/local/session/off", { sid: "atlas" });
    assert.equal((await h.done).code, 0, "and it ends with the session's sharing");
    assert.equal(posts.length, 2);
  });
});

// A stand-in inbox that takes what comes, in a file that nobody has touched for four days.
async function aged(d) {
  const sock = path.join(d.dir, "inbox.sock"), days = new Date(Date.now() - 4 * 864e5), open = new Set();
  const inbox = net.createServer((c) => { open.add(c); c.on("error", () => {}); c.on("end", () => c.end()); c.resume(); });
  await new Promise((r) => { inbox.listen(sock, r); });
  fs.utimesSync(sock, days, days);
  return { sock, close: () => { inbox.close(); for (const c of open) c.destroy(); } };
}

test("a session's inbox stays in use, and once it is gone all the same, the phone and /slash-rc say what to do", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas"), p = await d.phone("A"), { sock, close } = await aged(d), env = { CLAUDE_CODE_MESSAGING_SOCKET: sock };
  t.after(close);
  await p.open("atlas");
  const h = run(find("UserPromptSubmit", "courier"), base("atlas", "UserPromptSubmit"), { home: d.dir, env });
  await until(() => p.sessions.get("atlas").online, "the courier");
  const { atimeMs, mtimeMs } = fs.statSync(sock);
  assert.ok(Date.now() - Math.min(atimeMs, mtimeMs) < 60e3, "macOS goes by these when it clears /tmp");

  // The file goes while somebody still listens there, and nobody tells them.
  fs.rmSync(sock);
  await p.send("This one finds it gone", { id: "lost-message-1" });
  await until(() => p.view.recs.get("lost-message-1")?.state === "failed", "it to be told");
  await p.send("This one still waits", { id: "lost-message-2" });
  const { deaf } = await until(() => p.sessions.get("atlas").inbox === false && p.sessions.get("atlas"), "the phone to hear it");
  assert.match(deaf, /claude --resume/);
  await until(() => p.view.recs.get("lost-message-2")?.state === "failed", "what waited to come back");
  await assert.rejects(p.send("Hello?"), (e) => e.code === "inbox" && e.message === deaf);
  assert.equal((await h.done).code, 0, "nothing is left for the courier to do");
  s.ask("Bash", { command: "ls" });
  await until(() => p.asks().length, "its prompts to come through as before");

  // Known also to a daemon that is started again.
  const gone = new Promise((r) => { d.child.once("exit", r); });
  await d.call("POST", "/local/shutdown").catch(() => {});
  await gone;
  await d.up();
  assert.deepEqual((({ inbox, deaf }) => ({ inbox, deaf }))((await d.call("GET", "/local/status")).sessions[0]), { inbox: false, deaf });

  const type = async () => {
    await run(find("UserPromptExpansion", "command"), base("atlas", "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: "" }), { home: d.dir, env }).done;
    return new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "skill", "atlas", ""], { env: { ...process.env, SLASH_RC_HOME: d.dir, SLASH_RC_NO_OPEN: "1", ...env } }, (e, out) => r(out)); });
  };
  assert.match(await type(), /can't send messages: .*claude --resume/);
  const other = await aged(d);
  t.after(other.close);
  assert.doesNotMatch(await type(), /can't send messages/);
  assert.deepEqual((({ inbox, deaf }) => ({ inbox, deaf }))((await d.call("GET", "/local/status")).sessions[0]), { inbox: true, deaf: undefined }, "opened again, it hears as before");
});

test("an inbox that is gone for a moment, or gone for a courier that isn't the session's, doesn't make the session deaf", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  await d.session("atlas");
  const p = await d.phone("A"), { sock, close } = await aged(d), env = { CLAUDE_CODE_MESSAGING_SOCKET: sock };
  t.after(close);
  await p.open("atlas");
  const h = run(find("UserPromptSubmit", "courier"), base("atlas", "UserPromptSubmit"), { home: d.dir, env });
  await until(() => p.sessions.get("atlas").online, "the courier");
  const arrives = async (id) => { await p.send("Hello", { id }); await until(() => /^(sent|failed)$/.test(p.view.recs.get(id)?.state), "it to be told"); return p.view.recs.get(id).state; };

  const other = run(find("UserPromptSubmit", "courier"), base("atlas", "UserPromptSubmit"), { home: d.dir, env: { CLAUDE_CODE_MESSAGING_SOCKET: path.join(d.dir, "none.sock") } });
  assert.equal((await other.done).code, 0);
  assert.notEqual(p.sessions.get("atlas").inbox, false);
  assert.equal(await arrives("other-message-1"), "sent");

  fs.renameSync(sock, `${sock}.away`);
  assert.equal(await arrives("moment-message-1"), "failed");
  await sleep(500);
  fs.renameSync(`${sock}.away`, sock);
  await sleep(2500);
  assert.notEqual(p.sessions.get("atlas").inbox, false);
  assert.equal(await arrives("moment-message-2"), "sent");
  h.child?.kill();
});

test("Claude Code takes its inbox along when it ends, and that isn't a session that has lost it", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  await d.session("atlas");
  const p = await d.phone("A"), { sock, close } = await aged(d), input = path.join(d.dir, "input.json");
  t.after(close);
  await p.open("atlas");
  fs.writeFileSync(input, JSON.stringify(base("atlas", "UserPromptSubmit")));
  const claude = spawn("/bin/sh", ["-c", '/bin/sh -c "$COURIER" < "$INPUT" & wait'], { stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME, SLASH_RC_HOME: d.dir, CLAUDE_PLUGIN_ROOT: ROOT, COURIER: find("UserPromptSubmit", "courier").command, INPUT: input, CLAUDE_CODE_MESSAGING_SOCKET: sock } });
  t.after(() => claude.kill("SIGKILL"));
  await until(() => p.sessions.get("atlas").online, "the courier");
  fs.rmSync(sock);
  await p.send("Too late", { id: "last-message-1" });
  await until(() => p.view.recs.get("last-message-1")?.state === "failed", "the courier to notice");
  claude.kill("SIGKILL");
  for (const end = Date.now() + 3500; Date.now() < end; await sleep(100)) assert.notEqual(p.sessions.get("atlas")?.inbox, false);
});

test("/slash-rc shows a code only when one is needed, and never to Claude", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const h = find("UserPromptExpansion", "command");
  const type = (args) => run(h, base("atlas", "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: args }), { home: d.dir }).done;
  const first = await type("");
  assert.deepEqual(Object.keys(first.json), ["systemMessage"], "shown to the person, not to the model");
  assert.match(first.json.systemMessage, /scan with your phone's camera/);
  assert.match(first.json.systemMessage, /█|▀|▄/);
  assert.equal((await d.call("GET", "/local/status")).pairing.sid, "atlas");
  await d.phone("A");
  assert.equal((await type("")).out, "", "already paired: no code");
  assert.match((await type("pair")).json.systemMessage, /Works once/);
  for (const other of ["status", "off", "cloud", "cloud off", "nonsense"]) assert.equal((await type(other)).out, "", other);

  // A number typed for confirmation stops here: Claude never sees the command, whatever comes of it.
  const c = await type("confirm 123 456");
  assert.equal(c.json.decision, "block");
  assert.match(c.json.reason, /^slash-rc: /);
  assert.deepEqual(fs.readdirSync(d.dir).filter((f) => f.startsWith("typed-atlas") && /confirm|123/.test(JSON.parse(fs.readFileSync(path.join(d.dir, f), "utf8")).words)), [], "and nothing of it is left for the skill to do");
});

test("/slash-rc in Claude's desktop app: the code is on a page, for the app folds up what a hook says", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const env = { CLAUDE_CODE_ENTRYPOINT: "claude-desktop" }, hook = (words) => run(find("UserPromptExpansion", "command"), base("atlas", "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: words }), { home: d.dir, env }).done;
  for (const words of ["", "", "pair"]) { // typed again while the first code is good, too
    assert.equal((await hook(words)).out, "");
    const said = await new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "skill", "atlas", words], { env: { ...process.env, SLASH_RC_HOME: d.dir, SLASH_RC_NO_OPEN: "1", ...env } }, (e, out) => r(out)); });
    const page = /A pairing page was written: (\S+)/.exec(said)?.[1];
    assert.ok(page && fs.existsSync(page), said);
    assert.doesNotMatch(said, /already showing|another terminal/);
  }
  assert.equal((await hook("confirm 123 456")).json.decision, "block", "a number is typed there as anywhere");
});

test("/slash-rc cloud says in the terminal why there is no code", async (t) => {
  // Nothing listens at this address, so the relay can't be reached.
  const d = await Daemon.start({ cloud: { relay: `ws://127.0.0.1:${await freePort()}/v1`, app: "https://app.example.invalid/" } });
  t.after(() => d.stop());
  const r = await run(find("UserPromptExpansion", "command"), base("atlas", "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: "cloud" }), { home: d.dir }).done;
  assert.equal(r.code, 0);
  assert.match(r.json.systemMessage, /^slash-rc cloud: Couldn't get a pairing code to the relay\. The relay can't be reached/);
});

test("the command line: devices, revoke, status, and confirming only from a person's terminal", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  await d.session("atlas");
  const p = await d.phone("My phone");
  const cli = (...args) => run({ command: "node", args: [path.join(ROOT, "bin/slash-rc.mjs"), ...args] }, {}, { home: d.dir }).done.catch(() => null);
  const text = async (...args) => {
    const child = spawn(path.join(d.dir, "slash-rc"), args, { env: { PATH: "/usr/bin:/bin", HOME: process.env.HOME } });
    let out = "";
    child.stdout.on("data", (c) => { out += c; });
    child.stdin.end();
    const code = await new Promise((r) => child.on("close", r));
    return { out, code };
  };
  assert.ok(cli);
  assert.match((await text("devices")).out, new RegExp(`${p.link.id}\\s+home\\s+My phone`));
  assert.match((await text("status")).out, /Sessions under remote control \(1\)/);
  const no = await text("confirm", "123456");
  assert.equal(no.code, 1);
  assert.match(no.out, /a person has to do this/);
  assert.match((await text("cloud", "pair")).out, /isn't set up on this computer/);
  const type = (words, sid = "atlas") => run(find("UserPromptExpansion", "command"), base(sid, "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: words }), { home: d.dir }).done;
  await type(" Cloud ");
  assert.match((await text("skill", "atlas", "cloud")).out, /isn't set up on this computer/);
  assert.match((await text("skill", "atlas", "confirm 123456")).out, /NOT let in/);
  assert.match((await text("skill", "atlas", "status")).out, /ON for this session, on the home network/);
  // Claude may run this command without being asked while it answers a typed /slash-rc: it does what was typed, once.
  for (const [session, words] of [["atlas", "cloud"], ["atlas", "off"], ["atlas", "pair"], ["other", ""], ["other", "slack"]]) assert.match((await text("skill", session, words)).out, /nothing was changed/, `${session} ${words}`);
  await type("");
  assert.match((await text("skill", "other", "")).out, /nothing was changed/, "not for another session");
  assert.match((await text("skill", "atlas", "off")).out, /nothing was changed/, "nor for anything else");
  assert.match((await text("skill", "atlas", "")).out, /nothing was changed/, "and then it is used up");
  assert.deepEqual(fs.readdirSync(path.join(d.dir, "on")), ["atlas.json"]);
  await type("");
  const web = await d.phone("iPhone\u202e web: `x` <b>"), on = (await text("skill", "atlas", "")).out; // the name is the phone's own words
  assert.match(on, /ON for this session \(it already was\)/);
  assert.match(on, new RegExp(`Open slash-rc on the phone: its app, or http://[^ ]+ in the browser\\. Paired: My phone \\(connected now\\), iPhone web x b \\(connected now\\)\\.\\n`), "by name, not only how many");
  assert.match((await text("unpair", web.link.id)).out, /Unpaired/);
  assert.deepEqual(fs.readdirSync(d.dir).filter((f) => f.startsWith("typed-")), []);
  assert.match((await text("unpair", p.link.id)).out, /Unpaired/);
  await until(() => p.link.status.state === "unpaired", "the phone to be cut off");
  assert.equal((await text("revoke", p.link.id)).code, 1);
  await type("off");
  assert.match((await text("skill", "atlas", "off")).out, /OFF for this session/);
  await sleep(50);
  assert.deepEqual(fs.readdirSync(path.join(d.dir, "on")), []);
});

test("whoever turns sharing off hears it if that can't be written down, and is told right where the session still is shared", async (t) => {
  const d = await Daemon.start({ cloud: { relay: "ws://127.0.0.1:9/v1", app: "https://app.example.org/" } }), folder = path.join(d.dir, "on"), type = (words) => run(find("UserPromptExpansion", "command"), base("atlas", "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: words }), { home: d.dir }).done;
  t.after(() => { fs.chmodSync(folder, 0o700); return d.stop(); });
  const skill = async (words, mode) => {
    await type(words); // which makes the folder what it should be
    fs.chmodSync(folder, mode);
    return new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "skill", "atlas", words], { env: { PATH: process.env.PATH, HOME: process.env.HOME, SLASH_RC_HOME: d.dir } }, (e, out) => r(out)); });
  };
  await d.session("atlas");
  await d.call("POST", "/local/session/on", { sid: "atlas", scope: "cloud" });
  fs.chmodSync(path.join(folder, "atlas.json"), 0o400);
  const unwritten = "But that couldn't be written down. Is the disk full? It would be on again after a restart of slash-rc. Typing the same again once there is room settles it.";
  assert.match(await skill("cloud off", 0o500), new RegExp(`^slash-rc: this session is no longer shared through slash-rc Cloud\\. It still is on the home network \\([^)]+\\)\\. ${unwritten.replace(/[.?]/g, "\\$&")}\n`));
  assert.ok((await skill("off", 0o500)).startsWith(`slash-rc: remote control is OFF for this session. ${unwritten}\n`));
  assert.match(await skill("off", 0o700), /^slash-rc: remote control is OFF for this session\.\n/);
  assert.deepEqual(fs.readdirSync(folder), []);
});
