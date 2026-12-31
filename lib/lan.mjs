// The home-network transport: the phone app's files over plain HTTP, and a sealed API and event stream.
//
// Every API call is a POST whose body is "<id>.<sealed>". The id names the device (for /api/pair, the pairing), and the
// sealed part, under that key and bound to the path, carries { m, t, r, b }: the method the call stands for, the phone's
// clock, a fresh request id and the body. The answer is sealed under the same key and bound to that request id; each event on
// the stream is bound to the stream's request id and numbered. Someone listening on the network sees which endpoints are
// called and how much goes by, never what, and can't replay a request.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Throttle } from "./auth.mjs";
import { describe, readText, respond } from "./http.mjs";
import { allowed, fromHere, normalizeIp, placeOf } from "./net.mjs";
import { open, seal } from "./seal.mjs";

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web");
const JS = "text/javascript; charset=utf-8";

const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", JS],
  "/connections.js": ["connections.js", JS],
  "/computer.js": ["computer.js", JS],
  "/share.js": ["share.js", JS],
  "/steer.js": ["steer.js", JS],
  "/list.js": ["list.js", JS],
  "/ui.js": ["ui.js", JS],
  "/ask.js": ["ask.js", JS],
  "/pictures.js": ["pictures.js", JS],
  "/shown.js": ["shown.js", JS],
  "/large.js": ["large.js", JS],
  "/plain.js": ["plain.js", JS],
  "/words.js": ["words.js", JS],
  "/thread.js": ["thread.js", JS],
  "/notify.js": ["notify.js", JS],
  "/sync.js": ["sync.js", JS],
  "/link.js": ["link-lan.js", JS],
  "/link-base.js": ["link-base.js", JS],
  "/markdown.js": ["markdown.js", JS],
  "/seal.js": ["seal.js", JS],
  "/encode.js": ["encode.js", JS],
  "/vendor/marked.js": ["vendor/marked.js", JS],
  "/vendor/noble-ciphers/chacha.js": ["vendor/noble-ciphers/chacha.js", JS],
  "/vendor/noble-ciphers/_arx.js": ["vendor/noble-ciphers/_arx.js", JS],
  "/vendor/noble-ciphers/_poly1305.js": ["vendor/noble-ciphers/_poly1305.js", JS],
  "/vendor/noble-ciphers/utils.js": ["vendor/noble-ciphers/utils.js", JS],
  "/look.css": ["look.css", "text/css; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/fonts/panel-reference-regular.woff2": ["fonts/panel-reference-regular.woff2", "font/woff2"],
  "/fonts/panel-reference-bold.woff2": ["fonts/panel-reference-bold.woff2", "font/woff2"],
  "/mark.png": ["mark.png", "image/png"],
  "/sw.js": ["sw.js", JS],
  "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
  "/icon-192.png": ["icon-192.png", "image/png"],
  "/icon-512.png": ["icon-512.png", "image/png"],
  "/apple-touch-icon.png": ["apple-touch-icon.png", "image/png"],
  "/badge.png": ["badge.png", "image/png"],
};

export const SECURITY = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

const ENVELOPE = /^([A-Za-z0-9_-]{8,24})\.([A-Za-z0-9_-]{38,})$/;
const METHODS = new Set(["GET", "POST", "DELETE"]);
const SKEW_MS = 5 * 60e3;

// What to say about a pairing code that doesn't work, and what to do next.
const SPENT = {
  used: "That pairing code was already used. Each code pairs one browser: if it paired the wrong one, unpair that one, then type /slash-rc pair on your computer for a new code.",
  expired: "That pairing code has expired. Codes last 10 minutes: type /slash-rc pair on your computer for a new one.",
  unknown: "This computer doesn't know that pairing code. It may be from another computer, or from before slash-rc restarted. Type /slash-rc pair on the computer you want to use.",
};

// ready: resolves once the core knows its sessions. Until then requests wait, instead of being told that there are none.
export function createLanServer({ core, config, devices, pairing, version, log, onPaired = () => {}, ready = null }) {
  const throttle = new Throttle();
  const seen = new Map(); // request id -> when it arrived; a request id is refused again for 10 minutes

  function serveStatic(res, route) {
    const hit = STATIC[route];
    const file = hit && path.join(WEB, hit[0]);
    if (!file || !fs.existsSync(file)) return false;
    res.writeHead(200, { "content-type": hit[1], "cache-control": "no-cache", ...SECURITY });
    res.end(fs.readFileSync(file));
    return true;
  }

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

  // Only what doesn't open counts, and is slowed down: a paired phone gets through whatever else comes from its address, which
  // any page open in its browser can make it send.
  function refused(res, ip, error, code) {
    if (throttle.blocked(ip)) return respond(res, 429, { error: "Too many failed attempts. Try again in a few minutes.", code: "throttled" }, SECURITY);
    throttle.fail(ip);
    return respond(res, 401, { error, code }, SECURITY);
  }

  async function phone(req, res, url, ip) {
    const route = url.pathname;
    if (req.method === "GET" && serveStatic(res, route)) return;
    if (!route.startsWith("/api/") || req.method !== "POST") return respond(res, 404, "Not found", SECURITY);
    const place = placeOf(ip, config.pairFrom);
    // No phone has this computer's own address, but a command of the model's may come from there: a tool's sandbox can let it read every file, so
    // the codes and the phones' keys as well, and use the network, all without asking anybody. With them it could answer its own prompts.
    if (place === "here" && !fromHere(ip, config.allowFrom)) {
      log("refused a request from this computer itself");
      return respond(res, 403, { error: "This is the computer that slash-rc runs on. Open it on your phone.", code: "here" }, SECURITY);
    }
    const parts = ENVELOPE.exec((await readText(req, 512 * 1024)).trim());
    if (route === "/api/pair") return pair(req, res, ip, place, parts);

    const record = parts ? devices.get(parts[1]) : null;
    const key = record ? devices.keyOf(record) : null;
    const env = key ? open(key, route, parts[2]) : null;
    const unpaired = ["This phone isn't paired, or was unpaired.", "unpaired"];
    if (!env) return refused(res, ip, ...unpaired);
    const why = refusal(env);
    if (why) return respond(res, 401, { error: why, stale: true }, SECURITY);
    devices.touch(record);
    const dev = { ...devices.public(record), via: "lan", at: () => placeOf(ip, config.pairFrom) };
    const body = env.b && typeof env.b === "object" ? env.b : {};

    if (route === "/api/stream" && env.m === "GET") return stream(res, dev, key, env.r, body);
    // Without a code: something broke, and the phone can't know whether that was before or after what it asked for.
    const out = await core.api(dev, env.m, route, body).catch((e) => { log("error:", describe(e)); return { status: 500, body: { error: "Something went wrong on the computer." } }; });
    // It can have taken a moment, as a picture does that is made smaller first. Nothing goes to a phone that was removed meanwhile.
    if (!devices.get(record.id)) return respond(res, 401, { error: unpaired[0], code: unpaired[1] }, SECURITY);
    sealed(res, out.status, key, env.r, out.body);
  }

  function stream(res, dev, key, r, body) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no", ...SECURITY });
    let n = 0;
    const conn = {
      id: crypto.randomBytes(9).toString("base64url"),
      dev,
      send: (e, d) => { if (!res.writableEnded) res.write(`data: ${seal(key, `s:${r}`, { e, d, n: ++n })}\n\n`); },
      busy: () => res.writableNeedDrain,
      // A phone that has stopped reading never takes in the end either.
      close: () => { res.end(); setTimeout(() => res.destroy(), 2000).unref(); },
    };
    const alive = setInterval(() => { if (!res.writableEnded) res.write(": keepalive\n\n"); }, 20e3);
    res.on("drain", () => core.sync(conn));
    res.on("error", () => {});
    res.on("close", () => { clearInterval(alive); core.detach(conn); });
    core.attach(conn, { watch: body.watch, visible: body.visible, instead: body.instead });
  }

  // The pairing request is sealed under the pairing's key, which came from the QR code; the answer, sealed under it too,
  // carries the phone's own device key. The pairing then closes.
  async function pair(req, res, ip, place, parts) {
    if (place !== "home") {
      log("pairing refused: not from the home network");
      return respond(res, 403, { error: "Pair this phone on your home Wi-Fi, not over the VPN or the internet.", code: "network" }, SECURITY);
    }
    const key = parts ? pairing.key(parts[1]) : null;
    const env = key ? open(key, "/api/pair", parts[2]) : null;
    if (!env) {
      const why = parts && !key ? pairing.why(parts[1]) : "unknown";
      log(`pairing failed (${why})`);
      return refused(res, ip, SPENT[why], why);
    }
    const why = refusal(env);
    if (why) return respond(res, 401, { error: why, stale: true }, SECURITY);
    const app = env.b?.app === "ios" ? "ios" : "";
    let added;
    try { added = devices.add(env.b?.name, req.headers["user-agent"] || "", app); } catch (e) {
      log("a phone couldn't be paired: that couldn't be written down");
      return sealed(res, e.status, key, env.r, { error: e.message, code: e.code }); // the code is still good
    }
    pairing.consume(parts[1]);
    onPaired(added.device);
    log("phone paired on the home network");
    sealed(res, 200, key, env.r, { device: added.device, id: added.device.id, key: added.key, version });
  }

  const server = http.createServer(async (req, res) => {
    const ip = normalizeIp(req.socket.remoteAddress);
    if (!allowed(ip, config.allowFrom)) {
      log("refused a connection: not from a private address");
      req.socket.destroy();
      return;
    }
    try {
      await ready;
      await phone(req, res, new URL(req.url, "http://slash-rc.local"), ip);
    } catch (e) {
      if (req.destroyed && !req.complete) return; // the phone went away in the middle of its request
      respond(res, e.status || 500, { error: e.status ? e.message : "Something went wrong on the computer." }, SECURITY);
      if (!e.status) log("error:", describe(e));
    }
  });
  server.requestTimeout = 0; // event streams stay open
  server.headersTimeout = 20e3;
  return server;
}
