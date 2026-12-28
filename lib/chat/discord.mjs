// Discord, as a place to follow a session from. A private chat has no threads there, so this uses a server of the person's own: each
// session is a private thread in one of its channels, with only that person and the bot in it. What people do comes over the gateway, a
// WebSocket that this computer opens, so nothing has to be reachable from outside. What the bot says goes out as ordinary HTTPS requests.
//
// Everything about Discord in here is from docs.discord.com/developers as it was in December 2026: the connection from events/gateway,
// messages from resources/message and components/reference, presses from interactions/receiving-and-responding, threads from
// topics/threads and resources/channel, rights from topics/permissions, limits from topics/rate-limits. How text is read is from Discord's
// help pages about Markdown, and stricter where those say nothing.
import crypto from "node:crypto";
import fs from "node:fs";
import { tokenizer } from "../../web/markdown.js";
import { isDeep } from "../../web/plain.js";
import { Marked } from "../../web/vendor/marked.js";
import { WebSocket } from "../vendor/ws.mjs";
import { STATES } from "../../web/words.js";
import { ownWords, spaced, under } from "./cards.mjs";
import { formOf, timeFor } from "./upload.mjs";
import { clock, setUpAgain, tryAgain } from "./words.mjs";

const { version } = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const AGENT = `DiscordBot (https://github.com/30h3/slash-rc, ${version})`; // Discord turns away whoever doesn't say it like this

export const DISCORD = {
  api: "https://discord.com/api/v10",
  // Who may see the bot's token. Discord says itself where to connect, and where to come back to, so that is looked at first.
  serves: ({ protocol, hostname }) => protocol === "wss:" && /^([a-z\d-]+\.)+discord\.gg$/.test(hostname),
};
const PORTAL = "https://discord.com/developers/applications";
const INTENTS = 1 << 0 | 1 << 9 | 1 << 15; // servers and their threads, messages in them, and what is written in those
const MOST_IN = 16 * 1024 * 1024;

const MS = {
  call: 20e3, // for an answer to a request
  hello: 20e3, // for the gateway to say that the bot is in
  again: 1e3, most: 120e3, // before the next connection: at first, and at most
  steady: 60e3, // a connection that lasted this long was a good one, and the pauses begin anew
  apart: 5.5e3, // from one new session to the next. Discord takes one in five seconds, by when it hears of them
  brief: 3e3, // a break that is over by then isn't worth a word
  tick: 5e3, slept: 20e3,
  patience: 15e3, // how long a request waits for its turn, before the bridge is told to come back later
  head: 2e3, old: 60e3, later: 300e3, // between two changes of a first message, of an old one, and after Discord wouldn't take one
  soon: 2e3, status: 5e3, // before the line that says what the session is doing, and between two changes of it
  other: 1e3, // how long an answer to /pair waits, because another computer with this bot may have the number
  poll: 3e3, wait: 900e3, // during setup: how often to look whether somebody has done what was missing, and for how long
};

const list = (v) => (Array.isArray(v) ? v : []);
const cut = (text, most) => (text.length > most ? `${text.slice(0, most - 1).replace(/[\ud800-\udbff]$/, "")}…` : text);
// A thread is "<person>/<thread>/<its first message>". Discord's own ids are numbers.
const place = (ref) => { const [user, id, head] = String(ref).split("/"); return { user, id, head }; };

// ---- requests

// `code` ends up in the log: a number of Discord's, or a word of this file's. What Discord writes beside it can quote what was sent.
const failure = (code, more) => Object.assign(new Error(code), { code, ...more });
// The bot can't be used as it is, and trying again is no use. The text says what to do.
const refusal = (text) => Object.assign(new Error(text), { code: "refused", refused: true });

// From one start() to the next stop(), or one setup: what waits in it, and what is on its way.
class Life {
  constructor() {
    Object.assign(this, { over: false, abort: new AbortController(), naps: new Set() });
  }

  // Until the time is up, the computer wakes up, or it's over. `hold.wake` ends it as well.
  pause(ms, hold = {}) {
    return new Promise((resolve) => {
      const end = () => { clearTimeout(timer); this.naps.delete(end); hold.wake = null; resolve(); };
      const timer = setTimeout(end, Math.min(ms, 2 ** 31 - 1));
      this.naps.add(end);
      hold.wake = end;
      if (this.over) end();
    });
  }

  wake() {
    for (const end of [...this.naps]) end();
  }

  end() {
    this.over = true;
    this.abort.abort();
    this.wake();
  }
}

export class Rest {
  constructor({ token, to = DISCORD, ms = MS }) {
    Object.assign(this, { token, to, ms, life: null, skew: 0, rooms: new Map(), shut: 0 });
  }

  // One request, once it's its turn. Only one that was turned away for coming too soon is sent again. signed: false for those where the
  // address itself says who is asking, and which share no limit with the others. most: how long it may take. signal: ends it.
  async call(method, path, body, { signed = true, patience = this.ms.patience, most, signal } = {}) {
    const { life } = this, end = performance.now() + patience;
    // Requests of a kind share a limit: the same method and path, for the same channel or server.
    const kind = `${method} ${path.replace(/\?.*/, "").replace(/^(\/\w+\/\d+\/.*?)\d+/, "$1*")}`;
    const room = (signed && this.rooms.get(kind)) || { most: Infinity, left: Infinity, until: 0, under: 0 };
    if (signed) this.rooms.set(kind, room);
    for (;;) {
      if (!life || life.over) throw failure("stopped");
      const now = performance.now();
      if (now >= room.until) room.left = room.most - room.under;
      const rest = Math.max(signed ? this.shut - now : 0, room.left > 0 ? 0 : room.until - now);
      if (rest > 0) {
        if (now + rest > end) throw failure("busy", { status: 429, retryMs: Math.ceil(rest) });
        await life.pause(rest);
        continue;
      }
      room.left--;
      room.under++;
      const r = await this.fetch(method, path, body, { signed, life, most, signal }).finally(() => { room.under--; });
      const header = (name) => (r.headers.has(name) ? Number(r.headers.get(name)) : NaN), after = header("x-ratelimit-reset-after") * 1000;
      if (after >= 0) Object.assign(room, { most: header("x-ratelimit-limit") || room.most, left: header("x-ratelimit-remaining") - room.under, until: performance.now() + after });
      if (r.status < 300) return r.body;
      const json = Number.isInteger(r.body?.code) ? r.body.code : 0, code = json ? String(json) : `http-${r.status}`;
      if (r.status !== 429) throw failure(code, { status: r.status, json, unsure: r.status >= 500 });
      const told = (Number(r.body?.retry_after) || header("retry-after")) * 1000;
      if (!(told >= 0)) throw failure(code, { status: 429, json });
      if (r.body?.global || r.headers.has("x-ratelimit-global")) this.shut = performance.now() + told;
      else Object.assign(room, { left: 0, until: performance.now() + told });
      if (performance.now() + told > end) throw failure(code, { status: 429, json, retryMs: Math.ceil(told) });
    }
  }

  async fetch(method, path, body, { signed, life, most = this.ms.call, signal }) {
    const c = new AbortController(), end = () => c.abort(), timer = setTimeout(end, most), sent = Date.now(), form = body instanceof FormData, ends = [life.abort.signal, signal].filter(Boolean);
    for (const s of ends) s.addEventListener("abort", end, { once: true });
    if (ends.some((s) => s.aborted)) end();
    try {
      const headers = { "user-agent": AGENT, ...(signed ? { authorization: `Bot ${this.token}` } : {}), ...(body && !form ? { "content-type": "application/json" } : {}) };
      const r = await fetch(this.to.api + path, { method, headers, body: body && !form ? JSON.stringify(body) : body, redirect: "error", signal: c.signal }), text = await r.text();
      // Every answer says what time it is at Discord's, in whole seconds, and this computer's clock can be wrong. A file's can come minutes later.
      const date = Date.parse(r.headers.get("date"));
      if (date && !form) this.skew = date + 500 - (sent + Date.now()) / 2;
      let json = null;
      try { json = JSON.parse(text); } catch { /* nothing, or a page of somebody's in between */ }
      return { status: r.status, headers: r.headers, body: json };
    } catch {
      throw failure(life.over ? "stopped" : "unreachable", { unsure: true });
    } finally {
      clearTimeout(timer);
      for (const s of ends) s.removeEventListener("abort", end);
    }
  }
}

// ---- the server: which channel to use, and who can read what is in its threads

const NEEDS = [["View Channel", 1n << 10n], ["Read Message History", 1n << 16n], ["Create Private Threads", 1n << 36n], ["Send Messages in Threads", 1n << 38n]];
const NEEDED = NEEDS.reduce((all, [, bit]) => all | bit, 0n);
const ATTACH = 1n << 15n; // Attach Files, for what a tool sends. Without it there's a line instead
const ADMIN = 1n << 3n, MANAGE = 1n << 34n; // Administrator, and Manage Threads: whoever has one of them can read every private thread
export const invitation = (app) => `https://discord.com/oauth2/authorize?client_id=${app}&scope=bot&permissions=${NEEDED | ATTACH}`;

// What somebody may do in a channel: what everybody may, and what their roles add, as the channel changes it for everybody, then for
// those roles, then for them alone.
function rights(guild, { roles, id }, channel) {
  const has = new Map(guild.roles.map((r) => [r.id, BigInt(r.permissions)])), special = new Map(list(channel.permission_overwrites).map((o) => [o.id, o]));
  let may = [guild.id, ...roles].reduce((all, r) => all | (has.get(r) || 0n), 0n);
  if (may & ADMIN) return ~0n;
  for (const group of [[guild.id], roles, [id]]) {
    const found = group.map((x) => special.get(x)).filter(Boolean);
    for (const o of found) may &= ~BigInt(o.deny);
    for (const o of found) may |= BigInt(o.allow);
  }
  return may;
}

// Best is a channel called slash-rc, then the one that was used before, then the one where the server greets people.
async function survey(rest, { team, bot, channel: had = "", hub = false }) {
  const get = (path) => rest.call("GET", `/guilds/${team}${path}`);
  const [guild, me, channels, counts] = await Promise.all([get("?with_counts=true"), get(`/members/${bot}`), get("/channels"), get("/roles/member-counts").catch(() => null)]);
  const rank = (c) => (c.name === "slash-rc" ? 0 : c.nsfw ? 4 : c.id === had ? 1 : c.id === guild.system_channel_id ? 2 : 3);
  const lacks = (c) => { const may = rights(guild, { roles: me.roles, id: bot }, c); return NEEDS.filter(([, bit]) => !(may & bit)).map(([name]) => name); };
  const all = list(channels).filter((c) => c.type === 0).sort((a, b) => rank(a) - rank(b) || a.position - b.position), best = all.find((c) => !lacks(c).length);
  if (!best) {
    if (hub) throw refusal(`The bot finds no text channel where it may do what it has to. In its server, make one called slash-rc, open the settings of that, then Permissions, and allow the bot's role: ${NEEDS.map(([name]) => name).join(", ")}.`);
    const c = all.find((x) => !lacks(x).includes("View Channel"));
    throw refusal(c
      ? `The bot may not do what it has to in “${guild.name}”. There, open the settings of #${c.name}, then Permissions, and allow the bot's role: ${lacks(c).join(", ")}.`
      : `The bot can't see any text channel in “${guild.name}”. There, make a text channel called slash-rc, or let the bot into one: its settings, then Permissions.`);
  }
  const strong = (r) => BigInt(r.permissions) & (ADMIN | MANAGE) || list(best.permission_overwrites).some((o) => o.id === r.id && BigInt(o.allow) & MANAGE);
  const members = guild.approximate_member_count || 0, roles = guild.roles.filter((r) => r.tags?.bot_id !== bot && strong(r)), others = Math.max(0, members - 2);
  const alone = list(best.permission_overwrites).filter((o) => o.type === 1 && o.id !== bot && o.id !== guild.owner_id && BigInt(o.allow) & MANAGE).length;
  // How many can read every thread, at most: somebody can have two such roles, and be the person themselves.
  const readers = roles.some((r) => r.id === guild.id) ? others : counts && Math.min(others, roles.reduce((n, r) => n + (counts[r.id] || 0), alone));
  const files = rights(guild, { roles: me.roles, id: bot }, best) & ATTACH;
  return { server: guild.name, owner: guild.owner_id, channel: best.id, title: best.name, members, readers, ...(files ? {} : { noFiles: true }) };
}

// Who else is there, as far as Discord says it without a list of its members, which a bot has to have a special right for.
function company({ members, readers }) {
  if (!members) return "";
  const others = members - 2;
  if (others <= 0) return "nobody else in it";
  return `${others} other${others === 1 ? "" : "s"} in it, ${readers === null ? "some of whom may be able to read every thread" : readers ? `up to ${readers} of whom can read every thread` : "who can't read the threads"}`;
}

// ---- the gateway

// One connection, with its heartbeat. `hear` gets what is said on it, until it's closed.
class Line {
  constructor(url, { ms, hear }) {
    Object.assign(this, { over: false, up: 0, since: 0, alive: true, rest: null, beat: null });
    this.closed = new Promise((r) => { this.gone = r; });
    this.ws = new WebSocket(`${url.replace(/\/?(\?.*)?$/, "")}/?v=10&encoding=json`, { perMessageDeflate: false, maxPayload: MOST_IN, handshakeTimeout: ms.call, closeTimeout: 2000 });
    this.ws.on("message", (data) => { if (!this.over) hear(data); });
    this.ws.on("error", () => {}); // "close" comes after it
    this.ws.on("close", (code) => this.finish(code));
    this.late = setTimeout(() => this.end(), ms.hello);
  }

  say(op, d) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ op, d }));
  }

  // The first beat comes at any time within the first interval, so that not everybody's come together.
  greet(interval, seq) {
    const beat = () => {
      if (!this.alive) return this.end(); // nobody is there any more, though it looks open
      this.alive = false;
      this.say(1, seq());
      this.beat = setTimeout(beat, interval);
      return undefined;
    };
    clearTimeout(this.beat);
    this.beat = setTimeout(beat, interval * Math.random());
  }

  works() {
    clearTimeout(this.late);
    this.up ||= performance.now();
  }

  finish(code) {
    this.over = true;
    clearTimeout(this.beat);
    clearTimeout(this.late);
    this.gone(code);
  }

  // With 1000 Discord forgets the session, and the bot is offline at once. With any other code it can be resumed for a few minutes.
  end(code = 4000) {
    if (this.over) return;
    this.finish(0);
    if (this.ws.readyState === 1) this.ws.close(code);
    else this.ws.terminate();
  }
}

const TOKEN = (hub) => `Discord doesn't accept the bot's token any more: it was replaced, or the bot was deleted. Make a new one at ${PORTAL} (your application, Bot, Reset Token). Then ${setUpAgain("discord", hub)}.`;
const SWITCH = (hub, app) => `Discord doesn't let the bot read what you write. At ${PORTAL}/${app}/bot switch on “Message Content Intent” and save it. ${tryAgain(hub)}`;
const REMOVED = (hub, app) => `The bot isn't in your Discord server any more. This link brings it back: ${invitation(app)} ${tryAgain(hub)} If that server is gone, ${setUpAgain("discord", hub)}.`;
const CROWDED = (hub) => `Discord says that this bot is in too many servers. Make one of your own for slash-rc: ${setUpAgain("discord", hub)}.`;
const CHANGED = () => "Discord has changed how bots connect, and this version of slash-rc doesn't know the new way. Update slash-rc, or use the phone app until there is an update.";
const NO_THREADS = (hub) => `Discord doesn't let your server have private threads. Make another one, invite the bot there, and ${setUpAgain("discord", hub)}.`;
// The codes after which Discord doesn't want to see the bot again.
const FINAL = { 4004: TOKEN, 4010: CROWDED, 4011: CROWDED, 4012: CHANGED, 4013: CHANGED, 4014: SWITCH };

// ---- how things look. Discord reads Markdown wherever a text goes, and names, links, emoji and times in it. What somebody is asked to
// allow has to come out as it is.

const MOST = { words: 2000, all: 4000, rows: 5, components: 40 }; // characters in an ordinary message, and in one of components; rows of buttons; components
const HARD = "\u00a0", GAP = "\u200b"; // a space that stays, and a place between two marks that nobody sees
const whole = (text) => String(text ?? "").toWellFormed().replace(/\r\n?/g, "\n").replace(/[\0-\x08\x0b-\x1f\x7f]/g, "\ufffd");
// With a backslash before it, no sign means anything. A notification shows the backslashes too, so there are none before a colon and a
// space, or a # and a number, which mean nothing as they are.
const bare = (line) => line.replace(/[\\`*_~|<>@[\]]|#(?!\d)|:(?!\s)/g, "\\$&").replace(/^(\s*)([-+])/, "$1\\$2").replace(/^(\s*\d+)([.)])/, "$1\\$2");
// Text as it is, with all of its spaces.
export const plain = (text) => whole(text).split("\n").map((line) => bare(spaced(line))).join("\n");
// Lines in small print, and lines that somebody else said. Both start anew on each line.
const small = (words) => words.split("\n").map((line) => `-# ${line || HARD}`).join("\n");
const quote = (words) => words.split("\n").map((line) => `> ${line || HARD}`).join("\n");

// A box with a command or a file in it. In a block of code nothing means anything, but three backticks end it. So what has those is
// written as text, within a quote. Empty lines at the ends would be dropped, so they get something in them.
const FENCE = "```";
export function boxed(text, lang = "") {
  const lines = whole(text).split("\n");
  if (!lines.join("").trim()) return "*empty*";
  if (text.includes(FENCE)) return quote(plain(text));
  for (const i of [0, lines.length - 1]) lines[i] ||= HARD;
  return `${FENCE}${lang}\n${lines.join("\n")}\n${FENCE}`;
}
const mono = (text) => (!text.trim() || /[`\n]/.test(text) ? plain(text) : `\`${whole(text)}\``);

// What the tool answers is Markdown, but Discord's is another one: no tables, pictures or small headings, and a lot in it that means
// something else there. So it's read, and written anew. Discord looks up no address that stands in <>.
const markdown = new Marked({ gfm: true, breaks: false, tokenizer });
const ENTITY = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: HARD };
const entities = (s) => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (all, n, x, name) => {
  const cp = n ? Number(n) : parseInt(x, 16);
  return name ? (ENTITY[name.toLowerCase()] ?? all) : cp > 31 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : all;
});
// Before a space, or where a line ends: a colon with nothing but marks after it.
const ended = (text) => text.replace(/\\:([*_~]*)$/, ":$1");
// Two marks that come together could be read as one.
const join = (pieces) => pieces.reduce((all, p) => (/^\s/.test(p) ? ended(all) : all) + (p && /[*_~`]/.test(p[0]) && all.at(-1) === p[0] ? GAP : "") + p, "");
// Bold, slanted or struck out, unless Discord would end that too soon: at the same sign in a piece of code, or at any other star or ~.
const EARLY = { "**": /\*\*/, "*": /\\\*|(?<!\*)\*(\*\*)*(?!\*)/, "~~": /~/ };
const within = (mark, inner) => (!inner || inner !== inner.trim() || EARLY[mark].test(inner) ? inner : mark + (inner[0] === mark[0] ? GAP : "") + inner + mark);
const wordsOf = (tokens = []) => tokens.map((t) => (t.type === "br" ? " " : t.tokens ? wordsOf(t.tokens) : entities(t.text ?? ""))).join("").replace(/\s+/g, " ").trim();

function link(words, said, href) {
  let to = "";
  try {
    const url = new URL(entities(String(href ?? "").trim()));
    if (["http:", "https:"].includes(url.protocol)) to = `<${url.href.replace(/[<>\s]/g, encodeURIComponent)}>`;
  } catch { /* not an address, so there is nothing to go to */ }
  if (!to) return words;
  // Words that look like an address themselves could be another one than where the link goes.
  if (!said || to === `<${said}>` || to === `<${said}/>`) return to;
  return /\/\/|\bwww\.|^[\w-]+(\.[\w-]+)+(\/|$)/i.test(said) ? `${words} (${to})` : `[${words}](${to})`;
}

const inline = (tokens = []) => join(tokens.map((t) => {
  switch (t.type) {
    case "strong": return within("**", inline(t.tokens));
    case "em": return within("*", inline(t.tokens));
    case "del": return within("~~", inline(t.tokens));
    case "codespan": return mono(t.text.replace(/\n/g, " "));
    case "br": return "\n";
    case "checkbox": return t.checked ? "☑ " : "☐ ";
    case "link": return link(inline(t.tokens), wordsOf(t.tokens), t.href);
    case "image": return link(plain(entities(t.text || "picture")), entities(t.text || "picture"), t.href);
    case "text": case "paragraph": return t.tokens ? inline(t.tokens) : bare(entities(t.text).replace(/\s+/g, " "));
    default: return bare((t.text ?? t.raw ?? "").replace(/\s+/g, " ")); // an escaped character, or HTML, which is shown as the text it is
  }
}));

const wide = (s) => [...s].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60]|\p{Emoji_Presentation}/u.test(c) ? 2 : 1), 0);
// In letters of one width, if it's narrow enough for a phone. Otherwise a line for each cell, with the name of its column.
function table({ header, rows, align }) {
  const all = [header, ...rows].map((r) => r.map((c) => wordsOf(c.tokens))), widths = header.map((_, i) => Math.max(1, ...all.map((r) => wide(r[i] ?? ""))));
  if (widths.reduce((n, w) => n + w + 2, -2) <= 40) {
    const line = (r) => r.map((s, i) => { const room = " ".repeat(widths[i] - wide(s)); return align[i] === "right" ? room + s : s + room; }).join("  ").trimEnd();
    return boxed([line(all[0]), widths.map((w) => "─".repeat(w)).join("  "), ...all.slice(1).map(line)].join("\n"));
  }
  return rows.map((r) => r.map((c, i) => { const name = inline(header[i]?.tokens), cell = inline(c.tokens); return i ? `${name ? `${name}: ` : ""}${cell}` : within("**", cell); }).join("\n")).join("\n\n");
}

function written(tokens, depth = 0) {
  const out = [];
  let box = "";
  for (const t of tokens) {
    if (t.type === "code") out.push(boxed(t.text.replace(/\n$/, ""), /^[\w+#.-]{1,20}(?=\s|$)/.exec(t.lang || "")?.[0].toLowerCase()));
    else if (t.type === "heading") out.push(t.depth < 3 ? `${"#".repeat(t.depth + 1)} ${inline(t.tokens)}` : within("**", inline(t.tokens)));
    else if (t.type === "hr") out.push("─".repeat(12));
    else if (t.type === "table") out.push(table(t));
    else if (t.type === "blockquote") out.push(quote(written(t.tokens, depth)));
    else if (t.type === "html") out.push(plain(t.text.trim()));
    else if (t.type === "checkbox") box = inline([t]);
    else if (t.type === "list") {
      out.push(t.items.map((item, n) => {
        const mark = t.ordered ? `${Number(t.start || 1) + n}. ` : "- ", room = " ".repeat(mark.length);
        // A block of code starts at the left, or its lines would get the spaces before them as well.
        let code = false;
        return written(item.tokens, depth + 1).split("\n").map((line, i) => {
          const fence = line.startsWith(FENCE), inside = code || fence;
          if (fence) code = !code;
          return i ? (inside ? line : line && room + line) : fence ? `${mark}${HARD}\n${line}` : mark + line;
        }).join("\n");
      }).join("\n"));
    } else if (t.type !== "space" && t.type !== "def") {
      out.push(box + inline([t]));
      box = "";
    }
  }
  return out.filter((p) => p.trim()).map(ended).join(depth ? "\n" : "\n\n");
}

export function rich(text) {
  try {
    const out = isDeep(text) ? "" : written(markdown.lexer(whole(text)));
    if (out && out.length <= MOST.all) return out;
  } catch { /* as it is, then */ }
  return plain(text); // a wide table can be a lot longer in lines
}

const lines = (...all) => all.flat().filter(Boolean).join("\n");
const heading = (text) => `### ${plain(String(text).trim())}`;
const row = (components) => ({ type: 1, components });
const button = ({ value, label, style }) => ({ type: 2, style: style === "primary" ? 1 : 2, label: whole(label), custom_id: value });
const named = ({ label, text }) => `${plain(label)}:${text.includes("\n") ? `\n${boxed(text)}` : ` ${plain(text)}`}`;
// Where it comes from: "Bash in atlas, /work/atlas".
const placed = ({ place, by }) => [small(place.map((p) => (p.strong && p.text.trim() ? `**${plain(p.text)}**` : plain(p.text))).join("")), by && small(plain(by))];
// Each reader sees the time by their own clock. The name makes it a message to that person, which a phone rings for.
const footer = (c, user) => small([...under(c).map(plain), c.until && `Open here until <t:${Math.floor(c.until / 1000)}:t>.`, user && `<@${user}>`].filter(Boolean).join(" "));

// What the field for an answer of one's own is called. Where one answer is wanted, it counts instead of what was chosen.
const own = (q) => (!q.options.length ? "Your answer" : q.several ? "Something else" : "Something else instead");

const WORDS = {
  tool: (c) => rich(c.text),
  step: (c) => small(plain(c.text)),
  note: (c) => plain(c.text),
  computer: (c) => `-# Typed at the computer\n${quote(plain(c.text))}`,
  phone: (c) => `-# Sent from elsewhere\n${quote(plain(c.text))}`,
};
// From top to bottom, the texts and the rows of buttons that a card has.
const DRAW = {
  text: (c) => [WORDS[c.from](c)],

  session: (c) => [
    lines(heading(c.title || c.tool), c.folder ? `${plain(c.tool)} in ${mono(c.folder)}` : plain(c.tool)),
    `**${plain(c.state)}**${c.over ? `: ${plain(c.over)}` : ""}`,
  ],

  ask: (c, { user }) => [
    lines(heading(c.title), c.flags.map((f) => `**${plain(f)}**`)),
    lines(c.blocks.flatMap((b) => [!c.bare && `**${plain(b.sign ? `${b.sign} ${b.label}` : b.label)}**`, boxed(b.text)]), c.more.map(named), placed(c), c.rule && ["**“Allow for this session” also allows, until the session ends:**", boxed(c.rule)]),
    footer(c, user),
    row(c.buttons.map(button)),
  ],

  // One question with one answer: a press on it is all it takes. More: what is chosen lights up, and goes out together.
  question(c, { user, form }) {
    const long = (o) => o.label.length > 34 || /\n|^\s*$/.test(o.label);
    const asked = c.questions.flatMap((q, i) => {
      const other = form?.other[i] || "", on = (j) => !c.quick && (form ? form.picked[i].has(j) : q.options[j].on);
      const hint = !c.quick ? q.several && "Choose any that apply." : q.typed && ownWords(c, q);
      const notes = q.options.map((o, j) => (long(o) ? lines(`**${j + 1}**  ${plain(o.label)}`, o.about && small(plain(o.about))) : o.about && `**${plain(o.label)}**: ${plain(o.about)}`));
      const pick = q.options.map((o, j) => button({ value: on(j) ? `${o.value}:on` : o.value, label: long(o) ? String(j + 1) : o.label, style: on(j) ? "primary" : "" }));
      if (!c.quick && q.typed) pick.push(button({ value: `${c.id}:own:${i}${other ? ":on" : ""}`, label: `${own(q)}…`, style: other ? "primary" : "" }));
      const rows = Array.from({ length: Math.ceil(pick.length / 5) }, (_, n) => row(pick.slice(n * 5, n * 5 + 5)));
      return [lines(q.header && `**${plain(q.header)}**`, plain(q.text), notes, hint && `-# ${hint}`, other && quote(plain(cut(other, 300)))), ...rows];
    });
    return [heading(c.title), ...asked, lines(placed(c), footer(c, user)), row(c.buttons.map(button))];
  },

  done: (c) => [lines(heading(c.title), c.what && mono(spaced(c.what)), `**${plain(c.how)}**`)],

  files: (c) => [c.text && (c.from === "step" ? small : String)(plain(c.text))], // Discord shows what comes along below that
  page: (c) => [`**${plain(c.what)}:** ${link(plain(c.name), c.name, c.url)}`],
};

const COLOR = { call: 0xe84b14, well: 0x3c8c57, edge: 0x7f8077 }; // web/look.css has them: this needs you, done, and neither
const NEEDS_YOU = new Set([STATES.waiting, STATES.computer]);
const color = (c) => (c.kind === "done" ? (c.good ? COLOR.well : COLOR.edge) : c.kind !== "session" || NEEDS_YOU.has(c.state) ? COLOR.call : c.over || c.state === STATES.offline ? COLOR.edge : 0);

const LINKS = 1 << 2, SILENT = 1 << 12, DRAWN = 1 << 15, SECRET = 1 << 6; // no previews of links, no sound, components only, for one person's eyes
const NOBODY = { parse: [] };
const every = (components) => list(components).flatMap((c) => [c, ...every(c.components)]);

// A card of the bridge's as a message of Discord's. There are two kinds of those. An ordinary one has words, and buttons below them. The
// other is made of components, which can be framed, longer, and have buttons between their texts. And a phone's notification has nothing
// of what those say (discord-api-docs issue 7854, December 2026). So that is what a request is made of: the phone rings, and shows
// nothing of the command or the question while it's locked. The first message of a thread and what is too long are made of them, too.
// user: who a request is for. drawn: it's made of components already, which can't be undone.
const FRAMED = new Set(["session", "ask", "question"]), WORDED = new Set(["text", "files", "page"]);
export function draw(c, { user = "", silent = false, drawn = false, form } = {}) {
  const parts = DRAW[c.kind](c, { user, form }).filter(Boolean), rows = parts.filter((p) => p.type), content = parts.filter((p) => !p.type).join("\n"), words = WORDED.has(c.kind);
  const flags = LINKS | (silent ? SILENT : 0), allowed_mentions = user && (c.kind === "ask" || c.kind === "question") ? { parse: [], users: [user] } : NOBODY;
  const framed = FRAMED.has(c.kind) || (c.from === "note" && c.notice !== c.text);
  if (!drawn && !framed && content.length <= MOST.words && rows.length <= MOST.rows) return { content, ...(words ? {} : { components: rows }), flags, allowed_mentions };
  const inner = parts.map((p) => (p.type ? p : { type: 10, content: p })), accent_color = color(c);
  const components = words ? inner : [{ type: 17, ...(accent_color ? { accent_color } : {}), components: inner }], all = every(components);
  if (all.length > MOST.components || all.reduce((n, x) => n + (x.type === 10 ? x.content.length : 0), 0) > MOST.all) throw failure("too-long", { never: true });
  return { components, flags: flags | DRAWN, allowed_mentions };
}
// The same as a change of a message that is there. One that becomes a message of components has to lose its words.
const redrawn = (body, was) => (body.flags & DRAWN && !was ? { content: null, embeds: [], ...body } : body);
const said = (words) => ({ content: cut(plain(words), MOST.words), flags: LINKS, allowed_mentions: NOBODY });

// All that a person can read in a message, without the space in between: to tell whether Discord has changed it.
const seen = (m) => [m?.content, ...every(m?.components).map((c) => (c.type === 10 ? c.content : c.type === 2 ? c.label : ""))].join("").normalize("NFC").replace(/[\s\p{C}]/gu, "");

// What a person wrote. Names, channels and emoji come as numbers.
function read({ content, mentions, mention_channels }, bot) {
  const user = new Map(list(mentions).map((u) => [u.id, u.global_name || u.username])), channel = new Map(list(mention_channels).map((c) => [c.id, c.name]));
  return whole(content).replace(/<@!?(\d+)>/g, (m, id) => (id === bot ? "" : user.has(id) ? `@${user.get(id)}` : m)).replace(/<#(\d+)>/g, (m, id) => (channel.has(id) ? `#${channel.get(id)}` : m)).replace(/<a?(:\w+:)\d+>/g, "$1").trim();
}

// ---- the module

// Discord takes 20 MiB a file, and 25 in one message. It shows these pictures, and plays these films. The words that go with them have marks in them, up
// to one for each letter.
const FILES = {
  most: 10, together: 24e6, caption: 950, mixed: true, picture: { types: ["image/png", "image/jpeg", "image/gif", "image/webp"], bytes: 20e6 },
  film: { types: ["video/mp4", "video/quicktime", "video/webm"], bytes: 20e6 }, file: { bytes: 20e6 },
};
const STOP = "stop"; // the button below the line that says what the session is doing
const isLine = (m) => every(m.components).some((c) => c.custom_id === STOP);
const PAIR = { name: "pair", description: "Get the number that connects you with slash-rc on your computer", type: 1 };
const STRANGER = "This bot only talks to the person it belongs to.";
const LOST = "The connection to Discord was lost. Trying again.";
const GUEST = 1 << 4; // somebody who was let in for a voice channel only
const GONE = new Set([10003, 160005]); // the thread was deleted, or locked by a moderator
const LACKS = "To have pictures and files here, the bot needs one more permission: in Discord, open the settings of the channel that this thread is in, then Permissions, and allow the bot's role Attach Files.";
const UNREACHABLE = new Set([...GONE, 10008, 50001]); // or the message was, or the bot was taken out of the thread

export class Service {
  remembers = true; // what a form is made of is only in here
  replies = true; // Discord says what a message replies to

  // to, ms: Discord's addresses and the times above, for tests.
  constructor({ account, on, log = () => {}, people = () => [], refs = () => [], hub = false, to = DISCORD, ms = {} }) {
    Object.assign(this, { account, on, log, people, refs, hub, to, ms: { ...MS, ...ms }, threads: true, limits: { text: 1900, ask: 3000, files: FILES }, spot: account.spot || {}, life: null, line: null, session: null, begun: -Infinity, alive: 0 });
    this.rest = new Rest({ token: account.token, to, ms: this.ms });
    this.events = new Set(); // that were here already
    this.ended = new Map(); // threads that this computer has closed since it started, by id
    this.gone = new Set(); // threads that were deleted
    this.names = new Map(); // what threads are called, by id
    this.halves = new Map(); // threads that couldn't be opened all the way
    this.unsure = new Map(); // what may have been posted although no answer came: the number it was sent with
    this.latest = new Map(); // messages that are to be changed later, and what to
    this.heads = new Map(); // by thread: what its first message is to say, { want, name, over, work, wake }
    this.doing = new Map(); // by thread: the line that says what the session is doing, { want, shown, id, moved, next, work, wake }
    this.asks = new Map(); // requests, by their own id: { card, thread, ref, shown, over }, and for a form { picked, other, lost, work } as well
  }

  get about() {
    const { account: { team, name }, spot } = this, who = company(spot);
    return {
      bot: name,
      where: spot.server ? `your server “${spot.server}”${who && `, ${who}`}` : "",
      url: spot.channel ? `https://discord.com/channels/${team}/${spot.channel}` : "",
      chat: `#${spot.title}`,
      ask: "Type /pair there and send it, which nobody else sees",
    };
  }

  // ---- the connection

  start() {
    if (this.life) return;
    const life = (this.life = this.rest.life = Object.assign(new Life(), { on: false, late: null, detail: "", said: "", told: "", seen: Date.now() }));
    // A computer that slept has a connection that only looks open.
    life.tick = setInterval(() => {
      const now = Date.now(), slept = now - life.seen > this.ms.slept;
      life.seen = now;
      if (!slept) return;
      this.line?.end();
      life.wake();
    }, this.ms.tick);
    this.keep(life).catch((e) => { this.log(`the connection ended (${e.code || e.name})`); this.refuse(life, CHANGED()); });
  }

  stop() {
    const { life, line } = this;
    if (!life) return;
    Object.assign(this, { life: null, line: null, session: null });
    clearInterval(life.tick);
    clearTimeout(life.late);
    life.end();
    line?.end(1000);
  }

  refuse(life, text) {
    if (life.over) return;
    this.stop();
    this.on.state("refused", text);
  }

  // One connection after the other. Discord replays what was missed if the last session is resumed. A new one starts from now.
  async keep(life) {
    const { ms } = this;
    for (let tries = 0; !life.over; tries++) {
      let rest = null;
      try {
        const url = this.session?.url || (await this.door(life));
        if (life.over) return;
        if (!this.to.serves(new URL(url))) throw failure("address");
        const line = (this.line = new Line(url, { ms, hear: (data) => this.hear(life, line, data) }));
        line.since = this.alive;
        const code = await line.closed;
        if (life.over) return;
        this.line = null;
        if (FINAL[code]) return this.refuse(life, FINAL[code](this.hub, this.account.app));
        if (code === 4007 || code === 4009) this.session = null;
        if (line.up && performance.now() - line.up >= ms.steady) tries = 0;
        rest = line.rest;
        life.detail = line.up ? LOST : "Discord isn't taking the connection right now. Trying again.";
        if (!line.up && this.session) await this.stale();
      } catch (e) {
        if (life.over) return;
        if (e.code === "address") this.session = null;
        if (life.told !== e.code) this.log(`no connection (${e.code || e.name})`);
        life.told = e.code;
        rest = e.retryMs;
        life.detail = e.code === "unreachable" ? "Discord can't be reached. Trying again." : "Discord isn't taking the connection right now. Trying again.";
      }
      this.lost(life);
      await life.pause((rest ?? Math.min(ms.most, ms.again * 2 ** Math.min(tries, 20))) * (0.5 + Math.random()));
    }
  }

  // The last session couldn't be resumed. If Discord can be reached, so that it isn't the network, it's given up after a few times.
  async stale() {
    await this.call("GET", "/gateway/bot");
    if (this.session && (this.session.fails = (this.session.fails || 0) + 1) >= 3) this.session = null;
  }

  // Where to connect. Discord says as well how many new sessions the bot has left today. Going over that would end its token, so when
  // few are left, they are spread over the time until there are more.
  async door(life) {
    const { url, session_start_limit: { remaining, reset_after } } = await this.call("GET", "/gateway/bot");
    if (remaining < 50) {
      const wait = reset_after / (remaining + 1);
      this.log("this bot has connected too often today");
      life.detail = `Discord lets a bot connect only so many times a day, and this one is close to that. The next try is at ${clock(Date.now() + wait)}.`;
      this.lost(life);
      await life.pause(wait);
      if (!remaining && !life.over) return this.door(life);
    }
    await life.pause(Math.max(0, this.begun + this.ms.apart - performance.now()));
    return url;
  }

  // Said once it has lasted for a moment. Most breaks are over before anybody would notice.
  lost(life) {
    if (life.on) {
      life.late ??= setTimeout(() => {
        Object.assign(life, { on: false, late: null });
        this.log("the connection was lost");
        this.lost(life);
      }, this.ms.brief);
    } else if (life.said !== life.detail) {
      life.said = life.detail;
      this.on.state("connecting", life.detail);
    }
  }

  works(life) {
    clearTimeout(life.late);
    Object.assign(life, { late: null, said: "", told: "" });
    if (life.on || life.over) return;
    life.on = true;
    this.log("connected");
    this.on.state("on");
  }

  hear(life, line, data) {
    try {
      const { op, d, s, t } = JSON.parse(data), { session, account: { token } } = this;
      if (op === 0) {
        if (session && Number.isInteger(s)) session.seq = s;
        this.happened(life, line, t, d, s);
      } else if (op === 1) line.say(1, session?.seq ?? null);
      else if (op === 7) line.end();
      else if (op === 9) {
        if (d !== true) this.session = null;
        line.rest = 2 * this.ms.again;
        line.end();
      } else if (op === 11) line.alive = true;
      else if (op === 10) {
        line.greet(d.heartbeat_interval, () => this.session?.seq ?? null);
        if (session) line.say(6, { token, session_id: session.id, seq: session.seq });
        else {
          this.begun = performance.now();
          line.say(2, { token, intents: INTENTS, properties: { os: process.platform, browser: "slash-rc", device: "slash-rc" } });
        }
      }
      if (line.up) this.alive = Date.now();
    } catch (e) {
      this.log(`something that Discord sent couldn't be read (${e.code || e.name})`);
    }
  }

  happened(life, line, t, d, s) {
    const { team, app } = this.account;
    if (t === "READY") {
      this.session = { id: d.session_id, url: d.resume_gateway_url, seq: s };
      line.works();
      if (!list(d.guilds).some((g) => g.id === team)) this.refuse(life, REMOVED(this.hub, app)); // otherwise the server itself comes next
    } else if (t === "RESUMED") {
      this.session.fails = 0;
      line.works();
      this.works(life);
    } else if (t === "GUILD_CREATE" && d.id === team && !d.unavailable) {
      for (const x of list(d.threads)) this.names.set(x.id, x.name);
      this.arrive(life, line).catch((e) => this.log(`couldn't begin (${e.code || e.name})`));
    } else if (d?.id === team && (t === "GUILD_CREATE" || (t === "GUILD_DELETE" && d.unavailable))) {
      life.detail = "Discord has trouble with your server. It comes back by itself.";
      this.lost(life);
    } else if (t === "GUILD_DELETE" && d.id === team) this.refuse(life, REMOVED(this.hub, app));
    else if (t === "CHANNEL_DELETE" && d.id === this.spot.channel) this.look(life).catch(() => {});
    else if (t === "THREAD_CREATE" || t === "THREAD_UPDATE") this.names.set(d.id, d.name);
    else if (t === "THREAD_DELETE") {
      this.names.delete(d.id);
      this.heads.delete(d.id);
      this.gone.add(d.id);
    } else if (t === "MESSAGE_CREATE" && d.guild_id === team) this.heard(d);
    else if (t === "INTERACTION_CREATE" && d.guild_id === team) this.pressed(d).catch((e) => this.log(`a press couldn't be taken (${e.code || e.name})`));
  }

  // A new session: what may have changed meanwhile, and what was written while nobody listened.
  async arrive(life, line) {
    const done = await Promise.allSettled([this.look(life), this.offer(), this.missed(life, line.since)]), bad = done.find((x) => x.status === "rejected")?.reason;
    if (life.over) return;
    if (bad) this.log(`couldn't look at everything in the server (${bad.code || bad.name})`);
    if (!line.over) this.works(life);
  }

  look(life) {
    const { team, bot } = this.account;
    return (this.looking ??= survey(this.rest, { team, bot, channel: this.spot.channel, hub: this.hub }).then((spot) => { this.spot = spot; }).catch((e) => {
      if (e.refused) this.refuse(life, `${e.message} ${tryAgain(this.hub)}`);
      throw e;
    }).finally(() => { this.looking = null; }));
  }

  // /pair, which goes away with the bot, and which somebody can take away.
  async offer() {
    const { app, team } = this.account, path = `/applications/${app}/guilds/${team}/commands`;
    if (!list(await this.call("GET", path)).some((c) => c.name === PAIR.name)) await this.call("POST", path, PAIR);
  }

  // For a company's hub, which hears of a computer's threads once that has come back.
  async missedIn(refs) {
    if (this.life) await this.missed(this.life, 0, refs);
  }

  // In each thread, what people wrote since the bot was last connected, or else after the last thing that it said. The bridge knows what
  // it had already. A press that was made meanwhile is lost, and the buttons are still there. since: 0 when that isn't known.
  async missed(life, since, refs = this.refs()) {
    const { bot } = this.account, all = refs.map((ref) => place(ref).id).sort((a, b) => (BigInt(a) < BigInt(b) ? 1 : -1)).slice(0, 50);
    const shown = new Set([...this.doing.values()].map((d) => d.id));
    const one = async (id) => {
      const got = list(await this.call("GET", `/channels/${id}/messages?limit=50`).catch(() => [])), mine = got.filter((m) => m.author?.id === bot && (m.type === 0 || m.type === 19));
      for (const m of mine.filter((x) => isLine(x) && !shown.has(x.id))) await this.call("DELETE", `/channels/${id}/messages/${m.id}`).catch(() => {}); // from a daemon that ended while something was going on
      const last = got.indexOf(mine.find((m) => !isLine(m)));
      for (const m of got.filter((x, i) => last < 0 || i < last || (since && this.time(x.id) > since - 5e3)).reverse()) this.heard(m);
    };
    for (let i = 0; i < all.length && !life.over; i += 5) await Promise.all(all.slice(i, i + 5).map(one));
  }

  // ---- what people do

  // A session that is resumed brings some things twice.
  once(id) {
    if (this.events.has(id)) return false;
    this.events.add(id);
    if (this.events.size > 1000) this.events.delete(this.events.values().next().value);
    return true;
  }

  // When something happened, by this computer's clock: each id of Discord's holds the time at which it was made, by Discord's.
  time(id) {
    return Number(BigInt(id) >> 22n) + 1420070400000 - this.rest.skew;
  }

  // Only a thread of this computer's, open or closed by it. Another one can use the same bot, and gets the same events.
  thread(id) {
    return this.refs().find((ref) => place(ref).id === id) || this.ended.get(id) || null;
  }

  // Null for whoever isn't a person: other bots, webhooks, Discord itself. Guests are nobody either.
  who(user, member) {
    if (!user?.id || user.bot || user.system || (member?.flags || 0) & GUEST) return null;
    return { id: user.id, team: this.account.team, name: member?.nick || user.global_name || user.username || "", ...(user.username ? { address: `@${user.username}` } : {}) };
  }

  knows(who) {
    return !!who && this.people().some((p) => p.id === who.id && p.team === who.team);
  }

  heard(m) {
    const id = m.channel_id, thread = this.thread(id), { bot } = this.account;
    if (!thread) return;
    const added = m.type === 1 && !this.ended.has(id) && list(m.mentions)[0]; // somebody was let into it
    if (added && added.id !== place(thread).user && added.id !== bot && this.once(m.id)) {
      this.say(id, said(`${added.global_name || added.username} is in this thread now and can read everything in it. The bot does nothing for them.`)).catch(() => {});
    }
    const who = this.who(m.author, m.member);
    if ((m.type !== 0 && m.type !== 19) || m.webhook_id || !this.knows(who) || !this.once(m.id)) return; // people may talk to each other there
    this.moved(id);
    const words = read(m, bot), more = [m.attachments, m.sticker_items, m.message_snapshots].some((x) => list(x).length) || !!m.poll;
    const reply = (answer) => this.say(id, { ...said(answer), message_reference: { message_id: m.id, fail_if_not_exists: false } });
    // What they replied to. The first message is about nothing in particular, and neither is an answer of the bot's: a reply, as nothing else that
    // it posts is. A request's reference ends in "+", see post().
    const to = m.type === 19 && m.message_reference?.message_id, was = m.referenced_message, about = !to || to === place(thread).head || (was?.type === 19 && was.author?.id === bot) ? null : `${to}+`;
    Promise.resolve(this.on.message({ id: m.id, at: this.time(m.id), who, thread, about, text: words, reply }))
      .then(() => (words && more ? reply("Only your words were passed on, not what you attached.") : undefined))
      .catch((e) => this.log(`a message couldn't be taken (${e.code || e.name})`));
  }

  // Discord waits three seconds for the first answer. Its address holds a word that only this event has, and is all that it takes.
  async respond(i, type, data) {
    await this.rest.call("POST", `/interactions/${i.id}/${i.token}/callback`, { type, ...(data ? { data } : {}) }, { signed: false, patience: 0 });
  }

  // Later ones, for the eyes of whoever pressed or typed.
  async whisper(i, words) {
    await this.rest.call("POST", `/webhooks/${this.account.app}/${i.token}`, { ...said(words), flags: LINKS | SECRET }, { signed: false });
  }

  async pressed(i) {
    const who = this.who(i.member?.user, i.member), no = (words) => this.respond(i, 4, { ...said(words), flags: LINKS | SECRET });
    if (!who) return;
    if (i.type === 2) {
      if (i.data?.name === PAIR.name && this.once(i.id)) await this.asked(i, who);
      return;
    }
    const thread = this.thread(i.channel_id), value = String(i.data?.custom_id || "");
    if (!thread || (i.type !== 3 && i.type !== 5) || !this.once(i.id)) return; // another computer answers this one
    const [request, what, n, j] = value.split(":"), a = this.asks.get(`${thread} ${request}`), open = !!a && !a.over, form = open && a.card.kind === "question" && !a.card.quick;
    if (!this.knows(who)) return void (await no(`Nothing was done. ${STRANGER}`));
    // What somebody allows is what they saw. The press brings the message along, as Discord shows it.
    if (open && (a.shown === null || (!form && seen(i.message) !== a.shown))) return void (await no("Discord doesn't show this request as it is, so nothing was done. Open slash-rc on your phone, or answer at the computer."));
    if (form && (what === "own" || what === "pick") && (await this.fill(i, a, what, Number(n), Number(j)))) return;
    // At once, before anything is done. The message changes when the bridge says so.
    const taken = this.respond(i, 6).then(() => true, () => false);
    const e = { id: i.id, at: this.time(i.id), after: Number((BigInt(i.id) >> 22n) - (BigInt(i.message?.id || i.id) >> 22n)), who, thread, reply: async (words) => {
      if ((await taken) && (await this.whisper(i, words).then(() => true, () => false))) return;
      await this.say(i.channel_id, said(words));
    } };
    const choices = form && what === "send" ? await this.filled(i, a) : null;
    if (value === STOP) await this.on.stop(e);
    else await this.on.press({ ...e, ...(choices ? { value: request, choices } : { value: value.replace(/:on$/, "") }) });
  }

  // /pair, the one thing that is answered outside of the threads, and only for whoever typed it. Another computer with the same bot
  // gets it as well. Whichever has a number to give goes first. The others wait a moment, and say nothing if it was answered by then.
  async asked(i, who) {
    let first = true;
    const reply = async (words) => {
      if (!first) return this.whisper(i, words);
      first = false;
      const number = /\b\d{3} \d{3}\b/.test(words);
      if (!number) await this.life?.pause(this.ms.other);
      return this.respond(i, 4, { ...said(words), flags: LINKS | SECRET }).catch(() => (number ? this.whisper(i, words) : undefined));
    };
    await this.on.message({ id: i.id, at: this.time(i.id), who, thread: null, about: null, text: "", asks: true, reply });
    return first ? reply(STRANGER) : undefined;
  }

  // ---- a form: a message whose buttons stay as they were pressed, until "Send" is. What is chosen is drawn by the answer to each
  // press, one after the other. If it isn't known whether that got there, the message itself says it with the next press.

  drawnAs(form, state, message) {
    const drawn = !!((message?.flags || 0) & DRAWN);
    return redrawn(draw(form.card, { user: place(form.thread).user, drawn, form: state }), drawn);
  }

  // False if the message shows something else than what is known here, such as words of their own from before the hub was started again.
  // Then the press is passed on as it is, and the bridge has the form start again.
  sync(form, message) {
    if (!form.lost) return true;
    const on = new Set(every(message?.components).map((c) => c.custom_id).filter((v) => v?.endsWith(":on")));
    const picked = form.card.questions.map((q) => new Set(q.options.flatMap((o, j) => (on.has(`${o.value}:on`) ? [j] : []))));
    const other = form.other.map((words, n) => (on.has(`${form.card.id}:own:${n}:on`) ? words : ""));
    if (seen(this.drawnAs(form, { picked, other }, message)) !== seen(message)) return false;
    Object.assign(form, { picked, other, lost: false });
    return true;
  }

  fill(i, form, what, n, j) {
    const q = form.card.questions[n];
    const work = form.work.then(async () => {
      if (!this.sync(form, i.message)) return false;
      if (!q) return true;
      const picked = form.picked.map((p) => new Set(p)), other = [...form.other];
      if (what === "own" && i.type === 3) {
        const line = (text, most) => cut(whole(text).replace(/\s+/g, " ").trim(), most), description = line(q.text, 100);
        const field = { type: 4, custom_id: "own", style: 2, max_length: 2000, required: false, ...(other[n] ? { value: other[n] } : {}) };
        await this.respond(i, 9, { custom_id: `${form.card.id}:own:${n}`, title: line(q.header, 45) || "Your answer", components: [{ type: 18, label: own(q), ...(description ? { description } : {}), component: field }] });
        return true;
      }
      if (what === "own") {
        other[n] = String(list(i.data.components).map((c) => c.component || c).find((c) => c?.custom_id === "own")?.value || "").trim();
        if (other[n] && !q.several) picked[n].clear();
      } else if (q.options[j]) {
        const had = picked[n].has(j);
        if (!q.several) {
          picked[n].clear();
          other[n] = "";
        }
        picked[n][had ? "delete" : "add"](j);
      }
      try {
        await this.respond(i, 7, this.drawnAs(form, { picked, other }, i.message));
        Object.assign(form, { picked, other });
      } catch (e) {
        Object.assign(form, { other, lost: true });
        throw e;
      }
      if (form.over) await this.change(form.thread, form.ref, form.over); // it was settled elsewhere meanwhile, and that has to stay
      return true;
    });
    form.work = work.catch(() => {});
    return work;
  }

  async filled(i, form) {
    await form.work;
    if (!this.sync(form, i.message)) return null;
    return form.card.questions.map((q, n) => ({ picked: form.other[n] && !q.several ? [] : [...form.picked[n]].sort((a, b) => a - b), other: form.other[n] }));
  }

  // ---- what goes out

  // As the bot. When Discord doesn't know its token any more, that's the end of it.
  async call(method, path, body, how) {
    const { life } = this;
    try {
      return await this.rest.call(method, path, body, how);
    } catch (e) {
      if (e.status === 401 && life) this.refuse(life, TOKEN(this.hub));
      throw e;
    }
  }

  // Posts a message. If no answer comes, it may be there all the same: the next try has the same number, and Discord returns the message
  // that is there instead of posting another. A number waits for that only once its try has failed, so two alike stay two.
  // files: what goes along, which can take minutes.
  async say(id, body, key = `${id} ${crypto.createHash("sha256").update(JSON.stringify([body.content, body.components, body.message_reference])).digest("base64")}`, { files, signal } = {}) {
    const nonce = this.unsure.get(key) || crypto.randomBytes(15).toString("base64url"), all = { ...body, nonce, enforce_nonce: true };
    this.unsure.delete(key);
    try {
      const form = files && (await formOf({ payload_json: { ...all, attachments: files.map((f, n) => ({ id: n, filename: f.name })) } }, Object.fromEntries(files.map((f, n) => [`files[${n}]`, f]))));
      const m = await this.call("POST", `/channels/${id}/messages`, form || all, files && { most: this.ms.call + timeFor(files), signal });
      this.moved(id);
      return m;
    } catch (e) {
      if (e.unsure && this.unsure.size < 200) this.unsure.set(key, nonce);
      throw e;
    }
  }

  // What a refusal means for the bridge.
  async judged(e) {
    const { life, spot: { channel } } = this;
    if (e.never) return e;
    if (GONE.has(e.json)) return Object.assign(e, { gone: true });
    if (e.status === 413 || (e.status === 400 && e.json !== 50083)) return Object.assign(e, { never: true }); // too large, malformed, or stopped by a filter
    if (e.json !== 50001 && e.json !== 50013) return e;
    // The bot was taken out of the thread, or has lost its rights in the channel. There can be another one where it has them.
    if (life) await this.look(life).catch(() => {});
    if (!life || life.over) return e;
    return Object.assign(e, e.json === 50001 || this.spot.channel !== channel ? { gone: true } : { retryMs: 60e3 });
  }

  async open({ id: user }, head) {
    const key = `${user} ${head.title}`, half = this.halves.get(key) || { id: "", head: "" };
    this.halves.delete(key);
    await this.looking?.catch(() => {});
    const make = (h) => this.call("POST", `/channels/${this.spot.channel}/threads`, { name: this.title(h), type: 12, auto_archive_duration: 10080 });
    // A server can have a filter for words. If that won't have the name of the session, it goes without.
    const unnamed = { ...head, title: "A session", folder: "" }, or = (again) => (e) => { if (e.json !== 200000 && e.json !== 200001) throw e; return again(); };
    try {
      if (!half.id) {
        const made = await make(head).catch(or(() => make(unnamed)));
        half.id = made.id;
        this.names.set(made.id, made.name);
        this.top(made.id).name = made.name;
      }
      half.head ||= (await this.say(half.id, draw(head, { silent: true }), `${half.id} head`).catch(or(() => this.say(half.id, draw(unnamed, { silent: true }))))).id;
      await this.letIn(half.id, user);
    } catch (e) {
      if ((e.json === 20035 || e.json === 50101) && this.life) this.refuse(this.life, NO_THREADS(this.hub));
      if (half.id && !UNREACHABLE.has(e.json)) this.halves.set(key, half);
      if (e.json === 10007 || e.json === 10013) throw failure("not-in-the-server", { retryMs: 300e3 }); // whoever it was for has left
      if (e.json === 10003 && this.life) await this.look(this.life).catch(() => {}); // the channel itself is gone
      const { retryMs } = await this.judged(e);
      throw failure(e.code, { retryMs });
    }
    return `${user}/${half.id}/${half.head}`;
  }

  // Into a thread. Nobody can be let into one that was put away.
  async letIn(id, user) {
    const add = () => this.call("PUT", `/channels/${id}/thread-members/${user}`);
    await add().catch(async (e) => {
      if (e.json !== 50083) throw e;
      await this.call("PATCH", `/channels/${id}`, { archived: false });
      await add();
    });
  }

  title(head) {
    return cut(whole(head.title || head.tool).replace(/\s+/g, " ").trim() || "A session", 100);
  }

  // The reference says how the message was made, because a change has to say it again: "s" for one that made no sound, "+" for components.
  async post(thread, c, { signal } = {}) {
    const { user, id } = place(thread), asks = c.kind === "ask" || c.kind === "question", key = `${thread} ${c.id}`;
    // A request rings, for whoever it is for, and so does a note. The rest is there when they look.
    const silent = !asks && c.from !== "note", body = draw(c, { user, silent });
    let a = asks && this.asks.get(key);
    if (a) a.lost = true; // it may be there already, and pressed
    else if (asks) a = this.keepAsk(thread, c, { shown: seen(body) }); // a press can be quicker than the answer to this
    try {
      if (c.kind === "files") return `${(await this.give(id, c, body, signal)).id}s`;
      if (asks) await this.letIn(id, user).catch((e) => { if (e.unsure || e.status === 401) throw e; }); // they may have left it, and only they can answer
      const m = await this.say(id, body), ref = `${m.id}${silent ? "s" : ""}${body.flags & DRAWN ? "+" : ""}`;
      if (a && seen(m) !== seen(body)) { // Discord drops some characters, and doesn't say which
        a.shown = null;
        this.call("DELETE", `/channels/${id}/messages/${m.id}`).catch(() => {});
        throw failure("altered", { never: true });
      }
      if (a) a.ref = ref;
      return ref;
    } catch (e) {
      throw await this.judged(e);
    }
  }

  // Pictures, films and files. Whether the bot may attach them can have changed since the last look.
  async give(id, { files }, body, signal) {
    const { life } = this, look = () => this.look(life).catch(() => {});
    if (this.spot.noFiles) await look();
    if (this.spot.noFiles) throw failure("no-files", { never: true, lacks: LACKS });
    try {
      return await this.say(id, body, `${id} ${files.map((f) => f.id)}`, { files, signal });
    } catch (e) {
      if (e.json !== 50013 || !life || life.over) throw e;
      await look();
      throw Object.assign(e, { never: true, ...(this.spot.noFiles ? { lacks: LACKS } : {}) });
    }
  }

  // What there is to know of a request until it is over. Of each person's, the newest thirty.
  keepAsk(thread, c, more) {
    const a = { card: c, thread, ref: "", shown: "", over: null, lost: false, picked: list(c.questions).map(() => new Set()), other: list(c.questions).map(() => ""), work: Promise.resolve(), ...more };
    this.asks.set(`${thread} ${c.id}`, a);
    const { user } = place(thread), theirs = [...this.asks.keys()].filter((k) => place(k).user === user);
    if (theirs.length > 30) this.asks.delete(theirs[0]);
    return a;
  }

  async edit(thread, ref, c) {
    if (ref !== thread) return this.change(thread, ref, c);
    if (c.over) return this.close(thread, c);
    const { id } = place(thread);
    if (this.gone.has(id)) throw failure("deleted", { gone: true });
    // What the first message says matters less than anything else, and Discord takes only so many changes of one that is more than an
    // hour old. So it's changed in the background, to what is true by then, and nothing waits for it.
    const h = this.top(id);
    h.want = c;
    h.work ??= this.showHead(thread, h);
    return undefined;
  }

  // name: what this side has called the thread.
  top(id) {
    if (!this.heads.has(id)) this.heads.set(id, { want: null, name: "", over: false, work: null, wake: null });
    return this.heads.get(id);
  }

  async showHead(thread, h) {
    const { life, ms } = this, { id, head } = place(thread);
    await null; // whoever began this has to know of it first
    for (let fails = 0; h.want && !h.over && life && !life.over;) {
      const c = h.want, name = this.title(c);
      let rest = Date.now() - this.time(head) > 3600e3 ? ms.old : ms.head;
      h.want = null;
      try {
        await this.call("PATCH", `/channels/${id}/messages/${head}`, draw(c, { silent: true }), { patience: 0 });
        fails = 0;
        // The thread is called what the session is, unless somebody has given it another name. Discord takes two of those in ten minutes.
        const now = this.names.get(id); // each change of it is told over the gateway, this one as well
        if (now === name) h.name = name;
        else if (now === h.name) await this.call("PATCH", `/channels/${id}`, { name }, { patience: 0 }).then(() => { h.name = name; }, () => {}); // or the next time
      } catch (e) {
        if (GONE.has(e.json)) this.gone.add(id);
        else if (e.status === 429 || e.unsure || e.json === 50083) {
          h.want ??= c;
          rest = Math.max(rest, e.retryMs || (e.json ? ms.later : Math.min(ms.later, ms.head * 2 ** ++fails)));
        }
      }
      if (!h.over) await life.pause(rest, h);
    }
    h.work = null;
  }

  // Changes a message of the bot's, unless somebody has removed it.
  async change(thread, ref, c, again = false) {
    const { id, user } = place(thread), [, message, quiet, drawn] = /^(\d+)(s?)(\+?)$/.exec(ref);
    let body;
    const send = (as) => { body = redrawn(draw(c, { user, silent: !!quiet, drawn: as }), drawn); return this.call("PATCH", `/channels/${id}/messages/${message}`, body); };
    if (c.kind === "done") for (const [key, a] of this.asks) if (a.ref === ref) { a.over = c; this.asks.delete(key); } // a press that is being dealt with has it still
    this.latest.set(ref, c);
    try {
      // An ordinary message can have been made one of components since, and doesn't go back.
      await send(!!drawn).catch((e) => { if (drawn || e.status !== 400 || e.json === 50083) throw e; return send(true); });
    } catch (e) {
      if (e.json === 50083 && !again) { // the thread was put away
        await this.call("PATCH", `/channels/${id}`, { archived: false });
        await this.change(thread, ref, c, true);
        if (this.ended.has(id)) await this.call("PATCH", `/channels/${id}`, { archived: true }).catch(() => {});
        return;
      }
      // The message is more than an hour old, and Discord has taken enough changes of such. Nothing has to wait for that.
      if (e.json === 30046 && this.life) this.life.pause(e.retryMs || this.ms.later).then(() => (this.latest.get(ref) === c ? this.change(thread, ref, c) : undefined)).catch(() => {});
      else if (UNREACHABLE.has(e.json)) this.log("a message that was to be changed isn't there any more");
      else throw await this.judged(e);
      return;
    }
    if (this.latest.get(ref) === c) this.latest.delete(ref);
    // A question that changes is one that starts again. What is chosen in it is what the message shows, see sync().
    if (c.kind === "question") Object.assign(this.asks.get(`${thread} ${c.id}`) || this.keepAsk(thread, c), { card: c, ref, shown: seen(body), lost: true });
  }

  // The last word, at the end of the thread, where it's read. The first message says it too if it still can. Then the thread is put away:
  // it stays readable, and out of the list.
  async close(thread, c) {
    const { id, head } = place(thread), h = this.heads.get(id);
    this.ended.set(id, thread);
    if (this.ended.size > 100) this.ended.delete(this.ended.keys().next().value);
    if (h) h.over = true;
    h?.wake?.();
    await this.status(thread, "");
    await Promise.all([h?.work, this.doing.get(id)?.work]);
    this.heads.delete(id);
    try {
      await this.say(id, draw({ kind: "text", from: "step", text: `${c.state}: ${c.over}` }, { silent: true }));
    } catch (e) {
      if (UNREACHABLE.has(e.json)) return;
      if (!(await this.judged(e)).never) throw e;
    }
    await this.call("PATCH", `/channels/${id}/messages/${head}`, draw(c, { silent: true }), { patience: 0 }).catch(() => {});
    await this.call("PATCH", `/channels/${id}`, { archived: true }).catch(() => {}); // one of Discord's pages says that a bot may do this, another one that it needs a right for it
  }

  // ---- "Working, 3 steps so far", as the last message of the thread, without a sound, and with a button that stops it. It goes when the
  // work is done. It's a nicety: when it can't be shown, nothing is said.

  async status(thread, text) {
    const { id } = place(thread), d = this.doing.get(id) || { want: "", shown: "", id: "", moved: false, next: performance.now() + this.ms.soon, work: null, wake: null };
    this.doing.set(id, d);
    d.want = text;
    if (!text) d.wake?.();
    d.work ??= this.showDoing(id, d);
  }

  // Something else is the last message now.
  moved(id) {
    const d = this.doing.get(id);
    if (!d?.id) return;
    d.moved = true;
    d.work ??= this.showDoing(id, d);
  }

  async showDoing(id, d) {
    const { life, ms } = this, path = `/channels/${id}/messages`;
    await null; // whoever began this has to know of it first
    for (let fails = 0; life && !life.over && fails < 4 && (d.want !== d.shown || (d.want && d.moved));) {
      const { want } = d, rest = d.next - performance.now();
      if (want && rest > 0) {
        await life.pause(rest, d);
        continue;
      }
      try {
        if (d.id && (!want || d.moved)) {
          await this.call("DELETE", `${path}/${d.id}`).catch((e) => { if (!UNREACHABLE.has(e.json)) throw e; });
          Object.assign(d, { id: "", shown: "", moved: false });
          continue;
        }
        if (!want) break;
        const body = { content: `${small(plain(want))} · <t:${Math.floor((Date.now() + this.rest.skew) / 1000)}:R>`, components: [row([button({ value: STOP, label: "Stop" })])], flags: LINKS | SILENT, allowed_mentions: NOBODY };
        if (d.id) await this.call("PATCH", `${path}/${d.id}`, body);
        else d.id = (await this.say(id, body)).id;
        Object.assign(d, { shown: want, next: performance.now() + ms.status });
      } catch (e) {
        if (e.json === 10008) Object.assign(d, { id: "", shown: "" });
        else if (!e.unsure && e.status !== 429) break; // it can't be had
        fails++;
        await life.pause(Math.max(ms.again * 2 ** fails, e.retryMs || 0), d);
      }
    }
    Object.assign(d, { shown: d.want, moved: false, work: null }); // if it couldn't be, then until the next change
    if (!d.want) this.doing.delete(id);
  }
}

// ---- setting it up

const READS = 1 << 18 | 1 << 19, SWITCHES = 1 << 13 | 1 << 15 | 1 << 19; // the switch for reading what is written, and all that a bot can turn itself
const icon = () => `data:image/png;base64,${fs.readFileSync(new URL("../../.claude-plugin/icon.png", import.meta.url)).toString("base64")}`;

const NO_FILES = ({ title }) => `So of the pictures and files that a tool sends there are only the names. To change that, open the settings of #${title}, then Permissions, and allow the bot's role Attach Files.`;

// Who can read the threads. own: the server belongs to whoever made the bot.
function audience({ members, readers }, own) {
  const others = members - 2, may = "a role with “Administrator” or “Manage Threads”";
  if (members && others <= 0) return `Nobody but you and the bot is in there. If you let others in later, whoever has ${may} can read every thread.`;
  const there = !members ? "How many others are in there isn't known." : others === 1 ? "1 other is in there." : `${others} others are in there.`;
  const who = own ? `Whoever has ${may} can read every thread.` : `Its owner can read every thread, and so can whoever has ${may}.`;
  return `${there} ${who} ${readers === null ? "How many have one isn't known." : readers ? `Up to ${readers} have one.` : "Nobody has one."}`;
}

export const setup = {
  steps: () => [
    "It takes a few minutes and costs nothing. Each session is a private thread in a Discord server of your own, with only you and",
    "the bot in it. Everything else in that server is left alone.",
    "",
    "1. If you have no server of your own yet: in Discord, choose + on the left, then Create My Own, then For me and my friends.",
    "   Best is one with nobody else in it. Its owner can read every thread, and so can whoever may manage threads there.",
    `2. Open ${PORTAL} and choose New Application. Call it slash-rc: that will be the bot's name.`,
    "3. In that application, open Bot on the left, choose Reset Token, and copy the token. Discord shows it once.",
    "   Whoever has it is the bot, so it belongs in here and nowhere else.",
    "",
    "Once it's in here, you get the link that lets the bot into your server.",
  ],
  fields: [
    {
      key: "token", label: "The bot's token", secret: true, looks: /^\s*(Bot )?"?[\w-]+\.[\w-]+\.[\w-]+"?\s*$/,
      wrong: "That isn't a bot's token. It's one long word with two dots in it, from the page Bot. The secret on the page OAuth2 is something else.",
    },
  ],

  // Finds out by itself what it can: which server and channel to use, and who else can read there. Where something is missing, it says
  // what, and waits for it if it can say so: Discord shows a token only once, so nobody should have to type it twice.
  // to, ms: as above, for tests.
  async check(values, { say, to = DISCORD, ms: times = {} } = {}) {
    const ms = { ...MS, ...times }, token = String(values.token || "").trim().replace(/^Bot /, "").replace(/^"(.*)"$/, "$1");
    const rest = new Rest({ token, to, ms }), life = (rest.life = new Life()), get = (path) => rest.call("GET", path), end = Date.now() + ms.wait;
    const when = async (find) => {
      for (let told = "", fails = 0; ; await life.pause(ms.poll)) {
        try {
          return await find();
        } catch (e) {
          if (told && (e.unsure || e.status === 429) && ++fails < 5) continue; // Discord has a moment's trouble while the person is busy
          if (!e.refused || !say || Date.now() > end) throw e;
          fails = 0;
          if (told === e.message) continue;
          told = e.message;
          for (const line of ["", told, "This goes on by itself once that's done. Ctrl+C stops."]) say(line);
        }
      }
    };
    try {
      const me = await get("/users/@me");
      const app = await when(async () => {
        const a = await get("/applications/@me"), page = `${PORTAL}/${a.id}`;
        if (a.interactions_endpoint_url) throw refusal(`This bot has what is pressed sent to an address, so it would never get here. Clear “Interactions Endpoint URL” at ${page}/information and save it, or make a bot for slash-rc alone.`);
        if (a.bot_require_code_grant) throw refusal(`Switch off “Requires OAuth2 Code Grant” at ${page}/bot and save it. With it, no link can let the bot into a server.`);
        if (Number(a.flags) & READS) return a;
        const b = await rest.call("PATCH", "/applications/@me", { flags: (Number(a.flags) & SWITCHES) | 1 << 19 }).catch((e) => { if (e.unsure || e.status === 401) throw e; });
        if (!(Number(b?.flags) & READS)) throw refusal(`Without a switch, the bot can't read what you write. Turn on “Message Content Intent” at ${page}/bot and save it.`);
        return b;
      });
      // The picture is a nicety, and Discord takes only a few changes of it.
      await Promise.allSettled([me.avatar || rest.call("PATCH", "/users/@me", { avatar: icon() }), app.icon || rest.call("PATCH", "/applications/@me", { icon: icon() })]);

      const team = await when(async () => {
        const all = list(await get("/users/@me/guilds"));
        if (!all.length) throw refusal(`Open this link and choose your server, to let the bot in:\n${invitation(app.id)}`);
        if (all.length === 1) return all[0].id;
        // In more than one: whichever has a channel for it, or else is the person's own, if only one is.
        const some = all.slice(0, 10), seen = await Promise.all(some.map(async ({ id }) => {
          const [guild, channels] = [await get(`/guilds/${id}`), await get(`/guilds/${id}/channels`)];
          return { id, own: guild.owner_id === app.owner?.id, named: list(channels).some((c) => c.type === 0 && c.name === "slash-rc") };
        }));
        const only = [seen.filter((g) => g.named), seen.filter((g) => g.own)].find((found) => found.length);
        if (only?.length === 1) return only[0].id;
        throw refusal(`The bot is in ${all.length} servers: ${some.map((g) => `“${g.name}”`).join(", ")}. Make a text channel called slash-rc in the one to use, or remove the bot from the others.`);
      });
      const spot = await when(() => survey(rest, { team, bot: me.id }));
      await rest.call("POST", `/applications/${app.id}/guilds/${team}/commands`, PAIR);
      if (say) for (const line of ["", `The bot is in “${spot.server}” and uses #${spot.title}. ${audience(spot, spot.owner === app.owner?.id)}`, ...(spot.noFiles ? [`It may not attach files there. ${NO_FILES(spot)}`] : []), ""]) say(line);
      return { token, bot: me.id, app: app.id, team, name: me.global_name || me.username, spot };
    } catch (e) {
      if (e.refused) throw e;
      if (e.status === 401) throw new Error("Discord doesn't know that token. A token works only until the next one is made: on the page Bot, choose Reset Token again and copy all of it.");
      throw new Error(e.code === "unreachable" ? "Discord can't be reached. Check this computer's internet connection." : `Discord didn't answer as it should (${e.code || e.name}). Wait a minute and try again.`);
    } finally {
      life.end();
    }
  },
};
