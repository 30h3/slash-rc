// Notifications of the iPhone app: the switch, what each computer gets, and where a tap leads. iOS and Apple are played by the test; the computers
// are real daemons, and the addresses are opened with the push service's own code. Nothing here rings, and nothing leaves this computer.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { sleep, until } from "../../test/support/daemon.mjs";
import { png } from "../../test/support/pictures.mjs";
import { Neighbours } from "./neighbours.mjs";
import { Phone } from "./phone.mjs";
import { build } from "./program.mjs";
import { CONFIG, HOST, SERVICE, addresses, inside, kind, pushes, seal, signs, there } from "./push.mjs";
import { taken } from "./somebody.mjs";
import { wire } from "./wire.mjs";
import { World, named, toast } from "./world.mjs";

const skip = build() || false;
class Ringing extends Neighbours { static config = CONFIG; } // two people, and computers that ring by way of that service
const DAY = 86400e3, token = (n = 32) => randomBytes(n).toString("base64url");
const ASKED = "On. While this app is closed, this iPhone tells you when a session needs you, when somebody suggests something, or shares a session with you, and nothing else about it. Open the app once a month, so that it stays on.";

// A phone with an app that was built with a push service, on which nobody has turned anything on.
async function phone({ token: t = token(), ...ios } = {}) {
  const p = new Phone();
  await p.do("ios", { host: HOST, key: SERVICE.line, token: t, ...ios });
  await p.do("start");
  return p;
}
const same = async (d, was) => { await sleep(400); assert.deepEqual(addresses(d), was, "the address stays as it is"); };
const state = async (p) => (await p.do("bell")).state;
const says = async (p, lines) => { let is; await until(async () => isDeepStrictEqual(is = (await p.do("bell")).lines, lines), "the lines", 15e3).catch(() => assert.deepEqual(is, lines)); };
const place = async (p) => (await p.screen())?.session ?? null;
const leads = async (p, session, what) => { await until(async () => (await place(p)) === session, what, 15e3); await sleep(300); assert.equal(await place(p), session, what); };
const away = async (p, meanwhile = () => {}) => { await p.do("visible", { visible: false }); await meanwhile(); await p.do("visible", { visible: true }); };
const finish = async (s) => { await s.event("prompt", { at: Date.now() }); await s.event("stop", {}); await sleep(5); }; // so that no two are done in the same millisecond
const only = (n) => { let i = 0; return { test: (path) => path === "/api/push" && ++i === n }; }; // of what the phone asks a computer about them, the nth
const again = async (p) => { await p.do("start"); await until(async () => { const all = await p.computers(); return all.length && all.every((c) => c.state === "live"); }, "the phone to be connected again", 15e3); };

test("a phone turns them on: one question, and an address for each computer that only the push service can open", { skip }, async (t) => {
  const w = await World.start(t, { config: { ...CONFIG, ...named("desk") }, open: false }), mine = token(), p = await phone({ token: mine });
  await w.phone("iPhone", p);
  assert.deepEqual([await state(p), (await p.do("bell")).words.slice(0, 4)], ["off", "Off."]);
  assert.deepEqual([(await p.do("ios")).filter((x) => x !== "clear"), addresses(w.d)], [["unregister"], []], "nobody is asked before they want it");
  await p.do("turn on");
  assert.deepEqual([await p.do("bell"), await p.do("ios")], [{ state: "on", words: ASKED, lines: [], busy: false }, ["ask", "register"]]);
  const [one] = await there(w.d), is = await inside(one);
  assert.deepEqual([is.where, is.day, is.whose, is.phone], ["production", Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / DAY), signs(w.d), mine]);
  assert.match(one.phone, /^[\w-]{22}$/);
  // Its token is nowhere but in there.
  for (const form of [mine, Buffer.from(mine, "base64url").toString("hex")]) assert.ok(!fs.readFileSync(path.join(w.d.dir, "push.json"), "utf8").includes(form) && !w.d.logText().includes(form));

  // The next connection, and the next start, find it there.
  await p.do("retry");
  await p.live();
  await same(w.d, [one]);
  await again(p);
  assert.deepEqual([await state(p), (await p.do("ios")).filter((x) => x !== "clear")], ["on", ["register"]], "at every start, and without a question");
  await same(w.d, [one]);

  // It is made anew after a week, for another token, for another key of the computer, and for another service. The mark and the name stay.
  const renewed = async (what, was) => { const [now] = await until(() => addresses(w.d)[0]?.address !== was.address && addresses(w.d).length && addresses(w.d), what); return now; };
  await p.do("ios", { days: 6.9 });
  await again(p);
  await same(w.d, [one]);
  await p.do("ios", { days: 7.1 });
  await again(p);
  const two = await renewed("a new one after a week", one), later = await inside(two);
  assert.ok([7, 8].includes(later.day - is.day), "the day it was made"); // late in the evening those 2 hours more lead into the next one
  assert.deepEqual([later.mark, two.phone, later.phone], [is.mark, one.phone, mine]);
  const other = token(80);
  await p.do("ios", { token: other });
  await again(p);
  const three = await renewed("one with the new token", two);
  assert.deepEqual([(await inside(three)).phone, (await inside(three)).mark, three.phone], [other, is.mark, one.phone]);
  await w.d.kill();
  fs.unlinkSync(path.join(w.d.dir, "push.json"));
  await w.d.up();
  await p.do("retry");
  const [four] = await until(() => addresses(w.d).length && addresses(w.d), "one for the computer's new key", 15e3);
  assert.deepEqual([(await inside(four)).whose, (await inside(four)).mark], [signs(w.d), is.mark]);
  assert.notEqual(four.phone, one.phone, "another key, another name");
  const next = seal();
  await p.do("ios", { host: HOST, key: next.line, token: other, allows: true, days: 7.1 }); // an update of the app
  await again(p);
  const five = await renewed("one that the new service can open", four);
  assert.deepEqual([(await inside(five, next.keys)).phone, five.phone], [other, four.phone]);
});

test("one computer at home and through Cloud has two addresses and one name for the phone, and off over one way ends both there", { skip }, async (t) => {
  const w = await World.start(t, { cloud: true, open: false, config: CONFIG }), far = await World.start(t, { config: { ...CONFIG, ...named("laptop") }, open: false }), { d } = w;
  const near = await wire(d.port), p = await phone();
  t.after(() => near.close());
  await w.phone("iPhone", p);
  const { on: home } = await p.pair((await d.call("POST", "/local/pair", {})).pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${near.port}`));
  await far.phone("iPhone", p);
  await p.do("turn on");
  const both = await there(d, 2), [other] = await there(far.d), marks = await Promise.all([...both, other].map(async (x) => (await inside(x)).mark));
  assert.equal(new Set(marks).size, 3, "each way has a mark of its own");
  assert.deepEqual([both[0].phone === both[1].phone, both[0].phone === other.phone], [true, false], "two computers can't tell that they know the same phone");

  // Only Cloud is connected, and the laptop is away. The phone itself goes quiet, whoever knows of it.
  near.cut();
  far.wire.cut();
  await until(async () => (await p.computers()).filter((c) => c.state === "live").length === 1, "only one to be connected", 15e3);
  await p.do("ios");
  await p.do("turn off");
  assert.deepEqual(await p.do("ios"), ["unregister"]);
  await there(d, 0);
  assert.deepEqual([await state(p), addresses(far.d)], ["off", [other]]);
  // The others hear it when they are back, though the app was closed meanwhile, and once.
  await near.mend();
  await far.wire.mend();
  far.wire.seen.length = near.seen.length = 0;
  await again(p);
  await there(far.d, 0);
  await sleep(300);
  assert.deepEqual([near.seen, far.wire.seen].map((all) => all.filter((x) => x === "/api/push").length), [1, 1]);
  await p.do("retry", { on: home });
  await sleep(300);
  assert.equal(near.seen.filter((x) => x === "/api/push").length, 1, "a phone that has them off asks for nothing");

  // On again, and off while the address for Cloud is on its way. The computer's answer from home comes last of all.
  w.wire.hold();
  await p.do("turn on");
  await there(d, 1);
  await until(() => w.wire.held, "the question through Cloud");
  w.wire.release();
  w.wire.hold();
  await until(() => w.wire.held, "the address through Cloud");
  Object.assign(near, { which: only(1), lose: "time" });
  await p.do("turn off");
  await there(d, 0);
  const came = () => d.logText().split("notifications on for a phone").length, before = came();
  w.wire.release();
  await until(() => came() > before, "that address to arrive");
  await there(d, 0);
  near.speak();
  await sleep(500);
  assert.deepEqual([await state(p), addresses(d)], ["off", []]);
});

test("whatever is lost on the way, or changes meanwhile, a computer ends up with what is wanted", { skip }, async (t) => {
  const w = await World.start(t, { config: CONFIG, open: false }), p = await phone();
  await w.phone("iPhone", p);
  // The answer to the address is lost. The computer has it, and this phone knows its mark.
  Object.assign(w.wire, { which: only(2), lose: "answer" });
  await p.do("turn on");
  const [one] = await there(w.d), { mark } = await inside(one);
  w.wire.cut();
  await until(async () => (await p.computer()).state !== "live", "the phone to notice", 15e3);
  assert.equal(await p.do("shows", { mark }), true);
  await w.wire.mend();
  await p.do("retry");
  const [two] = await until(() => addresses(w.d)[0]?.address !== one.address && addresses(w.d), "one that it is sure of", 15e3);
  assert.equal((await inside(two)).mark, mark);
  await same(w.d, [two]);
  // Off while the computer is asked what it has, and while it gets an address.
  for (const n of [1, 2]) {
    await p.do("turn off");
    await there(w.d, 0);
    w.wire.which = only(n);
    w.wire.hold();
    await p.do("turn on");
    await until(() => w.wire.held, "it to be on its way");
    await p.do("turn off");
    w.wire.release();
    await sleep(500);
    assert.deepEqual(addresses(w.d), [], `off, ${n}`);
  }
  // Off and on again, before the computer has heard of the first.
  await p.do("turn on");
  await there(w.d);
  w.wire.which = only(1);
  w.wire.hold();
  await p.do("turn off");
  await until(() => w.wire.held, "it to be on its way");
  await p.do("turn on");
  w.wire.release();
  await until(() => addresses(w.d).length, "the address");
  await sleep(500);
  const [last] = await there(w.d);
  assert.equal(await p.do("shows", { mark: (await inside(last)).mark }), false, "a mark that this phone knows, from a computer that is connected");
  await w.wire.cut();
  await until(async () => (await p.computer()).state !== "live", "the phone to notice", 15e3);
  assert.equal(await p.do("shows", { mark: (await inside(last)).mark }), true);
});

test("one request gets lost: the app says which computer can't ring, and tries again with a test or the next connection", { skip }, async (t) => {
  const w = await World.start(t, { config: { ...CONFIG, ...named("desk") }, open: false }), p = await phone(), no = (name) => `${name} didn't take it. The app tries again with the next connection.`;
  await w.phone("iPhone", p);
  for (const n of [1, 2]) {
    for (const next of ["retry", "test"]) {
      Object.assign(w.wire, { which: only(n), lose: "request" });
      await p.do("turn on");
      await says(p, [no("desk")]);
      assert.deepEqual(addresses(w.d), []);
      await p.do(next);
      await there(w.d);
      await says(p, []);
      await p.do("turn off");
      await there(w.d, 0);
    }
  }
  // One that can't, however often it is asked: a test says the same.
  const q = await phone();
  await taken(q, t, { on: (url) => (url === "/api/push" ? { status: 500, body: { error: "Something went wrong there." } } : null) });
  await q.do("turn on");
  await says(q, [no("Somebody")]);
  await q.do("test");
  assert.deepEqual(await q.toasts(), [["Couldn't send it", no("Somebody")]]);
  await w.phone("iPhone", q);
  await there(w.d);
  await q.do("test");
  assert.deepEqual((await q.toasts()).slice(1), [["desk couldn't send it", "Your computer couldn't reach your phone's notification service."], ["Somebody couldn't send it", no("Somebody")]]);
});

test("a computer that isn't connected gets to know later, and one that is too old says so", { skip }, async (t) => {
  const w = await World.start(t, { config: { ...CONFIG, ...named("desk") }, open: false }), old = await World.start(t, { config: named("attic"), open: false }), p = await phone();
  await w.phone("iPhone", p);
  await old.phone("iPhone", p);
  w.wire.cut();
  await until(async () => (await p.computers()).some((c) => c.state !== "live"), "one to be away", 15e3);
  await p.do("turn on");
  await says(p, ["attic needs a newer slash-rc for this.", "desk gets to know once it's connected."]);
  await w.wire.mend();
  await p.do("retry", { on: (await p.computers()).find((c) => c.name === "desk").on });
  await says(p, ["attic needs a newer slash-rc for this."]);
  await there(w.d);
  // Off: there is nothing to take back from the old one.
  old.wire.seen.length = 0;
  await p.do("turn off");
  await there(w.d, 0);
  await sleep(200);
  assert.deepEqual(old.wire.seen.filter((x) => x === "/api/push"), []);
  await p.do("turn on");
  // With an update it can.
  old.d.config.notify = { service: HOST };
  await old.d.kill();
  await old.d.up();
  await says(p, []);
  await there(old.d);
});

test("a computer whose disk is full: the app says so if that one can't ring, takes nothing for done, and tries again with the next connection", { skip }, async (t) => {
  const w = await World.start(t, { config: { ...CONFIG, ...named("desk") }, open: false }), { d } = w, p = await phone(), file = path.join(d.dir, "push.json");
  const tries = () => d.logText().split("couldn't be written down").length;
  let before = 0;
  const full = () => { before = tries(); fs.mkdirSync(`${file}.${d.child.pid}.tmp`); }, room = () => fs.rmdirSync(`${file}.${d.child.pid}.tmp`);
  const tried = async (lines) => { await until(() => tries() > before, "the computer to have tried"); await sleep(300); assert.deepEqual((await p.do("bell")).lines, lines); };
  const next = async () => { await p.do("retry"); await p.live(); }, NO = ["desk couldn't write this down. Its disk may be full."];
  await w.phone("iPhone", p);
  full(); // no key can be made
  await p.do("turn on");
  await tried(NO);
  assert.deepEqual([await state(p), addresses(d)], ["on", []]);
  room();
  await next();
  const [one] = await there(d), { mark } = await inside(one);
  await sleep(300);
  assert.deepEqual((await p.do("bell")).lines, []);
  // An address is a week old, and the new one can't be kept: the computer goes on with the old one.
  full();
  await p.do("ios", { days: 7.1 });
  await again(p);
  await tried([]);
  assert.deepEqual(addresses(d), [one]);
  room();
  await next();
  const [two] = await until(() => addresses(d)[0]?.address !== one.address && addresses(d), "the new one", 15e3);
  assert.equal((await inside(two)).mark, mark);
  // It has lost the address, and can't keep another one.
  await d.kill();
  fs.writeFileSync(file, JSON.stringify({ ...pushes(d), phones: {} }));
  await d.up();
  full();
  await next();
  await tried(NO);
  room();
  await next();
  const [three] = await there(d);
  // They are off there, but that isn't written down, and slash-rc would have them back after a restart. So the phone says it again.
  full();
  await p.do("turn off");
  await tried([]);
  assert.deepEqual([await state(p), addresses(d)], ["off", [three]]);
  room();
  await d.kill();
  await d.up();
  await next();
  await there(d, 0);
  await sleep(300);
  await d.kill();
  await until(async () => (await p.computer()).state !== "live", "the phone to notice", 15e3);
  await p.do("turn on");
  assert.deepEqual((await p.do("bell")).lines, ["desk gets to know once it's connected."], "what stood in the way before doesn't any more");
});

test("without permission nothing is left at a computer, and with it they come back by themselves", { skip }, async (t) => {
  const w = await World.start(t, { config: CONFIG, open: false }), p = await phone({ answers: false });
  await w.phone("iPhone", p);
  await p.do("ios");
  await p.do("turn on");
  assert.deepEqual([(await p.do("bell")).words, addresses(w.d), await p.do("ios")], ["Blocked. Allow notifications for slash-rc in this iPhone's Settings, then come back.", [], ["ask"]]);
  // They are allowed there, and the app comes back.
  const back = (allows) => away(p, () => p.do("ios", { allows }));
  await back(true);
  await there(w.d);
  assert.deepEqual([await state(p), await p.do("ios")], ["on", ["clear", "register"]], "without another tap");
  await back(false);
  await there(w.d, 0);
  assert.deepEqual([await state(p), await p.do("ios")], ["denied", ["clear", "unregister"]]);
  await back(false);
  assert.deepEqual(await p.do("ios"), ["clear"], "once");
  await back(true);
  await there(w.d);
  await p.do("turn off");
  await there(w.d, 0);
  // The app can have been closed right after it had told iOS to begin. So a start that doesn't find them on ends them there.
  await p.do("ios", { allows: false });
  await again(p);
  assert.deepEqual([await state(p), (await p.do("ios")).filter((x) => x !== "clear")], ["denied", ["unregister"]]);
});

test("Apple gives no address: they stay off, and the app says why", { skip }, async (t) => {
  const w = await World.start(t, { config: CONFIG, open: false }), p = await phone({ refusal: "No valid entitlement." });
  await w.phone("iPhone", p);
  await p.do("ios");
  await p.do("turn on");
  assert.deepEqual([await toast(p, /Couldn't change/), await state(p), addresses(w.d)], [["Couldn't change notifications", "Apple gave this iPhone no address for them. iOS says: No valid entitlement."], "off", []]);
  assert.deepEqual(await p.do("ios"), ["ask", "register", "unregister"], "off is quiet: a computer may still have an address from before");
  // Turned on earlier, and nobody could be reached at this start: the computer has an address that may still be good. The next time tries again.
  await p.do("ios", { refusal: "" });
  await p.do("turn on");
  const was = await there(w.d);
  await p.do("ios", { token: "" });
  await again(p);
  await same(w.d, was);
  assert.equal(await state(p), "on");
  await p.do("ios", { token: token() });
  await p.do("visible", { visible: true });
  await until(() => addresses(w.d)[0]?.address !== was[0].address, "the new address");
  for (const n of [15, 101]) {
    await p.do("turn off");
    await there(w.d, 0);
    await p.do("ios", { token: token(n) });
    const on = p.do("turn on");
    await sleep(200);
    assert.deepEqual([await state(p), (await p.do("bell")).busy], ["off", true], "while it waits");
    await on;
    assert.ok((await p.toasts()).some((x) => x[1] === "This iPhone couldn't reach Apple. Try again when it is online."));
    assert.deepEqual([await state(p), addresses(w.d)], ["off", []], `${n} bytes are no address`);
  }
  // Apple may give the same address again, and it counts: this computer has heard that they were off.
  const mine = token();
  await p.do("ios", { token: mine });
  await p.do("turn on");
  const [first] = await there(w.d);
  await p.do("turn off");
  await there(w.d, 0);
  await p.do("turn on");
  const [second] = await there(w.d);
  assert.deepEqual([(await inside(second)).phone, second.address === first.address], [mine, false]);
  // Somebody resets this iPhone's settings, so iOS asks anew. A try that fails then leaves them off, too.
  await p.do("ios", { allows: "not asked", token: "" });
  await p.do("visible", { visible: true });
  await there(w.d, 0);
  assert.equal(await state(p), "off");
  await p.do("toasts");
  await p.do("turn on");
  assert.deepEqual([(await toast(p, /Couldn't change/))[1], await state(p), addresses(w.d)], ["This iPhone couldn't reach Apple. Try again when it is online.", "off", []]);
});

test("a test goes to every computer that is connected, once, and what stands in its way is said", { skip }, async (t) => {
  const w = await World.start(t, { config: { ...CONFIG, ...named("desk") }, open: false }), p = await phone();
  await w.phone("iPhone", p);
  await p.do("turn on");
  await p.do("test"); // at once: it waits until the address is there
  assert.deepEqual(await toast(p, /Couldn't send/), ["Couldn't send it", "Your computer couldn't reach your phone's notification service."]);
  await p.do("test");
  assert.ok(await toast(p, /A few seconds ago|a few seconds ago/));
  w.wire.cut();
  await until(async () => (await p.computer()).state !== "live", "the computer to be away", 15e3);
  await p.do("test");
  assert.ok(await toast(p, /None of the computers that could is connected/));

  // An address that has ended is made anew, with whatever Apple says now, and tried once more.
  const q = await phone(), key = pushes(w.d).vapid.publicKey, posts = [];
  let has = false, dead = 1;
  await taken(q, t, { on(url, b) {
    if (url !== "/api/push") return;
    if (b.test) { posts.push("test"); if (dead-- > 0) { has = false; return { status: 410, body: { code: "gone", error: "This phone's notifications have ended. Turn them on again." } }; } return; }
    if (b.endpoint) { posts.push(b); has = true; return { body: { on: true } }; }
    return { body: { key, on: has } };
  } });
  await q.do("turn on");
  await until(() => has, "the address");
  await until(async () => !(await q.do("bell")).busy, "it to be on");
  const next = token();
  await q.do("ios", { token: next });
  posts.length = 0;
  await q.do("test");
  assert.deepEqual(await toast(q, /Sent/), ["Sent", "It should show on this iPhone in a few seconds."]);
  assert.deepEqual([posts[0], posts.at(-1), posts.filter((x) => x === "test").length], ["test", "test", 2]);
  const sent = posts.filter((x) => x.endpoint);
  assert.equal((await inside({ address: sent.at(-1).endpoint })).phone, next);
  assert.deepEqual([...new Set(sent.flatMap(Object.keys))].sort(), ["endpoint", "phone", "stream"], "and nothing else is told");
  dead = 2;
  await q.do("test");
  assert.deepEqual(await toast(q, /Couldn't send/), ["Couldn't send it", "This phone's notifications have ended. Turn them on again."]);
});

test("turned off while a test is on its way, or not allowed any more: nothing more comes of it", { skip }, async (t) => {
  const w = await World.start(t, { config: CONFIG, open: false }), p = await phone(), q = await phone(), asked = [];
  await w.phone("iPhone", q); // for the key of a computer
  await q.do("turn on");
  await there(w.d);
  const key = pushes(w.d).vapid.publicKey;
  let has = false, answer;
  await taken(p, t, { async on(url, b) {
    if (url !== "/api/push") return;
    asked.push(b.test ? "test" : b.endpoint ? "on" : b.phone ? "off" : "how is it");
    if (b.test) { await new Promise((r) => { answer = r; }); return { status: 410, body: { code: "gone", error: "This phone's notifications have ended. Turn them on again." } }; }
    if (b.phone) has = !!b.endpoint;
    return { body: { key, on: has } };
  } });
  for (const [how, now] of [[() => p.do("turn off"), "off"], [() => away(p, () => p.do("ios", { allows: false })), "denied"]]) {
    await p.do("turn on");
    await until(() => has, "the address");
    answer = null;
    const over = p.do("test");
    await until(() => answer, "the test to be on its way");
    assert.equal((await p.do("bell")).busy, true);
    await p.do("ios");
    await how();
    await until(() => !has, "the computer to know");
    assert.deepEqual([await state(p), (await p.do("bell")).busy, (await p.do("ios")).filter((x) => x !== "clear")], [now, false, ["unregister"]]);
    asked.length = 0;
    answer(); // that address has ended, so there would be a new one, and another try
    await over;
    await sleep(200);
    assert.deepEqual([asked, await p.do("ios"), await p.toasts()], [[], [], []]);
  }
});

test("a tap opens what has waited longest at that computer", { skip }, async (t) => {
  const w = await World.start(t, { config: { ...CONFIG, ...named("desk") }, open: false }), far = await World.start(t, { config: { ...CONFIG, ...named("laptop") }, open: false }), p = await phone();
  await w.phone("iPhone", p);
  const desk = p.on, second = await w.session("borealis");
  const { on: laptop } = await p.pair(await far.code());
  await p.live(laptop);
  await p.do("turn on");
  const mark = async (d) => (await inside((await there(d))[0])).mark, [here, there2] = [await mark(w.d), await mark(far.d)];
  const wait = (n) => until(async () => (await p.do("list")).rows.filter((r) => r.calls).length === n, `${n} that wait`);

  // On the screen is something else. Of two that wait, the one that has waited longer.
  await p.open("atlas", laptop);
  const first = second.ask("Bash", { command: "npm test" });
  await sleep(50);
  const next = w.s.ask("Bash", { command: "git push" });
  far.s.ask("Bash", { command: "npm publish" });
  await wait(3);
  await p.do("tap", { mark: here });
  await leads(p, "borealis", "the first that waits there");
  // What is open stays if it waits itself.
  await p.open("atlas", desk);
  await p.do("tap", { mark: here });
  await sleep(500);
  assert.equal((await p.card()).gist, "git push");
  // Another computer rang: what waits there, though this one does, too.
  await p.do("tap", { mark: there2 });
  await until(async () => (await p.screen())?.cards[0]?.gist === "npm publish", "the other computer's");
  // Unknown: the list.
  await p.do("tap", { mark: "AAAAAAAAAAA" });
  await until(async () => (await place(p)) === null, "the list");

  // The tap opens the app: it waits for the keys, and for the computer.
  await p.do("start");
  await p.do("tap", { mark: here });
  await leads(p, "borealis", "after a cold start");
  first.cancel();
  next.cancel();
  await wait(1);

  // Until the computer has said how things stand, a person can go somewhere else, and stays there then. So does one who writes or chooses a picture.
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rc-test-")), "screen.png");
  fs.writeFileSync(file, png(40, 30));
  for (const [how, what] of [[() => p.open("atlas", desk), "it isn't pulled back"], [() => p.do("type", { text: "Use the staging server" }), "nor from what is being written"], [() => p.do("attach", { files: [file] }), "nor from a picture"]]) {
    await away(p);
    await p.do("tap", { mark: here });
    await how();
    const late = second.ask("Bash", { command: "npm test" });
    await wait(2);
    await sleep(500);
    assert.equal(await place(p), "atlas", what);
    late.cancel();
    await wait(1);
  }
  // And what was in the box before the tap stays there.
  const last = second.ask("Bash", { command: "npm test" });
  await p.do("tap", { mark: here });
  await leads(p, "borealis", "with something in the other box");
  await p.open("atlas", desk);
  const { draft, pictures } = await p.screen();
  assert.deepEqual([draft, pictures.length], ["Use the staging server", 1]);
  last.cancel();
});

test("a tap goes by what the computer says from then on, not by what the phone knew before it was put away", { skip }, async (t) => {
  const w = await World.start(t, { config: CONFIG, open: false }), p = await phone(), waits = async () => (await p.do("list")).rows.filter((r) => r.calls).map((r) => r.session);
  await w.phone("iPhone", p);
  const other = await w.session("borealis");
  await p.do("turn on");
  const { mark } = await inside((await there(w.d))[0]);
  for (const how of ["away", "late"]) { // whether there is no connection when it is tapped, or an old one that everything comes over late
    const ask = w.s.ask("Bash", { command: "npm test" });
    await until(async () => (await waits()).join() === "atlas", "one that waits");
    // While the phone hears nothing, that is answered at the computer, and another session needs somebody.
    if (how === "away") w.wire.cut(); else w.wire.hush();
    ask.cancel();
    const next = other.ask("Bash", { command: "git push" });
    await sleep(100);
    await p.do("tap", { mark });
    if (how === "away") {
      await sleep(300);
      assert.deepEqual([await waits(), await place(p)], [["atlas"], null], "as far as this phone knows");
      await w.wire.mend();
      await p.do("retry");
    }
    await leads(p, "borealis", "the one that waits now");
    w.wire.swallow();
    next.cancel();
    await until(async () => !(await waits()).length, "nothing to wait");
    await p.do("open", { on: p.on });
  }
});

test("if nothing waits, a tap opens what was finished last while the app was away", { skip }, async (t) => {
  const w = await World.start(t, { cloud: true, config: CONFIG, open: false }), { d } = w, near = await wire(d.port), p = await phone();
  t.after(() => near.close());
  const [borealis, cedar, dune] = await Promise.all(["borealis", "cedar", "dune"].map((sid) => w.session(sid, { scope: "lan" })));
  await d.call("POST", "/local/session/on", { sid: "atlas", scope: "lan" });
  await p.pair((await d.call("POST", "/local/pair", {})).pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${near.port}`));
  await p.live();
  await p.do("turn on");
  const { mark } = await inside((await there(d))[0]);
  await w.phone("iPhone", p);
  await there(d, 2);
  await p.open("atlas");
  await finish(cedar);
  await sleep(50);
  await away(p, async () => {
    await finish(w.s);
    await finish(borealis);
    await dune.event("prompt", { at: Date.now() }); // that one is still at it
  });
  // Through Cloud that computer shares less, and this time the phone hears that first.
  near.which = /\/stream$/;
  near.hold();
  await p.do("tap", { mark });
  await until(() => near.held, "it to be asked at home");
  await sleep(500);
  near.release();
  await leads(p, "borealis", "the one that is done");
  // One that was done just before: a computer rings some seconds after that.
  await finish(cedar);
  await away(p);
  await p.do("tap", { mark });
  await leads(p, "cedar", "the one that is done now");
  // The app was closed meanwhile.
  await finish(borealis);
  await p.do("start");
  await p.do("tap", { mark });
  await leads(p, "borealis", "after a cold start");
});

test("a tap leaves the session on the screen as it is if that is the one that waits, also if it is open through Cloud and home is there again", { skip }, async (t) => {
  const w = await World.start(t, { away: true, open: false, config: { ...CONFIG, ...named("desk") } }), p = await phone();
  await w.phone("iPhone", p);
  await p.do("turn on");
  const { mark } = await inside((await there(w.d))[0]);
  await p.do("use away", { on: p.on });
  const { on: far } = await until(async () => (await p.computers()).find((c) => c.way === "cloud" && c.state === "live"), "the way through Cloud", 15e3);
  await p.open("atlas");
  w.wire.cut();
  await p.do("out", { out: true });
  const { one } = await p.sees((x) => x.on === far && x.ready && x, "it to go on there");
  await w.wire.mend();
  await p.do("out", { out: false });
  await p.do("retry", { on: p.on });
  await p.live();
  w.s.ask("Bash", { command: "npm test" });
  await p.card();
  await p.do("tap", { mark });
  await sleep(1500);
  const now = await p.sees((x) => x.ready && x, "both to have answered");
  assert.deepEqual([now.on, now.one, now.cards.length], [far, one, 1]);
});

test("what was finished long before the app was put away, or before the notification came, isn't what it was about", { skip }, async (t) => {
  const p = await phone(), key = Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString("base64url");
  let has = null;
  await taken(p, t, { session: { lastActivity: Date.now() - 600e3 }, on: (url, b) => { if (b.endpoint) has = b.endpoint; return url === "/api/push" ? { body: { key, on: !!has } } : null; } });
  await p.do("turn on");
  const { mark } = await inside({ address: await until(() => has, "the address") });
  await p.do("open", { on: p.on });
  await p.do("tap", { mark, ago: 60 });
  await sleep(500);
  assert.equal(await place(p), null);
  await p.do("tap", { mark, ago: 590 });
  await leads(p, "s", "what was finished shortly before");
  await p.do("open", { on: p.on });
  await away(p);
  await p.do("tap", { mark, ago: 590 });
  await sleep(500);
  assert.equal(await place(p), null, "it was open since then");
});

test("one that comes while the app is open shows only if this phone can't know it yet", { skip }, async (t) => {
  const w = await World.start(t, { config: { ...CONFIG, ...named("desk") }, open: false }), p = await phone();
  await w.phone("iPhone", p);
  await p.do("turn on");
  const { mark } = await inside((await there(w.d))[0]), shows = (m = mark) => p.do("shows", { mark: m });
  assert.deepEqual([await shows(), await shows("AAAAAAAAAAA")], [false, false], "it is connected, and nobody knows the other");
  await p.do("test");
  assert.equal(await shows(), true, "a test");
  await again(p);
  assert.equal(await shows(), false);
  w.wire.cut();
  await until(async () => (await p.computer())?.state !== "live", "the computer to be away", 15e3);
  assert.equal(await shows(), true);

  // One that can't be told that it was unpaired can go on ringing, and the app says for how long.
  const [{ on }] = await p.computers();
  await p.do("unpair", { on });
  const RINGS = /then unpair and its id\. Until then it can still ring this iPhone while notifications are on, for 45 days at most\.$/;
  assert.match((await toast(p, /Unpaired here only/))[1], RINGS);
  assert.equal(await shows(), false);
  // The same while they are off, if it hasn't heard of that.
  await w.wire.mend();
  await w.phone("iPhone", p);
  await there(w.d, 2);
  w.wire.cut();
  await until(async () => (await p.computers()).every((c) => c.state !== "live"), "the computer to be away again", 15e3);
  await p.do("turn off");
  await until(async () => !(await p.toasts()).length, "the first one to go", 12e3);
  await p.do("unpair", { on: (await p.computers())[0].on });
  assert.match((await toast(p, /Unpaired here only/))[1], RINGS);
});

test("a goodbye takes the mark along, and without notifications nobody speaks of ringing", { skip }, async (t) => {
  const w = await World.start(t, { config: CONFIG, open: false });
  let p;
  for (const late of [true, false]) { // whether the answer to the address comes only after it
    p = await phone();
    await w.phone("iPhone", p);
    if (late) Object.assign(w.wire, { which: only(2), lose: "time" });
    await p.do("turn on");
    const { mark } = await inside((await there(w.d))[0]);
    const { devices } = await w.d.call("GET", "/local/status");
    await w.d.call("POST", "/local/revoke", { id: devices.at(-1).id });
    await until(async () => (await p.computer()).state === "unpaired", "it to be told");
    w.wire.speak();
    await sleep(300);
    assert.deepEqual([addresses(w.d), await p.do("shows", { mark }), (await p.do("bell")).lines], [[], false, []]);
  }
  await p.do("turn off");
  await w.phone("iPhone", p);
  await w.d.kill();
  await until(async () => (await p.computers()).every((c) => c.state !== "live"), "the phone to notice", 15e3);
  for (const { on } of await p.computers()) await p.do("unpair", { on });
  assert.match((await toast(p, /Unpaired here only/))[1], /then unpair and its id\.$/);
});

test("an app that was built without a push service has none of it", { skip }, async () => {
  const p = new Phone();
  await assert.rejects(p.do("bell"), (e) => e.code === "bell");
});

test("a tap on “Someone shared a session with you.” opens the latest one, and on a suggestion the session where it has waited longest", { skip }, async (t) => {
  const w = await Neighbours.meet(t, "studio"), { ada, bob } = w;
  await w.comes();
  await w.work();
  await w.own((all) => all.some((x) => x.id === "work"), "the session");
  for (const [p, on] of [[ada, w.on], [bob, (await bob.computers())[0].on]]) {
    await p.do("rings", { on, mark: "AAAAAAAAAAA" }); // an app that has no push service: its mark is put there by hand
    await p.do("start", w.net);
    await p.live(on);
  }
  const ATTENTION = "A session needs your attention.", SHARED = "Someone shared a session with you.", SUGGESTED = "Someone suggested something for a session.", tap = (p, says) => p.do("tap", { mark: "AAAAAAAAAAA", says });
  await w.share("work");
  await sleep(20);
  await w.share("atlas");
  await w.shared((all) => all.length === 2);
  await tap(bob, SHARED);
  await leads(bob, "atlas", "the latest that is shared");
  // Somebody else's computer rings with what it likes, and a tap leads to what is shared.
  const from = (await bob.computers())[0].on;
  await bob.open("work", from);
  await tap(bob, ATTENTION);
  await leads(bob, "atlas", "the latest again");
  w.at = (await bob.computers())[0].on;
  await bob.open("work", w.at);
  await bob.do("send", { text: "First" });
  await bob.sees((x) => x.suggestions[0]?.state === "open", "it to be open");
  await bob.open("atlas", w.at);
  await bob.do("send", { text: "Second" });
  await bob.sees((x) => x.suggestions[0]?.state === "open", "that, too");
  await tap(ada, SUGGESTED);
  await leads(ada, "work", "where it has waited longest");
  await ada.do("dismiss", { text: "First" });
  await tap(ada, SUGGESTED);
  await leads(ada, "atlas", "the other one");
  await ada.do("dismiss", { text: "Second" });
  await tap(ada, SUGGESTED);
  await until(async () => (await place(ada)) === null, "the list, once nothing is open");
});

test("where this phone is a guest it leaves an address that is good for one sentence, also in place of one from an app of before that", { skip }, async (t) => {
  const w = await Ringing.meet(t, "studio"), { bob, d } = w, mine = token(), line = SERVICE.line;
  await w.comes();
  await bob.do("ios", { host: HOST, key: line, token: mine });
  const start = async () => { await bob.do("start", w.net); await until(async () => (await bob.computers())[0]?.state === "live", "bob's phone to be back", 15e3); };
  await start();
  await bob.do("turn on");
  const [one] = await there(d), is = await inside(one);
  assert.deepEqual([kind(one.address), is.phone, is.whose], ["2", mine, signs(d)]);
  await start();
  await same(d, [one]);
  // As the app from before kept it, a moment ago: with nothing about the kind in what it was made of.
  const [entry] = (await bob.computers()).map((c) => c.on), kept = await bob.do("keeps", { entry }), { publicKey } = pushes(d).vapid;
  const old = createHash("sha256").update(`${HOST} ${line} ${publicKey} ${mine} false`).digest("base64url");
  assert.notEqual(kept.ring.made, old);
  await bob.do("keeps", { entry, instead: { ...kept, ring: { ...kept.ring, made: old } } });
  await start();
  const [two] = await until(() => addresses(d)[0]?.address !== one.address && addresses(d), "another one, without waiting for a week");
  assert.deepEqual([kind(two.address), (await inside(two)).mark, two.phone], ["2", is.mark, one.phone]);
});
