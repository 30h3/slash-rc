// What the web app has to do with the account service of slash-rc Cloud: signing in, and the door at which a number lets this phone in (door.js).
// docs/accounts.md describes the requests. Being signed in opens nothing: this phone can wait at the door then, and that is all.
//
// There is no screen in here and no address bar. The app goes to the address that begin() gives, and when it comes back it hands finish() what stands behind
// the "#", and takes that out of the address.
import { Door, Opener } from "./door.js";
import { randomId, toB64u } from "./encode.js";
import { LinkError } from "./link-base.js";
import { bytes } from "./noise.js";
import { claimOf } from "./pair-code.js";
import { sha256 } from "./vendor/noble-cloud.js";
import { nameOf, userOf } from "./words.js";

const KEY = "slash-rc.account"; // this browser's sign-in, and whose account it is
const HALF = "slash-rc.signin"; // the secret of a sign-in that has begun, until it is done
const CAME = "slash-rc.came"; // at how many numbers in a row others have tried their luck with this phone (door.js)
const TRIED = "slash-rc.tried"; // the numbers of other phones that were typed here in the last ten minutes
const HALF_MS = 10 * 60e3; // the service gives somebody that long
const PATIENCE_MS = 12e3; // beside the time that a request asks to wait there

const NAMES = { github: "GitHub", apple: "Apple" };
const print = (text) => toB64u(sha256(bytes(text))); // the fingerprint of a secret, which is all that is said of it
// Why the service refused, or wasn't there, and what to do.
const WHY = {
  away: "Couldn't reach the account service. Check this phone's internet connection, or try again in a minute.",
  signin: "You're signed out. Sign in again.",
  often: "Too many requests came from your network or your account. Wait a minute, then try again.",
  later: "Something is wrong at the account service. Try again in a few minutes.",
  elsewhere: "slash-rc is waiting in another tab or window of this browser. Go on there, or close it and start again here.",
  code: "That sign-in was used already, or took too long. Sign in again.",
  storage: "This browser keeps nothing for slash-rc, so you can't sign in. Allow it to, or use another browser.",
  taken: "Somebody else is adding this computer to their account. Type /slash-rc cloud leave on it, then /slash-rc cloud for a new code.",
  many: "Your account has as many computers as it takes. Remove one on your account's page, and this one comes in by itself.",
};
// How somebody came back from signing in, if it wasn't with a code.
const BACK = {
  declined: (by) => `You're not signed in: you stopped at ${by}.`,
  late: () => "That took too long, or it was begun in another window. Sign in again.",
  away: (by) => `${by} didn't answer. Try again in a few minutes.`,
  often: () => "Too many requests came from your network. Wait a minute, then try again.",
  ours: () => WHY.later,
};

export class Account {
  // url: the service's address. storage: like localStorage. The rest is for tests.
  constructor({ url, storage, fetch = (...a) => globalThis.fetch(...a), clock = () => Date.now(), sleep, random }) {
    const { origin, host } = new URL(url);
    Object.assign(this, { url: origin, host, storage, fetch, clock, given: { ...(sleep && { sleep }), ...(random && { random }) } });
    this.saved = this.read(KEY);
    if (this.read(TRIED)) { // what is over goes now, and not only when the next number is typed
      const { tried } = this.opener({ from: "" });
      this.keep(TRIED, tried.length ? { tried } : null);
    }
  }

  // Whose account this browser is signed in to: { name, by }, or null. That was so when the service last said something.
  get who() {
    return this.saved && { name: nameOf(this.saved.name, 100), by: this.saved.by };
  }

  // The user name, or "" if they have none, or this browser hasn't heard of one.
  get handle() {
    return userOf(this.saved?.handle);
  }

  read(key) {
    try {
      const d = JSON.parse(this.storage?.getItem(key) || "null");
      return d?.v === 1 && d.url === this.url ? d : null; // made for another service, it means nothing here
    } catch {
      return null;
    }
  }

  keep(key, what) {
    try {
      what ? this.storage.setItem(key, JSON.stringify({ v: 1, url: this.url, ...what })) : this.storage?.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }

  // ---------- signing in ----------

  // The address to go to, for "github" or "apple". It has to be opened by the app's page itself, with a tap. why: a word of the app's own for what they sign in
  // for, a to z. It stays in this browser, and finish() gives it back.
  begin(by, why = "") {
    if (typeof why !== "string" || !/^[a-z]{0,12}$/.test(why)) throw new Error("why has to be a word of up to 12 letters, a to z");
    const verifier = randomId(32);
    if (!this.keep(HALF, { verifier, by, why, at: this.clock() })) throw new LinkError(WHY.storage, { code: "storage" });
    return `${this.url}/in/${by}?${new URLSearchParams({ app: "web", challenge: print(verifier) })}`;
  }

  // hash: the page's location.hash when the app starts. null if it has nothing to do with signing in, or with one that is done. Otherwise somebody comes back
  // from there: gives { name, by, computers, why }, how many are in the account and what begin() was told, or throws a LinkError that says why they aren't signed
  // in, with that same `why` in its data. After "away" it can be asked again with the same hash, for a minute. A sign-in that this browser had before ends with it.
  async finish(hash) {
    const [, code, word] = /^#?in=(?:([A-Za-z0-9_-]{43})|([a-z]{1,20}))$/.exec(hash || "") || [], half = this.read(HALF);
    if (!(code || word) || (this.saved && !half)) return null;
    const why = half?.why || "", no = (as, words) => new LinkError(words, { code: as, data: { why } });
    if (word) throw no(word, (Object.hasOwn(BACK, word) ? BACK[word] : BACK.ours)(NAMES[half?.by] || "the sign-in page"));
    if (!half || half.at + HALF_MS < this.clock()) throw no("late", BACK.late());
    const { token, name, by, computers, handle } = await this.send("signin", { code, verifier: half.verifier, ...(this.saved && { signin: this.saved.token }) }).catch((e) => { throw Object.assign(e, { data: { ...e.data, why } }); });
    this.saved = { token, name, by, ...(handle && { handle }) };
    if (!this.keep(KEY, this.saved)) throw no("storage", WHY.storage);
    this.keep(HALF, null);
    return { ...this.who, computers, why };
  }

  // { name, by, until, computers }. until: the last day that the account may use Cloud, or null.
  async me() {
    const token = this.saved?.token, me = await this.ask("me");
    this.renamed(token, me);
    return me;
  }

  // What the account is called now. token: the sign-in with which that was asked. It may have come after signing out, or for an earlier one.
  renamed(token, { name, by, handle }) {
    if (token !== this.saved?.token || token !== this.read(KEY)?.token) return;
    this.keep(KEY, this.saved = { ...this.saved, ...(name && { name }), ...(by && { by }), handle: handle || undefined });
  }

  // Here it is signed out in any case. If the service couldn't be told, that is an error: its list still has this sign-in, and somebody can end it there.
  async signOut() {
    const token = this.saved?.token;
    try { await this.ask("signout"); } catch (e) { if (e.code !== "signin") throw e; } finally { this.forget(token); }
  }

  // This sign-in is no more. A newer one stays, also if another window of this browser has made it.
  forget(token) {
    if (this.saved?.token === token) this.saved = null;
    if (this.read(KEY)?.token === token) this.keep(KEY, null);
  }

  // ---------- computers ----------

  // Somebody said yes to a computer that is in no account: `code` is what readCode() (pair-code.js) made of the one that it shows, with `computer` in it, and
  // wordsOf(code.computer) is what it is called there. It asks every few seconds, so it is in and at the relay soon after, where this phone pairs with it by the
  // same code. Can be said again. Throws "taken" if somebody was quicker, and "many" if the account is full.
  async addComputer({ secret, computer }) {
    await this.ask("claims", { hash: print(claimOf(secret)), key: computer });
  }

  // ---------- people ----------

  // { handle, next, people, asks, more, asked, blocked }, as docs/accounts.md has it. next: the day from which the user name can be changed, or null if it can be now.
  async people() {
    const token = this.saved?.token, [all, { next }] = await Promise.all([this.ask("people"), this.me()]);
    this.renamed(token, { handle: all.handle });
    // Whoever has a name that can't be one isn't shown: it would look like somebody else's, or say something in the app's place. An account that is gone has none.
    const some = (list, none = false) => (list || []).filter((x) => userOf(x.name) || (none && !x.name));
    return { more: 0, ...all, handle: userOf(all.handle), people: some(all.people), asks: some(all.asks), asked: some(all.asked), blocked: some(all.blocked, true), next };
  }

  // Throws "bad", "taken", with why: "unfit" in its data if nobody can have that one, or, with `next` in its data, "soon". From then on it is the account's name, too.
  async setHandle(handle) {
    const token = this.saved?.token, now = await this.ask("handle", { handle });
    this.renamed(token, { handle: now.handle, name: now.handle });
    return now;
  }

  // what: "ask", "cancel", "accept", "decline", "end", "block" or "unblock". about: { name }, and { id } to unblock somebody.
  person(what, about) {
    return this.ask(`people/${what}`, about);
  }

  // ---------- at the door ----------

  // What door.js needs, whichever end this is. key: where it keeps what has to outlast this page.
  end(key) {
    const store = { load: () => this.read(key), save: (what) => { if (!this.keep(key, what)) throw new Error("this browser keeps nothing"); } };
    return { ask: (...a) => this.ask(...a), host: this.host, account: this.saved?.name, store, clock: this.clock, ...this.given };
  }

  // This phone wants in: door({ name, onNumber, onTried, onIn }).stand(). See door.js. Beside the number the screen says whose account it waits in: who.name.
  door(more) {
    return new Door({ ...this.end(CAME), ...more });
  }

  // This phone is in, and lets in another one: opener({ from }).letIn(number, give).
  opener(more) {
    return new Opener({ ...this.end(TRIED), ...more });
  }

  // ---------- the requests ----------

  // One request, with this browser's sign-in inside what it says.
  async ask(path, said = {}, options) {
    const token = this.saved?.token;
    if (!token) throw new LinkError(WHY.signin, { code: "signin" });
    try { return await this.send(path, { ...said, signin: token }, options); } catch (e) {
      if (e.code === "signin") this.forget(token);
      throw e;
    }
  }

  // It has no header of its own. So the browser sends it at once, and doesn't ask the service first whether it may: devices behind one address have few
  // requests between them.
  async send(path, said, { signal } = {}) {
    const ctl = new AbortController(), stop = () => ctl.abort(), timer = setTimeout(stop, PATIENCE_MS + 1000 * (said.wait || 0));
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    let res, got = null;
    try {
      res = await this.fetch(`${this.url}/v1/${path}`, { method: "POST", body: JSON.stringify(said), credentials: "omit", redirect: "error", signal: ctl.signal });
      if (res.status !== 204) got = await res.json();
    } catch {
      throw new LinkError(WHY.away, { code: "away", unsure: true });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    }
    if (res.ok) return got;
    const code = String(got?.error?.code || "");
    throw new LinkError(Object.hasOwn(WHY, code) ? WHY[code] : `The account service answered ${res.status}${code && ` (${code})`}.`, { code, status: res.status, data: got?.error });
  }
}
