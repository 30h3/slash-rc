// Everything that is connected to a computer, from its phones: a real daemon, a real relay, phones that run the app's own link code, and a company's hub with
// a chat app behind it that isn't one. test/connections.test.mjs has the rules one by one.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { Daemon, Phone, memory, sleep, until } from "../../test/support/daemon.mjs";
import { ADA, numberIn, startHub, titled } from "../../test/support/hub.mjs";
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
  // The tap at home, and the phone's second way in.
  const away = async (p) => {
    const { code } = await p.tap(), q = Phone.cloud(net);
    d.phones.push(q);
    await q.pair(code, "What it says itself");
    await until(() => p.cloud.mine, "the computer to have let it in");
    await q.connect();
    return q;
  };
  return { rig, h, d, net, link, away };
}
const ask = (p, method, route, body) => p.link.request(method, route, body), list = (p) => ask(p, "GET", "/api/connections");
const said = (promise) => promise.then((b) => b, (e) => `${e.status} ${e.code}`);
const news = (p) => p.events.filter((x) => x.e === "connections").length;

test("a phone that comes through Cloud sees what is connected, and ends it. One at home can't, until it comes from anywhere, too", async (t) => {
  const { h, d, net, link, away } = await start(t);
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
  assert.deepEqual([all.all, all.phones.map((p) => [p.name, p.me, p.ways]), all.sessions, all.others], [
    true, [["Kitchen browser", false, ["home"]], ["Ada's iPhone", false, ["home"]], ["Tablet", true, ["cloud"]], ["An app of before", false, ["cloud"]]], [{ sid: "borealis", title: "borealis", cwd: "/work/borealis", sees: true, places: ["cloud"] }], 1,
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

  // The iPhone had asked at home, while it couldn't do much. With its second way in it can, and hears so.
  assert.deepEqual([(await list(iphone)).all, news(iphone)], [false, 0]);
  const far = await away(iphone);
  await until(() => news(iphone), "the news to get to it");
  for (const p of [iphone, far]) assert.deepEqual((await list(p)).phones.filter((x) => x.me).map((x) => [x.id, x.name, x.ways]), [[id(iphone), "Ada's iPhone", ["home", "cloud"]]]);
  assert.deepEqual((await list(far)).sessions.map((s) => s.sid), ["atlas", "borealis"]);
  for (const x of [id(iphone), id(far)]) for (const p of [iphone, far]) assert.equal(await said(ask(p, "DELETE", `/api/devices/${x}`)), "409 self");

  assert.deepEqual(await ask(tablet, "DELETE", `/api/devices/${id(page)}`), { ok: true, unwritten: false });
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

test("a phone that is removed is out on both its ways at once, with its old keys as well; of two that remove each other, one stays", async (t) => {
  const { d, net, away } = await start(t);
  await d.session("atlas", { lines: LINES });
  await d.session("borealis", { scope: "cloud", lines: LINES });
  const iphone = await d.iphone(), far = await away(iphone), tablet = await d.cloudPhone(net, "Tablet");
  const keys = memory({ "slash-rc.device": iphone.storage.getItem("slash-rc.device"), "slash-rc.cloud": far.storage.getItem("slash-rc.cloud") });
  assert.deepEqual(await ask(tablet, "DELETE", `/api/devices/${iphone.link.id}`), { ok: true, unwritten: false });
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
  assert.deepEqual([both[winner], typeof both[1 - winner], [tablet, laptop][winner].link.live], [{ ok: true, unwritten: false }, "string", true]);
});

test("at home, what was sent on a stream that has ended changes nothing, and somebody else's stream doesn't help", async (t) => {
  const { d, net, away } = await start(t);
  await d.session("atlas", { lines: LINES });
  const iphone = await d.iphone(), other = await d.phone("Kitchen browser"), tablet = await d.cloudPhone(net, "Tablet");
  await away(iphone);
  const { saved } = iphone.link, late = iphone.link.stream, send = (stream, method, route, body) => said(iphone.link.post(saved, method, route, { ...body, stream }, { timeoutMs: 15e3 }));
  iphone.link.retry();
  await until(() => iphone.link.stream && iphone.link.stream !== late, "a new stream");
  for (const stream of [late, other.link.stream, "", undefined, "constructor"]) {
    assert.equal(await send(stream, "DELETE", `/api/devices/${tablet.link.id}`), "409 late", String(stream));
    assert.equal(await send(stream, "POST", "/api/sessions/atlas/places", { place: "phones", on: false }), "409 late", String(stream));
    assert.equal(await send(stream, "POST", "/api/chats/slack", { on: false }), "409 late", String(stream));
  }
  assert.deepEqual([(await list(iphone)).phones.length, (await list(iphone)).sessions.length], [3, 1]);
  assert.deepEqual(await send(iphone.link.stream, "DELETE", `/api/devices/${tablet.link.id}`), { ok: true, unwritten: false });
});
