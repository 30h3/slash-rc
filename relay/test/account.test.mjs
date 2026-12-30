// slash-rc Cloud with an account, as somebody at their computer goes through it: the real account service (accounts/src, its handle() behind a
// small server, GitHub played by a stand-in), a real relay that takes only computers with a pass, a real daemon, the hooks and the skill as
// Claude Code runs them, another tool, and phones that run the app's own code. No real page opens: stand-ins for `open` and `xdg-open` note what
// they were asked. sign-in.test.mjs has the same with the phone that scans the code.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { RELAY_KEY } from "../../accounts/test/support.mjs";
import { Daemon, Phone, ROOT, sleep, tempDir, until } from "../../test/support/daemon.mjs";
import { base, find, run } from "../../test/support/hook.mjs";
import { Tool } from "../../test/support/tool.mjs";
import { Account } from "../../lib/cloud/account.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { accounts } from "./accounts.mjs";
import { ORIGIN, Rig } from "./support.mjs";

const APP = `${ORIGIN}/`, DAY = 86400, LINES = [user(1, "Hello"), say(2, "m2", "Hi there.")];
const LINK = /http:\/\/127\.0\.0\.1:\d+\/add\/[A-Za-z0-9_-]{86}/;
let rig, a, d, net, phones;

// Stand-ins for what opens a page, and what they were asked since the test began.
const bin = tempDir(), noted = path.join(bin, "opened.txt");
for (const name of ["open", "xdg-open"]) fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "$1" >> "${noted}"\n`, { mode: 0o755 });
const opened = () => (fs.existsSync(noted) ? fs.readFileSync(noted, "utf8").trim().split("\n") : []);

const start = (cloud = {}) => Daemon.start({ cloud: { relay: rig.url, app: APP, account: a.url, ...cloud } });
test.beforeEach(async () => {
  rig = await Rig.start({ admission: { mode: "invite", maxRooms: 9 }, inviteKey: RELAY_KEY });
  a = await accounts();
  net = { relay: rig.url, WebSocket, origin: ORIGIN };
  d = await start();
  phones = [];
  fs.rmSync(noted, { force: true });
});
test.afterEach(async () => {
  for (const p of phones) p.close();
  await d?.stop();
  await a?.stop();
  await rig?.stop();
});

const status = () => d.call("GET", "/local/status");
const passes = () => a.heard.filter((h) => /^POST \/v1\/(pass|computers) /.test(h)).length; // the second one asks for a pass, too, while a code is on the screen
const cli = (...args) => new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), ...args], { env: { PATH: process.env.PATH, HOME: d.dir, SLASH_RC_HOME: d.dir, SLASH_RC_NO_OPEN: "1" } }, (e, out) => r(out)); });
const hook = async (words, sid = "atlas", env = {}) => (await run(find("UserPromptExpansion", "command"), base(sid, "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: words }), { home: d.dir, env }).done).json?.systemMessage || "";
const typed = async (tool, words) => (await tool.share.command(words)).lines.join("\n");
const linkIn = (text) => LINK.exec(text)?.[0], wordsIn = (text) => /called (\w+ \w+)/.exec(text)?.[1], PAGE = () => path.join(d.dir, "pair-cloud.html");
const isIn = () => until(async () => (await status()).cloud.state === "on", "the computer to connect by itself", 20e3);
const APP_ENV = { CLAUDE_CODE_ENTRYPOINT: "claude-desktop" };
// The skill as Claude's desktop app runs it, where a page can open unless env says otherwise.
const inApp = (words, env = {}) => new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), "skill", "atlas", words], { env: { PATH: `${bin}:${process.env.PATH}`, HOME: d.dir, SLASH_RC_HOME: d.dir, ...APP_ENV, ...env } }, (e, out) => r(out)); });
const whose = () => a.s.db.rows("SELECT name FROM people, computers WHERE people.id = person ORDER BY name").map((r) => r.name);

// Somebody opens the link in their browser, signs in with GitHub, and adds the computer.
async function yes(link, b = a.s.browser()) {
  const at = new URL(link).pathname, page = await b.signIn(at);
  assert.equal(page.title, "Add this computer?");
  assert.equal((await b.press(at)).title, "Your computer is in");
  return { b, page };
}

test("Claude Code: the first /slash-rc cloud shows a code in the terminal and a link below it. After a yes in any browser the computer goes on by itself, to a phone's message", async () => {
  await sleep(500);
  assert.deepEqual(a.heard, [], "nothing is asked there until somebody asks for Cloud");
  const shown = await hook("cloud"), link = linkIn(shown), words = wordsIn(shown);
  assert.match(shown, /^slash-rc cloud: scan with your phone's camera, and sign in there\. Works once, until [^\n]+\.\n[^]*[▀▄█][^]*\nOn your phone this computer is called \w+ \w+\.\nOnce it's in your account, your phone shows a 6-digit number\. Type it here: \/slash-rc confirm <number>\n\(If Claude is busy, [^\n]+ confirm <number>\)\nLet in only a phone of your own: [^\n]+\nNo phone at hand\? Sign in with this link, on any device: http\S+$/);
  const said = await cli("skill", "atlas", "cloud");
  assert.match(said, /^slash-rc: not on your phone yet\.\n[^]*already showing in the terminal/);
  for (const what of [link, "/add/", "#c=", PAGE()]) assert.ok(!said.includes(what), "Claude gets neither the code nor the link that the terminal shows, nor where else they are");
  assert.deepEqual(opened(), [], "and nothing opens by itself");
  const { page } = await yes(link);
  assert.ok(page.text.includes(words), "the page has the words that the computer showed");
  await isIn();
  assert.match(await hook("cloud"), /scan with your phone's camera/);
  const s = await d.session("atlas", { scope: "cloud", lines: LINES, inbox: true }), p = await d.cloudPhone(net, "Synthetic phone"); // as from a Claude Code with an inbox
  await p.connect();
  await p.open("atlas");
  const c = s.courier();
  await p.send("From the phone");
  await until(() => c.got.length, "the message");
  assert.match(c.got[0].text, / From the phone$/);
  c.running = false;
  assert.ok((await cli("cloud", "status")).split("\n").includes(`In the account of octocat (GitHub) as ${words}: ${a.url}`));
  const heard = a.heard.join("\n");
  for (const what of ["atlas", "Synthetic phone", os.hostname().split(".")[0], d.dir, "/work/"]) assert.ok(!heard.includes(what), `the service heard ${what}`);
});

test("Claude's desktop app folds up what the hook says, so the skill opens a page there with the code and the link, each time /slash-rc cloud is typed. Claude hears neither what is on it nor where it is", async () => {
  const said = [];
  for (const n of [1, 2]) {
    assert.equal(await hook("cloud", "atlas", APP_ENV), "", `the hook says nothing there, time ${n}`);
    said.push(await inApp("cloud"));
  }
  assert.deepEqual(opened(), [PAGE(), PAGE()]);
  const page = fs.readFileSync(PAGE(), "utf8"), link = linkIn(page), [, code] = /id="pair-link">([^<]+)</.exec(page), secret = code.split(".").at(-2);
  assert.match(page, new RegExp(`Use its camera, and sign in there\\. Your phone then asks whether to add this computer, <b>${wordsIn(said[0])}</b>, to your account\\.`));
  assert.match(page, new RegExp(`<p>No phone at hand\\? <a href="${link}" target="_blank" rel="noreferrer">Sign in on this computer</a>\\. The code stays good meanwhile\\.</p>`));
  assert.equal(secret.length, 43);
  for (const text of said) {
    assert.match(text, /^slash-rc: not on your phone yet\.\n[^]*\n- The user has to sign in to slash-rc Cloud first\. A page with a code has just opened in the browser on this computer: they scan it with their phone's camera, sign in there, and add this computer, which is called \w+ \w+ there\. Without a phone at hand they sign in on that page\.\n- The phone then shows a 6-digit number, and the user lets it in by typing \/slash-rc confirm <number> here themselves, [^\n]*don't ask for the number\.\n- Tell the user this before they type it: Let in only a phone of your own: /);
    for (const what of [secret, "/add/", "#c=", PAGE()]) assert.ok(!text.includes(what), what);
  }
  await hook("cloud", "atlas", APP_ENV);
  const nowhere = await inApp("cloud", { SLASH_RC_NO_OPEN: "1" });
  assert.match(nowhere, /- The user has to sign in to slash-rc Cloud first, and no page could be opened here\. `\S+ cloud pair`, run by the user in a terminal on this computer, shows a code to do that with on their phone, and a link\.\n/);
  for (const what of [secret, "/add/", "#c=", PAGE()]) assert.ok(!nowhere.includes(what), "nor where no page could be opened");
  assert.match(await cli("cloud", "pair"), /^slash-rc: a person has to do this\./, "and it can't look for itself");
});

test("somebody else says yes first: every code for a phone through Cloud says in whose account the computer is now, and how it gets out", async () => {
  const link = linkIn(await hook("cloud")), at = new URL(link).pathname, thief = a.s.browser();
  await cli("skill", "atlas", "cloud");
  await thief.signIn(at, { id: 2, login: "thief" });
  assert.equal((await thief.press(at)).title, "Your computer is in");
  await isIn();
  const line = "This computer is in the slash-rc account of thief (GitHub) now. Not you? /slash-rc cloud leave";
  assert.ok((await hook("cloud")).endsWith(`\n${line}`), "in the terminal");
  assert.ok((await cli("skill", "atlas", "cloud")).split("\n").includes(`- Tell the user this as well: ${line}`), "and through Claude, which points to the code there");
  assert.match(fs.readFileSync(path.join(d.dir, "pair-cloud.html"), "utf8"), /<p>This computer is in the <span class="name">slash-rc<\/span> account of thief \(GitHub\) now\. Not you\? <b><span class="name">\/slash-rc<\/span> cloud leave<\/b><\/p>/, "on its page");
  assert.ok((await typed(new Tool(d), "cloud pair")).split("\n").includes(line), "in another tool");
  await hook("cloud pair", "atlas", APP_ENV);
  assert.ok((await inApp("cloud pair")).split("\n").includes(`- Tell the user this as well: ${line}`), "through Claude, in the desktop app");
  assert.match(await cli("cloud", "pair"), /\nThis computer is in the slash-rc account of thief \(GitHub\) now\. Not you\? \S+ cloud leave\n/, "in a terminal");
});

test("a tap with the person's own claim while the computer is in somebody else's account: the phone hears whose it is and the way out, and with the same claim it's in theirs once the computer has left", async () => {
  const link = linkIn(await hook("cloud")), at = new URL(link).pathname, thief = a.s.browser();
  await cli("skill", "atlas", "cloud");
  await thief.signIn(at, { id: 2, login: "thief" });
  await thief.press(at);
  await isIn();
  await d.session("atlas", { lines: LINES });
  const p = await d.iphone(), app = a.s.phone();
  await app.signIn({ id: 583231, login: "octocat" }); // GitHub, as the service sees it, would say thief otherwise
  const claim = await app.claim(), said = await p.tap({ claim }).then(() => "on", (e) => [e.status, e.code, e.message]);
  assert.deepEqual(said, [409, "taken", "Your computer is in the slash-rc account of thief (GitHub). If that isn't yours, type /slash-rc cloud leave on your computer, then try again."]);
  assert.deepEqual(whose(), ["thief"]);
  await hook("cloud leave");
  await cli("skill", "atlas", "cloud leave");
  assert.deepEqual(whose(), []);
  assert.ok((await p.tap({ claim })).code, "a code for the phone");
  assert.deepEqual(whose(), ["octocat"]);
});

test("a no to the link: the computer hears it within seconds and asks no more, and /slash-rc cloud typed again has a new link, also when typed at once", async () => {
  const first = linkIn(await hook("cloud")), b = a.s.browser(), at = new URL(first).pathname;
  await b.signIn(at);
  assert.equal((await b.press(`${at}/no`)).title, "Nothing was added");
  await until(async () => !(await status()).cloud.signIn.shown.length, "the computer to hear it", 10e3);
  const asked = passes();
  await sleep(3500);
  assert.equal(passes(), asked, "nobody asks for a pass with it any more");
  assert.ok(a.heard.some((h) => h.startsWith("POST /v1/computers ") && h.endsWith(`"ask":"${at.split("/").pop()}"}`)), "it asked with its link, and with its code");
  assert.deepEqual([(await status()).cloud.text, (await status()).pairing, fs.existsSync(PAGE())], ["Somebody said not to add this computer to an account. /slash-rc cloud asks again.", null, false], "and the code is over, too");
  const second = linkIn(await hook("cloud"));
  assert.ok(second && second !== first, "a new link");
  await b.press(`${new URL(second).pathname}/no`);
  const third = await hook("cloud");
  assert.match(third, /^slash-rc cloud: scan with your phone's camera, and sign in there\./);
  assert.ok(![first, second].includes(linkIn(third)), "typed again at once, a new one as well");
});

test("another tool, two sessions at once: one link and one code, which go on being the same until somebody has said yes", async () => {
  const one = new Tool(d), two = new Tool(d), all = [...await Promise.all([one, two].map((x) => x.share.command("cloud"))), await one.share.command("cloud pair")], [{ link, page, qr, expires }] = all;
  assert.deepEqual([link.split("#")[0], page, typeof qr, expires > Date.now() + 9 * 60e3], [APP, PAGE(), "string", true]);
  for (const x of all) assert.deepEqual([x.link, x.page, x.qr, x.expires, linkIn(x.lines.join())], [link, page, qr, expires, linkIn(all[0].lines.join())]);
  assert.match(all[0].lines.join("\n"), /^Remote control is on for this session, through slash-rc Cloud, once you have signed in\. \/slash-rc cloud off turns it off\.\nScan this with your phone's camera, and sign in there\. It works once, until [^\n]+\.\nOn your phone this computer is called \w+ \w+\.\nOnce it's in your account, your phone shows a 6-digit number\. Type it here: \/slash-rc confirm <number>\nOr in another terminal: \S+ confirm <number>\nLet in only a phone of your own: [^\n]+\nNo phone at hand\? Sign in with this link, on any device: http\S+\nIf it doesn't scan, the same code is on this page: \S+$/);
  await yes(linkIn(all[0].lines.join()));
  await isIn();
  assert.equal((await status()).cloud.signIn, undefined);
  const { link: next, lines } = await two.share.command("cloud pair");
  assert.deepEqual([next === link, next.split(".").length, linkIn(lines.join())], [false, link.split(".").length - 1, undefined], "a new one then, which says nothing of an account, and no link");
});

test("the iPhone app's tap: without a claim it hears to sign in, and with one the computer is in, also when the answer got lost after the claim was used", async () => {
  await d.session("atlas", { lines: LINES });
  const p = await d.iphone(), app = a.s.phone(), web = await d.phone(), cloud = async (x) => (await x.link.request("GET", "/api/state")).cloud, heard = () => p.events.filter((x) => x.e === "cloud").map((x) => x.d.signIn);
  phones.push(p, web);
  // Where to sign in the app hears for as long as somebody has to, and a browser never.
  const out = { on: false, mine: false, state: "off", text: "Your computer isn't in a slash-rc account yet. Type /slash-rc cloud there to sign in.", signIn: a.url };
  assert.deepEqual([p.cloud, await cloud(p), web.events.some((x) => "cloud" in Object(x.d)), await cloud(web)], [out, out, false, undefined]);
  assert.equal(await p.tap().then(() => "done", (e) => `${e.status} ${e.code}`), "409 pass");
  await app.signIn();
  a.lose = "/v1/computers";
  const { code } = await p.tap({ claim: await app.claim() }), q = Phone.cloud(net);
  phones.push(q);
  await q.pair(code, "The name it says itself");
  await until(() => p.cloud.mine, "the computer to have let it in");
  assert.deepEqual([(await status()).cloud.state, a.s.db.rows("SELECT count(*) AS n FROM computers")[0].n], ["on", 1]);
  assert.deepEqual([Object.keys(p.cloud), Object.keys(await cloud(p)), heard().some(Boolean)], [["on", "mine", "state", "text"], ["on", "mine", "state", "text"], false], "nobody has to any more");
  await d.call("POST", "/local/cloud/leave");
  await until(() => p.cloud.signIn === a.url, "the phone to hear that somebody has to again");
});

// The service's clock three days and two seconds behind: what it gives runs out at the relay two seconds later, and the relay looks every second.
// Then the computer finds out within seconds what it would otherwise find out within ten minutes.
async function seconds() {
  a.ahead = 2 - 3 * DAY;
  const tool = new Tool(d), p = await d.iphone();
  const { b } = await yes(linkIn(await typed(tool, "cloud")));
  await isIn();
  const out = (text, phone) => until(async () => (await status()).cloud.text === text && p.cloud.text === phone, `"${text}"`);
  return { tool, b, out, p };
}
const GONE = ["This computer isn't in a slash-rc account any more. /slash-rc cloud signs in again.", "Your computer isn't in a slash-rc account any more. Type /slash-rc cloud there to sign in again."];

test("a pass is good for three days, and a computer asks again within ten minutes: that is how soon it hears that its account is gone", () => {
  const kept = { key: "k" }, MINUTE = 60e3;
  for (const random of [() => 0, () => 0.999]) {
    let now = 1e12;
    const account = new Account({ url: ORIGIN, store: { account: () => kept, keepAccount: (_, x) => Object.assign(kept, x) }, now: () => now, random });
    account.take({ pass: "p".repeat(40), at: 1e9, until: 1e9 + 3 * DAY, asked: "k" });
    now += 7 * MINUTE;
    assert.equal(account.due, false);
    now += 3 * MINUTE;
    assert.equal(account.due, true);
  }
});

test("the service's clock three days off, and passes that last seconds: a newer one each time the relay ends the room, removed while connected, and in again", async () => {
  const { tool, b, out } = await seconds(), before = passes();
  await until(() => passes() > before, "a newer pass once the relay has ended the room");
  await isIn();
  const [{ key }] = a.s.db.rows("SELECT key FROM computers");
  await b.press("/computers/remove", { key });
  await out(...GONE);
  await yes(linkIn(await typed(tool, "cloud")), b);
  await isIn();
});

test("passes that last seconds: the account's time over, then not, and the account deleted", async () => {
  const { tool, b, out, p } = await seconds();
  a.s.db.rows("UPDATE people SET until = 0");
  await out("Your time in slash-rc Cloud is over.", "Your time in slash-rc Cloud is over.");
  assert.equal("signIn" in p.cloud, false, "signing in doesn't change that");
  a.s.db.rows("UPDATE people SET until = NULL");
  assert.doesNotMatch(await typed(tool, "cloud"), /ign in/, "still in the account: nobody has to sign in again");
  await isIn();
  assert.equal((await b.press("/delete")).title, "Your account is deleted");
  await out(...GONE);
  assert.equal(p.cloud.signIn, a.url);
});

test("the service away or out of patience, and a daemon that starts again while somebody signs in", async () => {
  const tool = new Tool(d), kept = () => JSON.parse(fs.readFileSync(path.join(d.dir, "cloud.json"), "utf8")).accounts[new URL(a.url).host];
  a.away = true;
  assert.match(await typed(tool, "cloud"), /^slash-rc Cloud can't be reached for the sign-in right now\. Try again in a few minutes\.$/);
  assert.match(await hook("cloud"), /^slash-rc cloud: slash-rc Cloud can.t be reached for the sign-in right now\./);
  assert.match(await cli("skill", "atlas", "cloud"), /^slash-rc: not on your phone yet\.\n\nTell the user, in two or three short lines:\n- slash-rc Cloud can't be reached for the sign-in right now\. Try again in a few minutes\.\n/);
  Object.assign(a, { away: false, rule: true });
  assert.match(await typed(tool, "cloud"), /^slash-rc Cloud has been asked too often from this network\. Try again in a minute\.$/);
  a.rule = false;
  const link = linkIn(await typed(tool, "cloud"));
  await d.kill();
  await d.up();
  await yes(link);
  await isIn();
  assert.equal(kept().asked, undefined);
});

test("a link whose time runs out while the daemon is down: once it's up again it asks a little longer, then no more", async () => {
  const tool = new Tool(d), kept = () => JSON.parse(fs.readFileSync(path.join(d.dir, "cloud.json"), "utf8")).accounts[new URL(a.url).host];
  const late = linkIn(await typed(tool, "cloud"));
  await d.kill();
  const file = path.join(d.dir, "cloud.json"), all = JSON.parse(fs.readFileSync(file, "utf8"));
  all.accounts[new URL(a.url).host].asked.until = Date.now() + 1000;
  fs.writeFileSync(file, JSON.stringify(all));
  await d.up();
  await until(() => !kept().asked, "it to stop asking once the link has run out", 20e3);
  const asked = passes();
  await sleep(3500);
  assert.equal(passes(), asked, "and it asks no more");
  a.ahead = 11 * 60;
  assert.equal((await a.s.browser().open(new URL(late).pathname)).title, "This link has run out");
  assert.match((await status()).cloud.text, /^This computer isn't in a slash-rc account\. \/slash-rc cloud signs in\.$/);
});

test("/slash-rc cloud leave, typed by a person: the account no longer lists the computer, its phones stay paired, and it has other words when it signs in again", async () => {
  const tool = new Tool(d), first = await typed(tool, "cloud");
  await yes(linkIn(first));
  await isIn();
  await d.cloudPhone(net, "Away phone");
  assert.match(await cli("skill", "atlas", "cloud leave"), /nothing was changed/, "only after a person typed it");
  assert.match(await cli("cloud", "leave"), /^slash-rc: a person has to do this\./, "nor from a tool's shell");
  assert.match(await cli("cloud", "reset"), /^slash-rc: a person has to do this\./, "nor reset, which forgets the account as well");
  assert.equal(a.s.db.rows("SELECT count(*) AS n FROM computers")[0].n, 1);
  await hook("cloud leave");
  assert.match(await cli("skill", "atlas", "cloud leave"), new RegExp(`^slash-rc: This computer has left its slash-rc account, where it was ${wordsIn(first)}\\. Its phones stay paired\\.`));
  assert.equal(a.s.db.rows("SELECT count(*) AS n FROM computers")[0].n, 0);
  assert.equal((await status()).devices.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d.dir, "cloud.json"), "utf8")).accounts?.[new URL(a.url).host], undefined, "nothing of the account is kept: no key, no pass, no name");
  const again = await typed(tool, "cloud");
  assert.ok(wordsIn(again) && wordsIn(again) !== wordsIn(first), again);
  await yes(linkIn(again));
  await until(async () => (await status()).cloud.account, "it to be in again", 20e3);
  a.away = true;
  await hook("cloud leave");
  assert.match(await cli("skill", "atlas", "cloud leave"), new RegExp(`where it was ${wordsIn(again)}\\. slash-rc Cloud couldn't be reached, so the account lists it until somebody removes it there: ${a.url}\\. Its phones stay paired\\.`));
  assert.equal(JSON.parse(fs.readFileSync(path.join(d.dir, "cloud.json"), "utf8")).accounts?.[new URL(a.url).host], undefined, "it has left all the same");
});

test("leaving forgets key and pass, here and on disk, and hangs up, before the service hears of it", async () => {
  const first = await typed(new Tool(d), "cloud");
  await yes(linkIn(first));
  await isIn();
  a.hold["/v1/leave"] = 1500;
  const leaving = d.call("POST", "/local/cloud/leave", {}, { timeoutMs: 20e3 });
  await until(() => a.heard.some((h) => h.startsWith("POST /v1/leave ")), "the service to be told", 5e3);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d.dir, "cloud.json"), "utf8")).accounts?.[new URL(a.url).host], undefined, "on disk it is out already");
  assert.notEqual((await status()).cloud.state, "on", "and it has hung up");
  assert.match((await leaving).message, new RegExp(`where it was ${wordsIn(first)}\\. Its phones stay paired\\.`));
  assert.deepEqual(whose(), [], "and the account no longer lists it");
});

test("cloud reset forgets key and pass, here and on disk, before the phones hear that they are unpaired", async () => {
  const first = await typed(new Tool(d), "cloud");
  await yes(linkIn(first));
  await isIn();
  await d.session("home", {});
  const p = await d.cloudPhone(net, "Away phone"), resetting = d.call("POST", "/local/cloud/reset");
  await until(() => p.link.status.detail === "revoked", "the phone to hear it", 5e3);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d.dir, "cloud.json"), "utf8")).accounts?.[new URL(a.url).host], undefined, "on disk it is out already");
  assert.ok((await resetting).message.endsWith(` The old one, ${wordsIn(first)}, you can remove at ${a.url}. What is still shared, at home or in a chat app, stays out of it until you type /slash-rc cloud there.`));
});

test("a phone paired already, and somebody else says yes first: every answer to /slash-rc cloud says in whose account the computer is now, in every tool", async () => {
  await yes(linkIn(await hook("cloud")));
  await isIn();
  await d.cloudPhone(net, "Away phone");
  await d.call("POST", "/local/cloud/leave");
  const at = new URL(linkIn(await hook("cloud"))).pathname, thief = a.s.browser(); // with a code, though a phone is paired: that is how somebody signs in
  await thief.signIn(at, { id: 2, login: "thief" });
  assert.equal((await thief.press(at)).title, "Your computer is in");
  const line = "This computer is in the slash-rc account of thief (GitHub) now. Not you? /slash-rc cloud leave";
  const { pairing } = await status(), { lines } = await new Tool(d).share.command("cloud"); // with that it asks, and is in
  assert.deepEqual([lines.includes(line), (await status()).pairing], [true, pairing], "in another tool, and that makes no new code, as a phone is paired already");
  await isIn();
  assert.equal(await hook("cloud"), `slash-rc cloud: ${line}`, "in the terminal");
  assert.ok((await cli("skill", "atlas", "cloud")).split("\n").includes(`- Tell the user this as well: ${line}`), "through Claude");
  await hook("cloud", "atlas", APP_ENV);
  assert.ok((await inApp("cloud")).split("\n").includes(`- Tell the user this as well: ${line}`), "through Claude, in the desktop app");
});

test("cloud reset on a full disk: the try after it still names the account's old words, and nothing of the account is kept", async () => {
  const first = await typed(new Tool(d), "cloud");
  await yes(linkIn(first));
  await isIn();
  const full = path.join(d.dir, `cloud.json.${d.child.pid}.tmp`); // where the file is written first: it can't be, now
  fs.mkdirSync(full);
  try {
    await assert.rejects(d.call("POST", "/local/cloud/reset"), { status: 507 });
  } finally {
    fs.rmdirSync(full);
  }
  assert.match((await d.call("POST", "/local/cloud/reset")).message, new RegExp(`for its account as well\\. .* The old one, ${wordsIn(first)}, you can remove at ${a.url}\\.$`));
  assert.equal(JSON.parse(fs.readFileSync(path.join(d.dir, "cloud.json"), "utf8")).accounts?.[new URL(a.url).host], undefined);
});

test("a pass of one's own: nobody is asked to sign in, and the account service hears nothing, also when the relay refuses that pass", async () => {
  await d.stop();
  d = await start({ invite: `rc1.${"A".repeat(40)}.${"B".repeat(86)}` });
  const lines = await typed(new Tool(d), "cloud"), st = await status();
  assert.doesNotMatch(lines, /ign in/);
  assert.deepEqual([st.cloud.configured, st.cloud.signIn, st.cloud.account], [true, undefined, undefined]);
  const p = await d.iphone();
  phones.push(p);
  await until(() => p.cloud.state === "refused", "the phone to hear that the relay refuses it");
  assert.equal("signIn" in p.cloud, false);
  await sleep(1000);
  assert.deepEqual(a.heard, []);
});
