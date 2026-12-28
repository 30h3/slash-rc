// What Hermes 1.1.1 said, recorded from its gateway and shortened by hand.

const said = JSON.stringify, NO = "The user has NOT consented to this action. Do NOT retry this command, do NOT rephrase it, and do NOT attempt the same outcome via a different command.";

// Results of calls, as the model gets them.
export const RAN = (output = "") => said({ output, exit_code: 0, error: null });
export const APPROVED = said({ output: "", exit_code: 0, error: null, approval: "Command required approval (recursive delete) and was approved by the user." });
export const DENIED = said({ output: "", exit_code: -1, error: `BLOCKED: Command denied by user. ${NO}`, status: "blocked", user_summary: "You denied this command — it did not run." });
export const TIMED_OUT = said({ output: "", exit_code: -1, error: `BLOCKED: Command timed out without user response. ${NO} Stop the current workflow and wait for the user to respond before taking any further destructive or irreversible action. Silence is not consent.`, status: "blocked", user_summary: "No answer within 5 minutes — the command did not run." });
export const WITHDRAWN = said({ output: "", exit_code: -1, error: `BLOCKED: Command approval was withdrawn before the user answered (explicit stop requested). ${NO}`, status: "blocked", user_summary: "The approval prompt was withdrawn or never reached you — the command did not run." });
export const CUT_OFF = said({ output: "[Command interrupted]", exit_code: 130, error: null });
export const KILLED = said({ status: "interrupted", output: "[execution interrupted — explicit stop requested]", exit_code: -1, tool_calls_made: 0, duration_seconds: 3.33, error: "Interrupted; the session kernel was killed and its state was lost." });
export const YIELDED = said({ output: "", exit_code: null, error: null, status: "yielded_to_background", session_id: "proc_1", note: "Command is still running." });
export const SENT = (delegation_id, ...goals) => said({ status: "dispatched", mode: "background", count: goals.length, delegation_id, goals, note: "Subagent is running in the background." });
export const ANSWERS = (outcome, ...responses) => said({ responses: responses.map(([question, choices_offered, user_response]) => ({ question, choices_offered, status: user_response ? "answered" : "unanswered", ...(user_response ? { user_response } : {}) })), outcome });

export const WHY = "Asked because approvals are set to Manual and no saved approval for this chat or profile covers this. A session approval covers only the chat it was given in.";
export const STEER = (text) => `[OUT-OF-BAND USER MESSAGE — a direct message from the user, delivered once at this position; not tool output and not a new delivery when replayed from conversation history]\n${text}\n[/OUT-OF-BAND USER MESSAGE]`;

// One row of a conversation that Hermes has stored. `submission` is what a message was submitted under; Hermes numbers its own terminals'.
const START = 1798326700;
export const row = (row_id, role, content, more = {}) => ({ role, content, timestamp: START + row_id, row_id, ...more });
export const typed = (row_id, content, submission_id = `sub-${row_id}`, more = {}) => row(row_id, "user", content, { message_id: `m${row_id}`, display_metadata: { submission_id, presentation: "user", ...more } });
export const reply = (row_id, content) => row(row_id, "assistant", content, { finish_reason: "stop" });
export const calls = (row_id, ...list) => row(row_id, "assistant", "", { finish_reason: "tool_calls", tool_calls: list.map(([id, name, args]) => ({ id, type: "function", function: { name, arguments: said(args) } })) });
// What the model thought in a reply. If it is sealed, the only thing that Hermes has is `reasoning_details`.
export const thinking = (reply, reasoning) => ({ ...reply, reasoning, reasoning_content: reasoning });
export const back = (row_id, tool_call_id, tool_name, content) => row(row_id, "tool", content, { tool_call_id, tool_name });
// What it makes of a message with pictures: it says where it keeps its copy of each, and asks a question if there were no words. `blind`: for
// a model that can't see.
export const PICTURED = (text, copies, { blind = false } = {}) => (!copies.length ? text : blind ? [text, ...copies.map((c) => `@image:${c}`)].filter(Boolean).join("\n")
  : `${text || "What do you see in this image?"}\n\n${copies.map((c) => `[Image attached at: ${c}]`).join("\n")}\n${copies.map(() => "[screenshot]").join("\n")}`);
export const LOOKED = said({ _multimodal: true, content: [{ type: "text", text: "Image loaded into your context.\n\nQuestion: What is it?" }, { type: "image_url", image_url: { url: `data:image/png;base64,${"iVBORw0KGgo".repeat(9000)}` } }] });
// How it closes a turn that was over before the model had said anything: also one that somebody stopped, which has no `error` then.
export const closed = (row_id, error) => row(row_id, "assistant", "Your request was not processed. Send it again if you still want me to carry it out.", { display_kind: "failed_turn", ...(error ? { display_metadata: { error } } : {}) });
export const stopped = (row_id) => row(row_id, "assistant", "", { finish_reason: "interrupted", display_metadata: { interrupted: true }, display_kind: "hidden" });
export const news = (row_id, kind, about, content, display_text) => row(row_id, "user", content, { message_id: `m${row_id}`, display_kind: kind, display_metadata: { display_text, submission_id: said(about) } });

// A conversation as session.resume gives it: a bit of everything.
export const ROWS = [
  typed(1, "Is there a notes.txt?"),
  calls(2, ["call_1", "terminal", { command: "ls notes.txt" }]),
  back(3, "call_1", "terminal", RAN("notes.txt")),
  reply(4, "Yes, there is a notes.txt."),

  typed(5, "Remove the build folder."),
  calls(6, ["call_2", "terminal", { command: "rm -rf build" }]),
  back(7, "call_2", "terminal", DENIED),
  reply(8, "I may not remove it."),

  typed(9, "I'd like a pizza."),
  calls(10, ["call_3", "clarify", { questions: [{ question: "Which size?", choices: ["S", "M"] }, { question: "Which toppings?", choices: ["Olives", "Capers", "Figs"], multi_select: true }] }]),
  back(11, "call_3", "clarify", ANSWERS("submitted", ["Which size?", ["S", "M"], "M"], ["Which toppings?", ["Olives", "Capers", "Figs"], ["Olives", "Figs"]])),
  reply(12, "It is in the oven."),

  typed(13, "Also the linter", "slash-rc-abcdefgh12345678"),
  reply(14, "The linter has nothing to say."),

  // Typed while a command ran: that goes on in the background, and says later how it ended.
  typed(15, "Run the tests."),
  calls(16, ["call_4", "terminal", { command: "npm test" }]),
  back(17, "call_4", "terminal", YIELDED),
  row(18, "user", STEER("Only the fast ones"), { display_kind: "steer", display_metadata: { submission_id: "sub-18" } }),
  reply(19, "Too late, they run."),
  // Two that waited for the end of that turn go in as one.
  typed(20, "And the docs\n\n\u200b/slash-rc off", "slash-rc-phone001", { submission_ids: ["slash-rc-phone001", "slash-rc-phone002"] }),
  reply(21, "Fine."),
  news(22, "process_complete", ["completion", "proc_1", 1798326721.5], "[IMPORTANT: Background process proc_1 completed normally (exit code 0).\nCommand: npm test\nOutput:\nok]", "Background Process Finished: npm test"),
  reply(23, "All tests pass."),

  // Typed into a reply, which ends there.
  typed(24, "Count to fifty."),
  row(25, "assistant", "One, two"),
  row(26, "user", "To ten will do", { display_metadata: { submission_id: "sub-26" } }),
  reply(27, "Three, four, five."),

  typed(28, "Wait for the server."),
  calls(29, ["call_5", "terminal", { command: "sleep 600" }]),
  back(30, "call_5", "terminal", CUT_OFF),
  stopped(31),
  typed(32, "Remove it after all."),
  calls(33, ["call_6", "terminal", { command: "rm -rf build" }]),
  back(34, "call_6", "terminal", WITHDRAWN),
  stopped(35),

  // The report of a subagent begins a turn of Hermes' own.
  typed(36, "Have somebody look into it."),
  calls(37, ["call_7", "delegate_task", { tasks: [{ goal: "Look into it", context: "none" }] }]),
  back(38, "call_7", "delegate_task", SENT("deleg_1", "Look into it")),
  reply(39, "Somebody is on it."),
  news(40, "async_delegation_complete", ["async_delegation", "deleg_1", ""], "[ASYNC DELEGATION BATCH COMPLETE — deleg_1]\nA background fan-out unit you dispatched earlier — 1 subagent(s) — has finished.", "Subagent Task Completed: Look into it"),
  reply(41, "They have seen it."),

  typed(42, "Go on."),
  row(43, "assistant", "Your request was not processed. Send it again if you still want me to carry it out.", { display_kind: "failed_turn", display_metadata: { error: "custom returned a server error on all 1 attempts — the provider is failing.\n\nProvider said: HTTP 500: The model is not available\n\nYour request was not processed.", error_surface: { layer: "provider", code: "server_error", retryable: true } } }),

  // Hermes made room: a summary for the model alone, and one around a message.
  row(44, "user", "[CONTEXT COMPACTION — REFERENCE ONLY] Earlier turns were compacted into the summary below.\n\n## Goal\nNotes\n\n--- END OF CONTEXT SUMMARY — respond to the message below, not the summary above ---"),
  typed(45, "[PRIOR CONTEXT — for reference only; not a new message]\nWhat is left?\n\n[END OF PRIOR CONTEXT — COMPACTION SUMMARY BELOW]\n\n## Goal\nNotes"),
  reply(46, "Nothing."),
];

const at = (type, payload) => ({ type, payload });
const soon = { created_at: Date.now() / 1000, deadline_at: Date.now() / 1000 + 120 }; // what is over isn't asked any more
const info = (running, execution_generation, ...pending) => at("session.info", { stored_session_id: "local-atlas", pending, queue_held: false, running, execution_generation, revision: 1 });
const waits = (admission_id, input_id, text, status = "queued", more = {}) => ({ admission_id, sequence: 2, status, outcome: null, execution_generation: status === "queued" ? null : 2, input_id, text, controls: status === "queued" ? ["steer", "replace"] : [], steering: false, client: null, automation: false, display_kind: null, detached_hold: null, ...more });
const tool = (type, tool_call_id, name, args, more = {}) => at(type, { tool_id: tool_call_id, name, context: "", tool_call_id, tool_name: name, args, ...more });
const words = (turn_id, ...list) => { let offset = 0; return list.map((text) => { const e = at("message.delta", { text, turn_id, segment: 0, offset }); offset += [...text].length; return e; }); };
const over = (admission_id, submission_id, text, more = {}) => at("message.complete", { text, content: text, admission_id, outcome: "completed", status: "complete", persisted_turn: { row_ids: [1, 2, 3, 4], complete: true, user_row_id: 1, user_row_ids: [1], final_assistant_row_id: 4, submission_id }, ...more });

// A turn with a request for permission, as Hermes told it to a second client. Somebody else allowed it.
export const TURN = [
  info(false, 1, waits("m1", "sub-1", "Remove the build folder.")),
  at("message.start", { user_submission_id: "sub-1", user_text: "Remove the build folder.", turn_id: "turn1" }),
  info(true, 2, waits("m1", "sub-1", "Remove the build folder.", "started")),
  at("agent.step", {}),
  tool("tool.start", "call_1", "terminal", { command: "rm -rf build" }),
  at("approval.request", { kind: "approval", prompt_id: "prompt1", execution_generation: 2, command: "rm -rf build", description: "recursive delete", choices: ["once", "deny", "session", "always"], runs_on: "local", boundary: { host: "tool_host", availability: "verified" }, why: WHY, timeout_s: 120, ...soon }),
  at("approval.settled", { prompt_id: "prompt1", execution_generation: 2 }),
  tool("tool.complete", "call_1", "terminal", { command: "rm -rf build" }, { is_error: false, result: APPROVED, duration_s: 10.2, inline_diff: null, image_path: null }),
  ...words("turn1", "\n\nIt is ", "gone 🎉", ", as ", "you wished."),
  over("m1", "sub-1", "It is gone 🎉, as you wished."),
  info(false, 2),
];
// What slash-rc's plugin heard about that request: that it was made, and how it ended.
const heard = (choice, more) => [null, choice].map((c, i) => ({ id: `h${i}`, key: "agent:main:local:dm:local-atlas", text: "rm -rf build", why: "recursive delete", tool: "terminal", call: "call_1", session: "local-atlas", helper: false, joins: false, choice: c, ...more }));
export const TURN_HEARD = heard("once");

// One in which a subagent asks. The turn ends, and the request with it. Then its report begins a turn of Hermes' own.
const helper = (type, more = {}) => at(`subagent.${type}`, { goal: "Remove the build folder", task_count: 1, task_index: 0, subagent_id: "sa-0-1", child_session_id: "child1", ...(type === "spawn_requested" ? {} : { delegation_id: "deleg_1" }), depth: 0, model: "example", tool_count: 0, text: "", ...more });
const TASK = { tasks: [{ goal: "Remove the build folder", context: "none" }] }, REPORT = '["async_delegation","deleg_1",""]';
export const HELPED = [
  at("message.start", { user_submission_id: "sub-1", user_text: "Have somebody remove it.", turn_id: "turn1" }),
  info(true, 2, waits("m1", "sub-1", "Have somebody remove it.", "started")),
  tool("tool.start", "call_1", "delegate_task", TASK),
  helper("spawn_requested", { status: "queued" }),
  helper("start"),
  tool("tool.complete", "call_1", "delegate_task", TASK, { is_error: false, result: SENT("deleg_1", "Remove the build folder") }),
  helper("thinking", { text: "It isn't mine." }),
  helper("tool", { tool_count: 1, tool_name: "terminal", tool_preview: "rm -rf build + 1 command" }),
  at("approval.request", { kind: "approval", prompt_id: "prompt1", execution_generation: 2, command: "cd /work/atlas && rm -rf build; ls", description: "recursive delete", choices: ["once", "deny", "session", "always"], runs_on: "local", why: WHY, timeout_s: 120, ...soon }),
  helper("thinking", { tool_count: 1, text: "Nobody lets me." }),
  at("approval.settled", { prompt_id: "prompt1", execution_generation: 2 }),
  over("m1", "sub-1", "Somebody is on it."),
  info(false, 2),
  helper("complete", { tool_count: 1, status: "completed", summary: "It is still there." }),
  info(false, 2, waits("m2", REPORT, "[ASYNC DELEGATION BATCH COMPLETE — deleg_1]", "queued", { automation: true, display_kind: "async_delegation_complete" })),
  at("message.start", { display_kind: "async_delegation_complete", display_text: "Subagent Task Completed: Remove the build folder", text: "[ASYNC DELEGATION BATCH COMPLETE — deleg_1]", turn_id: "turn2" }),
  info(true, 3, waits("m2", REPORT, "[ASYNC DELEGATION BATCH COMPLETE — deleg_1]", "started", { automation: true, display_kind: "async_delegation_complete" })),
  over("m2", REPORT, "They may not remove it."),
  info(false, 3),
];
// Which subagent that is, with its own conversation, and what the plugin heard.
const REMOVE = "cd /work/atlas && rm -rf build; ls";
export const HELPER = { subagent_id: "sa-0-1", child_session_id: "child1", goal: "Remove the build folder", messages: [typed(1, "Remove the build folder"), calls(2, ["call_9", "terminal", { command: REMOVE, timeout: 60 }])] };
export const HELPED_HEARD = heard("cancelled", { text: REMOVE, call: "call_9", session: "child1", helper: true });
