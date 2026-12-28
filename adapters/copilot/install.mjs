// Puts /slash-rc into GitHub Copilot CLI for this user: an extension of its own, two small files that point to slash-rc's. Nothing
// else in ~/.copilot is changed. To switch extensions on, and to let this one start, is for the person to do, in Copilot.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { HOME, P, commandName, readJSON, writeJSON } from "../../lib/paths.mjs";

export const app = "GitHub Copilot CLI";

const FROM = new URL("extensions/slash-rc/", import.meta.url);
const NAME = "user:slash-rc"; // what Copilot calls it
export const copilot = () => process.env.COPILOT_HOME || path.join(os.homedir(), ".copilot");
const folder = () => path.join(copilot(), "extensions", "slash-rc");

export const installed = () => fs.existsSync(path.join(folder(), "extension.mjs"));

export function install() {
  const main = pathToFileURL(path.join(P.current, "adapters", "copilot", "main.mjs")).href;
  const code = fs.readFileSync(new URL("extension.mjs", FROM), "utf8").replace(/^const main = .*$/m, () => [
    ...(process.env.SLASH_RC_HOME ? [`process.env.SLASH_RC_HOME ||= ${JSON.stringify(HOME)};`] : []),
    `const main = ${JSON.stringify(main)};`,
  ].join("\n"));
  fs.mkdirSync(folder(), { recursive: true });
  fs.copyFileSync(new URL("extension.json", FROM), path.join(folder(), "extension.json"));
  fs.writeFileSync(path.join(folder(), "extension.mjs"), code);
  return [
    `/slash-rc is in ${app} now, as an extension: ${folder()}`,
    "",
    "In Copilot, the first time:",
    "  1. /settings experimental on    Copilot's extensions are experimental, so this has to be on. It turns on Copilot's other",
    "                                  experimental features too; /experimental lists them. Copilot starts again by itself, and may ask",
    "                                  once more whether you trust the folder.",
    `  2. /slash-rc                    Copilot asks whether to launch the extension "${NAME}". The last choice, to always allow it in any`,
    "                                  repository or folder, keeps it from asking again in every session.",
    "",
    `${commandName()} uninstall copilot takes it out again.`,
  ];
}

export function uninstall() {
  if (!installed()) return [`/slash-rc isn't in ${app}.`];
  fs.rmSync(folder(), { recursive: true, force: true });
  try {
    for (const dir of [path.dirname(folder()), copilot()]) fs.rmdirSync(dir); // goes only where nothing is left
  } catch { /* the person's own things are in there */ }
  return [`/slash-rc is no longer in ${app}. A session that uses it now has it until it ends.`, ...forgotten(), "Copilot's experimental features are as they were. /settings experimental off turns them off."];
}

// Copilot keeps "always allow" for an extension among its other approvals. This one's goes with it.
function forgotten() {
  let file = path.join(copilot(), "permissions-config.json");
  if (!fs.existsSync(file)) return [];
  const all = readJSON(file, null);
  if (!all) return [`Copilot may still have it down as always allowed, in ${file}, which couldn't be read.`];
  if (!strike(all)) return [];
  file = fs.realpathSync(file);
  writeJSON(file, all, fs.statSync(file).mode & 0o777);
  return [];
}

// Takes this extension's approvals out, wherever they are, and what held nothing else. Says whether there were any.
function strike(o) {
  let any = false;
  for (const [k, v] of Object.entries(o)) {
    if (!v || typeof v !== "object") continue;
    const rest = Array.isArray(v) ? v.filter((x) => x?.extensionName !== NAME) : v;
    if (rest === v ? !strike(v) : rest.length === v.length) continue;
    any = true;
    o[k] = rest;
    if (!Object.keys(rest).length) delete o[k];
  }
  return any;
}
