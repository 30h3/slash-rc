// "Use it away from home" in the iPhone app: one tap at home, and this phone reaches its computer from anywhere, through slash-rc Cloud. Against a
// computer that is made up, for what an honest one wouldn't say, and against a real one with a relay.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { signInvite } from "../../relay/src/admission.mjs";
import { sleep, until } from "../../test/support/daemon.mjs";
import { Phone } from "./phone.mjs";
import { build } from "./program.mjs";
import { taken } from "./somebody.mjs";
import { World, named } from "./world.mjs";

const skip = build() || false;
const VPN = "Away from home it takes slash-rc Cloud or your own VPN.", ONLY = `This iPhone reaches studio only on your home network. ${VPN}`, ANYWHERE = "On. This iPhone reaches studio from anywhere, as long as it's awake and online.";
const stands = (p, on = p.on) => p.do("away", { on });
const tap = async (p, more) => { await p.do("use away", { on: p.on, ...more }); return stands(p); };
const off = async (p, on = p.on) => { await p.do("stop away", { on }); return stands(p); };
const problem = async (p, more) => { const { state, problem } = await tap(p, more); return [state, problem]; };

// ---------------------------------------------------------------- a computer that says what it likes

async function made(t, answer = () => {}, said = { cloud: { on: false, mine: false, state: "off", text: "" } }) {
  const p = new Phone(), taps = [];
  const c = await taken(p, t, { hello: { computer: "studio", ...said }, on: (url, b, res) => { if (url !== "/api/cloud") return undefined; taps.push(b); return answer(b, res, taps.length); } });
  return { p, c, taps };
}

test("whatever the computer has against it shows in its own words, nothing is on, and it can be tried again", { skip }, async (t) => {
  let no;
  const { p, taps } = await made(t, () => no);
  assert.deepEqual(await stands(p), { state: "off", words: ONLY, problem: null, ready: true, home: true });
  for (const [status, code] of [[403, "app"], [403, "network"], [409, "pass"], [409, "full"], [409, "offline"], [409, "busy"], [409, "phones"], [409, "setup"], [507, "room"], [409, "late"]]) {
    no = { status, body: { error: `It says ${code}.`, code } };
    assert.deepEqual(await problem(p), ["off", `It says ${code}.`]);
    await p.live();
  }
  assert.deepEqual([(await p.computers()).length, p.number], [1, null]);
  assert.ok(taps.every((b) => b.on === true && !("have" in b) && !("pass" in b)));
  await tap(p, { pass: "rc1.made.up-for-this-test" });
  assert.equal(taps.at(-1).pass, "rc1.made.up-for-this-test");
});

test("an answer that never comes, or that makes no sense, turns nothing on", { skip }, async (t) => {
  let said;
  const { p, taps } = await made(t, (b, res) => (said === undefined ? void res.destroy() : { body: said }));
  assert.deepEqual(await problem(p), ["off", "studio didn't answer. Try again."]);
  await until(() => p.news.filter((m) => m.e === "hello").length > 1, "a new connection, on which the old tap counts no more");
  await p.live();
  for (said of [{}, { on: "yes" }, { on: true }, { code: 7 }, { code: "https://example.org/" }, { code: `http://127.0.0.1:9/#p=abcdefgh.${"A".repeat(43)}` }]) assert.deepEqual(await problem(p), ["off", "studio's answer didn't check out. Try again."], JSON.stringify(said));
  assert.deepEqual([(await p.computers()).length, taps.length], [1, 7]);
});

test("whoever has closed Settings by the time a tap fails is told so where they are, and what has been read is gone the next time", { skip }, async (t) => {
  const { p } = await made(t, () => ({ status: 409, body: { error: "It has no room.", code: "full" } }));
  assert.deepEqual([await problem(p), await p.toasts()], [["off", "It has no room."], [["Away from home", "It has no room."]]]);
  await p.do("settings", { open: true });
  assert.equal((await stands(p)).problem, "It has no room.");
  await problem(p);
  assert.equal((await p.toasts()).length, 1, "it stands right there");
  await p.do("settings", { open: false });
  assert.equal((await stands(p)).problem, null);
});

test("two taps at once are one, and what went wrong the last time goes with the next", { skip }, async (t) => {
  const answers = [], { p, taps } = await made(t, () => new Promise((r) => { answers.push(r); }));
  const both = [tap(p), tap(p)];
  await until(() => answers.length, "the request");
  assert.deepEqual([await stands(p), taps.length], [{ state: "connecting", words: ONLY, problem: null, ready: false, home: true }, 1]);
  answers[0]({ status: 409, body: { error: "It has no room.", code: "full" } });
  await Promise.all(both);
  assert.equal((await stands(p)).problem, "It has no room.");
  const again = tap(p);
  await until(() => answers.length > 1, "the next request");
  assert.deepEqual([(await stands(p)).state, (await stands(p)).problem], ["connecting", null]);
  answers[1]({ status: 409, body: { error: "Still none.", code: "full" } });
  assert.equal((await again).problem, "Still none.");
});

test("a computer without Cloud, or with an older slash-rc, has nothing to tap, and says what it takes away from home", { skip }, async (t) => {
  for (const said of [{}, { cloud: null }, { cloud: { state: "on" } }, { cloud: "on" }]) {
    const { p, taps } = await made(t, undefined, said);
    assert.deepEqual([await stands(p), await tap(p), taps.length, (await p.do("list")).offer], [null, null, 0, null]);
    await p.do("move", { base: "http://127.0.0.1:9" }); // nobody is there
    await p.do("retry", { on: p.on });
    await until(async () => (await p.computer()).trouble, "the phone to say that it can't reach it", 25e3);
    assert.equal((await p.computer()).trouble, `Couldn't reach your computer. Is it awake, and is this phone on the same Wi-Fi? ${VPN}`);
    await p.do("out", { out: true });
    assert.equal((await p.computer()).trouble, `This iPhone reaches studio only at home. ${VPN}`);
  }
});

test("what the computer says about it is one line, however long it is", { skip }, async (t) => {
  const { p, c } = await made(t, () => ({ status: 409, body: { error: "x".repeat(9000), code: "full" } }));
  c.say("cloud", { on: true, mine: false, state: "refused", text: `No\nroom\u202e${" at all".repeat(900)}` });
  await until(async () => /^Your other phone uses studio away from home already\./.test((await stands(p)).words), "the other phone");
  assert.ok((await tap(p)).problem.length <= 500);
});

// ---------------------------------------------------------------- a real one, with a relay

const studio = (t, more) => World.start(t, { away: true, open: false, config: named("studio"), ...more });
const ways = async (p) => { const all = await p.computers(), far = all.find((c) => c.way === "cloud"); return { all, far, home: all.find((c) => c.way === "home") }; };
const devices = async (d) => (await d.call("GET", "/local/status")).devices.map((x) => [x.name, x.via, !!x.away]);
const entries = (d) => { const f = path.join(d.dir, "cloud.json"); return Object.values(fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")).relays : {}).flatMap((r) => r.phones); };
// It is on, and connected both ways.
async function on(p) {
  assert.deepEqual(await tap(p), { state: "on", words: ANYWHERE, problem: null, ready: true, home: true });
  const { far } = await until(async () => { const w = await ways(p); return w.far?.state === "live" && w; }, "the way through Cloud", 15e3);
  return far.on;
}
const leaves = async (w, how = "cut") => {
  w.wire[how]();
  await until(async () => (await ways(w.p)).home.state !== "live", "the phone to notice that it has left home", 15e3);
};
const list = async (p) => { const { rows, headings, machines, offer } = await p.do("list"); return { rows: rows.map((r) => [r.on, r.session]), headings: headings.map((h) => h.on), machines, offer }; };

test("one tap at home, and the session goes on from anywhere: no code, no number, nothing to type", { skip }, async (t) => {
  const w = await studio(t), { p, d, s } = w, c = s.courier();
  t.after(() => { c.running = false; });
  assert.deepEqual([await stands(p), (await list(p)).offer], [{ state: "off", words: ONLY, problem: null, ready: true, home: true }, p.on]);
  assert.equal(w.rig.relay.conns.size, 0, "nothing connects before the tap");
  const far = await on(p);
  assert.deepEqual([p.number, p.news.some((m) => m.e === "number"), (await ways(p)).far.from], [null, false, p.on]);
  assert.deepEqual([await devices(d), entries(d).length], [[["iPhone", "lan", true]], 1]);
  assert.deepEqual(await list(p), { rows: [[p.on, "atlas"]], headings: [p.on], machines: [p.on], offer: null }, "one computer, with each session once");
  assert.deepEqual(await stands(p, far), await stands(p));

  // Out of the door.
  await leaves(w);
  await p.do("out", { out: true });
  await p.live(far); // anew, over the mobile network
  assert.deepEqual([await list(p), await stands(p)], [{ rows: [[far, "atlas"]], headings: [far], machines: [far], offer: null }, { state: "on", words: ANYWHERE, problem: null, ready: true, home: false }]);
  await p.open("atlas", far);
  await p.sees((x) => x.items.some((i) => i.text === "Hi there."), "what was said at home");
  const ask = s.ask("Bash", { command: "npm test" });
  await p.choose(await p.card(), "allow");
  assert.equal((await ask.answer).decision.behavior, "allow");
  await p.do("send", { text: "From the train" });
  await until(() => c.got.length, "the message", 15e3);
  assert.deepEqual([c.got.length, /From the train$/.test(c.got[0].text), (await p.toasts())], [1, true, []]);

  // And home again. "Try now" doesn't touch the way that is connected.
  const calls = () => p.news.filter((m) => m.e === "hello").length, before = calls();
  await w.wire.mend();
  await p.do("try now", { on: far });
  await p.live();
  assert.deepEqual([(await list(p)).rows, calls()], [[[p.on, "atlas"]], before + 1]);
});

test("the app keeps it: started again, it has both ways, and goes by what the computer says at home", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w;
  await on(p);
  await p.do("start");
  const both = () => until(async () => { const { all, home, far } = await ways(p); return all.length === 2 && all.every((c) => c.state === "live") && far.from === home.on; }, "both ways", 15e3);
  await both();
  assert.deepEqual([(await stands(p)).state, (await list(p)).machines], ["on", [p.on]]);
  // The computer too.
  await d.kill();
  await d.up();
  await p.do("retry", { on: p.on });
  await both();
  // Turned off there while the phone was asleep somewhere: it hears that at home, and says so.
  await p.do("drop", { on: (await ways(p)).far.on });
  await p.do("drop", { on: p.on });
  await d.call("POST", "/local/cloud/off");
  await p.do("start");
  await until(async () => (await p.computers()).length === 1 && (await p.computer()).state === "live", "that way to go", 15e3);
  assert.deepEqual([(await stands(p)).state, (await list(p)).offer], ["off", p.on]);
});

for (const from of ["home", "away"]) {
  test(`turned off again, from ${from}: only that way ends, and what was written there comes along`, { skip }, async (t) => {
    const w = await studio(t), { p, d } = w;
    let far = await on(p);
    if (from === "away") await leaves(w);
    await p.open("atlas", from === "away" ? far : p.on);
    await p.do("type", { text: "Half a sentence" });
    const { state, problem } = await off(p, far);
    assert.deepEqual([state, problem, (await p.computers()).map((c) => c.on)], ["off", null, [p.on]]);
    await until(async () => (await devices(d))[0][2] === false, "the computer to have let go of it");
    assert.deepEqual([await devices(d), entries(d)], [[["iPhone", "lan", false]], []]);
    if (from === "away") {
      await p.do("out", { out: true });
      assert.deepEqual([(await p.computer()).trouble, (await stands(p)).ready], [(await p.computer()).state === "down" ? "This iPhone reaches studio only at home. Back there, turn on “Use it away from home” in Settings." : null, false]);
      await w.wire.mend();
      await p.do("retry", { on: p.on });
      await p.live();
      await p.open("atlas");
    }
    assert.equal((await p.screen()).draft, "Half a sentence");
    far = await on(p); // and on once more, with new keys
    assert.equal(entries(d).length, 1);
  });
}

test("turned off at the computer, that way ends at once, wherever the phone is", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w;
  for (const how of ["off", "reset"]) {
    await on(p);
    await d.call("POST", `/local/cloud/${how}`);
    await until(async () => (await p.computers()).length === 1, "that way to go");
    assert.deepEqual([(await stands(p)).state, (await p.computer()).state], ["off", "live"], how);
  }
  await on(p);
  await leaves(w);
  await d.call("POST", "/local/cloud/off");
  await until(async () => (await p.computers()).length === 1, "that way to go");
  assert.deepEqual([(await stands(p)).state, (await stands(p)).words], ["off", ONLY]);
});

test("unpaired is unpaired, both ways, whoever does it and wherever the phone is", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w;
  await on(p);
  await leaves(w);
  await p.do("unpair", { on: p.on });
  assert.deepEqual([await p.computers(), await p.toasts()], [[], []]);
  await until(async () => !(await devices(d)).length && !entries(d).length, "the computer to forget it");

  await w.wire.mend();
  p.on = undefined;
  await w.phone("iPhone", p);
  const far = await on(p);
  await leaves(w);
  await d.call("POST", "/local/revoke", { id: (await d.call("GET", "/local/status")).devices[0].id });
  await until(async () => (await p.computer(far)).state === "unpaired", "it to be told");
  assert.deepEqual([await stands(p), (await p.computers()).map((c) => c.state), (await p.computer()).trouble], [null, ["unpaired", "unpaired"], "This phone was unpaired on the computer."]);
  await p.do("unpair", { on: p.on });
  assert.deepEqual([await p.computers(), await p.toasts()], [[], []], "nothing is left to do there");
});

test("a phone that was paired with a number before has one way through Cloud after the tap, with what was open on it", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w;
  await d.call("POST", "/local/session/on", { sid: "atlas", scope: "cloud" });
  p.number = null;
  const paired = p.pair(await d.cloudCode(), w.net);
  await d.call("POST", "/local/confirm", { code: await until(() => p.number, "the number") }, { timeoutMs: 15e3 });
  const { on: old } = await paired;
  await p.live(old);
  await p.open("atlas", old);
  await p.do("type", { text: "Half a sentence" });
  assert.deepEqual([await stands(p, old), (await stands(p)).words, (await list(p)).offer], [null, "Away from home this iPhone reaches only what you share with /slash-rc cloud. With this it's every session you share.", null]);
  await on(p);
  await until(async () => (await p.computers()).length === 2 && entries(d).length === 1, "the older one to go, here and there", 15e3);
  assert.deepEqual([(await p.computers()).some((c) => c.on === old), await devices(d), (await list(p)).machines], [false, [["iPhone", "lan", true]], [p.on]]);
  assert.deepEqual([(await p.screen()).draft, (await p.screen()).session, await p.toasts()], ["Half a sentence", "atlas", []]);
});

test("what was sent from away and waits is this phone's own at home, too, once that is turned off", { skip }, async (t) => {
  const w = await studio(t), { p } = w, far = await on(p);
  await p.open("atlas", far);
  await p.do("send", { text: "From the train" });
  const waits = () => until(async () => { const x = await p.screen(), m = x?.ready && x.items.find((i) => i.text === "From the train"); return m?.back && m.state !== "sending" && m; }, "it to wait there, where it can be taken back");
  const { id } = await waits();
  await off(p, far);
  assert.equal((await waits()).id, id);
  await p.do("discard", { message: id });
  await until(async () => !(await p.screen()).items.some((i) => i.id === id), "it to be gone");
  assert.deepEqual(await p.toasts(), []);
});

test("two iPhones: each has a tap of its own, and turning one off leaves the other", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w, q = await w.phone("Another iPhone");
  await on(p);
  await until(async () => /^Your other phone/.test((await stands(q)).words), "the other one to hear of it");
  assert.deepEqual(await stands(q), { state: "off", words: "Your other phone uses studio away from home already. This iPhone reaches it only on your home network.", problem: null, ready: true, home: true });
  await on(q);
  await off(p);
  await sleep(300);
  assert.deepEqual([(await stands(p)).state, (await stands(q)).state, (await ways(q)).far.state], ["off", "on", "live"]);
  assert.deepEqual((await devices(d)).sort(), [["Another iPhone", "lan", true], ["iPhone", "lan", false]]);
});

test("the relay wants a pass: the tap says so, and works with one", { skip }, async (t) => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const w = await studio(t, { rig: { admission: { mode: "invite", maxRooms: 5 }, inviteKey: publicKey.export({ format: "jwk" }).x } }), { p } = w;
  const [state, why] = await problem(p);
  assert.deepEqual([state, /pass/.test(why), (await p.computers()).length], ["off", true, 1]);
  assert.equal((await tap(p, { pass: signInvite(privateKey, { expires: Date.now() + 3600e3 }).invite })).state, "on");
});

test("the relay can't be reached, or goes while the phone is being let in: nothing is on afterwards, and the next tap works", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w;
  w.out.cut();
  const [state, why] = await problem(p);
  assert.deepEqual([state, why], ["off", "Your computer can't reach slash-rc Cloud right now. Check its internet connection, then try again."]);
  await w.out.mend();
  // The computer has its connection, and the phone's is held up until it all goes.
  w.out.hold([0, Infinity]);
  const again = tap(p);
  await until(() => w.out.held, "the phone to come to the relay", 20e3);
  assert.equal((await stands(p)).state, "connecting");
  w.out.cut();
  w.out.release();
  const said = await again;
  assert.deepEqual([said.state, said.problem, (await p.computers()).length, entries(d)], ["off", "Couldn't reach slash-rc Cloud. Check this phone's internet connection.", 1, []]);
  await w.out.mend();
  await until(async () => (await tap(p)).state === "on", "the next tap to work", 20e3);
});

test("a full disk, there or here: nothing is on, and it works once there is room", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w, inTheWay = path.join(d.dir, `cloud.json.${d.child.pid}.tmp`);
  fs.mkdirSync(inTheWay);
  const [state, why] = await problem(p);
  assert.deepEqual([state, /disk may be full\. Make room there, then try again\.$/.test(why), (await p.computers()).length], ["off", true, 1], why);
  fs.rmdirSync(inTheWay);
  await p.do("lock", { lock: true });
  assert.deepEqual(await problem(p), ["off", "This iPhone couldn't keep its keys, so nothing was turned on. Unlock it, then try again."]);
  assert.equal((await p.computers()).length, 1);
  await p.do("lock", { lock: false });
  await on(p);
  assert.equal(entries(d).length, 1);
});

test("a code on the computer's screen isn't pushed out by a tap, and one that is asked for there stops the tap", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w;
  await d.cloudCode();
  const [state, why] = await problem(p);
  assert.deepEqual([state, /^Your computer is showing a pairing code for Cloud right now\./.test(why)], ["off", true], why);
  await d.kill(); // the code goes with it
  await d.up();
  await p.do("retry", { on: p.on });
  await p.live();
  w.out.hold([0, Infinity]);
  const again = tap(p);
  await until(() => w.out.held, "the phone to come to the relay", 20e3);
  await d.cloudCode();
  w.out.release();
  const said = await again;
  assert.deepEqual([said.state, /[Tt]ry again/.test(said.problem), (await p.computers()).length], ["off", true, 1], said.problem);
});

test("whoever leaves home right after the tap has it on, and whoever unpairs the computer meanwhile has nothing left of it", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w;
  w.out.hold([0, Infinity]);
  const going = tap(p);
  await until(() => w.out.held, "the phone to come to the relay", 20e3);
  await leaves(w);
  w.out.release();
  assert.deepEqual(await going, { state: "on", words: ANYWHERE, problem: null, ready: true, home: false });
  await w.wire.mend();
  await p.do("retry", { on: p.on });
  await p.live();
  await off(p);

  w.out.hold([0, Infinity]);
  const stopped = p.do("use away", { on: p.on });
  await until(() => w.out.held, "the phone to come to the relay", 20e3);
  await p.do("unpair", { on: p.on });
  w.out.release();
  await stopped;
  await sleep(300);
  assert.deepEqual([await p.computers(), await p.toasts(), entries(d), await devices(d)], [[], [], [], []]);
});

test("the word that it's on gets lost: the app asks once more, and doesn't get a second code", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w, asked = () => w.wire.seen.filter((x) => x === "/api/cloud").length;
  // What the computer says by itself at home is late, and the way through Cloud too: that is the fourth connection there, after the pairing's.
  w.wire.hush();
  w.out.hold([3, Infinity]);
  const is = await tap(p);
  assert.deepEqual([is.state, is.problem, entries(d).length, asked(), w.out.held], ["on", null, 1, 2, 1]);
  w.wire.speak();
  w.out.release();
  await until(async () => (await ways(p)).far.state === "live", "the way through Cloud", 15e3);
  assert.deepEqual([(await stands(p)).state, entries(d).length, asked()], ["on", 1, 2]);
});

test("a session that is kept from Cloud says so on the screen when the phone leaves home", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w, far = await on(p);
  await d.call("POST", "/local/session/off", { sid: "atlas", scope: "cloud" });
  await until(async () => !(await p.computer(far)).sessions.length, "it to go from there");
  await p.open("atlas");
  await leaves(w);
  await until(async () => (await p.computer()).trouble, "the phone to say it", 25e3);
  assert.equal((await p.computer()).trouble, "This session is shared only at home.");
});

test("away from home with nothing shared: nothing is wrong, and the app says what it takes", { skip }, async (t) => {
  const w = await studio(t), { p, d } = w, far = await on(p);
  await d.call("POST", "/local/session/off", { sid: "atlas" });
  await leaves(w);
  await until(async () => (await p.computer(far)).state === "down", "the computer to leave the relay", 40e3);
  const { trouble, resting } = await p.computer();
  assert.deepEqual([trouble, resting, (await list(p)).machines], ["studio isn't connected. It is while it's awake and online, with a session shared with /slash-rc. “Use it away from home” may also have been turned off there.", true, [far]]);
  assert.deepEqual(await stands(p), { state: "on", words: "It was on when this iPhone last reached studio. It may have been turned off there since, or studio is asleep or offline.", problem: null, ready: false, home: false });
  // Shared again, and the phone finds it.
  await d.call("POST", "/local/session/on", { sid: "atlas", scope: "lan" });
  await until(async () => (await p.computer(far)).state === "live", "it to be there again", 40e3);
});
