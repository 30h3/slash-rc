// The pages: nothing in them runs, a stranger's text stays text, and what they need is there. e2e/test/account.test.mjs looks at them in real browsers.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tempDir } from "../../test/support/home.mjs";
import { FILES, LOGO, build } from "../build.mjs";
import * as pages from "../src/pages.mjs";
import { DAY, ORIGIN, SITE, service } from "./support.mjs";

const day = Math.floor(Date.UTC(2026, 10, 17) / 1000 / DAY), set = { site: SITE, providers: ["github"], news: "" };
const me = { by: "github", who: "583231", name: "octocat", ticket: "4071-5529-8013-3366-2094", since: day, last: day, until: null, today: day, computers: [], signins: [{ what: "web", since: day, last: day, here: 1 }] };
const ALL = {
  signedOut: pages.signedOut(set), addSignedOut: pages.addSignedOut(set, { ask: "x" }), add: pages.add(set, { ask: "x", words: "amber falcon", ...me }), added: pages.added(set, { words: "amber falcon" }), notAdded: pages.notAdded(set),
  stillIn: pages.stillIn(set, { words: "amber falcon" }), taken: pages.taken(set), runOut: pages.runOut(set), full: pages.full(set, { most: 20 }), account: pages.account(set, me), remove: pages.remove(set), removed: pages.removed(set, {}),
  busy: pages.account(set, { ...me, computers: [{ key: "k", words: "amber falcon", since: day - 1, last: day - 1 }], signins: [...me.signins, { what: "ios", since: day - 9, last: day - 2 }, { what: "app", since: day - 3, last: day }] }),
  ...Object.fromEntries(["declined", "away", "late", "often", "ours", "foreign", "nothing"].map((kind) => [kind, pages.trouble(set, kind)])),
};

// The same where somebody can also sign in with Apple, or has.
const two = { ...set, providers: ["github", "apple"] }, byApple = { ...me, by: "apple", who: "001234.0123456789abcdef0123456789abcdef.0930", name: "quiet-otter" };
const APPLE = {
  signedOut: pages.signedOut(two), addSignedOut: pages.addSignedOut(two, { ask: "x" }), add: pages.add(two, { ask: "x", words: "amber falcon", ...byApple, computers: 0 }), account: pages.account(two, byApple),
  removed: pages.removed(two, { by: "apple" }), away: pages.trouble(two, "away", { by: "apple", again: "/in/apple?to=%2Faccount" }),
};

test("each page has one heading, a name, a language, and nothing in it that runs or comes from elsewhere", () => {
  for (const [name, text] of [...Object.entries(ALL), ...Object.entries(APPLE)]) {
    assert.match(text, /^<!doctype html>\n<html lang="en">/, name);
    assert.equal(text.match(/<h1>/g).length, 1, name);
    assert.match(text, /<title>[^<]+ · slash-rc Cloud<\/title>/, name);
    assert.match(text, /<meta name="viewport" content="width=device-width, initial-scale=1">/, name);
    assert.doesNotMatch(text, /<script|<iframe|<object|\son\w+=|\sstyle=|<style|javascript:|undefined|NaN|\[object/i, name);
    for (const [, to] of text.matchAll(/(?:href|src|srcset|action)="([^"]*)"/g)) assert.match(to, /^(\/(?!\/)|https:\/\/example\.invalid\/|https:\/\/github\.com\/settings\/applications$|https:\/\/support\.apple\.com\/en-us\/102571$)/, `${name}: ${to}`);
    for (const [form] of text.matchAll(/<form[^>]*>/g)) assert.match(form, /^<form method="post" action="\/[^"]*">$/, name);
  }
  assert.equal(new Set(Object.values(ALL).map((text) => /<title>(.*?)<\/title>/.exec(text)[1])).size, Object.keys(ALL).length - 1, "each says by its name what it is; the account's is there twice");
});

test("wherever somebody signs in, the terms and the privacy page are one line below", () => {
  for (const text of [ALL.signedOut, ALL.addSignedOut]) {
    assert.match(text.replace(/\s+/g, " "), /Continue with GitHub<\/a> <\/div> <p class="small">By signing in you agree to the <a href="https:\/\/example\.invalid\/terms">terms<\/a>\. What we keep is on the <a href="https:\/\/example\.invalid\/privacy">privacy page<\/a>\.<\/p>/);
    assert.match(text, /Free during the beta\./);
  }
});

test("where both ways are open they are equally large and stand together, and where only one is, nothing says Apple", () => {
  for (const text of [APPLE.signedOut, APPLE.addSignedOut]) assert.deepEqual([...text.matchAll(/<a class="(btn lg [^"]*)" href="\/in\/([a-z]+)\?/g)].map((m) => [m[1], m[2]]), [["btn lg primary", "github"], ["btn lg apple", "apple"]]);
  for (const text of Object.values(ALL)) assert.doesNotMatch(text, /apple(?!-touch-icon)|Apple/);
  const css = fs.readFileSync(new URL("../src/pages.css", import.meta.url), "utf8");
  assert.match(css, /\.keys:has\(\.apple\) \.btn \{ min-height: 2\.33em; font-size: var\(--t5\); \}/, "Apple's measures, for every button there");
});

test("a name from GitHub is text, whatever is in it", async () => {
  const s = service(), b = s.browser(), nasty = `<script>alert(1)</script>"'&<img src=x onerror=alert(1)>`, link = await s.computer().link();
  const add = await b.signIn(link, { id: 5, login: `${nasty}\u202e\u0000` }), account = await b.open("/");
  for (const page of [add, account]) {
    assert.ok(page.text.includes("&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;&amp;&lt;img src=x onerror=alert(1)&gt;"));
    assert.doesNotMatch(page.text, /<script|<img src=x|\u202e|\u0000/);
  }
  assert.equal(s.db.rows("SELECT name FROM people")[0].name, nasty, "what can't be seen is left out");
  const long = await s.browser().signIn("/", { id: 6, login: "x".repeat(5000) });
  assert.ok(long.text.includes("x".repeat(100)) && !long.text.includes("x".repeat(101)));
  const none = await s.browser().signIn("/", { id: 7, login: "\u200b" });
  assert.match(none.text, /as <b>7<\/b>/);
});

test("a browser is told to run nothing, to show it in no frame, to keep nothing, and to come back over TLS only", async () => {
  const s = service(), b = s.browser();
  for (const res of [await b.open("/"), await b.signIn(), await b.open("/nothing"), await b.open("/delete")]) {
    assert.equal(res.headers.get("content-security-policy"), "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    for (const [name, value] of Object.entries({ "cache-control": "no-store, no-transform", "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "strict-transport-security": "max-age=31536000", "cross-origin-opener-policy": "same-origin", "content-type": "text/html; charset=utf-8" })) assert.equal(res.headers.get(name), value, name);
  }
  const api = await s.api("GET", "/v1/me");
  assert.deepEqual([api.headers.get("cache-control"), api.headers.get("content-type"), api.headers.get("access-control-allow-origin")], ["no-store, no-transform", "application/json", null]);
});

test("days are said in words, and a sentence for everybody stands on the account's page", () => {
  assert.match(ALL.busy, /added November 16, 2026, last used yesterday/);
  assert.match(ALL.busy, /<b>iPhone<\/b>[^<]*<[^>]*>[^<]*since November 8, 2026, last used November 15, 2026/);
  assert.match(ALL.busy, /<b>The web app<\/b>[^<]*<[^>]*>[^<]*since November 14, 2026, last used today/);
  assert.match(ALL.account, /None yet\./);
  assert.match(pages.account({ ...set, news: "The terms changed on February 1, 2027 & <b>so</b>." }, me), /<p class="note">The terms changed on February 1, 2027 &amp; &lt;b&gt;so&lt;\/b&gt;\.<\/p>/);
  assert.doesNotMatch(ALL.account, /class="note"/);
});

test("everything a page loads is among the files that Cloudflare hands out, and the pages have no colour of their own", () => {
  const logos = tempDir("slash-rc-account-");
  for (const file of LOGO) fs.writeFileSync(path.join(logos, file), "<svg/>");
  const dir = build(tempDir("slash-rc-account-"), logos), css = fs.readFileSync(path.join(dir, "pages.css"), "utf8"), look = fs.readFileSync(path.join(dir, "look.css"), "utf8");
  for (const text of [...Object.values(ALL), ...Object.values(APPLE)]) for (const [, file] of text.matchAll(/(?:<link [^>]*href|<img src|<source srcset)="\/([^"]+)"/g)) assert.ok(fs.existsSync(path.join(dir, file)), file);
  for (const [, file] of look.matchAll(/url\("([^"]+)"\)/g)) assert.ok(fs.existsSync(path.join(dir, file)), file);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\burl\(/i);
  for (const [, name] of css.matchAll(/var\(--([\w-]+)\)/g)) assert.ok(look.includes(`--${name}:`) || css.includes(`--${name}:`), `--${name} is one of the look's`);
  assert.equal(look, fs.readFileSync(new URL("../../web/look.css", import.meta.url), "utf8"));
  assert.ok(ORIGIN && fs.readFileSync(path.join(dir, "_headers"), "utf8").includes("nosniff"));
});

test("the terms and the privacy page, which the app looks for here, are on the website, and the rule in front of the service lets both through", () => {
  const dir = tempDir("slash-rc-account-"), ways = () => fs.readFileSync(path.join(dir, "_redirects"), "utf8").trim().split("\n");
  const all = (site) => ["/ /account 302", `/terms ${site}/terms 302`, `/privacy ${site}/privacy 302`];
  build(dir);
  assert.deepEqual(ways(), all("https://slash-rc.ai"), "SITE in wrangler.jsonc");
  build(dir, undefined, "https://example.invalid");
  assert.deepEqual(ways(), all("https://example.invalid"), "also when it is built again");
  const app = fs.readFileSync(new URL("../../web/signin.js", import.meta.url), "utf8"), rule = fs.readFileSync(new URL("../../docs/accounts.md", import.meta.url), "utf8").match(/^http\.host eq .* and not .*$/m)[0];
  for (const page of ["terms", "privacy"]) assert.ok(app.includes(`"${page}")`) && rule.includes(`"/${page}"`), page);
});

test("the two rules in front of it, as the documents give them, cover every address that it answers at, and none of the website's or the app's", () => {
  const read = (file) => fs.readFileSync(new URL(file, import.meta.url), "utf8"), [limit, others] = read("../../docs/accounts.md").match(/^(starts_with|http\.host).*$/gm);
  const matches = (rule, where) => {
    const list = /in \{([^}]*)\}/.exec(rule)[1].match(/[^" ]+/g), begins = [...rule.matchAll(/starts_with\(http\.request\.uri\.path, "([^"]+)"\)/g)].map((m) => m[1]);
    return list.includes(where) || begins.some((one) => where.startsWith(one));
  };
  const answers = [...read("../src/accounts.mjs").matchAll(/^ {2}\["(?:GET|POST)".*$/gm)].flatMap(([line]) => [...line.matchAll(/\["(?:GET|POST|DELETE)", (?:"([^"]+)"|`([^`]+)`|(HOME|NAME))/g)].map((m) => m[1] ?? m[2] ?? { HOME: "/account", NAME: "/name" }[m[3]]));
  assert.equal(answers.length, 35);
  for (const where of answers.map((one) => one.replace("([a-z]{1,20})", "github").replace("${LINK}", "x").replace("${ABOUT}", "ask"))) assert.deepEqual([matches(limit, where), matches(others, where)], [where !== "/", true], where);
  const files = [...Object.keys(FILES).filter((name) => !name.startsWith("_")), ...LOGO];
  for (const name of files) assert.deepEqual([matches(limit, `/${name}`), matches(others, `/${name}`)], [false, true], name);
  for (const where of ["/v1", "/", "/privacy", "/terms", "/healthz", "/app.js", "/index.html"]) assert.equal(matches(limit, where), false, where);
});
