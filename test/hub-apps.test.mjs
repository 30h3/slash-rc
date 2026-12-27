// A company's hub with each chat app's own module in it, against the stand-ins for Slack, Teams and Google, which are as strict as their
// documentation. What the hub does whatever the app is in test/hub.test.mjs.
import "./support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { load } from "../lib/chat/index.mjs";
import { fakeSession } from "./support/chat.mjs";
import { sleep, until } from "./support/daemon.mjs";
import * as google from "./support/gchat.mjs";
import { computer, numberIn, startHub } from "./support/hub.mjs";
import * as slack from "./support/slack.mjs";
import * as teams from "./support/teams.mjs";

const heard = (s) => s.got.filter((m) => m.t === "message").map((m) => m.text);
// Links a computer with the number that somebody was told, and shares a session there.
async function link(t, h, app, name, said, sid) {
  const c = computer(t, h, { app, name });
  await c.chat.pair();
  const { ask, message } = await c.chat.confirm(numberIn(await said()));
  assert.ok(ask, message);
  const r = await c.chat.confirm("yes");
  assert.ok(r.ok, r.message);
  return { ...c, ask, s: fakeSession(c.core, sid, {}, app) };
}

const PROJECT = google.PROJECT, READER = `projects/${PROJECT}/subscriptions/slash-rc-hub`;
async function onGoogle(t, { env = {}, more = {}, ...options } = {}) {
  const g = await google.FakeGoogle.start(null, options);
  g.may[READER] = ["pubsub.subscriptions.consume"];
  const h = await startHub(t, { app: "gchat", account: null, env: { GCHAT_PROJECT: PROJECT, GCHAT_DOMAINS: "example.org, example.net", GCHAT_NAME: "slash-rc", ...env }, get: load, options: { urls: g.urls, ...google.FAST, ...more }, wait: false });
  t.after(() => g.close()); // it says what Google wouldn't have taken, once the hub is through
  const says = async (who, text, how) => { const from = g.in(who).length; g.says(who, text, how); return google.seen(await until(() => g.in(who).slice(from).find((m) => m.sender.type === "BOT"), "the bot's answer")); };
  return { g, h, says };
}

test("Google Chat, as the account that the hub runs as: two people, prompts, messages, and nobody from outside", async (t) => {
  const { g, h, says } = await onGoogle(t), { ADA, EVE, GUEST } = google, bea = { ...EVE, name: "users/104", displayName: "Bea", email: "bea@example.net", domainId: "C0other" };
  await h.ready();
  const said = await says(ADA, "hi");
  assert.match(said, new RegExp(`slash-rc gchat join ${h.url}\\n.* 1 minute: \\d{3} \\d{3}\\n`));
  const a = await link(t, h, "gchat", "desk", () => said, "atlas"), b = await link(t, h, "gchat", "tower", () => says(bea, "link"), "borealis");
  assert.deepEqual([a.ask, b.ask], ["Ada (ada@example.org)", "Bea (bea@example.net)"]);
  g.says(GUEST, "let me in");
  await until(() => /isn't in one of the domains of this hub/.test(h.log()), "a word in the log");
  await sleep(100);
  assert.equal(g.bot(GUEST).length, 0);

  const thread = await until(() => g.thread(ADA, "atlas"), "her thread"), hers = await until(() => g.thread(bea, "borealis"), "the other one");
  a.s.typed("Run the tests");
  await g.wait(ADA, /Run the tests/, thread);
  g.says(ADA, "Go on", { thread });
  g.says(bea, "Stop there", { thread: hers });
  await until(() => heard(a.s).length && heard(b.s).length, "both messages");
  assert.deepEqual([heard(a.s), heard(b.s)], [["Go on"], ["Stop there"]]);
  const asked = a.s.asks({}), card = await g.wait(ADA, /npm test/, thread);
  g.presses(ADA, card, "Allow once");
  assert.deepEqual(await asked.result, { how: "allowed" });
  await until(() => !google.buttons(g.find(ADA, /npm test/, thread)).length, "its buttons to go");
  assert.ok(!g.find(EVE, /./), "and she has heard nothing at all");
  assert.doesNotMatch(h.log(), /Ada|Bea|example\.|users\/|spaces\/|not-a-real/);
});

test("Google Chat, when the hub falls over between posting and saying so: the next one doesn't post it again", async (t) => {
  const { g, h, says } = await onGoogle(t);
  await h.ready();
  const a = await link(t, h, "gchat", "desk", () => says(google.ADA, "hi"), "atlas"), thread = await until(() => g.thread(google.ADA, "atlas"), "the thread");
  await sleep(100);
  const lost = h.wire.once("hub", (m) => m.t === "result" && m.ref, () => { h.wire.shut = true; h.crash(); return "lose"; });
  a.s.typed("Once and no more");
  await until(() => lost.done, "it to be posted, and the hub to fall over");
  await h.up();
  h.wire.shut = false;
  await h.ready();
  await until(() => a.chat.state === "on", "the computer");
  a.s.typed("And the next");
  await g.wait(google.ADA, /And the next/, thread);
  assert.equal(g.bot(google.ADA, thread).filter((m) => /Once and no more/.test(google.seen(m))).length, 1);
  assert.equal([...g.chatOf(google.ADA).threads.values()].filter((x) => x.title === "atlas").length, 1);
});

test("Google Chat, when anybody else could write to the queue: the hub doesn't listen to it, and says what to do", async (t) => {
  const { g, h } = await onGoogle(t);
  g.may[google.TOPIC] = ["pubsub.topics.publish"];
  await h.hub.stop();
  await h.up();
  await until(() => h.bot.state === "refused", "the refusal");
  assert.match(h.log(), /Not only Google Chat may write to the bot's queue, so there's no telling who a message is from\. Run the hub's setup again\./);
  g.says(google.ADA, "hi");
  await sleep(100);
  assert.equal(g.bot(google.ADA).length, 0);
  g.may[google.TOPIC] = [];
  await g.wait(google.ADA, /This bot brings your coding sessions here/); // it looks again now and then
});

test("Google Chat, what Google has handed over is dealt with before the hub stops", async (t) => {
  const { g, h, says } = await onGoogle(t);
  await h.ready();
  const a = await link(t, h, "gchat", "desk", () => says(google.ADA, "hi"), "atlas"), thread = await until(() => g.thread(google.ADA, "atlas"), "the thread");
  h.app.chats.clear(); // so that it has to ask Google about the chat first
  g.fault(/^GET \/v1\/spaces\/DM/, { status: 503, code: "UNAVAILABLE" });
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

test("Slack: linked, a thread, a prompt, a message, and the same after the hub was started again", async (t) => {
  const s = await slack.FakeSlack.start({ pace: 10 }), account = { team: slack.TEAM, where: "Example workspace", bot: slack.BOT, name: "slash-rc", app: slack.APP, appToken: slack.KEYS.app, botToken: slack.KEYS.bot };
  const times = { post: 30, edit: 5, beat: 40, silent: 3000, slept: 3000, grace: 80, steady: 150, pause: 20, longest: 160, off: 100, hello: 2000, call: 3000 };
  const h = await startHub(t, { app: "slack", account, get: load, options: { api: s.api, times, random: () => 0 } });
  t.after(async () => { await s.stop(); assert.deepEqual([s.wrong, s.refused, s.tooFast], [[], [], 0], "nothing that Slack wouldn't take"); });
  const bot = (match) => until(() => s.roots().findLast((m) => m.user === slack.BOT && match.test(slack.look(m).join("\n"))), `${match} in the chat`);
  await s.write("U0ADA", "hi");
  const a = await link(t, h, "slack", "desk", async () => slack.look(await bot(/join http/)).join("\n"), "atlas");
  assert.equal(a.ask, "Ada (@ada)");
  const { ts } = await bot(/^\*atlas\*/), asked = a.s.asks({}), card = await until(async () => s.thread(ts).findLast((m) => m.blocks.some((b) => b.type === "actions")), "the prompt");
  await until(() => Object.keys(a.store.threads[0].kept.asks).length, "the computer to know that it's there");
  h.crash();
  await h.up();
  await h.ready();
  await s.press("U0ADA", card, "Allow once");
  assert.deepEqual(await asked.result, { how: "allowed" });
  await s.write("U0ADA", "Go on", { thread: ts });
  await until(() => heard(a.s).includes("Go on"), "the message");
  assert.equal(s.roots().filter((m) => /^\*atlas\*/.test(slack.look(m)[0])).length, 1);
});

test("Teams: linked, a thread, a prompt, a message, and after a restart the hub knows from the computer where to write", async (t) => {
  const s = await teams.FakeTeams.start(t), ms = { call: 2000, ready: 1500, ping: 60, silence: 1000, early: 100, drain: 60, tick: 40, some: 300, again: [10, 20, 40, 80], refused: 150, hold: 1500, most: 2000 };
  const h = await startHub(t, { app: "teams", account: { bot: teams.BOT, team: teams.TEAM, secret: teams.SECRET }, get: load, options: { to: s.to, ms } });
  const says = async (who, text) => { const from = s.messages.length; await s.write(who, text); return s.said(who, from); };
  const a = await link(t, h, "teams", "desk", () => says(teams.ADA, "hi"), "atlas");
  assert.equal(a.ask, `Ada (${teams.ADA.upn})`);
  const root = () => until(() => s.roots().findLast((m) => teams.look(m.activity).startsWith("atlas\nExample Tool") && a.store.threads.some((x) => x.kept.ref?.endsWith(`/${m.id}`))), "the thread"), { id } = await root();
  h.crash();
  await h.up();
  await h.ready();
  await until(() => a.chat.state === "on", "the computer");
  a.s.typed("After the restart"); // nobody has written to the new hub yet
  await until(() => s.messages.some((m) => m.root === id && /After the restart/.test(teams.look(m.activity))), "it in the thread");
  await s.write(teams.ADA, "Go on", { root: id });
  await until(() => heard(a.s).includes("Go on"), "the message");
  assert.deepEqual([s.wrong, s.tooMany], [[], 0]);
});
