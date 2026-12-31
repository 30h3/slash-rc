// How a computer that is in no account waits until somebody has signed in: what it asks the account service, and when, answer by answer. Time is a stand-in here, and
// so are the service and the relay. relay/test/sign-in.test.mjs has real ones, and the phone that scans the code.
import "./support/home.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { Cloud } from "../lib/cloud/cloud.mjs";
import { DEFAULTS } from "../lib/paths.mjs";
import { claimOf, readCode } from "../web/pair-code.js";
import { tempDir } from "./support/daemon.mjs";

const SECOND = 1000, MINUTE = 60 * SECOND, URL_ = "https://account.example.org", PASS = `rc1.${"p".repeat(40)}`;
const no = (code) => ({ status: 409, said: { error: { code } } });

// asked: what the service was asked, each with `at`, the seconds since the first /slash-rc cloud. says: what it answers. shown: what stood on the page.
function start(t, { minutes = 10 } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: 1.8e12 });
  const config = structuredClone(DEFAULTS), logged = [], shown = [], asked = [], t0 = Date.now();
  Object.assign(config, { pairCodeMinutes: minutes, cloud: { ...config.cloud, relay: "wss://relay.example.org/v1", app: "https://app.example.org", account: URL_ } });
  const page = { write: (p) => { shown.push(p); return { page: "/the/page.html", terminalQr: "a picture" }; }, remove: () => shown.push(null) };
  const cloud = new Cloud({ config, version: "9.9.9", computer: "desk", page, home: () => false, file: path.join(tempDir(), "cloud.json"), log: (...a) => logged.push(a.join(" ")) });
  t.after(() => cloud.stop());
  cloud.host = { state: "off", why: "", wanted: false, start() { this.wanted = true; }, stop() { this.wanted = false; }, update: async () => {}, again() {} };
  cloud.use({ sessions: new Map(), onScopes: [], live: [], open: () => false, tellCloud() {}, relist() {}, turnAllOff() {} });
  const it = { cloud, asked, shown, logged, says: no("claim"), links: 0 };
  cloud.account.post = async (what, { ask, claim }) => {
    if (what !== "asks") asked.push({ at: Math.round((Date.now() - t0) / SECOND), what, link: ask, code: claim });
    return what === "asks" ? { status: 200, said: { ask: `${++it.links}`.padEnd(43, "L"), until: Math.floor(Date.now() / SECOND) + 600 } } : it.says;
  };
  // Lets that much time go by, second by second, and every request that begins in it come to its end. Gives what was asked in it.
  it.later = async (ms) => {
    asked.length = 0;
    for (; ms > 0; ms -= SECOND) {
      t.mock.timers.tick(SECOND);
      do await new Promise((r) => { setImmediate(r); }); while (cloud.renewing);
      await new Promise((r) => { setImmediate(r); });
    }
    return asked.splice(0);
  };
  return it;
}
const codeOf = (it) => claimOf(readCode(it.shown.findLast(Boolean).url).secret);

test("one question every three seconds, for the link and the code together. Asked too often, it waits fifteen. Once this computer is in, it asks no more, and the code stays", async (t) => {
  const it = start(t), { cloud, later } = it, { signIn } = await cloud.begin({ sid: "atlas" }), link = "1".padEnd(43, "L"), code = codeOf(it);
  assert.equal(signIn.link, `${URL_}/add/${link}`);
  assert.deepEqual(await later(9 * SECOND), [3, 6, 9].map((at) => ({ at, what: "computers", link, code })));
  it.says = no("often");
  assert.deepEqual((await later(33 * SECOND)).map((x) => x.at), [12, 27, 42]);
  assert.equal(cloud.host.wanted, false, "without a pass there is nothing to connect with");
  it.says = { status: 200, said: { pass: PASS, until: 4e9, name: "octocat", by: "github" } };
  assert.deepEqual((await later(5 * MINUTE)).map((x) => x.at), [57]);
  assert.deepEqual([cloud.signing, cloud.account.whose, cloud.pairing.over, cloud.host.wanted], [null, "octocat (GitHub)", "", true]);
});

test("the code is asked with for as long as it's good, and the link for as long as that is, and then nobody asks any more", async (t) => {
  const it = start(t, { minutes: 5 }), { cloud, later } = it;
  await cloud.begin();
  const first = await later(5 * MINUTE);
  assert.deepEqual([first.length, first.every((x) => x.link && x.code), cloud.pairing, it.shown.at(-1)], [100, true, null, null], "the code is over by then, and off the page");
  const then = await later(5 * MINUTE + 5 * SECOND);
  assert.deepEqual([then.filter((x) => x.code).map((x) => x.at), then.findLast((x) => x.link).at], [[303], 603], "it asks a little longer with each");
  assert.deepEqual(await later(SECOND), [{ at: 606, what: "pass", link: undefined, code: undefined }], "and once with neither: an answer may have got lost");
  assert.deepEqual([await later(10 * MINUTE), cloud.signing, cloud.status().text], [[], null, "This computer isn't in a slash-rc account. /slash-rc cloud signs in."]);
});

test("a link that has run out while the code is still good: the code is asked with alone", async (t) => {
  const it = start(t, { minutes: 15 }), { cloud, later } = it;
  await cloud.begin();
  await later(10 * MINUTE + 5 * SECOND);
  const then = await later(5 * MINUTE + SECOND);
  assert.deepEqual([then.length, then.some((x) => x.link), new Set(then.slice(0, -1).map((x) => x.code)), cloud.signing], [101, false, new Set([codeOf(it)]), null]);
});

test("whoever types it again, or in another session, gets the same link and the same code. With less than a minute left each of them is a new one", async (t) => {
  const it = start(t, { minutes: 5 }), { cloud, later } = it, get = async (sid) => { const { signIn } = await cloud.begin({ sid }); return [signIn.link.slice(-43, -42), codeOf(it)]; };
  const first = await get("atlas");
  await later(4 * MINUTE - SECOND);
  assert.deepEqual([await get("borealis"), cloud.status().signIn.shown], [first, ["atlas", "borealis"]]);
  await later(2 * SECOND);
  const second = await get("atlas");
  assert.deepEqual([second[0], second[1] === first[1]], ["1", false], "a new code beside the same link");
  assert.deepEqual((await later(3 * SECOND)).map((x) => x.code), [second[1]], "and nobody asks with the one before");
  await later(4 * MINUTE + 56 * SECOND);
  assert.equal((await get("atlas"))[0], "2");
});

test("a link with less than a minute left while the code is good for longer: a new link beside the same code, and both are asked with", async (t) => {
  const it = start(t, { minutes: 15 }), { cloud, later } = it;
  await cloud.begin();
  const code = codeOf(it);
  await later(9 * MINUTE + 30 * SECOND);
  const { signIn } = await cloud.begin();
  assert.deepEqual([(await later(3 * SECOND)).map((x) => [x.link[0], x.code]), codeOf(it), it.shown.map((x) => x.signIn)], [[["2", code]], code, [signIn.link.replace("/2", "/1"), signIn.link]]);
});

test("Cloud turned off while the code is shown: the code is over at once, and only the link is asked with", async (t) => {
  const it = start(t), { cloud, later } = it;
  await cloud.begin();
  await later(3 * SECOND);
  cloud.off();
  assert.deepEqual([(await later(3 * SECOND)).map((x) => [x.what, !!x.link, !!x.code]), it.shown.at(-1)], [[["pass", true, false]], null]);
  const before = codeOf(it);
  await cloud.begin();
  assert.notEqual(codeOf(it), before, "and typed again there is another one");
});

test("a no, or an account whose time is over: it stops asking at once, and the code is over, too", async (t) => {
  const it = start(t), { cloud, later } = it;
  for (const [code, text] of [["used", "Somebody said not to add this computer to an account. /slash-rc cloud asks again."], ["over", "Your time in slash-rc Cloud is over."]]) {
    await cloud.begin();
    it.says = no(code);
    assert.deepEqual([(await later(MINUTE)).length, cloud.pairing, cloud.status().text], [1, null, text], code);
    it.says = no("claim");
  }
});

test("neither the link nor the code, nor what the code stands for, is in the log", async (t) => {
  const it = start(t), { cloud, later } = it, { signIn } = await cloud.begin(), { url } = it.shown[0];
  for (const says of [no("claim"), no("many"), no("later"), no("used")]) { it.says = says; await later(3 * SECOND); }
  assert.ok(it.logged.length > 2);
  for (const what of [signIn.link.split("/").at(-1), url.split("#")[1], codeOf(it)]) assert.ok(!it.logged.join("\n").includes(what));
});

test("out of its account, a computer has no guests any more. While the account's time is over it keeps them, and lets none in", async (t) => {
  for (const [code, stay] of [["computer", 0], ["over", 1]]) {
    const it = start(t), { cloud } = it, removed = [], line = () => { return { used: false, shut: false, get closed() { this.used = true; return Promise.resolve(); }, close() { this.shut = true; } }; };
    cloud.core.guests = { spent: () => true, who: () => [], remove: (id, why) => { removed.push(why); cloud.guests.revoke(id); } };
    cloud.account.take({ pass: PASS, at: 1.8e9, until: 1.8e9 + 3e5, asked: cloud.account.kept.key });
    const bobs = cloud.guests.add({ person: "b".repeat(22), user: "bob", key: "k".repeat(43), route: "bobs-route" });
    assert.deepEqual([cloud.takesGuest(bobs), cloud.takesGuest(null)], [true, false]);
    cloud.isOut("later");
    assert.equal(cloud.guests.all.length, 1, "no other answer counts for that");
    cloud.isOut(code);
    assert.deepEqual([cloud.guests.all.length, removed.length, cloud.takesGuest(bobs)], [stay, 1 - stay, false], code);
    const l = line();
    await cloud.serve(l, { as: "phone", key: "bobs-route" });
    assert.deepEqual([l.shut, l.used], [true, false]);
    t.mock.timers.reset();
  }
});
