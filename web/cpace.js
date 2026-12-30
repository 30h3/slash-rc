// CPace: two ends that know the same short password agree on a strong key. Whoever listens learns nothing about the password, and whoever takes the
// place of one of them has one guess at it for each run. This is the suite CPACE-X25519-SHA512 of draft-irtf-cfrg-cpace-21
// (https://www.ietf.org/archive/id/draft-irtf-cfrg-cpace-21.txt), for an end that begins, `a`, and one that answers, `b`, with the tags of its section
// 10.4, which here are HMAC-SHA-512. test/cpace.test.mjs checks it against the vectors there.
//
// The phone's browser and the daemon run this same file. The key is good for nothing before the other end's tag has been checked.
import { bytes, concat } from "./noise.js";
import { x25519 } from "./vendor/noble-cloud.js";

const NAME = "CPace255", BLOCK = 128; // bytes that SHA-512 takes at a time
const P = 2n ** 255n - 19n, A = 486662n; // the curve: y² = x³ + A x² + x, over the numbers up to P

const sha512 = async (...parts) => new Uint8Array(await crypto.subtle.digest("SHA-512", concat(...parts)));

// Data after its length, seven bits of it in a byte, the lowest first, and the eighth bit where another byte of it follows.
function sized(data) {
  const length = [];
  let n = data.length;
  for (; n > 127; n >>= 7) length.push((n & 127) | 128);
  return concat(new Uint8Array([...length, n]), data);
}
export const list = (...parts) => concat(...parts.map((part) => sized(bytes(part))));

// The password and all that both ends have to agree on, as one text. The zeros fill the first block that is hashed, so that the password has it to itself.
export function generatorText({ password, channel, sid }) {
  const zeros = Math.max(0, BLOCK - list(password).length - list(NAME).length - 1);
  return list(NAME, password, new Uint8Array(zeros), channel, sid);
}

function power(base, n) {
  let out = 1n;
  for (let b = base % P; n; n >>= 1n, b = (b * b) % P) if (n & 1n) out = (out * b) % P;
  return out;
}
const mod = (n) => ((n % P) + P) % P;

// Elligator 2: any number becomes a point of the curve, and nobody knows how that point comes from another one. The divisor is never 0, because no
// square is -1/2 here.
function pointOf(r) {
  const x = mod(-A * power(1n + 2n * r * r, P - 2n));
  return power(x * x * x + A * x * x + x, (P - 1n) / 2n) === P - 1n ? mod(-x - A) : x;
}

// The point that this password stands for, in this one run. A number takes this a little longer or shorter; a password that is good for minutes and a
// few guesses gives nothing away by that.
export async function generator(who) {
  const number = (await sha512(generatorText(who))).subarray(0, 32).reduceRight((n, byte) => (n << 8n) | BigInt(byte), 0n);
  const x = pointOf(number % 2n ** 255n);
  return Uint8Array.from({ length: 32 }, (_, i) => Number((x >> BigInt(8 * i)) & 255n));
}

// One end's message, `public`, and the secret behind it, which is good for one run and never for a second one.
// password, channel (which protocol this is, and where) and sid (this one run): text or bytes, the same at both ends.
export async function start(who, secret = crypto.getRandomValues(new Uint8Array(32))) {
  return { secret, public: x25519.scalarMult(secret, await generator(who)) };
}

// a, b: { public, about } of the end that begins and of the one that answers. mine: which one this is. Throws if the other end's message is a point
// that makes the key predictable. `key` is 64 bytes. `tag` goes to the other end; check() says whether the other end's own is right, and so whether
// it had the same password. Only then may the key be used for anything.
export async function finish({ sid, secret, mine, a, b }) {
  const shared = x25519.scalarMult(secret, (mine === "a" ? b : a).public);
  const said = { a: list(a.public, a.about), b: list(b.public, b.about) };
  const key = await sha512(list("CPace255_ISK", sid, shared), said.a, said.b);
  const own = await crypto.subtle.importKey("raw", await sha512(bytes("CPaceMac"), bytes(sid), key), { name: "HMAC", hash: "SHA-512" }, false, ["sign", "verify"]);
  return {
    key,
    tag: new Uint8Array(await crypto.subtle.sign("HMAC", own, said[mine])),
    check: (tag) => crypto.subtle.verify("HMAC", own, tag, said[mine === "a" ? "b" : "a"]),
  };
}
