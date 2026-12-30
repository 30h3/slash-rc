// Everything that is connected to a computer, from its phones: a real daemon, a real relay, phones that run the app's own link code, and a company's hub with
// a chat app behind it that isn't one. test/connections.test.mjs has the rules one by one.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { Daemon, Phone, memory, sleep, until } from "../../test/support/daemon.mjs";
import { base, find, run as runHook } from "../../test/support/hook.mjs";
import { ADA, numberIn, startHub, titled } from "../../test/support/hub.mjs";
import { Tool } from "../../test/support/tool.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { ORIGIN, Rig } from "./support.mjs";

const APP = `${ORIGIN}/`, LINES = [user(1, "Hello"), say(2, "m2", "Hi there.")];

async function start(t) {
  const rig = await Rig.start(), h = await startHub(t), net = { relay: rig.url, WebSocket, origin: ORIGIN };
  const d = await Daemon.start({ cloud: { relay: rig.url, app: APP }, chat: { hubs: { slack: h.url } } });
  t.after(async () => { await d.stop(); await rig.stop(); });
  // Somebody types /slash-rc slack, and the number that the bot gives them there.
  const link = async () => {
    await d.call("POST", "/local/chat/slack/pair", { command: "/slash-rc" }, { timeoutMs: 20e3 });
    await d.call("POST", "/local/confirm", { code: numberIn((await h.app.write(ADA, "link"))[0]) });
    const r = await d.call("POST", "/local/confirm", { code: "yes" });
    assert.ok(r.ok, r.message);
  };
  // The tap at home, and the phone's second way in. Whatever it says about itself with it changes nothing.
  const away = async (p, body = { own: true }) => {
    const { code } = await p.tap(body), q = Phone.cloud(net);
    d.phones.push(q);
    await q.pair(code, "What it says itself");
    await until(() => p.cloud.mine, "the computer to have let it in");
    await q.connect();
    return q;
  };
  const whose = (phone, own) => d.call("POST", "/local/whose", { phone, own }); // /slash-rc mine, and guest
  return { rig, h, d, net, link, away, whose };
}
const ask = (p, method, route, body) => p.link.request(method, route, body), list = (p) => ask(p, "GET", "/api/connections");
const said = (promise) => promise.then((b) => b, (e) => `${e.status} ${e.code}`);
const news = (p) => p.events.filter((x) => x.e === "connections").length;

test("a phone that comes through Cloud sees what is connected, and ends it. One at home can't, until it comes from anywhere, too, and is one's own", async (t) => {
  const { h, d, net, link, away, whose } = await start(t);
  await d.session("atlas", { lines: LINES });
  await d.session("borealis", { scope: "cloud", lines: LINES });
  await link();
  const page = await d.phone("Kitchen browser"), iphone = await d.iphone(), tablet = await d.cloudPhone(net, "Tablet"), older = await d.cloudPhone(net, "An app of before");

  const at = await list(page);
  assert.deepEqual([at.all, at.phones.map((p) => [p.name, p.me, p.here, p.ways]), at.sessions, Object.keys(at)], [
    false, [["Kitchen browser", true, true, ["home"]], ["Ada's iPhone", false, true, ["home"]]], [{ sid: "atlas", title: "atlas", cwd: "/work/atlas", sees: true, places: ["home"] }], ["all", "computer", "version", "phones", "sessions"],
  ]);
  const id = (p) => p.link.id, CHANGES = (who) => [["DELETE", `/api/devices/${id(who)}`, {}], ["POST", "/api/sessions/atlas/places", { place: "phones", on: false }], ["POST", "/api/sessions/atlas/places", { place: "slack", on: true }], ["POST", "/api/chats/slack", { on: false }]];
  for (const p of [page, iphone]) for (const c of CHANGES(tablet)) assert.equal(await said(ask(p, ...c)), "403 manage");

  const all = await list(tablet), [slack] = all.chats;
  assert.deepEqual([all.all, all.phones.map((p) => [p.name, p.me, p.own, p.ways]), all.sessions, all.others], [
    true, [["Kitchen browser", false, false, ["home"]], ["Ada's iPhone", false, false, ["home"]], ["Tablet", true, true, ["cloud"]], ["An app of before", false, true, ["cloud"]]], [{ sid: "borealis", title: "borealis", cwd: "/work/borealis", sees: true, places: ["cloud"] }], 1,
  ]);
  assert.deepEqual([slack.id, slack.name, slack.people.map((p) => p.name), Object.keys(slack), Object.keys(slack.people[0])], ["slack", "Slack", ["Ada"], ["id", "name", "state", "readers", "people"], ["id", "name", "lastSeen"]]);
  assert.doesNotMatch(JSON.stringify(all), /atlas|127\.0\.0\.1|U1|T1|B1|not-a-real/, "nothing of the session at home, and no address, person or key of the chat app");

  // As if somebody had typed /slash-rc slack in it.
  const quiet = news(tablet);
  assert.deepEqual(await ask(tablet, "POST", "/api/sessions/borealis/places", { place: "slack", on: true }), { ok: true, unwritten: false });
  const { ref: thread } = await titled(h, "borealis");
  await until(() => h.app.texts(thread).length, "its thread");
  await until(() => news(tablet) > quiet, "the news of it");
  await until(async () => (await list(tablet)).chats[0].state === "on", "the connection");
  assert.deepEqual((await list(tablet)).sessions[0].places, ["cloud", "slack"]);

  // The iPhone had asked at home, while it couldn't do much. With its second way in, and somebody's word that it is theirs, it can, and hears so.
  assert.deepEqual([(await list(iphone)).all, news(iphone)], [false, 0]);
  const far = await away(iphone);
  assert.deepEqual([(await list(iphone)).all, (await list(far)).all, news(iphone)], [false, false, 0]);
  assert.equal((await whose(id(iphone), true)).ok, true);
  await until(() => news(iphone) && news(far), "the news to get to it");
  for (const p of [iphone, far]) assert.deepEqual((await list(p)).phones.filter((x) => x.me).map((x) => [x.id, x.name, x.ways]), [[id(iphone), "Ada's iPhone", ["home", "cloud"]]]);
  assert.deepEqual((await list(far)).sessions.map((s) => s.sid), ["atlas", "borealis"]);
  for (const x of [id(iphone), id(far)]) for (const p of [iphone, far]) assert.equal(await said(ask(p, "DELETE", `/api/devices/${x}`)), "409 self");

  assert.deepEqual(await ask(tablet, "DELETE", `/api/devices/${id(page)}`), { ok: true, unwritten: false, closed: [] });
  await until(() => page.link.status.state === "unpaired", "it to hear that");
  assert.deepEqual([page.link.status.detail, page.storage.getItem("slash-rc.device")], ["removed on another phone", null]);
  assert.deepEqual(await ask(far, "POST", "/api/sessions/borealis/places", { place: "slack", on: false }), { ok: true, unwritten: false });
  await until(() => h.app.posts.get(thread).card.over, "the goodbye there");
  assert.deepEqual([...tablet.sessions.keys()], ["borealis"], "on the phones it goes on");

  assert.deepEqual(await ask(iphone, "POST", "/api/chats/slack", { on: false }), { ok: true, unwritten: false });
  assert.deepEqual((await list(tablet)).chats.map((c) => [c.id, c.people]), [["slack", []]]);
  assert.equal(await said(ask(tablet, "POST", "/api/sessions/borealis/places", { place: "slack", on: true })), "409 nobody");
  assert.equal(JSON.parse(fs.readFileSync(path.join(d.dir, "chat-slack.json"), "utf8")).account.hub, h.url, "what the bot needs stays on the computer");

  assert.deepEqual([news(older), older.link.live], [0, true], "an app that doesn't know any of this hears nothing of it");
  assert.doesNotMatch(d.logText().replace(/ cloud: "relay" has to look like .*/g, ""), /atlas|borealis|Ada|Tablet|Kitchen|An app of/);
  assert.match(d.logText(), /device removed \(removed on another phone\)\n(.*\n)*.*slack: turned off from a phone/);
});

test("whose a phone is: a number makes it one's own, with guest after it somebody else's, and a tap in the iPhone app says nothing about it. Typed later, it counts at once and stays", async (t) => {
  const { d, net, link, away, whose } = await start(t);
  await d.session("atlas", { lines: LINES });
  await d.session("borealis", { scope: "cloud", lines: LINES });
  await link();
  const type = (code) => d.call("POST", "/local/confirm", { code }, { timeoutMs: 15e3 });
  const status = async () => (await d.call("GET", "/local/status")).devices.filter((x) => x.via !== "slack").map((x) => [x.name, x.own]), written = () => Object.values(JSON.parse(fs.readFileSync(path.join(d.dir, "cloud.json"), "utf8")).relays)[0].phones.map((p) => [p.name, p.own]);
  const run = async (hook, words) => (await runHook(find("UserPromptExpansion", hook), base("atlas", "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: words }), { home: d.dir }).done).json;

  // It is said before the number is typed, wherever that is: beside the code in the terminal, on the page with it, and in another tool.
  const BEFORE = "As your own phone it can then see and end everything that is connected to this computer. For somebody else's, type: /slash-rc confirm <number> guest";
  const { systemMessage } = await run("command", "cloud pair"), page = fs.readFileSync(path.join(d.dir, "pair-cloud.html"), "utf8"), tool = await new Tool(d).share.command("cloud pair");
  assert.ok(systemMessage.includes(`\nYour phone then shows a 6-digit number. Type it here: /slash-rc confirm <number>\n${BEFORE}\n`), systemMessage);
  assert.ok(tool.lines.includes(BEFORE), tool.lines.join("\n"));
  assert.match(page.replace(/<[^>]+>/g, ""), /As your own phone it can then see and end everything that is connected to this computer\. For somebody else’s, type guest after the number\./);

  // With another word than that one nobody gets in, and it isn't a wrong number either: there could be as many of those as it takes to end the code.
  const zoe = Phone.cloud(net);
  d.phones.push(zoe);
  const paired = zoe.pair(await d.cloudCode(), "Zoe's phone"), number = await until(() => zoe.number, "the number");
  for (const words of ["gast", "guests", "quest", "as a guest", "guest please", "mine", "own"]) assert.deepEqual(await type(`${number} ${words}`), { ok: false, message: "Nobody was let in. Type the 6-digit number, and for somebody else's phone the word guest after it. Nothing else." }, words);
  const yes = await type(`${number.slice(0, 3)} ${number.slice(3)}  Guest `);
  assert.deepEqual([yes.ok, yes.message], [true, `Paired: Zoe's phone, as a guest. It sees and steers what you share with /slash-rc cloud, and nothing else. Is it yours? Type /slash-rc mine ${(await d.call("GET", "/local/status")).devices.find((x) => x.name === "Zoe's phone").id}.`]);
  await paired;
  await zoe.connect();
  const tablet = await d.cloudPhone(net, "Tablet"), iphone = await d.iphone("iPhone"), id = (p) => p.link.id;
  assert.deepEqual([await status(), written()], [[["iPhone", undefined], ["Zoe's phone", false], ["Tablet", true]], [["Zoe's phone", undefined], ["Tablet", true]]]);

  // A guest sees and steers what is shared with it, as today, and nothing else.
  const theirs = await list(zoe), CHANGES = [["DELETE", `/api/devices/${id(tablet)}`, {}], ["POST", "/api/sessions/borealis/places", { place: "phones", on: false }], ["POST", "/api/sessions/borealis/places", { place: "slack", on: true }], ["POST", "/api/chats/slack", { on: false }]];
  assert.deepEqual([theirs.all, Object.keys(theirs), theirs.phones.map((p) => [p.name, p.me, p.own, p.ways]), theirs.sessions], [false, ["all", "computer", "version", "phones", "sessions"], [["Zoe's phone", true, undefined, ["cloud"]], ["Tablet", false, undefined, ["cloud"]]], [{ sid: "borealis", title: "borealis", cwd: "/work/borealis", sees: true, places: ["cloud"] }]]);
  assert.doesNotMatch(JSON.stringify(theirs), /iPhone|slack|atlas/i);
  for (const change of CHANGES) assert.equal(await said(ask(zoe, change[0], change[1], { ...change[2], own: true })), "403 manage", change[1]);

  // Said later, at the computer. It counts at once, on the connection that is there.
  assert.deepEqual(await whose("zoe’s PHONE", true), { ok: true, message: "Zoe's phone counts as your own phone now. It sees and steers what you share with it, and can see and end everything else that is connected to this computer." });
  await until(() => news(zoe), "the news to get to it");
  const more = await list(zoe);
  assert.deepEqual([more.all, more.phones.map((p) => [p.name, p.own]), more.chats.map((c) => c.id), more.others], [true, [["iPhone", false], ["Zoe's phone", true], ["Tablet", true]], ["slack"], 1]);
  assert.equal((await whose(id(zoe), false)).message, "Zoe's phone counts as a guest now. It sees and steers what you share with it, and nothing else.");
  for (const change of CHANGES) assert.equal(await said(ask(zoe, ...change)), "403 manage", change[1]);
  await until(() => news(zoe) > 1, "it to hear of that, too");
  assert.deepEqual([(await list(zoe)).all, zoe.link.live, [...zoe.sessions.keys()]], [false, true, ["borealis"]]);

  // A tap makes a phone nobody's own, whatever it says with it, for a code as well as once it is in.
  const far = await away(iphone, { own: true });
  assert.deepEqual([(await list(iphone)).all, (await list(far)).all, (await list(far)).phones.map((p) => [p.name, p.me, p.ways])], [false, false, [["iPhone", true, ["home", "cloud"]]]]);
  assert.deepEqual([await iphone.tap({ own: true, have: id(far) }), (await list(iphone)).all, (await status())[0]], [{ on: true }, false, ["iPhone", false]]);
  assert.doesNotMatch(fs.readFileSync(path.join(d.dir, "devices.json"), "utf8"), /"own"/);
  // Somebody types it once, and it stays when that way is turned off and on. The same goes for a guest.
  const offAndOn = async (p, own) => {
    await ask(iphone, "POST", "/api/cloud", { on: false });
    await until(() => p.link.status.state === "unpaired", "that way to be closed");
    assert.deepEqual((await status())[0], ["iPhone", own], "as the computer lists it while it comes in at home only");
    return away(iphone);
  };
  assert.equal((await run("command", "mine iPhone")).reason, "slash-rc: iPhone counts as your own phone now. It sees and steers what you share with it, and can see and end everything else that is connected to this computer.");
  assert.deepEqual([(await list(iphone)).all, (await list(far)).all, await status()], [true, true, [["iPhone", true], ["Zoe's phone", false], ["Tablet", true]]]);
  const again = await offAndOn(far, true);
  assert.deepEqual([(await list(iphone)).all, (await list(again)).all], [true, true]);
  await run("command", "guest iPhone");
  assert.deepEqual([(await list(iphone)).all, (await list(again)).all], [false, false]);
  const third = await offAndOn(again, undefined);
  assert.deepEqual([(await list(iphone)).all, (await list(third)).all], [false, false]);

  // It is all as it was after a restart. One that an older version let in has no word about it, and is a guest.
  await d.kill();
  const file = path.join(d.dir, "cloud.json"), all = JSON.parse(fs.readFileSync(file, "utf8")), older = Object.values(all.relays)[0].phones.find((p) => p.name === "Tablet");
  assert.equal(older.own, true);
  delete older.own;
  fs.writeFileSync(file, JSON.stringify(all));
  await d.up();
  await until(() => [iphone, third, zoe, tablet].every((p) => p.link.live), "all to be back", 20e3);
  assert.deepEqual(await Promise.all([iphone, third, zoe, tablet].map(async (p) => (await list(p)).all)), [false, false, false, false]);
  const cli = await new Promise((r) => { execFile(path.join(d.dir, "slash-rc"), ["devices"], { env: { PATH: "/usr/bin:/bin" } }, (e, out) => r(out)); });
  assert.match(cli, /\nThrough slash-rc Cloud your own phones can see and end everything that is connected here, a guest gets what you share with it\. Change that with: \S+ guest <phone>, or \S+ mine <phone>\n$/);
  assert.deepEqual(cli.split("\n").filter((l) => l.startsWith("  ")).map((l) => l.replace(/^\s*\S+\s+/, "").replace(/ {2}paired .*/, "")), ["home   iPhone  guest", "cloud  Zoe's phone  guest", "cloud  Tablet  guest", "slack  Ada"]);
  assert.match((await new Tool(d).share.command("status")).lines.find((l) => l.startsWith("slash-rc Cloud:")), / · 3 phones paired, as guests$/);
  assert.equal((await whose("Tablet", true)).ok, true);
  assert.deepEqual([(await list(tablet)).all, (await list(tablet)).phones.map((p) => [p.name, p.own])], [true, [["iPhone", false], ["Zoe's phone", false], ["Tablet", true]]]);
  assert.doesNotMatch(d.logText().replace(/ cloud: "relay" has to look like .*/g, ""), /Zoe|Tablet|iPhone|atlas|borealis/);
});

test("what a phone has opened in a chat app: the computer says which phone it was, and closes it with that phone", async (t) => {
  const { h, d, net, link, away, whose } = await start(t);
  await d.session("borealis", { scope: "cloud", lines: LINES });
  await link();
  const tool = new Tool(d), cli = (...args) => new Promise((r) => { execFile(path.join(d.dir, "slash-rc"), args, { env: { PATH: "/usr/bin:/bin" } }, (e, out) => r(out)); });
  const iphone = await d.iphone("iPhone"), far = await away(iphone), tablet = await d.cloudPhone(net, "Tablet"), id = (p) => p.link.id, on = async (p, sid) => assert.deepEqual(await ask(p, "POST", `/api/sessions/${sid}/places`, { place: "slack", on: true }), { ok: true, unwritten: false });
  const over = async (title) => { const { ref } = await titled(h, title); return until(() => h.app.posts.get(ref).card.over, `the goodbye in ${title}`); }, opened = async (p = tablet) => (await list(p)).sessions.map((s) => [s.title, s.places.includes("slack"), s.opened]);

  assert.equal((await whose(id(iphone), true)).ok, true);
  await tool.share.command("cloud");
  await on(far, "borealis");
  await on(far, tool.sid);
  await titled(h, "borealis");
  assert.deepEqual(await opened(), [["borealis", true, { slack: id(iphone) }], ["atlas", true, { slack: id(iphone) }]]);
  // It is kept over a restart.
  await d.kill();
  await d.up();
  await tool.share.command("cloud");
  await until(() => [iphone, far, tablet].every((p) => p.link.live), "all to be back", 20e3);
  assert.match((await tool.share.command("status")).lines[0], /^Remote control is on for this session, through slash-rc Cloud and in Slack\. It was opened in Slack from iPhone\.$/);
  const status = await cli("status");
  assert.equal(status.match(/opened in Slack from iPhone/g)?.length, 2, status);
  assert.match(await cli("skill", "borealis", "status"), /ON for this session, through slash-rc Cloud and in Slack\. It was opened in Slack from iPhone\. /);

  // Somebody types it in one of them, and that one is theirs from then on.
  await tool.share.command("slack");
  assert.deepEqual(await opened(), [["borealis", true, { slack: id(iphone) }], ["atlas", true, undefined]]);
  assert.equal((await tool.share.command("guest iPhone")).lines[0], "iPhone counts as a guest now. It sees and steers what you share with it, and nothing else. What it had opened in a chat app is closed there: borealis in Slack.");
  assert.equal(await over("borealis"), "the phone that had opened it here may not do that any more");
  assert.deepEqual(await opened(), [["borealis", false, undefined], ["atlas", true, undefined]]);

  // Its owner's again. Then that way in is turned off and on: it is still paired, and still theirs. Unpaired at home, by itself, it is neither.
  await tool.share.command("mine iPhone");
  await on(far, "borealis");
  await ask(iphone, "POST", "/api/cloud", { on: false });
  await until(() => far.link.status.state === "unpaired", "that way to be closed");
  assert.deepEqual((await opened())[0], ["borealis", true, { slack: id(iphone) }]);
  await away(iphone, {});
  assert.deepEqual((await opened())[0], ["borealis", true, { slack: id(iphone) }]);
  await ask(iphone, "DELETE", "/api/devices/me");
  await until(async () => !(await opened())[0][1], "that place to be closed");
  assert.deepEqual((await opened())[0], ["borealis", false, undefined]);

  // Removed on another phone, which hears what was closed with it, and at the computer.
  const laptop = await d.cloudPhone(net, "Laptop");
  await on(laptop, "borealis");
  assert.deepEqual(await ask(tablet, "DELETE", `/api/devices/${id(laptop)}`), { ok: true, unwritten: false, closed: [{ sid: "borealis", title: "borealis", place: "slack" }] });
  const last = await titled(h, "borealis");
  await on(tablet, "borealis");
  await until(async () => (await titled(h, "borealis")) !== last, "its thread");
  assert.equal(await cli("unpair", id(tablet)), "Unpaired. It can't connect any more, and its notifications have stopped. What it had opened in a chat app is closed there: borealis in Slack.\n");
  assert.equal(await over("borealis"), "the phone that had opened it here was removed");
  assert.doesNotMatch(await cli("status"), /opened in Slack/);
  // With the last person nothing is shared there any more, also what somebody had typed.
  const ada = (await d.call("GET", "/local/status")).devices.find((x) => x.via === "slack").id;
  assert.equal(await cli("unpair", ada), "Unpaired. It can't connect any more, and its notifications have stopped. Nobody is let in to Slack now, so what was shared there isn't any more: atlas.\n");
  assert.match((await tool.share.command("status")).lines[0], /^Remote control is on for this session, through slash-rc Cloud\.$/);
  assert.doesNotMatch(d.logText().replace(/ cloud: "relay" has to look like .*/g, ""), /Tablet|iPhone|Laptop|atlas|borealis/);
});

test("a phone that is removed is out on both its ways at once, with its old keys as well; of two that remove each other, one stays", async (t) => {
  const { d, net, away } = await start(t);
  await d.session("atlas", { lines: LINES });
  await d.session("borealis", { scope: "cloud", lines: LINES });
  const iphone = await d.iphone(), far = await away(iphone), tablet = await d.cloudPhone(net, "Tablet");
  const keys = memory({ "slash-rc.device": iphone.storage.getItem("slash-rc.device"), "slash-rc.cloud": far.storage.getItem("slash-rc.cloud") });
  assert.deepEqual(await ask(tablet, "DELETE", `/api/devices/${iphone.link.id}`), { ok: true, unwritten: false, closed: [] });
  await until(() => [iphone, far].every((p) => p.link.status.state === "unpaired"), "both to hear that");

  const old = new Phone(`http://127.0.0.1:${d.port}`, { storage: keys }), oldFar = Phone.cloud(net, { storage: keys });
  d.phones.push(old, oldFar);
  assert.ok(old.link.paired && oldFar.link.paired, "it has them still");
  oldFar.link.start();
  assert.equal(await said(ask(old, "GET", "/api/connections")), "401 unpaired");
  await until(() => oldFar.link.status.detail, "the relay's answer");
  assert.match(oldFar.link.status.detail, /isn't connected.*If you removed this phone there, pair it again/);
  assert.equal(oldFar.link.live, false);

  const laptop = await d.cloudPhone(net, "Laptop"), both = await Promise.all([said(ask(tablet, "DELETE", `/api/devices/${laptop.link.id}`)), said(ask(laptop, "DELETE", `/api/devices/${tablet.link.id}`))]);
  await until(() => [tablet, laptop].some((p) => p.link.status.state === "unpaired"), "one of them to be out");
  await sleep(200);
  const { devices } = await d.call("GET", "/local/status"), winner = devices[0].name === "Tablet" ? 0 : 1;
  assert.equal(devices.length, 1);
  assert.deepEqual([both[winner], typeof both[1 - winner], [tablet, laptop][winner].link.live], [{ ok: true, unwritten: false, closed: [] }, "string", true]);
});

test("at home, what was sent on a stream that has ended changes nothing, and somebody else's stream doesn't help", async (t) => {
  const { d, net, away, whose } = await start(t);
  await d.session("atlas", { lines: LINES });
  const iphone = await d.iphone(), other = await d.phone("Kitchen browser"), tablet = await d.cloudPhone(net, "Tablet");
  await away(iphone);
  await whose(iphone.link.id, true);
  const { saved } = iphone.link, late = iphone.link.stream, send = (stream, method, route, body) => said(iphone.link.post(saved, method, route, { ...body, stream }, { timeoutMs: 15e3 }));
  iphone.link.retry();
  await until(() => iphone.link.stream && iphone.link.stream !== late, "a new stream");
  for (const stream of [late, other.link.stream, "", undefined, "constructor"]) {
    assert.equal(await send(stream, "DELETE", `/api/devices/${tablet.link.id}`), "409 late", String(stream));
    assert.equal(await send(stream, "POST", "/api/sessions/atlas/places", { place: "phones", on: false }), "409 late", String(stream));
    assert.equal(await send(stream, "POST", "/api/chats/slack", { on: false }), "409 late", String(stream));
  }
  assert.deepEqual([(await list(iphone)).phones.length, (await list(iphone)).sessions.length], [3, 1]);
  assert.deepEqual(await send(iphone.link.stream, "DELETE", `/api/devices/${tablet.link.id}`), { ok: true, unwritten: false, closed: [] });
});

// A command of the model's may read every file and use the network, without a question. In devices.json is the key that such an iPhone has at home.
test("a program on the computer that has an iPhone's key from the file can end and open nothing with it, also where config.json lets it in", async (t) => {
  const { h, d, net, link, away, whose } = await start(t), iphone = await d.iphone(), far = await away(iphone), tablet = await d.cloudPhone(net, "Tablet");
  await whose(iphone.link.id, true);
  await d.session("atlas", { lines: LINES });
  await link();
  iphone.close();
  await d.kill();
  d.config = { ...d.config, pairFrom: ["192.0.2.0/24"], allowFrom: ["127.0.0.1/32"] }; // as for a proxy, or a VPN that ends in a program here
  await d.up();
  await until(() => far.link.live && tablet.link.live, "the phones to be back", 20e3);
  const { key } = JSON.parse(fs.readFileSync(path.join(d.dir, "devices.json"), "utf8")).find((x) => x.id === iphone.link.id);
  const program = new Phone(`http://127.0.0.1:${d.port}`, { storage: memory({ "slash-rc.device": JSON.stringify({ id: iphone.link.id, key }) }) });
  d.phones.push(program);
  await program.connect();
  assert.equal((await list(program)).all, true);
  for (const [method, route, body] of [["DELETE", `/api/devices/${tablet.link.id}`], ["POST", "/api/sessions/atlas/places", { place: "phones", on: false }], ["POST", "/api/sessions/atlas/places", { place: "slack", on: true }], ["POST", "/api/chats/slack", { on: false }], ["POST", "/api/cloud", { on: true }]]) {
    assert.equal(await said(ask(program, method, route, body)), "403 network", route);
  }
  assert.deepEqual([(await list(far)).phones.length, (await list(far)).chats[0].people.length, (await list(far)).sessions.map((s) => s.places), h.app.posts.size], [2, 1, [["home"]], 0]);
  assert.deepEqual(await ask(far, "POST", "/api/sessions/atlas/places", { place: "slack", on: true }), { ok: true, unwritten: false }, "the phone itself can, through Cloud");
});
