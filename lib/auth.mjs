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

// A name that a phone gave itself or somebody chose, safe to show anywhere: on one line, and without anything that can't be seen. A terminal
// would act on control characters, and marks that change the direction of text could make it read as something else.
// none: what stands for a name that has nothing else in it.
export const cleanName = (text, most = 60, none = "Phone") => String(text || "").replace(/[\u2800\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, most) || none;
// What is left of a phone's name where the model may read it, or a terminal shows it: letters, digits and little else.
export const plainName = (name) => name.replace(/[^\p{L}\p{N} '’().-]/gu, "").trim().slice(0, 40) || "Phone";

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

export const noRoom = (what = "this") => Object.assign(new Error(`Your computer couldn't write ${what} down. Its disk may be full. Make room there, then try again.`), { status: 507, code: "room" });

// Puts somebody on a list of those who are let in, `store` being what keeps it. Nobody is on it whom a restart of slash-rc would forget.
export function putOn(store, list, who) {
  list.push(who);
  try { store.save(); } catch {
    list.splice(list.indexOf(who), 1);
    throw noRoom("this pairing");
  }
  return who;
}

// Takes somebody off it. true, false if they aren't on it, or "unwritten": they aren't let in any more, but would be again once slash-rc has been
// started anew. Whoever asks for it again has it written then.
export function takeOff(store, list, id) {
  const at = list.findIndex((d) => d.id === id);
  if (at < 0 && !store.unwritten?.has(id)) return false;
  if (at >= 0) list.splice(at, 1);
  (store.unwritten ??= new Set()).add(id);
  try { store.save(); } catch { return "unwritten"; }
  store.unwritten.delete(id);
  return true;
}

// Writes that down once it is possible again.
export function writeLate(store) {
  if (!store.unwritten?.size) return;
  try {
    store.save();
    store.unwritten.clear();
  } catch { /* the next time, then */ }
}

// Somebody has said here that a phone is their own (lib/numbers.mjs). It is once that is written down, and for as long as it is paired.
export function makeOwn(store, phone) {
  phone.own = true;
  try { store.save(); } catch {
    delete phone.own;
    throw noRoom();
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
  // app: "ios" for slash-rc's iPhone app, which says so in its sealed request. Everybody else has "" there.
  add(name, ua = "", app = "") {
    const key = toB64u(newKey());
    const dev = {
      id: toB64u(crypto.randomBytes(9)),
      name: cleanName(name),
      key,
      created: new Date().toISOString(),
      lastSeen: null,
      ua: cleanName(ua, 160),
      app,
    };
    putOn(this, this.list, dev);
    return { key, device: this.public(dev) };
  }
  get(id) {
    return (typeof id === "string" && this.list.find((d) => d.id === id)) || null;
  }
  // Whether it is slash-rc's iPhone app. Nobody on the network can have that one's key: it is kept by iOS, and the app's code comes from Apple. A browser
  // gets its code from this computer in the clear, each time. An app that was paired before it said so is known by its `ua`. That isn't sealed,
  // so anybody on the network could have changed it, and it counts for none that was paired since.
  isApp(id) {
    const d = this.get(id);
    return !!d && (d.app === undefined ? /^slash-rc \(/.test(d.ua) : d.app === "ios");
  }
  keyOf(dev) {
    return keyFrom(dev.key);
  }
  touch(dev) {
    const now = Date.now();
    if (!dev.lastSeen || now - Date.parse(dev.lastSeen) > 60e3) {
      dev.lastSeen = new Date(now).toISOString();
      try { this.save(); } catch { /* the next time, then */ }
    }
  }
  revoke(id) {
    return takeOff(this, this.list, id);
  }
  late() {
    writeLate(this);
  }
  // Whether somebody has said here that this phone is their own. It is kept with its pairing at home, so it doesn't change with the way that a tap gives it.
  isOwn(id) {
    return this.get(id)?.own === true;
  }
  setOwn(id) {
    makeOwn(this, this.get(id));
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
