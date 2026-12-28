// Slack on this computer: the parts of its Web API and of Socket Mode that slash-rc uses, as strict as docs.slack.dev says the
// real ones are (December 2026) and, when a test wants it, as unreliable. What a client gets wrong is kept in `wrong`.
import "./home.mjs";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import http from "node:http";
import { kindOf } from "../../lib/kinds.mjs";
import { WebSocket } from "../../lib/vendor/ws.mjs";

export const TEAM = "T0EXAMPLE", APP = "A0EXAMPLE", BOT = "U0BOT";
export const KEYS = { app: "xapp-not-a-real-token", bot: "xoxb-not-a-real-token" };
export const SCOPES = ["assistant:write", "chat:write", "im:history", "users:read", "files:write"];

export const person = (id, name, more = {}) => ({ id, team_id: TEAM, name: name.toLowerCase(), deleted: false, real_name: name, profile: { display_name: name, real_name: name }, is_bot: false, is_app_user: false, is_restricted: false, is_ultra_restricted: false, ...more });
const PEOPLE = [
  person("U0ADA", "Ada"), person("U0EVE", "Eve"),
  person("U0GRID", "Grid", { team_id: "T0HOME", enterprise_user: { id: "U0GRID", enterprise_id: "E0EXAMPLE", teams: ["T0HOME", TEAM] } }), // in an organization with several workspaces
  person("U0OTHER", "Other", { team_id: "T0OTHER", is_stranger: false }), // of a workspace that shares a channel with this one
  person("USLACKBOT", "Slackbot"), person(BOT, "slash-rc", { is_bot: true }),
];

// Which arguments each method takes (true: it needs them), with which key and scope, and whether it reads JSON.
const METHODS = {
  "apps.connections.open": { key: "app", json: true, args: {} },
  "auth.test": { json: true, args: {} },
  "bots.info": { scope: "users:read", args: { bot: true } },
  "users.info": { scope: "users:read", args: { user: true } },
  "conversations.replies": { scope: "im:history", args: { channel: true, ts: true, oldest: false, latest: false, inclusive: false, limit: false, cursor: false } },
  "chat.postMessage": { scope: "chat:write", json: true, args: { channel: true, text: false, blocks: false, thread_ts: false, mrkdwn: false, parse: false, unfurl_links: false, unfurl_media: false } },
  "chat.update": { scope: "chat:write", json: true, args: { channel: true, ts: true, text: false, blocks: false, parse: false, file_ids: false } },
  "chat.delete": { scope: "chat:write", json: true, args: { channel: true, ts: true } },
  "files.getUploadURLExternal": { scope: "files:write", args: { filename: true, length: true, alt_txt: false } },
  "files.completeUploadExternal": { scope: "files:write", json: true, args: { files: true } }, // with a channel, Slack makes a message of its own
  "agents.sessions.setStatus": { scope: "chat:write", json: true, args: { status: true, channel_id: true, thread_ts: true, title: false, initiator_user_id: false } },
  "agents.sessions.rename": { scope: "chat:write", json: true, args: { title: true, channel_id: true, thread_ts: true } },
};

// ---- what a message may be made of

class Bad extends Error {}
const must = (ok, what) => { if (!ok) throw new Bad(what); };
const only = (x, what, ...keys) => { for (const k of Object.keys(x)) must(keys.includes(k), `${what} has no "${k}"`); };
const words = (s, most, what) => must(typeof s === "string" && s.length >= 1 && s.length <= most && s.isWellFormed(), `${what}: 1 to ${most} characters`);
const count = (list, most, what) => must(Array.isArray(list) && list.length >= 1 && list.length <= most, `${what}: 1 to ${most}`);

function textObject(x, what, most, ...types) {
  must(types.includes(x?.type), `${what} takes ${types}`);
  only(x, what, "type", "text", x.type === "mrkdwn" ? "verbatim" : "emoji");
  must(x.type === "mrkdwn" ? x.verbatim === true : x.emoji === false, "Slack would make something else of the text");
  words(x.text, most, what);
  return x.text.length;
}
const STYLES = ["bold", "italic", "strike", "code", "highlight", "client_highlight", "underline", "unlink"];
function inline(x, box) {
  must(x?.type === "text" || (box ? x?.type === "link" : ["link", "emoji", "date"].includes(x?.type)), `no ${x?.type} in here`);
  if (x.type === "link") {
    only(x, "link", "type", "url", "text", "style");
    must(/^https:\/\/\S+$/.test(x.url), `a link to ${x.url}`);
    words(x.text, 3000, "a link's text");
    return x.text.length;
  }
  if (x.type !== "text") return 0;
  only(x, "text", "type", "text", "style");
  words(x.text, 13200, "text");
  if (x.style !== undefined) must(x.style && typeof x.style === "object" && Object.entries(x.style).every(([k, v]) => STYLES.includes(k) && typeof v === "boolean"), "a style that doesn't exist");
  return x.text.length;
}
function richText(x) {
  const box = x?.type === "rich_text_preformatted";
  if (x?.type === "rich_text_list") {
    only(x, x.type, "type", "style", "elements", "indent", "offset", "border");
    must(["bullet", "ordered"].includes(x.style), "a list's style");
    count(x.elements, 500, x.type);
    for (const e of x.elements) must(e.type === "rich_text_section", "a list has sections in it");
    return x.elements.reduce((n, e) => n + richText(e), 0);
  }
  must(box || ["rich_text_section", "rich_text_quote"].includes(x?.type), `no ${x?.type} in rich_text`);
  only(x, x.type, "type", "elements", ...(box ? ["border", "language"] : x.type === "rich_text_quote" ? ["border"] : []));
  count(x.elements, 500, x.type);
  return x.elements.reduce((n, e) => n + inline(e, box), 0);
}
function option(o) {
  only(o, "option", "text", "value", "description");
  words(o.value, 150, "an option's value");
  return textObject(o.text, "an option's text", 75, "plain_text") + (o.description ? textObject(o.description, "an option's description", 75, "plain_text") : 0);
}
function element(e, inside) {
  words(e.action_id, 255, "action_id");
  if (e.type === "button") {
    must(inside === "actions", "a button goes in actions");
    only(e, "button", "type", "action_id", "text", "value", "style", "accessibility_label");
    words(e.value, 2000, "a button's value");
    must(e.style === undefined || ["primary", "danger"].includes(e.style), "a button's style");
    if (e.accessibility_label !== undefined) words(e.accessibility_label, 75, "accessibility_label");
    must(e.text?.text?.length <= 30, "Slack's apps cut a button off at 30 characters");
    return textObject(e.text, "a button's text", 75, "plain_text");
  }
  must(inside === "input", `no ${e.type} in ${inside}`);
  if (e.type === "plain_text_input") {
    only(e, e.type, "type", "action_id", "multiline", "max_length", "placeholder");
    must(e.max_length === undefined || (e.max_length >= 1 && e.max_length <= 3000), "max_length: 1 to 3000");
    return 0;
  }
  must(["radio_buttons", "checkboxes", "static_select", "multi_static_select"].includes(e.type), `no such thing as ${e.type}`);
  only(e, e.type, "type", "action_id", "options");
  count(e.options, e.type.endsWith("select") ? 100 : 10, "options");
  must(new Set(e.options.map((o) => o.value)).size === e.options.length, "two options with one value");
  return e.options.reduce((n, o) => n + option(o), 0);
}
function block(b, ids) {
  if (b.block_id !== undefined) {
    words(b.block_id, 255, "block_id");
    must(!ids.has(b.block_id), "two blocks with one block_id");
    ids.add(b.block_id);
  }
  if (b.type === "rich_text") {
    only(b, b.type, "type", "elements", "block_id");
    count(b.elements, 500, b.type);
    return b.elements.reduce((n, e) => n + richText(e), 0);
  }
  if (b.type === "context") {
    only(b, b.type, "type", "elements", "block_id");
    count(b.elements, 10, b.type);
    return b.elements.reduce((n, e) => n + textObject(e, "context", 3000, "plain_text", "mrkdwn"), 0);
  }
  if (b.type === "actions") {
    only(b, b.type, "type", "elements", "block_id");
    count(b.elements, 25, b.type);
    must(new Set(b.elements.map((e) => e.action_id)).size === b.elements.length, "two action_ids that are the same in one block");
    must(b.elements.filter((e) => e.style === "primary").length <= 1, "one green button is enough");
    return b.elements.reduce((n, e) => n + element(e, b.type), 0);
  }
  if (b.type === "input") {
    only(b, b.type, "type", "label", "element", "block_id", "optional", "hint");
    return textObject(b.label, "a label", 2000, "plain_text") + (b.hint ? textObject(b.hint, "a hint", 2000, "plain_text") : 0) + element(b.element, b.type);
  }
  if (b.type === "image") {
    only(b, b.type, "type", "slack_file", "alt_text", "title", "block_id");
    only(b.slack_file, "slack_file", "id");
    words(b.alt_text, 2000, "alt_text");
    return textObject(b.title, "a picture's title", 2000, "plain_text");
  }
  must(b.type === "markdown", `no block is called ${b.type}`);
  only(b, b.type, "type", "text");
  words(b.text, 12000, "Markdown");
  return b.text.length;
}

// Throws what is wrong with a message's blocks, or returns Slack's word for a message that is too long.
function verify(blocks, text) {
  count(blocks, 50, "blocks");
  const ids = new Set(), size = blocks.reduce((n, b) => n + block(b, ids), text.length);
  must(blocks.reduce((n, b) => n + (b.type === "markdown" ? b.text.length : 0), 0) <= 12000, "Markdown: 12,000 characters in all");
  return size > 13200 ? "msg_blocks_too_long" : "";
}

// ---- what somebody sees of a message: a line for each part of it

const spans = (list) => list.map((e) => { const s = e.style || {}; return e.type === "link" ? `[${e.text}](${e.url})` : s.bold ? `*${e.text}*` : s.italic ? `_${e.text}_` : s.code ? `\`${e.text}\`` : e.text; }).join("");
export function look({ blocks, files = [] }) {
  return [...blocks.flatMap((b) => {
    if (b.type === "image") return [`picture ${b.title.text}`];
    if (b.type === "markdown") return [`md ${b.text}`];
    if (b.type === "context") return [`small ${b.elements.map((e) => e.text.replace(/<!date\^\d+\^(.*?)\|.*?>/g, "$1")).join(" | ")}`];
    if (b.type === "actions") return [b.elements.map((e) => `[${e.text.text}]`).join(" ")];
    if (b.type === "input") return [`${b.label.text}${b.optional ? " (optional)" : ""} <${b.element.options?.map((o) => o.text.text + (o.description ? ` (${o.description.text})` : "")).join(" / ") ?? "…"}>`, ...(b.hint ? [`small ${b.hint.text}`] : [])];
    return b.elements.flatMap((x) => {
      if (x.type === "rich_text_preformatted") return [`code ${x.elements.map((e) => e.text).join("")}`];
      if (x.type === "rich_text_quote") return [`> ${spans(x.elements)}`];
      if (x.type === "rich_text_list") return x.elements.map((e, i) => `${x.style === "ordered" ? `${i + 1}.` : "•"} ${spans(e.elements)}`);
      return [spans(x.elements)];
    });
  }), ...files.map((f) => `file ${f.name}`)];
}

// ---- the server

export class FakeSlack extends EventEmitter {
  // ahead: how much Slack's clock is ahead of this computer's. pace: the least time between two messages in a chat. ackMs: for an
  // event to be acknowledged. again: until it is sent again. All in milliseconds.
  // plan: how this workspace is. sessions: true, or the error for whoever sets a session's status. mute: no hello. silent: no
  // answer to a ping. walled: no WebSockets. fussy: Markdown isn't rich text when a message is changed. org: installed in all of an
  // organization. app: another app's id in the hello. knows: until Slack knows a file that has arrived. uploads: false where they are switched off.
  constructor({ ahead = 0, pace = 0, ackMs = 3000, again = 30, scopes = SCOPES, plan = {} } = {}) {
    super();
    Object.assign(this, { ahead, pace, ackMs, again, scopes, plan: { sessions: true, ...plan }, keys: { ...KEYS }, wrong: [], refused: [], calls: [], faults: {}, down: false, deaf: false, tooFast: 0, last: 0, n: 0, opened: 0 });
    Object.assign(this, { files: new Map(), deleted: 0 });
    Object.assign(this, { people: new Map(PEOPLE.map((p) => [p.id, structuredClone(p)])), chats: new Map(), sessions: new Map(), tickets: new Set(), lines: new Set(), waiting: new Map(), posted: new Map(), timers: new Set(), dead: false });
  }

  static async start(options) {
    const s = new FakeSlack(options);
    s.http = http.createServer((req, res) => { s.answer(req, res).catch((e) => { s.wrong.push(`the fake server failed: ${e.stack}`); res.destroy(); }); });
    s.http.on("upgrade", (req, socket, head) => s.connect(req, socket, head));
    await new Promise((r) => { s.http.listen(0, "127.0.0.1", r); });
    s.port = s.http.address().port;
    s.api = `http://127.0.0.1:${s.port}/api`;
    return s;
  }

  async stop() {
    this.dead = true;
    for (const t of this.timers) clearTimeout(t);
    for (const l of this.lines) l.terminate();
    this.http.closeAllConnections();
    await new Promise((r) => { this.http.close(r); });
  }

  after(ms, what) {
    const t = setTimeout(() => { this.timers.delete(t); if (!this.dead) what(); }, ms);
    this.timers.add(t);
    return t;
  }

  now() {
    return Date.now() + this.ahead;
  }

  // Every message has a time of its own, which is its name.
  stamp(ms = this.now()) {
    this.last = Math.max(this.last + 1, Math.round(ms * 1000));
    return (this.last / 1e6).toFixed(6);
  }

  // What a method answers next: { error }, { after } (slow down, for so many seconds), { html: 503 } (a page of its own),
  // { hang: true } (nothing), or { lose: true } (it was done, but the answer is lost).
  fault(method, ...all) {
    (this.faults[method] ??= []).push(...all);
  }

  // ---- the Web API

  async answer(req, res) {
    if (this.down) return res.destroy();
    const parts = [];
    for await (const c of req) parts.push(c);
    if (req.url.startsWith("/upload/")) return this.upload(req, res, Buffer.concat(parts));
    const body = String(Buffer.concat(parts)), method = req.url.slice("/api/".length), m = METHODS[method], type = req.headers["content-type"] || "", bad = (what) => this.wrong.push(`${method}: ${what}`);
    const say = (out, status = 200, headers = {}) => {
      if (res.destroyed) return;
      res.writeHead(status, { date: new Date(this.now()).toUTCString(), "content-type": "application/json; charset=utf-8", "x-oauth-scopes": this.scopes.join(","), ...headers });
      res.end(JSON.stringify(out));
    };
    const no = (error) => say({ ok: false, error });
    if (!m) { bad("no such method"); return no("unknown_method"); }
    if (req.method !== "POST") bad(`${req.method} instead of POST`);
    const json = type.startsWith("application/json");
    if (json ? type !== "application/json; charset=utf-8" : type !== "application/x-www-form-urlencoded") bad(`content type ${type}`);
    const args = json ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body));
    if (body.includes("xoxb-") || body.includes("xapp-") || req.url.includes("?")) bad("a key belongs in the header");
    const key = /^Bearer (\S+)$/.exec(req.headers.authorization || "")?.[1];
    this.calls.push({ method, args, at: Date.now() });
    this.emit("call", method);
    if (!key) return no("not_authed");
    if (key !== this.keys.app && key !== this.keys.bot) return no("invalid_auth");
    if ((key === this.keys.app) !== (m.key === "app")) { bad("the wrong key"); return no("not_allowed_token_type"); }
    const fault = this.faults[method]?.shift();
    if (fault?.hang) return undefined;
    if (fault?.html) { res.writeHead(fault.html, { "content-type": "text/html" }); return res.end("<h1>Sorry</h1>"); }
    if (fault?.after !== undefined) return say({ ok: false, error: "ratelimited" }, 429, { "retry-after": String(fault.after) });
    if (fault?.error) return no(fault.error);
    if (m.scope && !this.scopes.includes(m.scope)) return no("missing_scope");
    if (json && !m.json) { bad("doesn't read JSON"); return no("missing_argument"); }
    for (const [k, needed] of Object.entries(m.args)) if (needed && (args[k] === undefined || args[k] === "")) { bad(`needs ${k}`); return no("missing_argument"); }
    for (const k of Object.keys(args)) if (!Object.hasOwn(m.args, k)) { bad(`has no argument ${k}`); return no("invalid_arg_name"); }
    try {
      const out = this[method](args, bad);
      if (out.wait) { this.tooFast++; return say({ ok: false, error: "ratelimited" }, 429, { "retry-after": "1" }); }
      if (fault?.lose) return res.destroy(); // it happened, but nobody hears of it
      return out.error ? no(out.error) : say({ ok: true, ...out });
    } catch (e) {
      if (!(e instanceof Bad)) throw e;
      this.refused.push(`${method}: ${e.message}`);
      return no("invalid_blocks");
    }
  }

  // Where a file's bytes go, which needs no key.
  async upload(req, res, bytes) {
    const f = this.files.get(req.url.split("/").pop()), bad = (what) => this.wrong.push(`upload: ${what}`), fault = this.faults.upload?.shift();
    this.calls.push({ method: "upload", args: { bytes: bytes.length }, at: Date.now() });
    if (fault?.hang) return undefined;
    if (fault?.wait) await fault.wait;
    if (fault?.html) { res.writeHead(fault.html); return res.end("no"); }
    if (req.method !== "POST" || req.headers.authorization) bad("a POST without the bot's key");
    if (!req.headers["content-length"]) bad("nobody knows how long it is");
    if (!f || f.state !== "asked") { bad("nobody asked for this"); res.writeHead(404); return res.end(); }
    if (bytes.length !== f.length) { bad(`${bytes.length} bytes instead of ${f.length}`); res.writeHead(400); return res.end(); }
    Object.assign(f, { state: "there", type: kindOf(bytes), sum: crypto.createHash("sha256").update(bytes).digest("hex") });
    res.writeHead(200, { "content-type": "text/plain" });
    return res.end(`OK - ${bytes.length}`);
  }

  "files.getUploadURLExternal"({ filename, length }) {
    if (this.plan.uploads === false) return { error: "file_uploads_disabled" };
    must(/^\d+$/.test(length) && Number(length) > 0 && Number(length) <= 1024 ** 3, "a length");
    const id = `F${String(++this.n).padStart(8, "0")}`;
    this.files.set(id, { id, name: filename, length: Number(length), state: "asked" });
    return { upload_url: `http://127.0.0.1:${this.port}/upload/v1/${id}`, file_id: id };
  }

  "files.completeUploadExternal"({ files }) {
    const all = typeof files === "string" ? JSON.parse(files) : files;
    must(all.length >= 1 && all.length <= 10, "1 to 10 files");
    for (const { id, title } of all) {
      const f = this.files.get(id);
      if (f?.state !== "there") return { error: "file_not_found" }; // each only once
      Object.assign(f, { state: "done", title, at: Date.now() });
    }
    return { files: all };
  }

  // Slack's word for a file that can't be in a message, or not yet.
  lacksFile(id, shown) {
    const f = this.files.get(id), known = f?.state === "done" && Date.now() - f.at >= (this.plan.knows || 0);
    if (known && shown) must(["image/png", "image/jpeg", "image/gif"].includes(f.type), `Slack doesn't show ${f.type || "that"} in a message`);
    return !known;
  }

  "chat.delete"({ channel, ts }) {
    if (!this.chats.get(channel)?.messages.delete(ts)) return { error: "message_not_found" };
    this.deleted++;
    return { channel, ts };
  }

  "auth.test"() {
    return { url: "https://example.slack.com/", team: "Example workspace", user: "slashrc", team_id: TEAM, user_id: BOT, bot_id: "B0EXAMPLE", ...(this.plan.org ? { is_enterprise_install: true } : {}) };
  }

  "bots.info"({ bot }) {
    return bot === "B0EXAMPLE" ? { bot: { id: bot, deleted: false, name: "slash-rc", app_id: APP, user_id: BOT, icons: {} } } : { error: "bot_not_found" };
  }

  "users.info"({ user }) {
    return this.people.has(user) ? { user: this.people.get(user) } : { error: "user_not_found" };
  }

  "apps.connections.open"() {
    if (this.lines.size >= 10) return { error: "internal_error" };
    const ticket = crypto.randomUUID();
    this.tickets.add(ticket);
    return { url: `ws://127.0.0.1:${this.port}/link/?ticket=${ticket}&app_id=1234` };
  }

  // The private chat with somebody. A bot can begin one with everybody in its workspace.
  chat(user) {
    const id = `D${user.slice(1)}`;
    if (!this.chats.has(id)) this.chats.set(id, { id, user, messages: new Map() });
    return this.chats.get(id);
  }

  // The rules for text that is shown when the blocks can't be, for a post and for a change alike.
  fallback(text, bad) {
    if (!text) bad("no text for notifications");
    if (text.length > 4000) bad("text of more than 4,000 characters may come in pieces");
    if (/[<>]|&(?!amp;|lt;|gt;)/.test(text)) bad("text with &, < or > as they are");
  }

  "chat.postMessage"({ channel, text = "", blocks, thread_ts, parse, unfurl_links, unfurl_media }, bad) {
    if (unfurl_links !== false || unfurl_media !== false) bad("Slack would fetch the links");
    if (parse !== "none") bad("Slack would look for links and names in the text");
    this.fallback(text, bad);
    const chat = this.chats.get(channel) || (this.people.has(channel) && this.chat(channel));
    if (!chat) return { error: "channel_not_found" };
    if (thread_ts !== undefined && !chat.messages.has(thread_ts)) return { error: "thread_not_found" };
    if (thread_ts !== undefined && chat.messages.get(thread_ts).thread_ts !== undefined && chat.messages.get(thread_ts).thread_ts !== thread_ts) bad("answers a reply instead of the first message");
    const long = verify(blocks, text);
    if (long) return { error: long };
    if (blocks.some((b) => b.type === "image" && this.lacksFile(b.slack_file.id, true))) return { error: "invalid_blocks" };
    // On the whole: when this computer is busy, two that were sent apart can get here together.
    const now = Date.now(), due = Math.max(now, this.posted.get(chat.id) || 0);
    if (due - now > 150) return { wait: true };
    this.posted.set(chat.id, due + this.pace);
    const ts = this.stamp(), message = { type: "message", user: BOT, bot_id: "B0EXAMPLE", app_id: APP, team: TEAM, text, blocks: this.named(blocks), ts, ...(thread_ts ? { thread_ts, parent_user_id: BOT } : {}), edits: 0 };
    chat.messages.set(ts, message);
    this.emit("post", message);
    return { channel: chat.id, ts, message };
  }

  named(blocks) {
    return structuredClone(blocks).map((b) => ({ block_id: `b${++this.n}`, ...b }));
  }

  "chat.update"({ channel, ts, text = "", blocks, parse, file_ids }, bad) {
    if (parse !== "none") bad("Slack would look for links and names in the text");
    this.fallback(text, bad);
    const m = this.chats.get(channel)?.messages.get(ts);
    if (!this.chats.has(channel)) return { error: "channel_not_found" };
    if (!m) return { error: "message_not_found" };
    if (m.user !== BOT) return { error: "cant_update_message" };
    if (file_ids) {
      if (!this.scopes.includes("files:write")) return { error: "missing_scope" };
      if (!Array.isArray(file_ids) || !file_ids.length || file_ids.length > 10) bad("file_ids: 1 to 10");
      if (file_ids.some((id) => this.lacksFile(id))) return { error: "file_not_found" };
      m.files = file_ids.map((id) => this.files.get(id));
    }
    const long = verify(blocks, text);
    if (long) return { error: long };
    // A Markdown block becomes rich text once it is posted. Whether it counts as such when it is changed, nobody says.
    const isRich = (b) => b.type === "rich_text" || (b.type === "markdown" && !this.plan.fussy);
    if (m.blocks.some((b) => b.type === "rich_text" || b.type === "markdown") && !blocks.some(isRich)) return { error: "block_mismatch" };
    Object.assign(m, { text, blocks: this.named(blocks), edits: m.edits + 1 });
    this.emit("post", m);
    return { channel, ts, text };
  }

  "conversations.replies"({ channel, ts, oldest = "0", limit = "1000" }) {
    const all = this.chats.get(channel)?.messages;
    if (!all) return { error: "channel_not_found" };
    if (!all.has(ts)) return { error: "thread_not_found" };
    if (!(Number(limit) >= 1 && Number(limit) <= 1000)) return { error: "invalid_limit" };
    const messages = [all.get(ts), ...[...all.values()].filter((m) => m.thread_ts === ts && Number(m.ts) > Number(oldest))];
    return { messages: messages.slice(0, Number(limit)).map((m) => ({ ...m, channel: undefined, channel_type: undefined })), has_more: messages.length > Number(limit) };
  }

  session({ channel_id, thread_ts }) {
    return this.sessions.get(`${channel_id}:${thread_ts}`);
  }

  "agents.sessions.setStatus"({ status, channel_id, thread_ts, title, initiator_user_id }) {
    if (this.plan.sessions !== true) return { error: this.plan.sessions };
    const chat = this.chats.get(channel_id);
    if (!chat) return { error: "channel_not_found" };
    if (!chat.messages.has(thread_ts)) return { error: "invalid_arguments" };
    if (!["active", "processing", "suspended", "closed"].includes(status)) return { error: "invalid_status" };
    if ((title !== undefined && !(title.length >= 1 && title.length <= 200)) || (initiator_user_id !== undefined && initiator_user_id !== chat.user)) return { error: "invalid_arguments" };
    const key = `${channel_id}:${thread_ts}`, had = this.sessions.get(key) || { title: title || "", by: initiator_user_id, was: [] };
    this.sessions.set(key, { ...had, status, was: [...had.was, status] });
    return { status, agent_status: status, title: had.title };
  }

  "agents.sessions.rename"({ title, channel_id, thread_ts }) {
    if (!(title.length >= 1 && title.length <= 200)) return { error: "invalid_arguments" };
    const s = this.session({ channel_id, thread_ts });
    if (!s) return { error: "session_not_found" };
    s.title = title;
    return { title };
  }

  // ---- Socket Mode

  connect(req, socket, head) {
    const url = new URL(req.url, "http://127.0.0.1"), ticket = url.searchParams.get("ticket"), key = req.headers["sec-websocket-key"];
    if (this.down || !this.tickets.delete(ticket) || url.pathname !== "/link/" || this.plan.walled) return socket.destroy();
    const accept = crypto.createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const ws = new WebSocket(null, undefined, { autoPong: !this.plan.silent, closeTimeout: 1000 });
    ws.on("error", () => {});
    ws.on("message", (data) => this.heard(String(data)));
    ws.on("close", () => { this.lines.delete(ws); this.emit("line"); });
    ws.setSocket(socket, head, { allowSynchronousEvents: true, maxPayload: 1e6, skipUTF8Validation: false });
    this.lines.add(ws);
    this.opened++;
    if (!this.plan.mute) this.tell(ws, { type: "hello", num_connections: this.lines.size, connection_info: { app_id: this.plan.app || APP }, debug_info: { host: "applink-example", started: "2026-12-26 12:12:12.120", build_number: 54, approximate_connection_time: 3600 } });
    this.emit("line");
    return undefined;
  }

  tell(ws, what) {
    if (ws.readyState === 1) ws.send(JSON.stringify(what));
  }

  // What the client sends is acknowledgements and nothing else.
  heard(data) {
    let m;
    try { m = JSON.parse(data); } catch { return this.wrong.push("something that isn't JSON"); }
    if (Object.keys(m).join() !== "envelope_id") return this.wrong.push(`an acknowledgement with ${Object.keys(m)}`);
    if (this.deaf) return undefined;
    const w = this.waiting.get(m.envelope_id);
    if (!w) return this.wrong.push("an acknowledgement for nothing, or a second one");
    this.waiting.delete(m.envelope_id);
    clearTimeout(w.timer);
    return w.done(true);
  }

  // Sends something over one of the connections, whichever. Resolves with whether it was acknowledged in time.
  envelope(type, payload, more = {}) {
    const ws = [...this.lines].filter((l) => l.readyState === 1).at(this.n++ % 2 ? 0 : -1);
    if (!ws || this.down) return Promise.resolve(false);
    const envelope_id = crypto.randomUUID();
    return new Promise((done) => {
      const timer = this.after(this.deaf ? 5 : this.ackMs, () => {
        if (!this.deaf && ws.readyState === 1) this.wrong.push(`${type} wasn't acknowledged in ${this.ackMs} ms`);
        done(false);
      });
      this.waiting.set(envelope_id, { done, timer });
      this.tell(ws, { envelope_id, type, payload, accepts_response_payload: type === "interactive", ...more });
    });
  }

  // An event, and up to three more times if nobody took it.
  async event(event, more = {}) {
    const payload = { token: "example", team_id: TEAM, context_team_id: TEAM, context_enterprise_id: null, api_app_id: APP, event, type: "event_callback", event_id: `Ev${++this.n}`, event_time: Math.floor(this.now() / 1000), authorizations: [{ enterprise_id: null, team_id: TEAM, user_id: BOT, is_bot: true, is_enterprise_install: false }], is_ext_shared_channel: false, ...more };
    for (let n = 0; n <= 3; n++) {
      if (n) await new Promise((r) => { this.after(this.again, r); });
      if (await this.envelope("events_api", payload, { retry_attempt: n, retry_reason: n ? "timeout" : "" })) return payload;
    }
    return null;
  }

  // Slack is about to end the connections: "warning" or "refresh_requested", then it does. Until then they bring events.
  async refresh(reason = "refresh_requested", ms = 40) {
    for (const l of [...this.lines]) {
      this.tell(l, { type: "disconnect", reason, debug_info: { host: "wss-example" } });
      this.after(ms, () => l.close(1000));
    }
  }

  drop() {
    for (const l of this.lines) l.terminate();
  }

  // ---- a person

  // Writes to the bot, in a thread or not. `text` is as Slack hands it on, `at` when it was written, by Slack's clock.
  async write(user, text, { thread, at, event = {}, silent = false, ...more } = {}) {
    const chat = this.chat(user), ts = this.stamp(at);
    const m = { type: "message", client_msg_id: crypto.randomUUID(), user, text, ts, team: TEAM, blocks: [{ type: "rich_text", block_id: `b${++this.n}`, elements: [{ type: "rich_text_section", elements: [{ type: "text", text }] }] }], ...(thread ? { thread_ts: thread, parent_user_id: BOT } : {}), ...more };
    chat.messages.set(ts, { ...m, edits: 0 });
    if (silent) return m; // Slack has given up on telling the bot
    await this.event({ ...m, channel: chat.id, event_ts: ts, channel_type: "im" }, event);
    return m;
  }

  // Presses a button of a message, by its label. `fill`: what is chosen or typed in its fields, by block_id.
  press(user, message, label, { fill = {}, payload = {}, action = {} } = {}) {
    const chat = [...this.chats.values()].find((c) => c.messages.has(message.ts)), b = message.blocks.find((x) => x.type === "actions" && x.elements.some((e) => e.text.text === label));
    if (!b) throw new Error(`no "${label}" in ${JSON.stringify(look(message))}`);
    const e = b.elements.find((x) => x.text.text === label), values = {};
    for (const x of message.blocks.filter((y) => y.type === "input")) {
      const { type, action_id, options } = x.element, pick = (v) => { const { text, value } = options.find((o) => o.text.text === v); return { text, value }; }, v = fill[x.block_id];
      if (v !== undefined) delete fill[x.block_id];
      values[x.block_id] = { [action_id]: type === "plain_text_input" ? { type, value: v ?? null } : /checkboxes|multi/.test(type) ? { type, selected_options: (v || []).map(pick) } : { type, selected_option: v ? pick(v) : null } };
    }
    if (Object.keys(fill).length) throw new Error(`no such field: ${Object.keys(fill)}`);
    const root = message.thread_ts ? { thread_ts: message.thread_ts } : {}, { text, value, style } = e;
    return this.envelope("interactive", {
      type: "block_actions", user: { id: user, username: user.toLowerCase(), name: user.toLowerCase(), team_id: this.people.get(user)?.team_id }, api_app_id: APP, token: "example",
      container: { type: "message", message_ts: message.ts, channel_id: chat.id, is_ephemeral: false, ...root }, trigger_id: "1.2.example", team: { id: TEAM, domain: "example" }, enterprise: null, is_enterprise_install: false,
      channel: { id: chat.id, name: "directmessage" }, message: { ...message, edits: undefined }, state: { values }, response_url: "https://hooks.slack.example.org/actions/example",
      actions: [{ action_id: e.action_id, block_id: b.block_id, text, value, ...(style ? { style } : {}), type: "button", action_ts: this.stamp(), ...action }], ...payload,
    });
  }

  // Slack's own Stop button, which is there while a session works.
  halt(user, thread) {
    const channel = this.chat(user).id, s = this.sessions.get(`${channel}:${thread}`);
    if (s?.status !== "processing") throw new Error("there is no Stop button");
    return this.event({ type: "agent_session_stopped", channel, thread_ts: thread, user, event_ts: this.stamp(), streaming_message_ts: [] });
  }

  // ---- what is there to see

  // The first messages of threads, and what is said outside of them.
  roots(user = "U0ADA") {
    return [...this.chat(user).messages.values()].filter((m) => !m.thread_ts);
  }

  thread(ts, user = "U0ADA") {
    return [...this.chat(user).messages.values()].filter((m) => m.thread_ts === ts);
  }
}
