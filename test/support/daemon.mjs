// A real daemon process with throwaway state, for tests: the session's hooks and the phones around it are played by the
// test, the hooks through the daemon's own socket and the phones through the app's own link code.
import { HOME, tempDir } from "./home.mjs";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLink as createCloudLink } from "../../web/link-cloud.js";
import { createLink } from "../../web/link-lan.js";
import { SessionView } from "../../web/sync.js";
import { call } from "../../lib/local.mjs";
import { P } from "../../lib/paths.mjs";
import { pictureId } from "./pictures.mjs";

if (P.home !== HOME) throw new Error("import test/support/home.mjs first: this would have used your real state folder");

export { tempDir };
export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Half an address of one's own: Cloud isn't set up, before slash-rc's own service opens and after. What a test's daemon has unless it says
// otherwise, so that no test reaches for that service.
export const NO_CLOUD = { app: "https://app.example.invalid/" };

export async function until(check, what = "the condition", ms = 15000) { // long enough for a computer that is slow and busy
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(10);
  }
}

// Whether this computer keeps to itself what programs of its own were started with. macOS does, unless its System Integrity Protection is
// off, as on GitHub's machines.
export async function hidesItsOwn() {
  if (process.platform !== "darwin") return false;
  const one = spawn("/usr/bin/perl", ["-e", "$| = 1; print 1; sleep 60"], { env: { RC_SEEN: "1" }, stdio: ["ignore", "pipe", "ignore"] });
  try {
    await once(one.stdout, "data");
    return !execFileSync("/bin/ps", ["-E", "-ww", "-o", "command=", "-p", String(one.pid)], { encoding: "utf8" }).includes("RC_SEEN=1");
  } finally { one.kill(); }
}

// The same for something that has no end of its own.
export async function within(promise, what, ms) {
  let over = null;
  promise.then((v) => { over = { v }; }, (e) => { over = { e }; });
  const { v, e } = await until(() => over, what, ms);
  if (e) throw e;
  return v;
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

export class Daemon {
  constructor(dir, port, config) {
    Object.assign(this, { dir, port, config, sock: path.join(dir, "rcd.sock"), log: path.join(dir, "rcd.log"), phones: [] });
  }

  static env = {}; // for every daemon of a test file

  static async start(config = {}, how) {
    const dir = tempDir();
    const d = new Daemon(dir, config.port || (await freePort()), config);
    // If it doesn't start, nobody else can stop it: it would stay, and the test's file would never end.
    await d.up(how).catch(async (e) => { const said = d.logText().trim(); await d.stop(); throw new Error(`${e.message}. It said: ${said.slice(-1000) || "nothing"}`); });
    return d;
  }

  // root: where slash-rc is, if not here. ms: how long it may take. A computer that runs many tests at once isn't quick.
  async up({ root = ROOT, env = {}, ms = 20e3 } = {}) {
    fs.writeFileSync(path.join(this.dir, "config.json"), JSON.stringify({ bind: "127.0.0.1", pairFrom: ["127.0.0.0/8"], cloud: NO_CLOUD, ...this.config, port: this.port, notify: { delaySec: 0.2, ...this.config.notify } }));
    const out = fs.openSync(this.log, "a", 0o600);
    this.child = spawn(process.execPath, [path.join(root, "lib", "daemon.mjs")], { stdio: ["ignore", out, out], env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: "en_US.UTF-8", ...Daemon.env, SLASH_RC_HOME: this.dir, ...this.config.env, ...env } });
    fs.closeSync(out);
    const ended = () => { if (this.over) throw new Error("the daemon ended as it started"); };
    await until(async () => (await this.call("GET", "/local/ping").catch(() => null)) || ended(), "the daemon to start", ms);
  }

  get over() {
    return this.child.exitCode !== null || this.child.signalCode !== null;
  }

  // As a crash or a kill -9 would leave it.
  async kill() {
    const gone = new Promise((r) => this.child.once("exit", r));
    this.child.kill("SIGKILL");
    await gone;
  }

  // The phones and couriers too: one that is still on would keep looking for its computer, and the test run would never end.
  async stop() {
    this.gone = true;
    for (const p of this.phones) p.close();
    if (!this.over) await this.kill();
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  call(method, route, body, opt) {
    return call(method, route, body, { sock: this.sock, ...opt });
  }

  logText() {
    return fs.readFileSync(this.log, "utf8");
  }

  // A session with a transcript the test writes.
  async session(sid, { scope = "lan", lines = [], ...info } = {}) {
    const transcript = path.join(this.dir, `${sid}.jsonl`);
    fs.writeFileSync(transcript, lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
    const on = await this.call("POST", "/local/session/on", { sid, scope, cwd: `/work/${sid}`, title: sid, transcript, ...info });
    return new Session(this, sid, transcript, on.nonce);
  }

  // Pairs a phone from a fresh code, as the QR code's link would, and connects it.
  async phone(name = "Phone") {
    const { pairUrl } = await this.call("POST", "/local/pair", {});
    const p = new Phone(`http://127.0.0.1:${this.port}`);
    this.phones.push(p);
    await p.link.pair(p.link.readCode(pairUrl), { name });
    await p.connect();
    return p;
  }

  // The same with slash-rc's iPhone app, which says in its sealed request what it is.
  async iphone(name = "Ada's iPhone") {
    const { pairUrl } = await this.call("POST", "/local/pair", {}), p = new Phone(`http://127.0.0.1:${this.port}`);
    this.phones.push(p);
    const { id, key } = await p.link.post(p.link.readCode(pairUrl), "POST", "/api/pair", { name, app: "ios" }, { timeoutMs: 15e3 });
    p.storage.setItem("slash-rc.device", JSON.stringify({ id, key }));
    p.link.saved = p.link.read();
    await p.connect();
    return p;
  }

  // The link in the Cloud QR code, which this computer writes only on its private pairing page.
  async cloudCode() {
    const { page } = await this.call("POST", "/local/cloud/pair", {}, { timeoutMs: 20e3 });
    return /id="pair-link">([^<]+)</.exec(fs.readFileSync(page, "utf8"))[1];
  }

  // Pairs a phone through a relay: scans, reads the number off its screen and types it here. `net`: { relay, WebSocket, origin }. guest: it's somebody else's.
  async cloudPhone(net, name = "Cloud phone", { guest = false } = {}) {
    const p = Phone.cloud(net);
    this.phones.push(p);
    const paired = p.pair(await this.cloudCode(), name);
    const said = await this.call("POST", "/local/confirm", { code: `${await until(() => p.number, "the number")}${guest ? " guest" : ""}` }, { timeoutMs: 15e3 });
    if (!said.ok) throw new Error(said.message);
    await paired;
    await p.connect();
    return p;
  }
}

export class Session {
  constructor(daemon, sid, transcript, nonce) {
    Object.assign(this, { daemon, sid, transcript, nonce });
  }

  write(...lines) {
    fs.appendFileSync(this.transcript, lines.map((l) => (typeof l === "string" ? l : `${JSON.stringify(l)}\n`)).join(""));
  }

  // The PermissionRequest hook: resolves with what the hook would print, and can be cancelled as Claude Code cancels it.
  ask(tool_name, tool_input, more = {}) {
    const data = Buffer.from(JSON.stringify({ sid: this.sid, tool_name, tool_input, cwd: `/work/${this.sid}`, ...more }));
    let req;
    const answer = new Promise((resolve) => {
      req = http.request({ socketPath: this.daemon.sock, method: "POST", path: "/local/permission", headers: { "content-type": "application/json", "content-length": data.length } }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString() || "{}")));
        res.on("error", () => resolve("cancelled"));
      });
      req.on("error", () => resolve("cancelled"));
      req.end(data);
    });
    return { answer, cancel: () => req.destroy() };
  }

  event(event, more = {}) {
    return this.daemon.call("POST", "/local/event", { sid: this.sid, event, ...more });
  }

  // The courier: takes messages as long as the test wants, and says whether the inbox accepted them.
  courier(cid = "c1", { take = () => "ids" } = {}) {
    const got = [];
    const state = { got, running: true, exit: null };
    state.done = (async () => {
      while (state.running && !this.daemon.gone) {
        const r = await this.daemon.call("GET", `/local/courier?sid=${this.sid}&cid=${cid}&pid=${process.pid}`, undefined, { timeoutMs: 40e3 }).catch(() => null);
        if (!r) { if (state.running) await sleep(50); continue; }
        if (r.exit) { state.exit = r.reason || "off"; return; }
        if (!r.messages?.length) continue;
        got.push(...r.messages);
        const report = { sid: this.sid, ids: [], failed: [] };
        for (const m of r.messages) { const how = take(m); if (how) report[how].push(m.id); }
        if (report.ids.length || report.failed.length) await this.daemon.call("POST", "/local/delivered", report).catch(() => {});
      }
    })();
    return state;
  }
}

export const memory = (kept = {}) => {
  const m = new Map(Object.entries(kept));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

// The app without its screen: the same link and session view the phone runs, and a record of everything that arrived.
export class Phone {
  constructor(base, { storage = memory(), create = createLink } = {}) {
    this.storage = storage;
    this.events = [];
    this.sessions = new Map();
    this.view = null;
    this.changes = []; // every change applied to the session on screen
    this.link = create({ base, storage, random: () => 0, watching: () => this.view?.mark || null, onEvent: (e, d) => this.on(e, d), onStatus: (s) => this.events.push({ e: "status", d: s }) });
  }

  // In the hosted app: `net` says how this test reaches the relay.
  static cloud({ relay, WebSocket, origin }, options = {}) {
    return new Phone("", { create: ({ base, ...o }) => createCloudLink({ ...o, relay, WebSocket, socketOptions: { origin, perMessageDeflate: false } }), ...options });
  }

  // Resolves once the person has let it in; the number it shows meanwhile is in `number`.
  pair(url, name = "Phone") {
    this.number = null;
    return this.link.pair(this.link.readCode(url), { name, onNumber: (n, computer) => Object.assign(this, { number: n, seesComputer: computer }) });
  }

  on(e, d) {
    this.events.push({ e, d });
    if (e === "hello") this.sessions = new Map(d.sessions.map((s) => [s.sid, s]));
    if (e === "session") this.sessions.set(d.sid, d);
    if (e === "gone") this.sessions.delete(d.sid);
    if (e === "sync" && d.sid === this.view?.sid) {
      const change = this.view.apply(d);
      if (change.gap) return this.link.watch();
      this.changes.push(change);
    }
  }

  async connect() {
    this.link.start();
    await until(() => this.link.live, "the phone to connect");
  }

  // Leaves as a phone does when the network goes: no goodbye.
  async drop() {
    this.link.stop();
    await sleep(20);
  }

  async open(sid) {
    this.view = new SessionView(sid);
    await this.link.watch();
    await until(() => this.view.epoch, "the session to load");
    return this.view;
  }

  records(kind) {
    return [...this.view.recs.values()].filter((r) => !kind || r.kind === kind).sort((a, b) => a.o - b.o);
  }

  asks(state = "open") {
    return this.records("ask").filter((a) => a.state === state);
  }

  answer(ask, body, { epoch = this.view.epoch, sid = this.view.sid } = {}) {
    return this.link.request("POST", `/api/pending/${ask.id}`, { sid, epoch, ...body });
  }

  send(text, { id = Math.random().toString(36).slice(2).padEnd(16, "0"), epoch = this.view.epoch, pictures } = {}) {
    return this.link.request("POST", `/api/sessions/${this.view.sid}/send`, { id, epoch, text, pictures });
  }

  // Sends a picture, piece by piece. The answer to the last one, or the first refusal, is what it comes to.
  async picture(bytes, { id = pictureId(), type = "image/png", piece = 131072, small, from = 0 } = {}) {
    const of = Math.ceil(bytes.length / piece);
    let r;
    for (let n = from; n < of && !r?.ready; n++) r = await this.post("picture", { id, type, size: bytes.length, n, of, data: bytes.subarray(n * piece, (n + 1) * piece).toString("base64url"), ...(n || !small ? {} : { small }) });
    return r;
  }

  post(what, body = {}) {
    return this.link.request("POST", `/api/sessions/${this.view.sid}/${what}`, { epoch: this.view.epoch, ...body });
  }

  // "Use it away from home", the tap: a code for this phone alone, or what else the computer says to it.
  tap(body = {}) {
    return this.link.request("POST", "/api/cloud", { on: true, ...body }, { timeoutMs: 30e3 });
  }

  // What the computer has said last about Cloud. A browser hears nothing of it.
  get cloud() {
    const last = this.events.findLast((x) => x.e === "cloud" || x.e === "hello");
    return last?.e === "hello" ? last.d.cloud : last?.d;
  }

  notices() {
    return this.events.filter((x) => x.e === "notice").map((x) => x.d.what);
  }

  close() {
    this.link.stop();
  }
}
