// The push service of the iPhone app (push/): from a computer as it really is, by way of the service, to a stand-in for Apple.
import { HOME as home } from "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { ensureHome } from "../lib/paths.mjs";
import { Push } from "../lib/push.mjs";
import { handle } from "../push/src/push.mjs";
import { address } from "./support/push-phone.mjs";

ensureHome();
const HOST = "push.example.invalid", TOKEN = Buffer.from("ab".repeat(32), "hex"), MIN = 60e3, DAY = 86400e3;
const at = (f) => path.join(home, f);
execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", `/CN=${HOST}`, "-addext", `subjectAltName=DNS:${HOST}`, "-keyout", at("tls.key"), "-out", at("tls.crt")], { stdio: "ignore" });
const tls = { key: fs.readFileSync(at("tls.key")), cert: fs.readFileSync(at("tls.crt")) };

// The two secrets, from the command that makes them.
const keys = (...args) => { const { stdout, stderr, status } = spawnSync(process.execPath, [new URL("../push/keys.mjs", import.meta.url).pathname, ...args], { encoding: "utf8" }); return { stdout, stderr, status }; };
const apples = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
for (const id of ["PRODUCTION", "DEVELOPERS"]) fs.writeFileSync(at(`AuthKey_${id}.p8`), apples.privateKey.export({ type: "pkcs8", format: "pem" }));
const seal = keys("seal"), service = /For the app: (1\.[\w-]{87})\n/.exec(seal.stderr)[1];
const SEAL = seal.stdout, APPLE = keys("apple", "--team", "TEAMTEAM10", "--topic", "org.example.app", `production=${at("AuthKey_PRODUCTION.p8")}`, `development=${at("AuthKey_DEVELOPERS.p8")}`).stdout;

// f.got: what Apple got. f.says: what it answers. f.now: what time it is at the service.
async function served(t, env = {}) {
  const f = { handle, got: [], says: [200], now: null, env: { SEAL, APPLE, ...env }, log: [] };
  f.apple = async (url, request) => {
    f.got.push({ url, ...request, body: JSON.parse(request.body) });
    if (f.says instanceof Error) throw f.says;
    return new Response(f.says[1] ? JSON.stringify({ reason: f.says[1] }) : null, { status: f.says[0], headers: f.says[2] });
  };
  const server = https.createServer(tls, async (req, res) => {
    const body = [];
    for await (const c of req) body.push(c);
    const r = await f.handle(new Request(`https://${req.headers.host}${req.url}`, { method: req.method, headers: { ...req.headers, ...(f.from && { "cf-connecting-ip": f.from }) }, ...(body.length && { body: Buffer.concat(body) }) }), f.env, { now: f.now ?? Date.now(), apple: f.apple });
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  t.after(() => { server.close(); server.closeAllConnections(); });
  const port = String(server.address().port);
  f.origin = `https://${HOST}:${port}`;
  f.ask = (to, headers) => f.handle(new Request(to, { method: "POST", headers: { ...headers, "cf-connecting-ip": f.from } }), f.env, { apple: f.apple });
  // A computer, with the code that every computer has.
  f.computer = async () => {
    const push = new Push({ config: { notify: { service: HOST } }, log: (...a) => f.log.push(a.join(" ")), file: at(`push-${crypto.randomUUID()}.json`), port, tls: { ca: tls.cert }, retryMs: [], lookup: (h, o, done) => (o.all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4)) });
    const key = await push.key(), on = async (more = {}, id = "phone-1") => push.api({ id }, "POST", { endpoint: more.endpoint || address({ origin: f.origin, service, computer: key, token: TOKEN, now: f.now ?? Date.now(), ...more }) });
    return { push, key, on, ring: (id = "phone-1") => push.send(id) };
  };
  return f;
}

test("a computer that knows only a sealed address reaches the phone, and nothing but one sentence gets there", async (t) => {
  const f = await served(t), c = await f.computer(), mark = Buffer.from("0102030405060708", "hex");
  assert.equal((await c.on({ mark })).status, 200);
  assert.ok(!fs.readFileSync(c.push.file, "utf8").includes(TOKEN.toString("hex")) && !Buffer.from(c.push.data.phones["phone-1"].address.split("/1/")[1], "base64url").includes(TOKEN), "the computer doesn't know where it goes");
  assert.equal(await c.ring(), "sent");
  const [{ url, method, redirect, headers, body }] = f.got, sec = Date.now() / 1000;
  assert.deepEqual([url, method, redirect], [`https://api.push.apple.com/3/device/${"ab".repeat(32)}`, "POST", "manual"]);
  assert.deepEqual(body, { aps: { alert: { title: "slash-rc", body: "A session needs your attention." }, sound: "default", "thread-id": "slash-rc" }, at: mark.toString("base64url") });
  const { authorization, "apns-expiration": until, ...rest } = headers;
  assert.deepEqual(rest, { "apns-topic": "org.example.app", "apns-push-type": "alert", "apns-priority": "10", "apns-collapse-id": mark.toString("base64url") });
  assert.ok(Math.abs(until - sec - 900) < 5, "for a quarter of an hour, as the computer says");

  // As Apple would check it.
  const [head, claims, signature] = authorization.replace(/^bearer /, "").split("."), say = (p) => JSON.parse(Buffer.from(p, "base64url"));
  assert.deepEqual([say(head), say(claims).iss, say(claims).iat <= sec && say(claims).iat > sec - 1801], [{ alg: "ES256", kid: "PRODUCTION" }, "TEAMTEAM10", true]);
  assert.ok(crypto.verify("sha256", Buffer.from(`${head}.${claims}`), { key: apples.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));

  assert.equal((await c.on({ development: true })).status, 200);
  assert.equal(await c.ring(), "sent");
  assert.match(f.got[1].url, /^https:\/\/api\.sandbox\.push\.apple\.com\//);
  assert.equal(say(f.got[1].headers.authorization.slice(7).split(".")[0]).kid, "DEVELOPERS");
});

test("an address is of use only to the computer that it was made for, only here, and not for ever", async (t) => {
  const f = await served(t), c = await f.computer(), other = await f.computer(), mine = address({ origin: f.origin, service, computer: c.key, token: TOKEN });
  await other.on({ endpoint: mine });
  assert.equal(await other.ring(), "refused");
  await c.on({ endpoint: mine.replace(/.$/, (x) => (x === "A" ? "Q" : "A")) });
  assert.equal(await c.ring(), "refused", "altered");
  await c.on({ service: service.replace(/^1/, "2") });
  assert.equal(await c.ring(), "refused", "for a key that isn't there");
  assert.deepEqual(f.log.filter((l) => !/ on for a phone$/.test(l)), Array(3).fill("notification refused (403)"));

  for (const [days, how] of [[45, "sent"], [46, "gone"], [-1, "sent"], [-3, "gone"]]) {
    await c.on({ now: Date.now() - days * DAY });
    assert.equal(await c.ring(), how, `${days} days old`);
  }
  assert.equal(f.got.length, 2);
});

test("only what a computer sends: signed for this service, today, and with nothing in it", async (t) => {
  const f = await served(t), { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }), { x, y } = publicKey.export({ format: "jwk" });
  const key = Buffer.concat([Buffer.of(4), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]).toString("base64url"), to = address({ origin: f.origin, service, computer: key, token: TOKEN });
  const sec = Math.floor(Date.now() / 1000), said = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const signed = ({ aud = f.origin, exp = sec + 3600, alg = "ES256", by = privateKey } = {}) => {
    const what = `${said({ typ: "JWT", alg })}.${said({ aud, exp, sub: "https://example.org" })}`;
    return `vapid t=${what}.${crypto.sign("sha256", Buffer.from(what), { key: by, dsaEncoding: "ieee-p1363" }).toString("base64url")}, k=${key}`;
  };
  const ask = async ({ url = to, method = "POST", ttl = "900", body, authorization = signed() } = {}) =>
    (await handle(new Request(url, { method, headers: { ...(ttl && { ttl }), ...(authorization && { authorization }) }, ...(body && { body, duplex: "half" }) }), f.env, { apple: f.apple })).status;
  assert.equal(await ask(), 201);
  // The two other sentences, by a word behind the address. Each has a place of its own on the lock screen.
  const same = f.got[0].headers["apns-collapse-id"];
  for (const [word, says] of [["shared", "Someone shared a session with you."], ["suggested", "Someone suggested something for a session."]]) {
    assert.equal(await ask({ url: `${to}/${word}` }), 201);
    const { headers, body } = f.got.pop();
    assert.deepEqual([body, headers["apns-collapse-id"]], [{ aps: { alert: { title: "slash-rc", body: says }, sound: "default", "thread-id": "slash-rc" }, at: same }, `${same}-${word}`]);
    assert.equal(await ask({ url: `${to}/${word}`, authorization: "" }), 403);
    assert.equal(await ask({ url: `${to}/${word}`, body: "@ada" }), 413);
  }
  for (const word of ["", "Shared", "shared/", "toString", "ada"]) assert.equal(await ask({ url: `${to}/${word}` }), 404, word);
  assert.equal(await ask({ authorization: signed().replace(/^vapid (t=[^,]+), (k=.+)$/, "vapid $2, $1") }), 201, "in either order");
  for (const [what, status, how] of [
    ["another place", 404, { url: `${f.origin}/3/${to.split("/1/")[1]}` }], ["no address", 404, { url: `${f.origin}/1/short` }], ["looking", 405, { method: "GET" }], ["without a time to live", 400, { ttl: "" }],
    ["with content", 413, { body: "hello" }], ["with content that comes bit by bit", 413, { body: new Blob(["hello"]).stream() }],
    ["not signed", 403, { authorization: "" }], ["signed for another service", 403, { authorization: signed({ aud: "https://web.push.apple.com" }) }], ["yesterday's", 403, { authorization: signed({ exp: sec - 5 }) }],
    ["for longer than a day", 403, { authorization: signed({ exp: sec + 90000 }) }], ["by somebody else", 403, { authorization: signed({ by: apples.privateKey }) }], ["not signed, and says so", 403, { authorization: signed({ alg: "none" }) }], ["nonsense", 403, { authorization: "vapid t=a.b.c, k=" }],
  ]) assert.equal(await ask(how), status, what);
  assert.equal(f.got.length, 2);
  const about = await handle(new Request(`${f.origin}/`), f.env);
  assert.deepEqual([about.status, /iPhone app/.test(await about.text())], [200, true], "whoever finds the name in a log can see what this is");
});

test("an address for a computer where the phone is a guest is good for one sentence, and can't be made into another", async (t) => {
  const f = await served(t), c = await f.computer(), guest = { id: "bob", via: "guest" }, says = () => f.got.splice(0).map((x) => x.body.aps.alert.body);
  const theirs = address({ origin: f.origin, service, computer: c.key, token: TOKEN, kind: 2 }), own = address({ origin: f.origin, service, computer: c.key, token: TOKEN });
  assert.equal((await c.push.api(guest, "POST", { endpoint: theirs })).status, 200);
  assert.deepEqual([await c.push.send("bob", "shared"), says()], ["sent", ["Someone shared a session with you."]]);
  for (const what of ["", "suggested", "done"]) assert.equal(await c.push.send("bob", what), "refused", what);
  await c.on({ endpoint: theirs.replace("/2/", "/1/") });
  for (const what of ["", "shared", "suggested"]) assert.equal(await c.push.send("phone-1", what), "refused", `as one of the first kind: ${what}`);
  await c.on({ endpoint: own.replace("/1/", "/2/") });
  assert.equal(await c.push.send("phone-1", "shared"), "refused", "nor the other way round");
  assert.deepEqual([says(), c.push.reaches("bob"), c.push.reaches("phone-1")], [[], true, true]);

  // "Send a test" on that phone.
  c.push.sent.clear();
  assert.deepEqual([(await c.push.api(guest, "POST", { test: true })).status, says()], [200, ["Someone shared a session with you."]]);
  // One of the first kind, from an app from before this, goes on as it did, also for a guest.
  await c.push.api(guest, "POST", { endpoint: own });
  assert.deepEqual([await c.push.send("bob", "shared"), await c.push.send("bob"), says().length], ["sent", "sent", 2]);
  // A service from before this knows nothing of the second kind: nobody is told, and nothing is lost.
  await c.push.api(guest, "POST", { endpoint: theirs });
  f.handle = async () => new Response(null, { status: 404 });
  assert.deepEqual([await c.push.send("bob", "shared"), c.push.reaches("bob")], ["refused", true]);
});

test("what Apple answers is what the computer gets to know", async (t) => {
  const f = await served(t), c = await f.computer();
  for (const [says, how] of [
    [[200], "sent"], [[410, "Unregistered"], "gone"], [[410, "ExpiredToken"], "gone"], [[400, "BadDeviceToken"], "gone"], [[400, "DeviceTokenNotForTopic"], "unreachable"], [[400, "BadTopic"], "unreachable"],
    [[403, "InvalidProviderToken"], "unreachable"], [[429, "TooManyRequests"], "unreachable"], [[500, "InternalServerError"], "unreachable"], [[503], "unreachable"], [[302, "", { location: "https://example.org/" }], "unreachable"], [new Error("no network"), "unreachable"],
  ]) {
    f.says = says;
    await c.on();
    assert.equal(await c.ring(), how, String(says));
    assert.equal(c.push.reaches("phone-1"), how !== "gone", "one that is gone is forgotten");
  }
});

test("a slip in the service's settings costs nobody their address", async (t) => {
  const f = await served(t), c = await f.computer(), right = f.env.APPLE;
  await c.on();
  f.env.APPLE = JSON.stringify({ ...JSON.parse(right), keys: { development: JSON.parse(right).keys.development } });
  assert.deepEqual([await c.ring(), f.got.length], ["unreachable", 0], "no key for the App Store's apps");
  f.env.APPLE = right;
  assert.equal(await c.ring(), "sent");
  // Another server at the same name, which knows nothing of all this.
  f.handle = async () => new Response("Not found", { status: 404 });
  assert.equal(await c.ring(), "refused");
  f.handle = handle;
  assert.equal(await c.ring(), "sent");
});

test("a new key can stand beside the old one", async (t) => {
  const more = keys("seal", "2"), second = /For the app: (2\.[\w-]{87})\n/.exec(more.stderr)[1], f = await served(t, { SEAL_2: more.stdout }), c = await f.computer();
  for (const s of [service, second]) { await c.on({ service: s }); assert.equal(await c.ring(), "sent"); }
  delete f.env.SEAL;
  assert.equal(await c.ring(), "sent");
  await c.on();
  assert.equal(await c.ring(), "refused", "the old one is over");
  // Made without its number: the phones that are out there go on as before.
  for (const both of [{ SEAL, SEAL_2: keys("seal").stdout }, { SEAL_2: keys("seal").stdout, SEAL }]) {
    f.env = { APPLE, ...both };
    assert.equal(await c.ring(), "sent");
  }
  for (const n of ["0", "256", "x"]) assert.deepEqual([keys("seal", n).status, keys("seal", n).stdout], [1, ""], n);
});

test("Apple sees one token for half an hour, never one that is older", async (t) => {
  const f = await served(t), start = Date.UTC(2027, 5, 1, 12), jwt = () => f.got.at(-1).headers.authorization;
  const go = async (min) => { // a computer of that time
    f.now = start + min * MIN;
    const c = await f.computer();
    c.push.signed.set(f.origin, null);
    t.mock.timers.enable({ apis: ["Date"], now: f.now });
    try { await c.on(); return await c.ring(); } finally { t.mock.timers.reset(); }
  };
  const since = () => (f.now / 1000 - JSON.parse(Buffer.from(jwt().split(".")[1], "base64url")).iat) / 60;
  assert.deepEqual([await go(2), since()], ["sent", 2]);
  const first = jwt();
  assert.deepEqual([await go(29), jwt() === first], ["sent", true]);
  f.handle = (await import("../push/src/push.mjs?elsewhere")).handle;
  assert.deepEqual([await go(29), jwt() === first], ["sent", true], "and the same one at each of Cloudflare's places");
  assert.deepEqual([await go(31), jwt() === first, since()], ["sent", false, 1]);
});

test("too many from one address, or to one phone, are turned away", async (t) => {
  const left = new Map(), limit = (name, most) => ({ limit: async ({ key }) => { const k = `${name} ${key}`; left.set(k, (left.get(k) ?? most) - 1); return { success: left.get(k) >= 0 }; } });
  const f = await served(t, { PLACES: limit("PLACES", 4), PHONES: limit("PHONES", 2) }), [c, other] = [await f.computer(), await f.computer()];
  const from = (ip) => { f.from = ip; }, rings = async (computer, n) => { const how = []; for (let i = 0; i < n; i++) how.push(await computer.ring()); return how; };
  from("192.0.2.1");
  await c.on();
  assert.deepEqual(await rings(c, 3), ["sent", "sent", "unreachable"], "to a phone");
  assert.ok(!JSON.stringify([...left]).includes(TOKEN.toString("hex")));
  from("192.0.2.2");
  await other.on();
  assert.deepEqual(await rings(other, 1), ["sent"], "another computer rings the same phone all the same");

  // One that has only the copy of an address uses up what this address has, and nothing of its neighbours'.
  from("192.0.2.4");
  assert.deepEqual(await rings(c, 9), Array(9).fill("unreachable"));
  assert.deepEqual(await rings(other, 1), ["sent"]);

  // Nonsense counts for nobody: what a neighbour has isn't used up by it.
  from("192.0.2.3");
  const { address: to } = c.push.data.phones["phone-1"];
  for (let i = 0; i < 9; i++) assert.equal((await f.ask(to, { ttl: "900", authorization: "vapid t=a.b.c, k=d" })).status, 403);
  await other.on({ endpoint: to });
  assert.deepEqual(await rings(other, 5), Array(5).fill("refused"));
  const many = async (n) => { const how = []; for (let i = 0; i < n; i++) { await c.on({ token: crypto.randomBytes(32) }); how.push(await c.ring()); } return how; };
  assert.deepEqual(await many(5), [...Array(4).fill("sent"), "unreachable"], "from one address, however many phones");
  // One customer has 2^64 addresses of IPv6.
  const how = [];
  for (const ip of ["2001:db8:1:2::1", "2001:db8:1:2:ffff::", "2001:db8:1:2:3:4:5:6", "2001:db8:1:2::9:9", "2001:db8:1:2::2"]) { from(ip); how.push(...await many(1)); }
  assert.deepEqual(how, [...Array(4).fill("sent"), "unreachable"]);
  from("2001:db8:1:3::1");
  assert.deepEqual(await many(1), ["sent"], "the network next to it");
  from("2001:db8::1");
  assert.deepEqual(await many(1), ["sent"]);
});

test("an address comes out the same as in the app", () => {
  // The app's own tests have these (ios/Kit/Tests): a change here breaks every phone that is out there.
  const own = Buffer.from("11".repeat(32), "hex"), mark = Buffer.from("a1a2a3a4a5a6a7a8", "hex"), k = crypto.createECDH("prime256v1");
  k.setPrivateKey(Buffer.from("22".repeat(32), "hex"));
  const there = `1.${k.getPublicKey().toString("base64url")}`;
  k.setPrivateKey(Buffer.from("33".repeat(32), "hex"));
  const made = address({ origin: "https://push.example.org", service: there, computer: k.getPublicKey().toString("base64url"), token: TOKEN, now: Date.UTC(2027, 0, 15), mark, own });
  assert.equal(made, "https://push.example.org/1/AQQCF-YX8LZEOSgnj5aZnmmiOk8sFSvfbWzfZuW4AoLU7RlKfevLl3EtLdo8qFqodlpW9F_HWFmWUvKJfGUwbleUR-wzl9n4J3yUgJc0r-8IDu4eTcEPlPEaciIOLz4LwWvpJIDmkWAr0nqOtY6lM-APe3v0H6I0paYR9DQHvesn-V_IxuNtwphbZ00M");
  assert.equal(address({ origin: "https://push.example.org", service: there, computer: k.getPublicKey().toString("base64url"), token: TOKEN, now: Date.UTC(2027, 0, 15), mark, own, kind: 2 }), "https://push.example.org/2/AQQCF-YX8LZEOSgnj5aZnmmiOk8sFSvfbWzfZuW4AoLU7RlKfevLl3EtLdo8qFqodlpW9F_HWFmWUvKJfGUwbleUcXb0yL-OIzKTRGHN2AgjfwSI_oMA1u2bN7gdtM_FkaTg4DD3ktEuLis9pkHFmpwVq2-Njl3gJ6-mT4RyDX7pNy9iH8LTxt5g0OgR");
});

test("the keys never land on a screen", () => {
  assert.equal(seal.status, 0);
  assert.ok(!seal.stderr.includes(JSON.parse(SEAL)[1].d));
  const bad = keys("apple", "--team", "x", "--topic", "org.example.app", `production=${at("AuthKey_PRODUCTION.p8")}`);
  assert.deepEqual([bad.status, bad.stdout], [1, ""]);
  fs.copyFileSync(at("AuthKey_PRODUCTION.p8"), at("renamed.p8"));
  assert.match(keys("apple", "--team", "TEAMTEAM10", "--topic", "org.example.app", `production=${at("renamed.p8")}`).stderr, /Keep the name/);
});

test("what is no request has a word of its own behind the address. A service that doesn't know the word yet says the one sentence, and the phone stays", async (t) => {
  const f = await served(t), c = await f.computer(), paths = [];
  await c.on();
  const plain = new URL(c.push.data.phones["phone-1"].address).pathname, now = f.handle;
  f.handle = async (request) => { paths.push(new URL(request.url).pathname.replace(plain, "address")); return new Response(null, { status: 200 }); };
  for (const what of ["shared", "suggested", "ask", "constructor", ""]) assert.equal(await c.push.send("phone-1", what), "sent");
  assert.deepEqual(paths, ["address/shared", "address/suggested", "address", "address", "address"]);
  f.handle = (request, ...rest) => { const { pathname } = new URL(request.url); paths.push(pathname.replace(plain, "address")); return pathname === plain ? now(request, ...rest) : new Response(null, { status: 404 }); };
  paths.length = 0;
  assert.equal(await c.push.send("phone-1", "shared"), "sent");
  assert.deepEqual([paths, f.got.length, !!c.push.data.phones["phone-1"]], [["address/shared", "address"], 1, true]);
  assert.doesNotMatch(f.log.join("\n"), /ended/);
});
