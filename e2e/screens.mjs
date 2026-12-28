#!/usr/bin/env node
// Takes the README's pictures (docs/screens/) from the real app, with a made-up conversation, computer and addresses.
//
//   node e2e/screens.mjs
import "../test/support/home.mjs";
import fs from "node:fs";
import path from "node:path";
import { ensureHome } from "../lib/paths.mjs";
import { fromInbox, result, say, turn, use, user } from "../test/support/transcripts.mjs";
import { sleep } from "../test/support/daemon.mjs";

process.env.E2E_BROWSER ||= "webkit"; // the iPhone's engine
const { ROOT, World, card, openPage, openSession } = await import("./support.mjs");
const OUT = path.join(ROOT, "docs", "screens"), CWD = "/home/dev/atlas", DAY = { timezoneId: "UTC", colorScheme: "light" }, PHONE = { width: 393, height: 736, scale: 3, ...DAY };
const shot = async (page, name) => { await sleep(400); await page.screenshot({ path: path.join(OUT, `${name}.png`) }); console.log(`docs/screens/${name}.png`); };
const ASKED = "Run the tests, and push if they pass.";
const CALL = { command: "npm test && git push", description: "Run the tests, then push" };
const START = [
  user(1, "Does checkout work now?"), say(4, "m1", "Yes. I tried it from cart to receipt, with both payment methods."), turn(5, 21000),
  user(30, "What’s left before we can release?"), say(33, "m2", "Two things:\n\n- retries hammer the API when it’s down\n- the changelog needs an entry"), turn(34, 14000),
  user(60, "Fix the retries first."), use(63, "m3", "t1", "Edit", { file_path: `${CWD}/src/retry.js`, old_string: "a", new_string: "b" }), result(64, "t1", "Added 9 lines, removed 2 lines"),
  say(66, "m4", "Done. `retry.js` now waits longer after each failed try, up to 30 seconds."), turn(67, 48000),
];

async function story(w, page) {
  const s = await w.session("atlas", { title: "Retries and changelog", cwd: CWD, lines: START });
  const c = s.courier();
  await openSession(page, s.sid);
  await page.fill("#input", ASKED);
  await page.click("#send:not([disabled])");
  await page.waitForSelector(`text=${ASKED}`);
  s.write(fromInbox(90, `[phone ${s.nonce}] ${ASKED}`), say(92, "m5", "I’ll run the tests, then push."), use(93, "m6", "t2", "Bash", CALL));
  await s.event("prompt");
  await page.waitForSelector("text=I’ll run the tests, then push.");
  return { s, c };
}

const w = await World.start();
try {
  const p = await w.phone("homescreen", PHONE);
  const { s, c } = await story(w, p);
  const h = s.ask("Bash", CALL, { cwd: CWD, permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test *" }], behavior: "allow", destination: "localSettings" }] });
  await card(p);
  await shot(p, "permission");
  await p.locator('[data-d="allow"]').click();
  await h.answer;
  s.write(result(96, "t2", "Tests  12 passed (12)\nTo github.com:dev/atlas.git\n   3f1c2ab..9d04e77  retry-backoff -> retry-backoff"), say(98, "m7", "All 12 tests pass, and the branch is pushed."), turn(99, 36000));
  await s.event("stop");
  await p.waitForSelector("text=All 12 tests pass");
  await p.waitForSelector(".ask", { state: "detached", timeout: 30e3 }); // the answered card stays for a moment
  await shot(p, "session");
  const wide = await w.phone("computer", { width: 1280, height: 800, scale: 2, ...DAY });
  await openSession(wide, s.sid);
  await wide.waitForSelector("text=All 12 tests pass");
  await shot(wide, "desktop");
  s.write(user(120, "Now the changelog."), say(122, "m8", "I’ll group the entries. One thing first."));
  s.ask("AskUserQuestion", { questions: [{ question: "Which version should this be?", header: "Version", options: [{ label: "2.4.1", description: "Only fixes since the last one." }, { label: "2.5.0", description: "The new retry settings count as a feature." }] }] }, { cwd: CWD });
  await card(p);
  await p.locator(".opt").first().click();
  await shot(p, "question");
  c.running = false;

  // The pages on the computer, with an address and a key that belong to nobody.
  ensureHome();
  process.env.TZ = "UTC";
  const { PairPage } = await import("../lib/pairpage.mjs");
  const page = new PairPage("pair.html"), at = (Math.ceil(Date.now() / 864e5) * 1440 + 552) * 6e4; // still valid: the next day at 9:12
  const { page: file } = page.write({
    url: "http://192.0.2.20:9480/#p=c2FtcGxlLXBhaXI.c2FtcGxlLWtleS1vZi1ub2JvZHktYXQtYWxs", expires: at, title: "Pair your phone · slash-rc",
    how: "Use its camera, on the same Wi-Fi as this computer. On an iPhone, add slash-rc to your Home Screen when it asks, then open it from there.",
    after: "It holds the key that encrypts everything between this computer and your phone, so don’t share it.",
  });
  const kept = `${file}.html`;
  fs.copyFileSync(file, kept);
  const pc = await openPage(w.browser, "computer", { width: 1100, height: 700, scale: 2, ...DAY });
  await pc.goto(`file://${kept}`);
  await shot(pc, "pair-page");
} finally {
  await w.stop();
}
process.exit(0);
