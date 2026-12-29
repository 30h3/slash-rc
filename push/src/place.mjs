// How often somebody may ask, for the services that run on Cloudflare. It counts there for a minute, and keeps nothing.
export const over = async (limit, key) => !!limit && !(await limit.limit({ key })).success;

// Where somebody asks from: an IPv4 address, or the first 64 bits of an IPv6 one. One customer gets all that begin with these.
export function place(ip) {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::"), a = head.split(":"), b = tail ? tail.split(":") : [];
  return [...a, ...Array(Math.max(0, tail === undefined ? 0 : 8 - a.length - b.length)).fill("0"), ...b].slice(0, 4).join(":");
}
