// Bytes as text that fits in a link or in JSON: base64url without padding.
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

// Whether this is a 32-byte key as text, in the one spelling a relay takes.
export const isKey = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) && toB64u(fromB64u(v)) === v;

export const randomId = (n = 12) => toB64u(crypto.getRandomValues(new Uint8Array(n)));
