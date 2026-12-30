// Pairing, unpairing and what stays on the phone, as a person goes through it. One engine at a time: E2E_BROWSER.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { say, user } from "../../test/support/transcripts.mjs";
import { writeCode } from "../../web/pair-code.js";
import { CLOUD, live, openSession, suite, until } from "../support.mjs";

const t = suite(test);
const { shared, text } = t;

test("the page with the code, on the computer: for one person's eyes, without the network, and it ends when the code does", async () => {
  const url = await t.w.code();
  assert.equal(fs.statSync(t.w.codePage).mode & 0o777, 0o600);
  t.p = await t.w.open("computer", { width: 1280, height: 720 });
  await t.p.clock.install();
  await t.p.goto(pathToFileURL(t.w.codePage).href);
  assert.equal(new URL(await text("#pair-link")).hash, new URL(url).hash);
  const { x, y, width, height } = await t.p.locator(".qr svg").boundingBox();
  assert.ok(x > 0 && y > 0 && x + width < 1280 && y + height < 720 && width > 200, "the code is in sight at once");
  await t.p.focus("#copy-pair");
  await t.p.keyboard.press("Enter");
  await until(async () => /^(Copied|Selected\. Press copy)$/.test(await text("#copy-pair")), "it to be copied");
  await t.p.clock.fastForward("11:00");
  await t.p.waitForSelector("text=This code has expired.");
  assert.equal(await t.p.locator("svg, #pair-link, #copy-pair").count(), 0);
  assert.deepEqual([...t.p.hosts], []);
});

test("on an iPhone, Safari doesn't use up the code: the Home Screen app does, once", async () => {
  const url = await t.w.code();
  const safari = await t.w.open("safari");
  await safari.goto(url);
  await safari.waitForSelector("#v-home:not([hidden])");
  assert.ok((await safari.evaluate(() => location.hash)).startsWith(CLOUD ? "#c=" : "#p="), "the icon needs the address as it is");
  t.p = await t.w.open("homescreen");
  await t.p.goto(url);
  await t.w.letIn(t.p);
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
  assert.match(await safari.locator("#unpaired-why").innerText(), CLOUD ? /it was used or has expired/ : /already used/);
  await safari.context().close();
});

test("in Safari, a code opened where a session is open has the screen to itself", async () => {
  t.s = await t.w.session("behind", { title: "atlas", lines: [user(1, "Hello")] });
  t.p = await t.w.phone("safari");
  const line = (page) => page.getAttribute("meta[name=viewport]", "content"), other = await t.w.open("android");
  await other.goto(`${t.w.app}/`);
  assert.deepEqual([await line(t.p), await line(other)].map((x) => /interactive-widget/.test(x)), [false, true], "Safari doesn't make room for a keyboard itself: it leaves a gap");
  await other.context().close();
  await openSession(t.p, t.s.sid);
  await t.p.evaluate((hash) => { location.hash = hash; }, new URL(await t.w.code()).hash);
  await t.p.waitForSelector("#v-home:not([hidden])");
  t.s.ask("Bash", { command: "npm test" });
  await until(() => t.p.evaluate(() => document.title.startsWith("(1)")), "the page to know that the session needs somebody");
  assert.equal(await text("#name"), "", "the session's name isn't beside slash-rc's");
  await t.p.click("#home-here");
  await t.p.waitForSelector("#v-list:not([hidden])");
});

test("a pasted link pairs; a wrong one says so", async () => {
  t.p = await t.w.open("homescreen");
  await t.p.goto(`${t.w.app}/`);
  await t.p.fill("#pair-link", "https://example.org/hello");
  await t.p.click("#pair-paste-go");
  assert.ok(await t.p.locator("#pair-paste-error").isVisible());
  await t.p.fill("#pair-link", `  ${await t.w.code()}  `);
  await t.p.click("#pair-paste-go");
  await t.w.letIn(t.p);
  await live(t.p);
});

test("a computer with a full disk lets nobody in, and says so; with room there, the same code is still good", async () => {
  const { dir, child } = t.w.daemon, inTheWay = `${path.join(dir, CLOUD ? "cloud.json" : "devices.json")}.${child.pid}.tmp`; // where it is written first
  const url = await t.w.code();
  t.p = await t.w.open("homescreen");
  fs.mkdirSync(inTheWay);
  await t.p.goto(url);
  if (CLOUD) await assert.rejects(t.w.letIn(t.p), /disk may be full/);
  else await t.p.waitForSelector("#pair-retry:not([hidden])");
  fs.rmdirSync(inTheWay);
  if (!CLOUD) {
    assert.match(await text("#pair-error"), /couldn't write this pairing down\. Its disk may be full\. Make room there, then try again\.$/);
    await t.p.click("#pair-retry");
  }
  await t.w.letIn(t.p); // through Cloud the number that this phone shows is still good
  await live(t.p);
});

test("a phone the computer has forgotten can pair again with one scan", async () => {
  t.p = await t.w.phone();
  const { devices } = await t.w.daemon.call("GET", "/local/status");
  await t.p.goto("about:blank");
  await t.w.daemon.call("POST", "/local/revoke", { id: devices.at(-1).id });
  await t.p.goto(await t.w.code());
  if (CLOUD) { // through a relay it can't tell "forgotten" from "away", so it asks
    await t.p.waitForSelector("#v-switch:not([hidden])");
    assert.match(await t.p.locator("#switch-h").innerText(), /this computer again/);
    assert.equal(await t.p.evaluate(() => location.hash.includes("c=")), false, "the code has left the address");
    await t.p.click("#switch-go");
  } else {
    await t.p.waitForSelector("#v-offer:not([hidden])");
    await t.p.click("#offer-here");
  }
  await t.w.letIn(t.p);
  await live(t.p);
});

test("turning the session off, here or there, leaves it", async () => {
  await shared();
  await t.p.click("#menu");
  await t.p.click(`#turn-off:text-is("Stop sharing it ${CLOUD ? "everywhere" : "at home"}")`);
  await t.p.waitForSelector(`#confirm-text:has-text("${CLOUD ? "No phone and no chat app sees it any more." : "No phone sees it at home any more. If it is open in another way too, it stays open there."}")`);
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector("#v-list:not([hidden])");
  await t.p.waitForSelector("#list-empty:not([hidden])");
  assert.equal((await t.w.daemon.call("GET", "/local/status")).sessions.length, 0);
  t.s = await t.w.session(t.s.sid, { lines: [user(1, "Again")] });
  await openSession(t.p, t.s.sid);
  await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid, why: "turned off with /slash-rc off" });
  await t.p.waitForSelector("#v-list:not([hidden])");
  await t.p.waitForSelector(".toast:has-text('Turned off with /slash-rc off')");
  // It's off as well if the computer can't write that down, which whoever turned it off hears.
  t.s = await t.w.session(t.s.sid, { lines: [user(1, "Again")] });
  await openSession(t.p, t.s.sid);
  const folder = path.join(t.w.daemon.dir, "on"), file = path.join(folder, `${t.s.sid}.json`);
  fs.chmodSync(file, 0o400);
  fs.chmodSync(folder, 0o500);
  try {
    await t.p.click("#menu");
    await t.p.click("#turn-off");
    await t.p.click("#confirm-ok");
    await t.p.waitForSelector(".toast.error:has-text(\"Your computer couldn't write that down\"):has-text('It would be on again after a restart of slash-rc.')");
    await t.p.waitForSelector("#v-list:not([hidden])");
  } finally { fs.chmodSync(folder, 0o700); }
});

test("a revoked phone keeps nothing", async () => {
  await shared();
  await t.p.fill("#input", "a draft");
  await t.p.reload(); // which keeps it
  await live(t.p);
  await until(async () => (await t.p.inputValue("#input")) === "a draft", "the draft to be back");
  const { devices } = await t.w.daemon.call("GET", "/local/status");
  await t.w.daemon.call("POST", "/local/revoke", { id: devices.at(-1).id });
  await t.p.waitForSelector("#v-unpaired:not([hidden])");
  assert.match(await text("#unpaired-why"), /unpaired on the computer/);
  assert.equal(await t.p.locator("#thread [data-id]").count(), 0);
  assert.equal(await t.p.evaluate(() => localStorage.getItem("slash-rc.device") || localStorage.getItem("slash-rc.cloud")), null);
  assert.deepEqual(await t.p.evaluate(() => [Object.keys(sessionStorage).filter((k) => k.includes("draft")), document.getElementById("input").value]), [[], ""]);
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

// With one: signin.test.mjs.
test("an app without an account service has nothing about signing in, and no address leads to any of it. At home that is always so", async () => {
  const none = async (sel = "main") => { assert.doesNotMatch(await t.p.innerText(sel), /sign in|signing in|show a number|add a phone/i); assert.equal(await t.p.locator("#v-signin, #v-add, .start, .news").count(), 0); };
  t.p = await t.w.open("android");
  for (const at of ["", "#/phone", `#in=${"x".repeat(43)}`]) {
    await t.p.goto("about:blank");
    await t.p.goto(`${t.w.app}/${at}`);
    await t.p.waitForSelector("#v-unpaired:not([hidden])");
    assert.equal(await text("#unpaired-h"), "This phone isn't paired");
    await none();
  }
  if (CLOUD) { // a computer that has one shows such a code
    await t.p.goto("about:blank");
    await t.p.goto(writeCode(`${t.w.app}/`, "A".repeat(22), new Uint8Array(32).fill(7), "B".repeat(43)));
    await t.p.click("#offer-here");
    await until(async () => /^That computer is in no slash-rc account yet\. Open the link that it shows below the code, and sign in there\./.test(await text("#unpaired-why")), "the way in");
  }
  const s = await t.w.session("alone", { lines: [user(1, "Hello")], title: "alone" });
  await t.w.pair(t.p);
  await t.p.goto(`${t.w.app}/#/phone`);
  await live(t.p);
  assert.equal(await t.p.locator("#v-list").isVisible(), true);
  await t.p.click('.tabs a[href="#/connections"]');
  await t.p.waitForSelector("#machines > *");
  assert.equal(await t.p.locator("#more").isVisible(), CLOUD);
  if (CLOUD) {
    await t.p.click("#more");
    await none("#another");
  }
  await none("#machines"); // at home a sentence below says what an account is for
  assert.deepEqual(await t.p.evaluate(() => Object.keys(localStorage).filter((k) => /account|signin|came|tried|scanned/.test(k))), []);
  await s.daemon.call("POST", "/local/session/off", { sid: s.sid });
});

test("the page loads from one place, talks to one place, and keeps no conversation", async () => {
  await shared([user(1, "FIXTURE-SECRET-5512")]);
  await t.p.waitForSelector("text=FIXTURE-SECRET-5512");
  assert.deepEqual([...t.p.hosts], [new URL(t.w.app).host]);
  assert.deepEqual([...t.p.sockets], CLOUD ? [t.w.hosted.rig.url] : []);
  const kept = await t.p.evaluate(async () => {
    const files = [];
    let all = JSON.stringify(localStorage) + JSON.stringify(sessionStorage);
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) { files.push(new URL(r.url).pathname); all += await (await caches.match(r)).text(); }
    return { files, all };
  });
  assert.ok(!kept.all.includes("FIXTURE-SECRET-5512"));
  assert.deepEqual(kept.files.filter((f) => f.startsWith("/api")), []);
});
