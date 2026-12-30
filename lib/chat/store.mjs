// What this computer keeps about one chat app, in chat-<app>.json (0600): the keys to the person's own bot, who is paired, and
// which thread belongs to which session. Never a word of a conversation: a message's text is kept as a hash, to tell whether it
// has changed. Only of what somebody wrote there and the session never read, the beginning is here until the thread has said so.
import crypto from "node:crypto";
import path from "node:path";
import { cleanName, putOn, takeOff, writeLate } from "../auth.mjs";
import { P, readJSON, writeJSON } from "../paths.mjs";

const MOST_POSTS = 300; // per thread: older ones are never edited
const MOST_EVENTS = 300;
const nothing = () => ({ account: null, people: [], threads: {}, events: [] });

export const digest = (text) => crypto.createHash("sha256").update(String(text)).digest("base64url");

export class ChatStore {
  constructor(id, file) {
    Object.assign(this, { id, file: file || path.join(P.home, `chat-${id}.json`) });
    this.data = { ...nothing(), ...readJSON(this.file, {}) };
  }

  save() {
    writeJSON(this.file, this.data);
  }
  clear() {
    this.data = nothing();
    this.save();
  }

  get account() {
    return this.data.account;
  }
  set account(account) {
    this.data.account = account;
    this.save();
  }

  // ---- people: { id, name, created, lastSeen, user, team, place }. `user` in `team` is who they are in the chat app, `place`
  // what its module needs to write to them, if it needs anything.

  person(who) {
    return this.data.people.find((p) => p.user === who.id && p.team === who.team) || null;
  }
  add(who) {
    const had = this.person(who);
    if (had) {
      this.touch(had, who.place);
      return had;
    }
    const p = { id: crypto.randomBytes(9).toString("base64url"), name: cleanName(who.name || "Someone"), created: new Date().toISOString(), lastSeen: null, user: who.id, team: who.team, ...(who.place ? { place: who.place } : {}) };
    return putOn(this, this.data.people, p);
  }
  touch(p, place) {
    const moved = !!place && JSON.stringify(place) !== JSON.stringify(p.place);
    if (!moved && p.lastSeen && Date.now() - Date.parse(p.lastSeen) < 60e3) return;
    if (moved) p.place = place;
    p.lastSeen = new Date().toISOString();
    try { this.save(); } catch { /* the next time, then */ }
  }
  revoke(id) {
    return takeOff(this, this.data.people, id);
  }
  late() {
    writeLate(this);
  }
  public({ id }) {
    const p = this.data.people.find((x) => x.id === id);
    return p && { id: p.id, name: p.name, created: p.created, lastSeen: p.lastSeen };
  }
  get all() {
    return this.data.people.map((p) => this.public(p));
  }

  // ---- threads, by person and session: { ref, head, last, posts: { record id: { refs, sum } }, asks: { record id: ref }, mine: [ref],
  // notes: [card] }, the last of them for what is still to be said there

  // had: one that was forgotten, and has something to say once more.
  thread(person, sid, had = { ref: null, head: null, last: null, posts: {}, asks: {} }) {
    return ((this.data.threads[person] ??= {})[sid] ??= had);
  }
  keep(thread) {
    const ids = Object.keys(thread.posts);
    for (const id of ids.slice(0, Math.max(0, ids.length - MOST_POSTS))) delete thread.posts[id];
    this.save();
  }
  forget(person, sid) {
    const mine = this.data.threads[person];
    if (!mine?.[sid]) return;
    delete mine[sid];
    if (!Object.keys(mine).length) delete this.data.threads[person];
    this.save();
  }
  get threads() {
    return Object.entries(this.data.threads).flatMap(([person, all]) => Object.entries(all).map(([sid, kept]) => ({ person, sid, kept })));
  }

  // Chat apps repeat an event when they aren't sure that it arrived. True the first time only, also after a restart.
  fresh(id) {
    const h = digest(id).slice(0, 22);
    if (this.data.events.includes(h)) return false;
    this.data.events.push(h);
    this.data.events.splice(0, this.data.events.length - MOST_EVENTS);
    this.save();
    return true;
  }
}
