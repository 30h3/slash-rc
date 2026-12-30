// One bot for a whole company: a real hub, real connections to it, and the real bridge on each computer. Only the chat app is a stand-in.
// What the bridge itself has to do is in test/chat.test.mjs, and test/hub-bridge.test.mjs runs that through a hub as well.
import "./support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { isNobodys } from "../relay/src/limits.mjs";
import { CLOSE, MARK } from "../lib/chat/hub.mjs";
import { fakeSession } from "./support/chat.mjs";
import { sleep, tempDir, until } from "./support/daemon.mjs";
import { ADA, EVE, HEAD, asks, brings, broken, computer, heard, linked, next, note, numberIn, pictures, raw, rawFor, shared, startHub, titled } from "./support/hub.mjs";

const FULL = { status: 503, message: "The hub is full right now. Try again in a few minutes." };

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
  assert.equal(await yes(ADA), "LATE", "there was no number");
  for (const who of [EVE, ADA]) {
    await x.call("link", { number: numberIn((await h.app.write(who, "link"))[0]) });
    for (const other of [who === ADA ? EVE : ADA, { ...who, team: "T2" }, { id: who.id }, null, "U1", 7]) assert.equal(await yes(other), "OTHER");
  }
  assert.equal(linked(h).length, 3);
  assert.deepEqual(await yes(ADA), { name: "tower", who: ADA });
  assert.deepEqual([await yes(ADA), await yes(EVE)], [{ name: "tower", who: { id: ADA.id, team: ADA.team } }, "LATE"], "asked again, because the answer got lost");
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

test("a pairing that ends while the hub still answers lets nobody in, at the computer or at the hub", async (t) => {
  const h = await startHub(t), c = computer(t, h), { accept } = h.bot;
  for (const before of [null, EVE]) { // nobody is linked yet, and somebody is, with a session that is shared there
    if (before) {
      await c.link(before);
      fakeSession(c.core);
      await titled(h, "atlas");
    }
    await c.chat.pair();
    await c.chat.confirm(await c.number());
    h.bot.accept = (...how) => { c.chat.pairing.end("replaced"); return accept.apply(h.bot, how); };
    const { ok, message } = await c.chat.confirm("yes");
    h.bot.accept = accept;
    assert.deepEqual([ok, message, c.store.all, c.core.sessions.size], [false, "That has ended meanwhile, so nothing was linked. Type /slash-rc slack pair to start again.", [], 0]);
    await until(() => !linked(h).length, "the hub to know that as well");
  }
  await c.link();
  assert.deepEqual([c.store.all.length, linked(h).length], [1, 1], "and the next one counts");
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
  h.hub.times.number = 1000; // or the first are over before the last are there
  const all = await Promise.all(Array.from({ length: 310 }, (_, i) => h.app.write({ ...EVE, id: `V${i}` }, "link")));
  assert.ok(all.slice(0, 290).every(([said]) => numberIn(said)) && all.slice(301).every(([said]) => /^Too many people are linking a computer/.test(said)), "each number makes it easier to guess one");
  await sleep(1050);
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

  // Nothing is shared there any more. The same computer can be linked again, also to somebody else, and starts from nothing.
  assert.equal(a.core.get("atlas"), null);
  await a.link(EVE);
  await sleep(300);
  assert.notEqual(h.app.posts.get(h.app.find("session").ref).card.to.id, EVE.id, "what was shared for somebody else isn't for her");
  fakeSession(a.core, "cirrus");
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

test("taken away right before slash-rc was gone: at the next start each of their threads says that it is over, and after that the hub hears it", async (t) => {
  const h = await startHub(t), dir = tempDir(), sids = ["atlas", "borealis", "cirrus"], one = await shared(t, h, { dir }), heads = () => sids.map((sid) => [...h.app.posts.values()].find((p) => p.card.kind === "session" && p.card.title === sid)?.card.over);
  for (const sid of sids.slice(1)) fakeSession(one.core, sid);
  await until(() => one.store.threads.filter((x) => x.kept.ref).length === 3, "a thread for each");
  h.wire.shut = true;
  await broken(h);
  one.core.revoke(one.store.all[0].id);
  one.rest();
  h.wire.shut = false;
  assert.deepEqual([heads(), linked(h).length, one.store.threads.length], [Array(3).fill(undefined), 1, 3]);

  const two = computer(t, h, { dir });
  two.chat.lookBack();
  await until(() => !linked(h).length, "the hub to hear it");
  assert.deepEqual([heads(), two.store.threads], [Array(3).fill("it ended, or was turned off"), []]);
  two.rest();
  // Once the hub knows, nothing can be changed there from here. What couldn't be said by then is forgotten, or each start would connect for it.
  two.store.keep(Object.assign(two.store.thread("nobody", "dorado"), { ref: "a-thread-of-before" }));
  const three = computer(t, h, { dir });
  three.chat.lookBack();
  await until(() => !three.store.threads.length, "it to be forgotten");
});

test("a computer that is stopped, or linked to somebody else, while its threads still say that they are over: it doesn't come back for the rest, and they stay linked", async (t) => {
  const h = await startHub(t), { app } = h, { call } = app;
  for (const then of ["stopped", "linked"]) {
    const dir = tempDir(), one = await shared(t, h, { dir, sid: then }), number = await one.number(EVE);
    h.wire.shut = true;
    await broken(h);
    one.core.revoke(one.store.all[0].id);
    one.rest();
    h.wire.shut = false;
    let go = null;
    app.call = async (what) => { if (what === "edit") await new Promise((r) => { go = r; }); return call.call(app, what); };
    const two = computer(t, h, { dir }), { service } = two, { answer } = service, on = () => { app.call = call; go(); };
    two.chat.lookBack();
    await until(() => go, "the first of it to be under way");
    if (then === "stopped") {
      two.stop();
      on();
      await sleep(100);
      assert.equal(service.wanted, false);
      continue;
    }
    await two.chat.pair();
    assert.ok((await two.chat.confirm(number)).ask);
    // It is over just when the hub has linked Eve and this computer doesn't know that yet.
    service.answer = async (m) => { if (m.id === [...service.calls.values()].find((c) => c.message.do === "yes")?.message.id) { on(); await sleep(50); } return answer.call(service, m); };
    assert.ok((await two.chat.confirm("yes")).ok);
    await sleep(100);
    assert.deepEqual([linked(h).length, two.store.all.map((p) => p.name)], [1, ["Eve"]]);
  }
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
  await h.app.press(ADA, post, "Allow once");
  await h.app.write(ADA, "for my eyes only", { thread: a.thread });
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

test("files go ahead of their message: only a computer's own, only whole, and only what the chat app takes", async (t) => {
  const h = await startHub(t), x = await rawFor(h, ADA, "desk"), other = await rawFor(h, EVE, "tower"), bytes = crypto.randomBytes(900);
  const { ref: thread } = await x.call("open", { card: HEAD }), { ref: hers } = await other.call("open", { card: HEAD }), had = h.app.calls.length;
  const post = async (card, parcel, from = x, to = thread) => (await from.call("post", { thread: to, card, parcel })).error || "posted", never = (code) => ({ code, never: true });
  const parcel = await brings(x, bytes), like = (more) => { const c = pictures(900); Object.assign(c.files[0], more); return c; };
  for (const [what, card, code] of [
    ["less than came", pictures(500, 300), "BAD_PARCEL"], ["more than came", pictures(500, 500), "BAD_PARCEL"], ["more than fit into a message", pictures(200, 200, 200, 200, 100), "BAD_PARCEL"],
    ["a film that the app doesn't show", like({ as: "film", type: "video/webm" }), "BAD_PARCEL"], ["nor this as a picture", like({ type: "image/webp" }), "BAD_PARCEL"], ["too many words", { ...pictures(900), text: "x".repeat(101) }, "BAD_PARCEL"],
    ["a line for the header of a request", like({ type: "image/png\r\nx-more: 1" }), "BAD_CARD"], ["something else", like({ as: "folder" }), "BAD_CARD"], ["no files at all", note("Hello"), "BAD_CARD"],
  ]) assert.deepEqual(await post(card, parcel), never(code), what);
  assert.deepEqual(await post(pictures(900)), never("BAD_CARD"), "and none that nobody has brought");
  assert.deepEqual(await post(pictures(900), parcel, other, hers), { code: "NO_PARCEL" }, "nobody else's");
  assert.deepEqual(h.app.calls.slice(had), [], "nothing of that got to the chat app");
  const { ref } = await x.call("post", { thread, card: pictures(500, 400), parcel }), sum = (...of) => crypto.createHash("sha256").update(bytes.subarray(...of)).digest("hex");
  assert.deepEqual([h.app.find("files").ref, h.app.find("files").sums], [ref.slice(MARK), [sum(0, 500), sum(500, 900)]]);
  assert.deepEqual(await post(pictures(500, 400), parcel), { code: "NO_PARCEL" }, "once, and then they're gone");
  assert.deepEqual((await x.call("edit", { thread, ref, card: pictures(900) })).error, never("BAD_CARD"), "a message that is there doesn't turn into them");

  // A connection that broke makes a computer say something again. What is missing in the middle is never made up.
  const again = crypto.randomBytes(16).toString("base64url"), piece = async (at, more = {}) => (await x.call("parcel", { parcel: again, at, of: 900, data: bytes.toString("base64", at, at + 400), ...more })).error || "taken";
  assert.deepEqual(await piece(400), { code: "NO_PARCEL" });
  assert.deepEqual([await piece(0), await piece(0)], ["taken", "taken"]);
  for (const [at, more] of [[800], [-1], [0.5], [400, { of: 901 }], [400, { data: "" }], [400, { data: 7 }], [400, { data: bytes.toString("base64") }], [200, { data: bytes.toString("base64", 200, 600) }]]) assert.deepEqual(await piece(at, more), never("BAD_PARCEL"), `${at} ${JSON.stringify(more || "")}`);
  assert.deepEqual(await post(pictures(400), again), never("BAD_PARCEL"), "not before all of it is here");
  assert.deepEqual([await piece(400), await piece(800)], ["taken", "taken"]);
  assert.equal(await post(pictures(900), again), "posted");
  assert.deepEqual(h.app.find("files").sums, [sum()]);
});

test("a file that is on its way when its computer is unlinked doesn't get into the chat any more", async (t) => {
  const h = await startHub(t), { s, core, thread } = await shared(t, h);
  let signal;
  h.app.files = (_, its) => new Promise((_, no) => { signal = its; its.addEventListener("abort", () => no(new Error("stopped"))); });
  s.shows([core.shown.add("plan.png")]);
  await until(() => signal, "the file to be on its way");
  assert.match((await h.app.write(ADA, "unlink desk"))[0], /It can't see or write anything here any more/);
  await until(() => signal.aborted, "the hub to end that");
  assert.ok(!h.app.in(thread).some((p) => p.card.kind === "files"));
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

test("files take up only so much of the hub's memory, one person has half of that at most, and what nobody posts makes room", async (t) => {
  const files = { most: 10, caption: 100, mixed: true, picture: { types: ["image/png"], bytes: 20e6, px: 4000 }, film: { types: ["video/mp4"], bytes: 1e9 }, file: { bytes: 2e9, most: 1 } }, most = 500e3;
  const h = await startHub(t, { env: { LIMIT_FILES_MB: "1" }, times: { parcel: 500 }, options: { limits: { text: 400, ask: 1200, files } } }), BEA = { id: "U3", team: "T1", name: "Bea", address: "bea@example.org" };
  const one = await rawFor(h, ADA, "one"), two = await rawFor(h, ADA, "two"), eve = await rawFor(h, EVE, "tower"), bea = await rawFor(h, BEA, "den");
  assert.deepEqual(one.got.find((m) => m.t === "welcome").limits, { text: 400, ask: 1200, files: { ...files, together: most, picture: { ...files.picture, bytes: most }, film: { ...files.film, bytes: most }, file: { bytes: most, most: 1 } } }, "the computer hears what goes through");
  const begins = async (x, of) => (await x.call("parcel", { parcel: crypto.randomBytes(16).toString("base64url"), at: 0, of, data: "AAAA" })).error || "taken", slow = { code: "SLOW", retryMs: 2000 };
  assert.deepEqual(await begins(one, most + 1), { code: "TOO_LONG", never: true });
  assert.equal(await begins(one, most), "taken");
  assert.deepEqual(await begins(two, 100), slow, "she has her half");
  assert.equal(await begins(eve, most), "taken");
  assert.deepEqual(await begins(bea, 100), slow, "and now it's full");
  assert.equal(await begins(one, 100e3), "taken", "a computer's next files take the place of those before");
  assert.equal(await begins(bea, 400e3), "taken");
  assert.deepEqual(await begins(two, 100), slow);
  await until(async () => await begins(two, most) === "taken", "room, once nothing more came of the others for a while");
  await until(() => /"limit, files, computer [0-9a-f]{16}":/.test(h.log()), "a word in the log, about the computer and not the person");
  const parcel = crypto.randomBytes(16).toString("base64url"), crumb = (n) => bea.call("parcel", { parcel, at: 3 * n, of: 1000, data: "AAAA" });
  for (let n = 0; n <= 20; n++) assert.deepEqual(await crumb(n), {});
  assert.deepEqual(await crumb(21), { error: { code: "BAD_PARCEL", never: true } }, "each piece takes up some as well, however small it is");

  // Whoever runs the hub may want none at all.
  const none = await startHub(t, { env: { LIMIT_FILE_MB: "0" } }), c = await shared(t, none);
  c.s.shows([c.core.shown.add("home.png")], { text: "Home" });
  await until(() => none.app.texts(c.thread).includes("note: Example sent home.png (500 bytes). It's on your computer and in the slash-rc app."), "a line instead");
  assert.equal(none.app.find("files"), undefined);
});

test("files leave room for everything else: after a few megabytes they have to go slowly, and whoever doesn't wait is cut off", async (t) => {
  const h = await startHub(t, { env: { LIMIT_FILE_KB_PER_SEC: "10" }, options: { limits: { text: 400, ask: 1200, files: { most: 1, caption: 0, picture: { types: ["image/png"], bytes: 8e6 } } } } }), x = await rawFor(h, ADA, "desk");
  const { ref: thread } = await x.call("open", { card: HEAD }), parcel = crypto.randomBytes(16).toString("base64url"), piece = 48 * 1024, bytes = Buffer.alloc(piece).toString("base64");
  const body = (n) => ({ parcel, at: n * piece, of: 100 * piece, data: bytes });
  for (let n = 0; n < 65; n++) assert.deepEqual(await x.call("parcel", body(n)), {});
  const first = await Promise.race([x.call("parcel", body(65)).then(() => "the next piece"), sleep(5).then(() => x.call("status", { thread, text: "x" })).then(() => "something else")]);
  assert.equal(first, "something else");
  for (let n = 0; n < 200; n++) x.say({ t: "call", id: `flood-${String(n).padStart(16, "0")}`, do: "parcel", ...body(0) });
  assert.equal(await x.ended(), CLOSE.LIMIT);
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
  for (const [who, n] of [[{ key }, 40], [{}, 8]]) { // one that is linked has files to send, others don't
    const chatty = await raw(h);
    await chatty.signIn(who);
    for (let i = 0; i < n; i++) chatty.say(big);
    assert.equal(await chatty.ended(), CLOSE.LIMIT);
  }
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
