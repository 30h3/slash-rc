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

// Whether agy asks when a hook tells it to. It does in every mode but `always-proceed`, which it has from how it was started, or from its
// settings. It reads those when it starts. So a file that has changed since then says nothing about this agy, and what can't be told counts as no.
export function asks(agy, transcriptPath) {
  try {
    const now = Date.now(), said = execFileSync("ps", ["-ww", "-o", "etime=", "-o", "args=", "-p", String(agy)], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    const [, days = 0, hours = 0, minutes, seconds, args] = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s+(.*)/s.exec(said);
    if (/(^|\s)--?(dangerously-skip-permissions|settings|remote-agent)\b/.test(args)) return false;
    const began = now - 1000 * (((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds) + 1); // no later than it did
    const file = path.join(rootOf(transcriptPath), "settings.json"), { toolPermission = "" } = JSON.parse(fs.readFileSync(file, "utf8"));
    if ([fs.statSync(file), fs.lstatSync(file)].some((s) => Math.max(s.mtimeMs, s.ctimeMs) >= began)) return false;
    return ["", "request-review", "proceed-in-sandbox", "strict"].includes(toolPermission);
  } catch {
    return false;
  }
}

// The answer to agy then. A question is never done without asking, and agy would first ask whether it may ask.
export function unasked({ transcriptPath, toolCall }, agy) {
  if (toolCall.name === "ask_question") return {};
  if (asks(agy, transcriptPath)) return { decision: "force_ask", reason: "Your phone was asked about this, and nobody has answered there." };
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
export function inFront(agy, transcriptPath, sid) {
  const file = path.join("presence", `${sid}.lock`);
  try {
    if (process.platform === "linux") return fs.readdirSync(`/proc/${agy}/fd`).some((fd) => { try { return fs.readlinkSync(`/proc/${agy}/fd/${fd}`).endsWith(`/${file}`); } catch { return false; } });
    // By its number: there can be a second agy.
    return execFileSync("/usr/sbin/lsof", ["-nPw", "-a", "-p", String(agy), "-Fn", "--", path.join(rootOf(transcriptPath), file)], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).includes("\nn");
  } catch {
    return false;
  }
}
