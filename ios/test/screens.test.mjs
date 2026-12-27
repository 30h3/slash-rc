// The iPhone app itself, on a simulated iPhone, against a real daemon: what a finger does on its screens, and what becomes of it on
// the computer. It needs Xcode and a simulated iPhone that nothing else uses, whose paired computers it forgets, so it runs only if
// one is named:   SLASH_RC_SIMULATOR=<its id, from: xcrun simctl list> node --test ios/test/screens.test.mjs
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { Daemon, sleep, until } from "../../test/support/daemon.mjs";
import { result, say, turn, use, user } from "../../test/support/transcripts.mjs";
import { Hand } from "./hand.mjs";
import { wire } from "./wire.mjs";

const device = process.env.SLASH_RC_SIMULATOR;
const skip = device ? false : "the app's screens need a simulated iPhone of their own: SLASH_RC_SIMULATOR=<its id>";
const decided = (a) => Promise.race([a.answer, sleep(15e3).then(() => { throw new Error("nothing was decided at the computer"); })]);
const outcome = (a) => { const o = { is: null }; a.answer.then((x) => { o.is = x; }); return o; }; // null while it is open
const LONG = Array.from({ length: 60 }, (_, i) => `echo step ${i + 1}`).join("\n");

test("the iPhone app's screens", { skip }, async (t) => {
  const d = await Daemon.start(), w = await wire(d.port), h = await Hand.start(device), alive = [];
  t.after(async () => { for (const c of alive) c.running = false; await h.close(); w.close(); await d.stop(); });
  const session = async (sid, title) => { const s = await d.session(sid, { title, lines: [user(1, "Hello"), say(2, "m2", "Hi there."), turn(3)] }), c = s.courier(); alive.push(c); return [s, c]; };
  const [s, courier] = await session("atlas", "Fix the retries");
  const button = async (name) => (await h.screen()).find((e) => e.kind === "button" && e.name === name);
  const ready = (name, ms = 8e3) => until(async () => { const b = await button(name); if (b?.on) return b; await sleep(100); }, `${name} to be ready`, ms);
  // Pages through a request until it can be allowed, and says in how many turns.
  const through = async () => {
    for (let turns = 0; turns < 40; turns++) {
      if ((await h.sees(/^(Show the rest|Allow once)$/, 5e3, "button")).name === "Allow once") return turns;
      await h.tap("Show the rest");
      await sleep(800);
    }
    throw new Error("there is no end to it");
  };
  const over = () => h.gone(/^(Allow once|Deny|Send answers?)$/);
  // A step that fails can leave a picture of the screen: PICTURES=<folder>.
  const step = (name, run) => t.test(name, async () => {
    try { await run(); } catch (e) {
      if (process.env.PICTURES) h.shot(path.join(process.env.PICTURES, `failed: ${name.slice(0, 40)}.png`));
      throw e;
    }
  });

  const phones = async () => (await d.call("GET", "/local/status")).devices.length;
  const pair = async () => {
    await h.sees("This phone isn't paired");
    const { pairUrl } = await d.call("POST", "/local/pair", {});
    h.copy(pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${w.port}`));
    await sleep(700);
    await h.tap("Paste");
    await h.sees(/^Fix the retries/, 30e3);
  };

  await step("a pasted link lets this phone in, and it stays paired when the app is started again", async () => {
    h.simctl("keychain", "reset"); // the simulated iPhone's own
    h.set("content_size", "large");
    await h.do("launch");
    await pair();
    assert.equal(await phones(), 1);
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
    h.set("content_size", "large");
  });

  await step("unpairing takes this phone off the computer's list", async () => {
    await h.tap("Settings");
    await h.tap("Unpair this phone");
    await h.tap("Unpair");
    await h.sees("This phone isn't paired");
    await until(async () => !(await phones()), "the computer to forget it");
  });

  await step("deleting the app forgets the computers", async () => {
    await pair();
    h.again();
    await h.do("launch");
    await h.sees("This phone isn't paired");
  });
});
