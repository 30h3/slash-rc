#!/usr/bin/env node
// Checks that a hosted slash-rc app is the code in this checkout: builds it here for the same relay and the same account service, and compares every file
// and every security header with what the server gives.
//
//   git checkout <the version it says it is> && node tools/verify-app.mjs https://app.example.org
//
// It shows what that server gives this computer at this moment. A server could give somebody else something different; to
// notice that, run it from other networks too, and compare the release name with the one in the app's settings.
//
//   node tools/verify-app.mjs https://app.example.org --save FOLDER
//
// keeps what the server gives instead, files and headers, to look at later. For the minute before you switch a changed app off.
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { appOrigin, buildApp, sha256 } from "./build-app.mjs";

const MOST = 4 * 1024 * 1024;
// What an answer holds, up to one byte more than MOST: a server that means harm might never stop sending.
async function bodyOf(res) {
  const parts = [];
  let size = 0;
  for await (const part of res.body || []) { parts.push(part); size += part.length; if (size > MOST) break; }
  return Buffer.concat(parts).subarray(0, MOST + 1);
}
const patience = () => AbortSignal.timeout(20_000);

export async function verifyApp(address, { get = fetch } = {}) {
  const origin = appOrigin(address);
  if (!origin) throw new Error("give the app's address, as in https://app.example.org");
  const load = async (route, again = true) => {
    const res = await get(origin + route, { redirect: "error", cache: "no-store", signal: patience() }).catch((e) => { if (!again) throw new Error(`${origin} can't be reached (${e.cause?.code || e.message})`); });
    if (!res) return load(route, false); // a connection that was kept open and has since been closed
    const body = await bodyOf(res);
    if (body.length > MOST) throw new Error(`${route} is far too big`);
    return { res, body };
  };
  const said = await load("/release.json");
  let about;
  try { about = JSON.parse(said.body); } catch { throw new Error(`${origin}/release.json isn't there: this isn't a slash-rc app, or an old one`); }
  const mine = buildApp({ relay: about.relay, account: about.account, by: about.by, contact: about.contact, origin });
  // `kept`: what a browser may hold on to although the app says that it mustn't. That comes from whoever stands in front, and doesn't change the app.
  const wrong = [], kept = [], lasts = (res) => !/no-store|no-cache|max-age=0/.test(res.headers.get("cache-control") || "");
  const gap = `${mine.serve.immutable}${mine.release}/there-is-no-such-file.js`, missing = (await load(gap)).res;
  if (missing.status !== 404 || lasts(missing)) kept.push(`a file that isn't there: ${missing.status}, ${missing.headers.get("cache-control") || "no cache-control"}`);
  for (const [route, data] of mine.files) {
    const { res, body } = await load(route === "/index.html" ? "/" : route);
    if (res.ok && !route.startsWith(mine.serve.immutable) && lasts(res)) kept.push(`${route}: ${res.headers.get("cache-control") || "no cache-control"}`);
    if (!res.ok) { wrong.push(`${route}: the server answers ${res.status}`); continue; }
    if (sha256(body) !== sha256(data)) wrong.push(`${route}: not the file this checkout gives`);
    for (const [name, value] of Object.entries({ ...mine.serve.headers, ...mine.serve.files[route] })) {
      if (name === "strict-transport-security" ? !res.headers.has(name) && origin.startsWith("https:") : res.headers.get(name) !== value) wrong.push(`${route}: header ${name} is ${JSON.stringify(res.headers.get(name))}`);
    }
  }
  return { origin, relay: about.relay, account: about.account || "", theirs: { release: about.release, version: about.version }, release: mine.release, version: mine.version, files: mine.files.size, wrong, kept };
}

// Keeps every file as the server gives it: those this checkout has, and those they name in turn, because a changed app may load
// something of its own. They are numbered, since their names could be anything, and end in .txt, so that a double click runs
// nothing. A name that isn't plain is written down and not followed.
export async function saveApp(address, dir, { get = fetch } = {}) {
  const origin = appOrigin(address);
  if (!origin) throw new Error("give the app's address, as in https://app.example.org");
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`${dir} isn't empty: choose another folder`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const load = async (route) => { const res = await get(origin + route, { redirect: "manual", cache: "no-store", signal: patience() }); return { res, body: await bodyOf(res) }; };
  const names = ({ relay, account, by, contact }) => { try { return [...buildApp({ relay, account, by, contact, origin }).files.keys()].filter((f) => f !== "/index.html"); } catch { return null; } };
  const answers = {}, odd = new Set(), todo = ["/", "/release.json"];
  for (const route of todo) { // grows while it runs
    const n = Object.keys(answers).length;
    if (answers[route] || n >= 300) continue;
    const { res, body, failed } = await load(route).catch(() => load(route)).catch((e) => ({ failed: e.cause?.code || e.message }));
    if (failed) { answers[route] = { failed }; continue; }
    const file = `${String(n).padStart(3, "0")}-${(route === "/" ? "index.html" : path.posix.basename(route)).slice(0, 80)}.txt`;
    fs.writeFileSync(path.join(dir, file), body, { mode: 0o600, flag: "wx" });
    answers[route] = { status: res.status, file, sha256: sha256(body), ...(body.length > MOST ? { cutOff: true } : {}), headers: Object.fromEntries(res.headers) };
    if (route === "/release.json") {
      let about;
      try { about = JSON.parse(body); } catch { /* its bytes are kept, and the names come from this checkout alone */ }
      todo.push(...(names(about || {}) || names({ relay: "wss://relay.invalid/v1", account: "https://account.invalid", by: "github" })));
    }
    if (res.ok && !/\.(png|txt)$/.test(route)) for (const [, name] of String(body).matchAll(/["'`(=]([\w./:@%-]{1,300}\.(?:m?js|css|html|json|wasm|webmanifest))(?=["'`)\s>?#])/g)) {
      const url = URL.canParse(name, origin + route) ? new URL(name, origin + route) : null;
      if (url?.origin === origin && /^(\/[\w-][\w.-]*)+$/.test(url.pathname)) todo.push(url.pathname);
      else if (odd.size < 300) odd.add(name);
    }
  }
  const about = { origin, savedAt: new Date().toISOString(), answers, notFollowed: [...odd].sort() };
  fs.writeFileSync(path.join(dir, "answers.json"), `${JSON.stringify(about, null, 2)}\n`, { mode: 0o600 });
  return about;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const [address = "", option, folder] = process.argv.slice(2);
  try {
    if (option && (option !== "--save" || !folder)) throw new Error("the only option is --save FOLDER");
    const kept = option && await saveApp(address, path.resolve(folder));
    const r = kept || await verifyApp(address);
    if (kept) {
      const all = Object.values(kept.answers), saved = all.filter((a) => a.file).length;
      if (!saved) throw new Error(`${kept.origin} can't be reached (${all[0].failed})`);
      console.log(`saved ${saved} answers of ${kept.origin} in ${path.resolve(folder)}. answers.json there says which file is which, with their headers${saved < all.length ? `. ${all.length - saved} couldn't be fetched` : ""}`);
    } else if (!r.wrong.length) console.log(`${r.origin} serves this checkout's app: release ${r.release}, slash-rc ${r.version}, ${r.files} files and their security headers. It talks only to ${r.relay}${r.account && ` and ${r.account}`}`);
    else {
      console.log(`${r.origin} does NOT serve this checkout's app. It says it is release ${r.theirs.release}, slash-rc ${r.theirs.version}; this checkout gives ${r.release}, slash-rc ${r.version}.`);
      for (const w of r.wrong.slice(0, 40)) console.log(`  ${w}`);
      process.exitCode = 1;
    }
    if (r.kept?.length) {
      console.log(`A browser may keep some answers longer than it should, so that an update arrives late or in part. A cache in front may have changed them:`);
      for (const k of r.kept) console.log(`  ${k}`);
      process.exitCode = 1;
    }
  } catch (e) {
    console.error(`verify-app: ${e.message}`);
    process.exitCode = 2;
  }
}
