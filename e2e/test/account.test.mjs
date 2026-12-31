// The pages of the account service (accounts/) in a real browser: signing in, adding a computer, removing it and deleting the account, with
// what only a browser decides: which cookies it takes, and what it says about where a form or a click came from. Then every page at every width.
// GitHub is a page of our own. One engine at a time: E2E_BROWSER. SHOTS=<name> saves pictures, as in layout.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium, webkit } from "playwright";
import { tempDir } from "../../test/support/home.mjs";
import { build } from "../../accounts/build.mjs";
import * as pages from "../../accounts/src/pages.mjs";
import { DAY, SITE, known, service } from "../../accounts/test/support.mjs";
import { wordsOf } from "../../lib/cloud/names.mjs";
import { ENGINE, RESULTS, overflow } from "../support.mjs";

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const SHOTS = process.env.SHOTS ? path.join(RESULTS, process.env.SHOTS) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const TYPES = { ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".ico": "image/x-icon" };

let browser, server, proxy, s, origin;
const samples = {}, elsewhere = [];

// Other websites: GitHub, where somebody says yes or no, and one that means no good. Any other is noted.
function others(host, req, res) {
  const url = `https://${host}${req.url}`, html = (body) => res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>${host}</title>${body}`);
  const to = (address) => address.replaceAll("&", "&amp;");
  if (url.startsWith("https://github.com/login/oauth/authorize?")) return html(`<a id="yes" href="${to(s.github.visit(url))}">Authorize</a> <a id="no" href="${to(s.github.visit(url, { cancels: true }))}">Cancel</a>`);
  if (url === "https://evil.example.org/") return html(`<form method="post" action="${origin}/delete"><button>Win</button></form><a href="${origin}/in/github?to=/">Look</a>`);
  if (!url.endsWith("/favicon.ico")) elsewhere.push(url);
  return res.writeHead(404).end();
}

test.before(async () => {
  const dir = tempDir("rc-account-"), files = build(path.join(dir, "public")), at = (name) => path.join(dir, name);
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-keyout", at("key"), "-out", at("crt")], { stdio: "ignore" });
  server = https.createServer({ key: fs.readFileSync(at("key")), cert: fs.readFileSync(at("crt")) }, async (req, res) => {
    const parts = [], name = req.url.split("?")[0].slice(1), type = TYPES[path.extname(name)];
    for await (const part of req) parts.push(part);
    if (req.headers.host !== new URL(origin).host) return others(req.headers.host, req, res);
    if (type && fs.existsSync(path.join(files, name))) return res.writeHead(200, { "content-type": type }).end(fs.readFileSync(path.join(files, name)));
    if (name.startsWith("sample/") && samples[name.slice(7)]) return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(samples[name.slice(7)]);
    const { status, headers, text } = await s.ask(req.method, req.url, { headers: req.headers, body: parts.length ? Buffer.concat(parts) : undefined });
    // Playwright's WebKit can't follow a page with this header that is reached from another site: its driver stops at an assertion of its own.
    res.writeHead(status, [...headers].filter(([name]) => ENGINE !== "webkit" || name !== "cross-origin-opener-policy").flat()).end(text);
  });
  await new Promise((done) => { server.listen(0, "127.0.0.1", done); });
  origin = `https://localhost:${server.address().port}`;
  // Every way out of the browser ends in this process, whatever address it is for. A route of Playwright's wouldn't do: it doesn't see where a
  // redirect goes, and signing in is one.
  proxy = http.createServer((req, res) => { elsewhere.push(req.url); res.writeHead(404).end(); }).on("connect", (req, socket, head) => {
    const inside = net.connect(server.address().port, "127.0.0.1", () => { socket.write("HTTP/1.1 200 OK\r\n\r\n"); inside.write(head); inside.pipe(socket).pipe(inside); });
    for (const one of [inside, socket]) one.on("error", () => { inside.destroy(); socket.destroy(); });
  });
  await new Promise((done) => { proxy.listen(0, "127.0.0.1", done); });
  browser = await { chromium, webkit }[ENGINE].launch({ proxy: { server: `http://127.0.0.1:${proxy.address().port}`, bypass: ENGINE === "chromium" ? "<-loopback>" : undefined } });
});
test.after(async () => { await browser?.close(); for (const one of [server, proxy]) { one?.close(); one?.closeAllConnections(); } });

// Somebody with a browser of their own, at a service of their own.
async function person(options = {}) {
  s = service({ ORIGIN: origin });
  s.now = Math.floor(Date.now() / 1000);
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, ...options }), errors = [];
  elsewhere.length = 0;
  const page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error" && !/status of (4|5)\d\d/.test(m.text())) errors.push(m.text()); });
  const link = async (computer = s.computer()) => ({ computer, link: await computer.link() });
  return {
    context, page, link, errors,
    open: (to) => page.goto(origin + to),
    heading: () => page.locator("h1").innerText(),
    press: (name, role = "button") => page.getByRole(role, { name, exact: true }).click(),
    async signIn() { await this.press("Continue with GitHub", "link"); await page.click("#yes"); await page.waitForURL((url) => url.origin === origin); },
    async done() { assert.deepEqual([errors, elsewhere], [[], []], "nothing is blocked, and nothing is loaded from elsewhere"); await context.close(); },
  };
}

test("somebody adds a computer from its link, sees it in their account, and takes it out", async () => {
  const me = await person(), { computer, link } = await me.link(), words = wordsOf(computer.key);
  await me.open(link);
  assert.equal(await me.heading(), "Add your computer");
  await me.signIn();
  assert.equal(new URL(me.page.url()).pathname, link, "back at the link");
  assert.equal(await me.page.locator(".words").innerText(), words);
  const [cookie] = (await me.context.cookies()).filter((c) => c.name === "__Host-in");
  assert.deepEqual([cookie.httpOnly, cookie.secure, cookie.sameSite, cookie.path], [true, true, "Lax", "/"]);
  assert.ok(Math.abs(cookie.expires - s.now - 30 * DAY) < 60);
  await me.press("Add this computer");
  assert.equal(await me.heading(), "Your computer is in");
  assert.equal((await computer.ask("pass")).status, 200);
  await me.press("Your account", "link");
  const row = me.page.locator("details");
  assert.match(await row.locator("summary").innerText(), new RegExp(`${words}[\\s\\S]*last used today[\\s\\S]*Remove`));
  await row.locator("summary").click();
  assert.match(await row.innerText(), /Keep it[\s\S]*within three days/);
  await row.locator("summary").click();
  assert.equal(await me.page.getByRole("button", { name: `Remove ${words}` }).isVisible(), false, "Keep it closes it again");
  await row.locator("summary").click();
  await me.press(`Remove ${words}`);
  await me.page.getByText("None yet.").waitFor();
  assert.equal((await computer.ask("pass")).code, "computer");
  await me.done();
});

test("a no, a used link, and no at GitHub", async () => {
  const me = await person(), { link } = await me.link();
  await me.open("/");
  await me.press("Continue with GitHub", "link");
  await me.page.click("#no");
  assert.equal(await me.heading(), "You’re not signed in");
  await me.press("Try again", "link");
  await me.page.click("#yes");
  await me.page.waitForURL(`${origin}/account`);
  assert.equal(await me.heading(), "Your account");
  await me.open(link);
  await me.press("Don’t add it");
  assert.equal(await me.heading(), "Nothing was added");
  await me.open(link);
  assert.equal(await me.heading(), "This link has run out");
  await me.done();
});

test("deleting asks first, and then there is nothing to go back to", async () => {
  const me = await person();
  await me.open("/");
  await me.signIn();
  await me.press("Delete your account", "link");
  assert.equal(await me.heading(), "Delete your account?");
  await me.press("Keep it", "link");
  assert.equal(await me.heading(), "Your account");
  await me.press("Delete your account", "link");
  await me.press("Delete it");
  await me.page.getByText("Your account is deleted").first().waitFor();
  assert.equal((await me.context.cookies()).filter((c) => c.name === "__Host-in").length, 0);
  await me.page.goBack();
  await me.page.reload();
  assert.equal(await me.heading(), "Reach your computer from anywhere.");
  assert.equal(s.db.rows("SELECT * FROM people").length, 0);
  await me.done();
});

test("another website can neither press a button here nor begin a sign-in", async () => {
  const me = await person();
  await me.open("/");
  await me.signIn();
  await me.page.goto("https://evil.example.org/");
  await me.page.click("button");
  assert.equal(await me.heading(), "That didn’t come from here");
  await me.open("/");
  assert.equal(await me.heading(), "Your account");
  await me.press("Sign out");
  await me.page.goto("https://evil.example.org/");
  await me.page.click("a");
  assert.equal(await me.heading(), "Reach your computer from anywhere.", "the page with the button, not GitHub");
  assert.equal(s.db.rows("SELECT * FROM signins").length, 0);
  await me.done();
});

test("all of it can be done with the keyboard, and one sees where one is", async () => {
  const me = await person(), { computer, link } = await me.link(), key = me.page.keyboard;
  const tab = ENGINE === "webkit" ? "Alt+Tab" : "Tab"; // Safari's own setting: Tab alone goes through fields only
  const to = async (name) => {
    for (let i = 0; i < 12; i++) {
      await key.press(tab);
      const at = await me.page.evaluate(() => { const n = document.activeElement, c = getComputedStyle(n); return { name: n.innerText?.trim() || n.querySelector("img")?.alt, ring: c.outlineStyle === "solid" && parseFloat(c.outlineWidth) >= 3 }; });
      assert.ok(at.ring, `${at.name} has no ring around it`);
      if (at.name.includes(name)) return;
    }
    assert.fail(`the keyboard doesn't get to ${name}`);
  };
  await me.open(link);
  await to("Continue with GitHub");
  await key.press("Enter");
  await me.page.click("#yes");
  await me.page.locator(".words").waitFor();
  await to("Add this computer");
  await key.press("Enter");
  await me.page.getByText("Your computer is in").first().waitFor();
  await me.open("/");
  await to(wordsOf(computer.key));
  await key.press("Space");
  await to(`Remove ${wordsOf(computer.key)}`);
  await key.press("Enter");
  await me.page.getByText("None yet.").waitFor();
  await me.done();
});

test("two people pick their names, connect, and one ends it, with the keyboard alone", async () => {
  const me = await person(), key = me.page.keyboard, { page } = me;
  await me.open("/");
  await me.signIn();
  await me.press("Pick a user name", "link");
  await page.getByLabel("User name").focus();
  await key.type("a b"); await key.press("Enter");
  await page.getByText("It takes 3 to 20 letters").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "handle", "one goes on right in the field");
  assert.equal(await page.getByLabel("User name").inputValue(), "a b");
  await page.getByLabel("User name").fill("Ada"); await key.press("Enter");
  await page.getByText("@ada", { exact: true }).waitFor();
  const bob = await known(s, "bob", 7);
  await page.getByLabel("Their user name").focus();
  await key.type("bob"); await key.press("Enter");
  await page.getByRole("button", { name: "Take back what you asked @bob" }).waitFor();
  assert.equal(await bob.about("accept", "ada"), "done");
  await page.reload();
  const row = page.locator("details", { hasText: "@bob" }).locator("summary");
  await row.focus(); await key.press("Enter");
  await page.getByRole("button", { name: "End connection with @bob" }).focus();
  await key.press("Enter");
  await page.getByText("Nobody yet.").waitFor();
  assert.deepEqual((await bob.people()).people, []);
  await me.done();
});

// ---------- every page at every width ----------

const today = Math.floor(Date.UTC(2026, 11, 28) / 1000 / DAY), set = { site: SITE, providers: ["github"], news: "" };
const mine = { by: "github", who: "583231", name: "octocat", ticket: "4071-5529-8013-3366-2094", since: today - 41, last: today, until: null, today };
const computers = [{ key: "a", words: "amber falcon", since: today - 41, last: today }, { key: "b", words: "evergreen accordion", since: today - 9, last: today - 1 }];
const signins = [{ what: "web", since: today, last: today, here: 1 }, { what: "ios", since: today - 41, last: today }];
const one = (name, ago) => ({ id: name ?? "gone", name, since: today - ago });
const around = { handle: "ada", named: today - 40, people: [one("bob", 30), one("carol-from-work", 2)], asks: [one("dave", 0)], asked: [one("eve-2", 12)], blocked: [one("mallory", 9), one(null, 50)], more: 12 };
Object.assign(samples, {
  "signed-out": pages.signedOut(set), "add-signed-out": pages.addSignedOut(set, { ask: "x" }), "both-ways-in": pages.signedOut({ ...set, providers: ["github", "apple"] }),
  add: pages.add(set, { ask: "x", words: "amber falcon", ...mine }), "add-long": pages.add(set, { ask: "x", words: "evergreen accordion", ...mine, name: "w".repeat(39) }),
  added: pages.added(set, { words: "evergreen accordion" }), "not-added": pages.notAdded(set), "still-in": pages.stillIn(set, { words: "evergreen accordion" }), taken: pages.taken(set), "run-out": pages.runOut(set), full: pages.full(set, { most: 20 }),
  account: pages.account(set, { ...mine, computers, signins }), "account-new": pages.account(set, { ...mine, since: today, computers: [], signins: signins.slice(0, 1) }),
  "account-long": pages.account({ ...set, news: "The terms changed on February 1, 2027." }, { ...mine, name: "w".repeat(39), until: today + 76, computers: Array.from({ length: 20 }, (_, i) => ({ key: String(i), words: "evergreen accordion", since: today - 200, last: today - 100 })), signins }),
  "account-people": pages.account(set, { ...mine, ...around, computers, signins }), "account-people-long": pages.account(set, { ...mine, ...around, handle: "w".repeat(20), named: today, people: [one("w".repeat(20), 200)], asks: [one("m".repeat(20), 3)], computers, signins }),
  name: pages.name(set, { handle: null, to: "/account" }), "name-taken": pages.name(set, { handle: "ada", to: "/account", typed: "w".repeat(20), no: "taken" }), "name-bad": pages.name(set, { handle: null, to: "/account", typed: "a b", no: "bad" }),
  "name-soon": pages.name(set, { handle: "w".repeat(20), to: "/account", next: today + 6 }), "not-asked": pages.notAsked(set, { typed: "a b", no: "bad" }), "not-asked-many": pages.notAsked(set, { typed: "bob", no: "many", of: "asked" }), "not-asked-nameless": pages.notAsked(set, { typed: "bob", no: "handle" }),
  "add-named": pages.add(set, { ask: "x", words: "amber falcon", ...mine, handle: "ada" }),
  delete: pages.remove(set), deleted: pages.removed(set), ...Object.fromEntries(["declined", "away", "late", "often", "ours", "foreign", "nothing"].map((kind) => [kind, pages.trouble(set, kind)])),
});
const SIZES = [[320, 568], [390, 844], [768, 1024], [844, 390], [1024, 768], [1440, 900], [1920, 1080], [640, 400]];

for (const name of Object.keys(samples)) test(`${name}: nothing sticks out or is too small at any width, by day and by night, and axe finds nothing`, async () => {
  const bad = [], me = await person({ bypassCSP: true, hasTouch: true }), { page } = me; // CSP: axe has to be put into the page
  await me.open(`/sample/${name}`);
  await page.evaluate(() => document.fonts.ready);
  for (const open of name.startsWith("account") && !name.endsWith("new") ? [false, true] : [false]) {
    if (open) await page.locator("summary").first().click();
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      const out = await overflow(page);
      if (out.length) bad.push(`${width}: ${out.join("; ")}`);
      bad.push(...await page.evaluate((w) => [...document.querySelectorAll("button, a[href], summary")].filter((n) => !n.closest("p:not(:has(> .btn))")).map((n) => [n, n.getBoundingClientRect()])
        .filter(([, r]) => r.width && (r.height < 43.5 || r.width < 43.5)).map(([n, r]) => `${w}: ${n.innerText || n.className} is ${Math.round(r.width)}x${Math.round(r.height)}`), width));
      if (SHOTS) for (const colorScheme of ["light", "dark"]) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: path.join(SHOTS, `${ENGINE}-${name}${open ? "-open" : ""}-${width}-${colorScheme === "light" ? "day" : "night"}.png`), fullPage: true }); }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    const out = await overflow(page);
    if (out.length) bad.push(`letters at 200%: ${out.join("; ")}`);
    await page.evaluate(() => document.head.lastElementChild.remove());
    for (const width of [390, 1440]) for (const colorScheme of ["light", "dark"]) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      bad.push(...(await page.evaluate(async (src) => {
        if (!window.axe) window.eval(src);
        const r = await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] });
        return r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`).join(", ")}`);
      }, AXE)).map((f) => `axe, ${width}, ${colorScheme}: ${f}`));
    }
  }
  assert.deepEqual(bad, [], name);
  await me.done();
});
