// The exchange behind the number at the door, against the vectors published with it, and what it refuses.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { finish, generator, generatorText, list, start } from "../web/cpace.js";
import { x25519 } from "../web/vendor/noble-cloud.js";

const { run, multiplied } = JSON.parse(fs.readFileSync(new URL("./fixtures/cpace-vectors.json", import.meta.url), "utf8"));
const hex = (s) => new Uint8Array(Buffer.from(s, "hex")), text = (b) => Buffer.from(b).toString("hex");
const who = { password: hex(run.password), channel: hex(run.channel), sid: hex(run.sid) };

test("a list says each part's length first, seven bits in a byte", () => {
  assert.equal(text(list("1234", "5", "", "678")), "043132333401350003363738");
  for (const [n, length] of [[0, "00"], [127, "7f"], [128, "8001"], [300, "ac02"], [16384, "808001"]]) assert.equal(text(list(new Uint8Array(n))), length + "00".repeat(n), `${n} bytes`);
});

test("CPACE-X25519-SHA512, every value of the published run", async () => {
  assert.equal(text(generatorText(who)), run.generator_text);
  assert.equal(text(await generator(who)), run.generator);
  const a = { ...await start(who, hex(run.secret_a)), about: hex(run.about_a) }, b = { ...await start(who, hex(run.secret_b)), about: hex(run.about_b) };
  assert.deepEqual([text(a.public), text(b.public)], [run.public_a, run.public_b]);
  assert.equal(text(x25519.scalarMult(a.secret, b.public)), run.shared);
  for (const mine of ["a", "b"]) {
    const { key } = await finish({ sid: who.sid, secret: (mine === "a" ? a : b).secret, mine, a, b });
    assert.equal(text(key), run.key, `as ${mine}`);
  }
});

test("a point that makes the key predictable ends it, for either end, and the odd ones give what is published", async () => {
  const secret = hex(multiplied.secret), ours = { public: hex(run.public_a), about: "" };
  assert.equal(multiplied.points.filter((p) => !p.result).length, 7);
  for (const { name, point, result } of multiplied.points) {
    const theirs = { public: hex(point), about: "" };
    const both = [{ mine: "a", a: ours, b: theirs }, { mine: "b", a: theirs, b: ours }].map((more) => () => finish({ sid: who.sid, secret, ...more }));
    if (result) assert.equal(text(x25519.scalarMult(secret, hex(point))), result, name);
    for (const go of both) await (result ? go() : assert.rejects(go, name));
  }
  for (const n of [0, 31, 33]) await assert.rejects(finish({ sid: who.sid, secret, mine: "a", a: ours, b: { public: new Uint8Array(n).fill(9), about: "" } }), `${n} bytes`);
});

// Both ends of a run. as, bs: what one of them has that is different.
async function both({ as = {}, bs = {}, abouts = ["visit", "door"], seen = {} } = {}) {
  const same = { password: "482913", channel: "a test", sid: "one run" }, one = { ...same, ...as }, two = { ...same, ...bs };
  const a = { ...await start(one), about: abouts[0] }, b = { ...await start(two), about: abouts[1] };
  return {
    a, b,
    first: await finish({ sid: one.sid, secret: a.secret, mine: "a", a, b: { ...b, ...seen.byA } }),
    second: await finish({ sid: two.sid, secret: b.secret, mine: "b", a: { ...a, ...seen.byB }, b }),
  };
}

test("two ends with the same number have the same key, and each knows it by the other one's tag", async () => {
  const { first, second } = await both();
  assert.equal(text(first.key), text(second.key));
  assert.deepEqual([first.key.length, first.tag.length], [64, 64]);
  assert.deepEqual([await first.check(second.tag), await second.check(first.tag)], [true, true]);
  assert.notEqual(text(first.tag), text(second.tag));
  assert.deepEqual([await first.check(first.tag), await second.check(second.tag)], [false, false], "nobody's own tag, sent back, is the other one's");
  for (const at of [0, 63]) { const tag = second.tag.slice(); tag[at] ^= 1; assert.equal(await first.check(tag), false); }
  for (const tag of [new Uint8Array(0), second.tag.subarray(0, 63), new Uint8Array([...second.tag, 0])]) assert.equal(await first.check(tag), false, `${tag.length} bytes`);
});

test("another number, place, run or role, or a message that was changed on the way: no tag is right, and no key the same", async () => {
  const other = (await start({ password: "482913", channel: "a test", sid: "one run" })).public;
  for (const [what, more] of Object.entries({
    "another number": { bs: { password: "482914" } }, "the number with a space": { bs: { password: "482 913" } }, "another place": { bs: { channel: "another" } }, "another run": { bs: { sid: "two run" } },
    "another first message": { seen: { byB: { public: other } } }, "another answer": { seen: { byA: { public: other } } },
    "another role for the first": { seen: { byB: { about: "door" } } }, "another role for the second": { seen: { byA: { about: "visit" } } },
  })) {
    const { first, second } = await both(more);
    assert.notEqual(text(first.key), text(second.key), what);
    assert.deepEqual([await first.check(second.tag), await second.check(first.tag)], [false, false], what);
  }
});

test("each run has a secret of its own, and the same number another point in each run", async () => {
  const runs = await Promise.all([1, 2, 3].map(() => start(who)));
  assert.equal(new Set(runs.map((r) => text(r.secret))).size, 3);
  assert.equal(new Set(runs.map((r) => text(r.public))).size, 3);
  const points = await Promise.all(["one", "two"].map((sid) => generator({ ...who, sid })));
  assert.notEqual(text(points[0]), text(points[1]));
});
