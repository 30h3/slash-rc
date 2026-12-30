// The iPhone app signs in to a slash-rc account, so that "Use it away from home" works with a computer that is in none, and nobody types anything
// there. Against the real account service, with a stand-in for GitHub, a real relay that takes only computers with that service's pass, and a real
// computer with a session. Where an honest one wouldn't say it, the computer is made up.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Daemon, sleep, until } from "../../test/support/daemon.mjs";
import { Accounts, BACK, WANTS_PASS, comes, computer, next, signsIn, windows } from "./accounts.mjs";
import { Phone } from "./phone.mjs";
import { build } from "./program.mjs";
import { taken } from "./somebody.mjs";
import { World } from "./world.mjs";

const skip = build() || false;
const VPN = "Away from home it takes slash-rc Cloud or your own VPN.", ONLY = `This iPhone reaches studio only on your home network. ${VPN}`, ANYWHERE = "On. This iPhone reaches studio from anywhere, as long as it's awake and online.";
const OUT = "Your computer isn't in a slash-rc account yet. Type /slash-rc cloud there to sign in.";
const INTO = (who, name = "studio") => `slash-rc Cloud needs an account: ${name} goes into yours, ${who}.`, FIRST = "slash-rc Cloud needs an account: studio goes into yours. You sign in with Apple or GitHub, once for all your computers.";
const KEY = /^[A-Za-z0-9_-]{43}$/;

const stands = (p, on = p.on) => p.do("away", { on });
const joins = (p, on = p.on) => p.do("joins", { on });
const account = (p) => p.do("account");
const tap = async (p, on = p.on, more) => { await p.do("use away", { on, ...more }); return stands(p, on); };
// … and whoever has to sign in for it does.
const enters = async (p, a, who, on) => { const n = windows(p).length, tapped = tap(p, on); await signsIn(p, a, n, who); return tapped; };
const says = async (p, on) => { const { state, words, problem } = await stands(p, on); return [state, words, problem]; };
const far = (p, home = p.on) => until(async () => (await p.computers()).find((c) => c.from === home && c.state === "live")?.on, "the way through Cloud", 15e3);
const home = async (t, more) => { const a = await Accounts.start(t); return { a, w: await World.start(t, { away: true, open: false, accounts: a, rig: WANTS_PASS, config: computer("studio"), ...more }) }; };
const log = (d) => fs.readFileSync(path.join(d.dir, "daemon.log"), "utf8");

// A second computer in the same home.
async function another(t, w, a, name) {
  const d = await Daemon.start({ ...computer(name), cloud: { relay: w.net.relay, app: "https://app.example.invalid/", account: a.url } });
  t.after(() => d.stop());
  await d.session("canvas");
  const code = async () => (await d.call("POST", "/local/pair", {})).pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${d.port}`), { on } = await w.p.pair(await code(), w.net);
  await w.p.live(on);
  return { d, on, code };
}

// ---------------------------------------------------------------- the tap

test("one tap at home with a computer that is in no account: somebody signs in on the phone, and the session goes on from anywhere", { skip }, async (t) => {
  const { a, w } = await home(t), { p, d, s } = w, c = s.courier();
  t.after(() => { c.running = false; });
  await p.open("atlas");
  assert.deepEqual([await says(p), await joins(p)], [["off", ONLY, null], { account: FIRST, signsIn: true, full: false, upToComputer: false }]);
  await sleep(300);
  assert.deepEqual([a.heard, w.rig.relay.conns.size, (await account(p)).kept], [[], 0, false], "nobody is asked anything before the tap");

  const tapped = tap(p), { page } = await next(p, 0), { searchParams, origin, pathname } = new URL(page);
  assert.deepEqual([origin, pathname, [...searchParams.keys()], searchParams.get("app")], [a.url, "/in/github", ["app", "challenge"], "ios"]);
  assert.match(searchParams.get("challenge"), KEY);
  assert.deepEqual([(await stands(p)).state, (await stands(p)).ready, (await account(p)).doing], ["connecting", false, "signingIn"]);
  assert.deepEqual(a.heard, [], "the phone itself has sent nothing yet");
  await comes(p, await a.goes(page));
  assert.deepEqual(await tapped, { state: "on", words: ANYWHERE, problem: null, ready: true, home: true });

  assert.deepEqual([a.people(), await account(p)], [{ octocat: 1 }, { person: "octocat (GitHub)", doing: null, problem: null, gone: null, page: a.url, kept: true }]);
  assert.deepEqual(a.heard.filter((h) => /signin|claims|me/.test(h)), ["POST /v1/signin", "POST /v1/claims"]);
  assert.deepEqual([windows(p).length, p.number], [1, null], "one window, and no number to type");
  assert.deepEqual([(await joins(p)).account, (await d.call("GET", "/local/status")).devices.map((x) => [x.name, x.via, !!x.away])], [null, [["iPhone", "lan", true]]]);
  // The session went on all the while, and goes on from elsewhere.
  assert.equal(p.news.filter((m) => m.e === "hello" && m.on === p.on).length, 1, "at home it never had to connect again");
  const on = await far(p);
  w.wire.cut();
  await until(async () => (await p.computer()).state !== "live", "the phone to notice that it has left home", 15e3);
  await p.open("atlas", on);
  await p.do("send", { text: "From the train" });
  await until(() => c.got.length, "the message", 15e3);
  assert.match(c.got[0].text, /From the train$/);
});

test("the next computer takes one tap and no window. One in somebody else's account takes nothing of mine, and stays there", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w;
  assert.equal((await enters(p, a)).state, "on");
  const attic = await another(t, w, a, "attic"), den = await another(t, w, a, "den");
  assert.deepEqual([(await joins(p)).account, await joins(p, attic.on)], [null, { account: INTO("octocat (GitHub)", "attic"), signsIn: false, full: false, upToComputer: false }], "one that is in, and one that isn't");
  assert.equal((await tap(p, attic.on)).state, "on");
  assert.deepEqual([windows(p).length, a.people()], [1, { octocat: 2 }]);
  // Somebody else in the house, with a phone of their own.
  const q = new Phone("Their phone");
  await q.do("service", { at: a.url });
  await q.pair(await den.code(), w.net);
  await q.live();
  a.jar = {};
  assert.equal((await enters(q, a, { as: "hubber", id: 7 })).state, "on");
  a.heard.length = 0;
  await until(async () => (await joins(p, den.on)).account === null, "this phone to hear that it is in an account");
  assert.equal((await tap(p, den.on)).state, "on");
  assert.deepEqual([windows(p).length, a.people(), a.heard.filter((h) => /claims|signin/.test(h))], [1, { hubber: 1, octocat: 2 }, []]);
});

test("two computers tapped at once: one window for both", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w, attic = await another(t, w, a, "attic"), both = [tap(p), tap(p, attic.on)];
  await signsIn(p, a, 0);
  assert.deepEqual([(await Promise.all(both)).map((x) => x.state), windows(p).length, a.people()], [["on", "on"], 1, { octocat: 2 }]);
});

test("whoever closes the window, or says no at GitHub, is told that it's still off, without a fuss, and can tap again", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w;
  for (const [n, came] of [null, `${BACK}?error=declined`].entries()) {
    const tapped = tap(p);
    await next(p, n);
    await comes(p, came);
    assert.deepEqual(await tapped, { state: "off", words: `You didn't sign in, so it's still off. ${ONLY}`, problem: null, ready: true, home: true });
    assert.deepEqual([(await account(p)).person, (await account(p)).problem, await p.toasts(), a.heard], [null, null, [], []]);
  }
  await p.do("settings", { open: false });
  assert.equal((await stands(p)).words, ONLY, "old news once Settings are closed");
  // The same from Settings, without a computer.
  const signed = p.do("sign in");
  await next(p, 2);
  await comes(p, null);
  await signed;
  assert.deepEqual([(await account(p)).problem, await p.toasts()], [null, []]);
  assert.equal((await enters(p, a)).state, "on");
});

// ---------------------------------------------------------------- what can go wrong

test("an account with as many computers as it takes, and one whose time is over: the computer says so, and the account's page is where that changes", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w, signed = p.do("sign in");
  await signsIn(p, a, 0);
  await signed;
  for (let i = 0; i < 20; i++) a.rows("INSERT INTO computers (key, person, since, last) SELECT ?, id, 1, 1 FROM people", `key ${i}`);
  assert.deepEqual([await tap(p), (await joins(p)).full], [{ state: "off", words: ONLY, problem: `Your slash-rc account has as many computers as it takes. Remove one there first: ${a.url}`, ready: true, home: true }, true]);
  a.rows("DELETE FROM computers");
  a.rows("UPDATE people SET until = 0");
  assert.deepEqual([(await tap(p)).problem, (await joins(p)).full], ["Your time in slash-rc Cloud is over.", false]);
  a.rows("UPDATE people SET until = NULL");
  assert.deepEqual([(await tap(p)).state, windows(p).length, a.people()], ["on", 1, { octocat: 1 }]);
});

const OFTEN = "Too many requests came from your network or your account. Wait a minute, then try again.", WRONG = "Something is wrong at the account service. Try again in a few minutes.", NOBODY = "Couldn't reach the account service. Check this iPhone's internet connection, or try again in a minute.";
const no = (status, code) => (_, res) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: { code } }));
const plain = (status, text, headers = {}) => (_, res) => res.writeHead(status, headers).end(text);

test("the account service out of patience, out of order or out of reach: said as it is, nothing is on, and the next tap goes on from there", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w, elsewhere = await Accounts.start(t);
  for (const [n, [name, instead, words]] of [
    ["POST /v1/signin", no(429, "often"), OFTEN], ["POST /v1/signin", plain(429, "<title>You are being rate limited</title>"), OFTEN], ["POST /v1/signin", no(503, "later"), WRONG], ["POST /v1/signin", plain(200, "{}"), WRONG],
    ["POST /v1/signin", plain(200, JSON.stringify({ token: "short", name: "octocat", by: "github" })), WRONG], ["POST /v1/signin", plain(200, JSON.stringify({ token: "A".repeat(43), name: " ", by: "github" })), WRONG], ["POST /v1/signin", (_, res) => res.destroy(), NOBODY],
  ].entries()) {
    a.instead = { [name]: instead };
    assert.deepEqual(await enters(p, a), { state: "off", words: ONLY, problem: words, ready: true, home: true }, `${name}, ${n}`);
    assert.deepEqual([(await account(p)).person, (await account(p)).kept], [null, false]);
  }
  // Signed in by now, so it is about the claim. Whoever sends the phone elsewhere doesn't get its sign-in there.
  a.instead = {};
  const n = windows(p).length, signed = p.do("sign in");
  await signsIn(p, a, n);
  await signed;
  for (const [instead, words] of [[no(429, "often"), OFTEN], [no(503, "later"), WRONG], [plain(200, JSON.stringify({ claim: "short" })), WRONG], [plain(307, "", { location: `${elsewhere.url}/v1/claims` }), WRONG], [(_, res) => res.destroy(), NOBODY]]) {
    a.instead = { "POST /v1/claims": instead };
    assert.equal((await tap(p)).problem, words);
  }
  assert.deepEqual([elsewhere.heard, windows(p).length, a.people()], [[], n + 1, { octocat: 0 }]);
  // The computer's own way there.
  a.instead = { "POST /v1/computers": no(429, "often") };
  assert.equal((await tap(p)).problem, "slash-rc Cloud has been asked too often from this network. Try again in a minute.");
  a.instead = {};
  assert.deepEqual([(await tap(p)).state, a.people()], ["on", { octocat: 1 }]);
});

test("called back with somebody else's code, with none, with two, at another address, or a second time: nobody is signed in by that", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w, USED = "That sign-in was used already, or took too long. Sign in again.", random = () => crypto.randomBytes(32).toString("base64url");
  // Somebody has signed in on their own phone, and gets their code to this one.
  const theirs = await a.goes(`${a.url}/in/github?app=ios&challenge=${random()}`, { as: "hubber", id: 7 });
  assert.match(theirs, /^ai\.slash-rc\.app:\/\/in\?code=[A-Za-z0-9_-]{43}$/);
  for (const [address, words, sent] of [
    [theirs, USED, 1], [`${BACK}?code=${random()}`, USED, 1], [BACK, USED, 0], [`${BACK}?code=`, USED, 0], [`${BACK}?code=short`, USED, 0], [`${BACK}?code=${random()}&code=${random()}`, USED, 0], [`${BACK}/x?code=${random()}`, USED, 0],
    [`ai.slash-rc.app://out?code=${random()}`, USED, 0], [`ai.slash-rc.app.other://in?code=${random()}`, USED, 0], [`${a.url}/in?code=${random()}`, USED, 0],
    [`${BACK}?error=late`, "That took too long. Sign in again.", 0], [`${BACK}?error=away`, "GitHub didn't answer. Try again in a few minutes.", 0], [`${BACK}?error=often`, OFTEN, 0], [`${BACK}?error=ours`, WRONG, 0], [`${BACK}?error=whatever+they+like`, WRONG, 0],
  ]) {
    const n = windows(p).length, tapped = tap(p);
    a.heard.length = 0;
    await next(p, n);
    await comes(p, address);
    assert.deepEqual([(await tapped).problem, a.heard.length], [words, sent], address);
  }
  // Its own, twice: the second time it's for another try, whose secret doesn't go with it.
  const n = windows(p).length, first = p.do("sign in"), own = await a.goes((await next(p, n)).page);
  await comes(p, own);
  await first;
  assert.equal((await account(p)).person, "octocat (GitHub)");
  await p.do("sign out");
  const second = p.do("sign in");
  await next(p, n + 1);
  await comes(p, own);
  await second;
  assert.deepEqual([(await account(p)).person, (await p.toasts()).at(-1)], [null, ["Couldn't sign you in", USED]]);
  // The page that opened said a new challenge each time.
  assert.equal(new Set(windows(p).map((x) => x.page)).size, windows(p).length);
});

test("the app is closed in the middle of a sign-in: started again it knows nothing of it, and one tap does it all", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w;
  p.do("use away", { on: p.on }).catch(() => {});
  const { page } = await next(p, 0);
  await p.do("start", w.net);
  await p.live();
  assert.deepEqual([await says(p), (await account(p)).person, (await joins(p)).signsIn, await p.toasts()], [["off", ONLY, null], null, true, []]);
  await comes(p, await a.goes(page)); // it comes back to an app that didn't ask
  assert.deepEqual([(await account(p)).person, a.heard.filter((h) => h.startsWith("POST"))], [null, []]);
  // And closed once it was signed in, before the computer heard.
  a.instead = { "POST /v1/claims": () => {} };
  p.do("use away", { on: p.on }).catch(() => {});
  await signsIn(p, a, 1);
  await until(() => a.heard.includes("POST /v1/claims"), "the phone to ask for a claim");
  await p.do("start", w.net);
  await p.live();
  a.instead = {};
  assert.deepEqual([(await account(p)).person, (await stands(p)).state, (await joins(p)).account], ["octocat (GitHub)", "off", INTO("octocat (GitHub)")]);
  assert.deepEqual([await tap(p), windows(p).length], [{ state: "on", words: ANYWHERE, problem: null, ready: true, home: true }, 2]);
});

test("a phone that can't keep the sign-in says so, and leaves none behind at the service", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w;
  await p.do("lock", { lock: true });
  assert.equal((await enters(p, a)).problem, "This iPhone couldn't keep your sign-in. Unlock it, then try again.");
  assert.deepEqual([(await account(p)).person, a.rows("SELECT count(*) AS n FROM signins")[0].n, a.people()], [null, 0, { octocat: 0 }]);
  await p.do("lock", { lock: false });
  assert.equal((await enters(p, a)).state, "on");
});

// ---------------------------------------------------------------- the account in Settings

test("the sign-in is kept for all computers, asks nothing at a start, and one that was ended elsewhere is made anew by the tap that needs it", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w, signed = p.do("sign in");
  await signsIn(p, a, 0);
  await signed;
  a.heard.length = 0;
  await p.do("start", w.net);
  await p.live();
  await sleep(300);
  assert.deepEqual([(await account(p)).person, a.heard], ["octocat (GitHub)", []]);
  // An app that was built for another service has no use for it, and this one still does.
  const other = await Accounts.start(t);
  for (const [at, person] of [[other.url, null], [a.url, "octocat (GitHub)"]]) {
    await p.do("service", { at });
    await p.do("start", w.net);
    assert.equal((await account(p)).person, person);
  }
  await p.live();
  assert.deepEqual([a.heard, other.heard], [[], []]);
  a.rows("DELETE FROM signins"); // "Sign out everywhere else", on the account's page
  assert.deepEqual([(await enters(p, a)).state, windows(p).length, a.people()], ["on", 2, { octocat: 1 }]);
});

test("signing out ends the sign-in here and there, and no pairing", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w, count = () => a.rows("SELECT count(*) AS n FROM signins")[0].n;
  await enters(p, a);
  const on = await far(p);
  await p.do("sign out");
  assert.deepEqual([await account(p), count()], [{ person: null, doing: null, problem: null, gone: null, page: a.url, kept: false }, 0]);
  await sleep(500);
  assert.deepEqual([await says(p), (await p.computers()).map((c) => [c.on, c.state])], [["on", ANYWHERE, null], [[p.on, "live"], [on, "live"]]]);
  await p.do("start");
  await p.live(on);
  assert.equal((await account(p)).person, null);
  // Nobody there, and one who doesn't know it any more.
  const LISTED = "You're signed out on this iPhone. The account service couldn't be reached, so your account's page still lists it. “Sign out everywhere else” there changes that.";
  for (const [n, [before, words, left]] of [[() => { a.isAway = true; }, LISTED, 1], [() => { a.isAway = false; a.rows("DELETE FROM signins"); }, null, 0]].entries()) {
    a.isAway = false;
    const signed = p.do("sign in");
    await signsIn(p, a, n + 1);
    await signed;
    before();
    await p.do("settings", { open: true });
    await p.do("sign out");
    assert.deepEqual([(await account(p)).person, (await account(p)).kept, (await account(p)).problem, count()], [null, false, words, left]);
    await p.do("settings", { open: false });
    assert.deepEqual([(await account(p)).problem, await p.toasts()], [null, []]);
  }
  // Signed in again before the service has answered: that the old one may still be listed is no news for them then.
  let late;
  a.isAway = false;
  const signed = p.do("sign in");
  await signsIn(p, a, 3);
  await signed;
  a.instead["POST /v1/signout"] = (_, res) => { late = res; };
  const leaves = p.do("sign out");
  await until(() => late, "the service to hear of it");
  const again = p.do("sign in");
  await signsIn(p, a, 4);
  await again;
  late.destroy();
  await leaves;
  assert.deepEqual([(await account(p)).person, (await account(p)).problem, await p.toasts()], ["octocat (GitHub)", null, []]);
});

test("deleting the account: gone there first and then here, the computers stay paired, and an answer that got lost isn't taken for a yes", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w;
  await enters(p, a);
  await far(p);
  await p.do("settings", { open: true });
  a.isAway = true;
  await p.do("delete account");
  assert.deepEqual([(await account(p)).person, (await account(p)).gone, (await account(p)).problem], ["octocat (GitHub)", null, `Your account may still be there. ${NOBODY}`]);
  a.isAway = false;
  a.lose = "DELETE /v1/me";
  await p.do("delete account");
  assert.deepEqual([(await account(p)).person, (await account(p)).problem, a.people()], ["octocat (GitHub)", `Your account may still be there. ${NOBODY}`, {}]);
  await p.do("delete account");
  assert.deepEqual([await account(p), await p.toasts()], [{ person: null, doing: null, problem: "You had been signed out already. If your account is still there, sign in once more and delete it then.", gone: null, page: a.url, kept: false }, []]);
  // Without any of that. For as long as it takes, no computer gets in.
  const signed = p.do("sign in");
  await signsIn(p, a, 1);
  await signed;
  assert.deepEqual([a.people(), (await account(p)).problem, (await stands(p)).ready], [{ octocat: 0 }, null, true]);
  let answered;
  a.instead = { "DELETE /v1/me": (_, res) => { answered = res; } };
  const first = p.do("delete account");
  await until(() => answered, "the request");
  assert.deepEqual([(await account(p)).doing, (await stands(p)).ready], ["deleting", false]);
  no(503, "later")(null, answered);
  await first;
  a.instead = {};
  await p.do("delete account");
  assert.deepEqual([await account(p), a.people()], [{ person: null, doing: null, problem: null, gone: "octocat (GitHub)", page: a.url, kept: false }, {}]);
  assert.deepEqual([(await p.computers()).map((c) => c.state), (await stands(p)).state], [["live", "live"], "on"]);
  await p.do("settings", { open: false });
  assert.equal((await account(p)).gone, null);
});

test("a computer that has left its account says so, and one tap puts it back", { skip }, async (t) => {
  const { a, w } = await home(t), { p, d } = w;
  await enters(p, a);
  const on = await far(p);
  await d.call("POST", "/local/cloud/leave");
  await until(async () => (await joins(p)).account, "this phone to hear it");
  assert.deepEqual([await says(p), (await joins(p)).account, a.people()], [["on", "On, but studio isn't in a slash-rc account any more. Until it is, this iPhone reaches it only at home.", null], INTO("octocat (GitHub)"), { octocat: 0 }]);
  assert.equal((await tap(p)).problem, null);
  await until(async () => (await stands(p)).words === ANYWHERE, "the computer to be connected again");
  assert.deepEqual([await joins(p), windows(p).length, a.people()], [{ account: null, signsIn: false, full: false, upToComputer: false }, 1, { octocat: 1 }]);
  await p.live(on);
  // Signed out here as well: then the window comes first, and whoever closes it hears that they didn't.
  await p.do("sign out");
  await d.call("POST", "/local/cloud/leave");
  await until(async () => (await joins(p)).signsIn, "this phone to hear it");
  const tapped = tap(p);
  await next(p, 1);
  await comes(p, null);
  assert.equal((await tapped).words, "You didn't sign in. On, but studio isn't in a slash-rc account any more. Until it is, this iPhone reaches it only at home.");
});

// ---------------------------------------------------------------- a computer that says what it likes

async function made(t, signIn, more = {}) {
  const a = await Accounts.start(t), p = new Phone(), taps = [], no = { status: 409, body: { error: OUT, code: "pass" } }, cloud = { on: false, mine: false, state: "off", text: OUT, signIn: typeof signIn === "function" ? signIn(a.url) : signIn };
  await p.do("service", { at: a.url, ...more });
  const c = await taken(p, t, { hello: { computer: "studio", cloud }, on: (url, b) => { if (url !== "/api/cloud") return undefined; taps.push(b); return c.no ?? no; } });
  return { a, p, c, taps, cloud };
}

test("a computer that goes by another account service: its own words, nothing to tap, and nobody is asked to sign in", { skip }, async (t) => {
  for (const signIn of [
    () => "https://account.example.org", (ours) => `${ours}/`, (ours) => `${ours}/in/github`, (ours) => `${ours}.example.org`, (ours) => `${ours}0`, (ours) => ours.slice(0, -1), (ours) => ours.replace("http:", "https:"), (ours) => ours.replace("//", "//me@"),
    (ours) => ours.toUpperCase(), (ours) => ` ${ours}`, (ours) => `${ours}\n`, (ours) => `https://example.org/?${ours}`, () => "x", () => `https://${"a".repeat(900)}.example.org`,
  ]) {
    const { a, p, taps, cloud } = await made(t, signIn);
    assert.deepEqual([await stands(p), await joins(p)], [{ state: "off", words: `${ONLY} ${OUT}`, problem: null, ready: true, home: true }, { account: null, signsIn: false, full: false, upToComputer: true }], cloud.signIn);
    assert.equal((await p.do("list")).offer, null);
    assert.equal((await tap(p)).problem, OUT, "and tapped all the same, it says what the computer says");
    assert.deepEqual([windows(p), a.heard, taps.map(Object.keys)], [[], [], [["on", "stream"]]]);
  }
});

test("a computer that names none, as before 0.5, and one with something else in its place: what it says after the tap, as ever", { skip }, async (t) => {
  for (const signIn of [undefined, "", 7, null, { shown: [] }]) {
    const { a, p, taps } = await made(t, signIn);
    assert.deepEqual([(await stands(p)).words, await joins(p)], [ONLY, { account: null, signsIn: false, full: false, upToComputer: false }]);
    assert.equal((await tap(p)).problem, OUT);
    assert.deepEqual([windows(p), a.heard, taps.map(Object.keys)], [[], [], [["on", "stream"]]]);
  }
});

test("an app that was built without an account service leaves it to the computer", { skip }, async (t) => {
  const p = new Phone();
  for (const at of ["", "$(ACCOUNT_SERVICE)", "http://account.example.org", "https://account.example.org/", "https://localhost", "account.example.org"]) assert.equal(await p.do("service", { at }), false, at);
  await taken(p, t, { hello: { computer: "studio", cloud: { on: false, mine: false, state: "off", text: OUT, signIn: "https://account.example.org" } } });
  assert.deepEqual([(await stands(p)).words, (await joins(p)).upToComputer, (await p.do("account").catch((e) => e)).code], [`${ONLY} ${OUT}`, true, "account"]);
});

test("a claim goes to the computer once, and one that doesn't get in with it leads to no second window", { skip }, async (t) => {
  const { a, p, c, taps } = await made(t, (ours) => ours);
  assert.equal((await enters(p, a)).problem, "studio couldn't get into your slash-rc account. Try again.");
  assert.deepEqual([taps.map(Object.keys), KEY.test(taps[1].claim), windows(p).length], [[["on", "stream"], ["on", "claim", "stream"]], true, 1]);
  for (const [code, words] of [["taken", "Your computer is in the slash-rc account of thief (GitHub). If that isn't yours, type /slash-rc cloud leave on your computer, then try again."], ["many", "It has as many as it takes."], ["over", "Its time is over."], ["offline", "Not now."]]) {
    let n = 0;
    Object.defineProperty(c, "no", { configurable: true, get: () => (n++ ? { status: 409, body: { error: words, code } } : undefined) });
    assert.deepEqual([(await tap(p)).problem, (await joins(p)).full], [words, code === "many"]);
  }
  assert.equal(new Set(taps.filter((b) => b.claim).map((b) => b.claim)).size, 5, "each tap brings one of its own");
});

test("somebody who had to look into another app for a number is back a moment later than their sign-in", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w, tapped = tap(p), { page } = await next(p, 0);
  await p.do("drop");
  await comes(p, await a.goes(page));
  await until(() => a.heard.includes("POST /v1/claims"), "the claim");
  await p.do("connect", { on: p.on });
  assert.equal((await tapped).state, "on");
});

// ---------------------------------------------------------------- Apple, and what may never show

test("Apple's sheet: its code goes with the secret whose fingerprint the sheet was given", { skip }, async (t) => {
  const { a, w } = await home(t), { p } = w, asked = [], token = crypto.randomBytes(32).toString("base64url");
  a.instead = { "POST /v1/signin/apple": ({ body }, res) => { asked.push(JSON.parse(body)); plain(200, JSON.stringify({ token, name: "quiet-harbor", by: "apple" }))(null, res); } };
  const signed = p.do("sign in", { with: "apple" }), { nonce, page } = await next(p, 0);
  await comes(p, "a code of Apple's");
  await signed;
  assert.deepEqual([asked.length, asked[0].code, crypto.createHash("sha256").update(asked[0].verifier).digest("base64url") === nonce, page], [1, "a code of Apple's", true, undefined]);
  assert.equal((await account(p)).person, "quiet-harbor (Apple)");
  // The service doesn't know that sign-in, as if it had been ended from the account's page. The tap that finds out has them sign in as they did before.
  const tapped = tap(p), sheet = await next(p, 1);
  await comes(p, null);
  assert.deepEqual([(await tapped).words, typeof sheet.nonce, sheet.page], [`You didn't sign in, so it's still off. ${ONLY}`, "string", undefined]);
  // Whatever name the service gives, it is one short line here.
  a.instead = { "POST /v1/signin/apple": plain(200, JSON.stringify({ token, name: `quiet\n\u202eharbor${" quiet".repeat(500)}`, by: "somebody new" })) };
  const again = p.do("sign in", { with: "apple" });
  await next(p, 2);
  await comes(p, "another code");
  await again;
  assert.match((await account(p)).person, /^quiet harbor( quiet)+( [a-z]*)?…$/);
  assert.ok((await account(p)).person.length <= 80);
});

test("neither the sign-in nor a claim is in what the app shows, in what the computer logs, or in an address", { skip }, async (t) => {
  const { a, w } = await home(t), { p, d } = w;
  await enters(p, a);
  await far(p);
  const secrets = a.said.flatMap((x) => [/Bearer ([\w-]{43})/, /"verifier":"([\w-]{43})"/, /"code":"([\w-]{43})"/, /"claim":"([\w-]{43})"/].flatMap((r) => r.exec(x)?.[1] ?? []));
  assert.equal(new Set(secrets).size, 4, "the sign-in, the secret, the code and the claim");
  await p.do("screen").catch(() => {});
  const shown = JSON.stringify([p.news, await p.toasts(), await stands(p), await joins(p), await account(p), await p.computers()]), logged = d.logText(), addresses = a.said.map((x) => x.split(" ")[1]).join();
  for (const secret of new Set(secrets)) assert.deepEqual([shown, logged, addresses].map((text) => text.includes(secret)), [false, false, false]);
});
