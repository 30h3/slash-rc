// Several computers in one browser, through slash-rc Cloud: "workbench", which every test pairs first, and "build-box". Both are real, behind one real relay.
// What is said, chosen or answered for one of them never gets to the other.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sleep } from "../../test/support/daemon.mjs";
import { png } from "../../test/support/pictures.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { ENGINE, World, card, live, openSession, suite, until, wire } from "../support.mjs";

let box; // build-box
const t = suite(test, async () => {
  const w = await World.start();
  box = await w.another("build-box");
  return w;
});
const { text } = t, bench = () => t.w.daemon;
const status = (d) => d.call("GET", "/local/status"), phones = async (d) => (await status(d)).devices.length;
test.afterEach(async () => {
  for (const d of [bench(), box]) {
    if (d.over) await d.up();
    const { sessions, devices } = await status(d);
    for (const { sid } of sessions) await d.call("POST", "/local/session/off", { sid });
    for (const { id } of devices) await d.call("POST", "/local/revoke", { id });
    await d.kill(); // a computer takes so many calls in one go, and then one a second (CALLS in lib/cloud/host.mjs). Tests are quicker
    await d.up();
  }
});

const LINES = [user(1, "Hello"), say(2, "m2", "Hi.")];
const session = (d, sid, title = sid) => d.session(sid, { scope: "cloud", lines: LINES, title });
// A page that is paired with both, and the session "nightly" on build-box beside this test's own on workbench. It shows the list.
async function both({ sid = "nightly", title = "Nightly build", ...how } = {}) {
  await t.shared(LINES, how);
  const s = await session(box, sid, title);
  await t.w.pairToo(t.p, box);
  await shows([BOX, `${title}: Not reachable`, BENCH, "atlas: Not reachable"]);
  return s;
}
const BOX = "# build-box Connected", BENCH = "# workbench Connected";

// What the list says, line by line. "!" stands before what needs somebody, above all computers, "#" before a computer's name.
const list = (page = t.p) => page.evaluate(() => {
  const says = (n) => (n && !n.closest("[hidden]") ? [n.textContent.replace(/\s+/g, " ").trim()] : []), row = (a) => `${says(a.querySelector(".name"))}: ${says(a.querySelector(".state"))}`;
  return [...[...document.querySelectorAll("#sessions a")].map((a) => `! ${row(a)}, ${says(a.querySelector(".path"))}`),
    ...[...document.querySelectorAll("#by-computer .group")].flatMap((g) => [`# ${says(g.querySelector("h3"))} ${says(g.querySelector(".conn"))}`, ...says(g.querySelector(".why p")).map((x) => `? ${x}`), ...[...g.querySelectorAll("a")].map(row), ...says(g.querySelector(".note")).map((x) => `(${x})`)])];
});
const shows = (want, page = t.p, ms) => until(async () => JSON.stringify(await list(page)) === JSON.stringify(want), "the list", ms).catch(async () => assert.deepEqual(await list(page), want));
const row = (title, page = t.p) => page.click(`#v-list a:has(.name:text-is("${title}"))`);
const open = async (title, page = t.p) => { await row(title, page); await page.waitForSelector("#thread:not([hidden])"); };
const back = async (page = t.p) => { await page.click("#back"); await page.waitForSelector("#v-list:not([hidden])"); };
const kept = (page = t.p) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("slash-rc.cloud")).sort());
const first = (page = t.p) => page.evaluate(() => JSON.parse(localStorage.getItem("slash-rc.cloud")));
const number = async (page = t.p) => { await page.waitForSelector("#pair-number:not([hidden])"); return (await page.locator("#pair-digits").innerText()).replace(/\D/g, ""); };
const scan = async (d, page = t.p) => { await page.goto("about:blank"); await page.goto(await d.cloudCode()); };
const settings = async (name) => { // of one computer, by way of the list of all of them
  await t.p.click("#menu");
  await t.p.click(`#computer-list button:has(b:text-is("${name}"))`);
  await t.p.waitForSelector("#phone-actions:not([hidden])");
};

test("one more computer: it asks first, nothing changes for the first one, and each has its sessions under its name", async () => {
  await t.shared();
  await session(box, "nightly", "Nightly build");
  const was = await first(), room = (await box.cloudCode()).split("#")[1].match(/[A-Za-z0-9_-]{22}/)[0];
  await t.p.evaluate((at) => sessionStorage.setItem(`slash-rc.draft.${at}/nightly`, "for one that was there before"), room);
  await scan(box);
  await t.p.waitForSelector("#v-switch:not([hidden])");
  assert.deepEqual([await text("#switch-h"), await text("#switch-text")], ["Pair one more computer?", "This browser is paired with workbench. That doesn't change: you'll see the sessions of both."]);
  assert.equal(await t.p.locator("#conn").isVisible(), false, "the page is about the other one");
  await t.p.click("#switch-keep");
  await t.p.waitForSelector("#v-list:not([hidden])");
  assert.equal(await t.p.evaluate(() => location.hash), "#/", "the key doesn't stay in the address");
  assert.deepEqual([await phones(box), await kept()], [0, ["slash-rc.cloud"]], "nothing happened yet");
  assert.ok(await t.p.locator("#sessions a").isVisible(), "with one computer it is one list, as ever");
  assert.equal(await t.p.locator("#by-computer .group").count(), 0);

  await t.w.pairToo(t.p, box);
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"]);
  assert.match(await text(".toast"), /^Paired with build-box/);
  assert.equal(await t.p.locator("#conn").isVisible(), false, "each says for itself how its connection stands");
  const [, further] = await kept();
  assert.match(further, /^slash-rc\.cloud\.[A-Za-z0-9_-]{22}$/);
  assert.deepEqual({ ...(await first()), seen: was.seen }, was, "the first pairing is where it was, and as it was");
  assert.deepEqual([await phones(bench()), await phones(box)], [1, 1]);
  await t.p.reload();
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"]);
  await open("Nightly build");
  assert.equal(await t.p.evaluate(() => location.hash), `#/s/nightly@${room}`);
  assert.equal(await t.p.inputValue("#input"), "", "nothing is left there of an earlier one");
  assert.equal(await t.p.locator("#conn").isVisible(), true);
  await t.p.reload();
  await t.p.waitForSelector("#thread:not([hidden])");
  assert.equal(await text("#name"), "Nightly build");
  await back();
  await openSession(t.p, t.s.sid); // at the address that it always had
  await t.p.evaluate(() => { location.hash = "#/s/nightly@AAAAAAAAAAAAAAAAAAAAAA"; }); // of a computer that this browser doesn't know
  await t.p.waitForSelector("#v-list:not([hidden])");
  assert.equal(await t.p.evaluate(() => location.hash), "#/");
});

test("a pairing that somebody gives up leaves nothing, here or there, whichever way they go", async () => {
  await t.shared();
  for (const away of [() => t.p.click("#pair-stop"), () => t.p.goBack()]) {
    await t.p.goto(`${t.w.app}/#/connections`);
    await t.p.waitForSelector("#v-connections:not([hidden])");
    await t.p.click("#more");
    await t.p.fill("#more-link", "https://example.org/");
    await t.p.click("#pair-more-go");
    assert.match(await text("#pair-more-error"), /isn't a pairing link/);
    await t.p.fill("#more-link", await box.cloudCode());
    await t.p.keyboard.press("Enter");
    const n = await number(); // pasting it was the decision
    await away();
    await t.p.waitForSelector("#v-pair", { state: "hidden" });
    await sleep(300);
    const said = await box.call("POST", "/local/confirm", { code: n }, { timeoutMs: 15e3 });
    assert.equal(said.ok, false, "its number is worth nothing any more");
    assert.deepEqual([await phones(box), await kept(), await t.p.locator("#v-pair").isVisible()], [0, ["slash-rc.cloud"], false]);
  }
  await live(t.p);
});

test("what needs somebody stands above all, from every computer, what has waited longest first; an answer goes to the one that asked", async () => {
  const s = await both(), one = s.ask("Bash", { command: "make release" });
  await until(async () => (await list())[0].startsWith("! Nightly"), "the first one");
  await sleep(20);
  const two = t.s.ask("Bash", { command: "npm test" });
  await shows(["! Nightly build: Needs you, build-box · Claude Code", "! atlas: Needs you, workbench · Claude Code", BOX, "(Nothing else is shared.)", BENCH, "(Nothing else is shared.)"]);
  assert.equal(await t.p.title(), "(2) slash-rc");
  await open("Nightly build");
  await card(t.p);
  assert.match(await text(".ask:not([data-over])"), /make release/);
  assert.match(await text(".ask:not([data-over])"), /Connected to build-box/);
  await t.p.click('.ask:not([data-over]) [data-d="allow"]');
  assert.equal((await one.answer).decision.behavior, "allow");
  await back();
  await shows(["! atlas: Needs you, workbench · Claude Code", BOX, "Nightly build: Not reachable", BENCH, "(Nothing else is shared.)"]);
  assert.equal(await t.p.title(), "(1) slash-rc");
  assert.equal(await Promise.race([two.answer, sleep(300).then(() => "still open")]), "still open");
  two.cancel();
});

test("nothing goes to another computer, also if both have a session with the same id", async () => {
  await t.shared();
  const { sid } = t.s, twin = await session(box, sid, "Its twin"), here = t.s.courier("c1"), there = twin.courier("c2"), field = t.p.locator("#input");
  await t.w.pairToo(t.p, box);
  await shows([BOX, "Its twin: Ready", BENCH, "atlas: Ready"]);
  const choose = () => t.p.setInputFiles("#file", { name: "one.png", mimeType: "image/png", buffer: png(40, 40) }), along = () => t.p.locator("#along .pic").count();
  // What is written and chosen stays with the session it is for.
  await open("atlas");
  await field.fill("Words for workbench");
  await choose();
  await until(async () => (await along()) === 1, "the picture");
  await back();
  await open("Its twin");
  assert.deepEqual([await field.inputValue(), await along()], ["", 0]);
  await field.fill("Words for build-box");
  await back();
  await t.p.reload();
  await shows([BOX, "Its twin: Ready", BENCH, "atlas: Ready"]);
  await open("atlas");
  await until(async () => (await along()) === 1, "the picture that was kept");
  assert.equal(await field.inputValue(), "Words for workbench");
  await back();
  await open("Its twin");
  assert.deepEqual([await field.inputValue(), await along()], ["Words for build-box", 0]);
  await t.p.click("#send");
  await until(() => there.got.length === 1, "build-box to have it");
  assert.match(there.got[0].text, /Words for build-box$/);
  assert.equal(await t.p.locator("#thread >> text=Words for build-box").count(), 1);
  await back();
  await open("atlas");
  assert.equal(await t.p.locator("#thread >> text=Words for build-box").count(), 0);
  await sleep(800); // the button takes no taps right after it has changed what it does
  await t.p.click("#send:not([disabled])");
  await until(() => here.got.length === 1, "workbench to have it");
  assert.match(here.got[0].text, /Words for workbench/);
  assert.equal(there.got.length, 1);

  // Both ask at once, and the answer to one leaves the other open.
  const mine = t.s.ask("Bash", { command: "echo workbench" }), its = twin.ask("Bash", { command: "echo build-box" });
  await card(t.p);
  assert.match(await text(".ask:not([data-over])"), /echo workbench/);
  await t.p.click('.ask:not([data-over]) [data-d="deny"]');
  assert.equal((await mine.answer).decision.behavior, "deny");
  await back();
  assert.match((await list())[0], /^! Its twin: Needs you, build-box/);
  await open("Its twin");
  await card(t.p);
  assert.match(await text(".ask:not([data-over])"), /echo build-box/);
  its.cancel();

  // Closed on one of them, it goes on at the other, with what stands in its box.
  await field.fill("Still here");
  await bench().call("POST", "/local/session/off", { sid });
  await sleep(300);
  assert.deepEqual([await text("#name"), await field.inputValue()], ["Its twin", "Still here"]);
  here.running = there.running = false;
});

test("each computer has a number of its own for this phone, and whoever types it at one of them says nothing to the other", async () => {
  await both();
  for (const d of [bench(), box]) await t.w.letInBefore("Android phone", d);
  await t.p.click('#tabs a[href="#/connections"]');
  const ask = (name) => t.p.locator(`#machines button:has-text("Manage ${name} from this phone")`), waits = async () => Promise.all([bench(), box].map(async (d) => (await status(d)).waits));
  await ask("workbench").waitFor({ timeout: 25e3 });
  await ask("build-box").click({ timeout: 25e3 });
  await t.p.waitForSelector("#own-number:not([hidden])");
  assert.deepEqual([await text("#own-where"), await waits()], ["Type this in a session on build-box:", [false, true]]);
  const code = await t.p.textContent("#own-number pre b"), typed = (d) => d.call("POST", "/local/confirm", { code });
  assert.equal((await typed(bench())).ok, false);
  assert.equal(await t.p.locator("#own-number").isVisible(), true);
  assert.equal((await typed(box)).ok, true);
  await t.p.waitForSelector("#own", { state: "hidden" });
  assert.match(await text(".toast"), /^This phone manages build-box now/);
  assert.deepEqual([await ask("build-box").isVisible(), await ask("workbench").isVisible()], [false, true]);
  // Unpaired there while its sheet is open: the sheet goes with that computer.
  await ask("workbench").click();
  await t.p.waitForSelector("#own-number:not([hidden])");
  await bench().call("POST", "/local/revoke", { id: (await status(bench())).devices[0].id });
  await t.p.waitForSelector("#own", { state: "hidden" });
  assert.deepEqual([await t.p.locator("#v-connections").isVisible(), (await t.p.locator("#machines h3").allInnerTexts()).map((s) => s.replace(/\s+/g, " "))], [true, ["build-box Connected"]]);
});

test("what was on its way to a computer when it went away comes back to that one alone", async () => {
  await t.shared(LINES, { before: async (p) => { p.wire = await wire(p); } });
  const { sid } = t.s, twin = await session(box, sid, "Its twin"), here = t.s.courier("c1"), there = twin.courier("c2"), w = t.p.wire;
  await t.w.pairToo(t.p, box);
  await shows([BOX, "Its twin: Ready", BENCH, "atlas: Ready"]);
  await open("atlas");
  w.lose = "request"; // on the way to workbench, and its connection with it
  await t.p.fill("#input", "Only for workbench");
  await t.p.click("#send");
  await until(() => w.lost === 1, "it to be lost");
  await back();
  await open("Its twin");
  await sleep(400);
  assert.equal(await t.p.locator("text=Only for workbench").count(), 0);
  await back();
  await shows([BOX, "Its twin: Ready", BENCH, "atlas: Ready"]);
  await open("atlas");
  await t.p.waitForSelector("text=Not sent: it");
  await t.p.reload();
  await t.p.waitForSelector("text=Not sent: it");
  await t.p.click("text=Send again");
  await until(() => here.got.length === 1, "workbench to have it");
  assert.match(here.got[0].text, /Only for workbench$/);
  assert.deepEqual(there.got, []);
  here.running = there.running = false;
});

test("one computer goes away: its sessions can still be read, and say so. The others go on, and it comes back by itself or when asked", async () => {
  const s = await both(), one = s.ask("Bash", { command: "make release" }), two = t.s.ask("Bash", { command: "npm test" });
  await until(async () => (await t.p.title()) === "(2) slash-rc", "both to ask");
  await open("Nightly build");
  await back();
  await t.p.click('#tabs a[href="#/connections"]');
  await until(async () => /build-box.*Android phone, this one/s.test(await text("#machines")), "what is connected there");
  await t.p.click('#tabs a[href="#/"]');
  await box.kill();
  const AWAY = "? It has to be awake and online, with a session shared by /slash-rc cloud. If you removed this phone there, pair it again.";
  await shows(["! atlas: Needs you, workbench · Claude Code", "# build-box Not connected", AWAY, "Nightly build: Not connected", BENCH, "(Nothing else is shared.)"], t.p, 40e3);
  assert.equal(await t.p.title(), "(1) slash-rc", "what can't be answered doesn't call");
  assert.equal(await t.p.locator("#banner").isVisible(), false, "it isn't about all of them");
  await open("Nightly build");
  assert.match(await text("#thread"), /Hi\./);
  assert.match(await text("#banner-text"), /^build-box isn't connected\. It has to be awake/);
  assert.equal(await t.p.locator("#send").isDisabled(), true);
  await back();
  await t.p.click('#tabs a[href="#/connections"]');
  await until(async () => /build-box.*How it was .*when build-box was connected/s.test(await text("#machines")), "what was known last");
  await t.p.click('#tabs a[href="#/"]');
  await open("atlas"); // meanwhile the other one is as it was
  await card(t.p);
  await t.p.click('.ask:not([data-over]) [data-d="allow"]');
  assert.equal((await two.answer).decision.behavior, "allow");
  await back();
  await box.up();
  await t.p.click("#by-computer .why:not([hidden]) .btn"); // Try now
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"], t.p, 30e3);
  one.cancel();
});

test("no way to any of them: that is said once, above all", async () => {
  await both();
  await t.w.hosted.rig.relay.stop(500);
  await t.p.waitForSelector("#banner:not([hidden])", { timeout: 40e3 });
  assert.match(await text("#banner-text"), /^Couldn't reach slash-rc Cloud\. Check this phone's internet connection\.$/);
  await shows(["# build-box Not connected", "Nightly build: Not connected", "# workbench Not connected", "atlas: Not connected"], t.p, 40e3);
  await t.p.click('#tabs a[href="#/connections"]');
  assert.deepEqual([await t.p.locator("#banner").isVisible(), await t.p.locator("#machines .why:not([hidden])").count()], [true, 0]);
  await t.w.hosted.rig.restart();
  await t.p.click("#banner-go");
  await t.p.click('#tabs a[href="#/"]');
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"], t.p, 40e3);
  assert.equal(await t.p.locator("#banner").isVisible(), false);
});

test("unpaired from one, here or there: the others stay, and nothing of it does", async () => {
  await both();
  await open("Nightly build");
  await t.p.fill("#input", "A draft for build-box");
  await back();
  await t.p.click("#menu");
  assert.equal(await text("#settings-h"), "Settings");
  assert.deepEqual(await t.p.$$eval("#computer-list li", (all) => all.map((n) => n.innerText.replace(/\s+/g, " ").trim())), ["build-box Connected", "workbench Connected"]);
  assert.deepEqual([await t.p.locator("#phone-actions").isVisible(), await t.p.locator("#notify").isVisible()], [false, false], "that is for each of them");
  await t.p.click('#computer-list button:has(b:text-is("build-box"))');
  assert.equal(await text("#settings-h"), "build-box");
  assert.equal(await t.p.evaluate(() => document.activeElement.id), "settings-h", "the button that had the focus is gone");
  await t.p.click("#unpair");
  await t.p.waitForSelector("#confirm[open]");
  assert.deepEqual([await text("#confirm-h"), await text("#confirm-text")], ["Unpair this phone from build-box?", "It won't see or control the sessions there until you pair it again with a new code."]);
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector("#sessions a"); // one computer, one list
  await t.p.waitForSelector('.toast:has-text("Unpaired from build-box")');
  assert.equal(await t.p.locator("#by-computer .group").count(), 0);
  assert.deepEqual([await phones(box), await phones(bench()), await kept()], [0, 1, ["slash-rc.cloud"]]);
  assert.deepEqual(await t.p.evaluate(() => Object.keys(sessionStorage).filter((k) => /draft|outbox|along|for/.test(k))), []);
  await live(t.p);

  // The first one goes, by a command there. The further one stays where it is, and the next one takes the place that is free.
  await t.w.pairToo(t.p, box);
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"]);
  const [, further] = await kept();
  await open("atlas");
  await bench().call("POST", "/local/revoke", { id: (await status(bench())).devices[0].id });
  await t.p.waitForSelector('.toast:has-text("Unpaired from workbench")');
  assert.match(await text('.toast:has-text("workbench")'), /This phone was unpaired on the computer\./);
  await t.p.waitForSelector("#sessions a >> text=Nightly build");
  assert.deepEqual(await kept(), [further]);
  await t.p.reload();
  await t.p.waitForSelector("#sessions a >> text=Nightly build");
  await t.w.pairToo(t.p, bench());
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"]);
  assert.deepEqual(await kept(), ["slash-rc.cloud", further]);
});

test("unpaired here and there at the same moment: that one goes, once", async () => {
  let w;
  await both({ before: async (p) => { w = await wire(p); } });
  await settings("build-box");
  w.hold(); // what this phone asks for doesn't get there any more
  await t.p.click("#unpair");
  await t.p.click("#confirm-ok");
  await until(() => w.held > 0, "it to ask");
  await box.call("POST", "/local/revoke", { id: (await status(box)).devices[0].id });
  await t.p.waitForSelector('.toast:has-text("Unpaired from build-box")');
  await sleep(500);
  w.release();
  await t.p.waitForSelector("#sessions a >> text=atlas");
  assert.deepEqual([await kept(), await t.p.locator("#v-unpaired").isVisible()], [["slash-rc.cloud"], false]);
  await live(t.p);
});

test("a pairing from before there could be several goes on, and the version from before finds it again", async () => {
  await t.shared();
  // As 0.4.0 writes it, and all that it reads.
  const old = await t.p.evaluate(() => {
    const { v, relay, room, computer, id, key, route, peer, psk } = JSON.parse(localStorage.getItem("slash-rc.cloud")), d = JSON.stringify({ v, relay, room, computer, id, key, route, peer, psk });
    localStorage.setItem("slash-rc.cloud", d);
    sessionStorage.setItem("slash-rc.draft.atlas", "from before");
    return d;
  });
  await t.p.reload();
  await live(t.p);
  await session(box, "nightly", "Nightly build");
  await t.w.pairToo(t.p, box);
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"]);
  const now = await first();
  assert.deepEqual(Object.fromEntries(Object.keys(JSON.parse(old)).map((k) => [k, now[k]])), JSON.parse(old));
  assert.equal(await phones(bench()), 1, "it was never paired anew");
});

test("two tabs: the newer one has all of them, and what one pairs or unpairs the other one shows", async () => {
  await both();
  const two = await t.p.context().newPage();
  await two.goto(`${t.w.app}/`);
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"], two);
  const THERE = ["# build-box In use elsewhere", "Nightly build: Not connected", "# workbench In use elsewhere", "atlas: Not connected"];
  await shows(THERE);
  assert.equal(await text("#banner-text"), "slash-rc is open in another tab or window of this browser.");
  await t.p.click("#banner-go");
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"]);
  await shows(THERE, two);

  // Unpaired in one tab, it is gone from the other, and what it had there is left alone.
  await settings("build-box");
  await t.p.click("#unpair");
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector("#sessions a");
  await two.waitForFunction(() => !document.querySelector("#by-computer .group"));
  assert.match(await two.locator("#banner-text").innerText(), /another tab/);

  // Paired in one, it is in the other, which leaves it there until somebody wants it here.
  await t.w.pairToo(t.p, box);
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"]);
  await shows(["# build-box In use elsewhere", "# workbench In use elsewhere", "atlas: Not connected"], two);
  await two.click("#banner-go");
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"], two);
  await two.close();
});

test("a tab that was asleep while another one put a new pairing in place of the old one: its words don't go to that one", async () => {
  await t.shared();
  const { sid } = t.s, twin = await session(box, sid, "Its twin");
  await t.p.fill("#input", "Words for workbench");
  const { p: one } = t;
  await one.goto("about:blank"); // it hears of nothing
  const two = await one.context().newPage();
  await two.goto(`${t.w.app}/`);
  await live(two);
  await two.click("#menu");
  await two.click("#unpair");
  await two.click("#confirm-ok");
  await two.waitForSelector("#v-unpaired:not([hidden])");
  await two.fill("#pair-link", await box.cloudCode());
  await two.click("#pair-paste button");
  await t.w.letIn(two, box);
  await live(two);
  assert.deepEqual(await kept(two), ["slash-rc.cloud"], "it has the first one's place now");
  await two.close();
  await one.goBack();
  await live(one);
  await one.waitForSelector("#thread:not([hidden])");
  assert.deepEqual([await text("#name"), await one.inputValue("#input")], ["Its twin", ""]);
  assert.equal(twin.sid, sid);
});

test("two computers with one name are told apart by when they were paired", async () => {
  const other = await t.w.another("workbench");
  await t.shared();
  await session(other, "second", "On the other one");
  await t.w.pairToo(t.p, other);
  await until(async () => (await list()).filter((l) => /^#.* Connected$/.test(l)).length === 2 && (await list()).length === 4, "both");
  const said = await list();
  assert.match(said[0], /^# workbench, paired at \d+:\d\d\s?[AP]M Connected$/);
  assert.match(said[2], /^# workbench, paired at \d+:\d\d\s?[AP]M Connected$/);
  assert.deepEqual([said[1], said[3]], ["atlas: Not reachable", "On the other one: Not reachable"], "the one that was paired first comes first");
  await other.stop();
});

test("a code of one that is paired already says so, and one of a computer that doesn't know this phone any more pairs it again in its place", async () => {
  await both();
  const [, further] = await kept(), had = await t.p.evaluate((k) => JSON.parse(localStorage.getItem(k)).id, further);
  await scan(box); // which first asks its computer whether the old one still works
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"]);
  assert.equal(await t.p.locator("#v-switch").isVisible(), false);
  await t.p.click('#tabs a[href="#/connections"]');
  await t.p.click("#more");
  await t.p.fill("#more-link", await box.cloudCode());
  await t.p.click("#pair-more-go");
  await t.p.waitForSelector('.toast:has-text("already paired with build-box")');
  assert.equal(await phones(box), 1);

  // Forgotten there while the phone wasn't looking.
  await t.p.goto("about:blank");
  await box.call("POST", "/local/revoke", { id: had });
  await t.p.goto(await box.cloudCode());
  await t.p.waitForSelector("#v-switch:not([hidden])", { timeout: 20e3 });
  assert.deepEqual([await text("#switch-h"), await text("#switch-go")], ["Pair with this computer again?", "Pair again"]);
  assert.match(await text("#switch-text"), /^build-box isn't answering this phone\./);
  await t.p.click("#switch-go");
  await t.w.letIn(t.p, box);
  await shows([BOX, "Nightly build: Not reachable", BENCH, "atlas: Not reachable"]);
  assert.deepEqual(await kept(), ["slash-rc.cloud", further]);
  assert.notEqual(await t.p.evaluate((k) => JSON.parse(localStorage.getItem(k)).id, further), had);
});

test("in Safari one more computer can go into the app on the Home Screen: it says how", async () => {
  t.s = await t.w.session("atlas-safari", { lines: LINES, title: "atlas" });
  t.p = await t.w.phone("safari");
  await scan(box);
  await t.p.waitForSelector("#v-switch:not([hidden])");
  await t.p.click("#switch-home summary");
  assert.match(await text("#switch-home"), /open slash-rc from your Home Screen, tap Connections and the button at the end of the page, and paste it there/);
  assert.match(await t.p.evaluate(() => location.hash), /^#/, "the link that is copied is the one in the address");
  await t.p.click("#switch-go");
  await t.w.letIn(t.p, box);
  await until(async () => (await phones(box)) === 1, "it to be paired");
});

test("a notification that is tapped opens what waits on the computer it is from", async () => {
  const s = await both(), [, further] = await kept(), one = t.s.ask("Bash", { command: "npm test" });
  await until(async () => (await t.p.title()) === "(1) slash-rc", "the older one");
  const two = s.ask("Bash", { command: "make release" });
  await until(async () => (await t.p.title()) === "(2) slash-rc", "the newer one");
  await t.p.evaluate((room) => { location.hash = `#/next/${room}`; }, further.split(".").at(-1));
  await t.p.waitForSelector(".ask >> text=make release");
  assert.equal(await text("#name"), "Nightly build");
  await t.p.goto("about:blank");
  await t.p.goto(`${t.w.app}/#/next`); // from the first one, as ever; and the app was closed
  await t.p.waitForSelector(".ask >> text=npm test");
  assert.equal(await text("#name"), "atlas");
  one.cancel();
  two.cancel();
});

// A browser without a window has no notifications, so what it would do is played here: one subscription for each registration, bound to one key.
const NOTIFY = () => {
  if (location.protocol === "about:") return;
  const all = () => JSON.parse(localStorage.getItem("test.push") || "{}"), own = (reg) => new URL(reg.scope).pathname; // for every tab
  const keep = (scope, what) => localStorage.setItem("test.push", JSON.stringify({ ...all(), [scope]: what })); // undefined: it isn't there any more
  Object.defineProperty(Notification, "permission", { get: () => "granted" });
  Notification.requestPermission = async () => "granted";
  const registrations = new WeakMap(), manager = Object.getOwnPropertyDescriptor(ServiceWorkerRegistration.prototype, "pushManager").get;
  Object.defineProperty(ServiceWorkerRegistration.prototype, "pushManager", { get() { const m = manager.call(this); registrations.set(m, this); return m; } });
  const sub = (scope) => { const s = all()[scope]; return s ? { endpoint: s.endpoint, options: { applicationServerKey: Uint8Array.from(s.key).buffer }, unsubscribe: async () => { keep(scope); return true; } } : null; };
  PushManager.prototype.getSubscription = async function get() { return sub(own(registrations.get(this))); };
  PushManager.prototype.subscribe = async function subscribe({ applicationServerKey: key }) {
    const scope = own(registrations.get(this)), had = all()[scope];
    if (localStorage.getItem("test.refuse") && scope !== "/") throw new DOMException("Registration failed", "NotAllowedError");
    if (had && String(had.key) !== String([...key])) throw new DOMException("another key", "InvalidStateError");
    keep(scope, { key: [...key], endpoint: `https://fcm.googleapis.com/fcm/send/${encodeURIComponent(scope)}${Math.random()}` });
    return sub(scope);
  };
};
const pushes = () => t.p.evaluate(() => Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem("test.push") || "{}")).map(([scope, { endpoint }]) => [scope, endpoint])));
const written = (d) => { try { return Object.values(JSON.parse(fs.readFileSync(path.join(d.dir, "push.json"), "utf8")).phones).map((p) => p.address); } catch { return []; } };
const bell = async (name) => { // switches them for that computer, and returns what it says then
  await settings(name);
  await t.p.waitForSelector("#notify-go:not([hidden])");
  await sleep(200); // it has asked the computer by then
  const was = await text("#notify-text");
  await t.p.click("#notify-go");
  await until(async () => (await text("#notify-text")) !== was, "an answer");
  const says = await text("#notify-text");
  await t.p.keyboard.press("Escape");
  return says;
};

test("notifications: each computer has a subscription of its own, and one that a browser refuses leaves the others alone", { skip: ENGINE !== "chromium" && "its workers can't be played here" }, async () => {
  await both({ before: (p) => p.addInitScript(NOTIFY) });
  const [, further] = await kept(), scope = `/c/${further.split(".").at(-1)}/`;
  assert.match(await bell("workbench"), /^On\./);
  assert.deepEqual(Object.keys(await pushes()), ["/"], "the first one's is where it always was");
  await t.p.evaluate(() => localStorage.setItem("test.refuse", "1"));
  assert.equal(await bell("build-box"), "This browser didn't set them up for one more computer. Those of your other computers go on as they were.");
  assert.deepEqual([written(bench()).length, written(box).length, Object.keys(await pushes())], [1, 0, ["/"]]);
  const scopes = () => t.p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => new URL(r.scope).pathname).sort());
  await until(async () => (await scopes()).join() === "/", "what couldn't be used to be gone");
  await t.p.evaluate(() => localStorage.removeItem("test.refuse"));
  assert.match(await bell("build-box"), /^On\./);
  const all = await pushes();
  assert.deepEqual([written(bench()), written(box)], [[all["/"]], [all[scope]]], "each computer has its own address, and no other");
  assert.deepEqual(await scopes(), ["/", scope]);
  await t.p.click("#menu");
  await until(async () => (await text("#computer-list")).match(/Notifications on/g)?.length === 2, "both to say so");
  await t.p.keyboard.press("Escape");

  // Off for one of them, and gone with the pairing: the other one's go on each time.
  assert.match(await bell("workbench"), /^Off\./);
  assert.deepEqual([written(bench()), Object.keys(await pushes())], [[], [scope]]);
  assert.match(await bell("workbench"), /^On\./);
  await settings("build-box");
  await t.p.click("#unpair");
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector("#sessions a");
  await until(async () => (await scopes()).join() === "/", "its registration to be gone");
  const { "/": mine, ...others } = await pushes();
  assert.deepEqual([written(box), others, written(bench())], [[], {}, [mine]]);
});

// A tab that a phone has put to sleep hears of nothing, and then of all of it at once.
const DEAF = () => addEventListener("storage", (e) => { if (window.deaf) e.stopImmediatePropagation(); });
const sleeps = (page, on) => page.evaluate((x) => { window.deaf = x; }, on);

test("a tab that hears late of what another one did leaves that one's pairing and its notifications alone", async () => {
  const before = async (p) => { await p.addInitScript(DEAF); if (ENGINE === "chromium") await p.addInitScript(NOTIFY); };
  await t.shared(LINES, { before });
  await session(box, "nightly", "Nightly build");
  const { p: one } = t, two = await one.context().newPage(), pair = async (page, d) => {
    await page.fill("#pair-link", await d.cloudCode());
    await page.click("#pair-paste button");
    await t.w.letIn(page, d);
  };
  const leaves = async (page) => {
    await page.click("#menu");
    await page.click("#unpair");
    await page.click("#confirm-ok");
    await page.waitForSelector("#v-unpaired:not([hidden])");
  };
  await before(two);
  await two.goto(`${t.w.app}/`);
  await live(two);
  await sleeps(one, true);
  await leaves(two);
  await pair(two, box);
  await live(two);
  if (ENGINE === "chromium") {
    await two.click("#menu");
    await two.click("#notify-go:not([hidden])");
    await until(async () => /^On\./.test(await two.locator("#notify-text").innerText()), "them to be on");
    await two.keyboard.press("Escape");
  }
  await sleeps(one, false);
  await two.evaluate(() => localStorage.setItem("test.tick", "1"));
  await until(async () => /in another tab/.test(await one.locator("#banner-text").innerText()), "it to have noticed");
  await sleep(300);
  assert.deepEqual([await kept(two), (await first(two)).computer], [["slash-rc.cloud"], "build-box"]);
  if (ENGINE === "chromium") assert.deepEqual([Object.keys(await pushes()), written(box).length], [["/"], 1]);

  // It pairs without having heard that the first place isn't free any more.
  await leaves(two);
  await one.waitForSelector("#v-unpaired:not([hidden])");
  await sleeps(one, true);
  await pair(two, box);
  await live(two);
  await pair(one, bench());
  assert.deepEqual([(await kept(one)).length, (await first(one)).computer], [2, "build-box"], "the one that is there stays");
  await two.close();
});
