// What OpenCode keeps of a conversation, and what it asks, in the words of docs/harness.md.
import { MAX_TEXT, clip } from "../../lib/transcript.mjs";

const MOST = 3e6; // bytes for one message to the daemon, which takes 4 MiB
const OURS = "slash-rc"; // under this name, a message from a phone says so: OpenCode keeps it with the message, and the model never sees it

const cut = (s) => (s.length > MAX_TEXT ? clip(s, MAX_TEXT - 100) : s);
const small = (input) => JSON.parse(JSON.stringify(input ?? {}, (_, v) => (typeof v === "string" ? cut(v) : v)));
const iso = (ms) => new Date(ms || Date.now()).toISOString();
const textOf = (content) => (content || []).map((c) => (typeof c.text === "string" ? c.text : `[${c.mime || c.type}]`)).join("\n");

// A message for the session. OpenCode takes one id only once, however often it is sent, so a phone's message can't get in twice.
export const prompt = (id, text) => ({ id: `msg_slashrc_${id}`, text, delivery: "steer", metadata: { [OURS]: { msg: id } } });

// The id of a call's record. A provider's own call ids may come again in another reply.
export const callOf = (messageID, id) => `${messageID}/${id}`.slice(0, 200);

const STATE = { running: "running", completed: "done", error: "error" };
const stopped = (e) => e?.type === "aborted" || /interrupted by the user/.test(e?.message); // the second is how a command says it

// Where one line can say more than the parameters as they are: a patch has the names of its files inside.
const SUMMARY = {
  patch: ({ patchText }) => [...String(patchText).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((f) => f[1]).join(", "),
  execute: ({ code }) => String(code).replace(/\s+/g, " ").trim(),
  skill: ({ id }) => String(id),
};

function call(m, part) {
  const { state } = part;
  const out = [state.error?.message, textOf(state.content)].filter(Boolean).join("\n"), summary = clip(SUMMARY[part.name]?.(state.input || {}) || "", 300);
  return {
    kind: "tool", id: callOf(m.id, part.id), name: part.name, input: small(state.input), ...(summary ? { summary } : {}), ts: iso(part.time?.created),
    state: stopped(state.error) ? "stopped" : STATE[state.status] || "done", ...(out ? { out: cut(out) } : {}),
  };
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
        const msg = m.metadata?.[OURS]?.msg;
        const files = (m.files || []).map((f) => `[${f.name || f.mime}]`).join(" ");
        out.push({ kind: "user", id, text: cut([m.text, files].filter(Boolean).join("\n")), via: msg ? "phone" : "terminal", ...(msg ? { msg } : {}), ts });
        break;
      }
      case "assistant":
        (m.content || []).forEach((part, n) => {
          if (part.type === "text" && part.text) out.push({ kind: "assistant", id: `${id}/${n}`, text: cut(part.text), ts });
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

// The latest records that fit into one message.
export function latest(recs) {
  let from = recs.length, left = MOST;
  while (from > 0 && (left -= Buffer.byteLength(JSON.stringify(recs[from - 1]))) > 0) from--;
  return recs.slice(from);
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

// What a permission prompt is about. OpenCode asks about an action and what it touches, which is less than the call it is for: of
// `cd /srv && ls | head` it says "ls" and "head". So this shows the whole call, as it will run, if the request is plainly about that.
// If not, it shows all that OpenCode says about the request, and the call after it: a folder outside the project is asked for before
// the command that uses it, and a plugin can have changed a command. What is added here has names that no tool gives its parameters,
// so that nothing can hide behind anything else.
export function permission({ action, resources = [], metadata = {}, message }, call) {
  const plain = (v) => (typeof v === "string" ? v : JSON.stringify(v ?? "")).replace(/\s+/g, " ");
  const same = ({ name }) => name === action || (action === "edit" && ["write", "patch"].includes(name));
  const about = ({ name, input }) => same({ name }) && resources.every((r) => r === "*" || Object.values(input || {}).some((v) => plain(v).includes(plain(r))));
  const more = {}, why = [metadata.reason, message].filter(Boolean).join("\n");
  const running = made(call);
  const [inside] = [running.filter(about), running].find((calls) => calls.length === 1) || [];
  if (inside) [more["inside the program"], call] = [call.input?.code, inside];
  if (why) more["why it asks"] = why;
  const gone = call?.name === "write" && going(metadata);
  if (gone) more["lines that go"] = gone;
  if (call && about(call)) return whole(call.name, { ...call.input, ...more });
  const outside = action === "external_directory", what = resources.join("\n");
  return whole(outside ? "access outside the project" : action, {
    ...(what && what !== "*" ? { "asks for": what } : outside ? { "asks for": "any folder" } : {}),
    ...(Object.keys(metadata).length ? { "details of it": metadata } : {}), ...(!call ? {} : same(call) ? { "the call it is for": call.input } : { "for the tool": call.name, ...call.input }), ...more,
  });
}

// A request that is too long for one message can't be shown, and so can't be allowed from a phone: enough of it goes there to say so.
function whole(tool, input) {
  const text = JSON.stringify(input);
  return { ask: "permission", tool, input: Buffer.byteLength(text) < MOST ? input : { cut: text.slice(0, 300e3) } };
}

// A form as questions, or null if it has something that a phone can't show, like a page to open. OpenCode's own question tool makes only
// texts and choices. The others come from MCP servers, and then the first question says from which one.
const KINDS = new Set(["string", "multiselect", "boolean", "integer", "number"]);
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
        };
      }),
    },
  };
}

export function answer({ fields }, choices) {
  return Object.fromEntries(fields.map((f, i) => {
    const { picked = [], other } = choices[i], values = picked.map((n) => optionsOf(f)[n].value);
    if (other) values.push(["integer", "number"].includes(f.type) ? Number(other) : other);
    return [f.key, f.type === "multiselect" ? values : values.at(-1)];
  }));
}
