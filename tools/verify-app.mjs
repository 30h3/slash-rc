#!/usr/bin/env node
// Checks that a hosted slash-rc app is the code in this checkout: builds it here for the same relay and compares every file and
// every security header with what the server gives.
//
//   git checkout <the version it says it is> && node tools/verify-app.mjs https://app.example.org
//
// It shows what that server gives this computer at this moment. A server could give somebody else something different; to
// notice that, run it from other networks too, and compare the release name with the one in the app's settings.
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { appOrigin, buildApp, sha256 } from "./build-app.mjs";

const MOST = 4 * 1024 * 1024;

export async function verifyApp(address, { get = fetch } = {}) {
  const origin = appOrigin(address);
  if (!origin) throw new Error("give the app's address, as in https://app.example.org");
  const load = async (route, again = true) => {
    const res = await get(origin + route, { redirect: "error", cache: "no-store" }).catch((e) => { if (!again) throw new Error(`${origin} can't be reached (${e.cause?.code || e.message})`); });
    if (!res) return load(route, false); // a connection that was kept open and has since been closed
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MOST) throw new Error(`${route} is far too big`);
    return { res, body };
  };
  const said = await load("/release.json");
  let about;
  try { about = JSON.parse(said.body); } catch { throw new Error(`${origin}/release.json isn't there: this isn't a slash-rc app, or an old one`); }
  const mine = buildApp({ relay: about.relay, origin });
  const wrong = [];
  for (const [route, data] of mine.files) {
    const { res, body } = await load(route === "/index.html" ? "/" : route);
    if (!res.ok) { wrong.push(`${route}: the server answers ${res.status}`); continue; }
    if (sha256(body) !== sha256(data)) wrong.push(`${route}: not the file this checkout gives`);
    for (const [name, value] of Object.entries({ ...mine.serve.headers, ...mine.serve.files[route] })) {
      if (name === "strict-transport-security" ? !res.headers.has(name) && origin.startsWith("https:") : res.headers.get(name) !== value) wrong.push(`${route}: header ${name} is ${JSON.stringify(res.headers.get(name))}`);
    }
  }
  return { origin, relay: about.relay, theirs: { release: about.release, version: about.version }, release: mine.release, version: mine.version, files: mine.files.size, wrong };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  try {
    const r = await verifyApp(process.argv[2] || "");
    if (!r.wrong.length) console.log(`${r.origin} serves this checkout's app: release ${r.release}, slash-rc ${r.version}, ${r.files} files and their security headers. It talks only to ${r.relay}`);
    else {
      console.log(`${r.origin} does NOT serve this checkout's app. It says it is release ${r.theirs.release}, slash-rc ${r.theirs.version}; this checkout gives ${r.release}, slash-rc ${r.version}.`);
      for (const w of r.wrong.slice(0, 40)) console.log(`  ${w}`);
      process.exitCode = 1;
    }
  } catch (e) {
    console.error(`verify-app: ${e.message}`);
    process.exitCode = 2;
  }
}
