// Where slash-rc keeps its state, and its settings.
//
// Everything lives under one directory that only the user can read (0700):
// the local CA and server certificate, the paired devices (token hashes only),
// one file per session that has remote control on, the daemon's socket and log.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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
  ca: path.join(HOME, "ca"),
  tls: path.join(HOME, "tls"),
  on: path.join(HOME, "on"), // one file per session with remote control on; hooks gate on this folder
  sock: sockPath(),
  pid: path.join(HOME, "rcd.pid"),
  log: path.join(HOME, "rcd.log"),
};

export function ensureHome() {
  for (const d of [P.home, P.ca, P.tls, P.on, path.dirname(P.sock)]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    const st = fs.statSync(d);
    if (process.getuid && st.uid !== process.getuid()) throw new Error(`${d} belongs to another user`);
    fs.chmodSync(d, 0o700);
  }
}

export const DEFAULTS = {
  port: 9443, // HTTPS: the phone app and its API
  httpPort: 9480, // plain HTTP: only the CA certificate and a redirect, so a phone can trust the CA first
  bind: "0.0.0.0", // requests from public addresses are refused whatever the bind (see net.mjs)
  hostnames: [], // extra names for the certificate; the machine's own names and LAN addresses are always in it
  pairFrom: [], // CIDRs a phone may pair from; empty means the LANs of this machine's physical interfaces
  allowFrom: [], // extra CIDRs allowed to use the app besides private, VPN (CGNAT/ULA) and loopback ranges
  permissionTimeoutSec: 600, // how long a permission prompt waits for the phone before the terminal shows it
  questionTimeoutSec: 600,
  pairCodeMinutes: 10,
  notify: { ntfy: "" }, // optional ntfy topic URL for push notifications, e.g. https://ntfy.example.org/my-topic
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
  return { ...DEFAULTS, ...c, notify: { ...DEFAULTS.notify, ...(c.notify || {}) } };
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
