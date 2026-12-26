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
export const use = (n, id, tool, name, input) => ({ type: "assistant", uuid: uuid(n), timestamp: at(n), message: { id, role: "assistant", model: "fixture-model", content: [{ type: "tool_use", id: tool, name, input }] } });
export const result = (n, tool, content, isError = false) => ({ type: "user", uuid: uuid(n), timestamp: at(n), message: { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content, ...(isError ? { is_error: true } : {}) }] } });
export const turn = (n, ms = 1200) => ({ type: "system", subtype: "turn_duration", uuid: uuid(n), timestamp: at(n), durationMs: ms });
// The same with the ids by which Claude Code's hooks name them as well, as versions from 2.1.248 on write them.
export const prompt = (n, id, text, more = {}) => ({ ...user(n, text), promptId: id, promptSource: "typed", origin: { kind: "human" }, ...more });
export const stopped = (n, id) => ({ ...user(n, "[Request interrupted by user]"), promptId: id });
export const goOn = (n, id, text) => ({ ...user(n, `Stop hook feedback:\n${text}`), promptId: id, isMeta: true });
export const apiError = (n, id) => ({ ...say(n, id, "API Error: 529 Overloaded"), isApiErrorMessage: true });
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
