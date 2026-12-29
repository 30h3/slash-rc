// A company's hub with each chat app's own module in it, against the stand-ins for Slack, Teams, Discord, Telegram and Google, which are as strict as
// their documentation. What the hub does whatever the app is in test/hub.test.mjs.
import "./support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { READ_MS } from "../lib/chat/bridge.mjs";
import { load } from "../lib/chat/index.mjs";
import { fakeSession } from "./support/chat.mjs";
import { Daemon, sleep, until, within } from "./support/daemon.mjs";
import * as discord from "./support/discord.mjs";
import * as google from "./support/gchat.mjs";
import { broken, computer, numberIn, startHub } from "./support/hub.mjs";
import { png } from "./support/pictures.mjs";
import * as slack from "./support/slack.mjs";
import * as teams from "./support/teams.mjs";
import * as telegram from "./support/telegram.mjs";

const heard = (s) => s.got.filter((m) => m.t === "message").map((m) => m.text);
const settled = (asked) => within(asked.result, "the answer to get to the tool");
// All that a tool has sent there, byte for byte.
const sums = ({ core: { shown } }) => [...shown.all.values()].map(({ is }) => crypto.createHash("sha256").update(fs.readFileSync(is.path)).digest("hex"));
// What a locked phone shows of a prompt is what the app's module says, with nothing of it added on the way: not the command, not the title.
const locked = (shown, want) => { assert.deepEqual(shown, want); assert.doesNotMatch(shown.join("\n"), /npm|atlas/); };
// Links a computer with the number that somebody was told, and shares a session there.
async function link(t, h, app, name, said, sid, more) {
  const c = computer(t, h, { app, name, ...more });
  await c.chat.pair();
  const { ask, message } = await c.chat.confirm(numberIn(await said()));
  assert.ok(ask, message);
  const r = await c.chat.confirm("yes");
  assert.ok(r.ok, r.message);
  return { ...c, ask, s: fakeSession(c.core, sid, {}, app) };
}

// The same with a real daemon, as it is on people's computers, whose clock is so much ahead.
async function daemon(t, h, app, ahead, said) {
  const clock = `const { now } = Date; Date.now = () => now() + ${ahead}; globalThis.Date = class extends Date { constructor(...a) { super(...(a.length ? a : [Date.now()])); } };`;
  const d = await Daemon.start({ chat: { hubs: { [app]: h.url } }, env: { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(clock)}` } });
  t.after(() => d.stop());
  const s = await d.session("atlas", { scope: app }), { expires } = await d.call("POST", `/local/chat/${app}/pair`, {});
  assert.ok(Math.abs(expires - Date.now() - 600e3 - ahead) < 5000, "it goes by another clock");
  for (const code of [numberIn(await said()), "yes"]) await d.call("POST", "/local/confirm", { code });
  return s;
}
// What is pressed as a request appears was meant for what was there before. A moment later it counts, whatever time it is where. press(ms): so long after
// it was there, by the chat app's own clock.
async function tooSoon(asked, press, told) {
  let answer = null;
  asked.answer.then((a) => { answer = a; });
  press(READ_MS - 50);
  await told();
  assert.equal(answer, null);
  press(READ_MS + 50);
  assert.equal((await until(() => answer, "the second press to count")).decision.behavior, "allow");
}

// Two questions in one message, of which one is answered. Only the hub's module knows that, as long as it runs.
const FORM = { ask: "question", tool: "ask", input: { questions: [{ question: "Which one?", options: [{ label: "Red" }, { label: "Blue" }], other: false }, { question: "How many?", options: [{ label: "1" }, { label: "2" }], other: false }] } };


// The bots as their setup leaves them, and their modules' times, shorter than the real ones.
const BOTS = {
  slack: { account: { team: slack.TEAM, where: "Example workspace", bot: slack.BOT, name: "slash-rc", app: slack.APP, appToken: slack.KEYS.app, botToken: slack.KEYS.bot }, options: { times: { post: 30, edit: 5, beat: 40, silent: 3000, slept: 3000, grace: 80, steady: 150, pause: 20, longest: 160, off: 100, hello: 2000, call: 3000 }, random: () => 0 } },
  teams: { account: { bot: teams.BOT, team: teams.TEAM, secret: teams.SECRET }, options: { ms: { call: 2000, ready: 1500, ping: 60, silence: 1000, early: 100, drain: 60, tick: 40, some: 300, again: [10, 20, 40, 80], refused: 150, hold: 1500, most: 2000 } } },
  gchat: { account: google.account(), options: google.FAST },
  discord: {
    account: { token: discord.TOKEN, bot: discord.BOT, app: discord.APP, team: discord.HOME, name: "slash-rc", spot: { server: "Ada's den", owner: discord.ADA.id, channel: `${discord.HOME}10`, title: "general", members: 2, readers: 0 } },
    options: { ms: { call: 2000, hello: 1500, again: 20, most: 200, steady: 1000, apart: 160, brief: 80, tick: 40, patience: 900, head: 40, old: 100, later: 300, soon: 40, status: 60, ring: 200, other: 120, poll: 30, wait: 3000 } },
  },
  telegram: { account: telegram.ACCOUNT, options: { random: () => 0, ms: telegram.FAST } },
};
// A hub with one of them. to: where the module finds the stand-in.
const hubWith = (t, app, to, more) => startHub(t, { app, account: BOTS[app].account, get: load, ...more, options: { ...BOTS[app].options, ...to } });

const PROJECT = google.PROJECT, READER = `projects/${PROJECT}/subscriptions/slash-rc-hub`;
async function onGoogle(t, { env = {}, more = {}, times = {}, ...options } = {}) {
  const g = await google.FakeGoogle.start(null, options);
  g.may[READER] = ["pubsub.subscriptions.consume"];
  const h = await startHub(t, { app: "gchat", account: null, env: { GCHAT_PROJECT: PROJECT, GCHAT_DOMAINS: "example.org, example.net", GCHAT_NAME: "slash-rc", ...env }, get: load, options: { urls: g.urls, ...google.FAST, ...more }, times, wait: false, last: () => g.close() }); // which says what Google wouldn't have taken
  const says = async (who, text, how) => { const from = g.in(who).length; g.says(who, text, how); return google.seen(await until(() => g.in(who).slice(from).find((m) => m.sender.type === "BOT"), "the bot's answer")); };
  return { g, h, says };
}

test("Google Chat, as the account that the hub runs as: two people, prompts, messages, and nobody from outside", async (t) => {
  const { g, h, says } = await onGoogle(t), { ADA, EVE, GUEST } = google, bea = { ...EVE, name: "users/104", displayName: "Bea", email: "bea@example.net", domainId: "C0other" };
  await h.ready();
  const said = await says(ADA, "hi");
  assert.match(said, new RegExp(`Your number for a computer is \\d{3} \\d{3}\\. It works for 1 minute\\.\\n.*/slash-rc gchat in a session.*\\n.*slash-rc gchat join ${h.url}\\n`));
  const a = await link(t, h, "gchat", "desk", () => said, "atlas"), b = await link(t, h, "gchat", "tower", () => says(bea, "link"), "borealis");
  assert.deepEqual([a.ask, b.ask], ["ada@example.org (“Ada”)", "bea@example.net (“Bea”)"]);
  assert.match(await says(GUEST, "let me in"), /^This bot is for people at example\.org, example\.net, and Google doesn't say that you are one of them\. So nothing was done\./);
  assert.match(h.log(), /isn't in one of the domains of this hub/);
  g.says(GUEST, "why?");
  await sleep(100);
  assert.equal(g.bot(GUEST).length, 1, "that is all they hear for a while");

  const thread = await until(() => g.thread(ADA, "atlas"), "her thread"), hers = await until(() => g.thread(bea, "borealis"), "the other one");
  a.s.typed("Run the tests");
  await g.wait(ADA, /Run the tests/, thread);
  g.says(ADA, "Go on", { thread });
  g.says(bea, "Stop there", { thread: hers });
  await until(() => heard(a.s).length && heard(b.s).length, "both messages");
  assert.deepEqual([heard(a.s), heard(b.s)], [["Go on"], ["Stop there"]]);
  const asked = a.s.asks({}), card = await g.wait(ADA, /npm test/, thread);
  locked([card.text, card.fallbackText], [undefined, "Example Tool asks for permission."]);
  g.presses(ADA, card, "Allow once");
  assert.deepEqual(await settled(asked), { how: "allowed" });
  await until(() => !google.buttons(g.find(ADA, /npm test/, thread)).length, "its buttons to go");
  a.s.says("All good.");
  a.s.done();
  assert.equal((await g.wait(ADA, /All good/, thread)).fallbackText, "Example answered.", "nor the words of an answer");
  assert.ok(!g.find(EVE, /./), "and Eve has heard nothing at all");
  assert.doesNotMatch(h.log(), /Ada|Bea|example\.|users\/|spaces\/|not-a-real/);
});

test("Google Chat, when the hub falls over between posting and saying so: the next one doesn't post it again", async (t) => {
  const { g, h, says } = await onGoogle(t);
  await h.ready();
  const a = await link(t, h, "gchat", "desk", () => says(google.ADA, "hi"), "atlas"), thread = await until(() => g.thread(google.ADA, "atlas"), "the thread");
  await until(() => a.store.threads[0]?.kept.ref, "the computer to know it");
  const lost = h.wire.once("hub", (m) => m.t === "result" && m.ref, () => { h.wire.shut = true; h.crash(); return "lose"; });
  a.s.typed("Once and no more");
  await until(() => lost.done, "it to be posted, and the hub to fall over");
  await h.up();
  h.wire.shut = false;
  await h.ready();
  await until(() => a.chat.state === "on" && h.app.refs().length, "the computer");
  // It has never seen this chat, and can't ask Google what kind it is. It knows from the computer that it's a private one.
  h.app.chats.clear();
  g.fault(/^GET \/v1\/spaces\/DM/, { status: 503, code: "UNAVAILABLE" }, 9);
  g.says(google.ADA, "Are you there?", { thread });
  await until(() => heard(a.s).length, "the message");
  assert.deepEqual(heard(a.s), ["Are you there?"]);
  g.faults.length = 0;
  a.s.typed("And the next");
  await g.wait(google.ADA, /And the next/, thread);
  assert.equal(g.bot(google.ADA, thread).filter((m) => /Once and no more/.test(google.seen(m))).length, 1);
  assert.equal([...g.chatOf(google.ADA).threads.values()].filter((x) => x.title === "atlas").length, 1);

  // The same with a picture. The next hub gets it once more, and Google recognizes the message.
  const again = h.wire.once("hub", (m) => m.t === "result" && m.ref, () => { h.crash(); return "lose"; });
  a.s.shows([a.core.shown.add("home.png", { bytes: png(30, 40) })]);
  await until(() => again.done, "it to be posted, and the hub to fall over");
  await h.up();
  await h.ready();
  a.s.typed("After the picture");
  await g.wait(google.ADA, /After the picture/, thread);
  assert.deepEqual(g.bot(google.ADA, thread).flatMap((m) => m.attachment || []).map((x) => x.sum), sums(a));
});

test("Google Chat: a press counts once there was time to read, though the hub, the computer and Google don't agree on what time it is", async (t) => {
  const { g, h, says } = await onGoogle(t, { skew: -90e3 }), { ADA } = google;
  await h.ready();
  const s = await daemon(t, h, "gchat", 7 * 60e3, () => says(ADA, "hi")), thread = await until(() => g.thread(ADA, "atlas"), "the thread");
  for (const off of [490, -490]) { // as wrong as the hub can be about Google's clock, which says the second only
    Object.defineProperty(h.app.google, "skew", { get: () => off - 90e3, set() {}, configurable: true });
    const asked = s.ask("Bash", { command: `npm test ${off}` }), card = await g.wait(ADA, new RegExp(`npm test ${off}`), thread), had = g.in(ADA).length;
    await tooSoon(asked, (ms) => g.presses(ADA, card, "Allow once", { at: Date.parse(card.createTime) + ms }), () => until(() => g.in(ADA).slice(had).some((m) => /only just appeared, so nothing was done/.test(google.seen(m))), "a word about it"));
  }
});

test("Google Chat, when anybody else could write to the queue: the hub doesn't listen to it, and says what to do", async (t) => {
  const { g, h, says } = await onGoogle(t);
  await h.ready();
  const a = await link(t, h, "gchat", "desk", () => says(google.ADA, "hi"), "atlas");
  await until(() => g.thread(google.ADA, "atlas"), "the thread");
  g.may[google.TOPIC] = ["pubsub.topics.publish"];
  await h.hub.stop();
  await h.up();
  await until(() => h.bot.state === "refused", "the refusal");
  assert.match(h.log(), /Not only Google Chat may write to the bot's queue, so there's no telling who a message is from\. Run the hub's setup again\./);
  await until(() => a.chat.state === "refused", "the computer to hear that");
  assert.equal(a.core.reachable(a.s.s), false, "no prompt waits for somebody there");
  const before = g.bot(google.ADA).length;
  g.says(google.ADA, "link");
  await sleep(100);
  assert.equal(g.bot(google.ADA).length, before);
  g.may[google.TOPIC] = [];
  await g.wait(google.ADA, /Your number for another computer/); // it looks again now and then
  await until(() => a.core.reachable(a.s.s), "the computer to hear that, too");
});

test("Google Chat, what Google has handed over is dealt with before the hub stops", async (t) => {
  const { g, h, says } = await onGoogle(t, { times: { drain: 4000 } }); // as in earnest
  await h.ready();
  const a = await link(t, h, "gchat", "desk", () => says(google.ADA, "hi"), "atlas"), thread = await until(() => g.thread(google.ADA, "atlas"), "the thread");
  h.app.chats.clear(); // so that it has to ask Google about the chat first, which takes a while
  const { answer } = g;
  g.answer = async (req, ...more) => { if (req.method === "GET") await sleep(300); return answer.call(g, req, ...more); };
  g.says(google.ADA, "Just in time", { thread });
  await until(() => !g.queue.length, "Google to be told that it's here");
  await h.hub.stop();
  assert.ok(heard(a.s).includes("Just in time") || g.find(google.ADA, /wasn't passed on/, thread), "it got there, or they were told that it didn't");
});

test("not on one of Google's machines, there's no way in without a key, and the log says so", async (t) => {
  const { g, h } = await onGoogle(t, { more: { urls: { host: "http://127.0.0.1:1/token", chat: "http://127.0.0.1:1/", queue: "http://127.0.0.1:1/" } } });
  await until(() => /This isn't one of Google Cloud's machines/.test(h.log()), "a word about it");
  assert.equal(g.passes.size, 0);
});

test("Google Chat: what a tool sends, as the hub's own account", async (t) => {
  const { g, h, says } = await onGoogle(t);
  await h.ready();
  const a = await link(t, h, "gchat", "desk", () => says(google.ADA, "hi"), "atlas"), thread = await until(() => g.thread(google.ADA, "atlas"), "the thread"), { shown } = a.core;
  a.s.shows([shown.add("a.png", { bytes: png(30, 40) }), shown.add("b.png", { bytes: png(40, 30) }), shown.add("report.pdf", { type: "application/pdf", size: 120e3 })], { text: "All of it" });
  await g.wait(google.ADA, /report\.pdf/, thread);
  const all = g.bot(google.ADA, thread).slice(-3);
  assert.deepEqual([all.map(google.seen), all.flatMap((m) => m.attachment || []).map((x) => x.sum)], [["All of it", "{image a.png}\n{image b.png}", "{application report.pdf}"], sums(a)]);
});

async function onSlack(t, options) {
  const s = await slack.FakeSlack.start({ pace: 10, ...options }), last = async () => { await s.stop(); assert.deepEqual([s.wrong, s.refused, s.tooFast], [[], [], 0], "nothing that Slack wouldn't take"); };
  const h = await hubWith(t, "slack", { api: s.api }, { last });
  return { s, h, bot: (match) => until(() => s.roots().findLast((m) => m.user === slack.BOT && match.test(slack.look(m).join("\n"))), `${match} in the chat`) };
}

test("Slack: linked, a thread, a prompt, a message, and the same after the hub was started again", async (t) => {
  const { s, h, bot } = await onSlack(t);
  await s.write("U0ADA", "hi");
  const a = await link(t, h, "slack", "desk", async () => slack.look(await bot(/join http/)).join("\n"), "atlas");
  assert.equal(a.ask, "@ada (“Ada”)");
  const { ts } = await bot(/^\*atlas\*/), asked = a.s.asks({}), card = await until(async () => s.thread(ts).findLast((m) => m.blocks.some((b) => b.type === "actions")), "the prompt");
  locked([card.text], ["Example Tool asks for permission."]);
  await until(() => Object.keys(a.store.threads[0].kept.asks).length, "the computer to know that it's there");
  h.crash();
  await h.up();
  await h.ready();
  await s.press("U0ADA", card, "Allow once");
  assert.deepEqual(await settled(asked), { how: "allowed" });
  h.crash();
  await s.write("U0ADA", "While nobody was there", { thread: ts, silent: true }); // and Slack has given up on it by now
  await h.up();
  await h.ready();
  await until(() => heard(a.s).length, "what was missed");
  await s.write("U0ADA", "Go on", { thread: ts });
  await until(() => heard(a.s).includes("Go on"), "the message");
  assert.deepEqual(heard(a.s), ["While nobody was there", "Go on"]);
  assert.equal(s.roots().filter((m) => /^\*atlas\*/.test(slack.look(m)[0])).length, 1);

  // What a notification says of an answer is that there is one, except for somebody who needs its words read out.
  await s.write("U0ADA", "link");
  const b = await link(t, h, "slack", "laptop", async () => slack.look(await bot(/another computer/)).join("\n"), "borealis", { aloud: true });
  for (const x of [a, b]) { x.s.says("**It is** done."); x.s.done(); }
  const shown = async (title) => { const { ts: root } = await bot(title); return (await until(() => s.thread(root).findLast((m) => /It is/.test(slack.look(m).join("\n"))), "the answer")).text; };
  assert.deepEqual([await shown(/^\*atlas\*/), await shown(/^\*borealis\*/)], ["Example answered.", "It is done."]);
});

test("Slack: a press counts once there was time to read, though the hub, the computer and Slack don't agree on what time it is", async (t) => {
  const { s, h, bot } = await onSlack(t, { ahead: -90e3 }), look = (m) => slack.look(m).join("\n");
  const session = await daemon(t, h, "slack", 7 * 60e3, async () => { await s.write("U0ADA", "hi"); return look(await bot(/join http/)); }), { ts } = await bot(/^\*atlas\*/);
  const asked = session.ask("Bash", { command: "npm test" }), card = await until(() => s.thread(ts).findLast((m) => m.blocks.some((b) => b.type === "actions")), "the prompt");
  await tooSoon(asked, (ms) => s.press("U0ADA", card, "Allow once", { action: { action_ts: String(Number(card.ts) + ms / 1000) } }), () => until(() => s.thread(ts).some((m) => /only just appeared, so nothing was done/.test(look(m))), "a word about it"));
});

test("Slack: what a tool sends, with its words in the notifications of whoever needs them there", async (t) => {
  const { s, h, bot } = await onSlack(t);
  await s.write("U0ADA", "hi");
  const a = await link(t, h, "slack", "desk", async () => slack.look(await bot(/join http/)).join("\n"), "atlas", { aloud: true }), { ts } = await bot(/^\*atlas\*/), { shown } = a.core;
  a.s.shows([shown.add("home.png", { bytes: png(30, 40) }), shown.add("c.csv", { type: "text/csv" })], { text: "Home" });
  a.s.shows([], { page: { title: "Launch page", url: "https://claude.ai/artifact/1", what: "Artifact" } });
  await until(() => s.thread(ts).some((m) => /Launch page/.test(slack.look(m).join())), "all of it");
  const all = s.thread(ts).slice(-2);
  assert.deepEqual(all.map((m) => [slack.look(m), m.text]), [[["Home", "picture home.png", "file c.csv"], "Home: home.png, c.csv"], [["*Artifact: *[Launch page](https://claude.ai/artifact/1)"], "Artifact: Launch page"]]);
  assert.deepEqual([...s.files.values()].map((f) => f.sum), sums(a));
  s.scopes = s.scopes.filter((x) => x !== "files:write");
  a.s.shows([shown.add("b.png", { bytes: png(40, 30) })]);
  await until(() => s.thread(ts).some((m) => /To have pictures and files here, whoever runs the slash-rc hub has to give its Slack app one more permission: at https:\/\/api\.slack\.com\/apps/.test(slack.look(m).join())), "a word about what is missing, and at whom that is");
});

test("Teams: linked, a thread, a prompt, a message, and after a restart the hub knows from the computer where to write", async (t) => {
  const s = await teams.FakeTeams.start(t), h = await hubWith(t, "teams", { to: s.to });
  const says = async (who, text) => { const from = s.messages.length; await s.write(who, text); return s.said(who, from); };
  const a = await link(t, h, "teams", "desk", () => says(teams.ADA, "hi"), "atlas");
  assert.equal(a.ask, `${teams.ADA.upn} (“Ada”)`);
  const root = () => until(() => s.roots().findLast((m) => teams.look(m.activity).startsWith("atlas\nExample Tool") && a.store.threads.some((x) => x.kept.ref?.endsWith(`/${m.id}`))), "the thread"), { id } = await root();
  h.crash();
  s.sent = {}; // as if there had been more time between the two: the next one can't know what this one has sent in the last two seconds
  await h.up();
  await h.ready();
  await until(() => a.chat.state === "on", "the computer");
  a.s.typed("After the restart"); // nobody has written to the new hub yet
  await until(() => s.messages.some((m) => m.root === id && /After the restart/.test(teams.look(m.activity))), "it in the thread");
  await s.write(teams.ADA, "Go on", { root: id });
  await until(() => heard(a.s).includes("Go on"), "the message");
  const asked = a.s.asks({}), { activity } = await until(() => s.messages.find((m) => m.root === id && m.activity && /npm test[^]*\[Allow once\]/.test(teams.look(m.activity))), "the prompt");
  locked([activity.summary], ["Example Tool asks for permission."]);
  assert.doesNotMatch(activity.attachments[0].content.fallbackText, /npm|atlas/);
  await s.press(teams.ADA, await until(() => s.messages.find((m) => m.activity === activity), "it"), "Allow once");
  assert.deepEqual(await settled(asked), { how: "allowed" });
  a.s.says("All good.");
  a.s.done();
  assert.equal((await until(() => s.messages.find((m) => m.root === id && m.activity && /All good/.test(teams.look(m.activity))), "the answer")).activity.summary, "Example answered.");
  assert.deepEqual([s.wrong, s.tooMany], [[], 0]);
});

test("Teams: what a tool sends, as far as Teams takes it", async (t) => {
  const s = await teams.FakeTeams.start(t), h = await hubWith(t, "teams", { to: s.to });
  const a = await link(t, h, "teams", "desk", async () => { const from = s.messages.length; await s.write(teams.ADA, "hi"); return s.said(teams.ADA, from); }, "atlas"), { shown } = a.core;
  a.s.shows([shown.add("home.png", { bytes: png(800, 600) }), shown.add("report.md", { type: "text/markdown", bytes: Buffer.from("# Report\n\nAll *fine*.") }), shown.add("walk.mp4", { type: "video/mp4", size: 3000 })]);
  const { id } = await until(() => s.roots().findLast((m) => teams.look(m.activity).startsWith("atlas\nExample Tool")), "the thread");
  assert.deepEqual(await until(() => s.texts(id).length === 3 && s.texts(id), "three messages"), ["{image home.png}", "report.md\nReport\nAll fine.", "Example also sent walk.mp4 (3 kB). It's on your computer and in the slash-rc app."]);
  const [, bytes] = /^data:image\/png;base64,(.*)$/.exec(s.in(id)[0].activity.attachments[0].contentUrl);
  assert.equal(crypto.createHash("sha256").update(Buffer.from(bytes, "base64")).digest("hex"), sums(a)[0]);
  assert.deepEqual([s.wrong, s.tooMany], [[], 0]);
});

test("Discord: a number for whoever asks for one, a prompt, and what is written there while no hub runs arrives", async (t) => {
  const { ADA, EVE, look } = discord, s = await discord.FakeDiscord.start(t), h = await hubWith(t, "discord", { to: s.to }), asks = async (who) => (await s.command(who)).said.join("\n");
  s.home.members.set(EVE.id, { user: EVE, roles: [], flags: 0 });
  const a = await link(t, h, "discord", "desk", () => asks(ADA), "atlas"), b = await link(t, h, "discord", "tower", () => asks(EVE), "borealis");
  assert.deepEqual([a.ask, b.ask], ["@ada (“Ada”)", "@eve (“Eve”)"]);
  // Nobody can write to this bot alone, so the hub says where it hears what's meant for it.
  assert.match(await asks(ADA), /^Your number for another computer is \d{3} \d{3}\.[^]*\/slash-rc discord in a session[^]*write unlink and its name in a session's thread, as in: unlink desk$/);

  const thread = (title) => until(() => s.threads().find((x) => x.name === title), `the thread of ${title}`), x = await thread("atlas"), y = await thread("borealis");
  assert.deepEqual([x.members.has(EVE.id), y.members.has(ADA.id)], [false, false]);
  const asked = a.s.asks({}), m = await s.with("Allow once", x);
  locked([(await until(() => s.rings.find((r) => r.m === m), "it to ring")).shows], [""]);
  await s.press(ADA, x, m, "Allow once");
  assert.deepEqual(await settled(asked), { how: "allowed" });
  a.s.says("All good.");
  a.s.done();
  const answer = await until(() => s.in(x).find((y) => /All good/.test(look(y))), "the answer");
  assert.ok(!s.rings.some((r) => r.m === answer), "it makes no sound, and no notification");
  const question = a.s.asks(FORM), form = await s.with("Send answers", x), chosen = () => discord.buttons(form).filter((b) => /:on$/.test(b.custom_id)).map((b) => b.label);
  await s.press(ADA, x, form, "Red");

  await h.hub.stop();
  h.wire.shut = true;
  s.write(ADA, x, "While nobody was there", { to: answer }); // about something else than the form, which takes no words
  await h.up();
  await h.ready();
  assert.deepEqual(chosen(), ["Red"]);
  h.wire.shut = false;
  await until(() => heard(a.s).length, "it to arrive after all");
  await until(() => s.said(x).at(-1) === "Passed on as a message. The form is still open.", "a word about the form");
  await until(() => !chosen().length, "the form to start again");
  for (const label of ["Blue", "2", "Send answers"]) await s.press(ADA, x, form, label);
  assert.deepEqual((await settled(question)).answers, { "Which one?": "Blue", "How many?": "2" });
  s.write(EVE, y, "And this");
  await until(() => heard(b.s).length, "hers");
  await sleep(100);
  assert.deepEqual([heard(a.s), heard(b.s)], [["While nobody was there"], ["And this"]]);

  s.write(ADA, x, "unlink desk");
  await until(() => s.said(x).some((w) => /^desk is unlinked\./.test(w)), "the answer");
  await until(() => !a.store.all.length, "the computer to hear it");
  assert.deepEqual([b.store.all.length, heard(a.s).length, s.wrong, s.count.tooMany], [1, 1, [], 0]);
  assert.ok(look(s.in(x)[0]));
  assert.doesNotMatch(h.log(), /Ada|Eve|1001|1002|not-a-real|While/);
});

test("Discord: what a tool sends, and what somebody writes about it", async (t) => {
  const s = await discord.FakeDiscord.start(t), h = await hubWith(t, "discord", { to: s.to });
  const a = await link(t, h, "discord", "desk", async () => (await s.command(discord.ADA)).said.join("\n"), "atlas"), x = await until(() => s.threads().find((y) => y.name === "atlas"), "the thread"), { shown } = a.core;
  a.s.shows([shown.add("home.png", { bytes: png(30, 40) }), shown.add("walk.mp4", { type: "video/mp4", size: 300e3 })], { text: "Home" });
  const m = await until(() => s.in(x).find((y) => y.attachments.length), "them");
  assert.deepEqual([discord.look(m), m.attachments.map((f) => f.sum)], ["Home\n{image home.png}\n{video walk.mp4}", sums(a)]);
  s.write(discord.ADA, x, "The second one is upside down", { to: m });
  await until(() => heard(a.s).length, "the message");
  assert.deepEqual([heard(a.s), s.wrong], [["The second one is upside down"], []]);
});

test("a bot that its chat app doesn't take any more: the log says what to do at the hub, and has no name of a server or a channel", async (t) => {
  const s = await slack.FakeSlack.start({ pace: 10 }), tg = await telegram.FakeTelegram.start(), g = await google.FakeGoogle.start(t), d = await discord.FakeDiscord.start(t), m = await teams.FakeTeams.start(t, { expired: true });
  t.after(() => Promise.all([s.stop(), tg.close()]));
  s.fault("apps.connections.open", { error: "invalid_auth" });
  tg.token = "12345:another-token-that-is-not-a-real-one";
  g.keys = [];
  for (const c of d.home.channels) c.permission_overwrites.push({ id: discord.HOME, type: 0, allow: "0", deny: String(1n << 36n) }); // Create Private Threads
  const why = async (app, to, more) => {
    const h = await hubWith(t, app, to, { ...more, wait: false });
    return JSON.parse(await until(() => h.lines.find((l) => /"state":"refused"/.test(l)), `the refusal in ${app}`)).why;
  };
  const all = await Promise.all([why("slack", { api: s.api }), why("teams", { to: m.to }), why("gchat", { urls: g.urls }), why("telegram", { url: tg.url }, { env: { HUB_PEOPLE: "@ada_example" } }), why("discord", { to: d.to })]);
  assert.deepEqual(all.slice(0, 4).map((w) => /run “account (\w+)” at the hub, and start it again\.$/.exec(w)?.[1]), ["slack", "teams", "gchat", "telegram"]);
  assert.match(all[4], /make one called slash-rc, open the settings of that, then Permissions, and allow the bot's role: .*Create Private Threads.*\. The hub tries again within ten minutes\.$/);
  assert.doesNotMatch(all.join("\n"), /Ada|general|session|slash-rc (slack|teams|gchat|telegram|discord)/);
});

test("Telegram, on the day when everybody links: whoever is on the list gets a number, however many strangers write to the bot", async (t) => {
  const tg = await telegram.FakeTelegram.start(), some = (first, name) => Array.from({ length: 25 }, (_, i) => ({ id: first + i, is_bot: false, first_name: "Somebody", username: `${name}${i}_example` })), ours = some(2000, "ada"), strangers = some(3000, "mal");
  t.after(() => tg.close());
  const h = await hubWith(t, "telegram", { url: tg.url, ms: { ...telegram.FAST, pace: 100 } }, { env: { HUB_PEOPLE: ours.map((p) => `@${p.username}`).join() } }), said = (who) => tg.bots(who).map((m) => telegram.look(m));
  for (const [i, who] of ours.entries()) for (const x of [strangers[i], who]) tg.says(x, "/start");
  await until(() => ours.every((who) => said(who).length), "an answer for each of them");
  assert.equal(new Set(ours.map((who) => numberIn(said(who)[0]))).size, 25);
  await until(() => h.log().split('"code":"CROWDED"').length > 10, "the strangers' own line to be full");
  assert.ok(strangers.flatMap(said).every((text) => /^Only people on its list/.test(text)));
  assert.deepEqual([tg.wrong, tg.tooFast], [[], 0]);
});

test("Telegram: what a tool sends, and without topics a reply to one of several pictures finds its session", async (t) => {
  const ADA = { ...telegram.ADA, username: "ada_example" }, tg = await telegram.FakeTelegram.start({ topics: false });
  t.after(() => tg.close());
  const h = await hubWith(t, "telegram", { url: tg.url }, { env: { HUB_PEOPLE: "@ada_example" } });
  const said = async (text) => { const had = tg.bots(ADA).length; tg.says(ADA, text); return telegram.look(await until(() => tg.bots(ADA)[had], "the bot's answer")); };
  const a = await link(t, h, "telegram", "desk", () => said("/start"), "atlas"), b = await link(t, h, "telegram", "tower", () => said("link"), "borealis"), there = () => tg.all(ADA).filter((m) => m.sum);
  await until(() => [a, b].every((c) => c.store.threads[0]?.kept.ref), "both sessions");
  a.s.shows([a.core.shown.add("a.png", { bytes: png(30, 40) }), a.core.shown.add("b.png", { bytes: png(40, 30) }), a.core.shown.add("c.zip", { type: "application/zip", size: 120e3 })], { text: "Three" });
  await until(() => there().length === 3, "all of them");
  assert.deepEqual([tg.things(ADA), there().map((m) => m.sum)], [["album photo 30x40: *atlas*\nThree", "album photo 40x30", "document c.zip: *atlas*"], sums(a)]);
  tg.says(ADA, "This one", { to: there()[1] });
  await until(() => heard(a.s).length + heard(b.s).length, "it to get there");
  assert.deepEqual([heard(a.s), heard(b.s), tg.wrong, tg.tooFast], [["This one"], [], [], 0]);
});

test("Telegram: only people on the list, and what is written outside of any thread goes to the session that they choose, or to the hub", async (t) => {
  const ADA = { ...telegram.ADA, username: "ada_example" }, MAL = { id: 1003, is_bot: false, first_name: "Mal", username: "mal_example" }, tg = await telegram.FakeTelegram.start();
  t.after(() => tg.close());
  await assert.rejects(hubWith(t, "telegram"), /^Error: HUB_PEOPLE has to say who may link a computer in Telegram/);
  const h = await hubWith(t, "telegram", { url: tg.url }, { env: { HUB_PEOPLE: "@ada_example, eve@example.org" } });
  // What the bot says next to somebody, outside of any thread.
  const says = async (who, text) => { const had = tg.bots(who).length; tg.says(who, text); return telegram.look(await until(() => tg.bots(who)[had], "the bot's answer")); };
  assert.match(await says(MAL, "/start"), /^Only people on its list can use this bot, and you aren't there\. Whoever runs it can add you: `?@mal_example`?\.$/);
  const a = await link(t, h, "telegram", "desk", () => says(ADA, "/start"), "atlas");
  assert.equal(a.ask, "@ada_example (“Ada”)");
  await until(() => a.store.threads[0]?.kept.ref, "the thread");
  // Telegram's module asks which session something is for. What is for the hub isn't for any.
  const b = await link(t, h, "telegram", "tower", () => says(ADA, "link"), "borealis");
  await until(() => b.store.threads[0]?.kept.ref, "the other thread");
  const ask = async (text) => { const had = tg.bots(ADA).length; tg.says(ADA, text); const m = await until(() => tg.bots(ADA).slice(had).find((x) => x.reply_markup), "the question"); assert.deepEqual(telegram.buttons(m).sort(), ["atlas", "borealis"]); return m; };
  tg.presses(ADA, await ask("For the second"), "borealis");
  await until(() => heard(b.s).length, "it to get there");

  const question = a.s.asks(FORM), form = await until(() => tg.bots(ADA).find((m) => /Question 1 of 2/.test(m.text)), "the form"), shows = (what) => until(() => what.test(telegram.look(form)), `${what}`);
  tg.presses(ADA, form, "○ Red");
  await shows(/Question 2/);

  // The next hub hears what the threads are called from the computers, and which questions are open.
  h.crash();
  const early = tg.presses(ADA, form, "○ 1");
  await h.up();
  await h.ready();
  await until(() => h.app.refs().length === 2, "both computers");
  await shows(/Question 1/);
  await until(() => /^Your computer was away when you chose this, so nothing was done\./.test(early.answer?.text), "a word about it"); // Telegram doesn't say when it was
  tg.presses(ADA, form, "○ Blue");
  await shows(/Question 2/);
  // A connection that breaks takes nothing from it: the hub is the same.
  await broken(h);
  await until(() => h.app.refs().length === 2 && [a, b].every((c) => c.chat.state === "on"), "both computers again");
  await sleep(50);
  tg.presses(ADA, form, "○ 2");
  await shows(/\*Blue\*[^]*\*2\*/);
  assert.equal(question.done, false);
  tg.presses(ADA, form, "Send answers");
  assert.deepEqual((await settled(question)).answers, { "Which one?": "Blue", "How many?": "2" });
  await shows(/^\*Example has 2 questions\*\nWhich one\?\n\*Answered: Blue; 2\*$/);
  tg.presses(ADA, await ask("For the first"), "atlas");
  await until(() => heard(a.s).length, "it to get there");
  assert.deepEqual([heard(a.s), heard(b.s)], [["For the first"], ["For the second"]]);
  assert.match(await says(ADA, "unlink tower"), /^tower is unlinked\./);
  await until(() => !b.store.all.length, "the computer to hear it");
  assert.deepEqual([tg.wrong, tg.tooFast], [[], 0]);
  assert.doesNotMatch(h.log(), /Ada|Mal|_example|1001|1003|not-a-real|For the/);
});
