// The account service on this computer, with stand-ins for what is around it: Cloudflare's database, GitHub, Apple, a browser, a phone, the web app and a computer.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "../../test/support/home.mjs";
import { fingerprint, proofOf } from "../../lib/cloud/proof.mjs";
import { Time } from "../../test/support/clock.mjs";
import { Account } from "../../web/account.js";
import { Opener } from "../../web/door.js";
import accounts, { handle } from "../src/accounts.mjs";

export const DAY = 86400, START = Date.UTC(2026, 10, 17, 9, 30) / 1000; // November 17, 2026, in the morning
export const ORIGIN = "https://account.example.invalid", SITE = "https://example.invalid", CONTACT = "help@example.invalid", APP = "ai.slash-rc.app://in", WEB_APP = "https://app.example.invalid/";
export const random = () => crypto.randomBytes(32).toString("base64url");

// What the service says to whoever runs it (providers.mjs), kept here instead of in the tests' output.
export const told = [];
const error = console.error;
console.error = (...all) => (typeof all[0] === "string" && /^(github|apple) /.test(all[0]) ? told.push(all.join(" ")) : error(...all));
export const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

// ---------- Cloudflare's D1 ----------

// As much of it as the service uses, on SQLite: a batch is one transaction. fails(sql, n) can stop it before the n-th statement since it was set.
export class D1 {
  constructor() {
    this.db = new DatabaseSync(":memory:");
    for (const file of fs.readdirSync(new URL("../migrations/", import.meta.url)).sort()) this.db.exec(fs.readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    Object.assign(this, { fails: null, count: 0, batches: 0, queries: new Set(), lost: false });
  }

  prepare(sql) {
    if (/['"]?[A-Za-z0-9_-]{43}/.test(sql)) throw new Error(`a value in a query's text: ${sql}`);
    this.queries.add(sql);
    const statement = (values) => ({
      sql, values,
      bind: (...given) => {
        for (const value of given) if (!["string", "number"].includes(typeof value) && value !== null) throw new Error(`D1_TYPE_ERROR: Type '${typeof value}' not supported`);
        return statement(given);
      },
    });
    return statement([]);
  }

  async batch(statements) {
    await null; // others have their turn before it, never during it
    this.batches++;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map(({ sql, values }) => {
        if (this.fails?.(sql, this.count++)) throw new Error("D1_ERROR: the database is away");
        return { success: true, results: this.db.prepare(sql).all(...values).map((row) => ({ ...row })), meta: {} };
      });
      this.db.exec("COMMIT");
      if (this.lost) throw new Error("D1_ERROR: Network connection lost.");
      return results;
    } catch (err) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw err;
    }
  }

  rows(sql, ...values) { return this.db.prepare(sql).all(...values).map((row) => ({ ...row })); }
  // Everything that is kept, as one text.
  all() { return Object.fromEntries(["people", "computers", "signins", "once", "doors", "handles", "picked", "requests", "refused", "connected", "blocked"].map((table) => [table, this.rows(`SELECT * FROM ${table}`)])); }
}

// ---------- GitHub ----------

export class GitHub {
  constructor(id, secret, callback) {
    Object.assign(this, { id, secret, person: { id: 583231, login: "octocat" }, codes: new Map(), tokens: new Map(), asked: [], says: {}, callback });
    this.fetch = this.fetch.bind(this);
  }

  // Somebody opens the address that they were sent to, and presses "Authorize" there, or "Cancel".
  visit(address, { cancels = false } = {}) {
    const url = new URL(address), said = Object.fromEntries(url.searchParams);
    if (url.origin !== "https://github.com" || url.pathname !== "/login/oauth/authorize" || said.client_id !== this.id || said.redirect_uri !== this.callback) throw new Error(`GitHub shows an error for ${address}`);
    if (said.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(said.code_challenge) || said.scope !== undefined) throw new Error("not the way it should be asked");
    const back = new URL(said.redirect_uri);
    back.searchParams.set("state", said.state);
    if (cancels) { back.searchParams.set("error", "access_denied"); back.searchParams.set("error_description", "The user has denied your application access."); return back.href; }
    const code = crypto.randomBytes(10).toString("hex");
    this.codes.set(code, { challenge: said.code_challenge, person: this.person });
    back.searchParams.set("code", code);
    return back.href;
  }

  // says: what it answers instead, for each of "token", "user" and "delete"
  async fetch(address, request) {
    const url = new URL(address), json = (status, said) => new Response(typeof said === "string" ? said : JSON.stringify(said), { status });
    const what = url.href === "https://github.com/login/oauth/access_token" && request.method === "POST" ? "token" : url.href === "https://api.github.com/user" && !request.method ? "user"
      : url.href === `https://api.github.com/applications/${this.id}/token` && request.method === "DELETE" ? "delete" : null;
    this.asked.push({ what, url: url.href, ...request });
    if (!what || !request.headers["user-agent"] || request.redirect !== "manual") throw new Error(`GitHub doesn't know ${url.href}`);
    const instead = this.says[what];
    if (instead === "never") return new Promise((_, no) => { request.signal.addEventListener("abort", () => no(request.signal.reason)); });
    if (instead) return instead(json);
    if (what === "token") {
      const said = JSON.parse(request.body), code = this.codes.get(said.code);
      if (said.client_id !== this.id || said.client_secret !== this.secret) return json(200, { error: "incorrect_client_credentials" });
      this.codes.delete(said.code);
      if (!code || said.redirect_uri !== this.callback || crypto.createHash("sha256").update(said.code_verifier).digest("base64url") !== code.challenge) return json(200, { error: "bad_verification_code" });
      const token = `gho_${crypto.randomBytes(18).toString("hex")}`;
      this.tokens.set(token, code.person);
      return json(200, { access_token: token, token_type: "bearer", scope: "", expires_in: 28800, refresh_token: `ghr_${crypto.randomBytes(18).toString("hex")}` });
    }
    if (what === "user") {
      const person = this.tokens.get(request.headers.authorization?.replace("Bearer ", ""));
      return person ? json(200, { ...person, name: "Mona Lisa Octocat", email: "mona@example.org", company: "Example", location: "Somewhere" }) : json(401, { message: "Bad credentials" });
    }
    if (request.headers.authorization !== `Basic ${Buffer.from(`${this.id}:${this.secret}`).toString("base64")}`) return json(401, {});
    return new Response(null, { status: this.tokens.delete(JSON.parse(request.body).access_token) ? 204 : 404 });
  }
}

// ---------- Apple ----------

// One team at Apple with one key. `web` stands for this website, `app` for the iPhone app.
export const TEAM = { team: "EXAMPLE123", key: "KEYEXAMPL1", web: "org.example.account", app: "org.example.app" };
const theirs = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });

export class Apple {
  constructor(callback, time) {
    Object.assign(this, TEAM, { person: "001234.0123456789abcdef0123456789abcdef.0930", codes: new Map(), asked: [], says: null, lies: {}, callback, time });
    this.fetch = this.fetch.bind(this);
  }

  get sec() { return Math.floor(this.time.now / 1000); }

  // Somebody opens the address that they were sent to, and signs in there, or taps "Cancel".
  visit(address, { cancels = false } = {}) {
    const url = new URL(address), { client_id: id, redirect_uri: to, response_type: type, response_mode: mode, state, nonce, ...more } = Object.fromEntries(url.searchParams);
    if (url.origin !== "https://appleid.apple.com" || url.pathname !== "/auth/authorize" || id !== this.web || to !== this.callback) throw new Error(`Apple shows an error for ${address}`);
    if (type !== "code" || mode !== "query" || !state || !/^[A-Za-z0-9_-]{43}$/.test(nonce) || Object.keys(more).length) throw new Error("not the way it should be asked");
    const back = new URL(to);
    back.searchParams.set("state", state);
    if (cancels) back.searchParams.set("error", "user_cancelled_authorize"); else back.searchParams.set("code", this.code({ id, nonce, back: to }));
    return back.href;
  }

  // Without more than a nonce this is what the iPhone app gets from the phone itself.
  code({ id = this.app, nonce, back }) {
    const code = `c${crypto.randomBytes(16).toString("hex")}.0.mrxs.${crypto.randomBytes(16).toString("base64url")}`;
    this.codes.set(code, { id, nonce, back, person: this.person, until: this.sec + 300 });
    return code;
  }

  // Whether it is that team who asks, for one of its two.
  knows(secret, id) {
    const [head, body, signature] = secret.split("."), read = (part) => JSON.parse(Buffer.from(part, "base64url")), h = read(head), b = read(body);
    return h.alg === "ES256" && h.kid === this.key && b.iss === this.team && b.aud === "https://appleid.apple.com" && b.sub === id && [this.web, this.app].includes(id) && b.iat <= this.sec && b.exp > this.sec && b.exp - b.iat <= 600
      && crypto.verify("sha256", Buffer.from(`${head}.${body}`), { key: theirs.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
  }

  // says: what it answers instead. lies: what is different in its token; what is undefined there is left out.
  async fetch(address, request) {
    const json = (status, said) => new Response(typeof said === "string" ? said : JSON.stringify(said), { status });
    this.asked.push({ url: address, ...request });
    if (address !== "https://appleid.apple.com/auth/token" || request.method !== "POST" || request.redirect !== "manual" || request.headers["content-type"] !== "application/x-www-form-urlencoded") throw new Error(`Apple doesn't know ${address}`);
    if (this.says === "never") return new Promise((_, no) => { request.signal.addEventListener("abort", () => no(request.signal.reason)); });
    if (this.says) return this.says(json);
    const said = Object.fromEntries(new URLSearchParams(request.body)), code = this.codes.get(said.code);
    if (!this.knows(said.client_secret, said.client_id)) return json(400, { error: "invalid_client" });
    if (said.grant_type !== "authorization_code") return json(400, { error: "unsupported_grant_type" });
    this.codes.delete(said.code);
    if (!code || code.id !== said.client_id || code.back !== said.redirect_uri || code.until <= this.sec) return json(400, { error: "invalid_grant", error_description: "The code has expired or has been revoked." });
    const claims = { iss: "https://appleid.apple.com", aud: code.id, exp: this.sec + 86400, iat: this.sec, sub: code.person, nonce: code.nonce, at_hash: "c29tZWJvZHkgaGFz", email: "mona@example.org", email_verified: true, is_private_email: true, auth_time: this.sec, nonce_supported: true, ...this.lies };
    const token = [{ kid: "theirs", alg: "RS256" }, claims].map((one) => Buffer.from(JSON.stringify(one)).toString("base64url")).join(".");
    return json(200, { access_token: `a${random()}`, token_type: "Bearer", expires_in: 3600, refresh_token: `r${random()}`, id_token: `${token}.${random()}` });
  }
}

// ---------- the service ----------

export const makes = (args, input) => spawnSync(process.execPath, [new URL("../keys.mjs", import.meta.url).pathname, ...args], { input, encoding: "utf8" });
const secret = (args, input) => {
  const made = makes(args, input);
  if (made.status) throw new Error(made.stderr);
  return made;
};
// Apple's key, in a file as Apple hands it out.
export function keyFile(name = `AuthKey_${TEAM.key}.p8`, { privateKey } = theirs) {
  const file = path.join(tempDir("slash-rc account-"), name);
  fs.writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }));
  return file;
}
const ID = "Ov23liExampleExample", HIDDEN = "c0ffee".repeat(6);
const SIGN = secret(["sign", "-"]), SEAL = secret(["seal", "-"]).stdout.trim(), TICKET = secret(["ticket", "-"]).stdout.trim(), GITHUB = secret(["github", "-"], `${ID}\n${HIDDEN}\n`).stdout.trim();
// The secret for signing in with Apple. A service has it only if it is given to it: service({ APPLE }).
export const APPLE = secret(["apple", "-"], `${keyFile()}\n${TEAM.team}\n${TEAM.web}\n${TEAM.app}\n`).stdout.trim();
export const RELAY_KEY = /^For the relay, in INVITE_PUBLIC_KEY: ([A-Za-z0-9_-]{43})\n$/.exec(SIGN.stderr)[1];

export function service(more = {}) {
  const s = {
    time: new Time(START * 1000), db: new D1(), from: "192.0.2.10", said: [], patience: 5000, logo: true, // logo: whether Apple's is among the files
    env: { SIGN: SIGN.stdout.trim(), SEAL, TICKET, GITHUB, ORIGIN, SITE, CONTACT, APPS: { ios: APP, web: WEB_APP }, ...more },
    get now() { return Math.floor(this.time.now / 1000); },
    set now(sec) { this.time.now = sec * 1000; },
  };
  s.env.DB = s.db;
  s.env.FILES = { fetch: async (url) => new Response(null, { status: s.logo && /^\/apple-(white|black)\.svg$/.test(new URL(url).pathname) ? 200 : 404 }) };
  s.github = new GitHub(ID, HIDDEN, `${s.env.ORIGIN}/in/github/back`);
  s.apple = new Apple(`${s.env.ORIGIN}/in/apple/back`, s.time);
  const asks = (address, request) => (new URL(address).hostname === "appleid.apple.com" ? s.apple : s.github).fetch(address, request);
  // Every answer is kept in s.said, to look for things in it that shouldn't be there.
  s.ask = async (method, path, { headers = {}, body, from = s.from } = {}) => {
    const waits = [], url = new URL(path, s.env.ORIGIN); // s.now, not s.time: the relay's tests put a clock of their own there
    const res = await handle(new Request(url, { method, headers: { "cf-connecting-ip": from, ...headers }, body }), s.env, { now: s.now * 1000, clock: s.time.clock, sleep: s.time.sleep, fetch: asks, wait: (promise) => waits.push(promise), patience: s.patience });
    const text = await res.text();
    s.said.push({ method, path: url.pathname + url.search, status: res.status, headers: [...res.headers].map(([k, v]) => `${k}: ${v}`).join("\n"), text });
    await Promise.all(waits);
    return { status: res.status, headers: res.headers, text, get json() { return JSON.parse(text); }, get code() { return JSON.parse(text).error.code; }, title: /<title>(.*?) · slash-rc Cloud<\/title>/.exec(text)?.[1], heading: /<h1>(.*?)<\/h1>/.exec(text)?.[1] };
  };
  s.api = (method, path, body, headers) => s.ask(method, path, { headers: { ...(body && { "content-type": "application/json" }), ...headers }, body: body && JSON.stringify(body) });
  s.clears = () => accounts.scheduled({ scheduledTime: s.now * 1000 }, s.env);
  s.browser = () => new Browser(s);
  s.phone = () => new Phone(s);
  s.webApp = (more) => new WebApp(s, more);
  s.computer = () => new Computer(s);
  return s;
}

// ---------- who uses it ----------

export class Browser {
  constructor(s) { Object.assign(this, { s, cookies: {}, at: null }); }

  async ask(method, path, { form, headers = {}, ...more } = {}) {
    const cookie = Object.entries(this.cookies).map(([name, value]) => `${name}=${value}`).join("; ");
    const res = await this.s.ask(method, path, {
      headers: { ...(cookie && { cookie }), "sec-fetch-site": "same-origin", ...(method === "POST" && { origin: this.s.env.ORIGIN, "content-type": "application/x-www-form-urlencoded" }), ...headers },
      body: form && new URLSearchParams(form).toString(), ...more,
    });
    for (const line of res.headers.getSetCookie()) {
      const [, name, value, rules] = /^([^=]+)=([^;]*); (.*)$/.exec(line);
      if (!name.startsWith("__Host-") || !/\bSecure\b/.test(rules) || !/\bHttpOnly\b/.test(rules) || !/\bPath=\/(;|$)/.test(rules) || /Domain/i.test(rules) || !/SameSite=Lax/.test(rules)) throw new Error(`a browser wouldn't take this cookie, or shouldn't: ${line}`);
      if (/\bMax-Age=0\b/.test(rules)) delete this.cookies[name]; else this.cookies[name] = value;
    }
    return res;
  }

  // Follows where it is sent within the service, as a browser does.
  async open(path, more, method = "GET") {
    let res = await this.ask(method, path, more);
    for (let n = 0; (res.status === 303 || res.status === 302) && n < 5; n++) {
      const to = res.headers.get("location");
      if (!to.startsWith("/") && !to.startsWith(`${this.s.env.ORIGIN}/`)) break;
      this.at = to;
      res = await this.ask("GET", to);
    }
    return res;
  }

  press(path, form) { return this.open(path, { form: form ?? {} }, "POST"); }

  // "Continue with GitHub", or with Apple, and yes there. Gives the page that they end up on.
  async signIn(to = "/", person, by = "github") {
    if (person) this.s[by].person = person;
    const away = await this.ask("GET", `/in/${by}?to=${encodeURIComponent(to)}`);
    return this.open(this.s[by].visit(away.headers.get("location")), { headers: { "sec-fetch-site": "cross-site" } });
  }
}

export class Phone {
  constructor(s) { Object.assign(this, { s, token: null }); }

  async code(person, verifier = random()) {
    if (person) this.s.github.person = person;
    const window = new Browser(this.s), away = await window.ask("GET", `/in/github?app=ios&challenge=${await fingerprint(verifier)}`, { headers: { "sec-fetch-site": "none" } });
    const back = await window.ask("GET", this.s.github.visit(away.headers.get("location")), { headers: { "sec-fetch-site": "cross-site" } });
    const [, code] = back.headers.get("location").split(`${this.s.env.APPS.ios}?code=`);
    if (!code) throw new Error(`not the app, or no code: ${back.headers.get("location")}`);
    return { code, verifier };
  }

  async signIn(person) {
    const res = await this.s.api("POST", "/v1/signin", await this.code(person));
    this.token = res.json.token;
    return res;
  }

  // "Continue with Apple" in the app itself, without a page.
  async signInByApple(person, verifier = random()) {
    if (person) this.s.apple.person = person;
    const res = await this.s.api("POST", "/v1/signin/apple", { code: this.s.apple.code({ nonce: await fingerprint(verifier) }), verifier });
    this.token = res.json.token;
    return res;
  }

  ask(method, path, body, headers) { return this.s.api(method, path, body, { authorization: `Bearer ${this.token}`, ...headers }); }
  async claim() { return (await this.ask("POST", "/v1/claims")).json.claim; }
}

// The web app in somebody's browser. What web/account.js asks for goes out as from the app's page, and comes back only if a browser would let that page read
// it. from: the address that its requests come from.
export class WebApp {
  constructor(s, { from = s.from, storage } = {}) {
    const kept = new Map();
    Object.assign(this, { s, from, window: new Browser(s), kept, asked: [], lost: null });
    this.account = new Account({
      url: s.env.ORIGIN, clock: s.time.clock, sleep: s.time.sleep, fetch: (...all) => this.fetch(...all),
      storage: storage === undefined ? { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)); }, removeItem: (key) => { kept.delete(key); } } : storage,
    });
  }

  // lost: with "answer" the next request gets there and nothing comes back, with "way" it doesn't get there.
  async fetch(address, { method, body, headers, credentials, redirect, signal, ...more }) {
    const { origin } = new URL(WEB_APP), { pathname } = new URL(address), { lost } = this, away = () => new TypeError("Failed to fetch");
    if (method !== "POST" || typeof body !== "string" || headers || credentials !== "omit" || redirect !== "error" || Object.keys(more).length) throw new Error("a browser would ask first, send a cookie, or go elsewhere");
    this.asked.push({ path: pathname, at: this.s.time.now, body });
    this.lost = null;
    if (lost === "way" || signal?.aborted) throw away();
    const gone = new Promise((_, no) => { signal?.addEventListener("abort", () => no(away()), { once: true }); });
    const res = await Promise.race([gone, this.s.ask(method, pathname, { headers: { origin, "content-type": "text/plain;charset=UTF-8", "sec-fetch-site": "same-site" }, body, from: this.from })]);
    if (lost === "answer" || res.headers.get("access-control-allow-origin") !== origin) throw away();
    return new Response(res.status === 204 ? null : res.text, { status: res.status, headers: res.headers });
  }

  // "Continue with GitHub" in the app, or with Apple, and yes there. Gives the address that the browser is at then.
  async goes({ person, cancels, why, by = "github", site = "same-site" } = {}) {
    if (person) this.s[by].person = person;
    const away = await this.window.ask("GET", this.account.begin(by, why), { headers: { "sec-fetch-site": site } });
    return (await this.window.ask("GET", this.s[by].visit(away.headers.get("location"), { cancels }), { headers: { "sec-fetch-site": "cross-site" } })).headers.get("location");
  }

  async signIn(person, by) { return this.account.finish(new URL(await this.goes({ person, by })).hash); }
}

export class Computer {
  constructor(s) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    Object.assign(this, { s, privateKey, key: publicKey.export({ format: "jwk" }).x, asked: [] });
  }

  // what: the last part of the address. claim, or ask with pass: what goes along, signed. as: anything to be different in the request, or in what is signed.
  async ask(what, { claim, ask, as = {}, signed = {} } = {}) {
    const said = { what, host: new URL(this.s.env.ORIGIN).host, key: this.key, at: this.s.now, claim: (claim || ask) && await fingerprint(claim || ask), ...signed };
    const proof = crypto.sign(null, proofOf(said), this.privateKey).toString("base64url");
    return this.s.api("POST", `/v1/${what}`, { ...(claim && { claim }), ...(ask && { ask }), key: this.key, at: said.at, proof, ...as });
  }

  async link() { return `/add/${(await this.ask("asks")).json.ask}`; }

  // What it says on its visits to a door: signed together, as the text that JSON.stringify makes of the three.
  async visits(said, more = {}) { return this.ask("visits", { as: said, signed: { claim: await fingerprint(JSON.stringify([said.say, said.have, said.wait])) }, ...more }); }

  // The computer as the device that is in already. asked: when it asked for what.
  opener(more) {
    const ask = async (path, said) => {
      this.asked.push({ path: `/v1/${path}`, at: this.s.time.now });
      const res = await (path === "visits" ? this.visits(said) : this.ask(path));
      if (res.status !== 200) throw Object.assign(new Error(res.code), { code: res.code });
      return res.json;
    };
    let kept = null;
    return new Opener({ ask, host: new URL(this.s.env.ORIGIN).host, from: "studio", account: "octocat", store: { load: () => kept, save: (what) => { kept = what; } }, clock: this.s.time.clock, sleep: this.s.time.sleep, ...more });
  }
}

// Somebody with a user name, a phone and a computer. n tells one from another: that is their number at GitHub.
export async function known(s, handle, n) {
  const one = await household(s, { id: n, login: `${handle}-there` });
  if ((await one.phone.ask("POST", "/v1/handle", { handle })).status !== 200) throw new Error(`${handle} can't be had`);
  const about = async (what, name) => { const res = await one.phone.ask("POST", `/v1/people/${what}`, { name }); return res.status === 204 ? "done" : res.status === 200 ? res.json.is : [res.json.error.code, res.json.error.of].filter(Boolean).join(" "); };
  return Object.assign(one, { handle, about, people: async () => (await one.phone.ask("GET", "/v1/people")).json });
}
export async function connect(a, b) {
  const all = [await a.about("ask", b.handle), await b.about("accept", a.handle)].join();
  if (all !== "asked,done") throw new Error(all);
}

// Somebody with a phone, and a computer that is in.
export async function household(s, person) {
  const phone = s.phone(), computer = s.computer();
  await phone.signIn(person);
  const added = await computer.ask("computers", { claim: await phone.claim() });
  return { phone, computer, added };
}
