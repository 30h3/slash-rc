// Puts /slash-rc into Hermes Agent: a folder among its plugins, with links to the two files here, by way of ~/.slash-rc/current, which
// follows updates. Hermes only loads what is on a list in its settings, and its own command puts the plugin there. The same command takes
// both away again. It wouldn't if the folder itself were a link.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { P } from "../../lib/paths.mjs";

export const app = "Hermes Agent";

const SOURCE = path.join(P.current, "adapters", "hermes", "plugin"), FILES = ["plugin.yaml", "__init__.py"];
const home = () => process.env.HERMES_HOME || path.join(os.homedir(), ".hermes");
const folder = () => path.join(home(), "plugins", "slash-rc");
const tilde = (p) => (p.startsWith(`${os.homedir()}${path.sep}`) ? `~${p.slice(os.homedir().length)}` : p);

const program = () => [...(process.env.PATH || "").split(path.delimiter).filter(path.isAbsolute), path.join(os.homedir(), ".local", "bin"), path.join(home(), "bin")]
  .map((d) => path.join(d, "hermes")).find((f) => fs.existsSync(f));

// "" if it doesn't say.
function version(file) {
  try {
    return /\bv?(\d+\.\d+\.\d+)/.exec(execFileSync(file, ["--version"], { encoding: "utf8", timeout: 30e3, stdio: ["ignore", "pipe", "ignore"] }))?.[1] || "";
  } catch {
    return "";
  }
}

// The first time, Hermes gets what its plugins need from the internet, which can take a minute. What it says goes to the person.
const hermes = (args, says = "inherit") => spawnSync(program() || "hermes", ["plugins", ...args, "slash-rc"], { stdio: ["ignore", says, says], timeout: 10 * 60e3 }).status === 0;

export function installed() {
  try { return FILES.every((f) => fs.readlinkSync(path.join(folder(), f)) === path.join(SOURCE, f)); } catch { return false; }
}

export function install() {
  const file = program(), v = file ? version(file) : "", [major, minor] = v.split(".").map(Number);
  if (v && (major < 1 || (major === 1 && minor < 1))) throw new Error(`This is Hermes ${v}, and slash-rc needs 1.1 or later. To update it: hermes update. Nothing was changed.`);
  if (!fs.existsSync(home())) throw new Error(`There is no Hermes here: ${tilde(home())} doesn't exist. Start it once first. Nothing was changed.`);
  const again = installed();
  if (!again) {
    if (fs.lstatSync(folder(), { throwIfNoEntry: false })) throw new Error(`There is something else at ${tilde(folder())}. Nothing was changed.`);
    fs.mkdirSync(folder(), { recursive: true });
    for (const f of FILES) fs.symlinkSync(path.join(SOURCE, f), path.join(folder(), f));
  }
  if (again && file) hermes(["disable"], "ignore"); // it may have been updated. Hermes loads it anew when it was off, and its gateway goes on meanwhile
  const on = file && hermes(["enable"]);
  return [
    `Hermes has slash-rc among its plugins now: ${tilde(folder())}, with links to ${tilde(SOURCE)}.`,
    ...(on ? ["It is on, too. Type /slash-rc in Hermes, also in one that is open already."]
      : [`${file ? "But Hermes didn't turn it on." : "The hermes command wasn't found, so it isn't on yet."} Type this yourself, and then /slash-rc in Hermes: hermes plugins enable slash-rc`]),
    "Unless you changed that, Hermes waits 5 minutes for a permission and 90 seconds for an answer, and then goes on without. To have an hour for both:",
    "  hermes config set approvals.timeout 3600",
    "  hermes config set agent.clarify_timeout 3600",
  ];
}

export function uninstall() {
  if (!installed()) return ["Hermes has no /slash-rc from here. Nothing was changed."];
  const out = program() && hermes(["remove"]);
  if (installed()) {
    for (const f of [...FILES, "__pycache__"]) fs.rmSync(path.join(folder(), f), { recursive: true, force: true });
    if (!fs.readdirSync(folder()).length) fs.rmdirSync(folder());
  }
  return [
    `Took /slash-rc out of Hermes: ${tilde(folder())} is gone${out ? ", and so is its entry in Hermes' settings" : ""}.`,
    ...(out ? [] : [`Hermes didn't take it off its list. It does no harm there. To do that yourself, take the line "- slash-rc" out of ${tilde(path.join(home(), "config.yaml"))}.`]),
  ];
}
