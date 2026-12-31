// What the web app says of people who watch, of models and of orders (web/share.js, web/words.js), and a user name as somebody types it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { modelName, orderSays } from "../web/words.js";

globalThis.navigator ??= { languages: ["en"] };
const { ideaSays, seesWhat, watchedBy, watching } = await import("../web/share.js");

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
