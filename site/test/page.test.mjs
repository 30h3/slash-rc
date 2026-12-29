// The built page in Chromium and WebKit, all three release states, in parallel.
//
// Every page opened here is watched from start to finish: a console message, a script error, a security policy violation
// or a request to another origin fails the test it happened in. The clipboard and the share sheet are stand-ins, so the
// tests never touch the clipboard of the computer they run on.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import axe from "axe-core";
import { chromium, webkit } from "playwright";
import { adapters } from "../../lib/adapters.mjs";
import { chatIds } from "../../lib/chat/words.mjs";
import { build, STATES } from "../build.mjs";
import { serve } from "../tools/serve.mjs";

const ORIGIN = "https://slash-rc.example.invalid";
const WIDTHS = [320, 375, 390, 768, 926, 1024, 1280, 1440];
const WALK = ["scan", "cancel", "restart", "scan", "type", "close", "open", "unpair", "restart"]; // the walkthrough's buttons, through every step
// What can be chosen, and what is typed in each tool.
const CHATS = chatIds();
const CHOICES = [...["claude", ...adapters()].map((id) => [id, id === "codex" ? "$slash-rc" : "/slash-rc"]), ...["phone", ...CHATS].map((id) => [id, "place"])];
const COMMANDS = "claude plugin marketplace add 30h3/slash-rc\nclaude plugin install slash-rc@slash-rc";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-site-page-"));
const sites = {};

before(async () => {
  for (const state of STATES) {
    build({ state, origin: ORIGIN, app: "https://app.example.invalid", account: "https://account.example.invalid", contact: "hello@example.invalid", out: path.join(dir, state) });
    sites[state] = await serve(path.join(dir, state));
  }
});
after(async () => {
  await Promise.all(Object.values(sites).map((s) => s.close()));
  fs.rmSync(dir, { recursive: true, force: true });
});

// Runs in the page before its own script: records policy violations, stands in for the clipboard and the share sheet, and
// adds the measuring tools the tests share.
function stage({ clipboard, share }) {
  window.seen = { violations: [], copied: [], shared: [], refuses: clipboard === "refuses" };
  addEventListener("securitypolicyviolation", (e) => window.seen.violations.push(`${e.effectiveDirective} ${e.blockedURI}`));
  const writeText = async (text) => {
    if (window.seen.refuses) throw new DOMException("denied", "NotAllowedError");
    window.seen.copied.push(text);
  };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard === "missing" ? undefined : { writeText } });
  Object.defineProperty(navigator, "share", { configurable: true, value: share === "missing" ? undefined : async (data) => {
    window.seen.shared.push(data);
    if (share === "closed") throw new DOMException("closed", "AbortError");
    if (share === "broken") throw new DOMException("no", "NotAllowedError");
  } });

  const rgba = (c) => { const m = c.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  // The slanted grounds are painted by an element's ::before.
  const paint = (el) => (el.matches(".computer, .pc, .relay") && getComputedStyle(el, "::before").content !== "none" ? [getComputedStyle(el, "::before").backgroundColor] : []).concat(getComputedStyle(el).backgroundColor).map(rgba);
  const behind = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) { for (const c of paint(e)) { if (c[3]) layers.push(c); if (c[3] === 1) return layers.reverse().reduce((below, x) => over(x, below), [255, 255, 255, 1]); } } return layers.reverse().reduce((below, x) => over(x, below), [255, 255, 255, 1]); };
  const contrast = (color, el) => { const bg = behind(el), fg = over(rgba(color), bg), [hi, lo] = [light(fg.slice(0, 3)), light(bg.slice(0, 3))].sort((a, b) => b - a); return (hi + 0.05) / (lo + 0.05); };
  // The part of an element that isn't cut off by something around it.
  const visible = (el, r = el.getBoundingClientRect()) => {
    let { left, right, top, bottom } = r;
    for (let e = el.parentElement; e; e = e.parentElement) {
      const s = getComputedStyle(e), b = e.getBoundingClientRect();
      if (s.overflowX !== "visible") { left = Math.max(left, b.left); right = Math.min(right, b.right); }
      if (s.overflowY !== "visible") { top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); }
    }
    return right - left > 1 && bottom - top > 1 ? { left, right, top, bottom } : null;
  };
  window.measure = { contrast, visible };
}

for (const [name, engine] of Object.entries({ chromium, webkit })) {
  describe(name, { concurrency: 5 }, () => {
    let browser;
    before(async () => { browser = await engine.launch(); });
    after(() => browser?.close());

    // Opens a page, hands it to `use`, and then checks what it did behind the scenes.
    async function visit(state, options, use) {
      const { at = "/", width = 1280, height = 900, clipboard = "works", share = "missing", status = 200, expect = [], clock = false, ...context } = options;
      const ctx = await browser.newContext({ viewport: { width, height }, ...context });
      ctx.setDefaultTimeout(6000);
      try {
        const page = await ctx.newPage(), trouble = [], requests = [];
        page.on("console", (m) => trouble.push(`${m.type()}: ${m.text()}`));
        page.on("pageerror", (e) => trouble.push(`script error: ${e.message}`));
        page.on("requestfailed", (r) => trouble.push(`failed: ${r.url()}`));
        page.on("request", (r) => requests.push(r.url()));
        const scripts = context.javaScriptEnabled !== false;
        if (scripts) await page.addInitScript(stage, { clipboard, share });
        if (clock) await page.clock.install(); // before the page's own script, so that none of its timers escapes
        const answer = await page.goto(sites[state].url + at);
        assert.equal(answer.status(), status);
        assert.match(answer.headers()["content-security-policy"], /^default-src 'none'/);
        if (scripts) await page.evaluate(() => document.fonts.ready);
        await use(page, { requests });
        if (scripts) trouble.push(...await page.evaluate(() => window.seen.violations));
        const known = [...expect, ...(status === 404 ? [/status of 404/] : []), /^warning: This document is not cross-origin isolated/]; // the last: Safari's remark on a page that isn't meant to be
        assert.deepEqual(trouble.filter((t) => !known.some((re) => re.test(t))), []);
        assert.deepEqual(requests.filter((u) => !u.startsWith(`${sites[state].url}/`)), [], "a request left the site");
      } finally {
        await ctx.close();
      }
    }
    const text = (page, id) => page.locator(`#${id}`).textContent();
    const boxes = (page, ...selectors) => page.evaluate((list) => list.map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [s, r.x, r.y + scrollY, r.width, r.height].map((v) => (typeof v === "number" ? Math.round(v * 2) / 2 : v)).join(" "); }), selectors);
    const focused = (page) => page.evaluate(() => document.activeElement.id);
    // The text of an element that can be seen, without what belongs to another choice.
    const seen = (page, selector) => page.locator(selector).evaluate((el) => {
      const of = (node) => [...node.childNodes].map((n) => (n.nodeType === 3 ? n.data : n.getClientRects().length ? of(n) : "")).join("");
      return of(el).trim();
    });

    // What both devices show, oldest first, and what can be pressed.
    const both = (page) => page.evaluate(() => {
      const words = (list) => [...list].filter((n) => !n.hidden).map((n) => (n.matches("details:not([open])") ? n.firstElementChild : n).textContent.trim()), of = (id) => document.getElementById(id);
      return {
        computer: words(of("log").children), phone: words(of("thread").children), state: of("state").textContent, hint: of("hint").textContent, draft: of("draft").textContent,
        asks: [!of("ask").hidden, !of("dialog").hidden], buttons: [...document.querySelectorAll("#demo button")].filter((b) => b.getClientRects().length && !b.disabled).map((b) => b.getAttribute("aria-label") || b.textContent.trim()),
      };
    });
    const PROMPT = "Run the tests, and push if they pass.";

    it("the demo: a prompt from the phone reaches the computer, which asks before it runs anything", async () => {
      await visit("off", { clock: true }, async (page) => {
        const start = await both(page);
        assert.deepEqual([start.state, start.hint, start.draft, start.asks, start.buttons], ["Ready", "Try it: press send.", PROMPT, [false, false], ["Send"]]);
        for (const line of start.computer) if (!line.startsWith("Update")) assert.ok(start.phone.some((l) => l.startsWith(line)), `the phone shows the same session: ${line}`);
        assert.ok(start.phone.includes("Edit retry.js"), "a step is one line");
        await page.locator(".step summary").click();
        assert.ok((await both(page)).phone.includes("Edit retry.jsEditretry.jsAdded 9 lines, removed 2 lines"), "and opens");
        await page.locator(".step summary").click();
        await page.clock.runFor(600_000);
        assert.deepEqual(await both(page), start, "nothing happens on its own");

        await page.click("#send");
        let now = await both(page);
        assert.deepEqual([now.computer.at(-1), now.phone.slice(-2)], [`[phone] ${PROMPT}`, [`${PROMPT}from a phone · 12:52`, "1s · Thinking…"]]);
        assert.deepEqual([now.state, now.hint, now.buttons], ["Working", "Your computer has it.", ["Stop"]]);
        await page.clock.runFor(700);
        assert.deepEqual((await both(page)).phone.slice(-3), ["I’ll run the tests, then push.", "Run the tests, then push", "2s · Working…"], "it says what it is at");
        await page.clock.runFor(1000);
        now = await both(page);
        assert.deepEqual([now.state, now.asks, now.buttons], ["Needs you", [true, true], ["Deny", "Allow once", "Tell Claude what to do instead"]]);
        assert.deepEqual([now.computer.at(-1), now.phone.at(-1)], ["Running the tests, then pushing$ npm test && git push", "Run the tests, then push"]);
        assert.match(await text(page, "ask"), /Run this command\?\s*npm test && git push\s*Claude says Run the tests, then push\s*Bash in atlas, ~\/code\/atlas\s*Connected to your computer\./);
        await page.clock.runFor(600_000);
        assert.deepEqual(await both(page), now, "it waits for an answer");

        await page.click("#allow");
        now = await both(page);
        assert.deepEqual([now.state, now.phone.at(-1), now.buttons], ["Working", "5s · Working…", ["Stop"]]);
        await page.clock.runFor(1200);
        now = await both(page);
        assert.deepEqual(now.computer.slice(-3), ["Allowed from your phone", "12 tests passed. Pushed to retry-backoff.", "All 12 tests pass, and the branch is pushed."]);
        assert.deepEqual(now.phone.slice(-3), ["Run the tests, then push", "All 12 tests pass, and the branch is pushed.", "Done · 9s"]);
        assert.deepEqual([now.state, now.hint, now.draft, now.asks, now.buttons], ["Ready", "Pushed. And you never sat down.", "Message Claude", [false, false], ["Start over"]]);
        await page.evaluate(() => { for (const id of ["deny", "allow", "stop", "send"]) document.getElementById(id).click(); });
        await page.clock.runFor(5000);
        assert.deepEqual(await both(page), now, "a late second answer changes nothing");
        await page.locator(".step summary").last().click();
        assert.equal((await both(page)).phone.at(-3), "Run the tests, then pushBashnpm test && git push12 tests passed. Pushed to retry-backoff.", "the step says what ran, and what came out");

        await page.click("#again");
        assert.deepEqual(await both(page), start);
        assert.deepEqual(await page.evaluate(() => [window.seen.copied, window.seen.shared]), [[], []]);
      });
    });

    it("the demo by keyboard: deny, stop and start over, and the focus is never lost", async () => {
      await visit("off", { clock: true }, async (page) => {
        await page.locator("#send").focus();
        await page.keyboard.press("Enter");
        assert.equal(await focused(page), "stop");
        await page.clock.runFor(1700);
        assert.equal(await focused(page), "deny"); // the safe answer comes first
        await page.keyboard.press("Enter");
        assert.equal(await focused(page), "again");
        await page.clock.runFor(400);
        let now = await both(page);
        assert.deepEqual([now.computer.at(-1), now.phone.slice(-2), now.state, now.hint, now.draft], ["Denied from your phone", ["Denied on iPhone · Run the tests, then push", "Stopped"], "Ready", "Nothing ran. Claude waits for your next prompt.", "What should Claude do instead?"]);
        assert.doesNotMatch(JSON.stringify(now), /passed|Pushed/);

        await page.keyboard.press("Space");
        assert.equal(await focused(page), "send");
        await page.keyboard.press("Enter");
        await page.clock.runFor(650);
        await page.keyboard.press("Enter"); // Send has only just become Stop: whoever presses twice stops nothing
        assert.equal((await both(page)).state, "Working");
        await page.clock.runFor(100);
        await page.keyboard.press("Enter"); // Stop, while it works
        now = await both(page);
        assert.deepEqual([now.computer.at(-1), now.phone.slice(-2), now.state, now.hint, now.buttons], ["Stopped from your phone", ["Stopped on iPhone · Run the tests, then push", "Stopped"], "Ready", "Stopped. The session stays open.", ["Start over"]]);
        await page.clock.runFor(10_000);
        assert.deepEqual(await both(page), now, "nothing arrives late");

        await page.click("#again");
        await page.dblclick("#send"); // the second click is on Stop, which stands in the same place, and does nothing
        assert.equal((await both(page)).state, "Working");
        await page.clock.runFor(1700);
        await page.click("#allow");
        await page.clock.runFor(800);
        await page.click("#stop"); // after an answer, too
        now = await both(page);
        assert.deepEqual([now.computer.at(-1), now.phone.at(-1), now.state, now.buttons], ["Stopped from your phone", "Stopped", "Ready", ["Start over"]]);
        assert.equal(await page.locator("#hint").getAttribute("role"), "status");
      });
    });

    it("the demo: words written while it asks are a no, and the next prompt", async () => {
      await visit("off", { clock: true }, async (page) => {
        await page.locator("#send").focus();
        await page.keyboard.press("Enter");
        await page.clock.runFor(1700);
        const asked = await both(page);
        await page.locator("#instead").focus();
        await page.keyboard.press("Enter");
        assert.equal(await focused(page), "send");
        let now = await both(page);
        assert.deepEqual([now.state, now.asks, now.draft, now.buttons], ["Needs you", [true, true], "Show me the change first.", ["Deny", "Allow once", "Send"]]);
        assert.deepEqual([now.computer, now.phone], [asked.computer, asked.phone], "nothing is sent yet");
        assert.equal(await page.locator("#means").innerText(), "Sending this denies the request and tells Claude this.");

        await page.keyboard.press("Enter");
        assert.equal(await focused(page), "stop");
        now = await both(page);
        assert.deepEqual([now.computer.slice(-2), now.phone.slice(-4), now.state, now.asks], [["Denied from your phone", "[phone] Show me the change first."], ["Denied on iPhone · Run the tests, then push", "Stopped", "Show me the change first.from a phone · 12:52", "1s · Thinking…"], "Working", [false, false]]);
        await page.clock.runFor(900);
        assert.equal(await focused(page), "again");
        now = await both(page);
        assert.equal(now.computer.at(-1), now.phone.at(-2));
        assert.match(now.computer.at(-1), /^9 lines added, 2 removed\./); // what the edit above says as well
        assert.deepEqual([now.state, now.hint, now.buttons], ["Ready", "It didn’t push. It did what you asked.", ["Start over"]]);
        assert.doesNotMatch(JSON.stringify(now), /passed|Pushed/);
        await page.clock.runFor(10_000);
        assert.deepEqual(await both(page), now, "nothing arrives late");
      });
    });

    it("nothing around them moves while you use the demo or the Cloud walkthrough", async () => {
      await visit("preview", { reducedMotion: "reduce" }, async (page) => {
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          const demo = () => boxes(page, ".computer", ".slash", ".handset", "#install", "#chat");
          const start = await demo();
          for (const id of ["send", "allow", "again", "send", "deny", "again", "send", "instead", "send", "again"]) {
            await page.click(`#${id}`);
            assert.deepEqual(await demo(), start, `${width}px, after ${id}`);
          }
          const walk = () => boxes(page, ".pair", ".side.pc", ".side.ph", "#walk", "#privacy");
          const first = await walk();
          for (const id of WALK) {
            await page.click(`#walk-${id}`);
            assert.deepEqual(await walk(), first, `${width}px, walkthrough "${await text(page, "walk-title")}"`);
          }
        }
      });
    });

    it("the Cloud walkthrough follows the real pairing order, on the right device, and says it is a simulation", async () => {
      await visit("preview", {}, async (page, { requests }) => {
        const loaded = requests.length;
        const steps = [
          ["scan", "Type the phone’s number", 2, "/slash-rc confirm", "Type this number on your computer.", "type"],
          ["cancel", "Nothing was paired", 2, "/slash-rc confirm", "Not paired.", "restart"],
          ["restart", "Scan a one-time code", 1, "/slash-rc cloud", "Point the camera at the code.", "scan"],
          ["scan", "Type the phone’s number", 2, "/slash-rc confirm", "Type this number on your computer.", "type"],
          ["type", "The same session, on any network", 3, `[phone] ${PROMPT}`, "All 12 tests pass, and the branch is pushed.", "close"],
          ["close", "Your session keeps going", 3, `[phone] ${PROMPT}`, "App closed.", "open"],
          ["open", "Right where you left off", 3, `[phone] ${PROMPT}`, "All 12 tests pass, and the branch is pushed.", "unpair"],
          ["unpair", "That phone is cut off", 3, "/slash-rc cloud", "This phone was unpaired on the computer.", "restart"],
          ["restart", "Scan a one-time code", 1, "/slash-rc cloud", "Point the camera at the code.", "scan"],
        ];
        for (const [button, title, n, computer, phone, next] of steps) {
          await page.locator(`#walk-${button}`).focus();
          await page.keyboard.press("Enter");
          assert.deepEqual([await text(page, "walk-title"), await text(page, "walk-step"), await text(page, "walk-typed"), await text(page, "walk-ph"), await focused(page)], [title, `Simulation, step ${n} of 3`, computer, phone, `walk-${next}`]);
          assert.equal(await page.locator(".digits").isVisible(), title === "Type the phone’s number");
          assert.equal(await page.locator(".relay p").isVisible(), /same session|left off/.test(title), "what the relay sees");
          assert.ok(await page.getByText("Simulation only. Nothing connects or is sent.").isVisible());
        }
        const on = (side) => page.locator(`.${side} button`).evaluateAll((all) => all.map((b) => b.id.slice(5)).sort());
        assert.deepEqual([await on("pc"), await on("ph")], [["cancel", "restart", "type", "unpair"], ["close", "open", "scan"]]);
        assert.equal(requests.length, loaded, "the walkthrough made a request");
      });
    });

    it("the two choices: the steps, the commands and the slash follow them, by pointer and by keyboard", async () => {
      const slash = (page) => page.evaluate(() => { // how far the ends of the slash are from the two rows it connects
        const row = (name) => document.querySelector(`[name=${name}]:checked`).parentElement.getBoundingClientRect(), band = document.querySelector(".band"), at = band.getBoundingClientRect();
        const points = getComputedStyle(band).clipPath.match(/polygon\((.*)\)/)[1].split(",").map((p) => p.trim().split(" ").map(parseFloat)); // left top, right top, right bottom, left bottom
        const [from, to] = [row("tool"), row("place")];
        return [at.left - from.right, at.top + points[0][1] - from.top, at.top + points[3][1] - from.bottom, at.right - to.left, at.top + points[1][1] - to.top, at.top + points[2][1] - to.bottom].map((v) => Math.round(Math.abs(v)));
      });
      await Promise.all([1280, 820, 390].map((width) => visit("beta", { width, reducedMotion: "reduce" }, async (page) => {
        for (const [tool, command] of CHOICES.filter(([, kind]) => kind !== "place")) {
          for (const place of ["phone", ...CHATS]) {
            for (const value of [tool, place]) await page.locator(`[value=${value}]`).check({ force: true });
            const where = `${width}px, ${tool} and ${place}`, own = place === "phone" ? "skill" : "chat-skill", typed = place === "phone" ? command : `${command} ${place}`;
            assert.ok((await slash(page)).every((off) => off <= 1), `${where}: the slash ends at the chosen rows: ${await slash(page)}`);
            assert.deepEqual(await page.locator(".steps").first().locator("li:visible h3").evaluateAll((all) => all.map((h) => h.innerText.replace(/^\d\s*/, ""))), [`Add it to ${await seen(page, "label:has([name=tool]:checked)")}`, ...(place === "phone" ? ["Turn it on", "Scan the code"] : ["Make your bot", "Type it again"])], where);
            await page.locator(`[data-copy="${own}"]`).click();
            assert.equal(await page.evaluate(() => window.seen.copied.at(-1)), typed, where);
            await page.locator('[data-copy="shell"]').click();
            assert.equal(await page.evaluate(() => window.seen.copied.at(-1)), await seen(page, "#shell"), where);
            assert.match(await seen(page, "#shell"), new RegExp(`^(${tool} .*slash-rc(@v[\\d.]+)?|git clone .*install ${tool})$`, "s"), where);
          }
        }
      })));
      await visit("off", {}, async (page) => {
        await page.locator("[value=claude]").focus();
        await page.keyboard.press("ArrowDown");
        assert.equal(await page.evaluate(() => document.querySelector("[name=tool]:checked").value), "codex");
        assert.equal(await text(page, "picked"), "The steps below are for Codex and your phone.");
        await page.locator("[value=phone]").focus();
        await page.keyboard.press("ArrowDown");
        assert.equal(await text(page, "picked"), "The steps below are for Codex and Slack.");
        assert.equal(await seen(page, "#chat-skill"), "$slash-rc slack");
      });
    });

    it("the chat example: allow, deny and start over, the focus is never lost, and nothing around it moves", async () => {
      const now = (page) => page.evaluate(() => ({ state: document.getElementById("room-state").textContent, shown: [...document.querySelectorAll("#room-talk > :not(.reply)")].filter((el) => el.getClientRects().length).map((el) => el.innerText.replace(/\s+/g, " ").trim()), focus: document.activeElement.id }));
      const asked = "You Run the tests, and push if they pass.", card = "slash-rc Run this command? npm test && git push";
      await visit("off", {}, async (page) => {
        const open = { state: "Needs you", shown: [asked, `${card} Claude says: Run the tests, then push Bash in atlas, ~/code/atlas Deny Allow once`], focus: "room-deny" };
        await page.locator("#room-deny").focus();
        assert.deepEqual(await now(page), open);
        for (const [key, how, says] of [["room-allow", "Allowed", "12 tests passed. Pushed to retry-backoff."], ["room-deny", "Denied", "Stopped. Write what Claude should do instead."]]) {
          const before = await boxes(page, "#chat", "#room-talk", "#privacy");
          await page.locator(`#${key}`).focus();
          await page.keyboard.press("Enter");
          assert.deepEqual(await now(page), { state: "Working", shown: [asked, `${card} ${how}`], focus: "room-again" });
          await page.locator("#room-says").filter({ hasText: says }).waitFor({ state: "visible" });
          assert.deepEqual(await now(page), { state: "Ready", shown: [asked, `${card} ${how}`, `slash-rc ${says}`], focus: "room-again" });
          assert.deepEqual(await boxes(page, "#chat", "#room-talk", "#privacy"), before);
          await page.keyboard.press("Enter");
          assert.deepEqual(await now(page), open);
        }
        // Starting over before it is finished: the end of the last round must not turn up in this one.
        await page.click("#room-allow");
        await page.click("#room-again");
        await page.waitForTimeout(1200);
        assert.equal((await now(page)).state, "Needs you");
      });
      for (const width of WIDTHS) {
        await visit("off", { width, reducedMotion: "reduce" }, async (page) => {
          const before = await boxes(page, "#room-talk", "#privacy");
          for (const id of ["room-allow", "room-again", "room-deny"]) {
            await page.click(`#${id}`);
            assert.deepEqual(await boxes(page, "#room-talk", "#privacy"), before, `${width}px, after ${id}`);
          }
        });
      }
    });

    it("copy buttons copy exactly, say so, and settle again", async () => {
      await visit("beta", { clock: true }, async (page) => {
        const expected = [["shell", COMMANDS], ["skill", "/slash-rc"], ["cloud-command", "/slash-rc cloud"]], said = "Copied.";
        assert.equal(await page.locator("[data-copy]:visible").count(), expected.length);
        for (const [id, copied] of expected) {
          const button = page.locator(`[data-copy="${id}"]`), note = page.locator(`#${id}-note`);
          await button.click();
          await note.filter({ hasText: said }).waitFor();
          assert.equal(await note.getAttribute("role"), "status");
          assert.equal(await page.evaluate(() => window.seen.copied.at(-1)), copied);
          assert.equal(await button.locator("use").getAttribute("href"), "#i-tick");
          await page.clock.fastForward(1500);
          await button.click(); // again, before the first message is gone
          await page.clock.fastForward(1500);
          assert.equal(await note.textContent(), said);
          await page.clock.fastForward(1500);
          assert.equal(await note.textContent(), "");
          assert.equal(await button.locator("use").getAttribute("href"), "#i-copy");
        }
      });
    });

    it("when copying fails, the exact text is selected and the page says what to do", async () => {
      for (const [clipboard, width] of [["refuses", 1280], ["missing", 390], ["refuses", 320]]) {
        await visit("beta", { clipboard, width }, async (page) => {
          for (const [id, copied] of [["shell", COMMANDS], ["cloud-command", "/slash-rc cloud"]]) {
            await page.locator(`[data-copy="${id}"]`).click();
            await page.locator(`#${id}-note`).filter({ hasText: "Couldn’t copy. The text is selected" }).waitFor();
            // The phone layout wraps the commands; what gets copied by hand still has to be the two exact lines.
            assert.equal((await page.evaluate(() => getSelection().toString())).trim(), copied, `${width}px`);
          }
        });
      }
    });

    it("a failure right after a success takes the check mark back", async () => {
      await visit("off", {}, async (page) => {
        const button = page.locator("[data-copy=skill]"), note = page.locator("#skill-note"), icon = () => button.locator("use").getAttribute("href");
        await button.click();
        await note.filter({ hasText: "Copied." }).waitFor();
        await page.evaluate(() => { window.seen.refuses = true; });
        await button.click();
        await note.filter({ hasText: "Couldn’t copy." }).waitFor();
        assert.deepEqual([await icon(), await button.getAttribute("class")], ["#i-copy", "copy"]);
        await page.waitForTimeout(2600); // the first message's clean-up must not take this one away
        assert.match(await note.textContent(), /^Couldn’t copy\./);
      });
    });

    it("sharing sends the page's own address, never this visit's", async () => {
      const at = "/?utm_source=x&key=SECRET#pair=SECRET", url = `${ORIGIN}/#install`;
      const label = (page) => text(page, "share-label");
      await visit("off", { at, share: "works", width: 390 }, async (page) => {
        assert.equal(await label(page), "Share install link");
        assert.ok(await page.getByText("installs on your computer, so send the link there").isVisible());
        await page.click("#share");
        assert.deepEqual(await page.evaluate(() => [window.seen.copied, window.seen.shared]), [[], [{ title: "Install slash-rc", url }]]);
        assert.equal(await text(page, "share-note"), "");
      });
      await visit("off", { at, share: "closed", width: 390 }, async (page) => {
        await page.click("#share");
        assert.deepEqual(await page.evaluate(() => window.seen.copied), []); // closing the sheet isn't an error
        assert.equal(await text(page, "share-note"), "");
      });
      for (const share of ["broken", "missing"]) {
        await visit("off", { at, share, width: 390 }, async (page) => {
          if (share === "missing") assert.equal(await label(page), "Copy install link");
          await page.click("#share");
          await page.locator("#share-note").filter({ hasText: "Install link copied." }).waitFor();
          assert.deepEqual(await page.evaluate(() => window.seen.copied), [url]);
        });
      }
      await visit("off", { at, clipboard: "refuses", width: 390 }, async (page) => {
        await page.click("#share");
        await page.locator("#share-note").filter({ hasText: url }).waitFor(); // at least it can be read and typed
      });
      await visit("off", {}, async (page) => assert.equal(await page.locator("#share").isVisible(), false, "a computer needs no link to itself"));
    });

    it("without JavaScript the page still explains and installs, and shows no dead control", async () => {
      for (const [state, width] of [["preview", 1280], ["preview", 390], ["beta", 390], ["off", 1280]]) {
        await visit(state, { javaScriptEnabled: false, width }, async (page) => {
          for (const button of await page.locator("button").all()) assert.equal(await button.isVisible(), false);
          for (const shown of ["Fix the retries first.", PROMPT, "Interactive demo. Nothing runs.", "Add it to", "12 tests passed. Pushed to retry-backoff.", "What stays local?"]) assert.ok(await page.getByText(shown).last().isVisible(), `${state} ${width}px: ${shown}`);
          assert.ok(await page.locator(".demo noscript p").isVisible());
          assert.equal(await page.locator(".demo noscript p").textContent(), "The same session, in both places. Turn on JavaScript to try it here.");
          assert.equal(await seen(page, "#shell"), COMMANDS);
          await page.locator("[name=tool][value=codex]").check({ force: true });
          await page.locator("[name=place][value=slack]").check({ force: true });
          assert.deepEqual([await seen(page, "#shell"), await seen(page, "#chat-skill")], ["git clone https://github.com/30h3/slash-rc\nnode slash-rc/bin/slash-rc.mjs install codex", "$slash-rc slack"], "the choices work without it, too");
          assert.equal(await page.locator("#hint").isVisible(), false);
          assert.equal(await page.locator(".still").count(), state === "preview" ? 1 : 0);
          if (state !== "preview") return;
          assert.ok(await page.locator(".still").isVisible());
          assert.match(await page.locator(".still").textContent(), /Your phone shows a six-digit number\. Type it on your computer\./);
        });
      }
    });

    it("the keyboard reaches everything in reading order, with a ring you can see", async () => {
      const wide = (label) => [1280, label], narrow = (label) => [390, label]; // what only one of the two widths has
      const pick = [narrow("Copy install link"), "claude", "phone"], install = ["Copy the install commands", "Copy this command", "Pairing help", "Deny", "Allow once", "Set up a company bot"], end = ["What is kept, and where", "Security model", "All commands", "Back to top", "MIT license", "Security", "Privacy", "Contact", "GitHub"];
      const order = {
        preview: ["Skip to content", "slash-rc home", "Install", wide("Chat apps"), "Cloud", "Privacy", "GitHub", "Install slash-rc", "View on GitHub", "Edit retry.js", "Send", ...pick, "slash-rc Cloud", ...install, "Using it on a server", "Scan the code", ...end],
        beta: ["Skip to content", "slash-rc home", "Install", wide("Chat apps"), "Cloud", "Privacy", "GitHub", "Install slash-rc", "View on GitHub", "Edit retry.js", "Send", ...pick, "slash-rc Cloud", ...install, "Questions about Cloud: hello@example.invalid", "Using it on a server", "Copy the /slash-rc cloud command", ...end.toSpliced(end.indexOf("Contact"), 0, "Terms")],
        off: ["Skip to content", "slash-rc home", "Install", wide("Chat apps"), "Privacy", "GitHub", "Install slash-rc", "View on GitHub", "Edit retry.js", "Send", ...pick, ...install, ...end],
      };
      const tab = name === "webkit" ? "Alt+Tab" : "Tab"; // Safari's Tab skips links unless Option is held
      await Promise.all(Object.entries(order).flatMap(([state, expected]) => [1280, 390].map((width) => visit(state, { width }, async (page) => {
        for (const wanted of expected.flatMap((one) => (Array.isArray(one) ? (one[0] === width ? [one[1]] : []) : [one]))) {
          await page.keyboard.press(tab);
          const at = await page.evaluate(() => {
            const now = document.activeElement, el = now.closest(".board label") || now, s = getComputedStyle(el), r = el.getBoundingClientRect(), reach = parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset);
            const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            return { name: now.value || (el.getAttribute("aria-label") || el.textContent).trim(), ring: s.outlineStyle === "solid" ? parseFloat(s.outlineWidth) : 0, seen: window.measure.contrast(s.outlineColor, el.parentElement) >= 3, inside: r.left - reach >= -1 && r.right + reach <= innerWidth + 1, open: el.contains(top) };
          });
          assert.deepEqual(at, { name: wanted, ring: 3, seen: true, inside: true, open: true }, `${state} ${width}px`);
        }
      }))));
      await visit("preview", {}, async (page) => {
        await page.keyboard.press(tab);
        assert.ok(await page.locator(".skip").evaluate((el) => el.getBoundingClientRect().height >= 44));
        await page.keyboard.press("Enter");
        await page.waitForFunction(() => document.activeElement.id === "main");
        await page.keyboard.press(tab);
        assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Install slash-rc");
      });
    });

    it("nothing moves on its own, and nothing animates when you ask for less motion", async () => {
      const moving = (page) => page.evaluate(() => document.getAnimations().map((a) => a.effect.getComputedTiming().endTime));
      const slowest = (page) => page.evaluate(() => Math.max(...[...document.querySelectorAll("*")].flatMap((el) => ["", "::before", "::after"].map((p) => Math.max(...getComputedStyle(el, p).transitionDuration.split(",").map(parseFloat))))));
      await visit("preview", { reducedMotion: "no-preference" }, async (page) => {
        assert.equal(await slowest(page), 0.25); // the slash, on its way to another choice
        assert.deepEqual(await moving(page), []);
        await page.waitForTimeout(400);
        assert.deepEqual(await moving(page), []);
        const played = await page.evaluate(() => { document.getElementById("send").click(); return document.getAnimations().map((a) => a.effect.getComputedTiming().endTime); });
        assert.ok(played.length > 0 && played.every((ms) => ms <= 300), `short answers to a press: ${played}`);
        await page.locator("[value=codex]").check({ force: true });
        await page.waitForFunction(() => !document.getAnimations().length, null, { timeout: 5000 }); // the slash arrives, on a busy computer a little later
      });
      await visit("preview", { reducedMotion: "reduce" }, async (page) => {
        assert.equal(await slowest(page), 0);
        for (const id of ["send", "allow", "room-allow", "room-again", "walk-scan", "walk-type"]) {
          await page.evaluate((b) => document.getElementById(b).click(), id);
          assert.deepEqual(await moving(page), []);
        }
      });
    });

    // Anything that makes the page wider than the window, or reaches out of it; words too long for their box, unless it ends in
    // an ellipsis on purpose; and in the Cloud picture, more than its fixed height holds.
    const misfits = (page) => page.evaluate(() => {
      const out = [], root = document.documentElement;
      if (root.scrollWidth > root.clientWidth) out.push(`the page is ${root.scrollWidth - root.clientWidth}px too wide`);
      for (const el of document.querySelectorAll("body *")) {
        if (!el.getClientRects().length || el.closest(".skip, .sprite, .sr, noscript")) continue;
        const r = window.measure.visible(el), what = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}.${el.getAttribute("class") || ""}`;
        if (!r) continue;
        if (r.right > root.clientWidth + 0.5 || r.left < -0.5) out.push(`${what} reaches outside the window`);
        const words = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (words && !["inline", "ellipsis"].some((v) => [getComputedStyle(el).display, getComputedStyle(el).textOverflow].includes(v)) && el.scrollWidth > el.clientWidth + 1) out.push(`${what} holds more than fits (${el.scrollWidth} in ${el.clientWidth})`);
      }
      for (const el of document.querySelectorAll(".face, .does")) if (el.scrollHeight > el.clientHeight + 1) out.push(`a ${el.className} of the Cloud picture is ${el.scrollHeight - el.clientHeight}px too tall`);
      return out;
    });

    // Words that the slash or the phone would cover. Both stand over the page, so nothing else keeps them apart.
    const covered = (page) => page.evaluate(() => {
      const out = [], run = 0.5106, phone = document.querySelector(".handset").getBoundingClientRect();
      const bar = (sel) => { const el = document.querySelector(sel); if (!el || !el.getClientRects().length) return null; const r = el.getBoundingClientRect(); return { r, x: r.left, t: el.offsetWidth }; };
      const slash = bar(".slash"), relay = getComputedStyle(document.querySelector(".relay") || document.body).position === "absolute" ? bar(".relay") : null;
      const under = (b, r) => b && r.bottom > b.r.top && r.top < b.r.bottom && r.right > b.x + (b.r.bottom - r.bottom) * run && r.left < b.x + b.t + (b.r.bottom - r.top) * run;
      const check = (selector, bars, apart) => {
        for (const el of document.querySelectorAll(selector)) {
          const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            if (!n.textContent.trim() || !n.parentElement.getClientRects().length) continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const box of range.getClientRects()) {
              const r = window.measure.visible(n.parentElement, box);
              if (!r) continue;
              if (bars.some((b) => under(b, r))) out.push(`the slash covers "${n.textContent.trim().slice(0, 40)}"`);
              if (apart && r.right > phone.left - 4 && r.left < phone.right && r.bottom > phone.top && r.top < phone.bottom) out.push(`the phone covers "${n.textContent.trim().slice(0, 40)}"`);
            }
          }
        }
      };
      check(".words, .computer, .demo figcaption", [slash], true);
      check(".side", [relay], false);
      return [...new Set(out)];
    });

    const lines = (page, selector) => page.evaluate((s) => { const el = document.querySelector(s); return Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)); }, selector);

    for (const state of STATES) {
      it(`${state}: fits at every width, in every step`, async () => {
        await visit(state, { reducedMotion: "reduce" }, async (page) => {
          for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 900 });
            for (const id of ["", "send", "allow", "again", "send", "deny", "again", "send", "instead", "send", "again"]) {
              if (id) await page.click(`#${id}`);
              assert.deepEqual([...await misfits(page), ...await covered(page)], [], `${width}px ${id}`);
            }
            for (const [chosen] of CHOICES) {
              await page.locator(`[value=${chosen}]`).check({ force: true });
              assert.deepEqual(await misfits(page), [], `${width}px, ${chosen}`);
            }
            await page.locator("[value=claude]").check({ force: true });
            await page.locator("[value=phone]").check({ force: true });
            for (const id of ["allow", "again", "deny", "again"]) {
              await page.click(`#room-${id}`);
              assert.deepEqual(await misfits(page), [], `${width}px, the chat after ${id}`);
            }
            const h1 = await lines(page, "h1");
            assert.ok(width > 590 ? h1 === 2 : h1 <= 3, `${width}px: the headline takes ${h1} lines`);
            if (width > 925) assert.equal(await lines(page, ".demo figcaption b"), 1, `${width}px: "You, anywhere" stays on one line`);
            for (const id of state === "preview" ? WALK : []) {
              await page.click(`#walk-${id}`);
              assert.deepEqual([...await misfits(page), ...await covered(page)], [], `${width}px, walkthrough "${await text(page, "walk-title")}"`);
            }
          }
        });
      });
    }

    it("the slash and the phone never cover any words, at the widths in between too", async () => {
      const widths = [...Array(66).keys()].map((i) => 320 + i * 19).concat([590, 591, 925, 1100, 1101, 1160, 1161, 1240, 1241, 1920, 2560]);
      await Promise.all([0, 1, 2].map((part) => visit("preview", { reducedMotion: "reduce" }, async (page) => {
        for (const width of widths.filter((_, i) => i % 3 === part)) {
          await page.setViewportSize({ width, height: 700 + (width % 3) * 150 });
          if (width > 590) assert.equal(await lines(page, "h1"), 2, `${width}px: the headline stays on two lines`);
          for (const id of ["", "send", "allow", "walk-scan", "walk-type", "walk-unpair", "walk-restart", "again", "send", "instead", "send"]) {
            if (id) await page.evaluate((b) => document.getElementById(b).click(), id);
            assert.deepEqual([...await covered(page), ...await misfits(page)], [], `${width}px ${id}`);
          }
        }
      })));
    });

    it("reflows at 200% zoom, and with wider letter, word and line spacing", async () => {
      for (const state of ["preview", "beta"]) {
        // Zooming a 1280 by 800 window to 200% gives the page half the room at twice the pixels.
        await visit(state, { width: 640, height: 400, deviceScaleFactor: 2 }, async (page) => {
          assert.deepEqual(await misfits(page), []);
          assert.ok(await page.locator("#send").isVisible());
          assert.equal(await seen(page, "#shell"), COMMANDS);
        });
        for (const width of [320, 390, 926, 1280]) {
          await visit(state, { width }, async (page) => {
            await page.evaluate(() => { // WCAG 1.4.12, through the one door the security policy leaves open
              const sheet = new CSSStyleSheet();
              sheet.replaceSync("* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; } p { margin-bottom: 2em !important; }");
              document.adoptedStyleSheets = [sheet];
            });
            assert.deepEqual(await misfits(page), [], `${state} ${width}px`);
          });
        }
      }
    });

    const small = (page) => page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll("a, button, summary")) {
        const r = el.getBoundingClientRect();
        if (r.width && !el.matches(".skip") && (r.width < 44 || r.height < 44)) out.push(`${el.textContent.trim() || el.getAttribute("aria-label")}: ${r.width.toFixed(1)} by ${r.height.toFixed(1)}`);
      }
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent.trim() && n.parentElement.getClientRects().length && parseFloat(getComputedStyle(n.parentElement).fontSize) < 12) out.push(`small text: ${n.textContent.trim()}`);
      return out;
    });

    it("every control is at least 44 by 44 pixels, and no text is smaller than 12", async () => {
      await Promise.all(STATES.map((state) => visit(state, { reducedMotion: "reduce" }, async (page) => {
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          for (const id of ["", "send", "instead", "allow", ...(state === "preview" ? WALK : [])]) {
            if (id) await page.click(["send", "instead", "allow"].includes(id) ? `#${id}` : `#walk-${id}`);
            assert.deepEqual(await small(page), [], `${state} ${width}px ${id}`);
          }
          await page.click("#again");
        }
      })));
    });

    it("while it works, for the second that this takes: Stop fits and can be read, and the page stays where it was scrolled to", async () => {
      await Promise.all([0, 1, 2].map((part) => visit("off", { clock: true }, async (page) => {
        const press = (id) => page.evaluate((b) => document.getElementById(b).click(), id), place = () => page.evaluate(() => Math.round(scrollY));
        await page.clock.pauseAt(Date.now() + 1000); // from here on the page's timers go by runFor alone
        for (const width of WIDTHS.filter((_, i) => i % 3 === part)) {
          await page.setViewportSize({ width, height: 900 });
          await page.locator("#composer").scrollIntoViewIfNeeded();
          const start = await place();
          await press("send");
          await page.clock.runFor(800);
          await page.waitForTimeout(250); // what fades has faded
          assert.ok(await page.locator("#stop").isVisible());
          assert.deepEqual([...await misfits(page), ...await covered(page), ...await small(page), ...await faint(page)], [], `${width}px`);
          for (const id of ["stop", "again"]) {
            await press(id);
            await page.waitForTimeout(100);
            assert.equal(await place(), start, `${width}px, after ${id}: the page has moved`);
          }
        }
      })));
    });

    // Text against what is painted behind it: 4.5 to 1, or 3 to 1 when it is large. Also the icon of icon-only buttons.
    const faint = (page) => page.evaluate(() => {
      const out = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), { contrast } = window.measure;
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const el = n.parentElement, s = getComputedStyle(el), size = parseFloat(s.fontSize);
        if (!n.textContent.trim() || !el.getClientRects().length || el.matches("noscript, h1 i")) continue; // the vermilion full stop is decoration
        const need = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5, got = contrast(s.color, el);
        if (got < need) out.push(`${n.textContent.trim().slice(0, 40)}: ${got.toFixed(2)}`);
      }
      for (const el of document.querySelectorAll("button svg, a svg, summary svg")) if (el.getClientRects().length && contrast(getComputedStyle(el).color, el) < 3) out.push(`an icon in ${el.parentElement.className}`);
      return out;
    });

    it("text and icons have enough contrast in every step, and under the pointer", async () => {
      await Promise.all(STATES.map((state) => visit(state, { reducedMotion: "reduce" }, async (page) => {
        const point = async (where) => {
          for (const el of await page.locator("a:visible, button:visible").all()) {
            if (await el.evaluate((e) => e.matches(".skip"))) continue;
            await el.hover();
            assert.deepEqual(await faint(page), [], `${state} ${where}, pointing at ${await el.textContent()}`);
          }
        };
        for (const id of ["", "send", "allow", "again", "send", "deny"]) {
          if (id) await page.click(`#${id}`);
          assert.deepEqual(await faint(page), [], `${state} ${id}`);
          if (id === "send" || id === "deny") await point(id);
        }
        for (const id of state === "preview" ? WALK : []) {
          await page.click(`#walk-${id}`);
          assert.deepEqual(await faint(page), [], `walkthrough, after ${id}`);
          for (const el of await page.locator(".does button:visible").all()) {
            await el.hover();
            assert.deepEqual(await faint(page), [], `walkthrough, after ${id}, pointing at ${await el.textContent()}`);
          }
        }
        await page.locator(".copy").first().click();
        await point("at the end");
      })));
    });

    it("passes axe's WCAG 2.2 A and AA rules and best practices", async () => {
      const check = async (page, where) => {
        await page.evaluate(axe.source);
        // axe takes the slash for the upright box around it. That it covers no words is checked above.
        await page.evaluate(() => { for (const el of document.querySelectorAll(".slash, .relay")) el.style.visibility = "hidden"; });
        const { violations, incomplete } = await page.evaluate(() => window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }));
        const list = (rules) => rules.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
        assert.deepEqual(list(violations), [], where);
        assert.deepEqual(list(incomplete.filter((v) => v.id !== "color-contrast")), [], `${where}, undecided`); // contrast: see the test above
      };
      await Promise.all([...STATES.map((state) => [state, "/", 200]), ["beta", "/privacy", 200], ["beta", "/terms", 200], ["preview", "/nothing-here", 404]].flatMap(([state, at, status]) => [1280, 390].map((width) => visit(state, { at, status, width, reducedMotion: "reduce" }, async (page) => {
        await check(page, `${state} ${at} ${width}px`);
        if (at !== "/") return;
        await page.click("#send");
        await page.locator("#allow").waitFor();
        if (state === "preview") await page.click("#walk-scan");
        await check(page, `${state} ${width}px, while it asks`);
        await page.click("#allow");
        if (state === "preview") await page.click("#walk-type");
        await check(page, `${state} ${width}px, after a decision`);
      }))));
    });

    it("the security policy is enforced, so the silence above means something", async () => {
      const said = [];
      await visit("preview", { expect: [{ test: (t) => /Content.Security.Policy|Trusted ?Type|TrustedScript|Refused/i.test(t) && said.push(t) }] }, async (page) => {
        const blocked = await page.evaluate(async () => {
          const script = document.createElement("script"), img = new Image(), style = document.createElement("style");
          style.textContent = "body { display: none }";
          img.src = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
          let sink = "allowed";
          try { script.text = "window.ran = true"; } catch { sink = "refused"; }
          document.body.append(script, img, style);
          await new Promise((done) => setTimeout(done, 200));
          const seen = window.seen.violations.splice(0).map((v) => v.split(" ")[0]);
          return { ran: window.ran === true, sink, shown: getComputedStyle(document.body).display !== "none", image: seen.includes("img-src"), style: seen.some((v) => v.startsWith("style-src")) };
        });
        assert.deepEqual(blocked, { ran: false, sink: "refused", shown: true, image: true, style: true });
      });
      assert.ok(said.length >= 2, "the browser's console shows violations, so the other tests would have seen them");
    });

    it("the terms are at /terms and fit every screen", async () => {
      await Promise.all(WIDTHS.map((width) => visit("beta", { at: "/terms", width }, async (page) => {
        assert.equal(await page.locator("h1").textContent(), "Free while it’s a beta.");
        assert.deepEqual(await misfits(page), [], `${width}px`);
      })));
    });

    it("the privacy page is at /privacy, fits every screen, and leads back", async () => {
      await Promise.all(WIDTHS.map((width) => visit("beta", { at: "/privacy", width }, async (page) => {
        assert.equal(await page.locator("h1").textContent(), "Your sessions stay yours.");
        assert.deepEqual(await misfits(page), [], `${width}px`);
        const [heading, words] = await page.locator(".policy section").first().evaluate((s) => [s.children[0], s.children[1]].map((e) => e.getBoundingClientRect()).map((r) => [r.x, r.y]));
        assert.equal(heading[0] === words[0], width <= 720, `${width}px: the heading above the words only where there's no room beside them`);
      })));
      await visit("beta", { width: 1280 }, async (page) => {
        await page.locator("footer").getByRole("link", { name: "Privacy" }).click();
        await page.waitForURL("**/privacy");
        await page.getByRole("navigation").getByRole("link", { name: "Install" }).click();
        await page.waitForURL("**/#install");
        assert.equal(await page.locator("#install-title").count(), 1);
      });
    });

    it("a wrong address gets a real 404 page", async () => {
      for (const width of [320, 1280]) {
        await visit("preview", { at: "/nothing-here", status: 404, width }, async (page) => {
          assert.equal(await page.locator("h1").textContent(), "No such page.");
          assert.deepEqual(await misfits(page), []);
          await page.getByRole("link", { name: "Go to the home page" }).click();
          await page.waitForSelector("#install-title");
        });
      }
    });

    it("the first visit moves less than 300 KB", async (t) => {
      if (name === "webkit") return t.skip("measured in Chromium, which reports the bytes on the wire");
      for (const state of STATES) {
        await visit(state, { deviceScaleFactor: 2 }, async (page, { requests }) => {
          const sizes = await page.evaluate(() => [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")].map((e) => [new URL(e.name).pathname, e.transferSize]));
          assert.equal(sizes.length, requests.filter((u) => !/favicon/.test(u)).length);
          assert.ok(sizes.every(([, n]) => n > 0));
          const sum = (re) => sizes.filter(([f]) => re.test(f)).reduce((n, [, s]) => n + s, 0);
          t.diagnostic(`${state}: ${sum(/./)} bytes in ${sizes.length} requests (page ${sum(/^\/$/)}, styles ${sum(/css$/)}, scripts ${sum(/js$/)}, fonts ${sum(/woff2$/)}, images ${sum(/png$/)})`);
          assert.ok(sum(/./) < 300_000);
          assert.ok(sum(/js$/) < 30_000);
        });
      }
    });
  });
}
