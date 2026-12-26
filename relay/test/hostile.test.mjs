// The other ends turned bad: a relay that lies, floods or sits in the middle, a phone that breaks the rules, and two strangers
// on one relay. The daemon is a real process throughout.
import assert from "node:assert/strict";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { PAIRING, SESSION, answer, dial } from "../../web/channel.js";
import { fromB64u, toB64u } from "../../web/encode.js";
import { keyPair } from "../../web/noise.js";
import { codeKeys, commitment, digits, newNonce, readCode } from "../../web/pair-code.js";
import { Daemon, Phone, sleep, until } from "../../test/support/daemon.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { ORIGIN, Rig, freePort, refused, roomOf, routeKey } from "./support.mjs";

const APP = `${ORIGIN}/`;
const LINES = [user(1, "FIXTURE-SECRET-1"), say(2, "m2", "FIXTURE-SECRET-2")];
const ends = [];
test.afterEach(async () => { for (const end of ends.splice(0).reverse()) await end(); });
const daemon = async (relay) => { const d = await Daemon.start({ cloud: { relay, app: APP } }); ends.push(() => d.stop()); return d; };
const rig = async (options) => { const r = await Rig.start(options); ends.push(() => r.stop()); return r; };

// Something that listens where a relay should be and lets everybody in. on.host(x), on.link(x), on.phone(x) then do as they like
// with x = { ws, auth, say, frames, next }.
async function impostor(on) {
  const port = await freePort(), seen = { host: 0, link: 0, phone: 0, pair: 0 };
  const server = new WebSocketServer({ host: "127.0.0.1", port, perMessageDeflate: false });
  ends.push(() => { for (const c of server.clients) c.terminate(); return new Promise((r) => { server.close(r); }); });
  server.on("connection", (ws) => {
    const x = { ws, frames: [], texts: [], say: (m) => ws.send(typeof m === "string" ? m : JSON.stringify(m)), send: (f) => ws.send(f), next: async () => until(() => x.frames.shift(), "a frame") };
    ws.on("error", () => {});
    ws.on("message", (d, binary) => {
      if (binary) return x.frames.push(new Uint8Array(d));
      const m = JSON.parse(d);
      if (m.t !== "auth") return x.texts.push(m);
      x.auth = m;
      seen[m.as]++;
      x.say({ t: "ok" });
      if (m.as !== "host") x.say({ t: "open" });
      on[m.as]?.(x);
      return undefined;
    });
    x.say({ t: "hello", v: 1, n: "n".repeat(32) });
  });
  return { url: `ws://127.0.0.1:${port}/v1`, host: `127.0.0.1:${port}`, seen, server };
}

test("a relay that sends nonsense can't stop the daemon, or make it write down what it sent", async () => {
  const junk = ["not json", "[]", "null", "7", '{"t":"call"}', '{"t":"call","c":7,"as":"phone","key":"k"}', '{"t":"call","c":"CANARY","as":"host","key":"k"}', '{"t":"call","c":"CANARY","as":"phone","key":"CANARY"}', '{"t":"ack","seq":1e99}', '{"t":"ack","seq":"CANARY"}', '{"t":"CANARY"}', Buffer.from("CANARY"), "C".repeat(70000), JSON.stringify({ t: "hello", v: 1, n: "x" })];
  let i = 0;
  const r = await impostor({ host: (x) => (typeof junk[i] === "string" ? x.say(junk[i++]) : x.send(junk[i++])) });
  const d = await daemon(r.url);
  await d.session("atlas", { scope: "cloud", lines: LINES });
  for (let n = 1; n <= junk.length; n++) {
    await until(() => r.seen.host >= n, `connection ${n}`);
    await sleep(20);
    assert.ok((await d.call("GET", "/local/ping")).version, `alive after ${String(junk[n - 1]).slice(0, 40)}`);
    for (const c of r.server.clients) c.terminate();
    await d.call("POST", "/local/session/on", { sid: "atlas", scope: "lan" }); // a change of scopes makes it try again at once
  }
  assert.doesNotMatch(d.logText(), /CANARY|FIXTURE|stopped by an error/);
});

test("a relay that asks for connections without end gets a few", async () => {
  let key = "";
  const good = await rig(), d = await daemon(good.url);
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const p = await d.cloudPhone({ relay: good.url, WebSocket, origin: ORIGIN });
  key = JSON.parse(p.storage.getItem("slash-rc.cloud")).route;
  p.close();
  await good.relay.stop(100);
  // The same address, now in other hands. It knows which phones may knock.
  const server = new WebSocketServer({ host: "127.0.0.1", port: good.port, perMessageDeflate: false });
  ends.push(() => { for (const c of server.clients) c.terminate(); return new Promise((r) => { server.close(r); }); });
  let links = 0, drops = 0;
  server.on("connection", (ws) => {
    ws.on("error", () => {});
    ws.on("message", (raw, binary) => {
      if (binary) return;
      const m = JSON.parse(raw);
      if (m.t === "drop") drops++;
      if (m.t !== "auth") return;
      if (m.as === "link") return void links++; // never opened
      ws.send('{"t":"ok"}');
      for (let i = 0; i < 1000; i++) ws.send(JSON.stringify({ t: "call", c: `c${i}`, as: "phone", key: routeKey(fromB64u(key)).text }));
    });
    ws.send(JSON.stringify({ t: "hello", v: 1, n: "n".repeat(32) }));
  });
  await until(() => drops > 900, "it to turn most of them down", 15e3);
  await sleep(300);
  assert.ok(links >= 1 && links <= 13, `${links} connections at once`);
  assert.ok((await d.call("GET", "/local/ping")).version);
});

// The strongest one in the middle: it runs the relay and has seen the QR code too. It can finish both handshakes, but then the
// two ends show different numbers, and what the person types doesn't match.
test("someone in the middle who has the code still can't get in: the numbers differ", async () => {
  let secret = null;
  const at = {}, shown = {};
  const theirs = { phone: keyPair(), computer: keyPair() };
  const keys = () => codeKeys(secret);
  const r = await impostor({
    host: (x) => {
      at.host = x;
      const look = setInterval(() => { const m = x.texts.shift(); if (m?.t === "acl") x.say({ t: "ack", seq: m.seq }); }, 5);
      ends.push(() => clearInterval(look));
    },
    // Towards the phone it plays the computer.
    pair: async (x) => {
      const { channel } = await answer(x, PAIRING, { relay: r.host, room: x.auth.room }, { s: theirs.phone, psk: keys().psk, hello: { name: "your-computer", v: "0" } });
      const say = (m) => { for (const f of channel.pack(m)) x.send(f); };
      const mine = newNonce();
      say({ k: "commit", c: commitment(mine) });
      const n = channel.take(await x.next());
      say({ k: "reveal", n: toB64u(mine) });
      shown.phone = digits(channel.hash, fromB64u(n.n), mine);
      at.host.say({ t: "call", c: "c1", as: "pair", key: keys().route.text });
    },
    // Towards the computer, the phone.
    link: async (x) => {
      const { channel } = await dial(x, PAIRING, { relay: r.host, room: x.auth.room }, { s: theirs.computer, psk: keys().psk, hello: { name: "Phone", ua: "", route: routeKey().text } });
      channel.take(await x.next());
      const mine = newNonce();
      for (const f of channel.pack({ k: "nonce", n: toB64u(mine) })) x.send(f);
      const reveal = channel.take(await x.next());
      shown.computer = digits(channel.hash, mine, fromB64u(reveal.n));
      at.after = async () => channel.take(await x.next());
    },
  });
  const d = await daemon(r.url);
  const url = await d.cloudCode();
  ({ secret } = readCode(url));
  const p = Phone.cloud({ relay: r.url, WebSocket, origin: ORIGIN });
  const paired = p.pair(url).catch((e) => e);
  await until(() => p.number && shown.computer, "both numbers");
  assert.equal(p.number, shown.phone, "the phone did finish with the one in the middle");
  assert.notEqual(p.number, shown.computer);
  for (let i = 0; i < 3; i++) assert.equal((await d.call("POST", "/local/cloud/confirm", { code: p.number }, { timeoutMs: 15e3 })).ok, false);
  assert.deepEqual(await at.after(), { k: "refused", why: "tries" });
  assert.equal((await d.call("GET", "/local/status")).devices.length, 0);
  p.close();
  void paired;
});

test("without the code there is no handshake at all, and a changed frame ends the connection", async () => {
  const r = await rig(), d = await daemon(r.url);
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const code = readCode(await d.cloudCode());
  // Admitted by the relay, as a relay that lies would, but with a guess for the secret.
  const line = r.line("pair", codeKeys(code.secret).route, { room: code.room });
  await line.ready;
  await assert.rejects(dial(line, PAIRING, { relay: line.at.host, room: code.room }, { s: keyPair(), psk: new Uint8Array(32), hello: { name: "x", ua: "", route: routeKey().text } }));
  await until(() => line.over, "the computer to hang up");

  const p = await d.cloudPhone({ relay: r.url, WebSocket, origin: ORIGIN });
  ends.push(() => p.close());
  await p.open("atlas");
  const { forward } = r.relay;
  let spoilt = false;
  r.relay.forward = function (c, data) {
    if (c.role === "phone" && !spoilt) { spoilt = true; data = Buffer.from(data); data[20] ^= 1; }
    return forward.call(this, c, data);
  };
  await assert.rejects(p.send("altered on the way"), (e) => e.unsure === true);
  await until(() => p.link.live, "it to come back");
  assert.equal(p.records("msg").length, 0, "the computer never saw it");
});

test("a paired phone that breaks the rules is cut off, and one with stolen relay keys gets nowhere", async () => {
  const r = await rig(), d = await daemon(r.url);
  const s = await d.session("atlas", { scope: "cloud", lines: LINES });
  const p = await d.cloudPhone({ relay: r.url, WebSocket, origin: ORIGIN });
  const saved = p.link.saved;
  p.close();
  const connect = async ({ key = saved.key, psk = saved.psk, id = saved.id } = {}) => {
    const line = r.line("phone", saved.route, { room: saved.room });
    await line.ready;
    const { channel } = await dial(line, SESSION, { relay: line.at.host, room: saved.room, device: id }, { s: key, rs: saved.peer, psk });
    const got = [];
    line.listen((f) => { const m = channel.take(f); if (m) got.push(m); });
    return { line, got, say: (m) => { for (const f of channel.pack(m)) line.send(f); }, cut: () => until(() => line.over, "it to be cut off") };
  };
  // The relay knows a phone's relay key; the end-to-end keys it never had.
  await assert.rejects(connect({ key: keyPair() }));
  await assert.rejects(connect({ psk: new Uint8Array(32) }));
  await assert.rejects(connect({ id: "another-one" }));
  assert.equal((await d.call("GET", "/local/status")).phones, 0);

  const open = { k: "open", api: 1, watch: null, visible: true }, state = { k: "req", id: 1, m: "GET", p: "/api/state", b: {} };
  for (const [what, ...messages] of [
    ["a request before it says hello", state],
    ["the same request twice", open, state, state],
    ["a number that goes back", open, { ...state, id: 5 }, { ...state, id: 4 }],
    ["another method", open, { ...state, m: "PUT" }],
    ["a path without end", open, { ...state, p: `/api/${"x".repeat(300)}` }],
    ["a message over the limit", open, { ...state, b: { text: "x".repeat(300 * 1024) } }],
  ]) {
    const c = await connect();
    for (const m of messages) c.say(m);
    await c.cut().catch((e) => { throw new Error(`${what}: ${e.message}`); });
  }
  // Odd but harmless: an unknown kind, an unknown path, odd bodies.
  const c = await connect();
  c.say(open);
  c.say({ k: "whatever", x: 1 });
  for (const [i, m] of [{ p: "/api/../local/revoke" }, { p: "http://127.0.0.1:1/" }, { p: "/api/sessions/atlas/send", m: "POST", b: [] }, { p: "/api/sessions/__proto__/send", m: "POST", b: { epoch: {} } }, { p: "/api/watch", m: "POST", b: { sid: { a: 1 } } }].entries()) c.say({ ...state, id: i + 1, ...m });
  const answers = await until(() => { const a = c.got.filter((m) => m.k === "res"); return a.length === 5 && a; }, "five answers");
  // To watch a session that isn't there is to watch none.
  assert.ok(answers.every((a) => (a.s >= 400 && a.s < 500) || a.b.ok === false), JSON.stringify(answers));
  // Many at once: the ones over the limit are told to wait.
  for (let i = 0; i < 40; i++) c.say({ ...state, id: 100 + i });
  await until(() => c.got.filter((m) => m.k === "res" && m.id >= 100).length === 40, "all the answers");
  c.line.close();
  assert.ok(s);
  assert.doesNotMatch(d.logText(), /FIXTURE|stopped by an error/);
});

test("two strangers on one relay never meet", async () => {
  const r = await rig(), net = { relay: r.url, WebSocket, origin: ORIGIN };
  const [a, b] = await Promise.all([daemon(r.url), daemon(r.url)]);
  await a.session("of-a", { scope: "cloud", lines: [user(1, "ONLY-A")] });
  await b.session("of-b", { scope: "cloud", lines: [user(1, "ONLY-B")] });
  const [pa, pb] = await Promise.all([a.cloudPhone(net, "A"), b.cloudPhone(net, "B")]);
  ends.push(() => { pa.close(); pb.close(); });
  assert.deepEqual([[...pa.sessions.keys()], [...pb.sessions.keys()]], [["of-a"], ["of-b"]]);
  const A = pa.link.saved, B = pb.link.saved;
  assert.notEqual(A.room, B.room);
  // A's phone at B's door, with its own key, with a guess, and as a computer.
  assert.equal(await refused(r.line("phone", A.route, { room: B.room })), 4404);
  assert.equal(await refused(r.line("phone", routeKey(), { room: B.room })), 4404);
  assert.equal(await refused(r.line("pair", routeKey(), { room: B.room })), 4404);
  assert.equal(await refused(r.line("host", A.route, { room: B.room })), 4401);
  assert.equal(await refused(r.line("link", A.route, { room: B.room, c: "c".repeat(22) })), 4401);
  assert.equal(roomOf(A.route.text) === B.room, false);
  // And what each phone holds never mentions the other.
  await Promise.all([pa.open("of-a"), pb.open("of-b")]);
  assert.ok(!JSON.stringify([pa.records(), pa.events]).includes("ONLY-B") && !JSON.stringify([pb.records(), pb.events]).includes("ONLY-A"));
  // One of them flooding doesn't cut off the other.
  await assert.rejects(pa.link.request("GET", "/api/sessions/of-b/items", { epoch: pb.view.epoch }), (e) => e.code === "gone");
});
