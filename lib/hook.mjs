// Claude Code hook entry point: `node hook.mjs <role>`.
//
// Every role but `command` (which helps turn it on) first checks that remote control is on for this session and exits at
// once otherwise; hooks.json also skips starting Node at all when no session has it on. A hook never breaks the session:
// if the daemon can't be reached, it exits quietly and Claude Code carries on as if slash-rc weren't installed.
import fs from "node:fs";
import net from "node:net";
import crypto from "node:crypto";
import { CHATS, howToPair } from "./chat/words.mjs";
import { ONLY_YOURS, howToSignIn, whoseNow } from "./cloud/words.mjs";
import { call, callPerson, ensureDaemon, inApp, isStop, printOf, rules } from "./local.mjs";
import { P, commandName, leaveTicket, loadConfig, onFile, readSession } from "./paths.mjs";
import { pathNotes } from "./pathnotes.mjs";
import { onBlack } from "./qr.mjs";

const role = process.argv[2];
const AGAIN_MS = 30e3; // how long a prompt waits for a daemon that comes back

async function stdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    return {};
  }
}

// Resolves when all of it is out: a long one goes in pieces, and this process ends right after.
const out = (obj) => new Promise((r) => { process.stdout.write(JSON.stringify(obj), r); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const began = () => Math.round(Date.now() - process.uptime() * 1000); // when this hook started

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
function post(sock, token, text, more = {}) {
  return new Promise((resolve) => {
    const c = net.createConnection(sock);
    const lines = [];
    if (token) lines.push(JSON.stringify({ type: "auth", token }));
    lines.push(JSON.stringify({ type: "user", message: { role: "user", content: text }, ...more }));
    let ok = false;
    c.setTimeout(10e3, () => c.destroy());
    c.on("connect", () => c.end(lines.join("\n") + "\n", (err) => { ok = !err; }));
    c.on("error", () => resolve(false));
    c.on("close", () => resolve(ok));
  });
}

async function courier() {
  if (input.hook_event_name === "UserPromptExpansion" && !isRc(input.command_name)) return;
  // /slash-rc registers the session while this hook starts, so give it a moment to appear.
  // The same after a phone's /clear, until the new session is shared.
  if (!(await on({ waitMs: /^(UserPromptExpansion|SessionStart)$/.test(input.hook_event_name) ? 20e3 : 0 }))) return;
  const sock = process.env.CLAUDE_CODE_MESSAGING_SOCKET;
  const token = process.env.CLAUDE_CODE_MESSAGING_TOKEN || "";
  if (!sock) return; // this Claude Code has no inbox (too old, or bare mode): the phone can watch but not send
  const cid = crypto.randomBytes(6).toString("hex");
  const parent = process.ppid;
  const query = `sid=${encodeURIComponent(sid)}&cid=${cid}&pid=${parent}&transcript=${encodeURIComponent(input.transcript_path || "")}`;
  let backoff = 1000, met = false, kept = 0;
  for (;;) {
    if (process.ppid !== parent) return; // the session is gone
    if (!readSession(sid)) return; // turned off
    let lost = !fs.existsSync(sock);
    if (lost) {
      await sleep(2000);
      if (process.ppid !== parent) return; // Claude Code took it away itself, because it ended
      lost = !fs.existsSync(sock); // or it is there again
    } else if (Date.now() - kept > 36e5) {
      // The inbox lies in /tmp. When a disk runs full, macOS clears out what nobody has touched there for three days, sockets in use
      // included, and neither Claude Code nor a message touches it.
      const now = new Date();
      try { fs.utimesSync(sock, now, now); } catch { /* gone just now */ }
      kept = Date.now();
    }
    let r;
    try {
      r = await call("GET", `/local/courier?${query}${lost ? "&lost=1" : ""}`, undefined, { timeoutMs: 40e3 });
      backoff = 1000;
      met = true;
    } catch (e) {
      // The daemon is restarting, or stopped. The courier it knows keeps trying while the session lives, also if that was its
      // first call. One that never got through leaves that to it: there would be one more with every turn.
      met ||= e.code === "ECONNRESET";
      if (!met) return;
      await sleep(backoff);
      backoff = Math.min(backoff * 2, 15e3);
      continue;
    }
    if (r.exit) return;
    // A Stop for the turn that is running now. If this process gets to it only later, the computer having slept, say, it would be for another one.
    if (r.stop && Date.now() < r.stop.until) await post(sock, token, r.stop.text, { priority: "now" });
    if (r.messages?.length) {
      // Each message is posted once. One the inbox refused is reported, not repeated: the person decides.
      const ids = [], failed = [];
      for (const m of r.messages) ((await post(sock, token, m.text)) ? ids : failed).push(m.id);
      try { await call("POST", "/local/delivered", { sid, ids, failed }); } catch { /* the daemon marks them unknown */ }
    }
  }
}

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

// What /slash-rc does before Claude sees it. A hook's systemMessage is the one way to show the user something the model
// never sees, which is where a pairing QR code belongs. A confirmation is stopped here altogether: this hook runs only
// for a command typed at the prompt, so nothing Claude writes or puts on a schedule, and no message from a phone, can approve a
// device.
async function command() {
  if (!isRc(input.command_name)) return;
  const [sub = "on", next = ""] = String(input.command_args || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (sub === "confirm") return confirm(String(input.command_args || "").replace(/^\s*\S+/, ""));
  if (sid) leaveTicket(sid, input.command_args);
  if (inApp()) return; // which folds up what a hook says, and no phone could scan that: the skill opens a page with the code
  const turnsOn = !next || next === "on" || next === "pair", cloud = sub === "cloud" && turnsOn, chat = Object.hasOwn(CHATS, sub) && turnsOn;
  if (!cloud && !chat && sub !== "on" && sub !== "pair") return;
  await ensureDaemon();
  const st = await call("GET", "/local/status");
  if (chat) {
    if (!st.chats[sub]?.configured) return; // the skill explains
    if (next !== "pair" && st.devices.some((d) => d.via === sub)) return;
    let p;
    try {
      p = await call("POST", `/local/chat/${sub}/pair`, { sid }, { timeoutMs: 15e3 });
    } catch (e) {
      return out({ systemMessage: `slash-rc ${sub}: ${e.status ? e.message : "that took too long. Try again."}` });
    }
    return out({ systemMessage: `slash-rc ${sub}: ${howToPair(CHATS[sub], p, "Type that number here: /slash-rc confirm <number>").join("\n")}\n(If Claude is busy, run this in another terminal instead: ${commandName()} confirm <number>)` });
  }
  if (cloud) {
    if (!st.cloud?.configured) return; // the skill explains
    const paired = st.devices.some((d) => d.via === "cloud" || d.away);
    if (next !== "pair" && paired && !st.cloud.signIn) return st.cloud.account ? out({ systemMessage: `slash-rc cloud: ${whoseNow(st.cloud.account, "/slash-rc")}` }) : undefined;
    let p;
    try {
      p = await call("POST", "/local/cloud/pair", { sid, code: next === "pair" || !paired }, { timeoutMs: 20e3 });
    } catch (e) {
      return out({ systemMessage: `slash-rc cloud: ${e.status ? e.message : "the relay didn't answer in time."}` });
    }
    if (!p.page) return;
    const scan = (more = "") => `slash-rc cloud: scan with your phone's camera${more}. Works once, until ${clock(p.expires)}.\n${onBlack(p.terminalQr)}\n`, busy = `(If Claude is busy, run this in another terminal instead: ${commandName()} confirm <number>)`;
    if (p.signIn) return out({ systemMessage: `${scan(", and sign in there")}${howToSignIn(p.signIn, "/slash-rc", [busy]).join("\n")}` }); // somebody has to first
    return out({ systemMessage: `${scan()}iPhone: then Share → Add to Home Screen, and open slash-rc from there.\nYour phone then shows a 6-digit number. Type it here: /slash-rc confirm <number>\n${ONLY_YOURS}\n${busy}${p.account ? `\n${whoseNow(p.account, "/slash-rc")}` : ""}` });
  }
  if (sub === "on" && st.devices.some((d) => (d.via || "lan") === "lan")) return;
  if (st.where?.reach === "none") return; // no phone could use a code here: the skill explains
  const p = await call("POST", "/local/pair", { sid }), { fromAfar, howFar } = await import("./where.mjs");
  return out({ systemMessage: `slash-rc: scan with your phone's camera, on the same Wi-Fi. Works once, until ${clock(p.expires)}.\n${onBlack(p.terminalQr)}\niPhone: then Share → Add to Home Screen, and open slash-rc from there.\n${howFar(st.where, "/slash-rc", { cloud: !!st.cloud?.configured, chats: Object.keys(st.chats || {}).filter((id) => st.chats[id]?.configured), afar: fromAfar() })}` });
}

async function confirm(text) {
  let reason;
  try {
    const r = await call("POST", "/local/confirm", { code: text.trim().slice(0, 40), sid }, { timeoutMs: 20e3 });
    reason = r.message;
  } catch (e) {
    reason = e.status ? e.message : "slash-rc isn't running, so nobody is waiting to be let in. Start pairing again.";
  }
  return out({ decision: "block", reason: `slash-rc: ${reason}` });
}

// A session that starts again after it ended (resumed, or after a crash left its mark behind) isn't shared until
// /slash-rc is typed again.
async function start() {
  if (!(await on())) return;
  try {
    await call("POST", "/local/session/off", { sid, why: "the session was started again" }, { timeoutMs: 2000 });
  } finally {
    fs.rmSync(onFile(sid), { force: true });
  }
}

// A phone has ordered /clear, and this may be the session that came of it (lib/cleared.mjs). If so, Claude has to know how to tell the phone's messages.
async function cleared() {
  const { nonce } = await call("POST", "/local/session/cleared", { sid, pid: process.ppid, transcript: input.transcript_path }, { timeoutMs: 4000 });
  if (nonce) await out({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: ["slash-rc: the user has cleared the conversation from their phone, and remote control stays ON for this new one. You needn't say anything about it.", ...rules(nonce)].join("\n") } });
}

async function event(name, extra = {}) {
  if (!(await on())) return;
  try { await call("POST", "/local/event", { sid, event: name, prompt: input.prompt_id, transcript: input.transcript_path, ...extra }, { timeoutMs: 3000 }); } catch { /* daemon down */ }
}

// Permission prompts, questions (AskUserQuestion) and plans. Claude Code shows its own dialog at the same time, so the
// terminal stays usable whatever happens here; the first valid answer wins. Only what a subagent in the background asks for waits
// for this hook before it shows: the daemon knows, and doesn't keep it from somebody who is at the computer.
async function permission() {
  if (!(await on())) return;
  const cfg = loadConfig();
  const { tool_name, tool_input, permission_suggestions, cwd, agent_id, agent_type } = input;
  const notes = await pathNotes(tool_input?.file_path ?? tool_input?.notebook_path, { cwd, replaces: tool_name === "Write" });
  const body = { sid, tool_name, tool_input, permission_suggestions, cwd, agent_id, agent_type, notes, transcript: input.transcript_path };
  const until = Date.now() + (Math.max(cfg.permissionTimeoutSec, cfg.questionTimeoutSec) + 15) * 1000;
  let lost = 0; // since when a daemon that had this prompt has been gone
  while (Date.now() < until && (await on())) {
    try {
      const r = await callPerson("POST", "/local/permission", body, { timeoutMs: until - Date.now() });
      if (r.decision) await out({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: r.decision } });
      return;
    } catch (e) {
      // The terminal is asking anyway. If the daemon was only started again, for an update, phones get to see the prompt again.
      const nobody = e.code === "ENOENT" || e.code === "ECONNREFUSED";
      if (e.status || e.name === "AbortError" || (nobody && !lost)) return;
      if (!nobody) lost = Date.now();
      else if (Date.now() - lost > AGAIN_MS) return;
      await sleep(500);
    }
  }
}

// Outside tmux, Stop on the phone takes effect here, before the next tool runs. A hook that ends the turn this way gets no
// Stop hook after it, so say so. In a subagent it ends only that. And Claude looks at a picture that has just come from the phone
// without asking: the daemon knows which those are.
async function preToolUse() {
  if (!(await on())) return;
  const file = input.tool_name === "Read" ? input.tool_input?.file_path : "", read = typeof file === "string" && file.startsWith(`${P.pictures}/`) ? `&read=${encodeURIComponent(file)}` : "";
  let r = {};
  try { r = await call("GET", `/local/interrupt?sid=${encodeURIComponent(sid)}&prompt=${encodeURIComponent(input.prompt_id || "")}&agent=${encodeURIComponent(input.agent_id || "")}${read}`, undefined, { timeoutMs: 1500 }); } catch { /* daemon down */ }
  if (!r.interrupt) return r.allow && read ? out({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "The user has just sent this picture from their phone." } }) : undefined;
  await out({ continue: false, stopReason: "Stopped from your phone.", hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "The user stopped this from their phone." } });
  if (!input.agent_id) await event("interrupted");
}

// In Claude's desktop app a Stop from the phone comes in as a prompt (stopLine in local.mjs). By now it has ended the turn, and that was all it's for.
async function halt() {
  const { nonce } = (await on()) || {};
  if (!nonce || !isStop(input.prompt, nonce)) return;
  await out({ decision: "block", reason: "Stopped from your phone.", hookSpecificOutput: { hookEventName: "UserPromptSubmit", suppressOriginalPrompt: true } });
  await event("halted");
}

// What was typed is the start of a turn, except the one command that never reaches Claude, and a Stop. Another plugin may stop a prompt as
// well; the transcript says so, sooner or later than this, and `print` tells whether that was this prompt.
async function prompt() {
  if (/^\/(?:slash-rc:)?slash-rc\s+confirm\b/i.test(String(input.prompt || "").trim()) || isStop(input.prompt)) return;
  await event("prompt", { at: began(), print: printOf(input.prompt || "") });
}

// The session has ended, whether or not the daemon is there to hear it. A mark left behind would have every hook of every other
// session start Node for nothing.
async function end() {
  try {
    await event("end", { reason: input.reason });
  } finally {
    if (sid) fs.rmSync(onFile(sid), { force: true });
  }
}

const callOf = ({ tool_use_id: id, tool_name: tool, tool_input: input, agent_id: agent }) => ({ id, tool, input, agent });

// The subagents and workflows that go on in the background when Claude ends its turn. Commands there don't count: a server runs for good.
const atWork = (tasks) => (Array.isArray(tasks) ? tasks.filter((t) => /^(subagent|workflow)$/.test(t?.type) && /^(running|pending)$/.test(t.status)).map((t) => String(t.id)).slice(0, 200) : undefined);

const roles = {
  courier,
  command,
  start,
  cleared,
  halt,
  prompt,
  stop: () => event("stop", { helpers: atWork(input.background_tasks) }),
  failed: () => event("failed"),
  interrupted: () => event("interrupted"),
  tooldone: () => event("tooldone", { ...callOf(input), ok: true }),
  toolfailed: () => event("tooldone", { ...callOf(input), ok: false }),
  end,
  permission,
  pretool: preToolUse,
};

try {
  await roles[role]?.();
} catch {
  /* never break the session */
}
process.exit(0);
