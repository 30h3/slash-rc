// The Claude Code process behind a session: is it still there, can an Escape key press reach it, and is somebody at its terminal?
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const run = (cmd, args, env = {}) => new Promise((resolve) => execFile(cmd, args, { timeout: 2000, env: { ...process.env, LC_ALL: "C", ...env } }, (err, out) => resolve(err ? null : String(out).trim())));

export function exists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

// When a process started: with the pid, enough to tell it from a later process that got the same number. In no time zone but UTC,
// because the computer's can change; on Linux since the computer started, because its clock can as well.
const lstart = (pid, env) => run("ps", ["-o", "lstart=", "-p", String(pid)], env);
export async function startOf(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8"), boot = fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8");
    return `${boot.trim()} ${stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]}`;
  } catch {
    return lstart(pid, { TZ: "UTC" });
  }
}

export async function sameProcess(pid, born) {
  if (!exists(pid)) return false;
  const now = born ? await startOf(pid) : null;
  return !now || now === born || (await lstart(pid)) === born; // as version 0.1.0 wrote it down
}

// The same, but only if that is certain: for what can't be taken back.
export async function surelySame(pid, born) {
  return !!born && exists(pid) && (await startOf(pid)) === born;
}

// The terminal a process runs in, and when something last came from there: a terminal's access time, from which `w` tells how long
// somebody has been idle. What a program writes doesn't move it. Keys do, and so does what the terminal says by itself to a program that
// has asked: that its window isn't in front any more, where the mouse is. Linux moves it every eight seconds at most.
export async function terminalOf(pid) {
  const tty = pid ? await run("ps", ["-o", "tty=", "-p", String(pid)]) : "";
  return tty && !tty.startsWith("?") ? path.join("/dev", tty.replace(/^\/dev\//, "")) : "";
}

export function lastKey(tty) {
  try {
    return tty ? fs.statSync(tty).atimeMs : 0;
  } catch {
    return 0;
  }
}

export function tmuxArgs(tmux, ...args) {
  return tmux.socket ? ["-S", tmux.socket, ...args] : args;
}

// Presses Escape in the session's tmux pane, after checking that Claude Code is still the program in front there: a pane
// outlives the session, and the key must not land in an editor someone opened since. Where somebody has scrolled back, tmux itself
// would take the key, so that ends first.
export async function pressEscape({ tmux, pid }) {
  if (!tmux?.pane || !pid) return false;
  const [pane, ps] = await Promise.all([run("tmux", tmuxArgs(tmux, "display-message", "-p", "-t", tmux.pane, "#{pane_tty} #{pane_in_mode}")), run("ps", ["-o", "tty=", "-o", "stat=", "-p", String(pid)])]);
  const [tty, mode] = (pane || "").split(" "), [own, stat = ""] = (ps || "").split(/\s+/);
  if (!tty || !own || !tty.endsWith(own.replace(/^\/dev\//, "")) || !stat.includes("+")) return false;
  if (mode > 0) await run("tmux", tmuxArgs(tmux, "send-keys", "-t", tmux.pane, "-X", "cancel"));
  return (await run("tmux", tmuxArgs(tmux, "send-keys", "-t", tmux.pane, "Escape"))) !== null;
}
