// Computers: how one gets into an account, by a claim from the app or by a link and a yes in a browser, and the passes that it gets for the relay.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { wordsOf } from "../../lib/cloud/names.mjs";
import { fingerprint } from "../../lib/cloud/proof.mjs";
import { publicKey, readInvite } from "../../relay/src/admission.mjs";
import { isNobodys as relayIsNobodys } from "../../relay/src/limits.mjs";
import { isNobodys } from "../src/keys.mjs";
import { DAY, ORIGIN, RELAY_KEY, household, random, service } from "./support.mjs";

const read = (s, pass) => readInvite(pass, publicKey(RELAY_KEY), s.now * 1000);
const computers = (s) => s.db.rows("SELECT * FROM computers").length;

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

test("the computer's own way: a link, a sign-in, a yes, and then it gets its pass", async () => {
  const s = service(), computer = s.computer(), b = s.browser();
  assert.deepEqual([(await computer.ask("pass")).status, (await computer.ask("pass")).code], [404, "computer"], "not before");
  const made = await computer.ask("asks"), link = `/add/${made.json.ask}`;
  assert.equal(made.json.until, s.now + 600);
  const first = await b.open(link);
  assert.deepEqual([first.title, first.text.includes(wordsOf(computer.key))], ["Add your computer", false]);
  const page = await b.signIn(link);
  assert.equal(page.title, "Add this computer?");
  assert.ok(page.text.includes(`<p class="words">${wordsOf(computer.key)}</p>`), "the words that the computer shows");
  assert.equal((await computer.ask("pass")).status, 404, "looking at it is no yes");
  assert.equal((await b.press(link)).title, "Your computer is in");
  assert.equal(read(s, (await computer.ask("pass")).json.pass).good, true);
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
  await refused(ask, "a link isn't a claim");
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
  assert.deepEqual([...titles].sort(), ["This link has run out", "Your computer is in"], "two people at once: one of them");
  assert.equal(computers(s), 1);
  for (const b of [lost, s.browser()]) { const page = await b.open(link); assert.deepEqual([page.status, page.title], [404, "This link has run out"]); assert.ok(!page.text.includes(wordsOf(computer.key))); }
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
  assert.equal((await one.open(`/add/${await household(s, { id: 3, login: "three" }).then(({ phone }) => phone.claim())}`)).status, 404, "a claim isn't a link");
  assert.equal(computers(s), 1);
});

test("a yes needs somebody who is signed in, and a no ends the link", async () => {
  const s = service(), b = s.browser(), link = await s.computer().link();
  assert.equal((await b.press(link)).title, "Add your computer", "signed out: first the sign-in");
  assert.equal(computers(s), 0);
  await b.signIn(link);
  assert.equal((await b.press(`${link}/no`)).title, "Nothing was added");
  assert.equal((await b.press(link)).title, "This link has run out");
  assert.equal(computers(s), 0);
  const other = await s.computer().link();
  await b.press(other);
  assert.equal((await b.press(`${other}/no`)).title, "Nothing was added");
  assert.equal(computers(s), 1, "a no after the yes takes nothing out");
});

test("once a computer is in, its other links end", async () => {
  const s = service(), computer = s.computer(), b = s.browser(), links = [];
  for (let i = 0; i < 3; i++) links.push(await computer.link());
  const others = await s.computer().link();
  await b.signIn("/");
  await b.press(links[0]);
  assert.equal((await b.open(links[1])).title, "This link has run out");
  const { phone } = await household(s), again = await computer.link();
  await computer.ask("computers", { claim: await phone.claim() });
  assert.equal((await b.open(again)).title, "This link has run out", "also when it got in by a claim");
  assert.equal((await b.open(others)).title, "Add this computer?", "another computer's stays");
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

test("a computer that somebody else adds leaves the account that it was in", async () => {
  const s = service(), { computer } = await household(s, { id: 1, login: "one" }), two = await household(s, { id: 2, login: "two" });
  const before = read(s, (await computer.ask("pass")).json.pass).id;
  s.now += DAY;
  const moved = await computer.ask("computers", { claim: await two.phone.claim() });
  assert.notEqual(read(s, moved.json.pass).id, before, "its passes are the new person's");
  assert.deepEqual(s.db.rows("SELECT name, count(*) AS n FROM people, computers WHERE id = person GROUP BY name"), [{ name: "two", n: 2 }]);
  assert.equal(s.db.rows("SELECT since FROM computers WHERE key = '" + computer.key + "'")[0].since, Math.floor(s.now / DAY), "it's new there");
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
