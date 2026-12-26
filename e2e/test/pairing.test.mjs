// Pairing, unpairing and what stays on the phone, as a person goes through it. One engine at a time: E2E_BROWSER.
import { test } from "node:test";
import assert from "node:assert/strict";
import { say, user } from "../../test/support/transcripts.mjs";
import { live, openSession, suite, until } from "../support.mjs";

const t = suite(test);
const { shared, text } = t;

test("on an iPhone, Safari doesn't use up the code: the Home Screen app does, once", async () => {
  const url = await t.w.code();
  const safari = await t.w.open("safari");
  await safari.goto(url);
  await safari.waitForSelector("#v-home:not([hidden])");
  assert.ok((await safari.evaluate(() => location.hash)).startsWith("#p="), "the icon needs the address as it is");
  t.p = await t.w.open("homescreen");
  await t.p.goto(url);
  await live(t.p);
  assert.equal(await t.p.evaluate(() => location.hash), "#/", "the code is out of the address");
  // The icon opens at the same address every time.
  await t.p.goto("about:blank");
  await t.p.goto(url);
  await live(t.p);
  assert.equal(await t.p.locator(".toast").count(), 0);
  // Safari's button now has a spent code, and says so.
  await safari.click("#home-here");
  await safari.waitForSelector("#v-unpaired:not([hidden])");
  assert.match(await safari.locator("#unpaired-why").innerText(), /already used/);
  await safari.context().close();
});

test("a pasted link pairs; a wrong one says so", async () => {
  t.p = await t.w.open("homescreen");
  await t.p.goto(`http://127.0.0.1:${t.w.daemon.port}/`);
  await t.p.fill("#pair-link", "https://example.org/hello");
  await t.p.click("#pair-paste-go");
  assert.ok(await t.p.locator("#pair-paste-error").isVisible());
  await t.p.fill("#pair-link", `  ${await t.w.code()}  `);
  await t.p.click("#pair-paste-go");
  await live(t.p);
});

test("a phone the computer has forgotten can pair again with one scan", async () => {
  t.p = await t.w.phone();
  const { devices } = await t.w.daemon.call("GET", "/local/status");
  await t.p.goto("about:blank");
  await t.w.daemon.call("POST", "/local/revoke", { id: devices.at(-1).id });
  await t.p.goto(await t.w.code());
  await t.p.waitForSelector("#v-offer:not([hidden])");
  await t.p.click("#offer-here");
  await live(t.p);
});

test("turning the session off, here or there, leaves it", async () => {
  await shared();
  await t.p.click("#menu");
  await t.p.click("#turn-off");
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector("#v-list:not([hidden])");
  await t.p.waitForSelector("#list-empty:not([hidden])");
  assert.equal((await t.w.daemon.call("GET", "/local/status")).sessions.length, 0);
  t.s = await t.w.daemon.session(t.s.sid, { lines: [user(1, "Again")] });
  await openSession(t.p, t.s.sid);
  await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid, why: "turned off with /slash-rc off" });
  await t.p.waitForSelector("#v-list:not([hidden])");
  await t.p.waitForSelector(".toast:has-text('Turned off with /slash-rc off')");
});

test("a revoked phone keeps nothing", async () => {
  await shared();
  await t.p.fill("#input", "a draft");
  const { devices } = await t.w.daemon.call("GET", "/local/status");
  await t.w.daemon.call("POST", "/local/revoke", { id: devices.at(-1).id });
  await t.p.waitForSelector("#v-unpaired:not([hidden])");
  assert.match(await text("#unpaired-why"), /unpaired on the computer/);
  assert.equal(await t.p.locator("#thread [data-id]").count(), 0);
  assert.equal(await t.p.evaluate(() => localStorage.getItem("slash-rc.device")), null);
});

test("unpairing from the phone; and when the computer is away, it says what is left to do", async () => {
  await shared();
  await t.p.click("#menu");
  await t.p.click("#unpair");
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector("#v-unpaired:not([hidden])");
  await t.w.pair(t.p);
  const before = (await t.w.daemon.call("GET", "/local/status")).devices.length;
  await t.w.daemon.kill();
  await t.p.waitForSelector('#conn[data-state="retry"]');
  await t.p.click("#menu");
  await t.p.click("#unpair");
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector(".toast.error:has-text('Unpaired here only')");
  await t.w.daemon.up();
  assert.equal((await t.w.daemon.call("GET", "/local/status")).devices.length, before);
});

test("the page loads from the computer alone and keeps no conversation", async () => {
  await shared([user(1, "FIXTURE-SECRET-5512")]);
  await t.p.waitForSelector("text=FIXTURE-SECRET-5512");
  assert.deepEqual([...t.p.hosts], [`127.0.0.1:${t.w.daemon.port}`]);
  const kept = await t.p.evaluate(async () => {
    const files = [];
    let all = JSON.stringify(localStorage) + JSON.stringify(sessionStorage);
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) { files.push(new URL(r.url).pathname); all += await (await caches.match(r)).text(); }
    return { files, all };
  });
  assert.ok(!kept.all.includes("FIXTURE-SECRET-5512"));
  assert.deepEqual(kept.files.filter((f) => f.startsWith("/api")), []);
});
