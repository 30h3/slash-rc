// The scripts and files around the chart: what they refuse, what they would run, and that everything is pinned.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { DEPLOY } from "../isolation/render.mjs";

const read = (...p) => fs.readFileSync(path.join(DEPLOY, ...p), "utf8");
// Runs a script with a pretend kubectl or docker that writes down what it was asked to do.
function pretend(script, args, { fails = "nothing-fails" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-test-")), log = path.join(dir, "log");
  fs.writeFileSync(log, "");
  for (const tool of ["kubectl", "docker"]) {
    fs.writeFileSync(path.join(dir, tool), `#!/bin/sh\necho "$*" >> "${log}"\ncase "$*" in *"${fails}"*) echo "no" >&2; exit 1 ;; esac\n`, { mode: 0o755 });
  }
  const r = spawnSync("bash", [path.join(DEPLOY, script), ...args], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
  const calls = fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
  fs.rmSync(dir, { recursive: true });
  return { ...r, calls };
}

test("disable-hosted.sh needs to be told which cluster", () => {
  const r = pretend("disable-hosted.sh", []);
  assert.deepEqual([r.status, r.calls], [2, []]);
});
test("disable-hosted.sh only reads until it's told to act", () => {
  const r = pretend("disable-hosted.sh", ["--context", "mine", "--site"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /would stop the relay[\s\S]*Nothing was changed/);
  for (const call of r.calls) assert.match(call, /^--context mine get /);
});
test("disable-hosted.sh stops the relay before it takes the routes away, and leaves the page up", () => {
  const r = pretend("disable-hosted.sh", ["--context", "mine", "--yes"]);
  assert.equal(r.status, 0, r.stderr);
  const acts = r.calls.filter((c) => !c.includes(" get "));
  assert.match(acts[0], /^--context mine scale deployment\/slash-rc-relay -n slash-rc-relay --replicas=0$/);
  assert.match(acts[1], /^--context mine delete ingresses\.networking\.k8s\.io -n slash-rc-relay /);
  assert.ok(acts.every((c) => c.startsWith("--context mine ") && !c.includes("slash-rc-site")));
  assert.ok(!acts.some((c) => /delete (ns|namespace|networkpolic)/.test(c)), "the policies stay");
  assert.ok(pretend("disable-hosted.sh", ["--context", "mine", "--yes", "--site"]).calls.some((c) => c.includes("scale deployment/slash-rc-site")));
});
test("disable-hosted.sh says so when something didn't work", () => {
  const r = pretend("disable-hosted.sh", ["--context", "mine", "--yes"], { fails: "scale deployment/slash-rc-relay" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FAILED: stop the relay[\s\S]*close the way in/);
  assert.ok(r.calls.some((c) => c.includes("delete ingresses")), "and still does the rest");
});

test("build.sh never publishes by accident", () => {
  for (const [args, why] of [[[], /deploy\/images\/build\.sh relay/], [["site"], /needs --origin/], [["app", "--origin", "https://a.invalid"], /needs --origin .* --relay-url/], [["relay", "--push"], /needs --registry/],
    [["relay", "--platform", "linux/arm64,linux/amd64"], /needs --oci DIR or --push/], [["relay", "--nonsense"], /unknown option/]]) {
    const r = pretend("images/build.sh", args);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stdout + r.stderr, why);
    assert.deepEqual(r.calls, []);
  }
  const r = pretend("images/build.sh", ["relay", "--registry", "registry.example.invalid/x"]);
  assert.ok(r.calls.length === 1 && r.calls[0].includes("--load") && !/push|type=registry/.test(r.calls[0]), r.calls.join("\n"));
});

test("every base image is pinned by digest, and nothing runs as root", () => {
  for (const which of ["site", "app", "relay"]) {
    const text = read("images", `${which}.Dockerfile`), lines = text.split("\n");
    for (const from of lines.filter((l) => l.startsWith("FROM"))) assert.match(from, /@sha256:[0-9a-f]{64}( AS \w+)?$/);
    assert.match(lines[0], /^# syntax=docker\/dockerfile:1@sha256:[0-9a-f]{64}$/);
    const final = text.slice(text.lastIndexOf("\nFROM"));
    assert.match(final, /\nUSER [1-9]\d*\n/);
    assert.doesNotMatch(final, /\nRUN /, "the final stage only copies files, so it builds for any platform");
    assert.doesNotMatch(text, /\nADD |curl |wget /);
    const allowed = read("images", `${which}.Dockerfile.dockerignore`).split("\n").filter((l) => l && !l.startsWith("#"));
    assert.equal(allowed[0], "*", "the build sees only what is listed");
    assert.ok(allowed.includes("**/node_modules"));
  }
  for (const image of Object.values(JSON.parse(spawnSync(process.execPath, ["--input-type=module", "-e", `import { IMAGES } from ${JSON.stringify(path.join(DEPLOY, "isolation", "lab.mjs"))}; console.log(JSON.stringify(IMAGES))`], { encoding: "utf8" }).stdout))) assert.match(image, /@sha256:[0-9a-f]{64}$/);
});

test("the CI workflows only read, hold no secrets and pin every action by commit", () => {
  const dir = path.join(DEPLOY, "..", ".github", "workflows"), files = fs.readdirSync(dir);
  assert.deepEqual(files.sort(), ["cloud.yml", "tests.yml"]);
  for (const f of files) {
    const text = read("..", ".github", "workflows", f), flow = parse(text);
    assert.deepEqual(flow.permissions, { contents: "read" }, f);
    for (const [name, job] of Object.entries(flow.jobs)) {
      assert.equal(job.permissions, undefined, `${f}: ${name}`);
      for (const step of job.steps) if (step.uses) assert.match(step.uses, /^actions\/[\w-]+@[0-9a-f]{40}$/);
    }
    assert.doesNotMatch(text, /secrets\.|docker login|--push|helm (install|upgrade)|pull_request_target/, f);
  }
  assert.match(read("ci", "tools.sh"), /sha256sum --check --strict/);
});

test("nothing here names a real place", () => {
  const files = fs.readdirSync(DEPLOY, { recursive: true }).filter((f) => !/node_modules|package-lock/.test(f) && fs.statSync(path.join(DEPLOY, f)).isFile());
  assert.ok(files.length > 25);
  for (const f of files) {
    const text = read(f);
    // Allowed: k3s's default ranges, the Compose setup's inner network, loopback, addresses set aside for documentation, tests and
    // metadata, and Cloudflare's own.
    for (const [ip] of text.matchAll(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g)) assert.match(ip, /^(10\.4[23]\.0\.0|10\.213\.7\.0|127\.0\.0\.1|0\.0\.0\.0|192\.0\.2\.\d+|203\.0\.113\.\d+|169\.254\.169\.254|198\.41\.(192|200)\.\d+)$/, `${f}: ${ip}`);
    for (const [host] of text.matchAll(/https?:\/\/[^\s"'`)<>,$%…\\{}]+/g)) assert.match(host, /^https?:\/\/(github\.com|traefik\.github\.io|get\.helm\.sh|dl\.k8s\.io|127\.0\.0\.1|localhost|json-schema\.org|[\w.-]*\.invalid|[\w.-]*\.svc\.cluster\.local|app\.$)/, `${f}: ${host}`);
  }
});
