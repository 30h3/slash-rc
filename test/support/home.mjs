// Import this before anything of slash-rc's own. Its modules read the state folder's place once, when they are loaded, and in a
// test that must never be the real one of whoever runs it: they may have sessions shared from there right now.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const HOME = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "rc-home-"));
process.env.SLASH_RC_HOME = HOME;
process.on("exit", () => fs.rmSync(HOME, { recursive: true, force: true }));
