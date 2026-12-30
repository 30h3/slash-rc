// What is connected, and how it is ended from the phone: the Connections tab, and in a session where it is open. The computer is a real one, a relay is as
// well, and Slack and Discord are stand-ins behind a company's hub. Who may do what is in test/connections.test.mjs and relay/test/connections.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tempDir } from "../../test/support/daemon.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { startChats } from "../chats.mjs";
import { canDo } from "../../web/words.js";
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
// A version before this one had let this phone in, which knew nothing of phones of one's own.
const letInBefore = async (name) => {
  await t.w.letInBefore(name);
  await live(t.p);
};
const typed = (code) => t.w.daemon.call("POST", "/local/confirm", { code });
const number = async (not = "") => (await t.p.waitForFunction((not) => { const n = document.querySelector("#own-number:not([hidden]) pre b")?.textContent; return n && n !== not && n; }, not)).jsonValue();
const focused = () => t.p.evaluate(() => document.activeElement.textContent.replace(/\s+/g, " ").trim());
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
  assert.deepEqual(await t.p.$$eval("#v-connections button, #v-connections a", (all) => all.map((b) => b.textContent).filter((s) => /sign|log ?in|account|manage/i.test(s))), []);
  await t.p.click("text=Pair another");
  assert.match(await text("#another"), /\/slash-rc pair.*same Wi-Fi/s);
  await t.p.keyboard.press("Escape");
  await other.context().close();
});

test("somebody removes another phone: it asks first and says what follows, and that phone is out, with what it had opened in a chat app", cloud, async () => {
  await shared();
  const tablet = await t.w.phone("homescreen"), NONE = "No session that this phone sees";
  await t.w.session("at-home", { scope: "lan", title: "Taxes", lines: HELLO });
  await connections();
  await shows([["Android phone, this one", "atlas"], ["iPhone web", "atlas, here now"], ["Slack", NONE], ["Discord", NONE]]);
  assert.match(await text("#machines h3"), /^workbench\s+Connected$/);
  assert.equal(await text("#machines .group > .note:not([hidden])"), "One more session is shared, but not through slash-rc Cloud. This phone doesn't see it.");
  assert.doesNotMatch(await t.p.content(), /Taxes|at-home/);
  await openSession(tablet, t.s.sid);
  await tablet.click("#menu");
  await tablet.click('[aria-label="Connect Slack"]');
  await tablet.click("#confirm-ok");
  await shows(/"Slack","A thread for Ada, opened from this phone","Disconnect"/, "#place-list", tablet);
  await shows([["Android phone, this one", "atlas"], ["iPhone web", "atlas, here now"], ["Slack", "atlas"], ["Discord", NONE]]);
  await row("iPhone web");
  const about = await facts();
  assert.deepEqual([about.Computer, about.Connects, about["Last here"], about.Sessions], ["workbench", "Through slash-rc Cloud", "Now", "atlas"]);
  assert.equal(await text("#about-note"), "It can see, open and end everything that is connected to workbench, as this phone can.");
  assert.equal(await t.p.locator("button:has-text('from this phone'):visible").count(), 0, "it can already");
  await t.p.click("text=Remove iPhone web from workbench");
  assert.deepEqual(await question(), ["Remove iPhone web from workbench?", "It won't see or control any session there until it is paired again with a new code. What it has opened in a chat app closes with it: atlas in Slack."]);
  await t.p.click('#confirm [value="cancel"]');
  assert.equal((await phones()).length, 2);
  await t.p.click("#about-end");
  await t.p.click("#confirm-ok");
  await tablet.waitForSelector("#v-unpaired:not([hidden])");
  assert.equal(await tablet.locator("#unpaired-why").innerText(), "This phone was removed on another phone.");
  assert.match(await text(".toast"), /iPhone web can't see or control anything on workbench any more\. What it had opened in a chat app is closed there: atlas in Slack\.$/);
  await shows([["Android phone, this one", "atlas"], ["Slack", NONE], ["Discord", NONE]]);
  assert.deepEqual([await t.p.locator("#about").isVisible(), (await phones()).length], [false, 1]);
  assert.notEqual(await t.p.evaluate(() => document.activeElement.tagName), "BODY", "the focus didn't go with the line");
  await tablet.context().close();
  await t.w.daemon.call("POST", "/local/session/off", { sid: "at-home" });
});

test("a phone that an older version let in is told nothing of the rest, and nothing looks as if it could end that", cloud, async () => {
  await shared();
  const other = await t.w.phone("homescreen");
  await chat(t.s.sid, "slack");
  await letInBefore("Android phone");
  await live(other);
  await connections();
  await shows([["Android phone, this one", "atlas"], ["iPhone web", "atlas, here now"]]);
  assert.deepEqual([await t.p.locator("#machines .note:not([hidden])").count(), /Ada|A thread/.test(await t.p.content())], [0, false]);
  await row("iPhone web");
  assert.deepEqual([await t.p.locator("#about-end").isVisible(), (await text("#about-note")).startsWith("To remove it, type this in a terminal")], [false, true]);
  await t.p.keyboard.press("Escape");
  await row("Android phone, this one");
  assert.deepEqual([await t.p.locator("#about-note").isVisible(), await text("#about-end")], [false, "Unpair this phone"]);
  await t.p.keyboard.press("Escape");
  await t.p.click('#tabs a[href="#/"]');
  await openSession(t.p, t.s.sid);
  await t.p.click("#menu");
  await t.p.waitForSelector("#place-note:not([hidden])");
  assert.deepEqual([await text("#place-note"), await text("#place-own"), await t.p.locator("#place-list").isVisible(), await t.p.locator("#turn-off").isVisible()], ["workbench doesn't tell this phone where else this session is open.", "Manage workbench from this phone", false, true]);
  // It ends what this phone sees, and nothing else.
  assert.equal(await text("#turn-off"), "Stop sharing it through slash-rc Cloud");
  await t.p.click("#turn-off");
  assert.deepEqual(await question(), ["Stop sharing this session through slash-rc Cloud?", "No phone sees it through slash-rc Cloud any more. If it is open in another way too, it stays open there. Claude keeps working on the computer. Type /slash-rc cloud there to share it again."]);
  await t.p.click("#confirm-ok");
  await t.p.waitForSelector("#v-list:not([hidden])");
  assert.deepEqual((await status()).sessions.map((s) => [s.sid, s.scopes.cloud, s.scopes.slack]), [[t.s.sid, false, true]]);
  await chat(t.s.sid, "cloud");
  // The other one is one of the person's own, and sees that this one isn't.
  await other.click('#tabs a[href="#/connections"]');
  await shows([["iPhone web, this one", "atlas"], ["Android phone", "atlas, here now"], ["Slack", "atlas"], ["Discord", "No session"]], "#machines", other);
  await other.click('#machines li button:has(b:text-is("Android phone"))');
  assert.deepEqual([await other.locator("#about-note").isVisible(), await other.locator("#about-end").innerText()], [false, "Remove Android phone from workbench"]);
  await other.context().close();
});

test("a phone that is in already becomes one's own: it shows a number, somebody types that at the computer, and then everything is there", cloud, async () => {
  await shared();
  await chat(t.s.sid, "slack");
  await letInBefore("Android phone");
  await connections();
  assert.equal(await text("#machines .why:not([hidden]) p"), "To see and end everything that is connected to workbench, say there that this phone is yours.");
  // All that the sheet says, one after the other.
  await t.p.evaluate(() => { const n = document.getElementById("own-said"); window.said = []; new MutationObserver(() => { if (n.textContent && n.textContent !== window.said.at(-1)) window.said.push(n.textContent); }).observe(n, { childList: true, subtree: true, characterData: true }); });
  await t.p.click('#machines button:has-text("Manage workbench from this phone")');
  const digits = await number();
  assert.match(digits, /^\d{6}$/);
  assert.deepEqual([await text("#own-h"), await text("#own-gives"), await text("#own-where"), await text("#own-number pre"), await text("#own-number .muted code")], [
    "Manage workbench from this phone", `Do this only with a phone of your own: it can then ${canDo("workbench")}.`, "Type this in a session on workbench:", `/slash-rc confirm ${digits}`, `~/.slash-rc/slash-rc confirm ${digits}`,
  ]);
  assert.equal(await t.p.textContent("#own-said"), `The number is ${[...digits].join(" ")}. Waiting for workbench… The number works once, for 10 minutes.`, "a screen reader says it digit by digit");
  assert.deepEqual([(await status()).waits, (await t.p.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href]))).includes(digits)], [true, false], "it stands in the sheet alone");
  await shows([["Android phone, this one", "atlas"]], "#machines", t.p);

  const { ok, message } = await typed(digits);
  assert.equal(ok, true, message);
  await t.p.waitForSelector("#own", { state: "hidden" });
  assert.deepEqual((await t.p.evaluate(() => window.said)).map((s) => s.replace(/^The number is [\d ]+\. /, "")), ["Asking workbench for a number…", "Waiting for workbench… The number works once, for 10 minutes."], "it never looked as if the number was over");
  await shows([["Android phone, this one", "atlas"], ["Slack", "atlas"], ["Discord", "No session"]]);
  assert.match(await text(".toast"), /^This phone manages workbench now\s*Everything that is connected to it shows here\.$/);
  assert.deepEqual([await t.p.locator("#machines .why:visible").count(), await focused()], [0, "workbench Connected"], "there is nothing more to ask for, and the focus is where it was");
  assert.doesNotMatch(await t.p.content(), new RegExp(digits), "nor is the number still in the page");
  // It lasts, on both ends.
  await t.p.reload();
  await shows([["Android phone, this one", "atlas"], ["Slack", "atlas"], ["Discord", "No session"]]);
});

test("a number that was typed wrong three times is no good any more, and the phone says so and gets another one. In a session's sheet as well", cloud, async () => {
  await shared();
  await chat(t.s.sid, "slack");
  await letInBefore("Android phone");
  await t.p.click("#menu");
  await t.p.click("#place-own");
  const first = await number(), wrong = (n) => String((Number(first) + n) % 1e6).padStart(6, "0");
  for (const n of [1, 2, 3]) assert.equal((await typed(wrong(n))).ok, false);
  await t.p.waitForSelector("#own-again:not([hidden])");
  assert.deepEqual([await text("#own-said"), await text("#own-again"), await t.p.locator("#own-number").isVisible(), (await t.p.content()).includes(first)], ["That number isn't good any more.", "Get a new number", false, false]);
  await t.p.click("#own-again");
  const next = await number(first);
  assert.equal((await typed(first)).ok, false, "the one before counts no more");
  assert.equal((await typed(next)).ok, true);
  await t.p.waitForSelector("#own", { state: "hidden" });
  await shows(/"Slack","A thread for Ada","Disconnect"/, "#place-list");
  assert.deepEqual([await t.p.locator("#place-own").isVisible(), await t.p.locator("#settings").isVisible(), await focused()], [false, true, "Where this session is open"]);
  assert.match(await text("#place-said"), /^This phone manages workbench now /);
});

test("asking for the number fails, or the connection goes while it stands there: it says so, and nothing else happens by itself", cloud, async () => {
  await shared(HELLO, { before: async (p) => { p.wire = await wire(p); } });
  await letInBefore("Android phone");
  await connections();
  await t.p.waitForSelector('#machines button:has-text("Manage workbench from this phone")');
  t.p.wire.lose = "answer";
  await t.p.click('#machines button:has-text("Manage workbench from this phone")');
  await t.p.waitForSelector("#own-said.error");
  assert.deepEqual([await text("#own-again"), await t.p.locator("#own-number").isVisible()], ["Try again", false]);
  await live(t.p);
  await t.p.click("#own-again");
  const digits = await number();
  assert.equal(await t.p.locator("#own-said.error").count(), 0);
  await t.w.daemon.kill();
  await t.p.waitForSelector("#own-said:has-text(\"workbench isn't connected right now. The number counts all the same once it is typed there.\")", { timeout: 25e3 });
  assert.equal(await number(), digits);
  assert.equal(await t.p.locator("#machines button:has-text('from this phone')").isVisible(), false, "nobody could make one now");
  // This time the computer has been started anew, and with that its number is gone.
  await t.w.daemon.up();
  await t.p.waitForSelector("#own-again:has-text('Get a new number')", { timeout: 40e3 });
  assert.equal((await status()).waits, false, "nobody has asked for another one");
  await t.p.keyboard.press("Escape");
  assert.equal(await t.p.locator("#own").isVisible(), false);
  // Closed before the answer is there: that number stands nowhere.
  const manage = '#machines button:has-text("Manage workbench from this phone")';
  t.p.wire.hold();
  await t.p.click(manage);
  await t.p.waitForSelector("#own-said:has-text('Asking workbench for a number…')");
  await t.p.keyboard.press("Escape");
  t.p.wire.release();
  await until(async () => (await status()).waits, "the computer to have made one");
  await t.p.waitForTimeout(300);
  assert.deepEqual([await t.p.locator("#own").isVisible(), await t.p.$$eval("[data-own]", (all) => all.map((n) => n.textContent))], [false, ["", ""]]);
  // It goes with the page that it lies on, by Back as well.
  await t.p.click(manage);
  await number();
  await t.p.goBack();
  await t.p.waitForSelector("#v-list:not([hidden])");
  assert.equal(await t.p.locator("#own").isVisible(), false);
  await t.p.waitForFunction(() => ![...document.querySelectorAll("[data-own]")].some((n) => n.textContent)); // and the number with it
  await t.p.goForward();
  // Unpaired at the computer while its sheet is open: the sheet goes with it.
  await t.p.click(manage);
  await number();
  await t.w.daemon.call("POST", "/local/revoke", { id: (await phones())[0].id });
  await t.p.waitForSelector("#v-unpaired:not([hidden])");
  assert.equal(await t.p.locator("#own").isVisible(), false);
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
  assert.equal(title, "Connect atlas to Discord?");
  assert.match(says, /^Ada will see its title, the last answer and everything from now on there, and can answer\. What is posted stays there, and can be read by .*Discord.*\. It closes there when you disconnect it, or unpair this phone\.$/);
  await t.p.click('#confirm [value="cancel"]');
  assert.deepEqual(await scopes(), ["cloud"], "nothing happened yet");
  await t.p.click('[aria-label="Connect Discord"]');
  await t.p.click("#confirm-ok");
  await shows(/"Discord","A thread for Ada, opened from this phone","Disconnect"/, "#place-list");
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
  assert.deepEqual(await question(), ["Disconnect Slack from workbench?", "The 2 sessions there won't be open in Slack any more. Nothing stops on workbench. Nobody can use slash-rc from Slack until somebody types /slash-rc slack on workbench."]);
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
  await t.p.click('[aria-label="Disconnect Slack"]');
  await t.p.wire.quiet(); // it asks what is connected each time that something is
  t.p.wire.lose = "answer"; // it arrives, and nobody hears of it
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
    await shows(/"Slack","A thread for Ada, opened from this phone","Disconnect"/, "#place-list");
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
  const back = t.p.waitForSelector("#machines .why", { state: "hidden", timeout: 25e3 });
  await Promise.race([back, t.p.click("text=Try now", { timeout: 25e3 }).catch(() => {})]); // or it has found the way by itself
  await back;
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
    assert.equal(await t.p.locator("#place-own").isVisible(), false, "it couldn't make a number either");
    await t.p.click("text=Stop sharing it everywhere");
    await t.p.click("#confirm-ok");
    await t.p.waitForSelector("#list-empty:not([hidden])");
  } finally {
    await t.w.daemon.kill();
    await t.w.daemon.up();
    fs.rmSync(older, { recursive: true, force: true });
  }
});
