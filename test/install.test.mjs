// The command outside Claude Code: its launcher, and what puts /slash-rc into other tools.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Daemon, freePort, sleep, tempDir, until } from "./support/daemon.mjs";
import { Tool } from "./support/tool.mjs";
import { inATool } from "../lib/person.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (file, args, env = {}) => spawnSync(file, args, { encoding: "utf8", env: { PATH: process.env.PATH, HOME: env.SLASH_RC_HOME, ...env } });

// As much of slash-rc as it takes to be found. The command only says which one it is.
function copy(root, version) {
  for (const d of ["bin", "lib", "web"]) fs.mkdirSync(path.join(root, d), { recursive: true });
  for (const name of ["paths.mjs", "cloud/public.mjs"]) fs.cpSync(path.join(ROOT, "lib", name), path.join(root, "lib", name));
  for (const [file, text] of [["bin/slash-rc.mjs", `console.log(${JSON.stringify(version)}, process.argv.slice(2).join("|"));\n`], ["package.json", JSON.stringify({ version })], ["lib/daemon.mjs", ""], ["web/index.html", ""]]) fs.writeFileSync(path.join(root, file), text);
  return root;
}

// What a copy does when its daemon starts, or with mine when a person installs it into another tool.
const writes = (home) => (root, node = process.execPath, mine = false) => execFileSync(process.execPath, ["--input-type=module", "-e", `const p = await import(${JSON.stringify(path.join(root, "lib", "paths.mjs"))}); p.ensureHome(); p.writeLauncher(${JSON.stringify(node)}, ${mine}); console.log(p.P.cmd)`], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, SLASH_RC_HOME: home } }).trim();

test("the launcher finds slash-rc again after Node or the plugin moved", () => {
  const dir = tempDir(), home = path.join(dir, "it's home"), plugins = path.join(dir, "plugins");
  for (const v of ["1.0.0", "1.1.0"]) copy(path.join(plugins, v), v); // next to each other, as Claude Code keeps them
  const write = (v, node) => writes(home)(path.join(plugins, v), node);
  fs.mkdirSync(home);
  const cmd = write("1.0.0", process.execPath);
  assert.equal(run(cmd, ["a b", "c"], { SLASH_RC_HOME: home }).stdout, "1.0.0 a b|c\n");
  assert.equal(fs.realpathSync(path.join(home, "current")), fs.realpathSync(path.join(plugins, "1.0.0")));
  write("1.0.0", "/nowhere/node");
  assert.equal(run(cmd, [], { SLASH_RC_HOME: home }).stdout, "1.0.0 \n");
  fs.rmSync(path.join(plugins, "1.0.0"), { recursive: true });
  assert.equal(run(cmd, ["x"], { SLASH_RC_HOME: home }).stdout, "1.1.0 x\n");
  write("1.1.0", process.execPath);
  assert.equal(fs.realpathSync(path.join(home, "current")), fs.realpathSync(path.join(plugins, "1.1.0")));
  fs.rmSync(plugins, { recursive: true });
  const gone = run(cmd, [], { SLASH_RC_HOME: home });
  assert.equal(gone.status, 127);
  assert.match(gone.stderr, /Install it again/);
});

test("several tools can each have slash-rc: the newest copy that is still there counts for the ones that have none", () => {
  const dir = tempDir(), home = path.join(dir, "home"), at = (name, v) => copy(path.join(dir, name, "a copy's own folder"), v);
  fs.mkdirSync(home);
  const write = writes(home), a = at("a", "1.0.0"), b = at("b", "1.0.0"), old = at("old", "0.9.9"), says = () => run(cmd, [], { SLASH_RC_HOME: home });
  const leads = () => { const to = fs.readlinkSync(path.join(home, "current")); return fs.existsSync(to) ? to : "nowhere"; };
  const cmd = write(a);
  for (const other of [b, old]) {
    write(other); // the daemon ran from there this time
    assert.equal(leads(), a, "the one in use stays");
  }
  write(b, process.execPath, true);
  assert.equal(leads(), b, "a person installed this one by hand");
  write(old, process.execPath, true);
  assert.equal(leads(), b, "but never an older one");
  const recent = at("recent", "1.0.1");
  write(recent);
  assert.deepEqual([leads(), says().stdout], [recent, "1.0.1 \n"]);
  // That tool loses slash-rc again. The command goes on, and the next copy that is used puts the link right.
  fs.rmSync(recent, { recursive: true });
  assert.equal(leads(), "nowhere");
  assert.match(says().stdout, /^(?:1\.0\.0|0\.9\.9) \n$/);
  write(old);
  assert.match(leads(), /\/[ab]\//, "not the older one, though it's the one that runs");
  for (const x of [a, b]) fs.writeFileSync(path.join(x, ".orphaned_at"), "1"); // taken out of Claude Code, and not deleted yet
  write(old);
  assert.equal(leads(), old);
  assert.equal(fs.statSync(path.join(home, "copies")).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(path.join(home, "copies"), "utf8").split("\n").filter(Boolean).length, 3, "each is written down once, and what's gone isn't any more");
});

// For this daemon, half a minute goes by in a tenth of a second.
const FAST = `--import=data:text/javascript,${encodeURIComponent('for (const name of ["setInterval", "setTimeout"]) { const real = globalThis[name]; globalThis[name] = (f, ms, ...a) => real(f, ms >= 1e4 ? ms / 300 : ms, ...a); }')}`;

test("once slash-rc is taken out, its daemon ends by itself, when nothing is shared any more. An update doesn't count", async (t) => {
  const dir = tempDir(), at = (v) => path.join(dir, "plugins", v), mark = path.join(at("0.2.0"), ".orphaned_at");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const part of ["bin", "lib", "web", "package.json"]) fs.cpSync(path.join(ROOT, part), path.join(at("0.2.0"), part), { recursive: true });
  const start = async (v = "0.2.0") => {
    const d = new Daemon(tempDir(), await freePort(), {});
    t.after(() => d.stop());
    await d.up({ root: at(v), env: { NODE_OPTIONS: FAST } });
    return Object.assign(d, { ended: new Promise((r) => { d.child.once("exit", r); setTimeout(r, 10e3, "it goes on").unref(); }) });
  };
  const runs = async (d) => { await sleep(1500); assert.equal(d.child.exitCode, null, "it is still there"); };
  const pid = (d) => d.call("GET", "/local/ping").then((r) => r.pid, () => 0);

  const a = await start();
  await a.session("atlas", { pid: process.pid });
  fs.writeFileSync(mark, String(Date.now()));
  await runs(a); // the session is still open, with the hooks it came with
  await a.call("POST", "/local/session/off", { sid: "atlas" });
  assert.equal(await a.ended, 0);
  assert.deepEqual(["rcd.pid", "rcd.sock"].filter((f) => fs.existsSync(path.join(a.dir, f))), []);

  fs.rmSync(mark);
  const b = await start();
  fs.cpSync(at("0.2.0"), at("0.2.1"), { recursive: true });
  fs.writeFileSync(mark, String(Date.now()));
  await runs(b); // it was only updated
  fs.rmSync(at("0.2.0"), { recursive: true });
  assert.equal(await b.ended, 0, "it can't show a phone the app any more …");
  t.after(() => b.call("POST", "/local/shutdown").catch(() => {}));
  await until(() => pid(b), "the update to take its place", 10e3);
  assert.notEqual(await pid(b), b.child.pid);

  const c = await start("0.2.1"), tool = new Tool(c);
  t.after(() => tool.share.end());
  await tool.share.command("on");
  fs.rmSync(at("0.2.1"), { recursive: true });
  await runs(c); // the other tool has slash-rc somewhere else, and has never said where
  tool.share.end();
  assert.equal(await c.ended, 0);
});

test("when the copy that the daemon ran from is deleted, another tool's takes over, with the phones and what is shared", async (t) => {
  const dir = tempDir(), [one, two] = ["openclaw/git/repo", "claude/plugins/0.2.0"].map((d) => path.join(dir, d));
  const put = (root) => { for (const part of ["adapters", "bin", "lib", "web", "package.json"]) fs.cpSync(path.join(ROOT, part), path.join(root, part), { recursive: true }); };
  put(two);
  for (const soon of [false, true]) {
    put(one);
    const d = new Daemon(tempDir(), await freePort(), {}), there = () => d.call("GET", "/local/ping").catch(() => ({}));
    t.after(async () => { await d.call("POST", "/local/shutdown").catch(() => {}); await d.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
    await d.up({ root: one, env: soon ? {} : { NODE_OPTIONS: FAST } });
    const p = await d.phone("A"), tool = new Tool(d), cli = () => run(process.execPath, [path.join(two, "bin", "slash-rc.mjs"), "devices"], { SLASH_RC_HOME: d.dir });
    t.after(() => tool.share.end());
    await tool.share.command("on");
    await until(() => p.sessions.has(tool.sid), "the session");
    assert.match(cli().stdout, / A /); // somebody types /slash-rc in the other tool
    assert.equal((await there()).pid, d.child.pid, "one is enough");
    fs.rmSync(one, { recursive: true });
    if (soon) {
      assert.equal((await there()).gone, true);
      assert.match(cli().stdout, / A /);
    }
    await until(async () => { const { pid, gone } = await there(); return pid && pid !== d.child.pid && !gone; }, "the other copy", 10e3);
    assert.equal((await fetch(`http://127.0.0.1:${d.port}/`)).status, 200, "a phone gets the app again");
    assert.equal(fs.realpathSync(path.join(d.dir, "current")), fs.realpathSync(two), "Codex, Hermes and the others go by way of this");
    assert.match(run(path.join(d.dir, "slash-rc"), ["status"], { SLASH_RC_HOME: d.dir }).stdout, new RegExp(`Sessions under remote control \\(1\\):\\n  ${tool.sid.slice(0, 8)}`));
    tool.say({ kind: "text", id: "t1", text: "Still here." });
    await until(() => p.sessions.get(tool.sid)?.online, "the phone to have the session again", 10e3);
    assert.equal(tool.ended, null);
  }
});

test("OpenClaw puts an update beside the copy before and deletes that: the daemon goes on from the new one, and nobody has to type anything", async (t) => {
  const dir = fs.realpathSync(tempDir()), [one, two] = ["a", "b"].map((d) => path.join(dir, d, "repo")), FROM = "adapters/openclaw/plugin";
  const put = (root) => { for (const part of ["adapters", "bin", "lib", "web", "package.json"]) fs.cpSync(path.join(ROOT, part), path.join(root, part), { recursive: true }); };
  // What OpenClaw does with a plugin whenever its gateway starts.
  const loads = (root, home) => run(process.execPath, ["--input-type=module", "-e", `(await import(${JSON.stringify(pathToFileURL(path.join(root, FROM, "index.js")).href)})).default.register({ rootDir: ${JSON.stringify(path.join(root, FROM))}, registerCommand() {} })`], { SLASH_RC_HOME: home });
  put(one);
  const d = new Daemon(tempDir(), await freePort(), {}), there = () => d.call("GET", "/local/ping").catch(() => ({})), list = () => fs.readFileSync(path.join(d.dir, "copies"), "utf8").trim().split("\n");
  t.after(async () => { await d.call("POST", "/local/shutdown").catch(() => {}); await d.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  await d.up({ root: one, env: { NODE_OPTIONS: FAST } });
  put(two);
  for (const _ of "12") assert.equal(loads(two, d.dir).stderr, "");
  assert.deepEqual(list(), [one, two], "once, however often it's loaded");
  fs.rmSync(one, { recursive: true });
  await until(async () => { const { pid, gone } = await there(); return pid && pid !== d.child.pid && !gone; }, "the new copy", 10e3);
  assert.equal((await fetch(`http://127.0.0.1:${d.port}/`)).status, 200, "a phone gets the app again");
  assert.deepEqual(list(), [two]);
  // Whoever has never used slash-rc has nothing of it lying about, only because OpenClaw has loaded it.
  const never = tempDir();
  assert.equal(loads(two, never).stderr, "");
  assert.deepEqual(fs.readdirSync(never), []);
});

test("the copy in use is deleted while no daemon runs: `slash-rc status` leads the other tools to one that is there", () => {
  const dir = tempDir(), home = path.join(dir, "home"), a = copy(path.join(dir, "a"), "1.0.0"), current = path.join(home, "current"), status = () => run(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "status"], { SLASH_RC_HOME: home });
  assert.match(status().stdout, /isn't running/);
  assert.ok(!fs.existsSync(home), "asking writes nothing where slash-rc was never used");
  fs.mkdirSync(home);
  writes(home)(a);
  assert.match(status().stdout, /isn't running/);
  assert.equal(fs.readlinkSync(current), a);
  fs.rmSync(a, { recursive: true });
  assert.match(status().stdout, /isn't running/);
  assert.equal(fs.readlinkSync(current), ROOT);
});

test("installing into another tool takes its name from a list, and nothing else", () => {
  const home = tempDir();
  const cli = (...args) => run(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), ...args], { SLASH_RC_HOME: home });
  for (const bad of ["../../etc", "nothing", "Codex;ls", "-x"]) {
    const r = cli("install", bad);
    assert.equal(r.status, 1, bad);
    assert.match(r.stdout, /There is no adapter called/);
  }
  assert.equal(cli("install").status, 0);
  assert.match(cli("uninstall").stdout, /^Usage: /);
  assert.equal(cli("adapter", "../lib").status, 1);
});

test("whoever installs it from a clone hears that the folder has to stay, and how to update", () => {
  const home = fs.realpathSync(tempDir()), clone = path.join(home, "slash-rc");
  for (const part of ["adapters", "bin", "lib", "web", "package.json"]) fs.cpSync(path.join(ROOT, part), path.join(clone, part), { recursive: true });
  const last = (from = clone) => run(process.execPath, [path.join(from, "bin", "slash-rc.mjs"), "install", "opencode"], { PATH: "/usr/bin:/bin", HOME: home, SLASH_RC_HOME: path.join(home, ".slash-rc") }).stdout.trim().split("\n").at(-1);
  const plain = "Start OpenCode, send a first message, and type /slash-rc.";
  assert.equal(last(), plain);
  fs.mkdirSync(path.join(clone, ".git"));
  assert.equal(last(), "Keep ~/slash-rc: slash-rc runs from there, and git pull in it is how you update.");
  // A tool's own copy can be a clone, too, as Codex's. That is the tool's business.
  const cache = path.join(home, ".codex", "plugins", "cache", "slash-rc");
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.renameSync(clone, cache);
  assert.equal(last(cache), plain);
  fs.rmSync(home, { recursive: true, force: true });
});

test("taking slash-rc out of a tool ends what is shared from it, and touches no other process", async (t) => {
  // An hour after a restart of the computer, somebody else's program can have the number that an adapter had.
  const other = spawn("sleep", ["60"]), cli = (home) => run(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "uninstall", "opencode"], { SLASH_RC_HOME: home });
  t.after(() => other.kill());
  const home = tempDir(), on = path.join(home, "on"), left = () => fs.readdirSync(on);
  fs.mkdirSync(on);
  const shared = (sid, harness, pid) => fs.writeFileSync(path.join(on, `${sid}.json`), JSON.stringify({ sid, harness, pid, born: "" }));
  shared("one", { id: "opencode" }, other.pid);
  shared("two", { id: "opencode" }, 1);
  shared("three", { id: "codex" }, other.pid);
  shared("four", "claude", other.pid);
  const r = cli(home);
  assert.deepEqual([r.status, r.stderr, left()], [0, "", ["four.json", "three.json"]]);
  assert.match(r.stdout, /\n2 sessions that were shared from it aren't any more\.\n$/);
  assert.equal(other.exitCode ?? other.signalCode, null);
  assert.doesNotMatch(cli(home).stdout, /shared from it/);
  // With the daemon there, its adapter and the phones hear of it.
  const d = await Daemon.start();
  t.after(() => d.stop());
  const p = await d.phone("A"), tool = new Tool(d, { harness: { id: "opencode", app: "OpenCode", who: "OpenCode" } });
  t.after(() => tool.share.end());
  await tool.share.command("on");
  await until(() => p.sessions.has(tool.sid), "the session");
  assert.match(cli(d.dir).stdout, /\nA session that was shared from it isn't any more\.\n$/);
  await until(() => tool.ended && !p.sessions.has(tool.sid), "both to hear of it");
  assert.equal(tool.ended, "slash-rc was taken out of OpenCode");
});

test("how long a phone can answer: an hour at most, because the hook that waits for it ends then", () => {
  const limit = (config) => {
    const home = tempDir();
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify(config));
    return JSON.parse(run(process.execPath, ["--input-type=module", "-e", `const { loadConfig } = await import(${JSON.stringify(path.join(ROOT, "lib", "paths.mjs"))}); const c = loadConfig(); console.log(JSON.stringify([c.permissionTimeoutSec, c.questionTimeoutSec]))`], { SLASH_RC_HOME: home }).stdout);
  };
  assert.deepEqual(limit({}), [3600, 3600]);
  assert.deepEqual(limit({ permissionTimeoutSec: 86400, questionTimeoutSec: 600 }), [3600, 600]);
  assert.deepEqual(limit({ permissionTimeoutSec: 0, questionTimeoutSec: "a day" }), [3600, 3600]);
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
  assert.ok(hooks.PermissionRequest[0].hooks[0].timeout > 3600 + 15);
});

test("letting somebody in takes a person at a terminal, as saying whose a phone is does, and no shell that an AI tool started is one", () => {
  assert.equal(inATool({ PATH: "/bin" }), false);
  for (const name of ["CLAUDECODE", "AI_AGENT", "OPENCODE_SESSION_ID", "CODEX_THREAD_ID", "CODEX_CI", "COPILOT_CLI", "OPENCLAW_SHELL", "ANTIGRAVITY_AGENT", "HERMES_TURN_LINEAGE"]) assert.equal(inATool({ [name]: "1" }), true, name);
  for (const words of [["confirm", "123456"], ["mine", "iPhone web"], ["guest", "iPhone web"]]) {
    const r = run(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), ...words], { SLASH_RC_HOME: tempDir() });
    assert.equal(r.status, 1, words[0]);
    assert.match(r.stdout, /a person has to do this/);
  }
});

test("the command line goes on quietly if nobody reads the rest of what it says", async () => {
  const child = spawn(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "help"], { env: { PATH: process.env.PATH, SLASH_RC_HOME: tempDir() }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.destroy();
  let err = "";
  child.stderr.on("data", (c) => { err += c; });
  assert.deepEqual([await new Promise((r) => child.on("close", r)), err], [0, ""]);
});

// A socket somewhere else, as in /tmp, could be one that a command in a tool's sandbox has put there: it would answer for the daemon.
test("the socket lies in slash-rc's own folder; if that one's path is too long, a person reads what to do, and nothing starts", () => {
  const home = tempDir(), long = path.join(home, "x".repeat(Math.max(1, 95 - home.length)));
  const tmp = () => fs.readdirSync("/tmp").filter((f) => f.startsWith("slash-rc-")).length, before = tmp();
  const r = run(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "pair"], { SLASH_RC_HOME: long });
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /^slash-rc: the path of slash-rc's folder is too long for this system: .*x\. Set SLASH_RC_HOME to a shorter one/);
  assert.deepEqual([fs.existsSync(long), tmp()], [false, before]);
  const short = tempDir();
  assert.equal(run(process.execPath, ["--input-type=module", "-e", `console.log((await import(${JSON.stringify(path.join(ROOT, "lib", "paths.mjs"))})).P.sock)`], { SLASH_RC_HOME: short }).stdout.trim(), path.join(short, "rcd.sock"));
});
