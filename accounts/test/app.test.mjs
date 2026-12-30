// What the web app has for all this, web/account.js, with the service: what it asks for, what it keeps, and what it says to the person when something goes
// wrong. support.mjs lets it ask only for what a browser sends at once from the app's page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fingerprint } from "../../lib/cloud/proof.mjs";
import { Account } from "../../web/account.js";
import { DAY, ORIGIN, WEB_APP, household, random, service } from "./support.mjs";

const again = (app) => new Account({ url: ORIGIN, storage: app.account.storage, fetch: (...all) => app.fetch(...all), clock: app.s.time.clock }); // the same browser, after the page was loaded again
const hashOf = (address) => new URL(address).hash;

test("the secret of a sign-in stays in the browser, and only its fingerprint goes to the service", async () => {
  const s = service(), app = s.webApp(), to = new URL(app.account.begin("github"));
  const { verifier } = JSON.parse(app.kept.get("slash-rc.signin"));
  assert.deepEqual([to.origin + to.pathname, Object.fromEntries(to.searchParams)], [`${ORIGIN}/in/github`, { app: "web", challenge: await fingerprint(verifier) }]);
  assert.ok(!to.href.includes(verifier));
  assert.equal(new URL(app.account.begin("apple")).pathname, "/in/apple");
  assert.notEqual(JSON.parse(app.kept.get("slash-rc.signin")).verifier, verifier, "each time another one");
  assert.equal(app.asked.length, 0);
});

test("somebody signs in, the page is loaded again, and they still are, until they sign out", async () => {
  const s = service(), app = s.webApp(), at = await app.goes();
  assert.equal(app.account.who, null);
  const page = again(app); // the way there and back loads the page anew
  assert.deepEqual(await page.finish(hashOf(at)), { name: "octocat", by: "github", computers: 0, why: "" });
  assert.deepEqual([page.who, again(app).who], [{ name: "octocat", by: "github" }, { name: "octocat", by: "github" }]);
  assert.deepEqual([...app.kept.keys()], ["slash-rc.account"], "the secret is done with");
  assert.equal(await again(app).finish(hashOf(at)), null, "also if the page is opened with the same address once more");
  s.github.person = { id: 583231, login: "octocat-2" };
  await s.browser().signIn("/");
  await page.me();
  assert.equal(again(app).who.name, "octocat-2", "it goes by the name that they have now");
  await page.signOut();
  assert.deepEqual([page.who, app.kept.size, s.db.rows("SELECT what FROM signins").map((one) => one.what)], [null, 0, ["web"]]);
});

test("what stands behind the # is left alone unless it is about signing in", async () => {
  const s = service(), app = s.webApp();
  for (const hash of ["", "#", null, undefined, "#in", "#in=", "#in=a b", "#in=x&c=1", `#c=1.${"a".repeat(22)}.${"b".repeat(43)}`, "#settings", "#login=x", `#in=${"X".repeat(42)}`, `#in=${"X".repeat(44)}`]) assert.equal(await app.account.finish(hash), null, String(hash));
  assert.equal(app.asked.length, 0);
});

test("whoever isn't signed in hears why, and what to do", async () => {
  const s = service(), app = s.webApp(), says = async (hash) => { const e = await app.account.finish(hash).then(() => null, (one) => one); return [e?.code, e?.message]; };
  assert.deepEqual(await says(hashOf(await app.goes({ cancels: true }))), ["declined", "You're not signed in: you stopped at GitHub."]);
  assert.deepEqual(await says("#in=late"), ["late", "That took too long, or it was begun in another window. Sign in again."]);
  assert.deepEqual(await says("#in=away"), ["away", "GitHub didn't answer. Try again in a few minutes."]);
  assert.deepEqual(await says("#in=often"), ["often", "Too many requests came from your network. Wait a minute, then try again."]);
  assert.deepEqual(await says("#in=ours"), ["ours", "Something is wrong at the account service. Try again in a few minutes."]);
  assert.deepEqual(await says("#in=constructor"), ["constructor", "Something is wrong at the account service. Try again in a few minutes."], "a word that this app doesn't know yet");
  const slow = await app.goes();
  s.now += 601;
  assert.equal((await says(hashOf(slow)))[0], "late");
  app.kept.clear();
  assert.equal((await says(`#in=${random()}`))[0], "late", "nothing was begun in this browser");
  assert.equal(app.account.who, null);
});

test("the app hears what a sign-in was for, however it ended, and the service never does", async () => {
  const s = service(), app = s.webApp(), hears = async (hash) => (await again(app).finish(hash).catch((e) => e.data)).why;
  assert.equal(await hears(hashOf(await app.goes({ why: "door" }))), "door");
  assert.equal(await hears(hashOf(await app.goes({ why: "scanned", cancels: true }))), "scanned");
  assert.equal(await hears(`#in=${random()}`), "scanned", "a code that isn't its own");
  app.lost = "way";
  assert.equal(await hears(`#in=${random()}`), "scanned", "without a network");
  const slow = await app.goes({ why: "letanotherin" });
  s.now += 601;
  assert.equal(await hears(hashOf(slow)), "letanotherin");
  assert.equal(await hears(hashOf(await app.goes())), "", "and the next one is for nothing again");
  assert.ok([...s.said, ...app.asked].every((one) => !/door|scanned|letanotherin/.test(JSON.stringify(one))));
  for (const bad of ["Door", "two words", "a".repeat(13), "x1", null, 5]) assert.throws(() => app.account.begin("github", bad), /up to 12 letters/, String(bad));
});

test("nobody is signed in to somebody else's account by an address that they open", async () => {
  const s = service(), thief = s.webApp(), app = s.webApp();
  const theirs = hashOf(await thief.goes({ person: { id: 7, login: "thief" } }));
  await assert.rejects(app.account.finish(theirs), { code: "late" }, "nothing was begun here");
  app.account.begin("github");
  await assert.rejects(app.account.finish(theirs), { code: "code" }, "nor is it this one's");
  assert.deepEqual([app.account.who, s.db.rows("SELECT * FROM signins").length], [null, 0]);
  s.github.person = { id: 583231, login: "octocat" };
  assert.equal((await app.signIn()).name, "octocat");
});

test("when the network is away, a sign-in can go on, and signing out holds here all the same", async () => {
  const s = service(), app = s.webApp(), hash = hashOf(await app.goes());
  app.lost = "way";
  await assert.rejects(app.account.finish(hash), { code: "away", message: "Couldn't reach the account service. Check this phone's internet connection, or try again in a minute." });
  assert.equal((await app.account.finish(hash)).name, "octocat");
  app.lost = "way";
  await assert.rejects(app.account.signOut(), { code: "away" });
  assert.deepEqual([app.account.who, app.kept.size], [null, 0]);
  assert.equal(s.db.rows("SELECT * FROM signins").length, 1, "the account's page can end it");
  const asked = app.asked.length;
  await assert.rejects(app.account.me(), { code: "signin", message: "You're signed out. Sign in again." });
  await assert.rejects(app.account.door({ name: "iPad" }).stand(), { code: "signin" });
  assert.equal(app.asked.length, asked, "and nothing is asked without a sign-in");
});

test("a sign-in that was ended elsewhere is forgotten as soon as the service says so", async () => {
  const s = service(), app = s.webApp(), b = s.browser();
  await app.signIn();
  await b.signIn("/");
  await b.press("/signout/others");
  await assert.rejects(app.account.me(), { code: "signin" });
  assert.deepEqual([app.account.who, app.kept.size], [null, 0]);
  await app.signIn();
  await b.press("/signout/others");
  await app.account.signOut(); // it is what they wanted
  assert.equal(app.account.who, null);
});

test("an answer that comes after signing out, or for an earlier sign-in, changes nothing", async () => {
  const s = service(), app = s.webApp(), name = () => JSON.parse(app.kept.get("slash-rc.account") ?? "null")?.name;
  const held = (page) => { // the answer to the next request, until go(). given: once the service has given it
    let go, gives;
    const { fetch } = page, until = new Promise((done) => { go = done; }), given = new Promise((done) => { gives = done; });
    page.fetch = async (...all) => { page.fetch = fetch; const res = await fetch(...all); gives(); await until; return res; };
    return { go, given };
  };
  await app.signIn();
  let { go, given } = held(app.account);
  const late = app.account.me();
  await given;
  await app.account.signOut();
  go();
  assert.equal((await late).name, "octocat");
  assert.deepEqual([app.account.who, app.kept.size], [null, 0], "they stay signed out");

  // The same for one who has signed in anew meanwhile, to another account.
  await app.signIn();
  const page = again(app);
  ({ go, given } = held(page));
  const earlier = page.me();
  await given;
  await page.signOut();
  assert.equal(page.who, null);
  await app.signIn({ id: 7, login: "somebody" });
  go();
  await earlier;
  assert.deepEqual([page.who, name()], [null, "somebody"]);

  // One window asks, and in another one they sign in to another account before the answer is there.
  const first = again(app);
  ({ go, given } = held(first));
  const about = first.me();
  await given;
  await app.signIn({ id: 583231, login: "octocat" });
  go();
  assert.equal((await about).name, "somebody");
  assert.equal(name(), "octocat");

  // They sign out in a browser that doesn't let go of what it keeps.
  const last = again(app);
  ({ go, given } = held(last));
  const after = last.me();
  await given;
  last.storage = { ...last.storage, removeItem() { throw new Error("not now"); } };
  await last.signOut();
  go();
  await after;
  assert.deepEqual([last.who, name()], [null, "octocat"]);
});

test("signing in again in the same browser leaves nothing of the earlier sign-in", async () => {
  const s = service(), app = s.webApp(), token = () => JSON.parse(app.kept.get("slash-rc.account")).token, isGood = async (signin) => (await s.ask("POST", "/v1/me", { body: JSON.stringify({ signin }) })).status === 200;
  const asked = () => JSON.parse(app.asked.findLast((one) => one.path === "/v1/signin").body);
  await app.signIn();
  assert.ok(!("signin" in asked()), "the first time there is none");
  const first = token(), page = again(app);
  assert.equal((await page.finish(hashOf(await app.goes({ person: { id: 7, login: "somebody" } })))).name, "somebody");
  assert.deepEqual([asked().signin, await isGood(first), await isGood(token()), s.db.rows("SELECT * FROM signins WHERE what = 'app'").length], [first, false, true, 1]);

  // They begin again, and nothing comes of it: they are still signed in.
  const second = token(), slow = hashOf(await app.goes());
  s.now += 61;
  await assert.rejects(again(app).finish(slow), { code: "code" });
  assert.deepEqual([again(app).who.name, token(), await isGood(second)], ["somebody", second, true]);
});

test("two windows of one browser: only the sign-in that is refused is forgotten, not a newer one", async () => {
  const s = service(), app = s.webApp(), b = s.browser();
  await app.signIn();
  const other = again(app);
  await b.signIn("/");
  await b.press("/signout/others");
  await app.signIn(); // in the first window, before the second one has asked for anything
  await assert.rejects(other.me(), { code: "signin" });
  assert.deepEqual([other.who, app.account.who?.name, again(app).who?.name], [null, "octocat", "octocat"]);
  await other.signOut().catch((e) => assert.equal(e.code, "signin"));
  assert.equal((await again(app).me()).name, "octocat");

  // A refusal that comes late, in the window that has signed in anew.
  const old = app.account.saved.token;
  await app.signIn();
  await assert.rejects(app.account.send("me", { signin: random() }), { code: "signin" });
  app.account.forget(old);
  assert.deepEqual([app.account.who?.name, again(app).who?.name], ["octocat", "octocat"]);
});

test("what was tried at a door outlasts the page, and a browser that keeps nothing lets nobody in", async () => {
  const s = service(), app = s.webApp(), typed = s.webApp();
  await app.signIn();
  await typed.signIn();
  const wants = { name: "iPad" }, stands = app.account.door(wants), waits = stands.stand();
  await s.time.sleep(1000);
  const number = stands.shows, wrong = number === "123456" ? "123457" : "123456";
  await assert.rejects(typed.account.opener({ from: "iPhone" }).letIn(wrong, () => {}), { code: "wrong" });
  await assert.rejects(again(typed).opener({ from: "iPhone" }).letIn(wrong, () => {}), { code: "used" });
  assert.equal(JSON.parse(app.kept.get("slash-rc.came")).numbers, 1);
  stands.leave();
  await waits;

  // What was typed stays for ten minutes, and goes when the app is opened after that.
  await s.time.sleep(9 * 60e3);
  again(typed);
  assert.deepEqual(JSON.parse(typed.kept.get("slash-rc.tried")).tried.map(([one]) => one), [wrong]);
  await s.time.sleep(61e3);
  again(typed);
  assert.equal(typed.kept.has("slash-rc.tried"), false);

  app.kept.set("slash-rc.came", JSON.stringify({ v: 1, url: ORIGIN, numbers: 6, at: s.time.now }));
  await assert.rejects(again(app).door(wants).stand(), { code: "tries" });
  const setItem = typed.account.storage.setItem;
  typed.account.storage.setItem = () => { throw new Error("QuotaExceededError"); };
  await assert.rejects(typed.account.opener({ from: "iPhone" }).letIn(number, () => {}), { code: "disk" });
  typed.account.storage.setItem = setItem;
});

test("too many requests, a service that fails, and an answer that is none: each has its words", async () => {
  const full = { on: false }, s = service({ PLACES: { limit: async () => ({ success: !full.on }) } }), app = s.webApp();
  await app.signIn();
  full.on = true;
  await assert.rejects(app.account.me(), { code: "often", status: 429 });
  full.on = false;
  s.db.fails = () => true;
  await assert.rejects(app.account.me(), { code: "later", status: 503 });
  s.db.fails = null;
  const { ask } = s;
  const answers = (status, text) => { s.ask = async () => ({ status, text, headers: new Headers({ "access-control-allow-origin": new URL(WEB_APP).origin }) }); };
  answers(502, "<html>");
  await assert.rejects(app.account.me(), { code: "away" });
  answers(418, JSON.stringify({ error: { code: "teapot" } }));
  await assert.rejects(app.account.me(), { code: "teapot", message: "The account service answered 418 (teapot)." });
  answers(500, "null");
  await assert.rejects(app.account.me(), { code: "", message: "The account service answered 500." });
  s.ask = ask;
  assert.equal((await app.account.me()).name, "octocat", "none of that signs anybody out");
});

test("a request that nobody answers is given up: after 12 seconds, and as much more as it asked to wait", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const account = new Account({ url: ORIGIN, storage: null, fetch: (_, { signal }) => new Promise((__, no) => { signal.addEventListener("abort", () => no(new Error("over"))); }) });
  account.saved = { token: random(), name: "octocat", by: "github" };
  for (const [wait, sec] of [[undefined, 12], [25, 37]]) {
    let over = null;
    account.ask("me", { wait }).catch((e) => { over = e.code; });
    t.mock.timers.tick(sec * 1000 - 1);
    await null; await null; await null;
    assert.equal(over, null);
    t.mock.timers.tick(1);
    for (let n = 0; n < 9; n++) await null;
    assert.equal(over, "away");
  }
});

test("a browser that keeps nothing can't sign in, and says so before it goes anywhere", async () => {
  const s = service(), full = { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); }, removeItem: () => {} };
  for (const storage of [null, full]) {
    const app = s.webApp({ storage });
    assert.equal(app.account.who, null);
    assert.throws(() => app.account.begin("github"), { code: "storage" });
  }
  const app = s.webApp();
  await app.signIn();
  assert.equal(new Account({ url: "https://account.example.org", storage: app.account.storage }).who, null, "what is kept for one service means nothing at another");
  app.kept.set("slash-rc.account", "{");
  assert.equal(again(app).who, null);
});

test("the app's requests are the ones that a browser sends at once, and the sign-in is in none of their addresses", async () => {
  const s = service(), { computer } = await household(s), app = s.webApp();
  await app.signIn();
  const { token } = JSON.parse(app.kept.get("slash-rc.account")), door = app.account.door({ name: "iPad" }), waits = door.stand();
  await s.time.sleep(1000);
  await assert.rejects(computer.opener().letIn("no", () => {}), { code: "number" });
  door.leave();
  assert.equal(await waits, null);
  await app.account.me();
  await s.time.sleep(1000);
  await app.account.signOut();
  assert.deepEqual([...new Set(app.asked.map((one) => one.path))], ["/v1/signin", "/v1/doors", "/v1/doors/talk", "/v1/doors/leave", "/v1/me", "/v1/signout"]);
  assert.ok(s.said.every((one) => !one.path.includes(token)));
  s.now += DAY;
});
