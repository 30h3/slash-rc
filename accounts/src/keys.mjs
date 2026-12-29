// What the service does with its two own keys, and how it checks a computer's.
import { fromB64u, isKey, toB64u } from "../../web/encode.js";
import { fingerprint, proofOf } from "../../lib/cloud/proof.mjs";
import { DAY } from "./store.mjs";

const utf8 = (text) => new TextEncoder().encode(text);
const PASS_SEC = 3 * DAY, ROOMS = 3; // a pass: how long it's good for, and how many computers may be connected with it at once

// SEAL: what somebody takes along to GitHub and back, closed so that nobody can read or change it.
const box = (env) => crypto.subtle.importKey("raw", fromB64u(env.SEAL), "AES-GCM", false, ["encrypt", "decrypt"]);
const how = (iv) => ({ name: "AES-GCM", iv, additionalData: utf8("slash-rc account state 1") });
export async function seal(env, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), closed = new Uint8Array(await crypto.subtle.encrypt(how(iv), await box(env), utf8(JSON.stringify(value))));
  return toB64u(new Uint8Array([...iv, ...closed]));
}
export async function unseal(env, text) {
  try {
    const all = fromB64u(text);
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(how(all.subarray(0, 12)), await box(env), all.subarray(12))));
  } catch { return null; }
}

// SIGN: the passes that the relay lets computers in by (relay/src/admission.mjs reads them). One says a random number, until when, and how many.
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
