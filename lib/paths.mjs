// Where slash-rc keeps its state, and its settings.
//
// Everything lives under one directory that only the user can read (0700):
// the paired devices and their keys, one file per session that has remote control on, pictures from phones, copies of the files that a tool sent to
// its person, the daemon's socket and log.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { places } from "./cloud/public.mjs";

export const HOME = process.env.SLASH_RC_HOME || path.join(os.homedir(), ".slash-rc");

export const P = {
  home: HOME,
  config: path.join(HOME, "config.json"),
  devices: path.join(HOME, "devices.json"),
  on: path.join(HOME, "on"), // one file per session with remote control on; hooks gate on this folder
  sock: path.join(HOME, "rcd.sock"),
  pid: path.join(HOME, "rcd.pid"),
  log: path.join(HOME, "rcd.log"),
  cmd: path.join(HOME, "slash-rc"), // the command, at a path that survives plugin updates
  current: path.join(HOME, "current"), // a link to slash-rc's files, for what is installed in other tools
  clearing: path.join(HOME, "clearing"), // there while a phone's /clear is under way (cleared.mjs); a hook gates on it
  letIn: path.join(HOME, "let-in.json"), // who was let in during the last day (`entered` in core.mjs)
  copies: path.join(HOME, "copies"), // every place where those are, or were, a line for each
  pictures: path.join(HOME, "pictures"), // what phones have sent, a folder for each session (pictures.mjs)
  shown: path.join(HOME, "shown"), // … and what the tool has sent, or a smaller picture of it (shown.mjs)
};

// ---- where slash-rc's own files are
//
// A computer can have them more than once: a tool that takes plugins from the internet has a copy of its own, and deletes it when
// slash-rc is taken out there. The other tools may have been going by way of that one. So each copy that somebody uses is written
// down, and whatever has none of its own uses the newest that is still there.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), BIN = path.join(ROOT, "bin");
const has = (dir, ...file) => fs.existsSync(path.join(dir, ...file));
const all = (dir) => has(dir, "bin", "slash-rc.mjs") && has(dir, "lib", "daemon.mjs") && has(dir, "web", "index.html");
// Claude Code only marks the files of a plugin that was taken out or updated, and deletes them days later.
const there = (dir) => all(dir) && !has(dir, ".orphaned_at");
const versionOf = (dir) => readJSON(path.join(dir, "package.json"), {}).version || "0";

export function older(a, b) {
  const [x, y] = [a, b].map((v) => String(v).split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
}

// Whether everything is still where this runs from.
export const whole = () => all(ROOT);

function linked() {
  try { return fs.readlinkSync(P.current); } catch { return ""; } // none yet
}

// Whether there is a link at all, and whether what goes by way of it gets anywhere.
export const listed = () => !!linked();
export const leads = () => there(linked());

function written() {
  try { return fs.readFileSync(P.copies, "utf8").split("\n").filter((d) => path.isAbsolute(d)); } catch { return []; }
}

export function writeCopy() {
  const known = written();
  if (known.at(-1) === ROOT) return;
  try {
    fs.writeFileSync(`${P.copies}.${process.pid}`, [...known.filter((d) => d !== ROOT && has(d)), ROOT, ""].join("\n"), { mode: 0o600 });
    fs.renameSync(`${P.copies}.${process.pid}`, P.copies);
  } catch { /* it is only for later */ }
}

// The newest copy, or "" if slash-rc isn't installed anywhere any more. Of several that are as new, the one in use stays, or with
// mine this one. An update that Claude Code has fetched lies beside the version before it.
export function newest(mine = false) {
  let beside = [];
  if (!there(ROOT)) try { beside = fs.readdirSync(path.dirname(ROOT)).map((d) => path.join(path.dirname(ROOT), d)); } catch { /* that is gone, too */ }
  const copies = [...(mine ? [ROOT] : []), linked(), ROOT, ...written(), ...beside].filter((d) => d && there(d));
  return copies.reduce((best, d) => (best && !older(versionOf(best), versionOf(d)) ? best : d), "");
}

// A plugin's commands are on the PATH of Claude's shell only, so the daemon keeps a launcher where people can find it, and the link.
// An update of Node or of the plugin can take away the files the launcher names; it then looks for others.
export function writeLauncher(node = process.execPath, mine = false) {
  writeCopy();
  const q = (v) => `'${v.replaceAll("'", `'\\''`)}'`;
  const root = newest(mine) || ROOT;
  fs.writeFileSync(P.cmd, [
    "#!/bin/sh",
    ...(process.env.SLASH_RC_HOME ? [`SLASH_RC_HOME=${q(HOME)}; export SLASH_RC_HOME`] : []),
    `node=${q(node)}; main=${q(path.join(root, "bin", "slash-rc.mjs"))}`,
    '[ -x "$node" ] || node=$(command -v node) || { echo "slash-rc needs Node 20 or later: https://nodejs.org" >&2; exit 127; }',
    `[ -f "$main" ] || main=$(ls -t ${q(path.dirname(root))}/*/bin/slash-rc.mjs 2>/dev/null | head -n 1)`,
    `[ -f "$main" ] || while read -r at; do main=$at/bin/slash-rc.mjs; [ ! -f "$main" ] || break; done 2>/dev/null <${q(P.copies)}`,
    '[ -f "$main" ] || { echo "slash-rc is no longer where it was installed. Install it again." >&2; exit 127; }',
    'exec "$node" "$main" "$@"',
    "",
  ].join("\n"), { mode: 0o700 });
  if (linked() === root) return;
  const link = `${P.current}.${process.pid}`;
  fs.rmSync(link, { force: true });
  fs.symlinkSync(root, link);
  fs.renameSync(link, P.current);
}

// What to type in a terminal: `slash-rc` when it is on the PATH there, else the launcher.
export function commandName() {
  const found = (process.env.PATH || "").split(path.delimiter).some((d) => d && path.resolve(d) !== BIN && !d.includes(`${path.sep}plugins${path.sep}`) && fs.existsSync(path.join(d, "slash-rc")));
  if (found) return "slash-rc";
  const home = os.homedir();
  return P.cmd.startsWith(`${home}${path.sep}`) ? `~${P.cmd.slice(home.length)}` : P.cmd;
}

// The sockets lie in slash-rc's own folder and nowhere else. In /tmp, where paths are short, a command in a tool's sandbox can put one of its own,
// and answer for the daemon. The longest path that a socket can have is 103 bytes on macOS, and an adapter's name is a little longer than the daemon's.
const LONGEST = 99;

export function ensureHome() {
  if (Buffer.byteLength(P.sock) > LONGEST) throw new Error(`the path of slash-rc's folder is too long for this system: ${P.home}. Set SLASH_RC_HOME to a shorter one, in your shell's profile, and start your tool again.`);
  for (const d of [P.home, P.on]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    // Neither the folder nor a link to it may be somebody else's.
    if (process.getuid && [fs.lstatSync(d), fs.statSync(d)].some((st) => st.uid !== process.getuid())) throw new Error(`${d} belongs to another user`);
    fs.chmodSync(d, 0o700);
  }
}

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
    service: "", // push.example.org, for an iPhone app that you built yourself (docs/push.md)
  },
  cloud: {
    relay: "", // wss://relay.example.org/v1, a relay you or someone you trust runs
    app: "", // https://app.example.org/, where the phone app for that relay lives
    invite: "", // if that relay asks for one
    account: "", // https://account.example.org, where people sign in, if that relay takes only the computers of people with an account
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
  const c = readJSON(P.config, {});
  for (const k of ["pairFrom", "allowFrom"]) if (k in c) c[k] = [c[k]].flat().filter((x) => typeof x === "string").flatMap((x) => x.split(",")).map((x) => x.trim()).filter(Boolean); // networks written without the brackets of a list are meant as well
  // Claude Code ends a hook that takes longer (hooks/hooks.json says when). A phone would then have a prompt that nobody waits for.
  for (const k of ["permissionTimeoutSec", "questionTimeoutSec"]) if (k in c) c[k] = c[k] > 0 ? Math.min(c[k], DEFAULTS[k]) : DEFAULTS[k];
  return { ...DEFAULTS, ...c, notify: { ...DEFAULTS.notify, ...(c.notify || {}) }, cloud: places({ ...DEFAULTS.cloud, ...(c.cloud || {}) }), chat: { ...DEFAULTS.chat, ...(c.chat || {}) } };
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
