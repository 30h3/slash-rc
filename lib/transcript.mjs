// Reads a Claude Code transcript (JSONL) as it grows and turns it into the records the phone shows: your messages,
// Claude's replies, tool calls with their results, turn ends.
//
// The transcript's schema isn't documented, so this reads it defensively: an entry it doesn't understand is skipped,
// never fatal; a line that is only half written waits for its newline; a file that was cut, replaced or rewritten is read
// again from its tail and compared with what is already known.
import crypto from "node:crypto";
import fs from "node:fs";

const PEER_HEAD = /^(?:Another Claude session sent a message(?: while you were working)?:|A peer session sent a message while you were working:)\n/;
const PEER_TAIL = /\n\n(?:This came from another Claude session|That "other Claude session"|IMPORTANT: This is NOT from your user|This is from another Claude session)[\s\S]*$/;

const MAX_TEXT = 20000; // of one message, and of one tool's output when the phone asks for all of it
const MAX_OUT = 600; // of a tool's output sent along with the conversation
const MAX_LINE = 32 * 1024 * 1024; // a longer line is skipped rather than held in memory
const PRINT = 256; // bytes before the read position, compared to notice a rewritten file
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}\n… (${s.length - n} more characters)` : s);

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c) => (c?.type === "text" ? c.text : "")).filter(Boolean).join("\n");
}

// A short, readable line for a tool call: what it runs or touches.
export function toolSummary(name, input = {}) {
  const i = input || {};
  if (Array.isArray(i.questions) && i.questions[0]?.question) return clip(i.questions.map((q) => q.question).join(" · "), 300);
  if (Array.isArray(i.todos)) return clip(i.todos.map((t) => t.content || t.subject || "").filter(Boolean).join(" · "), 300);
  const pick = i.command ?? i.file_path ?? i.path ?? i.pattern ?? i.url ?? i.query ?? i.description ?? i.prompt ?? i.skill;
  if (typeof pick === "string") return clip(pick.replace(/\s+/g, " ").trim(), 300);
  try {
    return clip(JSON.stringify(i), 300);
  } catch {
    return "";
  }
}

// What the phone sent comes back through the inbox as a peer message; take the framing off and say so.
export function unwrapPeer(text, nonce) {
  if (!PEER_HEAD.test(text)) return null;
  let body = text.replace(PEER_HEAD, "").replace(PEER_TAIL, "");
  const tag = nonce ? `[phone ${nonce}] ` : null;
  const fromPhone = !!tag && body.startsWith(tag);
  if (fromPhone) body = body.slice(tag.length);
  return { body, fromPhone };
}

// Turns transcript entries into records. `emit(record)` adds or replaces one by id; `signal(event)` reports what a tool
// call did, which is how the daemon learns that a prompt was answered at the computer.
class Builder {
  constructor(nonce, emit, signal) {
    this.nonce = nonce;
    this.emit = emit;
    this.signal = signal;
    this.replies = new Map(); // message id -> record, so a reply's blocks join into one
    this.tools = new Map(); // tool call id -> { rec, input, output }
    this.version = "";
  }

  bound(map, n) {
    while (map.size > n) map.delete(map.keys().next().value);
  }

  entry(line) {
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      return;
    }
    if (!d || typeof d !== "object" || d.isSidechain) return; // a subagent's own conversation
    if (typeof d.version === "string") this.version = d.version;
    const ts = d.timestamp || null;
    if (d.type === "user" && d.message) return this.user(d, ts);
    if (d.type === "assistant" && d.message) return this.assistant(d.message, ts);
    if (d.type === "system" && d.subtype === "turn_duration") return this.turn({ kind: "turn", id: d.uuid, ms: d.durationMs, ts });
    if (d.type === "system" && d.subtype === "compact_boundary") return this.emit({ kind: "note", id: d.uuid, text: "Claude Code summarized the earlier conversation to make room.", ts });
    if (d.type === "system" && /^UserPrompt\w+ operation blocked by hook/.test(d.content || "")) return this.signal({ type: "blocked", at: Date.parse(ts) || Date.now() });
    // Written the moment a tool starts, so also the moment a prompt was allowed (Claude Code 2.1.358; older versions
    // say nothing until the tool has finished).
    if (d.type === "call-started" && d.toolUseId) return this.signal({ type: "started", id: d.toolUseId, tool: d.name, input: d.input });
  }

  // A turn's end is also the end of any call that never reported back.
  turn(rec) {
    for (const t of this.tools.values()) {
      if (t.rec.state !== "running") continue;
      t.rec = { ...t.rec, state: "stopped" };
      this.emit(t.rec);
    }
    this.emit(rec);
  }

  user(d, ts) {
    const c = d.message.content;
    if (Array.isArray(c) && c.some((x) => x?.type === "tool_result")) {
      for (const r of c) if (r?.type === "tool_result" && r.tool_use_id) this.result(r, d);
      return;
    }
    const text = textOf(c);
    if (!text) return;
    if (d.isCompactSummary) return; // the summary Claude reads, not something you typed
    const peer = unwrapPeer(text, this.nonce);
    if (peer) return this.emit({ kind: "user", id: d.uuid, text: clip(peer.body, MAX_TEXT), via: peer.fromPhone ? "phone" : "peer", ts });
    if (/^\[Request interrupted by user/.test(text)) return this.turn({ kind: "turn", id: d.uuid, interrupted: true, ts });
    if (d.isMeta) return; // reminders, command output and other context Claude Code adds
    if (/^<(command-name|command-message|local-command-stdout|local-command-caveat)>/.test(text.trim())) {
      const cmd = text.match(/<command-name>([^<]*)<\/command-name>/)?.[1];
      const args = text.match(/<command-args>([^<]*)<\/command-args>/)?.[1];
      if (cmd) this.emit({ kind: "user", id: d.uuid, text: `${cmd}${args ? ` ${args}` : ""}`, via: "terminal", command: true, ts });
      return;
    }
    this.emit({ kind: "user", id: d.uuid, text: clip(text, MAX_TEXT), via: "terminal", ts });
  }

  result(r, d) {
    const text = (typeof r.content === "string" ? r.content : textOf(r.content)) || "";
    const t = this.tools.get(r.tool_use_id);
    const by = d.permissionDecision?.source;
    this.signal({ type: "result", id: r.tool_use_id, tool: t?.rec.name, input: t?.input, error: !!r.is_error, text: text.slice(0, 2000), by: typeof by === "string" ? by : undefined });
    if (!t) return;
    t.output = clip(text, MAX_TEXT);
    t.rec = { ...t.rec, state: r.is_error ? "error" : "done", out: text.slice(0, MAX_OUT) };
    if (text.length > MAX_OUT) t.rec.more = text.length - MAX_OUT;
    this.emit(t.rec);
  }

  assistant(m, ts) {
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type === "text" && b.text) {
        const id = `${m.id}:t`;
        const had = this.replies.get(id);
        const rec = had ? { ...had, text: clip(`${had.text}\n\n${b.text}`, MAX_TEXT) } : { kind: "assistant", id, text: clip(b.text, MAX_TEXT), ts };
        this.replies.set(id, rec);
        this.bound(this.replies, 200);
        this.emit(rec);
      } else if (b?.type === "tool_use" && b.id) {
        const rec = { kind: "tool", id: b.id, name: String(b.name || "Tool"), summary: toolSummary(b.name, b.input), state: "running", ts };
        this.tools.set(b.id, { rec, input: b.input, output: "" });
        this.bound(this.tools, 600);
        this.emit(rec);
      }
    }
  }
}

export class TranscriptReader {
  // onRecord(record): one was added or changed. onRewrite(records): everything in the file, when it is first read and
  // when it was replaced. onSignal(event): see Builder.
  constructor(file, { nonce = "", onRecord = () => {}, onRewrite = () => {}, onSignal = () => {}, maxItems = 500, backlogBytes = 4 * 1024 * 1024 } = {}) {
    Object.assign(this, { file, nonce, onRecord, onRewrite, onSignal, maxItems, backlogBytes });
    this.timer = null;
    this.watcher = null;
    this.reset();
  }

  reset() {
    this.ino = null;
    this.pos = 0;
    this.parts = []; // the bytes of a line whose newline hasn't been written yet
    this.partial = 0;
    this.skipping = false;
    this.print = null;
    this.fresh = true; // nothing read yet: collect, then hand over in one go
  }

  start({ pollMs = 400 } = {}) {
    this.read();
    try {
      this.watcher = fs.watch(this.file, () => this.read());
      this.watcher.on("error", () => {}); // the poll carries on
    } catch {
      /* not there yet; the poll finds it */
    }
    this.timer = setInterval(() => this.read(), pollMs);
    return this;
  }

  stop() {
    clearInterval(this.timer);
    this.watcher?.close();
    this.timer = this.watcher = null;
  }

  // The full output of a tool call, for the phone that asked to see all of it.
  output(id) {
    const t = this.builder?.tools.get(id);
    return t ? { output: t.output, input: t.input } : null;
  }

  get version() {
    return this.builder?.version || "";
  }

  read() {
    let fd;
    try {
      fd = fs.openSync(this.file, "r");
      const st = fs.fstatSync(fd);
      const replaced = this.ino !== null && (st.ino !== this.ino || st.size < this.pos || !this.printMatches(fd));
      if (replaced) this.reset();
      if (this.fresh) return this.first(fd, st);
      this.follow(fd, st.size, (line) => this.builder.entry(line));
      this.takePrint(fd);
    } catch {
      /* missing or unreadable for now */
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  // The recent part of a file seen for the first time, or seen again after it was replaced: the phone needs the recent
  // conversation, not all of it. What it says about tools is history, so no signals from here.
  first(fd, st) {
    this.ino = st.ino;
    this.pos = Math.max(0, st.size - this.backlogBytes);
    if (this.pos > 0) {
      const b = Buffer.alloc(1);
      fs.readSync(fd, b, 0, 1, this.pos - 1);
      this.skipping = b[0] !== 0x0a; // started mid-line
    }
    const found = new Map();
    const live = { emit: (rec) => this.onRecord(rec), signal: (e) => this.onSignal(e) };
    const sink = { emit: (rec) => { found.set(rec.id, rec); }, signal: () => {} };
    this.builder = new Builder(this.nonce, (rec) => sink.emit(rec), (e) => sink.signal(e));
    this.follow(fd, st.size, (line) => this.builder.entry(line));
    this.takePrint(fd);
    this.fresh = false;
    Object.assign(sink, live);
    this.onRewrite([...found.values()].slice(-this.maxItems));
  }

  follow(fd, size, onLine) {
    while (this.pos < size) {
      const chunk = Buffer.alloc(Math.min(1 << 20, size - this.pos));
      const n = fs.readSync(fd, chunk, 0, chunk.length, this.pos);
      if (n <= 0) return;
      this.pos += n;
      let from = 0;
      for (let nl = chunk.indexOf(0x0a); nl >= 0 && nl < n; nl = chunk.indexOf(0x0a, from)) {
        // Split on bytes, then decode: a character that straddles two reads stays whole.
        const line = this.parts.length ? Buffer.concat([...this.parts, chunk.subarray(from, nl)]) : chunk.subarray(from, nl);
        this.parts = [];
        this.partial = 0;
        from = nl + 1;
        if (this.skipping) this.skipping = false;
        else if (line.length > 1) onLine(line.toString("utf8"));
      }
      if (from < n && !this.skipping) {
        this.parts.push(chunk.subarray(from, n));
        this.partial += n - from;
        if (this.partial > MAX_LINE) { this.parts = []; this.partial = 0; this.skipping = true; }
      }
    }
  }

  // The bytes just before the read position. Appending never changes them; a rewrite in place almost surely does.
  slice(fd) {
    const n = Math.min(PRINT, this.pos);
    const b = Buffer.alloc(n);
    return crypto.createHash("sha256").update(b.subarray(0, fs.readSync(fd, b, 0, n, this.pos - n))).digest("base64");
  }
  takePrint(fd) {
    this.print = this.slice(fd);
  }
  printMatches(fd) {
    return this.print === null || this.slice(fd) === this.print;
  }
}
