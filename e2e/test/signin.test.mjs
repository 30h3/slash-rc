// Signing in on a phone (web/signin.js), in the hosted app with a real relay, real computers and the real account service. Only GitHub is made up. sam's account has
// three computers: "workbench", "build-box" and "attic".
import { test } from "node:test";
import assert from "node:assert/strict";
import { sleep } from "../../test/support/daemon.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { wordsOf } from "../../web/names.js";
import { readCode } from "../../web/pair-code.js";
import { look } from "../look.mjs";
import { World, live, until } from "../support.mjs";

const SAM = { id: 1, login: "sam" }, ROBIN = { id: 2, login: "robin" }, KIM = { id: 3, login: "kim" }, LINES = [user(1, "Hello"), say(2, "m2", "Hi.")];
let w, box, attic, sam;
const accounts = () => w.hosted.accounts, all = () => [w.daemon, ...w.others];
test.before(async () => {
  w = await World.start({ account: true });
  box = await w.another("build-box");
  attic = await w.another("attic");
  sam = accounts().s.webApp(); // in a browser of its own, that no test looks at
  sam.fetch = (url, how) => fetch(url, { ...how, headers: { origin: w.app } });
  await sam.signIn(SAM);
  for (const d of all()) {
    await joins(d);
    await d.kill(); // the code that it came in by is over with that, as after each test
    await d.up();
  }
  accounts().s.db.db.exec("CREATE TABLE sams AS SELECT hash FROM signins");
});
test.after(() => w?.stop());

const open = [];
test.afterEach(async () => {
  Object.assign(accounts(), { away: false, says: "yes", drop: "", lose: "" });
  // A phone that is gone without a word would wait at the door for ten minutes, and an account has ten sign-ins at a time.
  accounts().s.db.db.exec("DELETE FROM doors; DELETE FROM signins WHERE hash NOT IN (SELECT hash FROM sams)");
  for (const page of open.splice(0)) {
    await page.context().close();
    assert.deepEqual(page.problems, [], "no errors on the page");
  }
  for (const d of all()) {
    if (d.over) await d.up();
    for (const { sid } of (await status(d)).sessions) await d.call("POST", "/local/session/off", { sid });
    for (const { id } of (await status(d)).devices) await d.call("POST", "/local/revoke", { id });
    await d.kill(); // a computer takes so many calls in one go, and then one a second. Tests are quicker
    await d.up();
  }
});

const status = (d) => d.call("GET", "/local/status"), confirm = (d, code) => d.call("POST", "/local/confirm", { code }, { timeoutMs: 20e3 });
const whose = async (d) => (await status(d)).cloud.account?.whose || ""; // the account that a computer is in
const joins = async (d) => { await sam.account.addComputer(readCode(await d.cloudCode())); await until(() => whose(d), "in the account", 20e3); };
const phone = async (kind = "android", options) => { const page = await w.open(kind, options); open.push(page); return page; };
const says = (page, sel) => page.locator(sel).first().innerText().then((x) => x.replace(/\s+/g, " ").trim());
const title = (page, text, ms = 8000) => page.waitForSelector(`#signin-h:text-is("${text}")`, { timeout: ms });
const hears = (page, sel, what, ms = 8000) => until(async () => { const now = await page.locator(sel).first().innerText({ timeout: 300 }).then((x) => x.replace(/\s+/g, " ").trim(), () => ""); return (what.test ? what.test(now) : now === what) && now; }, `${sel}: ${what}`, ms)
  .catch(async (e) => { throw new Error(`${e.message}. The page says: ${await says(page, "body")}`); });
const isIn = (page, ms = 15e3) => hears(page, ".news .why p", /^This phone is in, /, ms);
const kept = (page, key) => page.evaluate((k) => localStorage.getItem(k), key), hash = (page) => page.evaluate(() => location.hash);
const github = (page, where) => page.click(`${where} button:has-text("Continue with GitHub")`);
const number = async (page, not = "") => (await until(async () => { const n = (await page.locator("#v-signin:not([hidden]) .number .sr").textContent({ timeout: 300 }).catch(() => "")).replace(/\D/g, ""); return n.length === 6 && n !== not && n; }, "a number", 20e3).catch(async (e) => { throw new Error(`${e.message}. The page says: ${await says(page, "body")}`); }));
const news = (page) => page.locator(".news .why p").allInnerTexts().then((all) => all.map((x) => x.replace(/\s+/g, " ").trim()));
const other = (n, by = 1) => String((Number(n) + by) % 1e6).padStart(6, "0");
// Opens the app and signs in there.
const signedIn = async (page, person = SAM) => {
  accounts().s.github.person = person;
  await page.goto(w.app);
  await github(page, ".start");
  return page;
};
// A phone that has been paired with these computers by their codes, on the page "Connections". Something is shared on each, or it wouldn't stay at the relay.
const paired = async (page, ...more) => {
  for (const d of [w.daemon, ...more]) if (!(await status(d)).sessions.length) await d.session("notes", { scope: "cloud", lines: LINES, title: "Notes" });
  await w.pair(page);
  for (const d of more) await w.pairToo(page, d);
  await page.click('.tabs a[href="#/connections"]');
  return page;
};
const more = async (page, which) => { await page.click("#more"); await page.click(`#another button:has-text("${which}")`); };

test("a new phone has one thing to do, and asks nobody anything before that tap. An account without a computer says what to do", async () => {
  const p = await phone(), before = accounts().heard.length;
  await p.goto(w.app);
  await p.waitForSelector(".start button");
  assert.deepEqual([await says(p, "#unpaired-h"), await p.locator("#v-unpaired .btn.primary:visible").allInnerTexts()], ["All your computers on this phone", ["Continue with GitHub"]]);
  await sleep(300);
  assert.deepEqual([accounts().heard.length - before, [...p.hosts]], [0, [new URL(w.app).host]]);

  accounts().s.github.person = ROBIN;
  await github(p, ".start");
  await title(p, "No computer is in robin's account yet");
  assert.deepEqual([await hash(p), JSON.parse(await kept(p, "slash-rc.account")).name], ["#/", "robin"], "what came back stands in no address");
  await p.click('#v-signin button:has-text("Look again")');
  await title(p, "No computer is in robin's account yet");
  assert.match(await says(p, "#v-signin"), /type \/slash-rc cloud in a session\. Then scan the QR code .* You're signed in as robin \(GitHub\)\. Sign out$/);
  await p.click('#v-signin button:has-text("Sign out")');
  await p.waitForSelector(".start button");
  assert.deepEqual([await kept(p, "slash-rc.account"), await p.evaluate(() => Object.keys(localStorage))], [null, []]);
});

test("a new computer: whoever scans its code is asked about it by its two words. After yes and its number the session is there, and nothing happens after no", async () => {
  const d = await w.another("studio");
  try {
    await d.session("retries", { scope: "cloud", lines: LINES, title: "Retries" });
    const link = await d.cloudCode(), p = await phone(), two = wordsOf(readCode(link).computer), ask = "Add this computer to robin's account?";
    accounts().s.github.person = ROBIN;
    await p.goto(link);
    await title(p, "Add this computer to your account?");
    assert.equal(await says(p, ".two-words"), two);
    assert.match(await says(p, "#v-signin"), /Add it only if you have just typed \/slash-rc cloud on a computer of yours, and it shows the same two words under the code\./);
    await p.click('#v-signin button:has-text("No")');
    await p.waitForSelector(".start button");
    assert.deepEqual([await hash(p), await kept(p, "slash-rc.scanned"), await whose(d)], ["#/", null, ""]);

    await p.goto("about:blank");
    await p.goto(link);
    await github(p, "#v-signin");
    await title(p, ask);
    assert.deepEqual([await says(p, ".two-words"), await hash(p), await whose(d)], [two, "#/", ""], "signing in is no yes yet");
    await p.click('#v-signin button:has-text("Add it")');
    await w.letIn(p, d);
    await p.waitForSelector('#v-list .name:text-is("Retries")', { timeout: 15e3 });
    assert.deepEqual([await whose(d), await kept(p, "slash-rc.scanned"), await hash(p)], ["robin (GitHub)", null, "#/"]);

    // It is one of robin's now. Its next code says nothing of an account, and somebody else's yes to the old one comes too late.
    assert.equal(readCode(await d.cloudCode()).computer, undefined);
    const q = await phone();
    accounts().s.github.person = SAM;
    await q.goto(link);
    await github(q, "#v-signin");
    await title(q, "Add this computer to sam's account?");
    await q.click('#v-signin button:has-text("Add it")');
    await title(q, "Couldn't add this computer");
    assert.match(await says(q, "#v-signin .error"), /^Somebody else is adding this computer to their account\./);
    assert.equal(await q.locator('#v-signin button:has-text("Try again")').count(), 0);
  } finally {
    w.others.splice(w.others.indexOf(d), 1);
    await d.stop();
  }
});

test("a code that is scanned waits while somebody signs in, but no longer than codes live", async () => {
  const d = await w.another("studio");
  try {
    const p = await phone();
    accounts().s.github.person = ROBIN;
    await p.goto(await d.cloudCode());
    await title(p, "Add this computer to your account?");
    await p.addInitScript(() => { const x = JSON.parse(localStorage.getItem("slash-rc.scanned") || "null"); if (x) localStorage.setItem("slash-rc.scanned", JSON.stringify({ ...x, at: Date.now() - 10 * 60e3 })); });
    await github(p, "#v-signin");
    await title(p, "That code has expired");
    assert.deepEqual([await kept(p, "slash-rc.scanned"), await whose(d)], [null, ""]);
  } finally {
    w.others.splice(w.others.indexOf(d), 1);
    await d.stop();
  }
});

test("a new phone shows a number, and gets in once that is typed at a computer. That is said once above its sessions", async () => {
  await box.session("nightly", { scope: "cloud", lines: LINES, title: "Nightly build" });
  const p = await signedIn(await phone()), n = await number(p);
  await title(p, "Let this phone in");
  const page = await says(p, "#v-signin");
  assert.ok(page.includes(`/slash-rc confirm ${n}`) && page.includes(`~/.slash-rc/slash-rc confirm ${n}`) && page.includes("You're signed in as sam (GitHub)."), page);
  assert.match((await confirm(box, n)).message, /^Paired: Android phone\. /);
  await p.waitForSelector('#v-list .name:text-is("Nightly build")');
  assert.deepEqual([await news(p), await hash(p)], [["This phone is in, on build-box."], "#/"]);
  await p.click('.news button[aria-label="OK"]');
  assert.equal(await p.locator(".news").isVisible(), false);
  assert.doesNotMatch(accounts().heard.join("\n"), new RegExp(n), "the service never hears the number");
});

test("a phone lets in another one, on each computer that it manages. What is missing is said at both ends, and a third phone hears of it until somebody has looked", async () => {
  await box.session("nightly", { scope: "cloud", lines: LINES, title: "Nightly build" });
  const p = await paired(await phone(), box, attic), mac = await phone("computer"), q = await phone("homescreen");
  await w.pair(mac);
  await attic.kill();
  await more(p, "Add a phone");
  await github(p, "#v-add");
  await p.waitForSelector("#add-number"); // and comes back to the same place
  assert.equal(await hash(p), "#/phone");
  await hears(p, "#v-add", /^Add a phone Open slash-rc on the new phone and sign in as sam, with GitHub\. .* connected to build-box and workbench\. attic isn't connected right now, so the new phone doesn't get in there\.$/, 15e3);
  await signedIn(q);
  await p.fill("#add-number", (await number(q)).replace(/^.../, "$& "));
  await p.keyboard.press("Enter");
  await isIn(q);
  await q.waitForSelector('#v-list .name:text-is("Nightly build")');
  assert.deepEqual(await news(q), ["This phone is in, on build-box and workbench. Android phone let it in. attic couldn't be reached. Once it's on, tap Connections and the button at the end of the page, then Show a number."]);
  await hears(p, "#add-h", "iPhone web is in", 15e3);
  assert.match(await says(p, "#v-add"), /It's on build-box and workbench now\. To undo that, tap it under Connections, and remove it\. attic wasn't connected\. Once it is, let the phone in there with a new number\./);
  for (const d of [w.daemon, box]) assert.deepEqual((await status(d)).devices.filter((x) => x.name === "iPhone web").length, 1);

  const line = /^iPhone web was let in by Android phone at .*, on workbench\.$/;
  await until(async () => line.test((await news(mac))[0]), "the news");
  const [told, ...rest] = await news(p);
  assert.match(told, /^Mac was let in as a phone of your own at .*, on workbench\.$/, "that one came in at the computer");
  assert.deepEqual(rest, [], "whoever has let it in knows");
  await mac.reload();
  await live(mac);
  await until(async () => line.test((await news(mac))[0]), "the same after a reload");
  await mac.click('.news button:has-text("Look")');
  await mac.waitForSelector("#about[open]");
  assert.deepEqual([await says(mac, "#about-h"), (await says(mac, "#about-facts")).includes("Let in by Android phone")], ["iPhone web", true]);
  await mac.reload();
  await live(mac);
  await sleep(500);
  assert.deepEqual(await news(mac), []);
});

test("whoever removes a phone is asked about those that it has let in. A phone that unpairs itself says that they stay", async () => {
  const p = await paired(await phone()), mac = await phone("computer"), q = await phone("homescreen"), question = async (page) => { await page.waitForSelector("#confirm[open]"); return [await says(page, "#confirm-h"), await says(page, "#confirm-text")]; };
  const out = (page) => page.waitForSelector("#v-unpaired:not([hidden])", { timeout: 10e3 });
  await w.pair(mac);
  await more(p, "Add a phone");
  await github(p, "#v-add");
  await signedIn(q);
  await p.fill("#add-number", await number(q));
  await p.keyboard.press("Enter");
  await isIn(q);
  await hears(p, "#add-h", "iPhone web is in", 20e3);

  await p.click("#menu");
  await p.click("#unpair");
  assert.match((await question(p))[1], /iPhone web stays in, though this phone let it in\. Remove it first if it should go too\.$/);
  await p.click('#confirm button:has-text("Cancel")');

  await mac.click('.tabs a[href="#/connections"]');
  await mac.click('#machines li button:has(b:text-is("Android phone"))');
  await mac.click("#about-end");
  assert.equal((await question(mac))[0], "Remove Android phone from workbench?");
  await mac.click("#confirm-ok");
  await until(async () => (await says(mac, "#confirm-h")) !== "Remove Android phone from workbench?", "the next question");
  const [title, text] = await question(mac);
  assert.equal(title, "Remove iPhone web too?");
  assert.match(text, /^Android phone let in iPhone web at .*\. It's still in\. If you removed Android phone because you've lost it, remove it as well\.$/);
  await out(p);
  assert.equal((await status(w.daemon)).devices.length, 2, "no phone goes without an answer");
  await mac.click("#confirm-ok");
  await out(q);
  assert.deepEqual((await status(w.daemon)).devices.map((d) => d.name), ["Mac"]);
});

test("a wrong number lets nobody in, each is good for one guess, and the phone that it wasn't for says that somebody has tried. The right one still works", async () => {
  const p = await paired(await phone()), q = await phone("homescreen"), error = "#add-why:not([hidden])";
  await more(p, "Add a phone");
  await github(p, "#v-add");
  await p.waitForSelector("#add-number");
  const lets = async (n) => { await p.fill("#add-number", n); await p.click('#v-add button:has-text("Let it in")'); };
  await lets("123456");
  await hears(p, error, /^No phone is waiting in sam's account\. /);
  await lets("12345");
  await hears(p, error, "Type the six digits that the new phone shows.");
  await signedIn(q);
  const n = await number(q);
  await lets(other(n));
  await hears(p, error, "That isn't the number of the phone that waits in sam's account. Look again, and type the one that it shows now.");
  assert.equal(await p.evaluate(() => document.activeElement.id), "add-number");
  await hears(q, '#v-signin [role="status"]', /^Somebody has typed another number\. If that was you, look again\. If it wasn't you, somebody else is signed in to sam's account: sign out everywhere else on its page\.$/, 20e3); // whoever has another number says nothing any more, and the phone gives them twelve seconds
  assert.equal(await number(q), n);
  await lets(other(n));
  await hears(p, error, "That number has been tried already. Get a new one on the phone, and type that.");
  await lets(other(n, 2));
  await hears(p, error, /^That isn't the number of the phone/);
  await lets(other(n, 3));
  const fresh = await number(q, n); // three have come, so this one is over
  await hears(q, '#v-signin [role="status"]', /^This is a new number, because somebody has typed others\. /);
  assert.equal((await status(w.daemon)).devices.length, 1);
  await sleep(1500);
  await lets(fresh);
  await isIn(q);
  assert.equal((await status(w.daemon)).devices.length, 2);
});

test("no number is shown any more after others have tried six in a row, also when the app starts anew, until somebody taps", async () => {
  const p = await phone();
  await p.goto(w.app);
  await p.evaluate((url) => localStorage.setItem("slash-rc.came", JSON.stringify({ v: 1, url, numbers: 6, at: Date.now() })), accounts().url);
  await signedIn(p);
  await title(p, "This phone isn't in yet");
  assert.match(await says(p, "#v-signin .error"), /^Others keep coming to this phone with numbers that aren't its own\. .* sam's account/);
  await p.reload();
  await p.waitForSelector('.start button:has-text("Show a number")');
  assert.equal(await p.locator("#v-signin").isVisible(), false);
  await p.click('.start button:has-text("Show a number")');
  await number(p);
});

test("whoever comes back from GitHub without having signed in hears why, and can go on from there. An answer that gets lost isn't the end of it", async () => {
  const p = await phone();
  await p.goto(w.app);
  accounts().says = "no";
  await github(p, ".start");
  await title(p, "You're not signed in");
  assert.deepEqual([await says(p, "#v-signin .error"), await hash(p)], ["You're not signed in: you stopped at GitHub.", "#/"]);
  accounts().says = "yes";
  accounts().s.github.person = SAM;
  accounts().drop = "/v1/signin"; // at the service, and not by p.route(): in WebKit nothing goes that way once the page has its service worker
  await github(p, "#v-signin");
  await hears(p, "#v-signin .error", /^Couldn't reach the account service\. /);
  accounts().drop = "";
  assert.equal(await p.locator('#v-signin button:has-text("Continue with GitHub")').count(), 0);
  await p.click('#v-signin button:has-text("Try again")');
  await number(p);

  // It got there, and the answer didn't: that was the one time that this way back is good for.
  const r = await phone();
  await r.goto(w.app);
  accounts().lose = "/v1/signin";
  await github(r, ".start");
  await r.click('#v-signin button:has-text("Try again")');
  await hears(r, "#v-signin .error", "That sign-in was used already, or took too long. Sign in again.");
  await github(r, "#v-signin");
  await number(r);

  // Somebody else's way back, or an old one, signs nobody in, and what is there stays.
  for (const word of ["late", "code", "x".repeat(43)]) {
    await p.goto("about:blank");
    await p.goto(`${w.app}/#in=${word}`);
    await p.waitForSelector('.start button:has-text("Show a number")');
    assert.equal(await hash(p), "#/");
  }
  const q = await phone();
  await q.goto(`${w.app}/#in=${"x".repeat(43)}`);
  await title(q, "You're not signed in");
  assert.deepEqual([await kept(q, "slash-rc.account"), await hash(q)], [null, "#/"]);
});

test("without a connection the number stays, and works again with it. The phone stays awake as long as it shows one", async () => {
  const p = await phone();
  await p.addInitScript(() => {
    window.locks = [];
    const request = async (what) => { const lock = Object.assign(new EventTarget(), { what, released: false, async release() { lock.released = true; lock.dispatchEvent(new Event("release")); } }); window.locks.push(lock); return lock; };
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    Object.defineProperty(document, "visibilityState", { get: () => window.is || "visible" });
    window.turns = (is) => { window.is = is; if (is === "hidden") for (const lock of window.locks) if (!lock.released) lock.release(); document.dispatchEvent(new Event("visibilitychange")); };
  });
  const locks = () => p.evaluate(() => window.locks.map((l) => (l.released ? "over" : l.what)));
  await signedIn(p);
  const n = await number(p);
  assert.deepEqual(await locks(), ["screen"]);
  accounts().away = true;
  await p.evaluate(() => window.turns("hidden"));
  await p.evaluate(() => window.turns("visible"));
  await until(async () => (await locks()).length === 2, "asked for again");
  await hears(p, '#v-signin [role="status"]', "No connection right now. This number works again as soon as there is one.");
  assert.deepEqual([await number(p), await locks()], [n, ["over", "screen"]]);
  accounts().away = false;
  await hears(p, '#v-signin [role="status"]', "Good for 10 minutes.", 20e3);
  assert.match((await confirm(w.daemon, n)).message, /^Paired: /);
  await p.waitForSelector(".news .why");
  assert.deepEqual(await locks(), ["over", "over"]);
});

test("a number that was typed while the phone was asleep isn't somebody else's doing: the phone says so, and shows a new one", async () => {
  const p = await phone(), offline = (is) => p.context().setOffline(is);
  await p.clock.install();
  await signedIn(p);
  const n = await number(p), before = accounts().heard.length;
  await offline(true);
  const typed = confirm(box, other(n)); // what the phone finds is the same as with the right one: somebody who says nothing more
  await until(() => accounts().heard.slice(before).some((x) => x.includes("/v1/visits")), "somebody at the door");
  await p.clock.fastForward(40e3);
  await offline(false);
  assert.match((await typed).message, /^That isn't the number of the phone that waits in sam's account\./);
  assert.equal(await number(p), n, "they may still be there");
  await p.clock.fastForward(13e3);
  const fresh = await number(p, n);
  await hears(p, '#v-signin [role="status"]', "A number was typed while this phone was asleep or offline. Here is a new one.");
  assert.match((await confirm(w.daemon, fresh)).message, /^Paired: /);
  await isIn(p);
});

test("one answer or another gets lost on the way: the phone gets in all the same", async () => {
  const p = await paired(await phone());
  await more(p, "Add a phone");
  await github(p, "#v-add");
  await p.waitForSelector("#add-number");
  for (const path of ["/v1/doors", "/v1/doors/talk", "/v1/look", "/v1/visits"]) {
    const q = await phone("homescreen");
    if (path.startsWith("/v1/doors")) accounts().lose = path;
    await signedIn(q);
    const n = await number(q);
    if (!path.startsWith("/v1/doors")) accounts().lose = path;
    await p.fill("#add-number", n);
    await p.click('#v-add button:has-text("Let it in")');
    await isIn(q, 25e3).catch(async (e) => { throw new Error(`${path}: ${e.message}. The other one says: ${await says(p, "#v-add")}`); });
    assert.equal(accounts().lose, "", path);
    await hears(p, "#add-h", "iPhone web is in", 20e3);
    await p.click('#v-add button:has-text("Add another phone")');
    await q.context().close();
  }
});

test("a phone that is in shows a number for one more computer. Whoever goes elsewhere doesn't wait any more", async () => {
  const p = await paired(await phone());
  await more(p, "Show a number");
  await title(p, "Sign in first");
  accounts().s.github.person = SAM;
  await github(p, "#v-signin");
  const gone = await number(p);
  await p.click('#v-signin button:has-text("Back")');
  await p.waitForSelector("#v-list:not([hidden])");
  await sleep(300);
  assert.match((await confirm(box, gone)).message, /^No phone is waiting in sam's account\. /);

  await p.click('.tabs a[href="#/connections"]');
  await more(p, "Show a number");
  const n = await number(p);
  assert.match((await confirm(box, n)).message, /^Paired: /);
  await p.waitForSelector(".news .why");
  assert.deepEqual([await news(p), await p.locator("#by-computer h3").allInnerTexts()], [["This phone is in, on build-box."], ["build-box", "workbench"]]);
  // On a computer that has it already, one more number changes nothing.
  await p.click('.tabs a[href="#/connections"]');
  await more(p, "Show a number");
  await confirm(box, await number(p)).catch(() => {});
  await hears(p, ".news .why p", "This phone was in already, on build-box.", 25e3);
  assert.equal((await kept(p, "slash-rc.computers"))?.split(",").length ?? 1, 1);
});

test("signing out unpairs nothing. Without a connection it is said that the account's page still lists it. Signed out from elsewhere, the number goes", async () => {
  await w.daemon.session("retries", { scope: "cloud", lines: LINES, title: "Retries" });
  const p = await paired(await phone()), mine = "#v-connections .account:visible";
  await github(p, mine);
  await hears(p, mine, "Your account People Share sessions with somebody, or watch theirs Signed in as sam (GitHub). Signing out here unpairs nothing, and your computers stay in the account. Your account's page Sign out");
  assert.deepEqual([await hash(p), await p.getAttribute(`${mine} a.btn`, "href")], ["#/connections", accounts().url]);
  accounts().away = true;
  await p.click(`${mine} button:has-text("Sign out")`);
  await hears(p, "#toasts .toast", /^Signed out here only You're signed out on this phone\. /);
  await p.click("#toasts .toast");
  assert.equal(await kept(p, "slash-rc.account"), null);
  accounts().away = false;
  await p.click('.tabs a[href="#/"]');
  await p.waitForSelector('#v-list .name:text-is("Retries")');
  assert.equal((await status(w.daemon)).devices.length, 1);

  const q = await signedIn(await phone());
  await number(q);
  const page = accounts().s.browser();
  await page.signIn("/", SAM);
  await page.press("/signout/others");
  await title(q, "This phone isn't in yet", 30e3);
  assert.deepEqual([await says(q, "#v-signin .error"), await q.locator('#v-signin button:has-text("Continue with GitHub")').count()], ["You're signed out. Sign in again.", 1]);
});

test("the sheet for adding something is short: what takes a code or a link is behind a line of its own, with what a phone may do", async () => {
  const p = await paired(await phone());
  await p.click("#more");
  const hidden = ["#more-link", "#another-code", "#another-warns"], shown = () => Promise.all(hidden.map((sel) => p.locator(sel).isVisible()));
  assert.deepEqual(await shown(), [false, false, false]);
  await p.click('#another summary:has-text("I have a pairing link")');
  await p.click('#another summary:has-text("Without signing in on it")');
  assert.deepEqual(await shown(), [true, true, true]);
  assert.match(await says(p, "#another-warns"), /^Let in only a phone of your own: it can then see and steer what you share, allow commands, which run as you,/);
});

test("whoever is signed in and only opens the app asks the account service nothing", async () => {
  const p = await signedIn(await phone());
  await number(p);
  await p.goto("about:blank");
  await sleep(500);
  const before = accounts().heard.length;
  await p.goto(w.app);
  await p.waitForSelector('.start button:has-text("Show a number")');
  await sleep(1000);
  assert.deepEqual(accounts().heard.slice(before), []);
});

test("a phone that is let in on two computers at the same moment has both, also after it has started anew", async () => {
  const p = await paired(await phone(), box), q = await signedIn(await phone("iphone"));
  const n = await number(q);
  await more(p, "Add a phone");
  await github(p, "#v-add");
  await p.waitForSelector("#add-number");
  await p.fill("#add-number", n);
  await until(() => p.locator('#v-add button:has-text("Let it in")').isEnabled(), "both computers");
  await hears(p, "#v-add", /connected to build-box and workbench\./);
  await p.click('#v-add button:has-text("Let it in")');
  await hears(q, ".news .why p", /^This phone is in, on build-box and workbench\./, 20e3);
  await q.reload();
  await until(async () => (await q.locator('.sr, h2, h3').allInnerTexts()).filter((x) => /^(build-box|workbench)$/.test(x.trim())).length >= 2, "both, after a reload");
});

test("codes that no computer answers to: the phone says that it isn't in, and whoever let it in hears that it hasn't come", async () => {
  const code = `#c=1.${"A".repeat(22)}.${"B".repeat(42)}A`, store = { load: () => null, save() {} };
  await sam.signIn(SAM); // a test before may have signed out everywhere else
  const p = await signedIn(await phone()), n = await number(p);
  await sam.account.opener({ from: "studio", store }).letIn(n, async (_, more) => more({ codes: [code] }));
  await hears(p, "#v-signin", /The number was typed on studio, but no computer has answered this phone\./, 20e3);

  // The other way round: a phone takes the code, and never comes with it.
  const q = await paired(await phone()), shows = {};
  await more(q, "Add a phone");
  await github(q, "#v-add");
  await q.waitForSelector("#add-number");
  await p.context().setOffline(true);
  shows.over = sam.account.door({ name: "Old phone", store, onNumber: (x) => { shows.number ||= x; } });
  shows.over.stand({ tapped: true }).catch(() => {});
  await until(() => shows.number, "a number");
  await q.fill("#add-number", shows.number);
  await q.click('#v-add button:has-text("Let it in")');
  await hears(q, "#add-h", "Old phone isn't in yet", 40e3);
});

test("a phone that manages no computer lets nobody in", async () => {
  const p = await paired(await phone());
  await w.letInBefore("Android phone");
  await w.daemon.session("notes", { scope: "cloud", lines: LINES, title: "Notes" });
  await p.reload();
  await live(p);
  await more(p, "Add a phone");
  await github(p, "#v-add");
  await hears(p, "#v-add", /None of your computers that this phone may let another one in on is connected right now\. This phone may let nobody in on workbench\.$/);
  assert.equal(await p.locator('#v-add button:has-text("Let it in")').isDisabled(), true);
});

test("on an iPhone the app goes on the Home Screen before anybody signs in. For the one that is there already, somebody can say yes to a computer in Safari", async () => {
  const p = await phone("safari"), d = await w.another("studio");
  try {
    await p.goto(w.app);
    await p.waitForSelector("#v-home:not([hidden])");
    assert.match(await says(p, "#v-home"), /You sign in there, and then let it in once\..* Open slash-rc from your Home Screen, and sign in there\. Use it in Safari instead$/);
    await p.click("#home-here");
    await p.waitForSelector(".start button");

    await p.goto("about:blank");
    await p.goto(await d.cloudCode());
    await p.waitForSelector("#v-home:not([hidden])");
    assert.match(await says(p, "#home-says"), /it adds this computer to your account\.$/);
    await p.click("#home-has summary");
    await p.click('#home-has button:has-text("Add this computer")');
    accounts().s.github.person = ROBIN;
    await github(p, "#v-signin");
    await title(p, "Add this computer to robin's account?");
    assert.match(await says(p, "#v-signin"), /the app on your Home Screen shows a number/);
    await p.click('#v-signin button:has-text("Add it")');
    await title(p, "It's in robin's account");
    await until(async () => (await whose(d)) === "robin (GitHub)", "in the account", 15e3);
    assert.equal((await status(d)).devices.length, 0, "Safari has nothing of it");
    const app = await signedIn(await phone("homescreen"), ROBIN);
    assert.match((await confirm(d, await number(app))).message, /^Paired: iPhone web\. /);
    await app.waitForSelector(".news .why");

    // Whoever stays in Safari pairs it there.
    const q = await phone("safari");
    await q.goto(w.app);
    await q.click("#home-here");
    await github(q, ".start");
    await number(q);
  } finally {
    w.others.splice(w.others.indexOf(d), 1);
    await d.stop();
  }
});

test("every screen for signing in, at every width, with large letters, by day and by night: nothing sticks out or is too small, and axe finds nothing", async () => {
  const axe = { bypassCSP: true }, p = await phone("android", axe), q = await phone("homescreen", axe), s = await phone("safari", axe), d = await w.another("a-machine-with-quite-a-long-name-in-the-attic");
  try {
    await p.goto(w.app);
    await p.waitForSelector(".start button");
    await look(p, "signin-start");
    await s.goto(await d.cloudCode());
    await s.click("#home-has summary");
    await look(s, "signin-home");
    await s.click("#home-here");
    await title(s, "Add this computer to your account?");
    await look(s, "signin-asks");
    await signedIn(p, KIM);
    await title(p, "No computer is in kim's account yet");
    await look(p, "signin-none");
    await p.click('#v-signin button:has-text("Sign out")');

    await paired(p, box);
    await look(p, "signin-account");
    await more(p, "Add a phone");
    await look(p, "signin-add-first");
    accounts().s.github.person = SAM;
    await github(p, "#v-add");
    await hears(p, "#v-add", /connected to build-box and workbench\.$/);
    await look(p, "signin-add");
    await signedIn(q);
    const n = await number(q);
    await look(q, "signin-number");
    await p.fill("#add-number", other(n));
    await p.keyboard.press("Enter");
    await p.waitForSelector("#add-why:not([hidden])");
    await look(p, "signin-add-wrong");
    await hears(q, '#v-signin [role="status"]', /^Somebody has typed another number/, 20e3);
    await look(q, "signin-number-tried");
    await box.kill();
    await hears(p, "#v-add", /build-box isn't connected right now/, 20e3);
    await p.fill("#add-number", await number(q));
    await p.keyboard.press("Enter");
    await hears(p, "#add-h", "iPhone web is in", 25e3);
    await look(p, "signin-added");
    await q.waitForSelector(".news .why");
    await look(q, "signin-in");
    await p.click('#v-add button:has-text("Done")');
    await p.click(".tabs a");
    await p.click('.tabs a[href="#/connections"]');
    await p.click("#more");
    await look(p, "signin-sheet");
    await p.keyboard.press("Escape");
    await p.click('#v-connections .account button:has-text("Sign out")');
    await more(p, "Show a number");
    await look(p, "signin-first");
    accounts().says = "no";
    await github(p, "#v-signin");
    await title(p, "You're not signed in");
    await look(p, "signin-not");
  } finally {
    w.others.splice(w.others.indexOf(d), 1);
    await d.stop();
  }
});
