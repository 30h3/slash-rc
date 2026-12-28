// Notifications for phones that aren't looking at slash-rc.
//
// Web Push: this computer sends the request itself, straight to the push service of the phone's browser, and the request has
// no content, not even which tool it is about. The service worker on the phone knows the one sentence to show. Which address to send to comes from a phone, so
// it is treated as a stranger's: only the push services listed here, over HTTPS, at an address on the public internet
// (checked on the connection itself), and never through a redirect. The addresses and the signing key stay in push.json.
//
// ntfy: a topic this computer's owner sets in config.json. Whoever runs that server, or knows the topic, can read what is
// posted there, so it says no more than which tool wants you unless `ntfyDetail` is on.
import dns from "node:dns";
import https from "node:https";
import path from "node:path";
import { isPublic } from "./net.mjs";
import { P, readJSON, writeJSON } from "./paths.mjs";

const DETAIL = { permission: "wants permission", question: "has a question", plan: "has a plan ready", done: "is done", failed: "stopped on an error" };
const SUBJECT = "https://github.com/30h3/slash-rc"; // who a push service can turn to about these requests: the project
const TTL_SEC = 15 * 60; // a phone that comes back later than this sees it in the app
const RETRY_MS = [5e3, 30e3];

// The push services of the browsers slash-rc runs in, as their makers document them.
export const SERVICES = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge on Android, Samsung Internet, Brave
  /^(?:[a-z0-9-]+\.)+push\.apple\.com$|^web\.push\.apple\.com$/, // Safari and Home Screen apps
  /^updates\.push\.services\.mozilla\.com$/, // Firefox
  /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/, // Edge on Windows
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

const reply = (status, body) => ({ status, body });
const no = (status, code, error) => reply(status, { error, code });

export class Push {
  constructor({ config, log = () => {}, file = path.join(P.home, "push.json"), services, port, lookup = publicLookup(), tls = {}, retryMs = RETRY_MS }) {
    Object.assign(this, { config, log, file, lookup, tls, retryMs, rules: { services, port } });
    this.data = readJSON(file, {});
    this.data.phones ??= {}; // device id -> { address, since }
    this.sent = new Map(); // device id -> when the last one went
    this.signed = new Map(); // push service -> { header, until }
  }

  save() {
    writeJSON(this.file, this.data);
  }

  async lib() {
    return (this.webPush ??= await import("./vendor/web-push.mjs"));
  }

  // The public half goes to phones; browsers tie a subscription to it. Made the first time a phone asks.
  async key() {
    if (!this.data.vapid) {
      this.data.vapid = (await this.lib()).generateVAPIDKeys();
      this.save();
    }
    return this.data.vapid.publicKey;
  }

  // ---- what a phone can ask: about its own subscription, nobody else's

  async api(dev, method, body) {
    const { phones } = this.data;
    if (method === "GET") return reply(200, { key: await this.key(), on: !!phones[dev.id] });
    if (method === "DELETE") {
      this.forget(dev.id);
      return reply(200, { on: false });
    }
    if (body.test) {
      if (!phones[dev.id]) return no(409, "off", "Notifications are off for this phone. Turn them on first.");
      const how = await this.send(dev.id);
      if (how === "sent") return reply(200, { ok: true });
      if (how === "gone") return no(410, "gone", "This phone's browser has ended its notifications. Turn them on again.");
      return no(502, "push", how === "refused" ? "The browser's notification service refused it. Turn notifications off and on again." : "Your computer couldn't reach the browser's notification service.");
    }
    const url = pushAddress(body.endpoint, this.rules);
    if (!url) return no(400, "service", "This browser uses a notification service slash-rc doesn't know, so they can't be turned on.");
    // One browser, one phone: a browser that was paired again takes its subscription along.
    for (const [id, p] of Object.entries(phones)) if (p.address === url.href) delete phones[id];
    phones[dev.id] = { address: url.href, since: new Date().toISOString() };
    this.save();
    this.log("notifications on for a phone");
    return reply(200, { on: true });
  }

  reaches(id) {
    return !!this.data.phones[id];
  }

  forget(id) {
    this.sent.delete(id);
    if (!this.data.phones[id]) return;
    delete this.data.phones[id];
    this.save();
  }

  // Only paired phones have a subscription.
  keepOnly(ids) {
    for (const id of Object.keys(this.data.phones)) if (!ids.includes(id)) this.forget(id);
  }

  // ---- sending

  // phones: those to tell, none of which is looking. `looking`: another one is. The rest is for ntfy: harness { app, who }, and
  // with ntfyDetail what it wants and in which project.
  notify({ phones, looking = false, ...about }) {
    for (const { id } of phones) this.deliver(id);
    if (!looking) this.ntfy(about);
  }

  async deliver(id) {
    const address = this.data.phones[id]?.address;
    // The same sentence twice within a few seconds says nothing new.
    if (!address || Date.now() - (this.sent.get(id) || 0) < 5e3) return;
    for (const wait of [...this.retryMs, null]) {
      const how = await this.send(id);
      if (how !== "unreachable" || wait === null) return;
      await new Promise((r) => { setTimeout(r, wait).unref(); });
      if (this.data.phones[id]?.address !== address) return; // turned off meanwhile
    }
  }

  // One request. "sent", "gone" (the browser ended the subscription), "refused", "unreachable" or "off".
  async send(id) {
    const p = this.data.phones[id];
    if (!p) return "off";
    this.sent.set(id, Date.now());
    let status;
    try {
      status = await this.post(p.address);
    } catch (e) {
      this.log(`notification not sent (${e.code || e.name})`);
      return e.code === "ENOTPUBLIC" ? "refused" : "unreachable";
    }
    if (status >= 200 && status < 300) return "sent";
    if (status === 404 || status === 410) {
      if (this.data.phones[id] === p) this.forget(id);
      this.log("a phone's browser has ended its notifications");
      return "gone";
    }
    this.log(`notification refused (${status})`);
    return status === 429 || status >= 500 ? "unreachable" : "refused";
  }

  async post(address) {
    const url = pushAddress(address, this.rules);
    if (!url) throw Object.assign(new Error("not a push service"), { code: "ENOTPUBLIC" });
    await this.key();
    const { headers } = (await this.lib()).generateRequestDetails({ endpoint: url.href }, null, { vapidDetails: { subject: SUBJECT, ...this.data.vapid }, TTL: TTL_SEC, urgency: "high", topic: "slash-rc" });
    // Apple asks for a new signature no more than once an hour. This one is good for twelve.
    const had = this.signed.get(url.origin);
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
    const text = ntfyDetail && DETAIL[what] ? `${who} ${DETAIL[what]} · ${project}`.slice(0, 300) : `${app} needs your attention.`;
    try {
      const res = await fetch(topic, { method: "POST", body: text, headers: { title: "slash-rc", tags: "computer" }, redirect: "error", signal: AbortSignal.timeout(15e3) });
      await res.body?.cancel();
      if (!res.ok) this.log(`ntfy refused a notification (${res.status})`);
    } catch (e) {
      this.log(`ntfy notification not sent (${e.cause?.code || e.name})`);
    }
  }
}
