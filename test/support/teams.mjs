// Microsoft's side of a bot in Teams, on this machine and as strict as the documentation says: the sign-in, the connections (the
// connect call, SignalR's negotiation, the socket and what is said on it), and the requests that post and change messages. The
// people are in here as well: they write to the bot and press its buttons. Whatever the bot does against a rule is put into
// `wrong`, which has to be empty at the end of every test.
import "./home.mjs";
import crypto from "node:crypto";
import http from "node:http";
import { kindOf, shapeOf } from "../../lib/kinds.mjs";
import { until } from "./daemon.mjs";

export const BOT = "b0700000-0000-4000-8000-000000000001", TEAM = "7ea40000-0000-4000-8000-000000000002", SECRET = "not-a-real-client-secret";
const person = (name, n, more = {}) => ({ name, id: `00000000-0000-4000-8000-0000000000${n}`, tenant: TEAM, upn: `${name.toLowerCase()}@example.org`, region: "emea", ...more });
export const ADA = person("Ada", "a1"), EVE = person("Eve", "e1", { region: "amer" });
export const GUS = person("Gus", "91", { upn: "gus_partner.example#EXT#@example.org" }); // a guest
export const OLA = person("Ola", "01", { tenant: "0e0e0e00-0000-4000-8000-000000000009" }); // from another organization

const END = "\x1e", GAP = /\u200b/g, HARD = /\u00a0/g;
const LIMITS = { send: [[1e3, 7], [2e3, 8], [30e3, 60], [3600e3, 1800]], members: [[1e3, 14], [2e3, 16], [30e3, 120], [3600e3, 3600]] };
const encoded = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Just enough of a WebSocket server for one client that sends whole texts.
class Wire {
  constructor(socket, key, { onText, onClose }) {
    Object.assign(this, { socket, open: true, left: Buffer.alloc(0) });
    const accept = crypto.createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.on("error", () => {});
    socket.on("close", () => { this.open = false; onClose(); });
    socket.on("data", (d) => {
      let b = Buffer.concat([this.left, d]);
      while (b.length >= 6) {
        let n = b[1] & 127, at = 2;
        if (n === 126) { n = b.readUInt16BE(2); at = 4; } else if (n === 127) { n = Number(b.readBigUInt64BE(2)); at = 10; }
        if (b.length < at + 4 + n) break;
        const mask = b.subarray(at, at + 4), data = Buffer.from(b.subarray(at + 4, at + 4 + n)).map((x, i) => x ^ mask[i & 3]), op = b[0] & 15;
        b = b.subarray(at + 4 + n);
        if (op === 1) onText(data.toString());
        else if (op === 8) this.end();
      }
      this.left = b;
    });
  }
  frame(op, data) {
    const n = data.length, head = n < 126 ? Buffer.from([128 | op, n]) : n < 65536 ? Buffer.from([128 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([128 | op, 127]), (() => { const l = Buffer.alloc(8); l.writeBigUInt64BE(BigInt(n)); return l; })()]);
    if (this.open && this.socket.writable) this.socket.write(Buffer.concat([head, data]));
  }
  text(s) { this.frame(1, Buffer.from(s)); }
  end() { this.frame(8, Buffer.from([3, 232])); this.socket.end(); }
  cut() { this.socket.destroy(); } // as when a network goes away
}

// ---- cards. `problems`: what Teams wouldn't take, or would show as something else than it is.

const ONE_OF = {
  spacing: ["None", "ExtraSmall", "Small", "Default", "Medium", "Large", "ExtraLarge", "Padding"], size: ["Small", "Default", "Medium", "Large", "ExtraLarge"], weight: ["Lighter", "Default", "Bolder"],
  color: ["Default", "Dark", "Light", "Accent", "Good", "Warning", "Attention"], fontType: ["Default", "Monospace"],
};
const KNOWN = {
  RichTextBlock: ["spacing", "inlines"], TextRun: ["text", "size", "weight", "color", "fontType", "isSubtle", "italic", "strikethrough", "selectAction"], "Action.OpenUrl": ["url"], Table: ["spacing", "firstRowAsHeaders", "columns", "rows"], TableRow: ["cells"], TableCell: ["items"], Container: ["spacing", "style", "items"], ActionSet: ["spacing", "actions"],
  "Action.Execute": ["title", "verb", "data", "associatedInputs"], "Input.ChoiceSet": ["id", "label", "style", "wrap", "isMultiSelect", "choices", "isRequired", "errorMessage"], "Input.Text": ["id", "label", "isMultiline", "maxLength"],
};
// What the card libraries of some clients make of a run of text, though the documentation says it's plain.
const MEANS_SOMETHING = [/(\*+)[^*]+\*/, /(_+)[^_]+_/, /\]\(/, /(^|[[\])\n])([-+*]|\d+\.) /, /\{\{/, /:\/\//, /<\/?at>/i, /\n/, /^ | {2}/];

export function problems(card) {
  const out = [], say = (what) => out.push(what), ids = new Set();
  if (card?.type !== "AdaptiveCard" || !["1.4", "1.5", "1.6"].includes(card.version)) say("not a card that every client takes");
  const walk = (e) => {
    if (!KNOWN[e.type]) return say(`${e.type} isn't drawn everywhere`);
    for (const k of Object.keys(e)) if (k !== "type" && !KNOWN[e.type].includes(k)) say(`${e.type} has no ${k}`);
    for (const [k, all] of Object.entries(ONE_OF)) if (k in e && !all.includes(e[k])) say(`${k} can't be ${e[k]}`);
    if (e.type === "Container" && !["default", "emphasis", "accent", "good", "attention", "warning"].includes(e.style)) say(`a container can't be ${e.style}`);
    if (e.type.startsWith("Input.")) {
      if (!e.id || ids.has(e.id)) say("an input needs an id of its own");
      ids.add(e.id);
      if (!e.label) say("an input needs a label");
    }
    if (e.type === "Input.ChoiceSet" && !(e.choices?.length && e.wrap && e.choices.every((c) => c.title && typeof c.value === "string" && !/[*_[\]`]|^\s*([-+]|\d+[.)])\s/.test(c.title)))) say("a list needs choices that come out as they are");
    if (e.type === "TextRun") {
      if (!e.text || typeof e.text !== "string") return say("a run needs text");
      for (const re of MEANS_SOMETHING) if (re.test(e.text)) say(`a run would be changed: ${JSON.stringify(e.text)}`);
      if (/[^\s\u200b]{25}/u.test(e.text)) say(`a run would be cut off: ${JSON.stringify(e.text)}`);
    }
    if (e.type === "Action.OpenUrl" && !/^(https?:\/\/|mailto:)[^\s]+$/.test(e.url)) say(`a link to ${e.url}`);
    if (e.type === "Table" && !(e.rows.length && e.columns.length && e.rows.every((r) => r.type === "TableRow" && r.cells.length === e.columns.length) && e.columns.every((c) => c.width >= 1))) say("a table with holes");
    if (e.type === "TableCell" && !e.items.length) say("an empty cell");
    if (e.type === "Action.Execute" && !(e.title && !e.title.includes("\n") && e.title.length <= 40 && e.verb && e.data && typeof e.data === "object")) say("a button needs a short title, a verb and data");
    if (e.type === "ActionSet" && !(e.actions?.length >= 1 && e.actions.length <= 6)) say("one to six buttons");
    for (const x of [...(e.inlines || []), ...(e.items || []), ...(e.actions || []), ...(e.rows || []), ...(e.cells || []), ...(e.selectAction ? [e.selectAction] : [])]) walk(x);
    if (e.type === "RichTextBlock" && !e.inlines?.length) say("an empty block");
    return undefined;
  };
  if (!card?.body?.length) say("an empty card");
  else card.body.forEach(walk);
  return out;
}

const every = (card) => { const out = []; const walk = (e) => { out.push(e); [...(e.items || []), ...(e.actions || []), ...(e.rows || []), ...(e.cells || [])].forEach(walk); }; card.body.forEach(walk); return out; };
export const buttons = (card) => every(card).filter((e) => e.type === "Action.Execute");
export const inputs = (card) => every(card).filter((e) => e.type.startsWith("Input."));
const seen = (s) => (s === "\u00a0" ? "" : s.replace(GAP, "").replace(HARD, " ")); // a block has to have something in it, so an empty line is a space
// What a person reads: the lines of a card and, in brackets, its buttons; or a message, without the marks for bold and the escapes; or a picture's name.
export function look({ text, attachments }) {
  const { content: card, contentUrl, name } = attachments?.[0] || {};
  if (contentUrl) return `{${contentUrl.slice(5, contentUrl.indexOf("/"))} ${name}}`;
  if (!card) return seen(text).replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/&(lt|gt|amp);/g, (_, n) => ({ lt: "<", gt: ">", amp: "&" })[n]).replace(/ {2}$/gm, "").replaceAll("**", "");
  return every(card).filter((e) => e.type === "RichTextBlock").map((e) => seen(e.inlines.map((x) => x.text).join(""))).concat(buttons(card).map((b) => `[${b.title}]`)).join("\n");
}
// The text in the boxes only: commands, files, what is allowed for the session.
export const boxes = ({ attachments }) => every(attachments[0].content).filter((e) => e.type === "Container").map((c) => c.items.map((e) => seen(e.inlines.map((x) => x.text).join(""))).join("\n"));

// ---- the service

export class FakeTeams {
  constructor(more) {
    Object.assign(this, {
      threads: true, socketMode: true, version: 1, life: 3600, deadline: 2500, skew: 0, tokenLife: 3599, twice: false, hop: false, // what a test can change
      wrong: [], log: [], tokens: new Map(), keys: new Map(), lines: new Set(), messages: [], answers: [], n: 0, tooMany: 0, down: {}, slow: 0, until: 0, sent: {}, trouble: 0, blocked: false, counts: { token: 0, connect: 0, replaced: 0, ping: 0, typing: 0 }, ...more,
    });
  }

  static async start(t, more) {
    const f = new FakeTeams(more);
    f.server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => setTimeout(() => f.asked(req, Buffer.concat(chunks).toString(), res), f.lag?.(req) || 0)); // some take longer to get here
    });
    f.server.on("upgrade", (req, socket) => f.upgrade(req, socket));
    await new Promise((r) => { f.server.listen(0, "127.0.0.1", r); });
    f.host = `127.0.0.1:${f.server.address().port}`;
    t?.after(() => f.close());
    return f;
  }

  close() {
    this.server.close();
    this.server.closeAllConnections();
    for (const l of this.lines) l.wire.cut();
  }

  get to() {
    return { login: `http://${this.host}/login`, connect: (region) => `http://${this.host}/${region}/v3/websockets/connect`, serves: (url) => url.host === this.host };
  }
  now() { return Date.now() + this.skew; }
  id() { return String(1.7e12 + ++this.n); }
  bad(what) { this.wrong.push(what); }

  asked(req, body, res) {
    const url = new URL(req.url, `http://${this.host}`), [area, ...rest] = url.pathname.slice(1).split("/").map(decodeURIComponent);
    const answer = (status, json, headers = {}) => {
      res.writeHead(status, { date: new Date(this.now()).toUTCString(), "content-type": "application/json", ...headers });
      res.end(json === undefined ? "" : JSON.stringify(json));
    };
    const no = (status, code, message = code, headers) => answer(status, { error: { code, message } }, headers);
    if (url.search.includes("token") || url.search.includes("secret")) this.bad("a key in an address");
    if (req.method !== "GET" && !req.headers["content-length"]) this.bad("no Content-Length");
    if (this.down[area]) return answer(this.down[area], undefined, this.down.headers);
    if (area === "login") return this.signIn(rest, req, new URLSearchParams(body), answer);
    if (rest[0] === "client") return this.negotiate(area, rest, url, req, answer);
    const token = /^Bearer (.+)$/.exec(req.headers.authorization)?.[1];
    if (!(this.tokens.get(token) > Date.now())) return no(401, "Unauthorized", "Unauthenticated request");
    if (rest.join("/") === "v3/websockets/connect") return this.connect(area, req, body, answer, no);
    if (area === "emea" || area === "amer") return this.rest(req, rest, body, answer, no);
    this.bad(`nothing at ${url.pathname}`);
    return answer(404);
  }

  signIn(rest, req, form, answer) {
    this.counts.token++;
    const no = (status, error) => answer(status, { error, error_description: "AADSTS0000000: words that are not to be shown or logged", error_codes: [0], trace_id: "0" });
    if (req.method !== "POST" || !/^application\/x-www-form-urlencoded/.test(req.headers["content-type"]) || rest.slice(1).join("/") !== "oauth2/v2.0/token" || form.get("grant_type") !== "client_credentials" || form.get("scope") !== "https://api.botframework.com/.default") {
      this.bad("not a request for a token");
      return no(400, "invalid_request");
    }
    if (rest[0] !== TEAM) return no(400, "invalid_request");
    if (form.get("client_id") !== BOT) return no(400, "unauthorized_client");
    if (form.get("client_secret") !== SECRET || this.expired) return no(401, "invalid_client");
    const token = `not-a-real-token-${++this.n}`;
    this.tokens.set(token, Date.now() + this.tokenLife * 1000);
    return answer(200, { token_type: "Bearer", expires_in: this.tokenLife, ext_expires_in: this.tokenLife, access_token: token });
  }

  connect(region, req, body, answer, no) {
    this.counts.connect++;
    if (req.method !== "POST" || body || req.headers["content-length"] !== "0") this.bad("connect is a POST with nothing in it");
    if (!["amer", "emea", "apac"].includes(region)) this.bad(`there is no region ${region}`);
    if (!this.socketMode || this.off === region) return no(403, "Forbidden", "Socket mode is not enabled for this bot.");
    const replaces = req.headers["x-ms-socket-replaces-connection-id"], open = [...this.lines].filter((l) => l.region === region && l.wire.open);
    if (replaces && !open.some((l) => l.id === replaces)) this.bad("replaces a connection that isn't there");
    if (open.length - (replaces ? 1 : 0) >= 4) return no(429, "TooManyRequests", "This bot already has 4 socket connections open in this region.", { "retry-after": "1" });
    const key = `not-a-real-key-${++this.n}`;
    this.keys.set(key, { region, replaces, ends: Date.now() + this.life * 1000 });
    return answer(200, { url: `http://${this.host}/${region}/client/?hub=bothub&asrs.op=%2Fsockets`, accessToken: key, expiresIn: this.life, protocolVersion: this.version });
  }

  negotiate(region, rest, url, req, answer) {
    const key = /^Bearer (.+)$/.exec(req.headers.authorization)?.[1], k = this.keys.get(key);
    if (req.method !== "POST" || rest[1] !== "negotiate" || url.searchParams.get("negotiateVersion") !== "1" || url.searchParams.get("hub") !== "bothub" || url.searchParams.get("asrs.op") !== "/sockets") this.bad("not a negotiation");
    if (!k || k.region !== region) return answer(401);
    if (this.hop && !k.hopped) {
      const next = `not-a-real-key-${++this.n}`;
      this.keys.delete(key);
      this.keys.set(next, { ...k, hopped: true });
      return answer(200, { url: `http://${this.host}/${region}/client/?hub=bothub&asrs.op=%2Fsockets&hop=1`, accessToken: next });
    }
    k.token = crypto.randomBytes(12).toString("base64"); // has characters that an address can't have
    return answer(200, { negotiateVersion: 1, connectionId: `c${this.n}`, connectionToken: k.token, availableTransports: [{ transport: "WebSockets", transferFormats: ["Text", "Binary"] }] }, { "set-cookie": "affinity=here; Path=/; HttpOnly" });
  }

  upgrade(req, socket) {
    const url = new URL(req.url, `http://${this.host}`), region = url.pathname.split("/")[1], key = /^Bearer (.+)$/.exec(req.headers.authorization)?.[1], k = this.keys.get(key);
    if (!k || k.used || k.region !== region || url.searchParams.get("id") !== k.token || req.headers.cookie !== "affinity=here") {
      this.bad("a socket that wasn't negotiated, or a key that was used before");
      return socket.destroy();
    }
    k.used = true;
    const l = { region, id: `line-${++this.n}`, ready: false, shaken: false, waiting: new Map(), heard: Date.now() };
    l.wire = new Wire(socket, req.headers["sec-websocket-key"], { onText: (s) => this.told(l, s), onClose: () => { this.lines.delete(l); clearInterval(l.beat); clearTimeout(l.end); } });
    this.lines.add(l);
    l.end = setTimeout(() => l.wire.cut(), k.ends - Date.now());
    l.began = () => {
      if (this.mute) return;
      this.say(l, { type: 1, target: "SocketReady", arguments: [{ protocolVersion: 1, botKey: BOT, connectionId: l.id }] });
      l.ready = true;
      const old = [...this.lines].find((x) => x.id === k.replaces);
      if (!old) return;
      this.counts.replaced++;
      old.ready = false;
      this.late?.(old); // what was on its way through the old one still has to be answered there
    };
    return undefined;
  }

  say(l, m) {
    if (!this.mute) l.wire.text(JSON.stringify(m) + END);
  }

  told(l, s) {
    if (!s.endsWith(END)) return this.bad("a message without its end");
    if (s.length > 1e6) this.bad("an answer of more than 1 MB");
    for (const part of s.slice(0, -1).split(END)) {
      const m = JSON.parse(part);
      if (!l.shaken) {
        if (m.protocol !== "json" || m.version !== 1) this.bad("not a handshake");
        l.shaken = true;
        l.wire.text(`{}${END}{"type":6}${END}`);
        l.beat = setInterval(() => this.say(l, { type: 6 }), 50);
        l.began();
      } else if (m.type === 6) this.counts.ping++;
      else if (m.type === 3) {
        if (("result" in m) === ("error" in m)) this.bad("an answer has a result or an error");
        if (!l.waiting.has(m.invocationId)) this.bad("an answer to nothing");
        l.waiting.get(m.invocationId)?.(m);
        l.waiting.delete(m.invocationId);
      } else this.bad(`a message of type ${m.type}`);
    }
    return undefined;
  }

  closing(code, reconnect) {
    for (const l of this.lines) {
      this.say(l, { type: 1, target: "SocketClosing", arguments: [{ protocolVersion: 1, botKey: BOT, connectionId: l.id, code, reason: "words that can change", reconnect }] });
      l.wire.end();
    }
  }
  drop(region) {
    for (const l of this.lines) {
      if (region && l.region !== region) continue;
      l.ready = false;
      l.wire.cut();
    }
  }
  up(region) { return [...this.lines].filter((l) => l.ready && (!region || l.region === region)).length; }

  // ---- posting

  rest(req, [tenant, v3, what, chatId, kind, id, ...more], body, answer, no) {
    if (tenant !== TEAM || v3 !== "v3" || what !== "conversations" || more.length) {
      this.bad(`not the address that came with the event: ${req.url}`);
      return answer(404);
    }
    const chat = /^(?:19:|a:)([^@]+)/.exec(chatId)?.[1], who = [ADA, EVE, GUS, OLA].find((p) => p.id === chat);
    if (!who || this.gone) return no(404, "ConversationNotFound", "Conversation not found.");
    const now = Date.now(), sort = kind === "members" ? "members" : "send", times = (this.sent[`${chat} ${sort}`] ??= []);
    if (now < this.until && now > this.toldAt + 250) this.bad("a request before the time that Retry-After said"); // what was on its way already couldn't know
    if (this.slow) {
      Object.assign(this, { toldAt: now, until: now + this.slow * 1000 });
      this.slow = 0;
      const dated = new Date(this.now() + (this.until - now) + 999).toUTCString(); // whole seconds only, like the Date beside it
      return no(429, "TooManyRequests", "Slow down.", { "retry-after": this.dated ? dated : String((this.until - now) / 1000) });
    }
    times.push(now);
    if (LIMITS[sort].some(([ms, most]) => times.filter((t) => now - t < ms).length > most)) {
      this.tooMany++;
      return no(429, "TooManyRequests", "Slow down.", { "retry-after": "1" });
    }
    if (kind === "members" && req.method === "GET") {
      if (id !== `29:${who.id}`) return no(404, "MemberNotFoundInConversation");
      if (this.trouble-- > 0) return no(503, "ServiceUnavailable");
      this.log.push(["member", who.name]);
      return answer(200, { id, name: who.name, aadObjectId: who.id, email: who.upn, ...(this.nameless ? {} : { userPrincipalName: who.upn }), tenantId: who.tenant, userRole: "user" });
    }
    if (!/^application\/json/.test(req.headers["content-type"])) this.bad("not sent as JSON");
    const a = JSON.parse(body), [, kind64, data] = /^data:([\w/+-]+);base64,([A-Za-z0-9+/]+=*)$/.exec(a.attachments?.[0]?.contentUrl) || [], long = (body.length - (data?.length || 0)) * 2; // the picture itself doesn't count
    if (long > 80 * 1024) this.bad("more than the 80 KB that Teams is sure to take");
    if (long > 100 * 1024) return no(413, "MessageSizeTooBig");
    if (a.type === "typing" && req.method === "POST") {
      this.counts.typing++;
      return answer(200, {});
    }
    const card = a.attachments?.[0];
    if (a.type !== "message" || (!a.text === !card)) this.bad("a message is a text or a card, never both: Teams splits it, and gives no id");
    if (a.text && (a.textFormat !== "extendedmarkdown" || /!\[/.test(a.text.replace(/^(`{3,})[^\n]*\n[^]*?\n\1$/gm, "")))) this.bad(`a text that Teams would make something of: ${a.text}`);
    if (card?.contentUrl) {
      const bytes = Buffer.from(data || "", "base64"), { w, h } = shapeOf(kind64, bytes) || {};
      if (a.attachments.length !== 1 || Object.keys(card).sort().join() !== "contentType,contentUrl,name" || card.contentType !== kind64 || kindOf(bytes) !== kind64) this.bad("not a picture");
      if (!["image/png", "image/jpeg", "image/gif"].includes(kind64) || !(bytes.length <= 1024 ** 2 && w <= 1024 && h <= 1024)) this.bad(`a picture that Teams doesn't take: ${kind64}, ${w} x ${h}, ${bytes.length} bytes`);
    } else if (card) {
      if (a.attachments.length !== 1 || card.contentType !== "application/vnd.microsoft.card.adaptive") this.bad("not a card");
      for (const p of problems(card.content)) this.bad(p);
      if (buttons(card.content).length && !a.summary) this.bad("a prompt needs a summary for the notification");
    }
    if (this.picky?.(a)) return no(400, "BadArgument", "Not this one.");
    if (this.blocked) return no(403, "ConversationBlockedByUser", "User blocked the conversation with the bot.");
    if (req.method === "PUT" && kind === "activities") {
      const m = this.messages.find((x) => x.id === id && x.chat === chat && x.bot);
      if (!m) return no(404, "ActivityNotFoundInConversation", "Message does not exist.");
      Object.assign(m, { activity: a, edits: m.edits + 1 });
      return answer(200, { id });
    }
    if (req.method !== "POST" || !["activities", "replyChains"].includes(kind) || (kind === "activities" && id)) {
      this.bad(`no such request: ${req.method} ${kind}`);
      return answer(405);
    }
    if (kind === "replyChains") {
      if (!chatId.startsWith("19:")) return no(400, "BadArgument", "conversationId must be a thread id (19:...@...), not a reply-chain id (;messageid=) or a user id; the reply chain is identified by replyChainId");
      if (!this.threads) return no(400, "BadArgument", "Reply chains is not allowed in this thread type.");
      const root = this.messages.find((m) => m.id === id && m.chat === chat && !m.root);
      if (!root) return no(404, "ActivityNotFoundInConversation", "Message does not exist in the thread.");
      if (root.activity?.attachments) this.bad("a thread can't begin with a card");
    }
    const m = { id: this.id(), chat, root: kind === "replyChains" ? id : null, bot: true, activity: a, edits: 0 };
    this.messages.push(m);
    return answer(201, { id: m.id });
  }

  // ---- what a person sees

  in(root) { return this.messages.filter((m) => m.root === root); }
  roots(who = ADA) { return this.messages.filter((m) => m.bot && !m.root && m.chat === who.id); }
  texts(root) { return this.in(root).filter((m) => m.bot).map((m) => look(m.activity)); }
  // The newest card with a button of that name.
  card(title, after) { return this.messages.filter((m) => m.bot && m.activity.attachments?.[0].content && m !== after && buttons(m.activity.attachments[0].content).some((b) => b.title === title)).at(-1); }
  next(title, after) { return until(() => this.card(title, after), `a card with "${title}"`); }

  // ---- what a person does. Everything goes through the socket of their region, and has to be answered there in time.

  event(who, more) {
    return {
      channelId: "msteams", timestamp: new Date(this.now()).toISOString(), serviceUrl: `http://${this.host}/${who.region === "apac" ? "emea" : who.region}/${TEAM}/`,
      from: { id: `29:${who.id}`, name: who.name, aadObjectId: who.id }, conversation: { conversationType: "personal", tenantId: who.tenant, id: `a:${who.id}` }, recipient: { id: `28:${BOT}`, name: "Ada's rc" },
      ...more, channelData: { tenant: { id: who.tenant }, chat: { id: `19:${who.id}@unq.gbl.spaces` }, ...more.channelData },
    };
  }

  async deliver(region, a, { twice = this.twice, line } = {}) {
    const l = line || [...this.lines].filter((x) => x.ready && x.region === region).at(-1);
    if (!l) return null; // nothing is kept for later
    const type = a.type === "invoke" ? "invoke" : "activity", envelopeId = `envelope-${++this.n}`, invocationId = String(++this.n), began = Date.now();
    const got = new Promise((resolve) => { l.waiting.set(invocationId, resolve); setTimeout(resolve, this.deadline).unref(); });
    this.say(l, { type: 1, invocationId, target: "Activity", arguments: [{ protocolVersion: 1, type, envelopeId, botKey: BOT, cv: "0", deadlineMs: 25000, ...(type === "invoke" ? {} : { ackRequired: true }), headers: { "x-ms-tenant-id": [TEAM] }, payload: a, ...this.envelope }] });
    const again = twice ? this.deliver(region, a, { twice: false }) : null;
    const r = (await got)?.result;
    if (!r || r.protocolVersion !== 1 || r.envelopeId !== envelopeId || !(r.status >= 100 && r.status <= 599) || (r.botKey && r.botKey !== BOT)) this.bad(`an event wasn't answered in time, or not as it should be: ${JSON.stringify(r)}`);
    if (type === "activity" && (Date.now() - began > 1000 || r?.body)) this.bad("a message has to be acknowledged at once, with nothing else");
    if (twice) {
      const second = await again;
      if (JSON.stringify(second?.body) !== JSON.stringify(r?.body)) this.bad("the same event got another answer the second time");
    }
    return r;
  }

  // root: the thread it is written in. quote: the message it replies to, where there are no threads. line: the socket it comes through.
  async write(who, text, { root = null, quote, change = (a) => a, line } = {}) {
    const id = this.id();
    this.messages.push({ id, chat: who.id, root, bot: false, text });
    return this.deliver(who.region, change(this.event(who, {
      type: "message", id, text: quote ? `<quoted messageId="${quote}"/> ${text}` : text, textFormat: "plain", attachments: [{ contentType: "text/html", content: `<p>${encoded(text)}</p>` }],
      entities: [{ type: "clientInfo", platform: "iOS" }, ...(quote ? [{ type: "quotedReply", quotedReply: { messageId: quote, senderId: `28:${BOT}`, validatedMessageReference: true } }] : [])],
      channelData: this.threads ? { replyChain: { id: root || id } } : {},
    })), { line });
  }

  // What the bot said to them in answer to something, after `from`.
  async said(who, from) { return until(() => this.messages.slice(from).find((m) => m.bot && m.chat === who.id && !m.activity.attachments), "an answer").then((m) => look(m.activity)); }

  // Presses a button, with what was filled in. Returns what they see then: the card, or a short text over it.
  async press(who, m, title, filled = {}, change = (a) => a) {
    const card = m.activity.attachments[0].content, b = buttons(card).find((x) => x.title === title);
    if (!b) throw new Error(`no "${title}" in ${buttons(card).map((x) => x.title)}`);
    if (b.associatedInputs !== "none") for (const i of inputs(card)) if (i.isRequired && !filled[i.id]) return i.errorMessage;
    const r = await this.deliver(who.region, change(this.event(who, {
      type: "invoke", id: `f:${crypto.randomUUID()}`, name: "adaptiveCard/action", replyToId: m.id, value: { action: { type: "Action.Execute", title, verb: b.verb, data: { ...b.data, ...(b.associatedInputs === "none" ? {} : filled) } }, trigger: "manual" },
      channelData: this.threads ? { replyChain: { id: m.root || m.id } } : {},
    })));
    const body = r?.body;
    if (r?.status !== 200 || body?.statusCode !== 200) return this.bad("a press got no answer that Teams can show");
    if (body.type === "application/vnd.microsoft.activity.message") return body.value;
    if (body.type !== "application/vnd.microsoft.card.adaptive") return this.bad(`a press was answered with ${body.type}`);
    for (const p of problems(body.value)) this.bad(p);
    return look({ attachments: [{ content: body.value }] });
  }
}
