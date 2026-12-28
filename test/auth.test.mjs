import { tempDir } from "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Devices, Pairing, Throttle } from "../lib/auth.mjs";
import { ChatStore } from "../lib/chat/store.mjs";
import { CloudStore } from "../lib/cloud/store.mjs";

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
