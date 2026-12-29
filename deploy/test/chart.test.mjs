// Checks on the rendered chart. No cluster and no network: helm template, then rules about what may appear.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse, parseAllDocuments } from "yaml";
import { Admission } from "../../relay/src/admission.mjs";
import { LIMITS, readConfig } from "../../relay/src/config.mjs";
import { DEPLOY, DIGEST, digests, kinds, ofKind, policyHash, refusal, render } from "../isolation/render.mjs";
import { permits } from "./netpol.mjs";

const STAGING = "values/staging.yaml", HOSTED = "values/hosted.example.yaml", LAB = "values/lab.yaml";
const workloads = { stage: "workloads", ...digests };
const evidence = (values, set) => `pass-20260101-${policyHash(render(values, { ...set, stage: "policy", "routes.enabled": false }))}-0123456789ab`;
const hosted = { ...digests, "relay.invitePublicKey": "A".repeat(43) };
hosted["routes.evidence"] = evidence(HOSTED, hosted);

// Every way the chart is meant to be used, rendered once.
const renders = {
  "staging, policy": render(STAGING),
  "staging, workloads": render(STAGING, workloads),
  "hosted, ingress": render(HOSTED, hosted),
  "hosted, traefik": render(HOSTED, { ...hosted, "routes.kind": "traefik" }),
  "hosted, traefik that keeps addresses": render(HOSTED, { ...hosted, "routes.kind": "traefik", "relay.trustedProxies[0]": "10.42.0.0/16" }),
  "hosted, tunnel": render(HOSTED, { ...hosted, "routes.kind": "none" }),
  "hosted, no public page": render(HOSTED, { ...hosted, "site.enabled": false, "routes.evidence": evidence(HOSTED, { ...hosted, "site.enabled": false }) }),
  "lab, workloads": render(LAB, { stage: "workloads" }),
};
const each = (name, fn) => test(name, async (t) => { for (const [label, objects] of Object.entries(renders)) await t.test(label, () => fn(objects, label)); });
const podSpecs = (objects) => ofKind(objects, "Deployment").map((d) => ({ d, spec: d.spec.template.spec, labels: d.spec.template.metadata.labels }));
const NO_PINGS = [{ name: "net.ipv4.ping_group_range", value: "1 0" }]; // an empty range: no group may open a ping socket
const containers = (spec) => [...(spec.initContainers || []), ...spec.containers];
const relayEnv = (objects) => Object.fromEntries(podSpecs(objects).find(({ d }) => d.metadata.name === "slash-rc-relay").spec.containers[0].env.map((e) => [e.name, e.value]));

test("the chart passes Helm's strict lint with every example", () => {
  for (const [file, set] of [[STAGING, {}], [HOSTED, hosted], [LAB, {}]])
    execFileSync("helm", ["lint", "--strict", "--quiet", "chart", "-f", file, ...Object.entries(set).flatMap(([k, v]) => ["--set-string", `${k}=${v}`])], { cwd: DEPLOY });
});

test("each stage adds to the one before it, and nothing else", () => {
  assert.deepEqual(kinds(renders["staging, policy"]), { Namespace: 3, ResourceQuota: 3, NetworkPolicy: 6 });
  assert.deepEqual(kinds(renders["staging, workloads"]), { Namespace: 3, ResourceQuota: 3, NetworkPolicy: 6, Service: 3, Deployment: 3, ConfigMap: 1 });
  assert.deepEqual(kinds(renders["hosted, ingress"]), { Namespace: 3, ResourceQuota: 3, NetworkPolicy: 6, Service: 3, Deployment: 3, ConfigMap: 1, Ingress: 3 });
  assert.deepEqual(kinds(renders["hosted, traefik"]), { Namespace: 3, ResourceQuota: 3, NetworkPolicy: 6, Service: 3, Deployment: 3, ConfigMap: 1, IngressRoute: 3, Middleware: 6 });
  assert.deepEqual(kinds(renders["hosted, tunnel"]), kinds(renders["staging, workloads"]), "a tunnel needs no route objects");
});

each("namespaces are separate and enforce the Restricted Pod Security standard", (objects) => {
  const names = ofKind(objects, "Namespace").map((n) => n.metadata.name);
  assert.equal(new Set(names).size, names.length);
  for (const n of ofKind(objects, "Namespace")) assert.equal(n.metadata.labels["pod-security.kubernetes.io/enforce"], "restricted");
  for (const o of objects) if (o.kind !== "Namespace") assert.ok(names.includes(o.metadata.namespace), `${o.kind} ${o.metadata.name} is outside the workload namespaces`);
  for (const q of ofKind(objects, "ResourceQuota")) {
    assert.equal(q.spec.hard["services.nodeports"], "0");
    assert.equal(q.spec.hard["services.loadbalancers"], "0");
  }
});

each("every namespace denies everything, and the only allow rules are narrow", (objects) => {
  const policies = ofKind(objects, "NetworkPolicy");
  for (const { metadata: { name } } of ofKind(objects, "Namespace")) {
    const deny = policies.filter((p) => p.metadata.namespace === name && p.metadata.name === "default-deny");
    assert.equal(deny.length, 1);
    assert.deepEqual(deny[0].spec, { podSelector: {}, policyTypes: ["Ingress", "Egress"] });
  }
  for (const p of policies.filter((x) => x.metadata.name !== "default-deny")) {
    assert.deepEqual(p.spec.policyTypes, ["Ingress"]);
    assert.equal(p.spec.egress, undefined, "nothing may open a connection, not even to DNS");
    assert.ok(Object.keys(p.spec.podSelector.matchLabels).length);
    assert.equal(p.spec.ingress.length, 1);
    const { from, ports } = p.spec.ingress[0];
    assert.equal(from.length, 1, "one peer");
    assert.deepEqual(Object.keys(from[0]).sort(), ["namespaceSelector", "podSelector"], "both selectors in that one peer");
    assert.ok(Object.keys(from[0].namespaceSelector.matchLabels).length && Object.keys(from[0].podSelector.matchLabels).length);
    assert.deepEqual(ports, [{ protocol: "TCP", port: p.metadata.name === "from-scraper" ? 9090 : 8080 }]);
  }
});

each("only the gateway reaches the workloads, and they reach nothing", (objects, label) => {
  const policies = ofKind(objects, "NetworkPolicy");
  const peer = policies.find((p) => p.metadata.name === "from-gateway").spec.ingress[0].from[0];
  const scrape = policies.find((p) => p.metadata.name === "from-scraper")?.spec.ingress[0].from[0];
  const at = (namespace, labels, namespaceLabels = { "kubernetes.io/metadata.name": namespace }) => ({ namespace, labels, namespaceLabels });
  const names = ofKind(objects, "Namespace").map((n) => n.metadata.name);
  const own = names.map((ns) => at(ns, policies.find((p) => p.metadata.namespace === ns && p.metadata.name === "from-gateway").spec.podSelector.matchLabels));
  const gateway = at("gateway", peer.podSelector.matchLabels, peer.namespaceSelector.matchLabels);
  const others = {
    ...Object.fromEntries(own.map((w) => [w.namespace, w])),
    "a neighbour in the same namespace": at(names[0], { app: "neighbour" }),
    "another pod in the gateway's namespace": at("gateway", { app: "other" }, peer.namespaceSelector.matchLabels),
    "the gateway's labels in another namespace": at("elsewhere", peer.podSelector.matchLabels),
    "any other app": at("elsewhere", { app: "x" }),
  };
  const outside = { "the internet or the LAN": { outside: true }, "cluster DNS": at("kube-system", { "k8s-app": "kube-dns" }), "any other app": others["any other app"], gateway };
  for (const w of own) {
    assert.ok(permits(policies, gateway, w, 8080), `gateway → ${w.namespace}`);
    for (const port of [80, 443, 8081, 9090, 53]) assert.ok(!permits(policies, gateway, w, port), `gateway → ${w.namespace}:${port}`);
    assert.ok(!permits(policies, gateway, w, 8080, "UDP"));
    for (const [name, from] of Object.entries(others)) for (const port of [8080, 8081, 9090]) assert.ok(!permits(policies, from, w, port), `${name} → ${w.namespace}:${port}`);
    for (const [name, to] of Object.entries(outside)) for (const [port, protocol] of [[53, "UDP"], [53, "TCP"], [80, "TCP"], [443, "TCP"], [6443, "TCP"], [10250, "TCP"]])
      assert.ok(!permits(policies, w, to, port, protocol), `${w.namespace} → ${name}:${port}/${protocol}`);
  }
  assert.equal(Boolean(scrape), label.startsWith("lab"), "the metrics scraper is off unless asked for");
  if (scrape) {
    const scraper = at("monitoring", scrape.podSelector.matchLabels, scrape.namespaceSelector.matchLabels);
    for (const w of own) {
      assert.equal(permits(policies, scraper, w, 9090), w.namespace.endsWith("relay"));
      assert.ok(!permits(policies, scraper, w, 8080));
    }
  }
});

test("the evaluator itself notices rules that are too wide", () => {
  const policy = (from) => [{ metadata: { namespace: "a" }, spec: { podSelector: {}, policyTypes: ["Ingress"], ingress: [{ from, ports: [{ port: 8080 }] }] } }];
  const to = { namespace: "a", labels: {}, namespaceLabels: {} };
  const wrongPod = { namespace: "gw", labels: { app: "other" }, namespaceLabels: { name: "gw" } };
  const ns = { namespaceSelector: { matchLabels: { name: "gw" } } }, pod = { podSelector: { matchLabels: { app: "gw" } } };
  assert.ok(!permits(policy([{ ...ns, ...pod }]), wrongPod, to, 8080));
  assert.ok(permits(policy([ns, pod]), wrongPod, to, 8080), "two peers instead of one let the whole namespace in");
  assert.ok(permits([], wrongPod, to, 8080), "no policy at all means open");
});

each("services stay inside the cluster and name only the public port", (objects) => {
  for (const s of ofKind(objects, "Service")) {
    assert.equal(s.spec.type, "ClusterIP");
    assert.deepEqual(Object.keys(s.spec).sort(), ["ports", "selector", "type"]);
    assert.equal(s.spec.ports.length, 1);
    assert.deepEqual([s.spec.ports[0].port, s.spec.ports[0].targetPort, s.spec.ports[0].nodePort], [80, 8080, undefined]);
  }
});

each("pods hold no privileges, no token and no way to the node", (objects) => {
  const forbidden = ["ServiceAccount", "Role", "RoleBinding", "ClusterRole", "ClusterRoleBinding", "DaemonSet", "CustomResourceDefinition", "Secret", "ValidatingWebhookConfiguration", "MutatingWebhookConfiguration", "Job"];
  assert.deepEqual(ofKind(objects, ...forbidden), []);
  for (const { d, spec } of podSpecs(objects)) {
    for (const k of ["hostNetwork", "hostPID", "hostIPC", "serviceAccountName", "shareProcessNamespace"]) assert.equal(spec[k], undefined, k);
    assert.equal(spec.automountServiceAccountToken, false);
    assert.equal(spec.enableServiceLinks, false);
    assert.deepEqual([spec.dnsPolicy, spec.dnsConfig], ["None", { nameservers: ["127.0.0.1"] }]);
    assert.equal(spec.securityContext.runAsNonRoot, true);
    assert.ok(spec.securityContext.runAsUser > 0);
    assert.equal(spec.securityContext.seccompProfile.type, "RuntimeDefault");
    assert.deepEqual(spec.securityContext.sysctls, NO_PINGS, "k3s lets pings out whatever the policies say");
    for (const v of spec.volumes) assert.ok(v.emptyDir?.sizeLimit || v.configMap, `volume ${v.name}`);
    for (const c of containers(spec)) {
      assert.deepEqual(c.securityContext, { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, runAsNonRoot: true, capabilities: { drop: ["ALL"] }, seccompProfile: { type: "RuntimeDefault" } });
      for (const side of ["requests", "limits"]) for (const r of ["cpu", "memory", "ephemeral-storage"]) assert.ok(c.resources[side][r], `${d.metadata.name} ${c.name} ${side}.${r}`);
      for (const p of c.ports || []) assert.equal(p.hostPort, undefined);
    }
    assert.equal(spec.initContainers[0].name, "policy-gate", "waits until its own connections are blocked");
    assert.equal(spec.initContainers[0].env.find((e) => e.name === "GATE_HOST_RULE").value, "true", "and until its node says that it has the host rule");
    for (const probe of ["readinessProbe", "livenessProbe"]) assert.ok(spec.containers[0][probe].httpGet);
    assert.ok(spec.containers[0].lifecycle.preStop.sleep.seconds < spec.terminationGracePeriodSeconds);
  }
});

test("images are named by digest everywhere but in the test cluster", () => {
  for (const [label, objects] of Object.entries(renders)) for (const { spec } of podSpecs(objects)) for (const c of containers(spec))
    assert.match(c.image, label.startsWith("lab") ? /^docker\.io\/library\/slashrc-lab-[a-z]+:lab$/ : new RegExp(`^registry\\.example\\.invalid/slash-rc-[a-z]+@${DIGEST}$`));
});

test("the relay runs once, stops before its replacement starts, and has time to say goodbye", () => {
  const relay = ofKind(renders["hosted, ingress"], "Deployment").find((d) => d.metadata.name === "slash-rc-relay");
  assert.equal(relay.spec.replicas, 1);
  assert.deepEqual(relay.spec.strategy, { type: "Recreate" });
  const env = relayEnv(renders["hosted, ingress"]);
  assert.ok(relay.spec.template.spec.terminationGracePeriodSeconds > Number(env.DRAIN_SECONDS) + 3);
  assert.deepEqual([env.PORT, env.ADMIN_PORT, env.RELAY_HOST, env.APP_ORIGIN], ["8080", "9090", "relay.example.invalid", "https://app.example.invalid"]);
  assert.match(refusal(STAGING, { ...workloads, "relay.replicas": 2 }), /replicas/, "the number isn't a setting");
});

test("nobody is admitted unless the values say so, and the file is where the relay re-reads it", () => {
  const admission = (o) => JSON.parse(ofKind(o, "ConfigMap")[0].data["admission.json"]);
  const { site, app, relay, ...values } = parse(fs.readFileSync(path.join(DEPLOY, STAGING), "utf8")), silent = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-test-")), "values.json");
  fs.writeFileSync(silent, JSON.stringify({ ...values, site, app, relay: { image: relay.image, host: relay.host } }));
  assert.equal(admission(render(silent, workloads)).mode, "closed", "values that say nothing about it");
  fs.rmSync(path.dirname(silent), { recursive: true });
  assert.deepEqual(admission(renders["staging, workloads"]), { denyInvites: [], maxRooms: 2, mode: "closed" });
  assert.deepEqual(admission(render(STAGING, { ...workloads, "relay.admission.mode": "invite", "relay.invitePublicKey": "A".repeat(43), "relay.admission.denyInvites[0]": "abc" })), { denyInvites: ["abc"], maxRooms: 2, mode: "invite" });
  const spec = podSpecs(renders["staging, workloads"]).find(({ d }) => d.metadata.name === "slash-rc-relay").spec;
  const mount = spec.containers[0].volumeMounts.find((m) => m.name === "admission");
  assert.deepEqual([mount.mountPath, mount.subPath], ["/etc/slash-rc", undefined], "a subPath mount would never update");
});

test("the relay accepts the settings the chart gives it", () => {
  const source = { staging: STAGING, hosted: HOSTED, lab: LAB };
  for (const [label, objects] of Object.entries(renders).filter(([, o]) => ofKind(o, "Deployment").length)) {
    const config = readConfig(relayEnv(objects)), { site, app, relay } = parse(fs.readFileSync(path.join(DEPLOY, source[label.split(",")[0]]), "utf8"));
    assert.deepEqual([config.port, config.adminPort, config.bind, config.drainMs], [8080, 9090, "0.0.0.0", 25_000]);
    assert.deepEqual([config.origin, config.host], [`https://${app.host}`, relay.host]);
    for (const w of [site, app, relay]) assert.ok(w.host.split(".").length <= 3, `${w.host}: Cloudflare's free certificate covers one level below a domain`);
  }
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "slash-rc-test-")), "admission.json");
  const three = ["A", "E", "I"].map((x) => x.repeat(43));
  for (const mode of ["off", "closed", "invite", "open"]) {
    const objects = render(STAGING, { ...workloads, "relay.admission.mode": mode, "relay.invitePublicKey": three.join("\\,"), "relay.admission.denyInvites[0]": "abc" });
    fs.writeFileSync(file, ofKind(objects, "ConfigMap")[0].data["admission.json"]);
    const admission = new Admission({ file, inviteKey: relayEnv(objects).INVITE_PUBLIC_KEY });
    admission.close();
    assert.deepEqual([admission.mode, admission.maxRooms, [...admission.denied], admission.keys.length], [mode, 2, ["abc"], 3]);
  }
  fs.rmSync(path.dirname(file), { recursive: true });
  assert.match(refusal(STAGING, { ...workloads, "relay.admission.mode": "everyone" }), /mode/);
});

test("limits per address only where the relay can tell addresses apart", () => {
  const limits = (set) => { const { limits: l, proxies } = readConfig(relayEnv(render(STAGING, { ...workloads, ...set }))); return [l.CONNECTIONS_PER_ADDRESS, l.NEW_PER_ADDRESS_PER_MIN, l.COMPUTERS_PER_NETWORK, proxies.size]; };
  const proxy = { "relay.trustedProxies[0]": "10.42.0.0/16" };
  assert.deepEqual(limits({}), [0, 0, 0, 0], "every client looks like the gateway, so a limit would hit them all together");
  assert.deepEqual(limits(proxy), [LIMITS.CONNECTIONS_PER_ADDRESS, LIMITS.NEW_PER_ADDRESS_PER_MIN, LIMITS.COMPUTERS_PER_NETWORK, 1]);
  assert.deepEqual(limits({ ...proxy, "relay.limits.LIMIT_CONNECTIONS_PER_ADDRESS": "7" }), [7, LIMITS.NEW_PER_ADDRESS_PER_MIN, LIMITS.COMPUTERS_PER_NETWORK, 1]);
  assert.deepEqual(limits({ "relay.limits.LIMIT_CONNECTIONS_PER_ADDRESS": "300" }), [300, 0, 0, 0], "a limit set by hand counts");
});

test("the example tunnel reaches the three workloads, DNS and Cloudflare, and nothing else", () => {
  const objects = parseAllDocuments(fs.readFileSync(path.join(DEPLOY, "tunnel.example.yaml"), "utf8")).map((d) => { assert.deepEqual(d.errors, []); return d.toJS(); });
  const tunnel = { namespace: "slash-rc-tunnel", namespaceLabels: { "kubernetes.io/metadata.name": "slash-rc-tunnel" }, labels: { "app.kubernetes.io/name": "cloudflared" } };
  const chart = render(STAGING, { ...workloads, "gateway.namespaceLabels.kubernetes\\.io/metadata\\.name": "slash-rc-tunnel", "gateway.podLabels.app\\.kubernetes\\.io/name": "cloudflared" });
  const policies = [...ofKind(objects, "NetworkPolicy"), ...ofKind(chart, "NetworkPolicy")];
  const pod = (namespace, labels) => ({ namespace, labels, namespaceLabels: { "kubernetes.io/metadata.name": namespace } });
  const [{ d, spec }] = podSpecs(objects);
  assert.deepEqual([d.metadata.namespace, d.spec.template.metadata.labels], ["slash-rc-tunnel", tunnel.labels]);
  for (const w of ["site", "app", "relay"]) {
    const to = pod(`slash-rc-${w}`, { "app.kubernetes.io/name": `slash-rc-${w}`, "app.kubernetes.io/part-of": "slash-rc-cloud" });
    assert.ok(permits(policies, tunnel, to, 8080), w);
    for (const port of [80, 8081, 9090]) assert.ok(!permits(policies, tunnel, to, port), `${w}:${port}`);
    assert.ok(!permits(policies, to, tunnel, 2000), `${w} → the tunnel`);
  }
  const dns = pod("kube-system", { "k8s-app": "kube-dns" }), cloudflare = { outside: true, ip: "198.41.192.167" };
  assert.ok(permits(policies, tunnel, dns, 53, "UDP") && permits(policies, tunnel, cloudflare, 7844, "UDP") && permits(policies, tunnel, cloudflare, 7844));
  for (const [to, ports] of [[dns, [443, 9153]], [cloudflare, [80, 443]], [{ outside: true, ip: "192.0.2.10" }, [80, 443, 7844]], [pod("elsewhere", { app: "x" }), [80, 8080, 53]], [pod("kube-system", { app: "x" }), [53, 8080]]])
    for (const port of ports) for (const protocol of ["TCP", "UDP"]) assert.ok(!permits(policies, tunnel, to, port, protocol), `${JSON.stringify(to)}:${port}/${protocol}`);
  assert.equal(spec.automountServiceAccountToken, false);
  assert.equal(spec.hostNetwork, undefined, "a policy can't single out a pod on the node's own network");
  assert.deepEqual(spec.securityContext.sysctls, NO_PINGS);
  assert.deepEqual(ofKind(objects, "Service"), []);
});

test("the example gateway sees and reaches the three workloads, and nothing else of the cluster or the LAN", () => {
  const values = parse(fs.readFileSync(path.join(DEPLOY, "gateway.example.yaml"), "utf8").replaceAll("YOUR-SERVER-ADDRESS", "192.0.2.1"));
  const gateway = { namespace: "slash-rc-gateway", namespaceLabels: { "kubernetes.io/metadata.name": "slash-rc-gateway" }, labels: { "app.kubernetes.io/name": "traefik" } };
  const chart = render(STAGING, { ...workloads, "gateway.namespaceLabels.kubernetes\\.io/metadata\\.name": "slash-rc-gateway" });
  assert.deepEqual(values.providers, { kubernetesCRD: { enabled: true, namespaces: ofKind(chart, "Namespace").map((n) => n.metadata.name) }, kubernetesIngress: { enabled: false } });
  assert.deepEqual([values.rbac.namespaced, values.ports.web.expose.default, values.api.dashboard], [true, false, false]);
  assert.deepEqual([values.podSecurityContext.sysctls, values.service.spec.externalTrafficPolicy], [NO_PINGS, "Local"], "and it keeps visitors' addresses");
  const policies = [...values.extraObjects, ...ofKind(chart, "NetworkPolicy")];
  const pod = (namespace, labels) => ({ namespace, labels, namespaceLabels: { "kubernetes.io/metadata.name": namespace } });
  const api = { outside: true, ip: "192.0.2.1" }, visitor = { outside: true, ip: "203.0.113.5" };
  for (const w of ["site", "app", "relay"]) {
    const to = pod(`slash-rc-${w}`, { "app.kubernetes.io/name": `slash-rc-${w}`, "app.kubernetes.io/part-of": "slash-rc-cloud" });
    assert.ok(permits(policies, gateway, to, 8080), w);
    for (const port of [80, 8081, 9090]) assert.ok(!permits(policies, gateway, to, port), `${w}:${port}`);
  }
  assert.ok(permits(policies, gateway, api, 6443) && permits(policies, visitor, gateway, 8443));
  for (const port of [8000, 8080, 9100]) assert.ok(!permits(policies, visitor, gateway, port), `in, ${port}`);
  for (const [to, ports] of [[api, [22, 443, 10250]], [{ outside: true, ip: "192.0.2.10" }, [80, 443, 6443]], [visitor, [443]], [pod("elsewhere", { app: "x" }), [80, 8080]], [pod("kube-system", { "k8s-app": "kube-dns" }), [53]]])
    for (const port of ports) for (const protocol of ["TCP", "UDP"]) assert.ok(!permits(policies, gateway, to, port, protocol), `${JSON.stringify(to)}:${port}/${protocol}`);
});

test("routes name exact hosts over HTTPS, and one path on the relay", () => {
  const hosts = ["example.invalid", "app.example.invalid", "relay.example.invalid"];
  const ingresses = ofKind(renders["hosted, ingress"], "Ingress");
  assert.deepEqual(ingresses.map((i) => i.spec.rules.map((r) => r.host)).flat(), hosts);
  for (const i of ingresses) {
    assert.equal(i.spec.defaultBackend, undefined);
    assert.deepEqual(i.spec.tls.map((t) => t.hosts).flat(), i.spec.rules.map((r) => r.host));
    assert.ok(i.spec.tls[0].secretName);
    assert.equal(i.metadata.annotations["traefik.ingress.kubernetes.io/router.entrypoints"], "websecure");
    assert.equal(i.spec.rules[0].http.paths.length, 1);
    const { path: p, pathType, backend } = i.spec.rules[0].http.paths[0];
    assert.deepEqual([p, pathType], i.metadata.name === "slash-rc-relay" ? ["/v1", "Exact"] : ["/", "Prefix"]);
    assert.deepEqual(backend.service, { name: i.metadata.name, port: { number: 80 } });
  }
  const routes = ofKind(renders["hosted, traefik"], "IngressRoute");
  assert.deepEqual(routes.map((r) => r.spec.routes.map((x) => x.match)).flat(), ["Host(`example.invalid`)", "Host(`app.example.invalid`)", "Host(`relay.example.invalid`) && Path(`/v1`)"]);
  for (const r of routes) {
    assert.deepEqual(r.spec.entryPoints, ["websecure"]);
    assert.ok(r.spec.tls.secretName);
    assert.deepEqual(r.spec.routes[0].middlewares.map((m) => m.name), ["rate", "in-flight"]);
  }
});

test("where the gateway knows visitors' addresses, each has a share of its own and is stopped before it uses up everybody's", () => {
  const objects = renders["hosted, traefik that keeps addresses"], middlewares = ofKind(objects, "Middleware");
  const at = (namespace, name) => middlewares.find((m) => m.metadata.namespace === namespace && m.metadata.name === name).spec;
  for (const r of ofKind(objects, "IngressRoute")) {
    const ns = r.metadata.namespace, names = r.spec.routes[0].middlewares.map((m) => m.name);
    assert.deepEqual(names, ["address-rate", "address-in-flight", "rate", "in-flight"]);
    const [mine, open, all, allOpen] = [at(ns, names[0]).rateLimit, at(ns, names[1]).inFlightReq, at(ns, names[2]).rateLimit, at(ns, names[3]).inFlightReq];
    for (const each of [mine, open]) assert.deepEqual(each.sourceCriterion, { ipStrategy: { ipv6Subnet: 64 } }, "Traefik counts open requests per host unless told otherwise");
    for (const every of [all, allOpen]) assert.deepEqual(every.sourceCriterion, { requestHost: true });
    assert.ok(mine.average < all.average && mine.burst < all.burst && open.amount < allOpen.amount, ns);
  }
  const [mine, open, allOpen] = [at("slash-rc-relay", "address-rate").rateLimit, at("slash-rc-relay", "address-in-flight").inFlightReq, at("slash-rc-relay", "in-flight").inFlightReq];
  assert.deepEqual([mine.average * 60, open.amount, allOpen.amount], [LIMITS.NEW_PER_ADDRESS_PER_MIN, LIMITS.CONNECTIONS_PER_ADDRESS, LIMITS.CONNECTIONS], "the relay's own limits, a step earlier");
  assert.equal(ofKind(renders["hosted, traefik"], "Middleware").length, 6, "without addresses everybody would look like one visitor, so nothing counts them");
});

test("the chart refuses what isn't safe", async (t) => {
  const hash = policyHash(renders["hosted, ingress"]);
  const cases = {
    "an image without a digest": [STAGING, { stage: "workloads" }, /site\.image\.digest is required/],
    "a tag instead of a digest": [STAGING, { stage: "workloads", ...digests, "app.image.digest": "", "app.image.tag": "latest" }, /app\.image\.digest is required/],
    "a gateway without pod labels": ["values/staging.yaml", { "gateway.podLabels": null }, /gateway/],
    "no values at all": [[], {}, /gateway\.namespaceLabels and gateway\.podLabels are both required/],
    "two workloads in one namespace": [STAGING, { "app.namespace": "slash-rc-site" }, /used twice/],
    "a system namespace": [STAGING, { "app.namespace": "kube-system" }, /can't be used/],
    "a scraper without labels": [STAGING, { "relay.metrics.scraper.enabled": true }, /scraper needs both/],
    "invite mode without a key": [STAGING, { ...workloads, "relay.admission.mode": "invite" }, /invitePublicKey is required/],
    "more keys than the relay takes": [STAGING, { ...workloads, "relay.invitePublicKey": Array(4).fill("A".repeat(43)).join("\\,") }, /invitePublicKey/],
    "a key that is cut short": [STAGING, { ...workloads, "relay.invitePublicKey": `${"A".repeat(43)}\\,${"A".repeat(42)}` }, /invitePublicKey/],
    "routes without the stage": [STAGING, { ...workloads, "routes.enabled": true }, /stage isn't routes/],
    "the stage without routes": [STAGING, { ...workloads, stage: "routes" }, /routes\.enabled is false/],
    "routes without evidence": [HOSTED, { ...hosted, "routes.evidence": "" }, /routes\.evidence is required/],
    "evidence that was made up": [HOSTED, { ...hosted, "routes.evidence": "yes" }, /isn't a value from an isolation run/],
    "evidence from the lab": [HOSTED, { ...hosted, "routes.evidence": `lab-20260101-${hash}-0123456789ab` }, /isn't a value from an isolation run/],
    "anybody, where strangers can't be told apart": [HOSTED, { ...hosted, "relay.admission.mode": "open" }, /mode open needs relay\.trustedProxies/],
    "evidence for other policies": [HOSTED, { ...hosted, "gateway.podLabels.extra": "x" }, /made for other policies or other nodes/],
    "evidence for another start gate": [HOSTED, { ...hosted, "policyGate.hostRule": false }, /made for other policies or other nodes/],
    "evidence for other nodes": [HOSTED, { ...hosted, "scheduling.nodeSelector.extra": "x" }, /made for other policies or other nodes/],
    "two workloads on one host": [HOSTED, { ...hosted, "app.host": "example.invalid" }, /three separate origins/],
    "a route without a certificate": [HOSTED, { ...hosted, "relay.tlsSecret": "" }, /relay\.tlsSecret is required/],
    "a wildcard host": [HOSTED, { ...hosted, "site.host": "*.example.invalid" }, /site\/host|site\.host/],
    "a setting that doesn't exist": [STAGING, { hostNetwork: true }, /hostNetwork/],
  };
  await Promise.all(Object.entries(cases).map(([name, [values, set, why]]) => t.test(name, () => assert.match(refusal(values, set), why))));
});

test("every host rule gives the answer that both start gates wait for, before it drops anything", () => {
  for (const file of ["pods-ipv4-only", "pods-dual-stack", "dedicated-node"]) {
    const first = fs.readFileSync(path.join(DEPLOY, `host/${file}.nft`), "utf8").match(/chain to_node \{([^}]*)/)[1].split("\n").map((l) => l.trim()).filter((l) => l && !/^(#|type )/.test(l))[0];
    assert.equal(first, 'iifname "cni0" tcp dport 9 reject with icmp type prot-unreachable', file);
  }
  // On a node with both rules, a drop in one beats an accept in the other.
  for (const file of ["pods-dual-stack", "dedicated-node"]) assert.match(fs.readFileSync(path.join(DEPLOY, `host/${file}.nft`), "utf8").match(/chain to_node \{[^]*?\n  \}/)[0], /icmpv6 type \{[^}]*nd-neighbor-solicit, nd-neighbor-advert \} accept\n[^]*drop/, `${file}: routed IPv6 needs neighbour discovery`);
  for (const [file, asks] of [["policy-gate.sh", /nc -v -z -w 3 "\$gateway" 9 .*"Protocol not available"/], ["policy-gate.mjs", /attempt\(gateway, 9, 3000\) === "ENOPROTOOPT"/]])
    assert.match(fs.readFileSync(path.join(DEPLOY, "images", file), "utf8"), asks);
});

test("the examples carry placeholders only", () => {
  for (const objects of Object.values(renders)) for (const o of ofKind(objects, "Ingress")) for (const r of o.spec.rules) assert.match(r.host, /\.invalid$/);
});
