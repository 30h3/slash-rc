#!/usr/bin/env node
// Builds the site into a folder of static files. Node 20 or later, no dependencies.
//
//   node site/build.mjs [--state preview|beta|off] [--origin https://…] [--app https://…] [--account https://…] [--contact name@…] [--out dist/site]
//
//   --state    preview  Cloud is shown as a simulation and is not available yet (the default)
//              beta     Cloud is open: the real commands. Only after the release checks have passed
//              off      Local only, no mention of Cloud
//   --origin   the site's public address, for the canonical link, the share link and the social preview.
//              Without it, or with a reserved name (.invalid, .test, localhost), search engines are told to stay away.
//   --app      the hosted app's address, shown to people pairing a phone. Needed for beta
//   --account  where people sign in, see what is kept about them and delete it. Needed for beta
//   --contact  where people write with questions, also about their data. Needed for beta, and for the privacy page at /privacy
//
// The same input always gives the same bytes. Files under /assets/ carry a hash of their content in their name;
// `_serve.json` tells tools/static.mjs (tests, container image) how to serve the folder, and `_headers` says the same to
// Cloudflare's static hosting.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareHeaders } from "../tools/static.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, "src");
export const REPO = "https://github.com/30h3/slash-rc";
export const STATES = ["preview", "beta", "off"];

export const HEADERS = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
  "strict-transport-security": "max-age=31536000",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

const read = (file) => fs.readFileSync(path.join(SRC, file));
const text = (file) => read(file).toString("utf8");
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fail = (why) => { throw new Error(`site: ${why}`); };

// An address with nothing after the host, as "https://host[:port]".
function originOf(name, value) {
  let u;
  try { u = new URL(value); } catch { fail(`--${name} isn't an address: ${value}`); }
  const local = ["localhost", "127.0.0.1"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) fail(`--${name} must be an https:// address`);
  if (u.pathname !== "/" || u.search || u.hash || u.username) fail(`--${name} must have nothing after the host name`);
  return u;
}
const reserved = (host) => /(^|\.)(invalid|test|example|localhost)$|^127\./.test(host);

// <!--if a b--> … <!--end--> keeps the block when any of the names is on. Blocks may nest.
export function pick(html, on) {
  const out = [], stack = [true];
  for (const part of html.split(/(<!--(?:if [a-z ]+|end)-->\n?)/)) {
    const open = part.match(/^<!--if ([a-z ]+)-->/);
    if (open) stack.push(stack.at(-1) && open[1].split(" ").some((n) => on.has(n)));
    else if (/^<!--end-->/.test(part)) { stack.pop(); if (!stack.length) fail("an <!--end--> without its <!--if-->"); }
    else if (stack.at(-1)) out.push(part);
  }
  if (stack.length !== 1) fail("an <!--if--> without its <!--end-->");
  return out.join("");
}

// What must never reach the page, whatever the source says.
function check(name, html, { origin, account }) {
  const bad = [
    [/\{\{|<!--(?:if|end)/, "an unfilled placeholder"],
    [/<style[\s>]|\sstyle=/i, "an inline style, which the security policy blocks"],
    [/<script(?![^>]*\ssrc=)[^>]*>/i, "an inline script, which the security policy blocks"],
    [/\son[a-z]+=/i, "an inline event handler"],
    [/(?:src|href|content)="(?:data|javascript|blob):/i, "a data: or javascript: address"],
  ];
  for (const [re, what] of bad) if (re.test(html)) fail(`${name} has ${what}: ${html.match(re)[0]}`);
  for (const [, url] of html.matchAll(/(?:href|src|content)="(https?:[^"]*)"/g)) {
    if (url !== REPO && !url.startsWith(`${REPO}/`) && !url.startsWith(`${REPO}#`) && !(origin && url.startsWith(`${origin}/`)) && !(account && url === account)) fail(`${name} points outside the site: ${url}`);
  }
}

// Every character the page or its scripts can show has to be in all three font files.
function checkGlyphs(sources) {
  const fonts = JSON.parse(text("fonts/coverage.json"));
  for (const [name, source] of sources) {
    for (const ch of new Set(source)) {
      if (ch < " ") continue;
      for (const [font, chars] of Object.entries(fonts)) if (!chars.includes(ch)) fail(`${name} uses "${ch}" (U+${ch.codePointAt(0).toString(16).toUpperCase()}), which ${font} doesn't have`);
    }
  }
}

// Replaces an earlier build, never a folder this script didn't make.
function writeFolder(out, files) {
  if (fs.existsSync(out)) {
    const names = fs.readdirSync(out);
    if (names.length && !names.includes("_serve.json")) fail(`${out} has files this build didn't write; choose another --out`);
    fs.rmSync(out, { recursive: true });
  }
  for (const [name, data] of files) {
    fs.mkdirSync(path.dirname(path.join(out, name)), { recursive: true });
    fs.writeFileSync(path.join(out, name), data);
  }
}

export function build({ state = "preview", origin = "", app = "", account = "", contact = "", out }) {
  if (!STATES.includes(state)) fail(`--state must be one of ${STATES.join(", ")}`);
  const site = origin ? originOf("origin", origin) : null;
  if (state === "beta" && !app) fail("--state beta needs --app, the hosted app's address");
  if (state === "beta" && !account) fail("--state beta needs --account, where people sign in and delete their account");
  if (state === "beta" && !contact) fail("--state beta needs --contact, where people write with questions");
  if (contact && !/^[a-z0-9._-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(contact)) fail(`--contact isn't an address to write to: ${contact}`);
  const hosted = app ? originOf("app", app) : null, door = account ? originOf("account", account) : null;
  if (hosted && site && hosted.host === site.host) fail("--app must be a separate origin from the site");
  if (door && [site?.host, hosted?.host].includes(door.host)) fail("--account must be a separate origin from the site and the app");
  const noindex = !site || reserved(site.hostname);
  const on = new Set([state, ...(site ? ["canonical"] : []), ...(noindex ? ["noindex"] : []), ...(contact ? ["contact"] : [])]);

  const files = new Map(); // written only once every check has passed
  const made = new Map(); // source name -> URL
  const write = (name, data) => files.set(name, data);
  const hashed = (name, data) => {
    const ext = path.extname(name), tag = crypto.createHash("sha256").update(data).digest("hex").slice(0, 10);
    const url = `/assets/${path.basename(name, ext)}.${tag}${ext}`;
    write(url.slice(1), data);
    return url;
  };
  const asset = (name) => {
    if (!made.has(name)) made.set(name, hashed(name, read(name)));
    return made.get(name);
  };
  const fill = (source, vars = {}) => source.replace(/\{\{([a-z_]+)(?::([\w./-]+))?\}\}/g, (all, key, arg) => {
    if (key === "asset" && arg) return asset(arg);
    return key in vars ? escapeHtml(vars[key]) : fail(`unknown placeholder ${all}`);
  });

  const cloud = state !== "off";
  const css = fill(text("site.css") + (cloud ? text("cloud.css") : ""));
  const js = text("site.js") + (state === "preview" ? text("cloud.js") : "");
  const vars = {
    repo: REPO,
    origin: site?.origin ?? "",
    app_host: hosted?.host ?? "",
    account: door?.origin ?? "",
    account_host: door?.host ?? "",
    contact,
    install_url: `${site ? `${site.origin}/` : REPO}#install`,
    css: hashed("site.css", css),
    js: hashed("site.js", js),
  };
  const page = (name) => [name, fill(pick(text(name).replace("<!--footer-->\n", () => text("footer.html")), on), vars)];
  const pages = Object.fromEntries(["index.html", "404.html", ...(contact ? ["privacy.html"] : []), ...(state === "beta" ? ["terms.html"] : [])].map(page));
  for (const [name, html] of Object.entries(pages)) {
    check(name, html, { origin: site?.origin, account: door?.origin });
    write(name, html);
  }
  for (const [, url] of css.matchAll(/url\(\s*["']?([^"')]*)/g)) if (!url.startsWith("/assets/")) fail(`site.css loads something that isn't one of the site's own files: ${url}`);
  checkGlyphs([...Object.entries(pages), ["site.js", js]]);

  write("robots.txt", fill(text("robots.txt"), { robots: noindex ? "Disallow: /" : "Allow: /" }));
  for (const icon of ["favicon.svg", "favicon.ico", "apple-touch-icon.png"]) write(icon, read(`images/${icon}`));
  write("font-licenses.txt", read("fonts/FONT-LICENSES.txt"));
  const rules = { headers: HEADERS, immutable: "/assets/" };
  write("_serve.json", `${JSON.stringify(rules, null, 2)}\n`);
  write("_headers", cloudflareHeaders(rules, [...files.keys()]));
  write(".assetsignore", "_serve.json\n");
  writeFolder(out, files);
  return { out, state, noindex, files: [...files.keys()].sort() };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = { out: "dist/site" }, args = process.argv.slice(2);
  try {
    for (let i = 0; i < args.length; i += 2) {
      const key = args[i].replace(/^--/, "");
      if (!args[i].startsWith("--") || !["state", "origin", "app", "account", "contact", "out"].includes(key) || args[i + 1] === undefined) fail(`unknown or incomplete option: ${args[i]}`);
      opts[key] = args[i + 1];
    }
    const made = build({ ...opts, out: path.resolve(opts.out) });
    console.log(`site: ${made.state} state, ${made.files.length} files in ${path.relative(process.cwd(), made.out) || "."}${made.noindex ? " (search engines told to stay away)" : ""}`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
