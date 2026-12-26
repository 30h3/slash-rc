// The rules, in one place, whatever carries them.
//
// The core owns the sessions that have remote control on, their open prompts and the messages on their way in, and it
// decides what each paired phone may see and do. It knows nothing about HTTP, WebSockets or encryption: a transport
// (lib/lan.mjs on the home network, lib/cloud/ over the internet) authenticates a phone, then hands its requests to
// `api()` and its event stream to `attach()`.
//
// A session is shared per scope. `/slash-rc` shares it with phones paired on the home network ("lan"); `/slash-rc cloud`
// with phones paired through Cloud ("cloud"). A phone sees only sessions shared with its own kind.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { listOn, onFile, safeId, writeJSON } from "./paths.mjs";
import { pressEscape, sameProcess, startOf } from "./process.mjs";
import { SessionLog } from "./sessionlog.mjs";
import { TranscriptReader } from "./transcript.mjs";

const rid = (n = 9) => crypto.randomBytes(n).toString("base64url");
const HOMEDIR = os.homedir();
const tilde = (p) => (p && (p === HOMEDIR || p.startsWith(`${HOMEDIR}/`)) ? `~${p.slice(HOMEDIR.length)}` : p || "");
const reply = (status, body) => ({ status, body });
const no = (status, code, error, more) => reply(status, { error, code, ...more });

export const SCOPES = ["lan", "cloud"];
const MSG_ID = /^[A-Za-z0-9_-]{12,40}$/;
const MAX_ASK_BYTES = 200 * 1024; // of a prompt's input; a bigger one can only be decided at the computer
const MAX_RULE = 2000; // characters of what "allow for this session" would allow; a longer one isn't offered
const MAX_OPEN_ASKS = 20;
const MAX_WAITING = 20; // messages waiting for a session to take them
const PRESENT_MS = 50e3; // a phone counts as there this long after it last spoke up
const KEEP_DONE_MS = 10 * 60e3; // how long an answered prompt stays around for phones that were away
const DENIED = "Denied from the phone.";
const STOPPED = "The user stopped this from their phone.";
const REJECTED = /^The user doesn't want to (?:proceed|take this action)/;

// The same call, whatever order its fields came in. A question comes back with its answers added, so only the questions count.
function callKey(tool, input) {
  const sort = (v) => (Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v);
  return `${tool} ${JSON.stringify(sort(tool === "AskUserQuestion" ? input?.questions : input) ?? null)}`;
}

const ruleText = (r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName);

export class Core {
  constructor({ config, version = "", computer = "", log = () => {}, devices = {}, push = null }) {
    this.config = config;
    this.version = version;
    this.computer = computer; // its name, for the phone's settings
    this.log = log;
    this.devices = devices; // scope -> store of paired phones
    this.push = push;
    this.sessions = new Map();
    this.conns = new Map(); // open event streams, by id
    this.budgets = new Map(); // device id -> request budget
    this.onScopes = () => {}; // which sessions are shared through Cloud may have changed
  }

  // ---------------------------------------------------------------- sessions

  turnOn(info, scope = "lan") {
    const sid = safeId(info.sid);
    let s = this.sessions.get(sid);
    if (!s) {
      s = {
        sid,
        nonce: info.nonce || rid(6).replace(/[-_]/g, "x"),
        cwd: info.cwd || "",
        title: info.title || "",
        transcript: info.transcript || "",
        tmux: info.tmux || null,
        pid: Number.isInteger(info.pid) ? info.pid : null, // Claude Code's process, and when it started
        born: info.born || "",
        inbox: info.inbox !== false, // whether Claude Code can take a message from outside at all
        scopes: { lan: false, cloud: false },
        startedAt: info.startedAt || new Date().toISOString(),
        state: "idle",
        lastActivity: Date.now(),
        asks: new Map(),
        msgs: new Map(),
        taken: new Set(), // message ids already accepted, so a repeated request isn't a second message
        refused: new Set(), // ids a phone was told aren't here: one that turns up late after that isn't taken
        decided: new Map(), // tool call id -> how it was decided, shown with the call
        courier: null, // { cid, res }
        courierSeen: 0,
        since: Date.now(), // known to this daemon since
        interruptAt: 0, // when a phone asked to stop; honoured by the next tool call for a short while only
        reader: null,
        timer: null,
        said: "",
        turns: 0,
        wasIdle: true, // when the last prompt came in
        blockedAt: 0, // when a hook last stopped a prompt
      };
      s.log = new SessionLog({ onChange: () => this.changed(s) });
      this.sessions.set(sid, s);
    } else {
      for (const k of ["cwd", "title", "transcript", "tmux", "pid"]) if (info[k]) s[k] = info[k];
      if (typeof info.inbox === "boolean") s.inbox = info.inbox;
    }
    if (scope && !s.scopes[scope]) {
      s.scopes[scope] = true;
      s.said = ""; // news to that kind of phone
    }
    this.follow(s);
    this.save(s);
    this.changed(s);
    this.onScopes();
    return s;
  }

  // Sessions that were on when the daemon last stopped come back, if Claude Code is still running them.
  async restore() {
    for (const info of listOn()) {
      try {
        if (info.pid && !(await sameProcess(info.pid, info.born))) {
          fs.rmSync(onFile(info.sid), { force: true });
          continue;
        }
        const scopes = info.scopes || { lan: true };
        const s = this.turnOn(info, null);
        for (const k of SCOPES) s.scopes[k] = !!scopes[k];
        this.save(s);
      } catch {
        /* a bad file */
      }
    }
    this.onScopes();
  }

  save(s) {
    writeJSON(onFile(s.sid), { sid: s.sid, nonce: s.nonce, cwd: s.cwd, title: s.title, transcript: s.transcript, tmux: s.tmux, pid: s.pid, born: s.born, inbox: s.inbox, startedAt: s.startedAt, scopes: s.scopes });
  }

  // Turns a session off for one scope, or altogether.
  turnOff(sid, { scope = null, why = "turned off" } = {}) {
    const s = this.sessions.get(sid);
    if (!s) {
      fs.rmSync(onFile(sid), { force: true });
      return false;
    }
    const was = { ...s.scopes };
    for (const k of SCOPES) if (!scope || k === scope) s.scopes[k] = false;
    for (const c of this.conns.values()) {
      if (!was[c.dev.via] || s.scopes[c.dev.via]) continue;
      if (c.mark?.sid === sid) c.mark = null;
      c.send("gone", { sid, why });
    }
    if (SCOPES.some((k) => s.scopes[k])) {
      this.save(s);
      this.changed(s);
    } else {
      this.sessions.delete(sid);
      fs.rmSync(onFile(sid), { force: true });
      s.reader?.stop();
      clearTimeout(s.stopping);
      for (const a of s.asks.values()) if (!a.done) this.settle(s, a, "off");
      for (const a of s.asks.values()) clearTimeout(a.keep);
      for (const m of s.msgs.values()) clearTimeout(m.timer);
      s.courier?.res?.({ exit: true });
      this.log(`session off (${why})`);
    }
    this.onScopes();
    return true;
  }

  get(sid) {
    return this.sessions.get(sid) || null;
  }

  follow(s) {
    if (!s.transcript || s.reader) return;
    s.reader = new TranscriptReader(s.transcript, {
      nonce: s.nonce,
      onRecord: (rec) => {
        s.lastActivity = Date.now();
        s.log.put(this.withDecision(s, rec));
        // The transcript is the surest sign that a turn ended: an interrupt fires no hook on older versions.
        if (rec.kind === "turn") this.idle(s);
        if (rec.kind === "user" && rec.via === "phone") this.arrived(s, rec.text);
      },
      onRewrite: (list) => {
        s.log.reconcile(list.map((rec) => this.withDecision(s, rec)));
        for (const rec of list) if (rec.kind === "user" && rec.via === "phone") this.arrived(s, rec.text);
      },
      onSignal: (e) => this.evidence(s, e),
    }).start();
  }

  // A session turned on by its very first message had no transcript file yet; its hooks know the path.
  foundTranscript(s, file) {
    if (s.transcript || typeof file !== "string" || !path.isAbsolute(file) || path.basename(file) !== `${s.sid}.jsonl`) return;
    s.transcript = file;
    this.follow(s);
    this.save(s);
  }

  idle(s) {
    s.interruptAt = 0;
    clearTimeout(s.stopping);
    s.stopping = null;
    if (s.state === "idle") return;
    s.state = "idle";
    this.changed(s);
  }

  online(s) {
    return s.courierSeen > Date.now() - 45e3;
  }

  summary(s) {
    const open = [...s.asks.values()].filter((a) => !a.done);
    return {
      sid: s.sid,
      epoch: s.log.epoch,
      title: s.title || path.basename(s.cwd || "") || "Claude Code",
      cwd: tilde(s.cwd),
      state: open.length ? "waiting" : s.state,
      ask: open[0]?.ask || null,
      online: this.online(s),
      inbox: s.inbox,
      queued: [...s.msgs.values()].filter((m) => m.state === "queued").length,
      since: s.startedAt,
      lastActivity: s.lastActivity,
      tmux: !!s.tmux?.pane,
    };
  }

  // The process a session's courier belongs to, which is Claude Code itself.
  async knowProcess(s, pid) {
    if (!Number.isInteger(pid) || pid < 2 || s.pid === pid) return;
    s.pid = pid;
    s.born = (await startOf(pid)) || "";
    if (this.sessions.get(s.sid) === s) this.save(s);
  }

  // Sessions whose Claude Code has gone without saying goodbye (a crash, a kill -9, a reboot).
  async sweep() {
    const now = Date.now();
    for (const s of [...this.sessions.values()]) {
      const quiet = now - Math.max(s.courierSeen, s.since);
      const gone = s.pid ? quiet > 45e3 && !(await sameProcess(s.pid, s.born)) : quiet > 24 * 3600e3 && now - s.lastActivity > 24 * 3600e3;
      if (gone) this.turnOff(s.sid, { why: "the session ended" });
      else this.changed(s); // it may have gone quiet
    }
  }

  // ---------------------------------------------------------------- phones: streams and presence

  sees(dev, s) {
    return !!s && !!s.scopes[dev.via];
  }

  // conn: { id, dev, send(event, data), close(), busy() }. busy() is true while the phone can't keep up; the transport
  // calls sync(conn) when it can again, and changes made meanwhile arrive as one.
  attach(conn, { watch = null, visible = true } = {}) {
    Object.assign(conn, { seen: Date.now(), visible: visible !== false, mark: null });
    this.conns.set(conn.id, conn);
    conn.send("hello", { version: this.version, api: 1, computer: this.computer, stream: conn.id, device: this.devices[conn.dev.via]?.public(conn.dev) || conn.dev, sessions: this.visible(conn.dev).map((s) => this.summary(s)) });
    if (watch?.sid) this.watch(conn, watch);
  }

  detach(conn) {
    this.conns.delete(conn.id);
  }

  // Which session a stream follows, and from where. Only this one's conversation is sent.
  watch(conn, { sid, epoch, c } = {}) {
    const s = typeof sid === "string" ? this.sessions.get(sid) : null;
    if (!this.sees(conn.dev, s)) {
      conn.mark = null;
      if (sid) conn.send("gone", { sid: String(sid).slice(0, 80), why: "not shared any more" });
      return false;
    }
    conn.mark = { sid, epoch, c };
    this.sync(conn, true);
    return true;
  }

  sync(conn, always = false) {
    const s = conn.mark && this.sessions.get(conn.mark.sid);
    if (!this.sees(conn.dev, s) || conn.busy?.()) return;
    if (!always && conn.mark.epoch === s.log.epoch && conn.mark.c === s.log.c) return;
    for (const m of s.log.since(conn.mark.epoch, conn.mark.c)) conn.send("sync", { sid: s.sid, ...m });
    conn.mark = { sid: s.sid, epoch: s.log.epoch, c: s.log.c };
  }

  // Gathers changes made close together into one message.
  changed(s) {
    s.timer ??= setTimeout(() => {
      s.timer = null;
      if (this.sessions.get(s.sid) !== s) return; // turned off meanwhile
      const sum = this.summary(s);
      const said = JSON.stringify({ ...sum, lastActivity: Math.floor(sum.lastActivity / 60e3) });
      if (said !== s.said) {
        s.said = said;
        this.emit(s, "session", sum);
      }
      for (const c of this.conns.values()) if (c.mark?.sid === s.sid) this.sync(c);
    }, 20);
  }

  emit(s, event, data) {
    for (const c of this.conns.values()) if (this.sees(c.dev, s)) c.send(event, data);
  }

  visible(dev) {
    return [...this.sessions.values()].filter((s) => this.sees(dev, s));
  }

  // A phone is there when its app has spoken up lately. An open socket alone proves nothing.
  present(dev, { looking = false } = {}) {
    const since = Date.now() - PRESENT_MS;
    return [...this.conns.values()].some((c) => c.dev.id === dev.id && c.seen > since && (!looking || c.visible));
  }

  phonesNow() {
    return new Set([...this.conns.values()].filter((c) => c.seen > Date.now() - PRESENT_MS).map((c) => c.dev.id)).size;
  }

  audience(s) {
    return SCOPES.filter((k) => s.scopes[k]).flatMap((k) => this.devices[k]?.all || []);
  }

  // Something wants a person. Open apps get a note at once. A push, for phones that asked for them and aren't looking, waits a
  // few seconds and goes only if it is `still` true: whoever sits at the computer has usually answered by then.
  attention(s, what, still = () => true) {
    this.emit(s, "notice", { sid: s.sid, what });
    if (!this.push) return;
    setTimeout(() => {
      if (this.sessions.get(s.sid) !== s || !still()) return;
      const all = this.audience(s);
      const away = all.filter((d) => !this.present(d, { looking: true }));
      this.push.notify({ phones: away, looking: away.length < all.length, what, title: this.summary(s).title });
    }, this.config.notify.delaySec * 1000).unref?.();
  }

  // Cuts a phone off: its streams, what it had queued, its notifications. The transport's store has already forgotten it.
  drop(id, why = "revoked") {
    for (const s of this.sessions.values()) {
      for (const m of [...s.msgs.values()]) if (m.by === id && m.state === "queued") this.forgetMsg(s, m);
    }
    for (const c of [...this.conns.values()]) {
      if (c.dev.id !== id) continue;
      c.send("bye", { why });
      this.conns.delete(c.id);
      c.close();
    }
    this.budgets.delete(id);
    this.push?.forget(id);
  }

  revoke(id, why = "revoked") {
    for (const k of SCOPES) {
      if (!this.devices[k]?.revoke(id)) continue;
      this.drop(id, why);
      this.log(`device removed (${why})`);
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- prompts and questions

  // Puts a permission prompt or a question in front of the phones. The terminal's own dialog is open at the same time, and
  // the first valid answer wins. Returns null when no phone could see it, otherwise { result, close }: a promise of the
  // hook's answer (null: none from here), and a way to say the hook has gone.
  ask(s, { tool, input, suggestions = [], cwd = "", agent = "" }, seconds) {
    if (!this.audience(s).length) return null;
    if ([...s.asks.values()].filter((a) => !a.done).length >= MAX_OPEN_ASKS) return null;
    const kind = tool === "AskUserQuestion" ? "question" : tool === "ExitPlanMode" ? "plan" : "permission";
    let rules = suggestions.filter((u) => u?.type === "addRules" && u.behavior === "allow" && Array.isArray(u.rules) && u.rules.length);
    const rule = rules.flatMap((u) => u.rules.map(ruleText)).join(", ");
    if (rule.length > MAX_RULE) rules = [];
    const size = Buffer.byteLength(JSON.stringify(input ?? null));
    const created = Date.now();
    const a = {
      id: rid(), ask: kind, tool: String(tool || "").slice(0, 200), input, rules, key: callKey(tool, input), agent, cut: size > MAX_ASK_BYTES,
      created, expires: created + seconds * 1000, done: false,
    };
    const result = new Promise((resolve) => { a.resolve = resolve; });
    a.timer = setTimeout(() => this.settle(s, a, "expired"), seconds * 1000);
    s.asks.set(a.id, a);
    s.log.put({
      kind: "ask", id: a.id, state: "open", ask: kind, tool: a.tool, input: a.cut ? null : input ?? null, ...(a.cut ? { cut: size } : {}),
      ...(rules.length ? { rule } : {}),
      cwd: tilde(String(cwd || s.cwd)), ...(agent ? { agent: String(agent).slice(0, 80) } : {}), created, expires: a.expires,
    }, { pinned: true });
    this.attention(s, kind, () => !a.done);
    return { id: a.id, result, close: () => this.settle(s, a, "computer") };
  }

  // Ends a prompt, once. `how` is what became of it; `sure` turns true when the transcript shows Claude Code took it.
  settle(s, a, how, { result = null, by = null, sure = true } = {}) {
    if (a.done) return false;
    Object.assign(a, { done: true, how, by, sure, at: Date.now() });
    clearTimeout(a.timer);
    a.resolve(result);
    this.record(s, a);
    const done = [...s.asks.values()].filter((x) => x.done);
    for (const x of done.slice(0, Math.max(0, done.length - 20))) this.forgetAsk(s, x);
    a.keep = setTimeout(() => this.forgetAsk(s, a), KEEP_DONE_MS);
    a.keep.unref?.();
    return true;
  }

  withDecision(s, rec) {
    const decided = rec.kind === "tool" && s.decided.get(rec.id);
    return decided ? { ...rec, decided } : rec;
  }

  record(s, a) {
    if (a.call) {
      s.decided.set(a.call, { how: a.how, ...(a.by ? { by: a.by.name } : {}) });
      if (s.decided.size > 500) s.decided.delete(s.decided.keys().next().value);
      const rec = s.log.get(a.call);
      if (rec) s.log.put(this.withDecision(s, rec));
    }
    s.log.put({ kind: "ask", id: a.id, state: "done", ask: a.ask, tool: a.tool, how: a.how, sure: a.sure, ...(a.by ? { by: { id: a.by.id, name: a.by.name } } : {}), created: a.created, at: a.at }, { pinned: true });
  }

  forgetAsk(s, a) {
    clearTimeout(a.keep);
    s.asks.delete(a.id);
    s.log.del(a.id);
  }

  // What the session's own records say about a tool call. A prompt answered at the computer is closed on every phone at
  // once, and an answer sent from a phone is confirmed, or corrected when the computer had answered first: Claude Code
  // ignores the later answer without saying so.
  evidence(s, e) {
    if (e.type === "blocked") { // a hook, ours or another plugin's, stopped a prompt before Claude saw it: no turn begins
      s.blockedAt = e.at;
      if (s.wasIdle) this.idle(s);
      return;
    }
    const key = callKey(e.tool, e.input);
    const mine = [...s.asks.values()].filter((a) => a.key === key);
    const sent = mine.filter((a) => a.done && !a.sure && a.by).at(-1);
    const a = sent || mine.find((x) => !x.done);
    if (!a) return;
    const text = e.text || "";
    const rejected = e.type === "result" && !!e.error && REJECTED.test(text);
    a.call = e.id || null;
    const elsewhere = a.ask === "question" ? "answered-computer" : rejected ? "denied-computer" : "allowed-computer";
    if (!sent) {
      if (e.type === "result" || a.ask !== "question") this.settle(s, a, elsewhere);
      return;
    }
    if (e.type === "started" && a.ask === "question") return; // it starts either way; the result says whose answers
    let applied;
    if (e.type === "started") applied = a.how.startsWith("allowed");
    else if (a.how === "stopped") applied = rejected || text.includes(STOPPED);
    else if (e.by) applied = e.by === "hook";
    else if (a.how === "denied") applied = !!e.error && text.includes(DENIED);
    else if (a.how === "answered") applied = !text || Object.values(a.answers || {}).every((v) => text.includes(v));
    else applied = !rejected;
    a.sure = true;
    if (!applied) Object.assign(a, { how: elsewhere, by: null });
    this.record(s, a);
  }

  decide(dev, id, body) {
    const s = typeof body.sid === "string" ? this.sessions.get(body.sid) : null;
    if (!this.sees(dev, s)) return no(404, "gone", "That session isn't shared with this phone any more.");
    if (body.epoch !== s.log.epoch) return no(409, "epoch", "This session was reloaded. Look at it again before you answer.");
    const a = s.asks.get(id);
    if (!a) return no(410, "gone", "That request isn't open any more.");
    if (a.done) return no(409, "resolved", "That was already answered.", { how: a.how, mine: a.by?.id === dev.id });
    if (Date.now() >= a.expires) {
      this.settle(s, a, "expired");
      return no(410, "expired", "That request has expired. Answer it at the computer.");
    }
    const by = { id: dev.id, name: dev.name };
    const send = (how, result, more = {}) => {
      Object.assign(a, more);
      this.settle(s, a, how, { result, by, sure: how === "left" });
      this.log(`${a.ask} ${how} from a phone`);
      return reply(200, { ok: true, how });
    };
    if (body.decision === "leave") return send("left", null);
    if (a.ask === "question") {
      const asked = (a.input?.questions || []).map((q) => q.question);
      const answers = body.answers && typeof body.answers === "object" && !Array.isArray(body.answers) ? body.answers : null;
      if (!answers || !asked.length || !asked.every((q) => typeof answers[q] === "string" && answers[q].trim() && answers[q].length <= 4000)) return no(400, "answers", "Answer every question first.");
      const clean = Object.fromEntries(asked.map((q) => [q, answers[q]]));
      return send("answered", { decision: { behavior: "allow", updatedInput: { ...a.input, answers: clean } } }, { answers: clean });
    }
    if (body.decision === "deny") return send("denied", { decision: { behavior: "deny", message: DENIED } });
    if (body.decision !== "allow" && body.decision !== "session") return no(400, "decision", "Choose Allow or Deny.");
    // What can't be shown in full can't be allowed from here.
    if (a.cut) return no(409, "cut", "This request is too long to show in full, so it can only be allowed at the computer.");
    const allow = { behavior: "allow", ...(a.ask === "plan" ? { updatedInput: a.input } : {}) };
    if (body.decision === "session") {
      if (!a.rules.length) return no(400, "decision", "Claude Code offered no rule for this one. Allow it once instead.");
      // Only for this session: a tap on a phone never writes to a settings file.
      allow.updatedPermissions = a.rules.map((u) => ({ type: "addRules", rules: u.rules, behavior: "allow", destination: "session" }));
    }
    return send(body.decision === "session" ? "allowed-session" : "allowed", { decision: allow });
  }

  // ---------------------------------------------------------------- messages

  // Accepts a phone's message once per id. It waits here until the session's courier takes it.
  send(dev, s, body) {
    if (body.epoch !== s.log.epoch) return no(409, "epoch", "This session was reloaded, so your message wasn't sent. Check it and send it again.");
    const id = String(body.id || "");
    if (!MSG_ID.test(id)) return no(400, "id", "The message had no id.");
    if (s.taken.has(id)) return reply(200, { id, state: s.msgs.get(id)?.state || "delivered", again: true });
    if (s.refused.has(id)) return no(409, "late", "That message came too late, so it wasn't sent.");
    if (!s.inbox) return no(409, "inbox", "This Claude Code can't take messages from a phone.");
    const text = String(body.text || "").replace(/\r\n?/g, "\n").trim();
    if (!text) return no(400, "empty", "Type a message first.");
    if (text.length > 20000) return no(413, "long", "That message is too long (20,000 characters at most).");
    if ([...s.msgs.values()].filter((m) => m.state === "queued").length >= MAX_WAITING) return no(429, "queue", "Too many messages are waiting already.");
    s.taken.add(id);
    if (s.taken.size > 1000) s.taken.delete(s.taken.values().next().value);
    const m = { id, text, state: "queued", by: dev.id, name: dev.name, ts: new Date().toISOString() };
    s.msgs.set(id, m);
    this.showMsg(s, m);
    s.courier?.wake?.();
    return reply(200, { id, state: m.state });
  }

  // Which of these messages the computer has accepted: for a phone whose request got no answer. The answer is final: a
  // request still on its way is refused when it arrives, so sending the message again can't make two of it.
  check(s, body) {
    if (body.epoch !== s.log.epoch) return no(409, "epoch", "This session was reloaded.");
    const ids = (Array.isArray(body.ids) ? body.ids : []).slice(0, 50).filter((id) => typeof id === "string" && MSG_ID.test(id));
    for (const id of ids) if (!s.taken.has(id)) s.refused.add(id);
    while (s.refused.size > 1000) s.refused.delete(s.refused.values().next().value);
    return reply(200, { taken: ids.filter((id) => s.taken.has(id)) });
  }

  showMsg(s, m) {
    s.log.put({ kind: "msg", id: m.id, text: m.text, state: m.state, by: { id: m.by, name: m.name }, ts: m.ts }, { pinned: true });
  }

  forgetMsg(s, m) {
    clearTimeout(m.timer);
    s.msgs.delete(m.id);
    s.log.del(m.id);
  }

  // Takes a message back, or clears one whose delivery failed or is unknown. One that was handed over can't be taken back.
  unsend(s, body) {
    const m = s.msgs.get(String(body.id || ""));
    if (body.epoch !== s.log.epoch || !m) return no(404, "gone", "That message isn't waiting any more.");
    if (m.state === "handed" || m.state === "sent") return no(409, "sent", "It's already with Claude Code.");
    this.forgetMsg(s, m);
    return reply(200, { ok: true });
  }

  // The courier (a child process of the session) asks for messages; `respond` answers its long poll. One courier per session: a
  // second is told to leave while the first is still polling. What an earlier one took and never accounted for may or may
  // not have reached Claude, so it is marked unknown and only a person can send it again.
  courier(s, cid, respond) {
    const now = Date.now();
    if (s.courier && s.courier.cid !== cid && (s.courier.res || s.courierSeen > now - 5e3)) return respond({ exit: true, reason: "another courier" });
    if (s.courier?.cid !== cid) this.unaccounted(s);
    s.courierSeen = now;
    const c = (s.courier = { cid, res: null, wake: null });
    const answer = (body) => { if (c.res) { c.res = null; clearTimeout(c.timer); respond(body); } };
    c.res = answer;
    c.wake = () => {
      const ready = [...s.msgs.values()].filter((m) => m.state === "queued");
      if (!ready.length || !c.res) return;
      for (const m of ready) {
        m.state = "handed";
        m.timer = setTimeout(() => { if (m.state === "handed") { m.state = "unknown"; this.showMsg(s, m); } }, 30e3);
        this.showMsg(s, m);
      }
      answer({ messages: ready.map((m) => ({ id: m.id, text: `[phone ${s.nonce}] ${m.text}` })) });
    };
    c.timer = setTimeout(() => answer({}), 25e3);
    this.changed(s);
    c.wake();
    // Called when the poll's connection closes: without an answer, the courier died.
    return () => {
      if (!c.res) return;
      c.res = null;
      clearTimeout(c.timer);
      s.courierSeen = Math.min(s.courierSeen, Date.now() - 40e3);
      setTimeout(() => this.changed(s), 6e3).unref?.();
    };
  }

  unaccounted(s) {
    for (const m of s.msgs.values()) {
      if (m.state !== "handed") continue;
      clearTimeout(m.timer);
      m.state = "unknown";
      this.showMsg(s, m);
    }
  }

  // The courier's report: which messages the inbox took, and which it refused.
  delivered(s, { ids = [], failed = [] }) {
    for (const m of [...s.msgs.values()]) {
      const ok = ids.includes(m.id), bad = failed.includes(m.id);
      if (!ok && !bad) continue;
      clearTimeout(m.timer);
      m.state = ok ? "sent" : "failed";
      this.showMsg(s, m);
      if (ok) { s.state = "working"; s.interruptAt = 0; }
    }
    this.changed(s);
  }

  // The transcript shows it: the message is part of the conversation now.
  arrived(s, text) {
    const same = (m) => m.text.trim() === text.trim() || (text.length >= 20000 && m.text.startsWith(text.slice(0, 19000)));
    const m = [...s.msgs.values()].find((x) => x.state !== "queued" && same(x));
    if (m) this.forgetMsg(s, m);
  }

  // ---------------------------------------------------------------- stop

  // Inside tmux an Escape key press stops Claude at once. Elsewhere it stops at its next tool call, and an open prompt is
  // refused with "stop", which ends the turn there and then.
  async stop(dev, s, body) {
    if (body.epoch !== s.log.epoch) return no(409, "epoch", "This session was reloaded. Look at it again first.");
    const open = [...s.asks.values()].filter((a) => !a.done);
    if (s.state === "idle" && !open.length) return reply(200, { ok: true, how: "idle" });
    s.interruptAt = Date.now();
    const by = { id: dev.id, name: dev.name };
    for (const a of open) this.settle(s, a, "stopped", { result: { decision: { behavior: "deny", message: STOPPED, interrupt: true } }, by });
    let how = open.length ? "now" : "next";
    if (await pressEscape(s)) {
      how = "now";
      // Older versions leave no trace when Claude is stopped before it said anything.
      const at = s.lastActivity;
      clearTimeout(s.stopping);
      s.stopping = setTimeout(() => { if (s.lastActivity === at) this.idle(s); }, 5e3);
    }
    this.log(`stop from a phone (${how})`);
    return reply(200, { ok: true, how });
  }

  // Asked by the hook before every tool call.
  takeStop(s) {
    const stop = s.interruptAt > Date.now() - 30e3;
    s.interruptAt = 0;
    return stop;
  }

  // ---------------------------------------------------------------- what the session's hooks report

  event(s, body) {
    s.lastActivity = Date.now();
    const settleOpen = () => { for (const a of [...s.asks.values()]) if (!a.done && !a.agent) this.settle(s, a, "computer"); };
    switch (body.event) {
      case "prompt":
        if (body.at <= s.blockedAt) break;
        s.wasIdle = s.state === "idle";
        s.turns++;
        s.state = "working";
        s.interruptAt = 0;
        break;
      case "tooldone":
        this.evidence(s, { type: "result", id: body.id, tool: body.tool, input: body.input, error: body.ok === false });
        break;
      case "interrupted":
        settleOpen();
        this.idle(s);
        break;
      case "stop":
      case "failed": {
        settleOpen();
        this.idle(s);
        const turn = s.turns;
        this.attention(s, body.event === "stop" ? "done" : "failed", () => s.turns === turn && s.state === "idle");
        break;
      }
      case "end":
        return this.turnOff(s.sid, { why: body.reason === "clear" ? "the conversation was cleared" : "the session ended" });
    }
    this.changed(s);
  }

  // ---------------------------------------------------------------- the API

  spend(dev) {
    const now = Date.now();
    const b = this.budgets.get(dev.id) || { left: 60, at: now };
    b.left = Math.min(60, b.left + ((now - b.at) / 1000) * 15);
    b.at = now;
    this.budgets.set(dev.id, b);
    if (b.left < 1) return false;
    b.left--;
    return true;
  }

  // One request from an authenticated phone. `conn` is its stream, when the transport knows it.
  async api(dev, method, route, body = {}, conn = null) {
    if (!this.spend(dev)) return no(429, "slow", "Too many requests. Wait a moment.");
    const stream = conn || (typeof body.stream === "string" && this.conns.get(body.stream));
    const own = stream && stream.dev.id === dev.id ? stream : null;
    if (own) own.seen = Date.now();
    const at = `${method} ${route}`;

    if (at === "GET /api/state") return reply(200, { version: this.version, api: 1, device: this.devices[dev.via]?.public(dev) || dev, sessions: this.visible(dev).map((s) => this.summary(s)), pending: [] });
    if (at === "POST /api/watch") return own ? reply(200, { ok: this.watch(own, body) || !body.sid }) : no(404, "stream", "That connection has closed.");
    if (at === "POST /api/here") {
      if (!own) return no(404, "stream", "That connection has closed.");
      if (typeof body.visible === "boolean") own.visible = body.visible;
      return reply(200, { ok: true });
    }
    if (at === "GET /api/devices") return reply(200, { devices: this.devices[dev.via].all, me: dev.id });
    if (at === "DELETE /api/devices/me") {
      setImmediate(() => this.revoke(dev.id, "unpaired on the phone")); // after this answer is on its way
      return reply(200, { ok: true });
    }
    if (route === "/api/push" && this.push) return this.push.api(dev, method, body);
    const pm = at.match(/^POST \/api\/pending\/([A-Za-z0-9_-]{6,20})$/);
    if (pm) return body.epoch ? this.decide(dev, pm[1], body) : no(409, "reload", "slash-rc was updated on your computer. Close this page and open it again.");

    const m = route.match(/^\/api\/sessions\/([A-Za-z0-9_-]{1,80})\/([a-z]+)$/);
    const s = m ? this.sessions.get(m[1]) : null;
    if (!m) return no(404, "route", "This version of slash-rc on your computer doesn't know that request.");
    if (!this.sees(dev, s)) return no(404, "gone", "That session isn't shared with this phone any more.");
    if (m[2] === "items" && method === "GET") {
      // A page from before this version asks without an epoch and expects the old shape.
      if (!body.epoch) return reply(200, { session: this.summary(s), items: [{ kind: "assistant", id: "updated", text: "slash-rc was updated on your computer. Close this page and open it again." }], pending: [], queued: [] });
      if (body.epoch !== s.log.epoch) return no(409, "epoch", "This session was reloaded.");
      return reply(200, s.log.before(Number(body.before) || Infinity));
    }
    if (m[2] === "output" && method === "GET") {
      const t = s.reader?.output(String(body.id || ""));
      if (!t) return no(404, "gone", "That output isn't available any more.");
      const input = JSON.stringify(t.input ?? null, null, 2) || "";
      return reply(200, { output: t.output, input: input.length > 20000 ? `${input.slice(0, 20000)}\n…` : input });
    }
    if (method !== "POST") return no(404, "route", "No such request.");
    if (m[2] === "send") return this.send(dev, s, body);
    if (m[2] === "check") return this.check(s, body);
    if (m[2] === "unsend") return this.unsend(s, body);
    if (m[2] === "interrupt") return this.stop(dev, s, body);
    if (m[2] === "off") {
      this.turnOff(s.sid, { why: "turned off from a phone" });
      return reply(200, { ok: true });
    }
    return no(404, "route", "No such request.");
  }
}
