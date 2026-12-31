// Turns a Claude Code transcript (JSON lines) into the records the phone shows: your messages, Claude's replies, tool calls
// with their results, what Claude sent or published, turn ends. Its schema isn't documented, so an entry this doesn't understand is skipped, never fatal.
import fs from "node:fs";
import path from "node:path";
import { isStop } from "./local.mjs";
import { parted, retold } from "./pictures.mjs";
import { pageOf, place } from "./shown.mjs";
import { Tail } from "./tail.mjs";

const REPORT = /^<task-notification>\s*<task-id>([^<]+)<\/task-id>/; // what Claude reads when something in the background has ended
const PEER_HEAD = /^(?:Another Claude session sent a message(?: while you were working)?:|A peer session sent a message while you were working:)\n/;
const BLOCKED = /^UserPrompt\w+ operation blocked by hook/; // before Claude saw it. The hook's reason and the prompt follow
const PEER_TAIL = /\n\n(?:This came from another Claude session|That "other Claude session"|IMPORTANT: This is NOT from your user|This is from another Claude session)[\s\S]*$/;

const UNSEEN = /[\p{Cc}\p{Cf}\s]+/gu; // in a line that a person reads at a glance: white space, and what only looks like none
const MARKS = /^(?:\s*\[Image #\d+\])+\s*/; // what Claude Code puts into somebody's words for a picture. In the middle of them it means something
const PUBLISHES = /^mcp__.+?__(?:publish|create|edit|update)/; // MCP servers' tools that may do that
const ARTIFACT = /^https:\/\/claude\.ai\/(?:(?:code\/)?artifact|public\/artifacts)\/[\w-]+/;

export const MAX_TEXT = 20000; // of one message, and of one tool's output when the phone asks for all of it
export const MAX_THOUGHT = 6000; // of what a model thinks between two steps
export const MAX_OUT = 600; // of a tool's output sent along with the conversation
export const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}\n… (${s.length - n} more characters)` : s);

const isText = (v) => typeof v === "string" && !!v;
const blocks = (content) => (Array.isArray(content) ? content : []);

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c) => (c?.type === "text" ? c.text : "")).filter(Boolean).join("\n");
}

// A short, readable line for a tool call: what it runs or touches.
export function toolSummary(name, input = {}) {
  const i = input || {};
  if (name === "SendUserFile" && Array.isArray(i.files)) return clip(i.files.filter(isText).join(" · "), 300);
  if (Array.isArray(i.questions) && i.questions[0]?.question) return clip(i.questions.map((q) => q?.question).filter(Boolean).join(" · "), 300);
  if (Array.isArray(i.todos)) return clip(i.todos.map((t) => t?.content || t?.subject).filter(Boolean).join(" · "), 300);
  const pick = i.command ?? i.file_path ?? i.path ?? i.pattern ?? i.url ?? i.query ?? i.description ?? i.prompt ?? i.skill;
  if (typeof pick === "string") return clip(pick.replace(/\s+/g, " ").trim(), 300);
  try {
    return clip(JSON.stringify(i), 300);
  } catch {
    return "";
  }
}

// What a tool call does, in words that are read at a glance: the tool's own if it gives some along with the call, or made from what it
// touches. "" where its name and the summary say it best. It is only the tool's word for it, so a request never goes by this.
export function toolWords(name, input) {
  const i = input && typeof input === "object" ? input : {}, tidy = (v) => (typeof v === "string" ? v.replace(UNSEEN, " ").trim() : "");
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) || [];
  if (server) return `${server} · ${tool.replace(/_/g, " ")}`.slice(0, 200);
  const own = tidy(i.description) || (name === "SendMessage" && tidy(i.summary));
  if (own) return own.slice(0, 200);
  const kind = name.toLowerCase().replace(/[^a-z]/g, "");
  const file = tidy(i.file_path ?? i.filePath ?? i.notebook_path ?? i.path).split(/[\\/]+/).filter(Boolean).slice(-2).join("/");
  const what = tidy(i.pattern ?? i.query ?? i.skill), url = tidy(i.url).replace(/^https?:\/\/(www\.)?/, ""), files = blocks(i.files).filter(isText);
  const words = /^(read|view|readfile|notebookread)$/.test(kind) ? file && `Read ${file}`
    : /^(edit|multiedit|notebookedit|patch|editfile)$/.test(kind) ? file && `Edit ${file}`
    : /^(write|create|writefile)$/.test(kind) ? file && `Write ${file}`
    : /^(grep|search|searchfiles|codesearch)$/.test(kind) ? what && `Search for “${what}”`
    : /^(glob|find|findfiles)$/.test(kind) ? what && `Find ${what}`
    : /^(webfetch|fetch)$/.test(kind) ? url && `Open ${url}`
    : /^websearch$/.test(kind) ? what && `Search the web for “${what}”`
    : /^skill$/.test(kind) ? what && `Use the skill ${what}`
    : /^todowrite$/.test(kind) ? "Update the list of what to do"
    : /^senduserfile$/.test(kind) ? files.length && `Send ${files.length > 1 ? `${files.length} files` : tidy(path.basename(files[0]))}`
    : /^exitplanmode$/.test(kind) ? "Show the plan" : "";
  // One that nobody has thought of, with nothing in it to read: its name, taken apart.
  return (words || (toolSummary(name, i).startsWith("{") ? name.replace(/([a-z])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`) : "")).slice(0, 200);
}

// What our own hook says when it stops Claude for a phone (lib/hook.mjs).
export const HALTED = "Stopped from your phone.";

// How a phone's message begins in the session: with the tag that Claude was told of, and a mark that no other message has. Without that,
// Claude Code drops one that says the same as the one before it for half a minute, and "go on" twice in a row isn't a mistake.
export const tagged = (nonce, { mark, text }) => `[phone ${nonce}][${mark}] ${text}`;

// The same the other way round, or null if it isn't a phone's: { text, pictures, msg }. Version 0.1.0 made no marks.
export function untagged(text, nonce) {
  const tag = `[phone ${nonce}]`;
  const [begins, msg] = (nonce && text.startsWith(tag) && /^(?:\[(\w+)\])? /.exec(text.slice(tag.length))) || [];
  return begins ? { ...parted(text.slice(tag.length + begins.length)), via: "phone", ...(msg ? { msg } : {}) } : null;
}

// All of them, or none if it isn't a phone's. In Claude's desktop app those that waited for the end of a turn come as one prompt, each on a line of its
// own. The next one begins only where a line does with this session's own tag, which nobody but Claude is told, and a mark.
export function untaggedAll(text, nonce) {
  if (!untagged(text, nonce)) return [];
  return text.split(new RegExp(`\\n(?=\\[phone ${nonce.replace(/\W/g, "\\$&")}\\]\\[[0-9a-f]{6}\\] )`)).map((one) => untagged(one, nonce));
}

// What the phone sent comes back through the inbox as a peer message; take the framing off and say so. One that Claude reads in the
// middle of a turn is written down without the framing (`bare`). Null if it came another way.
export function unwrapPeer(text, nonce, bare = false) {
  if (!bare && !PEER_HEAD.test(text)) return null;
  const body = text.replace(PEER_HEAD, "").replace(PEER_TAIL, ""), phones = untaggedAll(body, nonce);
  return phones.length ? phones : [{ text: body, via: "peer" }];
}

// Whether one of the Stop hooks that this entry tells of has Claude go on, by a refusal or by something more to know. One that has failed doesn't.
function goesOn({ preventedContinuation: halted, hookErrors: errors, failedHookErrorIndexes: failed, hookAdditionalContext: more }) {
  return !halted && (blocks(errors).some((_, i) => !blocks(failed).includes(i)) || blocks(more).length > 0);
}

// What became of a call, as its result says: "ran", or why it never did: "refused", "stopped" with its turn, "open" when the session ended, or "unanswered" for
// another reason, as when the app decides something by itself or somebody skips a question; and "timeout" for a question that nobody answered in time. "" if that
// isn't clear: older versions say it in words only, and an error can be anything. Whoever tells a person that something was allowed goes by this.
function became(d, error, text) {
  const { decision, source } = d.permissionDecision || {}, { toolCallEnded: ended, toolDenialUnanswered: unanswered } = d;
  const { answers, annotations, afkTimeoutMs: waited } = d.toolUseResult || {}, asked = answers && typeof answers === "object" ? Object.keys(answers) : [];
  if (waited > 0) return "timeout";
  if (asked.length && asked.every((q) => annotations?.[q]?.unanswered)) return "unanswered";
  if (!error || decision === "accept" || ended === "stopped_during_run") return "ran";
  if (unanswered ? unanswered === "stream-closed" : /^Tool permission request failed: .*\bstream closed\b/.test(text)) return "open";
  if (unanswered || (decision === "reject" && source === "config")) return "unanswered";
  if (source === "user_abort" || ended === "stopped_before_run" || /^Tool permission request aborted\b/.test(text)) return "stopped";
  if (decision === "reject" || d.toolDenialKind || /^The user doesn't want to (?:proceed|take this action)/.test(text)) return "refused";
  return /^Exit code \d/.test(text) ? "ran" : "";
}

// A call's result, for whoever wants to know what became of it. by: whose word counted, "hook" for one of the hooks, if it says so. after: how many seconds a
// question had waited.
function outcomeOf(d, r) {
  const text = ((typeof r.content === "string" ? r.content : textOf(r.content)) || "").slice(0, 2000), by = d.permissionDecision?.source, is = became(d, !!r.is_error, text);
  return { type: "result", id: r.tool_use_id, text, became: is, ...(typeof by === "string" ? { by } : {}), ...(is === "timeout" ? { after: Math.round(d.toolUseResult.afkTimeoutMs / 1000) } : {}) };
}

// The calls that have come back since a time, in the transcript that a subagent has of its own. They are near its end.
export function cameBack(file, since, most = 2e6) {
  const fd = fs.openSync(file, "r"), calls = new Map(), back = [];
  try {
    const { size } = fs.fstatSync(fd), part = Buffer.alloc(Math.min(size, most));
    fs.readSync(fd, part, 0, part.length, size - part.length);
    for (const line of part.toString("utf8").split("\n")) {
      let d = null;
      try { d = JSON.parse(line); } catch { continue; }
      for (const b of blocks(d?.message?.content)) {
        if (b?.type === "tool_use") calls.set(b.id, b);
        const { name: tool, input } = (b?.type === "tool_result" && Date.parse(d.timestamp) >= since && calls.get(b.tool_use_id)) || {};
        if (tool) back.push({ ...outcomeOf(d, b), tool, input });
      }
    }
  } finally { fs.closeSync(fd); }
  return back;
}

const AT_ONCE = 1000; // what comes that soon after the end of a turn has waited for it

// What stood behind a command, as it was typed or as another plugin made it. It can have marks like these in it, so it ends at the last one.
function argsIn(text) {
  const [begins, ends] = ["<command-args>", "</command-args>"], from = text.indexOf(begins) + begins.length, to = text.lastIndexOf(ends);
  return from < begins.length ? "" : text.slice(from, to < from ? undefined : to);
}

// Turns transcript entries into records. `emit(record)` adds or replaces one by id; `signal(event)` reports what a tool
// call did, which is how the daemon learns that a prompt was answered at the computer, and that a turn goes on or has ended.
class Builder {
  constructor(file, nonce, emit, signal) {
    this.file = file;
    this.nonce = nonce;
    this.emit = emit;
    this.signal = signal;
    this.replies = new Map(); // message id -> record, so a reply's blocks join into one
    this.tools = new Map(); // tool call id -> { rec, input, output }
    this.version = "";
    this.entrypoint = ""; // what runs it: "cli" is a terminal, "claude-desktop" Claude's own app
    this.title = ""; // the session's name: what somebody called it with /rename, or else what Claude Code calls it
    this.last = null; // the last turn: { prompt, over, said, at }, by the id of the prompt that began it. said: Claude has done something in it. at: when it began, or 0
    this.other = ""; // the prompt of an entry that doesn't say whether it begins a turn
    this.prompts = new Set(); // the turns read so far
    this.failed = false; // whether the last thing said is that the model couldn't be reached
    this.cut = false; // whether it is that somebody stopped Claude
    this.closed = ""; // the record of a turn's end that its Stop hooks showed, as long as nothing else has been said
    this.sent = new Set(); // the helpers, subagents and workflows, that were sent off to work in the background, by id
    this.out = new Set(); // … which Claude hasn't heard from yet
    this.early = new Map(); // words that wait in line for Claude -> when they were written
    this.line = { n: 0, untold: [], emptied: 0 }; // how many wait there, when those were written of which it doesn't say more, and when the last one was taken
    this.work = null; // { from, to }: when Claude last began to work and was done
  }

  // The full output of a tool call, for the phone that asked to see all of it.
  output(id) {
    const t = this.tools.get(id);
    return t ? { output: t.output, input: t.input } : null;
  }

  bound(map, n) {
    while (map.size > n) map.delete(map.keys().next().value);
  }

  // Whether Claude itself waits for a subagent right now.
  waits() {
    for (const { rec } of this.tools.values()) if (rec.state === "running" && /^(Agent|Task)$/.test(rec.name)) return true;
    return false;
  }

  // at: the byte of the file at which the line begins.
  entry(line, at) {
    this.now = { line, at };
    try { this.take(line); } finally { this.now = null; }
  }

  // The pictures in there, by where they are (lib/shown.mjs). Most of a long transcript is pictures, so none of them stays in memory.
  pictures(content) {
    const { line, at } = this.now, all = blocks(content).map((b) => (b?.type === "image" && b.source?.type === "base64" && b.source.data) || "").filter(isText);
    // By the key in front of it, which no text can have in there: its quotes are escaped. What only begins alike would take minutes otherwise.
    const key = '"data":"', from = key.length;
    return all.map((data) => {
      let i = -1;
      do i = line.indexOf(key + data.slice(0, 100), i + 1); while (i >= 0 && !line.startsWith(data, i + from));
      return i < 0 ? null : place(this.file, at + Buffer.byteLength(line.slice(0, i + from)), data);
    }).filter(Boolean);
  }

  take(line) {
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      return;
    }
    if (!d || typeof d !== "object" || d.isSidechain) return; // a subagent's own conversation
    if (typeof d.version === "string") this.version = d.version;
    if (typeof d.entrypoint === "string") this.entrypoint = d.entrypoint;
    if (d.type === "custom-title" || d.type === "ai-title") return this.called(d);
    const ts = d.timestamp || null;
    if (d.type === "user" || d.type === "assistant") [this.cut, this.closed] = [false, ""];
    if (d.type === "user" && d.message) return this.user(d, ts);
    if (d.type === "assistant" && d.message) {
      this.failed = !!d.isApiErrorMessage;
      if (!this.failed) this.running((this.last?.over && this.other) || this.last?.prompt || this.other);
      else if (this.last) this.last.over = true; // the newest versions write no more about it
      return this.assistant(d.message, ts, d.uuid);
    }
    if (d.type === "attachment" && d.attachment?.type === "queued_command") return this.queued(d, ts);
    if (d.type === "queue-operation") this.lined(d.operation, d.content, ts);
    if (d.type === "queue-operation" && d.operation === "remove") return this.back(d.content);
    if (d.type === "queue-operation" && d.operation === "enqueue" && isStop(d.content, this.nonce)) return this.signal({ type: "stopping" }); // it may still wait for a command
    if (d.type === "attachment" && d.attachment?.type === "hook_stopped_continuation" && d.attachment.message === HALTED) return this.turn({ kind: "turn", id: d.uuid, interrupted: true, ts });
    // One of Claude Code's own that isn't for Claude, as /context.
    if (d.type === "system" && d.subtype === "local_command" && isText(d.content)) {
      const name = d.content.match(/<command-name>([^<]*)<\/command-name>/)?.[1];
      if (!name) return;
      this.since(d, "", ts, true);
      return this.signal({ type: "command", name, args: argsIn(d.content), by: d.origin?.kind });
    }
    // Older versions add this to a turn that was stopped as well.
    if (d.type === "system" && d.subtype === "turn_duration" && !this.cut) return this.turn({ kind: "turn", id: this.closed || d.uuid, ms: d.durationMs, ts });
    // Only a terminal gets that. Elsewhere, as in Claude's desktop app, a turn is over when its Stop hooks have run and none has Claude go on.
    if (d.type === "system" && d.subtype === "stop_hook_summary" && this.entrypoint && this.entrypoint !== "cli" && !this.cut && !this.last?.over && !goesOn(d)) {
      const ms = this.last?.at ? Date.parse(ts) - this.last.at : 0;
      this.closed = d.uuid;
      return this.turn({ kind: "turn", id: d.uuid, ...(ms > 0 ? { ms } : {}), ts });
    }
    if (d.type === "system" && d.subtype === "compact_boundary") return this.emit({ kind: "note", id: d.uuid, text: "Claude Code summarized the earlier conversation to make room.", ts });
    if (d.type === "system" && BLOCKED.test(d.content || "")) {
      const [why, ...words] = d.content.split("\n\nOriginal prompt: "), text = words.join("\n\nOriginal prompt: ");
      if (!why.endsWith(`\n${HALTED}`)) return this.signal({ type: "blocked", at: Date.parse(ts) || Date.now(), text });
      // Nobody's prompt, but a Stop (isStop in local.mjs). Nothing else says that it ended the turn, if one was running.
      if (this.last && !this.last.over) this.turn({ kind: "turn", id: d.uuid, interrupted: true, ts });
      return this.signal({ type: "halted" });
    }
    if (d.type === "system" && /^Dropped a peer message from unknown\b/.test(d.content || "")) return this.signal({ type: "dropped", at: Date.parse(ts) || Date.now() });
    // Written the moment a tool starts, so also the moment a prompt was allowed (Claude Code 2.1.358; older versions
    // say nothing until the tool has finished).
    if (d.type === "call-started" && d.toolUseId) return this.signal({ type: "started", id: d.toolUseId, tool: d.name, input: d.input });
  }

  // Both are written again with nearly everything else.
  called({ type, customTitle, aiTitle }) {
    const name = String((type === "ai-title" ? aiTitle : customTitle) ?? "").replace(UNSEEN, " ").trim().slice(0, 200);
    this.names = { ...this.names, [type]: name };
    const title = this.names["custom-title"] || this.names["ai-title"] || "";
    if (title === this.title) return;
    this.title = title;
    this.signal({ type: "title" });
  }

  // An entry that only a turn that is running can have. began: its time, if it is the one that began it.
  running(prompt, began = null) {
    if (!prompt) return;
    const same = this.last?.prompt === prompt;
    this.last = { prompt, over: false, said: same && this.last.said, at: same ? this.last.at : Date.parse(began) || 0 };
    // Turns that follow each other at once are one time of work: what waited in line during the first can come after the second.
    if (!same && this.last.at) this.work = { from: this.last.at - this.work?.to < AT_ONCE ? this.work.from : this.last.at };
    this.other = "";
    this.prompts.delete(prompt);
    this.prompts.add(prompt);
    this.bound(this.prompts, 100);
    this.signal({ type: "turn", prompt, state: "on", at: this.last.at });
  }

  // A turn's end is also the end of any call that never reported back.
  turn(rec) {
    for (const t of this.tools.values()) {
      if (t.rec.state !== "running") continue;
      t.rec = { ...t.rec, state: "stopped" };
      this.emit(t.rec);
    }
    this.emit(rec);
    this.cut = !!rec.interrupted;
    if (this.last) this.last.over = true;
    if (this.work) this.work.to = Date.parse(rec.ts);
    this.signal({ type: "turn", prompt: this.last?.prompt || "", state: rec.interrupted ? "stopped" : this.failed ? "failed" : "done" });
  }

  // A helper in the background: sent off, or back with a report. It can be sent off again.
  off(id) {
    this.sent.add(id);
    this.out.add(id);
    this.bound(this.sent, 500);
    this.bound(this.out, 500);
    this.signal({ type: "helper", id, out: true });
  }

  // What waits for Claude to be free. It comes into the conversation with the time at which Claude takes it, and was written before. Of a command, and of anything
  // in Claude's desktop app, the line says only that something waits.
  lined(what, text, ts) {
    if (what !== "enqueue") {
      this.line.n = Math.max(0, this.line.n - 1);
      if (!this.line.n) this.line.emptied = Date.parse(ts);
      return;
    }
    if (!this.line.n++) this.line.untold = [];
    if (!ts) return;
    if (!isText(text)) this.line.untold = [...this.line.untold, ts].slice(-100);
    else this.early.set(text, ts);
    this.bound(this.early, 100);
  }

  // { written }: when somebody wrote what Claude takes at `ts`, if that was before. The newest versions (2.1.358) say so themselves, but for a few commands.
  // Those take the oldest time that they can have, and so does whatever comes right at the end of a turn and says nothing.
  since({ sentAtMs: sent, promptSource, origin }, text, ts, command = false) {
    const early = this.early.get(text), at = Date.parse(ts), { line } = this;
    this.early.delete(text);
    if (sent > 0 && sent <= at) {
      line.untold = line.untold.filter((t) => Math.abs(Date.parse(t) - sent) > 100);
      return { written: new Date(sent).toISOString() };
    }
    if (early) return { written: early };
    if (!command && promptSource !== "queued") return {};
    const waited = line.n || at - line.emptied < AT_ONCE ? line.untold.shift() : "";
    if (origin?.kind === "plugin") return {}; // nobody typed it
    if (waited) return { written: waited };
    return at - this.work?.to < AT_ONCE ? { written: new Date(this.work.from).toISOString() } : {};
  }

  back(text) {
    const id = REPORT.exec(text || "")?.[1];
    if (!id) return false;
    this.out.delete(id);
    this.signal({ type: "helper", id, out: false });
    return true;
  }

  // What Claude is told about something in the background is for Claude. The terminal has a line about it, and so has the phone.
  report(d, text, ts) {
    const said = /<summary>([\s\S]*?)<\/summary>/.exec(text)?.[1].replace(/\s+/g, " ").trim();
    if (said) this.emit({ kind: "note", id: d.uuid, text: clip(said, 300), ts });
  }

  // What came in while Claude worked, and was read in the middle of the turn. Claude Code writes that nowhere else.
  queued(d, ts) {
    const { prompt, commandMode: mode, origin } = d.attachment, text = textOf(prompt), from = this.pictures(prompt);
    if (this.back(text)) return this.report(d, text, ts);
    const peer = origin?.kind === "peer";
    if (mode !== "prompt" || (!text && !from.length) || (peer && text.startsWith("<agent-message"))) return; // the last: one of its own helpers
    this.said(d, text, origin?.kind === "human", ts, { bare: peer, from });
  }

  user(d, ts) {
    const c = d.message.content;
    if (Array.isArray(c) && c.some((x) => x?.type === "tool_result")) {
      for (const r of c) if (r?.type === "tool_result" && r.tool_use_id) this.result(r, d);
      return;
    }
    const text = textOf(c), prompt = typeof d.promptId === "string" ? d.promptId : "";
    // What begins a turn says where it came from. What a command leaves behind that Claude never sees doesn't, though it names a
    // prompt too, and with a command that a plugin ran, the plugin. A hook that won't let Claude stop has the same turn go on.
    if (d.promptSource || d.turnOrigin || (d.origin && d.origin.kind !== "plugin")) this.running(prompt, ts);
    else if (d.isMeta && text.startsWith("Stop hook feedback")) this.running(prompt);
    else if (prompt !== this.last?.prompt) this.other = prompt;
    const from = d.isMeta ? [] : this.pictures(c);
    if (!text && !from.length) return;
    if (d.isCompactSummary) return; // the summary Claude reads, not something you typed
    if (d.origin?.kind === "task-notification" && this.back(text)) return this.report(d, text, ts);
    if (/^\[Request interrupted by user/.test(text)) return this.turn({ kind: "turn", id: d.uuid, interrupted: true, ts });
    this.said(d, text, !d.isMeta, ts, { from }); // reminders, command output and other context that Claude Code adds are "meta"
  }

  // A message: typed at the computer, or from this session's inbox. from: the pictures that somebody put into it there.
  said(d, text, typed, ts, { bare = false, from = [] } = {}) {
    const inbox = unwrapPeer(text, this.nonce, bare);
    for (const [i, m] of (inbox || [{ text }]).entries()) {
      if (isStop(m.text)) return; // a hook that failed has let it through
      if (inbox) this.emit({ kind: "user", id: i ? `${d.uuid}:${i}` : d.uuid, ...m, text: clip(m.text, MAX_TEXT), ts });
    }
    if (inbox || !typed) return;
    if (/^<(command-name|command-message|local-command-stdout|local-command-caveat)>/.test(text.trim())) {
      const cmd = text.match(/<command-name>([^<]*)<\/command-name>/)?.[1];
      if (!cmd) return;
      const args = argsIn(text), said = `${cmd}${args ? ` ${args}` : ""}`;
      this.signal({ type: "command", name: cmd, args, by: d.origin?.kind });
      return this.emit({ kind: "user", id: d.uuid, text: clip(said, MAX_TEXT), via: "terminal", command: true, ...this.since(d, said, ts, true), ts });
    }
    this.emit({ kind: "user", id: d.uuid, text: clip(from.length ? text.replace(MARKS, "") : text, MAX_TEXT), via: "terminal", ...(from.length ? { from } : {}), ...this.since(d, text, ts), ts });
  }

  // What a call has given to the person, and no longer a step for them: files that it sent, { text, from }, or a page that it published, { page }.
  // Null for any other.
  given({ rec: { name }, input }, r, d) {
    const is = d.toolUseResult && typeof d.toolUseResult === "object" ? d.toolUseResult : {}, whole = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : undefined);
    if (name === "SendUserFile") {
      const all = (Array.isArray(is.attachments) ? is.attachments : blocks(input?.files).map((file) => ({ path: file }))).filter((f) => isText(f?.path));
      const text = [is.caption, input?.caption].find(isText);
      return !all.length ? null : {
        ...(text ? { text: clip(text, MAX_TEXT) } : {}),
        from: all.map((f) => ({
          path: path.resolve(isText(d.cwd) ? d.cwd : "/", f.path), size: whole(f.size), w: whole(f.image_width), h: whole(f.image_height),
          ...(/^[\w.+-]+\/[\w.+-]+$/.test(f.media_type) ? { type: f.media_type } : {}), ...(/^[0-9a-f]{64}$/i.test(f.content_sha256) ? { sha256: f.content_sha256.toLowerCase() } : {}),
        })),
      };
    }
    let page = null;
    if (name === "Artifact" && (is.version !== undefined || is.opened)) page = pageOf({ ...is, what: name, again: is.updated === true });
    else if (PUBLISHES.test(name)) {
      const said = isText(r.content) ? r.content : blocks(r.content).find((b) => b?.type === "text")?.text;
      let x = null;
      try { x = /^\s*\{/.test(said) && JSON.parse(said); } catch { /* in words */ }
      if (x && x.version !== undefined && ARTIFACT.test(x.url)) page = pageOf({ ...x, what: "Artifact", again: x.seq > 1 });
    }
    return page && { page };
  }

  result(r, d) {
    let text = (typeof r.content === "string" ? r.content : textOf(r.content)) || "";
    const t = this.tools.get(r.tool_use_id);
    const { status, agentId, taskId, resumedAgentId, answers } = d.toolUseResult || {}; // answers: by question, all of them
    const away = status === "async_launched", helper = away ? agentId ?? taskId : resumedAgentId;
    if (typeof helper === "string" && helper) this.off(helper);
    this.signal({ ...outcomeOf(d, r), tool: t?.rec.name, input: t?.input, ...(answers && typeof answers === "object" ? { answers } : {}) });
    if (!t) return;
    const given = r.is_error ? null : this.given(t, r, d), from = this.pictures(r.content);
    if (given) {
      t.rec = { kind: "shown", id: t.rec.id, ...given, ts: t.rec.ts }; // in the place of the step
      return this.emit(t.rec);
    }
    text = away ? "Works in the background." : retold(text); // the rest is for Claude
    t.output = clip(text, MAX_TEXT);
    t.rec = { ...t.rec, state: r.is_error ? "error" : "done", out: text.slice(0, MAX_OUT) };
    if (text.length > MAX_OUT) t.rec.more = text.length - MAX_OUT;
    if (from.length) t.rec.from = from;
    this.emit(t.rec);
  }

  assistant(m, ts, uuid) {
    for (const [i, b] of (Array.isArray(m.content) ? m.content : []).entries()) {
      if (this.last && (b?.type === "text" || b?.type === "tool_use")) this.last.said = true;
      if (b?.type === "text" && b.text) {
        const id = `${m.id}:t`;
        const had = this.replies.get(id);
        const rec = had ? { ...had, text: clip(`${had.text}\n\n${b.text}`, MAX_TEXT) } : { kind: "assistant", id, text: clip(b.text, MAX_TEXT), ts };
        this.replies.set(id, rec);
        this.bound(this.replies, 200);
        this.emit(rec);
      } else if (b?.type === "tool_use" && b.id) {
        const name = String(b.name || "Tool"), does = toolWords(name, b.input);
        const rec = { kind: "tool", id: b.id, name, ...(does ? { does } : {}), summary: toolSummary(name, b.input), state: "running", ts };
        this.tools.set(b.id, { rec, input: b.input, output: "" });
        this.bound(this.tools, 600);
        this.emit(rec);
      } else if (b?.type === "thinking" && uuid && typeof b.thinking === "string" && b.thinking.trim()) {
        // What the model thinks between two steps, where there are words: the short updates that newer models give, summaries (Claude Code's setting
        // showThinkingSummaries), or all of it from some other providers. Most of these blocks are empty.
        this.emit({ kind: "assistant", thought: true, id: `${uuid}:${i}`, text: clip(b.thinking.trim(), MAX_THOUGHT), ts });
      }
    }
  }
}

export class TranscriptReader extends Tail {
  constructor(file, { nonce = "", ...options } = {}) {
    super(file, { ...options, build: (emit, signal) => new Builder(file, nonce, emit, signal) });
  }
}
