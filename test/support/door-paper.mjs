// docs/cloud/protocol.md, "At the door", a second time: written from that text alone, with Node's own cryptography and nothing of web/. If the two don't say the
// same, the paper or web/door.js is wrong. For whoever writes it a third time there are test/fixtures/door-vectors.json.
import assert from "node:assert/strict";
import crypto from "node:crypto";

const hex = (data) => Buffer.from(data).toString("hex"), unhex = (text) => Buffer.from(text, "hex");
const cat = (...parts) => Buffer.concat(parts.map((part) => Buffer.from(part)));
// The two kinds of door. A run at a guest's has the user names `of` and `as`.
const kind = ({ of, as }) => (of ? { name: "slash-rc guest door v1", first: 2, more: [[0], of, [0], as] } : { name: "slash-rc door v1", first: 1, more: [] });
const sha512 = (...parts) => crypto.createHash("sha512").update(cat(...parts)).digest();
const lv = (x) => { const data = Buffer.from(x), length = []; let n = data.length; for (; n > 127; n = Math.floor(n / 128)) length.push(128 + (n % 128)); return cat([...length, n], data); };

const p = 2n ** 255n - 19n, A = 486662n, mod = (n) => ((n % p) + p) % p;
const pow = (n, e) => (e === 0n ? 1n : mod(pow(mod(n * n), e / 2n) * (e % 2n ? n : 1n)));
const textOf = ({ number, door, visit, host, ...run }) => cat(lv("CPace255"), lv(number), lv(Buffer.alloc(111)), lv(cat(kind(run).name, [0], host, ...kind(run).more)), lv(cat(Buffer.from(door, "base64url"), Buffer.from(visit, "base64url"))));
function pointOf(hash) {
  const r = BigInt(`0x${hex(Buffer.from(hash).reverse())}`) % 2n ** 255n, x = mod(-A * pow(mod(1n + 2n * r * r), p - 2n));
  const isSquare = pow(mod(x * x * x + A * x * x + x), (p - 1n) / 2n) !== p - 1n;
  return unhex((isSquare ? x : mod(-A - x)).toString(16).padStart(64, "0")).reverse();
}

// OpenSSL takes these keys in DER, and throws where the result would be zeros.
const X25519 = (secret, point) => crypto.diffieHellman({
  privateKey: crypto.createPrivateKey({ key: cat(unhex("302e020100300506032b656e04220420"), secret), format: "der", type: "pkcs8" }),
  publicKey: crypto.createPublicKey({ key: cat(unhex("302a300506032b656e032100"), point), format: "der", type: "spki" }),
});

export const frameOf = (json) => {
  let length = 3 + json.length;
  if (length > 256) { const e = Math.floor(Math.log2(length)), step = 2 ** (e - Math.floor(Math.log2(e)) - 1); length = Math.ceil(length / step) * step; }
  const zeros = Math.max(length, 256) - 3 - json.length;
  return cat([1, Math.floor(zeros / 256), zeros % 256], json, Buffer.alloc(zeros));
};
const nonce = (n) => { const all = Buffer.alloc(12); all.writeBigUInt64LE(BigInt(n), 4); return all; };

// One end of a run: "device" or "phone". meet() has all that follows from the other one's point.
export class End {
  constructor(is, run, secret) {
    const text = textOf(run), hash = sha512(text).subarray(0, 32), G = pointOf(hash);
    Object.assign(this, { is, ...kind(run), sid: cat(Buffer.from(run.door, "base64url"), Buffer.from(run.visit, "base64url")), secret, text, hash, G, Y: X25519(secret, G), sealed: 0, opened: 0 });
  }
  meet(theirs) {
    const [Ya, Yb] = this.is === "device" ? [this.Y, theirs] : [theirs, this.Y], K = X25519(this.secret, theirs);
    const ISK = sha512(lv("CPace255_ISK"), lv(this.sid), lv(K), lv(Ya), lv("visit"), lv(Yb), lv("door")), M = sha512("CPaceMac", this.sid, ISK);
    const tag = (Y, about) => crypto.createHmac("sha512", M).update(cat(lv(Y), lv(about))).digest(), key = (about) => Buffer.from(crypto.hkdfSync("sha256", ISK, this.name, about, 32));
    return Object.assign(this, { K, ISK, M, Ta: tag(Ya, "visit"), Tb: tag(Yb, "door"), ka: key("visit"), kb: key("door") });
  }
  isRight(tag) { return crypto.timingSafeEqual(tag, this.is === "device" ? this.Tb : this.Ta); }
  seal(json) {
    const to = crypto.createCipheriv("chacha20-poly1305", this.is === "device" ? this.ka : this.kb, nonce(this.sealed++), { authTagLength: 16 });
    return cat(to.update(frameOf(Buffer.from(json))), to.final(), to.getAuthTag());
  }
  open(sealed) {
    const to = crypto.createDecipheriv("chacha20-poly1305", this.is === "device" ? this.kb : this.ka, nonce(this.opened++), { authTagLength: 16 });
    to.setAuthTag(sealed.subarray(-16));
    const plain = cat(to.update(sealed.subarray(0, -16)), to.final()), json = plain.subarray(3, plain.length - plain.readUInt16BE(1)).toString();
    assert.ok(plain.equals(frameOf(Buffer.from(json))), "it is the frame that this end would have made");
    return json;
  }
  // What this end says for the nth time, and what it takes from the other one: what is sealed in it, or null if the tag isn't right.
  says(n, json) {
    if (this.is === "device") return (n === 0 ? cat([this.first], this.Y) : cat(n === 1 ? this.Ta : [], this.seal(json))).toString("base64url");
    return cat(...(n === 0 ? [this.Y, this.Tb] : []), this.seal(json)).toString("base64url");
  }
  hears(n, text) {
    const said = Buffer.from(text, "base64url");
    if (this.is === "phone" && n === 0) { assert.deepEqual([said.length, said[0]], [33, this.first]); return void this.meet(said.subarray(1)); }
    if (this.is === "device" && n === 0) return this.meet(said.subarray(0, 32)).isRight(said.subarray(32, 96)) ? this.open(said.subarray(96)) : null;
    if (this.is === "phone" && n === 1) return this.isRight(said.subarray(0, 64)) ? this.open(said.subarray(64)) : null;
    return this.open(said);
  }
}

// ---------- the two ends, for one number ----------

const id = () => crypto.randomBytes(16).toString("base64url"), clean = (name) => name.replace(/\p{C}+/gu, " ").trim().slice(0, 40);
// post(path, body) gives what the service answers, or nothing if that got lost: then the same goes again.
const asking = ({ post, sleep }) => async (path, body) => { for (;;) { const answer = await post(path, body); if (answer) return answer; await sleep(1000); } };

// Waits with one number until somebody has let this phone in, and gives { from, codes, missing }. Nothing once three have come.
export async function getsIn({ host, name, show, guest = {}, ...outside }) {
  const asks = asking(outside), door = id(), number = String(crypto.randomInt(1_000_000)).padStart(6, "0"), visits = new Map(), got = { codes: [] };
  await asks("doors", { door, ...guest });
  show(number);
  for (let say = [], over = 0; over < 3;) {
    const { said } = await asks("doors/talk", { door, say, have: [...visits].map(([visit, one]) => [visit, one.heard]), wait: 25 });
    say = [];
    for (const [visit, text] of said) {
      if (!visits.has(visit)) visits.set(visit, { heard: 0, end: new End("phone", { number, door, visit, host, ...guest }, crypto.randomBytes(32)) });
      const one = visits.get(visit);
      if (one.over) { one.heard++; continue; }
      const json = one.end.hears(one.heard++, text);
      if (one.heard === 1) { say.push([visit, 0, one.end.says(0, JSON.stringify({ k: "name", name: clean(name) }))]); continue; }
      if (json === null) { one.over = true; over++; continue; }
      const { from, codes, missing, end } = JSON.parse(json);
      if (from) got.from = clean(from);
      got.codes.push(...codes);
      if (!end) continue;
      await asks("doors/leave", { door, say: [[visit, 1, one.end.says(1, JSON.stringify({ k: "got", codes: got.codes.length }))]] });
      return { ...got, missing: missing.map(clean) };
    }
  }
  return null;
}

// Lets in the phone that shows this number, and gives what that is called and how many codes it has. Nothing if there is none, or not exactly one.
export async function letsIn({ host, from, number, codes, missing, guest, ...outside }) {
  const asks = asking(outside), all = await asks("look", {}), right = [], doors = guest ? all.guests.filter(([, as]) => as === guest.as).map(([door]) => door) : all.doors;
  const waits = new Map(doors.map((door) => { const visit = id(); return [visit, { door, visit, end: new End("device", { number, door, visit, host, ...guest }, crypto.randomBytes(32)) }]; }));
  for (let say = [...waits.values()].map(({ door, visit, end }) => [door, visit, 0, end.says(0)]); waits.size; say = []) {
    const { said, gone, full } = await asks("visits", { say, have: [...waits.values()].map(({ door, visit }) => [door, visit, 0]), wait: 25 });
    for (const [visit, text] of said) { const one = waits.get(visit), json = one.end.hears(0, text); if (json !== null) right.push({ ...one, name: clean(JSON.parse(json).name) }); waits.delete(visit); }
    for (const visit of [...gone, ...full]) waits.delete(visit);
    if (!said.length && !gone.length && !full.length) break;
  }
  if (right.length !== 1) return null;
  const [{ door, visit, end, name }] = right, have = [[door, visit, 1]];
  await asks("visits", { say: [[door, visit, 1, end.says(1, JSON.stringify({ k: "in", from: clean(from), codes: [] }))]], have, wait: 0 });
  const { said: [[, last]] } = await asks("visits", { say: [[door, visit, 2, end.says(2, JSON.stringify({ k: "in", codes, missing, end: true }))]], have, wait: 15 });
  return { name, got: JSON.parse(end.hears(1, last)).codes };
}
