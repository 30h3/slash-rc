// The adapter's end of bell.sh: a named pipe in slash-rc's own folder, one for each session. It takes "ring" and "end", and no words of anybody's.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { P, safeId } from "../../lib/paths.mjs";

const home = `${os.homedir()}${path.sep}`;
const q = (p) => (/^[\w./-]+$/.test(p) ? p : `'${p.replaceAll("'", "'\\''")}'`);
const script = path.join(P.current, "adapters", "antigravity", "bell.sh");

// What agy's model is to run, word for word. The person reads it twice: when agy asks about it, and below the input line for as long as it runs.
// So that is where it says what to do when agy seems to hang, because it has asked the phone.
export const COMMAND = `sh ${script.startsWith(home) ? `~/${q(script.slice(home.length))}` : q(script)} # Stuck at "Running"? Your phone is asked. Press a key to be asked here`;

export class Bell {
  constructor(sid) {
    this.at = path.join(P.home, "bells", safeId(sid));
  }

  // Whether there is a pipe now that bell.sh can wait at. Those that nobody waits at any more go: hook.sh looks at what is here.
  hang() {
    const dir = path.dirname(this.at);
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      for (const sid of fs.readdirSync(dir)) if (sid === path.basename(this.at) || !new Bell(sid).there) fs.rmSync(path.join(dir, sid), { force: true });
      execFileSync("mkfifo", ["-m", "600", this.at], { stdio: "ignore", timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  }

  // Whether bell.sh is there. A pipe that nobody reads can't be opened this way.
  get there() {
    return this.say("");
  }

  say(what) {
    let fd;
    try {
      fd = fs.openSync(this.at, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
      if (!fs.fstatSync(fd).isFIFO()) return false;
      if (what) fs.writeSync(fd, `${what}\n`);
      return true;
    } catch {
      return false;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  end() {
    this.say("end");
    fs.rmSync(this.at, { force: true });
  }
}
