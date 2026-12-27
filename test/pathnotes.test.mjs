import "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathNotes } from "../lib/pathnotes.mjs";

test("a path says where links take it, and that a file goes", async (t) => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), "slrc-paths-"));
  t.after(() => fs.rmSync(top, { recursive: true, force: true }));
  const real = fs.realpathSync(top), at = (...p) => path.join(top, ...p), cwd = at("project");
  for (const d of ["project/src", "outside"]) fs.mkdirSync(at(d), { recursive: true });
  fs.writeFileSync(at("project/config.yml"), "a: 1\n");
  fs.symlinkSync(at("outside"), at("project/docs"));
  fs.symlinkSync("src", at("project/lib"));
  fs.symlinkSync("../outside/new.sh", at("project/not-there-yet.sh"));
  fs.symlinkSync("loop-b", at("project/loop-a"));
  fs.symlinkSync("loop-a", at("project/loop-b"));
  fs.symlinkSync(cwd, at("shortcut"));
  const notes = (file, more) => pathNotes(file, { cwd, ...more });
  const REPLACES = "There is a file here already. This replaces all of it.";

  assert.deepEqual(await notes(at("project/src/new.js"), { replaces: true }), []);
  assert.deepEqual(await notes(at("project/config.yml")), [], "to change a part of it, or to read it");
  assert.deepEqual(await notes(at("project/config.yml"), { replaces: true }), [REPLACES]);
  assert.deepEqual(await notes("config.yml", { replaces: true }), [REPLACES], "from the session's folder");
  assert.deepEqual(await notes(at("project/src"), { replaces: true }), [], "a folder can't be replaced that way");

  const outside = (p) => `A link takes this to ${path.join(real, p)}, outside the session's folder.`;
  assert.deepEqual(await notes(at("project/docs/startup.sh")), [outside("outside/startup.sh")]);
  assert.deepEqual(await notes(at("project/docs/a/b/c.sh")), [outside("outside/a/b/c.sh")], "folders that aren't there yet");
  assert.deepEqual(await notes(at("project/not-there-yet.sh"), { replaces: true }), [outside("outside/new.sh")], "a link to a file that isn't there yet");
  fs.writeFileSync(at("outside/new.sh"), "echo\n");
  assert.deepEqual(await notes(at("project/not-there-yet.sh"), { replaces: true }), [outside("outside/new.sh"), REPLACES]);
  assert.deepEqual(await notes(at("project/lib/x.js")), [`A link takes this to ${path.join(real, "project/src/x.js")}.`]);
  // The folder itself may lie behind a link. That is where the session works.
  assert.deepEqual(await pathNotes(at("shortcut/src/x.js"), { cwd: at("shortcut") }), []);
  assert.deepEqual(await pathNotes(at("shortcut/docs/x.js"), { cwd: at("shortcut") }), [outside("outside/x.js")]);

  // Whatever a model makes up, there is an answer, and a prompt never waits for it.
  for (const odd of [undefined, null, 5, {}, "", "a\0b", at("project/loop-a"), at("project/loop-a/x"), at("project/config.yml/x"), "x".repeat(5000), "/", "."]) assert.ok(Array.isArray(await notes(odd, { replaces: true })), String(odd).slice(0, 20));
  assert.deepEqual(await pathNotes(at("project/docs/x")), [outside("outside/x")], "with no folder known");
});
