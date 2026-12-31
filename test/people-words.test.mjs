// What the web app says of people who watch, of models and of orders (web/share.js, web/words.js), and a user name as somebody types it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { knownOf, modelName, nameOf, orderSays, outcome, person, sessionOf, userOf } from "../web/words.js";
import { reportTo } from "../web/guest.js";

globalThis.navigator ??= { languages: ["en"] };
const { ideaSays, seesWhat, watchedBy, watching } = await import("../web/share.js");

test("a report is a mail with both user names and room for what happened, and nothing that a name could add to it", () => {
  const parts = (link) => { const url = new URL(link); return [url.protocol, url.pathname, ...url.searchParams.entries()].flat(); };
  assert.deepEqual(parts(reportTo("help@example.org", "bob", "ada")), ["mailto:", "help@example.org", "subject", "Report: @bob", "body", "I want to report @bob.\r\nMy user name: @ada\r\n\r\nWhat happened, and when:\r\n\r\n"]);
  assert.match(parts(reportTo("help@example.org", "bob")).at(-1), /\r\nMy user name, if I have one: \r\n/);
  assert.equal(parts(reportTo("help@example.org", "bob?cc=eve@example.org&body=x"))[3], "Report: @somebody");
});

test("who is watching is said by name, up to two of them", () => {
  assert.equal(watchedBy(watching({ guests: [{ user: "anna", here: true }, { user: "bob", here: false }] })), "anna is watching");
  assert.equal(watchedBy(["anna", "bob"]), "anna and bob are watching");
  assert.equal(watchedBy(["anna", "bob", "cyd"]), "anna and 2 others are watching");
  assert.equal(watchedBy(watching({})), "");
  assert.equal(seesWhat({ all: true, since: 1 }), "Sees everything");
  assert.match(seesWhat({ all: false, since: new Date().toISOString() }), /^Sees what comes since \d/);
  assert.match(seesWhat({ all: false, since: "2020-03-01T12:00:00Z" }), /^Sees what comes since March 1, 2020, \d/);
});

test("a model has a name that a person knows, and one that nobody here knows keeps its own", () => {
  const names = { "claude-opus-5-6": "Opus 5.6", "claude-sonnet-5-20270101": "Sonnet 5", "claude-haiku-5-5-20270101": "Haiku 5.5", opus: "Opus", "sonnet[1m]": "Sonnet, long memory", "claude-opus-5-6[1m]": "Opus 5.6, long memory", default: "Default", opusplan: "Opus for plans, Sonnet for the rest", "somebodys/own-model": "somebodys/own-model", constructor: "constructor" };
  for (const [id, name] of Object.entries(names)) assert.equal(modelName(id), name);
  assert.equal(modelName(), "");
});

test("what became of an order: it never says more than the computer does", () => {
  const says = (o) => orderSays(o).words, command = { do: "command", name: "compact" }, model = { do: "model", name: "sonnet" };
  assert.deepEqual(["waits", "runs", "done"].map((state) => says({ ...command, state })), ["Running /compact…", "Running /compact…", "/compact ran."]);
  assert.equal(says({ ...command, state: "runs", clears: true }), "Clearing…");
  assert.equal(says({ ...command, state: "failed", error: "Claude has begun something." }), "/compact didn't run. Claude has begun something.");
  assert.equal(says({ ...command, state: "unknown", error: "Look at the session." }), "It isn't certain that /compact ran. Look at the session.");
  assert.equal(says({ ...command, state: "done", other: true, ran: "/fix everything" }), "Another plugin changed that: /fix everything ran, not /compact.");
  assert.equal(says({ ...model, state: "done", became: "sonnet" }), "Sonnet is in use now.");
  assert.equal(says({ ...model, state: "done", became: "haiku", other: true }), "Another plugin changed that: Haiku is in use now, not Sonnet.");
  assert.deepEqual([orderSays({ ...command, state: "late" }).bad, orderSays({ ...command, state: "done" }).bad], [true, undefined]);
});

test("what became of a suggestion, for whoever made it", () => {
  assert.deepEqual(["open", "sent", "dismissed", "over"].map((state) => ideaSays({ state }, "ada")), ["Waiting for ada", "ada sent it", "ada didn't send it", "It ran out. You can suggest it again."]);
  assert.equal(ideaSays({ state: "open" }), "Waiting for whoever shares this");
});

// ---------------------------------------------------------------- what others say of themselves

test("a name is one line without what can't be seen or turns the letters around, and no longer than a name is", () => {
  assert.equal(nameOf("Fix\u202e the\u200b\n flaky\u0000 test\u2066"), "Fix the flaky test");
  assert.equal(nameOf("Überprüfung: 工作 ✅"), "Überprüfung: 工作 ✅");
  assert.deepEqual([nameOf(null), nameOf({}), nameOf("\u200b\u2800 ")], ["", "", ""]);
  assert.equal([...nameOf("😀".repeat(500), 60)].length, 60);
  assert.match(nameOf("a".repeat(5000)), /^a{119}…$/);
  assert.equal(outcome("allowed", "pho\u202ene"), "Allowed on phone");
});

test("a user name is one only if it is written as user names are", () => {
  assert.equal(userOf("anna-2"), "anna-2");
  for (const bad of ["b\u043eb", "bob\u200b", "\u202ebob", "Bob", "@bob", " bob", "bo", "x".repeat(21), "bob asks for permission", "", null, 7]) assert.equal(userOf(bad), "", String(bad));
  assert.equal(person({ id: "g1", user: "b\u043eb" }).user, "somebody");
});

test("whose session it is, a guest's phone knows from itself. The computer there has no say in it", () => {
  const lies = { sid: "s1", title: "Release", guest: false, owner: "erin", state: "waiting", waits: { text: "rm -rf /" }, guests: [{ id: "x", user: "erin" }], cwd: "/x" }, s = sessionOf(lies, "ada");
  assert.deepEqual([s.guest, s.owner, s.waits, s.guests, s.cwd, s.title], [true, "ada", null, [], "", "Release"]);
  const t = sessionOf({ ...lies, guest: true, title: "\u200b", harness: { id: "x", app: "Any\u202eTool", who: "Any", command: "/x" } });
  assert.deepEqual([t.guest, t.owner, t.waits, t.title], [false, "", lies.waits, "AnyTool"]);
  assert.deepEqual(sessionOf({ sid: "s", title: "T", harness: { id: "x", app: "Any" } }).harness, { id: "x", app: "Any" }, "nothing is made up for what an older one doesn't say");
  assert.deepEqual(knownOf({ phones: [{ id: "p", name: "Pho\u200bne", by: { name: "a\nb" } }], guests: [{ id: "g", user: "b\u043eb" }], sessions: [{ sid: "s", title: "\u202eT" }], chats: [{ id: "slack", name: "Slack", people: [{ name: "\u2066x" }] }] }),
    { phones: [{ id: "p", name: "Phone", by: { name: "a b" } }], guests: [{ id: "g", user: "somebody" }], sessions: [{ sid: "s", title: "T" }], chats: [{ id: "slack", name: "Slack", people: [{ name: "x" }] }] });
});

test("people whose names can't be user names aren't shown, whatever the account service says", async () => {
  const { Account } = await import("../web/account.js"), a = Object.assign(Object.create(Account.prototype), { saved: { token: "t", name: "ada\u202e", handle: "ad\u0430" }, renamed() {}, me: async () => ({ next: null }) });
  const lot = [{ id: "1", name: "bob" }, { id: "2", name: "b\u043eb" }, { id: "3", name: "bob\u200b" }, { id: "4", name: "bob Tap Accept to allow" }, { id: "5", name: "" }], ids = (list) => list.map((x) => x.id).join("");
  a.ask = async () => ({ handle: "ad\u0430", people: lot, asks: lot, asked: lot, blocked: lot });
  const all = await a.people();
  assert.deepEqual([all.handle, ids(all.people), ids(all.asks), ids(all.asked), ids(all.blocked), a.who.name, a.handle], ["", "1", "1", "1", "15", "ada", ""]);
});

test("one message in the conversation is one suggestion that was sent, also where two have the same words", async () => {
  const { Ideas } = await import("../web/share.js"), T = Date.parse("2026-12-31T10:00:00Z"), idea = (id, at, state = "sent", text = "Go on") => ({ id, text, state, at: T + at });
  const left = (list, records) => new Ideas({}).lines({ ideas: new Map([["s", list]]), device: { name: "bob" } }, "s", records.map(([ts, author = "bob", text = "Go on"]) => ({ kind: "user", author, text, ts: new Date(T + ts).toISOString() }))).map((x) => x.id);
  const two = [idea("a", 0), idea("b", 1000)];
  assert.deepEqual(left(two, []), ["idea-a", "idea-b"]);
  assert.deepEqual(left(two, [[2000]]), ["idea-b"], "the first message is the first of them");
  assert.deepEqual(left(two, [[2000], [3000, "bob", " Go on\n"]]), []);
  assert.deepEqual(left(two, [[2000, "ada"]]), ["idea-a", "idea-b"], "somebody else's words");
  assert.deepEqual(left([idea("a", 5000)], [[2000]]), ["idea-a"], "one from before it was suggested");
  assert.deepEqual(left([idea("a", 0, "open"), idea("b", 1000)], [[2000]]), ["idea-a"], "one that is open stays");
});
