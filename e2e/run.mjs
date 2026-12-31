#!/usr/bin/env node
// Runs the browser tests: the real app in a real browser, against a real daemon and, for slash-rc Cloud, a real relay, all on
// this computer. Every file runs in a process of its own with its own daemon, relay and state.
//
//   npm run e2e                                    everything: both links, both engines
//   npm run e2e -- cloud chromium                  one link, one engine
//   npm run e2e -- lan webkit pairing session      and only these files
//   E2E_JOBS=2 npm run e2e                         how many at once (3)
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const files = fs.readdirSync(path.join(HERE, "test")).filter((f) => f.endsWith(".test.mjs")).map((f) => f.replace(".test.mjs", ""));
const pick = (all) => { const some = all.filter((x) => args.includes(x)); return some.length ? some : all; };
const odd = args.filter((a) => !["lan", "cloud", "chromium", "webkit", ...files].includes(a));
if (odd.length) {
  console.error(`run.mjs: ${odd.join(", ")}? Choose from lan, cloud, chromium, webkit, ${files.join(", ")}.`);
  process.exit(2);
}

const jobs = pick(["cloud", "lan"]).flatMap((link) => pick(["chromium", "webkit"]).flatMap((engine) => pick(files).filter((f) => link === "cloud" || !["hosted", "account", "computers", "signin", "people"].includes(f)).map((file) => ({ link, engine, file }))));

function run({ link, engine, file }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const p = spawn(process.execPath, ["--test", "--test-reporter=tap", "--test-timeout=90000", "--test-force-exit", path.join(HERE, "test", `${file}.test.mjs`)], { cwd: HERE, env: { ...process.env, E2E_LINK: link, E2E_BROWSER: engine } });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { out += d; });
    p.on("close", (code) => {
      const count = (what) => Number(new RegExp(`^# ${what} (\\d+)$`, "m").exec(out)?.[1] || 0);
      const r = { link, engine, file, code, pass: count("pass"), fail: count("fail"), skipped: count("skipped"), seconds: (Date.now() - started) / 1000, out };
      console.log(`${code === 0 && r.pass ? "ok  " : "FAIL"} ${link.padEnd(5)} ${engine.padEnd(8)} ${file.padEnd(8)} ${String(r.pass).padStart(3)} passed${r.fail ? `, ${r.fail} failed` : ""}${r.skipped ? `, ${r.skipped} skipped` : ""}  ${r.seconds.toFixed(1)} s`);
      resolve(r);
    });
  });
}

const results = [], started = Date.now();
await Promise.all(Array.from({ length: Math.max(1, Number(process.env.E2E_JOBS) || 3) }, async () => { while (jobs.length) results.push(await run(jobs.shift())); }));
const bad = results.filter((r) => r.code !== 0 || !r.pass);
for (const r of bad) {
  console.log(`\n--- ${r.link} ${r.engine} ${r.file}`);
  // Each failure with its reason, not the whole report.
  const lines = r.out.split("\n");
  let shown = 0;
  for (let i = 0; i < lines.length && shown < 120; i++) if (/^\s*not ok /.test(lines[i])) for (let j = i; j < lines.length && shown < 120 && (j === i || !/^\s*(\.\.\.|ok |not ok )/.test(lines[j])); j++) { console.log(lines[j]); shown++; }
  if (!shown) console.log(lines.slice(-40).join("\n"));
}
console.log(`\n${results.reduce((n, r) => n + r.pass, 0)} passed, ${results.reduce((n, r) => n + r.fail, 0)} failed in ${((Date.now() - started) / 1000).toFixed(0)} s`);
process.exitCode = bad.length ? 1 : 0;
