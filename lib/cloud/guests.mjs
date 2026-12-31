// The people whom this computer lets in as guests, their phones, and what is shared with them. In a file of its own (guests.json, 0600), and never among the
// phones that are paired here: slash-rc 0.5.0 knows no guests, so whoever goes back to it would make each of them a phone that sees everything. That version
// doesn't look here, and tells the relay nothing of them, so they can't even knock.
//
// A guest is a connection between two people in slash-rc Cloud, by the id that the account service has for it, and the user name that stood in the exchange at the door
// (web/door.js). That name stays as it was: if the service says another one later, that is only its word. Each of their phones has keys of its own.
//
// All of it counts for one relay and for the keys that this computer has there. Once it has new ones, nobody in here can come any more.
import crypto from "node:crypto";
import path from "node:path";
import { toB64u } from "../../web/encode.js";
import { handleOf } from "../../web/guest.js";
import { cleanName, noRoom, takeOff, writeLate } from "../auth.mjs";
import { P, readJSON, writeJSON } from "../paths.mjs";

export const MOST_EACH = 3; // phones of one guest
export const userOf = (x) => (x && handleOf(x) === x ? x : ""); // a user name as it goes over the wire, or ""
export const PERSON = /^[A-Za-z0-9_-]{22}$/;
const list = (x) => (Array.isArray(x) ? x : []);

export class GuestStore {
  // room(): which room this computer has at the relay by now, or "" if none yet.
  constructor(relay, room, file = path.join(P.home, "guests.json")) {
    Object.assign(this, { relay, room, file });
    this.data = readJSON(file, null) || {};
    const { at, people } = this.data, mine = at?.relay === relay && at.room && at.room === room();
    this.people = mine ? list(people).filter((p) => PERSON.test(p?.id) && userOf(p.user) && list(p.phones).length).map((p) => ({ ...p, phones: p.phones.filter((x) => x?.id && x.key && x.route && x.psk) })) : [];
    this.shares = mine && this.data.shares && typeof this.data.shares === "object" ? this.data.shares : {};
  }

  save() {
    writeJSON(this.file, { v: 1, key: this.data.key, at: { relay: this.relay, room: this.room() }, people: this.people, shares: this.shares });
  }

  // What marks a message as passed on for a guest (lib/passed.mjs). It stays, whoever comes and goes: conversations from before have such messages in them.
  get key() {
    if (!this.data.key) {
      this.data.key = toB64u(crypto.randomBytes(32));
      try { this.save(); } catch { /* until the next start it is there all the same */ }
    }
    return this.data.key;
  }

  get(id) {
    return this.people.find((p) => p.id === id) || null;
  }
  // Those of one guest, or all.
  phones(id = "") {
    return this.people.filter((p) => !id || p.id === id).flatMap((p) => p.phones.map((x) => ({ ...x, guest: p.id, user: p.user })));
  }
  phone(id) {
    return this.phones().find((x) => x.id === id) || null;
  }
  byRoute(route) {
    return this.phones().find((x) => x.route === route) || null;
  }
  get all() {
    return this.people.map(({ id, user, created, phones }) => ({ id, user, created, lastSeen: phones.map((p) => p.lastSeen).filter(Boolean).sort().at(-1) || null }));
  }

  // Whether this guest can come in with one more phone, or throws and says why not.
  check({ person, user }) {
    const fail = (code, message) => { throw Object.assign(new Error(message), { status: 409, code }); };
    if (!PERSON.test(person) || !userOf(user)) fail("guest", "That isn't somebody who can be let in.");
    const same = this.people.find((p) => p.user === user), had = this.get(person);
    if (same && same.id !== person) fail("another", `This computer knows another @${user}, from an earlier connection. Remove that one first, then try again.`);
    if (had && had.user !== user) fail("renamed", `This computer knows that person as @${had.user}. Remove them first, then let them in as @${user}.`);
    if (had?.phones.length >= MOST_EACH) fail("phones", `${MOST_EACH} phones of @${user} are let in already. Remove @${user} first, then try again.`);
  }

  // One more phone of theirs. What is shared with them already, that one sees, too: whoever is here has said by typing its number that it is theirs.
  add({ person, user, ua, key, route }) {
    this.check({ person, user });
    const now = new Date().toISOString(), phone = { id: toB64u(crypto.randomBytes(9)), ua: cleanName(ua, 160), created: now, lastSeen: null, key, route, psk: toB64u(crypto.randomBytes(32)) }, was = this.people;
    this.people = this.get(person) ? was.map((p) => (p.id === person ? { ...p, phones: [...p.phones, phone] } : p)) : [...was, { id: person, user, created: now, phones: [phone] }];
    try { this.save(); } catch {
      this.people = was;
      throw noRoom("this pairing");
    }
    return { ...phone, guest: person, user, name: user };
  }
  touch({ id }) {
    const p = this.people.flatMap((x) => x.phones).find((x) => x.id === id);
    if (!p || (p.lastSeen && Date.now() - Date.parse(p.lastSeen) < 60e3)) return;
    p.lastSeen = new Date().toISOString();
    try { this.save(); } catch { /* the next time, then */ }
  }

  // Both as takeOff in lib/auth.mjs.
  revoke(id) {
    return takeOff(this, this.people, id);
  }
  revokePhone(id) {
    const guest = this.phone(id)?.guest;
    return guest ? takeOff(this, this.get(guest).phones, id) : false;
  }
  late() {
    writeLate(this);
  }
  public({ id }) {
    const p = this.phone(id);
    return p && { id, name: p.user, created: p.created, lastSeen: p.lastSeen };
  }

  // What is shared, as lib/guests.mjs has it. False if it can't be written down: later, then, unless it is something fresh. That is refused, and never written.
  keep(shares, fresh = false) {
    const was = this.shares;
    this.shares = shares;
    try { this.save(); } catch {
      if (fresh) {
        this.shares = was;
        return false;
      }
      (this.unwritten ??= new Set()).add("shares");
      return false;
    }
    this.unwritten?.clear();
    return true;
  }

  // Everybody goes, with this computer's keys.
  reset() {
    if (!this.people.length && !Object.keys(this.shares).length) return;
    Object.assign(this, { people: [], shares: {} });
    this.save();
  }
}
