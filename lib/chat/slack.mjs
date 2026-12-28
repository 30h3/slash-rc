// Slack: a session as a thread in the private chat with a Slack app of the person's own. This computer opens the connection to
// Slack itself (Socket Mode), so nothing has to be able to reach it. docs/chat.md says what the bridge wants of a module like this
// one, and docs/chat-slack.md tells the person how to make their app, and what it may do.
//
// What is taken for granted about Slack here is from docs.slack.dev as it was in December 2026.
import { fileURLToPath } from "node:url";
import { STATES } from "../../web/words.js";
import { ownWords, spaced, under } from "./cards.mjs";
import { bytesOf, timeFor } from "./upload.mjs";
import { setUpAgain } from "./words.mjs";

const API = "https://slack.com/api";
const APPS = "https://api.slack.com/apps";
const NEEDED = ["chat:write", "im:history", "users:read"];
const FILES = "files:write"; // for what a tool sends. Without it there's a line instead
const SCOPES = ["assistant:write", ...NEEDED, FILES]; // the first is for Slack's own signs that a session works, which not every plan has

// How long things take, or may take, in milliseconds.
const TIMES = {
  call: 15e3, // one request
  hello: 10e3, // a new connection, until Slack says hello
  beat: 5e3, // between two pings
  silent: 30e3, // without a sign of life: the connection is dead
  slept: 20e3, // between two beats: this computer was asleep
  grace: 15e3, // for what a connection may still bring once there is another one in its place
  steady: 60e3, // a connection that lasted this long was a good one
  pause: 1e3, longest: 60e3, // between two tries: the first pause, and the longest
  off: 300e3, // between two tries while Socket Mode is switched off
  late: 60e3, // what the bridge takes as late, too
  read: 1300, reads: 10, // between two threads that are read again, after so many in one go: it takes 50 a minute
  known: 3600e3, // for how long to go by what Slack said about somebody
  renew: 45 * 60e3, // Slack stops showing that a session works after an hour
  post: 1100, // between two messages in one chat: Slack takes about one a second
  edit: 1500, edits: 10, // between two changes to messages, after so many in one go: it takes 50 a minute
  file: 500, files: 6, // until Slack knows a file that has just arrived: the first pause, of so many that are twice as long each time
};
const WS = { perMessageDeflate: false, maxPayload: 2 * 1024 * 1024, closeTimeout: 3000 };
const MANY = 1000; // events, and people, to remember

// Slack's words for a key that is no good any more. Only new ones help.
const REFUSED = new Set(["invalid_auth", "not_authed", "account_inactive", "token_revoked", "token_expired", "not_allowed_token_type", "missing_scope", "team_access_not_granted", "forbidden_team", "enterprise_is_restricted", "user_removed_from_team", "team_disabled"]);
// … for a message that isn't made the way it wants them,
const LOOKS = new Set(["invalid_blocks", "invalid_blocks_format", "msg_blocks_too_long", "block_mismatch", "invalid_arguments"]);
// … and for all that it won't have, however often it is sent.
const NEVER = new Set([...LOOKS, "msg_too_long", "no_text", "message_not_found", "cant_update_message", "edit_window_closed", "is_inactive"]);
// … for a thread that isn't there any more.
const GONE = new Set(["channel_not_found", "thread_not_found", "cannot_reply_to_message", "is_archived"]);
// … for trouble of its own, which passes.
const PASSING = new Set(["internal_error", "fatal_error", "service_unavailable", "request_timeout", "team_added_to_org", "org_login_required"]);

// The bridge's words for a session that can't go on without somebody, here or at the computer.
const NEEDS = new Set([STATES.waiting, STATES.computer]);
// What a workspace without uploads says, and a bot without the permission.
const LACKS = {
  missing_scope: (hub) => `To have pictures and files here, ${hub ? "whoever runs the slash-rc hub has to give its Slack app one more permission" : "give your Slack app one more permission"}: at ${APPS}, under OAuth & Permissions, add the bot token scope ${FILES}, and then install the app again.`,
  file_uploads_disabled: () => "Whoever runs this Slack workspace has switched uploads off.",
};
const OFF = `Socket Mode is switched off for the Slack app. Switch it on again at ${APPS}, in the app's settings under Socket Mode.`;

// Keeps the last so many.
const keep = (map, key, value) => {
  map.delete(key);
  map.set(key, value);
  if (map.size > MANY) map.delete(map.keys().next().value);
};

// ---- talking to Slack

// `code` goes into logs: Slack's own word for what is wrong, or the network's, and never anything that was sent. `slack`: it was Slack.
const fail = (code, more) => Object.assign(new Error(`Slack: ${code}`), { code, ...more });

// One request, with the key in its header and never in an address. onDate(date, asked, now) hears what time it is at Slack.
async function request(api, method, key, args, { form = false, ms = TIMES.call, quit = new AbortController(), onDate = () => {} } = {}) {
  const asked = Date.now(), timer = setTimeout(() => quit.abort("timeout"), ms);
  let res, out = null;
  try {
    res = await fetch(`${api}/${method}`, {
      method: "POST", redirect: "error", signal: quit.signal, body: form ? String(new URLSearchParams(args)) : JSON.stringify(args),
      headers: { authorization: `Bearer ${key}`, "content-type": form ? "application/x-www-form-urlencoded" : "application/json; charset=utf-8" },
    });
    onDate(Date.parse(res.headers.get("date")), asked, Date.now());
    out = JSON.parse(await res.text());
  } catch (e) {
    if (quit.signal.aborted || !res) throw fail(quit.signal.aborted ? quit.signal.reason : e.cause?.code || e.name);
  } finally {
    clearTimeout(timer);
  }
  if (out?.ok) return { ...out, scopes: res.headers.get("x-oauth-scopes") };
  const code = res.status === 429 ? "ratelimited" : typeof out?.error !== "string" ? "" : /^[a-z_]{1,60}$/.test(out.error) ? out.error : "unknown_error";
  if (!code) throw fail(`http_${res.status}`);
  throw fail(code, { slack: true, ...(/^(rate_?limited|message_limit_exceeded)$/.test(code) ? { retryMs: Number(res.headers.get("retry-after")) * 1000 || 30e3 } : {}) });
}

// Whether it may well work later: the network, a limit, or trouble at Slack.
const passes = (e) => !e.slack || !!e.retryMs || PASSING.has(e.code);

const loadWebSocket = async () => (await import("../vendor/ws.mjs")).WebSocket;
// Where Slack says to connect to, or to send something: encrypted, or not at all.
const sealed = (api, url, how = "wss:") => {
  if (api.startsWith("https:") && !String(url).startsWith(how)) throw fail("not_encrypted");
  return url;
};

// One connection. `ready` resolves once Slack has said hello. `done` says why another one is needed: "lost", "old" (Slack ends each
// after a while, and says so before) or "off" (Socket Mode was switched off). An old one still brings events until it is closed.
class Line {
  // take(event): what came in. Without it nothing is acknowledged, so Slack sends it again, to another connection.
  constructor(WebSocket, url, ms, take = null) {
    Object.assign(this, { up: false, app: "", code: "lost", since: 0, heard: Date.now() });
    this.ready = new Promise((resolve, reject) => Object.assign(this, { resolve, reject }));
    this.ready.catch(() => {});
    this.done = new Promise((resolve) => { this.finish = resolve; });
    this.closed = new Promise((resolve) => { this.gone = resolve; });
    this.ws = new WebSocket(url, { ...WS, handshakeTimeout: ms });
    this.end(ms, "timeout");
    const alive = () => { this.heard = Date.now(); };
    this.ws.on("ping", alive).on("pong", alive).on("error", (e) => { this.code = e.code || "handshake"; }).on("close", () => {
      clearTimeout(this.timer);
      this.up = false;
      this.reject(fail(this.code));
      this.finish("lost");
      this.gone();
    });
    this.ws.on("message", (data) => {
      alive();
      let m;
      try { m = JSON.parse(String(data)); } catch { return; }
      if (m?.type === "hello") {
        clearTimeout(this.timer);
        Object.assign(this, { up: true, since: Date.now(), app: m.connection_info?.app_id || "" });
        this.resolve();
      } else if (m?.type === "disconnect") this.finish(m.reason === "link_disabled" ? "off" : "old");
      else if (take && typeof m?.envelope_id === "string") {
        this.ws.send(JSON.stringify({ envelope_id: m.envelope_id }), () => {}); // before anything else: Slack waits 3 seconds for it
        take(m);
      }
    });
  }

  // Closes it, at once or after a while.
  end(ms = 0, code = "lost") {
    clearTimeout(this.timer);
    const now = () => { this.code = code; this.ws.terminate(); };
    if (ms) this.timer = setTimeout(now, ms);
    else now();
  }

  ping() {
    if (this.up) this.ws.ping("", undefined, () => {});
  }
}

// Slack takes only so many changes to messages from the whole bot, which at a company's hub is everybody's. So people take turns: the next is
// whoever has had none for the longest time. That a request is over goes first, or its buttons would stay. But only every other time: a
// computer that sent nothing else could stop everybody's.
class Changes {
  constructor({ edit, edits }) {
    Object.assign(this, { every: edit, many: edits, due: 0, waits: [], had: new Map(), n: 0, timer: null });
  }

  turn(whose, first) {
    return new Promise((resolve, reject) => {
      this.waits.push({ whose, first, resolve, reject });
      this.go();
    });
  }

  go() {
    clearTimeout(this.timer);
    const { waits, had } = this, now = performance.now(), rest = this.due - (this.many - 1) * this.every - now;
    if (!waits.length) return;
    if (rest > 0) return void (this.timer = setTimeout(() => this.go(), rest));
    const last = (w) => had.get(w.whose) || 0, sooner = (a, b) => (last(a) === last(b) ? a.first && !b.first : last(a) < last(b));
    const over = this.n % 2 ? [] : waits.filter((w) => w.first), next = (over.length ? over : waits).reduce((a, b) => (sooner(b, a) ? b : a));
    waits.splice(waits.indexOf(next), 1);
    keep(had, next.whose, ++this.n);
    this.due = Math.max(now, this.due) + this.every;
    next.resolve();
    this.go();
  }

  stop() {
    clearTimeout(this.timer);
    for (const w of this.waits.splice(0)) w.reject(fail("stopped"));
  }
}

export class Service {
  // aloud: Slack's screen reader has only what a notification says, so whoever needs one can have the words there.
  // api, times, random and load are for tests.
  constructor({ account, on, people, aloud = false, hub = false, log = () => {}, api = API, times = {}, random = Math.random, load = loadWebSocket }) {
    const { name = "", where = "", app = "", team = "" } = account || {};
    Object.assign(this, { account: account || {}, on, paired: people, aloud, hub, log, api, random, load, times: { ...TIMES, ...times } });
    this.about = { bot: name || "slash-rc", where, url: app ? `https://slack.com/app_redirect?app=${app}&team=${team}` : "" };
    this.threads = true;
    // A Markdown block takes 12,000 characters, and a message 13,200 with everything in it. Slack doesn't say whether it ever folds
    // up a message made of blocks like the ones prompts have here, nor from what length on, so prompts stay well below.
    this.limits = { text: 9000, ask: 3000, files: { most: 10, caption: 3000, mixed: true, picture: { types: SHOWN, bytes: 20e6 }, film: { types: ["video/mp4", "video/quicktime", "video/webm"], bytes: 1e9 }, file: { bytes: 1e9 } } };
    Object.assign(this, { wanted: false, running: false, tries: 0, hurry: false, why: "", said: "", trouble: false, missed: 0, ahead: 0 });
    Object.assign(this, { lines: new Set(), calls: new Set(), waits: new Set(), held: new Map(), due: new Map(), queue: Promise.resolve() });
    Object.assign(this, { seen: new Map(), people: new Map(), chats: new Map(), talks: new Map(), given: new WeakMap(), changes: new Changes(this.times) });
  }

  // ---- the connection

  start() {
    if (!this.wanted) Object.assign(this, { wanted: true, said: "", why: "", tries: 0, hurry: this.running });
    this.run();
  }

  stop() {
    this.wanted = false;
    this.missed = 0;
    for (const quit of this.calls) quit.abort("stopped");
    for (const w of [...this.waits]) w.end();
    this.changes.stop();
    for (const l of this.lines) l.end();
    this.wake?.();
  }

  // The keys don't work any more, so nothing else is tried until the person has done something about it.
  refuse(key, code) {
    if (!this.wanted) return;
    this.stop();
    const what = code === "missing_scope" ? "The Slack app lacks a permission that slash-rc needs" : `Slack doesn't accept the ${key === this.account.appToken ? "app-level token" : "bot token"} any more`;
    this.on.state("refused", `${what}. To put that right, ${setUpAgain("slack", this.hub)}.`);
  }

  // Connected until stop(). When Slack is about to end a connection, the next one is there before it goes, so nothing is missed.
  async run() {
    if (this.running) return this.wake?.();
    this.running = true;
    this.tick = Date.now();
    const beat = setInterval(() => this.check(), this.times.beat), { steady, pause, longest, off } = this.times;
    beat.unref?.();
    while (this.wanted) {
      let why = "", wait = 0;
      this.tell();
      try {
        const line = await this.dial();
        this.trouble = false;
        why = await line.done;
        this.why = why === "off" ? OFF : "The connection to Slack was lost. Trying again.";
        if (Date.now() - line.since > steady) this.tries = 0;
        if (why === "off") line.end();
      } catch (e) {
        if (!this.wanted) break;
        wait = e.retryMs || 0;
        if (this.why !== OFF) this.why = !passes(e) ? `Slack doesn't let this computer connect (${e.code}). Trying again.` : "Slack can't be reached. Trying again.";
        if (!this.trouble) this.log(`can't connect (${e.code || e.name})`);
        this.trouble = true;
      }
      this.tell();
      if (why === "old" && !this.tries++) continue;
      await this.rest(Math.max(wait, Math.max(why === "off" ? off : 0, Math.min(longest, pause * 2 ** this.tries++)) * (0.5 + this.random() / 2)));
    }
    clearInterval(beat);
    this.running = false;
    return undefined;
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
    const { url } = await this.call("apps.connections.open", {}, { key: this.account.appToken });
    if (!this.wanted) throw fail("stopped");
    const line = new Line(this.WebSocket, sealed(this.api, url), this.times.hello, (m) => this.later(() => this.arrived(m)));
    this.lines.add(line);
    line.closed.then(() => {
      this.lines.delete(line);
      if (this.wanted && line.since && !this.up) this.missed ||= line.heard;
      this.tell();
    });
    await line.ready;
    for (const l of this.lines) if (l !== line) l.end(this.times.grace);
    this.hurry = false;
    if (this.missed) {
      const since = this.missed;
      this.missed = 0;
      this.later(() => this.catchUp(since));
    }
    this.tell();
    return line;
  }

  get up() {
    return [...this.lines].some((l) => l.up);
  }

  // Tells the bridge how things are, when that has changed.
  tell() {
    const state = this.up ? "on" : "connecting", detail = this.up ? "" : this.why, now = `${state} ${detail}`;
    if (!this.wanted || now === this.said) return;
    if (!this.said.startsWith(state)) this.log(state === "on" ? "connected" : "connecting");
    this.said = now;
    this.on.state(state, detail);
  }

  // A computer that slept, or a network that went away, says nothing: silence is the only sign. After a sleep, or when somebody
  // set the clock, nothing that was timed by it counts any more.
  check() {
    const now = Date.now(), slept = Math.abs(now - this.tick) > this.times.slept;
    this.tick = now;
    for (const l of this.lines) {
      if (slept || now - l.heard > this.times.silent) l.end(0, "silence");
      else l.ping();
    }
    if (slept) {
      Object.assign(this, { tries: 0, hurry: true });
      this.held.clear();
      this.due.clear();
      this.wake?.();
    }
    for (const t of this.talks.values()) this.mark(t);
  }

  // ---- requests

  // Something that stop() ends, and so does this signal.
  async during(signal, what) {
    if (!this.wanted) throw fail("stopped");
    const quit = new AbortController(), end = () => quit.abort("stopped");
    this.calls.add(quit);
    signal?.addEventListener("abort", end, { once: true });
    try {
      if (signal?.aborted) end();
      return await what(quit);
    } finally {
      this.calls.delete(quit);
      signal?.removeEventListener("abort", end);
    }
  }

  // Nothing is repeated here: what may have gone through isn't sent again by itself.
  async call(method, args = {}, { key = this.account.botToken, form = false, signal } = {}) {
    const left = (this.held.get(method) || 0) - Date.now();
    if (left > 5) throw fail("ratelimited", { slack: true, retryMs: left }); // who waited may be back a little early
    try {
      return await this.during(signal, (quit) => request(this.api, method, key, args, { form, ms: this.times.call, quit, onDate: (date, asked, now) => {
        // Slack tells the time in whole seconds. An answer that took long says little about it.
        if (date && now - asked < 10e3) this.ahead = date + 500 - (asked + now) / 2;
      } }));
    } catch (e) {
      if (!this.wanted) throw fail("stopped");
      if (e.retryMs) this.held.set(method, Date.now() + e.retryMs);
      // The signs that a session works are only nice to have, and without files there's a line. If it is the key, the next message will say so.
      const without = method.startsWith("agents.") || (e.code === "missing_scope" && (method.startsWith("files.") || args.file_ids));
      if (e.slack && REFUSED.has(e.code) && !without) this.refuse(key, e.code);
      throw e;
    }
  }

  // Waits, unless the service is stopped meanwhile.
  sleep(ms) {
    return new Promise((resolve, reject) => {
      const w = { end: () => { clearTimeout(timer); this.waits.delete(w); reject(fail("stopped")); } };
      const timer = setTimeout(() => { this.waits.delete(w); resolve(); }, ms);
      this.waits.add(w);
    });
  }

  // Waits for its turn: `many` may go at once, and one more every `every` milliseconds.
  async turn(what, every, many = 1) {
    const now = Date.now(), due = Math.max(now, this.due.get(what) || 0), wait = due - (many - 1) * every - now;
    keep(this.due, what, due + every);
    if (wait > 0) await this.sleep(wait);
  }

  // ---- what comes in, one after the other

  later(job) {
    this.queue = this.queue.then(() => (this.wanted ? job() : undefined)).catch((e) => this.wanted && this.log(`something that came in was dropped (${e.code || e.name})`));
  }

  // Slack repeats what it isn't sure about, and what was missed is read again. True the first time only.
  first(id) {
    if (this.seen.has(id)) return false;
    keep(this.seen, id, true);
    return true;
  }

  // Slack says when something happened by its own clock.
  at(ts) {
    return Number(ts) * 1000 - this.ahead;
  }

  // To the bridge, which may be busy with it for a while: what comes next doesn't wait.
  async pass(what, e) {
    try {
      await this.on[what](e);
    } catch (x) {
      this.log(`couldn't pass something on (${x.code || x.name})`);
    }
  }

  async arrived({ type, payload: p }) {
    if (!p || p.api_app_id !== this.account.app) return undefined;
    if (type === "interactive") return this.pressed(p);
    if (type !== "events_api") return undefined;
    if (p.event?.type === "message") return this.message(p.event);
    if (p.event?.type === "agent_session_stopped") return this.stopped(p.event, p.event_id);
    return undefined;
  }

  // Only what a person wrote in the private chat: no changes, no comings and goings, and nothing that an app wrote, not even in
  // somebody's name.
  async message(e) {
    const { channel, ts, user } = e, id = `${channel}:${ts}`;
    if (e.channel_type !== "im" || !isChat(channel) || !isTime(ts) || e.bot_id || !["", "file_share", "thread_broadcast", "me_message"].includes(e.subtype || "")) return;
    if (!this.first(id)) return;
    const who = await this.who(user);
    if (who === undefined) { // Slack couldn't be asked. With the next connection, what is in the threads is read again.
      this.seen.delete(id);
      this.missed ||= Date.now() - this.times.late;
    }
    if (!who) return;
    keep(this.chats, user, channel);
    const root = isTime(e.thread_ts) && e.thread_ts !== ts ? e.thread_ts : "";
    this.pass("message", { id, at: this.at(ts), who, thread: root ? `${channel}:${root}` : null, about: null, text: typed(e, this.account.bot), reply: this.reply(channel, root) });
  }

  async pressed(p) {
    const a = p.actions?.[0], c = p.container, user = p.user?.id;
    if (p.type !== "block_actions" || p.team?.id !== this.account.team || a?.type !== "button" || typeof a.value !== "string" || c?.type !== "message" || !isChat(c.channel_id)) return;
    const id = `${a.action_ts} ${user} ${c.message_ts} ${a.action_id}`, who = await this.who(user);
    const root = c.thread_ts || p.message?.thread_ts || c.message_ts, form = /^send-(\d{1,2})$/.exec(a.action_id);
    if (who === undefined && this.paired().some((x) => x.id === user && x.team === this.account.team)) await this.reply(c.channel_id, root)(UNSURE).catch(() => this.log("couldn't answer"));
    if (!who) return;
    this.pass("press", { id, at: this.at(a.action_ts), after: (Number(a.action_ts) - Number(c.message_ts)) * 1000, who, thread: `${c.channel_id}:${root}`, reply: this.reply(c.channel_id, root), ...(form ? { value: a.value.split(":")[0], choices: chosen(p.state, Number(form[1])) } : { value: a.value }) });
  }

  // Slack's own Stop. What it shows afterwards is up to the app.
  async stopped(e, id) {
    const who = isChat(e.channel) && isTime(e.thread_ts) && (await this.who(e.user));
    if (!who) return;
    const t = this.talk(`${e.channel}:${e.thread_ts}`);
    this.pass("stop", { id, at: this.at(e.event_ts), who, thread: t.ref, about: null, reply: this.reply(t.channel, t.ts) }).then(() => { t.mark = ""; this.mark(t); });
  }

  // Who somebody is, by what Slack says about them: null for everybody but full members of the workspace the bot is in, and
  // undefined if Slack couldn't be asked. People from other workspaces can be in private chats too.
  async who(id) {
    if (typeof id !== "string" || !/^[UW][A-Z0-9]{1,30}$/.test(id) || id === this.account.bot) return null;
    const had = this.people.get(id);
    if (had && Date.now() - had.at < this.times.known) return had.who;
    for (let n = 0; ; n++) {
      try {
        const { user: u } = await this.call("users.info", { user: id }, { form: true }), { team } = this.account;
        const member = u?.id === id && (u.team_id === team || !!u.enterprise_user?.teams?.includes(team));
        const nobody = u?.deleted || u?.suspended || u?.is_bot || u?.is_workflow_bot || u?.is_agentforce_bot || id === "USLACKBOT" || u?.is_restricted || u?.is_ultra_restricted || u?.is_stranger || u?.is_external;
        const who = member && !nobody ? { id, team, name: u.profile?.display_name || u.profile?.real_name || u.real_name || u.name || "", ...(u.name ? { address: `@${u.name}` } : {}) } : null;
        keep(this.people, id, { who, at: Date.now() });
        return who;
      } catch (e) {
        if (e.code === "user_not_found" || e.code === "user_not_visible") return null;
        if (had) return had.who;
        if (n === 2 || e.retryMs > 5000 || !this.wanted) return undefined;
        await this.sleep(e.retryMs || this.times.pause * 2 ** n);
      }
    }
  }

  // What was written in the sessions' threads while there was no connection: Slack repeats an event only for some minutes. This
  // only reads. What is late by now isn't acted on, and one answer that says so is enough.
  async catchUp(since, talks = [...this.talks.values()]) {
    const oldest = ((since + this.ahead - 5000) / 1000).toFixed(6);
    for (const t of talks) {
      if (t.over) continue;
      try {
        const { messages = [] } = await this.call("conversations.replies", { channel: t.channel, ts: t.ts, oldest, limit: "100" }, { form: true });
        const missed = messages.filter((m) => m.user !== this.account.bot && !m.bot_id && !this.seen.has(`${t.channel}:${m.ts}`));
        const late = missed.filter((m) => Date.now() - this.at(m.ts) >= this.times.late);
        for (const m of late.slice(0, -1)) this.first(`${t.channel}:${m.ts}`);
        for (const m of missed) await this.message({ ...m, channel: t.channel, channel_type: "im" });
      } catch (e) {
        if (!this.wanted) return;
        if (passes(e)) this.missed ||= since; // and the next connection tries again
        this.log(`couldn't read what was missed (${e.code || e.name})`);
      }
    }
  }

  // For a company's hub, which hears of a computer's threads once that has come back.
  async missedIn(refs, since) {
    for (const ref of refs) {
      await this.turn("read", this.times.read, this.times.reads);
      await this.catchUp(since, [this.talk(ref)]);
    }
  }

  // ---- what goes out

  // Answers somebody where they wrote or pressed something.
  reply(channel, root) {
    return async (text) => {
      for (let n = 0; ; n++) {
        try {
          return void (await this.put(channel, root, { kind: "text", from: root ? "note" : "reply", text, notice: text }));
        } catch (e) {
          if (!e.retryMs || n === 3) throw e;
          await this.sleep(e.retryMs); // it was turned down, so it can't be there twice
        }
      }
    };
  }

  // Sends a message as it should look and, if Slack won't have it, once more without what is particular about it.
  async send(method, args, message, turn) {
    await turn();
    try {
      return await this.call(method, { ...args, ...message });
    } catch (e) {
      const other = LOOKS.has(e.code) && simpler(message);
      if (!other || JSON.stringify(other) === JSON.stringify(message)) throw e;
      this.log(`a message had to be made simpler (${e.code})`);
      await turn();
      return this.call(method, { ...args, ...other });
    }
  }

  put(channel, root, card) {
    return this.send("chat.postMessage", placedIn(channel, root), draw(card, this), () => this.turn(channel, this.times.post));
  }

  // ---- pictures, films and files

  // A picture stands in the message, by the id that it has at Slack. Anything else can only be added to a message that is there, by changing it. (With
  // files.completeUploadExternal alone, Slack makes a message of its own, and doesn't say which. And its notification has what the tool said.)
  // If a request fails, the same card comes again, and what is there of it already isn't sent once more.
  async give({ channel, ts: root }, card, signal) {
    const had = this.given.get(card) || { ids: new Map(), ts: "" }, others = card.files.filter((f) => f.as !== "picture");
    this.given.set(card, had);
    for (const f of card.files) if (!had.ids.has(f.id)) had.ids.set(f.id, await this.upload(f, signal));
    const message = drawFiles(card, had.ids, this.aloud);
    had.ts ||= (await this.settled(async () => {
      await this.turn(channel, this.times.post);
      return this.call("chat.postMessage", { ...placedIn(channel, root), ...message }, { signal });
    })).ts;
    if (others.length) {
      await this.settled(async () => {
        await this.changes.turn(channel);
        return this.call("chat.update", { channel, ts: had.ts, parse: "none", ...message, file_ids: others.map((f) => had.ids.get(f.id)) }, { signal });
      }).catch(async (e) => {
        if (passes(e)) throw e;
        await this.call("chat.delete", { channel, ts: had.ts }).catch(() => this.log("a message without its file couldn't be taken back"));
        throw e;
      });
    }
    return had;
  }

  // Brings a file to Slack, where nobody can see it yet, and returns the id that it has there.
  async upload(f, signal) {
    const { upload_url: to, file_id: id } = await this.call("files.getUploadURLExternal", { filename: f.name, length: String(f.size) }, { form: true, signal });
    await this.during(signal, async (quit) => {
      const timer = setTimeout(() => quit.abort("timeout"), this.times.call + timeFor([f]));
      try {
        const res = await fetch(sealed(this.api, to, "https:"), { method: "POST", redirect: "error", headers: { "content-type": "application/octet-stream" }, body: await bytesOf(f), signal: quit.signal });
        await res.text();
        if (!res.ok) throw fail(`upload_http_${res.status}`);
      } catch (e) {
        throw quit.signal.aborted ? fail(quit.signal.reason) : e.cause?.code ? fail(e.cause.code) : e;
      } finally {
        clearTimeout(timer);
      }
    });
    await this.call("files.completeUploadExternal", { files: JSON.stringify([{ id, title: f.name }]) }, { form: true, signal });
    return id;
  }

  // For a moment after a file has arrived, Slack won't have a message with that.
  async settled(what) {
    for (let n = 0; ; n++) {
      try {
        return await what();
      } catch (e) {
        if (n === this.times.files || !["invalid_blocks", "file_not_found"].includes(e.code)) throw e;
        await this.sleep(this.times.file * 2 ** n);
      }
    }
  }

  async open({ id }, card) {
    const to = this.chats.get(id) || id, { channel, ts } = await this.put(to, "", card);
    keep(this.chats, id, channel);
    keep(this.due, channel, this.due.get(to));
    const t = Object.assign(this.talk(`${channel}:${ts}`), { user: id });
    this.learn(t, card);
    this.mark(t);
    return t.ref;
  }

  async post(thread, card, { signal } = {}) {
    const t = this.talk(thread), files = card.kind === "files";
    try {
      const { ts } = files ? await this.give(t, card, signal) : await this.put(t.channel, t.ts, card);
      if (card.buttons) t.open.set(ts, card.kind);
      this.mark(t);
      return ts;
    } catch (e) {
      if (files && e.slack && !passes(e) && !GONE.has(e.code)) Object.assign(e, { never: true, lacks: LACKS[e.code]?.(this.hub) });
      throw this.failed(e, t);
    }
  }

  async edit(thread, ref, card) {
    const t = this.talk(thread), root = ref === thread;
    let error = null;
    if (root) this.learn(t, card);
    try {
      await this.send("chat.update", { channel: t.channel, ts: root ? t.ts : ref, parse: "none" }, draw(card, { aloud: this.aloud, was: t.open.get(ref) }), () => this.changes.turn(t.channel, card.kind === "done"));
    } catch (e) {
      error = this.failed(e, t, GONE.has(e.code) || (root && e.code === "message_not_found")); // the first message is the thread
    }
    if (card.kind === "done" && (!error || error.never)) t.open.delete(ref);
    if (!error?.gone) this.mark(t);
    if (error) throw error;
  }

  // What the bridge wants to know about an error.
  failed(e, t, gone = GONE.has(e.code)) {
    if (gone) this.talks.delete(t.ref);
    return Object.assign(e, gone ? { gone } : NEVER.has(e.code) ? { never: true } : {});
  }

  // ---- Slack's list of conversations with an agent, which says whether each works, needs somebody or is over. "Working…" is in
  // words of its own there, with a Stop button. Not every workspace has it, and everything else works without.

  // More than its reference is known about a thread only since this process began.
  talk(ref) {
    if (!this.talks.has(ref)) {
      const [channel, ts] = ref.split(":");
      this.talks.set(ref, { ref, channel, ts, user: "", title: "", open: new Map(), needs: false, doing: false, over: false, mark: "", marked: 0, marking: false, again: 0, fails: 0 });
    }
    return this.talks.get(ref);
  }

  async status(thread, text) {
    if (!text && !this.talks.has(thread)) return;
    const t = this.talk(thread);
    t.doing = !!text;
    this.mark(t);
  }

  // From the first message of a thread, which says how its session is.
  learn(t, card) {
    const title = brief(card.title);
    if (t.title && brief(t.title) !== title) this.call("agents.sessions.rename", { channel_id: t.channel, thread_ts: t.ts, title }).catch(() => {});
    Object.assign(t, { title: card.title, over: !!card.over, needs: NEEDS.has(card.state), doing: t.doing || card.state === STATES.working });
  }

  async mark(t) {
    const want = () => (t.over ? "closed" : t.needs || t.open.size ? "suspended" : t.doing ? "processing" : "active");
    const due = () => this.wanted && Date.now() >= t.again && (t.mark !== want() || (t.mark === "processing" && Date.now() - t.marked > this.times.renew));
    if (t.marking) return;
    t.marking = true;
    try {
      while (due()) {
        const status = want();
        await this.call("agents.sessions.setStatus", { channel_id: t.channel, thread_ts: t.ts, status, ...(t.title ? { title: brief(t.title) } : {}), ...(t.user ? { initiator_user_id: t.user } : {}) });
        Object.assign(t, { mark: status, marked: Date.now(), fails: 0 });
      }
    } catch (e) {
      if (!passes(e)) this.log(`Slack shows no status for a thread (${e.code})`);
      t.again = passes(e) ? Date.now() + (e.retryMs || Math.min(300e3, this.times.beat * 2 ** t.fails++)) : Infinity;
    }
    t.marking = false;
    if (t.over && (t.mark === "closed" || t.again === Infinity)) this.talks.delete(t.ref);
  }
}

// Where a message goes, and that nothing is to be made of what is in it.
const placedIn = (channel, root) => ({ channel, ...(root ? { thread_ts: root } : {}), mrkdwn: false, parse: "none", unfurl_links: false, unfurl_media: false });
const UNSURE = "Slack didn't say who you are, so nothing was done. Try again in a minute.";
const isChat = (id) => /^D[A-Z0-9]{1,30}$/.test(id);
const isTime = (ts) => /^\d{1,12}\.\d{1,9}$/.test(ts);
const clean = (s) => String(s ?? "").toWellFormed();
const brief = (s) => clean(clean(s).slice(0, 200)) || "Session";

// ---- what came in

// What somebody wrote, as they wrote it: Slack's own way of noting links, people and emoji is taken out again.
function typed({ text = "", blocks, files, attachments }, bot) {
  // The words without the picture, or without the message that was passed on, would say something else. (Slack's documentation
  // doesn't mention is_share.)
  if (files?.length || attachments?.some((a) => a?.is_share)) return "";
  const emoji = new Map();
  const look = (x) => {
    if (Array.isArray(x)) x.forEach(look);
    else if (x?.type === "emoji" && /^[0-9a-f]{2,5}(-[0-9a-f]{2,5})*$/i.test(x.unicode)) emoji.set(x.name, String.fromCodePoint(...x.unicode.split("-").map((c) => parseInt(c, 16))));
    else if (x?.elements) look(x.elements);
  };
  look(blocks);
  const bare = (s) => s.replace(/^(https?:\/\/|mailto:|tel:)/, "").replace(/\/$/, "");
  let out = String(text).replace(/<([^<>|]*)(?:\|([^<>]*))?>/g, (_, to, label) => {
    if (to[0] === "@") return to === `@${bot}` ? "" : `@${label || to.slice(1)}`;
    if (to[0] === "#") return `#${label || to.slice(1)}`;
    if (to[0] === "!") return label || `@${to.slice(1)}`;
    return !label ? to : bare(to) === bare(label) ? label : `${label} (${to})`;
  });
  for (const [name, char] of emoji) out = out.replaceAll(`:${name}:`, char);
  if (emoji.size) out = out.replace(/:skin-tone-\d:/g, ""); // the emoji before it has it already
  return out.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

// What was filled in for `n` questions: Slack sends all of it along with the press.
const chosen = (state, n) => Array.from({ length: n }, (_, i) => {
  const { pick } = state?.values?.[`q${i}`] || {}, { words } = state?.values?.[`o${i}`] || {};
  return { picked: [pick?.selected_option, ...(pick?.selected_options || [])].filter(Boolean).map((o) => Number(o.value)), other: String(words?.value || "") };
});

// ---- what a message looks like. What comes from a session is in blocks that Slack shows as they are: it makes no formatting,
// mention or emoji out of what is in them, and `unlink` says that it isn't to make a link either. Only a tool's answer is Markdown.

const say = (text, style) => ({ type: "text", text: clean(text), style: { ...style, unlink: true } });
const row = (...elements) => ({ type: "rich_text_section", elements });
const box = (text) => ({ type: "rich_text_preformatted", elements: [say(text)] });
const rich = (...elements) => ({ type: "rich_text", elements });
const plain = (text) => ({ type: "plain_text", text: clean(text), emoji: false });
const small = (...texts) => ({ type: "context", elements: texts.map((x) => (x.type ? x : plain(x))) });
const actions = (...elements) => ({ type: "actions", elements });
const bold = { bold: true };
const escaped = (text) => clean(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const REPLIES = false; // in a thread of Slack's, nobody can reply to one message alone
const FITS = { button: 30, option: 75, label: 2000 }; // Slack takes 75 on a button, but its apps may cut them off at 30
const cut = (s, most) => (s.length > most ? `${clean(s.slice(0, most - 1))}…` : s);

// Slack's buttons are plain, green or red, and a colour would say which answer to give.
const button = ({ value, label }, name, aside) => ({ type: "button", action_id: name, value, text: plain(label), ...(aside ? { accessibility_label: cut(clean(aside), 75) } : {}) });
const buttons = (card) => card.buttons.map((b) => button(b, b.value.endsWith(":send") ? `send-${card.questions.length}` : b.value.split(":")[1]));

// What a notification shows, and all that Slack's apps read out to somebody who can't see the rest. Slack takes 4,000 characters of it.
function spoken(text) {
  const all = escaped(text);
  return all.length > 3000 ? `${clean(all.slice(0, 3000).replace(/&[a-z]*$/, ""))}…` : all;
}

// The time as whoever reads it has it, wherever they are. Only words of ours are in here, and what the tool is called.
function foot(card, ...first) {
  const { until } = card, here = new Date(until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const open = until ? [`Open here until <!date^${Math.floor(until / 1000)}^{time}|${here}>.`] : [];
  return small({ type: "mrkdwn", verbatim: true, text: [...first, ...under(card, REPLIES).map(escaped), ...open].join(" ") });
}

// Where it comes from, on one line: "Bash in atlas, /work/atlas".
const placed = (card) => small(spaced(card.place.map((p) => p.text).join("")), ...(card.by ? [card.by] : []));

function askBlocks(card) {
  const parts = card.flags.map((f) => row(say(spaced(f), bold)));
  for (const b of card.blocks) {
    if (!card.bare) parts.push(row(say(`${b.sign ? `${b.sign} ` : ""}${b.label}${b.text ? "" : " (empty)"}`, bold)));
    if (b.text) parts.push(box(b.text));
  }
  // Remarks go in small print under the thing itself. Where they are all there is, they are as large as the rest.
  const aside = card.blocks.length > 0 && card.more.length <= 4 && card.more.every((m) => m.text && m.text.length <= 300 && !/\n/.test(m.label + m.text));
  for (const m of aside ? [] : card.more) {
    const apart = m.text.length > 200 || m.text.includes("\n");
    parts.push(row(say(spaced(`${m.label}${!m.text ? " (empty)" : apart ? ":" : `: ${m.text}`}`))));
    if (apart) parts.push(box(m.text));
  }
  const also = say(`“Allow for this session” also allows, until the session ends:${card.rule.includes("\n") ? "" : " "}`);
  return [
    rich(row(say(card.title, bold))), ...(parts.length ? [rich(...parts)] : []), ...(aside ? card.more.map((m) => small(spaced(`${m.label}: ${m.text}`))) : []), placed(card),
    ...(!card.rule ? [] : [card.rule.includes("\n") ? rich(row(also), box(card.rule)) : rich(row(also, say(spaced(card.rule), { code: true })))]),
    foot(card), actions(...buttons(card)),
  ];
}

const asked = (q) => row(...(q.header ? [say(`${q.header}: `, bold)] : []), say(q.text));
// The options with what is said about each, numbered where their labels are too long for what they are chosen with.
const listed = (q, numbers) => ({ type: "rich_text_list", style: numbers ? "ordered" : "bullet", elements: q.options.map((o) => row(say(o.label, bold), ...(o.about ? [say(`: ${o.about}`)] : []))) });

function questionBlocks(card) {
  const [q] = card.questions, top = [rich(row(say(card.title, bold))), placed(card)];
  const own = card.questions.length === 1 && q.typed && (card.quick || !card.reply) ? [ownWords(card, q, REPLIES)] : []; // or there's a field for them
  if (!card.quick) return [...top, ...card.questions.flatMap((x, i) => formBlocks(x, i, !own.length)), foot(card, ...own), actions(...buttons(card))];
  const numbers = q.options.some((o) => o.label.length > FITS.button), rows = [];
  const all = q.options.map((o, j) => button({ value: o.value, label: numbers ? String(j + 1) : o.label }, `pick-${j}`, numbers && `${j + 1}: ${o.label}`));
  while (all.length) rows.push(actions(...all.splice(0, 25)));
  return [...top, rich(asked(q), ...(numbers || q.options.some((o) => o.about) ? [listed(q, numbers)] : [])), foot(card, ...own), ...rows, actions(...buttons(card))];
}

// One of several questions, or one that takes several answers: filled in right in the message, and sent with a button.
// words: whether one's own words go in here, and not in the thread.
function formBlocks(q, i, words) {
  const text = `${q.header ? `${q.header}: ` : ""}${q.text}`, out = [];
  const apart = text.length > FITS.label || q.options.some((o) => o.label.length > FITS.option || o.about.length > FITS.option);
  const options = q.options.map((o, j) => ({ value: String(j), text: plain(!apart ? o.label : o.label.length > FITS.option - 4 ? String(j + 1) : `${j + 1}. ${o.label}`), ...(o.about && !apart ? { description: plain(o.about) } : {}) }));
  const kind = options.length > 10 ? (q.several ? "multi_static_select" : "static_select") : q.several ? "checkboxes" : "radio_buttons";
  if (apart) out.push(rich(asked(q), ...(options.length ? [listed(q, true)] : [])));
  if (options.length) out.push({ type: "input", block_id: `q${i}`, label: plain(apart ? "Your choice" : text), element: { type: kind, action_id: "pick", options }, ...(q.several ? { hint: plain("Choose any that apply.") } : {}) });
  if (q.typed && words) out.push({ type: "input", block_id: `o${i}`, optional: options.length > 0, label: plain(!options.length ? (apart ? "Your answer" : text) : q.several ? "Something else" : "Something else instead"), element: { type: "plain_text_input", action_id: "words", multiline: !options.length, max_length: 3000 } });
  return out;
}

const FROM = { computer: "You at the computer", phone: "Sent from elsewhere" };

// A card as Slack's `text` and `blocks`. was: what a prompt that is over was, "ask" or "question". aloud: whether a notification may have
// the words of a text. With a hub, the card says it.
export function draw(card, { aloud, was } = {}) {
  const { kind, title, from, text } = card;
  if (kind === "session") {
    const how = `${card.tool}, ${card.state.toLowerCase()}`, { folder, over } = card;
    return { text: spoken(`A session is shared here: ${how}`), blocks: [rich(row(say(title || "Session", bold), say(`\n${over ? `${how}: ${over}` : how}`))), small(`${folder ? `In ${folder}. ` : ""}${over ? "What you write here goes nowhere now." : "What you write in this thread goes to the session."}`)] };
  }
  // A locked phone shows what for somebody is needed, but neither the command nor what the session, and so the project, is called.
  if (kind === "ask" || kind === "question") return { text: spoken(card.notice || title), blocks: kind === "ask" ? askBlocks(card) : questionBlocks(card) };
  if (kind === "done") return { text: spoken(`${title} ${card.how}`), blocks: [rich(row(say(title, bold)), ...(card.what ? [was === "question" ? row(say(card.what)) : box(card.what)] : []), row(say(card.how, bold)))] };
  const words = (said) => spoken(aloud || card.aloud ? said : card.notice);
  if (kind === "page") return { text: words(`${card.what}: ${card.name}`), blocks: [rich(row(say(`${card.what}: `, bold), { type: "link", url: card.url, text: clean(card.name) }))] };
  if (from === "tool") return { text: words(text.replace(/^[ \t]*```.*$/gm, "").replace(/\*\*|^#{1,6} /gm, "").trim() || text), blocks: [{ type: "markdown", text: clean(text) }] };
  if (from === "step") return { text: words(text), blocks: [small(text)] };
  if (FROM[from]) return { text: words(`${FROM[from]}: ${text}`), blocks: [rich(row(say(FROM[from], bold)), { type: "rich_text_quote", elements: [say(text)] })] };
  return { text: words(text), blocks: [rich(row(say(text, from === "note" ? { italic: true } : {})))] };
}

// Pictures that Slack shows in a message. Any other, such as one in WebP, is a file there.
const SHOWN = ["image/png", "image/jpeg", "image/gif"];

// A message for pictures, films and files. ids: which they are at Slack. The names of what isn't in the message itself Slack shows with it.
function drawFiles(card, ids, aloud) {
  const { from, text, files, notice } = card, pictures = files.filter((f) => f.as === "picture"), names = files.map((f) => f.name).join(", ");
  const said = text ? [from === "step" ? small(text) : rich(row(say(text)))] : pictures.length ? [] : [rich(row(say(notice)))];
  return {
    text: spoken(aloud || card.aloud ? [text, names].filter(Boolean).join(": ") : notice),
    blocks: [...said, ...pictures.map((f) => ({ type: "image", slack_file: { id: ids.get(f.id) }, alt_text: clean(f.name), title: plain(f.name) }))],
  };
}

// The same message in the plainest way there is, in case Slack doesn't take it as it should be.
function simpler({ text, blocks }) {
  const without = (k, v) => {
    if (k !== "style" || typeof v !== "object") return v;
    const { unlink, ...rest } = v;
    return Object.keys(rest).length ? rest : undefined;
  };
  return { text, blocks: JSON.parse(JSON.stringify(blocks.map((b) => (b.type === "markdown" ? rich(row(say(b.text))) : b)), without)) };
}

// ---- setting it up

const manifest = {
  _metadata: { major_version: 1 },
  display_information: { name: "slash-rc", description: "Follow and steer your AI coding sessions from Slack.", background_color: "#1b1b19" },
  features: {
    agent_view: { agent_description: "Your coding sessions as threads: what was said, the answers, and permission prompts with buttons. It runs on your own computer." },
    app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false, agent_tasks_enabled: false },
    bot_user: { display_name: "slash-rc", always_online: false },
  },
  oauth_config: { scopes: { bot: SCOPES } },
  settings: { event_subscriptions: { bot_events: ["agent_session_stopped", "message.im"] }, interactivity: { is_enabled: true }, org_deploy_enabled: false, socket_mode_enabled: true, token_rotation_enabled: false },
};

const AGAIN = "Make the app again with the link above, which sets everything as it has to be.";
const WRONG = {
  bot: "Slack doesn't accept the bot token. Copy it again: OAuth & Permissions, Bot User OAuth Token.",
  app: "Slack doesn't accept the app-level token. Make another one under Basic Information, App-Level Tokens, with the scope connections:write.",
};

export const setup = {
  steps: ({ computer }) => [
    "You make a small Slack app that belongs to you. It takes a few minutes, and Slack's free plan is enough.",
    "",
    "1. Open this link, choose your workspace, and press Next, then Create:",
    `   ${APPS}?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(manifest))}`,
    "",
    "2. You are now in the app's settings, under Basic Information. Scroll to App-Level Tokens and press Generate Token and Scopes.",
    "   Give it any name, add the scope connections:write, and press Generate. That is the first token: xapp-…",
    "",
    "3. On the left, open OAuth & Permissions. Press Install to (your workspace), then Allow. The Bot User OAuth Token there is the",
    "   second one: xoxb-… If Slack says that an admin has to agree first, wait for that, then come back to this page.",
    "",
    "If you like, give it a picture: Basic Information, Display Information, App Icon. There is one here:",
    `   ${fileURLToPath(new URL("../../.claude-plugin/icon.png", import.meta.url))}`,
    `Each computer needs an app of its own. If this isn't the first, call it something else there, like slash-rc ${computer || "laptop"}.`,
  ],
  fields: [
    { key: "app", label: "App-level token (xapp-…)", secret: true, looks: /^xapp-[\w-]{10,}$/, wrong: "That isn't an app-level token: those begin with xapp-. It is under Basic Information, App-Level Tokens." },
    { key: "bot", label: "Bot token (xoxb-…)", secret: true, looks: /^xoxb-[\w-]{10,}$/, wrong: "That isn't a bot token: those begin with xoxb-. It is under OAuth & Permissions, Bot User OAuth Token." },
  ],

  // Tries both tokens, and whether they belong together. api and load are for tests.
  async check({ app: appToken, bot: botToken }, { api = API, load = loadWebSocket } = {}) {
    const ask = (method, which, args = {}, form = false) => request(api, method, which === "app" ? appToken : botToken, args, { form }).catch((e) => {
      if (!e.slack) throw new Error("Slack can't be reached from this computer. Check its internet connection.");
      if (e.code === "missing_scope" && which === "bot") throw new Error(`The app lacks a permission it needs. ${AGAIN}`);
      throw new Error(REFUSED.has(e.code) ? WRONG[which] : `Slack says ${e.code}. Try again in a minute.`);
    });
    const me = await ask("auth.test", "bot");
    if (!me.bot_id || !me.team_id || me.is_enterprise_install) throw new Error("That bot token isn't one for a single workspace. Install the app to one workspace, not to the whole organization.");
    const lacks = NEEDED.filter((s) => !String(me.scopes).split(/,\s*/).includes(s));
    if (lacks.length) throw new Error(`The app lacks a permission it needs (${lacks.join(", ")}). ${AGAIN}`);
    const { bot } = await ask("bots.info", "bot", { bot: me.bot_id }, true);
    const { url } = await ask("apps.connections.open", "app");
    let line;
    try {
      line = new Line(await load(), sealed(api, url), TIMES.hello);
      await line.ready;
    } catch {
      throw new Error("Slack took both tokens, but the connection for events couldn't be made. Something between this computer and the internet may not let WebSockets through.");
    } finally {
      line?.end();
    }
    if (line.app !== bot?.app_id) throw new Error("The two tokens are from two different Slack apps. Copy both from the same one.");
    return { team: me.team_id, where: me.team, bot: me.user_id, name: bot.name || me.user, app: bot.app_id, appToken, botToken };
  },
};
