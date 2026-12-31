// The mod that Claude Code runs inside itself, with a stand-in for what Claude Code hands it. How the real one behaves was tried by hand, with 2.1.358.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./support/daemon.mjs";
import { register } from "../hooks/mod.mjs";

function loaded() {
  const hooks = {};
  register((event, hook) => { hooks[event] = { hook }; return { catch: (failed) => { hooks[event].failed = failed; } }; });
  return hooks;
}
const RAN = { text: "it ran" };
const next = () => Object.assign(async () => RAN, { called: false });

test("Claude Code finds the mod by hooks.json, and it imports nothing", () => {
  const { modules } = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks/hooks.json"), "utf8"));
  assert.deepEqual(modules, ["./mod.mjs"]);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "hooks", modules[0]), "utf8"), /^import|\bimport\(/m);
});

test("/slash-rc runs when a person typed it, and for nothing else that can run a command", async () => {
  const { hook } = loaded()["command.run"];
  const run = (command, origin) => hook({}, { command, args: "confirm 123456", origin }, next());
  for (const kind of ["composer", "sdk", "bridge"]) assert.equal(await run("slash-rc:slash-rc", { kind }), RAN, kind);
  const others = [{ kind: "plugin", name: "slash-rc" }, { kind: "plugin", name: "other", asUser: true }, { kind: "scheduled-trigger" }, { kind: "channel", server: "x" },
    { kind: "peer" }, { kind: "auto-continuation" }, { kind: "unclassified" }, { kind: "something new" }, {}, undefined];
  for (const origin of others) for (const name of ["slash-rc:slash-rc", "slash-rc", "Slash-RC"]) {
    const said = await run(name, origin);
    assert.match(said.text, /^Only you can run \/slash-rc/, `${name} ${JSON.stringify(origin)}`);
    assert.equal(said.isTextDisplayOnly, true, "the model isn't told");
  }
  assert.equal(await run("compact", { kind: "plugin", name: "other" }), RAN, "other commands are none of its business");
});

test("should the check itself fail, /slash-rc doesn't run, and one that already has isn't run again", async () => {
  const { failed } = loaded()["command.run"];
  assert.match((await failed({}, { command: "slash-rc:slash-rc" }, next())).text, /^Only you/);
  assert.equal(await failed({}, { command: "compact" }, next()), RAN);
  assert.equal(await failed({}, { command: "slash-rc:slash-rc" }, Object.assign(async () => RAN, { called: true })), RAN);
});
