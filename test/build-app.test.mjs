// The hosted build of the app: complete, named after its contents, tied to one relay, and served with a policy that says so.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { buildApp, serveRules, sha256, writeApp } from "../tools/build-app.mjs";
import { createStatic, nginxConf, readRules } from "../tools/static.mjs";
import { ROOT, tempDir } from "./support/daemon.mjs";

const AT = { relay: "wss://relay.example.invalid/v1", origin: "https://app.example.invalid" }, SIGNS = { ...AT, account: "https://account.example.invalid", by: "github" };
const imports = (text) => [...text.matchAll(/^(?:import|export)\b[^;"']*?["'](\.{1,2}\/[^"']+)["'];/gm)].map((m) => m[1]);

test("everything the app loads is in the build, and nothing from the home-network app is", () => {
  const { files, release } = buildApp(AT);
  for (const [route, data] of files) if (route.endsWith(".js") && route !== "/sw.js") for (const to of imports(data)) assert.ok(files.has(path.posix.join(path.posix.dirname(route), to)), `${route} imports ${to}`);
  const html = files.get("/index.html");
  for (const [, url] of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) assert.ok(files.has(url), url);
  const shell = JSON.parse(/const SHELL = (\[.*\]);/.exec(files.get("/sw.js"))[1]);
  for (const url of shell) assert.ok(url === "/" || files.has(url), url);
  assert.ok([...files.keys()].filter((f) => f.endsWith(".js") && f !== "/sw.js").every((f) => shell.includes(f)), "the worker keeps every module");
  const pictures = [...JSON.parse(String(files.get("/manifest.webmanifest"))).icons.map((i) => i.src), ...[...files.get("/sw.js").matchAll(/(?:icon|badge): "(\/[^"]+)"/g)].map((m) => m[1])];
  assert.ok(pictures.length === 5 && pictures.every((f) => files.has(f)), pictures.join(" "));
  const all = [...files.values()].join("\n");
  assert.ok(!all.includes("slash-rc.device") && ![...files.keys()].some((f) => /seal|link-lan|noble-ciphers/.test(f)), "no home-network pairing code");
  assert.ok(files.get(`/r/${release}/config.js`).includes(JSON.stringify(AT.relay)));
});

test("a release is named after every byte of it", () => {
  const a = buildApp(AT), b = buildApp(AT), other = buildApp({ ...AT, relay: "wss://other.example.invalid/v1" });
  assert.equal(a.release, b.release);
  assert.notEqual(a.release, other.release);
  const about = JSON.parse(a.files.get("/release.json"));
  assert.deepEqual([about.release, about.relay, about.origin], [a.release, AT.relay, AT.origin]);
  assert.deepEqual(Object.keys(about.files).sort(), [...a.files.keys()].filter((f) => f !== "/release.json").sort());
  for (const [f, sum] of Object.entries(about.files)) assert.equal(sha256(a.files.get(f)), sum, f);
});

test("only a relay over TLS, on a name of its own, will do", () => {
  for (const bad of [{ relay: "ws://relay.example.invalid/v1" }, { relay: "wss://relay.example.invalid/" }, { relay: "https://relay.example.invalid/v1" }, { relay: "" }, { origin: "http://app.example.invalid" }, { origin: "https://app.example.invalid/x" }, { origin: "" }, { relay: "wss://app.example.invalid/v1" }]) assert.throws(() => buildApp({ ...AT, ...bad }), JSON.stringify(bad));
  assert.ok(buildApp({ relay: "ws://127.0.0.1:1234/v1", origin: "http://127.0.0.1:5678" }).release);
});

test("signing in is only in an app that was built for an account service, which may talk to that one as well, and says so", () => {
  const without = buildApp(AT), app = buildApp(SIGNS), names = ({ files, release }) => [...files.keys()].map((f) => f.replace(`/r/${release}/`, "")).sort(), file = ({ files, release }, name) => files.get(`/r/${release}/${name}`);
  assert.deepEqual(names(app).filter((f) => !names(without).includes(f)), ["account.js", "cpace.js", "door.js", "guest.js", "leaf.js", "names.js", "people.js", "report.js"]);
  assert.deepEqual(names(without).filter((f) => !names(app).includes(f)), []);
  assert.equal(file(without, "signin.js"), "// Written by tools/build-app.mjs.\nexport const SignIn = null;\n");
  assert.equal(file(app, "signin.js"), fs.readFileSync(path.join(ROOT, "web", "signin.js"), "utf8"));
  for (const text of without.files.values()) assert.doesNotMatch(String(text), /Continue with|slash-rc\.signin|\/v1\/doors/);
  const says = (a) => { const { files, ...about } = JSON.parse(a.files.get("/release.json")); return Object.keys(about).join(); };
  assert.deepEqual([says(without), says(app)], ["version,release,relay,origin", "version,release,relay,origin,account,by"]);
  const about = JSON.parse(app.files.get("/release.json"));
  assert.deepEqual([about.account, about.by, about.release === without.release], [SIGNS.account, ["github"], false]);
  assert.ok(file(app, "config.js").includes('ACCOUNT = "https://account.example.invalid"') && file(app, "config.js").includes('BY = ["github"]') && !file(without, "config.js").includes("ACCOUNT"));
  const to = (a) => /(?:^|; )connect-src ([^;]*)/.exec(a.serve.headers["content-security-policy"])[1];
  assert.deepEqual([to(without), to(app)], [AT.relay, `${AT.relay} ${SIGNS.account}/v1/`]);
  assert.equal(buildApp({ ...SIGNS, by: ["github"] }).release, app.release, "as release.json has it");
});

test("an account service has a name of its own, and comes with the ways to sign in there", () => {
  for (const bad of [{ account: "http://account.example.invalid" }, { account: `${SIGNS.account}/v1` }, { account: "account.example.invalid" }, { account: "" }]) assert.throws(() => buildApp({ ...SIGNS, ...bad }), /--account has to/, JSON.stringify(bad));
  for (const bad of ["", "google", "github,google", "github,github", "GitHub", []]) assert.throws(() => buildApp({ ...SIGNS, by: bad }), /--by says/, JSON.stringify(bad));
  for (const same of [AT.origin, "https://relay.example.invalid"]) assert.throws(() => buildApp({ ...SIGNS, account: same }), /the app, the relay and the account service need host names of their own/);
  // Apple's button needs Apple's logo, which isn't in this repository.
  const there = ["apple-white.svg", "apple-black.svg"].every((f) => fs.existsSync(path.join(ROOT, "accounts", "src", f)));
  if (!there) return assert.throws(() => buildApp({ ...SIGNS, by: "github,apple" }), /Apple's logo.*accounts\/src/s);
  const { files, release } = buildApp({ ...SIGNS, by: "github,apple" });
  assert.ok(files.has(`/r/${release}/apple-white.svg`) && files.has(`/r/${release}/apple-black.svg`));
});

test("the policy lets the app talk to its relay and nothing else, on the test server and in nginx alike", async () => {
  const dir = path.join(tempDir("rc-build-"), "app");
  try {
    writeApp(dir, AT);
    const csp = serveRules(AT.relay).headers["content-security-policy"];
    assert.match(csp, /(^|; )default-src 'none'/);
    assert.match(csp, /(^|; )connect-src wss:\/\/relay\.example\.invalid\/v1(;|$)/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /unsafe|\*|https?:/);
    const server = createStatic(dir);
    await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
    const get = (route) => fetch(`http://127.0.0.1:${server.address().port}${route}`);
    const page = await get("/"), worker = await get("/sw.js"), { release } = JSON.parse(fs.readFileSync(path.join(dir, "release.json"), "utf8")), module = await get(`/r/${release}/app.js`);
    assert.deepEqual([page.status, worker.status, module.status, (await get("/_serve.json")).status, (await get("/nothing")).status], [200, 200, 200, 404, 404]);
    assert.equal(page.headers.get("content-security-policy"), csp);
    assert.equal(worker.headers.get("content-security-policy"), "default-src 'none'; connect-src 'self'");
    assert.deepEqual([page.headers.get("cache-control"), worker.headers.get("cache-control")], ["no-cache, no-transform", "no-cache, no-transform"]);
    assert.match(module.headers.get("cache-control"), /immutable/);
    for (const gap of [`/r/${release}/nothing.js`, "/r/0123456789abcdef/app.js", "/nothing.js"]) assert.match((await get(gap)).headers.get("cache-control"), /^no-store/, `${gap}: a browser would keep the gap`);
    server.closeAllConnections();
    server.close();
    const conf = nginxConf(dir);
    assert.ok(conf.includes(`add_header content-security-policy "${csp}" always;`));
    assert.match(conf, /location = \/sw\.js \{[^}]*connect-src 'self'"/);
    assert.match(conf, /map \$status \$kept \{ default "no-store[^"]*"; ~\^\(200\|206\|304\)\$ "[^"]*immutable"; \}/);
    assert.match(conf, /location \/r\/ \{[^}]*add_header cache-control \$kept always;/);
    // What can't be written safely into nginx's configuration is refused.
    for (const rules of [{ headers: { "x-a": 'a" ; evil' } }, { headers: { "X A": "b" } }, { files: { "/sw.js; }": {} } }, { files: { "/sw.js": { "x-a": "$host" } } }, { immutable: "/../" }]) {
      fs.writeFileSync(path.join(dir, "_serve.json"), JSON.stringify(rules));
      assert.throws(() => readRules(dir), JSON.stringify(rules));
    }
    // It never clears a folder it didn't make.
    const mine = tempDir("rc-mine-");
    fs.writeFileSync(path.join(mine, "notes.txt"), "keep");
    assert.throws(() => writeApp(mine, AT), /something else/);
    assert.equal(fs.readFileSync(path.join(mine, "notes.txt"), "utf8"), "keep");
    fs.rmSync(mine, { recursive: true });
  } finally {
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  }
});

test("the iPhone app says it with the web app's own files", () => {
  const at = "ios/Kit/Sources/SlashRCKit/Web", from = { "marked.js": "web/vendor", "LICENSE-marked.txt": "web/vendor" };
  const files = fs.readdirSync(path.join(ROOT, at)), named = /resources: \[(.*?)\]/.exec(fs.readFileSync(path.join(ROOT, "ios", "Kit", "Package.swift"), "utf8"))[1];
  assert.deepEqual(files.sort(), JSON.parse(`[${named}]`).sort());
  for (const f of files) {
    const own = path.join(ROOT, at, f), original = `${from[f] || "web"}/${f}`;
    assert.ok(fs.lstatSync(own).isFile(), `${f} is a copy: some tools don't follow a link, and say so to whoever installs slash-rc`);
    assert.ok(fs.readFileSync(own).equals(fs.readFileSync(path.join(ROOT, original))), `${original} has changed. Copy it: cp ${original} ${at}/`);
  }
});

test("the computer serves every file the home-network app loads, and its worker keeps them", () => {
  const web = path.join(ROOT, "web"), lan = fs.readFileSync(path.join(ROOT, "lib", "lan.mjs"), "utf8");
  const served = new Map([...lan.matchAll(/^ {2}"(\/[^"]*)": \["([^"]+)"/gm)].map((m) => [m[1], m[2]]));
  const kept = JSON.parse(/const SHELL = (\[.*\]);/.exec(fs.readFileSync(path.join(web, "sw.js"), "utf8"))[1]);
  const seen = new Set();
  const follow = (url) => {
    if (seen.has(url)) return;
    seen.add(url);
    assert.ok(served.has(url), `${url} is served`);
    assert.ok(kept.includes(url), `${url} is kept by the worker`);
    for (const to of imports(fs.readFileSync(path.join(web, served.get(url)), "utf8"))) follow(path.posix.join(path.posix.dirname(url), to));
  };
  follow("/app.js");
  assert.ok(seen.size > 10);
  for (const url of kept) assert.ok(served.has(url), url);
  assert.ok(![...seen].some((f) => /cloud|noise|channel|relay|signin|account|door/.test(f)), "and none of the Cloud's");
});

test("somebody is reported to whoever runs the service, and to nobody if they gave no address", () => {
  const config = ({ files, release }) => files.get(`/r/${release}/config.js`), about = (a) => JSON.parse(a.files.get("/release.json")).contact;
  const without = buildApp(SIGNS), app = buildApp({ ...SIGNS, contact: "help@example.invalid" });
  assert.ok(config(without).includes('CONTACT = ""') && config(app).includes('CONTACT = "help@example.invalid"'));
  assert.deepEqual([about(without), about(app)], [undefined, "help@example.invalid"]);
  for (const text of [...without.files.values(), ...app.files.values()]) assert.doesNotMatch(String(text), /hello@slash-rc/, "ours is in no app that somebody builds");
  assert.deepEqual(app.serve, without.serve, "a link to a mail needs nothing of the policy");
  assert.throws(() => buildApp({ ...AT, contact: "help@example.invalid" }), /needs --account/);
  for (const contact of ["help", "help@example", "help@example.invalid?bcc=x@example.org", "a b@example.org"]) assert.throws(() => buildApp({ ...SIGNS, contact }), /--contact has to look like/, contact);
});
