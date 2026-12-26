// The phone's copy of one session: applies what the computer sends (see lib/sessionlog.mjs), in order, once.
export class SessionView {
  constructor(sid) {
    this.sid = sid;
    this.epoch = null;
    this.c = 0; // everything up to this change has been applied
    this.recs = new Map(); // id -> record
    this.older = false;
    this.gap = false;
  }

  // What to ask the computer for: changes after this cursor, or a snapshot when there is none yet.
  get mark() {
    return this.epoch ? { sid: this.sid, epoch: this.epoch, c: this.c } : { sid: this.sid };
  }

  // Returns what changed on screen: { reset, put: [records], del: [ids] }. `gap` means something is missing and the caller
  // should ask again from `mark`; nothing was applied.
  apply(msg) {
    const none = { reset: false, put: [], del: [], gap: false };
    if (msg.reset) {
      const kept = new Set(msg.put.map((r) => r.id));
      const del = [...this.recs.keys()].filter((id) => !kept.has(id));
      this.epoch = msg.epoch;
      this.c = msg.c;
      this.recs = new Map(msg.put.map((r) => [r.id, r]));
      this.older = msg.older ?? false;
      return { reset: true, put: msg.put, del, gap: false };
    }
    if (msg.epoch !== this.epoch || msg.from > this.c) return { ...none, gap: true };
    if (msg.c <= this.c) return none; // already applied
    const put = [], del = [];
    for (const r of msg.put) {
      if (r.c <= (this.recs.get(r.id)?.c || 0)) continue;
      this.recs.set(r.id, r);
      put.push(r);
    }
    for (const id of msg.del) if (this.recs.delete(id)) del.push(id);
    this.c = msg.c;
    return { reset: false, put, del, gap: false };
  }

  // A page of earlier conversation the person asked for. It doesn't move the cursor.
  prepend(page) {
    if (page.epoch !== this.epoch) return [];
    const put = page.put.filter((r) => !this.recs.has(r.id));
    for (const r of put) this.recs.set(r.id, r);
    this.older = page.older;
    return put;
  }

  get first() {
    let o = Infinity;
    for (const r of this.recs.values()) if (r.kind !== "ask" && r.kind !== "msg" && r.o < o) o = r.o;
    return o;
  }
}
