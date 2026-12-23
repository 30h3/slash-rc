// The bridge: one per user, started on demand by /rc.
//
// It serves the phone app over HTTPS on the LAN, and a local API over a Unix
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
import { caFingerprint, caPem, ensureTls, mobileconfig } from "./tls.mjs";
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
const phones = new Set(); // open event streams: { res, device }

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
  const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const p of phones) p.res.write(line);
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

function readBody(req, limit = 256 * 1024) {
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
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("bad JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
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
      fingerprint: caFingerprint(),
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
    const { code, expires } = pairing.create();
    const page = writePairPage(code, expires);
    log("pairing code issued");
    return respond(res, 200, { ...page, expires, fingerprint: caFingerprint() });
  }
  if (route === "/local/revoke") return respond(res, 200, { ok: devices.revoke(String(body.id || "")) });
  if (route === "/local/shutdown") {
    respond(res, 200, { ok: true });
    setTimeout(() => process.exit(0), 100);
    return;
  }
  const s = sid ? sessions.get(safeId(sid)) : null;
  if (!s) return respond(res, 200, { off: true, exit: true });
  s.lastActivity = Date.now();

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

// The QR codes are shown on this computer from a file only this user can read, never served over the network.
const PAIR_PAGE = path.join(P.home, "pair.html");
let pairPageTimer = null;

function writePairPage(code, expires) {
  const host = preferredHost();
  const addr = host.address;
  const trustUrl = `http://${addr}:${config.httpPort}/`;
  const appUrl = `https://${addr}:${config.port}/`;
  const pairUrl = `${appUrl}#pair=${code}`;
  const qrTrust = encode(trustUrl, { ecl: "M" });
  const qrPair = encode(pairUrl, { ecl: "M" });
  const fp = caFingerprint();
  const until = new Date(expires).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pair your phone · slash-rc</title><style>
:root{color-scheme:dark}body{margin:0;background:#121110;color:#eeeae4;font:15px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:40px 24px}h1{font-size:20px;font-weight:600;margin:0 0 4px}p{margin:0 0 12px;color:#a49d93}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:24px;margin-top:24px}
section{background:#1f1d1b;border:1px solid #2e2b27;border-radius:12px;padding:20px}h2{font-size:16px;font-weight:600;margin:0 0 4px;color:#eeeae4}
.qr{background:#fff;border-radius:8px;padding:8px;margin:16px 0;max-width:280px}.qr svg{display:block;width:100%;height:auto}
code{font:12px/1.4 ui-monospace,"SF Mono",Menlo,monospace;color:#a49d93;word-break:break-all}.n{color:#f4b25a;font-weight:600}
</style></head><body><main>
<h1>Pair your phone with slash-rc</h1>
<p>Use your phone's camera. Your phone must be on the same Wi-Fi as this computer. The pairing code works once and expires at ${until}.</p>
<div class="grid">
<section><h2><span class="n">1</span> Trust this computer (first time only)</h2><p>Opens a page that installs slash-rc's certificate on your phone.</p>
<div class="qr">${toSvg(qrTrust, { border: 2 })}</div><code>${trustUrl}</code></section>
<section><h2><span class="n">2</span> Pair</h2><p>Opens slash-rc on your phone and pairs it. Add it to your Home Screen from the share menu.</p>
<div class="qr">${toSvg(qrPair, { border: 2 })}</div><code>${appUrl}</code></section>
</div>
<p style="margin-top:24px">Certificate fingerprint, to compare with step 1 on the phone:<br><code>${fp}</code></p>
</main></body></html>`;
  fs.writeFileSync(PAIR_PAGE, html, { mode: 0o600 });
  clearTimeout(pairPageTimer);
  pairPageTimer = setTimeout(removePairPage, Math.max(0, expires - Date.now())).unref();
  return { page: PAIR_PAGE, appUrl, trustUrl, pairUrl, terminalQr: toTerminal(qrPair) };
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
  "/vendor/marked.js": ["vendor/marked.js", "text/javascript; charset=utf-8"],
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
  const hit = STATIC[route] || (route === "/pair" ? STATIC["/"] : null);
  if (!hit) return false;
  const file = path.join(WEB, hit[0]);
  if (!fs.existsSync(file)) return false;
  res.writeHead(200, { "content-type": hit[1], "cache-control": route === "/sw.js" ? "no-cache" : "no-cache", ...SECURITY });
  res.end(fs.readFileSync(file));
  return true;
}

function bearer(req) {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

async function phone(req, res, url, ip) {
  const route = url.pathname;
  if (req.method === "GET" && serveStatic(res, route)) return;
  if (!route.startsWith("/api/")) return respond(res, 404, "Not found", SECURITY);
  if (throttle.blocked(ip)) return respond(res, 429, { error: "Too many failed attempts. Try again in a few minutes." }, SECURITY);

  if (route === "/api/pair" && req.method === "POST") {
    const from = config.pairFrom?.length ? config.pairFrom : lanSubnets();
    if (!from.some((c) => inCidr(ip, c))) {
      log(`pairing refused from ${ip}: not on the home network`);
      return respond(res, 403, { error: "Pair this phone on your home Wi-Fi, not over the VPN or the internet." }, SECURITY);
    }
    const body = await readBody(req, 4096);
    if (!pairing.consume(body.code)) {
      throttle.fail(ip);
      log(`pairing failed from ${ip}`);
      return respond(res, 401, { error: "That pairing code has expired or was already used. Run /rc pair for a new one." }, SECURITY);
    }
    const { token, device } = devices.add(body.name, req.headers["user-agent"] || "");
    removePairPage();
    log(`device paired: ${device.id} (${device.name})`);
    return respond(res, 200, { token, device }, SECURITY);
  }

  const dev = devices.check(bearer(req));
  if (!dev) {
    throttle.fail(ip);
    return respond(res, 401, { error: "This phone isn't paired, or was unpaired." }, SECURITY);
  }
  devices.touch(dev);
  const m = route.match(/^\/api\/sessions\/([A-Za-z0-9_-]{1,80})(\/[a-z]+)?$/);
  const s = m ? sessions.get(m[1]) : null;

  if (route === "/api/state" && req.method === "GET") {
    return respond(res, 200, {
      version: VERSION,
      device: devices.public(dev),
      sessions: [...sessions.values()].map(summary),
      pending: [...sessions.values()].flatMap((x) => [...x.pending.values()].map((p) => ({ sid: x.sid, ...publicPending(p) }))),
    }, SECURITY);
  }
  if (route === "/api/stream" && req.method === "GET") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no", ...SECURITY });
    res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ version: VERSION })}\n\n`);
    const p = { res, device: dev.id };
    phones.add(p);
    const ka = setInterval(() => res.write(": keepalive\n\n"), 20e3);
    res.on("close", () => { clearInterval(ka); phones.delete(p); });
    return;
  }
  if (route === "/api/devices" && req.method === "GET") return respond(res, 200, { devices: devices.all, me: dev.id }, SECURITY);
  if (route === "/api/devices/me" && req.method === "DELETE") {
    devices.revoke(dev.id);
    log(`device unpaired itself: ${dev.id}`);
    return respond(res, 200, { ok: true }, SECURITY);
  }
  const pm = route.match(/^\/api\/pending\/([A-Za-z0-9_-]{6,20})$/);
  if (pm && req.method === "POST") {
    const body = await readBody(req, 64 * 1024);
    for (const x of sessions.values()) {
      const p = x.pending.get(pm[1]);
      if (!p) continue;
      if (p.kind === "permission") {
        const d = body.decision;
        if (d === "allow") p.finish({ decision: { behavior: "allow" } });
        else if (d === "always") p.finish({ decision: { behavior: "allow", updatedPermissions: (p.data.suggestions || []).filter((u) => u?.type === "addRules") } });
        else if (d === "deny") p.finish({ decision: { behavior: "deny", message: String(body.message || "Denied from the phone.").slice(0, 2000) } });
        else return respond(res, 400, { error: "decision must be allow, always or deny" }, SECURITY);
      } else {
        if (body.answers && typeof body.answers === "object") p.finish({ answers: body.answers });
        else return respond(res, 400, { error: "answers missing" }, SECURITY);
      }
      log(`${p.kind} answered from ${dev.id} for ${short(x.sid)}`);
      return respond(res, 200, { ok: true }, SECURITY);
    }
    return respond(res, 404, { error: "That request is already answered or has expired." }, SECURITY);
  }
  if (!s) return respond(res, 404, { error: "That session isn't under remote control any more." }, SECURITY);
  if (m[2] === "/items" && req.method === "GET") {
    return respond(res, 200, { session: summary(s), items: s.reader ? s.reader.items.slice(-300) : [], pending: [...s.pending.values()].map(publicPending), queued: s.outbox.map((q) => ({ id: q.id, text: q.text, ts: q.ts })) }, SECURITY);
  }
  if (m[2] === "/send" && req.method === "POST") {
    const body = await readBody(req);
    const text = String(body.text || "").replace(/\r\n?/g, "\n").trim();
    if (!text) return respond(res, 400, { error: "Type a message first." }, SECURITY);
    if (text.length > 20000) return respond(res, 413, { error: "That message is too long (20,000 characters at most)." }, SECURITY);
    const q = { id: rid(), text, ts: new Date().toISOString() };
    s.outbox.push(q);
    s.wake?.();
    broadcast("session", summary(s));
    return respond(res, 200, { id: q.id, queued: true, online: summary(s).online }, SECURITY);
  }
  if (m[2] === "/interrupt" && req.method === "POST") {
    if (s.state === "idle" && !s.pending.size) return respond(res, 200, { ok: true, how: "idle" }, SECURITY);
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
    return respond(res, 200, { ok: true, how }, SECURITY);
  }
  if (m[2] === "/off" && req.method === "POST") {
    closeSession(s.sid, "turned off from the phone");
    return respond(res, 200, { ok: true }, SECURITY);
  }
  respond(res, 404, { error: "no such route" }, SECURITY);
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
      await handler(req, res, new URL(req.url, "https://slash-rc.local"), ip);
    } catch (e) {
      respond(res, e.status || 500, { error: e.status ? e.message : "Something went wrong on the computer." });
      if (!e.status) log("error:", e.stack || e.message);
    }
  };
}

function trustPage(host) {
  const fp = caFingerprint();
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Trust slash-rc</title><style>body{font:16px/1.5 -apple-system,system-ui,sans-serif;background:#121110;color:#eeeae4;margin:0;padding:24px;max-width:36rem}
a{color:#f4b25a}a.b{display:block;background:#f0a43a;color:#1d1407;text-decoration:none;font-weight:600;padding:12px 16px;border-radius:8px;margin:12px 0;text-align:center;min-height:44px}
code{font:12px/1.4 ui-monospace,Menlo,monospace;word-break:break-all;color:#a49d93}ol{padding-left:1.2em}li{margin:8px 0}</style></head><body>
<h1 style="font-size:20px">Trust this computer</h1>
<p>slash-rc uses its own certificate so your phone can talk to this computer privately. Install it once.</p>
<a class="b" href="/ca.mobileconfig">iPhone or iPad: get the profile</a>
<a class="b" href="/ca.crt">Android or other: get the certificate</a>
<ol><li><b>iPhone:</b> Settings → Profile Downloaded → Install. Then Settings → General → About → Certificate Trust Settings → turn on <i>slash-rc CA</i>.</li>
<li><b>Android:</b> Settings → Security → Encryption &amp; credentials → Install a certificate → CA certificate.</li>
<li>Then go back to the pairing code on your computer and scan the second QR code.</li></ol>
<p>Check that this matches what your computer shows:</p><p><code>${fp}</code></p>
<p><a href="https://${host}:${config.port}/">Open slash-rc</a> once you've paired.</p></body></html>`;
}

const tls = ensureTls(config.hostnames);
const httpsServer = https.createServer({ key: tls.key, cert: tls.cert, minVersion: "TLSv1.2" }, guard(phone));
httpsServer.requestTimeout = 0; // event streams and long polls stay open
httpsServer.headersTimeout = 20e3;

const plain = http.createServer(guard(async (req, res, url) => {
  const host = (req.headers.host || "").replace(/:\d+$/, "").replace(/[^A-Za-z0-9.:[\]-]/g, "");
  if (url.pathname === "/ca.crt") return respond(res, 200, caPem(), { "content-type": "application/x-x509-ca-cert", "content-disposition": "attachment; filename=slash-rc-ca.crt" });
  if (url.pathname === "/ca.mobileconfig") return respond(res, 200, mobileconfig(), { "content-type": "application/x-apple-aspen-config", "content-disposition": "attachment; filename=slash-rc.mobileconfig" });
  if (url.pathname === "/" || url.pathname === "/trust") return respond(res, 200, trustPage(host), { "content-type": "text/html; charset=utf-8", ...SECURITY, "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" });
  respond(res, 302, "", { location: `https://${host}:${config.port}${url.pathname}` });
}));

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
  const fail = (name, port) => (e) => {
    log(`can't listen on ${name} port ${port}: ${e.code || e.message}. Set "${name === "HTTPS" ? "port" : "httpPort"}" in ${P.config}.`);
    process.exit(1);
  };
  httpsServer.on("error", fail("HTTPS", config.port)).listen(config.port, config.bind);
  plain.on("error", fail("HTTP", config.httpPort)).listen(config.httpPort, config.bind);
  fs.writeFileSync(P.pid, String(process.pid), { mode: 0o600 });
  log(`slash-rc ${VERSION} listening: https ${config.bind}:${config.port}, http ${config.bind}:${config.httpPort}, local ${P.sock}`);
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
  const stale = Date.now() - 24 * 3600e3;
  for (const s of sessions.values()) if (s.courierSeen && s.courierSeen < stale && s.lastActivity < stale) closeSession(s.sid, "no sign of the session for a day");
}, 10 * 60e3).unref();

listenAll();
