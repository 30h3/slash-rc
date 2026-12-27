#!/usr/bin/env node
// Puts load on a real relay process, from synthetic pairs that run the phone's and the computer's own connection code (sign-in,
// encryption, heartbeats, reconnecting), and measures what it costs. Only the session behind each computer is made up.
//
//   node relay/tools/load.mjs --pairs 100 [--rate 4] [--seconds 15] [--idle 60] [--only idle,active,…] [--json out.json]
//
// Or on a relay of yours that runs already, through whatever is in front of it. An invite has to be good for as many computers as
// there are pairs. Without --metrics it can't say what the relay itself used. It runs the gentle parts only, unless --only names
// others, and people who are connected share the line with it.
//
//   node relay/tools/load.mjs --pairs 10 --relay wss://relay.example.org/v1 --origin https://app.example.org --invite rc1.… \
//        [--metrics http://127.0.0.1:9090/metrics]
//
// --rate is kB a second that each computer writes, --each how many messages of 60 kB wait for every phone that has stopped
// reading. The idle part takes a minute, since the slowest heartbeat is every 30 s.
//
// Without --relay everything is on this computer over plain loopback sockets: no TLS, no ingress, no internet, and whatever processor
// this is. Those numbers say how the relay behaves, not what a small server on a home connection can carry.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { WebSocket } from "ws";
import { RelayHost } from "../../lib/cloud/host.mjs";
import { Peer } from "../../lib/cloud/peer.mjs";
import { toB64u } from "../../web/encode.js";
import { createLink } from "../../web/link-cloud.js";
import { keyPair } from "../../web/noise.js";
import { roomOf, routeKey } from "../../web/relay.js";

const { values: o } = parseArgs({ options: { pairs: { type: "string", default: "100" }, rate: { type: "string", default: "4" }, seconds: { type: "string", default: "15" }, idle: { type: "string", default: "60" }, only: { type: "string", default: "" }, json: { type: "string", default: "" }, relay: { type: "string", default: "" }, metrics: { type: "string", default: "" }, origin: { type: "string", default: "https://app.example.invalid" }, invite: { type: "string", default: "" }, each: { type: "string", default: "12" } } });
const N = Number(o.pairs), RATE = Number(o.rate) * 1000, SECONDS = Number(o.seconds), IDLE = Number(o.idle), EACH = Number(o.each), ONLY = new Set((o.only || (o.relay ? "idle,active,open" : "idle,active,open,storm,slow,full,stuck,flood")).split(","));
const ORIGIN = o.origin, SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "server.mjs");
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const now = () => performance.now();
const pct = (list, p) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : NaN; };
const ms = (list) => ({ p50: +pct(list, 50).toFixed(1), p95: +pct(list, 95).toFixed(1), max: +pct(list, 100).toFixed(1), n: list.length });
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const until = async (check, what, limit = 60e3) => { for (const end = now() + limit; !check(); await sleep(5)) if (now() > end) throw new Error(`timed out waiting for ${what}`); };

const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "rc-load-"));
const port = await freePort(), adminPort = await freePort(), url = o.relay || `ws://127.0.0.1:${port}/v1`, metrics = o.metrics || (o.relay ? "" : `http://127.0.0.1:${adminPort}/metrics`);
if (o.relay) ONLY.delete("storm"); // not ours to stop
fs.writeFileSync(path.join(dir, "admission.json"), JSON.stringify({ mode: "open", maxRooms: N }));

// ---------------------------------------------------------------- the relay, and what it says about itself

let relay = null, peak = 0;
async function startRelay() {
  if (o.relay) return;
  relay = spawn(process.execPath, [SERVER], {
    stdio: ["ignore", "ignore", "inherit"],
    // The limits it ships with, but for those that count addresses, since every pair here comes from the same one, and for any
    // LIMIT_… set where this is started.
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("LIMIT_"))), PATH: process.env.PATH, RELAY_HOST: `127.0.0.1:${port}`, APP_ORIGIN: ORIGIN, BIND: "127.0.0.1", PORT: String(port), ADMIN_PORT: String(adminPort), ADMISSION_FILE: path.join(dir, "admission.json"), LIMIT_CONNECTIONS_PER_ADDRESS: "0", LIMIT_COMPUTERS_PER_NETWORK: "0", LIMIT_NEW_PER_ADDRESS_PER_MIN: "0", DRAIN_SECONDS: "5" },
  });
  for (;;) {
    if (await fetch(`http://127.0.0.1:${adminPort}/readyz`).then((r) => r.ok, () => false)) return;
    await sleep(20);
  }
}
async function stopRelay(signal) {
  const gone = new Promise((r) => { relay.once("exit", r); });
  relay.kill(signal);
  await gone;
}
async function read() {
  if (!metrics) return { at: now() };
  const text = await fetch(metrics).then((r) => r.text());
  const all = new Map(text.trim().split("\n").map((l) => { const i = l.lastIndexOf(" "); return [l.slice(0, i).replace("slash_rc_relay_", ""), Number(l.slice(i + 1))]; }));
  const sum = (name) => [...all].filter(([k]) => k === name || k.startsWith(`${name}{`)).reduce((n, [, v]) => n + v, 0);
  const m = { at: now(), rss: all.get('memory_bytes{kind="rss"}'), cpu: all.get("cpu_seconds_total"), bytes: sum("forwarded_bytes_total"), frames: sum("forwarded_frames_total"), held: sum("held_total"), buffered: all.get("buffered_bytes") || 0, refused: sum("refused_total"), connections: all.get("connections"), pipes: all.get("pipes") };
  peak = Math.max(peak, m.rss);
  return m;
}
// Runs something and says what it cost the relay.
async function during(work) {
  const a = await read();
  let buffered = 0;
  const watch = setInterval(() => read().then((m) => { buffered = Math.max(buffered, m.buffered); }, () => {}), 250);
  const sent = wire(), lost = () => pairs.reduce((n, p) => n + p.lost, 0), before = lost();
  const out = await work();
  clearInterval(watch);
  const b = await read(), s = (b.at - a.at) / 1000;
  const onTheWirePerPairPerSec = Math.round((wire() - sent) / N / s);
  if (!metrics) return { ...out, connectionsLost: lost() - before, cost: { seconds: +s.toFixed(1), onTheWirePerPairPerSec } };
  return { ...out, connectionsLost: lost() - before, cost: { seconds: +s.toFixed(1), cpuPercentOfOneCore: +(((b.cpu - a.cpu) / s) * 100).toFixed(2), rssMB: +(b.rss / 1e6).toFixed(1), forwardedPerPairPerSec: Math.round((b.bytes - a.bytes) / N / s), onTheWirePerPairPerSec, framesPerSec: Math.round((b.frames - a.frames) / s), bufferedPeakKB: Math.round(buffered / 1000), held: b.held - a.held } };
}

// ---------------------------------------------------------------- the pairs

const sockets = new Set();
let closedBytes = 0;
class Socket extends WebSocket { // counts what the relay sent it: its upload, which is what a home connection has least of
  constructor(...args) {
    super(...args);
    sockets.add(this);
    this.on("close", () => { closedBytes += this._socket?.bytesRead || this.last || 0; sockets.delete(this); });
  }
}
const wire = () => { let n = closedBytes; for (const s of sockets) n += (s.last = s._socket?.bytesRead || s.last || 0); return n; };

const FILL = crypto.randomBytes(60000).toString("base64");
class Pair {
  constructor(i) {
    const noise = keyPair(), route = routeKey(), room = roomOf(route.text), mine = keyPair(), knock = routeKey(), psk = new Uint8Array(crypto.randomBytes(32)), id = `phone-${i}`;
    Object.assign(this, { conn: null, live: false, late: [], got: 0, bytes: 0, liveAt: 0, lost: 0 });
    const core = {
      attach: (conn) => { this.conn = conn; conn.send("hello", { version: "load", api: 1, computer: "load", device: { id }, sessions: [] }); },
      detach: (conn) => { if (this.conn === conn) this.conn = null; },
      sync: () => { this.pour?.(); },
      api: async (dev, method, route2, body) => ({ status: 200, body: { ok: true, t: body.t } }),
    };
    this.host = new RelayHost({
      url, invite: o.invite, identity: () => ({ noise, route, room }), load: async () => Socket, list: () => ({ phones: [knock.text], pair: null }), onCall: () => true, onFault: (e) => { throw e; },
      onLine: (line) => new Peer({ line, dev: { id }, core, still: () => true, onUp: () => {} }).serve({ relay: new URL(url).host, room, device: id }, { s: noise, rs: mine.public, psk }),
    });
    const kept = new Map([["slash-rc.cloud", JSON.stringify({ v: 1, relay: url, room, computer: "load", id, key: toB64u(mine.secret), route: toB64u(knock.seed), peer: toB64u(noise.public), psk: toB64u(psk) })]]);
    this.link = createLink({
      relay: url, WebSocket: Socket, socketOptions: { origin: ORIGIN, perMessageDeflate: false }, storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) },
      onEvent: (e, d) => { if (e !== "sync") return; this.got++; this.bytes += d.fill.length; this.late.push(now() - d.t); },
      onStatus: ({ state, detail }) => {
        this.why = detail;
        if (this.live) this.lost++;
        this.live = state === "live";
        if (this.live) this.liveAt = now();
      },
    });
  }
  start() { this.host.start(); this.link.start(); }
  stop() { this.link.stop(); this.host.stop(); }
  say(bytes) { this.conn?.send("sync", { t: now(), fill: FILL.slice(0, bytes) }); }
}

const pairs = Array.from({ length: N }, (_, i) => new Pair(i));
const everyone = () => pairs.every((p) => p.live);
const results = { pairs: N, rate: RATE, where: `${os.cpus()[0].model}, ${os.cpus().length} cores, ${os.platform()} ${os.arch()}, Node ${process.version}`, included: o.relay ? `${new URL(url).host}, with ${url.startsWith("wss:") ? "TLS and " : ""}whatever is in front of it` : "loopback TCP; no TLS, ingress or internet" };
const show = (name, r) => { results[name] = r; console.log(`${String(N).padStart(4)} pairs  ${name.padEnd(8)} ${JSON.stringify(r)}`); };

try {
  await startRelay();
  await sleep(500);
  const mb = (m) => (metrics ? +(m.rss / 1e6).toFixed(1) : undefined);
  results.emptyRssMB = mb(await read());

  // Everybody arrives within a second.
  const t0 = now();
  for (const p of pairs) setTimeout(() => { p.began = now(); p.start(); }, (Math.random() * 1000));
  await until(() => everyone() || pairs.some((p) => p.host.state === "refused"), "every pair", 30e3).catch((e) => { throw new Error(`${e.message}. A computer says: ${pairs[0].host.detail || pairs[0].host.state}. A phone says: ${pairs[0].why || "nothing"}`); });
  const refused = pairs.find((p) => p.host.state === "refused");
  if (refused) throw new Error(refused.host.detail);
  show("arrive", { allMs: Math.round(now() - t0), eachMs: ms(pairs.map((p) => p.liveAt - p.began)), rssMB: mb(await read()) });

  if (ONLY.has("idle")) show("idle", await during(async () => { await sleep(IDLE * 1000); return {}; }));

  if (ONLY.has("active")) {
    show("active", await during(async () => {
      // Each computer writes two messages a second, and each phone asks for something every five.
      const asks = [];
      for (const p of pairs) p.late.length = 0;
      const timers = pairs.flatMap((p) => {
        const list = [];
        setTimeout(() => list.push(setInterval(() => p.say(RATE / 2), 500)), Math.random() * 500);
        setTimeout(() => list.push(setInterval(() => { const t = now(); p.link.request("POST", "/api/echo", { t }).then(() => asks.push(now() - t), () => {}); }, 5000)), Math.random() * 5000);
        return [list];
      });
      await sleep(SECONDS * 1000);
      timers.flat(2).forEach(clearInterval);
      for (const l of timers) l.forEach(clearInterval);
      await sleep(200);
      return { oneWayMs: ms(pairs.flatMap((p) => p.late)), askAndAnswerMs: ms(asks) };
    }));
  }

  if (ONLY.has("open")) {
    // Everybody opens a long session in the same moment: 43 kB each, as measured in docs/sync.md.
    show("open", await during(async () => {
      for (const p of pairs) { p.late.length = 0; p.say(43000); }
      await until(() => pairs.every((p) => p.late.length), "every session");
      return { ms: ms(pairs.map((p) => p.late[0])) };
    }));
  }

  if (ONLY.has("storm")) {
    // The relay is replaced under everybody: a clean stop, then a crash.
    for (const [name, signal] of [["restart", "SIGTERM"], ["crash", "SIGKILL"]]) {
      await stopRelay(signal);
      await until(() => pairs.every((p) => !p.live), "everybody to notice");
      await startRelay();
      const back = now();
      const r = await during(async () => { await until(everyone, "everybody to come back"); return { backAfterMs: ms(pairs.map((p) => p.liveAt - back)) }; });
      show(name, r);
    }
  }

  if (ONLY.has("slow")) {
    // Three phones stop reading while their computers have a lot to say. Nobody else should notice.
    const slow = pairs.slice(0, 3), rest = pairs.slice(3);
    show("slow", await during(async () => {
      for (const p of rest) p.late.length = 0;
      for (const p of slow) { p.late.length = 0; p.link.line.ws.pause(); for (let i = 0; i < 25; i++) p.say(60000); }
      const timer = setInterval(() => { for (const p of rest) p.say(RATE / 2); }, 500);
      await sleep(4000);
      clearInterval(timer);
      for (const p of slow) p.link.line?.ws.resume();
      await until(() => slow.every((p) => p.late.length === 25), "the slow ones to get everything", 30e3);
      return { othersMs: ms(rest.flatMap((p) => p.late)), slowGotAll: true };
    }));
  }

  if (ONLY.has("full")) {
    // More want in than there is room for: a hundred new computers, while the rest carry on.
    show("full", await during(async () => {
      for (const p of pairs) p.late.length = 0;
      const timer = setInterval(() => { for (const p of pairs) p.say(RATE / 2); }, 500);
      const extra = Array.from({ length: 100 }, () => { const route = routeKey(); return new RelayHost({ url, identity: () => ({ route, room: roomOf(route.text) }), load: async () => WebSocket, list: () => ({ phones: [], pair: null }), onCall: () => false, onLine: () => {} }); });
      for (const h of extra) h.start();
      await until(() => extra.every((h) => h.state === "refused" || h.state === "down"), "everybody to be told");
      await sleep(1500);
      const why = extra.map((h) => h.detail).reduce((m, d) => ({ ...m, [d]: (m[d] || 0) + 1 }), {});
      for (const h of extra) h.stop();
      clearInterval(timer);
      return { turnedAway: why, stillConnected: pairs.filter((p) => p.live).length, othersMs: ms(pairs.flatMap((p) => p.late)) };
    }));
  }

  if (ONLY.has("stuck")) {
    // Every phone stops reading at once, and every computer goes on writing until it's held back: the most the relay ever keeps.
    show("stuck", await during(async () => {
      for (const p of pairs) { p.late.length = 0; p.link.line.ws.pause(); for (let i = 0; i < EACH; i++) p.say(60000); }
      await sleep(3000);
      for (const p of pairs) p.link.line?.ws.resume();
      const t = now();
      await until(() => pairs.every((p) => p.late.length === EACH), "everybody to get everything", 120e3);
      return { allCaughtUpAfterMs: Math.round(now() - t), stillConnected: pairs.filter((p) => p.live).length };
    }));
  }

  if (ONLY.has("flood")) {
    // Everybody sends as fast as they're let. Once the burst is used up the shared budget decides, and it should be shared fairly.
    let on = true;
    for (const p of pairs) { p.pour = () => { while (on && p.conn && !p.conn.busy()) p.say(5000); }; p.pour(); }
    await sleep(8e3);
    show("flood", await during(async () => {
      for (const p of pairs) p.bytes = 0;
      await sleep(20e3);
      const got = pairs.map((p) => p.bytes);
      return { receivedMBPerSec: +(got.reduce((a, b) => a + b, 0) / 20e6).toFixed(2), eachKBPerSec: { least: +(Math.min(...got) / 20e3).toFixed(1), middle: +(pct(got, 50) / 20e3).toFixed(1), most: +(Math.max(...got) / 20e3).toFixed(1) }, stillConnected: pairs.filter((p) => p.live).length };
    }));
    on = false;
    for (const p of pairs) p.pour = null;
  }
  if (metrics) {
    await read();
    results.peakRssMB = +(peak / 1e6).toFixed(1);
    console.log(`${String(N).padStart(4)} pairs  memory   empty ${results.emptyRssMB} MB, peak ${results.peakRssMB} MB`);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  for (const p of pairs) p.stop();
  relay?.kill("SIGKILL");
  fs.rmSync(dir, { recursive: true, force: true });
  if (o.json) fs.writeFileSync(o.json, `${JSON.stringify(results, null, 2)}\n`);
}
process.exit();
