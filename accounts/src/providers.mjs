// Who vouches for somebody. GitHub does today. Another one comes in here, with the same two functions, and docs/accounts.md has what Apple will need.
//
// start: the address that somebody goes to. finish: who came back, from what the address had that they came back with. All that is taken from the
// answer is a number that never changes and a name to show; the rest of it, and the key to their account there, is dropped at once.
const MOST = 256 * 1024;

export class Trouble extends Error { constructor(kind) { super(kind); this.kind = kind; } }

// Why GitHub refused, for whoever runs the service and watches `wrangler tail`: its code, or the answer's status, and nothing else of it. No address,
// no name, and none of the sign-in's codes.
const tell = (step, code) => console.error(`github ${step}: ${/^[a-z0-9_]{1,60}$/.test(String(code)) ? code : "something_else"}`);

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

const SITE = "https://github.com", API = "https://api.github.com";
const github = {
  on: (env) => !!env.GITHUB,

  // No scope: the page there says that this gets nothing but what everybody can see.
  start(env, { state, challenge, back }) {
    const { id } = JSON.parse(env.GITHUB);
    return `${env.GITHUB_SITE || SITE}/login/oauth/authorize?${new URLSearchParams({ client_id: id, redirect_uri: back, state, code_challenge: challenge, code_challenge_method: "S256" })}`;
  },

  async finish(env, { code, verifier, back }, { fetch, wait, patience }) {
    const { id, secret } = JSON.parse(env.GITHUB), api = env.GITHUB_API || API;
    const ask = async (step, url, request) => {
      let res, said;
      try {
        res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(patience), ...request, headers: { accept: "application/json", "user-agent": "slash-rc-account", ...request.headers } });
        said = JSON.parse(await read(res.body, MOST));
      } catch { tell(step, res ? res.status : "no_answer"); throw new Trouble("away"); }
      if (!said || typeof said !== "object") { tell(step, res.status); throw new Trouble("away"); }
      return { ok: res.status === 200, status: res.status, said };
    };
    const { ok, status, said } = await ask("token", `${env.GITHUB_SITE || SITE}/login/oauth/access_token`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_id: id, client_secret: secret, code, redirect_uri: back, code_verifier: verifier }),
    });
    const token = said.access_token;
    if (!ok || typeof token !== "string" || !token) {
      tell("token", said.error || status);
      throw new Trouble(said.error === "bad_verification_code" ? "late" : said.error ? "ours" : "away");
    }
    try {
      const { ok, status, said: them } = await ask("user", `${api}/user`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" } });
      if (!ok || !Number.isSafeInteger(them.id) || them.id < 1 || typeof them.login !== "string") {
        tell("user", ok ? "no_id" : status);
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

export const PROVIDERS = { github };
export const switchedOn = (env) => Object.keys(PROVIDERS).filter((by) => PROVIDERS[by].on(env));
