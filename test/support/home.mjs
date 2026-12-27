// Import this before anything of slash-rc's own. Its modules read the state folder's place once, when they are loaded, and in a
// test that must never be the real one of whoever runs it: they may have sessions shared from there right now.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Folders that go when the tests in this process are over.
const made = [];
export function tempDir(name = "rc-test-") {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), name));
  made.push(dir);
  return dir;
}
process.on("exit", () => { for (const dir of made) try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* something still runs in there */ } });

export const HOME = tempDir("rc-home-");
process.env.SLASH_RC_HOME = HOME;
