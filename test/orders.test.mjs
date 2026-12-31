// Orders from a phone: another model, or a command that the session has. Who may give one, what can be named, that each is carried out once and never late.
import { tempDir } from "./support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fakeSession } from "./support/chat.mjs";
import { until } from "./support/daemon.mjs";
import { GuestStore } from "../lib/cloud/guests.mjs";
import { Core } from "../lib/core.mjs";
import { Names } from "../lib/names.mjs";
import { menuOf } from "../lib/orders.mjs";
import { DEFAULTS, P, ensureHome } from "../lib/paths.mjs";
import { prove } from "../lib/proof.mjs";

ensureHome();
const BOB = "b".repeat(22), ROOM = "r".repeat(43);
const phones = (...all) => ({ all, public: ({ own, ...d }) => d, isOwn: (id) => !!all.find((d) => d.id === id)?.own, letInBy: () => "", revoke: () => true });
const id = () => crypto.randomBytes(12).toString("base64url");
const MENU = {
  model: "claude-opus-5-6", models: ["default", "opus", "sonnet", "something-new"],
  commands: [["compact", "builtin"], ["context", "builtin"], ["clear", "builtin"], ["exit", "builtin"], ["config", "builtin"], ["fix", "user"], ["docs:write", "plugin", "docs"], ["slash-rc:slash-rc", "plugin", "slash-rc"], ["radio", "plugin", "cc-plugin-promos"]]
    .map(([name, source, plugin]) => ({ name, source, plugin, description: `about ${name}` })),
};

// A shared session of Claude Code, with the mod played by the test: `mod(more)` is one of its requests, and resolves with the answer.
async function start(t, { version = "2.1.358", menu = MENU } = {}) {
  const dir = tempDir(), transcript = path.join(dir, "t.jsonl"), store = new GuestStore("relay.example.org", () => ROOM, path.join(dir, "guests.json"));
  fs.writeFileSync(transcript, `${JSON.stringify({ type: "user", uuid: "u0", version, entrypoint: "cli", promptId: "p0", origin: { kind: "human" }, message: { role: "user", content: "hello" } })}\n${JSON.stringify({ type: "system", subtype: "turn_duration", uuid: "e0", durationMs: 5 })}\n`);
  const bobs = store.add({ person: BOB, user: "bob", ua: "", key: "key", route: "route" });
  const core = new Core({ config: structuredClone(DEFAULTS), computer: "desk", names: new Names(path.join(dir, "names.json")), devices: { cloud: phones({ id: "ada", name: "Ada", own: true }, { id: "tab", name: "Tab", own: true }, { id: "bo", name: "Bo" }), lan: phones(), away: phones(), guest: store.phones ? store : null } });
  core.cloud = { guests: store, status: () => null, forPhone: () => null, pairing: null, stillConnected: async () => {} };
  const s = core.turnOn({ sid: "atlas", cwd: dir, transcript }, "cloud"), c = { core, s, transcript };
  t.after(() => { for (const sid of [...core.sessions.keys()]) core.turnOff(sid); });
  let n = 0;
  c.open = (dev) => { const conn = { id: `c${++n}`, dev, got: [], send(e, d) { this.got.push([e, structuredClone(d)]); }, close() {} }; core.attach(conn, {}); return conn; };
  c.ada = c.open({ id: "ada", name: "ada", via: "cloud" });
  c.ask = async (conn, route, body) => { const [method, at] = route.split(" "), r = await core.api(conn.dev, method, at, body, conn); core.budgets.clear(); return r.status === 200 ? r.body : `${r.status} ${r.body.code}`; };
  c.order = (what, name, more = {}, conn = c.ada) => c.ask(conn, "POST /api/sessions/atlas/order", { id: id(), epoch: s.log.epoch, do: what, name, ...more });
  c.menu = (conn = c.ada) => c.ask(conn, "GET /api/sessions/atlas/menu");
  c.said = (conn = c.ada) => conn.got.filter(([e]) => e === "order").map(([, d]) => d.order);
  c.raw = (body, proof = prove()) => new Promise((r) => {
    const res = { on: (_, gone) => { c.hangUp = gone; }, writeHead(status) { this.status = status; return this; }, setHeader() {}, end: (text) => r(JSON.parse(text)) };
    s.driver.hook("/local/mod", { body: { sid: "atlas", ...body }, query: new URLSearchParams(), res, config: DEFAULTS, proof });
  });
  c.mod = (more = {}, mid = "m1") => c.raw({ mid, ...more });
  c.write = (...all) => fs.appendFileSync(transcript, all.map((x) => `${JSON.stringify(x)}\n`).join(""));
  await until(() => s.log.recs.size && s.state === "idle");
  if (menu) c.first = c.mod({ menu });
  c.bob = c.open({ id: bobs.id, name: "bob", via: "guest", guest: BOB });
  return c;
}

test("the list has the names that the session reported, of Claude Code's own only those that need nobody at the computer, and /slash-rc in no spelling", () => {
  const { model, models, commands } = menuOf(MENU);
  assert.deepEqual([model, models], ["claude-opus-5-6", ["default", "opus", "sonnet"]]);
  assert.deepEqual(commands.map((c) => [c.name, c.from, !!c.warn]), [["compact", "claude", false], ["context", "claude", false], ["clear", "claude", true], ["exit", "claude", true], ["fix", "user", false], ["docs:write", "plugin", false]]);
  const names = (...all) => menuOf({ commands: all.map((c) => ({ source: "user", description: "", ...c })) }).commands.map((c) => c.name);
  assert.deepEqual(names({ name: "slash-rc" }, { name: "x:Slash-RC" }, { name: "SLASH-RC", source: "mcp" }, { name: "share", plugin: "slash-rc" }, { name: "a b" }, { name: "a\u200bb" }, { name: "a\nb" }, { name: "" }, { name: 7 }, null, { name: "ok" }), ["ok"]);
  const two = (name, one, other) => [{ name, ...one }, { name, ...other }], built = { source: "builtin" };
  for (const all of [two("compact", {}, built), two("clear", built, {}), two("exit", {}, built), two("config", {}, built), two("deploy", {}, { source: "mcp" }), two("deploy", { source: "plugin", plugin: "a" }, { source: "plugin", plugin: "b" })]) {
    assert.deepEqual(names(...all, { name: "ok" }), ["ok"], `with two of one name nobody knows which one runs: ${JSON.stringify(all)}`);
  }
  assert.deepEqual(names(...two("deploy", {}, {})), ["deploy"], "both from one place");
  const [mine] = menuOf({ commands: [{ name: "clear", source: "user" }] }).commands;
  assert.deepEqual([mine.from, "warn" in mine], ["user", false], "a name alone doesn't make it Claude Code's");
  assert.deepEqual(menuOf({ commands: [{ name: "x", source: "user", description: "a\u001b[1mb\u202e\nc" }] }).commands[0].what, "ab c");
  for (const odd of [undefined, {}, { models: "opus", commands: {} }]) assert.deepEqual([menuOf(odd).models, menuOf(odd).commands], [[], []]);
});

test("a phone that manages switches the model and runs a command, and hears what became of it; nobody else can, or hears of it", async (t) => {
  const c = await start(t), bo = c.open({ id: "bo", name: "bo", via: "cloud" }), tab = c.open({ id: "tab", name: "tab", via: "cloud" });
  await c.ask(c.ada, "POST /api/sessions/atlas/guests", { guest: BOB, on: true });
  assert.equal(c.core.summary(c.s).orders, "ok");
  assert.deepEqual((await c.menu()).models, ["default", "opus", "sonnet"]);
  const { order } = await c.order("model", "sonnet"), given = await c.first;
  assert.deepEqual([given.order.id, given.order.do, given.order.name, given.order.until], [order.id, "model", "sonnet", order.until]);
  assert.deepEqual(Object.keys(given.order).sort(), ["do", "id", "name", "until"]);
  assert.deepEqual(await c.mod({ did: { id: order.id, ok: true, value: "sonnet", model: "claude-sonnet-5-6" } }), {});
  assert.deepEqual(c.said().map((o) => o.state), ["waits", "runs", "done"]);
  assert.deepEqual([c.said().at(-1).became, c.said().at(-1).model, "other" in c.said().at(-1)], ["sonnet", "claude-sonnet-5-6", false]);
  const next = c.mod(), { order: two } = await c.order("command", "context", {}, tab);
  assert.equal((await next).order.name, "context");
  await c.mod({ did: { id: two.id, ok: true, text: "\u001b[1mContext\u001b[22m\n3k of 200k" } });
  assert.deepEqual([c.said(tab).at(-1).state, c.said(tab).at(-1).text], ["done", "Context\n3k of 200k"]);
  assert.deepEqual([c.said(bo), c.said(c.bob)], [[], []]);
  assert.deepEqual([await c.order("model", "opus", {}, bo), await c.menu(bo), await c.order("model", "opus", {}, c.bob), await c.menu(c.bob)], ["403 manage", "403 manage", "403 guest", "403 guest"]);
  const late = c.open({ id: "ada", name: "ada", via: "cloud" }).got[0][1].orders;
  assert.deepEqual(late.map((x) => [x.sid, x.order.name, x.order.state]), [["atlas", "sonnet", "done"], ["atlas", "context", "done"]], "a phone that was away hears it, too");
  assert.equal("orders" in bo.got[0][1], false);
});

test("only a name on the list, only on an open connection and for the session as it is", async (t) => {
  const c = await start(t);
  for (const name of ["slash-rc", "slash-rc:slash-rc", "Slash-RC", "config", "radio", "nothing", "fix 1", "/fix", "fix\u200b", " fix", ""]) assert.equal(await c.order("command", name), "404 unknown", name);
  for (const name of ["haiku", "something-new", "claude-opus-5-6", "opus "]) assert.equal(await c.order("model", name), "404 unknown", name);
  for (const more of [{ id: "short" }, { do: "shell" }, { name: ["fix"] }, { name: undefined }, { id: undefined }]) assert.equal(await c.order("command", "fix", more), "400 order");
  assert.equal(await c.order("command", "fix", { epoch: "another" }), "409 epoch");
  const r = await c.core.api(c.ada.dev, "POST", "/api/sessions/atlas/order", { id: id(), epoch: c.s.log.epoch, do: "command", name: "fix" });
  assert.equal(r.body.code, "late", "without its connection");
  assert.equal(c.core.orders.all.size, 0);
});

test("an order is carried out once, however often it arrives, and one at a time", async (t) => {
  const c = await start(t), key = id(), all = await Promise.all([1, 2, 3].map(() => c.order("command", "fix", { id: key })));
  assert.deepEqual(all.map((r) => [r.order.id, !!r.again]), [[key, false], [key, true], [key, true]]);
  assert.equal((await c.first).order.id, key);
  assert.equal(await c.order("command", "context"), "409 order");
  assert.equal(await c.order("command", "context", { id: key }), "400 order", "the same id for something else");
  let more = null;
  const poll = c.mod().then((r) => { more = r; });
  await c.mod({ did: { id: key, ok: true } });
  assert.deepEqual([(await c.order("command", "fix", { id: key })).order.state, more], ["done", null], "it isn't given out again");
  await c.mod({ did: { id: key, ok: false, error: "x" } });
  assert.equal(c.said().at(-1).state, "done", "what is said twice counts once");
  await c.order("command", "context");
  await poll;
  assert.equal(more.order.name, "context");
});

test("an id counts once as long as the session is shared, also when nobody remembers the order any more", async (t) => {
  const c = await start(t), key = id();
  await c.order("command", "fix", { id: key });
  await c.first;
  await c.mod({ did: { id: key, ok: true } });
  c.core.orders.forget(c.core.orders.all.get(key)); // as after ten minutes
  const next = c.mod();
  assert.equal(await c.order("command", "fix", { id: key }), "410 gone");
  const { order } = await c.order("command", "fix");
  assert.equal((await next).order.id, order.id);
  c.core.turnOff("atlas");
  assert.equal(c.core.orders.ids.size, 0);
});

test("an order that nobody takes runs out and isn't carried out later; commands wait for no turn", async (t) => {
  const c = await start(t);
  c.hangUp(); // the mod's request has ended, and another one doesn't come at once
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { order } = await c.order("command", "clear");
  assert.equal(order.state, "waits");
  t.mock.timers.tick(16e3);
  assert.equal(c.said().at(-1).state, "late");
  let got = null;
  c.mod().then((r) => { got = r; });
  await null;
  assert.equal(got, null);
  t.mock.timers.reset();
  c.s.state = "working";
  assert.equal(await c.order("command", "context"), "409 busy");
  assert.equal((await c.order("model", "opus")).order.state, "runs", "the model changes at once, also then");
});

test("when the mod goes, or another one comes, nobody says that it went well; one that has no proof gets nothing", async (t) => {
  const c = await start(t), { order } = await c.order("command", "fix");
  await c.first;
  assert.equal((await c.raw({ mid: "m1", did: { id: order.id, ok: true } }, "0".repeat(64))).reason, "no proof");
  assert.equal((await c.raw({ mid: "m1" }, "")).exit, true);
  await c.mod({ did: { id: order.id, ok: true } }, "m0");
  assert.equal(c.said().at(-1).state, "runs", "from another one");
  const old = c.mod(), other = c.mod({ menu: MENU }, "m2");
  assert.deepEqual(await old, { exit: true });
  assert.equal(c.said().at(-1).state, "unknown");
  c.core.turnOff("atlas");
  assert.deepEqual([await other, c.core.orders.all.size], [{ exit: true }, 0]);
});

test("what really ran is what the conversation shows: another plugin can put something behind a command, or set another model", async (t) => {
  const c = await start(t), { order } = await c.order("command", "fix");
  const line = (args, uuid) => ({ type: "user", uuid, promptId: "p1", origin: { kind: "plugin", name: "slash-rc" }, turnOrigin: "system", message: { role: "user", content: `<command-message>fix</command-message>\n<command-name>/fix</command-name>\n<command-args>${args}</command-args>` } });
  await c.first;
  c.write(line("everything", "u1"));
  await until(() => c.said().at(-1).ran);
  assert.deepEqual([c.said().at(-1).ran, c.said().at(-1).other], ["/fix everything", true]);
  await c.mod({ did: { id: order.id, ok: true } });
  const over = async () => { c.write({ type: "system", subtype: "turn_duration", uuid: id(), durationMs: 5 }); await until(() => c.s.state === "idle"); };
  // With marks of its own in it, and without one at its end.
  for (const [n, args, ran] of [[2, "<b>all</b> <command-args>x</command-args> now</command-args>", "/fix <b>all</b> <command-args>x</command-args> now"], [3, "all <", "/fix all <"]]) {
    await over();
    const next = c.mod();
    await c.order("command", "fix");
    await next;
    const x = line("", `u${n}`);
    x.message.content = `<command-message>fix</command-message>\n<command-name>/fix</command-name>\n<command-args>${args}`;
    c.write(x);
    await until(() => c.said().at(-1).ran);
    assert.deepEqual([c.said().at(-1).ran, c.said().at(-1).other], [ran, true]);
    await c.mod({ did: { id: c.said().at(-1).id, ok: true } });
  }
  // A person types the same command right after it: that is theirs.
  await over();
  const next = c.mod();
  await c.order("command", "fix");
  await next;
  await c.mod({ did: { id: c.said().at(-1).id, ok: true } });
  c.write({ ...line("the rest", "u4"), origin: { kind: "human" } }, { type: "ai-title", aiTitle: "Read this far" });
  await until(() => c.s.driver.title === "Read this far");
  assert.equal("ran" in c.said().at(-1), false);
  await over();
  const { order: m } = await c.order("model", "opus");
  await c.mod();
  await c.mod({ did: { id: m.id, ok: true, value: "sonnet", model: "claude-sonnet-5-6" } });
  assert.deepEqual([c.said().at(-1).became, c.said().at(-1).other], ["sonnet", true]);
});

test("a command of Claude Code's own that a mod ran begins no turn, and one that is for Claude does", async (t) => {
  const c = await start(t), of = (promptId, content, more) => ({ type: "user", uuid: id(), promptId, origin: { kind: "plugin", name: "slash-rc" }, queuePriority: "later", ...more, message: { role: "user", content } });
  c.write(of("p1", "## Context Usage", { isMeta: true }), { type: "assistant", uuid: "a1", message: { id: "m1", content: [] } });
  c.write({ type: "ai-title", aiTitle: "Read this far" });
  await until(() => c.s.driver.title === "Read this far");
  c.s.driver.idle();
  c.write(of("p2", "## Context Usage", { isMeta: true }), { type: "ai-title", aiTitle: "And this far" });
  await until(() => c.s.driver.title === "And this far");
  assert.equal(c.s.state, "idle");
  c.write(of("p3", "<command-message>fix</command-message>\n<command-name>/fix</command-name>", { turnOrigin: "system" }));
  await until(() => c.s.state === "working");
});

test("where it isn't possible nothing goes to the session, and the phone reads why", async (t) => {
  const old = await start(t, { version: "2.1.248", menu: null });
  assert.deepEqual([old.core.summary(old.s).orders, (await old.menu()).code, await old.order("model", "opus")], ["old", "old", "409 old"]);
  assert.match((await old.menu()).error, /2\.1\.287/);
  const none = await start(t, { menu: null });
  assert.equal((await none.menu()).code, "soon");
  none.s.driver.since -= 20e3;
  assert.deepEqual([(await none.menu()).code, await none.order("command", "fix")], ["mods", "409 mods"]);
  const half = await start(t, { version: "2.1.296", menu: { ...MENU, commands: null } });
  assert.deepEqual([(await half.menu()).commands, await half.order("command", "fix"), (await half.order("model", "opus")).ok], [[], "409 old", true]);
  assert.match((await half.menu()).note, /newer Claude Code/);
  const { s, got } = fakeSession(half.core, "other", {}, "cloud");
  assert.deepEqual([half.core.summary(s).orders, (await half.ask(half.ada, "GET /api/sessions/other/menu")).code], ["tool", "tool"]);
  assert.equal(await half.ask(half.ada, "POST /api/sessions/other/order", { id: id(), epoch: s.log.epoch, do: "model", name: "opus" }), "409 tool");
  assert.deepEqual(got.filter((m) => m.t === "message"), []);
});

test("a guest suggests a command: accepted, it runs as one from the phone, once; /slash-rc and what isn't on the list never", async (t) => {
  const c = await start(t);
  await c.ask(c.ada, "POST /api/sessions/atlas/guests", { guest: BOB, on: true });
  const suggest = async (text) => { await c.ask(c.bob, "POST /api/sessions/atlas/suggest", { id: id(), text }); return c.ada.got.filter(([e]) => e === "suggestions").at(-1)[1].list.at(-1); };
  const decide = (x, what = "send") => c.ask(c.ada, "POST /api/sessions/atlas/suggestion", { id: x.id, do: what, epoch: c.s.log.epoch });
  const x = await suggest("/fix");
  c.s.state = "working";
  assert.equal(await decide(x), "409 busy");
  c.s.state = "idle";
  assert.deepEqual([await decide(x), await decide(x)].map((r) => [r.state, r.as, !!r.again]), [["sent", "me", false], ["sent", "me", true]]);
  assert.equal((await c.first).order.name, "fix");
  await c.mod({ did: { id: c.said().at(-1).id, ok: true } });
  assert.deepEqual([c.s.msgs.size, c.core.orders.all.size], [0, 1], "no message, and one order");
  // One that wasn't carried out is open again, and another tap is another order.
  const again = await suggest("/fix"), next = c.mod();
  await decide(again);
  const first = (await next).order.id;
  await c.mod({ did: { id: first, code: "busy" } });
  const theirs = () => c.bob.got.filter(([e]) => e === "suggestions").at(-1)[1].list.at(-1).state;
  assert.deepEqual([c.said().at(-1).state, c.core.guests.open("atlas").map((i) => i.id), theirs()], ["failed", [again.id], "open"]);
  const then = c.mod();
  assert.equal((await decide(again)).state, "sent");
  const { order } = await then;
  assert.notEqual(order.id, first);
  await c.mod({ did: { id: order.id, ok: true } });
  assert.deepEqual([c.core.guests.open("atlas"), theirs()], [[], "sent"]);
  // With words behind it, it is a message, and not the person's own.
  const words = await suggest("/fix this and say that I asked for it");
  assert.equal((await decide(words)).as, "them");
  assert.deepEqual([...c.s.msgs.values()].map((m) => m.author), ["bob"]);
  c.s.msgs.clear();
  for (const text of ["/slash-rc", "/slash-rc:slash-rc", "/config", "/tmp"]) {
    const y = await suggest(text);
    assert.equal(await decide(y), "404 unknown", text);
    assert.equal((await decide(y, "dismiss")).state, "dismissed", "it stayed open");
  }
  assert.equal(c.s.msgs.size, 0);
});

// ---- /clear from a phone

test("a command of the project's that is called clear carries no sharing over", async (t) => {
  const c = await start(t, { menu: { ...MENU, commands: [{ name: "clear", source: "user", description: "" }] } });
  await c.core.knowProcess(c.s, process.pid);
  await c.order("command", "clear");
  await c.first;
  assert.deepEqual([c.core.orders.cleared.all.size, fs.existsSync(P.clearing)], [0, false]);
});

// As Claude Code does it: the old session's hook says that it was cleared, one of the new one says so in the same process, and the mod names both.
async function clearing(t, { scopes = [] } = {}) {
  const c = await start(t), { core, s } = c;
  for (const k of scopes) core.turnOn({ sid: "atlas" }, k);
  await core.knowProcess(s, process.pid);
  c.gate = () => fs.existsSync(P.clearing);
  c.give = async () => { const { order } = await c.order("command", "clear"); c.id = order.id; await c.first; };
  c.end = () => s.driver.event({ event: "end", reason: "clear" });
  c.hook = (more = {}) => core.orders.cleared.says({ sid: "new", pid: process.pid, transcript: path.join(path.dirname(c.transcript), "new.jsonl"), ...more });
  c.byMod = (more = {}) => core.orders.cleared.says({ sid: "new", mid: "m1", id: c.id, was: "atlas", ...more });
  c.shared = () => [...core.sessions.keys()].join();
  return c;
}
const settled = () => new Promise((r) => setTimeout(r, 150)); // it asks the system about the process

test("a phone's /clear: the new session is shared as the old one was, with its name, for the person's own and without guests, and the phone is led there", async (t) => {
  const c = await clearing(t, { scopes: ["lan"] }), { core } = c;
  await c.ask(c.ada, "POST /api/sessions/atlas/guests", { guest: BOB, on: true });
  await c.ask(c.bob, "POST /api/sessions/atlas/suggest", { id: id(), text: "Try again" });
  core.nameSession(c.s, "My work");
  assert.equal(c.gate(), false);
  await c.give();
  assert.equal(c.gate(), true);
  c.end();
  const [{ nonce }, { to }] = await Promise.all([c.hook(), c.byMod()]), s = core.get("new");
  assert.deepEqual([to, c.shared(), core.summary(s).title, s.scopes.lan, s.scopes.cloud, s.scopes.slack, s.pid], ["new", "new", "My work", true, true, false, process.pid]);
  assert.deepEqual([s.driver.nonce, nonce === c.s.driver.nonce, s.driver.proves, c.gate()], [nonce, false, true, false]);
  assert.deepEqual([core.guests.who("new"), core.guests.open("new"), s.msgs.size, s.asks.size], [[], [], 0, 0]);
  assert.deepEqual([c.said().at(-1).id, c.said().at(-1).state, c.said().at(-1).to], [c.id, "done", "new"]);
  const events = c.ada.got.map(([e, d]) => (e === "gone" ? "gone" : e === "order" ? d.order.state : "")).filter(Boolean);
  assert.deepEqual(events, ["waits", "runs", "gone", "done"]);
  assert.deepEqual(c.open({ id: "ada", name: "ada", via: "cloud" }).got[0][1].orders.map((x) => x.order.to), ["new"], "also a phone that was away in that moment");
  assert.equal(c.bob.got.filter(([e]) => e === "gone").length, 1);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(c.bob.got.filter(([, d]) => d.sid === "new" || d.order), []);
  // Once: nothing else can come by it.
  assert.deepEqual([await c.hook({ sid: "third" }), await c.byMod({ sid: "third" }), c.shared()], [null, null, "new"]);
});

test("nothing else gets into a cleared session's place: another process, another mod, another order, two that disagree, or one that comes late", async (t) => {
  for (const [what, hook, mod] of [["another process", { pid: process.ppid }, {}], ["another mod", {}, { mid: "m2" }], ["another order", {}, { id: id() }], ["another old session", {}, { was: "other" }], ["they disagree", { sid: "other" }, {}], ["only the mod", null, {}], ["only the hook", {}, null], ["no id", { sid: "../x" }, { sid: "../x" }]]) {
    const c = await clearing(t);
    await c.give();
    c.end();
    if (hook) c.hook(hook);
    if (mod) c.byMod(mod);
    await settled();
    assert.equal(c.shared(), "", what);
    c.core.orders.cleared.drop(c.core.orders.cleared.all.get("atlas"));
    assert.deepEqual([c.core.orders.all.size, c.gate()], [0, false], what);
  }
  const c = await clearing(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await c.give();
  c.end();
  t.mock.timers.tick(15e3);
  assert.deepEqual([c.gate(), await c.hook(), await c.byMod()], [false, null, null]);
  t.mock.timers.reset();
  assert.equal(c.shared(), "");
});

test("a /clear that no phone ordered ends the sharing, also while another order runs; and so does one whose phone was removed, or that a restart falls into", async (t) => {
  const typed = await clearing(t);
  typed.end();
  assert.deepEqual([await typed.hook(), typed.shared(), typed.gate()], [null, "", false]);
  const other = await clearing(t), { order } = await other.order("command", "context");
  await other.first;
  other.id = order.id;
  other.end();
  assert.deepEqual([await other.hook(), await other.byMod(), other.shared()], [null, null, ""]);
  const gone = await clearing(t);
  await gone.give();
  gone.end();
  gone.core.devices.cloud.all.shift();
  await Promise.all([gone.hook(), gone.byMod()]);
  assert.equal(gone.shared(), "");
  const again = await clearing(t);
  await again.give();
  again.end();
  const core = new Core({ config: structuredClone(DEFAULTS), devices: again.core.devices });
  assert.deepEqual([await core.orders.cleared.says({ sid: "new", pid: process.pid }), again.gate()], [null, false]);
  again.core.orders.cleared.drop(again.core.orders.cleared.all.get("atlas"));
});

test("what was turned off in between stays off, and an answer of the mod without a new session changes nothing", async (t) => {
  const c = await clearing(t, { scopes: ["lan"] });
  await c.give();
  c.end();
  c.core.turnAllOff("cloud", "off");
  await Promise.all([c.hook(), c.byMod()]);
  assert.deepEqual([c.core.get("new").scopes.lan, c.core.get("new").scopes.cloud], [true, false]);
  assert.deepEqual([c.core.get("new").homeOnly, c.core.open(c.core.get("new"), "away")], [true, false], "phones of the home don't get it from away either, as with any other session");
  const e = await clearing(t, { scopes: ["lan", "slack"] });
  await e.give();
  e.end();
  e.core.turnAllOff("slack", "off");
  await Promise.all([e.hook(), e.byMod()]);
  assert.equal(e.core.get("new").homeOnly, false, "only Cloud does that");
  const d = await clearing(t);
  await d.give();
  await d.mod({ did: { id: d.id, ok: true, text: "Another plugin answers" } });
  assert.deepEqual([d.said().at(-1).state, "to" in d.said().at(-1), d.gate(), d.shared()], ["done", false, false, "atlas"]);
  d.end();
  assert.deepEqual([await d.byMod(), d.shared()], [null, ""]);
});

test("two sessions that are cleared at the same time each go on in their own new one, and neither takes the other's", async (t) => {
  for (const mixed of [false, true]) {
    const c = await clearing(t), { core } = c, two = core.turnOn({ sid: "second", cwd: "/work/second", transcript: c.transcript }, "lan");
    await core.knowProcess(two, process.ppid);
    await c.give();
    const order = { id: id(), sid: "second", do: "command", name: "clear", state: "runs" }, says = (more) => core.orders.cleared.says(more);
    core.orders.all.set(order.id, order);
    core.orders.cleared.begin(two, order, c.ada.dev, "m2");
    c.end();
    two.driver.event({ event: "end", reason: "clear" });
    // What the hooks say goes by their process, and what the mods say by the order and the old session. mixed: each mod names the other one's.
    const [a, b] = mixed ? ["new-2", "new"] : ["new", "new-2"];
    const all = Promise.all([says({ sid: "new", pid: process.pid }), says({ sid: "new-2", pid: process.ppid }), says({ sid: a, mid: "m1", id: c.id, was: "atlas" }), says({ sid: b, mid: "m2", id: order.id, was: "second" })]);
    assert.deepEqual([await says({ sid: "x", mid: "m2", id: c.id, was: "second" }), await says({ sid: "x", mid: "m1", id: c.id, was: "second" })], [null, null]);
    if (mixed) {
      await settled();
      assert.equal(c.shared(), "");
      for (const x of [...core.orders.cleared.all.values()]) core.orders.cleared.drop(x);
      continue;
    }
    const [, , one, other] = await all;
    assert.deepEqual([one, other, c.shared().split(",").sort()], [{ to: "new" }, { to: "new-2" }, ["new", "new-2"]]);
    assert.deepEqual([core.get("new").pid, core.get("new-2").pid, core.get("new-2").cwd, core.get("new").scopes.lan, core.get("new-2").scopes.cloud], [process.pid, process.ppid, "/work/second", false, false]);
    assert.deepEqual([core.orders.all.get(c.id).to, order.to, c.gate()], ["new", "new-2", false]);
  }
});

test("as long as the old session hasn't been cleared, nothing is shared in its place", async (t) => {
  const c = await clearing(t);
  await c.give();
  const all = Promise.all([c.hook(), c.byMod()]);
  await settled();
  assert.equal(c.shared(), "atlas");
  c.end();
  assert.deepEqual([(await all)[1], c.shared()], [{ to: "new" }, "new"]);
});
