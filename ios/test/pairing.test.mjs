// The iPhone app's pairings: several computers, codes that don't work, and what is left when one ends.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import path from "node:path";
import test from "node:test";
import { freePort, tempDir, until } from "../../test/support/daemon.mjs";
import { conversation } from "../../test/support/transcripts.mjs";
import { ORIGIN } from "../../relay/test/support.mjs";
import { open, seal } from "../../web/seal.js";
import { writeApp } from "../../tools/build-app.mjs";
import { createStatic } from "../../tools/static.mjs";
import { Phone } from "./phone.mjs";
import { build } from "./program.mjs";
import { World, toast } from "./world.mjs";

const skip = build() || false;
const fails = (promise, code, words) => assert.rejects(promise, (e) => e.code === code && words.test(e.message));

test("one phone, two computers, one at home and one through a relay: each keeps to itself", { skip }, async (t) => {
  const home = await World.start(t), away = await World.start(t, { cloud: true, open: false }), { p } = home;
  await away.phone("iPhone", p);
  const all = await until(async () => { const all = await p.computers(); return all.every((c) => c.sessions.length) && all; }, "both");
  const a = all.find((c) => c.on === p.on), b = all.find((c) => c !== a); // both have this Mac's name, so either can come first
  assert.deepEqual([a.state, b.state], ["live", "live"]);
  // On screen is a session of the first. The second one's asks for attention with a note, which says nothing of what it is about.
  away.s.ask("Bash", { command: "npm publish" });
  assert.deepEqual(await toast(p, /wants permission/), ["Claude wants permission", "atlas"]);
  assert.equal((await p.screen()).cards.length, 0);
  await p.do("open", { on: b.on, session: "atlas" });
  assert.equal((await p.card()).blocks[0], "npm publish");
  // Without the one, the other goes on.
  await p.do("unpair", { on: a.on });
  await until(async () => (await home.d.call("GET", "/local/status")).devices.length === 0, "the computer to forget this phone");
  assert.deepEqual((await p.computers()).map((c) => [c.on, c.state]), [[b.on, "live"]]);
});

for (const cloud of [false, true]) {
  const on = (name, run) => test(`${cloud ? "through a relay" : "at home"}: ${name}`, { skip }, async (t) => run(await World.start(t, { cloud, open: false })));

  on("a computer that this phone knows isn't paired twice; one that forgot the phone is paired again with one scan", async (w) => {
    const { p, d } = w, code = await w.code();
    const { on: first, known } = await p.pair(code, w.net);
    assert.equal(known, true, "the code isn't used up");
    await d.call("POST", "/local/revoke", { id: (await d.call("GET", "/local/status")).devices[0].id });
    await until(async () => (await p.computer()).state === "unpaired", "it to be told");
    assert.equal((await p.computer()).sessions.length, 0);
    await until(() => p.news.findLast((m) => m.e === "facts").data.forgotten, "its keys to go");
    const again = p.pair(cloud ? await w.code() : code, w.net);
    p.number = null;
    if (cloud) await d.call("POST", "/local/confirm", { code: await until(() => p.number, "the number") }, { timeoutMs: 15e3 });
    const { on: second } = await again;
    await p.live(second);
    assert.notEqual(second, first);
    assert.equal((await p.computers()).length, 1, "in place of the old one");
  });

  on("unpairing while the computer is away says what is left to do there", async (w) => {
    await w.d.kill();
    await until(async () => (await w.p.computer()).state !== "live", "the phone to notice");
    await w.p.do("unpair");
    assert.match((await toast(w.p, /Unpaired here only/))[1], /slash-rc devices, then unpair/);
    assert.deepEqual(await w.p.computers(), []);
  });

  on("earlier conversation loads above, and a long request can only be refused", async (w) => {
    const { p, d } = w, long = await w.session("long", { lines: conversation(120) });
    await p.open("long");
    const before = (await p.screen()).items;
    while (true) {
      const n = (await p.screen()).items.length;
      await p.do("earlier");
      if ((await p.screen()).items.length === n) break;
    }
    const all = (await p.screen()).items;
    assert.ok(all.length > before.length, `${all.length} after ${before.length}`);
    assert.deepEqual(all.slice(-before.length + 1).map((i) => i.id), before.slice(1).map((i) => i.id), "what was there stays");
    long.ask("Write", { file_path: "big.txt", content: "x".repeat(300 * 1024) });
    const c = await p.card();
    assert.deepEqual([c.whole, c.rule, c.warnings], [false, false, ["This request is too long to show here (300 KB), so it can only be allowed at the computer."]]);
    assert.equal(await p.choose(c, "allow"), null);
    await p.choose(c, "deny");
    assert.equal((await p.card()).ending, "Denied");
    assert.equal((await d.call("GET", "/local/status")).sessions.length, 2);
  });
}

test("text that has no code in it", { skip }, async () => {
  const p = new Phone();
  for (const text of ["", "https://example.org/", `http://192.0.2.1:9480/#p=abc.${"A".repeat(43)}`, `${ORIGIN}/#c=1.${"A".repeat(22)}.${"A".repeat(42)}`]) await fails(p.pair(text), "code", /That isn't a pairing code/);
});

test("the same keys in use twice: the newer one has the connection, and the older can take it back", { skip }, async (t) => {
  const w = await World.start(t, { cloud: true, open: false }), { p } = w;
  const { entry } = p.news.find((m) => m.e === "added"), twin = new Phone();
  await twin.do("add", { entry });
  await twin.do("connect");
  await until(async () => (await p.computer()).state === "elsewhere", "the older one to be told");
  await p.do("retry");
  await p.live();
  await until(async () => (await twin.computers())[0].state === "elsewhere", "the other one");
});

test("the address in a code says which relay it belongs to", { skip }, async (t) => {
  const w = await World.start(t, { cloud: true, open: false }), out = path.join(tempDir(), "app"), port = await freePort(), origin = `http://127.0.0.1:${port}`;
  writeApp(out, { relay: w.net.relay, origin });
  const files = createStatic(out);
  await new Promise((r) => { files.listen(port, "127.0.0.1", r); });
  t.after(() => { files.closeAllConnections(); files.close(); });
  // The relay of this test takes phones from this address only.
  w.rig.relay.config.origin = origin;
  await w.rig.restart();
  const code = (await w.d.cloudCode().catch(() => until(() => w.d.cloudCode().catch(() => null), "a code", 10e3))).replace(ORIGIN, origin), p = new Phone("By its address");
  const paired = p.pair(code);
  await w.d.call("POST", "/local/confirm", { code: await until(() => p.number, "the number") }, { timeoutMs: 15e3 });
  await paired;
  await p.live();
  assert.deepEqual((await w.d.call("GET", "/local/status")).devices.map((x) => x.name), ["iPhone", "By its address"]);
  await fails(new Phone().pair(code.replace(origin, `${origin}0`)), "network", /Couldn't reach/);
});

test("a computer with another version of the connection says so, and isn't asked again and again", { skip }, async (t) => {
  // Greets a phone as a future slash-rc might.
  const key = Buffer.alloc(32, 7), asked = [];
  const server = createServer(async (req, res) => {
    asked.push(req.url);
    const [, sealed] = Buffer.concat(await req.toArray()).toString().split("."), m = open(key, req.url, sealed);
    res.writeHead(200, { "Content-Type": "text/event-stream" }).write(`data: ${seal(key, `s:${m.r}`, { n: 1, e: "hello", d: { version: "9.0.0", api: 2, sessions: [] } })}\n\n`);
  });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const p = new Phone();
  await p.do("add", { entry: { v: 1, way: "home", name: "Later", base: `http://127.0.0.1:${server.address().port}`, id: "aaaaaaaaaaaa", key: key.toString("base64url") } });
  await p.do("connect");
  const said = await until(() => p.news.find((m) => m.e === "status" && m.data.state === "retry"), "it to say why");
  assert.match(said.data.detail, /too old, or too new, for this app/);
  await new Promise((r) => { setTimeout(r, 1500); });
  assert.deepEqual(asked, ["/api/stream"]);
});
