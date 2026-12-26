import "./support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { newKey, open, seal } from "../lib/seal.mjs";
import * as encode from "../web/encode.js";
import * as sealed from "../web/seal.js";

const phone = { ...encode, ...sealed };

const value = { m: "POST", t: 1766600000000, r: "abcDEF123_-x", b: { text: "héllo ✓\nline two" } };

test("the daemon opens what it sealed, and only with the same key and label", () => {
  const key = newKey();
  const blob = seal(key, "/api/send", value);
  assert.match(blob, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(open(key, "/api/send", blob), value);
  assert.equal(open(key, "/api/other", blob), null, "another label");
  assert.equal(open(newKey(), "/api/send", blob), null, "another key");
  assert.notEqual(seal(key, "/api/send", value), blob, "a fresh nonce every time");
});

test("an altered or cut blob doesn't open", () => {
  const key = newKey();
  const blob = seal(key, "x", value);
  const buf = Buffer.from(blob, "base64url");
  for (const at of [0, 11, 12, buf.length - 17, buf.length - 1]) {
    const bad = Buffer.from(buf);
    bad[at] ^= 1;
    assert.equal(open(key, "x", bad.toString("base64url")), null, `byte ${at} flipped`);
  }
  assert.equal(open(key, "x", blob.slice(0, 20)), null);
  assert.equal(open(key, "x", "not base64!"), null);
  assert.equal(open(key, "x", ""), null);
});

test("the phone's noble code and the daemon's Node code agree both ways", () => {
  const key = newKey();
  const k = new Uint8Array(key);
  assert.deepEqual(phone.open(k, "r:abc", seal(key, "r:abc", value)), value);
  assert.deepEqual(open(key, "r:abc", phone.seal(k, "r:abc", value)), value);
  assert.equal(phone.open(k, "r:abd", seal(key, "r:abc", value)), null);
  assert.equal(open(key, "r:abd", phone.seal(k, "r:abc", value)), null);
  const big = { d: "x".repeat(200000) };
  assert.deepEqual(open(key, "s", phone.seal(k, "s", big)), big);
  assert.deepEqual(phone.open(k, "s", seal(key, "s", big)), big);
});

test("the phone's base64url matches Node's", () => {
  const bytes = new Uint8Array(Array.from({ length: 257 }, (_, i) => (i * 37) & 255));
  for (const n of [0, 1, 2, 3, 31, 32, 33, 257]) {
    const b = bytes.subarray(0, n);
    assert.equal(phone.toB64u(b), Buffer.from(b).toString("base64url"));
    assert.deepEqual(phone.fromB64u(Buffer.from(b).toString("base64url")), b);
  }
});
