// What somebody has refused stays refused until they write again: a Deny or a Stop on the phone, or a No or Esc to what the phone was asked. agy starts its
// model again by itself whenever something in the background ends, and the model could then try the same once more. A key at the computer is no yes to that,
// and in some modes agy asks nobody there. So it is kept in a file as well, for the hooks, in case the process beside agy is gone by then.
import fs from "node:fs";
import path from "node:path";
import { P, safeId } from "../../lib/paths.mjs";
import { lastStep, prompts, typedAlready, typedSince } from "./records.mjs";

export const REFUSED = "You have refused something, so agy asks about this now, until you write the next prompt.";

export class Refusal {
  constructor(sid, home = P.home) {
    this.file = path.join(home, "refused", `${safeId(sid)}.json`);
  }

  // Null if there is none. { at, known, step, whole, heard, early }: when it was, what agy's history had already, and the last step before it; whether the turn
  // has ended with it, or only a subagent's; and whether slash-rc has only read of it, a moment later, and what that history had when the phone was asked.
  // hook.sh writes the first line alone.
  get() {
    try {
      const [first, more] = fs.readFileSync(this.file, "utf8").split("\n");
      return { at: fs.statSync(this.file).mtimeMs, count: Number(first.split(" ")[1]) || 0, ...(more ? JSON.parse(more) : {}) };
    } catch {
      return null;
    }
  }

  put(agy, transcriptPath, about = {}) {
    about.known = typedAlready(transcriptPath);
    about.step ??= lastStep(transcriptPath);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, `${agy} ${prompts(transcriptPath)}\n${JSON.stringify(about)}\n`);
    } catch { /* the process beside agy knows it all the same */ }
  }

  end() {
    fs.rmSync(this.file, { force: true });
  }

  // Ends it if somebody has typed a prompt since. Whether it still holds.
  holds(transcriptPath, about = this.get()) {
    if (!about) return false;
    if (!typedSince(transcriptPath, about)) return true;
    this.end();
    return false;
  }
}
