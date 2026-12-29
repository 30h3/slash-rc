#!/usr/bin/env node
// The service in Cloudflare's own runtime and with its own database, on this computer: node accounts/test/workerd.mjs
//
// Everything else in this folder runs on Node and SQLite. This shows that it's the same there: wrangler builds the Worker as it would to deploy
// it, and runs it with `dev --local`. It takes wrangler from site/cloudflare, asks nobody for anything, and leaves nothing running. GitHub is the
// stand-in from support.mjs.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { publicKey, readInvite } from "../../relay/src/admission.mjs";
import { Browser, Computer, D1, DAY, Phone, RELAY_KEY, household, service, sleep } from "./support.mjs";

const at = (file) => fileURLToPath(new URL(file, import.meta.url)), wrangler = at("../../site/cloudflare/node_modules/.bin/wrangler");
if (!fs.existsSync(wrangler)) { console.error("wrangler is missing: npm ci --prefix site/cloudflare"); process.exit(1); }
const [port, inspector, githubs] = [20122, 20123, 20124], origin = `http://127.0.0.1:${port}`;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-workerd-")), state = path.join(home, "state"), log = path.join(home, "log.txt");
const env = { PATH: process.env.PATH, HOME: home, CI: "1", WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" };

// The config as it is, with this computer's places and made-up secrets.
const s = service({ ORIGIN: origin }), config = JSON.parse(fs.readFileSync(at("../wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
const file = path.join(home, "wrangler.json"), github = new URL(`http://127.0.0.1:${githubs}`).origin;
delete config.$schema;
delete config.secrets;
fs.writeFileSync(file, JSON.stringify({
  ...config, main: at("../src/accounts.mjs"), routes: undefined, build: { command: `node ${JSON.stringify(at("../build.mjs"))}` }, assets: { directory: at("../public") },
  d1_databases: [{ ...config.d1_databases[0], migrations_dir: at("../migrations") }],
  vars: { ...config.vars, ORIGIN: s.env.ORIGIN, SITE: s.env.SITE, APPS: s.env.APPS, SIGN: s.env.SIGN, SEAL: s.env.SEAL, TICKET: s.env.TICKET, GITHUB: s.env.GITHUB, GITHUB_SITE: github, GITHUB_API: github },
}));
execFileSync(process.execPath, [at("../build.mjs")]);
const run = (...args) => execFileSync(wrangler, [...args, "-c", file], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const rows = (sql) => JSON.parse(run("d1", "execute", "DB", "--local", "--persist-to", state, "--json", "--command", sql))[0].results;

// GitHub, where the Worker can reach it.
const hub = http.createServer(async (req, res) => {
  const parts = [];
  for await (const part of req) parts.push(part);
  const body = Buffer.concat(parts).toString(), answer = await s.github.fetch(`https://${/^\/login/.test(req.url) ? "" : "api."}github.com${req.url}`, { ...(req.method !== "GET" && { method: req.method, body }), headers: req.headers, redirect: "manual" });
  res.writeHead(answer.status).end(await answer.text());
}).listen(githubs, "127.0.0.1");

run("d1", "migrations", "apply", "DB", "--local", "--persist-to", state);
const out = fs.openSync(log, "w");
const worker = spawn(wrangler, ["dev", "-c", file, "--local", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(inspector), "--test-scheduled", "--show-interactive-dev-session=false", "--persist-to", state], { env, detached: true, stdio: ["ignore", out, out] });
let failed = true;
try {
  for (let i = 0; ; i++) {
    if (await fetch(origin).then((r) => r.ok, () => false)) break;
    if (i > 120 || worker.exitCode !== null) throw new Error(`it didn't start:\n${fs.readFileSync(log, "utf8").slice(-3000)}`);
    await sleep(250);
  }

  // The same people as in the other tests, but by way of the network. The clock is the real one.
  s.now = Math.floor(Date.now() / 1000);
  s.ask = async (method, where, { headers = {}, body } = {}) => {
    const res = await fetch(new URL(where, origin), { method, headers, body, redirect: "manual" });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, get json() { return JSON.parse(text); }, get code() { return JSON.parse(text).error.code; }, title: /<title>(.*?) · slash-rc Cloud<\/title>/.exec(text)?.[1] };
  };
  const visit = s.github.visit.bind(s.github);
  s.github.visit = (address, options) => visit(address.replace(github, "https://github.com"), options);
  const step = async (name, does) => { await does(); console.log(`✔ ${name}`); };
  const good = (pass) => readInvite(pass, publicKey(RELAY_KEY))?.good;
  const b = new Browser(s);
  let phone, computer;

  await step("the files come from Cloudflare, the pages from the Worker, with their headers", async () => {
    // From "/" Cloudflare itself sends people on: the Worker would say 303, and isn't asked.
    const first = await fetch(origin, { redirect: "manual" });
    assert.deepEqual([first.status, first.headers.get("location"), first.headers.get("cache-control")], [302, "/account", null]);
    for (const [name, type] of [["look.css", "text/css"], ["pages.css", "text/css"], ["mark.png", "image/png"], ["fonts/panel-reference-bold.woff2", "font/woff2"], ["favicon.ico", /icon/]]) {
      const res = await fetch(`${origin}/${name}`);
      assert.equal(res.status, 200, name);
      assert.match(res.headers.get("content-type"), new RegExp(type), name);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff", name);
    }
    const page = await b.open("/");
    assert.equal(page.title, "Sign in");
    assert.match(page.headers.get("content-security-policy"), /^default-src 'none'/);
  });
  await step("the app signs in, and a claim brings a computer in with a pass that the relay takes", async () => {
    ({ phone, computer } = await household(s));
    assert.equal((await phone.ask("GET", "/v1/me")).json.name, "octocat");
    assert.equal(good((await computer.ask("pass")).json.pass), true);
  });
  await step("a computer's link, written down nowhere, a sign-in in a browser, a yes, and the computer leaves", async () => {
    const before = rows("SELECT count(*) AS n FROM once")[0].n, second = new Computer(s), link = await second.link();
    await new Computer(s).link();
    assert.equal(rows("SELECT count(*) AS n FROM once")[0].n, before, "nothing is written for a link");
    assert.equal((await b.signIn(link)).title, "Add this computer?");
    assert.equal((await b.press(link)).title, "Your computer is in");
    const { pass, name, by } = (await second.ask("pass")).json;
    assert.deepEqual([good(pass), name, by], [true, "octocat", "github"]);
    assert.equal((await b.open("/")).text.match(/name="computer"/g).length, 2);
    assert.equal((await second.ask("leave")).status, 204, "it leaves by itself");
    assert.deepEqual([(await second.ask("pass")).status, (await second.ask("leave")).status], [404, 404]);
    assert.equal((await b.open("/")).text.match(/name="computer"/g).length, 1);
  });
  await step("a way back from GitHub is good once, also with a new code", async () => {
    const c = new Browser(s), away = (await c.ask("GET", "/in/github?to=/")).headers.get("location"), [first, second] = [1, 2].map(() => s.github.visit(away));
    assert.equal((await c.open(first)).title, "Your account");
    const again = await c.open(second);
    assert.deepEqual([again.status, again.title], [400, "That took too long"]);
  });
  await step("of two at once only one gets a claim, a code or a link", async () => {
    for (let i = 0; i < 5; i++) {
      const claim = await phone.claim(), both = await Promise.all([1, 2].map(() => new Computer(s).ask("computers", { claim })));
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 404]);
    }
    const code = await new Phone(s).code(), twice = await Promise.all([1, 2].map(() => s.api("POST", "/v1/signin", code)));
    assert.deepEqual(twice.map((r) => r.status).sort(), [200, 404]);
  });
  await step("wrong signatures, keys and clocks are refused as they are on Node", async () => {
    assert.equal((await computer.ask("pass", { signed: { what: "asks" } })).code, "proof");
    assert.equal((await computer.ask("pass", { as: { proof: "A".repeat(86) } })).code, "proof");
    assert.equal((await computer.ask("pass", { as: { key: "A".repeat(43) } })).code, "bad");
    assert.equal((await computer.ask("pass", { signed: { at: s.now - 400 } })).code, "clock");
    assert.equal((await computer.ask("pass", { as: { more: "x".repeat(5000) } })).code, "size");
  });
  await step("ten links in a minute from one address, and then no more", async () => {
    const codes = [];
    for (let i = 0; i < 12; i++) codes.push((await new Computer(s).ask("asks")).status);
    assert.ok(codes.includes(429), codes.join());
  });
  await step("the clearing up runs, takes nothing too early, and leaves nothing for longer", async () => {
    const at = async (time) => assert.equal((await fetch(`${origin}/cdn-cgi/handler/scheduled?cron=*/10+*+*+*+*&time=${time * 1000}`)).status, 200);
    const left = () => Object.values(rows("SELECT (SELECT count(*) FROM people) AS a, (SELECT count(*) FROM computers) AS b, (SELECT count(*) FROM signins) AS c, (SELECT count(*) FROM once) AS d")[0]), all = left(), apps = rows("SELECT count(*) AS n FROM signins WHERE what = 'ios'")[0].n;
    await at(s.now - 600);
    assert.deepEqual(left(), all);
    await at(s.now + 700);
    assert.deepEqual(left(), [...all.slice(0, 3), 0]);
    await at((Math.floor(s.now / DAY) + 31) * DAY);
    assert.deepEqual(left(), [all[0], all[1], apps, 0], "the browsers' sign-ins, not the app's");
    assert.equal((await b.open("/")).title, "Sign in");
    await b.signIn("/");
  });
  await step("six ways back from GitHub in a minute from one address, and then no more", async () => {
    const c = new Browser(s), state = new URL((await c.ask("GET", "/in/github?to=/")).headers.get("location")).searchParams.get("state"), before = s.github.asked.length, codes = [];
    for (let i = 0; i < 8; i++) codes.push((await c.ask("GET", `/in/github/back?${new URLSearchParams({ code: `made-up-${i}`, state })}`)).status);
    assert.ok(codes.includes(429) && s.github.asked.length - before <= 6, codes.join());
  });
  await step("deleting the account leaves nothing of it in any table", async () => {
    assert.equal((await b.press("/delete")).title, "Your account is deleted");
    assert.deepEqual(rows("SELECT (SELECT count(*) FROM people) AS people, (SELECT count(*) FROM computers) AS computers, (SELECT count(*) FROM signins) AS signins, (SELECT count(*) FROM once WHERE person IS NOT NULL) AS begun"), [{ people: 0, computers: 0, signins: 0, begun: 0 }]);
    assert.equal((await computer.ask("pass")).code, "computer");
  });
  assert.equal(s.github.tokens.size, 0);
  const said = fs.readFileSync(log, "utf8");
  assert.doesNotMatch(said, /octocat|583231|gho_|rc1\.|Error|✘/, "nothing in its log about anybody, and no error");
  assert.ok(new D1(), "and the stand-in has the same tables");
  failed = false;
} catch (err) {
  console.error(err);
  console.error(fs.readFileSync(log, "utf8").slice(-2500));
} finally {
  try { process.kill(-worker.pid, "SIGTERM"); } catch { /* over already */ }
  hub.close();
  hub.closeAllConnections();
}
console.log(failed ? `✖ failed; its log is ${log}` : "All as on Node.");
process.exitCode = failed ? 1 : 0;
