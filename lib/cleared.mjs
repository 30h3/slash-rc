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
    this.now = null; // the one that is under way
    this.drop();
  }

  // The order is about to be handed out. The hooks look for the file: without it they don't even start Node.
  begin(s, order, dev, mid) {
    this.drop();
    if (!s.pid || !s.born) return;
    try { fs.writeFileSync(P.clearing, "", { mode: 0o600 }); } catch { return; }
    this.now = { order, dev, mid, sid: s.sid, pid: s.pid, born: s.born, nonce: crypto.randomBytes(6).toString("hex"), was: null, hook: null, mod: "", heard: [] };
    this.now.timer = setTimeout(() => this.drop(), SOON_MS);
    this.now.timer.unref?.();
  }

  // The old session has been cleared, and is about to be turned off. False if that wasn't by the order.
  ended(s) {
    const x = this.now;
    if (x?.sid !== s.sid) return false;
    x.was = { cwd: s.cwd, title: s.title, inbox: s.inbox, ...(s.deaf ? { deaf: s.deaf } : {}), tmux: s.driver.tmux, scopes: { ...s.scopes }, opened: { ...s.opened }, homeOnly: s.homeOnly, name: this.core.names.of(s.sid) };
    this.next();
    return true;
  }

  // Something has been turned off for every session in between.
  without(scope) {
    if (this.now?.was) this.now.was.scopes[scope] = false;
  }

  // What the hook and the mod say. Resolves with what they need: the hook with the code that marks a phone's messages, so that Claude knows it, and the mod
  // when the new session is shared. Null if this is nothing of theirs.
  async says({ sid, pid, transcript, mid, id, was }) {
    const x = this.now, isMod = mid !== undefined;
    if (!x || typeof sid !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(sid) || sid === x.sid || this.core.sessions.has(sid)) return null;
    if (isMod ? mid !== x.mid || id !== x.order.id || was !== x.sid || x.mod : pid !== x.pid) return null;
    if (isMod) x.mod = sid;
    else x.hook = { sid, transcript: typeof transcript === "string" ? transcript : "" }; // the last one counts, if there were more
    const heard = new Promise((r) => x.heard.push({ sid, isMod, r }));
    this.next();
    return heard;
  }

  next() {
    const x = this.now;
    if (!x.was) return;
    for (const h of x.heard) if (!h.isMod) h.r({ nonce: x.nonce });
    if (x.mod && x.hook?.sid === x.mod && !x.going) {
      x.going = true;
      this.share(x).catch(() => null).then((to) => { if (this.now === x) this.drop(to); });
    }
  }

  async share(x) {
    const { core } = this, { mod: sid, was, hook } = x, chats = Object.keys(was.scopes).filter((k) => k !== "lan" && k !== "cloud");
    if (!(await sameProcess(x.pid, x.born)) || this.now !== x || !core.manages(x.dev) || core.sessions.has(sid)) return null;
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
  drop(to = null) {
    const x = this.now;
    this.now = null;
    try { fs.rmSync(P.clearing, { force: true }); } catch { /* a hook looks once too often */ }
    if (!x) return;
    clearTimeout(x.timer);
    for (const h of x.heard) h.r(h.isMod && to ? { to } : null);
    this.core.orders.moved(x.order, to);
  }
}
