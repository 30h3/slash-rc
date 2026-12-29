// Google Chat, as docs/chat.md wants a chat app's module to be. docs/chat-gchat.md is for whoever sets it up.
//
// The bot is a Chat app in a Google Cloud project of the person's own. What people write and press there, Google puts into a queue of
// that project (Cloud Pub/Sub), and this computer fetches it: outgoing HTTPS to googleapis.com, and nothing else. What vouches for
// an event is that only Google's own account for that one app may write to the queue. Setup sees to it, and check() tests it.
//
// Not in Google's documentation, but found by everybody who has tried (December 2026): with a queue, a button's `function` has to be
// the name of the queue's topic. With any other name Google drops the press and tells the person that the app can't process it.
import crypto from "node:crypto";
import os from "node:os";
import { tokenizer } from "../../web/markdown.js";
import { isDeep } from "../../web/plain.js";
import { Marked } from "../../web/vendor/marked.js";
import { ownWords, under } from "./cards.mjs";
import { bytesOf, timeFor } from "./upload.mjs";
import { clock, setUpAgain } from "./words.mjs";

const URLS = {
  chat: "https://chat.googleapis.com/v1/", upload: "https://chat.googleapis.com/upload/v1/", queue: "https://pubsub.googleapis.com/v1/", token: "https://oauth2.googleapis.com/token",
  host: "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", // only there on Google's own machines
};
const SIGN_IN = "https://oauth2.googleapis.com/token"; // what a signed note is for: this address, whatever URLS say
const SCOPE = "https://www.googleapis.com/auth/chat.bot https://www.googleapis.com/auth/pubsub";
const READ = "pubsub.subscriptions.consume", WRITE = "pubsub.topics.publish";

const CALL_MS = 20e3;
const FETCH_MS = 120e3; // Google itself ends a request that waits for events, after about a minute and a half
const WAITING = 2; // such requests at a time, so that one is there while another is on its way with something
const LATER_MS = 40e3; // the second one starts this much later, so that they don't end together
const PACE_MS = 1100; // Google takes one message, or one change of a message, a second in a chat
const CAP_MS = 60e3;
const REFUSALS = 4; // in a row, and for this long, before the bot's key counts as refused. Google itself says that it takes some minutes
const REFUSED_MS = 3 * 60e3; // until all of its computers know of a change, and the person may be far from this one
const BEAT_MS = 5e3;
const STATUS_MS = 2e3; // between two changes of the line that says what a session is doing
const STATUS_KEEP_MS = 4 * 60e3; // Google takes that line away after ten minutes without a change
const STATUS_OFF_MS = 10 * 60e3; // where it can't be shown, it isn't tried again for this long
const MOST_BYTES = 31e3; // of the 32,000 that a message may have
const MOST_WIDGETS = 90; // of 100: Google leaves out what comes after them and doesn't say so
const MOST_TEXT = 4000; // bytes, in a message that isn't a card
// Google takes 200 MB a file, and in one message many pictures and films, or one other file. Each upload is one of the messages a second, so ten
// take ten. Whether something can be attached to a card it doesn't say, and in plain text the words about a picture could become formatting, or an
// address that Google fetches. So they go before it.
const FILES = {
  most: 10, caption: 0, picture: { types: ["image/png", "image/jpeg", "image/gif", "image/webp"], bytes: 200e6 },
  film: { types: ["video/mp4", "video/quicktime", "video/webm"], bytes: 200e6 }, file: { bytes: 200e6, most: 1 },
};
const URGENT = 0, PROMPT = 1, TEXT = 2, HEAD = 3, STATUS = 4; // who goes first when several wait for their turn

const bytes = (v) => Buffer.byteLength(typeof v === "string" ? v : JSON.stringify(v));
const fail = (code, more) => Object.assign(new Error(code), { code, ...more });
const UNPAID = /^(?:BILLING_DISABLED|FAILED_PRECONDITION)$/; // something is to be put right in the bot's project, and no new key needed for that
const word = (v) => (/^[A-Za-z][A-Za-z0-9_]{2,48}$/.test(v || "") ? v : ""); // a code of Google's, and nothing that was sent
const cut = (text, most) => ([...text].length > most ? `${[...text].slice(0, most - 1).join("")}…` : text);
const spaceOf = (ref) => /^spaces\/[^/]+/.exec(ref || "")?.[0] || "";
const isThread = (ref) => /^spaces\/[^/]+\/threads\/[^/]+$/.test(ref);
// Where this computer is in the network. An IPv6 address changes its second half all the time, without anything having happened.
const networks = () => [...new Set(Object.values(os.networkInterfaces()).flat().filter((a) => !a.internal && !a.address.startsWith("fe80:")).map((a) => (a.family === "IPv4" ? a.address : a.address.split(":").slice(0, 4).join(":"))))].sort().join();

// ---- Google's services, as the bot

export class Google {
  // account: { email, key }: the bot's service account and its private key. Or { hosted }: see hosted().
  constructor({ account, urls = URLS, random = Math.random }) {
    Object.assign(this, { account, urls, random, skew: 0, slow: 0, had: null, signing: null, open: new Set() });
  }

  // Ends the requests that are on their way: all, or those of a group.
  end(group = this.open) {
    for (const c of [...group]) c.abort();
  }

  // group: with which others it ends. signal: ends it.
  async fetch(url, init, { ms = CALL_MS, group, signal } = {}) {
    const c = new AbortController(), end = () => c.abort(), timer = setTimeout(end, ms);
    for (const g of [this.open, group]) g?.add(c);
    signal?.addEventListener("abort", end, { once: true });
    if (signal?.aborted) end();
    try {
      const res = await fetch(url, { ...init, redirect: "error", signal: c.signal });
      // Every answer says what time it is at Google's: how far ahead of this computer's clock that is.
      const date = Date.parse(res.headers.get("date") || "");
      if (date) this.skew = date + 500 - Date.now();
      const text = await res.text();
      let body = {};
      try { body = JSON.parse(text || "{}") || {}; } catch (e) { if (res.ok) throw e; }
      return { res, body };
    } catch (e) {
      throw fail(word(e.cause?.code) || (c.signal.aborted ? "TIMEOUT" : "NETWORK"), { network: true });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", end);
      for (const g of [this.open, group]) g?.delete(c);
    }
  }

  // On Google Cloud nobody has to keep a key: a program can ask the machine it runs on for a pass, as the account that it runs as.
  async askHost() {
    const { res, body } = await this.fetch(`${this.urls.host}?scopes=${SCOPE.split(" ").join()}`, { headers: { "metadata-flavor": "Google" } }).catch((e) => { throw fail("NOT_ON_GOOGLE_CLOUD", { cause: e }); });
    if (res.headers.get("metadata-flavor") !== "Google") throw fail("NOT_ON_GOOGLE_CLOUD");
    if (!res.ok || !body.access_token) throw this.refusal(res, body);
    this.had = { token: String(body.access_token), until: Date.now() + (Number(body.expires_in) || 0) * 1000 };
    return this.had.token;
  }

  // A pass for an hour, against a note signed with the bot's key.
  async signIn(again = false) {
    if (this.account.hosted) return this.askHost();
    const part = (v) => Buffer.from(JSON.stringify(v)).toString("base64url"), now = Math.floor((Date.now() + this.skew) / 1000);
    const note = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: this.account.email, scope: SCOPE, aud: SIGN_IN, iat: now, exp: now + 3600 })}`;
    let signature;
    try {
      signature = crypto.sign("sha256", Buffer.from(note), this.account.key).toString("base64url");
    } catch {
      throw fail("BAD_KEY", { refused: true });
    }
    const { res, body } = await this.fetch(this.urls.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${note}.${signature}` }).toString() });
    if (res.ok && body.access_token) {
      this.had = { token: String(body.access_token), until: Date.now() + (Number(body.expires_in) || 3600) * 1000 };
      return this.had.token;
    }
    if (res.status === 429 || res.status >= 500) throw this.refusal(res, body);
    const why = String(body.error_description || "");
    // This computer's clock is wrong. Google's answer has just said what time it is.
    if (/\b(?:iat|exp)\b|short-lived/i.test(why)) {
      if (!again) return this.signIn(true);
      throw fail("CLOCK");
    }
    throw fail(word(body.error) || `HTTP_${res.status}`, { refused: true, nobody: /not found/i.test(why) });
  }

  async token() {
    if (this.had && this.had.until > Date.now() + 120e3) return this.had.token;
    return (this.signing ??= this.signIn().finally(() => { this.signing = null; }));
  }

  // One request, sent once. Only 401 has it sent again: nothing was done with it, the pass had run out. body: a value, or a Blob, which says what it is.
  async call(method, url, body, how) {
    const type = body instanceof Blob ? body.type : "application/json; charset=utf-8";
    for (let again = false; ; again = true) {
      const token = await this.token();
      const { res, body: got } = await this.fetch(url, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": type } : {}) }, ...(body ? { body: body instanceof Blob ? body : JSON.stringify(body) } : {}) }, how);
      if (res.ok) {
        this.slow = 0;
        return got;
      }
      if (res.status !== 401 || again) throw this.refusal(res, got);
      if (this.had?.token === token) this.had = null;
    }
  }

  // Of what Google writes, only its name for the error is kept: the rest can quote what was sent.
  refusal(res, body) {
    const { status } = res, after = res.headers.get("retry-after"), asked = after ? (/^\d+$/.test(after) ? after * 1000 : Date.parse(after) - Date.now() - this.skew) || 0 : 0;
    const retryMs = status === 429 ? Math.max(asked, Math.min(64e3, 1000 * 2 ** this.slow++ + 1000 * this.random())) : status === 503 ? asked : 0;
    const why = [].concat(body.error?.details || []).find((d) => d?.reason)?.reason;
    return fail(word(why) || word(body.error?.status) || `HTTP_${status}`, { status, ...(retryMs > 0 ? { retryMs } : {}) });
  }
}

// Which of these the bot may do. Asking needs no permission.
const may = async (google, what, permission) => !!(await google.call("POST", `${google.urls.queue}${what}:testIamPermissions`, { permissions: [permission] })).permissions?.includes(permission);

// Whether the queue is there and the bot may read it. For a hub, also that the bot itself can't write to it: then others can as well, and could
// send it a press in anybody's name. With a bot of one's own, check() has seen to that.
async function mayRead(google, account) {
  if (!(await may(google, account.subscription, READ))) throw fail("NO_QUEUE", { refused: true });
  if (account.hosted && (await may(google, account.topic, WRITE))) throw fail("OPEN_QUEUE", { refused: true });
}

// The account of a hub on Google Cloud (docs/chat-hub.md): the bot is the account that the hub runs as, so there's no key at all.
export const hosted = ({ project, name, domains }) => ({ hosted: true, bot: project, team: project, name, where: domains[0], domains, topic: `projects/${project}/topics/slash-rc`, subscription: `projects/${project}/subscriptions/slash-rc-hub`, url: "https://chat.google.com" });

// Google takes one message a second in a chat. Whoever is most urgent goes first, and then whoever has waited longest.
class Pace {
  constructor(ms) {
    Object.assign(this, { ms, next: 0, line: [], timer: null });
  }

  turn(rank) {
    return new Promise((resolve, reject) => {
      const at = this.line.findIndex((w) => w.rank > rank);
      this.line.splice(at < 0 ? this.line.length : at, 0, { rank, resolve, reject });
      this.go();
    });
  }

  go() {
    if (this.timer || !this.line.length) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (performance.now() >= this.next) {
        this.next = performance.now() + this.ms;
        this.line.shift()?.resolve();
      }
      this.go();
    }, Math.max(0, this.next - performance.now()));
    this.timer.unref?.();
  }

  hold(ms) {
    this.next = Math.max(this.next, performance.now() + ms);
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = null;
    for (const w of this.line.splice(0)) w.reject(fail("STOPPED"));
  }
}

// ---- the service

export class Service {
  replies = true; // Google says what a message quotes

  // What follows `log` is for tests.
  constructor({ account, on, refs = () => [], log = () => {}, hub = false, urls = URLS, random = Math.random, nets = networks, paceMs = PACE_MS, waitMs = 1000, beatMs = BEAT_MS, laterMs = LATER_MS, refusedMs = REFUSED_MS, statusMs = STATUS_MS, keepMs = STATUS_KEEP_MS }) {
    Object.assign(this, { account, on, refs, log, hub, urls, random, nets, paceMs, waitMs, beatMs, laterMs, refusedMs, statusMs, keepMs });
    this.google = new Google({ account, urls, random });
    this.about = { bot: account.name, where: account.where, url: account.url };
    this.threads = true; // until a private chat turns out to have none
    this.limits = { text: 5000, ask: 8000, files: FILES };
    this.life = null; // from one start() to the next stop()
    this.chats = new Map(); // private chats, by Google's name for them: { name, ours, threads, until }
    this.paces = new Map(); // by chat
    this.unsure = new Map(); // what may have been posted although no answer came: { id, body }
    this.turned = new Set(); // threads whose last message Google turned down
    this.sent = new WeakMap(); // by card with files: what of it is there already, if it's tried again. { named, files }
    this.heads = new Map(); // by thread: what its first message is to say, { card, said, title, work, sending }
    this.firsts = new Map(); // by thread: its first message, where that isn't called what it should be
    this.wrote = new Map(); // by thread: the last thing a person wrote there, { message, who }
    this.told = new Map(); // people from elsewhere who wrote to a hub's bot: until when they needn't hear again that it isn't for them
    this.doing = new Map(); // by thread: the line that says what the session is doing
    this.noDoing = {}; // until when that isn't tried, because Google wouldn't show it: with a person's message, and with the bot's own
    this.seen = new Set(); // events that have been here
    this.answers = new Set(); // the bot's own answers, which are from no session
  }

  // ---- the connection

  start() {
    if (this.life) return;
    const life = (this.life = { over: false, naps: new Set(), line: null });
    let tick = Date.now(), nets = this.nets();
    // A computer that slept, or is in another network now, has connections that only look open.
    this.beat = setInterval(() => {
      const now = Date.now(), here = this.nets(), moved = here !== nets || now - tick > this.beatMs + 15e3;
      [tick, nets] = [now, here];
      if (moved) this.hurry(life);
    }, this.beatMs);
    this.beat.unref?.();
    this.run(life);
  }

  stop() {
    const { life } = this;
    if (!life) return;
    life.over = true;
    this.life = null;
    clearInterval(this.beat);
    this.hurry(life);
    for (const p of this.paces.values()) p.clear();
    for (const d of this.doing.values()) clearTimeout(d.timer);
    for (const m of [this.paces, this.doing, this.chats]) m.clear();
  }

  // Takes in nothing more, and resolves once what has come is with the bridge. Google was told that it's here, so it won't come again.
  beforeStop() {
    if (this.life) this.life.resting = true;
    return this.taking;
  }

  hurry(life) {
    life.line?.end(fail("MOVED"));
    this.google.end();
    for (const wake of [...life.naps]) wake();
  }

  nap(life, ms) {
    if (life.over) return Promise.resolve();
    return new Promise((resolve) => {
      const wake = () => { clearTimeout(timer); life.naps.delete(wake); resolve(); };
      const timer = setTimeout(wake, ms);
      timer.unref?.();
      life.naps.add(wake);
    });
  }

  async run(life) {
    let tries = 0, refusals = 0, since = 0, trouble = "";
    const say = (state, detail = "") => { if (!life.over) this.on.state(state, detail); };
    say("connecting");
    while (!life.over) {
      try {
        await mayRead(this.google, this.account);
        // After trouble it counts as connected only once Google has let a request wait for a while.
        await this.fetchAll(life, tries ? 2 * this.waitMs : 0, () => { tries = refusals = 0; trouble = ""; say("on"); });
      } catch (e) {
        if (life.over) return;
        if (e.code === "MOVED") continue;
        tries++;
        refusals = !UNPAID.test(e.code) && (e.refused || e.status === 403 || e.status === 404) ? refusals + 1 : 0;
        if (refusals === 1) since = Date.now();
        if (e.code === "BAD_KEY" || (refusals >= REFUSALS && Date.now() - since >= this.refusedMs)) {
          this.stop();
          const why = e.code === "OPEN_QUEUE" ? "Not only Google Chat may write to the bot's queue, so there's no telling who a message is from." : e.status || e.code === "NO_QUEUE" ? "Google doesn't let the bot read its messages any more: its Google Cloud project was changed or deleted." : "Google doesn't accept the bot's key any more.";
          this.on.state("refused", `${why} ${this.account.hosted ? "Run the hub's setup again." : `Set it up again: ${setUpAgain("gchat", this.hub)}.`}`);
          return;
        }
        // Once is nothing: Google ends a request now and then, and so does a network.
        if (tries > 1) {
          if (trouble !== e.code) this.log(`not connected (${e.code})`);
          trouble = e.code;
          say("connecting", e.code === "CLOCK" ? "This computer's clock is wrong, so Google doesn't let it in. Set the clock."
            : e.code === "NOT_ON_GOOGLE_CLOUD" ? "This isn't one of Google Cloud's machines, or it has no account to run as. Without a key, that's the only way in."
            : UNPAID.test(e.code) ? "Google has stopped the bot's queue. Most often that is its project's billing: https://console.cloud.google.com/billing/projects"
              : e.network ? "Google can't be reached. Trying again." : "Google turned the connection down. Trying again.");
        }
        await this.nap(life, Math.max(e.retryMs || 0, Math.min(CAP_MS, this.waitMs * 2 ** (tries - 1)) * (0.5 + this.random() / 2)));
      }
    }
  }

  // Fetches events for as long as that works. Rejects when it doesn't, or when it's better to start again.
  fetchAll(life, quietMs, onUp) {
    return new Promise((_, reject) => {
      const group = new Set(), line = { over: false, end: (e) => { line.over = true; clearTimeout(timer); this.google.end(group); reject(e); } };
      let up = false;
      const works = () => { if (!up && !line.over) { up = true; onUp(); } };
      const timer = setTimeout(works, quietMs);
      timer.unref?.();
      life.line = line;
      for (let i = 0; i < WAITING; i++) this.fetchOn(life, line, group, i * this.laterMs, works).catch((e) => { if (!line.over) line.end(e); });
    });
  }

  async fetchOn(life, line, group, later, works) {
    if (later) await this.nap(life, later);
    while (!line.over) {
      const since = Date.now();
      const { receivedMessages: got = [] } = await this.google.call("POST", `${this.urls.queue}${this.account.subscription}:pull`, { maxMessages: 50 }, { ms: FETCH_MS, group });
      if (line.over || life.resting) return; // whatever was in it comes again
      works();
      if (got.length) this.arrived(life, got);
      else if (Date.now() - since < this.waitMs) await this.nap(life, this.waitMs);
    }
  }

  // Google hands out an event again unless it hears within ten seconds that it is here. So that goes first, and nothing waits for it.
  arrived(life, got) {
    this.google.call("POST", `${this.urls.queue}${this.account.subscription}:acknowledge`, { ackIds: got.map((m) => m.ackId) }).catch((e) => { if (!life.over) this.log(`couldn't confirm what came (${e.code})`); });
    const when = (m) => Date.parse(m.message?.publishTime) || 0;
    this.taking = (this.taking || Promise.resolve()).then(async () => {
      for (const m of got.sort((a, b) => when(a) - when(b))) if (!life.over) await this.event(m.message || {}).catch((e) => this.log(`couldn't take in what came (${e.code || e.name})`));
    });
  }

  // ---- what people do

  async event({ data, messageId, publishTime }) {
    let all;
    try { all = JSON.parse(Buffer.from(String(data), "base64").toString("utf8")); } catch { return; }
    const e = all?.chat || {}, { messagePayload: wrote, buttonClickedPayload: pressed, systemCommandPayload: command } = e;
    if (e.removedFromSpacePayload?.space) this.chats.delete(e.removedFromSpacePayload.space.name);
    if (!wrote && !pressed && !command) return;
    // When they did it, by Google's clock. That can't be later than when Google put it into the queue.
    const at = Math.min(...[Date.parse(e.eventTime), Date.parse(publishTime)].filter(Boolean)) - this.google.skew;
    if (command) {
      this.stopped(e, command, at);
      return;
    }
    const { space, message } = wrote || pressed, who = this.insider(e.user), chat = (who || this.account.hosted) && (await this.chat(space?.name));
    if (!chat?.ours || spaceOf(message?.name) !== chat.name) return;
    // The first message of a thread is called T.T, those after it T.something.
    const thread = message.thread?.name || null, [a, b = a] = message.name.split("/").pop().split("."), begins = message.threadReply !== true && a === b;
    const reply = (text) => this.reply(chat.name, thread, text);
    if (!who) return void tell(this.outsider(e.user, reply));
    // The message it answers: the one it quotes or, where there are no threads, the one it is written under. A thread's first message is about nothing
    // in particular, and neither is an answer of the bot's.
    const top = begins ? null : this.first(thread), to = message.quotedMessageMetadata?.name || (chat.threads ? null : top), about = (chat.threads && to === top) || this.answers.has(to) ? null : to;
    if (wrote) {
      if (message.sender && message.sender.name !== who.id) return;
      if (!this.once(message.name)) return;
      if (thread) {
        this.wrote.delete(thread);
        this.wrote.set(thread, { message: message.name, who });
        if (this.wrote.size > 200) this.wrote.delete(this.wrote.keys().next().value);
        this.offerStop(thread);
      }
      this.threads = chat.threads; // in this chat: with a hub, the next one can be somebody else's
      tell(this.on.message({ id: message.name, at, who, thread: begins ? null : thread, about, text: String(message.argumentText ?? message.text ?? ""), reply }));
      return;
    }
    // Google has no id for a press, only its time to a millionth of a second. Since when the message was there it says as well. That is better than what
    // this computer thinks that Google's clock says, which can be wrong by half a second.
    const { value, form } = all.commonEventObject?.parameters || {}, id = `${who.id} ${e.eventTime || messageId} ${message.name} ${value}`, after = Date.parse(e.eventTime) - Date.parse(message.createTime);
    this.threads = chat.threads;
    if (value && this.once(id)) tell(this.on.press({ id, at, ...(after >= 0 ? { after } : {}), who, thread, value: String(value), ...(form ? { choices: chosen(all.commonEventObject.formInputs, Number(form)) } : {}), reply }));
  }

  // Google's own Stop, beside the line that says what a session is doing. Of who pressed it, Google may say no more than their id. It
  // shows the button only to whoever wrote the message that the line goes with, and that has to be who this is.
  stopped({ user, eventTime }, command, at) {
    const stream = command.systemCommandMetadata?.cancelStream?.streamMessage, id = `${stream} ${eventTime}`;
    const [thread, d] = [...this.doing].find(([, x]) => x.name && x.name === stream) || [];
    if (!d?.who || d.who.id !== user?.name || !this.once(id)) return;
    this.threads = true;
    tell(this.on.stop({ id, at, who: d.who, thread, about: this.first(thread), reply: (text) => this.reply(spaceOf(thread), thread, text) }));
  }

  // A hub's bot can be found by whoever was named for it, also with an address at another domain than those it answers. They hear why
  // nothing happens, once an hour.
  async outsider(user, reply) {
    if (user?.type !== "HUMAN" || this.told.get(user.name) > Date.now()) return;
    this.told.set(user.name, Date.now() + 3600e3);
    if (this.told.size > 200) this.told.delete(this.told.keys().next().value);
    this.log("somebody who isn't in one of the domains of this hub wrote to the bot");
    await reply(`This bot is for people at ${this.account.domains.join(", ")}, and Google doesn't say that you are one of them. So nothing was done. Whoever runs it can add your domain.`);
  }

  // Somebody in the organization that the bot was set up in, or nobody: other bots, guests and people from elsewhere.
  insider(user) {
    if (user?.type !== "HUMAN" || user.isAnonymous || !/^users\/[^/\s]+$/.test(user.name || "") || !sameOrganization(user, this.account)) return null;
    return { id: user.name, team: this.account.team, name: String(user.displayName || "Somebody").slice(0, 80), ...(user.email ? { address: String(user.email) } : {}) };
  }

  once(id) {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value);
    return true;
  }

  // What Google tells the bot about a chat. It tells about chats that the bot is in only, so an event about another one isn't for it.
  async chat(name) {
    if (!/^spaces\/[\w-]+$/.test(name || "")) return null;
    const had = this.chats.get(name);
    if (had && had.until > Date.now()) return had;
    for (let n = 0; ; n++) {
      const { life } = this;
      try {
        return this.know(name, await this.google.call("GET", `${this.urls.chat}${name}`));
      } catch (e) {
        const none = e.status === 403 || e.status === 404;
        if (none && n) return this.know(name, {});
        // It can't have become anything else. Nor can one that a session has a thread in, from before this process began.
        const ref = !none && (had?.ours || this.refs().find((r) => spaceOf(r) === name));
        if (ref) return had || { name, ours: true, threads: isThread(ref), until: 0 };
        if (n === 2 || !life) throw e;
        await this.nap(life, e.retryMs || this.waitMs * 2 ** n);
      }
    }
  }

  know(name, space) {
    const ours = isPrivate(space), chat = { name, ours, threads: space.sessionState === "THREAD", until: Date.now() + (ours ? 3600e3 : 60e3) };
    this.chats.set(name, chat);
    if (ours) this.threads = chat.threads;
    return chat;
  }

  // ---- what the bridge wants done
  //
  // A session is "spaces/S/threads/T", as Google calls the thread, or "spaces/S/messages/M", its first message, where there are none.

  async open(person, card, { id } = {}) {
    const found = await this.google.call("GET", `${this.urls.chat}spaces:findDirectMessage?name=${encodeURIComponent(person.id)}`).catch((e) => { throw e.status === 404 ? fail("NO_CHAT") : e; });
    const chat = await this.chat(found.name), title = titleOf(card);
    if (!chat?.ours) throw fail("NO_CHAT");
    const body = { ...draw(card, this.drawing(chat)), ...(chat.threads ? { thread: { threadMetadata: { title, icon: { materialIcon: { name: "terminal" } } } } } : {}) };
    // If an earlier try may be there already, it's the same session, though by now it may be doing something else.
    const { made, sent } = await this.create(chat.name, body, { known: JSON.stringify([person.id, card.title, card.tool, card.folder]), rank: PROMPT, id });
    const thread = made.thread?.name;
    if (!chat.threads || !isThread(thread)) {
      this.threads = chat.threads = false;
      return made.name;
    }
    this.heads.set(thread, { card: null, said: card, title, work: null, sending: null });
    if (made.name !== this.first(thread)) this.firsts.set(thread, made.name);
    if (sent !== body) this.changeHead(thread, card);
    return thread;
  }

  async post(ref, card, { id, signal } = {}) {
    const chat = await this.place(ref), files = card.kind === "files", body = files ? await this.attached(chat, card, signal) : draw(card, this.drawing(chat));
    try {
      const { made } = await this.create(chat.name, body, { thread: chat.threads ? ref : null, rank: card.kind === "ask" || card.kind === "question" ? PROMPT : TEXT, id, signal });
      this.turned.delete(ref);
      return files && this.sent.get(card).named ? [this.sent.get(card).named, made.name] : made.name;
    } catch (e) {
      if (e.status === 404) throw this.gone(ref, e.code);
      if (e.status !== 400 && e.status !== 403) throw e;
      if (files) throw fail(e.code, { never: true }); // it's the files. If it's the thread, the line that comes instead is turned down as well
      if (e.status === 403) this.chats.delete(chat.name); // it may be the chat: see what Google says about it the next time
      // It's the message, unless the one before was turned down as well. Then it's the thread: Google takes 500 messages in one, and
      // doesn't say how it refuses the next.
      if (this.turned.has(ref)) throw this.gone(ref, "THREAD_FULL");
      this.turned.add(ref);
      throw fail(e.code, { never: true });
    }
  }

  // A message with files: they are there before it is. Where there are no threads, a card before it says which session they are from.
  async attached(chat, card, signal) {
    const had = this.sent.get(card) || { named: "", files: [] };
    this.sent.set(card, had);
    if (!chat.threads && !had.named) had.named = (await this.create(chat.name, draw({ ...card, kind: "text", text: card.notice }, this.drawing(chat)), { rank: TEXT })).made.name;
    while (had.files.length < card.files.length) had.files.push(await this.upload(chat.name, card.files[had.files.length], signal));
    return { attachment: had.files };
  }

  // Google's usual form for what is said about a file and the file itself in one request. Resolves to what a message calls it by.
  async upload(space, f, signal) {
    const mark = crypto.randomUUID(), part = (type) => `--${mark}\r\ncontent-type: ${type}\r\n\r\n`;
    const body = new Blob([part("application/json; charset=utf-8"), JSON.stringify({ filename: f.name.toWellFormed() }), "\r\n", part(f.type || "application/octet-stream"), await bytesOf(f), `\r\n--${mark}--\r\n`], { type: `multipart/related; boundary=${mark}` });
    try {
      const { attachmentDataRef } = await this.write(space, TEXT, () => this.google.call("POST", `${this.urls.upload}${space}/attachments:upload?uploadType=multipart`, body, { ms: CALL_MS + timeFor([f]), signal }));
      return { attachmentDataRef };
    } catch (e) {
      if (![400, 403, 404, 413, 415].includes(e.status)) throw e;
      throw fail(e.code, { never: true, ...(e.status === 403 ? { lacks: LACKS } : {}) });
    }
  }

  async edit(ref, which, card) {
    if (which !== ref) return this.change(ref, which, card, card.kind === "text" ? HEAD : URGENT); // an answer that grows may not hold up a prompt
    if (!card.over) return this.changeHead(ref, card);
    // The last word. What the message was to say before that doesn't matter any more, and mustn't come after it.
    const h = this.heads.get(ref);
    if (h) h.card = null;
    await h?.sending;
    await this.change(ref, this.first(ref), card, URGENT);
    return this.forget(ref);
  }

  // "Working, 3 steps so far", with a Stop button for whoever wrote last. It's a nicety: when it can't be shown, nothing is said.
  async status(ref, text) {
    if (!isThread(ref) || !this.life) return;
    const d = this.doing.get(ref) || { want: "", shown: "", name: "", token: "", who: null, next: 0, timer: null, busy: false, stale: false, moves: false, wake: null };
    this.doing.set(ref, d);
    d.want = cut(text, 240);
    if (!d.busy) this.showDoing(ref, d);
    else if (!text) d.wake?.();
  }

  // ---- how

  drawing(chat) {
    return { topic: this.account.topic, flat: !chat.threads };
  }

  first(ref) {
    return !ref ? null : this.firsts.get(ref) || ref.replace(/\/threads\/([^/]+)$/, "/messages/$1.$1");
  }

  forget(ref) {
    for (const m of [this.heads, this.turned, this.firsts, this.wrote]) m.delete(ref);
  }

  gone(ref, code) {
    const said = this.heads.get(ref)?.said;
    // Where the person may be looking: that it goes on elsewhere.
    if (code === "THREAD_FULL" && said) this.change(ref, this.first(ref), { ...said, state: "Goes on in a new conversation", over: "Google Chat takes no more messages in this one" }, HEAD).catch(() => {});
    this.forget(ref);
    return fail(code, { gone: true });
  }

  // The chat that a session is in. If it has got threads since, or lost them, the session needs another place.
  async place(ref) {
    const chat = await this.chat(spaceOf(ref));
    if (!chat?.ours || chat.threads !== isThread(ref)) throw this.gone(ref, "NO_PLACE");
    return chat;
  }

  async write(space, rank, send) {
    if (!this.life) throw fail("STOPPED");
    if (!this.paces.has(space)) this.paces.set(space, new Pace(this.paceMs));
    const pace = this.paces.get(space);
    await pace.turn(rank);
    return send().catch((e) => {
      if (e.retryMs) pace.hold(e.retryMs);
      throw e;
    });
  }

  // Posts a message. If no answer comes, it may be there all the same: the next try goes out with the same id, and Google returns the
  // message that is there instead of posting another. An id waits for that only once its try has failed, so two alike stay two. A hub
  // brings an id of its own, which is the same if it asks again after it was started anew.
  async create(space, body, { thread = null, known = "", option = "REPLY_MESSAGE_OR_FAIL", rank, id: given = crypto.randomUUID(), signal }) {
    const message = thread ? { ...body, thread: { name: thread } } : body;
    const key = `${space} ${known || crypto.createHash("sha256").update(JSON.stringify(message)).digest("base64")}`;
    const { id, body: sent } = this.unsure.get(key) || { id: given, body: message };
    this.unsure.delete(key);
    const query = new URLSearchParams({ requestId: id, ...(thread ? { messageReplyOption: option } : {}) });
    try {
      return { made: await this.write(space, rank, () => this.google.call("POST", `${this.urls.chat}${space}/messages?${query}`, sent, { signal })), sent };
    } catch (e) {
      if ((e.network || e.status >= 500) && this.unsure.size < 200) this.unsure.set(key, { id, body: sent });
      throw e;
    }
  }

  async change(ref, name, card, rank) {
    const { cardsV2 } = draw(card, { ...this.drawing({ threads: isThread(ref) }), always: true });
    try {
      await this.write(spaceOf(ref), rank, () => this.google.call("PATCH", `${this.urls.chat}${name}?updateMask=cardsV2`, { cardsV2 }));
    } catch (e) {
      if (e.status === 400) throw fail(e.code, { never: true });
      if (e.status !== 404) throw e;
      this.log("a message that was to be changed isn't there any more");
    }
  }

  // What the first message says changes with everything the tool does, and never matters as much as the rest. So it goes when nothing
  // else wants to, says what is true by then, and is tried again by itself: changing a message twice does no harm.
  changeHead(ref, card) {
    const h = this.heads.get(ref) || { card: null, said: null, title: null, work: null, sending: null };
    this.heads.set(ref, h);
    h.card = card;
    h.work ??= this.showHead(ref, h).finally(() => { h.work = null; });
  }

  async showHead(ref, h) {
    const { life } = this, patch = (what, body) => this.google.call("PATCH", `${this.urls.chat}${what}`, body);
    for (let n = 0; h.card && life && !life.over;) {
      try {
        await this.write(spaceOf(ref), HEAD, async () => {
          const { card } = h;
          if (!card) return;
          h.sending = patch(`${this.first(ref)}?updateMask=cardsV2`, { cardsV2: draw(card, this.drawing({ threads: isThread(ref) })).cardsV2 }).finally(() => { h.sending = null; });
          await h.sending;
          h.said = card;
          if (h.card === card) h.card = null;
        });
        const title = titleOf(h.said || {});
        if (h.said && isThread(ref) && h.title !== title) {
          h.title = title;
          await this.write(spaceOf(ref), HEAD, () => patch(`${ref}?updateMask=threadMetadata.title`, { threadMetadata: { title } }));
        }
      } catch (e) {
        if (!e.network && !e.retryMs && !(e.status >= 500)) h.card = null; // it won't be had
        else await this.nap(life, e.retryMs || Math.min(CAP_MS, this.waitMs * 2 ** n++));
      }
    }
  }

  // Google shows Stop only to whoever wrote the message that the line goes with. If that was nobody, it starts again with what they have
  // written now.
  offerStop(ref) {
    const d = this.doing.get(ref);
    if (!d?.name || d.who) return;
    d.moves = true;
    if (!d.busy) this.showDoing(ref, d);
  }

  // Takes the line away. If that didn't work it would stand there for ten minutes, with nothing going on.
  async endDoing(space, name) {
    const { life } = this;
    for (let n = 0; name && n < 4 && life && !life.over; n++) {
      try {
        return void (await this.write(space, STATUS, () => this.google.call("DELETE", `${this.urls.chat}${name}`)));
      } catch (e) {
        if (!e.network && !e.retryMs && !(e.status >= 500)) return; // it is gone
        await this.nap(life, e.retryMs || this.waitMs * 2 ** n);
      }
    }
  }

  async showDoing(ref, d) {
    const { life } = this, space = spaceOf(ref), stream = (method, path, body) => this.google.call(method, `${this.urls.chat}${path}`, body);
    clearTimeout(d.timer);
    d.busy = true;
    try {
      while (!life.over && (d.want !== d.shown || (d.want && (d.stale || d.moves)))) {
        d.stale = false;
        if (!d.want || d.moves) {
          const { name } = d;
          Object.assign(d, { name: "", shown: "", who: null, moves: false });
          await this.endDoing(space, name);
        } else if (d.name) {
          const wait = d.next - Date.now();
          if (wait > 0) await Promise.race([this.nap(life, wait), new Promise((r) => { d.wake = r; })]);
          const text = d.want;
          if (!text || life.over) continue;
          const r = await stream("PATCH", `${d.name}?updateMask=progressText`, { progressText: text, nextChunkToken: d.token });
          Object.assign(d, { shown: text, token: r.nextChunkToken || d.token, next: Date.now() + this.statusMs });
        } else if (Date.now() < (this.noDoing[this.wrote.has(ref)] || 0)) d.shown = d.want;
        else {
          await this.write(space, STATUS, async () => {
            const text = d.want, { message, who } = this.wrote.get(ref) || { message: this.first(ref), who: null };
            if (!text) return;
            const r = await stream("POST", `${space}/streamMessages`, { referencedMessage: message, progressText: text });
            Object.assign(d, { shown: text, name: r.name, token: r.nextChunkToken, who, next: Date.now() + this.statusMs });
          });
        }
      }
    } catch (e) {
      // It has run out, or can't be shown here. The next change tries again.
      const { name } = d;
      Object.assign(d, { name: "", shown: d.want, who: null });
      if (name) this.endDoing(space, name);
      else if (e.status >= 400 && e.status < 500 && !e.retryMs) this.noDoing[this.wrote.has(ref)] = Date.now() + STATUS_OFF_MS;
    }
    d.busy = false;
    if (life.over) return;
    if (!d.want) this.doing.delete(ref);
    else if (d.name) {
      d.timer = setTimeout(() => { d.stale = true; this.showDoing(ref, d); }, this.keepMs);
      d.timer.unref?.();
    }
  }

  async reply(space, thread, text) {
    const chat = await this.chat(space), { made } = await this.create(space, spoken(text), { thread: chat?.threads ? thread : null, option: "REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD", rank: URGENT });
    this.answers.add(made.name);
    if (this.answers.size > 300) this.answers.delete(this.answers.values().next().value);
  }
}

const LACKS = "Google Chat didn't take it. Most often that's a setting of your organization: an admin can allow files in the Google Admin console, under Apps, Google Workspace, Google Chat, Chat File Sharing.";
const tell = (promise) => { Promise.resolve(promise).catch(() => {}); };
// "DM" is a private chat with an app. "DIRECT_MESSAGE" can be one between two people as well.
const isPrivate = (space) => space.type === "DM" || (space.spaceType === "DIRECT_MESSAGE" && space.singleUserBotDm === true);
const titleOf = (card) => cut(card.title || card.tool || "A session", 200);
const domainOf = (user) => (/@([^@\s]+)$/.exec(user.email || "")?.[1] || "").toLowerCase();
// By Google's id for the organization or, in an event that leaves it out, by the domain of their address. A hub goes by its domains only: it
// has nobody's first message to learn the id from.
const sameOrganization = (user, { organization, where, domains = [where] }) => (organization && user.domainId ? user.domainId === organization : !!domainOf(user) && domains.includes(domainOf(user)));

// What was chosen in a form of `n` questions, whose fields are called as in DRAW.question.
function chosen(inputs, n) {
  const values = (name) => (inputs?.[name]?.stringInputs?.value || []).map(String);
  return Array.from({ length: Math.min(n, 50) || 0 }, (_, i) => ({ picked: values(`pick${i}`).filter((v) => /^\d+$/.test(v)).map(Number), other: values(`other${i}`).join("\n").trim() }));
}

// ---- drawing. What comes from elsewhere goes into a card: in there, Google makes links only where it's told to, and fetches nothing.
// In a plain message it would fetch the first address it finds, and README.md is one to it.

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const whole = (s) => String(s ?? "").toWellFormed().replace(/\r\n?/g, "\n").replace(/[\0-\x08\x0b-\x1f\x7f]/g, "\ufffd");
// Text as it is, with the spaces and lines that HTML would drop. Every second space stays an ordinary one, so that a long line of them can
// still be broken.
const spaced = (s) => esc(s).replace(/\t/g, "    ").replace(/ {2,}|^ | $/gm, (m) => "\u00a0 ".repeat(m.length >> 1) + (m.length % 2 ? "\u00a0" : ""));
const lines = (s) => spaced(s).replace(/\n/g, "<br>");
// What somebody is asked to allow: each line in fixed-width letters, but as ordinary text, which every one of Google's apps breaks where the
// screen ends. A block of code (<pre>) looks better. On the web it is broken as well, going by the style sheet of Google's own card builder;
// what a phone does with it isn't documented, and a line that runs out of the screen would hide what it ends with.
const literal = (s) => spaced(s).split("\n").map((l) => l && `<code>${l}</code>`).join("<br>");
const block = (s) => `<pre><code>${esc(s)}</code></pre>`;
const paragraph = (text) => ({ textParagraph: { text } });

// parts: HTML, or null for a line across. `summary` is all that a notification says, on a locked phone as well.
function compose(parts, summary, widgets = []) {
  const n = Math.ceil(parts.length / Math.max(5, MOST_WIDGETS - widgets.length)), all = [];
  // If there are more than Google shows, some go together.
  for (let i = 0; i < parts.length; i += n) all.push(n === 1 ? (parts[i] === null ? { divider: {} } : paragraph(parts[i])) : paragraph(parts.slice(i, i + n).map((p) => p ?? "—").join("<br>")));
  return { fallbackText: summary, cardsV2: [{ cardId: "slash-rc", card: { sections: [{ widgets: [...all, ...widgets] }] } }] };
}

// All buttons look the same. Google says that other kinds of them aren't for add-ons, which this app is one of, and a colour would have to do for its
// light theme and its dark one.
const button = (topic, { value, label }, parameters = [], action = {}) => ({ text: label.toWellFormed(), onClick: { action: { function: topic, parameters: [{ key: "value", value }, ...parameters], ...action } } });
const row = (buttons) => ({ buttonList: { buttons } });
// Where it comes from: "Bash in atlas, /work/atlas".
const within = (s) => lines(`x${s}x`).slice(1, -1); // a piece of a line: a space at its end isn't one at the end of the line
const placed = ({ place, by }) => `${place.map((p) => (p.strong ? `<b>${within(p.text)}</b>` : within(p.text))).join("")}${by ? `<br>${lines(by)}` : ""}`;
const foot = (c) => esc([...under(c), ...(c.until ? [`Open here until ${clock(c.until)}.`] : [])].join(" "));

const DRAW = {
  session: (c) => compose([`<b>${esc(c.title || c.tool)}</b><br>${esc(c.tool)}${c.folder ? ` in <code>${esc(c.folder)}</code>` : ""}`, `<b>${esc(c.state)}</b>${c.over ? `: ${esc(c.over)}.` : ""}`], "A session is shared with you here."),

  text(c, { flat, always }) {
    const text = whole(c.text), head = flat && c.title ? [`<b>${esc(c.title)}</b>`] : [];
    if (c.from === "tool") {
      const said = compose([...head, ...rich(text)], c.notice);
      return bytes(said) <= MOST_BYTES ? said : compose([...head, lines(text)], said.fallbackText);
    }
    if (c.from === "step") return compose([...head, `<code>${esc(text)}</code>`], c.notice);
    if (c.from === "note") return c.notice !== c.text ? compose([...head, lines(text)], c.notice) : flat || always ? compose([...head, lines(text)], NOTE) : spoken(text);
    return compose([...head, `<b>${c.from === "phone" ? "Sent from elsewhere" : "Typed at the computer"}</b><br>${lines(text)}`], c.notice);
  },

  ask(c, { topic }) {
    const parts = [`<b>${lines(c.title)}</b>`, ...c.flags.map((f) => `<b>${lines(f)}</b>`)];
    for (const b of c.blocks) parts.push(...(c.bare ? [] : [`<b>${b.sign ? `${esc(b.sign)} ` : ""}${esc(b.label)}</b>`]), b.text ? literal(b.text) : "<i>empty</i>");
    for (const m of c.more) parts.push(`${lines(m.label)}:${m.text.includes("\n") ? "<br>" : " "}${m.words ? lines(m.text) : literal(m.text)}`);
    parts.push(placed(c));
    if (c.rule) parts.push(`“Allow for this session” also allows, until the session ends:${c.rule.includes("\n") ? "<br>" : " "}${literal(c.rule)}`);
    return compose([...parts, foot(c)], c.notice, [row(c.buttons.map((b) => button(topic, b)))]);
  },

  question(c, { topic }) {
    const intro = `<b>${esc(c.title)}</b><br>${placed(c)}`, asked = (q) => `${q.header ? `<b>${esc(q.header)}</b><br>` : ""}${lines(q.text)}`;
    if (c.quick) {
      // One tap answers. A label that Google would cut off is written above the buttons, with a number, and the button has the number.
      const [q] = c.questions, long = q.options.some((o) => [...o.label].length > 28);
      const list = long ? q.options.map((o, i) => `<b>${i + 1}.</b> ${lines(o.label)}${o.about ? `<br>${lines(o.about)}` : ""}`) : q.options.filter((o) => o.about).map((o) => `<b>${lines(o.label)}</b>: ${lines(o.about)}`);
      return compose([intro, asked(q), ...list, ...(q.typed ? [ownWords(c, q)] : []), foot(c)], `${c.title}.`, [...(q.options.length ? [row(q.options.map((o, i) => button(topic, { value: o.value, label: long ? String(i + 1) : o.label })))] : []), row(c.buttons.map((b) => button(topic, b)))]);
    }
    const widgets = [], required = [];
    c.questions.forEach((q, i) => {
      const notes = q.options.filter((o) => o.about).map((o) => `<b>${lines(o.label)}</b>: ${lines(o.about)}`);
      widgets.push(paragraph([asked(q), ...notes].join("<br>")));
      if (q.options.length) widgets.push({ selectionInput: { name: `pick${i}`, label: q.several ? "Choose any that apply" : "Choose one", type: q.several ? "CHECK_BOX" : "RADIO_BUTTON", items: q.options.map((o, j) => ({ text: o.label.toWellFormed(), value: String(j), selected: !!o.on })) } });
      if (q.typed) widgets.push({ textInput: { name: `other${i}`, label: !q.options.length ? "Your answer" : q.several ? "Something else" : "Something else instead", type: "MULTIPLE_LINE" } });
      if (!q.typed || !q.options.length) required.push(q.typed ? `other${i}` : `pick${i}`);
    });
    // The form goes out in one piece, under the request's id.
    const send = (b) => button(topic, { ...b, value: b.value.replace(/:send$/, "") }, [{ key: "form", value: String(c.questions.length) }], { persistValues: true, ...(required.length ? { requiredWidgets: required } : {}) });
    return compose([intro, foot(c)], `${c.title}.`, [...widgets, row(c.buttons.map((b) => (b.value.endsWith(":send") ? send(b) : button(topic, b))))]);
  },

  page: (c, { flat }) => compose([...(flat && c.title ? [`<b>${esc(c.title)}</b>`] : []), `<b>${esc(c.what)}:</b> <a href="${linkTo(c.url)}">${lines(c.name)}</a>`], c.notice),

  done: (c) => compose([`${esc(c.title)}${c.what ? `<br>${literal(c.what)}` : ""}<br><b>${lines(c.how)}</b>`], "A request is settled."),
};

const NOTE = "slash-rc has a note for you.";

// A card of the bridge's as a message of Google Chat's. `flat`: there are no threads, so it has to say which session it is about.
// `always`: as a card, even where a line of text would do.
export function draw(card, how = {}) {
  const drawn = DRAW[card.kind](card, how), parts = drawn.cardsV2?.[0].card.sections[0].widgets.length || 0;
  if (bytes(drawn) > MOST_BYTES || parts > 100) throw fail("TOO_BIG", { never: true });
  return drawn;
}

// What the bot itself says is a line of plain text, if nothing in it could become formatting, a link or somebody's name.
function spoken(text) {
  const t = whole(text);
  if (!t.trim() || bytes(t) > MOST_TEXT || /[*_~`<>&|\\@#[\]\n]|:[^\s:]+:|\/\/|[^\s.]\.[^\s.\d]|^\s*(?:[-+]|\d+[.)])\s/.test(t)) return compose([lines(t)], NOTE);
  return { text: t, markupSyntax: "MARKUP_SYNTAX_CHAT" };
}

// ---- the tool's Markdown, in the few HTML tags that a card knows. No pictures, and links only where one can go.

const markdown = new Marked({ gfm: true, breaks: false, tokenizer });
const BLOCK = /^<(?:pre|ul|ol)>/;
const ENTITY = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: "\u00a0" };
const entities = (s) => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (all, n, x, name) => {
  const cp = n ? Number(n) : parseInt(x, 16);
  return name ? (ENTITY[name.toLowerCase()] ?? all) : cp > 31 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : all;
});

function linkTo(href) {
  try {
    const url = new URL(entities(String(href ?? "").trim()));
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? esc(url.href).replace(/"/g, "%22") : "";
  } catch {
    return "";
  }
}

const inline = (tokens = []) => tokens.map((t) => {
  switch (t.type) {
    case "strong": return `<b>${inline(t.tokens)}</b>`;
    case "em": return `<i>${inline(t.tokens)}</i>`;
    case "del": return `<s>${inline(t.tokens)}</s>`;
    case "codespan": return `<code>${esc(t.text)}</code>`;
    case "br": return "<br>";
    case "checkbox": return t.checked ? "☑ " : "☐ ";
    case "link": case "image": {
      const to = linkTo(t.href), words = t.type === "link" ? inline(t.tokens) : esc(entities(t.text || "picture"));
      return to ? `<a href="${to}">${words || to}</a>` : words;
    }
    case "text": case "paragraph": return t.tokens ? inline(t.tokens) : esc(entities(t.text)).replace(/ *\n */g, " ");
    default: return esc(t.text ?? t.raw ?? ""); // an escaped character, or HTML, which is shown as the text it is
  }
}).join("");

const plain = (tokens = []) => tokens.map((t) => (t.type === "br" ? " " : t.tokens ? plain(t.tokens) : t.type === "text" ? entities(t.text) : t.text ?? "")).join("").replace(/\s+/g, " ").trim();
const wide = (s) => [...s].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60]|\p{Emoji_Presentation}/u.test(c) ? 2 : 1), 0);

// A list in Google's own tags, if it's a simple one. What those can't show (another list or a block of code inside, or another number to
// start from) is written out, so that "do step 3" still means step 3.
function list(t, inside) {
  const simple = (i) => i.tokens.every((x) => ["text", "paragraph", "checkbox", "space"].includes(x.type)) && i.tokens.filter((x) => x.tokens).length < 2;
  if (!inside && (!t.ordered || Number(t.start) === 1) && t.items.every(simple)) {
    const tag = t.ordered ? "ol" : "ul";
    return [`<${tag}>${t.items.map((i) => `<li>${inline(i.tokens.filter((x) => x.type !== "space"))}</li>`).join("")}</${tag}>`];
  }
  const out = [], indent = "\u00a0".repeat(4);
  t.items.forEach((item, n) => {
    const mark = t.ordered ? `${Number(t.start || 1) + n}. ` : inside ? "◦ " : "• ", parts = written(item.tokens, true);
    if (!parts.length || parts[0] === null || BLOCK.test(parts[0])) out.push(mark.trim());
    parts.forEach((p, i) => {
      if (p === null || BLOCK.test(p)) out.push(p);
      else out.push(p.split("<br>").map((l, j) => (i || j ? indent : mark) + l).join("<br>"));
    });
  });
  // Lines that follow each other go into one paragraph.
  return out.reduce((all, p) => {
    if (all.length && p !== null && !BLOCK.test(p) && all.at(-1) !== null && !BLOCK.test(all.at(-1))) all.push(`${all.pop()}<br>${p}`);
    else all.push(p);
    return all;
  }, []);
}

// A table in fixed-width letters, if it's narrow enough for a phone. Otherwise a line for each cell, with the name of its column.
function table(t) {
  const rows = [t.header, ...t.rows].map((r) => r.map((c) => plain(c.tokens))), widths = t.header.map((_, i) => Math.max(1, ...rows.map((r) => wide(r[i] ?? ""))));
  if (widths.reduce((n, w) => n + w + 2, -2) <= 44) {
    const pad = (s, i) => { const room = " ".repeat(widths[i] - wide(s)); return t.align[i] === "right" ? room + s : s + room; };
    const line = (r) => r.map(pad).join("  ").trimEnd();
    return [block([line(rows[0]), widths.map((w) => "─".repeat(w)).join("  "), ...rows.slice(1).map(line)].join("\n"))];
  }
  return t.rows.map((r) => r.map((c, i) => { const name = inline(t.header[i].tokens), cell = inline(c.tokens); return i ? `${name ? `${name}: ` : ""}${cell}` : `<b>${cell}</b>`; }).join("<br>"));
}

function written(tokens, inside = false) {
  const out = [];
  let box = "";
  for (const t of tokens) {
    if (t.type === "code") out.push(block(t.text.replace(/\n$/, "")));
    else if (t.type === "heading") out.push(`<b>${inline(t.tokens)}</b>`);
    else if (t.type === "hr") out.push(null);
    else if (t.type === "list") out.push(...list(t, inside));
    else if (t.type === "table") out.push(...table(t));
    else if (t.type === "blockquote") out.push(...written(t.tokens, inside).map((p) => (p === null || BLOCK.test(p) ? p : `<i>${p}</i>`)));
    else if (t.type === "html") out.push(lines(t.text.trim()));
    else if (t.type === "checkbox") box = inline([t]);
    else if (t.type !== "space" && t.type !== "def") {
      out.push(box + inline([t]));
      box = "";
    }
  }
  return out.filter((p) => p === null || p.trim());
}

// Markdown as the parts of a card.
export function rich(text) {
  try {
    const parts = isDeep(text) ? [] : written(markdown.lexer(text));
    if (parts.length) return parts;
  } catch { /* as it is, then */ }
  return [lines(text)];
}

// ---- setting up

// The bot's key is made here. Only its public half leaves this computer, in the script that the person pastes into Google's own
// terminal. So there's no file with a secret to download, move or forget, and no secret to paste.
let pending = null; // { key, name, subscription, hello }, from steps() to check()

// The public half in the wrapping that Google wants: an X.509 certificate, signed by the key itself.
export function certificate({ publicKey, privateKey }, now = Date.now()) {
  const der = (tag, ...parts) => {
    const body = Buffer.concat(parts), n = body.length;
    return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]);
  };
  const hex = (s) => Buffer.from(s, "hex"), time = (t) => der(0x17, Buffer.from(new Date(t).toISOString().replace(/\.\d+|[-:T]/g, "").slice(2)));
  const algorithm = der(0x30, hex("06092a864886f70d01010b0500")); // SHA-256 with RSA
  const name = der(0x30, der(0x31, der(0x30, hex("0603550403"), der(0x0c, Buffer.from("unused"))))); // Google shows it to others, so it says nothing
  const body = der(0x30,
    der(0xa0, hex("020102")), // version 3
    der(0x02, Buffer.from([1 + crypto.randomInt(126)]), crypto.randomBytes(15)),
    algorithm, name, der(0x30, time(now - 86400e3), time(now + 3650 * 86400e3)), name,
    publicKey.export({ type: "spki", format: "der" }),
    der(0xa3, der(0x30, der(0x30, hex("0603551d130101ff"), der(0x04, der(0x30, hex("0101ff"))))))); // may sign certificates: this one
  return der(0x30, body, algorithm, der(0x03, Buffer.from([0]), crypto.sign("sha256", body, privateKey))).toString("base64").match(/.{1,64}/g);
}

const AVATAR = "https://raw.githubusercontent.com/30h3/slash-rc/main/web/icon-512.png";
const HELP = "https://github.com/30h3/slash-rc/blob/main/docs/chat-gchat.md";
// The bot is called after the computer, in the 25 characters that Google takes.
const nameFor = (computer) => `slash-rc ${String(computer || "").replace(/[^A-Za-z0-9-]+/g, " ").trim()}`.slice(0, 25).trim();

// What the person pastes into Cloud Shell. It is there to be read, so it says what it does. It can be pasted again: it goes on with what is
// there already, and takes away what an earlier setup left only once the rest has worked.
export const script = ({ name, subscription, cert }) => `(
set -euo pipefail
export CLOUDSDK_CORE_DISABLE_PROMPTS=1
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
stop() { echo >&2; echo "$@" >&2; exit 1; }
# Google takes a while to notice what is new, so what fails is tried again.
again() {
  for n in 1 2 3 4 5 6 7 8; do "$@" 2>"$T/why" && return; sleep 5; done
  cat "$T/why" >&2
  stop 'That failed. Once it is solved, paste all of this again.'
}

P=$(gcloud config get-value project 2>/dev/null)
ME=$(gcloud config get-value account 2>/dev/null)
[ -n "$P" ] || stop 'Choose the project first, at the top of the page.'
BOT="slash-rc@$P.iam.gserviceaccount.com"
echo "A Google Chat bot in the project $P, for $ME"

echo '1 of 5: turning on the services it uses'
again gcloud services enable chat.googleapis.com pubsub.googleapis.com \\
  iam.googleapis.com gsuiteaddons.googleapis.com
APP=$(again gcloud beta workspace-add-ons chat-app-config describe \\
  --format='value(displayName)')
case "$APP" in ''|slash-rc*) ;; *)
  stop "This project has another Chat app, $APP. Use a project of its own.";;
esac

echo '2 of 5: a queue for what you write and press in Google Chat'
QUEUES=$(again gcloud pubsub subscriptions list --format='value(name)' \\
  --filter='name~/slash-rc-')
gcloud pubsub topics describe slash-rc >/dev/null 2>&1 ||
  again gcloud pubsub topics create slash-rc
case "$QUEUES" in *${subscription}*) ;; *)
  again gcloud pubsub subscriptions create ${subscription} \\
    --topic=slash-rc --ack-deadline=10 --message-retention-duration=1d \\
    --expiration-period=never;;
esac

echo '3 of 5: an account for the bot, which may read that queue'
gcloud iam service-accounts describe "$BOT" >/dev/null 2>&1 ||
  again gcloud iam service-accounts create slash-rc --display-name=slash-rc
again gcloud pubsub subscriptions add-iam-policy-binding \\
  ${subscription} --role=roles/pubsub.subscriber \\
  --member="serviceAccount:$BOT" >/dev/null
KEYS=$(again gcloud iam service-accounts keys list --iam-account="$BOT" \\
  --managed-by=user --format='value(name)')
# The public half of a key that was made on your computer. It is no secret.
echo '-----BEGIN CERTIFICATE-----
${cert.join("\n")}
-----END CERTIFICATE-----' > "$T/key.pem"
for n in 1 2 3 4 5 6 7 8; do
  gcloud iam service-accounts keys upload "$T/key.pem" \\
    --iam-account="$BOT" >/dev/null 2>"$T/why" && break
  if grep -qi 'already exists' "$T/why"; then KEYS=; break; fi
  if [ $n = 8 ] || grep -q 'disableServiceAccountKey' "$T/why"; then
    cat "$T/why" >&2
    stop "Google did not take the key. If it names a policy above, that is
a rule of your organization, and the default in newer ones. Whoever may
change those rules can make an exception for this project alone:

  gcloud resource-manager org-policies disable-enforce \\\\
    iam.disableServiceAccountKeyUpload --project=$P

It can take 15 minutes until that counts. Then paste all of this again.
More about it: ${HELP}"
  fi
  sleep 5
done

echo '4 of 5: letting Google Chat write to the queue, and nobody else'
again gcloud beta services identity create \\
  --service=gsuiteaddons.googleapis.com >/dev/null
CHAT=$(again gcloud workspace-add-ons get-authorization \\
  --format='value(serviceAccountEmail)')
echo '{"bindings": [{"role": "roles/pubsub.publisher",
  "members": ["serviceAccount:'"$CHAT"'"]}]}' > "$T/queue.json"
again gcloud pubsub topics set-iam-policy slash-rc "$T/queue.json" >/dev/null

echo '5 of 5: the bot itself, which only you can find'
echo '{"displayName": "${name}", "state": "ACTIVE",
  "description": "Your coding sessions from your computer",
  "avatarUri":
"${AVATAR}",
  "markupSyntax": "MARKUP_SYNTAX_CHAT", "errorLoggingEnabled": true,
  "interactiveFeatureConfig": {
    "connectionConfig": {"cloudPubSubEndpointConfig":
      {"topic": "projects/'"$P"'/topics/slash-rc"}},
    "allowlistedTestingPrincipals": ["'"$ME"'"],
    "supportsMultiuserSpaces": false,
    "agenticConfig": {"isAgentic": true}}}' > "$T/bot.json"
again gcloud beta workspace-add-ons chat-app-config update \\
  --config-file="$T/bot.json" >/dev/null

# What an earlier setup left.
for Q in $QUEUES; do case "$Q" in *${subscription}) ;; *)
  gcloud pubsub subscriptions delete "$Q" || true;; esac; done
for K in $KEYS; do gcloud iam service-accounts keys delete "\${K##*/}" \\
  --iam-account="$BOT" || true; done
echo; echo "Done. The bot is called ${name}. The project id is $P"
)`;

export const setup = {
  steps({ computer, command }) {
    const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }), name = nameFor(computer), subscription = `slash-rc-${crypto.randomBytes(4).toString("hex")}`;
    pending = { key: pair.privateKey.export({ type: "pkcs8", format: "pem" }), name, subscription, hello: null };
    return [
      "The bot will be an app in a Google Cloud project of your own. You need Google Workspace (Business or Enterprise: a personal",
      "Google account can't have such an app) and a billing account in Google Cloud. What slash-rc uses there is within what's free.",
      "",
      "1. Signed in with your work account, make a project for it: https://console.cloud.google.com/projectcreate",
      "   Call it slash-rc, if you like. One project holds one bot, for one computer. It has to have a billing account:",
      "   https://console.cloud.google.com/billing/projects",
      "",
      "2. At the top of https://console.cloud.google.com, choose that project. Only then open Cloud Shell, the button with >_ at the top",
      "   right. Paste all of this into it and press Enter. If Google asks, choose Authorize. It takes a minute or two.",
      "",
      ...script({ name, subscription, cert: certificate(pair) }).split("\n"),
      "",
      `3. Once it says Done: open https://chat.google.com, choose New chat, type ${name}, choose the bot and send it: hello`,
      "",
      `Then come back. Leave this open until then: the bot's key is in here, and ${command} gchat setup makes a new one each time.`,
    ];
  },

  fields: [{ key: "project", label: "Project id (it's in the last line in Cloud Shell)", secret: false, looks: /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/, wrong: "A project id has 6 to 30 small letters, digits and hyphens, such as slash-rc-471508. The last line in Cloud Shell has it." }],

  // `how` is for tests.
  async check({ project }, { urls = URLS, waitMs = 1000, helloMs = 25e3 } = {}) {
    if (!pending) throw new Error("The key that belongs to this setup is gone. Stop here, start the setup again and paste its new script.");
    const { key, name, subscription } = pending;
    const account = { bot: project, name, email: `slash-rc@${project}.iam.gserviceaccount.com`, key, topic: `projects/${project}/topics/slash-rc`, subscription: `projects/${project}/subscriptions/${subscription}` };
    const google = new Google({ account, urls });
    // What was made a moment ago isn't known everywhere at Google's yet, so most of this is tried for a while.
    const patiently = async (tries, what, sentence) => {
      for (let n = 1; ; n++) {
        try {
          return await what();
        } catch (e) {
          if (e.network) throw new Error("Google can't be reached. Check this computer's internet connection.");
          if (e.code === "CLOCK") throw new Error("This computer's clock is wrong, so Google doesn't let it in. Set the clock.");
          if (n >= tries || (e.nobody && n >= 5)) throw new Error(typeof sentence === "string" ? sentence : sentence(e));
          await new Promise((r) => { setTimeout(r, Math.min(n, 5) * waitMs); });
        }
      }
    };

    await patiently(20, () => google.token(), (e) => (e.nobody
      ? `There's no bot in the project ${project} yet. Does the last line in Cloud Shell say Done, and is this the id in it?`
      : "Google doesn't know the bot's key yet. If the script says Done, wait a minute. If you have started this setup again since, paste the script that it shows now."));
    await patiently(12, () => mayRead(google, account), "The bot may not read its queue yet. If the script says Done, wait a minute or two: Google takes a while to notice. If it stopped before that, paste it again.");
    if (await patiently(3, () => may(google, account.topic, WRITE), "Google doesn't say who may write to the bot's queue. Paste the script again.")) throw new Error("Not only Google Chat may write to the bot's queue, so there's no telling who a message is from. Paste the script again: it puts that right. If it doesn't, everybody or the account slash-rc has been given a role in the whole project: take that away.");

    const hello = (pending.hello ||= await firstWords(google, `${urls.queue}${account.subscription}`, Date.now() + helloMs));
    if (hello?.old) {
      pending.hello = null;
      throw new Error("The project has a Chat app of an older kind. Use a project of its own for the bot.");
    }
    if (!hello) throw new Error(`Nothing has come from Google Chat yet. Open https://chat.google.com, choose New chat, type ${name}, choose the bot and send it: hello`);
    const { user, space, thread } = hello, where = domainOf(user), organization = user.domainId || "";
    if (!organization && (!where || /^g(?:oogle)?mail\.com$/.test(where))) throw new Error("Google doesn't say which organization you belong to. The bot works with Google Workspace accounts only.");
    const chat = await patiently(5, () => google.call("GET", `${urls.chat}${space}`), "The bot has got your message, but it may not use Google Chat. Turn on the Google Chat API in the project, or paste the script again.");
    if (!isPrivate(chat)) {
      pending.hello = null;
      throw new Error("That message was in a chat with others. Open a chat with the bot alone, and send it: hello");
    }
    const { sender } = await patiently(5, () => google.call("POST", `${urls.chat}${space}/messages${thread ? "?messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD" : ""}`, { ...spoken("That works. Go on at your computer."), ...(thread ? { thread: { name: thread } } : {}) }), "The bot has got your message, but Google doesn't let it answer. Paste the script again.");
    return { team: organization || `@${where}`, organization, where, ...account, name: sender?.displayName || name, url: chat.spaceUri || "https://chat.google.com" };
  },
};

// Who has written to the bot in private, and where: the last one. { old: true } if the app is of the kind whose events look different.
async function firstWords(google, queue, end) {
  for (let found = null; ;) {
    const left = end - Date.now();
    if (found || left < 50) return found;
    const { receivedMessages: got = [] } = await google.call("POST", `${queue}:pull`, { maxMessages: 50 }, { ms: left }).catch(() => ({}));
    if (got.length) await google.call("POST", `${queue}:acknowledge`, { ackIds: got.map((m) => m.ackId) }).catch(() => {});
    else await new Promise((r) => { setTimeout(r, Math.min(500, left)); });
    for (const { message } of got) {
      let all;
      try { all = JSON.parse(Buffer.from(message.data, "base64").toString("utf8")); } catch { continue; }
      const { user, messagePayload: p } = all.chat || {};
      if (!all.chat && all.type && all.space) found ||= { old: true };
      if (user?.type === "HUMAN" && (p?.space?.spaceType === "DIRECT_MESSAGE" || p?.space?.type === "DM")) found = { user, space: p.space.name, thread: p.message?.thread?.name || "" };
    }
  }
}
