// Pairings and paired devices.
//
// A phone pairs once, on the home network, by scanning a QR code shown on this computer. The code's link carries a
// one-time pairing id and a 32-byte key in its fragment, so the key goes from screen to camera and never over the
// network. The phone proves it has that key by sealing its pairing request with it; the answer, sealed under the
// same key, gives the phone its own device key, which seals everything after that. Device keys are kept in
// devices.json (0600, in a 0700 folder): the daemon needs them to open and seal. A device can be revoked at any time.
import crypto from "node:crypto";
import { P, readJSON, writeJSON } from "./paths.mjs";
import { keyFrom, newKey, toB64u } from "./seal.mjs";

export class Pairing {
  constructor(minutes = 10) {
    this.ttl = minutes * 60e3;
    this.codes = new Map(); // pairing id -> { key, expires }
    this.past = new Map(); // pairing id -> "used" | "expired", to say why a code doesn't work any more
  }
  create() {
    const pid = toB64u(crypto.randomBytes(9));
    const key = newKey();
    const expires = Date.now() + this.ttl;
    this.codes.set(pid, { key, expires });
    return { pid, key: toB64u(key), expires };
  }
  prune() {
    const now = Date.now();
    for (const [pid, c] of this.codes) if (c.expires <= now) this.retire(pid, "expired");
  }
  retire(pid, why) {
    if (!this.codes.delete(pid)) return false;
    this.past.set(pid, why);
    if (this.past.size > 200) this.past.delete(this.past.keys().next().value);
    return true;
  }
  // Why a code can't be used: "used", "expired", or "unknown" (another computer's, or from before a restart).
  why(pid) {
    return this.past.get(pid) || "unknown";
  }
  // The pairing's key while it is open, else null.
  key(pid) {
    this.prune();
    return (typeof pid === "string" && this.codes.get(pid)?.key) || null;
  }
  // Single use: gone once a phone has paired with it, and when it expires.
  consume(pid) {
    return this.retire(pid, "used");
  }
  get active() {
    this.prune();
    return this.codes.size > 0;
  }
}

export class Devices {
  constructor(file = P.devices) {
    this.file = file;
    // Phones paired before the sealed link have no key; they pair again.
    this.list = readJSON(file, []).filter((d) => keyFrom(d.key));
  }
  save() {
    writeJSON(this.file, this.list);
  }
  add(name, ua = "") {
    const key = toB64u(newKey());
    const dev = {
      id: toB64u(crypto.randomBytes(9)),
      name: String(name || "Phone").slice(0, 60),
      key,
      created: new Date().toISOString(),
      lastSeen: null,
      ua: String(ua).slice(0, 160),
    };
    this.list.push(dev);
    this.save();
    return { key, device: this.public(dev) };
  }
  get(id) {
    return (typeof id === "string" && this.list.find((d) => d.id === id)) || null;
  }
  keyOf(dev) {
    return keyFrom(dev.key);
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
