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
  const f = { got: [], says: [200], now: null, env: { SEAL, APPLE, ...env }, log: [] };
  f.apple = async (url, request) => {
    f.got.push({ url, ...request, body: JSON.parse(request.body) });
    if (f.says instanceof Error) throw f.says;
    return new Response(f.says[1] ? JSON.stringify({ reason: f.says[1] }) : null, { status: f.says[0], headers: f.says[2] });
  };
  const server = https.createServer(tls, async (req, res) => {
    const body = [];
    for await (const c of req) body.push(c);
    const r = await handle(new Request(`https://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, ...(body.length && { body: Buffer.concat(body) }) }), f.env, { now: f.now ?? Date.now(), apple: f.apple });
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  t.after(() => { server.close(); server.closeAllConnections(); });
  const port = String(server.address().port);
  f.origin = `https://${HOST}:${port}`;
  // A computer, with the code that every computer has.
  f.computer = async () => {
    const push = new Push({ config: { notify: {} }, log: (...a) => f.log.push(a.join(" ")), file: at(`push-${crypto.randomUUID()}.json`), services: [/^push\.example\.invalid$/], port, tls: { ca: tls.cert }, retryMs: [], lookup: (h, o, done) => (o.all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4)) });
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
  assert.equal(await ask({ authorization: signed().replace(/^vapid (t=[^,]+), (k=.+)$/, "vapid $2, $1") }), 201, "in either order");
  for (const [what, status, how] of [
    ["another place", 404, { url: `${f.origin}/2/${to.split("/1/")[1]}` }], ["no address", 404, { url: `${f.origin}/1/short` }], ["looking", 405, { method: "GET" }], ["without a time to live", 400, { ttl: "" }],
    ["with content", 413, { body: "hello" }], ["with content that comes bit by bit", 413, { body: new Blob(["hello"]).stream() }],
    ["not signed", 403, { authorization: "" }], ["signed for another service", 403, { authorization: signed({ aud: "https://web.push.apple.com" }) }], ["yesterday's", 403, { authorization: signed({ exp: sec - 5 }) }],
    ["for longer than a day", 403, { authorization: signed({ exp: sec + 90000 }) }], ["by somebody else", 403, { authorization: signed({ by: apples.privateKey }) }], ["not signed, and says so", 403, { authorization: signed({ alg: "none" }) }], ["nonsense", 403, { authorization: "vapid t=a.b.c, k=" }],
  ]) assert.equal(await ask(how), status, what);
  assert.equal(f.got.length, 2);
  const about = await handle(new Request(`${f.origin}/`), f.env);
  assert.deepEqual([about.status, /iPhone app/.test(await about.text())], [200, true], "whoever finds the name in a log can see what this is");
});

test("what Apple answers is what the computer gets to know", async (t) => {
  const f = await served(t), c = await f.computer();
  for (const [says, how] of [
    [[200], "sent"], [[410, "Unregistered"], "gone"], [[410, "ExpiredToken"], "gone"], [[400, "BadDeviceToken"], "gone"], [[400, "DeviceTokenNotForTopic"], "gone"], [[400, "BadTopic"], "unreachable"],
    [[403, "InvalidProviderToken"], "unreachable"], [[429, "TooManyRequests"], "unreachable"], [[500, "InternalServerError"], "unreachable"], [[503], "unreachable"], [[302, "", { location: "https://example.org/" }], "unreachable"], [new Error("no network"), "unreachable"],
  ]) {
    f.says = says;
    await c.on();
    assert.equal(await c.ring(), how, String(says));
    assert.equal(c.push.reaches("phone-1"), how !== "gone", "one that is gone is forgotten");
  }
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
  assert.deepEqual([await go(31), jwt() === first, since()], ["sent", false, 1]);
});

test("too many from one address, or to one phone, are turned away", async (t) => {
  const asked = [], limit = (name, most) => ({ limit: async ({ key }) => { asked.push([name, key]); return { success: most-- > 0 }; } });
  const f = await served(t, { PLACES: limit("PLACES", 3), PHONES: limit("PHONES", 1) }), c = await f.computer();
  await c.on();
  assert.deepEqual([await c.ring(), await c.ring()], ["sent", "unreachable"], "to a phone");
  assert.ok(!JSON.stringify(asked).includes(TOKEN.toString("hex")));
  await c.on({ token: crypto.randomBytes(32) });
  await c.ring();
  asked.length = 0;
  await c.ring();
  assert.deepEqual(asked.map(([name]) => name), ["PLACES"], "from an address, before anything is worked out");
  assert.equal(f.got.length, 1);
});

test("an address comes out the same as in the app", () => {
  // The app's own tests have these (ios/Kit/Tests): a change here breaks every phone that is out there.
  const own = Buffer.from("11".repeat(32), "hex"), mark = Buffer.from("a1a2a3a4a5a6a7a8", "hex"), k = crypto.createECDH("prime256v1");
  k.setPrivateKey(Buffer.from("22".repeat(32), "hex"));
  const there = `1.${k.getPublicKey().toString("base64url")}`;
  k.setPrivateKey(Buffer.from("33".repeat(32), "hex"));
  const made = address({ origin: "https://push.example.org", service: there, computer: k.getPublicKey().toString("base64url"), token: TOKEN, now: Date.UTC(2027, 0, 15), mark, own });
  assert.equal(made, "https://push.example.org/1/AQQCF-YX8LZEOSgnj5aZnmmiOk8sFSvfbWzfZuW4AoLU7RlKfevLl3EtLdo8qFqodlpW9F_HWFmWUvKJfGUwbleUR-wzl9n4J3yUgJc0r-8IDu4eTcEPlPEaciIOLz4LwWvpJIDmkWAr0nqOtY6lM-APe3v0H6I0paYR9DQHvesn-V_IxuNtwphbZ00M");
});

test("the keys never land on a screen", () => {
  assert.equal(seal.status, 0);
  assert.ok(!seal.stderr.includes(JSON.parse(SEAL)[1].d));
  const bad = keys("apple", "--team", "x", "--topic", "org.example.app", `production=${at("AuthKey_PRODUCTION.p8")}`);
  assert.deepEqual([bad.status, bad.stdout], [1, ""]);
  fs.copyFileSync(at("AuthKey_PRODUCTION.p8"), at("renamed.p8"));
  assert.match(keys("apple", "--team", "TEAMTEAM10", "--topic", "org.example.app", `production=${at("renamed.p8")}`).stderr, /Keep the name/);
});
