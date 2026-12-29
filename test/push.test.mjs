// Notifications: who gets one, where it may go, and what is in it. The push service here is a fixture on this machine.
import { HOME as home } from "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { Core } from "../lib/core.mjs";
import { isPublic } from "../lib/net.mjs";
import { ensureHome } from "../lib/paths.mjs";
import { Push, publicLookup, pushAddress } from "../lib/push.mjs";
import { sleep, until } from "./support/daemon.mjs";

ensureHome();

const HOST = "push.example.invalid";
const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));

// One for all tests in this file. Node can't make a certificate by itself.
const tls = (() => {
  const at = (f) => path.join(home, f);
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", `/CN=${HOST}`, "-addext", `subjectAltName=DNS:${HOST}`, "-keyout", at("tls.key"), "-out", at("tls.crt")], { stdio: "ignore" });
  } catch (e) {
    throw new Error(`these tests need the openssl command (${e.code || e.message})`);
  }
  return { key: fs.readFileSync(at("tls.key")), cert: fs.readFileSync(at("tls.crt")) };
})();

// A push service that records what it gets and answers what the test says.
async function fixture({ phones = ["p1", "p2"], notify = {} } = {}) {
  const got = [];
  const f = { got, status: 201, headers: {}, log: [] };
  const server = https.createServer(tls, (req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => { got.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(f.status, f.headers).end("noted"); });
  });
  const port = await listen(server);
  const file = path.join(home, `push-${crypto.randomUUID()}.json`);
  const config = { notify: { ntfy: "", ntfyDetail: false, delaySec: 0.05, ...notify } };
  const log = (...a) => f.log.push(a.join(" "));
  const push = new Push({ config, log, file, services: [/^push\.example\.invalid$/], port: String(port), tls: { ca: tls.cert }, retryMs: [40], lookup: (host, o, done) => (o.all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4)) });
  let list = phones.map((id) => ({ id, name: id, created: "", lastSeen: null }));
  const store = { get all() { return list; }, public: (d) => d, revoke: (id) => { const n = list.length; list = list.filter((d) => d.id !== id); return list.length < n; } };
  const core = new Core({ config, log, devices: { lan: store }, push });
  const dev = (id) => ({ ...list.find((d) => d.id === id), via: "lan" });
  const s = core.turnOn({ sid: `s${crypto.randomUUID().slice(0, 8)}`, title: "atlas" }, "lan");
  return Object.assign(f, {
    push, core, s, port, file, dev,
    address: (n) => `https://${HOST}:${port}/send/secret-${n}`,
    subscribe: (id) => core.api(dev(id), "POST", "/api/push", { endpoint: f.address(id) }),
    phone(id) { const c = { id: `c-${id}`, dev: dev(id), events: [], send(e, d) { this.events.push([e, d]); }, close() {} }; core.attach(c); return c; },
    close() { server.close(); server.closeAllConnections(); core.turnOff(s.sid); },
  });
}

test("only the push services browsers use, exactly as they publish them", () => {
  for (const ok of ["https://push.slash-rc.ai/1/abc", "https://fcm.googleapis.com/fcm/send/abc:123", "https://fcm.googleapis.com/wp/abc", "https://web.push.apple.com/QOe", "https://a1.push.apple.com/x", "https://updates.push.services.mozilla.com/wpush/v2/gAAA", "https://wns2-by3p.notify.windows.com/w/?token=x"]) assert.ok(pushAddress(ok), ok);
  for (const bad of [
    "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/x", "https://evilfcm.googleapis.com/x", "https://evilpush.apple.com/x", "https://push.apple.com.evil.example/x",
    "https://fcm.googleapis.com@evil.example/x", "https://user@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://127.0.0.1/x", "https://169.254.169.254/latest/meta-data", "https://[::1]/x", "https://localhost/x",
    "https://fcm.googleapis.com./x", "https://fcm.googleapis.com/", "https://example.org/x", "ftp://fcm.googleapis.com/x", "file:///etc/passwd", "", null, 7, {}, `https://fcm.googleapis.com/${"x".repeat(1000)}`,
  ]) assert.equal(pushAddress(bad), null, String(bad));
});

test("public addresses only", () => {
  for (const ip of ["17.57.144.10", "142.250.1.95", "2607:f8b0:4004:c08::5f", "2a03:b0c0::1", "64:ff9b::8efa:15f"]) assert.equal(isPublic(ip), true, ip);
  for (const ip of ["10.1.2.3", "172.16.0.1", "192.168.1.1", "127.0.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "192.0.2.1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "fd00:ec2::254", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "2001:db8::1", "2001::1", "", "nonsense"]) assert.equal(isPublic(ip), false, ip);
});

test("a name that resolves to anything but public addresses is never connected to", async () => {
  const answers = { a: [{ address: "142.250.1.95", family: 4 }], b: [{ address: "127.0.0.1", family: 4 }], c: [{ address: "142.250.1.95", family: 4 }, { address: "10.0.0.8", family: 4 }], d: [] };
  const ask = (host, all) => new Promise((r) => publicLookup((h, o, done) => done(null, answers[h]))(host, { all }, (e, address, family) => r(e ? e.code : all ? address : { address, family })));
  assert.deepEqual(await ask("a", true), answers.a);
  assert.deepEqual(await ask("a", false), answers.a[0]);
  for (const h of ["b", "c", "d"]) assert.equal(await ask(h, true), "ENOTPUBLIC", h);

  // And on a real connection: the name of a real push service, answered with a loopback address.
  let hits = 0;
  const trap = http.createServer(() => { hits++; });
  const port = await listen(trap);
  trap.on("connection", () => { hits++; });
  const push = new Push({ config: { notify: {} }, file: path.join(home, "push-trap.json"), port: String(port), lookup: publicLookup((h, o, done) => done(null, answers.b)) });
  push.data.phones.p1 = { address: `https://fcm.googleapis.com:${port}/fcm/send/x` };
  assert.equal(await push.send("p1"), "refused");
  assert.equal(hits, 0);
  trap.close();
});

test("a phone that isn't looking gets one, with nothing in it, properly signed", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  assert.deepEqual((await f.core.api(f.dev("p1"), "GET", "/api/push")).body.on, false);
  assert.equal((await f.subscribe("p1")).body.on, true);
  assert.equal((await f.subscribe("p2")).body.on, true);
  const looking = f.phone("p2");
  f.core.ask(f.s, { ask: "permission", tool: "Bash", input: { command: "FIXTURE-COMMAND-7781" } }, 60);
  await until(() => f.got.length, "the notification");
  await sleep(100);
  assert.equal(f.got.length, 1, "none for the phone that is looking");
  assert.deepEqual(looking.events.filter(([e]) => e === "notice").map(([, d]) => d.what), ["permission"], "that one gets a note in the app");
  const r = f.got[0];
  assert.equal(r.method, "POST");
  assert.equal(r.url, "/send/secret-p1");
  assert.equal(r.body.length, 0);
  assert.equal(r.headers.ttl, "900");
  assert.equal(r.headers.urgency, "high");
  assert.equal(r.headers.topic, "slash-rc");
  assert.equal(r.headers["user-agent"], "slash-rc");
  assert.ok(!JSON.stringify(r.headers).includes("FIXTURE") && !JSON.stringify(r.headers).includes("atlas"));

  const { key } = (await f.core.api(f.dev("p1"), "GET", "/api/push")).body;
  const [, jwt, k] = /^vapid t=([^,]+), ?k=(.+)$/.exec(r.headers.authorization);
  assert.equal(k, key);
  const [h, p, sig] = jwt.split(".");
  const point = Buffer.from(key, "base64url");
  const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") }, format: "jwk" });
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${p}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));
  const claims = JSON.parse(Buffer.from(p, "base64url"));
  assert.equal(claims.aud, `https://${HOST}:${f.port}`);
  assert.ok(claims.exp * 1000 > Date.now() && claims.exp * 1000 <= Date.now() + 24 * 3600e3);
  assert.equal(fs.statSync(f.file).mode & 0o777, 0o600);
  assert.ok(!f.log.join("\n").includes("secret-") && !f.log.join("\n").includes(HOST), "no push address in the log");
});

test("a prompt answered at the computer in time sends nothing; neither does a phone that turned them off", async (t) => {
  const f = await fixture({ notify: { delaySec: 0.15 } });
  t.after(() => f.close());
  await f.subscribe("p1");
  await f.subscribe("p2");
  await f.core.api(f.dev("p2"), "DELETE", "/api/push");
  f.core.settle(f.s, f.core.ask(f.s, { ask: "permission", tool: "Bash", input: { command: "ls" } }, 60), "computer");
  await sleep(300);
  assert.equal(f.got.length, 0);
  f.core.ask(f.s, { ask: "permission", tool: "Bash", input: { command: "pwd" } }, 60);
  await until(() => f.got.length, "the next one");
  await sleep(100);
  assert.deepEqual(f.got.map((r) => r.url), ["/send/secret-p1"]);
});

test("the subscription goes when the browser ends it, and when the phone is revoked or unpairs", async (t) => {
  const f = await fixture({ phones: ["p1", "p2", "p3"] });
  t.after(() => f.close());
  for (const id of ["p1", "p2", "p3"]) await f.subscribe(id);
  for (const over of [404, 410]) {
    f.status = over;
    await f.subscribe("p1");
    assert.equal((await f.core.api(f.dev("p1"), "POST", "/api/push", { test: true })).body.code, "gone", over);
    assert.equal((await f.core.api(f.dev("p1"), "GET", "/api/push")).body.on, false, over);
  }
  f.status = 201;
  f.core.revoke("p2");
  await f.core.api(f.dev("p3"), "DELETE", "/api/devices/me");
  await until(() => !f.push.data.phones.p3, "the unpaired phone's to go");
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file, "utf8")).phones, {});
  f.got.length = 0;
  f.core.attention(f.s, "done");
  await sleep(150);
  assert.equal(f.got.length, 0);
});

test("a redirect is not followed, and a busy service is asked again, not forever", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  await f.subscribe("p1");
  Object.assign(f, { status: 307, headers: { location: `https://${HOST}:${f.port}/elsewhere` } });
  assert.equal(await f.push.send("p1"), "refused");
  assert.deepEqual(f.got.map((r) => r.url), ["/send/secret-p1"]);
  f.got.length = 0;
  Object.assign(f, { status: 503, headers: {} });
  f.push.sent.clear();
  await f.push.deliver("p1");
  assert.equal(f.got.length, 2, "once more after the pause, then no more");
  assert.equal((await f.core.api(f.dev("p1"), "GET", "/api/push")).body.on, true, "and still on");
  await f.push.deliver("p1");
  assert.equal(f.got.length, 2, "the same sentence again right away is left out");
});

test("a phone can't subscribe anywhere else, or for another phone", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const r = await f.core.api(f.dev("p1"), "POST", "/api/push", { endpoint: "https://192.168.1.1/admin", id: "p2" });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "service");
  assert.deepEqual(f.push.data.phones, {});
  await f.subscribe("p1");
  assert.equal((await f.core.api(f.dev("p2"), "GET", "/api/push")).body.on, false);
  // The same browser, paired again as another phone, isn't told twice.
  await f.core.api(f.dev("p2"), "POST", "/api/push", { endpoint: f.address("p1") });
  assert.deepEqual(Object.keys(f.push.data.phones), ["p2"]);
});

test("on a full disk nobody is told that something is written down when it isn't, and whoever is removed hears nothing more", async (t) => {
  const f = await fixture({ phones: ["p1", "p2", "p3", "p4"] }), inTheWay = `${f.file}.${process.pid}.tmp`; // where it is written first
  t.after(() => f.close());
  const full = () => fs.mkdirSync(inTheWay), room = () => fs.rmdirSync(inTheWay), ask = async (id, method, body) => { const r = await f.core.api(f.dev(id), method, "/api/push", body); return [r.status, r.body.code || r.body.on]; };
  const kept = () => Object.keys(JSON.parse(fs.readFileSync(f.file, "utf8")).phones).sort(), rung = async () => { f.got.length = 0; f.push.sent.clear(); f.core.attention(f.s, "done"); await sleep(250); return f.got.map((x) => x.url.split("-").at(-1)).sort(); };
  // A key that is gone after the next start would make every subscription worthless.
  full();
  assert.deepEqual([await ask("p1", "GET"), f.push.data.vapid], [[507, "room"], undefined]);
  room();
  const keys = await Promise.all(["p1", "p2"].map(async (id) => (await f.core.api(f.dev(id), "GET", "/api/push")).body.key));
  assert.equal(keys[0], keys[1], "two that ask at once");
  assert.equal(JSON.parse(fs.readFileSync(f.file, "utf8")).vapid.publicKey, keys[0]);
  for (const id of ["p1", "p2", "p4"]) assert.equal((await f.subscribe(id)).body.on, true);
  full();
  assert.deepEqual([await ask("p3", "POST", { endpoint: f.address("p3") }), await ask("p3", "GET")], [[507, "room"], [200, false]]);
  assert.deepEqual([await ask("p3", "POST", { endpoint: f.address("p1") }), await ask("p1", "GET")], [[507, "room"], [200, true]], "nor does it take over another one's");
  assert.deepEqual(await rung(), ["p1", "p2", "p4"]);
  // Off is off, and the phone gets to know that it has to say so again.
  assert.deepEqual([await ask("p1", "DELETE", {}), await ask("p1", "DELETE", {}), await rung(), kept()], [[507, "room"], [507, "room"], ["p2", "p4"], ["p1", "p2", "p4"]]);
  // A phone is unpaired, and so is the next one.
  assert.deepEqual([f.core.revoke("p2"), f.core.revoke("p4"), await rung(), kept()], [true, true, [], ["p1", "p2", "p4"]]);
  room();
  assert.deepEqual([await ask("p1", "DELETE", {}), kept()], [[200, false], []]);
  assert.match(f.log.join("\n"), /couldn't be written down/);
  assert.ok(!f.log.join("\n").includes("secret-"), "no push address in the log");
});

test("an iPhone that is paired twice is told once, where it was paired last, and not while it is looking", async (t) => {
  const f = await fixture({ phones: ["home", "cloud", "other"] }), phone = "this-iphone-0000000001";
  t.after(() => f.close());
  for (const [id, more] of [["home", { phone }], ["cloud", { phone }], ["other", { phone: "short" }]]) {
    assert.equal((await f.core.api(f.dev(id), "POST", "/api/push", { endpoint: f.address(id), ...more })).body.on, true);
    await sleep(5);
  }
  const told = async (what) => {
    f.got.length = 0;
    f.push.sent.clear();
    f.core.attention(f.s, what);
    await until(() => f.got.length, "the first one to be told"); // which takes its time on a busy computer
    await sleep(150); // for whoever else is
    return f.got.map((r) => r.url.replace("/send/secret-", "")).sort();
  };
  assert.deepEqual(await told("done"), ["cloud", "other"]);
  const looking = f.phone("home");
  assert.deepEqual(await told("done"), ["other"], "it is the same phone");
  f.core.detach(looking);
  f.core.revoke("cloud");
  await until(() => !f.push.data.phones.cloud, "the unpaired one's to go");
  assert.deepEqual(await told("done"), ["home", "other"], "and the other way still works by itself");
});

test("off is off for a phone that is paired twice, whichever way it says so", async (t) => {
  const f = await fixture({ phones: ["home", "cloud", "other"] }), phone = "this-iphone-0000000001";
  t.after(() => f.close());
  const off = async (id, body) => { assert.equal((await f.core.api(f.dev(id), "DELETE", "/api/push", body)).body.on, false); return Object.keys(f.push.data.phones).sort(); };
  const on = (id, more) => f.core.api(f.dev(id), "POST", "/api/push", { endpoint: f.address(id), ...more });
  await on("other", { phone: "another-iphone-00000002" });
  for (const [id, body] of [["home", {}], ["cloud", undefined]]) {
    await on("home", { phone });
    await on("cloud", { phone });
    assert.deepEqual(await off(id, body), ["other"], id);
  }
  await on("cloud", { phone });
  assert.deepEqual(await off("home", {}), ["cloud", "other"], "one that never left an address isn't known by its pairing");
  assert.deepEqual(await off("home", { phone }), ["other"], "but by its name");
  await on("home", { phone });
  await on("cloud", { phone });
  assert.deepEqual(await off("home", { phone: "this-iphone-anew-000001" }), ["other"], "an app that has had to make itself a new name still ends the old one");
  await on("home");
  assert.deepEqual(await off("home"), ["other"], "a browser has no name");
});

test("a phone can't use up its notification service with tests", async (t) => {
  const f = await fixture(), again = () => f.core.api(f.dev("p1"), "POST", "/api/push", { test: true });
  t.after(() => f.close());
  await f.subscribe("p1");
  assert.equal((await again()).status, 200);
  const r = await again();
  assert.deepEqual([r.status, r.body.code, f.got.length], [429, "soon", 1]);
  f.push.sent.set("p1", Date.now() - 5001);
  assert.equal((await again()).status, 200);
});

test("a push service of one's own has to be in the settings", () => {
  const log = [], at = (service) => new Push({ config: { notify: { service } }, log: (...a) => log.push(a.join(" ")), file: path.join(home, "push-own.json") }).rules, to = "https://push.example.org/1/abc";
  assert.equal(pushAddress(to, at("")), null);
  for (const good of ["push.example.org", "Push.Example.org", "https://push.example.org/"]) assert.equal(pushAddress(to, at(good)).href, to, good);
  assert.deepEqual(log, []);
  assert.equal(pushAddress(to, at("push.example.org:8443")), null);
  assert.match(log.join(), /has to be a host name, as in push\.example\.org\. "push\.example\.org:8443" isn't one\./);
  for (const slip of [true, 443, {}, ["a", "b"]]) { log.length = 0; assert.equal(pushAddress(to, at(slip)), null); assert.equal(log.length, 1, `nothing stands still for ${JSON.stringify(slip)}`); }
  for (const bad of ["https://pushxexample.org/1/abc", "https://a.push.example.org/1/abc", "http://push.example.org/1/abc"]) assert.equal(pushAddress(bad, at("push.example.org")), null, bad);
  assert.ok(pushAddress("https://push.slash-rc.ai/1/abc", at("push.example.org")));
});

test("ntfy is off unless set, and says nothing about the work unless told to", async (t) => {
  const got = [];
  const server = http.createServer((req, res) => { const c = []; req.on("data", (x) => c.push(x)); req.on("end", () => { got.push({ headers: req.headers, body: Buffer.concat(c).toString() }); res.end("{}"); }); });
  const topic = `http://127.0.0.1:${await listen(server)}/my-topic`;
  for (const [notify, want] of [[{}, null], [{ ntfy: topic }, "Claude Code needs your attention."], [{ ntfy: topic, ntfyDetail: true }, "Claude wants permission · atlas"]]) {
    const f = await fixture({ notify });
    got.length = 0;
    f.core.ask(f.s, { ask: "permission", tool: "Bash", input: { command: "FIXTURE-COMMAND-7781" } }, 60);
    await sleep(200);
    assert.deepEqual(got.map((r) => r.body), want ? [want] : []);
    assert.ok(!JSON.stringify(got).includes("FIXTURE"));
    f.close();
  }
  server.close();
});
