import { tempDir } from "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Devices, Pairing, Throttle, plainName } from "../lib/auth.mjs";
import { ChatStore } from "../lib/chat/store.mjs";
import { Cloud } from "../lib/cloud/cloud.mjs";
import { CloudStore } from "../lib/cloud/store.mjs";
import { Core } from "../lib/core.mjs";
import { DEFAULTS } from "../lib/paths.mjs";

test("a pairing works once, and its key is 32 bytes", () => {
  const p = new Pairing(10);
  const { pid, key } = p.create();
  assert.match(pid, /^[A-Za-z0-9_-]{12}$/);
  assert.equal(Buffer.from(key, "base64url").length, 32);
  assert.deepEqual(p.key(pid), Buffer.from(key, "base64url"));
  assert.ok(p.consume(pid));
  assert.equal(p.key(pid), null);
  assert.ok(!p.consume(pid));
  assert.equal(p.key(undefined), null);
});

test("an expired pairing is gone", () => {
  const p = new Pairing(0);
  const { pid } = p.create();
  assert.equal(p.key(pid), null);
  assert.ok(!p.active);
});

test("device keys are kept 0600, found by id, revoked", () => {
  const file = path.join(tempDir(), "devices.json");
  const d = new Devices(file);
  const { key, device } = d.add("Test phone");
  assert.equal(Buffer.from(key, "base64url").length, 32);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const again = new Devices(file);
  assert.deepEqual(again.keyOf(again.get(device.id)), Buffer.from(key, "base64url"));
  assert.ok(!("key" in again.all[0]), "the device list never carries a key");
  assert.equal(d.get("nope"), null);
  assert.ok(d.revoke(device.id));
  assert.equal(new Devices(file).get(device.id), null);
});

test("on a full disk nobody is let in who would be forgotten, and whoever is removed is out at once and can be removed for good later", () => {
  const cloud = (file) => { const s = new CloudStore("wss://relay.example.invalid/v1", file); s.identity(); return s; }, key = "A".repeat(43);
  for (const [name, open, add] of [
    ["home", (file) => new Devices(file), (s, name) => s.add(name).device],
    ["cloud", cloud, (s, name) => s.add({ name, ua: "", key, route: `${name}${key}` })],
    ["chat", (file) => new ChatStore("slack", file), (s, name) => s.add({ id: name, team: "T1", name })],
  ]) {
    const file = path.join(tempDir(), `${name}.json`), s = open(file), names = (x) => x.all.map((p) => p.name), inTheWay = `${file}.${process.pid}.tmp`; // where it is written first
    const ada = add(s, "Ada"), eve = add(s, "Eve");
    fs.mkdirSync(inTheWay);
    assert.throws(() => add(s, "Too late"), (e) => e.status === 507 && e.code === "room" && /couldn't write this pairing down/.test(e.message), name);
    assert.deepEqual(names(s), ["Ada", "Eve"], name);
    assert.deepEqual([s.revoke(eve.id), names(s), names(open(file))], ["unwritten", ["Ada"], ["Ada", "Eve"]], name);
    assert.equal(s.revoke(eve.id), "unwritten", "asked for again, and there is still no room");
    fs.rmdirSync(inTheWay);
    assert.deepEqual([s.revoke(eve.id), names(open(file)), s.revoke(eve.id), s.revoke("nobody"), s.revoke(ada.id), names(open(file))], [true, ["Ada"], false, false, true, []], name);
  }
  // All of Cloud's at once, with this computer's keys for it.
  const file = path.join(tempDir(), "cloud.json"), s = cloud(file), { room } = s.identity(), inTheWay = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(inTheWay);
  assert.throws(() => s.reset());
  assert.deepEqual([s.mine, cloud(file).identity().room], [null, room]);
  fs.rmdirSync(inTheWay);
  s.reset();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).relays, {});
});

test("a removal that a full disk kept from being written down is, once there is room, without anybody asking for it again", async (t) => {
  const dir = tempDir(), at = (name) => path.join(dir, `${name}.json`), config = structuredClone(DEFAULTS), key = "A".repeat(43), saves = [];
  Object.assign(config.cloud, { relay: "wss://relay.example.invalid/v1", app: "https://app.example.invalid" });
  const cloud = new Cloud({ config, version: "9.9.9", computer: "desk", page: null, file: at("cloud") }), stores = { home: new Devices(at("home")), cloud: cloud.store, chat: new ChatStore("slack", at("chat")) };
  t.after(() => cloud.stop());
  cloud.store.identity();
  const core = new Core({ config, devices: { lan: stores.home, ...cloud.devices, slack: stores.chat } }), eve = [];
  for (const name of ["Ada", "Eve"]) eve.splice(0, 3, stores.home.add(name).device.id, stores.cloud.add({ name, ua: "", key, route: `${name}${key}` }).id, stores.chat.add({ id: name, team: "T1", name }).id);
  const written = () => [new Devices(at("home")), new CloudStore(cloud.at.host, at("cloud")), new ChatStore("slack", at("chat"))].map((s) => s.all.map((p) => p.name).join());
  for (const [name, s] of Object.entries(stores)) { const { save } = s; s.save = function () { saves.push(name); return save.call(this); }; }
  for (const name of Object.keys(stores)) fs.mkdirSync(`${at(name)}.${process.pid}.tmp`); // where it is written first
  assert.deepEqual([eve.map((id) => core.revoke(id)), Object.values(stores).map((s) => s.all.map((p) => p.name).join())], [Array(3).fill("unwritten"), Array(3).fill("Ada")], "out they are");
  await core.sweep();
  assert.deepEqual(written(), Array(3).fill("Ada,Eve"), "there is still no room");
  for (const name of Object.keys(stores)) fs.rmdirSync(`${at(name)}.${process.pid}.tmp`);
  await core.sweep();
  assert.deepEqual(written(), Array(3).fill("Ada"));
  saves.length = 0;
  await core.sweep();
  assert.deepEqual([saves, eve.map((id) => core.revoke(id))], [[], [false, false, false]], "that was all there was to write");
});

test("slash-rc's iPhone app is known by what it said in its sealed request, and one from before that by its User-Agent", () => {
  const file = path.join(tempDir(), "devices.json"), d = new Devices(file), ua = "slash-rc (iOS 19.1)";
  const [app, liar, web] = [["App", ua, "ios"], ["Liar", ua], ["Web", "Mozilla/5.0"]].map((x) => d.add(...x).device.id), old = d.add("Old app", ua).device.id, older = d.add("Old browser", "Mozilla/5.0 slash-rc (").device.id;
  fs.writeFileSync(file, JSON.stringify(JSON.parse(fs.readFileSync(file, "utf8")).map(({ app: a, ...x }) => (/^Old/.test(x.name) ? x : { ...x, app: a })))); // as it was written then
  const again = new Devices(file);
  assert.deepEqual([app, liar, web, old, older, "nobody", undefined].map((id) => again.isApp(id)), [true, false, false, true, false, false, false]);
  assert.ok(!JSON.stringify(again.all).includes("ios"), "nobody is told");
});

test("a phone that a tap at home let in through Cloud has one entry there, and it counts for as long as the phone is paired at home", () => {
  const file = path.join(tempDir(), "cloud.json"), home = new Set(["ada", "bob"]), open = () => { const s = new CloudStore("wss://relay.example.invalid/v1", file, (id) => home.has(id)); s.identity(); return s; };
  const s = open(), key = "A".repeat(43), add = (name, from) => s.add({ name, ua: "", key, route: `${name}${key}`, from }), names = (x = s) => x.all.map((p) => `${p.name}${p.from ? ` from ${p.from}` : ""}`);
  add("With a number"); add("First", "ada"); add("Bob's", "bob");
  const now = add("Second", "ada");
  assert.deepEqual([names(), names(open())], Array(2).fill(["With a number", "Bob's from bob", "Second from ada"]));
  assert.throws(() => add("Third", "eve"), (e) => e.code === "unpaired");
  // On a full disk nothing changes, and the earlier one stays.
  const inTheWay = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(inTheWay);
  assert.throws(() => add("Too late", "ada"), (e) => e.code === "room");
  fs.rmdirSync(inTheWay);
  assert.deepEqual([names(), names(open())], Array(2).fill(["With a number", "Bob's from bob", "Second from ada"]));

  home.delete("ada");
  assert.deepEqual([names(), s.get(now.id), s.byRoute(now.route), s.public(now)], [["With a number", "Bob's from bob"], null, null, null]);
  assert.equal(s.revoke(now.id), true, "it can still be taken off");
  // A pass that a phone brought is for this computer: it outlives new keys.
  s.keepPass("rc1.a-pass-for-this-relay");
  s.reset();
  assert.deepEqual([open().pass, names(open())], ["rc1.a-pass-for-this-relay", []]);
});

test("a phone is the person's own only if somebody has said so, once that is written down, whether it is paired through Cloud or at home", () => {
  const file = path.join(tempDir(), "cloud.json"), open = () => { const s = new CloudStore("wss://relay.example.invalid/v1", file, () => true); s.identity(); return s; }, key = "A".repeat(43);
  const s = open(), add = (name, more) => s.add({ name, ua: "", key, route: `${name}${key}`, ...more }).id, own = (ids, x = s) => ids.map((id) => x.isOwn(id)), wall = (f) => { fs.mkdirSync(`${f}.${process.pid}.tmp`); return () => fs.rmdirSync(`${f}.${process.pid}.tmp`); };
  const ids = [add("Nobody said"), add("Yes", { own: true }), add("No", { own: false }), add("Nearly", { own: "true" }), add("One", { own: 1 }), add("From home", { from: "ada", own: true }), "nobody"], said = [false, true, false, false, false, true, false];
  assert.deepEqual([own(ids), own(ids, open())], [said, said]);
  assert.ok(!JSON.stringify([s.all, s.public(s.get(ids[1]))]).includes("own"), "no phone gets it with the list of phones");
  // As version 0.4.0 has written it, or somebody with an editor.
  const all = JSON.parse(fs.readFileSync(file, "utf8")), [{ phones }] = Object.values(all.relays);
  delete phones[1].own;
  Object.assign(phones[2], { own: "yes" });
  fs.writeFileSync(file, JSON.stringify(all));
  assert.deepEqual(own(ids, open()), [false, false, false, false, false, true, false]);

  const [first] = ids, inTheWay = wall(file);
  assert.throws(() => s.setOwn(first), (e) => e.status === 507 && e.code === "room" && /couldn't write this down/.test(e.message));
  assert.deepEqual([own([first]), own([first], open())], [[false], [false]]);
  inTheWay();
  s.setOwn(first);
  assert.deepEqual([own([first]), own([first], open())], [[true], [true]]);

  // The same with one that is paired at home: a file of version 0.4.0 has no word about it.
  const at = path.join(tempDir(), "devices.json"), d = new Devices(at), { id } = d.add("Ada's iPhone", "", "ios").device, again = () => new Devices(at).isOwn(id);
  assert.deepEqual([d.isOwn(id), JSON.stringify(d.list).includes("own"), d.isOwn("nobody")], [false, false, false]);
  const full = wall(at);
  assert.throws(() => d.setOwn(id), { status: 507, code: "room" });
  assert.deepEqual([d.isOwn(id), again()], [false, false]);
  full();
  d.setOwn(id);
  assert.deepEqual([d.isOwn(id), again()], [true, true]);
  for (const word of [false, 1, "true", null, {}]) {
    fs.writeFileSync(at, JSON.stringify(d.list.map((x) => ({ ...x, own: word }))));
    assert.equal(again(), false, `${word} isn't it`);
  }
  assert.ok(!JSON.stringify([d.all, d.public(d.get(id)), d.add("Kitchen browser")]).includes("own"));
});

test("a phone's own words, where the model may read them", () => {
  assert.deepEqual(["Ada’s iPhone (old)", "Zoë, 2. \u202eweb: `x` <b>$(y)", "x".repeat(50)].map(plainName), ["Ada’s iPhone (old)", "Zoë 2. web x b(y)", "x".repeat(40)]);
});

test("phones paired before keys are dropped", () => {
  const file = path.join(tempDir(), "devices.json");
  fs.writeFileSync(file, JSON.stringify([{ id: "old", name: "Old", tokenHash: "ab".repeat(32) }]));
  assert.equal(new Devices(file).get("old"), null);
});

test("ten failures lock an address out", () => {
  const t = new Throttle(10, 60e3);
  for (let i = 0; i < 9; i++) t.fail("1.2.3.4");
  assert.ok(!t.blocked("1.2.3.4"));
  t.fail("1.2.3.4");
  assert.ok(t.blocked("1.2.3.4"));
  assert.ok(!t.blocked("5.6.7.8"));
});
