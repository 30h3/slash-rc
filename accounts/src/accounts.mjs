// The account service of slash-rc Cloud: who may use it, and with which computers. docs/accounts.md describes it.
//
// Nothing in here can open a session. What it gives out lets a computer onto the relay, which can't read what it passes along; a session
// is opened by the keys that a computer and a phone gave each other, and those never come here.
//
// It keeps what the files in migrations/ list. It logs nothing but the error code of GitHub or Apple when that one refuses it (providers.mjs). Pages
// change something only by a form of our own, and have no script.
import { isKey, randomId } from "../../web/encode.js";
import { wordsOf } from "../../lib/cloud/names.mjs";
import { fingerprint } from "../../lib/cloud/proof.mjs";
import { handleOf } from "../../web/guest.js";
import { over, place } from "../../push/src/place.mjs";
import * as pages from "./pages.mjs";
import { isUnfit } from "./handles.mjs";
import { isSigned, linkFor, linkOf, looksSigned, markOf, passFor, pickerOf, seal, strangerOf, ticketFor, unseal } from "./keys.mjs";
import { PROVIDERS, Trouble, offered, read, switchedOn } from "./providers.mjs";
import { DAY, DAYS, MOST, Store } from "./store.mjs";

const LONGEST = 4096; // of what somebody sends, and of one thing that is said at a door
const FLOW_SEC = 600; // for signing in at GitHub or Apple and coming back
const OFF_SEC = 300; // by how much a computer's clock may be wrong
// At a door: how long a request waits at most, and how often it looks meanwhile. At first often, because somebody who has just been told something mostly
// hears more at once, and then less often. Each look is one query and some CPU time, and the free plan has little of both for one request.
const WAIT_SEC = 25, OFTEN = 10, OFTEN_MS = 400, SELDOM_MS = 1400, LOOKS = 40;
const FIRST = 44; // characters of what a device says first on a visit (comes() in web/door.js). Nothing else is a visit
const isVerifier = (v) => typeof v === "string" && /^[A-Za-z0-9._~-]{43,128}$/.test(v);
const isSecret = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v), isLink = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{86}$/.test(v), isId = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{22}$/.test(v), isBeginning = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{8}$/.test(v);
const isEarlier = (v) => v === undefined || isSecret(v); // the sign-in that an app had before, if it had one
const upTo = (most) => (v) => Number.isInteger(v) && v >= 0 && v <= most, isText = (v) => typeof v === "string" && v.length <= LONGEST && /^[A-Za-z0-9_-]+$/.test(v);
const isList = (v, ...parts) => Array.isArray(v) && v.length <= MOST.visits && v.every((one) => Array.isArray(one) && one.length === parts.length && parts.every((is, i) => is(one[i])));

// "no-transform" keeps Cloudflare from putting anything of its own into a page, such as its counter of visitors.
const ALWAYS = { "cache-control": "no-store, no-transform", "strict-transport-security": "max-age=31536000", "x-content-type-options": "nosniff" };
const PAGE = {
  ...ALWAYS, "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "cross-origin-opener-policy": "same-origin", "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "same-origin", // with no-referrer a browser wouldn't say where our own forms come from either
};

// What can't be done. The API says the code, a page says it in words.
class No extends Error { constructor(status, code, more) { super(code); Object.assign(this, { status, code, more }); } }
const WORDS = { origin: "foreign", often: "often", later: "ours", nothing: "nothing", size: "ours", bad: "ours" };

const json = (status, said) => new Response(status === 204 ? null : JSON.stringify(said), { status, headers: { ...ALWAYS, ...(status !== 204 && { "content-type": "application/json" }) } });
const page = (status, text) => new Response(text, { status, headers: PAGE });
const go = (to, ...cookies) => {
  const headers = new Headers({ ...ALWAYS, location: to, "referrer-policy": "same-origin" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
};
const cookie = (name, value, sec) => `__Host-${name}=${value}; Path=/; Max-Age=${sec}; Secure; HttpOnly; SameSite=Lax`;
const { HOME, NAME } = pages, placeToGo = (to) => (/^\/add\/[A-Za-z0-9_-]{86}$/.test(to || "") ? to : HOME); // nowhere else, whatever a link says
// Another website sent the browser here. Only a click in here may begin what has a button at its end.
const cameFrom = (v) => v.request.headers.get("sec-fetch-site") || "", fromElsewhere = (v) => /^(cross|same)-site$/.test(cameFrom(v));
// Which kind of sign-in each app gets, by its name in APPS, and that app's address.
const KINDS = { ios: "ios", web: "app" }, appAt = (env, app) => (Object.hasOwn(KINDS, app) && env.APPS?.[app]) || "";
// Back to the app: with a code, or with an error, which says why there is none. The web app gets either behind "#", which no browser sends to a server.
function toApp(v, app, { code, error }) {
  const to = new URL(appAt(v.env, app));
  if (app === "web") to.hash = `in=${code ?? error}`;
  else to.searchParams.set(code ? "code" : "error", code ?? error);
  return go(to.href);
}
// The web app's page. An address with a scheme of its own has no origin, and "null" is what a browser says for a page that has none.
function isWebApp(env, origin) {
  const web = appAt(env, "web");
  return !!web && !!origin && origin !== "null" && origin === new URL(web).origin;
}

// One request, with what everything below needs of it.
class Visit {
  constructor(request, env, { now, ...outside }) {
    const { origin, host } = new URL(env.ORIGIN);
    Object.assign(this, { request, env, url: new URL(request.url), origin, host, sec: Math.floor(now / 1000), outside, counted: false, fromApp: false });
    this.today = Math.floor(this.sec / DAY);
    this.store = new Store(env.DB, this.sec);
    this.set = { site: env.SITE, news: env.NEWS, contact: env.CONTACT };
  }

  // Counted only once a request has turned out to make sense, so that nobody uses up what a neighbour has by sending nonsense.
  async count(limit = "PLACES") {
    if (this.counted) return;
    this.counted = true;
    if (await over(this.env[limit], place(this.request.headers.get("cf-connecting-ip") || ""))) throw new No(429, "often");
  }

  cookie(name) {
    const found = new RegExp(`(?:^|; )__Host-${name}=([A-Za-z0-9_-]{43})(?:;|$)`).exec(this.request.headers.get("cookie") || "");
    return found?.[1] ?? null;
  }

  async body(most = LONGEST) {
    const { headers, body } = this.request;
    const text = Number(headers.get("content-length") || 0) > most ? null : await read(body, most);
    if (text === null) throw new No(413, "size");
    return text;
  }

  // The fingerprint of this browser's sign-in, if it has one.
  async here() { const token = this.cookie("in"); return token && fingerprint(token); }

  // To be done after the answer, and nothing is lost if it isn't: that somebody was here today.
  later(promise) { this.outside.wait(promise.catch(() => {})); }
}

// ---------- pages ----------

async function home(v) {
  const token = await v.here(), set = { ...v.set, providers: await offered(v.env) };
  if (!token) return page(200, pages.signedOut(set));
  await v.count();
  const me = await v.store.account(token);
  if (!me) return page(200, pages.signedOut(set));
  if (me.last < v.today || me.signins[0].last < v.today) v.later(v.store.seen(token));
  return page(200, pages.account(set, { ...me, last: v.today, today: v.today, computers: me.computers.map((one) => ({ ...one, words: wordsOf(one.key) })) }));
}

// To GitHub, or to Apple. What we have to know when they come back goes along, sealed, and is good only in this browser. Only a click in here or in the web
// app, which is the same site, or an address that somebody typed, begins this: a link from elsewhere would make an account of whoever GitHub knows already.
async function goThere(v, by) {
  const { searchParams } = v.url, app = searchParams.get("app"), challenge = searchParams.get("challenge"), to = placeToGo(searchParams.get("to"));
  const on = switchedOn(v.env).includes(by), known = app === null || (appAt(v.env, app) && isSecret(challenge)), welcome = !fromElsewhere(v) || (app === "web" && cameFrom(v) === "same-site");
  if (!on && known && app !== null && welcome) return toApp(v, app, { error: "ours" });
  if (on && !welcome) return go(to);
  if (!on || !known) throw new No(404, "nothing");
  const way = v.cookie("way") || randomId(32), verifier = randomId(32); // the same for two tabs, so that both can come back
  const state = await seal(v.env, { until: v.sec + FLOW_SEC, by, way: await fingerprint(way), verifier, ...(app === null ? { to } : { app, challenge }) });
  return go(PROVIDERS[by].start(v.env, { state, challenge: await fingerprint(verifier), back: `${v.origin}/in/${by}/back` }), cookie("way", way, FLOW_SEC));
}

async function comeBack(v, by) {
  if (!switchedOn(v.env).includes(by)) throw new No(404, "nothing");
  const { searchParams } = v.url, text = searchParams.get("state") || "", way = v.cookie("way"), state = await unseal(v.env, text);
  // Whoever began in an app hears there what became of it, as far as we know that they did.
  const app = state?.by === by && appAt(v.env, state.app) ? state.app : null, ends = (status, kind, again) => (app ? toApp(v, app, { error: kind }) : page(status, pages.trouble(v.set, kind, { by, again })));
  if (!state || state.by !== by || state.until <= v.sec || !way || state.way !== await fingerprint(way)) return ends(400, "late");
  const again = `/in/${by}?${new URLSearchParams({ to: state.to })}`;
  const code = searchParams.get("code");
  if (!code || code.length > 512) return ends(403, /^(access_denied|user_cancelled_authorize)$/.test(searchParams.get("error")) ? "declined" : "ours", again); // GitHub's words, and Apple's
  try {
    await v.count("BACK"); // each of these asks GitHub or Apple, and GitHub takes only so many from one app in an hour
    const them = await PROVIDERS[by].finish(v.env, { code, verifier: state.verifier, back: `${v.origin}/in/${by}/back` }, v.outside);
    const secret = randomId(32), hash = await fingerprint(secret), used = { state: await fingerprint(text), until: state.until, by, ...them, ticket: await ticketFor(v.env, { by, ...them }) };
    if (app) {
      await v.store.signIn({ ...used, code: hash, what: KINDS[app], challenge: state.challenge });
      return toApp(v, app, { code: secret });
    }
    const isNew = await v.store.signIn({ ...used, token: hash, old: await v.here() }), to = placeToGo(state.to);
    return go(isNew && by === "apple" ? `${NAME}?${new URLSearchParams({ to })}` : to, cookie("in", secret, DAYS.web * DAY));
  } catch (err) {
    if (err instanceof No && !app) throw err;
    const kind = err instanceof No ? err.code : err instanceof Trouble ? err.kind : /once\.hash/.test(err?.message) ? "late" : "ours"; // once.hash: this state has been used
    return ends(kind === "late" ? 400 : kind === "away" ? 502 : 503, kind, again);
  }
}

// A computer's link. Whoever isn't signed in learns nothing from it but whether it can still be used. The words are shown only to somebody who can
// say yes or no to them, or whose computer it is.
async function link(v, text) {
  await v.count();
  const it = await linkOf(v.env, text);
  if (!it || it.until <= v.sec) return page(404, pages.runOut(v.set));
  const { used, whose, me } = await v.store.link(await fingerprint(text), it.key, await v.here()), words = wordsOf(it.key);
  if (me && whose === me.id) return page(200, pages.added(v.set, { words }));
  if (me && whose) return page(409, pages.taken(v.set));
  if (used) return page(404, pages.runOut(v.set));
  const set = { ...v.set, providers: await offered(v.env) };
  return page(200, me ? pages.add(set, { ask: text, words, ...me }) : pages.addSignedOut(set, { ask: text }));
}

// Yes and no say what has come of them, by the link's own page, unless that can't.
async function yes(v, text) {
  const token = await v.here(), it = await linkOf(v.env, text);
  if (!token || !it || it.until <= v.sec) return go(`/add/${text}`);
  await v.count();
  return await v.store.addByAsk({ ask: await fingerprint(text), ...it }, token) === "full" ? page(409, pages.full(v.set, { most: MOST.computers })) : go(`/add/${text}`);
}

async function no(v, text) {
  const token = await v.here(), it = await linkOf(v.env, text);
  if (!token || !it || it.until <= v.sec) return go(`/add/${text}`);
  await v.count();
  const done = await v.store.dontAdd({ ask: await fingerprint(text), ...it }, token);
  if (done === "signin") return go(`/add/${text}`);
  return done === "out" ? page(200, pages.notAdded(v.set)) : done === "in" ? page(200, pages.stillIn(v.set, { words: wordsOf(it.key) })) : page(409, pages.taken(v.set));
}

async function signOut(v) {
  const token = await v.here();
  if (token) { await v.count(); await v.store.signOut(token, "web"); }
  return go(HOME, cookie("in", "", 0));
}

async function signOutOthers(v) {
  const token = await v.here();
  if (token) { await v.count(); await v.store.signOutOthers(token); }
  return go(HOME);
}

async function removeComputer(v) {
  const token = await v.here(), key = new URLSearchParams(await v.body()).get("key");
  if (token && isKey(key)) { await v.count(); await v.store.removeComputer(key, token); }
  return go(HOME);
}

// The page on which somebody picks a user name. Whoever has just signed in with Apple for the first time comes by here, and may leave it for later: we know no
// name of theirs, and the one that we made up is an odd one. to: where they go afterwards.
async function name(v) {
  const token = await v.here(), to = placeToGo(v.url.searchParams.get("to"));
  if (!token) return go(to);
  await v.count();
  const me = await v.store.who(token, "web");
  return me ? page(200, pages.name(v.set, { ...me, to, next: await nextName(v, me) })) : go(to);
}

async function takeName(v) {
  const token = await v.here(), said = new URLSearchParams(await v.body()), typed = (said.get("handle") || "").slice(0, 100), to = placeToGo(said.get("to")), handle = handleOf(typed);
  if (!token) return go(to);
  await v.count();
  const { no, next, why } = handle ? await take(v, { token, web: true }, handle) : { no: "bad" };
  if (!no) return go(to);
  const me = await v.store.who(token, "web");
  return me ? page(no === "bad" ? 400 : 409, pages.name(v.set, { ...me, to, typed, no: why ?? no, next: no === "soon" ? next : null })) : go(to);
}

// "taken" has why: "unfit" if nobody can have that name (handles.mjs). It isn't a code of its own, for the apps from before know that one and say much the same.
async function take(v, who, handle) {
  const me = await v.store.who(who.token, who.web ? "web" : "app");
  if (!me) return { no: "signin" };
  const unfit = isUnfit(handle) || me.until === 0; // whoever is shut out picks no names either
  const got = await v.store.takeHandle(who, { handle, mark: await markOf(v.env, handle), self: await pickerOf(v.env, me), free: !unfit });
  return got.no === "taken" && unfit ? { ...got, why: "unfit" } : got;
}
// The day from which this person can pick another user name, if that isn't today.
const nextName = async (v, me) => (me.named === 0 ? null : v.store.nextName(await pickerOf(v.env, me)));

// What somebody does about somebody else, on their account's page.
async function person(v, what) {
  const token = await v.here(), said = new URLSearchParams(await v.body()), typed = (said.get("name") || "").slice(0, 100), name = handleOf(typed), block = said.get("id") || "";
  if (!token) return go(HOME);
  await v.count();
  const { no, of } = name || (what === "unblock" && isId(block)) ? await does(v, { token, web: true }, what, name, block) : { no: "bad" };
  // A yes to a request that isn't there any more: the list shows that.
  return !no || no === "signin" || no === "person" || (no === "bad" && what !== "ask") ? go(`${HOME}#people`) : page(no === "bad" ? 400 : 409, pages.notAsked(v.set, { typed, no, of }));
}

async function does(v, who, what, name, block) {
  const { me, them = { id: "", by: "", who: "" } } = await v.store.two(who, name);
  if (!me) return { no: "signin" };
  // Whoever is shut out (accounts/people.mjs) reaches nobody, and hears what everybody hears.
  if (me.until === 0 && (what === "ask" || what === "accept")) return what === "ask" ? { is: "asked" } : { no: "person" };
  const about = { name, them: them.id, mine: await strangerOf(v.env, them.id, me), theirs: await strangerOf(v.env, me.id, them) };
  return what === "ask" ? v.store.askFor(who, about) : what === "accept" ? v.store.accept(who, about) : v.store.about(who, what, { ...about, block });
}

async function askToDelete(v) {
  if (fromElsewhere(v)) return go(HOME);
  const token = await v.here();
  if (token) await v.count();
  return token && await v.store.who(token, "web") ? page(200, pages.remove(v.set)) : go(HOME);
}

async function forget(v) {
  const token = await v.here();
  if (!token) return go(HOME);
  await v.count();
  const gone = await v.store.forget(token, "web");
  if (!gone) return go(HOME, cookie("in", "", 0));
  const res = page(200, pages.removed(v.set, gone));
  res.headers.append("set-cookie", cookie("in", "", 0));
  return res;
}

// ---------- for apps and for computers ----------

async function said(v, most) {
  let all;
  try { all = JSON.parse(await v.body(most) || "{}"); } catch (err) { if (err instanceof No) throw err; }
  if (!all || typeof all !== "object") throw new No(400, "bad");
  return all;
}

// An app's sign-in. The iPhone app sends it as "Authorization: Bearer …". The web app has it in what it says: with a header like that a browser would ask
// first whether it may, which makes two requests of each.
async function signedIn(v, all) {
  const token = /^Bearer (.+)$/.exec(v.request.headers.get("authorization") || "")?.[1] ?? all.signin;
  if (!isSecret(token)) throw new No(401, "signin");
  await v.count();
  return fingerprint(token);
}

// What a computer sent, once it is clear that it was that computer, just now, and for this. claim: what else it has signed.
async function signedBy(v, what, { all, claim, limit } = {}) {
  all ??= await said(v);
  if (!looksSigned(all) || (what === "computers" && !isSecret(all.claim)) || (/^(computers|pass)$/.test(what) && all.ask !== undefined && !isLink(all.ask))) throw new No(400, "bad");
  if (Math.abs(all.at - v.sec) > OFF_SEC) throw new No(409, "clock", { now: v.sec });
  if (!await isSigned(all, { what, host: v.host, claim: claim ?? ((what === "computers" && all.claim) || (what === "pass" && all.ask)) })) throw new No(403, "proof");
  await v.count(limit);
  return all;
}

async function appSignIn(v) {
  const { code, verifier, signin } = await said(v);
  if (!isSecret(code) || !isVerifier(verifier) || !isEarlier(signin)) throw new No(400, "bad");
  await v.count();
  const token = randomId(32), who = await v.store.appSignIn({ code: await fingerprint(code), challenge: await fingerprint(verifier), token: await fingerprint(token), old: signin && await fingerprint(signin) });
  if (!who) throw new No(404, "code");
  return json(200, { token, ...who });
}

// The iPhone app can sign in with Apple without a page: this code is Apple's, and made for the app itself. It becomes one of ours, for the same verifier, and
// that one a sign-in, so all that holds for the one holds for the other.
async function appSignInByApple(v) {
  const { code, verifier, signin } = await said(v);
  if (!PROVIDERS.apple.inApp(v.env)) throw new No(404, "nothing");
  if (typeof code !== "string" || !/^[\x21-\x7e]{1,512}$/.test(code) || !isVerifier(verifier) || !isEarlier(signin)) throw new No(400, "bad");
  await v.count("BACK");
  try {
    const by = "apple", them = await PROVIDERS[by].finish(v.env, { code, verifier }, v.outside), secret = randomId(32), token = randomId(32), hash = await fingerprint(secret), challenge = await fingerprint(verifier);
    await v.store.signIn({ state: await fingerprint(`${by} ${code}`), until: v.sec + FLOW_SEC, by, ...them, ticket: await ticketFor(v.env, { by, ...them }), code: hash, what: KINDS.ios, challenge });
    return json(200, { token, ...await v.store.appSignIn({ code: hash, challenge, token: await fingerprint(token), old: signin && await fingerprint(signin) }) });
  } catch (err) {
    if ((err instanceof Trouble && err.kind === "late") || /once\.hash/.test(err?.message)) throw new No(404, "code"); // it has been used, there or here
    throw err;
  }
}

// What brings a computer into the account of whoever is signed in. The iPhone app gets a secret, which it gives to a computer at home. Or a phone has read the
// code of a computer that is in no account, and its person said yes to that one: then the secret is in the code already (claimOf in web/pair-code.js), and
// we hear only its fingerprint, and how that computer's key begins.
async function claim(v) {
  const all = await said(v), token = await signedIn(v, all), { hash, key } = all, ours = hash === undefined && key === undefined;
  if (!ours && !(isSecret(hash) && isBeginning(key))) throw new No(400, "bad");
  const secret = randomId(32), { until, no } = await v.store.claim(token, ours ? await fingerprint(secret) : hash, ours ? null : key);
  if (no) throw no === "signin" ? new No(401, "signin") : new No(409, no === "full" ? "many" : "taken");
  return json(200, { ...(ours && { claim: secret }), until });
}

const dated = (day) => (day == null ? null : new Date(day * DAY * 1000).toISOString().slice(0, 10));

async function me(v) {
  const token = await signedIn(v, await said(v)), me = await v.store.who(token, "app");
  if (!me) throw new No(401, "signin");
  if (me.last < v.today || me.seen < v.today) v.later(v.store.seen(token));
  return json(200, { name: me.name, by: me.by, handle: me.handle, next: dated(await nextName(v, me)), until: dated(me.until), computers: me.computers });
}

async function appSignOut(v) {
  if (!await v.store.signOut(await signedIn(v, await said(v)), "app")) throw new No(401, "signin");
  return json(204);
}

async function appForget(v) {
  if (!await v.store.forget(await signedIn(v, await said(v)), "ios")) throw new No(401, "signin");
  return json(204);
}

// ---------- user names and people ----------

async function setHandle(v) {
  const all = await said(v), token = await signedIn(v, all), handle = handleOf(all.handle);
  if (!handle) throw new No(400, "bad");
  const { no, next, why } = await take(v, { token }, handle);
  if (no) throw no === "signin" ? new No(401, no) : new No(409, no, no === "soon" ? { next: dated(next) } : why && { why });
  return json(200, { handle, next: dated(next) });
}

// Everybody whom this person has to do with. A computer hears who is connected, so that it can let go of a guest who isn't any more. Nobody else is its business.
async function people(v) {
  const all = await said(v), isApp = v.fromApp || all.signin !== undefined || v.request.headers.has("authorization");
  const got = await v.store.people(isApp ? { token: await signedIn(v, all) } : { key: (await signedBy(v, "people", { all })).key });
  if (!got) throw isApp ? new No(401, "signin") : new No(404, "computer");
  return json(200, Object.fromEntries(Object.entries(got).map(([what, list]) => [what, Array.isArray(list) ? list.map((one) => ({ ...one, since: dated(one.since) })) : list])));
}

async function aboutPerson(v, what) {
  const all = await said(v), token = await signedIn(v, all), name = handleOf(all.name), block = what === "unblock" && isId(all.id) ? all.id : "";
  if (!name && !block) throw new No(400, "bad");
  const { no, of, is } = await does(v, { token }, what, name, block);
  if (no) throw no === "signin" ? new No(401, no) : new No(no === "person" ? 404 : 409, no, of && { of });
  return is ? json(200, { is }) : json(204);
}

// A pass needs nothing written down: when the database takes no more writes, it is handed out all the same, and the day isn't noted.
async function passed(v, person, key) {
  if (person.until != null && person.until < v.today) throw new No(403, "over");
  const res = json(200, { ...await passFor(v.env, person, v.sec), name: person.name, by: person.by, handle: person.handle });
  if (person.last < v.today) v.later(v.store.usedComputer(key));
  return res;
}

// The link that a computer shows, by its fingerprint, for as long as it is good. A computer can only say its own.
async function shown(v, { ask, key }) {
  if (!ask) return "";
  const it = await linkOf(v.env, ask);
  if (it?.key !== key) throw new No(400, "bad");
  return it.until > v.sec ? fingerprint(ask) : "";
}

// While a computer waits for somebody to add it, it asks this every few seconds: whether a phone has said its claim, or somebody has said yes or no to its link
// (ask), which it shows beside its code.
async function addComputer(v) {
  const all = await signedBy(v, "computers"), { person, no } = await v.store.addByClaim({ claim: await fingerprint(all.claim), key: all.key, ask: await shown(v, all) });
  if (no) throw no === "full" ? new No(409, "many") : no === "taken" ? new No(409, "taken") : new No(404, no === "used" ? "used" : "claim");
  return passed(v, person, all.key);
}

// A link costs nothing here, and nothing is written down for it: anybody can ask for one.
async function ask(v) {
  const { key } = await signedBy(v, "asks", { limit: "ASKS" }), until = v.sec + 600;
  return json(200, { ask: await linkFor(v.env, key, until), until });
}

// ask: while somebody signs in, the link that the computer asks with, so that it hears when somebody said no to it.
async function pass(v) {
  const all = await signedBy(v, "pass"), person = await v.store.computer(all.key);
  if (person) return passed(v, person, all.key);
  const link = await shown(v, all);
  throw new No(404, link && await v.store.asked(link) ? "used" : "computer");
}

// The computer leaves its account, so that somebody can add it to another one, or because it isn't theirs. It makes a new key afterwards.
async function leave(v) {
  const { key } = await signedBy(v, "leave");
  if (!await v.store.leave(key)) throw new No(404, "computer");
  return json(204);
}

// ---------- at the door ----------

// A guest's phone waits the same way at the door of somebody whom its person is connected with, and there only that one's devices come to it.
//
// A phone that is signed in and wants in waits at its account's door (web/door.js), and a device that is in already comes to it with the number that a
// person typed there. This passes on what they say to each other. It means nothing here, and neither of them believes a word of ours: what we say
// about doors and visits can keep somebody out, but let nobody in.

const isIn = (me, { token }) => { if (!me) throw token ? new No(401, "signin") : new No(404, "computer"); };

// Whoever asks for something here is in an account, whose devices may ask for so much in a minute, wherever they are. Before anything else is read or written.
async function allowed(v, who) {
  const me = await v.store.member(who);
  isIn(me, who);
  if (await over(v.env.DOORS, me.person)) throw new No(429, "often");
  if (who.token && me.last < v.today) v.later(v.store.seen(who.token));
  return who;
}

// Until there is something new, or somebody has waited for as long as they wanted to. read(first) looks at everything, and says how the doors were `at` that
// time. As long as they stay like that, there is nothing to read.
async function news(v, sec, read) {
  const { clock, sleep } = v.outside, ends = clock() + sec * 1000, isNew = (got) => Object.values(got).some((list) => list.length);
  let { at, ...got } = await read(true);
  for (let n = 1; n < LOOKS && !isNew(got) && clock() < ends; n++) {
    await sleep(Math.min(n < OFTEN ? OFTEN_MS : SELDOM_MS, ends - clock()));
    v.store.at(Math.floor(clock() / 1000));
    if (clock() >= ends || await v.store.changed(at)) ({ at, ...got } = await read(false)); // the last time in any case: whoever is out by now hears that
  }
  return json(200, got);
}

async function stand(v) {
  const all = await said(v), token = await signedIn(v, all);
  const { of, as } = all, asGuest = of !== undefined || as !== undefined;
  if (!isId(all.door) || (asGuest && ![of, as].every((name) => name && handleOf(name) === name))) throw new No(400, "bad");
  await allowed(v, { token });
  if (asGuest) {
    const { no } = await v.store.standAsGuest(token, all.door, { of, as });
    if (no) throw new No(no === "handle" ? 409 : 404, no);
    return json(204);
  }
  if (!await v.store.stand(token, all.door)) throw new No(404, "door");
  return json(204);
}

async function talk(v) {
  const all = await said(v, 2 * LONGEST), { door, say, have, wait } = all, token = await signedIn(v, all);
  if (!isId(door) || !isList(say, isId, upTo(MOST.says - 1), isText) || !isList(have, isId, upTo(MOST.says)) || !upTo(WAIT_SEC)(wait)) throw new No(400, "bad");
  await allowed(v, { token });
  return news(v, wait, async (first) => {
    const got = await v.store.atDoor({ token, door, say: first ? say : [], have });
    isIn(got.me, { token });
    if (got.door !== door) throw got.door ? new No(409, "elsewhere") : new No(404, "door"); // it stands at another one now, or at none
    return { at: got.at, said: got.said };
  });
}

// say: the phone's last word, if it has one.
async function leaveDoor(v) {
  const all = await said(v), { door, say = [] } = all, token = await signedIn(v, all);
  if (!isId(door) || !isList(say, isId, upTo(MOST.says - 1), isText)) throw new No(400, "bad");
  await v.store.leaveDoor(token, door, say);
  return json(204);
}

// Who comes to a door: a phone by its app's sign-in, or a computer, which signs what it says. A page has no computer's key.
async function whoComes(v, what, all, claim) {
  const isPhone = v.fromApp || all.signin !== undefined || v.request.headers.has("authorization");
  return allowed(v, isPhone ? { token: await signedIn(v, all) } : { key: (await signedBy(v, what, { all, claim })).key });
}

async function look(v) {
  return json(200, await v.store.doors(await whoComes(v, "look", await said(v))));
}

async function visits(v) {
  const all = await said(v, 2 * LONGEST), { say, have, wait } = all;
  if (!isList(say, isId, isId, upTo(MOST.says - 1), isText) || !isList(have, isId, isId, upTo(MOST.says)) || !upTo(WAIT_SEC)(wait)) throw new No(400, "bad");
  if (say.some(([, , n, text]) => n === 0 && text.length !== FIRST)) throw new No(400, "bad");
  const who = await whoComes(v, "visits", all, JSON.stringify([say, have, wait])); // as it is written, because there is only one way to write this
  return news(v, have.length && wait, async (first) => { // without a visit there is nothing to wait for
    const { me, ...got } = await v.store.onVisits({ who, say: first ? say : [], have });
    isIn(me, who);
    return got;
  });
}

// ---------- everything ----------

const PAGE_TOO = true; // the web app's own page may ask for this as well
const LINK = "([A-Za-z0-9_-]{86})", ABOUT = "(ask|cancel|accept|decline|end|block|unblock)", WAYS = [
  ["GET", HOME, home], ["GET", "/", () => go(HOME)], ["GET", "/in/([a-z]{1,20})", goThere], ["GET", "/in/([a-z]{1,20})/back", comeBack],
  ["GET", `/add/${LINK}`, link], ["POST", `/add/${LINK}`, yes], ["POST", `/add/${LINK}/no`, no],
  ["POST", "/signout", signOut], ["POST", "/signout/others", signOutOthers], ["POST", "/computers/remove", removeComputer],
  ["GET", NAME, name], ["POST", NAME, takeName], ["POST", `/people/${ABOUT}`, person],
  ["GET", "/delete", askToDelete], ["POST", "/delete", forget],
  ["POST", "/v1/signin", appSignIn, PAGE_TOO], ["POST", "/v1/signin/apple", appSignInByApple], ["POST", "/v1/claims", claim, PAGE_TOO], ["GET", "/v1/me", me], ["POST", "/v1/me", me, PAGE_TOO], ["DELETE", "/v1/me", appForget], ["POST", "/v1/signout", appSignOut, PAGE_TOO],
  ["POST", "/v1/handle", setHandle, PAGE_TOO], ["GET", "/v1/people", people], ["POST", "/v1/people", people, PAGE_TOO], ["POST", `/v1/people/${ABOUT}`, aboutPerson, PAGE_TOO],
  ["POST", "/v1/computers", addComputer], ["POST", "/v1/asks", ask], ["POST", "/v1/pass", pass], ["POST", "/v1/leave", leave],
  ["POST", "/v1/doors", stand, PAGE_TOO], ["POST", "/v1/doors/talk", talk, PAGE_TOO], ["POST", "/v1/doors/leave", leaveDoor, PAGE_TOO], ["POST", "/v1/look", look, PAGE_TOO], ["POST", "/v1/visits", visits, PAGE_TOO],
].map(([method, path, ...rest]) => [method, new RegExp(`^${path}$`), ...rest]);

// env: DB; the secrets SIGN, SEAL, TICKET and GITHUB, and APPLE if there is one, as keys.mjs makes them; ORIGIN, this service's address, and SITE, the
// website's; APPS, where an app is called back; NEWS, a sentence for the account page; CONTACT, where somebody is reported; FILES, what build.mjs has put together; PLACES, ASKS, BACK and DOORS,
// which limit how often. Outside of that there is only what's handed in here.
export async function handle(request, env, outside = {}) {
  const { pathname, origin, search } = new URL(request.url), api = pathname.startsWith("/v1/"), method = request.method === "HEAD" ? "GET" : request.method;
  let v, res, open = "";
  try {
    v = new Visit(request, env, { now: Date.now(), fetch: (...a) => fetch(...a), wait: () => {}, patience: 5000, clock: () => Date.now(), sleep: (ms) => new Promise((done) => { setTimeout(done, ms); }), ...outside });
    if (origin !== v.origin) {
      if (api || method !== "GET") throw new No(400, "bad");
      return go(`${v.origin}${pathname}${search}`);
    }
    const from = request.headers.get("origin");
    v.fromApp = api && isWebApp(env, from);
    if (api ? from !== null && from !== v.origin && !v.fromApp : method !== "GET" && from !== v.origin) throw new No(403, "origin");
    const way = WAYS.find(([m, path]) => m === method && path.test(pathname));
    if (!way) throw new No(404, "nothing");
    const [, path, does, pageToo] = way;
    if (v.fromApp && !pageToo) throw new No(403, "origin");
    if (v.fromApp) open = from;
    res = await does(v, ...path.exec(pathname).slice(1));
  } catch (err) {
    const { status, code, more } = err instanceof No ? err : new No(503, "later");
    res = api ? json(status, { error: { code, ...more } }) : page(status, pages.trouble(v?.set ?? { site: "" }, WORDS[code], { again: method === "GET" ? pathname + search : HOME }));
    if (status === 429 || status === 503) res.headers.set("retry-after", "60");
  }
  // The web app's page may read what it may ask for. Nothing under /v1 looks at a cookie, so a browser that is signed in here is of no use to it.
  if (api) res.headers.set("vary", "Origin");
  if (open) res.headers.set("access-control-allow-origin", open);
  return res;
}

export default {
  fetch: (request, env, ctx) => handle(request, env, { wait: (promise) => ctx.waitUntil(promise) }),
  scheduled: (event, env) => new Store(env.DB, Math.floor(event.scheduledTime / 1000)).tidy(),
};
