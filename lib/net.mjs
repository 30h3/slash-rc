// Who may talk to the daemon, and under which names it answers.
//
// The phone app is never meant to be reachable from the internet. Whatever
// address the server binds to, a request is refused unless it comes from a
// private, VPN or loopback address. A router port-forward therefore gets
// nothing. Pairing is narrower still: only from this machine's own LANs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { isIPv4, isIPv6 } from "node:net";
import os from "node:os";

const V4_PRIVATE = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "169.254.0.0/16", "100.64.0.0/10"];
const V6_PRIVATE = ["::1/128", "fc00::/7", "fe80::/10"];

// Interfaces that are tunnels, not a LAN: a phone on the VPN may use the app but not pair through it.
const TUNNEL = /^(utun|tun|tap|wg|wt\d|tailscale|nebula|nordlynx|proton\d|CloudflareWARP|cscotun|gpd\d|ham\d|zt|feth|ipsec|ppp|gif|stf|awdl|llw|anpi|lo)/;

// Networks inside this computer, for its containers and virtual machines. No phone is on one, and a server has them as well. Unless the way out of this
// computer leads over it: then somebody has put their home network onto that bridge.
const INSIDE = /^(docker|br-[0-9a-f]{12}$|veth|virbr|cni|flannel|cali|podman|lxcbr|lxdbr|incusbr)/;
const wayOut = () => { // Linux writes it down, so no program is needed. Elsewhere there are no such bridges
  try { return fs.readFileSync("/proc/net/route", "utf8").split("\n").slice(1).map((l) => l.split("\t")).filter((r) => r[1] === "00000000" && r[7] === "00000000").map((r) => r[0]); } catch { return []; }
};
const inside = (name) => INSIDE.test(name) && !wayOut().includes(name);

export function normalizeIp(ip) {
  const s = String(ip || "").trim();
  const m = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  return (m ? m[1] : s).replace(/%.*$/, "");
}

function v4ToInt(ip) {
  const p = ip.split(".").map((n) => (/^\d{1,3}$/.test(n) ? Number(n) : 256));
  if (p.length !== 4 || p.some((n) => n > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

function v6ToBig(ip) {
  let s = ip.toLowerCase();
  if (s.includes(".")) {
    // embedded IPv4 tail
    const at = s.lastIndexOf(":");
    const v4 = v4ToInt(s.slice(at + 1));
    if (v4 === null) return null;
    s = `${s.slice(0, at)}:${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const parts = [...head, ...Array(fill).fill("0"), ...tail];
  if (parts.length !== 8) return null;
  let n = 0n;
  for (const h of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(h)) return null;
    n = (n << 16n) + BigInt(parseInt(h, 16));
  }
  return n;
}

// The number behind the slash. Without a slash it is that one address. Anything but a number, and the entry matches nobody: people write these by
// hand, and "10.0.0.0/" read as /0 would be the whole internet.
const bitsOf = (text, all) => (text === undefined ? all : /^\d{1,3}$/.test(text) && Number(text) <= all ? Number(text) : null);

export function inCidr(ip, cidr) {
  const addr = normalizeIp(ip);
  const [base, text] = String(cidr).replace(/\s/g, "").split("/");
  const v6 = base.includes(":"), bits = bitsOf(text, v6 ? 128 : 32);
  if (v6 !== addr.includes(":") || bits === null) return false;
  if (!v6) {
    const a = v4ToInt(addr), b = v4ToInt(base);
    if (a === null || b === null) return false;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((a & mask) >>> 0) === ((b & mask) >>> 0);
  }
  const a = v6ToBig(addr), b = v6ToBig(base);
  if (a === null || b === null) return false;
  const mask = ((1n << 128n) - 1n) ^ ((1n << BigInt(128 - bits)) - 1n);
  return (a & mask) === (b & mask);
}

// Addresses that aren't somewhere on the public internet: private, shared, loopback, link-local (cloud metadata services
// too), test, benchmark, multicast and reserved ranges.
const V4_SPECIAL = ["0.0.0.0/8", ...V4_PRIVATE, "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3"];
const V6_SPECIAL = ["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"];

export function isPublic(ip) {
  const a = normalizeIp(ip);
  if (isIPv4(a)) return !V4_SPECIAL.some((c) => inCidr(a, c));
  if (!isIPv6(a)) return false;
  if (inCidr(a, "64:ff9b::/96")) { // an IPv4 address, reached through a NAT64 gateway
    const v4 = Number(v6ToBig(a) & 0xffffffffn);
    return isPublic([24, 16, 8, 0].map((n) => (v4 >>> n) & 255).join("."));
  }
  return inCidr(a, "2000::/3") && !V6_SPECIAL.some((c) => inCidr(a, c));
}

export const isPrivate = (ip) => [...V4_PRIVATE, ...V6_PRIVATE].some((c) => inCidr(ip, c));

export function allowed(ip, extra = []) {
  return isPrivate(ip) || extra.some((c) => inCidr(ip, c));
}

function cidrOf(address, netmask) {
  if (!address.includes(":")) {
    const m = v4ToInt(netmask);
    const bits = m === null ? 32 : m.toString(2).replace(/0+$/, "").length;
    const a = v4ToInt(address);
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    const net = ((a & mask) >>> 0);
    return `${[net >>> 24, (net >>> 16) & 255, (net >>> 8) & 255, net & 255].join(".")}/${bits}`;
  }
  return null;
}

// The LANs a phone may pair from: the IPv4 subnets of this machine's physical, private interfaces.
export function lanSubnets(nets = os.networkInterfaces()) {
  const out = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (TUNNEL.test(name) || inside(name)) continue;
    for (const a of addrs || []) {
      if (a.internal || a.family !== "IPv4" || !isPrivate(a.address) || inCidr(a.address, "169.254.0.0/16")) continue;
      const c = cidrOf(a.address, a.netmask);
      if (c && !out.includes(c)) out.push(c);
    }
  }
  return out;
}

// The addresses of this machine's physical interfaces: what a phone next to it could reach.
export const realAddresses = (nets = os.networkInterfaces()) => Object.entries(nets)
  .flatMap(([name, addrs]) => (TUNNEL.test(name) || inside(name) ? [] : addrs || [])).filter((a) => !a.internal).map((a) => a.address);

export const lanAddresses = (nets) => realAddresses(nets).filter((a) => isIPv4(a) && isPrivate(a) && !inCidr(a, "169.254.0.0/16"));

// Whether this machine has any address that leads somewhere, over a VPN or out of a container too.
export const connected = (nets = os.networkInterfaces()) => Object.values(nets).flat().some((a) => !a.internal && !["169.254.0.0/16", "fe80::/10"].some((c) => inCidr(a.address, c)));

// This machine's own IPv4 addresses in one of these networks.
export const addressesIn = (from, nets = os.networkInterfaces()) => Object.values(nets).flat().filter((a) => !a.internal && isIPv4(a.address) && from.some((c) => inCidr(a.address, c))).map((a) => a.address);

// A phone may pair from the home network, or from where config.json says.
export const mayPair = (ip, pairFrom = []) => (pairFrom?.length ? pairFrom : lanSubnets()).some((c) => inCidr(ip, c));

// What has one of this computer's own addresses was sent by something that runs on it. Node leaves out those of a network card without a cable, and of a
// bridge that nothing is on. Linux writes all of them down.
const written = () => {
  try { return [...fs.readFileSync("/proc/net/fib_trie", "utf8").matchAll(/\|-- (\S+)\n\s+\/32 host LOCAL/g)].map((m) => m[1]); } catch { return []; }
};
const isOwn = (ip) => inCidr(ip, "127.0.0.0/8") || Object.values(os.networkInterfaces()).flat().some((a) => inCidr(ip, normalizeIp(a.address))) || written().includes(normalizeIp(ip));

// Where a request comes from: "home", where a phone may pair as well. "here", this computer itself, whatever `pairFrom` says of its addresses: any
// program on it can have sent that. Or "" for anywhere else, a VPN for example. Only 127.… in `pairFrom` makes "here" a home, for the phones in our tests.
export function placeOf(ip, pairFrom = []) {
  if (!isOwn(ip)) return mayPair(ip, pairFrom) ? "home" : "";
  return inCidr(ip, "127.0.0.0/8") && pairFrom?.some((c) => /^127\./.test(c) && inCidr(ip, c)) ? "home" : "here";
}

// Whether config.json lets phones in that come from here: by way of a proxy, or of a VPN that ends in a program on this computer. Only what says 127.…
// counts. The computer's address at home lies in every network that somebody writes down for their phones.
export const fromHere = (ip, allowFrom = []) => inCidr(ip, "127.0.0.0/8") && allowFrom.some((c) => /^127\./.test(c) && inCidr(ip, c));

// Asks one of the system's own tools. Where these are isn't in every PATH: not in cron's, for one.
const ask = (tool, ...args) => execFileSync(tool, args, {
  encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000,
  env: { ...process.env, PATH: [process.env.PATH, "/usr/sbin", "/sbin"].filter(Boolean).join(":") },
});

export function hostNames(extra = []) {
  const names = new Set(["localhost", ...extra.filter(Boolean)]);
  const h = os.hostname();
  if (h) {
    names.add(h);
    if (!h.includes(".")) names.add(`${h}.local`);
  }
  if (process.platform === "darwin") {
    try {
      const local = ask("scutil", "--get", "LocalHostName").trim();
      if (local) names.add(`${local}.local`);
    } catch {
      /* no LocalHostName set */
    }
  }
  return [...names].filter((n) => /^[A-Za-z0-9.-]+$/.test(n));
}

// The interface the default route leaves by, e.g. "en8". A Home Screen app stays tied to the address it was added
// from, so with Wi-Fi and Ethernet both up, the QR code should name the one the computer actually uses.
function defaultInterface() {
  try {
    if (process.platform === "darwin") return ask("route", "-n", "get", "default").match(/interface:\s*(\S+)/)?.[1] || null;
    return ask("ip", "route", "show", "default").match(/\bdev\s+(\S+)/)?.[1] || null;
  } catch {
    return null;
  }
}

// The name a phone should open: the mDNS name works on most home networks; the address always does. from: where phones may pair from, if
// somebody has set that. On a server it can be their VPN alone, and then the address there is the one to open.
export function preferredHost(from = [], nets = os.networkInterfaces()) {
  const names = hostNames().filter((n) => n.endsWith(".local"));
  const lan = lanAddresses(nets);
  const viaDefault = (nets[defaultInterface()] || []).find((a) => lan.includes(a.address))?.address;
  const all = [...(viaDefault ? [viaDefault] : []), ...lan];
  const mine = from?.length ? addressesIn(from, nets) : [], asked = all.find((a) => mine.includes(a)) || mine[0];
  return { name: names[0] || null, address: asked || all[0] || "127.0.0.1" };
}
