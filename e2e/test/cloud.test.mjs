// What only the hosted app has to get right: the number, a relay in between that comes and goes, one browser in two tabs, a new
// release, and a page that can talk to nothing but its relay. One engine at a time: E2E_BROWSER, with E2E_LINK=cloud.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { say, user } from "../../test/support/transcripts.mjs";
import { verifyApp } from "../../tools/verify-app.mjs";
import { World, card, live, openSession, suite, until } from "../support.mjs";

const t = suite(test);
const { shared, text } = t;
const confirm = (code) => t.w.daemon.call("POST", "/local/cloud/confirm", { code }, { timeoutMs: 15e3 });
const number = async (page) => {
  await page.waitForSelector("#pair-number:not([hidden])");
  return (await page.locator("#pair-digits").innerText()).replace(/\D/g, "");
};

test("the number: shown on the phone alone, a wrong one doesn't get in, and closing the app doesn't lose the place", async () => {
  await t.w.session("atlas-number", { lines: [user(1, "Hello")] });
  t.p = await t.w.open("homescreen");
  const url = await t.w.code();
  await t.p.goto(url);
  const first = await number(t.p);
  assert.match(first, /^\d{6}$/);
  assert.match(await text("#v-pair"), new RegExp(`/slash-rc confirm ${first}`));
  assert.ok(!t.w.daemon.logText().includes(first), "the computer doesn't write it down");
  const wrong = first === "111111" ? "222222" : "111111";
  assert.match((await confirm(wrong)).message, /isn't the number/);
  assert.ok(await t.p.locator("#pair-number").isVisible());
  // Opened again, as after iOS closed it, it is still the phone that scanned the code.
  await t.p.goto("about:blank");
  await t.p.goto(url);
  const second = await number(t.p);
  assert.notEqual(second, first);
  assert.ok((await confirm(second)).ok);
  await live(t.p);
  await t.p.waitForSelector('a[href="#/s/atlas-number"]');
  assert.equal((await t.w.daemon.call("GET", "/local/status")).devices.length, 1);
  await t.w.daemon.call("POST", "/local/session/off", { sid: "atlas-number" });
});

test("three wrong numbers turn the phone away, and it says what to do", async () => {
  t.p = await t.w.open("homescreen");
  await t.p.goto(await t.w.code());
  const n = await number(t.p), wrong = n === "111111" ? "222222" : "111111";
  for (let i = 0; i < 3; i++) await confirm(wrong);
  await t.p.waitForSelector("#v-unpaired:not([hidden])");
  assert.match(await text("#unpaired-why"), /wrong three times.*\/slash-rc cloud pair/);
});

test("the relay restarts under an open prompt: it can't be answered meanwhile, and then it can, once", async () => {
  await shared();
  const h = t.s.ask("Bash", { command: "make deploy" });
  await card(t.p);
  await t.p.fill("#input", "a draft");
  await t.w.hosted.rig.relay.stop(300);
  await t.p.waitForSelector('#conn[data-state="retry"]');
  assert.ok(await t.p.locator('[data-d="allow"]').isDisabled());
  await t.w.hosted.rig.restart();
  await t.p.waitForSelector('#conn[data-state="live"]', { state: "attached", timeout: 15e3 });
  await card(t.p);
  assert.equal(await t.p.inputValue("#input"), "a draft");
  await t.p.click('.ask:not([data-over]) [data-d="allow"]');
  assert.equal((await h.answer).decision.behavior, "allow");
  await t.p.waitForSelector(".ack.good:has-text('Allowed')");
});

test("two tabs of one browser: the newer one has it, and the older can take it back", async () => {
  await shared();
  const two = await t.p.context().newPage();
  await two.goto(`${t.w.app}/`);
  await live(two);
  await t.p.waitForSelector('#conn[data-state="elsewhere"]');
  assert.match(await text("#banner-text"), /another tab/);
  await t.p.click("#banner-go");
  await live(t.p);
  await two.waitForSelector('#conn[data-state="elsewhere"]');
  assert.equal((await t.w.daemon.call("GET", "/local/status")).phones, 1);
  await two.close();
});

test("the page can talk to its relay and to nothing else", async () => {
  await shared();
  const tried = await t.p.evaluate(async (app) => {
    const blocked = [];
    document.addEventListener("securitypolicyviolation", (e) => blocked.push(e.effectiveDirective));
    const out = {};
    out.fetch = await fetch("https://example.invalid/x").then(() => "sent", () => "refused");
    out.own = await fetch(`${app}/release.json`).then(() => "sent", () => "refused");
    out.socket = await new Promise((r) => { try { const s = new WebSocket("wss://example.invalid/v1"); s.onopen = () => r("open"); s.onerror = () => r("refused"); } catch { r("refused"); } });
    const img = new Image();
    out.image = await new Promise((r) => { img.onload = () => r("loaded"); img.onerror = () => r("refused"); img.src = "https://example.invalid/x.png"; });
    const s = document.createElement("script");
    try { s.textContent = "window.ran = true"; document.head.append(s); } catch { /* trusted types */ }
    out.inline = window.ran ? "ran" : "refused";
    await new Promise((r) => { setTimeout(r, 50); });
    return { out, blocked: [...new Set(blocked)] };
  }, t.w.app);
  assert.deepEqual(tried.out, { fetch: "refused", own: "refused", socket: "refused", image: "refused", inline: "refused" });
  assert.ok(tried.blocked.includes("connect-src") && tried.blocked.includes("img-src"), JSON.stringify(tried.blocked));
  t.p.problems.length = 0; // the browser reports each refusal as an error
});

test("it opens without a network, says so, and a new release is offered to an app that stays open", async () => {
  await shared();
  await t.p.waitForFunction(() => navigator.serviceWorker.controller);
  await t.p.reload(); // now it runs from what the worker keeps, too
  await live(t.p);
  await t.p.goto(`${t.w.app}/release.json`); // being sent elsewhere on the same site doesn't change what it keeps
  assert.match(await t.p.evaluate(() => caches.match("/").then((r) => r.text())), /^<!doctype html>/i);
  await t.p.goto(`${t.w.app}/#/s/${t.s.sid}`);
  await live(t.p);
  await t.w.hosted.close();
  await t.p.reload();
  await live(t.p); // the relay is still there
  assert.equal(await t.p.locator("h1").innerText(), "atlas");
  const old = t.w.hosted.release;
  await t.w.hosted.serve((out) => { // what another release would change
    const sw = path.join(out, "sw.js");
    fs.writeFileSync(sw, fs.readFileSync(sw, "utf8").replace(`"${old}"`, '"another"'));
  });
  await t.p.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  await t.p.waitForSelector(".toast:has-text('slash-rc has a new version')");
  await t.w.hosted.serve();
  t.p.problems.length = 0; // the server was away for a moment
});

test("verify-app tells the app of this checkout from an altered one", async () => {
  t.p = null;
  const good = await verifyApp(t.w.app);
  assert.deepEqual([good.wrong, good.release, good.relay], [[], t.w.hosted.release, t.w.hosted.rig.url]);
  await t.w.hosted.serve((out) => {
    const at = path.join(out, "r", t.w.hosted.release, "app.js");
    fs.appendFileSync(at, "\n// one more line\n");
    const rules = path.join(out, "_serve.json");
    fs.writeFileSync(rules, fs.readFileSync(rules, "utf8").replace("connect-src ws:", "connect-src * ws:"));
  });
  const bad = await verifyApp(t.w.app);
  assert.ok(bad.wrong.some((x) => /app\.js: not the file/.test(x)) && bad.wrong.some((x) => /header content-security-policy/.test(x)), bad.wrong.join("; "));
  await t.w.hosted.serve();
});

test("switching to another computer ends the first pairing, and says so before it does", async () => {
  const other = await World.start();
  try {
    await shared([user(1, "On the first"), say(2, "m2", "Hi.")]);
    // The same hosted app and relay, another computer.
    await other.daemon.stop();
    const { Daemon } = await import("../../test/support/daemon.mjs");
    other.daemon = await Daemon.start({ cloud: { relay: t.w.hosted.rig.url, app: `${t.w.app}/` } });
    await other.session("second", { lines: [user(1, "On the second")] });
    const url = await other.daemon.cloudCode();
    await t.p.goto("about:blank");
    await t.p.goto(url);
    await t.p.waitForSelector("#v-switch:not([hidden])");
    assert.match(await text("#switch-text"), /one computer at a time/);
    await t.p.click("#switch-keep");
    await live(t.p);
    assert.equal((await t.w.daemon.call("GET", "/local/status")).devices.length, 1, "nothing happened yet");
    await t.p.goto("about:blank");
    await t.p.goto(url);
    await t.p.waitForSelector("#v-switch:not([hidden])");
    await live(t.p);
    await t.p.click("#switch-go");
    const n = await number(t.p);
    assert.ok((await other.daemon.call("POST", "/local/cloud/confirm", { code: n }, { timeoutMs: 15e3 })).ok);
    await live(t.p);
    await openSession(t.p, "second");
    await t.p.waitForSelector("text=On the second");
    await until(async () => (await t.w.daemon.call("GET", "/local/status")).devices.length === 0, "the first computer to forget it");
  } finally {
    await other.stop();
  }
});
