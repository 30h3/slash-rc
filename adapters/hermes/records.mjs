// What Hermes keeps of a conversation, and what it asks, in the words of docs/harness.md.
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { clipped } from "../../lib/pictures.mjs";
import { MAX_TEXT, MAX_THOUGHT, clip } from "../../lib/transcript.mjs";

const MOST = 3e6; // bytes for one message to the daemon, which takes 4 MiB
const OURS = "slash-rc-"; // a phone's message is submitted under an id that begins like this, and Hermes keeps that id with it
const WITH = "~", ALONE = "alone"; // behind that, the names of the pictures that go along, as Hermes gives its copies names of its own, and whether there were no words

const cut = (s) => (s.length > MAX_TEXT ? clip(s, MAX_TEXT - 100) : s);
const some = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

export const line = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
export const iso = (seconds) => new Date(seconds ? seconds * 1000 : Date.now()).toISOString();

// Hermes is written in Python, which has more kinds of space than JavaScript, and one less. In these expressions \s stands only in brackets.
const SPACE = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const py = (re) => new RegExp(re.source.replaceAll("\\s", SPACE), re.flags), A_SPACE = py(/[\s]/);
function strip(s) {
  let [from, to] = [0, s.length];
  while (from < to && A_SPACE.test(s[from])) from++;
  while (from < to && A_SPACE.test(s[to - 1])) to--;
  return s.slice(from, to);
}

// ---- messages

// Hermes runs a message that begins with "/" and a name as a command, for whoever sent it: also after spaces, and after files that are
// attached. "/etc/hosts is wrong" is none: a name has no second "/" in it.
const ATTACHED = py(/^[\s]*(?:@(?:image|file|url):[^\n]+\n?)+/i);
const COMMAND = py(/^[\s]*\/[^/\s]+(?:[\s@]|$)/);
export const isCommand = (text) => COMMAND.test(String(text ?? "").replace(ATTACHED, ""));

// Commands are for the person at the computer. So whatever could be one gets a character in front when it comes from a phone. Nobody sees
// that, and it is a message then.
const SLASH = /^(?:[\s\p{C}\p{Z}]|@(?:image|file|url):[^\n]*(?:\n|$))*\//iu; // a whole line at a time, or many files in one take for ever
const UNSEEN = "\u200b";

export const submission = (id, text, pictures = []) => ({
  submission_id: [OURS + id, ...pictures.map((p) => path.basename(p.path)), ...(text ? [] : [ALONE])].join(WITH), text: SLASH.test(text) ? UNSEEN + text : text,
});

// What a phone submitted under these: its own id for each, and what went along.
const theirs = (ids) => some(ids).filter((s) => String(s).startsWith(OURS)).map((s) => s.slice(OURS.length).split(WITH));
export const phones = (ids) => theirs(ids).map(([id]) => id);

const words = (content) => (typeof content === "string" ? content : some(content).map((c) => c.text ?? `[${c.type || "file"}]`).join("\n"));

// What the model thought in one reply: with words in between it is still one. Hermes keeps it with each reply, whether it shows it or not.
export const thought = (id, text, ts) => ({ kind: "assistant", thought: true, id, text: clip(String(text ?? "").trim(), MAX_THOUGHT), ts });

// What Hermes puts behind somebody's words where pictures went along: where it keeps its copy of each. The first form is for a model that can
// see, and asks a question if there were no words. The second is for one that can't, which gets to read what another one has seen.
const COPIES = /(?:^|\n\n)((?:\[Image attached(?: at)?: [^\n]+\](?:\n|$))+)(?:\[screenshot[^\]\n]*\](?:\n|$))*$/, ASKED = "What do you see in this image?";
const COPY = /(?:^|\n)@image:[^\n]*\/native-inputs\/[0-9a-f]{64}\/[^\n]+$/;
function written(text) {
  const m = COPIES.exec(text), own = m && text.slice(0, m.index);
  if (m) return { text: own, asked: own.trim() === ASKED, n: m[1].trimEnd().split("\n").length };
  let n = 0;
  for (let c; (c = COPY.exec(text)); n++) text = text.slice(0, c.index);
  return { text, asked: false, n };
}

// A message of the person's. `ids`: what it was submitted under, several if they had been waiting and went in as one.
export function message(id, content, ids, ts) {
  const { text, asked, n } = written(words(content)), [msg] = phones(ids), along = theirs(ids).flatMap(([, ...names]) => names), pictures = along.filter((x) => x !== ALONE);
  const own = asked && (!msg || along.includes(ALONE)) ? "" : msg ? text.replaceAll(UNSEEN, "") : text, others = Math.max(n - pictures.length, 0); // sent at the computer
  const all = clipped([own, ...Array(others).fill("[image]")].filter(Boolean).join("\n"), cut);
  if (msg) return { kind: "user", id: `u:${id}`, text: all, ...(pictures.length ? { pictures } : {}), via: "phone", msg, ts };
  return { kind: "user", id: `u:${id}`, text: all, via: "terminal", ...(isCommand(text) ? { command: true } : {}), ts };
}

const sent = ({ msg, text }) => (msg ? submission(msg, text).text : text); // with that character

// ---- calls

// What the model wrote for a call, or what came of it. Hermes can add something for the model behind the JSON.
function read(text) {
  if (typeof text !== "string") return text ?? null;
  for (const t of [text, text.split("\n\n[")[0]]) try { return JSON.parse(t); } catch { /* the next, or it isn't JSON */ }
  return null;
}

const small = (input) => JSON.parse(JSON.stringify(input ?? {}, (_, v) => (typeof v === "string" ? cut(v) : v)));

// The files that a call is about. A model of OpenAI's writes one patch for several, and each has a line in it that says so. `entry`: it is
// deleted or moved. If it is a link, that is about the link itself, and not about what is behind it.
const NAMES = py(/^\*{3}[\s]*(Update|Add|Delete|Move)[\s]+File:(.*)/s);
export function files({ path, patch } = {}) {
  const named = String(patch ?? "").split("\n").flatMap((l) => {
    const [, what, said = ""] = NAMES.exec(l) || [], file = strip(said), to = file.indexOf("->", 1);
    if (what === "Move") return to > 0 ? [file.slice(0, to), file.slice(to + 2)].map((f) => ({ file: strip(f), entry: true })) : [];
    return what ? [{ file, entry: what === "Delete" }] : [];
  });
  return [{ file: typeof path === "string" ? path : "", entry: false }, ...named].filter((f) => f.file);
}

// Where one line can say more than the parameters as they are.
const SUMMARY = {
  patch: (args) => files(args).map((f) => f.file).join(", "),
  execute_code: ({ code }) => code,
  delegate_task: ({ goal, tasks }) => goal || some(tasks).map((t) => t.goal).join(" · "),
  vision_analyze: ({ image_url: at }) => at,
  tool_call: ({ calls }) => some(calls).map((c) => c.name).join(", "),
};

export function call(id, name, args, ts) {
  const summary = clip(line(SUMMARY[name]?.(args || {})), 300);
  return { kind: "tool", id, name, input: small(args), state: "running", ...(summary ? { summary } : {}), ts };
}

// What became of a call. Its result is JSON made for the model, and this takes out of it what a person wants to read. `outcome` is how the
// questions ended that the call was for.
export function result(text, failed = false) {
  const r = read(text);
  if (!r || typeof r !== "object" || Array.isArray(r)) return { state: failed ? "error" : "done", out: cut(String(text ?? "")) };
  const why = r.user_summary || (typeof r.error === "string" ? r.error : r.error?.message) || "";
  const content = Array.isArray(r.content) ? r.content.map((c) => c?.text ?? "[screenshot]").join("\n") : r.content; // as Hermes stores what has a picture in it
  const told = [r.output, content, r.diff, r.text, r.summary, r.message].find((v) => typeof v === "string" && v);
  const answers = some(r.responses).filter((a) => a?.question).map((a) => `${a.question} ${a.status === "answered" ? some(a.user_response).join(", ") : r.outcome === "timed_out" ? "(no answer in time)" : "(no answer)"}`).join("\n");
  const helpers = r.status === "dispatched" && some(r.goals).length;
  const out = helpers ? (helpers === 1 ? "A subagent is at work." : `${helpers} subagents are at work.`)
    : r.status === "yielded_to_background" ? "It goes on in the background." // Hermes does that when it is told something meanwhile
    : r.bytes_written >= 0 && !why ? `${r.bytes_written} bytes written.`
    : [why, told ?? answers].filter(Boolean).join("\n") || ("output" in r || r.success === true ? "" : JSON.stringify(r, null, 1));
  const stopped = r.status === "interrupted" || (r.exit_code === 130 && /\[Command interrupted\]\s*$/.test(told || "")) || /withdrawn before the user answered/.test(r.error);
  return { state: stopped ? "stopped" : failed || why || r.exit_code ? "error" : "done", ...(out ? { out: cut(out) } : {}), ...(answers ? { outcome: r.outcome } : {}) };
}

// ---- turns

export const turn = (id, { interrupted, ms }, ts) => ({ kind: "turn", id: `t:${id}`, ...(interrupted ? { interrupted: true } : ms > 0 ? { ms: Math.round(ms) } : {}), ts });

// Why a turn failed. In the terminal Hermes adds what to type there, which is no use on a phone.
export const failure = (text) => cut(`Hermes stopped: ${/^Provider said: (.+)$/m.exec(text)?.[1] || String(text ?? "").split("\n")[0] || "something went wrong"}`);

// What Hermes starts turns with by itself, such as the report of a subagent. The line it has for people says it.
export const NEWS = new Set(["async_delegation_complete", "process_complete", "plugin_card", "internal_notification"]);
const STEER = /^\[OUT-OF-BAND USER MESSAGE[^\n]*\n([\s\S]*?)\n\[\/OUT-OF-BAND/;

// When Hermes makes room, it writes a summary into the conversation, for the model. It stands there alone, or around a message, and this
// is the text without it.
export const ROOM = "Hermes summarized the earlier conversation to make room.";
function unwrap(text) {
  if (/^\[CONTEXT (COMPACTION|SUMMARY\])/.test(text)) return [text.split(/^--- END OF CONTEXT SUMMARY.*$/m)[1]?.trim() || "", true];
  const inside = /^\[PRIOR CONTEXT[^\n]*\n([\s\S]*?)\n\n\[END OF PRIOR CONTEXT/.exec(text)?.[1].trim();
  return inside === undefined ? [text, false] : [inside, true];
}

// Hermes can keep several messages as one text. `loose` are those that may be in one, as [[id, text], ...].
function parts(text, loose) {
  for (const [i, [id, part]] of loose.entries()) {
    const at = `\n${text}\n`.indexOf(`\n${part}\n`), rest = loose.toSpliced(i, 1);
    if (at >= 0) return [...parts(text.slice(0, Math.max(at - 1, 0)), rest), [id, part], ...parts(text.slice(at + part.length + 1), rest)];
  }
  return text.trim() ? [["", text.trim()]] : [];
}

const submitted = ({ display_metadata: about }) => some(about?.submission_ids ?? about?.submission_id);

const NEAR_MS = 5000; // how much later than Hermes this can have heard of a message

// The records of a stored conversation. `working`: whether its last turn still goes on. `how`: the way that one ended, if Hermes has said
// so. `known`: messages by what they were submitted under, for those that went in as one row and are known apart. `handed`: the same for
// what went into a turn that was running. `given`: what those were submitted under that Hermes keeps under an id of its own.
export function records(rows, { working = false, how: told, known = new Map(), handed = new Map(), given = new Map() } = {}) {
  const under = (row) => submitted(row).flatMap((s) => given.get(s) ?? s);
  const out = [], calls = new Map(), named = names(), seen = new Set(), there = new Set(rows.flatMap(under));
  const loose = new Map([...handed, ...known].filter(([id]) => !there.has(id)).reverse()); // the latest first: people say the same thing twice
  let began = 0, last = null, how = "done";
  const over = (said) => {
    if (!last) return;
    const { display_kind: kind, display_metadata: about, finish_reason: end } = last;
    how = said || (kind === "failed_turn" ? (about?.error || about?.error_surface ? "failed" : "stopped") : end === "interrupted" ? "stopped" : "done");
    out.push(turn(last.row_id, { interrupted: how === "stopped", ms: (last.timestamp - began) * 1000 }, iso(last.timestamp)));
    [began, last] = [0, null];
  };
  for (const row of rows) {
    const { role, content, display_kind: kind, display_metadata: about } = row, id = row.message_id || row.row_id, ts = iso(row.timestamp);
    const ids = under(row), [text, summed] = role === "tool" ? ["", false] : unwrap(words(content));
    if (role === "user") for (const s of ids.length ? ids : [row.row_id]) seen.add(s);
    if (summed) {
      if (last && (last.display_kind === "failed_turn" || /^(stop|interrupted)$/.test(last.finish_reason))) over(); // or it is in the middle of a turn
      if (out.at(-1)?.text !== ROOM) out.push({ kind: "note", id: `n:${row.row_id}:room`, text: ROOM, ts });
      if (!text) continue;
    }
    if (role === "user") {
      if (kind === "hidden" || about?.compaction_inflight_task_restatement) continue; // the second is a copy
      // Said while Hermes worked, after a call or into the reply, which ends there: that belongs to the same turn.
      const inside = kind === "steer" || (!row.message_id && last?.role === "assistant" && !last.finish_reason);
      if (!inside) over();
      began ||= row.timestamp;
      if (kind && kind !== "steer") { if (about?.display_text) out.push({ kind: "note", id: `n:${id}`, text: cut(about.display_text), ts }); continue; }
      const apart = ids.map((s) => known.get(s));
      if (apart.length > 1 && apart.every(Boolean)) { out.push(...apart); continue; }
      if (!inside && ids.length) { out.push(message(id, text, ids, ts)); continue; }
      // Hermes doesn't always say whose it is. Then the words do, if somebody had said them by then.
      const by = [...loose].filter(([, r]) => Date.parse(r.ts) < row.timestamp * 1000 + NEAR_MS), mine = [...ids.map((s, i) => [s, apart[i]]), ...by];
      for (const [i, [own, part]] of parts(kind === "steer" ? STEER.exec(text)?.[1] || "" : text, mine.flatMap(([s, r]) => (r?.text ? [[s, sent(r)]] : []))).entries()) {
        loose.delete(own);
        out.push(known.get(own) || message(own || (i ? `${id}.${i}` : id), part, own || ids, ts));
      }
    } else if (role === "assistant") {
      last = row;
      const t = thought(`h:${row.row_id}`, row.reasoning, ts);
      if (t.text && kind !== "hidden") out.push(t);
      if (kind === "failed_turn") out.push({ kind: "note", id: `n:${row.row_id}`, text: about?.error ? failure(about.error) : cut(text), ts });
      else if (kind !== "hidden" && text.trim()) out.push({ kind: "assistant", id: `a:${row.row_id}`, text: cut(text.trim()), ts });
      for (const c of row.tool_calls || []) {
        const args = read(c.function.arguments);
        const rec = call(named(c.id), c.function.name, args, ts);
        calls.set(c.id, { rec, name: c.function.name, args });
        out.push(rec);
      }
    } else if (role === "tool") {
      last = row;
      const { rec } = calls.get(row.tool_call_id) || {};
      if (rec) Object.assign(rec, result(words(content)));
      calls.delete(row.tool_call_id);
    }
  }
  if (!working) {
    for (const { rec } of calls.values()) rec.state = "stopped";
    calls.clear();
    over(told);
  }
  // `calls`: those that still run, by Hermes' id. `seen`: what the messages in it were submitted under. `began`: the turn that runs.
  // `how`: the way the last one ended.
  return { recs: out, named, calls, seen, began: began * 1000, how };
}

// Ids for calls. Some models begin to count theirs again with every reply.
function names() {
  const seen = new Map();
  return (id) => {
    const n = (seen.get(id) || 0) + 1;
    seen.set(id, n);
    return `c:${n > 1 ? `${n}:` : ""}${id}`.slice(0, 200);
  };
}

// `after`, with everything that was there before under the id that it had. Hermes numbers what it keeps in another way than what it tells
// while it happens, and a phone would get the whole conversation again. Messages and calls have one id everywhere, and between them the
// records come in the same order. Notes of slash-rc's own and some thoughts are only in `before`, and other thoughts only in `after`.
export function keep(before, after) {
  const at = new Map(before.map((r, i) => [r.id, i]));
  let next = 0;
  return after.map((r) => {
    if (at.has(r.id)) { next = at.get(r.id) + 1; return { ...r, ts: before[next - 1].ts }; }
    const same = (b) => ["kind", "thought", "text", "interrupted"].every((k) => b[k] === r[k]);
    let i = next;
    while ((before[i]?.kind === "note" || before[i]?.thought) && !same(before[i])) i++;
    if (!before[i] || !same(before[i])) return r;
    next = i + 1;
    return { ...before[i], ...(r.msg ? { via: r.via, msg: r.msg } : {}) }; // whose it is can come later
  });
}

// The latest records that fit into one message.
export function latest(recs) {
  let from = recs.length, left = MOST;
  while (from > 0 && (left -= Buffer.byteLength(JSON.stringify(recs[from - 1]))) > 0) from--;
  return recs.slice(from);
}

// ---- prompts

// What slash-rc's plugin heard about requests for permission, in order: each that was made, and with a `choice`, how one ended. `open` are
// those that wait for an answer, and `over` says what became of others, by their ids. One that `joins` wants the same as another at that
// time. If that one was allowed only once, this one asks again, and nobody says how it had ended before that.
export function requests(heard) {
  const open = [], over = {};
  for (const e of heard) {
    const at = open.findIndex((r) => r.joins === (e.choice ? e.joins : true) && ["key", "session", "call", "tool", "text", "why"].every((k) => r[k] === e[k]));
    const [r] = at < 0 ? [] : open.splice(at, 1);
    if (!e.choice) open.push(e); else if (r) over[r.id] = e.choice;
  }
  return { open, over };
}

// One call can hold several for other services. Hermes asks about each by itself, and gives it an id of its own.
export const split = ({ id, name, args }) => (name !== "tool_call" ? [{ id, name, args }]
  : some(args?.calls).map((c, i, { length }) => ({ id: length > 1 ? `${id}#${i}` : id, name: c?.name, args: read(c?.arguments ?? {}) }))).filter((c) => c.args);

// The calls that a conversation waits for: those in the last reply that have no result yet. `rows` as in session.export.
export function unfinished(rows) {
  const at = rows.findLastIndex((r) => r.role === "assistant"), over = new Set(rows.slice(at + 1).map((r) => r.tool_call_id));
  return some(rows[at]?.tool_calls).filter((c) => !over.has(c.id)).flatMap((c) => split({ id: c.id, name: c.function.name, args: read(c.function.arguments) }));
}

// Whether `shown` is `raw`: Hermes masks what looks like a key, and writes out characters that nobody sees. `cut`: it is only the beginning.
const MASKED = /\*{3}|\.{3}|\\u[0-9a-f]{4}/;
function fits(raw, shown, cut = false) {
  if (raw === shown) return true;
  const [first, ...rest] = shown.split(MASKED);
  let at = first.length;
  return rest.length > 0 && raw.startsWith(first) && rest.every((part) => { const n = raw.indexOf(part, at); at = n + part.length; return n >= 0; }) && (cut || raw.endsWith(rest.at(-1)));
}

// Whether a request is about what this call runs. Where a script has to be allowed as a whole, Hermes writes it as a command.
function runs({ command, code } = {}, text) {
  const what = /^(?:execute_code|browser_exec) <<'PY'\n([\s\S]*)\nPY$/.exec(text)?.[1] ?? text;
  return [command, code].some((raw) => typeof raw === "string" && fits(raw, what));
}

// Where a plugin wants Hermes to ask, or a person has told it to ask before certain calls, the request has no command. It is `<name> (plugin
// approval rule)`, or `name {"content": "…", "path": "notes.txt"}`, the way Python writes JSON, with the parameters in order. That ends after
// 600 characters, with `… (3120 chars)` for how many there are.
const RULE = /^(?:<([^<>\s]+)> \(plugin approval rule\)$|([^<>\s]+) \{)/, CUT = /… \((\d+) chars\)$/;
const python = (v) => (Array.isArray(v) ? `[${v.map(python).join(", ")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}: ${python(v[k])}`).join(", ")}}` : JSON.stringify(v));
function describes({ name, args } = {}, text) {
  const [, plugin, tool] = RULE.exec(text) || [];
  if (!name || name !== (plugin || tool)) return false;
  if (plugin) return true;
  const raw = python(args), shown = text.slice(name.length + 1), [end = "", length] = CUT.exec(shown) || [], start = shown.slice(0, shown.length - end.length);
  if (!end) return fits(raw, shown);
  return raw.startsWith(start) ? [...raw].length === Number(length) : fits(raw, start, true);
}

// The tool that a request names. It can do that and still leave open which call it means.
export const toolOf = ({ tool, text }) => tool || RULE.exec(text)?.slice(1).find(Boolean) || "";

// What a request is for: `call`, all of which will run as it stands there, or `script`, which asks for one thing that it does. Or neither,
// where Hermes has said all there is to say. Null if that isn't certain. The first is what the plugin knows about it, `open` are the calls
// that the conversation waits for, and `scripts` those of them that can be asking.
export function meant({ text, tool, call: id }, open, scripts) {
  const part = CUT.test(text), like = !id && !tool && !text.startsWith("<") ? open.filter((c) => describes(c, text)) : [];
  if (id) { const call = open.find((c) => c.id === id); return call ? { call } : null; }
  if (!like.length) return part ? null : scripts.length === 1 ? { script: scripts[0] } : text.startsWith("<") ? null : {};
  if (scripts.length && (part || MASKED.test(text))) return null; // it can be the script that asks, for something else
  return like.every((c) => isDeepStrictEqual(c.args, like[0].args)) ? { call: like[0] } : null;
}

// What "for this session" would allow, where Hermes says that clearly: its reasons for asking about a command, one kind of files, or the
// very same call.
function covers(why, name, tool) {
  if (/covers only these exact arguments$/.test(why)) return `${name} with exactly these arguments`;
  const files = /^(Write to .+)\(s\): /.exec(why)?.[1];
  return files ? `${files}s` : tool === "terminal" ? why : "";
}

// The call that a request is for, as it will run. An editor's session asks before it changes a file, and has it in the request.
export const asksFor = ({ edit }, call) => (edit ? { name: edit.tool_name, args: edit.arguments } : call || {});

// A request for permission. Hermes' own card has the command, or a line about something else, but not the rest of the call. This shows all
// of the call that it is for, as it will run, and nothing of it is cut. The names of what is added here have spaces in them. If the model
// has made up a name that isn't one plain word, that is in quotes, so that nothing it writes can pass for something that is said here.
export function permission(p, { call, script, tool = "" } = {}) {
  const { command: text = "", description: why = "", approval_kind: kind = "", jobs, effect, edit, runs_on: where, choices = [] } = p;
  const { name, args = {} } = asksFor(p, call);
  const scheduled = kind.startsWith("schedule"); // then the command is made up, and the description says it all
  const said = scheduled || runs(args, text) || describes({ name, args }, text), called = name || toolOf({ tool, text });
  const more = {
    ...(said ? {} : !name && tool === "terminal" ? { command: text } : { "asks for": text }),
    "in the script": script?.args.code,
    "jobs to add": some(jobs).map((j) => `${j.index}. ${j.summary || j.name}`).join("\n"),
    // Hermes has followed the links by then.
    "which is": edit && edit.path !== args.path ? edit.path : "",
    [scheduled ? "what it does" : "flagged as"]: why,
    // What a call to another service comes to, as Hermes reads it.
    ...(effect ? { "it would": effect.action, "to whom": some(effect.recipients).join(", "), "as whom": effect.account ?? "not known", "can be undone": effect.reversible ?? "not known", "not read by Hermes": some(effect.unreadable).join(", ") } : {}),
    "runs on": where === "local" ? "" : where,
    "why it asks": p.why, // also when Hermes' own reviewer has judged it risky
  };
  const input = {
    ...Object.fromEntries(Object.entries(args).map(([k, v]) => [/^[\w.$-]+$/.test(k) && k !== "cut" ? k : JSON.stringify(k), v])),
    ...(name === "terminal" && args.timeout ? { timeout: `${args.timeout} seconds` } : {}),
    ...Object.fromEntries(Object.entries(more).filter(([, v]) => v !== "" && v != null)),
  };
  const rule = choices.includes("session") && !kind && !effect ? covers(why, called, tool || name) : "";
  return {
    ask: "permission", tool: called || (scheduled ? "scheduled job" : "request"), input,
    notes: name ? [] : tool === "terminal" ? ["A script asks for this. It can have named another folder for it."] : text.startsWith("<") ? [`A script asks for this. Hermes doesn't say what ${text.startsWith("<write to ") ? "it writes" : "exactly"}.`] : [],
    ...(rule ? { rule } : {}),
  };
}

// What a request doesn't say by itself, most of it about files. The daemon takes five notes, each one line of at most a thousand characters,
// but a patch can name any number of files. So what leads out of the folder comes first, and what has no room there, or not all of it, is
// with the call, to its last word.
const near = (n) => Number(!/outside the session's folder|couldn't be checked/.test(n));
const spelled = (n) => n.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`); // a file's name can have any character
export function noted({ notes, ...card }, said) {
  const all = [...new Set([...notes, ...said].map(spelled))].sort((a, b) => near(a) - near(b)), more = all.filter((n, i) => i > 4 || n.length > 1000);
  const input = { ...card.input, ...(more.length ? { "where the files are": more.join("\n") } : {}) }, whole = JSON.stringify(input);
  return {
    ...card, notes: all.slice(0, 5).map((n) => (n.length > 1000 ? `${n.slice(0, 480)} … ${n.slice(-480)}` : n)),
    // One that is too long for a message can't be shown, and so can't be allowed from a phone: enough of it goes there to say so.
    input: Buffer.byteLength(whole) < MOST ? input : { cut: whole.slice(0, 300e3) },
  };
}

export const allow = ({ jobs }, choice) => ({ choice, ...(jobs?.length ? { include: jobs.map((j) => j.index) } : {}) });

const label = (c) => (typeof c === "string" ? c : c.label ?? String(c.value ?? ""));

export const questions = (list) => ({
  ask: "question", tool: "clarify",
  input: { questions: list.map((q) => ({ question: q.question, header: "", ...(q.choices?.length ? { options: q.choices.map((c) => ({ label: label(c), description: c.description || "" })) } : {}), multiSelect: !!q.multi_select, other: true })) },
});

// One answer, as Hermes takes it: a text, or a list of them as JSON where several can be picked.
export function reply(q, { picked = [], other = "" } = {}) {
  const chosen = [...picked.map((n) => label(q.choices[n])), ...(other ? [other] : [])];
  return q.multi_select ? JSON.stringify(chosen) : chosen.at(-1) ?? "";
}
