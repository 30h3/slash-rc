// Google, as far as a bot in Google Chat talks to it: signing in, the queue (Pub/Sub) and the chat, on this computer. It takes nothing
// that the documentation says the real one wouldn't: it checks every signature, field, size, tag and pause, and what it would have to
// put up with is kept in `wrong`, which has to be empty at the end of a test. People are played by the test: they write, press, and
// read what a card would show them.
import { HOME } from "./home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { ChatStore } from "../../lib/chat/store.mjs";
import { Chat } from "../../lib/chat/bridge.mjs";
import { Core } from "../../lib/core.mjs";
import { isFilm, isPicture, kindOf } from "../../lib/kinds.mjs";
import { DEFAULTS, P, ensureHome } from "../../lib/paths.mjs";
import { tempDir, until } from "./daemon.mjs";

assert.equal(P.home, HOME);
ensureHome();

export const PROJECT = "slash-rc-471508";
export const TOPIC = `projects/${PROJECT}/topics/slash-rc`;
const QUEUE = `projects/${PROJECT}/subscriptions/slash-rc-test`;
const EMAIL = `slash-rc@${PROJECT}.iam.gserviceaccount.com`;
const SCOPES = ["https://www.googleapis.com/auth/chat.bot", "https://www.googleapis.com/auth/pubsub"];
const HOST = "/computeMetadata/v1/instance/service-accounts/default/token";
const person = (id, displayName, more) => ({ name: `users/${id}`, displayName, email: `${displayName.toLowerCase()}@example.org`, type: "HUMAN", domainId: "C0example", ...more });
export const ADA = person("101", "Ada");
export const EVE = person("102", "Eve");
export const GUEST = person("103", "Guest", { email: "guest@elsewhere.example", domainId: "C0elsewhere" });

// One for all tests of a file: making it takes a while.
export const KEYS = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
export const account = (more = {}) => ({ team: "C0example", organization: "C0example", where: "example.org", bot: PROJECT, name: "slash-rc desk", email: EMAIL, topic: TOPIC, subscription: QUEUE, url: "https://chat.example.org/dm/ada", key: KEYS.privateKey.export({ type: "pkcs8", format: "pem" }), ...more });

// ---- what a card shows. Google knows these tags and no others, and shows the rest as if it weren't there.

const TAGS = new Set(["b", "i", "u", "s", "font", "a", "time", "br", "code", "pre", "ul", "ol", "li"]);
// Returns { text, links, mono }: what somebody reads, where a link in it leads, and what is in fixed-width letters, line after line.
export function look(html) {
  const open = [], links = [], mono = [], counts = [];
  let text = "", end = -1;
  const plain = (s) => {
    if (/[<>]/.test(s)) throw new Error(`a bare < or > in ${JSON.stringify(s.slice(0, 80))}`);
    const t = s.replace(/&([^;\s]{0,12};?)/g, (_, e) => ({ "amp;": "&", "lt;": "<", "gt;": ">" })[e] ?? (() => { throw new Error(`&${e} in a card`); })());
    // Outside a block, HTML makes one space of several.
    const shown = open.includes("pre") ? t : t.replace(/[ \t\n]+/g, " "), between = end < 0 ? "" : text.slice(end);
    text += shown;
    if (!shown || !(open.includes("code") || open.includes("pre"))) return;
    const line = shown.replace(/\u00a0/g, " ");
    if (/^\n+$/.test(between)) mono.push(mono.pop() + between + line);
    else mono.push(line);
    end = text.length;
  };
  let at = 0;
  for (const m of html.matchAll(/<(\/?)([a-z]+)((?:\s+[a-z]+="[^"<>]*")*)\s*>/g)) {
    plain(html.slice(at, m.index));
    at = m.index + m[0].length;
    const [, close, tag, rest] = m, attributes = Object.fromEntries([...rest.matchAll(/([a-z]+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
    if (!TAGS.has(tag)) throw new Error(`<${tag}> isn't one of Google's tags`);
    for (const k of Object.keys(attributes)) if (!((tag === "a" && k === "href") || (tag === "font" && k === "color"))) throw new Error(`${k} on <${tag}>`);
    if (tag === "br") { text += "\n"; continue; }
    if (close) {
      if (open.pop() !== tag) throw new Error(`</${tag}> closes something else`);
      if (tag === "li" || tag === "pre") text += "\n";
      if (tag === "ol" || tag === "ul") counts.pop();
      continue;
    }
    if (tag === "li" && !["ul", "ol"].includes(open.at(-1))) throw new Error("<li> outside a list");
    if (["ul", "ol", "pre"].includes(tag)) { if (text && !text.endsWith("\n")) text += "\n"; }
    if (tag === "ul" || tag === "ol") counts.push(0);
    if (tag === "li") text += open.at(-1) === "ol" ? `${++counts[counts.length - 1]}. ` : "• ";
    if (tag === "a") { if (!/^(?:https?:\/\/|mailto:)/.test(attributes.href || "")) throw new Error("a link to nowhere"); links.push(attributes.href.replace(/&amp;/g, "&")); }
    open.push(tag);
  }
  plain(html.slice(at));
  if (open.length) throw new Error(`<${open.at(-1)}> isn't closed`);
  return { text, links, mono };
}

const only = (o, allowed, what) => { for (const k of Object.keys(o || {})) if (!allowed.includes(k)) throw new Error(`${what} has no ${k} here`); };
const string = (v, what, most = Infinity) => { if (typeof v !== "string" || !v || v.length > most) throw new Error(`${what} is missing or too long`); };

function checkButton(b, topic) {
  only(b, ["text", "icon", "color", "disabled", "altText", "onClick"], "a button"); // `type` isn't for add-ons
  string(b.text, "a button's text");
  if (b.color) for (const k of ["red", "green", "blue"]) if (!(b.color[k] >= 0 && b.color[k] <= 1)) throw new Error("a color goes from 0 to 1");
  only(b.onClick, ["action"], "onClick");
  const { action } = b.onClick;
  only(action, ["function", "parameters", "loadIndicator", "persistValues", "requiredWidgets", "allWidgetsAreRequired"], "an action"); // `interaction` would make the whole card vanish
  if (action.function !== topic) throw new Error("this press would be dropped: its function isn't the topic");
  for (const p of action.parameters || []) { only(p, ["key", "value"], "a parameter"); string(p.key, "a key"); string(p.value, "a parameter's value"); }
}

function checkCards(cards, topic) {
  if (!Array.isArray(cards) || !cards.length) throw new Error("no cards");
  const ids = new Set(), names = new Set();
  for (const { cardId, card, ...rest } of cards) {
    only(rest, [], "a card's wrapping");
    string(cardId, "cardId");
    if (ids.has(cardId)) throw new Error("two cards with one id");
    ids.add(cardId);
    only(card, ["header", "sections"], "a card");
    let count = 0;
    for (const section of card.sections) {
      only(section, ["header", "widgets"], "a section"); // `collapsible` would hide something
      if (!section.widgets?.length) throw new Error("an empty section");
      count += section.widgets.length;
      if (count > 100) throw new Error("more than 100 widgets: the rest would be missing without a word");
      for (const w of section.widgets) {
        const [kind, ...more] = Object.keys(w), v = w[kind];
        if (more.length) throw new Error("a widget is one thing");
        if (kind === "textParagraph") { only(v, ["text"], kind); string(v.text, "a paragraph"); look(v.text); } // `maxLines` would hide something, `textSyntax` isn't for add-ons
        else if (kind === "divider") only(v, [], kind);
        else if (kind === "buttonList") { only(v, ["buttons"], kind); if (!v.buttons?.length) throw new Error("no buttons"); v.buttons.forEach((b) => checkButton(b, topic)); } else if (kind === "selectionInput") {
          only(v, ["name", "label", "type", "items"], kind);
          string(v.name, "a field's name");
          if (!["CHECK_BOX", "RADIO_BUTTON", "SWITCH", "DROPDOWN"].includes(v.type)) throw new Error(`no such field: ${v.type}`);
          if (!v.items?.length || v.items.length > 100) throw new Error("1 to 100 items");
          for (const i of v.items) { only(i, ["text", "value", "selected"], "an item"); string(i.text, "an item's text"); string(i.value, "an item's value"); }
        } else if (kind === "textInput") {
          only(v, ["name", "label", "hintText", "value", "type", "validation"], kind); // `placeholderText` isn't for add-ons
          string(v.name, "a field's name");
          string(v.label || v.hintText, "a field's label");
          if (!["SINGLE_LINE", "MULTIPLE_LINE"].includes(v.type)) throw new Error("no such text field");
        } else throw new Error(`${kind} isn't used here`);
        if (v.name) { if (names.has(v.name)) throw new Error("two fields with one name"); names.add(v.name); }
      }
    }
  }
}

// What Google would take for an address in a plain message, and fetch.
const ADDRESS = /(?:https?:\/\/|www\.)\S+|\b[\w-]+\.(?:com|org|net|dev|io|md|sh|rs|py|pl|local|example)\b/i;

function checkMessage(body, topic, { patch = false } = {}) {
  only(body, ["text", "markupSyntax", "cardsV2", "fallbackText", ...(patch ? [] : ["thread", "attachment"])], "a message");
  if (Buffer.byteLength(JSON.stringify(body)) > 32000) throw new Error("larger than 32,000 bytes");
  if (!body.text && !body.cardsV2?.length && !body.attachment?.length) throw new Error("an empty message");
  if (body.cardsV2 && body.attachment) throw new Error("Google doesn't say that something can be attached to a card");
  if (body.text !== undefined) {
    if (Buffer.byteLength(body.text) > 4096) throw new Error("a text of more than 4 KB");
    if (body.markupSyntax !== "MARKUP_SYNTAX_CHAT") throw new Error("a text that says nothing of its markup is read as Markdown");
    if (ADDRESS.test(body.text)) throw new Error("Google would fetch the address in this text");
    if (/[*_~`<>]|^\s*[-*] /m.test(body.text)) throw new Error("Google would make formatting of this text");
  }
  if (body.cardsV2) { checkCards(body.cardsV2, topic); if (!patch) string(body.fallbackText, "what a notification says"); }
}

// ---- the server

const refuse = (status, code, message = "") => Object.assign(new Error(message || code), { status, code });

export class FakeGoogle {
  // skew: how far its clock is ahead of this computer's. pace: the time that each message in a chat takes. ack: how long it waits to hear that
  // an event has arrived. hold: how long it lets a request for events wait. most: replies in a thread, and `full`, how it refuses the next.
  constructor({ skew = 0, pace = 20, ack = 2000, hold = 150, most = 500, sessions = true, full = [404, "NOT_FOUND"] } = {}) {
    Object.assign(this, { skew, pace, ack, hold, most, sessions, full, wrong: [], calls: [], faults: [], passes: new Map(), keys: [KEYS.publicKey], accounts: [EMAIL], may: { [QUEUE]: ["pubsub.subscriptions.consume"], [TOPIC]: [] }, queue: [], leases: new Map(), waiting: new Set(), chats: new Map(), streams: new Map(), requests: new Map(), uploads: new Map(), shares: () => true, n: 0, late: 0, sockets: new Set() });
  }

  static async start(t, options) {
    const g = new FakeGoogle(options);
    g.server = http.createServer((req, res) => g.serve(req, res));
    g.server.on("connection", (s) => { g.sockets.add(s); s.on("close", () => g.sockets.delete(s)); });
    await new Promise((r) => { g.server.listen(0, "127.0.0.1", r); });
    const at = `http://127.0.0.1:${g.server.address().port}`;
    g.urls = { chat: `${at}/v1/`, upload: `${at}/upload/v1/`, queue: `${at}/v1/`, token: `${at}/token`, host: `${at}${HOST}` };
    t?.after(() => g.close());
    return g;
  }

  close() {
    clearTimeout(this.timer);
    this.over = true;
    this.wake();
    for (const s of this.sockets) s.destroy();
    this.server.close();
    assert.deepEqual(this.wrong, [], "Google wouldn't have taken this");
  }

  now() { return Date.now() + this.skew; }
  stamp(ms = this.now()) { return `${new Date(ms).toISOString().slice(0, -1)}${String(++this.n % 1000).padStart(3, "0")}Z`; }

  // The next requests that match go wrong. how: "lost" (it never arrived), "cut" (it was done, but no answer came), or an answer:
  // { status, code, headers, body }.
  fault(match, how, times = 1) { this.faults.push({ match, how, times }); }

  async serve(req, res) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks), raw = req.url.startsWith("/upload/") ? "" : bytes.toString(), url = new URL(req.url, "http://localhost"), what = `${req.method} ${decodeURIComponent(url.pathname)}`;
    const f = this.faults.find((x) => x.match.test(what) && x.times > 0);
    if (f) f.times--;
    this.calls.push({ what, query: url.searchParams, body: raw, size: bytes.length, at: performance.now(), fault: !!f });
    if (f?.how === "lost") return req.socket.destroy();
    let status = 200, body, headers = {};
    try {
      if (f && f.how !== "cut") {
        headers = f.how.headers || {};
        throw Object.assign(refuse(f.how.status, f.how.code || "UNAVAILABLE", f.how.message), { body: f.how.body });
      }
      if (url.pathname === HOST) headers = { "metadata-flavor": "Google" };
      body = url.pathname === "/token" ? this.signIn(req, raw) : url.pathname === HOST ? this.machine(req, url) : await this.answer(req, url, raw, bytes);
    } catch (e) {
      if (!e.status) { this.wrong.push(`${what}: ${e.message}`); status = 400; } else status = e.status;
      body = e.body || { error: { code: status, status: e.code || "INVALID_ARGUMENT", message: e.message } };
    }
    if (f?.how === "cut") return req.socket.destroy();
    if (res.destroyed) return undefined;
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", date: new Date(this.now()).toUTCString(), ...headers });
    return res.end(JSON.stringify(body ?? {}));
  }

  // What only a program on one of Google's own machines can ask, as https://docs.cloud.google.com/compute/docs/metadata/querying-metadata and
  // https://docs.cloud.google.com/run/docs/securing/service-identity describe it.
  machine(req, url) {
    if (req.headers["metadata-flavor"] !== "Google") throw refuse(403, "FORBIDDEN");
    if (req.method !== "GET" || url.searchParams.get("scopes") !== SCOPES.join()) throw new Error("more than it needs, or less");
    const pass = `not-a-real-pass-${++this.n}`;
    this.passes.set(pass, this.now() + 3600e3);
    return { access_token: pass, expires_in: 3599, token_type: "Bearer" };
  }

  // As https://developers.google.com/identity/protocols/oauth2/service-account describes it.
  signIn(req, raw) {
    const no = (error, error_description) => Object.assign(new Error(error), { status: 400, body: { error, error_description } });
    if (req.headers["content-type"] !== "application/x-www-form-urlencoded") throw new Error("a sign-in is a form");
    const form = new URLSearchParams(raw);
    if (form.get("grant_type") !== "urn:ietf:params:oauth:grant-type:jwt-bearer") throw no("unsupported_grant_type");
    const [head, claim, signature] = form.get("assertion").split("."), { alg, typ } = JSON.parse(Buffer.from(head, "base64url")), c = JSON.parse(Buffer.from(claim, "base64url"));
    if (alg !== "RS256" || typ !== "JWT") throw no("invalid_grant", "Invalid JWT");
    const now = this.now() / 1000;
    if (c.aud !== "https://oauth2.googleapis.com/token") throw no("invalid_grant", "Invalid JWT: Failed audience check.");
    if (c.exp - c.iat > 3600 || c.iat > now + 300 || c.exp < now) throw no("invalid_grant", "Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe. Check your iat and exp values in the JWT claim.");
    if (!this.accounts.includes(c.iss)) throw no("invalid_grant", "Invalid grant: account not found");
    if (!this.keys.some((k) => crypto.verify("sha256", Buffer.from(`${head}.${claim}`), k, Buffer.from(signature, "base64url")))) throw no("invalid_grant", "Invalid JWT Signature.");
    if (c.scope.split(" ").sort().join() !== [...SCOPES].sort().join()) throw new Error(`more than it needs, or less: ${c.scope}`);
    const pass = `not-a-real-pass-${++this.n}`;
    this.passes.set(pass, this.now() + 3600e3);
    return { access_token: pass, scope: c.scope, token_type: "Bearer", expires_in: 3600 };
  }

  async answer(req, url, raw, bytes) {
    if (/pass|key=|token=/i.test(url.search)) throw new Error("a secret in an address");
    const pass = /^Bearer (\S+)$/.exec(req.headers.authorization || "")?.[1];
    if (!(this.passes.get(pass) > this.now())) throw refuse(401, "UNAUTHENTICATED");
    const { method } = req, upload = url.pathname.startsWith("/upload/"), path = decodeURIComponent(url.pathname).replace(/^(?:\/upload)?\/v1\//, ""), q = url.searchParams;
    if (raw && !/^application\/json/.test(req.headers["content-type"] || "")) throw new Error("a body that isn't JSON");
    const body = raw ? JSON.parse(raw) : null;
    let m;
    if (method === "POST" && (m = /^(projects\/[^/]+\/(?:subscriptions|topics)\/[^/:]+):(\w+)$/.exec(path))) return this.queued(m[1], m[2], body);
    if (method === "GET" && path === "spaces:findDirectMessage") return this.view([...this.chats.values()].find((c) => c.who.name === q.get("name")));
    const chat = this.chats.get(/^spaces\/[^/:]+/.exec(path)?.[0]);
    if (!chat || chat.left) throw refuse(404, "NOT_FOUND");
    if (method === "GET" && path === chat.name) return this.view(chat);
    const rest = path.slice(chat.name.length + 1);
    if (method === "PATCH" && /^streamMessages\//.test(rest)) return this.streamed(chat, path, q, body);
    // One message a second, in all: https://developers.google.com/workspace/chat/limits. A few that were held up on the way may come together.
    if (method !== "GET") {
      const now = performance.now();
      chat.busy = Math.max(now, chat.busy || 0) + this.pace;
      if (chat.busy - now > 3 * this.pace) {
        this.wrong.push(`${method} ${rest.split("/")[0]}: too many in too short a time`);
        throw refuse(429, "RESOURCE_EXHAUSTED");
      }
    }
    if (upload) {
      if (method !== "POST" || rest !== "attachments:upload") throw new Error("nothing is uploaded there");
      return this.uploaded(chat, q, req.headers, bytes);
    }
    if (method === "POST" && rest === "messages") return this.create(chat, q, body);
    if (method === "PATCH" && /^messages\//.test(rest)) return this.patch(chat, path, q, body);
    if (method === "PATCH" && /^threads\//.test(rest)) return this.retitle(chat, path, q, body);
    if (method === "POST" && rest === "streamMessages") return this.stream(chat, body);
    if (method === "DELETE" && /^streamMessages\//.test(rest)) {
      if (raw) throw new Error("a DELETE has no body");
      if (!this.streams.delete(path)) throw refuse(404, "NOT_FOUND");
      return {};
    }
    throw new Error("there's no such method");
  }

  // ---- the queue

  async queued(name, verb, body) {
    if (verb === "testIamPermissions") {
      if (!body?.permissions?.length) throw new Error("which permissions?");
      return { permissions: body.permissions.filter((p) => this.may[name]?.includes(p)) }; // for something that isn't there: none
    }
    if (!this.may[name]?.includes("pubsub.subscriptions.consume")) throw refuse(this.may[name] ? 403 : 404, this.may[name] ? "PERMISSION_DENIED" : "NOT_FOUND");
    if (verb === "acknowledge") {
      only(body, ["ackIds"], "an acknowledgement");
      if (!body.ackIds?.length) throw new Error("no ackIds");
      for (const id of body.ackIds) {
        const lease = this.leases.get(id);
        if (!lease) throw new Error("an ackId that it never gave out");
        lease.done = true;
        this.queue = this.queue.filter((x) => x !== lease.event);
      }
      return {};
    }
    if (verb !== "pull") throw new Error("no such verb");
    only(body, ["maxMessages"], "a pull"); // returnImmediately is deprecated
    if (!(body.maxMessages > 0)) throw new Error("maxMessages has to be positive");
    const end = Date.now() + this.hold;
    this.pulls = (this.pulls || 0) + 1;
    try {
      for (;;) {
        const due = this.queue.filter((x) => !(x.until > Date.now())).slice(0, body.maxMessages);
        if (due.length) return { receivedMessages: due.map((event) => this.lease(event)) };
        if (Date.now() >= end || this.over) return {};
        await new Promise((r) => { const w = () => { clearTimeout(timer); this.waiting.delete(w); r(); }, timer = setTimeout(w, Math.min(20, end - Date.now())); this.waiting.add(w); });
      }
    } finally {
      this.pulls--;
    }
  }

  lease(event) {
    const ackId = `ack-${++this.n}`, lease = { event, done: false };
    event.until = Date.now() + this.ack;
    event.times = (event.times || 0) + 1;
    this.leases.set(ackId, lease);
    setTimeout(() => { if (!lease.done && !event.careless) this.late++; }, this.ack).unref();
    return { ackId, message: event.message, deliveryAttempt: event.times };
  }

  wake() { for (const w of [...this.waiting]) w(); }

  // Puts something into the queue, as Google Chat does. `times`: how often it comes, all the same.
  publish(event, { times = 1, at = this.now(), careless = false, data = Buffer.from(JSON.stringify(event)).toString("base64") } = {}) {
    const message = { data, messageId: String(++this.n), publishTime: this.stamp(at) };
    for (let i = 0; i < times; i++) this.queue.push({ message, careless });
    this.wake();
  }

  // ---- the chat

  view(chat) {
    if (!chat || chat.left) throw refuse(404, "NOT_FOUND");
    const { who, name, crowd } = chat;
    return crowd ? { name, type: "ROOM", spaceType: "SPACE", displayName: "A room" } : { name, type: "DM", spaceType: "DIRECT_MESSAGE", singleUserBotDm: true, spaceUri: `https://chat.example.org/dm/${who.displayName.toLowerCase()}`, ...(this.sessions ? { sessionState: "THREAD" } : {}) };
  }

  chatOf(who) {
    let c = [...this.chats.values()].find((x) => x.who.name === who.name);
    if (!c) this.chats.set(`spaces/DM${who.name.slice(6)}`, (c = { name: `spaces/DM${who.name.slice(6)}`, who, messages: new Map(), threads: new Map() }));
    return c;
  }

  add(chat, thread, more) {
    const id = `M${++this.n}`, t = thread || `${chat.name}/threads/${id}`, first = !thread;
    if (first) chat.threads.set(t, { title: more.thread?.threadMetadata?.title ?? (more.text || ""), count: 0 });
    else chat.threads.get(t).count++;
    const m = { ...more, name: `${chat.name}/messages/${t.split("/").pop()}.${first ? t.split("/").pop() : id}`, thread: { name: t }, ...(first ? {} : { threadReply: true }), createTime: this.stamp(), edits: 0 };
    chat.messages.set(m.name, m);
    return m;
  }

  // What is said about a file, and then the file itself, as https://developers.google.com/workspace/drive/api/guides/manage-uploads#multipart describes it.
  uploaded(chat, q, headers, bytes) {
    const mark = /^multipart\/related; boundary=([\w-]{1,70})$/.exec(headers["content-type"])?.[1], text = bytes.toString("latin1");
    if (q.get("uploadType") !== "multipart" || !mark) throw new Error("not an upload in two parts");
    if (Number(headers["content-length"]) !== bytes.length) throw new Error("it doesn't say how long it is");
    const [before, about, file, after, ...more] = text.split(`--${mark}`), piece = (s) => /^\r\ncontent-type: ([^\r\n]+)\r\n\r\n([^]*)\r\n$/i.exec(s)?.slice(1);
    const [type, json] = piece(about) || [], [kind, content] = piece(file) || [];
    if (before || more.length || !/^--(?:\r\n)?$/.test(after) || !/^application\/json; charset=utf-8$/i.test(type) || !kind) throw new Error("not the two parts that it should have");
    const said = JSON.parse(Buffer.from(json, "latin1").toString()), data = Buffer.from(content, "latin1");
    only(said, ["filename"], "a file");
    string(said.filename, "a file's name");
    if (!data.length || data.length > 200e6) throw new Error("no file, or a larger one than Google takes");
    if (/\.(?:exe|bat|jar|cmd|com|msi|apk)$/i.test(said.filename)) throw refuse(400, "INVALID_ARGUMENT");
    if (!this.shares(kind)) throw refuse(403, "PERMISSION_DENIED");
    const ref = { resourceName: `${chat.name}/attachments/${++this.n}`, attachmentUploadToken: `not-a-real-upload-${++this.n}` };
    this.uploads.set(ref.attachmentUploadToken, { chat, contentName: said.filename, contentType: kindOf(data) || kind, sum: crypto.createHash("sha256").update(data).digest("hex") });
    return { attachmentDataRef: ref };
  }

  create(chat, q, body) {
    for (const k of q.keys()) if (!["requestId", "messageReplyOption"].includes(k)) throw new Error(`no use for ${k}`);
    checkMessage(body, TOPIC);
    const id = q.get("requestId"), option = q.get("messageReplyOption");
    const raw = JSON.stringify({ ...body, attachment: body.attachment?.map((a) => this.uploads.get(a.attachmentDataRef?.attachmentUploadToken)?.sum) }); // a file that was uploaded again is the same
    if (!id) this.unnamed = (this.unnamed || 0) + 1;
    if (this.requests.has(id)) {
      const had = this.requests.get(id), { made } = had;
      if (raw !== had.raw) throw new Error("another message with the id of an earlier one");
      return made;
    }
    const files = (body.attachment || []).map((a) => {
      only(a, ["attachmentDataRef"], "an attachment");
      const had = this.uploads.get(a.attachmentDataRef?.attachmentUploadToken);
      if (had?.chat !== chat || !a.attachmentDataRef.resourceName) throw new Error("a file that wasn't uploaded for this chat");
      return had;
    });
    if (files.length > 20 || (files.length > 1 && !files.every((f) => isPicture(f.contentType) || isFilm(f.contentType)))) throw new Error("20 pictures and films, or one other file");
    let thread = body.thread?.name || null;
    if (thread) {
      if (!this.sessions) throw new Error("this chat has no threads");
      if (!["REPLY_MESSAGE_OR_FAIL", "REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD"].includes(option)) throw new Error("without a reply option the thread is ignored");
      only(body.thread, ["name"], "a thread to reply in");
      if (!chat.threads.has(thread)) { if (option === "REPLY_MESSAGE_OR_FAIL") throw refuse(404, "NOT_FOUND"); thread = null; } else if (chat.threads.get(thread).count >= this.most) throw refuse(...this.full);
    } else {
      if (option) throw new Error("a reply to nothing");
      if (body.thread) { only(body.thread, ["threadMetadata"], "a new thread"); if (!this.sessions) throw new Error("this chat has no threads"); string(body.thread.threadMetadata.title, "a title", 1024); }
    }
    const { thread: _, ...content } = body, m = this.add(chat, thread, { ...content, ...(files.length ? { attachment: files.map(({ chat: __, ...f }) => f) } : {}), thread: body.thread, sender: { name: "users/app", displayName: "slash-rc desk", type: "BOT" } });
    if (id) this.requests.set(id, { made: this.sent(m), raw });
    return this.sent(m);
  }

  sent(m) { const { edits, ...rest } = m; return structuredClone(rest); }

  patch(chat, name, q, body) {
    if (q.get("updateMask") !== "cardsV2") throw new Error(`updateMask=${q.get("updateMask")}`);
    const m = chat.messages.get(name);
    if (!m) throw refuse(404, "NOT_FOUND");
    if (m.sender.type !== "BOT") throw refuse(403, "PERMISSION_DENIED");
    checkMessage(body, TOPIC, { patch: true });
    Object.assign(m, body, { edits: m.edits + 1 });
    return this.sent(m);
  }

  retitle(chat, name, q, body) {
    if (!["threadMetadata.title", "thread_metadata.title"].includes(q.get("updateMask"))) throw new Error("an update has to name both title and icon, or one of them");
    const t = chat.threads.get(name);
    if (!t) throw refuse(404, "NOT_FOUND");
    string(body?.threadMetadata?.title, "a title", 1024);
    t.title = body.threadMetadata.title;
    return { name, threadMetadata: { title: t.title } };
  }

  stream(chat, body) {
    only(body, ["referencedMessage", "progressText", "markupSyntax"], "a stream");
    if (!this.sessions) throw refuse(400, "FAILED_PRECONDITION");
    const about = chat.messages.get(body.referencedMessage);
    if (!about) throw refuse(404, "NOT_FOUND");
    string(body.progressText, "progressText", 250);
    const name = `${chat.name}/streamMessages/s${++this.n}`, s = { name, thread: about.thread.name, about: about.sender.name, text: body.progressText, token: `chunk-${++this.n}`, said: [body.progressText] };
    this.streams.set(name, s);
    return { name, progressText: s.text, nextChunkToken: s.token };
  }

  streamed(chat, name, q, body) {
    const s = this.streams.get(name);
    if (q.get("updateMask") !== "progressText") throw new Error("only progressText is changed here");
    string(body.progressText, "progressText", 250);
    if (!s || body.nextChunkToken !== s.token) throw refuse(400, "FAILED_PRECONDITION");
    Object.assign(s, { text: body.progressText, token: `chunk-${++this.n}` });
    s.said.push(s.text);
    return { name, progressText: s.text, nextChunkToken: s.token };
  }

  // ---- what people do. Each returns the event, so that a test can send it again.

  event(who, payload, more = {}) {
    return { commonEventObject: { userLocale: "en", hostApp: "CHAT", platform: "WEB", timeZone: { id: "Europe/London", offset: 0 }, ...more.common }, chat: { user: { ...who }, space: more.space, eventTime: this.stamp(more.at), ...payload } };
  }

  says(who, text, { thread = null, how, ...more } = {}) {
    const chat = this.chatOf(who), message = this.sent(this.add(chat, thread, { text, argumentText: text, formattedText: text, sender: { ...who }, ...more.message })), space = this.view(chat);
    const event = this.event(who, { messagePayload: { message: { ...message, space }, space } }, { space, ...more });
    this.publish(event, how);
    return { event, message };
  }

  // The button with this label, as the message is now. `form`: what is in the fields, by name.
  presses(who, message, label, { form, how, chat = this.chatOf(who), ...more } = {}) {
    const buttons = widgets(message).flatMap((w) => w.buttonList?.buttons || []), b = buttons.find((x) => x.text === label);
    if (!b) throw new Error(`no "${label}" in ${buttons.map((x) => x.text).join(", ") || "nothing"}`);
    const { action } = b.onClick;
    for (const name of action.requiredWidgets || []) if (!form?.[name]?.length) throw new Error(`Google asks for ${name} first`);
    const space = this.view(chat), { cardsV2, ...bare } = this.sent(message);
    const event = this.event(who, { buttonClickedPayload: { message: { ...bare, space }, space } }, { space, common: { parameters: Object.fromEntries((action.parameters || []).map((p) => [p.key, p.value])), ...(form ? { formInputs: Object.fromEntries(Object.entries(form).map(([k, value]) => [k, { stringInputs: { value } }])) } : {}) }, ...more });
    this.publish(event, how);
    return event;
  }

  stops(who, stream, more = {}) {
    if (stream.about !== who.name && !more.anyway) throw new Error("Google shows them no Stop button");
    const event = this.event({ name: who.name }, { systemCommandPayload: { systemCommandMetadata: { cancelStream: { streamMessage: stream.name } }, space: stream.name.split("/streamMessages/")[0] } }, more);
    this.publish(event, more.how);
    return event;
  }

  // ---- what people see

  in(who, thread) { return [...this.chatOf(who).messages.values()].filter((m) => !thread || m.thread.name === thread); }
  bot(who, thread) { return this.in(who, thread).filter((m) => m.sender.type === "BOT"); }
  // The thread of a session, by its title.
  thread(who, title) { return [...this.chatOf(who).threads].findLast(([, t]) => t.title === title)?.[0]; }
  find(who, match, thread) { return this.bot(who, thread).findLast((m) => match.test(seen(m))); }
  wait(who, match, thread) { return until(() => this.find(who, match, thread), `${match} in the chat; there is: ${this.bot(who).map(seen).join(" | ").slice(0, 1500)}`); }
}

export const widgets = (m) => m.cardsV2?.flatMap((c) => c.card.sections.flatMap((s) => s.widgets)) || [];
export const buttons = (m) => widgets(m).flatMap((w) => w.buttonList?.buttons.map((b) => b.text) || []);
// Everything there is to read in a message, without its buttons and fields, and what is attached to it.
export const seen = (m) => (m.attachment?.length && m.sender.type === "BOT" ? [...(m.text ? [m.text] : []), ...m.attachment.map((a) => `{${a.contentType.split("/")[0]} ${a.contentName}}`)].join("\n") : m.cardsV2?.length ? widgets(m).filter((w) => w.textParagraph || w.divider).map((w) => (w.divider ? "———" : look(w.textParagraph.text).text)).join("\n") : m.text);
// What is in fixed-width letters, each piece as it is, and where the links lead.
export const mono = (m) => widgets(m).filter((w) => w.textParagraph).flatMap((w) => look(w.textParagraph.text).mono);
export const links = (m) => widgets(m).filter((w) => w.textParagraph).flatMap((w) => look(w.textParagraph.text).links);

// ---- a session, and the bridge between the two

export function fakeSession(core, sid = "atlas", more = {}) {
  const s = core.turnOn({ sid, title: sid, cwd: `/work/${sid}`, harness: { id: "example", app: "Example Tool", who: "Example" }, ...more }, "gchat");
  let n = 0;
  const id = () => `${sid}-${++n}`, got = [], put = (kind, i, rest) => core.put(s, { kind, id: i, ts: new Date().toISOString(), ...rest });
  s.driver.attach({ say: (m) => { got.push(m); if (m.t === "stop") s.driver.stopping?.("next"); }, close: () => {} });
  return {
    s, got,
    says: (text, i = id()) => { put("assistant", i, { text }); return i; },
    typed: (text, via = "terminal", rest = {}) => put("user", id(), { text, via, ...rest }),
    tool: (rest = {}) => put("tool", id(), { name: "shell", summary: "npm test", state: "done", input: { command: "npm test" }, out: "SECRET OUTPUT", ...rest }),
    shows: (files, more) => put("shown", id(), { ...(files.length ? { files } : {}), ...more }),
    works: () => core.began(s),
    done: (rest = {}) => { put("turn", id(), { ms: 1000, ...rest }); core.finished(s, "done"); },
    asks: (a, seconds = 60) => core.ask(s, { ask: "permission", tool: "shell", input: { command: "npm test" }, ...a }, seconds),
    question: (questions, seconds = 60) => core.ask(s, { ask: "question", tool: "AskUserQuestion", input: { questions } }, seconds),
  };
}

// Times that are as far apart as the real ones are, only shorter.
export const FAST = { paceMs: 25, waitMs: 20, beatMs: 40, laterMs: 30, refusedMs: 150, statusMs: 25, keepMs: 200 };

// google: options for the stand-in above. g: one that is running already.
export async function setUp(t, { Service, google, g: running, dir = tempDir(), show = "answers", options = {}, minutes = 10, readMs = 0, who = account(), core, bridge } = {}) {
  const g = running || (await FakeGoogle.start(null, google)), lines = [], store = new ChatStore("gchat", `${dir}/chat-gchat.json`);
  store.account ??= who;
  core ??= new Core({ config: structuredClone(DEFAULTS), computer: "desk", log: (l) => lines.push(l), devices: { gchat: store } });
  core.devices.gchat = store;
  const chat = new Chat({ id: "gchat", app: "Google Chat", Service, store, computer: "desk", readMs, minutes, show, ms: bridge, log: (l) => lines.push(l), options: { urls: g.urls, ...FAST, ...options } });
  chat.use(core);
  const stop = () => { chat.stop(); for (const { sid } of [...core.sessions.values()]) core.turnOff(sid); };
  t.after(() => { stop(); if (!running) g.close(); });
  return { g, core, chat, store, lines, dir, stop, service: chat.service, pair: async (whom = ADA) => {
    chat.pair();
    await until(() => chat.state === "on", "the connection");
    const { message } = g.says(whom, "hi"), said = await g.wait(whom, /Your number is \d{3} \d{3}/, g.sessions && message.thread.name);
    return chat.confirm(/(\d{3}) (\d{3})/.exec(seen(said)).slice(1).join(""));
  } };
}
