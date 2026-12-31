#!/usr/bin/env node
// The service in Cloudflare's own runtime and with its own database, on this computer: node accounts/test/workerd.mjs
//
// Everything else in this folder runs on Node and SQLite. This shows that it's the same there: wrangler builds the Worker as it would to deploy
// it, and runs it with `dev --local`. It takes wrangler from site/cloudflare, asks nobody for anything, and leaves nothing running. GitHub and Apple are
// the stand-ins from support.mjs, and in place of Apple's logo there are two empty pictures.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { publicKey, readInvite } from "../../relay/src/admission.mjs";
import { claimOf, readCode, writeCode } from "../../web/pair-code.js";
import { LOGO, build } from "../build.mjs";
import { sqlFor } from "../people.mjs";
import { APPLE, Browser, Computer, D1, DAY, RELAY_KEY, connect, household, known, service, sleep } from "./support.mjs";

const at = (file) => fileURLToPath(new URL(file, import.meta.url)), wrangler = at("../../site/cloudflare/node_modules/.bin/wrangler");
if (!fs.existsSync(wrangler)) { console.error("wrangler is missing: npm ci --prefix site/cloudflare"); process.exit(1); }
const [port, inspector, githubs] = [20122, 20123, 20124], origin = `http://127.0.0.1:${port}`;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-workerd-")), state = path.join(home, "state"), log = path.join(home, "log.txt");
const env = { PATH: process.env.PATH, HOME: home, CI: "1", WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true", CLOUDFLARE_CF_FETCH_ENABLED: "false" };

// The config as it is, with this computer's places and made-up secrets.
const s = service({ ORIGIN: origin, APPLE }), config = JSON.parse(fs.readFileSync(at("../wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
const file = path.join(home, "wrangler.json"), github = new URL(`http://127.0.0.1:${githubs}`).origin;
delete config.$schema;
delete config.secrets;
for (const name of LOGO) fs.writeFileSync(path.join(home, name), "<svg xmlns='http://www.w3.org/2000/svg'/>");
fs.writeFileSync(file, JSON.stringify({
  ...config, main: at("../src/accounts.mjs"), routes: undefined, build: { command: `node ${JSON.stringify(at("../build.mjs"))}` }, assets: { ...config.assets, directory: build(path.join(home, "files"), home) },
  d1_databases: [{ ...config.d1_databases[0], migrations_dir: at("../migrations") }],
  vars: { ...config.vars, ORIGIN: s.env.ORIGIN, SITE: s.env.SITE, APPS: s.env.APPS, SIGN: s.env.SIGN, SEAL: s.env.SEAL, TICKET: s.env.TICKET, GITHUB: s.env.GITHUB, GITHUB_SITE: github, GITHUB_API: github, APPLE, APPLE_SITE: github },
}));
const run = (...args) => execFileSync(wrangler, [...args, "-c", file], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const rows = (sql) => JSON.parse(run("d1", "execute", "DB", "--local", "--persist-to", state, "--json", "--command", sql))[0].results;

// GitHub and Apple, where the Worker can reach them.
const hub = http.createServer(async (req, res) => {
  const parts = [];
  for await (const part of req) parts.push(part);
  const body = Buffer.concat(parts).toString(), [them, host] = /^\/auth\//.test(req.url) ? [s.apple, "appleid.apple.com"] : [s.github, /^\/login/.test(req.url) ? "github.com" : "api.github.com"], answer = await them.fetch(`https://${host}${req.url}`, { ...(req.method !== "GET" && { method: req.method, body }), headers: req.headers, redirect: "manual" });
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
  s.time = { get now() { return Date.now(); }, clock: () => Date.now(), sleep: (ms, signal) => new Promise((done) => { const timer = setTimeout(done, ms); signal?.addEventListener("abort", () => { clearTimeout(timer); done(); }, { once: true }); }) };
  s.apple.time = s.time;
  s.ask = async (method, where, { headers = {}, body, from = s.from } = {}) => {
    const res = await fetch(new URL(where, origin), { method, headers: { "cf-connecting-ip": from, ...headers }, body, redirect: "manual" });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, get json() { return JSON.parse(text); }, get code() { return JSON.parse(text).error.code; }, title: /<title>(.*?) · slash-rc Cloud<\/title>/.exec(text)?.[1] };
  };
  for (const [them, site] of [[s.github, "https://github.com"], [s.apple, "https://appleid.apple.com"]]) { const visit = them.visit.bind(them); them.visit = (address, options) => visit(address.replace(github, site), options); }
  const step = async (name, does) => { await does(); console.log(`✔ ${name}`); };
  const good = (pass) => readInvite(pass, publicKey(RELAY_KEY))?.good;
  const b = new Browser(s);
  // One address has six ways back from GitHub in a minute. All steps before the one that counts them take no more together, so each signs in only if it has to.
  let phone, computer, app;

  await step("the files come from Cloudflare, the pages from the Worker, with their headers", async () => {
    // From "/" Cloudflare itself sends people on: the Worker would say 303, and isn't asked.
    const first = await fetch(origin, { redirect: "manual" });
    assert.deepEqual([first.status, first.headers.get("location"), first.headers.get("cache-control")], [302, "/account", null]);
    for (const page of ["terms", "privacy"]) {
      const to = await fetch(`${origin}/${page}`, { redirect: "manual" });
      assert.deepEqual([to.status, to.headers.get("location")], [302, `${config.vars.SITE}/${page}`]);
    }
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
  await step("the web app signs in from its own page, and its requests are answered there and nowhere else", async () => {
    app = s.webApp();
    const { hash } = new URL(await app.goes()), both = await Promise.allSettled([1, 2].map(() => app.account.finish(hash)));
    assert.deepEqual(both.map((one) => one.value ?? one.reason.code).sort((one) => (one === "code" ? 1 : -1)), [{ name: "octocat", by: "github", computers: 1, why: "" }, "code"], "of two at once only one gets a code");
    assert.equal((await app.account.me()).computers, 1);
    const own = new URL(s.env.APPS.web).origin, asks = (from) => s.ask("POST", "/v1/look", { headers: { origin: from, "content-type": "text/plain" }, body: "{}" }), [good, bad] = [await asks(own), await asks("https://example.org")];
    assert.deepEqual([good.code, good.headers.get("access-control-allow-origin"), bad.code, bad.headers.get("access-control-allow-origin"), bad.headers.get("vary")], ["signin", own, "origin", null, "Origin"]);
  });
  await step("a computer is in by its code alone, once a phone said yes, and no other computer with that claim", async () => {
    const shown = s.computer(), other = s.computer(), secret = new Uint8Array(32).fill(5), claim = claimOf(secret), code = readCode(writeCode("https://app.example.invalid/", "r".repeat(22), secret, shown.key));
    assert.equal((await shown.ask("computers", { claim })).code, "claim");
    await app.account.addComputer(code);
    assert.equal((await other.ask("computers", { claim })).code, "claim");
    assert.equal((await shown.ask("computers", { claim })).json.name, "octocat");
    await app.account.addComputer(code);
    assert.equal((await shown.ask("leave")).status, 204);
    assert.equal((await shown.ask("computers", { claim })).code, "claim", "and it doesn't come back with it");
  });
  await step("a phone at the door is let in with its number, and nothing of that stays", async () => {
    const seen = {}, codes = [`https://app.example.invalid/#c=1.${"r".repeat(22)}.${"s".repeat(43)}`];
    const stands = app.account.door({ name: "iPad", onNumber: (n) => { seen.number ??= n; } }).stand();
    while (!seen.number) await sleep(50);
    await sleep(1500);
    const x = computer.opener(), typed = Date.now();
    await assert.rejects(x.letIn(seen.number === "123456" ? "123457" : "123456", () => {}), { code: "wrong" });
    assert.deepEqual(await x.letIn(seen.number, async (_, more) => more({ codes })), { name: "iPad", got: 1 });
    assert.deepEqual(await stands, { from: "studio", codes: [codes[0].slice(28)], missing: [], whole: true });
    console.log(`  (a wrong number and then the right one: ${((Date.now() - typed) / 1000).toFixed(1)} s, ${[...app.asked, ...computer.asked].filter((one) => one.at >= typed).length} requests)`);
    await sleep(300);
    const [left] = rows("SELECT gone, until FROM doors");
    assert.ok(left.gone === 1 && left.until <= Date.now() / 1000 + 61, "a minute, for the last word");
    assert.deepEqual((await computer.ask("look")).json, { doors: [], handle: null, guests: [] });
  });
  await step("whoever waits hears what is new within a second, or after 25 that there is nothing", async () => {
    const door = "d".repeat(22), visit = "v".repeat(22), talk = (wait, have = []) => phone.ask("POST", "/v1/doors/talk", { door, say: [], have, wait });
    assert.equal((await phone.ask("POST", "/v1/doors", { door })).status, 204);
    let from = Date.now();
    assert.deepEqual((await talk(25)).json, { said: [] });
    assert.ok(Math.abs(Date.now() - from - 25000) < 1500, `${Date.now() - from} ms`);
    const hears = talk(25);
    await sleep(1000);
    from = Date.now();
    await computer.visits({ say: [[door, visit, 0, "h".repeat(44)]], have: [], wait: 0 });
    assert.deepEqual((await hears).json, { said: [[visit, "h".repeat(44)]] });
    assert.ok(Date.now() - from < 1500, `${Date.now() - from} ms`);
    // Both sides, a device that isn't in the account, more than there is room for, and a last word.
    const own = (n, text) => computer.visits({ say: text ? [[door, visit, n, text]] : [], have: [[door, visit, 0]], wait: 0 }), stranger = new Computer(s);
    assert.deepEqual((await talk(0, [[visit, 1]])).json, { said: [] });
    await phone.ask("POST", "/v1/doors/talk", { door, say: [[visit, 0, "eins"]], have: [[visit, 1]], wait: 0 });
    assert.deepEqual((await own()).json, { said: [[visit, "eins"]], gone: [], full: [] });
    assert.equal((await stranger.visits({ say: [], have: [[door, visit, 0]], wait: 0 })).code, "computer");
    const more = ["x", "y", "z"].map((one) => one.repeat(22));
    assert.deepEqual((await computer.visits({ say: more.map((one) => [door, one, 0, "h".repeat(44)]), have: more.map((one) => [door, one, 0]), wait: 0 })).json, { said: [], gone: [], full: [more[2]] });
    assert.equal((await phone.ask("POST", "/v1/doors/leave", { door, say: [[visit, 1, "bye"]] })).status, 204);
    assert.deepEqual((await computer.visits({ say: [], have: [[door, visit, 1]], wait: 25 })).json, { said: [[visit, "bye"]], gone: [], full: [] });
    assert.equal((await phone.ask("POST", "/v1/doors", { door: "e".repeat(22) })).status, 204);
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
  await step("with Apple: its button, a browser, the iPhone app without a page, and one account for both", async () => {
    const c = new Browser(s), own = s.phone(), { from } = s;
    s.from = "192.0.2.77"; // another address, because there are six ways back a minute for each
    assert.match((await c.open("/")).text, /<img src="\/apple-white\.svg" alt=""><\/picture>Continue with Apple<\/a>/);
    assert.equal((await c.signIn("/", null, "apple")).title, "Pick a user name");
    assert.match((await c.open("/")).text, /Signed in with Apple as <b>[a-z]+-[a-z]+<\/b>\./);
    const { name, by, computers } = (await own.signInByApple()).json;
    assert.deepEqual([rows("SELECT name FROM people WHERE by = 'apple'"), by, computers], [[{ name }], "apple", 0]);
    s.apple.lies = { nonce: "another" };
    assert.equal((await new Browser(s).signIn("/", null, "apple")).title, "That didn’t work");
    assert.match((await c.press("/delete")).text, /Apple still lists slash-rc/);
    s.from = from;
  });
  await step("user names, two people who connect, and a guest whose number is typed at the owner's computer", async () => {
    const { from } = s, person = s.github.person;
    s.from = "192.0.2.79";
    const ada = await known(s, "ada", 1), bob = await known(s, "bob", 2), guest = { of: "ada", as: "bob" }, app = s.webApp();
    assert.equal((await bob.phone.ask("POST", "/v1/handle", { handle: "ada" })).code, "soon");
    assert.equal((await phone.ask("POST", "/v1/handle", { handle: "ada" })).code, "taken");
    assert.deepEqual((await phone.ask("POST", "/v1/handle", { handle: "adm1n-team" })).json.error, { code: "taken", why: "unfit" });
    assert.equal((await bob.phone.ask("POST", "/v1/doors", { door: "x".repeat(22), ...guest })).code, "person");
    await connect(ada, bob);
    const [{ id }] = (await ada.people()).people;
    assert.deepEqual((await bob.computer.ask("people")).json.people.map((one) => [one.id, one.name]), [[id, "ada"]]);
    await app.signIn({ id: 2, login: "bob-there" });
    let number;
    const shown = new Promise((done) => { app.shows = done; }), door = app.account.door({ name: "iPad", guest, onNumber: (n) => { number ??= n; app.shows(); } }), into = door.stand();
    await shown;
    const got = await ada.computer.opener({ guest }).letIn(number, async (_, more) => more({ codes: ["https://app.example.invalid/#c=1.x.y"] }));
    assert.deepEqual([got, (await into).codes], [{ name: "iPad", got: 1, guest: { id, as: "bob" } }, ["#c=1.x.y"]]);
    assert.equal(await ada.about("block", "bob"), "done");
    assert.deepEqual([(await bob.people()).people, await bob.about("ask", "ada"), (await ada.people()).asks], [[], "asked", []]);    const eve = await known(s, "eve", 3), returns = await (async () => { assert.equal((await bob.phone.ask("DELETE", "/v1/me")).status, 204); return household(s, { id: 2, login: "bob-there" }); })();
    assert.equal((await returns.phone.ask("POST", "/v1/handle", { handle: "bob-2" })).code, "soon", "the seven days count for the person");
    rows("DELETE FROM picked");
    assert.equal((await returns.phone.ask("POST", "/v1/handle", { handle: "bob-2" })).status, 200);
    for (const one of [returns, eve]) assert.deepEqual((await one.phone.ask("POST", "/v1/people/ask", { name: "ada" })).json, { is: "asked" });
    const heard = await ada.people();
    assert.deepEqual([heard.asks.map((one) => one.name), heard.more, heard.blocked.map((one) => one.name)], [["eve"], 0, [null]], "the block holds");
    await ada.about("decline", "eve"); await eve.about("cancel", "ada"); await eve.about("ask", "ada");
    assert.deepEqual((await ada.people()).asks, [], "and so does a no");
    assert.equal((await ada.phone.ask("POST", "/v1/people/unblock", { id: heard.blocked[0].id })).status, 204);
    // What whoever runs the service does with accounts/people.mjs, all statements in one go as there.
    run("d1", "execute", "DB", "--local", "--persist-to", state, "--command", sqlFor("rename", "eve"));
    assert.match((await eve.people()).handle, /^user-[0-9a-f]{8}$/);
    assert.equal((await eve.phone.ask("POST", "/v1/handle", { handle: "eve" })).code, "taken");
    assert.equal((await eve.phone.ask("POST", "/v1/handle", { handle: "eve-2" })).status, 200);
    run("d1", "execute", "DB", "--local", "--persist-to", state, "--command", sqlFor("shut", "eve-2"));
    assert.equal((await eve.computer.ask("pass")).code, "over");
    rows("DELETE FROM handles WHERE until > 90000000");
    for (const one of [ada, returns, eve]) assert.equal((await one.phone.ask("DELETE", "/v1/me")).status, 204);
    assert.deepEqual(rows("SELECT (SELECT count(*) FROM requests) + (SELECT count(*) FROM connected) + (SELECT count(*) FROM blocked) + (SELECT count(*) FROM refused) AS n, (SELECT count(*) FROM handles WHERE person IS NULL AND until IS NOT NULL) AS names"), [{ n: 0, names: 4 }]);
    Object.assign(s, { from }); s.github.person = person;
  });
  await step("of two at once only one gets a claim", async () => {
    s.from = "192.0.2.78"; // each address has 60 requests a minute
    for (let i = 0; i < 5; i++) {
      const claim = await phone.claim(), both = await Promise.all([1, 2].map(() => new Computer(s).ask("computers", { claim })));
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 404]);
    }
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
    const left = () => Object.values(rows("SELECT (SELECT count(*) FROM people) AS a, (SELECT count(*) FROM computers) AS b, (SELECT count(*) FROM signins) AS c, (SELECT count(*) FROM once) AS d, (SELECT count(*) FROM doors) AS e")[0]), all = left(), apps = rows("SELECT count(*) AS n FROM signins WHERE what <> 'web'")[0].n;
    assert.equal(all[4], 2, "a door, and one that a phone has left");
    await at(s.now - 600);
    assert.deepEqual(left(), all);
    await at(s.now + 700);
    assert.deepEqual(left(), [...all.slice(0, 3), 0, 0]);
    await at((Math.floor(s.now / DAY) + 31) * DAY);
    assert.deepEqual(left(), [all[0], all[1], apps, 0, 0], "the browsers' sign-ins, not the apps'");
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
  // When GitHub refuses, its error code is logged, and nothing else. That happens here if the made-up ones above come in a minute with room for them. And what
  // was wrong with what Apple said.
  const said = fs.readFileSync(log, "utf8").replace(/^.*(github token: bad_verification_code|apple token: wrong_nonce)\S*$/gm, "");
  assert.doesNotMatch(said, /octocat|583231|gho_|001234|eyJ|rc1\.|made-up|Error|ERROR|✘/, "nothing in its log about anybody, and no error");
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
