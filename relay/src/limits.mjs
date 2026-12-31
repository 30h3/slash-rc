// Budgets, and what is known of somebody who connects: where from, what they say first, and with which key.
import net from "node:net";

// A budget that refills at `rate` a second up to `burst`. take() may overdraw it, and says how long until it's level.
export class Bucket {
  constructor(rate, burst) {
    Object.assign(this, { rate, burst, left: burst, at: performance.now() });
  }
  refill() {
    const now = performance.now();
    this.left = Math.min(this.burst, this.left + ((now - this.at) / 1000) * this.rate);
    this.at = now;
  }
  take(n) {
    this.refill();
    this.left -= n;
    return this.wait();
  }
  // The same for whoever is turned away without it: it costs only what it gives. Whether there was enough.
  pay(n) {
    this.refill();
    if (this.left < n) return false;
    this.left -= n;
    return true;
  }
  // How long until there are n.
  until(n) {
    this.refill();
    return Math.max(0, ((n - this.left) / this.rate) * 1000);
  }
  // Another size, with what is in it.
  resize(rate, burst) {
    this.refill();
    Object.assign(this, { rate, burst, left: Math.min(this.left, burst) });
  }
  wait() {
    this.refill();
    return this.left >= 0 ? 0 : (-this.left / this.rate) * 1000;
  }
  get full() {
    this.refill();
    return this.left >= this.burst;
  }
}

// JSON from somebody nobody knows yet. What is said that early is flat, and text with many brackets isn't even read, which gives undefined:
// deeply nested text can take over Node 26 before 26.15.1 (CVE-2026-143945).
export const strangerJSON = (text) => (text.match(/[[{]/g)?.length > 8 ? undefined : JSON.parse(text));

// Five numbers look like a public key, but there's no private one for them: the points of the curve that come to nothing when they are added up
// eight times. For those, older versions of OpenSSL (Node 20 has one) take signatures that anybody can write.
const P = 2n ** 255n - 19n, EIGHTH = 2707385501144840649318225287225658788936804267575313519463743609750303402022n, NOBODYS = new Set([0n, 1n, P - 1n, EIGHTH, P - EIGHTH]);
export const isNobodys = (key) => NOBODYS.has((BigInt(`0x${Buffer.from(key, "base64url").reverse().toString("hex")}`) % 2n ** 255n) % P);

const v4 = (ip) => ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "");

// Addresses that share a limit: an IPv4 address, or an IPv6 /64, which is what one customer gets.
export function addressKey(text) {
  const ip = v4(String(text || ""));
  if (net.isIPv4(ip)) return ip;
  if (!net.isIPv6(ip)) return "unknown";
  const [head, tail = ""] = ip.split("%")[0].toLowerCase().split("::");
  const a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  const all = ip.includes("::") ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b] : a;
  return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":");
}

// The network such an address belongs to, as large as one party may well hold: an IPv4 /24 or an IPv6 /48.
export const networkOf = (key) => (key.includes(":") ? key.split(":").slice(0, 3).join(":") : key.split(".").slice(0, 3).join("."));

// Which addresses are the proxies in front of the relay, from a comma-separated list of addresses and CIDRs.
export function proxyList(text) {
  const list = new net.BlockList();
  let size = 0;
  for (const entry of String(text || "").split(",").map((x) => x.trim()).filter(Boolean)) {
    const [ip, bits] = entry.split("/");
    const family = net.isIPv4(ip) ? "ipv4" : net.isIPv6(ip) ? "ipv6" : null;
    const max = family === "ipv4" ? 32 : 128;
    const n = bits === undefined ? max : Number(bits);
    if (!family || !Number.isInteger(n) || n < 0 || n > max) throw new Error(`TRUSTED_PROXIES: "${entry}" isn't an address or a CIDR`);
    if (n === 0) throw new Error("TRUSTED_PROXIES: a /0 would let every client choose its own address");
    list.addSubnet(ip, n, family);
    size++;
  }
  return { size, has: (ip) => size > 0 && net.isIP(v4(ip)) > 0 && list.check(v4(ip), net.isIPv4(v4(ip)) ? "ipv4" : "ipv6") };
}

// The client's address. The header counts only on a connection from a trusted proxy. In a list, each proxy adds the address it
// saw at the end, so the client is the last one that isn't a trusted proxy; anything before that is only what it claimed.
export function clientAddress(req, { proxies, header }) {
  const direct = v4(req.socket.remoteAddress || "");
  if (!header || !proxies.has(direct)) return direct;
  const said = String(req.headers[header] || "").split(",").map((x) => v4(x.trim())).filter(Boolean);
  for (const ip of said.reverse()) {
    if (!net.isIP(ip)) return direct;
    if (!proxies.has(ip)) return ip;
  }
  return direct;
}
