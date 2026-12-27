// A real relay on this computer, and clients that follow its protocol or break it.
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { LIMITS } from "../src/config.mjs";
import { proxyList } from "../src/limits.mjs";
import { PROTOCOL, Relay } from "../src/relay.mjs";
import { Line, roomOf, routeKey } from "../../web/relay.js";

export const ORIGIN = "https://app.example.invalid";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(check, what = "the condition", ms = 5000) {
  for (const end = Date.now() + ms; ; await sleep(5)) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().once("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

export class Rig {
  // The relay is reached by the name its clients sign, so its port is chosen first. All of them come from this one computer, so how
  // many a network may have isn't limited unless a test says so.
  static async start({ limits = {}, admission = { mode: "open", maxRooms: 20 }, proxies = "", header = "", inviteKey = "", origin = ORIGIN } = {}) {
    const r = new Rig();
    r.dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "rc-relay-"));
    r.admissionFile = path.join(r.dir, "admission.json");
    r.admit(admission);
    r.port = await freePort();
    r.logs = [];
    r.relay = new Relay({ host: `127.0.0.1:${r.port}`, origin, limits: { ...LIMITS, COMPUTERS_PER_NETWORK: 0, ...limits }, proxies: proxyList(proxies), header, bind: "127.0.0.1", port: r.port, adminPort: 0, admissionFile: r.admissionFile, inviteKey, admissionMs: 50, drainMs: 2000 }, { log: (...a) => r.logs.push(JSON.stringify(a)) });
    r.adminPort = (await r.relay.listen()).adminPort;
    r.url = `ws://127.0.0.1:${r.port}/v1`;
    r.open = [];
    return r;
  }
  admit(what) {
    fs.writeFileSync(this.admissionFile, typeof what === "string" ? what : JSON.stringify(what));
  }
  // Ends the relay as a new version or a crash of its node would, and starts another in its place.
  async restart() {
    await this.relay.stop(500);
    this.relay = new Relay(this.relay.config, { log: (...a) => this.logs.push(JSON.stringify(a)) });
    this.adminPort = (await this.relay.listen()).adminPort;
  }
  async stop() {
    for (const x of this.open) x.close?.();
    await this.relay.stop(500);
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
  metrics() {
    return fetch(`http://127.0.0.1:${this.adminPort}/metrics`).then((x) => x.text());
  }

  // A client that speaks the protocol: the same code phones and computers run.
  line(as, key, { room = roomOf(key.text), c, invite, ...options } = {}) {
    const phone = as === "phone" || as === "pair";
    const l = new Line(WebSocket, this.url, { as, room, key, c, invite }, { perMessageDeflate: false, ...(phone ? { origin: ORIGIN } : {}), ...options });
    this.open.push(l);
    return l;
  }

  // A computer: its room is open, and it takes every call.
  async computer({ phones = [], pair = null, key = routeKey(), take = true, invite, headers } = {}) {
    const host = this.line("host", key, { invite, headers });
    const c = { key, room: roomOf(key.text), host, calls: [], links: [], acks: [], seq: 0 };
    host.onText = (m) => {
      if (m.t === "ack") c.acks.push(m.seq);
      if (m.t !== "call") return;
      c.calls.push(m);
      if (!take) return;
      const link = this.line("link", key, { c: m.c });
      link.got = [];
      link.listen((f) => link.got.push(f));
      c.links.push(link);
    };
    c.allow = async (list, pairing = null) => {
      const seq = ++c.seq;
      host.say({ t: "acl", seq, phones: list.map((k) => k.text), pair: pairing && { key: pairing.text, ttl: pairing.ttl || 600 } });
      await until(() => c.acks.includes(seq), "the relay to take the list");
    };
    await host.ready;
    await c.allow(phones, pair);
    return c;
  }

  async phone(computer, key = routeKey(), as = "phone") {
    const p = this.line(as, key, { room: computer.room });
    p.got = [];
    p.listen((f) => p.got.push(f));
    await p.ready;
    return p;
  }

  // A bare WebSocket, for everything a client isn't supposed to do. Resolves once it's open; `texts`, `code` fill in.
  async raw({ path: at = "/v1", protocol = PROTOCOL, headers = {}, origin } = {}) {
    const ws = new WebSocket(`ws://127.0.0.1:${this.port}${at}`, protocol, { headers, origin, perMessageDeflate: false });
    const x = { ws, texts: [], frames: [], code: null, status: null, close: () => ws.terminate() };
    this.open.push(x);
    ws.on("message", (d, binary) => (binary ? x.frames.push(d) : x.texts.push(JSON.parse(d))));
    ws.on("unexpected-response", (req, res) => { x.status = res.statusCode; x.headers = res.headers; res.resume(); req.destroy(); });
    ws.on("error", () => {});
    ws.on("close", (code) => { x.code = code; });
    await until(() => ws.readyState === 1 || x.status || x.code, "an answer");
    x.closed = () => until(() => x.code, "the relay to hang up");
    return x;
  }

  sign(key, x, as, { room = roomOf(key.text), host = `127.0.0.1:${this.port}`, nonce = x.texts[0]?.n, c } = {}) {
    const priv = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(key.seed)]), format: "der", type: "pkcs8" });
    return { t: "auth", as, room, key: key.text, sig: crypto.sign(null, Buffer.from(["slash-rc relay v1", as, host, room, nonce, c || ""].join("\0")), priv).toString("base64url"), ...(c ? { c } : {}) };
  }
}

// Why a line that never opened didn't.
export const refused = (line) => line.ready.then(() => "open", (e) => e.code);
export { roomOf, routeKey };
