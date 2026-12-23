// Reads a Claude Code transcript (JSONL) as it grows and turns it into the
// items the phone shows: your messages, Claude's replies, tool calls and
// their results, turn ends.
//
// The transcript's schema isn't documented, so this reads it defensively: an
// entry it doesn't understand is skipped, never fatal.
import fs from "node:fs";

const PEER_HEAD = /^(?:Another Claude session sent a message(?: while you were working)?:|A peer session sent a message while you were working:)\n/;
const PEER_TAIL = /\n\n(?:This came from another Claude session|That "other Claude session"|IMPORTANT: This is NOT from your user|This is from another Claude session)[\s\S]*$/;

const MAX_TEXT = 20000;
const MAX_TOOL_TEXT = 4000;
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

export class TranscriptReader {
  constructor(file, { nonce = "", onItem = () => {}, maxItems = 500 } = {}) {
    this.file = file;
    this.nonce = nonce;
    this.onItem = onItem;
    this.maxItems = maxItems;
    this.items = [];
    this.pos = 0;
    this.buf = "";
    this.assistant = new Map(); // message id -> item, so a reply's blocks join into one item
    this.timer = null;
    this.watcher = null;
  }

  // Reads the tail of a long transcript only: the phone needs the recent conversation, not all of it.
  start({ backlogBytes = 4 * 1024 * 1024, pollMs = 400 } = {}) {
    try {
      const size = fs.statSync(this.file).size;
      this.pos = Math.max(0, size - backlogBytes);
      this.skipFirst = this.pos > 0;
    } catch {
      this.pos = 0;
    }
    this.backlog = true;
    this.read();
    this.backlog = false;
    try {
      this.watcher = fs.watch(this.file, () => this.read());
    } catch {
      /* not there yet; the poll finds it */
    }
    this.timer = setInterval(() => this.read(), pollMs);
    return this;
  }

  stop() {
    clearInterval(this.timer);
    this.watcher?.close();
  }

  read() {
    let fd;
    try {
      fd = fs.openSync(this.file, "r");
      const size = fs.fstatSync(fd).size;
      if (size < this.pos) { this.pos = 0; this.buf = ""; } // rewritten
      while (this.pos < size) {
        const chunk = Buffer.alloc(Math.min(1 << 20, size - this.pos));
        const n = fs.readSync(fd, chunk, 0, chunk.length, this.pos);
        if (n <= 0) break;
        this.pos += n;
        this.buf += chunk.subarray(0, n).toString("utf8");
        let nl;
        while ((nl = this.buf.indexOf("\n")) >= 0) {
          const line = this.buf.slice(0, nl);
          this.buf = this.buf.slice(nl + 1);
          if (this.skipFirst) { this.skipFirst = false; continue; } // started mid-line
          if (line.trim()) this.entry(line);
        }
      }
    } catch {
      /* missing or unreadable for now */
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  emit(item, update = false) {
    if (!update) {
      this.items.push(item);
      if (this.items.length > this.maxItems) this.items.splice(0, this.items.length - this.maxItems);
    }
    if (!this.backlog) this.onItem(item, update);
  }

  entry(line) {
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      return;
    }
    if (d.isSidechain) return; // a subagent's own conversation
    const ts = d.timestamp || null;
    if (d.type === "user" && d.message) {
      const c = d.message.content;
      if (Array.isArray(c) && c.some((x) => x?.type === "tool_result")) {
        for (const r of c.filter((x) => x?.type === "tool_result")) {
          const text = typeof r.content === "string" ? r.content : textOf(r.content);
          this.emit({ kind: "tool_result", id: `${r.tool_use_id}:r`, toolUseId: r.tool_use_id, text: clip(text || "", MAX_TOOL_TEXT), isError: !!r.is_error, ts });
        }
        return;
      }
      const text = textOf(c);
      if (!text) return;
      const peer = unwrapPeer(text, this.nonce);
      if (peer) {
        this.emit({ kind: "user", id: d.uuid, text: clip(peer.body, MAX_TEXT), via: peer.fromPhone ? "phone" : "peer", ts });
        return;
      }
      if (/^\[Request interrupted by user/.test(text)) {
        this.emit({ kind: "turn_end", id: d.uuid, interrupted: true, ts });
        return;
      }
      if (d.isMeta) return; // reminders, command output and other context Claude Code adds
      if (/^<(command-name|command-message|local-command-stdout|local-command-caveat)>/.test(text.trim())) {
        const cmd = text.match(/<command-name>([^<]*)<\/command-name>/)?.[1];
        const args = text.match(/<command-args>([^<]*)<\/command-args>/)?.[1];
        if (cmd) this.emit({ kind: "user", id: d.uuid, text: `${cmd}${args ? ` ${args}` : ""}`, via: "terminal", command: true, ts });
        return;
      }
      this.emit({ kind: "user", id: d.uuid, text: clip(text, MAX_TEXT), via: "terminal", ts });
      return;
    }
    if (d.type === "assistant" && d.message) {
      const m = d.message;
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b?.type === "text" && b.text) {
          const key = `${m.id}:t`;
          const had = this.assistant.get(key);
          if (had) {
            had.text = clip(`${had.text}\n\n${b.text}`, MAX_TEXT);
            this.emit(had, true);
          } else {
            const item = { kind: "assistant", id: key, text: clip(b.text, MAX_TEXT), model: m.model, ts };
            this.assistant.set(key, item);
            this.emit(item);
          }
        } else if (b?.type === "tool_use") {
          this.emit({ kind: "tool_use", id: b.id, name: b.name, summary: toolSummary(b.name, b.input), ts });
        }
      }
      if (this.assistant.size > 200) this.assistant.delete(this.assistant.keys().next().value);
      return;
    }
    if (d.type === "system" && d.subtype === "turn_duration") {
      this.emit({ kind: "turn_end", id: d.uuid, durationMs: d.durationMs, ts });
    }
  }
}
