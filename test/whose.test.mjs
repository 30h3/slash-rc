// Whose a phone is, as somebody at the computer says it: which phone they mean, and what they read. test/connections.test.mjs has what it changes.
import "./support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { forWhom, inAlready, letIn } from "../lib/cloud/words.mjs";
import { closedToo, guests, meant, plainName, whose } from "../lib/whose.mjs";
import { callOf } from "../web/words.js";

const phone = (id, name, more) => ({ id, name, created: "2026-01-02T10:00:00.000Z", lastSeen: null, ways: ["cloud"], far: { id }, own: false, ...more });
const ADA = phone("ada-home", "Ada’s iPhone", { ways: ["home", "cloud"], far: { id: "ada-far", from: "ada-home" }, own: true, app: true }), WEB = phone("web-1", "iPhone web"), TWIN = phone("web-2", "iPhone web", { own: true }), KITCHEN = phone("kit-1", "Kitchen browser", { ways: ["home"], far: null }), BO = phone("bo-home", "Bo", { ways: ["home"], far: null, app: true });
// changes: what core.whose() gives, and with `throws` what it throws. closed: what core.closing() says was closed by it.
const at = (phones, changes = true, closed = []) => ({ phones, said: [], whose(p, own) { this.said.push([p.id, own]); if (changes.throws) throw changes.throws; return changes; }, closing: (change) => [change(), closed] });

test("a phone is meant by its name, however that is typed, or by an id of it. Nobody guesses", () => {
  const all = [ADA, WEB, KITCHEN, phone("odd-1", "kit-1"), phone("odd-2", "Zoë (work)")], ids = (text) => meant(text, all).map((p) => p.id).join(" ");
  for (const text of ["Ada’s iPhone", "Ada's iPhone", "ada's iphone", " ADA`S  iPhone ", "“Ada's iPhone”", "\"Ada’s iPhone\"", "'Ada's iPhone'", "ada-home", "ada-far"]) assert.equal(ids(text), "ada-home", text);
  assert.deepEqual([ids("Zoe\u0308 (work)"), ids("iphone WEB"), ids("web-1")], ["odd-2", "web-1", "web-1"]);
  assert.equal(ids("kit-1"), "kit-1", "an id comes before a name: a phone chooses its name itself, and can't pass for another one by it");
  for (const text of ["", "   ", undefined, null, "Ada", "iPhone", "web", "Ada's iPhone please", "WEB-1", "undefined", "*", "\"\""]) assert.equal(ids(text), "", String(text));
  assert.deepEqual(meant("iPhone web", [WEB, TWIN]).map((p) => p.id), ["web-1", "web-2"]);
});

test("what to type for a phone is its name, unless another one has the same, or a shell would read more in it", () => {
  assert.deepEqual([callOf(ADA, [ADA, WEB]), callOf(WEB, [ADA, WEB]), callOf(WEB, [WEB, TWIN]), callOf(ADA, [ADA, phone("x", "ada's IPHONE")])], ["Ada’s iPhone", "iPhone web", "web-1", "ada-home"]);
  for (const name of ["Ada's iPhone", "Zoe (work)", "$(reboot)", "`reboot`", "a; reboot", "a | b", "a\nb", "-rf", "a > b", "a && b", "\"", "a\\b", "~", "#1", "", " x", "“a”", "a*"]) assert.equal(callOf(phone("its-id", name), []), "its-id", name);
});

test("mine and guest: what is changed, and what they read", () => {
  const say = (core, text, own, command) => { const { ok, message } = whose(core, text, own, command); return [ok, message, core.said]; };
  const all = [ADA, WEB, KITCHEN];
  assert.deepEqual(say(at(all), "iphone web", true), [true, "iPhone web counts as your own phone now. It sees and steers what you share with it, and can see and end everything else that is connected to this computer.", [["web-1", true]]]);
  assert.deepEqual(say(at(all), "Ada's iPhone", false), [true, "Ada’s iPhone counts as a guest now. It sees and steers what you share with it, and nothing else.", [["ada-home", false]]]);
  assert.match(say(at(all, false), "ada-far", true)[1], /^Ada’s iPhone counts as your own phone already\. It sees and steers what you share with it, and can see and end everything else/);
  assert.match(say(at(all, false), "web-1", false)[1], /^iPhone web counts as a guest already\. .* and nothing else\.$/);

  // A browser that is paired at home only can't be more than that. The iPhone app can, once it has its other way in, and it is told now what that gives.
  assert.deepEqual(say(at(all), "Kitchen browser", true, "/rc"), [false, "Kitchen browser is paired at home only, in a browser. Such a phone sees what you share at home, and nothing else. To see and end everything else from it, let it in through slash-rc Cloud: /rc cloud pair", []]);
  assert.equal(say(at(all, false), "Kitchen browser", false)[1], "Kitchen browser counts as a guest already. It sees and steers what you share at home, and nothing else.");
  assert.deepEqual(say(at([BO]), "Bo", true), [true, "Bo counts as your own phone now. It sees and steers what you share at home. Once “Use it away from home” is on in its app, it can also see and end everything else that is connected to this computer.", [["bo-home", true]]]);
  assert.equal(say(at([BO]), "Bo", false)[1], "Bo counts as a guest now. It sees and steers what you share at home, and nothing else. That stays so if somebody turns on “Use it away from home” in its app.");

  // What it had opened in a chat app is closed with it.
  const closed = [{ sid: "a", title: "atlas", place: "slack" }, { sid: "b", title: "borealis", place: "gchat" }], AND = " What it had opened in a chat app is closed there: atlas in Slack, borealis in Google Chat.";
  assert.deepEqual([[], undefined, closed].map((x) => closedToo(x)), ["", "", AND]);
  assert.deepEqual([[], closed.slice(0, 1)].map((x) => closedToo(x, "slack")), ["", " Nobody is let in to Slack now, so what was shared there isn't any more: atlas."], "with the last person in a chat app");
  for (const name of ["iPhone web", "Kitchen browser"]) assert.ok(say(at(all, true, closed), name, false)[1].endsWith(`.${AND}`), name);
  assert.match(say(at(all, "unwritten", closed), "iPhone web", false)[1], /borealis in Google Chat\. But that couldn't be written down\./);

  // Nothing is changed for a name that nobody has, or that two have.
  assert.deepEqual(say(at(all), "Bob's iPhone", true), [false, "No phone here has that name or id. Paired: Ada’s iPhone, iPhone web, Kitchen browser.", []]);
  assert.deepEqual(say(at([]), "Bob's iPhone", false), [false, "No phone here has that name or id. No phone is paired.", []]);
  assert.deepEqual(say(at(all), "", true, "/rc"), [false, "Which phone? Type its name after that, as in /rc mine Ada’s iPhone. Paired: Ada’s iPhone, iPhone web, Kitchen browser.", []]);
  assert.deepEqual(say(at([]), " ", false), [false, "Which phone? Type its name after that, as in /slash-rc guest iPhone web. No phone is paired.", []]);
  const [no, two, said] = say(at([ADA, WEB, { ...TWIN, lastSeen: new Date(2026, 0, 3, 9, 5).toISOString(), created: new Date(2026, 0, 2, 23, 7).toISOString() }]), "iPhone web", false);
  assert.deepEqual([no, two.split("\n")[0], two.split("\n")[2], said], [false, "2 phones are called iPhone web. Type the id of the one that you mean, as in /slash-rc guest web-1", "  web-2  paired 2026-01-02 23:07, last here 2026-01-03 09:05", []]);
  assert.match(two.split("\n")[1], /^ {2}web-1 {2}paired .*, last here never$/);

  // On a full disk: a right is only given once that is written down, and taken at once.
  assert.match(say(at(all, "unwritten"), "web-1", false)[1], /^iPhone web counts as a guest now\. .* But that couldn't be written down\. Is the disk full\? After a restart of slash-rc it would be as before\./);
  assert.deepEqual(say(at(all, { throws: Object.assign(new Error("No room."), { code: "room" }) }), "web-1", true).slice(0, 2), [false, "No room. Nothing has changed."]);
  assert.throws(() => say(at(all, { throws: new Error("something else") }), "web-1", true), /something else/);
});

test("before the number is typed, and after, somebody reads what it gives", () => {
  assert.equal(forWhom("/rc"), "As your own phone it can then see and end everything that is connected to this computer. For somebody else's, type: /rc confirm <number> guest");
  assert.equal(letIn({ name: "iPhone web", own: true }, "/slash-rc", "iPhone web"), "Paired: iPhone web, as your own phone. It sees and steers what you share with /slash-rc cloud, and can see and end everything else that is connected to this computer. Somebody else's phone? Type /slash-rc guest iPhone web.");
  assert.equal(letIn({ name: "iPhone web" }, "/slash-rc", "web-1"), "Paired: iPhone web, as a guest. It sees and steers what you share with /slash-rc cloud, and nothing else. Is it yours? Type /slash-rc mine web-1.");
  assert.deepEqual([true, undefined].map((own) => inAlready({ name: "X", own }, "/rc", "X")), ["X is let in already, as your own phone. Open slash-rc on it. Somebody else's phone? Type /rc guest X.", "X is let in already, as a guest. Open slash-rc on it. Is it yours? Type /rc mine X."]);
  assert.deepEqual(["Ada’s iPhone (old)", "Zoë, 2. \u202eweb: `x` <b>$(y)", "x".repeat(50)].map(plainName), ["Ada’s iPhone (old)", "Zoë 2. web x b(y)", "x".repeat(40)], "a phone's own words, where the model may read them");
  assert.deepEqual([[], [ADA], [WEB], [WEB, KITCHEN], [ADA, WEB], [ADA, WEB, KITCHEN]].map(guests), ["", "", ", as a guest", ", as guests", ", 1 of them as a guest", ", 2 of them as guests"]);
});
