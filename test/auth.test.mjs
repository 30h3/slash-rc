import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Devices, Pairing, Throttle } from "../lib/auth.mjs";

test("a pairing code works once", () => {
  const p = new Pairing(10);
  const { code } = p.create();
  assert.ok(p.consume(code));
  assert.ok(!p.consume(code));
  assert.ok(!p.consume("x".repeat(24)));
  assert.ok(!p.consume(undefined));
});

test("an expired pairing code is refused", () => {
  const p = new Pairing(0);
  const { code } = p.create();
  assert.ok(!p.consume(code));
});

test("device tokens are stored hashed, checked, revoked", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "slrc-")), "devices.json");
  const d = new Devices(file);
  const { token, device } = d.add("Test phone");
  assert.match(token, /^slrc_[A-Za-z0-9_-]{43}$/);
  const raw = fs.readFileSync(file, "utf8");
  assert.ok(!raw.includes(token), "the token itself is never written");
  assert.equal(new Devices(file).check(token)?.id, device.id);
  assert.equal(d.check(token.slice(0, -1) + (token.endsWith("A") ? "B" : "A")), null);
  assert.equal(d.check("nope"), null);
  assert.ok(d.revoke(device.id));
  assert.equal(new Devices(file).check(token), null);
});

test("ten failures lock an address out", () => {
  const t = new Throttle(10, 60e3);
  for (let i = 0; i < 9; i++) t.fail("1.2.3.4");
  assert.ok(!t.blocked("1.2.3.4"));
  t.fail("1.2.3.4");
  assert.ok(t.blocked("1.2.3.4"));
  assert.ok(!t.blocked("5.6.7.8"));
});
