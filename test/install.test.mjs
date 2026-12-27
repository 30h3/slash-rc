// The command outside Claude Code: its launcher, and what puts /slash-rc into other tools.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Daemon, freePort, sleep, tempDir, until } from "./support/daemon.mjs";
import { Tool } from "./support/tool.mjs";
import { inATool } from "../lib/person.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (file, args, env = {}) => spawnSync(file, args, { encoding: "utf8", env: { PATH: process.env.PATH, HOME: env.SLASH_RC_HOME, ...env } });

test("the launcher finds slash-rc again after Node or the plugin moved", () => {
  const dir = tempDir(), home = path.join(dir, "it's home"), plugins = path.join(dir, "plugins");
  // Two versions of the plugin next to each other, as Claude Code keeps them. The newer one says so.
  for (const v of ["1.0.0", "1.1.0"]) {
    fs.mkdirSync(path.join(plugins, v, "bin"), { recursive: true });
    fs.mkdirSync(path.join(plugins, v, "lib"));
    fs.copyFileSync(path.join(ROOT, "lib", "paths.mjs"), path.join(plugins, v, "lib", "paths.mjs"));
    fs.writeFileSync(path.join(plugins, v, "bin", "slash-rc.mjs"), `console.log(${JSON.stringify(v)}, process.argv.slice(2).join("|"));\n`);
  }
  const write = (v, node) => execFileSync(process.execPath, ["--input-type=module", "-e", `const p = await import(${JSON.stringify(path.join(plugins, v, "lib", "paths.mjs"))}); p.ensureHome(); p.writeLauncher(${JSON.stringify(node)}); console.log(p.P.cmd)`], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, SLASH_RC_HOME: home } }).trim();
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

// For this daemon, half a minute goes by in a tenth of a second.
const FAST = `--import=data:text/javascript,${encodeURIComponent('for (const name of ["setInterval", "setTimeout"]) { const real = globalThis[name]; globalThis[name] = (f, ms, ...a) => real(f, ms >= 1e4 ? ms / 300 : ms, ...a); }')}`;

test("once slash-rc is taken out, its daemon ends by itself: an update doesn't count, and a session goes on while its hooks are there", async (t) => {
  const dir = tempDir(), at = (v) => path.join(dir, "plugins", v), mark = path.join(at("0.2.0"), ".orphaned_at");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const part of ["bin", "lib", "web", "package.json"]) fs.cpSync(path.join(ROOT, part), path.join(at("0.2.0"), part), { recursive: true });
  const start = async () => {
    const d = new Daemon(tempDir(), await freePort(), {});
    t.after(() => d.stop());
    await d.up({ root: at("0.2.0"), env: { NODE_OPTIONS: FAST } });
    return Object.assign(d, { ended: new Promise((r) => { d.child.once("exit", r); setTimeout(r, 10e3, "it goes on").unref(); }) });
  };
  const runs = async (d) => { await sleep(1500); assert.equal(d.child.exitCode, null, "it is still there"); };
  const share = (d) => d.session("atlas", { pid: process.pid });

  const a = await start();
  await share(a);
  fs.writeFileSync(mark, String(Date.now()));
  await runs(a); // the session is still open, with the hooks it came with
  await a.call("POST", "/local/session/off", { sid: "atlas" });
  assert.equal(await a.ended, 0);
  assert.deepEqual(["rcd.pid", "rcd.sock"].filter((f) => fs.existsSync(path.join(a.dir, f))), []);

  fs.rmSync(mark);
  const b = await start(), p = await b.phone();
  await share(b);
  fs.cpSync(at("0.2.0"), at("0.2.1"), { recursive: true });
  fs.writeFileSync(mark, String(Date.now()));
  await runs(b); // it was only updated
  fs.rmSync(at("0.2.0"), { recursive: true });
  await runs(b);
  fs.rmSync(at("0.2.1"), { recursive: true });
  assert.equal(await b.ended, 0);
  assert.deepEqual(p.events.filter((e) => e.e === "gone").map((e) => e.d.why), ["slash-rc was taken off this computer"]);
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

test("letting somebody in takes a person at a terminal, and no shell that an AI tool started is one", () => {
  assert.equal(inATool({ PATH: "/bin" }), false);
  for (const name of ["CLAUDECODE", "AI_AGENT", "OPENCODE_SESSION_ID", "CODEX_THREAD_ID", "CODEX_CI", "COPILOT_CLI", "OPENCLAW_SHELL", "ANTIGRAVITY_AGENT"]) assert.equal(inATool({ [name]: "1" }), true, name);
  const r = run(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "confirm", "123456"], { SLASH_RC_HOME: tempDir() });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /a person has to do this/);
});
