// What a phone needs to stay in step with one session, without loading it again.
//
// Every record (a message, a reply, a tool call, an open prompt, a message still on its way) has an id, a place in the
// conversation (`o`) and the number of its last change (`c`). Changes count up by one across the session. A phone keeps the
// number it has applied up to, its cursor, and asks for what came after: an edited record travels once, in its latest
// form, however often it changed. When the log no longer reaches back that far, or belongs to another run of the session
// (another epoch), the phone gets a bounded snapshot instead, exact as of one cursor.
//
// The epoch is random and lives only in memory. A daemon that restarts has a new one, so a cursor, a message or a
// decision made against the old run can't be mistaken for one about the new run.
import crypto from "node:crypto";

export const newEpoch = () => crypto.randomBytes(9).toString("base64url");
const whole = ({ rec }) => rec;
const sizeOf = (rec) => Buffer.byteLength(JSON.stringify(rec));

export class SessionLog {
  constructor({ maxItems = 500, maxBytes = 3 * 1024 * 1024, maxGone = 200, snapshotItems = 60, snapshotBytes = 64 * 1024, deltaItems = 200, deltaBytes = 192 * 1024, onChange = () => {} } = {}) {
    Object.assign(this, { maxItems, maxBytes, maxGone, snapshotItems, snapshotBytes, deltaItems, deltaBytes, onChange });
    this.epoch = newEpoch();
    this.c = 0; // the last change
    this.floor = 0; // changes up to here may be missing from the log
    this.order = 0;
    this.recs = new Map(); // id -> { rec, o, c, bytes, pinned }
    this.gone = new Map(); // id -> { c, was }: when it was removed, and the little that says who had it
    this.items = 0; // conversation records held (pinned ones not counted)
    this.bytes = 0;
    this.trimmed = false; // earlier conversation has left the log
    this.undated = new Set(); // ids of records without a time that have left it: should one come again, it hasn't just happened
  }

  // Adds or replaces a record. Pinned records (prompts, messages on their way) are never dropped to save room.
  // live: when it has just happened, if it has. Returns false when nothing changed.
  put(rec, { pinned = false, o, live = 0 } = {}) {
    const had = this.recs.get(rec.id);
    const bytes = sizeOf(rec);
    if (had && had.bytes === bytes && (o === undefined || o === had.o) && JSON.stringify(had.rec) === JSON.stringify(rec)) return false;
    const e = { rec: structuredClone(rec), o: o ?? had?.o ?? ++this.order, c: ++this.c, bytes, pinned: had ? had.pinned : pinned, live: had ? had.live : this.undated.has(rec.id) ? 0 : live };
    this.recs.set(rec.id, e);
    this.gone.delete(rec.id);
    if (!e.pinned) {
      this.bytes += bytes - (had?.bytes || 0);
      if (!had) this.items++;
      this.trim();
    }
    this.onChange();
    return true;
  }

  get(id) {
    return this.recs.get(id)?.rec || null;
  }

  // The last thing in the conversation.
  get last() {
    let last = null;
    for (const e of this.recs.values()) if (!e.pinned && (!last || e.o > last.o)) last = e;
    return last?.rec || null;
  }

  // Removes a record for good: phones that have it are told.
  del(id) {
    const e = this.recs.get(id);
    if (!e) return false;
    this.recs.delete(id);
    if (!e.pinned) { this.items--; this.bytes -= e.bytes; }
    const { kind, ts, state, created, at } = e.rec;
    this.gone.set(id, { c: ++this.c, was: { rec: { id, kind, ts, state, created, at }, live: e.live } });
    while (this.gone.size > this.maxGone) {
      const [old, { c }] = this.gone.entries().next().value;
      this.gone.delete(old);
      this.floor = Math.max(this.floor, c);
    }
    this.onChange();
    return true;
  }

  // Forgets a record without telling anyone it went: old conversation leaving the window, or an answered prompt nobody
  // needs any more. A phone whose cursor is older than its last change can't be brought up to date record by record.
  forget(id) {
    const e = this.recs.get(id);
    if (!e) return;
    this.recs.delete(id);
    if (!e.pinned) {
      this.items--;
      this.bytes -= e.bytes;
      this.trimmed = true;
      if (!e.rec.ts) this.undated.add(id);
      if (this.undated.size > 50000) this.undated.delete(this.undated.values().next().value);
    }
    this.floor = Math.max(this.floor, e.c);
  }

  trim() {
    while (this.items > 1 && (this.items > this.maxItems || this.bytes > this.maxBytes)) {
      let first = null;
      for (const [id, e] of this.recs) if (!e.pinned && (!first || e.o < first.o)) first = { id, o: e.o };
      this.forget(first.id);
    }
  }

  // Makes the conversation match a list read afresh (the transcript was cut, replaced or rewritten), touching only what
  // differs.
  reconcile(list) {
    const keep = new Set(list.map((r) => r.id));
    for (const [id, e] of [...this.recs]) if (!e.pinned && !keep.has(id)) this.del(id);
    let last = 0;
    for (const rec of list) {
      const e = this.recs.get(rec.id);
      const o = e && e.o > last ? e.o : ++this.order;
      this.put(rec, { o });
      last = o;
    }
  }

  wire(e, see) {
    return { ...see(e), o: e.o, c: e.c };
  }

  // In what follows, see(e) is what somebody gets of an entry, or null if they don't get to know of it: all of it, unless they only watch (lib/guests.mjs).

  // What changed after cursor `c`, as one message or as several when it is long; a snapshot when that isn't possible.
  since(epoch, c, see = whole) {
    if (epoch !== this.epoch || !Number.isSafeInteger(c) || c < this.floor || c > this.c) return [this.snapshot(see)];
    const put = [...this.recs.values()].filter((e) => e.c > c && see(e)).sort((a, b) => a.c - b.c);
    const del = [...this.gone].filter(([, x]) => x.c > c && see(x.was)).map(([id, x]) => [id, x.c]);
    const bytes = put.reduce((n, e) => n + e.bytes, 0);
    if (put.length > this.deltaItems || bytes > 4 * this.deltaBytes) return [this.snapshot(see)];
    const out = [];
    let msg = { epoch: this.epoch, from: c, c, put: [], del: [] }, size = 0;
    for (const change of [...put.map((e) => ({ c: e.c, e })), ...del.map(([id, at]) => ({ c: at, id }))].sort((a, b) => a.c - b.c)) {
      if (size && size + (change.e?.bytes || 0) > this.deltaBytes) {
        out.push(msg);
        msg = { epoch: this.epoch, from: msg.c, c: msg.c, put: [], del: [] };
        size = 0;
      }
      if (change.e) { msg.put.push(this.wire(change.e, see)); size += change.e.bytes; } else msg.del.push(change.id);
      msg.c = change.c;
    }
    msg.c = this.c; // numbers used by records that changed again, or left, need nothing more
    out.push(msg);
    return out;
  }

  // The recent conversation and everything pinned, as of the cursor `c`.
  snapshot(see = whole) {
    const { page, older } = this.page(Infinity, see);
    const pinned = [...this.recs.values()].filter((e) => e.pinned && see(e));
    return { epoch: this.epoch, reset: true, from: 0, c: this.c, put: [...page, ...pinned].sort((a, b) => a.o - b.o).map((e) => this.wire(e, see)), del: [], older };
  }

  // The conversation just before place `before`: `older` is "more" when the log has more, "computer" when only the
  // computer does, and false at the start of the conversation.
  before(before, see = whole) {
    const { page, older } = this.page(before, see);
    return { epoch: this.epoch, put: page.map((e) => this.wire(e, see)), older };
  }

  page(before, see) {
    const there = [...this.recs.values()].filter((e) => !e.pinned && e.o < before), all = there.filter(see).sort((a, b) => b.o - a.o);
    const page = [];
    let bytes = 0;
    for (const e of all) {
      if (page.length && (page.length >= this.snapshotItems || bytes + e.bytes > this.snapshotBytes)) break;
      page.push(e);
      bytes += e.bytes;
    }
    return { page: page.reverse(), older: page.length < all.length ? "more" : this.trimmed && all.length === there.length ? "computer" : false }; // what somebody doesn't get to know of isn't "more"
  }
}
