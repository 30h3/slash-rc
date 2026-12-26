// The sealed link between the daemon and the phone.
//
// ChaCha20-Poly1305 (RFC 8439) with a 32-byte key and a random 12-byte nonce per message. A sealed blob is
// base64url(nonce ‖ ciphertext ‖ tag) of a JSON value, bound to a short label (the associated data) that says what
// it is for, so a blob can't be replayed as something else. The phone does the same with the vendored noble code
// (web/seal.js); test/seal.test.mjs checks the two agree.
import crypto from "node:crypto";

const B64U = /^[A-Za-z0-9_-]+$/;

export const newKey = () => crypto.randomBytes(32);
export const toB64u = (buf) => Buffer.from(buf).toString("base64url");
export const keyFrom = (s) => (typeof s === "string" && B64U.test(s) && s.length === 43 ? Buffer.from(s, "base64url") : null);

export function seal(key, aad, value) {
  const nonce = crypto.randomBytes(12);
  const plain = Buffer.from(JSON.stringify(value), "utf8");
  const c = crypto.createCipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
  c.setAAD(Buffer.from(aad, "utf8"), { plaintextLength: plain.length });
  return toB64u(Buffer.concat([nonce, c.update(plain), c.final(), c.getAuthTag()]));
}

// The value, or null when the blob is malformed, under another key, for another label, or altered.
export function open(key, aad, blob) {
  if (!key || typeof blob !== "string" || !B64U.test(blob)) return null;
  const buf = Buffer.from(blob, "base64url");
  if (buf.length < 12 + 16) return null;
  try {
    const d = crypto.createDecipheriv("chacha20-poly1305", key, buf.subarray(0, 12), { authTagLength: 16 });
    d.setAAD(Buffer.from(aad, "utf8"), { plaintextLength: buf.length - 28 });
    d.setAuthTag(buf.subarray(buf.length - 16));
    return JSON.parse(Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]).toString("utf8"));
  } catch {
    return null;
  }
}
