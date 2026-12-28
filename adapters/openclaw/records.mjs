// What OpenClaw keeps of a conversation, and what it asks, in the words of docs/harness.md.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pathNotes } from "../../lib/pathnotes.mjs";
import { clipped } from "../../lib/pictures.mjs";
import { MAX_TEXT, MAX_THOUGHT, clip } from "../../lib/transcript.mjs";

const MOST = 3e6; // bytes for one message to the daemon, which takes 4 MiB
const NOTES = 5, NOTE = 1000; // beside a prompt the daemon takes so many notes, of so many characters
const MANY = 1000; // files in one patch: where these lead is looked up
const OURS = "slash-rc-"; // a message from a phone goes to OpenClaw under this name and its own id
const LABEL = "slash-rc"; // … and a line of ours into the conversation under this one, see session.mjs
const PICTURE = "Picture from the phone "; // … and a picture under this and its own name. OpenClaw's copy has another one, but it keeps this beside it
const AROUND = 1e6; // bytes of a message to OpenClaw that aren't pictures, with room to spare
const SEALED = "[Reasoning redacted]"; // what OpenClaw writes for a thought that came encrypted

const OUTCOMES = { killed: "was stopped", interrupted: "was interrupted", failed: "has failed", timeout: "ran out of time" };

export const cut = (s) => (s.length > MAX_TEXT ? clip(s, MAX_TEXT - 100) : s);
const iso = (ms) => new Date(ms || Date.now()).toISOString();
export const textOf = (content) => (typeof content === "string" ? content : (content || []).map((c) => (typeof c.text === "string" ? c.text : `[${c.type}]`)).join("\n"));

// OpenClaw runs a message under the name it came with, and never runs the same name twice.
export const nameOf = (id) => OURS + id;

// Pictures as the files that go along with a message; null if OpenClaw wouldn't take all of them. It says itself how large a message may be, and a
// picture in it.
export function files(pictures, { maxPayload = 25e6, attachments: { maxImageBytes = 5e6 } = {} } = {}) {
  const sizes = pictures.map((p) => fs.statSync(p.path).size);
  if (sizes.some((n) => n > maxImageBytes) || sizes.reduce((sum, n) => sum + Math.ceil(n / 3) * 4, AROUND) > maxPayload) return null;
  return pictures.map(({ path: file, type }) => ({ type: "image", mimeType: type, fileName: PICTURE + path.basename(file), content: fs.readFileSync(file, "base64") }));
}

// The id of a call's record.
export const callOf = (run, id) => `${run}/${id}`.slice(0, 200);
// … and of the nth thing said in a run, or thought, so that a reply has the same one while it grows and when it is done.
export const textIdOf = (run, n) => `${run}/${n}`.slice(0, 200);
export const thoughtIdOf = (run, n) => textIdOf(run, `t${n}`);

// What there is to read of a thought.
export const readable = (thought) => String(thought || "").split("\n").filter((l) => l !== SEALED).join("\n").trim();
export const thought = (id, text, ts) => ({ kind: "assistant", thought: true, id, text: clip(text, MAX_THOUGHT), ts });

// What a message says, thinks and calls, one after the other. Thoughts without a word in between are one: that is how OpenClaw has them while
// they come.
function partsOf({ content }) {
  const out = [];
  for (const part of typeof content === "string" ? [{ type: "text", text: content }] : content || []) {
    if (part.type === "toolCall" || (part.type === "text" && part.text?.trim())) out.push(part);
    const words = part.type === "thinking" && !part.redacted && readable(part.thinking), last = out.at(-1);
    if (words && last?.type === "thinking") last.text += `\n${words}`;
    else if (words) out.push({ type: "thinking", text: words });
  }
  return out;
}
const numberOf = (type) => (messages, run) => messages.filter((m) => m.role === "assistant" && runOf(m) === run).flatMap(partsOf).filter((part) => part.type === type).length;
export const saidIn = numberOf("text"), thoughtIn = numberOf("thinking");

const inputs = new WeakMap(); // the same object for the same call, so that an unchanged record is easy to tell
function small(input) {
  if (!inputs.has(input)) inputs.set(input, JSON.parse(JSON.stringify(input, (_, v) => (typeof v === "string" ? cut(v) : v))));
  return inputs.get(input);
}

// ---- which run a message belongs to. OpenClaw's run is a turn: a message and all that the model does about it. A message that comes
// while the model works joins the run that is going on.

const about = (m) => m.__openclaw || {};
export const timeOf = (m) => (m ? about(m).recordTimestampMs || m.timestamp || 0 : 0);
const keyOf = (m) => String(m.idempotencyKey || about(m).idempotencyKey || "");
const runOf = (m) => about(m).steerTargetRunId || about(m).runId || m.runId || /^([\w-]+):(?:user|assistant)$/.exec(keyOf(m))?.[1] || "";

const isPhones = (m) => keyOf(m).startsWith(OURS);
const typed = (m) => (m.role === "user" ? textOf(m.content).trim() : "");
const filesOf = (m) => (m.role === "user" && about(m).media ? about(m).media.map((f) => f.fileName || f.kind || "file") : []); // the names of what went along

// The run of a message that the model works on, as far as that can be told from the message.
export const workOf = (m) => ((typed(m) || filesOf(m).length) && (isPhones(m) || !typed(m).startsWith("/")) ? runOf(m) : "");

// OpenClaw answers a command like /status itself. That has a run of its own, but the model has no part in it.
const isAnswer = (m) => m.role === "assistant" && m.model === "gateway-injected" && !m.openclawAbort;
const isOurs = (m) => (/^\/slash[-_]rc\b/i.test(typed(m)) && !isPhones(m)) || (isAnswer(m) && textOf(m.content).startsWith(`[${LABEL}]`));

function runs(messages, going, joined) {
  const of = messages.map((m) => joined.get(about(m).id) || runOf(m) || (isAnswer(m) ? keyOf(m) : ""));
  const those = (is) => new Set(messages.map((m, i) => (is(m) ? of[i] : "")).filter(Boolean));
  const commands = those((m) => isAnswer(m) || about(m).contextFreeCommand), hidden = those(isOurs);
  // A message from a chat app doesn't say which run is about it. What comes after it does.
  for (let i = of.length - 2; i >= 0; i--) if (!of[i] && messages[i].role === "user" && !commands.has(of[i + 1])) of[i] = of[i + 1];
  // One that joins the run that is going on may say so much later.
  const start = going ? of.indexOf(going) : -1;
  if (start >= 0) messages.forEach((m, i) => { if (i > start && m.role === "user" && !commands.has(of[i])) joined.set(about(m).id, of[i] = going); });
  return { of, commands, hidden };
}

// ---- the records

const reached = (m) => (isPhones(m) ? "phone" : m.provenance?.kind === "inter_session" ? "peer" : about(m).transport?.channel ? "chat" : "terminal");

function said(m, id, ts, command) {
  const via = reached(m), { senderName, senderIsOwner } = about(m), sent = (f) => via === "phone" && f.startsWith(PICTURE);
  const pictures = filesOf(m).filter(sent).map((f) => f.slice(PICTURE.length)), others = filesOf(m).filter((f) => !sent(f)).map((f) => `[${f}]`).join(" ");
  const who = via === "chat" && senderName && !senderIsOwner ? `${senderName}: ` : via === "peer" && m.senderLabel ? `${m.senderLabel}:\n` : "";
  const msg = via === "phone" ? keyOf(m).slice(OURS.length).replace(/:user$/, "") : "", text = who + [textOf(m.content), others].filter(Boolean).join("\n");
  return { kind: "user", id, text: clipped(text, cut), ...(pictures.length ? { pictures } : {}), via, ...(msg ? { msg } : {}), ...(command ? { command: true } : {}), ts };
}

// The files that a patch names, read as OpenClaw does.
const patched = (text) => String(text).split(/\r?\n/).map((l) => /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/s.exec(l.trim())?.[1]).filter(Boolean);

// Where one line can say more than the parameters as they are.
const SUMMARY = {
  apply_patch: ({ input }) => patched(input).join(", "),
  sessions_spawn: ({ label, task }) => String(label || task || ""),
  sessions_send: ({ message }) => String(message || ""),
  view_image: ({ path: one, paths }) => String(one || (paths?.length > 1 ? `${paths.length} pictures` : paths?.[0]) || ""),
};

// Which tool a call is for, and what it gets. Some the model can only reach through another one that is told their name.
const through = (name, input) => (name === "dispatch_action" && typeof input?.id === "string" ? through(input.id, input.args) : { name, input: input && typeof input === "object" ? input : {} });

function called(part) {
  const { name, input } = through(part.name, part.arguments), summary = Object.hasOwn(SUMMARY, name) ? clip(SUMMARY[name](input), 300) : "";
  return { name, input: small(input), ...(summary ? { summary } : {}) };
}

// A command that was still going when a message came in isn't a failure, though OpenClaw marks it as one.
const failed = (m, out) => m.isError && !/^Command still running \(/.test(out);

// The records of these messages, oldest first. `busy` says whether the last turn is still going on, and `going` in which run. `ended` are
// the runs that were the last of their turn, and `ends` says how runs have ended ("done", "failed", "stopped"), as far as somebody heard.
// `joined` is where this keeps which messages have joined another run. `helped`: subagents are at work now. `sees` says of which runs
// somebody gets to see the thoughts. Comes with `run`, the latest one, and `since`: when the turn began that is still going on.
export function records(messages, { ends = new Map(), ended = new Set(), joined = new Map(), busy = false, going = "", helped = false, sees = () => false } = {}) {
  const out = [], { of, commands, hidden } = runs(messages, going, joined), ids = new Set(), count = new Map();
  let run = "", latest = "", last = 0, from = 0, to = 0, open = new Map(); // last: how many records there were after its latest

  const put = (rec, at = out.length) => {
    while (ids.has(rec.id)) rec.id = `${rec.id.slice(0, 190)}'`;
    ids.add(rec.id);
    out.splice(at, 0, rec);
    return rec;
  };
  const nth = (what) => { const n = count.get(what) || 0; count.set(what, n + 1); return n; };
  const stopped = () => ends.get(run) === "stopped";
  // What a subagent reports starts another run, and for a phone that is still the same turn.
  const goesOn = (next) => next.startsWith("announce:") && !ended.has(run) && !stopped();
  const end = (helpers) => {
    const interrupted = stopped() || (!ends.has(run) && open.size > 0);
    for (const rec of open.values()) rec.state = "stopped";
    put({ kind: "turn", id: `${run}/end`.slice(-200), ...(interrupted ? { interrupted: true } : { ms: Math.max(0, to - from) }), ...(helpers ? { helpers: true } : {}), ts: iso(to) }, last);
    [run, from, open] = ["", 0, new Map()];
  };

  const show = (m, i) => {
    const at = timeOf(m), ts = iso(at), id = about(m).id || `m${about(m).seq ?? i}`, mine = of[i], command = commands.has(mine);
    if (mine && !command) {
      if (run && mine !== run && !goesOn(mine)) end();
      run = latest = mine;
      from ||= at;
      to = at || to;
    }
    if (m.role === "user" || (m.role === "assistant" && m.provenance?.kind === "inter_session")) return put(said(m, id, ts, command));
    if (m.role === "toolResult") {
      const rec = open.get(m.toolCallId), text = textOf(m.content);
      if (!rec) return;
      open.delete(m.toolCallId);
      return Object.assign(rec, { state: failed(m, text) ? "error" : "done", ...(text ? { out: cut(text) } : {}) });
    }
    if (m.role === "custom") {
      if (m.customType === "run-failed-before-reply") put({ kind: "note", id, text: cut(`OpenClaw stopped: ${textOf(m.content)}`), ts });
      return;
    }
    if (m.role === "system") {
      if (about(m).kind === "compaction") put({ kind: "note", id, text: "OpenClaw summarized the earlier conversation to make room.", ts });
      return;
    }
    if (m.role !== "assistant") return;
    if (mine && m.openclawAbort?.aborted) ends.set(mine, "stopped");
    for (const s of m.subagentCompletions || []) put({ kind: "note", id: `${id}/${s.runId}`.slice(0, 200), text: `A subagent ${OUTCOMES[s.outcome] || "has finished"}: ${s.label || "no name"}`, ts });
    for (const part of partsOf(m)) {
      if (part.type === "text") put({ kind: "assistant", id: !command && mine ? textIdOf(mine, nth(mine)) : id, text: cut(part.text), ts });
      if (part.type === "thinking" && sees(mine)) put(thought(mine ? thoughtIdOf(mine, nth(`${mine}/t`)) : `${id}/t`, part.text, ts));
      if (part.type === "toolCall") open.set(part.id, put({ kind: "tool", id: callOf(mine, part.id), ...called(part), state: "running", ts }));
    }
    if (m.stopReason === "error" && m.errorMessage) put({ kind: "note", id: `${id}/why`, text: cut(`OpenClaw stopped: ${m.errorMessage}`), ts });
  };
  messages.forEach((m, i) => {
    if (isOurs(m) || hidden.has(of[i])) return;
    show(m, i);
    if (run && of[i] === run) last = out.length;
  });
  if (run && (!busy || ended.has(run) || stopped())) end(helped && stopped());
  return Object.assign(out, { run: latest, since: from });
}

// The latest records that fit into one message.
export function latest(recs) {
  let from = recs.length, left = MOST;
  while (from > 0 && (left -= Buffer.byteLength(JSON.stringify(recs[from - 1]))) > 0) from--;
  return recs.slice(from);
}

// ---- what it asks

// A call that a tool made for the model carries the id of the model's own call inside its own.
const outer = (id) => /^tool_call:(.+?):[^:]+:\d+$/.exec(id)?.[1] || id;

// The model's call with this id, all of it, if it is among these messages, and the id of its record.
export function callIn(messages, run, id) {
  if (!id) return {};
  const part = messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).findLast((c) => c.type === "toolCall" && c.id === outer(id));
  return { call: part && through(part.name, part.arguments), rec: callOf(run, outer(id)) };
}

// OpenClaw shortens long arguments of a plugin's request, and marks that. Then all of them have to be asked for.
export const shortened = ({ detail }) => /…\[truncated\]$/.test(detail || "");

// A command as OpenClaw shows it: signs that can't be seen are written out, line breaks too.
export const visible = (s, but = "") => s.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\u115F\u1160\u3164\uFFA0]/gu, (c) => (c === but ? c : `\\u{${c.codePointAt(0).toString(16).toUpperCase()}}`));

// What an approval is about: the command that OpenClaw is going to run, or the call that a plugin holds back, and all that is known
// about it, nothing of it cut. `request` is OpenClaw's own list entry for it, `call` what the model asked for, `whole` a plugin's
// arguments if they were shortened, and `cwd` the session's folder. null if it can't be decided from here.
export async function approval({ presentation: p, canDecide }, request, call, whole, cwd) {
  if (!request || canDecide === false || p.externalResolution || !p.allowedDecisions?.includes("allow-once")) return null;
  const { scope } = p, purpose = scope ? { "what it would allow": scope } : {};
  if (p.kind === "plugin") {
    const { title, description, severity, pluginId } = p, detail = shortened(p) ? whole : p.detail;
    if (p.detail && !detail) return null;
    return prompt(call?.name || p.toolName || "a plugin's request", {
      ...own(call?.input), "why it asks": `${title}\n${description}`, ...(detail ? { "details of it": detail } : {}), ...(pluginId ? { "the plugin that asks": pluginId } : {}), ...purpose,
    }, [
      severity === "critical" && "The plugin that asks calls this critical.",
      call && !detail && "This is what the model asked for. The plugin can have changed it, and OpenClaw doesn't say so.",
      ...(call ? await places(call, cwd) : []),
    ]);
  }
  if (p.kind !== "exec") return null;
  const { command: wanted = "", ...rest } = call?.name === "exec" ? own(call.input) : {}, { command: shown, resolvedPath: program = "" } = request;
  const command = typeof wanted === "string" && visible(wanted) === shown ? wanted : shown;
  const names = (request.envKeys || []).filter((k) => !k.startsWith("OPENCLAW_")), warning = [request.warningText, ...(request.commandAnalysis?.warningLines || [])].filter(Boolean).join("\n");
  return prompt("exec", { command, ...rest, ...(wanted && wanted !== command ? { "what the model wrote": wanted } : {}), ...purpose, ...(p.streamProposal ? { "sets up": p.streamProposal } : {}) }, [
    warning && `OpenClaw warns: ${warning}`,
    p.host && p.host !== "gateway" && `Runs on: ${[p.host, p.nodeId].filter(Boolean).join(" ")}`,
    program && !/^\/(usr|bin|sbin|opt)\//.test(program) && !command.includes(program) && `Starts the program ${program}`,
    names.length > 0 && !rest.env && `Sets the variables ${names.join(", ")}`,
  ]);
}

// The parameters that a model gave. It can make up some, and OpenClaw lets them pass. What is added above has names with spaces, as
// no tool's parameter has, so that a made-up one can't pose as a word of OpenClaw's.
function own(input = {}) {
  const odd = Object.entries(input).filter(([name]) => !/^[\w.$-]+$/.test(name));
  return odd.length ? { ...Object.fromEntries(Object.entries(input).filter((e) => !odd.some(([name]) => name === e[0]))), "made up by the model": JSON.stringify(Object.fromEntries(odd)) } : input;
}

// What the paths in a call don't say by themselves: that a link takes one somewhere else, and that a file is replaced. A patch never does
// that with a file it adds. Where there are several, each has its name in front.
async function places({ name, input }, cwd) {
  const files = name === "apply_patch" ? patched(input.input) : ["read", "write", "edit"].includes(name) ? [String(input.path)] : [];
  const found = await Promise.all(files.slice(0, MANY).map(async (file) => {
    const where = at(file, cwd), notes = await pathNotes(where, { cwd, replaces: name === "write", links: name === "read" && path.isAbsolute(where) });
    return notes.map((n) => (files.length > 1 ? `“${clip(file, 200)}”: ${n}` : n));
  }));
  return [...(files.length > MANY ? [`This names ${files.length} files. Only the first ${MANY} were checked for links.`] : []), ...found.flat()];
}

// The path as OpenClaw takes it: without an @ in front, unless something there is really called that, and without what models get wrong.
function at(file, cwd) {
  if (/^@(?!~?\/|file:)/.test(file) && fs.existsSync(path.resolve(cwd, file.split("/")[0]))) return path.resolve(cwd, file);
  const plain = file.replace(/^@/, "").replace(/<\/arg_value>>+$/, "").replace(/\.(doc|ppt|xls)(?:odex|codex|xodex|xcodex)$/i, (_, kind) => `.${kind.toLowerCase()}x`);
  try { return plain.startsWith("file://") ? fileURLToPath(plain) : plain.replace(/^~(?=\/|$)/, () => os.homedir()); } catch { return plain; }
}

// A request that is too long for one message can't be shown, and so can't be allowed from a phone: enough of it goes there to say so.
// `notes` are what is to know about it. What is too long for a note, or too much for the notes, is shown with the rest.
function prompt(tool, input, notes) {
  const said = notes.filter(Boolean), more = said.length > NOTES ? said : said.filter((n) => n.length > NOTE), all = more.length ? { ...input, "to know about it": more.join("\n") } : input, text = JSON.stringify(all);
  return { ask: "permission", tool, input: Buffer.byteLength(text) < MOST ? all : { cut: text.slice(0, 300e3) }, notes: said.filter((n) => !more.includes(n)) };
}

// Questions, or null if one of them has something that a phone can't show or shouldn't keep: a page to open, a file to choose, a value
// for OpenClaw's own store of secrets.
export function questions({ message, questions: list }) {
  if (list.some((q) => q.url || q.resource || q.desktop || q.secretStore)) return null;
  return {
    ask: "question", tool: "ask_user",
    input: {
      questions: list.map((q, i) => ({
        question: (!i && message ? `${message}\n` : "") + q.question, header: q.header || "",
        ...(q.options.length ? { options: q.options.map((o) => ({ label: o.label, description: o.description || "" })) } : {}),
        multiSelect: q.multiSelect === true, other: q.isOther === true || !q.options.length, ...(q.isSecret ? { secret: true } : {}),
      })),
    },
  };
}

export function answers({ questions: list }, choices) {
  return {
    answers: Object.fromEntries(list.map((q, i) => {
      const { picked = [], other } = choices[i] || {}, values = picked.map((n) => q.options[n].value ?? q.options[n].label);
      if (other) values.push(...(q.multiSelect && q.answerFormat === "lines" ? other.split("\n").filter((l) => l.trim()) : [other]));
      return [q.questionId, q.multiSelect ? values : values.slice(-1)];
    })),
  };
}
