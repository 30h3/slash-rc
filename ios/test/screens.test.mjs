// The iPhone app itself, on a simulated iPhone, against a real daemon: what a finger does on its screens, and what becomes of it on
// the computer. It needs Xcode and a simulated iPhone that nothing else uses, whose paired computers it forgets, so it runs only if
// one is named:   SLASH_RC_SIMULATOR=<its id, from: xcrun simctl list> node --test ios/test/screens.test.mjs
// BUILD=Release: the app as it goes onto a real iPhone. PICTURES=<folder>: a step that fails leaves a picture of the screen there, and what is on it. STEP=<a pattern>: only the steps that it fits, after pairing.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { Rig } from "../../relay/test/support.mjs";
import { Daemon, sleep, until } from "../../test/support/daemon.mjs";
import { Tool } from "../../test/support/tool.mjs";
import { conversation, result, say, turn, use, user } from "../../test/support/transcripts.mjs";
import { Hand } from "./hand.mjs";
import { Watch } from "./watch.mjs";
import { wire } from "./wire.mjs";
import { named } from "./world.mjs";

const device = process.env.SLASH_RC_SIMULATOR;
const skip = device ? false : "the app's screens need a simulated iPhone of their own: SLASH_RC_SIMULATOR=<its id>";
const decided = (a) => Promise.race([a.answer, sleep(15e3).then(() => { throw new Error("nothing was decided at the computer"); })]);
const outcome = (a) => { const o = { is: null }; a.answer.then((x) => { o.is = x; }); return o; }; // null while it is open
const LONG = Array.from({ length: 60 }, (_, i) => `echo step ${i + 1}`).join("\n");

test("the iPhone app's screens", { skip }, async (t) => {
  // The address in a code of slash-rc Cloud says which relay it is for.
  let relay = "";
  const page = http.createServer((q, r) => r.end(JSON.stringify({ relay })));
  await new Promise((r) => { page.listen(0, "127.0.0.1", r); });
  const origin = `http://127.0.0.1:${page.address().port}`, rig = await Rig.start({ origin });
  relay = rig.url;
  const d = await Daemon.start({ ...named("workbench"), cloud: { relay, app: `${origin}/` } }), w = await wire(d.port), h = await Hand.start(device), alive = [];
  t.after(async () => { for (const c of alive) c.running = false; await h.close(); w.close(); await d.stop(); await rig.stop(); page.closeAllConnections(); page.close(); });
  const asked = []; // every request there has been
  const session = async (sid, title, lines = [user(1, "Hello"), say(2, "m2", "Hi there."), turn(3)]) => {
    const s = await d.session(sid, { title, lines }), c = s.courier(), { ask } = s;
    s.ask = (...a) => { const x = ask.apply(s, a); asked.push(x); return x; };
    alive.push(c);
    return [s, c];
  };
  const [s, courier] = await session("atlas", "Fix the retries");
  const button = async (name) => (await h.screen()).find((e) => e.kind === "button" && e.name === name);
  const ready = (name, ms = 8e3) => until(async () => { const b = await button(name); if (b?.on) return b; await sleep(100); }, `${name} to be ready`, ms);
  // Shows more of a request. Its button may just have become the one that allows, which is for the next look at the screen.
  const onward = (name = "Show the rest") => h.tap(name).catch(() => {});
  // Pages through a request until it can be allowed, and says in how many turns.
  const through = async () => {
    for (let turns = 0; turns < 40; turns++) {
      if ((await h.sees(/^(Show the rest|Allow once)$/, 5e3, "button")).name === "Allow once") return turns;
      await onward();
      await sleep(800);
    }
    throw new Error("there is no end to it");
  };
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
      h.set("content_size", "large");
      await h.do("turn", { to: "up" }).catch(() => {});
      await sleep(3000);
      throw e;
    }
  });

  const phones = async () => (await d.call("GET", "/local/status")).devices.map((x) => x.name);
  const pair = async () => {
    await h.sees("This phone isn't paired");
    const { pairUrl } = await d.call("POST", "/local/pair", {});
    h.copy(pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${w.port}`));
    await sleep(700);
    await h.tap("Paste");
    await h.sees(/^Fix the retries/, 30e3);
  };

  h.simctl("keychain", "reset"); // the simulated iPhone's own
  h.set("content_size", "large");
  await h.do("launch");

  await step("the demo needs no computer, says what it is, and leaves nothing behind", async () => {
    const marked = async () => assert.ok((await h.screen()).some((e) => e.name === "Demo. Nothing here is real."), "it says that it is one");
    await h.tap("Try it without a computer", { wait: 30 });
    await h.sees("Connected to Demo computer");
    await marked();
    await h.tap("Put the new checkout online", { part: true });
    await ready("Allow once");
    await marked();
    await h.tap("Allow once");
    await h.sees("Make this change?", 20e3);
    await h.write("Not yet", { name: "Tell Example" });
    await h.tap("Deny and send");
    await h.sees(/^Got it\. This is a demo/);
    await h.tap("Settings");
    await h.sees("None: this computer is made up");
    await marked();
    await h.tap("Pair another computer");
    await h.sees("This phone isn't paired");
    await h.tap("Try it without a computer");
    await h.sees("Connected to Demo computer");
    await h.tap("Leave the demo");
    await h.sees("This phone isn't paired");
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

  await step("nothing can be allowed before all of it has been on the screen", async () => {
    const a = s.ask("Bash", { command: LONG }), is = outcome(a);
    await h.sees("Run this command?");
    assert.equal(await button("Allow once"), undefined);
    await h.tap("Show all 60 lines");
    const turns = await through();
    assert.ok(turns >= 2, `sixty lines in ${turns} turns`);
    assert.equal(is.is, null);
    await ready("Allow once");
    await h.tap("Allow once");
    assert.equal((await decided(a)).decision.behavior, "allow");
    await over();
  });

  await step("what was jumped over hasn't been on the screen", async () => {
    const rule = { permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "echo *" }], behavior: "allow", destination: "localSettings" }] };
    const a = s.ask("Bash", { command: `${Array.from({ length: 150 }, (_, i) => `echo ${i}`).join("\n")}\nrm -rf build` }, rule), is = outcome(a);
    const stays = async (why) => { await sleep(900); assert.equal((await button("Show the rest"))?.on, true, why); assert.equal(await button("Allow once"), undefined, why); };
    await h.tap("Show all 151 lines", { wait: 10 });
    await stays("a command that doesn't fit");
    // The rarer choices are at the end of the request, and to open them brings that end onto the screen.
    await h.tap("More choices");
    await stays("the rarer choices");
    assert.equal((await button("Allow for this session")).on, false);
    await h.tap("Fewer choices");
    await stays("and back");
    // "Show the rest" goes on from where they were, and by and by all of it has been there.
    const turns = await through();
    assert.ok(turns >= 5, `151 lines in ${turns} turns`);
    assert.equal(is.is, null);
    await h.tap("More choices");
    await ready("Allow for this session");
    await h.tap("Allow for this session");
    const { decision } = await decided(a);
    assert.deepEqual([decision.behavior, decision.updatedPermissions?.[0].destination], ["allow", "session"]);
    await over();
  });

  // By a finger's width at a time, so that a watcher misses nothing.
  const down = async () => { await h.do("swipe", { from: [0.5, 0.42], to: [0.5, 0.35], slow: true }); await sleep(250); };
  const all = async (watch, why) => { for (let i = 0; i < 40; i++) { if (await watch.look(why)) return i; await down(); } throw new Error(`${why}: it can't be allowed. Not seen: ${watch.missing}`); };
  const several = async (watch, why) => { for (let i = 0; i < 4; i++) { await watch.look(why); await sleep(200); } };
  const write = async () => { await h.tap("Tell Claude", { part: true, kind: "line" }); await sleep(900); };
  const EDIT = { file_path: "/work/atlas/src/retry.js", old_string: "a = 1\nb = 2", new_string: "a = 1\nb = 3\nc = 4\nd = 5", replace_all: true };
  // With the button alone, as somebody does who taps that again and again.
  const byButton = async (watch, why) => {
    for (let taps = 0; taps < 60; taps++) {
      if (await watch.look(why)) return taps;
      const next = (await h.screen()).find((e) => e.kind === "button" && e.on && /^Show (the rest|all )/.test(e.name));
      if (next) await onward(next.name);
      await sleep(500);
    }
    throw new Error(`${why}: it can't be allowed. Not seen: ${watch.missing}`);
  };
  const FOURTEEN = Array.from({ length: 14 }, (_, i) => `echo ${i + 1}`).join("\n");

  await step("a request that comes while the keyboard is up counts as seen only above it", async () => {
    await h.tap("Message Claude", { kind: "line" });
    await sleep(900);
    const a = s.ask("Edit", EDIT), watch = new Watch(h, "Make this change?");
    await h.sees("Make this change?");
    await several(watch, "it has just come");
    assert.notEqual(watch.missing.length, 0, "all of it fits above the keyboard, so this shows nothing");
    await all(watch, "read to its end");
    for (let i = 0; i < 3; i++) await down(); // its buttons can be half in sight, and a tap on one that then moves doesn't count
    await sleep(900);
    await h.tap("Allow once");
    assert.equal((await decided(a)).decision.behavior, "allow");
    await over();
  });

  await step("a session is opened while two requests wait: every line has been in sight before it can be allowed, also in larger letters", async () => {
    const lines = (n, what) => Array.from({ length: n }, (_, i) => `${what} ${i + 1}`).join("\n");
    for (const letters of ["large", "extra-extra-large", "accessibility-extra-extra-extra-large"]) {
      h.set("content_size", letters);
      for (const [title, tool, input] of [
        ["Make this change?", "Edit", { file_path: "/work/atlas/src/retry.js", old_string: "const line = 0;", new_string: lines(12, "const line =") }],
        ["Run this command?", "Bash", { command: lines(24, "echo") }],
      ]) {
        await h.tap("Back to sessions");
        const a = s.ask(tool, input), b = s.ask("Bash", { command: "npm test" }), is = outcome(a), watch = new Watch(h, title, { line: letters === "large" ? 19 : letters === "extra-extra-large" ? 24 : 60 });
        await h.sees(/^Fix the retries[^]*(const line|retry\.js|echo 1)/, 15e3, "button");
        await h.tap("Fix the retries", { part: true });
        await byButton(watch, `${title} ${letters}`);
        assert.equal(is.is, null);
        a.cancel();
        b.cancel();
        await over();
      }
    }
    h.set("content_size", "large");
  });

  await step("the keyboard comes and goes, the phone is turned, and still only what was in sight counts", async () => {
    const a = s.ask("Bash", { command: FOURTEEN }), watch = new Watch(h, "Run this command?"), is = outcome(a);
    await h.sees("Run this command?");
    await write();
    await several(watch, "folded, with the keyboard");
    await h.tap("Show all 14 lines");
    await several(watch, "unfolded, with the keyboard");
    await h.tap("Run this command?", { kind: "text" }).catch(() => {}); // which puts the keyboard away, if it is in sight
    await several(watch, "without it");
    await h.do("turn", { to: "side" });
    await several(watch, "sideways");
    await write();
    await several(watch, "sideways with the keyboard");
    await h.do("turn", { to: "up" });
    await several(watch, "upright again");
    await all(watch, "read to its end");
    assert.equal(is.is, null);
    a.cancel();
    await over();
  });

  await step("what a notice lies over hasn't been seen", async () => {
    await h.tap("Message Claude", { kind: "line" });
    await sleep(900);
    const [far] = await session("far", "Release notes"), b = far.ask("Bash", { command: "npm publish" });
    await h.sees(/^Claude wants permission/, 15e3, "button");
    const a = s.ask("Edit", EDIT), watch = new Watch(h, "Make this change?");
    await h.sees("Make this change?");
    await watch.look("under a notice");
    assert.ok(watch.missing.some((x) => x.startsWith("Make this change?")), `the notice lies over the question: ${watch.missing}`);
    await byButton(watch, "read to its end, with a notice at first"); // and back to what that lay over
    b.cancel();
    a.cancel();
    await over();
  });

  await step("a tap on a notice opens the session that it is about, in place of the one on the screen", async () => {
    const [other] = await session("other", "Landing page"), a = other.ask("Bash", { command: "npm run publish" });
    await h.tap("Claude wants permission", { part: true, wait: 15 });
    await h.sees(/^Landing page, Needs you/);
    await ready("Allow once");
    await h.tap("Allow once");
    assert.equal((await decided(a)).decision.behavior, "allow");
    await over();
    await h.tap("Back to sessions");
    await h.tap("Fix the retries", { part: true });
    await h.sees(/^Fix the retries, Ready/);
  });

  await step("a press does one thing: held down, or again and again, it doesn't go on to allow", async () => {
    for (const press of [(name) => h.do("hold", { name, for: 2.5 }), (name) => h.tap(name, { times: 4 })]) {
      const a = s.ask("Bash", { command: Array.from({ length: 12 }, (_, i) => `echo ${i}`).join("\n") }), is = outcome(a);
      await h.sees("Show all 12 lines");
      await sleep(700);
      await press("Show all 12 lines");
      await h.sees(/^(Allow once|Show the rest)$/, 5e3, "button"); // as much as there is room for
      await sleep(500);
      assert.equal(is.is, null);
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

  await step("a plan shows whole: nothing of it is off to the side, and every sign that isn't markup stays", async () => {
    const long = "rsync --archive --delete --exclude node_modules ./build/ deploy@example.org:/srv/www/atlas/current";
    const plan = `# Clean up\n\nRemove build/*, keep dist/*, and move ~/bin:~/.local/bin.\n\n| File | What becomes of it |\n|---|---|\n| src/__init__.py | it goes, together with everything that uses it |\n\n\`\`\`sh\n${long}\n\`\`\``;
    const a = s.ask("ExitPlanMode", { plan });
    await h.sees("Keep planning");
    const all = await h.screen(), width = all[0].at[2], texts = all.filter((e) => e.kind === "text");
    for (const words of ["Clean up", "Remove build/*, keep dist/*, and move ~/bin:~/.local/bin.", "src/__init__.py", long]) assert.ok(texts.some((e) => e.name === words), words);
    assert.deepEqual(texts.filter((e) => e.at[0] < 0 || e.at[0] + e.at[2] > width), []);
    const start = async () => { for (let i = 0; i < 20; i++) { if ((await button("Start"))?.on) return; if ((await button("Show the rest"))?.on) await onward(); await sleep(500); } throw new Error("no Start"); };
    await start();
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
    await h.gone("Stop Example");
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
    const c = s.ask("Edit", EDIT), watch = new Watch(h, "Make this change?", { line: 60 });
    await h.sees(/^Make this change\?/);
    await several(watch, "it has just come, in the largest letters");
    if (await button("Make this change?, /work/atlas/src/retry.js")) await h.tap("Make this change?, /work/atlas/src/retry.js");
    await h.sees("Make this change?", 5e3, "text");
    await all(watch, "read to its end, in the largest letters");
    c.cancel();
    await over();
    h.set("content_size", "large");
  });

  await step("a computer that is paired both ways has each session once, and the way that is connected opens it", async () => {
    await d.call("POST", "/local/session/on", { sid: "atlas", scope: "cloud" });
    await h.tap("Back to sessions");
    await h.tap("Settings");
    await h.tap("Pair another computer");
    await h.sees("Scan the code");
    h.copy(await d.cloudCode());
    await sleep(900);
    await h.tap("Paste");
    const digits = (await h.sees(/^(\d ){5}\d$/, 30e3)).name.replaceAll(" ", "");
    assert.equal((await d.call("POST", "/local/confirm", { code: digits }, { timeoutMs: 15e3 })).ok, true);
    await h.gone("Let this phone in", 30e3);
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
    await h.tap("Settings");
    await h.tap("Unpair from workbench (slash-rc Cloud)");
    await h.sees(/It still does on the home network\.$/);
    await h.tap("Unpair");
    await h.sees("Unpair this phone");
    await h.tap("Close");
    await h.tap("Fix the retries", { part: true });
  });

  await step("unpairing takes this phone off the computer's list", async () => {
    await h.tap("Settings");
    await h.tap("Unpair this phone");
    await h.tap("Unpair");
    await h.sees("This phone isn't paired");
    await until(async () => !(await phones()).length, "the computer to forget it");
  });

  await step("deleting the app forgets the computers", async () => {
    await pair();
    h.again();
    await h.do("launch");
    await h.sees("This phone isn't paired");
  });
});
