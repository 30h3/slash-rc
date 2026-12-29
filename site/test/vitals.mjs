#!/usr/bin/env node
// Web Vitals in the lab: one Chromium on this computer with a simulated slow network and processor, five cold visits per
// profile, one after the other. These are not field numbers: real visitors' devices, networks and distance from the
// server decide those, and the site collects nothing about them.
//
//   npm run vitals --prefix site                    every release state, about two minutes
//   npm run vitals --prefix site -- preview         one state; they can run side by side
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { build, STATES } from "../build.mjs";
import { serve } from "../tools/serve.mjs";

const GOALS = { LCP: 2500, INP: 200, CLS: 0.1 };
const PROFILES = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, slowdown: 4, network: { latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 0.75e6 / 8 } },
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, slowdown: 1, network: { latency: 40, downloadThroughput: 10e6 / 8, uploadThroughput: 5e6 / 8 } },
};
const asked = process.argv.slice(2);
const p75 = (all) => [...all].sort((a, b) => a - b)[Math.ceil(all.length * 0.75) - 1];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-site-vitals-"));
const browser = await chromium.launch();
let failed = false;
try {
  for (const state of asked.length ? asked : STATES) {
    build({ state, origin: "https://slash-rc.example.invalid", app: "https://app.example.invalid", account: "https://account.example.invalid", contact: "hello@example.invalid", out: path.join(dir, state) });
    const site = await serve(path.join(dir, state));
    for (const [name, { slowdown, network, ...view }] of Object.entries(PROFILES)) {
      const runs = [];
      for (let i = 0; i < 5; i++) {
        const context = await browser.newContext(view), page = await context.newPage(), cdp = await context.newCDPSession(page);
        await cdp.send("Network.enable");
        await cdp.send("Network.emulateNetworkConditions", { offline: false, ...network });
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: slowdown });
        await page.addInitScript(() => {
          window.vitals = { LCP: 0, CLS: 0, INP: 0 };
          const watch = (type, use, more) => new PerformanceObserver((list) => list.getEntries().forEach(use)).observe({ type, buffered: true, ...more });
          watch("largest-contentful-paint", (e) => { window.vitals.LCP = e.startTime; });
          watch("layout-shift", (e) => { if (!e.hadRecentInput) window.vitals.CLS += e.value; });
          watch("event", (e) => { if (e.interactionId) window.vitals.INP = Math.max(window.vitals.INP, e.duration); }, { durationThreshold: 16 });
          Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } }); // never the real clipboard
        });
        await page.goto(site.url, { waitUntil: "networkidle" });
        await page.evaluate(() => document.fonts.ready);
        for (const id of ["#send", "#allow", "#again", "#send", "#deny", "#again", ...(state === "preview" ? ["#walk-scan", "#walk-type", "#walk-close"] : []), "[data-copy=shell]"]) await page.click(id);
        await page.waitForTimeout(300);
        runs.push(await page.evaluate(() => window.vitals));
        await context.close();
      }
      const got = Object.fromEntries(Object.keys(GOALS).map((k) => [k, p75(runs.map((r) => r[k]))]));
      const missed = Object.keys(GOALS).filter((k) => got[k] > GOALS[k]);
      failed ||= missed.length > 0;
      console.log(`lab, ${state}, ${name}: LCP ${Math.round(got.LCP)} ms, INP ${got.INP < 16 ? "under 16" : Math.round(got.INP)} ms, CLS ${got.CLS.toFixed(4)} (75th percentile of ${runs.length})${missed.length ? `  over the goal: ${missed.join(", ")}` : ""}`);
    }
    await site.close();
  }
} finally {
  await browser.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
