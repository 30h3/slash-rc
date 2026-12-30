// Whoever wants to share a session, or let somebody in, shows that they can write in slash-rc's own folder.
//
// Only a person may ask for that, and a socket doesn't tell who does. A tool can keep the commands of its model in a sandbox from which they reach
// every socket of this computer and read every file, as Codex does with `network_access = true`. So no secret in a file would help. What they can't
// do there is write outside of their own folders. So whoever asks puts an empty file into a folder in here, whose name is the SHA-256 of 32 random
// bytes, and sends the bytes along. The other end looks for that file and deletes it: they are good once. The names tell nobody the bytes.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { P } from "./paths.mjs";

const LEFT_MS = 60e3; // how long a file lies here that nobody has come for

// The requests to the daemon that need it. Whatever else there is only ends something, tells how things are, or belongs to a session that is shared.
// To leave an account, or to forget it together with every phone (reset), ends something too, but then somebody has to sign in again, and somebody
// else could answer that first. Whose a phone is (whose) is for a person to say, either way.
const ASKS = /^\/local\/(session\/on|pair|cloud\/(pair|leave|reset)|confirm|whose|chat\/[^/]+\/(pair|account|join))$/;
export const needed = (route) => ASKS.test(route);

// … and those that come with one. Claude Code's courier gets what a phone sends, so it needs one too, but for one that is from before an update.
export const shown = (route) => ASKS.test(route) || /^\/local\/(courier|delivered)(\?|$)/.test(route);

const nameOf = (proof) => crypto.createHash("sha256").update(proof).digest("hex");

// sock: the socket that it is for. One that isn't this user's own is a test's, and lies in the folder of its daemon.
export function prove(sock = P.sock) {
  const home = sock === P.sock ? P.home : path.dirname(sock), dir = path.join(home, "proof"), proof = crypto.randomBytes(32).toString("hex");
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, nameOf(proof)), "", { flag: "wx", mode: 0o600 });
  } catch (e) {
    throw Object.assign(new Error(`slash-rc can't write in ${home} (${e.code}), so nothing was changed.`), { status: 507 });
  }
  try {
    for (const name of fs.readdirSync(dir)) if (Date.now() - fs.statSync(path.join(dir, name)).mtimeMs > LEFT_MS) fs.unlinkSync(path.join(dir, name));
  } catch { /* another one of us was quicker */ }
  return proof;
}

export function proven(proof) {
  if (typeof proof !== "string" || !/^[0-9a-f]{64}$/.test(proof)) return false;
  try { fs.unlinkSync(path.join(P.home, "proof", nameOf(proof))); return true; } catch { return false; }
}

// For whoever has none: after an update a tool can go on for a while with the files of slash-rc from before, which don't know about this.
export const outdated = (tool, command) => [`slash-rc has been updated. Type ${command} off, then ${command} again.`, `If you read this again after that, update slash-rc in ${tool} too, and start ${tool} again.`];
