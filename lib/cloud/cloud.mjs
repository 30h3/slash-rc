// slash-rc Cloud, the computer's side. It connects out to one relay, which the person chose in config.json, and only while somebody
// could see a session through it, or a pairing code waits. The relay passes on frames it can't read; who may do what is decided by
// the core, as for phones at home.
//
// A phone gets in with a code from this computer's screen and a number that a person types here, or by a tap in slash-rc's iPhone app
// at home ("Use it away from home"). Those have `from`, their id at home, and to the core they come "away".
//
// Some relays take only computers that are in an account. Then somebody signs in once: on the phone that has scanned this computer's code, with a link in any
// browser, or in the iPhone app. From there on this computer gets a pass every ten minutes (account.mjs). It asks for one only while Cloud is in use, or while
// somebody is signing in.
import path from "node:path";
import { SESSION } from "../../web/channel.js";
import { fromB64u } from "../../web/encode.js";
import { writeCode } from "../../web/pair-code.js";
import { relayUrl } from "../../web/relay.js";
import { plainName } from "../auth.mjs";
import { describe } from "../http.mjs";
import { commandName } from "../paths.mjs";
import { Account, CLAIM, PASS } from "./account.mjs";
import { DoorHere } from "./door.mjs";
import { GuestStore } from "./guests.mjs";
import { RelayHost } from "./host.mjs";
import { CloudPairing } from "./pairing.mjs";
import { Peer } from "./peer.mjs";
import { CloudStore, MOST_PHONES } from "./store.mjs";
import { NOT_IN, ONLY_YOURS, inWhose, whoseNow } from "./words.mjs";

const LINGER_MS = 5e3; // after the last session goes, so its phones hear about it
const TAP_MIN = 3; // how long a code is good that is shown nowhere: whoever gets it uses it at once
const TURN_MS = 8e3; // for how long one more phone waits until another one is in
const MINUTE = 60e3, HOUR = 60 * MINUTE;
// While somebody signs in: how often this computer asks whether they have, how long after the link and the code have run out, and how long these have to be good to
// be shown again.
const ASK_MS = 3e3, SLOWER_MS = 15e3, GRACE_MS = 5e3, ENOUGH_MS = MINUTE;

// The app's address, or the account service's: https, or this same computer for tests.
function webUrl(text) {
  let url;
  try { url = new URL(text); } catch { return null; }
  const here = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  return (url.protocol === "https:" || (url.protocol === "http:" && here)) && url.pathname === "/" && !url.search && !url.hash && !url.username ? url.href : null;
}

// Why this computer isn't connected, for somebody on their phone: by the word that host.mjs has for it, and what they can do.
const ON_PHONE = {
  pass: ["slash-rc Cloud isn't taking your computer: it needs a pass, or a new one.", ""],
  full: ["slash-rc Cloud has no room for your computer right now.", "Try again in a few minutes."],
  limit: ["slash-rc Cloud has cut your computer off for a while, because it sent too much.", "Try again in a few minutes."],
  key: ["slash-rc Cloud didn't accept your computer's key.", "Check the relay's address in its config.json."],
  twice: ["Another copy of slash-rc with your computer's keys is connected instead of it.", "Turn that one off, then try again."],
  offline: ["Your computer can't reach slash-rc Cloud right now.", "Check its internet connection, then try again."],
  closed: ["slash-rc Cloud isn't taking your computer right now.", "Try again in a few minutes."],
};
const OUT_ON_PHONE = {
  "": "Your computer isn't in a slash-rc account yet. Type /slash-rc cloud there to sign in.",
  computer: "Your computer isn't in a slash-rc account any more. Type /slash-rc cloud there to sign in again.",
  over: "Your time in slash-rc Cloud is over.",
};

const FULL = () => `${MOST_PHONES} phones are paired through Cloud, which is as many as it takes. Remove one first: ${commandName()} devices, then ${commandName()} unpair <id>.`;
// For the phone that brings a claim while this computer is in somebody else's account. whose: as account.whose has it.
const TAKEN = (whose) => `Your computer is in ${whose ? `the slash-rc account of ${whose}` : "somebody else's slash-rc account"}. If that isn't yours, type /slash-rc cloud leave on your computer, then try again.`;

const loadWebSocket = async () => (await import("../vendor/ws.mjs")).WebSocket;
const no = (message, status = 409, code = undefined) => Object.assign(new Error(message), { status, code });
const inHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const some = (all) => all.map((d) => plainName(d.name)).join(", "); // which can go to a model
const offToo = (all) => (all.length ? ` "Use it away from home" is off, too, for ${some(all)}. A tap on the phone at home turns it on again.` : "");
const staysOut = (core) => (core.live.length ? " What is still shared, at home or in a chat app, stays out of it until you type /slash-rc cloud there." : "");

export class Cloud {
  // home(id): whether a phone is paired at home.
  constructor({ config, version, computer, page, home, log = () => {}, load = loadWebSocket, file, now = Date.now }) {
    const { relay, app, account, invite } = config.cloud, service = account && !invite ? webUrl(account) : null; // a pass of one's own needs no account
    Object.assign(this, { config, version, computer, page, log, now, at: relayUrl(relay), app: webUrl(app), account: null, pairing: null, brought: "", peers: new Map(), core: null });
    this.configured = !!(this.at && this.app && (service || !account || invite));
    if ((relay || app || account) && !this.configured) log("cloud: \"relay\" has to look like wss://relay.example.org/v1 and \"app\" like https://app.example.org/ in config.json, and so does \"account\", if it's there");
    if (!this.configured) return;
    this.store = new CloudStore(this.at.host, file, home);
    this.guests = new GuestStore(this.at.host, () => (this.store.mine ? this.store.identity().room : ""), path.join(path.dirname(this.store.file), "guests.json"));
    // signing: somebody is asked to sign in, see `ask`. refused: somebody has said no to that. ended: how the last account ended, "computer" or "over". taken: the
    // pass that the relay goes by. later, tries: when to ask for a new pass again, after it didn't work.
    Object.assign(this, { account: service && new Account({ url: service, store: this.store, now }), signing: null, refused: false, ended: "", taken: null, later: 0, tries: 0 });
    if (this.account) this.door = new DoorHere({ cloud: this, account: this.account, from: computer, file: path.join(path.dirname(this.store.file), "door.json"), log });
    const onFault = (e) => log("error:", describe(e));
    this.host = new RelayHost({
      url: this.at.href, load, log, onFault,
      passes: () => this.passes,
      onPass: (pass, taken) => {
        if (taken) this.taken = { pass, last: this.account?.kept.last };
        if (!pass || pass !== this.brought) return;
        this.brought = "";
        if (taken) this.store.keepPass(pass);
      },
      fresh: async () => !!this.account?.known && this.renew().then(() => true, () => false),
      shut: () => this.shutOut(),
      onState: () => this.core?.tellCloud(),
      identity: () => this.store.identity(),
      // One's own phones first, if there are too many for the relay.
      list: () => ({ phones: [...this.store.list, ...this.guests.phones()].slice(0, MOST_PHONES).map((p) => p.route), pair: this.pairing ? { key: this.pairing.route.text, ttl: Math.min(900, this.pairing.ttl) } : null }),
      onCall: ({ as, key }) => (as === "pair" ? this.pairing?.route.text === key : !!(this.store.byRoute(key) || this.takesGuest(this.guests.byRoute(key)))),
      onLine: (line, call) => this.serve(line, call).catch((e) => { onFault(e); line.close(); }),
    });
  }

  // The core is made with this store in hand, so it comes second.
  use(core) {
    this.core = core;
    if (!this.configured) return;
    core.cloud = this;
    this.called(core.computer);
    core.onScopes.push(() => this.refresh());
    this.refresh();
    if (!this.account) return;
    if (this.guests.all.length) this.stillConnected();
    this.minutes = setInterval(() => this.tick(), MINUTE);
    this.minutes.unref();
    const { asked } = this.account.kept; // somebody was signing in when the daemon before this one ended
    if (asked?.until > this.now()) this.wait((this.signing = { until: asked.until, link: "", shown: new Set() }));
  }

  // This computer has another name. Only a phone that is let in hears it.
  called(name) {
    this.computer = name;
    if (this.door) this.door.from = name;
  }

  // The phones that came by a tap at home. While one is still being let in, it isn't.
  get away() {
    return this.store.all.filter((d) => d.from && d.id !== this.pairing?.device?.id);
  }

  // The sessions that somebody may see through here.
  get shared() {
    const away = this.away.length > 0;
    return [...(this.core?.sessions.values() || [])].filter((s) => s.scopes.cloud || (away && this.core.open(s, "away")) || this.core.guests?.who(s.sid).length);
  }

  // Connected exactly while there is a reason to be.
  refresh() {
    if (!this.configured) return;
    clearTimeout(this.linger);
    if (this.shared.length || this.pairing) {
      if (this.account && !this.passes.length) return; // somebody has to sign in first
      if (this.host.state === "on") this.host.update();
      else this.host.start(); // or, if it is waiting to try again, now
      this.tick();
    } else if (this.host.wanted) this.linger = setTimeout(() => this.host.stop(), LINGER_MS);
  }

  async serve(line, { as, key }) {
    const me = this.store.identity(), who = { relay: this.at.host, room: me.room };
    if (as === "pair") return this.pairing?.route.text === key ? this.pairing.serve(line, who, me) : line.close();
    const own = this.store.byRoute(key), phone = own || this.guests.byRoute(key);
    if (!phone) return line.close();
    if (!own && !this.takesGuest(phone)) return line.close();
    const { id, name, from, guest, user } = phone;
    const peer = new Peer({
      line, core: this.core, log: (what, e) => this.log(`${what}:`, describe(e)), dev: own ? { id, name, ...(from ? { via: "away", from } : { via: "cloud" }) } : { id, name: user, via: "guest", guest },
      still: () => !!(own ? this.store.get(id) : this.guests.phone(id)),
      onUp: (p) => {
        this.peers.get(id)?.line.close(); // the same phone, back on another connection
        this.peers.set(id, p);
        (own ? this.store : this.guests).touch(phone);
        this.pairing?.arrived(id);
      },
    });
    line.closed.then(() => { if (this.peers.get(id) === peer) this.peers.delete(id); });
    return peer.serve({ ...who, device: id }, { s: me.noise, rs: fromB64u(phone.key), psk: fromB64u(phone.psk) });
  }

  // ---- the account

  // What this computer can show the relay, the one to try first in front. One that a phone has brought counts from when the relay has taken this
  // computer with it. Until then the one before stays.
  get passes() {
    return [...new Set([this.brought, this.account?.pass, this.store.pass, this.config.cloud.invite])].filter(Boolean);
  }

  // Whether somebody has to sign in before this computer can connect.
  get signedOut() {
    return !!this.account && !this.account.pass && (!this.passes.length || this.host.why === "pass");
  }
  get outText() {
    if (this.signing?.many) return `Somebody has said yes to this computer, but it can't come in yet. ${this.signing.many}`;
    if (this.signing) return "Somebody has to sign in first. The code and the link for it are where /slash-rc cloud was typed.";
    if (this.refused) return "Somebody said not to add this computer to an account. /slash-rc cloud asks again.";
    if (this.ended === "over") return "Your time in slash-rc Cloud is over.";
    return `This computer isn't in a slash-rc account${this.ended ? " any more. /slash-rc cloud signs in again." : ". /slash-rc cloud signs in."}`;
  }
  // The same for when the relay takes none of its passes: a sentence, and why in a word.
  shutOut() {
    if (!this.account) return null;
    if (!this.account.pass) return [this.outText, "pass"];
    return [this.account.due ? "This computer's pass for slash-rc Cloud has run out, and there is no new one yet. Trying again later." : "slash-rc Cloud isn't taking this computer right now. Trying again later.", "closed"];
  }

  // Gets a new pass, if this computer is in an account. Whoever asks meanwhile gets the same answer. by: see account.renew.
  renew(ms, by) {
    return (this.renewing ??= this.account.renew(ms, by).then(() => this.isIn(), (e) => { this.isOut(e.code); throw e; }).finally(() => { this.renewing = null; }));
  }

  isIn() {
    Object.assign(this, { refused: false, ended: "", later: 0, tries: 0 });
    if (this.guests.all.length) this.stillConnected(); // with nobody to let go there is nothing to ask
    this.refresh(); // which connects, if there is a reason to, or tries again now
    this.core?.tellCloud();
  }

  // Whom the person here is connected with in slash-rc Cloud, [{ id, name }], or null if nobody can say right now. A guest whose connection is over is let in no more:
  // the service can't see to that by itself. Only its answer counts for that, and no error does.
  async stillConnected(ms) {
    const { account, guests, core } = this;
    if (!account?.pass) return null;
    return (this.asksPeople ??= account.people(ms).then((people) => {
      for (const { id } of guests.all) if (!people.some((p) => p.id === id)) core?.guests.remove(id, "you aren't connected any more");
      return people;
    }, (e) => {
      if (e.code !== "later" && e.code !== "often") this.log("no news of the account's people:", e.code || describe(e));
      return null;
    }).finally(() => { this.asksPeople = null; }));
  }

  // Whether a guest's phone can come in: not without an account, for only that says who is still connected with the person here, and not once they have had
  // enough for today. Each call counts for something, or calling again and again would cost nothing.
  takesGuest(phone) {
    return !!phone && !!this.account?.pass && !!this.core?.guests.spent(1024, phone.guest);
  }

  // It's in no account, or that one's time is over. What it has from there is worth nothing then, even if the relay would go by it for some time.
  isOut(code) {
    if (code !== "computer" && code !== "over") return;
    const { pass } = this.account;
    this.ended = pass || this.ended || code === "over" ? code : "";
    if (code === "computer") for (const { id } of this.guests.all) this.core?.guests.remove(id, "the computer isn't in the account any more"); // as with `leave`
    if (pass) {
      this.account.drop();
      this.log(code === "over" ? "the account's time is over" : "this computer isn't in an account any more");
      this.host.stop();
      this.refresh(); // it may have an invite as well
    }
    this.core?.tellCloud();
  }

  // Once a minute, and whenever there is a reason to connect. While Cloud is in use there is a new pass every ten minutes, or the word that this
  // computer is in no account any more. The relay goes by the pass that this computer came with, and hangs up when that one has run out. So this
  // computer comes back with a newer one before that, while no phone is here.
  tick() {
    const { account, host, taken } = this, now = this.now();
    if (!account?.pass || !host.wanted) return;
    if (account.due && now >= this.later) {
      this.later = now + Math.min(HOUR, MINUTE * 2 ** this.tries++);
      this.renew().catch((e) => this.log("no new pass for the relay:", e.code || describe(e)));
    } else if (taken && taken.pass !== account.pass && now > taken.last && !this.pairing) host.again();
  }

  // Gets a link that somebody can sign in with, and then asks every few seconds whether they have.
  async ask() {
    const { link, ask, until } = await this.account.ask();
    this.log("somebody is asked to sign in");
    this.refused = false;
    const { p, url } = this.signing || {}; // the code, which can be good for longer
    this.wait((this.signing = { link, ask, until, many: "", shown: new Set(), p, url }));
  }

  // One request for both, the link and the code, and whichever brings this computer into an account ends the other. now.p: the code that is on the screen
  // (`fresh`), until another one takes its place.
  async wait(now) {
    const linked = () => this.now() < now.until + GRACE_MS, coded = () => !!now.p && /^(expired)?$/.test(now.p.over) && Date.now() < now.p.expires + GRACE_MS;
    for (let ms = ASK_MS; ;) {
      await new Promise((r) => { now.timer = setTimeout(r, ms); });
      if (this.signing !== now) return;
      let code = "";
      try { await this.renew(undefined, { ask: linked() ? now.ask : undefined, claim: coded() ? now.p.claim : undefined }); } catch (e) {
        code = e.code || "later";
        if (code === "many" && !now.many) this.log("the account has as many computers as it takes");
        now.many = code === "many" ? e.message : "";
      }
      if (this.signing !== now) return; // they typed it once more, and that has seen to it
      if (code && !/^(over|used)$/.test(code) && (linked() || coded())) {
        ms = code === "often" ? SLOWER_MS : ASK_MS;
        continue;
      }
      this.refused = code === "used";
      if (!code || this.refused) this.log(code ? "somebody said not to add this computer" : "this computer is in an account");
      this.signed();
      if (code) now.p?.end("expired"); // it leads nowhere any more
      return this.core.tellCloud();
    }
  }

  // Nobody has to sign in any more, or they took too long.
  signed() {
    clearTimeout(this.signing?.timer);
    this.signing = null;
    if (this.account.kept.asked) try { this.store.keepAccount(this.account.host, { asked: undefined }); } catch { /* it's over by its time, too */ }
  }

  // For whoever typed it: where to sign in, or null if this computer is in by now. A second session gets the same link, unless somebody has said no
  // to it meanwhile.
  async signIn(sid) {
    const { account } = this;
    if (account.known) {
      const { ask, p } = this.signing || {};
      await this.renew(5e3, { ask, claim: p && !p.over ? p.claim : undefined }).catch((e) => {
        if (e.code === "used") this.signed();
        else if (!/^(computer|claim)$/.test(e.code)) throw e;
      });
      if (account.pass) { this.signed(); return null; }
    }
    if (!(this.signing?.link && this.signing.until - this.now() > ENOUGH_MS)) await (this.asking ??= this.ask().finally(() => { this.asking = null; }));
    const now = this.signing;
    if (!now) return null; // a phone has brought what it takes
    now.shown.add(sid);
    try { this.store.keepAccount(account.host, { asked: { until: now.until } }); } catch { /* it's only for a restart */ }
    return { link: now.link, words: account.words, until: now.until };
  }

  // The code beside that link. The relay takes no computer without a pass, so it hears of this code once somebody has said yes, and it goes on then: the phone that
  // has scanned it knocks there. A second session gets the same one, too.
  fresh(command, signIn) {
    const { signing: now } = this;
    if (!now.p || this.pairing !== now.p || now.p.ttl * 1000 <= ENOUGH_MS) {
      Object.assign(now, this.make({ minutes: this.config.pairCodeMinutes, command, fresh: true }));
      this.log("cloud pairing code issued, for a computer in no account");
    }
    return this.show({ p: now.p, url: now.url, command, signIn });
  }

  // This computer leaves its account: a new key for it, its phones stay paired, and sessions shared through Cloud wait until somebody signs in
  // again, which the next /slash-rc cloud asks for. That is also how it moves to another account.
  async leave() {
    const { account } = this;
    if (!this.configured) throw no("slash-rc Cloud isn't set up on this computer.");
    if (!account) return { message: "This computer uses slash-rc Cloud without an account, so there is none to leave." };
    clearTimeout(this.signing?.timer);
    Object.assign(this, { signing: null, refused: false, ended: "", taken: null, later: 0, tries: 0, brought: "" });
    this.door.close();
    this.pairing?.end("replaced"); // whoever has its code may be the one because of whom somebody types this
    for (const { id } of this.guests.all) this.core.guests.remove(id, "the computer has left its account"); // they were guests of that account's person
    const { words, told } = await account.leave(() => { this.host.stop(); this.refresh(); this.core?.tellCloud(); });
    if (!words) return { message: "This computer isn't in a slash-rc account. /slash-rc cloud signs in." };
    this.log("this computer has left its account");
    const listed = told ? "" : ` slash-rc Cloud couldn't be reached, so the account lists it until somebody removes it there: ${account.url}.`;
    return { message: `This computer has left its slash-rc account, where it was ${words}.${listed} Its phones stay paired. /slash-rc cloud signs in again, and then it has another name.` };
  }

  // Before a phone's tap can do anything. claim: what it has brought from the service, where somebody is signed in on it.
  async enter(claim) {
    const { account } = this;
    try {
      if (claim) {
        await account.redeem(claim);
        this.signed();
        this.log("this computer is in an account");
        this.isIn();
      } else if (account.known) await this.renew(5e3);
      else throw no("", 409, "computer");
    } catch (e) {
      if (!e.code || e.code === "room") throw e;
      this.isOut(e.code);
      if (e.code === "taken") throw no(TAKEN(account.whose), 409, "taken");
      if (e.code === "computer" || e.code === "claim") throw no(OUT_ON_PHONE[this.ended], 409, "pass");
      throw no(e.message, 409, /^(over|many)$/.test(e.code) ? e.code : "offline");
    }
  }

  // ---- what the person can ask for, through /slash-rc or the slash-rc command

  status() {
    if (!this.configured) return { configured: false };
    const { state, detail } = this.host, { account, signedOut } = this;
    const text = signedOut ? this.outText : state === "on" ? "Connected to the relay." : state === "off" ? "Not connected: nothing is shared through it right now." : detail || "Connecting to the relay.";
    return {
      configured: true, state, text, app: this.app, relay: this.at.host,
      ...(account?.pass ? { account: { url: account.url, words: account.words, whose: account.whose, ...(account.handle ? { handle: account.handle } : {}) } } : {}),
      ...(signedOut ? { signIn: { shown: [...(this.signing?.shown || [])] } } : {}), // somebody has to, and the sessions that have shown them where
    };
  }

  // For whoever typed it: a code for a phone, with `signIn` if somebody has to sign in first, or {} if a phone is paired and that was all.
  // command: what they type for slash-rc there. code: whether they want one in any case. sid: the session.
  async begin({ command = "/slash-rc", code = true, sid = "" } = {}) {
    if (!this.configured) throw no("slash-rc Cloud isn't set up on this computer.");
    for (let n = 0; ; n++) {
      const signIn = this.signedOut && (await this.signIn(sid));
      if (signIn) return { signIn, ...this.fresh(command, signIn) };
      if (!code && this.store.list.length) return {};
      try { return await this.pair(command); } catch (e) {
        if (n || !this.signedOut) throw e; // else it has just heard that it isn't in an account any more
      }
    }
  }

  // For slash-rc's iPhone app, in words for somebody on a phone. While it tries again it stays as it was. signIn: the account service, for as long as this waits for
  // somebody to sign in there. The app can do that and bring a claim with its tap. It doesn't help an account whose time is over, so there it isn't said.
  forPhone() {
    if (this.signedOut) return { state: this.ended ? "refused" : "off", text: OUT_ON_PHONE[this.ended], ...(this.ended === "over" ? {} : { signIn: this.account.url }) };
    const { state: now, why } = this.host, state = now === "connecting" && why ? (why === "offline" ? "down" : "refused") : now, [says] = ON_PHONE[why] || [];
    const text = state === "on" ? "Your computer is connected to slash-rc Cloud."
      : state === "off" ? "Your computer connects to slash-rc Cloud as soon as a session is shared."
      : says ? `${says}${why === "pass" ? "" : " It keeps trying."}` : "Your computer is connecting to slash-rc Cloud.";
    return { state, text };
  }

  // For whoever types /slash-rc: the phones that see this session away from home as well, by name. "" if there is none. Nobody waits for the relay for that.
  // only: they see it no other way, because this computer is out of a phone's direct reach.
  reach(s, only = false) {
    const names = this.configured && this.core.open(s, "away") ? some(this.away) : "";
    if (!names) return "";
    const { state } = this.host, detail = this.signedOut ? this.outText : this.host.detail;
    if (state !== "on" && detail) return `${only ? "Through slash-rc Cloud" : "Away from home"} it doesn't work right now, for ${names}: ${detail}`;
    const soon = state === "on" ? "" : ", as soon as this computer is connected";
    return only ? `It works through slash-rc Cloud${soon}: ${names}.` : `Away from home it works too${soon}, through slash-rc Cloud: ${names}.`;
  }

  // A new code. Whoever comes with one that has been replaced, or is over, isn't let in. known: the phone that it is for, if it is shown nowhere, see CloudPairing.
  // fresh: this computer is in no account yet, and the code says so.
  make({ minutes, command = "", known = null, fresh = false }) {
    const { room } = this.store.identity(), { text: key = "" } = fresh ? this.account.key : {};
    this.pairing?.end("replaced");
    let had = []; // that phone's earlier keys. It has no use for them, or it wouldn't have asked
    const p = (this.pairing = new CloudPairing({
      minutes, command, known, fresh, computer: this.computer, version: this.version, log: this.log,
      add: (phone) => {
        if (phone.guest) {
          const d = this.guests.add({ ...phone, ...phone.guest });
          this.log("a guest was let in");
          this.core.entered("guest", { ...phone.guest, id: d.id });
          this.host.update();
          return d;
        }
        const before = this.store.phones.filter((d) => known?.id && d.from === known.id), d = this.store.add(phone);
        had = before;
        this.log("phone paired through Cloud");
        if (!phone.from) this.core.entered(d.own ? "own" : "phone", d); // one that is in already has a second way now
        this.host.update();
        return d;
      },
      remove: (d) => (d.guest ? this.core.guests.leave(d) : this.store.revoke(d.id)),
      onEnd: () => {
        if (this.pairing !== p) return;
        this.pairing = null;
        for (const d of had) this.core.cut(d);
        if (!known) this.page.remove();
        this.refresh();
        this.core.tellCloud();
        this.core.relist(); // somebody may have been let in
      },
    }));
    return { p, url: writeCode(this.app, room, p.secret, key) };
  }

  // The same, once the relay knows it, so that using it works.
  async code(what) {
    const made = this.make(what), { p } = made;
    clearTimeout(this.linger);
    this.host.start(); // or, if it is waiting to try again, now
    try {
      await this.host.update(15e3);
    } catch (e) {
      p.end("failed");
      if (p.over === "failed") throw e;
    }
    if (p.over) throw no("Another phone was being let in at the same moment, so this has stopped. Try again.", 409, "replaced");
    return made;
  }

  // A new code, to be shown. command: what they typed for it, which differs between tools.
  async pair(command = "/slash-rc") {
    if (!this.configured) throw no("slash-rc Cloud isn't set up on this computer.");
    if (this.store.list.length >= MOST_PHONES) throw no(FULL());
    const { p, url } = await this.code({ minutes: this.config.pairCodeMinutes, command }).catch((e) => { throw e.why ? no(`Couldn't get a pairing code to the relay. ${e.message}`) : e; });
    this.log("cloud pairing code issued");
    return this.show({ p, url, command });
  }

  // What there is to show of a code: on a page, and for a terminal. signIn: where somebody can sign in first, for a computer that is in no account.
  show({ p, url, command, signIn }) {
    const account = this.account?.pass ? { whose: this.account.whose } : null; // for whoseNow, beside the code wherever it is shown
    return {
      ...this.page.write({
        url, expires: p.expires, title: "Pair your phone · slash-rc Cloud", signIn: signIn?.link,
        how: signIn ? `Use its camera, and sign in there. Your phone then asks whether to add this computer, <b>${signIn.words}</b>, to your account.`
          : "Use its camera. Any network will do. On an iPhone, add slash-rc to your Home Screen when it asks, then open it from there.",
        after: `Your phone then shows a 6-digit number: type <b>${command} confirm</b> and that number where you typed ${command} cloud. Without it nobody gets in, but don’t share the code all the same.</p><p>${ONLY_YOURS}${account ? `</p><p>${inHtml(inWhose(account))} Not you? <b>${command} cloud leave</b>` : ""}`,
      }),
      expires: p.expires, open: () => this.pairing === p, ...(account ? { account } : {}),
    };
  }

  // slash-rc's iPhone app asks at home to come through Cloud as well. The core has seen to it that it may (`useAway`). have: its id from there, if it has one.
  // pass: what the relay is to be shown for this computer. claim: what puts this computer into the account of whoever is signed in on that phone. One that is
  // in an account needs none. With one all the same, the phone hears if it's somebody else's account: a claim takes no computer out of one.
  // Returns { on: true } if that phone is in already, or a code that only it gets to see.
  async letIn({ id, name }, { have, pass, claim }) {
    const now = this.pairing;
    if (now?.known?.id === id && now.device && now.device.id === have) now.arrived(have); // it says so itself: it has its keys
    if (pass !== undefined && !(typeof pass === "string" && PASS.test(pass))) throw no("That isn't a pass for slash-rc Cloud.", 409, "pass");
    if (claim !== undefined && !(typeof claim === "string" && CLAIM.test(claim))) throw no("That sign-in didn't work. Try again.", 409, "pass");
    this.brought = pass || this.brought;
    if (this.signedOut) {
      await this.enter(claim);
      if (this.pairing?.fresh) this.pairing.end("replaced"); // it was there to sign in with, which this phone has done
    } else if (claim && this.account) await this.enter(claim).catch((e) => { if (e.code === "taken") throw e; }); // whose it is counts, nothing else
    if (this.store.list.some((p) => p.id === have && p.from === id)) {
      if (pass && this.shared.length) this.host.start(); // or it would wait minutes before it tries again
      return { on: true };
    }
    const { p, url } = await this.quietly({ id, name, who: id }, { claim, what: "a phone at home asks to come through Cloud as well" });
    return { code: url, expires: p.expires };
  }

  // A phone that manages this computer lets one more in: its person has typed the number that the new one shows (`letAnotherIn` in lib/core.mjs). by: its id.
  // still(): whether it may do that, now that it is about to happen. The code is for that one phone, and the one that asked passes it on sealed.
  async another({ name, by, still }) {
    if (this.signedOut) await this.enter();
    const { p, url } = await this.quietly({ name, own: true, by, who: by }, { still: () => { if (!still()) throw no("That phone may not let anybody in any more.", 403, "manage"); }, what: "a phone lets another one in" });
    return { code: url, expires: p.expires };
  }

  // The same for a guest's phone. A code of its own kind: whoever comes with it is a guest, whatever they say. guest: { person, user }.
  async guestCode({ person, user, by, still }) {
    if (this.signedOut) await this.enter();
    const { p, url } = await this.quietly({ guest: await this.known({ person, user }), by, who: by }, { still: () => { if (!still()) throw no("That phone may not let anybody in any more.", 403, "manage"); }, what: "a phone lets a guest in" });
    return { code: url, expires: p.expires };
  }

  // Whether the person here is connected with somebody of that name, by that connection, as the service says it now. Throws if not.
  async known({ person, user }) {
    const people = await this.stillConnected(5e3), of = this.account?.handle;
    if (!people) throw no("slash-rc Cloud can't be reached right now, so nobody was let in. Try again in a few minutes.", 409, "offline");
    if (!of) throw no("You have no user name in slash-rc Cloud yet. Choose one in the app first.", 409, "handle");
    if (!people.some((p) => p.id === person && p.name === user)) throw no(`You aren't connected with @${user} in slash-rc Cloud.`, 409, "person");
    this.guests.check({ person, user });
    return { person, user, of };
  }

  // A phone that waits at the door of this computer's account, and whose number a person has just typed here (door.mjs). It is the person's own by that. Gives { p, url,
  // instead }: whether this has taken the place of a code that is on the screen. Nobody needs that one any more who types a number that belongs to no phone here.
  async forItsNumber(name, still, guest = null) {
    if (this.signedOut) await this.renew(5e3);
    return this.quietly({ ...(guest ? { guest: await this.known(guest) } : { name, own: true }), who: {} }, { still, first: true, what: "a phone is let in by its number" });
  }

  // Somebody has typed this number here, and nobody shows it who waits at this computer itself. Gives { ok, code, message }, or null if this computer goes by no account.
  // user: whose number that is, if somebody has said that it is a guest's.
  async atDoor(number, command, user = "") {
    const { account } = this, out = { ok: false, code: "computer", message: NOT_IN(command) };
    if (!account) return null;
    if (!account.known || this.signing) return out;
    if (!/^\d{6}$/.test(number)) return { ok: false, code: "number", message: `Type the 6-digit number that the phone shows, as in ${command} confirm 123456.` };
    if (user) {
      const people = await this.stillConnected(5e3), of = account.handle, not = (code, message) => ({ ok: false, code, message });
      if (people && !of) return not("handle", "You have no user name in slash-rc Cloud yet. Choose one in the app first.");
      if (people && !people.some((p) => p.name === user)) return not("person", `You aren't connected with @${user} in slash-rc Cloud. Ask them in the app first.`);
      if (!people) return not("later", "slash-rc Cloud can't be reached right now, so nobody was let in. Try again in a few minutes.");
      return this.door.open(number, { of, as: user });
    }
    if (this.store.list.length >= MOST_PHONES) return { ok: false, code: "phones", message: FULL() };
    const said = await this.door.open(number);
    return said.code === "computer" ? out : said;
  }

  // A code that is shown nowhere, for one phone: { p, url }. There is one at a time, and whoever has it uses it at once. So the next one waits for that, but
  // not for long, and not if it is for the same phone (known.who) as before, which has given its earlier one up then. still(): throws if it isn't to be any more, now
  // that it is about to happen. first: a code that is on the screen makes room.
  async quietly(known, { claim, what, still = () => {}, first = false }) {
    const late = performance.now() + TURN_MS;
    for (let p, ms; (p = this.pairing)?.known && p.known.who !== known.who && (ms = late - performance.now()) > 0;) await Promise.race([p.done, new Promise((r) => { setTimeout(r, ms).unref(); })]);
    still();
    const instead = !!this.pairing && !this.pairing.known;
    if (instead && !first) {
      const minutes = Math.ceil(this.pairing.ttl / 60);
      throw no(`Your computer is showing a pairing code for Cloud right now. Try again once somebody has used that, or in ${minutes === 1 ? "a minute" : `${minutes} minutes`}.`, 409, "busy");
    }
    if (this.store.list.filter((p) => !known.id || p.from !== known.id).length + (known.guest ? this.guests.phones().length : 0) >= MOST_PHONES) throw no(`${MOST_PHONES} phones use your computer through Cloud already, which is as many as it takes. Unpair one of them first.`, 409, "phones");
    try { this.store.identity(); } catch { throw no("Your computer couldn't write its keys down. Its disk may be full. Make room there, then try again.", 507, "room"); }
    this.log(what);
    const code = () => this.code({ minutes: TAP_MIN, known });
    try {
      const { p, url } = await code().catch(async (e) => {
        if (!e.why || !this.signedOut) throw e;
        await this.enter(claim); // it has just heard that it isn't in an account any more
        return code();
      });
      return { p, url, instead };
    } catch (e) {
      if (!e.why) throw e;
      throw no((ON_PHONE[e.why] || ON_PHONE.offline).filter(Boolean).join(" "), 409, /^(pass|full)$/.test(e.why) ? e.why : "offline");
    }
  }

  // That phone isn't paired any more, or has turned this off, so nobody gets in here with a code it has asked for, neither itself nor another one.
  forget(id) {
    const { who, guest } = this.pairing?.known || {};
    if (who === id || guest?.person === id) this.pairing.end("replaced");
  }

  // Whether the phone that waits here shows this number.
  has(number) {
    return !!number && this.pairing?.number === number;
  }

  async confirm(code) {
    if (!this.configured) return { ok: false, message: "slash-rc Cloud isn't set up on this computer." };
    const { pairing: p } = this;
    if (!p || p.known) return { ok: false, message: "No code is waiting for a phone. Type /slash-rc cloud pair for one." };
    if (p.fresh && this.store.list.length >= MOST_PHONES) return { ok: false, message: FULL() };
    const answer = await p.confirm(code);
    // When that code was shown, nobody had signed in yet. So this is the first place to say in whose account the computer is.
    return p.fresh && this.account.pass ? { ...answer, message: `${answer.message} ${whoseNow(this.account, p.command)}` } : answer;
  }

  // Cuts everything off that goes through Cloud, and what is shared elsewhere stays out of it until somebody shares it again. Phones stay paired, but one that came by
  // a tap at home needs another one to come away from home.
  off(why = "Cloud was turned off on the computer") {
    if (!this.configured) return { message: "slash-rc Cloud isn't set up on this computer." };
    this.door?.close();
    this.pairing?.end("replaced");
    const { length } = this.shared, { away } = this;
    clearTimeout(this.linger);
    setTimeout(() => { if (!this.shared.length && !this.pairing) this.host.stop(); }, 300);
    let failed = null;
    try { this.core.turnAllOff("cloud", why); } catch (e) { failed = e; }
    if (away.map((d) => this.core.cut(d)).includes("unwritten")) failed ??= new Error("it's off, but that couldn't be written down. Is the disk full? It would be on again after a restart of slash-rc.");
    if (failed) throw failed;
    return { message: `slash-rc Cloud is off${length ? `: ${length} session${length === 1 ? " is" : "s are"} no longer shared through it` : ""}.${staysOut(this.core) || " /slash-rc cloud shares a session again."} Paired phones stay paired.${offToo(away)}` };
  }

  // Forgets every phone paired through this relay, and makes new keys the next time. What can't be written down keeps nobody in.
  async reset() {
    if (!this.configured) return { message: "slash-rc Cloud isn't set up on this computer." };
    const { away, account } = this, name = account?.known ? account.words : this.resetting ?? ""; // the try after a full disk names it as well
    this.resetting = name;
    if (account) { // first what lets it in in that account's name, here and on disk
      clearTimeout(this.signing?.timer);
      Object.assign(this, { signing: null, ended: "", taken: null });
      this.store.dropAccount(account.host);
      try { this.store.save(); } catch { /* it's written once more below, and if that fails too it says so */ }
    }
    try { this.off(); } catch { /* nobody is let in to it any more */ }
    for (const { id } of this.guests.all) this.core.guests.remove(id);
    for (const { id } of [...this.store.list]) this.core.revoke(id); // those that came by a tap at home are out, and stay paired there
    await new Promise((r) => { setTimeout(r, 300); }); // they hear it first, over what is still connected
    this.host.stop();
    try { this.store.reset(); } catch { throw no("Every phone paired through slash-rc Cloud is cut off, but that couldn't be written down. Is the disk full? They would be back after a restart of slash-rc. Make room, then type this again.", 507); }
    this.resetting = null;
    if (!name) return { message: "Every phone paired through slash-rc Cloud is unpaired, and this computer has new keys. Pair again with /slash-rc cloud." + staysOut(this.core) + offToo(away) };
    return { message: `Every phone paired through slash-rc Cloud is unpaired, and this computer has new keys, for its account as well. /slash-rc cloud signs in and pairs again. It has another name in the account then. The old one, ${name}, you can remove at ${account.url}.${staysOut(this.core)}${offToo(away)}` };
  }

  // ---- what the core asks of the phones' store

  get devices() {
    if (!this.configured) return {};
    const { store } = this, cloud = this;
    const same = {
      public: (d) => store.public(d),
      isOwn: (id) => store.isOwn(id),
      setOwn: (id) => store.setOwn(id),
      letInBy: (id) => store.letInBy(id),
      late: () => store.late(),
      revoke: (id) => {
        const gone = store.revoke(id);
        // The phone is told over its own connection first; this computer already refuses it.
        if (gone) setTimeout(() => this.refresh(), 300);
        return gone;
      },
    };
    return { cloud: { ...same, get all() { return store.all.filter((d) => !d.from); } }, away: { ...same, get all() { return cloud.away; } }, guest: this.guests };
  }

  stop() {
    clearInterval(this.minutes);
    clearTimeout(this.signing?.timer);
    this.door?.close();
    this.pairing?.end("replaced");
    this.host?.stop();
  }
}
