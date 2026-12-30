// Pairing through a relay: what the QR code holds, and the number that shows a phone and a computer are talking to each
// other and to nobody in between. The phone's browser and the daemon run this same file; docs/cloud/protocol.md explains it.
import { fromB64u, toB64u } from "./encode.js";
import { bytes, concat } from "./noise.js";
import { roomOf, routeKey } from "./relay.js";
import { ed25519, hkdf, sha256 } from "./vendor/noble-cloud.js";

const CODE = /#c=1\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})(?:\.([A-Za-z0-9_-]{8}))?(?![A-Za-z0-9_-])/;

// key: this computer's key at the account service, if it is in no account yet. Its first eight characters go along. By them the phone knows that somebody has to
// add this computer first, and what it is called there (wordsOf needs the first two bytes), and they let no other computer use what the phone asks for
// then. With more of them the code wouldn't fit into a terminal of 24 rows any more.
export const writeCode = (app, room, secret, key = "") => `${app}#c=1.${room}.${toB64u(secret)}${key && `.${key.slice(0, 8)}`}`;

// The code in an address's fragment or a pasted link. `id` names it without giving anything away. computer: how the key begins of one that is in no account.
export function readCode(text) {
  const m = CODE.exec(String(text || "").trim());
  if (!m) return null;
  const secret = fromB64u(m[2]);
  return { id: toB64u(sha256(concat(bytes("slash-rc code id v1"), secret)).slice(0, 9)), room: m[1], secret, ...(m[3] && { computer: m[3] }) };
}

const part = (secret, info) => hkdf(sha256, secret, bytes("slash-rc pair v1"), bytes(info), 32);

// The two keys a code stands for: one the handshake needs, and one that lets the phone knock at the relay.
export const codeKeys = (secret) => ({ psk: part(secret, "psk"), route: routeKey(part(secret, "route")) });

// What brings a computer that is in no account into one. The phone, whose person said yes to that, tells the account service the fingerprint of it, and the
// computer then comes with this itself. Nobody learns anything about the two keys from it.
export const claimOf = (secret) => toB64u(part(secret, "claim"));

// The computer's proof that it made this code: the code names its room, a room is named after the computer's key, and with that key
// it signs the hash of this one connection. Someone who has the code too, and sits in the middle, can't make one, and can't pass on
// the one the computer makes for them, so a phone never takes them for the computer.
const claim = (hash) => concat(bytes("slash-rc computer v1\0"), hash);
export const proveRoom = (route, hash) => ({ key: route.text, sig: toB64u(ed25519.sign(claim(hash), route.seed)) });
export function ownsRoom(proof, room, hash) {
  try {
    return roomOf(proof.key) === room && ed25519.verify(fromB64u(proof.sig), claim(hash), fromB64u(proof.key), { zip215: false });
  } catch {
    return false;
  }
}

// The number both sides work out by themselves. The computer commits to its half before it sees the phone's, so someone in the
// middle, who has a different `hash` with each side, can't steer the two numbers to match: one try in a million.
export const commitment = (nonce) => toB64u(sha256(concat(bytes("slash-rc sas commit v1"), nonce)));
export function digits(hash, phone, computer) {
  const h = sha256(concat(bytes("slash-rc sas v1"), hash, phone, computer));
  const n = h.slice(0, 8).reduce((a, b) => (a << 8n) | BigInt(b), 0n);
  return String(n % 1000000n).padStart(6, "0");
}

export const newNonce = () => crypto.getRandomValues(new Uint8Array(32));
export const isNonce = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
