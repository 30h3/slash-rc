// Discord, on this machine and as strict as its documentation: the gateway, the requests, who may do what in a server, and what a person
// sees of a message. The people are in here as well: they write, press buttons, type the command, leave threads and tidy up. Whatever the
// bot does against a rule is put into `wrong`, which has to be empty at the end of every test.
import "./home.mjs";
import crypto from "node:crypto";
import http from "node:http";
import { kindOf } from "../../lib/kinds.mjs";
import { sleep, until } from "./daemon.mjs";

export const TOKEN = "not-a-real-bot.not-real.just-for-a-test", APP = "5001", BOT = "5002", HOME = "7001";
const person = (id, name, more = {}) => ({ id, username: name.toLowerCase(), global_name: name, ...more });
export const ADA = person("1001", "Ada"), EVE = person("1002", "Eve"), GUS = person("1003", "Gus", { guest: true }), ROB = person("1004", "Rob", { bot: true });

const B = { ADMIN: 1n << 3n, VIEW: 1n << 10n, SEND: 1n << 11n, ATTACH: 1n << 15n, HISTORY: 1n << 16n, MANAGE_THREADS: 1n << 34n, PUBLIC: 1n << 35n, PRIVATE: 1n << 36n, IN_THREADS: 1n << 38n };
const EVERYBODY = B.VIEW | B.SEND | B.HISTORY | B.PUBLIC | B.PRIVATE | B.IN_THREADS;
const INTENTS = 1 | 1 << 9 | 1 << 15, CONTENT = 1 << 19;
const FLAG = { embeds: 4, whisper: 64, silent: 4096, drawn: 32768 };
const UNTOLD = "words that are not to be shown or logged";
const SOON = "a new session too soon after the last", BACK = "back at once, after an invalid session";
export const CROSSED = [SOON, BACK]; // what two computers with the same bot can't help, because neither knows of the other

// Just enough of a WebSocket server for one client that sends whole texts.
class Wire {
  constructor(socket, key, { onText, onClose }) {
    Object.assign(this, { socket, open: true, code: 1006, left: Buffer.alloc(0) });
    const accept = crypto.createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.on("error", () => {});
    socket.on("close", () => { this.open = false; onClose(this.code); });
    socket.on("data", (d) => {
      let b = Buffer.concat([this.left, d]);
      while (b.length >= 6) {
        let n = b[1] & 127, at = 2;
        if (n === 126) { n = b.readUInt16BE(2); at = 4; } else if (n === 127) { n = Number(b.readBigUInt64BE(2)); at = 10; }
        if (b.length < at + 4 + n) break;
        const mask = b.subarray(at, at + 4), data = Buffer.from(b.subarray(at + 4, at + 4 + n)).map((x, i) => x ^ mask[i & 3]), op = b[0] & 15;
        b = b.subarray(at + 4 + n);
        if (op === 1) onText(data.toString());
        else if (op === 8) { this.code = data.length > 1 ? data.readUInt16BE(0) : 1005; this.end(this.code); }
      }
      this.left = b;
    });
  }
  frame(op, data) {
    const n = data.length, long = Buffer.alloc(8);
    long.writeBigUInt64BE(BigInt(n));
    const head = n < 126 ? Buffer.from([128 | op, n]) : n < 65536 ? Buffer.from([128 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([128 | op, 127]), long]);
    if (this.open && this.socket.writable) this.socket.write(Buffer.concat([head, data]));
  }
  text(s) { this.frame(1, Buffer.from(s)); }
  end(code) { this.frame(8, Buffer.from([code >> 8, code & 255])); this.socket.end(); }
  cut() { this.socket.destroy(); } // as when a network goes away
}

// ---- what a person sees. Discord's apps read Markdown in every text. This finds in it what they do, as far as Discord's help pages and
// the open copies of its reader agree, and where they differ, whatever finds more.

const PIECES = [
  ["box", /^```(?:([a-z0-9_+\-.#]+?)\n)?\n*([^\n][^]*?)\n*```/i, (m) => ({ lang: m[1] || "", text: m[2] })],
  ["heading", /^ *#{1,3} +([^\n]+)(?:\n|$)/, (m, deep) => ({ in: deep(m[1]) }), true],
  ["small", /^ *-# +([^\n]+)(?:\n|$)/, (m, deep) => ({ in: deep(m[1]) }), true],
  ["bullet", /^ *(?:[-*]|\d+\.) +(?=\S)/, () => ({}), true],
  ["text", /^\\([^0-9A-Za-z\s])/, (m) => ({ text: m[1] })],
  ["address", /^<([^: >]+:\/[^ >]+)>/, (m) => ({ text: m[1], quiet: true })],
  ["address", /^(?:https?|steam|discord):\/\/[^\s<]+[^<.,:;"'\]\s]/i, (m) => ({ text: m[0] })],
  ["link", /^\[((?:\[[^\]]*\]|[^[\]]|\](?=[^[]*\]))*)\]\(\s*(<?)((?:\([^)]*\)|[^\s\\()]|\\.)*?)>?(?:\s+['"]([^]*?)['"])?\s*\)/, (m, deep) => ({ in: deep(m[1]), to: m[3], quiet: !!m[2] })],
  ["mention", /^@(?:everyone|here)|^<(?:@[!&]?|#)\d+>|^<\/[^>\n]+:\d+>|^<id:\w+>/, (m) => ({ text: m[0] })],
  ["emoji", /^<a?:\w+:\d+>|^:[^\s:]+?(?:::skin-tone-\d)?:/, (m) => ({ text: m[0] })],
  ["time", /^<t:(-?\d+)(?::[a-z])?>/i, (m) => ({ text: m[0], at: Number(m[1]) * 1000 })],
  ["bold", /^\*\*((?:\\[^]|[^\\])+?)\*\*(?!\*)/, (m, deep) => ({ in: deep(m[1]) })],
  ["underlined", /^__((?:\\[^]|[^\\])+?)__(?!_)/, (m, deep) => ({ in: deep(m[1]) })],
  ["slanted", /^\b_((?:__|\\[^]|[^\\_])+?)_\b|^\*(?=\S)((?:\*\*|\s+(?:[^*\s]|\*\*)|[^\s*])+?)\*(?!\*)/, (m, deep) => ({ in: deep(m[1] || m[2]) })],
  ["struck", /^~~([^]+?)~~(?!_)/, (m, deep) => ({ in: deep(m[1]) })],
  ["hidden", /^\|\|([^]+?)\|\|/, (m, deep) => ({ in: deep(m[1]) })],
  ["code", /^(`+)([^]*?[^`])\1(?!`)/, (m) => ({ text: m[2] })],
];

export function view(src, { deep = false, quoted = false } = {}) {
  const out = [], text = (s) => { if (out.at(-1)?.type === "text") out.at(-1).text += s; else out.push({ type: "text", text: s }); };
  for (let at = 0; at < src.length;) {
    const rest = src.slice(at), fresh = !deep && (at === 0 || src[at - 1] === "\n"), long = fresh && !quoted && /^ *>>> ([^]*)/.exec(rest), some = fresh && !quoted && !long && /^ *> [^\n]*(?:\n *> [^\n]*)*\n?/.exec(rest);
    if (long || some) {
      out.push({ type: "quote", in: view(long ? long[1] : some[0].replace(/^ *> /gm, "").replace(/\n$/, ""), { quoted: true }) });
      at += (long || some)[0].length;
      continue;
    }
    const [type, re, make] = PIECES.find(([, r, , first]) => (!first || fresh) && r.test(rest)) || [];
    if (type) {
      const m = re.exec(rest), piece = make(m, (inner) => view(inner, { deep: true, quoted }));
      if (type === "text") text(piece.text);
      else out.push({ type, ...piece });
      at += m[0].length;
    } else {
      const run = (!fresh && /^[a-ce-gi-rt-z0-9 ]+/i.exec(rest)?.[0]) || rest[0]; // nothing begins at any of these
      text(run);
      at += run.length;
    }
  }
  return out;
}
export const all = (nodes) => nodes.flatMap((n) => [n, ...all(n.in || [])]);
const letters = (s) => s.replace(/\u200b/g, "").replace(/\u00a0/g, " "); // nobody sees a difference
const written = (nodes, names = {}) => nodes.map((n) => {
  const inner = () => written(n.in, names);
  switch (n.type) {
    case "text": case "code": case "address": case "emoji": return n.text;
    case "box": return `\n${n.text}\n`;
    case "quote": return `\n${inner().replace(/^/gm, "| ")}\n`;
    case "heading": case "small": return `${inner()}\n`;
    case "bullet": return "• ";
    case "mention": return names[n.text] || n.text;
    case "time": return "TIME";
    default: return inner();
  }
}).join("");

const every = (components) => (components || []).flatMap((c) => [c, ...every(c.components)]);
export const texts = (m) => [m.content, ...every(m.components).filter((c) => c.type === 10).map((c) => c.content)].filter(Boolean);
export const buttons = (m) => every(m.components).filter((c) => c.type === 2);
// The words of a message, line by line, its buttons in brackets, and what is attached to it.
export const look = (m) => [...texts(m).map((s) => written(view(s), { [`<@${ADA.id}>`]: "@Ada" })), ...buttons(m).map((b) => `[${b.label}${/:on$/.test(b.custom_id) ? " ✓" : ""}]`), ...(m.attachments || []).map((a) => `{${a.content_type.split("/")[0]} ${a.filename}}`)].join("\n").split("\n").map((l) => letters(l).trimEnd()).filter(Boolean).join("\n");
// What stands in boxes: commands, files, what is allowed for the session. To the letter.
export const boxes = (m) => texts(m).flatMap((s) => view(s)).filter((n) => n.type === "box" || n.type === "quote").map((n) => letters(n.type === "box" ? n.text : written(n.in)));

// What Discord wouldn't take in a message, and what would mean something that nobody meant.
const LIMIT = { words: 2000, all: 4000, components: 40, rows: 5, label: 80, value: 100 };
const IN = { top: [1, 9, 10, 12, 13, 14, 17], 17: [1, 9, 10, 12, 13, 14], 1: [2, 3, 5, 6, 7, 8] };
export function problems(m, files = 0) {
  const out = [], drawn = !!(m.flags & FLAG.drawn), parts = every(m.components), values = new Set(), said = texts(m);
  const walk = (c, inside) => {
    if (!(IN[inside] || []).includes(c.type)) out.push(`a component of type ${c.type} can't be there`);
    if (!drawn && c.type !== 1 && c.type !== 2) out.push("only rows of buttons go with ordinary words");
    if (c.type === 10 && !c.content) out.push("an empty text");
    if (c.type === 1 && !(c.components?.length >= 1 && c.components.length <= 5)) out.push("a row has one to five buttons");
    if (c.type === 17 && !(c.components?.length >= 1)) out.push("an empty frame");
    if (c.type === 2) {
      if (![1, 2, 3, 4].includes(c.style) || !c.label?.trim() || c.label.length > LIMIT.label) out.push("a button needs a style and a label of up to 80 characters");
      if (!c.custom_id || c.custom_id.length > LIMIT.value || values.has(c.custom_id)) out.push("a button needs a value of its own of up to 100 characters");
      values.add(c.custom_id);
    }
    for (const x of c.components || []) walk(x, c.type);
  };
  for (const c of m.components || []) walk(c, "top");
  if (parts.length > LIMIT.components) out.push("more than 40 components");
  if (!drawn && (m.components || []).length > LIMIT.rows) out.push("more than five rows");
  if (drawn ? said.join("").length > LIMIT.all : (m.content || "").length > LIMIT.words) out.push("too long");
  if (drawn && m.content) out.push("words beside components");
  if (!m.content?.trim() && !parts.length && !files) out.push("an empty message");
  for (const n of said.flatMap((s) => view(s).flatMap((x) => all([x]).map((y) => ({ ...y, small: x.type === "small" }))))) {
    if (n.type === "mention" && !(m.allowed_mentions?.users || []).some((id) => n.text === `<@${id}>`)) out.push(`a mention nobody meant: ${n.text}`);
    if (n.type === "emoji" || n.type === "hidden" || n.type === "underlined") out.push(`${n.type} that nobody meant: ${n.text || ""}`);
    if ((n.type === "address" || n.type === "link") && !n.quiet) out.push(`an address that Discord looks up: ${n.text || n.to}`);
    if (n.type === "time" && !n.small) out.push(`a time that nobody meant: ${n.text}`);
  }
  if (!(m.flags & FLAG.embeds)) out.push("previews aren't switched off");
  if (JSON.stringify(m.allowed_mentions?.parse) !== "[]") out.push("it doesn't say whom it may mention");
  return out;
}

function modalProblems(d) {
  const out = [], fits = (s, most) => typeof s === "string" && s.length >= 1 && s.length <= most;
  if (!fits(d?.custom_id, 100) || !fits(d.title, 45) || !(d.components?.length >= 1 && d.components.length <= 5)) out.push("a form needs a value, a title and one to five parts");
  for (const { type, label, description, component: c } of d?.components || []) {
    if (type !== 18 || !fits(label, 45) || (description !== undefined && !fits(description, 100))) out.push("a part of a form needs a label");
    if (c?.type !== 4 || !fits(c.custom_id, 100) || ![1, 2].includes(c.style) || !(c.max_length >= 1 && c.max_length <= 4000) || (c.value !== undefined && !fits(c.value, c.max_length)) || "label" in c) out.push("not a field that Discord knows");
  }
  return out;
}

// ---- the service

const no = (status, code, message = UNTOLD) => Object.assign(new Error(message), { status, code });
const digits = "(\\d+)";
const ROUTES = Object.entries({
  "GET /gateway/bot": "gateway", "GET /users/@me": "whoAmI", "PATCH /users/@me": "changeMe", "GET /users/@me/guilds": "guildsOf", "GET /applications/@me": "application", "PATCH /applications/@me": "changeApplication",
  "GET /guilds/:g": "guildOf", "GET /guilds/:g/channels": "channelsOf", "GET /guilds/:g/members/:u": "memberOf", "GET /guilds/:g/roles/member-counts": "countsOf",
  "GET /applications/:a/guilds/:g/commands": "commandsOf", "POST /applications/:a/guilds/:g/commands": "addCommand",
  "POST /channels/:c/threads": "makeThread", "PATCH /channels/:c": "changeThread", "PUT /channels/:c/thread-members/:u": "letIn",
  "GET /channels/:c/messages": "messagesOf", "POST /channels/:c/messages": "post", "PATCH /channels/:c/messages/:m": "change", "DELETE /channels/:c/messages/:m": "remove",
  "POST /interactions/:i/:t/callback": "respond", "POST /webhooks/:a/:t": "followUp",
}).map(([what, name]) => { const [method, path] = what.split(" "); return { method, name, re: new RegExp(`^${path.replace(/:[gucam]\b/g, digits).replace(/:[it]\b/g, "([\\w-]+)")}$`) }; });
const OPEN = new Set(["respond", "followUp"]); // whose address says who is asking

export class FakeDiscord {
  constructor(more = {}) {
    Object.assign(this, {
      token: TOKEN, skew: 0, beat: 45e3, deadline: 3000, apart: 60, reads: true, turns: true, counting: true, archives: true, twice: false, endpoint: null, grant: false, // what a test can change
      starts: { total: 1000, remaining: 1000, reset_after: 86400e3, max_concurrency: 1 }, most: 5, per: 250, old: 1000, names: 2, picky: null, mangle: null, lag: null, lose: null, down: 0, slow: [], mute: false, shut: "", resumes: true, early: false, final: 0, outage: false, boosts: false,
      wrong: [], log: [], lines: new Set(), sessions: new Map(), guilds: new Map(), commands: new Map(), interactions: new Map(), rooms: new Map(), rings: [], count: { identify: 0, resume: 0, tooMany: 0, refused: 0 }, n: 0, began: -Infinity, back: 0, told9: -Infinity, ...more,
    });
    this.home = this.addGuild(HOME, "Ada's den", ADA);
    this.invite(this.home);
  }

  static async start(t, more) {
    const f = new FakeDiscord(more);
    f.http = http.createServer((req, res) => { f.asked(req, res).catch((e) => { f.wrong.push(`the stand-in itself failed: ${e.stack}`); res.destroy(); }); });
    f.http.on("upgrade", (req, socket) => f.upgrade(req, socket));
    await new Promise((r) => { f.http.listen(0, "127.0.0.1", r); });
    f.host = `127.0.0.1:${f.http.address().port}`;
    t?.after(() => f.close());
    return f;
  }
  close() {
    this.http.close();
    this.http.closeAllConnections();
    for (const l of this.lines) l.wire.cut();
  }

  get to() {
    return { api: `http://${this.host}/api/v10`, serves: ({ protocol, host }) => protocol === "ws:" && host === this.host };
  }
  now() { return Date.now() + this.skew; }
  id(at = this.now()) { return String((BigInt(Math.floor(at)) - 1420070400000n) << 22n | BigInt(++this.n & 0x3fffff)); }
  time(id) { return Number(BigInt(id) >> 22n) + 1420070400000; }

  // ---- servers, their channels, and who may do what

  // others: how many more people are in it.
  addGuild(id, name, owner, { channels = ["general"], others = 0 } = {}) {
    const g = { id, name, owner_id: owner.id, roles: [{ id, name: "@everyone", permissions: String(EVERYBODY) }], members: new Map([[owner.id, { user: owner, roles: [], flags: 0 }]]), channels: channels.map((c, i) => ({ id: `${id}${10 + i}`, type: 0, name: c, position: i, permission_overwrites: [], nsfw: false })), threads: new Map(), in: false, others };
    g.system_channel_id = g.channels[0]?.id || null;
    this.guilds.set(id, g);
    return g;
  }
  // Somebody opens the link that lets the bot in.
  invite(g, permissions = "343597483008") {
    g.in = true;
    g.roles.push({ id: `${g.id}99`, name: "slash-rc", permissions, tags: { bot_id: BOT } });
    g.members.set(BOT, { user: { id: BOT, username: "slash-rc", global_name: null, bot: true }, roles: [`${g.id}99`], flags: 0 });
    this.dispatch("GUILD_CREATE", () => this.guildEvent(g));
  }
  kick(g = this.home) {
    g.in = false;
    g.members.delete(BOT);
    g.roles = g.roles.filter((r) => r.tags?.bot_id !== BOT);
    this.commands.delete(g.id);
    this.dispatch("GUILD_DELETE", () => ({ id: g.id }));
  }
  rights(g, user, channel) {
    const m = g.members.get(user), base = [g.id, ...(m?.roles || [])].map((id) => BigInt(g.roles.find((r) => r.id === id)?.permissions || 0)).reduce((a, b) => a | b, 0n);
    if (!m) return 0n;
    if (g.owner_id === user || base & B.ADMIN) return ~0n;
    let may = base;
    const o = (id) => channel.permission_overwrites.find((x) => x.id === id), apply = (some) => { may &= ~some.reduce((a, x) => a | BigInt(x.deny), 0n); may |= some.reduce((a, x) => a | BigInt(x.allow), 0n); };
    apply([o(g.id)].filter(Boolean));
    apply(m.roles.map(o).filter(Boolean));
    apply([o(user)].filter(Boolean));
    return may & B.VIEW ? may : 0n;
  }
  // A channel or a thread, if the bot may see it.
  reach(id) {
    for (const g of this.guilds.values()) {
      const thread = g.threads.get(id), channel = g.channels.find((c) => c.id === (thread?.parent_id || id));
      if (!channel) continue;
      const may = g.in ? this.rights(g, BOT, channel) : 0n;
      if (!(may & B.VIEW) || (thread && !thread.members.has(BOT) && !(may & B.MANAGE_THREADS))) throw no(403, 50001);
      return { g, thread, channel, may };
    }
    throw no(404, 10003);
  }
  guildEvent(g) {
    return { id: g.id, name: g.name, unavailable: false, owner_id: g.owner_id, member_count: g.members.size, roles: g.roles, channels: g.channels, threads: [...g.threads.values()].filter((x) => x.members.has(BOT) && !x.archived).map((x) => this.threadObject(x)), members: [] };
  }
  threadObject(x) {
    return { id: x.id, type: 12, guild_id: x.guild, parent_id: x.parent_id, name: x.name, owner_id: BOT, thread_metadata: { archived: x.archived, locked: x.locked, auto_archive_duration: x.duration, invitable: true } };
  }

  // ---- requests

  async asked(req, res) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bytes = Buffer.concat(chunks), form = /^multipart\/form-data;/.test(req.headers["content-type"]) && new Response(bytes, { headers: { "content-type": req.headers["content-type"] } }), raw = form ? "" : bytes.toString(), url = new URL(req.url, "http://x"), path = url.pathname.replace(/^\/api\/v10/, ""), bad = (what) => this.wrong.push(`${req.method} ${path}: ${what}`);
    const answer = (status, body, headers = {}) => {
      if (this.lose?.(req, body)) return res.destroy();
      if (status === 401 || status === 403) this.count.refused++;
      res.writeHead(status, { date: new Date(this.now()).toUTCString(), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers });
      return res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    await sleep(this.lag?.(req) || 0);
    if (this.down) return res.writeHead(this.down, { "content-type": "text/html" }).end(`<html>${UNTOLD}</html>`);
    const route = ROUTES.find((r) => r.method === req.method && r.re.test(path));
    if (!url.pathname.startsWith("/api/v10/") || !route) {
      bad("there is nothing like that");
      return answer(404, { code: 0, message: UNTOLD });
    }
    this.log.push({ what: route.name, path, at: Date.now() });
    if (!/^DiscordBot \(https:\/\/\S+, \d+\.\d+\.\d+\)$/.test(req.headers["user-agent"])) bad("it doesn't say what it is");
    if (raw && req.headers["content-type"] !== "application/json") bad("it doesn't say what it sends");
    if (!raw && !["GET", "DELETE"].includes(req.method) && (form ? !(req.headers["content-length"] > 0) : req.headers["content-length"] !== "0")) bad("no length");
    if (form && route.name !== "post") bad("no file goes there");
    if (req.url.includes(TOKEN.slice(0, 14))) bad("the token in an address");
    if (OPEN.has(route.name) && req.headers.authorization) bad("the token goes along, and isn't needed");
    if (!OPEN.has(route.name) && req.headers.authorization !== `Bot ${this.token}`) return answer(401, { message: UNTOLD, code: 0 });
    const headers = OPEN.has(route.name) ? {} : this.pace(route, path, bad);
    if (headers.over) return answer(429, headers.over, headers.said);
    try {
      if (bytes.length > 25 * 1024 ** 2) throw no(413, 40005);
      const files = form ? [...await form.formData()] : [], sent = files.findIndex(([k]) => k === "payload_json"), [[, json] = [, raw]] = sent < 0 ? [] : files.splice(sent, 1);
      const [status, body] = await this[route.name]({ ids: route.re.exec(path).slice(1), body: json ? JSON.parse(json) : {}, query: url.searchParams, bad, files });
      return answer(status, body, headers.said);
    } catch (e) {
      if (!e.status) throw e;
      return answer(e.status, { message: e.message, code: e.code, ...(e.more || {}) }, headers.said);
    }
  }

  // So many of a kind in so much time, for each channel or server.
  pace(route, path, bad) {
    const key = `${route.name} ${path.split("/")[2]}`, now = Date.now(), room = this.rooms.get(key) || { left: this.most, until: now + this.per, back: 0 };
    this.rooms.set(key, room);
    if (now >= room.until) Object.assign(room, { left: this.most, until: now + this.per });
    if (now < Math.max(room.back, this.back) - 3) bad("back before it was told to");
    const said = () => ({ "x-ratelimit-limit": String(this.most), "x-ratelimit-remaining": String(Math.max(0, room.left)), "x-ratelimit-reset-after": String(Math.max(0, room.until - now) / 1000), "x-ratelimit-bucket": crypto.createHash("sha1").update(route.name).digest("hex") });
    const over = (ms, global = false) => ({ over: { message: UNTOLD, retry_after: ms / 1000, global }, said: { ...said(), "retry-after": String(Math.ceil(ms / 1000)), ...(global ? { "x-ratelimit-global": "true" } : {}) } });
    const told = this.slow.findIndex((s) => !s.for || s.for === route.name); // a test says "slow down"
    if (told >= 0) {
      const { ms, global } = this.slow.splice(told, 1)[0];
      if (global) this.back = now + ms;
      else room.back = now + ms;
      return over(ms, global);
    }
    if (--room.left < 0) {
      this.count.tooMany++;
      room.back = room.until;
      return over(room.until - now);
    }
    return { said: said() };
  }

  gateway() { return [200, { url: `ws://${this.host}/gateway`, shards: 1, session_start_limit: { ...this.starts } }]; }
  whoAmI() { return [200, this.user()]; }
  user() { return { id: BOT, username: "slash-rc", global_name: null, bot: true, avatar: this.picture || null }; }
  application() {
    return [200, { id: APP, name: "slash-rc", icon: this.icon || null, flags: this.reads ? CONTENT : 0, flags_new: String(this.reads ? CONTENT : 0), bot_public: true, bot_require_code_grant: this.grant, interactions_endpoint_url: this.endpoint, owner: { id: ADA.id, username: "ada" } }];
  }
  changeApplication({ body, bad }) {
    const { flags, icon, ...rest } = body;
    if (Object.keys(rest).length) bad(`it changes ${Object.keys(rest)}`);
    if (icon) this.icon = this.image(icon, bad);
    if (flags !== undefined) {
      if (flags & ~(1 << 13 | 1 << 15 | CONTENT) || !(flags & CONTENT)) bad(`flags that a bot can't change: ${flags}`);
      if (!this.turns) throw no(403, 50013);
      this.reads = true;
    }
    return this.application();
  }
  changeMe({ body, bad }) {
    if (Object.keys(body).join() !== "avatar") bad(`it changes ${Object.keys(body)}`);
    this.picture = this.image(body.avatar, bad);
    return [200, this.user()];
  }
  image(data, bad) {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(data);
    if (!m || !Buffer.from(m[1], "base64").subarray(1, 4).equals(Buffer.from("PNG"))) bad("not a picture");
    return "a-picture";
  }

  server(id) {
    const g = this.guilds.get(id);
    if (!g?.in) throw no(404, 10004);
    return g;
  }
  guildsOf() { return [200, [...this.guilds.values()].filter((g) => g.in).map(({ id, name, owner_id }) => ({ id, name, owner: owner_id === BOT, permissions: "0" }))]; }
  guildOf({ ids: [id], query }) {
    const { name, owner_id, roles, system_channel_id, members, others } = this.server(id);
    return [200, { id, name, owner_id, roles, system_channel_id, ...(query.get("with_counts") === "true" ? { approximate_member_count: members.size + others } : {}) }];
  }
  channelsOf({ ids: [id] }) { const g = this.server(id); return [200, g.channels.filter((c) => this.rights(g, BOT, c) & B.VIEW)]; }
  memberOf({ ids: [id, user] }) {
    const m = this.server(id).members.get(user);
    if (!m) throw no(404, 10007);
    return [200, m];
  }
  countsOf({ ids: [id] }) {
    if (!this.counting) throw no(403, 50013);
    const g = this.server(id);
    return [200, Object.fromEntries(g.roles.filter((r) => r.id !== id).map((r) => [r.id, r.count ?? [...g.members.values()].filter((m) => m.roles.includes(r.id)).length]))];
  }
  commandsOf({ ids: [app, id], bad }) { if (app !== APP) bad("another application"); return [200, this.commands.get(this.server(id).id) || []]; }
  addCommand({ ids: [app, id], body, bad }) {
    if (app !== APP || !/^[-_a-z\d]{1,32}$/.test(body.name) || !(body.description?.length >= 1 && body.description.length <= 100) || body.type !== 1) bad("not a command");
    const g = this.server(id), others = (this.commands.get(g.id) || []).filter((c) => c.name !== body.name), made = { id: this.id(), ...body };
    this.commands.set(g.id, [...others, made]);
    return [201, made];
  }

  // ---- threads and messages

  makeThread({ ids: [id], body, bad }) {
    const { g, channel, thread, may } = this.reach(id);
    if (thread || channel.type !== 0) throw no(400, 50024);
    if (!(may & B.PRIVATE)) throw no(403, 50013);
    if (this.boosts) throw no(400, 50101);
    if (!(body.name?.trim() && body.name.length <= 100)) bad("a thread needs a name of up to 100 characters");
    if (body.type !== 12) bad("not a private thread");
    if (![60, 1440, 4320, 10080].includes(body.auto_archive_duration)) bad("not a time that Discord knows");
    if (this.picky?.(body.name)) throw no(400, 200001);
    const x = { id: this.id(), guild: g.id, parent_id: channel.id, name: body.name, members: new Set([BOT]), archived: false, locked: false, duration: body.auto_archive_duration, messages: [], renamed: 0 };
    g.threads.set(x.id, x);
    this.dispatch("THREAD_CREATE", () => ({ ...this.threadObject(x), newly_created: true }));
    return [201, this.threadObject(x)];
  }
  changeThread({ ids: [id], body, bad }) {
    const { thread: x } = this.reach(id);
    if (!x) { bad("a channel isn't the bot's to change"); throw no(403, 50013); }
    if (Object.keys(body).some((k) => k !== "archived" && k !== "name")) bad(`it changes ${Object.keys(body)}`);
    if (x.locked) throw no(403, 50013);
    if (body.archived === true && !this.archives) throw no(403, 50013);
    if (body.name !== undefined) {
      if (!(body.name.trim() && body.name.length <= 100)) bad("a thread needs a name of up to 100 characters");
      if (++x.renamed > this.names) throw Object.assign(no(429, 0), { more: { retry_after: 600, global: false } });
      x.name = body.name;
      this.put(x, this.message(x, this.user(), { type: 4, content: body.name }));
    }
    if (body.archived !== undefined) x.archived = body.archived;
    this.dispatch("THREAD_UPDATE", () => this.threadObject(x));
    return [200, this.threadObject(x)];
  }
  letIn({ ids: [id, user], bad }) {
    const { g, thread: x, may } = this.reach(id);
    if (!x) { bad("not a thread"); throw no(400, 50024); }
    if (!(may & B.IN_THREADS)) throw no(403, 50013);
    if (!g.members.has(user)) throw no(404, 10007);
    if (x.archived) throw no(400, 50083);
    this.join(x, g.members.get(user).user, this.user());
    return [204];
  }
  join(x, who, by) {
    if (x.members.has(who.id)) return;
    x.members.add(who.id);
    this.put(x, this.message(x, by, { type: 1, content: "", mentions: [who] }));
  }
  message(x, author, more) {
    return { id: this.id(), type: 0, channel_id: x.id, author, content: "", components: [], flags: 0, mentions: [], mention_channels: [], attachments: [], edits: 0, ...more };
  }
  // Where the bot may see it, it hears of it, before the request that did it is answered.
  put(x, m, more = {}) {
    x.messages.push(m);
    const { edits, allowed_mentions, nonce, was, ...rest } = m;
    if (x.members && !x.members.has(BOT)) return m;
    this.dispatch("MESSAGE_CREATE", () => ({ ...structuredClone(rest), guild_id: x.guild, ...(m.webhook_id || m.author.id === BOT ? {} : { member: { roles: [], flags: m.author.guest ? 1 << 4 : 0 } }), ...more }));
    return m;
  }
  thread(id) {
    const at = this.reach(id);
    if (!at.thread) { this.wrong.push("something outside of the threads"); throw no(403, 50013); }
    return at;
  }
  // As Discord keeps it: without space around it, and maybe without some characters.
  kept(body) {
    const mangle = this.mangle || ((s) => s), over = (c) => ({ ...c, ...(c.content ? { content: mangle(c.content) } : {}), ...(c.components ? { components: c.components.map(over) } : {}) });
    return { content: mangle((body.content || "").trim()), components: structuredClone(body.components || []).map(over), flags: body.flags || 0, allowed_mentions: body.allowed_mentions };
  }
  check(body, bad, known, files = 0) {
    for (const k of Object.keys(body)) if (!["content", "components", "flags", "allowed_mentions", ...known].includes(k)) bad(`it sends ${k}`);
    const found = problems(body, files);
    for (const p of found) bad(p);
    if (found.length) throw no(400, 50035);
    if (this.picky?.(texts(body).join("\n"))) throw no(400, 200000);
  }
  messagesOf({ ids: [id], query }) {
    const { thread: x, may } = this.thread(id), n = Number(query.get("limit") || 50);
    if (!(n >= 1 && n <= 100)) throw no(400, 50035);
    return [200, may & B.HISTORY ? x.messages.slice(-n).reverse().map(({ edits, was, ...m }) => m) : []];
  }
  // What came along with a message, each at the place that the message has for it.
  async attached(files, body, bad) {
    const all = body.attachments || [];
    if (all.length !== files.length || all.length > 10) bad(`${files.length} files, and ${all.length} in the message`);
    return Promise.all(all.map(async ({ id, filename, ...more }) => {
      const file = files.find(([k]) => k === `files[${id}]`)?.[1], bytes = file && Buffer.from(await file.arrayBuffer());
      if (Object.keys(more).length || !file || !filename) bad(`not a file: ${filename}`);
      if (bytes.length > 20 * 1024 ** 2) throw no(413, 40005);
      return { id: this.id(), filename: filename.replace(/[^\w.()-]/g, "_"), size: bytes.length, content_type: kindOf(bytes) || file.type || "application/octet-stream", url: "https://cdn.example.org/x", sum: crypto.createHash("sha256").update(bytes).digest("hex") };
    }));
  }
  async post({ ids: [id], body, bad, files = [] }) {
    const { g, thread: x, may } = this.thread(id);
    if (!(may & B.IN_THREADS) || (files.length && !(may & B.ATTACH))) throw no(403, 50013);
    if (x.locked) throw no(400, 160005);
    if (body.flags & ~(FLAG.embeds | FLAG.silent | FLAG.drawn)) bad(`flags ${body.flags}`);
    this.check(body, bad, ["nonce", "enforce_nonce", "message_reference", ...(files.length ? ["attachments"] : [])], files.length);
    if (typeof body.nonce !== "string" || body.nonce.length > 25 || body.enforce_nonce !== true) bad("nothing to tell a second try by");
    const same = x.messages.find((m) => m.nonce === body.nonce);
    if (same) return [200, same];
    const about = body.message_reference;
    if (about && about.fail_if_not_exists !== false && !x.messages.some((m) => m.id === about.message_id)) throw no(400, 50035);
    if (x.archived) {
      x.archived = false;
      this.dispatch("THREAD_UPDATE", () => this.threadObject(x));
    }
    const m = this.put(x, this.message(x, this.user(), { ...this.kept(body), attachments: await this.attached(files, body, bad), nonce: body.nonce, ...(about ? { type: 19, about: about.message_id } : {}) }));
    for (const who of [ADA, EVE]) if (x.members.has(who.id) && !(body.flags & FLAG.silent)) this.rings.push({ who: who.id, mention: (body.allowed_mentions.users || []).includes(who.id) && texts(body).some((s) => all(view(s)).some((n) => n.text === `<@${who.id}>`)), shows: body.content || "", m });
    await this.eager?.(m, g); // somebody is quick
    return [200, m];
  }
  mine(x, id) {
    const m = x.messages.find((y) => y.id === id);
    if (!m) throw no(404, 10008);
    if (m.author.id !== BOT || (m.type !== 0 && m.type !== 19)) throw no(403, 50005);
    if (x.archived) throw no(400, 50083);
    return m;
  }
  change({ ids: [id, which], body, bad }) {
    const { thread: x } = this.thread(id), m = this.mine(x, which);
    if (this.now() - this.time(m.id) > 3600e3 && --this.old < 0) throw Object.assign(no(429, 30046), { more: this.oldFor ? { retry_after: this.oldFor / 1000 } : {} });
    this.rewrite(m, body, bad);
    return [200, m];
  }
  rewrite(m, body, bad) {
    const was = m.flags & ~FLAG.whisper, set = body.flags ?? was;
    if ((was & ~set) || (set & ~was & ~(FLAG.drawn | FLAG.embeds))) bad(`flags that were ${was} and are to be ${set}`);
    if (set & FLAG.drawn && !(was & FLAG.drawn) && !(body.content === null && Array.isArray(body.embeds) && !body.embeds.length)) { bad("words left beside components"); throw no(400, 50035); }
    if (was & FLAG.drawn && ("content" in body || "embeds" in body)) { bad("words beside components"); throw no(400, 50035); }
    this.check({ ...body, components: body.components ?? m.components }, bad, ["embeds"]);
    m.was = [...(m.was || []), look(m)];
    Object.assign(m, this.kept({ ...body, components: body.components ?? m.components }), { edits: m.edits + 1 });
  }
  remove({ ids: [id, which] }) {
    const { thread: x } = this.thread(id), m = this.mine(x, which);
    x.messages.splice(x.messages.indexOf(m), 1);
    return [204];
  }

  // ---- presses, commands and forms

  async respond({ ids: [id, token], body: { type, data }, bad }) {
    const i = this.interactions.get(token);
    if (!i || i.id !== id || Date.now() - i.at > this.deadline) throw no(404, 10062);
    if (i.how) throw no(400, 40060);
    const about = i.type === 3 || i.type === 5;
    if (![4, 6, 7, 9].includes(type) || ((type === 6 || type === 7) && !about) || (type === 9 && i.type === 5)) { bad(`an answer of type ${type} to one of type ${i.type}`); throw no(400, 50035); }
    if (type === 9) for (const p of modalProblems(data)) bad(p);
    if (type === 4) {
      if (!(data.flags & FLAG.whisper)) bad("everybody would see it");
      this.check(data, bad, []);
      i.said.push(look(this.kept(data)));
    }
    if (type === 7) this.rewrite(i.message, data, bad);
    Object.assign(i, { how: type, ms: Date.now() - i.at, modal: type === 9 ? data : null });
    i.done();
    return [204];
  }
  followUp({ ids: [app, token], body, bad }) {
    const i = this.interactions.get(token);
    if (app !== APP) bad("another application");
    if (!i?.how || Date.now() - i.at > 900e3) throw no(404, 10015);
    if (!(body.flags & FLAG.whisper)) bad("everybody would see it");
    this.check(body, bad, []);
    i.said.push(look(this.kept(body)));
    return [200, { id: this.id() }];
  }

  // ---- the gateway

  upgrade(req, socket) {
    const url = new URL(req.url, "http://x"), line = { at: Date.now(), session: null, old: url.pathname.startsWith("/resume"), n: 0, sent: [] };
    if (Date.now() - this.told9 < 15) this.wrong.push(BACK);
    if (this.down || this.shut === "all" || (this.shut === "old" && line.old)) return socket.destroy();
    if (url.searchParams.get("v") !== "10" || url.searchParams.get("encoding") !== "json" || !/^\/(gateway|resume)\/$/.test(url.pathname)) this.wrong.push(`not the address to connect to: ${req.url}`);
    if (req.headers.authorization || req.url.includes(TOKEN.slice(0, 14))) this.wrong.push("the token in the open");
    line.wire = new Wire(socket, req.headers["sec-websocket-key"], { onText: (text) => this.told(line, text), onClose: (code) => this.closed(line, code) });
    line.say = (m) => line.wire.text(JSON.stringify(m));
    line.end = (code) => { line.over = true; line.wire.end(code); };
    this.lines.add(line);
    if (this.early) {
      this.early = false;
      return line.say({ op: 7, d: null });
    }
    line.say({ op: 10, d: { heartbeat_interval: this.beat } });
    return undefined;
  }
  closed(line, code) {
    this.lines.delete(line);
    line.code = code;
    if (!line.session) return;
    if (line.session.line === line) line.session.line = null;
    if ((code === 1000 || code === 1001) && !line.over) line.session.over = true;
  }
  told(line, text) {
    if (Buffer.byteLength(text) > 4096) this.wrong.push("more than 4096 bytes at once");
    if (++line.n > 110 && line.n / ((Date.now() - line.at) / 60e3) > 120 && this.beat > 1000) this.wrong.push("more than 120 messages in a minute");
    const { op, d } = JSON.parse(text), { session } = line;
    if (op === 1) {
      const known = line.sent.filter((x) => x.at < Date.now() - 1500).at(-1)?.s ?? null;
      if (session ? d > session.seq || d < known : d !== null) this.wrong.push(`a heartbeat that says ${d}, after ${known}`);
      (line.beats ??= []).push(Date.now());
      if (!this.mute) line.say({ op: 11, d: null });
    } else if (op === 2) this.identify(line, d);
    else if (op === 6) this.resume(line, d);
    else this.wrong.push(`an opcode that isn't needed: ${op}`);
  }
  identify(line, d) {
    this.count.identify++;
    if (line.old) this.wrong.push("a new session at the address for old ones");
    if (d.intents !== INTENTS) this.wrong.push(`intents ${d.intents}`);
    if (!d.properties?.os || !d.properties.browser || !d.properties.device) this.wrong.push("no properties");
    if (d.token !== this.token) return line.end(4004);
    if (this.starts.remaining-- <= 0) {
      this.wrong.push("too many new sessions: Discord ends the token");
      this.token = "another";
      return line.end(4004);
    }
    if (this.final) return line.end(this.final);
    if (!this.reads) return line.end(4014);
    if (Date.now() - this.began < this.apart - 5) {
      this.wrong.push(SOON);
      return this.invalid(line, false);
    }
    this.began = Date.now();
    const s = { id: `not-a-real-session-${++this.n}`, seq: 0, events: [], line, over: false, twice: this.twice };
    line.session = s;
    this.sessions.set(s.id, s);
    this.emit(s, "READY", { v: 10, user: this.user(), guilds: [...this.guilds.values()].filter((g) => g.in).map(({ id }) => ({ id, unavailable: true })), session_id: s.id, resume_gateway_url: `ws://${this.host}/resume`, application: { id: APP, flags: CONTENT } });
    if (!this.outage) for (const g of this.guilds.values()) if (g.in) this.emit(s, "GUILD_CREATE", this.guildEvent(g));
    return undefined;
  }
  resume(line, d) {
    this.count.resume++;
    const s = this.sessions.get(d.session_id);
    if (!line.old) this.wrong.push("an old session at the address for new ones");
    if (d.token !== this.token) return line.end(4004);
    if (this.resumes === "later") return this.invalid(line, true);
    if (!this.resumes || !s || s.over) {
      if (s) s.over = true;
      return this.invalid(line, false);
    }
    if (!(d.seq <= s.seq)) return line.end(4007);
    if (s.line && s.line !== line) s.line.end(4000);
    Object.assign(s, { line });
    line.session = s;
    for (const e of s.events) if (e.s > d.seq) this.send(s, e);
    this.emit(s, "RESUMED", {});
    return undefined;
  }
  // Whoever is told so has to wait a little.
  invalid(line, d) {
    this.told9 = Date.now();
    line.say({ op: 9, d });
  }
  send(s, e) {
    s.line?.say({ op: 0, ...e });
    s.line?.sent.push({ s: e.s, at: Date.now() });
  }
  emit(s, t, d) {
    const e = { t, s: ++s.seq, d };
    s.events.push(e);
    this.send(s, e);
  }
  dispatch(t, make) {
    for (const s of this.sessions.values()) {
      if (s.over) continue;
      const d = make();
      this.emit(s, t, d);
      if (s.twice && (t === "MESSAGE_CREATE" || t === "INTERACTION_CREATE")) this.emit(s, t, d);
    }
  }
  get up() { return [...this.sessions.values()].filter((s) => s.line && !s.over).length; }
  // What the other side does to a connection.
  drop(code = 0) { for (const l of [...this.lines]) if (code) l.end(code); else l.wire.cut(); }
  tell(op, d = null) { for (const l of this.lines) l.say({ op, d }); }
  // Each session is as good as never been.
  forget() { for (const s of this.sessions.values()) s.over = true; }
  // Once nothing has been asked of it for a while: how much was.
  async quiet(ms = 150) {
    for (let n = -1; n !== this.log.length; await sleep(ms)) n = this.log.length;
    return this.log.length;
  }

  // ---- the people

  threads(g = this.home) { return [...g.threads.values()]; }
  // What a person has before them in a thread: messages, not what Discord notes itself.
  in(x) { return x.messages.filter((m) => m.type === 0 || m.type === 19); }
  said(x) { return this.in(x).filter((m) => m.author.id === BOT).map(look); }

  // to: the message that it replies to.
  write(who, x, content, { to, ...more } = {}) {
    x.archived = false;
    if (x.members) this.join(x, who, who);
    const { edits, was, nonce, about, ...it } = to || {}, reply = to ? { type: 19, message_reference: { type: 0, message_id: to.id, channel_id: x.id, guild_id: x.guild }, referenced_message: it } : {};
    return this.put(x.messages ? x : Object.assign(x, { messages: [], guild: this.home.id }), this.message(x, who, { content, ...reply, ...more }), more.event);
  }
  // made: when, if not now. silent: nobody waits for an answer.
  async interact(who, x, more, { made = this.now(), silent = false } = {}) {
    const i = { id: this.id(made), token: `not-a-real-interaction-${++this.n}`, at: Date.now(), who, how: 0, ms: 0, said: [], ...more };
    // After a while a person reads that it failed.
    const answered = new Promise((r) => { const late = setTimeout(r, this.deadline); i.done = () => { clearTimeout(late); r(); }; });
    this.interactions.set(i.token, i);
    const { at, how, ms, said, done, who: _, message, shown = message, ...rest } = i;
    this.dispatch("INTERACTION_CREATE", () => ({ ...structuredClone(rest), application_id: APP, version: 1, guild_id: x.guild || this.home.id, channel_id: x.id, channel: { id: x.id }, ...(message ? { message: structuredClone(shown) } : {}), member: { user: who, roles: [], permissions: "0", flags: who.guest ? 1 << 4 : 0 } }));
    if (silent) i.done();
    else await answered;
    return i;
  }
  // shown: the message as it was when they pressed, if it has changed since.
  press(who, x, m, label, { shown = m, ...how } = {}) {
    const b = buttons(shown).find((c) => c.label === label || c.custom_id === label);
    if (!b) throw new Error(`there is no button ${label} in ${look(shown)}`);
    return this.interact(who, x, { type: 3, data: { component_type: 2, custom_id: b.custom_id }, message: m, shown }, how);
  }
  submit(who, x, i, value) {
    const [{ component: { custom_id } }] = i.modal.components;
    return this.interact(who, x, { type: 5, data: { custom_id: i.modal.custom_id, components: [{ type: 18, id: 1, component: { type: 4, id: 2, custom_id, value } }] }, message: i.message });
  }
  command(who, x = this.home.channels[0], name = "pair") {
    if (!(this.commands.get(this.home.id) || []).some((c) => c.name === name)) throw new Error(`there is no /${name}`);
    return this.interact(who, x, { type: 2, data: { id: "1", name, type: 1 } });
  }

  // The last message in a thread with this button.
  with(label, x) {
    return until(() => (x ? [x] : this.threads()).flatMap((y) => this.in(y)).findLast((m) => buttons(m).some((b) => b.label === label)), `a message with ${label}`);
  }
  leave(who, x) { x.members.delete(who.id); }
  archive(x, archived = true) { x.archived = archived; this.dispatch("THREAD_UPDATE", () => this.threadObject(x)); }
  rename(x, name) { x.name = name; this.dispatch("THREAD_UPDATE", () => this.threadObject(x)); }
  removeThread(x) {
    this.guilds.get(x.guild).threads.delete(x.id);
    this.dispatch("THREAD_DELETE", () => ({ id: x.id, guild_id: x.guild, parent_id: x.parent_id, type: 12 }));
  }
  removeChannel(c, g = this.home) {
    g.channels.splice(g.channels.indexOf(c), 1);
    for (const x of this.threads(g)) if (x.parent_id === c.id) g.threads.delete(x.id);
    this.dispatch("CHANNEL_DELETE", () => ({ id: c.id, type: 0, guild_id: g.id }));
  }
}
