// Whether somebody at the keyboard typed a command, as far as that can be told. What only a person may do, such as letting a phone
// in, is refused in every shell that an AI tool started, whoever runs something there.

// What the tools set in their shells: Claude Code, several of them, OpenCode, Codex (two), Copilot CLI, OpenClaw, Antigravity CLI (which
// doesn't document it), and Hermes: that one is in everything its turns start, but AI_AGENT not in the code that its model writes.
const TOOLS = ["CLAUDECODE", "AI_AGENT", "OPENCODE_SESSION_ID", "CODEX_THREAD_ID", "CODEX_CI", "COPILOT_CLI", "OPENCLAW_SHELL", "ANTIGRAVITY_AGENT", "HERMES_TURN_LINEAGE"];

export const inATool = (env = process.env) => TOOLS.some((name) => env[name]);

export const aPerson = () => !inATool() && !!process.stdin.isTTY;
