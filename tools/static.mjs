#!/usr/bin/env node
// How a built static folder is served, described once.
//
// A build writes its files plus `_serve.json` into the output folder:
//   { "headers": {…}, "files": { "/sw.js": {…} }, "immutable": "/assets/" }
// `headers` go on every answer (the security policy above all), with `files` for one that needs its own; files under `immutable`
// have a content hash in their path and cache for a year; everything else is revalidated, and nobody keeps the answer for a file
// that isn't there. The same description drives the test
// server, the nginx configuration in the container images and the rules for Cloudflare's static hosting, so what the tests
// check is what ships. Names that start with a dot or an underscore are notes about the folder and are never served.
//
//   node tools/static.mjs serve <folder> [--port 8080] [--host 127.0.0.1]
//   node tools/static.mjs nginx <folder>            print the nginx configuration
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

export const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};
const COMPRESS = new Set([".html", ".js", ".css", ".json", ".webmanifest", ".txt", ".xml", ".svg"]);
const YEAR = "public, max-age=31536000, immutable";
// Asked for again every time. "no-transform" keeps whoever stands in front, such as Cloudflare, from putting anything of its own
// into the pages.
const AGAIN = "no-cache, no-transform";
// A file that isn't there. While a new version goes online, some requests for its files reach a server that still has the old one.
// A browser that kept that answer would have a broken page until it forgets.
const GONE = "no-store, no-transform";

export function readRules(dir) {
  const rules = JSON.parse(fs.readFileSync(path.join(dir, "_serve.json"), "utf8"));
  rules.files ??= {};
  for (const [k, v] of [rules.headers || {}, ...Object.values(rules.files)].flatMap(Object.entries)) {
    if (!/^[a-z0-9-]+$/.test(k) || /["\\\r\n$]/.test(v)) throw new Error(`_serve.json: header ${k} can't be written safely`);
  }
  for (const f of Object.keys(rules.files)) if (!/^\/[a-z0-9./-]+$/.test(f)) throw new Error(`_serve.json: ${f} can't be written safely`);
  if (rules.immutable && !/^\/[a-z0-9/-]+\/$/.test(rules.immutable)) throw new Error("_serve.json: immutable must be a folder path like /assets/");
  return rules;
}

// Every file the folder serves, as URL path -> absolute file.
export function listFiles(dir) {
  const out = new Map();
  const walk = (d, base) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (/^[._]/.test(e.name)) continue;
      if (e.isDirectory()) walk(path.join(d, e.name), `${base}${e.name}/`);
      else if (e.isFile()) out.set(`${base}${e.name}`, path.join(d, e.name));
    }
  };
  walk(dir, "/");
  return out;
}

export function createStatic(dir) {
  const rules = readRules(dir);
  const files = listFiles(dir);
  return http.createServer((req, res) => {
    const url = new URL(req.url, "http://static.invalid");
    const send = (status, headers, body) => {
      res.writeHead(status, { ...rules.headers, ...rules.files[url.pathname], ...headers });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    if (req.method !== "GET" && req.method !== "HEAD") return send(405, { allow: "GET, HEAD", "content-type": "text/plain" }, "Method not allowed\n");
    let route = url.pathname;
    if (route.endsWith("/")) route += "index.html";
    if (!files.has(route) && files.has(`${route}.html`)) route += ".html"; // as Cloudflare does: /privacy is privacy.html
    const file = files.get(route);
    if (!file) return send(404, { "content-type": "text/html; charset=utf-8", "cache-control": GONE }, files.has("/404.html") ? fs.readFileSync(files.get("/404.html")) : "Not found\n");
    const ext = path.extname(file);
    const headers = { "content-type": TYPES[ext] || "application/octet-stream", "cache-control": rules.immutable && route.startsWith(rules.immutable) ? YEAR : AGAIN };
    let body = fs.readFileSync(file);
    if (COMPRESS.has(ext) && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
      body = zlib.gzipSync(body, { level: 9 });
      headers["content-encoding"] = "gzip";
      headers.vary = "Accept-Encoding";
    }
    headers["content-length"] = body.length;
    send(200, headers, body);
  });
}

// The same for Cloudflare's static hosting, as its `_headers` file. It names every file that may be kept, because a rule for their
// folder would go on the answer for a file that isn't there as well. `names` are the folder's files, as in "assets/site.css".
export function cloudflareHeaders(rules, names) {
  if (Object.keys(rules.files || {}).length) throw new Error("Cloudflare would join a file's own headers with the general ones; host this folder another way");
  const all = { ...rules.headers, "cache-control": "public, max-age=0, must-revalidate, no-transform" };
  const lines = ["/*", ...Object.entries(all).map(([k, v]) => `  ${k}: ${v}`)];
  const kept = rules.immutable ? names.map((name) => `/${name}`).filter((route) => route.startsWith(rules.immutable)).sort() : [];
  if (kept.length > 99) throw new Error("Cloudflare takes 100 rules at most; host this folder another way");
  for (const route of kept) lines.push(route, "  ! cache-control", `  cache-control: ${YEAR}`); // "!" takes back what the first rule set
  return `${lines.join("\n")}\n`;
}

// nginx for the unprivileged image: content on 8080, health on 8081 (never routed), nothing written outside /tmp, and no
// addresses or query strings in the log.
export function nginxConf(dir, { root = "/srv/www" } = {}) {
  const rules = readRules(dir);
  const block = (extra, indent, own = {}) => [...Object.entries({ ...rules.headers, ...own }).map(([k, v]) => `add_header ${k} "${v}" always;`), extra].map((l) => " ".repeat(indent) + l).join("\n");
  const has404 = fs.existsSync(path.join(dir, "404.html"));
  return `# Written by tools/static.mjs from _serve.json. Don't edit.
worker_processes 1;
pid /tmp/nginx.pid;
error_log /dev/stderr error;
events { worker_connections 1024; }
http {
  include /etc/nginx/mime.types;
  types { application/manifest+json webmanifest; }
  default_type application/octet-stream;
  charset utf-8;
  log_format plain '$time_iso8601 $status $request_method $body_bytes_sent';
  access_log /dev/stdout plain;
  server_tokens off;
  etag on;
  sendfile on;
  gzip on;
  gzip_comp_level 6;
  gzip_min_length 512;
  gzip_vary on;
  gzip_types text/css text/javascript application/javascript application/json application/manifest+json image/svg+xml text/plain application/xml;
  map $status $asked_again { default "${GONE}"; ~^(200|206|304)$ "${AGAIN}"; }
  map $status $kept { default "${GONE}"; ~^(200|206|304)$ "${YEAR}"; }
  client_max_body_size 1k;
  client_body_timeout 10s;
  client_header_timeout 10s;
  send_timeout 20s;
  keepalive_timeout 30s;
  client_body_temp_path /tmp/client_temp;
  proxy_temp_path /tmp/proxy_temp;
  fastcgi_temp_path /tmp/fastcgi_temp;
  uwsgi_temp_path /tmp/uwsgi_temp;
  scgi_temp_path /tmp/scgi_temp;

  server {
    listen 8080 default_server;
    root ${root};
    if ($request_method !~ ^(GET|HEAD)$) { return 405; }
    location / {
      try_files $uri $uri.html $uri/index.html =404;
${block("add_header cache-control $asked_again always;", 6)}
    }
${rules.immutable ? `    location ${rules.immutable} {
      try_files $uri =404;
${block("add_header cache-control $kept always;", 6)}
    }
` : ""}${Object.entries(rules.files).map(([f, own]) => `    location = ${f} {
      try_files $uri =404;
${block("add_header cache-control $asked_again always;", 6, own)}
    }
`).join("")}    location ~ ^/[._] { return 404; }
${has404 ? `    error_page 404 /404.html;
    location = /404.html {
      internal;
${block(`add_header cache-control "${GONE}" always;`, 6)}
    }
` : ""}  }
  server {
    listen 8081;
    access_log off;
    location = /healthz { default_type text/plain; return 200 "ok\\n"; }
    location / { return 404; }
  }
}
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const [cmd, dir, ...rest] = process.argv.slice(2);
  const opt = (name, fallback) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : fallback);
  if (cmd === "nginx" && dir) process.stdout.write(nginxConf(dir));
  else if (cmd === "serve" && dir) {
    const port = Number(opt("--port", 8080)), host = opt("--host", "127.0.0.1");
    createStatic(dir).listen(port, host, () => console.log(`serving ${dir} on http://${host}:${port}/`));
  } else {
    console.error("usage: node tools/static.mjs serve <folder> [--port N] [--host H] | nginx <folder>");
    process.exitCode = 2;
  }
}
