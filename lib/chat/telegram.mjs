// Telegram, as docs/chat.md wants a chat app's module to be. docs/chat-telegram.md is for whoever sets it up.
//
// The bot is one of the person's own, made with Telegram's @BotFather. This computer asks Telegram what people have written to it and
// pressed (getUpdates): outgoing HTTPS to api.telegram.org, and nothing else. A session is a topic in the private chat with the bot or, if the
// bot has no topics, the messages there that begin with its name.
//
// The bot's token is part of every address. So nothing that fetch() says about a request that failed goes anywhere, and neither does what
// Telegram says about an error, which can quote what was sent: from here on there are only words of this module's own for it.
//
// What is taken for granted about Telegram is from core.telegram.org/bots/api, version 10.5 of November 2026. What that leaves open is
// from the source code that Telegram publishes of its server for bots, as it was in December 2026.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import { tokenizer } from "../../web/markdown.js";
import { isDeep } from "../../web/plain.js";
import { Marked } from "../../web/vendor/marked.js";
import { ownWords, under } from "./cards.mjs";
import { formOf, timeFor } from "./upload.mjs";
import { clock, setUpAgain } from "./words.mjs";

const API = "https://api.telegram.org";
const TEAM = "telegram"; // there's nothing like a workspace
const NEWS = ["message", "callback_query"];
const MANY = 100; // news at a time
const POLL = 25; // seconds for which Telegram may keep a request waiting that asks for news
const BURST = 3; // messages at once, after a pause
const STRANGERS = 10; // answers to people nobody knows that may be waiting to be sent
const CHOICE = 20; // sessions to choose from in one message
const PAPER = 0xffd67e; // of the six colors that a topic can have, the one closest to that
const STOP = "stop", TO = "to"; // what buttons send: that one, and those with the names of sessions

// How long things take, or may take, in milliseconds.
const MS = {
  second: 1000, // one of Telegram's
  call: 20e3, // one request
  sure: 3e3, // … whose answer alone says well enough what time it is there
  pace: 1100, // between two messages in a chat: Telegram wants no more than one a second
  again: 1000, longest: 60e3, // between two tries: the first pause, and the longest
  beat: 5e3, // between two looks at whether this computer slept, or is in another network now
  late: 60e3, // what the bridge takes as late, too
  read: 600, // … and how long a question has to be there before words can be the answer
  refused: 60e3, // for how long the token is turned down before it counts as refused: the person may be far from this computer
  fight: 5e3, truce: 120e3, // the pause when somebody else asks for the bot's news, and for how long that isn't forgotten
  hold: 500, // for something to say about a press, before its button is let go without
  typing: 4500, // between two times of saying that a session works, which Telegram shows for five seconds
  burst: 1500, // for more to come, before it's asked which session it is for
};
const URGENT = 0, PROMPT = 1, TALK = 2, HEAD = 3; // who goes first when several wait for their turn

const fail = (code, more) => Object.assign(new Error(code), { code, ...more });
const word = (v) => (/^[A-Za-z][A-Za-z0-9_]{2,48}$/.test(v || "") ? v : ""); // the network's name for what went wrong, and no address
const passes = (e) => !!(e.network || e.retryMs || e.status >= 500); // it may well work later
const tell = (promise) => { Promise.resolve(promise).catch(() => {}); };
const cut = (text, most) => (text.length > most ? `${text.slice(0, most - 1).toWellFormed().replace(/\ufffd$/, "")}…` : text);
const tail = (text, most) => (text.length > most ? `…${text.slice(1 - most).toWellFormed()}` : text);
// Where this computer is in the network. An IPv6 address changes its second half all the time, without anything having happened.
const networks = () => [...new Set(Object.values(os.networkInterfaces()).flat().filter((a) => !a.internal && !a.address.startsWith("fe80:")).map((a) => (a.family === "IPv4" ? a.address : a.address.split(":").slice(0, 4).join(":"))))].sort().join();

// ---- Telegram's API, as the bot

// What Telegram says when it turns something down, and what that is called from here on.
const SAYS = [
  ["SAME", /is not modified|TOPIC_NOT_MODIFIED/i],
  ["NO_TOPIC", /message thread not found|TOPIC_(?:DELETED|CLOSED|ID_INVALID)/i],
  ["NO_TOPICS", /is not a forum/i],
  ["NO_MESSAGE", /message to edit not found|message can't be edited|MESSAGE_ID_INVALID/i],
  ["NO_CHAT", /chat not found/i],
  ["BLOCKED", /blocked by the user|user is deactivated/i],
  ["TWO_READERS", /by other getUpdates/i],
  ["WEBHOOK", /webhook/i],
  ["BAD_ENTITIES", /entit/i],
  ["BAD_BUTTONS", /button|reply markup/i],
  ["TOO_LONG", /too[ _]long/i],
  ["BAD_FILE", /\bfile\b|photo|image|video|media/i],
];

export class Telegram {
  // What follows the token is for tests.
  constructor(token, { url = API, now = Date.now, ms = MS } = {}) {
    Object.assign(this, { token, url, now, ms, open: new Map(), ahead: 0, mark: NaN });
  }

  // Ends the requests that are on their way: all, or only those that ask for something, which can be asked for again. What is being sent may have
  // arrived, and would be there twice.
  end(all) {
    for (const [c, method] of [...this.open]) if (all || method.startsWith("get")) c.abort("ENDED");
  }

  // How far Telegram's clock is ahead of this computer's. Null while that isn't known: before the first answer, and once somebody has set this
  // computer's clock, which then went another way than the time that really passed.
  get skew() {
    return Math.abs(this.now() - performance.now() - this.mark) < 2000 ? this.ahead : null;
  }

  // An answer says that it's ahead by more than `low` and less than `high`. With those before it there's less and less room, and one that was on its way for
  // long takes nothing away from them. Only if they can't all be true, somebody has set a clock, and the newest counts.
  compare(low, high, mark) {
    const both = this.skew === null ? [low, high] : [Math.max(low, this.low), Math.min(high, this.high)];
    if (both[0] < both[1]) [low, high] = both;
    if (high - low < 1000 + this.ms.sure) Object.assign(this, { low, high, ahead: (low + high) / 2, mark });
  }

  // One request, sent once. `date`: when it was answered, by Telegram's clock. signal: ends it, too.
  async call(method, args = {}, ms = this.ms.call, signal = null) {
    const c = new AbortController(), timer = setTimeout(() => c.abort("TIMEOUT"), ms), asked = this.now(), began = performance.now(), form = args instanceof FormData, end = () => c.abort("ENDED");
    this.open.set(c, method);
    signal?.addEventListener("abort", end, { once: true });
    let res, text, body;
    try {
      if (signal?.aborted) end();
      res = await fetch(`${this.url}/bot${this.token}/${method}`, { method: "POST", redirect: "error", signal: c.signal, ...(form ? { body: args } : { headers: { "content-type": "application/json" }, body: JSON.stringify(args) }) });
      text = await res.text();
    } catch (e) {
      throw fail(c.signal.reason || word(e.cause?.code) || "NETWORK", { network: true });
    } finally {
      clearTimeout(timer);
      this.open.delete(c);
      signal?.removeEventListener("abort", end);
    }
    // Telegram's clock was at `date`, or less than a second past that, at some time between `asked` and now. That says nothing if a clock was set meanwhile.
    const date = Date.parse(res.headers.get("date") || ""), now = this.now(), ended = performance.now();
    if (date && Math.abs(now - asked - (ended - began)) < 500) this.compare(date - now, date + 1000 - asked, now - ended);
    try { body = JSON.parse(text); } catch { /* that wasn't the API */ }
    if (res.ok && body?.ok === true) return { result: body.result, date, size: text.length };
    const code = SAYS.find(([, says]) => says.test(String(body?.description || "")))?.[0] || `HTTP_${res.status}`;
    if (code === "SAME") return { result: true, date, size: 0 }; // it is as it should be
    throw fail(code, { status: res.status, ...(res.status === 429 ? { retryMs: (Number(body?.parameters?.retry_after) || 5) * this.ms.second } : {}) });
  }
}

// Telegram takes about one message a second in a chat, and a few at once after a pause. Whoever is most urgent goes first, and then whoever has
// waited longest. What isn't urgent leaves the few to the others.
class Pace {
  constructor(ms) {
    Object.assign(this, { ms, next: 0, until: 0, line: [], timer: null });
  }

  turn(rank) {
    return new Promise((resolve, reject) => {
      const at = this.line.findIndex((w) => w.rank > rank);
      this.line.splice(at < 0 ? this.line.length : at, 0, { rank, resolve, reject });
      this.go();
    });
  }

  go() {
    clearTimeout(this.timer);
    this.timer = null;
    const [first] = this.line;
    if (!first) return;
    const wait = Math.max(this.until, this.next - (first.rank < HEAD ? (BURST - 1) * this.ms : 0)) - performance.now();
    if (wait > 0) {
      this.timer = setTimeout(() => this.go(), Math.ceil(wait));
      this.timer.unref?.();
      return;
    }
    this.next = Math.max(performance.now(), this.next) + this.ms;
    this.line.shift().resolve();
    this.go();
  }

  // After "slow down" there's no more than one at a time.
  hold(ms) {
    this.until = Math.max(this.until, performance.now() + ms);
    this.next = Math.max(this.next, this.until + (BURST - 1) * this.ms);
    this.go();
  }

  clear() {
    clearTimeout(this.timer);
    this.timer = null;
    for (const w of this.line.splice(0)) w.reject(fail("STOPPED"));
  }
}

// ---- the service

const aboutOf = ({ name, username }) => ({ bot: name, where: `@${username}`, url: `https://t.me/${username}` });
// A session is "<chat>:<topic>:<its first message>". The topic is 0 where there are none.
const parts = (ref) => { const [chat, topic, head] = String(ref).split(":").map(Number); return { chat, topic, head }; };
const topicOf = (m) => (m?.is_topic_message === true && m.message_thread_id) || 0;
const nameOf = (card) => cut(whole(card.title || card.tool || "").replace(/\s+/g, " ").trim() || "A session", 128);

// What a message can be, apart from text.
const THINGS = ["animation", "audio", "document", "live_photo", "paid_media", "photo", "sticker", "story", "video", "video_note", "voice", "widget", "checklist", "contact", "dice", "game", "poll", "venue", "location"];

// Who wrote or pressed something, by what Telegram says about them. Nobody, unless it was a person's own doing in their private chat with the bot:
// not another bot, not somebody through a business account, and not an app by itself, such as an answer that somebody is away.
function somebody(from, chat, m = {}) {
  if (chat?.type !== "private" || !Number.isSafeInteger(from?.id) || from.id !== chat.id || from.is_bot !== false) return null;
  if (m.sender_chat || m.sender_business_bot || m.business_connection_id || m.guest_query_id || m.guest_bot_caller_user || m.is_from_offline) return null;
  return { id: String(from.id), team: TEAM, name: [from.first_name, from.last_name].filter(Boolean).join(" ") || "Somebody", ...(from.username ? { address: `@${from.username}` } : {}) };
}

const bare = (address) => String(address).replace(/^https?:\/\//i, "").replace(/\/$/, "").toLowerCase();
const linked = (text, url) => (bare(url) === bare(text) ? text : `${text} (${url})`);

// What somebody wrote, as they see it: with the part of another message that they chose to quote, and where a link leads. "" if it isn't only text:
// the words without the picture that they belong to would say something else.
function typed(m) {
  if (m.via_bot) return ""; // another bot's words
  if (m.rich_message) {
    try { return blocks(m.rich_message.blocks); } catch { return ""; }
  }
  if (typeof m.text !== "string") return "";
  let out = m.quote?.is_manual && m.quote.text ? `${before(m.quote.text, "> ")}\n\n` : "", at = 0;
  for (const { type, offset, length, url } of m.entities || []) {
    if (type !== "text_link" || offset < at) continue;
    out += m.text.slice(at, offset) + linked(m.text.slice(offset, offset + length), url);
    at = offset + length;
  }
  return (out + m.text.slice(at)).replace(/^\/stop(?:@\w+)?$/i, "stop");
}

// What Telegram's editor for long texts makes, as Markdown. People with Telegram Premium have it.
const said = (t) => (typeof t === "string" ? t : Array.isArray(t) ? t.map(said).join("") : !t ? "" : t.type === "code" ? `\`${said(t.text)}\`` : t.type === "url" ? linked(said(t.text), t.url) : said(t.text ?? t.alternative_text ?? t.expression));
const before = (text, first, others = first) => text.split("\n").map((line, i) => (i ? others : first) + line).join("\n");
const BLOCK = {
  paragraph: (b) => said(b.text),
  footer: (b) => said(b.text),
  heading: (b) => `${"#".repeat(b.size)} ${said(b.text)}`,
  pre: (b) => `\`\`\`${b.language || ""}\n${said(b.text)}\n\`\`\``,
  mathematical_expression: (b) => b.expression,
  divider: () => "---",
  anchor: () => "",
  list: (b) => b.items.map((i) => before(blocks(i.blocks), `${i.label} ${i.has_checkbox ? `[${i.is_checked ? "x" : " "}] ` : ""}`, "   ")).join("\n"),
  blockquote: (b) => before(blocks(b.blocks), "> "),
  expandable_blockquote: (b) => before(blocks(b.blocks), "> "),
  pullquote: (b) => before(said(b.text), "> "),
  details: (b) => `${said(b.summary)}\n\n${blocks(b.blocks)}`,
  table: (b) => b.cells.map((row) => `| ${row.map((c) => said(c.text)).join(" | ")} |`).join("\n"),
};
const blocks = (all) => all.map((b) => BLOCK[b.type](b)).filter(Boolean).join("\n\n"); // throws if there is anything else, such as a picture

// Questions that take more than one tap. They are asked one at a time, in the same message, and what is chosen goes out in one piece.
class Form {
  // tag: on each of its buttons, so that a press on a drawing of another one, which knew what was chosen before, doesn't count here.
  constructor(card, ref) {
    Object.assign(this, { card, ref, tag: crypto.randomBytes(3).toString("base64url"), message: 0, there: Infinity, own: card.questions.map(() => "") });
    this.picked = card.questions.map((q) => new Set(q.options.flatMap((o, i) => (o.on ? [i] : []))));
    this.at = this.open();
  }

  // It is there to be read, in this message, since then at the latest.
  shown(message, at) {
    this.message = message;
    this.there = Math.min(this.there, at);
  }

  get choices() {
    return this.picked.map((p, i) => ({ picked: [...p].sort((a, b) => a - b), other: this.own[i] }));
  }

  // The first question without an answer after `i`, or the number of questions.
  open(i = -1) {
    const next = this.picked.findIndex((p, n) => n > i && !p.size && !this.own[n]);
    return next < 0 ? this.picked.length : next;
  }

  // What one of its buttons does. False if there's no such button.
  press(what, i, j) {
    const q = this.card.questions[i];
    if (what === "go" && i >= 0 && i <= this.picked.length) this.at = i;
    else if (what === "drop" && q) this.own[i] = "";
    else if (what === "pick" && q?.options[j]) {
      if (q.several) return this.picked[i].delete(j) || !!this.picked[i].add(j);
      this.picked[i] = new Set([j]);
      this.own[i] = "";
      this.at = this.open(i);
    } else return false;
    return true;
  }

  // What is written in the thread is the answer to the question that is shown, if it takes one's own words. Telegram's apps send a long text in parts,
  // though, and what comes that soon after one is the rest of the same answer. now: when they wrote it. burst: how soon that is.
  write(text, now, burst) {
    const { at, last } = this, q = this.card.questions[at], long = text.length > 2000;
    if (last?.long && now - last.now <= burst && this.own[last.at]) {
      this.own[last.at] += `\n${text}`;
      Object.assign(last, { now, long });
      return true;
    }
    if (!q?.typed) return false;
    this.own[at] = text;
    this.last = { at, now, long };
    if (q.several) return true;
    this.picked[at].clear();
    this.at = this.open(at);
    return true;
  }
}

// Keeps something of a chat's, and only its newest thirty: at a company's hub nobody's computer is to fill up the memory.
function keep(map, chat, key, value) {
  map.set(key, value);
  const theirs = [...map.keys()].filter((k) => k.startsWith(chat));
  if (theirs.length > 30) map.delete(theirs[0]);
}

export class Service {
  remembers = true; // how far a form has come is only in here
  replies = true; // Telegram says what a message replies to

  // What follows `hub` is for tests.
  constructor({ account, on, log = () => {}, people = () => [], refs = () => [], head = () => null, own = () => false, listed = () => false, hub = false, url = API, random = Math.random, nets = networks, now = Date.now, ms = {} }) {
    Object.assign(this, { account, on, log, people, refs, head, own, listed, hub, random, nets, now, ms: { ...MS, ...ms } });
    this.telegram = new Telegram(account.token, { url, now, ms: this.ms });
    this.about = aboutOf(account);
    this.threads = true; // until Telegram says that the bot has no topics
    // Of the 4,096 characters that a message can have, all labels included, and of the 1,024 under a picture.
    this.limits = { text: 3500, ask: 3400, files: { most: 10, together: 50e6, caption: 850, alone: ["image/gif"], picture: PHOTO, film: { types: ["video/mp4"], bytes: 50e6 }, file: { bytes: 50e6 } } };
    this.life = null; // from one start() to the next stop()
    this.asked = null; // what was asked for last, and when
    this.since = null; // when, by Telegram's clock, there was certainly no news that hadn't been fetched
    this.seen = new Set(); // news that has been here
    this.paces = new Map(); // by chat, and one for all strangers
    this.opening = new Map(); // by chat
    this.spare = new Map(); // topics that are there already and have no session in them, by chat and name
    this.names = new Map(); // by session: what its topic is called
    this.spoke = new Map(); // by session: when the tool said something there
    this.jobs = new Map(); // what is done when there's time, by what it's about
    this.forms = new Map(); // by chat and request: two people can have the same one, and each fills in their own
    this.asks = new Map(); // messages that ask for something: the session in whose thread that's open, and whether it is a question or a permission
    this.working = new Map(); // sessions that say that they work, each with something that is only this time's
    this.heard = new Map(); // by chat: what came outside of any thread just now
    this.unsent = new Map(); // … and what waits for somebody to say which session it's for, by chat and its first message
    this.notes = new Set(); // the bot's own answers and questions, which are from no session
  }

  // ---- the connection

  start() {
    if (this.life) return;
    const life = (this.life = { over: false, moved: false, naps: new Set(), after: 0 });
    let tick = this.now(), nets = this.nets();
    // A computer that slept, or is in another network now, has connections that only look open.
    this.beat = setInterval(() => {
      const now = this.now(), here = this.nets(), moved = here !== nets || Math.abs(now - tick) > this.ms.beat + 15e3;
      [tick, nets] = [now, here];
      if (moved) this.hurry(life);
    }, this.ms.beat);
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
    this.telegram.end(true);
    for (const p of this.paces.values()) p.clear();
    for (const m of [this.paces, this.working, this.jobs, this.heard]) m.clear();
  }

  hurry(life) {
    life.moved = true;
    this.telegram.end();
    for (const wake of [...life.naps]) wake();
  }

  // Until the time is up, or it's worth trying again at once.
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
    let tries = 0, refusals = 0, since = 0, said = "", fights = [];
    const trouble = new Set(); // each reason goes into the log once, until it works again
    const say = (state, detail = "") => {
      if (life.over || said === `${state} ${detail}`) return;
      said = `${state} ${detail}`;
      this.on.state(state, detail);
    };
    const end = (detail) => {
      this.stop();
      this.on.state("refused", detail);
    };
    const again = setUpAgain("telegram", this.hub), another = `${this.hub ? "The hub" : "Each computer"} needs a bot of its own: ${again}.`;
    say("connecting");
    while (!life.over) {
      life.moved = false;
      try {
        await this.meet();
        await this.listen(life, () => { tries = refusals = 0; trouble.clear(); say("on"); });
      } catch (e) {
        if (life.over) return undefined;
        if (life.moved) continue;
        if (e.code === "WEBHOOK") return end(`Another program uses this bot: Telegram sends what comes in to an address on the web. ${another}`);
        if (e.code === "TWO_READERS") {
          // Telegram gives what comes in to whoever asks for it last. This computer lets go after the third time, and the other one keeps the bot.
          fights = [...fights.filter((t) => this.now() - t < this.ms.truce), this.now()];
          if (fights.length > 2) return end(`Another computer or program uses this bot, and Telegram tells only one of them what you write. ${another}`);
          this.log("somebody else asks for the bot's news");
          say("connecting", "Another computer or program uses this bot as well. Trying again.");
          await this.nap(life, this.ms.fight * (1 + this.random() / 2));
          continue;
        }
        tries++;
        refusals = e.status === 401 || e.status === 404 ? refusals + 1 : 0;
        if (refusals === 1) since = this.now();
        if (refusals > 4 && this.now() - since >= this.ms.refused) return end(`Telegram doesn't accept the bot's token any more: it was replaced, or the bot was deleted. Set it up again: ${again}.`);
        // Once is nothing: a request ends early now and then.
        if (tries > 1) {
          if (!trouble.has(e.code)) this.log(`not connected (${e.code || e.name})`);
          trouble.add(e.code);
          say("connecting", e.network ? "Telegram can't be reached. Trying again." : refusals ? "Telegram doesn't accept the bot's token. Trying again." : "Telegram turned the connection down. Trying again.");
        }
        const told = performance.now() + (e.retryMs || 0);
        await this.nap(life, Math.min(this.ms.longest, this.ms.again * 2 ** (tries - 1)) * (0.5 + this.random() / 2));
        while (!life.over && performance.now() < told) await this.nap(life, told - performance.now()); // a new network doesn't change that
      }
    }
    return undefined;
  }

  // Who the bot is, and whether it has topics. The answer says what time it is at Telegram's, too.
  async meet() {
    const { result: me } = await this.telegram.call("getMe");
    this.threads = me?.has_topics_enabled === true;
    if (me?.first_name && me.username) this.about = aboutOf({ name: me.first_name, username: me.username });
  }

  // Asks for news, over and over. Telegram repeats what it has told until it is asked for what comes after that, so everything has been passed on
  // before: if this process ends in between, it comes again, and the bridge knows what it has dealt with.
  async listen(life, works) {
    for (let wait = 0; !life.over; wait = POLL) {
      const { after } = life, at = performance.now(), again = this.asked?.after === after && at - this.asked.at < 3 * this.ms.second;
      this.asked = { after, at };
      const { result, date, size } = await this.telegram.call("getUpdates", { ...(after ? { offset: after } : {}), timeout: wait, allowed_updates: NEWS }, this.ms.call + wait * this.ms.second);
      if (life.over) return;
      const news = Array.isArray(result) ? result : [];
      works();
      // Telegram tells at once what there is. So what it had to be waited for had only just happened.
      const waited = wait && performance.now() - at > this.ms.second;
      if (news.length) await this.arrived(life, news, waited ? date : 0);
      // Whatever comes next happened after this, if this was all there was. Telegram tells a hundred things at a time and no more than 4 MB, and only
      // one when it's asked for the same twice in a moment.
      if (!news.length || (news.length < MANY && size < 1e6 && !again)) this.since = date;
      life.after = news.length ? news.at(-1).update_id + 1 : 0;
    }
  }

  // ---- what people do

  // date: when it was told, if it had only just happened.
  async arrived(life, news, date) {
    if (this.telegram.skew === null) await this.telegram.call("getMe"); // what time is it there?
    const { skew } = this.telegram, here = (t) => (skew === null ? 0 : t - skew);
    // Telegram doesn't say when a button was pressed, only that it was after the news before it. That is all there is to go by if this computer may have
    // slept since then, because its next request can have waited, too. Dates are in whole seconds, so what seems to be less than a second ago is now.
    const now = this.now(), since = this.since === null ? 0 : here(this.since), latest = !date || !this.fresh(since) ? since : now - here(date + 500) < 1000 ? now : here(date);
    for (const { update_id: id, message: m, callback_query: q } of news) {
      if (life.over || !this.once(id)) continue;
      try {
        if (m) this.wrote(life, m, here(m.date * 1000));
        else if (q) this.pressed(life, q, latest);
      } catch (e) {
        this.log(`couldn't take in what came (${e.code || e.name})`);
      }
    }
  }

  once(id) {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > 1000) this.seen.delete(this.seen.values().next().value);
    return true;
  }

  paired(id) {
    return this.people().some((p) => p.team === TEAM && p.id === String(id));
  }

  // The session whose topic this is or, where there are none, whose first message. An event says nothing else about it.
  find(chat, topic, head = "") {
    const begins = `${chat}:${topic}:${head}`;
    return this.refs().find((r) => (head ? r === begins : r.startsWith(begins))) || null;
  }

  wrote(life, m, at) {
    const { chat, message_id: id } = m, topic = topicOf(m) || topicOf(m.reply_to_message);
    // The bot's own word that a topic was made. If the answer that said so got lost, there's no session in it yet.
    if (String(m.from?.id) === this.account.bot) {
      if (m.forum_topic_created && topic && this.fresh(at) && !this.find(chat.id, topic)) this.spare.set(`${chat.id} ${m.forum_topic_created.name}`, topic);
      return;
    }
    const who = somebody(m.from, chat, m);
    if (!who || !id || (typeof m.text !== "string" && !m.rich_message && !THINGS.some((k) => m[k]))) return;
    if (m.media_group_id && !this.once(`album ${m.media_group_id}`)) return; // several pictures at once are one message to whoever sent them
    // Telegram's times are whole seconds, so this can have been written up to one later than `at`, and by now for sure.
    const e = { id: `${chat.id}/${id}`, at, until: this.now(), who, thread: null, about: null, text: typed(m), reply: (t) => this.reply(chat.id, topic, t, id) };
    // What they replied to. An answer of the bot's is about nothing in particular, and neither is what a thread begins with: the word that it was made,
    // which Telegram can name where nobody has replied to anything, and the session's first message.
    const { message_id: was = 0, from, forum_topic_created: made } = m.reply_to_message || {}, to = made || this.notes.has(`${chat.id}/${was}`) ? 0 : was;
    if (this.threads) e.thread = topic ? this.find(chat.id, topic) || `${chat.id}:${topic}` : null;
    if (e.thread) e.about = to && to !== topic && to !== parts(e.thread).head ? String(to) : null;
    else if (to && String(from?.id) !== this.account.bot) e.after = 0; // to something of their own: that isn't from any session, but it's no answer to what one asks either
    else if (to && !this.threads) e.about = this.find(chat.id, 0, to) || String(to);
    // In a thread that has no session it doesn't matter here how late this is: /delete waits at Telegram's until something is shared again, and for all
    // else the bridge has a word.
    const over = topic && !this.find(chat.id, topic);
    const does = () => {
      if (!this.paired(who.id) || !(over || this.fresh(at))) return this.on.message(e);
      if (/^\/delete(?:@\w+)?$/i.test(e.text)) return this.remove(chat.id, topic, e.reply);
      const all = this.sessions(chat.id), n = all.length, clear = e.thread || e.about || n < (this.threads ? 1 : 2) || n > CHOICE || /^\/start\b/i.test(e.text) || this.own(e.text);
      const ref = e.thread || (!this.threads && n === 1 ? all[0] : null); // the session that it's for, if nobody has to say
      return clear ? this.pass(e, ref, e.about || e.after === 0 ? to : 0) : e.text.trim() ? this.which(life, chat.id, id, e) : e.reply("Only text can be passed on.");
    };
    Promise.resolve(does()).catch((x) => this.log(`couldn't deal with a message (${x.code || x.name})`));
  }

  async pass(e, ref, to) {
    await (this.fills(e, ref, to) || this.on.message(e));
  }

  // The sessions that somebody has here, in threads or not.
  sessions(chat) {
    return this.refs().filter((r) => parts(r).chat === chat);
  }

  // Telegram's apps open the chat with a view of all threads at once, and that's where people write: outside of every thread. Then they're asked which
  // session they mean, also if there's only one, because the view shows those that are over, too. Where there are no threads, they're asked if there
  // are several and it isn't an answer to a message of one. What comes close together is one question: the apps send a long text in parts.
  async which(life, chat, id, e) {
    const had = this.heard.get(chat);
    if (had) return void had.push(e);
    const all = [e];
    this.heard.set(chat, all);
    await this.nap(life, this.ms.burst);
    if (life.over) return;
    this.heard.delete(chat);
    const sessions = this.sessions(chat).map((ref) => ({ ...this.head(ref), title: this.called(ref), value: `${TO}:${id}:${ref.slice(ref.indexOf(":") + 1)}` }));
    if (!sessions.length) return void (await this.on.message(e)); // which has a word for that
    this.unsent.set(`${chat}/${id}`, all); // before it's asked: a press can be quicker than the answer to this
    if (this.unsent.size > 20) this.unsent.delete(this.unsent.keys().next().value);
    await this.say(chat, 0, whichOne(sessions, all.length, !this.threads), id);
  }

  called(ref) {
    return nameOf(this.head(ref) || {});
  }

  // They have said which one: from here on it's as if they had written it there. The question becomes what there's to say about that. That happens once,
  // also if they press twice, or if the question is there twice.
  async chosen(chat, question, all, ref) {
    const now = await (all.now ??= this.passOn(all, ref));
    this.later(chat, `${chat}/${question}`, URGENT, () => this.change(chat, question, now));
  }

  // The bridge has one time for two things. When they wrote it tells whether it can be the answer to a question. But it isn't late, because they have only
  // just said which session it's for. If it was too long ago for both to be true, it answers nothing: `after` says that they hadn't read any question yet.
  // Several at once don't either: that can be a long text, which the apps send in parts.
  async passOn(all, ref) {
    const name = this.called(ref), said = new Set(), just = this.now() - 0.9 * this.ms.late;
    for (const was of all) {
      const e = { ...was, until: this.now(), ...(this.threads ? { thread: ref } : { about: ref }), reply: async (text) => { said.add(text); } };
      await (all.length > 1 || e.at < just || e.after === 0 ? this.on.message({ ...e, at: Math.max(e.at, just), after: 0 }) : this.pass(e, ref, null));
    }
    return fit(said.size ? [...said].join("\n") : ["Passed on to ", bold(name), "."], { links: false });
  }

  // Deletes a thread. People can't do that themselves: Telegram lets them only if they may make some, too, and then whatever they write outside of
  // one makes another.
  async remove(chat, topic, reply) {
    if (!this.threads) return reply("That deletes a thread, and there are none here.");
    if (!topic) return reply("Send that in the thread that is to go.");
    if (this.find(chat, topic)) return reply("This session is still shared. Its thread can be deleted once it isn't.");
    return this.later(chat, `topic ${chat}/${topic}`, URGENT, () => this.telegram.call("deleteForumTopic", { chat_id: chat, message_thread_id: topic }));
  }

  // An answer to the question that a form shows, or false if it isn't one: a reply to it, or what is written to its session (`ref`) once it was there to
  // be read, and replies to nothing else. Of one question alone, it is all of the answer, along with what is chosen already. While a session asks more
  // than one thing, only a reply says which of them it's for. What was written elsewhere (`to` is null) fills in no more than that one question.
  fills({ text: all, ...e }, ref, to) {
    const here = (f) => !to && f.ref === ref && (!this.ms.read || e.at >= f.there + this.ms.read);
    const text = all.trim(), forms = [...this.forms.values()].filter((f) => f.there < Infinity && (f.message === to ? parts(f.ref).chat === Number(e.who.id) : here(f))), [form] = forms;
    if (forms.length !== 1 || (form.message !== to && [...this.asks.values()].filter((a) => a.ref === ref).length > 1) || !text || /^stop[.!]?$/i.test(text)) return false;
    if (form.card.questions.length === 1) {
      const [{ picked }] = form.choices;
      if (!picked.length || !form.card.questions[0].typed) return false;
      return Promise.resolve(this.on.press({ ...e, value: form.card.id, choices: [{ picked, other: text }] }));
    }
    if (to === null) return false;
    if (!form.write(text, e.at, this.ms.burst)) return false;
    this.redraw(form);
    return true;
  }

  fresh(at) {
    return Math.abs(this.now() - at) < this.ms.late;
  }

  // Telegram shows a button as busy until it hears about the press, and can show a few words then, in a window that is gone once they're read or, for
  // Stop, in a line that goes by itself. So what the bridge has to say goes there if it's quick, and into the chat if not.
  pressed(life, q, at) {
    const m = q.message, who = somebody(q.from, m?.chat);
    if (!who || !this.paired(who.id)) return;
    const chat = m.chat.id, data = String(q.data ?? ""), [id, what, i, j] = data.split(":"), known = this.fresh(at) && this.forms.get(`${chat} ${id}`), form = known && data.endsWith(`:${known.tag}`) && known;
    // Of a message that is old or gone Telegram may say only which one it was, and not its topic. Stop is on a session's first one.
    const ref = (topicOf(m) ? this.find(chat, topicOf(m)) : this.sessions(chat).find((r) => parts(r).head === m.message_id)) || null, topic = topicOf(m) || (ref ? parts(ref).topic : 0);
    let busy = true;
    const answer = (text) => {
      busy = false;
      return this.telegram.call("answerCallbackQuery", { callback_query_id: q.id, ...(text ? { text, show_alert: data !== STOP } : {}) });
    };
    const reply = async (text) => {
      if (busy && text.length <= 200 && (await answer(text).then(() => true, () => false))) return;
      await this.reply(chat, topic, text);
    };
    const e = { id: `press/${q.id}`, at, who, thread: topic ? ref : null, about: ref || String(m.message_id), reply };
    const unsent = id === TO && this.fresh(at) && this.unsent.get(`${chat}/${what}`);
    let work = null;
    if (unsent) work = this.chosen(chat, m.message_id, unsent, `${chat}:${i}:${j}`);
    else if (form && form.press(what, Number(i), Number(j))) {
      form.shown(m.message_id, 0); // who presses something in it has read it
      this.redraw(form);
    } else if (data === STOP) work = this.on.stop(e);
    else work = this.on.press({ ...e, ...(form && what === "send" ? { value: id, choices: form.choices } : { value: data }) });
    tell(Promise.race([Promise.resolve(work).catch(() => {}), this.nap(life, this.ms.hold)]).then(() => busy && answer()));
  }

  // ---- what the bridge wants done

  // One at a time: two sessions can have the same name.
  open({ id }, card) {
    const job = () => this.begin(Number(id), card), opened = (this.opening.get(id) || Promise.resolve()).then(job, job);
    this.opening.set(id, opened);
    return opened;
  }

  // Whether the bot has topics can have changed since: they're switched on and off in @BotFather.
  async begin(chat, card) {
    await this.meet();
    const name = nameOf(card), key = `${chat} ${name}`;
    const topic = this.threads ? this.spare.get(key) || (await this.makeTopic(chat, name)) : 0;
    if (topic) this.spare.set(key, topic); // until there is something in it
    try {
      const ref = `${chat}:${topic}:${await this.send(chat, topic, this.drawn(card, { flat: !topic }), { rank: PROMPT, silent: true })}`;
      this.spare.delete(key);
      this.names.set(ref, name);
      return ref;
    } catch (e) {
      if (e.code === "NO_TOPIC") this.spare.delete(key);
      throw e;
    }
  }

  // 0 if topics were switched off for the bot, which only its owner can do.
  async makeTopic(chat, name) {
    try {
      const { result } = await this.write(chat, PROMPT, () => this.telegram.call("createForumTopic", { chat_id: chat, name, icon_color: PAPER }));
      return result.message_thread_id;
    } catch (e) {
      if (e.code !== "NO_TOPICS") throw e;
      this.threads = false;
      return 0;
    }
  }

  async post(ref, card, { signal } = {}) {
    const { chat, topic } = parts(ref);
    // Topics were switched on since, or off. The session needs another place.
    if (!!topic !== this.threads) throw fail("NO_PLACE", { gone: true });
    const form = this.formOf(ref, card), silent = this.quiet(ref, card); // the form before it's there: a press can be quicker than the answer to this
    try {
      if (card.kind === "files") return await this.sendFiles(chat, topic, card, { silent, signal });
      const id = await this.send(chat, topic, this.drawn(card, { flat: !topic, form }), { rank: card.buttons ? PROMPT : TALK, silent });
      form?.shown(id, this.now());
      if (card.buttons) keep(this.asks, `${chat}/`, `${chat}/${id}`, { ref, kind: card.kind });
      return String(id);
    } catch (e) {
      if (form) this.forms.delete(`${chat} ${card.id}`);
      if (e.code === "NO_TOPIC") {
        await this.meet().catch(() => {}); // are there any?
        throw fail(e.code, { gone: true });
      }
      throw turnedDown(e);
    }
  }

  // For a question that takes more than one tap. Nothing is chosen in it yet but what the card says.
  formOf(ref, card) {
    if (card.kind !== "question" || card.quick) return null;
    const { chat } = parts(ref), form = new Form(card, ref);
    keep(this.forms, `${chat} `, `${chat} ${card.id}`, form);
    return form;
  }

  // What comes without a sound: what they did somewhere else, each step, and what follows at once on something the tool said, as a rule the rest of it.
  quiet(ref, { from }) {
    if (from !== "tool") return ["computer", "phone", "step"].includes(from);
    const had = this.spoke.get(ref), now = performance.now();
    this.spoke.set(ref, now);
    return now - had < 5e3;
  }

  async edit(ref, which, card) {
    const { chat, topic, head } = parts(ref), message = which === ref ? head : Number(which), key = `${chat}/${message}`;
    if (which === ref && !card.over) return this.changeHead(ref, card);
    for (const [id, f] of this.forms) if (f.ref === ref && f.message === message) this.forms.delete(id);
    const form = this.formOf(ref, card); // a question that changes is one that starts again
    if (form) form.message = message;
    if (card.buttons) keep(this.asks, `${chat}/`, key, { ref, kind: card.kind });
    // Now. What was still to be changed about it doesn't matter any more, and mustn't come after this.
    const job = this.jobs.get(key);
    if (job) job.todo = null;
    await job?.busy?.catch(() => {});
    // An answer that grows is changed over and over, so that gives way to all that is new.
    await this.write(chat, card.kind === "text" ? HEAD : URGENT, () => this.change(chat, message, this.drawn(card, { flat: !topic, form, question: this.asks.get(key)?.kind === "question" })));
    form?.shown(message, this.now());
    if (card.kind === "done") this.asks.delete(key);
    if (which !== ref) return undefined;
    this.names.delete(ref);
    this.spoke.delete(ref);
    if (topic) this.rename(chat, topic, cut(`Ended: ${nameOf(card)}`, 128));
    return undefined;
  }

  // While a session works, Telegram says that the bot is typing, and the session's first message has a Stop button. Telegram has something that would
  // show what it does, too: drafts of an answer. But as long as there's one, the apps for Android and macOS put its Stop button where Send is, so
  // nobody could write to a session while it works (bugs.telegram.org/c/62189, December 2026: "the intended behavior"). And a message that says it
  // would count as unread, and stay there if this process ends.
  async status(ref, text) {
    if (!text) this.working.delete(ref);
    else if (!this.working.has(ref) && this.life) {
      const time = {};
      this.working.set(ref, time);
      tell(this.type(ref, time));
    }
  }

  // ---- how

  // Times are by Telegram's clock then, which is the one that people have.
  drawn(card, how) {
    return draw(card.until ? { ...card, until: card.until + this.telegram.ahead } : card, how);
  }

  // Sends something when it's its turn. Everybody who is nobody here shares one line, and a short one, so they can't get in anybody's way.
  async write(chat, rank, send) {
    if (!this.life) throw fail("STOPPED");
    const key = this.paired(chat) || this.listed({ id: String(chat), team: TEAM }) ? chat : "strangers";
    if (!this.paces.has(key)) this.paces.set(key, new Pace(this.ms.pace));
    const pace = this.paces.get(key);
    if (key !== chat && pace.line.length >= STRANGERS) throw fail("CROWDED");
    await pace.turn(rank);
    try {
      return await send();
    } catch (e) {
      if (e.retryMs) pace.hold(e.retryMs);
      throw e;
    }
  }

  // Sends a message. If no answer comes it may be there all the same: Telegram has no way to ask.
  async send(chat, topic, message, { rank, silent = false, to = 0 }) {
    const { result } = await this.write(chat, rank, () => this.telegram.call("sendMessage", {
      chat_id: chat,
      ...(topic ? { message_thread_id: topic } : {}),
      ...(silent ? { disable_notification: true } : {}),
      ...(to ? { reply_parameters: { message_id: to, allow_sending_without_reply: true } } : {}),
      ...message,
    }));
    return result.message_id;
  }

  // Sends pictures, films or files: several as one album. The way there can take minutes, and nothing else has to wait for that.
  async sendFiles(chat, topic, card, { silent, signal }) {
    const words = caption(card, !topic), all = card.files.map((f) => thing(f)), [one] = all, album = all.length > 1;
    // Under an album there are the words of its first picture. Under files each has its own, so they go under the last.
    const at = one.type === "document" ? all.length - 1 : 0, whose = album ? "f" : one.type;
    const form = await formOf({
      chat_id: chat,
      ...(topic ? { message_thread_id: topic } : {}),
      ...(silent ? { disable_notification: true } : {}),
      ...(album ? { media: all.map((x, i) => ({ media: `attach://f${i}`, ...x, ...(i === at ? words : {}) })) } : { ...one, type: undefined, ...words }),
    }, Object.fromEntries(card.files.map((f, i) => [album ? `${whose}${i}` : whose, f])));
    const method = album ? "sendMediaGroup" : `send${one.type[0].toUpperCase()}${one.type.slice(1)}`;
    const { result } = await this.write(chat, TALK, () => this.telegram.call(method, form, this.ms.call + timeFor(card.files), signal));
    return [result].flat().map((m) => String(m.message_id));
  }

  async reply(chat, topic, text, to = 0) {
    await this.say(chat, topic, fit(text), to);
  }

  // What isn't from a session, as an answer to message `to`. This goes on for about a minute, and the bridge doesn't try once more then (`never`). If only
  // Telegram's answer got lost, it's there twice, which does no harm.
  async say(chat, topic, message, to) {
    const { life } = this;
    for (let n = 0; ; n++) {
      try {
        const id = await this.send(chat, topic, message, { rank: URGENT, to });
        this.notes.add(`${chat}/${id}`);
        if (this.notes.size > 300) this.notes.delete(this.notes.values().next().value);
        return;
      } catch (e) {
        if (!passes(e) || n === 6 || life.over) throw Object.assign(e, { never: true });
        if (!e.retryMs) await this.nap(life, this.ms.again * 2 ** n);
      }
    }
  }

  // Buttons that aren't in `to` are gone then.
  async change(chat, id, to) {
    try {
      await this.telegram.call("editMessageText", { chat_id: chat, message_id: id, reply_markup: { inline_keyboard: [] }, ...to });
    } catch (e) {
      if (e.code !== "NO_MESSAGE") throw turnedDown(e);
      this.log("a message that was to be changed isn't there any more");
    }
  }

  // Does something that can be done twice without harm: when nothing else wants to be sent, until it works, and only the newest of what is about the
  // same.
  later(chat, key, rank, todo) {
    const had = this.jobs.get(key), job = had || { todo, busy: null };
    job.todo = todo;
    if (had) return;
    this.jobs.set(key, job);
    tell(this.work(chat, key, rank, job));
  }

  async work(chat, key, rank, job) {
    const { life } = this;
    for (let n = 0; job.todo && life && !life.over;) {
      let { todo } = job;
      try {
        await this.write(chat, rank, async () => {
          todo = job.todo;
          job.busy = todo?.() || null;
          await job.busy;
        });
        n = 0;
        if (job.todo === todo) job.todo = null;
      } catch (e) {
        if (passes(e)) await this.nap(life, e.retryMs || Math.min(this.ms.longest, this.ms.again * 2 ** n++));
        else if (job.todo === todo) job.todo = null; // it won't be had
      }
    }
    if (this.jobs.get(key) === job) this.jobs.delete(key);
  }

  // What the first message says changes with everything the tool does, and never matters as much as the rest.
  changeHead(ref, card) {
    const { chat, topic, head } = parts(ref), name = nameOf(card);
    this.later(chat, `${chat}/${head}`, HEAD, () => this.change(chat, head, this.drawn(card, { flat: !topic })));
    if (topic && this.names.get(ref) !== name) this.rename(chat, topic, name);
    this.names.set(ref, name);
  }

  rename(chat, topic, name) {
    this.later(chat, `topic ${chat}/${topic}`, HEAD, () => this.telegram.call("editForumTopic", { chat_id: chat, message_thread_id: topic, name }));
  }

  redraw(form) {
    const { chat, topic } = parts(form.ref), id = form.message;
    if (id) this.later(chat, `${chat}/${id}`, URGENT, () => this.change(chat, id, this.drawn(form.card, { flat: !topic, form })));
  }

  // It's a nicety, so if Telegram won't have it nothing is said, and it isn't tried again before the session has something else to do. When a session
  // gets another place, it's over here.
  async type(ref, time) {
    const { life } = this, { chat, topic } = parts(ref);
    while (!life.over && this.working.get(ref) === time && this.refs().includes(ref)) {
      let wait = this.ms.typing;
      try {
        await this.telegram.call("sendChatAction", { chat_id: chat, ...(topic ? { message_thread_id: topic } : {}), action: "typing" });
      } catch (e) {
        if (!passes(e)) return;
        wait = Math.max(wait, e.retryMs || 0);
      }
      await this.nap(life, wait);
    }
  }
}

// What the bridge wants to know about an error: whether it's the message itself that Telegram won't have.
const turnedDown = (e) => (e.status === 400 || e.status === 413 ? fail(e.code, { never: true }) : e);

// ---- drawing. A message of Telegram's is a text, and a list that says which part of it looks how. Here it is made of pieces: text, lists of pieces,
// and { type, of }, pieces that look in some way.

const look = (type) => (...of) => ({ type, of });
const bold = look("bold"), italic = look("italic"), struck = look("strikethrough"), quote = look("blockquote"), code = look("code");
const pre = (text, language) => ({ type: "pre", ...(language ? { language } : {}), of: text });
const lines = (...all) => all.filter((p) => p !== false && p != null).flatMap((p, i) => (i ? ["\n", p] : [p]));

// Text that arrives as it is here. Telegram drops some characters without a word, or makes spaces of them. What can't be seen anyway may go: where it
// matters, the bridge has written it out. Three marks above and below letters are written out here: thirty at a time, or thousands would take seconds.
const MARKS = /[\u030a\u0333\u033f]/g;
const whole = (s) => String(s).toWellFormed().replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\u202a-\u202e\ufeff]/g, "").replace(/[\0-\x08\x0b-\x1f\x7f]/g, "\ufffd")
  .replace(/\P{M}?\p{M}{1,30}/gu, (m) => (m.search(MARKS) < 0 ? m : m.normalize("NFC").replace(MARKS, (c) => `⟦U+0${c.charCodeAt(0).toString(16).toUpperCase()}⟧`)));

// By itself, Telegram makes something to tap on out of names, tags, commands (a tap sends one), long numbers, and whatever looks like an address, which
// README.md does. But not in code. So that's what they are shown as, and all that a tap does then is to copy them.
const AT_ONCE = /((?<![\w./:$-])[/$]slash-rc(?: (?:confirm \d{6}|telegram(?: (?:off|pair|setup))?))?(?![\w-])|(?<![\p{L}\p{N}_.,+-])(?:\+\d(?:[ ()-]{0,2}\d){6,}|\d(?:[ -]*\d){12,})(?![\p{L}\p{N}_-]))/u; // that has spaces in it
const NO_ADDRESS = "[jt]sx?|[cm]js|json|ya?ml|toml|txt|s?css|html?|xml|svg|png|jpe?g|gif|pdf|log|lock|csv|go|rb|cpp|php|sql|vue|conf|env"; // no address ends like these files
const TAPPED = new RegExp([
  "(?<!\\w)@\\w\\w", "\\w@\\w", // a name, an email address
  "(?<![\\w/<>])/\\w{1,64}(?![\\w/<>])", // a command
  "(?<![\\p{L}\\p{N}_])#[\\p{L}\\p{N}_\\xb7\\u200c\\u0d80-\\u0dff]*\\p{L}", "\\$[A-Z]", "\\$1INCH", // tags
  ":/", `(?:[\\w~-]|[^\\0-\\xbf\\s])\\.(?!(?:${NO_ADDRESS})(?![\\p{L}\\p{N}]))\\p{L}[\\p{L}\\p{M}]`, "\\d\\.\\d+\\.\\d+\\.\\d", // addresses
  "\\+\\d{6}", "(?<![\\w+/-])[EUk0][\\w+/-]{47}(?![\\w+/-])", // phone numbers, and TON's addresses
].join("|"), "iu");
const LINK = /^https?:\/\/[\p{L}\p{N}.-]+\.[\p{L}\p{N}-]+(?::\d+)?(?:\/[^\s<>"«»[\]{}'`]*|[?#][^\s<>"«»[\]{}'`@]*)?$/iu;
const EDGES = /^([([{<"'“‘«„]*)(.*?)([)\]}>"'”’»“.,;:!?…]*)$/su, OPENS = { ")": "(", "]": "[", "}": "{", ">": "<" };
const many = (s, c) => s.split(c).length;

// How many of the closing brackets after a word are a part of it: f(x) is all one.
function closed(word, after) {
  const open = {};
  let n = 0;
  for (let c = after[0]; OPENS[c]; c = after[++n]) {
    open[c] ??= many(word, OPENS[c]) - many(word, c);
    if (open[c]-- <= 0) break;
  }
  return n;
}

// Where those are in a text: the first character of each, and the one after the last. links: real addresses may be tapped on, but not one that
// follows on something else without a space (glued: that is so where the text begins), because Telegram may see another beginning.
function tapped(text, links, glued) {
  const out = [];
  let at = 0;
  for (const [i, part] of text.split(AT_ONCE).entries()) {
    if (i % 2) out.push([at, at + part.length]);
    else {
      for (const { 0: w, index } of part.matchAll(/\S+/g)) {
        const [, open, word, close] = EDGES.exec(w), it = word + close.slice(0, closed(word, close));
        if (TAPPED.test(it) && !(links && (index || !(at || glued)) && LINK.test(it))) out.push([at + index + open.length, at + index + open.length + it.length]);
      }
    }
    at += part.length;
  }
  return out;
}

// Pieces as Telegram wants them. tab: what it shows for one, which would be a single space otherwise.
export function compose(piece, { links = true, tab = "    " } = {}) {
  const looks = [], inside = new Set();
  let text = "", from = 0;
  const add = (p) => {
    if (Array.isArray(p)) return p.forEach(add);
    if (p?.type) {
      const { type, of, ...more } = p, offset = text.length, again = inside.has(type);
      inside.add(type);
      add(of);
      if (again) return undefined;
      inside.delete(type);
      looks.push({ type, offset, length: text.length - offset, ...more });
    } else if (p !== false && p != null) text += whole(p).replaceAll("\t", tab);
    return undefined;
  };
  add(piece);
  const order = (a, b) => a.offset - b.offset || b.length - a.length, codes = looks.filter((e) => e.type === "code" || e.type === "pre");
  for (const { offset, length } of [...codes, ...looks.filter((e) => e.type === "text_link"), { offset: text.length, length: 0 }].sort(order)) {
    for (const [a, b] of tapped(text.slice(from, offset), links, from > 0 && /\S/.test(text[from - 1]))) codes.push({ type: "code", offset: from + a, length: b - a });
    from = offset + length;
  }
  codes.sort(order);
  // Around code there can be nothing but a quotation, and in it nothing. Anything else goes around it in parts.
  const rest = looks.filter((e) => e.type !== "code" && e.type !== "pre").flatMap((e) => {
    if (e.type === "blockquote") return [e];
    const end = e.offset + e.length, out = [];
    let start = e.offset;
    for (const c of codes) {
      if (c.offset >= end || c.offset + c.length <= start) continue;
      out.push({ ...e, offset: start, length: c.offset - start });
      start = c.offset + c.length;
    }
    return [...out, { ...e, offset: start, length: end - start }].filter((x) => x.length > 0);
  });
  return { text, entities: [...codes, ...rest].filter((e) => text.slice(e.offset, e.offset + e.length).trim()).sort(order) };
}

const MOST = { text: 4096, caption: 1024, looks: 100, buttons: 100 }; // in one message

// The looks of a text without those that it can do without, if there are too many: first bold and the like, then pieces of code that are close to each
// other on a line become one.
function fewer(text, looks) {
  if (looks.length <= MOST.looks) return looks;
  const out = looks.filter((e) => !["bold", "italic", "strikethrough"].includes(e.type));
  while (out.length > MOST.looks) {
    const gaps = out.slice(1).map((b, i) => {
      const a = out[i], gap = text.slice(a.offset + a.length, b.offset);
      return a.type === "code" && b.type === "code" && !gap.includes("\n") ? gap.length : Infinity;
    });
    const least = Math.min(...gaps), i = gaps.indexOf(least);
    if (least === Infinity) break;
    out.splice(i, 2, { ...out[i], length: out[i + 1].offset + out[i + 1].length - out[i].offset });
  }
  return out;
}

// How long the text will be that compose() makes of these.
const long = (p, tab) => (Array.isArray(p) ? p.reduce((n, x) => n + long(x, tab), 0) : p?.type ? long(p.of, tab) : p === false || p == null ? 0 : whole(p).replaceAll("\t", tab).length);

// A whole message of these pieces, or an error if Telegram wouldn't take it. It isn't to fetch any address that is in it.
function fit(pieces, { links, keyboard } = {}) {
  const tab = ["    ", " "].find((t) => long(pieces, t) <= MOST.text);
  if (!tab) throw fail("TOO_BIG", { never: true }); // before the work, which can take seconds for a long one: at a hub everybody would wait
  const { text, entities: all } = compose(pieces, { links, tab }), entities = fewer(text, all);
  if (!text.trim()) throw fail("EMPTY", { never: true });
  if (entities.length > MOST.looks || keyboard?.flat().length > MOST.buttons) throw fail("TOO_BIG", { never: true });
  return { text, entities, link_preview_options: { is_disabled: true }, ...(keyboard?.length ? { reply_markup: { inline_keyboard: keyboard } } : {}) };
}

// ---- pictures, films and files

// What Telegram shows as a photo: 10 MB at most, and no more than 10,000 pixels both ways together. A picture that moves is an animation there.
const PHOTO = { types: ["image/jpeg", "image/png", "image/webp", "image/gif"], bytes: 10e6, px: 5000 };

// What Telegram calls it, and what it's to know about it.
function thing({ as, type, w, h }) {
  if (as === "film") return { type: "video", supports_streaming: true, ...(w && h ? { width: w, height: h } : {}) };
  if (as === "file") return { type: "document", disable_content_type_detection: true }; // or it would make a sticker of a picture, and music of a sound
  return { type: type === "image/gif" ? "animation" : "photo" };
}

// The words that go with them.
function caption({ from, text, title }, flat) {
  const top = flat && title ? [bold(cut(title, 128)), text && "\n"] : [], put = (s) => [top, from === "step" ? code(s) : s], tab = ["    ", " "].find((t) => long(put(text), t) <= MOST.caption);
  const { text: words, entities } = compose(put(tab ? text : cut(whole(text).replaceAll("\t", " "), MOST.caption - long(top))), { tab: tab || " " });
  return words.trim() ? { caption: words, caption_entities: fewer(words, entities).slice(0, MOST.looks) } : {};
}

const button = (text, value, style) => ({ text: whole(text).replace(/\s+/g, " "), callback_data: value, ...(style ? { style } : {}) });
const given = (b) => button(b.label, b.value, b.style);
const rows = (all, wide) => Array.from({ length: Math.ceil(all.length / wide) }, (_, i) => all.slice(i * wide, (i + 1) * wide));
// What somebody is asked to allow, letter for letter: Telegram makes nothing of what is in code, and shows all of it.
const exact = (text) => (text.includes("\n") ? pre(text) : code(text));
// Where it comes from: "Bash in atlas, /work/atlas".
const placed = ({ place, by }) => [place.map((p) => (p.strong ? bold(p.text) : p.text)), by];
// Whoever reads it sees the time that it is where they are. An app that can't do that shows this computer's.
const until = (t) => !!t && [" Open here until ", { type: "date_time", unix_time: Math.floor(t / 1000), date_time_format: "t", of: clock(t) }, "."];
const foot = (c) => [under(c).join(" "), until(c.until)];
const FITS = 28; // characters on a button as wide as the screen of a phone

// Each returns the pieces and, where there can be any, the rows of buttons.
const DRAW = {
  session: (c, { flat }) => [lines(
    bold(c.title || c.tool), [c.tool, c.folder && [" in ", code(c.folder)]], [bold(c.state), c.over && `: ${c.over}.`], "",
    c.over ? (flat ? "Replies to its messages go nowhere now." : "What you write here goes nowhere now. /delete removes this thread: at once if another session is still shared, otherwise when you next share one.")
      : flat ? "What you write here goes to the session. If several are here, reply to one of its messages." : "What you write in this thread goes to the session."),
  c.state === "Working" ? [[button("Stop", STOP)]] : []],

  ask(c) {
    const [one, two, ...rest] = c.buttons, pair = [one, two].every((b) => b && [...b.label].length <= FITS / 2);
    return [lines(
      bold(c.title), ...c.flags.map((f) => bold(f)),
      ...c.blocks.flatMap((b) => [!c.bare && bold(`${b.sign ? `${b.sign} ` : ""}${b.label}${b.text ? "" : " (empty)"}`), !!b.text && pre(b.text)]),
      ...c.more.map((m) => [m.label, !m.text ? " (empty)" : m.text.includes("\n") ? ":\n" : ": ", !!m.text && (m.words ? m.text : exact(m.text))]),
      ...placed(c),
      !!c.rule && ["\n“Allow for this session” also allows, until the session ends:\n", pre(c.rule)],
      "", foot(c),
    ), [...(pair ? [[one, two]] : [[one], two ? [two] : []]), ...rest.map((b) => [b])].map((r) => r.map(given))];
  },

  question(c, { form }) {
    if (!c.quick) return drawForm(c, form || new Form(c, ""));
    const [q] = c.questions, { list, long } = options(q);
    const all = q.options.map((o, i) => button(long ? String(i + 1) : o.label, o.value));
    return [lines(...intro(c), ...asks(q), ...(list.length ? ["", ...list] : []), "", !!q.typed && ownWords(c, q), foot(c)), [...rows(all, long ? 5 : 1), ...c.buttons.map((b) => [given(b)])]];
  },

  done: (c, { question }) => [lines(bold(c.title), !!c.what && (question ? c.what : code(c.what)), bold(c.how)), []],

  page: (c, { flat }) => [lines(flat && !!c.title && bold(c.title), [bold(`${c.what}: `), linkOf(new URL(c.url), c.name)])],
};

const TEXT = {
  tool: (text) => joined(written(markdown.lexer(whole(text)))),
  step: (text) => code(text),
  note: (text) => text,
  computer: (text) => [bold("Typed at the computer"), "\n", quote(text)],
  phone: (text) => [bold("Sent from elsewhere"), "\n", quote(text)],
};

const intro = (c) => [bold(c.title), ...placed(c), ""];
const asks = (q) => [!!q.header && bold(q.header), q.text];

// What is said about each option, or all of them with numbers if a button is too short for one of their labels, or two have the same.
function options(q) {
  const long = q.options.some((o) => [...o.label].length > FITS) || new Set(q.options.map((o) => o.label)).size < q.options.length;
  return { long, list: q.options.map((o, i) => (long || o.about) && [long && `${i + 1}. `, bold(o.label), !!o.about && `: ${o.about}`]).filter(Boolean) };
}

// One question of several, or all of the answers once each has one.
function drawForm(c, { at, picked, own, choices, tag }) {
  const n = c.questions.length, q = c.questions[at], go = (label, to) => button(label, `${c.id}:go:${to}:${tag}`);
  const send = c.buttons.filter((b) => b.value.endsWith(":send")).map((b) => button(b.label, `${b.value}:${tag}`, b.style)), leave = c.buttons.filter((b) => !b.value.endsWith(":send")).map(given);
  if (!q) {
    const missing = choices.findIndex((x) => !x.picked.length && !x.other), said = (x, i) => [...x.picked.map((j) => c.questions[i].options[j].label), x.other && `“${cut(x.other, 300)}”`].filter(Boolean).join(", ");
    const answers = c.questions.flatMap((x, i) => [[x.header && `${x.header}: `, x.text], bold(said(choices[i], i) || "No answer yet"), ""]);
    return [lines(...intro(c), ...answers, missing < 0 && "Nothing is sent before you press the button.", foot(c)), [missing < 0 ? send : [go(`Answer question ${missing + 1}`, missing)], missing === n - 1 ? [] : [go("Back", n - 1)], leave]];
  }
  const { list, long } = options(q), [no, yes] = q.several ? ["☐", "☑"] : ["○", "●"];
  const all = q.options.map((o, j) => button(`${picked[at].has(j) ? yes : no} ${long ? j + 1 : o.label}`, `${o.value}:${tag}`));
  const mine = own[at] ? [[button(`${yes} ${cut(`“${own[at].replace(/\s+/g, " ")}”`, FITS)}`, `${c.id}:drop:${at}:${tag}`)]] : [];
  const how = !!q.typed && (n > 1 ? ownWords(c, q) : `${c.reply ? "If you reply to this message, your words are" : "What you write here is"} sent at once, along with what you chose.`);
  return [
    lines(...intro(c), n > 1 && italic(`Question ${at + 1} of ${n}`), ...asks(q), ...(list.length ? ["", ...list] : []), "", q.several && "Choose any that apply.", how, foot(c)),
    [...rows(all, long ? 5 : 1), ...mine, n > 1 ? [...(at ? [go("Back", at - 1)] : []), go("Next", at + 1)] : send, leave],
  ];
}

// Which session `n` messages are for.
function whichOne(sessions, n, flat) {
  const { list, long } = options({ options: sessions.map((s) => ({ label: s.title })) });
  return fit(lines(
    bold(n > 1 ? `Which session are these ${n} messages for?` : "Which session is that for?"), ...(long ? ["", ...list.map((l, i) => [l, sessions[i].folder && [" in ", code(tail(sessions[i].folder, 40))]]), ""] : []),
    `${flat ? "A reply to one of a session's messages" : "What you write in a session's thread"} goes straight there.`),
  { links: false, keyboard: rows(sessions.map((s, i) => button(long ? String(i + 1) : s.title, s.value)), long ? 5 : 1) });
}

// A card of the bridge's as a message. flat: there are no threads, so it has to say which session it's about. form: how far its questions have come.
// question: what is over was one.
export function draw(card, { flat = false, form = null, question = false } = {}) {
  if (card.kind !== "text") {
    const [pieces, keyboard] = DRAW[card.kind](card, { flat, form, question });
    return fit(pieces, { links: false, keyboard: keyboard?.filter((r) => r.length) });
  }
  const top = flat && card.title ? [bold(card.title), "\n"] : [];
  try {
    if (card.from === "tool" && isDeep(card.text)) throw new Error("deep");
    return fit([top, TEXT[card.from](card.text)]);
  } catch {
    return fit([top, pre(card.text)]); // as it was written
  }
}

// ---- the tool's Markdown

const markdown = new Marked({ gfm: true, breaks: false, tokenizer });
const ENTITY = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: "\u00a0" };
const decode = (s) => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (all, n, x, name) => {
  const cp = n ? Number(n) : parseInt(x, 16);
  return name ? (ENTITY[name.toLowerCase()] ?? all) : cp > 31 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : all;
});

// An address on the web, or null. Telegram asks before it opens one that a text doesn't show, but not if it's one of its own: those can do things
// in the app, so they are written out.
const OWN = /(?:^|\.)(?:t\.me|telegram\.(?:me|dog|org)|telegra\.ph|graph\.org|telesco\.pe|fragment\.com|tg\.dev)$/i;
function linkTo(href) {
  try {
    const url = new URL(decode(String(href ?? "").trim()));
    return /^https?:$/.test(url.protocol) && /\w\.\w/.test(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

const linkOf = (to, says) => (OWN.test(to.hostname) ? `${says} (${to.href})` : { type: "text_link", url: to.href, of: says });

const plain = (tokens = []) => tokens.map((t) => (t.type === "br" ? " " : t.tokens ? plain(t.tokens) : t.type === "text" ? decode(t.text) : t.text ?? "")).join("").replace(/\s+/g, " ").trim();
const inline = (tokens = []) => tokens.map((t) => {
  switch (t.type) {
    case "strong": return bold(inline(t.tokens));
    case "em": return italic(inline(t.tokens));
    case "del": return struck(inline(t.tokens));
    case "codespan": return code(t.text);
    case "br": return "\n";
    case "checkbox": return t.checked ? "☑ " : "☐ ";
    case "link": case "image": {
      const to = linkTo(t.href), says = (t.type === "link" ? plain(t.tokens) : decode(t.text || "picture")) || to?.href || "";
      if (!to) return t.type === "link" ? inline(t.tokens) : says;
      if (bare(says) === bare(to.href)) return says; // Telegram makes a link of that by itself
      return linkOf(to, says);
    }
    case "text": case "paragraph": return t.tokens ? inline(t.tokens) : decode(t.text).replace(/ *\n */g, " ");
    default: return t.text ?? t.raw ?? ""; // an escaped character, or HTML, which is shown as the text it is
  }
});
const wide = (s) => [...s].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60]|\p{Emoji_Presentation}/u.test(c) ? 2 : 1), 0);

// A text is a list of blocks: { of, gap, solid }. gap: there's an empty line before it. solid: Telegram sets it apart by itself.
const joined = (all) => all.flatMap((b, i) => (i ? [b.gap && !b.solid && !all[i - 1].solid && !all[i - 1].title ? "\n\n" : "\n", b.of] : [b.of]));

const list = (t) => t.items.flatMap((item, n) => {
  const mark = t.ordered ? `${Number(t.start || 1) + n}. ` : "• ", all = written(item.tokens);
  if (!all.length || all[0].solid) all.unshift({ of: "" });
  return all.map((b, i) => ({ ...b, gap: !n && !i, of: b.solid ? b.of : [i ? "    " : mark, b.of] }));
});

// In fixed-width letters, if it's narrow enough for a phone. Otherwise a line for each cell, with the name of its column.
function table(t) {
  const all = [t.header, ...t.rows].map((r) => r.map((c) => plain(c.tokens))), widths = t.header.map((_, i) => Math.max(1, ...all.map((r) => wide(r[i] ?? ""))));
  if (widths.reduce((n, w) => n + w + 2, -2) <= 36) {
    const pad = (s, i) => { const room = " ".repeat(widths[i] - wide(s)); return t.align[i] === "right" ? room + s : s + room; };
    const line = (r) => r.map(pad).join("  ").trimEnd();
    return [{ solid: true, of: pre([line(all[0]), widths.map((w) => "─".repeat(w)).join("  "), ...all.slice(1).map(line)].join("\n")) }];
  }
  return t.rows.map((r) => ({ gap: true, of: lines(...r.map((c, i) => (i ? [!!plain(t.header[i].tokens) && [inline(t.header[i].tokens), ": "], inline(c.tokens)] : bold(inline(c.tokens))))) }));
}

function written(tokens) {
  const out = [];
  let box = "";
  for (const t of tokens) {
    if (t.type === "code") out.push({ solid: true, of: pre(t.text.replace(/\n$/, ""), /^[\w#+.-]{1,20}/.exec(t.lang || "")?.[0]) });
    else if (t.type === "heading") out.push({ gap: true, title: true, of: bold(inline(t.tokens)) });
    else if (t.type === "hr") out.push({ gap: true, of: "———" });
    else if (t.type === "list") out.push(...list(t));
    else if (t.type === "table") out.push(...table(t));
    else if (t.type === "blockquote") out.push({ solid: true, of: quote(joined(written(t.tokens))) });
    else if (t.type === "html") out.push({ gap: true, of: t.text.trim() });
    else if (t.type === "checkbox") box = inline([t]);
    else if (t.type !== "space" && t.type !== "def") {
      out.push({ gap: true, of: [box, inline([t])] });
      box = "";
    }
  }
  return out;
}

// ---- setting it up

// Threads or not, and nothing that this bot has no use for: it can't be added to groups, used from other chats, or connected to anybody's account.
const SETTINGS = {
  has_topics_enabled: true, allows_users_to_create_topics: false, can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, supports_guest_queries: false,
  supports_join_request_queries: false, can_connect_to_business: false, can_manage_bots: false, can_communicate_with_bots: false, callback_query_mode: "default",
};
const DESCRIPTION = "Your coding sessions: what was said, the answers, and permission prompts with buttons. It runs on a computer of yours. This bot only talks to the person it belongs to.";
const PICTURE = new URL("telegram.jpg", import.meta.url);

export const setup = {
  steps: () => [
    "You make a bot of your own in Telegram. It's free, takes a minute or two, and all you need is a Telegram account.",
    "",
    "1. Open a chat with @BotFather, Telegram's own bot for making bots, and press Start:",
    "   https://t.me/BotFather",
    "",
    "2. Send it: /newbot",
    "   It asks what the bot is to be called. slash-rc is fine.",
    "   Then it asks for a username. Anybody can find a bot by that, so it's better if it doesn't say whose it is. Take this one:",
    `   slash_rc_${[...crypto.randomBytes(8)].map((n) => "abcdefghijkmnpqrstuvwxyz23456789"[n % 32]).join("")}_bot`,
    "",
    "3. It answers with a token, such as 123456789:AbC… Copy that, and keep it to yourself: whoever has it can write to you as the",
    "   bot, and read what you write to it.",
    "",
    "Each computer needs a bot of its own. Everything else about the bot is set from here.",
    "",
    "Then say whether your phone is an Android phone. With Telegram for Android, a new message in a chat with threads makes no sound",
    "as long as an older one there is unread (December 2026), and you'd miss permission prompts. So on Android, all of your sessions",
    "are in one chat. Anywhere else, each has a thread of its own.",
  ],

  fields: [
    { key: "token", label: "The bot's token", secret: true, looks: /^\d{5,20}:[A-Za-z0-9_-]{30,100}$/, wrong: "That isn't a bot's token. It's a number, a colon and some 35 letters and digits, in what @BotFather wrote last." },
    { key: "android", label: "Is your phone an Android phone? (yes or no)", looks: /^(?:y|yes|n|no)$/i, wrong: "Type yes or no." },
  ],

  // What follows `say` is for tests.
  async check({ token, android }, { say = () => {}, ...how } = {}) {
    const telegram = new Telegram(token, how), threads = !/^y/i.test(android), settings = { ...SETTINGS, has_topics_enabled: threads };
    const ask = async (method, args) => {
      try {
        return (await telegram.call(method, args)).result;
      } catch (e) {
        if (e.network) throw new Error("Telegram can't be reached from this computer. Check its internet connection: some networks don't let Telegram through.");
        if (e.status === 401 || e.status === 404) throw new Error("Telegram doesn't know this token. Copy it again: send @BotFather /token and choose the bot.");
        throw new Error(e.retryMs ? `Telegram asks to wait ${Math.ceil(e.retryMs / 1000)} seconds. Try again then.` : `Telegram didn't take that (${e.code}). Try again in a minute.`);
      }
    };
    const known = await ask("getMe");
    if ((await ask("getWebhookInfo")).url) throw new Error("Another program uses this bot already. Make a new one for this computer: send @BotFather /newbot.");
    // If there's something here that Telegram doesn't let this bot have, it goes without.
    const nicely = (method, args) => telegram.call(method, args).then(({ result }) => result, () => null);
    if (!(await nicely("setMySettings", settings))) for (const [k, v] of Object.entries(settings).slice(0, 3)) await nicely("setMySettings", { [k]: v });
    await nicely("setMyCommands", { commands: [{ command: "stop", description: "Stop what a session is doing" }, ...(threads ? [{ command: "delete", description: "Delete this thread, once its session isn't shared any more" }] : [])] });
    await nicely("setMyDescription", { description: DESCRIPTION });
    await nicely("setMyShortDescription", { short_description: "This bot only talks to the person it belongs to." });
    if ((await nicely("getUserProfilePhotos", { user_id: known.id, limit: 1 }))?.total_count === 0) {
      const form = new FormData();
      form.set("photo", JSON.stringify({ type: "static", photo: "attach://picture" }));
      form.set("picture", new Blob([await fs.readFile(PICTURE)], { type: "image/jpeg" }), "slash-rc.jpg");
      await nicely("setMyProfilePhoto", form);
    }
    // Telegram can take a moment to say what was just changed.
    let now = null;
    for (let n = 0; n < 5 && now?.has_topics_enabled !== threads; n++) {
      if (n) await new Promise((resolve) => { setTimeout(resolve, telegram.ms.again); });
      now = await nicely("getMe");
    }
    if (now && now.has_topics_enabled !== threads) {
      say(`Telegram didn't switch threads ${threads ? "on" : "off"} for this bot, so ${threads ? "all of your sessions will be in one chat" : "each session will have a thread"}. To change that, open`);
      say(`@BotFather's app (https://t.me/botfather?startapp), choose the bot, and switch Threaded Mode ${threads ? "on" : "off"} in its settings.`);
    }
    return { team: TEAM, bot: String(known.id), token, name: known.first_name, username: known.username };
  },

  // A bot can't keep words out of a notification. The names are those in Telegram's apps (Android 13.4.6, iPhone 13.5).
  after: ({ android }) => [
    "On a locked phone, a notification can show how a message begins, commands in prompts included. To switch that off for this chat:",
    /^y/i.test(android) ? "choose the three dots at its top, then Mute, Customize, and switch Message Preview off." : "on an iPhone, tap the bot's name at its top, then Mute, Customize, and under Message Preview choose Always Off.",
  ],
};
