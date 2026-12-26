// The encrypted channel, over a pair of plain pipes: what gets through, and everything that ends it.
import assert from "node:assert/strict";
import test from "node:test";
import { Channel, PAIRING, SESSION, TO_COMPUTER, answer, dial, padded } from "../web/channel.js";
import { keyPair } from "../web/noise.js";

const who = { relay: "relay.example.invalid", room: "r".repeat(22), device: "phone-1" };
const psk = crypto.getRandomValues(new Uint8Array(32));

// Two ends of a line, as web/relay.js gives them. `wire` sees each frame and may change it.
function lines(wire = (f) => f) {
  const end = () => ({ got: [], async next() { while (!this.got.length) await new Promise((r) => { this.wake = r; }); return this.got.shift(); } });
  const a = end(), b = end();
  const to = (x, from) => (data) => { const f = wire(new Uint8Array(data), from); if (f) { x.got.push(f); x.wake?.(); } };
  a.send = to(b, "phone");
  b.send = to(a, "computer");
  return [a, b];
}

async function session({ wire, phone = {}, computer = {} } = {}) {
  const p = keyPair(), c = keyPair();
  const [a, b] = lines(wire);
  const [x, y] = await Promise.all([dial(a, SESSION, { ...who, ...phone.who }, { s: p, rs: c.public, psk, ...phone }), answer(b, SESSION, { ...who, ...computer.who }, { s: c, rs: p.public, psk, ...computer })]);
  return [x.channel, y.channel];
}
const through = (from, to, message) => { let out; for (const f of from.pack(message)) out = to.take(f); return out; };

test("messages of every size arrive whole, both ways", async () => {
  const [phone, computer] = await session();
  for (const n of [0, 1, 200, 60000 - 9, 60000 - 8, 60000 - 7, 150000]) {
    const m = { k: "x", t: "a".repeat(n) };
    assert.deepEqual(through(phone, computer, m), m);
  }
  const big = { k: "ev", t: "界".repeat(1200000) }; // 3.6 MB
  assert.deepEqual(through(computer, phone, big), big);
  assert.throws(() => through(phone, computer, { t: "a".repeat(TO_COMPUTER) }), /too long/);
});

test("an answer's size on the wire doesn't say what it is", async () => {
  const [phone] = await session();
  const size = (m) => phone.pack(m).map((f) => f.length);
  const sid = "0b0f7c1e-3c5e-4a7e-9d0e-1f2a3b4c5d6e";
  const say = (b) => size({ k: "req", id: 12, m: "POST", p: "/api/pending/AbCdEfGhIjKl", b: { sid, epoch: "AbCdEfGhIjKl", ...b } });
  assert.deepEqual(say({ decision: "allow" }), say({ decision: "deny" }));
  assert.deepEqual(say({ decision: "session" }), say({ decision: "leave" }));
  for (let n = 1; n < 61000; n += 7) assert.ok(padded(n) >= n && padded(n) <= Math.max(256, n * 1.12), `padding ${n}`);
  assert.ok(padded(60003) + 16 <= 65535);
});

test("pairing: each end learns the other's key, name and the same fingerprint", async () => {
  const p = keyPair(), c = keyPair(), code = crypto.getRandomValues(new Uint8Array(32));
  const [a, b] = lines();
  const pair = { relay: who.relay, room: who.room };
  const [x, y] = await Promise.all([dial(a, PAIRING, pair, { s: p, psk: code, hello: { name: "Phone" } }), answer(b, PAIRING, pair, { s: c, psk: code, hello: { name: "Computer" } })]);
  assert.deepEqual([x.about, y.about], [{ name: "Computer" }, { name: "Phone" }]);
  assert.deepEqual(y.key, p.public);
  assert.deepEqual(x.channel.hash, y.channel.hash);
  assert.deepEqual(through(x.channel, y.channel, { k: "hi" }), { k: "hi" });
});

test("a connection for another relay, computer, phone, purpose or version never opens", async () => {
  const over = (x) => assert.rejects(Promise.race([x, new Promise((_, no) => setTimeout(() => no(new Error("nothing came back")), 300))]));
  await over(session({ computer: { who: { relay: "other.example.invalid" } } }));
  await over(session({ computer: { who: { room: "x".repeat(22) } } }));
  await over(session({ computer: { who: { device: "phone-2" } } }));
  await over(session({ computer: { psk: new Uint8Array(32) } }));
  for (const [i, v] of [[0, 2], [1, PAIRING]]) await assert.rejects(session({ wire: (f, from) => { if (from === "phone") f[i] = v; return f; } }), /another version or purpose/);
});

test("altered, repeated, dropped, reordered and returned frames end the connection", async () => {
  const fresh = async () => { const [p, c] = await session(); return { p, c, one: p.pack({ n: 1 })[0], two: p.pack({ n: 2 })[0] }; };
  for (const at of [0, 5, 200, 271]) { const x = await fresh(); x.one[at] ^= 1; assert.throws(() => x.c.take(x.one), `byte ${at}`); }
  let x = await fresh();
  assert.deepEqual(x.c.take(x.one), { n: 1 });
  assert.throws(() => x.c.take(x.one), "repeated");
  x = await fresh();
  assert.throws(() => x.c.take(x.two), "one was dropped");
  x = await fresh();
  assert.throws(() => x.p.take(x.one), "its own frame, sent back");
  x = await fresh();
  assert.throws(() => x.c.take(x.one.subarray(0, 100)), "cut short");
  const [, other] = await session();
  assert.throws(() => other.take(new Uint8Array(272)), "from nowhere");
});

test("frames that open but break the format are refused", async () => {
  // A sender with the right keys that builds its frames by hand.
  const send = async (plain) => { const [p, c] = await session(); return () => c.take(p.tx.seal(new Uint8Array(0), plain)); };
  const plain = (flags, pad, data, size = 256) => { const b = new Uint8Array(size); b.set([flags, pad >> 8, pad & 255]); b.set(new TextEncoder().encode(data), 3); return b; };
  assert.deepEqual((await send(plain(1, 256 - 3 - 7, '{"a":1}')))(), { a: 1 });
  for (const [what, p] of [
    ["an unknown flag", plain(2, 246, '{"a":1}')], ["more padding than frame", plain(1, 300, "{}")], ["no head", new Uint8Array(2)], ["nothing at all", new Uint8Array(0)],
    ["not JSON", plain(1, 246, "{a:1}xx")], ["not an object", plain(1, 251, "[]")], ["null", plain(1, 249, "null")], ["not UTF-8", (() => { const b = plain(1, 246, '{"a":1}'); b[5] = 0xff; return b; })()],
    ["a short piece that isn't the last", plain(0, 246, '{"a":1}')],
  ]) assert.throws(await send(p), what);
});
