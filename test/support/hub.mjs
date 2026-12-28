// A real hub, with a chat app that isn't one, and computers around it that have the real bridge, core and connection. Between them is a wire
// that a test can cut wherever it hurts. The wire stays when the hub is started again, and so does the chat app.
import { HOME } from "./home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { after } from "node:test";
import { readConfig } from "../../hub/src/config.mjs";
import { Hub } from "../../hub/src/hub.mjs";
import { WebSocketServer } from "../../hub/vendor/ws.mjs";
import { Chat } from "../../lib/chat/bridge.mjs";
import { PROTOCOL, Service, newAccount, signed } from "../../lib/chat/hub.mjs";
import { ChatStore } from "../../lib/chat/store.mjs";
import { CHATS } from "../../lib/chat/words.mjs";
import { Core } from "../../lib/core.mjs";
import { DEFAULTS, P, ensureHome } from "../../lib/paths.mjs";
import { WebSocket } from "../../lib/vendor/ws.mjs";
import { ADA as ada, EVE as eve, FakeChat, FakeShown, fakeSession } from "./chat.mjs";
import { tempDir, until } from "./daemon.mjs";

assert.equal(P.home, HOME);
ensureHome();

// Shorter than the real ones. What says that something is dead is long enough for a computer that is busy with other tests.
export const HUB_TIMES = { signIn: 3000, stranger: 10e3, number: 60e3, ping: 300, got: 3000, done: 5000, back: 300, first: 400, look: 10, keep: 60e3, again: 200, minute: 60, say: [30, 60, 90], poll: 40, handover: 150, sign: 120, stale: 600, drain: 300 };
export const TIMES = { hello: 5000, away: 2000, grace: 1500, beat: 100, slept: 5000, silent: 4000, steady: 300, pause: 20, longest: 150, moved: 40 };

// The chat app goes on when the hub is started again.
class Lasting extends FakeChat {
  constructor({ before, ...o }) {
    super(o);
    if (before) Object.assign(this, { posts: before.posts, log: before.log, n: before.n + 1000, unedited: before.unedited });
  }
}

// What goes over it can be looked at and stopped: rules are tried on each message, as (from, message, line). from: "hub" or "computer".
// "lose": the connection breaks and this never arrives. "last": it breaks right after this. "drop": only this gets lost.
// shut: nobody gets through, and is told so, or hears nothing at all ("silent").
class Wire {
  constructor(to) {
    Object.assign(this, { to, rules: [], lines: new Set(), seen: [], shut: false });
    this.wss = new WebSocketServer({ noServer: true, handleProtocols: () => PROTOCOL });
    this.server = http.createServer(async (req, res) => {
      const r = await fetch(`http://127.0.0.1:${this.to}${req.url}`).catch(() => null);
      res.writeHead(r?.status || 502, { "content-type": "application/json" }).end(r ? await r.text() : "");
    });
    this.server.on("upgrade", (req, socket, head) => {
      if (this.shut) return this.shut === "silent" ? socket.on("error", () => {}) : socket.destroy();
      const hub = new WebSocket(`ws://127.0.0.1:${this.to}${req.url}`, PROTOCOL, { headers: { "x-forwarded-for": this.address || "192.0.2.1" } });
      hub.on("error", () => socket.destroy());
      hub.on("unexpected-response", (_, res) => { socket.end(`HTTP/1.1 ${res.statusCode} No\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => hub.terminate()); });
      return hub.on("open", () => this.wss.handleUpgrade(req, socket, head, (computer) => this.join({ hub, computer })));
    });
  }

  join(line) {
    this.lines.add(line);
    line.cut = () => { line.hub.terminate(); line.computer.terminate(); this.lines.delete(line); };
    line.dies = () => { line.hub.pause(); line.computer.pause(); }; // nothing gets through any more, and nobody is told
    for (const [from, to] of [["hub", "computer"], ["computer", "hub"]]) {
      line[from].on("message", (data) => {
        const m = JSON.parse(String(data)), how = this.rules.map((r) => r(from, m, line)).find(Boolean);
        this.seen.push({ from, m });
        if (how === "lose") return line.cut();
        if (how !== "drop") line[to].send(String(data), () => { if (how === "last") setTimeout(line.cut, 5); });
        return undefined;
      });
      line[from].on("error", () => {});
      line[from].on("ping", () => line[to].ping());
      line[from].on("close", (code) => {
        this.lines.delete(line);
        if (code === 1000 || code === 1013 || code > 4000) line[to].close(code);
        else line[to].terminate();
      });
    }
  }

  // Once, for the first message that fits.
  once(from, fits, how) {
    const w = { done: false };
    this.rules.push((f, m, line) => {
      if (w.done || f !== from || !fits(m)) return "";
      w.done = true;
      return typeof how === "function" ? how(m, line) : how;
    });
    return w;
  }

  cut() {
    for (const l of [...this.lines]) l.cut();
  }

  close() {
    this.cut();
    this.server.close();
    this.server.closeAllConnections();
  }
}

// A file with something left open never ends, and what went wrong in it is never said: Node shows that at the end.
after(() => { setTimeout(() => { console.error(`${process.argv[1]}: the tests are over, but something still runs: ${process.getActiveResourcesInfo().join(", ")}`); process.exit(1); }, 15e3).unref(); });

// also: the accounts of more chat apps, by their id. last: what is to end after the hub, which may still need it.
export async function startHub(t, { app = "slack", account = { bot: "B1", team: "T1", token: "not-a-real-key" }, also = {}, env = {}, times = {}, options = {}, get = async () => ({ Service: Lasting }), wait = true, last } = {}) {
  const dir = tempDir("rc-hub-"), accounts = tempDir("rc-accounts-"), lines = [], wire = new Wire(0);
  await new Promise((r) => { wire.server.listen(0, "127.0.0.1", r); });
  const url = `http://127.0.0.1:${wire.server.address().port}`;
  for (const [id, one] of Object.entries({ ...(account ? { [app]: account } : {}), ...also })) fs.writeFileSync(`${accounts}/${id}.json`, JSON.stringify(one));
  const h = {
    dir, accounts, lines, wire, url,
    get bot() { return h.hub.bots.get(app); },
    get app() { return h.bot.service; },
    async up({ more = {}, env: other = {} } = {}) {
      const hub = new Hub(readConfig({ HUB_URL: url, HUB_STATE: dir, HUB_ACCOUNTS: accounts, BIND: "127.0.0.1", PORT: "0", CLIENT_IP_HEADER: "x-forwarded-for", TRUSTED_PROXIES: "127.0.0.1", ...env, ...other }), {
        get, times: { ...HUB_TIMES, ...times, ...more }, log: (event, x) => lines.push(JSON.stringify({ event, ...x })), options: { before: h.hub?.bots.get(app).service, ...options },
      });
      h.port = (await hub.listen()).port;
      h.hubs.push(hub);
      Object.assign(h, { hub });
      wire.to = h.port;
      return hub;
    },
    hubs: [], raw: [],
    ready: (hub = h.hub) => until(() => hub.phase === "on" && [...hub.bots.values()].every((b) => b.state === "on"), "the hub to be at work", 20e3),
    // As a crash would leave it.
    crash(hub = h.hub) {
      for (const x of hub.timers) clearInterval(x);
      for (const l of [...hub.lines]) l.ws.terminate();
      for (const b of hub.bots.values()) b.stop();
      hub.phase = "over";
      hub.server.close();
      hub.server.closeAllConnections();
    },
    log: () => lines.join("\n"),
  };
  t.after(async () => {
    for (const hub of h.hubs) await hub.stop();
    for (const ws of h.raw) ws.terminate();
    wire.close();
    for (const d of [dir, accounts]) fs.rmSync(d, { recursive: true, force: true });
    await last?.();
  });
  await h.up();
  if (wait) await h.ready();
  return h;
}

// A connection of which the test sees and says everything, for a computer that doesn't keep to the rules. deaf: it answers no ping.
export async function raw(h, { headers = {}, protocol = PROTOCOL, path = "/v1", address = "192.0.2.66", deaf = false } = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${h.port}${path}`, protocol, { autoPong: !deaf, headers: { "x-forwarded-for": address, ...headers } }), got = [];
  let n = 0, code = 0, port = 0, gone = 0;
  const c = {
    ws, got, refused: 0,
    // With which code it ended. macOS doesn't always tell a program that the other side has cut a connection, not before it writes something
    // the next time. The hub knows.
    get over() {
      if (port && !gone && !h.hubs.some((x) => [...x.lines].some((l) => l.ws._socket?.remotePort === port))) gone = Date.now();
      return code || (gone && Date.now() - gone > 1000 ? 1006 : 0);
    },
  };
  h.raw.push(ws);
  ws.on("open", () => { port = ws._socket.localPort; });
  ws.on("message", (d) => got.push(JSON.parse(String(d))));
  ws.on("close", (x) => { code ||= x; });
  ws.on("unexpected-response", (_, res) => { c.refused = res.statusCode; ws.terminate(); });
  ws.on("error", () => {});
  c.say = (m) => ws.send(typeof m === "string" || Buffer.isBuffer(m) ? m : JSON.stringify(m));
  c.next = (fits, what = "an answer") => until(() => got.find(fits) || c.over, what).then((m) => (typeof m === "number" ? assert.fail(`closed with ${m} instead of ${what}`) : m));
  c.ended = () => until(() => c.refused || c.over, "the connection to end");
  // Says who it is. Returns the welcome, or the code that the hub closed it with. signedFor: another app than it says.
  c.signIn = async ({ key = c.key ||= crypto.generateKeyPairSync("ed25519").privateKey, app = "slack", signedFor = app, hub = h.url, nonce, sig } = {}) => {
    const me = crypto.createPublicKey(key).export({ format: "jwk" }).x, hello = await c.next((m) => m.t === "hello", "a greeting");
    c.key = key;
    c.sig = sig || crypto.sign(null, signed(hub, signedFor, nonce || hello.n, me), key).toString("base64url");
    c.say({ t: "sign", app, key: me, sig: c.sig });
    return until(() => got.find((m) => m.t === "welcome") || c.over, "a welcome");
  };
  // What came of it: { ref, … } or { error: { code, … } }. A yes is about whoever's number was typed last, unless the test says something else.
  c.call = async (what, body, id = `call-${String(++n).padStart(17, "0")}`) => {
    const had = got.length;
    c.say({ t: "call", id, do: what, ...(what === "yes" ? { who: c.whose } : {}), ...body });
    const { t, id: _, ...result } = await until(() => got.slice(had).find((m) => m.t === "result" && m.id === id) || (c.over && { t: "", id, over: c.over }), `the result of ${what}`);
    if (what === "link" && result.who) c.whose = result.who;
    return result;
  };
  await until(() => c.over || c.refused || got.length, "a greeting");
  return c;
}

// The same, linked to somebody.
export async function rawFor(h, who, name, more) {
  const x = await raw(h, more);
  await x.signIn();
  await x.call("link", { number: numberIn((await h.app.write(who, "link"))[0]) });
  assert.equal((await x.call("yes", { name })).name, name);
  return x;
}

export function computer(t, h, { name = "desk", app = "slack", dir = tempDir(), show = "answers", times = {}, address = h.url, readMs = 0, ms = {}, aloud, core, keeps } = {}) {
  const lines = [], store = new ChatStore(app, `${dir}/chat-${app}.json`);
  store.account ??= newAccount(address);
  core ??= new Core({ config: structuredClone(DEFAULTS), computer: name, log: (l) => lines.push(l), devices: { [app]: store } });
  core.devices[app] = store;
  if (!keeps && !(core.shown instanceof FakeShown)) core.shown = new FakeShown(dir);
  const chat = new Chat({ id: app, app: CHATS[app], Service, store, computer: name, minutes: 10, show, readMs, ms: { soon: 20, ...ms }, aloud, log: (l) => lines.push(l), options: { times: { ...TIMES, ...times } } });
  chat.use(core);
  const c = {
    core, chat, store, lines, dir, name, service: chat.service,
    stop() { chat.stop(); for (const { sid } of [...core.sessions.values()]) core.turnOff(sid); },
    // What the bridge does a few seconds after the last session here has gone.
    rest() { clearTimeout(chat.linger); chat.state = "off"; chat.service.stop(); },
    // The number that somebody gets from the bot.
    number: async (who = ada) => numberIn((await h.app.write(who, "link"))[0]),
    async link(who = ada) {
      await chat.pair();
      const asked = await chat.confirm(await c.number(who));
      assert.ok(asked.ask, asked.message);
      const r = await chat.confirm("yes");
      assert.ok(r.ok, r.message);
      return r;
    },
  };
  t.after(() => c.stop());
  return c;
}

// As setUp in chat.mjs, with a hub in between. A second time in the same folder, it's the same hub: only the computer was started again.
const hubs = new Map();
export async function through(t, { dir, show, options, readMs, ms, aloud, core, keeps }) {
  if (!hubs.has(dir)) hubs.set(dir, await startHub(t, { options }));
  const h = hubs.get(dir), c = computer(t, h, { dir, show, readMs, ms, aloud, core, keeps });
  return { ...c, app: h.app, h, pair: (who) => c.link(who) };
}

export const numberIn = (said) => (/(\d{3}) (\d{3})/.exec(said) || assert.fail(`no number in: ${said}`)).slice(1).join("");

// ---- what test/hub*.test.mjs have in common

export const ADA = { ...ada, address: "ada@example.org" }, EVE = { ...eve, address: "eve@example.org" };
export const linked = (h) => fs.readdirSync(h.dir).filter((f) => /^[0-9a-f]{16}\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(`${h.dir}/${f}`, "utf8")));
export const heard = (s) => s.got.filter((m) => m.t === "message").map((m) => m.text);
// Cards as a bridge makes them, for a computer that says what a test wants it to say.
export const HEAD = { kind: "session", title: "atlas", tool: "", folder: "", state: "" };
export { asks } from "./chat.mjs";
export const note = (text) => ({ kind: "text", from: "note", text, notice: text, title: "", who: "" });
export const pictures = (...sizes) => ({ kind: "files", from: "tool", text: "", notice: "Example sent a picture.", title: "atlas", who: "Example", files: sizes.map((size, n) => ({ id: `f${n}`, as: "picture", name: `${n}.png`, type: "image/png", size })) });
// Hands over files as a computer does, ahead of their message: all of them in a row, in pieces. Returns what the message calls them.
export async function brings(x, bytes, { parcel = crypto.randomBytes(16).toString("base64url"), piece = 400 } = {}) {
  for (let at = 0; at < bytes.length; at += piece) assert.deepEqual(await x.call("parcel", { parcel, at, of: bytes.length, data: bytes.toString("base64", at, at + piece) }), {});
  return parcel;
}
export const titled = (h, title) => until(() => [...h.app.posts.values()].findLast((p) => p.card.kind === "session" && p.card.title === title), `the thread of ${title}`);
// The prompt or question that was posted after `last`.
export const next = (h, kind, last) => until(() => { const p = h.app.find(kind); return p !== last && p; }, `the next ${kind}`);
// Cuts every connection. The hub knows it by the time this is over: before that, it can't tell what got there.
export const broken = async (h) => { h.wire.cut(); await until(() => ![...h.bot.links.values()].some((l) => l.line), "the hub to notice"); };
// A computer that is linked and shares a session.
export async function shared(t, h, { who = ADA, sid = "atlas", ...more } = {}) {
  const c = computer(t, h, more);
  await c.link(who);
  const s = fakeSession(c.core, sid), { ref: thread } = await titled(h, sid);
  await until(() => c.store.threads.some((x) => x.kept.ref?.endsWith(thread)), "the computer to know its thread");
  h.computer = c;
  return { ...c, s, thread };
}
