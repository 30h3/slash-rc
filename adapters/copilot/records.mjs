// A Copilot session as records for a phone (docs/harness.md): made from the session's events, one by one as they happen or all at
// once from its history. A subagent's own work stays out; its name is kept for the prompts it opens.
import { picture, unmarked } from "../../lib/harness/client.mjs";
import { MAX_TEXT, MAX_THOUGHT, clip } from "../../lib/transcript.mjs";

const MOST = 500; // records; a phone gets no more than that either
const GROW_MS = 300; // between two versions of a reply that is still being written

// A phone's message goes in under an id that starts like this. Copilot keeps it with the message, also in a session's history.
export const PHONE = "slash-rc-";

// What Copilot's own terminal shows as somebody's message. The rest was put in by a skill, a hook or an agent.
const SHOWN = /^(?:user|pr_auto|pr_auto_initial|pr_changed|(?:command|schedule|autopilot)-.*)$/;

const SEEN = /[^\s\p{C}\p{Default_Ignorable_Code_Point}]/u; // a thought without anything to see has no line in the terminal either

const words = (v) => (typeof v === "string" ? clip(v, MAX_TEXT) : "");
const args = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : v == null ? {} : { input: v }); // apply_patch gets bare text
const short = (v) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "string" ? words(x) : x)));

// A change to files as Copilot words it, without the lines that only git needs. Whole: a prompt may not leave out a line of it.
export const changes = (diff) => String(diff ?? "").split("\n").filter((l) => !/^(?:diff --git |index |copilot:)/.test(l)).join("\n").replace(/^\n+|\s+$/g, "");

// A picture that a call gave the model to look at, or that somebody added at the computer: as an entry for the record of it. Of the second
// Copilot only says which file it is.
const shot = (x) => picture(x.mimeType, x.data) || (x.type === "file" && /\.(?:png|jpe?g|webp|gif)$/i.test(x.path) ? { path: x.path } : null);

// What a call came to. Of the two forms that Copilot has of it, the one for people: a change as a diff, an answer with its
// question. It has only a file that was read as if that were a change, and an agent's report without its text.
const PLAIN = new Set(["view", "read_agent"]);
function output(name, { error, result }) {
  if (error) return words(error.message);
  const text = (!PLAIN.has(name) && words(result?.detailedContent)) || words(result?.content);
  if (/^\s*diff --git /.test(text)) return changes(text);
  const others = [...(result?.binaryResultsForLlm || []).filter((x) => !shot(x)).map((x) => `[${words(x.mimeType)}]`), ...(result?.contents || []).filter((x) => x.type === "resource_link").map((x) => words(x.uri))];
  return [text.replace(/\n?<shellId: \S+ completed with exit code (-?\d+)>\s*$/, (_, code) => (code === "0" ? "" : `\nexit code ${code}`)).trim(), ...others].filter(Boolean).join("\n");
}

export class Conversation {
  // put(record) and turn("began", "done", "failed" or "stopped") hear what is new, again() that it isn't at the end. thinks() says
  // whether the person wants to see what the model thinks.
  constructor({ put = () => {}, turn = () => {}, again = () => {}, thinks = () => true } = {}) {
    Object.assign(this, { put, turn, again, thinks, recs: new Map(), calls: new Map(), agents: new Map(), run: null, end: null, failed: false, last: 0, growing: null, thoughts: [] });
  }

  get working() { return !!this.run; }

  get records() { return [...this.recs.values()].slice(-MOST); }

  add(rec) {
    this.recs.set(rec.id, rec);
    if (this.recs.size > MOST + 100) for (const id of [...this.recs.keys()].slice(0, 100)) this.recs.delete(id);
    this.put(rec);
  }

  note(id, ts, text) { this.add({ kind: "note", id, ts, text }); }

  // What a call was made with. Its id comes from the model, and with some two agents can use the same one.
  asked(agentId, id) { return this.calls.get(`${agentId || ""} ${id}`); }

  // The agent that has a server ask something, if it isn't the main one. A server's form doesn't say, but the call is still running.
  behind(server) { return server && [...this.calls.values()].findLast((c) => c.server === server)?.agentId; }

  // Who waits for an agent: "main", the other agent that sent it, or nobody ("") if it works in the background.
  waiting(agentId) {
    const { call } = this.agents.get(agentId) || {};
    return [...this.calls.values()].includes(call) ? call.agentId || "main" : "";
  }

  // Whether an agent ends with the main one, which waits for it or for one that does.
  tied(agentId) {
    const by = this.waiting(agentId);
    return by === "main" || (!!by && this.tied(by));
  }

  // A turn goes from a person's message until nobody works on it any more. That can take several rounds of the main agent: it goes on
  // when an agent in the background is done, and in Autopilot by itself.
  begin(id, at) {
    if (this.run) return;
    this.run = { id, at, landed: false, cut: false, ending: null }; // `ending`: a phone ends it. Whether agents go on is in there
    this.failed = false;
    this.turn("began");
  }

  // The line under a turn. It doesn't say yet that Copilot is done, which goes on with the next at once.
  close(how, at = this.last) {
    const { run } = this;
    if (!run) return false;
    this.run = null;
    this.end = { kind: "turn", id: `end-${run.id}`, ts: new Date(at || run.at).toISOString(), ...(how === "stopped" ? { interrupted: true, ...(run.ending?.helpers ? { helpers: true } : {}) } : { ms: Math.max(0, at - run.at) }) };
    this.add(this.end);
    return true;
  }

  finish(how = this.run?.cut ? "stopped" : this.failed ? "failed" : "done", at) {
    if (this.close(how, at)) this.turn(how);
  }

  call(d, ts) {
    const input = args(d.arguments);
    const files = [...words(input.input).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => m[1]).join(", ");
    const summary = words(input.message) || words(input.summary) || files; // of a question, a plan, a patch
    this.add({ kind: "tool", id: d.toolCallId, ts, name: words(d.toolName), input: short(input), ...(summary ? { summary } : {}), state: "running" });
  }

  // A reply as far as it is written.
  grow(id, ts, more) {
    if (this.growing?.id !== id) this.growing = { id, ts, text: "", at: 0 };
    const g = this.growing;
    g.text += more;
    if (Date.now() - g.at >= GROW_MS) this.show(g);
  }

  show(g) {
    if (!g?.text.trim()) return;
    g.at = Date.now();
    this.add({ kind: "assistant", id: g.id, ts: g.ts, text: words(g.text) });
  }

  // What the model thinks comes in pieces, and is shown in one when it goes on to something else.
  think(id, ts, more) {
    let t = this.thoughts.find((x) => x.id === id);
    if (!t) this.thoughts.push((t = { id, ts, text: "" }));
    t.text += more;
    t.open = true;
  }

  thought() {
    for (const t of this.thoughts) {
      if (t.open) this.reveal(t);
      t.open = false;
    }
  }

  reveal({ id, ts, text }) {
    if (SEEN.test(text) && this.thinks()) this.add({ kind: "assistant", thought: true, id, ts, text: clip(text.trim(), MAX_THOUGHT) });
  }

  // A reply has its thought once more, whole, and the history has it only there.
  whole({ messageId, reasoningText }, id, ts) {
    const text = typeof reasoningText === "string" ? reasoningText : "", i = this.thoughts.findIndex((t) => t.text && text.endsWith(t.text));
    const [had] = i < 0 ? [] : this.thoughts.splice(i, 1);
    if (had?.text === text) return;
    const late = !had && this.recs.has(messageId), key = had?.id || `thought-${messageId || id}`;
    this.reveal({ id: key, ts: had?.ts || ts, text });
    if (!late || !this.recs.has(key)) return;
    // This was started while the reply was being written, and has that already. Its thought goes above it.
    const all = [...this.recs], mine = all.pop();
    all.splice(all.findIndex(([k]) => k === messageId), 0, mine);
    this.recs = new Map(all);
    this.again();
  }

  take({ type, id, timestamp: ts, agentId, data: d = {} }) {
    if (type === "subagent.started") this.agents.set(agentId, { name: words(d.agentDisplayName) || words(d.agentName), call: [...this.calls.values()].findLast((c) => c.id === d.toolCallId) });
    if (type === "tool.execution_start") this.calls.set(`${agentId || ""} ${d.toolCallId}`, { id: d.toolCallId, name: d.toolName, args: args(d.arguments), server: d.mcpServerName, agentId });
    if (type === "tool.execution_complete") this.calls.delete(`${agentId || ""} ${d.toolCallId}`);
    if (type === "abort" || /^subagent\.(?:completed|failed)$/.test(type)) for (const [key, c] of this.calls) if (c.agentId === agentId) this.calls.delete(key);
    if (type === "subagent.completed" && this.run) this.run.cut = !!d.cancelled; // Ctrl+C, when only agents work, says no more than this
    if (agentId) return;
    const at = Date.parse(ts) || Date.now();
    if (/^(?:abort$|assistant\.(?:message|tool_call|server_tool))/.test(type)) this.thought();
    switch (type) {
      case "user.message": {
        const shown = !d.source || SHOWN.test(d.source);
        if (shown && d.delivery !== "steering") this.close(); // it has waited for its turn, which follows the one before without a break
        this.begin(id, at);
        const msg = words(d.clientTurnId).startsWith(PHONE) ? d.clientTurnId.slice(PHONE.length) : "", files = d.attachments || [];
        const seen = msg ? [] : files.filter(shot), pictures = msg ? files.map((f) => f.path) : seen.map(shot); // a phone sends nothing else along
        const text = unmarked(words(d.content), seen.map((f) => `[image: ${f.displayName}]`)) || (files.length && !pictures.length ? `(${files.length} attached)` : "");
        if (shown && (text || pictures.length)) this.add({ kind: "user", id: d.messageId || id, ts, text, ...(pictures.length ? { pictures } : {}), via: msg ? "phone" : "terminal", ...(msg ? { msg } : {}) });
        break;
      }
      case "assistant.turn_start":
        this.begin(id, at);
        this.run.cut = false;
        this.thoughts = [];
        break;
      case "assistant.turn_retry": // the connection broke, and all of the reply comes again
        this.thoughts = [];
        break;
      case "assistant.reasoning_delta":
        this.think(d.reasoningId, ts, words(d.deltaContent));
        break;
      case "assistant.message_delta":
        this.grow(d.messageId, ts, words(d.deltaContent));
        break;
      case "assistant.message":
        if (this.growing?.id === d.messageId) this.growing = null;
        this.failed = false;
        if (this.run) this.run.cut = false;
        this.whole(d, id, ts);
        if (words(d.content).trim()) this.add({ kind: "assistant", id: d.messageId || id, ts, text: words(d.content) });
        break;
      case "tool.user_requested": // typed at the computer with a "!" in front: a command, not a message
        this.add({ kind: "user", id: `typed-${d.toolCallId}`, ts, text: `!${words(d.arguments?.command)}`, via: "terminal", command: true });
        this.call(d, ts);
        break;
      case "tool.execution_start":
        this.begin(id, at);
        if (d.toolName !== "task_complete") this.call(d, ts);
        break;
      case "tool.execution_complete": {
        const rec = this.recs.get(d.toolCallId), pictures = (d.result?.binaryResultsForLlm || []).map(shot).filter(Boolean);
        if (rec) this.add({ ...rec, state: d.success && !d.shellExecution?.exitCode ? "done" : "error", out: output(rec.name, d), ...(pictures.length ? { pictures } : {}) });
        break;
      }
      case "session.error":
        this.failed = true;
        this.note(id, ts, words(d.message) || "Copilot had an error.");
        break;
      case "abort":
        this.show(this.growing);
        this.growing = null;
        for (const rec of [...this.recs.values()]) if (rec.state === "running") this.add({ ...rec, state: "stopped" });
        this.finish("stopped", at);
        break;
      case "session.task_complete": // Autopilot's last word, if its own reviewer agrees
        if (words(d.summary).trim()) this.add({ kind: "assistant", id, ts, text: words(d.summary) });
        if (d.success === false && d.reason) this.note(`${id}-why`, ts, `Not accepted as complete: ${words(d.reason)}`);
        break;
      case "session.autopilot_stopped":
        if (this.run) this.run.landed = true;
        break;
      case "session.idle": // nobody works any more, while "assistant.idle" is only about the main agent. Its "aborted" can be about a turn before this one
        if (d.mode !== "autopilot" || this.run?.landed) this.finish();
        break;
      case "session.warning":
        if (/^autopilot/.test(d.warningType)) this.note(id, ts, words(d.message));
        break;
      case "session.compaction_complete":
        if (d.success) this.note(id, ts, "Copilot summarized the conversation so far, to make room.");
        break;
      case "session.info":
        if (d.infoType === "model_retry") this.note(`retry-${this.run?.id}`, ts, words(d.message)); // one line, however often it tries
        if (d.infoType === "fork") this.note(id, ts, `${words(d.message)} The terminal is in the new one now. This phone stays with this one, which goes on.`);
        break;
    }
    if (/^(?:assistant|tool)\./.test(type)) this.last = at;
  }
}
