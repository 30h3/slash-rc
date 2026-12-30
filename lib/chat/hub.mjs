// One bot for a whole company. It lives on a small server that the company runs, the hub (hub/), and nobody else needs a bot or a key of
// one. To the bridge this is a chat app like any other, as docs/chat.md wants it: what is to be done goes to the hub, and what the person
// writes and presses there comes back. The hub passes things on. Who is paired, what came too late, and that only a button allows anything
// is still decided on this computer. docs/chat-hub.md has the messages.
import crypto from "node:crypto";
import fs from "node:fs";
import { cleanName } from "../auth.mjs";
import { CHATS } from "./words.mjs";

export const PROTOCOL = "slash-rc-hub.v1";
export const FRAME = 256 * 1024; // bytes in the longest message, either way
export const MARK = 22; // characters in front of every reference, by which the hub knows what it gave to whom
export const CLOSE = { DONE: 1000, BUSY: 1013, BAD: 4400, WHO: 4401, NONE: 4404, MOVED: 4410, LIMIT: 4429 };

const TIMES = {
  hello: 30e3, // for the hub to let this computer in. One that has just started waits until the one before it has stopped
  away: 15e3, // without a connection for this long, nothing waits for one any more
  grace: 30e3, // for what is still on its way over a connection that was replaced
  beat: 5e3, slept: 20e3, silent: 70e3, // the hub pings every 25 seconds: longer silence than this means the connection is dead
  steady: 60e3, pause: 1e3, longest: 60e3, // between two tries, growing until a connection has lasted
  moved: 2500, // when one hub takes over from another, computers come back within this, each at a moment of its own
  reach: 4e3, // how long somebody at the terminal waits to hear whether the hub is there
};
// Two messages can arrive in one packet. What waited for the first has to go on before the second is looked at: it may be an answer that
// says which thread is new, and what somebody wrote there.
const WS = { perMessageDeflate: false, maxPayload: FRAME, maxFragments: 64, closeTimeout: 3000, allowSynchronousEvents: false, headers: { "User-Agent": "slash-rc" } };
const WHY = { [CLOSE.BUSY]: "The hub is full right now.", [CLOSE.LIMIT]: "The hub cut this computer off for sending too much." };
const UNREACHED = "The hub can't be reached.";
const MOST_UNSURE = 200;
const PIECE = 48 * 1024; // bytes of a file in one message. Whatever else there is to say gets its turn after each
const LONGEST = 2 ** 31 - 1; // milliseconds: a timer that is set to more goes off at once

const fail = (code, more) => Object.assign(new Error(String(code)), { code, ...more });
const word = (v) => (/^[A-Za-z][\w-]{1,48}$/.test(v || "") ? v : "error"); // a code, for the log
const shown = (v, most) => cleanName(v, most, "");
// Somebody, as the hub describes them.
const somebody = ({ id, team, name, address, place }) => ({ id: String(id), team: String(team), name: shown(name) || "Somebody", address: shown(address, 200), ...(place ? { place } : {}) });
const brief = (head) => Object.fromEntries(["title", "tool", "folder"].map((k) => [k, String(head?.[k] ?? "").slice(0, 200)]));
const loadWebSocket = async () => (await import("../vendor/ws.mjs")).WebSocket;
const random = () => crypto.randomBytes(16).toString("base64url");

// What the chat app takes of files, as far as the hub carries them (docs/chat.md). Undefined if it takes none.
function filesOf(is) {
  if (!is || typeof is !== "object") return undefined;
  const n = (v) => (v >= 0 ? Number(v) : undefined), all = (v) => (Array.isArray(v) ? v.map(String) : undefined);
  const kind = (v) => (v && typeof v === "object" ? { types: all(v.types), bytes: n(v.bytes) || 0, px: n(v.px), most: n(v.most) } : undefined);
  return { most: n(is.most) || 1, together: n(is.together), caption: n(is.caption) || 0, mixed: is.mixed === true, alone: all(is.alone), picture: kind(is.picture), film: kind(is.film), file: kind(is.file) };
}

// A hub's address as people paste it: https://, or http:// to this same computer for tests.
export function hubAt(text) {
  let url;
  try { url = new URL(String(text || "").trim()); } catch { return null; }
  const here = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (!(url.protocol === "https:" || (url.protocol === "http:" && here)) || url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
  return url.origin;
}

// What a computer signs to show that it has its key: good for one connection, to one hub, for one chat app.
export const signed = (hub, app, nonce, key) => Buffer.from(["slash-rc hub v1", hub, app, nonce, key].join("\0"));

// What this computer keeps for a hub, before it is linked: a key of its own for each.
export const newAccount = (hub) => ({ hub, key: crypto.generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url") });

// What a hub says about itself: { apps: { slack: { bot, where, state } } }. Throws a sentence.
export async function askHub(hub, app) {
  let is;
  try {
    const r = await fetch(`${hub}/health`, { redirect: "error", signal: AbortSignal.timeout(10e3) });
    is = await r.json().catch(() => null);
  } catch {
    throw new Error(`${hub} can't be reached. Check the address, and this computer's internet connection.`);
  }
  if (is?.hub !== "slash-rc") throw new Error(`There's no slash-rc hub at ${hub}. Copy the address again from what the bot wrote.`);
  const mine = Object.hasOwn(is.apps || {}, app) && is.apps[app];
  if (!mine) throw new Error(`The hub at ${hub} has no bot in ${CHATS[app]}.`);
  return { bot: shown(mine.bot), where: shown(mine.where, 100) };
}

// One connection to the hub, from its greeting on.
class Line {
  // take(line, message): what comes once the hub has let this computer in.
  constructor(WebSocket, { hub, id, key }, ms, take) {
    Object.assign(this, { in: false, up: false, over: false, last: false, since: 0, heard: Date.now() });
    this.ready = new Promise((resolve, reject) => Object.assign(this, { resolve, reject }));
    this.ready.catch(() => {});
    this.done = new Promise((resolve) => { this.finish = resolve; }); // "old" when it's time for the next one, or why it ended
    this.closed = new Promise((resolve) => { this.gone = resolve; });
    this.ws = new WebSocket(`${hub.replace(/^http/, "ws")}/v1`, PROTOCOL, { ...WS, handshakeTimeout: ms });
    this.timer = setTimeout(() => this.cut(), ms);
    const alive = () => { this.heard = Date.now(); };
    let full = false; // it didn't even let this computer connect, and nor would Cloud Run
    this.ws.on("ping", alive).on("error", (e) => { full ||= / 429$/.test(e.message); }).on("close", (code) => {
      const why = full ? CLOSE.BUSY : code;
      clearTimeout(this.timer);
      Object.assign(this, { in: false, up: false, over: true });
      this.reject(fail(why));
      this.finish(why);
      this.gone();
    });
    this.ws.on("message", (data) => {
      alive();
      let m = null;
      try { m = JSON.parse(String(data)); } catch { /* not a hub's */ }
      if (this.in) return take(this, m || {});
      if (m?.t === "hello" && typeof m.n === "string") {
        const me = crypto.createPublicKey(key).export({ format: "jwk" }).x;
        this.say({ t: "sign", app: id, key: me, sig: crypto.sign(null, signed(hub, id, m.n, me), key).toString("base64url") });
      } else if (m?.t === "welcome") {
        clearTimeout(this.timer);
        Object.assign(this, { in: true, since: Date.now() });
        this.resolve(m);
      }
      return undefined;
    });
  }

  say(message) {
    if (!this.over) this.ws.send(JSON.stringify(message), () => {});
  }

  // What was sent before still goes out.
  close() {
    this.ws.close(CLOSE.DONE);
  }

  cut() {
    this.over = true;
    this.ws.terminate();
  }
}

export class Service {
  // What follows `log` is for tests.
  constructor({ id, account, on, people = () => [], kept = () => [], aloud = false, log = () => {}, times = {}, random = Math.random, load = loadWebSocket }) {
    Object.assign(this, { id, account, on, people, kept, aloud, log, random, load, times: { ...TIMES, ...times } });
    this.key = crypto.createPrivateKey({ key: Buffer.from(account.key, "base64url"), type: "pkcs8", format: "der" });
    this.about = { bot: "the bot", where: new URL(account.hub).host, url: "" }; // until the hub says more
    this.limits = { text: 4000, ask: 4000 }; // until the hub says what the chat app takes
    this.threads = true; // as it is in this person's chat, which each event says
    Object.assign(this, { wanted: false, running: false, linked: false, tries: 0, down: 0, why: "", said: "", chat: "connecting" });
    this.lines = new Set();
    this.calls = new Map(); // what the hub hasn't answered yet, by id
    this.unsure = new Map(); // what may have been done although no answer came: what it was -> its id
    this.parcels = new WeakMap(); // how much of its files the hub has, by the card: { id, got }
    this.bringing = null; // the message whose files are on their way there
  }

  // ---- the connection

  // The newest that is up. While one is being replaced there are two.
  get line() {
    return [...this.lines].findLast((l) => l.up) || null;
  }

  start() {
    if (!this.wanted) Object.assign(this, { wanted: true, tries: 0, down: Date.now(), why: "", hurry: this.running });
    this.said = "";
    this.tire();
    this.run();
    this.tell();
  }

  stop() {
    // They were taken away here, so the hub needn't know them either.
    if (this.linked && !this.people().length) this.line?.say({ t: "call", id: random(), do: "leave" });
    this.wanted = this.linked = false;
    clearTimeout(this.tired);
    for (const l of this.lines) l.in ? l.close() : l.cut();
    for (const c of [...this.calls.values()]) this.settle(c, fail("stopped"));
    this.wake?.();
  }

  refuse(detail) {
    this.stop();
    this.on.state("refused", detail);
  }

  // Connected until stop(). Before a connection's time is up the next one is there, so nothing is missed.
  async run() {
    if (this.running) return this.wake?.();
    this.running = true;
    this.tick = Date.now();
    const { beat, steady, pause, longest, moved } = this.times, watch = setInterval(() => this.check(), beat);
    watch.unref?.();
    while (this.wanted) {
      let code;
      this.tell();
      try {
        const line = await this.dial();
        code = await line.done;
        if (Date.now() - line.since > steady) this.tries = 0;
      } catch (e) {
        code = e.code;
        if (!Number.isInteger(code)) this.log(`can't connect (${word(code || e.name)})`);
      }
      if (!this.wanted || code === "old") continue;
      if (code === CLOSE.WHO || code === CLOSE.NONE) {
        this.refuse(code === CLOSE.NONE ? `The hub at ${this.account.hub} has no bot in ${CHATS[this.id]}.` : `The hub at ${this.account.hub} goes by another address by now. Its bot says which: write link to it.`);
        break;
      }
      if (!this.hurry) this.why = WHY[code] || UNREACHED;
      this.tell();
      const wait = code === CLOSE.MOVED && this.tries < 3 ? moved * this.random() : Math.min(longest, pause * 2 ** this.tries) * (0.5 + this.random() / 2);
      this.tries++;
      await this.rest(wait);
    }
    clearInterval(watch);
    this.running = false;
    return this.wanted ? this.run() : undefined; // asked for again while it was ending
  }

  // Until the next try, or something says that it's worth one now.
  async rest(ms) {
    if (!this.hurry && this.wanted) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        this.wake = () => { clearTimeout(timer); resolve(); };
      });
      this.wake = null;
    }
    this.hurry = false;
  }

  async dial() {
    this.WebSocket ??= await this.load();
    const line = new Line(this.WebSocket, { hub: this.account.hub, id: this.id, key: this.key }, this.times.hello, (l, m) => this.told(l, m));
    this.lines.add(line);
    line.closed.then(() => this.lost(line));
    const m = await line.ready;
    if (!this.wanted) throw fail("stopped");
    this.hurry = false;
    this.welcome(line, m);
    return line;
  }

  welcome(line, m) {
    if (!this.line) this.log("connected");
    for (const l of this.lines) if (l !== line) this.end(l, this.times.grace);
    line.up = true;
    clearTimeout(this.tired);
    const { where, url, chat, ask } = m.about || {}, bot = shown(m.about?.bot) || "the bot";
    this.about = { bot, where: shown(where, 100), url: /^https:\/\/\S+$/.test(url) ? url : "", chat: shown(chat, 100), ask: shown(ask, 200) || `Send ${bot} the word “link”` };
    for (const k of ["text", "ask"]) if (m.limits?.[k] >= 100) this.limits[k] = Math.min(m.limits[k], 40e3);
    this.limits.files = filesOf(m.limits?.files);
    this.replies = m.replies === true;
    this.chat = m.state;
    line.next = setTimeout(() => line.finish("old"), (Number(m.renew) || 3000e3) * (0.85 + 0.15 * this.random()));
    line.next.unref?.();
    // What this computer has in the chat, so that what is written and pressed there finds its way: its threads, with what each is called, and
    // of its messages there the hub's own marks.
    const mine = this.people(), all = this.kept(), left = { threads: all.map(({ ref, head }) => ({ ref, head: brief(head) })), marks: all.flatMap((k) => k.mine.map((ref) => String(ref).slice(0, MARK))), asks: all.flatMap((k) => k.asks) };
    const more = () => left.threads.length + left.marks.length + left.asks.length > 0;
    do line.say({ t: "mine", threads: left.threads.splice(0, 50), marks: left.marks.splice(0, 4000), asks: left.asks.splice(0, 500), more: more(), ...(mine[0]?.place ? { place: mine[0].place } : {}) }); while (more());
    const known = mine.some((p) => p.id === m.who?.id && p.team === m.who?.team);
    this.linked = !!m.who;
    // Nobody is let in here, nor about to be. If the hub thinks so: they were taken away here while it couldn't hear that, or linking broke off halfway.
    const nobody = () => this.wanted && !this.people().length && ![...this.calls.values()].some((c) => c.message.do === "yes"), over = m.who && nobody();
    // Nothing in the chat can be changed by a computer that isn't linked, so it has no use for its threads there either.
    if (!known && (mine.length || (!m.who && all.length))) this.on.left?.();
    // What the last connection took with it: the hub does it if it hasn't yet, and says again what came of it if it has.
    for (const c of this.calls.values()) if (!c.line || c.line.over) this.put(c);
    this.tell();
    // First each of their threads says that it is over, as far as it hasn't yet.
    if (over) Promise.resolve(this.on.parting?.()).then(() => { if (nobody()) this.leave(); });
    // In some chat apps how far somebody has come in a form is only in the hub's memory. This is another hub than the last time.
    if (this.remembers && this.remembers !== m.forms) this.on.forgot();
    this.remembers = m.forms;
  }

  lost(line) {
    clearTimeout(line.next);
    this.lines.delete(line);
    if (this.line) for (const c of this.calls.values()) if (c.line === line) this.put(c);
    if (this.wanted && line.since && !this.line) {
      this.down = Date.now();
      this.log("connection lost");
      this.tire();
    }
    this.tell();
  }

  end(line, ms) {
    clearTimeout(line.next);
    line.next = setTimeout(() => line.cut(), ms);
    line.next.unref?.();
  }

  // Nothing waits for a connection for long: the bridge asks again when there's one.
  tire() {
    clearTimeout(this.tired);
    if (this.line) return;
    this.tired = setTimeout(() => { for (const c of [...this.calls.values()]) this.settle(c, fail("away")); }, this.times.away);
    this.tired.unref?.();
  }

  // Tells the bridge how things are, when that has changed. The bot's own trouble is the hub's to solve, so that's no reason to stop. But
  // nothing here may wait for an answer that can't come.
  tell() {
    const app = CHATS[this.id], state = this.line ? this.chat : "connecting", now = state === "on" ? "on" : !this.line ? this.why && `${this.why} Trying again.` : state === "refused" ? `${app} doesn't take the bot of the hub at ${this.account.hub} any more. Whoever runs the hub has to look after that.` : `The hub has no connection to ${app} right now. It goes on trying.`;
    if (!this.wanted || now === this.said) return;
    this.said = now;
    if (state === "on") this.why = "";
    this.on.state(["on", "refused"].includes(state) ? state : "connecting", state === "on" ? "" : now);
  }

  // A computer that slept, or a network that went away, says nothing: silence is the only sign.
  check() {
    const now = Date.now(), slept = Math.abs(now - this.tick) > this.times.slept;
    this.tick = now;
    for (const l of this.lines) if (slept || now - l.heard > this.times.silent) l.cut();
    if (!slept) return;
    this.tries = 0;
    this.wake?.();
  }

  // ---- what goes to the hub. Each thing has an id. If the connection breaks before there's an answer, the next one asks under the same
  // id, and so does the bridge's next try if it is for the same thing. The hub does nothing twice.

  ask(what, body = {}, same = "") {
    if (!this.wanted) return Promise.reject(fail("stopped"));
    const id = this.unsure.get(same) || random();
    this.unsure.delete(same);
    return new Promise((resolve, reject) => {
      const c = { message: { t: "call", id, do: what, ...body }, id, same, line: null, sent: false, resolve, reject };
      this.calls.set(id, c);
      if (this.line) this.put(c);
      else if (Date.now() - this.down > this.times.away) this.settle(c, fail("away"));
    });
  }

  put(c) {
    Object.assign(c, { line: this.line, sent: true });
    this.line.say(c.message);
  }

  settle(c, error, got) {
    if (!this.calls.delete(c.id)) return;
    if (c.line?.last) this.retire(c.line);
    if (!error) return c.resolve(got);
    if (c.sent && c.same && (!error.answered || error.code === "NO_PARCEL")) {
      this.unsure.set(c.same, c.id);
      if (this.unsure.size > MOST_UNSURE) this.unsure.delete(this.unsure.keys().next().value);
    }
    c.reject(error);
  }

  // A connection that was replaced goes once everything has come that was on its way over it.
  retire(line) {
    line.last = true;
    if (![...this.calls.values()].some((c) => c.line === line)) line.close();
  }

  async open(person, card) {
    const same = JSON.stringify(["open", person.id, card.title, card.tool, card.folder]), again = this.unsure.has(same);
    const { ref } = await this.ask("open", { card }, same);
    if (again) await this.edit(ref, ref, card).catch(() => {}); // it's the same session, though by now it may be doing something else
    return ref;
  }

  async post(thread, card, { signal } = {}) {
    if (card.kind === "files") return this.postFiles(thread, card, signal);
    return (await this.ask("post", { thread, card: this.whose(card) }, JSON.stringify(["post", thread, card]))).ref;
  }

  // Files go ahead of their message, and one message's at a time: the hub has no room for more of a computer's. If this is tried again with the
  // same card, only what the hub doesn't have yet goes there.
  async postFiles(thread, card, signal) {
    const { parcels, bringing } = this, files = card.files.map(({ path, ...f }) => f);
    if (!parcels.has(card)) parcels.set(card, { id: random(), got: 0 });
    const is = parcels.get(card), quit = () => { this.ask("drop", { parcel: is.id }).catch(() => {}); };
    let next;
    this.bringing = new Promise((resolve) => { next = resolve; });
    signal?.addEventListener("abort", quit);
    try {
      await bringing;
      for (let tries = 1; ; tries++) {
        try {
          await this.bring(card.files, is, signal);
          return (await this.ask("post", { thread, card: this.whose({ ...card, files }), parcel: is.id }, JSON.stringify(["post", thread, is.id]))).ref;
        } catch (e) {
          if (e.code !== "NO_PARCEL" || tries === 3) throw e;
          is.got = 0; // it's another hub than the one that had them, or they had to wait there for too long
        }
      }
    } finally {
      signal?.removeEventListener("abort", quit);
      next();
    }
  }

  // Takes to the hub what it doesn't have yet of these: is.got bytes of all of them in a row are there. It answers when it's time for the next piece.
  async bring(files, is, signal) {
    const of = files.reduce((n, f) => n + f.size, 0);
    let from = 0;
    for (const { path, size } of files) {
      const end = from + size, file = is.got < end ? await fs.promises.open(path) : null;
      try {
        while (is.got < end) {
          const { buffer, bytesRead } = await file.read(Buffer.alloc(Math.min(PIECE, end - is.got)), 0, null, is.got - from);
          if (!bytesRead) throw fail("cut-short");
          if (signal?.aborted) throw fail("stopped");
          await this.ask("parcel", { parcel: is.id, at: is.got, of, data: buffer.toString("base64", 0, bytesRead) });
          is.got += bytesRead;
        }
      } finally {
        await file?.close();
      }
      from = end;
    }
    if (signal?.aborted) throw fail("stopped");
  }

  async edit(thread, ref, card) {
    await this.ask("edit", { thread, ref, card: this.whose(card) });
  }

  // Whether a notification may have the words is up to each person, and the hub has one module for all of them. So their cards say it.
  whose(card) {
    return this.aloud && ["text", "files", "page"].includes(card.kind) ? { ...card, aloud: true } : card;
  }

  async status(thread, text) {
    await this.ask("status", { thread, text });
  }

  // Somebody has shared a session here. That's worth a try, even if their chat was to be left alone for a while.
  anew() {
    this.ask("anew").catch(() => {});
  }

  // ---- linking. The number is the hub's, which says whose it is. The bridge asks whether that's right, and only then it counts.

  // Until the hub is there, which can take a moment. Rejects with a sentence if it isn't. Somebody waits for the answer, and may just have
  // put their network right. So the next try is now, and one that has had no answer yet, maybe because of that network, is given up for it.
  async reach(ms = this.times.reach) {
    if (!this.line) {
      this.tries = 0;
      for (const l of this.lines) if (!l.in && Date.now() - l.heard > 1000) { this.hurry = true; l.cut(); }
      this.wake?.();
    }
    for (const end = Date.now() + ms; !this.line && this.wanted && Date.now() < end;) await new Promise((r) => { setTimeout(r, 50); });
    if (!this.line) throw new Error(this.why && this.why !== UNREACHED ? `${this.why} Try again in a few minutes.` : `The hub at ${this.account.hub} can't be reached right now. Check this computer's internet connection, then try again.`);
  }

  // Whose number it is: { id, team, name, address, place }. Rejects with a sentence, and `over` when there's no use in going on.
  async link(number) {
    return somebody((await this.ask("link", { number }).catch((e) => { throw wrong(e, this.about); })).who);
  }

  // It is them: `who`, as link() said. command: what they type to share a session. Returns { name, who }: what this computer is called there, and
  // whom the hub has linked it to. That can't be anybody else. If the hub says so all the same, it isn't to stay that way.
  async accept(who, name, command) {
    const { id, team } = who, got = await this.ask("yes", { who: { id, team }, name, command }).catch((e) => { throw wrong(e, this.about); });
    if (got.who?.id !== id || got.who.team !== team) {
      this.ask("leave").catch(() => {});
      throw wrong({ code: "OTHER" }, this.about);
    }
    this.linked = true;
    return { name: shown(got.name), who: somebody({ ...who, ...got.who }) };
  }

  // Not any more. If the hub can't be reached, it hears about it with the next connection, if there is one.
  async leave() {
    this.start();
    await this.reach().then(() => this.ask("leave")).then(() => { this.linked = false; }, () => {});
  }

  // ---- what comes from the hub

  told(line, m) {
    if (m.t === "result" && typeof m.id === "string") return this.answer(m);
    if (m.t === "event" && typeof m.id === "string") return this.event(line, m);
    if (m.t === "state") {
      this.chat = m.state;
      return this.tell();
    }
    if (m.t === "old") return this.retire(line); // events come over the new one from here on
    if (m.t === "unlinked") return this.people().length ? this.on.left?.() : undefined;
    return undefined;
  }

  answer({ id, error: e, ...got }) {
    const c = this.calls.get(id);
    if (!c) return;
    if (!e) this.settle(c, null, got);
    else this.settle(c, fail(word(e.code), { answered: true, ...(e.retryMs > 0 ? { retryMs: Math.min(Number(e.retryMs), LONGEST) } : {}), ...(e.gone ? { gone: true } : {}), ...(e.never ? { never: true } : {}), ...(e.lacks ? { lacks: shown(e.lacks, 500) } : {}) }));
  }

  // What somebody did. The hub hears at once that it's here, and then that it's dealt with.
  event(line, m) {
    // How old it was when the hub sent it is all that the hub can say. If this computer has slept since, it may have been lying here all that
    // time: then it counts as lost, and whoever did it has heard that already.
    if (Math.abs(Date.now() - this.tick) > this.times.slept) this.check();
    if (line.over) return; // neither this one nor what was lying here behind it
    line.say({ t: "got", id: m.id });
    const e = { id: m.id, at: typeof m.age === "number" ? Date.now() - m.age : NaN, who: { ...m.who }, thread: m.thread || null, about: m.about || null, reply: async (text) => { await this.ask("reply", { event: m.id, thread: m.thread, text }, JSON.stringify(["reply", m.id, text])); }, ...(typeof m.after === "number" ? { after: m.after } : {}), ...(typeof m.until === "number" ? { until: Date.now() - m.until } : {}) };
    this.threads = !m.flat;
    const pass = { message: () => this.on.message({ ...e, text: String(m.text ?? "") }), press: () => this.on.press({ ...e, value: String(m.value ?? ""), ...(m.choices ? { choices: m.choices } : {}) }), stop: () => this.on.stop(e) };
    Promise.resolve(Object.hasOwn(pass, m.kind) ? pass[m.kind]() : null).catch((x) => this.log(`couldn't take in what came (${word(x.code || x.name)})`)).then(() => this.line?.say({ t: "done", id: m.id }));
  }
}

// Why a number didn't do, for the person who typed it.
function wrong({ code }, { bot, ask }) {
  const say = {
    WRONG: `That isn't a number ${bot} has given anybody, or its time is up. Look again.`,
    TRIES: "That was the third wrong number, so nothing was linked. Start again.",
    MANY: "Too many wrong numbers have been tried at this hub. Wait ten minutes, then start again.",
    LATE: `That took too long. ${ask}: it answers with a new number.`,
    OTHER: `That number was somebody else's, so nothing was linked. ${ask}: it answers with a new one.`,
    FULL: `You have as many computers there as one person may. ${bot} says which, and how to take one away, when you ask it for a number.`,
  };
  return Object.assign(new Error(say[code] || `The hub ${code === "away" || code === "stopped" ? "can't be reached" : "couldn't do that"} right now. Try again in a minute.`), { code, over: code === "TRIES" });
}
