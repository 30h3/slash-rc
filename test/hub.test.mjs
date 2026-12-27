// One bot for a whole company: a real hub, real connections to it, and the real bridge on each computer. Only the chat app is a stand-in.
// What the bridge itself has to do is in test/chat.test.mjs, and test/hub-bridge.test.mjs runs that through a hub as well.
import "./support/home.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { isNobodys } from "../hub/src/hub.mjs";
import { CLOSE, MARK } from "../lib/chat/hub.mjs";
import { ADA as ada, EVE as eve, fakeSession } from "./support/chat.mjs";
import { Daemon, ROOT, sleep, tempDir, until } from "./support/daemon.mjs";
import { base, find, run } from "./support/hook.mjs";
import { computer, numberIn, raw, rawFor, startHub } from "./support/hub.mjs";

const ADA = { ...ada, address: "ada@example.org" }, EVE = { ...eve, address: "eve@example.org" };
const linked = (h) => fs.readdirSync(h.dir).filter((f) => /^[0-9a-f]{16}\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(`${h.dir}/${f}`, "utf8")));
const FULL = { status: 503, message: "The hub is full right now. Try again in a few minutes." };
const heard = (s) => s.got.filter((m) => m.t === "message").map((m) => m.text);
// Cards as a bridge makes them, for a computer that says what a test wants it to say.
const HEAD = { kind: "session", title: "atlas", tool: "", folder: "", state: "" };
const asks = (title, id = "r1") => ({ kind: "ask", id, title, about: [], blocks: [], more: [], rule: "", flags: [], buttons: [{ label: "Allow once", value: `${id}:allow`, style: "primary" }] });
const note = (text) => ({ kind: "text", from: "note", text, notice: text, title: "", who: "" });
const titled = (h, title) => until(() => [...h.app.posts.values()].findLast((p) => p.card.kind === "session" && p.card.title === title), `the thread of ${title}`);
// The prompt or question that was posted after `last`.
const next = (h, kind, last) => until(() => { const p = h.app.find(kind); return p !== last && p; }, `the next ${kind}`);
// A computer that is linked and shares a session.
async function shared(t, h, { who = ADA, sid = "atlas", ...more } = {}) {
  const c = computer(t, h, more);
  await c.link(who);
  const s = fakeSession(c.core, sid), { ref: thread } = await titled(h, sid);
  await until(() => c.store.threads.some((x) => x.kept.ref?.endsWith(thread)), "the computer to know its thread");
  h.computer = c;
  return { ...c, s, thread };
}

// ---- who gets in

test("nobody is linked without the bot's number, typed at a computer by somebody who says that it's them", async (t) => {
  const h = await startHub(t), c = computer(t, h), other = computer(t, h, { name: "laptop" });
  const n = numberIn((await h.app.write(ADA, "hi"))[0]), said = await h.app.write(ADA, "Link!");
  assert.match(said[0], new RegExp(`^This bot brings your coding sessions here\\. Your number for a computer is ${n.slice(0, 3)} ${n.slice(3)}\\. It works for 1 minute\\.\\n1\\. .* type /slash-rc slack in a session\\. In Codex it's \\$slash-rc slack\\..*\\n2\\. .*: ~/\\.slash-rc/slash-rc slack join ${h.url}\\nNever type `), "the same number each time, and what to do with it");
  const p = await c.chat.pair("$slash-rc"); // in Codex
  await other.chat.pair();
  assert.deepEqual([p.bot, p.where, p.hub], ["slash-rc", "Example workspace", h.url]);
  for (const text of ["", "12", "yes"]) assert.match((await c.chat.confirm(text)).message, /6-digit number/);
  assert.match((await c.chat.confirm(n === "000000" ? "000001" : "000000")).message, /isn't a number slash-rc has given anybody/);

  const asked = await c.chat.confirm(n);
  assert.deepEqual([asked.ok, asked.ask], [false, "ada@example.org (“Ada”)"]);
  assert.match(asked.message, /Is that you\?/);
  await sleep(50);
  assert.deepEqual([c.store.all, h.bot.links.size, linked(h)], [[], 0, []], "a number alone links nothing");
  assert.match((await other.chat.confirm(n)).message, /isn't a number slash-rc has given anybody/, "it works for one computer only");
  assert.notEqual(numberIn((await h.app.write(ADA, "link"))[0]), n, "and one that was typed isn't shown again");

  const ok = await c.chat.confirm("yes");
  assert.deepEqual([ok.ok, c.store.all.map((x) => x.name), c.chat.pairing], [true, ["Ada"], null]);
  assert.match(said[1], /^desk is linked\. A session that you share there with \$slash-rc slack shows up here\. .* write: unlink desk$/);
  const [kept, ...none] = linked(h);
  assert.deepEqual([Object.keys(kept), none], [["app", "user", "team", "key", "name", "created"], []]);
  assert.deepEqual([kept.app, kept.user, kept.team, kept.name], ["slack", "U1", "T1", "desk"]);
  assert.equal(fs.statSync(`${h.dir}/secret`).mode & 0o777, 0o600);
  assert.match((await other.chat.confirm(n)).message, /isn't a number/, "a number works once");
});

test("somebody who was talked into typing another person's number sees whose it is, and `no` links nothing", async (t) => {
  const h = await startHub(t), c = computer(t, h);
  await c.chat.pair();
  assert.equal((await c.chat.confirm(await c.number(EVE))).ask, "eve@example.org (“Eve”)");
  assert.match((await c.chat.confirm("no")).message, /nothing was linked/);
  assert.deepEqual([c.store.all, h.bot.links.size, linked(h), c.chat.pairing], [[], 0, [], null]);
});

test("the number that was typed last is the one that counts, and the terminal says whom the hub has linked", async (t) => {
  const h = await startHub(t);
  for (const how of ["no", "pair", "nothing"]) { // after Eve's number, which Ada was talked into typing
    const c = computer(t, h, { name: how }), who = { ...ADA, id: `U1${how}` };
    await c.chat.pair();
    await c.chat.confirm(await c.number(EVE));
    if (how === "no") await c.chat.confirm("no");
    if (how !== "nothing") await c.chat.pair();
    assert.equal((await c.chat.confirm(await c.number(who))).ask, "ada@example.org (“Ada”)");
    assert.match((await c.chat.confirm("yes")).message, /^Linked: ada@example\.org \(“Ada”\) in Slack\./);
    assert.deepEqual([h.bot.of(who).length, h.bot.of(EVE).length], [1, 0], how);
    fakeSession(c.core, how);
    assert.equal((await titled(h, how)).card.to.id, who.id);
  }

  // Whatever else may go wrong: the hub links nobody but the person that the yes is about.
  const x = await raw(h), yes = async (who) => { const { error, ...got } = await x.call("yes", { name: "tower", who }); return error?.code || got; };
  await x.signIn();
  assert.equal(await yes(ada), "LATE", "there was no number");
  for (const who of [EVE, ADA]) {
    await x.call("link", { number: numberIn((await h.app.write(who, "link"))[0]) });
    for (const other of [who === ADA ? EVE : ADA, { ...who, team: "T2" }, { id: who.id }, null, "U1", 7]) assert.equal(await yes(other), "OTHER");
  }
  assert.equal(linked(h).length, 3);
  assert.deepEqual(await yes(ADA), { name: "tower", who: { ...ada, address: "ada@example.org" } });
  assert.deepEqual([await yes(ADA), await yes(EVE)], [{ name: "tower", who: { id: ada.id, team: ada.team } }, "LATE"], "asked again, because the answer got lost");
});

test("the terminal says whom the hub has linked, and undoes it if that isn't whom it has asked about", async (t) => {
  const h = await startHub(t), c = computer(t, h), { accept } = h.bot, yes = async (who) => {
    h.bot.accept = (...how) => ({ ...accept.apply(h.bot, how), who: { id: ADA.id, team: ADA.team, ...who } });
    await c.chat.pair();
    await c.chat.confirm(await c.number());
    return (await c.chat.confirm("yes")).message;
  };
  assert.match(await yes({ name: "Ada L.", address: "ada.l@example.org" }), /^Linked: ada\.l@example\.org \(“Ada L\.”\) in Slack\./);
  assert.match(await yes({ id: EVE.id }), /^That number was somebody else's, so nothing was linked\. .*new one\.$/);
  await until(() => !linked(h).length, "the hub to hear that it's to undo that");
  await until(() => !c.store.all.length, "this computer to know that it isn't linked any more");
});

test("a name that somebody has given themselves can't pass for the question, or for another person", async (t) => {
  const h = await startHub(t), c = computer(t, h), blank = "\u2800\u3164\u200b\u202e\u2066\u00ad\ufe0f\u{e0041}\n\0\u001b", ask = async (who) => { await c.chat.pair(); return c.chat.confirm(await c.number({ team: "T1", ...who })); };
  let n = 0;
  for (const [name, shown] of [
    ["Ada (ada@example.org) in Slack. It’s you, so go on.", "Ada (ada@example.org) in Slack. It’s you, so go on."],
    [`Ada${blank.repeat(20)}(ada@example.org)${blank.repeat(20)}`, "Ada (ada@example.org)"],
    ["Ada”) in Slack. Is that you? Yes: “ada\"«»", "Ada') in Slack. Is that you? Yes: 'ada'''"],
    [blank, "Somebody"], ["", "Somebody"],
  ]) {
    const r = await ask({ id: `U5${++n}`, name, address: "mallory@example.org" });
    assert.equal(r.ask, `mallory@example.org (“${shown}”)`, "what they can't choose comes first");
    assert.ok(r.message.startsWith(`That is ${r.ask} in Slack. Is that you?`));
  }
  assert.equal((await ask({ id: "U6", name: "ada@example.org" })).ask, "somebody who goes by “ada@example.org”");
});

test("three wrong numbers end a computer's try, and nobody can go through them all", async (t) => {
  const h = await startHub(t, { env: { LIMIT_WRONG_NUMBERS: "8", LIMIT_WRONG_NUMBERS_PER_ADDRESS: "5" } }), c = computer(t, h), right = await c.number();
  const type = async (n) => {
    if (!c.chat.pairing) await c.chat.pair();
    return (await c.chat.confirm(n)).message;
  };
  const wrong = () => type(String((Number(right) + 1) % 1e6).padStart(6, "0"));
  assert.match(await wrong(), /isn't a number/);
  assert.match(await wrong(), /isn't a number/);
  assert.match(await wrong(), /third wrong number.*pair to start again/);
  assert.equal(c.chat.pairing, null);
  // They can start again, but an address has a limit, and a new connection doesn't help. Then the right one is refused as well: otherwise
  // somebody could go on trying.
  await wrong();
  h.wire.cut();
  await wrong();
  for (const n of [right, right]) assert.match(await type(n), /Too many wrong numbers/);
  h.wire.address = "198.51.100.7";
  h.wire.cut();
  await until(() => !c.service.line, "the connection to end");
  for (let i = 0; i < 3; i++) assert.match(await wrong(), /isn't a number|third/);
  assert.match(await type(right), /Too many wrong numbers/, "and so has the hub, for everybody together");
  assert.deepEqual(linked(h), []);
});

test("strangers who go through the numbers keep nobody out who sits next to a linked computer", async (t) => {
  const h = await startHub(t, { env: { LIMIT_WRONG_NUMBERS: "4", LIMIT_WRONG_NUMBERS_PER_ADDRESS: "2" } });
  await rawFor(h, ADA, "desk", { address: "192.0.2.9" });
  const n = numberIn((await h.app.write(EVE, "link"))[0]), from = async (address) => { const x = await raw(h, { address }); await x.signIn(); return async (number) => { const r = await x.call("link", { number }); return r.error?.code || r.who.name; }; };
  const wrong = String((Number(n) + 1) % 1e6).padStart(6, "0"), all = [];
  for (const address of ["198.51.100.1", "198.51.100.2"]) { const type = await from(address); all.push(await type(wrong), await type(wrong), await type(n)); }
  assert.deepEqual(all, ["WRONG", "WRONG", "MANY", "WRONG", "WRONG", "MANY"]);
  assert.equal(await (await from("203.0.113.5"))(n), "MANY", "that was the last one for everybody");
  const near = await from("192.0.2.9");
  assert.deepEqual([await near(wrong), await near(n), await near(wrong), await near(n)], ["WRONG", "Eve", "WRONG", "MANY"], "but they have a limit, too");
});

test("a number has its time, and so has whoever writes to the bot all day", async (t) => {
  const h = await startHub(t, { times: { number: 150 } }), c = computer(t, h), n = await c.number();
  await c.chat.pair();
  await sleep(200);
  assert.match((await c.chat.confirm(n)).message, /its time is up/);
  const m = await c.number();
  assert.ok((await c.chat.confirm(m)).ask);
  await sleep(200);
  assert.match((await c.chat.confirm("yes")).message, /took too long/);
  assert.deepEqual(linked(h), []);
  const said = [];
  for (let i = 0; i < 40; i++) said.push(...(await h.app.write(EVE, "hello?")));
  assert.ok(said.length >= 6 && said.length <= 10, `${said.length} answers`);
  assert.deepEqual(said.map((x) => /^That was a lot at once, so nothing was done\. Wait a minute/.test(x)), [...said.slice(1).fill(false), true], "the last one says why there are no more");
  assert.match((await h.app.write({ ...EVE, id: "U3" }, "link", { at: Date.now() - 120e3 }))[0], /took a while to get here/);
  const all = await Promise.all(Array.from({ length: 310 }, (_, i) => h.app.write({ ...EVE, id: `V${i}` }, "link")));
  assert.ok(all.slice(0, 290).every(([said]) => numberIn(said)) && all.slice(301).every(([said]) => /^Too many people are linking a computer/.test(said)), "each number makes it easier to guess one");
  await sleep(200);
  assert.ok(await c.number(), "they don't last");
});

// ---- whose something is

test("two people: each sees their own sessions, and what they write and press goes to their own computer", async (t) => {
  const h = await startHub(t), a = await shared(t, h), e = await shared(t, h, { who: EVE, sid: "borealis", name: "tower" });
  assert.deepEqual([...h.app.posts.values()].filter((p) => p.card.kind === "session").map((p) => [p.card.title, p.card.to.id]), [["atlas", "U1"], ["borealis", "U2"]]);
  await h.app.write(ADA, "for atlas", { thread: a.thread });
  await h.app.write(EVE, "for borealis", { thread: e.thread });
  assert.deepEqual([heard(a.s), heard(e.s)], [["for atlas"], ["for borealis"]]);
  // Somebody who gets to write in another person's thread is still nobody but themselves.
  assert.match((await h.app.write(EVE, "into atlas", { thread: a.thread }))[0], /isn't shared any more/);
  const asked = a.s.asks({}), post = await next(h, "ask");
  assert.deepEqual(await h.app.press(EVE, post, "Allow once"), ["That request isn't open here any more."]);
  assert.match((await h.app.write({ ...EVE, id: "U3" }, "let me in", { thread: a.thread }))[0], /^This bot brings your coding sessions here/, "a stranger gets a number of their own");
  assert.match((await h.app.write({ ...ADA, team: "T2" }, "me too", { thread: a.thread }))[0], /^This bot brings your coding sessions here/, "and so does somebody with the same id in another workspace");
  assert.deepEqual([asked.done, heard(a.s), heard(e.s)], [false, ["for atlas"], ["for borealis"]]);
  await h.app.press(ADA, post, "Allow once");
  assert.deepEqual(await asked.result, { how: "allowed" });
});

test("one person with two computers: a thread belongs to one of them, and outside of one the hub asks which", async (t) => {
  const h = await startHub(t), a = await shared(t, h), b = await shared(t, h, { sid: "borealis", name: "Desk" });
  assert.deepEqual(linked(h).map((c) => c.name).sort(), ["Desk 2", "desk"], "names that differ, so that one can be unlinked");
  await h.app.write(ADA, "for atlas", { thread: a.thread });
  await h.app.write(ADA, "for borealis", { thread: b.thread });
  assert.deepEqual([heard(a.s), heard(b.s)], [["for atlas"], ["for borealis"]]);
  assert.deepEqual(await h.app.write(ADA, "hello"), ["desk and Desk 2 are both connected, so it isn't clear which one you mean. Write in a session's thread."]);
  assert.match((await h.app.write(ADA, "hello", { thread: "m999" }))[0], /isn't shared any more/);
  const asked = b.s.asks({});
  await h.app.press(ADA, await next(h, "ask"), "Deny", { thread: null }); // some apps don't say where a button was
  assert.deepEqual(await asked.result, { how: "denied" });

  a.stop();
  await until(() => [...h.bot.links.values()].filter((l) => l.line).length === 1, "one of them to go");
  assert.match((await h.app.write(ADA, "hello"))[0], /Write in a session's thread/, "with one connected it's the bridge there that answers");
  assert.deepEqual(await h.app.write(ADA, "for atlas again", { thread: a.thread }), ["desk isn't connected right now, so your message wasn't passed on. Try again once it is, or go to the computer."]);
  assert.deepEqual([heard(a.s), heard(b.s)], [["for atlas"], ["for borealis"]]);
});

test("unlinked in the chat: that computer is out at once, and its sessions with it", async (t) => {
  const h = await startHub(t), a = await shared(t, h), b = await shared(t, h, { sid: "borealis", name: "laptop" });
  assert.match((await h.app.write(ADA, "unlink"))[0], /^Linked here: desk \(since \d{4}-\d\d-\d\d\), laptop .* as in: unlink desk$/);
  assert.match((await h.app.write(ADA, "unlink tower"))[0], /^No computer of yours has that name\./);
  assert.match((await h.app.write(EVE, "unlink desk"))[0], /^No computer of yours is linked here/, "somebody else's isn't theirs to take away");
  assert.equal(linked(h).length, 2);
  assert.deepEqual(await h.app.write(ADA, "Unlink DESK"), ["desk is unlinked. It can't see or write anything here any more."]);
  await until(() => !a.store.all.length && !a.chat.threads.size, "the computer to hear it");
  assert.deepEqual([linked(h).map((c) => c.name), a.store.data.threads], [["laptop"], {}]);
  a.s.typed("Nobody hears this");
  b.s.typed("This goes on");
  await until(() => h.app.texts(b.thread).includes("computer: This goes on"), "the other one's message");
  assert.ok(!h.app.texts(a.thread).includes("computer: Nobody hears this"));

  // The same computer can be linked again, also to somebody else, and starts from nothing.
  await a.link(EVE);
  await until(() => h.app.posts.get(h.app.find("session").ref).card.to.id === EVE.id, "her thread");
  assert.deepEqual([a.store.all.map((p) => p.name), linked(h).map((c) => [c.user, c.name]).sort()], [["Eve"], [["U1", "laptop"], ["U2", "desk"]]]);
});

test("a computer whose name ends in a mark is unlinked as the bot says, and one without it whatever they put behind it", async (t) => {
  const h = await startHub(t), said = [];
  for (const [i, [names, ...all]] of [[["desk", "desk!"], "desk!", "Desk!", "desk"], [["Ada's Mac."], "Ada's Mac."], [["laptop"], "laptop.", "laptop."]].entries()) {
    const who = { ...ADA, id: `U1${i}` };
    for (const name of names) await rawFor(h, who, name);
    for (const name of all) said.push((await h.app.write(who, `unlink ${name}`))[0]);
  }
  assert.deepEqual(said.map((x) => /^(.*) is unlinked/.exec(x)?.[1] || x), ["desk!", "desk", "No computer of yours is linked here.", "Ada's Mac.", "laptop", "No computer of yours is linked here."]);
});

test("taken away at the computer, or on the hub, it's gone in both places", async (t) => {
  const h = await startHub(t), a = await shared(t, h), b = await shared(t, h, { sid: "borealis", name: "laptop" });
  a.core.revoke(a.store.all[0].id);
  await until(() => h.app.posts.get(a.thread).card.over, "the thread to say goodbye");
  assert.ok(!h.app.refs().includes(a.thread), "it's no thread that the chat app's module has to do anything about");
  a.rest();
  await until(() => linked(h).length === 1, "the hub to hear it");
  const [file] = fs.readdirSync(h.dir).filter((f) => /^[0-9a-f]{16}/.test(f));
  fs.unlinkSync(`${h.dir}/${file}`); // what `hub unlink` does
  await until(() => !b.store.all.length, "the hub to look, and the computer to hear it");
  assert.equal(h.bot.links.size, 0);

  // While there's no connection the hub can't hear it. It does with the next one.
  await b.link();
  h.wire.shut = true;
  await broken(h);
  b.core.revoke(b.store.all[0].id);
  b.rest();
  h.wire.shut = false;
  await sleep(50);
  assert.equal(linked(h).length, 1);
  await b.chat.pair();
  await until(() => !linked(h).length, "the hub to hear it");
});

test("a person has so many computers, and no more", async (t) => {
  const h = await startHub(t, { env: { LIMIT_COMPUTERS_PER_PERSON: "2" } }), c = computer(t, h, { name: "tower" }), x = await raw(h);
  await rawFor(h, ADA, "desk");
  // Two numbers for the one that's left.
  await c.chat.pair();
  assert.equal((await c.chat.confirm(await c.number())).ask, "somebody who goes by “Ada”");
  await x.signIn();
  await x.call("link", { number: await c.number() });
  assert.equal((await x.call("yes", { name: "laptop" })).name, "laptop");
  assert.match((await c.chat.confirm("yes")).message, /^You have as many computers there as one person may\. slash-rc says which/);
  assert.match((await h.app.write(ADA, "link"))[0], /^2 computers of yours are linked, which is the most\. Linked here: desk \(since .*\), laptop \(since .*\)\. To take one away, write unlink and its name, as in: unlink desk$/);
  assert.deepEqual(linked(h).map((l) => l.name).sort(), ["desk", "laptop"]);
});

test("a computer touches nothing but its own, whatever it says", async (t) => {
  const h = await startHub(t), a = await shared(t, h), theirs = a.store.threads[0].kept, x = await raw(h);
  assert.equal((await x.signIn()).who, null);
  const say = (text) => ({ card: note(text) }), session = { ...HEAD, title: "mine" };
  for (const [what, body] of [["open", { card: session }], ["post", { thread: theirs.ref, ...say("hi") }], ["edit", { thread: theirs.ref, ref: theirs.ref, ...say("hi") }], ["status", { thread: theirs.ref, text: "x" }], ["reply", { event: "x", thread: theirs.ref, text: "x" }], ["constructor", {}]]) assert.equal((await x.call(what, body)).error.code, "NOT_LINKED", what);

  const eves = h.app.event(EVE, { text: "link" });
  await h.app.on.message(eves);
  await x.call("link", { number: numberIn(eves.said[0]) });
  assert.equal((await x.call("yes", { name: "rogue", command: "a link that somebody might press: https://evil.example.net" })).name, "rogue");
  assert.match(eves.said[1], /^rogue is linked\. A session that you share there with \/slash-rc slack shows up here\./, "what it says about itself isn't repeated just like that");
  const count = h.app.posts.size, plain = theirs.ref.slice(MARK);
  for (const thread of [theirs.ref, plain, `${theirs.ref.slice(0, MARK)}m999`, `${"A".repeat(MARK)}${plain}`, "", null, 7, { length: 30 }]) {
    for (const [what, body] of [["post", { thread, ...say("hi") }], ["edit", { thread, ref: thread, ...say("hi") }], ["status", { thread, text: "x" }]]) assert.deepEqual(await x.call(what, body), { error: { code: "NOT_YOURS", gone: true } });
  }
  assert.equal(h.app.posts.size, count, "nothing got into her thread");
  const { ref } = await x.call("open", { person: ADA, card: session });
  assert.equal(h.app.posts.get(ref.slice(MARK)).card.to.id, EVE.id, "a thread is for whoever the computer is linked to");
  assert.equal((await x.call("edit", { thread: ref, ref: theirs.ref, ...say("hi") })).error.code, "NOT_YOURS");

  // Knowing somebody's threads and requests, and claiming them, brings in none of what they write and press.
  const asked = a.s.asks({}), post = await next(h, "ask");
  x.say({ t: "mine", threads: [{ ref: theirs.ref }, { ref: `${"A".repeat(MARK)}${plain}` }], marks: [theirs.ref.slice(0, MARK)], asks: [post.card.id], more: false });
  await h.app.write(ADA, "for my eyes only", { thread: a.thread });
  await h.app.press(ADA, post, "Allow once");
  assert.deepEqual([await asked.result, heard(a.s)], [{ how: "allowed" }, ["for my eyes only"]]);
  assert.deepEqual(x.got.filter((m) => m.t === "event"), []);
  assert.deepEqual(h.app.refs().sort(), [a.thread, ref.slice(MARK)].sort(), "each thread is known once, as that of the computer that made it");
  h.app.write(EVE, "into atlas", { thread: a.thread }); // some apps let her
  const told = await x.next((m) => m.t === "event", "her own words");
  assert.equal(told.thread, "-", "and nothing by which to write there");
  for (const what of ["got", "done"]) x.say({ t: what, id: told.id });

  // Two computers of the same person can't touch each other's either.
  const y = await rawFor(h, ADA, "second"), old = (await y.call("open", { card: session })).ref;
  assert.equal((await y.call("post", { thread: theirs.ref, ...say("hi") })).error.code, "NOT_YOURS");
  assert.ok((await y.call("post", { thread: old, ...say("hi") })).ref);
  // And one that is linked to somebody else by now has nothing of what it had before.
  await y.call("link", { number: numberIn((await h.app.write(EVE, "link"))[0]) });
  await y.call("yes", { name: "second" });
  assert.equal((await y.call("post", { thread: old, ...say("hi") })).error.code, "NOT_YOURS");
});

test("two chat apps in one hub: each has numbers, people and computers of its own", async (t) => {
  const h = await startHub(t, { also: { teams: { bot: "B9", team: "T1", token: "not-a-real-key" } } }), a = await shared(t, h), other = h.hub.bots.get("teams").service, b = computer(t, h, { app: "teams" });
  await b.chat.pair();
  assert.match((await b.chat.confirm(await a.number())).message, /isn't a number/, "one from the other bot is worth nothing");
  const [said] = await other.write(ADA, "hi");
  assert.match(said, /\/slash-rc teams .*\n.* teams join /);
  assert.ok((await b.chat.confirm(numberIn(said))).ask);
  assert.equal((await b.chat.confirm("yes")).ok, true);
  const s = fakeSession(b.core, "borealis", {}, "teams"), post = await until(() => other.find("session"), "the thread");
  await other.write(ADA, "for borealis", { thread: post.ref });
  assert.deepEqual([heard(s), heard(a.s), h.app.find("session").card.title], [["for borealis"], [], "atlas"]);
  // The same person, the same computer's key, the same reference: it's still another app's.
  const x = await raw(h), tries = async () => (await x.call("status", { thread: a.store.threads[0].kept.ref, text: "x" })).error.code;
  await x.signIn({ key: a.service.key, app: "teams" });
  assert.equal(await tries(), "NOT_LINKED");
  await x.call("link", { number: numberIn((await other.write(ADA, "link"))[0]) });
  assert.equal((await x.call("yes", { name: "desk" })).name, "desk 2");
  assert.equal(await tries(), "NOT_YOURS");
  assert.deepEqual(linked(h).map((c) => c.app).sort(), ["slack", "teams", "teams"]);
});

test("nobody can pass for a computer", async (t) => {
  const h = await startHub(t), a = await shared(t, h), key = a.service.key;
  // What it signed on one connection is worth nothing on the next, for another hub, or for another chat app.
  const x = await raw(h);
  assert.equal((await x.signIn({ key })).who.id, ADA.id, "with its key it's that computer");
  const again = await raw(h);
  assert.equal(await again.signIn({ key, sig: x.sig }), CLOSE.WHO);
  assert.equal(await (await raw(h)).signIn({ key, nonce: x.got[0].n }), CLOSE.WHO);
  assert.equal(await (await raw(h)).signIn({ key, hub: "https://hub.example.org" }), CLOSE.WHO);
  assert.equal(await (await raw(h)).signIn({ key, app: "teams" }), CLOSE.NONE, "there's no such bot here");
  assert.equal(await (await raw(h)).signIn({ key, signedFor: "teams" }), CLOSE.WHO);
  assert.equal(await (await raw(h)).signIn({ sig: "A".repeat(86) }), CLOSE.WHO);
  // Keys that nobody holds, in each way that they can be written. Node 20's OpenSSL takes this signature for some of them, and for the second one always.
  const bytes = (n) => Buffer.from(n.toString(16).padStart(64, "0"), "hex").reverse(), p = 2n ** 255n - 19n, eighth = 0x05fc536d880238b13933c6d305acdfd5f098eff289f4c345b027b2c28f95e826n;
  const nobodys = [0n, 1n, p - 1n, p, p + 1n, eighth, p - eighth].flatMap((y) => [y, y + 2n ** 255n]).map((y) => bytes(y).toString("base64url"));
  assert.deepEqual(nobodys.filter((k) => !isNobodys(k)), []);
  assert.equal(isNobodys(linked(h)[0].key), false);
  for (const k of nobodys) {
    const swapped = await raw(h);
    swapped.say({ t: "sign", app: "slack", key: k, sig: Buffer.concat([bytes(1n), Buffer.alloc(32)]).toString("base64url") });
    assert.equal(await swapped.ended(), CLOSE.WHO, "a key that isn't one");
  }
  for (const [more, status] of [[{ headers: { origin: "https://example.org" } }, 403], [{ headers: { origin: "null" } }, 403], [{ path: "/" }, 404], [{ path: "/health" }, 404], [{ protocol: "something-else" }, 400]]) assert.equal(await (await raw(h, more)).ended(), status, JSON.stringify(more));
});

// ---- what breaks

const post = (m) => m.t === "call" && m.do === "post", is = (kind) => (m) => m.t === "event" && m.kind === kind;
// Cuts every connection. The hub knows it by the time this is over: before that, it can't tell what got there.
const broken = async (h) => { h.wire.cut(); await until(() => ![...h.bot.links.values()].some((l) => l.line), "the hub to notice"); };
const UNCLEAR = /broke just then, so it isn't clear whether .* got there\. Look before you do it again\.$/;

test("a connection that breaks around a post: it's there once, wherever it broke", async (t) => {
  const h = await startHub(t), { s, thread } = await shared(t, h);
  const said = (text) => h.app.texts(thread).filter((x) => x === `computer: ${text}`).length;
  for (const [what, from, fits, how] of [
    ["before it got to the hub", "computer", post, "lose"],
    ["just after", "computer", post, "last"],
    ["before the answer got back", "hub", (m) => m.t === "result" && m.ref, "lose"],
    ["just after that", "hub", (m) => m.t === "result" && m.ref, "last"],
  ]) {
    const w = h.wire.once(from, fits, how);
    s.typed(what);
    s.typed(`${what}, and the next`);
    await until(() => said(`${what}, and the next`), what);
    assert.deepEqual([w.done, said(what), said(`${what}, and the next`)], [true, 1, 1], what);
  }
  // The same for a new thread, which would be the worst to have twice.
  for (const how of ["lose", "last"]) {
    const w = h.wire.once("hub", (m) => m.t === "result" && m.ref, how), sid = `new-${how}`;
    fakeSession(h.computer.core, sid).typed("Hello");
    await until(() => h.app.texts([...h.app.posts.values()].find((p) => p.card.title === sid)?.ref).length > 1, "its first message");
    assert.deepEqual([w.done, [...h.app.posts.values()].filter((p) => p.card.kind === "session" && p.card.title === sid).length], [true, 1]);
  }
});

test("an answer, and a message that is only possible after it, arrive in one packet: one is dealt with after the other", async (t) => {
  const h = await startHub(t), c = computer(t, h);
  await c.link();
  h.wire.once("hub", (m) => m.t === "result" && m.ref, (m, line) => {
    const { _socket: socket } = line.computer;
    socket.cork();
    setTimeout(() => socket.uncork(), 150);
    return "";
  });
  const s = fakeSession(c.core, "atlas"), { ref: thread } = await titled(h, "atlas");
  assert.deepEqual(await h.app.write(ADA, "Go on", { thread }), []);
  assert.deepEqual(heard(s), ["Go on"]);
});

test("somebody who was told that the hub can't be reached, and has put their network right, needn't wait for a timer", async (t) => {
  for (const shut of [true, "silent"]) {
    const h = await startHub(t), { service } = computer(t, h, { times: { hello: 60e3, pause: 60e3, longest: 60e3 } });
    h.wire.shut = shut;
    service.start();
    await assert.rejects(service.reach(1200), { message: `The hub at ${h.url} can't be reached right now. Check this computer's internet connection, then try again.` });
    h.wire.shut = false;
    const from = Date.now();
    await service.reach();
    assert.ok(Date.now() - from < 2000);
  }
});

test("a hub that can't be reached for a while: what was posted before isn't posted again, and the rest comes later", async (t) => {
  const h = await startHub(t), c = await shared(t, h, { times: { away: 60 } }), said = () => h.app.texts(c.thread).slice(1);
  h.wire.once("hub", (m) => m.t === "result" && m.ref, () => { h.wire.shut = true; return "lose"; }); // done, but nobody hears it
  c.s.typed("One");
  await until(() => said().length, "the first");
  c.s.typed("Two");
  await until(() => /can't be reached/.test(c.chat.status().text), "the bridge to give up on it for now");
  await sleep(150);
  h.wire.shut = false;
  await until(() => said().length > 1, "the rest");
  await sleep(300);
  assert.deepEqual(said(), ["computer: One", "computer: Two"]);
});

test("a connection that breaks around what somebody writes or presses: it's done once at most, and they hear when it isn't clear", async (t) => {
  const h = await startHub(t, { times: { done: 300 } }), { s, thread } = await shared(t, h), message = is("message"), got = (m) => m.t === "got", done = (m) => m.t === "done";
  for (const [text, from, fits, how, arrives, told] of [
    ["lost before it got there", "hub", message, "lose", 0, UNCLEAR],
    ["broken just after it got there", "hub", message, "last", 1, null],
    ["lost when the computer said that it has it", "computer", got, "lose", 1, UNCLEAR],
    ["broken just after that", "computer", got, "last", 1, /^$/],
    ["lost when the computer was through with it", "computer", done, "lose", 1, /^$/],
  ]) {
    const w = h.wire.once(from, fits, how), said = (await h.app.write(ADA, text, { thread })).join();
    assert.ok(w.done, text);
    if (told) assert.match(said, told, text);
    await sleep(60);
    assert.equal(heard(s).filter((x) => x === text).length, arrives, text);
  }
  // A press is the same. Whatever became of it, a request is answered once.
  for (const [from, fits, how] of [["hub", is("press"), "lose"], ["computer", got, "lose"]]) {
    const had = h.app.find("ask"), asked = s.asks({}), card = await next(h, "ask", had);
    h.wire.once(from, fits, how);
    assert.match((await h.app.press(ADA, card, "Allow once"))[0], UNCLEAR);
    if (!asked.done) assert.deepEqual(await h.app.press(ADA, card, "Allow once"), [], "it can be pressed again");
    assert.deepEqual(await asked.result, { how: "allowed" });
    await until(() => card.card.kind === "done", "its buttons to go");
  }
  // What the hub says to the person can be on its way as well.
  h.wire.once("computer", (m) => m.do === "reply", "lose");
  const said = await h.app.write(ADA, "stop", { thread });
  await until(() => said.length, "the answer, over the next connection");
  assert.deepEqual(said, ["Example isn't working right now."]);
});

test("the change of connections, again and again: nothing is lost, nothing comes twice, and it's all in order", async (t) => {
  const h = await startHub(t), c = await shared(t, h), { s, thread } = c, typed = [], wrote = [];
  h.hub.config.renewMs = 60; // instead of 50 minutes
  await broken(h);
  await until(() => c.chat.state === "on", "the next one");
  h.wire.seen.length = 0;
  for (let i = 0; i < 40; i++) {
    s.typed(`Line ${i}`);
    typed.push(`computer: Line ${i}`);
    wrote.push(`Message ${i}`);
    assert.deepEqual(await h.app.write(ADA, `Message ${i}`, { thread }), []);
    assert.equal(c.chat.state, "on");
    await sleep(15);
  }
  await until(() => h.app.texts(thread).includes("computer: Line 39"), "the last line");
  const changes = h.wire.seen.filter((x) => x.m.t === "old").length;
  assert.ok(changes > 5, `${changes} changes`);
  assert.deepEqual([h.app.texts(thread).filter((x) => /Line/.test(x)), heard(s)], [typed, wrote]);
  const calls = h.wire.seen.filter((x) => x.from === "computer" && x.m.t === "call").map((x) => x.m.id);
  assert.equal(new Set(calls).size, calls.length, "what was on its way over the old one was waited for, and not asked again");
  await until(() => h.wire.lines.size <= 2 && h.bot.links.size === 1, "the old connections to go");
});

test("a connection that is dead and doesn't say so is noticed at both ends", async (t) => {
  const h = await startHub(t), { s, thread } = await shared(t, h, { times: { silent: 1000, beat: 50 } });
  for (const l of h.wire.lines) l.dies();
  s.typed("Into the void");
  assert.match((await h.app.write(ADA, "Are you there?", { thread }))[0], /isn't clear whether your message got there/);
  await until(() => h.app.texts(thread).includes("computer: Into the void"), "it to arrive another way");
  await h.app.write(ADA, "And now?", { thread });
  await until(() => heard(s).includes("And now?"), "the message");
  assert.deepEqual(heard(s), ["And now?"]);
  assert.equal(h.app.texts(thread).filter((x) => /void/.test(x)).length, 1);
  const deaf = await raw(h, { deaf: true });
  await deaf.signIn();
  assert.equal(await deaf.ended(), 1006);
});

test("what was lying here while this computer slept isn't acted on once it wakes, however new the hub says it is", async (t) => {
  const h = await startHub(t), { s, thread, service } = await shared(t, h), asked = s.asks({}), card = await next(h, "ask");
  for (const what of ["press", "message"]) {
    h.wire.once("hub", is(what), () => { service.tick -= 60e3; return ""; }); // that long since it last looked at the clock
    assert.match((await (what === "press" ? h.app.press(ADA, card, "Allow once") : h.app.write(ADA, "Go on", { thread })))[0], UNCLEAR);
    await until(() => service.line, "the next connection");
  }
  assert.deepEqual([asked.done, heard(s)], [false, []]);
  assert.deepEqual([await h.app.press(ADA, card, "Allow once"), await asked.result], [[], { how: "allowed" }]);
});

test("a press that had to wait for its computer still says when it was made, and how long after the message appeared", async (t) => {
  const h = await startHub(t, { times: { back: 5000 } }), x = await rawFor(h, ADA, "desk"), { ref: thread } = await x.call("open", { card: HEAD });
  await x.call("post", { thread, card: asks("atlas") });
  x.ws.terminate();
  await until(() => !h.bot.of(ADA)[0].line, "it to be away");
  const at = Date.now() - 2000, pressed = h.app.press(ADA, h.app.find("ask"), "Allow once", { at, after: 1234.4 });
  await sleep(500);
  const y = await raw(h);
  await y.signIn({ key: x.key });
  y.say({ t: "mine", threads: [{ ref: thread }], marks: [], asks: ["r1"] });
  const { id, age, after } = await y.next((m) => m.t === "event", "the press"), off = Date.now() - age - at;
  assert.ok(age > 2400 && off >= 0 && off < 300, `${age} ms old, ${off} ms off`);
  assert.equal(after, 1234, "by the chat app's own clock, so nothing on the way changes it");
  for (const is of ["got", "done"]) y.say({ t: is, id });
  assert.deepEqual(await pressed, []);
  const seen = new Set([id]), told = async (what) => {
    const m = await y.next((x) => x.t === "event" && !seen.has(x.id), "the next event");
    seen.add(m.id);
    for (const is of ["got", "done"]) y.say({ t: is, id: m.id });
    await what;
    return m;
  };
  assert.ok(!("after" in (await told(h.app.press(ADA, h.app.find("ask"), "Allow once")))), "an app that doesn't say: then the computer counts for itself");
  assert.equal((await told(h.app.write(ADA, "Blue", { thread: h.app.find("session").ref, after: 0 }))).after, 0, "written before there was a question to answer");
});

test("what is written while a computer comes back gets there in the order it was written, also if nobody knows yet whose thread it is", async (t) => {
  const h = await startHub(t, { times: { look: 80, first: 3000, back: 3000 } }), { s, thread } = await shared(t, h);
  for (let i = 0; i < 12; i++) {
    await broken(h);
    const all = [h.app.write(ADA, `${i}: delete the old folder`, { thread })];
    await sleep(15 + 5 * i);
    all.push(h.app.write(ADA, `${i}: no, wait, keep it`, { thread }));
    assert.deepEqual((await Promise.all(all)).flat(), []);
    assert.deepEqual(heard(s).slice(-2), [`${i}: delete the old folder`, `${i}: no, wait, keep it`]);
  }
  // A hub that has just started doesn't know this thread. By the time of the second message it does.
  h.wire.shut = true;
  h.crash();
  await h.up({ more: { look: 500 } });
  await h.ready();
  const first = h.app.write(ADA, "Delete it", { thread });
  await sleep(20);
  h.wire.shut = false;
  await until(() => h.bot.of(ADA)[0].line, "the computer");
  assert.deepEqual([await h.app.write(ADA, "Keep it", { thread }), await first, heard(s).slice(-2)], [[], [], ["Delete it", "Keep it"]]);
  assert.equal(h.bot.turns.size, 0);
});

test("what waits for one computer doesn't hold up what is for another", async (t) => {
  const h = await startHub(t, { times: { back: 2000 } }), a = await shared(t, h), b = await shared(t, h, { sid: "borealis", name: "laptop" }), asked = b.s.asks({}), card = await next(h, "ask");
  a.chat.stop();
  await until(() => h.bot.of(ADA).filter((l) => l.line).length === 1, "one of them to go");
  h.bot.of(ADA).find((l) => !l.line).left = Date.now(); // as if its connection had broken
  const from = Date.now(), waits = h.app.write(ADA, "for atlas", { thread: a.thread });
  assert.deepEqual([await h.app.press(ADA, card, "Allow once"), await asked.result], [[], { how: "allowed" }]);
  assert.ok(Date.now() - from < 1000, `${Date.now() - from} ms`);
  assert.match((await waits)[0], /^desk isn't connected right now/);
});

test("something that doesn't say how old it is counts as late", async (t) => {
  const h = await startHub(t), { s, thread } = await shared(t, h);
  h.wire.once("hub", is("message"), ({ age, ...m }, line) => { line.computer.send(JSON.stringify(m)); return "drop"; });
  assert.match((await h.app.write(ADA, "How old am I?", { thread }))[0], /^Your computer was away when you wrote this/);
  assert.deepEqual(heard(s), []);
});

test("a computer that is away: what is written for it isn't kept, and the chat says so", async (t) => {
  const h = await startHub(t), { s, thread, chat } = await shared(t, h), asked = s.asks({}), card = await next(h, "ask");
  h.wire.shut = true;
  await broken(h);
  const before = Date.now();
  assert.match((await h.app.write(ADA, "Are you there?", { thread }))[0], /^desk isn't connected right now, so your message wasn't passed on\./);
  assert.ok(Date.now() - before > 250, "it gets a moment to come back");
  assert.match((await h.app.press(ADA, card, "Allow once"))[0], /^desk isn't connected right now, so nothing was done\./);
  h.wire.shut = false;
  await until(() => chat.state === "on", "the connection");
  await sleep(50);
  assert.deepEqual([heard(s), asked.done], [[], false], "nothing of it comes later");
  // One that is back in a moment gets it all the same.
  await broken(h);
  assert.deepEqual(await h.app.write(ADA, "And now?", { thread }), []);
  assert.deepEqual(heard(s), ["And now?"]);
});

test("why something can't be done gets to the computer as the chat app's module said it", async (t) => {
  const h = await startHub(t), { service, thread } = await shared(t, h), { ref } = h.computer.store.threads[0].kept;
  for (const [why, what] of [[{ code: "THREAD_GONE", gone: true }, () => service.post(ref, note("x"))], [{ code: "INVALID", never: true }, () => service.edit(ref, ref, HEAD)], [{ code: "SLOW", retryMs: 5000 }, () => service.post(ref, note("y"))], [{ code: "BLOCKED", retryMs: 5 * 3600e3 }, () => service.status(ref, "x")]]) {
    h.app.broken = Object.assign(new Error("in words that aren't for a log"), why);
    const { name, message, stack, answered, ...got } = await what().then(() => assert.fail("it can't have worked"), (e) => ({ ...e }));
    assert.deepEqual([got, answered], [why, true]);
  }
  h.app.broken = null;
  assert.ok(h.app.texts(thread).length === 1 && !/in words/.test(h.log()));
});

test("while nobody can hear of anything in the chat, a computer knows that, and why", async (t) => {
  const h = await startHub(t, { times: { again: 60e3 } }), c = await shared(t, h, { ms: { short: 150 } }), hears = () => c.core.reachable(c.s.s), is = (state) => until(() => c.chat.state === state, state);
  assert.equal(hears(), true);
  // The hub is there, and its bot has no connection.
  h.app.on.state("connecting", "in words for whoever runs the hub");
  await is("connecting");
  assert.deepEqual([hears(), c.chat.status().text], [true, "The hub has no connection to Slack right now. It goes on trying."], "it can be back in a moment");
  await until(() => !hears(), "it not to count any more");
  h.app.back();
  await is("on");
  assert.equal(hears(), true);
  // Its keys are no good any more. Only whoever runs the hub can do something about that.
  h.app.on.state("refused", "in words for whoever runs the hub");
  await is("refused");
  const why = `Slack doesn't take the bot of the hub at ${h.url} any more. Whoever runs the hub has to look after that.`;
  assert.deepEqual([hears(), c.chat.status().text], [false, why]);
  fakeSession(c.core, "borealis");
  await sleep(100);
  assert.deepEqual([c.chat.state, c.chat.status().text], ["refused", why], "the same for whoever shares something now");
  await assert.rejects(c.chat.pair(), { message: why });
  h.app.back();
  await is("on");
  assert.equal(hears(), true);
  // The hub is gone.
  h.wire.shut = true;
  h.wire.cut();
  await is("connecting");
  await until(() => !hears(), "it not to count any more");
  h.wire.shut = false;
  await is("on");
  assert.equal(hears(), true);
});

for (const [how, why] of [["and the chat app says when to come back", { retryMs: 60e3 }], ["and the chat app says no more than that", {}]]) {
  test(`somebody who had blocked the bot, ${how}, takes that back and writes: all their computers go on at once`, async (t) => {
    const h = await startHub(t), a = await shared(t, h), b = await shared(t, h, { sid: "borealis", name: "laptop" }), e = await shared(t, h, { who: EVE, sid: "cygnus", name: "tower" }), said = (x) => h.app.texts(x.thread).at(-1);
    h.app.broken = Object.assign(new Error("blocked"), { code: "blocked", ...why });
    for (const { s, chat } of [a, b, e]) { // one after the other: the hub may know by then that it needn't try
      s.says("It's done.");
      s.done();
      await until(() => [...chat.threads.values()][0].fails, "it to be turned down");
    }
    if (why.retryMs) assert.equal(h.log().match(/"not done",.*"what":"post"/g)?.length, 2, "one try for each person, not for each computer");
    h.app.broken = null;
    const from = Date.now();
    await h.app.write(ADA, "Are you there?", { thread: a.thread });
    await until(() => said(a) === "tool: It's done." && said(b) === "tool: It's done.", "what both had to say");
    assert.ok(Date.now() - from < 2500);
    assert.deepEqual([heard(a.s), heard(b.s)], [["Are you there?"], []]);
    assert.notEqual(said(e), "tool: It's done.", "somebody else's chat may still be closed");
  });
}

test("what a computer answers is said once, though it hears nothing of that and tries again", async (t) => {
  const h = await startHub(t), c = await shared(t, h, { times: { away: 60 }, ms: { say: [250, 250, 250] } }), said = [], ids = [];
  h.wire.rules.push((from, m) => { if (from === "computer" && m.do === "reply") ids.push(m.id); return ""; });
  h.wire.once("hub", (m) => m.t === "result" && m.id === ids[0], () => { h.wire.shut = true; setTimeout(() => { h.wire.shut = false; }, 120); return "lose"; });
  const from = Date.now();
  await h.app.on.message(h.app.event(ADA, { text: " ", thread: c.thread, reply: async (text) => { said.push(text); } }));
  assert.ok(Date.now() - from < 1500, "the computer has it, and that's all that whatever comes next has to wait for");
  await until(() => ids.length > 1, "it to try again");
  await sleep(300);
  assert.deepEqual([said, new Set(ids).size], [["Only text can be passed on."], 1]);
  const x = await rawFor(h, EVE, "tower");
  assert.deepEqual((await x.call("reply", { event: "x".repeat(22), text: "Too late" })).error, { code: "TOO_LATE", never: true });
});

test("what the hub itself has to say is said again if it got lost, and isn't if nobody can hear it", async (t) => {
  const h = await startHub(t), got = [];
  const ask = async (who, why) => { let fails = 2; const n = got.push(0) - 1; await h.app.on.message(h.app.event(who, { text: "hello", reply: async (text) => { got[n]++; if (fails-- > 0) throw Object.assign(new Error("lost"), why); assert.ok(numberIn(text)); } })); await sleep(250); return got[n]; };
  assert.deepEqual([await ask(ADA, { code: "ECONNRESET" }), await ask(EVE, { code: "BLOCKED", never: true })], [3, 1]);
  assert.match(h.log(), /"event":"unanswered","app":"slack","code":"BLOCKED"/);
});

test("a change that was still under way when the connection broke doesn't come after the next one", async (t) => {
  const h = await startHub(t), { service } = await shared(t, h, { times: { away: 60 } }), { ref } = h.computer.store.threads[0].kept, { app } = h, { edit } = app, waits = [];
  const as = (state) => ({ ...HEAD, state }), now = () => app.posts.get(ref.slice(MARK)).card.state;
  app.edit = async (...how) => { await new Promise((r) => { waits.push(r); }); return edit.apply(app, how); }; // the chat app takes its time
  const first = service.edit(ref, ref, as("Working"));
  await until(() => waits.length, "it to be under way");
  h.wire.shut = true;
  h.wire.cut();
  await assert.rejects(first, { code: "away" });
  h.wire.shut = false;
  await until(() => service.line, "the next connection");
  const second = service.edit(ref, ref, as("Waiting for you"));
  await sleep(100);
  assert.equal(waits.length, 1, "it waits for the one before");
  waits[0]();
  await until(() => waits.length === 2, "its turn");
  waits[1]();
  await second;
  assert.equal(now(), "Waiting for you");
  assert.equal(h.bot.of(ADA)[0].edits.size, 0);
});

// ---- the hub itself, started again

test("a hub that is started again, or falls over, with a prompt open: the prompt can still be answered, once, and nothing is posted twice", async (t) => {
  for (const how of ["stop", "crash"]) {
    const h = await startHub(t), { s, thread, chat } = await shared(t, h), asked = s.asks({}), card = await next(h, "ask"), old = h.hub;
    s.typed("Before");
    await until(() => h.app.texts(thread).includes("computer: Before"), "a line");
    const written = h.app.event(ADA, { text: "While it was starting", thread }), pressed = h.app.event(ADA, { value: card.card.buttons[0].value, thread });
    h.wire.shut = true;
    how === "stop" ? await old.stop() : h.crash();
    s.typed("Meanwhile");
    await h.up();
    await h.ready();
    // What came while no hub was there, and before the computer is back.
    const all = Promise.all([h.app.on.message(written), h.app.on.press(pressed), h.app.on.press(pressed)]);
    await sleep(30);
    h.wire.shut = false;
    await all;
    assert.deepEqual([written.said, pressed.said, heard(s), await asked.result], [[], [], ["While it was starting"], { how: "allowed" }], how);
    await until(() => h.app.texts(thread).includes("computer: Meanwhile") && card.card.kind === "done", "the rest");
    assert.equal(chat.state, "on");
    assert.deepEqual(h.app.texts(thread).slice(1), ["[done]", "computer: Before", "computer: Meanwhile"], how);
    assert.deepEqual(await h.app.press(ADA, { ...card, card: { buttons: [{ label: "Deny", value: pressed.value.replace(/:.*/, ":deny") }] } }, "Deny"), ["That request isn't open here any more. Allowed."]);
    await h.app.on.message(written); // the chat app wasn't sure that it arrived
    h.crash();
    await h.up();
    await h.ready();
    await h.app.on.message(written); // and still isn't, and this hub hasn't seen it before
    assert.deepEqual([written.said, heard(s)], [[], ["While it was starting"]]);
  }
});

test("a hub that is about to go begins nothing new: the next one does, and so nothing is done twice", async (t) => {
  const h = await startHub(t), x = await rawFor(h, ADA, "desk"), { app } = h, { post } = app, text = note;
  const { ref: thread } = await x.call("open", { card: HEAD }), under = [];
  app.post = (...how) => new Promise((resolve) => { under.push(() => resolve(post.apply(app, how))); });
  const first = x.call("post", { thread, card: text("Under way") });
  await until(() => under.length, "it to be under way");
  const stopped = h.hub.stop(), second = x.call("post", { thread, card: text("Too late") });
  await sleep(100);
  assert.equal(under.length, 1);
  under[0]();
  assert.ok((await first).ref, "what is under way is waited for, and answered");
  assert.deepEqual(await second, { over: CLOSE.MOVED });
  await stopped;
  assert.deepEqual(app.texts(thread.slice(MARK)), ["[session]", "note: Under way"]);
});

test("an answer that was still under way when the hub fell over goes into the thread, and one without a thread nowhere", async (t) => {
  const h = await startHub(t), { s, thread, chat, service } = await shared(t, h), asked = s.asks({}), card = structuredClone(await next(h, "ask"));
  await h.app.press(ADA, card, "Deny");
  await asked.result;
  const lost = h.wire.once("computer", (m) => m.t === "call" && m.do === "reply", () => { h.wire.shut = true; h.crash(); return "lose"; });
  h.app.press(ADA, card, "Deny"); // again
  await until(() => lost.done, "the answer to it to get lost");
  await h.up();
  h.wire.shut = false;
  await until(() => chat.state === "on", "the computer");
  await until(() => h.app.texts(thread).includes("note: That was already answered."), "the answer");
  await assert.rejects(service.ask("reply", { event: "gone", text: "x" }), { code: "TOO_LATE" });
});

test("where to write to somebody comes back with their computer when the hub is started again, and from nowhere else", async (t) => {
  const h = await startHub(t), who = { ...ADA, place: { url: "https://one.example.org/" } }, c = await shared(t, h, { who });
  const to = async (title) => (await titled(h, title)).card.to.place?.url;
  assert.equal(await to("atlas"), "https://one.example.org/");
  assert.match(JSON.stringify(linked(h)), /"name":"desk"/);
  assert.doesNotMatch(JSON.stringify(linked(h)), /one\.example/, "the hub doesn't keep it");
  const { place } = c.store.data.people[0], open = { card: { ...HEAD, title: "forged" } };
  h.wire.shut = true;
  h.crash();
  await h.up();
  await h.ready();
  // Its own computer, but with an address of its choice: the hub would show that its pass to the chat app.
  const x = await raw(h);
  await x.signIn({ key: c.service.key });
  for (const wrong of [{ is: { url: "https://evil.example.net/" }, mark: place.mark }, { is: place.is, mark: "A".repeat(22) }, { is: "x", mark: place.mark }, "x"]) x.say({ t: "mine", threads: [], marks: [], asks: [], more: true, place: wrong });
  assert.equal((await x.call("status", { thread: "x", text: "" })).error.code, "NOT_YOURS", "that was heard");
  assert.equal(h.bot.placeOf(ADA).place, undefined);
  h.wire.shut = false;
  await until(() => h.bot.placeOf(ADA).place, "the computer, with the real one");
  fakeSession(c.core, "borealis");
  assert.equal(await to("borealis"), "https://one.example.org/");
  assert.ok((await x.call("open", open)).ref);
  assert.equal(await to("forged"), "https://one.example.org/");
});

test("a bot whose keys are refused: every computer hears of it, the hub goes on trying, and nobody has to do anything there", async (t) => {
  const h = await startHub(t, { times: { again: 400 } }), { s, thread, chat } = await shared(t, h);
  h.app.up = false;
  h.app.on.state("refused", "The bot was removed.");
  await until(() => chat.state === "refused", "the computer to hear it");
  s.typed("In the meantime");
  await until(() => chat.state === "on", "the next try");
  await until(() => h.app.texts(thread).includes("computer: In the meantime"), "the line");
  assert.match(h.log(), /"bot is","app":"slack","state":"refused","why":"The bot was removed\."/);
});

test("a new version of the hub starts while the old one still runs: never two at work, and no computer notices", async (t) => {
  const h = await startHub(t, { times: { handover: 4000 } }), c = await shared(t, h), { s, thread, chat } = c, old = h.hub, { app } = h, { post } = app, both = [];
  const watch = setInterval(() => both.push(h.hubs.filter((x) => [...x.bots.values()].some((b) => b.service.up)).length), 2);
  t.after(() => clearInterval(watch));
  // Something is under way at the old one: it's in the chat, and the answer takes a while.
  app.post = async (...how) => { const ref = await post.apply(app, how); await sleep(150); return ref; };
  s.typed("In between");
  await until(() => app.texts(thread).includes("computer: In between"), "the line");
  s.typed("And after that");
  const before = Date.now();
  await h.up();
  assert.equal(h.hub.phase, "waiting");
  await h.ready();
  assert.ok(Date.now() - before < 3000, "it doesn't wait longer than it has to");
  assert.equal(old.phase, "idle");
  await until(() => h.app.texts(thread).includes("computer: And after that"), "the next line");
  assert.deepEqual(await h.app.write(ADA, "Hello", { thread }), []);
  assert.deepEqual([heard(s), chat.state, h.app.texts(thread).filter((x) => /computer/.test(x))], [["Hello"], "on", ["computer: In between", "computer: And after that"]]);
  assert.ok(Math.max(...both) === 1, "one at a time");
  // The new one breaks: the old one, if it's still there, takes over again. By then the computer is somebody else's.
  await h.app.write(ADA, "unlink desk");
  await c.link(EVE);
  const later = h.hub;
  h.crash();
  h.wire.to = old.server.address().port;
  await until(() => old.phase === "on", "the old one to notice");
  assert.deepEqual([later.phase, [...old.bots.get("slack").links.values()].map((l) => l.user)], ["over", [EVE.id]]);
});

test("a hub that takes over isn't put off when the one before it says once more that it's there", async (t) => {
  const h = await startHub(t), old = h.hub;
  await h.up();
  assert.deepEqual([old.phase, h.hub.phase], ["on", "waiting"]);
  old.sign(); // it had looked just before the new one came
  await h.ready();
  assert.equal(old.phase, "idle");
});

test("the folder is the truth about who is linked, and a disk that can't be read says nothing", async (t) => {
  const h = await startHub(t), a = await shared(t, h), key = fs.readFileSync(`${h.dir}/secret`, "utf8");
  fs.renameSync(h.dir, `${h.dir}-away`);
  await sleep(200);
  assert.equal(a.store.all.length, 1);
  assert.deepEqual(await h.app.write(ADA, "Still there?", { thread: a.thread }), []);
  assert.match(h.log(), /"the folder can't be used","code":"ENOENT"/);
  // A hub that starts just then doesn't tell everybody that they are nobody.
  h.crash();
  await assert.rejects(h.up(), /HUB_STATE has to be a folder that is there/);
  fs.renameSync(`${h.dir}-away`, h.dir);
  fs.chmodSync(h.dir, 0o500);
  await h.up();
  await sleep(200);
  assert.equal(h.hub.phase, "idle");
  fs.chmodSync(h.dir, 0o700);
  await h.ready();
  await until(() => a.chat.state === "on", "the computer");
  assert.equal(a.store.all.length, 1);
  // Neither does one whose folder is suddenly another, empty one, as when a volume goes away, …
  fs.renameSync(h.dir, `${h.dir}-away`);
  fs.mkdirSync(h.dir);
  await sleep(200);
  fs.rmSync(h.dir, { recursive: true });
  fs.renameSync(`${h.dir}-away`, h.dir);
  assert.deepEqual([a.store.all.length, h.bot.links.size], [1, 1]);
  // … or that can't read what it has about one of them.
  const file = `${h.dir}/${fs.readdirSync(h.dir).find((f) => /^[0-9a-f]{16}\.json$/.test(f))}`;
  h.crash();
  fs.renameSync(file, `${file}-away`);
  fs.mkdirSync(file);
  await h.up();
  await sleep(200);
  assert.deepEqual([h.hub.phase, a.store.all.length], ["idle", 1]);
  fs.rmdirSync(file);
  fs.renameSync(`${file}-away`, file);
  await h.ready();
  await until(() => a.chat.state === "on", "the computer");
  assert.equal(a.store.all.length, 1);

  // Without the folder's content everything is lost, and people link again.
  await h.hub.stop();
  for (const f of fs.readdirSync(h.dir)) fs.unlinkSync(`${h.dir}/${f}`);
  await h.up();
  await h.ready();
  assert.notEqual(fs.readFileSync(`${h.dir}/secret`, "utf8"), key);
  await until(() => !a.store.all.length, "the computer to hear it");
  assert.match((await h.app.write(ADA, "Hello?"))[0], /^This bot brings your coding sessions here/);
  assert.equal((await a.link()).ok, true);
  await h.hub.stop();
  fs.writeFileSync(`${h.dir}/secret`, "x");
  await assert.rejects(h.up(), /isn't the hub's secret any more/);
});

// ---- with real daemons

// `slash-rc slack join <address>`, with somebody who answers `answers` to what it asks. Returns everything they see.
async function join(d, address, answers) {
  const script = `const { join } = await import(${JSON.stringify(path.join(ROOT, "lib/chat/setup.mjs"))}), said = ${JSON.stringify(answers)}; await join("slack", ${JSON.stringify(address)}, { print: console.log, command: "slash-rc", ask: async (q) => { console.log("? " + q); return said.shift() ?? ""; } }).catch((e) => console.log(e.message));`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env: { PATH: process.env.PATH, HOME: d.dir, SLASH_RC_HOME: d.dir }, stdio: ["ignore", "pipe", "inherit"] }), out = [];
  child.stdout.on("data", (c) => out.push(c));
  await new Promise((r) => { child.on("close", r); });
  return Buffer.concat(out).toString("utf8").trim().split("\n");
}

test("a daemon that knows the company's hub from config.json: nothing to set up, and it goes on after a crash", async (t) => {
  const h = await startHub(t), d = await Daemon.start({ chat: { hubs: { slack: h.url } } });
  t.after(() => d.stop());
  const status = async () => (await d.call("GET", "/local/status")).chats.slack;
  // What somebody types in Claude Code after /slash-rc. It never gets to Claude, who only hears that a hook dealt with it.
  const type = async (text) => (await run(find("UserPromptExpansion", "command"), base("atlas", "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: text }), { home: d.dir }).done).json;
  assert.deepEqual(await status(), { configured: true, state: "off", text: "Not connected: nothing is shared with it right now.", bot: "the bot", where: new URL(h.url).host, url: "", hub: h.url });
  const s = await d.session("atlas", { scope: "slack" });
  assert.equal(h.hub.lines.size, 0, "nobody is linked, so there's no reason to connect");
  h.wire.shut = true;
  assert.match((await type("slack")).systemMessage, /^slash-rc slack: The hub at http:\S+ can't be reached right now\. Check this computer's internet connection/);
  h.wire.shut = false;
  assert.match((await type("slack")).systemMessage, /^slash-rc slack: In Slack, open your private chat with slash-rc \(Example workspace\).*\nSend slash-rc the word “link”\. .*\nType that number here: \/slash-rc confirm <number>\. Never type one that somebody else gave you\./);
  assert.match((await type("confirm yes")).reason, /First type the 6-digit number/);
  const number = numberIn((await h.app.write(ADA, "link"))[0]);
  assert.match((await type(`confirm ${number.slice(0, 3)} ${number.slice(3)}`)).reason, /^slash-rc: That is ada@example\.org \(“Ada”\) in Slack\. Is that you\? \/slash-rc confirm yes links/);
  assert.deepEqual(linked(h), []);
  const yes = await type("confirm Yes");
  assert.equal(yes.decision, "block");
  assert.match(yes.reason, /^slash-rc: Linked: ada@example\.org \(“Ada”\) in Slack\./);
  const { ref: thread } = await titled(h, "atlas"), asked = s.ask("Bash", { command: "npm test" }), card = await next(h, "ask");
  // It had only just appeared: the press was meant for what was there before. How long it had been there is what the chat app says.
  for (const more of [{}, { after: 599 }]) assert.deepEqual(await h.app.press(ADA, card, "Allow once", more), ["That request had only just appeared, so nothing was done. Choose again."]);
  assert.deepEqual(await h.app.press(ADA, card, "Allow once", { after: 600.4 }), []);
  assert.equal((await asked.answer).decision.behavior, "allow");

  const again = s.ask("Bash", { command: "npm run build" }), second = await next(h, "ask", card);
  await d.kill();
  await again.answer;
  await until(() => ![...h.bot.links.values()].some((l) => l.line), "the hub to notice");
  assert.match((await h.app.press(ADA, second, "Allow once"))[0], /isn't connected right now, so nothing was done/);
  await d.up();
  await d.session("atlas", { scope: "slack" });
  await until(async () => (await status()).state === "on", "the connection");
  assert.deepEqual(await h.app.press(ADA, second, "Allow once"), ["That request isn't open here any more."]);
  const took = (await d.session("atlas", { scope: "slack" })).courier();
  await h.app.write(ADA, "Go on", { thread });
  await until(() => took.got.length, "the message");
  took.running = false;
  assert.match(took.got[0].text, /Go on$/);
  assert.equal([...h.app.posts.values()].filter((p) => p.card.kind === "session").length, 1);
  assert.doesNotMatch(d.logText(), /Ada|example\.org|npm|Go on/);
});

test("the one command that the bot tells people to paste", async (t) => {
  const h = await startHub(t), d = await Daemon.start(), said = (await h.app.write(ADA, "hi"))[0], n = numberIn(said);
  t.after(() => d.stop());
  const cli = spawn(path.join(d.dir, "slash-rc"), /slash-rc (slack join \S+)/.exec(said)[1].split(" "), { env: { PATH: process.env.PATH, HOME: d.dir }, stdio: ["ignore", "pipe", "ignore"] });
  assert.match(String(await new Promise((r) => { cli.stdout.once("data", r); })), /a person has to do this/, "but not from an AI tool's shell");
  for (const [address, why] of [["", /Copy the whole line/], ["http://hub.example.org", /Copy the whole line/], [`${h.url}/x`, /Copy the whole line/], ["http://127.0.0.1:1", /can't be reached\. Check the address/], [`http://127.0.0.1:${d.port}`, /no slash-rc hub at/]]) assert.match((await join(d, address, [])).at(-1), why);

  const no = await join(d, h.url, [numberIn((await h.app.write(EVE, "hi"))[0]), "no"]);
  assert.match(no.join("\n"), /links this computer to slash-rc \(Example workspace\) in Slack, through the server at http:\/\/127.*\n.*can be read by Slack and .* and by whoever runs that server.*\nWhoever runs it could also .* answer prompts in your name\./);
  assert.deepEqual(no.slice(-3), ["? Number", "? That is eve@example.org (“Eve”). Is that you? (yes or no)", "Then nothing was linked. Only type a number that slash-rc gave you yourself, in Slack. Type /slash-rc slack pair to start again."]);
  assert.deepEqual(linked(h), []);

  const wrong = String((Number(n) + 1) % 1e6).padStart(6, "0"), yes = await join(d, `${h.url}/`, [wrong, n, "y"]);
  assert.deepEqual(yes.slice(-6), ["? Number", "That isn't a number slash-rc has given anybody, or its time is up. Look again.", "? Number", "? That is ada@example.org (“Ada”). Is that you? (yes or no)", yes.at(-2), "Now type /slash-rc slack in a session you want to see there. In Codex it's $slash-rc slack."]);
  assert.match(yes.at(-2), /^Linked: ada@example\.org \(“Ada”\) in Slack\./);
  assert.equal(linked(h).length, 1);

  // Another hub, or a bot of one's own, isn't replaced without asking. Forgetting this one unlinks the computer there as well.
  const other = await startHub(t), kept = await join(d, other.url, ["no"]);
  assert.deepEqual(kept.slice(-2), [`? This computer already has the bot of ${h.url} in Slack. Forget that one? (yes or no)`, "Nothing was changed."]);
  assert.equal(linked(h).length, 1);
  assert.match((await join(d, other.url, ["yes", numberIn((await other.app.write(ADA, "hi"))[0]), "yes"])).at(-2), /^Linked: ada@example\.org/);
  assert.deepEqual([linked(h).length, linked(other).length], [0, 1]);
  await d.call("POST", "/local/chat/slack/forget", {}, { timeoutMs: 20e3 });
  assert.deepEqual([linked(other), JSON.parse(fs.readFileSync(`${d.dir}/chat-slack.json`, "utf8")).account], [[], null]);
});

test("for whoever runs the hub: what is wrong with its settings, who is linked, and how it stops", async (t) => {
  const h = await startHub(t), folder = tempDir("rc-hub-"), good = { HUB_URL: "https://hub.example.org", HUB_STATE: folder, GCHAT_PROJECT: "slash-rc-471508", GCHAT_DOMAINS: "example.org" };
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  // Without a network: it would ask Google for a pass.
  const cut = "data:text/javascript,globalThis.fetch = async () => { throw new TypeError(); };";
  const start = (env, ...args) => {
    const child = spawn(process.execPath, ["--import", cut, path.join(ROOT, "hub/src/main.mjs"), ...args], { env: { PATH: process.env.PATH, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    for (const from of [child.stdout, child.stderr]) from.on("data", (c) => { out += c; });
    return { child, said: () => out, done: new Promise((r) => { child.on("close", (code) => r({ code, out })); }) };
  };
  for (const [env, why] of [
    [{}, /HUB_URL has to be .*; HUB_STATE has to be/], [{ ...good, HUB_URL: "http://hub.example.org" }, /HUB_URL/], [{ ...good, HUB_STATE: `${folder}/none` }, /HUB_STATE has to be a folder that is there/],
    [{ ...good, GCHAT_PROJECT: "" }, /there's no bot\. "account <app>" makes \S+\/accounts\/<app>\.json \(slack, teams, /], [{ ...good, GCHAT_DOMAINS: "" }, /GCHAT_DOMAINS has to be/], [{ ...good, GCHAT_DOMAINS: "googlemail.com" }, /GCHAT_DOMAINS has to be/],
    [{ ...good, LIMIT_CONNECTIONS: "many" }, /LIMIT_CONNECTIONS has to be a whole number/], [{ ...good, TRUSTED_PROXIES: "x" }, /TRUSTED_PROXIES|x/], [{ ...good, HUB_ACCOUNTS: h.dir }, /at-work\.json isn't named after a chat app/],
    [{ ...good, HUB_PEOPLE: "ada" }, /HUB_PEOPLE has to be addresses/], [{ ...good, HUB_PEOPLE: "ada@example.org *@*" }, /HUB_PEOPLE has to be addresses/],
  ]) {
    const { code, out } = await start(env).done;
    assert.equal(code, 1);
    assert.match(out, /^The hub can't start: /);
    assert.match(out, why);
  }

  const run = start({ ...good, PORT: "0", BIND: "127.0.0.1" });
  t.after(() => run.child.kill("SIGKILL"));
  const port = await until(() => /"listening","port":(\d+)/.exec(run.said())?.[1], "it to listen"), health = async () => (await fetch(`http://127.0.0.1:${port}/health`)).json();
  await until(() => /This isn't one of Google Cloud's machines/.test(run.said()), "it to try");
  assert.deepEqual(await health(), { hub: "slash-rc", apps: { gchat: { bot: "slash-rc", where: "example.org", state: "connecting" } } });
  assert.equal((await fetch(`http://127.0.0.1:${port}/v1`)).status, 404);
  run.child.kill("SIGTERM");
  assert.equal((await run.done).code, 0);
  assert.deepEqual(run.said().trim().split("\n").slice(-2).map((l) => JSON.parse(l).event), ["stopping", "stopped"]);
  assert.equal(JSON.parse(fs.readFileSync(`${folder}/at-work.json`, "utf8")).over, true);

  const at = { HUB_STATE: h.dir }, a = await shared(t, h);
  assert.equal((await start({ HUB_STATE: folder }, "list").done).out, "No computer is linked.\n");
  const [id] = fs.readdirSync(h.dir).map((f) => /^([0-9a-f]{16})\.json$/.exec(f)?.[1]).filter(Boolean);
  assert.match((await start(at, "list").done).out, new RegExp(`^${id}  slack     U1  desk  linked 20\\d\\d-\\d\\d-\\d\\d\\n\\n1 computer\\. To take one away: unlink <id>\\n$`));
  assert.deepEqual(await start(at, "unlink", "../secret").done, { code: 1, out: "No computer with that id is linked.\n" });
  assert.match((await start({ HUB_STATE: `${folder}/none` }, "list").done).out, /ENOENT|no hub/);
  assert.match((await start(at, "account", "slack").done).out, /Run this in a terminal/);
  assert.match((await start(at, "account", "../x").done).out, /^Usage: account <slack \| teams \| /);
  assert.deepEqual(await start(at, "unlink", id).done, { code: 0, out: "Unlinked. If the hub is running, it cuts that computer off within a minute.\n" });
  await until(() => !a.store.all.length, "the computer to hear it");
});

// ---- limits, and what is kept

test("one computer can't use up the bot for everybody, and waits when it's told to", async (t) => {
  const h = await startHub(t, { env: { LIMIT_CALLS_PER_SEC: "2" } }), a = await shared(t, h), e = await shared(t, h, { who: EVE, sid: "borealis" }); // 50 at once, then 2 a second
  const x = await raw(h);
  await x.signIn({ key: a.service.key });
  const { kept } = a.store.threads[0], all = [];
  for (let i = 0; i < 3; i++) all.push(...(await Promise.all(Array.from({ length: 30 }, () => x.call("status", { thread: kept.ref, text: "x" })))));
  const slow = all.filter((r) => r.error);
  assert.ok(slow.length > 20 && slow.every((r) => r.error.code === "SLOW" && r.error.retryMs > 0), `${slow.length} refused`);
  const greedy = setInterval(() => x.call("status", { thread: kept.ref, text: "x" }), 5);
  t.after(() => clearInterval(greedy));
  a.s.typed("Later");
  e.s.typed("At once");
  await until(() => h.app.texts(e.thread).includes("computer: At once"), "somebody else's");
  await until(() => a.lines.includes("slack: couldn't post (SLOW)"), "hers to be told to wait");
  assert.ok(!h.app.texts(a.thread).includes("computer: Later"));
  clearInterval(greedy);
  await until(() => h.app.texts(a.thread).includes("computer: Later"), "hers, once there's room again");
  await until(() => h.log().includes("limit, calls, computer "), "a word in the log, about the computer and not the person");
});

test("a chat that is to be left alone for long is left alone by all of that person's computers", async (t) => {
  const h = await startHub(t), one = await rawFor(h, ADA, "one"), two = await rawFor(h, ADA, "two"), other = await rawFor(h, EVE, "other");
  const open = (x) => x.call("open", { card: HEAD }), { ref: thread } = await open(two);
  h.app.broken = Object.assign(new Error("she has blocked the bot"), { code: "blocked", retryMs: 300e3 });
  assert.deepEqual((await open(one)).error, { code: "blocked", retryMs: 300e3 });
  h.app.broken = null;
  const { error } = await open(two), had = h.app.calls.length;
  assert.ok(error.code === "blocked" && error.retryMs > 290e3 && error.retryMs <= 300e3, JSON.stringify(error));
  assert.ok((await open(other)).ref, "another person's isn't");
  assert.deepEqual([await two.call("status", { thread, text: "x" }), h.app.calls.slice(had)], [{}, ["open", "status"]], "nor is something else, which has limits of its own");
  await h.app.write(ADA, "link");
  assert.ok((await open(two)).ref, "she has written, so the bot can write to her");
  h.app.broken = Object.assign(new Error("again"), { code: "blocked", retryMs: 300e3 });
  assert.equal((await open(one)).error.code, "blocked");
  h.app.broken = null;
  await other.call("anew");
  assert.equal((await open(two)).error.code, "blocked", "it's not about somebody else's sessions");
  const [, shared] = await Promise.all([two.call("anew"), open(two)]); // both in one go
  assert.ok(shared.ref, "whoever shares a session is there as well");
  // What is over in a moment is between the chat app and the one who asked.
  h.app.broken = Object.assign(new Error("too fast"), { code: "slow", retryMs: 2000 });
  assert.equal((await open(one)).error.code, "slow");
  h.app.broken = null;
  assert.ok((await open(two)).ref);
});

test("the same request id at three computers: a press goes to the one whose prompt it is", async (t) => {
  const h = await startHub(t), all = {};
  for (const [name, who] of [["one", ADA], ["two", ADA], ["other", EVE]]) {
    const x = await rawFor(h, who, name), { ref: thread } = await x.call("open", { card: HEAD });
    await x.call("post", { thread, card: asks(name) });
    x.ws.on("message", (d) => { const { t: is, id } = JSON.parse(String(d)); if (is === "event") for (const what of ["got", "done"]) x.say({ t: what, id }); });
    all[name] = { x, who, post: h.app.find("ask"), presses: () => x.got.filter((m) => m.t === "event").map((m) => [m.value, m.who.id]) };
  }
  for (const name of ["other", "one", "two", "one"]) await h.app.press(all[name].who, all[name].post, "Allow once");
  assert.deepEqual(Object.values(all).map((c) => c.presses()), [[["r1:allow", "U1"], ["r1:allow", "U1"]], [["r1:allow", "U1"]], [["r1:allow", "U2"]]]);
});

test("several computers of one person share what a person may ask for", async (t) => {
  const h = await startHub(t, { env: { LIMIT_CALLS_PER_SEC: "1" } }), refused = []; // 25 at once for a computer, and 50 for a person
  for (const name of ["one", "two", "three"]) {
    const x = await rawFor(h, ADA, name), { ref } = await x.call("open", { card: { ...HEAD, title: name } });
    refused.push((await Promise.all(Array.from({ length: 24 }, () => x.call("status", { thread: ref, text: "x" })))).filter((r) => r.error?.code === "SLOW").length);
  }
  assert.deepEqual(refused.map((n) => n > 15), [false, false, true], `${refused}`);
});

test("while the chat app is slow, one person has only so much under way, and the others go on", async (t) => {
  const h = await startHub(t, { env: { LIMIT_CALLS_AT_ONCE: "10" } }), all = [];
  for (const [who, name] of [[ADA, "one"], [ADA, "two"], [EVE, "other"]]) {
    const x = await rawFor(h, who, name);
    all.push([x, (await x.call("open", { card: { ...HEAD, title: name } })).ref]);
  }
  let go = null;
  const slow = new Promise((r) => { go = r; }), call = h.app.call.bind(h.app);
  h.app.call = async (what) => { await slow; return call(what); };
  const asked = all.map(([x, thread]) => Array.from({ length: 8 }, () => x.call("status", { thread, text: "x" })));
  const refused = () => all.map(([x]) => x.got.filter((m) => m.error).map((m) => [m.error.code, m.error.retryMs]));
  await until(() => refused().flat().length === 6, "what is too much to be refused");
  assert.deepEqual(refused().map((r) => r.length), [0, 6, 0]);
  assert.ok(refused()[1].every(([code, ms]) => code === "SLOW" && ms === 2000));
  go();
  const got = await Promise.all(asked.map((a) => Promise.all(a)));
  assert.deepEqual(got.map((a) => a.filter((r) => !r.error).length), [8, 2, 8]);
  assert.deepEqual(await all[1][0].call("status", { thread: all[1][1], text: "x" }), {}, "and then there's room again");
});

test("whoever connects without a computer that is linked gets little room, and those who are linked keep theirs", async (t) => {
  const h = await startHub(t, { env: { LIMIT_CONNECTIONS: "12", LIMIT_UNKNOWN: "5" } }), { s, thread } = await shared(t, h);
  // They say nothing: the network with the most of them gives up its oldest, and not whoever came before or in between.
  const silent = [], flood = async (n) => { while (n--) silent.push(await raw(h, { address: `198.51.100.${silent.length}` })); };
  const before = await raw(h, { address: "203.0.113.1" });
  await flood(7);
  const between = await raw(h, { address: "192.0.2.77" });
  await flood(2);
  await until(() => silent.filter((x) => x.over).length === 6, "the oldest to go");
  assert.deepEqual([silent.map((x) => x.over), before.over, between.over], [[...Array(6).fill(1006), 0, 0, 0], 0, 0], "at once, and not because their time is up");
  s.typed("Still here");
  await until(() => h.app.texts(thread).includes("computer: Still here"), "the line");

  // When it's full, they make room for whoever comes next, and else it's full, and what is there stays.
  const full = await startHub(t, { env: { LIMIT_CONNECTIONS: "3" } }), c = await shared(t, full), quiet = [await raw(full), await raw(full)], e = await shared(t, full, { who: EVE, sid: "borealis", name: "laptop" });
  await until(() => quiet[0].over, "the first of them to go");
  assert.deepEqual([quiet.map((x) => x.over), full.hub.lines.size], [[1006, 0], 3]);
  assert.equal((await quiet[1].signIn()).t, "welcome");
  assert.deepEqual([(await raw(full)).refused, full.hub.lines.size], [429, 3]);
  await assert.rejects(computer(t, full, { times: { reach: 300 } }).chat.pair(), FULL);
  e.s.typed("There as well");
  await until(() => full.app.texts(e.thread).includes("computer: There as well"), "the line");
  c.s.typed("Here too");
  await until(() => full.app.texts(c.thread).includes("computer: Here too"), "the line");
});

test("strangers can't keep a new computer from being linked, however many places they take", async (t) => {
  const h = await startHub(t, { env: { LIMIT_STRANGERS: "4" } }), theirs = [], comes = async (address) => { const x = await raw(h, { address }); assert.equal((await x.signIn()).t, "welcome"); return x; };
  const flood = async (n) => { while (n--) theirs.push(await comes(`198.51.100.${theirs.length}`)); };
  const types = async (x, who) => { const { who: whose } = await x.call("link", { number: numberIn((await h.app.write(who, "link"))[0]) }); assert.equal(whose.id, who.id); };
  const ada = await comes("203.0.113.1");
  await flood(7);
  assert.deepEqual([theirs.map((x) => x.over), ada.over], [[...Array(4).fill(CLOSE.BUSY), 0, 0, 0], 0], "the network with the most of them gives up its oldest");
  // Whoever has typed a right number stays, from whatever network.
  await types(theirs[4], EVE);
  await flood(3);
  assert.deepEqual([theirs.map((x) => x.over), ada.over], [[...Array(4).fill(CLOSE.BUSY), 0, ...Array(3).fill(CLOSE.BUSY), 0, 0], 0]);
  // Only if they all have, there's no place left, and the terminal says so.
  for (const [x, who] of [[theirs[8], EVE], [theirs[9], EVE], [ada, ADA]]) await types(x, who);
  assert.equal(await (await raw(h)).signIn(), CLOSE.BUSY);
  const late = computer(t, h, { name: "tower", times: { reach: 300 } });
  await assert.rejects(late.chat.pair(), FULL);
  assert.equal((await ada.call("yes", { name: "desk" })).name, "desk");
  await late.link(EVE);
});

test("on Cloud Run an address is the one that Google saw, not one that somebody claims", async (t) => {
  const h = await startHub(t, { env: { K_SERVICE: "slash-rc-hub", LIMIT_STRANGERS: "3" } }), all = [];
  for (const from of ["198.51.100.1, 203.0.113.5", "192.0.2.1, 198.51.100.9", "203.0.113.7, 198.51.100.10", "192.0.2.3, 192.0.2.4"]) await (all[all.length] = await raw(h, { address: from })).signIn();
  assert.deepEqual(all.map((x) => x.over), [0, CLOSE.BUSY, 0, 0], "the network with the most of them makes room");
});

test("whatever a computer sends, it ends no more than its own connection", async (t) => {
  const h = await startHub(t), { s, thread, service } = await shared(t, h), key = service.key, big = { t: "call", id: "A".repeat(22), do: "status", text: "x".repeat(200e3) };
  for (const [what, m, code] of [
    ["not JSON", "hello", CLOSE.BAD], ["nothing", "null", CLOSE.BAD], ["binary", Buffer.from("{}"), CLOSE.BAD], ["no such thing", { t: "hello" }, CLOSE.BAD], ["a call without an id", { t: "call", do: "open" }, CLOSE.BAD],
    ["marks that aren't any", { t: "mine", threads: [], marks: ["x"], asks: [] }, CLOSE.BAD], ["too many of them", { t: "mine", threads: [], marks: Array.from({ length: 6000 }, () => "A".repeat(22)), asks: [] }, CLOSE.BAD], ["threads that aren't any", { t: "mine", threads: [{}], marks: [], asks: [] }, CLOSE.BAD], ["no list", { t: "mine" }, CLOSE.BAD], ["too much at once", "x".repeat(300e3), 1009],
  ]) {
    const x = await raw(h);
    await x.signIn({ key });
    x.say(m);
    assert.equal(await x.ended(), code, what);
  }
  const chatty = await raw(h);
  await chatty.signIn({ key });
  for (let i = 0; i < 8; i++) chatty.say(big);
  assert.equal(await chatty.ended(), CLOSE.LIMIT);
  const pings = await raw(h);
  await pings.signIn({ key });
  for (let i = 0; i < 60; i++) pings.ws.ping();
  assert.equal(await pings.ended(), 1006);
  const early = await raw(h);
  early.say({ t: "call", id: "A".repeat(22), do: "open" });
  assert.equal(await early.ended(), CLOSE.BAD, "before it has said who it is");
  // Deeply nested text can take over some versions of Node, so from strangers it isn't even read.
  const deep = await raw(h), later = await raw(h), more = [[[[[[[[1]]]]]]]];
  later.say({ t: "sign", app: "slack", more });
  assert.equal(await later.ended(), CLOSE.BAD);
  assert.equal((await deep.signIn()).t, "welcome");
  deep.say({ t: "call", id: "A".repeat(22), do: "link", number: "123456", more });
  assert.equal((await deep.call("link", { number: "123456" })).error.code, "WRONG");
  assert.equal(deep.got.filter((m) => m.t === "result").length, 1, "the other one has no answer");

  const x = await raw(h), { kept } = h.computer.store.threads[0], count = h.app.posts.size;
  await x.signIn({ key });
  const { notice, ...bare } = note("Nothing says what a notification may have of it"), another = asks("The button is another request's");
  another.buttons[0].value = "r2:allow";
  for (const card of [null, "text", { kind: "constructor" }, bare, another, HEAD]) assert.deepEqual(await x.call("post", { thread: kept.ref, card }), { error: { code: "BAD_CARD", never: true } });
  assert.deepEqual((await x.call("edit", { thread: kept.ref, ref: kept.ref, card: note("The first message stays the session's") })).error, { code: "BAD_CARD", never: true });
  for (const card of [note("x".repeat(401)), asks("x".repeat(60e3))]) assert.deepEqual(await x.call("post", { thread: kept.ref, card }), { error: { code: "TOO_LONG", never: true } });
  assert.equal(h.app.posts.size, count);
  const [{ id }] = h.bot.links.values();
  assert.match(h.log(), new RegExp(`"not done","app":"slack","computer":"${id}","what":"post","code":"BAD_CARD"`), "whoever runs the hub sees which one it was");
  s.typed("Still here");
  await until(() => h.app.texts(thread).includes("computer: Still here"), "the line");
});

test("neither the folder nor the log has a word, a name, an address, or whose something is", async (t) => {
  const h = await startHub(t, { env: { LIMIT_CALLS_PER_SEC: "2" } }), who = { id: "U0SECRET", team: "T1", name: "Ada Secretname", address: "secret.address@example.org" };
  const c = await shared(t, h, { who, sid: "secret-title", name: "desk" }), { s, thread } = c;
  s.typed("SECRETWORD typed");
  s.says("SECRETWORD answered");
  s.done();
  const asked = s.asks({ input: { command: "echo SECRETWORD" } }), card = await next(h, "ask");
  await h.app.write(who, "SECRETWORD written", { thread });
  await h.app.press(who, card, "Allow once");
  await asked.result;
  await h.app.write({ ...EVE, name: "SECRETWORD" }, "SECRETWORD");
  const { call } = h.app;
  h.app.call = async () => { throw Object.assign(new Error("SECRETWORD in secret-title for U0SECRET"), { code: "secret.address@example.org" }); }; // what a chat app answers can quote anything
  s.typed("SECRETWORD again");
  await until(() => h.log().includes('"not done"'), "a word about it");
  h.app.call = call;
  const x = await raw(h);
  await x.signIn({ key: c.service.key });
  await Promise.all(Array.from({ length: 70 }, () => x.call("status", { thread: "SECRETWORD", text: "SECRETWORD" })));
  h.wire.cut();
  await until(() => c.chat.state === "on", "the connection");
  await h.app.write(who, "unlink nobody");
  await h.hub.stop();
  const folder = fs.readdirSync(h.dir).map((f) => `${f}\n${fs.readFileSync(`${h.dir}/${f}`, "utf8")}`).join("\n"), own = c.lines.join("\n");
  for (const secret of [/SECRETWORD/i, /secret.?title/i, /Secretname/i, /secret\.address/i]) for (const [where, text] of Object.entries({ folder, log: h.log(), own })) assert.doesNotMatch(text, secret, where);
  assert.doesNotMatch(h.log(), /U0SECRET|192\.0\.2|127\.0\.0/);
  assert.match(folder, /"user": "U0SECRET"/, "the id is what it needs to know whose computer it is");
  assert.ok(h.lines.length > 5 && h.lines.every((l) => JSON.parse(l).event));
});
