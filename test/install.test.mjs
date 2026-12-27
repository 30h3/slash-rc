// The command outside Claude Code: its launcher, and what puts /slash-rc into other tools.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./support/daemon.mjs";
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

test("letting somebody in takes a person at a terminal, and no shell that an AI tool started is one", () => {
  assert.equal(inATool({ PATH: "/bin" }), false);
  for (const name of ["CLAUDECODE", "AI_AGENT", "OPENCODE_SESSION_ID", "CODEX_THREAD_ID", "CODEX_CI", "COPILOT_CLI", "HERMES_TURN_LINEAGE"]) assert.equal(inATool({ [name]: "1" }), true, name);
  const r = run(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "confirm", "123456"], { SLASH_RC_HOME: tempDir() });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /a person has to do this/);
});
