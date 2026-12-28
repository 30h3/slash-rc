// Where this computer stands, as far as a phone is concerned: can one reach it directly?
//
//   home    as it looks, yes
//   doubt   perhaps not. What is said with a pairing code gets one sentence more
//   none    surely not: a server, a workspace in the cloud, or no network. A pairing code would lead nowhere, and nobody would know why
//
// Nothing is asked over the network for this, and no program is started: it goes by the network interfaces, by what the maker of the machine
// wrote into its firmware, by two or three files, and by what the session's own process says of itself (inWorkspace in lib/local.mjs). Whoever has
// set `pairFrom` has arranged a way of their own, and that counts.
import fs from "node:fs";
import os from "node:os";
import { CHATS, chatIds } from "./chat/words.mjs";
import { isPublic, lanAddresses, realAddresses } from "./net.mjs";

// What the machines of hosting providers say they are, as cloud-init and systemd know them. A virtual machine at home says QEMU, VMware
// or Hyper-V, and isn't in here.
const HOSTED = {
  sys_vendor: ["3DS Outscale", "Akamai", "Amazon EC2", "DigitalOcean", "Hetzner", "Linode", "NWCS", "Scaleway", "Tilaa", "UpCloud", "Vultr", "e24cloud"],
  product_name: ["Alibaba Cloud ECS", "CloudCIX", "CloudSigma", /^CloudStack/, /^Exoscale/, "Google Compute Engine", /^OpenStack (Nova|Compute)$/i],
  chassis_asset_tag: ["7783-7084-3265-9085-8269-3286-77" /* Azure */, "HUAWEICLOUD", /^OpenStack (Nova|Compute)$/i, "OpenTelekomCloud", "OracleCloud.com", "SAP CCloud VM", "Samsung Cloud Platform"],
  bios_version: [/amazon/i], // older machines at Amazon call themselves Xen
};
const told = (file) => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } };
const firmware = (field) => told(`/sys/class/dmi/id/${field}`);
// Kubernetes begins this file so in every pod with a network of its own. Its variables wouldn't do: they can be in somebody's shell at home, too.
const POD = /^# Kubernetes-managed hosts file\.\s*$/m;
const hosted = (read) => Object.entries(HOSTED).some(([field, names]) => {
  const is = read(field).trim();
  return !!is && names.some((n) => (n instanceof RegExp ? n.test(is) : n === is));
});

// Somebody is at this session from somewhere on the internet, so their phone probably is there as well. For the process of the session:
// the daemon was started by some session or other.
export const fromAfar = (env = process.env) => isPublic(String(env.SSH_CONNECTION || "").split(" ")[0]);

// workspace: whether the session runs in one in the cloud.
export function where({ pairFrom = [], workspace = false, nets = os.networkInterfaces(), read = firmware, hosts = () => told("/etc/hosts"), exists = fs.existsSync, release = os.release() } = {}) {
  const at = (reach, what) => ({ reach, ...(what ? { what } : {}) });
  if (pairFrom?.length) return at("home");
  if (workspace) return at("none", "workspace");
  if (POD.test(hosts())) return at("none", "pod");
  const open = realAddresses(nets).some(isPublic);
  if (!lanAddresses(nets).length) return at("none", open ? "public" : "offline");
  if (hosted(read)) return at("none", "server");
  if (open) return at("doubt", "open");
  if (exists("/.dockerenv") || exists("/run/.containerenv")) return at("doubt", "container");
  if (/microsoft/i.test(release)) return at("doubt", "wsl");
  return at("home");
}

// ---- what people are told, in every tool and in the terminal. name: what somebody types there, "/slash-rc" in most.

const WHY = {
  offline: "This computer isn't connected to a network, so a phone can't reach it.",
  server: "A phone can't reach this computer directly: it's a server, not on your home network, and slash-rc never opens a door to the internet.",
  public: "A phone can't reach this computer directly: its only address is one on the internet, and slash-rc never opens a door there.",
  workspace: "A phone can't reach this session directly: it runs in the cloud, not on your home network, and slash-rc never opens a door to the internet.",
  pod: "A phone can't reach this session directly: it runs in a container of a cluster, not on your home network, and slash-rc never opens a door to the internet.",
};
export const README = "github.com/30h3/slash-rc";

export const why = (what) => WHY[what] || WHY.server;

// cloud: whether slash-rc Cloud is set up here. chats: which chat apps are.
export function outOfReach(what, name, { cloud = false, chats = [] } = {}) {
  if (what === "offline") return [why(what)];
  const [first, ...rest] = chatIds();
  return [
    why(what),
    "What works from here:",
    ...(cloud ? [`- ${name} cloud: the slash-rc app on your phone, through slash-rc Cloud.`] : []),
    ...chats.map((id) => `- ${name} ${id}: ${CHATS[id]}, without Cloud.`),
    ...(chats.length || !first ? [] : [`- ${name} ${first}: a chat app, without Cloud.${rest.length ? ` The same with ${rest.join(", ").replace(/, ([^,]*)$/, " and $1")}.` : ""}`]),
    `- Your own VPN, without Cloud: "On a server" in the README says how, ${README}`,
    ...(cloud ? [] : ["- Not from here: the slash-rc app on your phone without a VPN. That takes slash-rc Cloud, which has no public service yet."]),
  ];
}

// With a pairing code: how far it reaches. afar: see fromAfar.
export function howFar({ reach } = {}, name, { cloud = false, afar = false } = {}) {
  const [chat] = chatIds(), other = [...(cloud ? [`${name} cloud`] : []), ...(chat ? [`a chat app, as in ${name} ${chat}`] : [])].join(" or ");
  return reach === "doubt" || afar
    ? `If your phone isn't on the same network as this computer, the code won't open there.${other ? ` Then it takes ${other}.` : ""}`
    : `It works on this network and over your own VPN.${other ? ` From anywhere else it takes ${other}.` : ""}`;
}
