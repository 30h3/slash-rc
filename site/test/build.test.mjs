// The build itself: what each release state says, where it links, and what the build refuses.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { cloudflareHeaders, listFiles, nginxConf, readRules } from "../../tools/static.mjs";
import { adapters } from "../../lib/adapters.mjs";
import { chatIds } from "../../lib/chat/words.mjs";
import { build, pick, REPO, STATES } from "../build.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-site-build-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const ORIGIN = "https://slash-rc.example.invalid", APP = "https://app.example.invalid", ACCOUNT = "https://account.example.invalid", CONTACT = "hello@example.invalid";
const made = Object.fromEntries(STATES.map((state) => [state, build({ state, origin: ORIGIN, app: APP, account: ACCOUNT, contact: CONTACT, out: path.join(tmp, state) })]));
const read = (state, name) => fs.readFileSync(path.join(tmp, state, name), "utf8");
const only = (state, re) => made[state].files.filter((f) => re.test(f));
const everything = (state) => only(state, /\.(html|css|js|txt|svg|json)$/).filter((f) => f !== "font-licenses.txt").map((f) => read(state, f)).join("\n");
// What a visitor reads, without tags.
// The install lines for one tool, as they get copied.
const install = (html, id) => html.match(/<code id="shell">([\s\S]*?)<\/code>/)[1].split(/(?=<span data-tool=)/).filter((part) => part.startsWith(`<span data-tool="${id}">`)).join("").replace(/<[^>]+>/g, "").trim();
const words = (html) => html.replace(/<head>[\s\S]*?<\/head>|<svg[\s\S]*?<\/svg>|<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, " ")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

test("preview is what you get when you don't choose", () => {
  const plain = build({ out: path.join(tmp, "plain") });
  assert.equal(plain.state, "preview");
  assert.ok(plain.noindex);
  const html = fs.readFileSync(path.join(tmp, "plain", "index.html"), "utf8");
  assert.doesNotMatch(html, /rel="canonical"|og:url|og:image/); // no address known, so none claimed
  assert.match(html, new RegExp(`data-url="${REPO}#install"`));
});

test("preview: Cloud is a simulation that isn't available, and what works today is said first", () => {
  const text = words(read("preview", "index.html"));
  for (const wanted of [/over your own VPN until slash-rc Cloud is ready/, /Cloud is in development and isn’t available yet\. The beta will be free\./, /Without Cloud With Cloud, once it’s open Your phone, at home Yes Yes Your phone, from anywhere else Only over your own VPN Yes Your phone, for a session on a server Only over your own VPN Yes Slack, Microsoft Teams, Google Chat, Discord or Telegram, from anywhere, also for a server Yes , new Not needed The chat apps haven’t been tried with the real services yet\./, /Simulation, step 1 of 3/, /Simulation only\. Nothing connects or is sent\./, /371 604 \(sample\)/]) assert.match(text, wanted);
  assert.doesNotMatch(text, /Free during beta|Hosted beta/);
  // The planned flow is the real one: the phone shows the number, the computer takes it.
  const js = read("preview", only("preview", /assets\/site\..*js$/)[0]);
  assert.match(js, /typed: "\/slash-rc confirm", pc: "Type the number your phone shows\.", ph: "Type this number on your computer\."/);
  assert.doesNotMatch(js, /codes? match/i);
});

test("beta: the real commands, both ways to connect, and what you trust", () => {
  const text = words(read("beta", "index.html"));
  for (const wanted of [/\/slash-rc cloud/, /\/slash-rc confirm <number>/, /Local or VPN/, /Hosted beta/, /Free during the beta\. You sign in with GitHub\. Places are limited: when Cloud is full, it says so/, /Without Cloud With Cloud Your phone, at home Yes Yes/, /awake, online and running the session/, /Your model provider bills you as usual/,
    /for one phone, for ten minutes/, /opens app\.example\.invalid/, /Three wrong tries/, /end to end/, /IP addresses, connection times and traffic volume/, /you trust them with the app’s code/, /30h3 LLC runs the relay and publishes the app, and Cloudflare carries both/, /Questions about Cloud: hello@example\.invalid/, /hasn’t had an independent security review/]) assert.match(text, wanted);
  assert.doesNotMatch(everything("beta"), /simulat|isn’t available|in development|planned|371 604|invit/i);
});

test("off: Local only, with no word about Cloud", () => {
  assert.doesNotMatch(everything("off").replaceAll("Cloudflare", "the host"), /cloud|relay|beta|confirm/i);
});

test("every state: accurate install facts and no claim we can't make", () => {
  for (const state of STATES) {
    const html = read(state, "index.html"), text = words(html);
    assert.equal(install(html, "claude"), "claude plugin marketplace add 30h3/slash-rc\nclaude plugin install slash-rc@slash-rc");
    for (const wanted of [/Control your AI sessions from anywhere/, /macOS or Linux, Node\.js 20 or later, and Claude Code 2\.1\.248 or later/, /\/reload-plugins/, /works once and expires after ten minutes/, /same Wi-Fi/, /Home Screen before pairing, or continue in Safari/,
      /sees the whole conversation, including tool output/, /plain HTTP/, /\/slash-rc off/, /Lost a phone\?/, /independent project with no affiliation to Anthropic/, /© 2026 30h3 LLC/, /MIT license/]) assert.match(text, wanted, state);
    // Version 0.1.0 doesn't put its command into that folder. Only the state that comes with a later version may name it.
    for (const own of [/~\/\.slash-rc\/slash-rc devices/, /~\/\.slash-rc\/slash-rc unpair <id>/]) assert.equal(own.test(text), state === "beta", `${state}: ${own}`);
    // A plugin's command isn't on the PATH of an ordinary terminal, so the page never shows it without its folder.
    assert.doesNotMatch(text, /(?<![/@\w-])slash-rc (?:devices|revoke|unpair|confirm|status|pair)/, state);
    assert.doesNotMatch(everything(state), /zero[- ]?knowledge|unhackable|military|lorem|TODO|FIXME/i, state);
    assert.doesNotMatch(everything(state).replaceAll(ORIGIN, ""), /slash-rc\.(?!mjs )[a-z]{2,}/i, state); // no address of our own that isn't given to the build
    assert.doesNotMatch(text, /[—–]/, state);
    const h2 = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => words(m[1]).trim());
    assert.equal(h2.at(-1), "What stays local?");
  }
});

test("the privacy page is there once people have an address to write to, and says what is so in that state", () => {
  const text = Object.fromEntries(STATES.map((state) => [state, words(read(state, "privacy.html"))]));
  for (const state of STATES) {
    for (const wanted of [/30h3 LLC makes slash-rc/, /hello@example\.invalid/, /no ads and no analytics, and at home or in a chat app it needs no account/, /the iPhone app in the Keychain/, /asks for the camera to scan the pairing code and to take pictures for your messages, and for your local network/, /Pictures that you send from your phone are kept in that folder for 7 days, so that/, /If slash-rc isn't running when the 7 days are up, they go the next time it is/, /without what a camera adds, such as where and when it was taken/, /so can whoever runs your workspace/, /This page last changed on [A-Z][a-z]+ \d{1,2}, 202\d\./]) assert.match(text[state], wanted, state);
    assert.doesNotMatch(text[state], /[—–]/, state);
    assert.ok(read(state, "index.html").includes('<a href="/privacy">Privacy</a>'), state);
  }
  assert.match(text.beta, /We run a relay .* can’t read it.* Until midnight UTC it remembers .* in memory only/);
  assert.match(text.beta, /It knows your account only as a number, without your name/);
  assert.match(text.beta, /you sign in with GitHub\. GitHub sends us your public profile\. We take your number and your name there from it, and nothing else: no email address, no password, no access to your code/);
  assert.match(text.beta, /a browser’s sign-in after 30 days, an iPhone’s after 180, a computer or an account after a year/);
  assert.match(text.beta, /No names of computers, no internet addresses, nothing about your sessions\. The account can’t open a session/);
  assert.match(text.preview, /isn’t open yet, so nothing goes through it/);
  for (const state of ["preview", "off"]) assert.doesNotMatch(text[state], /Your account|sign in/, state);
  // The same in the repository's own account of it, which has every file and every detail. Once the published page says that Cloud is open, that
  // one has to say what Cloud handles.
  const { build: published } = JSON.parse(fs.readFileSync(path.join(HERE, "..", "cloudflare", "package.json"), "utf8")).scripts;
  const cloud = published.includes("--state beta") ? [/Until midnight, UTC, it remembers how much has gone through for your account, your computer and your network that day, in memory only/, /You sign in with GitHub, which tells the service your number and your name there/, /Cloudflare stands in front of it/] : [/It isn't open yet, so nothing goes through it/];
  const own = fs.readFileSync(path.join(HERE, "..", "..", "docs", "privacy.md"), "utf8").replace(/\s+/g, " ");
  for (const same of [/no analytics and no telemetry, and at home or in a chat app it needs no account/, ...cloud, /`pictures\/` \| Pictures that you sent from a phone.*?\| 7 days/, /without what a camera adds: where a photo was taken, when, and with what/]) assert.match(own, same);
  build({ state: "preview", origin: ORIGIN, out: path.join(tmp, "nobody") });
  assert.ok(!fs.existsSync(path.join(tmp, "nobody", "privacy.html")));
  assert.doesNotMatch(fs.readFileSync(path.join(tmp, "nobody", "index.html"), "utf8"), /"\/privacy"|mailto:/);
});

test("the terms come with the beta, and the footer leads there", () => {
  for (const state of ["preview", "off"]) {
    assert.ok(!made[state].files.includes("terms.html"), state);
    assert.doesNotMatch(everything(state), /\/terms/, state);
  }
  const text = words(read("beta", "terms.html"));
  for (const wanted of [/By signing in you agree to them/, /at home and in a chat app you need nothing but its MIT license/, /It costs nothing while it’s a beta\. If it costs something later, you decide then whether you want it\. Nobody is charged without having said yes/, /What you allow from your phone runs there as if you had allowed it at the keyboard/,
    /at least 16 years old/, /at account\.example\.invalid you delete your account/, /If we end it, we say so on this website first/, /as it is, without a warranty of any kind/, /30h3 LLC makes slash-rc and runs Cloud/, /Questions: hello@example\.invalid/, /This page last changed on [A-Z][a-z]+ \d{1,2}, 202\d\./]) assert.match(text, wanted);
  assert.doesNotMatch(text, /[—–]/);
  for (const page of ["index.html", "privacy.html", "terms.html", "404.html"]) assert.ok(read("beta", page).includes('<a href="/terms">Terms</a>') || !read("beta", page).includes("<footer>"), page);
});

test("it offers the tools and the chat apps that this version has, no more and no fewer, with the install lines of their own pages", () => {
  const values = (html, name) => [...html.matchAll(new RegExp(`name="${name}" value="([a-z]+)"`, "g"))].map((m) => m[1]);
  const repo = (file) => fs.readFileSync(path.join(HERE, "..", "..", file), "utf8");
  for (const state of STATES) {
    const html = read(state, "index.html"), css = read(state, only(state, /assets\/site\..*css$/)[0]);
    assert.deepEqual(values(html, "tool").sort(), ["claude", ...adapters()].sort(), state);
    assert.deepEqual(values(html, "place"), ["phone", ...chatIds()], state);
    for (const id of values(html, "tool")) {
      const page = repo(id === "claude" ? "README.md" : `adapters/${id}/README.md`), lines = install(html, id).split("\n");
      assert.ok(lines[0], `${id} has no install line`);
      for (const line of lines) assert.ok(page.includes(line), `${id}: its own page doesn't say "${line}"`);
    }
    // The style sheet picks out what belongs to a choice, so it has to know every one of them.
    for (const [i, id] of values(html, "tool").entries()) assert.match(css, new RegExp(`has\\(\\[value=${id}\\]:checked\\) \\[data-tool\\]:not\\(\\[data-tool~=${id}\\]\\)${i ? `[\\s\\S]*|has\\(\\[value=${id}\\]:checked\\) \\{ --from: ${i}` : ""}`), id);
  }
});

test("every link goes to the page itself, or to the project's repository and a section its README has", () => {
  const readme = fs.readFileSync(path.join(HERE, "..", "..", "README.md"), "utf8");
  const sections = new Set([...readme.matchAll(/^#{1,4} (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-")));
  for (const state of STATES) {
    const idsOf = (page) => [...read(state, page).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    for (const page of ["index.html", "404.html", "privacy.html"]) {
      const html = read(state, page), ids = idsOf(page);
      assert.equal(new Set(ids).size, ids.length, `${state} ${page}: an id is used twice`);
      for (const [, list] of html.matchAll(/\s(?:aria-labelledby|aria-describedby|data-copy)="([^"]+)"/g)) for (const id of list.split(" ")) assert.ok(ids.includes(id), `${state} ${page}: #${id} is missing`);
      for (const [, href] of html.matchAll(/<(?:a|use|link)\s[^>]*?href="([^"]+)"/g)) {
        if (href.startsWith("#")) assert.ok(ids.includes(href.slice(1)), `${state} ${page}: ${href} leads nowhere`);
        else if (href.startsWith("/#")) assert.ok(idsOf("index.html").includes(href.slice(2)), `${state} ${page}: ${href} leads nowhere`);
        else if (href.startsWith("/")) assert.ok(href === "/" || [href.slice(1), `${href.slice(1)}.html`].some((f) => made[state].files.includes(f)), `${state} ${page}: ${href} doesn't exist`);
        else if (href.startsWith(`${REPO}#`)) assert.ok(sections.has(href.slice(REPO.length + 1)), `${state} ${page}: the README has no section ${href}`);
        else if (href.startsWith(`${REPO}/blob/HEAD/docs/`)) assert.ok(fs.existsSync(path.join(HERE, "..", "..", href.slice(`${REPO}/blob/HEAD/`.length))), `${state} ${page}: ${href} doesn't exist`);
        else assert.ok([REPO, `${REPO}/blob/HEAD/LICENSE`, `${ORIGIN}/${{ "privacy.html": "privacy", "terms.html": "terms" }[page] ?? ""}`, `mailto:${CONTACT}`, ...(state === "beta" ? [ACCOUNT] : [])].includes(href), `${state} ${page}: unexpected link ${href}`);
      }
    }
  }
});

test("files carry a hash of their content, and the same input gives the same bytes", () => {
  const again = build({ state: "beta", origin: ORIGIN, app: APP, account: ACCOUNT, contact: CONTACT, out: path.join(tmp, "again") });
  assert.deepEqual(again.files, made.beta.files);
  for (const f of again.files) assert.ok(fs.readFileSync(path.join(tmp, "again", f)).equals(fs.readFileSync(path.join(tmp, "beta", f))), f);
  for (const f of only("beta", /^assets\//)) assert.match(f, /^assets\/[a-z-]+\.[0-9a-f]{10}\.(css|js|png|woff2)$/);
  const pages = everything("beta"); // nothing ships that the page doesn't use
  for (const f of only("beta", /^assets\//)) assert.ok(pages.includes(`/${f}`), `${f} is never used`);
  assert.ok(made.beta.files.includes("font-licenses.txt"));
});

test("the headers are strict, and the image's nginx configuration can be written from them", () => {
  const dir = path.join(tmp, "preview"), rules = readRules(dir), csp = rules.headers["content-security-policy"];
  assert.match(csp, /^default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; /);
  assert.doesNotMatch(csp, /unsafe|data:|blob:|\*|http/);
  for (const need of ["base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"]) assert.ok(csp.includes(need), need);
  assert.equal(rules.headers["x-content-type-options"], "nosniff");
  assert.equal(rules.headers["referrer-policy"], "no-referrer");
  assert.equal(rules.immutable, "/assets/");
  assert.ok(nginxConf(dir).includes(csp));
  const cloudflare = read("preview", "_headers");
  for (const [k, v] of Object.entries(rules.headers)) assert.ok(cloudflare.includes(`\n  ${k}: ${v}\n`), k);
  // Cloudflare puts a rule on the answer for a missing file, too. So each file that a browser may keep has a rule of its own, and nothing else does.
  const assets = made.preview.files.filter((f) => f.startsWith("assets/")), [all, ...each] = cloudflare.split(/\n(?=\/)/);
  assert.match(all, /^\/\*\n[\s\S]*cache-control: public, max-age=0, must-revalidate, no-transform$/);
  assert.deepEqual(each.map((rule) => rule.trimEnd()), assets.map((f) => `/${f}\n  ! cache-control\n  cache-control: public, max-age=31536000, immutable`));
  assert.throws(() => cloudflareHeaders({ headers: {}, files: { "/sw.js": {} } }, []), /another way/);
  assert.throws(() => cloudflareHeaders({ immutable: "/assets/" }, Array.from({ length: 100 }, (_, i) => `assets/${i}.png`)), /100 rules/);
  assert.equal(listFiles(dir).size, made.preview.files.length - 3); // everything but _serve.json, _headers and .assetsignore
});

test("search engines are let in only at a real address", () => {
  assert.match(read("preview", "robots.txt"), /Disallow: \/$/m);
  assert.match(read("preview", "index.html"), /name="robots" content="noindex"/);
  build({ state: "off", origin: "https://www.example.com", out: path.join(tmp, "real") });
  assert.match(read("real", "robots.txt"), /Allow: \/$/m);
  assert.doesNotMatch(read("real", "index.html"), /noindex/);
  assert.match(read("real", "index.html"), /<link rel="canonical" href="https:\/\/www\.example\.com\/">/);
  assert.match(read("real", "index.html"), /property="og:image" content="https:\/\/www\.example\.com\/assets\/social\.[0-9a-f]{10}\.png"/);
});

test("the build refuses what it can't stand behind", () => {
  const out = path.join(tmp, "refused");
  assert.throws(() => build({ state: "live", out }), /must be one of/);
  assert.throws(() => build({ state: "beta", origin: ORIGIN, out }), /needs --app/);
  assert.throws(() => build({ state: "beta", origin: ORIGIN, app: APP, contact: CONTACT, out }), /needs --account/);
  assert.throws(() => build({ state: "beta", origin: ORIGIN, app: APP, account: ACCOUNT, out }), /needs --contact/);
  for (const contact of ["hello", "hello@localhost", "a b@example.invalid", "hello@example.invalid?subject=x", "<hello@example.invalid>"]) assert.throws(() => build({ state: "beta", origin: ORIGIN, app: APP, account: ACCOUNT, contact, out }), /isn't an address to write to/, contact);
  assert.throws(() => build({ state: "beta", origin: ORIGIN, app: ORIGIN, account: ACCOUNT, contact: CONTACT, out }), /separate origin/);
  for (const same of [ORIGIN, APP]) assert.throws(() => build({ state: "beta", origin: ORIGIN, app: APP, account: same, contact: CONTACT, out }), /separate origin/);
  for (const origin of ["http://slash-rc.example.invalid", "https://slash-rc.example.invalid/x", "https://a:b@slash-rc.example.invalid", "https://slash-rc.example.invalid/?a", "nonsense"]) assert.throws(() => build({ origin, out }), /--origin/, origin);
  assert.ok(!fs.existsSync(out)); // a refused build leaves nothing behind
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, "mine.txt"), "keep");
  assert.throws(() => build({ out }), /files this build didn't write/);
  assert.equal(fs.readFileSync(path.join(out, "mine.txt"), "utf8"), "keep");
});

test("blocks for a release state nest and must be closed", () => {
  assert.equal(pick("a<!--if x-->b<!--if y-->c<!--end-->d<!--end-->e", new Set(["x"])), "abde");
  assert.equal(pick("a<!--if x y-->b<!--end-->", new Set(["y"])), "ab");
  assert.equal(pick("<!--if x--><!--if y-->b<!--end--><!--end-->", new Set(["y"])), "");
  assert.throws(() => pick("<!--if x-->a", new Set()), /without its/);
  assert.throws(() => pick("a<!--end-->", new Set()), /without its/);
});

test("the command line works as documented", () => {
  const out = path.join(tmp, "cli"), run = (...args) => execFileSync(process.execPath, [path.join(HERE, "..", "build.mjs"), ...args], { cwd: tmp, encoding: "utf8", stdio: "pipe" });
  assert.match(run("--state", "beta", "--origin", ORIGIN, "--app", APP, "--account", ACCOUNT, "--contact", CONTACT, "--out", out), /beta state/);
  assert.match(run(), /preview state, \d+ files in dist\/site/);
  assert.throws(() => run("--nope", "1"), /unknown or incomplete option/);
});

test("the scripts stay under 30 KB compressed", (t) => {
  for (const state of STATES) {
    const size = only(state, /\.js$/).reduce((n, f) => n + zlib.gzipSync(fs.readFileSync(path.join(tmp, state, f))).length, 0);
    t.diagnostic(`${state}: ${size} bytes of compressed JavaScript`);
    assert.ok(size < 30_000);
  }
});
