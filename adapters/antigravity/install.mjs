// Puts /slash-rc into the Antigravity CLI (agy): two links in the folders where it looks for a person's own plugins and skills. Both lead
// here, by way of ~/.slash-rc/current, which follows updates. The plugin has the hooks, and the skill is the command: a skill inside a
// plugin would be /slash-rc:slash-rc. None of the person's settings, hooks or permissions are touched.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { P } from "../../lib/paths.mjs";

export const app = "Antigravity";

const OLDEST = "1.5.30"; // before that, a hook that leaves a call to agy's own permission check refused it
const HERE = path.join(P.current, "adapters", "antigravity");
const LINKS = ["plugin", "skill"].map((what) => ({ to: path.join(HERE, what), at: path.join(os.homedir(), ".gemini", "config", `${what}s`, "slash-rc") }));
const tilde = (p) => (p.startsWith(`${os.homedir()}${path.sep}`) ? `~${p.slice(os.homedir().length)}` : p);
const ours = ({ at, to }) => { try { return fs.readlinkSync(at) === to; } catch { return false; } };

// "" if agy isn't found, or doesn't say.
function version() {
  const dirs = [...(process.env.PATH || "").split(path.delimiter).filter(path.isAbsolute), path.join(os.homedir(), ".local", "bin")];
  const agy = dirs.map((d) => path.join(d, "agy")).find((f) => fs.existsSync(f));
  try {
    return /\d+\.\d+\.\d+/.exec(execFileSync(agy, ["--version"], { encoding: "utf8", timeout: 10e3, stdio: ["ignore", "pipe", "ignore"] }))?.[0] || "";
  } catch {
    return "";
  }
}

export const installed = () => LINKS.every(ours);

export function install() {
  const v = version();
  if (v && v.localeCompare(OLDEST, "en", { numeric: true }) < 0) throw new Error(`This is Antigravity CLI ${v}. slash-rc needs ${OLDEST} or later: agy update. Nothing was changed.`);
  const missing = LINKS.filter((l) => !ours(l)), taken = missing.find((l) => fs.lstatSync(l.at, { throwIfNoEntry: false }));
  if (taken) throw new Error(`There is something else at ${tilde(taken.at)}. Nothing was changed.`);
  for (const { at, to } of missing) {
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.symlinkSync(to, at);
  }
  return [
    "Antigravity CLI has /slash-rc now, by two links:",
    ...LINKS.map(({ at, to }) => `  ${tilde(at)} → ${tilde(to)}`),
    ...(v ? [] : [`The agy command wasn't found, so its version wasn't checked. It has to be ${OLDEST} or later.`]),
    "Start agy, again if it is open, and type /slash-rc.",
  ];
}

export function uninstall() {
  const gone = LINKS.filter(ours);
  if (!gone.length) return ["Antigravity CLI has no /slash-rc from here. Nothing was changed."];
  for (const { at } of gone) {
    fs.unlinkSync(at);
    try { fs.rmdirSync(path.dirname(at)); } catch { /* it has others */ }
  }
  return [`Took /slash-rc out of Antigravity CLI: ${gone.map(({ at }) => tilde(at)).join(" and ")} ${gone.length > 1 ? "are" : "is"} gone.`];
}
