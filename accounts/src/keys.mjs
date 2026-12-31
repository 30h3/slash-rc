// What the service does with its own keys, and how it checks a computer's.
import { fromB64u, isKey, toB64u } from "../../web/encode.js";
import { wordsOf } from "../../lib/cloud/names.mjs";
import { fingerprint, proofOf } from "../../lib/cloud/proof.mjs";
import { DAY } from "./store.mjs";

const utf8 = (text) => new TextEncoder().encode(text);
const PASS_SEC = 3 * DAY, ROOMS = 3; // a pass: how long it's good for, and how many computers may be connected with it at once

// SEAL: what somebody takes along to GitHub and back, and a computer's link, closed so that nobody can read or change them. Neither can pass for the
// other. Each has one spelling only, so that what has been used once can be known again.
const box = (env) => crypto.subtle.importKey("raw", fromB64u(env.SEAL), "AES-GCM", false, ["encrypt", "decrypt"]);
const how = (iv, what) => ({ name: "AES-GCM", iv, additionalData: utf8(`slash-rc account ${what} 1`) });
async function close(env, bytes, what) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), closed = new Uint8Array(await crypto.subtle.encrypt(how(iv, what), await box(env), bytes));
  return toB64u(new Uint8Array([...iv, ...closed]));
}
async function open(env, text, what) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]{40,1400}$/.test(text)) return null;
  try {
    const all = fromB64u(text);
    return toB64u(all) === text ? new Uint8Array(await crypto.subtle.decrypt(how(all.subarray(0, 12), what), await box(env), all.subarray(12))) : null;
  } catch { return null; }
}
export const seal = (env, value) => close(env, utf8(JSON.stringify(value)), "state");
export async function unseal(env, text) {
  try { return JSON.parse(new TextDecoder().decode(await open(env, text, "state"))); } catch { return null; }
}

// A computer's link: its key and the second at which the link ends, and nothing is written down for it. 86 letters.
export async function linkFor(env, key, until) {
  const bytes = new Uint8Array(36);
  bytes.set(fromB64u(key));
  new DataView(bytes.buffer).setUint32(32, until);
  return close(env, bytes, "link");
}
export async function linkOf(env, text) {
  const bytes = await open(env, text, "link");
  return bytes?.length === 36 ? { key: toB64u(bytes.subarray(0, 32)), until: new DataView(bytes.buffer, bytes.byteOffset).getUint32(32) } : null;
}

// TICKET: makes two things of somebody, from who vouches for them and their number there. So both are the same after they delete their account and sign up
// again, and nobody can tell whose they are without this key or the database.
async function madeOf(env, what, { by, who }) {
  const own = await crypto.subtle.importKey("raw", fromB64u(env.TICKET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", own, utf8(`slash-rc ${what} v1\0${by}\0${who}`)));
}
// The number that stands for them in their passes: the relay counts their places and their traffic, and shuts them out, by that one.
export async function ticketFor(env, them) {
  const n = (await madeOf(env, "ticket", them)).subarray(0, 16).reduce((all, byte) => all * 256n + BigInt(byte), 0n) % 10n ** 20n;
  return String(n).padStart(20, "0").match(/.{4}/g).join("-");
}
// A name for somebody whose own we don't know: two words, as a computer has them, in the form that computers take a name in. It tells their account from
// somebody else's by sight, and proves nothing: one in 65536 has the same.
export const nameFor = async (env, them) => wordsOf(toB64u(await madeOf(env, "name", them))).replace(" ", "-");

// Somebody as they are remembered beyond their account, and so in two ways that can't be put together: for the days on which they picked a user name, and for each
// person who has blocked them or said no to them. id: that person's in our database, which is another one for each account.
export const pickerOf = async (env, them) => toB64u(await madeOf(env, "names", them));
export const strangerOf = async (env, id, them) => toB64u(await madeOf(env, `stranger ${id}`, them));

// A user name as it is remembered while nobody else can have it. A fingerprint alone could be found out by trying names.
export async function markOf(env, handle) {
  const own = await crypto.subtle.importKey("raw", fromB64u(env.TICKET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toB64u(new Uint8Array(await crypto.subtle.sign("HMAC", own, utf8(`slash-rc handle v1\0${handle}`))));
}

// SIGN: the passes that the relay lets computers in by (relay/src/admission.mjs reads them). One says the ticket, until when, and how many.
export async function passFor(env, { ticket, until }, sec) {
  const x = Math.min(sec + PASS_SEC, until == null ? Infinity : (until + 1) * DAY);
  const own = await crypto.subtle.importKey("jwk", JSON.parse(env.SIGN), "Ed25519", false, ["sign"]);
  const payload = toB64u(utf8(JSON.stringify({ i: ticket, x, r: ROOMS })));
  return { pass: `rc1.${payload}.${toB64u(new Uint8Array(await crypto.subtle.sign("Ed25519", own, utf8(`slash-rc invite v1\0${payload}`))))}`, until: x };
}

// Five numbers look like a public key, but nobody has a private one for them: the points of the curve that come to nothing when they are added
// up eight times. Some versions of the libraries underneath take signatures for those that anybody can write.
const P = 2n ** 255n - 19n, EIGHTH = 2707385501144840649318225287225658788936804267575313519463743609750303402022n, NOBODYS = new Set([0n, 1n, P - 1n, EIGHTH, P - EIGHTH]);
export const isNobodys = (key) => NOBODYS.has((fromB64u(key).reduceRight((n, byte) => n * 256n + BigInt(byte), 0n) % 2n ** 255n) % P);

// Whether this looks like a request that a computer signed. Costs nothing, so it comes first.
export const looksSigned = ({ key, at, proof }) => isKey(key) && !isNobodys(key) && Number.isSafeInteger(at) && typeof proof === "string" && /^[A-Za-z0-9_-]{86}$/.test(proof);

export async function isSigned({ key, at, proof }, { what, host, claim }) {
  try {
    const own = await crypto.subtle.importKey("raw", fromB64u(key), "Ed25519", false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", own, fromB64u(proof), proofOf({ what, host, key, at, claim: claim && await fingerprint(claim) }));
  } catch { return false; }
}
