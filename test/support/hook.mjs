// Runs the plugin's hooks as Claude Code does: the commands from its own files, each in a process of its own.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./daemon.mjs";

export const files = ["hooks/hooks.json", "hooks/newer.json"].map((f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8")).hooks);
export const every = files.flatMap((h) => Object.entries(h).flatMap(([event, groups]) => groups.flatMap((g) => g.hooks.map((x) => ({ event, ...x })))));
export const find = (event, role) => every.find((h) => h.event === event && (h.args ? h.args.at(-1) === role : h.command.endsWith(` ${role}`)));
export const base = (sid, event, more = {}) => ({ session_id: sid, hook_event_name: event, cwd: "/work/atlas", transcript_path: `/tmp/${sid}.jsonl`, ...more });

export function run(h, input, { home, env = {} } = {}) {
  const vars = { PATH: process.env.PATH, HOME: process.env.HOME, SLASH_RC_HOME: home, SLASH_RC_NO_OPEN: "1", CLAUDE_PLUGIN_ROOT: ROOT, ...env };
  const child = h.args ? spawn(h.command, h.args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", ROOT)), { env: vars }) : spawn("/bin/sh", ["-c", h.command], { env: vars });
  let out = "", err = "";
  child.stdout.on("data", (c) => { out += c; });
  child.stderr.on("data", (c) => { err += c; });
  child.stdin.on("error", () => {});
  child.stdin.end(JSON.stringify(input));
  const done = new Promise((r) => child.on("close", (code, signal) => r({ code, signal, out, err, json: out ? JSON.parse(out) : null })));
  return { child, done };
}
