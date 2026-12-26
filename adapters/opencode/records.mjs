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

// The records of some messages, oldest first. `began` is when the turn they belong to started, if that was before the first one.
export function records(messages, began = 0) {
  const out = [];
  for (const m of messages) {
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
      case "idle": // the end of a turn
        if (m.outcome === "failed") out.push({ kind: "note", id: `${id}/why`, text: cut(`OpenCode stopped: ${m.error?.message || "something went wrong"}`), ts });
        out.push({ kind: "turn", id, ...(m.outcome === "interrupted" ? { interrupted: true } : began ? { ms: m.time.created - began } : {}), ts });
        began = 0;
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
  // A program that the model wrote makes calls of its own, and OpenCode lists them with it.
  const running = (call?.metadata?.toolCalls || []).filter((c) => c.status === "running").map((c) => ({ name: c.tool, input: c.input }));
  const [inside] = [running.filter(about), running].find((calls) => calls.length === 1) || [];
  if (inside) [more["inside the program"], call] = [call.input?.code, inside];
  if (why) more["why it asks"] = why;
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

// A form as questions, or null if it has something that a phone can't show. OpenCode's own question tool only makes these two kinds.
export function questions({ fields }) {
  if (!fields.every((f) => ["string", "multiselect"].includes(f.type) && !f.when?.length && !f.hidden)) return null;
  return {
    ask: "question", tool: "question",
    input: {
      questions: fields.map((f) => ({
        question: f.description || f.title || f.key, header: f.description && f.title ? f.title : "",
        ...(f.options?.length ? { options: f.options.map((o) => ({ label: o.label, description: o.description || "" })) } : {}),
        multiSelect: f.type === "multiselect", other: !f.options?.length || f.custom === true,
      })),
    },
  };
}

export function answer({ fields }, choices) {
  return Object.fromEntries(fields.map((f, i) => {
    const picked = (choices[i]?.picked || []).map((n) => f.options[n].value), other = choices[i]?.other;
    if (other) picked.push(other);
    return [f.key, f.type === "multiselect" ? picked : other || picked[0] || ""];
  }));
}
