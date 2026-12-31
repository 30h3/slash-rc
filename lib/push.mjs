// Notifications for phones that aren't looking at slash-rc.
//
// Web Push: this computer sends the request itself, straight to the push service of the phone's browser, and the request has
// no content, not even which tool it is about. The service worker on the phone knows the one sentence to show. The iPhone app has a service
// of its own that works the same way (push/, docs/push.md), since Apple takes nothing for an app from anybody but its maker. Which address
// to send to comes from a phone, so it is treated as a stranger's: only the push services listed here, over HTTPS, at an address on the
// public internet (checked on the connection itself), and never through a redirect. The addresses and the signing key stay in push.json.
//
// ntfy: a topic this computer's owner sets in config.json. Whoever runs that server, or knows the topic, can read what is
// posted there, so it says no more than which tool wants you unless `ntfyDetail` is on.
import dns from "node:dns";
import https from "node:https";
import path from "node:path";
import { isPublic } from "./net.mjs";
import { P, readJSON, writeJSON } from "./paths.mjs";

const DETAIL = { permission: "wants permission", question: "has a question", plan: "has a plan ready", done: "is done", failed: "stopped on an error" };
const TOLD = { shared: "Someone shared a session with you.", suggested: "Someone suggested something for a session." }; // what isn't about a session that needs attention: a word behind the address of our own service
const SUBJECT = "https://github.com/30h3/slash-rc"; // who a push service can turn to about these requests: the project
const TTL_SEC = 15 * 60; // a phone that comes back later than this sees it in the app
const RETRY_MS = [5e3, 30e3];

// The push services of the browsers slash-rc runs in, as their makers document them, and slash-rc's own for its iPhone app.
const OURS = /^push\.slash-rc\.ai$/;
export const SERVICES = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge on Android, Samsung Internet, Brave
  /^(?:[a-z0-9-]+\.)+push\.apple\.com$|^web\.push\.apple\.com$/, // Safari and Home Screen apps
  /^updates\.push\.services\.mozilla\.com$/, // Firefox
  /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/, // Edge on Windows
  OURS,
];

// The address, if it is one of theirs.
export function pushAddress(text, { services = SERVICES, port = "" } = {}) {
  if (typeof text !== "string" || text.length > 1000) return null;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (url.protocol !== "https:" || url.port !== port || url.username || url.password || url.hash || url.pathname.length < 2) return null;
  return services.some((re) => re.test(url.hostname)) ? url : null;
}

// Looks a name up for a connection and refuses it unless every address it has is public, so the address that was checked is
// the address that is used.
export function publicLookup(resolve = dns.lookup) {
  return (host, options, done) => resolve(host, { ...options, all: true }, (error, list) => {
    if (error) return done(error);
    if (!list.length || !list.every((a) => isPublic(a.address))) return done(Object.assign(new Error("not a public address"), { code: "ENOTPUBLIC" }));
    return options.all ? done(null, list) : done(null, list[0].address, list[0].family);
  });
}

// The iPhone app says which phone it is on, since that can be paired here twice: at home and through Cloud, or again. It has a name of its own
// for each computer, and no other phone knows it.
const named = (body) => (/^[A-Za-z0-9_-]{16,64}$/.test(body?.phone) ? body.phone : undefined);

const reply = (status, body) => ({ status, body });
const no = (status, code, error) => reply(status, { error, code });

export class Push {
  constructor({ config, log = () => {}, file = path.join(P.home, "push.json"), services, port, lookup = publicLookup(), tls = {}, retryMs = RETRY_MS }) {
    const said = String(config.notify.service || ""), own = said.toLowerCase().replace(/^https:\/\/|\/+$/g, ""); // of an iPhone app that somebody built for themselves
    if (own && !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(own)) log(`notify.service in config.json has to be a host name, as in push.example.org. "${said}" isn't one.`);
    services ??= own ? [...SERVICES, { test: (host) => host === own }] : SERVICES;
    Object.assign(this, { config, log, file, lookup, tls, retryMs, rules: { services, port }, ours: (host) => OURS.test(host) || host === own });
    this.data = readJSON(file, {});
    this.data.phones ??= {}; // device id -> { address, since, phone }
    this.sent = new Map(); // phone -> when the last one went
    this.signed = new Map(); // push service -> { header, until }
  }

  // False if it can't be written down, as on a full disk. Until this computer's slash-rc starts again, it goes by what it has in memory.
  save() {
    try {
      writeJSON(this.file, this.data);
      this.behind = false; // whether the file is
    } catch (e) {
      this.behind = true;
      this.log(`what phones want to be notified couldn't be written down (${e.code || "error"})`);
    }
    return !this.behind;
  }

  async lib() {
    return (this.webPush ??= await import("./vendor/web-push.mjs"));
  }

  // The public half goes to phones; browsers tie a subscription to it. Made the first time a phone asks. Null if it can't be written down: a
  // subscription would be worth nothing once there is another one.
  async key() {
    const lib = this.data.vapid ? null : await this.lib();
    if (!this.data.vapid) { // two phones that ask at once get the same one
      this.data.vapid = lib.generateVAPIDKeys();
      if (!this.save()) delete this.data.vapid;
    }
    return this.data.vapid?.publicKey || null;
  }

  // ---- what a phone can ask: about its own subscription, nobody else's. One that is paired twice has two, and ends both at once.

  async api(dev, method, body) {
    const { phones } = this.data;
    if (method === "GET") {
      const key = await this.key();
      return key ? reply(200, { key, on: !!phones[dev.id] }) : no(507, "room", "Your computer couldn't make a key for notifications. Its disk may be full.");
    }
    if (method === "DELETE") {
      const names = [named(body), this.phone(dev.id)]; // the app may have had to make itself a new one
      for (const id of Object.keys(phones)) if (names.includes(this.phone(id))) this.forget(id);
      return !this.behind || this.save() ? reply(200, { on: false }) : no(507, "room", "Notifications are off, but your computer couldn't write that down. Its disk may be full.");
    }
    if (body.test) {
      if (!phones[dev.id]) return no(409, "off", "Notifications are off for this phone. Turn them on first.");
      if (this.recent(dev.id)) return no(429, "soon", "One was sent a few seconds ago. Wait a moment, then try again.");
      const how = await this.send(dev.id, dev.via === "guest" ? "shared" : ""); // all that a guest's address is good for
      if (how === "sent") return reply(200, { ok: true });
      if (how === "gone") return no(410, "gone", "This phone's notifications have ended. Turn them on again.");
      return no(502, "push", how === "refused" ? "Your phone's notification service refused it. Turn notifications off and on again." : "Your computer couldn't reach your phone's notification service.");
    }
    const url = pushAddress(body.endpoint, this.rules);
    if (!url) return no(400, "service", "This phone uses a notification service slash-rc doesn't know, so they can't be turned on.");
    // One browser, one phone: a browser that was paired again takes its subscription along.
    this.data.phones = Object.fromEntries(Object.entries(phones).filter(([, p]) => p.address !== url.href));
    this.data.phones[dev.id] = { address: url.href, since: new Date().toISOString(), phone: named(body) };
    if (!this.save()) {
      this.data.phones = phones; // as it was
      return no(507, "room", "Your computer couldn't write that down, so nothing has changed. Its disk may be full.");
    }
    this.log("notifications on for a phone");
    return reply(200, { on: true });
  }

  reaches(id) {
    return !!this.data.phones[id];
  }

  phone(id) {
    return this.data.phones[id]?.phone || id;
  }

  recent(id) {
    return Date.now() - (this.sent.get(this.phone(id)) || 0) < 5e3;
  }

  // It rings no more, whether that can be written down or not. A phone that isn't paired any more is off the file at the next start: see keepOnly.
  forget(id) {
    this.sent.delete(this.phone(id));
    if (!this.data.phones[id]) return;
    delete this.data.phones[id];
    this.save();
  }

  // Only paired phones have a subscription.
  keepOnly(ids) {
    for (const id of Object.keys(this.data.phones)) if (!ids.includes(id)) this.forget(id);
  }

  // ---- sending

  // phones: those to tell. here: those that are looking. The rest is for ntfy: harness { app, who }, and with ntfyDetail what it wants and in
  // which project. A phone is told once, where it was paired last.
  notify({ phones, here = [], ...about }) {
    const told = new Set(here.map((d) => this.phone(d.id))), since = ({ id }) => this.data.phones[id]?.since || "";
    for (const { id } of [...phones].sort((a, b) => since(b).localeCompare(since(a)))) {
      if (!told.has(this.phone(id))) this.deliver(id, about.what);
      if (this.reaches(id)) told.add(this.phone(id));
    }
    if (!here.length) this.ntfy(about);
  }

  // what: one of TOLD, or anything else for the sentence that a session needs attention.
  async deliver(id, what = "") {
    const address = this.data.phones[id]?.address;
    if (!address || this.recent(id)) return; // the same sentence twice within a few seconds says nothing new
    for (const wait of [...this.retryMs, null]) {
      const how = await this.send(id, what);
      if (how !== "unreachable" || wait === null) return;
      await new Promise((r) => { setTimeout(r, wait).unref(); });
      if (this.data.phones[id]?.address !== address) return; // turned off meanwhile
    }
  }

  // One request. "sent", "gone" (the browser ended the subscription), "refused", "unreachable" or "off".
  async send(id, what = "") {
    const p = this.data.phones[id];
    if (!p) return "off";
    this.sent.set(this.phone(id), Date.now());
    let status;
    try {
      // An older service of ours doesn't know that word, and one in a browser has no place for it. Then it's the sentence that all of them know.
      const word = Object.hasOwn(TOLD, what) && this.ours(new URL(p.address).hostname) ? what : "";
      status = await this.post(p.address, word);
      if (word && status === 404) status = await this.post(p.address);
    } catch (e) {
      this.log(`notification not sent (${e.code || e.name})`);
      return e.code === "ENOTPUBLIC" ? "refused" : "unreachable";
    }
    if (status >= 200 && status < 300) return "sent";
    // A browser's service may say 404 for it as well. Ours never does: then it is another server that answers there, and it knows nothing.
    if (status === 410 || (status === 404 && !this.ours(new URL(p.address).hostname))) {
      if (this.data.phones[id] === p) this.forget(id);
      this.log("a phone's notifications have ended");
      return "gone";
    }
    this.log(`notification refused (${status})`);
    return status === 429 || status >= 500 ? "unreachable" : "refused";
  }

  async post(address, word = "") {
    const url = pushAddress(address, this.rules);
    if (url && word) url.pathname += `/${word}`;
    if (!url) throw Object.assign(new Error("not a push service"), { code: "ENOTPUBLIC" });
    await this.key();
    const { headers } = (await this.lib()).generateRequestDetails({ endpoint: url.href }, null, { vapidDetails: { subject: SUBJECT, ...this.data.vapid }, TTL: TTL_SEC, urgency: "high", topic: "slash-rc" });
    // Apple asks for a new signature no more than once an hour. This one is good for twelve.
    const had = this.signed.get(url.origin);
    headers["User-Agent"] = "slash-rc"; // Cloudflare may refuse whoever doesn't say what they are
    if (had?.until > Date.now()) headers.Authorization = had.header;
    else this.signed.set(url.origin, { header: headers.Authorization, until: Date.now() + 6 * 3600e3 });
    return new Promise((resolve, reject) => {
      const req = https.request(url, { method: "POST", headers, agent: false, lookup: this.lookup, signal: AbortSignal.timeout(15e3), ...this.tls }, (res) => {
        res.resume(); // a redirect is an answer like any other: not followed
        res.on("error", () => {});
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
  }

  async ntfy({ what, project, harness: { app, who } }) {
    const { ntfy: topic, ntfyDetail } = this.config.notify;
    if (!topic) return;
    const text = ntfyDetail && DETAIL[what] ? `${who} ${DETAIL[what]} · ${project}`.slice(0, 300) : TOLD[what] || `${app} needs your attention.`;
    try {
      const res = await fetch(topic, { method: "POST", body: text, headers: { title: "slash-rc", tags: "computer" }, redirect: "error", signal: AbortSignal.timeout(15e3) });
      await res.body?.cancel();
      if (!res.ok) this.log(`ntfy refused a notification (${res.status})`);
    } catch (e) {
      this.log(`ntfy notification not sent (${e.cause?.code || e.name})`);
    }
  }
}
