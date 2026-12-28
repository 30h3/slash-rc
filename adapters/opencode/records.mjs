// What OpenCode keeps of a conversation, and what it asks, in the words of docs/harness.md.
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { embedded, picture, unmarked } from "../../lib/harness/client.mjs";
import { pathNotes } from "../../lib/pathnotes.mjs";
import { MAX_TEXT, MAX_THOUGHT, clip } from "../../lib/transcript.mjs";

const MOST = 3e6; // bytes of one prompt
const OURS = "slash-rc"; // under this name, a message from a phone says so: OpenCode keeps it with the message, and the model never sees it

const cut = (s, most = MAX_TEXT) => (s.length > most ? clip(s, most - 100) : s);
const small = (input) => JSON.parse(JSON.stringify(input ?? {}, (_, v) => (typeof v === "string" ? cut(v) : v)));
const iso = (ms) => new Date(ms || Date.now()).toISOString();
const textOf = (content) => content.map((c) => (typeof c.text === "string" ? c.text : `[${c.mime || c.type}]`)).join("\n");

// A message for the session. OpenCode takes one id only once, however often it is sent, so a phone's message can't get in twice. Its server
// reads the pictures at once and keeps them itself, with where they came from. The name is what the terminal shows.
export const prompt = (id, text, pictures = []) => ({
  id: `msg_slashrc_${id}`, text, delivery: "steer", metadata: { [OURS]: { msg: id } },
  ...(pictures.length ? { files: pictures.map((p) => ({ uri: pathToFileURL(p.path).href, name: `Picture from the phone${path.extname(p.path)}` })) } : {}),
});
const from = ({ source }) => { try { return fileURLToPath(source.uri); } catch { return ""; } }; // which file that was, if it was one

// The id of a call's record. A provider's own call ids may come again in another reply.
export const callOf = (messageID, id) => `${messageID}/${id}`.slice(0, 200);

// What there is to read of a thought, as OpenCode's terminal has it. What came encrypted has no words, or only these.
const readable = ({ text }) => String(text || "").replace("[REDACTED]", "").trim();

const STATE = { running: "running", completed: "done", error: "error" };
const stopped = (e) => e?.type === "aborted" || /interrupted by the user/.test(e?.message); // the second is how a command says it

// Where one line can say more than the parameters as they are: a patch has the names of its files inside.
const SUMMARY = {
  patch: ({ patchText }) => [...String(patchText).matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((f) => f[1]).join(", "),
  execute: ({ code }) => String(code).replace(/\s+/g, " ").trim(),
  skill: ({ id }) => String(id),
};

function call(m, part) {
  const { state } = part, content = state.content || [], shot = (c) => state.status === "completed" && embedded(c.uri, c.name); // for the model to look at
  const out = [state.error?.message, textOf(content.filter((c) => !shot(c)))].filter(Boolean).join("\n"), pictures = content.map(shot).filter(Boolean);
  const summary = clip(SUMMARY[part.name]?.(state.input || {}) || "", 300);
  return {
    kind: "tool", id: callOf(m.id, part.id), name: part.name, input: small(state.input), ...(summary ? { summary } : {}), ts: iso(part.time?.created),
    state: stopped(state.error) ? "stopped" : STATE[state.status] || "done", ...(out ? { out: cut(out) } : {}), ...(pictures.length ? { pictures } : {}),
  };
}

// What somebody typed, with what they attached to it. A phone sends nothing but pictures along, and those are files here. The ones that were pasted
// into the terminal OpenCode has kept itself, each with a mark in the text. Any other file is only named.
function said({ text, files, metadata }) {
  const msg = metadata?.[OURS]?.msg, pictures = [], marks = [], others = [];
  if (msg) return { text: text || "", pictures: (files || []).map(from).filter(Boolean), via: "phone", msg };
  for (const f of files || []) {
    const is = picture(f.mime, f.data, f.name);
    if (is) { pictures.push(is); marks.push(f.mention?.text); } else others.push(`[${f.name || f.mime}]`);
  }
  return { text: [unmarked(text || "", marks), others.join(" ")].filter(Boolean).join("\n"), pictures, via: "terminal" };
}

// What has ended in the background, in words like the terminal's.
const WHO = { subagent: "A subagent", shell: "A command in the background", codemode: "A program in the background" };
const ENDED = { completed: "finished", error: "failed", cancelled: "was stopped" };
const background = ({ description, metadata: { source, state } = {} }) => (WHO[source] ? `${WHO[source]} ${ENDED[state] || "ended"}: ${description}` : description);

// The records of some messages, oldest first. `began` is when the turn they belong to started, if that was before the first one, and
// `busy` whether that still goes on. `stops`: when turns ended that were stopped though subagents went on. OpenCode doesn't know of all of
// them: if only subagents were still at work, it had nothing to stop.
export function records(messages, { began = 0, busy = false, stops = new Set() } = {}) {
  const out = [];
  for (const [i, m] of messages.entries()) {
    const { id } = m, ts = iso(m.time?.created);
    if (m.type !== "idle") began ||= m.time?.created;
    switch (m.type) {
      case "user": {
        const { text, pictures, ...how } = said(m);
        out.push({ kind: "user", id, text: cut(text), ...(pictures.length ? { pictures } : {}), ...how, ts });
        break;
      }
      case "assistant":
        (m.content || []).forEach((part, n, all) => {
          if (part.type === "text" && part.text) out.push({ kind: "assistant", id: `${id}/${n}`, text: cut(part.text), ts });
          // A thought is whole when OpenCode says that it has ended, or when something follows it. Not every provider says where one ends, and
          // then OpenCode ends it only with the reply.
          const thought = part.type === "reasoning" && (part.time?.completed || n < all.length - 1) && readable(part);
          if (thought) out.push({ kind: "assistant", thought: true, id: `${id}/${n}`, text: cut(thought, MAX_THOUGHT), ts });
          // While the model still writes a call, there is nothing to show of it.
          if (part.type === "tool" && part.state.status !== "streaming") out.push(call(m, part));
        });
        // It does so for more than a minute, and without a network for up to an hour.
        if (m.retry) out.push({ kind: "note", id: `${id}/retry`, text: cut(`OpenCode got no answer from the model and is trying again: ${m.retry.error?.message || "it doesn't say why"}`), ts });
        break;
      case "shell": // a command of the person's own
        out.push({ kind: "user", id, text: `!${cut(m.command)}`, via: "terminal", command: true, ts });
        out.push({ kind: "tool", id: `${id}/out`, name: "shell", input: { command: cut(m.command) }, state: m.status === "running" ? "running" : m.exit ? "error" : "done", ...(m.output?.output ? { out: cut(m.output.output) } : {}), ts });
        break;
      case "synthetic": // from OpenCode itself
        if (m.description) out.push({ kind: "note", id, text: cut(background(m)), ts });
        break;
      case "compaction":
        out.push({ kind: "note", id, text: m.status === "failed" ? cut(`OpenCode couldn't summarize the earlier conversation: ${m.error?.message || "something went wrong"}`)
          : `OpenCode ${m.status === "running" ? "is summarizing" : "summarized"} the earlier conversation to make room.`, ts });
        break;
      case "idle": { // the end of a turn
        // Or only of the reply that sent for a subagent. What that one reports starts the next, and for a phone it is all one turn.
        const next = messages[i + 1], goesOn = next ? next.type === "idle" || (next.type === "synthetic" && next.metadata?.source === "subagent") : busy;
        const helpers = stops.has(m.time.created), interrupted = helpers || m.outcome === "interrupted";
        if (m.outcome === "succeeded" && goesOn && !interrupted) break;
        if (m.outcome === "failed") out.push({ kind: "note", id: `${id}/why`, text: cut(`OpenCode stopped: ${m.error?.message || "something went wrong"}`), ts });
        out.push({ kind: "turn", id, ...(interrupted ? { interrupted, helpers } : began ? { ms: m.time.created - began } : {}), ts });
        began = 0;
      }
    }
  }
  return out;
}

// OpenCode names an MCP server's tools "server_tool", with only these characters, and in a program "server.tool".
const named = (s) => String(s).replace(/[^\w-]/g, "_");

// A program that the model wrote makes calls of its own, and OpenCode lists them with it. These are running now.
const made = (call) => (call?.metadata?.toolCalls || []).filter((c) => c.status === "running").map((c) => ({ name: named(c.tool), input: c.input }));

// Whether a tool of this MCP server is running in these messages.
export const calling = (messages, server) => messages.flatMap((m) => m.content || []).filter((c) => c.state?.status === "running")
  .some((c) => [c, ...made(c.state)].some(({ name }) => name.startsWith(`${named(server)}_`)));

// A call to write a file has only what will be in it. If there is one already, the request has the changes, and the terminal shows them.
// Not too many of the lines, because Allow and Deny come after them.
function going({ files }) {
  const [{ status, patch } = {}] = Array.isArray(files) ? files : [];
  if (status !== "modified" || typeof patch !== "string") return "";
  return clip(patch.slice(patch.search(/^@@/m)).split("\n").filter((l) => l.startsWith("-")).map((l) => l.slice(1)).join("\n"), 2000) || "none";
}

// The parameters of a call as the model gave them. It can make some up, and OpenCode lets them pass. What permission() adds has names with
// spaces in them. A name of the model's that isn't one plain word is put in quotes, so that it can't pose as one of those, or take its place.
const given = (input) => Object.fromEntries(Object.entries(input || {}).map(([name, v]) => [/^[\w.$-]+$/.test(name) ? name : `“${name}”`, v]));

// Where the names in a request come from, for OpenCode's own tools. Other tools have none, and for an MCP server's there is its whole input.
const NAMES = new Map(Object.entries({
  shell: "command", edit: "path", write: "path", patch: "patchText", read: "path", grep: "pattern", glob: "pattern", webfetch: "url", websearch: "query", subagent: "agent", skill: "id",
}));

// Whether a call says all that OpenCode says about a request for its tool. If the name is somewhere else in it, that proves nothing: the
// model can have put it there. In a program's list of calls long texts are cut, and what `Bun.write` puts into a file isn't there at all.
function complete({ resources, metadata }, { name, input }) {
  const has = input || {}, from = NAMES.get(name), plain = (v) => String(v).replace(/\s+/g, " ");
  if (/… \[\d+ more chars\]"/.test(JSON.stringify(has)) || (name === "write" && !("content" in has))) return false;
  if (from) return resources.every((r) => plain(has[from]).includes(plain(r)));
  return resources.every((r) => r === "*") && isDeepStrictEqual(metadata, metadata.input ? { input: has } : {});
}

// The files and folders that a request names, for notes(). `name`: how to call it there, if the request is about more than this one file.
// `replaces`: what is in it now goes, whatever that is.
function touched({ action, resources, metadata }, call, cwd) {
  const writes = call?.name === "write";
  if (action === "external_directory") { // this names only the folder. The file is in the metadata or in the call
    const file = metadata.filepath || (["read", "edit", "write"].includes(call?.name) && call.input?.path);
    if (typeof file === "string") return [{ at: file.replace(/^~(?=\/|$)/, os.homedir()), name: file, replaces: writes }];
    return resources.map((r) => r.replace(/\*$/, "")).map((at) => ({ at, name: at }));
  }
  if (action !== "edit" && action !== "read") return [];
  // `resources` has all of them, in OpenCode's spelling and not the call's. `metadata.files` has what becomes of each, under the name it
  // has afterwards, and the patch in there begins with the name before. Of one that is deleted or moved away only the folder counts: if it
  // is a link itself, what that leads to stays.
  const full = (p) => path.resolve(cwd, p), names = new Set(resources.map(full)), gone = new Set(), over = new Set();
  for (const change of Array.isArray(metadata.files) ? metadata.files : []) {
    const { file, patch, status } = change || {};
    if (typeof file !== "string") continue;
    const at = full(file), before = full(/^Index: (.+)/.exec(patch)?.[1] || file), moved = before !== at && names.has(before);
    if (moved) gone.add(before);
    if (moved || status === "added") over.add(at);
    if (status === "deleted") gone.add(at);
    else gone.delete(at);
  }
  return resources.map((at) => {
    const folder = `${path.dirname(at)}/`;
    return gone.has(full(at)) ? { at: folder, name: folder } : { at, name: resources.length > 1 && at, replaces: writes || over.has(full(at)) };
  });
}

// What a permission prompt is about. OpenCode asks about an action and what it touches, which is less than the call it is for: of
// `cd /srv && ls | head` it says "ls" and "head". So this shows the whole call, as it will run, if the request is plainly about that.
// If not, it shows all that OpenCode says about the request, and the call after it: a folder outside the project is asked for before
// the command that uses it, and a plugin can have changed a command. `why` and `files` are for notes().
export function permission({ action, resources = [], metadata = {}, message }, call, cwd = "") {
  const more = {}, request = { action, resources, metadata };
  // OpenCode only says which program asks. It is for the one call that is running, or the one of which the request has everything.
  const running = made(call), inside = running.length === 1 ? running[0] : metadata.input && running.find((c) => c.name === action && complete(request, c));
  if (inside) [more["inside the program"], call] = [call.input?.code, inside];
  const gone = call?.name === "write" && going(metadata);
  if (gone) more["lines that go"] = gone;
  // In what other tools say there can be a reason that the model gave.
  const why = [action === "shell" && metadata.reason && `OpenCode couldn't work out all that this command runs (${metadata.reason}).`, message && `Why it asks: ${message}`].filter(Boolean);
  const card = (tool, input) => ({ ...whole(tool, { ...input, ...more }), why, files: touched(request, call, cwd) });
  const outside = action === "external_directory", what = resources.join("\n"), asks = what && what !== "*" ? { "asks for": what } : outside ? { "asks for": "any folder" } : {};
  const same = call && (call.name === action || (action === "edit" && ["write", "patch"].includes(call.name)));
  // The list of a program's calls can be late, and then this is another one. So what is asked for is there too, unless the call is just that.
  if (same && complete(request, call)) return card(call.name, { ...given(call.input), ...(inside && call.input?.[NAMES.get(call.name)] !== what ? asks : {}) });
  return card(outside ? "access outside the project" : action, {
    ...asks,
    ...(Object.keys(metadata).length ? { "details of it": metadata } : {}), ...(!call ? {} : same ? { "the call it is for": call.input } : { "for the tool": call.name, ...given(call.input) }),
  });
}

// What a request doesn't say by itself: why it asks, that a link takes a file somewhere else, and that one is replaced. The daemon takes so
// many notes, and so many characters of each, and drops the rest without a word. So if there are more they share, what leads out of the
// project first, and what doesn't fit even then is counted. A patch can name any number of files, and only so many are looked at.
const NOTES = 5, NOTE = 1000, FILES = 1000;
export async function notes({ why, files }, cwd) {
  const found = await Promise.all(files.slice(0, FILES).map(async ({ at, name, replaces }) => (await pathNotes(at, { cwd, replaces })).map((n) => (name ? `“${clip(name, 200)}”: ${n}` : n))));
  const rest = files.length > FILES ? [`This is about ${files.length} files. Only the first ${FILES} were checked for links, and for whether they replace one.`] : [];
  const near = (n) => Number(!/outside the session's folder|couldn't be checked/.test(n)), sorted = found.flat().sort((a, b) => near(a) - near(b));
  const all = [...new Set([...why, ...rest, ...sorted].map((n) => clip(n, NOTE - 50)))], out = [];
  if (all.length <= NOTES) return all;
  while (all.length && out.length < NOTES - 1) {
    let note = all.shift();
    while (all.length && note.length + all[0].length < NOTE) note += ` ${all.shift()}`;
    out.push(note);
  }
  return all.length ? [...out, `And ${all.length} more like these.`] : out;
}

// A request that is too long for one message can't be shown, and so can't be allowed from a phone: enough of it goes there to say so.
function whole(tool, input) {
  const text = JSON.stringify(input);
  return { ask: "permission", tool, input: Buffer.byteLength(text) < MOST ? input : { cut: text.slice(0, 300e3) } };
}

// A form as questions, or null if it has something that a phone can't show, like a page to open. OpenCode's own question tool makes only
// texts and choices. The others come from MCP servers, and then the first question says from which one.
const NUMBERS = new Set(["integer", "number"]), KINDS = new Set(["string", "multiselect", "boolean", ...NUMBERS]);
const optionsOf = (f) => (f.type === "boolean" ? [{ label: "Yes", value: true }, { label: "No", value: false }] : f.options || []);

export function questions({ fields, metadata }) {
  if (!fields.every((f) => KINDS.has(f.type) && !f.when?.length && !f.hidden)) return null;
  const { server, message } = metadata || {}, from = server ? `The MCP server ${server} asks${message ? `: ${message}` : "."}\n` : "";
  return {
    ask: "question", tool: "question",
    input: {
      questions: fields.map((f, i) => {
        const options = optionsOf(f);
        return {
          question: (i ? "" : from) + (f.description || f.title || f.key), header: f.description && f.title ? f.title : "",
          ...(options.length ? { options: options.map((o) => ({ label: o.label, description: o.description || "" })) } : {}),
          multiSelect: f.type === "multiselect", other: !options.length || f.custom === true,
          ...(server || NUMBERS.has(f.type) ? { pictures: false } : {}), // a server sees no picture by the line with its path
        };
      }),
    },
  };
}

export function answer({ fields }, choices) {
  return Object.fromEntries(fields.map((f, i) => {
    const { picked = [], other } = choices[i], values = picked.map((n) => optionsOf(f)[n].value);
    if (other) values.push(NUMBERS.has(f.type) ? Number(other) : other);
    return [f.key, f.type === "multiselect" ? values : values.at(-1)];
  }));
}
