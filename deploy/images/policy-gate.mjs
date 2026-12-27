// The relay's copy of policy-gate.sh, for an image that has no shell: waits until this pod can no longer open outbound
// connections, and refuses to start where nothing enforces network policies. The kubelet on the pod's own node always
// listens, so a network that isn't up yet can't be mistaken for a blocked one.
//
// Policies on k3s don't cover IPv6 link-local: that takes a rule on the node (deploy/host). With GATE_HOST_RULE=true this waits
// until that rule answers. Otherwise it tries the kubelet on the link-local address the node should have, and wants five seconds
// of silence: right after a boot the node's new pod bridge doesn't answer there for a second or two.
import fs from "node:fs";
import net from "node:net";

const limitMs = Number(process.env.GATE_TIMEOUT_SECONDS || 120) * 1000;
const read = (file) => { try { return fs.readFileSync(file, "utf8").split("\n").map((l) => l.trim().split(/\s+/)); } catch { return []; } };

// The default route's gateway, which is the node. The kernel writes it as little-endian hex.
const hex = read("/proc/net/route").find((f) => f[1] === "00000000")?.[2];
const gateway = hex && Buffer.from(hex, "hex").reverse().join(".");
// The node's link-local address, made from its hardware address the way the kernel makes it. Now and then a bridge has another
// one, when several pods were the first on it together. That's why the host rule answers for itself.
function linkLocal() {
  const b = read("/proc/net/arp").find((f) => f[0] === gateway)?.[3]?.split(":").map((x) => parseInt(x, 16));
  if (b?.length !== 6) return undefined;
  const group = (hi, lo) => ((hi << 8) | lo).toString(16);
  return `fe80::${group(b[0] ^ 2, b[1])}:${group(b[2], 0xff)}:${group(0xfe, b[3])}:${group(b[4], b[5])}%eth0`;
}
const targets = [["the Kubernetes API", process.env.KUBERNETES_SERVICE_HOST, Number(process.env.KUBERNETES_SERVICE_PORT || 443)], ["its node", gateway, 10250]].filter(([, host]) => host);

// "open", or why not
const attempt = (host, port, ms = 1000) => new Promise((resolve) => {
  const socket = net.connect({ host, port });
  const done = (how) => { socket.destroy(); resolve(how); };
  socket.setTimeout(ms, () => done("silent"));
  socket.once("connect", () => done("open"));
  socket.once("error", (e) => done(e.code));
});

if (!targets.length) {
  console.error("policy gate: no address to test against");
  process.exit(1);
}
const start = Date.now(), SILENCE_MS = 5000;
let told = false, silentSince = 0, rule = process.env.GATE_HOST_RULE !== "true";
const asksRule = !rule;
for (let blocked = 0; ;) {
  // First of all, because a node sends a pod only about one such answer a second, and a policy's refusals count as well. One that
  // comes before connect() is done gets lost, and the kernel asks again after a second, so this waits longer.
  rule ||= Boolean(gateway) && await attempt(gateway, 9, 3000) === "ENOPROTOOPT";
  const open = await Promise.all(targets.map(([, host, port]) => attempt(host, port)));
  const reached = targets.filter((_, i) => open[i] === "open").map(([name]) => name).join(" and ");
  let why = reached ? `this pod can still reach ${reached}` : rule ? "" : "its node doesn't have the host rule";
  blocked = reached ? 0 : blocked + 1;
  if (blocked >= 3 && rule) {
    if (asksRule) break;
    const host = linkLocal(), asked = Date.now();
    if (host && await attempt(host, 10250) === "open") why = "this pod can still reach its node over IPv6 link-local";
    else if (Date.now() - (silentSince ||= asked) >= SILENCE_MS) break;
  }
  if (why) silentSince = 0;
  const waited = Date.now() - start;
  if (waited > limitMs) {
    console.error(`policy gate: after ${limitMs / 1000}s ${why || "it isn't certain yet that this pod is cut off"}. Not starting. See "When a check fails" in docs/cloud/operations.md`);
    process.exit(1);
  }
  if (!told && why && waited > 3000) { told = true; console.log(`policy gate: waiting, because ${why}`); }
  await new Promise((r) => setTimeout(r, 300));
}
console.log("policy gate: outbound connections are blocked");
