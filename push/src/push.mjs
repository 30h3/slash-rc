// The push service of slash-rc's iPhone app.
//
// Apple takes a notification for an app only from whoever made the app, so a computer can't send one itself, as it does to a browser. This
// passes it on. To the computer it is one more push service (RFC 8030, RFC 8292), and like the browsers' own it learns that something was
// sent to a phone, when, and from which address, and which of three sentences it is. Nothing else can get through: the sentences are written
// here, and a request with content is refused.
//
// It keeps nothing, and it logs nothing. Where a notification goes is in the address that the computer was given, sealed by the phone for
// this server alone, along with the key that this computer signs with. So the computer doesn't learn it, and a copy of the address is of no
// use to anybody else. docs/push.md has the format.
import { fromB64u, toB64u } from "../../web/encode.js";
import { p256 } from "../vendor/p256.js";
import { over, place } from "./place.mjs";

const DAY_MS = 86400e3, FIRST_DAY = Date.UTC(2026, 0, 1);
const GOOD_DAYS = 45; // for an address. The app makes a new one whenever it is connected and this one is a week old
const LONGEST_SEC = 3600; // how long Apple may keep one for a phone that is off
const TOKEN_MS = 30 * 60e3; // Apple wants a new one after 20 minutes at the earliest, and after 60 at the latest
const APPLE = { production: "https://api.push.apple.com", development: "https://api.sandbox.push.apple.com" };
const GONE = new Set(["BadDeviceToken", "ExpiredToken", "Unregistered"]); // about this phone. What else Apple may not like can be put right here
// What a phone shows, by the word behind its address. None of them has a name in it.
const SAYS = { "": "A session needs your attention.", shared: "Someone shared a session with you.", suggested: "Someone suggested something for a session." };
// And which of them an address is good for, by its kind: 1 for a computer of the person's own, 2 for one where they are a guest. The phone has sealed it as one of the
// two, so nobody can make the other out of it.
const MAY = { 1: ["", "shared", "suggested"], 2: ["shared"] };
const ABOUT = "This passes notifications on to slash-rc's iPhone app: that a session needs somebody, and nothing about it. https://slash-rc.ai\n";

const utf8 = (s) => new TextEncoder().encode(s);
const join = (...parts) => new Uint8Array(parts.flatMap((p) => [...p]));
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const parsed = (part) => JSON.parse(new TextDecoder().decode(fromB64u(part)));
const EC = (name) => ({ name, namedCurve: "P-256" }), SIGNED = { name: "ECDSA", hash: "SHA-256" };
const say = (status, text = null) => new Response(text, { status, headers: { "cache-control": "no-store", ...(text && { "content-type": "text/plain; charset=utf-8" }) } });

// env: SEAL and APPLE, as keys.mjs prints them; PLACES and PHONES, which limit how often. Beside SEAL there can be SEAL_2 and so on, while a
// new key takes the place of an old one. apple(url, request) sends to Apple.
export async function handle(request, env, { now = Date.now(), apple = (...a) => fetch(...a) } = {}) {
  const { origin, pathname } = new URL(request.url);
  if (pathname === "/") return say(200, ABOUT);
  const [, kind, sealed, what = ""] = /^\/([12])\/([A-Za-z0-9_-]{100,700})(?:\/(shared|suggested))?$/.exec(pathname) ?? [];
  if (!sealed) return say(404);
  if (request.method !== "POST") return say(405);
  const ttl = /^\d{1,9}$/.exec(request.headers.get("ttl") || "")?.[0];
  if (ttl === undefined) return say(400, "TTL is missing.\n");
  if (await hasContent(request)) return say(413, "No content, please.\n");
  const key = await signer(request.headers.get("authorization") || "", origin, now).catch(() => null);
  if (!key) return say(403);
  const to = await open(sealed, seals(env), kind).catch(() => null), today = Math.floor((now - FIRST_DAY) / DAY_MS);
  if (!to || hex(to.whose) !== hex(await digest(key))) return say(403);
  if (!MAY[kind].includes(what)) return say(403);
  if (to.day > today + 1 || today - to.day > GOOD_DAYS || to.phone.length < 16) return say(410);
  // Counted only now, so that nobody uses up what a neighbour has by sending nonsense. First for each computer and phone, so that one which was
  // unpaired, and has only the copy of an address, can't drown out the others at its place.
  if (await over(env.PHONES, hex(await digest(join(to.whose, to.phone)))) || await over(env.PLACES, place(request.headers.get("cf-connecting-ip") || ""))) return say(429);
  return pass(to, what, Math.min(ttl, LONGEST_SEC), env, now, apple);
}

async function hasContent(request) {
  if (Number(request.headers.get("content-length") || 0) > 0) return true;
  const { value } = (await request.body?.getReader().read()) || {};
  return !!value?.length;
}

// By their numbers. If two have the same by mistake, the one in SEAL counts, which phones already have.
const seals = (env) => Object.assign({}, ...Object.keys(env).filter((name) => /^SEAL(_\d+)?$/.test(name)).sort().reverse().map((name) => JSON.parse(env[name])));

// The key that this request is signed with, if it is meant for this server and is of today.
async function signer(header, origin, now) {
  const { t, k } = Object.fromEntries(header.replace(/^vapid /i, "").split(",").map((p) => p.trim().split("=")));
  const [head, claims, signature] = t.split("."), key = fromB64u(k), { aud, exp } = parsed(claims);
  if (parsed(head).alg !== "ES256" || aud !== origin || !(exp * 1000 > now && exp * 1000 <= now + DAY_MS)) return null;
  const own = await crypto.subtle.importKey("raw", key, EC("ECDSA"), false, ["verify"]);
  return (await crypto.subtle.verify(SIGNED, own, fromB64u(signature), utf8(`${head}.${claims}`))) ? key : null;
}

const digest = async (key) => new Uint8Array(await crypto.subtle.digest("SHA-256", key)).subarray(0, 16);

// What both sides make of the phone's key and this server's: the key and the nonce of one address, as each has a phone's key of its own.
async function secret(own, other, phones, servers, kind) {
  const both = await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", other, EC("ECDH"), true, []) }, own, 256);
  const from = await crypto.subtle.importKey("raw", both, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: join(phones, servers), info: utf8(`slash-rc push ${kind}`) }, from, 44 * 8);
  return { key: await crypto.subtle.importKey("raw", bits.slice(0, 32), "AES-GCM", false, ["encrypt", "decrypt"]), iv: new Uint8Array(bits, 32) };
}

export async function open(sealed, keys, kind = "1") {
  const all = fromB64u(sealed), jwk = keys[all[0]], phones = all.subarray(1, 66);
  const own = await crypto.subtle.importKey("jwk", jwk, EC("ECDH"), false, ["deriveBits"]);
  const { key, iv } = await secret(own, phones, phones, join([4], fromB64u(jwk.x), fromB64u(jwk.y)), kind);
  const said = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, all.subarray(66)));
  return { where: said[0] ? "development" : "production", day: said[1] * 256 + said[2], whose: said.subarray(3, 19), mark: said.subarray(19, 27), phone: said.subarray(27) };
}

// Apple turns a sender away whose token changes more often than every 20 minutes, and this runs at many of Cloudflare's places at once. So all of
// them come to the same one: of the last full half hour, and with a signature that has nothing random in it (RFC 6979).
p256.Point.BASE.precompute(1); // for a first signature in 3 ms instead of 13. There is only one in half an hour
const tokens = new Map(); // Apple's key id -> { iat, token }
async function bearer({ team }, { id, key }, now) {
  const iat = (Math.floor(now / TOKEN_MS) * TOKEN_MS) / 1000;
  if (tokens.get(id)?.iat === iat) return tokens.get(id).token;
  const own = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(key.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0)), EC("ECDSA"), true, ["sign"]);
  const said = [{ alg: "ES256", kid: id }, { iss: team, iat }].map((v) => toB64u(utf8(JSON.stringify(v)))).join(".");
  const token = `${said}.${toB64u(p256.sign(utf8(said), fromB64u((await crypto.subtle.exportKey("jwk", own)).d)))}`;
  tokens.set(id, { iat, token });
  return token;
}

// The mark is the phone's own, for the computer that it gave this address: so a tap opens the right one. Two computers have a notification each, and so
// has each of the sentences: "needs your attention" isn't replaced by one that can wait.
async function pass({ where, phone, mark }, what, ttl, env, now, apple) {
  const ours = JSON.parse(env.APPLE), key = ours.keys[where], at = toB64u(mark);
  if (!key) return say(503);
  let res;
  try {
    res = await apple(`${env.APPLE_AT || APPLE[where]}/3/device/${hex(phone)}`, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(10e3),
      headers: { authorization: `bearer ${await bearer(ours, key, now)}`, "apns-topic": ours.topic, "apns-push-type": "alert", "apns-priority": "10", "apns-expiration": String(ttl && Math.floor(now / 1000) + ttl), "apns-collapse-id": what ? `${at}-${what}` : at },
      body: JSON.stringify({ aps: { alert: { title: "slash-rc", body: SAYS[what] }, sound: "default", "thread-id": "slash-rc" }, at }),
    });
  } catch {
    return say(503);
  }
  if (res.status === 200) return new Response(null, { status: 201, headers: { ttl: String(ttl), "cache-control": "no-store" } });
  const { reason } = await res.json().catch(() => ({}));
  return say(res.status === 410 || GONE.has(reason) ? 410 : res.status === 429 ? 429 : 503);
}

export default { fetch: (request, env) => handle(request, env) };
