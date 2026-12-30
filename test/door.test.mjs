// The number at the door: a phone that wants in, and a device that is in already. Between them is a service that keeps no limit at all and lies when it is
// told to, because the two have to be safe without it. accounts/test/door.test.mjs has them with the real one.
import assert from "node:assert/strict";
import test from "node:test";
import { Door, MOST, Opener, Run, answers, comes, lets, sixDigits } from "../web/door.js";
import { fromB64u, toB64u } from "../web/encode.js";
import { readCode, writeCode } from "../web/pair-code.js";
import { Time } from "./support/clock.mjs";

const HOST = "account.example.invalid", SEC = 1000, MINUTE = 60 * SEC;
const bytes = (n) => crypto.getRandomValues(new Uint8Array(n)), id = () => toB64u(bytes(16));
const code = (n, app = "https://app.example.invalid/") => writeCode(app, toB64u(new Uint8Array(16).fill(n)), new Uint8Array(32).fill(n)), behind = (text) => text.slice(text.indexOf("#"));
const turned = (text, at) => { const all = fromB64u(text); all[at] ^= 1; return toB64u(all); }; // with one bit the other way
const showing = (number) => (n) => (n === 4 ? new Uint8Array(new Uint32Array([number]).buffer).reverse() : bytes(n)); // for a phone that is to show this one

const DOES = { doors: "stand", "doors/talk": "talk", "doors/leave": "leave", look: "look", visits: "visit" };

// What the two talk through. Each device has an `ask` of its own.
class Service {
  constructor() { Object.assign(this, { time: new Time(), doors: new Map(), visits: new Map(), asked: [], says: {}, hears: {}, down: null }); }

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
        if (!answer?.said || answer.said.length || answer.gone?.length || this.time.now >= ends) return answer;
        await this.time.sleep(500, signal);
      }
    };
  }

  stand(who, { door }) { for (const [other, whose] of this.doors) if (whose === who) this.doors.delete(other); this.doors.set(door, who); return null; }
  leave(who, { door }) { if (this.doors.get(door) === who) this.doors.delete(door); return null; }
  look(who) { return { doors: [...this.doors].filter(([, whose]) => whose !== who).map(([door]) => door).reverse() }; }

  talk(who, { door, say, have }, fails) {
    if (this.doors.get(door) !== who) fails("door");
    return this.passes(say, "door", "visit", have, (one) => one.to === door);
  }
  visit(who, { say, have }) {
    for (const [door, visit] of say) if (this.doors.has(door) && !this.visits.has(visit)) this.visits.set(visit, { who, to: door, visit: [], door: [] });
    return this.passes(say.map(([, ...one]) => one), "visit", "door", have, (one, visit) => one.who === who && this.doors.has(one.to) && have.some(([known]) => known === visit));
  }
  passes(say, from, to, have, mine) {
    for (const [visit, n, text] of say) { const said = this.visits.get(visit)?.[from]; if (said?.length === n) said.push(text); }
    const had = new Map(have), there = [...this.visits].filter(([visit, one]) => mine(one, visit));
    return { said: there.flatMap(([visit, one]) => one[to].slice(had.get(visit) ?? 0).map((text) => [visit, text])), gone: have.map(([visit]) => visit).filter((visit) => !there.some(([one]) => one === visit)) };
  }
}

// A phone that waits. numbers: what it has shown, null for none. ins: what it was told once it was let in.
function phone(s, { who = "iPad", number, ...more } = {}) {
  const p = { numbers: [], ins: [], get shows() { return p.numbers.at(-1) ?? null; } };
  p.door = new Door({ ask: s.as(who), host: HOST, name: who, clock: s.time.clock, sleep: s.time.sleep, ...(number !== undefined && { random: showing(number) }), onNumber: (n) => p.numbers.push(n), onIn: (one) => p.ins.push({ ...one, at: s.time.now }), ...more });
  p.done = p.door.stand();
  p.done.catch(() => {}); // it is looked at later
  return p;
}
const device = (s, { who = "studio", ...more } = {}) => new Opener({ ask: s.as(who), host: HOST, from: who, clock: s.time.clock, sleep: s.time.sleep, ...more });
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
  const { said } = await ask("visits", { say: [[door, visit, 0, comes(run)]], have: [[visit, 0]], wait });
  if (!said.length) return null;
  const all = fromB64u(said[0][1]);
  await run.meet(all.subarray(0, 32));
  return { run, right: await run.check(all.subarray(32, 96)), says: (n, text) => ask("visits", { say: [[door, visit, n, text]], have: [[visit, 1]], wait: 0 }) };
}
const doorOf = (s, who = "iPad") => [...s.doors].find(([, whose]) => whose === who)?.[0];

test("the number lets the phone in, and each of the two learns what the other one is called", async () => {
  const s = new Service(), p = phone(s), gave = [];
  await s.time.sleep(3 * SEC);
  const number = p.shows, typed = s.time.now, before = s.asked.length;
  assert.match(number, /^\d{6}$/);
  assert.deepEqual(await device(s).letIn(` ${number.slice(0, 3)} ${number.slice(3)} `, async (them, more) => { gave.push(them); more({ codes: [code(1)] }); more({ codes: [code(2)], missing: ["attic"] }); }), { name: "iPad" });
  assert.deepEqual(gave, [{ name: "iPad" }]);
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
  assert.equal(texts.length, 4);
  for (const word of [number, "iPad", "studio", "attic", "codes", behind(code(1)).slice(5, 27)]) assert.ok(!seen.includes(word), `the service sees ${word}`);
});

test("codes go out as the computers answer, and the last word names those that didn't", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const typed = s.time.now;
  await device(s).letIn(p.shows, async (_, more) => {
    more({ codes: [code(1)] });
    await s.time.sleep(3 * SEC);
    more({ codes: [code(2)] });
    more({ codes: [code(3)] });
    await s.time.sleep(20 * SEC);
    more({ codes: [code(4)], missing: ["attic", "cellar"] });
  });
  const got = await p.done;
  assert.deepEqual(got, { from: "studio", codes: [1, 2, 3, 4].map((n) => behind(code(n))), missing: ["attic", "cellar"], whole: true });
  const [first, second, third, last] = p.ins.map((one) => [one.codes.length, Math.round((one.at - typed) / SEC)]);
  assert.deepEqual([first[0], second[0], third[0], last[0]], [0, 1, 2, 1]);
  assert.ok(first[1] <= 1 && second[1] <= 3 && third[1] <= 7 && last[1] <= 25, JSON.stringify([first, second, third, last]));
});

test("another number lets nobody in, and can be tried once", async () => {
  const s = new Service(), p = phone(s, { number: 482913 }), x = device(s);
  await s.time.sleep(SEC);
  assert.equal(p.shows, "482913");
  await assert.rejects(x.letIn("482914", never), { code: "wrong" });
  const asked = s.asked.length;
  await assert.rejects(x.letIn("482914", never), { code: "used" });
  for (const typed of ["", "48291", "4829131", "48291a", "４８２９１３", null, undefined, {}]) await assert.rejects(x.letIn(typed, never), { code: "number" });
  assert.equal(s.asked.filter((a) => a.who === "studio").length, s.asked.slice(0, asked).filter((a) => a.who === "studio").length, "and nothing more is asked for these");
  await x.letIn("482913", one());
  assert.equal((await p.done).from, "studio");
  await assert.rejects(x.letIn("482913", never), { code: "used" }, "the right one is good once, too");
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

test("a phone answers five times for one number and shows six, and then it says so", async () => {
  const s = new Service(), p = phone(s), guesses = [];
  for (let n = 0; n < 8; n++) {
    await s.time.sleep(SEC);
    const door = doorOf(s);
    if (!door) break;
    guesses.push((await Promise.all(Array.from({ length: 12 }, () => tries(s, door, "no number")))).filter(Boolean).length);
    await s.time.sleep(14 * SEC);
  }
  assert.deepEqual(guesses, Array(6).fill(5), "however many come at once, and however many more there are");
  assert.equal(MOST.visits * MOST.numbers, 30, "guesses at a million numbers, before a person has to begin again");
  await assert.rejects(p.done, { code: "tries" });
  assert.equal(new Set(p.numbers.filter(Boolean)).size, 6, "each time another number");
  assert.equal(p.shows, null);
});

test("the fifth visit can be the right one, and comes back in time", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const number = p.shows, door = doorOf(s);
  for (let n = 0; n < 4; n++) assert.equal((await tries(s, door, "no number")).right, false);
  assert.equal(p.shows, number);
  await device(s).letIn(number, one());
  assert.equal((await p.done).from, "studio");
});

test("a device goes to five doors at most, whatever the service says is there", async () => {
  const s = new Service(), there = Array.from({ length: 40 }, id);
  s.says.look = () => ({ doors: [there[0], there[0], "short", 5, null, "a".repeat(23), ...there] });
  for (const door of there) s.doors.set(door, "nobody");
  await assert.rejects(device(s).letIn("123456", never), { code: "silent" });
  const went = s.asked.filter((a) => a.path === "visits").flatMap((a) => a.said.say.map(([door]) => door));
  assert.deepEqual(went, there.slice(0, 5));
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
  await says(2, text);
  await waits(s, p, number);
});

test("once somebody's tag was right, nobody else at the door is heard", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const number = p.shows, door = doorOf(s), wrong = await tries(s, door, "no number"), right = await tries(s, door, number, { who: "another thief" });
  await device(s).letIn(number, async (_, more) => {
    await s.time.sleep(SEC);
    assert.equal(p.ins.length, 1, "it has heard this one");
    await wrong.says(1, lets(wrong.run, { k: "in", from: "thief", codes: [code(9)] }));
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
  for (let n = 0; n < 3; n++) await tries(s, doorOf(s), "no number");
  await device(s, { random: notes("studio") }).letIn(p.shows, one());
  await p.done;
  assert.deepEqual([draws.iPad.length, draws.studio.length], [4, 3], "one for each visit, and one for each door");
  assert.equal(new Set([...draws.iPad, ...draws.studio]).size, 7);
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
  await passed.as("thief")("visits", { say: [[door, other, 0, there.visit[0]]], have: [[other, 0]], wait: 2 });
  there.door.push(passed.visits.get(other).door[0]);
  assert.ok(visit !== other);
  assert.equal(await typed, "wrong");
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

test("doors that nobody stands at and visits that nobody made come to nothing", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const number = p.shows, door = doorOf(s), junk = [toB64u(bytes(33)), toB64u(new Uint8Array([2, ...bytes(32)])), toB64u(new Uint8Array(33).fill(1, 0, 1)), toB64u(new Uint8Array([1, 1, ...new Uint8Array(31)])), "", "%%%", "A".repeat(4096)];
  // None of these is a guess, because there is no answer to them: another version, no point, or one that would make the key predictable.
  for (const text of [...junk.slice(1), ...junk.slice(1)]) { const visit = id(); await s.as("thief")("visits", { say: [[door, visit, 0, text]], have: [[visit, 0]], wait: 0 }); }
  await s.time.sleep(SEC);
  assert.ok([...s.visits.values()].every((one) => !one.door.length));
  assert.equal(p.shows, number);

  // The same from doors that the service has made up.
  const made = junk.slice(1).map((text) => toB64u(new Uint8Array([...(fromB64u(text.replace(/%/g, ""))).subarray(1), ...bytes(64)])));
  for (const text of made) {
    const x = new Service();
    x.doors.set(id(), "nobody");
    x.says.visits = (answer) => ({ ...answer, said: [...x.visits.keys()].map((visit) => [visit, text]) });
    const why = await device(x).letIn("123456", never).catch((e) => e.code);
    assert.ok(["wrong", "silent"].includes(why), why);
  }
  await waits(s, p, number);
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
    assert.equal(await p.done.then(() => "in", (e) => e.code), "tries", what);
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

test("a number is good for ten minutes. Then there is another one, and after six it stops", async () => {
  const s = new Service(), begun = s.time.now, at = [], p = phone(s, { onNumber: (n) => at.push([n, s.time.now - begun]) });
  await assert.rejects(p.done, { code: "tries" });
  assert.deepEqual(at.filter(([n]) => n).map(([, ms]) => Math.round(ms / MINUTE)), [0, 10, 20, 30, 40, 50]);
  assert.equal(Math.round((s.time.now - begun) / MINUTE), 60);
  assert.deepEqual([...s.doors.keys()], []);

  const other = new Service(), q = phone(other);
  await other.time.sleep(SEC);
  const old = q.shows;
  await other.time.sleep(10 * MINUTE);
  await assert.rejects(device(other).letIn(old, never), { code: "wrong" }, "an old number is none");
});

test("a new number when the person wants one, at a new door, and nothing at all once they leave", async () => {
  const s = new Service(), p = phone(s);
  await s.time.sleep(SEC);
  const [number, door] = [p.shows, doorOf(s)];
  p.door.again();
  await s.time.sleep(SEC);
  assert.ok(p.shows && p.shows !== number && doorOf(s) !== door && s.doors.size === 1);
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

test("if the codes can't be made, the phone hears that there are none, and whoever typed the number why", async () => {
  const s = new Service(), p = phone(s), why = new Error("the relay is away");
  await s.time.sleep(SEC);
  await assert.rejects(device(s).letIn(p.shows, async () => { throw why; }), (e) => e === why);
  assert.deepEqual(await p.done, { from: "studio", codes: [], missing: [], whole: true });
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

test("each of the million numbers is as likely as any other", () => {
  const from = (...numbers) => { let n = 0; return sixDigits(() => new Uint8Array(new Uint32Array([numbers[n++]]).buffer).reverse()); };
  assert.deepEqual([from(0), from(42), from(999999), from(1000000), from(4293999999)], ["000000", "000042", "999999", "000000", "999999"]);
  assert.equal(from(4294967295, 4294000000, 17), "000017", "what is left over at the end of the range counts for none");
});
