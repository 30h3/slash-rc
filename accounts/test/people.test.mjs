// User names, and who is connected with whom: what each of the two gets to know, and what a stranger can't find out.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { SECOND, wordsOf } from "../../web/names.js";
import { handleOf } from "../../web/guest.js";
import { isReserved } from "../src/handles.mjs";
import { DAY, connect, household, known, service } from "./support.mjs";

const id = () => crypto.randomBytes(16).toString("base64url"), TODAY = "2026-11-17", NOBODY = { people: [], asks: [], more: 0, asked: [], blocked: [] };
const back = async (s, n, handle) => { const one = await household(s, { id: n, login: `${handle}-there` }); return { ...one, asks: async (name) => (await one.phone.ask("POST", "/v1/people/ask", { name })).json, picks: (name) => picks(one, name) }; }; // whoever signs up again
const bare = (list) => list.map(({ id: _, ...rest }) => rest);
const picks = async ({ phone }, handle) => { const res = await phone.ask("POST", "/v1/handle", { handle }); return [res.status, res.status === 200 ? res.json.handle : res.json.error.code, res.json.next ?? res.json.error?.next].filter(Boolean).join(" "); };
const doorOf = async ({ phone }, of, as, door = id()) => { const res = await phone.ask("POST", "/v1/doors", { door, of, as }); return res.status === 204 ? door : res.json.error.code; };
const daily = async (s) => { s.now = Math.floor(s.now / DAY) * DAY; await s.clears(); }; // the first time in a day
const names = (list) => list.map((one) => one.name);

test("what a user name can be, however it is typed", () => {
  for (const [typed, is] of [["ada", "ada"], [" @Ada ", "ada"], ["a-1-b", "a-1-b"], ["x".repeat(20), "x".repeat(20)], ["007", "007"]]) assert.equal(handleOf(typed), is, typed);
  for (const typed of ["", "ab", "x".repeat(21), "-ada", "ada-", "a--da", "a_da", "a da", "@@ada", "аda", "ada\n1", "ada\0", "ﬁn", "ada.", null, undefined, 123, ["ada"], {}]) assert.equal(handleOf(typed), "", String(typed));
});

test("reserved: ours, the companies', and every name that a computer or an account by Apple could have", () => {
  for (const name of ["admin", "support", "root", "claude", "apple", "github", "30h3", "slash-rc", "slashrc", "slash-rc-team", "striped-ladder", wordsOf(crypto.randomBytes(32).toString("base64url")).replace(" ", "-")]) assert.equal(isReserved(name), true, name);
  for (const name of ["ada", "bob", "blue-ada", `ada-${SECOND[0]}`, `blue-${SECOND[0]}-1`, "slasher", "striped"]) assert.equal(isReserved(name), false, name);
});

test("somebody picks a user name, and every answer has it beside the name from GitHub, which stays", async () => {
  const s = service(), { phone, computer, added } = await household(s), app = s.webApp();
  assert.deepEqual([added.json.name, added.json.handle], ["octocat", null]);
  const res = await phone.ask("POST", "/v1/handle", { handle: "@Ada" });
  assert.deepEqual([res.status, res.json], [200, { handle: "ada", next: "2026-11-24" }]);
  assert.deepEqual((await phone.ask("GET", "/v1/me")).json, { name: "octocat", by: "github", handle: "ada", next: "2026-11-24", until: null, computers: 1 });
  const { name, by, handle } = (await computer.ask("pass")).json;
  assert.deepEqual([name, by, handle], ["octocat", "github", "ada"]);
  assert.equal((await phone.signIn()).json.handle, "ada");
  assert.equal((await computer.ask("computers", { claim: await phone.claim() })).json.handle, "ada");
  await app.signIn();
  assert.equal((await app.account.ask("handle", { handle: "ada" })).handle, "ada", "the web app may ask as well, and the same name again is no change");
});

test("a name is one person's, whoever writes it how, and taken, reserved and given up look the same", async () => {
  const s = service(), ada = await known(s, "ada", 1), bob = await household(s, { id: 2, login: "bob" });
  for (const name of ["ada", "ADA", "admin", "striped-ladder"]) assert.equal(await picks(bob, name), "409 taken", name);
  for (const name of ["ab", "a b", "", 7, undefined, "a--b"]) assert.equal(await picks(bob, name), "400 bad");
  assert.deepEqual(s.db.rows("SELECT count(*) AS n FROM handles"), [{ n: 1 }], "what wasn't given isn't written down");
  s.now += 7 * DAY;
  assert.equal(await picks(ada, "ada-l"), "200 ada-l 2026-12-01");
  assert.equal(await picks(bob, "ada"), "409 taken");
  s.now += 89 * DAY;
  await s.clears();
  assert.equal(await picks(bob, "ada"), "409 taken");
  s.now += DAY;
  assert.equal(await picks(bob, "ada"), "200 ada 2027-03-01", "after 90 days it's free, also before the day's clearing up");
});

test("changed once in seven days: too soon is said before anything about the new name, and one's own old name is still there", async () => {
  const s = service(), ada = await known(s, "ada", 1);
  await known(s, "bob", 2);
  s.now += 6 * DAY;
  for (const name of ["ada-l", "bob", "admin"]) assert.equal(await picks(ada, name), "409 soon 2026-11-24", name);
  s.now += DAY;
  assert.equal((await ada.phone.ask("GET", "/v1/me")).json.next, null);
  assert.equal(await picks(ada, "bob"), "409 taken");
  assert.equal(await picks(ada, "ada-l"), "200 ada-l 2026-12-01");
  s.now += 7 * DAY;
  assert.equal(await picks(ada, "ada"), "200 ada 2026-12-08");
  assert.equal(await picks(await household(s, { id: 3, login: "eve" }), "ada-l"), "409 taken");
});

test("after somebody has deleted their account, nobody has their names for 90 days, and nothing says whose they were", async () => {
  const s = service(), ada = await known(s, "ada", 1);
  s.now += 7 * DAY;
  await picks(ada, "ada-l");
  await ada.phone.ask("DELETE", "/v1/me");
  const left = s.db.all().handles;
  assert.deepEqual(left.map((row) => row.person), [null, null]);
  assert.ok(!JSON.stringify(s.db.all()).includes("ada"));
  const again = await household(s, { id: 1, login: "ada-there" });
  assert.equal(await picks(again, "ada-l"), "409 soon 2026-12-01", "and the seven days count for the person");
  s.now += 7 * DAY;
  for (const name of ["ada", "ada-l"]) assert.equal(await picks(again, name), "409 taken");
  s.now += 83 * DAY;
  await daily(s);
  assert.deepEqual(s.db.all().handles, []);
  assert.equal(await picks(again, "ada-l"), "200 ada-l 2027-03-01");
  // The service from before knows nothing of these, and the clearing up of old accounts goes by itself: their names stay as well.
  s.db.rows("DELETE FROM people");
  assert.equal(await picks(await household(s, { id: 5, login: "eve" }), "ada-l"), "409 taken");
  await daily(s);
  assert.equal(s.db.all().handles[0].until, Math.floor(s.now / DAY) + 90);
});

test("a fingerprint of a name takes the service's key", async () => {
  const s = service();
  await known(s, "ada", 1);
  const [{ hash }] = s.db.all().handles;
  assert.notEqual(hash, crypto.createHash("sha256").update("ada").digest("base64url"));
  assert.equal(hash, crypto.createHmac("sha256", Buffer.from(s.env.TICKET, "base64url")).update("slash-rc handle v1\0ada").digest("base64url"));
});

test("two people connect: one asks, the other accepts, and each sees the other", async () => {
  const s = service(), ada = await known(s, "ada", 1), bob = await known(s, "bob", 2), hears = async (one) => (await one.computer.ask("people")).json;
  assert.equal(await ada.about("ask", "@Bob"), "asked");
  assert.deepEqual(await ada.people(), { handle: "ada", ...NOBODY, asked: [{ name: "bob", since: TODAY }] });
  assert.deepEqual(await bob.people(), { handle: "bob", ...NOBODY, asks: [{ name: "ada", since: TODAY }] });
  assert.deepEqual(await hears(bob), { handle: "bob", people: [] }, "a computer hears nothing of requests");
  assert.equal(await bob.about("accept", "ada"), "done");
  assert.equal(await bob.about("accept", "ada"), "done", "once more changes nothing");
  const [a, b] = [await ada.people(), await bob.people()], [{ id: which }] = a.people;
  assert.match(which, /^[A-Za-z0-9_-]{22}$/);
  assert.deepEqual([a, b], [{ handle: "ada", ...NOBODY, people: [{ id: which, name: "bob", since: TODAY }] }, { handle: "bob", ...NOBODY, people: [{ id: which, name: "ada", since: TODAY }] }]);
  assert.deepEqual(await hears(ada), { handle: "ada", people: a.people });
  assert.equal(await ada.about("ask", "bob"), "connected");
  assert.equal(await ada.about("end", "bob"), "done");
  assert.deepEqual([await ada.people(), await bob.people()], [{ handle: "ada", ...NOBODY }, { handle: "bob", ...NOBODY }]);
  await connect(bob, ada);
  assert.notEqual((await ada.people()).people[0].id, which, "connected anew, it's another connection");
});

test("whoever asks somebody that has asked them is connected at once", async () => {
  const s = service(), ada = await known(s, "ada", 1), bob = await known(s, "bob", 2);
  await ada.about("ask", "bob");
  assert.equal(await bob.about("ask", "ada"), "connected");
  assert.deepEqual([names((await ada.people()).people), (await ada.people()).asked, (await bob.people()).asks], [["bob"], [], []]);
});

test("no such name, a no and a block look exactly the same to whoever asks, for as long as the request lasts", async () => {
  const s = service(), eve = await known(s, "eve", 1), others = { yes: 2, no: 3, blocks: 4 }, there = {};
  for (const [name, n] of Object.entries(others)) there[name] = await known(s, `${name}-one`, n);
  await eve.about("ask", "blocks-one");
  await there.blocks.about("block", "eve");
  await eve.about("cancel", "blocks-one");
  const said = [];
  const look = async () => { const { asked } = await eve.people(); said.push(asked); return asked.map((one) => one.since); };
  for (const name of ["yes-one", "no-one", "blocks-one", "nobody-one", "admin"]) assert.equal(await eve.about("ask", name), "asked", name);
  await look();
  assert.equal(await there.no.about("decline", "eve"), "done");
  s.now += 3 * DAY;
  for (const name of ["yes-one", "no-one", "blocks-one", "nobody-one", "admin"]) assert.equal(await eve.about("ask", name), "asked", name);
  await look();
  assert.deepEqual(said[0], said[1]);
  assert.deepEqual(await Promise.all(Object.values(there).map(async (one) => names((await one.people()).asks))), [["eve"], [], []], "and a no holds, also if they ask again");
  for (const name of Object.keys(there)) assert.equal(await doorOf(eve, `${name}-one`, "eve"), "person");
  assert.equal(await doorOf(eve, "nobody-one", "eve"), "person");
  s.now += 27 * DAY;
  await daily(s);
  assert.deepEqual([(await eve.people()).asked, (await there.yes.people()).asks], [[], []], "all of them go on the same day");
});

test("a request is for whoever has the name when it is asked: nobody inherits one, and the same name asked again is looked up anew", async () => {
  const s = service(), ada = await known(s, "ada", 1);
  await ada.about("ask", "bob");
  const bob = await known(s, "bob", 2);
  assert.deepEqual((await bob.people()).asks, []);
  assert.equal(await ada.about("ask", "bob"), "asked");
  assert.deepEqual(names((await bob.people()).asks), ["ada"]);
  s.now += 7 * DAY;
  await picks(bob, "bobby");
  assert.equal(await bob.about("accept", "ada"), "done", "it is still for them under another name");
  assert.deepEqual([names((await ada.people()).people), (await ada.people()).asked], [["bobby"], []]);
});

test("a new user name leaves the people one is connected with, and their number for it", async () => {
  const s = service(), ada = await known(s, "ada", 1), bob = await known(s, "bob", 2);
  await connect(ada, bob);
  const [{ id: which }] = (await ada.people()).people;
  s.now += 7 * DAY;
  await picks(bob, "bobby");
  assert.deepEqual((await ada.computer.ask("people")).json.people, [{ id: which, name: "bobby", since: TODAY }]);
});

test("blocking ends everything between the two, says nothing to the other one, and holds under any name until it is lifted", async () => {
  const s = service(), ada = await known(s, "ada", 1), eve = await known(s, "eve", 2);
  await connect(eve, ada);
  assert.equal(await ada.about("block", "eve"), "done");
  assert.equal(await ada.about("block", "eve"), "done");
  assert.deepEqual(await eve.people(), { handle: "eve", ...NOBODY }, "as if the connection had been ended");
  assert.deepEqual(bare((await ada.people()).blocked), [{ name: "eve", since: TODAY }]);
  s.now += 7 * DAY;
  await picks(eve, "eva");
  assert.equal(await eve.about("ask", "ada"), "asked");
  const { blocked, ...rest } = await ada.people();
  assert.deepEqual({ ...rest, blocked: bare(blocked) }, { handle: "ada", ...NOBODY, blocked: [{ name: "eve", since: TODAY }] }, "nor does it say what they are called now");
  assert.equal(await ada.about("unblock", "eve"), "done");
  assert.deepEqual((await ada.people()).asks, []);
  await eve.about("ask", "ada");
  assert.deepEqual(names((await ada.people()).asks), ["eva"]);
  await ada.about("block", "eva");
  assert.equal(await ada.about("ask", "eva"), "asked", "asking somebody lifts one's own block");
  assert.deepEqual([(await ada.people()).blocked, names((await eve.people()).asks)], [[], ["ada"]]);
});

test("nobody can be blocked, accepted or found who hasn't asked and isn't connected", async () => {
  const s = service(), ada = await known(s, "ada", 1);
  await known(s, "bob", 2);
  for (const what of ["block", "accept"]) for (const name of ["bob", "nobody-one", "ada"]) assert.equal(await ada.about(what, name), "person", `${what} ${name}`);
  await ada.about("ask", "bob");
  assert.equal(await ada.about("block", "bob"), "person", "that one has asked them says nothing about whether they are there");
  for (const what of ["cancel", "decline", "end", "unblock"]) for (const name of ["bob", "nobody-one"]) assert.equal(await ada.about(what, name), "done");
  assert.equal(await ada.about("ask", "ada"), "self");
  assert.deepEqual([(await ada.people()).asked, (await ada.people()).asks], [[], []]);
  const none = await household(s, { id: 9, login: "none" });
  assert.equal((await none.phone.ask("POST", "/v1/people/ask", { name: "ada" })).code, "handle");
  for (const name of ["", "a b", 7, undefined, null]) assert.equal((await ada.phone.ask("POST", "/v1/people/ask", { name })).code, "bad");
  assert.equal((await ada.phone.ask("POST", "/v1/people/find", { name: "bob" })).code, "nothing");
});

test("20 open requests and 50 people, for each of the two", async () => {
  const s = service(), ada = await known(s, "ada", 1), bob = await known(s, "bob", 2), day = Math.floor(s.now / DAY);
  for (let n = 0; n < 20; n++) assert.equal(await ada.about("ask", `name-${n}`), "asked");
  assert.equal(await ada.about("ask", "bob"), "many asked");
  assert.equal(await ada.about("ask", "name-3"), "asked", "one that is open already");
  await ada.about("cancel", "name-3");
  assert.equal(await ada.about("ask", "bob"), "asked");
  const fill = (one) => { const [{ id: me }] = s.db.rows("SELECT id FROM people WHERE handle = ?", one.handle); for (let n = 0; n < 50; n++) { const who = `${one.handle}${n}`; s.db.rows("INSERT INTO people (id, by, who, name, ticket, since, last) VALUES (?, 'x', ?, 'x', ?, ?, ?)", who, who, who, day, day); s.db.rows("INSERT INTO connected (person, other, id, since) VALUES (?, ?, ?, ?)", me, who, who, day); } };
  fill(ada);
  assert.equal(await bob.about("accept", "ada"), "many theirs");
  assert.equal(await ada.about("ask", "bob"), "many people");
  s.db.rows("DELETE FROM connected");
  fill(bob);
  assert.equal(await bob.about("accept", "ada"), "many people");
  assert.equal(names((await bob.people()).asks).join(), "ada", "the request is still there");
  s.db.rows("DELETE FROM connected");
  assert.equal(await bob.about("accept", "ada"), "done");
});

test("whoever isn't signed in, a computer that is in no account, and a browser's sign-in get nothing about anybody", async () => {
  const s = service(), ada = await known(s, "ada", 1), out = s.phone(), b = s.browser();
  await b.signIn("/");
  for (const token of [crypto.randomBytes(32).toString("base64url"), b.cookies["__Host-in"]]) {
    out.token = token;
    for (const [path, body] of [["handle", { handle: "bob" }], ["people", {}], ["people/ask", { name: "ada" }], ["people/accept", { name: "ada" }], ["people/end", { name: "ada" }]]) assert.equal((await out.ask("POST", `/v1/${path}`, body)).code, "signin", path);
  }
  assert.equal((await s.computer().ask("people")).code, "computer");
  assert.equal((await ada.computer.ask("people", { signed: { what: "pass" } })).code, "proof");
  assert.equal((await s.api("POST", "/v1/people", {}, { origin: "https://elsewhere.example.invalid" })).code, "origin");
});

test("deleting an account takes it out of everybody's lists", async () => {
  const s = service(), ada = await known(s, "ada", 1), bob = await known(s, "bob", 2), eve = await known(s, "eve", 3);
  await connect(ada, bob); await ada.about("ask", "eve"); await eve.about("ask", "bob"); await bob.about("block", "eve");
  await doorOf(ada, "bob", "ada");
  await bob.phone.ask("DELETE", "/v1/me");
  assert.deepEqual([names((await ada.people()).people), s.db.all().blocked, s.db.all().doors, s.db.all().connected], [[], [], [], []]);
});

test("a deleted person's name goes from everybody's lists with the account, and how it goes says nothing about a no or a block", async () => {
  for (const way of ["deletes", "a year without use", "the service from before"]) {
    const s = service(), bob = await known(s, "bob", 1), ask = {}, n = { open: 2, no: 3, blocked: 4, early: 5 };
    for (const [name, i] of Object.entries(n)) ask[name] = await known(s, `${name}-one`, i);
    await ask.early.about("ask", "robert"); // before anybody has that name
    s.now += 7 * DAY;
    for (const one of ["open", "no", "blocked"]) await ask[one].about("ask", "bob");
    await bob.about("decline", "no-one"); await bob.about("block", "blocked-one");
    await picks(bob, "robert");
    await bob.about("ask", "open-one"); await bob.about("end", "open-one"); await ask.open.about("ask", "robert"); await bob.about("block", "open-one"); // and one who asks under both names
    await bob.about("ask", "early-one"); await ask.early.about("block", "robert");
    if (way === "deletes") await bob.phone.ask("DELETE", "/v1/me");
    else if (way === "the service from before") s.db.rows("DELETE FROM people WHERE handle = 'robert'");
    else { s.db.rows("UPDATE people SET last = ? WHERE handle = 'robert'", Math.floor(s.now / DAY) - 365); await daily(s); }
    for (const one of ["open", "no", "blocked"]) assert.deepEqual((await ask[one].people()).asked, [], `${one}: ${way}`);
    assert.deepEqual((await ask.early.people()).blocked.map((one) => one.name), [null], way);
    await daily(s);
    if (way !== "the service from before") assert.ok(!/"(bob|robert)"/.test(JSON.stringify(s.db.all())), way);
  }
});

// ---------- what holds beyond a request and beyond an account ----------

test("a no holds for 30 days: also if they take the request back, ask by a new name, or sign up again, and nothing tells them", async () => {
  const s = service(), eve = await known(s, "eve", 1), bob = await known(s, "bob", 2), asks = async () => names((await bob.people()).asks), said = [];
  await eve.about("ask", "bob");
  await bob.about("decline", "eve");
  // The same with a name that nobody has.
  for (const name of ["bob", "nobody-one"]) {
    const all = [];
    for (let n = 0; n < 3; n++) { all.push(await eve.about("ask", name), (await eve.people()).asked, await eve.about("cancel", name), (await eve.people()).asked); assert.deepEqual(await asks(), []); }
    said.push(JSON.stringify(all).replaceAll(name, "X"));
  }
  assert.equal(said[0], said[1]);
  s.now += 7 * DAY;
  await picks(bob, "robert");
  await eve.about("ask", "robert");
  assert.deepEqual(await asks(), [], "nor under the new name of whoever said no");
  await eve.phone.ask("DELETE", "/v1/me");
  const again = await back(s, 1, "eve");
  assert.equal(await again.picks("eve-2"), "200 eve-2 2026-12-01");
  assert.deepEqual(await again.asks("robert"), { is: "asked" });
  assert.deepEqual(await asks(), []);
  s.now += 22 * DAY;
  await again.asks("robert"); await daily(s);
  assert.deepEqual(await asks(), [], "the 29th day");
  s.now += DAY;
  await again.asks("robert");
  assert.deepEqual(await asks(), ["eve-2"]);
  await daily(s);
  assert.deepEqual(s.db.all().refused, []);
});

test("whoever said no can ask by themselves, and that takes the no back", async () => {
  const s = service(), eve = await known(s, "eve", 1), bob = await known(s, "bob", 2);
  await eve.about("ask", "bob"); await bob.about("decline", "eve");
  assert.equal(await bob.about("ask", "eve"), "asked");
  assert.equal(await eve.about("ask", "bob"), "connected");
  await bob.about("end", "eve");
  await eve.about("ask", "bob");
  assert.deepEqual(names((await bob.people()).asks), ["eve"]);
});

test("a block holds for the same person at GitHub or Apple after they have deleted their account, by a fingerprint that is tied to nothing else", async () => {
  const s = service(), eve = await known(s, "eve", 1), bob = await known(s, "bob", 2), ada = await known(s, "ada", 3), marks = () => s.db.all().blocked.map((row) => row.mark);
  for (const one of [bob, ada]) { await eve.about("ask", one.handle); await one.about("block", "eve"); }
  const before = marks();
  assert.equal(new Set(before).size, 2, "another one for each who blocks, so two of them can't be put together");
  await eve.phone.ask("DELETE", "/v1/me");
  assert.deepEqual([marks().sort(), s.db.all().blocked.map((row) => [row.other, row.name])], [before.sort(), [[null, null], [null, null]]]);
  assert.ok(!/eve|"1"/.test(JSON.stringify(s.db.all())), "nobody can tell whose it was");
  const made = (key, who) => crypto.createHmac("sha256", key).update(`slash-rc stranger ${s.db.rows("SELECT id FROM people WHERE handle = 'bob'")[0].id} v1\0github\0${who}`).digest("base64url");
  assert.ok(marks().includes(made(Buffer.from(s.env.TICKET, "base64url"), "1")), "it takes the service's key");
  s.now += 40 * DAY;
  const again = await back(s, 1, "eve");
  await again.picks("eve-2");
  assert.deepEqual(await again.asks("bob"), { is: "asked" });
  const [{ id: which, ...rest }] = (await bob.people()).blocked;
  assert.deepEqual([(await bob.people()).asks, rest], [[], { name: null, since: TODAY }], "nor is it said that they are back");
  // It can be lifted without a name, only by whoever made it.
  assert.equal((await ada.phone.ask("POST", "/v1/people/unblock", { id: which })).status, 204);
  assert.equal((await bob.people()).blocked.length, 1);
  assert.equal((await bob.phone.ask("POST", "/v1/people/unblock", { id: which })).status, 204);
  for (const more of [{ id: "x" }, {}, { id: 7 }]) assert.equal((await bob.phone.ask("POST", "/v1/people/unblock", more)).code, "bad");
  assert.equal((await bob.phone.ask("POST", "/v1/people/end", { id: which })).code, "bad", "only a block has one");
  await again.asks("bob");
  assert.deepEqual([(await bob.people()).blocked, names((await bob.people()).asks)], [[], ["eve-2"]]);
  await ada.about("ask", "eve-2");
  assert.deepEqual((await ada.people()).blocked, [], "asking them lifts it, by whichever name");
  // It goes with the account of whoever blocked.
  await bob.about("block", "eve-2"); await bob.phone.ask("DELETE", "/v1/me");
  assert.deepEqual(s.db.all().blocked, []);
});

test("a block holds for whoever is still there when the service has a new key", async () => {
  const s = service(), eve = await known(s, "eve", 1), bob = await known(s, "bob", 2);
  await eve.about("ask", "bob"); await bob.about("block", "eve");
  s.env.TICKET = crypto.randomBytes(32).toString("base64url");
  await eve.about("cancel", "bob"); await eve.about("ask", "bob");
  assert.deepEqual((await bob.people()).asks, []);
});

test("nobody uses names up: one in seven days and five in 90 for each person at GitHub or Apple, however often they sign up", async () => {
  const s = service(), got = [], day = Math.floor(s.now / DAY);
  for (let n = 0; n < 60; n++) {
    s.from = `192.0.2.${n}`;
    const one = await back(s, 9, "eve"), says = await one.picks(`name-${n}`);
    if (says.startsWith("200")) got.push(n);
    if (n === 1) {
      assert.equal(says, "409 soon 2026-11-24");
      assert.equal((await one.phone.ask("GET", "/v1/me")).json.next, "2026-11-24", "a new account says so before they try");
      const b = s.browser(); await b.signIn("/");
      assert.match((await b.open("/name")).text, /You can pick one on November 24, 2026\./);
    }
    await one.phone.ask("DELETE", "/v1/me");
    s.now += DAY;
  }
  assert.deepEqual(got, [0, 7, 14, 21, 28]);
  assert.equal(s.db.all().handles.length, 5);
  // Whoever stays has the same five.
  const eve = await back(s, 9, "eve");
  assert.equal(await eve.picks("one-more"), "409 soon 2027-02-15");
  s.now = (day + 90) * DAY;
  assert.equal(await eve.picks("one-more"), "200 one-more 2027-02-22");
  assert.equal(await (await back(s, 8, "ada")).picks("ada"), "200 ada 2027-02-22", "nobody else is counted with them");
  s.now += 90 * DAY; await daily(s);
  assert.deepEqual(s.db.all().picked, []);
});

test("many requests don't push an earlier one out of sight, the list says how many more there are, and whoever is expected is connected by name", async () => {
  const s = service(), bob = await known(s, "bob", 1000), ada = await known(s, "zoe-the-first", 1001), late = await (async () => { await ada.about("ask", "bob"); for (let n = 0; n < 55; n++) { s.from = `192.0.2.${n}`; await (await known(s, `a-${n}`, n + 1)).about("ask", "bob"); } return known(s, "zoe-the-last", 1002); })();
  await late.about("ask", "bob");
  const { asks, more } = await bob.people();
  assert.deepEqual([asks.length, asks[0].name, asks[1].name, more], [50, "zoe-the-first", "a-0", 7], "in the order in which they asked, also within a day");
  await bob.about("decline", "a-0");
  const next = await bob.people();
  assert.deepEqual([next.asks.length, next.asks.at(-1).name, next.more], [50, "a-49", 6]);
  const b = s.browser(), page = await b.signIn("/", { id: 1000, login: "bob-there" });
  assert.match(page.text, /And 6 more\./);
  assert.equal(await bob.about("ask", "zoe-the-last"), "connected");
  assert.equal((await bob.computer.ask("people")).json.more, undefined, "a computer hears nothing of it");
});

// ---------- a guest's door ----------

test("a guest's phone waits at the door of somebody they are connected with, whose devices hear whose it is, and nobody else's do", async () => {
  const s = service(), ada = await known(s, "ada", 1), bob = await known(s, "bob", 2), eve = await known(s, "eve", 3), look = async (one) => (await one.computer.ask("look")).json;
  await connect(ada, bob); await connect(ada, eve); await connect(bob, eve);
  const [{ id: which }] = (await ada.people()).people, door = await doorOf(bob, "ada", "bob");
  assert.deepEqual(await look(ada), { doors: [], handle: "ada", guests: [[door, "bob", which]] });
  assert.deepEqual([await look(bob), await look(eve)], [{ doors: [], handle: "bob", guests: [] }, { doors: [], handle: "eve", guests: [] }]);
  const visit = id(), say = [[door, visit, 0, "x".repeat(44)]], have = [[door, visit, 0]];
  for (const one of [bob, eve]) assert.deepEqual((await one.computer.visits({ say, have, wait: 0 })).json.gone, [visit], one.handle);
  assert.deepEqual((await ada.computer.visits({ say, have, wait: 0 })).json, { said: [], gone: [], full: [] });
  assert.deepEqual((await bob.phone.ask("POST", "/v1/doors/talk", { door, say: [[visit, 0, "y"]], have: [], wait: 0 })).json.said, [[visit, "x".repeat(44)]]);
  assert.deepEqual((await ada.computer.visits({ say: [], have, wait: 0 })).json.said, [[visit, "y"]]);
  assert.equal((await bob.phone.ask("POST", "/v1/doors/leave", { door })).status, 204);
  assert.deepEqual((await look(ada)).guests, []);
});

test("one door for each guest at each owner, which takes no place of the owner's own phones, nor of another guest", async () => {
  const s = service(), ada = await known(s, "ada", 1), bob = await known(s, "bob", 2), eve = await known(s, "eve", 3), own = [], guests = async () => (await ada.computer.ask("look")).json;
  await connect(ada, bob); await connect(ada, eve);
  s.github.person = { id: 1, login: "ada-there" };
  for (let n = 0; n < 3; n++) { const one = s.phone(); await one.signIn(); own.push(id()); s.now++; await one.ask("POST", "/v1/doors", { door: own.at(-1) }); }
  const first = await doorOf(eve, "ada", "eve"), second = s.phone();
  await doorOf(bob, "ada", "bob");
  await second.signIn({ id: 2, login: "bob-there" });
  s.now++;
  const newer = await doorOf({ phone: second }, "ada", "bob");
  const all = await guests();
  assert.deepEqual([all.doors, all.guests.map(([door, as]) => `${door} ${as}`).sort()], [own.toReversed(), [`${first} eve`, `${newer} bob`].sort()]);
  assert.equal(await doorOf(bob, "ada", "bob", first), "door", "nobody takes another one's door");

  // Bob has three phones of their own at their own door now. The one that waits at ada's stays there.
  s.github.person = { id: 2, login: "bob-there" };
  for (let n = 0; n < 3; n++) { const one = s.phone(); await one.signIn(); s.now++; assert.equal((await one.ask("POST", "/v1/doors", { door: id() })).status, 204); }
  assert.deepEqual([(await guests()).guests.length, (await bob.computer.ask("look")).json.doors.length], [2, 3]);
  s.now += 1200;
  assert.deepEqual([(await guests()).doors, (await guests()).guests], [[], []], "over, before anything is cleared up");
});

test("standing needs both names as they are now, and the door ends with the connection, a block, or a new name of either", async () => {
  const s = service(), ada = await known(s, "ada", 1), bob = await known(s, "bob", 2), day = 7 * DAY;
  assert.equal(await doorOf(bob, "ada", "bob"), "person");
  await ada.about("ask", "bob");
  assert.equal(await doorOf(bob, "ada", "bob"), "person", "asked isn't connected");
  await bob.about("accept", "ada");
  assert.equal(await doorOf(bob, "ada", "eve"), "handle");
  for (const [of, as] of [["Ada", "bob"], ["ada", "@bob"], ["ada", undefined], [undefined, "bob"], ["", ""], [1, 2]]) assert.equal(await doorOf(bob, of, as), "bad", `${of} ${as}`);
  const own = id();
  await bob.phone.ask("POST", "/v1/doors", { door: own });
  assert.equal(await doorOf(bob, "eve", "bob"), "person");
  assert.equal((await bob.phone.ask("POST", "/v1/doors/talk", { door: own, say: [], have: [], wait: 0 })).status, 200, "what is refused changes nothing");
  const ends = async (does) => {
    const door = await doorOf(bob, "ada", (await bob.people()).handle), talk = () => bob.phone.ask("POST", "/v1/doors/talk", { door, say: [], have: [], wait: 0 });
    assert.equal((await talk()).status, 200);
    await does();
    assert.equal((await talk()).code, "door");
    assert.deepEqual(s.db.all().doors, []);
  };
  s.now += day;
  await ends(() => picks(bob, "bobby"));
  await ends(() => bob.about("end", "ada")); await connect(ada, { ...bob, handle: "bobby" });
  await ends(() => ada.about("end", "bobby")); await connect(ada, { ...bob, handle: "bobby" });
  await ends(() => ada.about("block", "bobby")); await ada.about("ask", "bobby"); await bob.about("accept", "ada");
  const door = await doorOf(bob, "ada", "bobby");
  await picks(ada, "ada-l");
  assert.equal((await bob.phone.ask("POST", "/v1/doors/talk", { door, say: [], have: [], wait: 0 })).code, "door");
});

test("the whole way: a guest's number, typed on the owner's computer for that guest, brings the codes, and for nobody else it is any use", async () => {
  const s = service(), ada = await known(s, "ada", 1), bob = await known(s, "bob", 2), app = s.webApp(), guest = { of: "ada", as: "bob" }, shows = [];
  await connect(ada, bob);
  await app.signIn({ id: 2, login: "bob-there" });
  const door = app.account.door({ name: "Bob's iPad", guest, onNumber: (n) => shows.push(n) }), done = door.stand();
  await s.time.sleep(1000);
  const code = `https://app.example.invalid/#c=1.${"a".repeat(22)}.${"x".repeat(43)}`, never = () => assert.fail("nobody should be let in");
  await assert.rejects(ada.computer.opener().letIn(shows[0], never), (e) => e.code === "none", "as if it were one's own phone's");
  await assert.rejects(bob.computer.opener().letIn(shows[0], never), (e) => e.code === "none");
  const [{ id: which }] = (await ada.people()).people;
  const got = await ada.computer.opener({ guest }).letIn(shows[0], async (about, more) => { assert.deepEqual([about.name, about.guest], ["Bob's iPad", { id: which, as: "bob" }]); more({ codes: [code] }); });
  assert.deepEqual(got, { name: "Bob's iPad", got: 1, guest: { id: which, as: "bob" } });
  assert.deepEqual((await done).codes, [code.slice(28)]);
});

test("the service from before goes on beside the new tables, and what it does leaves them right", async () => {
  // Its statements, as they were. They name their columns, so that new ones don't matter.
  const s = service(), day = Math.floor(s.now / DAY), ada = await known(s, "ada", 1), bob = await known(s, "bob", 2);
  await connect(ada, bob);
  s.db.rows("INSERT INTO people (id, by, who, name, ticket, since, last) VALUES ('x', 'github', '1', 'ada-new', 't', ?, ?) ON CONFLICT (by, who) DO UPDATE SET name = excluded.name, last = excluded.last", day, day);
  assert.deepEqual([(await ada.people()).handle, names((await ada.people()).people)], ["ada", ["bob"]]);
  await doorOf(bob, "ada", "bob");
  s.db.rows("DELETE FROM people WHERE id = (SELECT id FROM people WHERE handle = 'ada')");
  assert.deepEqual([(await bob.people()).people, s.db.all().doors, s.db.all().connected], [[], [], []]);
});

// ---------- on the account's page ----------

test("on the page: a name, a request, a yes, an end and a block, all without a script", async () => {
  const s = service(), a = s.browser(), b = s.browser();
  const first = await a.signIn("/", { id: 1, login: "ada-there" });
  assert.match(first.text, /Signed in with GitHub as <b>ada-there<\/b>.*<a href="\/name">Pick a user name<\/a>/);
  assert.match(first.text, /both of you need a user name/);
  assert.equal((await a.open("/name")).title, "Pick a user name");
  const bad = await a.press("/name", { handle: "<a b>", to: "/account" });
  assert.deepEqual([bad.status, bad.text.includes('value="&lt;a b&gt;"'), bad.text.includes('aria-invalid="true"')], [400, true, true]);
  assert.deepEqual([(await a.press("/name", { handle: "Admin" })).status, (await a.press("/people/ask", { name: "bob" })).status], [409, 409]);
  const page = await a.press("/name", { handle: "@Ada", to: "https://elsewhere.example.invalid" });
  assert.deepEqual([page.title, a.at], ["Your account", "/account"]);
  assert.match(page.text, /<b class="handle">@ada<\/b>.*Signed in with GitHub as ada-there\./s);
  assert.match((await a.open("/name")).text, /You can change it again on November 24, 2026\./);
  assert.equal((await a.press("/name", { handle: "ada-l" })).status, 409);
  await b.signIn("/", { id: 2, login: "bob-there" });
  await b.press("/name", { handle: "bob" });
  assert.match((await a.press("/people/ask", { name: "Bob" })).text, /You asked<\/h3>.*@bob/s);
  assert.match((await b.open("/account")).text, /They ask to connect<\/h3>.*@ada.*Accept/s);
  const [, mail] = /<a class="btn" href="(mailto:[^"]+)" aria-label="Report @ada">Report<\/a>/.exec((await b.open("/account")).text), link = new URL(mail.replaceAll("&amp;", "&"));
  assert.deepEqual([link.pathname, link.searchParams.get("subject"), link.searchParams.get("body").split("\r\n").slice(0, 2)], ["help@example.invalid", "Report: @ada", ["I want to report @ada.", "My user name: @bob"]]);
  s.env.CONTACT = ""; // whoever runs a service of their own and gives no address
  assert.doesNotMatch((await b.open("/account")).text, /mailto|Report/);
  assert.match((await b.press("/people/accept", { name: "ada" })).text, /Connected<\/h3>.*@ada/s);
  assert.match((await b.press("/people/block", { name: "ada" })).text, /Blocked<\/h3>.*@ada/s);
  assert.doesNotMatch((await a.open("/account")).text, /@bob/);
  const [, which] = /name="id" value="([A-Za-z0-9_-]{22})"/.exec((await b.open("/account")).text);
  assert.doesNotMatch((await b.press("/people/unblock", { id: which })).text, /@ada/);
  for (const [name, words] of [["x", "3 to 20 letters"], ["ada", "That’s you"]]) assert.ok((await a.press("/people/ask", { name })).text.includes(words));
  for (const what of ["accept", "block", "end", "decline"]) assert.equal((await a.press(`/people/${what}`, { name: "x" })).title, "Your account");
  const out = s.browser();
  for (const path of ["/name", "/people/ask"]) assert.equal((await out.press(path, { handle: "eve", name: "ada" })).title, "Sign in");
  assert.equal((await out.open("/name")).title, "Sign in");
  assert.equal((await a.ask("POST", "/people/ask", { form: { name: "bob" }, headers: { origin: "https://elsewhere.example.invalid" } })).status, 403);
});
