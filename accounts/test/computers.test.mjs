// Computers: how one gets into an account, by a claim from the app or by a link and a yes in a browser, and the passes that it gets for the relay.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { wordsOf } from "../../lib/cloud/names.mjs";
import { fingerprint } from "../../lib/cloud/proof.mjs";
import { publicKey, readInvite } from "../../relay/src/admission.mjs";
import { isNobodys as relayIsNobodys } from "../../relay/src/limits.mjs";
import { isNobodys } from "../src/keys.mjs";
import { DAY, ORIGIN, RELAY_KEY, household, random, service } from "./support.mjs";

const read = (s, pass) => readInvite(pass, publicKey(RELAY_KEY), s.now * 1000);
const computers = (s) => s.db.rows("SELECT * FROM computers").length;
const owner = (s, computer) => s.db.rows("SELECT name FROM people, computers WHERE people.id = person AND key = ?", computer.key)[0]?.name;
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const respelled = (text) => text.slice(0, -1) + ABC[ABC.indexOf(text.at(-1)) ^ 1]; // the same bytes: the last letter of a link carries two bits, and this changes another

test("the app's way: a claim from the phone brings the computer in, and it gets a pass that the relay takes", async () => {
  const s = service(), { computer, added } = await household(s);
  assert.equal(added.status, 200);
  const [{ ticket }] = s.db.rows("SELECT ticket FROM people");
  assert.deepEqual(read(s, added.json.pass), { id: ticket, expires: (s.now + 3 * DAY) * 1000, rooms: 3, good: true });
  assert.equal(added.json.until, s.now + 3 * DAY);
  s.now += DAY;
  const next = await computer.ask("pass");
  assert.equal(read(s, next.json.pass).expires, (s.now + 3 * DAY) * 1000);
  assert.deepEqual(s.db.rows("SELECT last - since AS days FROM computers"), [{ days: 1 }]);
  assert.deepEqual(s.db.rows("SELECT last - since AS days FROM people"), [{ days: 1 }], "a pass is use, for the account as well");
});

test("a computer leaves its account by itself, signed with its key, and then has no pass and no place on the account's page", async () => {
  const s = service(), { phone, computer } = await household(s), other = s.computer();
  await other.ask("computers", { claim: await phone.claim() });
  assert.equal((await computer.ask("leave", { signed: { what: "pass" } })).code, "proof", "a proof for something else");
  assert.equal((await computer.ask("leave")).status, 204);
  assert.equal((await computer.ask("pass")).code, "computer");
  assert.equal((await computer.ask("leave")).code, "computer", "once");
  assert.deepEqual(s.db.rows("SELECT key FROM computers"), [{ key: other.key }], "the other one stays");
});

test("the computer's own way: a link, a sign-in, a yes, and then it gets its pass", async () => {
  const s = service(), computer = s.computer(), b = s.browser();
  assert.deepEqual([(await computer.ask("pass")).status, (await computer.ask("pass")).code], [404, "computer"], "not before");
  const made = await computer.ask("asks"), link = `/add/${made.json.ask}`;
  assert.equal(made.json.until, s.now + 600);
  assert.match(made.json.ask, /^[A-Za-z0-9_-]{86}$/);
  const first = await b.open(link);
  assert.deepEqual([first.title, first.text.includes(wordsOf(computer.key))], ["Add your computer", false]);
  const page = await b.signIn(link);
  assert.equal(page.title, "Add this computer?");
  assert.ok(page.text.includes(`<p class="words">${wordsOf(computer.key)}</p>`), "the words that the computer shows");
  assert.equal((await computer.ask("pass")).status, 404, "looking at it is no yes");
  assert.equal((await b.press(link)).title, "Your computer is in");
  const { pass, name, by } = (await computer.ask("pass")).json;
  assert.deepEqual([read(s, pass).good, name, by], [true, "octocat", "github"], "and in whose account it is, so that the computer can say so");
  assert.equal((await b.open(link)).title, "Your computer is in", "the page can be opened again");
  assert.ok((await b.open("/")).text.includes(wordsOf(computer.key)));
});

test("a claim is good once, for ten minutes, and used up only by a computer that got in", async () => {
  const s = service(), { phone } = await household(s), refused = async (claim, why) => { const r = await s.computer().ask("computers", { claim }); assert.deepEqual([r.status, r.code], [404, "claim"], why); };
  const used = await phone.claim();
  await s.computer().ask("computers", { claim: used });
  await refused(used, "a second time");
  const late = await phone.claim();
  s.now += 600;
  await refused(late, "ten minutes later");
  await refused(random(), "made up");
  const claim = await phone.claim(), both = await Promise.all([1, 2].map(() => s.computer().ask("computers", { claim })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 404], "two at once");
  const { ask } = (await s.computer().ask("asks")).json, { code } = await phone.code();
  assert.equal((await s.computer().ask("computers", { claim: ask })).code, "bad", "a link isn't a claim");
  await refused(code, "nor is the app's code");
  const wrong = await phone.claim();
  assert.equal((await s.computer().ask("computers", { claim: wrong, as: { proof: "A".repeat(86) } })).code, "proof");
  assert.equal((await s.computer().ask("computers", { claim: wrong })).status, 200, "somebody without a computer doesn't use it up");
});

test("ten claims at a time for each person, and the oldest goes", async () => {
  const s = service(), { phone } = await household(s), claims = [];
  for (let i = 0; i < 11; i++) { claims.push(await phone.claim()); s.now += 1; }
  assert.equal(s.db.rows("SELECT * FROM once WHERE what = 'claim'").length, 10);
  assert.equal((await s.computer().ask("computers", { claim: claims[0] })).code, "claim");
  assert.equal((await s.computer().ask("computers", { claim: claims[1] })).status, 200);
});

test("a link is good for one yes, for ten minutes, and tells nobody else anything", async () => {
  const s = service(), computer = s.computer(), one = s.browser(), two = s.browser();
  await one.signIn("/", { id: 1, login: "one" });
  await two.signIn("/", { id: 2, login: "two" });
  const link = await computer.link();
  const titles = await Promise.all([one, two].map(async (b) => (await b.press(link)).title)), first = titles.indexOf("Your computer is in"), [won, lost] = first ? [two, one] : [one, two];
  assert.deepEqual([...titles].sort(), ["In somebody’s account already", "Your computer is in"], "two people at once: one of them, and the other hears so");
  assert.equal(computers(s), 1);
  for (const [b, status, title] of [[lost, 409, "In somebody’s account already"], [s.browser(), 404, "This link has run out"]]) {
    const page = await b.open(link);
    assert.deepEqual([page.status, page.title], [status, title]);
    assert.ok(!page.text.includes(wordsOf(computer.key)));
  }
  await lost.press(link);
  assert.equal(s.db.rows("SELECT name FROM people, computers WHERE id = person")[0].name, ["one", "two"][first], "it stays where it is");
  await won.press("/computers/remove", { key: computer.key });
  await won.press(link);
  assert.equal(computers(s), 0, "a used link doesn't bring it back either");

  const late = await s.computer().link();
  s.now += 600;
  assert.equal((await one.open(late)).title, "This link has run out");
  assert.equal((await one.press(late)).title, "This link has run out");
  assert.equal((await one.open(`/add/${random()}`)).status, 404);
  assert.equal((await one.open(`/add/${random()}${random()}`.slice(0, 91))).title, "This link has run out", "one that we didn't make");
  assert.equal((await one.open(`/add/${await household(s, { id: 3, login: "three" }).then(({ phone }) => phone.claim())}`)).status, 404, "a claim isn't a link");
  assert.equal(computers(s), 1);
});

test("a yes needs somebody who is signed in, and a no ends the link", async () => {
  const s = service(), b = s.browser(), link = await s.computer().link();
  assert.equal((await b.press(link)).title, "Add your computer", "signed out: first the sign-in");
  assert.equal(computers(s), 0);
  assert.equal((await b.press(`${link}/no`)).title, "Add your computer", "nor is a no");
  await b.signIn(link);
  assert.equal((await b.press(`${link}/no`)).title, "Nothing was added");
  assert.equal((await b.press(link)).title, "This link has run out");
  assert.equal(computers(s), 0);
  const other = s.computer(), shown = await other.link();
  await b.press(shown);
  const no = await b.press(`${shown}/no`);
  assert.deepEqual([no.title, no.text.includes(wordsOf(other.key))], ["It’s in your account", true], "a no after the yes says what is so, and takes nothing out");
  assert.equal(computers(s), 1);
});

test("a no after somebody else's yes says whose it is: in somebody's account, and the computer can tell in which one", async () => {
  const s = service(), mine = s.computer(), shown = await mine.link(), me = s.browser(), stranger = s.browser();
  await me.signIn(shown, { id: 1, login: "me" });
  await stranger.signIn(shown, { id: 2, login: "stranger" });
  await stranger.press(shown);
  const no = await me.press(`${shown}/no`);
  assert.deepEqual([no.status, no.title], [409, "In somebody’s account already"]);
  assert.match(no.text.replaceAll(/<[^>]+>/g, ""), /If that wasn’t you, type \/slash-rc cloud leave on it\. Then you can add it again\./);
  assert.deepEqual([(await mine.ask("pass")).json.name, owner(s, mine)], ["stranger", "stranger"]);
  assert.equal((await me.press(shown)).title, "In somebody’s account already", "nor can a yes change that");
});

test("a yes after the sign-in has ended elsewhere asks to sign in again, and adds nothing", async () => {
  const s = service(), b = s.browser(), other = s.browser(), link = await s.computer().link();
  await b.signIn(link);
  await other.signIn("/");
  await other.press("/signout/others");
  const page = await b.press(link);
  assert.deepEqual([page.status, page.title], [200, "Add your computer"]);
  assert.equal(computers(s), 0);
});

test("a link adds only a computer that is in no account: once it's in, no other link moves it, whoever saw one", async () => {
  const s = service(), computer = s.computer(), mine = s.browser(), theirs = s.browser(), links = [];
  for (let i = 0; i < 3; i++) links.push(await computer.link());
  const others = await s.computer().link();
  await mine.signIn("/", { id: 1, login: "mine" });
  await theirs.signIn("/", { id: 2, login: "theirs" });
  await mine.press(links[0]);
  assert.equal((await theirs.press(links[1])).title, "In somebody’s account already");
  assert.equal((await mine.open(links[2])).title, "Your computer is in");
  assert.equal(owner(s, computer), "mine");
  const { phone } = await household(s, { id: 2, login: "theirs" }), again = s.computer(), link = await again.link();
  await again.ask("computers", { claim: await phone.claim() });
  assert.equal((await mine.press(link)).title, "In somebody’s account already", "also when it got in by a claim");
  assert.equal(owner(s, again), "theirs");
  assert.equal((await mine.open(others)).title, "Add this computer?", "another computer's stays");
});

test("asking for links and opening them writes nothing: only a yes or a no of somebody who is signed in does", async () => {
  const s = service(), computer = s.computer(), empty = JSON.stringify(s.db.all()), links = [];
  for (let i = 0; i < 5; i++) links.push(await computer.link());
  for (const link of links) {
    const b = s.browser();
    assert.equal((await b.open(link)).title, "Add your computer");
    await b.press(link);
    await b.press(`${link}/no`);
  }
  assert.equal(JSON.stringify(s.db.all()), empty);
  const b = s.browser();
  await b.signIn(links[0]);
  await b.press(links[0]);
  assert.deepEqual(s.db.rows("SELECT what, until FROM once WHERE what = 'ask'"), [{ what: "ask", until: s.now + 600 }], "the one that was used, for the rest of its time");
});

test("a link has one spelling: the same bytes written otherwise are no link", async () => {
  const s = service(), computer = s.computer(), b = s.browser(), link = await computer.link(), other = respelled(link);
  assert.notEqual(other, link);
  await b.signIn(link);
  for (const page of [await b.open(other), await b.press(other)]) assert.equal(page.title, "This link has run out");
  await b.press(`${other}/no`);
  assert.equal(computers(s), 0);
  assert.equal((await b.press(link)).title, "Your computer is in", "the link itself still works");
});

test("20 computers for each person: one more is refused, takes nothing with it, and works once another is gone", async () => {
  const s = service(), { phone, computer } = await household(s), b = s.browser(), all = [computer];
  await b.signIn("/");
  for (let i = 1; i < 20; i++) { all.push(s.computer()); assert.equal((await all[i].ask("computers", { claim: await phone.claim() })).status, 200); }
  const more = s.computer(), claim = await phone.claim(), link = await more.link();
  const refused = await more.ask("computers", { claim });
  assert.deepEqual([refused.status, refused.code], [409, "many"]);
  const full = await b.press(link);
  assert.deepEqual([full.status, full.title], [409, "Your account is full"]);
  assert.equal((await all[3].ask("computers", { claim: await phone.claim() })).status, 200, "one that is in already may come again");
  assert.equal(computers(s), 20);
  await b.press("/computers/remove", { key: all[5].key });
  assert.equal((await b.press(link)).title, "Your computer is in", "the same link, now that there is room");
  await b.press("/computers/remove", { key: all[6].key });
  assert.equal((await s.computer().ask("computers", { claim })).status, 200, "and the same claim");
  const others = await household(s, { id: 7, login: "somebody" });
  assert.equal(others.added.status, 200, "somebody else has their own 20");
});

test("a claim takes no computer out of somebody else's account: the computer hears so, the claim stays good, and once the computer has left, it adds it", async () => {
  const s = service(), one = await household(s, { id: 1, login: "one" }), two = await household(s, { id: 2, login: "two" }), { computer } = one;
  const before = read(s, (await computer.ask("pass")).json.pass).id, each = () => s.db.rows("SELECT name, count(*) AS n FROM people, computers WHERE id = person GROUP BY name ORDER BY name");
  s.now += DAY;
  const claim = await two.phone.claim(), r = await computer.ask("computers", { claim });
  assert.deepEqual([r.status, r.code], [409, "taken"]);
  assert.deepEqual(each(), [{ name: "one", n: 1 }, { name: "two", n: 1 }], "it stays where it was");
  assert.equal(read(s, (await computer.ask("pass")).json.pass).id, before);
  assert.equal((await computer.ask("computers", { claim: await one.phone.claim() })).status, 200, "a claim of its own account's is good");
  assert.equal((await computer.ask("leave")).status, 204);
  const moved = await computer.ask("computers", { claim });
  assert.notEqual(read(s, moved.json.pass).id, before, "the same claim, once it has left: its passes are the other person's");
  assert.deepEqual(each(), [{ name: "two", n: 2 }]);
  assert.equal(s.db.rows("SELECT since FROM computers WHERE key = '" + computer.key + "'")[0].since, Math.floor(s.now / DAY), "it's new there");
});

test("while somebody signs in, the computer asks with its link and hears when somebody said no to it, and nothing of anybody else's link", async () => {
  const s = service(), computer = s.computer(), other = s.computer(), b = s.browser(), link = await computer.link(), ask = link.split("/").pop();
  const answer = async (...args) => { const r = await computer.ask(...args); return [r.status, r.code]; };
  assert.deepEqual(await answer("pass", { ask }), [404, "computer"], "nobody has said anything yet");
  await b.signIn(link);
  assert.equal((await b.press(`${link}/no`)).title, "Nothing was added");
  assert.deepEqual(await answer("pass", { ask }), [404, "used"]);
  assert.deepEqual(await answer("pass"), [404, "computer"], "without it, as before");
  const r = await other.ask("pass", { ask });
  assert.deepEqual([r.status, r.code], [400, "bad"], "another computer's link");
  assert.deepEqual(await answer("pass", { ask, as: { ask: (await other.link()).split("/").pop() } }), [403, "proof"], "one signed, another sent");
  for (const bad of ["short", 5, [ask], `${ask}x`]) assert.deepEqual(await answer("pass", { ask, as: { ask: bad } }), [400, "bad"]);
  s.now += 601;
  assert.deepEqual(await answer("pass", { ask }), [404, "computer"], "a link whose time is over says nothing");
});

test("removed, or the account deleted: no more passes, until somebody adds the computer again", async () => {
  const s = service(), { phone, computer } = await household(s), b = s.browser(), stranger = s.browser();
  await stranger.signIn("/", { id: 7, login: "somebody" });
  await stranger.press("/computers/remove", { key: computer.key });
  assert.equal(computers(s), 1, "somebody else can't remove it");
  await b.signIn("/", { id: 583231, login: "octocat" });
  const page = await b.press("/computers/remove", { key: computer.key });
  assert.match(page.text, /None yet\./);
  assert.deepEqual([(await computer.ask("pass")).status, (await computer.ask("pass")).code], [404, "computer"]);
  assert.equal((await computer.ask("computers", { claim: await phone.claim() })).status, 200);
  assert.equal((await phone.ask("DELETE", "/v1/me")).status, 204);
  assert.equal((await computer.ask("pass")).code, "computer");
  assert.equal((await phone.ask("GET", "/v1/me")).code, "signin");
  assert.equal((await b.open("/")).title, "Sign in");
});

test("the ticket in a pass stands for the person: the same after they delete the account and sign up again, and nobody else's", async () => {
  const s = service(), first = await household(s), ticket = read(s, first.added.json.pass).id;
  assert.match(ticket, /^\d{4}(-\d{4}){4}$/);
  assert.deepEqual([first.added.json.name, first.added.json.by], ["octocat", "github"]);
  assert.equal((await first.phone.ask("DELETE", "/v1/me")).status, 204);
  const again = await household(s, { id: 583231, login: "renamed" });
  assert.equal(read(s, again.added.json.pass).id, ticket, "the same after deleting, also under another name");
  assert.notEqual(read(s, (await household(s, { id: 583232, login: "octocat" })).added.json.pass).id, ticket, "somebody else has another, also by the same name");
  const elsewhere = service({ TICKET: random() });
  assert.notEqual(read(elsewhere, (await household(elsewhere)).added.json.pass).id, ticket, "and with another key it is another number");
});

test("the command in docs/accounts.md that shuts somebody out finds them by their number, not by a name that others can have had", async () => {
  const doc = fs.readFileSync(new URL("../../docs/accounts.md", import.meta.url), "utf8"), part = doc.slice(doc.indexOf("### Shutting somebody out"));
  const sql = /--command "(UPDATE people [^"]+)"/.exec(part)[1], s = service();
  await s.browser().signIn("/", { id: 583231, login: "octocat" });
  await s.browser().signIn("/", { id: 4242, login: "octocat" }); // the first one has another name at GitHub by now, and hasn't been here since
  s.db.rows(sql);
  assert.deepEqual(s.db.rows("SELECT who, until FROM people ORDER BY who"), [{ who: "4242", until: null }, { who: "583231", until: 0 }]);
});

test("a last day: passes end with it, and afterwards there are none", async () => {
  const s = service(), { phone, computer } = await household(s), last = Math.floor(s.now / DAY) + 5, b = s.browser();
  await b.signIn("/");
  s.db.rows("UPDATE people SET until = ?", last);
  assert.equal(read(s, (await computer.ask("pass")).json.pass).expires, (s.now + 3 * DAY) * 1000, "far enough away");
  assert.equal((await phone.ask("GET", "/v1/me")).json.until, "2026-11-22");
  assert.match((await b.open("/")).text, /Free until November 22, 2026\./);
  s.now = last * DAY + 3600; // the day itself
  const { pass, until } = (await computer.ask("pass")).json;
  assert.deepEqual([until, read(s, pass).expires, read(s, pass).good], [(last + 1) * DAY, (last + 1) * DAY * 1000, true], "to the end of the day");
  s.now = (last + 1) * DAY;
  assert.equal(read(s, pass).good, false);
  const over = await computer.ask("pass");
  assert.deepEqual([over.status, over.code], [403, "over"]);
  assert.match((await b.open("/")).text, /Your time in Cloud ended on November 22, 2026\./);
  const other = s.computer(), claim = await phone.claim();
  assert.equal((await other.ask("computers", { claim })).code, "over", "a new computer gets in, but no pass");
  s.db.rows("UPDATE people SET until = NULL");
  assert.equal((await other.ask("pass")).status, 200);
});

test("only the computer itself can ask, just now, for this, at this service", async () => {
  const s = service(), { phone, computer } = await household(s), claim = await phone.claim(), other = s.computer(), now = Math.floor(s.now);
  const kept = () => JSON.stringify(s.db.all()), before = kept();
  const proof = async (what, more, why) => { const r = await computer.ask(what, more); assert.deepEqual([r.status, r.code], [403, "proof"], why); };
  await proof("pass", { signed: { host: "account.example.org" } }, "signed for another service");
  await proof("pass", { signed: { what: "asks" } }, "for another purpose");
  await proof("asks", { signed: { what: "pass" } }, "the other way round");
  await proof("pass", { signed: { key: other.key } }, "about another key");
  await proof("pass", { as: { key: other.key } }, "with another's key");
  await proof("pass", { as: { at: now + 1 } }, "at another time");
  await proof("computers", { claim, as: { claim: random() } }, "with another claim");
  await proof("computers", { claim, signed: { claim: undefined } }, "without the claim in it");
  await proof("pass", { signed: { claim: await fingerprint(claim) } }, "with something more in it");
  await proof("pass", { as: { proof: "A".repeat(86) } }, "with no signature at all");
  for (const off of [-301, 301, -DAY, DAY]) {
    const r = await computer.ask("pass", { signed: { at: now + off } });
    assert.deepEqual([r.status, r.json], [409, { error: { code: "clock", now } }], `${off} seconds off`);
    assert.equal((await computer.ask("pass", { signed: { at: r.json.error.now } })).status, 200, "with the service's own time it works");
  }
  for (const off of [-300, 300]) assert.equal((await computer.ask("pass", { signed: { at: now + off } })).status, 200);
  for (const as of [{ key: undefined }, { key: 5 }, { key: computer.key.slice(1) }, { key: `${computer.key.slice(0, -1)}${String.fromCharCode(computer.key.charCodeAt(42) + 1)}` }, { at: "now" }, { at: String(now) }, { at: now + 0.5 }, { at: null }, { proof: undefined }, { proof: "short" }, { proof: 5 }]) assert.equal((await computer.ask("pass", { as })).code, "bad", JSON.stringify(as));
  for (const bad of [undefined, "short", 5, [claim]]) assert.equal((await computer.ask("computers", { claim, as: { claim: bad } })).code, "bad");
  assert.equal(kept(), before, "none of this left a trace");
});

test("a key that nobody has the private half of is refused, the same ones as at the relay", async () => {
  const s = service(), P = 2n ** 255n - 19n, EIGHTH = 2707385501144840649318225287225658788936804267575313519463743609750303402022n;
  const key = (n) => Buffer.from(n.toString(16).padStart(64, "0"), "hex").reverse().toString("base64url");
  for (const n of [0n, 1n, P - 1n, P, P + 1n, EIGHTH, P - EIGHTH, 2n ** 255n, 2n ** 255n + 1n, 2n ** 255n + EIGHTH]) {
    assert.ok(isNobodys(key(n)) && relayIsNobodys(key(n)), String(n));
    assert.equal((await s.computer().ask("asks", { as: { key: key(n) } })).code, "bad");
  }
  for (let i = 0; i < 200; i++) { const { key } = s.computer(); assert.ok(!isNobodys(key) && !relayIsNobodys(key)); }
});

test("how often: counted by address, only what makes sense, and links for new computers more strictly", async () => {
  const counted = { PLACES: [], ASKS: [] }, limit = (name, most) => ({ limit: async ({ key }) => { counted[name].push(key); return { success: counted[name].filter((k) => k === key).length <= most }; } });
  const s = service({ PLACES: limit("PLACES", 30), ASKS: limit("ASKS", 3) }), { phone, computer } = await household(s);
  counted.PLACES.length = 0;
  for (const nonsense of [() => computer.ask("pass", { as: { proof: "A".repeat(86) } }), () => computer.ask("pass", { signed: { at: s.now - 999 } }), () => s.api("POST", "/v1/signin", {}), () => s.api("GET", "/v1/me"), () => s.browser().open("/"), () => s.ask("GET", "/in/github/back?code=1&state=2")]) await nonsense();
  assert.deepEqual(counted.PLACES, [], "nonsense uses up nothing of a neighbour's");
  for (let i = 0; i < 3; i++) assert.equal((await computer.ask("asks")).status, 200);
  const often = await computer.ask("asks");
  assert.deepEqual([often.status, often.code, often.headers.get("retry-after")], [429, "often", "60"]);
  assert.equal((await computer.ask("pass")).status, 200, "a pass is something else");
  s.from = "2001:db8:1:2:aaaa::1";
  assert.equal((await computer.ask("asks")).status, 200, "another address");
  s.from = "2001:db8:1:2:bbbb::9";
  await computer.ask("asks");
  assert.deepEqual(new Set(counted.ASKS), new Set(["192.0.2.10", "2001:db8:1:2"]), "one customer's addresses count as one");
  s.from = "192.0.2.10";
  for (let i = 0; i < 30; i++) await phone.ask("GET", "/v1/me");
  assert.equal((await phone.ask("GET", "/v1/me")).status, 429);
  const b = s.browser(), page = await b.signIn("/");
  assert.deepEqual([page.status, page.title], [429, "Too many at once"]);
});

test("what is too long or no JSON at all is refused before anything else", async () => {
  const s = service(), { phone, computer } = await household(s);
  const long = await computer.ask("pass", { as: { more: "x".repeat(4100) } });
  assert.deepEqual([long.status, long.code], [413, "size"]);
  const stream = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1000)); } }); // without an end, and without saying its length
  const res = await (await import("../src/accounts.mjs")).handle(new Request(`${ORIGIN}/v1/pass`, { method: "POST", body: stream, duplex: "half" }), s.env, { now: s.now * 1000 });
  assert.equal(res.status, 413);
  for (const body of ["", "{", "[1", "\"x\"", "null"]) assert.equal((await s.ask("POST", "/v1/pass", { body })).code, "bad", body);
  assert.equal((await phone.ask("GET", "/v1/nothing")).status, 404);
  assert.equal((await phone.ask("GET", "/v1/pass")).status, 404);
});

test("another website can't use the API or press anything", async () => {
  const s = service(), { phone, computer } = await household(s), b = s.browser(), link = await s.computer().link();
  await b.signIn("/");
  for (const origin of ["https://example.org", "null", "http://account.example.invalid", `${ORIGIN}:8443`]) {
    for (const [method, path] of [["GET", "/v1/me"], ["POST", "/v1/claims"], ["DELETE", "/v1/me"]]) assert.deepEqual((await phone.ask(method, path, undefined, { origin })).code, "origin");
    for (const path of ["/signout", "/signout/others", "/computers/remove", "/delete", link, `${link}/no`]) {
      const page = await b.open(path, { form: { key: computer.key }, headers: { origin } }, "POST");
      assert.deepEqual([page.status, page.title], [403, "That didn’t come from here"], `${path} from ${origin}`);
    }
  }
  const cookie = `__Host-in=${b.cookies["__Host-in"]}`;
  for (const path of ["/signout", "/delete", link]) assert.equal((await s.ask("POST", path, { headers: { cookie } })).status, 403, "nor something that doesn't say where it comes from");
  assert.equal((await b.open(link)).title, "Add this computer?");
  assert.equal(computers(s), 1);
  assert.equal(s.db.rows("SELECT * FROM signins").length, 2);
});
