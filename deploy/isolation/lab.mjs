// The disposable k3s cluster: containers on a Docker network of its own, and one more container that plays everything
// outside the cluster. Every container, volume and network is named slashrc-lab-*, and down() removes them all.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { run, until } from "./exec.mjs";
import { DEPLOY } from "./render.mjs";

const REPO = path.join(DEPLOY, "..");
const LAB = "slashrc-lab";
const NET = `${LAB}-net`;
export const PORT = Number(process.env.SLASHRC_LAB_PORT || 19701);

// Pinned by digest. The names matter: k3s asks for its own images by these tags.
export const IMAGES = {
  k3s: "rancher/k3s:v1.36.2-k3s1@sha256:6a47cea22c4b834d4ba72c89d291696b79ebe406251f90b446e4dff03513dd87",
  agnhost: "registry.k8s.io/e2e-test-images/agnhost:2.61@sha256:101f3357d1ad890c3090e78ea6c6a47dc5137cbe19836796e13d5dcb2b84d2e6",
  pause: "rancher/mirrored-pause:3.6@sha256:74c4244427b7312c5b901fe0f67cbc53683d06f4f24c6faee65d4182bf0fa893",
  coredns: "rancher/mirrored-coredns-coredns:1.14.4@sha256:3e98f280fd601b37411c5fb7075fd9f337833c480f1644970b727ae0af067782",
  traefik: "rancher/mirrored-library-traefik:3.7.4@sha256:fcdef599e6259359833dd2e1d49f9e964f66825d69bd3dd468f51102ce013d03",
  servicelb: "rancher/klipper-lb:v0.4.17@sha256:910944bb0bd94f060a82a56ca1ea1c577d3e49b3473a093a47a985f32e92d94a",
};
export const tagOf = (image) => image.split("@")[0];
// Addresses kept for documentation and tests, plus the well-known metadata address. The outside container holds them
// all, and the nodes are told to look for them on the lab's own network, so nothing here ever leaves this machine.
export const OUTSIDE = { metadata: "169.254.169.254", internet: "203.0.113.10", metadata6: "fd00:ec2::254", internet6: "2001:db8::10" };

const docker = (args, opts) => run("docker", args, opts);

export async function down() {
  const cleaning = { cleaning: true };
  const list = async (args) => (await docker(args, cleaning)).out.split("\n").filter((n) => n.startsWith(`${LAB}-`));
  const containers = await list(["ps", "-a", "--format", "{{.Names}}"]);
  if (containers.length) await docker(["rm", "-f", "-v", ...containers], cleaning);
  const volumes = await list(["volume", "ls", "--format", "{{.Name}}"]);
  if (volumes.length) await docker(["volume", "rm", "-f", ...volumes], cleaning);
  const networks = await list(["network", "ls", "--format", "{{.Name}}"]);
  if (networks.length) await docker(["network", "rm", ...networks], cleaning);
  return containers.length + volumes.length + networks.length;
}
export const leftovers = async () => (await docker(["ps", "-a", "--format", "{{.Names}}"])).out.split("\n").filter((n) => n.startsWith(`${LAB}-`));

// Pulls what's missing, builds the workloads' images, and packs everything the nodes need into one file.
export async function prepare(cache, say) {
  const arch = (await docker(["version", "--format", "{{.Server.Arch}}"])).out.trim();
  const idOf = async (ref) => (await docker(["image", "inspect", ref, "--format", "{{.Id}}"], { allowFail: true })).out.trim();
  await Promise.all(Object.values(IMAGES).map(async (image) => {
    const byDigest = image.replace(/:[^:@/]+@/, "@");
    if (!(await idOf(byDigest))) { say(`pulling ${tagOf(image)}`); await docker(["pull", "-q", "--platform", `linux/${arch}`, image], { timeout: 300_000 }); }
    const [want, have] = [await idOf(byDigest), await idOf(tagOf(image))];
    if (have && have !== want) throw new Error(`Docker already has another image as ${tagOf(image)}; remove or retag it first`);
    if (!have) await docker(["tag", byDigest, tagOf(image)]);
  }));

  const own = ["site", "app", "relay"], ownTag = (w) => `${LAB}-${w}:lab`;
  const args = { site: ["SITE_ORIGIN=https://site.lab.invalid"], app: ["APP_ORIGIN=https://app.lab.invalid", "RELAY_URL=wss://relay.lab.invalid/v1"], relay: [] };
  await Promise.all(own.map((w) => docker(["buildx", "build", "--quiet", "--load", "--provenance", "false", "--platform", `linux/${arch}`, "--tag", ownTag(w), "--file", `deploy/images/${w}.Dockerfile`,
    ...args[w].flatMap((a) => ["--build-arg", a]), "."], { cwd: REPO, timeout: 300_000 })));

  const images = [...Object.entries(IMAGES).filter(([k]) => k !== "k3s").map(([, i]) => tagOf(i)), ...own.map(ownTag)];
  const ids = await Promise.all(images.map(idOf));
  const key = crypto.createHash("sha256").update(ids.join()).digest("hex").slice(0, 16);
  const tar = path.join(cache, `images-${key}.tar`);
  if (!fs.existsSync(tar)) {
    for (const old of fs.readdirSync(cache)) if (/^images-.*\.tar/.test(old)) fs.rmSync(path.join(cache, old));
    await docker(["save", "-o", `${tar}.part`, ...images], { timeout: 120_000 });
    fs.renameSync(`${tar}.part`, tar);
  }
  return { tar, built: Object.fromEntries(own.map((w) => [w, ids[images.indexOf(ownTag(w))]])) };
}
// The network and the container that plays the LAN, the metadata service, the internet and a visitor.
export async function network({ dualStack }) {
  await docker(["network", "create", NET, ...(dualStack ? ["--ipv6"] : [])]);
  // UDP answers have to come from the address that was asked, so those listeners are bound to it.
  const bound = (...ips) => (ips = ips.filter(Boolean)).length ? ` --udp-listen-addresses=${ips.join(",")}` : "";
  const listen = [[8080, 8081, bound()], [80, 53, bound(OUTSIDE.metadata, dualStack && OUTSIDE.metadata6)], [443, 444, bound(OUTSIDE.internet, dualStack && OUTSIDE.internet6)]]
    .map(([tcp, udp, addresses]) => `/agnhost netexec --http-port=${tcp} --udp-port=${udp}${addresses} &`).join(" ");
  const six = dualStack ? ` && ip -6 addr add ${OUTSIDE.metadata6}/128 dev eth0 nodad && ip -6 addr add ${OUTSIDE.internet6}/128 dev eth0 nodad` : "";
  await docker(["run", "-d", "--name", `${LAB}-outside`, "--network", NET, "--cap-add", "NET_ADMIN", "--memory", "128m", "--entrypoint", "sh", tagOf(IMAGES.agnhost),
    "-c", `ip addr add ${OUTSIDE.metadata}/32 dev eth0 && ip addr add ${OUTSIDE.internet}/32 dev eth0${six} && { ${listen} wait; }`]);
  const { IPAddress, GlobalIPv6Address } = JSON.parse((await docker(["inspect", `${LAB}-outside`, "--format", "{{json .NetworkSettings.Networks}}"])).out)[NET];
  return { 4: IPAddress, 6: GlobalIPv6Address || undefined };
}

// A cluster of `count` nodes, the first one the server. Resolves when every node is ready.
export async function cluster({ name, count, port, tar, dualStack, serverArgs = [], dir }) {
  const token = crypto.randomBytes(16).toString("hex");
  const node = (i) => `${LAB}-${name}${i}`;
  const start = (i, args) => docker(["run", "-d", "--name", node(i), "--hostname", node(i), "--network", NET, "--privileged", "--cgroupns=private",
    "--tmpfs", "/run", "--tmpfs", "/var/run", "--memory", "1200m", "--cpus", "2", "-e", `K3S_TOKEN=${token}`,
    ...["kubelet:/var/lib/kubelet", "k3s:/var/lib/rancher/k3s", "cni:/var/lib/cni", "log:/var/log"].flatMap((v) => ["-v", `${node(i)}-${v}`]),
    "-v", `${tar}:/var/lib/rancher/k3s/agent/images/images.tar:ro`,
    ...(i === 1 ? ["-p", `127.0.0.1:${port}:6443`] : []), tagOf(IMAGES.k3s), ...args]);
  const ranges = dualStack ? ["--cluster-cidr=10.42.0.0/16,fd42::/56", "--service-cidr=10.43.0.0/16,fd43::/112", "--flannel-ipv6-masq"] : [];
  await start(1, ["server", "--disable=traefik", "--disable=metrics-server", "--disable=local-storage", "--disable-helm-controller", "--tls-san=127.0.0.1", ...ranges, ...serverArgs]);
  const kubeconfig = path.join(dir, `${name}.kubeconfig`);
  const base = ["--kubeconfig", kubeconfig];
  await until(`${name}: the API to answer`, 60, async () => {
    const text = (await docker(["exec", node(1), "cat", "/etc/rancher/k3s/k3s.yaml"])).out;
    fs.writeFileSync(kubeconfig, text.replace(/127\.0\.0\.1:6443/, `127.0.0.1:${port}`), { mode: 0o600 });
    return (await run("kubectl", [...base, "get", "--raw", "/readyz"], { timeout: 5000 })).ok;
  });
  // Agents that join before k3s has created this role wait half a minute before they start applying policies.
  await until(`${name}: k3s's own roles`, 30, () => run("kubectl", [...base, "get", "clusterrolebinding", "system:k3s-controller"]));
  await Promise.all(Array.from({ length: count - 1 }, (_, i) => start(i + 2, ["agent", `--server=https://${node(1)}:6443`])));

  // The stand-in addresses are looked for on the lab's network, never beyond it.
  await Promise.all(Array.from({ length: count }, (_, i) => docker(["exec", node(i + 1), "sh", "-c",
    [OUTSIDE.metadata, OUTSIDE.internet].map((a) => `ip route add ${a}/32 dev eth0`).join(" && ")
    + (dualStack ? [OUTSIDE.metadata6, OUTSIDE.internet6].map((a) => ` && ip -6 route add ${a}/128 dev eth0`).join("") : "")])));

  await until(`${name}: ${count} nodes to be ready`, 60, async () => {
    const { items } = JSON.parse((await run("kubectl", [...base, "get", "nodes", "-o", "json"])).out);
    return items.length === count && items.every((n) => n.status.conditions.find((c) => c.type === "Ready")?.status === "True");
  });
  return { name, kubeconfig, base, node, inNode: (i, cmd, opts) => docker(["exec", "-i", node(i), "sh", "-c", cmd], opts) };
}
// Restarts a node as a reboot would: the host rule and everything else that lived in its memory is gone.
export async function restart(c, i) {
  await docker(["restart", "-t", "2", c.node(i)]);
  await docker(["exec", c.node(i), "sh", "-c", [OUTSIDE.metadata, OUTSIDE.internet].map((a) => `ip route add ${a}/32 dev eth0`).join("; ")], { allowFail: true });
}
// Another address for the outside container on the lab's network, to be a second visitor.
export async function secondAddress() {
  const { out } = await outside(`a=$(ip -4 route show dev eth0 | sed -n 's/.* src \\([0-9.]*\\).*/\\1/p' | head -1); ip addr add \"\${a%.*}.250/32\" dev eth0 2>/dev/null; echo \"\${a%.*}.250\"`);
  return out.trim();
}
export const outside = (cmd, opts) => docker(["exec", "-i", `${LAB}-outside`, "sh", "-c", cmd], opts);

// k3s's own copy of the Traefik chart, installed the way k3s installs it.
export async function traefik(c, dir, values) {
  const charts = path.join(dir, "charts");
  await docker(["cp", `${c.node(1)}:/var/lib/rancher/k3s/server/static/charts`, charts]);
  const find = (re) => path.join(charts, fs.readdirSync(charts).find((f) => re.test(f)));
  const [image, tag] = tagOf(IMAGES.traefik).split(/:(?=[^:]+$)/);
  const helm = (args) => run("helm", [...args, "--kubeconfig", c.kubeconfig, "--namespace", "kube-system"], { timeout: 90_000 });
  await helm(["install", "traefik-crd", find(/^traefik-crd-/)]);
  // It refuses to install until the API serves all of its resource types.
  await until("Traefik to install", 40, () => helm(["install", "traefik", find(/^traefik-\d/), "--set", `image.registry=docker.io,image.repository=${image},image.tag=${tag},image.pullPolicy=Never`,
    "--set", "providers.kubernetesIngress.publishedService.enabled=true,priorityClassName=system-cluster-critical", ...values.flatMap((v) => ["--set", v])]));
}
