// A phone that is paired at home and comes through Cloud as well, by "Use it away from home" in slash-rc's iPhone app: what it sees on that way, how it is
// one phone and not two, and who may turn that on. Without a network; relay/test/away.test.mjs goes the whole way.
import { tempDir } from "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Core, SCOPES } from "../lib/core.mjs";
import { CloudPairing } from "../lib/cloud/pairing.mjs";
import { DEFAULTS, P, ensureHome, readSession } from "../lib/paths.mjs";
import { like, pictureId } from "./support/pictures.mjs";

ensureHome();

const HOME = { id: "ada", name: "Ada", via: "lan" }, AWAY = { id: "ada-2", name: "Ada", via: "away", from: "ada" }, WEB = { id: "web", name: "A browser", via: "lan" }, NUMBER = { id: "eve", name: "Eve", via: "cloud" }, CHAT = { id: "sam", name: "Sam", via: "slack", app: "Slack" };
const store = (...all) => ({ all, isOwn: () => false, public: (d) => all.find((x) => x.id === d.id), revoke(id) { const at = this.all.findIndex((d) => d.id === id); return at >= 0 && !!this.all.splice(at, 1); } });
const cloud = { asked: [], ended: [], forPhone: () => ({ state: "on", text: "Fine." }), forget(id) { this.ended.push(id); }, async letIn(phone, how) { this.asked.push([phone, how]); return { code: "a code" }; } };

function start(more) {
  const devices = { lan: { ...store(HOME, WEB), isApp: (id) => id === "ada" }, cloud: store(NUMBER), away: store(AWAY), slack: store(CHAT) };
  const core = new Core({ config: structuredClone(DEFAULTS), devices, ...more });
  return Object.assign(core, { cloud });
}
const stream = (c, dev, more) => { const conn = { id: `c-${dev.id}`, dev, got: [], send(e, d) { this.got.push([e, d]); }, close() { this.closed = true; }, ...more }; c.attach(conn); return conn; };
const heard = (conn, what) => conn.got.filter(([e]) => e === what).map(([, d]) => d);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

test("which sessions a phone sees from away", (t) => {
  const c = start(), sees = (s) => [HOME, NUMBER, CHAT, AWAY].filter((d) => c.sees(d, s)).map((d) => d.via).join(" ");
  t.after(() => { for (const sid of [...c.sessions.keys()]) c.turnOff(sid); });
  const on = (sid, ...scopes) => { for (const k of scopes) c.turnOn({ sid }, k); return c.get(sid); };
  for (const [scopes, who] of [[["lan"], "lan away"], [["cloud"], "cloud away"], [["lan", "cloud"], "lan cloud away"], [["slack"], "slack"], [["slack", "lan"], "lan slack away"]]) assert.equal(sees(on(`sees-${scopes.join("-")}`, ...scopes)), who, scopes.join());
  for (const k of SCOPES) if (!["lan", "cloud"].includes(k)) assert.equal(c.open(on(`only-${k}`, k), "away"), false, `a chat alone is no reason to be there: ${k}`);

  // Turned off for one session, by somebody at the computer. That is kept, and goes when somebody shares it again; a chat isn't that.
  const s = on("one", "lan", "cloud"), kept = () => readSession("one").homeOnly;
  c.turnOff("one", { scope: "cloud" });
  assert.deepEqual([sees(s), kept()], ["lan", true]);
  on("one", "slack");
  assert.deepEqual([sees(s), kept()], ["lan slack", true]);
  on("one", "lan");
  assert.deepEqual([sees(s), kept()], ["lan slack away", undefined]);
  c.turnOff("one", { scope: "cloud" });
  on("one", "cloud");
  assert.deepEqual([sees(s), kept()], ["lan cloud slack away", undefined]);
  // Cloud is turned off for everything: for each session that is the same, also for one that isn't shared through it right now, and it holds as long.
  const all = [s, on("two", "lan"), on("three", "slack")], off = () => all.map(({ sid }) => readSession(sid).homeOnly);
  c.turnAllOff("cloud", "turned off");
  assert.deepEqual([all.map(sees), off()], [["lan slack", "lan", "slack"], [true, true, true]]);
  on("two", "lan");
  on("three", "cloud");
  assert.deepEqual([all.map(sees), off()], [["lan slack", "lan away", "cloud slack away"], [true, undefined, undefined]]);
  c.turnAllOff("slack", "turned off"); // a chat app isn't that
  assert.deepEqual([all.map(sees), off()], [["lan", "lan away", "cloud away"], [true, undefined, undefined]]);
});

test("only slash-rc's iPhone app hears of it, and only at home it can turn it on", async (t) => {
  const c = start(), s = c.turnOn({ sid: "atlas" });
  t.after(() => c.turnOff("atlas"));
  for (const k of ["cloud", "slack"]) c.turnOn({ sid: "atlas" }, k);
  const says = { on: true, mine: true, state: "on", text: "Fine." }, conns = Object.fromEntries([HOME, AWAY, WEB, NUMBER, CHAT].map((d) => [d.id, stream(c, d)]));
  const ask = async (dev, body, conn = conns[dev.id]) => { const r = await c.api(dev, "POST", "/api/cloud", body, conn); return r.body.code && r.status !== 200 ? `${r.status} ${r.body.code}` : r.body; };
  assert.deepEqual(Object.values(conns).map((x) => heard(x, "hello")[0].cloud), [says, says, undefined, undefined, undefined]);
  assert.deepEqual((await c.api(HOME, "GET", "/api/state")).body.cloud, says);
  for (const dev of [WEB, NUMBER, CHAT]) assert.deepEqual([await ask({ ...dev, at: () => "home" }, { on: true }), await ask(dev, { on: false }), JSON.parse(JSON.stringify((await c.api(dev, "GET", "/api/state")).body)).cloud], ["403 app", "403 app", undefined], dev.via);
  for (const [dev, what] of [[HOME, "403 network"], [{ ...HOME, at: () => "" }, "403 network"], [{ ...HOME, at: () => "here" }, "403 network"], [{ ...AWAY, at: () => "home" }, "403 network"]]) assert.equal(await ask(dev, { on: true }), what);
  assert.equal(await ask({ ...HOME, at: () => "home" }, { on: true }, conns.web), "409 late");
  assert.deepEqual(cloud.asked, []);
  assert.deepEqual([await ask({ ...HOME, at: () => "home" }, { on: true, have: "x", pass: "y" }), cloud.asked.map(([phone, { have, pass }]) => [phone, have, pass])], [{ code: "a code" }, [[{ id: "ada", name: "Ada" }, "x", "y"]]]);

  // Off, from away. The answer comes before the connection goes, and a tap that is still on its way is over as well.
  const off = await c.api(AWAY, "POST", "/api/cloud", { on: false }, conns["ada-2"]);
  assert.deepEqual([off, conns["ada-2"].closed, cloud.ended.at(-1)], [{ status: 200, body: { on: false } }, undefined, "ada"]);
  for (let i = 0; i < 500 && !conns["ada-2"].closed; i++) await sleep(5);
  assert.deepEqual([heard(conns["ada-2"], "bye"), conns["ada-2"].closed, heard(conns.ada, "bye"), heard(conns.ada, "cloud")], [[{ why: "off" }], true, [], [{ ...says, on: false, mine: false }]]);
  assert.equal(c.sees(HOME, s), true);
});

test("one phone, two ways: counted once, and nobody notified who is looking on the other", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.UTC(2026, 0, 5) });
  const told = [], push = { notify: ({ phones, here }) => told.push([phones.map((d) => d.id), here.map((d) => d.id)]), forget() {}, reaches: () => false };
  const c = start({ push }), s = c.turnOn({ sid: "atlas" }), want = (x = s) => { told.length = 0; const a = c.ask(x, { ask: "permission", tool: "Bash", input: {} }, 3600); t.mock.timers.tick(11e3); c.settle(x, a, "computer"); return told[0]; };
  t.after(() => { for (const sid of ["atlas", "near"]) c.turnOff(sid); });
  assert.deepEqual(want(), [["ada", "web", "ada-2"], []]);
  const home = stream(c, HOME), away = stream(c, AWAY);
  assert.deepEqual([c.phonesNow(), c.present(HOME), c.present(AWAY), c.present(WEB)], [1, true, true, false]);
  assert.deepEqual(want(), [["web"], ["ada", "ada-2"]]);
  c.detach(home);
  away.seen = Date.now();
  assert.deepEqual([want(), c.phonesNow(), c.reachable(s)], [[["web"], ["ada", "ada-2"]], 1, true]);
  // They look at slash-rc from away, where this session isn't to be seen: that is no looking at it.
  const near = c.turnOn({ sid: "near" });
  c.turnOff("near", { scope: "cloud" });
  away.seen = Date.now();
  assert.deepEqual([want(near), c.reachable(near)], [[["ada", "web"], []], false]);
  away.visible = false;
  away.seen = Date.now();
  assert.deepEqual(want(), [["ada", "web", "ada-2"], []]);
});

test("an answer from away is the same phone's at home, and a picture that was begun on one way goes on over the other", async (t) => {
  const c = start(), s = c.turnOn({ sid: "atlas" }), at = { sid: "atlas", epoch: s.log.epoch };
  t.after(() => c.turnOff("atlas"));
  const a = c.ask(s, { ask: "permission", tool: "Bash", input: {} }, 60);
  assert.equal(c.decide(AWAY, a.id, { ...at, decision: "deny" }).status, 200);
  assert.deepEqual([HOME, AWAY, WEB].map((d) => c.decide(d, a.id, { ...at, decision: "allow" }).body.mine), [true, true, false]);

  const id = pictureId(), bytes = like("image/png", 3000), piece = (dev, n) => c.picture(dev, s, { ...at, id, size: 3000, n, of: 3, data: bytes.subarray(n * 1000, (n + 1) * 1000).toString("base64url") }).body;
  assert.deepEqual([piece(HOME, 0), piece(AWAY, 1), piece(HOME, 2)], [{ id, have: 1, of: 3 }, { id, have: 2, of: 3 }, { id, ready: true }]);
  // It came back with a message that didn't get there. Then the phone doesn't come from away any more: it still has it, at home.
  const dir = path.join(P.pictures, "atlas"), files = () => fs.readdirSync(dir).map((f) => f.slice(id.length));
  assert.equal(c.send(AWAY, s, { ...at, id: "message-with-one", text: "Look", pictures: [id] }).status, 200);
  c.hand(s);
  c.delivered(s, { failed: ["message-with-one"] });
  assert.deepEqual(files(), [".png.new"]);
  c.cut(AWAY);
  assert.deepEqual([files(), s.log.get("message-with-one").by.id], [[".png.new"], "ada"]);
  c.revoke("ada");
  assert.deepEqual(files(), []);
});

test("what waits goes on waiting when that way is turned off, also over a restart; unpaired, nothing of it does", (t) => {
  const c = start(), s = c.turnOn({ sid: "atlas" }), only = c.turnOn({ sid: "cloud-only" }, "cloud"), say = (dev, x, id) => assert.equal(c.send(dev, x, { epoch: x.log.epoch, id, text: "Hello" }).status, 200);
  t.after(() => { for (const sid of ["atlas", "cloud-only"]) c.turnOff(sid); });
  say(AWAY, s, "message-of-ada-1");
  say(NUMBER, only, "message-of-eve-1");
  say(AWAY, only, "message-of-ada-2");
  const states = (x) => [...x.msgs.values()].map((m) => [m.id, m.by, m.via, m.state]), file = (sid) => (readSession(sid).waiting || []).map((m) => [m.id, m.by, m.via]);
  c.cut(AWAY);
  assert.deepEqual([states(s), file("atlas")], [[["message-of-ada-1", "ada", "lan", "queued"]], [["message-of-ada-1", "ada", "lan"]]]);
  assert.deepEqual([states(only), file("cloud-only")], [[["message-of-eve-1", "eve", "cloud", "queued"], ["message-of-ada-2", "ada", "lan", "failed"]], [["message-of-eve-1", "eve", "cloud"]]], "where it isn't shared at home, nobody would see it go");
  const home = stream(c, HOME);
  assert.deepEqual(heard(home, "gone").map((d) => [d.sid, d.late, d.left.map((m) => m.id), d.maybe]), [["cloud-only", true, ["message-of-ada-2"], []]]);
  c.revoke("ada");
  assert.deepEqual([states(s), heard(home, "bye")], [[], [{ why: "revoked" }]]);
});

test("a code that has been ended lets nobody in, whatever arrives after that", async () => {
  // The phone's last word before it is let in, and the end of the code, in the same moment.
  const added = [], p = new CloudPairing({ minutes: 1, computer: "desk", version: "1", known: { id: "ada", name: "Ada" }, add: (x) => { added.push(x); return { id: "x", name: x.name, psk: "k" }; }, remove() {}, onEnd() {} });
  p.end("replaced");
  const line = { over: false, sent: [], async next() { throw new Error("nothing"); }, send(f) { this.sent.push(f); }, close() { this.over = true; } };
  await p.serve(line, { relay: "relay.example.invalid", room: "r" }, {});
  assert.deepEqual([line.over, line.sent, added, (await p.confirm("123456")).ok], [true, [], [], false]);
  assert.ok(tempDir());
});
