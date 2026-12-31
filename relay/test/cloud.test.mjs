// The whole way: a real daemon process, a real relay, and phones that run the app's own link code. Nothing on it is mocked but
// the session's hooks and the screen.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { Daemon, Phone, sleep, until } from "../../test/support/daemon.mjs";
import { like, pictureId, small } from "../../test/support/pictures.mjs";
import { say, sent, user } from "../../test/support/transcripts.mjs";
import { signInvite } from "../src/admission.mjs";
import { ORIGIN, Rig, routeKey } from "./support.mjs";

const APP = `${ORIGIN}/`;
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
const pair = async (name) => { const p = await d.cloudPhone(net, name); phones.push(p); return p; };
const scan = () => { const p = Phone.cloud(net); phones.push(p); return p; };
const confirm = (code) => d.call("POST", "/local/confirm", { code }, { timeoutMs: 15e3 });
const status = () => d.call("GET", "/local/status");
const LINES = [user(1, "Hello"), say(2, "m2", "Hi there.")];

test("scan, type the number, and the phone follows and steers the session", async () => {
  const s = await d.session("atlas", { scope: "cloud", lines: LINES });
  const p = scan();
  const paired = p.pair(await d.cloudCode(), "Synthetic phone");
  await until(() => p.number, "the number");
  assert.match(p.number, /^\d{6}$/);
  assert.equal(p.seesComputer, (await import("node:os")).hostname().split(".")[0]);
  const wrong = p.number === "111111" ? "222222" : "111111";
  assert.match((await confirm(wrong)).message, /isn't the number on your phone. Look again: 2 tries are left/);
  assert.equal((await status()).devices.length, 0);
  assert.match((await confirm("12345")).message, /6-digit number/);
  const yes = await confirm(p.number);
  assert.deepEqual([yes.ok, /Paired: Synthetic phone/.test(yes.message)], [true, true]);
  await paired;
  await p.connect();
  assert.deepEqual([...p.sessions.keys()], ["atlas"]);
  await p.open("atlas");
  assert.deepEqual(p.records().map((r) => r.text), ["Hello", "Hi there."]);

  const c = s.courier();
  await p.send("From the phone");
  await until(() => c.got.length, "the message");
  assert.match(c.got[0].text, /^\[phone \w+\]\[\w+\] From the phone$/);
  const { answer } = s.ask("Bash", { command: "npm test" });
  const a = await until(() => p.asks()[0], "the prompt");
  assert.equal(a.input.command, "npm test");
  await p.answer(a, { decision: "allow" });
  assert.deepEqual((await answer).decision, { behavior: "allow" });
  s.write(say(3, "m3", "Live."));
  await until(() => p.records("assistant").some((r) => r.text === "Live."), "the live reply");
  c.running = false;

  const st = await status();
  assert.deepEqual([st.cloud.state, st.devices.map((x) => [x.name, x.via]), st.pairing], ["on", [["Synthetic phone", "cloud"]], null]);
  assert.equal(fs.statSync(path.join(d.dir, "cloud.json")).mode & 0o777, 0o600);
  assert.ok(!fs.existsSync(path.join(d.dir, "pair-cloud.html")), "the code is gone from the disk");
});

test("nothing connects to a relay until Cloud is asked for, and it disconnects when nothing is shared", async () => {
  await d.session("home", { lines: LINES });
  await d.phone();
  await sleep(300);
  assert.equal(rig.relay.conns.size, 0);
  assert.ok(!fs.existsSync(path.join(d.dir, "cloud.json")));
  assert.equal((await status()).cloud.state, "off");
  await d.session("away", { scope: "cloud" });
  await until(() => rig.relay.rooms.size === 1, "the room");
  await d.call("POST", "/local/session/off", { sid: "away" });
  await until(() => rig.relay.conns.size === 0, "it to leave", 8000);
});

test("Cloud phones and home phones each see only what is shared with their kind", async () => {
  await d.session("home-only", { lines: LINES });
  const s = await d.session("cloud-only", { scope: "cloud", lines: LINES });
  const away = await pair(), home = await d.phone();
  phones.push(home);
  assert.deepEqual([...away.sessions.keys()], ["cloud-only"]);
  assert.deepEqual([...home.sessions.keys()], ["home-only"]);
  const epoch = "whatever";
  for (const [what, method, route, body] of [
    ["watch", "POST", "/api/watch", { sid: "home-only" }], ["items", "GET", "/api/sessions/home-only/items", { epoch }], ["output", "GET", "/api/sessions/home-only/output", { id: "x" }],
    ["send", "POST", "/api/sessions/home-only/send", { epoch, id: "a".repeat(16), text: "x" }], ["stop", "POST", "/api/sessions/home-only/interrupt", { epoch }], ["off", "POST", "/api/sessions/home-only/off", {}],
  ]) {
    const r = await away.link.request(method, route, body).then((x) => ({ ok: x.ok }), (e) => ({ code: e.code }));
    assert.ok(r.code === "gone" || r.ok === false, `${what}: ${JSON.stringify(r)}`);
  }
  const home1 = (await status()).sessions.find((x) => x.sid === "home-only");
  assert.equal(home1.scopes.lan, true, "still shared at home");
  // Sharing it both ways shows it to both; turning Cloud off again takes it from the Cloud phone only.
  await d.call("POST", "/local/session/on", { sid: "home-only", scope: "cloud" });
  await until(() => away.sessions.has("home-only"), "it to appear");
  await d.call("POST", "/local/session/off", { sid: "home-only", scope: "cloud" });
  await until(() => !away.sessions.has("home-only"), "it to go");
  assert.ok(home.sessions.has("home-only"));
  // Neither kind of pairing gets in the other way.
  assert.deepEqual((await away.link.request("GET", "/api/devices")).devices.length, 1);
  assert.ok(s);
});

test("a code lets in one phone: the second is turned away, and learns nothing", async () => {
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const url = await d.cloudCode();
  const mine = scan(), theirs = scan();
  const paired = mine.pair(url, "Mine");
  await until(() => mine.number, "the number");
  await assert.rejects(theirs.pair(url, "Theirs"), (e) => e.code === "refused" && /Another phone has already used that code/.test(e.message));
  assert.equal(theirs.number, null);
  assert.equal((await confirm(mine.number)).ok, true);
  await paired;
  await assert.rejects(scan().pair(url), (e) => e.code === "away" && /used or has expired/.test(e.message));
  assert.match((await confirm("123456")).message, /Nobody is waiting/);
  assert.equal((await status()).devices.length, 1);
  assert.match(d.logText(), /a second phone tried a pairing code/);
});

test("three wrong numbers, a newer code, and time each end a code", async () => {
  const p = scan();
  const first = p.pair(await d.cloudCode());
  await until(() => p.number, "the number");
  const wrong = p.number === "111111" ? "222222" : "111111";
  await Promise.all([assert.rejects(first, /wrong three times/), (async () => { await confirm(wrong); await confirm(wrong); assert.match((await confirm(wrong)).message, /third wrong number/); })()]);
  assert.match((await confirm(p.number)).message, /Nobody is waiting/);

  const q = scan();
  const second = q.pair(await d.cloudCode());
  await until(() => q.number, "the number");
  await Promise.all([assert.rejects(second, /A newer code/), d.cloudCode()]);

  await d.stop();
  d = await Daemon.start({ cloud: { relay: rig.url, app: APP }, pairCodeMinutes: 0.02 });
  const r = scan();
  await assert.rejects(r.pair(await d.cloudCode()), /has expired/);
  assert.equal((await status()).devices.length, 0);
});

test("a phone that drops while pairing comes back with a new number, and can be let in meanwhile", async () => {
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const p = scan();
  const paired = p.pair(await d.cloudCode(), "Dropped");
  const first = await until(() => p.number, "the number");
  const cut = () => { for (const c of [...rig.relay.conns]) if (c.role === "pair") c.ws.terminate(); };
  cut();
  await until(() => p.number === null, "it to notice");
  const second = await until(() => p.number, "another number", 8000);
  assert.notEqual(second, first);
  assert.match((await confirm(first)).message, /isn't the number/);
  // The number is typed just as the connection goes: the phone gets its keys when it is back.
  cut();
  const said = await confirm(second);
  if (!said.ok) assert.equal((await confirm(await until(() => p.number, "a third number", 8000))).ok, true);
  await paired;
  await p.connect();
  assert.ok(p.sessions.has("atlas"));
  assert.equal((await status()).devices.length, 1);
});

test("revoking cuts a phone off at once, and a relay that kept its key can't let it back in", async () => {
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const p = await pair("Lost phone"), other = await pair("Mine");
  const { id } = (await status()).devices.find((x) => x.name === "Lost phone");
  const kept = JSON.parse(p.storage.getItem("slash-rc.cloud"));
  assert.equal((await d.call("POST", "/local/revoke", { id })).ok, true);
  await until(() => !p.link.paired, "it to be told");
  assert.equal(p.link.status.detail, "revoked");
  await assert.rejects(p.link.request("GET", "/api/state"), /isn't paired/);
  // Its old keys, on a relay that would still admit them.
  const ghost = scan();
  ghost.storage.setItem("slash-rc.cloud", JSON.stringify(kept));
  ghost.link.saved = ghost.link.read();
  await sleep(500);
  const [room] = rig.relay.rooms.values();
  room.phones.add(routeKey(Buffer.from(kept.route, "base64url")).text);
  ghost.link.start();
  await until(() => ghost.link.tries > 1, "it to try");
  assert.equal(ghost.events.filter((x) => x.e === "hello").length, 0);
  assert.equal(other.link.live, true, "the other phone stays");
  assert.deepEqual((await status()).devices.map((x) => x.name), ["Mine"]);
});

test("eight phones: all are back soon after the relay has restarted, and again when it restarts right after that", async () => {
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const all = [];
  for (let n = 1; n <= 8; n++) all.push(await pair(`Phone ${n}`));
  await until(() => all.every((p) => p.link.live), "all of them");
  for (const _ of [1, 2]) {
    await rig.restart();
    await until(() => all.every((p) => !p.link.live), "them to notice");
    await until(() => all.every((p) => p.link.live), "all of them to be back", 12e3);
  }
});

test("the relay restarts: both ends come back by themselves and nothing is loaded or done twice", async () => {
  const s = await d.session("atlas", { scope: "cloud", lines: LINES });
  const p = await pair();
  await p.open("atlas");
  const { epoch } = p.view, c = s.courier();
  await p.send("before");
  await until(() => c.got.length === 1, "the message");
  const { port } = rig;
  await rig.relay.stop(500);
  await until(() => !p.link.live, "the phone to notice");
  await assert.rejects(p.send("offline"), (e) => e.code === "offline" && !e.unsure, "nothing is queued while it's gone");
  s.write(say(5, "m5", "Meanwhile."));
  const { Relay } = await import("../src/relay.mjs");
  p.changes.length = 0;
  rig.relay = new Relay({ ...rig.relay.config, port });
  await rig.relay.listen();
  await until(() => p.records("assistant").some((r) => r.text === "Meanwhile."), "it to catch up", 15e3);
  assert.equal(p.view.epoch, epoch);
  assert.ok(p.changes.every((x) => !x.reset), "only what is new was sent");
  assert.equal(p.changes.flatMap((x) => x.put).filter((r) => r.kind === "assistant").length, 1);
  await sleep(200);
  assert.equal(c.got.length, 1, "the message isn't sent again");
  c.running = false;
});

test("the computer's daemon restarts: phones return, and what was made for the old run is refused", async () => {
  const s = await d.session("atlas", { scope: "cloud", lines: LINES });
  const p = await pair();
  await p.open("atlas");
  s.ask("Bash", { command: "rm -rf build" });
  const a = await until(() => p.asks()[0], "the prompt"), old = p.view.epoch;
  await d.kill();
  await until(() => !p.link.live, "the phone to notice");
  await d.up();
  await until(() => p.link.live && p.view.epoch !== old, "it to come back", 15e3);
  await assert.rejects(p.answer(a, { decision: "allow" }, { epoch: old }), (e) => e.code === "epoch");
  await assert.rejects(p.answer(a, { decision: "allow" }), (e) => e.code === "gone");
  assert.deepEqual(p.asks(), []);
});

test("what crosses the relay says nothing, and a recorded connection can't be played again", async () => {
  const frames = [];
  const { forward } = rig.relay;
  rig.relay.forward = function (c, data) { frames.push({ from: c.role, data: Buffer.from(data) }); return forward.call(this, c, data); };
  const s = await d.session("CANARY-session", { scope: "cloud", lines: [user(1, "CANARY-question"), say(2, "m2", "CANARY-answer")] });
  const p = await pair("CANARY-phone");
  await p.open("CANARY-session");
  s.ask("Bash", { command: "echo CANARY-command" });
  await p.answer(await until(() => p.asks()[0], "the prompt"), { decision: "allow" });
  await p.link.unpair;
  const all = Buffer.concat(frames.map((f) => f.data));
  const { route, key, psk } = JSON.parse(p.storage.getItem("slash-rc.cloud"));
  for (const secret of ["CANARY", "npm", "decision", "allow", (await status()).computer || "hello", route, key, psk]) assert.ok(!all.includes(secret), secret);
  assert.ok(!d.logText().includes("CANARY"), "nor does the log");
  assert.ok(frames.every((f) => f.data.length >= 48));

  // Someone who recorded the phone's side, and got past the relay, sends it all again.
  const { room } = JSON.parse(p.storage.getItem("slash-rc.cloud"));
  p.close();
  await until(() => ![...rig.relay.conns].some((c) => c.role === "phone"), "the phone to leave");
  const mine = routeKey(Buffer.from(route, "base64url"));
  const start = frames.findLastIndex((f) => f.from === "phone" && f.data[0] === 1 && f.data[1] === 2 && f.data.length === 50);
  const replay = rig.line("phone", mine, { room });
  await replay.ready;
  replay.got = [];
  replay.listen((f) => replay.got.push(f));
  for (const f of frames.slice(start).filter((x) => x.from === "phone")) replay.send(f.data);
  await until(() => replay.over, "the computer to hang up");
  assert.ok(replay.got.length <= 1, "it got one handshake answer, which it can't use");
  assert.equal((await status()).phones, 0, "and never counted as a phone");
});

test("a picture goes through in pieces: the relay's limits slow it down, nothing else waits for it, and nothing that crosses says what it is", async () => {
  Object.assign(rig.relay.L, { ROOM_BURST_BYTES: 120e3, ROOM_BYTES_PER_SEC: 400e3 }); // about what the real ones are for a photo
  const frames = [], { forward } = rig.relay;
  rig.relay.forward = function (c, data) { frames.push(Buffer.from(data)); return forward.call(this, c, data); };
  const s = await d.session("atlas", { scope: "cloud", lines: LINES }), c = s.courier(), p = await pair("Phone");
  await p.open("atlas");
  const id = pictureId(), bytes = like("image/jpeg", 300_000), preview = small(), began = Date.now();
  let whole = false;
  const sent = p.picture(bytes, { id, type: "image/jpeg", piece: 40_000, small: preview }).finally(() => { whole = true; });
  s.write(say(3, "m3", "Meanwhile."));
  await until(() => p.records("assistant").some((r) => r.text === "Meanwhile."), "what Claude says");
  assert.equal(whole, false, "it got through between two pieces");
  assert.deepEqual(await sent, { id, ready: true });
  assert.ok(Date.now() - began > 400, "the relay held it back");
  assert.equal(p.events.filter((x) => x.e === "hello").length, 1, "and didn't cut it off");

  await p.send("What is this?", { pictures: [id] });
  await until(() => c.got.length, "the message");
  assert.deepEqual(fs.readFileSync(path.join(d.dir, "pictures", "atlas", `${id}.jpg`)), bytes);
  assert.deepEqual(await p.link.request("GET", "/api/sessions/atlas/picture", { id }), { id, type: "image/jpeg", data: preview });
  c.running = false;

  const all = Buffer.concat(frames), some = bytes.subarray(3000, 3060);
  assert.ok(all.length > bytes.length * 4 / 3, "all of it was seen");
  for (const [what, x] of Object.entries({ id, word: "picture", kind: "image/jpeg", bytes: some, coded: some.toString("base64url"), small: preview.slice(400, 440) })) assert.ok(!all.includes(x), what);
  for (const x of [id, "jpeg", "picture"]) assert.ok(!rig.logs.join("").includes(x), `the relay's log has ${x}`);
  assert.ok(!d.logText().includes(id));
});

test("a prompt doesn't wait until files that load at once are here", async () => {
  Object.assign(rig.relay.L, { ROOM_BURST_BYTES: 120e3, ROOM_BYTES_PER_SEC: 400e3 });
  const file = (name) => { const at = path.join(d.dir, name); fs.writeFileSync(at, crypto.randomBytes(1_500_000)); return { path: at }; };
  const s = await d.session("atlas", { scope: "cloud", lines: LINES }), p = await pair("Phone");
  await p.open("atlas");
  s.write(...sent(3, "toolu_1", ["one.zip", "two.zip", "three.zip"].map(file)));
  const { files } = await until(() => p.records("shown")[0], "the files");
  let here = 0, pieces = 0;
  const load = async ({ id }) => {
    for (let n = 0, of = 1; n < of; n++, pieces++) ({ of } = await p.link.request("GET", "/api/sessions/atlas/picture", { id, n }));
    here++;
  };
  for (const f of files) load(f).catch(() => {}); // the test ends before they do
  await until(() => pieces > 5, "them to be on their way");
  const { answer } = s.ask("Bash", { command: "npm test" });
  await p.answer(await until(() => p.asks()[0], "the prompt"), { decision: "allow" });
  assert.deepEqual([(await answer).decision, here], [{ behavior: "allow" }, 0], "none is here yet");
});

test("cloud off and cloud reset", async () => {
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const p = await pair();
  const off = await d.call("POST", "/local/cloud/off");
  assert.match(off.message, /is off: 1 session is no longer shared/);
  await until(() => p.events.some((x) => x.e === "gone"), "the phone to hear");
  await until(() => rig.relay.conns.size === 0, "the computer to leave");
  assert.equal((await status()).devices.length, 1, "the phone stays paired");
  await d.session("atlas", { scope: "cloud", lines: LINES });
  await until(() => p.link.live, "it to come back", 25e3);
  const room = [...rig.relay.rooms.keys()][0];
  assert.match((await d.call("POST", "/local/cloud/reset")).message, /new keys/);
  await until(() => !p.link.paired, "it to be told");
  assert.equal((await status()).devices.length, 0);
  await d.session("atlas", { scope: "cloud", lines: LINES });
  await until(() => rig.relay.rooms.size === 1, "a room");
  assert.notEqual([...rig.relay.rooms.keys()][0], room);
});

test("a relay that is closed, full, wrong or gone is explained, and home mode doesn't mind", async () => {
  rig.admit({ mode: "closed" });
  await until(() => rig.relay.admission.mode === "closed", "the relay to close");
  await assert.rejects(d.cloudCode(), /The relay wants an invite, or it is closed for now/);
  assert.equal((await status()).pairing, null);
  rig.admit({ mode: "open", maxRooms: 0 });
  await until(() => rig.relay.admission.mode === "open", "the relay to open, with no place left");
  await assert.rejects(d.cloudCode(), /The relay is full right now\. Trying again later/);
  await d.session("home", { lines: LINES });
  const p = await d.phone();
  phones.push(p);
  assert.ok(p.sessions.has("home"));
  await d.stop();
  d = await Daemon.start({ cloud: { relay: "ws://127.0.0.1:9/v1", app: APP } });
  await d.session("away", { scope: "cloud" });
  await until(async () => /can't be reached/.test((await status()).cloud.text), "it to say so");
  await d.stop();
  d = await Daemon.start({ cloud: { relay: "ws://relay.example.invalid/v1", app: APP } });
  await assert.rejects(d.cloudCode(), /isn't set up/);
  await assert.rejects(d.session("away", { scope: "cloud" }), /isn't set up/);
  assert.match(d.logText(), /has to look like wss:/);
});

test("without an invite where one is needed, the person hears so, and the invite lets the computer in", async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519"), day = Date.now() + 86400e3;
  const closed = await Rig.start({ admission: { mode: "invite", maxRooms: 5 }, inviteKey: publicKey.export({ format: "jwk" }).x });
  const on = async (invite) => { await d.stop(); d = await Daemon.start({ cloud: { relay: closed.url, app: APP, invite } }); await d.session("atlas", { scope: "cloud", lines: LINES }); };
  try {
    await on("");
    await until(async () => /wants an invite, .*cloud invite <code>/.test((await status()).cloud.text), "it to say so");
    await assert.rejects(d.cloudCode(), /wants an invite/);
    await on(signInvite(crypto.generateKeyPairSync("ed25519").privateKey, { expires: day }).invite);
    await until(async () => /doesn't take this computer's invite any more/.test((await status()).cloud.text), "it to say that this one isn't good");
    await on(signInvite(privateKey, { expires: day }).invite);
    await until(async () => (await status()).cloud.state === "on", "the connection");
  } finally {
    await closed.stop();
  }
});

test("a session that comes on screen while the phone is still connecting is followed as well, through a relay", async () => {
  await d.session("late", { scope: "cloud", lines: [user(1, "Hello"), say(2, "m2", "Hi.")] });
  const p = await pair("Late phone");
  for (const wait of [0, 5, 15, 40]) {
    await p.drop();
    p.view = null;
    p.link.start();
    await sleep(wait);
    await p.open("late");
    assert.equal(p.records().length, 2);
  }
});
