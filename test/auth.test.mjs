import "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Devices, Pairing, Throttle } from "../lib/auth.mjs";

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
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "slrc-")), "devices.json");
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

test("phones paired before keys are dropped", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "slrc-")), "devices.json");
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
