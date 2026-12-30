// How a state of the app is looked at: nothing sticks out, everything can be reached and hit, and axe finds nothing.
// SHOTS=<name> also saves screenshots to test-results/<name>/<engine>-<state>-<width>.png.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { sleep } from "../test/support/daemon.mjs";
import { ENGINE, RESULTS, overflow } from "./support.mjs";

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const SHOTS = process.env.SHOTS ? path.join(RESULTS, process.env.SHOTS) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

// The last one is a 1280-pixel window zoomed to 200%.
const SIZES = [[320, 568], [375, 667], [390, 844], [768, 1024], [926, 428], [1024, 768], [1280, 800], [1440, 900], [640, 400]];

// Checks one state at every size, and with axe once. The page has to be opened with bypassCSP, for axe has to be put into it.
export async function look(page, state) {
  const bad = [];
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await sleep(60);
    const out = await overflow(page);
    if (out.length) bad.push(`${width}: ${out.join("; ")}`);
    // Whatever can be tapped is big enough, and nothing lies on top of it.
    const small = await page.evaluate(() => [...document.querySelectorAll("button, a[href], input, textarea, summary, .opt")].filter((n) => {
      const r = n.getBoundingClientRect();
      if (!r.width || !r.height || n.matches(".msg a, .opt input") || n.closest("[hidden], .skip") || getComputedStyle(n).visibility === "hidden") return false;
      const min = matchMedia("(pointer: coarse)").matches ? 44 : 32;
      return r.height < min - 0.5 || r.width < min - 0.5;
    }).map((n) => { const r = n.getBoundingClientRect(); return `${n.tagName}#${n.id}.${n.className} ${Math.round(r.width)}x${Math.round(r.height)}`; }));
    if (small.length) bad.push(`${width}: too small: ${small.slice(0, 4).join("; ")}`);
    const box = await page.evaluate(() => { const r = document.getElementById("compose")?.getBoundingClientRect(); return !r || document.getElementById("v-session").hidden ? null : [Math.round(r.top), Math.round(r.bottom), innerHeight]; });
    if (box && (box[0] < 0 || box[1] > box[2])) bad.push(`${width}: the message box is off the screen: ${box}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${ENGINE}-${state}-${width}.png`), caret: "initial" });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  // With letters twice as large, as a phone can be set to.
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await sleep(60);
  const out = await overflow(page);
  if (out.length) bad.push(`letters at 200%: ${out.join("; ")}`);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${ENGINE}-${state}-letters.png`), caret: "initial" });
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await sleep(200); // colours change by degrees
    const found = await page.evaluate(async (src) => {
      if (!window.axe) window.eval(src);
      const r = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] });
      return r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(", ")}`);
    }, AXE);
    bad.push(...found.map((f) => `axe, ${colorScheme}: ${f}`));
  }
  assert.deepEqual(bad, [], state);
}
