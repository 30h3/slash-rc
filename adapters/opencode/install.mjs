// Puts /slash-rc into OpenCode: a link in its plugins folder that leads here, by way of ~/.slash-rc/current, which follows updates.
// None of OpenCode's settings are touched. It ignores a link that leads nowhere, so nothing complains if slash-rc is deleted.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { P, listOn } from "../../lib/paths.mjs";
import { sameProcess } from "../../lib/process.mjs";

export const app = "OpenCode";

const TARGET = path.join(P.current, "adapters", "opencode");
const plugins = () => path.join(process.env.OPENCODE_CONFIG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "opencode"), "plugins");
const link = () => path.join(plugins(), "slash-rc");
const tilde = (p) => (p.startsWith(`${os.homedir()}${path.sep}`) ? `~${p.slice(os.homedir().length)}` : p);

// "" if there is none to be found, or it doesn't say.
function version(name) {
  const dirs = [...(process.env.PATH || "").split(path.delimiter).filter(path.isAbsolute), path.join(os.homedir(), ".opencode", "bin")];
  const program = dirs.map((d) => path.join(d, name)).find((f) => fs.existsSync(f));
  try {
    return /\d+\.\d+\.\d+\S*/.exec(execFileSync(program, ["--version"], { encoding: "utf8", timeout: 10e3, stdio: ["ignore", "pipe", "ignore"] }))?.[0] || "";
  } catch {
    return "";
  }
}

export function installed() {
  try { return fs.readlinkSync(link()) === TARGET; } catch { return false; }
}

export function install() {
  const v = ["opencode", "opencode2"].map(version).filter(Boolean).sort().at(-1); // version 1 can be there beside version 2
  if (v?.startsWith("1.")) throw new Error(`This is OpenCode ${v}. slash-rc needs OpenCode 2, which is a different program inside: https://opencode.ai. Nothing was changed.`);
  if (!installed()) {
    if (fs.lstatSync(link(), { throwIfNoEntry: false })) throw new Error(`There is something else at ${tilde(link())}. Nothing was changed.`);
    fs.mkdirSync(plugins(), { recursive: true });
    fs.symlinkSync(TARGET, link());
  }
  return [
    `OpenCode has /slash-rc now: ${tilde(link())}, a link to ${tilde(TARGET)}.`,
    ...(v ? [] : ["The opencode command wasn't found, so its version wasn't checked. It has to be OpenCode 2."]),
    "Start OpenCode, send a first message, and type /slash-rc.",
  ];
}

// Sessions that are still shared end with it: nothing would be left in OpenCode to turn them off.
export async function uninstall() {
  for (const s of listOn()) if (s.harness?.id === "opencode" && s.pid && (await sameProcess(s.pid, s.born))) process.kill(s.pid, "SIGTERM");
  if (!installed()) return ["OpenCode has no /slash-rc from here. Nothing was changed."];
  fs.unlinkSync(link());
  try { fs.rmdirSync(plugins()); } catch { /* it has others */ }
  return [`Took /slash-rc out of OpenCode: ${tilde(link())} is gone.`];
}
