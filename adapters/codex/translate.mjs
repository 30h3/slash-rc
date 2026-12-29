// What Codex's server says, in the words of docs/harness.md, and a phone's answers in the server's. Nothing here talks to anybody,
// so the tests hold it to what a real Codex sent.
//
// The server's side is described at https://learn.chatgpt.com/docs/app-server; this was tried with Codex CLI 0.180.0.
import { embedded, picture, unmarked } from "../../lib/harness/client.mjs";
import { clip } from "../../lib/transcript.mjs";

const MOST_OUT = 40e3; // characters of an output, or of a thought: more than the daemon keeps of one

export const FROM_PHONE = "slash-rc:"; // a message with this in front of its id came from a phone

// What a person typed after $slash-rc, or null if the line isn't for slash-rc. Codex refuses /slash-rc, a command it doesn't know,
// but takes it with a space in front. Codex writes a skill that came with a plugin as plugin:skill, and one that was picked from a list as a
// link to its file.
export function typed(prompt) {
  const m = /^\s*(?:[$/](?:slash-rc:)?slash-rc|\[\$(?:slash-rc:)?slash-rc\]\([^\n]*?SKILL\.md\))(?:\s+([\s\S]*))?$/.exec(String(prompt ?? ""));
  return m ? (m[1] || "").trim() : null;
}

// ---- commands and changes, as Codex's terminal shows them

// The words of a line that is quoted for a shell; none if the quotes don't add up.
function words(line) {
  const out = [];
  let word = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (/\s/.test(c)) { if (word !== null) out.push(word); word = null; continue; }
    word ??= "";
    if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) return [];
      word += line.slice(i + 1, end);
      i = end;
    } else if (c === '"') {
      for (i++; line[i] !== '"'; i++) {
        if (i >= line.length) return [];
        if (line[i] === "\\" && ['"', "\\", "$", "`", "\n"].includes(line[i + 1])) i++;
        word += line[i];
      }
    } else word += c === "\\" ? line[++i] ?? "" : c;
  }
  return word === null ? out : [...out, word];
}

// Codex runs a command as `/bin/zsh -lc '…'` and shows what is inside. So does this, if the shell is where shells are: a model could
// ask to run a program of its own that is called sh. A command can also be a list of its words, as in the session's file.
export function shown(command) {
  const list = Array.isArray(command), w = list ? command : words(command);
  if (w.length === 3 && /^(?:\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?bin\/)(?:ba|z|da|k|fi)?sh$/.test(w[0]) && /^-l?c$/.test(w[1])) return w[2];
  return list ? w.map((x) => (/^[\w@%+=:,./-]+$/.test(x) ? x : `'${x.replaceAll("'", "'\\''")}'`)).join(" ") : command;
}

const within = (file, cwd) => (cwd && file.startsWith(`${cwd}/`) ? file.slice(cwd.length + 1) : file);

// The changes of one edit, in the format that Codex's model writes them in.
export function patch(changes, cwd) {
  const signed = (text, sign) => (text ? text.replace(/\n$/, "").split("\n").map((l) => sign + l).join("\n") : "");
  return changes.map(({ path, kind, diff }) => {
    const file = within(path, cwd);
    if (kind?.type === "add") return `*** Add File: ${file}\n${signed(diff, "+")}`;
    if (kind?.type === "delete") return `*** Delete File: ${file}\n${signed(diff, "-")}`;
    return `*** Update File: ${file}${kind?.move_path ? `\n*** Move to: ${within(kind.move_path, cwd)}` : ""}\n${diff.replace(/\n$/, "")}`;
  }).join("\n");
}

const files = (changes, cwd) => changes.map((c) => within(c.path, cwd)).join(", ");

// What a command, or a turn, wants to be allowed beyond its sandbox, worded like the terminal's "Permission rule".
const SPECIAL = { root: ":root", minimal: ":minimal", project_roots: ":workspace_roots", tmpdir: ":tmpdir", slash_tmp: "/tmp" };
function place({ type, path, pattern, value }) {
  if (type === "path") return `\`${path}\``;
  if (type === "glob_pattern") return `glob \`${pattern}\``;
  return `\`${SPECIAL[value?.kind] || value?.path || JSON.stringify(value)}${value?.subpath ? `/${value.subpath}` : ""}\``;
}
export function permissions(p) {
  const { entries, read, write } = p?.fileSystem || p?.file_system || {}, plain = (access, at) => (at || []).map((path) => ({ access, path: { type: "path", path } }));
  const all = entries || [...plain("read", read), ...plain("write", write)]; // the older way to say it
  const kinds = new Set(["read", "write", "deny", ...all.map((e) => e.access)]); // one that is new to us is shown too
  const to = (access) => { const at = all.filter((e) => e.access === access).map((e) => place(e.path)); return at.length ? [`${access === "deny" ? "deny read" : access} ${at.join(", ")}`] : []; };
  return [...(p?.network?.enabled ? ["network"] : []), ...[...kinds].flatMap(to)].join("; ");
}

// ---- the conversation

const STATE = { inProgress: "running", completed: "done", failed: "error", declined: "stopped", interrupted: "stopped" };
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : undefined);
const named = ({ type, uri, resource }) => (/image/i.test(type) ? "[image]" : /audio/i.test(type) ? "[audio]" : type === "resource_link" ? uri : resource ? resource.text ?? `[${resource.mimeType || resource.uri}]` : "");
const textOf = (parts) => (typeof parts === "string" ? parts : (parts || []).map((c) => c.text ?? named(c)).filter(Boolean).join("\n"));

// The pictures among such parts, as entries for a record's `pictures`: by the file, which Codex has for one that was added at the computer, or by the
// bytes. One behind a web address isn't loaded, and stays a word.
const shot = (c) => (c.type === "localImage" ? { path: c.path } : picture(c.mimeType, c.data) || embedded(c.url || c.imageUrl || c.image_url));
const split = (parts) => {
  const all = parts || [], pictures = all.map(shot).filter(Boolean);
  return [textOf(all.filter((c) => !shot(c))), pictures.length ? { pictures } : {}];
};

// Codex's server cuts what an MCP server's tool returned: to a megabyte while it is new, and to 64 kB later. It comes as JSON in one text then, with
// nothing in its middle, and a picture is lost with that. `kept` is what the session's own file has instead: see session.mjs.
export const cut = ({ type, result, kept }) => type === "mcpToolCall" && !kept && result?.content?.length === 1 && /^\{"content":\[[\s\S]*…\d+ chars truncated…/.test(result.content[0].text);
function readable(text) { // what is left of it, in words. It can have been cut twice
  if (!text.startsWith('{"content":[')) return text;
  return [...text.matchAll(/"type":"(\w+)"(?:,"text":("(?:[^"\\]|\\.)*"))?/g)].map(([, type, words]) => { try { return words ? readable(JSON.parse(words)) : `[${type}]`; } catch { return words.slice(1, -1); } }).join("\n");
}

// What Codex's settings let a person see of what the model thinks: "summaries", "all" or "none". Its server heeds neither of them: it
// tells every client everything.
export const thoughts = (config) => (config.hide_agent_reasoning ? "none" : config.show_raw_agent_reasoning ? "all" : "summaries");

// One item as a record, or null if it isn't for a phone. `over`: the item is finished, which not every kind says itself. `see`: how much
// of a thought is shown, as thoughts() has it.
export function record(item, { cwd = "", over = true, see = "none" } = {}) {
  const rec = { id: item.id, ts: iso(item.startedAtMs ?? undefined) };
  const note = (text) => ({ kind: "note", ...rec, text });
  const tool = (name, input, more = {}) => ({ kind: "tool", ...rec, name, input, state: STATE[item.status] || (over ? "done" : "running"), ...more, ...(more.out ? { out: clip(more.out, MOST_OUT) } : {}) });
  switch (item.type) {
    case "userMessage": { // Codex says which of its words are marks that stand for a picture
      const phone = item.clientId?.startsWith(FROM_PHONE), [said, seen] = split(item.content), marks = item.content.flatMap((c) => c.text_elements || []).map((e) => e.placeholder);
      const text = seen.pictures ? unmarked(said, marks.filter((m) => /^\[Image #\d+\]$/.test(m))) : said;
      return { kind: "user", ...rec, text, ...seen, via: phone ? "phone" : "terminal", ...(phone ? { msg: item.clientId.slice(FROM_PHONE.length) } : {}), ...(typed(text) !== null ? { command: true } : {}) };
    }
    case "agentMessage":
    case "plan":
      return item.text ? { kind: "assistant", ...rec, text: item.text } : null;
    case "reasoning": { // most have no words at all: a model of OpenAI's gives a summary only where model_reasoning_summary asks for one
      const parts = !over || see === "none" ? [] : [...(item.summary || []), ...(see === "all" ? item.content || [] : [])];
      const text = parts.map((x) => x.trim()).filter(Boolean).join("\n\n");
      return text ? { kind: "assistant", thought: true, ...rec, text: clip(text, MOST_OUT) } : null;
    }
    case "commandExecution": {
      const out = [(item.aggregatedOutput || "").replace(/\n$/, ""), item.status === "failed" && item.exitCode ? `(exit code ${item.exitCode})` : ""].filter(Boolean).join("\n");
      return tool("exec_command", { command: shown(item.command), workdir: item.cwd }, { out });
    }
    case "fileChange":
      return tool("apply_patch", { patch: clip(patch(item.changes, cwd), MOST_OUT) }, { summary: files(item.changes, cwd) });
    case "mcpToolCall": {
      const [out, seen] = cut(item) ? [readable(item.result.content[0].text)] : split(item.kept || item.result?.content);
      return tool(`mcp__${item.server}__${item.tool}`, item.arguments, { out: item.error?.message || out, ...seen });
    }
    case "dynamicToolCall": {
      const [out, seen] = split(item.contentItems);
      return tool(item.tool, item.arguments, { out, ...seen });
    }
    case "collabAgentToolCall":
      return tool(item.tool, item.prompt ? { prompt: item.prompt } : {}, item.prompt ? {} : { summary: "subagents" });
    case "webSearch":
      return tool("web_search", { query: item.query || item.action?.query || item.action?.url || "" });
    case "imageView": // there is one only for a picture that was read
      return tool("view_image", { path: item.path }, { pictures: [{ path: item.path }], ...split(item.kept)[1] });
    case "imageGeneration": { // a picture for the person, in the place of the step. What the model had asked for is no caption
      const { failure } = item, file = !over || failure || item.status === "failed" ? null : item.savedPath ? { path: item.savedPath } : picture("image/png", item.result);
      if (file) return { kind: "shown", ...rec, ts: iso(item.completedAtMs ?? undefined) || rec.ts, files: [file] }; // a file that is newer than its record would count as another one
      return tool("image_generation", { prompt: item.revisedPrompt || "" }, failure ? { state: "error", out: failure.type.replace(/([A-Z])/g, " $1").toLowerCase() } : {});
    }
    case "sleep":
      return tool("sleep", { seconds: item.durationMs / 1000 });
    case "subAgentActivity":
      return note(`Subagent ${item.agentPath}: ${item.kind}`);
    case "contextCompaction":
      return over ? note("Codex summed up the conversation so far, to make room.") : null;
    case "enteredReviewMode":
      return note(`Review: ${item.review}`);
    case "hookPrompt":
      return note(`A hook told Codex to go on: ${clip(textOf(item.fragments), 300)}`);
    case "functionCallOutput": {
      if (item.kind === "toolResult") return null;
      const text = textOf(item.output);
      return { kind: "user", ...rec, via: "peer", text: /<input>([\s\S]*)<\/input>/.exec(text)?.[1] ?? text };
    }
    default:
      return null;
  }
}

// What went wrong: Codex passes on what the model's provider said, which can be JSON.
function trouble({ message } = {}) {
  try { return JSON.parse(message).error.message || message; } catch { return message || "something went wrong."; }
}

// How a turn ended, as records. helpers: its subagents still work.
export function ending(turn, helpers = false) {
  const ts = iso(turn.completedAt ? turn.completedAt * 1000 : undefined);
  return [
    ...(turn.status === "failed" ? [{ kind: "note", id: `failed-${turn.id}`, ts, text: `Codex stopped: ${trouble(turn.error || {})}` }] : []),
    { kind: "turn", id: `turn-${turn.id}`, ts, ...(turn.status === "interrupted" ? { interrupted: true } : { ms: turn.durationMs ?? undefined }), ...(helpers ? { helpers } : {}) },
  ];
}

// The model's list of steps, which Codex keeps apart from the conversation: one record a turn.
export function steps({ turnId, plan }) {
  const now = plan.find((s) => /^in_?progress$/i.test(s.status))?.step, done = plan.filter((s) => s.status === "completed").length;
  return { kind: "tool", id: `steps-${turnId}`, name: "update_plan", state: "done", summary: `${done} of ${plan.length}${now ? `: ${now}` : ""}`, out: plan.map((s) => `${{ completed: "✔", inProgress: "→", in_progress: "→" }[s.status] || "·"} ${s.step}`).join("\n") };
}

// ---- prompts

// A request of Codex's as a prompt for a phone: { ask, tool, input, rule?, server?, cwd?, part? }, or { terminal: why } for one that can
// only be answered there, or null for one that isn't for a person. `item`: the call it is about, if Codex has shown it. `part`: it is
// about something the call does while it runs, and not about the call. In quotes in a rule: the same choice in the terminal's words.
export function prompt(method, p, { item, cwd = "" } = {}) {
  const reason = p.reason ? { description: p.reason } : {};
  const far = p.environmentId && p.environmentId !== "local" ? { environment: p.environmentId } : {};
  switch (method) {
    case "item/commandExecution/requestApproval": {
      const more = permissions(p.additionalPermissions), session = p.availableDecisions?.includes("acceptForSession");
      const extra = { ...(more ? { "extra permissions": more } : {}), ...reason, ...far };
      const net = p.networkApprovalContext;
      if (net) return { part: true, ask: "permission", tool: "network access", input: { url: `${net.protocol}://${net.host}`, ...(item?.command ? { "asked by": shown(item.command) } : {}), ...extra }, cwd: item?.cwd, ...(session ? { rule: `any connection to ${net.host} ("allow this host for this conversation")` } : {}) };
      if (typeof p.command !== "string") return { terminal: "permission for something this version of slash-rc can't show" };
      if (p.kind === "writeStdin") {
        const [, , id, input] = words(p.command);
        return { part: true, ask: "permission", tool: "write_stdin", input: { input: input ?? p.command, ...(id ? { terminal: id } : {}), ...extra }, cwd: p.cwd };
      }
      const command = shown(p.command);
      return { ask: "permission", tool: "exec_command", input: { command, ...extra }, cwd: p.cwd, ...(session ? { rule: more ? `${more} ("allow these permissions for this session")` : `${command} ("don't ask again for this command in this session")` } : {}) };
    }
    case "item/fileChange/requestApproval":
      if (!item?.changes?.length) return { terminal: "permission for a change that began before this session was shared" };
      return { ask: "permission", tool: "apply_patch", input: { patch: patch(item.changes, cwd), ...(p.grantRoot ? { "also allows writing in": p.grantRoot } : {}), ...reason }, cwd, rule: `any change to ${files(item.changes, cwd)} ("don't ask again for these files")` };
    case "item/permissions/requestApproval": {
      const what = permissions(p.permissions);
      if (!what) return { terminal: "permissions this version of slash-rc can't show" };
      return { ask: "permission", tool: "request_permissions", input: { "for the rest of this turn": what, ...reason, ...far }, cwd: p.cwd, rule: `${what} ("grant these permissions for this session")` };
    }
    case "mcpServer/elicitation/request": {
      const { _meta: meta, message, serverName: server } = p;
      if (p.mode !== "form" || Object.keys(p.requestedSchema?.properties || {}).length || (meta?.codex_approval_kind || "mcp_tool_call") !== "mcp_tool_call") return { terminal: `an answer for the MCP server ${server}: ${clip(message, 300)}` };
      const call = !!meta?.tool_name, session = [].concat(meta?.persist || []).includes("session");
      return { ask: "permission", server, tool: call ? meta.tool_name : "request", input: call ? meta.tool_params ?? {} : { message }, ...(session ? { rule: `any ${call ? `call of ${meta.tool_name}` : `request like this from ${server}`} ("remember this choice for this session")` } : {}) };
    }
    case "item/tool/requestUserInput":
      return { ask: "question", tool: "request_user_input", input: { questions: p.questions.map((q) => ({ question: q.question, header: q.header, ...(q.options?.length ? { options: q.options, other: !!q.isOther } : {}), multiSelect: false, ...(q.isSecret ? { secret: true } : {}) })) } };
    default:
      return null;
  }
}

// What a person chose on a phone, as the result Codex waits for. `how` is what docs/harness.md calls it. A no ends the turn: for commands
// and changes Codex has an answer that does. After any other no its model would go on, so null says that the turn has to be stopped instead.
export function answer(method, p, { how, choices = [] }) {
  const yes = how === "allowed" || how === "allowed-session", session = how === "allowed-session";
  switch (method) {
    case "item/permissions/requestApproval":
      return yes ? { permissions: p.permissions, scope: session ? "session" : "turn" } : null;
    case "mcpServer/elicitation/request":
      if (!yes) return p.turnId ? null : { action: "cancel", content: null }; // a server can ask by itself, outside of any turn
      return { action: "accept", content: null, ...(session ? { _meta: { persist: "session" } } : {}) };
    case "item/tool/requestUserInput":
      return { answers: Object.fromEntries(p.questions.map((q, i) => {
        const { picked = [], other = "" } = choices[i] || {};
        const labels = picked.map((n) => q.options?.[n]?.label).filter(Boolean);
        if (!labels.length && q.options?.length) labels.push("None of the above"); // the terminal's words for it
        return [q.id, { answers: [...labels, ...(other.trim() ? [`user_note: ${other.trim()}`] : [])] }];
      })) };
    default:
      return { decision: session ? "acceptForSession" : yes ? "accept" : "cancel" };
  }
}

// Whether a call that is over was refused, by whoever.
export const refused = (item) => item.status === "declined" || (item.type === "mcpToolCall" && /^user (?:cancelled|rejected) MCP tool call/.test(item.error?.message || ""));
