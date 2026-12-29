// What goes along of the variables of whoever starts slash-rc's own processes. They outlive the session, so nothing secret of it may be among them.
import { HOME } from "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SCREEN, forCompanion, launch } from "../lib/local.mjs";
import { screen } from "../lib/open.mjs";
import { ROOT, until } from "./support/daemon.mjs";

const SECRET = { EXAMPLE_API_KEY: "made-up", ANTHROPIC_API_KEY: "made-up", CLAUDE_CODE_MESSAGING_SOCKET: "/tmp/made-up" }, PLACE = { CODESPACES: "true", SSH_CONNECTION: "192.0.2.1 50000 192.0.2.2 22" };
for (const [k, v] of Object.entries({ ...SECRET, ...PLACE })) process.env[k] = v;

test("the daemon gets none of the session's keys", async () => {
  const saw = path.join(HOME, "saw"), node = path.join(HOME, "node"); // in place of Node: it writes down the names of its variables
  fs.writeFileSync(node, `#!/bin/sh\nenv | cut -d= -f1 | sort > '${saw}.part' && mv '${saw}.part' '${saw}'\n`, { mode: 0o755 });
  launch(ROOT, node);
  await until(() => fs.existsSync(saw), "the daemon's stand-in to start");
  const got = fs.readFileSync(saw, "utf8").trim().split("\n");
  for (const k of ["PATH", "HOME", "SLASH_RC_HOME", "SLASH_RC_DAEMON"]) assert.ok(got.includes(k), k);
  const known = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "SLASH_RC_HOME", "SLASH_RC_DAEMON", "PWD", "OLDPWD", "SHLVL", "_", "__CF_USER_TEXT_ENCODING"]; // the last ones are the shell's and the system's
  assert.deepEqual(got.filter((k) => !known.includes(k)), []);
});

test("a tool's companion knows where its person sits, so that a page for them opens there, and the plugin for Hermes passes on the same", () => {
  Object.assign(process.env, { DISPLAY: ":7", SLASH_RC_NO_OPEN: "1" });
  const got = forCompanion(), py = fs.readFileSync(path.join(ROOT, "adapters/hermes/plugin/__init__.py"), "utf8");
  assert.deepEqual([got.DISPLAY, got.SLASH_RC_NO_OPEN], [":7", "1"]);
  const keep = [.../^KEEP = \(([^)]*)\)/m.exec(py)[1].matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]);
  for (const name of [...SCREEN, "SSH_CONNECTION", "SSH_TTY", "SLASH_RC_NO_OPEN"]) assert.ok(keep.includes(name), name);
  delete process.env.DISPLAY;
});

test("nor does a tool's companion, which is told where the session is", () => {
  process.env.EXAMPLE_HOME = "/work/example";
  const got = forCompanion("EXAMPLE_HOME");
  assert.deepEqual([got.CODESPACES, got.SSH_CONNECTION, got.EXAMPLE_HOME], [PLACE.CODESPACES, PLACE.SSH_CONNECTION, "/work/example"]);
  assert.deepEqual(Object.keys(SECRET).filter((k) => k in got), []);
});

test("a page opens only where the person sits: not over SSH, in a workspace in the cloud, or with SLASH_RC_NO_OPEN", () => {
  assert.deepEqual(screen({}, "darwin"), {});
  for (const env of [{ SSH_CONNECTION: "192.0.2.9 50000 192.0.2.20 22" }, { SSH_TTY: "/dev/ttys001" }, { CODESPACES: "true" }, { SLASH_RC_NO_OPEN: "1" }]) assert.equal(screen(env, "darwin"), null, Object.keys(env)[0]);
  assert.equal(screen({ PATH: "/usr/bin" }, "linux"), null, "on Linux without a display nobody would see it");
  assert.deepEqual(screen({ DISPLAY: ":0", XAUTHORITY: "/home/example/.Xauthority", PATH: "/usr/bin" }, "linux"), { DISPLAY: ":0", XAUTHORITY: "/home/example/.Xauthority" }, "and only what finds the screen goes along");
  assert.equal(screen({ DISPLAY: ":0", SSH_CONNECTION: "192.0.2.9 50000 192.0.2.20 22" }, "linux"), null, "a display forwarded over SSH is still somewhere else");
});
