// What is connected, and how it is ended from the phone: the Connections tab, and in a session where it is open. The computer is a real one, a relay is as
// well, and Slack and Discord are stand-ins behind a company's hub. Who may do what is in test/connections.test.mjs and relay/test/connections.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tempDir } from "../../test/support/daemon.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { startChats } from "../chats.mjs";
import { CLOUD, ROOT, World, live, openSession, suite, until, wire } from "../support.mjs";

const cloud = { skip: !CLOUD && "a phone at home only sees what is connected at home" }, home = { skip: CLOUD && "it is about the page that comes from the computer" };
const HELLO = [user(1, "Hello"), say(2, "m2", "Hi.")];
const ending = [];
let chats;
const t = suite(test, async () => {
  if (CLOUD) chats = await startChats({ after: (f) => ending.push(f) });
  return World.start(chats?.config);
});
test.after(async () => { for (const f of ending.reverse()) await f(); });
test.afterEach(async () => { for (const { sid } of (await status()).sessions) await t.w.daemon.call("POST", "/local/session/off", { sid }); });
const { text } = t;
const shared = async (...how) => { // after each test nobody is let in any more
  await t.shared(...how);
  await chats?.letIn(t.w.daemon, "slack", "discord");
};

const status = (d = t.w.daemon) => d.call("GET", "/local/status");
const phones = async () => (await status()).devices.filter((d) => ["lan", "cloud"].includes(d.via));
const scopes = async (sid = t.s.sid) => Object.entries((await status()).sessions.find((s) => s.sid === sid)?.scopes || {}).filter(([, on]) => on).map(([k]) => k);
const chat = (sid, app, title = "atlas") => t.w.daemon.call("POST", "/local/session/on", { sid, scope: app, title, cwd: `/work/${title}` });
const connections = async (page = t.p) => {
  if (!(await page.locator("#tabs").isVisible())) await page.click("#back");
  await page.click('#tabs a[href="#/connections"]');
  await page.waitForSelector("#machines li");
};
// What stands in the lines of a list, each as its words, one after the other.
const lines = (sel = "#machines", page = t.p) => page.$$eval(`${sel} li`, (all) => all.map((li) => [...li.querySelectorAll("b, .one > span, .conn:not([hidden]) span:not(.dot), .btn")].filter((n) => !n.closest("[hidden]") && n.textContent).map((n) => n.textContent)));
const shows = (want, sel = "#machines", page = t.p) => until(async () => { const all = await lines(sel, page); return (want instanceof RegExp ? want.test(JSON.stringify(all)) : JSON.stringify(all) === JSON.stringify(want)) && all; }, `${want} in ${sel}`).catch(async (e) => { throw new Error(`${e.message}: ${JSON.stringify(await lines(sel, page))}`); });
const row = (name) => t.p.click(`#machines li button:has(b:text-is("${name}"))`);
const facts = (sel = "#about-facts") => t.p.$$eval(`${sel} dt`, (all) => Object.fromEntries(all.map((n) => [n.textContent, [...n.nextElementSibling.childNodes].map((x) => x.textContent).join(" / ")])));
const question = async () => { await t.p.waitForSelector("#confirm[open]"); return [await text("#confirm-h"), (await text("#confirm-text")).replace(/\s+/g, " ")]; };

test("two tabs, each with an address of its own: Back goes back, and a page that is loaded again is where it was", async () => {
  await shared();
  assert.equal(await t.p.locator("#tabs").isVisible(), false, "a session has the screen to itself");
  const at = () => t.p.evaluate(() => [location.hash, [...document.querySelectorAll("#tabs [aria-current=page]")].map((a) => a.textContent).join(), [...document.querySelectorAll(".view")].filter((v) => !v.hidden).map((v) => v.id).join()]);
  await t.p.click("#back");
  await t.p.waitForSelector("#v-list:not([hidden])");
  assert.deepEqual(await at(), ["#/", "Sessions", "v-list"]);
  await t.p.click("#tabs a >> text=Connections");
  await t.p.waitForSelector("#v-connections:not([hidden])");
  assert.deepEqual(await at(), ["#/connections", "Connections", "v-connections"]);
  await t.p.reload();
  await live(t.p);
  assert.deepEqual(await at(), ["#/connections", "Connections", "v-connections"]);
  await t.p.goBack();
  await t.p.waitForSelector("#v-list:not([hidden])");
  assert.deepEqual(await at(), ["#/", "Sessions", "v-list"]);
});

test("at home: the computer, the phones that are paired there, and what an account adds, without a button that only looks as if", home, async () => {
  await shared();
  const other = await t.w.phone("computer"), { id, name } = (await phones()).at(-1);
  await connections();
  await shows([["workbench", "Paired with this phone today", "Connected"], ["Android phone, this one", "atlas"], [name, "atlas, here now"]]);
  await row(name);
  assert.equal(await text("#about-h"), name);
  assert.deepEqual([(await facts()).Connects, (await facts()).Sessions, await t.p.locator("#about-end").isVisible()], ["At home", "atlas", false], "from here it can't be ended");
  assert.match(await text("#about-note"), new RegExp(`in a terminal on the computer: ~/\\.slash-rc/slash-rc unpair ${id}$`));
  await t.p.keyboard.press("Escape");
  const account = await text(".account");
  assert.match(account, /type \/slash-rc cloud in a session/);
  assert.deepEqual(await t.p.$$eval("#v-connections button, #v-connections a", (all) => all.map((b) => b.textContent).filter((s) => /sign|log ?in|account/i.test(s))), []);
  await t.p.click("text=Pair another");
  assert.match(await text("#another"), /\/slash-rc pair.*same Wi-Fi/s);
  await t.p.keyboard.press("Escape");
  await other.context().close();
});

test("somebody removes another phone: it asks first and says what follows, and that phone is out", cloud, async () => {
  await shared();
  const tablet = await t.w.phone("homescreen");
  await t.w.session("at-home", { scope: "lan", title: "Taxes", lines: HELLO });
  await connections();
  await shows([["Android phone, this one", "atlas"], ["iPhone web", "atlas, here now"], ["Slack", "No session"], ["Discord", "No session"]]);
  assert.match(await text("#machines h3"), /^workbench\s+Connected$/);
  assert.equal(await text("#machines .group > .note:not([hidden])"), "One more session is shared only at home. This phone doesn't see it.");
  assert.doesNotMatch(await t.p.content(), /Taxes|at-home/);
  await row("iPhone web");
  const about = await facts();
  assert.deepEqual([about.Computer, about.Connects, about["Last here"], about.Sessions], ["workbench", "Through slash-rc Cloud", "Now", "atlas"]);
  await t.p.click("text=Remove iPhone web from workbench");
  assert.deepEqual(await question(), ["Remove iPhone web from workbench?", "It won't see or control any session there until it is paired again with a new code."]);
  await t.p.click('#confirm [value="cancel"]');
  assert.equal((await phones()).length, 2);
  await t.p.click("#about-end");
  await t.p.click("#confirm-ok");
  await tablet.waitForSelector("#v-unpaired:not([hidden])");
  assert.equal(await tablet.locator("#unpaired-why").innerText(), "This phone was removed on another phone.");
  await shows([["Android phone, this one", "atlas"], ["Slack", "No session"], ["Discord", "No session"]]);
  assert.deepEqual([await t.p.locator("#about").isVisible(), (await phones()).length], [false, 1]);
  assert.notEqual(await t.p.evaluate(() => document.activeElement.tagName), "BODY", "the focus didn't go with the line");
  await tablet.context().close();
  await t.w.daemon.call("POST", "/local/session/off", { sid: "at-home" });
});

test("in a session: where it is open. It leaves a chat app, goes to another one, and leaves the phones", cloud, async () => {
  await shared();
  await t.w.session("other", { title: "borealis", cwd: "/work/borealis", lines: HELLO }); // as long as one is on the phones, they reach the computer
  await chat(t.s.sid, "slack");
  await t.p.click("#menu");
  assert.equal(await text("#settings-h"), "Where this session is open");
  const REST = ["Other chat apps", "Not set up yet. Type /slash-rc teams on workbench, or gchat or telegram in its place."];
  await shows([["Your phones", "This phone", "Disconnect"], ["Slack", "A thread for Ada", "Disconnect"], ["Discord", "Set up on workbench", "Connect"], REST], "#place-list");
  await t.p.click('[aria-label="Disconnect Slack"]');
  assert.deepEqual(await question(), ["Disconnect atlas from Slack?", "It stays open on your phones. Claude keeps working on workbench."]);
  await t.p.click("#confirm-ok");
  await shows([["Your phones", "This phone", "Disconnect"], ["Slack", "Set up on workbench", "Connect"], ["Discord", "Set up on workbench", "Connect"], REST], "#place-list");
  assert.deepEqual(await scopes(), ["cloud"]);
  await t.p.click('[aria-label="Connect Discord"]');
  const [title, says] = await question();
  assert.deepEqual([title, /^Ada can follow and answer it there\. What is said in it can then be read by .*Discord/.test(says)], ["Connect atlas to Discord?", true], says);
  await t.p.click('#confirm [value="cancel"]');
  assert.deepEqual(await scopes(), ["cloud"], "nothing happened yet");
  await t.p.click('[aria-label="Connect Discord"]');
  await t.p.click("#confirm-ok");
  await shows(/"Discord","A thread for Ada","Disconnect"/, "#place-list");
  assert.deepEqual(await scopes(), ["cloud", "discord"]);
  assert.equal(await t.p.evaluate(() => document.activeElement.getAttribute("aria-label")), "Disconnect Discord", "the button that was tapped still has the focus");
  await t.p.click('[aria-label="Disconnect Your phones"]');
  assert.deepEqual(await question(), ["Disconnect atlas from your phones?", "It stays open in Discord. Claude keeps working on workbench. To have it on your phones again, type /slash-rc cloud there."]);
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector("#v-list:not([hidden])");
  await t.p.waitForSelector(".toast:has-text('Turned off from a phone.')");
  assert.deepEqual([await scopes(), await t.p.locator("dialog[open]").count()], [["discord"], 0]);
  await connections();
  await shows([["Android phone, this one", "borealis"], ["Slack", "No session"], ["Discord", "atlas"]]);
  await row("Discord");
  await shows([["atlas", "Not open on this phone", "Disconnect"]], "#about-list");
  await t.p.click('[aria-label="Disconnect atlas"]');
  assert.deepEqual(await question(), ["Disconnect atlas from Discord?", "It isn't open anywhere else, so this ends sharing it. Claude keeps working on workbench."]);
  await t.p.click("#confirm-ok");
  await until(async () => (await status()).sessions.length === 1, "the session to be off");
  await t.p.waitForSelector("#about-sessions", { state: "hidden" });
});

test("the last session leaves the phones: the computer is out of their reach then, and it says so before", cloud, async () => {
  await shared();
  await chat(t.s.sid, "slack");
  await t.p.click("#menu");
  await t.p.click('[aria-label="Disconnect Your phones"]');
  assert.deepEqual(await question(), ["Disconnect atlas from your phones?", "It stays open in Slack. Claude keeps working on workbench. Nothing else there is open on your phones, so they can't reach workbench again until you type /slash-rc cloud there."]);
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector("#v-list:not([hidden])");
  await connections();
  await t.p.waitForSelector("#machines .why:not([hidden])", { timeout: 25e3 });
  await shows([["Android phone, this one", "No session"], ["Slack", "atlas"], ["Discord", "No session"]]);
  await row("Slack");
  assert.equal(await t.p.locator("#about .btn:visible").count(), 0);
});

test("a chat app is disconnected: its sessions end there and go on elsewhere, and nobody is let in there any more", cloud, async () => {
  await shared();
  await t.w.session("second", { title: "borealis", cwd: "/work/borealis", lines: HELLO });
  for (const sid of [t.s.sid, "second"]) await chat(sid, "slack", sid === "second" ? "borealis" : "atlas");
  await connections();
  await shows([["Android phone, this one", "Both sessions"], ["Slack", "Both sessions"], ["Discord", "No session"]]);
  await row("Slack");
  assert.deepEqual([(await facts())["Let in"], await lines("#about-list")], ["Ada", [["atlas", "/work/atlas", "Disconnect"], ["borealis", "/work/borealis", "Disconnect"]]]);
  await t.p.click("text=Disconnect Slack from workbench");
  assert.deepEqual(await question(), ["Disconnect Slack from workbench?", "The 2 sessions there won't be open in Slack any more, and nothing stops on workbench. Nobody can use slash-rc from Slack until somebody types /slash-rc slack on workbench."]);
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector("#about-end", { state: "hidden" });
  assert.deepEqual([(await facts())["Let in"], await text("#about-note")], ["Nobody", "To use it again, type /slash-rc slack on workbench. It says what to do."]);
  await t.p.keyboard.press("Escape");
  await shows([["Android phone, this one", "Both sessions"], ["Slack", "Nobody is let in. Type /slash-rc slack on workbench."], ["Discord", "No session"]]);
  assert.deepEqual([await scopes(), await scopes("second")], [["cloud"], ["cloud"]]);
  await t.p.click('#tabs a[href="#/"]');
  await openSession(t.p, "second");
  await t.p.click("#menu");
  await shows(/\["Slack","Nobody is let in\. Type \/slash-rc slack on workbench\."\],\["Discord","Set up on workbench","Connect"\]/, "#place-list");
});

test("what went wrong is said where it was done, and then the list shows what is", cloud, async () => {
  await shared(HELLO, { before: async (p) => { p.wire = await wire(p); } });
  await chat(t.s.sid, "slack");
  await t.p.click("#menu");
  await shows(/"Slack","A thread for Ada","Disconnect"/, "#place-list");
  t.p.wire.lose = "answer"; // it arrives, and nobody hears of it
  await t.p.click('[aria-label="Disconnect Slack"]');
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector("#place-said.error");
  assert.match(await text("#place-said"), /^Couldn't disconnect it .+ Once this phone is connected again, it shows here what is\.$/);
  await shows(/"Slack","Set up on workbench","Connect"/, "#place-list");
  // A computer whose disk is full does it all the same, and says that it wouldn't last.
  const folder = path.join(t.w.daemon.dir, "on"), file = path.join(folder, `${t.s.sid}.json`);
  fs.chmodSync(file, 0o400);
  fs.chmodSync(folder, 0o500);
  try {
    await t.p.click('[aria-label="Connect Slack"]');
    await t.p.click("#confirm-ok");
    await t.p.waitForSelector("#place-said.error:has-text(\"Your computer couldn't write that down\")");
    assert.match(await text("#place-said"), /It wouldn't be any more after a restart of slash-rc\. Is the disk full\?$/);
    await shows(/"Slack","A thread for Ada","Disconnect"/, "#place-list");
  } finally { fs.chmodSync(folder, 0o700); }
});

test("a sheet goes with what it is about, and somebody who uses the keyboard isn't lost", async () => {
  await shared();
  const other = await t.w.phone("homescreen"), { id } = (await phones()).at(-1);
  await connections();
  await row("iPhone web");
  await t.p.waitForSelector("#about[open]");
  await t.w.daemon.call("POST", "/local/revoke", { id });
  if (!CLOUD) await t.p.evaluate(() => dispatchEvent(new Event("online"))); // at home no phone hears of the others
  await t.p.waitForSelector("#about", { state: "hidden", timeout: 25e3 });
  await until(async () => !/iPhone web/.test(JSON.stringify(await lines())), "the line to go");
  assert.notEqual(await t.p.evaluate(() => document.activeElement.tagName), "BODY");
  await other.context().close();
});

test("a computer that isn't connected: what it said last, marked as such, and nothing to tap that can't work", async () => {
  await shared();
  const other = await t.w.phone("homescreen");
  if (CLOUD) await chat(t.s.sid, "slack");
  await connections();
  const all = CLOUD ? [["Android phone, this one", "atlas"], ["iPhone web", "atlas, here now"], ["Slack", "atlas"], ["Discord", "No session"]] : [["workbench", "Paired with this phone today", "Connected"], ["Android phone, this one", "atlas"], ["iPhone web", "atlas, here now"]];
  await shows(all);
  await t.w.daemon.kill();
  await t.p.waitForSelector("#machines .why:not([hidden])", { timeout: 25e3 });
  const then = all.map((l) => l.map((s) => ({ Connected: "Not connected", "atlas, here now": "atlas, last here today" })[s] || s));
  await shows(then);
  assert.match(await text("#machines .note"), /^How it was at \d.*, when workbench was connected:$/);
  assert.equal(await t.p.locator("#banner").isVisible(), false, "it stands beside the computer");
  await row("iPhone web");
  assert.equal(await t.p.locator("#about-end").isVisible(), false);
  assert.match(await text("#about-note"), CLOUD ? /^workbench isn't connected, so nothing can be changed there right now\.$/ : /in a terminal on the computer/);
  await t.p.keyboard.press("Escape");
  if (CLOUD) {
    await row("Slack");
    assert.deepEqual([await t.p.locator("#about .btn:visible").count(), (await facts())["Let in"]], [0, "Ada"]);
    await t.p.keyboard.press("Escape");
    await t.p.reload();
    await shows([["Android phone, this one", "Last connected today"]]);
  }
  await t.w.daemon.up();
  await t.p.click("text=Try now", { timeout: 25e3 }).catch(() => {}); // or it has found the way by itself
  await t.p.waitForSelector("#machines .why", { state: "hidden" });
  await shows(/"Android phone, this one","atlas"/);
  await other.context().close();
});

test("a computer with an older slash-rc: its phones by name, and what to do there", cloud, async () => {
  await shared();
  const older = tempDir("rc-older-");
  for (const part of ["bin", "lib", "web", "package.json"]) fs.cpSync(path.join(ROOT, part), path.join(older, part), { recursive: true });
  const core = path.join(older, "lib", "core.mjs"), now = fs.readFileSync(core, "utf8"), before = now.replace('"GET /api/connections"', '"GET /api/none"');
  assert.notEqual(before, now);
  fs.writeFileSync(core, before);
  await t.w.daemon.kill();
  await t.w.daemon.up({ root: older });
  try {
    await connections();
    await t.p.waitForSelector("#machines .note:has-text('slash-rc on workbench is older than this app. Update it there to see everything that is connected, and to end it from here.')", { timeout: 25e3 });
    await shows([["Android phone, this one", "atlas"]]);
    await t.p.click('#tabs a[href="#/"]');
    await openSession(t.p, t.s.sid);
    await t.p.click("#menu");
    await t.p.waitForSelector("#place-note:has-text('slash-rc on workbench is older than this app. Update it there to see where this session is open.')");
    await t.p.click("text=Stop sharing it everywhere");
    await t.p.click("#confirm-ok");
    await t.p.waitForSelector("#list-empty:not([hidden])");
  } finally {
    await t.w.daemon.kill();
    await t.w.daemon.up();
    fs.rmSync(older, { recursive: true, force: true });
  }
});
