// The phone's half of the sealed link (see lib/seal.mjs): ChaCha20-Poly1305 from the vendored noble code, because
// crypto.subtle isn't available to a page served over plain HTTP on the LAN. crypto.getRandomValues is.
import { chacha20poly1305 } from "./vendor/noble-ciphers/chacha.js";

const enc = new TextEncoder();
const dec = new TextDecoder();
const B64U = /^[A-Za-z0-9_-]+$/;

export function toB64u(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64u(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const randomId = (n = 12) => toB64u(crypto.getRandomValues(new Uint8Array(n)));

export function seal(key, aad, value) {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const sealed = chacha20poly1305(key, nonce, enc.encode(aad)).encrypt(enc.encode(JSON.stringify(value)));
  const out = new Uint8Array(12 + sealed.length);
  out.set(nonce);
  out.set(sealed, 12);
  return toB64u(out);
}

// The value, or null when the blob is malformed, under another key, for another label, or altered.
export function open(key, aad, blob) {
  if (!key || typeof blob !== "string" || !B64U.test(blob)) return null;
  try {
    const buf = fromB64u(blob);
    if (buf.length < 12 + 16) return null;
    return JSON.parse(dec.decode(chacha20poly1305(key, buf.subarray(0, 12), enc.encode(aad)).decrypt(buf.subarray(12))));
  } catch {
    return null;
  }
}
