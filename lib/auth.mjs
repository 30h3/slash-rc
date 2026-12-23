// Pairing codes and device tokens.
//
// A phone pairs once, on the home network, with a one-time code from a QR
// shown on this computer. It gets a long random token that it keeps; only the
// token's SHA-256 is stored here, so the devices file can't be replayed.
// Every API call carries the token. A device can be revoked at any time.
import crypto from "node:crypto";
import { P, readJSON, writeJSON } from "./paths.mjs";

const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest();
const b64u = (buf) => buf.toString("base64url");

export class Pairing {
  constructor(minutes = 10) {
    this.ttl = minutes * 60e3;
    this.codes = new Map(); // hash -> expiry
  }
  create() {
    const code = b64u(crypto.randomBytes(18));
    this.codes.set(sha256(code).toString("hex"), Date.now() + this.ttl);
    return { code, expires: Date.now() + this.ttl };
  }
  // Single use: a code is gone once tried successfully, and when it expires.
  consume(code) {
    const now = Date.now();
    for (const [h, exp] of this.codes) if (exp <= now) this.codes.delete(h);
    if (typeof code !== "string" || code.length < 16 || code.length > 64) return false;
    const h = sha256(code).toString("hex");
    if (!this.codes.has(h)) return false;
    this.codes.delete(h);
    return true;
  }
  get active() {
    const now = Date.now();
    return [...this.codes.values()].some((e) => e > now);
  }
}

export class Devices {
  constructor(file = P.devices) {
    this.file = file;
    this.list = readJSON(file, []);
  }
  save() {
    writeJSON(this.file, this.list);
  }
  add(name, ua = "") {
    const token = `slrc_${b64u(crypto.randomBytes(32))}`;
    const dev = {
      id: b64u(crypto.randomBytes(9)),
      name: String(name || "Phone").slice(0, 60),
      tokenHash: sha256(token).toString("hex"),
      created: new Date().toISOString(),
      lastSeen: null,
      ua: String(ua).slice(0, 160),
    };
    this.list.push(dev);
    this.save();
    return { token, device: this.public(dev) };
  }
  // Looks the token up by its hash, comparing in constant time.
  check(token) {
    if (typeof token !== "string" || !token.startsWith("slrc_") || token.length > 100) return null;
    const h = sha256(token);
    for (const d of this.list) {
      const stored = Buffer.from(d.tokenHash, "hex");
      if (stored.length === h.length && crypto.timingSafeEqual(stored, h)) return d;
    }
    return null;
  }
  touch(dev) {
    const now = Date.now();
    if (!dev.lastSeen || now - Date.parse(dev.lastSeen) > 60e3) {
      dev.lastSeen = new Date(now).toISOString();
      this.save();
    }
  }
  revoke(id) {
    const before = this.list.length;
    this.list = this.list.filter((d) => d.id !== id);
    if (this.list.length !== before) this.save();
    return this.list.length !== before;
  }
  public(d) {
    return { id: d.id, name: d.name, created: d.created, lastSeen: d.lastSeen };
  }
  get all() {
    return this.list.map((d) => this.public(d));
  }
}

// Failed attempts per address: ten in ten minutes locks that address out for the rest of the window.
export class Throttle {
  constructor(max = 10, windowMs = 10 * 60e3) {
    this.max = max;
    this.windowMs = windowMs;
    this.hits = new Map();
  }
  blocked(ip) {
    const h = this.hits.get(ip);
    if (!h) return false;
    if (Date.now() - h.start > this.windowMs) {
      this.hits.delete(ip);
      return false;
    }
    return h.n >= this.max;
  }
  fail(ip) {
    const h = this.hits.get(ip);
    if (!h || Date.now() - h.start > this.windowMs) this.hits.set(ip, { start: Date.now(), n: 1 });
    else h.n++;
  }
}
