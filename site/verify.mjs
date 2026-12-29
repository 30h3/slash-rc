#!/usr/bin/env node
// Checks that a published site is the one in this checkout: builds it here and compares every file and every security header
// with what the server gives.
//
//   node site/verify.mjs https://www.example.com [--state preview|beta|off] [--app https://…] [--account https://…] [--contact name@…] [--origin https://…]
//
// --origin is the address the site was built for, when it is fetched from another one, such as a test server on this computer.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listFiles, readRules } from "../tools/static.mjs";
import { build } from "./build.mjs";

export async function verifySite(address, { origin = address, state = "preview", app = "", account = "", contact = "" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-site-verify-"));
  try {
    build({ state, origin, app, account, contact, out: path.join(dir, "site") });
    const rules = readRules(path.join(dir, "site")), files = listFiles(path.join(dir, "site")), wrong = [];
    const get = (route, options) => fetch(new URL(route, address), { redirect: "manual", cache: "no-store", ...options });
    for (const [route, file] of files) {
      const missing = route === "/404.html";
      const at = missing ? "/there-is-no-such-page" : route === "/index.html" ? "/" : route.replace(/\.html$/, "");
      const res = await get(at), body = Buffer.from(await res.arrayBuffer());
      if (res.status !== (missing ? 404 : 200)) { wrong.push(`${at}: the server answers ${res.status}`); continue; }
      if (!body.equals(fs.readFileSync(file))) wrong.push(`${at}: not the file this checkout gives`);
      for (const [name, value] of Object.entries(rules.headers)) if (res.headers.get(name) !== value) wrong.push(`${at}: header ${name} is ${JSON.stringify(res.headers.get(name))}`);
      const cache = res.headers.get("cache-control") || "";
      if (route.startsWith(rules.immutable) ? !/immutable/.test(cache) : !/no-cache|max-age=0/.test(cache) || /immutable/.test(cache)) wrong.push(`${at}: cache-control is ${JSON.stringify(cache)}`);
    }
    for (const hidden of ["/_serve.json", "/_headers", "/.assetsignore"]) if ((await get(hidden)).status !== 404) wrong.push(`${hidden} is served, and shouldn't be`);
    // What a new file is for a moment, while some of the servers still have the site from before. A browser mustn't keep that.
    const gap = await get(`${rules.immutable}there-is-no-such-file.css`), kept = gap.headers.get("cache-control") || "";
    if (gap.status !== 404 || !/no-store|no-cache|max-age=0/.test(kept)) wrong.push(`a file that isn't there: the server answers ${gap.status}, with cache-control ${JSON.stringify(kept)}`);
    if (address.startsWith("https:")) {
      const plain = await fetch(address.replace(/^https:/, "http:"), { redirect: "manual" }).catch(() => null);
      if (plain && !(plain.status >= 301 && plain.status <= 308 && plain.headers.get("location")?.startsWith("https:"))) wrong.push("http:// isn't sent on to https://");
    }
    return { files: files.size, wrong };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [address, ...rest] = process.argv.slice(2), options = {};
  for (let i = 0; i < rest.length; i += 2) options[rest[i].replace(/^--/, "")] = rest[i + 1];
  try {
    const { files, wrong } = await verifySite(new URL(address).origin, options);
    console.log(wrong.length ? `${address} does NOT serve this checkout's site:\n${wrong.map((w) => `  ${w}`).join("\n")}` : `${address} serves this checkout's site: ${files} files and their security headers`);
    if (wrong.length) process.exitCode = 1;
  } catch (e) {
    console.error(`verify: ${e.cause?.code || e.message}`);
    process.exitCode = 2;
  }
}
