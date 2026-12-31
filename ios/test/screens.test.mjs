// The iPhone app itself, on a simulated iPhone, against a real daemon: what a finger does on its screens, and what becomes of it on
// the computer. It needs Xcode and a simulated iPhone that nothing else uses, whose paired computers it forgets, so it runs only if
// one is named:   SLASH_RC_SIMULATOR=<its id, from: xcrun simctl list> node --test ios/test/screens.test.mjs
// BUILD=Release: the app as it goes onto a real iPhone. PICTURES=<folder>: a step that fails leaves a picture of the screen there, and what is on it. STEP=<a pattern>: only the steps that it fits, after pairing.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import test from "node:test";
import { Rig } from "../../relay/test/support.mjs";
import { Daemon, sleep, tempDir, until } from "../../test/support/daemon.mjs";
import { png } from "../../test/support/pictures.mjs";
import { Tool } from "../../test/support/tool.mjs";
import { conversation, fromInbox, looked, published, publishedBy, result, say, sent, turn, use, user } from "../../test/support/transcripts.mjs";
import { Hand, about, film, photo } from "./hand.mjs";
import { wire } from "./wire.mjs";
import { named, think } from "./world.mjs";

const device = process.env.SLASH_RC_SIMULATOR;
const skip = device ? false : "the app's screens need a simulated iPhone of their own: SLASH_RC_SIMULATOR=<its id>";
const decided = (a) => Promise.race([a.answer, sleep(15e3).then(() => { throw new Error("nothing was decided at the computer"); })]);
const outcome = (a) => { const o = { is: null }; a.answer.then((x) => { o.is = x; }); return o; }; // null while it is open
const LONG = Array.from({ length: 60 }, (_, i) => `echo step ${i + 1}`).join("\n"), EDIT = { file_path: "/work/atlas/src/retry.js", old_string: "a = 1\nb = 2", new_string: "a = 1\nb = 3\nc = 4\nd = 5", replace_all: true };
const RULE = { permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "echo *" }], behavior: "allow", destination: "localSettings" }] };

test("the iPhone app's screens", { skip }, async (t) => {
  const h = await Hand.start(device), alive = []; // first of all: it builds the app, and that can fail
  t.after(() => { for (const c of alive) c.running = false; return h.close(); });
  // The address in a code of slash-rc Cloud says which relay it is for.
  let relay = "";
  const page = http.createServer((q, r) => r.end(JSON.stringify({ relay })));
  await new Promise((r) => { page.listen(0, "127.0.0.1", r); });
  const origin = `http://127.0.0.1:${page.address().port}`, rig = await Rig.start({ origin });
  relay = rig.url;
  const d = await Daemon.start({ ...named("workbench"), cloud: { relay, app: `${origin}/` } }), w = await wire(d.port);
  t.after(async () => { w.close(); await d.stop(); await rig.stop(); page.closeAllConnections(); page.close(); });
  const asked = []; // every request there has been
  const session = async (sid, title, lines = [user(1, "Hello"), say(2, "m2", "Hi there."), turn(3)]) => {
    const s = await d.session(sid, { title, lines }), c = s.courier(), { ask } = s;
    s.ask = (...a) => { const x = ask.apply(s, a); asked.push(x); return x; };
    alive.push(c);
    return [s, c];
  };
  const [s, courier] = await session("atlas", "Fix the retries");
  const button = async (name) => (await h.screen()).find((e) => e.kind === "button" && e.name === name);
  // In its first half second a button takes no tap: that was meant for what was there before.
  const ready = async (name, ms = 8e3) => { await until(async () => (await button(name))?.on || void (await sleep(100)), `${name} to be ready`, ms); await sleep(700); };
  // How much more of a request there is than what is in view, as the app says it at the lower edge of that.
  const MORE = /^\d+ more lines?$/, more = async () => parseInt((await h.screen()).find((e) => e.kind === "button" && MORE.test(e.name))?.name) || 0;
  const onward = async () => { await h.tap((await h.sees(MORE, 5e3, "button")).name); await sleep(900); };
  const over = () => h.gone(/^(Allow once|Deny|Send answers?)$/);
  const putAway = async () => { if ((await h.screen()).some((e) => e.kind === "keyboard")) { await h.do("swipe", { from: [0.5, 0.25], to: [0.5, 0.95] }); await sleep(900); } };
  // Nothing that a failed step began stands in the way of the next one.
  const step = (name, run) => t.test(name, { skip: !!process.env.STEP && !/^a pasted link/.test(name) && !new RegExp(process.env.STEP).test(name) }, async () => {
    try { await run(); } catch (e) {
      if (process.env.PICTURES) {
        const file = path.join(process.env.PICTURES, `failed: ${name.slice(0, 40)}`), all = await h.screen().catch(() => []);
        h.shot(`${file}.png`);
        fs.writeFileSync(`${file}.txt`, `${e.message}\n\n${all.filter((x) => x.name).map((x) => `${x.kind} ${JSON.stringify(x.name)} at ${x.at.map(Math.round)} in ${x.in.map(Math.round)}${x.on ? "" : " (off)"}`).join("\n")}\n`);
      }
      for (const a of asked) a.cancel();
      w.release();
      await w.mend().catch(() => {}); // it was cut, or not
      h.set("content_size", "large");
      await h.do("turn", { to: "up" }).catch(() => {});
      await h.do("launch").catch(() => {});
      await h.tap("Fix the retries", { part: true, wait: 20 }).catch(() => {});
      await sleep(1500);
      throw e;
    }
  });

  const phones = async () => (await d.call("GET", "/local/status")).devices.map((x) => x.name);
  const pair = async () => {
    await h.sees("All your computers on this phone");
    const { pairUrl } = await d.call("POST", "/local/pair", {});
    h.copy(pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${w.port}`));
    await sleep(700);
    await h.pastes();
    await h.sees(/^Fix the retries/, 30e3);
  };

  h.simctl("keychain", "reset"); // the simulated iPhone's own
  h.set("content_size", "large");
  await h.do("launch");

  await step("the demo needs no computer, says what it is, and leaves nothing behind", async () => {
    const marked = async () => assert.ok((await h.screen()).some((e) => e.name === "Demo. Nothing here is real."), "it says that it is one");
    await h.tap("Try it without a computer", { wait: 30 });
    await h.sees(/^Put the new checkout online/);
    await marked();
    await h.tap("Put the new checkout online", { part: true });
    await ready("Allow once");
    await marked();
    await h.tap("Allow once");
    await h.sees("Make this change?", 20e3);
    await h.write("Not yet", { name: "Tell Example" });
    await h.tap("Deny and send");
    await h.sees(/^Got it\. This is a demo/);
    await h.tap("Back to sessions");
    await h.computer("Demo computer");
    await h.sees("None: this computer is made up");
    await marked();
    await h.tap("Close");
    await h.tap("Add a computer, a phone or a chat app");
    await h.sees("All your computers on this phone");
    await h.tap("Try it without a computer");
    await h.sees(/^Put the new checkout online/);
    await h.tap("Leave the demo");
    await h.sees("All your computers on this phone");
    assert.deepEqual(await phones(), []);
    await h.do("launch");
  });

  await step("a pasted link lets this phone in, and it stays paired when the app is started again", async () => {
    await pair();
    assert.deepEqual(await phones(), ["iPhone app"]); // its browser would be "iPhone web"
    await h.do("launch");
    await h.tap("Fix the retries", { part: true, wait: 30 });
    await h.sees("Hi there.");
  });

  await step("Allow once allows what is on the screen, and Deny denies it", async () => {
    const a = s.ask("Bash", { command: "npm test" });
    await h.sees("Run this command?");
    await ready("Allow once");
    await h.tap("Allow once");
    assert.equal((await decided(a)).decision.behavior, "allow");
    await over();
    const b = s.ask("Bash", { command: "git push --force" });
    await ready("Deny");
    await h.tap("Deny");
    assert.equal((await decided(b)).decision.behavior, "deny");
    await over();
  });

  await step("of a long request the beginning shows, and how much more there is. A tap shows that, and nobody has to", async () => {
    const a = s.ask("Bash", { command: LONG }, RULE), is = outcome(a);
    await ready("Allow once");
    const first = await more();
    assert.ok(first >= 52 && first < 60, `eight of sixty lines or so show, and it says that there are ${first} more`);
    let last = first;
    for (let taps = 0; last; taps++) {
      assert.ok(taps < 9, "there is no end to it");
      await onward();
      const now = await more();
      assert.ok(now < last, `${now} more lines after ${last}`);
      last = now;
    }
    const end = (await h.screen()).find((e) => e.kind === "text" && /^Bash in Fix the retries/.test(e.name));
    assert.ok(end.at[1] + end.at[3] <= end.in[1] + 1, "that is its end");
    assert.equal(is.is, null);
    await h.tap("Allow once");
    assert.equal((await decided(a)).decision.behavior, "allow");
    await over();
    const b = s.ask("Bash", { command: LONG }, RULE);
    await ready("More choices");
    await h.tap("More choices");
    await ready("Allow for this session");
    await h.tap("Allow for this session");
    const { decision } = await decided(b);
    assert.deepEqual([decision.behavior, decision.updatedPermissions?.[0].destination], ["allow", "session"]);
    await over();
  });

  await step("what it says there is right when the phone is turned, the letters grow and the rarer choices were open", async () => {
    const a = s.ask("Bash", { command: LONG }, RULE);
    await ready("Allow once");
    await onward();
    // By the place of the last line in what scrolls, of which the words about it cover 44 points.
    const right = async (why, line) => {
      await sleep(900);
      const said = await more(), end = (await h.screen()).find((e) => e.kind === "text" && /^Bash in Fix the retries/.test(e.name)), below = (end.at[1] + end.at[3] + 44 - end.in[1]) / line;
      assert.ok(said > 20 && Math.abs(said - below) < 1, `${why}: it says ${said}, and there are ${below}`);
    };
    const choices = async () => { await h.tap("More choices"); await sleep(900); await h.tap("Fewer choices"); };
    await right("upright", 24.65);
    await choices();
    await right("after the rarer choices", 24.65);
    await h.do("turn", { to: "side" });
    await right("sideways", 24.65);
    await choices();
    await right("sideways, after the rarer choices", 24.65);
    await h.do("turn", { to: "up" });
    h.set("content_size", "extra-extra-large");
    await right("in larger letters", (24.65 * 21) / 17);
    h.set("content_size", "large");
    a.cancel();
    await over();
  });

  const down = async () => { await h.do("swipe", { from: [0.5, 0.42], to: [0.5, 0.35], slow: true }); await sleep(250); };
  // All of a request scrolls where there is little room, its buttons with it.
  const reach = async (name) => {
    for (let i = 0; i < 40; i++) { const b = await button(name); if (b && b.at[1] >= b.in[0] && b.at[1] + b.at[3] <= b.in[1]) return ready(name); await down(); }
    throw new Error(`${name} isn't in reach`);
  };

  await step("a request that comes while the keyboard is up can be answered above it", async () => {
    await h.tap("Message Claude", { kind: "line" });
    await sleep(900);
    const a = s.ask("Edit", EDIT);
    await h.sees("Make this change?");
    await reach("Allow once");
    await h.tap("Allow once");
    assert.equal((await decided(a)).decision.behavior, "allow");
    await over();
  });

  await step("of two requests one is open, and a tap opens the other one in its place", async () => {
    await putAway();
    const a = s.ask("Bash", { command: "npm test" }), is = outcome(a);
    await h.sees("Run this command?", 5e3, "text");
    const b = s.ask("Edit", EDIT);
    await h.sees("One more request waits");
    await sleep(700);
    await h.tap("Make this change?", { part: true, kind: "button" });
    await h.sees("Make this change?", 5e3, "text");
    await ready("Allow once");
    await h.tap("Allow once");
    assert.equal((await decided(b)).decision.behavior, "allow");
    assert.equal(is.is, null);
    await h.sees("Run this command?", 8e3, "text");
    await ready("Deny");
    await h.tap("Deny");
    assert.equal((await decided(a)).decision.behavior, "deny");
    await over();
  });

  await step("a tap on a notice opens the session that it is about, in place of the one on the screen, also over the settings", async () => {
    const [other] = await session("other", "Landing page");
    for (const covered of [false, true]) {
      if (covered) { await h.menu(); await h.sees("Stop sharing it at home", 5e3, "button"); }
      const a = other.ask("Bash", { command: "npm run publish" });
      await h.tap("Claude wants permission", { part: true, wait: 15 });
      await h.sees(/^Landing page, Connected · Needs you/);
      await ready("Allow once");
      await h.tap("Allow once");
      assert.equal((await decided(a)).decision.behavior, "allow");
      await over();
      await h.tap("Back to sessions");
      await h.tap("Fix the retries", { part: true });
      await h.sees(/^Fix the retries, Connected · Ready/);
    }
  });

  await step("a press does one thing, held down or again and again", async () => {
    for (const press of [(name) => h.do("hold", { name, for: 2.5 }), (name) => h.tap(name, { times: 4 })]) {
      const a = s.ask("Bash", { command: Array.from({ length: 12 }, (_, i) => `echo ${i}`).join("\n") }), is = outcome(a);
      await ready("Allow once");
      await press("4 more lines");
      await sleep(900);
      assert.deepEqual([await more(), is.is], [0, null], "it shows the rest, and doesn't fold it again or decide anything");
      a.cancel();
      await over();
    }
  });

  await step("letters that run from right to left turn nothing round in what would run", async () => {
    // Read off pictures of the screen: the text itself is right in any case. What Claude says about it runs as its language does.
    const two = "\u05d0 111 > 222 \u05d1", place = { cwd: `/srv/${two}` }, count = (lines, what) => lines.join("\n").match(what)?.length || 0;
    const rule = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: `cat ${two} *` }], behavior: "allow", destination: "localSettings" }];
    for (const [tool, input, more, straight, turned] of [
      ["Bash", { command: `cat ${two}`, description: `Look at ${two}` }, { permission_suggestions: rule }, 3, 1], // the command, the rule and the folder
      [`mcp__srv ${two}__do ${two}`, { [`key ${two}`]: `value ${two}` }, {}, 5, 0], // the tool, its server, a name, a value and the folder
      ["Write", { file_path: `/tmp/${two}`, content: two }, { agent_id: "a1", agent_type: `helper ${two}` }, 4, 0], // the file, its text, the folder and the subagent
    ]) {
      const a = s.ask(tool, input, { ...place, ...more });
      await h.sees("Allow once", 15e3, "button");
      if (rule === more.permission_suggestions) await h.tap("More choices");
      await sleep(900);
      const lines = h.read();
      assert.deepEqual([count(lines, /111 ?> ?222/g), count(lines, /222 ?< ?111/g)], [straight, turned], `${tool}: ${lines.join(" | ")}`);
      a.cancel();
      await over();
    }
  });

  await step("the conversation stays at its end when the keyboard, a request or a turned phone takes room, and where it is further up", async () => {
    const [long] = await session("long", "A long talk", [...conversation(40), say(9000, "last", "The last word."), turn(9001)]);
    await h.tap("Back to sessions");
    await h.tap("A long talk", { part: true, wait: 10 });
    const place = async (name) => { const all = await h.screen(), e = all.find((x) => x.kind === "text" && x.name === name); return e && { top: e.at[1], isInSight: e.at[1] >= e.in[0] && e.at[1] + e.at[3] <= e.in[1] }; };
    const atEnd = async (why) => { await sleep(900); assert.equal((await place("The last word."))?.isInSight, true, why); };
    await atEnd("opened");
    await h.tap("Message Claude", { kind: "line" });
    await atEnd("with the keyboard");
    await h.tap("The last word.", { kind: "text" }); // puts it away
    await h.do("swipe", { from: [0.5, 0.4], to: [0.5, 0.95] });
    await sleep(900);
    if (await button("Latest")) await h.tap("Latest");
    await atEnd("without it");
    const a = long.ask("Bash", { command: "npm test" });
    await h.sees("Allow once");
    await atEnd("with a request");
    a.cancel();
    await over();
    await atEnd("after it");
    await h.do("turn", { to: "side" });
    await atEnd("sideways");
    await h.do("turn", { to: "up" });
    await atEnd("upright");
    // Somebody reads further up. Nothing moves, whatever comes in below.
    for (let i = 0; i < 2; i++) await h.do("swipe", { from: [0.5, 0.3], to: [0.5, 0.7] });
    await h.sees("Latest", 5e3, "button");
    await sleep(900);
    const at = (await h.screen()).find((e) => e.kind === "text" && /^Part \d/.test(e.name) && e.at[1] > e.in[0]);
    assert.ok(at, "there is something to go by");
    long.write(say(9002, "more", "And one more."));
    await sleep(1500);
    assert.equal((await place(at.name)).top, at.at[1]);
    await h.tap("Latest");
    await sleep(900);
    assert.equal((await place("And one more.")).isInSight, true);
    await h.tap("Back to sessions");
    await h.tap("Fix the retries", { part: true });
    await h.sees("Hi there.");
  });

  await step("steps and thoughts are one line each, in the order in which they happened, and open where the finger is", async () => {
    const long = Array.from({ length: 12 }, (_, i) => `${i + 1}. Something to think about, on a line of its own.`).join("\n"), file = (name) => ({ file_path: `/work/atlas/${name}` });
    s.write(user(30, "Go on"), use(31, "m31", "t31", "Read", file("one.js")), result(32, "t31", "1"), think(33, "m33", "Both files first, then the tests."),
      use(34, "m34", "t34", "Bash", { command: "npm test", description: "Run the tests" }), result(35, "t34", "All 12 pass"), use(36, "m36", "t36", "Read", file("two.js")), result(37, "t36", "2"), think(38, "m38", long), say(39, "m39", "That's settled."));
    await h.sees("That's settled.");
    await h.gone(/^(Allowed|Denied|Answered at)/); // what became of the last request takes some room for a while
    await sleep(900);
    const top = async (name) => (await h.screen()).find((e) => e.name === name)?.at[1];
    const all = await h.screen(), at = ["Read atlas/one.js", "Thought, Both files first, then the tests.", "2 steps · Read atlas/two.js", "Thought, Something to think about, on a line of its own.", "That's settled."].map((name) => all.find((e) => e.name === name)?.at[1]);
    assert.deepEqual(at, at.toSorted((x, y) => x - y), "in the order in which it happened");
    await h.tap("2 steps · Read atlas/two.js");
    await sleep(600);
    assert.equal(await top("2 steps"), at[2], "it stays under the finger");
    await h.tap("Run the tests");
    await h.sees("npm test"); // the call itself, whatever its words say
    await h.sees("All 12 pass");
    await h.tap("Thought, Something to think about, on a line of its own.");
    await sleep(600);
    assert.equal((await h.screen()).filter((e) => e.name === "Something to think about, on a line of its own.").length, 12, "opened, all of it shows");
    await h.tap("Thought");
    await h.tap("2 steps");
    await h.gone("Run the tests");
    // One that is open stays open when the next one comes in, and somebody who is at the end sees that.
    if (await button("Latest")) await h.tap("Latest");
    s.write(use(40, "m40", "t40", "Bash", { command: "npm run build", description: "Build it" }), result(41, "t40", "Built in 4 s"));
    await h.sees("Build it");
    await sleep(900);
    await h.tap("Build it");
    await h.sees("Built in 4 s");
    if (await button("Latest")) await h.tap("Latest");
    s.write(use(42, "m42", "t42", "Read", file("three.js")), result(43, "t42", "3"));
    const next = await h.sees("Read atlas/three.js");
    await h.sees("Built in 4 s");
    await sleep(900);
    const e = (await h.screen()).find((x) => x.name === next.name);
    assert.ok(e.at[1] + e.at[3] <= e.in[1], "it is in sight");
    s.write(turn(44));
  });

  await step("words in the box deny it and then tell the session, but a bare yes does nothing", async () => {
    const a = s.ask("Bash", { command: "npm test && git push" }), is = outcome(a);
    await ready("Allow once");
    await h.write("yes", { name: "Tell Claude" });
    await h.sees("Sending this denies the request and tells Claude this.");
    await h.tap("Deny and send");
    await h.sees(/Nothing was sent/);
    assert.deepEqual([is.is, courier.got.length], [null, 0]);
    await h.do("clear", { name: "Tell Claude", part: true, kind: "line" });
    await h.write("Only run the tests", { name: "Tell Claude" });
    await h.tap("Deny and send");
    assert.equal((await decided(a)).decision.behavior, "deny");
    await until(() => courier.got.length, "the words");
    assert.match(courier.got[0].text, /\] Only run the tests$/);
    await over();
  });

  await step("words begun before a request came up go nowhere until somebody has said that they are for it", async () => {
    const before = courier.got.length;
    await h.write("Use the staging server", { name: "Message Claude" });
    const a = s.ask("Bash", { command: "rm -rf ./data" }), is = outcome(a);
    await ready("Allow once");
    await h.tap("Deny and send");
    await h.sees("A request came up");
    await h.sees("Run this command?\nrm -rf ./data\n\nSending this denies the request and tells Claude this.");
    assert.equal((await button("Allow once"))?.on ?? false, false, "nothing behind it can be allowed");
    await h.tap("Cancel");
    await h.gone("A request came up");
    assert.deepEqual([is.is, courier.got.length], [null, before]);
    // While it asks, that one is answered, and another one is open: it asks again.
    await sleep(900);
    await h.tap("Deny and send");
    await h.sees("A request came up");
    const b = s.ask("Bash", { command: "git push" }), still = outcome(b);
    await sleep(500);
    a.cancel();
    await sleep(3500);
    await h.tap("Deny and send");
    await h.sees("Run this command?\ngit push\n\nSending this denies the request and tells Claude this.");
    assert.deepEqual([still.is, courier.got.length], [null, before]);
    await sleep(900);
    await h.tap("Deny and send");
    assert.equal((await decided(b)).decision.behavior, "deny");
    await until(() => courier.got.length > before, "the words");
    assert.match(courier.got.at(-1).text, /\] Use the staging server$/);
    await over();
  });

  await step("while the tool works the last line says so, and the button in the box stops it, but not with the second of two taps on Send", async () => {
    const before = courier.got.length, stop = async () => (await d.call("GET", "/local/interrupt?sid=atlas")).interrupt;
    await s.event("stop", { at: Date.now() });
    await h.sees("Send", 5e3, "button");
    await s.event("prompt", { at: Date.now() });
    await h.sees("Claude is thinking");
    await h.sees(/^\d+s · Thinking…$/);
    await h.sees("Stop Claude", 5e3, "button");
    const all = await h.screen(), middle = (name) => { const e = all.find((x) => x.name === name); return e.at[1] + e.at[3] / 2; };
    assert.ok(Math.abs(middle("Fix the retries, Connected · Working") - middle("Session menu")) <= 1, "the name and the line below it stand in the middle, as the menu does");
    s.write(use(45, "m45", "t45", "Bash", { command: "npm test", description: "Test it again" }));
    await h.sees(/^\d+s · Working…$/);
    s.write(result(46, "t45", "All 12 pass"));
    await h.sees(/^\d+s · Thinking…$/);
    await h.write("Then the docs", { name: "Message Claude" });
    await h.tap("Send", { times: 2 }); // at once: that this is Send now is their own doing
    await until(() => courier.got.length > before, "the message");
    await sleep(1500);
    assert.deepEqual([courier.got.length - before, await stop()], [1, false]);
    await h.tap("Stop Claude");
    await until(async () => await stop() || void (await sleep(100)), "Claude to be stopped", 5e3);
    await s.event("stop", { at: Date.now() });
    await h.gone(/^(Stop Claude|Claude is .*)$/);
    assert.equal((await button("Send")).on, false);
    // While a request is open the box is for that. With a subagent's stands what stops Claude, since Deny ends only that one.
    await s.event("prompt", { at: Date.now() });
    const a = s.ask("Bash", { command: "npm view left-pad" }, { agent_id: "a1", agent_type: "Explore" });
    await ready("Allow once");
    assert.deepEqual([(await button("Deny and send")).on, await stop()], [false, false]);
    await h.tap("Stop Claude");
    await until(async () => await stop() || void (await sleep(100)), "Claude to be stopped", 5e3);
    await ready("Allow once");
    await h.tap("Allow once");
    assert.equal((await decided(a)).decision.behavior, "allow");
    await over();
    await s.event("stop", { at: Date.now() });
    await putAway();
  });

  await step("a plan shows whole: nothing of it is off to the side, and every sign that isn't markup stays", async () => {
    const long = "rsync --archive --delete --exclude node_modules ./build/ deploy@example.org:/srv/www/atlas/current";
    const plan = `# Clean up\n\nRemove build/*, keep dist/*, and move ~/bin:~/.local/bin.\n\n| File | What becomes of it |\n|---|---|\n| src/__init__.py | it goes, together with everything that uses it |\n\n\`\`\`sh\n${long}\n\`\`\``;
    const a = s.ask("ExitPlanMode", { plan });
    await ready("Start");
    const all = await h.screen(), width = all[0].at[2], texts = all.filter((e) => e.kind === "text");
    for (const words of ["Clean up", "Remove build/*, keep dist/*, and move ~/bin:~/.local/bin.", "src/__init__.py", long]) assert.ok(texts.some((e) => e.name === words), words);
    assert.deepEqual(texts.filter((e) => e.at[0] < 0 || e.at[0] + e.at[2] > width), []);
    await h.tap("Start");
    assert.equal((await decided(a)).decision.behavior, "allow");
    await over();
  });

  await step("what can't be shown here can only be refused, and line breaks in a folder, a value and a rule are seen", async () => {
    const tool = new Tool(d, { title: "Set up the server" });
    await tool.share.command("");
    tool.share.turn("began");
    tool.ask({ id: "p1", ask: "permission", tool: "sudo", input: { prompt: "Password:" }, rule: "sudo *", unshown: true, notes: ["It needs a password."] });
    await h.tap("Back to sessions");
    await h.tap("Set up the server", { part: true, wait: 15 });
    await h.sees("Allow sudo?");
    for (const words of ["This request can't be shown here, so it can only be allowed at the computer.", "It needs a password."]) await h.sees(words);
    await ready("Answer at the computer");
    assert.deepEqual((await h.screen()).filter((e) => e.kind === "button" && /Allow|Show|More choices/.test(e.name)), []);
    await h.tap("Deny");
    assert.equal((await tool.answer("p1")).how, "denied");
    await h.gone("Allow sudo?");
    // To a question there is no Deny. It doesn't have to say what it asks, and nobody here is among those whose first answer counts.
    tool.share.turn("began");
    tool.ask({ id: "p2", ask: "question", tool: "sudo", unshown: true, notes: ["It needs a password."] });
    for (const words of ["Example has a question", "This question can't be shown here, so it can only be answered at the computer.", "It needs a password.", "Connected to workbench."]) await h.sees(words);
    await ready("Stop Example");
    const all = await h.screen(), send = all.filter((e) => e.kind === "button").at(-1);
    assert.deepEqual(all.filter((e) => e.kind === "button" && /Deny|Allow|Start|Send answer|Answer at/.test(e.name)).map((e) => e.name), ["Answer at the computer"]);
    assert.deepEqual([send.name, send.on], ["Send", false]);
    await h.tap("Stop Example");
    assert.equal((await tool.answer("p2")).how, "stopped");
    await h.gone("Answer at the computer");
    tool.share.hangUp();
    await h.tap("Back to sessions");
    await h.tap("Fix the retries", { part: true });
    const a = s.ask("mcp__zones__list", { near: "First line\nSecond line" }, { cwd: "/srv/one\ntwo", permission_suggestions: [{ type: "addRules", rules: [{ toolName: "mcp__zones__list", ruleContent: "three\nfour" }], behavior: "allow", destination: "localSettings" }] });
    await h.sees("Allow list?");
    if (await button("More choices")) await h.tap("More choices");
    await sleep(900);
    const lines = h.read();
    for (const [one, two] of [["First line", "Second line"], ["one", "two"]]) assert.ok(lines.some((l, i) => l.includes(one) && !l.includes(two) && lines[i + 1]?.startsWith(two)), `${one}, then ${two}: ${lines.join(" | ")}`);
    a.cancel();
    await over();
  });

  await step("questions are answered one at a time, with a choice or in one's own words", async () => {
    const a = s.ask("AskUserQuestion", { questions: [{ question: "Which version?", header: "Version", options: [{ label: "2.4.1" }, { label: "2.5.0" }] }, { question: "Which database?", header: "DB", options: [{ label: "SQLite" }] }] });
    await h.sees(/^1 of 2/);
    await sleep(900);
    await h.tap("2.5.0", { part: true });
    await ready("Next");
    await h.tap("Next");
    await h.sees(/^2 of 2/);
    await h.write("DuckDB", { name: "Or answer" });
    await h.tap("Send answer"); // that of the box: it answers the question above it, which is the last
    assert.deepEqual((await decided(a)).decision.updatedInput.answers, { "Which version?": "2.5.0", "Which database?": "DuckDB" });
    await over();
  });

  await step("a secret has a field of its own, which takes the keyboard and shows nothing of it", async () => {
    const t = new Tool(d, { title: "Move the server" });
    await t.share.command("on");
    await h.tap("Back to sessions");
    await h.tap("Move the server", { part: true, wait: 10 });
    for (const to of ["up", "side"]) {
      await h.do("turn", { to });
      t.ask({ id: to, ask: "question", tool: "ask", input: { questions: [{ question: "What is its password?", secret: true }] } });
      await h.sees("Send answer");
      await sleep(900);
      await h.write("open sesame", { name: "What is its password?", kind: "secret" });
      assert.doesNotMatch(JSON.stringify(await h.screen()), /sesame/);
      await h.write("\n", { name: "What is its password?", kind: "secret" }); // which puts the keyboard away
      await ready("Send answer");
      await h.tap("Send answer");
      assert.equal((await t.answer(to)).choices[0].other, "open sesame");
      t.open = [];
      t.share.settled(to, "applied");
      await over();
    }
    await h.do("turn", { to: "up" });
    t.share.end("bye");
    await h.tap("Fix the retries", { part: true, wait: 10 });
  });

  await step("without a connection nothing can be decided, and coming back decides nothing", async () => {
    const a = s.ask("Bash", { command: "make deploy" }), is = outcome(a);
    await ready("Allow once");
    w.cut();
    await h.sees("This phone isn't connected. The computer is still asking.", 60e3);
    assert.deepEqual([(await button("Allow once")).on, (await button("Deny")).on], [false, false]);
    await w.mend();
    await h.tap("Try now", { wait: 1 }).catch(() => {}); // unless it is back by itself
    await ready("Allow once", 30e3);
    assert.equal(is.is, null);
    await h.tap("Deny");
    assert.equal((await decided(a)).decision.behavior, "deny");
    await over();
  });

  await step("the app comes back to what is open by then", async () => {
    await h.sees("Hi there.");
    // iOS keeps a picture of the last screen for its list of open apps. A conversation takes a hundred kilobytes, plain paper two.
    const pictures = () => h.files().filter((f) => /Snapshots\/sceneID.*\.ktx$/.test(f.name)), before = pictures().map((f) => f.name);
    await h.do("leave");
    await until(() => pictures().some((f) => !before.includes(f.name)), "the system's picture");
    await sleep(1000);
    assert.deepEqual(pictures().filter((f) => !before.includes(f.name) && f.size > 10e3), []);
    const a = s.ask("Bash", { command: "npm run lint" }), is = outcome(a);
    s.write(say(9, "m9", "Meanwhile."));
    await sleep(1500);
    await h.do("activate");
    await h.sees("Meanwhile.", 30e3);
    await ready("Allow once", 30e3);
    assert.equal(is.is, null);
    a.cancel();
    await over();
  });

  await step("at the largest text size nothing sticks out at the side, and a request can still be answered", async () => {
    await putAway();
    h.set("content_size", "accessibility-extra-extra-extra-large");
    s.write(use(20, "m20", "t20", "mcp__a_server_with_a_long_name__a_tool_with_a_long_name", { path: "x" }), result(21, "t20", "ok"), say(22, "m22", "`a_name_that_is_longer_than_any_line_on_this_phone_can_ever_be_at_this_size`"), turn(23));
    const a = s.ask("Bash", { command: "npm run lint", description: "Look for mistakes" }), b = s.ask("mcp__zones__a_tool_with_a_long_name", { zone: "UTC" });
    const fits = async (what) => {
      await sleep(900);
      const all = await h.screen(), width = all[0].at[2], out = all.filter((e) => ["button", "text", "line"].includes(e.kind) && e.at[0] + e.at[2] > width + 1);
      assert.deepEqual(out.map((e) => `${e.kind} ${e.name} ${e.at}`), [], what);
    };
    await h.sees("Run this command?");
    await fits("a request, and another one that waits");
    await h.do("swipe", { from: [0.5, 0.5], to: [0.5, 0.05] });
    await ready("Deny");
    await h.tap("Deny");
    assert.equal((await decided(a)).decision.behavior, "deny");
    b.cancel();
    await over();
    await fits("the conversation");
    // With the keyboard there may be room for no more than a line about the request. A tap on that puts the keyboard away.
    await h.tap("Message Claude", { kind: "line" });
    await sleep(900);
    const c = s.ask("Edit", EDIT);
    await h.sees(/^Make this change\?/);
    await sleep(900);
    if (await button("Make this change?, /work/atlas/src/retry.js")) await h.tap("Make this change?, /work/atlas/src/retry.js");
    await h.sees("Make this change?", 5e3, "text");
    await reach("Allow once");
    await h.tap("Allow once");
    assert.equal((await decided(c)).decision.behavior, "allow");
    await over();
    h.set("content_size", "large");
  });

  // Two screenshots, and a photo as an iPhone makes it (Photo.swift). The simulated iPhone has some of its own: one is a HEIC from 2018, stored upside
  // down, with the place in it.
  const album = tempDir(), shots = [["wide", 400, [200, 30, 30]], ["narrow", 300, [30, 60, 200]]].map(([name, width, paint]) => { const f = path.join(album, `${name}.png`); fs.writeFileSync(f, png(width, 600, { at: () => paint })); return f; });
  const CHRISTMAS = /^Photo, December 24/, SPRING = /^Photo, March 30, 2018/;
  // What has arrived at the computer: type, size, and the colours of its quarters. Nothing else is in there, like the place, the time or the camera.
  const PLAIN = /^(Exif (ColorSpace|Pixel[XY]Dimension)|(JFIF|PNG) \w+|TIFF Orientation)$/;
  const arrived = (text) => [...text.matchAll(/before you answer: (\/[^\]]+)\]/g)].map(([, file]) => {
    const { type, size, turned, quarters, written } = about(file);
    assert.deepEqual([turned, written.filter((x) => !PLAIN.test(x))], [1, []]);
    return `${type.replace("public.", "")} ${size.join("x")} ${quarters.join(" ")}`;
  });
  const OURS = "jpeg 1500x2000 red green blue yellow", ITS = "jpeg 2000x1500 red red green red", WIDE = "png 400x600 red red red red";

  await step("photos go along in the order in which they were chosen: upright, no larger than agreed, and without the place and the time", async () => {
    const heic = path.join(album, "photo.heic"), before = courier.got.length;
    photo(heic);
    for (const f of [...shots, heic]) h.simctl("addmedia", f);
    await h.choose(1, 0, CHRISTMAS, SPRING);
    await h.tap("Done");
    await h.sees("Take out picture 4 of 4");
    await h.tap("Take out picture 2 of 4");
    await h.sees("Take out picture 3 of 3");
    await h.write("The button is cut off", { name: "Message Claude" });
    await h.tap("Send");
    await until(() => courier.got.length > before, "the message", 60e3);
    const { text } = courier.got.at(-1);
    assert.match(text, /\] The button is cut off\n\[Picture/);
    assert.deepEqual(arrived(text), [WIDE, OURS, ITS]);
    s.write(fromInbox(60, text), say(61, "m61", "I see all three."), turn(62));
    await h.sees("I see all three.");
    await h.tap("Picture 1 of 3");
    await h.sees("Close", 5e3, "button");
    await h.gone("Picture 2 of 3");
    await h.tap("Close");
    await h.sees("Picture 2 of 3");
    await putAway();
  });

  await step("a picture goes without a word, too: a photo, and one that somebody has copied", async () => {
    const goes = async (what, n) => {
      const before = courier.got.length;
      await h.tap("Look at the picture", { wait: 15 }); // in its middle, which isn't for taking it out
      await h.tap("Close", { wait: 5 });
      await h.sees("Look at the picture");
      await h.tap("Send");
      await until(() => courier.got.length > before, "the message", 60e3);
      const { text } = courier.got.at(-1);
      assert.match(text, /^\[phone \S+\]\[\w+\]\s*\[Picture [^\]]*\]$/);
      assert.deepEqual(arrived(text), [what]);
      s.write(fromInbox(n, text), say(n + 1, `m${n + 1}`, `Seen: ${n}.`), turn(n + 2));
      await h.sees(`Seen: ${n}.`);
    };
    await h.choose(SPRING);
    await h.tap("Done");
    await goes(ITS, 63);
    await h.copyPicture(shots[0]);
    await h.tap("Add a picture");
    await h.tap("Paste", { wait: 5 });
    await goes(WIDE, 66);
  });

  await step("a question is answered with a photo and words", async () => {
    const a = s.ask("AskUserQuestion", { questions: [{ question: "Which button do you mean?", header: "Button", options: [{ label: "Save" }, { label: "Send" }] }] });
    await h.sees("Which button do you mean?");
    await sleep(900);
    await h.choose(CHRISTMAS);
    await h.tap("Done");
    await h.sees("Look at the picture");
    await h.write("This one", { name: "Or answer" });
    await h.sees("Sending this answers the question above.");
    await h.press("Send answer"); // the one in the box: that in the question is for one of its options
    const answer = (await decided(a)).decision.updatedInput.answers["Which button do you mean?"];
    assert.match(answer, /^This one\n\[Picture/);
    assert.deepEqual(arrived(answer), [OURS]);
    await over();
    await putAway();
  });

  await step("while somebody chooses a photo a question comes up that takes none: the photo waits in the box, which says so", async () => {
    const form = new Tool(d, { title: "Fill in the form", can: { message: true, pictures: true } });
    await form.share.command("on");
    await h.tap("Back to sessions");
    await h.tap("Fill in the form", { part: true, wait: 10 });
    await h.choose(CHRISTMAS);
    form.ask({ id: "q1", ask: "question", tool: "form", input: { questions: [{ question: "How many?", pictures: false }] } });
    await sleep(2500);
    await h.tap("Done");
    await h.sees("This question takes no pictures.");
    await h.sees("Look at the picture");
    assert.ok(!(await button("Add a picture")));
    form.share.settled("q1", "answered-computer");
    await h.gone("How many?");
    await h.sees("Add a picture", 10e3, "button");
    await h.tap("Send");
    await until(() => form.got.length, "the photo", 60e3);
    assert.deepEqual([form.got[0].text, form.got[0].pictures.map((x) => x.type)], ["", ["image/jpeg"]]);
    form.share.end("bye");
    await h.tap("Fix the retries", { part: true, wait: 10 });
  });

  // What the tool shows. Its files are made here, and the page that it publishes has an address on this Mac, where nothing answers.
  const desk = tempDir(), [garden] = await session("garden", "Little garden", [user(1, "Is it ready?"), say(2, "g2", "Nearly."), turn(3)]);
  const file = (name, bytes) => { fs.writeFileSync(path.join(desk, name), bytes); return { path: path.join(desk, name), size: bytes.length }; };
  const stripes = (width, height, paint) => png(width, height, { at: (x, y) => ((x >> 4) + (y >> 4)) % 2 ? paint : [250, 250, 245] });
  const enter = async (title) => { if (await button("Back to sessions")) await h.tap("Back to sessions"); await h.tap(title, { part: true, wait: 10 }); };
  const image = async (name) => (await h.sees(name, 10e3, "image")).at, wide = async (name) => (await image(name))[2];
  // The system's own viewer has a small letter there, and takes no tap as long as it is still coming up.
  const shut = async () => {
    await h.sees("close", 10e3, "button");
    await sleep(1200);
    await h.tap("close");
    await h.gone("close", 4e3).catch(async () => { await h.tap("close"); await h.gone("close"); }); // it can lose a tap as long as it still loads
  };
  // Whether something on the screen goes on by itself.
  const moves = async () => { const [a, b] = ["a", "b"].map((x) => path.join(desk, `${x}.png`)); h.shot(a); await sleep(400); h.shot(b); return !fs.readFileSync(a).equals(fs.readFileSync(b)); };

  await step("a picture that the tool sends opens on the whole screen: it gets larger, the next one is beside it, and it can be saved", async () => {
    await enter("Little garden");
    garden.write(...sent(10, "s1", [file("before.png", stripes(780, 1688, [40, 110, 70])), file("after.png", stripes(1200, 800, [190, 90, 60]))], { caption: "Before, and **after**." }), turn(12));
    await h.sees("Before, and **after**."); // these are its words, not Markdown
    await h.write("And now", { name: "Message Claude" });
    await h.tap("Picture 1 of 2, before.png");
    await h.sees("1 of 2");
    const all = await wide("Picture, before.png"), larger = async (than) => { await sleep(700); const now = await wide("Picture, before.png"); assert.ok(now > than * 1.5, `${now} after ${than}`); return now; };
    await h.do("tap", { name: "Picture, before.png", kind: "image", times: 2 });
    const twice = await larger(all);
    await h.do("tap", { name: "Picture, before.png", kind: "image", times: 2 });
    await sleep(700);
    assert.equal(await wide("Picture, before.png"), all, "all of it again");
    await h.do("pinch", { name: "Picture, before.png", kind: "image", scale: 2 });
    await larger(all);
    await h.do("pinch", { name: "Picture, before.png", kind: "image", scale: 20 });
    const most = await larger(all), pixels = (await h.screen())[0].at[2] > 0 ? 780 * 2 / 3 : 0;
    assert.ok(Math.abs(most - pixels) < 2 && most >= twice, `no larger than two pixels for each of its own: ${most}`);
    await h.do("tap", { name: "Picture, before.png", kind: "image", times: 2 });
    await sleep(700);
    await h.do("swipe", { from: [0.9, 0.5], to: [0.1, 0.5] });
    await h.sees("2 of 2");
    await h.sees("after.png", 5e3, "text");
    await h.tap("Share or save");
    await h.tap("Save Image", { wait: 15, kind: "any" });
    await sleep(2500);
    await h.sees("2 of 2");
    await h.do("swipe", { from: [0.5, 0.3], to: [0.5, 0.95] }); // pulled down
    await h.sees("Picture 2 of 2, after.png");
    await h.sees(/^And now$/); // what was in the box stays
    await putAway();
  });

  await step("a film plays, a text is read in the app, and the system shows other files", async () => {
    await enter("Little garden");
    const down = path.join(desk, "down.png");
    fs.writeFileSync(down, stripes(640, 1600, [60, 90, 170]));
    film(path.join(desk, "walk.mp4"), 20, down, true);
    execFileSync("sips", ["-s", "format", "pdf", down, "--out", path.join(desk, "Offer.pdf")]);
    const there = (name) => ({ path: path.join(desk, name), size: fs.statSync(path.join(desk, name)).size });
    garden.write(...sent(20, "s2", [there("walk.mp4"), file("Größe.md", Buffer.from("# Schöne Grüße\n\nÜber **zwölf** Äpfel.")), file("table.csv", Buffer.from("day,visits\nMonday,310\n")), there("Offer.pdf"), { path: path.join(desk, "all.zip"), size: 140e6 }]), turn(22));
    await h.tap("walk.mp4, Film", { part: true, wait: 15 });
    await h.sees("Close", 10e3, "button");
    await sleep(1500);
    assert.ok(await moves(), "the film plays");
    await h.tap("Close");
    await h.tap("Größe.md, Markdown", { part: true, wait: 10 });
    await h.sees("Schöne Grüße");
    await h.sees("Über zwölf Äpfel.");
    assert.ok(!(await moves()));
    await h.tap("Close");
    await h.tap("table.csv", { part: true, wait: 10 });
    await h.sees(/^day,visits\s+Monday,310/);
    await h.tap("Close");
    await h.tap("Offer.pdf, PDF", { part: true, wait: 10 });
    await h.gone("Message Claude");
    await shut();
    const big = await h.sees(/^all\.zip, .*too big/);
    assert.equal(big.on, false);
  });

  await step("a file that takes long says how far it is and opens by itself, but not over what somebody does by then", async () => {
    await enter("Little garden");
    const { which } = w, comes = async (name) => { w.hold(); await h.tap(name, { part: true, wait: 10 }); await h.sees("0 of 4 bytes"); };
    garden.write(...sent(24, "s5", ["one", "two", "six"].map((x) => file(`${x}.log`, Buffer.from(`${x}\n`)))), turn(26));
    w.which = /\/picture$/;
    await comes("one.log");
    await sleep(5000);
    w.release();
    await h.sees(/^one\n/);
    await h.tap("Close");
    await comes("two.log"); // somebody writes meanwhile
    await h.write("And then", { name: "Message Claude" });
    w.release();
    await h.sees(/^two\.log, .*4 bytes · loaded$/);
    await h.do("clear", { name: "Message Claude", part: true, kind: "line" });
    await putAway();
    await h.tap("two.log", { part: true });
    await h.sees(/^two\n/);
    await h.tap("Close");
    await comes("six.log"); // … or a request comes
    const a = garden.ask("Bash", { command: "ls" });
    await h.sees("Allow once");
    w.release();
    await h.sees(/^six\.log, .*4 bytes · loaded$/);
    await ready("Allow once");
    await h.tap("Allow once");
    assert.equal((await decided(a)).decision.behavior, "allow");
    await over();
    w.which = which;
  });

  // Servers on this Mac that the simulated iPhone trusts like any on the web. `came`: what it asked them for.
  const [key, cert] = ["key.pem", "cert.pem"].map((f) => path.join(desk, f));
  const serve = async (page = "") => {
    if (!fs.existsSync(cert)) {
      fs.writeFileSync(path.join(desk, "cert.conf"), "[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=slash-rc test\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\nextendedKeyUsage=serverAuth\n");
      execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-config", path.join(desk, "cert.conf"), "-keyout", key, "-out", cert], { stdio: "ignore" });
      h.simctl("keychain", "add-root-cert", cert);
    }
    const came = [], net = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (q, r) => { came.push(q.url); r.setHeader("content-type", "text/html; charset=utf-8"); r.end(page); });
    net.on("connection", () => came.push("a connection"));
    await new Promise((r) => { net.listen(0, "127.0.0.1", r); });
    t.after(() => { net.closeAllConnections(); net.close(); });
    return { came, at: `https://127.0.0.1:${net.address().port}` };
  };

  await step("a page that was sent as a file loads nothing and runs nothing", async () => {
    await enter("Little garden");
    const browser = await serve(), { came, at } = await serve(); // one for the iPhone's browser, to see that it does load pages, and one for this page
    h.simctl("openurl", `${browser.at}/safari`);
    await until(() => browser.came.includes("/safari"), "the browser, which does load it", 30e3);
    await h.do("activate");
    await h.sees("Message Claude");
    const html = `<!doctype html><meta charset="utf-8"><title>x</title><link rel="stylesheet" href="${at}/css"><script src="${at}/js"></script><h1 id="h">Report</h1><p id="p">as it was sent</p><img src="${at}/img"><iframe src="${at}/frame"></iframe><script>document.getElementById("p").textContent = "changed by its script"; fetch("${at}/fetch"); new Image().src = "${at}/image";</script><meta http-equiv="refresh" content="1;url=${at}/refresh">`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="400" height="300"><rect width="400" height="300" fill="#ddeedd"/><image href="${at}/svg-image" width="50" height="50"/><text id="t" x="20" y="80">Drawing</text><script>fetch("${at}/svg-fetch"); document.getElementById("t").textContent = "changed";</script></svg>`;
    garden.write(...sent(30, "s3", [file("report.html", Buffer.from(html)), file("drawing.svg", Buffer.from(svg))]), turn(32));
    for (const name of ["report.html", "drawing.svg"]) {
      await h.tap(name, { part: true, wait: 10 });
      await sleep(5000);
      const all = (await h.screen()).filter((e) => e.name).map((e) => `${e.kind} ${e.name}`);
      if (process.env.PICTURES) { h.shot(path.join(process.env.PICTURES, `${name}.png`)); fs.writeFileSync(path.join(process.env.PICTURES, `${name}.txt`), `${came.join("\n")}\n\n${all.join("\n")}`); }
      if (name === "report.html") await h.sees("as it was sent");
      await shut();
    }
    assert.deepEqual(came, []);
  });

  await step("an artifact opens over the conversation and leaves that where it was, and any other link opens outside of the app", async () => {
    await enter("Little garden");
    const { came, at } = await serve('<!doctype html><meta name="viewport" content="width=device-width"><title>What changed</title><body style="font: 20px sans-serif; background: #dfeadd"><h1>Three beds are sown</h1><p>And the paths are dry.</p>');
    garden.write(say(39, "g39", `[All of the notes](${at}/notes)`), ...published(40, "s4", { url: `${at}/report`, title: "What changed", version: "1", updated: true, path: "/work/atlas/page.html" }), turn(42));
    const row = async () => (await h.sees(/^What changed, Artifact, updated/)).at;
    await row();
    await sleep(1500);
    const before = await row();
    assert.deepEqual(came, [], "nothing is loaded before somebody wants to see it");
    await h.tap("What changed, ", { part: true, kind: "any" });
    await until(() => came.includes("/report"), "the page to be loaded", 30e3);
    const inside = () => h.do("app", { id: "com.apple.SafariViewService" }); // what the system shows there is in a process of its own, over ours
    await inside();
    await h.sees("Three beds are sown", 30e3);
    await sleep(1500);
    if (process.env.PICTURES) {
      h.shot(path.join(process.env.PICTURES, "artifact.png"));
      fs.writeFileSync(path.join(process.env.PICTURES, "artifact.txt"), `${(await h.screen()).filter((e) => e.name).map((e) => `${e.kind} ${e.name} ${e.at.map(Math.round)}`).join("\n")}\n\n${h.files().map((f) => `${f.size} ${f.name}`).join("\n")}\n`);
    }
    const pictures = () => h.files().filter((f) => /Snapshots\/sceneID.*\.ktx$/.test(f.name)), old = pictures().map((f) => f.name);
    await h.do("app");
    await h.do("leave");
    await until(() => pictures().some((f) => !old.includes(f.name)), "the system's picture for its list of open apps");
    await sleep(1000);
    assert.deepEqual(pictures().filter((f) => !old.includes(f.name) && f.size > 10e3), []);
    await h.do("activate");
    await inside();
    await h.sees("Three beds are sown");
    await h.tap((await h.sees(/^(close|done)$/i, 5e3, "button")).name);
    await h.do("app");
    assert.deepEqual(await row(), before);
    const { at: [x, y, , height] } = await h.sees("All of the notes");
    await h.do("point", { at: [x + 30, y + height / 2] });
    await until(() => came.includes("/notes"), "the browser", 15e3);
    await h.do("app", { id: "com.apple.mobilesafari" });
    await until(async () => (await h.do("front")) || void (await sleep(200)), "Safari", 15e3);
    await h.do("app");
    await h.do("activate");
    await row();
  });

  await step("pictures that steps looked at are in a row under the line of those steps, the newest end first in sight", async () => {
    await enter("Little garden");
    const look = (n, i) => [use(n, `look-${i}`, `r-${i}`, "Read", { file_path: `shots/${i}.png` }), looked(n + 1, `r-${i}`, stripes(900, 600, [20 * i, 120, 200 - 15 * i]))];
    garden.write(user(50, "Look at them all"), ...Array.from({ length: 8 }, (_, i) => look(51 + i * 2, i + 1)).flat(), say(70, "g70", "All of them are fine."), turn(71));
    await h.sees("All of them are fine.");
    const { at: [x, y, w, height] } = await h.sees("8 pictures from these steps"); // to somebody who listens they are one thing
    assert.equal(height, 64);
    await h.do("point", { at: [x + w - 40, y + 32] });
    await h.sees("8 of 8"); // the newest end was in sight
    await h.tap("Close");
    await h.tap("8 steps", { part: true });
    await sleep(900);
    await h.sees("8 pictures from these steps"); // the row stays where the steps are open
    await h.do("point", { at: [x + w - 40, y + 32] });
    await h.sees("8 of 8");
    await h.do("swipe", { from: [0.1, 0.5], to: [0.9, 0.5] });
    await h.sees("7 of 8");
    await h.tap("Close");
    await enter("Fix the retries");
  });

  await step("a table fits on the screen or moves sideways, and no row of it reaches into the next one", async () => {
    await enter("Little garden");
    const text = (rows) => [rows[0], rows[0].map(() => "---"), ...rows.slice(1)].map((r) => `| ${r.join(" | ")} |`).join("\n");
    // Where every cell is. A table's words may stand further up as well, so the last ones count.
    const cells = async (rows, picture) => {
      await h.sees(new RegExp(`^${rows.at(-1)[0]}`));
      await sleep(900);
      if (process.env.PICTURES) h.shot(path.join(process.env.PICTURES, picture));
      const all = (await h.screen()).filter((e) => e.kind === "text");
      const places = rows.map((r) => r.map((words) => {
        const plain = words.replace(/[*`]|\[|\].*/g, ""), { at: [x, y, w, height] } = all.findLast((e) => (plain.length < 20 ? e.name.trim() === plain : e.name.startsWith(plain.slice(0, 20))));
        return { x, y, right: x + w, bottom: y + height };
      }));
      places.forEach((r, i) => {
        r.slice(1).forEach((c, k) => assert.ok(c.x >= r[k].right, `row ${i}: ${JSON.stringify(r)}`));
        for (const c of places[i + 1] ?? []) assert.ok(c.y > Math.max(...r.map((one) => one.bottom)), `row ${i + 1} begins at ${c.y}: ${JSON.stringify(r)}`);
      });
      return places;
    };
    const width = (await h.screen())[0].at[2];
    const rows = [
      ["Where", "What does `sow` do there?"],
      ["Window box, on the **south** side of the house", "**It might work.** The box gets warm enough by March, but nobody has tried this kind of earth in it, so look at it after a week, and tell me what you see."],
      ["Balcony", "Nothing yet: it needs a deeper pot first."],
      ["Greenhouse, the **cold** half", "Most likely not. The [notes](https://example.org/notes) don't mention it, and the nights are too cold for peas until the middle of April."],
      ["Back garden", "Yes."],
    ];
    garden.write(user(80, "Where can I sow now?"), say(81, "g81", text(rows)), turn(82));
    for (const r of await cells(rows, "table.png")) assert.ok(r[1].right <= width - 15, `within the screen: ${JSON.stringify(r)}`);
    const about = ["Soil", "Light", "Water", "Frost"], many = [["Bed", ...about], ...["North", "South"].map((n) => [`${n} bed`, ...about.map((w) => `${w} of the ${n} bed: enough for whatever grows there until the end of the summer, as far as anybody can tell.`)])];
    garden.write(user(83, "And all of it?"), say(84, "g84", text(many)), turn(85));
    const before = await cells(many, "table-wide.png"), last = before[1].at(-1);
    assert.ok(last.x > width && before.flat().every((c) => c.right - c.x <= 260), JSON.stringify(before));
    const y = (before[1][0].y + 30) / (await h.screen())[0].at[3];
    for (const _ of [1, 2, 3]) await h.do("swipe", { from: [0.85, y], to: [0.1, y] });
    const after = await cells(many, "table-moved.png");
    assert.ok(after[1].at(-1).right <= width, JSON.stringify(after));
  });

  await step("a page that is published among other steps, and is one itself until it is there, stands where it was published", async () => {
    await enter("Little garden");
    const bash = (n, id) => [use(n, `m${n}`, id, "Bash", { command: `echo ${id}` }), result(n + 1, id, id)], [publishes, there] = publishedBy(98, "p5", "mcp__claude-artifacts__edit_version", { url: "https://claude.ai/artifact/00000000-0000-4000-8000-000000000000", title: "Try it for real", version: "7", seq: 7 });
    garden.write(user(90, "Put it online"), ...bash(91, "p1"), ...sent(93, "p2", [file("page.png", stripes(600, 400, [40, 110, 70]))], { caption: "The page" }), ...sent(95, "p3", [file("notes.md", Buffer.from("# Notes\n"))]), publishes);
    await h.sees("The page");
    await h.sees(/^notes\.md, /);
    await h.sees(/edit_version|Edit version/i);
    garden.write(there, ...bash(100, "p6"), ...bash(102, "p7"));
    const row = await h.sees("Try it for real, Artifact, updated", 15e3), [from, to] = row.in;
    assert.ok(row.at[1] >= from && row.at[1] + row.at[3] <= to && row.at[3] >= 56, `in sight: ${row.at} in ${row.in}`);
    garden.write(say(104, "g104", "It is online."), turn(105));
    await h.sees("It is online.");
    await sleep(900);
    if (process.env.PICTURES) h.shot(path.join(process.env.PICTURES, "page.png"));
    await h.sees("Try it for real, Artifact, updated");
    assert.ok(!(await h.screen()).some((e) => /edit_version/.test(e.name)));
    await enter("Fix the retries");
  });

  await step("while a request is being denied the words stand in the conversation, and the box is free. What comes back stands above what was written since", async () => {
    const { which } = w, DENIES = "Sending this denies the request and tells Claude this.", typed = async () => (await h.screen()).find((e) => e.kind === "line").value;
    const denying = async (command, text) => {
      const a = s.ask("Bash", { command });
      await ready("Allow once");
      await h.write(text, { name: "Tell Claude" });
      await h.sees(DENIES);
      w.which = /\/pending\//;
      w.hold();
      await h.tap("Deny and send");
      await until(() => w.held, "the Deny to be on its way");
      await h.sees("Sending…");
      assert.ok(!(await h.screen()).some((e) => e.name === DENIES), "what is written now denies nothing");
      return a;
    };
    for (const to of ["up", "side"]) {
      await h.do("turn", { to });
      const before = courier.got.length, a = await denying(`git push ${to}`, `Don't push ${to}`);
      await sleep(900);
      assert.equal((await h.screen()).some((e) => e.kind === "keyboard"), to === "up", "sideways it would lie over what comes next");
      if (to === "up") await h.write("And then", { name: "Tell Claude" });
      w.release();
      assert.equal((await decided(a)).decision.behavior, "deny");
      await until(() => courier.got.length > before, "the words", 30e3);
      assert.match(courier.got.at(-1).text, new RegExp(`\\] Don't push ${to}$`));
      await over();
      if (to === "up") {
        assert.equal(await typed(), "And then");
        await h.do("clear", { name: "Message Claude", part: true, kind: "line" });
        await putAway();
      }
    }
    await h.do("turn", { to: "up" });
    // The Deny gets lost.
    const before = courier.got.length, b = await denying("make install", "Tag it first"), is = outcome(b);
    await h.write("And then", { name: "Tell Claude" });
    w.cut();
    await sleep(1500);
    await w.mend();
    w.release();
    w.which = which;
    await h.sees("Your choice didn't reach the computer. Choose again.", 60e3);
    assert.deepEqual([await typed(), is.is, courier.got.length], ["Tag it first\n\nAnd then", null, before]);
    assert.ok(!(await h.screen()).some((e) => e.name === "Sending…"));
    await h.do("clear", { name: "Tell Claude", part: true, kind: "line" });
    await putAway();
    await ready("Allow once");
    await h.tap("Allow once");
    assert.equal((await decided(b)).decision.behavior, "allow");
    await over();
    assert.ok(!(await h.screen()).some((e) => /wasn't sent/.test(e.name)), "they know that already");
  });

  await step("a session closes: the app says what may not have got there, and its words are in the box once it is shared again", async () => {
    await h.tap("Back to sessions");
    const [, c] = await session("docs", "Update the docs"), words = ["Look at the logs", "Then deploy"];
    await h.tap("Update the docs", { part: true });
    for (const text of words) {
      await h.write(text, { name: "Message Claude" });
      await h.tap("Send");
      await until(() => c.got.at(-1)?.text.endsWith(text), text, 30e3);
    }
    await d.call("POST", "/local/session/off", { sid: "docs" });
    const said = async (what) => (await h.sees(what, 15e3, "button")).name;
    assert.match(await said(/^2 messages/), /^2 messages may not have been delivered, “Look at the logs\n\nThen deploy”$/);
    assert.match(await said(/^Session closed/), /^Session closed, Turned off\.$/);
    assert.ok(!(await h.screen()).some((e) => e.kind === "keyboard"));
    await h.gone(/^(2 messages|Session closed)/);
    await session("docs", "Update the docs");
    await h.tap("Update the docs", { part: true });
    assert.equal((await h.sees(/^Message Claude/, 15e3, "line")).value, words.join("\n\n"));
    await h.tap("Back to sessions");
    await h.tap("Fix the retries", { part: true });
  });

  await step("two computers of the same name are told apart, and one that is away, or lets nobody in, says so", async () => {
    const twin = await Daemon.start(named("workbench")), tw = await wire(twin.port);
    t.after(async () => { tw.close(); await twin.stop(); });
    const far = await twin.session("site", { title: "Landing page", lines: [user(1, "Hello"), say(2, "m2", "Hi there."), turn(3)] }), heading = (x) => new RegExp(`^workbench, +· 127\\.0\\.0\\.1:${x.port}$`);
    alive.push(far.courier());
    await h.tap("Back to sessions");
    await h.adds();
    h.copy((await twin.call("POST", "/local/pair", {})).pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${tw.port}`));
    await sleep(900);
    await h.pastes();
    await h.gone("Pair another computer", 30e3);
    await h.tap("Sessions");
    await h.sees(/^Landing page/, 30e3);
    for (const x of [w, tw]) await h.sees(heading(x), 5e3, "text");
    const a = far.ask("Bash", { command: "npm publish" });
    await h.sees(new RegExp(`^Landing page, workbench · 127\\.0\\.0\\.1:${tw.port}[^]*Needs you, npm publish$`), 15e3, "button");
    // It is away: nobody here can tell whether that still waits.
    tw.cut();
    assert.doesNotMatch((await h.sees(/^Landing page[^]*Not connected$/, 30e3, "button")).name, /Needs you|npm publish/);
    a.cancel();
    // Another computer has its address now.
    tw.to = d.port;
    await tw.mend();
    await h.sees("Not let in", 60e3, "text");
    await h.sees("workbench doesn't let this phone in. It was unpaired there, or another computer has its address on this network.");
    await h.tap("Remove");
    await h.sees("Remove this computer?");
    await h.tap("Cancel");
    tw.cut();
    tw.to = twin.port;
    await tw.mend();
    await sleep(900);
    await h.tap("Try again");
    await h.sees(/^Landing page[^]*Ready$/, 60e3, "button"); // with the keys that it had
    await h.computer(`workbench,  · 127.0.0.1:${tw.port}`);
    await h.tap("Unpair this phone");
    await h.tap("Unpair", { wait: 5 });
    await until(async () => !(await twin.call("GET", "/local/status")).devices.length, "that one to forget this phone", 15e3);
    await h.tap("Sessions");
    await h.tap("Fix the retries", { part: true });
  });

  await step("one tap at home, and the computer is there away from home as well, without a code or a number. Whoever turns that off out there is asked first", async () => {
    const TURN_OFF = "Turn off use away from home", still = () => h.sees(/^On\. This iPhone reaches workbench from anywhere, as long as it's awake and online\.$/, 30e3, "text");
    await h.tap("Back to sessions");
    await h.tap("Use it away from home"); // the last line of the list. It leads to where that is in Settings
    await h.sees("This iPhone reaches workbench only on your home network. Away from home it takes slash-rc Cloud or your own VPN.", 5e3, "text");
    const { at, in: view } = await h.sees("Use it away from home", 5e3, "button");
    assert.ok(at[1] > view[0] && at[1] + at[3] < view[1], `the button is in sight: ${at} in ${view}`);
    await h.tap("Use it away from home");
    await still();
    assert.deepEqual([await phones(), rig.relay.conns.size > 0], [["iPhone app"], true]); // one phone, at home and away
    await h.tap("Close");
    await h.gone("Use it away from home", 3e3);
    w.cut();
    await h.sees("Connected to workbench", 30e3); // through Cloud by now
    const a = s.ask("Bash", { command: "npm run build" });
    await h.tap("Fix the retries", { part: true });
    await ready("Allow once");
    await h.tap("Allow once");
    assert.equal((await decided(a)).decision.behavior, "allow");
    await over();
    await h.tap("Back to sessions");
    await h.computer("workbench");
    await still();
    await h.sees("Through slash-rc Cloud, encrypted end to end");
    await h.tap(TURN_OFF);
    await h.sees("Turn it off while you're away?");
    await h.tap("Cancel");
    await still();
    await w.mend();
    await h.sees("Home network, encrypted", 30e3);
    await h.tap(TURN_OFF);
    await h.sees("Use it away from home", 15e3, "button");
    assert.deepEqual(await phones(), ["iPhone app"]);
    await h.tap("Close");
    await h.tap("Sessions");
    await until(async () => (await button("Back to sessions")) || (await h.tap("Fix the retries", { part: true }).catch(() => {})), "the session", 30e3);
  });

  await step("whoever leaves home goes on where they are, through Cloud: only the word for the connection changes, also over an open picture", async () => {
    const [report, got] = await session("report", "Walk the report", conversation(60)), WORD = /^(Walk the report, )?(Connected|Connecting…|Reconnecting…)( · .*)?$/;
    report.write(...sent(9000, "s9", [file("cover.png", stripes(780, 1688, [40, 110, 70]))]), turn(9002));
    const shot = (name) => { if (process.env.PICTURES) h.shot(path.join(process.env.PICTURES, `other way, ${name}.png`)); };
    // All that is on the screen, and where, but for the line with that word.
    const look = async () => (await h.screen()).filter((e) => (e.name || e.kind === "keyboard") && !WORD.test(e.name)).map((e) => [e.kind, e.name, e.value, e.on, ...e.at.map(Math.round)].join(" "));
    const comes = async () => { const calls = () => w.seen.filter((x) => x === "/api/stream").length, n = calls(); await w.mend(); await until(() => calls() > n, "the app to be home", 40e3); await sleep(500); };
    await h.tap("Back to sessions");
    await h.tap("Use it away from home");
    await h.sees("Use it away from home", 5e3, "button");
    await h.tap("Use it away from home");
    await h.sees(/^On\. This iPhone reaches workbench from anywhere/, 30e3, "text");
    await h.tap("Close");
    await h.tap("Walk the report", { part: true, wait: 10 });
    await h.sees(/^Connected/);
    for (let i = 0; i < 2; i++) { await h.do("swipe", { from: [0.5, 0.3], to: [0.5, 0.8] }); await sleep(900); }
    await h.write("Half a sentence", { name: "Message Claude" });
    await sleep(1200);
    const before = await look();
    assert.ok(before.some((x) => x.includes("keyboard")) && before.some((x) => /button Latest/.test(x)), "further up, with the keyboard");
    shot("before");
    w.cut();
    await h.sees("Reconnecting…", 5e3);
    await h.sees(/^Connected/, 10e3);
    await sleep(700);
    assert.deepEqual(await look(), before);
    shot("after");
    await h.write(", and the rest of it", { name: "Message Claude" });
    await h.tap("Send");
    await until(() => got.got.length, "the message", 15e3);
    assert.match(got.got[0].text, /Half a sentence, and the rest of it$/);
    await h.tap("Back to sessions");
    await h.computer("workbench");
    await h.sees("Through slash-rc Cloud, encrypted end to end");
    await h.tap("Close");
    await h.tap("Sessions");
    await h.tap("Walk the report", { part: true });

    // Home again, and out once more, with a picture open.
    await comes();
    await enter("Walk the report");
    await h.tap("Picture, cover.png", { part: true });
    await h.sees("Share or save");
    w.cut();
    await sleep(4000);
    await h.sees("Share or save");
    await h.do("swipe", { from: [0.5, 0.3], to: [0.5, 0.95] }); // pulled down
    await h.sees(/^Connected/, 10e3);
    await h.sees("Picture, cover.png");
    await comes();
    await h.tap("Back to sessions");
    await h.computer("workbench");
    await h.tap("Turn off use away from home");
    await h.sees("Use it away from home", 15e3, "button");
    await h.tap("Close");
    await h.tap("Sessions");
    await h.tap("Fix the retries", { part: true });
  });

  await step("a computer that is paired both ways has each session once, and the way that is connected opens it", async () => {
    await d.call("POST", "/local/session/on", { sid: "atlas", scope: "cloud" });
    await h.tap("Back to sessions");
    await h.adds();
    h.copy(await d.cloudCode());
    await sleep(900);
    await h.pastes();
    const digits = (await h.sees(/^(\d ){5}\d$/, 30e3)).name.replaceAll(" ", "");
    assert.equal((await d.call("POST", "/local/confirm", { code: digits }, { timeoutMs: 15e3 })).ok, true);
    await h.gone("Pair another computer", 30e3);
    await h.tap("Sessions");
    assert.deepEqual(await phones(), ["iPhone app", "iPhone app"]);
    // From top to bottom: what has a heading, and the row.
    const list = async () => (await h.screen()).filter((e) => (e.kind === "text" && /^workbench,/.test(e.name)) || (e.kind === "button" && /^Fix the retries/.test(e.name))).sort((a, b) => a.at[1] - b.at[1]).map((e) => e.name.replace(/^workbench, +· /, "").replace(/,[^]*/, ""));
    const shows = async (...what) => { let is; await until(async () => { is = await list(); if (is.join() === what.join()) return true; await sleep(200); }, "the list", 30e3).catch(() => assert.deepEqual(is, what)); };
    await shows("Home network", "Fix the retries"); // Cloud has nothing else to say
    const a = s.ask("Bash", { command: "npm run build" });
    await h.sees(/^Fix the retries, workbench[^]*Needs you, npm run build$/, 15e3, "button");
    w.cut();
    await shows("Fix the retries", "slash-rc Cloud", "Home network");
    await h.sees("Not connected", 30e3, "text");
    assert.deepEqual((await h.screen()).filter((e) => /^(Try now|Couldn't reach)/.test(e.name)), [], "that it isn't at home is no trouble");
    await h.tap("Fix the retries", { part: true });
    await ready("Allow once");
    await h.tap("Allow once");
    assert.equal((await decided(a)).decision.behavior, "allow");
    await over();
    await h.tap("Back to sessions");
    await shows("slash-rc Cloud", "Fix the retries", "Home network");
    await w.mend();
    await shows("Home network", "Fix the retries");
    await h.computer("workbench,  · slash-rc Cloud");
    await h.tap("Unpair this phone");
    await h.sees(/It still does on the home network\.$/);
    await h.tap("Unpair");
    await h.tap("Sessions");
    await h.tap("Fix the retries", { part: true });
  });

  await step("unpairing takes this phone off the computer's list", async () => {
    await h.tap("Back to sessions");
    await h.tap("Settings");
    await h.sees(/^This app has none of its own\. Your computer can send them through ntfy: /); // no service is named in this build
    assert.ok(!(await button("Turn on notifications")));
    await h.tap("Close");
    await h.computer("workbench");
    await h.tap("Unpair this phone");
    await h.tap("Unpair");
    await h.sees("All your computers on this phone");
    await until(async () => !(await phones()).length, "the computer to forget it");
  });

  await step("deleting the app forgets the computers", async () => {
    await pair();
    h.again();
    await h.do("launch");
    await h.sees("All your computers on this phone");
  });
});
