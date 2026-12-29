// Where this computer stands, as far as a phone is concerned: can one reach it directly?
//
//   home    as it looks, yes
//   doubt   perhaps not. What is said with a pairing code gets one sentence more
//   none    surely not: a server, a workspace in the cloud, or no network. A pairing code would lead nowhere, and nobody would know why
//
// Nothing is asked over the network for this, and no program is started: it goes by the network interfaces, by what the maker of the machine
// wrote into its firmware, by two or three files, and by what the session's own process says of itself (inWorkspace in lib/local.mjs). Whoever has
// set `pairFrom` has arranged a way of their own, and that counts, as long as this computer has an address there.
import fs from "node:fs";
import os from "node:os";
import { CHATS, chatIds } from "./chat/words.mjs";
import { PUBLIC } from "./cloud/public.mjs";
import { addressesIn, connected, isPublic, lanAddresses, realAddresses } from "./net.mjs";

// What the machines of hosting providers say they are, as cloud-init and systemd know them.
const HOSTED = {
  sys_vendor: ["3DS Outscale", "Akamai", "Amazon EC2", "DigitalOcean", "Hetzner", "Linode", "NWCS", "Scaleway", "Tencent Cloud", "Tilaa", "UpCloud", "Vultr", "e24cloud"],
  product_name: ["Alibaba Cloud ECS", "CloudCIX", "CloudSigma", /^CloudStack/, /^Exoscale/, "Google Compute Engine", /^OpenStack (Nova|Compute)$/i],
  chassis_asset_tag: ["7783-7084-3265-9085-8269-3286-77" /* Azure */, "HUAWEICLOUD", /^OpenStack (Nova|Compute)$/i, "OpenTelekomCloud", "OracleCloud.com", "SAP CCloud VM", "Samsung Cloud Platform"],
  bios_version: [/amazon/i], // older machines at Amazon call themselves Xen
};
// Any other virtual machine, as systemd knows them: by such a name, or on Intel's and AMD's processors by a flag that all of them set. One at home can have
// an address in the home network, or one that is only good inside its computer.
const VIRTUAL = /^(QEMU|KVM|VMware|VMW|innotek GmbH|VirtualBox|Xen|HVM domU|Bochs|Parallels|BHYVE|KubeVirt|Apple Virtualization|Hyper-V|Virtual Machine$)/;
const told = (file) => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } };
const firmware = (field) => told(`/sys/class/dmi/id/${field}`);
// Kubernetes begins this file so in every pod with a network of its own. Its variables wouldn't do: they can be in somebody's shell at home, too.
const POD = /^# Kubernetes-managed hosts file\.\s*$/m;
const hosted = (read) => Object.entries(HOSTED).some(([field, names]) => {
  const is = read(field).trim();
  return !!is && names.some((n) => (n instanceof RegExp ? n.test(is) : n === is));
});
const virtual = (read, cpu) => ["sys_vendor", "product_name", "product_version"].some((field) => VIRTUAL.test(read(field).trim())) || /^flags\s*:.* hypervisor( |$)/m.test(cpu());

// Somebody is at this session from somewhere on the internet, so their phone probably is there as well. For the process of the session:
// the daemon was started by some session or other.
export const fromAfar = (env = process.env) => isPublic(String(env.SSH_CONNECTION || "").split(" ")[0]);

// workspace: whether the session runs in one in the cloud.
export function where({ pairFrom = [], workspace = false, nets = os.networkInterfaces(), read = firmware, cpu = () => told("/proc/cpuinfo"), hosts = () => told("/etc/hosts"), exists = fs.existsSync, release = os.release() } = {}) {
  const at = (reach, what) => ({ reach, ...(what ? { what } : {}) }), lan = lanAddresses(nets).length > 0;
  if (pairFrom?.length) {
    if (addressesIn(pairFrom, nets).length || pairFrom.some((c) => /^127\./.test(c))) return at("home"); // the second is for a phone that is a program on this computer
    return at(lan ? "doubt" : "none", connected(nets) ? "pairFrom" : "offline");
  }
  if (workspace) return at("none", "workspace");
  if (POD.test(hosts())) return at("none", "pod");
  const open = realAddresses(nets).some(isPublic);
  if (!lan) return at("none", open ? "public" : connected(nets) ? "apart" : "offline");
  if (hosted(read)) return at("none", "server");
  if (open) return at("doubt", "open");
  if (exists("/.dockerenv") || exists("/run/.containerenv")) return at("doubt", "container");
  if (/microsoft/i.test(release)) return at("doubt", "wsl");
  if (virtual(read, cpu)) return at("doubt", "machine");
  return at("home");
}

// ---- what people are told, in every tool and in the terminal. name: what somebody types there, "/slash-rc" in most.

const REFUSED = "and slash-rc refuses every request from the internet.";
const WHY = {
  offline: "This computer isn't connected to a network, so a phone can't reach it.",
  apart: "A phone can't reach this computer directly: it has no IPv4 address in a home network.",
  server: `A phone can't reach this computer directly: it's a server, not on your home network, ${REFUSED}`,
  public: `A phone can't reach this computer directly: its only address is one on the internet, ${REFUSED}`,
  workspace: `A phone can't reach this session directly: it runs in the cloud, not on your home network, ${REFUSED}`,
  pod: `A phone can't reach this session directly: it runs in a container of a cluster, not on your home network, ${REFUSED}`,
  pairFrom: "A phone can't reach this computer directly: none of its addresses is in `pairFrom`. Is the VPN on?",
};
export const README = "github.com/30h3/slash-rc";

export const why = (what) => WHY[what] || WHY.server;

// cloud: whether slash-rc Cloud is set up here. chats: which chat apps are. said: they have just been told that Cloud isn't. open: see public.mjs.
export function outOfReach(what, name, { cloud = false, chats = [], said = false, open = PUBLIC } = {}) {
  if (what === "offline") return [why(what)];
  const [first, ...rest] = chatIds();
  return [
    why(what),
    "What works from here:",
    ...(cloud ? [`- ${name} cloud: the slash-rc app on your phone, through slash-rc Cloud.`] : []),
    ...chats.map((id) => `- ${name} ${id}: ${CHATS[id]}, without Cloud.`),
    ...(chats.length || !first ? [] : [`- ${name} ${first}: a chat app, without Cloud.${rest.length ? ` The same with ${rest.join(", ").replace(/, ([^,]*)$/, " and $1")}.` : ""}`]),
    `- Your own VPN, without Cloud: "On a server" in the README says how, ${README}`,
    ...(cloud || said ? [] : [`- Not from here: the slash-rc app on your phone without a VPN. That takes slash-rc Cloud, ${open ? "and its addresses in config.json aren't complete" : "which has no public service yet"}.`]),
    ...(what === "pairFrom" ? [] : ["If that's wrong, set `pairFrom` in config.json to the networks that your phone and this computer are on. The same part of the README has an example."]),
  ];
}

// With a pairing code: how far it reaches. cloud, chats: as above. afar: see fromAfar.
const BUT = {
  container: "This runs in a container, so your phone may not get to it.",
  wsl: "This runs in WSL, so your phone may not get to it.",
  machine: "This runs in a virtual machine, so your phone may not get to it.",
};
export function howFar({ reach, what } = {}, name, { cloud = false, chats = [], afar = false } = {}) {
  const [first] = chatIds();
  const ways = [...(cloud ? [`${name} cloud`] : []), ...(chats.length ? chats.map((id) => `${name} ${id}`) : first ? [`a chat app, as in ${name} ${first}`] : [])];
  const other = [ways.slice(0, -1).join(", "), ...ways.slice(-1)].filter(Boolean).join(" or ");
  if (what === "pairFrom" && !afar) return `None of this computer's addresses is in \`pairFrom\`. Is the VPN on?${other ? ` Without it, it takes ${other}.` : ""}`;
  return reach === "doubt" || afar
    ? `${(!afar && BUT[what]) || "If your phone isn't on the same network as this computer, the code won't open there."}${other ? ` Then it takes ${other}.` : ""}`
    : `Once paired, your phone gets here on this network and over your own VPN.${other ? ` From anywhere else it takes ${other}.` : ""}`;
}
