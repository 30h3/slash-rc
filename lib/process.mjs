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

// The terminal a process runs in, and whether it is the program in front there. Small Linux systems have no ps, or one that can't be asked
// that: there it is in /proc.
async function seat(pid) {
  const [tty, state = ""] = ((await run("ps", ["-o", "tty=", "-o", "stat=", "-p", String(pid)])) || "").split(/\s+/);
  if (tty) return { tty: tty.startsWith("?") ? "" : path.join("/dev", tty.replace(/^\/dev\//, "")), front: state.includes("+") };
  try { return inProc(fs.readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return { tty: "", front: false }; }
}

// From /proc/<pid>/stat. What follows the program's name, which can have any sign in it: its state, parent, group and session, the terminal by
// number, and the group in front there.
export function inProc(stat) {
  const [, , group, , nr, front] = stat.slice(stat.lastIndexOf(")") + 2).split(" ").map(Number);
  const major = (nr >>> 8) & 0xfff, minor = (nr & 0xff) | ((nr >>> 12) & 0xfff00);
  const tty = major >= 136 && major < 144 ? `/dev/pts/${(major - 136) * 256 + minor}` : major === 4 ? `/dev/tty${minor < 64 ? minor : `S${minor - 64}`}` : "";
  return { tty, front: group === front };
}

export const terminalOf = async (pid) => (pid ? (await seat(pid)).tty : "");

// When something last came from a terminal: its access time, from which `w` tells how long somebody has been idle. What a program writes
// doesn't move it. Keys do, and so does what the terminal says by itself to a program that has asked: that its window isn't in front any
// more, where the mouse is. Linux moves it every eight seconds at most.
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
  const [pane, own] = await Promise.all([run("tmux", tmuxArgs(tmux, "display-message", "-p", "-t", tmux.pane, "#{pane_tty} #{pane_in_mode}")), seat(pid)]);
  const [tty, mode] = (pane || "").split(" ");
  if (!tty || tty !== own.tty || !own.front) return false;
  if (mode > 0) await run("tmux", tmuxArgs(tmux, "send-keys", "-t", tmux.pane, "-X", "cancel"));
  return (await run("tmux", tmuxArgs(tmux, "send-keys", "-t", tmux.pane, "Escape"))) !== null;
}
