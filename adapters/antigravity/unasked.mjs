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
const ASKS = new Set([undefined, "", "request-review", "proceed-in-sandbox", "strict"]);

// Where agy keeps its things, by the path of a transcript in there.
export const rootOf = (transcriptPath) => String(transcriptPath).split(`${path.sep}brain${path.sep}`)[0];

function argsOf(pid) {
  try { return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" "); } catch { /* not on Linux */ }
  return execFileSync("ps", ["-ww", "-o", "args=", "-p", String(pid)], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
}

// Whether agy asks when a hook tells it to. It does in every mode but `always-proceed`, which it has from its settings, where /config writes it down at once,
// or from how it was started. If that can't be told, it counts as one that doesn't.
export function asks(agy, transcriptPath) {
  try {
    if (/(^|\s)--?(dangerously-skip-permissions|settings|remote-agent)\b/.test(argsOf(agy))) return false;
    let text = "{}";
    try { text = fs.readFileSync(path.join(rootOf(transcriptPath), "settings.json"), "utf8"); } catch (e) { if (e.code !== "ENOENT") return false; }
    return ASKS.has(JSON.parse(text).toolPermission);
  } catch {
    return false;
  }
}

// The answer to agy then. A question is never done without asking, and agy would first ask whether it may ask.
export function unasked({ transcriptPath, toolCall }, agy) {
  if (toolCall.name === "ask_question") return {};
  if (asks(agy, transcriptPath)) return { decision: "force_ask", reason: "Your phone was asked about this, and nobody has answered there." };
  return { decision: "deny", reason: `${NOBODY} Antigravity can't ask in the terminal, because its tool permission is always-proceed or can't be told. So this wasn't done. Don't try it again or in another way: tell the user, who can ask for it again.` };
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

// Whether a conversation is the one that the terminal shows. A key says nothing about one that somebody has left with /clear: that works on in the background,
// and its prompts open where nobody sees them. No hook tells. But agy writes down what is typed, and in which conversation, in history.jsonl. If
// that says nothing about this one, it isn't in front as far as anybody knows, and its prompts stay on the phone.
const LEAVES = /^\/(clear|new|resume|switch|conversations?|fork|branch|agents?)\b/;

export class Front {
  constructor(transcriptPath, sid) {
    Object.assign(this, { file: path.join(rootOf(transcriptPath), "history.jsonl"), sid, at: -1, rest: "", front: false });
  }

  get is() {
    let fd;
    try {
      fd = fs.openSync(this.file, "r");
      const { size } = fs.fstatSync(fd);
      if (this.at < 0 || size < this.at) Object.assign(this, { at: Math.max(0, size - 4e6), rest: "" });
      const more = Buffer.alloc(size - this.at);
      this.at += fs.readSync(fd, more, 0, more.length, this.at);
      const lines = (this.rest + more.toString("latin1")).split("\n"); // only names and commands matter here, and a sign may be cut in two
      this.rest = lines.pop();
      for (const line of lines) if (line.includes(this.sid)) {
        const { conversationId, display, type } = JSON.parse(line);
        if (conversationId === this.sid) this.front = !(type === "slash_command" && LEAVES.test(display));
      }
    } catch {
      this.front = false;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
    return this.front;
  }
}
