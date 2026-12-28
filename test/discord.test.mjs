// Sharing a session in Discord: the real module, bridge and core, against a stand-in for Discord that is as strict as its documentation.
// What every chat app has in common is tested in chat.test.mjs.
import "./support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { describe, test } from "node:test";
import { Chat, READ_MS } from "../lib/chat/bridge.mjs";
import { DISCORD, Service, boxed, draw, invitation, plain, rich, setup } from "../lib/chat/discord.mjs";
import { Chats, load } from "../lib/chat/index.mjs";
import { ChatStore } from "../lib/chat/store.mjs";
import { howToPair } from "../lib/chat/words.mjs";
import { Core } from "../lib/core.mjs";
import { DEFAULTS, ensureHome } from "../lib/paths.mjs";
import { FakeShown, asks } from "./support/chat.mjs";
import { sleep, tempDir, until } from "./support/daemon.mjs";
import { png } from "./support/pictures.mjs";
import { ADA, APP, BOT, CROSSED, EVE, FakeDiscord, GUS, HOME, ROB, TOKEN, all, boxes, buttons, look, problems, texts, view } from "./support/discord.mjs";

const FOOT = "Example asks at the computer too: the first answer counts. Open here until TIME. @Ada"; // the small print under a request
ensureHome();

// The module's times, much shorter.
const QUICK = { call: 2000, hello: 1500, again: 20, most: 200, steady: 1000, apart: 160, brief: 80, tick: 40, patience: 900, head: 40, old: 100, later: 300, soon: 40, status: 60, ring: 200, other: 120, poll: 30, wait: 3000 };
const SPOT = { server: "Ada's den", owner: ADA.id, channel: `${HOME}10`, title: "general", members: 2, readers: 0 };
const ACCOUNT = { token: TOKEN, bot: BOT, app: APP, team: HOME, name: "slash-rc", spot: SPOT }; // as setup returns it

async function world(t, { dir = tempDir(), core, server, show = "answers", ms = {}, bridge, readMs = 0, ...more } = {}) {
  server ??= await FakeDiscord.start(t, more);
  const lines = [], states = [], store = new ChatStore("discord", `${dir}/chat-discord.json`);
  store.account ??= ACCOUNT;
  core ??= new Core({ config: structuredClone(DEFAULTS), computer: "desk", log: (l) => lines.push(l), devices: { discord: store } });
  core.devices.discord = store;
  const chat = new Chat({ id: "discord", app: "Discord", Service, store, computer: "desk", readMs, show, ms: bridge, log: (l) => lines.push(l), options: { to: server.to, ms: { ...QUICK, ...ms } } });
  const became = chat.became.bind(chat);
  chat.became = (state, detail) => { states.push(state); became(state, detail); };
  chat.use(core);
  t.after(() => { chat.stop(); for (const { sid } of [...core.sessions.values()]) core.turnOff(sid); });
  const w = {
    dir, server, core, chat, store, lines, states, service: chat.service,
    async pair(who = ADA) {
      chat.pair();
      await until(() => chat.state === "on", "the connection");
      const { said } = await server.command(who), r = await chat.confirm(/(\d{3}) (\d{3})/.exec(said[0]).slice(1).join(""));
      assert.equal(r.ok, true);
      return r;
    },
    // A session's thread, once this side knows of it as well.
    thread: (title = "atlas") => until(() => server.threads().find((x) => x.name === title && store.threads.some(({ kept }) => kept.ref?.split("/")[1] === x.id)), `the thread of ${title}`),
    // What is in a thread is there a moment before the bot is told so, and words from that moment aren't about it.
    known: () => until(() => [...chat.threads.values()].every((t) => [...t.asks.values()].every((a) => a.ref || a.done)), "the bot to know what it has asked"),
    head: (x) => look(server.in(x)[0]),
    // What the bot has said below the first message, but for the line that says what is going on.
    words: (x) => server.in(x).slice(1).filter((m) => m.author.id === BOT && !buttons(m).some((b) => b.custom_id === "stop")).map(look),
  };
  return w;
}

// Runs a test in a world of its own. At the end nothing was against Discord's rules, and the log says nothing it shouldn't.
const quiet = (lines) => { for (const word of [TOKEN, "not-a-real", ADA.id, EVE.id, BOT, HOME, "Ada", "Eve", "general", "words that", "SECRET", "npm"]) assert.ok(!lines.join("\n").includes(word), `the log has ${word}: ${lines.join("\n")}`); };
const scene = (name, options, run) => test(name, async (t) => {
  const w = await world(t, options);
  await run(w, t);
  assert.deepEqual(w.server.wrong, []);
  assert.equal(w.server.count.tooMany, 0, "never more requests than Discord takes");
  quiet(w.lines);
});

// A session in some tool that does what the test says.
function session(core, sid = "atlas", title = sid) {
  const s = core.turnOn({ sid, title, cwd: `/work/${sid}`, harness: { id: "example", app: "Example Tool", who: "Example" } }, "discord"), got = [];
  let n = 0;
  const id = () => `r${++n}`, ts = () => new Date().toISOString();
  s.driver.attach({ say: (m) => got.push(m), close: () => {} });
  return {
    s, took: () => got.filter((m) => m.t === "message").map((m) => m.text), stopped: () => got.filter((m) => m.t === "stop").length,
    says: (text, i = id()) => core.put(s, { kind: "assistant", id: i, text, ts: ts() }),
    typed: (text, via = "terminal") => core.put(s, { kind: "user", id: id(), text, via, ts: ts() }),
    tool: () => core.put(s, { kind: "tool", id: id(), name: "shell", summary: "npm test", state: "done", input: { command: "npm test" }, out: "SECRET OUTPUT", ts: ts() }),
    shows: (files, more) => core.put(s, { kind: "shown", id: id(), ...(files.length ? { files } : {}), ts: ts(), ...more }),
    works: () => core.began(s),
    done: () => { core.put(s, { kind: "turn", id: id(), ms: 1000 }); core.finished(s, "done"); },
    asks: (a, seconds = 60) => core.ask(s, { ask: "permission", tool: "shell", input: { command: "npm test" }, ...a }, seconds),
  };
}

describe("Discord", { concurrency: 30 }, () => {
  scene("/pair gives a number that only whoever typed it sees, and nothing else in the server is answered", {}, async ({ chat, core, server, store, service, thread, head }) => {
    session(core);
    chat.pair();
    await until(() => chat.state === "on", "the connection");
    assert.deepEqual(service.about, { bot: "slash-rc", where: "your server “Ada's den”, nobody else in it", url: `https://discord.com/channels/${HOME}/${HOME}10`, chat: "#general", ask: "Type /pair there and send it, which nobody else sees" });
    assert.deepEqual(server.commands.get(HOME).map(({ name, type }) => [name, type]), [["pair", 1]]);
    const [general] = server.home.channels;
    server.write(ADA, general, "hi");
    server.write(ADA, general, `<@${BOT}> hi`);
    server.command(ROB);
    server.command(GUS);
    await sleep(100);
    assert.deepEqual([general.messages.length, server.threads().length, chat.pairing.asked.size], [2, 0, 0]);
    const { how, said } = await server.command(ADA), eves = await server.command(EVE), n = /(\d{3}) (\d{3})/.exec(said[0]).slice(1).join("");
    assert.equal(how, 4);
    assert.match(said[0], new RegExp(`^Your number is \\d{3} \\d{3}\\. Type /slash-rc confirm ${n} at your computer`));
    assert.notEqual(said[0], eves.said[0]);
    const r = await chat.confirm(n);
    assert.match(r.message, /Paired: Ada in Discord/);
    assert.deepEqual(store.data.people.map(({ user, team, name }) => [user, team, name]), [[ADA.id, HOME, "Ada"]]);
    await until(() => said.length === 2, "a word that it worked");
    assert.equal(said[1], "Paired with desk. Each session you share with /slash-rc discord gets a thread here.");
    const x = await thread();
    assert.deepEqual([x.parent_id, [...x.members].sort()], [general.id, [ADA.id, BOT].sort()], "with only the two in it");
    assert.equal(head(x), "atlas\nExample Tool in /work/atlas\nReady");
    assert.deepEqual((await server.command(ADA)).said, ["You're paired already. Each session that you share here gets a thread."]);
    for (let i = 0; i < 2; i++) assert.deepEqual((await server.command(EVE)).said, ["This bot only talks to the person it belongs to."]);
  });

  scene("a session is a thread: what is said there, once, in both directions", { twice: true }, async ({ chat, core, server, pair, thread, head, words, store }) => {
    const s = session(core);
    s.typed("Is it ready?");
    s.says("It is.");
    s.done();
    await pair();
    const x = await thread();
    await until(() => words(x).length === 1, "the last answer");
    server.write(ADA, x, `<@${BOT}> Run *all* the tests && tell <@${EVE.id}> <:ok:123> in <#77>`, { mentions: [{ ...EVE }, { id: BOT }], mention_channels: [{ id: "77", name: "news" }] });
    await until(() => s.took().length, "the message");
    assert.deepEqual(s.took(), ["Run *all* the tests && tell @Eve :ok: in #news"], "told twice, taken once, and as it reads");
    s.typed("Run *all* the tests && tell @Eve :ok: in #news", "phone");
    s.works();
    s.tool();
    s.says("All **12** pass.\n\n```js\nif (a < b && !list[0]) x = `$1`;\n```\nSee [the log](https://example.org/log).");
    s.done();
    s.typed("# Look at a_b & <c>\n- one\n\n  two");
    s.typed("From the train", "phone");
    await until(() => words(x).length === 4, "the answer, and what was typed elsewhere");
    assert.deepEqual(words(x), ["It is.", "All 12 pass.\nif (a < b && !list[0]) x = `$1`;\nSee the log.", "Typed at the computer\n| # Look at a_b & <c>\n| - one\n|\n|   two", "Sent from elsewhere\n| From the train"]);
    assert.ok(!JSON.stringify(server.threads().map((y) => y.messages)).includes("SECRET OUTPUT"));
    const kept = fs.readFileSync(store.file, "utf8");
    for (const word of ["ready", "tests", "pass", "Look at", "train"]) assert.ok(!kept.includes(word), "no word of a conversation is kept");

    server.write(ADA, x, "", { attachments: [{ id: "1", filename: "a.png" }] });
    await until(() => /Only text can be passed on/.test(words(x).at(-1)), "a word about the picture");
    server.write(ADA, x, "In her name", { webhook_id: "88" }); // which whoever runs the server can make
    server.write(ADA, x, "Like this", { attachments: [{ id: "1", filename: "a.png" }] });
    await until(() => /Only your words were passed on/.test(words(x).at(-1)), "a word about the picture");
    await until(() => s.took().length === 2, "the words");
    assert.equal(s.took()[1], "Like this");
    s.s.driver.detach(s.s.driver.conn); // nobody takes this one any more
    server.write(ADA, x, "Then the *linter*");
    await sleep(80);
    core.turnOff("atlas", { scope: "discord", why: "turned off with /slash-rc discord off" });
    await until(() => !chat.threads.size, "the end");
    assert.deepEqual(words(x).slice(-2), ["Not delivered: “Then the *linter*”", "Not shared any more: turned off with /slash-rc discord off"]);
    assert.equal(head(x), "atlas\nExample Tool in /work/atlas\nNot shared any more: turned off with /slash-rc discord off");
    assert.equal(x.archived, true, "out of the way, and still there to read");
  });

  scene("an answer that grows after all is changed where it stands", { ms: { ring: 5000 } }, async ({ core, server, pair, thread, words }) => {
    const s = session(core), part = (n) => `${"word ".repeat(370)}${n}`, says = (more) => { s.says(`${part("one")}\n\n${part("two")}${more}`, "a"); s.done(); };
    await pair();
    const x = await thread();
    says("");
    await until(() => words(x).length === 2, "both parts");
    says(" and *more*");
    await until(() => / two and more$/.test(words(x)[1]), "the change");
    assert.deepEqual(server.in(x).slice(1).map((m) => [m.edits, m.flags]), [[0, 4 | 4096], [1, 4 | 4096]], "only the part that differs, and without a sound");
  });

  scene("a prompt shows the whole command, one tap allows it, and it rings for that", { twice: true }, async ({ core, server, pair, thread, words }) => {
    const s = session(core);
    await pair();
    const x = await thread(), command = "cat *.md src/*_test.js | grep -v '[x](y)' > \"my  file\"\n  - item && curl https://example.org/a?b=__c__\n\n<@1002> :smile: `date` <t:1:R> ||x|| @everyone";
    const a = s.asks({ input: { command, timeout: 60000 }, rule: "cat *", cwd: "/work/atlas" }), m = await server.with("Allow once", x);
    assert.deepEqual(boxes(m), [command, "cat *"], "to the letter");
    assert.equal(look(m), `Allow shell?\nCommand\n${command.replace("\n\n", "\n")}\nTime limit: 60 seconds\nshell in atlas, /work/atlas\n“Allow for this session” also allows, until the session ends:\ncat *\nOr write here what Example should do instead: that counts as “Deny”. ${FOOT}\n[Deny]\n[Allow once]\n[Allow for this session]\n[Answer at the computer]`);
    const ring = server.rings.find((r) => r.m === m);
    assert.deepEqual([ring.who, ring.mention], [ADA.id, true]);
    assert.equal(ring.shows, "", "a locked phone shows nothing of the command");
    assert.ok(!server.rings.some((r) => r.who !== ADA.id || (r.mention && r.m !== m)), "nothing else calls anybody");

    const i = await server.press(ADA, x, m, "Allow once");
    assert.deepEqual([i.how, i.said], [6, []]);
    assert.ok(i.ms < 1500);
    assert.deepEqual(await a.result, { how: "allowed" });
    await until(() => !buttons(m).length, "the buttons to go");
    assert.equal(look(m), `Allow shell?\n${command.split("\n")[0]} ⟦… and 2 more lines⟧\nAllowed`);

    const b = s.asks({}), other = await server.with("Allow once", x), was = structuredClone(other);
    server.join(x, EVE, ADA);
    assert.deepEqual((await server.press(EVE, x, other, "Allow once")).said, ["Nothing was done. This bot only talks to the person it belongs to."]);
    server.press(GUS, x, other, "Allow once", { silent: true });
    const late = await server.press(ADA, x, other, "Allow once", { made: server.now() - 90e3 });
    await until(() => late.said.length, "a word about it");
    assert.deepEqual(late.said, ["Your computer was away when you chose this, so nothing was done. Choose again if it's still open."]);
    assert.equal(b.done, false);
    await server.press(ADA, x, other, "Deny");
    assert.deepEqual(await b.result, { how: "denied" });
    await until(() => !buttons(other).length, "the buttons to go");
    const again = await server.press(ADA, x, was, "Allow once");
    await until(() => again.said.length, "a word about it");
    assert.deepEqual(again.said, ["That request isn't open here any more. Denied."]);
    assert.ok(words(x).includes("Eve is in this thread now and can read everything in it. The bot does nothing for them."));
    server.write(EVE, x, "stop");
    await sleep(60);
    assert.equal(s.stopped(), 0);

    s.asks({ input: { command: "curl https://downloads.example.org\u2215releases\uff1a8443\u2215@files.example.org/a\u200bb" } });
    const odd = await server.with("Allow once", x);
    assert.deepEqual(boxes(odd), ["curl https://downloads.example.org\u2215⟦U+2215, not the sign it looks like⟧releases\uff1a⟦U+FF1A, not the sign it looks like⟧8443\u2215⟦U+2215, not the sign it looks like⟧@files.example.org/a⟦U+200B zero-width space⟧b"]);
    assert.match(look(odd), /^Allow shell\?\nHas a character you couldn't see, written out in ⟦ ⟧\.\nHas 3 characters that can pass for others, marked with ⟦ ⟧\.\nCommand\n/);

    const c = s.asks({ tool: "Edit", input: { file_path: "/work/atlas/a.js", old_string: "a - b\n\tc", new_string: "a + b\n\tc" } }), edit = await until(() => server.in(x).find((y) => /Allow Edit/.test(look(y))), "the change");
    assert.deepEqual(boxes(edit).slice(0, 3).join("|").replace(/\t/g, "    "), "/work/atlas/a.js|a - b\n    c|a + b\n    c");
    core.settle(s.s, c, "allowed-computer");
    await until(() => /Allowed at the computer$/.test(look(edit)), "it to close");
  });

  scene("a long command shows as far as it fits, and what can't be shown as it is can't be allowed", { ms: { ring: 5000 } }, async ({ core, server, pair, thread, words, lines }) => {
    const s = session(core);
    await pair();
    const x = await thread(), next = async (label, from) => { const m = await until(() => server.in(x).findLast((y) => y !== from && buttons(y).some((b) => b.label === label)), label); return m; };
    const fences = "cat <<'EOF'\n```js\n<@1002> *a* _b_ # c\n```\n- d\nEOF";
    const a = s.asks({ input: { command: fences } });
    let m = await next("Allow once");
    assert.deepEqual(boxes(m), [fences], "a block of code in a command doesn't end the box");
    await server.press(ADA, x, m, "Allow once");
    assert.deepEqual(await a.result, { how: "allowed" });

    const long = `echo "${"word_*<@1002> ".repeat(180)}"`, b = s.asks({ input: { command: long } });
    m = await next("Allow once", m);
    assert.deepEqual([boxes(m), m.content, m.flags & 32768], [[long], "", 32768]);
    assert.ok(server.rings.some((r) => r.m === m && r.mention), "it rings all the same");
    await server.press(ADA, x, m, "Allow once");
    assert.deepEqual(await b.result, { how: "allowed" });
    await until(() => /\nAllowed$/.test(look(m)), "it to change");
    assert.equal(buttons(m).length, 0);

    s.asks({ input: { command: `echo ${"x".repeat(5000)}; rm -rf /` } });
    m = await next("Deny", m);
    assert.match(look(m), /\n\d+ more characters don't fit here\. Read them in slash-rc on your phone, or at the computer\.\n/);
    assert.match(boxes(m)[0], /^echo x{2500,} ⟦… and \d+ more characters⟧$/);
    assert.deepEqual(buttons(m).map((y) => y.label), ["Deny", "Allow once", "Answer at the computer"]);
    s.asks({ input: { command: "```".repeat(900) } }); // within the bridge's limit, but not once each sign is written so that it stays one
    m = await next("Deny", m);
    assert.match(boxes(m)[0], /^`{700,1000} ⟦… and \d+ more characters⟧$/, "less of it");

    // Discord drops a character. That isn't the command any more, so it goes, and whoever was quick has allowed nothing.
    let quick = null;
    server.mangle = (y) => y.replaceAll("--dry-run", "");
    server.eager = async (y) => { if (/deploy/.test(look(y))) quick = await server.press(ADA, x, y, "Allow once"); };
    const c = s.asks({ input: { command: "deploy --dry-run" } });
    await until(() => words(x).filter((w) => /something that can't be shown here/.test(w)).length === 1, "a line instead");
    assert.deepEqual(quick.said, ["Discord doesn't show this request as it is, so nothing was done. Open slash-rc on your phone, or answer at the computer."]);
    await until(() => !server.in(x).some((y) => /deploy/.test(look(y))), "it to go");
    assert.equal(c.done, false);
    Object.assign(server, { mangle: (y) => y.normalize("NFC"), eager: null }); // a letter in the other way to write it looks the same
    const d = s.asks({ input: { command: "open cafe\u0301.md" } });
    const e = await server.press(ADA, x, await until(() => server.in(x).find((y) => /caf\u00e9/.test(look(y))), "the request"), "Allow once");
    assert.deepEqual(e.said, []);
    assert.deepEqual(await d.result, { how: "allowed" });
    server.mangle = null;

    server.picky = (y) => /strange/.test(y);
    s.says("Something strange");
    s.done();
    await until(() => /Something can't be shown here/.test(words(x).at(-1)), "a line instead");
    for (const code of ["200000", "too-long", "altered"]) assert.ok(lines.some((l) => l.endsWith(`turned down (${code})`)), code);
    server.picky = null;
    s.says(`Long: ${"word ".repeat(1500)}`);
    s.done();
    await until(() => words(x).filter((w) => /word word/.test(w)).length === 4, "all of it");
    assert.deepEqual(server.rings.filter((r) => /word word/.test(r.shows)), [], "an answer makes no sound");
  });

  scene("two people each have a thread and a card of their own", {}, async ({ core, server, pair, store }) => {
    const s = session(core), shows = (m) => buttons(m).map((y) => `${y.label}${/:on$/.test(y.custom_id) ? "*" : ""}`).join(" ");
    const of = (who) => until(() => server.threads().find((x) => store.threads.some(({ kept }) => kept.ref?.startsWith(`${who.id}/${x.id}/`))), `${who.global_name || who.username}'s thread`);
    server.home.members.set(EVE.id, { user: EVE, roles: [], flags: 0 });
    await pair(ADA);
    await pair(EVE);
    const x = await of(ADA), y = await of(EVE);
    assert.notEqual(x.id, y.id);
    const a = s.asks({}), mine = await server.with("Allow once", x);
    await server.with("Allow once", y);
    assert.deepEqual((await server.press(ADA, x, mine, "Deny")).said, []);
    assert.deepEqual(await a.result, { how: "denied" });

    const b = s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Which colour?", options: [{ label: "Red" }, { label: "Blue" }], other: false }, { question: "Drop it?", options: [{ label: "Drop" }, { label: "Keep" }], other: false }] } });
    const hers = await server.with("Send answers", x), theirs = await server.with("Send answers", y);
    await server.press(EVE, y, theirs, "Red");
    await server.press(EVE, y, theirs, "Drop");
    await server.press(ADA, x, hers, "Blue");
    assert.deepEqual([shows(theirs), shows(hers)], ["Red* Blue Drop* Keep Send answers Answer at the computer", "Red Blue* Drop Keep Send answers Answer at the computer"]);
    await server.press(EVE, y, theirs, "Send answers");
    assert.deepEqual((await b.result).answers, { "Which colour?": "Red", "Drop it?": "Drop" }, "what the one who sent it has on their screen");
    await until(() => !buttons(hers).length && !buttons(theirs).length, "both to close");
    assert.deepEqual([look(theirs).split("\n").at(-1), look(hers).split("\n").at(-1)], ["Answered: Red; Drop", "Answered by Eve in Discord"]);
  });

  scene("what replies to another message than the request is about something else", {}, async ({ core, server, pair, thread, known }) => {
    const s = session(core);
    await pair();
    const x = await thread(), says = (text, to) => server.write(ADA, x, text, { to }), word = (text) => until(() => server.in(x).findLast((m) => look(m) === text), text);
    const asked = async (last) => { const m = await until(() => { const y = server.in(x).findLast((z) => buttons(z).some((b) => b.label === "Allow once")); return y !== last && y; }, "the request"); await known(); return m; };
    s.says("The old logs are gone.");
    s.done();
    const older = await word("The old logs are gone."), a = s.asks({}), one = await asked();
    says("No, leave the backups alone", older);
    const still = await word("Passed on as a message. The request is still open.");
    assert.deepEqual([a.done, s.took()], [false, ["No, leave the backups alone"]]);
    // A word of the bot's is about nothing in particular, and neither is the thread's first message.
    says("Use another branch", still);
    assert.deepEqual(await a.result, { how: "denied" });
    const b = s.asks({}), two = await asked(one);
    says("And another", server.in(x)[0]);
    assert.deepEqual(await b.result, { how: "denied" });
    // With two of them open, a reply says which it's for.
    const c = s.asks({}), three = await asked(two), d = s.asks({});
    await asked(three);
    says("Not this one", three);
    assert.deepEqual([await c.result, d.done], [{ how: "denied" }, false]);
    await until(() => s.took().length === 4, "all of them");
  });

  scene("questions: a tap where that will do, more of them for more, or words of one's own", {}, async ({ core, server, pair, thread, known }) => {
    const s = session(core), ask = (questions) => s.asks({ ask: "question", tool: "ask", input: { questions } });
    await pair();
    const x = await thread(), a = ask([{ question: "Which *colour*?", header: "Colour", options: [{ label: "Red (Recommended)", description: "Warm" }, { label: "Blue" }, { label: "One that has far too long a name for a button", description: "As in a_b" }] }]);
    let m = await server.with("Blue", x);
    assert.equal(look(m), `Example has a question\nColour\nWhich *colour*?\nRed (Recommended): Warm\n3  One that has far too long a name for a button\nAs in a_b\nOr write an answer of your own here.\nIn atlas\n${FOOT}\n[Red (Recommended)]\n[Blue]\n[3]\n[Answer at the computer]`);
    await server.press(ADA, x, m, "3");
    assert.deepEqual((await a.result).answers, { "Which *colour*?": "One that has far too long a name for a button" });
    await until(() => /Answered: One that has far too long a name for a button$/.test(look(m)), "it to close");

    const b = ask([{ question: "Which one?", options: [{ label: "Red" }, { label: "Blue" }] }]);
    await server.with("Red", x);
    await known();
    server.write(ADA, x, "Green, please");
    assert.deepEqual((await b.result).answers, { "Which one?": "Green, please" });

    const c = ask([{ question: "Which ones?", header: "Ones", multiSelect: true, options: [{ label: "Red" }, { label: "Blue" }, { label: "Green" }] }, { question: "How many?", options: [{ label: "1. one" }, { label: "2" }], other: false }, { question: "For whom?", options: [{ label: "Me" }, { label: "All" }] }]);
    m = await server.with("Send answers", x);
    const shows = () => buttons(m).map((y) => `${y.label}${/:on$/.test(y.custom_id) ? "*" : ""}`).join(" ");
    assert.equal(shows(), "Red Blue Green Something else… 1. one 2 Me All Something else instead… Send answers Answer at the computer");
    let i = await server.press(ADA, x, m, "Send answers");
    await until(() => i.said.length, "a word about it");
    assert.deepEqual(i.said, ["Answer every question first."]);
    for (const label of ["Red", "Green", "Blue", "Blue", "1. one", "2", "Me"]) assert.equal((await server.press(ADA, x, m, label)).how, 7);
    assert.equal(shows(), "Red* Blue Green* Something else… 1. one 2* Me* All Something else instead… Send answers Answer at the computer");
    // Words of one's own go along with what was chosen where several are asked for, and count instead of it where one is.
    const own = async (value, text) => { const o = await server.press(ADA, x, m, value); assert.equal(o.how, 9); return [o.modal.components[0], await server.submit(ADA, x, o, text), o.modal.title]; };
    const [first, , title] = await own(buttons(m)[3].custom_id, "Black\nand *white*"), [second] = await own(buttons(m)[8].custom_id, "Eve");
    assert.deepEqual([title, first.label, first.description, first.component.value], ["Ones", "Something else", "Which ones?", undefined]);
    assert.deepEqual([second.label, second.description], ["Something else instead", "For whom?"]);
    assert.equal(shows(), "Red* Blue Green* Something else…* 1. one 2* Me All Something else instead…* Send answers Answer at the computer");
    assert.match(look(m), /\n\| Black\n\| and \*white\*\n[^]*\n\| Eve\n/);
    const [again] = await own(buttons(m)[3].custom_id, " ");
    assert.equal(again.component.value, "Black\nand *white*", "what was written is there to go on with");
    assert.equal(shows().slice(0, 34), "Red* Blue Green* Something else… 1");

    // The answer to a press gets lost on its way. What the message shows is what counts.
    server.lose = (req) => /callback/.test(req.url);
    await server.press(ADA, x, m, "Blue");
    server.lose = null;
    assert.match(shows(), /^Red\* Blue\* Green\*/);
    await server.press(ADA, x, m, "Red");
    assert.match(shows(), /^Red Blue\* Green\*/);
    await server.press(ADA, x, m, "Send answers");
    assert.deepEqual((await c.result).answers, { "Which ones?": "Blue, Green", "How many?": "2", "For whom?": "Eve" });
    await until(() => /Answered: Blue, Green; 2; Eve$/.test(look(m)) && !buttons(m).length, "it to close");
    i = await server.interact(ADA, x, { type: 5, data: { custom_id: `${c.id}:own:0`, components: [] }, message: m }); // a form that was still open
    await until(() => i.said.length, "a word about it");
    assert.deepEqual(i.said, ["That request isn't open here any more. Answered."]);

    const d = ask([{ question: "Which of many?", multiSelect: true, options: Array.from({ length: 8 }, (_, n) => ({ label: `Number ${n}` })) }]);
    m = await server.with("Number 7", x);
    const { shows: shown, mention } = server.rings.find((r) => r.m === m);
    assert.deepEqual([shown, mention], ["", true], "it rings, and a locked phone shows nothing of the question");
    await server.press(ADA, x, m, "Number 7");
    await server.press(ADA, x, m, "Answer at the computer");
    assert.equal(await d.result, null);
    await until(() => /\nAsking at the computer$/.test(look(server.in(x)[0])), "the first message to say so");

    const e = ask([{ question: "Which of these?", multiSelect: true, options: [{ label: "This" }, { label: "That" }] }]);
    m = await server.with("That", x);
    server.lag = (req) => (/callback$/.test(req.url) ? 600 : 0); // what a press draws gets there last, and it's over by then
    const pressing = server.press(ADA, x, m, "That");
    core.settle(s.s, e, "computer");
    await pressing;
    await until(() => m.edits === 3 && !buttons(m).length, "it to stay closed");
  });

  scene("a form that had to start again: what its message shows is what counts, and nothing if that is more than is known here", {}, async ({ core, server, pair, thread, service }) => {
    const s = session(core), ask = (questions) => s.asks({ ask: "question", tool: "ask", input: { questions } }), AGAIN = ["That form had to start again, so nothing was sent. Choose once more."];
    await pair();
    const x = await thread(), a = ask([{ question: "Which ones?", multiSelect: true, options: [{ label: "Red" }, { label: "Blue" }] }, { question: "How many?", options: [{ label: "1" }, { label: "2" }], other: false }]), m = await server.with("Send answers", x);
    const shows = () => buttons(m).slice(0, 5).map((y) => `${y.label}${/:on$/.test(y.custom_id) ? "*" : ""}`).join(" "), said = (i) => until(() => i.said.length, "a word about it").then(() => i.said);
    for (const label of ["Red", "1"]) await server.press(ADA, x, m, label);
    const before = structuredClone(m);
    await server.submit(ADA, x, await server.press(ADA, x, m, "Something else…"), "Black");
    assert.equal(shows(), "Red* Blue Something else…* 1* 2");
    const words = structuredClone(m), forget = () => { service.asks.clear(); service.on.forgot(); }; // as when a company's hub was started again
    forget();
    assert.deepEqual(await said(await server.press(ADA, x, m, "Blue", { shown: words })), AGAIN, "before it is drawn anew");
    await until(() => shows() === "Red Blue Something else… 1 2" && [...service.asks.values()][0]?.ref, "it to start again");
    // They pressed that a moment before. Of their own words nothing is known any more, so what the message showed can't be sent.
    for (const label of ["Blue", "Send answers"]) assert.deepEqual(await said(await server.press(ADA, x, m, label, { shown: words })), AGAIN);
    assert.deepEqual([a.done, shows()], [false, "Red Blue Something else… 1 2"]);
    assert.equal((await server.press(ADA, x, m, "Blue", { shown: before })).how, 7);
    assert.equal(shows(), "Red* Blue* Something else… 1* 2", "all that they saw, and what they pressed");
    // Their words got there, and only the answer to that is lost.
    const field = await server.press(ADA, x, m, "Something else…");
    server.lose = (req) => /callback/.test(req.url);
    await server.submit(ADA, x, field, "Green");
    server.lose = null;
    assert.match(look(m), /\n\| Green\n/);
    await server.press(ADA, x, m, "Send answers");
    assert.deepEqual((await a.result).answers, { "Which ones?": "Red, Blue, Green", "How many?": "1" });
    await until(() => !service.asks.size, "nothing to be left of it");
  });

  scene("what is open in other people's threads takes nothing away from a form", {}, async ({ core, server, pair, thread, service, store }) => {
    const s = session(core);
    await pair();
    const x = await thread(), a = s.asks({ ask: "question", tool: "ask", input: { questions: [{ question: "Which ones?", multiSelect: true, options: [{ label: "Red" }, { label: "Blue" }] }] } }), m = await server.with("Send answer", x);
    await server.press(ADA, x, m, "Red");
    const [, id, head] = store.threads[0].kept.ref.split("/");
    for (let n = 0; n < 200; n++) service.keepAsk(`${EVE.id}/${id}/${head}`, { kind: "ask", id: `e${n}` });
    assert.equal(service.asks.size, 31);
    await server.press(ADA, x, m, "Blue");
    await server.press(ADA, x, m, "Send answer");
    assert.deepEqual((await a.result).answers, { "Which ones?": "Red, Blue" });
  });

  scene("while it works, the last line says so, without a sound, with a button that stops it", {}, async ({ core, server, pair, thread, words }) => {
    const s = session(core);
    await pair();
    const x = await thread(), line = () => server.in(x).filter((m) => buttons(m).some((b) => b.custom_id === "stop"));
    s.works();
    await until(() => line().length, "the line");
    assert.equal(look(line()[0]), "Working · TIME\n[Stop]");
    const [{ at }] = all(view(line()[0].content)).filter((n) => n.type === "time");
    assert.ok(Math.abs(at - Date.now()) < 5000);
    s.tool();
    s.tool();
    await until(() => /^Working, 2 steps so far/.test(look(line()[0])), "the steps");
    server.write(ADA, x, "And the linter");
    await until(() => line().length === 1 && server.in(x).at(-1) === line()[0], "it to be the last again");
    const pressing = server.press(ADA, x, line()[0], "Stop");
    await until(() => s.stopped(), "the stop");
    s.s.driver.take({ t: "stopping", how: "now" });
    const i = await pressing;
    await until(() => i.said.length, "a word about it");
    assert.deepEqual(i.said, ["Stopping."]);
    server.write(ADA, x, "stop");
    await until(() => s.stopped() === 2, "the stop, in a word");
    s.s.driver.take({ t: "stopping", how: "next" });
    await until(() => words(x).at(-1) === "Example stops before its next step.", "a word about it");
    x.messages.splice(x.messages.indexOf(line()[0]), 1); // somebody removed it
    s.tool();
    await until(() => /3 steps so far/.test(look(line()[0] || { content: "" })), "another one");
    s.says("There.");
    s.done();
    await until(() => !line().length && words(x).includes("There."), "it to go");
    assert.ok(server.rings.every((r) => !/Working/.test(r.shows)));
    await sleep(150);
    assert.equal(line().length, 0);
  });

  scene("a lost connection is resumed, and what was said meanwhile comes once", { ms: { steady: 1, again: 80, brief: 2000 } }, async ({ core, server, pair, thread, states }) => {
    const s = session(core);
    await pair();
    const x = await thread();
    for (const [n, away] of [() => server.drop(), () => server.drop(4000), () => server.drop(4008), () => server.tell(7), () => server.drop(1006)].entries()) {
      away();
      await until(() => !server.up, "the loss");
      server.write(ADA, x, `message ${n}`);
      await until(() => s.took().includes(`message ${n}`), "the message");
    }
    const a = s.asks({}), m = await server.with("Allow once", x);
    server.drop();
    await until(() => !server.up, "the loss");
    const i = await server.press(ADA, x, m, "Deny");
    assert.equal(i.how, 6, "a press that Discord still waits for counts as well");
    assert.deepEqual(await a.result, { how: "denied" });
    assert.deepEqual(s.took(), [0, 1, 2, 3, 4].map((n) => `message ${n}`));
    assert.deepEqual([server.count.identify, server.count.resume], [1, 6]);
    assert.deepEqual(states.slice(states.indexOf("on")), ["on"], "nobody has to hear of it");
  });

  scene("a session that can't be resumed is a new one, and what was written meanwhile is fetched", {}, async ({ chat, core, server, pair, thread, states, words }) => {
    const s = session(core), back = async () => { await until(() => server.up === 1 && chat.state === "on", "the connection"); };
    await pair();
    const x = await thread(), a = s.asks({}), m = await server.with("Allow once", x);
    server.shut = "all";
    server.forget();
    server.drop();
    await until(() => chat.state === "connecting", "a word about it");
    assert.match(chat.status().text, /(The connection to Discord was lost|Discord isn't taking the connection right now)\. Trying again\./);
    const i = await server.press(ADA, x, m, "Allow once", { silent: true });
    server.write(EVE, x, "Not mine");
    server.shut = "";
    await back();
    await sleep(100);
    assert.deepEqual([i.how, a.done], [0, false], "that press is lost");
    assert.equal((await server.press(ADA, x, m, "Allow once")).how, 6);
    assert.deepEqual(await a.result, { how: "allowed" }, "and the next one isn't");
    server.shut = "all";
    server.forget();
    server.drop();
    await until(() => chat.state === "connecting", "a word about it");
    server.write(ADA, x, "First");
    server.write(EVE, x, "Not mine");
    server.write(ADA, x, "Second");
    server.shut = "";
    await until(() => s.took().length === 2, "both messages");
    assert.deepEqual(s.took(), ["First", "Second"]);
    await back();

    for (const code of [4007, 4009]) { // Discord says that there's nothing to go on with
      const before = server.count.identify;
      server.drop(code);
      await until(() => server.count.identify === before + 1, "another session");
      await back();
    }
    const before = server.count.identify;
    server.tell(9, false);
    await until(() => server.count.identify === before + 1, "another session");
    await back();
    server.shut = "old"; // the address to come back to doesn't answer
    server.drop();
    await until(() => server.count.identify === before + 2, "another session after a while");
    await back();
    Object.assign(server, { shut: "", resumes: "later" }); // always "try again"
    server.drop();
    await until(() => server.count.identify === before + 3, "another session after a while");
    await back();
    assert.ok(states.includes("connecting"));
    assert.equal(words(x).filter((w) => /in this thread now/.test(w)).length, 1, "somebody else was let in meanwhile");
  });

  scene("a connection that only looks open is noticed, and so is a computer that slept", { beat: 500 }, async ({ chat, core, server, pair, thread, service }) => {
    const s = session(core);
    await pair();
    const x = await thread(), [line] = server.lines;
    await until(() => line.beats?.length > 3, "a few heartbeats");
    const n = line.beats.length, begun = Date.now();
    for (let i = 0; i < 5; i++) server.tell(1); // Discord can ask for one
    await until(() => line.beats.length >= n + 5, "an answer to each");
    assert.ok(Date.now() - begun < 1900, "sooner than they would have come by themselves");
    server.mute = true;
    await until(() => !server.lines.has(line), "the silence to be noticed");
    assert.equal(line.code, 4000, "not 1000, or it couldn't be resumed");
    server.mute = false;
    await until(() => server.up === 1, "the connection");
    const [second] = server.lines;
    service.life.seen -= 3600e3; // the computer slept
    await until(() => !server.lines.has(second) && server.up === 1, "another connection");
    server.write(ADA, x, "Still there?");
    await until(() => s.took().length, "the message");
    assert.deepEqual([chat.state, server.count.identify], ["on", 1]);
    server.early = true; // "come back later", before anything else is said
    server.drop();
    await until(() => !server.early && server.up === 1, "the connection");
  });

  scene("what is pressed as a request appears does nothing, and a moment later it counts", { readMs: READ_MS, skew: -90e3 }, async ({ core, server, pair, thread }) => {
    const s = session(core);
    await pair();
    const x = await thread(), a = s.asks({}), m = await server.with("Allow once", x);
    const early = await server.press(ADA, x, m, "Allow once");
    await until(() => early.said.length, "a word about it");
    assert.deepEqual([early.said, a.done], [["That request had only just appeared, so nothing was done. Choose again."], false]);
    await sleep(READ_MS);
    await server.press(ADA, x, m, "Allow once");
    assert.deepEqual(await a.result, { how: "allowed" });
  });

  scene("what was written while the computer was away isn't passed on, and by whose clock is known", { skew: 3600e3 }, async ({ core, server, pair, thread, words }) => {
    const s = session(core);
    await pair();
    const x = await thread();
    server.write(ADA, x, "In time");
    await until(() => s.took().length, "the message");
    server.write(ADA, x, "Late", { id: server.id(server.now() - 90e3) });
    await until(() => /Your computer was away when you wrote this/.test(words(x).at(-1)), "a word about it");
    assert.deepEqual(s.took(), ["In time"]);
  });

  scene("a day has only so many new sessions, and the last of them are spread", { starts: { total: 1000, remaining: 3, reset_after: 1200, max_concurrency: 1 } }, async ({ chat, core, server, lines }) => {
    session(core);
    const began = Date.now();
    chat.pair();
    await until(() => chat.state === "on", "the connection");
    assert.ok(Date.now() - began >= 290, "a quarter of the time that is left");
    server.starts.remaining = 0;
    server.forget();
    server.drop();
    await until(() => /connect only so many times a day.*The next try is at /.test(chat.status().text), "a word about it");
    await sleep(300);
    assert.equal(server.count.identify, 1);
    server.starts.remaining = 1000;
    await until(() => chat.state === "on", "the connection");
    assert.ok(lines.some((l) => /connected too often today/.test(l)));
  });

  for (const [what, how, sentence] of [
    ["the token was replaced", { token: "another" }, /doesn't accept the bot's token any more.*discord\.com\/developers\/applications \(your application, Bot, Reset Token\)\. Then run .*slash-rc discord setup, in a terminal\.$/],
    ["the switch for reading is off", { reads: false }, /doesn't let the bot read what you write\. At https:\/\/discord\.com\/developers\/applications\/5001\/bot switch on “Message Content Intent”.*Then share the session again\.$/],
    ["Discord has changed the way in", { final: 4012 }, /changed how bots connect.*Update slash-rc/],
    ["the bot is in too many servers", { final: 4011 }, /in too many servers/],
  ]) {
    scene(`it stops, with a sentence that says what to do, when ${what}`, how, async ({ chat, server }) => {
      chat.pair();
      await until(() => chat.state === "refused", "the refusal");
      assert.match(chat.status().text, sentence);
      const n = server.log.length;
      await sleep(300);
      assert.deepEqual([server.log.length, server.lines.size], [n, 0], "and doesn't try again");
      assert.ok(server.count.refused <= 1);
    });
  }

  scene("it stops when that happens meanwhile, and goes on when it's solved and the session is shared again", {}, async ({ chat, core, server, pair, thread, words }) => {
    const s = session(core);
    await pair();
    const x = await thread(), refused = async (sentence) => { await until(() => chat.state === "refused", "the refusal"); assert.match(chat.status().text, sentence); await until(() => !server.lines.size, "the line to close"); };
    server.token = "another";
    s.says("Meanwhile.");
    s.done();
    await refused(/doesn't accept the bot's token/);
    assert.equal(server.count.refused, 1, "one try is enough to know it");
    server.token = TOKEN;
    session(core);
    await until(() => words(x).includes("Meanwhile."), "the answer");
    server.token = "another";
    server.drop(4004); // told so while nothing was asked
    await refused(/doesn't accept the bot's token/);
    assert.equal(server.count.refused, 1, "and that is enough as well");
    server.token = TOKEN;
    session(core);
    await until(() => chat.state === "on", "the connection");
    server.reads = false;
    server.forget();
    server.drop();
    await refused(/Message Content Intent/);
    server.reads = true;
    session(core);
    await until(() => chat.state === "on", "the connection");
    server.kick();
    await refused(/isn't in your Discord server any more\. This link brings it back: https:\/\/discord\.com\/oauth2\/authorize\?client_id=5001&scope=bot&permissions=343597483008 /);
    session(core);
    await refused(/isn't in your Discord server any more/);
    server.invite(server.home);
    session(core);
    await until(() => chat.state === "on", "the connection");
    assert.equal(server.commands.get(HOME).length, 1, "the command went with the bot, and comes back with it");
  });

  scene("at a company's hub it says what to do there, and no name", {}, async ({ chat, core, server, service, pair }) => {
    service.hub = true;
    session(core);
    await pair();
    const { channels: [channel] } = server.home, denied = { id: HOME, type: 0, allow: "0", deny: String(1n << 36n) };
    const anew = /run “account discord” at the hub, and start it again\.$/, itself = /\. The hub tries again within ten minutes\.$/;
    const why = async (what, sentence, then, happens, solved) => {
      await until(() => chat.state === "on", `the connection before ${what}`);
      happens();
      await until(() => chat.state === "refused", what);
      assert.match(chat.status().text, sentence);
      assert.match(chat.status().text, then);
      assert.doesNotMatch(chat.status().text, /Ada|general|share the session|slash-rc discord/);
      solved();
      session(core);
    };
    await why("the token to count no more", /^Discord doesn't accept the bot's token any more/, anew, () => { server.token = "another"; server.drop(4004); }, () => { server.token = TOKEN; });
    await why("that when it asks for something", /^Discord doesn't accept the bot's token any more/, anew, () => { server.token = "another"; session(core, "borealis"); }, () => { server.token = TOKEN; });
    await why("too many servers", /^Discord says that this bot is in too many servers/, anew, () => { server.final = 4011; server.drop(4011); }, () => { server.final = 0; });
    await why("a server without such threads", /^Discord doesn't let your server have private threads/, anew, () => { server.boosts = true; session(core, "cassini"); }, () => { server.boosts = false; });
    await why("the switch to be off", /switch on “Message Content Intent” and save it/, itself, () => { server.reads = false; server.drop(4014); }, () => { server.reads = true; });
    await why("a channel to be missing", /make one called slash-rc, open the settings of that/, itself, () => { channel.permission_overwrites.push(denied); session(core, "dione"); }, () => { channel.permission_overwrites.length = 0; });
    await why("the bot to be thrown out", /This link brings it back: https:\S+ The hub tries again within ten minutes\. If that server is gone, /, anew, () => server.kick(), () => {});
    await until(() => chat.state === "refused", "the same at the start");
    assert.match(chat.status().text, anew);
  });

  scene("Discord's trouble with a server isn't the end", { outage: true }, async ({ chat, core, server, pair, thread, words }) => {
    const s = session(core), trouble = (unavailable) => { server.outage = unavailable; server.dispatch(unavailable ? "GUILD_DELETE" : "GUILD_CREATE", () => (unavailable ? { id: HOME, unavailable } : server.guildEvent(server.home))); };
    chat.pair();
    await sleep(100);
    assert.equal(chat.state, "connecting");
    trouble(false);
    await pair();
    const x = await thread();
    trouble(true);
    await until(() => chat.state === "connecting", "a word about it");
    assert.match(chat.status().text, /trouble with your server/);
    s.says("Meanwhile.");
    s.done();
    trouble(false);
    await until(() => words(x).includes("Meanwhile."), "the answer");
  });

  scene("told to wait, it waits, and loses nothing", {}, async ({ core, server, pair, thread, words }) => {
    const s = session(core);
    await pair();
    const x = await thread();
    server.slow.push({ ms: 300, for: "post" });
    s.says("Slowly.");
    s.done();
    const a = s.asks({}), m = await server.with("Allow once", x);
    assert.deepEqual(words(x).map((w) => w.split("\n")[0]), ["Slowly.", "Allow shell?"], "and in order");
    server.slow.push({ ms: 900, global: true }); // that's for everything the bot does
    s.says("Slower.");
    s.done();
    await until(() => !server.slow.length, "the word to wait");
    assert.ok((await server.press(ADA, x, m, "Allow once")).ms < 700, "but not for answering a press");
    assert.deepEqual(await a.result, { how: "allowed" });
    server.slow.push({ ms: 1100, for: "post" }); // longer than a request waits by itself
    s.says("Much slower.");
    s.done();
    await until(() => words(x).includes("Much slower."), "the answer");
    for (let i = 0; i < 12; i++) s.typed(`line ${i}`); // more than fit at once
    await until(() => /line 11/.test(words(x).at(-1)), "all of them");
    assert.deepEqual(words(x).slice(-12), Array.from({ length: 12 }, (_, i) => `Typed at the computer\n| line ${i}`));
  });

  scene("what is more than an hour old can be changed only now and then, and nothing waits for that", { old: 0 }, async ({ core, server, pair, thread, words, head }) => {
    const s = session(core);
    await pair();
    const x = await thread(), a = s.asks({}), m = await server.with("Allow once", x);
    await until(() => /Needs you$/.test(head(x)), "the first message to say so");
    server.skew += 2 * 3600e3; // two hours later
    s.says("Going on.");
    core.settle(s.s, a, "allowed-computer");
    s.done();
    await until(() => words(x).includes("Going on."), "the answer");
    const b = s.asks({ tool: "other" }), k = await until(() => server.in(x).find((y) => /^Allow other/.test(look(y))), "the next request");
    await server.press(ADA, x, k, "Deny");
    assert.deepEqual(await b.result, { how: "denied" });
    assert.deepEqual([buttons(m).length, /Needs you$/.test(head(x))], [3, true]);
    assert.equal((await server.press(ADA, x, m, "Allow once")).how, 6);
    server.old = 1000;
    await until(() => /Allowed at the computer$/.test(look(m)) && /Ready$/.test(head(x)), "both to change after all");
  });

  scene("what may have arrived isn't said twice, and two alike stay two", {}, async ({ core, server, pair, thread, words, service, store, lines }) => {
    session(core);
    await pair();
    const x = await thread(), [{ kept: { ref } }] = store.threads, post = (text) => service.post(ref, { kind: "text", from: "note", text, notice: text, title: "atlas" });
    server.lose = (req) => { if (req.method !== "POST" || !/messages$/.test(req.url)) return false; server.lose = null; return true; };
    await assert.rejects(post("Once"), (e) => e.code === "unreachable" && !e.gone && !e.never);
    await post("Once");
    assert.equal(words(x).filter((w) => w === "Once").length, 1);
    await Promise.all([post("Twice"), post("Twice")]);
    assert.equal(words(x).filter((w) => w === "Twice").length, 2);
    server.lose = (req) => { if (req.method !== "POST" || !/messages$/.test(req.url)) return false; server.lose = null; return true; };
    const late = (text) => server.write(ADA, x, text, { id: server.id(server.now() - 90e3) }), answered = () => server.in(x).filter((m) => /Your computer was away/.test(m.content)).map((m) => m.about), one = late("One");
    await until(() => lines.some((l) => /couldn't answer/.test(l)), "the answer to get lost, or so it seems");
    const two = late("Two");
    await until(() => answered().length === 2, "an answer to each");
    assert.deepEqual(answered(), [one.id, two.id], "although they say the same");

    // A thread that was only half made is gone on with.
    const n = server.threads().length, card = { kind: "session", title: "borealis", tool: "Example Tool", folder: "/work", state: "Ready" };
    server.lose = (req) => { if (!/thread-members/.test(req.url)) return false; server.lose = null; return true; };
    await assert.rejects(service.open({ id: ADA.id }, card), (e) => e.code === "unreachable");
    const [, id, first] = (await service.open({ id: ADA.id }, card)).split("/");
    assert.deepEqual([server.threads().length, server.in(server.home.threads.get(id)).map((m) => m.id)], [n + 1, [first]]);
    for (let i = 0; i < 2; i++) await assert.rejects(service.open({ id: "1999" }, { ...card, title: "for nobody" }), (e) => e.code === "not-in-the-server" && e.retryMs === 300e3);
    assert.equal(server.threads().filter((y) => y.name === "for nobody").length, 1, "and not another one with each try");
  });

  scene("a thread that is gone is started again, and what was put away or removed is no trouble", {}, async ({ core, server, pair, thread, words, store }) => {
    const s = session(core), next = async (x, text) => { s.says(text); s.done(); const y = await until(() => server.threads().find((z) => z !== x && z.name === "atlas" && words(z).includes(text)), `another thread with “${text}”`); await until(() => store.threads[0].kept.ref.includes(y.id), "it to be known"); return y; };
    await pair();
    let x = await thread();
    const a = s.asks({}), m = await server.with("Allow once", x);
    server.archive(x);
    core.settle(s.s, a, "allowed-computer");
    await until(() => /Allowed at the computer$/.test(look(m)), "the change");
    server.archive(x);
    s.says("Going on.");
    s.done();
    await until(() => words(x).includes("Going on.") && !x.archived, "the answer");
    x.messages.splice(0, 1); // somebody removed the first message
    s.asks({});
    const other = await server.with("Allow once", x);
    x.messages.splice(x.messages.indexOf(other), 1); // and a request
    await server.interact(ADA, x, { type: 3, data: { component_type: 2, custom_id: buttons(other)[1].custom_id }, message: other });

    const old = x;
    server.removeThread(x);
    x = await next(old, "On again.");
    x.locked = true; // by a moderator
    x = await next(x, "And on.");
    x.members.delete(BOT); // thrown out of it
    x = await next(x, "And on and on.");
    assert.equal(server.threads().filter((y) => y.name === "atlas").length, 3);

    for (const archived of [false, true]) { // only they can answer, so they're let in again
      server.leave(ADA, x);
      server.archive(x, archived);
      const b = s.asks({}), last = await server.with("Allow once", x);
      assert.deepEqual([x.members.has(ADA.id), server.rings.find((r) => r.m === last)?.mention], [true, true]);
      await server.press(ADA, x, last, "Deny");
      assert.deepEqual(await b.result, { how: "denied" });
      await until(() => !buttons(last).length, "the buttons to go");
    }
  });

  scene("a session with a lot to say doesn't hold up another one", { show: "all" }, async ({ core, server, pair, thread, words }) => {
    const s = session(core), z = session(core, "borealis");
    await pair();
    const x = await thread(), y = await thread("borealis");
    s.works();
    for (let i = 0; i < 30; i++) s.tool(); // each of them a message
    await until(() => words(x).length > 2, "the first of them");
    const a = z.asks({}), m = await server.with("Allow once", y);
    assert.ok(words(x).length < 28, "it came while the other one still had a lot to say");
    await server.press(ADA, y, m, "Allow once");
    assert.deepEqual(await a.result, { how: "allowed" });
    s.says("There.");
    s.done();
    await until(() => words(x).at(-1) === "There.", "the end");
    assert.deepEqual(words(x), [...Array(30).fill("shell: npm test"), "There."]);
  });

  scene("it says who else is in the server, and hears of no other", {}, async ({ chat, core, server, pair, thread, words, service }) => {
    session(core);
    await pair();
    const x = await thread(), { home } = server, everybody = home.roles[0].permissions, manage = String(1n << 34n), says = async (who) => {
      server.forget();
      server.drop();
      await until(() => service.about.where === `your server “Ada's den”, ${who}`, who);
    };
    home.others = 1;
    await says("1 other in it, who can't read the threads");
    home.others = 40;
    home.roles.push({ id: "7120", name: "Leads", permissions: manage, count: 3 }, { id: "7121", name: "Here only", permissions: "0", count: 2 });
    home.channels[0].permission_overwrites.push({ id: "7121", type: 0, allow: manage, deny: "0" }, { id: EVE.id, type: 1, allow: manage, deny: "0" });
    await says("40 others in it, up to 6 of whom can read every thread");
    server.counting = false;
    await says("40 others in it, some of whom may be able to read every thread");
    home.roles[0].permissions = String(BigInt(everybody) | BigInt(manage));
    await says("40 others in it, up to 40 of whom can read every thread");

    const other = server.addGuild("7100", "Elsewhere", EVE), count = await server.quiet();
    server.invite(other);
    const i = await server.interact(ADA, { id: "710010", guild: "7100" }, { type: 2, data: { name: "pair" } }, { silent: true });
    server.write(ADA, { ...x, guild: "7100", messages: [], members: null }, "stop");
    server.kick(other);
    await sleep(250);
    assert.deepEqual([i.how, server.log.length, chat.state], [0, count, "on"]);
    for (const l of server.lines) for (const text of ["{", "[]", "null", '{"op":0}', '{"op":0,"t":"THREAD_CREATE"}', '{"op":99,"d":{}}']) l.wire.text(text); // whatever comes, it goes on
    server.write(ADA, x, "");
    await until(() => words(x).includes("Only text can be passed on."), "an answer");
  });

  scene("what a server doesn't allow is done without, or said", { archives: false }, async ({ chat, core, server, pair, thread, words, head }) => {
    server.picky = (text) => /forbidden/.test(text); // its filter for words
    const s = session(core, "atlas", "Something forbidden");
    await pair();
    let x = await thread("A session");
    assert.equal(head(x), "A session\nExample Tool\nReady");
    s.asks({}); // which names the session
    await until(() => words(x).includes("Example needs you, for something that can't be shown here. Open slash-rc on your phone, or answer at the computer."), "a line instead");
    server.picky = null;
    s.asks({});
    const m = await server.with("Allow once", x);
    core.turnOff("atlas", { scope: "discord", why: "the session ended" });
    await until(() => !chat.threads.size, "the end");
    assert.deepEqual([buttons(m).length, look(m).split("\n").at(-1), words(x).at(-1), x.archived], [0, "Remote control was turned off", "Not shared any more: the session ended", false]);

    session(core, "borealis", `${"A long name, ".repeat(12)}\nand more`);
    x = await until(() => server.threads().find((y) => /^A long name/.test(y.name)), "another thread");
    assert.ok(x.name.length === 100 && x.name.endsWith("…"));
    server.boosts = true;
    session(core, "cassini");
    await until(() => chat.state === "refused", "the refusal");
    assert.match(chat.status().text, /^Discord doesn't let your server have private threads\. Make another one, invite the bot there, and run \S+ discord setup, in a terminal\.$/);
  });

  scene("a thread is called what the session is, unless somebody gave it another name", { names: 1 }, async ({ core, server, pair, thread, head, service }) => {
    const s = session(core);
    await pair();
    const x = await thread(), called = (title) => { s.s.title = title; core.changed(s.s); };
    called("Fix the login");
    await until(() => x.name === "Fix the login", "the name");
    called("Fix the login, again"); // once too often for Discord
    await until(() => /^Fix the login, again/.test(head(x)), "the first message to say so");
    s.works();
    await until(() => /Working$/.test(head(x)), "the first message to go on all the same");
    await sleep(60);
    assert.equal(x.name, "Fix the login");
    server.names = 1000; // ten minutes later
    for (const { rooms } of [server, service.rest]) rooms.clear();
    server.rename(x, "Mine");
    s.done();
    await until(() => /Ready$/.test(head(x)), "the first message to go on");
    await sleep(80);
    assert.equal(x.name, "Mine");
  });

  scene("when the channel goes, another one does, and when none will do, that is said", {}, async ({ chat, core, server, pair, thread, words, service }) => {
    const s = session(core), { home } = server;
    await pair();
    await thread();
    home.channels.push({ id: "7201", type: 0, name: "slash-rc", position: 5, permission_overwrites: [], nsfw: false }, { id: "7202", type: 2, name: "Voice", position: 0, permission_overwrites: [], nsfw: false });
    server.removeChannel(home.channels[0]);
    s.says("Somewhere else.");
    s.done();
    const x = await until(() => server.threads().find((y) => y.parent_id === "7201" && words(y).includes("Somewhere else.")), "a thread in the other channel");
    assert.equal(service.about.url, `https://discord.com/channels/${HOME}/7201`);
    const [channel] = home.channels;
    channel.permission_overwrites.push({ id: HOME, type: 0, allow: "0", deny: String(1n << 36n | 1n << 38n) }, { id: `${HOME}99`, type: 0, allow: String(1n << 36n), deny: "0" });
    s.says("Not any more.");
    s.done();
    await until(() => chat.state === "refused", "the refusal");
    assert.equal(chat.status().text, "The bot may not do what it has to in “Ada's den”. There, open the settings of #slash-rc, then Permissions, and allow the bot's role: Send Messages in Threads. Then share the session again.");
    channel.permission_overwrites.length = 0;
    session(core);
    await until(() => words(x).includes("Not any more."), "the answer");
  });

  test("two computers can have the same bot: each answers for its own threads only", async (t) => {
    const server = await FakeDiscord.start(t, { twice: true }), one = await world(t, { server }), two = await world(t, { server });
    const s = session(one.core, "atlas"), z = session(two.core, "borealis");
    await one.pair();
    await two.pair(); // the first one knows her already, and lets the other one speak
    const x = await one.thread("atlas"), y = await two.thread("borealis");
    await until(() => server.up === 2, "both of them");
    server.forget();
    server.drop(); // both come back at once, and Discord takes them one after the other
    await until(() => server.up === 2 && one.chat.state === "on" && two.chat.state === "on", "both of them again");
    server.write(ADA, x, "For the first");
    server.write(ADA, y, "For the second");
    await until(() => s.took().length && z.took().length, "both messages");
    const a = s.asks({}), b = z.asks({}), m = await server.with("Allow once", x), k = await server.with("Allow once", y);
    await server.press(ADA, x, m, "Allow once");
    await server.press(ADA, y, k, "Deny");
    assert.deepEqual([await a.result, await b.result], [{ how: "allowed" }, { how: "denied" }]);
    assert.deepEqual((await server.command(ADA)).said, ["You're paired already. Each session that you share here gets a thread."], "one of them says so");
    one.core.turnOff("atlas", { scope: "discord", why: "the session ended" });
    await until(() => x.archived && !one.chat.threads.size, "the end");
    server.write(ADA, x, "Anybody?");
    await until(() => /No session is shared here right now/.test(one.words(x).at(-1)), "a word about it");
    await sleep(150);
    assert.deepEqual([s.took(), z.took()], [["For the first"], ["For the second"]]);
    assert.equal(one.words(x).filter((w) => /No session is shared/.test(w)).length, 1, "from the one that had it");
    assert.deepEqual([server.wrong.filter((w) => !CROSSED.includes(w)), server.threads().length], [[], 2]);
  });

  test("the daemon again: the same thread, the same people, and no word from before is lost", async (t) => {
    const w = await world(t), s = session(w.core), line = () => w.server.in(x).filter((m) => buttons(m).some((b) => b.custom_id === "stop"));
    await w.pair();
    const x = await w.thread();
    w.server.write(ADA, x, "Before");
    await until(() => s.took().length, "the message");
    s.works();
    await until(() => line().length, "the line");
    const [old] = line();
    w.chat.stop();
    await until(() => !w.server.lines.size, "the connection to close");
    assert.equal([...w.server.sessions.values()][0].over, true, "the bot is offline at once");
    w.server.write(ADA, x, "Meanwhile");
    s.says("While it was away.");
    const again = await world(t, { dir: w.dir, core: w.core, server: w.server });
    await until(() => s.took().includes("Meanwhile"), "the message");
    await until(() => line().length === 1 && line()[0] !== old, "a line of its own");
    s.done();
    await until(() => again.words(x).includes("While it was away.") && !line().length, "the answer");
    assert.deepEqual(s.took(), ["Before", "Meanwhile"]);
    assert.deepEqual([w.server.threads().length, w.server.wrong], [1, []]);
    quiet([...w.lines, ...again.lines]);
  });
});

const letters = (s) => s.replace(/\u200b/g, "").replace(/\u00a0/g, " ");
const NASTY = [
  "a * b * c ** d **", "__init__.py _x_ a_b_c", "[a](https://x.example)[c][d]", "- - x", "-# x", "1. 2. 3.", "10) x", "* a", "+ b",
  "# a", "### a", "> a", ">>> a", "(x)* y", "||x||", "~~x~~", "`x` ``y`` ```z```", "\\", "\\*x\\*",
  "<@1001> <@!1001> <@&7001> <#7001>", "@everyone @here", ":smile: a:b:c ::", "<:ok:123> <a:ok:123>", "<t:0:R> <t:1700000000>", "</pair:1> <id:guide>",
  "https://example.org/a?b=__c__ http://x.example.", "<https://example.org>", "discord://x steam://y", "¯\\_(ツ)_/¯", "👩‍👩‍👧 é ü ⟦U+200B zero-width space⟧",
  "a\n\n  b\n- c\n1. d\n> e\n", "    four", "a    b", "$HOME ${x} $(y) %z", "```", "``` js\nx\n```", "`", "``", "a`", "`a", "x\\", "\n", "\nx", "x\n", " ",
  "**12b_>*http:**`:::", ":", "::", "a:", ":a", ": :a: :", "a: b:c: d:", ":  :x:", "\\:", "\\: x", ":\\ :x:", "#1", "##1", "# 1", "#1 # 1", "x:\n:y:",
];
// Always the same ones, so that what fails once fails again.
function* scrambled(n) {
  let seed = 7;
  const next = (most) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return Math.floor(seed / 65536) % most; };
  const bits = ["*", "_", "~", "|", "`", "```", "<", ">", "@", "#", ":", "[", "]", "(", ")", "\\", "-", "+", "1.", "\n", " ", "  ", "a", "bc", "https://a.example", "<@1>", "<t:1:R>", ":x:", "⟦U+202E⟧", "é"];
  for (let i = 0; i < n; i++) yield Array.from({ length: 1 + next(14) }, () => bits[next(bits.length)]).join("");
}

test("text comes out to the letter wherever it stands, whatever is in it", () => {
  const line = (x) => x.replace(/\n/g, "⟦U+000A line break⟧"); // as the bridge writes what stands in one
  const ask = (x) => ({ ...asks(x), blocks: [{ label: x, text: x }], more: [{ label: x, text: x }, { label: "Lines", text: `${x}\n${x}` }], rule: x, flags: [x], place: [{ text: line(x) }, { text: line(x), strong: true }], by: line(x), until: 1.7e12 });
  const even = (x) => x.replace(/^ $/gm, ""); // an empty line can have a space in it, or Discord would drop it
  const flat = (x) => letters(x).replace(/[|\s]+/g, " ").trim(); // without bars, because those stand for a quote as well
  for (const x of [...NASTY, ...scrambled(3000)]) {
    const nodes = view(plain(x));
    assert.deepEqual([nodes.every((n) => n.type === "text"), letters(nodes.map((n) => n.text).join(""))], [true, x], JSON.stringify(x));
    if (x.trim()) assert.deepEqual(boxes({ content: `before\n${boxed(x)}\nafter` }).map(even), [even(x)], JSON.stringify(x));
    const m = draw(ask(x), { user: ADA.id });
    assert.deepEqual(problems(m), [], JSON.stringify(x));
    if (x.trim()) assert.equal(flat(look(m)), flat([x, x, x, x, `${x}: ${x}`, `Lines:\n${x}\n${x}`, `${line(x)}${line(x)}`, line(x), "“Allow for this session” also allows, until the session ends:", x, `Or write here what Example should do instead: that counts as “Deny”. ${FOOT}`, "[Deny]", "[Allow once]"].join("\n")), JSON.stringify(x));
    const spoken = { content: rich(x), flags: 4, allowed_mentions: { parse: [] } };
    if (x.trim()) assert.deepEqual(problems(spoken), [], JSON.stringify([x, spoken.content]));
  }
  assert.equal(boxed(" \n"), "*empty*");
  assert.equal(letters(plain("a\r\nb\tc\u0007\ud800")), "a\nb    c\ufffd\ufffd");
});

test("answers keep their Markdown as far as Discord has it, and lose no words", () => {
  for (const [from, to] of [
    ["# One\n\n## Two\n\n### Three\n\ntext", "## One\n\n### Two\n\n**Three**\n\ntext"],
    ["**a** *b* __c__ _d_ ~~e~~ `f_g`", "**a** *b* **c** *d* ~~e~~ `f_g`"],
    ["a_b_c and *d*e", "a\\_b\\_c and *d*e"],
    ["Done: see #12, at 10:30.\n\n**Left:** a\n\n### Then:\n\n- C# :\n- a:b:", "Done: see #12, at 10\\:30.\n\n**Left:** a\n\n**Then:**\n\n- C\\# :\n- a\\:b:"], // a notification shows every backslash
    ["*a***b**", "*a*\u200b**b**"],
    ["**all of `*.mjs`** and **use `**more`** *not `*`*", "**all of `*.mjs`** and use `**more` not `*`"], // it would end within the code
    ["*5 \\* 3* and **5 \\* 3** and *a *b* c*", "5 \\* 3 and **5 \\* 3** and a *b* c"], // nor can slanted text have a star in it
    ["***a** b* ***c*** **d __e__**", "*\u200b**a** b* *\u200b**c*** d **e**"],
    ["[the log](https://example.org/a_b?c=*) and https://example.org/x.", "[the log](<https://example.org/a_b?c=*>) and <https://example.org/x>."],
    ["[https://good.example](https://bad.example/x)", "https\\://good.example (<https://bad.example/x>)"],
    ["[good.example](https://bad.example/x)", "good.example (<https://bad.example/x>)"],
    ["[a](javascript:alert) [b](/local)", "a b"],
    ["![a chart](https://example.org/x.png) ![](https://example.org/y.png)", "[a chart](<https://example.org/x.png>) [picture](<https://example.org/y.png>)"],
    ["<b>x</b> &lt;@1001&gt; <@1001> @everyone :smile:", "\\<b\\>x\\</b\\> \\<\\@1001\\> \\<\\@1001\\> \\@everyone \\:smile:"],
    ["- a\n- b\n  - c\n\n1. d\n2. e", "- a\n- b\n  - c\n\n1. d\n2. e"],
    ["- [x] done\n- [ ] not", "- ☑ done\n- ☐ not"],
    ["1. do\n\n   ```sh\n   npm test\n     two\n   ```\n2. go", "1. do\n```sh\nnpm test\n  two\n```\n2. go"],
    ["> a\n> b", "> a b"],
    ["```js\nlet a = `b`;\n```", "```js\nlet a = `b`;\n```"],
    ["~~~\n```\nx\n~~~", "> \\`\\`\\`\n> x"],
    ["```\nnot closed", "```\nnot closed\n```"],
    ["| a | b |\n|---|--:|\n| 1 | 2 |\n| x | 100 |", "```\na    b\n─  ───\n1    2\nx  100\n```"],
    [`| name | what |\n|---|---|\n| one | ${"long ".repeat(12)}|`, `**one**\nwhat: ${"long ".repeat(12).trim()}`],
    ["a\n\n---\n\nb", "a\n\n────────────\n\nb"],
  ]) assert.equal(rich(from), to);
});

test("a card fits into what Discord takes, or says that it doesn't", () => {
  const never = (c) => assert.throws(() => draw(c, { user: ADA.id }), (e) => e.never && e.code === "too-long");
  const options = (n, label = "Option") => Array.from({ length: n }, (_, j) => ({ value: `r:pick:0:${j}`, label: `${label} ${j}`, about: "" }));
  const question = (n, qs = 1, more = {}) => ({ kind: "question", id: "r", title: "A question", who: "Example", place: asks("").place, until: 0, quick: false, questions: Array.from({ length: qs }, (_, i) => ({ header: "", text: "Which?", several: true, typed: true, options: options(n, `Q${i}`).map((o, j) => ({ ...o, value: `r:pick:${i}:${j}` })), ...more })), buttons: [{ value: "r:send", label: "Send" }] });
  for (const c of [question(4), question(19), question(4, 4), question(20), question(24)]) assert.deepEqual(problems(draw(c, { user: ADA.id })), []);
  for (const c of [question(40), question(4, 8)]) never(c);
  const text = (from, n) => ({ kind: "text", from, text: "*".repeat(n), notice: "*".repeat(n), title: "x", who: "X" });
  const table = { ...text("tool", 0), text: `| ${["one", "two", "three"].map((h) => h.repeat(20)).join(" | ")} |\n|---|---|---|\n${"| 1 | 2 | 3 |\n".repeat(100)}` }; // with the names of its columns on each line it would be 20,000 characters
  for (const c of [text("note", 900), text("note", 1900), table]) assert.deepEqual(problems(draw(c)), []);
  never(text("note", 2100));
  assert.deepEqual([text("tool", 10), question(1), asks("Allow shell?")].map((c) => draw(c).content !== undefined), [true, false, false], "a notification shows the words of an answer, and none of a request's");
  assert.ok(draw(text("tool", 10), { drawn: true }).components, "what was made of components stays so");
});

test("the bot's token goes to Discord only", async (t) => {
  assert.equal(DISCORD.api, "https://discord.com/api/v10");
  for (const url of ["wss://gateway.discord.gg", "wss://gateway-us-east1-b.discord.gg/", "wss://a.b.discord.gg/?x"]) assert.ok(DISCORD.serves(new URL(url)), url);
  for (const url of ["ws://gateway.discord.gg", "https://gateway.discord.gg", "wss://discord.gg.example.org", "wss://gateway.discord.gg.example.org/", "wss://gatewaydiscord.gg", "wss://example.org/gateway.discord.gg", "wss://x@example.org"]) assert.ok(!DISCORD.serves(new URL(url)), url);
  const server = await FakeDiscord.start(t), elsewhere = await FakeDiscord.start(t), w = await world(t, { server }), { gateway } = server;
  server.gateway = () => { const [status, body] = gateway.call(server); return [status, { ...body, url: `ws://${elsewhere.host}/gateway` }]; };
  w.chat.pair();
  await until(() => w.lines.some((l) => /no connection \(address\)/.test(l)), "the refusal to go there");
  server.gateway = gateway;
  await until(() => w.chat.state === "on", "the connection");
  w.service.session.url = `ws://${elsewhere.host}/resume`; // where Discord would have it come back to
  server.drop();
  await until(() => server.count.identify === 2, "a new session instead");
  assert.deepEqual([elsewhere.count, elsewhere.log.length, server.wrong], [{ identify: 0, resume: 0, tooMany: 0, refused: 0 }, 0, []]);
});

test("the daemon finds it, and connects to nothing until a session is shared", async () => {
  const chats = new Chats({ config: structuredClone(DEFAULTS), computer: "desk", folder: tempDir() });
  await chats.use(new Core({ config: structuredClone(DEFAULTS), computer: "desk", devices: chats.devices }));
  assert.equal((await load("discord")).Service, Service);
  await chats.setUp("discord", ACCOUNT);
  const { discord } = chats.status();
  assert.deepEqual([discord.state, discord.text, chats.open.discord.service.life], ["off", "Not connected: nothing is shared with it right now.", null]);
  assert.deepEqual(howToPair("Discord", { ...discord, expires: 0 }, "Then type that number here").slice(0, 2), [
    `In Discord, open #general (your server “Ada's den”, nobody else in it): https://discord.com/channels/${HOME}/${HOME}10`,
    "Type /pair there and send it, which nobody else sees. It answers with a 6-digit number.",
  ]);
  chats.stop();
});

describe("Discord, and what a tool sends", { concurrency: 8 }, () => {
  // A session with its thread, and files for it. said(n): what is in it below the first message, once those are so many.
  const gallery = async (w) => {
    const shown = (w.core.shown = new FakeShown(w.dir));
    await w.pair();
    const s = session(w.core), x = await w.thread(), said = (n) => until(() => w.words(x).length === n && w.words(x), `${n} messages`).catch((e) => { throw new Error(`${e.message}; there is:\n${w.words(x).join("\n---\n")}`); });
    return { shown, s, x, said, picture: (name) => shown.add(name, { bytes: png(30, 40) }) };
  };

  scene("pictures, films and files are below the words about them, several in one message, and a page is a link", {}, async (w) => {
    const { shown, s, x, said, picture } = await gallery(w), n = w.server.rings.length;
    s.shows([picture("a.png"), shown.add("b.webp", { type: "image/webp" }), shown.add("c d.csv", { type: "text/csv" })], { text: "Several, with *stars* and https://example.org/x" });
    s.shows([shown.add("walk.mp4", { type: "video/mp4" })]);
    s.shows([], { page: { title: "Launch page", url: "https://claude.ai/artifact/1", what: "Artifact", again: true } });
    s.shows([], { page: { title: "claude.ai/2", url: "https://pages.example.org/2", what: "Report" } });
    assert.deepEqual(await said(4), [
      "Several, with *stars* and https://example.org/x\n{image a.png}\n{image b.webp}\n{text c_d.csv}", "{video walk.mp4}", "Artifact, updated: Launch page", "Report · pages.example.org: claude.ai/2 (https://pages.example.org/2)",
    ]);
    const sums = w.server.in(x).flatMap((m) => m.attachments).map((a) => a.sum);
    assert.deepEqual(sums, [...shown.all.values()].map(({ is }) => crypto.createHash("sha256").update(fs.readFileSync(is.path)).digest("hex")), "byte for byte");
    assert.equal(w.server.rings.length, n, "no phone rings for them");
  });

  scene("a try whose answer got lost is the same message as the next one", { bridge: { retry: 20 } }, async (w) => {
    const { s, said, picture } = await gallery(w);
    let lost = 0;
    w.server.lose = (req, body) => body?.attachments?.length && !lost++;
    s.shows([picture("a.png")]);
    await until(() => lost, "the first try");
    s.shows([picture("b.png")]);
    assert.deepEqual(await said(2), ["{image a.png}", "{image b.png}"]);
    assert.equal(lost, 3);
  });

  scene("without the right to attach files there's a line instead, once with what to do about it, until it has that", {}, async (w) => {
    const { shown, s, said, picture } = await gallery(w), [channel] = w.server.home.channels;
    channel.permission_overwrites.push({ id: HOME, type: 0, allow: "0", deny: String(1n << 15n) });
    s.shows([shown.add("a.zip", { type: "application/zip", size: 700 })], { text: "The first" });
    s.shows([shown.add("b.zip", { type: "application/zip", size: 700 })]);
    const all = await said(3);
    assert.deepEqual([all[0], all[2]], ["The first", "Example sent b.zip (700 bytes). It's on your computer and in the slash-rc app."]);
    assert.match(all[1], /^Example sent a\.zip \(700 bytes\)\. It's on your computer and in the slash-rc app\. To have pictures and files here, the bot needs one more permission: .*allow the bot's role Attach Files\.$/);
    channel.permission_overwrites = [];
    s.shows([picture("c.png")]);
    assert.equal((await said(4)).at(-1), "{image c.png}");
    s.asks({});
    await until(() => w.server.rings.some((r) => r.mention), "a request, as before");
  });
});

test("setting it up: one token, and the rest is found, or said and waited for", async (t) => {
  const text = setup.steps({ computer: "desk", command: "slash-rc" }).join("\n");
  for (const must of ["Create My Own", "For me and my friends", "New Application", "https://discord.com/developers/applications", "Reset Token", "nowhere else"]) assert.ok(text.includes(must), must);
  const [field] = setup.fields;
  assert.deepEqual([setup.fields.length, field.key, field.secret], [1, "token", true]);
  for (const ok of [TOKEN, `Bot ${TOKEN}`, ` "${TOKEN}" `]) assert.ok(field.looks.test(ok), ok);
  for (const no of ["not-a-real-client-secret", "5001", "", "a b.c.d"]) assert.ok(!field.looks.test(no), no);

  const server = await FakeDiscord.start(t, { reads: false, turns: false, endpoint: "https://example.org/x", grant: true }), said = [], { home } = server, denied = { id: `${HOME}99`, type: 0, allow: "0", deny: String(1n << 36n | 1n << 38n) };
  server.kick();
  const checking = setup.check({ token: `Bot ${TOKEN}` }, { say: (l) => said.push(l), to: server.to, ms: QUICK });
  const next = async (sentence, then) => { await until(() => said.some((l) => sentence.test(l)), String(sentence)); const n = said.length; await sleep(100); assert.equal(said.length, n, "said once"); then(); };
  await next(/Clear “Interactions Endpoint URL” at https:\/\/discord\.com\/developers\/applications\/5001\/information/, () => { server.endpoint = null; });
  await next(/Switch off “Requires OAuth2 Code Grant”/, () => { server.grant = false; });
  await next(/Turn on “Message Content Intent” at https:\/\/discord\.com\/developers\/applications\/5001\/bot and save it\./, () => { server.reads = true; });
  await next(/^Open this link and choose your server, to let the bot in:\nhttps:\/\/discord\.com\/oauth2\/authorize\?client_id=5001&scope=bot&permissions=343597483008$/, () => { home.channels[0].permission_overwrites.push(denied); server.invite(home); });
  await next(/^The bot may not do what it has to in “Ada's den”\. There, open the settings of #general, then Permissions, and allow the bot's role: Create Private Threads, Send Messages in Threads\.$/, () => { home.channels[0].permission_overwrites = [{ id: HOME, type: 0, allow: "0", deny: String(1n << 10n) }]; });
  await next(/^The bot can't see any text channel in “Ada's den”\./, () => { server.down = 503; setTimeout(() => { home.channels[0].permission_overwrites = []; server.down = 0; }, 80); });
  assert.deepEqual(await checking, ACCOUNT);
  assert.equal(said.at(-2), "The bot is in “Ada's den” and uses #general. Nobody but you and the bot is in there. If you let others in later, whoever has a role with “Administrator” or “Manage Threads” can read every thread.");
  assert.equal(said.filter((l) => /This goes on by itself/.test(l)).length, 6);
  assert.deepEqual([server.icon, server.picture, server.commands.get(HOME).length], ["a-picture", "a-picture", 1]);
  home.channels[0].permission_overwrites = [{ id: HOME, type: 0, allow: "0", deny: String(1n << 15n) }];
  assert.deepEqual((await setup.check({ token: TOKEN }, { say: (l) => said.push(l), to: server.to, ms: QUICK })).spot, { ...SPOT, noFiles: true });
  assert.equal(said.at(-2), "It may not attach files there. So of the pictures and files that a tool sends there are only the names. To change that, open the settings of #general, then Permissions, and allow the bot's role Attach Files.");
  home.channels[0].permission_overwrites = [];
  assert.equal(invitation(APP), "https://discord.com/oauth2/authorize?client_id=5001&scope=bot&permissions=343597483008");

  // More than one server, and other people in them.
  const check = (say) => setup.check({ token: TOKEN }, { say, to: server.to, ms: QUICK }), work = server.addGuild("7100", "Work", EVE, { others: 40, channels: ["news", "slash-rc-talk"] }), pictures = server.log.filter((l) => /^change/.test(l.what)).length;
  server.invite(work);
  assert.equal((await check()).team, HOME, "the person's own, if only one is");
  assert.equal(server.log.filter((l) => /^change/.test(l.what)).length, pictures, "a picture that is there stays");
  work.channels[1].name = "slash-rc";
  work.roles.push({ id: "7120", name: "Leads", permissions: String(1n << 34n), count: 3 }, { id: "7121", name: "Admins", permissions: "8", count: 2 }, { id: "7122", name: "Helpers", permissions: "0", count: 9 });
  let last = "";
  const at = (l) => { last = l || last; };
  assert.deepEqual((await check(at)).spot, { server: "Work", owner: EVE.id, channel: "710011", title: "slash-rc", members: 42, readers: 5 });
  assert.equal(last, "The bot is in “Work” and uses #slash-rc. 40 others are in there. Its owner can read every thread, and so can whoever has a role with “Administrator” or “Manage Threads”. Up to 5 have one.");
  server.counting = false;
  assert.equal((await check(at)).spot.readers, null);
  assert.match(last, /How many have one isn't known\.$/);
  home.channels.push({ ...home.channels[0], id: "7019", name: "slash-rc" });
  await assert.rejects(check(), /The bot is in 2 servers: “Ada's den”, “Work”\. Make a text channel called slash-rc in the one to use, or remove the bot from the others\./);
  server.kick(work);

  Object.assign(server, { reads: false, turns: true });
  assert.equal((await check()).spot.title, "slash-rc");
  assert.equal(server.reads, true, "the switch can be turned on from here");
  for (const [change, sentence] of [[{ down: 503 }, /didn't answer as it should \(http-503\)/], [{ down: 0, token: "another" }, /doesn't know that token/]]) {
    Object.assign(server, change);
    await assert.rejects(check(), (e) => sentence.test(e.message) && !e.message.includes(TOKEN) && !/words that/.test(e.message));
  }
  await assert.rejects(setup.check({ token: TOKEN }, { to: { ...server.to, api: "http://127.0.0.1:1" } }), /can't be reached/);
  assert.deepEqual(server.wrong, []);
});
