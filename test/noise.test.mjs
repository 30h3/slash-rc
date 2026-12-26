// The handshake against published test vectors, and what it refuses.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Handshake, keyPair } from "../web/noise.js";

const { vectors } = JSON.parse(fs.readFileSync(new URL("./fixtures/noise-vectors.json", import.meta.url), "utf8"));
const hex = (s) => new Uint8Array(Buffer.from(s || "", "hex"));
const text = (b) => Buffer.from(b).toString("hex");
const pair = (s) => (s ? keyPair(hex(s)) : null);

for (const v of vectors) {
  test(`${v.protocol_name} (${v.source})`, () => {
    const name = /^Noise_(.+?)_/.exec(v.protocol_name)[1];
    const side = (who, initiator) => new Handshake(name, { initiator, prologue: hex(v[`${who}_prologue`]), s: pair(v[`${who}_static`]), rs: v[`${who}_remote_static`] ? hex(v[`${who}_remote_static`]) : null, psks: (v[`${who}_psks`] || []).map(hex), e: pair(v[`${who}_ephemeral`]) });
    const a = side("init", true), b = side("resp", false);
    v.messages.forEach((m, i) => {
      const [from, to] = i % 2 === 0 ? [a, b] : [b, a];
      const payload = hex(m.payload), handshake = !from.done;
      const wire = handshake ? from.write(payload) : from.tx.seal(new Uint8Array(0), payload);
      assert.equal(text(wire), m.ciphertext, `message ${i + 1}`);
      assert.equal(text(handshake ? to.read(wire) : to.rx.open(new Uint8Array(0), wire)), m.payload, `payload ${i + 1}`);
    });
    assert.ok(a.done && b.done);
    assert.equal(text(a.hash), text(b.hash));
    if (v.handshake_hash) assert.equal(text(a.hash), v.handshake_hash);
  });
}

const psk = crypto.getRandomValues(new Uint8Array(32));
function kk(over = {}, other = {}) {
  const phone = keyPair(), computer = keyPair();
  const prologue = new TextEncoder().encode("same");
  return {
    phone, computer,
    a: new Handshake("KKpsk0", { initiator: true, prologue, s: phone, rs: computer.public, psks: [psk], ...over }),
    b: new Handshake("KKpsk0", { initiator: false, prologue, s: computer, rs: phone.public, psks: [psk], ...other }),
  };
}

test("a handshake fails when anything the two sides should share differs", () => {
  const { a, b } = kk();
  b.read(a.write());
  a.read(b.write());
  assert.equal(text(a.hash), text(b.hash));
  assert.equal(text(b.rx.open(new Uint8Array(0), a.tx.seal(new Uint8Array(0), hex("aabb")))), "aabb");

  for (const [what, x] of [
    ["the prologue", kk({}, { prologue: new TextEncoder().encode("other") })],
    ["the pre-shared key", kk({}, { psks: [new Uint8Array(32)] })],
    ["the phone's key", kk({}, { rs: keyPair().public })],
    ["the computer's key", kk({ rs: keyPair().public })],
  ]) assert.throws(() => x.b.read(x.a.write()), `${what} differs`);
});

test("altered, cut, repeated or misplaced handshake messages are refused", () => {
  const first = (x) => x.a.write();
  for (const at of [0, 31, 32, 47]) {
    const x = kk(), m = first(x);
    m[at] ^= 1;
    assert.throws(() => x.b.read(m), `byte ${at}`);
  }
  const x = kk(), m = first(x);
  assert.throws(() => kk().b.read(m.slice(0, 20)), /cut short/);
  assert.throws(() => x.a.write(), /out of turn/);
  assert.throws(() => x.b.write(), /out of turn/);
  x.b.read(m);
  assert.throws(() => x.b.read(m), /out of turn/);
  // A public key that would give a predictable secret.
  const y = kk();
  assert.throws(() => y.b.read(new Uint8Array(48)));
});

test("frames open once, in order, in their own direction only", () => {
  const { a, b } = kk();
  b.read(a.write());
  a.read(b.write());
  const ad = new Uint8Array(0), one = a.tx.seal(ad, hex("01")), two = a.tx.seal(ad, hex("02"));
  assert.throws(() => b.rx.open(ad, two), "the second before the first");
  assert.throws(() => a.rx.open(ad, one), "sent back to where it came from");
  assert.equal(text(b.rx.open(ad, one)), "01");
  assert.throws(() => b.rx.open(ad, one), "the same one again");
  assert.equal(text(b.rx.open(ad, two)), "02");
  // Another connection between the same two has other keys.
  const next = kk();
  next.b.read(next.a.write());
  next.a.read(next.b.write());
  assert.throws(() => next.b.rx.open(ad, one));
});
