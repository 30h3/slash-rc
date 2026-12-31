// The mod that Claude Code runs inside itself, with a stand-in for what Claude Code hands it. How the real one behaves was tried by hand, with 2.1.358.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT, until } from "./support/daemon.mjs";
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

// ---- orders from a phone

// What Claude Code hands a mod, as far as ours uses it. files: what is there. answers: what slash-rc's daemon says, one after the other; then it lets wait.
function claude({ files = [], answers = [], state = "idle", names = ["fix", "slash-rc:slash-rc"], older = false } = {}) {
  const c = { asked: [], ran: [], set: [], looked: 0, files: new Set(files), answers, state, wrote: [] };
  c.$ = {
    env: { get: async (k) => ({ HOME: "/home/x" })[k] },
    fs: { exists: async (f) => { c.looked++; return c.files.has(f); }, write: async (f, text) => { c.wrote.push([f, text]); } },
    session: { id: async () => "sid-1", model: async () => "claude-opus-5-6", info: older ? undefined : async () => ({ state: { status: c.state } }) },
    config: { list: async () => [{ key: "model", options: ["opus", "sonnet"] }], set: async (x) => { c.set.push(x); return x.value === "fable" ? { deny: "not here" } : { value: x.value }; } },
    command: { list: async () => names.map((name) => ({ name, description: "", source: "user" })), run: async (x) => { c.ran.push(x); return { text: "it ran" }; } },
    http: { fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      c.asked.push({ url, ...init, body });
      if (body.did) return { ok: true, text: "{}" };
      const a = c.answers.shift();
      if (a === "down") throw new Error("nobody there");
      return a ? { ok: true, text: JSON.stringify(a) } : new Promise(() => {});
    } },
  };
  return c;
}
const ON = "/home/x/.slash-rc/on/sid-1.json";
let copy = 0;
const fresh = async () => { const hooks = {}, m = await import(`../hooks/mod.mjs?${++copy}`); m.register((event, hook) => { hooks[event] = hook; return { catch() {} }; }); return hooks; };
const soon = () => new Promise((r) => setTimeout(r, 30));
const order = (more) => ({ order: { id: "o1", do: "command", name: "fix", until: Date.now() + 5000, ...more } });

test("in a session that isn't shared the mod looks once, asks nobody and writes nothing", async () => {
  const c = claude(), hooks = await fresh();
  assert.equal(await hooks["session.start"](c.$, {}, next()), RAN);
  await hooks["command.run"](c.$, { command: "compact", args: "", origin: { kind: "composer" } }, next());
  await soon();
  assert.deepEqual([c.looked, c.asked, c.wrote], [1, [], []]);
});

test("in a shared one it asks on slash-rc's socket with a proof, carries an order out by its name alone, and says how it went", async () => {
  const c = claude({ files: [ON], answers: [order(), {}] }), hooks = await fresh();
  await hooks["session.start"](c.$, {}, next());
  await until(() => c.asked.length === 4);
  const [first] = c.asked, did = c.asked.find((x) => x.body.did).body.did;
  assert.deepEqual([first.url, first.socketPath, first.body.sid, first.body.menu.models], ["http://slash-rc/local/mod", "/home/x/.slash-rc/rcd.sock", "sid-1", ["opus", "sonnet"]]);
  assert.deepEqual(c.wrote[0], [`/home/x/.slash-rc/proof/${crypto.createHash("sha256").update(first.headers["x-proof"]).digest("hex")}`, ""]);
  assert.equal(new Set(c.asked.map((x) => x.headers["x-proof"])).size, 4);
  assert.deepEqual([c.ran, did], [[{ command: "fix" }], { id: "o1", ok: true, text: "it ran" }]);
  assert.equal(c.asked.filter((x) => x.body.menu).length, 1, "the list goes once, as long as it stays the same");
});

test("the mod checks an order again itself: too late, a busy session, a name that isn't there, /slash-rc, a model that is refused", async () => {
  const how = async (o, more) => {
    const c = claude({ files: [ON], answers: [order(o)], ...more }), hooks = await fresh();
    await hooks["session.start"](c.$, {}, next());
    const { ok, code, error, value } = (await until(() => c.asked.find((x) => x.body.did))).body.did;
    return [c.ran.length + c.set.length, ok || code || error, ...(value ? [value] : [])];
  };
  assert.deepEqual(await how({ until: Date.now() - 1 }), [0, "busy"]);
  assert.deepEqual(await how({}, { state: "waiting" }), [0, "busy"]);
  assert.deepEqual(await how({}, { older: true }), [0, "busy"], "a version that doesn't tell whether it is idle");
  for (const name of ["other", "slash-rc:slash-rc", "slash-rc"]) assert.deepEqual(await how({ name }), [0, "There is no such command."], name);
  assert.deepEqual(await how({ do: "shell" }), [0, "There is no such command."]);
  assert.deepEqual(await how({ do: "model", name: "sonnet" }, { state: "busy" }), [1, true, "sonnet"]);
  assert.deepEqual(await how({ do: "model", name: "fable" }), [1, "not here"]);
});

test("an order runs only in the session that it is for, and what became of it is said there", async () => {
  for (const o of [{}, { do: "model", name: "opus" }]) {
    const c = claude({ files: [ON, ON.replace("sid-1", "sid-2")], answers: [order(o)] }), hooks = await fresh(), { fetch } = c.$.http;
    // Somebody types /branch while the order is on its way.
    c.$.session.id = async () => c.sid || "sid-1";
    c.$.http.fetch = async (url, init) => { const r = await fetch(url, init); c.sid = "sid-2"; return r; };
    await hooks["session.start"](c.$, {}, next());
    const { body } = await until(() => c.asked.find((x) => x.body.did));
    assert.deepEqual([c.ran, c.set, body.sid, body.did.id], [[], [], "sid-1", "o1"]);
    assert.match(body.did.error, /^Another session is open/);
  }
  // Also at the last moment, when it has looked at everything else.
  const c = claude({ files: [ON], answers: [order()] }), hooks = await fresh(), info = c.$.session.info;
  c.$.session.id = async () => c.sid || "sid-1";
  c.$.command.list = async () => { if (c.asked.length) c.$.session.info = async () => { c.sid = "sid-2"; return info(); }; return [{ name: "fix", source: "user" }]; };
  await hooks["session.start"](c.$, {}, next());
  await until(() => c.asked.find((x) => x.body.did));
  assert.deepEqual(c.ran, []);
});

test("of two commands with one name the mod runs none", async () => {
  const c = claude({ files: [ON], answers: [order()] }), hooks = await fresh();
  c.$.command.list = async () => [{ name: "fix", source: "user" }, ...(c.asked.length ? [{ name: "fix", source: "builtin" }] : [])];
  await hooks["session.start"](c.$, {}, next());
  const { body } = await until(() => c.asked.find((x) => x.body.did));
  assert.deepEqual([c.ran, body.did.error], [[], "There is no such command."]);
});

test("while the daemon is away the mod leaves one file, however often it tries", async () => {
  const c = claude({ files: [ON], answers: ["down", "down", { exit: true }] }), hooks = await fresh(), typed = () => hooks["command.run"](c.$, { command: "slash-rc:slash-rc", args: "", origin: { kind: "composer" } }, next());
  await hooks["session.start"](c.$, {}, next());
  for (let n = 1; n < 3; n++) { await until(() => c.asked.length === n); await soon(); await typed(); }
  await until(() => c.asked.length === 3);
  assert.equal(new Set(c.wrote.map(([file]) => file)).size, 1);
  await soon();
  c.answers.push({ exit: true });
  await typed();
  await until(() => c.asked.length === 4);
  assert.equal(new Set(c.wrote.map(([file]) => file)).size, 2, "one that has arrived isn't used again");
});

test("the mod stops asking when the session isn't shared any more, and comes back when a person types /slash-rc", async () => {
  const c = claude({ files: [ON], answers: ["down", { off: true, exit: true }, { exit: true }] }), hooks = await fresh(), typed = () => hooks["command.run"](c.$, { command: "slash-rc:slash-rc", args: "", origin: { kind: "composer" } }, next());
  await hooks["session.start"](c.$, {}, next());
  await until(() => c.asked.length === 1);
  await soon();
  assert.equal(await typed(), RAN); // it doesn't wait any longer for the daemon that wasn't there
  await until(() => c.asked.length === 2);
  await soon();
  await typed();
  await until(() => c.asked.length === 3);
  assert.ok(c.asked.every((x) => x.body.menu), "whoever comes back there hears the list again");
  await soon();
  c.files.clear();
  c.answers.push({}, {});
  await soon();
  assert.equal(c.asked.length, 3);
  c.files.add(ON);
  await typed();
  await until(() => c.asked.length >= 4);
});

test("when a phone's /clear has begun a new session, the mod says which, and asks on there once that is shared", async () => {
  const c = claude({ files: [ON], answers: [order({ name: "clear" }), { exit: true }], names: ["clear"] }), hooks = await fresh();
  c.$.command.run = async () => { c.sid = "sid-2"; c.files.clear(); return {}; };
  c.$.session.id = async () => c.sid || "sid-1";
  const { fetch } = c.$.http;
  c.$.http.fetch = async (url, init) => {
    if (!url.endsWith("/session/cleared")) return fetch(url, init);
    c.moved = JSON.parse(init.body);
    c.files.add(ON.replace("sid-1", "sid-2"));
    return { ok: true, text: '{"to":"sid-2"}' };
  };
  await hooks["session.start"](c.$, {}, next());
  await until(() => c.asked.some((x) => x.body.sid === "sid-2"));
  assert.deepEqual([c.moved.sid, c.moved.id, c.moved.was, c.moved.mid === c.asked[0].body.mid], ["sid-2", "o1", "sid-1", true]);
  assert.deepEqual([c.asked.at(-1).body.menu.commands.map((x) => x.name), c.asked.some((x) => x.body.did)], [["clear"], false]);
});
