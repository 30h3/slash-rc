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

// Nor does a test open a window on the screen of whoever runs it. What slash-rc opens a page with does nothing here; a test that wants to know puts
// something of its own in front of it.
const still = tempDir("rc-bin-");
for (const name of ["open", "xdg-open"]) fs.writeFileSync(path.join(still, name), "#!/bin/sh\n", { mode: 0o755 });
process.env.PATH = `${still}:${process.env.PATH}`;
