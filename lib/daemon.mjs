// The bridge: one per user, started on demand by /slash-rc.
//
// It serves the phone app over HTTP on the LAN, with every API call and event
// sealed end to end (see auth.mjs and seal.mjs), and a local API over a Unix
// socket for the session's hooks. It reads each remote-controlled session's
// transcript and streams it to the phone; it queues the phone's messages until
// that session's courier (a child process of the session) posts them into the
// session's inbox; it holds a permission prompt or a question open until the
// phone answers.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Devices, Pairing, Throttle } from "./auth.mjs";
import { allowed, inCidr, lanSubnets, normalizeIp, preferredHost } from "./net.mjs";
import { encode, toSvg, toTerminal } from "./qr.mjs";
import { P, ensureHome, listOn, loadConfig, onFile, safeId, writeJSON } from "./paths.mjs";
import { open, seal } from "./seal.mjs";
import { TranscriptReader } from "./transcript.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "..", "web");
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8")).version;

const log = (...a) => console.log(new Date().toISOString(), ...a);
const short = (sid) => String(sid).slice(0, 8);
const rid = () => crypto.randomBytes(9).toString("base64url");

ensureHome();
const config = loadConfig();
const devices = new Devices();
const pairing = new Pairing(config.pairCodeMinutes);
const throttle = new Throttle();
const sessions = new Map();
const phones = new Set(); // open event streams: { res, device, send }

// ---------------------------------------------------------------- sessions

function nonce() {
  return crypto.randomBytes(6).toString("base64url").replace(/[-_]/g, "x");
}

const HOMEDIR = os.homedir();
const tilde = (p) => (p && (p === HOMEDIR || p.startsWith(`${HOMEDIR}/`)) ? `~${p.slice(HOMEDIR.length)}` : p || "");

function summary(s) {
  return {
    sid: s.sid,
    title: s.title || path.basename(s.cwd || "") || "Claude Code",
    cwd: tilde(s.cwd),
    state: s.pending.size ? "waiting" : s.state,
    online: s.courierSeen > Date.now() - 45e3,
    queued: s.outbox.length,
    since: s.startedAt,
    lastActivity: s.lastActivity,
    tmux: !!s.tmux?.pane,
  };
}

function openSession(info) {
  const sid = safeId(info.sid);
  let s = sessions.get(sid);
  if (!s) {
    s = {
      sid,
      nonce: info.nonce || nonce(),
      cwd: info.cwd || "",
      title: info.title || "",
      transcript: info.transcript || "",
      tmux: info.tmux || null,
      startedAt: info.startedAt || new Date().toISOString(),
      state: "idle",
      lastActivity: Date.now(),
      outbox: [],
      pending: new Map(),
      courier: null, // { cid, res }
      courierSeen: 0,
      interruptAt: 0, // when the phone asked to stop; honoured by the next tool call for a short while only
      reader: null,
    };
    sessions.set(sid, s);
  } else {
    Object.assign(s, Object.fromEntries(["cwd", "title", "transcript", "tmux"].filter((k) => info[k]).map((k) => [k, info[k]])));
  }
  if (s.transcript && !s.reader) {
    s.reader = new TranscriptReader(s.transcript, {
      nonce: s.nonce,
      onItem: (item, update) => {
        s.lastActivity = Date.now();
        broadcast("item", { sid, item, update });
        // The transcript is the surest sign a turn ended: an interrupt fires no Stop hook on every version.
        if (item.kind === "turn_end" && !s.pending.size) {
          s.state = "idle";
          s.interruptAt = 0;
          broadcast("session", summary(s));
        }
      },
    }).start();
  }
  writeJSON(onFile(sid), { sid, nonce: s.nonce, cwd: s.cwd, title: s.title, transcript: s.transcript, tmux: s.tmux, startedAt: s.startedAt });
  broadcast("session", summary(s));
  return s;
}

function closeSession(sid, why) {
  const s = sessions.get(sid);
  fs.rmSync(onFile(sid), { force: true });
  if (!s) return;
  s.reader?.stop();
  for (const p of s.pending.values()) p.finish(null);
  if (s.courier?.res) respond(s.courier.res, 200, { exit: true });
  sessions.delete(sid);
  broadcast("gone", { sid, why });
  log(`session ${short(sid)} off (${why})`);
}

// Sessions that were on when the daemon last stopped come back; their couriers reattach.
for (const info of listOn()) {
  try {
    openSession(info);
  } catch {
    /* a bad file */
  }
}

// ---------------------------------------------------------------- phone events

function broadcast(event, data) {
  for (const p of phones) p.send(event, data);
}

function dropPhone(id) {
  for (const p of phones) if (p.device === id) p.res.end();
}

const phonePresent = () => phones.size > 0;

function notify(s, title, body) {
  broadcast("notice", { sid: s.sid, title, body });
  const url = config.notify?.ntfy;
  if (!url) return;
  const req = https.request(url, { method: "POST", headers: { Title: title.replace(/[^\x20-\x7e]/g, " "), Tags: "computer" } }, (res) => res.resume());
  req.on("error", () => {});
  req.end(body.slice(0, 300));
}

// ---------------------------------------------------------------- HTTP plumbing

function respond(res, status, body, headers = {}) {
  if (res.writableEnded) return;
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": typeof body === "object" && !Buffer.isBuffer(body) ? "application/json" : "text/plain; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(data);
}

function readText(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error("too large"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function readBody(req, limit = 256 * 1024) {
  const text = await readText(req, limit);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("bad JSON"), { status: 400 });
  }
}

// ---------------------------------------------------------------- local API (hooks, couriers, CLI)

function waitFor(s, kind, data, timeoutSec, res) {
  const id = rid();
  const created = Date.now();
  const expires = created + timeoutSec * 1000;
  let done = false;
  const entry = {
    id, kind, data, created, expires,
    finish(result, why) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.pending.delete(id);
      respond(res, 200, result ?? {});
      broadcast("resolved", { sid: s.sid, id, why });
      broadcast("session", summary(s));
    },
  };
  const timer = setTimeout(() => entry.finish(null, "handed back to the terminal"), timeoutSec * 1000);
  res.on("close", () => entry.finish(null)); // the hook was cancelled (Esc, or Claude Code's own timeout)
  s.pending.set(id, entry);
  broadcast("pending", { sid: s.sid, req: publicPending(entry) });
  broadcast("session", summary(s));
  return entry;
}

const publicPending = (p) => ({ id: p.id, kind: p.kind, data: p.data, created: p.created, expires: p.expires });

async function local(req, res, url) {
  const route = url.pathname;
  if (route === "/local/ping") return respond(res, 200, { ok: true, version: VERSION, pid: process.pid });
  if (route === "/local/status") {
    return respond(res, 200, {
      version: VERSION,
      port: config.port,
      phones: phones.size,
      devices: devices.all,
      sessions: [...sessions.values()].map(summary),
      pairing: pairing.active && lastPair?.expires > Date.now() ? lastPair : null, // the latest open code, and who asked for it
    });
  }
  const body = req.method === "POST" ? await readBody(req) : {};
  const sid = body.sid || url.searchParams.get("sid");
  if (route === "/local/session/on") {
    const s = openSession(body);
    log(`session ${short(s.sid)} on (${path.basename(s.cwd || "") || "?"})`);
    return respond(res, 200, { nonce: s.nonce, devices: devices.all.length, phones: phones.size, port: config.port });
  }
  if (route === "/local/session/off") {
    closeSession(safeId(sid), body.why || "turned off");
    return respond(res, 200, { ok: true });
  }
  if (route === "/local/pair") {
    const { pid, key, expires } = pairing.create();
    const page = writePairPage(pid, key, expires);
    lastPair = { sid: body.sid || null, expires, page: page.page };
    log("pairing code issued");
    return respond(res, 200, { ...page, expires });
  }
  if (route === "/local/revoke") {
    const id = String(body.id || "");
    const ok = devices.revoke(id);
    if (ok) dropPhone(id);
    return respond(res, 200, { ok });
  }
  if (route === "/local/shutdown") {
    respond(res, 200, { ok: true });
    setTimeout(() => process.exit(0), 100);
    return;
  }
  const s = sid ? sessions.get(safeId(sid)) : null;
  if (!s) return respond(res, 200, { off: true, exit: true });
  s.lastActivity = Date.now();
  // A session turned on by its very first message had no transcript file yet, so none was found; its hooks know the path.
  const tp = body.transcript || url.searchParams.get("transcript");
  if (!s.transcript && typeof tp === "string" && path.isAbsolute(tp) && tp.endsWith(`${s.sid}.jsonl`)) {
    openSession({ sid: s.sid, transcript: tp });
    log(`session ${short(s.sid)}: transcript found`);
  }

  if (route === "/local/courier") {
    // One courier per session. A second one is told to leave while the first is still polling.
    const cid = url.searchParams.get("cid") || "";
    const now = Date.now();
    // A courier counts as alive while it holds a poll open or polled in the last few seconds (it is posting).
    if (s.courier && s.courier.cid !== cid && (s.courier.res || s.courierSeen > now - 5e3)) return respond(res, 200, { exit: true, reason: "another courier" });
    if (!s.courier || s.courier.cid !== cid) {
      // Messages handed to a courier that died before it reported back go out again.
      if (s.inflight?.length) { s.outbox.unshift(...s.inflight); s.inflight = []; }
      log(`courier attached to ${short(s.sid)}`);
    }
    s.courier = { cid, res };
    s.courierSeen = now;
    broadcast("session", summary(s));
    const deliver = () => {
      if (!s.outbox.length) return false;
      const messages = s.outbox.splice(0, s.outbox.length);
      s.inflight = messages;
      respond(res, 200, { messages: messages.map((m) => ({ id: m.id, text: `[phone ${s.nonce}] ${m.text}` })) });
      s.courier.res = null;
      return true;
    };
    if (deliver()) return;
    s.wake = () => { if (s.courier?.res === res) deliver(); };
    const t = setTimeout(() => { if (s.courier?.res === res) { s.courier.res = null; respond(res, 200, {}); } }, 25e3);
    res.on("close", () => { clearTimeout(t); if (s.courier?.res === res) s.courier.res = null; });
    return;
  }
  if (route === "/local/delivered") {
    const ids = new Set(body.ids || []);
    const failed = (s.inflight || []).filter((m) => ids.has(m.id) && !body.ok);
    if (failed.length) s.outbox.unshift(...failed);
    s.inflight = [];
    broadcast("delivered", { sid: s.sid, ids: [...ids], ok: !!body.ok, error: body.ok ? undefined : "Claude Code didn't take the message" });
    if (body.ok) { s.state = "working"; s.interruptAt = 0; }
    broadcast("session", summary(s));
    return respond(res, 200, { ok: true });
  }
  if (route === "/local/event") {
    const ev = body.event;
    // The terminal's own dialog shows alongside the phone's card. When it is answered there first, the hook that
    // asked the phone is left waiting: a tool that ran, or a turn that ended, settles it.
    if (ev === "tooldone") {
      const same = JSON.stringify(body.input ?? null);
      for (const p of s.pending.values()) if (p.kind === "permission" && p.data.tool === body.tool && JSON.stringify(p.data.input ?? null) === same) p.finish(null, "answered at the computer");
      return respond(res, 200, { ok: true });
    }
    if (ev === "stop" || ev === "interrupted") for (const p of s.pending.values()) p.finish(null, "answered at the computer");
    if (ev === "prompt") { s.state = "working"; s.interruptAt = 0; }
    if (ev === "stop" || ev === "interrupted") {
      s.state = "idle";
      s.interruptAt = 0;
      if (ev === "stop") notify(s, `Claude is done · ${summary(s).title}`, String(body.last || "").replace(/\s+/g, " ").trim() || "Ready for your next message.");
    }
    if (ev === "notification" && body.type === "idle_prompt") notify(s, `Claude is waiting · ${summary(s).title}`, String(body.message || "Waiting for your input"));
    if (ev === "end") return closeSession(s.sid, "session ended"), respond(res, 200, { ok: true });
    broadcast("session", summary(s));
    return respond(res, 200, { ok: true });
  }
  if (route === "/local/interrupt") {
    const v = s.interruptAt > Date.now() - 30e3;
    s.interruptAt = 0;
    return respond(res, 200, { interrupt: v });
  }
  if (route === "/local/permission" || route === "/local/question") {
    const kind = route.endsWith("permission") ? "permission" : "question";
    if (!devices.all.length) return respond(res, 200, {}); // nobody to ask
    const full = kind === "permission" ? config.permissionTimeoutSec : config.questionTimeoutSec;
    // With no phone connected and no push set up, nobody may see it: give the terminal its prompt back sooner.
    const wait = phonePresent() || config.notify?.ntfy ? full : Math.min(60, full);
    const data = kind === "permission"
      ? { tool: body.tool_name, input: body.tool_input, suggestions: body.permission_suggestions || [] }
      : { questions: body.questions || [] };
    waitFor(s, kind, data, wait, res);
    s.state = "waiting";
    notify(s, kind === "permission" ? `Allow ${body.tool_name}? · ${summary(s).title}` : `Claude has a question · ${summary(s).title}`,
      kind === "permission" ? describeTool(body.tool_name, body.tool_input) : String(body.questions?.[0]?.question || ""));
    return;
  }
  respond(res, 404, { error: "no such route" });
}

function describeTool(name, input = {}) {
  const v = input?.command ?? input?.file_path ?? input?.url ?? input?.pattern ?? "";
  return `${name}${v ? `: ${String(v).replace(/\s+/g, " ").slice(0, 200)}` : ""}`;
}

// ---------------------------------------------------------------- pairing page

// The QR code is shown on this computer from a file only this user can read, never served over the network: its
// link carries the pairing key.
const PAIR_PAGE = path.join(P.home, "pair.html");
let pairPageTimer = null;
let lastPair = null; // { sid, expires, page }: the /slash-rc hook's code, so the skill knows one is already on screen

function writePairPage(pid, key, expires) {
  const addr = preferredHost().address;
  const appUrl = `http://${addr}:${config.port}/`;
  const pairUrl = `${appUrl}#p=${pid}.${key}`;
  const qr = encode(pairUrl, { ecl: "M" });
  const until = new Date(expires).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pair your phone · slash-rc</title><style>
:root{color-scheme:dark}body{margin:0;background:#121110;color:#eeeae4;font:15px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}
main{max-width:460px;margin:0 auto;padding:40px 24px}h1{font-size:20px;font-weight:600;margin:0 0 8px}p{margin:0 0 12px;color:#a49d93}b{color:#eeeae4;font-weight:600}
.qr{background:#fff;border-radius:8px;padding:8px;margin:20px 0;max-width:300px}.qr svg{display:block;width:100%;height:auto}
code{font:12px/1.4 ui-monospace,"SF Mono",Menlo,monospace;color:#a49d93;word-break:break-all}
button{font:inherit;min-height:44px;padding:8px 14px;border-radius:8px;border:1px solid #3a3631;background:#2a2724;color:#eeeae4;cursor:pointer}
button:focus-visible{outline:2px solid #f4b25a;outline-offset:2px}
</style></head><body><main>
<h1>Pair your phone with slash-rc</h1>
<p>Scan this with your phone's camera, on the same Wi-Fi as this computer. On an iPhone, add it to your Home Screen when it asks, then open it from there.</p>
<div class="qr">${toSvg(qr, { border: 2 })}</div>
<p>The code works once and expires at <b>${until}</b>. It holds the key that encrypts everything between this computer and your phone, so don't share it.</p>
<p><code id="pair-link">${pairUrl}</code></p>
<p><button type="button" id="copy-pair">Copy pairing link</button></p>
<p style="font-size:13px">Opened slash-rc from your Home Screen and it says it isn't paired? Paste this link there.</p>
</main><script>
const b=document.getElementById("copy-pair"),l=document.getElementById("pair-link");
b.onclick=async()=>{try{await navigator.clipboard.writeText(l.textContent);b.textContent="Copied"}catch{const r=document.createRange();r.selectNodeContents(l);const s=getSelection();s.removeAllRanges();s.addRange(r);b.textContent="Selected — press copy"}};
</script></body></html>`;
  fs.writeFileSync(PAIR_PAGE, html, { mode: 0o600 });
  clearTimeout(pairPageTimer);
  pairPageTimer = setTimeout(removePairPage, Math.max(0, expires - Date.now())).unref();
  return { page: PAIR_PAGE, appUrl, pairUrl, terminalQr: toTerminal(qr) };
}

function removePairPage() {
  if (!pairing.active) fs.rmSync(PAIR_PAGE, { force: true });
}

// ---------------------------------------------------------------- phone API

const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/markdown.js": ["markdown.js", "text/javascript; charset=utf-8"],
  "/seal.js": ["seal.js", "text/javascript; charset=utf-8"],
  "/vendor/marked.js": ["vendor/marked.js", "text/javascript; charset=utf-8"],
  "/vendor/noble-ciphers/chacha.js": ["vendor/noble-ciphers/chacha.js", "text/javascript; charset=utf-8"],
  "/vendor/noble-ciphers/_arx.js": ["vendor/noble-ciphers/_arx.js", "text/javascript; charset=utf-8"],
  "/vendor/noble-ciphers/_poly1305.js": ["vendor/noble-ciphers/_poly1305.js", "text/javascript; charset=utf-8"],
  "/vendor/noble-ciphers/utils.js": ["vendor/noble-ciphers/utils.js", "text/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/sw.js": ["sw.js", "text/javascript; charset=utf-8"],
  "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
  "/icon.svg": ["icon.svg", "image/svg+xml"],
  "/icon-192.png": ["icon-192.png", "image/png"],
  "/icon-512.png": ["icon-512.png", "image/png"],
  "/apple-touch-icon.png": ["icon-192.png", "image/png"],
};

const SECURITY = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

function serveStatic(res, route) {
  const hit = STATIC[route];
  if (!hit) return false;
  const file = path.join(WEB, hit[0]);
  if (!fs.existsSync(file)) return false;
  res.writeHead(200, { "content-type": hit[1], "cache-control": "no-cache", ...SECURITY });
  res.end(fs.readFileSync(file));
  return true;
}

// ---------------------------------------------------------------- the sealed link
//
// Every API call is a POST whose body is "<id>.<sealed>". The id names the device (for /api/pair, the pairing), and
// the sealed part, under that key and bound to the path, carries { m, t, r, b }: the method the call stands for, the
// phone's clock, a fresh request id and the body. The answer is sealed under the same key and bound to that request
// id; each event on the stream is bound to the stream's request id and numbered. Someone listening on the network
// sees which endpoints are called and how much goes by, never what, and can't replay a request.

const ENVELOPE = /^([A-Za-z0-9_-]{8,24})\.([A-Za-z0-9_-]{38,})$/;
const METHODS = new Set(["GET", "POST", "DELETE"]);
const SKEW_MS = 5 * 60e3;
const seen = new Map(); // request id -> when it arrived; a request id is refused again for 10 minutes

// Why the opened request can't be taken, or "".
function refusal(env) {
  if (!env || typeof env.r !== "string" || !/^[A-Za-z0-9_-]{12,40}$/.test(env.r) || !Number.isFinite(env.t) || !METHODS.has(env.m)) return "The request was malformed.";
  const now = Date.now();
  if (Math.abs(now - env.t) > SKEW_MS) return "This phone's clock is more than 5 minutes off from your computer's. Turn on automatic date and time on both.";
  for (const [r, at] of seen) {
    if (at > now - 10 * 60e3) break;
    seen.delete(r);
  }
  if (seen.has(env.r)) return "That request was already received.";
  seen.set(env.r, now);
  return "";
}

const sealed = (res, status, key, r, body) => respond(res, status, seal(key, `r:${r}`, body), SECURITY);

async function phone(req, res, url, ip) {
  const route = url.pathname;
  if (req.method === "GET" && serveStatic(res, route)) return;
  if (!route.startsWith("/api/") || req.method !== "POST") return respond(res, 404, "Not found", SECURITY);
  if (throttle.blocked(ip)) return respond(res, 429, { error: "Too many failed attempts. Try again in a few minutes." }, SECURITY);
  const parts = ENVELOPE.exec((await readText(req, 512 * 1024)).trim());
  if (route === "/api/pair") return pair(req, res, ip, parts);

  const dev = parts ? devices.get(parts[1]) : null;
  const key = dev ? devices.keyOf(dev) : null;
  const env = key ? open(key, route, parts[2]) : null;
  if (!env) {
    throttle.fail(ip);
    return respond(res, 401, { error: "This phone isn't paired, or was unpaired." }, SECURITY);
  }
  const why = refusal(env);
  if (why) return respond(res, 401, { error: why, stale: true }, SECURITY);
  devices.touch(dev);

  if (route === "/api/stream" && env.m === "GET") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no", ...SECURITY });
    res.write("retry: 3000\n\n");
    let n = 0;
    const p = { res, device: dev.id, send: (e, d) => res.write(`data: ${seal(key, `s:${env.r}`, { e, d, n: ++n })}\n\n`) };
    p.send("hello", { version: VERSION });
    phones.add(p);
    const ka = setInterval(() => res.write(": keepalive\n\n"), 20e3);
    res.on("close", () => { clearInterval(ka); phones.delete(p); });
    return;
  }
  const out = await api(dev, env.m, route, env.b && typeof env.b === "object" ? env.b : {});
  sealed(res, out.status, key, env.r, out.body);
}

// The pairing request is sealed under the pairing's key, which came from the QR code; the answer, sealed under it too,
// carries the phone's own device key. The pairing then closes.
async function pair(req, res, ip, parts) {
  const from = config.pairFrom?.length ? config.pairFrom : lanSubnets();
  if (!from.some((c) => inCidr(ip, c))) {
    log(`pairing refused from ${ip}: not on the home network`);
    return respond(res, 403, { error: "Pair this phone on your home Wi-Fi, not over the VPN or the internet." }, SECURITY);
  }
  const key = parts ? pairing.key(parts[1]) : null;
  const env = key ? open(key, "/api/pair", parts[2]) : null;
  if (!env) {
    throttle.fail(ip);
    log(`pairing failed from ${ip}`);
    return respond(res, 401, { error: "That pairing code has expired or was already used. Run /slash-rc pair on your computer for a new one." }, SECURITY);
  }
  const why = refusal(env);
  if (why) return respond(res, 401, { error: why, stale: true }, SECURITY);
  pairing.consume(parts[1]);
  const added = devices.add(env.b?.name, req.headers["user-agent"] || "");
  removePairPage();
  log(`device paired: ${added.device.id} (${added.device.name})`);
  sealed(res, 200, key, env.r, { device: added.device, id: added.device.id, key: added.key });
}

// The API proper, once a request has been opened: the method it stands for, its path and its body.
async function api(dev, method, route, body) {
  const m = route.match(/^\/api\/sessions\/([A-Za-z0-9_-]{1,80})(\/[a-z]+)?$/);
  const s = m ? sessions.get(m[1]) : null;

  if (route === "/api/state" && method === "GET") {
    return { status: 200, body: {
      version: VERSION,
      device: devices.public(dev),
      sessions: [...sessions.values()].map(summary),
      pending: [...sessions.values()].flatMap((x) => [...x.pending.values()].map((p) => ({ sid: x.sid, ...publicPending(p) }))),
    } };
  }
  if (route === "/api/devices" && method === "GET") return { status: 200, body: { devices: devices.all, me: dev.id } };
  if (route === "/api/devices/me" && method === "DELETE") {
    devices.revoke(dev.id);
    dropPhone(dev.id);
    log(`device unpaired itself: ${dev.id}`);
    return { status: 200, body: { ok: true } };
  }
  const pm = route.match(/^\/api\/pending\/([A-Za-z0-9_-]{6,20})$/);
  if (pm && method === "POST") {
    for (const x of sessions.values()) {
      const p = x.pending.get(pm[1]);
      if (!p) continue;
      if (p.kind === "permission") {
        const d = body.decision;
        if (d === "allow") p.finish({ decision: { behavior: "allow" } });
        else if (d === "always") p.finish({ decision: { behavior: "allow", updatedPermissions: (p.data.suggestions || []).filter((u) => u?.type === "addRules") } });
        else if (d === "deny") p.finish({ decision: { behavior: "deny", message: String(body.message || "Denied from the phone.").slice(0, 2000) } });
        else return { status: 400, body: { error: "decision must be allow, always or deny" } };
      } else {
        if (body.answers && typeof body.answers === "object") p.finish({ answers: body.answers });
        else return { status: 400, body: { error: "answers missing" } };
      }
      log(`${p.kind} answered from ${dev.id} for ${short(x.sid)}`);
      return { status: 200, body: { ok: true } };
    }
    return { status: 404, body: { error: "That request is already answered or has expired." } };
  }
  if (!s) return { status: 404, body: { error: "That session isn't under remote control any more." } };
  if (m[2] === "/items" && method === "GET") {
    return { status: 200, body: { session: summary(s), items: s.reader ? s.reader.items.slice(-300) : [], pending: [...s.pending.values()].map(publicPending), queued: s.outbox.map((q) => ({ id: q.id, text: q.text, ts: q.ts })) } };
  }
  if (m[2] === "/send" && method === "POST") {
    const text = String(body.text || "").replace(/\r\n?/g, "\n").trim();
    if (!text) return { status: 400, body: { error: "Type a message first." } };
    if (text.length > 20000) return { status: 413, body: { error: "That message is too long (20,000 characters at most)." } };
    const q = { id: rid(), text, ts: new Date().toISOString() };
    s.outbox.push(q);
    s.wake?.();
    broadcast("session", summary(s));
    return { status: 200, body: { id: q.id, queued: true, online: summary(s).online } };
  }
  if (m[2] === "/interrupt" && method === "POST") {
    if (s.state === "idle" && !s.pending.size) return { status: 200, body: { ok: true, how: "idle" } };
    s.interruptAt = Date.now();
    for (const p of s.pending.values()) {
      p.finish(p.kind === "permission" ? { decision: { behavior: "deny", message: "The user stopped this from their phone.", interrupt: true } } : { stop: true });
    }
    let how = "at the next tool call";
    if (s.tmux?.pane) {
      const args = s.tmux.socket ? ["-S", s.tmux.socket, "send-keys", "-t", s.tmux.pane, "Escape"] : ["send-keys", "-t", s.tmux.pane, "Escape"];
      execFile("tmux", args, () => {});
      how = "now";
    }
    log(`interrupt from ${dev.id} for ${short(s.sid)} (${how})`);
    return { status: 200, body: { ok: true, how } };
  }
  if (m[2] === "/off" && method === "POST") {
    closeSession(s.sid, "turned off from the phone");
    return { status: 200, body: { ok: true } };
  }
  return { status: 404, body: { error: "no such route" } };
}

// ---------------------------------------------------------------- servers

function guard(handler) {
  return async (req, res) => {
    const ip = normalizeIp(req.socket.remoteAddress);
    if (!allowed(ip, config.allowFrom)) {
      log(`refused ${ip}: not a private address`);
      req.socket.destroy();
      return;
    }
    try {
      await handler(req, res, new URL(req.url, "http://slash-rc.local"), ip);
    } catch (e) {
      respond(res, e.status || 500, { error: e.status ? e.message : "Something went wrong on the computer." });
      if (!e.status) log("error:", e.stack || e.message);
    }
  };
}

const server = http.createServer(guard(phone));
server.requestTimeout = 0; // event streams stay open
server.headersTimeout = 20e3;

const localServer = http.createServer(async (req, res) => {
  try {
    await local(req, res, new URL(req.url, "http://local"));
  } catch (e) {
    respond(res, e.status || 500, { error: e.message });
  }
});
localServer.requestTimeout = 0;

function listenAll() {
  fs.rmSync(P.sock, { force: true });
  localServer.on("error", (e) => { log(`can't open the local socket ${P.sock}: ${e.code || e.message}`); process.exit(1); });
  localServer.listen(P.sock, () => fs.chmodSync(P.sock, 0o600));
  server.on("error", (e) => {
    log(`can't listen on port ${config.port}: ${e.code || e.message}. Set "port" in ${P.config}.`);
    process.exit(1);
  }).listen(config.port, config.bind);
  fs.writeFileSync(P.pid, String(process.pid), { mode: 0o600 });
  log(`slash-rc ${VERSION} listening: http ${config.bind}:${config.port}, local ${P.sock}`);
}

function shutdown() {
  for (const p of phones) p.res.end();
  fs.rmSync(P.sock, { force: true });
  fs.rmSync(P.pid, { force: true });
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// Sessions whose courier has been gone for a day are taken as ended without a goodbye (a crash, a kill -9).
setInterval(() => {
  const cutoff = Date.now() - 24 * 3600e3;
  for (const s of sessions.values()) if (s.courierSeen && s.courierSeen < cutoff && s.lastActivity < cutoff) closeSession(s.sid, "no sign of the session for a day");
}, 10 * 60e3).unref();

listenAll();
