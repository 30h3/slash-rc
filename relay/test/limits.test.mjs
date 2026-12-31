// What the relay withstands: slow readers, floods, budgets, silence, restarts. And what it never says.
import assert from "node:assert/strict";
import test from "node:test";
import { addressKey, clientAddress, networkOf, proxyList } from "../src/limits.mjs";
import { CLOSE } from "../src/relay.mjs";
import { ORIGIN, Rig, refused, routeKey, sleep, until } from "./support.mjs";

let rig;
test.beforeEach(() => { rig = null; });
test.afterEach(() => rig?.stop());
const wide = { ROOM_BYTES_PER_SEC: 1e9, ROOM_BURST_BYTES: 1e9, BYTES_PER_SEC: 1e9, BURST_BYTES: 1e9, ROOM_BYTES_PER_DAY: 1e12 };
const frame = new Uint8Array(60000).fill(7);

async function joined(limits) {
  rig ??= await Rig.start({ limits });
  const key = routeKey();
  const c = await rig.computer({ phones: [key] });
  const p = await rig.phone(c, key);
  await until(() => c.links[0]?.joined, "both ends");
  return { c, p, link: c.links[0], key };
}

test("a slow reader holds back its sender, not the relay's memory, and nobody else", async () => {
  const { p, link } = await joined({ ...wide, BUFFER_BYTES: 200000 });
  const other = await joined();
  p.ws.pause();
  const total = 400;
  for (let i = 0; i < total; i++) link.send(frame); // 24 MB
  await until(() => rig.relay.metrics.get('held_total{why="slow"}') > 0, "the sender to be held back");
  await sleep(200);
  // The operating system's own socket buffers take some; what the relay holds stays near its limit.
  assert.ok(rig.relay.buffered < 1.5e6, `${rig.relay.buffered} bytes held`);
  const t = performance.now();
  other.p.send(new Uint8Array([1]));
  await until(() => other.link.got.length, "the other pair");
  assert.ok(performance.now() - t < 200, "the other pair doesn't wait");
  p.ws.resume();
  await until(() => p.got.length === total, "everything to arrive in the end", 15e3);
  assert.equal(p.got.reduce((n, f) => n + f.length, 0), total * frame.length);
  assert.ok(rig.relay.buffered <= 0 + 1, "and nothing is left behind");
});

test("one that stays too slow is dropped, and its bytes are let go", async () => {
  const { p, link } = await joined({ ...wide, BUFFER_BYTES: 100000, SLOW_MS: 300 });
  p.ws.pause();
  for (let i = 0; i < 400; i++) link.send(frame);
  await until(() => link.over, "the pair to end", 8000);
  assert.equal(link.code, CLOSE.DONE);
  await until(() => rig.relay.conns.size === 1 && rig.relay.buffered === 0, "the relay to let go", 8000);
  p.ws.resume();
  await until(() => p.over, "the phone to hear");
});

test("a room's budget slows it down and loses nothing", async () => {
  const { p, link } = await joined({ ...wide, ROOM_BYTES_PER_SEC: 600000, ROOM_BURST_BYTES: 120000 });
  const t = performance.now();
  for (let i = 0; i < 12; i++) link.send(frame); // 720 kB: 120 at once, 600 at 600 a second
  await until(() => p.got.length === 12, "all of it");
  const ms = performance.now() - t;
  assert.ok(ms > 700 && ms < 2500, `took ${Math.round(ms)} ms`);
});

test("rooms share the relay's budget fairly", async () => {
  const limits = { ...wide, BYTES_PER_SEC: 1200000, BURST_BYTES: 120000 };
  const pairs = [await joined(limits), await joined(), await joined()];
  // One wants far more than the others.
  for (let i = 0; i < 200; i++) pairs[0].link.send(frame);
  for (let i = 0; i < 8; i++) for (const x of pairs.slice(1)) x.link.send(frame);
  await until(() => pairs.slice(1).every((x) => x.p.got.length === 8), "the small ones", 8000);
  const greedy = pairs[0].p.got.length;
  assert.ok(greedy < 40, `the big one got ${greedy} frames meanwhile`);
  assert.ok(greedy >= 4, "and isn't starved");
});

test("while the relay is at its limit, whoever sends little doesn't wait in line", async () => {
  const busy = await joined({ ...wide, BYTES_PER_SEC: 300000, BURST_BYTES: 60000 }), calm = await joined();
  for (let i = 0; i < 100; i++) busy.link.send(frame); // 6 MB, which is 20 seconds of it
  await until(() => rig.relay.metrics.get('held_total{why="all"}') > 1, "the limit");
  const t = performance.now(), answer = new Uint8Array(300);
  for (let i = 1; i <= 10; i++) {
    calm.p.send(answer);
    await until(() => calm.link.got.length === i, "an approval");
    calm.link.send(answer);
    await until(() => calm.p.got.length === i, "its answer");
  }
  await rig.phone(calm.c, calm.key);
  await until(() => calm.c.links[1]?.joined, "the phone to be back");
  assert.ok(performance.now() - t < 700, `took ${Math.round(performance.now() - t)} ms`);
  // That lasts for a little, not for as much as it likes.
  for (let i = 0; i < 40; i++) calm.c.links[1].send(new Uint8Array(1000));
  await until(() => [...rig.relay.conns].some((c) => c.role === "link" && c.room.id === calm.c.room && c.holds.has("all")), "its turn to wait");
  assert.ok(busy.p.got.length < 60);
});

// How a phone is turned away: the code, and the word with it.
async function reason(c, key, as = "phone") {
  const l = rig.line(as, key, { room: c.room });
  return new Promise((r) => { l.ws.addEventListener("close", (e) => r([e.code, e.reason])); });
}

test("the day's allowance ends the connection and refuses the next", async () => {
  const { p, link, c, key } = await joined({ ...wide, ROOM_BYTES_PER_DAY: 200000 });
  let why = "";
  p.ws.addEventListener("close", (e) => { why = e.reason; });
  for (let i = 0; i < 5; i++) link.send(frame);
  await until(() => p.over, "the cut");
  assert.deepEqual([p.code, why], [CLOSE.LIMIT, "day"]);
  assert.equal(await refused(rig.line("phone", key, { room: c.room })), CLOSE.LIMIT);
  assert.deepEqual([await reason(c, key), await reason(c, routeKey())], [[CLOSE.LIMIT, "day"], [CLOSE.AWAY, ""]], "whoever isn't on the list hears no more than before");
  assert.equal(c.host.over, false, "the computer stays connected");
  const back = await rig.computer({ key: c.key, phones: [key] });
  assert.equal(await refused(rig.line("phone", key, { room: back.room })), CLOSE.LIMIT, "coming back doesn't reset it");
  rig.relay.day--; // tomorrow
  rig.relay.tick();
  assert.ok(await rig.phone(back, key));
});

test("where anybody gets in, new keys don't bring a new allowance", async () => {
  const day = 100000, key = routeKey();
  rig = await Rig.start({ limits: { ...wide, ROOM_BYTES_PER_DAY: day, COMPUTERS_PER_NETWORK: 2 } });
  // Each uses what one computer may have, and makes itself new keys.
  const spend = async () => {
    const c = await rig.computer({ phones: [key] }), p = await rig.phone(c, key).catch(() => null);
    if (p) {
      await until(() => c.links.length, "the connection");
      await c.links[0].ready;
      for (let i = 0; i < 2; i++) c.links[0].send(new Uint8Array(60000));
      await until(() => p.over, "the cut");
      assert.equal(p.code, CLOSE.LIMIT);
    }
    c.host.close();
    await until(() => !rig.relay.rooms.size, "it to leave");
    return p ? "spent" : "refused";
  };
  assert.deepEqual([await spend(), await spend(), await spend()], ["spent", "spent", "refused"]);
  rig.relay.day--; // tomorrow
  rig.relay.tick();
  assert.equal(await spend(), "spent");
});

test("too many connections are refused: from one address, or in all", async () => {
  rig = await Rig.start({ limits: { CONNECTIONS_PER_ADDRESS: 3 } });
  for (let i = 0; i < 3; i++) await rig.raw();
  const x = await rig.raw();
  assert.deepEqual([x.status, x.headers["retry-after"]], [429, "30"]);
  rig.open[0].close();
  await until(async () => (await rig.raw()).status === null, "room for another");
  await rig.stop();

  rig = await Rig.start({ limits: { CONNECTIONS_PER_ADDRESS: 0, CONNECTIONS: 2 } });
  await rig.computer();
  await rig.computer();
  assert.equal((await rig.raw()).status, 503);
  await rig.stop();

  rig = await Rig.start({ limits: { NEW_PER_ADDRESS_PER_MIN: 5 } });
  let fine = 0;
  for (let i = 0; i < 12; i++) { const r = await rig.raw(); if (r.status === null) { fine++; r.close(); } }
  assert.equal(fine, 5, "even when each one leaves again");
});

test("a flood of connections that never sign in keeps nobody else out", async () => {
  rig = await Rig.start({ limits: { UNKNOWN: 10 }, proxies: "127.0.0.1/32", header: "x-forwarded-for" });
  const from = (ip) => ({ headers: { "x-forwarded-for": ip } });
  // Someone is just coming in, slowly, when a network with many addresses opens connection after connection.
  const slow = await rig.raw(from("198.51.100.7"));
  const flood = [];
  for (let i = 0; i < 40; i++) flood.push(await rig.raw(from(`2001:db8:7:${i.toString(16)}::1`)));
  assert.ok(flood.every((x) => x.status === null), "a full house refuses nobody by itself");
  assert.equal(rig.relay.unknown, 10);
  await until(() => flood.filter((x) => x.code).length === 31, "the oldest of the flood to be let go");
  assert.equal(slow.code, null, "the newcomer keeps its place");
  const key = routeKey();
  slow.ws.send(JSON.stringify(rig.sign(key, slow, "host")));
  await until(() => slow.texts.some((m) => m.t === "ok"), "it to be signed in");
  await rig.line("host", routeKey(), from("203.0.113.9")).ready; // and others still come in
  assert.ok(rig.relay.conns.size <= 13, `${rig.relay.conns.size} connections held`);
  assert.deepEqual([networkOf("198.51.100.7"), networkOf("2001:db8:7:1"), networkOf("unknown")], ["198.51.100", "2001:db8:7", "unknown"]);
});

test("a computer has a limited number of phones, calls and things to say", async () => {
  rig = await Rig.start({ limits: { PHONES_PER_ROOM: 2 } });
  const keys = [routeKey(), routeKey(), routeKey()];
  const c = await rig.computer({ phones: keys.slice(0, 2) });
  c.host.say({ t: "acl", seq: 9, phones: keys.map((k) => k.text), pair: null });
  await until(() => c.host.over, "the long list to be refused");
  assert.equal(c.host.code, CLOSE.BAD);
  const d = await rig.computer({ phones: [keys[0]] });
  for (let i = 0; i < 60; i++) d.host.say({ t: "drop", c: "A".repeat(22) });
  await until(() => d.host.over, "the flood to end");
  assert.equal(d.host.code, CLOSE.LIMIT);
  const e = await rig.computer({ phones: [keys[0]] });
  const codes = [], began = performance.now();
  for (let i = 0; i < 30; i++) codes.push(await refused(rig.line("phone", keys[0], { room: e.room })));
  assert.deepEqual([...new Set(codes)], ["open"]);
  assert.ok(performance.now() - began > 9000, "a phone that keeps coming back has to wait");
});

test("a phone that calls again and again keeps nobody else out, and a computer gets no more calls than older versions of slash-rc take", async (t) => {
  let ahead = 0;
  t.mock.method(performance, "now", ((real) => () => real() + ahead)(performance.now.bind(performance)));
  rig = await Rig.start({ limits: { CONNECTIONS_PER_ADDRESS: 0, NEW_PER_ADDRESS_PER_MIN: 0 } });
  const others = Array.from({ length: 7 }, () => routeKey()), guest = routeKey(), c = await rig.computer({ phones: [...others, guest], take: false });
  // What a computer of slash-rc 0.5.0 counts (`told` in lib/cloud/host.mjs), at its worst.
  let spare = 20, least = 20, last = 0, n = 0;
  const count = async () => { await sleep(5); for (; n < c.calls.length; n++) { spare = Math.min(20, spare + (ahead - last) / 1000) - 1; last = ahead; least = Math.min(least, spare); } };
  // Whether the computer hears of it at once. If not, it waits.
  const calls = (key) => c.calls.filter((x) => x.key === key.text).length;
  const call = async (key) => { const had = calls(key), x = await rig.raw({ origin: ORIGIN }); await until(() => x.texts.length, "its hello"); x.ws.send(JSON.stringify(rig.sign(key, x, "phone", { room: c.room }))); await until(() => x.code || x.texts[1]?.t === "ok", "an answer"); await sleep(1); return calls(key) > had; };
  for (let i = 0; i < 40; i++) await call(guest);
  assert.equal(await call(guest), false);
  for (const key of others) assert.deepEqual([await call(key), await call(key)], [true, true], "each of the others gets in at once, also when it loses the line right after that");
  await count();
  assert.equal(await call(others[0]), false);
  ahead += 10e3;
  assert.deepEqual([await call(others[0]), await call(guest)], [true, true], "what has waited is no debt");
  await count();
  // For five minutes seven of the eight keep calling, and the last one comes now and then.
  let got = 0;
  for (let s = 0; s < 300; s += 5) {
    ahead += 5000;
    for (const key of [guest, ...others.slice(1)]) for (let i = 0; i < 2; i++) await call(key);
    if (s % 20 === 15) got += await call(others[0]);
    await count();
  }
  assert.equal(got, 15);
  assert.ok(least >= 0, `an older computer would have dropped some: ${least}`);
  // Once a phone is off the list nothing is left of what it did, and coming back with the same list changes nothing.
  await c.allow([others[0]]);
  ahead += 2000;
  assert.equal(await call(others[0]), true);
  assert.deepEqual([...rig.relay.rooms.get(c.room).own.keys()], [others[0].text]);
  while (await call(others[0]));
  const back = await rig.computer({ phones: [others[0]], key: c.key, take: false });
  c.calls = back.calls;
  assert.equal(await call(others[0]), false, "a computer that connects again resets nothing");
  back.host.close();
});

test("a call that comes too early waits for its share, as long as a phone does, and only the newest of a key", async () => {
  rig = await Rig.start();
  const keys = Array.from({ length: 8 }, () => routeKey()), [guest, own] = keys, c = await rig.computer({ phones: keys }), of = (key) => c.calls.filter((x) => x.key === key.text).length;
  const dial = (key) => refused(rig.line("phone", key, { room: c.room }));
  for (let i = 0; i < 4; i++) await dial(guest); // what is there for whoever comes first is gone as well
  assert.deepEqual([await dial(own), await dial(own), of(own)], ["open", "open", 2]);
  const began = Date.now(), first = dial(own), second = sleep(50).then(() => dial(own)), busy = [1, 2, 3, 4].map((i) => sleep(i * 100).then(() => dial(guest)));
  assert.deepEqual([await first, await second], [CLOSE.REPLACED, "open"]);
  assert.ok(Date.now() - began > 8000 && Date.now() - began < 12000, `after ${Date.now() - began} ms`);
  assert.equal(of(own), 3, "a call that was replaced while it waited has cost nothing");
  assert.deepEqual(await Promise.all(busy), [CLOSE.REPLACED, CLOSE.REPLACED, CLOSE.REPLACED, "open"]);
  // Taken off the list while it waits, or gone by itself: nothing comes of it.
  const room = rig.relay.rooms.get(c.room);
  for (const b of [room.rest, ...room.own.values()]) b.left = 0;
  const gone = dial(own), left = rig.line("phone", guest, { room: c.room });
  await until(() => [...room.conns].filter((x) => x.role === "phone" && x.state === "in").length === 2, "both to wait");
  left.close();
  await c.allow(keys.slice(2));
  assert.equal(await gone, CLOSE.AWAY);
  assert.deepEqual([of(own), of(guest)], [3, 5]);
});

test("a phone that calls too often hears that it was that, and not the day's amount", async () => {
  rig = await Rig.start();
  const key = routeKey(), code = routeKey(), c = await rig.computer({ phones: [key], pair: code, take: false }), room = rig.relay.rooms.get(c.room);
  for (const b of [room.rest, room.own.get(key.text)]) b.left = -100;
  assert.deepEqual(await reason(c, key), [CLOSE.LIMIT, "calls"]);
  for (let i = 0; i < 3; i++) rig.line("pair", code, { room: c.room });
  await until(() => [...room.conns].filter((x) => x.role === "pair").length === 3, "three with the code");
  assert.deepEqual(await reason(c, code, "pair"), [CLOSE.LIMIT, "calls"]);
  c.host.close();
  await until(() => !rig.relay.rooms.size, "the computer to be gone");
  assert.deepEqual(await reason(c, key), [CLOSE.AWAY, ""]);
});

test("however many phones a relay allows, none has a share of less than one call", async () => {
  rig = await Rig.start({ limits: { PHONES_PER_ROOM: 24 } });
  const keys = Array.from({ length: 24 }, () => routeKey()), c = await rig.computer({ phones: keys });
  assert.deepEqual(new Set(await Promise.all(keys.map((k) => refused(rig.line("phone", k, { room: c.room }))))), new Set(["open"]));
});

test("messages that are too long, compressed, in pieces without end, or of the wrong kind", async () => {
  const { c, p, link, key } = await joined(wide);
  p.ws.send(new Uint8Array(65536));
  await until(() => p.over && link.over, "the pair to end");
  assert.equal(p.code, 1009);
  const q = await rig.phone(c, key);
  q.ws.send("text where frames go");
  await until(() => q.over, "the pair to end");
  assert.equal(q.code, CLOSE.BAD);
  // A client that asks for compression doesn't get it.
  const z = await rig.phone(c, key).then(() => rig.line("phone", key, { room: c.room, perMessageDeflate: true }));
  await z.ready;
  assert.equal(z.ws.extensions, "");
  for (let i = 0; i < 80; i++) z.ws.send(new Uint8Array(10), { fin: false });
  await until(() => z.over, "the endless message to end");
});

test("floods that carry nothing are cut off too: pings, pongs nobody asked for, and tiny frames", async () => {
  rig = await Rig.start();
  for (const what of ["ping", "pong"]) {
    const x = await rig.raw(); // not even signed in
    x.ws.pause(); // and it reads none of the answers
    for (let i = 0; i < 20000 && x.ws.readyState === 1; i++) x.ws[what](Buffer.alloc(100));
    await until(() => rig.relay.conns.size === 0, `the ${what} flood to end`, 2000);
    x.close();
  }
  await rig.stop();
  // An empty frame counts for 64 bytes, so these come to 384 kB: 64 at once, and the rest at 256 a second.
  rig = await Rig.start({ limits: { ...wide, ROOM_BYTES_PER_SEC: 256000, ROOM_BURST_BYTES: 64000 } });
  const { p, link } = await joined();
  const t = performance.now();
  for (let i = 0; i < 5000; i++) p.send(new Uint8Array(0));
  await until(() => link.got.length >= 1000, "the flood to start");
  for (let i = 0; i < 1000; i++) p.send(new Uint8Array(0));
  await until(() => link.got.length === 6000, "all of it");
  const ms = performance.now() - t;
  assert.ok(ms > 700 && ms < 3000, `took ${Math.round(ms)} ms`);
});

test("a connection that stops answering is noticed, and so is a pair that says nothing", async () => {
  rig = await Rig.start({ limits: { ...wide, PING_MS: 300, IDLE_MS: 2500 } });
  const key = routeKey();
  const c = await rig.computer({ phones: [key] });
  const p = await rig.phone(c, key);
  await sleep(1500);
  assert.equal(p.over, false, "one that answers pings stays");
  await until(() => p.over, "the silent pair to end", 5000);
  const dead = await rig.raw();
  await until(() => dead.texts.length, "the challenge");
  dead.ws.send(JSON.stringify(rig.sign(routeKey(), dead, "host")));
  await until(() => rig.relay.rooms.size === 2, "it to be in");
  dead.ws._socket.pause(); // its machine went to sleep: nothing is answered, nothing is closed
  await until(() => rig.relay.rooms.size === 1, "the dead one to go", 6000);
});

test("a restart says goodbye to everyone, refuses newcomers and then stops", async () => {
  const { c, p, link } = await joined(wide);
  const ready = () => fetch(`http://127.0.0.1:${rig.adminPort}/readyz`).then((r) => r.status);
  assert.equal(await ready(), 200);
  const stopping = rig.relay.stop(1000);
  assert.equal((await rig.raw()).status, 503);
  await until(() => p.over && link.over && c.host.over, "everyone to hear");
  assert.deepEqual([p.code, link.code, c.host.code], [1001, 1001, 1001]);
  await stopping;
  await assert.rejects(ready());
});

test("neither its metrics nor its log name anyone", async () => {
  const { c, p, link, key } = await joined(wide);
  p.send(new TextEncoder().encode("CANARY-PAYLOAD"));
  await until(() => link.got.length, "the frame");
  await refused(rig.line("phone", routeKey(), { room: c.room }));
  p.close();
  await until(() => link.over, "the pair to end");
  const said = `${await rig.metrics()}\n${rig.logs.join("\n")}`;
  for (const secret of [c.room, c.key.text, key.text, "127.0.0.1", "CANARY", c.calls[0].c]) assert.ok(!said.includes(secret), secret);
  assert.match(said, /^slash_rc_relay_rooms 1$/m);
  assert.match(said, /^slash_rc_relay_pipe_bytes_count 1$/m);
  assert.match(said, /^slash_rc_relay_forwarded_bytes_total\{to="computer"\} 14$/m);
  for (const line of (await rig.metrics()).trim().split("\n")) assert.match(line, /^slash_rc_relay_[a-z0-9_]+(\{(?:why|how|code|to|kind|le)="[A-Za-z0-9+]+"\})? -?[\d.e+]+$/);
});

test("who a connection comes from, behind proxies and without", () => {
  const from = (remote, headers, proxies = "10.0.0.0/8, fd00::/8", header = "x-forwarded-for") => clientAddress({ socket: { remoteAddress: remote }, headers }, { proxies: proxyList(proxies), header });
  const xff = (v) => ({ "x-forwarded-for": v });
  assert.equal(from("203.0.113.9", xff("198.51.100.1")), "203.0.113.9", "a stranger's header means nothing");
  assert.equal(from("::ffff:10.1.2.3", xff("198.51.100.1")), "198.51.100.1");
  assert.equal(from("10.1.2.3", xff("1.2.3.4, 198.51.100.1, 10.9.9.9")), "198.51.100.1", "only what the proxies added counts");
  assert.equal(from("10.1.2.3", xff("nonsense")), "10.1.2.3");
  assert.equal(from("10.1.2.3", {}), "10.1.2.3");
  assert.equal(from("10.1.2.3", xff("10.0.0.1, 10.0.0.2")), "10.1.2.3");
  assert.equal(from("fd00::5", xff("2001:db8::1")), "2001:db8::1");
  assert.equal(from("10.1.2.3", xff("198.51.100.1"), ""), "10.1.2.3", "no trusted proxies, no header");
  assert.equal(from("10.1.2.3", { "cf-connecting-ip": "198.51.100.7" }, "10.0.0.0/8", "cf-connecting-ip"), "198.51.100.7");
  assert.deepEqual(["203.0.113.9", "::ffff:203.0.113.9", "2001:db8:1:2:3:4:5:6", "2001:0db8:0001:0002::1", "2001:db8::1", "::1", "", "x"].map(addressKey), ["203.0.113.9", "203.0.113.9", "2001:db8:1:2", "2001:db8:1:2", "2001:db8:0:0", "0:0:0:0", "unknown", "unknown"]);
});
