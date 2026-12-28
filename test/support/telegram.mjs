// Telegram on this computer: the parts of its Bot API that slash-rc uses, as strict as core.telegram.org/bots/api (version 10.5, November
// 2026) and the source code of the real one say it is and, when a test wants it, as unreliable. What a client gets wrong is kept in `wrong`.
import "./home.mjs";
import crypto from "node:crypto";
import http from "node:http";
import { Chat } from "../../lib/chat/bridge.mjs";
import { Chats } from "../../lib/chat/index.mjs";
import { ChatStore } from "../../lib/chat/store.mjs";
import { Core } from "../../lib/core.mjs";
import * as kinds from "../../lib/kinds.mjs";
import { DEFAULTS, ensureHome } from "../../lib/paths.mjs";
import { sleep, tempDir, until } from "./daemon.mjs";

ensureHome();

export const TOKEN = "12345:not-a-real-token-not-a-real-token";
export const BOT = { id: 12345, is_bot: true, first_name: "slash-rc", username: "slash_rc_example_bot" };
export const ACCOUNT = { team: "telegram", bot: "12345", token: TOKEN, name: "slash-rc", username: "slash_rc_example_bot" };
export const ADA = { id: 1001, is_bot: false, first_name: "Ada", language_code: "en" };
export const EVE = { id: 1002, is_bot: false, first_name: "Eve", username: "eve_example" };

const COLORS = [7322096, 16766590, 13338331, 9367192, 16749490, 16478047];
const KINDS = ["message", "edited_message", "callback_query", "inline_query", "my_chat_member"];

// Which parameters each method takes, and of what type. "!": it needs that one.
const FILE = { chat_id: "integer!", message_thread_id: "integer", caption: "string", caption_entities: "array", disable_notification: "boolean" };
const METHODS = {
  getMe: {},
  getWebhookInfo: {},
  getUpdates: { offset: "integer", limit: "integer", timeout: "integer", allowed_updates: "array" },
  sendMessage: { chat_id: "integer!", message_thread_id: "integer", text: "string!", entities: "array", link_preview_options: "object", disable_notification: "boolean", reply_parameters: "object", reply_markup: "object" },
  editMessageText: { chat_id: "integer!", message_id: "integer!", text: "string!", entities: "array", link_preview_options: "object", reply_markup: "object" },
  sendPhoto: { ...FILE, photo: "file!" },
  sendVideo: { ...FILE, video: "file!", width: "integer", height: "integer", supports_streaming: "boolean" },
  sendAnimation: { ...FILE, animation: "file!", width: "integer", height: "integer" },
  sendDocument: { ...FILE, document: "file!", disable_content_type_detection: "boolean" },
  sendMediaGroup: { chat_id: "integer!", message_thread_id: "integer", media: "array!", disable_notification: "boolean" },
  sendChatAction: { chat_id: "integer!", message_thread_id: "integer", action: "string!" },
  answerCallbackQuery: { callback_query_id: "string!", text: "string", show_alert: "boolean" },
  createForumTopic: { chat_id: "integer!", name: "string!", icon_color: "integer" },
  editForumTopic: { chat_id: "integer!", message_thread_id: "integer!", name: "string" },
  deleteForumTopic: { chat_id: "integer!", message_thread_id: "integer!" },
  setMySettings: Object.fromEntries(["supports_inline_queries", "needs_inline_query_location", "can_join_groups", "can_read_all_group_messages", "can_connect_to_business", "can_manage_bots", "supports_guest_queries", "supports_join_request_queries", "has_topics_enabled", "allows_users_to_create_topics", "has_topic_sidebar", "can_communicate_with_bots"].map((k) => [k, "boolean"]).concat([["callback_query_mode", "string"]])),
  setMyCommands: { commands: "array!" },
  setMyDescription: { description: "string" },
  setMyShortDescription: { short_description: "string" },
  getUserProfilePhotos: { user_id: "integer!", limit: "integer" },
  setMyProfilePhoto: { photo: "object!" },
};
const kindOf = (v) => (Array.isArray(v) ? "array" : v instanceof Blob ? "file" : Number.isSafeInteger(v) ? "integer" : typeof v);
// What a file is that Telegram gets in each way: up to how many bytes, and what it says if it isn't.
const PHOTO = 10 * 1024 ** 2, OTHERS = 50 * 1024 ** 2;

class Refusal extends Error {
  constructor(status, description, more) { super(description); Object.assign(this, { status, more }); }
}
const no = (description) => { throw new Refusal(400, `Bad Request: ${description}`); };
const must = (ok, what) => { if (!ok) throw new Error(what); };
const only = (x, what, ...keys) => { for (const k of Object.keys(x)) must(keys.includes(k), `${what} has no "${k}"`); };

// ---- texts, as Telegram takes them in

// What it changes in a text without a word, and where each character of it is then.
function clean(text) {
  const at = [];
  let out = "";
  for (const c of text) {
    for (let i = 0; i < c.length; i++) at.push(out.length + i);
    if (/[\u2028-\u202e\u030a\u0333\u033f\r]/.test(c)) continue;
    out += /[\0-\x09\x0b-\x1f]/.test(c) ? " " : c;
  }
  at.push(out.length);
  return { out, at };
}

const splits = (text, i) => /[\ud800-\udbff]/.test(text[i - 1] || "") && /[\udc00-\udfff]/.test(text[i] || "");

function checkEntities(text, list) {
  for (const e of list) {
    must(["bold", "italic", "underline", "strikethrough", "blockquote", "code", "pre", "text_link", "date_time"].includes(e.type), `${e.type} isn't what a bot may use here`);
    only(e, e.type, "type", "offset", "length", ...({ text_link: ["url"], pre: ["language"], date_time: ["unix_time", "date_time_format"] }[e.type] || []));
    must(Number.isInteger(e.offset) && Number.isInteger(e.length) && e.offset >= 0 && e.length > 0 && e.offset + e.length <= text.length, "an entity outside of its text");
    if (splits(text, e.offset) || splits(text, e.offset + e.length)) no("entity begins in a middle of a UTF-16 symbol");
    must(text.slice(e.offset, e.offset + e.length).trim(), `${e.type} around nothing`);
    if (e.type === "text_link") must(/^https?:\/\/[^\s/]+\.\w/.test(e.url), `a link to ${e.url}`);
    if (e.type === "date_time") must(Number.isInteger(e.unix_time) && /^(r|w?[dD]?[tT]?)$/.test(e.date_time_format), "a time in a way that there isn't");
    if (e.language !== undefined) must(/^\S{1,30}$/.test(e.language), "a language");
  }
  const solid = (e) => e.type === "pre" || e.type === "code", around = (e) => ["bold", "italic", "underline", "strikethrough"].includes(e.type);
  for (const [i, a] of list.entries()) {
    for (const b of list.slice(i + 1)) {
      const [x, y] = [[a.offset, a.offset + a.length], [b.offset, b.offset + b.length]];
      if (x[1] <= y[0] || y[1] <= x[0]) continue;
      must((x[0] <= y[0] && y[1] <= x[1]) || (y[0] <= x[0] && x[1] <= y[1]), `${a.type} and ${b.type} overlap in part`);
      const quoted = a.type === "blockquote" || b.type === "blockquote";
      must(!(a.type === "blockquote" && b.type === "blockquote"), "a quotation in a quotation");
      must(quoted || (!solid(a) && !solid(b)), `${a.type} and ${b.type} can't be in each other`);
      must(quoted || around(a) || around(b), `${a.type} and ${b.type} can't be in each other`);
      must(a.type !== b.type, `${a.type} in ${b.type}`);
    }
  }
  if (list.length > 100) no("ENTITIES_TOO_LONG");
}

// What Telegram makes something to tap on by itself, by the rules in its source (MessageEntity.cpp). `ends`: what an address without https:// can end
// with, here only a few of some 1,400.
const ENDS = "भारत|ac|ae|ai|am|app|at|bar|be|biz|cc|ch|club|co|com|de|dev|do|edu|es|eu|fm|fr|gg|gov|id|in|info|io|is|it|java|la|link|live|md|me|ml|mk|mov|my|name|net|news|next|nl|no|one|online|org|page|ph|pl|pm|ps|pub|py|re|rs|run|se|sh|site|so|st|store|tf|to|tools|tv|uk|us|vc|world|ws|xyz|zip|zone";
const card = (s) => {
  const d = s.replace(/\D/g, ""), sum = [...d].reverse().reduce((n, c, i) => n + (i % 2 ? (c < 5 ? 2 * c : 2 * c - 9) : Number(c)), 0);
  return d.length >= 13 && d.length <= 19 && s.length < 2 * d.length && sum % 10 === 0 && (d[0] !== "4" || [13, 16, 18, 19].includes(d.length)) && (!/^5[1-5]|^2[2-7]\d\d/.test(d) || d.length === 16) && (!/^3[47]/.test(d) || d.length === 15);
};
const PATH = "(?:[/?#](?:[^\\s<>\"«»]*[^\\s<>\"«».:;,('?!`])?)?";
const PART = "(?:[\\w~\\ufeff-]|[^\\0-\\xbf\\s\\u2000-\\u200b\\u200e\\u200f\\u2016-\\u206f])"; // what a name between two dots can be made of
export function detect(text, entities, ends = ENDS) {
  const finders = [
    ["mention", /(?<![\w@])@\w{2,32}\b/g],
    ["bot_command", /(?<![\w/<>])\/\w{1,64}(?:@\w{3,32})?(?![\w/<>])/g],
    ["hashtag", /(?<![\p{L}\p{N}_\xb7\u200c\u0d80-\u0dff])#(?=[\p{N}_\xb7\u200c\u0d80-\u0dff]*\p{L})[\p{L}\p{N}_\xb7\u200c\u0d80-\u0dff]{1,256}(?![\p{L}\p{N}_\xb7\u200c\u0d80-\u0dff]*#)/gu],
    ["cashtag", /(?<![\w$])\$(?:1INCH|[A-Z]{1,8})(?![\w$])/g],
    ["bank_card_number", /(?<![\p{L}_.,+\d-])\d[\d -]{11,}\d(?![\p{L}_\d-])/gu],
    ["ton_address", /(?<![\w+/-])[EUk0][\w+/-]{47}(?![\w+/-])/g],
    ["url", new RegExp(`(?:tg|ton):\\/\\/[\\w-]{1,253}${PATH}`, "giu")],
    ["url", new RegExp(`(?:https?|(?<![st])ftp|tonsite):\\/\\/(?:[^\\s/@<>"«»()[\\]{}'\`]+@)?${PART}+(?:\\.${PART}+)+(?::\\d+)?${PATH}`, "giu")],
    ["email", /(?<![\w.+-])[\w.+-]+@(?:[\w-]+\.)+[a-z]{2,}(?![\w-])/gi],
    ["url", new RegExp(`(?<![\\p{L}\\p{N}@./#])(?<!${PART})(?:${PART}+\\.)+(?:${ends})(?!${PART})(?!\\.[\\p{L}\\p{N}])(?::\\d+)?${PATH}`, "giu")],
    ["url", /(?<![\w.@/#-])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\w.])/g],
    ["phone_number", /\+\d[\d ()-]{7,}\d/g],
  ];
  const all = finders.flatMap(([type, what]) => [...text.matchAll(what)].filter(([m]) => type !== "bank_card_number" || card(m)).map((m) => ({ type, offset: m.index, length: m[0].length })));
  let end = 0;
  const first = all.sort((a, b) => a.offset - b.offset || b.length - a.length).filter((e) => e.offset >= end && !!(end = e.offset + e.length));
  return first.filter((e) => !entities.some((x) => ["code", "pre", "text_link"].includes(x.type) && e.offset < x.offset + x.length && x.offset < e.offset + e.length));
}

function checkKeyboard(markup, least) {
  only(markup, "reply_markup", "inline_keyboard");
  const rows = markup.inline_keyboard, all = rows.flat();
  must(rows.length >= least, "a keyboard without buttons");
  must(Array.isArray(rows) && rows.every((r) => Array.isArray(r) && r.length >= 1 && r.length <= 8), "rows of 1 to 8 buttons");
  if (all.length > 100) no("reply markup is too long");
  for (const r of rows) {
    for (const b of r) {
      only(b, "a button", "text", "callback_data", "style");
      must(typeof b.text === "string" && b.text.trim() && b.text.isWellFormed(), "a button without words");
      must([...b.text].length <= Math.floor(36 / r.length) - (r.length > 1 ? 2 : 0), `"${b.text}" is cut off on a phone`);
      if (!(typeof b.callback_data === "string" && Buffer.byteLength(b.callback_data) >= 1 && Buffer.byteLength(b.callback_data) <= 64)) no("BUTTON_DATA_INVALID");
      must(b.style === undefined || ["danger", "success", "primary"].includes(b.style), "a button's style");
    }
  }
  must(new Set(all.map((b) => b.callback_data)).size === all.length, "two buttons that do the same");
}

// ---- the server

export class FakeTelegram {
  // second: how long one of Telegram's is here. skew: how far its clock is ahead. topics: whether the bot has them. lag: how often it still says the old
  // thing about that after a change. pace: what it puts up with between
  // two messages in a chat, once a few have come at once. most: bytes in one answer to getUpdates.
  static async start(options = {}) {
    const tg = new FakeTelegram(options);
    await new Promise((resolve) => { tg.server.listen(0, "127.0.0.1", resolve); });
    tg.url = `http://127.0.0.1:${tg.server.address().port}`;
    return tg;
  }

  constructor({ second = 20, skew = 0, topics = true, pace = 20, most = 4e6, picture = false, webhook = "" } = {}) {
    Object.assign(this, { second, skew, pace, most, picture, webhook, token: TOKEN, down: false, lag: 0, me: { ...BOT, has_topics_enabled: topics, allows_users_to_create_topics: true, can_join_groups: true } });
    Object.assign(this, { chats: new Map(), queue: [], waiting: null, asked: null, kinds: null, faults: [], queries: new Map(), n: 100, update: 5000 });
    Object.assign(this, { wrong: [], calls: [], tooFast: 0, slow: 0, confirmed: 0, profile: {}, late: 60 });
    this.server = http.createServer((req, res) => { this.serve(req, res).catch((e) => { this.wrong.push(`${req.url.split("/").pop()}: ${e.stack}`); res.destroy(); }); });
  }

  close() {
    this.server.close();
    this.server.closeAllConnections();
  }

  now() { return Date.now() + this.skew; }

  // So much time goes by: on its clock, and since it was last sent something.
  later(ms) {
    this.skew += ms;
    for (const chat of this.chats.values()) chat.due = -Infinity;
  }

  count(method) { return this.calls.filter((c) => c.method === method).length; }

  // The next `times` calls of a method go wrong: "cut" (the connection ends before anything is done), "lost" (it's done, but the answer doesn't
  // arrive), "late" (the answer is on its way for `late` ms), "silent" (nobody answers), a promise that it waits for, or what Telegram says: [429, "Too
  // Many Requests: retry after 1", { parameters: { retry_after: 1 } }]. After "slow down", nothing may be sent for that long but what was on its way.
  fault(method, how, times = 1) { for (let i = 0; i < times; i++) this.faults.push({ method, how }); }
  slowDown(method, seconds, times = 1) { this.fault(method, [429, `Too Many Requests: retry after ${seconds}`, { parameters: { retry_after: seconds } }], times); }

  async serve(req, res) {
    const parts = [];
    req.on("error", () => {});
    for await (const p of req) parts.push(p);
    const [, token, method] = /^\/bot([^/]*)\/(\w+)$/.exec(req.url) || [], raw = Buffer.concat(parts);
    if (this.down) return void res.destroy();
    const say = (status, out, date = this.now()) => {
      if (res.destroyed) return;
      res.writeHead(status, { "content-type": "application/json", date: new Date(date).toUTCString() });
      res.end(JSON.stringify(out));
    };
    if (!/^\d+:[\w-]{30,}$/.test(token || "")) return say(404, { ok: false, error_code: 404, description: "Not Found" });
    if (token !== this.token) return say(401, { ok: false, error_code: 401, description: "Unauthorized" });
    const at = this.faults.findIndex((f) => f.method === method), how = at < 0 ? null : this.faults.splice(at, 1)[0].how;
    const call = { method, at: performance.now(), how: typeof how === "string" ? how : how?.[0] };
    this.calls.push(call);
    if (how === "cut") return void res.destroy();
    if (how === "silent") return undefined;
    if (how instanceof Promise) await how;
    try {
      if (Array.isArray(how)) {
        if (how[0] === 429 && method !== "sendChatAction") this.hush = { from: performance.now() + 30, until: performance.now() + how[2].parameters.retry_after * this.second };
        throw new Refusal(...how);
      }
      const args = (call.args = await this.read(req, raw, method)), result = await this[method](args, res);
      if (how === "lost") return void res.destroy();
      const date = this.now();
      if (how === "late") await sleep(this.late);
      return say(200, { ok: true, result }, date);
    } catch (e) {
      call.failed = e.message;
      if (how === "lost") return void res.destroy();
      if (e instanceof Refusal) return say(e.status, { ok: false, error_code: e.status, description: e.message, ...e.more });
      this.wrong.push(`${method}: ${e.message}`);
      return say(400, { ok: false, error_code: 400, description: "Bad Request: something this stand-in doesn't want to see" });
    }
  }

  // The parameters of a call, each of the type that it has to have.
  async read(req, raw, method) {
    const takes = METHODS[method], type = req.headers["content-type"] || "";
    must(takes, `there's no use for ${method}`);
    must(req.method === "POST" && !JSON.stringify(req.headers).includes(this.token) && !raw.includes(this.token), "the token goes into the address, and only there");
    let args;
    if (type.startsWith("multipart/form-data")) {
      must(req.headers["content-length"], "a form without its length");
      if (raw.length > OTHERS + 1e6) throw new Refusal(413, "Request Entity Too Large");
      const form = [...await new Response(raw, { headers: { "content-type": type } }).formData()], as = (k) => (takes[k] || "").replace("!", "");
      // Everything in a form is a string, or a file. What Telegram wants as another type is JSON there.
      const read = (k, v) => { if (as(k) === "string") return v; must(!/^"/.test(v), `${k} is a string in a string`); return JSON.parse(v); };
      this.files = Object.fromEntries(form.filter(([k, v]) => typeof v !== "string" && as(k) !== "file"));
      args = Object.fromEntries(form.filter(([k, v]) => typeof v === "string" || as(k) === "file").map(([k, v]) => [k, typeof v === "string" ? read(k, v) : v]));
    } else {
      must(type === "application/json", `content-type: ${type}`);
      args = JSON.parse(raw);
    }
    only(args, method, ...Object.keys(takes));
    for (const [k, t] of Object.entries(takes)) must(args[k] === undefined ? !t.endsWith("!") : kindOf(args[k]) === t.replace("!", ""), `${method} wants ${k} as ${t}, not ${JSON.stringify(args[k])}`);
    return args;
  }

  // ---- what happens, and who asks for it

  news(kind, what) {
    if (this.kinds && !this.kinds.includes(kind)) return undefined;
    const u = { update_id: ++this.update, [kind]: what };
    this.queue.push(u);
    this.waiting?.look();
    return u;
  }

  getUpdates({ offset = 0, limit = 100, timeout = 0, allowed_updates }, res) {
    if (this.webhook) throw new Refusal(409, "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first");
    must(offset >= 0 && limit >= 1 && limit <= 100 && timeout >= 0 && timeout <= 50, "getUpdates: a limit of 1 to 100, and up to 50 seconds");
    if (allowed_updates) {
      must(allowed_updates.every((k) => KINDS.includes(k)), `allowed_updates: ${allowed_updates}`);
      this.kinds = allowed_updates;
    }
    this.waiting?.end(new Refusal(409, "Conflict: terminated by other getUpdates request; make sure that only one bot instance is running"));
    if (offset) {
      for (const u of this.queue.filter((x) => x.update_id < offset)) this.onConfirm?.(u);
      this.queue = this.queue.filter((u) => u.update_id >= offset);
      this.confirmed = Math.max(this.confirmed, offset - 1);
    }
    // Whoever asks for the same twice in a moment gets one thing at a time and, if they don't want to wait, has to.
    const now = performance.now(), since = this.asked?.offset === offset ? now - this.asked.at : Infinity;
    this.asked = { offset, at: now };
    const most = since < 0.5 * this.second ? 1 : limit, wait = since < 3 * this.second && timeout < 3 ? 3 : timeout;
    const took = () => {
      const out = [];
      let size = 0;
      for (const u of this.queue) {
        size += Buffer.byteLength(JSON.stringify(u));
        if (out.length === most || (out.length && size > this.most)) break;
        out.push(u);
      }
      return structuredClone(out);
    };
    return new Promise((resolve, reject) => {
      const done = (what, out) => { clearTimeout(timer); if (this.waiting === w) this.waiting = null; what(out); };
      const w = { look: () => { if (this.queue.length) done(resolve, took()); }, end: (e) => done(reject, e) };
      const timer = setTimeout(() => done(resolve, took()), wait * this.second);
      this.waiting = w;
      res.on("close", () => { if (this.waiting === w) done(resolve, []); });
      w.look();
    });
  }

  // ---- messages

  chat(id) {
    const chat = this.chats.get(id);
    if (!chat) no("chat not found");
    if (chat.blocked) throw new Refusal(403, "Forbidden: bot was blocked by the user");
    return chat;
  }

  // Telegram's own limit: about one a second, and a few at once.
  flood(chat) {
    const now = performance.now(), { from, until: end } = this.hush || {};
    if (now > from && now < end - 1) {
      this.tooFast++;
      throw new Refusal(429, "Too Many Requests: retry after 1", { parameters: { retry_after: 1 } });
    }
    chat.due = Math.max(chat.due, now - 4 * this.pace) + this.pace;
    if (chat.due <= now) return;
    this.tooFast++;
    throw new Refusal(429, "Too Many Requests: retry after 1", { parameters: { retry_after: 1 } });
  }

  topic(chat, id) {
    if (id !== undefined && !(this.me.has_topics_enabled && chat.topics.has(id))) no("message thread not found");
    return id;
  }

  // Text and entities as they arrive, or a refusal.
  text(text, entities = [], empty = false) {
    must(text.isWellFormed(), "Strings must be encoded in UTF-8");
    checkEntities(text, entities);
    const { out, at } = clean(text), moved = entities.map((e) => ({ ...e, offset: at[e.offset], length: at[e.offset + e.length] - at[e.offset] }));
    if (!empty && !out.trim()) no("message text is empty");
    if (out.length > 4096) no("message is too long");
    return { text: out.trimEnd(), entities: moved, taps: detect(out, moved) };
  }

  look(link) {
    must(link?.is_disabled === true && Object.keys(link).length === 1, "Telegram would fetch what is linked");
  }

  add(chat, from, topic, more) {
    const m = { message_id: ++this.n, from, chat: { id: chat.id, type: "private", first_name: chat.who.first_name }, date: Math.floor(this.now() / 1000), ...(topic ? { message_thread_id: topic, is_topic_message: true } : {}), ...more };
    chat.messages.set(m.message_id, m);
    return m;
  }

  // What others see of a message. The rest is for the tests.
  sent(m) {
    const { taps, edits, silent, sum, ...rest } = m;
    return structuredClone(rest);
  }

  // ---- pictures, films and files

  // A file as it is in a message then, or a refusal.
  async file(kind, file, { width, height } = {}) {
    const bytes = Buffer.from(await file.arrayBuffer()), type = kinds.kindOf(bytes), shape = kinds.shapeOf(type, bytes), id = { file_id: `f${++this.n}`, file_unique_id: `u${this.n}`, file_size: bytes.length };
    must(file.name && !/["\0-\x1f]/.test(file.name), "a file has a name");
    if (!bytes.length) no("file must be non-empty");
    if (bytes.length > (kind === "photo" ? PHOTO : OTHERS)) no(`file is too big`);
    const sum = crypto.createHash("sha256").update(bytes).digest("hex"), named = { file_name: file.name, mime_type: file.type || "application/octet-stream" };
    if (kind === "document") return { sum, document: { ...id, ...named } };
    if (kind === "video") {
      must(type === "video/mp4", "a film that Telegram's apps play is an MP4");
      return { sum, video: { ...id, ...named, width: width || 0, height: height || 0, duration: 0 } };
    }
    if (kind === "animation") {
      must(type === "image/gif" || type === "video/mp4", "an animation is a GIF, or an MP4");
      return { sum, animation: { ...id, ...named, width: width || shape?.w || 0, height: height || shape?.h || 0, duration: 0 }, document: { ...id, ...named } };
    }
    must(type !== "image/gif", "a GIF stands still as a photo");
    if (!/^image\//.test(type) || !shape) no("IMAGE_PROCESS_FAILED");
    if (shape.w + shape.h > 10000 || Math.max(shape.w, shape.h) > 20 * Math.min(shape.w, shape.h)) no("PHOTO_INVALID_DIMENSIONS");
    return { sum, photo: [{ ...id, width: shape.w, height: shape.h }] };
  }

  // The words that go with one, or a refusal.
  caption(text = "", entities = []) {
    must(text.isWellFormed(), "Strings must be encoded in UTF-8");
    must(text || !entities.length, "looks of no text");
    if (!text) return {};
    checkEntities(text, entities);
    const { out, at } = clean(text), moved = entities.map((e) => ({ ...e, offset: at[e.offset], length: at[e.offset + e.length] - at[e.offset] }));
    if (out.length > 1024) no("message caption is too long");
    return { caption: out.trimEnd(), caption_entities: moved, taps: detect(out, moved) };
  }

  async one(kind, { chat_id, message_thread_id, caption, caption_entities, disable_notification = false, supports_streaming, ...more }) {
    const chat = this.chat(chat_id), topic = this.topic(chat, message_thread_id), words = this.caption(caption, caption_entities), file = await this.file(kind, more[kind], more);
    must(kind !== "video" || supports_streaming, "a film that can only be seen once all of it has arrived");
    must(kind !== "document" || more.disable_content_type_detection || !/^(image|audio)\//.test(more.document.type), "a picture would become a sticker, and a sound music");
    this.flood(chat);
    chat.typing.delete(topic || 0);
    return this.sent(this.add(chat, this.bot(), topic, { ...file, ...words, edits: 0, silent: disable_notification }));
  }
  sendPhoto(args) { return this.one("photo", args); }
  sendVideo(args) { return this.one("video", args); }
  sendAnimation(args) { return this.one("animation", args); }
  sendDocument(args) { return this.one("document", args); }

  // An album: photos and films, or only files.
  async sendMediaGroup({ chat_id, message_thread_id, media, disable_notification = false }) {
    const chat = this.chat(chat_id), topic = this.topic(chat, message_thread_id), { files } = this, used = new Set(), all = [];
    must(media.length >= 2 && media.length <= 10, "an album has 2 to 10 items");
    for (const { type, media: from, caption, caption_entities, ...more } of media) {
      only(more, `InputMedia ${type}`, ...({ photo: [], video: ["width", "height", "supports_streaming"], document: ["disable_content_type_detection"] }[type] || ["nothing"]));
      const [, name] = /^attach:\/\/(\w+)$/.exec(from) || [];
      must(files[name] && !used.has(name), `${from} isn't in the form`);
      used.add(name);
      all.push({ ...await this.file(type, files[name], more), ...this.caption(caption, caption_entities) });
    }
    must(used.size === Object.keys(files).length, "a file that nobody asked for");
    if (all.some((x) => x.document) && !all.every((x) => x.document)) no("can't mix documents with other media types");
    this.flood(chat);
    chat.typing.delete(topic || 0);
    return all.map((x) => this.sent(this.add(chat, this.bot(), topic, { ...x, media_group_id: `g${this.n}`, edits: 0, silent: disable_notification })));
  }

  sendMessage({ chat_id, message_thread_id, text, entities, link_preview_options, disable_notification = false, reply_parameters, reply_markup }) {
    const chat = this.chat(chat_id);
    this.look(link_preview_options);
    if (reply_markup) checkKeyboard(reply_markup, 1);
    if (reply_parameters) {
      only(reply_parameters, "reply_parameters", "message_id", "allow_sending_without_reply");
      if (!chat.messages.has(reply_parameters.message_id) && !reply_parameters.allow_sending_without_reply) no("message to be replied not found");
    }
    const topic = this.topic(chat, message_thread_id), what = this.text(text, entities);
    this.flood(chat);
    chat.typing.delete(topic || 0);
    return this.sent(this.add(chat, this.bot(), topic, { ...what, edits: 0, silent: disable_notification, ...(reply_markup ? { reply_markup } : {}), ...(reply_parameters ? { reply_to_message: { message_id: reply_parameters.message_id } } : {}) }));
  }

  editMessageText({ chat_id, message_id, text, entities, link_preview_options, reply_markup }) {
    const chat = this.chat(chat_id), m = chat.messages.get(message_id);
    this.look(link_preview_options);
    if (reply_markup) checkKeyboard(reply_markup, 0);
    if (!m) no("message to edit not found");
    if (m.from.id !== BOT.id) no("message can't be edited");
    // What becomes of the buttons if nothing is said about them isn't documented, so here they stay.
    const what = this.text(text, entities), markup = !reply_markup ? m.reply_markup : reply_markup.inline_keyboard.length ? reply_markup : undefined, all = (x, k) => JSON.stringify([x.text, x.entities, k]);
    this.flood(chat);
    if (all(what, markup) === all(m, m.reply_markup)) no("message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message");
    Object.assign(m, what, { reply_markup: markup, edits: m.edits + 1 });
    return this.sent(m);
  }

  // "typing…", which goes away after five seconds, or with the bot's next message.
  sendChatAction({ chat_id, message_thread_id, action }) {
    const chat = this.chat(chat_id), topic = this.topic(chat, message_thread_id) || 0;
    must(action === "typing", "an action");
    chat.typing.set(topic, performance.now() + 5 * this.second);
    return true;
  }

  typing(who, topic) { return (this.chats.get(who.id)?.typing.get(topic) || 0) > performance.now(); }

  createForumTopic({ chat_id, name, icon_color }) {
    const chat = this.chat(chat_id);
    must(name.length <= 128 && name.trim() && name === name.trim() && !/[\0-\x1f]/.test(name), "a topic's name has 1 to 128 characters");
    must(icon_color === undefined || COLORS.includes(icon_color), "icon_color");
    if (!this.me.has_topics_enabled) no("the chat is not a forum");
    this.flood(chat);
    const m = this.add(chat, this.bot(), 0, { is_topic_message: true, forum_topic_created: { name, icon_color } });
    m.message_thread_id = m.message_id;
    chat.topics.set(m.message_id, { name, icon_color });
    this.news("message", this.sent(m));
    return { message_thread_id: m.message_id, name, icon_color };
  }

  editForumTopic({ chat_id, message_thread_id, name = "" }) {
    const chat = this.chat(chat_id), t = chat.topics.get(message_thread_id);
    must(name.length <= 128 && name.trim(), "a topic's name has 1 to 128 characters");
    if (!this.me.has_topics_enabled) no("the chat is not a forum");
    if (!t) no("message thread not found");
    this.flood(chat);
    if (t.name === name) no("TOPIC_NOT_MODIFIED");
    t.name = name;
    this.news("message", this.sent(this.add(chat, this.bot(), message_thread_id, { forum_topic_edited: { name } })));
    return true;
  }

  deleteForumTopic({ chat_id, message_thread_id }) {
    const chat = this.chat(chat_id);
    if (!this.me.has_topics_enabled) no("the chat is not a forum");
    this.flood(chat);
    if (!chat.topics.has(message_thread_id)) no("TOPIC_ID_INVALID");
    this.deletes({ id: chat_id }, message_thread_id);
    return true;
  }

  answerCallbackQuery({ callback_query_id, text = "", show_alert = false }) {
    const q = this.queries.get(callback_query_id);
    must(text.length <= 200, "a notification has up to 200 characters");
    if (!q || q.answer || this.now() - q.date > 30e3) no("query is too old and response timeout expired or query ID is invalid"); // after how long isn't documented
    q.answer = { text, show_alert, after: performance.now() - q.at };
    if (q.answer.after > 1000) this.slow++;
    return true;
  }

  // ---- the bot itself

  bot() { return { id: BOT.id, is_bot: true, first_name: this.me.first_name, username: this.me.username }; }
  getMe() {
    const { old } = this;
    return { ...this.me, ...(old && old.left-- > 0 ? { has_topics_enabled: old.has_topics_enabled } : {}) };
  }

  getWebhookInfo() { return { url: this.webhook, has_custom_certificate: false, pending_update_count: this.queue.length }; }
  getUserProfilePhotos({ user_id }) { must(user_id === BOT.id, "somebody else's pictures"); return { total_count: this.picture ? 1 : 0, photos: this.picture ? [[]] : [] }; }
  setMySettings(args) {
    const { has_topics_enabled: had } = this.me;
    Object.assign(this.me, args);
    if (this.lag && had !== this.me.has_topics_enabled) this.old = { left: this.lag, has_topics_enabled: had };
    return true;
  }
  setMyDescription({ description }) { must(description.length <= 512, "a description has up to 512 characters"); this.profile.description = description; return true; }
  setMyShortDescription({ short_description: s }) { must(s.length <= 120, "a short description has up to 120 characters"); this.profile.short = s; return true; }

  setMyCommands({ commands }) {
    for (const c of commands) must(/^[a-z0-9_]{1,32}$/.test(c.command) && c.description.length >= 1 && c.description.length <= 256, "a command");
    this.profile.commands = commands;
    return true;
  }

  async setMyProfilePhoto({ photo }) {
    const file = this.files?.[/^attach:\/\/(\w+)$/.exec(photo.photo)?.[1]];
    must(photo.type === "static" && file, "a picture comes along with the call");
    must(Buffer.from(await file.arrayBuffer()).subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])), "a picture is a JPEG");
    this.picture = true;
    return true;
  }

  // ---- what people do. Nobody can be written to before they have written themselves.

  chatOf(who) {
    if (!this.chats.has(who.id)) this.chats.set(who.id, { id: who.id, who, topics: new Map(), messages: new Map(), typing: new Map(), due: -Infinity, blocked: false });
    return this.chats.get(who.id);
  }

  says(who, text, { topic = 0, to, ...more } = {}) {
    const chat = this.chatOf(who);
    const m = this.add(chat, { ...who }, topic, { ...(text === null ? {} : { text }), ...(to ? { reply_to_message: this.sent(to) } : {}), ...more });
    this.news("message", this.sent(m));
    return m;
  }

  // The button with this label, as the message is now, or whatever `data` a modified app sends. Returns the query, which gets its `answer`.
  presses(who, message, label, { data, ...more } = {}) {
    const all = (message.reply_markup?.inline_keyboard || []).flat(), b = data ? { callback_data: data } : all.find((x) => x.text === label);
    if (!b) throw new Error(`no "${label}" in ${all.map((x) => x.text).join(", ") || "nothing"}`);
    const q = { id: String(700000 + ++this.n), from: { ...who }, message: this.sent(message), chat_instance: "1", data: b.callback_data, ...more };
    this.queries.set(q.id, q);
    Object.assign(q, { at: performance.now(), date: this.now() });
    const { at, date, ...out } = q;
    q.update = this.news("callback_query", structuredClone(out));
    return q;
  }

  // A topic goes, with all that is in it. The bot isn't told.
  deletes(who, topic) {
    const chat = this.chats.get(who.id);
    chat.topics.delete(topic);
    for (const [id, m] of chat.messages) if (m.message_thread_id === topic) chat.messages.delete(id);
  }

  // ---- what people see

  all(who, topic) { return [...(this.chats.get(who.id)?.messages.values() || [])].filter((m) => topic === undefined || (m.message_thread_id || 0) === topic); }
  bots(who, topic) { return this.all(who, topic).filter((m) => m.from.id === BOT.id && m.text !== undefined); }
  // What has something else than text in it, each as somebody sees it: "photo 60x90: Home".
  things(who, topic) { return this.all(who, topic).filter((m) => m.from.id === BOT.id && m.sum).map(thing); }
  // The topic of a session, by its name.
  topicOf(who, name) { return [...(this.chats.get(who.id)?.topics || [])].findLast(([, t]) => t.name === name)?.[0]; }
  find(who, match, topic) { return this.bots(who, topic).findLast((m) => match.test(m.text)); }
  wait(who, match, topic) { return until(() => this.find(who, match, topic), `${match} in the chat; there is: ${this.bots(who).map((m) => m.text).join(" | ").slice(0, 1500)}`); }
}

const cutOut = (m, e) => m.text.slice(e.offset, e.offset + e.length);
export const buttons = (m) => (m.reply_markup?.inline_keyboard || []).map((r) => r.map((b) => b.text).join(" | "));
// What is in fixed-width letters, each piece as it is.
export const mono = (m) => m.entities.filter((e) => e.type === "code" || e.type === "pre").map((e) => cutOut(m, e));
// What can be tapped on: what the bot made a link, and what Telegram did by itself.
export const taps = (m) => [...m.entities.filter((e) => e.type === "text_link").map((e) => `${cutOut(m, e)} -> ${e.url}`), ...m.taps.map((e) => cutOut(m, e))];

// What else than text is in a message. album: several belong together.
export function thing(m) {
  const [kind, x] = ["animation", "photo", "video", "document"].flatMap((k) => (m[k] ? [[k, k === "photo" ? m[k][0] : m[k]]] : []))[0];
  return `${m.media_group_id ? "album " : ""}${kind} ${kind === "document" ? x.file_name : `${x.width}x${x.height}`}${m.caption ? `: ${look({ text: m.caption, entities: m.caption_entities })}` : ""}`;
}

// A message with its looks, as somebody could have typed them.
const SIGNS = { bold: "*", italic: "_", strikethrough: "~", underline: "__", code: "`", pre: "```", blockquote: "»", date_time: "" };
export function look(m) {
  const put = m.entities.flatMap((e, i) => {
    const sign = SIGNS[e.type], [a, b] = e.type === "text_link" ? ["[", `](${e.url})`] : e.type === "pre" ? [`${sign}${e.language || ""}|`, `|${sign}`] : e.type === "blockquote" ? ["»", "«"] : [sign, sign];
    return [{ at: e.offset, order: i, text: a }, { at: e.offset + e.length, order: -1 - i, text: b }];
  }).sort((a, b) => a.at - b.at || a.order - b.order);
  let out = "", from = 0;
  for (const p of put) {
    out += m.text.slice(from, p.at) + p.text;
    from = p.at;
  }
  out += m.text.slice(from);
  for (const e of m.entities) if (e.type === "date_time") out = out.replace(cutOut(m, e), "{time}");
  return out;
}

// ---- a session, and the bridge between the two

export function fakeSession(core, sid = "atlas", more = {}) {
  const s = core.turnOn({ sid, title: sid, cwd: `/work/${sid}`, harness: { id: "example", app: "Example Tool", who: "Example" }, ...more }, "telegram");
  let n = 0;
  const id = () => `${sid}-${++n}`, got = [], put = (kind, i, rest) => core.put(s, { kind, id: i, ts: new Date().toISOString(), ...rest });
  s.driver.attach({ say: (m) => { got.push(m); if (m.t === "stop") s.driver.stopping?.("next"); }, close: () => {} });
  return {
    s, got,
    messages: () => got.filter((m) => m.t === "message").map((m) => m.text),
    says: (text, i = id()) => { put("assistant", i, { text }); return i; },
    typed: (text, via = "terminal", rest = {}) => put("user", id(), { text, via, ...rest }),
    // files: where they are, or what FakeShown.add() returned. page: { title, url, what }.
    shows: (files, rest = {}) => put("shown", id(), { ...(files.some((f) => f.id) ? { files } : { from: files.map((f) => (typeof f === "string" ? { path: f } : f)) }), ...rest }),
    tool: (rest = {}) => put("tool", id(), { name: "shell", summary: "npm test", state: "done", input: { command: "npm test" }, out: "SECRET OUTPUT", ...rest }),
    works: () => core.began(s),
    done: (rest = {}) => { put("turn", id(), { ms: 1000, ...rest }); core.finished(s, "done"); },
    asks: (a, seconds = 60) => core.ask(s, { ask: "permission", tool: "shell", input: { command: "npm test" }, ...a }, seconds),
    question: (...questions) => core.ask(s, { ask: "question", tool: "AskUserQuestion", input: { questions } }, 60),
  };
}

// Times that are to each other what the real ones are, only shorter. Telegram's own are in whole seconds, so how long somebody had to read can't be.
export const FAST = { second: 20, call: 3000, pace: 25, again: 20, longest: 200, beat: 40, read: 0, refused: 150, fight: 60, truce: 5000, hold: 100, typing: 90, burst: 60 };

// A computer that somebody is about to be paired with or, with `known`, already is. telegram: options for the stand-in above. tg: one that is running.
// daemon: lib/chat/index.mjs makes the module and its bridge, so all times are the real ones, but for those in `ms`. Otherwise they are short (see FAST),
// and it doesn't matter how long somebody had to read a request. bridge: times of the bridge's.
export async function setUp(t, { Service, telegram, tg: running, dir = tempDir(), show = "answers", options = {}, ms, bridge, known = [ADA], core, daemon = false } = {}) {
  const tg = running || (await FakeTelegram.start(telegram)), lines = [], said = [], log = (l) => lines.push(l);
  const chats = daemon && new Chats({ config: structuredClone(DEFAULTS), computer: "desk", folder: dir, log, get: async () => ({ Service: class extends Service { constructor(o) { super({ ...o, url: tg.url, ms }); } } }) });
  const store = daemon ? chats.devices.telegram : new ChatStore("telegram", `${dir}/chat-telegram.json`);
  store.account ??= ACCOUNT;
  for (const who of known) {
    store.add({ id: String(who.id), team: "telegram", name: who.first_name });
    tg.chatOf(who);
  }
  core ??= new Core({ config: structuredClone(DEFAULTS), computer: "desk", log, devices: { telegram: store } });
  core.devices.telegram = store;
  if (daemon) await chats.use(core);
  const chat = daemon ? chats.open.telegram : new Chat({ id: "telegram", app: "Telegram", Service, store, computer: "desk", readMs: 0, show, log, ms: bridge, options: { url: tg.url, random: () => 0, nets: () => "home", ...options, ms: { ...FAST, ...ms } } });
  const became = chat.became.bind(chat);
  chat.became = (state, detail) => { said.push(`${state} ${detail || ""}`.trim()); became(state, detail); };
  if (!daemon) chat.use(core);
  const stop = () => { chat.stop(); for (const { sid } of [...core.sessions.values()]) core.turnOff(sid); };
  t.after(() => { stop(); if (!running) tg.close(); });
  // said: what the module told the bridge about its connection.
  const x = { tg, core, chat, store, lines, said, dir, stop, service: chat.service };
  x.on = () => until(() => chat.state === "on", "the connection");
  x.pair = async (who = ADA) => {
    chat.pair();
    await x.on();
    tg.says(who, "/start");
    const { text } = await tg.wait(who, /Your number is \d{3} \d{3}/);
    return chat.confirm(/(\d{3}) (\d{3})/.exec(text).slice(1).join(""));
  };
  // The bridge tries again at once what didn't work.
  x.again = () => { for (const thread of chat.threads.values()) thread.again(0); };
  // A session, once it has its topic and the bridge knows which that is.
  x.session = async (sid = "atlas", more = {}) => {
    const s = fakeSession(core, sid, more), kept = await until(() => store.threads.find((k) => k.sid === sid && k.kept.ref)?.kept, `a thread for ${sid}`);
    return Object.assign(s, { ref: () => kept.ref, topic: () => Number(kept.ref.split(":")[1]), head: () => tg.all(ADA).find((m) => m.message_id === Number(kept.ref.split(":")[2])) });
  };
  return x;
}
