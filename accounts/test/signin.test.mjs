// Signing in: at GitHub and back, in a browser and for the app. Every state, code and cookie is good once, for its time, for the one it was made for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fingerprint } from "../../lib/cloud/proof.mjs";
import { APP, DAY, ORIGIN, WEB_APP, household, random, service, told } from "./support.mjs";

test("somebody signs in with GitHub in a browser, and GitHub gets its token back at once", async () => {
  const s = service(), b = s.browser();
  const before = await b.open("/");
  assert.equal(before.title, "Sign in");
  assert.match(before.text, /href="\/in\/github\?to=\/account"/);
  const page = await b.signIn();
  assert.equal(page.title, "Your account");
  assert.match(page.text, /Signed in with GitHub as <b>octocat<\/b>/);
  assert.equal(b.at, "/account");
  assert.deepEqual(s.github.asked.map((a) => a.what), ["token", "user", "delete"]);
  assert.equal(s.github.tokens.size, 0, "GitHub has it back");
  const [me] = s.db.rows("SELECT * FROM people");
  assert.deepEqual([me.by, me.who, me.name, me.since, me.last, me.until], ["github", "583231", "octocat", Math.floor(s.now / DAY), Math.floor(s.now / DAY), null]);
  assert.match(me.ticket, /^\d{4}(-\d{4}){4}$/);
  assert.equal((await b.open("/")).title, "Your account");
});

test("who comes again is the same person, by their number, also with another name", async () => {
  const s = service();
  await s.browser().signIn();
  s.now += 40 * DAY;
  const page = await s.browser().signIn("/", { id: 583231, login: "octocat-2" });
  assert.match(page.text, /as <b>octocat-2<\/b>/);
  const people = s.db.rows("SELECT * FROM people");
  assert.equal(people.length, 1);
  assert.equal(people[0].last - people[0].since, 40);
  await s.browser().signIn("/", { id: 7, login: "octocat" });
  assert.equal(s.db.rows("SELECT * FROM people").length, 2, "somebody else who took the old name is somebody else");
});

test("what somebody takes along to GitHub is good in one browser, for ten minutes, once, and only as it was made", async () => {
  const s = service(), b = s.browser();
  const begin = async (browser = b) => s.github.visit((await browser.ask("GET", "/in/github?to=/")).headers.get("location"));
  const back = (browser, address) => browser.ask("GET", address, { headers: { "sec-fetch-site": "cross-site" } });
  const refused = async (res, why) => {
    assert.deepEqual([res.status, res.title], [400, "That took too long"], why);
    assert.equal(s.db.rows("SELECT * FROM signins").length, 0, why);
  };

  const stranger = s.browser();
  await stranger.ask("GET", "/in/github?to=/");
  await refused(await back(stranger, await begin()), "another browser");
  await refused(await back(s.browser(), await begin()), "a browser that never began");

  const good = new URL(await begin()), state = good.searchParams.get("state");
  for (const [why, other] of Object.entries({
    "made up": random() + random(), empty: "", "one character changed": state.slice(0, 40) + (state[40] === "A" ? "B" : "A") + state.slice(41), "cut off": state.slice(0, -8), "not base64": "%%%",
    "with spaces around it": `  ${state}    `, "in the other alphabet": `${state}-_`.replaceAll("-", "+").replaceAll("_", "/").slice(0, -2),
  })) {
    const changed = new URL(good);
    changed.searchParams.set("state", other);
    await refused(await back(b, changed.href), why);
  }

  const late = await begin();
  s.now += 600;
  await refused(await back(b, late), "ten minutes later");
  assert.equal(s.github.asked.length, 0, "GitHub wasn't asked for any of these");

  const once = await begin();
  s.now += 599;
  assert.equal((await back(b, once)).status, 303, "right before it's over");
  const [{ hash }] = s.db.rows("SELECT hash FROM signins");
  assert.equal((await back(b, once)).title, "That took too long", "the same way back a second time");
  assert.equal(s.db.rows("SELECT hash FROM signins")[0].hash, hash);
});

test("a used state stays used, whatever GitHub says to it", async () => {
  const s = service(), b = s.browser();
  const back = s.github.visit((await b.ask("GET", "/in/github?to=/")).headers.get("location")), code = new URL(back).searchParams.get("code"), kept = s.github.codes.get(code);
  assert.equal((await b.ask("GET", back)).status, 303);
  s.github.codes.set(code, kept); // a GitHub that would take a code twice
  const again = await b.ask("GET", back);
  assert.deepEqual([again.status, again.title], [400, "That took too long"]);
  assert.equal(s.db.rows("SELECT * FROM signins").length, 1);
  assert.equal(s.github.tokens.size, 0, "and that token went back as well");
});

test("two tabs can sign in side by side", async () => {
  const s = service(), b = s.browser(), backs = [];
  for (const to of ["/", "/"]) backs.push(s.github.visit((await b.ask("GET", `/in/github?to=${to}`)).headers.get("location")));
  for (const back of backs) assert.equal((await b.ask("GET", back)).status, 303);
  assert.equal(s.db.rows("SELECT * FROM signins").length, 1, "one browser is one sign-in");
});

test("after signing in it goes to the account or to a computer's link, and nowhere else", async () => {
  const s = service(), link = await s.computer().link();
  assert.equal((await s.browser().signIn(link)).title, "Add this computer?");
  for (const to of ["https://example.org/", "//example.org", "/\\example.org", "/add/short", `${link}/no`, `${link}?x=1`, "/delete", "javascript:alert(1)", " /", `/add/${random()}\n`, ""]) {
    const b = s.browser(), page = await b.signIn(to);
    assert.deepEqual([b.at, page.title], ["/account", "Your account"], JSON.stringify(to));
  }
});

test("only a click in here begins a sign-in, not a link on another site", async () => {
  const s = service(), link = await s.computer().link(), b = s.browser();
  for (const site of ["cross-site", "same-site"]) {
    const res = await b.ask("GET", `/in/github?to=${link}`, { headers: { "sec-fetch-site": site } });
    assert.equal(res.headers.get("location"), link, "it shows the page with the button");
  }
  assert.match((await b.ask("GET", `/in/github?to=${link}`, { headers: { "sec-fetch-site": "none" } })).headers.get("location"), /^https:\/\/github\.com\//);
});

test("the way back from GitHub has a limit of its own, six a minute from one address: each one asks GitHub, which takes only so many from this service", async () => {
  const counted = [], s = service({ BACK: { limit: async ({ key }) => { counted.push(key); return { success: counted.filter((one) => one === key).length <= 6 }; } } }), b = s.browser();
  const state = new URL((await b.ask("GET", "/in/github?to=/")).headers.get("location")).searchParams.get("state"), said = [];
  for (let i = 0; i < 8; i++) said.push((await b.ask("GET", `/in/github/back?${new URLSearchParams({ code: `made-up-${i}`, state })}`)).status);
  assert.deepEqual(said, [400, 400, 400, 400, 400, 400, 429, 429]);
  assert.equal(s.github.asked.filter((one) => one.what === "token").length, 6);
});

test("another website can't open the page that deletes an account: it goes to the account instead", async () => {
  const s = service(), b = s.browser();
  await b.signIn("/");
  for (const site of ["cross-site", "same-site"]) {
    const res = await b.ask("GET", "/delete", { headers: { "sec-fetch-site": site } });
    assert.deepEqual([res.status, res.headers.get("location")], [303, "/account"], site);
  }
  assert.equal((await b.open("/delete")).title, "Delete your account?");
});

test("whoever runs the service hears why GitHub refused, by its code and nothing else", async () => {
  const s = service(), { secret } = s.github;
  s.patience = 60;
  for (const [change, line] of [[() => { s.github.secret = "another"; }, "github token: incorrect_client_credentials"], [() => { s.github.says = { user: (json) => json(401, { message: "Bad credentials" }) }; }, "github user: 401"], [() => { s.github.says = { token: "never" }; }, "github token: no_answer"]]) {
    Object.assign(s.github, { secret, says: {} });
    change();
    told.length = 0;
    await s.browser().signIn("/");
    assert.deepEqual(told, [line]);
  }
  Object.assign(s.github, { secret, says: {} });
  told.length = 0;
  assert.equal((await s.browser().signIn("/")).title, "Your account");
  assert.deepEqual(told, [], "and nothing when it works");
});

test("no at GitHub, and a GitHub that is away, slow or talks nonsense: a page says so, nothing is kept, and it can be tried again", async () => {
  const s = service();
  s.patience = 60;
  const link = await s.computer().link(), nothing = JSON.stringify(s.db.all());
  const comes = async (options) => { const b = s.browser(); return { b, page: await b.open(s.github.visit((await b.ask("GET", `/in/github?to=${link}`)).headers.get("location"), options)) }; };
  const no = await comes({ cancels: true });
  assert.deepEqual([no.page.status, no.page.title], [403, "You’re not signed in"]);
  assert.match(no.page.text, new RegExp(`href="/in/github\\?to=${encodeURIComponent(link).replaceAll("%", "%")}"`), "and leads back to the same link");
  for (const [what, says] of [["token", "never"], ["token", (json) => json(500, "")], ["token", (json) => json(200, "<html>")], ["token", (json) => json(200, "null")], ["token", (json) => json(200, {})], ["token", (json) => json(302, {})], ["token", (json) => json(200, "x".repeat(300e3))], ["token", () => { throw new Error("no way there"); }],
    ["user", "never"], ["user", (json) => json(403, { message: "rate limit" })], ["user", (json) => json(200, { id: "583231", login: "octocat" })], ["user", (json) => json(200, { id: 0, login: "octocat" })], ["user", (json) => json(200, { id: 5 })], ["user", (json) => json(200, [])]]) {
    s.github.says = { [what]: says };
    const { page, b } = await comes();
    assert.deepEqual([page.status, page.title], [502, "GitHub doesn’t answer"], `${what}: ${says}`);
    assert.equal(s.github.tokens.size, 0, "a token that it gave goes back in any case");
    assert.equal(JSON.stringify(s.db.all()), nothing);
    s.github.says = {};
    assert.equal((await b.signIn(link)).title, "Add this computer?", "and then it works");
    s.db.db.exec("DELETE FROM people; DELETE FROM once WHERE what = 'state'");
  }
  s.github.says = { token: (json) => json(200, { error: "incorrect_client_credentials" }) };
  assert.deepEqual([(await comes()).page.status, (await comes()).page.title], [503, "That didn’t work"], "that would be our own mistake");
  s.github.says = { delete: "never" };
  assert.equal((await comes()).page.title, "Add this computer?", "if it can't be given back, somebody is signed in all the same");
});

test("the app gets a code that only it can use, once, and within a minute", async () => {
  const s = service(), phone = s.phone();
  const res = await phone.signIn();
  assert.deepEqual([res.status, res.json.name, res.json.by], [200, "octocat", "github"]);
  assert.deepEqual((await phone.ask("GET", "/v1/me")).json, { name: "octocat", by: "github", handle: null, next: null, until: null, computers: 0 });

  const used = await phone.code();
  assert.equal((await s.api("POST", "/v1/signin", used)).status, 200);
  const signins = () => s.db.rows("SELECT * FROM signins").length;
  const refused = async (body, why) => { const had = signins(), r = await s.api("POST", "/v1/signin", body); assert.deepEqual([r.status, r.code, signins()], [404, "code", had], why); };
  await refused(used, "a second time");
  const other = await phone.code();
  await refused({ ...other, verifier: random() }, "with another secret");
  await refused(other, "and after such a try it's gone");
  const late = await phone.code();
  s.now += 60;
  await refused(late, "a minute later");
  await refused({ code: random(), verifier: random() }, "made up");
  const { code, verifier } = await phone.code(), both = await Promise.all([1, 2].map(() => s.api("POST", "/v1/signin", { code, verifier })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 404], "two at once");
  for (const body of [{}, { code }, { code: 1, verifier }, { code: [code], verifier }, { code, verifier: "short" }, { code, verifier: "ä".repeat(50) }, [], null, 5]) assert.equal((await s.api("POST", "/v1/signin", body)).status, 400, JSON.stringify(body));
  const claims = await phone.claim();
  await refused({ code: claims, verifier: random() }, "a claim isn't a code");
});

test("an app is called back at its address as that is written, also with a scheme of its own, and the web app behind the #", async () => {
  const challenge = await fingerprint(random()), secret = "[A-Za-z0-9_-]{43}", plain = (text) => text.replace(/[.?]/g, "\\$&");
  for (const [app, at, good, bad] of [
    ["ios", "ai.slash-rc.app://in", "ai.slash-rc.app://in?code=", "ai.slash-rc.app://in?error="],
    ["ios", "ai.slash-rc.app://in/", "ai.slash-rc.app://in/?code=", "ai.slash-rc.app://in/?error="],
    ["ios", "https://account.example.invalid/app/ios", "https://account.example.invalid/app/ios?code=", "https://account.example.invalid/app/ios?error="],
    ["web", "https://app.example.invalid/", "https://app.example.invalid/#in=", "https://app.example.invalid/#in="],
    ["web", "https://app.example.invalid/go/", "https://app.example.invalid/go/#in=", "https://app.example.invalid/go/#in="],
  ]) {
    const s = service({ APPS: { [app]: at } }), b = s.browser();
    const comes = async (options) => (await b.ask("GET", s.github.visit((await b.ask("GET", `/in/github?app=${app}&challenge=${challenge}`)).headers.get("location"), options), { headers: { "sec-fetch-site": "cross-site" } })).headers.get("location");
    assert.match(await comes(), new RegExp(`^${plain(good)}${secret}$`));
    assert.equal(await comes({ cancels: true }), `${bad}declined`);
  }
});

test("whoever began in an app hears there why they aren't signed in, and nothing is kept of it", async () => {
  for (const [app, bad] of [["ios", `${APP}?error=`], ["web", `${WEB_APP}#in=`]]) {
    const limited = { on: false }, s = service({ BACK: { limit: async () => ({ success: !limited.on }) } }), b = s.browser(), nothing = JSON.stringify(s.db.all());
    s.patience = 60;
    const begins = async (who = b) => s.github.visit((await who.ask("GET", `/in/github?app=${app}&challenge=${await fingerprint(random())}`)).headers.get("location"));
    const back = async (address, who = b) => { const { status, headers } = await who.ask("GET", address, { headers: { "sec-fetch-site": "cross-site" } }); return [status, headers.get("location")]; };
    assert.deepEqual(await back(await begins(), s.browser()), [303, `${bad}late`], "in another browser");
    const slow = await begins();
    s.now += 600;
    assert.deepEqual(await back(slow), [303, `${bad}late`], "ten minutes later");
    s.github.says = { token: "never" };
    assert.deepEqual(await back(await begins()), [303, `${bad}away`]);
    s.github.says = { token: (json) => json(200, { error: "incorrect_client_credentials" }) };
    assert.deepEqual(await back(await begins()), [303, `${bad}ours`]);
    s.github.says = {};
    limited.on = true;
    assert.deepEqual(await back(await begins()), [303, `${bad}often`]);
    limited.on = false;
    const strange = new URL(await begins());
    strange.searchParams.delete("code");
    strange.searchParams.set("error", "server_error");
    assert.deepEqual(await back(strange.href), [303, `${bad}ours`]);
    assert.equal(JSON.stringify(s.db.all()), nothing);
    s.db.fails = () => true;
    assert.deepEqual(await back(await begins()), [303, `${bad}ours`]);
    s.db.fails = null;
    const once = await begins();
    assert.doesNotMatch((await back(once))[1], /late$/);
    assert.deepEqual(await back(once), [303, `${bad}late`], "a second time");
    s.env.GITHUB = undefined;
    const begun = (site) => b.ask("GET", `/in/github?app=${app}&challenge=${"x".repeat(43)}`, { headers: { "sec-fetch-site": site } });
    const closed = await begun(app === "web" ? "same-site" : "none");
    assert.deepEqual([closed.status, closed.headers.get("location")], [303, `${bad}ours`], "when nobody can sign in with this at the moment");
    assert.equal((await begun("cross-site")).status, 404, "a link on another website never leads into an app");
  }
});

test("only a click in the web app begins its sign-in from another address, and only its own", async () => {
  const s = service(), challenge = await fingerprint(random()), b = s.browser();
  const begun = async (query, site) => (await b.ask("GET", `/in/github?${query}`, { headers: { "sec-fetch-site": site } })).headers.get("location");
  for (const site of ["same-site", "same-origin", "none"]) assert.match(await begun(`app=web&challenge=${challenge}`, site), /^https:\/\/github\.com\//, site);
  assert.equal(await begun(`app=web&challenge=${challenge}`, "cross-site"), "/account");
  assert.equal(await begun(`app=ios&challenge=${challenge}`, "same-site"), "/account");
  assert.equal(await begun("to=/", "same-site"), "/account");
});

test("the web app signs in by its own page, for as long as it is used within 180 days, and is in the list by its name", async () => {
  const s = service(), app = s.webApp(), b = s.browser();
  await household(s);
  const at = new URL(await app.goes());
  assert.equal(at.origin + at.pathname + at.search, WEB_APP, "nothing of it is in what a server would see");
  assert.deepEqual(await app.account.finish(at.hash), { name: "octocat", by: "github", computers: 1, why: "" });
  assert.deepEqual(await app.account.me(), { name: "octocat", by: "github", handle: null, next: null, until: null, computers: 1 });
  assert.deepEqual(s.db.rows("SELECT what FROM signins ORDER BY what").map((one) => one.what), ["app", "ios"]);
  assert.equal(app.window.cookies["__Host-in"], undefined, "the window that it went through isn't signed in");
  assert.match((await b.signIn("/")).text, /<b>The web app<\/b>/);
  s.now += 179 * DAY;
  assert.equal((await app.account.me()).name, "octocat");
  s.now += 179 * DAY;
  assert.equal((await app.account.me()).name, "octocat");
  s.now += 180 * DAY;
  await assert.rejects(app.account.me(), { code: "signin" });
});

test("the web app's sign-in can't delete the account, and is none in a browser", async () => {
  const s = service(), app = s.webApp(), b = s.browser();
  await app.signIn();
  const { token } = JSON.parse(app.kept.get("slash-rc.account"));
  assert.deepEqual((await s.api("DELETE", "/v1/me", undefined, { authorization: `Bearer ${token}` })).code, "signin");
  b.cookies["__Host-in"] = token;
  assert.equal((await b.press("/delete")).title, "Sign in");
  assert.equal(s.db.rows("SELECT * FROM people").length, 1);
  assert.equal((await app.account.me()).name, "octocat");
});

test("of web pages only the web app's may ask, and only for what an app needs", async () => {
  const s = service(), { phone, computer } = await household(s), own = new URL(WEB_APP).origin, said = JSON.stringify({ signin: phone.token });
  const ask = (method, path, from, more = {}) => s.ask(method, path, { headers: { ...(from !== null && { origin: from }), "content-type": "text/plain", ...more }, ...(method === "POST" && { body: said }) });
  const from = (res) => [res.headers.get("access-control-allow-origin"), res.headers.get("vary"), res.headers.get("access-control-allow-credentials")];
  assert.deepEqual(from(await ask("POST", "/v1/me", own)), [own, "Origin", null]);
  assert.equal((await ask("POST", "/v1/me", own)).json.name, "octocat");

  // Every request there is: what an app sends is open to that page, also when it is refused, and everything else is closed to it.
  const open = ["/v1/signin", "/v1/me", "/v1/claims", "/v1/signout", "/v1/doors", "/v1/doors/talk", "/v1/doors/leave", "/v1/look", "/v1/visits"], closed = ["/v1/computers", "/v1/asks", "/v1/pass", "/v1/leave"];
  for (const path of open) assert.deepEqual(from(await ask("POST", path, own)), [own, "Origin", null], path);
  for (const [method, path] of [...closed.map((one) => ["POST", one]), ["GET", "/v1/me"], ["DELETE", "/v1/me"], ["OPTIONS", "/v1/me"]]) {
    const res = await ask(method, path, own, { authorization: `Bearer ${phone.token}` });
    assert.deepEqual([res.status >= 400, ...from(res)], [true, null, "Origin", null], `${method} ${path}`);
  }
  assert.equal((await computer.ask("pass")).status, 200);

  await phone.signIn();
  const alive = JSON.stringify({ signin: phone.token });
  for (const other of ["https://example.org", "null", "http://app.example.invalid", "https://app.example.invalid:444", "https://app.example.invalid.example.org", "https://www.app.example.invalid", `${own}/`, "https://example.invalid", ""]) {
    const res = await s.ask("POST", "/v1/me", { headers: { origin: other, "content-type": "text/plain" }, body: alive });
    assert.deepEqual([res.status, res.code, ...from(res)], [403, "origin", null, "Origin", null], other);
  }
  const bare = service({ APPS: { web: "" } }), odd = service({ APPS: { web: "ai.slash-rc.app://web" } });
  for (const [one, name] of [[bare, own], [odd, "null"]]) assert.equal((await one.ask("POST", "/v1/me", { headers: { origin: name }, body: alive })).code, "origin");
});

test("only the apps on the list are called back, at the address on the list", async () => {
  const s = service(), challenge = await fingerprint(random()), b = s.browser();
  for (const query of [`app=android&challenge=${challenge}`, `app=__proto__&challenge=${challenge}`, `app=constructor&challenge=${challenge}`, "app=ios", "app=ios&challenge=short", `app=&challenge=${challenge}`]) assert.equal((await b.ask("GET", `/in/github?${query}`)).status, 404, query);
  const back = await b.ask("GET", s.github.visit((await b.ask("GET", `/in/github?app=ios&challenge=${challenge}&to=https://example.org&redirect_uri=https://example.org`)).headers.get("location")));
  assert.ok(back.headers.get("location").startsWith(`${APP}?code=`));
  assert.equal(b.cookies["__Host-in"], undefined, "the window that it went through isn't signed in");
  const off = service({ APPS: { ios: "" } });
  assert.equal((await off.browser().ask("GET", `/in/github?app=ios&challenge=${challenge}`)).status, 404, "without an address there is no such way");
});

test("a browser's sign-in lasts 30 days, the app's as long as it is used within 180", async () => {
  const s = service(), b = s.browser(), phone = s.phone();
  await b.signIn();
  await phone.signIn();
  s.now += 29 * DAY;
  assert.equal((await b.open("/")).title, "Your account");
  s.now += DAY;
  assert.equal((await b.open("/")).title, "Sign in", "also if the browser had kept its cookie");
  s.now += 149 * DAY;
  assert.equal((await phone.ask("GET", "/v1/me")).status, 200);
  s.now += 179 * DAY;
  assert.equal((await phone.ask("GET", "/v1/me")).status, 200);
  s.now += 180 * DAY;
  for (const [method, path] of [["GET", "/v1/me"], ["POST", "/v1/claims"], ["POST", "/v1/signout"], ["DELETE", "/v1/me"]]) {
    const res = await phone.ask(method, path);
    assert.deepEqual([res.status, res.code], [401, "signin"], path);
  }
});

test("a browser's sign-in is no use to the API, and the app's none in a browser", async () => {
  const s = service(), b = s.browser(), phone = s.phone();
  await b.signIn();
  await phone.signIn();
  const crossed = await s.api("GET", "/v1/me", undefined, { authorization: `Bearer ${b.cookies["__Host-in"]}` });
  assert.deepEqual([crossed.status, crossed.code], [401, "signin"]);
  const other = s.browser();
  other.cookies["__Host-in"] = phone.token;
  assert.equal((await other.open("/")).title, "Sign in");
  await other.press("/delete");
  await other.press("/signout/others");
  assert.equal(s.db.rows("SELECT * FROM people").length, 1);
  assert.equal(s.db.rows("SELECT * FROM signins").length, 2);
});

test("ten sign-ins for each person, and the one that wasn't used for the longest time goes", async () => {
  const s = service(), first = s.phone(), second = s.phone();
  await first.signIn();
  s.now += DAY;
  await second.signIn();
  s.now += DAY;
  await first.ask("GET", "/v1/me");
  for (let i = 0; i < 9; i++) await (i % 2 ? s.phone() : s.browser()).signIn();
  assert.equal(s.db.rows("SELECT * FROM signins").length, 10);
  assert.equal((await second.ask("GET", "/v1/me")).status, 401);
  assert.equal((await first.ask("GET", "/v1/me")).status, 200, "used since, so it stays");
  await s.browser().signIn("/", { id: 7, login: "somebody" });
  assert.equal(s.db.rows("SELECT * FROM signins").length, 11, "somebody else has their own ten");
});

test("an app's new sign-in takes the place of the one that it had before, whoever's that was, and of no other", async () => {
  const s = service(), b = s.browser(), phone = s.phone(), other = s.phone(), count = () => s.db.rows("SELECT * FROM signins").length;
  const isGood = async (token) => (await s.api("GET", "/v1/me", undefined, { authorization: `Bearer ${token}` })).status === 200;
  const again = async (signin, person) => s.api("POST", "/v1/signin", { ...await phone.code(person), signin });
  for (const one of [b, phone, other]) await one.signIn();
  const first = phone.token, second = (await again(first)).json.token;
  assert.deepEqual([await isGood(first), await isGood(second), await isGood(other.token), count()], [false, true, true, 3]);
  const third = (await again(second, { id: 7, login: "somebody" })).json;
  assert.deepEqual([third.name, await isGood(second), await isGood(third.token), count()], ["somebody", false, true, 3]);

  const { code } = await phone.code();
  assert.equal((await s.api("POST", "/v1/signin", { code, verifier: random(), signin: third.token })).code, "code");
  assert.equal(await isGood(third.token), true, "without a new one the earlier one stays");
  for (const signin of ["", "x", null, 5, {}, `${third.token}A`]) assert.equal((await again(signin)).code, "bad", JSON.stringify(signin));
  s.github.person = { id: 583231, login: "octocat" };
  for (const signin of [first, random(), b.cookies["__Host-in"]]) assert.equal((await again(signin)).status, 200, "one that is over, that never was, or a browser's");
  assert.equal((await b.open("/")).title, "Your account");

  // It takes no place among the ten.
  s.now += DAY;
  const last = s.phone(), theirs = () => s.db.rows("SELECT * FROM signins WHERE person = (SELECT id FROM people WHERE name = 'octocat')").length;
  while (theirs() < 10) await last.signIn();
  assert.equal((await again(last.token)).status, 200);
  assert.deepEqual([theirs(), await isGood(last.token), await isGood(other.token), (await b.open("/")).title], [10, false, true, "Your account"]);
});

test("signing out ends this one sign-in, and everywhere else all the others and what they had begun", async () => {
  const s = service(), b = s.browser(), phone = s.phone(), other = s.browser(), stranger = s.phone();
  for (const one of [b, phone, other]) await one.signIn();
  await stranger.signIn({ id: 7, login: "somebody" });
  const theirs = await stranger.claim(), claim = await phone.claim();
  const token = b.cookies["__Host-in"];
  const page = await b.press("/signout/others");
  assert.equal(page.title, "Your account");
  assert.doesNotMatch(page.text, /Sign out everywhere else/);
  assert.equal((await other.open("/")).title, "Sign in");
  assert.equal((await phone.ask("GET", "/v1/me")).status, 401);
  assert.deepEqual((await s.computer().ask("computers", { claim })).code, "claim", "whoever stole a sign-in can't go on with a claim either");
  assert.equal((await s.computer().ask("computers", { claim: theirs })).status, 200, "nobody else notices");

  assert.equal((await b.press("/signout")).title, "Sign in");
  assert.equal(b.cookies["__Host-in"], undefined);
  b.cookies["__Host-in"] = token;
  assert.equal((await b.open("/")).title, "Sign in", "the cookie is worth nothing afterwards");
  await phone.signIn({ id: 583231, login: "octocat" });
  const mine = await phone.claim();
  assert.equal((await phone.ask("POST", "/v1/signout")).status, 204);
  assert.equal((await phone.ask("GET", "/v1/me")).status, 401);
  assert.equal((await s.computer().ask("computers", { claim: mine })).code, "claim");
  assert.equal(s.db.rows("SELECT * FROM people").length, 2, "both still have their accounts");
});

test("the service answers under its own address only", async () => {
  const s = service();
  const http = await s.ask("GET", "http://account.example.invalid/add/x?y=1");
  assert.deepEqual([http.status, http.headers.get("location")], [303, `${ORIGIN}/add/x?y=1`]);
  assert.equal((await s.ask("POST", "http://account.example.invalid/signout", { headers: { origin: ORIGIN } })).status, 400);
  assert.equal((await s.ask("GET", "https://other.example.invalid/v1/me")).status, 400);
});

test("the key tool takes GitHub's two lines and nothing else, and hands on what the service can use", () => {
  const run = (args, input = "") => spawnSync(process.execPath, [fileURLToPath(new URL("../keys.mjs", import.meta.url)), ...args], { input, encoding: "utf8" });
  const id = "Ov23liExampleExample", secret = "0123456789abcdef".repeat(2) + "01234567";
  for (const input of [`${id}\n${secret}\n`, `${id}\r\n${secret}`, ` ${id} \n ${secret} \n`]) assert.deepEqual(JSON.parse(run(["github", "-"], input).stdout), { id, secret });
  for (const [args, input] of [[["github", "-"], ""], [["github", "-"], `${id}\n`], [["github", "-"], `${secret} ${id}\n${secret}`], [["github", "-"], `${id}\nthe secret\n`], [["github", id], `${id}\n${secret}`], [["github", "-", "-"], `${id}\n${secret}`], [["-"]], [["key", "-"]]]) {
    const { status, stdout, stderr } = run(args, input);
    assert.deepEqual([status, stdout], [1, ""], args.join());
    assert.ok(stderr && !stderr.includes(secret), "it says what is wrong, and not what was typed");
  }
  for (const what of ["seal", "ticket"]) {
    assert.match(run([what, "-"]).stdout, /^[A-Za-z0-9_-]{43}\n$/);
    assert.notEqual(run([what, "-"]).stdout, run([what, "-"]).stdout);
  }
});

test("without a terminal the key tool makes nothing and prints nothing, unless it is told to with a -", () => {
  const run = (args, input = "") => spawnSync(process.execPath, [fileURLToPath(new URL("../keys.mjs", import.meta.url)), ...args], { input, encoding: "utf8" });
  for (const args of [["seal"], ["sign"], ["ticket"], ["github"]]) {
    const { status, stdout, stderr } = run(args, "Ov23liExampleExample\n" + "0123456789abcdef".repeat(3) + "\n");
    assert.deepEqual([status, stdout, /only in a terminal\. Nothing was made\. To have it printed instead, put - after the name\.\n$/.test(stderr)], [1, "", true], args[0]);
    assert.ok(!/INVITE_PUBLIC_KEY|0123456789abcdef/.test(stderr), "nor anything of a key on the side");
  }
  const signed = run(["sign", "-"]), { kty, crv, x, d } = JSON.parse(signed.stdout);
  assert.deepEqual([kty, crv, signed.stderr, d.length], ["OKP", "Ed25519", `For the relay, in INVITE_PUBLIC_KEY: ${x}\n`, 43]);
});
