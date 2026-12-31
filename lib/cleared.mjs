// /clear, ordered by a phone. Claude Code then goes on with a new session, under another id, and slash-rc shares nothing that nobody has asked for. But the
// person who tapped it isn't at the computer, so that one new session is shared as the old one was: at home, through Cloud and in the chats, with no guest.
//
// Only that one. All of this has to fit, within 15 seconds after the order was handed out, and it counts once:
// - the order is /clear, from a phone that manages, and still does when the new session comes,
// - the old session has ended because it was cleared, while that order ran,
// - the mod that got the order says which session came of it (hooks/mod.mjs), with the id of the order and its own, which nobody else has heard,
// - a hook says the same (lib/hook.mjs), and that it runs in the process in which the old session was.
// It is only in this process's memory. So after a restart of slash-rc the new session isn't shared, as if somebody had typed /clear.
import crypto from "node:crypto";
import fs from "node:fs";
import { P } from "./paths.mjs";
import { sameProcess } from "./process.mjs";

const SOON_MS = 15e3;

export class Cleared {
  constructor(core) {
    this.core = core;
    this.all = new Map(); // those that are under way, by the id of the old session
    this.gate();
  }

  // The hooks look for the file: without it they don't even start Node. It is there as long as any is under way.
  gate() {
    try {
      if (this.all.size) fs.writeFileSync(P.clearing, "", { mode: 0o600 });
      else fs.rmSync(P.clearing, { force: true });
    } catch { return false; } // then a hook looks once too often
    return true;
  }

  // Whether an order is one of these. cleared: and its session has been cleared.
  has(order, cleared = false) {
    const x = this.all.get(order.sid);
    return x?.order === order && (!cleared || !!x.was);
  }

  // The order is about to be handed out. One process has one session, so there is one for a process: what a hook says of it couldn't be told apart otherwise.
  begin(s, order, dev, mid) {
    for (const x of [...this.all.values()]) if (x.sid === s.sid || x.pid === s.pid) this.drop(x);
    if (!s.pid || !s.born) return;
    const x = { order, dev, mid, sid: s.sid, pid: s.pid, born: s.born, nonce: crypto.randomBytes(6).toString("hex"), was: null, hook: null, mod: "", heard: [] };
    this.all.set(s.sid, x);
    if (!this.gate()) return void this.all.delete(s.sid);
    x.timer = setTimeout(() => this.drop(x), SOON_MS);
    x.timer.unref?.();
  }

  // The old session has been cleared, and is about to be turned off. False if that wasn't by the order.
  ended(s) {
    const x = this.all.get(s.sid);
    if (!x) return false;
    x.was = { cwd: s.cwd, title: s.title, inbox: s.inbox, ...(s.deaf ? { deaf: s.deaf } : {}), tmux: s.driver.tmux, scopes: { ...s.scopes }, opened: { ...s.opened }, homeOnly: s.homeOnly, name: this.core.names.of(s.sid) };
    this.next(x);
    return true;
  }

  // Something has been turned off for every session in between. With Cloud these stay out of it as well, as in `turnOff` of the core.
  without(scope) {
    for (const { was } of this.all.values()) {
      if (!was) continue;
      was.scopes[scope] = false;
      if (scope === "cloud") was.homeOnly = true;
    }
  }

  // What the hook and the mod say. Resolves with what they need: the hook with the code that marks a phone's messages, so that Claude knows it, and the mod
  // when the new session is shared. Null if this is nothing of theirs.
  async says({ sid, pid, transcript, mid, id, was }) {
    const isMod = mid !== undefined, x = isMod ? this.all.get(was) : [...this.all.values()].find((one) => one.pid === pid);
    if (!x || typeof sid !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(sid) || this.all.has(sid) || this.core.sessions.has(sid)) return null;
    if (isMod && (mid !== x.mid || id !== x.order.id || x.mod)) return null;
    if (isMod) x.mod = sid;
    else x.hook = { sid, transcript: typeof transcript === "string" ? transcript : "" }; // the last one counts, if there were more
    const heard = new Promise((r) => x.heard.push({ sid, isMod, r }));
    this.next(x);
    return heard;
  }

  next(x) {
    if (!x.was) return;
    for (const h of x.heard) if (!h.isMod) h.r({ nonce: x.nonce });
    if (x.mod && x.hook?.sid === x.mod && !x.going) {
      x.going = true;
      this.share(x).catch(() => null).then((to) => this.drop(x, to));
    }
  }

  // Whether it is still under way.
  is(x) {
    return this.all.get(x.sid) === x;
  }

  async share(x) {
    const { core } = this, { mod: sid, was, hook } = x, chats = Object.keys(was.scopes).filter((k) => k !== "lan" && k !== "cloud");
    if (!(await sameProcess(x.pid, x.born)) || !this.is(x) || !core.manages(x.dev) || core.sessions.has(sid)) return null;
    for (const k of chats) if (!core.chats?.open[k] || !core.devices[k]?.all.length || (was.opened[k] && !core.phones.some((p) => p.id === was.opened[k]))) was.scopes[k] = false;
    const { cwd, title, inbox, deaf, tmux } = was, info = { sid, cwd, title, inbox, deaf, tmux, pid: x.pid, born: x.born, transcript: hook.transcript, nonce: x.nonce, proves: true };
    if (was.name) try { core.names.callSession(sid, was.name); } catch { /* then it has the tool's */ }
    let s = null;
    for (const [k, on] of Object.entries(was.scopes)) if (on) s = core.turnOn(info, k, was.opened[k] || "");
    if (!s) return null;
    s.homeOnly = was.homeOnly;
    core.save(s);
    core.log("a phone cleared a session, and the new one is shared");
    return sid;
  }

  // It is over, one way or the other. to: the new session, if that is shared now.
  drop(x, to = null) {
    if (!this.is(x)) return;
    this.all.delete(x.sid);
    this.gate();
    clearTimeout(x.timer);
    for (const h of x.heard) h.r(h.isMod && to ? { to } : null);
    this.core.orders.moved(x.order, to);
  }
}
