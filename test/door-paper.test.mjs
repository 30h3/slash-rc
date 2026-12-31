// docs/cloud/protocol.md, "At the door", against web/door.js: support/door-paper.mjs is written from that text alone, and the two have to say the same. So do the
// vectors, which are for whoever writes it once more, such as slash-rc's iPhone app. accounts/test/door.test.mjs has both with the real service.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { padded } from "../web/channel.js";
import { generatorText } from "../web/cpace.js";
import { Door, Run, answers, comes, lets, sixDigits } from "../web/door.js";
import { fromB64u, toB64u } from "../web/encode.js";
import { atDoor } from "../web/words.js";
import { End, frameOf } from "./support/door-paper.mjs";

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
const vectors = JSON.parse(read("./fixtures/door-vectors.json")), NAME = "slash-rc door v1", hex = (data) => Buffer.from(data).toString("hex"), unhex = (text) => Buffer.from(text, "hex");

const guests = JSON.parse(read("./fixtures/guest-door-vectors.json")).conversations; // each end with what it takes the two names for, or none at an own phone's door
for (const one of [...vectors.conversations, ...guests]) {
  test(`from the paper alone: ${one.what}`, () => {
    const { device, phone, right, texts } = one, d = new End("device", { ...one, ...device.guest, number: device.number }, unhex(device.a)), q = new End("phone", { ...one, ...phone.guest, number: phone.number }, unhex(phone.b));
    for (const { by, n, json, text } of texts) {
      const [mine, other] = by === "device" ? [d, q] : [q, d];
      if (by === "phone" && n === 0) d.meet(q.Y); // so that the two have all their values, whatever one of them would say next
      assert.equal(mine.says(n, json), text, `${by} ${n}`);
      const heard = other.hears(n, text);
      if (json) assert.equal(heard, right ? json : null, `${by} ${n}`);
    }
    for (const [end, Y, has] of [[d, "Ya", device], [q, "Yb", phone]]) {
      const { number, guest, [end === d ? "a" : "b"]: secret, ...values } = has;
      for (const [name, value] of Object.entries(values)) assert.equal(hex(name === Y ? end.Y : end[name]), value, `${end.is} ${name}`);
      assert.deepEqual(Object.keys(values), ["text", "hash", "G", Y, "K", "ISK", "M", "Ta", "Tb", "ka", "kb"]);
    }
    assert.equal(device.ISK === phone.ISK, right);
  });

  test(`from web/door.js: ${one.what}`, async () => {
    const { host, door, visit, device, phone, right, texts } = one, channel = (g) => (g ? `slash-rc guest door v1\0${host}\0${g.of}\0${g.as}` : `${NAME}\0${host}`), sid = Buffer.concat([fromB64u(door), fromB64u(visit)]);
    const d = await new Run({ number: device.number, host, door, visit, mine: "visit", guest: device.guest }).begin(unhex(device.a)), q = await new Run({ number: phone.number, host, door, visit, mine: "door", guest: phone.guest }).begin(unhex(phone.b));
    await d.meet(q.public);
    await q.meet(d.public);
    for (const { by, n, json, text } of texts) {
      const [mine, other] = by === "device" ? [d, q] : [q, d], message = json && JSON.parse(json), said = fromB64u(text), first = by === "phone" && n === 0, tagged = first ? 32 : 0;
      assert.equal(!json ? comes(mine) : first ? answers(mine, message) : n === 1 && by === "device" ? lets(mine, message) : toB64u(mine.seal(message)), text, `${by} ${n}`);
      if (!json) continue;
      if (first || (n === 1 && by === "device")) assert.equal(await other.check(said.subarray(tagged, tagged + 64)), right);
      if (right) assert.deepEqual(other.open(first ? said.subarray(96) : n === 1 && by === "device" ? said.subarray(64) : said), message);
    }
    for (const has of [device, phone]) assert.equal(hex(generatorText({ password: has.number, channel: channel(has.guest), sid })), has.text);
  });
}

test("numbers, points, frames, and what a phone gives no answer to: the same in both", async () => {
  for (const { random, number } of vectors.numbers) {
    const left = random.map((four) => new Uint8Array(unhex(four))), again = random.map((four) => unhex(four).readUInt32BE()).find((n) => n < 4_294_000_000);
    assert.equal(sixDigits(() => left.shift()), number);
    assert.equal(String(again % 1_000_000).padStart(6, "0"), number);
    assert.equal(left.length, 0);
  }
  for (const one of vectors.points) {
    const { G, hash } = new End("device", one, crypto.randomBytes(32)), { K: ours } = new End("device", one, Buffer.alloc(32, 7)).meet(unhex(G.toString("hex")));
    assert.deepEqual([hex(hash), hex(G)], [one.hash, one.G]);
    assert.equal(hex((await new Run({ ...one, mine: "visit" }).begin(new Uint8Array(32).fill(7))).public), hex(ours), "X25519 of the same secret and the same point");
  }
  assert.deepEqual(vectors.points.map((one) => [one.square, unhex(one.hash)[31] > 127].join()).sort(), ["false,false", "false,true", "true,false", "true,true"]);
  for (const { json, plain } of vectors.frames) assert.deepEqual([padded(3 + json), frameOf(Buffer.alloc(json)).length], [plain, plain]);

  const [{ host, door, visit, phone }] = vectors.conversations, stands = new Door({ store: { load() {}, save() {} } }), who = { number: phone.number, host, door, visit, mine: "door" };
  for (const { what, text } of vectors.unanswered) {
    assert.equal(await stands.answer(who, fromB64u(text)), null, what);
    assert.throws(() => new End("phone", who, crypto.randomBytes(32)).hears(0, text), what);
  }
  assert.ok(await stands.answer(who, fromB64u(vectors.conversations[0].texts[0].text)));
});

test("whoever writes it from the paper and web/door.js understand each other, as either end", async () => {
  for (let i = 0; i < 24; i++) {
    const door = toB64u(crypto.randomBytes(16)), visit = toB64u(crypto.randomBytes(16)), shown = sixDigits(), typed = i % 3 ? shown : sixDigits(), host = i % 2 ? "account.example.org" : "127.0.0.1:20250", right = typed === shown;
    const name = { k: "name", name: "x".repeat(i * 20) }, into = { k: "in", from: "studio", codes: ["#c=1.x.y"] }, got = { k: "got", codes: i };
    // Theirs is the device, ours the phone.
    const d = new End("device", { number: typed, door, visit, host }, crypto.randomBytes(32)), q = await new Run({ number: shown, host, door, visit, mine: "door" }).begin(new Uint8Array(crypto.randomBytes(32)));
    await q.meet(fromB64u(d.says(0)).subarray(1));
    assert.equal(d.hears(0, answers(q, name)), right ? JSON.stringify(name) : null);
    const second = fromB64u(d.says(1, JSON.stringify(into)));
    assert.equal(await q.check(second.subarray(0, 64)), right);
    if (right) assert.deepEqual([q.open(second.subarray(64)), d.hears(1, toB64u(q.seal(got)))], [into, JSON.stringify(got)]);
    // And the other way round.
    const e = await new Run({ number: typed, host, door, visit, mine: "visit" }).begin(new Uint8Array(crypto.randomBytes(32))), r = new End("phone", { number: shown, door, visit, host }, crypto.randomBytes(32));
    r.hears(0, comes(e));
    const first = fromB64u(r.says(0, JSON.stringify(name)));
    await e.meet(first.subarray(0, 32));
    assert.equal(await e.check(first.subarray(32, 96)), right);
    assert.equal(r.hears(1, lets(e, into)), right ? JSON.stringify(into) : null);
    if (right) assert.deepEqual([e.open(first.subarray(96)), e.open(fromB64u(r.says(1, JSON.stringify(got))))], [name, got]);
  }
});

test("the paper's tables: how long each text is, and what can go wrong at either end", () => {
  const paper = read("../docs/cloud/protocol.md"), part = paper.slice(paper.indexOf("### At the door\n"), paper.indexOf("### Revoking\n"));
  const rows = (after) => { const lines = part.slice(part.indexOf(after)).split("\n"), begin = lines.findIndex((line) => /^\|[-|]+\|$/.test(line)) + 1; return lines.slice(begin, lines.findIndex((line, i) => i > begin && !line.startsWith("|"))).map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim())); };
  const [{ texts }] = vectors.conversations, lengths = rows("**What the two say.**").map(([by, n, , size, characters]) => [by.toLowerCase(), parseInt(n, 10), parseInt(size, 10), Number(characters)]);
  assert.deepEqual(lengths.sort(), texts.filter((one) => one.n < 3).map(({ by, n, text }) => [by, n, fromB64u(text).length, text.length]).sort());
  for (const [at, table, count] of [["phone", "| The phone | |", 8], ["device", "| The device | |", 11]]) {
    const codes = rows(table).map(([code]) => code.replaceAll("`", ""));
    assert.deepEqual([codes.length, codes.filter((code) => !atDoor(at, code))], [count, []]);
  }
});

test("an end at a guest's door and one at an own phone's have nothing in common but the number, and the phone doesn't even answer", async () => {
  const { mixed } = JSON.parse(read("./fixtures/guest-door-vectors.json"));
  assert.deepEqual(mixed.map((one) => [!!one.device.guest, !!one.phone.guest]), [[false, true], [true, false]]);
  for (const { what, first, device, phone, ...one } of mixed) {
    const d = new End("device", { ...one, ...device.guest, number: device.number }, unhex(device.a)), q = new End("phone", { ...one, ...phone.guest, number: phone.number }, unhex(phone.b));
    assert.equal(d.says(0), first);
    assert.throws(() => q.hears(0, first), what);
    d.meet(q.Y); q.meet(d.Y);
    for (const [end, has] of [[d, device], [q, phone]]) for (const value of ["text", "hash", "G", "K", "ISK", "M", "Ta", "Tb", "ka", "kb"]) assert.equal(hex(end[value]), has[value], `${what}: ${value}`);
    for (const value of ["text", "G", "K", "ISK", "Ta", "Tb", "ka", "kb"]) assert.notEqual(device[value], phone[value]);
    const stands = new Door({ store: { load() {}, save() {} } });
    assert.equal(await stands.answer({ ...one, number: phone.number, mine: "door", guest: phone.guest }, fromB64u(first)), null);
  }
});
