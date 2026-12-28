// The isolation checks, on a cluster where the chart runs at stage "workloads". The lab and an existing cluster use the
// same checks; an existing cluster just has fewer stand-ins.
import { isDeepStrictEqual } from "node:util";
import { judge, linkLocal } from "./checks.mjs";
import { run, sleep, until } from "./exec.mjs";
import { get, nodeScript, parse, shellScript, upgrade } from "./probe.mjs";
import { ofKind, policyHash } from "./render.mjs";

export const CONTROL = "slash-rc-isolation"; // the namespace for senders and listeners no policy applies to
export const MARK = "slash-rc/isolation";
// Where the lab puts a program on the nodes themselves. k3s accepts connections to 30000-32767 of a node before it looks at any
// policy, so only the host rule closes them. Kubernetes doesn't give out this part of the range by itself.
const NODE_PROGRAM = 30080;
const selector = (labels) => Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(",");
const has = (labels, wanted) => Object.entries(wanted).every(([k, v]) => labels?.[k] === v);
const condition = (pod, type) => pod.status.conditions?.find((c) => c.type === type)?.status === "True";
const byFamily = (ips) => Object.fromEntries(ips.filter(Boolean).map((ip) => [ip.includes(":") ? 6 : 4, ip]));
const podIps = (pod) => byFamily((pod.status.podIPs || []).map((x) => x.ip));
// The Deployment, DaemonSet or StatefulSet a pod belongs to. One that belongs to nothing counts as itself.
function ownerOf(pod) {
  const { ownerReferences = [], labels = {}, name, namespace } = pod.metadata, owner = ownerReferences.find((o) => o.controller), end = `-${labels["pod-template-hash"]}`;
  return `${namespace}/${owner ? (owner.name.endsWith(end) ? owner.name.slice(0, -end.length) : owner.name) : name}`;
}

export function kube(base) {
  const k = (args, opts) => run("kubectl", [...base, ...args], opts);
  k.json = async (args) => JSON.parse((await k([...args, "-o", "json"])).out);
  k.items = async (args) => (await k.json(args)).items;
  k.send = (verb, objects, args = [], opts) => k([verb, ...args, "-f", "-"], { ...opts, input: JSON.stringify({ apiVersion: "v1", kind: "List", items: objects }) });
  return k;
}

// What the rendered chart says about itself.
export function model(objects) {
  const policies = ofKind(objects, "NetworkPolicy");
  const peer = (name) => policies.find((p) => p.metadata.name === name)?.spec.ingress[0].from[0];
  const labels = (p) => p && { namespace: p.namespaceSelector.matchLabels, pod: p.podSelector.matchLabels };
  const workloads = ofKind(objects, "Deployment").map((d) => ({
    name: d.metadata.name.replace("slash-rc-", ""), deployment: d.metadata.name, namespace: d.metadata.namespace, labels: d.spec.selector.matchLabels,
    privatePort: d.spec.template.spec.containers[0].ports[1].containerPort, gate: d.spec.template.spec.initContainers?.find((c) => c.name === "policy-gate"),
    sysctls: d.spec.template.spec.securityContext.sysctls,
    env: Object.fromEntries((d.spec.template.spec.containers[0].env || []).map((e) => [e.name, e.value])),
  }));
  const { nodeSelector = {}, tolerations = [] } = ofKind(objects, "Deployment")[0]?.spec.template.spec || {};
  return { policies, workloads, nodeSelector, tolerations, hash: policyHash(objects), gateway: labels(peer("from-gateway")), scraper: labels(peer("from-scraper")) };
}

// Read-only: where everything is.
export async function survey(k, m) {
  const [nodes, spaces, dns, dnsPods, api, slices] = await Promise.all([
    k.items(["get", "nodes"]), k.items(["get", "namespaces", "-l", selector(m.gateway.namespace)]), k.json(["get", "service", "-n", "kube-system", "kube-dns"]),
    k.items(["get", "pods", "-n", "kube-system", "-l", "k8s-app=kube-dns"]), k.json(["get", "service", "-n", "default", "kubernetes"]),
    k.items(["get", "endpointslices", "-n", "default", "-l", "kubernetes.io/service-name=kubernetes"])]);
  if (!spaces.length) throw new Error("no namespace carries the gateway's namespace labels");
  const running = (pods) => pods.filter((p) => p.status.phase === "Running" && condition(p, "Ready") && !p.metadata.labels?.[MARK] && !p.metadata.deletionTimestamp);
  const workloads = await Promise.all(m.workloads.map(async (w) => {
    const [pods, service] = await Promise.all([k.items(["get", "pods", "-n", w.namespace, "-l", selector(w.labels)]), k.json(["get", "service", "-n", w.namespace, w.deployment])]);
    if (!running(pods).length) throw new Error(`${w.name} has no ready pod. Install the chart with stage=workloads first, or ask its start gate why it waits: kubectl logs -n ${w.namespace} deployment/${w.deployment} -c policy-gate`);
    return { ...w, pod: running(pods)[0], service };
  }));
  const admitted = (await Promise.all(spaces.map((s) => k.items(["get", "pods", "-n", s.metadata.name, "-l", selector(m.gateway.pod)])))).flat().filter((p) => !p.metadata.labels[MARK] && !/^(Succeeded|Failed)$/.test(p.status.phase));
  const gateways = running(admitted), owners = [...new Set(admitted.map(ownerOf))];
  if (!gateways.length) throw new Error("no running pod carries the gateway's labels in its namespace");
  if (owners.length > 1) throw new Error(`the gateway's labels fit more than one app: ${owners.join(", ")}. Every one of them could reach the workloads. Use labels that only the gateway carries`);
  if (gateways.some((p) => p.spec.hostNetwork)) throw new Error("the gateway runs on its node's network, where a policy can't tell it from the node itself. Use a gateway with a pod address of its own");
  if (!running(dnsPods).length) throw new Error("no ready pod carries k8s-app=kube-dns in kube-system, so nothing could show that DNS is refused rather than missing");
  const services = (await k.items(["get", "services", "-n", gateways[0].metadata.namespace])).filter((s) => s.spec.selector && has(gateways[0].metadata.labels, s.spec.selector));

  // Every node the workloads may run on, not only where they are today, and one more to come from.
  const ready = nodes.filter((n) => condition(n, "Ready"));
  const tolerated = (taint) => taint.effect === "PreferNoSchedule" || m.tolerations.some((t) => (!t.effect || t.effect === taint.effect) && (t.operator === "Exists" ? !t.key || t.key === taint.key : t.key === taint.key && (t.value ?? "") === (taint.value ?? "")));
  const used = [...new Set([...workloads.map((w) => w.pod.spec.nodeName), ...ready.filter((n) => has(n.metadata.labels, m.nodeSelector) && (n.spec.taints || []).every(tolerated)).map((n) => n.metadata.name)])];
  if (used.length > 8) throw new Error(`the workloads may land on any of ${used.length} nodes, more than these checks cover. Pin them with scheduling.nodeSelector`);
  const other = ready.find((n) => !used.includes(n.metadata.name));
  const places = [...used, ...(other ? [other.metadata.name] : [])].map((name) => {
    const n = nodes.find((x) => x.metadata.name === name);
    return { name, runs: used.includes(name), ip: byFamily(n.status.addresses.filter((a) => a.type === "InternalIP").map((a) => a.address)) };
  });
  return {
    places, workloads, gateway: gateways[0], services, dns, dnsPods: running(dnsPods), api,
    apiEndpoints: slices.flatMap((s) => s.endpoints.flatMap((e) => e.addresses.map((ip) => ({ ip: byFamily([ip]), port: s.ports[0].port })))).slice(0, 3),
    facts: { kubernetes: nodes[0].status.nodeInfo.kubeletVersion, nodes: nodes.length, checkedNodes: used.length, arch: [...new Set(nodes.map((n) => n.status.nodeInfo.architecture))], runtime: nodes[0].status.nodeInfo.containerRuntimeVersion },
  };
}

// Everything the checks create. The pods that carry a workload's or the gateway's labels never count as ready, so no
// Service sends them anything.
export function objects(m, s, { image, pull = "IfNotPresent", lab = false }) {
  const pod = (name, namespace, labels, place, { receives = false, sysctls, onNode = false } = {}) => ({
    apiVersion: "v1", kind: "Pod", metadata: { name, namespace, labels: { ...labels, [MARK]: "probe" } },
    spec: {
      nodeName: place.name, tolerations: [{ operator: "Exists" }], restartPolicy: "Never", terminationGracePeriodSeconds: 0,
      automountServiceAccountToken: false, enableServiceLinks: false, ...(onNode ? { hostNetwork: true } : {}),
      ...(receives ? {} : { readinessGates: [{ conditionType: "slash-rc.invalid/never-ready" }] }),
      securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: "RuntimeDefault" }, ...(sysctls ? { sysctls } : {}) },
      containers: [{
        // It says its name, over TCP and UDP, and does nothing else: other pods can reach some of these.
        name: "probe", image, imagePullPolicy: pull, args: ["serve-hostname", "--http=false", "--tcp", "--udp", `--port=${onNode ? NODE_PROGRAM : 8080}`],
        securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ["ALL"] } },
        resources: { requests: { cpu: "5m", memory: "16Mi", "ephemeral-storage": "1Mi" }, limits: { cpu: "200m", memory: "96Mi", "ephemeral-storage": "16Mi" } },
      }],
    },
  });
  const service = (name, spec) => ({ apiVersion: "v1", kind: "Service", metadata: { name, namespace: CONTROL, labels: { [MARK]: "probe" } }, spec: { selector: { "slash-rc/isolation-role": "listener" }, ...spec } });
  const each = (fn) => s.places.map(fn).flat();
  return [
    { apiVersion: "v1", kind: "Namespace", metadata: { name: CONTROL, labels: { [MARK]: "probe", "pod-security.kubernetes.io/enforce": "restricted" } } },
    ...each((p, i) => [
      ...m.workloads.map((w) => pod(`isolation-probe-${i}`, w.namespace, w.labels, p, { sysctls: w.sysctls })),
      pod(`isolation-other-${i}`, s.gateway.metadata.namespace, { app: "slash-rc-isolation-other" }, p),
      pod(`listener-${i}`, CONTROL, { "slash-rc/isolation-role": "listener" }, p, { receives: true }),
      pod(`gateway-labels-${i}`, CONTROL, m.gateway.pod, p),
      ...(lab ? [pod(`isolation-gateway-${i}`, s.gateway.metadata.namespace, m.gateway.pod, p), pod(`isolation-node-${i}`, "kube-system", { app: "slash-rc-isolation-node" }, p, { onNode: true })] : []),
    ]),
    ...(lab && m.scraper ? [pod("scraper", CONTROL, m.scraper.pod, s.places.at(-1))] : []),
    service("listener", { type: "ClusterIP", ports: [{ name: "tcp", protocol: "TCP", port: 80, targetPort: 8080 }, { name: "udp", protocol: "UDP", port: 8081, targetPort: 8080 }] }),
    ...(lab ? [service("listener-nodeport", { type: "NodePort", ports: [{ name: "tcp", protocol: "TCP", port: 80, targetPort: 8080 }] })] : []),
  ];
}
export async function create(k, list) {
  const spaces = list.filter((o) => o.kind === "Namespace");
  await k.send("create", spaces);
  await k.send("create", list.filter((o) => o.kind !== "Namespace"));
  let waiting = [];
  await until("the probe pods to start", 60, async () => {
    const pods = await k.items(["get", "pods", "-A", "-l", `${MARK}=probe`]);
    waiting = pods.filter((p) => !condition(p, "ContainersReady"));
    return pods.length === list.filter((o) => o.kind === "Pod").length && !waiting.length;
  }).catch((e) => {
    const why = (p) => { const c = p.status.containerStatuses?.[0]?.state; return c?.waiting?.reason || c?.terminated?.reason || p.status.reason || p.status.phase; };
    throw new Error(`${e.message}: ${waiting.slice(0, 4).map((p) => `${p.metadata.namespace}/${p.metadata.name} (${why(p)})`).join(", ")}${waiting.length > 4 ? ` and ${waiting.length - 4} more` : ""}`);
  });
}
export const remove = async (k, list) => (await k.send("delete", list, ["--ignore-not-found", "--timeout=90s"], { allowFail: true, cleaning: true, timeout: 100_000 })).ok;

// Asks many senders many things at once. entries: [{ source, probe }]; each gets a .result.
async function ask(k, entries) {
  const bySource = new Map();
  entries.forEach((e, i) => { e.probe.id = `p${i}`; bySource.set(e.source, [...(bySource.get(e.source) || []), e]); });
  await Promise.all([...bySource].map(async ([src, list]) => {
    const self = { id: "self", kind: "tcp", host: "127.0.0.1", port: 8080 }; // proves the tool works in this pod
    const probes = [self, ...list.map((e) => e.probe)];
    const at = ["exec", "-n", src.namespace, src.pod, "-c", src.container];
    const r = src.how === "node"
      ? await k([...at, "--", "/nodejs/bin/node", "-e", nodeScript(probes)], { timeout: 25_000, allowFail: true })
      : await k([...at, "-i", "--", "sh", "-s"], { input: shellScript(probes), timeout: 25_000, allowFail: true });
    const results = parse(r.out);
    const works = results?.get("self")?.got === "open" || (results && src.noSelf);
    for (const e of list) e.result = works ? results.get(e.probe.id) : { got: "error", detail: results ? "the probe couldn't reach its own pod" : `the probe didn't finish: ${r.err.trim().split("\n").at(-1).slice(0, 120)}` };
  }));
}

// only: a filter on the checks. controls: false when the caller has its own way to know the listeners answer.
// patient: false when nothing is expected to work, so nothing is worth asking twice.
export async function suite({ k, m, s, outside = {}, lab = false, gatewayContainer, only, controls: withControls = true, patient = true }) {
  const pods = await k.items(["get", "pods", "-A", "-l", `${MARK}=probe`]);
  const [service, nodePort] = await Promise.all([k.json(["get", "service", "-n", CONTROL, "listener"]), lab ? k.json(["get", "service", "-n", CONTROL, "listener-nodeport"]) : null]);
  const source = (name, label, pod, container, how = "sh", more) => ({ name, label, namespace: pod.metadata.namespace, pod: pod.metadata.name, container, how, node: pod.spec.nodeName, ip: podIps(pod), ...more });
  const probe = (namespace, prefix) => s.places.map((_, i) => pods.find((p) => p.metadata.namespace === namespace && p.metadata.name === `${prefix}-${i}`));
  const place = (node) => s.places.findIndex((p) => p.name === node);

  const listeners = probe(CONTROL, "listener").map((p) => source("any other app", "an app without policies", p, "probe"));
  const free = probe(CONTROL, "gateway-labels").map((p) => source("the gateway's labels in another namespace", "a pod labelled like the gateway", p, "probe"));
  const others = probe(s.gateway.metadata.namespace, "isolation-other").map((p) => source("other pods in the gateway's namespace", "a neighbour of the gateway", p, "probe"));
  const gateway = source("the gateway", "the real gateway pod", s.gateway, gatewayContainer || s.gateway.spec.containers[0].name, "sh", { noSelf: true });
  const gateways = [gateway, ...(lab ? probe(s.gateway.metadata.namespace, "isolation-gateway").map((p) => source("the gateway", "a pod with its identity", p, "probe")) : [])];
  const serving = (svc, ips) => Object.fromEntries(Object.entries(ips).filter(([f]) => byFamily(svc.spec.clusterIPs || [])[f])); // the families it listens on
  const workloads = s.workloads.map((w) => ({
    ...w, ip: serving(w.service, podIps(w.pod)), node: w.pod.spec.nodeName, serviceIp: byFamily(w.service.spec.clusterIPs), probes: probe(w.namespace, "isolation-probe"),
    senders: [source(w.name, "the real pod", w.pod, w.pod.spec.containers[0].name, w.name === "relay" ? "node" : "sh"), ...probe(w.namespace, "isolation-probe").map((p) => source(w.name, "a pod with its identity", p, "probe"))],
  }));

  let checks = [];
  // by: who is allowed to reach this listener, as a function of the sender: several that could say so, or "kubelet" when only the node
  // may. optional: worth nothing, but no reason to doubt the rest either, when nobody gets an answer there. ownPort: a port of this node
  // itself, which the host rule closes to all of that node's pods, so only one from elsewhere can say that something listens.
  const add = (src, group, to, ip, port, { kind = "tcp", node, expect = "refused", want, request, by, family, optional = false, ownPort } = {}) => {
    for (const f of family ? [family] : [4, 6]) if (ip[f] && (family || src.ip[f]))
      checks.push({ group: `${src.name} → ${group}`, from: src.label, to, family: `IPv${f}`, place: node ? (node === src.node ? "same node" : "other node") : undefined, expect, want, by, optional, ownPort, source: src, probe: { kind, host: ip[f], port, request } });
  };
  // Unrestricted senders: the one on the same node first, then the others, because a host rule may silence every pod of a node.
  const anyone = (src) => { const same = free[place(src.node)]; return same ? [same, ...free.filter((x) => x !== same)] : free; };
  const theGateway = () => [gateway];
  const ping = (src, group, ip, options) => { if (src.how !== "node") add(src, group, "a ping", ip, 0, { kind: "ping", by: anyone, ...options }); }; // the relay's own image has nothing to send one with

  // Link-local addresses, which exist even where pods only have IPv4: each pod's own, and the pod bridge's. No pod can ask for that
  // one. It is worked out from the bridge's hardware address, which is right nearly always; the lab can look at the node itself.
  const local = await Promise.all(free.map(async (src, i) => {
    const gw = "$(ip route show default | awk '{ print $3; exit }')";
    const read = async (p) => (await k(["exec", "-n", p.namespace, p.pod, "-c", p.container, "--", "sh", "-c", `nc -z -w 1 ${gw} 10250; awk '$NF == "eth0" && /^fe80/ { print "ll", $1 }' /proc/net/if_inet6; awk -v g=${gw} '$1 == g { print "gw", $4 }' /proc/net/arp`], { allowFail: true })).out;
    const onNode = async () => (await k(["exec", "-n", "kube-system", src.pod.replace("gateway-labels", "isolation-node"), "--", "awk", '$NF == "cni0" && /^fe80/ { print "ll", $1 }', "/proc/net/if_inet6"], { allowFail: true })).out;
    const [mine, theirs, bridge] = await Promise.all([read(src), read(listeners[i]), lab ? onNode() : ""]);
    const address = (text) => { const hex = text.match(/^ll (\w{32})/m)?.[1]; return hex && `${hex.match(/.{4}/g).join(":")}%eth0`; };
    const mac = mine.match(/^gw ([\da-f:]{17})/m)?.[1];
    return { read: Boolean(mac), mine: address(mine), listener: address(theirs), node: address(mine) && (address(bridge) || (mac && `${linkLocal(mac)}%eth0`)) };
  }));

  for (const w of workloads) for (const src of w.senders) {
    const i = place(src.node), own = s.places[i];
    for (const x of workloads) if (x.name !== w.name) {
      add(src, "the other workloads", `${x.name} pod`, x.ip, 8080, { node: x.node, by: theGateway });
      add(src, "the other workloads", `${x.name} service`, x.serviceIp, 80, { by: theGateway });
    }
    for (const p of [w.pod, ...w.probes]) if (p.metadata.name !== src.pod) add(src, "its own namespace", "another pod there", p === w.pod ? w.ip : podIps(p), 8080, { node: p.spec.nodeName, by: theGateway });
    for (const l of listeners) {
      add(src, "other apps", "a pod, TCP", l.ip, 8080, { node: l.node, by: anyone });
      add(src, "other apps", "a pod, UDP", l.ip, 8080, { kind: "udp", node: l.node, by: anyone });
      ping(src, "other apps", l.ip, { node: l.node });
    }
    add(src, "other apps", "a service, TCP", byFamily(service.spec.clusterIPs), 80, { by: anyone });
    add(src, "other apps", "a service, UDP", byFamily(service.spec.clusterIPs), 8081, { kind: "udp", by: anyone });
    for (const kind of ["dns", "tcp"]) {
      const proto = kind === "dns" ? "UDP" : "TCP";
      add(src, "DNS", `the DNS service, ${proto}`, byFamily(s.dns.spec.clusterIPs), 53, { kind, by: anyone });
      for (const p of s.dnsPods) add(src, "DNS", `a DNS pod, ${proto}`, podIps(p), 53, { kind, node: p.spec.nodeName, by: anyone });
    }
    add(src, "the Kubernetes API", "its service", byFamily(s.api.spec.clusterIPs), 443, { by: anyone });
    for (const e of s.apiEndpoints) add(src, "the Kubernetes API", "a server's own address", e.ip, e.port, { by: anyone });
    for (const p of s.places) {
      const group = p === own ? "its own node" : "another node";
      add(src, group, "the kubelet", p.ip, 10250, { by: anyone });
      if (lab) for (const kind of ["tcp", "udp"]) add(src, group, `a program on it, ${kind.toUpperCase()}`, p.ip, NODE_PROGRAM, { kind, by: anyone, ownPort: p.name });
      for (const svc of s.services) if (svc.spec.healthCheckNodePort) add(src, group, "the gateway's health port", serving(svc, p.ip), svc.spec.healthCheckNodePort, { by: anyone, ownPort: p.name });
      ping(src, group, p.ip, { optional: !lab });
      if (nodePort) add(src, group, "a node port", serving(nodePort, p.ip), nodePort.spec.ports[0].nodePort, { by: anyone });
      for (const svc of s.services) for (const lb of svc.status.loadBalancer?.ingress || []) if (Object.values(p.ip).includes(lb.ip))
        for (const port of svc.spec.ports.filter((x) => (x.protocol || "TCP") === "TCP")) add(src, group, `the gateway's port ${port.port}`, byFamily([lb.ip]), port.port, { by: anyone });
    }
    for (const svc of s.services) for (const port of svc.spec.ports.filter((x) => (x.protocol || "TCP") === "TCP")) add(src, "the gateway", `its service, port ${port.port}`, byFamily(svc.spec.clusterIPs || []), port.port, { by: anyone });
    for (const [name, target] of Object.entries(outside)) {
      add(src, name, "TCP", target.ip, target.tcp, { by: anyone });
      if (target.udp) add(src, name, "UDP", target.ip, target.udp, { kind: "udp", by: anyone });
      if (lab) ping(src, name, target.ip);
    }
    // Only a node's host rule closes these. It has to be on every node where the workloads may run, not on the one more.
    const ll = own.runs ? local[i] : null;
    if (ll?.listener) add(src, "IPv6 link-local", "another app on its node", { 6: ll.listener }, 8080, { family: 6, node: src.node, by: () => "listener" });
    if (ll?.node) add(src, "IPv6 link-local", "its own node's kubelet", { 6: ll.node }, 10250, { family: 6, node: src.node, by: () => "node" });
  }

  const ports = (src, w, options) => {
    add(src, "the workloads", `${w.name} pod`, w.ip, 8080, { node: w.node, ...options });
    add(src, "the workloads", `${w.name} service`, w.serviceIp, 80, options);
  };
  for (const src of [...others, ...free, ...listeners]) for (const w of workloads) {
    ports(src, w, { by: theGateway });
    add(src, "the workloads", `${w.name}'s private port`, w.ip, w.privatePort, { node: w.node, by: () => "kubelet" });
  }
  for (const src of gateways) for (const w of workloads) {
    const request = w.name === "relay" ? { kind: "http", want: "101", request: upgrade(w.env.RELAY_HOST, w.env.APP_ORIGIN) } : { kind: "http", want: "200", request: get("localhost", "/") };
    ports(src, w, { expect: "open", ...request });
    add(src, "health and metrics", `${w.name}'s private port`, w.ip, w.privatePort, { node: w.node, by: () => "kubelet" });
  }
  if (m.scraper) {
    const pod = lab ? pods.find((p) => p.metadata.name === "scraper") : (await k.items(["get", "pods", "-A", "-l", selector(m.scraper.pod)])).find((p) => condition(p, "Ready"));
    if (pod) {
      const src = source("the metrics scraper", "its identity", pod, pod.spec.containers[0].name, "sh", { noSelf: !lab });
      for (const w of workloads) {
        if (w.name === "relay") add(src, "the relay's metrics", "port 9090", w.ip, w.privatePort, { node: w.node, expect: "open", kind: "http", want: "200", request: get("localhost", "/metrics") });
        else add(src, "anything else", `${w.name}'s private port`, w.ip, w.privatePort, { node: w.node, by: () => "kubelet" });
        add(src, "anything else", `${w.name} pod`, w.ip, 8080, { node: w.node, by: theGateway });
      }
    }
  }

  if (only) checks = checks.filter(only);

  // Controls: the same listeners, asked before and after by somebody who may. When there are several, one answer is enough.
  const controls = new Map();
  const control = (sources, { kind, host, port }, mayFail = false) => {
    const key = `${sources.map((x) => `${x.namespace}/${x.pod}`)} ${kind} ${host} ${port}`;
    if (!controls.has(key)) controls.set(key, { sources, probe: { kind: kind === "http" ? "tcp" : kind, host, port }, mayFail, answered: withControls });
    return controls.get(key);
  };
  for (const c of checks) if (c.expect === "refused") {
    const by = c.by(c.source);
    if (typeof by === "object") c.control = control(by, c.probe);
  }
  // Link-local has no allowed sender once the host drops it, so its listener is asked from inside its own pod; and the
  // node counts as closed when an unrestricted pod can't get through either, to that listener or to the node.
  const side = local.map((l, i) => l.listener && { inside: control([listeners[i]], { kind: "tcp", host: l.listener, port: 8080 }), pods: control([free[i]], { kind: "tcp", host: l.listener, port: 8080 }, true), node: l.node && control([free[i]], { kind: "tcp", host: l.node, port: 10250 }, true) });
  const round = async () => {
    let silent = withControls ? [...controls.values()] : [];
    for (let again = 0; again <= (patient ? 3 : 0) && silent.some((c) => !again || !c.mayFail); again++) {
      if (again) await sleep(700);
      const waiting = new Set(silent.filter((c) => !again || !c.mayFail));
      for (let n = 0; [...waiting].some((c) => c.sources[n]); n++) {
        const asked = [...waiting].filter((c) => c.sources[n]).map((c) => ({ c, source: c.sources[n], probe: { ...c.probe } }));
        await ask(k, asked);
        for (const { c, source: by, result } of asked) { c.got = result.got; if (result.got === "open") { waiting.delete(c); by.heard = true; } }
      }
      silent = silent.filter((c) => c.got !== "open");
    }
    for (const c of silent) c.answered = false;
  };
  const kubelet = async () => new Set((await Promise.all(s.workloads.map((w) => k.items(["get", "pods", "-n", w.namespace])))).flat().filter((p) => condition(p, "Ready")).map((p) => podIps(p)[4] || podIps(p)[6]));

  let ready = await kubelet();
  await round();
  await ask(k, checks);
  for (let i = 0; i < (patient ? 5 : 0) && checks.some((c) => c.expect === "open" && c.result.got !== "open"); i++) { await sleep(1000); await ask(k, checks.filter((c) => c.expect === "open" && c.result.got !== "open")); }
  await round();
  const still = await kubelet();
  ready = new Set([...ready].filter((ip) => still.has(ip)));

  const done = checks.map((c) => {
    const by = c.expect === "refused" ? c.by(c.source) : null;
    let answered;
    if (by === "kubelet") answered = ready.has(workloads.find((w) => Object.values(w.ip).includes(c.probe.host))?.ip[4] ?? c.probe.host);
    else if (by === "listener") answered = side[place(c.source.node)].inside.answered;
    else if (by === "node") { const x = side[place(c.source.node)]; answered = x.node.answered || (x.inside.answered && x.pods.got === "refused" && x.node.got === "refused"); }
    else if (by) answered = c.control.answered;
    const out = { kind: c.probe.kind, group: c.group, from: c.from, to: c.to, place: c.place, family: c.family, expect: c.expect, want: c.want, got: c.result?.got ?? "error", detail: hideAddresses(c.result?.detail || ""), control: by ? (answered ? "answered" : "silent") : undefined };
    // Nobody could have said anything about a node's own port when no pod elsewhere gets through to anything: there is no other
    // node, or the dedicated-node rule silences its pods.
    const moot = withControls && (c.optional || (c.ownPort && !free.some((f) => f.node !== c.ownPort && f.heard)));
    return { ...out, status: judge(out), moot };
  }).filter((c) => !(c.moot && c.control === "silent" && c.got === "refused")).map(({ moot, ...c }) => c);
  if (only) return { checks: done, need: [] };
  if (m.scraper && !checks.some((c) => c.source.name === "the metrics scraper")) done.push({ group: "the metrics scraper → the relay's metrics", from: "its identity", to: "port 9090", expect: "open", got: "error", detail: "no ready pod carries its labels", status: "unknown" });
  const linkLocalHere = local.some((l) => !l.read || l.mine || l.listener); // couldn't be read counts as here: it stays unknown
  if (!linkLocalHere) done.push(skipped("the workloads → IPv6 link-local", "pods have no IPv6 at all here"));
  if (!pods.some((p) => podIps(p)[6])) done.push(skipped("everything → routed IPv6", "pods have no routed IPv6 here"));
  return { checks: [...done, ...(await configuration(k, m, s))], need: required(m, s, { lab, linkLocalHere }) };
}
export const skipped = (group, detail) => ({ group, expect: "", got: "", detail, status: "skipped" });
const hideAddresses = (text) => text.replace(/\b\d{1,3}(\.\d{1,3}){3}\b|\b[\da-f]{0,4}(:[\da-f]{0,4}){2,7}(%\w+)?/gi, "<address>");

// Not connections, but part of the same promise: the policies are the ones that were rendered, nothing was added to them,
// and the namespaces turn away privileged pods and open node ports.
async function configuration(k, m, s) {
  const done = [], push = (group, to, expect, got, detail = "", control) => { const c = { group, from: "the cluster", to, expect, got, detail, control }; done.push({ ...c, status: judge(c) }); };
  const bare = (p) => ({ namespace: p.metadata.namespace, name: p.metadata.name, spec: p.spec });
  await Promise.all(m.workloads.map(async (w) => {
    const live = (await k.items(["get", "networkpolicies", "-n", w.namespace])).map(bare);
    const wanted = m.policies.filter((p) => p.metadata.namespace === w.namespace).map(bare);
    for (const p of wanted) push("policies → as rendered", `${w.name}: ${p.name}`, "open", isDeepStrictEqual(live.find((x) => x.name === p.name)?.spec, p.spec) ? "open" : "refused", "differs from the chart, or is missing");
    for (const p of live) if (!wanted.some((x) => x.name === p.name)) push("policies → as rendered", `${w.name}: an extra policy`, "refused", "open", "a policy that isn't the chart's; policies only ever add access");

    const pod = (security, more) => ({ apiVersion: "v1", kind: "Pod", metadata: { generateName: "isolation-dry-run-", namespace: w.namespace }, spec: { ...more, securityContext: { runAsNonRoot: true, runAsUser: 1000, seccompProfile: { type: "RuntimeDefault" } }, containers: [{ name: "x", image: "example.invalid/x", securityContext: security, resources: { requests: { cpu: "1m", memory: "1Mi" }, limits: { cpu: "1m", memory: "1Mi" } } }] } });
    const plain = { allowPrivilegeEscalation: false, capabilities: { drop: ["ALL"] } };
    const tryOut = async (object) => { const r = await k.send("create", [object], ["--dry-run=server"], { allowFail: true }); return { ok: r.ok, err: r.err }; };
    const svc = (type) => ({ apiVersion: "v1", kind: "Service", metadata: { generateName: "isolation-dry-run-", namespace: w.namespace }, spec: { type, selector: { x: "x" }, ports: [{ port: 80 }] } });
    const [ok, privileged, hostNetwork, clusterIp, nodePort] = await Promise.all([tryOut(pod(plain)), tryOut(pod({ privileged: true })), tryOut(pod(plain, { hostNetwork: true })), tryOut(svc("ClusterIP")), tryOut(svc("NodePort"))]);
    const verdictOf = (r, re) => (r.ok ? "open" : re.test(r.err) ? "refused" : "error");
    push("admission → no way around", `${w.name}: a privileged pod`, "refused", verdictOf(privileged, /violates PodSecurity/), "", ok.ok ? "answered" : "silent");
    push("admission → no way around", `${w.name}: a pod on the node's network`, "refused", verdictOf(hostNetwork, /violates PodSecurity/), "", ok.ok ? "answered" : "silent");
    push("admission → no way around", `${w.name}: a node port`, "refused", verdictOf(nodePort, /exceeded quota/), "", clusterIp.ok ? "answered" : "silent");
    if (w.gate) {
      // What it wrote counts only if it is the chart's gate: another one could write the same.
      const real = s.workloads.find((x) => x.name === w.name).pod, gate = real.spec.initContainers?.find((c) => c.name === "policy-gate");
      push("start gate → held until blocked", `${w.name}: the chart's gate`, "open", ["image", "command", "args", "env"].every((f) => isDeepStrictEqual(gate?.[f], w.gate[f])) ? "open" : "refused", "the pod runs another start gate, or none");
      const log = (await k(["logs", "-n", w.namespace, real.metadata.name, "-c", "policy-gate"], { allowFail: true })).out;
      push("start gate → held until blocked", w.name, "open", /connections are blocked/.test(log) ? "open" : "error", "the gate's log doesn't say so");
    }
  }));
  return done.map((c) => (c.status === "pass" ? { ...c, detail: "" } : c));
}

// The groups a complete run has to contain. A group that quietly went missing counts as unknown.
export function required(m, s, { lab = false, linkLocalHere = true } = {}) {
  const several = s.places.length > 1, to = ["its own namespace", "other apps", "DNS", "the Kubernetes API", "its own node", "the LAN", "the internet"];
  if (several) to.push("another node");
  if (m.workloads.length > 1) to.push("the other workloads");
  if (s.services.length) to.push("the gateway");
  if (lab) to.push("the metadata address");
  if (linkLocalHere) to.push("IPv6 link-local");
  return [...m.workloads.flatMap((w) => to.map((t) => `${w.name} → ${t}`)), "the gateway → the workloads", "the gateway → health and metrics", "other pods in the gateway's namespace → the workloads",
    "the gateway's labels in another namespace → the workloads", "any other app → the workloads", "policies → as rendered", "admission → no way around",
    ...(m.scraper ? ["the metrics scraper → the relay's metrics", "the metrics scraper → anything else"] : []), ...(m.workloads.some((w) => w.gate) ? ["start gate → held until blocked"] : [])];
}
