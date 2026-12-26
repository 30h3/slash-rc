// The Claude Code process behind a session: is it still there, and can an Escape key press reach it?
import { execFile } from "node:child_process";

const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 2000, env: { ...process.env, LC_ALL: "C" } }, (err, out) => resolve(err ? null : String(out).trim())));

function exists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

// When a process started, as ps prints it: with the pid, enough to tell it from a later process that got the same number.
export const startOf = (pid) => run("ps", ["-o", "lstart=", "-p", String(pid)]);

export async function sameProcess(pid, born) {
  if (!exists(pid)) return false;
  const now = born ? await startOf(pid) : null;
  return !now || now === born;
}

export function tmuxArgs(tmux, ...args) {
  return tmux.socket ? ["-S", tmux.socket, ...args] : args;
}

// Presses Escape in the session's tmux pane, after checking that Claude Code is still the program in front there: a pane
// outlives the session, and the key must not land in an editor someone opened since.
export async function pressEscape({ tmux, pid }) {
  if (!tmux?.pane) return false;
  if (pid) {
    const [tty, ps] = await Promise.all([run("tmux", tmuxArgs(tmux, "display-message", "-p", "-t", tmux.pane, "#{pane_tty}")), run("ps", ["-o", "tty=", "-o", "stat=", "-p", String(pid)])]);
    const [own, stat = ""] = (ps || "").split(/\s+/);
    if (!tty || !own || !tty.endsWith(own.replace(/^\/dev\//, "")) || !stat.includes("+")) return false;
  }
  return (await run("tmux", tmuxArgs(tmux, "send-keys", "-t", tmux.pane, "Escape"))) !== null;
}
