// The scripts and files around the chart: what they refuse, what they would run, and that everything is pinned.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { DEPLOY, digests, ofKind, policyHash, render } from "../isolation/render.mjs";

const read = (...p) => fs.readFileSync(path.join(DEPLOY, ...p), "utf8");
// Docker leaves this file behind when it's asked to.
const BUILT = `for a in "$@"; do [ "$before" != --metadata-file ] || echo '{ "containerimage.digest": "sha256:${"0".repeat(64)}" }' > "$a"; before=$a; done\n`;
// Runs a script with a pretend kubectl, docker or whatever it needs, that write down what they were asked to do. copy: in a folder
// that isn't a repository, so that the script finds no uncommitted files.
function pretend(script, args, { fails = "nothing-fails", why = "no", tools = ["kubectl", "docker"], copy = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-test-")), log = path.join(dir, "log");
  fs.writeFileSync(log, "");
  fs.writeFileSync(path.join(dir, "why"), `${why}\n`);
  for (const tool of tools) {
    fs.writeFileSync(path.join(dir, tool), `#!/bin/sh\necho "${["kubectl", "docker"].includes(tool) ? "" : `${tool} `}$*" >> "${log}"\ncase "$*" in *"${fails}"*) cat "${dir}/why" >&2; exit 1 ;; esac\n${BUILT}`, { mode: 0o755 });
  }
  let at = path.join(DEPLOY, script);
  if (copy) { fs.cpSync(at, path.join(dir, "deploy", script), { recursive: true }); at = path.join(dir, "deploy", script); }
  // Only these tools and the system's own, so that a trivy on this machine isn't asked.
  const r = spawnSync("bash", [at, ...args], { encoding: "utf8", cwd: dir, env: { HOME: dir, TMPDIR: dir, PATH: `${dir}:/usr/bin:/bin:/usr/sbin:/sbin` } });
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
test("disable-hosted.sh leaves out a kind of route only when the cluster has no such kind", () => {
  const unknown = pretend("disable-hosted.sh", ["--context", "mine", "--yes"], { fails: "ingressroutes.traefik.io", why: `error: the server doesn't have a resource type "ingressroutes"` });
  assert.equal(unknown.status, 0, unknown.stderr);
  assert.ok(!unknown.calls.some((c) => c.includes("delete ingressroutes")));
  const refused = pretend("disable-hosted.sh", ["--context", "mine", "--yes"], { fails: "ingressroutes.traefik.io", why: "Error from server (Forbidden)" });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /FAILED: delete ingressroutes\.traefik\.io in slash-rc-relay/);
});
test("what disable-hosted.sh stops and deletes is what the chart makes", () => {
  const acts = pretend("disable-hosted.sh", ["--context", "mine", "--yes", "--site"]).calls, HOSTED = "values/hosted.example.yaml";
  const set = { ...digests, "relay.invitePublicKey": "A".repeat(43) }, hash = policyHash(render(HOSTED, { ...set, stage: "policy", "routes.enabled": false }));
  for (const kind of ["ingress", "traefik"]) {
    const objects = render(HOSTED, { ...set, "routes.kind": kind, "routes.evidence": `pass-20260101-${hash}-0123456789ab` });
    const routes = ofKind(objects, "Ingress", "IngressRoute"), workloads = ofKind(objects, "Deployment");
    assert.deepEqual([routes.length, workloads.length], [3, 3]);
    for (const { kind: k, metadata: { namespace, labels } } of routes) {
      const type = { Ingress: "ingresses.networking.k8s.io", IngressRoute: "ingressroutes.traefik.io" }[k];
      const [key, value] = (acts.find((c) => c.includes(`delete ${type} -n ${namespace} `)) || "").match(/-l (\S+)=(\S+)/)?.slice(1) || [];
      assert.ok(key && labels[key] === value, `${k} in ${namespace}`);
    }
    for (const { metadata: { name, namespace }, spec } of workloads) {
      assert.ok(acts.includes(`--context mine scale deployment/${name} -n ${namespace} --replicas=0`), name);
      const waits = acts.find((c) => c.includes(`wait pod -n ${namespace} `)), [, label, value] = waits.match(/-l ([^=]+)=([^,]+),pod-template-hash /);
      assert.equal(spec.template.metadata.labels[label], value, `it waits for ${name}'s pods`);
    }
  }
});

test("build.sh never publishes by accident", () => {
  for (const [args, why] of [[[], /deploy\/images\/build\.sh relay/], [["site"], /needs --origin/], [["app", "--origin", "https://a.invalid"], /needs --origin .* --relay-url/], [["relay", "--push"], /needs --registry/],
    [["relay", "--platform", "linux/arm64,linux/amd64"], /needs --oci DIR or --push/], [["relay", "--nonsense"], /unknown option/]]) {
    const r = pretend("images/build.sh", args, { copy: true });
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stdout + r.stderr, why);
    assert.deepEqual(r.calls, []);
  }
  const r = pretend("images/build.sh", ["relay", "--registry", "registry.example.invalid/x"], { copy: true });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.calls.length === 1 && r.calls[0].includes("--load") && !/push|type=registry/.test(r.calls[0]), r.calls.join("\n"));
  assert.match(r.stdout, /relay wasn't scanned: trivy isn't on this machine/);
});
test("build.sh looks for known holes before it publishes, on each platform", () => {
  const args = ["relay", "--push", "--registry", "registry.example.invalid/x", "--platform", "linux/arm64,linux/amd64"], tools = ["docker", "trivy", "syft"];
  const good = pretend("images/build.sh", args, { tools, copy: true });
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /relay\.image\.digest: sha256:0{64}/);
  const order = good.calls.map((c) => (c.startsWith("trivy") ? "scan" : c.startsWith("syft") ? "list" : c.includes("type=registry") ? "publish" : `build ${c.match(/--platform (\S+)/)[1]}`));
  assert.deepEqual(order, ["build linux/arm64", "list", "scan", "build linux/amd64", "list", "scan", "publish"]);
  for (const c of good.calls.filter((x) => x.startsWith("trivy"))) assert.match(c, /--exit-code 1 --input dist\/images\/scan$/);
  for (const target of [["--push", "--registry", "registry.example.invalid/x"], ["--oci", "out"]]) {
    const bad = pretend("images/build.sh", ["relay", ...target], { tools, copy: true, fails: "--exit-code 1" });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /Nothing was published/);
    assert.ok(!bad.calls.some((c) => /type=registry|dest=out/.test(c)), bad.calls.join("\n"));
  }
});

test("the app's image gets the account service's address, and how somebody signs in there, if there is one", () => {
  const args = ["app", "--origin", "https://app.example.invalid", "--relay-url", "wss://relay.example.invalid/v1"], built = (...more) => pretend("images/build.sh", [...args, ...more], { copy: true }).calls[0];
  assert.match(built("--account", "https://account.example.invalid", "--by", "github,apple", "--contact", "help@example.invalid"), / --build-arg ACCOUNT_URL=https:\/\/account\.example\.invalid --build-arg SIGN_IN_BY=github,apple --build-arg CONTACT=help@example\.invalid /);
  assert.match(built(), / --build-arg ACCOUNT_URL= --build-arg SIGN_IN_BY= --build-arg CONTACT= /);
  const text = read("images", "app.Dockerfile"), takes = [...text.slice(0, text.lastIndexOf("\nFROM")).matchAll(/^ARG (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual([takes, Object.keys(parse(read("compose", "compose.yaml"), { merge: true }).services.app.build.args)], [["APP_ORIGIN", "RELAY_URL", "ACCOUNT_URL", "SIGN_IN_BY", "CONTACT"], takes]);
  for (const arg of takes) assert.match(text, new RegExp(`^RUN node tools/build-app\\.mjs .*"\\$${arg}"`, "m"), arg);
  for (const f of ["apple-white.svg", "apple-black.svg"]) assert.ok(read("images", "app.Dockerfile.dockerignore").includes(`\n!accounts/src/${f}\n`), `${f}: Apple's button needs it`);
});

test("every base image is pinned by digest, and nothing runs as root", () => {
  for (const which of ["site", "app", "relay", "hub"]) {
    const text = read("images", `${which}.Dockerfile`), lines = text.split("\n");
    for (const from of lines.filter((l) => l.startsWith("FROM"))) assert.match(from, /@sha256:[0-9a-f]{64}( AS \w+)?$/);
    if (which !== "hub") assert.match(lines[0], /^# syntax=docker\/dockerfile:1@sha256:[0-9a-f]{64}$/);
    else assert.doesNotMatch(text, /^# syntax|--mount|--chmod|<</m, "Google Cloud builds this one as well, with an older builder");
    const final = text.slice(text.lastIndexOf("\nFROM"));
    assert.match(final, /\nUSER [1-9]\d*\n/);
    assert.doesNotMatch(final, /\nRUN /, "the final stage only copies files, so it builds for any platform");
    assert.doesNotMatch(text, /\nADD |curl |wget /);
    const allowed = read("images", `${which}.Dockerfile.dockerignore`).split("\n").filter((l) => l && !l.startsWith("#"));
    assert.equal(allowed[0], "*", "the build sees only what is listed");
    assert.ok(allowed.includes("**/node_modules"));
    if (which === "hub") for (const [, from] of text.matchAll(/^COPY (\S+) \S+$/gm)) assert.ok(allowed.some((a) => `!${from}/`.startsWith(`${a}/`)), `${from} doesn't get there`);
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
    for (const [ip] of text.matchAll(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g)) assert.match(ip, /^(10\.4[23]\.0\.0|10\.213\.[78]\.0|127\.0\.0\.1|0\.0\.0\.0|192\.0\.2\.\d+|203\.0\.113\.\d+|169\.254\.169\.254|198\.41\.(192|200)\.\d+)$/, `${f}: ${ip}`);
    for (const [host] of text.matchAll(/https?:\/\/[^\s"'`)<>,$%…\\{}]+/g)) assert.match(host, /^https?:\/\/(github\.com|traefik\.github\.io|get\.helm\.sh|dl\.k8s\.io|127\.0\.0\.1|localhost|json-schema\.org|[\w.-]*\.invalid|[\w.-]*\.svc\.cluster\.local|app\.$)/, `${f}: ${host}`);
  }
});
