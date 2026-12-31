// Signing in with Apple, against an Apple of our own that checks what the real one says it does, and that can lie. The real one hasn't been asked yet.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { tempDir } from "../../test/support/home.mjs";
import { fingerprint } from "../../lib/cloud/proof.mjs";
import { LOGO, build } from "../build.mjs";
import { nameFor } from "../src/keys.mjs";
import { APPLE, DAY, TEAM, WEB_APP, household, keyFile, makes, random, service, told } from "./support.mjs";

const half = (which) => { const { [which]: _, ...rest } = JSON.parse(APPLE); return JSON.stringify(rest); };
const [NAME, WHO] = [/^[a-z]+-[a-z]+$/, "001234.0123456789abcdef0123456789abcdef.0930"], OTHER = "005678.fedcba9876543210fedcba9876543210.1130";

test("somebody signs in with Apple in a browser, and all that stays is their number there and a name from us", async () => {
  const s = service({ APPLE }), b = s.browser();
  const before = await b.open("/");
  assert.match(before.text.replace(/\s+/g, " "), /<a class="btn lg primary" href="\/in\/github\?to=\/account">Continue with GitHub<\/a> <a class="btn lg apple" href="\/in\/apple\?to=\/account"><picture>.*?<img src="\/apple-white\.svg" alt=""><\/picture>Continue with Apple<\/a>/);
  assert.equal((await b.signIn("/", null, "apple")).title, "Pick a user name");
  const page = await b.open("/"), [me] = s.db.rows("SELECT * FROM people");
  assert.equal(page.title, "Your account");
  assert.deepEqual([me.by, me.who], ["apple", WHO]);
  assert.match(me.name, NAME);
  assert.ok(page.text.includes(`Signed in with Apple as <b>${me.name}</b>. We made that name up, because we don’t ask Apple for yours.`));
  assert.ok(page.text.includes(`<dt>From Apple</dt><dd>Your number there, ${WHO}, and nothing else. Your name here, ${me.name}, is made from it</dd>`));
  assert.equal(s.apple.asked.length, 1, "one request to Apple");
  const kept = JSON.stringify(s.db.all()), shown = JSON.stringify(s.said);
  for (const theirs of ["mona@example.org", "is_private_email", "c29tZWJvZHkgaGFz"]) assert.ok(!kept.includes(theirs) && !shown.includes(theirs), theirs);
  assert.doesNotMatch(kept + shown, /"[ar][A-Za-z0-9_-]{43}"/, "nor a token of theirs");
});

test("the name is the same whenever and wherever they sign in, somebody else's is another one, and a computer takes it", async () => {
  const s = service({ APPLE }), b = s.browser(), of = (who) => s.db.rows("SELECT name, ticket FROM people WHERE who = ?", who)[0];
  await b.signIn("/", null, "apple");
  const { name: first, ticket } = of(WHO);
  await b.press("/delete");
  assert.equal(of(WHO), undefined);
  s.now += 40 * DAY;
  const phone = s.phone(), app = s.webApp(), said = (await phone.signInByApple(WHO)).json;
  assert.deepEqual([said.name, said.by, said.computers], [first, "apple", 0]);
  assert.deepEqual(await app.signIn(WHO, "apple"), { name: first, by: "apple", computers: 0, why: "" });
  assert.equal(s.db.rows("SELECT * FROM people").length, 1, "by the web app and the iPhone app it is one account");
  await s.browser().signIn("/", OTHER, "apple");
  assert.ok(of(OTHER).name !== first && of(OTHER).ticket !== ticket && of(WHO).ticket === ticket);
  const computer = s.computer(), added = await computer.ask("computers", { claim: await phone.claim() });
  assert.deepEqual([added.json.name, added.json.by], [first, "apple"]);
  // Whatever the number, it is a name that computers take (lib/cloud/account.mjs), and it takes our key to know it.
  const all = await Promise.all(Array.from({ length: 400 }, (_, i) => nameFor(s.env, { by: "apple", who: `00${i}.x` })));
  for (const name of all) assert.ok(NAME.test(name) && name.length <= 39, name);
  assert.ok(new Set(all).size > 390);
  assert.notEqual(await nameFor({ ...s.env, TICKET: random() }, { by: "apple", who: WHO }), first);
});

test("signing in again with Apple in the app takes the place of its earlier sign-in, also of one by GitHub", async () => {
  const s = service({ APPLE }), phone = s.phone(), asks = async (signin) => { const verifier = random(); return s.api("POST", "/v1/signin/apple", { code: s.apple.code({ nonce: await fingerprint(verifier) }), verifier, signin }); };
  await phone.signIn();
  const { token } = (await asks(phone.token)).json;
  assert.equal((await phone.ask("GET", "/v1/me")).code, "signin");
  assert.deepEqual(s.db.rows("SELECT hash FROM signins"), [{ hash: await fingerprint(token) }]);
  assert.equal((await asks("x")).code, "bad");
});

test("without the secret it is closed, and so is each half without its own, and nothing else", async () => {
  for (const [why, more, web, app] of [["no secret", {}, false, false], ["one that can't be read", { APPLE: "{" }, false, false], ["not even an object", { APPLE: "null" }, false, false], ["only for the web", { APPLE: half("app") }, true, false], ["only for the app", { APPLE: half("web") }, false, true]]) {
    const s = service(more), b = s.browser(), phone = s.phone(), page = await b.open("/");
    assert.equal(page.text.includes("Continue with Apple"), web, why);
    assert.equal((await b.ask("GET", "/in/apple?to=/")).status, web ? 303 : 404, why);
    assert.equal((await b.ask("GET", "/in/apple/back?code=x&state=y")).status, web ? 400 : 404, why);
    const back = new URL((await s.webApp().window.ask("GET", `/in/apple?app=web&challenge=${random()}`, { headers: { "sec-fetch-site": "same-site" } })).headers.get("location"));
    assert.equal(back.origin, web ? "https://appleid.apple.com" : new URL(WEB_APP).origin, why);
    if (!web) assert.equal(back.hash, "#in=ours", "an app hears it");
    const res = await s.api("POST", "/v1/signin/apple", { code: s.apple.code({ nonce: await fingerprint("v".repeat(43)) }), verifier: "v".repeat(43) });
    assert.deepEqual([res.status, app || res.code], app ? [200, true] : [404, "nothing"], why);
    const { added } = await household(s);
    assert.equal(added.status, 200, "GitHub and the computers don't notice");
    assert.equal((await phone.signIn({ id: 9, login: "hubot" })).status, 200, why);
  }
});

test("the button is there only with Apple's logo, which isn't in this repository. The way itself doesn't need it", async () => {
  const s = service({ APPLE }), b = s.browser(), link = await s.computer().link();
  for (const logo of [true, false]) {
    s.logo = logo;
    for (const where of ["/account", link]) assert.equal((await b.open(where)).text.includes("Continue with Apple"), logo, where);
  }
  assert.equal((await s.webApp().signIn(null, "apple")).by, "apple", "the web app has a button of its own");
  s.logo = true;
  for (const files of [{ fetch: async () => { throw new Error("away"); } }, undefined]) {
    s.env.FILES = files;
    const page = await b.open("/account");
    assert.deepEqual([page.status, page.text.includes("Continue with Apple"), page.text.includes("Continue with GitHub")], [200, false, true], "whoever can't look has none");
  }
});

test("the build takes the logo along if both files are there, says so if only one is, and takes out what it had when they are gone", () => {
  const dir = () => tempDir("slash-rc-account-"), to = dir(), logos = dir(), there = () => LOGO.map((name) => fs.existsSync(path.join(to, name)));
  build(to, logos);
  assert.deepEqual(there(), [false, false]);
  fs.writeFileSync(path.join(logos, LOGO[0]), "<svg/>");
  assert.throws(() => build(to, logos), /Its button takes both files: apple-white\.svg and apple-black\.svg/);
  fs.writeFileSync(path.join(logos, LOGO[1]), "<svg/>");
  build(to, logos);
  assert.deepEqual(there(), [true, true]);
  build(to, dir());
  assert.deepEqual(there(), [false, false]);
  const ignored = fs.readFileSync(new URL("../../.gitignore", import.meta.url), "utf8");
  assert.match(ignored, /^accounts\/src\/apple-\*\.svg$/m, "and nobody commits them by accident");
});

test("an Apple that lies about any of it lets nobody in, and whoever runs this hears what it was", async () => {
  const s = service({ APPLE }), app = s.phone(), other = await fingerprint(random());
  const LIES = {
    iss: [undefined, "", "https://appleid.apple.com/", "https://appleid.apple.com.example.org", "http://appleid.apple.com", null],
    aud: [undefined, "", "org.example.other", [TEAM.web], [TEAM.app], `${TEAM.web} `, true],
    exp: [undefined, 0, s.now, s.now - 1, String(s.now + 600), "9999999999", Infinity, null, true],
    nonce: [undefined, "", other, null, true],
    sub: [undefined, "", 583231, null, "null ", "a b", "x".repeat(201), "001234.<b>", "001234\u0000", ["001234"], {}],
  };
  for (const [name, values] of Object.entries(LIES)) for (const value of values) {
    s.apple.lies = { [name]: value };
    told.length = 0;
    const page = await s.browser().signIn("/", null, "apple"), why = `${name}: ${JSON.stringify(value)}`;
    assert.deepEqual([page.status, page.title], [503, "That didn’t work"], why);
    const res = await s.api("POST", "/v1/signin/apple", { code: s.apple.code({ nonce: await fingerprint("v".repeat(43)) }), verifier: "v".repeat(43) });
    assert.deepEqual([res.status, res.code], [503, "later"], why);
    assert.deepEqual(told, [`apple token: wrong_${name}`, `apple token: wrong_${name}`], why);
  }
  assert.deepEqual([s.db.rows("SELECT * FROM people"), s.db.rows("SELECT * FROM signins")], [[], []]);
  for (const id of [undefined, null, 5, "", "x", "a.b.c", "..", `x.${Buffer.from("null").toString("base64url")}.x`, `x.${Buffer.from("[]").toString("base64url")}.x`]) {
    s.apple.says = (json) => json(200, { access_token: "x", id_token: id });
    assert.equal((await s.browser().signIn("/", null, "apple")).title, "That didn’t work", String(id));
  }
  Object.assign(s.apple, { says: null, lies: {} });
  assert.equal((await app.signInByApple()).status, 200, "and one that says the truth does");
});

test("a code of somebody else's sign-in, or for another of the team's apps, is worth nothing here", async () => {
  const s = service({ APPLE }), mine = s.browser(), theirs = s.browser(), begins = async (b) => s.apple.visit((await b.ask("GET", "/in/apple?to=/")).headers.get("location"));
  // Somebody has got hold of the code that Apple gave another person, and brings it to their own way back.
  const stolen = new URL(await begins(theirs)).searchParams.get("code"), back = new URL(await begins(mine));
  back.searchParams.set("code", stolen);
  told.length = 0;
  assert.equal((await mine.ask("GET", back.href, { headers: { "sec-fetch-site": "cross-site" } })).title, "That didn’t work");
  assert.deepEqual(told, ["apple token: wrong_nonce"]);
  // The same in the app: it has the code, but not the secret that belongs to it.
  const verifier = random(), code = s.apple.code({ nonce: await fingerprint(verifier) });
  assert.equal((await s.api("POST", "/v1/signin/apple", { code, verifier: random() })).status, 503);
  // One for the website doesn't work in the app, nor the other way round.
  const forWeb = s.apple.code({ id: TEAM.web, nonce: await fingerprint(verifier), back: s.apple.callback });
  assert.deepEqual([(await s.api("POST", "/v1/signin/apple", { code: forWeb, verifier })).code], ["code"]);
  const again = new URL(await begins(mine));
  again.searchParams.set("code", s.apple.code({ nonce: s.apple.codes.get(again.searchParams.get("code")).nonce }));
  assert.equal((await mine.ask("GET", again.href, { headers: { "sec-fetch-site": "cross-site" } })).title, "That took too long");
  assert.deepEqual(s.db.rows("SELECT * FROM signins"), []);
});

test("in the iPhone app it takes no page, gives a sign-in like any other of the app's, and Apple's code is good once", async () => {
  const s = service({ APPLE }), phone = s.phone(), verifier = random(), code = s.apple.code({ nonce: await fingerprint(verifier) }), kept = s.apple.codes.get(code);
  const first = await s.api("POST", "/v1/signin/apple", { code, verifier });
  assert.deepEqual([first.status, Object.keys(first.json).sort()], [200, ["by", "computers", "handle", "name", "token"]]);
  assert.equal(s.apple.asked[0].body.includes("redirect_uri"), false, "there was none, so none is said");
  phone.token = first.json.token;
  assert.equal((await phone.ask("GET", "/v1/me")).json.by, "apple");
  assert.equal(s.db.rows("SELECT what FROM signins")[0].what, "ios");
  assert.deepEqual([(await s.api("POST", "/v1/signin/apple", { code, verifier })).status, (await s.api("POST", "/v1/signin/apple", { code, verifier })).code], [404, "code"]);
  s.apple.codes.set(code, kept); // an Apple that would take a code twice
  assert.deepEqual([(await s.api("POST", "/v1/signin/apple", { code, verifier })).code, s.db.rows("SELECT * FROM signins").length], ["code", 1]);
  assert.deepEqual(s.db.rows("SELECT what FROM once"), [{ what: "state" }], "nothing else is left of it");
  const late = s.apple.code({ nonce: await fingerprint(verifier) });
  s.now += 300;
  assert.equal((await s.api("POST", "/v1/signin/apple", { code: late, verifier })).code, "code", "after five minutes Apple doesn't take it");
  assert.equal((await phone.ask("DELETE", "/v1/me")).status, 204, "and it can do what the app's sign-in can");
  assert.deepEqual(s.db.rows("SELECT * FROM people"), []);
  for (const bad of [{}, { code }, { verifier }, { code: 5, verifier }, { code: "", verifier }, { code: "a b", verifier }, { code: "x".repeat(513), verifier }, { code: "x", verifier: "short" }, { code: "x", verifier: null }]) assert.equal((await s.api("POST", "/v1/signin/apple", bad)).code, "bad", JSON.stringify(bad).slice(0, 60));
  assert.equal((await s.api("POST", "/v1/signin/apple", { code: "x", verifier }, { origin: new URL(WEB_APP).origin })).code, "origin", "a page has no code of the app's");
});

test("each code costs a question to Apple, so they are counted like the ways back", async () => {
  const counted = [], s = service({ APPLE, BACK: { limit: async ({ key }) => { counted.push(key); return { success: counted.length <= 6 }; } } }), said = [];
  for (let i = 0; i < 8; i++) said.push((await s.api("POST", "/v1/signin/apple", { code: `made-up-${i}`, verifier: random() })).status);
  assert.deepEqual([said, s.apple.asked.length], [[404, 404, 404, 404, 404, 404, 429, 429], 6]);
});

test("no at Apple, a code too late, and an Apple that is away, slow or talks nonsense: a page says so, and nothing is kept", async () => {
  const s = service({ APPLE }), nothing = JSON.stringify(s.db.all());
  s.patience = 60;
  const comes = async (options) => { const b = s.browser(); return b.open(s.apple.visit((await b.ask("GET", "/in/apple?to=/")).headers.get("location"), options)); };
  const no = await comes({ cancels: true });
  assert.deepEqual([no.status, no.title], [403, "You’re not signed in"]);
  assert.match(no.text, /Apple says that you stopped there\./);
  assert.match(no.text, /href="\/in\/apple\?to=%2Faccount">Try again</);
  told.length = 0;
  const CASES = [
    [(json) => json(400, { error: "invalid_grant" }), 400, "That took too long", "invalid_grant"], [(json) => json(400, { error: "invalid_client" }), 503, "That didn’t work", "invalid_client"],
    [(json) => json(200, { error: "invalid_request" }), 503, "That didn’t work", "invalid_request"], [(json) => json(400, { error: "<b>no</b>" }), 503, "That didn’t work", "something_else"],
    [(json) => json(500, "<html>"), 502, "Apple doesn’t answer", "500"], [(json) => json(503, {}), 502, "Apple doesn’t answer", "503"], [(json) => json(200, "null"), 502, "Apple doesn’t answer", "200"],
    [(json) => json(200, JSON.stringify("x".repeat(300_000))), 502, "Apple doesn’t answer", "200"], [() => new Response(null, { status: 302, headers: { location: "https://example.org/" } }), 502, "Apple doesn’t answer", "302"],
    ["never", 502, "Apple doesn’t answer", "no_answer"], [() => { throw new TypeError("fetch failed"); }, 502, "Apple doesn’t answer", "no_answer"],
  ];
  for (const [says, status, title, line] of CASES) {
    s.apple.says = says;
    told.length = 0;
    const page = await comes();
    assert.deepEqual([page.status, page.title, told], [status, title, [`apple token: ${line}`]]);
    const res = await s.api("POST", "/v1/signin/apple", { code: s.apple.code({ nonce: "x" }), verifier: random() });
    assert.deepEqual([res.status, res.code], line === "invalid_grant" ? [404, "code"] : [503, "later"], line);
    assert.equal(JSON.stringify(s.db.all()), nothing, title);
  }
  assert.equal(new URL(await s.webApp().goes({ by: "apple", cancels: true })).hash, "#in=declined");
});

test("each state belongs to the one that it was made for", async () => {
  const s = service({ APPLE }), b = s.browser(), back = new URL(s.apple.visit((await b.ask("GET", "/in/apple?to=/")).headers.get("location")));
  back.pathname = "/in/github/back";
  assert.equal((await b.ask("GET", back.href)).title, "That took too long");
  back.pathname = "/in/apple/back";
  assert.equal((await b.ask("GET", back.href)).status, 303);
});

test("what says to Apple that it is us is signed with the team's key, for the one of the two, and good for minutes", async () => {
  const s = service({ APPLE });
  await s.browser().signIn("/", null, "apple");
  await s.phone().signInByApple();
  const secrets = s.apple.asked.map((one) => JSON.parse(Buffer.from(new URLSearchParams(one.body).get("client_secret").split(".")[1], "base64url")));
  assert.deepEqual(secrets, [TEAM.web, TEAM.app].map((sub) => ({ iss: TEAM.team, iat: s.now, exp: s.now + 300, aud: "https://appleid.apple.com", sub })));
  const strange = service({ APPLE: JSON.stringify({ ...JSON.parse(APPLE), p8: crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "der" }).toString("base64") }) });
  told.length = 0;
  assert.equal((await strange.browser().signIn("/", null, "apple")).title, "That didn’t work");
  assert.deepEqual(told, ["apple token: invalid_client"]);
  assert.doesNotMatch(JSON.stringify([s.said, s.db.all()]), new RegExp(JSON.parse(APPLE).p8.slice(20, 60).replace(/[+/]/g, "\\$&")), "and the key itself is nowhere");
});

test("after deleting the account the page says where Apple's permission ends", async () => {
  const s = service({ APPLE }), b = s.browser();
  await b.signIn("/", null, "apple");
  assert.match((await b.press("/delete")).text, /Apple still lists slash-rc among .* <a href="https:\/\/support\.apple\.com\/en-us\/102571">/);
  await b.signIn();
  const page = await b.press("/delete");
  assert.match(page.text, /GitHub still lists/);
  assert.doesNotMatch(page.text, /Apple/);
});

test("an account without a computer says that there may be another one, there and at a computer's link, and one with a computer doesn't", async () => {
  const s = service({ APPLE }), b = s.browser(), computer = s.computer(), link = await computer.link(), asks = (by, to) => `<a href="/in/${by}?to=${to}">Sign in with that</a>`;
  await b.signIn("/", null, "apple");
  const empty = await b.open("/");
  assert.ok(empty.text.includes(`Signed up with GitHub? ${asks("github", "/account")}`));
  assert.ok((await b.open(link)).text.includes(`Signed up with GitHub? ${asks("github", link)}`));
  assert.ok((await b.signIn("/")).text.includes(`Signed up with Apple? ${asks("apple", "/account")}`), "and the other way round");
  assert.equal(s.db.rows("SELECT * FROM signins").length, 1, "one browser is one sign-in, now in the other account");
  await b.press(link);
  assert.doesNotMatch((await b.open("/")).text, /Signed up with/);
  assert.doesNotMatch((await b.open(await s.computer().link())).text, /Signed up with/);
  s.logo = false;
  assert.doesNotMatch((await s.browser().signIn("/", { id: 9, login: "hubot" })).text, /Signed up with/, "nor where there is no other way");
});

test("the secret comes from the file that Apple hands out, and nothing wrong gets in", () => {
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }), { p8, ...rest } = JSON.parse(APPLE), ids = `${TEAM.team}\n${TEAM.web}\n${TEAM.app}\n`;
  assert.deepEqual([rest, /^[A-Za-z0-9+/]+=*$/.test(p8)], [TEAM, true]);
  const renamed = makes(["apple", "-"], `${keyFile("key.p8")}\n${TEAM.key}\n${ids}`);
  assert.deepEqual(JSON.parse(renamed.stdout), JSON.parse(APPLE), "without Apple's name for the file it asks for the key's ID");
  const file = keyFile();
  assert.match(file, / /);
  for (const written of [file, `'${file}'`, `"${file}"`, `${file.replaceAll(" ", "\\ ")} `]) assert.equal(makes(["apple", "-"], `${written}\n${ids}`).status, 0, `typed, or dropped into the terminal: ${written}`);
  assert.deepEqual(JSON.parse(makes(["apple", "-"], `${keyFile()}\n${TEAM.team}\n\n${TEAM.app}\n`).stdout), JSON.parse(half("web")), "without a website");
  for (const [why, input, says] of [
    ["no file", `/nowhere/AuthKey_${TEAM.key}.p8\n${ids}`, /no such file/], ["another kind of key", `${keyFile(undefined, rsa)}\n${ids}`, /no key of Apple's/], ["a short team", `${keyFile()}\nABC\n`, /ten letters and digits/],
    ["the team in front of the ID", `${keyFile()}\n${TEAM.team}\n${TEAM.team}.org.example.app\n`, /without the Team ID/], ["neither", `${keyFile()}\n${TEAM.team}\n\n\n`, /nobody to sign in to/],
  ]) {
    const made = makes(["apple", "-"], input);
    assert.deepEqual([made.status, made.stdout], [1, ""], why);
    assert.match(made.stderr, says, why);
  }
});

test("right after the first sign-in with Apple a page asks for a user name, once, and \"Later\" goes on to where they wanted to go", async () => {
  const s = service({ APPLE }), b = s.browser(), link = await s.computer().link(), asked = await b.signIn(link, null, "apple");
  assert.equal(asked.title, "Pick a user name");
  assert.ok(asked.text.includes(`<a class="btn lg" href="${link}">Later</a>`));
  assert.equal((await b.press("/name", { handle: "ada", to: link })).title, "Add this computer?");
  assert.ok((await b.open(link)).text.includes("Signed in as <b>@ada</b>, with Apple ("));
  const c = s.browser();
  assert.equal((await c.signIn("/", OTHER, "apple")).title, "Pick a user name");
  assert.equal((await c.signIn("/", OTHER, "apple")).title, "Your account", "who has said later isn't asked each time");
  assert.equal((await s.browser().signIn("/")).title, "Your account", "nor whoever comes from GitHub, who has a name");
});
