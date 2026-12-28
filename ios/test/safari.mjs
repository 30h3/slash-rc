// The web app in a real Safari, on a simulated iPhone with its keyboard on the screen. A browser on a computer has no such keyboard, and what
// Safari does to a page then changes from one iOS to the next, so this is worth a run before each release. It needs Xcode and a simulated
// iPhone that nothing else uses:
//   SLASH_RC_SIMULATOR=<its id, from: xcrun simctl list> [PICTURES=<folder>] node --test ios/test/safari.mjs
// The app on the Home Screen is a program of its own, and nothing here can put it there: docs/iphone-checklist.md, C2b.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { Daemon, sleep } from "../../test/support/daemon.mjs";
import { conversation, say, turn } from "../../test/support/transcripts.mjs";
import { Hand } from "./hand.mjs";
import { named } from "./world.mjs";

const device = process.env.SLASH_RC_SIMULATOR;
const skip = device ? false : "it needs a simulated iPhone of its own: SLASH_RC_SIMULATOR=<its id>";
const top = (e) => e.at[1], end = (e) => e.at[1] + e.at[3];

test("the web app in Safari, with the keyboard on the screen", { skip }, async (t) => {
  const d = await Daemon.start(named("workbench")), h = await Hand.start(device);
  const s = await d.session("atlas", { title: "Fix the retries", lines: [...conversation(30), say(9000, "last", "The last word."), turn(9001)] }), courier = s.courier();
  const picture = (name) => { if (process.env.PICTURES) h.shot(path.join(process.env.PICTURES, `safari: ${name}.png`)); };
  t.after(async () => { picture("the end"); courier.running = false; h.set("content_size", "large"); await h.close(); await d.stop(); });

  const box = async () => (await h.screen()).findLast((e) => e.kind === "field");
  const write = async () => { const e = await box(); await h.do("point", { at: [e.at[0] + 60, e.at[1] + e.at[3] / 2] }); await sleep(2000); };
  const away = async () => { await h.tap("Done", { kind: "button" }); await sleep(1500); }; // the check mark above the keyboard
  const starts = {}; // where the page begins, upright and sideways, before anything can have moved it
  // The bar is at the top, the box right above the keyboard or at the bottom, and of an open request the first lines show.
  const right = async (why, { keyboard = false, asks = null, bar = true, way = "up" } = {}) => {
    picture(why);
    const all = await h.screen(), page = all.find((e) => /slash-rc$/.test(e.name)), start = (starts[way] ??= top(page)), field = all.findLast((e) => e.kind === "field"), head = all.find((e) => e.name === "banner"), done = all.find((e) => e.kind === "button" && e.name === "Done");
    assert.equal(!!done, keyboard, `${why}: the keyboard`);
    if (bar) assert.ok(head && Math.abs(top(head) - start) < 3, `${why}: the bar is at ${head?.at}, the page begins at ${start}`);
    const room = keyboard ? top(done) - end(field) : end(page) - end(field);
    assert.ok(room >= 0 && room < (keyboard ? 90 : 60), `${why}: there are ${Math.round(room)} points under the box`);
    if (!asks) return;
    const [first, last] = asks.map((name) => all.find((e) => e.kind === "text" && e.name === name));
    assert.ok(first && last && top(first) >= (bar ? end(head) : start) - 4 && end(last) <= top(field), `${why}: the request is at ${first?.at} to ${last?.at}, the box at ${field.at}`);
    assert.ok(!all.some((e) => e.kind === "button" && e.name === "Latest"), `${why}: the conversation has left its end`);
  };
  const EDIT = { file_path: "/work/atlas/retry.js", old_string: "a = 1\nb = 2", new_string: "a = 1\nb = 3\nc = 4\nd = 5" }, asks = ["Make this change?", "/work/atlas/retry.js"];

  await h.do("app", { id: "com.apple.mobilesafari" });
  await h.do("launch");
  await h.do("turn", { to: "up" });
  h.set("content_size", "large");
  const { pairUrl } = await d.call("POST", "/local/pair", {});
  h.simctl("openurl", pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${d.port}`));
  await h.sees("Use it in Safari instead", 60e3, "button");
  await h.tap("Use it in Safari instead");
  await h.sees("Fix the retries", 30e3, "text");
  await h.tap("Fix the retries", { kind: "text" });
  await h.sees("The last word.", 15e3);
  await right("a session");

  await write();
  await right("the keyboard is up", { keyboard: true });

  // Words begun before a request came up aren't about it, whatever the keyboard makes of them: of "Teh" and a space iOS makes "The ".
  for (const key of ["T", "e", "h"]) await h.tap(key, { kind: "key" });
  let a = s.ask("Bash", { command: "npm run deploy" });
  await h.sees("Run this command?");
  await sleep(1200);
  await h.tap("space", { kind: "key" });
  await sleep(500);
  assert.match((await box()).value, /^The/, "the keyboard corrects what was typed");
  await h.tap("Deny and send", { kind: "button" });
  await h.sees("A request came up");
  assert.equal(await Promise.race([a.answer, sleep(500).then(() => "open")]), "open");
  await h.tap("Cancel", { kind: "button" });
  await sleep(1500);
  await h.do("clear", { name: "Claude", part: true, kind: "field" });
  a.cancel();
  await h.gone("Run this command?");

  a = s.ask("Edit", EDIT);
  await h.sees(asks[0]);
  await sleep(1200);
  await right("a request comes", { keyboard: true, asks });
  await h.write("Four is enough", { name: "Tell Claude", kind: "field" });
  await right("with words to it", { keyboard: true, asks });
  await h.do("swipe", { from: [0.5, 0.3], to: [0.5, 0.2] });
  await h.do("swipe", { from: [0.5, 0.2], to: [0.5, 0.35] });
  await sleep(1200);
  await right("dragged up and down", { keyboard: true, asks });
  await away();
  await right("the keyboard is gone", { asks });
  await h.do("swipe", { from: [0.5, 0.75], to: [0.5, 0.5] });
  await sleep(1000);
  await right("dragged without it");
  await write();
  await right("the keyboard is up again", { keyboard: true });
  await away();

  await h.do("turn", { to: "side" });
  await sleep(2000);
  await right("sideways", { way: "side", asks: [asks[0], asks[0]] });
  await write(); // which leaves next to nothing of the page
  await h.do("turn", { to: "up" });
  await sleep(2500);
  await h.tap("Done", { kind: "button", wait: 1 }).catch(() => h.do("point", { at: [200, 200] })); // turned, the bar with that button can be gone
  await sleep(1500);
  await right("upright again");
  a.cancel();
  await h.gone(asks[0]);

  h.set("content_size", "accessibility-extra-extra-extra-large");
  await h.do("launch"); // once more: a page keeps the letters it was opened with
  await h.sees("The last word.", 30e3);
  a = s.ask("Edit", EDIT);
  await h.sees(asks[0]);
  await write();
  await right("the largest letters", { keyboard: true, bar: false, asks: [asks[0], asks[0]] });
  await away();
  await right("the largest letters without it");
  a.cancel();
});
