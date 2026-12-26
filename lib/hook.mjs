// Claude Code hook entry point: `node hook.mjs <role>`.
//
// Every role but qr (which helps turn it on) first checks that remote control
// is on for this session and exits at once otherwise; hooks.json also skips starting Node at all when no
// session has it on. A hook never breaks the session: if the daemon can't be
// reached, it exits quietly and Claude Code carries on as if slash-rc weren't
// installed.
import fs from "node:fs";
import net from "node:net";
import crypto from "node:crypto";
import { call, ensureDaemon } from "./local.mjs";
import { loadConfig, readSession } from "./paths.mjs";
import { onBlack } from "./qr.mjs";

const role = process.argv[2];

async function stdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    return {};
  }
}

const out = (obj) => process.stdout.write(JSON.stringify(obj));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const input = await stdin();
const sid = input.session_id;
const isRc = (name) => /^(?:slash-rc:)?slash-rc$/.test(String(name || ""));

async function on({ waitMs = 0 } = {}) {
  if (!sid) return null;
  const until = Date.now() + waitMs;
  for (;;) {
    let s = null;
    try { s = readSession(sid); } catch { return null; }
    if (s || Date.now() >= until) return s;
    await sleep(250);
  }
}

// Posts one message into this session's inbox. The courier is a child of the session, which is what lets Claude Code
// deliver it even in a session that bypasses permission prompts.
function post(sock, token, text) {
  return new Promise((resolve) => {
    const c = net.createConnection(sock);
    const lines = [];
    if (token) lines.push(JSON.stringify({ type: "auth", token }));
    lines.push(JSON.stringify({ type: "user", message: { role: "user", content: text } }));
    let ok = false;
    c.setTimeout(10e3, () => c.destroy());
    c.on("connect", () => c.end(lines.join("\n") + "\n", () => { ok = true; }));
    c.on("error", () => resolve(false));
    c.on("close", () => resolve(ok));
  });
}

async function courier() {
  if (input.hook_event_name === "UserPromptExpansion" && !isRc(input.command_name)) return;
  // /slash-rc registers the session while this hook starts, so give it a moment to appear.
  if (!(await on({ waitMs: input.hook_event_name === "UserPromptExpansion" ? 15e3 : 0 }))) return;
  const sock = process.env.CLAUDE_CODE_MESSAGING_SOCKET;
  const token = process.env.CLAUDE_CODE_MESSAGING_TOKEN || "";
  if (!sock) return; // this Claude Code has no inbox (too old, or bare mode): the phone can watch but not send
  const cid = crypto.randomBytes(6).toString("hex");
  const parent = process.ppid;
  let backoff = 1000;
  for (;;) {
    if (process.ppid !== parent || !fs.existsSync(sock)) return; // the session is gone
    if (!readSession(sid)) return; // turned off
    let r;
    try {
      r = await call("GET", `/local/courier?sid=${encodeURIComponent(sid)}&cid=${cid}&transcript=${encodeURIComponent(input.transcript_path || "")}`, undefined, { timeoutMs: 40e3 });
      backoff = 1000;
    } catch {
      await sleep(backoff); // the daemon is restarting, or stopped; keep trying while the session lives
      backoff = Math.min(backoff * 2, 15e3);
      continue;
    }
    if (r.exit) return;
    if (r.messages?.length) {
      let ok = true;
      for (const m of r.messages) ok = (await post(sock, token, m.text)) && ok;
      try { await call("POST", "/local/delivered", { sid, ids: r.messages.map((m) => m.id), ok }); } catch { /* the daemon will see it in the transcript */ }
    }
  }
}

// /slash-rc shows the pairing QR code in the terminal, right under the command. A hook's systemMessage is the one way to
// show the user something the model never sees, and this hook runs before the skill does.
async function qr() {
  if (!isRc(input.command_name)) return;
  const sub = (String(input.command_args || "").trim().split(/\s+/)[0] || "on").toLowerCase();
  if (sub !== "on" && sub !== "pair") return;
  await ensureDaemon();
  if (sub === "on" && (await call("GET", "/local/status")).devices.length) return;
  const p = await call("POST", "/local/pair", { sid });
  const until = new Date(p.expires).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  out({ systemMessage: `slash-rc: scan with your phone's camera, on the same Wi-Fi. Works once, until ${until}.\n${onBlack(p.terminalQr)}\niPhone: then Share → Add to Home Screen, and open slash-rc from there.` });
}

async function event(name, extra = {}) {
  if (!(await on())) return;
  try { await call("POST", "/local/event", { sid, event: name, transcript: input.transcript_path, ...extra }, { timeoutMs: 3000 }); } catch { /* daemon down */ }
}

async function permission() {
  if (!(await on())) return;
  const cfg = loadConfig();
  try {
    const r = await call("POST", "/local/permission", { sid, tool_name: input.tool_name, tool_input: input.tool_input, permission_suggestions: input.permission_suggestions }, { timeoutMs: (cfg.permissionTimeoutSec + 15) * 1000 });
    if (r.decision) out({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: r.decision } });
  } catch { /* no answer: the terminal asks as usual */ }
}

// A hook that ends the turn this way gets no Stop hook after it, so say so here.
async function stopped(stop) {
  out(stop);
  try { await call("POST", "/local/event", { sid, event: "interrupted" }, { timeoutMs: 1500 }); } catch { /* daemon down */ }
}

async function preToolUse() {
  if (!(await on())) return;
  const stop = { continue: false, stopReason: "Stopped from your phone.", hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "The user stopped this from their phone." } };
  try {
    const i = await call("GET", `/local/interrupt?sid=${encodeURIComponent(sid)}`, undefined, { timeoutMs: 1500 });
    if (i.interrupt) return stopped(stop);
  } catch { return; }
  if (input.tool_name !== "AskUserQuestion") return;
  const cfg = loadConfig();
  try {
    const r = await call("POST", "/local/question", { sid, questions: input.tool_input?.questions || [] }, { timeoutMs: (cfg.questionTimeoutSec + 15) * 1000 });
    if (r.stop) return stopped(stop);
    if (r.answers) out({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { ...input.tool_input, answers: r.answers } } });
  } catch { /* no answer: the terminal asks as usual */ }
}

const roles = {
  courier,
  qr,
  prompt: () => event("prompt"),
  stop: () => event("stop", { last: String(input.last_assistant_message || "").slice(0, 400) }),
  notification: () => event("notification", { type: input.notification_type, message: String(input.message || "").slice(0, 300) }),
  interrupted: () => event("interrupted"),
  tooldone: () => event("tooldone", { tool: input.tool_name, input: input.tool_input }),
  end: () => event("end"),
  permission,
  pretool: preToolUse,
};

try {
  await roles[role]?.();
} catch {
  /* never break the session */
}
process.exit(0);
