// One bot for a whole company: a hub that is started again, that falls over, or hands over to another one, and what whoever runs it has for that.
// And with real processes: a daemon that knows the hub, and the command that the bot tells people to paste.
import "./support/home.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { CLOSE, MARK } from "../lib/chat/hub.mjs";
import { fakeSession } from "./support/chat.mjs";
import { Daemon, ROOT, sleep, tempDir, until } from "./support/daemon.mjs";
import { base, find, run } from "./support/hook.mjs";
import { ADA, EVE, HEAD, heard, linked, next, note, numberIn, raw, rawFor, shared, startHub, titled } from "./support/hub.mjs";

// ---- the hub itself, started again

test("a hub that is started again, or falls over, with a prompt open: the prompt can still be answered, once, and nothing is posted twice", async (t) => {
  for (const how of ["stop", "crash"]) {
    const h = await startHub(t), { s, thread, chat } = await shared(t, h), asked = s.asks({}), card = await next(h, "ask"), old = h.hub;
    s.typed("Before");
    await until(() => h.app.texts(thread).includes("computer: Before"), "a line");
    const written = h.app.event(ADA, { text: "While it was starting", thread }), pressed = h.app.event(ADA, { value: card.card.buttons.find((b) => b.label === "Allow once").value, thread });
    h.wire.shut = true;
    how === "stop" ? await old.stop() : h.crash();
    s.typed("Meanwhile");
    await h.up();
    await h.ready();
    // What came while no hub was there, and before the computer is back.
    const all = Promise.all([h.app.on.press(pressed), h.app.on.press(pressed), h.app.on.message(written)]);
    await sleep(30);
    h.wire.shut = false;
    await all;
    assert.deepEqual([written.said, pressed.said, heard(s)], [[], [], ["While it was starting"]], how); // a press that was refused would leave the next line waiting
    assert.deepEqual(await asked.result, { how: "allowed" }, how);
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

// ---- with real processes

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
  // (What the log says of the tests' own config.json, which doesn't set Cloud up, has an example in it.)
  assert.doesNotMatch(d.logText().replace(/ cloud: "relay" has to look like .*/g, ""), /Ada|example\.org|npm|Go on/);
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
