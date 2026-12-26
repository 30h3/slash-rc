// What Copilot CLI 1.0.129 sent to an extension, shortened by hand: ids, times, paths and addresses are made up, and what the
// adapter doesn't look at is mostly left out.
let n = 0;
const ev = (type, data = {}, more = {}) => ({ type, data, id: `event-${++n}`, timestamp: new Date(Date.UTC(2026, 11, 26, 10, 0, n)).toISOString(), ...more });

// The rest is only told while it happens, and isn't in the session's history.
const KEPT = /^(?:user\.message|system\.|assistant\.(?:turn_|message$)|tool\.(?:execution_|user_)|permission\.|session\.(?:error|info|compaction)|subagent\.|abort)/;
export const kept = (events) => events.filter((e) => KEPT.test(e.type));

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
  ev("assistant.turn_start", { turnId: "0" }),
  ev("assistant.message", { messageId: "m10", content: "The tests pass.", toolRequests: [], turnId: "0" }),
  ev("assistant.turn_end", { turnId: "0" }),
  ev("assistant.idle"),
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
