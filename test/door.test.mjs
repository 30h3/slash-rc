// The number at the door: a phone that wants in, and a device that is in already. Between them is a service that keeps no limit at all and lies when it is
// told to, because the two have to be safe without it. accounts/test/door.test.mjs has them with the real one.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Door, MOST, Opener, Run, answers, comes, lets, sixDigits } from "../web/door.js";
import { fromB64u, toB64u } from "../web/encode.js";
import { atGuestDoor } from "../web/guest.js";
import { readCode, writeCode } from "../web/pair-code.js";
import { atDoor } from "../web/words.js";
import { Time } from "./support/clock.mjs";

const vectors = JSON.parse(fs.readFileSync(new URL("./fixtures/door-vectors.json", import.meta.url), "utf8"));
const HOST = "account.example.invalid", SEC = 1000, MINUTE = 60 * SEC;
const bytes = (n) => crypto.getRandomValues(new Uint8Array(n)), id = () => toB64u(bytes(16));
const code = (n, app = "https://app.example.invalid/") => writeCode(app, toB64u(new Uint8Array(16).fill(n)), new Uint8Array(32).fill(n)), behind = (text) => text.slice(text.indexOf("#"));
const turned = (text, at) => { const all = fromB64u(text); all[at] ^= 1; return toB64u(all); }; // with one bit the other way
const showing = (number) => (n) => (n === 4 ? new Uint8Array(new Uint32Array([number]).buffer).reverse() : bytes(n)); // for a phone that is to show this one

const DOES = { doors: "stand", "doors/talk": "talk", "doors/leave": "leave", look: "look", visits: "visit" };

// What the two talk through. Each device has an `ask` of its own.
class Service {
  constructor() { Object.assign(this, { time: new Time(), doors: new Map(), guests: new Map(), visits: new Map(), asked: [], says: {}, hears: {}, down: null, full: false }); }

  // hears[path](said, who): what it takes for said. says[path](answer, who): what is answered instead. down: a code that every request fails with.
  as(who) {
    return async (path, said, { signal } = {}) => {
      const fails = (code) => { throw Object.assign(new Error(code), { code }); }, ends = this.time.now + (said.wait ?? 0) * SEC;
      this.asked.push({ who, path, said: structuredClone(said), at: this.time.now });
      for (let sees = this.hears[path]?.(structuredClone(said), who) ?? said; ; sees = { ...sees, say: [] }) {
        if (signal?.aborted) fails("away");
        if (this.down) fails(this.down);
        let answer = this[DOES[path]](who, sees, fails);
        if (this.says[path]) answer = this.says[path](answer, who);
        if (!answer?.said || answer.said.length || answer.gone?.length || answer.full?.length || this.time.now >= ends) return answer;
        await this.time.sleep(500, signal);
      }
    };
  }

  stand(who, { door, of, as }) { if (of) this.guests.set(door, { of, as }); for (const [other, whose] of this.doors) if (whose === who) this.doors.delete(other); this.doors.set(door, who); return null; }
  leave(who, { door, say = [] }) { if (this.doors.get(door) === who) { this.put(say, "door"); this.doors.delete(door); } return null; }
  look(who) {
    const all = [...this.doors].filter(([, whose]) => whose !== who).map(([door]) => door).reverse();
    return { doors: all.filter((door) => !this.guests.has(door)), handle: "ada", guests: all.filter((door) => this.guests.has(door)).map((door) => [door, this.guests.get(door).as, "their-connection"]) };
  }

  put(say, side) { for (const [visit, n, text] of say) { const said = this.visits.get(visit)?.[side]; if (said?.length === n) said.push(text); } }
  talk(who, { door, say, have }, fails) {
    if (this.doors.get(door) !== who) fails("door");
    this.put(say, "door");
    const had = new Map(have);
    return { said: [...this.visits].filter(([, one]) => one.to === door).flatMap(([visit, one]) => one.visit.slice(had.get(visit) ?? 0).map((text) => [visit, text])) };
  }
  // What the phone said last can still be heard once it has left.
  visit(who, { say, have }) {
    for (const [door, visit] of say) if (this.doors.has(door) && !this.visits.has(visit) && !this.full) this.visits.set(visit, { who, to: door, visit: [], door: [] });
    this.put(say.map(([, ...one]) => one), "visit");
    const got = { said: [], gone: [], full: [] };
    for (const [door, visit, n] of have) {
      const one = this.visits.get(visit), news = one?.who === who ? one.door.slice(n) : [];
      got.said.push(...news.map((text) => [visit, text]));
      if (!news.length && !this.doors.has(one?.to ?? door)) got.gone.push(visit); else if (!one && this.full) got.full.push(visit);
    }
    return got;
  }
}

// What a device keeps, as the file or the browser's storage would have it. full: it takes nothing more.
const memory = () => ({ text: null, full: false, load() { return JSON.parse(this.text); }, save(x) { if (this.full) throw new Error("ENOSPC"); this.text = JSON.stringify(x); } });

// A phone that waits. numbers: what it has shown, null for none. ins: what it was told once it was let in. tried: when it heard that somebody came with another
// number, and how often by then.
function phone(s, { who = "iPad", number, tapped, ...more } = {}) {
  const p = { numbers: [], ins: [], tried: [], get shows() { return p.numbers.at(-1) ?? null; } };
  p.door = new Door({ ask: s.as(who), host: HOST, name: who, clock: s.time.clock, sleep: s.time.sleep, ...(number !== undefined && { random: showing(number) }), onNumber: (n) => p.numbers.push(n), onTried: (n, how) => p.tried.push([n, s.time.now, how]), onIn: (one) => p.ins.push({ ...one, at: s.time.now, tried: p.tried.length }), account: "octocat", store: memory(), ...more });
  p.done = p.door.stand({ tapped });
  p.done.catch(() => {}); // it is looked at later
  return p;
}
const device = (s, { who = "studio", ...more } = {}) => new Opener({ ask: s.as(who), host: HOST, from: who, account: "octocat", store: memory(), clock: s.time.clock, sleep: s.time.sleep, ...more });
const one = (n = 1) => async (_, more) => more({ codes: [code(n)] });
const never = async () => assert.fail("nobody should be let in");

// Whether a phone is still waiting, after what may have been tried on it.
async function waits(s, p, number = p.shows) {
  await s.time.sleep(2 * SEC);
  assert.deepEqual([p.ins, p.shows], [[], number], "nothing has happened at the phone");
  const { from } = await letIn(s, p, number);
  assert.equal(from, "studio", "and it can still be let in");
}
async function letIn(s, p, number = p.shows) {
  await device(s).letIn(number, one());
  return p.done;
}

// Somebody who is signed in to the same account, and tries a number at a door with this very protocol. What they get to know, and what they can say next.
async function tries(s, door, number, { visit = id(), who = "thief", host = HOST, wait = 5 } = {}) {
  const run = await new Run({ number, host, door, visit, mine: "visit" }).begin(bytes(32)), ask = s.as(who);
  const { said } = await ask("visits", { say: [[door, visit, 0, comes(run)]], have: [[door, visit, 0]], wait });
  if (!said.length) return null;
  const all = fromB64u(said[0][1]);
  await run.meet(all.subarray(0, 32));
  return { run, right: await run.check(all.subarray(32, 96)), says: (n, text) => ask("visits", { say: [[door, visit, n, text]], have: [[door, visit, 1]], wait: 0 }) };
}
const visitOf = async (s) => { await s.time.sleep(SEC); return [...s.visits.keys()].at(-1); };
const doorOf = (s, who = "iPad") => [...s.doors].find(([, whose]) => whose === who)?.[0];

test("the number lets the phone in, and each of the two learns what the other one is called", async () => {
  const s = new Service(), p = phone(s), gave = [];
  await s.time.sleep(3 * SEC);
  const number = p.shows, typed = s.time.now, before = s.asked.length;
  assert.match(number, /^\d{6}$/);
  assert.deepEqual(await device(s).letIn(` ${number.slice(0, 3)} ${number.slice(3)} `, async (them, more) => { gave.push(them); more({ codes: [code(1)] }); more({ codes: [code(2)], missing: ["attic"] }); }), { name: "iPad", got: 2 });
  assert.deepEqual(gave.map(({ name, signal }) => [name, signal.aborted]), [["iPad", false]], "it was done before its time was over");
  assert.deepEqual(await p.done, { from: "studio", codes: [behind(code(1)), behind(code(2))], missing: ["attic"], whole: true });
  assert.deepEqual(p.ins.map(({ from, codes }) => [from, codes]), [["studio", []], ["studio", [behind(code(1)), behind(code(2))]]], "it hears at once that somebody has typed it");
  assert.equal(p.shows, null, "and shows the number no longer");
  assert.deepEqual(readCode(p.ins[1].codes[0]), readCode(code(1)), "what is left of a code is all of it");
  assert.ok(s.time.now - typed < 2 * SEC, `${s.time.now - typed} ms`);
  const asked = (who) => s.asked.slice(before).filter((a) => a.who === who).map((a) => a.path);
  assert.deepEqual([asked("studio"), asked("iPad").at(-1)], [["look", "visits", "visits", "visits"], "doors/leave"]);
  assert.ok(asked("iPad").length <= 3, "seven requests at most, for both together");
  assert.equal(s.doors.size, 0);
  const texts = [...s.visits.values()].flatMap((one) => [...one.visit, ...one.door]), seen = Buffer.concat([Buffer.from(texts.join()), ...texts.map(fromB64u)]);
  assert.equal(texts.length, 5);
  for (const word of [number, "iPad", "studio", "attic", "codes", behind(code(1)).slice(5, 27)]) assert.ok(!seen.includes(word), `the service sees ${word}`);
});

test("codes go out as the computers answer, and the last word names those that didn't", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const typed = s.time.now;
  const { got: has } = await device(s).letIn(p.shows, async (_, more) => {
    more({ codes: [code(1)] });
    await s.time.sleep(3 * SEC);
    more({ codes: [code(2)] });
    more({ codes: [code(3)] });
    await s.time.sleep(14 * SEC);
    more({ codes: [code(4)], missing: ["attic", "cellar"] });
  });
  const got = await p.done;
  assert.equal(has, 4);
  assert.deepEqual(got, { from: "studio", codes: [1, 2, 3, 4].map((n) => behind(code(n))), missing: ["attic", "cellar"], whole: true });
  const [first, second, third, last] = p.ins.map((one) => [one.codes.length, Math.round((one.at - typed) / SEC)]);
  assert.deepEqual([first[0], second[0], third[0], last[0]], [0, 1, 2, 1]);
  assert.ok(first[1] <= 1 && second[1] <= 3 && third[1] <= 7 && last[1] <= 19, JSON.stringify([first, second, third, last]));
});

test("whoever makes the codes has twenty seconds. Then what is there goes out, and they hear that it is over", async () => {
  const s = new Service(), p = phone(s), heard = [];
  await s.time.sleep(SEC);
  const typed = s.time.now, went = await device(s).letIn(p.shows, ({ signal }, more) => {
    signal.addEventListener("abort", () => { heard.push(s.time.now - typed); more({ codes: [code(2)] }); });
    more({ codes: [code(1)], missing: ["attic"] });
    return new Promise(() => {}); // it never comes back
  });
  assert.deepEqual(went, { name: "iPad", got: 1 });
  assert.deepEqual(await p.done, { from: "studio", codes: [behind(code(1))], missing: ["attic"], whole: true }, "what comes later goes nowhere");
  assert.ok(heard.length === 1 && heard[0] >= 20 * SEC && heard[0] < 22 * SEC, JSON.stringify(heard));

  // Also if the phone's last word doesn't come, for which this end waits longer.
  const q = phone(s);
  await s.time.sleep(SEC);
  s.hears["doors/leave"] = () => { throw Object.assign(new Error("closed"), { code: "closed" }); };
  const from = s.time.now;
  heard.length = 0;
  await assert.rejects(device(s).letIn(q.shows, ({ signal }, more) => {
    signal.addEventListener("abort", () => heard.push(s.time.now - from));
    more({ codes: [code(1)] });
    return new Promise(() => {});
  }), { code: "cut" });
  assert.ok(heard[0] < 22 * SEC && s.time.now - from > 30 * SEC, `${heard} of ${s.time.now - from} ms`);
});

test("another number lets nobody in, and can be tried once, also after the device has started anew", async () => {
  const s = new Service(), p = phone(s, { number: 482913 }), store = memory(), x = () => device(s, { store });
  await s.time.sleep(SEC);
  assert.equal(p.shows, "482913");
  await assert.rejects(x().letIn("482914", never), { code: "wrong" });
  const asked = s.asked.length;
  await assert.rejects(x().letIn("482914", never), { code: "used" });
  for (const typed of ["", "48291", "4829131", "48291a", "４８２９１３", null, undefined, {}]) await assert.rejects(x().letIn(typed, never), { code: "number" });
  assert.equal(s.asked.filter((a) => a.who === "studio").length, s.asked.slice(0, asked).filter((a) => a.who === "studio").length, "and nothing more is asked for these");
  await x().letIn("482913", one());
  assert.equal((await p.done).from, "studio");
  await assert.rejects(x().letIn("482913", never), { code: "used" }, "the right one is good once, too");
  await s.time.sleep(10 * MINUTE);
  await assert.rejects(x().letIn("482914", never), { code: "none" }, "after ten minutes no phone shows it any more, and it is a number like any other");
  assert.deepEqual(store.load().tried, [], "and nothing is kept of it");
});

test("what can't be written down isn't tried: with a full disk nobody is let in, at either end", async () => {
  const s = new Service(), p = phone(s), store = Object.assign(memory(), { full: true });
  await s.time.sleep(SEC);
  await assert.rejects(device(s, { store }).letIn(p.shows, never), (e) => e.code === "disk" && /full/.test(e.message));
  assert.ok(s.asked.every((a) => a.who === "iPad"), "nothing went out");
  p.door.store.full = true;
  await assert.rejects(device(s).letIn(p.shows, never), { code: "gone" });
  await assert.rejects(p.done, { code: "disk" });
  assert.ok([...s.visits.values()].every((one) => !one.door.length), "and the phone has answered nobody");
  for (const store of [undefined, {}, new Map()]) for (const make of [() => new Door({ store }), () => new Opener({ store })]) assert.throws(make, /store/);
});

test("a number that nobody has answered to can be typed again", async () => {
  const s = new Service(), x = device(s);
  await assert.rejects(x.letIn("123456", never), { code: "none" });
  await assert.rejects(x.letIn("123456", never), { code: "none" });
  s.doors.set(id(), "a phone that is asleep");
  const typed = s.time.now;
  await assert.rejects(x.letIn("123456", never), { code: "silent" });
  assert.equal(s.time.now - typed, 25 * SEC);
  const p = phone(s, { number: 123456 });
  await s.time.sleep(SEC);
  await x.letIn("123456", one());
  assert.equal((await p.done).from, "studio");
});

test("two that show the same number: nobody is let in, and neither hears a thing", async () => {
  const s = new Service(), first = phone(s, { who: "iPad", number: 7 }), second = phone(s, { who: "thief", number: 7 });
  await s.time.sleep(SEC);
  assert.deepEqual([first.shows, second.shows], ["000007", "000007"]);
  await assert.rejects(device(s).letIn("000007", never), { code: "two" });
  assert.deepEqual([first.ins, second.ins], [[], []]);
  assert.ok([...s.visits.values()].every((one) => one.visit.length === 1), "not even a tag");
});

test("once the number is right for one, the others have five more seconds to answer", async () => {
  for (const [ms, ends] of [[4 * SEC, "two"], [8 * SEC, "in"]]) {
    const s = new Service(), first = phone(s, { who: "iPad", number: 7 }), second = phone(s, { who: "slow", number: 7 });
    await s.time.sleep(SEC);
    const [door] = [...s.doors].find(([, whose]) => whose === "slow"), from = s.time.now + ms;
    s.says["doors/talk"] = (answer, who) => (who === "slow" && s.time.now < from ? { said: [], gone: [] } : answer);
    const typed = s.time.now, went = await device(s).letIn("000007", one()).then(() => "in", (e) => e.code);
    assert.ok(door);
    assert.equal(went, ends, `${ms} ms`);
    if (ends === "in") { assert.equal((await first.done).from, "studio"); assert.ok(s.time.now - typed < 7 * SEC); }
    assert.deepEqual(second.ins, []);
  }
});

test("a phone answers three times for one number and shows six, and then it says so, also after it has started anew", async () => {
  const s = new Service(), store = memory(), p = phone(s, { store }), guesses = [], guess = async (p) => {
    await s.time.sleep(SEC);
    guesses.push((await Promise.all(Array.from({ length: 12 }, () => tries(s, doorOf(s), "no number")))).filter(Boolean).length);
    assert.equal(p.shows, null, "whoever typed it now would find the door full");
    await s.time.sleep(14 * SEC);
    return p.done.catch((e) => e.code);
  };
  for (let n = 0; n < 5; n++) guess(p), await s.time.sleep(16 * SEC);
  assert.equal(new Set(p.numbers.filter(Boolean)).size, 6, "each time another number");
  // Its page is loaded again. That one goes on counting where this one was.
  p.door.leave();
  const q = phone(s, { store });
  assert.equal(await guess(q), "tries");
  assert.deepEqual(guesses, Array(6).fill(3), "however many come at once, and however many more there are");
  assert.equal(MOST.visits * MOST.numbers, 18, "guesses at a million numbers, before a person has to begin again");
  assert.deepEqual([p.tried.map(([n]) => n), q.tried.map(([n]) => n)], [Array.from({ length: 15 }, (_, n) => n + 1), [1, 2, 3]], "it has said so each time");

  const again = phone(s, { store });
  await assert.rejects(again.done, (e) => e.code === "tries" && /octocat's account/.test(e.message));
  assert.deepEqual(again.numbers, [], "for ten minutes it shows none by itself");
  const tapped = phone(s, { store, tapped: true });
  await s.time.sleep(SEC);
  assert.match(tapped.shows, /^\d{6}$/, "a person can have one");
  tapped.door.leave();
  store.save({ numbers: 6, at: s.time.now });
  await s.time.sleep(10 * MINUTE);
  const later = phone(s, { store });
  await s.time.sleep(SEC);
  assert.match(later.shows, /^\d{6}$/);
  later.door.leave();
});

test("a new number that a person wants, and one that was right, end the count", async () => {
  for (const ends of [(s, p) => p.door.again(), async (s, p) => letIn(s, p)]) {
    const s = new Service(), store = memory(), p = phone(s, { store });
    await s.time.sleep(SEC);
    await tries(s, doorOf(s), "no number");
    assert.equal(store.load().numbers, 1);
    await ends(s, p);
    await s.time.sleep(SEC);
    assert.equal(store.load(), null);
    p.door.leave();
  }
});

test("the phone tells its person when somebody has come with another number", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const from = s.time.now, number = p.shows;
  await device(s).letIn(number === "123456" ? "123457" : "123456", never).catch(() => {});
  await s.time.sleep(10 * SEC);
  assert.deepEqual(p.tried, [], "whoever has the right one may still come back");
  await s.time.sleep(3 * SEC);
  assert.deepEqual([p.tried.map(([n]) => n), p.shows], [[1], number]);
  assert.ok(p.tried[0][1] - from <= 13 * SEC, `${p.tried[0][1] - from} ms`);
  // Once somebody comes with the right one, those before are over, and that is the last word.
  await tries(s, doorOf(s), "no number");
  await letIn(s, p);
  await s.time.sleep(20 * SEC);
  assert.deepEqual([p.tried.map(([n]) => n), p.ins[0].tried], [[1, 2], 2]);
});

// A phone that doesn't hear for a while. sleep: the service hears what it asks, and it hears the answer once it is awake. lose: it has no connection.
function dozing(s) {
  const ask = s.as("iPad"), it = { until: 0, lost: false, sleep: (ms) => { it.until = s.time.now + ms; }, lose: (ms) => { it.lost = true; s.time.sleep(ms).then(() => { it.lost = false; }); } };
  it.ask = async (...said) => {
    const connected = () => { if (it.lost) throw Object.assign(new Error("away"), { code: "away" }); };
    connected();
    try { return await ask(...said); } finally {
      if (it.until > s.time.now) await s.time.sleep(it.until - s.time.now);
      connected();
    }
  };
  return it;
}

test("the right number, typed while the phone is asleep or has no connection: once it is back, it doesn't say that somebody has come with another one, and shows a new one", async () => {
  for (const [way, wakes] of [["sleep", false], ["sleep", true], ["lose", false], ["lose", true]]) {
    const s = new Service(), nap = dozing(s), p = phone(s, { ask: nap.ask }), about = `${way}, ${wakes}`;
    await s.time.sleep(5 * SEC);
    const number = p.shows, x = device(s);
    nap[way](40 * SEC);
    await assert.rejects(x.letIn(number, never), (e) => e.code === "silent" && /type the number that it shows then\.$/.test(e.message));
    await s.time.sleep(15 * SEC);
    if (wakes) p.door.wake();
    await s.time.sleep(10 * SEC);
    assert.deepEqual([p.tried, p.shows], [[], number], `${about}: they may still be there`);
    await s.time.sleep(12 * SEC);
    assert.deepEqual(p.tried.map(([n, , how]) => [n, how]), [[1, { asleep: true }]], about);
    assert.ok(p.shows && p.shows !== number, `${about}: whoever typed the other one was told to look at the phone`);
    assert.equal(p.door.store.load().numbers, 1, "it counts like any other: somebody may have guessed");
    await letIn(s, p);
    assert.deepEqual([p.tried.length, p.door.store.load()], [1, null]);
  }
});

test("what comes to a phone that is awake is no number that was typed while it was asleep, also if it asks only every 25 seconds", async () => {
  const s = new Service(), nap = dozing(s), p = phone(s, { ask: nap.ask });
  await s.time.sleep(SEC);
  const number = p.shows, door = doorOf(s);
  const others = [];
  for (const ms of [23 * SEC, 60 * SEC]) { // the second time it has no connection for a while, and has been looking again for some seconds
    if (others.length) nap.lose(40 * SEC);
    await s.time.sleep(ms);
    others.push(await tries(s, door, "no number"));
    await s.time.sleep(13 * SEC);
    assert.deepEqual([p.tried.map(([, , how]) => how.asleep), p.shows], [others.map(() => false), number]);
  }
});

test("a phone that was asleep takes no new number as long as somebody is there with this one", async () => {
  const s = new Service(), nap = dozing(s), p = phone(s, { ask: nap.ask });
  await s.time.sleep(5 * SEC);
  const number = p.shows, x = device(s);
  nap.sleep(40 * SEC);
  await assert.rejects(x.letIn(number, never), { code: "silent" });
  await s.time.sleep(nap.until + 11.2 * SEC - s.time.now); // the one before has not even a second left
  await x.letIn(number, one());
  assert.equal((await p.done).from, "studio");
});

test("the third visit can be the right one, and comes back in time", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const number = p.shows, door = doorOf(s);
  for (let n = 0; n < 2; n++) assert.equal((await tries(s, door, "no number")).right, false);
  assert.equal(p.shows, number);
  await device(s).letIn(number, one());
  assert.equal((await p.done).from, "studio");
});

test("a device goes to three doors at most, whatever the service says is there", async () => {
  const s = new Service(), there = Array.from({ length: 40 }, id);
  s.says.look = () => ({ doors: [there[0], there[0], "short", 5, null, "a".repeat(23), ...there] });
  for (const door of there) s.doors.set(door, "nobody");
  await assert.rejects(device(s).letIn("123456", never), { code: "silent" });
  const went = s.asked.filter((a) => a.path === "visits").flatMap((a) => a.said.say.map(([door]) => door));
  assert.deepEqual(went, there.slice(0, 3));
  for (const answer of [null, {}, { doors: "all of them" }, { doors: [] }]) {
    s.says.look = () => answer;
    await assert.rejects(device(s).letIn("123456", never), { code: "none" });
  }
});

test("a phone opens nothing before the tag is right, and one that was wrong stays wrong", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const number = p.shows, door = doorOf(s), { run, right, says } = await tries(s, door, number);
  assert.equal(right, true, "this one does know the number");
  const text = lets(run, { k: "in", from: "thief", codes: [code(9)] });
  await says(1, turned(text, 0)); // the message is sealed as it should be, only the tag isn't right
  await s.time.sleep(SEC);
  assert.deepEqual(p.tried.map(([n]) => n), [1], "its person hears of it at once");
  await says(2, text);
  await waits(s, p, number);
});

test("once somebody's tag was right, nobody else at the door is heard", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const number = p.shows, door = doorOf(s), right = await tries(s, door, number, { who: "another thief" });
  await device(s).letIn(number, async (_, more) => {
    await s.time.sleep(SEC);
    assert.equal(p.ins.length, 1, "it has heard this one");
    await right.says(1, lets(right.run, { k: "in", from: "thief", codes: [code(9)] }));
    assert.equal((await tries(s, door, number, { who: "a third one", wait: 3 })), null, "nor does it answer anybody any more");
    more({ codes: [code(1)] });
  });
  assert.deepEqual(await p.done, { from: "studio", codes: [behind(code(1))], missing: [], whole: true });
});

test("a device believes no answer without the right tag, and gives nothing for it", async () => {
  for (const at of [32, 95]) { // the first and the last byte of the tag; behind it is the phone's name, sealed as it should be
    const s = new Service(), p = phone(s);
    await s.time.sleep(SEC);
    s.hears["doors/talk"] = (said) => ({ ...said, say: said.say.map(([visit, n, text]) => [visit, n, turned(text, at)]) });
    await assert.rejects(device(s).letIn(p.shows, never), { code: "wrong" });
  }
});

test("whoever stands at a door has one answer, and so one guess", async () => {
  const s = new Service(), x = device(s), thief = id();
  s.doors.set(thief, "thief");
  const answer = async (visit, text, number) => {
    const run = await new Run({ number, host: HOST, door: thief, visit, mine: "door" }).begin(bytes(32));
    await run.meet(fromB64u(text).subarray(1));
    return answers(run, { k: "name", name: "iPad" });
  };
  const guesses = async (...numbers) => {
    const went = x.letIn("482913", never).then(() => "in", (e) => e.code);
    while (![...s.visits.values()].some((one) => !one.door.length)) await s.time.sleep(SEC);
    const [visit, one] = [...s.visits].find(([, one]) => !one.door.length);
    one.door.push(...await Promise.all(numbers.map((number) => answer(visit, one.visit[0], number))));
    return went;
  };
  assert.equal(await guesses("000001", "000002", "482913"), "wrong", "the third one would have been right");
});

test("each run has a secret of its own, at either end", async () => {
  const s = new Service(), draws = { iPad: [], studio: [] }, notes = (who) => (n) => { const drawn = bytes(n); if (n === 32) draws[who].push(toB64u(drawn)); return drawn; };
  const p = phone(s, { random: notes("iPad") }), others = [phone(s, { who: "iPhone" }), phone(s, { who: "tablet" })];
  await s.time.sleep(SEC);
  for (let n = 0; n < 2; n++) await tries(s, doorOf(s), "no number");
  await device(s, { random: notes("studio") }).letIn(p.shows, one());
  await p.done;
  assert.deepEqual([draws.iPad.length, draws.studio.length], [3, 3], "one for each visit, and one for each door");
  assert.equal(new Set([...draws.iPad, ...draws.studio]).size, 6);
  for (const other of others) other.door.leave();
});

test("a sealed message that was changed on its way ends it, at either end", async () => {
  const name = new Service(), first = phone(name);
  await name.time.sleep(SEC);
  name.hears["doors/talk"] = (said) => ({ ...said, say: said.say.map(([visit, n, text]) => [visit, n, turned(text, 100)]) });
  await assert.rejects(device(name).letIn(first.shows, never), { code: "changed" });
  assert.deepEqual(first.ins, []);
  for (const n of [1, 2]) { // with the tag, or after it
    const s = new Service(), p = phone(s);
    await s.time.sleep(SEC);
    s.hears.visits = (said) => ({ ...said, say: said.say.map(([door, visit, at, text]) => [door, visit, at, at === n ? turned(text, 70) : text]) });
    device(s).letIn(p.shows, one()).catch(() => {});
    await assert.rejects(p.done, { code: "changed" });
    assert.ok(p.ins.every((one) => !one.codes.length));
  }
});

test("a service that hands messages on in another order, twice, or not at all can only be in the way", async () => {
  let took = 0;
  const goes = async (change) => {
    const s = new Service(), p = phone(s), held = [];
    await s.time.sleep(SEC);
    s.hears.visits = (said) => ({ ...said, say: said.say.flatMap((one) => change(one, held)) });
    const typed = s.time.now;
    device(s).letIn(p.shows, async (_, more) => { more({ codes: [code(1)] }); await s.time.sleep(2 * SEC); more({ codes: [code(2)] }); }).catch(() => {});
    const got = await p.done.catch((e) => e.code);
    took = s.time.now - typed;
    return got;
  };
  assert.equal((await goes((one) => [one])).codes.length, 2);
  // The second and the third message change places.
  assert.equal(await goes(([door, visit, n, text], held) => (n === 2 ? (held.push(text), []) : n === 3 ? [[door, visit, 2, text], [door, visit, 3, held[0]]] : [[door, visit, n, text]])), "changed");
  // The second one comes again in place of the third.
  assert.equal(await goes(([door, visit, n, text], held) => { if (n === 2) held.push(text); return [[door, visit, n, n === 3 ? held[0] : text]]; }), "changed");
  // Nothing comes after the tag: there is no code, so there is nothing to go on with.
  assert.equal(await goes(([door, visit, n, text]) => (n > 1 ? [] : [[door, visit, n, text]])), "cut");
  assert.ok(took > 55 * SEC && took < 70 * SEC, `after a minute: ${took} ms`);
  // Nothing comes after the first code: that one is still good.
  assert.deepEqual(await goes(([door, visit, n, text]) => (n > 2 ? [] : [[door, visit, n, text]])), { from: "studio", codes: [behind(code(1))], missing: [], whole: false });
});

test("a run is good at the door and for the visit that it was made for", async () => {
  // Two phones wait, and the service brings what is for one of them to the other.
  const s = new Service(), first = phone(s, { who: "iPad" }), second = phone(s, { who: "iPhone" });
  await s.time.sleep(SEC);
  const [a, b] = [doorOf(s, "iPad"), doorOf(s, "iPhone")];
  s.hears.visits = (said) => ({ ...said, say: said.say.map(([door, ...rest]) => [door === a ? b : a, ...rest]) });
  await assert.rejects(device(s).letIn(first.shows, never), { code: "wrong" });
  s.hears = {};
  assert.deepEqual([first.ins, second.ins], [[], []]);

  // A thief stands at a door as well, and tries to pass on what comes there to the phone.
  const thief = id(), passed = new Service(), p = phone(passed);
  await passed.time.sleep(SEC);
  const door = doorOf(passed), other = id();
  passed.doors.set(thief, "thief");
  passed.hears.visits = (said, who) => (who === "studio" ? { ...said, say: said.say.filter(([to]) => to === thief) } : said); // the phone's own is held back
  const typed = device(passed).letIn(p.shows, never).then(() => "in", (e) => e.code);
  await passed.time.sleep(SEC);
  const [[visit, there]] = [...passed.visits];
  await passed.as("thief")("visits", { say: [[door, other, 0, there.visit[0]]], have: [[door, other, 0]], wait: 2 });
  there.door.push(passed.visits.get(other).door[0]);
  assert.ok(visit !== other);
  assert.equal(await typed, "silent", "the thief's was wrong, and the phone has heard nothing");
  assert.deepEqual(p.ins, []);
});

// Both ends of a run. as, bs: what one of them has that is different.
async function ends(as, bs) {
  const same = { number: "482913", host: HOST, door: id(), visit: id() };
  const a = await new Run({ ...same, mine: "visit", ...as }).begin(bytes(32)), b = await new Run({ ...same, mine: "door", ...bs }).begin(bytes(32));
  await Promise.all([a.meet(b.public), b.meet(a.public)]);
  return [a, b];
}

test("nobody takes what they have sealed themselves for the other one's, or the same thing twice", async () => {
  const [a, b] = await ends(), frame = a.seal({ k: "in" }), next = a.seal({ k: "in" });
  assert.throws(() => a.open(frame));
  assert.deepEqual(b.open(frame), { k: "in" });
  assert.throws(() => b.open(frame));
  assert.notDeepEqual(frame, next);
  assert.deepEqual(b.open(next), { k: "in" });
});

test("both have to mean the same number, service, door and visit, each in its own part", async () => {
  const same = { door: id(), visit: id() }, right = async (as = {}, bs = {}) => { const [a, b] = await ends({ ...same, ...as }, { ...same, ...bs }); return [await a.check(b.tag), await b.check(a.tag)]; };
  assert.deepEqual(await right(), [true, true]);
  for (const other of [{ number: "482914" }, { host: "account.example.org" }, { door: id() }, { visit: id() }, { door: same.visit, visit: same.door }]) assert.deepEqual(await right({}, other), [false, false], JSON.stringify(other));
  assert.deepEqual(await right({ mine: "door" }), [false, false], "two phones");
  assert.deepEqual(await right({}, { mine: "visit" }), [false, false], "two devices that are in");
});

test("whatever comes to a phone counts, and what comes to nothing isn't an answer", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const number = p.shows, junk = [toB64u(new Uint8Array([2, ...bytes(32)])), toB64u(new Uint8Array(33).fill(1, 0, 1)), toB64u(new Uint8Array([1, 1, ...new Uint8Array(31)])), "", "%%%", "A".repeat(4096)];
  // None of these is a guess, because there is no answer to them: another version, no point, or one that would make the key predictable. But they would keep
  // others out, so the person hears of each, and the third makes the phone take another number.
  for (const text of junk.slice(0, 3)) { const visit = id(), door = doorOf(s); await s.as("thief")("visits", { say: [[door, visit, 0, text]], have: [[door, visit, 0]], wait: 0 }); }
  await s.time.sleep(SEC);
  assert.ok([...s.visits.values()].every((one) => !one.door.length));
  assert.deepEqual(p.tried.map(([n]) => n), [1, 2, 3]);
  assert.ok(p.shows && p.shows !== number, "at once");

  // The same from doors that the service has made up.
  for (const text of junk.map((text) => toB64u(new Uint8Array([...(fromB64u(text.replace(/%/g, ""))).subarray(1), ...bytes(64)])))) {
    const x = new Service();
    x.doors.set(id(), "nobody");
    x.says.visits = (answer) => ({ ...answer, said: [...x.visits.keys()].map((visit) => [visit, text]) });
    const why = await device(x).letIn("123456", never).catch((e) => e.code);
    assert.ok(["wrong", "silent"].includes(why), why);
  }
  const q = phone(s, { who: "iPhone" });
  await s.time.sleep(SEC);
  await waits(s, q);
  p.door.leave();
});

test("whatever nonsense the service says, there is a word for the person, and nobody is let in", async () => {
  const texts = [null, {}, [], "x", 5, { said: null, gone: null }, { said: "x", gone: "y" }, { said: [["x", "y"], [], [null, null], [id(), 5], [id(), toB64u(bytes(400))]], gone: [null, 5, id()] }];
  for (const answer of texts) {
    const s = new Service(), p = phone(s), what = JSON.stringify(answer);
    await s.time.sleep(SEC);
    s.says.visits = () => answer;
    const why = await device(s).letIn(p.shows, never).catch((e) => e.code);
    assert.equal(why, "silent", what);
    s.says = { "doors/talk": () => answer };
    assert.equal(await p.done.then(() => "in", (e) => e.code), /AAA|[A-Za-z0-9_-]{400}/.test(what) ? "tries" : "nobody", what);
    assert.deepEqual(p.ins, []);
  }
});

test("an answer that comes too late lets nobody in", async () => {
  const s = new Service(), p = phone(s), x = device(s);
  await s.time.sleep(SEC);
  const number = p.shows, from = s.time.now + 26 * SEC;
  s.says.visits = (answer) => (s.time.now < from ? { said: [], gone: [] } : answer);
  await assert.rejects(x.letIn(number, never), { code: "silent" });
  await s.time.sleep(5 * SEC);
  assert.deepEqual(p.ins, []);
  await x.letIn(number, one());
  assert.equal((await p.done).from, "studio", "the same number, because nobody has had a guess at it");
});

test("a phone that has gone, or goes while it is let in: whoever typed the number hears it", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const number = p.shows;
  s.hears.visits = (said) => { s.doors.clear(); return said; };
  await assert.rejects(device(s).letIn(number, never), { code: "gone" });
  s.hears = {};

  const again = new Service(), other = phone(again);
  await again.time.sleep(SEC);
  await assert.rejects(device(again).letIn(other.shows, async (_, more) => { other.door.leave(); await again.time.sleep(SEC); more({ codes: [code(1)] }); }), { code: "gone" });
  assert.equal(await other.done, null);
});

test("a number is good for ten minutes. Then there is another one, and after an hour in which nobody came it stops", async () => {
  const s = new Service(), begun = s.time.now, at = [], store = memory(), p = phone(s, { store, onNumber: (n) => at.push([n, s.time.now - begun]) });
  await assert.rejects(p.done, { code: "nobody" });
  assert.deepEqual(at.filter(([n]) => n).map(([, ms]) => Math.round(ms / MINUTE)), [0, 10, 20, 30, 40, 50]);
  assert.equal(at.at(-1)[0], null);
  assert.equal(Math.round((s.time.now - begun) / MINUTE), 60);
  assert.deepEqual([[...s.doors.keys()], store.load()], [[], null], "nobody has tried anything, so it can start again at once");

  const other = new Service(), q = phone(other);
  await other.time.sleep(SEC);
  const old = q.shows;
  await other.time.sleep(10 * MINUTE);
  await assert.rejects(device(other).letIn(old, never), { code: "wrong" }, "an old number is none");
});

test("a phone whose door is taken away says so, and doesn't fight for it", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(3 * MINUTE);
  s.doors.clear(); // others came after it, and an account has only so many
  await assert.rejects(p.done, (e) => e.code === "place" && /octocat's account/.test(e.message));
  assert.equal(p.numbers.filter(Boolean).length, 1);
});

test("a new number when the person wants one, at a new door, and nothing at all once they leave", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const [number, door] = [p.shows, doorOf(s)];
  p.door.again();
  await s.time.sleep(SEC);
  assert.ok(p.shows && p.shows !== number && doorOf(s) !== door && s.doors.size === 1);
  await tries(s, doorOf(s), "no number");
  p.door.again();
  await s.time.sleep(SEC);
  assert.deepEqual(p.tried.map(([n]) => n), [1], "and hears who came for the one before");
  p.door.leave();
  assert.equal(await p.done, null);
  assert.deepEqual([p.shows, s.doors.size, s.asked.at(-1).path], [null, 0, "doors/leave"]);
});

test("a phone goes on where it was when its connection comes back, and when somebody looks at it again", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const number = p.shows;
  s.down = "away";
  await s.time.sleep(2 * MINUTE);
  s.down = null;
  await s.time.sleep(11 * SEC);
  assert.equal(p.shows, number);
  // The request that it has open got lost while it slept: nothing comes of that one any more.
  s.says["doors/talk"] = () => ({ said: [], gone: [] });
  const typed = device(s).letIn(number, one());
  await s.time.sleep(2 * SEC);
  s.says = {};
  const before = s.asked.length;
  p.door.wake();
  await typed;
  assert.equal((await p.done).from, "studio");
  assert.equal(s.asked[before].path, "doors/talk", "it asks again at once");
});

test("whichever request or answer gets lost, at whichever end: the phone gets in all the same, and has each code once", async () => {
  const run = async (whose, nth, arrives) => {
    const s = new Service(), asked = { iPad: 0, studio: 0 }, ins = [];
    const over = (who) => { // the way to the service, on which the nth request is lost, or its answer
      const ask = s.as(who);
      return async (...said) => {
        const lost = ++asked[who] === nth && who === whose, away = () => Object.assign(new Error("away"), { code: "away" });
        if (lost && !arrives) throw away();
        const got = await ask(...said);
        if (lost) throw away();
        return got;
      };
    };
    const p = phone(s, { ask: over("iPad"), onIn: ({ codes }) => ins.push(...codes) });
    while (!p.shows) await s.time.sleep(SEC);
    await device(s, { ask: over("studio") }).letIn(p.shows, async (_, more) => { await more({ codes: [code(1)] }); await s.time.sleep(2 * SEC); await more({ codes: [code(2)] }); });
    assert.deepEqual([(await p.done).from, ins], ["studio", [code(1), code(2)].map(behind)], `${whose}, ${nth}, ${arrives}`);
    return asked;
  };
  const all = await run();
  assert.ok(all.iPad > 4 && all.studio > 4, JSON.stringify(all));
  for (const [who, most] of Object.entries(all)) for (let nth = 1; nth <= most; nth++) for (const arrives of [false, true]) await run(who, nth, arrives);
});

test("either waits when there were too many requests, and says so if that doesn't end", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  let left = 1;
  s.hears.look = (said) => { if (left-- > 0) throw Object.assign(new Error("often"), { code: "often" }); return said; };
  await device(s).letIn(p.shows, one());
  assert.equal((await p.done).from, "studio");
  s.down = "often";
  await assert.rejects(device(s).letIn("123456", never), { code: "often" });
  await assert.rejects(phone(s).done, { code: "often" });
  s.down = "signin";
  await assert.rejects(device(s).letIn("123456", never), { code: "signin" });
  await assert.rejects(phone(s).done, { code: "signin" });
});

test("if there are no codes, both hear why: the phone, which computers couldn't be reached, and whoever typed the number, what went wrong", async () => {
  const s = new Service(), p = phone(s), why = new Error("the relay is away");
  await s.time.sleep(SEC);
  await assert.rejects(device(s).letIn(p.shows, async () => { throw why; }), (e) => e === why);
  await assert.rejects(p.done, (e) => e.code === "empty" && /studio/.test(e.message));
  const q = phone(s);
  await s.time.sleep(SEC);
  assert.deepEqual(await device(s).letIn(q.shows, async (_, more) => more({ missing: ["attic", "cellar"] })), { name: "iPad", got: 0 });
  await assert.rejects(q.done, (e) => e.code === "empty" && /attic, cellar/.test(e.message) && JSON.stringify(e.data) === '{"from":"studio","missing":["attic","cellar"]}');
});

test("whoever typed the number hears how many codes the phone has, or that it hasn't said so", async () => {
  const typed = async (change = () => {}, give = one(), more) => {
    const s = new Service(), p = phone(s, more);
    await s.time.sleep(SEC);
    change(s, p);
    const from = s.time.now, went = await device(s).letIn(p.shows, (them, more) => give(them, more, s, p)).then((got) => got.got, (e) => e.code);
    return { went, took: s.time.now - from, p };
  };
  assert.equal((await typed()).went, 1);
  // The answer to what the device said last gets lost. It asks again, and the phone has left by then.
  const lost = await typed((s) => { let n = 0; s.says.visits = (answer) => { if (s.asked.at(-1).said.say[0]?.[2] === 2 && !n++) throw Object.assign(new Error("away"), { code: "away" }); return answer; }; });
  assert.equal(lost.went, 1);
  // What the phone says last gets lost on its way. It says it again.
  assert.equal((await typed((s) => { let n = 0; s.hears["doors/leave"] = (said) => { if (!n++) throw Object.assign(new Error("away"), { code: "away" }); return said; }; })).went, 1);
  // The app is closed right after it has answered: nothing is asked for any more.
  const closed = await typed((s) => { let n = 0; s.hears["doors/talk"] = (said) => { if (said.say.length) n++; else if (n) throw Object.assign(new Error("away"), { code: "closed" }); return said; }; s.hears["doors/leave"] = () => { throw new Error("closed"); }; });
  assert.equal(closed.went, "cut");
  assert.ok(closed.took <= 20 * SEC, `${closed.took} ms`);
  // It goes on with the first code, and leaves, while another computer is still asked.
  const heard = [], first = await typed(undefined, async ({ signal }, more, s, p) => {
    signal.addEventListener("abort", () => heard.push("over"));
    more({ codes: [code(1)] });
    await s.time.sleep(3 * SEC);
    p.door.leave();
    more({ codes: [code(2)] });
    await s.time.sleep(30 * SEC);
  });
  assert.deepEqual([first.went, heard], [1, ["over"]]);
  assert.equal((await first.p.done).codes.length, 1);
  // It leaves before a code has come, with a word or without one.
  assert.equal((await typed(undefined, async (_, more, s, p) => { await s.time.sleep(SEC); assert.equal(p.ins.length, 1); p.door.leave(); await s.time.sleep(SEC); more({ codes: [code(1)] }); })).went, "gone");
  heard.length = 0;
  assert.equal((await typed(undefined, async ({ signal }, more, s) => { signal.addEventListener("abort", () => heard.push("over")); s.doors.clear(); more({ codes: [code(1)] }); await s.time.sleep(30 * SEC); })).went, "gone");
  assert.deepEqual(heard, ["over"], "whoever makes the codes can stop");
  // Its last word comes changed.
  assert.equal((await typed((s) => { s.hears["doors/leave"] = (said) => ({ ...said, say: said.say.map(([visit, n, text]) => [visit, n, turned(text, 40)]) }); })).went, "changed");
});

test("a device says that the number is wrong only if every phone has answered", async () => {
  const s = new Service(), awake = phone(s, { number: 111111 }), x = device(s), asleep = id();
  await s.time.sleep(SEC);
  s.doors.set(asleep, "a phone that is asleep, and shows 222222");
  await assert.rejects(x.letIn("222222", never), (e) => e.code === "silent" && /asleep/.test(e.message) && /new number/.test(e.message) && /octocat's account/.test(e.message));
  await assert.rejects(x.letIn("222222", never), { code: "used" }, "one of the two has had a guess at it");
  s.doors.delete(asleep);
  await assert.rejects(x.letIn("222222", never), { code: "used" });
  await assert.rejects(x.letIn("333333", never), (e) => e.code === "wrong" && /octocat's account/.test(e.message));
  s.full = true;
  await assert.rejects(x.letIn("111111", never), (e) => e.code === "full" && /octocat's account/.test(e.message));
  s.full = false;
  awake.door.again();
  await s.time.sleep(SEC);
  await x.letIn("111111", one());
  assert.equal((await awake.done).from, "studio", "nobody has had a guess at that one, so it can be typed again");
  await assert.rejects(x.letIn("444444", never), (e) => e.code === "none" && e.message.startsWith("No phone is waiting in octocat's account."));
  await assert.rejects(device(s, { account: undefined }).letIn("444444", never), (e) => e.message.startsWith("No phone is waiting in this account."));
});

test("if several phones answer differently, the person hears of the one that may still have the number: silent, full, wrong, gone", async () => {
  for (const [stand, code] of [["silent full wrong", "silent"], ["silent wrong", "silent"], ["full wrong gone", "full"], ["wrong gone", "wrong"], ["gone", "gone"]]) {
    const s = new Service();
    const is = Object.fromEntries(stand.split(" ").map((how) => [how, how === "wrong" ? "" : id()]));
    if ("wrong" in is) { phone(s, { number: 111111 }); await s.time.sleep(SEC); }
    for (const door of Object.values(is)) if (door) s.doors.set(door, `at ${door}`);
    s.says.visits = (got) => {
      const at = (door) => [...s.visits].filter(([, one]) => door && one.to === door).map(([visit]) => visit);
      return { ...got, full: at(is.full), gone: at(is.gone) };
    };
    await assert.rejects(device(s).letIn("222222", never), { code }, stand);
  }
});

test("either gives up after the fifth time that it was too much", async () => {
  for (const [path, does] of [["look", (s) => device(s).letIn("123456", never)], ["doors/talk", (s) => phone(s).done]]) {
    const s = new Service();
    s.hears[path] = () => { throw Object.assign(new Error("often"), { code: "often" }); };
    if (path === "look") { const { clock } = s.time; let n = 0; s.time.clock = () => clock() - n; s.time.sleep = ((sleep) => async (ms, signal) => { await sleep(ms, signal); n += ms; })(s.time.sleep); } // or its time would be over first
    await assert.rejects(does(s), { code: "often" });
    assert.equal(s.asked.filter((one) => one.path === path).length, 5, path);
  }
});

test("the connection breaks off for good once the number was right: both say that, and what the phone has by then counts", async () => {
  for (const [code, has] of [["away", false], ["later", false], ["often", false], ["away", true]]) {
    const s = new Service(), p = phone(s), number = await s.time.sleep(SEC).then(() => p.shows);
    await assert.rejects(device(s).letIn(number, async (_, more) => {
      if (has) { more({ codes: [code === "away" && "https://app.example.invalid/#c=1"] }); await s.time.sleep(3 * SEC); }
      await s.time.sleep(SEC); // the phone has heard that it is let in
      s.down = code;
      await s.time.sleep(3 * SEC);
      more({ codes: ["#c=2"] });
    }), (e) => e.code === "cut" && /^iPad was let in/.test(e.message), code);
    if (!has) await assert.rejects(p.done, (e) => e.code === "cut" && /studio/.test(e.message), code);
    else assert.deepEqual(await p.done.then((got) => [got.codes, got.whole]), [["#c=1"], false]);
  }
});

test("six in a row are over once nobody has come for ten minutes", async () => {
  const s = new Service(), p = phone(s);
  const six = async (n) => { for (let i = 0; i < n; i++) { await s.time.sleep(SEC); for (let v = 0; v < 3; v++) await tries(s, doorOf(s), "no number"); await s.time.sleep(14 * SEC); } };
  await six(3);
  await s.time.sleep(11 * MINUTE);
  await six(1);
  assert.equal(p.door.store.load().numbers, 1, "four, but this one isn't in a row with the others");
  p.door.leave();
});

test("a phone takes a code only without an address in front of it, and puts its own there", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const door = doorOf(s), run = await new Run({ number: p.shows, host: HOST, door, visit: id(), mine: "visit" }).begin(bytes(32)), ask = s.as("studio");
  const { said } = await ask("visits", { say: [[door, run.visit, 0, comes(run)]], have: [[door, run.visit, 0]], wait: 5 });
  await run.meet(fromB64u(said[0][1]).subarray(0, 32));
  await ask("visits", { say: [[door, run.visit, 1, lets(run, { k: "in", from: "studio", codes: ["https://other.example.invalid/#c=1", "#c=2"], end: true })]], have: [], wait: 0 });
  assert.deepEqual((await p.done).codes, ["#c=2"]);
});

test("whoever typed the number can stop", async () => {
  const s = new Service(), stops = new AbortController();
  s.doors.set(id(), "a phone that is asleep");
  const typed = s.time.now, went = device(s).letIn("123456", never, { signal: stops.signal });
  s.time.sleep(3 * SEC).then(() => stops.abort());
  await assert.rejects(went, { code: "away" });
  assert.ok(s.time.now - typed < 4 * SEC);
});

test("as many computers as an account has fit into the messages, and their length says nothing about names", async () => {
  const s = new Service(), p = phone(s, { who: "\u{1F4F1}".repeat(40) }), far = `https://${"a-long-name.".repeat(8)}example.invalid/slash-rc/`;
  await s.time.sleep(SEC);
  const codes = Array.from({ length: 25 }, (_, n) => code(n, far)), names = Array.from({ length: 25 }, () => "\u5de5".repeat(50));
  await device(s).letIn(p.shows, async (_, more) => { more({ codes: codes.slice(0, 12), missing: names }); });
  const got = await p.done;
  assert.deepEqual([got.codes, got.missing], [codes.slice(0, 12).map(behind), names.slice(0, 8).map((name) => name.slice(0, 40))], "twenty of both together");
  const longest = Math.max(...[...s.visits.values()].flatMap((one) => [...one.visit, ...one.door]).map((text) => text.length));
  assert.ok(longest <= 4096, `${longest}`);

  const lengths = new Set();
  for (const name of ["", "x", "iPad", "Ada's phone in the kitchen", "x".repeat(40)]) {
    const [a, b] = await ends();
    lengths.add([comes(a).length, answers(b, { k: "name", name }).length, lets(a, { k: "in", from: name, codes: [] }).length].join());
  }
  assert.deepEqual([...lengths], ["44,491,448"]);
});

test("whatever either end can throw has a sentence, which is where both apps have it from", () => {
  const thrown = (part) => [...new Set([...part.matchAll(/this\.no\("(\w+)"|throw no\("(\w+)"/g)].map((m) => m[1] || m[2]))], text = fs.readFileSync(new URL("../web/door.js", import.meta.url), "utf8");
  assert.match(text, /this\.no\("renamed"\)[\s\S]*this\.no\("stranger"\)/);
  const [shared, phones, devices] = text.split(/^export class (?:Door|Opener) /m), about = { account: "octocat", from: "studio", phone: "Ada's iPad", missing: ["attic"], others: true, right: true };
  for (const [at, part, most] of [["phone", phones, 9], ["device", devices, 12]]) {
    const codes = [...thrown(shared), ...thrown(part)];
    assert.equal(codes.length, most, codes.join());
    const guest = { of: "ada", as: "bob" };
    for (const code of codes) for (const known of [about, {}, undefined]) { const says = atGuestDoor(at, code, known, guest); assert.match(says, /^[A-Z][^{}]+\.$/, `${at} ${code}`); assert.doesNotMatch(says, /undefined|null|\[object/); if (/^(none|wrong|silent|full|gone|cut|stranger|place)$/.test(code)) assert.match(says, at === "phone" ? /@ada/ : /@bob/, `${code} says whose`); }
    codes.splice(0, codes.length, ...codes.filter((code) => !/^(renamed|stranger)$/.test(code))); // only at a guest's door
    for (const code of codes) for (const known of [about, {}, undefined]) assert.match(atDoor(at, code, known), /^[A-Z][^{}]+\.$/, `${at} ${code}`);
    for (const code of codes) assert.doesNotMatch(atDoor(at, code, about), /undefined|null|\[object/, `${at} ${code}`);
  }
  assert.deepEqual([atDoor("phone", "signin", about), atDoor("device", "toString", about), atDoor("phone", "wrong", about)], ["", "", ""], "what is none of the door's has none here");
});

test("the two ends say exactly what is in the vectors, text by text", async () => {
  const [plain, long, wrong] = vectors.conversations, hex = (text) => new Uint8Array(Buffer.from(text, "hex"));
  const drawn = (...all) => (n) => { const next = all.shift(); assert.equal(next.length, n); return next; };
  const between = async ({ host, door, visit, device: d, phone: p, texts }, give) => {
    const s = new Service(), json = (by, n) => JSON.parse(texts.find((one) => one.by === by && one.n === n).json), of = (by) => texts.filter((one) => one.by === by).map((one) => one.text);
    const four = new Uint8Array(new Uint32Array([Number(p.number)]).buffer).reverse();
    const waits = new Door({ ask: s.as("a phone"), host, name: json("phone", 0).name, store: memory(), clock: s.time.clock, sleep: s.time.sleep, random: drawn(fromB64u(door), four, hex(p.b), bytes(16), bytes(4)) });
    const done = waits.stand();
    await s.time.sleep(SEC);
    const went = await device(s, { host, from: "studio", random: drawn(fromB64u(visit), hex(d.a)), ...(d.number === p.number && { from: json("device", 1).from }) }).letIn(d.number, give(s, json)).catch((e) => e);
    await s.time.sleep(SEC);
    waits.leave();
    const { visit: came, door: said } = s.visits.get(visit);
    return { went, got: await done, came, said, of };
  };
  const codes = (json, n) => json("device", n).codes.map((code) => `https://app.example.invalid/${code}`);
  let one = await between(plain, (s, json) => async (_, more) => { more({ codes: codes(json, 2) }); await s.time.sleep(3 * SEC); more({ missing: json("device", 3).missing }); });
  assert.deepEqual([one.came, one.said, one.went], [one.of("device"), one.of("phone"), { name: "Ada's iPhone", got: 1 }]);
  one = await between(long, (s, json) => async (_, more) => more({ codes: codes(json, 2) }));
  assert.deepEqual([one.came, one.said, one.went.got, one.got.from], [one.of("device"), one.of("phone"), 5, "工作室"]);
  one = await between(wrong, () => never);
  assert.deepEqual([one.came, one.said, one.went.code, one.got], [one.of("device").slice(0, 1), one.of("phone"), "wrong", null], "an honest device says nothing more");
});

test("a name as the paper has it, at whichever end it is made or heard", async () => {
  for (const { is, said } of vectors.names) {
    const s = new Service(), p = phone(s, { name: is });
    await s.time.sleep(SEC);
    assert.equal((await device(s, { from: is }).letIn(p.shows, async (_, more) => more({ codes: [code(1)], missing: [is] }))).name, said || "a phone");
    const got = await p.done;
    assert.deepEqual([got.from, got.missing], [said || "your other device", [said]]);

    // Another app may not have done that to its own.
    const t = new Service(), number = "482913", door = id();
    t.doors.set(door, "another app");
    const went = device(t).letIn(number, async ({ name }) => assert.equal(name, said || "a phone")), run = new Run({ number, host: HOST, door, visit: await visitOf(t), mine: "door" });
    await run.begin(bytes(32));
    await run.meet(fromB64u(t.visits.get(run.visit).visit[0]).subarray(1));
    t.visits.get(run.visit).door.push(answers(run, { k: "name", name: is }));
    await went;
    const u = new Service(), q = phone(u, { number: 482913 });
    await u.time.sleep(SEC);
    const { run: other, says } = await tries(u, doorOf(u), number);
    await says(1, lets(other, { k: "in", from: is, codes: ["#a"], missing: [is], end: true }));
    const heard = await q.done;
    assert.deepEqual([heard.from, heard.missing], [said || "your other device", [said]]);
  }
});

test("each of the million numbers is as likely as any other", () => {
  const from = (...numbers) => { let n = 0; return sixDigits(() => new Uint8Array(new Uint32Array([numbers[n++]]).buffer).reverse()); };
  assert.deepEqual([from(0), from(42), from(999999), from(1000000), from(4293999999)], ["000000", "000042", "999999", "000000", "999999"]);
  assert.equal(from(4294967295, 4294000000, 17), "000017", "what is left over at the end of the range counts for none");
});

// ---------- a guest's door ----------

const ADA = { of: "ada", as: "bob" };

test("a guest's phone gets in where its number is typed for that guest, and hears nothing that an own phone would", async () => {
  const s = new Service(), p = phone(s, { who: "Bob's iPad", guest: ADA }), gave = [];
  await s.time.sleep(SEC);
  assert.deepEqual(s.asked[0].said, { door: doorOf(s, "Bob's iPad"), of: "ada", as: "bob" });
  const got = await device(s, { guest: ADA }).letIn(p.shows, async ({ signal, ...about }, more) => { gave.push(about); more({ codes: [code(1)] }); });
  assert.deepEqual([got, gave], [{ name: "Bob's iPad", got: 1, guest: { id: "their-connection", as: "bob" } }, [{ name: "Bob's iPad", guest: { id: "their-connection", as: "bob" } }]]);
  assert.deepEqual(await p.done, { from: "@ada", codes: [behind(code(1))], missing: [], whole: true }, "and whose it is, not what the device is called");
  assert.deepEqual([...s.visits.values()].map((one) => fromB64u(one.visit[0])[0]), [2]);
});

test("a number is tried only at the kind of door that it was typed for, and stays good for the right one", async () => {
  const s = new Service(), own = phone(s, { number: 111111 }), guest = phone(s, { who: "Bob's iPad", number: 222222, guest: ADA });
  await s.time.sleep(SEC);
  await assert.rejects(device(s).letIn("222222", never), (e) => e.code === "wrong", "at the own phone's door, where it isn't right");
  await assert.rejects(device(s, { guest: ADA }).letIn("111111", never), (e) => e.code === "wrong" && e.message.includes("@bob"));
  await assert.rejects(device(s, { guest: { of: "ada", as: "eve" } }).letIn("222222", never), (e) => e.code === "none" && e.message.includes("@eve"));
  assert.deepEqual([own.ins, guest.ins], [[], []]);
  for (const visit of s.visits.values()) assert.equal(s.guests.has(visit.to), fromB64u(visit.visit[0])[0] === 2);
  assert.equal(s.visits.size, 2, "nor is there another one at which it was a guess");
});

test("a service that passes a guest's door off as an own phone's, or an own phone's as a guest's, gets nobody in, though the number is right", async () => {
  for (const [stands, comes] of [[ADA, undefined], [undefined, ADA]]) {
    const s = new Service(), p = phone(s, { guest: stands });
    s.says.look = () => ({ doors: [doorOf(s)], handle: "ada", guests: [[doorOf(s), "bob", "x"]] });
    await s.time.sleep(SEC);
    await assert.rejects(device(s, { guest: comes }).letIn(p.shows, never), (e) => e.code === "silent");
    assert.deepEqual(p.ins, []);
    // Nor if it changes the first byte, so that the phone answers: the number is right, and the tags aren't.
    const q = phone(s, { who: "other", guest: stands });
    s.says.look = () => ({ doors: [doorOf(s, "other")], handle: "ada", guests: [[doorOf(s, "other"), "bob", "x"]] });
    s.hears.visits = (said) => ({ ...said, say: said.say.map(([door, visit, n, text]) => { const all = fromB64u(text); if (!n) all[0] = stands ? 2 : 1; return [door, visit, n, toB64u(all)]; }) });
    await s.time.sleep(SEC);
    await assert.rejects(device(s, { guest: comes }).letIn(q.shows, never), (e) => e.code === "wrong");
    assert.deepEqual(q.ins, []);
  }
});

test("a service that says whose guest it is, and lies, gets nobody in: neither another guest nor another owner", async () => {
  for (const [stands, comes] of [[{ of: "ada", as: "eve" }, ADA], [{ of: "carol", as: "bob" }, ADA], [{ of: "bob", as: "ada" }, ADA]]) {
    const s = new Service(), p = phone(s, { guest: stands });
    s.says.look = () => ({ doors: [], handle: "ada", guests: [[doorOf(s), "bob", "x"]] });
    await s.time.sleep(SEC);
    await assert.rejects(device(s, { guest: comes }).letIn(p.shows, never), (e) => e.code === "wrong", JSON.stringify(stands));
    assert.deepEqual(p.ins, []);
  }
});

test("of a guest one door is tried for each number, however many the service says there are", async () => {
  const s = new Service(), all = [1, 2, 3].map((n) => phone(s, { who: `iPad ${n}`, number: 300000 + n, guest: ADA }));
  await s.time.sleep(SEC);
  await assert.rejects(device(s, { guest: ADA }).letIn("300001", never), (e) => e.code === "wrong");
  assert.equal(s.visits.size, 1);
  assert.equal(all.length, 3);
});

test("each end stops if its person's names aren't what the service has now, and says so", async () => {
  const s = new Service(), refuses = (code) => () => { throw Object.assign(new Error(code), { code }); };
  s.says.look = () => ({ doors: [], handle: "ada-l", guests: [["x".repeat(22), "bob", "x"]] });
  const typed = device(s, { guest: ADA });
  await assert.rejects(typed.letIn("123456", never), (e) => e.code === "renamed");
  s.says.look = () => ({ doors: [], handle: "ada", guests: [] });
  await assert.rejects(typed.letIn("123456", never), (e) => e.code === "none", "and the number isn't used up");
  for (const [code, is, words] of [["handle", "renamed", /user name has changed/], ["person", "stranger", /aren't connected with @ada/]]) {
    s.says.doors = refuses(code);
    await assert.rejects(phone(s, { guest: ADA }).done, (e) => e.code === is && words.test(e.message));
  }
  s.says.doors = refuses("handle");
  await assert.rejects(phone(s).done, (e) => e.code === "handle", "an own phone knows nothing of it");
  for (const guest of [{}, { of: "ada" }, { of: "Ada", as: "bob" }, { of: "ada", as: "b\0b" }]) for (const End of [Door, Opener]) assert.throws(() => new End({ guest, store: memory() }), /two user names/);
});
