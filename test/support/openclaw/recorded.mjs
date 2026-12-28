// Messages as OpenClaw 2026.12.21 keeps them, taken from recordings of a real one with a scripted model. Names and ids are invented, and
// what nobody here reads is left out.
import crypto from "node:crypto";

const message = (role, content, about, more) => ({ role, content, timestamp: Date.now(), ...more, __openclaw: { id: crypto.randomUUID(), recordTimestampMs: Date.now(), ...about } });
const text = (t) => [{ type: "text", text: t }];
const TERMINAL = { clients: [{ id: "openclaw-tui", mode: "ui", displayName: "openclaw-tui" }] };

// What a person wrote. `into`: the run that it has joined. `media`: what went along.
export const typed = (what, run, into, media = []) => message("user", what, { senderIsOwner: true, senderId: "gateway-owner", senderName: "Ada", transport: TERMINAL, idempotencyKey: `${run}:user`, ...(into ? { steerTargetRunId: into } : {}), ...(media.length ? { media } : {}) },
  { idempotencyKey: `${run}:user`, provenance: { kind: "external_user" } });
// A file that went along, as OpenClaw writes down where its copy is.
export const file = (fileName, contentType = "image/png") => ({ url: `media://inbound/${fileName.replace(/\.\w+$/, "").replaceAll(" ", "_")}---${crypto.randomUUID()}${/\.\w+$/.exec(fileName)[0]}`, contentType, kind: contentType.split("/")[0], fileName, sizeBytes: 700, width: 8, height: 8 });
export const fromChat = (what, name = "Ada", owner = false) => message("user", what, { senderIsOwner: owner, senderId: "4242", senderName: name, transport: { channel: "telegram", messageId: "2" }, idempotencyKey: "channel-user:v1:e34890" },
  { idempotencyKey: "channel-user:v1:e34890", provenance: { kind: "external_user" } });
export const fromPeer = (what, run) => message("assistant", what, { senderIsOwner: false, idempotencyKey: `${run}:user` },
  { idempotencyKey: `${run}:user`, provenance: { kind: "inter_session", sourceTool: "sessions_send" }, senderLabel: "Forwarded from main" });

export const said = (what, run) => message("assistant", text(what), { runId: run }, { model: "some-model", stopReason: "stop" });
export const called = (run, ...calls) => message("assistant", calls.map(([id, name, args]) => ({ type: "toolCall", id, name, arguments: args })), { runId: run }, { model: "some-model", stopReason: "toolUse" });
// What it thought before that stands in the same message, and in the history whether somebody gets to see it or not. For what the provider
// has sealed, OpenClaw has words of its own; what came without any stays empty.
export const thinking = (m, ...thoughts) => ({ ...m, content: [...thoughts.map((t) => (typeof t === "string" ? { type: "thinking", thinking: t } : t)), ...m.content] });
export const SEALED = { type: "thinking", thinking: "[Reasoning redacted]", redacted: true };
export const result = (run, toolCallId, what, isError = false) => message("toolResult", text(what), { runId: run }, { toolCallId, toolName: "exec", isError });

// A command of OpenClaw's own, and what it answered. A line that somebody put into the conversation looks like that, but has no run.
export const command = (what, run) => message("user", text(what), { ...typed("", run).__openclaw, contextFreeCommand: true }, { idempotencyKey: `${run}:user`, excludeFromContext: true });
export const answered = (what, run) => message("assistant", text(what), run ? { runId: run, idempotencyKey: run } : {}, { model: "gateway-injected", stopReason: "stop", ...(run ? { idempotencyKey: run } : {}) });

// How a run can end: a reply that was cut off, no reply at all, and what a subagent reports, which begins a run of its own.
export const cutOff = (what, run) => message("assistant", text(what), { runId: run, idempotencyKey: `${run}:assistant` }, { model: "gateway-injected", stopReason: "stop", idempotencyKey: `${run}:assistant`, openclawAbort: { aborted: true, origin: "rpc", runId: run } });
export const broke = (what, run) => message("custom", what, { runId: run }, { customType: "run-failed-before-reply", display: true, openclawRunError: { runId: run, summary: what } });
export const reportOf = (child) => `announce:v1:${child}:72e9ba17`;
export const reported = (child, label, outcome) => message("assistant", [{ type: "subagent_completion" }], { runId: reportOf(child) }, { phase: "commentary", runId: reportOf(child), subagentCompletions: [{ runId: "72e9ba17", sessionKey: child, label, ...(outcome ? { outcome } : {}) }] });
export const compacted = () => message("system", text("Compaction"), { kind: "compaction", tokensBefore: 824, tokensAfter: 312 });

// What exec says when a message comes in while its command runs.
export const STILL = "Command still running (session mellow-daisy:c682dc4d2249, pid 4711), times out in 29m58s. Its exit wakes this conversation with the result, silent success included.";

// ---- what it asks: [presentation, request], as they are in its events and in its lists

export const exec = (cmd, { run = "r1", call = "c1", session = "agent:main:main", ...more } = {}) => [
  { kind: "exec", commandText: cmd, commandPreview: null, warningText: null, host: "gateway", nodeId: null, agentId: "main", allowedDecisions: ["allow-once", "allow-always", "deny"] },
  { command: cmd, cwd: "/work/atlas", nodeId: null, host: "gateway", security: "allowlist", ask: "on-miss", warningText: null, scope: null, commandAnalysis: { commandCount: 1, nestedCommandCount: 0, riskKinds: [], warningLines: [] },
    allowedDecisions: ["allow-once", "allow-always", "deny"], agentId: "main", resolvedPath: "/bin/ls", sessionKey: session, runId: run, toolCallId: call, turnSourceChannel: "webchat", ...more },
];
export const plugin = (toolName, { run = "r1", call = "c1", session = "agent:main:main", ...more } = {}) => {
  const about = { title: "Write a file", description: "Writes notes.txt", severity: "warning", pluginId: "gatekeeper", toolName, agentId: "main", allowedDecisions: ["allow-once", "allow-always", "deny"], ...more };
  return [{ kind: "plugin", ...about }, { ...about, scope: null, detail: null, toolCallId: call, sessionKey: session, runId: run }];
};
export const COLOR = { questionId: "color", header: "Color", question: "Which color do you want?", options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "Cool" }], isOther: true };
