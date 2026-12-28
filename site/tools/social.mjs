#!/usr/bin/env node
// Takes the social preview (src/images/social.png, 1200 by 630) from the real page: its headline, its terminal and its
// phone, without the header, the buttons and anything that depends on the release state.
//
//   node site/tools/social.mjs      then look at the picture and commit it
//
// Needs the site's dev dependencies and a Playwright Chromium (`npx playwright install chromium`).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build } from "../build.mjs";
import { serve } from "./serve.mjs";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "images", "social.png");
const FRAME = `
  header, .skip, .actions, .note, .demo figcaption, .fit, .part, footer { display: none !important; }
  body { overflow: hidden; }
  .hero { height: 630px; --pad: 56px; --x: 500px; --t: 84px; --pw: 300px; }
  .words { width: 780px; padding: 46px 0 0; height: 318px; }
  h1 { font-size: 69px; }
  .lede { font-size: 20px; max-width: 29.5em; margin: 20px 0 0; }
  .computer { font-size: 16px; }
  .computer .where { font-size: 20px; padding-top: 22px; }
  .screen { height: 264px; padding-bottom: 26px; }
  .prompt { display: none; }
  .handset { top: 34px; bottom: 34px; }
`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-social-"));
if (!fs.existsSync(OUT)) fs.writeFileSync(OUT, ""); // the page refers to the picture this makes
build({ state: "off", out: path.join(dir, "site") });
const server = await serve(path.join(dir, "site"));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, bypassCSP: true }); // for FRAME only
  await page.goto(server.url);
  await page.addStyleTag({ content: FRAME });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => { dispatchEvent(new Event("resize")); }); // both devices show the newest line again
  const spare = await page.evaluate(() => document.querySelector(".words").getBoundingClientRect().bottom - document.querySelector(".lede").getBoundingClientRect().bottom);
  if (spare < 8) throw new Error(`The text under the headline runs into the terminal (${Math.round(spare)}px): change FRAME.`);
  await page.screenshot({ path: OUT });
  console.log(`${path.relative(process.cwd(), OUT)}: ${fs.statSync(OUT).size} bytes`);
} finally {
  await browser.close();
  await server.close();
  fs.rmSync(dir, { recursive: true });
}
