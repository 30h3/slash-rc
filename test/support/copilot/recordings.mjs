// What Copilot CLI 1.0.129 sent to an extension, shortened by hand: ids, times, paths and addresses are made up, and what the
// adapter doesn't look at is mostly left out.
import { jpegHead, png } from "../pictures.mjs";

let n = 0;
const ev = (type, data = {}, more = {}) => ({ type, data, id: `event-${++n}`, timestamp: new Date(Date.UTC(2026, 11, 26, 10, 0, n)).toISOString(), ...more });

// The rest is only told while it happens, and isn't in the session's history.
const KEPT = /^(?:user\.message|system\.|assistant\.(?:turn_|message$)|tool\.(?:execution_|user_)|permission\.|session\.(?:error|info|warning|compaction|task_complete)|subagent\.|abort)/;
export const kept = (events) => events.filter((e) => KEPT.test(e.type) && !e.ephemeral);

const file = "/work/atlas/README.md";
const diff = `\ndiff --git a${file} b${file}\nindex 0000000..0000000 100644\n--- a${file}\n+++ b${file}\n`;
const shell = (command, more = {}) => ({ kind: "shell", fullCommandText: command, shellType: "bash", intention: "Run what was asked", commandSegments: [{ identifier: command.split(" ")[0], fullCommandText: command, workingDirectory: "/work/atlas" }], canOfferSessionApproval: true, ...more });
const edit = {
  kind: "write", toolCallId: "call_3", intention: "Edit file", fileName: file, canOfferSessionApproval: true,
  diff: `${diff}@@ -1,4 +1,4 @@\n # Atlas\n \n-Maps of the world.\n+Charts of the world.\n \n`, newFileContents: "# Atlas\n\nCharts of the world.\n",
  fileEdits: [{ before: { path: file, content: "# Atlas\n\nMaps of the world.\n" }, after: { path: file, content: "# Atlas\n\nCharts of the world.\n" } }],
};

// A prompt typed at the computer: a reply with a call in it, a command that fails, a change that is allowed there, a last reply.
export const turn = [
  ev("pending_messages.modified"),
  ev("user.message", { content: "Say charts instead of maps", messageId: "m1", clientTurnId: "f72e08cc", delivery: "idle", turnId: "0" }),
  ev("system.message", { role: "system", content: "You are the GitHub Copilot CLI, a terminal assistant built by GitHub." }),
  ev("assistant.turn_start", { turnId: "0" }),
  ev("assistant.message_start", { messageId: "m2" }),
  ev("assistant.message_delta", { messageId: "m2", deltaContent: "I will " }),
  ev("assistant.message_delta", { messageId: "m2", deltaContent: "look at it." }),
  ev("assistant.message", { messageId: "m2", content: "I will look at it.", toolRequests: [{ toolCallId: "call_1", name: "view", arguments: { path: file }, type: "function" }], turnId: "0" }),
  ev("tool.execution_start", { toolCallId: "call_1", toolName: "view", arguments: { path: file }, turnId: "0", toolTitle: "Viewing file" }),
  ev("tool.execution_complete", { toolCallId: "call_1", turnId: "0", success: true, result: { content: "# Atlas\n\nMaps of the world.\n", detailedContent: `${diff}@@ -1,4 +1,4 @@\n # Atlas\n \n Maps of the world.\n \n` } }),
  ev("assistant.turn_end", { turnId: "0" }),
  ev("assistant.turn_start", { turnId: "1" }),
  ev("assistant.message", { messageId: "m3", content: "", toolRequests: [{ toolCallId: "call_2", name: "bash", arguments: { command: "ls /nothing-here", description: "Look there" }, type: "function" }], turnId: "1" }),
  ev("tool.execution_start", { toolCallId: "call_2", toolName: "bash", arguments: { command: "ls /nothing-here", description: "Look there" }, turnId: "1", toolTitle: "Running command" }),
  ev("tool.shell_output", { toolCallId: "call_2", stream: "stderr", text: "ls: /nothing-here: No such file or directory\n", sequence: 0 }),
  ev("tool.execution_complete", { toolCallId: "call_2", turnId: "1", shellExecution: { exitCode: 1 }, success: true, result: { content: "ls: /nothing-here: No such file or directory\n<shellId: 1 completed with exit code 1>" } }),
  ev("assistant.turn_end", { turnId: "1" }),
  ev("assistant.turn_start", { turnId: "2" }),
  ev("tool.execution_start", { toolCallId: "call_3", toolName: "edit", arguments: { path: file, old_str: "Maps", new_str: "Charts" }, turnId: "2", toolTitle: "Editing file" }),
  ev("permission.requested", { requestId: "r1", permissionRequest: edit, promptRequest: edit }),
  ev("permission.completed", { requestId: "r1", toolCallId: "call_3", result: { kind: "approved" }, decisionSource: "human_response" }),
  ev("tool.execution_complete", { toolCallId: "call_3", turnId: "2", success: true, result: { content: `File ${file} updated with changes.`, detailedContent: edit.diff } }),
  ev("assistant.turn_end", { turnId: "2" }),
  ev("assistant.turn_start", { turnId: "3" }),
  ev("assistant.message", { messageId: "m4", content: "Done: it says charts now.", toolRequests: [], turnId: "3" }),
  ev("assistant.turn_end", { turnId: "3" }),
  ev("assistant.idle"),
  ev("session.idle", { mode: "interactive" }),
];

// One message from a phone while a command runs, and one while a reply is being written, which waits until that is over.
export const busy = [
  ev("user.message", { content: "Run the tests", messageId: "m5", clientTurnId: "4e11fb47", delivery: "idle", turnId: "0" }),
  ev("assistant.turn_start", { turnId: "0" }),
  ev("tool.execution_start", { toolCallId: "call_4", toolName: "bash", arguments: { command: "npm test", description: "Run the tests" }, turnId: "0" }),
  ev("tool.execution_complete", { toolCallId: "call_4", turnId: "0", success: true, result: { content: "<command with shellId: 0 moved to background for a new user message. It is still running.>" } }),
  ev("assistant.turn_end", { turnId: "0" }),
  ev("user.message", { content: "And the README?", messageId: "m6", clientTurnId: "slash-rc-msg-1", delivery: "steering", turnId: "1" }),
  ev("assistant.turn_start", { turnId: "1" }),
  ev("assistant.message", { messageId: "m7", content: "That too.", toolRequests: [], turnId: "1" }),
  ev("assistant.turn_end", { turnId: "1" }),
  ev("user.message", { content: "Thanks", messageId: "m8", clientTurnId: "slash-rc-msg-2", delivery: "queued", turnId: "0" }),
  ev("assistant.turn_start", { turnId: "0" }),
  ev("assistant.message", { messageId: "m9", content: "You're welcome.", toolRequests: [], turnId: "0" }),
  ev("assistant.turn_end", { turnId: "0" }),
  ev("assistant.idle"),
  // The command in the background is done, which wakes Copilot up without anybody's message.
  ev("system.notification", { content: "<system_notification>\nShell command \"Run the tests\" (shellId: 0) has completed successfully.\n</system_notification>", kind: { type: "shell_completed" } }),
  ev("assistant.message", { messageId: "m10", content: "", toolRequests: [{ toolCallId: "call_8", name: "read_bash", arguments: { shellId: "0", delay: 0 }, type: "function" }] }),
  ev("tool.execution_start", { toolCallId: "call_8", toolName: "read_bash", arguments: { shellId: "0", delay: 0 } }),
  ev("tool.execution_complete", { toolCallId: "call_8", success: true, result: { content: "28 passed\n<shellId: 0 completed with exit code 0>" } }),
  ev("assistant.turn_start", { turnId: "0" }),
  ev("assistant.message", { messageId: "m17", content: "The tests pass.", toolRequests: [], turnId: "0" }),
  ev("assistant.turn_end", { turnId: "0" }),
  ev("assistant.idle"),
  ev("session.idle", { mode: "interactive" }),
];

// Stopped while a reply is being written and a command runs.
export const stopped = [
  ev("user.message", { content: "Count to a hundred", messageId: "m11", clientTurnId: "d764130e", delivery: "idle", turnId: "0" }),
  ev("assistant.turn_start", { turnId: "0" }),
  ev("tool.execution_start", { toolCallId: "call_5", toolName: "bash", arguments: { command: "sleep 20", description: "Wait" }, turnId: "0" }),
  ev("assistant.message_start", { messageId: "m12" }),
  ev("assistant.message_delta", { messageId: "m12", deltaContent: "One, two, " }),
  ev("assistant.message_delta", { messageId: "m12", deltaContent: "three" }),
  ev("abort", { reason: "user_initiated" }),
  ev("session.info", { infoType: "cancellation", message: "Operation cancelled by user" }),
  ev("assistant.turn_end", { turnId: "0" }),
  ev("assistant.idle", { aborted: true }),
  ev("session.idle", { aborted: true, mode: "interactive" }),
];

// What the model thinks: in pieces, then with the reply it belongs to, and once more by itself. The history has only the second of these.
const pieces = (reasoningId, ...all) => all.map((deltaContent) => ev("assistant.reasoning_delta", { reasoningId, deltaContent }, { ephemeral: true }));
const grows = (messageId, ...all) => [ev("assistant.message_start", { messageId }, { ephemeral: true }), ...all.map((deltaContent) => ev("assistant.message_delta", { messageId, deltaContent }, { ephemeral: true }))];
const reply = (messageId, reasoningId, reasoningText, more) => [
  ev("assistant.message", { messageId, content: "", toolRequests: [], ...(reasoningText == null ? {} : { reasoningText }), reasoningOpaque: "c2VhbGVk", ...more }),
  ...(reasoningText == null ? [] : [ev("assistant.reasoning", { reasoningId, content: reasoningText }, { ephemeral: true })]),
];
const runs = (toolCallId, command) => [
  ev("tool.execution_start", { toolCallId, toolName: "bash", arguments: { command, description: "Run it" }, turnId: "0" }),
  ev("tool.execution_complete", { toolCallId, turnId: "0", success: true, shellExecution: { exitCode: 0 }, result: { content: `fine\n<shellId: 0 completed with exit code 0>` } }),
];
const writes = (toolCallId) => ev("assistant.tool_call_delta", { toolCallId, toolName: "bash", toolType: "function", inputDelta: '{"command":"npm test"}' }, { ephemeral: true });
const asked = (messageId, content) => [ev("user.message", { content, messageId, delivery: "idle", turnId: "0" }), ev("assistant.turn_start", { turnId: "0" })];
const rests = () => [ev("assistant.turn_end", { turnId: "0" }), ev("assistant.idle"), ev("session.idle", { mode: "interactive" })];
const LOOK = "**Looking at the tests**\n\nI run them first.", ALL = "**Which ones**\n\nAll of them.", READ = "**Reading the log**";
export const thinking = {
  // From OpenAI: two thoughts in one request, which Copilot makes two replies of. The next step comes with a sealed one, and the last with an empty one.
  openai: [
    ...asked("m60", "Are the tests fine?"),
    ...pieces("th-1", "**Looking at ", "the tests**\n\nI run ", "them first."), ...grows("m61", "I'll run ", "them."),
    ...pieces("th-2", "\n\n", "**Which ones**\n\nAll of them."), writes("call_60"),
    ...reply("m61", "th-1", LOOK, { content: "I'll run them.", reasoningBlocks: { provider: "openai-responses", blocks: [{ type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: LOOK }], encrypted_content: "c2VhbGVk" }] } }),
    ...reply("m62", "th-2", `\n\n${ALL}`, { toolRequests: [{ toolCallId: "call_60", name: "bash" }] }),
    ...runs("call_60", "npm test"), ev("assistant.turn_end", { turnId: "0" }), ev("assistant.turn_start", { turnId: "1" }),
    writes("call_61"), ...reply("m63", "rs_2", null, { toolRequests: [{ toolCallId: "call_61", name: "bash" }], reasoningBlocks: { provider: "openai-responses", blocks: [{ type: "reasoning", id: "rs_2", summary: [], encrypted_content: "c2VhbGVk" }] } }),
    ...runs("call_61", "npm run lint"), ev("assistant.turn_end", { turnId: "1" }), ev("assistant.turn_start", { turnId: "2" }),
    ...grows("m64", "They are."), ...reply("m64", "rs_3", "", { content: "They are." }), ...rests(),
  ],
  // From others both are one, above the reply.
  others: [
    ...asked("m65", "And now?"),
    ...pieces("th-3", "**Looking at ", "the tests**\n\nI run them first."), ...grows("m66", "Once more."), ...pieces("th-3", ALL), writes("call_62"),
    ...reply("m66", "th-3", LOOK + ALL, { content: "Once more.", toolRequests: [{ toolCallId: "call_62", name: "bash" }] }), ...runs("call_62", "npm test"), ...rests(),
  ],
  broken: [
    ...asked("m67", "Read the log"),
    ...pieces("th-4", "**Reading "), ev("model.call_failure", { transportErrorKind: "connection_reset" }, { ephemeral: true }),
    ev("assistant.turn_retry", { turnId: "0", reason: "streaming_error" }, { ephemeral: true }), ev("session.info", { infoType: "model_retry", message: "Response was interrupted due to a server error. Retrying..." }, { ephemeral: true }),
    ...pieces("th-5", "**Reading ", "the log**"), ...grows("m68", "It is empty."), ...reply("m68", "th-5", READ, { content: "It is empty." }), ...rests(),
  ],
  only: [...asked("m69", "Think about it"), ...pieces("th-6", READ), ...reply("m70", "th-6", READ), ...rests()],
  stopped: [...asked("m71", "Think for long"), ...pieces("th-7", "**Slowly**\n\none ", "two "), ev("abort", { reason: "user_initiated" }), ev("assistant.idle", { aborted: true }), ev("session.idle", { aborted: true, mode: "interactive" })],
};

// How a turn ends early: after something in it was refused without a word, or when the main agent was interrupted.
const over = (reason, more) => [
  ev("assistant.turn_end", { turnId: "0" }),
  ev("abort", { reason }),
  ev("session.info", { infoType: "cancellation", message: "Operation cancelled by user" }, { ephemeral: true }),
  ev("assistant.idle", more),
];
export const ended = { refused: () => over("user_initiated"), interrupted: () => [ev("agent.interrupted", { activity: "tool_call", turn: 0 }, { ephemeral: true }), ...over("user_abort", { aborted: true })] };

// What became of a prompt (its request, as an event): allowed, refused, or fallen with another one that was refused or with the turn.
const FELL = { refused: "This tool call was not run because the user rejected another tool call in the same batch.", interrupted: "Session interrupted" };
export function settled({ type, agentId, data: { requestId, promptRequest } }, how) {
  const by = agentId ? { agentId } : {}, toolCallId = promptRequest?.toolCallId;
  if (type === "elicitation.requested") return [ev("elicitation.completed", { requestId, action: how === "allowed" ? "accept" : "cancel" }, by)];
  if (type === "exit_plan_mode.requested") return [ev("exit_plan_mode.completed", { requestId, approved: how === "allowed" }, by)];
  const result = how === "allowed" ? { kind: "approved" } : how === "denied" ? { kind: "denied-interactively-by-user" } : { kind: "cancelled", reason: FELL[how] };
  return [
    ev("permission.completed", { requestId, toolCallId, result }, by),
    ...(how === "allowed" ? [] : [ev("tool.execution_complete", { toolCallId, turnId: "0", success: false, error: { message: how === "denied" ? "The user rejected this tool call." : result.reason, code: "rejected" } }, by)]),
  ];
}

// The model can't be reached. Copilot tries again a few times first.
const refused = () => ev("session.info", { infoType: "model_retry", message: "Connection to the API or proxy was refused (ECONNREFUSED). Retrying..." }, { ephemeral: true });
export const unreachable = [
  ev("user.message", { content: "Hello?", messageId: "m18", clientTurnId: "0b1c", delivery: "idle", turnId: "0" }),
  ev("assistant.turn_start", { turnId: "0" }),
  ev("assistant.turn_retry", { turnId: "0", reason: "connection_refused" }), refused(),
  ev("assistant.turn_retry", { turnId: "0", reason: "connection_refused" }), refused(),
  ev("assistant.turn_end", { turnId: "0" }),
  ev("session.error", { turnId: "0", errorType: "query", message: "Could not connect to local model provider at http://192.0.2.1/v1." }),
  ev("assistant.idle"),
  ev("session.idle", { mode: "interactive" }),
];

// Two agents that work in the background. The main one has nothing to do meanwhile, goes on when the first is done, and again when
// the second is.
const sent = (n, mode = "background", by = {}) => [
  ev("tool.execution_start", { toolCallId: `call_4${n}`, toolName: "task", arguments: { agent_type: "general-purpose", name: `agent ${n}`, description: "Look around", mode, prompt: "Look around" }, turnId: "0" }, by),
  ev("subagent.started", { toolCallId: `call_4${n}`, agentName: "general-purpose", agentDisplayName: `agent ${n}`, executionMode: mode }, { agentId: `agent-4${n}` }),
  ...(mode === "sync" ? [] : [ev("tool.execution_complete", { toolCallId: `call_4${n}`, turnId: "0", success: true, result: { content: `Agent started in background with agent_id: agent-4${n}.` } })]),
];
const back = (n, text, ...end) => [
  ev("assistant.message", { messageId: `m2${n}`, content: "I looked around.", toolRequests: [], turnId: "1" }, { agentId: `agent-4${n}` }),
  ev("assistant.turn_end", { turnId: "1" }, { agentId: `agent-4${n}` }),
  ev("subagent.completed", { toolCallId: `call_4${n}`, agentName: "general-purpose", agentDisplayName: `agent ${n}` }, { agentId: `agent-4${n}` }),
  ev("system.notification", { content: `<system_notification>\nAgent "agent ${n}" (general-purpose) has finished processing and is now idle.\n</system_notification>`, kind: { type: "agent_idle", agentId: `agent-4${n}` } }),
  ev("tool.execution_start", { toolCallId: `call_5${n}`, toolName: "read_agent", arguments: { agent_id: `agent-4${n}`, since_turn: 0 } }),
  ev("tool.execution_complete", { toolCallId: `call_5${n}`, success: true, result: { content: `Agent is idle (waiting for messages). agent_id: agent-4${n}` } }),
  ev("assistant.turn_start", { turnId: "0" }),
  ev("assistant.message", { messageId: `m3${n}`, content: text, toolRequests: [], turnId: "0" }),
  ev("assistant.turn_end", { turnId: "0" }),
  ev("assistant.idle"),
  ...end,
];
export const helpers = {
  off: [
    ev("user.message", { content: "Have two of them look around", messageId: "m19", delivery: "idle", turnId: "0" }),
    ev("assistant.turn_start", { turnId: "0" }), ...sent(1), ...sent(2), ev("assistant.turn_end", { turnId: "0" }),
    ev("assistant.turn_start", { turnId: "1" }),
    ev("assistant.message", { messageId: "m20", content: "Both work on it.", toolRequests: [], turnId: "1" }),
    ev("assistant.turn_end", { turnId: "1" }),
    ev("assistant.idle"),
  ],
  one: back(1, "One is back."),
  two: back(2, "And the other.", ev("session.idle", { mode: "interactive" })),
  // The first works in the background, the second is one that the main agent waits for.
  both: [ev("user.message", { content: "Have two of them look around", messageId: "m21", delivery: "idle", turnId: "0" }), ev("assistant.turn_start", { turnId: "0" }), ...sent(1), ...sent(2, "sync")],
  // The main agent waits for the first, and that one for the third.
  chain: [ev("user.message", { content: "Have somebody look around", messageId: "m22", delivery: "idle", turnId: "0" }), ev("assistant.turn_start", { turnId: "0" }), ...sent(1, "sync"), ...sent(3, "sync", { agentId: "agent-41" })],
  // The first is back after the turn that sent it off was stopped. "aborted" is about that one, and not about this.
  late: back(1, "It had looked around.", ev("session.idle", { aborted: true, mode: "interactive" })),
  // Ctrl+C in the terminal, while only they work.
  cut: [
    ev("abort", { reason: "remote_command" }, { agentId: "agent-42" }),
    ...[1, 2].map((n) => ev("subagent.completed", { toolCallId: `call_4${n}`, agentName: "general-purpose", agentDisplayName: `agent ${n}`, cancelled: true }, { agentId: `agent-4${n}` })),
    ev("session.idle", { mode: "interactive" }),
  ],
};

// In Autopilot, Copilot goes on by itself until the task is complete, or until it gets nowhere.
const step = (n, ...more) => [
  ev("assistant.turn_start", { turnId: "0" }),
  ev("assistant.message", { messageId: `m4${n}`, content: more.length ? "" : `Step ${n}.`, toolRequests: [], turnId: "0" }),
  ...more,
  ev("assistant.turn_end", { turnId: "0" }),
];
const next = (n) => [
  ev("assistant.idle"),
  ev("user.message", { content: "", source: "autopilot", messageId: `m5${n}`, clientTurnId: "7a5c", isAutopilotContinuation: true, delivery: "idle", turnId: "0" }),
];
const landed = (reason) => ev("session.autopilot_stopped", { reason, requestId: "m50" });
const fly = (text) => ev("user.message", { content: text, messageId: "m50", clientTurnId: "7a5c", delivery: "idle", turnId: "0" });
export const autopilot = {
  complete: [
    fly("Do all of it"), ...step(1), ...next(1), ...step(2), ...next(2),
    ...step(3,
      ev("tool.execution_start", { toolCallId: "call_60", toolName: "task_complete", arguments: { summary: "All of it is **done**." }, turnId: "0" }),
      ev("tool.execution_complete", { toolCallId: "call_60", turnId: "0", success: true, result: { content: "✓ Task marked as complete" } }),
      ev("session.task_complete", { summary: "All of it is **done**.", success: true })),
    landed("task_complete"), ev("assistant.idle"), ev("session.idle", { mode: "autopilot" }),
  ],
  nowhere: [
    fly("Do all of it"), ...step(1), ...next(1), ...step(2),
    ev("assistant.idle"),
    ev("session.warning", { warningType: "autopilot_no_progress", message: "Autopilot stopped after repeated turns without successful tool progress." }),
    landed("no_progress"), ev("session.idle", { mode: "autopilot" }),
  ],
};

// A subagent, with a prompt of its own.
const agentId = "agent-1";
export const agent = [
  ev("user.message", { content: "Have somebody look around", messageId: "m13", delivery: "idle", turnId: "0" }),
  ev("assistant.turn_start", { turnId: "0" }),
  ev("tool.execution_start", { toolCallId: "call_6", toolName: "task", arguments: { agent_type: "general-purpose", name: "looker", description: "Look around", mode: "background", prompt: "Look around" }, turnId: "0" }),
  ev("subagent.started", { toolCallId: "call_6", agentName: "general-purpose", agentDisplayName: "looker", agentDescription: "Look around", executionMode: "background" }, { agentId }),
  ev("tool.execution_complete", { toolCallId: "call_6", turnId: "0", success: true, result: { content: "Agent started in background with agent_id: agent-1.", detailedContent: "Prompt to general-purpose agent (agent-1):\nLook around" } }),
  ev("assistant.message", { messageId: "m14", content: "It works on it.", toolRequests: [], turnId: "1" }),
  ev("assistant.idle"),
  ev("user.message", { content: "Look around", messageId: "m15", source: "agent-agent-0", turnId: "0" }, { agentId }),
  ev("assistant.message", { messageId: "m16", content: "I look around.", toolRequests: [], turnId: "0" }, { agentId }),
  ev("tool.execution_start", { toolCallId: "call_7", toolName: "bash", arguments: { command: "touch seen.txt", description: "Leave a trace" }, turnId: "0" }, { agentId }),
  ev("permission.requested", { requestId: "r2", permissionRequest: shell("touch seen.txt", { toolCallId: "call_7" }), promptRequest: { kind: "commands", fullCommandText: "touch seen.txt", intention: "Leave a trace", commandIdentifiers: ["touch"], canOfferSessionApproval: true, toolCallId: "call_7" } }, { agentId }),
];

// Permission prompts, one of each kind.
const prompt = (requestId, permissionRequest, promptRequest, more) => ({ requestId, permissionRequest, promptRequest, ...more });
// A file that Copilot's sandbox denies. Before that is allowed, Copilot can't read it either: then the request has no diff.
const shut = "/work/atlas/closed/a.txt", outside = { requestSandboxBypass: true, requestSandboxBypassReason: `\`${shut}\` is a sandbox denied path.` };
const denied = (n, request) => prompt(`r${n}`, { ...request, toolCallId: `call_${n}` }, { ...request, toolCallId: `call_${n}` });
export const prompts = {
  command: prompt("r10", shell("mkdir maps && touch maps/a", { toolCallId: "call_10" }), { kind: "commands", fullCommandText: "mkdir maps && touch maps/a", intention: "Make a place for them", commandIdentifiers: ["mkdir", "touch"], canOfferSessionApproval: true, toolCallId: "call_10" }),
  redirect: prompt("r11", shell("echo more >> a.txt", { toolCallId: "call_11" }), { kind: "commands", fullCommandText: "echo more >> a.txt", intention: "Add a line", commandIdentifiers: [], canOfferSessionApproval: false, toolCallId: "call_11" }),
  url: prompt("r12", { ...shell("curl -sS http://192.0.2.1/x", { toolCallId: "call_12" }), kind: "url", url: "http://192.0.2.1/x" }, { kind: "url", url: "http://192.0.2.1/x", intention: "Fetch it", toolCallId: "call_12" }),
  read: prompt("r13", { kind: "read", toolCallId: "call_13", intention: "Read file: /work/other/a.txt", path: "/work/other/a.txt" }, { kind: "path", accessKind: "read", paths: ["/work/other/a.txt"], readOnlyDirectories: ["/work/other"], toolCallId: "call_13" }),
  path: prompt("r14", shell("cat /work/other/a.txt", { toolCallId: "call_14" }), { kind: "path", accessKind: "shell", paths: ["/work/other/a.txt"], fullCommandText: "cat /work/other/a.txt", intention: "Read it", toolCallId: "call_14" }),
  mcp: prompt("r15", { kind: "mcp", toolCallId: "call_15", serverName: "tickets", toolName: "tickets-create_ticket", toolTitle: "Create ticket", args: { title: "A", urgent: true }, readOnly: false }, { kind: "mcp", serverName: "tickets", toolName: "create_ticket", toolTitle: "Create ticket", args: { title: "A", urgent: true }, toolCallId: "call_15" }),
  hook: prompt("r16", { kind: "hook", toolCallId: "call_16", toolName: "bash", toolArgs: { command: "npm publish", description: "Publish it" }, hookMessage: "The policy wants you to look at this", workingDirectory: "/work/atlas" }, { kind: "hook", toolCallId: "call_16", toolName: "bash", toolArgs: { command: "npm publish", description: "Publish it" }, hookMessage: "The policy wants you to look at this", workingDirectory: "/work/atlas" }),
  create: prompt("r17", { kind: "write" }, { kind: "write", toolCallId: "call_17", intention: "Create file", fileName: "/work/atlas/new.md", diff: "\ndiff --git a/work/atlas/new.md b/work/atlas/new.md\ncreate file mode 100644\nindex 0000000..0000000\n--- a/dev/null\n+++ b/work/atlas/new.md\n@@ -1,0 +1,1 @@\n+# New\n", newFileContents: "# New\n", fileEdits: [{ after: { path: "/work/atlas/new.md", content: "# New\n" } }], canOfferSessionApproval: true }),
  edit: prompt("r18", { ...edit, toolCallId: "call_18" }, { ...edit, toolCallId: "call_18" }),
  move: prompt("r19", { kind: "write" }, { kind: "write", toolCallId: "call_19", intention: "Move and update file", fileName: "/work/atlas/b.txt", diff: "\ndiff --git a/work/atlas/a.txt b/work/atlas/b.txt\nindex 0000000..0000000 100644\n--- a/work/atlas/a.txt\n+++ b/work/atlas/b.txt\n@@ -1,2 +1,2 @@\n-one\n+1\n two\n", newFileContents: "1\ntwo\n", fileEdits: [{ before: { path: "/work/atlas/a.txt", content: "one\ntwo\n" }, after: { path: "/work/atlas/b.txt", content: "1\ntwo\n" } }], canOfferSessionApproval: true }),
  closed: {
    create: denied(21, { kind: "write", intention: "Create file", fileName: shut, diff: `\ndiff --git a${shut} b${shut}\ncreate file mode 100644\nindex 0000000..0000000\n--- a/dev/null\n+++ b${shut}\n@@ -1,0 +1,1 @@\n+hello\n`, newFileContents: "hello", fileEdits: [{ after: { path: shut, content: "hello" } }], canOfferSessionApproval: true, ...outside }),
    edit: denied(22, { kind: "write", intention: "Edit file", fileName: shut, diff: "", newFileContents: "", canOfferSessionApproval: false, ...outside }),
    view: denied(23, { kind: "read", intention: `Read file: ${shut}`, path: shut, ...outside }),
  },
  reload: prompt("r20", { kind: "extension-management", toolCallId: "call_20", operation: "reload" }, { kind: "extension-management", operation: "reload", toolCallId: "call_20" }),
};

// Copilot's own question, a form from an MCP server, and a plan.
export const question = { requestId: "r30", message: "Which color?", requestedSchema: { type: "object", properties: { color: { type: "string", enum: ["Red", "Blue"], default: "Red" } } }, toolCallId: "call_30" };
export const fields = {
  requestId: "r31", message: "How should I go on?", toolCallId: "call_31",
  requestedSchema: { type: "object", properties: {
    mode: { type: "string", title: "Mode", oneOf: [{ const: "fast", title: "Fast, less careful" }, { const: "slow", title: "Slow and careful" }] },
    parts: { type: "array", title: "Parts", items: { type: "string", enum: ["api", "web", "docs"] } },
    count: { type: "integer", title: "How many", description: "Workers to start" },
    sure: { type: "boolean", title: "Are you sure", default: true },
  } },
};
export const ticket = { requestId: "r32", message: "Which project?", requestedSchema: { type: "object", properties: { project: { type: "string", title: "Project", enum: ["atlas", "borealis"] }, days: { type: "number", title: "Days", minimum: 1, maximum: 5 }, branch: { type: "string", default: "main" } }, required: ["project", "days"] }, elicitationSource: "tickets" };
export const plan = { requestId: "r33", summary: "Look, change, test", actions: ["autopilot", "interactive", "exit_only"], recommendedAction: "autopilot", toolCallId: "call_33", planContent: "# Plan\n1. Look\n2. Change\n3. Test" };

// Pictures. An extension gets them with their bytes, live as in the history, though Copilot's own files have them under names of their own. Of one
// that was pasted at the computer it only gets the file, and the text has the name of that. The model opened one, an MCP server's tool returned
// two with words, another a PDF with a link to it, and of the last there was too much.
export const [SHOT, PHOTO] = [png(32, 20), jpegHead(40, 30)]; // small ones, in the place of those that were recorded
const [shot, photo, pdf] = [SHOT, PHOTO, Buffer.from("%PDF-1.4\n")].map((b) => b.toString("base64"));
const image = (data, mimeType, more = {}) => ({ type: "image", data, mimeType, ...more }), link = "https://example.org/report.pdf";
const call = (toolCallId, toolName, args, result) => [
  ev("tool.execution_start", { toolCallId, toolName, arguments: args, turnId: "0", ...(toolName === "view" ? {} : { mcpServerName: "camera", mcpToolName: toolName.slice(7) }) }),
  ev("tool.execution_complete", { toolCallId, turnId: "0", success: true, result }),
];
export const pasted = (content, ...names) => ev("user.message", { content, messageId: `m4${names.length}`, clientTurnId: "076e60fa", attachments: names.map((displayName) => ({ type: "file", path: `/work/atlas/${displayName}`, displayName })), delivery: "idle", turnId: "0" });
export const pictures = [
  pasted("[image: shot.png] Why is it blue?", "shot.png"),
  ev("assistant.turn_start", { turnId: "0" }),
  ...call("call_40", "view", { path: "/work/atlas/shot.png" }, { content: "Viewed image file successfully.", detailedContent: "Viewed image file at path /work/atlas/shot.png", binaryResultsForLlm: [image(shot, "image/png", { description: "Image file at path /work/atlas/shot.png" })] }),
  ...call("call_41", "camera-two_snaps", {}, { content: "before and after", detailedContent: "before and after", contents: [image(shot, "image/png"), { type: "text", text: "before and after" }, image(photo, "image/jpeg")], binaryResultsForLlm: [image(shot, "image/png"), image(photo, "image/jpeg")] }),
  ...call("call_42", "camera-report", {}, { content: "The report is made", detailedContent: "The report is made", contents: [{ type: "text", text: "The report is made" }, { type: "resource", resource: { uri: "file:///report.pdf", mimeType: "application/pdf", blob: pdf } }, { type: "resource_link", uri: link, name: "report.pdf", mimeType: "application/pdf", size: 193 }], binaryResultsForLlm: [{ type: "resource", data: pdf, mimeType: "application/pdf" }] }),
  ...call("call_43", "camera-snap", {}, { content: "Took a screenshot of the page", binaryResultsForLlm: [{ type: "image", mimeType: "image/png", byteLength: 90e6, omittedReason: "too_large" }] }), // by Copilot's types only
  ev("assistant.idle"),
  ev("session.idle", { mode: "interactive" }),
];

// Copilot's log of commands while a schedule runs /slash-rc, and after a person has typed it.
export const scheduled = [
  ev("command.queued", { requestId: "c1", command: "/slash-rc cloud", scheduled: true }),
  ev("command.execute", { requestId: "c2", command: "/slash-rc cloud", commandName: "slash-rc", args: "cloud" }),
];
export const typed = [
  ...scheduled, ev("command.completed", { requestId: "c2" }), ev("command.completed", { requestId: "c1" }),
  ev("command.execute", { requestId: "c3", command: "/slash-rc", commandName: "slash-rc", args: "" }),
];

export { ev };
