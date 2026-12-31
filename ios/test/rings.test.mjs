// The iPhone app's notifications on a simulated iPhone: iOS's question, the switch in Settings, and where a tap leads, with the app closed, behind
// the home screen and in front. The test rings in Apple's place (simctl push), so nothing leaves this Mac. It needs what screens.test.mjs needs,
// and forgets the same:   SLASH_RC_SIMULATOR=<its id, from: xcrun simctl list> node --test ios/test/rings.test.mjs
// PICTURES=<folder>: the switch in all its states, by day, by night and in the largest letters. STEP=<regular expression>: only the steps whose
// names match. The last one stands for itself, the others follow the first.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Daemon, ROOT, sleep, tempDir, until } from "../../test/support/daemon.mjs";
import { say, turn, user } from "../../test/support/transcripts.mjs";
import { APP, Hand } from "./hand.mjs";
import { CONFIG, HOST, SERVICE, addresses, inside, signs, there } from "./push.mjs";
import { named } from "./world.mjs";

const device = process.env.SLASH_RC_SIMULATOR, pictures = process.env.PICTURES, WORDS = "A session needs your attention.";
const skip = device ? false : "the app's notifications need a simulated iPhone of their own: SLASH_RC_SIMULATOR=<its id>";

test("notifications on the iPhone", { skip }, async (t) => {
  const h = await Hand.start(device, { settings: [`PUSH_HOST=${HOST}`, `PUSH_KEY=${SERVICE.line}`] }), alive = [];
  t.after(() => { for (const c of alive) c.running = false; return h.close(); });
  const desk = await Daemon.start({ ...named("desk"), ...CONFIG }), laptop = await Daemon.start({ ...named("laptop"), ...CONFIG });
  t.after(async () => { await desk.stop(); await laptop.stop(); });
  const session = async (d, sid, title) => { const s = await d.session(sid, { title, lines: [user(1, "Hello"), say(2, "m2", `Hi from ${title}.`), turn(3)] }); alive.push(s.courier()); return s; };
  const atlas = await session(desk, "atlas", "Fix the retries"), notes = await session(desk, "notes", "Release notes"), site = await session(laptop, "site", "Landing page");

  const sentence = `{ aps: { alert: { title: "slash-rc", body: SAYS[what] }, sound: "default", "thread-id": "slash-rc" }, at }`;
  const service = fs.readFileSync(path.join(ROOT, "push/src/push.mjs"), "utf8");
  assert.ok(service.includes(`JSON.stringify(${sentence})`) && service.includes(`SAYS = { "": "${WORDS}"`), "what the service sends to Apple is what rings here");
  const file = path.join(tempDir(), "ring.apns");
  const ring = (at) => { fs.writeFileSync(file, JSON.stringify({ aps: { alert: { title: "slash-rc", body: WORDS }, sound: "default", "thread-id": "slash-rc" }, at })); h.simctl("push", APP, file); };
  // What iOS shows itself: its question, and notifications.
  const iOS = async (run, id = "com.apple.springboard") => { await h.do("app", { id }); try { return await run(); } finally { await h.do("app"); } };
  const rings = (ms) => iOS(() => h.sees(/A session needs your attention\./, ms).then(() => true, () => false));
  const tapped = () => iOS(() => h.tap(WORDS, { part: true, kind: "any", wait: 10 }));
  // The app is in front, with that session and its request.
  const opens = async (title, gist) => {
    await until(() => h.do("front"), "the app to come to the front", 15e3);
    await h.sees(new RegExp(`^${title}, Connected · Needs you`), 30e3);
    await h.sees(gist);
    await h.sees("Allow once", 8e3, "button");
  };

  const step = (name, run) => t.test(name, { skip: !!process.env.STEP && !new RegExp(process.env.STEP).test(name) }, async () => {
    try { await run(); } catch (e) {
      if (pictures) { h.shot(path.join(pictures, `failed: ${name.slice(0, 40)}.png`)); await h.do("activate"); fs.writeFileSync(path.join(pictures, `failed: ${name.slice(0, 40)}.txt`), `${e.message}\n\n${(await h.screen().catch(() => [])).filter((x) => x.name).map((x) => `${x.kind} ${JSON.stringify(x.name)} at ${x.at.map(Math.round)}`).join("\n")}\n`); }
      throw e;
    }
  });
  const shots = async (name) => {
    if (!pictures) return;
    for (const letters of ["large", "accessibility-extra-extra-extra-large"]) for (const mode of ["light", "dark"]) {
      h.set("content_size", letters);
      h.set("appearance", mode);
      await sleep(2500);
      // What it is about comes to the top.
      for (let i = 0; i < 12 && letters !== "large"; i++) { const y = (await h.screen()).find((e) => e.name === "Notifications").at[1]; if (y < 260) break; await h.do("swipe", { from: [0.5, 0.8], to: [0.5, 0.45], slow: true }); await sleep(500); }
      h.shot(path.join(pictures, `${name}${letters === "large" ? "" : "-largest"}-${mode}.png`));
    }
    h.set("content_size", "large");
    h.set("appearance", "light");
    await sleep(2500);
  };
  const pair = async (d, sees) => {
    const { pairUrl } = await d.call("POST", "/local/pair", {});
    h.copy(pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${d.port}`));
    await sleep(900);
    await h.pastes();
    await h.sees(sees, 30e3);
  };
  const settings = async () => { await h.menu(); await sleep(700); await h.do("swipe", { from: [0.5, 0.8], to: [0.5, 0.15] }); await sleep(900); };
  const marks = {};
  let publishes = null;
  const publish = () => { publishes ??= site.ask("Bash", { command: "npm publish" }); }; // the laptop waits with that until it is away

  h.simctl("keychain", "reset"); // the simulated iPhone's own
  h.set("content_size", "large");
  h.set("appearance", "light");
  h.again(); // so that nobody has answered iOS's question yet
  await h.do("launch");

  await step("nobody is asked before they turn them on, and then every computer gets an address", async () => {
    await h.sees("All your computers on this phone");
    await pair(desk, /^Fix the retries/);
    await h.adds();
    await pair(laptop, "Connections");
    await h.gone("Pair another computer", 30e3);
    await h.tap("Sessions");
    await h.sees(/^Landing page/, 30e3);
    assert.equal(await iOS(() => h.sees("Allow", 1500).then(() => true, () => false)), false, "iOS hasn't asked anything");
    await settings();
    await h.sees(/^Off\. This iPhone can tell you when a session needs you/);
    await shots("off");
    await h.tap("Turn on notifications");
    await iOS(() => h.tap("Allow", { wait: 10 }));
    await h.sees(/^On\. While this app is closed, this iPhone tells you when a session needs you/);
    for (const [name, d] of Object.entries({ desk, laptop })) {
      const is = await inside((await there(d))[0]);
      assert.deepEqual([is.where, is.phone, is.whose], ["development", Buffer.alloc(32, 0xab).toString("base64url"), signs(d)], name);
      marks[name] = is.mark;
    }
    await sleep(700);
    await shots("on");
    await h.tap("Close");
  });

  await step("with the app closed, a tap opens it with what has waited longest at the computer that rang", async () => {
    h.simctl("terminate", APP);
    const first = notes.ask("Bash", { command: "npm test" });
    await sleep(50);
    const next = atlas.ask("Bash", { command: "git push" });
    publish();
    ring(marks.desk);
    await tapped();
    await opens("Release notes", "npm test");
    first.cancel();
    next.cancel();
    await h.gone("npm test");
  });

  await step("behind the home screen, with something of another computer open", async () => {
    publish();
    await h.do("leave");
    await sleep(1500);
    ring(marks.laptop);
    if (pictures) { await rings(); await sleep(700); h.shot(path.join(pictures, "banner.png")); }
    await tapped();
    await opens("Landing page", "npm publish");
  });

  await step("a locked iPhone says that a session needs somebody, and no more. From there it opens with the request in sight", async () => {
    const a = atlas.ask("Bash", { command: "git push --force" });
    await h.do("lock");
    await sleep(2000);
    ring(marks.desk);
    await sleep(2000);
    // This iPhone shows its lock screen while it sleeps, but takes no touch. The same button wakes it.
    let all = await iOS(() => h.screen());
    if (all.some((e) => e.name === "Swipe up to unlock")) { await h.do("lock"); await sleep(1500); all = await iOS(() => h.screen()); }
    if (pictures) h.shot(path.join(pictures, "locked.png"));
    const it = all.find((e) => e.kind === "button" && e.name.includes(WORDS));
    assert.match(it.name, /^(SLASH-RC, )?now, slash-rc, A session needs your attention\.$/);
    assert.deepEqual(all.map((e) => `${e.name} ${e.value}`).filter((x) => /git push|npm|Fix the retries|Release notes|Landing page|desk|laptop|Claude/i.test(x)), []);
    // iOS opens one from there by a swipe. A tap of this hand only shows a hint of that.
    const y = (it.at[1] + it.at[3] / 2) / all[0].at[3];
    await iOS(() => h.do("swipe", { from: [0.2, y], to: [0.95, y] }));
    await opens("Fix the retries", "git push --force");
    a.cancel();
    await h.gone("git push --force");
  });

  // Whatever the app shows, a tap leads to the landing page. Then back to where it was.
  const leads = async () => {
    await h.do("leave");
    await sleep(1500);
    ring(marks.laptop);
    await tapped();
    await opens("Landing page", "npm publish");
    await h.tap("Back to sessions");
    await h.tap("Fix the retries", { part: true });
    await h.sees("Hi from Fix the retries.");
  };
  const begin = async () => { publish(); if (!(await h.screen()).some((e) => e.name === "Add a picture")) await h.tap("Fix the retries", { part: true }); };

  await step("the photos and a large picture don't stay in front of what a tap leads to", async () => {
    await begin();
    await h.choose();
    await leads();
    await h.choose(0);
    await h.tap("Done");
    await h.tap("Look at the picture", { wait: 15 });
    await h.sees("Close", 5e3, "button");
    await leads();
    await h.tap("Take out", { part: true }); // it still waits in its box
  });

  await step("what the app was asking goes with its session, and nothing is done", async () => {
    await begin();
    await h.menu();
    await h.tap("Stop sharing it at home");
    await h.sees("Stop sharing this session at home?");
    await leads();
    assert.equal((await desk.call("GET", "/local/status")).sessions.length + (await laptop.call("GET", "/local/status")).sessions.length, 3);
    await h.write("Look at the log", { name: "Message Claude" });
    const a = atlas.ask("Bash", { command: "git push" });
    let how = null;
    a.answer.then((x) => { how = x; });
    await h.sees("Run this command?");
    await sleep(1200);
    await h.tap("Deny and send");
    await h.sees("A request came up");
    await leads();
    await h.sees("git push");
    const all = await h.screen();
    assert.ok(!all.some((e) => e.name === "A request came up"));
    assert.ok(all.some((e) => e.kind === "line" && e.value === "Look at the log"));
    assert.equal(how, null);
    a.cancel();
    await h.gone("git push");
  });

  await step("if nothing waits there, it opens what was finished last while the app was away", async () => {
    await h.do("leave");
    await sleep(1500);
    await notes.event("prompt", { at: Date.now() });
    notes.write(user(4, "Draft them"), say(5, "m5", "Here is a first draft."), turn(6));
    await notes.event("stop");
    ring(marks.desk);
    await tapped();
    await until(() => h.do("front"), "the app to come to the front", 15e3);
    await h.sees("Here is a first draft.");
  });

  await step("in front it says nothing of a computer that is connected, except in a test", async () => {
    ring(marks.desk);
    assert.equal(await rings(3e3), false);
    await settings();
    await h.tap("Send a test");
    // Each of the two computers says so: there is no such service.
    for (const name of ["desk", "laptop"]) await h.sees(new RegExp(`^${name} couldn't send it, Your computer couldn't reach your phone's notification service\\.$`), 20e3);
    if (pictures) h.shot(path.join(pictures, "test-failed.png"));
    ring(marks.desk);
    assert.equal(await rings(5e3), true);
    await sleep(700);
    await h.tap("Close");
  });

  await step("in front it shows for a computer that is away. A tap finds nothing there, and what somebody is writing stays", async () => {
    await h.tap("Back to sessions");
    await h.tap("Fix the retries", { part: true });
    await h.sees("Hi from Fix the retries.");
    await laptop.kill();
    await h.write("Use the staging ser", { name: "Message Claude" });
    await sleep(4000);
    ring(marks.laptop);
    await tapped();
    await h.sees("Hi from Fix the retries.");
    await h.write("ver", { name: "Message Claude" });
    assert.match((await h.screen()).find((e) => e.kind === "line")?.value, /^Use the staging server/); // an earlier step has left words there, too
  });

  await step("one with a mark that this phone doesn't know leads to the list", async () => {
    await h.do("leave");
    await sleep(1500);
    ring("AAAAAAAAAAA");
    await tapped();
    await h.sees(/^Release notes/, 15e3, "button");
    assert.ok(!(await h.screen()).some((e) => e.name === "Back to sessions"));
  });

  await step("what still lies in Notification Center goes when the app is opened", async () => {
    const center = () => iOS(async () => {
      let all = [];
      for (let i = 0; i < 4 && (!i || all.some((e) => e.name === "Dock")); i++) { // while something else moves, a swipe does nothing
        await h.do("swipe", { from: [0.3, 0.001], to: [0.3, 0.8] });
        await sleep(1500);
        all = await h.screen();
      }
      await h.do("leave");
      await sleep(1200);
      return all.some((e) => e.name.includes(WORDS));
    });
    await h.do("leave");
    ring(marks.desk);
    await rings();
    await sleep(7000); // until it goes there by itself
    assert.equal(await center(), true);
    await h.do("activate");
    await sleep(1500);
    await h.do("leave");
    await sleep(1500);
    assert.equal(await center(), false);
    await h.do("activate");
  });

  await step("turned off, every computer forgets this phone: one that was away once it is back", async () => {
    await settings();
    await h.sees("laptop gets to know once it's connected.").then(() => assert.fail("it knows"), () => {}); // that it is away now changes nothing: it has its address
    await h.tap("Turn off notifications");
    await h.sees(/^Off\. /);
    await there(desk, 0);
    assert.equal(addresses(laptop).length, 1);
    await laptop.up();
    await until(() => !addresses(laptop).length, "the laptop to hear of it", 60e3);
    await h.tap("Close");
  });

  await step("whoever doesn't allow them is told where they can, and they are on when they come back from there", async () => {
    h.again();
    await h.do("launch");
    await h.sees("All your computers on this phone");
    await pair(desk, /^Fix the retries/);
    await settings();
    await h.tap("Turn on notifications");
    await iOS(() => h.tap("Don’t Allow", { wait: 10 }));
    await h.sees("Blocked. Allow notifications for slash-rc in this iPhone's Settings, then come back.");
    assert.deepEqual(addresses(desk), []);
    await shots("denied");
    try { h.simctl("terminate", "com.apple.Preferences"); } catch { /* it isn't running */ } // or it would stand where it stood last
    await h.tap("Open Settings");
    await sleep(3000);
    // A simulated iPhone doesn't follow the address of an app's notifications and stays on the first page. The rest of the way on foot.
    await iOS(async () => {
      const find = async (name) => (await h.screen()).find((e) => e.kind !== "text" && e.name === name && e.at[1] > 100 && e.at[1] < 720 && e.at[2] > 200);
      const press = async (name, right = 60) => {
        for (let i = 0; i < 12 && !(await find(name)); i++) { await h.do("swipe", { from: [0.4, 0.7], to: [0.4, 0.35] }); await sleep(700); }
        const [x, y, width, height] = (await find(name)).at;
        await h.do("point", { at: [x + width - right, y + height / 2] });
        await sleep(1500);
      };
      if (!(await find("Allow Notifications"))) for (const name of ["Apps", "slash-rc", "Notifications, Off"]) await press(name);
      await press("Allow Notifications", 35);
    }, "com.apple.Preferences");
    await h.do("activate");
    await h.sees(/^On\. /, 15e3);
    await there(desk);
  });
});
