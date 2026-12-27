// What a path doesn't say by itself, for somebody who decides about it on a phone: that a link takes it somewhere else, and that there
// is a file already, which goes. The tools' own dialogs say both.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const LIMIT_MS = 400; // a drive that doesn't answer must not keep a prompt from the phone
const UNKNOWN = "It couldn't be checked where this path leads.";

// Where a path really is, also that of a file that isn't there yet.
async function real(p, hops = 0) {
  try {
    return await fs.realpath(p);
  } catch (e) {
    if (e.code !== "ENOENT" || hops > 40) throw e;
  }
  const up = path.dirname(p), to = await fs.readlink(p).catch(() => null); // a link to something that isn't there yet
  if (up === p) return p;
  const dir = await real(up, hops + 1);
  return to === null ? path.join(dir, path.basename(p)) : real(path.resolve(dir, to), hops + 1);
}

const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
// The same file under another spelling isn't somewhere else: macOS has /tmp in /private, and doesn't mind the case.
const spelled = (p) => (process.platform === "darwin" ? p.normalize("NFC").toLowerCase().replace(/^\/private(?=\/(?:tmp|var|etc)(?:\/|$))/, "") : p);
const same = (a, b) => spelled(a) === spelled(b);
const short = (p, home) => (inside(p, home) ? `~${p.slice(home.length)}` : p);

async function look(file, cwd, replaces, links) {
  const home = os.homedir(), folder = path.resolve(cwd || home), at = path.resolve(folder, file), notes = [];
  const to = await real(!links ? at : path.isAbsolute(file) ? file : `${folder}/${file}`);
  // The session's folder, or the home folder, may lie behind a link itself. That is where the person works, and nothing new.
  const base = [folder, home].find((d) => inside(at, d)), there = base && await real(base);
  if (!same(to, there ? path.join(there, path.relative(base, at)) : at)) notes.push(`A link takes this to ${short(to, home)}${inside(spelled(to), spelled(await real(folder))) ? "" : ", outside the session's folder"}.`);
  if (replaces && (await fs.stat(to).catch(() => null))?.isFile()) notes.push("There is a file here already. This replaces all of it.");
  return notes;
}

// Sentences to show with a request that reads or writes `file`. `replaces`: it writes the whole file anew. `links`: to the tool, as to a
// shell, `a/..` is the folder above the one that a link `a` leads to. Most tools take that out of a path before they look.
export async function pathNotes(file, { cwd = "", replaces = false, links = false } = {}) {
  if (typeof file !== "string" || !file) return [];
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, LIMIT_MS, [UNKNOWN]); });
  return Promise.race([look(file, cwd, replaces, links).catch(() => [UNKNOWN]), late]).finally(() => clearTimeout(timer));
}
