// Who vouches for somebody: GitHub, and Apple once this service has a secret for it. docs/accounts.md says what each of them takes.
//
// on: whether a browser can sign in that way. drawn: whether we have what its button needs, if that takes more than words. start: the address that somebody goes to. finish: who came back, from what the address had that they came back
// with. All that is taken from the answer is a number that never changes, and a name to show if there is one; the rest of it, and the key to their account
// there, is dropped at once.
import { fromB64u, toB64u } from "../../web/encode.js";
import { fingerprint } from "../../lib/cloud/proof.mjs";
import { nameFor } from "./keys.mjs";

const MOST = 256 * 1024;

export class Trouble extends Error { constructor(kind) { super(kind); this.kind = kind; } }

// Why one of them refused, for whoever runs the service and watches `wrangler tail`: its code, or the answer's status, and nothing else of it. No address,
// no name, and none of the sign-in's codes.
const tell = (by, step, code) => console.error(`${by} ${step}: ${/^[a-z0-9_]{1,60}$/.test(String(code)) ? code : "something_else"}`);

// Reads up to so many bytes, and nothing of what is longer.
export async function read(stream, most) {
  const parts = [], reader = stream?.getReader();
  for (let size = 0; reader;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > most) { reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  return new TextDecoder().decode(new Uint8Array(await new Blob(parts).arrayBuffer()));
}

// Asks one of them, and gives what they said to it. If that is nothing they would say, they are away.
async function ask(by, step, url, request, { fetch, patience }) {
  let res, said;
  try {
    res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(patience), ...request, headers: { accept: "application/json", "user-agent": "slash-rc-account", ...request.headers } });
    said = JSON.parse(await read(res.body, MOST));
  } catch { tell(by, step, res ? res.status : "no_answer"); throw new Trouble("away"); }
  if (!said || typeof said !== "object") { tell(by, step, res.status); throw new Trouble("away"); }
  return { ok: res.status === 200, status: res.status, said };
}

// ---------- GitHub ----------

const SITE = "https://github.com", API = "https://api.github.com";
const github = {
  on: (env) => !!env.GITHUB,

  // No scope: the page there says that this gets nothing but what everybody can see.
  start(env, { state, challenge, back }) {
    const { id } = JSON.parse(env.GITHUB);
    return `${env.GITHUB_SITE || SITE}/login/oauth/authorize?${new URLSearchParams({ client_id: id, redirect_uri: back, state, code_challenge: challenge, code_challenge_method: "S256" })}`;
  },

  async finish(env, { code, verifier, back }, outside) {
    const { id, secret } = JSON.parse(env.GITHUB), api = env.GITHUB_API || API, { fetch, wait, patience } = outside;
    const { ok, status, said } = await ask("github", "token", `${env.GITHUB_SITE || SITE}/login/oauth/access_token`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_id: id, client_secret: secret, code, redirect_uri: back, code_verifier: verifier }),
    }, outside);
    const token = said.access_token;
    if (!ok || typeof token !== "string" || !token) {
      tell("github", "token", said.error || status);
      throw new Trouble(said.error === "bad_verification_code" ? "late" : said.error ? "ours" : "away");
    }
    try {
      const { ok, status, said: them } = await ask("github", "user", `${api}/user`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" } }, outside);
      if (!ok || !Number.isSafeInteger(them.id) || them.id < 1 || typeof them.login !== "string") {
        tell("github", "user", ok ? "no_id" : status);
        throw new Trouble("away");
      }
      return { who: String(them.id), name: them.login.replace(/\p{C}+/gu, "").slice(0, 100) || String(them.id) };
    } finally {
      // It has done all that it was for. If GitHub doesn't take it back now, it ends by itself, and nobody has it.
      wait(fetch(`${api}/applications/${encodeURIComponent(id)}/token`, {
        method: "DELETE", redirect: "manual", signal: AbortSignal.timeout(patience), body: JSON.stringify({ access_token: token }),
        headers: { authorization: `Basic ${btoa(`${id}:${secret}`)}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "slash-rc-account" },
      }).then((res) => res.body?.cancel()).catch(() => {}));
    }
  },
};

// ---------- Apple ----------

// The secret APPLE has { team, key, p8, web, app }: the company's team, the ID of its key and the key itself, and for whom it vouches: `web`, a Services ID, is
// this website, and `app`, a bundle ID, the iPhone app. Each of the two is closed without its own. If the secret can't be read, both are, and nothing else.
const APPLE = "https://appleid.apple.com";
const theirs = (env) => { try { return JSON.parse(env.APPLE) || {}; } catch { return {}; } };
const part = (value) => toB64u(new TextEncoder().encode(JSON.stringify(value)));

// That it is us who ask: signed with our key, for one of the two, and good for five minutes.
async function oursFor({ team, key, p8 }, id, sec) {
  const own = await crypto.subtle.importKey("pkcs8", fromB64u(p8), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const text = `${part({ alg: "ES256", kid: key })}.${part({ iss: team, iat: sec, exp: sec + 300, aud: APPLE, sub: id })}`;
  return `${text}.${toB64u(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, own, new TextEncoder().encode(text))))}`;
}

const saidIn = (token) => { try { return JSON.parse(new TextDecoder().decode(fromB64u(token.split(".")[1]))) || {}; } catch { return {}; } };

const apple = {
  on: (env) => !!theirs(env).web,
  inApp: (env) => !!theirs(env).app,
  // Their logo, which build.mjs puts among the files if it is there.
  drawn: async (env) => { try { return (await env.FILES.fetch(new URL("/apple-white.svg", env.ORIGIN), { method: "HEAD" })).ok; } catch { return false; } },

  // No scope: then Apple says neither a name nor an address, and sends people back by a link, as GitHub does. It knows nothing of a verifier, but puts the nonce
  // into its answer, so that does the same: the answer has to be to this sign-in, and not to another one, whose code somebody brought here.
  start: (env, { state, challenge, back }) => `${env.APPLE_SITE || APPLE}/auth/authorize?${new URLSearchParams({ client_id: theirs(env).web, redirect_uri: back, response_type: "code", response_mode: "query", state, nonce: challenge })}`,

  // back: where Apple sent them. Without one the code is the iPhone app's, which got it from the phone itself.
  async finish(env, { code, verifier, back }, outside) {
    const all = theirs(env), id = back ? all.web : all.app, sec = Math.floor(outside.clock() / 1000);
    const { ok, status, said } = await ask("apple", "token", `${env.APPLE_SITE || APPLE}/auth/token`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: id, client_secret: await oursFor(all, id, sec), code, grant_type: "authorization_code", ...(back && { redirect_uri: back }) }).toString(),
    }, outside);
    if (!ok || said.error) {
      tell("apple", "token", said.error || status);
      throw new Trouble(said.error === "invalid_grant" ? "late" : said.error ? "ours" : "away");
    }
    // Its signature isn't checked, because this comes from Apple itself, over TLS, in answer to our question. The keys to check it with would come from the same
    // address, so whoever could forge the one could forge the other. (OpenID Connect Core, 3.1.3.7, allows it for this case, and only for this one: never take
    // such a token from an app or a page.)
    const them = saidIn(said.id_token), nonce = await fingerprint(verifier);
    const right = { iss: them.iss === APPLE, aud: them.aud === id, exp: Number.isSafeInteger(them.exp) && them.exp > sec, nonce: them.nonce === nonce, sub: typeof them.sub === "string" && /^[A-Za-z0-9._-]{1,200}$/.test(them.sub) };
    const wrong = Object.keys(right).find((name) => !right[name]);
    if (wrong) { tell("apple", "token", `wrong_${wrong}`); throw new Trouble("ours"); }
    return { who: them.sub, name: await nameFor(env, { by: "apple", who: them.sub }) };
  },
};

export const PROVIDERS = { github, apple };
export const switchedOn = (env) => Object.keys(PROVIDERS).filter((by) => PROVIDERS[by].on(env));
// Those that a page can offer.
export async function offered(env) {
  const on = switchedOn(env), drawn = await Promise.all(on.map((by) => PROVIDERS[by].drawn?.(env) ?? true));
  return on.filter((_, i) => drawn[i]);
}
