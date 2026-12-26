// The relay's copy of policy-gate.sh, for an image that has no shell: waits until this pod can no longer open outbound
// connections, and refuses to start where nothing enforces network policies. The kubelet on the pod's own node always
// listens, so a network that isn't up yet can't be mistaken for a blocked one. Last, it tries the kubelet over IPv6
// link-local, which policies on k3s don't cover: that takes a rule on the node (deploy/host).
import fs from "node:fs";
import net from "node:net";

const limitMs = Number(process.env.GATE_TIMEOUT_SECONDS || 120) * 1000;
const read = (file) => { try { return fs.readFileSync(file, "utf8").split("\n").map((l) => l.trim().split(/\s+/)); } catch { return []; } };

// The default route's gateway, which is the node. The kernel writes it as little-endian hex.
const hex = read("/proc/net/route").find((f) => f[1] === "00000000")?.[2];
const gateway = hex && Buffer.from(hex, "hex").reverse().join(".");
// The node's link-local address, made from its hardware address the way the kernel makes it.
function linkLocal() {
  const b = read("/proc/net/arp").find((f) => f[0] === gateway)?.[3]?.split(":").map((x) => parseInt(x, 16));
  if (b?.length !== 6) return undefined;
  const group = (hi, lo) => ((hi << 8) | lo).toString(16);
  return `fe80::${group(b[0] ^ 2, b[1])}:${group(b[2], 0xff)}:${group(0xfe, b[3])}:${group(b[4], b[5])}%eth0`;
}
const targets = [["the Kubernetes API", process.env.KUBERNETES_SERVICE_HOST, Number(process.env.KUBERNETES_SERVICE_PORT || 443)], ["its node", gateway, 10250]].filter(([, host]) => host);

const opens = (host, port) => new Promise((resolve) => {
  const socket = net.connect({ host, port });
  const done = (open) => { socket.destroy(); resolve(open); };
  socket.setTimeout(1000, () => done(false));
  socket.once("connect", () => done(true));
  socket.once("error", () => done(false));
});

if (!targets.length) {
  console.error("policy gate: no address to test against");
  process.exit(1);
}
const start = Date.now();
let told = false;
for (let blocked = 0; ;) {
  const open = await Promise.all(targets.map(([, host, port]) => opens(host, port)));
  let reached = targets.filter((_, i) => open[i]).map(([name]) => name).join(" and ");
  blocked = reached ? 0 : blocked + 1;
  if (blocked >= 3) {
    const host = linkLocal();
    if (!host || !(await opens(host, 10250))) break;
    reached = "its node over IPv6 link-local";
  }
  const waited = Date.now() - start;
  if (waited > limitMs) {
    console.error(`policy gate: after ${limitMs / 1000}s this pod can still reach ${reached || "something"}. Not starting. See "When a check fails" in docs/cloud/operations.md`);
    process.exit(1);
  }
  if (!told && reached && waited > 3000) { told = true; console.log(`policy gate: waiting, because this pod can still reach ${reached}`); }
  await new Promise((r) => setTimeout(r, 300));
}
console.log("policy gate: outbound connections are blocked");
