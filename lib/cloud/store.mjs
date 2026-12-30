// Who this computer is to a relay, and the phones paired through it. It is a file of its own (cloud.json, 0600): neither kind
// of pairing, at home or through a relay, can be turned into the other. Each relay gets its own identity, so two of them can't
// tell that they serve the same computer.
//
// A phone that was let in by a tap at home ("Use it away from home") has `from`, its id there. The keys here are its own ones for this way. It
// counts only for as long as it's paired at home as well.
//
// One that is the person's own has `own`: it may see and end everything that is connected to this computer (`manages` in lib/core.mjs). Somebody has typed its number
// here. One that was let in before there was such a word doesn't have it until somebody does (lib/numbers.mjs). Of a phone with `from` that is kept with its pairing
// at home (lib/auth.mjs), and nothing here says it.
import crypto from "node:crypto";
import path from "node:path";
import { fromB64u, toB64u } from "../../web/encode.js";
import { keyPair } from "../../web/noise.js";
import { roomOf, routeKey } from "../../web/relay.js";
import { cleanName, makeOwn, putOn, takeOff, writeLate } from "../auth.mjs";
import { P, readJSON, writeJSON } from "../paths.mjs";

export const MOST_PHONES = 8; // as many as a relay takes per computer

export class CloudStore {
  // home(id): whether that phone is paired at home.
  constructor(relay, file = path.join(P.home, "cloud.json"), home = () => false) {
    Object.assign(this, { relay, file, home });
    this.data = readJSON(file, {});
    this.data.relays ??= {};
  }

  get mine() {
    return this.data.relays[this.relay] || null;
  }
  get phones() {
    return this.mine?.phones || [];
  }
  get list() {
    return this.phones.filter((p) => !p.from || this.home(p.from));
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

  // This computer at an account service: its key there, the pass that it has, and until when somebody may be signing in. Each service gets a key of its own.
  account(host) {
    return this.data.accounts?.[host] || {};
  }
  keepAccount(host, values) {
    this.data.accounts = { ...this.data.accounts, [host]: { ...this.account(host), ...values } };
    this.save();
  }
  // Written down with reset().
  dropAccount(host) {
    this.stale ||= !!this.data.accounts?.[host];
    delete this.data.accounts?.[host];
  }

  // Forgets the phones and the identity, so the old room is never opened again. If that can't be written, the next try has to.
  reset() {
    this.stale ||= !!this.mine;
    delete this.data.relays[this.relay];
    this.keys = null;
    if (this.stale) this.save();
    this.stale = false;
  }

  // One that comes from home has one entry here: the one it had before goes. by: the phone that let it in, by its id.
  add({ name, ua, key, route, from = "", own = false, by = "" }) {
    if (from && !this.home(from)) throw Object.assign(new Error("That phone isn't paired at home any more."), { status: 409, code: "unpaired" });
    const phone = { id: toB64u(crypto.randomBytes(9)), name: cleanName(name), ua: cleanName(ua, 160), created: new Date().toISOString(), lastSeen: null, key, route, psk: toB64u(crypto.randomBytes(32)), ...(from ? { from } : {}), ...(own === true ? { own } : {}), ...(by ? { by } : {}) };
    const { mine, phones } = this;
    mine.phones = this.list.filter((p) => !from || p.from !== from);
    try { return putOn(this, mine.phones, phone); } catch (e) {
      mine.phones = phones;
      throw e;
    }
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
    try { this.save(); } catch { /* the next time, then */ }
  }
  // Those that it has let in are from then on of the phone that had let it in, if one had. Otherwise whoever removes that one wouldn't hear of them.
  revoke(id) {
    const by = this.letInBy(id);
    if (by) for (const p of this.phones) if (p.by === id) p.by = by;
    return takeOff(this, this.phones, id);
  }
  late() {
    writeLate(this);
  }
  isOwn(id) {
    return this.get(id)?.own === true;
  }
  setOwn(id) {
    makeOwn(this, this.get(id));
  }
  letInBy(id) {
    return this.get(id)?.by || "";
  }
  public({ id }) {
    const p = this.get(id);
    return p && { id: p.id, name: p.name, created: p.created, lastSeen: p.lastSeen, ...(p.from ? { from: p.from } : {}) };
  }
  get all() {
    return this.list.map((p) => this.public(p));
  }

  // The invite for this relay that a phone has brought.
  get pass() {
    return this.data.passes?.[this.relay] || "";
  }
  keepPass(pass) {
    if (this.pass === pass) return;
    this.data.passes = { ...this.data.passes, [this.relay]: pass };
    try { this.save(); } catch { /* until the next start it is there all the same */ }
  }
}
