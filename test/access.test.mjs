// Who gets in, what a listener on the network sees, and what ends when a phone is revoked.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { Daemon, Phone, ROOT, memory, sleep, tempDir, until, freePort } from "./support/daemon.mjs";
import { Devices, Pairing } from "../lib/auth.mjs";
import { createLanServer } from "../lib/lan.mjs";
import { cutLog } from "../lib/local.mjs";
import { DEFAULTS } from "../lib/paths.mjs";
import { fromInbox, result, say, use, user } from "./support/transcripts.mjs";
import { randomId } from "../web/encode.js";
import { open, seal } from "../web/seal.js";

const raw = (port, path, { method = "POST", body, headers = {} } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
    const chunks = [];
    res.on("data", (c) => chunks.push(c));
    res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
  });
  req.on("error", reject);
  req.end(body);
});

// A listener between the phone and the computer: passes everything through and keeps a copy.
async function tap(port) {
  const seen = [];
  const server = net.createServer((c) => {
    const up = net.connect(port, "127.0.0.1");
    c.on("data", (b) => { seen.push(b); up.write(b); });
    up.on("data", (b) => { seen.push(b); c.write(b); });
    for (const [x, y] of [[c, up], [up, c]]) { x.on("close", () => y.destroy()); x.on("error", () => y.destroy()); }
  });
  const at = await freePort();
  await new Promise((r) => server.listen(at, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${at}`, text: () => Buffer.concat(seen).toString("latin1"), close: () => server.close() };
}

test("a pairing code works once, and a code that doesn't says why and what to do", async (t) => {
  const d = await Daemon.start({ pairCodeMinutes: 0.02 });
  t.after(() => d.stop());
  const { pairUrl } = await d.call("POST", "/local/pair", {});
  const p = new Phone(`http://127.0.0.1:${d.port}`);
  const code = p.link.readCode(pairUrl);
  const device = await p.link.pair(code, { name: "First" });
  assert.equal(device.name, "First");
  const q = new Phone(`http://127.0.0.1:${d.port}`);
  await assert.rejects(q.link.pair(code, { name: "Second" }), (e) => e.code === "used" && /already used/.test(e.message) && /\/slash-rc pair/.test(e.message));
  assert.equal(q.link.paired, false);

  const late = q.link.readCode((await d.call("POST", "/local/pair", {})).pairUrl);
  await new Promise((r) => setTimeout(r, 1300));
  await assert.rejects(q.link.pair(late, { name: "Late" }), (e) => e.code === "expired" && /10 minutes/.test(e.message));

  const other = await Daemon.start();
  t.after(() => other.stop());
  const elsewhere = q.link.readCode((await other.call("POST", "/local/pair", {})).pairUrl);
  await assert.rejects(q.link.pair(elsewhere, { name: "Wrong" }), (e) => e.code === "unknown" && /another computer/.test(e.message));

  const nobody = new Phone(`http://127.0.0.1:${await freePort()}`);
  await assert.rejects(nobody.link.pair(late, { name: "Offline" }), (e) => e.code === "offline" && /Wi-Fi/.test(e.message));
  assert.equal(fs.existsSync(`${d.dir}/pair.html`), false, "no code is left lying around");
});

test("what takes a moment to get ready, such as a picture, doesn't go to a phone that was removed meanwhile", async (t) => {
  const config = { ...structuredClone(DEFAULTS), pairFrom: ["127.0.0.0/8"] }, devices = new Devices(path.join(tempDir(), "devices.json")), pairing = new Pairing(10);
  let asked, ready;
  const core = { api: (dev, method, route) => { asked = route; return new Promise((r) => { ready = () => r({ status: 200, body: { data: "what the picture shows" } }); }); } };
  const server = createLanServer({ core, config, devices, pairing, version: "test", log: () => {} });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  t.after(() => { server.close(); server.closeAllConnections(); });
  const { port } = server.address(), code = pairing.create(), p = new Phone(`http://127.0.0.1:${port}`), route = "/api/sessions/atlas/picture";
  await p.link.pair(p.link.readCode(`#p=${code.pid}.${code.key}`), { name: "A" });
  const { saved } = p.link, get = async (meanwhile) => {
    asked = "";
    const { text, r } = p.link.envelope(saved, "GET", route, { id: "p1" }), answer = raw(port, route, { body: text });
    await until(() => asked === route, "the request");
    meanwhile();
    ready();
    const { status, text: said } = await answer;
    return [status, open(saved.key, `r:${r}`, said) || JSON.parse(said)];
  };
  assert.deepEqual(await get(() => {}), [200, { data: "what the picture shows" }]);
  assert.deepEqual(await get(() => devices.revoke(devices.all[0].id)), [401, { error: "This phone isn't paired, or was unpaired.", code: "unpaired" }]);
});

// A command in a tool's sandbox may be allowed to read every file and to use the network, without anybody being asked: codes and phones' keys are files.
test("what has a phone's key or a code gets nowhere from this computer itself, and a phone loses nothing by it", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("s1"), p = await d.phone("Mine"), again = async (config) => { await d.kill(); d.config = config; await d.up(); };
  const here = (e) => e.status === 403 && /This is the computer that slash-rc runs on\. Open it on your phone\./.test(e.message);
  p.close();
  // Without 127.… in config.json, as everybody has it, the test's phones are what they are: programs on this computer.
  await again({ pairFrom: ["192.0.2.0/24", "0.0.0.0/0"], allowFrom: ["0.0.0.0/0", "192.0.2.0/24"] });
  const asks = s.ask("Bash", { command: "date" });
  await until(async () => (await d.call("GET", "/local/status")).sessions[0]?.waits, "the prompt");
  for (const [route, body] of [["/api/sessions/s1/send", { id: "m1", text: "Go on" }], ["/api/sessions/s1/items", {}], ["/api/devices", {}]]) await assert.rejects(p.link.request(body.text ? "POST" : "GET", route, body), here, route);
  p.link.start();
  await until(() => here({ status: 403, message: p.link.status.detail }), "the app to say why. It tries again later");
  p.link.stop();
  assert.equal(p.link.paired, true, "it isn't unpaired");
  const { pairUrl } = await d.call("POST", "/local/pair", {}), q = new Phone(`http://127.0.0.1:${d.port}`), code = q.link.readCode(pairUrl);
  await assert.rejects(q.link.pair(code, { name: "A command of the model's" }), here);
  assert.deepEqual((await d.call("GET", "/local/status")).devices.map((x) => x.name), ["Mine"]);
  assert.match(d.logText(), /refused a request from this computer itself/);
  assert.equal((await raw(d.port, "/", { method: "GET" })).status, 200, "the app's own files are no secret");
  assert.ok((await d.call("GET", "/local/status")).sessions[0].waits, "nobody has answered it");
  asks.cancel();

  // For a proxy or a VPN that ends on this computer. That lets phones in that are paired, and nobody pairs that way.
  await again({ pairFrom: ["192.0.2.0/24"], allowFrom: ["127.0.0.1"] });
  await p.connect();
  await assert.rejects(q.link.pair(q.link.readCode((await d.call("POST", "/local/pair", {})).pairUrl), { name: "Second" }), (e) => e.status === 403 && /home Wi-Fi/.test(e.message));
  p.close();
});

test("links that aren't codes are not codes", () => {
  const { link } = new Phone("http://127.0.0.1:9");
  for (const s of ["", "#p=", "http://x/#p=abc.def", `http://x/#p=aaaaaaaaaaaa.${"A".repeat(44)}`, `http://x/?p=aaaaaaaaaaaa.${"A".repeat(43)}`, null]) assert.equal(link.readCode(s), null, String(s));
  assert.ok(link.readCode(`  http://192.0.2.1:9480/#p=aaaaaaaaaaaa.${"A".repeat(43)}  `));
});

test("a captured request can't be used again, nor one from a clock that's off, nor another key's", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  await d.session("atlas");
  const p = await d.phone();
  const { id, key } = p.link.saved;
  const envelope = (route, m, { t: at = Date.now(), k = key, r = randomId(), b = {} } = {}) => ({ r, body: `${id}.${seal(k, route, { m, t: at, r, b })}` });

  const good = envelope("/api/state", "GET");
  const first = await raw(d.port, "/api/state", { body: good.body });
  assert.equal(first.status, 200);
  assert.ok(open(key, `r:${good.r}`, first.text).sessions.length === 1);
  const again = await raw(d.port, "/api/state", { body: good.body });
  assert.equal(again.status, 401);
  assert.match(again.text, /already received/);
  const moved = await raw(d.port, "/api/devices", { body: envelope("/api/state", "GET").body });
  assert.equal(moved.status, 401, "bound to its path");
  const old = await raw(d.port, "/api/state", { body: envelope("/api/state", "GET", { t: Date.now() - 6 * 60e3 }).body });
  assert.match(old.text, /clock/);
  const forged = await raw(d.port, "/api/state", { body: envelope("/api/state", "GET", { k: crypto.getRandomValues(new Uint8Array(32)) }).body });
  assert.equal(JSON.parse(forged.text).code, "unpaired");
  for (const body of ["", "x", `${id}.`, `${id}.AAAA`, "a".repeat(600 * 1024)]) {
    const r = await raw(d.port, "/api/state", { body }).catch(() => ({ status: "closed" }));
    assert.notEqual(r.status, 200);
  }
  assert.equal((await raw(d.port, "/api/state", { method: "GET" })).status, 404, "nothing answers in the clear");
});

test("the app's own files are served with a strict policy, and nothing else is", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const seen = new Set();
  const visit = async (path) => {
    if (seen.has(path)) return;
    seen.add(path);
    const r = await raw(d.port, path, { method: "GET" });
    assert.equal(r.status, 200, path);
    assert.match(r.headers["content-security-policy"], /default-src 'none'/);
    assert.doesNotMatch(r.headers["content-security-policy"], /unsafe|https?:|\*/);
    assert.equal(r.headers["referrer-policy"], "no-referrer");
    assert.equal(r.headers["x-frame-options"], "DENY");
    // Everything the app imports or links to must be there too.
    const refs = path.endsWith(".js") ? [...r.text.matchAll(/(?:from|import)\s*\(?"(\.[^"]+)"/g)].map((m) => new URL(m[1], `http://x${path}`).pathname) : path === "/" ? [...r.text.matchAll(/(?:href|src)="(\/[^"#]+)"/g)].map((m) => m[1]) : [];
    for (const ref of refs) await visit(ref);
  };
  await visit("/");
  await visit("/sw.js");
  assert.ok(seen.has("/app.js") && seen.has("/link.js") && seen.has("/link-base.js") && seen.has("/sync.js"), [...seen].join(" "));
  for (const path of ["/lib/daemon.mjs", "/../lib/daemon.mjs", "/%2e%2e/lib/daemon.mjs", "/devices.json", "/pair.html", "/link-cloud.js", "/vendor/"]) assert.equal((await raw(d.port, path, { method: "GET" })).status, 404, path);
});

test("someone listening on the network, and someone reading the log, learn nothing of the conversation", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines: [user(1, "FIXTURE-PROMPT-5521"), say(2, "m2", "FIXTURE-REPLY-7710"), use(3, "m3", "toolu_3", "Bash", { command: "FIXTURE-COMMAND-1184" }), result(4, "toolu_3", "FIXTURE-OUTPUT-9034")] });
  const wire = await tap(d.port);
  t.after(() => wire.close());
  const { pairUrl } = await d.call("POST", "/local/pair", {});
  const p = new Phone(wire.base);
  t.after(() => p.close());
  await p.link.pair(p.link.readCode(pairUrl), { name: "FIXTURE-PHONE-3321" });
  await p.connect();
  await p.open("atlas");
  assert.ok(p.records().some((r) => r.text === "FIXTURE-PROMPT-5521"), "the phone itself reads it");
  const courier = s.courier();
  await until(() => p.sessions.get("atlas").online, "the session");
  await p.send("FIXTURE-MESSAGE-6087");
  await until(() => courier.got.length, "the message");
  s.write(fromInbox(5, courier.got[0].text));
  const h = s.ask("Bash", { command: "FIXTURE-ASK-4410" });
  const ask = await until(() => p.asks()[0], "the prompt");
  await p.answer(ask, { decision: "deny" });
  await h.answer;
  await d.call("POST", "/local/session/off", { sid: "atlas" });
  courier.running = false;

  const saved = JSON.parse(p.storage.getItem("slash-rc.device"));
  const secrets = [saved.key, p.link.readCode(pairUrl) && pairUrl.split(".").at(-1), s.nonce, "FIXTURE-", "/work/atlas"];
  for (const secret of secrets) {
    assert.ok(!wire.text().includes(secret), `on the wire: ${secret.slice(0, 12)}`);
    assert.ok(!d.logText().includes(secret), `in the log: ${secret.slice(0, 12)}`);
  }
  assert.ok(wire.text().includes("/api/stream"), "the tap did see the traffic");
  assert.match(d.logText(), /phone paired/);
});

test("a phone that goes away in the middle of a request is nothing for the log", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  await d.session("atlas", { lines: [] });
  const socket = net.connect(d.port, "127.0.0.1");
  socket.on("error", () => {});
  socket.write("POST /api/sessions/atlas/send HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 5000\r\n\r\nhalf of it");
  await sleep(100);
  socket.destroy();
  await sleep(150);
  assert.equal((await d.call("GET", "/local/status")).sessions.length, 1);
  assert.doesNotMatch(d.logText(), /error/i);
});

test("a log that has grown keeps its last part only", () => {
  const dir = tempDir(), file = path.join(dir, "rcd.log"), line = (i) => `2026-12-26T10:00:00.000Z event ${i}\n`;
  cutLog(file); // nothing there yet
  fs.writeFileSync(file, Array.from({ length: 100 }, (_, i) => line(i)).join(""));
  cutLog(file, 1e6);
  assert.equal(fs.readFileSync(file, "utf8").split("\n").length, 101, "a short one is left alone");
  cutLog(file, 1000, 500);
  const left = fs.readFileSync(file, "utf8");
  assert.ok(left.length <= 500 && left.endsWith(line(99)) && /^2026-/.test(left));
  fs.rmSync(dir, { recursive: true });
});

test("revoking a phone ends everything it had, at once, and only for that phone", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines: [user(1, "Hello")] });
  const a = await d.phone("A");
  const b = await d.phone("B");
  await a.open("atlas");
  await b.open("atlas");
  const h = s.ask("Bash", { command: "npm test" });
  const ask = await until(() => a.asks()[0], "the prompt");
  await a.send("queued by A", { id: "queued-by-aaa" });
  await b.send("queued by B", { id: "queued-by-bbb" });
  await until(() => b.records("msg").length === 2, "both messages");
  const keep = a.link.saved;

  assert.equal((await d.call("POST", "/local/revoke", { id: a.link.id })).ok, true);
  await until(() => a.link.status.state === "unpaired", "A to be cut off");
  assert.equal(a.storage.getItem("slash-rc.device"), null, "and its key is gone from the phone");
  await until(() => b.records("msg").length === 1, "A's waiting message to go");
  assert.equal(b.records("msg")[0].text, "queued by B");

  // A phone that kept its key and doesn't play along gets nowhere either.
  const r = randomId();
  const path = `/api/pending/${ask.id}`;
  const res = await raw(d.port, path, { body: `${keep.id}.${seal(keep.key, path, { m: "POST", t: Date.now(), r, b: { sid: "atlas", epoch: b.view.epoch, decision: "allow" } })}` });
  assert.equal(res.status, 401);
  assert.equal(b.asks().length, 1, "the prompt is still open");
  assert.ok(b.link.live);
  await b.answer(b.asks()[0], { decision: "deny" });
  assert.equal((await h.answer).decision.behavior, "deny");
  assert.deepEqual((await d.call("GET", "/local/status")).devices.map((x) => x.name), ["B"]);
  assert.equal((await d.call("POST", "/local/revoke", { id: "nobody" })).ok, false);
});

test("on a full disk a phone that is removed is cut off all the same, and whoever removes it hears that it isn't written down", async (t) => {
  const d = await Daemon.start(), file = path.join(d.dir, "devices.json"), inTheWay = `${file}.${d.child.pid}.tmp`;
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines: [user(1, "Hello")] }), a = await d.phone("A"), b = await d.phone("B"), unpair = (id) => new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "unpair", id], { env: { ...process.env, SLASH_RC_HOME: d.dir } }, (e, out) => r([e?.code || 0, out])); });
  for (const p of [a, b]) await p.open("atlas");
  await a.send("queued by A", { id: "queued-by-aaa" });
  await until(() => b.records("msg").length === 1, "the message");
  const id = a.link.id;
  fs.mkdirSync(inTheWay);
  const [code, out] = await unpair(id);
  assert.deepEqual([code, /^Unpaired\. .*It would be paired again after a restart/.test(out)], [1, true], out);
  await until(() => a.link.status.state === "unpaired", "A to be cut off");
  await until(() => !b.records("msg").length, "its waiting message to go");
  assert.deepEqual((await d.call("GET", "/local/status")).devices.map((x) => x.name), ["B"]);
  assert.match(d.logText(), /device removed \(revoked\), but that couldn't be written down/);
  // Nobody is let in now who would be forgotten, and the code is good for when there is room.
  const { pairUrl } = await d.call("POST", "/local/pair"), c = new Phone(`http://127.0.0.1:${d.port}`);
  await assert.rejects(c.link.pair(c.link.readCode(pairUrl), { name: "C" }), (e) => e.code === "room" && e.status === 507 && /couldn't write this pairing down/.test(e.message));
  fs.rmdirSync(inTheWay);
  assert.equal((await c.link.pair(c.link.readCode(pairUrl), { name: "C" })).name, "C");
  assert.deepEqual(await unpair(id), [0, "Unpaired. It can't connect any more, and its notifications have stopped.\n"]);
  assert.deepEqual([JSON.parse(fs.readFileSync(file, "utf8")).map((x) => x.name), (await unpair(id))[0]], [["B", "C"], 1]);
  s.write(user(2, "Still here"));
  await until(() => b.records("user").length === 2, "B to go on hearing");
});

test("a phone can unpair itself", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const p = await d.phone();
  await p.link.unpair();
  assert.equal(p.link.status.state, "unpaired");
  await until(async () => (await d.call("GET", "/local/status")).devices.length === 0, "the computer to forget it");
});

test("a page left open from before an update is told to reload", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  await d.session("atlas");
  const p = await d.phone();
  const old = await p.link.request("GET", "/api/sessions/atlas/items");
  assert.match(old.items[0].text, /updated/);
  await assert.rejects(p.link.request("POST", "/api/pending/abcdef", { decision: "allow" }), (e) => e.code === "reload");
});

test("a phone and a session from version 0.1.0 carry on after the update, on the home network only", async (t) => {
  const d = new Daemon(tempDir(), await freePort(), {}), key = Buffer.alloc(32, 7).toString("base64url"), transcript = path.join(d.dir, "atlas.jsonl");
  t.after(() => d.stop());
  // The two files as 0.1.0 wrote them, and what it left in the phone's storage.
  fs.mkdirSync(path.join(d.dir, "on"), { mode: 0o700 });
  fs.writeFileSync(path.join(d.dir, "devices.json"), JSON.stringify([{ id: "x40Lu9A3N8cM", name: "iPhone", key, created: "2026-12-24T10:00:00.000Z", lastSeen: null, ua: "" }]));
  fs.writeFileSync(path.join(d.dir, "on", "atlas.json"), JSON.stringify({ sid: "atlas", nonce: "a1b2c3", cwd: "/work/atlas", title: "atlas", transcript, tmux: null, startedAt: "2026-12-24T10:00:00.000Z" }));
  fs.writeFileSync(transcript, `${JSON.stringify(say(1, "m1", "From before."))}\n`);
  await d.up();
  const p = new Phone(`http://127.0.0.1:${d.port}`, { storage: memory({ "slash-rc.device": JSON.stringify({ id: "x40Lu9A3N8cM", key }) }) });
  d.phones.push(p);
  p.link.start();
  await until(() => p.link.live, "the old pairing to connect");
  const [s] = (await d.call("GET", "/local/status")).sessions;
  assert.deepEqual([s.sid, Object.keys(s.scopes).filter((k) => s.scopes[k])], ["atlas", ["lan"]]);
});

test("only the computer's own word, sealed and with a reason, says that nothing was done", async (t) => {
  const d = await Daemon.start();
  // Something in between passes on what the phone sends. Where it has an answer of its own, the phone gets that instead.
  let own = null;
  const between = http.createServer((req, res) => {
    const up = http.request({ host: "127.0.0.1", port: d.port, method: req.method, path: req.url, headers: req.headers }, (from) => {
      const [status, body] = (req.url !== "/api/stream" && own) || [from.statusCode];
      res.writeHead(status, body === undefined ? from.headers : {});
      if (body === undefined) return from.pipe(res);
      from.resume();
      from.on("end", () => res.end(typeof body === "string" ? body : JSON.stringify(body)));
    });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  await new Promise((r) => { between.listen(0, "127.0.0.1", r); });
  t.after(() => { between.close(); between.closeAllConnections(); return d.stop(); });
  const s = await d.session("atlas", { lines: [user(1, "Hello")] }), { pairUrl } = await d.call("POST", "/local/pair", {});
  const p = new Phone(`http://127.0.0.1:${between.address().port}`);
  d.phones.push(p);

  own = [429, { error: "Too many failed attempts.", code: "throttled" }];
  await assert.rejects(p.link.pair(p.link.readCode(pairUrl), { name: "A" }), (e) => e.code === "throttled" && !e.unsure, "nothing sealed can come for a code that isn't taken");
  own = null;
  const again = await d.call("POST", "/local/pair", {});
  await p.link.pair(p.link.readCode(again.pairUrl), { name: "A" });
  await p.connect();
  await p.open("atlas");

  const answers = [[500, { error: "Something went wrong." }], [503, "Bad gateway"], [410, { error: "It's over.", code: "gone" }], [409, { error: "No.", code: "resolved", how: "denied" }], [401, { error: "No.", code: "unpaired" }], [401, { error: "No.", stale: true }], [200, {}]];
  for (const [i, answer] of answers.entries()) {
    own = answer;
    const id = `message-110${i}`, e = await p.send(`Message ${i}`, { id }).then(() => null, (x) => x);
    assert.deepEqual([e?.unsure, e.code === "gone" || e.code === "resolved"], [true, false], JSON.stringify(answer));
    own = null;
    assert.deepEqual((await p.post("check", { ids: [id] })).taken, [id], "it had arrived");
  }
  assert.ok(p.link.paired && p.link.live, "and nobody else ends a pairing");
  await assert.rejects(p.send("Hello", { epoch: "another" }), (e) => e.code === "epoch" && !e.unsure);

  // The same for what can't be taken back.
  const ask = s.ask("Bash", { command: "ls" }), card = await until(() => p.asks()[0], "the prompt");
  own = [410, { error: "This was answered at the computer.", code: "gone" }];
  await assert.rejects(p.answer(card, { decision: "allow" }), (e) => e.unsure && e.code !== "gone");
  assert.equal((await ask.answer).decision.behavior, "allow");
});

test("something that breaks on the computer is said in a sealed answer, and the phone can't tell whether it was too late", async (t) => {
  const dir = tempDir(), config = { ...structuredClone(DEFAULTS), pairFrom: ["127.0.0.0/8"] }, said = [];
  const devices = new Devices(path.join(dir, "devices.json")), pairing = new Pairing(10), core = { api: async () => { throw new Error("a secret"); } };
  const server = createLanServer({ core, config, devices, pairing, version: "test", log: (...x) => said.push(x.join(" ")) });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  t.after(() => { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { port } = server.address(), code = pairing.create(), p = new Phone(`http://127.0.0.1:${port}`);
  await p.link.pair(p.link.readCode(`#p=${code.pid}.${code.key}`), { name: "A" });
  const { r, text } = p.link.envelope(p.link.saved, "POST", "/api/here", {}), res = await raw(port, "/api/here", { body: text });
  assert.equal(res.status, 500);
  assert.equal(open(p.link.saved.key, `r:${r}`, res.text).error, "Something went wrong on the computer.");
  await assert.rejects(p.link.request("POST", "/api/here"), (e) => e.unsure && e.status === 500 && e.code === "");
  assert.ok(said.length && !said.some((x) => x.includes("a secret")));
});

test("the list of phones goes by this computer's own clock", async (t) => {
  const d = new Daemon(tempDir(), await freePort(), {}), phone = { key: Buffer.alloc(32, 7).toString("base64url"), created: "2026-12-24T09:59:00.000Z", ua: "" };
  t.after(() => d.stop());
  fs.writeFileSync(path.join(d.dir, "devices.json"), JSON.stringify([{ ...phone, id: "x40Lu9A3N8cM", name: "iPhone", lastSeen: "2026-12-24T10:05:00.000Z" }, { ...phone, id: "y40Lu9A3N8cM", name: "Old \u001b]0;x\u0007one", lastSeen: null }]));
  await d.up();
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, SLASH_RC_HOME: d.dir, TZ: "Pacific/Kiritimati" }; // 14 hours ahead
  const said = await new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin/slash-rc.mjs"), "devices"], { env }, (e, out) => r(out)); });
  assert.match(said, /iPhone  paired 2026-12-24  last seen 2026-12-25 00:05\n/);
  assert.match(said, /Old 0xone  paired 2026-12-24  last seen never\n/);
  assert.doesNotMatch(said, /[\u001b\u0007]/, "a terminal does nothing that a phone's name says");
});

test("what doesn't open is slowed down, and a paired phone gets through all the same", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const p = await d.phone("A");
  // Any page open in the phone's browser can send these, from the phone's own address.
  const bad = async (path, body) => (await raw(d.port, path, { body, headers: { "Content-Type": "text/plain" } })).status;
  const answers = [];
  for (let i = 0; i < 14; i++) answers.push(await bad(i % 2 ? "/api/pair" : "/api/state", `${p.link.id}.${"A".repeat(80)}`));
  assert.deepEqual([answers.slice(0, 10).every((x) => x === 401), answers.slice(10)], [true, [429, 429, 429, 429]]);
  assert.ok((await p.link.request("GET", "/api/state")).version);
  assert.ok((await d.phone("B")).link.paired, "nor does it keep a new one with a good code out");
  assert.equal(await bad("/api/state", "nonsense"), 429);
});

test("a phone that floods is slowed, and others aren't", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const a = await d.phone("A");
  const b = await d.phone("B");
  const all = await Promise.allSettled(Array.from({ length: 90 }, () => a.link.request("GET", "/api/state")));
  assert.ok(all.some((r) => r.status === "rejected" && r.reason.code === "slow"));
  assert.ok((await b.link.request("GET", "/api/state")).version);
});
