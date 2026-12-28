// "Use it away from home" in the iPhone app: one tap at home, and this phone reaches its computer from anywhere, through slash-rc Cloud. Against a
// computer that is made up, for what an honest one wouldn't say.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { until } from "../../test/support/daemon.mjs";
import { Phone } from "./phone.mjs";
import { build } from "./program.mjs";
import { taken } from "./somebody.mjs";

const skip = build() || false;
const VPN = "Away from home it takes slash-rc Cloud or your own VPN.", ONLY = `This iPhone reaches studio only on your home network. ${VPN}`;
const stands = (p, on = p.on) => p.do("away", { on });
const tap = async (p, more) => { await p.do("use away", { on: p.on, ...more }); return stands(p); };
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
