// slash-rc Cloud, the computer's side. It connects out to one relay, which the person chose in config.json, and only while a
// session is shared through it or a pairing code waits to be scanned. The relay passes on frames it can't read; who may do
// what is decided by the core, as for phones at home.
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

// The app's address: https, or this same computer for tests.
function appUrl(text) {
  let url;
  try { url = new URL(text); } catch { return null; }
  const here = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  return (url.protocol === "https:" || (url.protocol === "http:" && here)) && url.pathname === "/" && !url.search && !url.hash && !url.username ? url.href : null;
}

const loadWebSocket = async () => (await import("../vendor/ws.mjs")).WebSocket;
const no = (message, status = 409) => Object.assign(new Error(message), { status });

export class Cloud {
  constructor({ config, version, computer, page, log = () => {}, load = loadWebSocket, file }) {
    const { relay, app, invite } = config.cloud;
    Object.assign(this, { config, version, computer, page, log, at: relayUrl(relay), app: appUrl(app), pairing: null, peers: new Map(), core: null });
    this.configured = !!(this.at && this.app);
    if ((relay || app) && !this.configured) log("cloud: \"relay\" has to look like wss://relay.example.org/v1 and \"app\" like https://app.example.org/ in config.json");
    if (!this.configured) return;
    this.store = new CloudStore(this.at.host, file);
    const onFault = (e) => log("error:", describe(e));
    this.host = new RelayHost({
      url: this.at.href, invite, load, log, onFault,
      identity: () => this.store.identity(),
      list: () => ({ phones: this.store.list.slice(0, MOST_PHONES).map((p) => p.route), pair: this.pairing ? { key: this.pairing.route.text, ttl: Math.min(900, this.pairing.ttl) } : null }),
      onCall: ({ as, key }) => (as === "pair" ? this.pairing?.route.text === key : !!this.store.byRoute(key)),
      onLine: (line, call) => this.serve(line, call).catch((e) => { onFault(e); line.close(); }),
    });
  }

  // The core is made with this store in hand, so it comes second.
  use(core) {
    this.core = core;
    core.onScopes.push(() => this.refresh());
    this.refresh();
  }

  get shared() {
    return [...(this.core?.sessions.values() || [])].filter((s) => s.scopes.cloud);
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
    const { id, name } = phone;
    const peer = new Peer({
      line, core: this.core, log: (what, e) => this.log(`${what}:`, describe(e)), dev: { id, name, via: "cloud" },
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

  // A new code. It is shown once the relay knows it, so that scanning it works. command: what they typed for it, which differs
  // between tools.
  async pair(command = "/slash-rc") {
    if (!this.configured) throw no("slash-rc Cloud has no relay on this computer: see \"cloud\" in config.json.");
    if (this.store.list.length >= MOST_PHONES) throw no(`${MOST_PHONES} phones are paired through Cloud, which is as many as it takes. Remove one first: ${commandName()} devices, then ${commandName()} unpair <id>.`);
    this.pairing?.end("replaced");
    const p = (this.pairing = new CloudPairing({
      minutes: this.config.pairCodeMinutes, command, computer: this.computer, version: this.version, log: this.log,
      add: (phone) => {
        const d = this.store.add(phone);
        this.log("phone paired through Cloud");
        this.host.update();
        return d;
      },
      remove: (d) => this.store.revoke(d.id),
      onEnd: () => {
        if (this.pairing !== p) return;
        this.pairing = null;
        this.page.remove();
        this.refresh();
      },
    }));
    clearTimeout(this.linger);
    this.host.start(); // or, if it is waiting to try again, now
    try {
      await this.host.update(15e3);
    } catch (e) {
      p.end("failed");
      throw no(`Couldn't get a pairing code to the relay. ${e.message}`);
    }
    const url = writeCode(this.app, this.store.identity().room, p.secret);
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

  async confirm(code) {
    if (!this.configured) return { ok: false, message: "slash-rc Cloud has no relay on this computer: see \"cloud\" in config.json." };
    if (!this.pairing) return { ok: false, message: "No code is waiting for a phone. Type /slash-rc cloud pair for one." };
    return this.pairing.confirm(code);
  }

  // Cuts everything off that goes through Cloud. Phones stay paired.
  off(why = "Cloud was turned off on the computer") {
    if (!this.configured) return { message: "slash-rc Cloud has no relay on this computer: see \"cloud\" in config.json." };
    this.pairing?.end("replaced");
    const { length } = this.shared;
    clearTimeout(this.linger);
    setTimeout(() => { if (!this.shared.length && !this.pairing) this.host.stop(); }, 300);
    this.core.turnAllOff("cloud", why);
    return { message: `slash-rc Cloud is off${length ? `: ${length} session${length === 1 ? " is" : "s are"} no longer shared through it` : ""}. Paired phones stay paired; /slash-rc cloud shares a session again.` };
  }

  // Forgets every phone paired through this relay, and makes new keys the next time. What can't be written down keeps nobody in.
  async reset() {
    if (!this.configured) return { message: "slash-rc Cloud has no relay on this computer: see \"cloud\" in config.json." };
    try { this.off(); } catch { /* nobody is let in to it any more */ }
    for (const { id } of [...this.store.list]) this.core.revoke(id);
    await new Promise((r) => { setTimeout(r, 300); }); // they hear it first
    this.host.stop();
    try { this.store.reset(); } catch { throw no("Every phone paired through slash-rc Cloud is cut off, but that couldn't be written down. Is the disk full? They would be back after a restart of slash-rc. Make room, then type this again.", 507); }
    return { message: "Every phone paired through slash-rc Cloud is unpaired, and this computer has new keys. Pair again with /slash-rc cloud." };
  }

  // ---- what the core asks of the phones' store

  get devices() {
    if (!this.configured) return null;
    const { store } = this;
    return {
      get all() { return store.all; },
      public: (d) => store.public(d),
      revoke: (id) => {
        const gone = store.revoke(id);
        // The phone is told over its own connection first; this computer already refuses it.
        if (gone) setTimeout(() => this.refresh(), 300);
        return gone;
      },
    };
  }

  stop() {
    this.pairing?.end("replaced");
    this.host?.stop();
  }
}
