// The web app's own tests, with the iPhone app's code in place of the web app's (hook.mjs). They are the same files, unchanged.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "./program.mjs";

const HOOK = new URL("hook.mjs", import.meta.url).href, ROOT = fileURLToPath(new URL("../../", import.meta.url));
// Every adapter's test runs like this as well, but they are about the adapter, and take a minute more.
const FILES = ["access", "decisions", "harness", "late", "messages", "phone-sync", "plain", "restart", "sync"].map((f) => `test/${f}.test.mjs`).concat(["relay/test/cloud.test.mjs", "relay/test/hostile.test.mjs"]);

const RUNS = [...FILES.map((file) => [file, ""]), ...["", "?phone", "?device"].map((ends) => ["test/door.test.mjs", ends])];

test("the web app's tests pass with the iPhone app's code", { skip: build() || false, concurrency: 3 }, async (t) => {
  await Promise.all(RUNS.map(([file, ends]) => t.test(`${file}${ends}`, async () => {
    const child = spawn(process.execPath, ["--import", `${HOOK}${ends}`, "--test", "--test-timeout=60000", path.join(ROOT, file)], { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
    const said = (await child.stdout.setEncoding("utf8").toArray()).join("");
    assert.equal(child.exitCode ?? (await new Promise((r) => { child.on("exit", r); })), 0, said);
    assert.match(said, /The iPhone app's code was asked \d+ times/, "it didn't run on the iPhone app's code");
    assert.match(said, /^ℹ pass [1-9]/m);
  })));
});
