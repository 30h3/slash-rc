// Whether somebody at the keyboard typed a command, as far as that can be told. What only a person may do, such as letting a phone
// in, is refused in every shell that an AI tool started, whoever runs something there.

// What the tools set in their shells. Claude Code has the first, and several have the second. OpenCode has the third as well. Hermes
// has only the last in everything that its turns start: the code that its model writes doesn't get AI_AGENT.
const TOOLS = ["CLAUDECODE", "AI_AGENT", "OPENCODE_SESSION_ID", "HERMES_TURN_LINEAGE"];

export const inATool = (env = process.env) => TOOLS.some((name) => env[name]);

export const aPerson = () => !inATool() && !!process.stdin.isTTY;
