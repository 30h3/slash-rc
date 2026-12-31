// One daemon at a time, and what is still there when it is started again.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { Devices, Pairing } from "../lib/auth.mjs";
import { Core } from "../lib/core.mjs";
import { createLanServer } from "../lib/lan.mjs";
import { DEFAULTS, ensureHome } from "../lib/paths.mjs";
import { inProc, sameProcess, startOf, terminalOf } from "../lib/process.mjs";
import { untagged } from "../lib/transcript.mjs";
import { Daemon, NO_CLOUD, Phone, ROOT, freePort, sleep, tempDir, until } from "./support/daemon.mjs";
import { base, find, run } from "./support/hook.mjs";
import { prompt, turn, use, user } from "./support/transcripts.mjs";

ensureHome();

// Stops it as `slash-rc restart` and an update do, and starts it again.
async function again(d, meanwhile = () => {}) {
  const gone = new Promise((r) => { d.child.once("exit", r); });
  await d.call("POST", "/local/shutdown").catch(() => {});
  await gone;
  await meanwhile();
  await d.up();
}
const back = (p, epoch) => until(() => p.link.live && p.view.epoch !== epoch, "the phone to be back", 8000);

// A daemon that has to give up: resolves with its exit code.
function another(d, { port = d.port } = {}) {
  const at = path.join(d.dir, "config.json"), config = JSON.parse(fs.readFileSync(at, "utf8"));
  fs.writeFileSync(at, JSON.stringify({ ...config, port }));
  const child = spawn(process.execPath, [path.join(ROOT, "lib", "daemon.mjs")], { stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME, SLASH_RC_HOME: d.dir } });
  return new Promise((r) => { child.on("exit", (code) => { fs.writeFileSync(at, JSON.stringify(config)); r(code); }); });
}

test("a second daemon leaves the first one, and its sessions, alone", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  await d.session("atlas", { lines: [user(1, "Hello")] });
  const p = await d.phone();
  await p.open("atlas");
  const { pid } = await d.call("GET", "/local/ping"), { page } = await d.call("POST", "/local/pair", {});
  for (const port of [d.port, await freePort()]) {
    assert.equal(await another(d, { port }), 1);
    assert.equal((await d.call("GET", "/local/ping")).pid, pid);
    assert.ok(fs.existsSync(page), "the code that somebody is about to scan");
    assert.equal(fs.readFileSync(path.join(d.dir, "rcd.pid"), "utf8").split("\n")[0], String(pid));
  }
  await d.call("POST", "/local/session/off", { sid: "atlas" });
  await until(() => !p.sessions.has("atlas"), "off to mean off");
});

test("a page with a code goes with the code: when it's used, when slash-rc stops, and after a crash when it starts", async (t) => {
  const d = await Daemon.start(), pages = ["pair.html", "pair-cloud.html"].map((f) => path.join(d.dir, f)), there = () => pages.map((f) => fs.existsSync(f));
  t.after(() => d.stop());
  // The one for Cloud takes a relay, so here it is only a file.
  const codes = async () => { await d.call("POST", "/local/pair", {}); fs.writeFileSync(pages[1], "x"); assert.deepEqual(there(), [true, true]); };
  await codes();
  await d.phone(); // makes another code and uses it, while the first one is still open
  assert.deepEqual(there(), [false, true]);
  await codes();
  await again(d, () => assert.deepEqual(there(), [false, false], "stopped"));
  await codes();
  d.child.kill("SIGTERM");
  await until(() => d.over, "it to end");
  assert.deepEqual(there(), [false, false], "stopped from outside");
  await d.up();
  await codes();
  await d.kill();
  assert.deepEqual(there(), [true, true]);
  await d.up();
  assert.deepEqual(there(), [false, false], "started again");
});

test("two started at once: one of them runs", async (t) => {
  const dir = tempDir(), env = { PATH: process.env.PATH, HOME: process.env.HOME, SLASH_RC_HOME: dir };
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let port, both, codes;
  const start = async () => {
    port = await freePort();
    fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ port, bind: "127.0.0.1", cloud: NO_CLOUD }));
    both = [0, 1].map(() => spawn(process.execPath, [path.join(ROOT, "lib", "daemon.mjs")], { stdio: "ignore", env }));
    codes = both.map((c) => new Promise((r) => { c.on("exit", r); }));
    assert.equal(await Promise.race(codes), 1);
  };
  await start();
  // Another test can have taken the port meanwhile. Then neither of the two gets it, and that is no answer.
  const taken = () => new Promise((r) => { const s = net.connect(port, "127.0.0.1", () => { s.destroy(); r(true); }).on("error", () => r(false)); });
  await sleep(500);
  if (both.every((c) => c.exitCode !== null) && await taken()) await start();
  const d = new Daemon(dir, port, {});
  const { pid } = await until(() => d.call("GET", "/local/ping").catch(() => null), "the other one");
  assert.equal(both.filter((c) => c.exitCode === null).map((c) => c.pid).join(), String(pid));
  process.kill(pid);
  await Promise.all(codes);
});

test("started again: the session goes on where it was, and what waited goes on waiting", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines: [user(1, "Go")] }), p = await d.phone(), other = await d.phone("B");
  await p.open("atlas");
  await s.event("prompt", { at: Date.now() });
  await p.send("Then run the linter", { id: "message-0001" });
  await other.open("atlas");
  await other.send("From a phone that is gone by then", { id: "message-0002" });
  await until(() => p.records("msg").map((m) => m.state).join() === "queued,queued", "both to wait");
  // A real hook, which has asked and waits for the answer.
  const h = run(find("PermissionRequest", "permission"), base("atlas", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm test" } }), { home: d.dir });
  const old = await until(() => p.asks()[0], "the prompt"), { epoch } = p.view;
  const devices = path.join(d.dir, "devices.json");
  await again(d, () => {
    const list = JSON.parse(fs.readFileSync(devices, "utf8"));
    fs.writeFileSync(devices, JSON.stringify(Array.isArray(list) ? list.filter((x) => x.name !== "B") : { ...list, devices: list.devices.filter((x) => x.name !== "B") }));
  });
  await back(p, epoch);
  const now = await until(() => p.asks()[0], "the prompt to be asked again");
  assert.notEqual(now.id, old.id);
  await p.answer(now, { decision: "deny" });
  assert.equal((await h.done).json.hookSpecificOutput.decision.behavior, "deny");
  await until(() => p.sessions.get("atlas").state === "working", "it to say that the turn goes on");
  assert.deepEqual(p.records("msg").map((m) => [m.id, m.state]), [["message-0001", "queued"]]);
  const c = s.courier();
  await until(() => c.got.length === 1, "the message");
  assert.deepEqual(c.got.map((m) => untagged(m.text, s.nonce)?.text), ["Then run the linter"]);
  await until(() => p.view.recs.get("message-0001")?.state === "sent", "it to be delivered");
  const next = p.view.epoch;
  c.running = false;
  s.write(turn(9));
  await until(() => p.sessions.get("atlas").state === "idle", "the end of the turn");
  await again(d);
  await back(p, next);
  assert.deepEqual([p.sessions.get("atlas").state, p.records("msg").length, c.got.length], ["idle", 0, 1], "delivered once");
});

test("started again after a while: nothing old goes out by itself", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines: [user(1, "Go")] }), p = await d.phone();
  await p.open("atlas");
  await s.event("prompt", { at: Date.now() });
  await p.send("Delete the old migrations", { id: "message-0001" });
  const { epoch } = p.view, file = path.join(d.dir, "on", "atlas.json");
  await again(d, () => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), savedAt: Date.now() - 3600e3 })));
  const c = s.courier();
  await back(p, epoch);
  await until(() => p.sessions.get("atlas").online, "the courier");
  assert.deepEqual([p.view.recs.get("message-0001").state, p.sessions.get("atlas").state, c.got], ["failed", "idle", []], "its writer can send it again");
  await p.post("unsend", { id: "message-0001" });
  c.running = false;
});

test("a session's courier comes back by itself, also one that had only just started", async (t) => {
  const d = await Daemon.start(), sock = path.join(d.dir, "inbox.sock"), got = [];
  t.after(() => d.stop());
  const inbox = net.createServer((c) => { let text = ""; c.on("data", (b) => { text += b; }); c.on("end", () => { got.push(text); c.end(); }); });
  await new Promise((r) => { inbox.listen(sock, r); });
  t.after(() => inbox.close());
  await d.session("atlas");
  const p = await d.phone(), online = () => until(() => p.sessions.get("atlas")?.online, "the courier", 8000);
  await p.open("atlas");
  const h = run(find("Stop", "courier"), base("atlas", "Stop"), { home: d.dir, env: { CLAUDE_CODE_MESSAGING_SOCKET: sock } });
  t.after(() => h.child.kill());
  await online();
  const { epoch } = p.view;
  await again(d);
  await back(p, epoch);
  await online();
  await p.send("Still there?");
  await until(() => got.length, "the message");
  assert.match(got.join("\n"), /Still there\?/);
});

test("killed in the middle of a turn: the new one knows that Claude is at work", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  // One transcript tells, and the other doesn't: then a tool call does.
  await d.session("atlas", { lines: [prompt(1, "p1", "Go"), use(2, "m1", "toolu_1", "Bash", { command: "npm test" })] });
  const b = await d.session("borealis", { lines: [user(1, "Go")] }), p = await d.phone(), state = (sid) => p.sessions.get(sid).state;
  await p.open("borealis");
  await b.event("prompt", { prompt: "p2" });
  await until(() => state("atlas") === "working" && state("borealis") === "working", "the turns");
  const { epoch } = p.view;
  await d.kill(); // so it couldn't write that down
  await d.up();
  await back(p, epoch);
  assert.deepEqual([state("atlas"), state("borealis")], ["working", "idle"]);
  const calls = (more) => run(find("PreToolUse", "pretool"), base("borealis", "PreToolUse", { prompt_id: "p2", tool_name: "Bash", tool_input: { command: "ls" }, ...more }), { home: d.dir }).done;
  await calls({ agent_id: "a1" });
  await sleep(100);
  assert.equal(state("borealis"), "idle", "a subagent can outlive the turn");
  assert.equal((await calls()).out, "");
  await until(() => state("borealis") === "working", "it to say so");
  await b.event("interrupted", { prompt: "p2" });
  await until(() => state("borealis") === "idle", "the end");
  await calls(); // in the same breath as one that was stopped
  await sleep(100);
  assert.equal(state("borealis"), "idle");
});

test("an error that ends it: another one takes over", async (t) => {
  const dir = tempDir(), port = await freePort(), d = new Daemon(dir, port, {});
  const late = path.join(dir, "late.mjs");
  fs.writeFileSync(late, "process.uptime = () => 100;\nprocess.on('SIGUSR2', () => { throw new Error('something unforeseen'); });\n");
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ port, bind: "127.0.0.1", cloud: NO_CLOUD }));
  const out = fs.openSync(d.log, "a");
  const first = spawn(process.execPath, ["--import", late, path.join(ROOT, "lib", "daemon.mjs")], { stdio: ["ignore", out, out], env: { PATH: process.env.PATH, HOME: process.env.HOME, SLASH_RC_HOME: dir } });
  const ping = () => d.call("GET", "/local/ping").catch(() => null);
  t.after(async () => {
    await d.call("POST", "/local/shutdown").catch(() => {});
    await until(async () => !(await ping()), "it to stop");
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await until(ping, "the first");
  await d.session("atlas", { lines: [user(1, "Hello")] });
  const gone = new Promise((r) => { first.on("exit", r); });
  first.kill("SIGUSR2");
  assert.equal(await gone, 1);
  const next = await until(ping, "the next");
  assert.notEqual(next.pid, first.pid);
  assert.deepEqual((await d.call("GET", "/local/status")).sessions.map((x) => x.sid), ["atlas"]);
  assert.match(d.logText(), /stopped by an error/);
});

test("a phone that has stopped reading, then is revoked, takes nothing down with it", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const dir = tempDir(), config = { ...structuredClone(DEFAULTS), pairFrom: ["127.0.0.0/8"] };
  const devices = new Devices(path.join(dir, "devices.json")), pairing = new Pairing(10), core = new Core({ config, devices: { lan: devices } });
  const server = createLanServer({ core, config, devices, pairing, version: "test", log: () => {} });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  const { port } = server.address(), code = pairing.create(), p = new Phone(`http://127.0.0.1:${port}`);
  t.after(() => { server.close(); server.closeAllConnections(); core.turnOff("atlas-3"); fs.rmSync(dir, { recursive: true, force: true }); });
  await p.link.pair(p.link.readCode(`#p=${code.pid}.${code.key}`), { name: "A" });
  const s = core.turnOn({ sid: "atlas-3", title: "atlas" }), { text } = p.link.envelope(p.link.saved, "GET", "/api/stream", { watch: { sid: "atlas-3" } });
  const deaf = net.connect(port, "127.0.0.1");
  deaf.on("error", () => {});
  deaf.pause();
  deaf.write(`POST /api/stream HTTP/1.1\r\nHost: x\r\nContent-Type: text/plain\r\nContent-Length: ${text.length}\r\n\r\n${text}`);
  const conn = await until(() => [...core.conns.values()][0], "its stream");
  for (let i = 0; !conn.busy(); i++) {
    core.put(s, { kind: "assistant", id: `r${i % 50}`, text: `${i} ${"x".repeat(19000)}`, ts: null });
    await sleep(1);
  }
  core.revoke(devices.all[0].id);
  t.mock.timers.tick(20e3); // when it would be told that the computer is still there
  await sleep(50);
  const ok = await new Promise((r) => { http.get({ port, path: "/" }, (res) => { res.resume(); r(res.statusCode); }); });
  assert.equal(ok, 200);
  await until(() => !server._connections || server._connections <= 1, "its connection to be given up", 20e3); // a second or two, longer on a busy computer
});

test("a session's process is the same one in any time zone, and as version 0.1.0 wrote it down", async (t) => {
  const child = spawn("sleep", ["30"]), { TZ } = process.env;
  t.after(() => { child.kill(); TZ === undefined ? delete process.env.TZ : (process.env.TZ = TZ); });
  process.env.TZ = "America/New_York";
  const born = await startOf(child.pid);
  const old = await promisify(execFile)("ps", ["-o", "lstart=", "-p", String(child.pid)], { env: { ...process.env, LC_ALL: "C" } }).then((r) => r.stdout.trim(), () => "");
  if (old) assert.equal(await sameProcess(child.pid, old), true, "in local time"); // the smallest systems have no such ps
  process.env.TZ = "Asia/Tokyo";
  assert.equal(await sameProcess(child.pid, born), true);
  assert.equal(await sameProcess(child.pid, "Mon Jan  5 09:00:00 2026"), false);
});

test("the terminal a process runs in, also on a small Linux that has no ps", async (t) => {
  // From a container with Claude Code in it. What a program calls itself can have any sign in it.
  const of = (name, rest) => inProc(`61 (${name}) S ${rest} 4194304 210 0 0 0 1 2 0 0 20 0 11 0 5150`);
  assert.deepEqual(of("claude", "57 61 57 34816 61"), { tty: "/dev/pts/0", front: true });
  assert.deepEqual(of("a) R 1 (b", "57 61 57 34819 93"), { tty: "/dev/pts/3", front: false });
  assert.deepEqual(of("claude", "1 7 7 0 -1"), { tty: "", front: false });
  assert.equal(of("claude", "1 7 7 35072 7").tty, "/dev/pts/256");
  assert.equal(of("claude", `1 7 7 ${(136 << 8) | 44 | (1 << 20)} 7`).tty, "/dev/pts/300");
  assert.deepEqual([1025, 1088].map((nr) => of("claude", `1 7 7 ${nr} 7`).tty), ["/dev/tty1", "/dev/ttyS0"]);
  assert.equal(of("claude", "1 7 7 48128 7").tty, "", "one that slash-rc doesn't know");
  // With and without the command, a process says the same of itself.
  const { PATH } = process.env, said = await terminalOf(process.pid);
  t.after(() => { process.env.PATH = PATH; });
  process.env.PATH = "/nowhere";
  assert.equal(await terminalOf(process.pid), process.platform === "linux" ? said : "");
  assert.equal(await terminalOf(0), "");
});

test("one that doesn't answer any more is replaced by whoever needs it, and nobody else's process is touched", async (t) => {
  const d = await Daemon.start(), at = path.join(d.dir, "rcd.pid"), other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e3)"], { stdio: "ignore" });
  const cli = (...args) => new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin/slash-rc.mjs"), ...args], { env: { PATH: process.env.PATH, HOME: process.env.HOME, SLASH_RC_HOME: d.dir } }, (e, out) => r(out)); });
  const now = async () => (await d.call("GET", "/local/ping")).pid, shared = async () => (await d.call("GET", "/local/status")).sessions.map((s) => s.sid);
  // It answers a moment before it has written down which process it is. Without that nobody can tell that it's there.
  const known = (pid) => until(() => fs.existsSync(at) && fs.readFileSync(at, "utf8").startsWith(`${pid}\n`), "it to write that down");
  t.after(async () => { other.kill("SIGKILL"); await cli("stop"); await d.stop(); });
  await d.session("atlas", { lines: [user(1, "Hello")] });

  // It hangs.
  await known(d.child.pid);
  const gone = new Promise((r) => { d.child.once("exit", (code, signal) => r(signal)); });
  d.child.kill("SIGSTOP");
  assert.match(await cli("status"), /is there, but it doesn't answer.*restart/s);
  assert.equal(d.child.signalCode, null, "asking changes nothing");
  await cli("start");
  assert.equal(await gone, "SIGKILL");
  const second = await now();
  assert.notEqual(second, d.child.pid);
  assert.deepEqual(await shared(), ["atlas"], "what was shared still is");
  assert.match(d.logText(), new RegExp(`it didn't answer any more, so it was ended \\(process ${d.child.pid}\\)`));

  // Somebody has deleted its socket. This one can still end by itself.
  await known(second);
  fs.rmSync(path.join(d.dir, "rcd.sock"));
  await cli("start");
  assert.notEqual(await now(), second);
  assert.throws(() => process.kill(second, 0), { code: "ESRCH" });
  assert.deepEqual(await shared(), ["atlas"]);

  // Another program has the number of one that is long gone, or it can't be told whose it is.
  assert.equal(await cli("stop"), "Stopped.\n");
  const [, born] = fs.existsSync(at) ? [] : [0, await startOf(process.pid)];
  for (const text of [`${other.pid}`, `${other.pid}\n`, `${other.pid}\n${born} earlier`, "", "0\nx", "-1\nx"]) {
    fs.writeFileSync(at, text);
    assert.equal(await cli("stop"), "Not running.\n", JSON.stringify(text));
  }
  assert.equal(other.signalCode, null);
});

test("in a test: one that doesn't start is gone when that fails, or the test's file would never end, and it says why", async () => {
  const start = (code) => Daemon.start({ env: { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(code)}` } }, { ms: 700 }), pid = path.join(tempDir(), "pid");
  await assert.rejects(start('console.error("No luck"); process.exit(3);'), /^Error: the daemon ended as it started\. It said: No luck$/);
  const stays = `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(pid)}, String(process.pid)); console.error("One moment"); await new Promise(() => { setInterval(() => {}, 1000); });`;
  await assert.rejects(start(stays), /^Error: timed out waiting for the daemon to start\. It said: One moment$/);
  assert.throws(() => process.kill(Number(fs.readFileSync(pid, "utf8")), 0), /ESRCH/);
});
