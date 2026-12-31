// The iPhone app's pairings: several computers, codes that don't work, and what is left when one ends.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { freePort, sleep, tempDir, until } from "../../test/support/daemon.mjs";
import { conversation } from "../../test/support/transcripts.mjs";
import { ORIGIN } from "../../relay/test/support.mjs";
import { writeApp } from "../../tools/build-app.mjs";
import { createStatic } from "../../tools/static.mjs";
import { Phone } from "./phone.mjs";
import { build } from "./program.mjs";
import { entry, somebody, stream } from "./somebody.mjs";
import { wire } from "./wire.mjs";
import { World, named, toast } from "./world.mjs";

const skip = build() || false;
const fails = (promise, code, words) => assert.rejects(promise, (e) => e.code === code && words.test(e.message));

test("one phone, two computers, one at home and one through a relay: each keeps to itself", { skip }, async (t) => {
  const home = await World.start(t, { config: named("desk") }), away = await World.start(t, { cloud: true, open: false, config: named("laptop") }), { p } = home;
  await away.phone("iPhone", p);
  const [a, b] = await until(async () => { const all = await p.computers(); return all.every((c) => c.sessions.length) && all; }, "both");
  assert.deepEqual([a.on, a.name, a.state, b.name, b.state], [p.on, "desk", "live", "laptop", "live"]);
  // Even if somebody has carried a session over from one to the other: both are there, and each opens its own.
  assert.deepEqual((await p.do("list")).rows.map((r) => [r.on, r.session]).sort(), [[a.on, "atlas"], [b.on, "atlas"]].sort());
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

test("a computer that is paired at home and through Cloud: a session that it shares both ways is one session", { skip }, async (t) => {
  const w = await World.start(t, { cloud: true, open: false }), { p, d, s } = w, near = await wire(d.port), cloud = p.on;
  t.after(() => near.close());
  await w.session("other");
  await d.call("POST", "/local/session/on", { sid: "atlas", scope: "lan" });
  const { on: home } = await p.pair((await d.call("POST", "/local/pair", {})).pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${near.port}`));
  const list = async () => {
    const { rows, headings, otherWay } = await p.do("list"), way = (x) => (x.on === home ? "home" : "cloud");
    return { ...Object.fromEntries(rows.map((r) => [r.session, way(r)])), count: rows.length, headings: headings.map((x) => `${way(x)}${x.spare ? ", spare" : ""}`), otherWay };
  };
  const shows = async (what) => { let is; await until(async () => isDeepStrictEqual(is = await list(), what), "the list", 15e3).catch(() => assert.deepEqual(is, what)); };
  const tap = async (session) => { const { on } = (await p.do("list")).rows.find((r) => r.session === session); return p.open(session, on); };
  const notices = async () => { await sleep(500); return (await p.toasts()).map((x) => x.join(": ")); }, quiet = () => until(async () => !(await p.toasts()).length, "the notices to go", 10e3);

  await shows({ atlas: "home", other: "cloud", count: 2, headings: ["home", "cloud"], otherWay: null });
  await tap("other");
  const first = s.ask("Bash", { command: "npm test" });
  await toast(p, /wants permission/);
  assert.deepEqual(await notices(), ["Claude wants permission: atlas"], "both ways say it, and the phone once");
  first.cancel();
  await quiet();

  // It is on the screen through home. What comes through Cloud about it says nothing new.
  await tap("atlas");
  await p.do("type", { text: "Use the staging server" });
  const ask = s.ask("Bash", { command: "git push" });
  await p.card();
  assert.deepEqual(await notices(), []);

  // Somebody leaves home, with that open. Its row goes through Cloud, with what has been typed, and there it can be allowed.
  near.cut();
  await shows({ atlas: "cloud", other: "cloud", count: 2, headings: ["cloud", "home, spare"], otherWay: "cloud" });
  const more = s.ask("Bash", { command: "npm publish" });
  assert.deepEqual(await notices(), ["Claude wants permission: atlas"], "what is on the screen can't show it any more");
  await tap("atlas");
  const card = await p.card((c) => c.gist === "git push");
  assert.equal((await p.screen()).draft, "Use the staging server");
  await p.choose(card, "allow");
  assert.equal((await ask.answer).decision.behavior, "allow");
  more.cancel();

  // And comes back: the row goes through home again, and the open conversation stays as it is.
  await near.mend();
  await p.do("retry", { on: home });
  await shows({ atlas: "home", other: "cloud", count: 2, headings: ["home", "cloud"], otherWay: null });
  assert.equal((await p.screen()).ready, true);
  await tap("other");
  await quiet();
  s.ask("Bash", { command: "npm test" });
  await toast(p, /wants permission/);
  assert.deepEqual(await notices(), ["Claude wants permission: atlas"]);
  // With nothing left that is only there, Cloud needs no heading.
  await d.call("POST", "/local/session/off", { sid: "other" });
  await shows({ atlas: "home", count: 1, headings: ["home"], otherWay: null });
  await p.do("unpair", { on: home });
  await shows({ atlas: "cloud", count: 1, headings: ["cloud"], otherWay: null });
});

for (const arrives of [true, false]) {
  test(`somebody leaves home while a request is being denied, and opens the session through Cloud: the words for it are in the box there${arrives ? "" : ", also if the Deny didn't arrive"}`, { skip }, async (t) => {
    const w = await World.start(t, { cloud: true, open: false }), { p, d, s } = w, near = await wire(d.port), cloud = p.on, c = s.courier();
    t.after(() => { near.close(); c.running = false; });
    await d.call("POST", "/local/session/on", { sid: "atlas", scope: "lan" });
    const { on: home } = await p.pair((await d.call("POST", "/local/pair", {})).pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${near.port}`));
    await p.live(home);
    await p.open("atlas", home);
    const a = s.ask("Bash", { command: "git push" }), is = {};
    a.answer.then((x) => { is.how = x.decision.behavior; });
    await p.card();
    near.which = /\/pending\//;
    if (arrives) near.lose = "time"; else near.hold();
    const sent = p.do("send", { text: "Don't push yet" });
    await until(() => (arrives ? is.how : near.held), "the Deny to be on its way");
    near.leave();
    await until(async () => (await p.do("list")).rows.some((r) => r.session === "atlas" && r.on === cloud), "the row to go through Cloud", 15e3);
    await p.open("atlas", cloud);
    const box = async () => (await p.screen()).draft;
    assert.equal(await box(), "Don't push yet");
    // What is still on its way at home changes nothing about that, whatever becomes of it.
    if (arrives) near.speak(); else near.release();
    await sent;
    await sleep(500);
    assert.deepEqual([await box(), c.got.length], ["Don't push yet", 0]);
    if (is.how) { // it is about a request that is over: they are asked first
      await p.do("send");
      assert.equal((await p.screen()).doubt[0], "That has been answered already");
      await p.do("send", { sure: true });
    } else {
      await p.card((x) => x.open);
      await p.do("send");
    }
    await until(() => c.got.length, "the words", 15e3);
    assert.deepEqual([is.how, c.got.map((m) => m.text.replace(/^\[phone \S+\]\[\w+\] /, "")), await box()], ["deny", ["Don't push yet"], ""]);
  });
}

for (const cloud of [false, true]) {
  const on = (name, run) => test(`${cloud ? "through a relay" : "at home"}: ${name}`, { skip }, async (t) => run(await World.start(t, { cloud, open: false })));

  on("a computer that this phone knows isn't paired twice; one that forgot the phone is paired again with one scan", async (w) => {
    const { p, d } = w, code = await w.code();
    const { on: first, known } = await p.pair(code, w.net);
    assert.equal(known, true, "the code isn't used up");
    await d.call("POST", "/local/revoke", { id: (await d.call("GET", "/local/status")).devices[0].id });
    await until(async () => (await p.computer()).state === "unpaired", "it to be told");
    assert.equal((await p.computer()).sessions.length, 0);
    await until(() => !p.news.findLast((m) => m.e === "facts").data.paired, "its keys to go");
    const again = p.pair(cloud ? await w.code() : code, w.net);
    p.number = null;
    if (cloud) await d.call("POST", "/local/confirm", { code: await until(() => p.number, "the number") }, { timeoutMs: 15e3 });
    const { on: second } = await again;
    await p.live(second);
    assert.notEqual(second, first);
    assert.equal((await p.computers()).length, 1, "in place of the old one");
  });

  // A camera reports a code many times a second for as long as it sees it.
  on("a code that is given again while it is being used pairs one phone, once", async (w) => {
    const { d } = w, p = new Phone(), scan = { code: await w.code(), name: "Camera", relay: w.net?.relay || null, times: 10 };
    await p.do("scan", scan);
    if (cloud) {
      const { number } = await until(async () => { const is = await p.do("pairing"); return is?.number && is; }, "the number", 15e3);
      await p.do("scan", scan);
      assert.deepEqual(await p.do("pairing"), { number });
      await d.call("POST", "/local/confirm", { code: number }, { timeoutMs: 15e3 });
    }
    await until(async () => (await p.computers())[0]?.state === "live", "the phone to be connected", 15e3);
    await sleep(300);
    const names = (await d.call("GET", "/local/status")).devices.map((x) => x.name);
    assert.deepEqual([names, (await p.computers()).length, await p.do("pairing"), await p.toasts()], [["iPhone", "Camera"], 1, null, []]);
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

test("the computer's goodbye takes the keys away: opened anew, the app doesn't know it any more", { skip }, async (t) => {
  const { p, d } = await World.start(t, { open: false }), state = async () => (await p.computers())[0]?.state;
  await p.do("start");
  await until(async () => (await state()) === "live", "the phone to be connected with what it had kept", 15e3);
  await d.call("POST", "/local/revoke", { id: (await d.call("GET", "/local/status")).devices[0].id });
  await until(async () => (await state()) === "unpaired", "it to be told", 15e3);
  await p.do("start");
  assert.deepEqual(await p.computers(), []);
});

test("a computer whose disk is full pairs nobody, and the same code works once there is room", { skip }, async (t) => {
  const w = await World.start(t, { open: false }), { d } = w, p = new Phone(), inTheWay = path.join(d.dir, `devices.json.${d.child.pid}.tmp`), scan = { code: await w.code(), name: "Camera" };
  fs.mkdirSync(inTheWay);
  await p.do("scan", scan);
  const said = await until(async () => { const is = await p.do("pairing"); return is?.failed && is; }, "it to say why", 15e3);
  assert.deepEqual(said, { failed: "Your computer couldn't write this pairing down. Its disk may be full. Make room there, then try again.", again: true });
  assert.deepEqual(await p.computers(), []);
  fs.rmdirSync(inTheWay);
  await p.do("scan", scan); // as "Try again" does
  await until(async () => (await p.computers())[0]?.state === "live", "the phone to be connected", 15e3);
});

test("text that has no code in it, and a code that names a place that isn't at home", { skip }, async () => {
  const p = new Phone(), code = (at) => `${at}/#p=abcdefgh.${"A".repeat(43)}`;
  for (const text of [
    "", "https://example.org/", `http://192.168.1.20:9480/#p=abc.${"A".repeat(43)}`, `${ORIGIN}/#c=1.${"A".repeat(22)}.${"A".repeat(42)}`,
    code("http://127.0.0.1:65536"), code("http://127.0.0.1:9223372036854775807"), code("http://user:word@127.0.0.1:20020"),
  ]) await fails(p.pair(text), "code", /^This isn't a slash-rc code\./);
  for (const at of ["http://192.0.2.1:9480", "http://8.8.8.8", "http://134744072", "https://[2001:db8::1]:9480"]) await fails(p.pair(code(at)), "code", /^This code names an address that isn't on a home network\.$/);
});

test("two computers that have the same address, each on a network of its own: neither takes the other one's place", { skip }, async (t) => {
  const home = await World.start(t, { config: named("mac-mini") }), office = await World.start(t, { open: false, config: named("office-pc") }), { p } = home, near = home.wire;
  const goTo = async (w) => { near.cut(); near.to = w.d.port; await near.mend(); for (const c of await p.computers()) await p.do("retry", { on: c.on }); };
  const list = async () => Object.fromEntries((await p.computers()).map((c) => [c.name, c.state])), are = (what) => until(async () => isDeepStrictEqual(await list(), what), JSON.stringify(what), 25e3);
  await p.do("type", { text: "A long message that somebody has begun" });
  await goTo(office);
  await are({ "mac-mini": "refused" });
  const { trouble, sessions } = await p.computer();
  assert.equal(trouble, "mac-mini doesn't let this phone in. It was unpaired there, or another computer has its address on this network.");
  assert.deepEqual([sessions.length, (await p.screen()).draft, (await p.screen()).ready], [1, "A long message that somebody has begun", false]);
  // Paired there, too.
  const { pairUrl } = await office.d.call("POST", "/local/pair", {}), { on: other } = await p.pair(pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${near.port}`));
  await are({ "mac-mini": "refused", "office-pc": "live" });
  // And at home again, where the computer still knows this phone.
  await goTo(home);
  await are({ "mac-mini": "live", "office-pc": "refused" });
  await p.sees((x) => x.ready && x.draft === "A long message that somebody has begun", "the words that were begun");
  // Whoever takes the other one off the list has to do so there as well: nobody could tell it.
  await p.do("unpair", { on: other });
  assert.match((await toast(p, /^Removed/))[1], /^If office-pc still lists this phone, remove it there too: ~\/\.slash-rc\/slash-rc devices, then unpair/);
  await are({ "mac-mini": "live" });
  assert.deepEqual((await office.d.call("GET", "/local/status")).devices.length, 2);
});

test("a phone that was unpaired while it was away: it says so, and is paired anew beside what it had", { skip }, async (t) => {
  const w = await World.start(t, { open: false }), { p, d } = w;
  w.wire.cut();
  await until(async () => (await p.computer()).state !== "live", "the phone to notice");
  await d.call("POST", "/local/revoke", { id: (await d.call("GET", "/local/status")).devices[0].id });
  await w.wire.mend();
  await p.do("retry");
  await until(async () => (await p.computer()).state === "refused", "the phone not to be let in", 25e3);
  const { on } = await p.pair(await w.code());
  await p.live(on);
  // Two of one name at one address: the day of pairing tells them apart.
  const { headings } = await p.do("list");
  assert.deepEqual(headings.map((h) => [h.on === on, h.spare, /^127\.0\.0\.1:\d+, paired \d/.test(h.mark)]).sort(), [[false, false, true], [true, false, true]]);
});

test("a real relay says which limit it was, and the app says that", { skip }, async (t) => {
  const w = await World.start(t, { cloud: true, open: false }), { p } = w, { relay } = w.rig;
  const [room] = relay.rooms.values(), says = (words, what) => until(async () => { const { state, trouble } = await p.computer(); return state === "down" && words.test(trouble); }, what, 25e3);
  const empty = () => { for (const b of [room.rest, ...room.own.values()]) b.left = -100; };
  empty();
  await p.do("retry");
  await says(/^Many connections at once\. Trying again within a minute\.$/, "too many calls");
  for (const b of [room.rest, ...room.own.values()]) b.left = 5;
  await p.do("retry");
  await p.live();
  relay.usage.set(room.ticket || room.id, 1e12);
  await p.do("visible", { visible: false }); // whatever it says next is too much
  await says(/^This computer has sent all that it can through slash-rc Cloud today\. It goes on after midnight UTC\. This phone keeps trying\.$/, "the day's amount, on an open connection");
  empty();
  await p.do("retry");
  await sleep(1000);
  await says(/ today\. It goes on after midnight UTC\./, "the same as it calls");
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
  await fails(new Phone().pair(code.replace(origin, `http://127.0.0.1:${await freePort()}`)), "network", /Couldn't reach/);
});

test("what is refused in the clear shows as one line, whoever says it and however long it is", { skip }, async (t) => {
  const error = `  Not\nthis\r\n\u2028 ph\u202eone${"\u0301".repeat(150)}.\u0000 ${"And more ".repeat(1000)}`;
  const base = await somebody(t, (url, body, res) => res.writeHead(403).end(JSON.stringify({ error })));
  const line = (text) => /^Not this phone\. And more( And| more)+$/.test(text) && text.length <= 200;
  const p = new Phone(), { id, key } = entry(base);
  await assert.rejects(p.pair(`${base}/#p=${id}.${key}`), (e) => line(e.message));
  await p.do("add", { entry: entry(base) });
  await p.do("connect");
  await until(() => p.news.some((m) => m.e === "status" && line(m.data.detail)), "the connection to say it");
});

test("what the computer says counts once the end of it is there, in however many parts it comes", { skip }, async (t) => {
  let event, res;
  const base = await somebody(t, (url, body, to) => { res = to; event = stream(url, body, res); }), p = new Phone();
  const heard = () => p.news.map((m) => m.e).filter((e) => /^(hello|one|two|three)$/.test(e));
  await p.do("add", { entry: entry(base) });
  await p.do("connect");
  await until(() => event, "the phone");
  const hello = event("hello", { api: 1, sessions: [] });
  for (const part of [hello.slice(0, 40), hello.slice(40, -1)]) { res.write(part); await sleep(50); }
  assert.deepEqual(heard(), []);
  res.write("\n");
  await until(() => heard().length === 1, "the greeting");
  const [one, two, three] = ["one", "two", "three"].map((e) => event(e));
  res.write(one + two + three.slice(0, 9));
  await until(() => heard().length === 3, "the two that are whole");
  res.write(three.slice(9));
  await until(() => heard().length === 4, "the third");
  assert.deepEqual(heard(), ["hello", "one", "two", "three"]);
});

test("a computer with another version of the connection says so, and isn't asked again and again", { skip }, async (t) => {
  // Greets a phone as a future slash-rc might.
  const asked = [];
  const base = await somebody(t, (url, body, res) => {
    asked.push(url);
    res.write(stream(url, body, res)("hello", { version: "9.0.0", api: 2, sessions: [] }));
  });
  const p = new Phone();
  await p.do("add", { entry: entry(base) });
  await p.do("connect");
  const said = await until(() => p.news.find((m) => m.e === "status" && m.data.state === "retry"), "it to say why");
  assert.match(said.data.detail, /too old, or too new, for this app/);
  await sleep(1500);
  assert.deepEqual(asked, ["/api/stream"]);
});
