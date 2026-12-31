#!/usr/bin/env node
// Builds the hosted phone app for one relay: the files local mode serves, with the link that goes through a relay in place of
// the one for the home network. Nothing is bundled, minified or downloaded, so what a browser runs can be read here, and
// tools/verify-app.mjs can compare it with a checkout file by file.
//
//   node tools/build-app.mjs --relay wss://relay.example.org/v1 --origin https://app.example.org --out dist/app
//
// With --account https://account.example.org --by github somebody can sign in on the phone as well (web/signin.js), at that account service. --by: the ways that it
// offers, github or apple, or both with a comma between them, in the order of the buttons. Without the two there is nothing of it in the app.
// --contact name@example.org: where whoever runs that service wants to hear about somebody whom a person reports (web/report.js). Without it the app has no "Report".
//
// Everything a release is made of sits in a folder named after its contents. How the files have to be served (above all the
// policy that lets the app talk to that relay, to that account service and to nothing else) is in _serve.json, for tools/static.mjs.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { relayUrl } from "../web/relay.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "web");
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const PICTURES = ["icon-192.png", "icon-512.png", "apple-touch-icon.png", "badge.png", "mark.png"];
const STYLES = ["look.css", "app.css"];
const FONTS = ["fonts/panel-reference-regular.woff2", "fonts/panel-reference-bold.woff2"];
const WAYS = ["github", "apple"]; // to sign in
const LOGO = ["apple-white.svg", "apple-black.svg"]; // for Apple's button, which has to have it. Only Apple hands it out: see accounts/build.mjs
const LICENSES = ["vendor/LICENSE-marked.txt", "vendor/LICENSE-noble-cloud.txt", "fonts/FONT-LICENSES.txt"];

export const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

export function appOrigin(text) {
  let url;
  try { url = new URL(text); } catch { return null; }
  const here = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  return (url.protocol === "https:" || (url.protocol === "http:" && here)) && url.origin === String(text).replace(/\/$/, "") ? url.origin : null;
}

// Where somebody signs in, and how, and where they can report somebody: { account, by, contact }, or none of it.
function signsIn(account, by, contact = "") {
  const ways = [by || []].flat().join().split(",").filter(Boolean);
  if (contact && !account) throw new Error("--contact is where people report somebody, whom they know only by an account service: it needs --account");
  if (contact && !/^[a-z0-9._-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(contact)) throw new Error("--contact has to look like name@example.org");
  if (!account && !ways.length) return { account: "", by: [], contact };
  const at = appOrigin(account || "");
  if (!at) throw new Error("--account has to look like https://account.example.org");
  if (!ways.length || new Set(ways).size < ways.length || ways.some((way) => !WAYS.includes(way))) throw new Error(`--by says how somebody can sign in there: ${WAYS.join(" or ")}, or both with a comma between them`);
  return { account: at, by: ways, contact };
}

const policy = (rules) => Object.entries(rules).map(([k, v]) => `${k} ${v}`).join("; ");

export const serveRules = (relay, account = "") => ({
  headers: {
    "content-security-policy": policy({
      "default-src": "'none'", "script-src": "'self'", "style-src": "'self'", "img-src": "'self' blob:", "media-src": "blob:", "font-src": "'self'", "connect-src": `${relay}${account && ` ${account}/v1/`}`, "manifest-src": "'self'", "worker-src": "'self'",
      "base-uri": "'none'", "form-action": "'none'", "frame-ancestors": "'none'", "trusted-types": "slash-rc-markdown slash-rc-worker", "require-trusted-types-for": "'script'",
    }),
    "strict-transport-security": "max-age=31536000",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
  },
  // The service worker fetches the app's own files, and only those.
  files: { "/sw.js": { "content-security-policy": policy({ "default-src": "'none'", "connect-src": "'self'" }) } },
  immutable: "/r/",
  revalidate: ["/", "/sw.js", "/release.json"],
});

// The app's modules, followed from app.js by what each one imports. instead: the text of those that aren't the file of that name.
function modules(instead) {
  const out = new Map();
  const add = (name) => {
    if (out.has(name)) return;
    const text = instead[name] ?? fs.readFileSync(path.join(WEB, name === "link.js" ? "link-cloud.js" : name), "utf8");
    out.set(name, text);
    for (const m of text.matchAll(/^(?:import|export)\b[^;"']*?["'](\.{1,2}\/[^"']+)["'];/gm)) add(path.posix.join(path.posix.dirname(name), m[1]));
  };
  add("app.js");
  return out;
}

// Exactly one of something, or the files have changed in a way this build doesn't know.
function swap(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`expected exactly one ${JSON.stringify(from.slice(0, 60))}`);
  return text.replace(from, () => to);
}

function make({ relay, account, by, contact, release }) {
  const base = `/r/${release}`, files = new Map(), says = (...lines) => `// Written by tools/build-app.mjs.\n${lines.map((line) => `export const ${line};\n`).join("")}`;
  const js = modules({
    "config.js": says(`RELAY = ${JSON.stringify(relay)}`, `RELEASE = ${JSON.stringify(release)}`, ...(account ? [`ACCOUNT = ${JSON.stringify(account)}`, `BY = ${JSON.stringify(by)}`, `CONTACT = ${JSON.stringify(contact)}`] : [])),
    ...(!account && { "signin.js": says("SignIn = null") }),
  });
  for (const [name, text] of js) files.set(`${base}/${name}`, text);
  for (const f of STYLES) files.set(`${base}/${f}`, fs.readFileSync(path.join(WEB, f), "utf8"));
  for (const f of FONTS) files.set(`${base}/${f}`, fs.readFileSync(path.join(WEB, f)));
  if (by.includes("apple")) {
    for (const f of LOGO) {
      const at = path.join(ROOT, "accounts", "src", f);
      if (!fs.existsSync(at)) throw new Error(`Apple's button needs Apple's logo, and only Apple hands that out: put ${LOGO.join(" and ")} into accounts/src. docs/accounts.md says where to get them`);
      files.set(`${base}/${f}`, fs.readFileSync(at));
    }
  }
  const shell = ["/", ...files.keys(), "/manifest.webmanifest", "/icon-192.png", "/badge.png", "/mark.png"]; // what the service worker keeps
  for (const f of LICENSES) files.set(`${base}/${f}`, fs.readFileSync(path.join(WEB, f), "utf8"));
  for (const f of ["manifest.webmanifest", ...PICTURES]) files.set(`/${f}`, fs.readFileSync(path.join(WEB, f)));

  let html = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
  for (const f of [...STYLES, ...FONTS]) html = swap(html, `href="/${f}"`, `href="${base}/${f}"`);
  html = swap(html, '<script type="module" src="/app.js"></script>', `${[...js.keys()].filter((n) => n !== "app.js").map((n) => `<link rel="modulepreload" href="${base}/${n}">`).join("\n")}\n<script type="module" src="${base}/app.js"></script>`);
  files.set("/index.html", html);

  let sw = fs.readFileSync(path.join(WEB, "sw.js"), "utf8");
  sw = swap(sw, 'const VERSION = "dev";', `const VERSION = ${JSON.stringify(release)};`);
  const list = /^const SHELL = \[.*\];$/m.exec(sw)?.[0];
  files.set("/sw.js", swap(sw, list || "const SHELL", `const SHELL = ${JSON.stringify(shell)};`));
  return files;
}

// URL path -> contents, with release.json last: what this release is, for anyone who wants to check it.
export function buildApp({ relay, origin, account, by, contact }) {
  const at = relayUrl(relay), from = appOrigin(origin), sign = signsIn(account, by, contact);
  if (!at) throw new Error("--relay has to look like wss://relay.example.org/v1");
  if (!from) throw new Error("--origin has to look like https://app.example.org");
  const hosts = [from, at.href, ...(sign.account ? [sign.account] : [])].map((url) => new URL(url).host);
  if (new Set(hosts).size < hosts.length) throw new Error(`the app${sign.account ? ", the relay and the account service" : " and the relay"} need host names of their own`);
  // The name covers every byte: the build with a blank name, hashed.
  const blank = make({ relay: at.href, ...sign, release: "0".repeat(16) });
  const release = sha256([...blank].sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, data]) => `${f}\0${sha256(data)}\n`).join("")).slice(0, 16);
  const files = make({ relay: at.href, ...sign, release });
  const about = { version: VERSION, release, relay: at.href, origin: from, ...(sign.account && { account: sign.account, by: sign.by }), ...(sign.contact && { contact: sign.contact }), files: Object.fromEntries([...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, data]) => [f, sha256(data)])) };
  files.set("/release.json", `${JSON.stringify(about, null, 2)}\n`);
  return { release, version: VERSION, files, serve: serveRules(at.href, sign.account) };
}

export function writeApp(out, what) {
  const { files, serve, ...about } = buildApp(what);
  // Only a folder this made is cleared.
  if (fs.existsSync(out) && fs.readdirSync(out).length && !fs.existsSync(path.join(out, "release.json"))) throw new Error(`${out} holds something else: choose another folder`);
  fs.rmSync(out, { recursive: true, force: true });
  for (const [f, data] of [...files, ["/_serve.json", `${JSON.stringify(serve, null, 2)}\n`]]) {
    const at = path.join(out, f);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, data);
  }
  return { ...about, files: files.size };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const args = process.argv.slice(2);
  const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : "");
  try {
    const out = path.resolve(opt("--out") || "dist/app");
    const r = writeApp(out, { relay: opt("--relay"), origin: opt("--origin"), account: opt("--account"), by: opt("--by"), contact: opt("--contact") });
    console.log(`Release ${r.release} (slash-rc ${r.version}): ${r.files} files in ${out}`);
  } catch (e) {
    console.error(`build-app: ${e.message}`);
    process.exitCode = 1;
  }
}
