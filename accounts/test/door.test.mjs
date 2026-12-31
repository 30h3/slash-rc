// The door as the service keeps it: who stands at which one, who comes to it, and what is passed on, for ten minutes. test/door.test.mjs has what the two ends
// make of it, also when a service lies.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { getsIn, letsIn } from "../../test/support/door-paper.mjs";
import { DAY, ORIGIN, household, service } from "./support.mjs";

const id = () => crypto.randomBytes(16).toString("base64url"), SEC = 1000;
const code = (n) => `https://app.example.invalid/#c=1.${String(n).repeat(22)}.${"x".repeat(43)}`;
const first = (word) => word.padEnd(44, "_"); // what a device says first has this length
const atDoors = (s) => s.db.rows("SELECT visits FROM doors").map((row) => Object.values(JSON.parse(row.visits)));
const counts = (s) => { const visits = atDoors(s).flat(); return { doors: atDoors(s).length, visits: visits.length, said: visits.reduce((n, one) => n + one.visit.length + one.door.length, 0) }; };
const NOTHING = { doors: 0, visits: 0, said: 0 }, NO_NEWS = { said: [], gone: [], full: [] };

// The web app as a phone that waits. shows: the number on its screen.
async function waiting(s, app = s.webApp()) {
  if (!app.account.who) await app.signIn();
  const phone = { app, shows: null, ins: [], tried: [], door: null, done: null };
  phone.door = app.account.door({ name: "iPad", onNumber: (n) => { phone.shows = n; }, onIn: (one) => phone.ins.push(one), onTried: (n) => phone.tried.push(n) });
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
  assert.deepEqual(await computer.opener().letIn(p.shows, async ({ name }, more) => { assert.equal(name, "iPad"); more({ codes: [code(1)] }); }), { name: "iPad", got: 1 });
  assert.deepEqual(await p.done, { from: "studio", codes: [code(1).slice(28)], missing: [], whole: true });
  assert.ok(s.time.now - typed <= 4 * SEC, `${s.time.now - typed} ms`);
  assert.deepEqual((await computer.ask("look")).json.doors, [], "nobody comes to that door any more");
  s.now += 61;
  await s.clears();
  assert.deepEqual(counts(s), NOTHING, "and a minute later nothing is left of it");

  // Devices behind one address have 11 requests in 10 seconds between them. From the first tap to the last word these are both devices'.
  const all = s.said.slice(before).map((one) => `${one.method} ${one.path.split("?")[0]}`);
  assert.deepEqual(all.slice(0, 4), ["GET /in/github", "GET /in/github/back", "POST /v1/signin", "POST /v1/doors"]);
  assert.ok(all.length - 1 <= 12, all.join());
  const after = [...app.asked, ...computer.asked].filter((one) => one.at >= typed).map((one) => one.path).sort();
  assert.ok(after.length <= 7, `${after.length} once the number is typed: ${after}`);
});

test("another phone lets it in as well, by its own sign-in", async () => {
  const s = service(), first = s.webApp();
  await first.signIn();
  const p = await waiting(s);
  assert.deepEqual(await first.account.opener({ from: "iPhone" }).letIn(p.shows, async (_, more) => more({ codes: [code(1), code(2)], missing: ["attic"] })), { name: "iPad", got: 2 });
  assert.deepEqual(await p.done, { from: "iPhone", codes: [code(1).slice(28), code(2).slice(28)], missing: ["attic"], whole: true });
  await s.time.sleep(SEC); // it leaves the door by itself, and nobody waits for that
  await assert.rejects(first.account.opener({ from: "iPhone" }).letIn("123456", () => {}), (e) => e.code === "none" && e.message.startsWith("No phone is waiting in octocat's account."));
});

// The iPhone app, written from docs/cloud/protocol.md alone. lost(n): whether its nth request gets there and no answer comes back.
const written = (s, app, lost = () => false) => {
  let n = 0;
  return { host: new URL(ORIGIN).host, sleep: s.time.sleep, post: async (path, body) => {
    const res = await app.ask("POST", `/v1/${path}`, body);
    assert.ok(res.status < 300, `${path}: ${res.status} ${res.text}`);
    return lost(++n) ? null : res.status === 204 ? {} : res.json;
  } };
};

test("an app that is written from the paper alone gets in and lets in, also if every other answer is lost", async () => {
  const s = service(), { phone, computer } = await household(s), shown = [], odd = (n) => n % 2 === 1, behind = [code(1).slice(28), code(2).slice(28)];
  const waits = getsIn({ ...written(s, phone, odd), name: "Ada's iPhone\n", show: (n) => shown.push(n) });
  await s.time.sleep(2 * SEC);
  assert.deepEqual(await computer.opener().letIn(shown[0], async (_, more) => more({ codes: [code(1)], missing: ["attic"] })), { name: "Ada's iPhone", got: 1 });
  assert.deepEqual(await waits, { from: "studio", codes: behind.slice(0, 1), missing: ["attic"] });

  const p = await waiting(s);
  assert.deepEqual(await letsIn({ ...written(s, phone, odd), from: "Ada's iPhone", number: p.shows, codes: behind, missing: [] }), { name: "iPad", got: 2 });
  assert.deepEqual(await p.done, { from: "Ada's iPhone", codes: behind, missing: [], whole: true });
});

test("a phone that is asleep has lost nothing when it wakes up, as the paper has it", async () => {
  const s = service(), { phone, computer } = await household(s), app = written(s, phone), x = computer.opener(), shown = [], sleeps = [];
  let wakes = null; // what iOS does: the request that waits breaks off, and nothing else goes out until somebody opens the app again
  const post = async (path, body) => { const answer = await app.post(path, body); if (!wakes) return answer; await wakes; return null; };
  const waits = getsIn({ ...app, post, name: "Ada's iPhone", show: (n) => shown.push(n) }), falls = () => { wakes = new Promise((done) => sleeps.push(() => { wakes = null; done(); })); };
  await s.time.sleep(SEC);
  falls();
  const at = s.time.now;
  await assert.rejects(x.letIn(shown[0], () => assert.fail("nobody should be let in")), { code: "silent" });
  assert.equal(s.time.now - at, 25 * SEC);
  s.now += 300;
  sleeps.shift()();
  assert.deepEqual(await x.letIn(shown[0], async (_, more) => {
    falls(); // right when it is let in
    more({ codes: [code(1)] });
    s.time.sleep(12 * SEC).then(sleeps.shift());
  }), { name: "Ada's iPhone", got: 1 }, "by the same number, and what was said meanwhile was there");
  assert.deepEqual(await waits, { from: "studio", codes: [code(1).slice(28)], missing: [] });
});

test("a wrong number: nobody is in, and the phone still waits", async () => {
  const s = service(), { computer } = await household(s), p = await waiting(s), x = computer.opener(), wrong = p.shows === "123456" ? "123457" : "123456";
  await assert.rejects(x.letIn(wrong, () => assert.fail("nobody should be let in")), { code: "wrong" });
  assert.equal(p.ins.length, 0);
  await x.letIn(p.shows, async (_, more) => more({ codes: [code(1)] }));
  assert.equal((await p.done).from, "studio");
});

test("each side hears what the other one said, as soon as it is said, and only what it doesn't have yet", async () => {
  const s = service(), { phone, computer } = await household(s), other = s.phone(), door = await stands(phone), [one, two] = [id(), id()];
  await other.signIn();
  assert.deepEqual((await computer.ask("look")).json, { doors: [door], handle: null, guests: [] });
  assert.deepEqual((await other.ask("POST", "/v1/look")).json, { doors: [door], handle: null, guests: [] });
  assert.deepEqual((await phone.ask("POST", "/v1/look")).json, { doors: [], handle: null, guests: [] }, "not its own");

  const hears = talks(phone, door, { wait: 25 }), at = s.time.now;
  await s.time.sleep(3 * SEC);
  assert.deepEqual((await computer.visits({ say: [[door, one, 0, first("one")]], have: [[door, one, 0]], wait: 0 })).json, NO_NEWS);
  assert.deepEqual((await hears).json, { said: [[one, first("one")]] });
  assert.ok(s.time.now - at < 4 * SEC, "at once");
  assert.deepEqual((await goes(other, { say: [[door, two, 0, first("uno")], [door, two, 1, "due"]], have: [[door, two, 0]] })).json, NO_NEWS);
  assert.deepEqual((await talks(phone, door)).json.said, [[one, first("one")], [two, first("uno")], [two, "due"]], "in the order in which it was said");
  assert.deepEqual((await talks(phone, door, { have: [[one, 1], [two, 1]] })).json, { said: [[two, "due"]] });

  assert.deepEqual((await talks(phone, door, { say: [[one, 0, "eins"], [two, 0, "zwei"]], have: [[one, 1], [two, 2]] })).json, { said: [] });
  assert.deepEqual((await computer.visits({ say: [], have: [[door, one, 0]], wait: 25 })).json, { ...NO_NEWS, said: [[one, "eins"]] });
  const both = (await goes(other, { have: [[door, two, 0], [door, one, 0]] })).json;
  assert.deepEqual(both.said, [[two, "zwei"]], "nobody hears what is said to somebody else");

  // What the phone says last is there for a minute, for the one that it is for, and nobody comes to that door any more.
  assert.equal((await phone.ask("POST", "/v1/doors/leave", { door, say: [[one, 1, "bye"]] })).status, 204);
  assert.deepEqual((await computer.visits({ say: [], have: [[door, one, 1]], wait: 25 })).json, { ...NO_NEWS, said: [[one, "bye"]] });
  assert.deepEqual((await computer.visits({ say: [], have: [[door, one, 2]], wait: 25 })).json, { ...NO_NEWS, gone: [one] });
  assert.deepEqual([(await computer.ask("look")).json.doors, (await talks(phone, door)).code], [[], "door"]);
  assert.deepEqual((await goes(other, { say: [[door, id(), 0, first("late")], [door, two, 2, "late"]], have: [[door, two, 1]] })).json, { ...NO_NEWS, gone: [two] });
  assert.equal(counts(s).said, 6);
  s.now += 61;
  assert.deepEqual((await computer.visits({ say: [], have: [[door, one, 1]], wait: 0 })).json, { ...NO_NEWS, gone: [one] });
});

test("what is said twice counts once, and what comes too early not at all, so an answer that got lost can be asked for again", async () => {
  const s = service(), { phone, computer } = await household(s), door = id(), visit = id(), said = () => atDoors(s).flat().map((one) => [one.visit, one.door]);
  s.db.lost = true;
  assert.equal((await phone.ask("POST", "/v1/doors", { door })).code, "later");
  s.db.lost = false;
  await stands(phone, door);
  assert.equal(counts(s).doors, 1);
  for (const lost of [true, false]) {
    s.db.lost = lost;
    await computer.visits({ say: [[door, visit, 0, first("one")]], have: [[door, visit, 0]], wait: 0 });
  }
  await computer.visits({ say: [[door, visit, 0, first("another")], [door, visit, 2, "early"]], have: [], wait: 0 });
  assert.deepEqual(said(), [[[first("one")], []]]);
  await talks(phone, door, { say: [[visit, 0, "uno"]] });
  await talks(phone, door, { say: [[visit, 0, "otro"], [visit, 1, "due"]] });
  assert.deepEqual(said(), [[[first("one")], ["uno", "due"]]]);
  const app = s.webApp(), p = await waiting(s, app);
  for (const lost of ["answer", "way"]) { app.lost = lost; p.door.wake(); await s.time.sleep(4 * SEC); }
  app.lost = "answer"; // the one in which the phone answers
  await computer.opener().letIn(p.shows, async (_, more) => { app.lost = "answer"; more({ codes: [code(1)] }); });
  assert.deepEqual((await p.done).codes, [code(1).slice(28)]);
});

test("only somebody in the same account comes to a door, and only whoever waits there hears and leaves it", async () => {
  const s = service(), { phone, computer } = await household(s), them = await household(s, { id: 7, login: "somebody" }), door = await stands(phone), visit = id();
  assert.deepEqual([(await them.computer.ask("look")).json.doors, (await them.phone.ask("POST", "/v1/look")).json.doors], [[], []]);
  const one = { say: [[door, visit, 0, first("x")]], have: [[door, visit, 0]], wait: 0 }, none = async () => assert.deepEqual(counts(s), { doors: 1, visits: 0, said: 0 });
  for (const comes of [() => them.computer.visits(one), () => goes(them.phone, one), () => goes(phone, one)]) { assert.deepEqual((await comes()).json, { ...NO_NEWS, gone: [visit] }, "also not whoever waits there"); await none(); }

  await computer.visits(one);
  const second = s.phone();
  await second.signIn({ id: 583231, login: "octocat" });
  for (const [stranger, hears] of [[them.phone, "gone"], [second, "full"]]) {
    assert.equal((await talks(stranger, door)).code, "door");
    for (const say of [undefined, [[visit, 0, "x"]]]) assert.equal((await stranger.ask("POST", "/v1/doors/leave", { door, say })).status, 204);
    assert.deepEqual((await goes(stranger, { say: [[door, visit, 1, "in-the-name-of-another"]], have: [[door, visit, 0]] })).json, { ...NO_NEWS, [hears]: [visit] });
    assert.equal((await stranger.ask("POST", "/v1/doors", { door })).code, "door", "nor can they stand there");
  }
  assert.deepEqual(counts(s), { doors: 1, visits: 1, said: 1 });
  assert.equal((await phone.ask("POST", "/v1/doors/leave", { door })).status, 204);
  assert.deepEqual(counts(s), NOTHING);
  assert.equal((await talks(phone, door)).code, "door");
});

test("three doors for an account, three visits for a door, eight messages for each side: the table can't get any fuller", async () => {
  const s = service(), { computer } = await household(s), them = await household(s, { id: 7, login: "somebody" }), phones = [];
  const theirs = await stands(them.phone);
  s.github.person = { id: 583231, login: "octocat" };
  for (let n = 0; n < 5; n++) { const one = s.phone(); await one.signIn(); phones.push([one, await stands(one)]); await s.time.sleep(SEC); }
  assert.deepEqual((await computer.ask("look")).json.doors, phones.slice(2).map(([, door]) => door).reverse(), "the newest stay");
  for (const [one, door] of phones.slice(0, 2)) assert.equal((await talks(one, door)).code, "door");
  assert.equal((await them.computer.ask("look")).json.doors[0], theirs, "nobody else's is touched");

  const long = "x".repeat(4096);
  for (const [phone, door] of phones.slice(2)) {
    const visits = Array.from({ length: 5 }, id), comes = (some) => computer.visits({ say: some.map((visit) => [door, visit, 0, first("x")]), have: some.map((visit) => [door, visit, 0]), wait: 0 });
    assert.deepEqual((await comes(visits.slice(0, 3))).json, NO_NEWS);
    assert.deepEqual((await comes(visits.slice(3))).json, { ...NO_NEWS, full: visits.slice(3) }, "a fourth hears that there is no room");
    for (const visit of visits.slice(0, 3)) {
      for (let n = 0; n < 8; n++) { if (n) await computer.visits({ say: [[door, visit, n, long]], have: [], wait: 0 }); await talks(phone, door, { say: [[visit, n, long]] }); }
      assert.equal((await computer.visits({ say: [[door, visit, 8, "x"]], have: [], wait: 0 })).code, "bad");
      assert.equal((await talks(phone, door, { say: [[visit, 8, "x"]] })).code, "bad");
    }
  }
  assert.deepEqual(counts(s), { doors: 4, visits: 9, said: 144 });
  // One that has been left counts for none of the three, and takes nobody's place.
  const [last, door] = phones[4], [visit] = Object.keys(JSON.parse(s.db.rows("SELECT visits FROM doors WHERE id = ?", door)[0].visits)), one = s.phone();
  await last.ask("POST", "/v1/doors/leave", { door, say: [[visit, 8, "x"].with(1, 7)] });
  await one.signIn();
  await stands(one);
  assert.deepEqual([(await computer.ask("look")).json.doors.length, counts(s).doors], [3, 5]);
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
  await computer.visits({ say: [[door, visit, 0, first("one")]], have: [], wait: 0 });
  s.now = begun + 599;
  assert.equal((await talks(phone, door)).status, 200);
  await stands(phone, door); // saying it again makes it no longer
  const [waits, hears] = [talks(phone, door, { have: [[visit, 1]], wait: 25 }), computer.visits({ say: [], have: [[door, visit, 0]], wait: 25 })];
  assert.equal((await waits).code, "door");
  assert.deepEqual((await hears).json, { ...NO_NEWS, gone: [visit] });
  assert.ok(s.now <= begun + 601);
  assert.deepEqual((await computer.ask("look")).json.doors, []);
  const late = id();
  assert.deepEqual((await computer.visits({ say: [[door, late, 0, first("x")], [door, visit, 1, "x"]], have: [[door, late, 0]], wait: 0 })).json.gone, [late]);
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
  await computer.visits({ say: [[door, visit, 0, first("one")]], have: [], wait: 0 });
  const waits = computer.visits({ say: [], have: [[door, visit, 0]], wait: 25 });
  await s.time.sleep(2 * SEC);
  await b.press("/computers/remove", { key: computer.key });
  await talks(phone, door, { say: [[visit, 0, "what-it-would-have-heard"]] });
  assert.equal((await waits).code, "computer");
  assert.deepEqual([(await computer.ask("look")).code, (await computer.visits({ say: [[door, id(), 0, first("x")]], have: [], wait: 0 })).code], ["computer", "computer"], "a computer that is in no account");
  assert.equal(counts(s).visits, 1);
});

test("a computer signs all that it says on a visit, and nobody can say it in its place", async () => {
  const s = service(), { phone, computer } = await household(s), door = await stands(phone), visit = id(), said = { say: [[door, visit, 0, first("one")]], have: [[door, visit, 0]], wait: 0 };
  for (const [why, as] of Object.entries({
    "another text": { say: [[door, visit, 0, first("two")]] }, "another visit": { say: [[door, id(), 0, first("one")]] }, "nothing": { say: [] }, "another have": { have: [] }, "another wait": { wait: 1 },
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
  for (const text of ["x", "x".repeat(43), "x".repeat(45), "x".repeat(4096)]) assert.equal((await computer.visits({ say: [[door, visit, 0, text]], have: [], wait: 0 })).code, "bad", "nobody comes without a first message as it should be");
  const texts = ["", "x".repeat(4097), "with spaces", "ä", "+/", 5, null, ["x"], undefined], ns = [-1, 0.5, 8, "0", null, undefined, 1e99, true];
  const says = [...texts.map((text) => [visit, 0, text]), ...ns.map((n) => [visit, n, "x"]), ["short", 0, "x"], [visit, 0], [visit, 0, "x", "x"], "text", null, []];
  for (const one of says) {
    assert.equal((await talks(phone, door, { say: [one] })).code, "bad", JSON.stringify(one)?.slice(0, 60));
    assert.equal((await goes(phone, { say: [Array.isArray(one) ? [door, ...one] : one] })).code, "bad", JSON.stringify(one)?.slice(0, 60));
  }
  for (const more of [{ say: null }, { say: {} }, { have: "x" }, { have: [[visit]] }, { have: [[visit, 9]] }, { have: [[visit, -1]] }, { have: [["x", 0]] }, { wait: 26 }, { wait: -1 }, { wait: 1.5 }, { wait: "5" }, { wait: null }, { say: Array(4).fill([visit, 0, "x"]) }, { have: Array(4).fill([visit, 0]) }]) {
    assert.equal((await talks(phone, door, more)).code, "bad", JSON.stringify(more).slice(0, 60));
    if (more.say !== undefined) assert.equal((await phone.ask("POST", "/v1/doors/leave", { door, say: more.say })).code, "bad");
    const theirs = Object.fromEntries(Object.entries(more).map(([key, list]) => [key, Array.isArray(list) ? list.map((one) => [door, ...one]) : list]));
    assert.equal((await goes(phone, theirs)).code, "bad", JSON.stringify(theirs).slice(0, 60));
    assert.equal((await computer.visits({ say: [], have: [], wait: 0, ...theirs })).code, "bad");
  }
  assert.equal((await goes(phone, { have: [[visit, 0]] })).code, "bad", "without the door");
  const long = "x".repeat(4096);
  assert.equal((await talks(phone, door, { say: [[visit, 0, long], [visit, 1, long]] })).code, "size");
  assert.equal((await goes(phone, { say: [[door, visit, 1, long], [door, visit, 2, long]] })).code, "size");
  assert.equal((await talks(phone, door, { say: [[visit, 0, long]] })).status, 200);
  assert.deepEqual(counts(s), { doors: 1, visits: 0, said: 0 }, "a message for a visit that isn't there is none");
});

test("a request waits for as long as it says, 25 seconds at most, and asks the database at most 45 times", async () => {
  const s = service(), { phone, computer } = await household(s), door = await stands(phone), visit = id();
  await computer.visits({ say: [[door, visit, 0, first("one")]], have: [], wait: 0 });
  for (const wait of [0, 1, 10, 25]) for (const [ask, nothing] of [[() => talks(phone, door, { have: [[visit, 1]], wait }), { said: [] }], [() => computer.visits({ say: [], have: [[door, visit, 0]], wait }), NO_NEWS]]) {
    const [at, batches] = [s.time.now, s.db.batches];
    assert.deepEqual((await ask()).json, nothing);
    assert.equal(s.time.now - at, wait * SEC);
    const n = s.db.batches - batches;
    assert.ok(n <= 28 && n > wait / 2, `${n} for ${wait} s`);
  }
  const at = s.time.now;
  assert.deepEqual((await computer.visits({ say: [], have: [], wait: 25 })).json, NO_NEWS);
  assert.equal(s.time.now, at, "without a visit there is nothing to wait for");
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

test("whoever waits asks for the door's one row and nothing else until something is new there, also at several doors", async () => {
  const s = service(), { phone, computer } = await household(s), other = s.phone(), visits = [id(), id()], asked = [];
  await other.signIn();
  const doors = [await stands(phone), await stands(other)], { batch } = s.db;
  await computer.visits({ say: doors.map((door, i) => [door, visits[i], 0, first("one")]), have: [], wait: 0 });
  s.db.batch = function (all) { asked.push(all.map((one) => one.sql)); return batch.call(this, all); };
  const plan = (sql, values) => s.db.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values).map((row) => row.detail);
  for (const [ask, there] of [[() => talks(phone, doors[0], { have: [[visits[0], 1]], wait: 25 }), 1], [() => computer.visits({ say: [], have: doors.map((door, i) => [door, visits[i], 0]), wait: 25 }), 2]]) {
    asked.length = 0;
    await ask();
    const looks = asked.slice(2, -2); // before that: who asks, and what is new. In the end: that once more
    assert.ok(looks.length >= 20, `${looks.length}`);
    for (const look of looks) assert.deepEqual(look, Array(there).fill("SELECT news FROM doors WHERE id = ? AND until > ?"));
    assert.deepEqual(plan(looks[0][0], [doors[0], 0]), ["SEARCH doors USING PRIMARY KEY (id=?)"]);
  }
  // Everything that is written at a door is seen there at once.
  const news = () => s.db.rows("SELECT news FROM doors WHERE id = ?", doors[0])[0]?.news, seen = [news()];
  for (const does of [() => computer.visits({ say: [[doors[0], id(), 0, first("x")]], have: [], wait: 0 }), () => computer.visits({ say: [[doors[0], visits[0], 1, "x"]], have: [], wait: 0 }), () => talks(phone, doors[0], { say: [[visits[0], 0, "x"]] }), () => phone.ask("POST", "/v1/doors/leave", { door: doors[0], say: [[visits[0], 1, "x"]] })]) { await does(); seen.push(news()); }
  assert.ok(seen.every((n, i) => !i || n > seen[i - 1]), seen.join());
});

test("an account has so many requests at its doors in a minute, wherever they come from, and nothing is read or written for more", async () => {
  const s = service(), { phone, computer } = await household(s), them = await household(s, { id: 7, login: "somebody" }), door = await stands(phone), keys = [];
  let left = 4;
  s.env.DOORS = { limit: async ({ key }) => { keys.push(key); return { success: left-- > 0 }; } };
  const all = [() => phone.ask("POST", "/v1/doors", { door }), () => talks(phone, door), () => computer.ask("look"), () => computer.visits({ say: [[door, id(), 0, first("x")]], have: [], wait: 0 })];
  for (const ask of all) assert.ok((await ask()).status < 300);
  const before = [JSON.stringify(s.db.all()), s.db.batches];
  for (const ask of all) assert.equal((await ask()).code, "often");
  assert.deepEqual([JSON.stringify(s.db.all()), s.db.batches - before[1]], [before[0], 4], "only who it is");
  assert.deepEqual([keys.length, new Set(keys).size, s.db.rows("SELECT id FROM people WHERE name = 'octocat'")[0].id], [8, 1, keys[0]]);
  left = 1;
  assert.equal((await them.computer.ask("look")).status, 200);
  assert.notEqual(keys.at(-1), keys[0], "somebody else's has its own");
});

test("waiting at a door is a day of use, noted once", async () => {
  const s = service(), { phone } = await household(s), door = id(), last = () => s.db.rows("SELECT signins.last AS a, people.last AS b FROM signins, people")[0];
  s.now += 3 * DAY;
  await stands(phone, door);
  assert.deepEqual(last(), { a: Math.floor(s.now / DAY), b: Math.floor(s.now / DAY) });
  const { batches } = s.db;
  await stands(phone, door);
  assert.equal(s.db.batches - batches, 2, "and nothing beside it");
});

test("somebody in the account who comes to a phone again and again can't keep others out in silence", async () => {
  const s = service(), { computer } = await household(s), thief = s.webApp(), p = await waiting(s), number = p.shows;
  await thief.signIn();
  const [door] = (await thief.account.ask("look", {})).doors, comes = () => thief.account.ask("visits", { say: [[door, id(), 0, first("A")]], have: [], wait: 0 });
  await assert.rejects(thief.account.ask("visits", { say: [[door, id(), 0, "AA"]], have: [], wait: 0 }), { code: "bad" });
  for (let n = 0; n < 3; n++) await comes();
  await assert.rejects(computer.opener().letIn(number, () => {}), { code: "full" });
  await s.time.sleep(3 * SEC);
  assert.deepEqual([p.tried, p.shows === number, /^\d{6}$/.test(p.shows)], [[1, 2, 3], false, true], "the phone has said so, and shows another number");
  assert.deepEqual(await computer.opener().letIn(p.shows, async (_, more) => more({ codes: [code(1)] })), { name: "iPad", got: 1 });
  assert.equal((await p.done).from, "studio");
});
