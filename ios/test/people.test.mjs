// User names, and the people that somebody is connected with, against the real account service: what the app says of them, what it asks for, and what it never asks
// for twice.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { sleep, until } from "../../test/support/daemon.mjs";
import { Accounts, comes, next, signsIn, signsInWithApple, windows } from "./accounts.mjs";
import { Phone } from "./phone.mjs";
import { build } from "./program.mjs";

const skip = build() || false;
const FIRST = 583231, DAY = 86400e3;
const day = (a, days) => { const then = new Date(a.s.time.now + days * DAY); return `on ${then.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC", ...(then.getUTCFullYear() !== new Date().getFullYear() && { year: "numeric" }) })}`; };

// Somebody with an iPhone, who has signed in with GitHub and picked that name, if any.
let ids = FIRST;
async function person(a, handle = "") {
  const p = new Phone(), n = ids++;
  await p.do("service", { at: a.url });
  a.jar = {};
  await Promise.all([p.do("sign in"), signsIn(p, a, 0, { as: `${handle || "somebody"}-there`, id: n })]);
  if (handle) assert.equal(await p.do("pick a name", { name: handle }), true, JSON.stringify(await p.do("user name")));
  p.asks = (name) => p.do("ask them", { name });
  p.does = (what, who) => p.do("about them", { what, who });
  p.sees = async (look = true) => { const { ids: theirs, days, ...all } = await p.do("people", { look }); return Object.fromEntries(Object.entries(all).filter(([, x]) => x !== null && x !== false && x !== 0 && x?.length !== 0 && x !== true)); };
  return p;
}
const name = (p, look = false) => p.do("user name", { look });
const count = (a, what) => a.heard.filter((h) => h === what).length;

test("a user name: picked as somebody types it, refused in words, changed after a week, and kept for the next start", { skip }, async (t) => {
  const a = await Accounts.start(t), p = await person(a), q = await person(a, "bob");
  assert.deepEqual(await name(p, true), { handle: null, offers: false, waits: null, problem: null }, "at GitHub the service's own page offers one");
  a.heard.length = 0;
  for (const bad of ["", "ab", "ada--l", "-ada", "a".repeat(21), "Zoë"]) assert.equal(await p.do("pick a name", { name: bad }), false, bad);
  assert.deepEqual([(await name(p)).problem, a.heard], ["It takes 3 to 20 letters, digits and hyphens, with no hyphen at an end or beside another.", []], "nobody is asked about what can't be one");
  assert.deepEqual([await p.do("pick a name", { name: "bob" }), (await name(p)).problem], [false, "You can’t have that one. Try another."]);
  assert.deepEqual([await p.do("pick a name", { name: "apple" }), (await name(p)).problem], [false, "That name can’t be used. Pick another one."], "one that nobody can have");
  a.instead = { "POST /v1/handle": (_, res) => res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: "taken" } })) };
  assert.deepEqual([await p.do("pick a name", { name: "apple" }), (await name(p)).problem], [false, "You can’t have that one. Try another."], "a service from before doesn't say why");
  a.instead = {};
  assert.deepEqual([await p.do("pick a name", { name: " @Ada " }), await name(p)], [true, { handle: "ada", offers: false, waits: `You can change it again ${day(a, 7)}.`, problem: null }]);
  assert.deepEqual([await p.do("pick a name", { name: "ada-l" }), await name(p)], [false, { handle: "ada", offers: false, waits: `You can change it again ${day(a, 7)}.`, problem: `You can change it again ${day(a, 7)}.` }]);
  a.heard.length = 0;
  await p.do("start");
  await sleep(200);
  assert.deepEqual([(await name(p)).handle, (await p.do("account")).person, a.heard], ["ada", "somebody-there (GitHub)", []], "it is known at the next start, without asking");
  a.ahead = 8 * DAY;
  assert.equal((await name(p, true)).waits, null);
  assert.deepEqual([await p.do("pick a name", { name: "ada-l" }), (await name(p)).handle], [true, "ada-l"]);
  // Changed on the web, it is what the service says once somebody looks.
  a.rows("UPDATE people SET handle = 'lovelace' WHERE handle = 'ada-l'");
  assert.deepEqual([(await name(p)).handle, (await name(p, true)).handle], ["ada-l", "lovelace"]);
  assert.equal((await name(q)).handle, "bob");
});

test("no answer about a name: nothing repeats it, and looking again says what is", { skip }, async (t) => {
  const a = await Accounts.start(t), p = await person(a);
  a.heard.length = 0;
  a.lose = "POST /v1/handle";
  assert.equal(await p.do("pick a name", { name: "ada" }), false);
  await sleep(1500);
  assert.match((await name(p)).problem, /^Couldn't reach the account service/);
  assert.deepEqual([(await name(p)).handle, a.heard], [null, ["POST /v1/handle"]]);
  assert.equal((await name(p, true)).handle, "ada");
});

test("after signing in with Apple the app offers a name, until somebody has one or says later. Not where they have to wait for one", { skip }, async (t) => {
  const a = await Accounts.start(t), enters = async (p, n) => { await Promise.all([p.do("sign in", { with: "apple" }), signsInWithApple(p, a, n)]); await sleep(300); };
  const p = new Phone();
  await p.do("service", { at: a.url });
  await enters(p, 0);
  assert.deepEqual(await name(p), { handle: null, offers: true, waits: null, problem: null });
  await p.do("later");
  assert.equal((await name(p)).offers, false);
  await p.do("sign out");
  await enters(p, 1);
  assert.equal((await name(p)).offers, true);
  assert.equal(await p.do("pick a name", { name: "ada" }), true);
  assert.deepEqual([(await name(p)).offers, (await name(p)).handle], [false, "ada"]);
  await p.do("sign out");
  a.heard.length = 0;
  await enters(p, 2);
  assert.deepEqual([(await name(p)).offers, (await name(p)).handle, count(a, "GET /v1/me")], [false, "ada", 0], "somebody who has one");
  // They delete their account and sign up again: the week goes on.
  await p.do("delete account");
  assert.equal((await name(p)).handle, null);
  a.heard.length = 0;
  await enters(p, 3);
  assert.equal(count(a, "GET /v1/me"), 1);
  const now = await name(p);
  assert.deepEqual([now.handle, now.offers], [null, false]);
  assert.match(now.waits, /^You can pick one on [A-Z][a-z]+ \d+(, \d+)?\. You picked one not long ago, before you deleted your account\.$/);
});

test("somebody is reported by a mail that nobody sends for them, and can be blocked in the same place", { skip }, async (t) => {
  const a = await Accounts.start(t), ada = await person(a, "ada"), bob = await person(a, "bob");
  await bob.asks("ada");
  await ada.sees();
  a.heard.length = 0;
  const { mail, blocked } = await ada.do("report", { who: "bob" }), { protocol, pathname, searchParams } = new URL(mail);
  assert.deepEqual([protocol, pathname, searchParams.get("subject"), blocked, a.heard], ["mailto:", "hello@slash-rc.ai", "Report: @bob", false, []], "the service hears nothing of it");
  assert.match(searchParams.get("body"), /^I want to report @bob\.\r\nMy user name: @ada\r\n\r\nWhat happened, and when:/);
  assert.equal((await ada.do("report", { who: "bob", block: true })).blocked, true);
  assert.deepEqual([count(a, "POST /v1/people/block"), await ada.sees()], [1, { blocked: ["@bob"] }]);
  // Connected, and not looked at on this phone since: the name is enough.
  const cy = await person(a, "cyd");
  await cy.asks("ada");
  assert.equal((await ada.do("report", { who: "cyd", block: true })).blocked, true);
});

test("two people connect: asked, accepted, seen by both under the same id, and ended", { skip }, async (t) => {
  const a = await Accounts.start(t), ada = await person(a, "ada"), bob = await person(a, "bob");
  assert.deepEqual(await ada.sees(), {});
  assert.equal(await ada.asks(" @Bob "), "asked");
  assert.deepEqual([await ada.sees(false), await bob.sees()], [{ asked: ["@bob"] }, { asks: ["@ada"] }], "the list is read again after each deed");
  assert.equal((await bob.do("people")).days[0], new Date(a.s.time.now).toISOString().slice(0, 10));
  assert.equal(await bob.does("accept", "@ada"), true);
  assert.deepEqual([await ada.sees(), await bob.sees(false)], [{ connected: ["@bob"] }, { connected: ["@ada"] }]);
  const [{ ids: { bob: one } }, { ids: { ada: other } }] = [await ada.do("people"), await bob.do("people")];
  assert.match(one, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(one, other);
  assert.equal(await ada.asks("bob"), "connected");
  assert.equal(await ada.does("end", "@bob"), true);
  assert.deepEqual([await ada.sees(false), await bob.sees()], [{}, {}]);
  // Whoever is asked by both sides is connected at once.
  assert.equal(await bob.asks("ada"), "asked");
  assert.equal(await ada.asks("bob"), "connected");
});

test("nobody learns what became of a request: no such name, a no and a block look the same", { skip }, async (t) => {
  const a = await Accounts.start(t), ada = await person(a, "ada"), bob = await person(a, "bob"), cy = await person(a, "cyd");
  for (const who of ["nobody-there", "bob", "cyd"]) assert.equal(await ada.asks(who), "asked");
  assert.equal(await bob.sees().then(() => bob.does("decline", "@ada")), true);
  assert.equal(await cy.sees().then(() => cy.does("block", "@ada")), true);
  assert.deepEqual([await ada.sees(), await bob.sees(), await cy.sees()], [{ asked: ["@bob", "@cyd", "@nobody-there"] }, {}, { blocked: ["@ada"] }]);
  assert.equal(await ada.does("cancel", "@nobody-there"), true);
  assert.deepEqual((await ada.sees(false)).asked, ["@bob", "@cyd"]);
  // A block of somebody who is gone has no name, and can still be lifted.
  await ada.do("delete account");
  assert.deepEqual(await cy.sees(), { blocked: ["Deleted account"] });
  assert.equal(await cy.does("unblock", "Deleted account"), true);
  assert.deepEqual(await cy.sees(), {});
});

test("what can't be done is said in words, and goes once", { skip }, async (t) => {
  const a = await Accounts.start(t), p = await person(a), ada = await person(a, "ada"), bob = await person(a, "bob");
  a.heard.length = 0;
  assert.deepEqual([await p.asks("a b"), (await p.sees(false)).problem, a.heard], [null, "It takes 3 to 20 letters, digits and hyphens, with no hyphen at an end or beside another.", []]);
  assert.deepEqual([await p.asks("bob"), (await p.sees(false)).problem], [null, "Pick a user name of your own first."]);
  assert.deepEqual([await ada.asks("ada"), (await ada.sees(false)).problem], [null, "That’s you."]);
  assert.equal(await ada.asks("bob"), "asked");
  assert.equal((await ada.sees(false)).problem, undefined, "the next one that works puts it away");
  await bob.sees();
  await ada.does("cancel", "@bob");
  assert.deepEqual([await bob.does("accept", "@ada"), await bob.sees(false)], [false, { problem: "They don’t ask to connect any more." }], "and the list is the one of now");
  for (let i = 0; i < 20; i++) assert.equal(await ada.asks(`nobody-${i}`), "asked");
  assert.deepEqual([await ada.asks("bob"), (await ada.sees(false)).problem], [null, "20 of your requests are open. Take one back first."]);
  a.instead = { "POST /v1/people/accept": (_, res) => { res.writeHead(409, { "content-type": "application/json" }).end('{"error":{"code":"many","of":"theirs"}}'); } };
  await bob.asks("cyd");
  await ada.does("cancel", "@nobody-0");
  await ada.asks("bob");
  await bob.sees();
  assert.deepEqual([await bob.does("accept", "@ada"), (await bob.sees(false)).problem], [false, "They’re connected with 50 people, and there is no room for more."]);
  // The answer to a yes gets lost: nothing says yes again, and the list says that it counted.
  a.instead = {};
  a.lose = "POST /v1/people/accept";
  a.heard.length = 0;
  assert.equal(await bob.does("accept", "@ada"), false);
  await sleep(1500);
  assert.deepEqual([count(a, "POST /v1/people/accept"), (await bob.sees(false)).connected], [1, ["@ada"]]);
  a.isAway = true;
  assert.deepEqual([await bob.asks("cyd"), (await bob.do("people")).trouble], [null, "Couldn't reach the account service. Check this iPhone's internet connection, or try again in a minute."]);
});

test("more than fifty ask: the first are in the list, and the number of the others", { skip }, async (t) => {
  const a = await Accounts.start(t), ada = await person(a, "ada");
  a.instead = { "GET /v1/people": (_, res) => { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ handle: "ada", people: [], asks: [{ name: "bob", since: "2026-12-30" }, { name: "<b>", since: "x" }], asked: [], blocked: [{ id: "b".repeat(22), name: null, since: "2026-12-30" }], more: 7 })); } };
  assert.deepEqual(await ada.sees(), { asks: ["@bob"], more: 7, blocked: ["Deleted account"] }, "and what is no user name isn't shown as one");
});

test("a sign-in that was ended elsewhere: the names are gone with it, and somebody else's never show", { skip }, async (t) => {
  const a = await Accounts.start(t), ada = await person(a, "ada"), bob = await person(a, "bob");
  await ada.asks("bob");
  a.rows("DELETE FROM signins WHERE person = (SELECT id FROM people WHERE handle = 'ada')");
  await ada.do("people", { look: true });
  assert.deepEqual([(await ada.do("account")).person, (await ada.do("people")).asked, (await ada.do("people")).known], [null, [], false]);
  // An answer for whoever was signed in before comes too late.
  let late;
  a.instead = { "GET /v1/people": (_, res) => { late = res; } };
  const looks = bob.do("people", { look: true });
  await until(() => late, "the request");
  await bob.do("sign out");
  late.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ handle: "bob", people: [{ id: "x".repeat(22), name: "ada", since: "2026-12-30" }], asks: [], asked: [], blocked: [], more: 0 }));
  assert.deepEqual([(await looks).connected, (await name(bob)).handle], [[], null]);
});

test("the page of the account says the same in the browser", () => {
  const read = (file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").replaceAll("’", "'"), page = read("accounts/src/pages.mjs"), kit = ["People", "Account"].map((file) => read(`ios/Kit/Sources/SlashRCKit/Model/${file}.swift`)).join("");
  for (const words of ["That's you.", "Pick a user name of your own first.", "20 of your requests are open. Take one back first.", "You're connected with 50 people, and there is no room for more.", "They're connected with 50 people, and there is no room for more.",
    "It takes 3 to 20 letters, digits and hyphens, with no hyphen at an end or beside another.", "You can't have that one. Try another.", "That name can't be used. Pick another one.", "You picked one not long ago, before you deleted your account.", "Deleted account"]) assert.deepEqual([page.includes(words), kit.includes(words)], [true, true], words);
});
