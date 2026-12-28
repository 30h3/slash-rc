// Microsoft Teams, as a place to follow a session from. What people do there comes over "socket mode": connections that this
// computer opens, so nothing has to be reachable from outside. It is a preview, meant for developing and testing, and Microsoft
// can change or end it. What the bot says goes out as ordinary HTTPS requests.
//
// Everything about Teams in here is from learn.microsoft.com/microsoftteams/platform as it was in December 2026: the connection from
// agents-in-teams/connect-agent-without-sdk, threads (a preview too) from bots/how-to/conversations/agent-chat-threads, limits from
// bots/how-to/rate-limit, texts from bots/how-to/format-your-bot-messages, cards from task-modules-and-cards/cards/cards-format, pictures from
// bots/how-to/bots-filesv4.
import { fileURLToPath } from "node:url";
import { tokenizer } from "../../web/markdown.js";
import { isDeep } from "../../web/plain.js";
import { Marked } from "../../web/vendor/marked.js";
import { WebSocket } from "../vendor/ws.mjs";
import { ownWords, spaced, under } from "./cards.mjs";
import { bytesOf, timeFor } from "./upload.mjs";
import { clock, setUpAgain } from "./words.mjs";

const SCOPE = "https://api.botframework.com/.default"; // one token, for connecting and for sending
const REGIONS = ["amer", "emea", "apac"]; // what somebody does comes through one of them, and only then is it known which
const MOST_BYTES = 80e3; // of one message, counted the way Teams does, two for each character. It takes 100 KB with what it adds itself
const MOST_IN = 4 * 1024 * 1024;
// A picture goes along in a message, one in each, which isn't counted with the message's own size. Teams takes these kinds. For any other file it wants
// a room in the person's OneDrive, and asks them each time. Words beside a picture would make two messages of it, whose names nobody says.
const FILES = { most: 1, caption: 0, picture: { types: ["image/png", "image/jpeg", "image/gif"], bytes: 1e6, px: 1024 } };

// How many requests go to one chat in how much time: first how many for what is said in a session, then how many with what somebody
// waits for, like a prompt. Microsoft allows 7, 8, 60 and 1800.
const PACE = [[1e3, 5, 6], [2e3, 6, 7], [30e3, 50, 58], [3600e3, 1700, 1790]];

export const MICROSOFT = {
  login: "https://login.microsoftonline.com",
  connect: (region) => `https://${region}.botapi.skype.com/v3/websockets/connect`,
  // Who may see the bot's token. The address to write to comes with each event, so it is looked at first.
  serves: ({ protocol, hostname }) => protocol === "https:" && (hostname === "smba.trafficmanager.net" || hostname.endsWith(".teams.microsoft.com")),
};

const MS = {
  call: 20e3, // for an answer to a request
  ready: 30e3, // for a new socket to be told that it's in use
  ping: 15e3, silence: 30e3, // Microsoft says something at least every 15 s
  early: 60e3, drain: 5e3, // a socket lasts an hour: when the next one is opened, and how long the old one is kept then
  tick: 5e3, slept: 20e3,
  some: 10e3, // how long all regions get, before those that are there will do
  again: [1e3, 2e3, 4e3, 8e3, 15e3], refused: 60e3,
  hold: 4e3, most: 15e3, // how long a press waits to be answered with the card as it is then; Teams gives it 25 s
  patience: 5e3, urgent: 30e3, // how long a message waits for its turn, before the bridge is told to come back later
};

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);

// ---- requests

// `code` ends up in the log: a number, or one of Microsoft's own words for what is wrong, and never a word of a message.
const failure = (code, more) => Object.assign(new Error(code), { code, ...more });
// The bot's keys are refused, or there is no such connection any more: trying again is no use. The text says what to do, and `then`
// what to do after that.
const refusal = (text, fix) => Object.assign(new Error(text), { code: "refused", refused: true, fix });

// signal: what ends it, or a list of those.
async function http(url, { signal, ms = MS.call, ...init }) {
  const all = new AbortController(), end = () => all.abort(), ends = [signal].flat().filter(Boolean);
  const timer = setTimeout(end, ms);
  for (const s of ends) s.addEventListener("abort", end, { once: true });
  if (ends.some((s) => s.aborted)) end();
  try {
    const r = await fetch(url, { redirect: "manual", ...init, signal: all.signal }), text = await r.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* a proxy's page, or nothing */ }
    return { status: r.status, headers: r.headers, body: body && typeof body === "object" ? body : null };
  } catch {
    throw failure(ends.some((s) => s.aborted) ? "stopped" : "unreachable");
  } finally {
    clearTimeout(timer);
    for (const s of ends) s.removeEventListener("abort", end);
  }
}

// How long the other side said to wait: in seconds, or until a time on its own clock.
function told(headers) {
  const v = headers.get("retry-after")?.trim();
  if (!v) return undefined;
  const ms = /^\d+(\.\d+)?$/.test(v) ? v * 1000 : Date.parse(v) - (Date.parse(headers.get("date")) || Date.now());
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}

const SET_UP = (hub) => `Then ${setUpAgain("teams", hub)}.`;
// By the kind of error only: Microsoft asks not to go by the numbers and words that come with it.
const SIGN_IN = {
  invalid_client: "Microsoft doesn't accept the bot's secret: it is wrong, or it has run out. In a terminal, teams app auth secret create makes a new one.",
  unauthorized_client: "Microsoft doesn't know this bot in your organization. It may have been removed or switched off, or the client id and the tenant id don't belong together. In a terminal, teams app list shows the bots you have.",
};

async function signIn({ bot, team, secret }, { to, ms, signal }) {
  const r = await http(`${to.login}/${encodeURIComponent(team)}/oauth2/v2.0/token`, { method: "POST", signal, ms: ms.call, body: new URLSearchParams({ grant_type: "client_credentials", client_id: bot, client_secret: secret, scope: SCOPE }) });
  if (r.status === 200 && typeof r.body?.access_token === "string") {
    const life = (Number(r.body.expires_in) || 3600) * 1000;
    return { token: r.body.access_token, until: Date.now() + Math.max(life - 300e3, life / 2), headers: r.headers };
  }
  const why = r.body?.error;
  if ([400, 401, 403].includes(r.status) && /^[a-z_]{1,40}$/.test(why) && why !== "temporarily_unavailable") throw refusal(SIGN_IN[why] || `Microsoft doesn't let the bot sign in (${why}). Check the client id and the tenant id: in a terminal, teams app doctor looks at everything.`, SET_UP);
  throw failure(`sign-in-${r.status}`, { retryMs: told(r.headers) });
}

const SOCKET_MODE = () => refusal("Teams doesn't let this bot connect. Most often socket mode is off for it: in a terminal, teams app list shows the app's id, and teams app update <app id> --messaging-mode socket switches it on, which takes a minute. If it was on all along, Microsoft doesn't offer it to your organization, or has ended the preview: the phone app works without it.", (hub) => `Once it is on, ${hub ? "the hub connects within ten minutes" : "share the session in Teams again"}.`);
const UPDATE = "Update slash-rc, or use the phone app until there is an update.";
const CHANGED = () => refusal(`Microsoft has changed how bots connect to Teams, and this version of slash-rc doesn't know the new way. ${UPDATE}`);
const CLOSED = () => refusal(`Microsoft has closed the bot's connection to Teams and says not to open another one, for a reason that this version of slash-rc doesn't know. ${UPDATE}`);

// Asks for one socket. `old`: the one that it replaces.
async function connect(region, token, { to, ms, signal, old = "" }) {
  const r = await http(to.connect(region), { method: "POST", signal, ms: ms.call, headers: { authorization: `Bearer ${token}`, ...(old ? { "x-ms-socket-replaces-connection-id": old } : {}) } });
  const { url, accessToken, expiresIn, protocolVersion = 1 } = r.body || {};
  if (r.status === 200 && protocolVersion !== 1) throw CHANGED();
  if (r.status === 200 && url && accessToken) return { url, accessToken, life: (Number(expiresIn) || 3600) * 1000, headers: r.headers };
  if (r.status === 401) throw refusal("Teams doesn't accept this bot's sign-in. The client id has to be the bot's own, as teams app create printed it.", SET_UP);
  if (r.status === 403) throw SOCKET_MODE();
  if ([404, 405, 410, 501].includes(r.status)) throw CHANGED();
  throw failure(`connect-${r.status}`, { status: r.status, retryMs: told(r.headers) });
}

// ---- one socket. It speaks SignalR: after a handshake, messages in JSON with END after each. The other side calls functions by
// name, and waits for what they return.

const END = "\x1e";
const safe = (url) => url.protocol === "https:" || url.hostname === "127.0.0.1";
// Microsoft's own client takes these names with a small or a capital letter.
const field = (o, name) => o?.[name] ?? o?.[name[0].toUpperCase() + name.slice(1)];

// Where to open it, and with what.
async function negotiate({ url, accessToken }, { ms, signal }) {
  let at = url, token = accessToken;
  for (let hops = 0; hops < 5; hops++) {
    const ask = new URL(at);
    if (!safe(ask)) break;
    ask.pathname = `${ask.pathname.replace(/\/$/, "")}/negotiate`;
    ask.searchParams.set("negotiateVersion", "1");
    const { status, headers, body } = await http(ask, { method: "POST", signal, ms: ms.call, headers: { authorization: `Bearer ${token}` } });
    if (status !== 200 || !body || body.error) throw failure(`negotiate-${status}`, { retryMs: told(headers) });
    if (body.url) {
      at = body.url;
      token = body.accessToken || token;
      continue;
    }
    const id = encodeURIComponent((body.negotiateVersion ? body.connectionToken : body.connectionId) || ""), cookie = headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    return { url: `${at.replace(/^http/, "ws")}${at.includes("?") ? "&" : "?"}id=${id}`, headers: { authorization: `Bearer ${token}`, ...(cookie ? { cookie } : {}) } };
  }
  throw failure("negotiate-address");
}

class Socket {
  constructor({ ms, call }) {
    Object.assign(this, { ms, call, ws: null, id: "", life: 0, shaken: false, busy: 0, heard: Date.now(), over: false });
    this.closed = new Promise((r) => { this.gone = r; });
    this.ready = new Promise((r) => { this.here = r; });
  }

  // Until it is in use. A key opens one socket, once.
  async open(session, signal) {
    this.life = session.life;
    const { url, headers } = await negotiate(session, { ms: this.ms, signal });
    if (this.over) throw failure("stopped");
    const ws = (this.ws = new WebSocket(url, { headers, perMessageDeflate: false, maxPayload: MOST_IN, handshakeTimeout: this.ms.call, closeTimeout: 2000 }));
    ws.on("open", () => this.say({ protocol: "json", version: 1 }));
    ws.on("message", (data, binary) => (binary ? this.close() : this.hear(data.toString())));
    ws.on("ping", () => { this.heard = Date.now(); });
    ws.on("error", () => {}); // "close" comes after it
    ws.on("close", () => this.close());
    this.heard = Date.now();
    this.beat = setInterval(() => this.say({ type: 6 }), this.ms.ping);
    const late = setTimeout(() => this.close(), this.ms.ready);
    await Promise.race([this.ready, this.closed]);
    clearTimeout(late);
    if (this.over) throw failure("socket-closed");
  }

  say(message) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message) + END);
  }

  hear(text) {
    this.heard = Date.now();
    try {
      if (!text.endsWith(END)) throw new Error("cut off");
      for (const m of text.slice(0, -1).split(END).map((part) => JSON.parse(part))) {
        if (m.type === 7 || (!this.shaken && m.error)) return this.close();
        if (this.shaken && m.type === 1) this.called(m);
        this.shaken = true;
      }
    } catch {
      this.close();
    }
    return undefined;
  }

  async called({ target, arguments: [arg] = [], invocationId }) {
    let answer = { error: "Nothing to return." };
    this.busy++;
    if (target === "SocketReady") {
      this.id = field(arg, "connectionId") || "";
      this.here();
    }
    try {
      const result = await this.call(target, arg);
      if (result !== undefined) answer = { result };
    } catch {
      answer = { error: "Failed." };
    }
    this.busy--;
    if (invocationId !== undefined) this.say({ type: 3, invocationId, ...answer });
  }

  close() {
    if (this.over) return;
    this.over = true;
    clearInterval(this.beat);
    this.ws?.close();
    this.gone();
  }
}

// ---- how things look. Teams reads Markdown in messages and in cards. What somebody is asked to allow has to come out as it is.

const HARD = "\u00a0", GAP = "\u200b"; // a space that stays, and a place to break a line that nobody sees

// A line for a card, as the pieces that its runs are made of. Microsoft's page about cards says that a run of text has no Markdown,
// its own library says that a part of it works, and Teams for iPhone has been seen to do it. There is no way to escape it that all
// of them know. So no run holds enough of anything to mean something: one * at most, no list marker, link or {{DATE}}. And as some
// don't break a long word but cut it off, there is room for a break every few characters, though not in the bridge's marks, ⟦U+200B …⟧.
export function literal(line) {
  const text = spaced(line).replace(/:(?=\/\/)|\{(?=\{)|\](?=\()|<(?=\/?at>)/gi, `$&${GAP}`)
    .replace(/[^\s\u200b]{25,}/gu, (word) => word.replace(/⟦[^\s⟦⟧]{0,8}|(?:[/,;&=:|]{1,12}|[^/,;&=:|⟦]{12})(?![\p{M}\u200d\ufe0f]|$)/gu, (m) => (m[0] === "⟦" ? GAP + m : m + GAP)));
  const out = [""];
  let had = "";
  for (const [part] of text.matchAll(/\*+|_+|[^*_]+/g)) {
    const mark = /^[*_]/.exec(part)?.[0] || "";
    if (mark && had.includes(mark)) {
      out.push("");
      had = "";
    }
    had += mark;
    out[out.length - 1] += part;
  }
  return out.map((s) => s.replace(/(^|[[\])])([-+*]|\d+\.) /g, `$1$2${HARD}`) || HARD);
}

const MONO = { fontType: "Monospace" };
const runs = (line, style) => literal(line).map((text) => ({ type: "TextRun", text, ...style }));
const block = (inlines, spacing) => ({ type: "RichTextBlock", ...(spacing ? { spacing } : {}), inlines });
// Every line is a block of its own. That it stays one doesn't depend, then, on what a client makes of a line end.
const lines = (text, style, { sign, color, spacing } = {}) => text.split("\n").map((line, i) => block([...(sign ? runs(sign + HARD, { ...MONO, color, weight: "Bolder" }) : []), ...runs(line, style)], i ? "None" : spacing));
const named = ({ label, text }) => {
  const name = runs(`${label}: `, { isSubtle: true });
  return text.includes("\n") ? [block(name, "Small"), ...lines(text, {}, { spacing: "None" })] : [block([...name, ...runs(text)], "Small")];
};
const boxed = (text, { sign } = {}) => ({ type: "Container", spacing: "Small", style: sign === "−" ? "attention" : sign === "+" ? "good" : "emphasis", items: lines(text, MONO, { sign, color: sign === "−" ? "Attention" : "Good" }) });
const small = (text) => lines(text, { isSubtle: true, size: "Small" }, { spacing: "Small" });
const heading = (text) => lines(text, { size: "Medium", weight: "Bolder" });
const button = (title, value, more) => ({ type: "Action.Execute", title, verb: "rc", data: { rc: value, ...more } });
// The buttons are at the very end: whatever cuts off a card that is too tall takes them away first.
const buttons = (actions) => ({ type: "ActionSet", spacing: "Medium", actions });

// Where it comes from: "Bash in atlas, /work/atlas".
const placed = ({ place, by }) => [block(place.flatMap((p) => runs(p.text, { isSubtle: true, size: "Small", ...(p.strong ? { weight: "Bolder" } : {}) })), "Small"), ...(by ? small(by) : [])];
const foot = (card) => small([...under(card), ...(card.until ? [`Open here until ${clock(card.until)}.`] : [])].join(" "));

function ask(card) {
  return [
    ...heading(card.title),
    ...card.flags.flatMap((f) => lines(f, { color: "Attention", weight: "Bolder" }, { spacing: "Small" })),
    ...card.blocks.flatMap((b) => [...(card.bare ? [] : [block(runs(b.label, { weight: "Bolder" }), "Medium")]), boxed(b.text, b)]),
    ...card.more.flatMap(named),
    ...placed(card),
    ...(card.rule ? [block(runs("“Allow for this session” also allows, until the session ends:", { weight: "Bolder" }), "Medium"), boxed(card.rule)] : []),
    ...foot(card),
    buttons(card.buttons.map((b) => button(b.label, b.value))),
  ];
}

// A label is drawn as Markdown in a list to choose from, and cut off on a button. One that wouldn't come out well there is a number
// instead, with the label in the text.
const simple = (label) => !/[*_`~[\]{}<>\\\n]|&#?\w+;|^\s*([-+#]|\d+[.)](\s|$)|$)/.test(label);

function question(card) {
  const [only] = card.questions, quick = card.quick && only.options.length > 0 && only.options.length <= 5;
  const name = (o, j) => (simple(o.label) && o.label.length <= (quick ? 24 : 120) ? o.label : String(j + 1));
  const body = [...heading(card.title), ...placed(card)];
  for (const [i, q] of card.questions.entries()) {
    if (q.header) body.push(block(runs(q.header, { weight: "Bolder" }), "Medium"));
    body.push(...lines(q.text, {}, { spacing: q.header ? "Small" : "Medium" }));
    for (const [j, o] of q.options.entries()) {
      const fits = name(o, j) === o.label;
      if (!fits || o.about) body.push(...named({ label: name(o, j), text: fits ? o.about : o.label }), ...(fits || !o.about ? [] : small(o.about)));
    }
    if (quick) continue;
    if (q.options.length) body.push({ type: "Input.ChoiceSet", id: `q${i}`, label: "Your answer", style: "expanded", wrap: true, isMultiSelect: q.several, choices: q.options.map((o, j) => ({ title: name(o, j), value: String(j) })), ...(q.typed ? {} : { isRequired: true, errorMessage: "Choose an answer." }) });
    if (q.typed) body.push({ type: "Input.Text", id: `o${i}`, label: !q.options.length ? "Your answer" : q.several ? "Something else" : "Something else instead", isMultiline: true, maxLength: 2000 });
  }
  const send = card.buttons.find((b) => b.value.endsWith(":send"))?.label || "Send answer", id = card.id;
  if (quick && only.typed) body.push(...small(ownWords(card, only)));
  body.push(...foot(card));
  body.push(buttons([
    ...(quick ? only.options.map((o, j) => button(name(o, j), o.value)) : [button(send, id, { n: card.questions.length })]),
    ...card.buttons.filter((b) => !b.value.endsWith(":send")).map((b) => ({ ...button(b.label, b.value), associatedInputs: "none" })),
  ]));
  return body;
}

const done = (card) => [
  ...heading(card.title),
  ...(card.what ? lines(card.what, { ...MONO, isSubtle: true }, { spacing: "Small" }) : []),
  ...lines(card.how, { weight: "Bolder", ...(card.good ? { color: "Good" } : {}) }, { spacing: "Small" }),
];

const DRAW = { ask, question, done };
const cardOf = (body) => ({
  $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.5", msteams: { width: "Full" },
  fallbackText: "This version of Teams can't show this. Open slash-rc on your phone, or look at the computer.", body,
});

// Plain text for a message. Everything that Teams would make something of is escaped, and lines stay lines.
const HTML = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
export const plain = (text) => text.split("\n").map((line) => spaced(line).replace(/[\\`*_[\]~$|]|:(?=\/\/)|(?<=\bwww)\.|@/g, "\\$&").replace(/[&<>]/g, (c) => HTML[c]).replace(/^([#+=:-]|\d+(?=[.)]))/, (m) => (/\d/.test(m) ? `${m}\\` : `\\${m}`))).join("  \n").replace(/^ +$/gm, "");

// What the tool answers is Markdown, and goes into a card as well: Teams has no Markdown in cards for blocks of code, headings and
// quotes, and what a notification shows of an ordinary message is how it begins. No picture is fetched, and a link goes to the web only.
const reader = new Marked({ gfm: true, breaks: false, tokenizer });
const ENTITY = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: HARD };
const decode = (s) => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (all, n, x, name) => {
  const cp = n ? Number(n) : parseInt(x, 16);
  return name ? (ENTITY[name.toLowerCase()] ?? all) : cp > 31 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : all;
});
function linkTo(href) {
  try {
    const url = new URL(decode(String(href ?? "").trim()));
    return /^(https?|mailto):$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

// Pieces of text, each { text, style }. "\n" is a new line.
const pieces = (tokens = [], style = {}) => tokens.flatMap((t) => {
  switch (t.type) {
    case "strong": return pieces(t.tokens, { ...style, weight: "Bolder" });
    case "em": return pieces(t.tokens, { ...style, italic: true });
    case "del": return pieces(t.tokens, { ...style, strikethrough: true });
    case "codespan": return [{ text: t.text.replace(/\s+/g, " "), style: { ...style, ...MONO } }];
    case "br": return [{ text: "\n", style }];
    case "checkbox": return [{ text: t.checked ? "☑ " : "☐ ", style }];
    case "image": return [{ text: decode(t.text || "picture"), style }];
    case "link": {
      const url = linkTo(t.href), words = pieces(t.tokens, url ? { ...style, selectAction: { type: "Action.OpenUrl", url } } : style);
      return url && !words.some((p) => p.text.trim()) ? [{ text: url, style }] : words;
    }
    default: return t.tokens ? pieces(t.tokens, style) : [{ text: (t.type === "html" ? t.text : decode(t.text ?? t.raw ?? "")).replace(/\s+/g, " "), style }];
  }
});
// Those as blocks, one for each line. A space between two pieces stays one that a line can break at.
function flow(all, spacing, before = "") {
  const rows = [[]];
  for (const p of all) if (p.text === "\n") rows.push([]); else if (p.text) rows.at(-1).push(p);
  return rows.filter((row) => row.length).map((row, n) => block([
    ...(before ? [{ type: "TextRun", text: n ? HARD.repeat(before.length) : before }] : []),
    ...row.flatMap(({ text, style }, i) => runs(i || before ? text.replace(/^ /, `${GAP} `) : text.replace(/^ /, "") || HARD, style)),
  ], n ? "None" : spacing));
}

// Markdown as the elements of a card. depth: how many lists it is in.
function elements(tokens, { depth = 0, style = {} } = {}) {
  const gap = depth ? "None" : "Medium";
  return tokens.flatMap((t) => {
    switch (t.type) {
      case "space": case "def": return [];
      case "code": return [boxed(t.text.replace(/\n$/, ""))];
      case "heading": return flow(pieces(t.tokens, { ...style, weight: "Bolder", ...(t.depth < 3 ? { size: "Medium" } : {}) }), gap);
      case "hr": return [block(runs("─".repeat(12), { isSubtle: true }), gap)];
      case "html": return lines(t.text.trim(), style, { spacing: gap });
      case "table": return [table(t, style)];
      case "blockquote": return [{ type: "Container", spacing: "Small", style: "emphasis", items: elements(t.tokens, { depth: 1, style: { ...style, italic: true } }) }].filter((e) => e.items.length);
      case "list": return t.items.flatMap((item, n) => listed(item, t.ordered ? `${Number(t.start || 1) + n}.` : "•", { depth, style, spacing: n ? "Small" : depth ? "Small" : "Medium" }));
      default: return flow(pieces([t], style), gap);
    }
  });
}

// What stands beside the mark goes on under itself, and a block of code or a list in the list has a place of its own.
function listed(item, mark, { depth, style, spacing }) {
  const before = `${HARD.repeat(depth * 4)}${mark}${HARD}`, box = pieces(item.tokens.filter((t) => t.type === "checkbox"), style), rest = item.tokens.filter((t) => t.type !== "checkbox"), beside = ["text", "paragraph", "heading"].includes(rest[0]?.type);
  return [
    ...flow([...box, ...(beside ? pieces([rest[0]], style) : [{ text: HARD, style }])], spacing, before),
    ...rest.slice(beside ? 1 : 0).flatMap((t) => (["text", "paragraph", "heading"].includes(t.type) ? flow(pieces([t], style), "Small", HARD.repeat(before.length)) : elements([t], { depth: depth + 1, style }))),
  ];
}

function table({ header, rows }, style) {
  const all = [header, ...rows], width = (i) => Math.min(6, Math.max(1, Math.ceil(Math.max(...all.map((r) => (r[i]?.text || "").length)) / 8)));
  const cell = (c, own) => { const items = flow(pieces(c.tokens, { ...style, ...own })); return { type: "TableCell", items: items.length ? items : [block(runs(HARD))] }; };
  return { type: "Table", spacing: "Medium", firstRowAsHeaders: true, columns: header.map((_, i) => ({ width: width(i) })), rows: all.map((r, n) => ({ type: "TableRow", cells: r.map((c) => cell(c, n ? {} : { weight: "Bolder" })) })) };
}

export function markdown(text) {
  try {
    const out = isDeep(text) ? [] : elements(reader.lexer(text));
    if (out.length) return out;
  } catch { /* as it is, then */ }
  return lines(text, {});
}

const FROM = { computer: "At the computer", phone: "From elsewhere" };
const SAID = { tool: (c) => markdown(c.text), step: (c) => small(c.text), computer: (c) => lines(c.text, {}, { spacing: "Small" }), phone: (c) => lines(c.text, {}, { spacing: "Small" }), note: (c) => lines(c.text, {}) };
const page = (c) => flow([{ text: `${c.what}: `, style: { weight: "Bolder" } }, { text: c.name, style: { selectAction: { type: "Action.OpenUrl", url: linkTo(c.url) } } }]);
const wrapped = (body, summary) => ({ type: "message", ...(summary ? { summary } : {}), attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: cardOf(body) }] });

// `flat`: there are no threads, so each message says which session it is from.
export function draw(card, flat = false) {
  if (DRAW[card.kind]) return wrapped(DRAW[card.kind](card), card.kind === "done" ? "" : card.notice || card.title);
  // The first message of a thread has to be text.
  if (card.kind === "session") return said([`**${plain(card.title || "Session")}**`, plain([card.tool, card.folder].filter(Boolean).join(" · ")), `${plain(card.state)}${card.over ? `: ${plain(card.over)}` : ""}`].join("  \n"));
  if (card.from === "note" && card.notice === card.text) return said([flat && `**${plain(card.title || "Session")}**`, plain(card.text)].filter(Boolean).join("\n\n"));
  const head = [...(flat ? lines(card.title || "Session", { weight: "Bolder" }) : []), ...(FROM[card.from] ? small(FROM[card.from]) : [])];
  const whole = wrapped([...head, ...(card.kind === "page" ? page : SAID[card.from])(card)], card.notice);
  // Hundreds of short lines take a lot of room, each as a block of its own.
  if (JSON.stringify(whole).length * 2 <= MOST_BYTES) return whole;
  return wrapped([...head, ...lines(card.text.split("\n").slice(0, 200).join("\n"), {}), ...small("The rest is too long to show here. It's in slash-rc on your phone and at the computer.")], card.notice);
}
const said = (text) => ({ type: "message", textFormat: "extendedmarkdown", text });
const pictured = async ({ notice, files: [f] }) => ({ type: "message", summary: notice, attachments: [{ contentType: f.type, contentUrl: `data:${f.type};base64,${Buffer.from(await (await bytesOf(f)).arrayBuffer()).toString("base64")}`, name: f.name }] });

// What a person wrote. An HTML copy comes along, by which one can tell whether "&lt;" in the text is that or a "<".
function written({ text, attachments, entities, recipient }) {
  let s = String(text || "");
  const html = list(attachments).find((x) => x.contentType === "text/html")?.content;
  for (const e of list(entities)) {
    if (e.type === "quotedReply") s = s.replace(/<quoted\b[^>]*\/>/g, "");
    if (e.type === "mention" && e.mentioned?.id === recipient?.id && e.text) s = s.replace(e.text, "");
  }
  if (typeof html === "string" && !/&amp;(?:lt|gt|amp|quot|nbsp|#39);/.test(html)) s = s.replace(/&(lt|gt|amp|quot|nbsp|#39);/g, (_, n) => ({ lt: "<", gt: ">", amp: "&", quot: '"', nbsp: " ", "#39": "'" })[n]);
  return s.replace(/\r\n?/g, "\n").replaceAll(HARD, " ").trim();
}

// ---- the module. A reference is "<person>/<message>": the chat itself, and the address to write to, can change, and come from the
// last thing that person did.

const toast = (value) => ({ statusCode: 200, type: "application/vnd.microsoft.activity.message", value }); // a line under the card
const changed = (value) => ({ statusCode: 200, type: "application/vnd.microsoft.card.adaptive", value });
const LOST = "The connection to Teams was lost. Trying again.";
const UNSURE = "Teams didn't say whether you belong to this organization, so nothing was done. Try again in a minute.";
const NOBODY = "Nothing was done: this bot only answers to the person it belongs to.";

export class Service {
  replies = true; // Teams says what a message quotes

  // to, ms: Microsoft's addresses and the times above, for tests.
  constructor({ account, on, log = () => {}, people = () => [], hub = false, to = MICROSOFT, ms = {} }) {
    Object.assign(this, { account, on, log, people, hub, to, ms: { ...MS, ...ms }, limits: { text: 4000, ask: 4000, files: FILES }, run: null, key: null, asking: null, skew: 0 });
    Object.assign(this, { members: new Map(), seen: new Map(), holds: new Set(), paces: new Map(), flat: new Set(), working: new Set() });
    this.answers = new Set(); // the bot's own answers, which are from no session
    this.named = new WeakMap(); // by card with a picture: the message before it that says which session it's from, where there are no threads
    const known = people().map((p) => p.place).filter(Boolean);
    this.threads = !known.length || known.some((p) => p.threads);
    this.name = known.find((p) => p.bot)?.bot || "slash-rc"; // nothing says what it is called, but each event does
  }

  get about() {
    const { bot, team } = this.account;
    return { bot: this.name, where: "", url: `https://teams.microsoft.com/l/chat/0/0?tenantId=${team}&users=28:${bot}&message=hi` };
  }

  // ---- the connection: one socket in each region, each replaced before its key ends

  start() {
    if (this.run) return;
    const run = (this.run = { over: false, on: false, since: 0, detail: "", said: "", abort: new AbortController(), naps: new Set(), sockets: new Set(), regions: {}, seen: Date.now() });
    run.tick = setInterval(() => this.tick(run), this.ms.tick);
    for (const region of REGIONS) this.keep(region, run);
  }

  stop() {
    const { run } = this;
    if (!run) return;
    Object.assign(this, { run: null, asking: null });
    run.over = true;
    clearInterval(run.tick);
    run.abort.abort();
    for (const s of run.sockets) s.close();
    for (const end of [...run.naps]) end();
    for (const h of [...this.holds]) h.answer(toast(NOBODY)); // nobody gets this any more, but no timer may stay
  }

  refuse(run, e) {
    if (run.over) return;
    this.key = null;
    this.stop();
    this.on.state("refused", [e.message, e.fix?.(this.hub)].filter(Boolean).join(" "));
  }

  // Until the time is up, `socket` closes, the computer wakes up, or it's over.
  pause(run, ms, socket) {
    return new Promise((resolve) => {
      const end = () => { clearTimeout(timer); run.naps.delete(end); resolve(); };
      const timer = setTimeout(end, Math.min(ms, 2 ** 31 - 1));
      run.naps.add(end);
      if (run.over) end();
      socket?.closed.then(end);
    });
  }

  async keep(region, run) {
    const { ms } = this, r = (run.regions[region] = { socket: null, refused: false, closed: null, told: false });
    for (let tries = 0; !run.over;) {
      let rest = 0;
      try {
        if (r.closed) throw r.closed;
        const next = await this.dial(region, run, r.socket);
        if (run.over) return next.close();
        if (r.socket) this.retire(r.socket, run);
        Object.assign(r, { socket: next, refused: false, told: false });
        tries = 0;
        this.judge(run);
        await this.pause(run, Math.max(next.life - ms.early, next.life / 2), next);
      } catch (e) {
        if (run.over) return undefined;
        r.refused = !!e.refused;
        if (REGIONS.every((x) => run.regions[x].refused)) return this.refuse(run, e);
        run.detail = e.status === 429 ? "Teams says that this bot has too many connections open. Is another computer using it? Trying again later." : e.code === "unreachable" ? "Microsoft's servers can't be reached. Trying again." : "Teams isn't taking the connection right now. Trying again.";
        if (!r.told) this.log(`no connection in ${region} (${e.code || e.name})`);
        r.told = true;
        rest = e.refused ? ms.refused * Math.min(++tries, 5) : e.retryMs || ms.again[Math.min(tries++, ms.again.length - 1)];
      }
      if (r.socket?.over) {
        r.socket = null;
        rest ||= ms.again[0];
      }
      this.judge(run);
      if (rest) await this.pause(run, rest * (1 + Math.random() * 0.4), r.socket);
    }
    return undefined;
  }

  async dial(region, run, old) {
    const { ms, to } = this, { signal } = run.abort, had = this.key;
    const ask = async () => connect(region, await this.token(run), { to, ms, signal, old: old && !old.over ? old.id : "" });
    const session = await ask().catch((e) => {
      if (!e.refused || !had || run.over) throw e;
      if (this.key === had) this.key = null; // the token was from before: it could be that only
      return ask();
    });
    this.sync(session.headers);
    const socket = new Socket({ ms, call: (target, arg) => this.called(run, region, target, arg) });
    run.sockets.add(socket);
    socket.closed.then(() => run.sockets.delete(socket));
    try {
      await socket.open(session, signal);
    } catch (e) {
      socket.close();
      throw e;
    }
    return socket;
  }

  // What was replaced gets a moment for what is still on its way, and to answer what it has brought.
  async retire(old, run) {
    await this.pause(run, this.ms.drain, old);
    for (const end = Date.now() + 25e3; old.busy && !old.over && !run.over && Date.now() < end;) await this.pause(run, 100, old);
    old.close();
  }

  // Connected: the regions are through which the people here have been heard, because nothing they do gets here without them. While
  // that isn't known, all of them are, or those that are there after a while.
  judge(run) {
    if (run.over) return;
    const up = REGIONS.filter((x) => run.regions[x]?.socket?.over === false), theirs = this.people().map((p) => p.place?.region).filter(Boolean);
    run.since = up.length ? run.since || Date.now() : 0;
    const enough = theirs.length ? theirs.every((x) => up.includes(x)) : up.length === REGIONS.length || (up.length > 0 && (run.on || Date.now() - run.since >= this.ms.some));
    if (!run.on && enough) {
      Object.assign(run, { on: true, detail: "" });
      this.log("connected");
      this.on.state("on");
    } else if (run.on && !enough) {
      Object.assign(run, { on: false, detail: LOST });
      this.log("the connection was lost");
    }
    if (!run.on && run.detail !== run.said) this.on.state("connecting", run.detail);
    run.said = run.detail;
  }

  // A computer that slept, or a network that went away, says nothing: silence is the only sign.
  tick(run) {
    const now = Date.now(), slept = now - run.seen > this.ms.slept;
    run.seen = now;
    for (const s of [...run.sockets]) if (slept || (s.ws && now - s.heard > this.ms.silence)) s.close();
    if (slept) for (const end of [...run.naps]) end();
    this.judge(run);
  }

  async token(run) {
    if (this.key?.until > Date.now()) return this.key.token;
    this.asking ??= signIn(this.account, { to: this.to, ms: this.ms, signal: run.abort.signal }).then((key) => {
      this.sync(key.headers);
      this.key = key;
      return key.token;
    }, (e) => {
      if (e.refused) this.refuse(run, e);
      throw e;
    }).finally(() => { this.asking = null; });
    return this.asking;
  }

  // How far Microsoft's clock is ahead of this computer's, which can be wrong. It says no more than the second.
  sync(headers) {
    const theirs = Date.parse(headers.get("date"));
    if (theirs) this.skew = theirs + 500 - Date.now();
  }

  // ---- what comes in

  async called(run, region, target, arg) {
    if (target === "SocketClosing") this.closing(run, region, field(arg, "code"), field(arg, "reconnect"));
    if (target !== "Activity" || run.over) return undefined;
    const envelopeId = field(arg, "envelopeId"), a = field(arg, "payload") ?? field(arg, "activity"), key = field(arg, "botKey");
    const answer = (status, body) => ({ protocolVersion: 1, envelopeId, status, ...(body ? { body } : {}) });
    if (field(arg, "protocolVersion") > 1 || !a || typeof a !== "object" || (key && !same(key, this.account.bot))) return answer(400);
    if (field(arg, "type") !== "invoke") {
      this.heard(a, region).catch((e) => this.log(`a message couldn't be taken (${e.code || e.name})`));
      return answer(200); // at once: what it leads to can take longer than Teams waits
    }
    return a.name === "adaptiveCard/action" ? answer(200, await this.pressed(a, region)) : answer(501);
  }

  // Why Microsoft closes a socket. For what isn't in its list, it says itself whether to open another.
  closing(run, region, code, again) {
    if (code === "SocketModeDisabled") this.refuse(run, SOCKET_MODE());
    else if (code !== "Replaced" && again === false) run.regions[region].closed = CLOSED();
  }

  // Who did this, where and when. Null unless it is a person of the bot's own organization, in a private chat with the bot. Nothing
  // has to be proven here: Microsoft opened this socket for this bot's keys, and nobody but Microsoft can send on it.
  read(a, region) {
    const { from, recipient, conversation, channelData } = a, { bot, team } = this.account;
    const tenants = [conversation?.tenantId, channelData?.tenant?.id, from?.tenantId].filter(Boolean);
    const alone = a.channelId === "msteams" && conversation?.conversationType === "personal" && !conversation.isGroup && !!conversation.id;
    const ours = same(recipient?.id, `28:${bot}`) && tenants.length > 0 && tenants.every((t) => same(t, team));
    // Bots are "28:…". An AI agent can have an account like a person's, but says so.
    const human = /^29:/.test(from?.id) && ID.test(from.aadObjectId) && (from.role || "user") === "user" && (from.type || "person") === "person" && !from.agenticUserId && !from.agenticAppId;
    if (!alone || !ours || !human || !a.id) return null;
    try {
      if (!this.to.serves(new URL(a.serviceUrl))) throw new Error("not Microsoft's");
    } catch {
      this.log("an event came with an address that isn't Microsoft's, and was dropped");
      return null;
    }
    const chat = channelData?.chat?.id, root = String((chat && channelData.replyChain?.id) || ""), id = from.aadObjectId.toLowerCase(), press = a.type === "invoke";
    const place = { chat: chat || conversation.id, url: a.serviceUrl, region, threads: !!root || (press && !!this.place(id)?.threads), bot: recipient.name || this.name };
    // The message this is about: itself, or the card that was pressed. It is in a thread if another message is that thread's first.
    const about = String((press ? a.replyToId : a.id) || "");
    return {
      id: `${id}/${a.id}`, at: Date.parse(a.timestamp) - this.skew, who: { id, team, name: from.name || "", place },
      root: root !== about && (!press || /^[1-9]\d*$/.test(about)) ? root : "",
    };
  }

  // Whether they belong to the organization. Guests don't, and neither does somebody from another one, whatever chat they are in. No
  // page says how to tell. Guests have #EXT# in their sign-in name, others another tenant. Without a name there is no telling. Resolves
  // with that name, or with false.
  belongs({ who }, a) {
    const { run, ms } = this, had = this.members.get(who.id);
    if (had && Date.now() - had.at < 24 * 3600e3) return had.is;
    const look = (chat) => this.send(who.place, "GET", `members/${encodeURIComponent(a.from.id)}`, undefined, { chat, urgent: true });
    // Twice, because it can be a moment's trouble; and by the chat's other id then, because no page says which one works in a thread.
    const is = look(a.conversation.id).catch(async (e) => {
      await this.pause(run, e.retryMs ?? ms.again[0]);
      return look(who.place.chat);
    }).then((m) => {
      const name = m?.userPrincipalName || "", role = String(m?.userRole || "user").toLowerCase();
      if (role !== "user" || /#EXT#/i.test(name) || (m?.tenantId && !same(m.tenantId, who.team))) return false;
      if (!name || !same(m.aadObjectId || m.objectId, who.id)) throw failure("no-name");
      return name;
    });
    this.members.set(who.id, { at: Date.now(), is });
    if (this.members.size > 500) this.members.delete(this.members.keys().next().value);
    is.catch((e) => {
      this.members.delete(who.id);
      this.log(`Teams didn't say whether somebody is a guest (${e.code || e.name})`);
    });
    return is;
  }

  // Microsoft delivers again what it isn't sure about. The second time does nothing, and gets the same answer.
  once(id, act) {
    if (!this.seen.has(id)) {
      this.seen.set(id, act());
      if (this.seen.size > 500) this.seen.delete(this.seen.keys().next().value);
    }
    return this.seen.get(id);
  }

  // Passes it on. `threads` is as it is in this person's chat, because the bridge asks while it takes the event.
  async pass(what, { who, id, at, root }, more) {
    this.threads = who.place.threads && !this.flat.has(who.place.chat);
    this.name = who.place.bot;
    await this.on[what]({ id, at, who, thread: root ? `${who.id}/${root}` : null, ...more });
  }

  async heard(a, region) {
    const e = a.type === "message" && !a.value ? this.read(a, region) : null;
    if (!e) return undefined;
    return this.once(e.id, async () => {
      const reply = (text) => this.answer(e, text), text = written(a);
      try {
        if (!(e.who.address = await this.belongs(e, a))) return undefined;
      } catch {
        return reply(UNSURE);
      }
      const quoted = list(a.entities).find((x) => x.type === "quotedReply")?.quotedReply;
      const to = quoted?.messageId && quoted.validatedMessageReference !== false ? `${e.who.id}/${quoted.messageId}` : null;
      await this.pass("message", e, { text, about: this.answers.has(to) ? null : to, reply }); // an answer of the bot's is about nothing in particular
      const more = list(a.attachments).some((x) => x.contentType !== "text/html" && !/messageReference$/i.test(x.contentType));
      return text && more && this.place(e.who.id) ? reply("Only your words were passed on, not what you attached.") : undefined;
    });
  }

  // The answer to a press is the card as it is afterwards, so that it changes at once for who pressed. It is there when the bridge
  // edits the message, which it does once the decision is made. If that takes too long, the answer is only a word.
  async pressed(a, region) {
    const e = this.read(a, region), data = a.value?.action?.data, value = data?.rc;
    if (!e || typeof value !== "string" || value.length > 200) return toast("Nothing was done.");
    return this.once(e.id, () => new Promise((resolve) => {
      const h = { ref: `${e.who.id}/${a.replyToId}`, answer: (body) => { clearTimeout(h.timer); this.holds.delete(h); resolve(body); } };
      const within = (ms) => {
        clearTimeout(h.timer);
        if (this.holds.has(h)) h.timer = setTimeout(() => h.answer(toast("Got it. This message changes in a moment.")), ms);
      };
      const reply = (text) => (this.holds.has(h) ? h.answer(toast(text)) : this.answer(e, text));
      // A form that was sent: Teams adds what was chosen, by the names of its fields.
      const n = Number.isInteger(data.n) && data.n > 0 && data.n <= 20 ? data.n : 0;
      const choices = Array.from({ length: n }, (_, i) => ({ picked: String(data[`q${i}`] ?? "").split(",").filter(Boolean).map(Number), other: String(data[`o${i}`] ?? "").trim() }));
      const act = async () => {
        let is;
        try {
          is = await this.belongs(e, a);
        } catch {
          return reply(UNSURE);
        }
        if (is) await this.pass("press", e, { value, ...(n ? { choices } : {}), reply });
        return is && this.place(e.who.id) ? undefined : reply(NOBODY); // the bridge does nothing for them, and says nothing
      };
      this.holds.add(h);
      within(this.ms.most);
      act().catch((err) => this.log(`a press couldn't be taken (${err.code || err.name})`)).then(() => within(this.ms.hold));
    }));
  }

  // ---- what goes out

  // Where to write to somebody who is paired.
  place(id) {
    return this.people().find((p) => p.id === id)?.place;
  }

  // Where somebody wrote: in the thread, or outside of all of them.
  async answer({ who: { id, place }, root }, text) {
    const r = await this.send(place, "POST", root ? `replyChains/${encodeURIComponent(root)}` : "activities", said(plain(text)), { urgent: true });
    if (r?.id) this.answers.add(`${id}/${r.id}`);
    if (this.answers.size > 300) this.answers.delete(this.answers.values().next().value);
  }

  // The first message is text: a card can't always be the start of a thread.
  async open(person, card) {
    const place = person.place || this.place(person.id);
    if (!place) throw failure("no-address");
    const r = await this.send(place, "POST", "activities", draw(card));
    if (!r?.id) throw failure("no-id");
    return `${person.id}/${r.id}`;
  }

  async post(thread, card, { signal } = {}) {
    const [who, root] = thread.split("/"), place = this.place(who), urgent = card.kind === "ask" || card.kind === "question" || card.from === "note", { files } = card;
    if (!place) throw failure("no-address");
    const picture = files && (await pictured(card)), send = (to, flat) => this.send(place, "POST", to, picture || draw(card, flat), { urgent, files, signal });
    let r;
    if (place.threads && !this.flat.has(place.chat)) {
      try {
        r = await send(`replyChains/${encodeURIComponent(root)}`, false);
      } catch (e) {
        if (!e.flat) throw e;
        this.log("this chat has no threads");
        this.flat.add(place.chat);
        this.threads = false;
      }
    }
    const ref = ({ id } = {}) => `${who}/${id || "?"}`;
    if (r || !picture) return ref(r || (await send("activities", true)));
    if (!this.named.has(card)) this.named.set(card, ref(await this.send(place, "POST", "activities", draw({ ...card, kind: "text", text: card.notice }, true))));
    return [this.named.get(card), ref(await send("activities", true))];
  }

  async edit(thread, ref, card) {
    const [who, id] = ref.split("/"), place = this.place(who);
    if (!place) throw failure("no-address");
    if (id === "?") throw failure("no-id", { never: true });
    const drawn = draw(card, !place.threads || this.flat.has(place.chat));
    if (drawn.attachments) for (const h of [...this.holds]) if (h.ref === ref) h.answer(changed(drawn.attachments[0].content));
    try {
      await this.send(place, "PUT", `activities/${encodeURIComponent(id)}`, drawn, { urgent: card.kind !== "text" });
    } catch (e) {
      // A message that isn't there any more can't be changed. If it was the first one, its thread is gone with it.
      throw e.gone && ref !== thread ? failure(e.code, { never: true }) : e;
    }
  }

  // Teams can show that somebody is typing, for a few seconds. That's worth one request when work begins, as a sign that a message
  // got through, and not one every few seconds for as long as it lasts: the first message says "Working" all the while.
  async status(thread, text) {
    const began = !!text && !this.working.has(thread);
    if (text) this.working.add(thread);
    else this.working.delete(thread);
    const [who, root] = thread.split("/"), place = this.place(who);
    if (!began || !place || this.turn(place.chat, false)) return;
    const inside = place.threads && !this.flat.has(place.chat);
    await this.send(place, "POST", inside ? `replyChains/${encodeURIComponent(root)}` : "activities", { type: "typing" }).catch(() => {});
  }

  // How long to wait before the next request for this chat. Microsoft counts one when it gets there, which is somewhere between now and
  // when its answer is here. So it counts here for all of that time, and from its answer on.
  turn(chat, urgent) {
    const now = performance.now(), p = this.paces.get(chat) || { under: 0, sent: [], until: 0 };
    this.paces.set(chat, p);
    return Math.max(0, p.until - now, ...PACE.map(([span, most, all]) => {
      const room = (urgent ? all : most) - p.under;
      return room > 0 ? p.sent[p.sent.length - room] + span - now || 0 : 50;
    }));
  }

  // files: what is in it. signal: ends it.
  async send(place, method, tail, body, { urgent = false, chat = place.chat, files, signal } = {}) {
    const { run, ms } = this, text = body && JSON.stringify(body);
    if (!run) throw failure("stopped");
    const url = `${place.url.replace(/\/$/, "")}/v3/conversations/${encodeURIComponent(chat)}/${tail}`;
    if (!this.to.serves(new URL(url))) throw failure("address");
    if (!files && text?.length * 2 > MOST_BYTES) throw failure("too-long", { never: true });
    for (let rest, end = performance.now() + (urgent ? ms.urgent : ms.patience); (rest = this.turn(place.chat, urgent)) > 0;) {
      if (performance.now() + rest > end) throw failure("busy", { retryMs: Math.ceil(rest) });
      await this.pause(run, rest);
      if (run.over) throw failure("stopped");
    }
    const pace = this.paces.get(place.chat);
    const go = async () => {
      pace.under++;
      try {
        const headers = { authorization: `Bearer ${await this.token(run)}`, ...(text ? { "content-type": "application/json; charset=utf-8" } : {}) };
        return await http(url, { method, signal: [run.abort.signal, signal], ms: ms.call + timeFor(files || []), body: text, headers });
      } finally {
        pace.under--;
        pace.sent.push(performance.now());
        pace.sent.splice(0, pace.sent.length - 1800);
      }
    };
    let r = await go();
    if (r.status === 401) { // it wasn't let in, so nothing was done, and it can be asked again with a new token
      this.key = null;
      r = await go();
    }
    this.sync(r.headers);
    if (r.status >= 200 && r.status < 300) return r.body;
    const { code: word, message } = r.body?.error || {}, code = /^[A-Za-z]{1,60}$/.test(word ?? "") ? word : `http-${r.status}`, retryMs = told(r.headers);
    if (r.status === 429) {
      pace.until = performance.now() + (retryMs ?? 5e3);
      throw failure(code, { retryMs: retryMs ?? 5e3 });
    }
    if (r.status === 400 && /reply ?chains? (is|are) not allowed/i.test(message)) throw failure(code, { flat: true });
    if (r.status === 404) throw failure(code, { gone: true });
    if (r.status === 400 || r.status === 413) throw failure(code, { never: true });
    if (r.status === 403) throw failure(code, { retryMs: Math.max(retryMs || 0, 300e3) }); // the bot was blocked or removed there
    throw failure(code, retryMs === undefined ? {} : { retryMs });
  }
}

// ---- setting it up

// Whoever copies the whole line, CLIENT_ID=…, means what is after it.
const value = (v, name) => String(v || "").trim().replace(`${name}=`, "").replace(/^"(.*)"$/, "$1");
const id = (name) => new RegExp(`^(${name}=)?"?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"?$`, "i");
const icon = fileURLToPath(new URL("../../web/icon-192.png", import.meta.url));

export const setup = {
  steps: () => [
    "This is a beta. It uses a connection for bots that Microsoft calls a preview, for developing and testing only: it can change or end.",
    "You need a Microsoft 365 work or school account whose admin lets you upload custom apps.",
    "",
    "1. In another terminal, install Microsoft's command line tool and sign in. The last line shows whether you may upload apps",
    "   (\"Sideloading\"):",
    "     npm install -g @microsoft/teams.cli",
    "     teams login",
    "     teams status",
    "2. Make a bot for this computer. Every computer needs one of its own:",
    `     teams app create --name slash-rc --messaging-mode socket --color-icon "${icon}"`,
    "   It prints CLIENT_ID, CLIENT_SECRET and TENANT_ID. They go in below, and the secret is shown this once only.",
    "3. Allow it in private chats only. The first command shows the app's id for the others:",
    "     teams app list",
    "     teams app update <app id> --scopes personal",
    "4. Open the link that this prints, and choose Add:",
    "     teams app get <app id> --install-link",
    "5. For a thread per session, switch on Public preview in Teams: Settings and more (…), Settings, About Teams, Early access. If",
    "   that isn't there, everything works too, but all sessions share one chat.",
  ],
  fields: [
    { key: "bot", label: "CLIENT_ID", looks: id("CLIENT_ID"), wrong: "That isn't a client id. It looks like 00000000-0000-0000-0000-000000000000." },
    { key: "secret", label: "CLIENT_SECRET", secret: true, looks: /^(CLIENT_SECRET=)?"?[!#-~]{16,200}"?$/, wrong: "That isn't a client secret. It's the long text after CLIENT_SECRET=, without spaces." },
    { key: "team", label: "TENANT_ID", looks: id("TENANT_ID"), wrong: "That isn't a tenant id. It looks like 00000000-0000-0000-0000-000000000000." },
  ],
  // Signs in, and asks for a connection without opening it: one region that gives it will do. to, ms: as above, for tests.
  async check(values, { to = MICROSOFT, ms = {} } = {}) {
    const account = { bot: value(values.bot, "CLIENT_ID").toLowerCase(), team: value(values.team, "TENANT_ID").toLowerCase(), secret: value(values.secret, "CLIENT_SECRET") }, how = { to, ms: { ...MS, ...ms } };
    let why;
    try {
      const { token } = await signIn(account, how);
      for (const region of REGIONS) {
        try {
          await connect(region, token, how);
          return account;
        } catch (e) {
          if (!why?.refused) why = e;
        }
      }
    } catch (e) {
      why = e;
    }
    if (why.refused) throw why;
    throw new Error(why.code === "unreachable" ? "Microsoft's servers can't be reached. Check this computer's internet connection." : `Microsoft's servers didn't answer as they should (${why.code || why.name}). Wait a minute and try again.`);
  },
};
