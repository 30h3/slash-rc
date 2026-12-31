// What a person calls their computer and its sessions: who may change that, who hears of it, what a name can be, and that it lasts.
import { tempDir } from "./support/home.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Core, EVENTS, ROUTES } from "../lib/core.mjs";
import { Names, nameFrom } from "../lib/names.mjs";
import { DEFAULTS, ensureHome, onFile } from "../lib/paths.mjs";
import { Daemon, ROOT, until } from "./support/daemon.mjs";

ensureHome();
const HARNESS = { id: "example", app: "Example Tool", who: "Example" };
const list = (...all) => ({ all, public: ({ own, ...d }) => d, isOwn: (id) => !!all.find((d) => d.id === id)?.own, letInBy: () => "", revoke: () => true });

function start(t, names = new Names(path.join(tempDir(), "names.json"))) {
  const cloud = list({ id: "ada", name: "Ada's phone", own: true }, { id: "bo", name: "Bo's phone" });
  const core = new Core({ config: structuredClone(DEFAULTS), computer: "desk", names, devices: { lan: list({ id: "home", name: "Kitchen browser", own: true }), cloud, slack: list({ id: "sam", name: "Sam" }) } });
  t.after(() => { for (const sid of [...core.sessions.keys()]) core.turnOff(sid); });
  const c = { core, names };
  c.open = (id, via) => { const conn = { id: `c-${id}`, dev: { id, via, at: () => "home" }, got: [], send(e, d) { this.got.push([e, d]); }, close() {} }; core.attach(conn); return conn; };
  Object.assign(c, { ada: c.open("ada", "cloud"), bo: c.open("bo", "cloud"), home: c.open("home", "lan"), sam: c.open("sam", "slack") });
  c.share = (sid, scope = "cloud", more) => core.turnOn({ sid, title: "What the tool calls it", harness: HARNESS, ...more }, scope);
  c.ask = async (who, route, body, conn = who) => { const r = await core.api(who.dev, "POST", route, who.dev.via === "lan" ? { ...body, stream: conn?.id } : body, who.dev.via === "lan" ? null : conn); return r.status === 200 ? r.body : `${r.status} ${r.body.code}`; };
  c.heard = (who, what) => who.got.filter(([e]) => e === what).map(([, d]) => d);
  return c;
}

test("a phone that manages calls a session something else, all that see it hear it at once, and an empty name gives the tool's own back", async (t) => {
  const c = start(t), s = c.share("atlas"), title = () => c.core.summary(s).title;
  c.core.turnOn({ sid: "atlas" }, "slack");
  assert.deepEqual([title(), "name" in c.core.summary(s), "called" in c.core.summary(s)], ["What the tool calls it", false, false]);
  assert.deepEqual(await c.ask(c.ada, "/api/sessions/atlas/name", { name: "  The big\none " }), { ok: true, title: "The big one" });
  for (const who of [c.ada, c.bo, c.sam]) await until(() => c.heard(who, "session").at(-1)?.title === "The big one", who.dev.id);
  assert.equal(c.heard(c.home, "session").length, 0, "it isn't shared there");
  const { name, called } = c.core.summary(s);
  assert.deepEqual([name, called], ["The big one", "What the tool calls it"]);
  s.title = "What the tool calls it now";
  assert.deepEqual([title(), c.core.summary(s).called], ["The big one", "What the tool calls it now"]);
  assert.deepEqual(await c.ask(c.ada, "/api/sessions/atlas/name", { name: " \u200b\n" }), { ok: true, title: "What the tool calls it now" });
  assert.equal("name" in c.core.summary(s), false);
  assert.doesNotMatch(fs.readFileSync(onFile("atlas"), "utf8"), /big one/, "the session's own file knows nothing of it");
});

test("the computer's name goes to the phones and into no chat app, and a page that is open hears it", async (t) => {
  const c = start(t), told = [];
  c.core.cloud = { called: (name) => told.push(name) };
  assert.deepEqual(await c.ask(c.ada, "/api/computer", { name: "Studio" }), { ok: true, computer: "Studio" });
  for (const who of [c.ada, c.bo, c.home]) assert.deepEqual(c.heard(who, "computer"), [{ computer: "Studio" }]);
  assert.deepEqual([c.heard(c.sam, "computer"), told, c.heard(c.open("bo", "cloud"), "hello")[0].computer], [[], ["Studio"], "Studio"]);
  assert.deepEqual(await c.ask(c.ada, "/api/computer", { name: "" }), { ok: true, computer: "desk" });
});

test("nobody else may, not late and not from elsewhere, and what isn't a name changes nothing", async (t) => {
  const c = start(t);
  c.share("atlas");
  c.share("borealis", "slack");
  for (const route of ["/api/sessions/atlas/name", "/api/computer"]) {
    for (const [who, conn, said] of [[c.bo, c.bo, "403 manage"], [c.home, c.home, "403 manage"], [c.sam, c.sam, "403 manage"], [c.ada, { id: "gone" }, "409 late"]]) assert.equal(await c.ask(who, route, { name: "Theirs" }, conn), said, `${route} ${who.dev.id}`);
    for (const [name, code] of [[undefined, "400 name"], [null, "400 name"], [7, "400 name"], [["x"], "400 name"], ["x".repeat(61), "400 long"], ["😀".repeat(61), "400 long"]]) assert.equal(await c.ask(c.ada, route, { name }), code, String(name));
  }
  assert.equal(await c.ask(c.ada, "/api/sessions/nothing/name", { name: "x" }), "404 gone");
  assert.deepEqual([c.names.computer, c.names.sessions.size, c.core.computer], ["", 0, "desk"]);
  // On a full disk it stays as it was, and says so.
  await c.ask(c.ada, "/api/computer", { name: "Before" });
  c.names.file = path.join(c.names.file, "nowhere", "names.json");
  assert.deepEqual([await c.ask(c.ada, "/api/computer", { name: "After" }), await c.ask(c.ada, "/api/sessions/atlas/name", { name: "After" }), c.core.computer, c.names.of("atlas")], ["507 room", "507 room", "Before", ""]);
});

test("a name can hold nothing that can't be seen, and 60 characters are 60 characters", () => {
  const esc = String.fromCharCode(27);
  for (const [from, to] of [[`${esc}[31mred${esc}[0m`, "[31mred [0m"], ["a\u202egnp.exe", "a gnp.exe"], ["a\u2066b\u2069", "a b"], ["one\r\ntwo\u2028three\u0000", "one two three"], ["\ufeffx\u{e0041}\u{e0042}", "x"], ["\ud800x", "\ufffdx"], ["😀".repeat(60), "😀".repeat(60)], ["Ünïcode 名前", "Ünïcode 名前"]]) assert.equal(nameFrom(from), to);
});

test("names last: over a restart, and when the session is turned off and shared again. A file that somebody has spoiled does no harm", (t) => {
  const file = path.join(tempDir(), "names.json"), c = start(t, new Names(file)), s = c.share("atlas");
  c.core.nameSession(s, "The big one");
  c.core.nameComputer("Studio");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  c.core.turnOff("atlas");
  assert.equal(c.core.summary(c.share("atlas")).title, "The big one");
  const again = new Names(file);
  assert.deepEqual([again.computer, again.of("atlas"), again.of("constructor")], ["Studio", "The big one", ""]);
  for (const bad of ["", "[]", "7", "{\"computer\":{},\"sessions\":[1]}", "{\"computer\":\"\\u001b[2J\",\"sessions\":{\"a\":7,\"b\":\"x\\u202ey\"}}"]) {
    fs.writeFileSync(file, bad);
    const names = new Names(file);
    assert.doesNotMatch(`${names.computer}${[...names.sessions.values()].join("")}`, /[\p{Cc}\p{Cf}]/u, bad);
  }
  for (let n = 0; n < 510; n++) again.callSession(`s${n}`, `Name ${n}`);
  assert.deepEqual([again.sessions.size, again.of("atlas"), again.of("s509")], [500, "", "Name 509"]);
});

test("every request and every event in the core is on the lists that say what there is", () => {
  const code = ["core.mjs", "guests.mjs"].map((f) => path.join(ROOT, "lib", f)).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const said = new Set([...code.matchAll(/\b(?:c|conn|own|p)\.send\("([a-z]+)"/g), ...code.matchAll(/\bemit\([^"()]*"([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(said.size >= 9);
  assert.deepEqual([...said].filter((e) => !EVENTS.includes(e)), []);
  assert.deepEqual([...code.matchAll(/at === "([A-Z]+ [^"]+)"/g)].map((m) => m[1]).filter((r) => !ROUTES.includes(r)), []);
});

test("in a terminal: the daemon has both, and says them", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  await d.session("atlas-0001");
  const p = await d.phone();
  assert.deepEqual(await d.call("POST", "/local/name", { sid: "atlas-0001", name: "The big one" }), { name: "The big one" });
  assert.deepEqual(await d.call("POST", "/local/name", { computer: true, name: "Studio" }), { name: "Studio" });
  await until(() => p.events.some(({ e, d: x }) => e === "computer" && x.computer === "Studio"));
  const st = await d.call("GET", "/local/status");
  assert.deepEqual([st.computer, st.sessions[0].title, st.sessions[0].called], ["Studio", "The big one", "atlas-0001"]);
  await d.kill();
  await d.up();
  const after = await d.call("GET", "/local/status");
  assert.deepEqual([after.computer, after.sessions[0].title], ["Studio", "The big one"]);
  await assert.rejects(d.call("POST", "/local/name", { sid: "nothing", name: "x" }), /isn't shared/);
  // The command lists them for anybody. Only a person changes one, and a tool's shell is no person's.
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "name", ...args], { encoding: "utf8", env: { ...process.env, SLASH_RC_HOME: d.dir } });
  assert.match(run().stdout, /This computer: Studio\n {2}atlas-00 {2}The big one {2}\(its own title: atlas-0001\)/);
  const no = run("atlas", "Theirs");
  assert.deepEqual([no.status, /a person has to do this/.test(no.stdout), (await d.call("GET", "/local/status")).sessions[0].title], [1, true, "The big one"]);
});
