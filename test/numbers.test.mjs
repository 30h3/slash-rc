// "Manage studio from this phone": the number that a phone shows, and what somebody reads who types one at the computer. test/connections.test.mjs has what it
// changes, relay/test/connections.test.mjs the whole way.
import "./support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { closedToo } from "../lib/chat/words.mjs";
import { ONLY_YOURS, WAITS, inAlready, letIn, yoursNow } from "../lib/cloud/words.mjs";
import { Numbers } from "../lib/numbers.mjs";
import { commandName } from "../lib/paths.mjs";
import { canDo } from "../web/words.js";

const MINUTE = 60e3, free = () => false;
// said: what the core would have heard. own: in its place.
function start(t, own = null) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 });
  const said = [], n = new Numbers({ own: (id) => { said.push(`own ${id}`); return own ? own(id) : { id, name: `The ${id}` }; }, ended: (id) => said.push(`ended ${id}`) });
  return { n, said, wrong: () => ["000000", "000001", "000002"].find((x) => !n.has(x)), is: (id) => [n.waits(id), n.good.length] };
}

test("a phone gets a number of six digits, for ten minutes. A new one takes the place of the one before, and nobody else has the same", (t) => {
  const { n, said, is } = start(t), first = n.give("ada", free);
  assert.match(first.number, /^\d{6}$/);
  assert.deepEqual([first.expires, n.has(first.number), is("ada"), is("bo")], [1e12 + 10 * MINUTE, true, [true, 1], [false, 1]]);

  // What the dice say: one that this phone has had, then one that another has, and one that somebody has who is just being let in.
  const dice = [7, 7, 8, 8, 9, 10, 11];
  t.mock.method(crypto, "randomInt", () => dice.shift());
  assert.deepEqual([n.give("ada", free).number, n.has(first.number), n.good.length], ["000007", first.number === "000007", 1]);
  assert.equal(n.give("bo", free).number, "000008");
  assert.equal(n.give("cy", (number) => ["000009", "000010"].includes(number)).number, "000011");
  assert.deepEqual([["ada", "bo", "cy"].map(n.waits, n), said], [[true, true, true], []]);
});

test("what a phone calls itself is on the screen without anything that a terminal or a model could take for something else", () => {
  const name = "Ada's \u001b[31mphone`$(x)`\n\u202e<b>", id = "x1";
  for (const said of [letIn, inAlready, yoursNow]) {
    assert.doesNotMatch(said({ id, name }), /[\u001b\u202e`$<\n]/);
    assert.ok(said({ id, name }).includes("Ada's 31mphone(x)b"), said({ id, name }));
    assert.match(said({ id, name: "\u{1F98A}" }), /\bPhone\b/, "one that has nothing else in it");
  }
});

test("the right number makes a phone the person's own, once, and nobody else's", (t) => {
  const { n, said, is } = start(t), { number } = n.give("ada", free), other = n.give("bo", free).number;
  assert.deepEqual([n.confirm(number), said, is("ada"), is("bo")], [{ ok: true, message: yoursNow({ id: "ada", name: "The ada" }) }, ["own ada"], [false, 1], [true, 1]]);
  assert.equal(n.confirm(number).ok, false, "it is used up");
  assert.equal(n.confirm(other).ok, true);
  t.mock.timers.tick(20 * MINUTE);
  assert.deepEqual(said, ["own ada", "own bo"], "and nobody hears that it has run out");
});

test("three wrong numbers end it, for each phone that waits. What isn't a number of six digits is none of them", (t) => {
  const { n, said, wrong, is } = start(t), { number } = n.give("ada", free), say = () => n.confirm(wrong());
  for (const text of ["", "12345", "1234567", `${number} `, "yes", "12345a"]) assert.deepEqual(n.confirm(text), { ok: false, message: "Type the 6-digit number that your phone shows." }, text);
  assert.deepEqual(say(), { ok: false, wrong: true, message: "That isn't the number on your phone. Look again: 2 tries are left." });
  const other = n.give("bo", free).number;
  assert.equal(say().message, "That isn't the number on your phone. Look again: 2 tries are left.", "as many as are left for one of them");
  assert.equal(say().message, "That isn't the number on your phone. Look again: one try is left.");
  assert.deepEqual([said, is("ada"), is("bo"), n.has(number), n.has(other)], [["ended ada"], [false, 1], [true, 1], false, true]);
  assert.equal(say().message, "That was the third wrong number, so it isn't good any more. Your phone can show you a new one.");
  assert.deepEqual([said, is("bo")], [["ended ada", "ended bo"], [false, 0]]);
  // Asked for anew, it starts from nothing.
  n.give("ada", free);
  for (let i = 0; i < 2; i++) say();
  n.give("ada", free);
  for (let i = 0; i < 2; i++) say();
  assert.deepEqual([is("ada"), said.length], [[true, 1], 2]);
});

test("after ten minutes it isn't good any more, and the phone hears that. Nor is it on a computer that has slept meanwhile", (t) => {
  const { n, said, is } = start(t), { number } = n.give("ada", free);
  t.mock.timers.tick(9 * MINUTE);
  assert.deepEqual([is("ada"), said], [[true, 1], []]);
  t.mock.timers.tick(MINUTE);
  assert.deepEqual([is("ada"), n.has(number), said], [[false, 0], false, ["ended ada"]]);
  const again = n.give("ada", free).number;
  t.mock.timers.setTime(Date.now() + 10 * MINUTE); // the clock has gone on, and the timer hasn't
  assert.deepEqual([is("ada"), n.has(again), n.confirm(again).ok], [[false, 0], false, false]);
});

test("a new number has its ten minutes, whenever the one before would have been over", (t) => {
  const { n, said, is } = start(t);
  n.give("ada", free);
  t.mock.timers.tick(6 * MINUTE);
  n.give("ada", free);
  t.mock.timers.tick(6 * MINUTE);
  assert.deepEqual([is("ada"), said], [[true, 1], []]);
  t.mock.timers.tick(4 * MINUTE);
  assert.deepEqual([is("ada"), said], [[false, 0], ["ended ada"]]);
});

test("a phone that is gone takes its number along, and hears that once", (t) => {
  const { n, said } = start(t), { number } = n.give("ada", free);
  n.end("ada");
  n.end("ada");
  n.end("nobody");
  assert.deepEqual([n.confirm(number).ok, said], [false, ["ended ada"]]);
});

test("if it can't be written down nothing changes, and the number is still good. For a phone that isn't there it makes nobody anything", (t) => {
  let how = () => { throw Object.assign(new Error("No room."), { status: 507, code: "room" }); };
  const { n, said, is } = start(t, (id) => how(id)), { number } = n.give("ada", free);
  for (let i = 0; i < 4; i++) assert.throws(() => n.confirm(number), { status: 507 });
  assert.deepEqual([is("ada"), said], [[true, 1], Array(4).fill("own ada")]);
  how = () => null;
  assert.deepEqual([n.confirm(number), is("ada")], [{ ok: false, message: "That phone isn't paired with this computer any more." }, [false, 0]]);
});

test("before a number is typed, and after, somebody reads what it gives, on both ends", () => {
  const CAN = "see and steer what you share, allow commands, which run as you, and see, open and end everything else that is connected to this computer", UNDO = `Not your phone? In a terminal: ${commandName()} unpair web-1`, phone = { id: "web-1", name: "iPhone web" };
  assert.equal(ONLY_YOURS, `Let in only a phone of your own: it can then ${CAN}.`);
  assert.equal(letIn(phone), `Paired: iPhone web. It can now ${CAN}. ${UNDO}`);
  assert.equal(letIn(phone, "Something else. "), `Paired: iPhone web. Something else. It can now ${CAN}. ${UNDO}`);
  assert.equal(yoursNow(phone), `iPhone web counts as your own phone now: it can ${CAN}. ${UNDO}`);
  assert.equal(inAlready(phone), `iPhone web is let in already. Open slash-rc on it. ${UNDO}`);
  assert.equal(WAITS("$slash-rc"), "A phone is waiting for its number. Only if it is your own: $slash-rc confirm <number>");
  const page = fs.readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
  assert.equal(page.split(`Let in only a phone of your own: it can then ${canDo("the computer")}.`).length, 3, "beside the number while it pairs, and where it says how to pair another one");
});

test("what was closed with somebody is said by name", () => {
  const closed = [{ sid: "a", title: "atlas", place: "slack" }, { sid: "b", title: "borealis", place: "gchat" }];
  assert.deepEqual([[], undefined, closed].map((x) => closedToo(x)), ["", "", " What it had opened in a chat app is closed there: atlas in Slack, borealis in Google Chat."]);
  assert.deepEqual([[], closed.slice(0, 1)].map((x) => closedToo(x, "slack")), ["", " Nobody is let in to Slack now, so what was shared there isn't any more: atlas."], "with the last person in a chat app");
});
