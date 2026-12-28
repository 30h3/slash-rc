// slash-rc Cloud, the computer's side. It connects out to one relay, which the person chose in config.json, and only while somebody
// could see a session through it, or a pairing code waits. The relay passes on frames it can't read; who may do what is decided by
// the core, as for phones at home.
//
// A phone gets in with a code from this computer's screen and a number that a person types here, or by a tap in slash-rc's iPhone app
// at home ("Use it away from home"). Those have `from`, their id at home, and to the core they come "away".
import { SESSION } from "../../web/channel.js";
import { fromB64u } from "../../web/encode.js";
import { writeCode } from "../../web/pair-code.js";
import { relayUrl } from "../../web/relay.js";
import { describe } from "../http.mjs";
import { commandName } from "../paths.mjs";
import { RelayHost } from "./host.mjs";
import { CloudPairing } from "./pairing.mjs";
import { Peer } from "./peer.mjs";
import { CloudStore, MOST_PHONES } from "./store.mjs";

const LINGER_MS = 5e3; // after the last session goes, so its phones hear about it
const TAP_MIN = 3; // how long a code is good that a phone gets at home: it uses it at once, and nobody sees it
const PASS = /^[A-Za-z0-9_.-]{20,400}$/;

// The app's address: https, or this same computer for tests.
function appUrl(text) {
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
};

const loadWebSocket = async () => (await import("../vendor/ws.mjs")).WebSocket;
const no = (message, status = 409, code = undefined) => Object.assign(new Error(message), { status, code });
const some = (all) => all.map((d) => d.name.replace(/[^\p{L}\p{N} '’().-]/gu, "").slice(0, 40)).join(", "); // by name, which can go to a model
const offToo = (all) => (all.length ? ` "Use it away from home" is off, too, for ${some(all)}. A tap on the phone at home turns it on again.` : "");

export class Cloud {
  // home(id): whether a phone is paired at home.
  constructor({ config, version, computer, page, home, log = () => {}, load = loadWebSocket, file }) {
    const { relay, app, invite } = config.cloud;
    Object.assign(this, { config, version, computer, page, log, at: relayUrl(relay), app: appUrl(app), pairing: null, brought: "", peers: new Map(), core: null });
    this.configured = !!(this.at && this.app);
    if ((relay || app) && !this.configured) log("cloud: \"relay\" has to look like wss://relay.example.org/v1 and \"app\" like https://app.example.org/ in config.json");
    if (!this.configured) return;
    this.store = new CloudStore(this.at.host, file, home);
    const onFault = (e) => log("error:", describe(e));
    this.host = new RelayHost({
      url: this.at.href, load, log, onFault,
      // One that a phone has brought counts from when the relay has taken this computer with it. Until then the one before stays.
      passes: () => [...new Set([this.brought, this.store.pass, invite])].filter(Boolean),
      onPass: (pass, taken) => {
        if (!pass || pass !== this.brought) return;
        this.brought = "";
        if (taken) this.store.keepPass(pass);
      },
      onState: () => this.core?.tellCloud(),
      identity: () => this.store.identity(),
      list: () => ({ phones: this.store.list.slice(0, MOST_PHONES).map((p) => p.route), pair: this.pairing ? { key: this.pairing.route.text, ttl: Math.min(900, this.pairing.ttl) } : null }),
      onCall: ({ as, key }) => (as === "pair" ? this.pairing?.route.text === key : !!this.store.byRoute(key)),
      onLine: (line, call) => this.serve(line, call).catch((e) => { onFault(e); line.close(); }),
    });
  }

  // The core is made with this store in hand, so it comes second.
  use(core) {
    this.core = core;
    if (!this.configured) return;
    core.cloud = this;
    core.onScopes.push(() => this.refresh());
    this.refresh();
  }

  // The phones that came by a tap at home. While one is still being let in, it isn't.
  get away() {
    return this.store.all.filter((d) => d.from && d.id !== this.pairing?.device?.id);
  }

  // The sessions that somebody may see through here.
  get shared() {
    const away = this.away.length > 0;
    return [...(this.core?.sessions.values() || [])].filter((s) => s.scopes.cloud || (away && this.core.open(s, "away")));
  }

  // Connected exactly while there is a reason to be.
  refresh() {
    if (!this.configured) return;
    clearTimeout(this.linger);
    if (this.shared.length || this.pairing) {
      if (this.host.state === "on") this.host.update();
      else this.host.start(); // or, if it is waiting to try again, now
    } else if (this.host.wanted) this.linger = setTimeout(() => this.host.stop(), LINGER_MS);
  }

  async serve(line, { as, key }) {
    const me = this.store.identity(), who = { relay: this.at.host, room: me.room };
    if (as === "pair") return this.pairing?.route.text === key ? this.pairing.serve(line, who, me) : line.close();
    const phone = this.store.byRoute(key);
    if (!phone) return line.close();
    const { id, name, from } = phone;
    const peer = new Peer({
      line, core: this.core, log: (what, e) => this.log(`${what}:`, describe(e)), dev: { id, name, ...(from ? { via: "away", from } : { via: "cloud" }) },
      still: () => !!this.store.get(id),
      onUp: (p) => {
        this.peers.get(id)?.line.close(); // the same phone, back on another connection
        this.peers.set(id, p);
        this.store.touch(phone);
        this.pairing?.arrived(id);
      },
    });
    line.closed.then(() => { if (this.peers.get(id) === peer) this.peers.delete(id); });
    return peer.serve({ ...who, device: id }, { s: me.noise, rs: fromB64u(phone.key), psk: fromB64u(phone.psk) });
  }

  // ---- what the person can ask for, through /slash-rc or the slash-rc command

  status() {
    if (!this.configured) return { configured: false };
    const { state, detail } = this.host;
    const text = state === "on" ? "Connected to the relay." : state === "off" ? "Not connected: nothing is shared through it right now." : detail || "Connecting to the relay.";
    return { configured: true, state, text, app: this.app, relay: this.at.host };
  }

  // For slash-rc's iPhone app, in words for somebody on a phone. While it tries again it stays as it was.
  forPhone() {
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
    const { state, detail } = this.host;
    if (state !== "on" && detail) return `${only ? "Through slash-rc Cloud" : "Away from home"} it doesn't work right now, for ${names}: ${detail}`;
    const soon = state === "on" ? "" : ", as soon as this computer is connected";
    return only ? `It works through slash-rc Cloud${soon}: ${names}.` : `Away from home it works too${soon}, through slash-rc Cloud: ${names}.`;
  }

  // A code that the relay knows by now, so that using it works. known: the phone at home that it is for. Whoever comes with one that has been replaced,
  // or is over, isn't let in.
  async code({ minutes, command = "", known = null }) {
    this.pairing?.end("replaced");
    let had = []; // that phone's earlier keys. It has no use for them, or it wouldn't have asked
    const p = (this.pairing = new CloudPairing({
      minutes, command, known, computer: this.computer, version: this.version, log: this.log,
      add: (phone) => {
        const before = this.store.phones.filter((d) => known && d.from === known.id), d = this.store.add(phone);
        had = before;
        this.log("phone paired through Cloud");
        this.host.update();
        return d;
      },
      remove: (d) => this.store.revoke(d.id),
      onEnd: () => {
        if (this.pairing !== p) return;
        this.pairing = null;
        for (const d of had) this.core.cut(d);
        if (!known) this.page.remove();
        this.refresh();
        this.core.tellCloud();
      },
    }));
    clearTimeout(this.linger);
    this.host.start(); // or, if it is waiting to try again, now
    try {
      await this.host.update(15e3);
    } catch (e) {
      p.end("failed");
      if (p.over === "failed") throw e;
    }
    if (p.over) throw no("Another phone was being let in at the same moment, so this has stopped. Try again.", 409, "replaced");
    return { p, url: writeCode(this.app, this.store.identity().room, p.secret) };
  }

  // A new code, to be shown. command: what they typed for it, which differs between tools.
  async pair(command = "/slash-rc") {
    if (!this.configured) throw no("slash-rc Cloud isn't set up on this computer.");
    if (this.store.list.length >= MOST_PHONES) throw no(`${MOST_PHONES} phones are paired through Cloud, which is as many as it takes. Remove one first: ${commandName()} devices, then ${commandName()} unpair <id>.`);
    const { p, url } = await this.code({ minutes: this.config.pairCodeMinutes, command }).catch((e) => { throw e.why ? no(`Couldn't get a pairing code to the relay. ${e.message}`) : e; });
    this.log("cloud pairing code issued");
    return {
      ...this.page.write({
        url, expires: p.expires, title: "Pair your phone · slash-rc Cloud",
        how: "Use its camera. Any network will do. On an iPhone, add slash-rc to your Home Screen when it asks, then open it from there.",
        after: `Your phone then shows a 6-digit number: type <b>${command} confirm</b> and that number where you typed ${command} cloud. Without it nobody gets in, but don’t share the code all the same.`,
      }),
      expires: p.expires, open: () => this.pairing === p,
    };
  }

  // slash-rc's iPhone app asks at home to come through Cloud as well. The core has seen to it that it may (`useAway`). have: its id from there, if it has one.
  // pass: what the relay is to be shown for this computer. Returns { on: true } if that phone is in already, or a code that only it gets to see.
  async letIn({ id, name }, { have, pass }) {
    const now = this.pairing;
    if (now?.known?.id === id && now.device && now.device.id === have) now.arrived(have); // it says so itself: it has its keys
    if (pass !== undefined && !(typeof pass === "string" && PASS.test(pass))) throw no("That isn't a pass for slash-rc Cloud.", 409, "pass");
    const { list } = this.store, others = list.filter((p) => p.from !== id);
    this.brought = pass || this.brought;
    if (list.some((p) => p.id === have && p.from === id)) {
      if (pass && this.shared.length) this.host.start(); // or it would wait minutes before it tries again
      return { on: true };
    }
    if (this.pairing && !this.pairing.known) {
      const minutes = Math.ceil(this.pairing.ttl / 60);
      throw no(`Your computer is showing a pairing code for Cloud right now. Try again once somebody has used that, or in ${minutes === 1 ? "a minute" : `${minutes} minutes`}.`, 409, "busy");
    }
    if (others.length >= MOST_PHONES) throw no(`${MOST_PHONES} phones use your computer through Cloud already, which is as many as it takes. Unpair one of them first.`, 409, "phones");
    try { this.store.identity(); } catch { throw no("Your computer couldn't write its keys down. Its disk may be full. Make room there, then try again.", 507, "room"); }
    this.log("a phone at home asks to come through Cloud as well");
    try {
      const { p, url } = await this.code({ minutes: TAP_MIN, known: { id, name } });
      return { code: url, expires: p.expires };
    } catch (e) {
      if (!e.why) throw e;
      throw no((ON_PHONE[e.why] || ON_PHONE.offline).filter(Boolean).join(" "), 409, /^(pass|full)$/.test(e.why) ? e.why : "offline");
    }
  }

  // That phone isn't paired at home any more, or has turned this off, so it doesn't get in here with a code it has asked for.
  forget(id) {
    if (this.pairing?.known?.id === id) this.pairing.end("replaced");
  }

  async confirm(code) {
    if (!this.configured) return { ok: false, message: "slash-rc Cloud isn't set up on this computer." };
    if (!this.pairing || this.pairing.known) return { ok: false, message: "No code is waiting for a phone. Type /slash-rc cloud pair for one." };
    return this.pairing.confirm(code);
  }

  // Cuts everything off that goes through Cloud. Phones stay paired, but one that came by a tap at home needs another one to come away from home.
  off(why = "Cloud was turned off on the computer") {
    if (!this.configured) return { message: "slash-rc Cloud isn't set up on this computer." };
    this.pairing?.end("replaced");
    const { length } = this.shared, { away } = this;
    clearTimeout(this.linger);
    setTimeout(() => { if (!this.shared.length && !this.pairing) this.host.stop(); }, 300);
    let failed = null;
    try { this.core.turnAllOff("cloud", why); } catch (e) { failed = e; }
    if (away.map((d) => this.core.cut(d)).includes("unwritten")) failed ??= new Error("it's off, but that couldn't be written down. Is the disk full? It would be on again after a restart of slash-rc.");
    if (failed) throw failed;
    return { message: `slash-rc Cloud is off${length ? `: ${length} session${length === 1 ? " is" : "s are"} no longer shared through it` : ""}. Paired phones stay paired; /slash-rc cloud shares a session again.${offToo(away)}` };
  }

  // Forgets every phone paired through this relay, and makes new keys the next time. What can't be written down keeps nobody in.
  async reset() {
    if (!this.configured) return { message: "slash-rc Cloud isn't set up on this computer." };
    const { away } = this;
    try { this.off(); } catch { /* nobody is let in to it any more */ }
    for (const { id } of [...this.store.list]) this.core.revoke(id); // those that came by a tap at home are out, and stay paired there
    await new Promise((r) => { setTimeout(r, 300); }); // they hear it first
    this.host.stop();
    try { this.store.reset(); } catch { throw no("Every phone paired through slash-rc Cloud is cut off, but that couldn't be written down. Is the disk full? They would be back after a restart of slash-rc. Make room, then type this again.", 507); }
    return { message: "Every phone paired through slash-rc Cloud is unpaired, and this computer has new keys. Pair again with /slash-rc cloud." + offToo(away) };
  }

  // ---- what the core asks of the phones' store

  get devices() {
    if (!this.configured) return {};
    const { store } = this, cloud = this;
    const same = {
      public: (d) => store.public(d),
      revoke: (id) => {
        const gone = store.revoke(id);
        // The phone is told over its own connection first; this computer already refuses it.
        if (gone) setTimeout(() => this.refresh(), 300);
        return gone;
      },
    };
    return { cloud: { ...same, get all() { return store.all.filter((d) => !d.from); } }, away: { ...same, get all() { return cloud.away; } } };
  }

  stop() {
    this.pairing?.end("replaced");
    this.host?.stop();
  }
}
