// slash-rc's account service, as this computer sees it. It asks there for a link that somebody signs in with, and from then on for a pass every
// day, by which the relay lets it in. What it says is signed with a key that it made for this service and uses for nothing else. Nothing about a
// session, a phone or this computer's name goes there. docs/accounts.md has both sides.
//
// A link, a claim or a pass has no place in a log. So none of them is in an error either.
import { fromB64u, toB64u } from "../../web/encode.js";
import { routeKey } from "../../web/relay.js";
import { ed25519 } from "../../web/vendor/noble-cloud.js";
import { userOf } from "./guests.mjs";
import { wordsOf } from "./names.mjs";
import { fingerprint, proofOf } from "./proof.mjs";

const CALL_MS = 10e3, CHECK_MS = 10 * 60e3; // how often it asks for a new pass: that is also how soon it hears that it's in no account any more
const MOST = 4096, MOST_SAID = 128 * 1024; // bytes of an answer, and of one with what others said at the account's door. That is more than three doors can hold, so nobody at one keeps out what comes from another
export const PASS = /^[A-Za-z0-9_.-]{20,400}$/, CLAIM = /^[A-Za-z0-9_-]{43}$/, LINK = /^[A-Za-z0-9_-]{43,200}$/;
// Who vouches for the account's owner, and their name there as the account has it. It goes to a model, which reads words as words, so it is a name
// as GitHub allows them or none at all: a service that somebody has taken over could otherwise put whatever it likes in front of Claude.
const BY = { github: "GitHub", apple: "Apple" }, plain = (name) => (typeof name === "string" && /^[A-Za-z0-9_-]{1,39}$/.test(name) ? name : "");

// What people are told. For whatever else goes wrong there is nothing to do but try again.
const LATER = "slash-rc Cloud can't be reached for the sign-in right now. Try again in a few minutes.";
const SAYS = {
  computer: "This computer isn't in a slash-rc account.",
  over: "Your time in slash-rc Cloud is over.",
  claim: "That sign-in has run out. Try again.",
  many: "Your slash-rc account has as many computers as it takes. Remove one there first",
  taken: "This computer is in somebody else's slash-rc account.",
  used: "Somebody said not to add this computer. /slash-rc cloud gets a new link.",
  often: "slash-rc Cloud has been asked too often from this network. Try again in a minute.",
};
const no = (code, says = SAYS[code] || LATER) => Object.assign(new Error(says), { code, status: 409 });

export class Account {
  // url: the service's address. store: a CloudStore, which keeps what this computer has from there.
  constructor({ url, store, now = Date.now, random = Math.random }) {
    const { origin, host } = new URL(url);
    Object.assign(this, { url: origin, host, store, now, random, skew: 0 });
  }

  get kept() {
    return this.store.account(this.host);
  }
  // Whether this computer has asked there before, so that it may be in.
  get known() {
    return !!this.kept.key;
  }
  get pass() {
    return this.kept.pass || "";
  }
  // Whether it is time for a new pass. A clock that has been set back counts as that, too.
  get due() {
    const { got, next } = this.kept, now = this.now();
    return now < got || now > next;
  }

  // Made when it's first needed. One that couldn't be written down would leave a computer in the account that is gone after a restart.
  get key() {
    if (!this.known) {
      try { this.store.keepAccount(this.host, { key: toB64u(routeKey().seed) }); } catch {
        this.store.dropAccount(this.host);
        throw Object.assign(new Error("This computer couldn't write its key for the account down. Is the disk full? Make room, then try again."), { status: 507, code: "room" });
      }
    }
    if (this.made?.of !== this.kept.key) this.made = { of: this.kept.key, ...routeKey(fromB64u(this.kept.key)) };
    return this.made;
  }
  get words() {
    return wordsOf(this.key.text);
  }
  // What that account is called there, or "".
  get name() {
    return this.kept.name || "";
  }
  // In whose account it is, as the service said with the last pass: "octocat (GitHub)", or "".
  get whose() {
    const { name, by } = this.kept, { handle } = this;
    return name && BY[by] ? `${name} (${BY[by]}${handle ? `, @${handle}` : ""})` : "";
  }
  // The user name that this person has chosen there, for others to find them by, or "". The name above is what tells whose account it is: this one anybody can pick.
  get handle() {
    return userOf(this.kept.handle);
  }

  // Whom this person is connected with there: [{ id, name }]. Throws if the service can't say.
  async people(ms = CALL_MS) {
    const { handle, people, asked } = await this.call("people", { ms, most: MOST_SAID });
    if (asked !== this.kept.key) throw no("computer");
    if (!Array.isArray(people)) throw no("later");
    this.knowHandle(handle);
    return people.filter((p) => typeof p?.id === "string").map((p) => ({ id: p.id, name: userOf(p.name) }));
  }
  knowHandle(handle) {
    const now = userOf(handle);
    if (this.pass && now !== this.handle) try { this.store.keepAccount(this.host, { handle: now || undefined }); } catch { /* until the next start it's there all the same */ }
  }

  // A link for somebody to sign in with, and until when it's good. ask: what is in it, for renew().
  async ask() {
    const { ask, until, at } = await this.call("asks");
    if (!LINK.test(ask) || !(until > at)) throw no("later");
    return { link: `${this.url}/add/${ask}`, ask, until: this.now() + Math.min(until - at, 3600) * 1000 };
  }

  // A new pass, if this computer is in an account. While somebody signs in, ask: what is in their link, so that it hears "used" when they said no, and claim: what the
  // code on this computer's screen stands for (claimOf), to which somebody may have said yes on the phone that scanned it. Until then the service says "claim".
  async renew(ms, { ask, claim } = {}) {
    return this.take(await this.call(claim ? "computers" : "pass", { ms, ask, claim }));
  }

  // The same with a claim, which somebody's phone has brought. If no answer comes, or the claim has been used, this computer may be in all the same.
  async redeem(claim) {
    try {
      return this.take(await this.call("computers", { claim, ms: 6e3 }));
    } catch (e) {
      if (/^(many|over|often|room|taken)$/.test(e.code)) throw e;
      return this.renew(4e3).catch(() => { throw e; });
    }
  }

  // The times are by this computer's own clock, however wrong that is. In the last third of a pass it's time to show the relay a newer one.
  // asked: the key that it was asked with. An answer that comes after this computer has left that account, for the key before, changes nothing.
  take({ pass, until, at, name, by, handle, asked }) {
    if (asked !== this.kept.key) throw no("computer");
    if (typeof pass !== "string" || !PASS.test(pass) || !(until > at)) throw no("later");
    const got = this.now(), third = ((until - at) * 1000) / 3;
    try { this.store.keepAccount(this.host, { pass, got, next: got + Math.min(CHECK_MS, third) * (0.8 + 0.2 * this.random()), last: got + 2 * third, asked: undefined, name: plain(name), by: Object.hasOwn(BY, by) ? by : "", handle: userOf(handle) || undefined }); } catch { /* until the next start it's there all the same */ }
    return pass;
  }

  // This computer leaves its account. First it forgets key, pass and name, here and on disk, so that nothing connects in that account's name any
  // more; then hangUp() ends what is connected, also when that couldn't be written down; and only then is the service told, with the key from
  // before, so that the account no longer lists it. The try after a full disk still has that key, unless the computer is in an account again by
  // then. Returns its words there, or "" if it was in none (a key with no pass, which the service doesn't know either), and whether the service no
  // longer lists it. A new key is made when one is next needed.
  async leave(hangUp = () => {}) {
    let was;
    try {
      was = this.known ? { words: this.words, key: this.key, pass: !!this.pass } : this.leaving;
      if (!was) return { words: "", told: true };
      this.leaving = was;
      this.store.dropAccount(this.host);
      this.made = null;
      try { this.store.save(); } catch {
        throw Object.assign(new Error("This computer couldn't write down that it has left its account. Is the disk full? Make room, then try again."), { status: 507, code: "room" });
      }
      this.leaving = null;
    } finally {
      if (was) hangUp();
    }
    const heard = await this.call("leave", { ms: 5e3, key: was.key }).then(() => "out", (e) => (e.code === "computer" ? "none" : "away"));
    return { words: heard === "none" && !was.pass ? "" : was.words, told: heard !== "away" };
  }

  // The service says that this pass has come to its end. The key stays: with it this computer can be added again.
  drop() {
    if (this.pass) try { this.store.keepAccount(this.host, { pass: undefined, got: undefined, next: undefined, last: undefined }); } catch { /* the same */ }
  }

  // What web/door.js asks for this computer, at the door of its account: "look", or "visits" with what this computer says there. The service holds that one for up to
  // `said.wait` seconds, until there is something new.
  async atDoor(what, said, { signal } = {}) {
    const stop = new AbortController(), halt = () => stop.abort(), timer = setTimeout(halt, CALL_MS + 1000 * (said.wait || 0));
    signal?.addEventListener("abort", halt, { once: true });
    if (signal?.aborted) halt();
    try {
      return await this.call(what, { more: said, signs: what === "visits" ? JSON.stringify([said.say, said.have, said.wait]) : "", signal: stop.signal, most: MOST_SAID });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", halt);
    }
  }

  // key: the one to sign with, this computer's own unless it has just left with it. more: what else to say, and signs: the text by which that is signed, too.
  async call(what, { claim, ask, more, signs = claim || ask, ms = CALL_MS, signal = AbortSignal.timeout(ms), most = MOST, key = this.key } = {}) {
    const brought = signs && (await fingerprint(signs));
    for (let again = false; ; again = true) {
      const at = Math.floor((this.now() + this.skew) / 1000);
      const proof = toB64u(ed25519.sign(proofOf({ what, host: this.host, key: key.text, at, claim: brought }), key.seed));
      const { status, said } = await this.post(what, { ...more, key: key.text, at, proof, ...(claim ? { claim } : {}), ...(ask ? { ask } : {}) }, signal, most);
      if (status === 200 || status === 204) return { ...said, at, asked: key.of };
      const { code, now } = said?.error || {};
      if (code !== "clock" || again || !Number.isSafeInteger(now)) throw no(Object.hasOwn(SAYS, code) ? code : "later", code === "many" ? `${SAYS.many}: ${this.url}` : undefined);
      this.skew = now * 1000 - this.now(); // this computer's clock is wrong, so from here on it goes by the service's
    }
  }

  async post(what, body, signal, most) {
    let status;
    try {
      const res = await fetch(`${this.url}/v1/${what}`, { method: "POST", redirect: "error", signal, headers: { "content-type": "application/json", "user-agent": "slash-rc" }, body: JSON.stringify(body) });
      ({ status } = res);
      const parts = [];
      let size = 0;
      for await (const part of res.body || []) { // none with a 204
        if ((size += part.length) > most) throw new Error("too long");
        parts.push(part);
      }
      return { status, said: size ? JSON.parse(Buffer.concat(parts).toString("utf8")) : null }; // 204 has nothing
    } catch {
      throw no(status === 429 ? "often" : "later"); // a rule in front of the service answers with a page. What fetch says can have the address in it
    }
  }
}
