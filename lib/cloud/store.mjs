// Who this computer is to a relay, and the phones paired through it. It is a file of its own (cloud.json, 0600): neither kind
// of pairing, at home or through a relay, can be turned into the other. Each relay gets its own identity, so two of them can't
// tell that they serve the same computer.
import crypto from "node:crypto";
import path from "node:path";
import { fromB64u, toB64u } from "../../web/encode.js";
import { keyPair } from "../../web/noise.js";
import { roomOf, routeKey } from "../../web/relay.js";
import { cleanName } from "../auth.mjs";
import { P, readJSON, writeJSON } from "../paths.mjs";

export const MOST_PHONES = 8; // as many as a relay takes per computer

export class CloudStore {
  constructor(relay, file = path.join(P.home, "cloud.json")) {
    Object.assign(this, { relay, file });
    this.data = readJSON(file, {});
    this.data.relays ??= {};
  }

  get mine() {
    return this.data.relays[this.relay] || null;
  }
  get list() {
    return this.mine?.phones || [];
  }

  save() {
    writeJSON(this.file, { v: 1, ...this.data });
  }

  // This computer's keys, made when Cloud is first used: `noise` for the encrypted channel, `route` for the relay.
  identity() {
    if (!this.mine) {
      this.data.relays[this.relay] = { key: toB64u(keyPair().secret), route: toB64u(routeKey().seed), phones: [] };
      this.save();
    }
    const { key, route } = this.mine;
    if (this.keys?.key !== key) {
      const r = routeKey(fromB64u(route));
      this.keys = { key, noise: keyPair(fromB64u(key)), route: r, room: roomOf(r.text) };
    }
    return this.keys;
  }

  // Forgets the phones and the identity, so the old room is never opened again.
  reset() {
    const n = this.list.length;
    if (this.mine) {
      delete this.data.relays[this.relay];
      this.save();
    }
    this.keys = null;
    return n;
  }

  add({ name, ua, key, route }) {
    const phone = { id: toB64u(crypto.randomBytes(9)), name: cleanName(name), ua: cleanName(ua, 160), created: new Date().toISOString(), lastSeen: null, key, route, psk: toB64u(crypto.randomBytes(32)) };
    this.list.push(phone);
    this.save();
    return phone;
  }
  get(id) {
    return this.list.find((p) => p.id === id) || null;
  }
  byRoute(route) {
    return this.list.find((p) => p.route === route) || null;
  }
  touch(phone) {
    if (phone.lastSeen && Date.now() - Date.parse(phone.lastSeen) < 60e3) return;
    phone.lastSeen = new Date().toISOString();
    this.save();
  }
  revoke(id) {
    const at = this.list.findIndex((p) => p.id === id);
    if (at < 0) return false;
    this.list.splice(at, 1);
    this.save();
    return true;
  }
  public({ id }) {
    const p = this.get(id);
    return p && { id: p.id, name: p.name, created: p.created, lastSeen: p.lastSeen };
  }
  get all() {
    return this.list.map((p) => this.public(p));
  }
}
