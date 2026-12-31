// The real app in a phone's browser, served by a real daemon process. The session around it is played by the test, through
// the daemon's own local socket.
//
//   E2E_BROWSER=chromium|webkit   which engine (chromium)
//   E2E_LINK=lan|cloud            how the phone reaches the computer (lan)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices, webkit } from "playwright";
import { Rig } from "../relay/test/support.mjs";
import { Daemon, freePort, sleep, tempDir, until } from "../test/support/daemon.mjs";
import { say, user } from "../test/support/transcripts.mjs";
import { writeApp } from "../tools/build-app.mjs";
import { createStatic } from "../tools/static.mjs";

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RESULTS = path.join(ROOT, "test-results");
export const ENGINES = { chromium, webkit };
export const ENGINE = process.env.E2E_BROWSER || "chromium";
export const LINK = process.env.E2E_LINK || "lan";
export const CLOUD = LINK === "cloud";
export const SCOPE = CLOUD ? "cloud" : "lan";

// The app shows this computer's name. In pictures from these tests it has a made-up one.
Daemon.env.NODE_OPTIONS = `--import data:text/javascript,${encodeURIComponent('import os from "node:os"; import { syncBuiltinESMExports } from "node:module"; os.hostname = () => "workbench"; syncBuiltinESMExports();')}`;

const IPHONE = devices["iPhone 15"].userAgent;
const ANDROID = devices["Pixel 7"].userAgent;

// kind: "android", "safari" (a tab on an iPhone), "homescreen" (opened from an iPhone's Home Screen) or "computer".
export async function openPage(browser, kind = "android", { width = 390, height = 844, scale = 1, ...more } = {}) {
  const ios = kind === "safari" || kind === "homescreen", touch = kind !== "computer";
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, hasTouch: touch, isMobile: touch, colorScheme: "dark", ...(ios ? { userAgent: IPHONE } : touch ? { userAgent: ANDROID } : {}), ...more });
  await context.addInitScript((v) => Object.defineProperty(navigator, "standalone", { value: v, configurable: true }), ios ? kind === "homescreen" : undefined);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.problems = [];
  page.hosts = new Set();
  page.sockets = new Set();
  page.on("websocket", (s) => page.sockets.add(s.url()));
  // WebKit reports a request that ends because the page is left or loaded again as an error of the page.
  page.on("pageerror", (e) => { if (!/due to access control checks/.test(e.message)) page.problems.push(`error: ${e.message}`); });
  page.on("console", (m) => {
    // A refused connection is the point of some tests; the style is one Playwright adds for a screenshot.
    if (m.type() === "error" && !/Failed to load resource|WebSocket connection|due to access control checks|Refused to apply a stylesheet/.test(m.text())) page.problems.push(`console: ${m.text()}`);
  });
  page.on("request", (r) => { if (/^(https?|wss?):/.test(r.url())) page.hosts.add(new URL(r.url()).host); });
  return page;
}

// What slash-rc Cloud is made of, on this computer: a relay, and the hosted app built for it on an address of its own. account: with an account service as well, so
// that somebody can sign in on a phone and the relay takes only computers that are in an account.
export class Hosted {
  static async start({ account = false } = {}) {
    const h = new Hosted();
    h.port = await freePort();
    h.origin = `http://127.0.0.1:${h.port}`;
    const { accounts, RELAY_KEY } = account ? await import("../relay/test/accounts.mjs") : {};
    h.accounts = account ? await accounts({ web: `${h.origin}/` }) : null;
    h.rig = await Rig.start({ origin: h.origin, limits: { NEW_PER_ADDRESS_PER_MIN: 0 }, ...(account && { admission: { mode: "invite", maxRooms: 9 }, inviteKey: RELAY_KEY }) }); // everything here comes from one address, and quicker than people are
    h.dir = tempDir("rc-app-");
    await h.serve();
    return h;
  }

  // Builds the app and serves it as the container image does. `change` alters the build, as a new release would.
  async serve(change = () => {}, contact = "help@example.invalid") {
    await this.close();
    const out = path.join(this.dir, "app");
    this.release = writeApp(out, { relay: this.rig.url, origin: this.origin, ...(this.accounts && { account: this.accounts.url, by: "github", contact }) }).release;
    change(out);
    this.server = createStatic(out);
    await new Promise((r) => { this.server.listen(this.port, "127.0.0.1", r); });
  }

  async close() {
    if (!this.server) return;
    this.server.closeAllConnections();
    await new Promise((r) => { this.server.close(r); });
    this.server = null;
  }

  async stop() {
    await this.close();
    await this.accounts?.stop();
    await this.rig.stop();
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
}

// Stands between a page and the network, for what a test wants lost or late on the way.
//   lose = "answer"    the next request arrives, and nothing after it: `lost` counts them
//   lose = "request"   nor does the request
//   hold()             keeps back what the page sends next, `held` counts it, until release()
//   meanwhile = fn     the next request arrives, and what fn does comes before its answer, or before that is lost; at home only
// At home that is about the requests `which` says. Through a relay nobody can tell them apart: it is the connection that is lost,
// or late, with everything on it.
export async function wire(page) {
  // quiet: once the page has asked for nothing for longer than the second that a computer may take to say that something has changed. What is lost is the next
  // thing that the page says, whatever that is.
  const w = { lose: null, lost: 0, held: 0, meanwhile: null, which: /\/send$/, last: 0, quiet: () => { w.last = Date.now(); return until(() => Date.now() - w.last > 1300, "the page to be quiet"); } };
  if (CLOUD) {
    const open = new Set();
    w.hold = () => { for (const c of open) c.kept = []; };
    w.release = () => { for (const c of open) { for (const m of c.kept?.splice(0) || []) c.server.send(m); c.kept = null; } };
    await page.routeWebSocket(/\/v1$/, (ws) => {
      const c = { server: ws.connectToServer(), kept: null, dead: false };
      open.add(c);
      const end = () => { open.delete(c); c.server.close(); };
      ws.onMessage((m) => {
        if (c.dead) return;
        w.last = Date.now();
        if (c.kept) {
          c.kept.push(m);
          w.held++;
        } else if (w.lose && typeof m !== "string") {
          if (w.lose === "answer") c.server.send(m);
          w.lost++;
          w.lose = null;
          c.dead = true;
          setTimeout(() => { end(); ws.close({ code: 3000 }); }, 100);
        } else c.server.send(m);
      });
      ws.onClose(() => { if (!c.kept) end(); }); // what is held can still arrive after the page has given up on it
      c.server.onMessage((m) => { if (!c.dead) ws.send(m); });
      c.server.onClose((code, reason) => { open.delete(c); ws.close({ code: code === 1006 ? 3000 : code, reason }); });
    });
  } else {
    let gate = null;
    w.hold = () => { gate = {}; gate.opened = new Promise((r) => { gate.open = r; }); };
    w.release = () => { gate?.open(); gate = null; };
    await page.route(/\/api\/(sessions\/[^/]+\/(send|unsend|check|interrupt|picture)|pending\/[^/]+)$/, async (route) => {
      if (!w.which.test(route.request().url())) return route.continue();
      if (gate) {
        w.held++;
        await gate.opened;
      }
      const { lose, meanwhile } = w;
      if (!lose && !meanwhile) return route.continue().catch(() => {}); // the page may have been left
      w.lose = w.meanwhile = null;
      if (lose) w.lost++;
      const response = lose === "request" ? null : await route.fetch();
      await meanwhile?.();
      return (lose ? route.abort() : route.fulfill({ response })).catch(() => {});
    });
  }
  return w;
}

export class World {
  // account: with an account service as well (Hosted).
  static async start({ account = false, ...config } = {}) {
    const w = new World();
    w.browser = await ENGINES[ENGINE].launch();
    if (CLOUD) w.hosted = await Hosted.start({ account });
    w.daemon = await Daemon.start({ ...config, ...w.cloud });
    return w;
  }

  // What a computer has to know of slash-rc Cloud.
  get cloud() {
    const { rig, accounts } = this.hosted || {};
    return CLOUD ? { cloud: { relay: rig.url, app: `${this.app}/`, ...(accounts && { account: accounts.url }) } } : {};
  }

  async stop() {
    await this.browser?.close();
    for (const d of [this.daemon, ...this.others || []]) await d?.stop();
    await this.hosted?.stop();
  }

  // One more computer behind the same relay and app, with a name of its own.
  async another(name) {
    const d = await Daemon.start({ ...this.cloud, env: { NODE_OPTIONS: Daemon.env.NODE_OPTIONS.replace("workbench", name) } });
    (this.others ||= []).push(d);
    return d;
  }

  // Where the app is.
  get app() {
    return CLOUD ? this.hosted.origin : `http://127.0.0.1:${this.daemon.port}`;
  }

  // A session shared the way this run's phones come in.
  session(sid, options) {
    return this.daemon.session(sid, { scope: SCOPE, ...options });
  }

  // Types the number the phone shows on the computer, where a relay is used.
  async letIn(page, daemon = this.daemon) {
    if (!CLOUD) return;
    const code = await page.waitForFunction(() => { const n = document.getElementById("pair-number"); return !n.hidden && document.getElementById("pair-digits").textContent.replace(/\D/g, ""); });
    const r = await daemon.call("POST", "/local/confirm", { code: await code.jsonValue() }, { timeoutMs: 15e3 });
    assert.ok(r.ok, r.message);
  }

  // As if the version before, which knew nothing of phones of one's own, had let this one in. Nothing is written down about that then.
  async letInBefore(name, daemon = this.daemon) {
    const file = path.join(daemon.dir, "cloud.json");
    await daemon.kill();
    const all = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const p of Object.values(all.relays).flatMap((r) => r.phones)) if (p.name === name) delete p.own;
    fs.writeFileSync(file, JSON.stringify(all));
    await daemon.up();
  }

  // Pairs a page that is paired already with one more of them, as a camera's link would.
  async pairToo(page, daemon) {
    await page.goto("about:blank");
    await page.goto(await daemon.cloudCode());
    await page.waitForSelector("#v-switch:not([hidden])");
    await page.click("#switch-go");
    await this.letIn(page, daemon);
    await page.waitForSelector("#v-pair", { state: "hidden" });
  }

  // A fresh pairing link, as the QR code has it.
  async code() {
    if (CLOUD) return this.daemon.cloudCode();
    const { pairUrl } = await this.daemon.call("POST", "/local/pair", {});
    return pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${this.daemon.port}`);
  }

  // The page with that code, which opens on the computer.
  get codePage() {
    return path.join(this.daemon.dir, CLOUD ? "pair-cloud.html" : "pair.html");
  }

  open(kind, options) {
    return openPage(this.browser, kind, options);
  }

  // Pairs through the page itself, as a person would.
  async pair(page) {
    await page.goto(await this.code());
    const kind = await page.evaluate(() => (navigator.standalone === true ? "homescreen" : /iPhone/.test(navigator.userAgent) ? "safari" : "other"));
    if (kind !== "homescreen") await page.click(kind === "safari" ? "#home-here" : "#offer-here");
    await this.letIn(page);
    await live(page);
    return page;
  }

  async phone(kind, options) {
    return this.pair(await this.open(kind, options));
  }
}

// What every test in a file shares: one browser, one daemon, and a session and phone of its own per test.
export function suite(test, start = () => World.start()) {
  let n = 0;
  const t = {
    w: null, s: null, p: null,
    // before(page): what to set up before the page loads.
    async shared(lines = [user(1, "Hello"), say(2, "m2", "Hi.")], { before = () => {}, ...options } = {}) {
      t.s = await t.w.session(`atlas-${++n}`, { lines, title: "atlas" });
      t.p = await t.w.open("android", options);
      await before(t.p);
      await t.w.pair(t.p);
      await openSession(t.p, t.s.sid);
      return t.s;
    },
    text: (sel) => t.p.locator(sel).first().innerText(),
  };
  test.before(async () => { t.w = await start(); });
  test.after(() => t.w?.stop());
  test.afterEach(async () => {
    const { p, s } = t;
    t.p = t.s = null;
    await p?.context().close();
    if (s) await t.w.daemon.call("POST", "/local/session/off", { sid: s.sid });
    for (const { id } of (await t.w.daemon.call("GET", "/local/status")).devices) await t.w.daemon.call("POST", "/local/revoke", { id });
    if (p) assert.deepEqual(p.problems, [], "no errors on the page");
  });
  return t;
}

export const live = (page) => page.waitForSelector('#conn[data-state="live"]', { state: "attached" });
export const openSession = async (page, sid) => {
  await page.click(`a[href="#/s/${sid}"]`);
  await page.waitForSelector("#thread:not([hidden])");
};
// The phone gives up its connection and gets another.
export const reconnect = (page) => page.evaluate(() => new Promise((done) => {
  const conn = document.getElementById("conn");
  let gone = false;
  new MutationObserver((_, o) => {
    if (conn.dataset.state !== "live") gone = true;
    else if (gone) { o.disconnect(); done(); }
  }).observe(conn, { attributeFilter: ["data-state"] });
  dispatchEvent(new Event("online"));
}));
// The request that is open. It can be answered once it has been up, and has stood still, for a moment. The app notices a frame later that
// something has moved it, so what it says before that may be old.
export const card = async (page) => {
  await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
  await page.waitForSelector('.ask[data-ready]:not([data-over]) [data-d]:not([disabled]):not([aria-disabled="true"])', { state: "attached" });
  return page.locator(".ask:not([data-over])").first();
};
// The button of the message box, once it stops the session. Then it takes no taps for a moment: they may have been meant for Send.
export const stopper = async (page) => {
  await page.waitForSelector('#send[data-does="stop"]:not([disabled])');
  await sleep(800);
  return page.locator('#send[data-does="stop"]');
};
// Some frames later, when what is drawn now has been on the screen.
export const drawn = (page) => page.evaluate(() => new Promise((done) => { let n = 6; const next = () => (n-- ? requestAnimationFrame(next) : done()); next(); }));
export { until };

// The lines of a text that are on the screen in whole, from now on, frame by frame: no edge cuts them, and nothing lies over them. The
// answer is a function that says which ones have been there so far.
export const linesOf = async (loc) => {
  await loc.evaluate((n) => {
    const seen = window.linesSeen = new Set();
    const look = () => {
      if (window.linesSeen !== seen || !n.isConnected) return;
      const texts = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
      for (let t = texts.nextNode(); t; t = texts.nextNode()) {
        let at = 0;
        for (const line of t.data.split("\n")) {
          const r = document.createRange();
          r.setStart(t, at);
          r.setEnd(t, at + line.length);
          at += line.length + 1;
          const { left, top, bottom } = r.getBoundingClientRect();
          if (line && [top + 1, bottom - 1].every((y) => n.contains(document.elementFromPoint(left + 3, y)))) seen.add(line);
        }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  return () => loc.page().evaluate(() => [...window.linesSeen]);
};

// Which part of the page is on the screen: from `top` on, `height` pixels, `scale` times as large. The engines here have no keyboard on the
// screen and no fingers. A keyboard covers the page's end, and Safari then moves the page up, so that the field shows that is in use.
export const view = (page, to = {}) => page.evaluate((to) => {
  for (const [name, value] of Object.entries({ offsetTop: to.top ?? 0, height: to.height ?? innerHeight, scale: to.scale ?? 1 })) Object.defineProperty(visualViewport, name, { configurable: true, value });
  for (const how of ["resize", "scroll"]) visualViewport.dispatchEvent(new Event(how));
}, to);

// The letters of an element, without spaces, in the order they have on the screen: line by line, from left to right.
export const asSeen = (loc) => loc.evaluate((n) => {
  const texts = document.createTreeWalker(n, NodeFilter.SHOW_TEXT), lines = [];
  for (let t = texts.nextNode(); t; t = texts.nextNode()) for (let i = 0; i < t.data.length; i++) {
    const r = document.createRange();
    r.setStart(t, i);
    r.setEnd(t, i + 1);
    const { left, bottom, width } = r.getBoundingClientRect();
    if (!width || t.data[i] === " ") continue; // at the end of a line a space has no place
    let line = lines.find((l) => Math.abs(l.bottom - bottom) < 6);
    if (!line) lines.push((line = { bottom, letters: [] }));
    line.letters.push({ left, letter: t.data[i] });
  }
  return lines.sort((a, b) => a.bottom - b.bottom).map((l) => l.letters.sort((a, b) => a.left - b.left).map((x) => x.letter).join("")).join("");
});

// What sticks out of the screen, or makes the page wider than it.
export const overflow = (page) => page.evaluate(() => {
  const w = document.documentElement.clientWidth;
  const out = [];
  const clipped = (n) => { for (let p = n.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible" && p.getBoundingClientRect().right <= w + 0.5) return !p.matches(".thread, .pending, dialog"); return false; };
  if (document.documentElement.scrollWidth > w) out.push(`page ${document.documentElement.scrollWidth} > ${w}`);
  for (const n of document.querySelectorAll("body *")) {
    const r = n.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(n).visibility === "hidden" || n.closest(".sr, .skip, svg")) continue;
    if (clipped(n)) continue; // cut short with an ellipsis, or scrolls by itself
    if (r.right > w + 0.5 || r.left < -0.5) out.push(`${n.tagName}.${n.className} ${Math.round(r.left)}..${Math.round(r.right)}`);
  }
  return out.slice(0, 5);
});
