// Whether somebody at the keyboard typed a command, as far as that can be told. What only a person may do, such as letting a phone
// in, is refused in every shell that an AI tool started, whoever runs something there.

// What the tools set in their shells. Claude Code has the first; OpenCode the third, and the one before, which others use too;
// Copilot CLI the last.
const TOOLS = ["CLAUDECODE", "AI_AGENT", "OPENCODE_SESSION_ID", "COPILOT_CLI"];

export const inATool = (env = process.env) => TOOLS.some((name) => env[name]);

export const aPerson = () => !inATool() && !!process.stdin.isTTY;
