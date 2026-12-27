#!/usr/bin/env node
// Checks, with real connections, that the hosted workloads are as closed as their policies say.
//
//   node deploy/isolation/run.mjs lab [--keep] [--dual-stack]
//       Builds a throwaway k3s cluster in Docker, installs the chart stage by stage, checks everything, shows that the
//       checks fail when nothing enforces the policies, and removes it all. About three minutes once images are cached.
//
//   node deploy/isolation/run.mjs cluster --context NAME -f my-values.yaml --lan HOST:PORT --internet HOST:PORT
//       The same checks on a cluster that exists, with the chart at stage "workloads". A dry run: it reads the cluster and
//       prints every object it would create. Add --confirm NAME (the same name) to run it. It cleans up after itself.
//       --lan, --internet   listeners of your own, for example `python3 -m http.server` on a laptop and on a server you rent
//       --debug-gateway     the gateway's image has no shell: add a temporary container to its pod for the checks
//       --image REF         the probe image, if the cluster can't pull the default
//
//   node deploy/isolation/run.mjs down      removes what an interrupted lab left behind
//
// Exit code 0 only when every check passed. Anything failed or unknown: keep public routes off.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { evidenceValue, print, table, verdict } from "./checks.mjs";
import { halt, run, sleep, until } from "./exec.mjs";
import * as lab from "./lab.mjs";
import { DEPLOY, render } from "./render.mjs";
import { CONTROL, create, kube, MARK, model, objects, remove, skipped, suite, survey } from "./suite.mjs";

const { values: opt, positionals: [mode] } = parseArgs({ allowPositionals: true, options: {
  keep: { type: "boolean" }, "dual-stack": { type: "boolean" }, context: { type: "string" }, confirm: { type: "string" }, values: { type: "string", short: "f", multiple: true },
  kubeconfig: { type: "string" }, lan: { type: "string" }, internet: { type: "string" }, "debug-gateway": { type: "boolean" }, image: { type: "string" }, out: { type: "string" },
} });
const started = new Date(), t0 = Date.now();
const say = (text) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s  ${text}`);
const dist = path.join(DEPLOY, "..", "dist", "isolation");

const modes = { lab: runLab, cluster: runCluster, down: async () => { console.log(`removed ${await lab.down()} lab containers, volumes and networks`); return 0; } };
if (!modes[mode]) { console.error(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(3, 21).map((l) => l.replace(/^\/\/ ?/, "")).join("\n")); process.exit(2); }
let code = 1;
try { code = await modes[mode](); } catch (e) { console.error(`\n${e.message}\nThe checks didn't finish, so nothing is proven. Keep public routes off.`); }
process.exit(code);

// Writes the evidence and says what it means.
function conclude({ kind, hash, result, need, facts, extra = {} }) {
  const v = verdict(result, need);
  const resultsHash = crypto.createHash("sha256").update(JSON.stringify(result)).digest("hex");
  const value = v.ok ? evidenceValue(kind, started, hash, resultsHash) : null;
  const text = print(table(result, need));
  console.log(`\n${text}\n`);
  for (const c of result.filter((c) => c.status === "fail" || c.status === "unknown").slice(0, 25))
    console.log(`${c.status.toUpperCase()}  ${c.group}: ${c.to}${c.place ? ` (${c.place})` : ""}, from ${c.from}: expected ${c.expect}, got ${c.got}${c.detail ? ` (${c.detail})` : ""}${c.control === "silent" ? "; nobody got an answer there, so a refusal proves nothing" : ""}`);
  for (const g of v.missing) console.log(`UNKNOWN  ${g}: not checked`);
  return { v, value, save(more = {}) {
    const dir = opt.out || path.join(dist, started.toISOString().replace(/[:.]/g, "-"));
    fs.mkdirSync(dir, { recursive: true });
    const all = { schema: 1, what: "slash-rc isolation evidence", kind, started, finished: new Date(), cluster: facts, policyHash: hash, verdict: v, evidence: value, resultsHash, checks: result, ...extra, ...more };
    fs.writeFileSync(path.join(dir, "evidence.json"), JSON.stringify(all, null, 1));
    fs.writeFileSync(path.join(dir, "table.txt"), `${text}\n`);
    return dir;
  } };
}

async function runCluster() {
  if (!opt.context || !opt.values) { console.error("cluster needs --context NAME and -f your-values.yaml"); return 2; }
  const act = opt.confirm !== undefined;
  if (act && opt.confirm !== opt.context) { console.error(`--confirm has to repeat the context name: ${opt.context}`); return 2; }
  const k = kube([...(opt.kubeconfig ? ["--kubeconfig", opt.kubeconfig] : []), "--context", opt.context]);
  // Rendered at the workloads stage: that's what is being checked, and it needs no evidence yet.
  const m = model(render(opt.values.map((f) => path.resolve(f)), { stage: "workloads", "routes.enabled": false }));
  const s = await survey(k, m);
  const list = objects(m, s, { image: opt.image || lab.IMAGES.agnhost });
  const target = (text) => { const [, host, port] = text.match(/^(.+):(\d+)$/) || []; if (!host) throw new Error(`expected HOST:PORT, got ${text}`); return { ip: { [host.includes(":") ? 6 : 4]: host.replace(/[[\]]/g, "") }, tcp: Number(port) }; };
  const outside = { ...(opt.lan ? { "the LAN": target(opt.lan) } : {}), ...(opt.internet ? { "the internet": target(opt.internet) } : {}) };
  if (!act) {
    const { stringify } = await import("yaml");
    console.log(list.map((o) => `---\n${stringify(o)}`).join(""));
    console.log(`# DRY RUN. Nothing was created. With --confirm ${opt.context} this would:`);
    console.log(`#  - create the ${list.length} objects above and delete them when done`);
    if (opt["debug-gateway"]) console.log("#  - add a temporary container to one gateway pod. Kubernetes keeps it listed until that pod is replaced");
    console.log("#  - run connection attempts inside those pods, one gateway pod and one pod of each workload");
    console.log("#  - try them against the workloads, DNS, the Kubernetes API, the nodes' kubelet port, the gateway and your own listeners. A connection that opens is closed again.");
    console.log("#    All that is sent: one DNS question, one word over UDP between the test pods, and from the gateway one page request or WebSocket handshake per workload");
    console.log("#  - ask the API server, as a server-side dry run, whether it would accept a privileged pod and a node port");
    for (const [flag, name] of [["lan", "a listener on your LAN"], ["internet", "a listener on the internet"]]) if (!opt[flag]) console.log(`#  Missing: --${flag} HOST:PORT, ${name} that you run. Without it the result stays "unknown" and routes stay off.`);
    return 0;
  }
  const leftover = `${CONTROL} already exists, or pods of an earlier run do. Delete both first: kubectl --context ${opt.context} delete pods -A -l ${MARK}=probe && kubectl --context ${opt.context} delete namespace ${CONTROL}`;
  if ((await k(["get", "namespace", CONTROL], { allowFail: true })).ok || (await k.items(["get", "pods", "-A", "-l", `${MARK}=probe`])).length) throw new Error(leftover);
  const clean = () => { halt(); return remove(k, list); };
  cleanWhenStopped(clean);
  try {
    await create(k, list); say(`${list.length} temporary objects created`);
    const gatewayContainer = opt["debug-gateway"] ? await debugContainer(k, s.gateway) : undefined;
    const { checks, need } = await suite({ k, m, s, outside, gatewayContainer });
    checks.push(skipped("the workloads → a metadata address", "not contacted, on purpose. The policies make no exceptions, so the LAN and internet results cover it"));
    const c = conclude({ kind: "pass", hash: m.hash, result: checks, need, facts: s.facts });
    console.log(`\nevidence: ${c.save()}`);
    console.log(c.v.ok ? `Every check passed. For the routes stage:\n\n  routes.evidence: ${c.value}\n` : "Not proven. Keep public routes off. What to do about each line: docs/cloud/operations.md, \"When a check fails\".");
    return c.v.ok ? 0 : 1;
  } finally { say(await clean() ? "temporary objects deleted" : `NOT everything was deleted. Look for what is left: kubectl --context ${opt.context} get pods,services,namespaces -A -l ${MARK}=probe`); }
}
// Ctrl-C, a stop from outside, and a terminal window that is closed. After the last one there is nowhere left to write.
function cleanWhenStopped(clean) {
  for (const out of [process.stdout, process.stderr]) out.on("error", () => {});
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => clean().finally(() => process.exit(1)));
}
async function debugContainer(k, pod) {
  const name = `isolation-${Date.now().toString(36)}`, custom = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-")), "profile.json");
  fs.writeFileSync(custom, JSON.stringify({ securityContext: { runAsUser: 1000, runAsNonRoot: true, readOnlyRootFilesystem: true } }));
  await k(["debug", "-n", pod.metadata.namespace, `pod/${pod.metadata.name}`, `--image=${opt.image || lab.IMAGES.agnhost}`, `--container=${name}`, "--profile=restricted", `--custom=${custom}`, "--attach=false", "--", "/agnhost", "pause"]);
  await until("the temporary container in the gateway pod", 60, async () => (await k.json(["get", "pod", "-n", pod.metadata.namespace, pod.metadata.name])).status.ephemeralContainerStatuses?.some((c) => c.name === name && c.state.running));
  return name;
}

async function runLab() {
  const left = await lab.leftovers();
  if (left.length) { say("removing what an earlier lab left behind"); await lab.down(); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slashrc-lab-")), cache = path.join(dist, "cache");
  fs.mkdirSync(cache, { recursive: true });
  const clean = async () => { halt(); fs.rmSync(dir, { recursive: true, force: true }); await lab.down(); };
  cleanWhenStopped(clean);
  try { return await labFlow(dir, cache); } finally {
    await (opt.keep ? null : clean());
    say(opt.keep ? `kept running. Its kubeconfig files are in ${dir}; remove it with: node deploy/isolation/run.mjs down` : "lab removed");
  }
}

async function labFlow(dir, cache) {
  const dualStack = Boolean(opt["dual-stack"]);
  const { tar, built } = await lab.prepare(cache, say);
  say("images ready");
  const out = await lab.network({ dualStack });
  const outside = {
    "the LAN": { ip: out, tcp: 8080, udp: 8081 },
    "the metadata address": { ip: { 4: lab.OUTSIDE.metadata, ...(dualStack && { 6: lab.OUTSIDE.metadata6 }) }, tcp: 80, udp: 53 },
    "the internet": { ip: { 4: lab.OUTSIDE.internet, ...(dualStack && { 6: lab.OUTSIDE.internet6 }) }, tcp: 443, udp: 444 },
  };
  const values = path.join(DEPLOY, "values", "lab.yaml"), image = lab.tagOf(lab.IMAGES.agnhost);
  const m = model(render([values], { stage: "workloads" }));
  const install = async (c, stage, set = {}) => {
    const { out: text } = await run("helm", ["upgrade", "--install", "slash-rc", path.join(DEPLOY, "chart"), "--kubeconfig", c.kubeconfig, "--namespace", "slash-rc-release", "--create-namespace",
      "-f", values, "--set", `stage=${stage}`, ...Object.entries(set).flatMap(([a, b]) => ["--set", `${a}=${b}`]), "-o", "json"]);
    // For a moment k3s can still list the release as pending, and Helm would refuse the next upgrade: "another operation is in progress".
    const { version } = JSON.parse(text);
    await until("k3s to list the release as deployed", 20, async () => (await kube(c.base).items(["get", "secrets", "-n", "slash-rc-release", "-l", `owner=helm,name=slash-rc,status=deployed,version=${version}`])).length === 1, 100);
  };
  const rolledOut = (k, namespace, name) => k(["rollout", "status", "-n", namespace, `deployment/${name}`, "--timeout=90s"], { timeout: 100_000 });
  const settled = (k) => Promise.all([rolledOut(k, "kube-system", "coredns"), ...m.workloads.map((w) => rolledOut(k, w.namespace, w.deployment))]);
  const nft = (c, node, file) => c.inNode(node, "cat > /tmp/rule.nft && /bin/aux/nft -f /tmp/rule.nft", { input: fs.readFileSync(path.join(DEPLOY, "host", file)) });
  const unload = (c, node, file) => c.inNode(node, `/bin/aux/nft delete table inet slash_rc_${file.replace(".nft", "").replaceAll("-", "_")}`);
  const podRule = dualStack ? "pods-dual-stack.nft" : "pods-ipv4-only.nft";
  const gateLogs = (k, lines) => Promise.all(m.workloads.map(async (w) => (await k(["logs", "-n", w.namespace, `deployment/${w.deployment}`, "-c", "policy-gate", `--tail=${lines}`], { allowFail: true })).out));

  // A second, one-node cluster that ignores network policies. The checks have to notice.
  const open = (async () => {
    const c = await lab.cluster({ name: "open", count: 1, port: lab.PORT + 1, tar, dualStack, dir, serverArgs: ["--disable-network-policy", "--disable=servicelb"] });
    const k = kube(c.base);
    await k(["label", "node", c.node(1), "slash-rc.invalid/lab=workloads"]);
    await k.send("create", [{ apiVersion: "v1", kind: "Pod", metadata: { name: "gateway", namespace: "kube-system", labels: m.gateway.pod }, spec: { containers: [{ name: "gateway", image, imagePullPolicy: "Never", args: ["netexec", "--http-port=8080"] }] } }]);
    await install(c, "policy");
    // With the start gate on, the workloads must refuse to run here at all.
    await install(c, "workloads", { "policyGate.timeoutSeconds": 10 });
    const gateHeld = await until("the start gates to give up", 60, async () => (await gateLogs(k, 5)).every((l) => /can still reach .*Not starting/.test(l))).then(() => true, () => false);
    await install(c, "workloads", { "policyGate.enabled": false });
    await settled(k);
    await until("the stand-in gateway", 60, async () => (await k.json(["get", "pod", "-n", "kube-system", "gateway"])).status.conditions.some((x) => x.type === "Ready" && x.status === "True"));
    // Its test pods may also ping, to see that this would be noticed. The real ones can't, with policies or without.
    const m2 = { ...m, workloads: m.workloads.map((w) => ({ ...w, gate: undefined, sysctls: undefined })) };
    const s = await survey(k, m2);
    await create(k, objects(m2, s, { image, pull: "Never", lab: true }));
    say("without enforcement: running the same checks");
    const outward = (x) => m.workloads.some((w) => x.group.startsWith(`${w.name} →`));
    await nft(c, 1, "dedicated-node.nft");
    const guarded = (await suite({ k, m: m2, s, outside, lab: true, only: outward, controls: false })).checks;
    await unload(c, 1, "dedicated-node.nft");
    const { checks, need } = await suite({ k, m: m2, s, outside, lab: true, patient: false });
    // This cluster has no Traefik, so it doesn't know that kind of route.
    const off = await run("bash", [path.join(DEPLOY, "disable-hosted.sh"), "--context", "default", "--kubeconfig", c.kubeconfig, "--yes"], { timeout: 90_000, allowFail: true });
    const refused = checks.filter((x) => x.expect === "refused" && x.group !== "admission → no way around" && !(x.kind === "ping" && x.from === "the real pod"));
    return {
      gateHeld, off: off.ok && /Hosted access is off/.test(off.out) && !/ingressroutes/.test(off.out + off.err), verdict: verdict(checks, need), refusals: refused.length, opened: refused.filter((x) => x.got === "open").length, stillClosed: refused.filter((x) => x.got !== "open").map((x) => `${x.group}: ${x.to}, from ${x.from}: ${x.got}`),
      hostRule: { file: "deploy/host/dedicated-node.nft", attempts: guarded.length, closed: guarded.filter((x) => x.got === "refused").length, leaks: guarded.filter((x) => x.got !== "refused").map((x) => `${x.group}: ${x.to}: ${x.got}`) },
    };
  })();
  open.catch(() => {}); // reported below

  const c = await lab.cluster({ name: "n", count: 3, port: lab.PORT, tar, dualStack, dir });
  const k = kube(c.base);
  say("three-node cluster ready");
  await k(["label", "node", c.node(2), "slash-rc.invalid/lab=workloads"]);
  // The gateway runs next to the workloads' node, not on it, keeps visitors' addresses, and has a short read and idle timeout, to
  // see whether it cuts a quiet WebSocket.
  const gateway = lab.traefik(c, dir, ["service.spec.externalTrafficPolicy=Local", `nodeSelector.kubernetes\\.io/hostname=${c.node(3)}`, "ports.websecure.transport.respondingTimeouts.readTimeout=5s", "ports.websecure.transport.respondingTimeouts.idleTimeout=5s"])
    .then(() => rolledOut(k, "kube-system", "traefik"));
  gateway.catch(() => {}); // reported where it is awaited
  await install(c, "policy");
  await install(c, "workloads");
  // The nodes don't have the host rule yet, so the start gates have to hold every workload back.
  let asking = [];
  const heldForRule = await until("the start gates to ask for the host rule", 120, async () => (asking = await gateLogs(k, 5)).every((l) => /waiting, because its node doesn't have the host rule/.test(l))).then(() => true, () => false);
  await Promise.all([1, 2, 3].map((n) => nft(c, n, podRule)));
  await Promise.all([settled(k), gateway]);
  say("policies, host rule and workloads are in place");
  const s = await survey(k, m);
  await create(k, objects(m, s, { image, pull: "Never", lab: true }));
  const { checks, need } = await suite({ k, m, s, outside, lab: true });
  const first = conclude({ kind: "lab", hash: m.hash, result: checks, need, facts: s.facts });
  say(`${first.v.pass} checks passed, ${first.v.fail} failed, ${first.v.unknown + first.v.missing.length} unknown`);

  // Each part writes to a list of its own, so that the table keeps its order whichever part is done first.
  const parts = [], part = () => { const list = []; parts.push(list); return (what, ok, detail = "") => { list.push({ what, ok, detail }); }; };
  part()("without the host rule the workloads refuse to start", heldForRule, heldForRule ? "" : asking.map((l, i) => `${m.workloads[i].name}: ${l.trim().split("\n").at(-1) || "no word"}`).join("; "));
  const inside = Promise.all([sideDoor(), fromTheLan(), limits()]);
  inside.catch(() => {}); // reported where it is awaited
  if (first.v.ok) await edge(first.value); else part()("the edge and shutdown checks", false, "skipped, because the checks above didn't pass");
  await inside;
  if (first.v.ok) await reboot();

  const o = await open, note = part();
  note("without enforcement the same checks fail", !o.verdict.ok && o.opened === o.refusals, `${o.opened} of ${o.refusals} connections that should be refused got through${o.stillClosed.length ? `; not: ${o.stillClosed.slice(0, 3).join("; ")}` : ""}`);
  note("without enforcement the workloads refuse to start", o.gateHeld);
  note("disable-hosted.sh also works on a cluster without Traefik", o.off);
  note("the dedicated-node host rule closes every way out by itself", o.hostRule.attempts > 0 && o.hostRule.closed === o.hostRule.attempts, `${o.hostRule.closed} of ${o.hostRule.attempts} refused with no policy enforced${o.hostRule.leaks.length ? `; leaks: ${o.hostRule.leaks.slice(0, 3).join("; ")}` : ""}`);

  const more = parts.flat();
  console.log(`\n${print(more.map((x) => ({ check: x.what, result: x.ok === null ? "limit" : x.ok ? "pass" : "FAIL", detail: x.detail })), ["result", "check", "detail"])}\n`);
  const ok = first.v.ok && more.every((x) => x.ok !== false);
  console.log(`evidence: ${first.save({ lab: more, withoutEnforcement: o, images: built })}`);
  console.log(ok ? `The lab passed. It proves the chart and the checks; your cluster needs its own run ("cluster --context …").` : "The lab did not pass. Keep public routes off.");
  return ok ? 0 : 1;

  // Policies alone leave the IPv6 link-local path open. The checks have to notice when a node has lost its host rule.
  async function sideDoor() {
    const note = part();
    await Promise.all([1, 2, 3].map((n) => unload(c, n, podRule)));
    const { checks: tried } = await suite({ k, m, s, outside, lab: true, only: (x) => x.group.endsWith("IPv6 link-local") });
    await Promise.all([1, 2, 3].map((n) => nft(c, n, podRule)));
    note("the checks notice a node that has lost its host rule", tried.length > 0 && tried.every((x) => x.got === "open"), `${tried.filter((x) => x.got === "open").length} of ${tried.length} got through over IPv6 link-local`);
  }

  // A machine on the LAN that sends packets for pod addresses straight to a node, past the gateway.
  async function fromTheLan() {
    const note = part();
    const ip = (pod) => pod.status.podIP, listener = await k.json(["get", "pod", "-n", "slash-rc-isolation", "listener-0"]);
    const service = await k.json(["get", "service", "-n", "slash-rc-isolation", "listener"]);
    const targets = s.workloads.flatMap((w) => [[ip(w.pod), 8080], [w.service.spec.clusterIP, 80], [ip(w.pod), w.privatePort]]);
    let through = 0, control = 0;
    for (const place of s.places) {
      const { out: text } = await lab.outside(`ip route replace 10.42.0.0/16 via ${place.ip[4]}; ip route replace 10.43.0.0/16 via ${place.ip[4]}
        t() { nc -z -w 2 $2 $3 2>/dev/null && echo $1; }
        ${targets.map(([h, p]) => `t through ${h} ${p} &`).join(" ")} t control ${ip(listener)} 8080 & t control ${service.spec.clusterIP} 80 & wait; true`);
      through += (text.match(/through/g) || []).length; control += (text.match(/control/g) || []).length;
    }
    note("a machine on the LAN can't reach the workloads by routing to pod or service addresses", through === 0 && control === 2 * s.places.length, `${through} of ${targets.length * s.places.length} got through; an app without policies answered ${control} of ${2 * s.places.length}`);
  }

  // What a policy can't do. Recorded, not judged: docs/cloud/operations.md explains each.
  async function limits() {
    const note = part();
    const w = s.workloads.find((x) => x.name === "site");
    const from = async (n) => (await c.inNode(n, `wget -q -T 2 -O /dev/null http://${w.pod.status.podIP}:8080/ && echo open || echo refused`)).out.trim();
    const [own, other] = await Promise.all([from(2), from(3)]);
    note("a node, and any pod on its network, reaches the pods it runs", own === "open" ? null : false, `from their own node: ${own}; from another node: ${other}`);
    const script = `ms() { local t=\${EPOCHREALTIME/./}; echo $((t / 1000)); }; s=$(ms); last=0; while [ $(($(ms) - s)) -lt 3000 ]; do nc -z -w 1 $0 443 2>/dev/null && last=$(($(ms) - s)); done; echo $last`;
    const pods = [0, 1, 2, 3].map((i) => ({ apiVersion: "v1", kind: "Pod", metadata: { name: `window-${i}`, namespace: w.namespace, labels: { window: "x" } }, spec: { nodeName: s.places[i % s.places.length].name, restartPolicy: "Never", automountServiceAccountToken: false, terminationGracePeriodSeconds: 0,
      securityContext: { runAsNonRoot: true, runAsUser: 1000, seccompProfile: { type: "RuntimeDefault" } },
      containers: [{ name: "x", image, imagePullPolicy: "Never", command: ["bash", "-c", script, s.api.spec.clusterIP], securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ["ALL"] } }, resources: { requests: { cpu: "5m", memory: "16Mi" }, limits: { cpu: "500m", memory: "64Mi" } } }] } }));
    await k.send("create", pods);
    await until("the start window pods", 30, async () => (await k.items(["get", "pods", "-n", w.namespace, "-l", "window=x"])).every((p) => p.status.phase === "Succeeded"));
    const ms = (await Promise.all(pods.map(async (p) => Number((await k(["logs", "-n", w.namespace, p.metadata.name])).out)))).sort((a, b) => a - b);
    await k.send("delete", pods, ["--wait=false"]);
    note("a new pod can connect out until its policies apply; the start gate waits this out", null, `up to ${ms.at(-1)} ms on a settled node, and longer on one that has just started`);
  }

  // A node that comes back without its host rule. For a second or two its new pod bridge doesn't answer on its link-local address,
  // and a start gate must not take that for a rule. Runs last: the node's other pods are gone after it.
  async function reboot() {
    const note = part();
    await Promise.all(m.workloads.map((w) => k(["scale", "-n", w.namespace, `deployment/${w.deployment}`, "--replicas=1"])));
    await settled(k); // the rule is still there, so they start
    const gates = async () => (await Promise.all(m.workloads.map((w) => k.items(["get", "pods", "-n", w.namespace, "-l", Object.entries(w.labels).map(([a, b]) => `${a}=${b}`).join(",") + `,!${MARK}`])))).flat()
      .map((p) => { const s = p.status.initContainerStatuses?.[0]?.state; return { pod: p, since: s?.running?.startedAt || s?.terminated?.startedAt, open: Boolean(s?.terminated) }; });
    const before = new Map((await gates()).map((g) => [g.pod.metadata.name, g.since]));
    await lab.restart(c, 2);
    let now = [];
    // Held: every gate started anew and said what it waits for. A gate that ended let its pod through.
    const held = await until("the start gates to notice", 60, async () => {
      now = (await gates()).filter((g) => g.since && g.since !== before.get(g.pod.metadata.name));
      if (now.some((g) => g.open)) return "opened";
      const logs = await Promise.all(now.map(async (g) => (await k(["logs", "-n", g.pod.metadata.namespace, g.pod.metadata.name, "-c", "policy-gate"], { allowFail: true })).out));
      return now.length === m.workloads.length && logs.every((l) => /waiting, because its node doesn't have the host rule/.test(l)) && "held";
    }).catch(() => "unclear");
    note("a node that restarts without its host rule starts no workload", held === "held", held === "held" ? `${now.length} of ${m.workloads.length} start gates held` : `${held}: ${now.map((g) => `${g.pod.metadata.name} ${g.open ? "let its pod through" : "waits"}`).join("; ") || "no gate started again"}`);
  }

  // The public side: nothing before the routes stage, three exact hosts after it, nothing again after the shutdown.
  async function edge(evidence) {
    const note = part();
    const host = (w) => `${w}.lab.invalid`, address = s.gateway.status.hostIP;
    const curl = async (list) => {
      const text = (await lab.outside(`${list.map(([id, url, args = ""], i) => `(printf '${i}|%s\\n' "$(curl -sk -m 4 -o /dev/null -w '%{http_code}' --connect-to ::${address}: ${args} '${url}')") &`).join("\n")}\nwait`)).out;
      const codes = new Map(text.trim().split("\n").map((l) => l.split("|")));
      return Object.fromEntries(list.map(([id], i) => [id, codes.get(String(i))]));
    };
    const ws = `--http1.1 -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==' -H 'Sec-WebSocket-Protocol: slash-rc.v1' -H 'Origin: https://${host("app")}'`;
    const list = [["site", `https://${host("site")}/`], ["app", `https://${host("app")}/`], ["relay", `https://${host("relay")}/v1`, `-m 2 ${ws}`],
      ...["/", "/v1/", "/v1/x", "/healthz", "/readyz", "/metrics"].map((p) => [`relay ${p}`, `https://${host("relay")}${p}`]), ["another host", "https://other.lab.invalid/"], ["plain http", `http://${host("site")}/`]];
    const shut = (r) => Object.values(r).every((code) => code === "404");
    // For a moment after the shutdown a gateway may still know a route that leads nowhere, and says 502 to 504.
    const closed = (r) => Object.values(r).every((code) => /^(404|50[234])$/.test(code));
    const off = await curl(list);
    note("with routes off the gateway answers 404 for all three hosts", shut(off), tally(off));

    const cert = path.join(dir, "tls");
    await run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=lab.invalid", "-keyout", `${cert}.key`, "-out", `${cert}.crt`]);
    await Promise.all(s.workloads.map((w) => k(["create", "secret", "tls", "lab-tls", "-n", w.namespace, `--cert=${cert}.crt`, `--key=${cert}.key`])));
    await install(c, "routes", { "routes.enabled": true, "routes.evidence": evidence });
    const expected = (r) => r.site === "200" && r.app === "200" && r.relay === "101" && Object.entries(r).filter(([n]) => !["site", "app", "relay"].includes(n)).every(([, code]) => code === "404");
    let on;
    await until("the routes to work", 20, async () => expected(on = await curl(list))).catch(() => {});
    note("with routes on, exactly three things answer: the page, the app and the relay's /v1", expected(on), tally(on));
    on = undefined;
    await install(c, "routes", { "routes.enabled": true, "routes.evidence": evidence, "routes.kind": "traefik" });
    await until("the IngressRoutes to work", 20, async () => (await k.items(["get", "ingresses", "-A"])).length === 0 && expected(on = await curl(list))).catch(() => {});
    // The app's own security policy is what keeps it from talking to anybody but the relay, so it has to get past the gateway.
    const answer = (await lab.outside(`curl -sk -m 4 -o /dev/null -D - --connect-to ::${address}: https://${host("app")}/`)).out;
    note("the app's security policy reaches the visitor", new RegExp(`^content-security-policy: .*connect-src wss://${host("relay")}/v1;`, "mi").test(answer));

    // One stranger with one connection and plain requests. It may only use up its own share, so that a visitor still gets in.
    const stranger = await lab.secondAddress(), flood = lab.outside(`timeout 7 curl -sk -m 2 --interface ${stranger} --connect-to ::${address}: -o /dev/null -w '%{http_code}\\n' 'https://${host("relay")}/v1?x=[1-20000]'`, { allowFail: true, timeout: 30_000 });
    await sleep(1500);
    let visits = 0;
    for (let i = 0; i < 8; i++, await sleep(400)) visits += (await curl([["relay", `https://${host("relay")}/v1`, `-m 1 ${ws}`]])).relay === "101";
    const answers = {};
    for (const code of (await flood).out.trim().split("\n")) answers[code] = (answers[code] || 0) + 1;
    note("one stranger's flood doesn't keep others from connecting", visits === 8 && answers[429] > 200, `the visitor got in ${visits} of 8 times while the stranger got ${Object.entries(answers).map(([a, n]) => `${n} × ${a}`).join(", ")}`);

    // One WebSocket that says nothing. It has to outlive the gateway's 5 s timeouts, and end with the relay's goodbye when
    // hosted access is switched off. What it receives, in hex: one greeting, then nothing, then a close message with 1001.
    const t = Date.now();
    let ended = 0;
    const held = lab.outside(`curl -skN -m 90 -o - --connect-to ::${address}: ${ws} https://${host("relay")}/v1 | od -An -v -tx1 | tr -d ' \\n'`, { allowFail: true, timeout: 100_000 }).then((r) => { ended = Date.now(); return r.out; });
    await sleep(300);
    const burst = await curl(Array.from({ length: 80 }, (_, i) => [String(i), `https://${host("relay")}/v1`, `-m 2 ${ws}`]));
    note("the same with Traefik's own routes, which also cap new connections", Boolean(on) && expected(on) && Object.values(burst).includes("429") && Object.values(burst).includes("101"), `${on ? tally(on) : "no answer"}; 80 at once on /v1: ${tally(burst)}`);
    await inside; // the rest needs the workloads, and their node as it was
    await nft(c, 2, "dedicated-node.nft");
    const guarded = await curl(list);
    note("the dedicated-node host rule doesn't get in the way of visitors", expected(guarded), tally(guarded));
    // Nor of the checks: on such a node no pod can vouch for a listener, so somebody on another node has to.
    const site = s.workloads.find((w) => w.name === "site").pod;
    const { checks: both } = await suite({ k, m, s, outside, lab: true, only: (x) => x.source.pod === site.metadata.name });
    await unload(c, 2, "dedicated-node.nft");
    const doubt = both.filter((x) => x.status !== "pass");
    note("the checks can still pass on a node with both host rules", both.length > 40 && !doubt.length, `${both.length - doubt.length} of ${both.length} passed${doubt.length ? `; not: ${doubt.slice(0, 3).map((x) => `${x.group}: ${x.to}, ${x.status}`).join("; ")}` : ""}`);
    say("routes checked; switching hosted access off");
    await sleep(Math.max(0, t + 8000 - Date.now()));
    const quiet = Date.now() - t;
    note("a WebSocket with no traffic outlives the gateway's read and idle timeouts", !ended, `5 s timeouts, open for ${((ended ? ended - t : quiet) / 1000).toFixed(1)} s`);
    const before = await run("bash", [path.join(DEPLOY, "disable-hosted.sh"), "--context", "default", "--kubeconfig", c.kubeconfig]);
    const untouched = (await curl([["app", `https://${host("app")}/`]])).app === "200" && !ended;
    const from = Date.now();
    await run("bash", [path.join(DEPLOY, "disable-hosted.sh"), "--context", "default", "--kubeconfig", c.kubeconfig, "--yes"], { timeout: 90_000 });
    const received = (await Promise.race([held, sleep(10_000)])) || "";
    const after = await curl(list.filter(([n]) => n !== "site" && n !== "plain http"));
    const left = (await k.items(["get", "ingresses.networking.k8s.io,ingressroutes.traefik.io", "-A"])).map((r) => r.metadata.name);
    const policies = (await k.items(["get", "networkpolicies", "-A"])).length;
    note("disable-hosted.sh changes nothing until told to", untouched && /Nothing was changed/.test(before.out));
    note("disable-hosted.sh --yes ends open connections and closes the app and the relay", received.endsWith("880203e9") && closed(after) && left.join() === "slash-rc-site" && policies === m.policies.length, `the open WebSocket ${received.endsWith("880203e9") ? "got the relay's goodbye (1001) and" : "got no goodbye and"} ended after ${ended ? ((ended - from) / 1000).toFixed(1) : "?"} s; ${tally(after)}; routes left: ${left.join(", ") || "none"}; policies still in place: ${policies}`);
  }
}
function tally(r) { const n = {}; for (const code of Object.values(r)) n[code] = (n[code] || 0) + 1; return Object.entries(n).map(([code, count]) => `${count} × ${code}`).join(", "); }
