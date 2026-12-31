// Somebody watches a session of somebody else's: both iPhones, with the real account service, a real relay and real computers. How they get in, what each of the two
// sees, suggestions, names, the end of it. The computer's own side is in test/guests.test.mjs and test/suggestions.test.mjs.
import { tempDir } from "../../test/support/home.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import test from "node:test";
import { sleep, until } from "../../test/support/daemon.mjs";
import { say, turn, user } from "../../test/support/transcripts.mjs";
import { readCode } from "../../web/pair-code.js";
import { BOB, Neighbours, now } from "./neighbours.mjs";
import { build } from "./program.mjs";
import { World, toast } from "./world.mjs";

const skip = build() || false;
const row = (all, id = "atlas") => all.find((s) => s.id === id);

test("a guest comes in by a number: no name of a computer shows there, nothing is shared yet, and it is no computer of theirs", { skip }, async (t) => {
  const w = await Neighbours.meet(t, "studio", "den"), { ada, bob } = w;
  assert.deepEqual(await ada.do("candidates", { on: w.on }), [["bob", "not in", null]]);
  const { did, door } = await w.comes();
  assert.deepEqual([did.phone, did.on.sort(), did.refused], ["@bob", ["den", "studio"], []]);
  assert.deepEqual([door.is, door.from], ["in", "@ada"]);
  assert.doesNotMatch(JSON.stringify([door, bob.news]), /studio|den\b/, "bob's phone hears no name of a computer");
  assert.deepEqual(bob.news.filter((m) => m.e === "in").map((m) => m.from).filter((x) => x !== "@ada"), []);
  const sees = await until(async () => { const x = await bob.do("own and shared"); return x.visited.length === 2 && x.visited.every((v) => v[2] === "Connected") && x; }, "both computers");
  assert.deepEqual([sees.own, sees.shared, sees.machines, sees.headings, sees.visited.map((v) => v.slice(0, 2)), sees.only], [[], [], [], [], [["@ada", "ada"], ["@ada", "ada"]], true]);
  await until(async () => (await ada.do("candidates", { on: w.on }))[0][1] === "in", "ada's phone to know");
  assert.deepEqual((await ada.do("guests", { on: w.on })).map((g) => [g.id === w.bobId, g.handle, g.sessions]), [[true, "bob", []]]);
  // It is kept with whose it is, and a start changes nothing.
  await bob.do("start", w.net);
  await until(async () => (await bob.do("own and shared")).visited.every((v) => v[2] === "Connected"), "bob to be back");
  assert.deepEqual((await bob.do("own and shared")).visited.map((v) => v[1]), ["ada", "ada"]);
});

test("from now on: the guest sees what comes after, under a name that says nothing, and with everything so far all of it", { skip }, async (t) => {
  const w = await Neighbours.meet(t, "studio"), { ada, bob } = w;
  await w.comes();
  await sleep(1100);
  assert.equal(await w.share(), "done");
  const [s] = await w.shared();
  assert.deepEqual([s.title, s.shared], ["Claude Code session", { owner: "ada", computer: "studio", all: false, since: true, suggests: s.shared.suggests }]);
  await w.bobOpens();
  assert.deepEqual((await bob.screen()).items, []);
  fs.appendFileSync(`${w.d.dir}/atlas.jsonl`, [user(3, "Look at the retries"), say(4, "m4", "I will."), turn(5)].map((l) => `${JSON.stringify(now(l))}\n`).join(""));
  await bob.sees((x) => x.items.map((i) => i.text).join("|").startsWith("Look at the retries|I will."), "what came after");
  const own = await w.own((all) => row(all).watchers.length && row(all).watchers[0][2] === "here", "ada to see who is there");
  assert.deepEqual(row(own).watchers, [["bob", "from now on", "here"]]);
  assert.equal(await w.share("atlas", true), "done");
  await bob.sees((x) => x.items.some((i) => i.text === "Hello"), "everything so far");
  assert.equal(row(await w.shared((all) => row(all).shared.all)).title, "atlas");
  // The end of it, on screen and in the list.
  assert.equal(await ada.do("unshare", { on: w.on, session: "atlas", guest: w.bobId }), "done");
  await toast(bob, /^Not shared any more/);
  assert.deepEqual([await bob.screen(), (await bob.do("own and shared")).shared], [null, []]);
  await w.own((all) => !row(all).watchers.length, "nobody to watch");
});

test("a request is shown to a guest without anything to answer it with, and nothing they type reaches the session", { skip }, async (t) => {
  const w = await Neighbours.meet(t, "studio"), { ada, bob } = w;
  await w.comes();
  const s = await w.work(), courier = s.courier();
  t.after(() => { courier.running = false; });
  await w.own((all) => row(all, "work"), "the session");
  await w.share("work");
  await w.bobOpens("work");
  await ada.open("work", w.on);
  const asked = s.ask("Bash", { command: "npm run secret" });
  const card = await ada.card();
  const sees = await bob.sees((x) => x.watched.length === 1 && x, "that something waits");
  assert.deepEqual([sees.watched, sees.cards, sees.hint, sees.sends, sees.stops, sees.takesPictures], [["permission"], [], "Suggest something to ada", "Suggest", false, false]);
  assert.doesNotMatch(JSON.stringify(bob.news), /npm run secret/);
  assert.deepEqual((await bob.do("own and shared")).shared.map((x) => [x.state, x.waits]), [["waiting", null]]);
  await w.share("atlas");
  await toast(bob, /@ada shares a session with you/);
  await ada.choose(card, "deny");
  await asked.answer;
  await bob.sees((x) => !x.watched.length, "that it is over");
  await bob.do("send", { text: "Run the tests first" });
  await until(async () => (await ada.screen()).suggestions.length, "ada to have it");
  assert.deepEqual([courier.got, (await bob.screen()).draft], [[], ""]);
});

test("suggestions: sent on as theirs or as mine, dismissed, taken back; each once, and the guest hears what became of it", { skip }, async (t) => {
  const w = await Neighbours.meet(t, "studio"), { ada, bob } = w;
  await w.comes();
  const s = await w.work(), courier = s.courier();
  t.after(() => { courier.running = false; });
  await w.own((all) => row(all, "work"), "the session");
  await w.share("work");
  await w.bobOpens("work");
  const suggests = async (text) => { await bob.do("send", { text }); return bob.sees((x) => x.suggestions.find((i) => i.text === text && i.state === "open"), `"${text}" to be open`); };
  const has = (text) => ada.sees((x) => x.suggestions.find((i) => i.text === text), `ada to have "${text}"`), became = (text, state) => bob.sees((x) => x.suggestions.some((i) => i.text === text && i.state === state), `"${text}" to be ${state}`);
  await ada.open("atlas", w.on);
  await suggests("Try the other branch");
  await toast(ada, /bob suggested something/);
  await ada.open("work", w.on);
  const x = await has("Try the other branch");
  assert.deepEqual([x.user, x.state, x.marked, x.command], ["bob", "open", null, null]);
  assert.equal(await ada.do("accept", { text: x.text, from: "them" }), "done");
  await until(() => courier.got.length === 1, "the session to have it");
  assert.match(courier.got[0].text, /bob/);
  await became(x.text, "sent");
  await until(async () => !(await ada.screen()).suggestions.length, "it to be gone from the list");
  await suggests("Look at the log");
  await has("Look at the log");
  assert.equal(await ada.do("accept", { text: "Look at the log", from: "me" }), "done");
  await until(() => courier.got.length === 2, "the session to have that");
  assert.doesNotMatch(courier.got[1].text, /bob/);
  await suggests("Delete it all");
  await has("Delete it all");
  assert.equal(await ada.do("dismiss", { text: "Delete it all" }), "done");
  await became("Delete it all", "dismissed");
  await suggests("Never mind");
  await has("Never mind");
  assert.equal(await bob.do("take back", { text: "Never mind" }), "done");
  await until(async () => !(await ada.screen()).suggestions.length, "it to be taken back");
  // What can't be seen is spelled out.
  await bob.do("send", { text: "Push\u202e it" });
  await bob.sees((y) => y.suggestions.some((i) => i.text === "Push it" && i.state === "open"), "it to be open, without that");
  assert.match((await ada.sees((y) => y.suggestions[0], "the odd one")).marked, /⟨U\+202E⟩/);
  // One that would only be a list of open ones: five, and then no more.
  for (const n of [2, 3, 4, 5]) await suggests(`Number ${n}`);
  await bob.do("type", { text: "Number 6" });
  const full = await bob.screen();
  assert.deepEqual([full.canSend, full.note], [false, "5 of your suggestions are open. Wait, or take one back."]);
  await bob.do("type", { text: "x".repeat(2001) });
  assert.equal(courier.got.length, 2);
});

test("a suggestion whose answer is lost isn't sent again: the next connection says whether it arrived", { skip }, async (t) => {
  const w = await Neighbours.meet(t, "studio"), { ada, bob } = w;
  await w.comes();
  const s = await w.work();
  await w.own((all) => row(all, "work"), "the session");
  await w.share("work");
  await w.bobOpens("work");
  w.d.child.kill("SIGSTOP"); // nobody answers, and nobody has read it
  const sending = bob.do("send", { text: "Are you there?" });
  await bob.sees((x) => x.suggestions[0]?.state === "sending", "it to be on its way");
  await bob.do("retry", { on: w.at });
  await sending;
  assert.equal((await bob.screen()).suggestions[0].state, "unsure");
  w.d.child.kill("SIGCONT");
  await bob.live(w.at);
  await sleep(1500);
  const after = await bob.sees((x) => x.ready && x, "the session again"), arrived = after.suggestions.length === 1;
  await ada.open("work", w.on);
  assert.equal((await ada.screen()).suggestions.length, arrived ? 1 : 0, "both see the same");
  assert.equal(after.draft, arrived ? "" : "Are you there?", "what didn't arrive is in the box again");
  assert.ok(s);
});

test("names: a session and a computer, on every phone, and back to their own; what a guest sees it called", { skip }, async (t) => {
  const w = await Neighbours.meet(t, "studio"), { ada, bob } = w;
  await w.comes();
  await w.share();
  await w.shared();
  assert.equal(await ada.do("rename", { on: w.on, session: "atlas", name: "  Retries\nand such " }), "done");
  const s = row(await w.own((all) => row(all).given, "the name"));
  assert.deepEqual([s.title, s.given, s.called], ["Retries and such", "Retries and such", "atlas"]);
  await w.shared((all) => row(all).title === "Retries and such");
  assert.match((await ada.do("rename", { on: w.on, session: "atlas", name: "x".repeat(61) })).failed, /60/);
  assert.equal(await ada.do("rename", { on: w.on, session: "atlas", name: "" }), "done");
  await w.own((all) => !row(all).given && row(all).title === "atlas", "its own name again");
  assert.equal(await ada.do("rename computer", { on: w.on, name: "Workshop" }), "done");
  await until(async () => (await ada.do("own and shared")).machines[0] === "Workshop", "the computer's name");
  await w.shared((all) => row(all).shared.computer === "Workshop");
  assert.equal((await bob.do("own and shared")).visited[0][0], "@ada");
  await ada.do("start", w.net);
  assert.deepEqual((await ada.do("own and shared")).machines, ["Workshop"], "it is kept");
});

const plain = (words) => words.replace(/ at .+$/s, ""); // without the time, and where

test("who was let in stands there once, also after a start", { skip }, async (t) => {
  const w = await Neighbours.meet(t, "studio"), { ada } = w;
  assert.deepEqual(await ada.do("arrivals"), []);
  await w.comes();
  assert.deepEqual((await until(async () => { const all = await ada.do("arrivals"); return all.length && all; }, "the word of it")).map(plain), ["bob was let in as a guest"]);
  await ada.do("start", w.net);
  await ada.live(w.on);
  assert.deepEqual((await until(async () => { const all = await ada.do("arrivals", { seen: true }); return all.length && all; }, "it once more")).map(plain), ["bob was let in as a guest"]);
  assert.deepEqual(await ada.do("arrivals"), []);
  await ada.do("start", w.net);
  await ada.live(w.on);
  assert.deepEqual(await ada.do("arrivals"), []);
});

test("a guest who is removed, or whose connection with the owner ends, is out at once, and is told so", { skip }, async (t) => {
  const w = await Neighbours.meet(t, "studio"), { ada, bob } = w, visited = async () => (await bob.do("own and shared")).visited;
  await w.comes();
  await w.share();
  await w.bobOpens();
  assert.equal(await ada.do("remove guest", { on: w.on, guest: w.bobId }), "done");
  await until(async () => (await visited())[0][3] === "@ada's computer doesn't let this phone in any more.", "bob to be told");
  assert.deepEqual([(await bob.do("own and shared")).shared, await bob.screen()], [[], null]);
  await bob.do("unpair", { on: w.at });
  assert.deepEqual(await visited(), []);
  // Let in anew, and then the two aren't connected any more.
  const { did } = await w.comes();
  assert.deepEqual(did.on, ["studio"]);
  await until(async () => (await visited())[0][2] === "Connected", "bob to be there"); // one that isn't can't tell this from a computer that is asleep
  assert.equal(await ada.do("about them", { what: "end", who: "@bob" }), true);
  await until(async () => (await visited())[0][3] === "@ada's computer doesn't let this phone in any more.", "bob to be out");
});

test("a guest leaves: the computer has forgotten them", { skip }, async (t) => {
  const w = await Neighbours.meet(t, "studio"), { ada, bob } = w;
  await w.comes();
  await w.share();
  await w.bobOpens();
  await bob.do("unpair", { on: w.at });
  await until(async () => !(await ada.do("guests", { on: w.on })).length, "ada's computer to forget them");
  assert.deepEqual((await bob.do("own and shared")).visited, []);
});

test("one phone is an owner here and a guest there, and neither gets into the other's lists", { skip }, async (t) => {
  const w = await Neighbours.meet(t, "studio"), { bob } = w;
  await w.computer("attic");
  const web = w.a.s.webApp();
  await web.signIn(BOB);
  await web.account.addComputer(readCode(await w.computers.attic.cloudCode()));
  await w.isIn("attic");
  await w.knows(bob, "attic");
  await w.comes();
  await w.share("atlas", true);
  await w.shared();
  const all = await bob.do("own and shared");
  assert.deepEqual([all.machines, all.own.length, all.shared.length, all.visited.length, all.only, all.takes], [["attic"], 1, 1, 1, false, [[true, true]]], "both sessions are called atlas, and they are two");
});

// slash-rc 0.5.0 as it was published, if this copy of the repository knows it.
function published() {
  const dir = tempDir(), got = spawnSync("/bin/sh", ["-c", `git archive v0.5.0 | tar -x -C "${dir}"`], { cwd: new URL("../../", import.meta.url).pathname });
  return got.status === 0 && fs.existsSync(`${dir}/lib/daemon.mjs`) ? dir : "";
}

test("with a computer of 0.5.0 all goes on as before, and nothing of this is there to be tapped", { skip }, async (t) => {
  const root = published();
  if (!root) return t.skip("v0.5.0 isn't in this copy of the repository");
  const w = await World.start(t, { open: false });
  assert.deepEqual((await w.p.do("own and shared")).takes, [[false, false]], "a phone that doesn't manage it isn't offered any of it either");
  await w.d.kill();
  await w.d.up({ root });
  await w.p.do("retry");
  await w.p.live();
  await until(async () => (await w.p.do("own and shared")).takes.join() === "false,false", "the phone to notice");
  const { own: [s] } = await w.p.do("own and shared");
  assert.deepEqual([s.id, s.orders, s.given, s.watchers], ["atlas", null, null, []]);
  await w.p.open("atlas");
  const courier = w.s.courier();
  t.after(() => { courier.running = false; });
  await w.p.do("send", { text: "Go on" });
  await until(() => courier.got.length === 1, "the message");
  assert.deepEqual([await w.p.do("candidates", { on: w.p.on }), await w.p.do("arrivals")], [[], []]);
  // Should somebody ask all the same, it says no in words, and stays connected.
  for (const [what, more] of [["rename", { name: "x" }], ["share", { guest: "b".repeat(22) }], ["rename computer", { name: "x" }], ["menu", {}]]) assert.ok((await w.p.do(what, { on: w.p.on, session: "atlas", ...more })).failed, what);
  assert.equal((await w.p.computer()).state, "live");
});
