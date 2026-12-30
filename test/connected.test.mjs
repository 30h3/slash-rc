// The words of the Connections screen (web/connections.js): who gets to which sessions, since when, and what isn't known of them.
import assert from "node:assert/strict";
import test from "node:test";
import { chatLine, closedToo, phoneLine, reaches } from "../web/connections.js";
import { day, listed } from "../web/ui.js";

Object.defineProperty(globalThis, "navigator", { configurable: true, value: { languages: ["de-DE", "en-US"] } });

const DAY = 864e5, now = Date.now();
const session = (title, ...places) => ({ sid: title, title, places, sees: true });
const known = (sessions, more = {}) => ({ all: true, others: 0, chats: [], phones: [], sessions, ...more });
const phone = (name, ways, more = {}) => ({ id: name, name, ways, created: now, lastSeen: now, here: false, me: false, ...more });

test("which sessions somebody gets to: by name, or by their number where that says it all", () => {
  const two = known([session("atlas", "cloud", "slack"), session("borealis", "cloud")]);
  assert.deepEqual([["cloud"], ["slack"], ["home"], ["home", "cloud"]].map((ways) => reaches(ways, two)), ["Both sessions", "atlas", "No session", "Both sessions"]);
  const four = known([session("atlas", "cloud"), session("borealis", "cloud"), session("cassini", "cloud", "discord"), session("dione", "discord")]);
  assert.equal(reaches(["cloud"], four), "atlas, borealis and 1 more");
  assert.equal(reaches(["cloud", "discord"], four), "All 4 sessions");
  assert.equal(reaches(["cloud"], known([session("a".repeat(60), "cloud"), session("b", "slack")])), `${"a".repeat(39)}…`, "a long name doesn't take the line for itself");
});

test("what this phone isn't told of, nothing is said of: neither that somebody gets there, nor that they get to all there is", () => {
  const one = known([session("atlas", "cloud"), session("borealis", "slack")], { others: 1 });
  assert.deepEqual([["home"], ["home", "cloud"], ["cloud"], ["slack"], ["discord"]].map((ways) => reaches(ways, one)), ["No session that this phone sees", "atlas", "atlas", "borealis", "No session that this phone sees"]);
  assert.deepEqual([["home"], ["cloud"]].map((ways) => reaches(ways, known([], { others: 3 }))), ["No session that this phone sees", "No session"], "through Cloud there is none that it doesn't see");
  const two = [session("atlas", "cloud"), session("borealis", "cloud")];
  assert.deepEqual([reaches(["cloud"], known(two, { others: 1 })), reaches(["cloud"], known(two))], ["atlas and borealis", "Both sessions"]);
});

test("a phone: its sessions, when it was last here, and the day of pairing if two have the same name", () => {
  const all = known([session("atlas", "cloud"), session("borealis", "home")]);
  const line = (p, k = all) => phoneLine(p, { ...k, phones: [p, ...k.phones] });
  assert.equal(line(phone("iPad", ["cloud"], { me: true, here: true })), "atlas", "of the one in somebody's hand nobody needs to be told that it's here");
  assert.equal(line(phone("iPad", ["cloud"], { here: true })), "atlas, here now");
  assert.equal(line(phone("iPad", ["cloud"], { lastSeen: now - DAY })), "atlas, last here yesterday");
  assert.equal(line(phone("iPad", ["home"], { lastSeen: null })), "borealis, never connected");
  assert.equal(line(phone("iPad", ["cloud"]), known([session("atlas", "slack")])), "No session, last here today");
  assert.equal(line(phone("iPad", ["cloud"]), known([session("atlas", "cloud")], { phones: [phone("iPad", ["cloud"], { created: now - DAY })] })), "atlas, last here today, paired today");
  assert.equal(line(phone("iPad", ["cloud"], { lastSeen: null }), known([])), "Never connected", "without a session it is only about the phone");
  assert.equal(line(phone("iPad", ["cloud"], { me: true, here: true }), known([])), "Here now");
});

test("a chat app: its sessions, or what to do about it at the computer", () => {
  const all = known([session("atlas", "cloud", "slack"), session("borealis", "cloud")]), slack = { id: "slack", name: "Slack", state: "on", people: [{ id: "1", name: "Ada" }] };
  assert.equal(chatLine(slack, all, "studio"), "atlas");
  assert.equal(chatLine({ ...slack, state: "connecting" }, all, "studio"), "atlas, connecting…");
  assert.equal(chatLine({ ...slack, id: "teams", state: "off" }, all, "studio"), "No session");
  assert.equal(chatLine({ ...slack, people: [] }, all, "studio"), "Nobody is let in. Type /slash-rc slack on studio.");
  assert.equal(chatLine({ ...slack, state: "refused" }, all, "studio"), "Slack turned its bot away. Type /slash-rc slack on studio.");
});

test("what was closed in chat apps with a phone that was removed: what this phone knew has its name, and the rest is a number", () => {
  const closed = [{ sid: "1", title: "atlas", place: "slack" }, { sid: "2", title: "borealis", place: "gchat" }], says = (r) => closedToo(r).replace(/^ What it had opened in a chat app is closed there: /, "");
  assert.deepEqual([{ closed: [], others: 0 }, { closed: [] }, {}].map(says), ["", "", ""], "nothing was, or the computer doesn't say");
  assert.deepEqual([{ closed, others: 0 }, { closed, others: 2 }, { closed: [], others: 1 }, { closed: [], others: 3 }].map(says), [
    "atlas in Slack and borealis in Google Chat.", "atlas in Slack, borealis in Google Chat and 2 more that this phone doesn't see.", "one session that this phone doesn't see.", "3 sessions that this phone doesn't see.",
  ]);
});

test("days and lists in a sentence", () => {
  const then = new Date(new Date().getFullYear() - 1, 2, 5, 9, 30).getTime();
  assert.deepEqual([day(now), day(now - DAY), day(then)], ["today", "yesterday", `on March 5, ${new Date(then).getFullYear()}`]);
  assert.match(day(now - 40 * DAY), /^on [A-Z][a-z]+ \d{1,2}(, \d{4})?$/, "in English, like the rest");
  assert.deepEqual([[], ["A"], ["A", "B"], ["A", "B", "C"]].map((all) => listed(all)), ["", "A", "A and B", "A, B and C"]);
  assert.equal(listed(["teams", "gchat"], "or"), "teams or gchat");
});
