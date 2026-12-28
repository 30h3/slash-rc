#!/usr/bin/env node
// Builds the hosted phone app for one relay: the files local mode serves, with the link that goes through a relay in place of
// the one for the home network. Nothing is bundled, minified or downloaded, so what a browser runs can be read here, and
// tools/verify-app.mjs can compare it with a checkout file by file.
//
//   node tools/build-app.mjs --relay wss://relay.example.org/v1 --origin https://app.example.org --out dist/app
//
// Everything a release is made of sits in a folder named after its contents. How the files have to be served (above all the
// policy that lets the app talk to that relay and to nothing else) is in _serve.json, for tools/static.mjs.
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
const LICENSES = ["vendor/LICENSE-marked.txt", "vendor/LICENSE-noble-cloud.txt", "fonts/FONT-LICENSES.txt"];

export const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

export function appOrigin(text) {
  let url;
  try { url = new URL(text); } catch { return null; }
  const here = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  return (url.protocol === "https:" || (url.protocol === "http:" && here)) && url.origin === String(text).replace(/\/$/, "") ? url.origin : null;
}

const policy = (rules) => Object.entries(rules).map(([k, v]) => `${k} ${v}`).join("; ");

export const serveRules = (relay) => ({
  headers: {
    "content-security-policy": policy({
      "default-src": "'none'", "script-src": "'self'", "style-src": "'self'", "img-src": "'self' blob:", "media-src": "blob:", "font-src": "'self'", "connect-src": relay, "manifest-src": "'self'", "worker-src": "'self'",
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

// The app's modules, followed from app.js by what each one imports.
function modules(config) {
  const out = new Map();
  const add = (name) => {
    if (out.has(name)) return;
    const text = name === "config.js" ? config : fs.readFileSync(path.join(WEB, name === "link.js" ? "link-cloud.js" : name), "utf8");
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

function make({ relay, release }) {
  const base = `/r/${release}`, files = new Map();
  const js = modules(`// Written by tools/build-app.mjs.\nexport const RELAY = ${JSON.stringify(relay)};\nexport const RELEASE = ${JSON.stringify(release)};\n`);
  for (const [name, text] of js) files.set(`${base}/${name}`, text);
  for (const f of STYLES) files.set(`${base}/${f}`, fs.readFileSync(path.join(WEB, f), "utf8"));
  for (const f of FONTS) files.set(`${base}/${f}`, fs.readFileSync(path.join(WEB, f)));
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
export function buildApp({ relay, origin }) {
  const at = relayUrl(relay), from = appOrigin(origin);
  if (!at) throw new Error("--relay has to look like wss://relay.example.org/v1");
  if (!from) throw new Error("--origin has to look like https://app.example.org");
  if (new URL(from).host === at.host) throw new Error("the app and the relay need host names of their own");
  // The name covers every byte: the build with a blank name, hashed.
  const blank = make({ relay: at.href, release: "0".repeat(16) });
  const release = sha256([...blank].sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, data]) => `${f}\0${sha256(data)}\n`).join("")).slice(0, 16);
  const files = make({ relay: at.href, release });
  const about = { version: VERSION, release, relay: at.href, origin: from, files: Object.fromEntries([...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, data]) => [f, sha256(data)])) };
  files.set("/release.json", `${JSON.stringify(about, null, 2)}\n`);
  return { release, version: VERSION, files, serve: serveRules(at.href) };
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
    const r = writeApp(out, { relay: opt("--relay"), origin: opt("--origin") });
    console.log(`Release ${r.release} (slash-rc ${r.version}): ${r.files} files in ${out}`);
  } catch (e) {
    console.error(`build-app: ${e.message}`);
    process.exitCode = 1;
  }
}
