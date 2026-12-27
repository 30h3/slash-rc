// Where slash-rc keeps its state, and its settings.
//
// Everything lives under one directory that only the user can read (0700):
// the paired devices and their keys, one file per session that has remote control on, the daemon's socket and log.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HOME = process.env.SLASH_RC_HOME || path.join(os.homedir(), ".slash-rc");

// A Unix socket path must stay under about 104 bytes on macOS. A long state path gets its socket in a short
// per-user folder under /tmp instead, named after the state folder so two of them never share one.
function sockPath() {
  const p = path.join(HOME, "rcd.sock");
  if (Buffer.byteLength(p) < 100) return p;
  const tag = crypto.createHash("sha256").update(HOME).digest("hex").slice(0, 12);
  return path.join("/tmp", `slash-rc-${process.getuid?.() ?? "u"}-${tag}`, "rcd.sock");
}

export const P = {
  home: HOME,
  config: path.join(HOME, "config.json"),
  devices: path.join(HOME, "devices.json"),
  on: path.join(HOME, "on"), // one file per session with remote control on; hooks gate on this folder
  sock: sockPath(),
  pid: path.join(HOME, "rcd.pid"),
  log: path.join(HOME, "rcd.log"),
  cmd: path.join(HOME, "slash-rc"), // the command, at a path that survives plugin updates
  current: path.join(HOME, "current"), // a link to this version's files, for what is installed in other tools
};

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin");

// A plugin's commands are on the PATH of Claude's shell only, so the daemon keeps a launcher where people can find it. An
// update of Node or of the plugin can take away the files it names; it then looks for the ones that took their place.
export function writeLauncher(node = process.execPath) {
  const q = (v) => `'${v.replaceAll("'", `'\\''`)}'`;
  const root = path.resolve(BIN, "..");
  fs.writeFileSync(P.cmd, [
    "#!/bin/sh",
    ...(process.env.SLASH_RC_HOME ? [`SLASH_RC_HOME=${q(HOME)}; export SLASH_RC_HOME`] : []),
    `node=${q(node)}; main=${q(path.join(root, "bin", "slash-rc.mjs"))}`,
    '[ -x "$node" ] || node=$(command -v node) || { echo "slash-rc needs Node 20 or later: https://nodejs.org" >&2; exit 127; }',
    `[ -f "$main" ] || main=$(ls -t ${q(path.dirname(root))}/*/bin/slash-rc.mjs 2>/dev/null | head -n 1)`,
    '[ -f "$main" ] || { echo "slash-rc is no longer where it was installed. Install it again." >&2; exit 127; }',
    'exec "$node" "$main" "$@"',
    "",
  ].join("\n"), { mode: 0o700 });
  try {
    if (fs.readlinkSync(P.current) === root) return;
  } catch { /* none yet */ }
  const link = `${P.current}.${process.pid}`;
  fs.rmSync(link, { force: true });
  fs.symlinkSync(root, link);
  fs.renameSync(link, P.current);
}

// Whether slash-rc is still there, where this runs from or in another version beside that, where the launcher looks too: "yes", "gone",
// or "marked" once it was taken out of Claude Code, which only marks a plugin's files then and deletes them days later.
export function installed(root = path.resolve(BIN, "..")) {
  const has = (dir, file) => fs.existsSync(path.join(dir, file)), marked = (dir) => has(dir, ".orphaned_at"), main = path.join("bin", "slash-rc.mjs");
  if (has(root, main) && !marked(root)) return "yes";
  let beside = [];
  try { beside = fs.readdirSync(path.dirname(root)).map((d) => path.join(path.dirname(root), d)); } catch { /* that is gone, too */ }
  const there = beside.filter((dir) => has(dir, main));
  return !there.length ? "gone" : there.every(marked) ? "marked" : "yes";
}

// What to type in a terminal: `slash-rc` when it is on the PATH there, else the launcher.
export function commandName() {
  const found = (process.env.PATH || "").split(path.delimiter).some((d) => d && path.resolve(d) !== BIN && !d.includes(`${path.sep}plugins${path.sep}`) && fs.existsSync(path.join(d, "slash-rc")));
  if (found) return "slash-rc";
  const home = os.homedir();
  return P.cmd.startsWith(`${home}${path.sep}`) ? `~${P.cmd.slice(home.length)}` : P.cmd;
}

export function ensureHome() {
  for (const d of [P.home, P.on, path.dirname(P.sock)]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    // Neither the folder nor a link to it, which anybody can leave in /tmp, may be somebody else's.
    if (process.getuid && [fs.lstatSync(d), fs.statSync(d)].some((st) => st.uid !== process.getuid())) throw new Error(`${d} belongs to another user`);
    fs.chmodSync(d, 0o700);
  }
}

// The public Slash-RC Cloud, and the page about it. The app at that address only talks to that relay, so whoever
// runs a relay of their own names both addresses in config.json. An empty "relay" there turns Cloud off.
export const PUBLIC = { relay: "wss://relay.slash-rc.ai/v1", app: "https://app.slash-rc.ai/", page: "https://slash-rc.ai" };

export const DEFAULTS = {
  port: 9480, // HTTP: the phone app and its sealed API
  bind: "0.0.0.0", // requests from public addresses are refused whatever the bind (see net.mjs)
  pairFrom: [], // CIDRs a phone may pair from; empty means the LANs of this machine's physical interfaces
  allowFrom: [], // extra CIDRs allowed to use the app besides private, VPN (CGNAT/ULA) and loopback ranges
  permissionTimeoutSec: 3600, // how long a phone can answer a prompt, an hour at most; the terminal's own dialog stays open regardless
  questionTimeoutSec: 3600,
  pairCodeMinutes: 10,
  notify: {
    ntfy: "", // an ntfy topic URL, e.g. https://ntfy.example.org/my-topic
    ntfyDetail: false, // say which project and what it wants, instead of only that something does
    delaySec: 10, // a notification goes only if nobody has answered after this long
  },
  cloud: {
    relay: PUBLIC.relay, // or wss://relay.example.org/v1, one that you or someone you trust runs
    app: PUBLIC.app, // or https://app.example.org/, where the phone app for that relay lives
    invite: "", // if that relay asks for one
  },
  chat: {
    show: "answers", // in a chat app: "answers", "all" (each step too) or "alerts" (prompts, and when a turn is over)
    aloud: false, // Slack only: with true a notification has a message's words, which is also all that Slack's screen reader reads out
    hubs: {}, // a company's bot for everybody: { "gchat": "https://hub.example.org" }. `slash-rc gchat join` does the same for one computer
  },
};

export function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

// Written to a temp file and renamed, so a reader never sees half a file.
export function writeJSON(file, data, mode = 0o600) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode });
  fs.renameSync(tmp, file);
}

export function loadConfig() {
  const c = readJSON(P.config, {}), own = c.cloud || {};
  // Claude Code ends a hook that takes longer (hooks/hooks.json says when). A phone would then have a prompt that nobody waits for.
  for (const k of ["permissionTimeoutSec", "questionTimeoutSec"]) if (k in c) c[k] = c[k] > 0 ? Math.min(c[k], DEFAULTS[k]) : DEFAULTS[k];
  const cloud = "relay" in own || "app" in own ? { relay: "", app: "", invite: "", ...own } : { ...DEFAULTS.cloud, ...own }; // both addresses, or neither
  return { ...DEFAULTS, ...c, notify: { ...DEFAULTS.notify, ...(c.notify || {}) }, cloud, chat: { ...DEFAULTS.chat, ...(c.chat || {}) } };
}

// Changes one part of config.json and leaves the rest as the person wrote it.
export function saveConfig(section, values) {
  const c = readJSON(P.config, null);
  if (!c && fs.existsSync(P.config)) throw new Error(`${P.config} isn't valid JSON. Fix it first.`);
  writeJSON(P.config, { ...c, [section]: { ...c?.[section], ...values } });
}

// What a person typed after /slash-rc, left by the hook for typed commands for the command that the skill runs right after it.
// Claude can run that command as well, and in the turn that /slash-rc begins nobody is asked about it. So it does what was typed,
// once, and nothing else.
const ticket = (sid) => path.join(P.home, `typed-${safeId(sid)}.json`);
const words = (text) => String(text || "").trim().toLowerCase().split(/\s+/).join(" ");

export function leaveTicket(sid, text) {
  ensureHome();
  writeJSON(ticket(sid), { words: words(text), at: Date.now() });
}

export function takeTicket(sid, text) {
  const mine = `${ticket(sid)}.${process.pid}`;
  try { fs.renameSync(ticket(sid), mine); } catch { return false; } // only one can have it
  const t = readJSON(mine, null);
  fs.rmSync(mine, { force: true });
  return t?.words === words(text) && Math.abs(Date.now() - t.at) < 120e3;
}

export const onFile = (sid) => path.join(P.on, `${safeId(sid)}.json`);

// Session ids are UUIDs; anything else is refused before it becomes a path.
export function safeId(sid) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(sid))) throw new Error("bad session id");
  return String(sid);
}

export function readSession(sid) {
  try {
    return readJSON(onFile(sid), null);
  } catch {
    return null;
  }
}

export function listOn() {
  try {
    return fs.readdirSync(P.on).filter((f) => f.endsWith(".json")).map((f) => readJSON(path.join(P.on, f), null)).filter(Boolean);
  } catch {
    return [];
  }
}
