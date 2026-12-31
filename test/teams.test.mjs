// Sharing a session in Microsoft Teams: the real module, bridge and core, against a stand-in for Microsoft's servers that is as
// strict as its documentation. What every chat app has in common is tested in chat.test.mjs.
import "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";
import { Chat, READ_MS } from "../lib/chat/bridge.mjs";
import { ChatStore } from "../lib/chat/store.mjs";
import { MICROSOFT, Service, draw, literal, markdown, plain, setup } from "../lib/chat/teams.mjs";
import { Core } from "../lib/core.mjs";
import { DEFAULTS, ensureHome } from "../lib/paths.mjs";
import { FakeShown } from "./support/chat.mjs";
import { bytes } from "../web/words.js";
import { sleep, tempDir, until } from "./support/daemon.mjs";
import { jpegHead, png } from "./support/pictures.mjs";
import { ADA, BOT, EVE, FakeTeams, GUS, OLA, SECRET, TEAM, boxes, buttons, inputs, look, problems } from "./support/teams.mjs";

ensureHome();

// The module's times, much shorter.
const QUICK = { call: 2000, ready: 1500, ping: 60, silence: 1000, early: 100, drain: 60, tick: 40, some: 300, again: [10, 20, 40, 80], refused: 150, hold: 1500, most: 2000 };

async function world(t, { dir = tempDir(), core, server, show = "answers", ms = {}, readMs = 0, account = {}, ...more } = {}) {
  server ??= await FakeTeams.start(t, more);
  const lines = [], states = [], store = new ChatStore("teams", `${dir}/chat-teams.json`);
  store.account ??= { bot: BOT, team: TEAM, secret: SECRET, ...account };
  core ??= new Core({ config: structuredClone(DEFAULTS), computer: "desk", log: (l) => lines.push(l), devices: { teams: store } });
  core.devices.teams = store;
  const chat = new Chat({ id: "teams", app: "Teams", Service, store, computer: "desk", readMs, show, log: (l) => lines.push(l), options: { to: server.to, ms: { ...QUICK, ...ms } } });
  const became = chat.became.bind(chat);
  chat.became = (state, detail) => { states.push(state); became(state, detail); };
  chat.use(core);
  t.after(() => { chat.stop(); for (const { sid } of [...core.sessions.values()]) core.turnOff(sid); });
  return {
    dir, server, core, chat, store, lines, states, service: chat.service,
    async pair(who = ADA) {
      chat.pair();
      await until(() => chat.state === "on", "the connection");
      const from = server.messages.length;
      await server.write(who, "hi");
      const r = await chat.confirm(/(\d{3}) (\d{3})/.exec(await server.said(who, from)).slice(1).join(""));
      assert.equal(r.ok, true);
      return r;
    },
    // The first message of a session, which its thread hangs from, once this side knows of it as well.
    root: (title = "atlas") => until(() => server.roots().findLast((m) => look(m.activity).startsWith(`${title}\nExample Tool`) && store.threads.some((x) => x.kept.ref === `${ADA.id}/${m.id}`)), "the first message"),
    // Every request is there, and this side knows it as well: what is written before that isn't taken as the answer.
    there: () => until(() => [...chat.threads.values()].every((x) => [...x.asks.values()].every((a) => !a.card || a.ref)), "Teams to say that the request is there"),
  };
}

// Runs a test in a world of its own. At the end nothing was against Microsoft's rules, and the log says nothing it shouldn't.
const scene = (name, options, run) => test(name, async (t) => {
  const w = await world(t, options);
  await run(w, t);
  assert.deepEqual(w.server.wrong, []);
  assert.equal(w.server.tooMany, 0, "never more requests than Teams takes");
  for (const secret of [SECRET, "not-a-real", BOT, TEAM, ADA.id, EVE.id, "Ada", "Eve", "example.org", "AADSTS", "words that", "SECRET"]) assert.ok(!w.lines.join("\n").includes(secret), `the log has ${secret}: ${w.lines.join("\n")}`);
});

// A session in some tool that does what the test says.
function session(core, sid = "atlas") {
  const s = core.turnOn({ sid, title: sid, cwd: `/work/${sid}`, harness: { id: "example", app: "Example Tool", who: "Example" } }, "teams"), got = [];
  let n = 0;
  const id = () => `r${++n}`, ts = () => new Date().toISOString();
  s.driver.attach({ say: (m) => got.push(m), close: () => {} });
  return {
    s, took: () => got.filter((m) => m.t === "message").map((m) => m.text),
    says: (text, i = id()) => core.put(s, { kind: "assistant", id: i, text, ts: ts() }),
    typed: (text, via = "terminal") => core.put(s, { kind: "user", id: id(), text, via, ts: ts() }),
    tool: () => core.put(s, { kind: "tool", id: id(), name: "shell", summary: "npm test", state: "done", input: { command: "npm test" }, out: "SECRET OUTPUT", ts: ts() }),
    shows: (files, more) => core.put(s, { kind: "shown", id: id(), ...(files.length ? { files } : {}), ts: ts(), ...more }),
    works: () => core.began(s),
    done: () => { core.put(s, { kind: "turn", id: id(), ms: 1000 }); core.finished(s, "done"); },
    asks: (a, seconds = 60) => core.ask(s, { ask: "permission", tool: "shell", input: { command: "npm test" }, ...a }, seconds),
  };
}

describe("Teams", { concurrency: 30 }, () => {
  scene("whoever writes to the bot gets a number, and only people of the organization, in private", {}, async ({ chat, core, server, store, service, lines }) => {
    session(core);
    chat.pair();
    assert.deepEqual([service.about.bot, service.about.where], ["slash-rc", ""]);
    assert.equal(service.about.url, `https://teams.microsoft.com/l/chat/0/0?tenantId=${TEAM}&users=28:${BOT}&message=hi`);
    await until(() => chat.state === "on", "the connection");
    assert.equal(server.up(), 3, "one socket in each region");

    // Nobody: a guest, somebody from elsewhere, a bot, the bot itself, a group, a channel, another channel's address, another bot's.
    const as = (how) => ({ change: (a) => how(a) || a });
    await server.write({ ...GUS }, "let me in");
    await server.write({ ...OLA }, "let me in");
    await server.write({ ...EVE, tenant: OLA.tenant }, "let me in");
    await server.write(EVE, "x", as((a) => { a.from.id = `28:${EVE.id}`; }));
    await server.write(EVE, "x", as((a) => { a.from = { ...a.recipient, aadObjectId: undefined }; }));
    await server.write(EVE, "x", as((a) => { a.from.role = "bot"; }));
    await server.write(EVE, "x", as((a) => { a.from.agenticUserId = EVE.id; })); // an AI agent with an account like a person's
    await server.write(EVE, "x", as((a) => { a.conversation.conversationType = "groupChat"; }));
    await server.write(EVE, "x", as((a) => { a.conversation = { ...a.conversation, conversationType: "channel", isGroup: true }; }));
    await server.write(EVE, "x", as((a) => { a.channelId = "webchat"; }));
    await server.write(EVE, "x", as((a) => { a.recipient.id = "28:another"; }));
    await server.write(EVE, "x", as((a) => { a.serviceUrl = "https://teams.example.org/amer/"; }));
    await server.write(EVE, "x", as((a) => { delete a.conversation.tenantId; a.channelData.tenant = undefined; }));
    await server.write(EVE, "x", as((a) => { a.type = "messageUpdate"; }));
    await server.write(EVE, "x", as((a) => ({ ...a, type: "conversationUpdate", membersAdded: [{ id: a.from.id }] })));
    await sleep(80);
    assert.deepEqual([server.messages.filter((m) => m.bot).length, chat.pairing.asked.size], [0, 0]);
    assert.equal(lines.filter((l) => /an address that isn't Microsoft's/.test(l)).length, 1);
    server.envelope = { botKey: "b0700000-0000-4000-8000-0000000000ff" };
    assert.equal((await server.write(EVE, "for another bot")).status, 400);
    server.envelope = {};
    assert.equal((await server.deliver(EVE.region, server.event(EVE, { type: "invoke", id: "f:1", name: "config/fetch" }))).status, 501, "it says so when it can't do something");

    await server.write(ADA, "hi");
    const said = await server.said(ADA, 0), n = /(\d{3}) (\d{3})/.exec(said).slice(1).join("");
    assert.match(said, new RegExp(`/slash-rc confirm ${n} at your computer`));
    const r = await chat.confirm(n);
    assert.match(r.message, /Paired: Ada in Teams/);
    const { place, user, team } = store.data.people[0];
    assert.deepEqual([user, team, place], [ADA.id, TEAM, { chat: `19:${ADA.id}@unq.gbl.spaces`, url: `http://${server.host}/emea/${TEAM}/`, region: "emea", threads: true, bot: "Ada's rc" }]);
    assert.equal(service.about.bot, "Ada's rc", "each event says what the bot is called");
    await until(() => server.messages.some((m) => m.bot && /gets a thread here/.test(look(m.activity))), "a word that it worked");
    const root = await until(() => server.roots().find((m) => /^atlas/.test(look(m.activity))), "the session");
    assert.equal(look(root.activity), "atlas\nExample Tool · /work/atlas\nReady");
  });

  scene("where Teams doesn't say who somebody is, nothing is done, and they're told", { nameless: true }, async ({ chat, server, lines }) => {
    chat.pair();
    await until(() => chat.state === "on", "the connection");
    await server.write(ADA, "hi");
    assert.match(await server.said(ADA, 0), /didn't say whether you belong to this organization/);
    assert.equal(chat.pairing.asked.size, 0);
    assert.ok(lines.some((l) => /whether somebody is a guest \(no-name\)/.test(l)));
  });

  scene("a moment's trouble with looking somebody up is only that, and what they write is taken as they meant it", { trouble: 1 }, async ({ core, server, pair, root }) => {
    const s = session(core);
    await pair();
    const { id } = await root(), as = (how) => ({ root: id, change: (a) => { how(a); return a; } });
    await server.write(ADA, "", as((a) => { a.text = "a &lt; b"; a.attachments[0].content = "<p>a &lt; b</p>"; })); // encoded
    await server.write(ADA, "&lt;br&gt;", as(() => {})); // those very characters
    await server.write(ADA, "", as((a) => { a.text = `<at>Ada's rc</at>\u00a0go on\r\nplease`; a.entities.push({ type: "mention", text: "<at>Ada's rc</at>", mentioned: a.recipient }); }));
    await until(() => s.took().length === 3, "all of them");
    assert.deepEqual(s.took(), ["a < b", "&lt;br&gt;", "go on\nplease"]);
    server.envelope = { ProtocolVersion: 1, protocolVersion: undefined, BotKey: BOT, botKey: undefined }; // Microsoft's own client takes both
    await server.write(ADA, "Again", { root: id });
    await until(() => s.took().includes("Again"), "the message");
  });

  scene("a session is a thread: what is said there, once, in both directions", { twice: true }, async ({ chat, core, server, pair, root, store }) => {
    const s = session(core);
    s.typed("Is it ready?");
    s.says("It is.");
    s.done();
    await pair();
    const { id } = await root(), root0 = () => server.roots().find((m) => m.id === id);
    await until(() => server.texts(id).length === 1, "the last answer");
    await server.write(ADA, "Run <all> the tests && tell me", { root: id });
    await until(() => s.took().length, "the message");
    assert.deepEqual(s.took(), ["Run <all> the tests && tell me"], "delivered twice, taken once, and as it was written");
    s.typed("Run <all> the tests && tell me", "phone");
    await sleep(2000); // so much at once leaves no room for a sign that isn't needed
    s.works();
    await until(() => server.counts.typing === 1, "a sign that it works");
    await until(() => /Working$/.test(look(root0().activity)), "the first message to say so");
    s.tool();
    s.tool();
    s.says("All **12** pass.\n\n```js\nif (a < b && !list[0]) x = `$1`;\n```\nSee [the log](https://example.org/log) ![](https://example.org/x.png)");
    s.done();
    s.typed("# Look at a_b & <c>\n- one\n\n  two");
    await until(() => server.texts(id).length === 3, "the answer and what was typed");
    const said = server.in(id).filter((m) => m.bot).slice(1).map((m) => m.activity);
    assert.deepEqual(said.map(look), ["All 12 pass.\nif (a < b && !list[0]) x = `$1`;\nSee the log picture", "At the computer\n# Look at a_b & <c>\n- one\n\n  two"]);
    assert.deepEqual(boxes(said[0]), ["if (a < b && !list[0]) x = `$1`;"]);
    assert.deepEqual(said.map((a) => [a.summary, a.text]), [["Example answered.", undefined], ["Something was typed at the computer.", undefined]], "all that a locked phone shows of it");
    await until(() => /Ready$/.test(look(root0().activity)), "the first message to say that it's done");
    assert.equal(server.counts.typing, 1, "once when it begins, not with every step");
    const all = JSON.stringify(server.messages);
    assert.ok(!all.includes("SECRET OUTPUT"));
    const kept = fs.readFileSync(store.file, "utf8");
    for (const word of ["ready", "tests", "pass", "Look at"]) assert.ok(!kept.includes(word), "no word of a conversation is kept");

    await server.write(ADA, "For whom?");
    await until(() => server.roots().some((m) => /Write in a session's thread/.test(look(m.activity))), "a hint");
    await server.write(ADA, "", { root: id, change: (a) => ({ ...a, attachments: [{ contentType: "image/png", contentUrl: "https://example.org/a.png" }] }) });
    await until(() => /Only text can be passed on/.test(server.texts(id).at(-1)), "a word about the picture");
    await server.write(ADA, "Like this", { root: id, change: (a) => { a.attachments.push({ contentType: "image/png", contentUrl: "https://example.org/a.png" }); return a; } });
    await until(() => /Only your words were passed on/.test(server.texts(id).at(-1)), "a word about the picture");
    await until(() => s.took().length === 2, "the words");
    s.s.driver.detach(s.s.driver.conn); // nobody takes this one any more
    await server.write(ADA, "Then the *linter*", { root: id });
    core.turnOff("atlas", { scope: "teams", why: "turned off with /slash-rc teams off" });
    await until(() => /Not shared any more: turned off with \/slash-rc teams off$/.test(look(root0().activity)) && !chat.threads.size, "the last word");
    assert.equal(server.texts(id).at(-1), "Not delivered: “Then the *linter*”");
  });

  scene("a prompt shows the whole command, one tap allows it, and the card changes at once", { twice: true }, async ({ core, server, pair, root }) => {
    const s = session(core);
    await pair();
    const { id } = await root(), command = "cat *.md src/*_test.js | grep -v '[x](y)' > \"my  file\"\n  - item && curl https://example.org/a?b=__c__\n\n{{DATE(2026-12-26T00:00:00Z)}} <at>Ada</at>";
    const a = s.asks({ input: { command, timeout: 60000 }, rule: "cat *", cwd: "/work/atlas" });
    const m = await server.next("Allow once");
    assert.equal(m.root, id, "in the session's thread");
    assert.deepEqual(boxes(m.activity), [command, "cat *"], "to the letter");
    assert.deepEqual(look(m.activity).split("\n").slice(0, 2), ["Allow shell?", "Command"]);
    assert.match(look(m.activity), /\nTime limit: 60 seconds\nshell in atlas, \/work\/atlas\n“Allow for this session” also allows, until the session ends:\ncat \*\nOr write here what Example should do instead: that counts as “Deny”\. Example asks at the computer too: the first answer counts\. Open here until .+\n\[Deny\]\n\[Allow once\]\n\[Allow for this session\]\n\[Answer at the computer\]$/);
    assert.equal(m.activity.summary, "Example Tool asks for permission.", "a notification shows nothing of it");
    assert.ok(!m.activity.attachments[0].content.fallbackText.includes("cat"));
    assert.equal(m.activity.text, undefined);

    const began = Date.now();
    assert.equal(await server.press(ADA, m, "Allow once"), `Allow shell?\n${command.split("\n")[0]} ⟦… and 2 more lines⟧\nAllowed`, "the answer to the press is the card as it is now");
    assert.ok(Date.now() - began < 1000);
    assert.deepEqual(await a.result, { how: "allowed" });
    await until(() => m.edits === 1, "the message to stay changed");
    assert.equal(buttons(m.activity.attachments[0].content).length, 0);

    const b = s.asks({});
    const other = await server.next("Allow once", m), was = structuredClone(other);
    assert.equal(await server.press(EVE, other, "Allow once"), "Nothing was done: this bot only answers to the person it belongs to.");
    assert.equal(await server.press(GUS, other, "Allow once"), "Nothing was done: this bot only answers to the person it belongs to.");
    assert.equal(await server.press(ADA, other, "Allow once", {}, (x) => { x.value.action.data = { rc: { toString: "allow" } }; return x; }), "Nothing was done.");
    assert.equal(await server.press(ADA, other, "Allow once", {}, (x) => { x.timestamp = new Date(server.now() - 120e3).toISOString(); return x; }), "Your computer was away when you chose this, so nothing was done. Choose again if it's still open.");
    assert.equal(b.done, false);
    assert.match(await server.press(ADA, other, "Deny"), /\nDenied$/);
    assert.deepEqual(await b.result, { how: "denied" });
    assert.equal(await server.press(ADA, was, "Allow once"), "That request isn't open here any more. Denied.");
    await until(() => other.edits, "the message to stay changed, too");

    s.asks({ input: { command: "curl https://downloads.example.org\u2215releases\uff1a8443\u2215@files.example.org/a\u200bb" } });
    const odd = await server.next("Allow once", other);
    assert.deepEqual(boxes(odd.activity), ["curl https://downloads.example.org\u2215⟦U+2215, not the sign it looks like⟧releases\uff1a⟦U+FF1A, not the sign it looks like⟧8443\u2215⟦U+2215, not the sign it looks like⟧@files.example.org/a⟦U+200B zero-width space⟧b"]);
    assert.match(look(odd.activity), /\nHas a character you couldn't see, written out in ⟦ ⟧\.\nHas 3 characters that can pass for others, marked with ⟦ ⟧\.\n/);
    assert.equal(JSON.stringify(odd.activity).match(/⟦U\+[0-9A-F]{4}(, not the sign it looks like| zero-width space)⟧/g)?.length, 4, "each mark in one piece");

    const c = s.asks({ tool: "Edit", input: { file_path: "/work/atlas/a.js", old_string: "a - b\n\tc", new_string: "a + b\n\tc" } });
    const edit = await server.next("Allow once", odd);
    assert.deepEqual(boxes(edit.activity), ["/work/atlas/a.js", "− a - b\n−     c", "+ a + b\n+     c"]);
    core.settle(s.s, c, "allowed-computer");
    await until(() => /Allowed at the computer$/.test(look(edit.activity)), "it to close");
  });

  scene("of what is too long there is the beginning, and what Teams won't take holds nothing up", {}, async ({ core, server, pair, root, lines }) => {
    const s = session(core);
    await pair();
    const { id } = await root();
    s.asks({ input: { command: `echo ${"x".repeat(5000)}; rm -rf /` } });
    const m = await server.next("Deny");
    assert.match(look(m.activity), /\n\d+ more characters don't fit here\. Read them in slash-rc on your phone, or at the computer\.\nCommand\necho x+ ⟦… and \d+ more characters⟧\n/);
    assert.deepEqual(buttons(m.activity.attachments[0].content).map((b) => b.title), ["Deny", "Allow once", "Answer at the computer"]);
    s.asks({ input: { command: "a\n".repeat(1900) } }); // within the limit, but one card can't hold so many lines
    await until(() => /\n1\d\d\d more lines don't fit here/.test(server.texts(id).at(-1)), "as many as it can hold");
    server.picky = (a) => /strange/.test(look(a));
    s.says("Something strange");
    s.done();
    await until(() => /Something can't be shown here/.test(server.texts(id).at(-1)), "a line instead");
    assert.ok(lines.some((l) => /turned down \(BadArgument\)/.test(l)) && lines.some((l) => /turned down \(too-long\)/.test(l)));
    s.says(`Long: ${"word ".repeat(1500)}`);
    s.done();
    await until(() => server.texts(id).filter((x) => /word/.test(x)).length === 2, "two messages");
  });

  scene("questions: a tap where that will do, a form for more, or words in the thread", {}, async ({ core, server, pair, root, there }) => {
    const s = session(core), ask = (questions) => s.asks({ ask: "question", tool: "ask", input: { questions } });
    await pair();
    const { id } = await root();
    const a = ask([{ question: "Which *colour*?", header: "Colour", options: [{ label: "Red (Recommended)", description: "Warm" }, { label: "Blue" }, { label: "my_own_colour", description: "As in a_b" }] }]);
    let m = await server.next("Blue");
    assert.equal(look(m.activity).replace(/until .*/, "until"), "Example has a question\nIn atlas\nColour\nWhich *colour*?\nRed (Recommended): Warm\n3: my_own_colour\nAs in a_b\nOr write an answer of your own here.\nExample asks at the computer too: the first answer counts. Open here until\n[Red (Recommended)]\n[Blue]\n[3]\n[Answer at the computer]");
    assert.match(await server.press(ADA, m, "3"), /\nAnswered: my_own_colour$/);
    assert.deepEqual((await a.result).answers, { "Which *colour*?": "my_own_colour" });

    const b = ask([{ question: "Which one?", options: [{ label: "Red" }, { label: "Blue" }] }]);
    await server.next("Blue", m);
    await there();
    await server.write(ADA, "Green, please", { root: id });
    assert.deepEqual((await b.result).answers, { "Which one?": "Green, please" });

    const c = ask([{ question: "Which ones?", multiSelect: true, options: [{ label: "Red" }, { label: "Blue" }, { label: "Green" }] }, { question: "How many?", options: [{ label: "1. one" }, { label: "2.0" }], other: false }]);
    m = await server.next("Send answers");
    assert.deepEqual(inputs(m.activity.attachments[0].content).map((i) => [i.id, i.isMultiSelect, i.isRequired, i.choices?.map((x) => x.title)]), [["q0", true, undefined, ["Red", "Blue", "Green"]], ["o0", undefined, undefined, undefined], ["q1", false, true, ["1", "2.0"]]]);
    assert.equal(await server.press(ADA, m, "Send answers", { q0: "0,2" }), "Choose an answer.");
    assert.equal(await server.press(ADA, m, "Send answers", { q1: "1" }), "Answer every question first.");
    assert.match(await server.press(ADA, m, "Send answers", { q0: "0,2", o0: "and Black", q1: "1" }), /\nAnswered: Red, Green, and Black; 2\.0$/);
    assert.deepEqual((await c.result).answers, { "Which ones?": "Red, Green, and Black", "How many?": "2.0" });

    const d = ask([{ question: "Which of many?", options: Array.from({ length: 8 }, (_, i) => ({ label: `Number ${i}` })) }]);
    m = await server.next("Send answer");
    await server.press(ADA, m, "Answer at the computer");
    assert.equal(await d.result, null);
    await until(() => /\nAsking at the computer$/.test(look(server.roots().find((x) => x.id === id).activity)), "the first message to say so");
  });

  scene("in a thread, what replies to another message than the request is about something else", {}, async ({ core, server, pair, root }) => {
    const s = session(core);
    await pair();
    const { id: top } = await root(), says = (text, { id }) => server.write(ADA, text, { root: top, quote: id }), word = (text) => until(() => server.in(top).findLast((m) => m.bot && look(m.activity) === text), text);
    let last;
    const asks = async () => { const a = s.asks({}); last = await server.next("Allow once", last); return a; };
    s.says("The old logs are gone.");
    s.done();
    const older = await word("The old logs are gone."), a = await asks();
    await says("No, leave the backups alone", older);
    const still = await word("Passed on as a message. The request is still open.");
    assert.deepEqual([a.done, s.took()], [false, ["No, leave the backups alone"]]);
    // A word of the bot's is about nothing in particular, and neither is the thread's first message.
    await says("Use another branch", still);
    assert.deepEqual(await a.result, { how: "denied" });
    const b = await asks();
    await says("And another", { id: top });
    assert.deepEqual(await b.result, { how: "denied" });
    // With two of them open, a reply says which it's for.
    const c = await asks(), third = last, d = await asks();
    await says("Not this one", third);
    assert.deepEqual([await c.result, d.done], [{ how: "denied" }, false]);
    await until(() => s.took().length === 4, "all of them");
  });

  scene("without threads all sessions share the chat, and a reply finds its own", { threads: false }, async ({ core, server, pair, service, chat }) => {
    const one = session(core, "atlas"), two = session(core, "borealis");
    await pair();
    await until(() => server.roots().some((m) => /gets a message here/.test(look(m.activity))), "a word that says which of the two they have");
    const first = (title) => until(() => server.roots().find((m) => look(m.activity).startsWith(`${title}\nExample Tool`)), title);
    const { id } = await first("borealis");
    await first("atlas");
    assert.equal(service.threads, false);
    two.says("Done with it.");
    two.done();
    await until(() => server.roots().some((m) => look(m.activity) === "borealis\nDone with it."), "an answer that says whose it is");
    await server.write(ADA, "For whom?");
    await until(() => server.roots().some((m) => /Reply to one of its messages/.test(look(m.activity))), "a hint");
    await server.write(ADA, "For borealis", { quote: id });
    await until(() => two.took().length, "the message");
    assert.deepEqual([one.took(), two.took()], [[], ["For borealis"]]);
    const a = one.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Which?", options: [{ label: "Red" }] }] } }), m = await server.next("Red");
    assert.match(look(m.activity), /In atlas\nWhich\?\nOr reply to this message with an answer of your own\./);
    await server.press(ADA, m, "Red");
    assert.equal((await a.result).how, "answered");
    const b = one.asks({}), ask = await server.next("Allow once");
    assert.match(look(ask.activity), /\nOr reply to this message with what Example should do instead: that counts as “Deny”\./);
    await server.write(ADA, "Only the docs", { quote: ask.id });
    assert.deepEqual([await b.result, one.took()], [{ how: "denied" }, ["Only the docs"]]);
    assert.equal(chat.state, "on");
    assert.equal(server.messages.filter((x) => x.root).length, 0);
  });

  scene("where Teams names a thread but takes no replies in it, messages go into the chat", {}, async ({ core, server, pair, root, service }) => {
    const s = session(core);
    await pair();
    await root();
    server.threads = false;
    s.says("Still here.");
    s.done();
    await until(() => server.roots().some((m) => look(m.activity) === "atlas\nStill here."), "the answer");
    assert.equal(service.threads, false);
  });

  scene("sockets are replaced before their key ends, and nothing is missed or taken twice meanwhile", { life: 2, hop: true, ms: { early: 1200 } }, async ({ core, server, pair, root, states }) => {
    const s = session(core), want = [];
    await pair();
    const { id } = await root(), late = [];
    server.late = (line) => {
      if (line.region !== ADA.region) return;
      want.push(`late ${want.length}`);
      late.push(server.write(ADA, want.at(-1), { root: id, line }));
    };
    for (let i = 0; server.counts.replaced < 9; i++) {
      want.push(`message ${i}`);
      assert.ok(await server.write(ADA, `message ${i}`, { root: id }), "there is always a socket");
      await sleep(40);
    }
    server.late = null;
    await until(() => s.took().length === want.length, "all of them");
    assert.ok(late.length >= 2);
    for (const r of await Promise.all(late)) assert.equal(r?.status, 200, "the old one still answers what it has brought");
    assert.deepEqual(s.took().sort(), want.sort());
    assert.deepEqual(states, ["on"], "nobody notices");
    assert.ok(server.lines.size <= 6);
    assert.equal(server.counts.token, 1, "one token for all of it");
  });

  scene("a lost connection comes back by itself, with a new key each time, and nothing is allowed by that", {}, async ({ core, server, pair, states, chat, service }) => {
    const s = session(core);
    await pair();
    const a = s.asks({}), m = await server.next("Allow once"), back = async (what) => { await until(() => server.up() === 3 && chat.state === "on", what); };
    server.drop();
    await until(() => chat.state === "connecting", "the loss to be noticed");
    assert.match(chat.status().text, /The connection to Teams was lost\. Trying again\./);
    await back("the connection");
    server.closing("TokenReused", true);
    await until(() => server.up() === 0, "Microsoft to hang up");
    await back("the connection");
    const deaf = [...server.lines];
    server.mute = true; // the network is gone, and nobody says so
    await until(() => deaf.every((l) => !server.lines.has(l)), "the silence to be noticed");
    server.mute = false;
    await back("the connection");
    service.run.seen -= 3600e3; // the computer slept
    const before = [...server.lines].map((l) => l.id);
    await until(() => server.up() === 3 && [...server.lines].every((l) => !before.includes(l.id)), "new sockets");
    server.down = { amer: 503, emea: 503, apac: 503 };
    server.drop();
    await until(() => /isn't taking the connection right now/.test(chat.status().text), "a word about it");
    server.down = {};
    await back("the connection");
    const said = states.length;
    server.drop("apac"); // nobody here is in that one
    await until(() => server.up() === 3, "that region");
    assert.equal(states.length, said, "not worth a word");
    server.drop("emea"); // all that Ada does comes through this one
    await until(() => chat.state === "connecting", "the loss to be noticed");
    await back("the connection");
    assert.equal(a.done, false, "nothing was decided by any of that");
    assert.match(await server.press(ADA, m, "Deny"), /Denied$/);
    assert.ok(server.counts.ping > 3);
  });

  scene("some regions will do when the others don't come up", { off: "apac" }, async ({ core, server, pair, lines }) => {
    session(core);
    await pair();
    assert.equal(server.up(), 2);
    assert.equal(lines.filter((l) => /no connection in apac/.test(l)).length, 1, "said once");
    server.off = "";
    await until(() => server.up() === 3, "the last one, later");
  });

  for (const [what, how, sentence] of [
    ["the secret has run out", { expired: true }, /doesn't accept the bot's secret.*teams app auth secret create makes a new one\. Then run .*slash-rc teams setup, in a terminal\.$/],
    ["socket mode is off", { socketMode: false }, /socket mode is off for it.*--messaging-mode socket switches it on.*ended the preview.*Once it is on, share the session in Teams again\.$/],
    ["Microsoft has changed the way in", { version: 2 }, /changed how bots connect.*Update slash-rc/],
    ["Microsoft has closed the way in", { down: { amer: 404, emea: 404, apac: 404 } }, /changed how bots connect.*Update slash-rc/],
  ]) {
    scene(`it stops, with a sentence that says what to do, when ${what}`, how, async ({ chat, server }) => {
      chat.pair();
      await until(() => chat.state === "refused", "the refusal");
      assert.match(chat.status().text, sentence);
      const { token, connect } = server.counts;
      await sleep(400);
      assert.deepEqual([server.counts.token, server.counts.connect, server.lines.size], [token, connect, 0], "and doesn't try again");
    });
  }

  scene("it stops when socket mode is switched off meanwhile", {}, async ({ core, chat, server, pair }) => {
    session(core);
    await pair();
    server.socketMode = false;
    server.closing("SocketModeDisabled", false);
    await until(() => chat.state === "refused", "the refusal");
    await until(() => server.lines.size === 0, "the sockets to close");
  });

  scene("a refusal ends when it's solved and the session is shared again, and Microsoft's word not to come back is kept", {}, async ({ core, chat, server, pair, root }) => {
    const s = session(core);
    await pair();
    const { id } = await root();
    server.closing("Replaced", false);
    await until(() => server.up() === 0, "Microsoft to hang up");
    await until(() => chat.state === "on" && server.up() === 3, "the connection, because that means nothing");
    server.closing("SomethingNew", false);
    await until(() => chat.state === "refused", "the refusal");
    assert.match(chat.status().text, /says not to open another one.*Update slash-rc/);
    s.says("Meanwhile.");
    s.done();
    const { connect } = server.counts;
    await sleep(300);
    assert.equal(server.counts.connect, connect);
    session(core); // shared again
    await until(() => server.texts(id).includes("Meanwhile."), "the answer");

    server.expired = true; // the secret, while everything else still works
    server.tokens.clear();
    s.says("Not any more.");
    s.done();
    await until(() => chat.state === "refused", "the refusal");
    assert.match(chat.status().text, /doesn't accept the bot's secret/);
    await until(() => server.lines.size === 0, "the sockets to close");
  });

  scene("a chat that the bot was thrown out of is left alone for a while", {}, async ({ core, server, pair, root, service }) => {
    session(core);
    await pair();
    const { id } = await root();
    server.blocked = true;
    await assert.rejects(service.post(`${ADA.id}/${id}`, { kind: "text", from: "note", text: "x", notice: "x", title: "atlas" }), (e) => e.code === "ConversationBlockedByUser" && e.retryMs >= 300e3 && !e.gone && !e.never);
  });

  scene("a token that ends early is replaced, and a trouble with the sign-in isn't the end", { tokenLife: 0.5 }, async ({ core, server, pair, root, chat }) => {
    const s = session(core);
    server.down = { login: 503 };
    chat.pair();
    await sleep(100);
    assert.equal(chat.state, "connecting");
    server.down = {};
    await pair();
    const { id } = await root();
    server.tokens.clear(); // all of a sudden
    s.says("One.");
    s.done();
    await until(() => server.texts(id).includes("One."), "the answer");
    assert.ok(server.counts.token > 1);
  });

  scene("told to wait, it waits, and loses nothing", {}, async ({ core, server, pair, root }) => {
    const s = session(core);
    await pair();
    const { id } = await root();
    server.slow = 0.7;
    s.says("Slowly.");
    s.done();
    const a = s.asks({}), m = await server.next("Allow once");
    assert.ok(Date.now() >= server.until);
    assert.deepEqual(server.texts(id)[0], "Slowly.", "and in order");
    assert.match(await server.press(ADA, m, "Allow once"), /Allowed$/);
    assert.deepEqual(await a.result, { how: "allowed" });
    Object.assign(server, { dated: true, slow: 0.7 }); // until a time, on a clock of theirs
    s.says("Slower.");
    s.done();
    await until(() => server.texts(id).includes("Slower."), "the answer");
  });

  scene("a busy session stays within what Teams takes, and doesn't hold up another one's prompt", { show: "all" }, async ({ core, server, pair, root }) => {
    const busy = session(core, "atlas"), other = session(core, "borealis");
    await pair();
    const { id } = await root("atlas"), { id: second } = await root("borealis");
    busy.works();
    for (let i = 0; i < 12; i++) busy.tool();
    await until(() => server.texts(id).length > 1, "the first of them");
    other.asks({});
    const m = await server.next("Allow once");
    assert.equal(m.root, second);
    assert.ok(server.texts(id).length < 12, "before the rest of what the busy one says");
    await until(() => server.texts(id).length === 12, "all of them", 9000);
    assert.equal(server.texts(id)[0], "shell: npm test");
  });

  scene("what somebody waits for has room when the rest is used up", {}, async ({ chat, core, server, service, pair, root }) => {
    const s = session(core);
    await pair();
    const { id } = await root(), [pace] = service.paces.values();
    pace.sent.unshift(...Array.from({ length: 50 - pace.sent.length }, () => performance.now() - 15e3)); // a busy moment, 15 s ago
    s.s.driver.detach(s.s.driver.conn);
    await server.write(ADA, "Then the linter", { root: id });
    core.turnOff("atlas", { scope: "teams", why: "the session ended" });
    await until(() => /the session ended$/.test(look(server.roots().find((x) => x.id === id).activity)) && !chat.threads.size, "the last word");
    assert.equal(server.texts(id).at(-1), "Not delivered: “Then the linter”");
  });

  scene("what is still on its way to Microsoft counts as well", {}, async ({ server, service, pair, core, root }) => {
    session(core);
    await pair();
    const { id } = await root(), post = (text) => service.post(`${ADA.id}/${id}`, { kind: "text", from: "tool", text, notice: "Example answered.", title: "atlas" });
    await sleep(2000);
    let n = 0;
    server.lag = () => (n++ < 5 ? 900 : 0); // these get there together with what is sent a second later
    await Promise.all(Array.from({ length: 11 }, (_, i) => post(`${i}`)));
    assert.equal(server.texts(id).length, 11);
  });

  // Microsoft says what time it is to the second only, so this has to hold wherever in a second it happens.
  scene("what is pressed as a request appears does nothing, and a moment later it counts", { readMs: READ_MS, skew: -90e3 }, async ({ core, server, pair, root }) => {
    const s = session(core);
    await pair();
    await root();
    for (let k = 0, last; k < 5; k++) {
      await sleep((1000 + k * 200 - (server.now() % 1000)) % 1000);
      const a = s.asks({ input: { command: `echo ${k}` } }), m = (last = await server.next("Allow once", last));
      assert.equal(await server.press(ADA, m, "Allow once"), "That request had only just appeared, so nothing was done. Choose again.");
      assert.equal(a.done, false);
      if (k % 4) { core.settle(s.s, a, "computer"); continue; }
      await sleep(READ_MS + 550);
      assert.match(await server.press(ADA, m, "Allow once"), /\nAllowed$/);
      assert.deepEqual(await a.result, { how: "allowed" });
    }
  });

  scene("a press is answered in time, whatever takes long, and none is left open at the end", { ms: { most: 300 } }, async ({ chat, core, server, service, pair, root }) => {
    const s = session(core);
    await pair();
    await root();
    const a = s.asks({}), m = await server.next("Allow once");
    service.members.clear();
    server.lag = (req) => (/members/.test(req.url) ? 800 : 0);
    assert.equal(await server.press(ADA, m, "Deny"), "Got it. This message changes in a moment.");
    assert.equal(a.done, false);
    assert.deepEqual(await a.result, { how: "denied" });
    await until(() => /\nDenied$/.test(look(m.activity)), "the card to change");
    s.asks({});
    const other = await server.next("Allow once", m);
    service.members.clear();
    const [{ data }] = buttons(other.activity.attachments[0].content), open = service.pressed(server.event(ADA, { type: "invoke", id: "f:9", name: "adaptiveCard/action", replyToId: other.id, value: { action: { data } } }), "emea");
    assert.equal(service.holds.size, 1);
    chat.stop();
    assert.equal(service.holds.size, 0);
    await open;
  });

  scene("this computer's clock can be wrong", { skew: 3600e3 }, async ({ core, server, pair, root }) => {
    const s = session(core);
    await pair();
    const { id } = await root();
    await server.write(ADA, "In time", { root: id });
    await until(() => s.took().length, "the message");
    await server.write(ADA, "Late", { root: id, change: (a) => ({ ...a, timestamp: new Date(server.now() - 90e3).toISOString() }) });
    await until(() => /Your computer was away when you wrote this/.test(server.texts(id).at(-1)), "a word about it");
    await server.write(ADA, "Sometime", { root: id, change: (a) => ({ ...a, timestamp: undefined }) });
    await sleep(50);
    assert.deepEqual(s.took(), ["In time"]);
  });

  scene("a thread that is gone is started again, and a message that is gone is let be", {}, async ({ core, server, pair, root }) => {
    const s = session(core);
    await pair();
    const { id } = await root(), a = s.asks({}), m = await server.next("Allow once");
    server.messages.splice(server.messages.indexOf(m), 1); // somebody removed the prompt
    core.settle(s.s, a, "allowed-computer");
    s.says("Going on.");
    s.done();
    await until(() => server.texts(id).includes("Going on."), "the answer");
    server.messages.splice(server.messages.findIndex((x) => x.id === id), 1); // and now the first message
    s.says("And on.");
    s.done();
    const next = await until(() => server.roots().find((x) => x.id !== id && /^atlas\n/.test(look(x.activity))), "another thread");
    await until(() => server.texts(next.id).includes("And on."), "the answer");
  });

  test("the daemon again: the same thread, the same people, and no word from before is lost", async (t) => {
    const w = await world(t), s = session(w.core);
    await w.pair();
    const { id } = await w.root();
    w.chat.stop();
    await until(() => w.server.lines.size === 0, "the sockets to close");
    s.says("While it was away.");
    s.done();
    const again = await world(t, { dir: w.dir, core: w.core, server: w.server });
    assert.deepEqual([again.service.about.bot, again.service.threads], ["Ada's rc", true]);
    await until(() => w.server.texts(id).includes("While it was away."), "the answer");
    await w.server.write(ADA, "Hello again", { root: id });
    await until(() => s.took().includes("Hello again"), "the message");
    assert.equal(w.server.roots().filter((m) => /^atlas\n/.test(look(m.activity))).length, 1);
    assert.deepEqual(w.server.wrong, []);
  });
});

describe("Teams, and what a tool sends", { concurrency: 8 }, () => {
  // A session with its thread, and files for it. said(n): what is in it below the first message, once those are so many.
  const gallery = async (w, all = () => w.server.texts(w.id)) => {
    const shown = (w.core.shown = new FakeShown(w.dir));
    await w.pair();
    const s = session(w.core);
    ({ id: w.id } = await w.root());
    const said = (n) => until(() => all().length >= n && all(), `${n} messages`).catch((e) => { throw new Error(`${e.message}; there is:\n${all().join("\n---\n")}`); });
    return { shown, s, said };
  };

  scene("a picture is shown, made smaller if need be, a text file is posted as text, and a line says where the rest is", {}, async (w) => {
    const { shown, s, said } = await gallery(w);
    s.shows([shown.add("a.png", { bytes: png(800, 600) }), shown.add("b.jpeg", { type: "image/jpeg", bytes: jpegHead(30, 40) }), shown.add("large.png", { bytes: png(2400, 1600), less: { bytes: jpegHead(1024, 683) } })], { text: "Three, at https://example.org/x" });
    s.shows([shown.add("walk.mp4", { type: "video/mp4", size: 3000 }), shown.add("report.md", { type: "text/markdown", bytes: Buffer.from("# Report\n\nAll *fine*.") }), shown.add("page.png", { bytes: png(140, 4500), less: { bytes: jpegHead(32, 1024) } })]);
    s.shows([], { page: { title: "Launch [page]", url: "https://claude.ai/artifact/1", what: "Artifact", again: true } });
    assert.deepEqual(await said(7), [
      "Three, at https://example.org/x", "{image a.png}", "{image b.jpeg}", "{image large.jpg}", "report.md\nReport\nAll fine.",
      `Example also sent walk.mp4 (3 kB) and page.png (${bytes([...shown.all.values()].at(-1).is.size)}). They're on your computer and in the slash-rc app.`, "Artifact, updated: Launch [page]",
    ]);
    const all = w.server.in(w.id).map((m) => m.activity);
    assert.deepEqual(all.map((a) => a.summary), ["Example sent 3 pictures.", "Example sent a picture.", "Example sent a picture.", "Example sent a picture.", "Example sent a file.", "Example sent 2 files.", "Example updated a page."]);
    assert.ok(JSON.stringify(all.at(-1)).includes('{"type":"Action.OpenUrl","url":"https://claude.ai/artifact/1"}'));
  });

  scene("without threads, a picture comes after the name of its session, and a reply to it finds that", { threads: false }, async (w) => {
    const { server, core } = w, roots = () => server.roots().map((m) => look(m.activity)).filter((x) => /picture|image|Artifact/.test(x)), shown = (core.shown = new FakeShown(w.dir));
    await w.pair();
    const s = session(core), other = session(core, "borealis");
    await w.root("borealis");
    s.shows([shown.add("a.png", { bytes: png(30, 40) })]);
    s.shows([], { page: { title: "A page", url: "https://claude.ai/artifact/1", what: "Artifact" } });
    await until(() => roots().length === 3, "all of it");
    assert.deepEqual(roots(), ["atlas\nExample sent a picture.", "{image a.png}", "atlas\nArtifact: A page"]);
    const { id } = server.roots().find((m) => m.activity.attachments?.[0].contentUrl);
    await until(() => w.store.threads.some(({ kept }) => kept.mine?.includes(`${ADA.id}/${id}`)), "the bridge to know of it");
    await server.write(ADA, "smaller, please", { quote: id });
    await until(() => s.took().length, "the answer to a picture");
    assert.deepEqual([s.took(), other.took()], [["smaller, please"], []]);
  });

  scene("a picture that Teams won't have is a line, and doesn't hold up the rest", {}, async (w) => {
    const { shown, s, said } = await gallery(w);
    w.server.picky = (a) => !!a.attachments?.[0].contentUrl;
    s.shows([shown.add("a.png", { bytes: png(30, 40) })]);
    s.typed("and now?");
    assert.deepEqual(await said(2), ["Example sent a.png (2 kB). It's on your computer and in the slash-rc app.", "At the computer\nand now?"]);
  });
});

test("cards show text to the letter, whatever is in it", () => {
  const seen = (line) => literal(line).join("").replace(/\u200b/g, "").replace(/\u00a0/g, " ");
  for (const line of ["a * b * c ** d **", "__init__.py _x_", "[a](b)[c][d]", "- - x", "1. 2. 3.", "* a", "+ b", "a]- c", "(x)* y", "{{{TIME(2026-12-26T00:00:00Z)}}}", "http://a.example//b", `${"/".repeat(80)}`, "ä".repeat(90), "👩‍👩‍👧".repeat(20), "a\u0301".repeat(40), "$HOME `x` \\* \\", "<at>x</at></AT>", "    four", "a    b"]) {
    assert.equal(seen(line), line);
    const card = draw({ kind: "done", title: "x", what: line, how: "x", good: true }).attachments[0].content;
    assert.deepEqual(problems(card), [], line);
  }
  assert.equal(seen("\ta"), "    a");
  for (let n = 0; n < 30; n++) {
    const mark = "⟦U+2215, not the sign it looks like⟧", line = `${"a".repeat(n)}\u2215${mark}${"b".repeat(30)}${mark}`;
    assert.equal(literal(line).join("").split(mark).length, 3, "a mark isn't broken anywhere but at its spaces");
  }
  for (const line of ["⟦".repeat(60), "⟧".repeat(60), `⟦${"x".repeat(90)}⟧`]) assert.deepEqual([seen(line), problems(draw({ kind: "done", title: "x", what: line, how: "x" }).attachments[0].content)], [line, []]);
  assert.equal(literal("é".normalize("NFD").repeat(40)).join("").match(/\u200b\u0301/), null, "an accent stays with its letter");
});

test("answers keep their Markdown as a card, without pictures or lost words, and a notification has none of them", () => {
  const shown = (text, flat) => {
    const a = draw({ kind: "text", from: "tool", text, notice: "Claude answered.", title: "atlas", who: "Claude" }, flat);
    assert.deepEqual([problems(a.attachments[0].content), a.text, a.summary], [[], undefined, "Claude answered."]);
    return a;
  };
  for (const [from, to] of [
    ["# Hi\n\n- **a** `b < c`\n- d\n  e\n   1. f\n\n| a | b |\n|---|---|\n| 1 | |", "Hi\n• a b < c\n• d e\n    1. f\na\nb\n1\n"],
    ["![a](http://x.example/?q=1) ![][r]\n\n[r]: http://x.example", "a picture"],
    ["Costs $5, or \\$6. <b>x</b> \\<i> &lt;j> <https://a.example/b>", "Costs $5, or $6. <b>x</b> <i> <j> https://a.example/b"],
    ["- x\n   ```sh\n   npm test\n     two\n   ```\n- [x] y\n\n  z", "• x\nnpm test\n  two\n• ☑ y\n  z"],
    ["```\nnot closed", "not closed"],
    ["One  \ntwo\nthree *four*five", "One\ntwo three fourfive"],
    [`${"> ".repeat(3000)}x\nx`, `${"> ".repeat(3000)}x\nx`],
  ]) assert.equal(look(shown(from)), to);
  const link = (text) => shown(text).attachments[0].content.body[0].inlines.filter((r) => r.selectAction).map((r) => [r.text, r.selectAction.url]);
  assert.deepEqual(link("[here](https://a.example/b) [**not**](javascript:alert) [nor](file:///etc)"), [["here", "https://a.example/b"]]);
  assert.deepEqual(boxes(shown("Run\n\n~~~\n```\n![a](b)\n~~~")), ["```\n![a](b)"]);
  assert.match(look(shown("Yes.", true)), /^atlas\nYes\.$/);
  const many = look(shown(`\`\`\`\n${"x\n".repeat(1900)}\`\`\``));
  assert.match(many, /^```\nx\nx\n[^]*\nThe rest is too long to show here\./);
  assert.equal(plain("1. a\n+ b\n=\n@c http://x.example www.x.example"), "1\\. a  \n\\+ b  \n\\=  \n\\@c http\\://x.example www\\.x.example");
});

test("the bot's token goes to Microsoft only", () => {
  const serves = (url) => MICROSOFT.serves(new URL(url));
  for (const url of ["https://smba.trafficmanager.net/amer/", "https://smba.trafficmanager.net/teams", "https://smba.infra.gcc.teams.microsoft.com/teams"]) assert.ok(serves(url), url);
  for (const url of ["http://smba.trafficmanager.net/amer/", "https://smba.trafficmanager.net.example.org/", "https://another.trafficmanager.net/", "https://teams.microsoft.com.example.org/", "https://example-teams.microsoft.com/", "https://example.org/smba.trafficmanager.net"]) assert.ok(!serves(url), url);
  assert.equal(MICROSOFT.connect("emea"), "https://emea.botapi.skype.com/v3/websockets/connect");
});

test("nothing is sent to an address that isn't Microsoft's, wherever it comes from", async (t) => {
  const server = await FakeTeams.start(t), place = { chat: "19:x", url: "https://teams.example.org/", region: "emea", threads: true };
  const service = new Service({ account: { bot: BOT, team: TEAM, secret: SECRET }, on: { state() {} }, people: () => [{ id: ADA.id, place }], to: server.to, ms: QUICK });
  service.start();
  t.after(() => service.stop());
  await assert.rejects(service.post(`${ADA.id}/1`, { kind: "text", from: "note", text: "x", notice: "x", title: "atlas" }), (e) => e.code === "address");
});

test("setting it up: whole lines may be pasted, and what is wrong is said in a sentence", async (t) => {
  const server = await FakeTeams.start(t), look = ([bot, secret, team]) => ({ bot, secret, team });
  const text = setup.steps({ computer: "desk", command: "slash-rc" }).join("\n");
  for (const must of ["preview", "developing and testing only", "npm install -g @microsoft/teams.cli", "teams login", "teams status", "teams app create --name slash-rc --messaging-mode socket", "--scopes personal", "--install-link", "Public preview"]) assert.ok(text.includes(must), must);
  assert.ok(fs.existsSync(/--color-icon "(.+)"/.exec(text)[1]));
  assert.deepEqual(setup.fields.map((f) => [f.key, !!f.secret]), [["bot", false], ["secret", true], ["team", false]]);
  const fits = (key, v) => setup.fields.find((f) => f.key === key).looks.test(v);
  assert.ok(fits("bot", BOT) && fits("bot", `CLIENT_ID=${BOT}`) && fits("secret", `CLIENT_SECRET="${SECRET}"`) && fits("team", TEAM.toUpperCase()));
  assert.ok(!fits("bot", SECRET) && !fits("secret", "too short") && !fits("team", "example.org"));

  assert.deepEqual(await setup.check(look([`CLIENT_ID=${BOT}`, `CLIENT_SECRET="${SECRET}"`, `TENANT_ID=${TEAM.toUpperCase()}`]), { to: server.to }), { bot: BOT, team: TEAM, secret: SECRET });
  assert.equal(server.lines.size, 0, "it asks for a connection, but opens none");
  for (const [values, change, sentence] of [
    [[BOT, "another-invented-secret", TEAM], {}, /doesn't accept the bot's secret/],
    [[EVE.id, SECRET, TEAM], {}, /doesn't know this bot in your organization/],
    [[BOT, SECRET, EVE.id], {}, /doesn't let the bot sign in \(invalid_request\)/],
    [[BOT, SECRET, TEAM], { socketMode: false }, /teams app update <app id> --messaging-mode socket/],
    [[BOT, SECRET, TEAM], { socketMode: true, down: { amer: 503, emea: 503, apac: 503 } }, /didn't answer as they should \(connect-503\)/],
  ]) {
    Object.assign(server, change);
    await assert.rejects(setup.check(look(values), { to: server.to }), (e) => sentence.test(e.message) && !e.message.includes(values[1]) && !/AADSTS/.test(e.message));
  }
  server.down = { amer: 503 };
  assert.equal((await setup.check(look([BOT, SECRET, TEAM]), { to: server.to })).bot, BOT, "one region that works will do");
  await assert.rejects(setup.check(look([BOT, SECRET, TEAM]), { to: { ...server.to, login: "http://127.0.0.1:1" } }), /can't be reached/);
  assert.deepEqual(server.wrong, []);
});
