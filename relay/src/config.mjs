// The relay's settings, from its environment. Anything malformed stops it at the start, with the reason.
import { proxyList } from "./limits.mjs";

export const LIMITS = {
  CONNECTIONS: 600, // open at once, in all
  UNKNOWN: 100, // of those, not signed in yet
  CONNECTIONS_PER_ADDRESS: 60, // 0: no limit, for a relay that can't tell addresses apart
  NEW_PER_ADDRESS_PER_MIN: 120, // 0: no limit
  COMPUTERS_PER_NETWORK: 4, // where anybody gets in (mode "open"). 0: no limit, for a relay that can't tell addresses apart
  PHONES_PER_ROOM: 8,
  SIGN_IN_MS: 5000,
  PICKUP_MS: 10000, // for a computer to take a phone's call
  PING_MS: 25000,
  IDLE_MS: 150000, // a joined pair that carries nothing for this long is gone
  BUFFER_BYTES: 256 * 1024, // waiting for one slow reader before the sender is held back
  BUFFERS_BYTES: 48 * 1024 * 1024, // waiting in all
  SLOW_MS: 30000, // held back this long, a slow reader is dropped
  ROOM_BYTES_PER_SEC: 64 * 1024,
  ROOM_BURST_BYTES: 2 * 1024 * 1024,
  ROOM_BYTES_PER_DAY: 256 * 1024 * 1024,
  BYTES_PER_SEC: 1250 * 1000, // forwarded in all: ten megabits
  BURST_BYTES: 8 * 1024 * 1024,
};

export function readConfig(env = process.env) {
  const bad = [];
  const need = (name, re, what) => {
    const v = (env[name] || "").trim();
    if (!re.test(v)) bad.push(`${name} has to be ${what}`);
    return v;
  };
  const number = (name, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) => {
    if (env[name] === undefined || env[name] === "") return fallback;
    const n = Number(env[name]);
    if (!Number.isSafeInteger(n) || n < min || n > max) bad.push(`${name} has to be a whole number${min ? ` from ${min}` : ""}`);
    return n;
  };
  const host = need("RELAY_HOST", /^[a-z0-9.-]+(?::\d{1,5})?$/, "the relay's public host name, as in relay.example.org");
  const origin = need("APP_ORIGIN", /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/, "the app's origin, as in https://app.example.org");
  if (/^http:/.test(origin) && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::|$)/.test(origin)) bad.push("APP_ORIGIN has to be https, except on this computer");
  const limits = Object.fromEntries(Object.entries(LIMITS).map(([k, v]) => [k, number(`LIMIT_${k}`, v, /_PER_(ADDRESS|NETWORK)/.test(k) ? 0 : 1)]));
  for (const k of Object.keys(env)) if (k.startsWith("LIMIT_") && !Object.hasOwn(LIMITS, k.slice(6))) bad.push(`${k} isn't a setting`);
  let proxies = null;
  try { proxies = proxyList(env.TRUSTED_PROXIES); } catch (e) { bad.push(e.message); }
  const header = (env.CLIENT_IP_HEADER || "").trim().toLowerCase();
  if (header && !/^[a-z0-9-]+$/.test(header)) bad.push("CLIENT_IP_HEADER has to be a header's name");
  if (proxies?.size && !header) bad.push("TRUSTED_PROXIES needs CLIENT_IP_HEADER as well: without it everybody would share the limits of one address");
  const config = {
    host, origin, limits, proxies, header,
    bind: env.BIND || "0.0.0.0", port: number("PORT", 8080, 0, 65535), adminPort: number("ADMIN_PORT", 9090, 0, 65535),
    admissionFile: env.ADMISSION_FILE || "", inviteKey: (env.INVITE_PUBLIC_KEY || "").trim(), drainMs: number("DRAIN_SECONDS", 10, 0, 600) * 1000,
  };
  if (bad.length) throw new Error(bad.join("; "));
  return config;
}
