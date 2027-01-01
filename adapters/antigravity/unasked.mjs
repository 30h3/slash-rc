// What becomes of a call that the phone was asked about, when no answer comes from there: the time was up, somebody has turned slash-rc off or
// pressed a key at the computer, or slash-rc is gone. It must not run because of that. An empty answer would leave it to agy, and in
// `accept-edits`, `auto` and `always-proceed` agy does much without asking.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { lastKey, terminalOf } from "../../lib/process.mjs";

// How long no key is pressed at the computer until a prompt opens there (see lastKey), so that it doesn't take what somebody types for an answer.
export const STILL = process.platform === "linux" ? 9e3 : 2e3;

export const NOBODY = "The user's phone was asked about this, and nobody allowed it.";

// Where agy keeps its things, by the path of a transcript in there.
export const rootOf = (transcriptPath) => String(transcriptPath).split(`${path.sep}brain${path.sep}`)[0];

// The files that a process has open.
function openFiles(pid) {
  if (process.platform === "linux") return fs.readdirSync(`/proc/${pid}/fd`).flatMap((fd) => { try { return [fs.readlinkSync(`/proc/${pid}/fd/${fd}`)]; } catch { return []; } });
  return execFileSync("/usr/sbin/lsof", ["-nPw", "-a", "-p", String(pid), "-Fn"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter((l) => l[0] === "n").map((l) => l.slice(1));
}

// Whether agy asks when a hook tells it to. It does in every mode but `always-proceed`, which it has from how it was started, or from
// settings.json. It reads that when it starts, and again when it saves an "always allow"; /config changes both. agy writes to the file for other
// reasons, too. So if it is newer than this agy, what counts is what agy's log says that it started with, that the file says nothing else now, and
// that nobody has typed /config since, in any agy: history.jsonl has what was typed. What can't be told counts as no.
export function asks(agy, transcriptPath) {
  try {
    const now = Date.now(), said = execFileSync("ps", ["-ww", "-o", "etime=", "-o", "args=", "-p", String(agy)], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    const [, days = 0, hours = 0, minutes, seconds, args] = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s+(.*)/s.exec(said);
    if (/(^|\s)--?(dangerously-skip-permissions|settings|remote-agent)\b/.test(args)) return false;
    const began = now - 1000 * (((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds) + 1); // no later than it did
    const root = rootOf(transcriptPath), file = path.join(root, "settings.json"), good = (mode) => ["", "request-review", "proceed-in-sandbox", "strict"].includes(mode);
    if (!good(JSON.parse(fs.readFileSync(file, "utf8")).toolPermission ?? "")) return false;
    if ([fs.statSync(file), fs.lstatSync(file)].every((s) => Math.max(s.mtimeMs, s.ctimeMs) < began)) return true;
    const logs = fs.realpathSync(path.join(root, "log")), log = fs.readFileSync(openFiles(agy).find((f) => path.dirname(f) === logs && /^cli-.*\.log$/.test(path.basename(f))), "utf8");
    // Everything in the log that looks like it has to be good: a folder's name is in there as well, and can have line breaks and any words in it.
    if (!/^I.* CLI settings initialized: .*\btoolPermission=/m.test(log) || ![...log.matchAll(/toolPermission=(\S*)/g)].every(([, mode]) => good(mode))) return false;
    const typed = fs.readFileSync(path.join(root, "history.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.timestamp >= began);
    return typed.length > 0 && !typed.some((l) => /^\s*\/(config|settings)\b/.test(l.display)); // at least /slash-rc is in there
  } catch {
    return false;
  }
}

// Whether agy runs its model's commands in its sandbox. It does unless somebody has turned that off: with nothing in its settings, 1.6.6 does. In there, a command
// can't read slash-rc's folder or reach agy. So what can't be told counts as yes: outside, the bell works either way, and agy asks the person about that.
export function sandboxed(agy, transcriptPath) {
  try {
    const said = /\s--?sandbox(?:=(\S*))?(?=\s|$)/.exec(execFileSync("ps", ["-ww", "-o", "args=", "-p", String(agy)], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }));
    if (said) return !/^(false|f|0)$/i.test(said[1] ?? "");
    return JSON.parse(fs.readFileSync(path.join(rootOf(transcriptPath), "settings.json"), "utf8")).enableTerminalSandbox !== false;
  } catch {
    return true;
  }
}

// The answer to agy then. A question is never done without asking, and agy would first ask whether it may ask.
// why: what agy says with its prompt.
export function unasked({ transcriptPath, toolCall }, agy, why = "Your phone was asked about this, and nobody has answered there.") {
  if (toolCall.name === "ask_question") return {};
  if (asks(agy, transcriptPath)) return { decision: "force_ask", reason: why };
  return { decision: "deny", reason: `${NOBODY} Antigravity can't ask in the terminal, because its tool permission is always-proceed or can't be told. So this wasn't done, and nothing like it is until the user writes the next prompt. Tell them.` };
}

// Until nobody types at the terminal of this agy.
export async function atRest(agy, still = STILL) {
  for (const tty = await terminalOf(agy); ;) {
    const left = restOf(tty, still);
    if (!left) return;
    await sleep(left);
  }
}

// How long that still takes, as far as it can be told.
export function restOf(tty, still) {
  const left = lastKey(tty) + still - Date.now();
  return left > 0 && left <= still + 1000 ? left : 0;
}

// Whether a conversation is the one that the terminal shows. A key says nothing about one that somebody has left with /clear or in the list of agents: that
// works on in the background, and its prompts open where nobody sees them. No hook tells. But agy keeps a file open for the one that it shows. If that
// can't be seen, it isn't in front as far as anybody knows, and its prompts stay on the phone.
export function inFront(agy, sid) {
  try {
    return openFiles(agy).some((f) => f.endsWith(`/presence/${sid}.lock`));
  } catch {
    return false;
  }
}
