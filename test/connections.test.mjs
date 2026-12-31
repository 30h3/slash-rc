// Everything that is connected to this computer, as phones see it, and what one of them can end or open there: who may, what each is told, and everything
// that no phone can do. The core and the real bridge to a chat app that isn't one; relay/test/connections.test.mjs goes the whole way.
import { HOME, tempDir } from "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { noRoom } from "../lib/auth.mjs";
import { Chats } from "../lib/chat/index.mjs";
import { CloudPairing } from "../lib/cloud/pairing.mjs";
import { Core } from "../lib/core.mjs";
import { call } from "../lib/local.mjs";
import { createLocalServer } from "../lib/localapi.mjs";
import { DEFAULTS, ensureHome, onFile, readSession } from "../lib/paths.mjs";
import { EVE, FakeChat, FakeHub } from "./support/chat.mjs";
import { sleep, until } from "./support/daemon.mjs";

ensureHome();

const seen = (id, name, lastSeen, more) => ({ id, name, created: "2026-01-01T10:00:00.000Z", lastSeen, ...more });
// At home: slash-rc's iPhone app with "Use it away from home" on, the same app without it, and a browser. Then two that came with a number, through Cloud. The
// first and these two are the person's own, as somebody has said by typing their numbers. The last one was let in by a version that knew no such thing.
const PHONE = seen("ada-home", "Ada's iPhone", "2026-01-02T10:00:00.000Z", { own: true }), PLAIN = seen("bo-home", "Bo's iPhone", null), PAGE = seen("page-home", "Kitchen browser", "2026-01-03T10:00:00.000Z");
const AWAY = seen("ada-away", "Ada's iPhone", "2026-01-04T10:00:00.000Z", { from: "ada-home" }), TABLET = seen("tab-cloud", "Tablet", null, { own: true }), LAPTOP = seen("lap-cloud", "Laptop", "2026-01-05T10:00:00.000Z", { own: true });
const OLDER = seen("zoe-cloud", "Zoe's phone", "2026-01-06T10:00:00.000Z");
const SAM = { id: "U0SAM", team: "T0EXAMPLE", name: "Sam", place: { channel: "D0SAM" } }, KEYS = { token: "not-a-real-key", bot: "B0EXAMPLE", team: "T0EXAMPLE", url: "https://chat.example.org/bot" };

// Like the ones in lib/: whoever is taken off may do nothing from then on, and with `full` that can't be written down. That a phone is one's own they keep to
// themselves.
function store(...all) {
  const list = all.map((d) => ({ ...d })), get = (id) => list.find((d) => d.id === id), shown = ({ own, ...d }) => d;
  return {
    get all() { return list.map(shown); },
    public: (d) => get(d.id) && shown(get(d.id)),
    get,
    revoke(id) { const at = list.findIndex((d) => d.id === id); if (at < 0) return false; list.splice(at, 1); return this.full ? "unwritten" : true; },
    isOwn: (id) => get(id)?.own === true,
    setOwn(id) { if (this.full) throw noRoom(); get(id).own = true; },
    add(d) { list.push({ ...d }); },
  };
}

async function start(t, { slack = true, hub = false } = {}) {
  const config = structuredClone(DEFAULTS), dir = tempDir(), lines = [], log = (l) => lines.push(l);
  const chats = new Chats({ config, computer: "desk", log, folder: dir, get: async (id) => ({ Service: id === "hub" ? FakeHub : FakeChat }) });
  const lan = Object.assign(store(PHONE, PLAIN, PAGE), { isApp: (id) => id === PHONE.id || id === PLAIN.id });
  const core = new Core({ config, version: "9.9.9", computer: "desk", log, devices: { lan, cloud: store(TABLET, LAPTOP, OLDER), away: store(AWAY), ...chats.devices } });
  core.cloud = { forPhone: () => ({ state: "on", text: "Fine." }), forget() {}, has: () => false, atDoor: async () => null };
  await chats.use(core);
  if (slack) await chats.setUp("slack", hub ? { ...KEYS, hub: "https://hub.example.org", key: "not-a-real-key-either" } : KEYS);
  t.after(() => { chats.stop(); for (const sid of [...core.sessions.keys()]) core.turnOff(sid); });

  const at = () => "home", devs = { home: { ...PHONE, via: "lan", at }, plain: { ...PLAIN, via: "lan", at }, page: { ...PAGE, via: "lan", at }, away: { ...AWAY, via: "away" }, tablet: { ...TABLET, via: "cloud" }, laptop: { ...LAPTOP, via: "cloud" }, older: { ...OLDER, via: "cloud" } };
  const conns = {}, c = { core, chats, dir, lines, devs, conns, people: chats.devices.slack };
  c.open = (who, dev = devs[who]) => { const conn = { id: `c-${who}-${Math.random()}`, dev, got: [], send(e, d) { this.got.push([e, d, performance.now()]); }, close() { this.closed = true; core.detach(this); } }; core.attach(conn); return (conns[who] = conn); };
  for (const who of Object.keys(devs)) c.open(who);
  // As the transports do it: at home the phone names its stream, through Cloud the connection is the one that the request came on.
  c.ask = async (who, method, route, body = {}, conn = conns[who]) => core.api(devs[who], method, route, devs[who].via === "lan" ? { ...body, stream: conn?.id } : body, devs[who].via === "lan" ? null : conn || { id: "none" });
  c.list = async (who) => (await c.ask(who, "GET", "/api/connections")).body;
  c.heard = (who, what = "connections") => conns[who].got.filter(([e]) => e === what).map(([, d]) => d);
  c.share = (sid, ...scopes) => { for (const k of scopes) core.turnOn({ sid, title: `The ${sid} title`, cwd: `/work/${sid}-folder`, harness: { id: "example", app: "Example Tool", who: "Example" } }, k); return core.get(sid); };
  c.places = (sid) => { const s = core.sessions.get(sid); return s ? Object.keys(s.scopes).filter((k) => s.scopes[k]).join(" ") : "off"; };
  return c;
}
const said = (r) => (r.status === 200 ? r.body : `${r.status} ${r.body.code}`);
const one = (c, id) => c.core.phones.find((p) => p.id === id), may = (c) => Object.keys(c.devs).filter((who) => c.core.manages(c.devs[who])).join(" ");
const MAY = ["home", "away", "tablet", "laptop"], MAY_NOT = ["plain", "page", "older"];
const CHANGES = [["DELETE", "/api/devices/page-home", {}], ["POST", "/api/devices", { name: "One of theirs" }], ["POST", "/api/sessions/atlas/places", { place: "phones", on: false }], ["POST", "/api/sessions/atlas/places", { place: "slack", on: false }], ["POST", "/api/sessions/atlas/places", { place: "slack", on: true }], ["POST", "/api/chats/slack", { on: false }]];
// All that these could change, to see that they haven't.
const all = (c) => JSON.stringify([c.places("atlas"), Object.values(c.core.devices).map((d) => d.all.map((x) => x.id)), Object.keys(c.chats.open), readSession("atlas")?.scopes]);

test("who may manage: one's own phone that comes from anywhere, and one's own iPhone app at home that can. Nobody else, and nobody who was removed a moment ago", async (t) => {
  const c = await start(t), { core, devs } = c;
  c.people.add(SAM);
  c.share("atlas", "lan", "cloud", "slack");
  for (const who of MAY) assert.deepEqual([core.manages(devs[who]), (await c.list(who)).all], [true, true], who);
  for (const who of MAY_NOT) assert.deepEqual([core.manages(devs[who]), (await c.list(who)).all], [false, false], who);
  const sam = { ...c.people.all[0], via: "slack", app: "Slack" };
  for (const dev of [sam, { ...devs.tablet, via: "slack" }, { ...devs.tablet, via: "lan" }, { ...devs.page, via: "cloud" }, { ...devs.home, id: "nobody" }]) assert.equal(core.manages(dev), false, JSON.stringify(dev));
  assert.equal(said(await core.api(sam, "GET", "/api/connections", {})), "403 unpaired", "somebody in a chat app isn't a phone");

  // Not by what a phone says about itself, and not without Cloud.
  const before = all(c);
  for (const who of MAY_NOT) for (const [method, route, body] of CHANGES) assert.equal(said(await c.ask(who, method, route, { ...body, all: true, own: true, app: "ios", from: PHONE.id, via: "cloud" })), "403 manage", `${who} ${route}`);
  for (const [method, route, body] of CHANGES) assert.equal(said(await core.api(sam, method, route, body, { id: "x" })), "403 manage");
  const { cloud } = core;
  core.cloud = null;
  assert.equal(core.manages(devs.home), false);
  core.cloud = cloud;
  assert.equal(all(c), before);

  // Turned off a moment ago, or removed: what is still on its way from it does nothing, on a connection that hasn't closed yet either.
  for (const [who, end] of [["home", () => core.cut(AWAY)], ["tablet", () => core.devices.cloud.revoke(TABLET.id)], ["laptop", () => core.revoke(LAPTOP.id)]]) {
    const conn = c.conns[who];
    end();
    core.conns.set(conn.id, conn);
    const then = all(c);
    for (const [method, route, body] of CHANGES) assert.equal(said(await c.ask(who, method, route, body, conn)), "403 manage", `${who} ${route}`);
    assert.equal(all(c), then);
    core.conns.delete(conn.id);
  }
  assert.deepEqual([said(await c.ask("tablet", "GET", "/api/connections")), (await c.list("home")).all], ["403 unpaired", false], "the one at home is a phone like the others there now");
});

test("one that isn't known to be the person's own gets what a phone from Cloud always got: the phones that come in as it does and its sessions, and not a word about the rest", async (t) => {
  const c = await start(t), { core } = c;
  c.people.add(SAM);
  for (const [sid, ...scopes] of [["atlas", "lan", "cloud", "slack"], ["borealis", "lan", "slack"], ["cirrus", "slack"], ["dorado", "lan"]]) c.share(sid, ...scopes);
  core.detach(c.conns.laptop);
  const got = await c.list("older"), phone = ({ id, name, created, lastSeen }, more) => ({ id, name, created, lastSeen, here: true, me: false, ways: ["cloud"], ...more });
  assert.deepEqual(got, {
    all: false, computer: "desk", version: "9.9.9", phones: [phone(TABLET), phone(LAPTOP, { here: false }), phone(OLDER, { me: true })],
    sessions: [{ sid: "atlas", title: "The atlas title", cwd: "/work/atlas-folder", sees: true, places: ["cloud"] }],
  });
  assert.doesNotMatch(JSON.stringify(got), /home|slack|Sam|Ada|Bo's|Kitchen|borealis|cirrus|dorado|own/);
  // An iPhone at home that came through Cloud as well by a tap: what the phones there see, and what it has of its own.
  delete core.devices.lan.get(PHONE.id).own;
  assert.deepEqual([(await c.list("home")).phones.map((p) => [p.name, p.ways]), (await c.list("home")).sessions.map((s) => [s.sid, s.places])], [[["Ada's iPhone", ["home"]], ["Bo's iPhone", ["home"]], ["Kitchen browser", ["home"]]], [["atlas", ["home"]], ["borealis", ["home"]], ["dorado", ["home"]]]]);
  const away = await c.list("away");
  assert.deepEqual([away.all, away.phones.map((p) => [p.id, p.me, p.ways]), away.sessions.map((s) => [s.sid, s.places])], [false, [[PHONE.id, true, ["home", "cloud"]]], [["atlas", ["home", "cloud"]], ["borealis", ["home"]], ["dorado", ["home"]]]]);
  assert.doesNotMatch(JSON.stringify([away, await c.list("home")]), /slack|Sam|Tablet|Laptop|cirrus|own|others/);
});

test("that a phone is the person's own, no phone says of itself, and none of another one that is in already. Only `true` in the store counts", async (t) => {
  const c = await start(t), { core, devs } = c, owns = () => core.phones.filter((p) => p.own).map((p) => p.name).join(", ");
  assert.deepEqual([owns(), may(c)], ["Ada's iPhone, Tablet, Laptop", "home away tablet laptop"]);
  // As it may be written in a file, or was before there was such a word. Of a phone with two ways what counts is kept with its pairing at home.
  const { lan, cloud, away } = core.devices;
  for (const own of [undefined, null, false, 1, "true", {}, []]) {
    for (const x of [cloud.get(TABLET.id), lan.get(PHONE.id)]) x.own = own;
    away.get(AWAY.id).own = true; // as if a tap had written that after all
    assert.deepEqual([core.manages(devs.tablet), core.manages(devs.home), core.manages(devs.away), owns()], [false, false, false, "Laptop"], String(own));
  }
  for (const x of [cloud.get(TABLET.id), lan.get(PHONE.id)]) x.own = true;
  delete away.get(AWAY.id).own;

  // With whatever it sends, and wherever. Asking for a number is not saying it, and gives nobody the number of another one.
  const words = { own: true, all: true, name: "x", phone: OLDER.id, id: OLDER.id, on: true, have: "x", number: "123456", code: "123456", by: OLDER.id, from: PHONE.id }, tried = [], asked = [];
  core.cloud.letIn = async (who) => { tried.push(who); return { on: true }; };
  core.cloud.another = async ({ still, ...what }) => { asked.push(what); return { code: "", expires: 0 }; };
  for (const who of Object.keys(devs)) for (const method of ["POST", "PUT", "PATCH", "DELETE", "GET"]) for (const route of [`/api/devices/${OLDER.id}`, `/api/devices/${OLDER.id}/own`, "/api/devices", "/api/connections", "/api/own", "/api/own/123456", "/api/confirm"]) {
    if (method !== "DELETE" || route !== `/api/devices/${OLDER.id}` || !core.manages(devs[who])) await c.ask(who, method, route, words);
  }
  assert.deepEqual([owns(), may(c), one(c, OLDER.id).own], ["Ada's iPhone, Tablet, Laptop", "home away tablet laptop", false]);
  assert.deepEqual(asked, [PHONE.id, PHONE.id, TABLET.id, LAPTOP.id].map((by) => ({ name: "x", by })), "for a new one, and in its own name");
});

test("“Manage … from this phone”: a phone that comes through Cloud gets a number for itself, and once that is typed here it is the person's own, at once and for good", async (t) => {
  const c = await start(t), { core, devs } = c, { numbers } = core, get = async (who, conn) => said(await c.ask(who, "POST", "/api/own", {}, conn)), news = (who) => c.heard(who).length;
  c.people.add(SAM);
  c.share("atlas", "lan", "cloud");
  for (const who of ["older", "tablet", "away"]) await c.list(who);

  // Not a phone at home that has no other way, not somebody in a chat app, and nobody who was removed.
  for (const who of ["plain", "page"]) assert.equal(await get(who), "403 manage", who);
  assert.match((await c.ask("page", "POST", "/api/own")).body.error, /^Only a phone that comes through slash-rc Cloud can do that\. Type \/slash-rc cloud on your computer\.$/);
  assert.equal(said(await core.api({ ...c.people.all[0], via: "slack" }, "POST", "/api/own", {}, { id: "x" })), "403 manage");
  // Nor late, or on somebody else's connection. One that manages already has no use for it.
  for (const conn of [c.conns.tablet, null, { id: "constructor" }]) assert.equal(await get("older", conn), "409 late");
  assert.deepEqual([await get("tablet"), numbers.all.size], [{ own: true }, 0]);

  const first = await get("older"), { number, expires } = await get("older");
  assert.match(number, /^\d{6}$/);
  assert.ok(Math.abs(expires - Date.now() - 10 * 60e3) < 1000);
  assert.deepEqual([numbers.all.size, numbers.has(first.number), one(c, OLDER.id).own, may(c)], [1, first.number === number, false, "home away tablet laptop"], "asking changes nothing, and a new number takes the place of the one before");
  // The phone hears whether its number is good, and nobody else that there is one.
  assert.equal((await c.list("older")).waits, true);
  assert.doesNotMatch(JSON.stringify([await c.list("older"), await c.list("tablet"), await c.list("away"), ...Object.values(c.conns).map((x) => x.got), c.lines]), new RegExp(number), "the number is told once, to that phone");
  assert.doesNotMatch(JSON.stringify([await c.list("tablet"), await c.list("page")]), /waits/);

  // Typed, it counts at once, on the connection that is there.
  const had = news("tablet"), { ok, message } = numbers.confirm(number);
  assert.deepEqual([ok, message.split(".")[0], one(c, OLDER.id).own, may(c), (await c.list("older")).all, (await c.list("older")).waits], [true, "Zoe's phone counts as your own phone now: it can see and steer what you share, allow commands, which run as you, and see, open and end everything else that is connected to this computer", true, "home away tablet laptop older", true, undefined]);
  assert.deepEqual(c.heard("older", "manages").map(({ letin, ...x }) => [x, letin.length]), [[{ on: true, orders: [] }, 0]], "with what a new `hello` would have, and nobody else hears it");
  for (const who of ["home", "tablet", "away", "plain", "page"]) assert.deepEqual(c.heard(who, "manages"), [], who);
  await until(() => news("older") && news("tablet") > had, "the news to get to them");
  assert.deepEqual(await Promise.all(CHANGES.slice(3).map(async (change) => said(await c.ask("older", ...change)))), Array(3).fill({ ok: true, unwritten: false }));
  assert.deepEqual([c.lines.filter((l) => /number|own/.test(l)), /Zoe|Tablet/.test(c.lines.join())], [["a phone waits for its number", "a phone waits for its number", "a phone is the person's own now"], false]);
});

test("its number ends when the phone is removed or its way is turned off, and after three wrong ones. It hears that, and that it can't be written down changes nothing", async (t) => {
  const c = await start(t), { core } = c, { numbers } = core, get = async (who) => (await c.ask(who, "POST", "/api/own")).body.number, news = (who) => c.heard(who).length, wrong = () => ["000000", "000001"].find((x) => !numbers.has(x));
  core.devices.cloud.full = true;
  let number = await get("older");
  assert.throws(() => numbers.confirm(number), { status: 507, code: "room" });
  assert.deepEqual([one(c, OLDER.id).own, core.manages(c.devs.older), (await c.list("older")).waits], [false, false, true]);
  core.devices.cloud.full = false;
  await c.list("page");
  assert.equal(news("older"), 0);
  for (let i = 0; i < 3; i++) numbers.confirm(wrong());
  await until(() => news("older"), "it to hear that");
  assert.equal(news("page"), 0, "nobody else does who may not manage");
  assert.deepEqual([(await c.list("older")).waits, numbers.confirm(number).ok, may(c)], [undefined, false, "home away tablet laptop"]);

  number = await get("older");
  core.revoke(OLDER.id);
  assert.deepEqual([numbers.has(number), numbers.confirm(number).ok], [false, false]);
  // An iPhone, by either of its ids, and by turning off its way in.
  delete core.devices.lan.get(PHONE.id).own;
  number = await get("home");
  assert.deepEqual([(await c.list("away")).waits, (await c.list("home")).waits], [true, true], "one phone, whichever way it comes");
  core.cut(AWAY);
  assert.deepEqual([numbers.has(number), await get("home")], [false, undefined]);
  core.devices.away.add(AWAY);
  number = await get("home");
  core.revoke(AWAY.id);
  assert.equal(numbers.has(number), false);
});

test("no number is the same as one that somebody waits with who is just being let in", async (t) => {
  const c = await start(t), { core, chats } = c, asked = [], [number] = await (async () => { chats.open.slack.pair("/slash-rc"); return FakeChat.last.write({ id: "U0NEW", team: "T0EXAMPLE", name: "New" }, "hi"); })(), theirs = /confirm (\d{6})/.exec(number)[1];
  core.cloud.has = (n) => { asked.push(n); return asked.length < 3; };
  const dice = [7, 8, Number(theirs), 9], { default: crypto } = await import("node:crypto");
  t.mock.method(crypto, "randomInt", () => dice.shift());
  assert.deepEqual([(await c.ask("older", "POST", "/api/own")).body.number, asked, dice], ["000009", ["000007", "000008", theirs, "000009"], []]);
});

test("while somebody is being let in, the number says who is meant, and it is no wrong one for the others. A wrong one counts for each", async (t) => {
  const c = await start(t), { core, chats } = c, { numbers, cloud } = core, chat = chats.open.slack, sock = path.join(HOME, "numbers.sock"), type = (code) => call("POST", "/local/confirm", { code }, { sock });
  const server = createLocalServer({ core, config: core.config, version: "9.9.9", devices: core.devices, chats, cloud });
  await new Promise((r) => { server.listen(sock, r); });
  t.after(() => server.close());
  const theirs = async (name) => { chat.pair("/slash-rc"); return /confirm (\d{6})/.exec((await FakeChat.last.write({ id: `U0${name}`, team: "T0EXAMPLE", name }, "hi"))[0])[1]; }, hers = async () => (await c.ask("older", "POST", "/api/own")).body.number;
  // A new phone has scanned a code, and shows the number that both ends have worked out.
  const scanned = (number) => { const p = new CloudPairing({ minutes: 1, command: "/slash-rc", computer: "desk", version: "1", add: (x) => ({ ...x, id: "new-cloud", psk: "k", created: "" }), remove() {}, onEnd() { if (cloud.pairing === p) cloud.pairing = null; } }); cloud.pairing = Object.assign(p, { phone: { key: "k", name: "New phone" }, number, say() { p.arrived("new-cloud"); } }); return p; };
  Object.assign(cloud, { has: (n) => cloud.pairing?.number === n, confirm: (n) => cloud.pairing.confirm(n) });
  assert.deepEqual(await type("123456"), { ok: false, message: "Nobody is waiting to be let in. Start pairing again, or ask for a new number on your phone." });

  let phone = scanned("123456"), person = await theirs("New"), own = await hers();
  assert.equal((await type(own)).message.split(" counts")[0], "Zoe's phone");
  assert.deepEqual([phone.wrong, chat.pairing.wrong, one(c, OLDER.id).own], [0, 0, true]);
  assert.match((await type(person)).message, /^Paired: New in Slack\. /);
  assert.deepEqual([phone.wrong, chat.pairing], [0, null]);
  assert.match((await type("123 456")).message, /^Paired: New phone\. It can now see and steer what you share, /);
  assert.equal(cloud.pairing, null);

  // Of two that have the same number it is the one who is being let in: the other one can ask again.
  delete core.devices.cloud.get(OLDER.id).own;
  own = await hers();
  phone = scanned(own);
  assert.match((await type(own)).message, /^Paired: New phone\. /);
  assert.deepEqual([one(c, OLDER.id).own, numbers.has(own)], [false, true]);

  // While there is a code that nobody has scanned yet, whoever mistypes a number hears about the number, not about the code.
  scanned("123456").phone = null;
  assert.match((await type(own === "000000" ? "000001" : "000000")).message, /^That isn't the number .* 2 tries are left\.$/);

  own = await hers();
  phone = scanned("123456");
  person = await theirs("Newer");
  const wrong = ["000000", "000001", "000002"].find((x) => ![own, person].includes(x));
  assert.match((await type(wrong)).message, /^That isn't the number .* 2 tries are left\.$/);
  assert.deepEqual([phone.wrong, chat.pairing.wrong, [...numbers.all.values()].map((a) => a.wrong)], [1, 1, [1]]);
  for (const text of ["yes", "no"]) assert.equal((await type(text)).message, "First type the 6-digit number.");
  for (let i = 0; i < 2; i++) await type(wrong);
  assert.deepEqual([phone.over, chat.pairing, numbers.good.length], ["tries", null, 0]);
});

test("the tap at home makes no phone the person's own, whatever comes with it. Its number does, and that stays with that way off and on", async (t) => {
  const c = await start(t), { core, devs } = c, { away, lan } = core.devices, asked = [], may = () => ["home", "away", "plain"].filter((who) => core.manages(devs[who])).join(" ");
  const tap = async (who, body) => { await core.api({ ...devs[who], at: () => "home" }, "POST", "/api/cloud", { ...body, on: true, stream: c.conns[who].id }, null); return asked.at(-1); }, comesIn = (from) => away.add({ ...AWAY, id: `${from}-again`, from });
  core.cloud.letIn = async (who) => { asked.push(who); return { code: "x" }; };
  for (const body of [{}, { own: true }, { own: "true" }]) assert.deepEqual(await tap("plain", body), { id: PLAIN.id, name: PLAIN.name }, JSON.stringify(body));
  comesIn(PLAIN.id);
  assert.deepEqual([one(c, PLAIN.id).ways, one(c, PLAIN.id).own, lan.isOwn(PLAIN.id), may()], [["home", "cloud"], false, false, "home away"]);
  // At home it gets its number only from there: a command on the computer could have that phone's key.
  for (const at of ["", "here", undefined]) {
    devs.plain.at = () => at;
    assert.equal(said(await c.ask("plain", "POST", "/api/own")), "403 network", at);
  }
  devs.plain.at = () => "home";
  assert.equal(core.numbers.confirm((await c.ask("plain", "POST", "/api/own")).body.number).ok, true);
  assert.deepEqual([lan.isOwn(PLAIN.id), away.isOwn(`${PLAIN.id}-again`), may()], [true, false, "home away plain"], "it is kept with its pairing at home");
  // Both turn "Use it away from home" off and on.
  for (const id of [AWAY.id, `${PLAIN.id}-again`]) core.cut(away.get(id));
  assert.deepEqual([one(c, PLAIN.id).ways, one(c, PLAIN.id).own, may()], [["home"], true, ""], "at home only it may nothing more than the others there");
  for (const id of [PHONE.id, PLAIN.id]) comesIn(id);
  assert.equal(may(), "home plain");
  // The app that is open at home hears each time what it may, once.
  for (let i = 0; i < 2; i++) core.relist();
  assert.deepEqual(["home", "plain"].map((who) => c.heard(who, "manages").map((x) => x.on)), [[false, true], [true, false, true]]);
  assert.deepEqual(Object.keys(c.heard("home", "manages")[0]), ["on"]);
});

test("late, or on somebody else's connection: nothing is changed, and that is said", async (t) => {
  const c = await start(t), { core } = c;
  c.people.add(SAM);
  c.share("atlas", "lan", "cloud");
  const before = all(c);
  for (const who of MAY) {
    const old = c.conns[who], other = c.conns[who === "tablet" ? "laptop" : "tablet"];
    core.detach(old);
    for (const conn of [old, other, null, { id: "constructor" }]) for (const [method, route, body] of CHANGES) assert.equal(said(await c.ask(who, method, route, body, conn)), "409 late", `${who} ${route}`);
    assert.match((await c.ask(who, ...CHANGES[0], old)).body.error, /too late, so nothing was changed/);
    assert.equal(all(c), before, who);
    assert.equal((await c.ask(who, "GET", "/api/connections", {}, old)).status, 200, "looking is always all right");
    c.open(who);
  }
});

test("on its way at home a phone changes something only from there. A VPN isn't that, nor is anything on the computer itself, or a container, that has the phone's key", async (t) => {
  const c = await start(t), { home, away } = c.devs;
  c.people.add(SAM);
  c.share("atlas", "lan", "cloud", "slack");
  const before = all(c);
  for (const at of [() => "", () => "here", () => undefined, () => true, undefined]) {
    home.at = at;
    for (const [method, route, body] of CHANGES) assert.equal(said(await c.ask("home", method, route, { ...body, at: "home" })), "403 network", `${at?.()} ${route}`);
    assert.equal((await c.list("home")).all, true, "it reads what it could read in the phone's own files");
  }
  assert.equal(all(c), before);
  // Through Cloud it is the phone, wherever that is: its key for that is in no file here.
  for (const at of [() => "", undefined]) assert.deepEqual([(away.at = at)?.(), said(await c.ask("away", "POST", "/api/sessions/atlas/places", { place: "slack", on: true }))], [at?.(), { ok: true, unwritten: false }]);
  home.at = () => "home";
  assert.deepEqual(said(await c.ask("home", "POST", "/api/chats/slack", { on: false })), { ok: true, unwritten: false });
});

test("what a phone at home gets is what it could always see: the phones there, and its own sessions", async (t) => {
  const c = await start(t);
  c.people.add(SAM);
  c.share("atlas", "lan", "cloud", "slack");
  c.share("borealis", "cloud", "slack");
  c.share("cirrus", "slack");
  c.core.detach(c.conns.home); // that iPhone is somewhere else right now, and nobody at home is told
  const got = await c.list("page");
  assert.deepEqual(got, {
    all: false, computer: "desk", version: "9.9.9",
    phones: [
      { id: PHONE.id, name: PHONE.name, created: PHONE.created, lastSeen: PHONE.lastSeen, here: false, me: false, ways: ["home"] },
      { id: PLAIN.id, name: PLAIN.name, created: PLAIN.created, lastSeen: null, here: true, me: false, ways: ["home"] },
      { id: PAGE.id, name: PAGE.name, created: PAGE.created, lastSeen: PAGE.lastSeen, here: true, me: true, ways: ["home"] },
    ],
    sessions: [{ sid: "atlas", title: "The atlas title", cwd: "/work/atlas-folder", sees: true, places: ["home"] }],
  });
  assert.doesNotMatch(JSON.stringify(got), /slack|cloud|Sam|Tablet|Laptop|borealis|cirrus|2026-01-04/i);
  assert.deepEqual((await c.list("plain")).phones.map((p) => [p.id, p.me]), [[PHONE.id, false], [PLAIN.id, true], [PAGE.id, false]]);
});

test("one that may manage gets the phones, one entry each, the chat apps and where each session is open", async (t) => {
  const c = await start(t), sam = c.people.add(SAM);
  for (const [sid, ...scopes] of [["atlas", "lan", "slack"], ["borealis", "cloud"], ["cirrus", "slack"]]) c.share(sid, ...scopes);
  await until(() => c.chats.open.slack.state === "on", "the connection");
  for (const who of ["plain", "laptop"]) c.core.detach(c.conns[who]);
  const got = await c.list("tablet"), phone = (d, more) => ({ id: d.id, name: d.name, created: d.created, lastSeen: d.lastSeen, here: true, me: false, ways: ["home"], own: false, ...more });
  assert.deepEqual(got.phones, [
    phone(PHONE, { lastSeen: AWAY.lastSeen, ways: ["home", "cloud"], own: true }), phone(PLAIN, { here: false }), phone(PAGE),
    phone(TABLET, { me: true, ways: ["cloud"], own: true }), phone(LAPTOP, { here: false, ways: ["cloud"], own: true }), phone(OLDER, { ways: ["cloud"] }),
  ]);
  assert.deepEqual(got.chats, [{ id: "slack", name: "Slack", state: "on", readers: "Slack and whoever runs your workspace", people: [{ id: sam.id, name: "Sam", lastSeen: null }] }]);
  assert.doesNotMatch(JSON.stringify(got), /U0SAM|T0EXAMPLE|D0SAM|B0EXAMPLE|not-a-real-key|chat\.example\.org|workspace\)|ada-away/, "no key, no token, no address, no channel and nobody's id there");
  // The two ways of one phone are one, by the id that it has at home, and it is itself on both.
  for (const who of ["home", "away"]) assert.deepEqual((await c.list(who)).phones.filter((p) => p.me).map((p) => [p.id, p.ways]), [[PHONE.id, ["home", "cloud"]]], who);
  // It is here if it is on either way.
  c.core.detach(c.conns.home);
  assert.equal((await c.list("tablet")).phones[0].here, true);
  c.core.detach(c.conns.away);
  assert.equal((await c.list("tablet")).phones[0].here, false);
});

test("how a chat's connection stands is one word, without what the chat app said about it", async (t) => {
  const c = await start(t, { hub: true }), chat = c.chats.open.slack, slack = async () => (await c.list("away")).chats[0];
  assert.deepEqual(await slack(), { id: "slack", name: "Slack", state: "off", readers: "Slack and whoever runs your workspace, and whoever runs your company's hub", people: [] });
  c.people.add(SAM);
  c.share("atlas", "slack");
  await until(() => chat.state === "on", "the connection");
  chat.became("refused", "The hub at https://hub.example.org doesn't know #general any more.");
  assert.deepEqual([(await slack()).state, /hub\.example|general/.test(JSON.stringify(await c.list("away")))], ["refused", false]);
  assert.deepEqual((await (await start(t, { slack: false })).list("away")).chats, []);
});

test("the promise to those at home: what is shared there alone is only counted for a phone that isn't, whichever way it comes", async (t) => {
  const c = await start(t);
  c.people.add(SAM);
  for (const [sid, ...scopes] of [["atlas", "lan"], ["borealis", "lan", "slack"], ["cirrus", "lan", "cloud"], ["dorado", "lan", "cloud"], ["eridanus", "cloud"]]) c.share(sid, ...scopes);
  c.core.turnOff("dorado", { scope: "cloud" }); // taken out of Cloud by somebody at the computer
  const full = (sid, ...places) => ({ sid, title: `The ${sid} title`, cwd: `/work/${sid}-folder`, sees: true, places }), called = (sid, ...places) => ({ sid, title: `The ${sid} title`, sees: false, places });

  const tablet = await c.list("tablet");
  assert.deepEqual([tablet.sessions, tablet.others], [[called("borealis", "home", "slack"), full("cirrus", "home", "cloud"), full("eridanus", "cloud")], 2]);
  assert.doesNotMatch(JSON.stringify(tablet), /atlas|dorado|borealis-folder/, "no name, no folder and no id. In a chat app the title is out already");
  const away = await c.list("away"); // which sees what is shared at home, but not the one that was taken out
  assert.deepEqual([away.sessions, away.others], [[full("atlas", "home"), full("borealis", "home", "slack"), full("cirrus", "home", "cloud"), full("eridanus", "cloud")], 1]);
  assert.doesNotMatch(JSON.stringify(away), /dorado/);
  const home = await c.list("home");
  assert.deepEqual([home.sessions, home.others], [[full("atlas", "home"), full("borealis", "home", "slack"), full("cirrus", "home", "cloud"), full("dorado", "home"), called("eridanus", "cloud")], 0]);

  // Asking for one of those is asking for one that isn't there: the same answer, to the letter, and nothing happens.
  const nothing = await c.ask("tablet", "POST", "/api/sessions/no-such-session/places", { place: "phones", on: false });
  assert.equal(said(nothing), "404 gone");
  for (const [who, sid] of [["tablet", "atlas"], ["tablet", "dorado"], ["away", "dorado"]]) for (const place of ["phones", "slack", "teams", "x"]) for (const on of [true, false, 1]) assert.deepEqual(await c.ask(who, "POST", `/api/sessions/${sid}/places`, { place, on }), nothing, `${who} ${sid} ${place} ${on}`);
  assert.deepEqual(["atlas", "dorado"].map(c.places), ["lan", "lan"]);

  // One that was closed can still be read for a day, and says so.
  const s = c.core.get("atlas");
  Object.assign(s, { over: { at: Date.now(), why: "x", words: "It was closed." } });
  assert.deepEqual([(await c.list("away")).sessions[0], (await c.list("tablet")).others], [{ ...full("atlas", "home"), over: true }, 2]);
});

test("another phone is removed, with both its ways; never the one that asks, and nobody in a chat app", async (t) => {
  const c = await start(t), { core } = c, sam = c.people.add(SAM), remove = async (who, id) => said(await c.ask(who, "DELETE", `/api/devices/${id}`)), left = () => ["lan", "away", "cloud", "slack"].map((k) => core.devices[k].all.map((d) => d.id).join(" "));
  const before = left();
  for (const [who, id] of [["tablet", TABLET.id], ["home", PHONE.id], ["home", AWAY.id], ["away", AWAY.id], ["away", PHONE.id]]) assert.equal(await remove(who, id), "409 self", `${who} ${id}`);
  for (const id of [sam.id, "nobody", "constructor", SAM.id]) assert.equal(await remove("tablet", id), "404 unknown", id);
  for (const id of ["", "a/b", "..", "x".repeat(41), "%6De"]) assert.equal(await remove("tablet", id), "404 route", id);
  assert.deepEqual([left(), Object.values(c.conns).some((x) => x.closed)], [before, false]);

  const { home, away, plain } = c.conns;
  assert.deepEqual(await remove("tablet", PHONE.id), { ok: true, unwritten: false, closed: [], others: 0 });
  assert.deepEqual([left(), [home, away].map((x) => [x.closed, x.got.at(-1).slice(0, 2)]), plain.closed], [[`${PLAIN.id} ${PAGE.id}`, "", `${TABLET.id} ${LAPTOP.id} ${OLDER.id}`, sam.id], Array(2).fill([true, ["bye", { why: "removed on another phone" }]]), undefined]);
  assert.equal(await remove("tablet", PHONE.id), "404 unknown");
  assert.deepEqual([await remove("laptop", TABLET.id), await remove("tablet", LAPTOP.id)], [{ ok: true, unwritten: false, closed: [], others: 0 }, "403 manage"], "the first of two that remove each other");
  core.devices.lan.full = true;
  assert.deepEqual([await remove("laptop", PLAIN.id), left()[0]], [{ ok: true, unwritten: true, closed: [], others: 0 }, PAGE.id], "gone all the same");
  assert.deepEqual(c.lines.filter((l) => /removed/.test(l)), ["device removed (removed on another phone)", "device removed (removed on another phone)", "device removed (removed on another phone), but that couldn't be written down"]);
});

test("a session is ended for the phones, or in one chat app, and is off once it is open nowhere", async (t) => {
  const c = await start(t), { core } = c;
  c.people.add(SAM);
  c.share("atlas", "lan", "cloud", "slack");
  c.share("borealis", "lan", "slack"); // which the tablet can't open
  await until(() => FakeChat.last.find("session", 1), "the threads");
  const move = async (who, sid, place, on) => said(await c.ask(who, "POST", `/api/sessions/${sid}/places`, { place, on })), ok = { ok: true, unwritten: false };
  for (const [place, on] of [["phones", undefined], ["phones", "false"], ["phones", 0], ["", false], ["lan", false], ["cloud", false], ["home", false], ["away", false], ["__proto__", false], [undefined, false], [["slack"], false]]) assert.equal(await move("tablet", "atlas", place, on), "400 place", `${place} ${on}`);
  assert.equal(c.places("atlas"), "lan cloud slack");

  assert.deepEqual(await move("tablet", "atlas", "phones", false), ok);
  assert.deepEqual([c.places("atlas"), readSession("atlas").scopes.slack, readSession("atlas").scopes.lan, readSession("atlas").homeOnly], ["slack", true, false, undefined]);
  for (const who of ["home", "away", "plain", "page", "tablet", "laptop", "older"]) assert.deepEqual(c.heard(who, "gone").map((d) => [d.sid, d.why]), [["atlas", "turned off from a phone"]], who);
  assert.deepEqual(await move("tablet", "atlas", "phones", false), ok, "again does nothing");
  assert.equal(core.get("atlas").scopes.slack, true);
  assert.deepEqual(await move("tablet", "borealis", "slack", false), ok);
  assert.deepEqual([c.places("borealis"), await move("tablet", "borealis", "phones", false)], ["lan", "404 gone"], "and now it is shared at home alone");
  assert.deepEqual(await move("away", "atlas", "slack", false), ok);
  assert.deepEqual([c.places("atlas"), fs.existsSync(onFile("atlas")), await move("away", "atlas", "slack", false)], ["off", false, "404 gone"]);
  await until(() => [...FakeChat.last.posts.values()].filter((p) => p.card.kind === "session").every((p) => p.card.over), "the goodbyes");
  assert.deepEqual([...FakeChat.last.posts.values()].filter((p) => p.card.kind === "session").map((p) => p.card.over), Array(2).fill("turned off from a phone"));
  assert.deepEqual(c.lines.filter((l) => /session/.test(l)), ["a session was turned off from a phone (phones)", "a session was turned off from a phone (phones)", "a session was turned off from a phone (slack)", "session off (turned off from a phone)"]);
  assert.doesNotMatch(c.lines.join("\n"), /atlas|borealis|Sam|Ada|Tablet/);
});

test("“Stop sharing” from a phone that may manage ends a session everywhere, and from any other only where that one sees it, without a word about the rest", async (t) => {
  const c = await start(t), off = async (who) => said(await c.ask(who, "POST", "/api/sessions/atlas/off")), ok = { ok: true, unwritten: false };
  c.people.add(SAM);
  for (const who of MAY) {
    c.share("atlas", "lan", "cloud", "slack");
    assert.deepEqual([await off(who), c.places("atlas")], [ok, "off"], who);
  }
  for (const [who, left] of [["page", "cloud slack"], ["plain", "cloud slack"], ["older", "lan slack"]]) {
    c.share("atlas", "lan", "cloud", "slack");
    assert.deepEqual([await off(who), c.places("atlas"), await off(who), c.places("atlas")], [ok, left, "404 gone", left], who);
    assert.deepEqual([readSession("atlas").scopes.slack, c.heard(who, "gone").at(-1).why], [true, "turned off from a phone"]);
    c.core.turnOff("atlas");
  }
  c.core.devices.lan.get(PHONE.id).own = false; // its iPhone comes both ways, and nobody has typed its number
  c.share("atlas", "lan", "cloud", "slack");
  assert.deepEqual([await off("away"), c.places("atlas")], [ok, "slack"]);
  c.core.turnOff("atlas");
  c.share("atlas", "lan");
  assert.deepEqual([await off("page"), c.places("atlas")], [ok, "off"], "it was open nowhere else");
  assert.doesNotMatch(c.lines.join("\n"), /atlas|Sam/);
});

test("on is for a chat app that somebody uses already, and a session that this phone sees and that goes on. Nothing else can be turned on from a phone", async (t) => {
  const c = await start(t), { core } = c, move = async (who, sid, place, on = true) => said(await c.ask(who, "POST", `/api/sessions/${sid}/places`, { place, on }));
  c.share("atlas", "lan", "cloud");
  c.share("borealis", "cloud", "slack");
  c.share("cirrus", "lan");
  // Set up, and nobody let in: that takes a number, typed at the computer.
  assert.equal(await move("tablet", "atlas", "slack"), "409 nobody");
  c.people.add(SAM);
  // No phone, no other chat app, …
  for (const who of MAY) assert.equal(await move(who, "atlas", "phones"), "403 phones", who);
  core.turnOff("atlas", { scope: "lan" });
  assert.equal(await move("tablet", "atlas", "phones"), "403 phones");
  assert.equal(await move("tablet", "atlas", "teams"), "409 setup");
  // … no session that it doesn't see, though it may know of it, …
  core.turnOff("borealis", { scope: ["lan", "cloud"] });
  assert.deepEqual([(await c.list("tablet")).sessions.find((s) => s.sid === "borealis").sees, await move("tablet", "borealis", "slack")], [false, "404 gone"]);
  assert.deepEqual([await move("tablet", "cirrus", "slack"), await move("tablet", "nowhere", "slack")], ["404 gone", "404 gone"]);
  core.devices.lan.revoke(PAGE.id);
  // … and none that is over.
  const s = c.share("dorado", "cloud");
  s.over = { at: Date.now(), why: "x", words: "It was closed." };
  assert.equal(await move("tablet", "dorado", "slack"), "409 over");
  assert.deepEqual(["atlas", "borealis", "cirrus", "dorado"].map(c.places), ["cloud", "slack", "lan", "cloud"]);
  assert.equal(FakeChat.last.posts.size === 0 || [...FakeChat.last.posts.values()].every((p) => p.card.title === "The borealis title"), true);

  assert.deepEqual(await move("tablet", "atlas", "slack"), { ok: true, unwritten: false });
  assert.deepEqual([c.places("atlas"), readSession("atlas").scopes.slack, core.devices.slack.all.map((d) => d.name)], ["cloud slack", true, ["Sam"]], "nobody is let in by it who wasn't before");
  await until(() => [...FakeChat.last.posts.values()].some((p) => p.card.kind === "session" && p.card.title === "The atlas title"), "its thread");
  assert.deepEqual(await move("tablet", "atlas", "slack"), { ok: true, unwritten: false });
  assert.equal([...FakeChat.last.posts.values()].filter((p) => p.card.title === "The atlas title").length, 1);
  assert.ok(c.lines.includes("a session was turned on from a phone (slack)"));
});

test("what a phone has opened in a chat app ends with that phone, whichever way it goes. What somebody has typed at the computer stays", async (t) => {
  const remove = (id) => async (c) => said(await c.ask("tablet", "DELETE", `/api/devices/${id}`));
  const ways = {
    "removed on another phone": remove(PHONE.id),
    "removed there by the id that it has through Cloud": remove(AWAY.id),
    "removed at the computer": (c) => { const [gone, closed] = c.core.closing(() => c.core.revoke(AWAY.id)); return { ok: gone, unwritten: false, closed, others: 0 }; },
    "unpaired by itself, at home": async (c) => { await c.ask("home", "DELETE", "/api/devices/me"); await sleep(5); },
    "unpaired by itself, away from home": async (c) => { await c.ask("away", "DELETE", "/api/devices/me"); await sleep(5); },
  };
  for (const [what, end] of Object.entries(ways)) {
    const c = await start(t), { core } = c, sam = c.people.add(SAM), title = (sid) => `The ${sid} title`, on = async (who, sid) => assert.deepEqual(said(await c.ask(who, "POST", `/api/sessions/${sid}/places`, { place: "slack", on: true })), { ok: true, unwritten: false });
    const thread = (sid) => [...FakeChat.last.posts.values()].findLast((p) => p.card.kind === "session" && p.card.title === title(sid)), opened = async () => Object.fromEntries((await c.list("tablet")).sessions.filter((s) => s.opened).map((s) => [s.sid, s.opened]));
    for (const sid of ["atlas", "borealis", "cirrus", "dorado", "electra", "fornax"]) c.share(sid, "lan", "cloud");
    await on("away", "atlas");
    await on("home", "borealis"); // … where it goes on alone
    core.turnOff("borealis", { scope: ["lan", "cloud"] });
    await on("tablet", "cirrus"); // by another phone
    await on("home", "cirrus"); // which changes nothing: it is open there
    await on("home", "dorado"); // and then somebody types it there
    c.share("dorado", "slack");
    c.share("electra", "slack"); // the other way round
    await on("home", "electra");
    await on("home", "fornax"); // closed, and then opened by another
    core.turnOff("fornax", { scope: "slack" });
    await on("tablet", "fornax");
    // Both ways of a phone are one, and it is kept, for a restart.
    assert.deepEqual(await opened(), { atlas: { slack: PHONE.id }, borealis: { slack: PHONE.id }, cirrus: { slack: TABLET.id }, fornax: { slack: TABLET.id } }, what);
    assert.deepEqual(["atlas", "borealis", "cirrus", "dorado", "electra", "fornax"].map((sid) => readSession(sid).opened?.slack), [PHONE.id, PHONE.id, TABLET.id, undefined, undefined, TABLET.id]);
    await until(() => ["atlas", "borealis", "cirrus"].every(thread), "the threads");

    const told = await end(c);
    if (told) assert.deepEqual(told, { ok: true, unwritten: false, closed: ["atlas", "borealis"].map((sid) => ({ sid, title: title(sid), place: "slack" })), others: 0 }, what);
    assert.deepEqual(["atlas", "borealis", "cirrus", "dorado", "electra", "fornax"].map(c.places), ["lan cloud", "off", ...Array(4).fill("lan cloud slack")], what);
    assert.deepEqual([readSession("atlas").scopes.slack, readSession("atlas").opened, fs.existsSync(onFile("borealis"))], [false, undefined, false]);
    assert.deepEqual([core.devices.slack.all.map((d) => d.id), await opened()], [[sam.id], { cirrus: { slack: TABLET.id }, fornax: { slack: TABLET.id } }], "whoever is let in there stays, for the rest");
    await until(() => ["atlas", "borealis"].every((sid) => thread(sid).card.over), "the goodbyes");
    assert.deepEqual(["atlas", "borealis", "cirrus"].map((sid) => thread(sid).card.over), [...Array(2).fill("the phone that had opened it here was removed"), undefined], what);
    assert.doesNotMatch(c.lines.join("\n"), /atlas|borealis|Sam|Ada|Tablet/);
  }
});

test("whoever removes a phone hears by name only what they knew before, and of the rest how many there were", async (t) => {
  const c = await start(t), { core } = c;
  c.people.add(SAM);
  for (const sid of ["atlas", "borealis", "cirrus"]) c.share(sid, "lan");
  core.turnOff("atlas", { scope: "cloud" }); // /slash-rc cloud off: no phone from away hears what it's called
  await c.chats.setUp("teams", KEYS);
  c.chats.devices.teams.add(EVE);
  for (const [sid, place] of [["atlas", "slack"], ["atlas", "teams"], ["borealis", "slack"]]) assert.equal((await c.ask("home", "POST", `/api/sessions/${sid}/places`, { place, on: true })).status, 200, `${sid} ${place}`);
  const { sessions, others } = await c.list("tablet");
  assert.deepEqual([sessions.map((s) => s.sid), others], [["borealis"], 2]);
  const r = await c.ask("tablet", "DELETE", `/api/devices/${PHONE.id}`);
  assert.deepEqual(r.body, { ok: true, unwritten: false, closed: [{ sid: "borealis", title: "The borealis title", place: "slack" }], others: 1 });
  assert.deepEqual(["atlas", "borealis", "cirrus"].map(c.places), ["lan", "lan", "lan"], "both are closed there");
  // It knows less now, as nothing of it is open in a chat app. At the computer everything has its name.
  assert.deepEqual([(await c.list("tablet")).sessions, (await c.list("tablet")).others], [[], 3]);
  core.turnOn({ sid: "atlas" }, "slack", TABLET.id);
  assert.deepEqual(core.closing(() => core.revoke(TABLET.id))[1], [{ sid: "atlas", title: "The atlas title", place: "slack" }]);
});

test("a phone that only comes in at home now keeps what it has opened in a chat app, until it goes. That holds over a restart, and at the start nothing is open there for one that has gone", async (t) => {
  const c = await start(t), { core } = c;
  c.people.add(SAM);
  c.share("atlas", "lan", "cloud");
  c.share("borealis", "lan");
  for (const [who, sid] of [["home", "atlas"], ["home", "borealis"]]) assert.equal((await c.ask(who, "POST", `/api/sessions/${sid}/places`, { place: "slack", on: true })).status, 200);
  c.share("cirrus", "cloud", "slack");
  core.cut(AWAY); // “Use it away from home” was turned off
  assert.deepEqual([core.manages(c.devs.home), c.places("atlas"), core.openers(core.get("atlas"))], [false, "lan cloud slack", [{ place: "slack", name: "Ada's iPhone" }]]);

  core.saveAll();
  const again = async (devices, change = () => {}) => {
    const next = new Core({ config: c.core.config, version: "9.9.9", computer: "desk", log: () => {}, devices });
    change();
    await next.restore();
    t.after(() => { for (const sid of [...next.sessions.keys()]) next.turnOff(sid); });
    return Object.fromEntries([...next.sessions.values()].map((s) => [s.sid, [Object.keys(s.scopes).filter((k) => s.scopes[k]).join(" "), s.opened]]));
  };
  const file = (sid, more) => fs.writeFileSync(onFile(sid), JSON.stringify({ ...readSession(sid), ...more }));
  assert.deepEqual(await again(core.devices), { atlas: ["lan cloud slack", { slack: PHONE.id }], borealis: ["lan slack", { slack: PHONE.id }], cirrus: ["cloud slack", {}] });
  // What isn't open there, or isn't a phone's id, says nothing.
  assert.deepEqual(await again(core.devices, () => { file("cirrus", { opened: { slack: 7, teams: PHONE.id, lan: PHONE.id, constructor: PHONE.id } }); file("borealis", { opened: "slack" }); }), { atlas: ["lan cloud slack", { slack: PHONE.id }], borealis: ["lan slack", {}], cirrus: ["cloud slack", {}] });
  core.devices.lan.revoke(PHONE.id); // written down, and then the computer went out before the rest was
  assert.deepEqual(await again(core.devices), { atlas: ["lan cloud", {}], borealis: ["lan slack", {}], cirrus: ["cloud slack", {}] });
});

test("with the last person in a chat app every session there ends, and whoever is let in next finds none of them", async (t) => {
  const c = await start(t), { core, chats } = c, [sam, eve] = [SAM, EVE].map((who) => c.people.add(who)), told = (who) => [...FakeChat.last.posts.values()].filter((p) => p.card.kind === "session" && p.card.to.id === who.id);
  c.share("atlas", "lan", "slack");
  c.share("borealis", "slack");
  c.share("cirrus", "cloud");
  const threads = await until(() => told(SAM).length === 2 && told(EVE).length === 2 && [...told(SAM), ...told(EVE)], "the threads");
  assert.deepEqual(core.closing(() => core.revoke(sam.id)), [true, []], "not with the first of two");
  assert.deepEqual([c.places("atlas"), c.places("borealis")], ["lan slack", "slack"]);
  assert.deepEqual(core.closing(() => core.revoke(eve.id)), [true, ["atlas", "borealis"].map((sid) => ({ sid, title: `The ${sid} title`, place: "slack" }))]);
  assert.deepEqual([c.places("atlas"), readSession("atlas").scopes.slack, c.places("borealis"), fs.existsSync(onFile("borealis")), c.places("cirrus")], ["lan", false, "off", false, "cloud"]);
  await until(() => threads.every((p) => p.card.over), "the goodbyes");
  const had = FakeChat.last.posts.size, chat = chats.open.slack;
  chat.pair("/slash-rc");
  await until(() => chat.state === "on", "the connection");
  const [number] = await FakeChat.last.write({ id: "U0NEW", team: "T0EXAMPLE", name: "New" }, "hi");
  assert.equal((await chat.confirm(/confirm (\d{6})/.exec(number)[1])).ok, true);
  await sleep(100);
  assert.deepEqual([c.people.all.map((p) => p.name), FakeChat.last.posts.size, chat.threads.size], [["New"], had, 0]);
  assert.ok(c.lines.includes("session off (nobody is let in there any more)"));

  // On a full disk it is over there all the same, and whoever asked hears that it wasn't written down. It is, a little later.
  core.turnOn({ sid: "atlas" }, "slack");
  const wall = `${onFile("atlas")}.${process.pid}.tmp`;
  fs.mkdirSync(wall);
  assert.deepEqual([core.revoke(c.people.all[0].id), c.places("atlas"), readSession("atlas").scopes.slack], ["unwritten", "lan", true]);
  fs.rmdirSync(wall);
  core.saveLate();
  assert.equal(readSession("atlas").scopes.slack, false);
});

test("at the start nothing is open in a chat app that nobody is let in to: whoever comes next finds nothing of before", async (t) => {
  const c = await start(t), { core } = c, at = (next) => ["atlas", "borealis", "cirrus"].map((sid) => { const s = next.get(sid); return s ? Object.keys(s.scopes).filter((k) => s.scopes[k]).join(" ") : "off"; });
  c.share("atlas", "lan", "slack"); // somebody left there under a version that kept what they had, or never came
  c.share("borealis", "slack");
  c.share("cirrus", "cloud", "slack");
  core.turnOn({ sid: "cirrus" }, "slack", TABLET.id);
  core.saveAll();
  const again = async () => {
    const next = new Core({ config: core.config, version: "9.9.9", computer: "desk", log: (l) => c.lines.push(l), devices: core.devices });
    await next.restore();
    t.after(() => { for (const sid of [...next.sessions.keys()]) next.turnOff(sid); });
    return next;
  };
  const next = await again();
  assert.deepEqual([at(next), next.get("cirrus").opened], [["lan", "off", "cloud"], {}]);
  // That is written down, so nobody who comes later finds any of it after one more restart either.
  assert.deepEqual([readSession("atlas").scopes.slack, readSession("cirrus").scopes.slack, readSession("cirrus").opened, fs.existsSync(onFile("borealis"))], [false, false, undefined, false]);
  c.people.add(SAM);
  assert.deepEqual(at(await again()), ["lan", "off", "cloud"]);
  assert.ok(c.lines.includes("session off (nobody is let in there)"));

  // While somebody is let in, all of it comes back.
  core.turnOn({ sid: "borealis", title: "The borealis title" }, "slack");
  core.turnOn({ sid: "atlas" }, "slack");
  core.saveAll();
  assert.deepEqual(at(await again()).slice(0, 2), ["lan slack", "slack"]);
});

test("a chat app that nobody is let in to is no place for a phone: what waits for somebody there isn't told, nor counted, and goes on at the computer", async (t) => {
  const c = await start(t), { core } = c, sees = async (who) => { const { sessions, others, chats } = await c.list(who); return [sessions.map((s) => [s.sid, s.places.join(" ")]), others, chats[0].people.length]; };
  const move = async (who, sid, place, on) => said(await c.ask(who, "POST", `/api/sessions/${sid}/places`, { place, on }));
  c.share("atlas", "lan", "cloud", "slack");
  c.share("borealis", "slack"); // somebody has typed /slash-rc slack in it, and the bot waits for the first person
  c.share("cirrus", "lan", "slack");
  const quiet = [["atlas", "home cloud"], ["cirrus", "home"]];
  for (const who of ["tablet", "laptop"]) assert.deepEqual(await sees(who), [quiet.slice(0, 1), 1, 0], who);
  for (const who of ["home", "away"]) assert.deepEqual(await sees(who), [quiet, 0, 0], who);
  assert.doesNotMatch(JSON.stringify(await c.list("home")), /borealis/);
  // Nor can a phone find out by asking, or end it.
  for (const who of MAY) assert.deepEqual([await move(who, "borealis", "slack", false), await move(who, "borealis", "phones", false), await move(who, "atlas", "slack", false)], ["404 gone", "404 gone", { ok: true, unwritten: false }], who);
  assert.deepEqual(["atlas", "borealis", "cirrus"].map(c.places), ["lan cloud slack", "slack", "lan slack"]);

  // The first person comes, and gets them all, as somebody has typed. From then on it is a place, and it was one until the last has gone.
  const sam = c.people.add(SAM);
  c.chats.open.slack.refresh();
  await until(() => [...FakeChat.last.posts.values()].filter((p) => p.card.kind === "session").length === 3, "the threads");
  const all = [["atlas", "home cloud slack"], ["borealis", "slack"], ["cirrus", "home slack"]];
  for (const who of MAY) assert.deepEqual(await sees(who), [all, 0, 1], who);
  core.revoke(sam.id);
  for (const who of ["tablet", "laptop"]) assert.deepEqual(await sees(who), [quiet.slice(0, 1), 1, 0], who);
  assert.deepEqual(["atlas", "borealis", "cirrus"].map(c.places), ["lan cloud", "off", "lan"]);
});

test("a session that somebody has taken out of Cloud is only counted for a phone from away, also when it is open in a chat app", async (t) => {
  const c = await start(t), { core } = c, sees = async (who) => { const { sessions, others } = await c.list(who); return [sessions.map((s) => s.sid).join(" "), others]; };
  c.people.add(SAM);
  c.share("atlas", "lan", "cloud");
  core.turnOff("atlas", { scope: "cloud" }); // /slash-rc cloud off, and then /slash-rc slack
  c.share("atlas", "slack");
  c.share("borealis", "cloud", "slack"); // the same with one that isn't shared at home
  core.turnOff("borealis", { scope: "cloud" });
  c.share("cirrus", "lan", "slack");
  for (const who of ["away", "tablet", "laptop"]) {
    assert.deepEqual(await sees(who), ["cirrus", 2], who);
    assert.doesNotMatch(JSON.stringify(await c.list(who)), /atlas|borealis/);
    for (const sid of ["atlas", "borealis"]) for (const [place, on] of [["slack", false], ["phones", false], ["slack", true]]) assert.equal(said(await c.ask(who, "POST", `/api/sessions/${sid}/places`, { place, on })), "404 gone", `${who} ${sid} ${place}`);
  }
  assert.deepEqual(await sees("home"), ["atlas borealis cirrus", 0], "at home it isn't hidden");
  // Ended for the phones, from one at home, it isn't told to the others by that. Shared through Cloud again, it is.
  assert.equal((await c.ask("home", "POST", "/api/sessions/atlas/places", { place: "phones", on: false })).status, 200);
  assert.deepEqual([c.places("atlas"), await sees("tablet")], ["slack", ["cirrus", 2]]);
  core.turnOn({ sid: "atlas" }, "cloud");
  assert.deepEqual(await sees("tablet"), ["atlas cirrus", 1]);
});

test("a chat app is ended: every session there, and everybody who was let in. Its bot stays, and only the computer lets somebody in again", async (t) => {
  const c = await start(t), { core, chats } = c, chat = chats.open.slack, end = async (id, body, who = "tablet") => said(await c.ask(who, "POST", `/api/chats/${id}`, body));
  for (const who of [SAM, EVE]) c.people.add(who);
  c.share("atlas", "lan", "slack");
  c.share("borealis", "slack");
  await until(() => [...FakeChat.last.posts.values()].filter((p) => p.card.kind === "session").length === 4, "the threads");
  for (const body of [{}, { on: true }, { on: 0 }, { on: "false" }, { on: null }]) assert.equal(await end("slack", body), "403 on", JSON.stringify(body));
  for (const id of ["teams", "constructor", "phones", "lan", "cloud"]) assert.equal(await end(id, { on: false }), "409 setup", id);
  assert.equal(c.people.all.length, 2);

  chat.pair("/slash-rc"); // somebody at the computer has just asked for a code
  const { pairing } = chat, [number] = await FakeChat.last.write({ id: "U0NEW", team: "T0EXAMPLE", name: "New" }, "hi");
  assert.deepEqual(await end("slack", { on: false }), { ok: true, unwritten: false });
  assert.deepEqual([c.people.all, c.places("atlas"), c.places("borealis"), pairing.over, chat.pairing], [[], "lan", "off", "replaced", null]);
  assert.equal(pairing.asked.size, 1, number);
  assert.deepEqual([c.people.account, Object.keys(chats.open), (await c.list("tablet")).chats.map((x) => [x.id, x.people])], [KEYS, ["slack"], [["slack", []]]], "the bot and its keys stay");
  await until(() => !chat.threads.size && [...FakeChat.last.posts.values()].filter((p) => p.card.kind === "session").every((p) => p.card.over === "turned off from a phone"), "the goodbyes");
  assert.deepEqual(await FakeChat.last.write(SAM, "Still there?"), ["This bot only talks to the person it belongs to."]);
  // From a phone it stays off. At the computer somebody gets a number, as the first time.
  assert.equal(said(await c.ask("home", "POST", "/api/sessions/atlas/places", { place: "slack", on: true })), "409 nobody");
  chat.pair("/slash-rc");
  const [again] = await FakeChat.last.write(SAM, "hi");
  assert.equal((await chat.confirm(/confirm (\d{6})/.exec(again)[1])).ok, true);
  assert.deepEqual(await end("slack", { on: false }), { ok: true, unwritten: false });
  assert.ok(c.lines.includes("slack: turned off from a phone"));
  assert.doesNotMatch(c.lines.join("\n"), /atlas|borealis|Sam|Eve|Tablet|not-a-real/);
});

test("what was ended there right before slash-rc was gone is said there at the next start, and that is no reason to stay connected", async (t) => {
  const c = await start(t), { core, chats, dir } = c, had = FakeChat.last, { log, config } = core, gone = 2 ** 22 + 7; // no process has that number
  c.people.add(SAM);
  for (const [sid, ...more] of [["atlas", "lan"], ["borealis"], ["cirrus"], ["dorado"]]) c.share(sid, "slack", ...more);
  core.get("cirrus").pid = gone; // its tool ends while slash-rc isn't there
  const heads = () => Object.fromEntries([...had.posts.values()].filter((p) => p.card.kind === "session").map(({ card: { title, over } }) => [title.split(" ")[1], over])), said = () => until(() => Object.keys(c.people.data.threads[c.people.all[0].id]).length < 2, "the goodbyes");
  await until(() => Object.keys(heads()).length === 4, "the threads");
  chats.stop(); // as if it had crashed: from here on nothing is said there
  for (const sid of ["atlas", "borealis"]) assert.equal((await c.ask(sid === "atlas" ? "home" : "tablet", "POST", `/api/sessions/${sid}/places`, { place: "slack", on: false })).status, 200);
  core.saveAll();
  assert.deepEqual(heads(), { atlas: undefined, borealis: undefined, cirrus: undefined, dorado: undefined });

  let running = chats;
  const again = async (more = {}) => {
    running.stop();
    const next = (running = new Chats({ config, computer: "desk", log, folder: dir, get: async () => ({ Service: class extends FakeChat { posts = had.posts; constructor(how) { super(how); Object.assign(this, more); } } }) })), one = new Core({ config, computer: "desk", log, devices: { ...core.devices, ...next.devices } });
    await one.restore();
    await next.use(one);
    t.after(() => { next.stop(); for (const sid of [...one.sessions.keys()]) one.turnOff(sid); });
    c.people = next.devices.slack;
    next.open.slack.ms.linger = 20;
    return [one, next.open.slack, FakeChat.last];
  };
  const [one] = await again();
  assert.deepEqual([...one.sessions.keys()].sort(), ["atlas", "dorado"]);
  await said();
  assert.deepEqual(heads(), { atlas: "it ended, or was turned off", borealis: "it ended, or was turned off", cirrus: "the session ended", dorado: undefined }, "one that is still shared goes on");
  // The same with nothing that is still shared there. A bot whose keys don't count any more is asked once, not each time that something is shared elsewhere.
  one.sessions.clear();
  fs.rmSync(onFile("dorado"));
  const [two, away, refused] = await again({ start() { this.starts = (this.starts || 0) + 1; this.on.state("refused", "Its key isn't good any more."); } });
  for (const k of ["lan", "cloud"]) two.turnOn({ sid: "eridanus" }, k);
  assert.deepEqual([away.state, refused.starts, heads().dorado], ["refused", 1, undefined]);
  // Else it connects for that alone, and once.
  const [, chat, app] = await again();
  await until(() => chat.state === "off", "it to close");
  assert.deepEqual([heads().dorado, app.starts, c.people.threads], ["it ended, or was turned off", 1, []]);
  c.people.keep(c.people.thread(c.people.all[0].id, "fornax")); // one that never came to have a thread there
  const [, quiet, last] = await again();
  await sleep(50);
  assert.deepEqual([quiet.state, last.starts], ["off", undefined], "and with nothing to say it doesn't connect at all");
});

test("a chat app is ended while a company's hub still answers who is to be let in: they aren't, here or there", async (t) => {
  const c = await start(t, { hub: true }), chat = c.chats.open.slack, { service } = chat, { accept } = service;
  await chat.pair("/slash-rc");
  assert.match((await chat.confirm("111111")).message, /Is that you\?/);
  let answer;
  service.accept = async (...how) => { await new Promise((r) => { answer = r; }); return accept.apply(service, how); };
  const yes = chat.confirm("yes");
  assert.deepEqual(said(await c.ask("tablet", "POST", "/api/chats/slack", { on: false })), { ok: true, unwritten: false });
  answer();
  assert.deepEqual([(await yes).ok, c.people.all, service.done], [false, [], ["linked desk, /slash-rc", "left"]]);
});

test("on a full disk it is done all the same, and the phone hears that it wasn't written down", async (t) => {
  const c = await start(t), sam = c.people.add(SAM), wall = (file) => { const dir = `${file}.${process.pid}.tmp`; fs.mkdirSync(dir); return () => fs.rmdirSync(dir); };
  c.share("atlas", "lan", "cloud");
  const move = async (place, on) => said(await c.ask("tablet", "POST", "/api/sessions/atlas/places", { place, on }));
  let room = wall(onFile("atlas"));
  assert.deepEqual([await move("slack", true), c.places("atlas"), readSession("atlas").scopes.slack], [{ ok: true, unwritten: true }, "lan cloud slack", false]);
  assert.deepEqual([await move("phones", false), c.places("atlas"), readSession("atlas").scopes.lan], [{ ok: true, unwritten: true }, "slack", true]);
  room();
  assert.deepEqual([await move("phones", false), readSession("atlas").scopes.lan], [{ ok: true, unwritten: false }, false], "the same once more writes it");
  room = wall(c.people.file);
  assert.deepEqual([said(await c.ask("tablet", "POST", "/api/chats/slack", { on: false })), c.people.all, c.places("atlas")], [{ ok: true, unwritten: true }, [], "off"]);
  assert.equal(JSON.parse(fs.readFileSync(c.people.file, "utf8")).people[0].id, sam.id);
  room();
});

test("news of it goes to those who may manage and have asked on that connection, once a second at most, and without a word about what", async (t) => {
  const c = await start(t), { core } = c, { relist } = core, times = (who) => c.conns[who].got.filter(([e]) => e === "connections").map(([, , at]) => at);
  let changed = 0; // when something did last
  core.relist = () => { changed = performance.now(); relist.call(core); };
  const news = (who = "tablet") => until(() => times(who).at(-1) >= changed, "news of the last change");
  for (const who of ["away", "tablet", "page", "older"]) await c.list(who);
  await sleep(1100); // for what the start had to say
  const begun = performance.now();
  c.share("atlas", "lan");
  await news();
  assert.ok(times("tablet").at(-1) - begun < 1000, "it doesn't wait for a second to be over");
  // A lot at once is one more, a second later, and that comes after the last of it.
  for (let i = 0; i < 20; i++) { core.turnOff("atlas"); c.share("atlas", "lan"); await sleep(20); }
  c.people.add(SAM);
  core.turnOn({ sid: "atlas" }, "slack");
  await until(() => c.chats.open.slack.state === "on", "the connection");
  await news();
  const all = times("tablet"), gaps = all.slice(1).map((at, i) => at - all[i]);
  assert.ok(all.length > 1 && gaps.every((ms) => ms > 990), gaps.join());
  assert.equal(times("away").length, all.length);
  assert.deepEqual(["home", "laptop", "plain", "page", "older"].map((who) => times(who).length), [0, 0, 0, 0, 0], "not to one that hasn't asked, nor to one that may not manage");
  assert.ok(c.heard("tablet").every((d) => JSON.stringify(d) === "{}"));
  // A new connection has to ask anew.
  c.open("tablet");
  core.revoke(PAGE.id);
  await news("away");
  assert.deepEqual(times("tablet"), []);
});

test("what is news: whoever comes or goes, a chat's connection, and where a session is open", async (t) => {
  const c = await start(t), { core, chats } = c, chat = chats.open.slack, { relist } = core;
  let n = 0;
  core.relist = () => { n++; relist.call(core); };
  const news = async (what, change) => { const had = n; await change(); assert.ok(n > had, what); };
  await news("a session that is shared", () => c.share("atlas", "lan"));
  await news("one that is shared somewhere else as well", () => core.turnOn({ sid: "atlas" }, "cloud"));
  await news("one that isn't any more", () => core.turnOff("atlas", { scope: "cloud" }));
  await news("a phone that was removed", () => core.revoke(PLAIN.id));
  await news("an iPhone that only comes in at home now", () => core.cut(AWAY));
  chat.pair();
  await until(() => chat.state === "on", "the connection");
  await news("a chat's connection that is lost", () => FakeChat.last.drop());
  await news("one that is back", () => FakeChat.last.back());
  const had = n;
  FakeChat.last.back(); // says the same again
  assert.equal(n, had);
  const [number] = await FakeChat.last.write(EVE, "hi");
  await news("somebody who was let in to a chat", () => chat.confirm(/confirm (\d{6})/.exec(number)[1]));
  await news("a chat app that was removed", () => chats.forget("slack"));
  await news("one that was set up", () => chats.setUp("slack", KEYS));
});

test("the phones that manage hear who was let in, whoever did it, also when they come later; nobody else does, and not about themselves", async (t) => {
  const c = await start(t), { core } = c, on = (who) => c.heard(who, "letin").map((x) => [x.kind, x.name]), first = (who) => c.heard(who, "hello")[0].letin?.map((x) => [x.kind, x.name]);
  c.share("atlas", "cloud");
  core.entered("guest", { id: "g1", user: "bob" });
  const { number } = (await c.ask("older", "POST", "/api/own")).body;
  assert.equal(core.numbers.confirm(number).ok, true);
  const bob = ["guest", "bob"], zoe = ["own", "Zoe's phone"];
  assert.deepEqual([on("tablet"), on("older"), on("plain"), on("page")], [[bob, zoe], [], [], []]);
  for (const who of ["laptop", "older", "page"]) c.open(who);
  assert.deepEqual([first("laptop"), first("older"), first("page")], [[bob, zoe], [bob], undefined]);
  assert.doesNotMatch(JSON.stringify(c.heard("laptop", "hello")[0].letin), /g1/);
  // slash-rc can start again before one of them was there.
  const file = path.join(tempDir(), "let-in.json"), make = () => new Core({ config: core.config, devices: core.devices, letIn: file }), names = (x) => x.lately().map(({ kind, name }) => [kind, name]);
  const one = make();
  one.entered("guest", { id: "g1", user: "bob" });
  one.entered("phone", { id: "p1", name: "Zoe's phone" });
  assert.deepEqual([names(make()), fs.statSync(file).mode & 0o777], [[bob, ["phone", "Zoe's phone"]], 0o600]);
  fs.writeFileSync(file, '[{"kind":"guest"},7,null');
  assert.deepEqual(names(make()), []);
  one.entered("guest", { id: "g2", user: "cyd" });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 25 * 3600e3 });
  assert.deepEqual([core.lately(), make().lately()], [[], []]);
});

test("a session that a phone has cleared goes on in the chat apps as well, but not in one that a phone removed since had opened", async (t) => {
  const c = await start(t), { core } = c, clear = async (opened) => {
    const s = c.share("atlas", "cloud", "slack"), sid = `new-${Math.random().toString(36).slice(2)}`, order = { id: "o", sid: "atlas", state: "runs" };
    if (opened) s.opened.slack = opened;
    await core.knowProcess(s, process.pid);
    core.orders.cleared.begin(s, order, c.devs.tablet, "m");
    core.orders.cleared.ended(s);
    core.turnOff("atlas");
    await Promise.all([core.orders.cleared.says({ sid, pid: process.pid }), core.orders.cleared.says({ sid, mid: "m", id: "o", was: "atlas" })]);
    return [core.get(sid).scopes.slack, core.get(sid).scopes.cloud, core.get(sid).opened];
  };
  c.people.add(SAM);
  assert.deepEqual(await clear(), [true, true, {}]);
  assert.deepEqual(await clear(LAPTOP.id), [true, true, { slack: LAPTOP.id }]);
  assert.deepEqual(await clear("somebody"), [false, true, {}]);
});
