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
import { ONLY_YOURS } from "../../lib/cloud/words.mjs";
import { canDo } from "../../web/words.js";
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
  // "Manage … from this phone": the phone asks for a number and shows it, and somebody types that here.
  const own = async (p) => d.call("POST", "/local/confirm", { code: (await ask(p, "POST", "/api/own")).number });
  return { rig, h, d, net, link, away, own };
}
const ask = (p, method, route, body) => p.link.request(method, route, body), list = (p) => ask(p, "GET", "/api/connections");
const said = (promise) => promise.then((b) => b, (e) => `${e.status} ${e.code}`);
const news = (p) => p.events.filter((x) => x.e === "connections").length;

test("a phone that comes through Cloud sees what is connected, and ends it. One at home can't, until it comes from anywhere, too, and is one's own", async (t) => {
  const { h, d, net, link, away, own } = await start(t);
  await d.session("atlas", { lines: LINES });
  await d.session("borealis", { scope: "cloud", lines: LINES });
  await link();
  const page = await d.phone("Kitchen browser"), iphone = await d.iphone(), tablet = await d.cloudPhone(net, "Tablet"), older = await d.cloudPhone(net, "An app of before");

  const at = await list(page);
  assert.deepEqual([at.all, at.phones.map((p) => [p.name, p.me, p.here, p.ways]), at.sessions, Object.keys(at)], [
    false, [["Kitchen browser", true, true, ["home"]], ["Ada's iPhone", false, true, ["home"]]], [{ sid: "atlas", title: "atlas", cwd: "/work/atlas", sees: true, places: ["home"] }], ["all", "computer", "version", "phones", "sessions"],
  ]);
  const id = (p) => p.link.id, CHANGES = (who) => [["DELETE", `/api/devices/${id(who)}`, {}], ["POST", "/api/sessions/atlas/places", { place: "phones", on: false }], ["POST", "/api/sessions/atlas/places", { place: "slack", on: true }], ["POST", "/api/chats/slack", { on: false }]];
  for (const p of [page, iphone]) for (const c of [...CHANGES(tablet), ["POST", "/api/own", { own: true }]]) assert.equal(await said(ask(p, ...c)), "403 manage");

  const all = await list(tablet), [slack] = all.chats;
  assert.deepEqual([all.all, all.phones.map((p) => [p.name, p.me, p.own, p.ways]), all.sessions, all.others], [
    true, [["Kitchen browser", false, false, ["home"]], ["Ada's iPhone", false, false, ["home"]], ["Tablet", true, true, ["cloud"]], ["An app of before", false, true, ["cloud"]]], [{ sid: "borealis", title: "borealis", cwd: "/work/borealis", sees: true, places: ["cloud"] }], 1,
  ]);
  assert.deepEqual([slack.id, slack.name, slack.people.map((p) => p.name), Object.keys(slack), Object.keys(slack.people[0])], ["slack", "Slack", ["Ada"], ["id", "name", "state", "readers", "people"], ["id", "name", "lastSeen"]]);
  assert.doesNotMatch(JSON.stringify(all), /atlas|127\.0\.0\.1|\b(?:U1|T1|B1)\b|not-a-real/, "nothing of the session at home, and no address, person or key of the chat app");

  // As if somebody had typed /slash-rc slack in it.
  const quiet = news(tablet);
  assert.deepEqual(await ask(tablet, "POST", "/api/sessions/borealis/places", { place: "slack", on: true }), { ok: true, unwritten: false });
  const { ref: thread } = await titled(h, "borealis");
  await until(() => h.app.texts(thread).length, "its thread");
  await until(() => news(tablet) > quiet, "the news of it");
  await until(async () => (await list(tablet)).chats[0].state === "on", "the connection");
  assert.deepEqual((await list(tablet)).sessions[0].places, ["cloud", "slack"]);

  // The iPhone had asked at home, while it couldn't do much. With its second way in, and once somebody has typed its number, it can, and hears so.
  assert.deepEqual([(await list(iphone)).all, news(iphone)], [false, 0]);
  const far = await away(iphone);
  assert.deepEqual([(await list(iphone)).all, (await list(far)).all, news(iphone)], [false, false, 0]);
  assert.equal((await own(iphone)).ok, true);
  await until(() => news(iphone) && news(far), "the news to get to it");
  const may = (p) => p.events.filter((x) => x.e === "manages").map((x) => x.d);
  for (const p of [iphone, far]) assert.deepEqual(may(p).map(({ letin, ...x }) => x), [{ on: true, suggestions: [], orders: [] }], "without a new connection");
  assert.deepEqual(may(tablet), []);
  for (const p of [iphone, far]) assert.deepEqual((await list(p)).phones.filter((x) => x.me).map((x) => [x.id, x.name, x.ways]), [[id(iphone), "Ada's iPhone", ["home", "cloud"]]]);
  assert.deepEqual((await list(far)).sessions.map((s) => s.sid), ["atlas", "borealis"]);
  for (const x of [id(iphone), id(far)]) for (const p of [iphone, far]) assert.equal(await said(ask(p, "DELETE", `/api/devices/${x}`)), "409 self");

  assert.deepEqual(await ask(tablet, "DELETE", `/api/devices/${id(page)}`), { ok: true, unwritten: false, closed: [], others: 0 });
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

test("whose number somebody types, that phone is their own from then on: one that is just being paired, or later one that was let in without that. Nothing here shows the number", async (t) => {
  const { h, d, net, link, away } = await start(t);
  await d.session("atlas", { lines: LINES });
  await d.session("borealis", { scope: "cloud", lines: LINES });
  await link();
  const type = (code) => d.call("POST", "/local/confirm", { code }, { timeoutMs: 15e3 }), tool = new Tool(d), id = (p) => p.link.id;
  const status = async () => (await d.call("GET", "/local/status")).devices.filter((x) => x.via !== "slack").map((x) => [x.name, x.own]);
  const run = async (words) => (await runHook(find("UserPromptExpansion", "command"), base("atlas", "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: words }), { home: d.dir }).done).json;
  const as = (env, ...args) => new Promise((r) => { execFile(path.join(d.dir, "slash-rc"), args, { env: { PATH: "/usr/bin:/bin", ...env } }, (e, out) => r(out)); }), cli = (...args) => as({}, ...args);

  // What that means is said before the number is typed, wherever that is: beside the code in the terminal, on the page with it, in another tool, and to Claude, who
  // passes it on. And after.
  const { systemMessage } = await run("cloud pair"), page = fs.readFileSync(path.join(d.dir, "pair-cloud.html"), "utf8");
  assert.ok(systemMessage.includes(`\nYour phone then shows a 6-digit number. Type it here: /slash-rc confirm <number>\n${ONLY_YOURS}\n`), systemMessage);
  assert.ok((await as({ CLAUDE_CODE_ENTRYPOINT: "claude-desktop", SLASH_RC_NO_OPEN: "1" }, "skill", "atlas", "cloud pair")).includes(`\n- Tell the user this before they type it: ${ONLY_YOURS}\n`), "in Claude's desktop app, which folds up what the hook says");
  assert.ok((await tool.share.command("cloud pair")).lines.includes(ONLY_YOURS));
  assert.ok(page.replace(/<[^>]+>/g, "").includes(ONLY_YOURS), page);
  assert.match(await cli("cloud", "pair"), new RegExp(`confirm <number>\n${ONLY_YOURS}\n`));
  const zoe = Phone.cloud(net);
  d.phones.push(zoe);
  const paired = zoe.pair(await d.cloudCode(), "Zoe's phone"), first = await until(() => zoe.number, "the number"), yes = await type(`${first.slice(0, 3)} ${first.slice(3)} `);
  await paired;
  await zoe.connect();
  assert.equal(yes.message, `Paired: Zoe's phone. It can now ${canDo("this computer")}. Not your phone? In a terminal: ${path.join(d.dir, "slash-rc")} unpair ${id(zoe)}`);
  assert.equal((await list(zoe)).all, true);

  // Two that came in otherwise: one that a version before let in, of which nothing is written, and an iPhone, by a tap that says what it likes.
  const tablet = await d.cloudPhone(net, "Tablet"), iphone = await d.iphone("iPhone"), far = await away(iphone, { own: true }), file = path.join(d.dir, "cloud.json"), CHANGES = [["DELETE", `/api/devices/${id(zoe)}`, {}], ["POST", "/api/sessions/borealis/places", { place: "phones", on: false }], ["POST", "/api/sessions/borealis/places", { place: "slack", on: true }], ["POST", "/api/chats/slack", { on: false }]];
  await d.kill();
  const all = JSON.parse(fs.readFileSync(file, "utf8")), older = Object.values(all.relays)[0].phones.find((p) => p.name === "Tablet");
  assert.equal(older.own, true);
  delete older.own;
  fs.writeFileSync(file, JSON.stringify(all));
  await d.up();
  await until(() => [iphone, far, zoe, tablet].every((p) => p.link.live), "all to be back", 20e3);
  assert.deepEqual(await status(), [["iPhone", undefined], ["Zoe's phone", true], ["Tablet", undefined]]);
  const theirs = await list(tablet);
  assert.deepEqual([theirs.all, Object.keys(theirs), theirs.phones.map((p) => [p.name, p.me, p.own, p.ways]), theirs.sessions], [false, ["all", "computer", "version", "phones", "sessions"], [["Zoe's phone", false, undefined, ["cloud"]], ["Tablet", true, undefined, ["cloud"]]], [{ sid: "borealis", title: "borealis", cwd: "/work/borealis", sees: true, places: ["cloud"] }]]);
  for (const p of [tablet, iphone, far]) for (const [method, route, body] of CHANGES) assert.equal(await said(ask(p, method, route, { ...body, own: true })), "403 manage", route);

  // It asks for a number and shows it. The computer says that somebody waits, and not the number, wherever one looks.
  for (const p of [iphone, far, zoe]) await list(p);
  const { number, expires } = await ask(tablet, "POST", "/api/own"), shown = new RegExp(`(?<!\\d)${number.slice(0, 3)} ?${number.slice(3)}(?!\\d)`);
  assert.ok(/^\d{6}$/.test(number) && expires > Date.now());
  const looks = [JSON.stringify(await d.call("GET", "/local/status")), await cli("status"), await cli("devices"), await cli("skill", "atlas", "status"), (await tool.share.command("status")).lines.join("\n")];
  assert.deepEqual([(await d.call("GET", "/local/status")).waits, looks.map((x) => /[Aa] phone is waiting for its number\. Only if it is your own: \S+ confirm <number>/.test(x))], [true, [false, true, false, true, true]]);
  for (const p of [iphone, far, zoe]) looks.push(JSON.stringify([await list(p), p.events]));
  for (const f of fs.readdirSync(d.dir, { recursive: true })) if (fs.statSync(path.join(d.dir, f)).isFile()) looks.push(fs.readFileSync(path.join(d.dir, f), "utf8"));
  for (const text of looks) assert.doesNotMatch(text, shown);
  // Nor does typing it for somebody help: Claude can't, by the skill, and a command of its isn't in a person's terminal.
  assert.match(await cli("skill", "atlas", `confirm ${number}`), /NOT let in/);
  assert.match(await cli("confirm", number), /a person has to do this/);
  assert.deepEqual([(await list(tablet)).all, (await list(tablet)).waits], [false, true]);

  // Typed where /slash-rc is, it counts at once, on the connection that is there.
  assert.equal((await run(`confirm ${number}`)).reason, `slash-rc: Tablet counts as your own phone now: it can ${canDo("this computer")}. Not your phone? In a terminal: ${path.join(d.dir, "slash-rc")} unpair ${id(tablet)}`);
  await until(() => news(tablet), "the news to get to it");
  const more = await list(tablet);
  assert.deepEqual([more.all, more.waits, more.phones.map((p) => [p.name, p.own]), more.chats.map((c) => c.id), more.others], [true, undefined, [["iPhone", false], ["Zoe's phone", true], ["Tablet", true]], ["slack"], 1]);
  assert.deepEqual([await ask(tablet, "POST", "/api/own"), (await d.call("GET", "/local/status")).waits], [{ own: true }, false]);

  // Three wrong ones, and the phone hears that its number isn't good any more.
  const wrong = (n) => (n === "000000" ? "000001" : "000000"), second = (await ask(far, "POST", "/api/own")).number, had = news(far);
  for (let i = 0; i < 3; i++) await type(wrong(second));
  await until(() => news(far) > had, "it to hear that");
  assert.deepEqual([(await list(far)).waits, (await type(second)).message, (await list(iphone)).all], [undefined, "Nobody is waiting to be let in. Start pairing again, or ask for a new number on your phone.", false]);
  // Once it is right it counts for both its ways, and stays when that one is turned off and on, and over a restart.
  assert.equal((await tool.share.command(`confirm ${(await ask(iphone, "POST", "/api/own")).number}`)).lines[0].split(":")[0], "iPhone counts as your own phone now");
  assert.deepEqual([(await list(iphone)).all, (await list(far)).all], [true, true]);
  await ask(iphone, "POST", "/api/cloud", { on: false });
  await until(() => far.link.status.state === "unpaired", "that way to be closed");
  assert.deepEqual([(await list(iphone)).all, (await status())[0]], [false, ["iPhone", true]]);
  assert.match(await cli("devices"), /^ {2}\S+ {2}home {3}iPhone {2}manages, once it's on away from home {2}paired /);
  const again = await away(iphone, {});
  await d.kill();
  await d.up();
  await until(() => [iphone, again, zoe, tablet].every((p) => p.link.live), "all to be back", 20e3);
  assert.deepEqual(await Promise.all([iphone, again, zoe, tablet].map(async (p) => (await list(p)).all)), [true, true, true, true]);
  assert.match(await cli("devices"), /^ {2}\S+ {2}home {3}iPhone {2}manages {2}paired .*\n {2}\S+ {2}cloud {2}Zoe's phone {2}manages {2}paired .*\n {2}\S+ {2}cloud {2}Tablet {2}manages {2}paired .*\n {2}\S+ {2}slack {2}Ada {2}paired .*\nRemove one with: .*\nOne that manages can see, open and end everything that is connected here, not only what you share with it\.\n$/);

  // Whoever let in somebody else's phone by mistake types what they were told, and that is all it takes.
  assert.match(await cli("unpair", id(zoe)), /^Unpaired\./);
  await until(() => zoe.link.status.state === "unpaired", "it to hear that");
  assert.doesNotMatch(d.logText().replace(/ cloud: "relay" has to look like .*/g, ""), /Zoe|Tablet|iPhone|atlas|borealis/);
  assert.equal(h.app.posts.size, 0);
});

test("what a phone has opened in a chat app: the computer says which phone it was, and closes it with that phone", async (t) => {
  const { h, d, net, link, away, own } = await start(t);
  await d.session("borealis", { scope: "cloud", lines: LINES });
  await link();
  const tool = new Tool(d), cli = (...args) => new Promise((r) => { execFile(path.join(d.dir, "slash-rc"), args, { env: { PATH: "/usr/bin:/bin" } }, (e, out) => r(out)); });
  const iphone = await d.iphone("iPhone"), far = await away(iphone), tablet = await d.cloudPhone(net, "Tablet"), id = (p) => p.link.id, on = async (p, sid) => assert.deepEqual(await ask(p, "POST", `/api/sessions/${sid}/places`, { place: "slack", on: true }), { ok: true, unwritten: false });
  const over = async (title) => { const { ref } = await titled(h, title); return until(() => h.app.posts.get(ref).card.over, `the goodbye in ${title}`); }, opened = async (p = tablet) => (await list(p)).sessions.map((s) => [s.title, s.places.includes("slack"), s.opened]);

  assert.equal((await own(iphone)).ok, true);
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

  // That way in is turned off and on: it is still paired, and still their own. Unpaired at home, by itself, it is neither.
  await ask(iphone, "POST", "/api/cloud", { on: false });
  await until(() => far.link.status.state === "unpaired", "that way to be closed");
  assert.deepEqual((await opened())[0], ["borealis", true, { slack: id(iphone) }]);
  await away(iphone, {});
  assert.deepEqual((await opened())[0], ["borealis", true, { slack: id(iphone) }]);
  await ask(iphone, "DELETE", "/api/devices/me");
  await until(async () => !(await opened())[0][1], "that place to be closed");
  assert.deepEqual(await opened(), [["borealis", false, undefined], ["atlas", true, undefined]]);
  assert.equal(await over("borealis"), "the phone that had opened it here was removed");

  // Removed on another phone, which hears what was closed with it, and at the computer.
  const laptop = await d.cloudPhone(net, "Laptop");
  await on(laptop, "borealis");
  assert.deepEqual(await ask(tablet, "DELETE", `/api/devices/${id(laptop)}`), { ok: true, unwritten: false, closed: [{ sid: "borealis", title: "borealis", place: "slack" }], others: 0 });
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

test("Cloud is turned off in a terminal: every session stays out of it until somebody shares it again. Once Cloud is on for another one, phones from away get no more than their number", async (t) => {
  const { d, net, link, away, own } = await start(t), cli = (...args) => new Promise((r) => { execFile(path.join(d.dir, "slash-rc"), args, { env: { PATH: "/usr/bin:/bin" } }, (e, out) => r(out)); });
  await link();
  for (const [sid, ...scopes] of [["atlas", "lan"], ["borealis", "cloud", "slack"], ["cirrus", "slack"]]) for (const scope of scopes) await d.session(sid, { scope, lines: LINES });
  const iphone = await d.iphone(), far = await away(iphone), tablet = await d.cloudPhone(net, "Tablet"), sees = (p) => [...p.sessions.keys()].sort().join(" "), names = async (p) => { const { sessions, others } = await list(p); return [sessions.map((s) => s.title).sort().join(" "), others]; };
  assert.deepEqual([sees(far), await names(tablet)], ["atlas borealis", ["borealis cirrus", 1]]);

  assert.equal(await cli("cloud", "off"), `slash-rc Cloud is off: 2 sessions are no longer shared through it. What is still shared, at home or in a chat app, stays out of it until you type /slash-rc cloud there. Paired phones stay paired. "Use it away from home" is off, too, for Ada's iPhone. A tap on the phone at home turns it on again.\n`);
  await until(() => !tablet.link.live && !far.link.paired && !iphone.cloud.on, "both to hear that");
  await d.session("dorado", { scope: "cloud", lines: LINES });
  await until(() => tablet.link.live && sees(tablet) === "dorado", "the tablet to be back", 25e3);
  assert.deepEqual(await names(tablet), ["dorado", 3]);
  assert.doesNotMatch(JSON.stringify(await list(tablet)), /atlas|borealis|cirrus/);

  // The tap at home lets the iPhone in from anywhere again, and what was shared before stays at home for it, too. It may open one of them in a chat app there.
  const again = await away(iphone);
  assert.deepEqual([sees(again), sees(iphone), (await own(iphone)).ok], ["dorado", "atlas", true]);
  assert.deepEqual(await ask(iphone, "POST", "/api/sessions/atlas/places", { place: "slack", on: true }), { ok: true, unwritten: false });
  assert.deepEqual([await names(tablet), await names(again)], [["dorado", 3], ["dorado", 3]]);
  await d.kill();
  await d.up();
  await until(() => [tablet, again, iphone].every((p) => p.link.live), "all to be back", 25e3);
  assert.deepEqual([sees(again), await names(tablet)], ["dorado", ["dorado", 3]], "still so after a restart");

  // Somebody types it there again: at home, which counts for the iPhone, or for Cloud.
  await d.session("atlas", { lines: LINES });
  await until(() => sees(again) === "atlas dorado", "the iPhone to see it from away");
  assert.deepEqual(await names(tablet), ["atlas dorado", 2], "it is open in a chat app, so it's no secret any more");
  await d.session("borealis", { scope: "cloud", lines: LINES });
  await until(() => sees(tablet) === "borealis dorado", "the tablet to see that one");

  // What the iPhone opens there of what the tablet doesn't know has no name in its answer either.
  await d.call("POST", "/local/session/off", { sid: "atlas", scope: "cloud" });
  assert.deepEqual(await names(tablet), ["borealis dorado", 2]);
  assert.deepEqual(await ask(tablet, "DELETE", `/api/devices/${iphone.link.id}`), { ok: true, unwritten: false, closed: [], others: 1 });
  assert.match(await cli("status"), /atlas/);
  assert.doesNotMatch(await cli("status"), /opened in Slack/);
});

test("a phone that is removed is out on both its ways at once, with its old keys as well; of two that remove each other, one stays", async (t) => {
  const { d, net, away } = await start(t);
  await d.session("atlas", { lines: LINES });
  await d.session("borealis", { scope: "cloud", lines: LINES });
  const iphone = await d.iphone(), far = await away(iphone), tablet = await d.cloudPhone(net, "Tablet");
  const keys = memory({ "slash-rc.device": iphone.storage.getItem("slash-rc.device"), "slash-rc.cloud": far.storage.getItem("slash-rc.cloud") });
  assert.deepEqual(await ask(tablet, "DELETE", `/api/devices/${iphone.link.id}`), { ok: true, unwritten: false, closed: [], others: 0 });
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
  assert.deepEqual([both[winner], typeof both[1 - winner], [tablet, laptop][winner].link.live], [{ ok: true, unwritten: false, closed: [], others: 0 }, "string", true]);
});

test("one phone lets in another, and that one a third: once the one in between has gone, whoever removes the first still hears of the third, at home and through Cloud, also after a restart", async (t) => {
  const { d, net, away, own } = await start(t);
  await d.session("atlas", { scope: "cloud", lines: LINES }); // or the computer wouldn't connect after a restart
  const lets = async (p, name) => {
    const q = Phone.cloud(net), { code } = await ask(p, "POST", "/api/devices", { name });
    d.phones.push(q);
    await q.pair(code, "What it says itself");
    await q.connect();
    return q;
  };
  const owner = await d.cloudPhone(net, "The owner's"), iphone = await d.iphone(), stolen = await d.cloudPhone(net, "Stolen"), by = async (name) => (await list(owner)).phones.find((p) => p.name === name).by;
  await away(iphone);
  await own(iphone);
  for (const [first, how] of [[iphone, "itself"], [stolen, "the first"], [await d.cloudPhone(net, "Another one"), "the computer"]]) {
    const { name } = (await list(owner)).phones.find((p) => p.id === first.link.id), between = await lets(first, `Between, ${how}`), third = await lets(between, `Third, ${how}`), last = { id: third.link.id, name: `Third, ${how}` };
    assert.deepEqual(await by(last.name), { id: between.link.id, name: `Between, ${how}` });
    if (how === "itself") await ask(between, "DELETE", "/api/devices/me");
    else if (how === "the first") assert.deepEqual((await ask(first, "DELETE", `/api/devices/${between.link.id}`)).letIn, [last]);
    else assert.deepEqual((await d.call("POST", "/local/revoke", { id: between.link.id })).letIn, [last]);
    await until(async () => !(await list(owner)).phones.some((p) => p.id === between.link.id), "it to be gone");
    assert.deepEqual(await by(last.name), { id: first.link.id, name }, how);
    await d.kill();
    await until(() => !owner.link.live && !third.link.live, "both to hear that");
    await d.up();
    await until(() => owner.link.live && third.link.live, "both to be back");
    assert.deepEqual(await by(last.name), { id: first.link.id, name }, "as it was written down");
    if (how === "the computer") assert.deepEqual((await d.call("POST", "/local/revoke", { id: first.link.id })).letIn, [last]);
    else assert.deepEqual((await ask(owner, "DELETE", `/api/devices/${first.link.id}`)).letIn, [last]);
    assert.deepEqual(await by(last.name), { gone: true }, "nobody had let the first one in");
  }
});

test("at home, what was sent on a stream that has ended changes nothing, and somebody else's stream doesn't help", async (t) => {
  const { d, net, away, own } = await start(t);
  await d.session("atlas", { lines: LINES });
  const iphone = await d.iphone(), other = await d.phone("Kitchen browser"), tablet = await d.cloudPhone(net, "Tablet");
  await away(iphone);
  await own(iphone);
  const { saved } = iphone.link, late = iphone.link.stream, send = (stream, method, route, body) => said(iphone.link.post(saved, method, route, { ...body, stream }, { timeoutMs: 15e3 }));
  iphone.link.retry();
  await until(() => iphone.link.stream && iphone.link.stream !== late, "a new stream");
  for (const stream of [late, other.link.stream, "", undefined, "constructor"]) {
    assert.equal(await send(stream, "DELETE", `/api/devices/${tablet.link.id}`), "409 late", String(stream));
    assert.equal(await send(stream, "POST", "/api/sessions/atlas/places", { place: "phones", on: false }), "409 late", String(stream));
    assert.equal(await send(stream, "POST", "/api/chats/slack", { on: false }), "409 late", String(stream));
    assert.equal(await send(stream, "POST", "/api/own"), "409 late", String(stream));
    assert.equal(await send(stream, "POST", "/api/devices", { name: "One more" }), "409 late", String(stream));
  }
  assert.deepEqual([(await list(iphone)).phones.length, (await list(iphone)).sessions.length], [3, 1]);
  assert.deepEqual(await send(iphone.link.stream, "DELETE", `/api/devices/${tablet.link.id}`), { ok: true, unwritten: false, closed: [], others: 0 });
});

// A command of the model's may read every file and use the network, without a question. In devices.json is the key that such an iPhone has at home.
test("a program on the computer that has an iPhone's key from the file can end and open nothing with it, also where config.json lets it in", async (t) => {
  const { h, d, net, link, away, own } = await start(t), iphone = await d.iphone(), far = await away(iphone), tablet = await d.cloudPhone(net, "Tablet");
  await own(iphone);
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
  for (const [method, route, body] of [["DELETE", `/api/devices/${tablet.link.id}`], ["POST", "/api/sessions/atlas/places", { place: "phones", on: false }], ["POST", "/api/sessions/atlas/places", { place: "slack", on: true }], ["POST", "/api/chats/slack", { on: false }], ["POST", "/api/cloud", { on: true }], ["POST", "/api/own"], ["POST", "/api/devices", { name: "The program's own" }]]) {
    assert.equal(await said(ask(program, method, route, body)), "403 network", route);
  }
  assert.deepEqual([(await list(far)).phones.length, (await list(far)).chats[0].people.length, (await list(far)).sessions.map((s) => s.places), h.app.posts.size], [2, 1, [["home"]], 0]);
  assert.deepEqual(await ask(far, "POST", "/api/sessions/atlas/places", { place: "slack", on: true }), { ok: true, unwritten: false }, "the phone itself can, through Cloud");
});
