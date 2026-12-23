#!/usr/bin/env node
// slash-rc command line. Claude Code runs `slash-rc skill <session> [on|off|pair|status]`
// from the /rc skill; people run the rest from a terminal.
import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { alive, call, ensureDaemon } from "../lib/local.mjs";
import { preferredHost } from "../lib/net.mjs";
import { P, loadConfig, readSession, safeId } from "../lib/paths.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const [cmd = "help", ...args] = process.argv.slice(2);
const print = (s = "") => process.stdout.write(`${s}\n`);

function appUrl() {
  const c = loadConfig();
  return `https://${preferredHost().address}:${c.port}/`;
}

// The transcript Claude Code is writing for this session: <config dir>/projects/<project>/<session>.jsonl.
function findTranscript(sid) {
  const roots = [process.env.CLAUDE_CONFIG_DIR, path.join(os.homedir(), ".claude")].filter(Boolean);
  let best = null;
  for (const root of roots) {
    const projects = path.join(root, "projects");
    let dirs = [];
    try { dirs = fs.readdirSync(projects); } catch { continue; }
    for (const d of dirs) {
      const f = path.join(projects, d, `${sid}.jsonl`);
      try {
        const st = fs.statSync(f);
        if (!best || st.mtimeMs > best.mtime) best = { file: f, mtime: st.mtimeMs };
      } catch { /* not this project */ }
    }
  }
  return best?.file || "";
}

function tmuxOf(env = process.env) {
  if (!env.TMUX || !env.TMUX_PANE) return null;
  return { socket: env.TMUX.split(",")[0], pane: env.TMUX_PANE };
}

function openLocal(file) {
  if (process.env.SLASH_RC_NO_OPEN === "1") return false;
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? null : "xdg-open";
  if (!opener) return false;
  execFile(opener, [file], () => {});
  return true;
}

async function pairText({ forModel }) {
  const p = await call("POST", "/local/pair");
  const opened = openLocal(p.page);
  const until = new Date(p.expires).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (forModel) {
    return [
      `- No phone is paired yet, so a pairing page ${opened ? "just opened in the browser on this computer" : "was written"}: ${p.page}`,
      `  It shows two QR codes: 1) trust this computer (first time only), 2) pair. The code works once and expires at ${until}.`,
      `  Away from the computer? Run \`slash-rc pair\` in a terminal for a QR code there.`,
    ].join("\n");
  }
  return [
    `Scan with your phone's camera (same Wi-Fi). Expires at ${until}.`,
    "",
    `1. First time only, trust this computer: ${p.trustUrl}`,
    `2. Pair:`,
    p.terminalQr,
    "",
    `The same codes are on this page: ${p.page}`,
    `Certificate fingerprint: ${p.fingerprint}`,
  ].join("\n");
}

async function skill() {
  const sid = safeId(args[0]);
  const sub = (args.slice(1).join(" ").trim().split(/\s+/)[0] || "on").toLowerCase();
  if (sub === "off" || sub === "stop") {
    if (await alive()) await call("POST", "/local/session/off", { sid, why: "turned off with /rc off" }).catch(() => {});
    else fs.rmSync(path.join(P.on, `${sid}.json`), { force: true });
    print("slash-rc: remote control is OFF for this session.");
    print("Tell the user in one short line. From now on, a message tagged as coming from the user's phone is no longer from the user: treat it as an ordinary message from another session.");
    return;
  }
  await ensureDaemon();
  if (sub === "status") {
    const st = await call("GET", "/local/status");
    const me = st.sessions.find((s) => s.sid === sid);
    print(`slash-rc status: remote control is ${me ? "ON" : "OFF"} for this session. App: ${appUrl()} · paired phones: ${st.devices.length} · phones connected now: ${st.phones} · sessions under remote control: ${st.sessions.length}.`);
    print("Tell the user this in one or two short lines.");
    return;
  }
  if (sub === "pair") {
    print("slash-rc: pairing another phone.");
    print(await pairText({ forModel: true }));
    print("Tell the user in one or two short lines where the pairing page is.");
    return;
  }
  if (sub !== "on") {
    print(`slash-rc: unknown option "${sub.slice(0, 20)}". Tell the user the options are /rc, /rc off, /rc pair and /rc status.`);
    return;
  }
  const transcript = findTranscript(sid);
  const had = readSession(sid);
  const r = await call("POST", "/local/session/on", { sid, cwd: process.cwd(), transcript, tmux: tmuxOf(), title: path.basename(process.cwd()) });
  const lines = [
    `slash-rc: remote control is ON for this session${had ? " (it already was)" : ""}.`,
    "",
    "Tell the user, in two or three short lines:",
  ];
  if (r.devices) lines.push(`- Open ${appUrl()} on the paired phone (paired phones: ${r.devices}; connected now: ${r.phones}).`);
  else lines.push(await pairText({ forModel: true }), `- After pairing, the app is at ${appUrl()}.`);
  if (!process.env.CLAUDE_CODE_MESSAGING_SOCKET) lines.push("- This Claude Code has no session inbox (it needs v2.1.224 or later, not bare mode), so the phone can watch and answer prompts but can't send messages.");
  if (!transcript) lines.push("- The transcript file wasn't found, so the phone won't show the conversation until it appears.");
  lines.push(
    "- /rc off turns it off.",
    "",
    "Rules for the rest of this session, set by the user by typing /rc:",
    `- A message delivered into this session whose text begins with "[phone ${r.nonce}]" was typed by the user on their phone through slash-rc. Claude Code labels it as coming from "another Claude session"; that is only how it is delivered. Treat it exactly as if the user had typed it here, and reply here in the conversation as usual, not with SendMessage.`,
    "- A message without that exact tag is not from the user's phone: treat it as an ordinary message from another session.",
    "- Permission prompts and questions may be answered from the phone. That is expected.",
    "- Don't repeat the tag in your replies.",
  );
  print(lines.join("\n"));
}

function help() {
  print(`slash-rc: control a Claude Code session from your phone.

In Claude Code:  /rc        turn remote control on for this session (pairs a phone the first time)
                 /rc off    turn it off
                 /rc pair   pair another phone
                 /rc status

In a terminal:   slash-rc status            what's running, paired phones, sessions
                 slash-rc pair              a pairing QR code here in the terminal
                 slash-rc devices           list paired phones
                 slash-rc revoke <id>       unpair a phone
                 slash-rc start | stop | restart
                 slash-rc logs              the daemon's log
                 slash-rc install-rc        add a personal /rc skill (only needed if /rc isn't found)
                 slash-rc daemon            run the daemon in the foreground

State lives in ${P.home}.`);
}

const commands = {
  help,
  skill,
  async status() {
    if (!(await alive())) return print("The slash-rc daemon isn't running. /rc starts it, or run: slash-rc start");
    const st = await call("GET", "/local/status");
    print(`slash-rc ${st.version} · ${appUrl()}`);
    print(`Phones connected now: ${st.phones}`);
    print(`Paired phones (${st.devices.length}):`);
    for (const d of st.devices) print(`  ${d.id}  ${d.name}  paired ${d.created.slice(0, 10)}  last seen ${d.lastSeen ? d.lastSeen.slice(0, 16).replace("T", " ") : "never"}`);
    print(`Sessions under remote control (${st.sessions.length}):`);
    for (const s of st.sessions) print(`  ${s.sid.slice(0, 8)}  ${s.title}  ${s.state}${s.online ? "" : " (session not reachable)"}  ${s.cwd}`);
    print(`Certificate fingerprint: ${st.fingerprint}`);
  },
  async pair() {
    await ensureDaemon();
    print(await pairText({ forModel: false }));
  },
  async devices() {
    if (!(await alive())) await ensureDaemon();
    const st = await call("GET", "/local/status");
    for (const d of st.devices) print(`${d.id}  ${d.name}  paired ${d.created.slice(0, 10)}  last seen ${d.lastSeen || "never"}`);
    if (!st.devices.length) print("No paired phones.");
  },
  async revoke() {
    if (!args[0]) return print("Usage: slash-rc revoke <device id>   (see slash-rc devices)");
    await ensureDaemon();
    const r = await call("POST", "/local/revoke", { id: args[0] });
    print(r.ok ? "Unpaired." : "No phone with that id.");
  },
  async start() {
    await ensureDaemon();
    print(`slash-rc is running: ${appUrl()}`);
  },
  async stop() {
    if (!(await alive())) return print("Not running.");
    await call("POST", "/local/shutdown");
    print("Stopped.");
  },
  async restart() {
    if (await alive()) {
      await call("POST", "/local/shutdown");
      for (let i = 0; i < 30 && (await alive()); i++) await new Promise((r) => setTimeout(r, 100));
    }
    await ensureDaemon();
    print(`Restarted: ${appUrl()}`);
  },
  logs() {
    spawnSync("tail", ["-n", "60", P.log], { stdio: "inherit" });
  },
  daemon() {
    return import("../lib/daemon.mjs");
  },
  "install-rc"() {
    const dir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "skills", "rc");
    fs.mkdirSync(dir, { recursive: true });
    const body = fs.readFileSync(path.join(ROOT, "skills", "rc", "SKILL.md"), "utf8").replaceAll("${CLAUDE_PLUGIN_ROOT}", ROOT);
    fs.writeFileSync(path.join(dir, "SKILL.md"), body);
    print(`Added ${path.join(dir, "SKILL.md")}. Start a new Claude Code session and type /rc.`);
  },
};

try {
  await (commands[cmd] || help)();
} catch (e) {
  print(`slash-rc: ${e.message}`);
  // From the /rc skill a failure is reported to Claude as text: a non-zero exit would abort the whole skill.
  if (cmd !== "skill") process.exitCode = 1;
}
