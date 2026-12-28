// What goes along of the variables of whoever starts slash-rc's own processes. They outlive the session, so nothing secret of it may be among them.
import { HOME } from "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { forCompanion, launch } from "../lib/local.mjs";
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

test("nor does a tool's companion, which is told where the session is", () => {
  process.env.EXAMPLE_HOME = "/work/example";
  const got = forCompanion("EXAMPLE_HOME");
  assert.deepEqual([got.CODESPACES, got.SSH_CONNECTION, got.EXAMPLE_HOME], [PLACE.CODESPACES, PLACE.SSH_CONNECTION, "/work/example"]);
  assert.deepEqual(Object.keys(SECRET).filter((k) => k in got), []);
});
