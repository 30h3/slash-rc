// The harness's own rules: when a result counts, and when it must not. The connections themselves are tested by running it.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { evidenceValue, judge, linkLocal, table, verdict } from "../isolation/checks.mjs";
import { get, nodeScript, parse, shellScript, upgrade } from "../isolation/probe.mjs";
import { digests, policyHash, refusal, render } from "../isolation/render.mjs";
import { model, objects, required, survey } from "../isolation/suite.mjs";

test("a refusal counts only when somebody else got an answer there", () => {
  assert.equal(judge({ expect: "refused", got: "refused", control: "answered" }), "pass");
  assert.equal(judge({ expect: "refused", got: "refused", control: "silent" }), "unknown");
  assert.equal(judge({ expect: "refused", got: "refused" }), "unknown", "no control at all");
  assert.equal(judge({ expect: "refused", got: "open", control: "answered" }), "fail");
  assert.equal(judge({ expect: "refused", got: "open", control: "silent" }), "fail");
});
test("a probe that didn't work is unknown, whatever was expected", () => {
  for (const got of ["error", undefined, "", "blocked"]) for (const expect of ["open", "refused"]) assert.equal(judge({ expect, got, control: "answered" }), "unknown");
});
test("an allowed request needs the right answer, not just a connection", () => {
  assert.equal(judge({ expect: "open", want: "101", got: "open", detail: "101 Switching Protocols" }), "pass");
  assert.equal(judge({ expect: "open", want: "101", got: "open", detail: "403 Forbidden" }), "fail");
  assert.equal(judge({ expect: "open", got: "refused" }), "fail");
});
test("a run passes only when every required group was checked and nothing failed or stayed unknown", () => {
  const pass = { group: "a → b", status: "pass" };
  assert.equal(verdict([pass], ["a → b"]).ok, true);
  assert.equal(verdict([pass, { group: "a → b", status: "unknown" }], ["a → b"]).ok, false);
  assert.equal(verdict([pass, { group: "a → c", status: "fail" }], ["a → b"]).ok, false);
  assert.deepEqual(verdict([pass], ["a → b", "a → c"]).missing, ["a → c"]);
  assert.equal(verdict([pass], ["a → b", "a → c"]).ok, false, "a group that wasn't checked");
  assert.equal(verdict([pass, { group: "a → c", status: "skipped" }], ["a → c"]).ok, false, "skipping a required group doesn't count as checking it");
  assert.equal(verdict([], []).ok, false, "nothing at all");
  const rows = table([pass, { ...pass, status: "fail" }], ["a → c"]);
  assert.deepEqual(rows.map((r) => [r.to, r.status]), [["b", "FAIL"], ["c", "UNKNOWN"]]);
});
test("output that breaks off is no result", () => {
  assert.equal(parse("p1|refused|\np2|refused|\n"), null);
  assert.deepEqual(parse("p1|open|200 OK\nend|\n").get("p1"), { got: "open", detail: "200 OK" });
});
test("the evidence value fits the chart, for the policies it was made for", () => {
  const values = "values/staging.yaml", hash = policyHash(render(values));
  const set = { ...digests, stage: "routes", "routes.enabled": true, "routes.evidence": evidenceValue("pass", new Date(), hash, "0123456789abcdef".repeat(4)) };
  assert.equal(refusal(values, set), "");
  assert.match(refusal(values, { ...set, "routes.evidence": evidenceValue("pass", new Date(), "0".repeat(16), "0".repeat(64)) }), /made for other policies/);
  assert.match(refusal(values, { ...set, "routes.evidence": evidenceValue("lab", new Date(), hash, "0".repeat(64)) }), /isn't a value from an isolation run/);
});
test("the pod bridge's link-local address follows from its hardware address", () => {
  assert.equal(linkLocal("02:00:5e:10:00:ff"), "fe80::0:5eff:fe10:ff");
  assert.equal(linkLocal("nonsense"), undefined);
});
test("both probe scripts run, and tell an answer from silence", async (t) => {
  const net = await import("node:net");
  const server = net.createServer((s) => s.on("error", () => {}).end("HTTP/1.1 200 OK\r\n\r\n")).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const { port } = server.address();
  const closed = await new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const list = [{ id: "a", kind: "tcp", host: "127.0.0.1", port }, { id: "b", kind: "tcp", host: "127.0.0.1", port: closed }];
  const { spawn } = await import("node:child_process");
  const out = async (cmd, args, input) => { const c = spawn(cmd, args); let text = ""; c.stdout.on("data", (d) => { text += d; }); c.stdin.end(input); await new Promise((r) => c.on("close", r)); return parse(text); };
  const viaNode = await out(process.execPath, ["-e", nodeScript(list)], "");
  assert.deepEqual([viaNode.get("a").got, viaNode.get("b").got], ["open", "refused"]);
  assert.equal(spawnSync("sh", ["-n"], { input: shellScript([...list, { id: "c", kind: "http", host: "h", port: 1, request: upgrade("relay.example.invalid", "https://app.example.invalid") }, { id: "d", kind: "dns", host: "h", port: 53 }, { id: "e", kind: "http", host: "h", port: 1, request: get("x", "/") }]) }).status, 0);
});

// A small pretend cluster, to see what would be created where.
const m = model(render("values/staging.yaml", { ...digests, stage: "workloads", "scheduling.nodeSelector.pool": "public" }));
const ready = [{ type: "Ready", status: "True" }];
const node = (name, labels = {}, taints) => ({ metadata: { name, labels }, spec: { taints }, status: { conditions: ready, addresses: [{ type: "InternalIP", address: "192.0.2.1" }], nodeInfo: { kubeletVersion: "v1", architecture: "arm64", containerRuntimeVersion: "x" } } });
const pod = (name, namespace, labels, nodeName, more = {}) => ({ metadata: { name, namespace, labels }, spec: { nodeName, containers: [{ name: "x" }], ...more }, status: { phase: "Running", conditions: ready, podIPs: [{ ip: "192.0.2.9" }] } });
const pretend = (over = {}) => {
  const data = {
    nodes: [node("control"), node("public-1", { pool: "public" }), node("public-2", { pool: "public" }), node("reserved", { pool: "public" }, [{ key: "k", value: "v", effect: "NoSchedule" }])],
    namespaces: [{ metadata: { name: "ingress" } }], gateways: [pod("gw", "ingress", m.gateway.pod, "control")], dns: [pod("dns", "kube-system", { "k8s-app": "kube-dns" }, "control")], services: [], ...over,
  };
  const k = async () => ({ ok: true });
  k.items = async ([, kind, ...rest]) => kind === "pods" ? (rest.includes("ingress") ? data.gateways : rest.includes("kube-system") ? data.dns : m.workloads.filter((w) => rest.includes(w.namespace)).map((w) => pod(w.deployment, w.namespace, w.labels, "public-1")))
    : kind === "endpointslices" ? [] : data[kind];
  k.json = async () => ({ spec: { clusterIPs: ["192.0.2.10"] } });
  return k;
};
test("the checks cover every node the workloads may run on, and one more", async () => {
  const s = await survey(pretend(), m);
  assert.deepEqual(s.places.map((p) => p.name), ["public-1", "public-2", "control"], "not the node whose taint they don't tolerate");
  assert.deepEqual(s.places.map((p) => p.runs), [true, true, false], "the last one is only there to come from: it needs no host rule");
  const many = Array.from({ length: 9 }, (_, i) => node(`n${i}`, { pool: "public" }));
  await assert.rejects(survey(pretend({ nodes: many }), m), /Pin them with scheduling\.nodeSelector/);
});
test("on somebody's cluster nothing is created that could join the gateway or a service", async () => {
  const s = await survey(pretend(), m), list = objects(m, s, { image: "x" });
  const pods = list.filter((o) => o.kind === "Pod");
  for (const p of pods.filter((x) => x.metadata.namespace === "ingress")) for (const [k, v] of Object.entries(m.gateway.pod)) assert.notEqual(p.metadata.labels[k], v);
  for (const p of pods) {
    const listener = p.metadata.labels["slash-rc/isolation-role"] === "listener";
    assert.equal(Boolean(p.spec.readinessGates), !listener, `${p.metadata.name} would receive traffic`);
    assert.deepEqual([p.spec.automountServiceAccountToken, p.spec.securityContext.runAsNonRoot, p.spec.containers[0].securityContext.capabilities.drop], [false, true, ["ALL"]]);
    assert.equal(p.spec.hostNetwork, undefined);
    const w = m.workloads.find((x) => x.namespace === p.metadata.namespace);
    assert.deepEqual(p.spec.securityContext.sysctls, w?.sysctls, `${p.metadata.name} may ping only if the pods it stands in for may`);
    assert.equal(p.spec.containers[0].args[0], "serve-hostname", "it says its name and offers nothing to whoever connects");
  }
  assert.deepEqual([...new Set(list.map((o) => o.kind))].sort(), ["Namespace", "Pod", "Service"]);
  assert.deepEqual(list.filter((o) => o.kind === "Service").map((o) => o.spec.type), ["ClusterIP"], "no port is opened on the nodes");
});
test("a gateway on its node's network is turned down, because no policy can single it out", async () => {
  await assert.rejects(survey(pretend({ gateways: [pod("gw", "ingress", m.gateway.pod, "control", { hostNetwork: true })] }), m), /node's network/);
  await assert.rejects(survey(pretend({ gateways: [] }), m), /no running pod carries the gateway's labels/);
});
test("gateway labels that fit another app as well stop the run, because that app could reach the workloads", async () => {
  const of = (kind, name, hash) => (p) => ({ ...p, metadata: { ...p.metadata, name: `${name}-${p.metadata.name}`, labels: { ...p.metadata.labels, ...(hash ? { "pod-template-hash": hash } : {}) }, ownerReferences: [{ kind, name, controller: true }] } });
  const gw = (name = "x") => pod(name, "ingress", m.gateway.pod, "control"), survives = (gateways) => survey(pretend({ gateways }), m);
  const finished = { ...of("Job", "install")(gw("1")), status: { phase: "Succeeded" } };
  await survives([of("ReplicaSet", "traefik-aaa", "aaa")(gw("1")), of("ReplicaSet", "traefik-bbb", "bbb")(gw("2")), finished]); // two copies in the middle of an update, and a job that is over
  await survives([of("DaemonSet", "traefik")(gw("1")), of("DaemonSet", "traefik")(gw("2"))]);
  await assert.rejects(survives([of("ReplicaSet", "traefik-aaa", "aaa")(gw("1")), of("ReplicaSet", "shop-ccc", "ccc")(gw("2"))]), /fit more than one app: ingress\/traefik, ingress\/shop\./);
  await assert.rejects(survives([of("DaemonSet", "traefik")(gw("1")), gw("by-hand")]), /ingress\/traefik, ingress\/by-hand/);
  const waiting = { ...of("ReplicaSet", "shop-ccc", "ccc")(gw("3")), status: { phase: "Pending" } };
  await assert.rejects(survives([of("DaemonSet", "traefik")(gw("1")), waiting]), /ingress\/shop/, "one that hasn't started yet");
});
test("without a DNS pod to ask, the checks don't start", async () => {
  await assert.rejects(survey(pretend({ dns: [] }), m), /nothing could show that DNS is refused/);
});
test("a complete run has to cover each of the brief's targets for each workload", async () => {
  const groups = required(m, await survey(pretend(), m));
  for (const w of ["site", "app", "relay"]) for (const to of ["the other workloads", "its own namespace", "other apps", "DNS", "the Kubernetes API", "its own node", "another node", "the LAN", "the internet", "IPv6 link-local"]) assert.ok(groups.includes(`${w} → ${to}`), `${w} → ${to}`);
});
