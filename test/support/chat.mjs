// A chat app that isn't one: it keeps what the bridge posts, and lets a test be the people in it.
import "./home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { ChatStore } from "../../lib/chat/store.mjs";
import { Chat } from "../../lib/chat/bridge.mjs";
import { received } from "../../lib/chat/cards.mjs";
import { Core } from "../../lib/core.mjs";
import { kindOf, shapeOf } from "../../lib/kinds.mjs";
import { DEFAULTS, ensureHome } from "../../lib/paths.mjs";
import { until } from "./daemon.mjs";

ensureHome();

export const ADA = { id: "U1", team: "T1", name: "Ada" };
export const EVE = { id: "U2", team: "T1", name: "Eve" };

// A request as a card, without a session behind it.
export const asks = (title, id = "r1") => ({
  kind: "ask", id, title, notice: "Example Tool asks for permission.", who: "Example", flags: [], bare: false, blocks: [], more: [], rule: "", place: [{ text: "shell in " }, { text: "atlas", strong: true }],
  buttons: [{ label: "Deny", value: `${id}:deny`, style: "" }, { label: "Allow once", value: `${id}:allow`, style: "primary" }],
});

// Whatever the bridge posts has to be something that a company's hub takes, too, with all that is in it. Only where a file is isn't for others.
function sent(card) {
  if (card.files) card = { ...card, files: card.files.map(({ blob, ...f }) => f) }; // at a hub that's where it is
  const c = JSON.parse(JSON.stringify(card));
  for (const f of c.files || []) delete f.path;
  try { assert.deepEqual(received(c), c, "received() in lib/chat/cards.mjs doesn't know this card, or not all that is in it"); } catch (e) { process.nextTick(() => { throw e; }); }
  return structuredClone(card);
}

// What it takes of files, in small numbers.
const PICTURES = ["image/png", "image/jpeg", "image/gif"];
export const FILES = { most: 4, caption: 100, together: 3000, picture: { types: PICTURES, bytes: 1000 }, film: { types: ["video/mp4"], bytes: 2000 }, file: { bytes: 1500 } };

// What the daemon has of the files that a tool sent (lib/shown.mjs), as far as a chat app is concerned.
export class FakeShown {
  constructor(dir) {
    Object.assign(this, { dir, all: new Map(), asked: [] });
  }
  // Puts one there, and returns what a record says about it. less: the smaller one that can be made of it.
  add(name, { less, gone, ...what } = {}) {
    const id = crypto.randomBytes(16).toString("base64url"), put = (as, b) => { const path = `${this.dir}/${id}${as}`; fs.writeFileSync(path, b); return path; };
    const about = ({ type, size = 500, bytes = crypto.randomBytes(size), w, h }) => [{ type, size: bytes.length, ...(w ? { w, h } : kindOf(bytes) === type && shapeOf(type, bytes)) }, bytes];
    const [is, bytes] = about({ type: "image/png", ...what });
    Object.assign(is, { name });
    if (!gone) this.all.set(id, { is: { ...is, path: put("", bytes) } });
    if (less) {
      const [x, b] = about({ type: "image/jpeg", ...less });
      this.all.get(id).less = { ...x, name: `${name.replace(/\.[^.]*$/, "")}.jpg`, path: put(".less", b) };
    }
    return { id, ...is, ...(gone ? { gone } : {}) };
  }
  async get(sid, id, as) {
    this.asked.push([id, as]);
    await this.slow?.(id);
    const f = this.all.get(id);
    return f ? structuredClone((as && f.less) || f.is) : null;
  }
  dressed(sid, rec) { return rec; }
  leave() {}
  tidy() {}
  sweep() {}
}

export class FakeChat {
  constructor({ account, on, people, refs, head, kept, aloud, limits = { text: 400, ask: 1200, files: FILES }, threads = true, replies = !threads, remembers = false }) {
    Object.assign(this, { account, on, people, refs, head, kept, aloud, limits, threads, replies, remembers, posts: new Map(), log: [], calls: [], n: 0, up: false, broken: null });
    this.about = { bot: "slash-rc", where: "Example workspace", url: "https://chat.example.org/bot" };
    FakeChat.last = this;
  }
  start() { this.up = true; this.starts = (this.starts || 0) + 1; setTimeout(() => this.up && this.on.state("on"), 5); }
  stop() { this.up = false; }
  drop() { this.on.state("connecting", "The connection was lost."); }
  back() { this.on.state("on"); }

  async call(what) {
    await new Promise((r) => { setTimeout(r, 1); });
    if (!this.up) throw Object.assign(new Error("stopped"), { code: "stopped" });
    if (this.broken) throw this.broken;
    this.calls.push(what);
  }
  put(thread, card) {
    const ref = `m${++this.n}`;
    this.posts.set(ref, { ref, thread: thread || ref, card, edits: 0 });
    this.log.push(card);
    return ref;
  }
  async open(person, card) { await this.call("open"); return this.put(null, { ...sent(card), to: person }); }
  // files: what a test has it do with them, as (card, signal). It can take its time, or have none of them.
  async post(thread, card, { signal } = {}) {
    if (card.kind !== "files") return this.say(thread, card);
    const all = [];
    for (const f of card.files) {
      all.push(f.path ? fs.readFileSync(f.path) : Buffer.from(await f.blob.arrayBuffer()));
      assert.deepEqual([all.at(-1).length, typeof f.name, f.size > 0], [f.size, "string", true]);
    }
    await this.files?.(card, signal);
    signal?.throwIfAborted();
    const sums = all.map((b) => crypto.createHash("sha256").update(b).digest("hex")), ref = await this.say(thread, card);
    this.posts.get(ref).sums = sums;
    return ref;
  }
  async say(thread, card) { await this.call("post"); if (this.picky?.(card)) throw Object.assign(new Error("invalid"), { code: "invalid", never: true }); if (this.removed?.delete(thread)) throw Object.assign(new Error("no such thread"), { gone: true }); return this.put(thread, sent(card)); }
  async edit(thread, ref, card) { await this.call("edit"); if (this.unedited) throw this.unedited; const p = this.posts.get(ref); if (p.thread !== thread) throw new Error("another thread's message"); p.card = sent(card); p.edits++; }
  async status(thread, text) { await this.call("status"); Object.assign(this, { doing: text, doingIn: thread }); }

  // ---- what a person sees, and does

  in(thread) { return [...this.posts.values()].filter((p) => p.thread === thread); }
  texts(thread) {
    return this.in(thread).map(({ card: c }) => (c.kind === "text" ? `${c.from}: ${c.text}` : c.kind === "files" ? `${c.from}: [${c.files.map((f) => `${f.as} ${f.name}`).join(", ")}] ${c.text}`.trim() : c.kind === "page" ? `${c.what}: ${c.name} <${c.url}>` : `[${c.kind}]`));
  }
  find(kind, n = -1) { return [...this.posts.values()].filter((p) => p.card.kind === kind).at(n); }
  event(who, more) {
    const said = [];
    return { id: `e${++this.n}`, at: Date.now(), who, thread: null, reply: async (text) => { said.push(text); }, said, ...more };
  }
  async write(who, text, more = {}) { const e = this.event(who, { text, ...more }); await this.on.message(e); return e.said; }
  async press(who, post, label, more = {}) {
    const all = [...post.card.buttons || [], ...(post.card.questions || []).flatMap((q) => q.options)];
    const b = all.find((x) => x.label === label);
    if (!b) throw new Error(`no "${label}" in ${all.map((x) => x.label).join(", ")}`);
    const e = this.event(who, { value: b.value, thread: post.thread, ...more });
    await this.on.press(e);
    return e.said;
  }
}

// What the bridge sees of a company's hub, which has numbers and knows whose each is. test/hub.test.mjs has a real one.
export class FakeHub extends FakeChat {
  about = { ...this.about, ask: "Send slash-rc the word “link”" };
  numbers = { 111111: { ...ADA, address: "ada@example.org" }, 222222: { ...EVE, address: "eve@example.org" } };
  wrong = 0;
  done = [];
  async reach() { if (!this.up || this.away) throw new Error("The hub is full right now."); }
  async link(n) { if (!this.numbers[n]) throw Object.assign(new Error("That isn't a number of mine."), { over: ++this.wrong === 3 }); return this.numbers[n]; }
  async accept(who, name, command) { this.done.push(`linked ${name}, ${command}`); return { name: `${name} 2`, who: { ...who, ...this.linked } }; }
  async leave() { this.done.push("left"); }
}

// A session in some tool that does what the test says.
export function fakeSession(core, sid = "atlas", more = {}, scope = "slack") {
  const s = core.turnOn({ sid, title: sid, cwd: `/work/${sid}`, harness: { id: "example", app: "Example Tool", who: "Example" }, ...more }, scope);
  let n = 0;
  const id = () => `r${++n}`;
  const got = [];
  s.driver.attach({ say: (m) => got.push(m), close: () => {} });
  return {
    s, got,
    says: (text, i = id()) => { core.put(s, { kind: "assistant", id: i, text, ts: new Date().toISOString() }); return i; },
    typed: (text, via = "terminal", rest = {}) => core.put(s, { kind: "user", id: id(), text, via, ts: new Date().toISOString(), ...rest }),
    tool: (state = "done", i = id(), rest = {}) => { core.put(s, { kind: "tool", id: i, name: "shell", summary: "npm test", state, input: { command: "npm test" }, out: "SECRET OUTPUT", ts: new Date().toISOString(), ...rest }); return i; },
    shows: (files, more = {}, i = id()) => { core.put(s, { kind: "shown", id: i, ...(files.length ? { files } : {}), ts: new Date().toISOString(), ...more }); return i; },
    works: () => core.began(s),
    done: (rest = {}) => { core.put(s, { kind: "turn", id: id(), ms: 1000, ...rest }); core.finished(s, "done"); },
    asks: (a, seconds = 60) => core.ask(s, { ask: "permission", tool: "shell", input: { command: "npm test" }, ...a }, seconds),
  };
}

// test/hub-bridge.test.mjs puts a company's hub between the bridge and the chat app, and the same has to hold.
export const between = { hub: null };

// keeps: the daemon keeps files as it really does, instead of a stand-in for that.
export async function setUp(t, { dir, show = "answers", options = {}, minutes = 10, readMs = 0, ms, aloud, core, keeps = false, Service = FakeChat, account = { token: "not-a-real-key" } } = {}) {
  if (between.hub) return between.hub(t, { dir, show, options, readMs, ms, aloud, core, keeps });
  const lines = [];
  const store = new ChatStore("slack", `${dir}/chat-slack.json`);
  if (!store.account) store.account = account;
  core ??= new Core({ config: structuredClone(DEFAULTS), computer: "desk", log: (l) => lines.push(l), devices: { slack: store } });
  core.devices.slack = store;
  if (!keeps && !(core.shown instanceof FakeShown)) core.shown = new FakeShown(dir);
  const chat = new Chat({ id: "slack", app: "Slack", Service, store, computer: "desk", minutes, show, readMs, ms: { soon: 20, ...ms }, aloud, log: (l) => lines.push(l), options });
  chat.use(core);
  t.after(() => { chat.stop(); for (const { sid } of [...core.sessions.values()]) core.turnOff(sid); });
  const app = chat.service;
  return { core, chat, app, store, lines, pair: async (who = ADA) => {
    chat.pair();
    await until(() => chat.state === "on", "the connection");
    const [said] = await app.write(who, "hi");
    return chat.confirm(/(\d{3}) (\d{3})/.exec(said).slice(1).join(""));
  } };
}
