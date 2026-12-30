// The door as the service keeps it: who stands at which one, who comes to it, and what is passed on, for ten minutes. test/door.test.mjs has what the two ends
// make of it, also when a service lies.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { DAY, household, service } from "./support.mjs";

const id = () => crypto.randomBytes(16).toString("base64url"), SEC = 1000;
const code = (n) => `https://app.example.invalid/#c=1.${String(n).repeat(22)}.${"x".repeat(43)}`;
const counts = (s) => Object.fromEntries(["doors", "visits", "said"].map((table) => [table, s.db.rows(`SELECT count(*) AS n FROM ${table}`)[0].n]));
const NOTHING = { doors: 0, visits: 0, said: 0 };

// The web app as a phone that waits. shows: the number on its screen.
async function waiting(s, app = s.webApp()) {
  if (!app.account.who) await app.signIn();
  const phone = { app, shows: null, ins: [], door: null, done: null };
  phone.door = app.account.door({ name: "iPad", onNumber: (n) => { phone.shows = n; }, onIn: (one) => phone.ins.push(one) });
  phone.done = phone.door.stand();
  phone.done.catch(() => {}); // it is looked at later
  await s.time.sleep(SEC);
  return phone;
}
// What an app sends, as the iPhone app does it.
const stands = async (phone, door = id()) => { assert.equal((await phone.ask("POST", "/v1/doors", { door })).status, 204); return door; };
const talks = (phone, door, { say = [], have = [], wait = 0 } = {}) => phone.ask("POST", "/v1/doors/talk", { door, say, have, wait });
const goes = (phone, { say = [], have = [], wait = 0 } = {}) => phone.ask("POST", "/v1/visits", { say, have, wait });

test("the whole way: a phone signs in, its number is typed on a computer that is in, and it has the computer's code", async () => {
  const s = service(), { computer } = await household(s), app = s.webApp({ from: s.from }), before = s.said.length;
  const p = await waiting(s, app), typed = s.time.now;
  assert.deepEqual(await computer.opener().letIn(p.shows, async ({ name }, more) => { assert.equal(name, "iPad"); more({ codes: [code(1)] }); }), { name: "iPad" });
  assert.deepEqual(await p.done, { from: "studio", codes: [code(1).slice(28)], missing: [], whole: true });
  assert.ok(s.time.now - typed <= 4 * SEC, `${s.time.now - typed} ms`);
  await s.time.sleep(SEC);
  assert.deepEqual(counts(s), NOTHING, "and nothing is left of it");

  // Devices behind one address have 11 requests in 10 seconds between them. From the first tap to the last word these are both devices'.
  const all = s.said.slice(before).map((one) => `${one.method} ${one.path.split("?")[0]}`);
  assert.deepEqual(all.slice(0, 4), ["GET /in/github", "GET /in/github/back", "POST /v1/signin", "POST /v1/doors"]);
  assert.ok(all.length <= 12, all.join());
  const after = [...app.asked, ...computer.asked].filter((one) => one.at >= typed).map((one) => one.path).sort();
  assert.ok(after.length <= 7, `${after.length} once the number is typed: ${after}`);
});

test("another phone lets it in as well, by its own sign-in", async () => {
  const s = service(), first = s.webApp();
  await first.signIn();
  const p = await waiting(s);
  assert.deepEqual(await first.account.opener({ from: "iPhone" }).letIn(p.shows, async (_, more) => more({ codes: [code(1), code(2)], missing: ["attic"] })), { name: "iPad" });
  assert.deepEqual(await p.done, { from: "iPhone", codes: [code(1).slice(28), code(2).slice(28)], missing: ["attic"], whole: true });
  await s.time.sleep(SEC); // it leaves the door by itself, and nobody waits for that
  await assert.rejects(first.account.opener({ from: "iPhone" }).letIn(p.shows ?? "123456", () => {}), { code: "none" });
});

test("a wrong number: nobody is in, and the phone still waits", async () => {
  const s = service(), { computer } = await household(s), p = await waiting(s), x = computer.opener(), wrong = p.shows === "123456" ? "123457" : "123456";
  await assert.rejects(x.letIn(wrong, () => assert.fail("nobody should be let in")), { code: "wrong" });
  assert.equal(p.ins.length, 0);
  await x.letIn(p.shows, async (_, more) => more({ codes: [code(1)] }));
  assert.equal((await p.done).from, "studio");
});

test("each side hears what the other one said, as soon as it is said, and only what it doesn't have yet", async () => {
  const s = service(), { phone, computer } = await household(s), other = s.phone(), door = await stands(phone), [first, second] = [id(), id()];
  await other.signIn();
  assert.deepEqual((await computer.ask("look")).json, { doors: [door] });
  assert.deepEqual((await other.ask("POST", "/v1/look")).json, { doors: [door] });
  assert.deepEqual((await phone.ask("POST", "/v1/look")).json, { doors: [] }, "not its own");

  const hears = talks(phone, door, { wait: 25 }), at = s.time.now;
  await s.time.sleep(3 * SEC);
  assert.deepEqual((await computer.visits({ say: [[door, first, 0, "one"]], have: [[first, 0]], wait: 0 })).json, { said: [], gone: [] });
  assert.deepEqual((await hears).json, { said: [[first, "one"]], gone: [] });
  assert.ok(s.time.now - at < 4 * SEC, "at once");
  assert.deepEqual((await goes(other, { say: [[door, second, 0, "uno"], [door, second, 1, "due"]], have: [[second, 0]] })).json, { said: [], gone: [] });
  const both = (await talks(phone, door)).json.said;
  assert.deepEqual(both.filter(([visit]) => visit === second), [[second, "uno"], [second, "due"]], "in the order in which it was said");
  assert.equal(both.length, 3);
  assert.deepEqual((await talks(phone, door, { have: [[first, 1], [second, 1]] })).json, { said: [[second, "due"]], gone: [] });

  assert.deepEqual((await talks(phone, door, { say: [[first, 0, "eins"], [second, 0, "zwei"]], have: [[first, 1], [second, 2]] })).json, { said: [], gone: [] });
  assert.deepEqual((await computer.visits({ say: [], have: [[first, 0]], wait: 25 })).json, { said: [[first, "eins"]], gone: [] });
  assert.deepEqual((await goes(other, { have: [[second, 0], [first, 0]] })).json, { said: [[second, "zwei"]], gone: [first] }, "nobody hears what is said to somebody else");
});

test("what is said twice counts once, and what comes too early not at all, so an answer that got lost can be asked for again", async () => {
  const s = service(), { phone, computer } = await household(s), door = id(), visit = id(), said = () => s.db.rows("SELECT side, n, text FROM said ORDER BY side, n").map((row) => Object.values(row).join(" "));
  s.db.lost = true;
  assert.equal((await phone.ask("POST", "/v1/doors", { door })).code, "later");
  s.db.lost = false;
  await stands(phone, door);
  assert.equal(counts(s).doors, 1);
  for (const lost of [true, false]) {
    s.db.lost = lost;
    await computer.visits({ say: [[door, visit, 0, "one"]], have: [[visit, 0]], wait: 0 });
  }
  await computer.visits({ say: [[door, visit, 0, "another"], [door, visit, 2, "early"]], have: [], wait: 0 });
  assert.deepEqual(said(), ["visit 0 one"]);
  await talks(phone, door, { say: [[visit, 0, "uno"]] });
  await talks(phone, door, { say: [[visit, 0, "otro"], [visit, 1, "due"]] });
  assert.deepEqual(said(), ["door 0 uno", "door 1 due", "visit 0 one"]);
  const app = s.webApp(), p = await waiting(s, app);
  for (const lost of ["answer", "way"]) { app.lost = lost; p.door.wake(); await s.time.sleep(4 * SEC); }
  app.lost = "answer"; // the one in which the phone answers
  await computer.opener().letIn(p.shows, async (_, more) => { app.lost = "answer"; more({ codes: [code(1)] }); });
  assert.deepEqual((await p.done).codes, [code(1).slice(28)]);
});

test("only somebody in the same account comes to a door, and only whoever waits there hears and leaves it", async () => {
  const s = service(), { phone, computer } = await household(s), them = await household(s, { id: 7, login: "somebody" }), door = await stands(phone), visit = id();
  assert.deepEqual([(await them.computer.ask("look")).json.doors, (await them.phone.ask("POST", "/v1/look")).json.doors], [[], []]);
  for (const goes_ of [() => them.computer.visits({ say: [[door, visit, 0, "x"]], have: [[visit, 0]], wait: 0 }), () => goes(them.phone, { say: [[door, visit, 0, "x"]], have: [[visit, 0]] }), () => goes(phone, { say: [[door, visit, 0, "x"]], have: [[visit, 0]] })]) assert.deepEqual((await goes_()).json, { said: [], gone: [visit] }, "also not whoever waits there");
  assert.deepEqual(counts(s), { doors: 1, visits: 0, said: 0 });

  await computer.visits({ say: [[door, visit, 0, "one"]], have: [], wait: 0 });
  const second = s.phone();
  await second.signIn({ id: 583231, login: "octocat" });
  for (const stranger of [them.phone, second]) {
    assert.equal((await talks(stranger, door)).code, "door");
    assert.equal((await stranger.ask("POST", "/v1/doors/leave", { door })).status, 204);
    assert.deepEqual((await goes(stranger, { say: [[door, visit, 1, "in-the-name-of-another"]], have: [[visit, 0]] })).json, { said: [], gone: [visit] });
    assert.equal((await stranger.ask("POST", "/v1/doors", { door })).code, "door", "nor can they stand there");
  }
  assert.deepEqual(counts(s), { doors: 1, visits: 1, said: 1 });
  assert.equal((await phone.ask("POST", "/v1/doors/leave", { door })).status, 204);
  assert.deepEqual(counts(s), NOTHING);
  assert.equal((await talks(phone, door)).code, "door");
});

test("five doors for an account, eight visits for a door, eight messages for each side: the table can't get any fuller", async () => {
  const s = service(), { computer } = await household(s), them = await household(s, { id: 7, login: "somebody" }), phones = [];
  const theirs = await stands(them.phone);
  s.github.person = { id: 583231, login: "octocat" };
  for (let n = 0; n < 7; n++) { const one = s.phone(); await one.signIn(); phones.push([one, await stands(one)]); await s.time.sleep(SEC); }
  assert.deepEqual((await computer.ask("look")).json.doors, phones.slice(2).map(([, door]) => door).reverse(), "the newest stay");
  for (const [one, door] of phones.slice(0, 2)) assert.equal((await talks(one, door)).code, "door");
  assert.equal((await them.computer.ask("look")).json.doors[0], theirs, "nobody else's is touched");

  const long = "x".repeat(4096);
  for (const [phone, door] of phones.slice(2)) {
    const visits = Array.from({ length: 10 }, id);
    const { gone } = (await computer.visits({ say: visits.slice(0, 8).map((visit) => [door, visit, 0, "x"]), have: visits.slice(0, 8).map((visit) => [visit, 0]), wait: 0 })).json;
    assert.deepEqual(gone, []);
    assert.deepEqual((await computer.visits({ say: visits.slice(8).map((visit) => [door, visit, 0, "x"]), have: visits.slice(8).map((visit) => [visit, 0]), wait: 0 })).json.gone, visits.slice(8), "a ninth hears that there is no room");
    for (const visit of visits.slice(0, 8)) {
      for (let n = 0; n < 8; n++) { await computer.visits({ say: [[door, visit, n, long]], have: [], wait: 0 }); await talks(phone, door, { say: [[visit, n, long]] }); }
      assert.equal((await computer.visits({ say: [[door, visit, 8, "x"]], have: [], wait: 0 })).code, "bad");
      assert.equal((await talks(phone, door, { say: [[visit, 8, "x"]] })).code, "bad");
    }
  }
  assert.deepEqual(counts(s), { doors: 6, visits: 40, said: 640 });
});

test("a phone waits at one door at a time. Whoever still asks at the earlier one hears that it waits elsewhere", async () => {
  const s = service(), { phone } = await household(s), first = await stands(phone), waits = talks(phone, first, { wait: 25 });
  await s.time.sleep(SEC);
  const second = await stands(phone);
  assert.equal((await waits).code, "elsewhere");
  assert.equal((await talks(phone, second)).status, 200);
  const both = [id(), id()];
  await Promise.all(both.map((door) => stands(phone, door).catch(() => {})));
  assert.equal(counts(s).doors, 1);

  // Two windows of one browser: the one that waited before gives its place to the other, and says so.
  const app = s.webApp(), p = await waiting(s, app), again = await waiting(s, app);
  await assert.rejects(p.done, { code: "elsewhere" });
  assert.match(again.shows, /^\d{6}$/);
});

test("a door is there for ten minutes, and all that was said at it goes with it", async () => {
  const s = service(), { phone, computer } = await household(s), door = await stands(phone), visit = id(), begun = s.now;
  await computer.visits({ say: [[door, visit, 0, "one"]], have: [], wait: 0 });
  s.now = begun + 599;
  assert.equal((await talks(phone, door)).status, 200);
  await stands(phone, door); // saying it again makes it no longer
  const [waits, hears] = [talks(phone, door, { have: [[visit, 1]], wait: 25 }), computer.visits({ say: [], have: [[visit, 0]], wait: 25 })];
  assert.equal((await waits).code, "door");
  assert.deepEqual((await hears).json, { said: [], gone: [visit] });
  assert.ok(s.now <= begun + 601);
  assert.deepEqual((await computer.ask("look")).json.doors, []);
  const late = id();
  assert.deepEqual((await computer.visits({ say: [[door, late, 0, "x"], [door, visit, 1, "x"]], have: [[late, 0]], wait: 0 })).json.gone, [late]);
  assert.equal((await phone.ask("POST", "/v1/doors", { door })).code, "door", "nobody stands at it a second time");
  assert.equal((await talks(phone, door, { say: [[visit, 0, "x"]] })).code, "door");
  assert.deepEqual(counts(s), { doors: 1, visits: 1, said: 1 }, "nothing more was written down for it");
  await s.clears();
  assert.deepEqual(counts(s), NOTHING);
});

test("a sign-in or a computer that has just ended is out at once, also while it waits, and takes its door and its visits along", async () => {
  for (const ends of ["signing out", "everywhere else", "deleting"]) {
    const s = service(), { phone, computer } = await household(s), b = s.browser(), p = await waiting(s);
    await b.signIn("/");
    const typed = computer.opener().letIn(p.shows === "123456" ? "123457" : "123456", () => {}).catch((e) => e.code); // a visit that is there
    assert.equal(await typed, "wrong");
    assert.equal(counts(s).visits, 1);
    if (ends === "signing out") await p.app.account.signOut(); else if (ends === "deleting") await b.press("/delete"); else await b.press("/signout/others");
    await assert.rejects(p.done, { code: "signin" }, ends);
    assert.deepEqual(counts(s), NOTHING, ends);
    if (ends !== "signing out") for (const path of ["/v1/look", "/v1/doors", "/v1/doors/talk", "/v1/visits"]) assert.equal((await phone.ask("POST", path, { door: id(), say: [], have: [], wait: 0 })).code, "signin", path);
  }

  const s = service(), { phone, computer } = await household(s), b = s.browser(), door = await stands(phone), visit = id();
  await b.signIn("/");
  await computer.visits({ say: [[door, visit, 0, "one"]], have: [], wait: 0 });
  const waits = computer.visits({ say: [], have: [[visit, 0]], wait: 25 });
  await s.time.sleep(2 * SEC);
  await b.press("/computers/remove", { key: computer.key });
  assert.equal((await waits).code, "computer");
  assert.deepEqual(counts(s), { doors: 1, visits: 0, said: 0 });
  assert.deepEqual([(await computer.ask("look")).code, (await computer.visits({ say: [[door, id(), 0, "x"]], have: [], wait: 0 })).code], ["computer", "computer"], "a computer that is in no account");
  assert.equal(counts(s).visits, 0);
});

test("a computer signs all that it says on a visit, and nobody can say it in its place", async () => {
  const s = service(), { phone, computer } = await household(s), door = await stands(phone), visit = id(), said = { say: [[door, visit, 0, "one"]], have: [[visit, 0]], wait: 0 };
  for (const [why, as] of Object.entries({
    "another text": { say: [[door, visit, 0, "two"]] }, "another visit": { say: [[door, id(), 0, "one"]] }, "nothing": { say: [] }, "another have": { have: [] }, "another wait": { wait: 1 },
    "somebody else's key": { key: s.computer().key }, "no proof": { proof: "A".repeat(86) },
  })) assert.equal((await computer.visits(said, { as: { ...said, ...as } })).code, "proof", why);
  assert.equal((await computer.visits(said, { signed: { what: "look" } })).code, "proof");
  assert.equal((await computer.ask("look", { signed: { what: "pass" } })).code, "proof", "what is signed for a pass is good for nothing else");
  assert.equal((await computer.ask("pass", { signed: { what: "look" } })).code, "proof");
  assert.equal((await computer.ask("look", { signed: { at: s.now - 301 } })).code, "clock");
  assert.equal(counts(s).visits, 0);
  // From the web app's page nobody is a computer, whatever they have signed.
  const body = { ...said, key: computer.key, at: s.now, proof: "A".repeat(86) };
  assert.equal((await s.api("POST", "/v1/visits", body, { origin: "https://app.example.invalid" })).code, "signin");
  assert.equal((await computer.visits(said)).status, 200);
});

test("only what is a door, a visit, a message and a number is taken", async () => {
  const s = service(), { phone, computer } = await household(s), door = await stands(phone), visit = id();
  for (const bad of [undefined, null, "", "short", `${door}x`, `${door.slice(0, 21)}+`, 5, [door], { door }]) for (const path of ["/v1/doors", "/v1/doors/talk", "/v1/doors/leave"]) assert.equal((await phone.ask("POST", path, { door: bad, say: [], have: [], wait: 0 })).code, "bad", `${path} ${JSON.stringify(bad)}`);
  const texts = ["", "x".repeat(4097), "with spaces", "ä", "+/", 5, null, ["x"], undefined], ns = [-1, 0.5, 8, "0", null, undefined, 1e99, true];
  const says = [...texts.map((text) => [visit, 0, text]), ...ns.map((n) => [visit, n, "x"]), ["short", 0, "x"], [visit, 0], [visit, 0, "x", "x"], "text", null, []];
  for (const one of says) {
    assert.equal((await talks(phone, door, { say: [one] })).code, "bad", JSON.stringify(one)?.slice(0, 60));
    assert.equal((await goes(phone, { say: [Array.isArray(one) ? [door, ...one] : one] })).code, "bad", JSON.stringify(one)?.slice(0, 60));
  }
  for (const more of [{ say: null }, { say: {} }, { have: "x" }, { have: [[visit]] }, { have: [[visit, 9]] }, { have: [[visit, -1]] }, { have: [["x", 0]] }, { wait: 26 }, { wait: -1 }, { wait: 1.5 }, { wait: "5" }, { wait: null }, { say: Array(9).fill([visit, 0, "x"]) }, { have: Array(9).fill([visit, 0]) }]) {
    assert.equal((await talks(phone, door, more)).code, "bad", JSON.stringify(more).slice(0, 60));
    if (!Array.isArray(more.say)) assert.equal((await goes(phone, more)).code, "bad", JSON.stringify(more).slice(0, 60));
    if (!Array.isArray(more.say)) assert.equal((await computer.visits({ say: [], have: [], wait: 0, ...more })).code, "bad");
  }
  const long = "x".repeat(4096);
  assert.equal((await talks(phone, door, { say: [[visit, 0, long], [visit, 1, long]] })).code, "size");
  assert.equal((await goes(phone, { say: [[door, visit, 0, long], [door, visit, 1, long]] })).code, "size");
  assert.equal((await talks(phone, door, { say: [[visit, 0, long]] })).status, 200);
  assert.deepEqual(counts(s), { doors: 1, visits: 0, said: 0 }, "a message for a visit that isn't there is none");
});

test("a request waits for as long as it says, 25 seconds at most, and asks the database at most 45 times", async () => {
  const s = service(), { phone, computer } = await household(s), door = await stands(phone), visit = id();
  await computer.visits({ say: [[door, visit, 0, "one"]], have: [], wait: 0 });
  for (const wait of [0, 1, 10, 25]) for (const ask of [() => talks(phone, door, { have: [[visit, 1]], wait }), () => computer.visits({ say: [], have: [[visit, 0]], wait })]) {
    const [at, batches] = [s.time.now, s.db.batches];
    assert.deepEqual((await ask()).json, { said: [], gone: [] });
    assert.equal(s.time.now - at, wait * SEC);
    const n = s.db.batches - batches;
    assert.ok(n <= 26 && n > wait / 2, `${n} for ${wait} s`);
  }
  // Soon after it began to wait it hears something new within half a second, and later within one and a half.
  let have = 1;
  for (const [after, most] of [[SEC, 400], [2.5 * SEC, 400], [20 * SEC, 1400]]) {
    const hears = talks(phone, door, { have: [[visit, have]], wait: 25 }), from = s.time.now;
    await s.time.sleep(after);
    await computer.visits({ say: [[door, visit, have, "more"]], have: [], wait: 0 });
    assert.deepEqual((await hears).json.said, [[visit, "more"]]);
    assert.ok(s.time.now - from - after <= most, `${s.time.now - from - after} ms`);
    have++;
  }
  // Also if the clock doesn't go on.
  const { handle } = await import("../src/accounts.mjs"), batches = s.db.batches;
  const still = await handle(new Request(`${s.env.ORIGIN}/v1/doors/talk`, { method: "POST", headers: { authorization: `Bearer ${phone.token}` }, body: JSON.stringify({ door, say: [], have: [[visit, have]], wait: 25 }) }), s.env, { now: s.time.now, clock: () => 0, sleep: async () => {} });
  assert.equal(still.status, 200);
  assert.ok(s.db.batches - batches <= 45);
});

test("waiting at a door is a day of use, noted once", async () => {
  const s = service(), { phone } = await household(s), door = id(), last = () => s.db.rows("SELECT signins.last AS a, people.last AS b FROM signins, people")[0];
  s.now += 3 * DAY;
  await stands(phone, door);
  assert.deepEqual(last(), { a: Math.floor(s.now / DAY), b: Math.floor(s.now / DAY) });
  const { batches } = s.db;
  await stands(phone, door);
  assert.equal(s.db.batches - batches, 1, "and nothing beside it");
});
