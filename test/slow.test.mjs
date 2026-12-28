// A slow connection: what it may hold up, and when it counts as a dead one.
import "./support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { Peer } from "../lib/cloud/peer.mjs";
import { SESSION, dial } from "../web/channel.js";
import { Link, LinkError } from "../web/link-base.js";
import { keyPair } from "../web/noise.js";

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const who = { relay: "relay.example.invalid", room: "r".repeat(22), device: "phone-1" };

// A phone and a computer, and a wire between them that keeps what the computer sends until the phone takes it.
async function joined(core) {
  const p = keyPair(), c = keyPair(), psk = crypto.getRandomValues(new Uint8Array(32));
  const end = () => {
    const x = { got: [], over: false, close() { this.over = true; this.gone(); } };
    x.closed = new Promise((r) => { x.gone = r; });
    x.next = async () => { while (!x.got.length) await new Promise((r) => { x.wake = r; }); return x.got.shift(); };
    return x;
  };
  const a = end(), b = end();
  a.send = (f) => { if (b.take) b.take(new Uint8Array(f)); else { b.got.push(new Uint8Array(f)); b.wake?.(); } };
  b.send = (f) => { a.got.push(new Uint8Array(f)); a.wake?.(); };
  b.listen = (take) => { b.take = take; for (const f of b.got.splice(0)) take(f); };
  const peer = new Peer({ line: b, dev: { id: who.device }, core: { attach: (conn) => { core.conn = conn; }, detach() {}, ...core }, still: () => true, onUp() {} });
  const served = peer.serve(who, { s: c, rs: p.public, psk });
  const { channel } = await dial(a, SESSION, who, { s: p, rs: c.public, psk });
  a.send(channel.pack({ k: "open" })[0]);
  await served;
  const phone = {
    waiting: () => a.got.reduce((n, f) => n + f.length, 0),
    // Takes the next message off the wire, and says it got it if that is what it was asked.
    take({ answer = true } = {}) {
      for (;;) {
        const m = channel.take(a.got.shift());
        if (m?.k === "ping" && answer) a.send(channel.pack({ k: "pong" })[0]);
        if (m) return m;
      }
    },
  };
  return { core, phone, line: b, stop: () => b.close() };
}

test("the rest of a long conversation waits for the phone, and a prompt doesn't wait behind it", async () => {
  let left = 40;
  const core = { sync: (conn) => { while (left && !conn.busy()) { left--; conn.send("sync", { fill: "a".repeat(30000) }); } } }; // 1.2 MB
  const { phone, stop } = await joined(core);
  core.sync(core.conn);
  const most = 128 * 1024 + 40000;
  assert.ok(left > 30, `${40 - left} went out at once`);
  assert.ok(phone.waiting() < most, `${phone.waiting()} bytes on their way`);
  core.conn.send("notice", { what: "permission" });
  let got = 0, ahead = null;
  while (phone.waiting()) {
    const m = phone.take();
    if (m.e === "sync") got++;
    if (m.e === "notice") ahead = got;
    assert.ok(phone.waiting() < most, `${phone.waiting()} bytes on their way`);
  }
  assert.equal(got, 40, "all of it, in the end");
  assert.ok(ahead <= 5, `the prompt came after ${ahead} parts of the conversation`);
  stop();
});

test("a phone that asks for a lot and says it got none of it is cut off", async () => {
  const core = { sync() {}, api: async () => ({ status: 200, body: { fill: "a".repeat(60000) } }) };
  const { phone, line, stop } = await joined(core);
  let sent = 0;
  while (!line.over && sent < 20e6) {
    core.conn.send("session", { fill: "a".repeat(60000) });
    while (phone.waiting()) if (phone.take({ answer: false }).k === "ev") sent += 60000;
  }
  assert.ok(line.over && sent > 3e6 && sent < 5e6, `${sent} bytes`);
  stop();
});

class Fake extends Link {
  began = 0;
  get paired() { return true; }
  async connect(signal) {
    this.began++;
    this.connected();
    await new Promise((r) => { signal.addEventListener("abort", r, { once: true }); });
  }
  request() { return this.answer(); }
}

test("no answer ends a connection that is silent, not one that is only slow", async () => {
  const link = new Fake();
  link.start();
  assert.ok(link.live);
  const nothing = Object.assign(new LinkError("No answer came back."), { unsure: true });
  for (const ask of ["here", "watch"]) {
    const before = link.began;
    link.answer = async () => { await sleep(10); link.heard(); await sleep(10); throw nothing; };
    await link[ask]();
    await sleep(5);
    assert.equal(link.began, before, `${ask}: something else came in, so it stays`);
    link.answer = async () => { await sleep(10); throw nothing; };
    await link[ask]();
    await sleep(5);
    assert.equal(link.began, before + 1, `${ask}: nothing came in, so it starts over`);
    link.answer = async () => { await sleep(5); link.heard(); throw new LinkError("The computer doesn't know this stream.", { code: "stream" }); };
    await link[ask]();
    await sleep(5);
    assert.equal(link.began, before + 2, `${ask}: the computer has let go of it`);
  }
  link.stop();
});

test("whether a phone has been awake on one connection ever since somebody wrote something", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: 1e12 });
  const link = new Fake();
  link.start();
  t.after(() => link.stop());
  const then = Date.now(), wait = (ms) => { for (; ms > 0; ms -= 5000) t.mock.timers.tick(Math.min(ms, 5000)); link.heard(); };
  wait(60e3);
  assert.ok(link.steady(then), "pictures can take a minute");
  t.mock.timers.setTime(Date.now() + 3600e3); // asleep: the clock went on, and the timers didn't
  assert.equal(link.steady(then), false, "before its first tick");
  assert.ok(link.steady(Date.now()), "what is written now is another matter");
  wait(5000);
  assert.equal(link.steady(then), false, "and after it");
  const now = Date.now();
  wait(5000);
  assert.ok(link.steady(now));
  link.connected();
  assert.deepEqual([link.steady(now), link.steady(Date.now())], [false, true], "another connection");
});
