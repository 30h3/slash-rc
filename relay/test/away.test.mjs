// "Use it away from home": slash-rc's iPhone app asks its computer at home, by one tap, to be let in through Cloud as well. A real daemon, a real
// relay, and the app's half of it played by the web app's own link code.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { Daemon, Phone, ROOT, sleep, until } from "../../test/support/daemon.mjs";
import { base, find, run } from "../../test/support/hook.mjs";
import { Tool } from "../../test/support/tool.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { PUBLIC } from "../../lib/cloud/public.mjs";
import { signInvite } from "../src/admission.mjs";
import { ORIGIN, Rig } from "./support.mjs";

const APP = `${ORIGIN}/`, LINES = [user(1, "Hello"), say(2, "m2", "Hi there.")];
let rig, d, net, phones;
test.beforeEach(async () => {
  rig = await Rig.start();
  net = { relay: rig.url, WebSocket, origin: ORIGIN };
  d = await Daemon.start({ cloud: { relay: rig.url, app: APP } });
  phones = [];
});
test.afterEach(async () => {
  for (const p of phones) p.close();
  await d?.stop();
  await rig?.stop();
});

const scan = () => { const p = Phone.cloud(net); phones.push(p); return p; };
const status = () => d.call("GET", "/local/status");
const kept = (file) => JSON.parse(fs.readFileSync(path.join(d.dir, file), "utf8"));
const entries = () => Object.values(fs.existsSync(path.join(d.dir, "cloud.json")) ? kept("cloud.json").relays : {}).flatMap((r) => r.phones);
const refused = (promise) => promise.then(() => "done", (e) => `${e.status} ${e.code}`);
const why = (p) => p.link.status.detail;

// A relay that swallows what the phone that is being let in says after the computer has written it down.
function holdLastWord(forward) {
  let its;
  return function (c, data) {
    if (c.role === "pair" && entries().length) its ??= c;
    return c === its ? undefined : forward.call(this, c, data);
  };
}

// The phone's second way in, from the code that the tap gives it.
async function away(p, body) {
  const { code } = await p.tap(body), q = scan();
  await q.pair(code, "The name it says itself");
  await until(() => p.cloud.mine, "the computer to have let it in");
  await q.connect();
  return q;
}

test("one tap at home, and the phone follows and steers its sessions from away: nobody sees a code or types a number", async () => {
  const s = await d.session("atlas", { lines: LINES }), p = await d.iphone();
  assert.deepEqual(p.cloud, { on: false, mine: false, state: "off", text: "Your computer connects to slash-rc Cloud as soon as a session is shared." });
  assert.equal(rig.relay.conns.size, 0, "nothing connects before that");

  const { code, expires, ...more } = await p.tap();
  assert.ok(code.startsWith(`${APP}#c=1.`) && expires > Date.now() + 170e3 && expires <= Date.now() + 180e3, "good for three minutes");
  assert.deepEqual(more, {});
  assert.deepEqual([p.cloud.on, p.cloud.mine, entries()], [false, false, []], "nothing is on yet");
  assert.match((await d.call("POST", "/local/confirm", { code: "123456" })).message, /Nobody is waiting/);
  const q = scan();
  await q.pair(code, "The name it says itself");
  await until(() => p.cloud.on && p.cloud.mine && p.cloud.state === "on", "the phone at home to hear");
  assert.equal(p.cloud.text, "Your computer is connected to slash-rc Cloud.");
  await q.connect();
  assert.deepEqual([[...q.sessions.keys()], q.cloud], [["atlas"], p.cloud]);

  await q.open("atlas");
  const c = s.courier();
  await q.send("From the train");
  await until(() => c.got.length, "the message");
  const { answer } = s.ask("Bash", { command: "npm test" });
  await q.answer(await until(() => q.asks()[0], "the prompt"), { decision: "allow" });
  assert.deepEqual((await answer).decision, { behavior: "allow" });
  c.running = false;

  // It is one phone, by the name it has at home. Who has it there is written down with it, and what gave it its keys nowhere.
  const st = await status(), { id, from, name } = entries()[0], secret = code.split(".").at(-1);
  assert.deepEqual(st.devices.map((x) => [x.id, x.name, x.via, typeof x.away]), [[p.link.id, "Ada's iPhone", "lan", "string"]]);
  assert.deepEqual([id, from, name, st.phones, st.pairing, st.sessions[0].away], [q.link.id, p.link.id, "Ada's iPhone", 1, null, true]);
  for (const f of fs.readdirSync(d.dir, { recursive: true, withFileTypes: true })) if (f.isFile()) assert.ok(!fs.readFileSync(path.join(f.parentPath, f.name), "utf8").includes(secret), `${f.name} has the code`);
  assert.ok(!JSON.stringify(st).includes(secret));

  // It works once. Whoever comes with it later finds nobody waiting.
  await assert.rejects(scan().pair(code), (e) => e.code === "away");

  await d.kill();
  await d.up();
  await until(() => p.link.live && q.link.live && q.sessions.has("atlas"), "both ways to come back after a restart", 20e3);
  assert.deepEqual([p.cloud.on, p.cloud.mine], [true, true]);
});

test("a session is there both ways from the moment it's shared, and Cloud can be turned off for one of them; nobody else in Cloud sees more than before", async () => {
  const p = await d.iphone(), q = await away(p), colleague = await d.cloudPhone(net, "A colleague"), sees = (x) => [...x.sessions.keys()].sort().join(" ");
  phones.push(colleague);
  await d.session("one", { lines: LINES });
  await until(() => sees(p) === "one" && sees(q) === "one", "the first one");
  await d.session("two", { scope: "cloud", lines: LINES });
  await until(() => sees(q) === "one two" && sees(colleague) === "two", "one through Cloud");
  assert.equal(sees(p), "one", "which isn't shared at home");

  const off = (sid, scope) => d.call("POST", "/local/session/off", { sid, scope });
  await q.open("one");
  await off("one", "cloud");
  await until(() => sees(q) === "two", "it to go from away");
  assert.deepEqual([sees(p), kept("on/one.json").homeOnly, (await status()).sessions.find((s) => s.sid === "one").away], ["one", true, undefined]);
  await assert.rejects(q.send("Too late"), (e) => e.code === "gone");
  await d.kill();
  await d.up();
  await until(() => p.link.live && q.link.live, "both to come back", 20e3);
  assert.deepEqual([sees(p), sees(q)], ["one", "two"], "still so after a restart");
  await d.call("POST", "/local/session/on", { sid: "one", scope: "lan" });
  await until(() => sees(q) === "one two", "it to come back when somebody shares it again");
  await off("one");
  await until(() => sees(p) === "" && sees(q) === "two", "both to hear that it's over");
  assert.equal(sees(colleague), "two");
});

test("the tap counts from slash-rc's iPhone app, at home, on its open connection: from nobody and nowhere else", async () => {
  await d.session("atlas", { scope: "cloud", lines: LINES });
  await d.session("home", { lines: LINES });
  const web = await d.phone("A browser"), p = await d.iphone(), colleague = await d.cloudPhone(net, "A colleague"), { cloud: _, ...state } = await web.link.request("GET", "/api/state");
  phones.push(colleague);
  for (const x of [web, colleague]) assert.deepEqual([x.events.some((e) => e.e === "cloud" || "cloud" in Object(e.d)), await refused(x.tap()), await refused(x.link.request("POST", "/api/cloud", { on: false }))], [false, "403 app", "403 app"]);
  assert.equal(_, undefined, `a browser hears nothing of it: ${Object.keys(state)}`);
  // Nothing that a browser asks later makes it the app, nor does a User-Agent, which isn't sealed.
  assert.equal(await refused(web.link.request("POST", "/api/cloud", { on: true, app: "ios", id: p.link.id, from: p.link.id, via: "away", at: "home" })), "403 app");
  const { pairUrl } = await d.call("POST", "/local/pair", {}), liar = new Phone(`http://127.0.0.1:${d.port}`), real = globalThis.fetch;
  phones.push(liar);
  globalThis.fetch = (url, o) => real(url, { ...o, headers: { ...o.headers, "user-agent": "slash-rc (iOS 19.1)" } });
  try { await liar.link.pair(liar.link.readCode(pairUrl), { name: "A browser" }); } finally { globalThis.fetch = real; }
  await liar.connect();
  assert.equal(kept("devices.json").at(-1).ua, "slash-rc (iOS 19.1)");
  assert.equal(await refused(liar.tap()), "403 app");

  // Late, or on somebody else's connection.
  const { stream } = p.link;
  for (const other of [null, "gone", web.link.stream]) {
    p.link.stream = other;
    assert.equal(await refused(p.tap()), "409 late", String(other));
  }
  p.link.stream = stream;
  assert.equal(await refused(p.link.request("POST", "/api/cloud", {})), "400 on");
  assert.deepEqual(entries().map((x) => x.name), ["A colleague"]);

  // From away it can only be turned off.
  const q = await away(p);
  assert.equal(await refused(q.tap()), "403 network");

  // Not from this computer itself, where a command of the model's could have sent it, unless config.json names that and not only a network that it's in. By way of
  // a proxy there (allowFrom) a phone gets in, but doesn't count as one that is at home: no tap, and nobody pairs.
  const asks = async (config) => { await d.kill(); Object.assign(d.config, config); await d.up(); };
  await asks({ pairFrom: ["0.0.0.0/0"] });
  for (const ask of [p.tap(), d.iphone("Paired from here")]) await assert.rejects(ask, (e) => e.status === 403 && /^This is the computer that slash-rc runs on/.test(e.message));
  await asks({ allowFrom: ["127.0.0.1"] });
  await until(() => p.link.live, "the phone to come back", 20e3);
  assert.equal(await refused(p.tap()), "403 network");
  await assert.rejects(d.iphone("Paired from here"), (e) => e.status === 403 && e.code === "network");
  await asks({ pairFrom: ["127.0.0.1/32"], allowFrom: [] });
  await until(() => p.link.live, "the phone to come back", 20e3);
  assert.equal(await refused(p.tap()), "done");
  await d.iphone("Paired from here");
  assert.equal(kept("devices.json").at(-1).app, "ios");
});

test("a relay that doesn't take the computer: the phone hears why, and nothing is on", async (t) => {
  const p = await d.iphone(), nothing = async (what) => assert.deepEqual([await refused(p.tap()), p.cloud.on, entries()], [what, false, []]);
  rig.admit({ mode: "closed" });
  await until(() => rig.relay.admission.mode === "closed", "the relay to close");
  await nothing("409 pass");
  await assert.rejects(p.tap(), (e) => /^slash-rc Cloud isn't taking your computer: it needs a pass, or a new one\.$/.test(e.message));
  rig.admit({ mode: "open", maxRooms: 0 });
  await until(() => rig.relay.admission.mode === "open", "the relay to open, with no room");
  await nothing("409 full");
  await d.kill();
  d.config.cloud.relay = "ws://127.0.0.1:9/v1";
  await d.up();
  await until(() => p.link.live, "the phone to come back", 20e3);
  await nothing("409 offline");
  // A computer without a relay in its settings has none to offer until slash-rc's own service is open. From then on somebody has to sign in there first.
  await d.kill();
  d.config.cloud = {};
  await d.up();
  await until(() => p.link.live && (PUBLIC ? p.cloud?.on === false : p.cloud === null), "the phone to come back", 20e3);
  assert.equal(await refused(p.tap()), PUBLIC ? "409 pass" : "409 setup");
  assert.ok(t);
});

test("a pass that the phone brings is kept once the relay has taken the computer with it, and a bad one never replaces a good one", async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519"), pass = (more = {}) => signInvite(privateKey, { expires: Date.now() + 3600e3, ...more });
  await rig.stop();
  rig = await Rig.start({ admission: { mode: "invite", maxRooms: 5 }, inviteKey: publicKey.export({ format: "jwk" }).x });
  net.relay = rig.url;
  await d.stop();
  d = await Daemon.start({ cloud: { relay: rig.url, app: APP } });
  await d.session("atlas", { lines: LINES });
  const p = await d.iphone(), good = pass(), old = pass({ expires: Date.now() - 1000 }).invite, passes = () => Object.values(kept("cloud.json").passes || {});
  assert.equal(await refused(p.tap()), "409 pass");
  for (const bad of [old, "x", 7, "rc1.no.pass-at-all-really"]) assert.equal(await refused(p.tap({ pass: bad })), "409 pass", String(bad));
  assert.deepEqual([passes(), p.cloud.on], [[], false]);
  const q = await away(p, { pass: good.invite });
  assert.deepEqual(passes(), [good.invite]);
  assert.ok(!d.logText().includes(good.invite));

  // It outlives a restart. A bad one that comes along later is tried and dropped, without anybody being cut off for it.
  await d.kill();
  await d.up();
  await until(() => q.link.live && p.link.live, "both ways to come back", 20e3);
  assert.deepEqual(await p.tap({ have: q.link.id, pass: old }), { on: true });
  await rig.relay.stop(500);
  await until(() => !q.link.live, "the phone to notice");
  await rig.restart();
  await until(() => q.link.live, "it to come back", 20e3);
  assert.deepEqual(passes(), [good.invite]);

  // It is taken back at the relay: the phone at home hears that. A new one from there, and it goes on.
  const next = pass();
  rig.admit({ mode: "invite", maxRooms: 5, denyInvites: [good.id] });
  await rig.restart();
  await until(() => p.cloud.state === "refused", "the phone at home to hear", 20e3);
  assert.deepEqual(p.cloud, { on: true, mine: true, state: "refused", text: "slash-rc Cloud isn't taking your computer: it needs a pass, or a new one." });
  assert.deepEqual(await p.tap({ have: q.link.id, pass: next.invite }), { on: true });
  await until(() => p.cloud.state === "on", "the computer to be in again");
  assert.deepEqual(passes(), [next.invite]);
});

test("a phone's pass that another computer uses now doesn't keep this one's own invite from its turn", async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519"), pass = () => signInvite(privateKey, { expires: Date.now() + 3600e3, rooms: 1 }).invite, theirs = pass();
  await rig.stop();
  rig = await Rig.start({ admission: { mode: "invite", maxRooms: 5 }, inviteKey: publicKey.export({ format: "jwk" }).x });
  net.relay = rig.url;
  await d.stop();
  const cloud = { relay: rig.url, app: APP }, other = await Daemon.start({ cloud: { ...cloud, invite: theirs } });
  d = await Daemon.start({ cloud });
  try {
    await d.session("atlas", { lines: LINES });
    const p = await d.iphone();
    await away(p, { pass: theirs });
    await d.call("POST", "/local/session/off", { sid: "atlas" });
    await until(() => !rig.relay.rooms.size, "this computer to leave the relay", 12e3);
    await other.session("birch", { scope: "cloud" });
    await until(async () => (await other.call("GET", "/local/status")).cloud.state === "on", "the other one to be in with that pass");
    d.config.cloud = { ...cloud, invite: pass() }; // `slash-rc cloud invite …`, which starts it anew
    await d.kill();
    await d.up();
    await d.session("atlas", { lines: LINES });
    await until(async () => (await status()).cloud.state === "on", "this one to be in with its own");
  } finally {
    await other.stop();
  }
});

test("a tap that fails on its way leaves nothing on, and the next one works", async () => {
  await d.session("atlas", { lines: LINES });
  const p = await d.iphone(), inTheWay = path.join(d.dir, `cloud.json.${d.child.pid}.tmp`);
  // No room for this computer's own keys, and then none for the phone.
  fs.mkdirSync(inTheWay);
  assert.equal(await refused(p.tap()), "507 room");
  fs.rmdirSync(inTheWay);
  const { code } = await p.tap(), q = scan();
  fs.mkdirSync(inTheWay);
  const { forward } = rig.relay;
  let last = 0;
  rig.relay.forward = function (c, data) { if (c.role === "link") last++; return forward.call(this, c, data); };
  await assert.rejects(q.pair(code), (e) => e.code === "refused");
  assert.ok(last > 0);
  fs.rmdirSync(inTheWay);
  assert.deepEqual([p.cloud.on, entries(), (await status()).devices.length], [false, [], 1]);

  // The relay goes away after the phone has its code.
  const second = (await p.tap()).code;
  await rig.relay.stop(500);
  await assert.rejects(scan().pair(second), (e) => e.code === "network");
  await until(() => p.cloud.state === "down", "the computer to notice");
  assert.deepEqual([p.cloud, entries()], [{ on: false, mine: false, state: "down", text: "Your computer can't reach slash-rc Cloud right now. It keeps trying." }, []]);
  await rig.restart();
  await until(() => p.cloud.state === "on", "the computer to be back", 20e3);

  // The phone goes away when it has been let in and before it says that it has its keys: nobody has them, so nobody is let in. They are in the fourth thing that the
  // computer tells it, after its half of the handshake, and of the number in two steps. Cut off before those, a phone doesn't go on by itself.
  const third = (await p.tap()).code, r = scan(), told = new Map();
  let cut = false;
  rig.relay.forward = function (c, data) {
    if (c.role === "link") told.set(c, (told.get(c) || 0) + 1);
    if (told.get(c) !== 4) return forward.call(this, c, data);
    cut = true;
    return this.hangUp?.(c, 1001) ?? c.ws.terminate();
  };
  const lost = refused(r.pair(third));
  await until(() => cut && entries().length, "it to be let in");
  assert.deepEqual([p.cloud.on, p.cloud.mine], [false, false], "but it isn't in before it has its keys");
  rig.relay.forward = forward;
  await until(() => p.cloud.mine, "it to come back and finish", 20e3);
  assert.equal(await lost, "done");
  await r.connect();
  assert.ok(r.sessions.has("atlas"));
});

test("a second tap, two at once, two iPhones, a phone that lost its keys, and a code on the screen meanwhile", async () => {
  await d.session("atlas", { lines: LINES });
  const p = await d.iphone(), q = await away(p), [first] = entries();
  assert.deepEqual(await p.tap({ have: q.link.id }), { on: true }, "it is in already");
  assert.equal(q.link.live, true);

  // The app was deleted and is back, or the phone is a new one: it has the pairing at home and no other.
  q.close();
  const again = await away(p, { have: "somebody-elses" });
  assert.deepEqual(entries().map((x) => x.from), [p.link.id], "its earlier keys are gone");
  assert.notEqual(entries()[0].id, first.id);
  q.link.start();
  await until(() => q.link.tries > 1, "the old keys to be tried");
  assert.equal(q.link.live, false);

  // Each new code ends the one before. Whoever has that one hears so, at once if the two were asked for in the same moment, and else when they use it.
  const bob = await d.iphone("Bob's iPhone"), codes = await Promise.all([p.tap(), p.tap()].map((x) => x.then((r) => r.code, (e) => `${e.status} ${e.code}`))), good = codes.filter((c) => c.startsWith(APP));
  if (good.length < 2) assert.deepEqual(codes.filter((c) => !good.includes(c)), ["409 replaced"]);
  const tried = [];
  for (const code of good) { const one = scan(); tried.push([await refused(one.pair(code)), one]); }
  const [[, waits]] = tried.filter(([how]) => how === "done");
  assert.equal(tried.filter(([how]) => how === "done").length, 1, `one of them counts: ${tried.map(([how]) => how)}`);
  assert.deepEqual(await p.tap({ have: waits.link.id }), { on: true }, "and the phone hears that it's in");
  const bobs = await away(bob);
  assert.deepEqual(entries().map((x) => x.name).sort(), ["Ada's iPhone", "Bob's iPhone"]);
  assert.equal(await refused(p.tap({ have: bobs.link.id })), "done", "somebody else's id gets it a code, and not in");
  again.close();

  // A code that somebody has asked for at the computer stays; and one of those ends a tap's.
  const theirs = (await p.tap()).code, shown = await d.cloudCode();
  await assert.rejects(scan().pair(theirs), (e) => e.code === "away" || e.code === "refused");
  await assert.rejects(bob.tap(), (e) => e.code === "busy" && e.status === 409 && /Try again once somebody has used that, or in 10 minutes\.$/.test(e.message));
  const third = scan(), paired = third.pair(shown, "With a number");
  await until(() => third.number, "its number");
  assert.equal((await d.call("POST", "/local/confirm", { code: third.number }, { timeoutMs: 15e3 })).ok, true);
  await paired;
  assert.equal(entries().filter((x) => !x.from).length, 1);
});

test("as many phones as a relay takes: the next one hears so, and one that is among them can still tap again", async () => {
  await d.session("atlas", { lines: LINES });
  const p = await d.iphone(), q = await away(p), some = () => crypto.randomBytes(32).toString("base64url");
  await d.kill();
  const all = kept("cloud.json"), [{ phones: its }] = Object.values(all.relays);
  while (its.length < 8) its.push({ ...its[0], id: some().slice(0, 12), name: `Phone ${its.length}`, key: some(), route: some(), psk: some(), from: undefined });
  fs.writeFileSync(path.join(d.dir, "cloud.json"), JSON.stringify(all));
  await d.up();
  await until(() => p.link.live && q.link.live, "both ways to come back", 20e3);
  const bob = await d.iphone("Bob's iPhone");
  await assert.rejects(bob.tap(), (e) => e.status === 409 && e.code === "phones" && /^8 phones use your computer through Cloud already, .* Unpair one of them first\.$/.test(e.message));
  q.close();
  const again = await away(p);
  assert.deepEqual([entries().length, entries().filter((x) => x.from).map((x) => x.id), again.sessions.has("atlas")], [8, [again.link.id], true]);
});

test("the phone asks again before the computer has finished: it is in, and not started over", async () => {
  await d.session("atlas", { lines: LINES });
  const p = await d.iphone(), { code } = await p.tap(), q = scan(), { forward } = rig.relay;
  // Its last word, that it has its keys, doesn't get through. It knows its id by then.
  rig.relay.forward = holdLastWord(forward);
  await q.pair(code);
  assert.deepEqual([p.cloud.mine, entries().length], [false, 1]);
  await assert.rejects(scan().pair(code), (e) => e.code === "refused", "the code is that phone's, and nobody else gets in with it");
  assert.deepEqual(await p.tap({ have: q.link.id }), { on: true });
  await until(() => p.cloud.mine, "the phone at home to hear");
  rig.relay.forward = forward;
  await q.connect();
  assert.equal(entries()[0].id, q.link.id);
});

test("turned off while the phone is still being let in: it stays out, also if it has its keys already", async () => {
  await d.session("atlas", { lines: LINES });
  const p = await d.iphone(), off = () => p.link.request("POST", "/api/cloud", { on: false }), { forward } = rig.relay;
  const { code } = await p.tap();
  assert.deepEqual(await off(), { on: false });
  await assert.rejects(scan().pair(code), (e) => e.code === "away" || e.code === "refused");

  const second = (await p.tap()).code, q = scan();
  rig.relay.forward = holdLastWord(forward);
  await q.pair(second);
  assert.equal(entries().length, 1);
  assert.deepEqual([await off(), entries(), p.cloud.on, p.cloud.mine], [{ on: false }, [], false, false]);
  rig.relay.forward = forward;
  q.link.start();
  await until(() => q.link.tries > 1, "it to try");
  assert.deepEqual([q.link.live, p.link.live], [false, true]);
});

test("turned off, at home or from away: only that way ends, and what waits for the session goes on from home", async () => {
  const s = await d.session("atlas", { lines: LINES }), p = await d.iphone(), bob = await d.iphone("Bob's iPhone"), bobs = await away(bob);
  for (const from of ["home", "away"]) {
    const q = await away(p);
    await q.open("atlas");
    await p.open("atlas");
    const id = `waits-from-${from}`.padEnd(16, "0");
    await q.send(`Written ${from}`, { id });
    await until(() => p.records("msg").some((m) => m.id === id && m.by.id === q.link.id), "its message");
    assert.deepEqual(await (from === "home" ? p : q).link.request("POST", "/api/cloud", { on: false }), { on: false });
    await until(() => !q.link.paired, "the phone to hear, on that way");
    assert.equal(why(q), "off");
    await until(() => p.records("msg").some((m) => m.id === id && m.by.id === p.link.id && m.state === "queued"), "its message to go on waiting, from home");
    assert.deepEqual([p.link.live, p.cloud.mine, p.cloud.on, bobs.link.live, entries().map((x) => x.name)], [true, false, true, true, ["Bob's iPhone"]]);
  }
  const c = s.courier();
  await until(() => c.got.length === 2, "both messages");
  c.running = false;

  // All of them at the computer. A session that is shared through Cloud alone is over for them, and they hear what became of their words there, at home.
  const q = await away(p);
  await d.session("cloud-only", { scope: "cloud", lines: LINES });
  await until(() => q.sessions.has("cloud-only"), "it to appear");
  await q.open("cloud-only");
  await q.send("Nobody gets this", { id: "nobody-gets-this" });
  const { message } = await d.call("POST", "/local/cloud/off");
  assert.match(message, /^slash-rc Cloud is off: 2 sessions are no longer shared through it\. .* "Use it away from home" is off, too, for Bob's iPhone, Ada's iPhone\. A tap /);
  await until(() => !q.link.paired && !bobs.link.paired && !p.cloud.on && !bob.cloud.on, "both to hear, on both ways");
  assert.deepEqual([why(q), why(bobs), p.link.live, bob.link.live, entries()], ["off", "off", true, true, []]);
  assert.ok([...q.events, ...p.events].some((x) => x.e === "gone" && x.d.left?.some((m) => m.id === "nobody-gets-this")), "and what became of the words");
  await until(() => rig.relay.conns.size === 0, "the computer to leave the relay", 8000);
});

// What somebody reads who types /slash-rc. vars: what that session has of its own, by which it knows where it is.
let vars = {};
test.beforeEach(() => { vars = {}; });
const cli = (...args) => new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), ...args], { env: { PATH: process.env.PATH, HOME: d.dir, SLASH_RC_HOME: d.dir, SLASH_RC_NO_OPEN: "1", ...vars } }, (e, out) => r(out)); });
async function claude(words) {
  const { out } = await run(find("UserPromptExpansion", "command"), base("atlas", "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: words }), { home: d.dir, env: vars }).done;
  assert.equal(out, "", "no code is shown");
  return cli("skill", "atlas", words);
}

test("whoever types /slash-rc hears that it works away from home, for whom, and when it doesn't: in Claude Code, in another tool, at the command line", async (t) => {
  const p = await d.iphone("Ada's\u202e `iPhone`: <b>"), q = await away(p), who = "Ada's iPhone b", sees = (sid) => q.sessions.has(sid);
  // The computer isn't connected for longer than it has a reason to be. Nobody waits for that here.
  await until(() => rig.relay.conns.size === 0, "the computer to leave the relay", 8000);
  const line = (out, start) => out.split("\n").find((l) => l.startsWith(start)), first = await d.call("POST", "/local/session/on", { sid: "first", scope: "lan" });
  assert.equal(first.away, `Away from home it works too, as soon as this computer is connected, through slash-rc Cloud: ${who}.`);
  await until(() => sees("first"), "the phone to see it");

  const said = await claude("");
  assert.match(said, /^slash-rc: remote control is ON for this session\.\n/);
  assert.match(line(said, "- Open"), /^- Open slash-rc on the phone: its app, or http:\/\/\S+ in the browser\. Paired: Ada's iPhone b \(connected now\)\.$/);
  assert.equal(line(said, "- Away"), `- Away from home it works too, through slash-rc Cloud: ${who}.`);
  await until(() => sees("atlas"), "the phone to see that, too");
  assert.match(await claude("status"), /ON for this session, on the home network and away from home\. .* phones paired at home: 1 .*\nslash-rc Cloud: Connected to the relay\. .* phones paired through it: 1\.\n/);
  assert.match(await claude("cloud"), /ON for this session, through slash-rc Cloud\.\n[^]*- Open slash-rc on the phone: its app, or https:\/\/app\.example\.invalid\/ in the browser\. Paired: Ada's iPhone b \(connected now\)\.\n/);
  assert.match(await claude("cloud off"), /^slash-rc: this session is no longer shared through slash-rc Cloud\. It still is on the home network \(/);
  await until(() => !sees("atlas"), "it to go from away");
  assert.match(await claude("status"), /ON for this session, on the home network\. /);
  assert.equal(line(await claude(""), "- Away"), `- Away from home it works too, through slash-rc Cloud: ${who}.`, "sharing it again is for both");

  const tool = new Tool(d), typed = async (words) => (await tool.share.command(words)).lines;
  t.after(() => tool.share.hangUp());
  const lines = await typed("");
  assert.equal(lines.length, 3);
  assert.deepEqual([/^Open http:\/\/\S+ on your phone\.$/.test(lines[1]), lines[2]], [true, `Away from home it works too, through slash-rc Cloud: ${who}.`]);
  await until(() => sees(tool.sid), "the other tool's session");
  const [state, , cloud] = await typed("status");
  assert.deepEqual([state, cloud], ["Remote control is on for this session, at home and away from home.", `slash-rc Cloud: Connected to the relay. ${APP} · 1 phone paired`]);
  assert.deepEqual(await typed("cloud"), ["Remote control is on for this session, through slash-rc Cloud. /slash-rc cloud off turns it off.", `Open ${APP} on your phone.`]);
  assert.deepEqual(await typed("cloud off"), ["This session is no longer shared through slash-rc Cloud. It still is at home."]);
  assert.equal((await typed("status"))[0], "Remote control is on for this session, at home.");
  await typed("on");
  await until(() => sees(tool.sid), "it to be back");
  await typed("off");
  await until(() => !sees(tool.sid) && !p.sessions.has(tool.sid), "both ways to end");

  assert.match(await cli("devices"), new RegExp(`^  ${p.link.id}  home   Ada's \`iPhone\`: <b>  paired \\S+  last seen \\S+ \\S+  also away from home, last \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d\nRemove one`));
  assert.match(await cli("status"), /Paired phones \(1\):[^]* {2}home\+away {2}/);
  assert.match(await cli("cloud", "status"), /Phones paired through it: 1\nSessions shared through it: 2\n/);

  await rig.relay.stop(500);
  await until(() => p.cloud.state === "down", "the computer to notice");
  const start = Date.now(), again = await d.call("POST", "/local/session/on", { sid: "atlas", scope: "lan" });
  assert.ok(Date.now() - start < 1000);
  for (const words of [again.away, line(await claude(""), "- Away").slice(2), (await typed(""))[2]]) assert.match(words, /^Away from home it doesn't work right now, for Ada's iPhone b: The (relay can't be reached|connection to the relay was lost)\. Trying again\.$/);
});

test("where a phone can't reach the computer directly, whoever types /slash-rc hears that Cloud leads there, and of no address that doesn't", async (t) => {
  const p = await d.iphone("Ada's iPhone"), q = await away(p);
  await d.kill();
  d.config = { ...d.config, pairFrom: [] };
  await d.up();
  vars = { CODESPACES: "true" };
  const lines = async (words) => (await claude(words)).split("\n").filter((l) => l.startsWith("- "));
  await lines("");
  await until(() => q.link.live && q.sessions.has("atlas"), "the phone to see it");
  assert.equal((await lines(""))[0], "- It works through slash-rc Cloud: Ada's iPhone.");
  assert.doesNotMatch((await lines("")).join("\n"), /http:|out of a phone's reach/);
  assert.match(await claude("status"), /ON for this session, on the home network and away from home\. A phone can't reach this session directly: it runs in the cloud, /);

  process.env.CODESPACES = "true";
  const tool = new Tool(d);
  delete process.env.CODESPACES;
  t.after(() => tool.share.hangUp());
  assert.deepEqual((await tool.share.command("")).lines.slice(1), ["It works through slash-rc Cloud: Ada's iPhone."]);

  await rig.relay.stop(500);
  await until(async () => (await status()).cloud.state === "down", "the computer to notice");
  assert.match((await lines(""))[0], /^- Through slash-rc Cloud it doesn't work right now, for Ada's iPhone: The /);
});

test("unpairing ends both ways, wherever it's done, and new keys for Cloud only that one", async () => {
  await d.session("atlas", { lines: LINES });
  for (const how of ["at home", "away", "at the computer"]) {
    const p = await d.iphone(), q = await away(p);
    if (how === "at the computer") assert.equal((await d.call("POST", "/local/revoke", { id: p.link.id })).ok, true);
    else (how === "away" ? q : p).link.request("DELETE", "/api/devices/me").catch(() => {});
    await until(() => !p.link.paired && !q.link.paired, how);
    assert.deepEqual([(await status()).devices, entries(), kept("devices.json")], [[], [], []], how);
  }
  // A phone that is unpaired while it is being let in stays out.
  const p = await d.iphone(), { code } = await p.tap();
  await p.link.unpair();
  await assert.rejects(scan().pair(code), (e) => e.code === "away" || e.code === "refused");
  assert.deepEqual(entries(), []);

  const r = await d.iphone(), q = await away(r), [room] = rig.relay.rooms.keys();
  assert.equal((await d.call("POST", "/local/cloud/reset")).message, `Every phone paired through slash-rc Cloud is unpaired, and this computer has new keys. Pair again with /slash-rc cloud. What is still shared, at home or in a chat app, stays out of it until you type /slash-rc cloud there. "Use it away from home" is off, too, for Ada's iPhone. A tap on the phone at home turns it on again.`);
  await until(() => !q.link.paired, "it to hear");
  assert.deepEqual([why(q), r.link.live, (await status()).devices.length], ["off", true, 1], "at home it is still paired");
  const next = await away(r);
  assert.deepEqual([[...next.sessions.keys()], rig.relay.rooms.has(room)], [[], false]);
  await d.session("atlas", { lines: LINES });
  await until(() => next.sessions.has("atlas"), "it to be there, as somebody has shared it again");

  // Its entry at home is gone and this one is still there, after a crash in between for example: it doesn't count.
  await d.kill();
  fs.writeFileSync(path.join(d.dir, "devices.json"), "[]");
  await d.up();
  await sleep(500);
  assert.equal(rig.relay.rooms.size, 0, "nobody is left to connect for");
  await d.session("two", { scope: "cloud", lines: LINES });
  await until(() => rig.relay.rooms.size === 1, "the computer");
  await until(() => next.link.tries > 1, "it to try");
  assert.deepEqual([next.link.live, (await status()).devices], [false, []]);
});
