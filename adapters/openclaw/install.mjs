// Puts /slash-rc into OpenClaw: OpenClaw's own command for plugins does it, with the folder plugin/ here, by way of
// ~/.slash-rc/current, which follows updates. OpenClaw asks before it takes a plugin, and a person answers that, not this.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { P, commandName } from "../../lib/paths.mjs";

export const app = "OpenClaw";

const PLUGIN = path.join(P.current, "adapters", "openclaw", "plugin");
const settings = () => process.env.OPENCLAW_CONFIG_PATH || path.join(process.env.OPENCLAW_STATE_DIR || path.join(os.homedir(), ".openclaw"), "openclaw.json");
const read = () => { try { return fs.readFileSync(settings(), "utf8"); } catch { return ""; } };
const tilde = (p) => (p.startsWith(`${os.homedir()}${path.sep}`) ? `~${p.slice(os.homedir().length)}` : p);

function openclaw(...args) {
  const { error, status } = spawnSync("openclaw", args, { stdio: "inherit" });
  if (error) throw new Error("The openclaw command wasn't found here, so nothing was changed. If OpenClaw is on this computer, run this where openclaw works.");
  return status === 0;
}

export function installed() {
  return read().includes(JSON.stringify(PLUGIN));
}

export function install() {
  const before = read();
  if (!installed()) {
    if (!process.stdin.isTTY) throw new Error(`OpenClaw asks before it takes a plugin, so this needs a terminal: ${commandName()} install openclaw`);
    console.log("OpenClaw asks two things now: whether to take a plugin that isn't from its own store, and whether to accept what it may do.\n");
    if (!openclaw("plugins", "install", "--link", PLUGIN) || !installed()) throw new Error("OpenClaw didn't take the plugin. It says why above.");
  }
  return [
    `OpenClaw has /slash-rc now: ${tilde(settings())} names ${tilde(PLUGIN)}.`,
    ...(/^\s*\/[/*]/m.test(before) && !/^\s*\/[/*]/m.test(read()) ? [`OpenClaw writes that file without comments. The old one, with yours, is ${tilde(settings())}.bak.`] : []),
    "Open a session with openclaw tui or in the dashboard, send a first message, and type /slash-rc.",
  ];
}

export function uninstall() {
  if (!installed()) return ["OpenClaw has no /slash-rc from here. Nothing was changed."];
  if (!openclaw("plugins", "uninstall", "slash-rc", "--force") || installed()) throw new Error("OpenClaw didn't take the plugin out. It says why above.");
  return ["Took /slash-rc out of OpenClaw."];
}
