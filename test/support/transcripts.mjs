// Synthetic Claude Code transcripts for tests and measurements. Nothing here comes from a real conversation.
import crypto from "node:crypto";

const uuid = (n) => {
  const h = crypto.createHash("sha256").update(`fixture ${n}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const at = (n) => new Date(Date.UTC(2026, 0, 5, 9, 0, 0) + n * 4000).toISOString();
const words = "the parser reads each line and keeps the last good offset so a partial record waits for its newline before it counts".split(" ");
const prose = (seed, n) => Array.from({ length: n }, (_, i) => words[(seed * 7 + i * 3) % words.length]).join(" ");

export const user = (n, text) => ({ type: "user", uuid: uuid(n), timestamp: at(n), sessionId: "fixture", message: { role: "user", content: text } });
// What the session's inbox writes for a message that came in through it.
export const fromInbox = (n, text) => user(n, `Another Claude session sent a message:\n${text}\n\nThis came from another Claude session — not typed by your user.`);
export const say = (n, id, text) => ({ type: "assistant", uuid: uuid(n), timestamp: at(n), message: { id, role: "assistant", model: "fixture-model", content: [{ type: "text", text }] } });
export const think = (n, id, thinking) => ({ ...say(n, id, ""), message: { id, role: "assistant", model: "fixture-model", content: [{ type: "thinking", thinking, signature: "" }] } });
export const use = (n, id, tool, name, input) => ({ type: "assistant", uuid: uuid(n), timestamp: at(n), message: { id, role: "assistant", model: "fixture-model", content: [{ type: "tool_use", id: tool, name, input }] } });
export const result = (n, tool, content, isError = false) => ({ type: "user", uuid: uuid(n), timestamp: at(n), message: { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content, ...(isError ? { is_error: true } : {}) }] } });
export const turn = (n, ms = 1200) => ({ type: "system", subtype: "turn_duration", uuid: uuid(n), timestamp: at(n), durationMs: ms });
// The same with the ids by which Claude Code's hooks name them as well, as versions from 2.1.248 on write them.
export const prompt = (n, id, text, more = {}) => ({ ...user(n, text), promptId: id, promptSource: "typed", origin: { kind: "human" }, ...more });
export const stopped = (n, id) => ({ ...user(n, "[Request interrupted by user]"), promptId: id });
export const goOn = (n, id, text) => ({ ...user(n, `Stop hook feedback:\n${text}`), promptId: id, isMeta: true });
export const apiError = (n, id) => ({ ...say(n, id, "API Error: 529 Overloaded"), isApiErrorMessage: true });
// A helper that is sent off to work in the background, and what Claude is told when it has ended: as a turn of its own if Claude was idle,
// or in the middle of one. The same for a workflow, whose id has another name.
const told = (id, summary, status) => `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_x</tool-use-id>\n<status>${status}</status>\n<summary>${summary}</summary>\n<note>For Claude.</note>\n<result>The parser is fine.</result>\n</task-notification>`;
export const launched = (n, tool, id, more = { agentId: id }) => ({ ...result(n, tool, [{ type: "text", text: `Async agent launched successfully. (This tool result is internal metadata)\nagentId: ${id}` }]), toolUseResult: { isAsync: true, status: "async_launched", ...more } });
export const reported = (n, turnId, id, summary = "Agent \"Check the parser\" finished", status = "completed") => ({ ...user(n, told(id, summary, status)), promptId: turnId, promptSource: "system", origin: { kind: "task-notification" } });
export const readMeanwhile = (n, id, summary = "Agent \"Check the parser\" finished") => [
  { type: "queue-operation", operation: "remove", timestamp: at(n), sessionId: "fixture", content: told(id, summary, "completed"), reason: "absorbed_mid_turn" },
  { type: "attachment", uuid: uuid(n), timestamp: at(n), sessionId: "fixture", isSidechain: false, attachment: { type: "queued_command", prompt: told(id, summary, "completed"), commandMode: "task-notification", origin: { kind: "task-notification" } } },
];
// What somebody typed while Claude worked, and Claude read in the middle of its turn. Nothing else tells of it.
export const meanwhile = (n, text, origin = "human") => ({ type: "attachment", uuid: uuid(n), timestamp: at(n), sessionId: "fixture", isSidechain: false, attachment: { type: "queued_command", prompt: text, commandMode: "prompt", origin: { kind: origin }, ...(origin === "peer" ? { isMeta: true } : {}) } });
// Stopped by our own hook, outside tmux.
export const halted = (n) => ({ type: "attachment", uuid: uuid(n), timestamp: at(n), sessionId: "fixture", isSidechain: false, attachment: { type: "hook_stopped_continuation", message: "Stopped from your phone.", hookName: "PreToolUse:Bash", toolUseID: "toolu_x", hookEvent: "PreToolUse" } });
// In Claude's desktop app, which every entry names, nothing tells how long a turn took: it is over when its Stop hooks have run. A Stop from a phone
// is a prompt there, which our own hook keeps from Claude.
export const inApp = (e) => ({ ...e, entrypoint: "claude-desktop" });
export const stopHooks = (n, more = {}) => ({ type: "system", subtype: "stop_hook_summary", uuid: uuid(n), timestamp: at(n), hookCount: 2, hookInfos: [], hookErrors: [], failedHookErrorIndexes: [], hookAdditionalContext: [], preventedContinuation: false, stopReason: "", hasOutput: false, level: "suggestion", ...more });
export const inQueue = (n, text) => ({ type: "queue-operation", operation: "enqueue", timestamp: at(n), sessionId: "fixture", content: text });
export const cutShort = (n, why = "Stopped from your phone.") => ({ type: "system", subtype: "informational", uuid: uuid(n), timestamp: at(n), level: "warning", content: `UserPromptSubmit operation blocked by hook:\n${why}` });
export const refused = (n, tool) => ({ ...result(n, tool, "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.", true), toolDenialKind: "user-rejected", toolUseResult: "User rejected tool use" });
// Pictures: bytes, a PNG's unless said otherwise. What somebody pasted is a message like any other, with marks for them in front of the words, and a look
// at a file with Read has the picture in there twice.
export const image = (bytes, type = "image/png") => ({ type: "image", source: { type: "base64", media_type: type, data: bytes.toString("base64") } });
export const pasted = (n, text, ...all) => user(n, [...(text ? [{ type: "text", text }] : []), ...all.map((b) => image(b))]);
export const looked = (n, tool, bytes) => ({ ...result(n, tool, [image(bytes)]), toolUseResult: { type: "image", file: { base64: bytes.toString("base64"), type: "image/png", originalSize: bytes.length } } });
// Files that Claude sends its person. files: { path, … }, as Claude Code writes them down.
export const sent = (n, tool, files, more = {}) => [
  use(n, `msg_${n}`, tool, "SendUserFile", { files: files.map((f) => f.path), ...(more.caption ? { caption: more.caption } : {}), status: "normal" }),
  { ...result(n, tool, `${files.length} files delivered to user.`), cwd: "/work/atlas", toolUseResult: { display: "render", ...more, attachments: files } },
];
// A page that it publishes: with its own tool, or with an MCP server's.
export const published = (n, tool, is) => [use(n, `msg_${n}`, tool, "Artifact", { file_path: "/work/atlas/page.html" }), { ...result(n, tool, "Published."), toolUseResult: is }];
export const publishedBy = (n, tool, name, says) => [use(n, `msg_${n}`, tool, name, { slug: "x" }), result(n, tool, [{ type: "text", text: typeof says === "string" ? says : JSON.stringify(says) }])];
export const line = (o) => `${JSON.stringify(o)}\n`;

// A conversation of about `items` things the phone would show: messages, replies, tool calls with results, turn ends.
export function conversation(items = 300) {
  const out = [];
  let n = 0, shown = 0;
  for (let t = 0; shown < items; t++) {
    out.push(user(n++, `Step ${t}: ${prose(t, 14)}`)); shown++;
    for (let k = 0; k < 3 && shown < items - 2; k++) {
      const tool = `toolu_fixture_${t}_${k}`;
      out.push(say(n++, `msg_${t}_${k}`, `**Part ${k + 1}.** ${prose(t + k, 60)}\n\n- ${prose(k, 8)}\n- ${prose(k + 1, 9)}`)); shown++;
      out.push(use(n++, `msg_${t}_${k}`, tool, k % 2 ? "Read" : "Bash", k % 2 ? { file_path: `/work/atlas/src/part-${t}.ts` } : { command: `npm test -- part-${t}`, description: "Run the tests" })); shown++;
      out.push(result(n++, tool, Array.from({ length: 24 }, (_, i) => `${String(i + 1).padStart(3)}  ${prose(i + t, 9)}`).join("\n")));
    }
    out.push(turn(n++, 1200 + t)); shown++;
  }
  return out;
}
