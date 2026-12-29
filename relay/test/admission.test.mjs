// Who gets in: hosts, origins, roles, signatures, access lists, invites and the switch.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import test from "node:test";
import { Admission, readInvite, signInvite } from "../src/admission.mjs";
import { readConfig } from "../src/config.mjs";
import { CLOSE } from "../src/relay.mjs";
import { ORIGIN, Rig, refused, roomOf, routeKey, until } from "./support.mjs";

let rig;
test.beforeEach(async () => { rig = null; });
test.afterEach(() => rig?.stop());

test("a phone and its computer are joined, and exchange frames unchanged", async () => {
  rig = await Rig.start();
  const key = routeKey();
  const c = await rig.computer({ phones: [key] });
  const p = await rig.phone(c, key);
  const [link] = c.links;
  await link.ready;
  const frames = [new Uint8Array([0]), crypto.getRandomValues(new Uint8Array(65535)), new Uint8Array(0)];
  for (const f of frames) { p.send(f); link.send(f); }
  await until(() => p.got.length === 3 && link.got.length === 3, "the frames");
  assert.deepEqual(p.got, frames);
  assert.deepEqual(link.got, frames);
  p.close();
  await until(() => link.over, "the computer's side to close too");
});

test("only the exact path, host, origin and subprotocol are answered", async () => {
  rig = await Rig.start();
  for (const [what, options, status] of [
    ["another path", { path: "/v2" }, 404], ["a query", { path: "/v1?x=1" }, 404], ["the root", { path: "/" }, 404],
    ["another host", { headers: { host: "relay.example.invalid" } }, 421], ["another origin", { origin: "https://evil.example.invalid" }, 403],
    ["a lookalike origin", { origin: `${ORIGIN}.evil.invalid` }, 403], ["no origin to speak of", { origin: "null" }, 403], ["another protocol", { protocol: "chat" }, 400],
  ]) assert.equal((await rig.raw(options)).status, status, what);
  const get = (path) => new Promise((resolve) => http.get({ host: "127.0.0.1", port: rig.port, path }, (res) => { res.resume(); resolve(res.statusCode); }));
  for (const path of ["/", "/v1", "/healthz", "/readyz", "/metrics"]) assert.equal(await get(path), 404, `plain ${path}`);
  assert.match(await rig.metrics(), /refused_total\{why="origin"\} 3/);
});

test("signing in takes the right key, role, relay, room and this connection's challenge", async () => {
  rig = await Rig.start();
  const key = routeKey(), mine = routeKey(), other = routeKey();
  const c = await rig.computer({ phones: [key], key: mine });
  const attempt = async (make, options = {}) => {
    const x = await rig.raw(options);
    await until(() => x.texts.length, "the challenge");
    x.ws.send(typeof make === "function" ? make(x) : make);
    return x.closed();
  };
  const phone = { origin: ORIGIN };
  const say = (k, as, more = {}, edit = {}) => (x) => JSON.stringify({ ...rig.sign(k, x, as, more), ...edit });
  for (const [what, make, options, code] of [
    ["not JSON", "hello", {}, CLOSE.BAD], ["null", "null", {}, CLOSE.BAD], ["a frame", Buffer.from([1, 2]), {}, CLOSE.BAD], ["something else first", '{"t":"acl"}', {}, CLOSE.BAD],
    ["a long message", JSON.stringify({ t: "auth", x: "x".repeat(5000) }), {}, CLOSE.BAD],
    ["brackets in brackets", say(mine, "host", {}, { more: [[[[[[[[1]]]]]]]] }), {}, CLOSE.BAD],
    ["an unknown role", say(mine, "admin"), {}, CLOSE.BAD],
    ["a room that isn't text", say(key, "phone", { room: c.room }, { room: [c.room] }), phone, CLOSE.BAD],
    ["a second spelling of the key", (x) => { const m = rig.sign(key, x, "phone", { room: c.room }); return JSON.stringify({ ...m, key: m.key.slice(0, -1) + "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"["ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".indexOf(m.key.at(-1)) + 1] }); }, phone, CLOSE.BAD],
    ["another connection's challenge", say(key, "phone", { room: c.room, nonce: "A".repeat(32) }), phone, CLOSE.WHO],
    ["a signature for another relay", say(key, "phone", { room: c.room, host: "relay.example.invalid" }), phone, CLOSE.WHO],
    ["a signature for another role", say(key, "pair", { room: c.room }, { as: "phone" }), phone, CLOSE.WHO],
    ["a signature for another room", say(key, "phone", { room: roomOf(other.text) }, { room: c.room }), phone, CLOSE.WHO],
    ["someone else's key", say(other, "phone", { room: c.room }, { key: key.text }), phone, CLOSE.WHO],
    ["a room that isn't this computer's", say(other, "host", { room: c.room }), {}, CLOSE.WHO],
    ["a page that says it's a computer", say(mine, "host"), phone, CLOSE.WHO],
    ["a program that says it's a phone", say(key, "phone", { room: c.room }), {}, CLOSE.WHO],
    ["a phone the computer doesn't know", say(other, "phone", { room: c.room }), phone, CLOSE.AWAY],
    ["a computer that isn't there", say(other, "phone", { room: roomOf(other.text) }), phone, CLOSE.AWAY],
    ["pairing when no code is open", say(key, "pair", { room: c.room }), phone, CLOSE.AWAY],
    ["a call that isn't waiting", say(mine, "link", { c: "A".repeat(22) }), {}, CLOSE.AWAY],
  ]) assert.equal(await attempt(make, options), code, what);
  assert.equal(c.calls.length, 0, "the computer heard of none of it");
});

test("a key that nobody holds opens no room, whatever OpenSSL thinks of its signature", async (t) => {
  rig = await Rig.start();
  t.mock.method(crypto, "verify", () => true); // Node 20's does say that for some of these
  const attempt = async (key) => {
    const x = await rig.raw();
    await until(() => x.texts.length, "the challenge");
    x.ws.send(JSON.stringify({ t: "auth", as: "host", room: roomOf(key), key, sig: "A".repeat(86) }));
    return Promise.race([x.closed(), until(() => rig.relay.rooms.has(roomOf(key)), "the room").then(() => "in")]);
  };
  assert.equal(await attempt(routeKey().text), "in", "the signature isn't looked at in this test");
  const bytes = (n) => Buffer.from(n.toString(16).padStart(64, "0"), "hex").reverse(), p = 2n ** 255n - 19n, eighth = 0x05fc536d880238b13933c6d305acdfd5f098eff289f4c345b027b2c28f95e826n;
  for (const y of [0n, 1n, p - 1n, p, p + 1n, eighth, p - eighth]) for (const sign of [0n, 2n ** 255n]) assert.equal(await attempt(bytes(y + sign).toString("base64url")), CLOSE.WHO, `${y}`);
});

test("one who says nothing is let go", async () => {
  rig = await Rig.start({ limits: { SIGN_IN_MS: 80, PICKUP_MS: 80 } });
  assert.equal(await (await rig.raw()).closed(), CLOSE.WHO);
  // And so is a phone whose computer doesn't pick up.
  const key = routeKey();
  const c = await rig.computer({ phones: [key], take: false });
  assert.equal(await refused(rig.line("phone", key, { room: c.room })), CLOSE.AWAY);
  assert.equal(c.calls.length, 1);
});

test("a computer's list decides who may come, at once", async () => {
  rig = await Rig.start();
  const [a, b, code] = [routeKey(), routeKey(), routeKey()];
  const c = await rig.computer({ phones: [a, b] });
  const pa = await rig.phone(c, a), pb = await rig.phone(c, b);
  await c.allow([b]);
  await until(() => pa.over, "the removed phone to be cut off");
  assert.equal(pa.code, CLOSE.AWAY);
  assert.equal(pb.over, false);
  assert.equal(await refused(rig.line("phone", a, { room: c.room })), CLOSE.AWAY);
  // The key in a QR code works for pairing only, while it is on the list.
  await c.allow([b], code);
  assert.equal(await refused(rig.line("phone", code, { room: c.room })), CLOSE.AWAY);
  const pairing = await rig.phone(c, code, "pair");
  assert.equal(c.calls.at(-1).as, "pair");
  await c.allow([b]);
  await until(() => pairing.over, "the pairing connection to end with its code");
  assert.equal(await refused(rig.line("pair", code, { room: c.room })), CLOSE.AWAY);
  // A code runs out by itself too.
  code.ttl = 1;
  await c.allow([b], code);
  await new Promise((r) => setTimeout(r, 1050));
  assert.equal(await refused(rig.line("pair", code, { room: c.room })), CLOSE.AWAY);
  // A list that isn't one ends the computer's connection, and with it the room.
  c.host.say({ t: "acl", seq: 99, phones: ["x"], pair: null });
  await until(() => c.host.over && pb.over, "the room to end");
  assert.equal(c.host.code, CLOSE.BAD);
});

test("nobody is joined across rooms", async () => {
  rig = await Rig.start();
  const [a, b] = [routeKey(), routeKey()];
  const one = await rig.computer({ phones: [a], take: false }), two = await rig.computer({ phones: [b] });
  // Another computer can't pick up this one's call, even when it knows the call's id.
  const waiting = rig.line("phone", a, { room: one.room });
  await until(() => one.calls.length, "the call");
  assert.equal(await refused(rig.line("link", two.key, { c: one.calls[0].c })), CLOSE.AWAY);
  assert.equal(await refused(rig.line("link", two.key, { room: one.room, c: one.calls[0].c })), CLOSE.WHO);
  // Nor can a phone of one get into the other.
  assert.equal(await refused(rig.line("phone", a, { room: two.room })), CLOSE.AWAY);
  two.host.say({ t: "drop", c: one.calls[0].c });
  const link = rig.line("link", one.key, { c: one.calls[0].c });
  await Promise.all([waiting.ready, link.ready]);
  assert.equal(two.calls.length, 0);
  // A call is picked up once.
  assert.equal(await refused(rig.line("link", one.key, { c: one.calls[0].c })), CLOSE.AWAY);
});

test("the newest connection of a phone or a computer replaces the one before", async () => {
  rig = await Rig.start();
  const key = routeKey();
  const c = await rig.computer({ phones: [key] });
  const first = await rig.phone(c, key), second = await rig.phone(c, key);
  await until(() => first.over, "the first to end");
  assert.equal(first.code, CLOSE.REPLACED);
  assert.equal(second.over, false);
  const again = await rig.computer({ phones: [key], key: c.key });
  await until(() => c.host.over && second.over, "the old room to end");
  assert.equal(c.host.code, CLOSE.REPLACED);
  assert.ok(await rig.phone(again, key));
});

test("the switch: closed, open, off, and a file that can't be read", async () => {
  rig = await Rig.start({ admission: { mode: "closed", maxRooms: 5 } });
  assert.equal(await refused(rig.line("host", routeKey())), CLOSE.SHUT);
  const change = async (what, mode) => { rig.admit(what); await until(() => rig.relay.admission.mode === mode, `it to be ${mode}`); };
  await change({ mode: "open", maxRooms: 1 }, "open");
  const key = routeKey();
  const c = await rig.computer({ phones: [key] });
  const p = await rig.phone(c, key);
  assert.equal(await refused(rig.line("host", routeKey())), CLOSE.BUSY, "full");
  await change({ mode: "closed", maxRooms: 5 }, "closed");
  assert.equal(await refused(rig.line("host", routeKey())), CLOSE.SHUT);
  assert.equal(p.over, false, "closing the door leaves those inside");
  await change({ mode: "off" }, "off");
  await until(() => p.over && c.host.over, "everyone to be cut off");
  assert.equal(c.host.code, CLOSE.SHUT);
  await change({ mode: "open", maxRooms: 5 }, "open");
  await change("{oops", "closed");
});

test("a typing mistake in the admission file closes the relay and says what is wrong", async () => {
  rig = await Rig.start({ admission: { mode: "open", maxRooms: 5 } });
  const c = await rig.computer();
  for (const [what, why] of [
    [{ mode: "open", maxRooms: 5, denyInvite: ["abc-secret"] }, "a setting that doesn't exist"], [{ mode: "open", maxRooms: 5, denyInvites: "abc-secret" }, "denyInvites isn't a list"],
    [{ mode: "open", maxRooms: 5, denyInvites: [7] }, "denyInvites isn't a list"], [{ mode: "Off" }, "mode isn't one of"], [{ mode: "open", maxRooms: "5" }, "maxRooms isn't a whole number"],
    ["[]", "isn't one object"], ["null", "isn't one object"], ["{oops", "isn't JSON"],
  ]) {
    rig.admit({ mode: "open", maxRooms: 5 });
    await until(() => rig.relay.admission.mode === "open", "it to open");
    rig.logs.length = 0;
    rig.admit(what);
    await until(() => rig.relay.admission.mode === "closed", `it to close for ${JSON.stringify(what)}`);
    assert.ok(rig.logs.join().includes(why), `${why}: ${rig.logs}`);
    assert.ok(!rig.logs.join().includes("abc-secret"), "no invite's id in the log");
    assert.equal(await refused(rig.line("host", routeKey())), CLOSE.SHUT);
  }
  assert.equal(c.host.over, false, "those inside stay");
});

test("invites: signed, dated, counted and taken back", async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519"), stranger = crypto.generateKeyPairSync("ed25519").privateKey;
  const pub = publicKey.export({ format: "jwk" }).x;
  const day = Date.now() + 86400e3;
  const good = signInvite(privateKey, { expires: day, rooms: 1 });
  rig = await Rig.start({ admission: { mode: "invite", maxRooms: 5 }, inviteKey: pub });
  const enter = (invite) => refused(rig.line("host", routeKey(), { invite }));
  const [head, payload, sig] = good.invite.split(".");
  for (const [what, invite] of [
    ["none", undefined], ["nonsense", "rc1.a.b"], ["someone else's", signInvite(stranger, { expires: day }).invite], ["an old one", signInvite(privateKey, { expires: Date.now() - 1000 }).invite],
    ["a changed one", `${head}.${Buffer.from(JSON.stringify({ i: "x", x: 9e9, r: 99 })).toString("base64url")}.${sig}`], ["one with more", `${good.invite}.x`], ["a number", 5],
  ]) assert.equal(await enter(invite), CLOSE.SHUT, what);
  const c = await rig.computer({ invite: good.invite });
  assert.equal(await enter(good.invite), CLOSE.TAKEN, "in use on another computer");
  // The same computer may come back.
  const back = await rig.computer({ key: c.key, invite: good.invite });
  rig.admit({ mode: "invite", maxRooms: 5, denyInvites: [good.id] });
  await until(() => back.host.over, "the taken-back invite to be cut off");
  assert.equal(back.host.code, CLOSE.SHUT);
  assert.equal(await enter(good.invite), CLOSE.SHUT);
  assert.equal(readInvite(good.invite, null), null);
  assert.ok(!rig.logs.join().includes(good.id) && !(await rig.metrics()).includes(good.id), "its id isn't logged");
});

test("up to three keys may sign invites, and a mistake in them stops the relay at the start", async () => {
  const pairs = Array.from({ length: 4 }, () => crypto.generateKeyPairSync("ed25519")), texts = pairs.map((p) => p.publicKey.export({ format: "jwk" }).x);
  const invites = pairs.map((p) => signInvite(p.privateKey, { expires: Date.now() + 86400e3 }));
  rig = await Rig.start({ admission: { mode: "invite", maxRooms: 5 }, inviteKey: `${texts[0]},${texts[1]}, ${texts[2]}` });
  for (const { invite } of invites.slice(0, 3)) await rig.computer({ invite });
  assert.equal(await refused(rig.line("host", routeKey(), { invite: invites[3].invite })), CLOSE.SHUT, "a key that isn't there");
  assert.equal(await refused(rig.line("host", routeKey(), { invite: invites[1].invite })), CLOSE.TAKEN, "counted, whichever key signed it");
  rig.admit({ mode: "invite", maxRooms: 5, denyInvites: [invites[2].id] });
  await until(() => rig.relay.rooms.size === 2, "one of the third key's to be cut off");
  for (const [what, inviteKey] of [["four", texts.join()], ["a comma too many", `${texts[0]},`], ["one that is cut short", `${texts[0]},${texts[1].slice(1)}`], ["no comma", texts.slice(0, 2).join(" ")]]) {
    assert.throws(() => new Admission({ inviteKey }), /one to three keys/, what);
  }
});

test("where anybody gets in, one network has only so many computers, whatever keys they make", async () => {
  rig = await Rig.start({ admission: { mode: "open", maxRooms: 4 }, limits: { COMPUTERS_PER_NETWORK: 2 }, proxies: "127.0.0.1", header: "x-client" });
  const from = (address) => ({ headers: { "x-client": address } });
  const a = await rig.computer(from("192.0.2.1"));
  await rig.computer(from("192.0.2.200"));
  assert.equal(await refused(rig.line("host", routeKey(), from("192.0.2.77"))), CLOSE.TAKEN, "a third in the same /24");
  const other = await rig.computer(from("198.51.100.1"));
  // One that is there already may come back, and one that moves is counted where it is now.
  await rig.computer({ ...from("192.0.2.1"), key: a.key });
  await rig.computer({ ...from("198.51.100.9"), key: a.key });
  await rig.computer(from("192.0.2.77"));
  assert.equal(await refused(rig.line("host", routeKey(), from("198.51.100.1"))), CLOSE.BUSY, "four in all: full, whoever asks");
  other.host.close();
  await until(() => rig.relay.rooms.size === 3, "one to leave");
  await rig.computer(from("2001:db8:1:1::1"));
  rig.admit({ mode: "open", maxRooms: 9 });
  await until(() => rig.relay.admission.maxRooms === 9, "more places");
  await rig.computer(from("2001:db8:1:ffff::1"));
  assert.equal(await refused(rig.line("host", routeKey(), from("2001:db8:1:2::1"))), CLOSE.TAKEN, "a /48 is one network");
  // With invites the operator has said who, so the network doesn't matter.
  await rig.stop();
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519"), { invite } = signInvite(privateKey, { expires: Date.now() + 86400e3, rooms: 3 });
  rig = await Rig.start({ admission: { mode: "invite", maxRooms: 5 }, limits: { COMPUTERS_PER_NETWORK: 1 }, inviteKey: publicKey.export({ format: "jwk" }).x });
  for (let i = 0; i < 3; i++) await rig.computer({ invite });
});

test("an invite that expires ends what it let in", async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  rig = await Rig.start({ admission: { mode: "invite", maxRooms: 5 }, inviteKey: publicKey.export({ format: "jwk" }).x });
  const lasting = await rig.computer({ invite: signInvite(privateKey, { expires: Date.now() + 86400e3 }).invite });
  const brief = await rig.computer({ invite: signInvite(privateKey, { expires: Date.now() + 2000 }).invite });
  const again = await rig.computer({ key: brief.key }); // coming back doesn't make it last longer
  assert.equal(again.host.over, false);
  await until(() => again.host.over, "its end");
  assert.equal(again.host.code, CLOSE.SHUT);
  assert.equal(lasting.host.over, false);
});

test("bad settings stop the relay at the start", () => {
  const env = { RELAY_HOST: "relay.example.invalid", APP_ORIGIN: "https://app.example.invalid" };
  const c = readConfig({ ...env, LIMIT_CONNECTIONS_PER_ADDRESS: "0", DRAIN_SECONDS: "25", TRUSTED_PROXIES: "10.0.0.0/8, fd00::/8", CLIENT_IP_HEADER: "X-Forwarded-For" });
  assert.deepEqual([c.host, c.limits.CONNECTIONS_PER_ADDRESS, c.drainMs, c.header, c.port, c.adminPort, c.proxies.size], [env.RELAY_HOST, 0, 25000, "x-forwarded-for", 8080, 9090, 2]);
  for (const bad of [{ RELAY_HOST: "" }, { RELAY_HOST: "wss://x" }, { APP_ORIGIN: "http://app.example.invalid" }, { APP_ORIGIN: "https://app.example.invalid/" }, { LIMIT_CONNECTIONS: "0" }, { LIMIT_CONNECTIONS: "many" }, { LIMIT_CONECTIONS: "5" }, { TRUSTED_PROXIES: "10.0.0.0/99" }, { TRUSTED_PROXIES: "::/0" }, { TRUSTED_PROXIES: "10.0.0.0/8" }, { PORT: "99999" }]) assert.throws(() => readConfig({ ...env, ...bad }), JSON.stringify(bad));
});
