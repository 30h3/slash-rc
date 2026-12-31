// A chat app (Slack, Teams, Google Chat) as one more place to follow a session from. The person makes a bot of their own there, and
// the daemon talks to it over connections that it opens itself. To the core, a paired person is one more phone: they see the
// sessions shared with that app, answer their prompts and send messages, under the same rules. A session is a thread in their
// private chat with the bot, and a prompt is a message with buttons.
//
// What the phone app has and this can't have: end-to-end encryption. The chat app's company and whoever runs the workspace can
// read what passes through. So it is shared with /slash-rc slack and the like, never by /slash-rc alone, and as a rule only
// what a person says, what the tool answers and what needs a decision goes there.
//
// docs/chat.md says what a chat app's own module has to do.
import crypto from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { SessionView } from "../../web/sync.js";
import { VERDICT } from "../../web/words.js";
import { askCard, cutOff, doneCard, plainly, questionCard, sessionCard, split, textCard } from "./cards.mjs";
import { INSTEAD, Sending } from "./files.mjs";
import { ChatPairing } from "./pairing.mjs";
import { digest } from "./store.mjs";
import { clock, theyCan } from "./words.mjs";

const FRESH_MS = 60e3; // a message or a press that took longer to get here isn't acted on: the computer was away
export const READ_MS = 600; // who presses or writes something sooner after a request got there meant what was there before
const GROWN_MS = 1500; // a reply that hasn't grown for this long is complete
const LOST = "A message wasn't delivered.", MAYBE = "A message may not have been delivered.";
const MOST_RETRY_MS = 300e3;
const MS = {
  soon: 250, // what comes closer together than this goes out together
  retry: 5e3, // the first pause before something is tried again
  say: [2e3, 10e3, 30e3], // when somebody is to be answered. A network that has only just come back often fails once
  posted: 5e3, // how long the word that a request is still open waits to hear that it's there
  files: 10e3, // how long the next thing that is said waits for files that were sent before it
  last: 5e3, // … and how long a goodbye does, for the one that is being posted
  short: 30e3, // a break up to here is a short one: what is posted still gets there in time to be of use
  goodbye: 8e3, // how long the threads have to say so when the bot's keys are taken away here
  linger: 5e3, // after the last session goes, so that its thread hears about it
  tidy: 60e3, // until a goodbye that didn't get through is tried again
};
const MOST_MINE = 300; // messages a session knows as its own, so that a reply to one finds it
const MOST_LATER = 100; // steps and files that something else has overtaken
const spaced = (n) => `${n.slice(0, 3)} ${n.slice(3)}`;
// A time that is missing or wrong counts as late.
const fresh = (e) => Math.abs(Date.now() - e.at) < FRESH_MS;
const quoted = (text) => `“${text.length > 80 ? `${text.slice(0, 80)}…` : text}”`;
// What somebody wrote elsewhere, and how many pictures went along with it: those themselves stay on the computer.
const whole = ({ text, pictures: { length: n } = [] }) => (n ? `${text}\n\n(with ${n > 1 ? `${n} pictures` : "a picture"})`.trim() : text);
// Somebody at a company's hub. They choose their name themselves, and could have anything in it. So what they can't choose comes first.
const known = ({ name, address }) => { const called = `“${name.replace(/["“”„‟«»]/g, "'")}”`; return address ? `${address} (${called})` : `somebody who goes by ${called}`; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export class Chat {
  // id: also the scope a session is shared in. app: the chat app's name. Service: its module's class.
  // show: "answers" (what people say, the tool's answers, prompts), "all" (what it says in between and each step, too) or
  // "alerts" (prompts, and that a turn is over). aloud: a notification may have the words of a message, see `notice` in cards.mjs.
  constructor({ id, app, Service, store, computer = "", minutes = 10, show = "answers", aloud = false, readMs = READ_MS, log = () => {}, ms = {}, options = {} }) {
    Object.assign(this, { id, app, store, computer: computer || "your computer", minutes, show, readMs, log, ms: { ...MS, ...ms }, core: null, threads: new Map(), pairing: null, command: "/slash-rc", state: "off", detail: "", lostAt: 0, told: new Map(), past: new Set(), unsaid: new Map(), ears: new Map(), parting: "", later: null, tidying: null, behind: false, sending: 0 });
    this.service = new Service({
      ...options, id, account: store.account, aloud, log: (what) => log(`${id}: ${what}`),
      people: () => store.data.people.map(({ user, team, place }) => ({ id: user, team, ...(place ? { place } : {}) })),
      refs: () => store.threads.map(({ kept }) => kept.ref).filter(Boolean),
      head: (ref) => store.threads.find(({ kept }) => kept.ref === ref)?.kept.head || null,
      kept: () => store.threads.filter(({ kept }) => kept.ref).map(({ kept }) => ({ ref: kept.ref, head: kept.head, mine: kept.mine || [], asks: Object.keys(kept.asks) })),
      on: { state: (state, detail) => this.became(state, detail), message: (e) => this.message(e), press: (e) => this.press(e), stop: (e) => this.press({ ...e, value: "stop" }), left: () => this.left(), parting: () => this.tidy(), forgot: () => { for (const t of this.threads.values()) t.forgot(); } },
    });
  }

  use(core) {
    this.core = core;
    core.onScopes.push(() => this.refresh());
    this.refresh();
  }

  // slash-rc has started, and what is shared is known again. What was shared here and isn't any more still looks as if it were: that wasn't said yet when slash-rc
  // ended, or the tool ended while it was away. To say so is a reason to be connected, once.
  lookBack() {
    this.behind = this.store.threads.some(({ person, sid, kept }) => kept.ref && !this.threads.has(`${person} ${sid}`));
    if (this.behind) this.refresh();
  }

  // Connected exactly while there is a reason to be: somebody follows a session here, or is about to be paired. After a refusal,
  // each time a session is shared or somebody is to be paired is worth one more try: they may have solved it, and it can need no new keys.
  refresh() {
    if (this.over) return;
    for (const [key, t] of this.ears) if (!this.core.get(t.sid)) this.deafen(key);
    for (const s of this.core.sessions.values()) if (s.scopes[this.id]) for (const p of this.store.data.people) this.follow(p, s.sid);
    clearTimeout(this.linger);
    const wanted = () => this.threads.size > 0 || !!this.pairing || this.behind;
    if (wanted() && (this.state === "off" || this.state === "refused")) {
      Object.assign(this, { state: "connecting", detail: "", lostAt: Date.now() });
      this.core.relist();
      try {
        this.service.start();
      } catch (e) {
        this.log(`${this.id}: couldn't start (${e.code || e.name})`);
      }
    } else if (!wanted() && this.state !== "off") {
      this.linger = setTimeout(() => {
        if (wanted()) return;
        this.state = "off";
        this.service.stop();
        this.core.relist();
      }, this.ms.linger);
      this.linger.unref?.();
    }
  }

  // One thread at a time for the same session: while the one before still says goodbye, the next has to wait.
  follow(person, sid) {
    const key = `${person.id} ${sid}`;
    if (this.threads.has(key) || this.parting === key) return;
    const last = this.deafen(key);
    this.threads.set(key, new Thread(this, person, sid, key, last?.kept.ref ? last.kept : last?.before));
  }

  // A thread that has said goodbye goes on listening while its session is shared elsewhere: it can turn out only then that a message of theirs
  // didn't get to the tool. This ends that.
  deafen(key) {
    const t = this.ears.get(key);
    if (t) this.core.detach(t.conn);
    this.ears.delete(key);
    return t;
  }

  // The service: "connecting", "on", or "refused" when the bot's keys don't work any more, with a sentence for the person.
  became(state, detail = "") {
    if (this.state === "off") return;
    const back = state === "on" && this.state !== "on";
    if (state !== "on" && this.state === "on") this.lostAt = Date.now();
    if (state === "refused" && this.state !== "refused") this.log(`${this.id}: the bot's keys were refused`);
    if (state !== this.state) this.core.relist();
    Object.assign(this, { state, detail });
    if (state === "refused") this.behind = false;
    if (!back) return;
    for (const t of this.threads.values()) t.again();
    this.tidy();
  }

  // Whether what is posted now gets there soon.
  get hears() {
    return this.state === "on" || (this.state === "connecting" && Date.now() - this.lostAt < this.ms.short);
  }

  // Threads of sessions that ended while this computer couldn't say so there. If it still can't, once more after a while: another session
  // can keep the connection up for days.
  tidy(ms = this.ms.tidy) {
    this.tidying ??= this.tidyUp(ms).finally(() => { this.tidying = null; });
    return this.tidying;
  }

  async tidyUp(ms) {
    if (this.state !== "on") return; // it comes back here when it is
    let wait = 0;
    for (const { person, sid, kept } of this.store.threads) {
      const key = `${person} ${sid}`;
      if (this.threads.has(key) || this.store.data.threads[person]?.[sid] !== kept) continue; // or it's over already, by now
      const { why = this.core.vanished.has(sid) ? "the session ended" : "it ended, or was turned off", due } = this.unsaid.get(key) || {};
      this.parting = key;
      try {
        if (kept.ref) await this.closeThread(kept, why, due);
        this.bury(kept);
        this.unsaid.delete(key);
        this.store.forget(person, sid);
      } catch (e) {
        wait = Math.max(wait, ms, e.retryMs || 0);
      }
      this.parting = "";
      this.refresh(); // it may be shared again
    }
    if (wait) this.tidyIn(wait, Math.min(2 * ms, 3600e3));
    if (!this.behind) return;
    this.behind = false;
    this.refresh(); // that was all there is to be connected for, unless something is shared by now
  }

  tidyIn(wait, next) {
    clearTimeout(this.later);
    if (!this.over) this.later = setTimeout(() => this.tidy(next), wait).unref();
  }

  // A goodbye that didn't get through.
  postpone(key, unsaid, { retryMs = 0 }) {
    this.unsaid.set(key, unsaid);
    this.tidyIn(Math.max(this.ms.tidy, retryMs));
  }

  // What was removed there, or can't be changed any more, needs no goodbye. due: the changes that a limit has held up, by message. What
  // somebody decided is one of them, and has to be there in the end.
  async closeThread(kept, why, due = new Map()) {
    const lost = (e) => { if (!e.gone && !e.never) throw e; };
    const edit = (ref, card) => this.service.edit(kept.ref, ref, card).catch(lost).then(() => due.delete(ref));
    for (; kept.notes?.length; this.toSay(kept, kept.notes.slice(1))) await this.service.post(kept.ref, kept.notes[0]).then((ref) => { kept.mine?.push(ref); }, lost);
    for (const [id, ref] of Object.entries(kept.asks)) {
      await edit(ref, due.get(ref) || { kind: "done", title: "A request", what: "", how: "Remote control was turned off", good: false });
      delete kept.asks[id];
    }
    for (const [ref, card] of due) if (ref !== kept.ref) await edit(ref, card);
    if (kept.head) {
      const head = { ...kept.head, state: "Not shared any more", over: why };
      await edit(kept.ref, head);
      kept.head = head; // which has to change again if it's shared again before the rest of this is done
    }
    await this.service.status(kept.ref, "");
  }

  // What there is to say in a thread yet. It is kept until it's said, also if slash-rc is started again before that.
  toSay(kept, notes) {
    kept.notes = notes;
    try { this.store.keep(kept); } catch { this.log(`${this.id}: what is to be said in a thread couldn't be written down`); }
  }

  // chat and ask only where the module has them: most sessions are in a private chat with the bot.
  get about() {
    const { bot, where, url = "", chat, ask } = this.service.about;
    return { bot, where, url, ...(chat ? { chat } : {}), ...(ask ? { ask } : {}) };
  }

  status() {
    const text = this.state === "on" ? `Connected to ${this.app}.` : this.state === "off" ? "Not connected: nothing is shared with it right now." : this.detail || `Connecting to ${this.app}.`;
    return { configured: true, state: this.state, text, ...this.about, ...(this.hub ? { hub: this.hub } : {}) };
  }

  // The address of the company's hub that the bot belongs to, if it isn't this person's own (docs/chat-hub.md).
  get hub() {
    return this.store.account?.hub || "";
  }

  // Once every thread has said goodbye, or can't.
  async idle() {
    let timer;
    await Promise.race([Promise.allSettled([...this.threads.values()].map((t) => t.work)), new Promise((r) => { timer = setTimeout(r, this.ms.goodbye); })]);
    clearTimeout(timer);
  }

  stop() {
    this.over = true;
    clearTimeout(this.linger);
    clearTimeout(this.later);
    this.pairing?.end("replaced");
    for (const t of this.threads.values()) t.leave();
    for (const key of [...this.ears.keys()]) this.deafen(key);
    this.threads.clear();
    this.state = "off";
    this.service.stop();
  }

  // ---- pairing. The person writes to the bot, which answers with a number, and types that number on this computer.

  // command: what they typed there, which differs between tools.
  async pair(command = "/slash-rc") {
    this.pairing?.end("replaced");
    const p = (this.pairing = new ChatPairing({ minutes: this.minutes, onEnd: () => {
      if (this.pairing === p) this.pairing = null;
      this.refresh();
    } }));
    this.command = command;
    this.refresh();
    this.log(`${this.id}: waiting for somebody to pair`);
    // With a hub, what its bot is called is known once it's connected.
    const away = await this.service.reach?.().then(() => "", (e) => e.message), why = this.state === "refused" ? this.detail : away;
    if (this.service.reach && why) {
      p.end("away");
      throw Object.assign(new Error(why), { status: 503 });
    }
    return { expires: p.expires, ...this.about, hub: this.hub, open: () => this.pairing === p };
  }

  // With a company's hub (docs/chat-hub.md) the bot belongs to everybody there, so the numbers are the hub's, and it knows whose each is.
  // Somebody else can have given this person theirs, and would then steer this computer. So the name comes first, and it counts once the
  // person has said that it's them.
  async confirmAtHub(text) {
    const { pairing, service, app } = this, again = `Type ${this.command} ${this.id} pair to start again.`, { whose } = pairing;
    if (text === "no" && whose) {
      pairing.end("no");
      return { ok: false, message: `Then nothing was linked. Only type a number that ${service.about.bot} gave you yourself, in ${app}. ${again}` };
    }
    try {
      if (text !== "yes" || !whose) {
        if (!/^\d{6}$/.test(text)) return { ok: false, message: `Type the 6-digit number that ${service.about.bot} sent you in ${app}, as in ${this.command} confirm 123456. None yet? ${service.about.ask}: it answers with one.` };
        const who = known((pairing.whose = await service.link(text)));
        return { ok: false, ask: who, message: `That is ${who} in ${app}. Is that you? ${this.command} confirm yes links this computer to them: they can then ${theyCan(`${this.command} ${this.id}`)}. If it isn't you: ${this.command} confirm no` };
      }
      const { name, who } = await service.accept(whose, this.computer, this.command);
      if (pairing.over) { // while the hub answered. A phone may just have ended this chat app: then nobody is let in, here or there
        service.leave();
        if (this.store.all.length) this.left(); // the hub had put this one in the place of whoever was linked
        return { ok: false, message: `That has ended meanwhile, so nothing was linked. ${again}` };
      }
      const { id } = this.store.add(who); // whom the hub has linked, not whom this remembers
      for (const p of this.store.all) if (p.id !== id) this.core.revoke(p.id); // it belongs to one of them at a time, and what is shared there goes on for this one
      this.core.relist();
      pairing.end("paired");
      this.log(`${this.id}: this computer was linked`);
      this.refresh();
      return { ok: true, message: `Linked: ${known(who)} in ${app}. They can ${theyCan(`${this.command} ${this.id}`)}. There, this computer is called ${name}.` };
    } catch (e) {
      pairing.whose = null;
      if (e.over) pairing.end("tries");
      return { ok: false, message: `${e.message}${e.over ? ` ${again}` : ""}` };
    }
  }

  // The hub says that this computer isn't linked any more. Nothing in the chat can be changed from here now, and nothing is shared there any more.
  left() {
    this.log(`${this.id}: this computer isn't linked any more`);
    for (const t of this.threads.values()) t.kept.ref = null;
    for (const p of this.store.all) this.core.revoke(p.id, "unlinked in the chat");
    this.store.data.threads = {};
    try { this.store.save(); } catch { this.log(`${this.id}: that couldn't be written down`); } // the hub says so again after a restart
  }

  // Whether somebody who waits here has this number. With a hub nobody knows that but the hub.
  has(number) {
    return !!this.pairing?.has(number);
  }

  // The number that was typed here.
  async confirm(text) {
    if (this.service.link) return this.confirmAtHub(text);
    const { pairing, about: { bot, ask } } = this;
    if (!pairing.asked.size) return { ok: false, message: ask ? `${bot} hasn't given anybody a number in ${this.app} yet. ${ask}: it answers with one.` : `Nobody has written to ${bot} in ${this.app} yet. Send it any message: it answers with a number.` };
    if (!/^\d{6}$/.test(text)) return { ok: false, message: `Type the 6-digit number that ${bot} sent you in ${this.app}, as in ${this.command} confirm 123456.` };
    const a = pairing.take(text, (who) => this.store.add(who));
    if (!a) return { ok: false, wrong: true, message: pairing.over ? `That was the third wrong number, so nobody was let in. Type ${this.command} ${this.id} pair to start again.` : `That isn't the number in ${this.app}. Look again: ${pairing.left === 1 ? "one try is" : `${pairing.left} tries are`} left.` };
    this.log(`${this.id}: somebody was paired`);
    this.core.relist();
    this.refresh();
    this.say(a.reply, `Paired with ${this.computer}. Each session you share with ${this.command} ${this.id} gets ${this.service.threads === false ? "a message" : "a thread"} here.`);
    return { ok: true, message: `Paired: ${a.person.name} in ${this.app}. They can ${theyCan(`${this.command} ${this.id}`)}.` };
  }

  // ---- what comes from the chat app. e: { id, at, who: { id, team, name }, thread, about, reply(text) } and text or value, or asks: they
  // want a number to pair with

  // Nobody waits for more than the first try. That somebody hears the same twice does no harm; that they don't hear it does.
  say(reply, text) {
    // A module that has tried again itself says `never` in the end.
    const attempt = (again) => Promise.resolve(reply(text)).catch((e) => {
      if (again === this.ms.say) this.log(`${this.id}: couldn't answer`);
      const [ms, ...more] = again;
      if (ms && !this.over && !e.gone && !e.never) setTimeout(attempt, Math.max(ms, e.retryMs || 0), more).unref();
    });
    return attempt(this.ms.say);
  }

  // Anybody in a workspace can write to a bot. While somebody is to be paired they get a number, which does nothing until it is
  // typed on this computer. Otherwise it is one line, once an hour, that says nothing about the computer.
  stranger(e) {
    const { pairing } = this;
    if (this.service.link) return this.say(e.reply, `This computer doesn't know you any more. ${this.command} ${this.id} there links it again.`);
    if (pairing && fresh(e)) {
      const n = pairing.number(e.who, e.reply);
      if (!n) return this.say(e.reply, `Too many people have asked for a number. If this bot is yours, type ${this.command} ${this.id} pair at your computer to start again.`);
      return this.say(e.reply, `Your number is ${spaced(n)}. Type ${this.command} confirm ${n} at your computer, where you typed ${this.command} ${this.id}. It works until ${clock(pairing.expires)}. If you didn't start this, there's nothing to do.`);
    }
    const key = `${e.who.team} ${e.who.id}`;
    if (Date.now() - (this.told.get(key) || 0) < 3600e3) return undefined;
    this.told.set(key, Date.now());
    if (this.told.size > 200) this.told.delete(this.told.keys().next().value);
    return this.say(e.reply, "This bot only talks to the person it belongs to.");
  }

  mine(person) {
    return [...this.threads.values()].filter((t) => t.person.id === person.id);
  }

  // They are there and can write to the bot, whatever kept it from posting before: having blocked it for a while, say.
  wake(person) {
    for (const t of this.mine(person)) if (t.fails || t.changes.size) t.again();
  }

  // The messages of a session that isn't shared any more, for as long as this process runs: to answer who replies to one.
  bury({ ref, mine = [] }) {
    for (const r of [ref, ...mine]) this.past.add(r);
    for (const r of [...this.past].slice(0, Math.max(0, this.past.size - 1000))) this.past.delete(r);
  }

  // Which session a message is for: the thread it was written in or, where there are no threads, the message it answers. With
  // no threads and one session, there's no doubt.
  which(all, e) {
    if (this.service.threads !== false) return all.find((t) => e.thread && t.kept.ref === e.thread);
    return e.about ? all.find((t) => t.owns(e.about)) : all.length === 1 ? all[0] : undefined;
  }

  async message(e) {
    const person = this.store.person(e.who);
    if (!person) return this.stranger(e);
    if (typeof e.id !== "string" || !this.store.fresh(e.id)) return undefined;
    this.store.touch(person, e.who.place);
    this.wake(person);
    if (!fresh(e)) return this.say(e.reply, "Your computer was away when you wrote this, so it wasn't passed on. Send it again if you still want to.");
    if (e.asks) return this.say(e.reply, "You're paired already. Each session that you share here gets a thread.");
    const all = this.mine(person), t = this.which(all, e);
    if (t) return t.message(e);
    const flat = this.service.threads === false;
    if (!all.length) return this.say(e.reply, `No session is shared here right now. ${this.command} ${this.id} in a session on your computer does that.`);
    if (flat ? this.past.has(e.about) : e.thread) return this.say(e.reply, "That session isn't shared any more, so your message went nowhere.");
    if (flat && e.about) return this.say(e.reply, "What you replied to isn't from a session that is shared here, so your message went nowhere. Reply to one of a session's messages.");
    return this.say(e.reply, flat ? `More than one session is shared, so it isn't clear which one you mean. Reply to one of its messages${all.some((x) => x.asking) ? ", or to the request that this is about" : ""}.` : "Write in a session's thread, so that it's clear which one you mean.");
  }

  // A button, a form that was sent, or the chat app's own Stop.
  async press(e) {
    const person = this.store.person(e.who);
    if (!person) return undefined; // buttons are only ever shown to somebody who was paired
    if (typeof e.id !== "string" || !this.store.fresh(e.id)) return undefined;
    this.store.touch(person, e.who.place);
    this.wake(person);
    if (!fresh(e)) return this.say(e.reply, "Your computer was away when you chose this, so nothing was done. Choose again if it's still open.");
    const all = this.mine(person);
    if (e.value === "stop") return (this.which(all, e)?.halt(e)) ?? this.say(e.reply, "That session isn't shared any more.");
    const id = String(e.value || "").split(":")[0];
    const t = all.find((x) => x.asks.has(id));
    return t ? t.press(e) : this.say(e.reply, "That request isn't open here any more.");
  }
}

// One session in one person's chat.
class Thread {
  // before: what was kept of the one before, in which they may have written what is still on its way.
  constructor(chat, person, sid, key, before) {
    Object.assign(this, { chat, person, sid, key, before, kept: chat.store.thread(person.id, sid), view: new SessionView(sid), session: null, asks: new Map(), sent: new Map(), told: new Set(), doing: "", over: false, steered: false, timer: null, fails: 0, failing: 0, rest: 0, work: Promise.resolve(), passing: Promise.resolve(), unheard: 0, heard: 0, changes: new Map(), giving: new Map(), patience: 0, half: null, grew: { id: null, text: "", at: 0 } });
    this.due = chat.unsaid.get(key)?.due || new Map(); // it isn't over after all, but these changes are still to be made
    chat.unsaid.delete(key);
    this.dev = { id: person.id, name: person.name, via: chat.id, app: chat.app };
    this.conn = { id: crypto.randomBytes(9).toString("base64url"), dev: this.dev, send: (event, d) => this.on(event, d), close: () => { chat.deafen(key); this.end("this computer doesn't know you any more"); }, hears: () => this.hears };
    chat.core.attach(this.conn, { watch: { sid }, visible: false, phone: false });
  }

  get hears() {
    return this.chat.hears && (!this.fails || Date.now() - this.failing < this.chat.ms.short);
  }

  api(route, body) {
    return this.chat.core.api(this.dev, "POST", route, { sid: this.sid, epoch: this.view.epoch, ...body }, this.conn);
  }

  // Whether this message in the chat is one of this session's. See put().
  owns(ref) {
    return ref === this.kept.ref || !!this.kept.mine?.includes(ref);
  }

  // ---- what the core says

  on(event, d) {
    if (event === "gone" && d.sid === this.sid) return this.end(d.why, d);
    if (this.over) return undefined;
    if (event === "hello") this.session = d.sessions.find((s) => s.sid === this.sid) || null;
    else if (event === "session" && d.sid === this.sid) this.session = d;
    else if (event === "sync") {
      if (this.view.apply(d).gap) return this.chat.core.watch(this.conn, this.view.mark);
    } else if (event === "bye") return this.end("this computer doesn't know you any more");
    else return undefined;
    return this.soon();
  }

  // One thing at a time, in order. When the chat app has said how long to wait, news from the session doesn't shorten that.
  soon(ms = this.chat.ms.soon) {
    ms = Math.max(ms, this.rest - Date.now());
    if (this.over || (this.timer && ms >= this.wait)) return;
    clearTimeout(this.timer);
    this.wait = ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.work = this.work.then(() => this.show()).then(() => { this.fails = this.rest = 0; }, (e) => this.failed(e));
    }, ms);
    this.timer.unref?.();
  }

  // There is a new connection, or the person has just done something here: that's worth another try now.
  again(ms) {
    this.rest = 0;
    this.soon(ms);
    this.wake();
  }
  wake() {
    for (const w of [...this.changes.values(), ...this.giving.values()]) w.wake?.();
  }

  // Nothing is lost: what couldn't be posted is posted later. Decisions and messages from the person are never repeated.
  failed(e) {
    if (e.gone) this.kept.ref = null; // somebody removed the thread: start another
    const n = this.fails++;
    if (!n) {
      this.failing = Date.now();
      this.chat.log(`${this.chat.id}: couldn't post (${e.code || e.name})`);
    }
    const ms = e.retryMs || (e.gone && !n ? 0 : Math.min(this.chat.ms.retry * 2 ** n, MOST_RETRY_MS));
    this.rest = Date.now() + ms;
    this.soon(ms);
  }

  leave(listens = false) {
    this.over = true;
    clearTimeout(this.timer);
    this.wake();
    if (listens) this.chat.ears.set(this.key, this);
    else this.chat.core.detach(this.conn);
  }

  // The session isn't shared here any more. left and maybe: the messages of theirs that the conversation never showed, those that surely aren't
  // with the tool and the others. While it goes on elsewhere this can come again, with what turned out only then. That is said here as well.
  end(why, { left, maybe = [] } = {}) {
    const { chat, person, sid, key, kept, due, before } = this, again = this.over, waiting = [...this.changes], giving = again ? [] : [...this.giving.values()], unsent = again ? [] : this.unsent();
    const lost = [...left || [], ...maybe].sort((a, b) => (a.ts === b.ts ? 0 : a.ts < b.ts ? -1 : 1));
    if (again && !lost.length) return;
    this.why = why || this.why;
    if (!again) this.leave(!!left);
    else if (!chat.threads.has(key)) {
      chat.threads.set(key, this);
      chat.refresh(); // there is a reason to be connected
    }
    const work = (this.work = this.work.catch(() => {}).then(async () => {
      if (chat.parting === key) await chat.tidying; // that is about this thread, too
      const cards = lost.filter(({ id }) => !this.told.has(id)).map(({ text, state }) => {
        const sure = state === "queued" || state === "failed";
        return textCard("note", `${sure ? "Not delivered" : "May not have been delivered"}: ${quoted(text)}`, this.session, sure ? LOST : MAYBE);
      });
      const files = [...(await Promise.all(giving.map((g) => g.stop(chat.ms.last)))).flat(), ...unsent];
      if (files.length) cards.push(textCard("note", cutOff(files), this.session, `${files.length > 1 ? "Files" : "A file"} didn't get here.`));
      if (again && !cards.length) return;
      if (cards.length) {
        if (!kept.ref && before) Object.assign(kept, { ref: before.ref, head: before.head, mine: before.mine });
        chat.store.thread(person.id, sid, kept);
        chat.toSay(kept, [...kept.notes || [], ...cards]);
      }
      for (const [ref, c] of waiting) if (!(await c.work)) due.set(ref, c.card); // or an older one would come after the last word
      for (const r of this.view.recs.values()) {
        const now = this.outcome(r); // of a moment ago
        if (now) due.set(this.asks.get(r.id).ref, now);
      }
      for (let n = 0; kept.ref; n++) {
        const e = await chat.closeThread(kept, this.why, due).then(() => null, (x) => x), ms = e?.retryMs || chat.ms.retry;
        if (!e) break;
        if (n === 3 || ms > 10e3) throw e;
        await new Promise((r) => { setTimeout(r, ms).unref(); });
      }
      chat.bury(kept);
      chat.unsaid.delete(key);
      chat.store.forget(person.id, sid);
    }).catch((e) => chat.postpone(key, { why: this.why, due }, e)).finally(() => {
      if (this.work !== work) return; // there is more to be said
      chat.threads.delete(key);
      chat.refresh();
    }));
  }

  // ---- what the thread shows

  // The conversation, without what is asked and what is on its way there.
  get talk() {
    return [...this.view.recs.values()].filter((r) => r.kind !== "ask" && r.kind !== "msg" && !r.thought).sort((a, b) => a.o - b.o);
  }

  // A record, also if it's from longer ago than this thread has.
  record(id) {
    return this.view.recs.get(id) || this.chat.core.get(this.sid)?.log.get(id);
  }

  async show() {
    const { chat, kept, view, session } = this;
    if (this.over || !view.epoch || !session || chat.state !== "on") return;
    if (!this.begun) { this.begun = true; chat.service.anew?.(); }
    const all = [...view.recs.values()].sort((a, b) => a.o - b.o), { talk } = this;
    const head = sessionCard(session);
    if (!kept.ref) {
      this.half = null;
      this.doing = ""; // nothing says there yet that it works
      this.asks.clear(); // what is still open is asked again there
      this.giving.clear();
      Object.assign(kept, { ref: await chat.service.open({ id: this.person.user, team: this.person.team, ...(this.person.place ? { place: this.person.place } : {}) }, head), head, last: null, posts: {}, later: [], asks: {}, mine: [] });
      chat.store.keep(kept);
    } else if (this.changes.has(kept.ref) || !same(kept.head, head)) this.change(kept.ref, head, () => { kept.head = head; });
    for (; kept.notes?.length; chat.toSay(kept, kept.notes.slice(1))) await this.put([kept.notes[0]]);
    await this.showGrown(talk);
    await this.showTalk(talk);
    await this.showAsks(all.filter((r) => r.kind === "ask"));
    await this.showMsgs(all.filter((r) => r.kind === "msg" && r.by.id === this.person.id));
    await this.showDoing(talk);
  }

  async showDoing(talk) {
    const since = talk.findLastIndex((r) => r.kind === "user" || r.kind === "turn");
    const steps = talk.slice(since + 1).filter((r) => r.kind === "tool" || r.kind === "shown"), last = steps.at(-1);
    const doing = this.session.state !== "working" ? "" : !last || (this.chat.show === "all" && last.kind === "shown") ? "Working" : this.chat.show === "all" ? `Working: ${this.step(last)}` : `Working, ${steps.length} step${steps.length === 1 ? "" : "s"} so far`;
    if (doing === this.doing) return;
    await this.chat.service.status(this.kept.ref, doing);
    this.doing = doing;
  }

  step(r) {
    return `${r.name}${r.summary ? `: ${r.summary}` : ""}`.slice(0, 160);
  }
  did(r) {
    return `${this.step(r)}${r.state === "error" ? " (failed)" : ""}`;
  }

  // ---- files, which go beside everything else (files.mjs)

  // Whether what comes after this record waits until everything that it shows is there. Not for long, and then never again for this one.
  awaits(r) {
    const { chat, kept, giving } = this;
    if (kept.posts[r.id]?.done) return false;
    if (!giving.has(r.id)) giving.set(r.id, new Sending(this, r.id));
    const g = giving.get(r.id), left = (this.patience ||= Date.now() + chat.ms.files) - Date.now();
    if (g.late || left <= 0) g.late = true;
    else this.soon(left);
    return !g.late;
  }

  // The files that this has never come to.
  unsent() {
    const { chat: { show }, kept, giving, talk } = this, from = kept.last ? talk.findIndex((r) => r.id === kept.last) : -1;
    if (show === "alerts" || !kept.ref || kept.last === null || (kept.last && from < 0)) return [];
    return talk.slice(from + 1).filter((r) => r.kind === "shown" && !kept.posts[r.id] && !giving.has(r.id)).flatMap((r) => r.files || []);
  }

  // A long text takes several messages. When one of them has to wait, those before it are there already, and aren't sent again. notice:
  // what a locked phone may show of it, where that isn't what cards.mjs has for all of its kind.
  async post(from, text, notice) {
    const had = this.half, done = (this.half = { refs: [], sums: [], sum: digest(text) });
    for (const [i, part] of split(text, this.chat.service.limits.text).entries()) {
      const sum = digest(part);
      done.refs.push(had?.sums[i] === sum ? had.refs[i] : (await this.put([textCard(from, part, this.session, notice)])).ref);
      done.sums.push(sum);
    }
    this.half = null;
    return done;
  }

  // Posts a card, the first of these that the chat app will have. If it won't have any, however often it's tried, a line says so (`instead`): what
  // comes after it has to get through as well. Resolves to { ref, card }, without a card if it's only the line.
  async put(cards, instead = INSTEAD) {
    const { chat: { service, store }, kept } = this;
    const send = async (what) => {
      const ref = await service.post(kept.ref, what);
      this.owned([ref]);
      store.keep(kept);
      return ref;
    };
    for (const card of cards) {
      try {
        return { ref: await send(card), card };
      } catch (e) {
        if (!e.never) throw e;
        this.chat.log(`${this.chat.id}: a message was turned down (${e.code || e.name})`);
        if (e.code === "altered") break; // it was there for a moment, and not as it was sent. Less of it would ring once more, for the same
      }
    }
    return { ref: await send(textCard("note", instead, this.session)) };
  }

  // Outside of a thread, only the message that somebody replies to tells which session they mean. It is kept for every chat app: the same chat can
  // have threads on a computer and none on a phone.
  owned(refs) {
    const mine = (this.kept.mine ??= []);
    mine.push(...refs);
    mine.splice(0, mine.length - MOST_MINE);
  }

  // Changes a message that is there, to what is true by then. Chat apps limit changes more than anything else, so that happens in the
  // background, for each message by itself: nothing new ever waits behind one. then: what to note down once it is done. Resolves to
  // whether it is.
  change(ref, card, then = () => {}) {
    let c = this.changes.get(ref);
    this.due.delete(ref); // this one is newer
    if (!c) {
      this.changes.set(ref, (c = { card, then, wake: null }));
      c.work = this.changing(ref, c);
    } else if (!same(c.card, card)) Object.assign(c, { card, then });
    return c.work;
  }

  async changing(ref, c) {
    const { chat, kept } = this, thread = kept.ref;
    try {
      for (let fails = 0; ;) {
        const { card, then } = c, e = await chat.service.edit(thread, ref, card).then(() => null, (x) => x);
        if (kept.ref !== thread) return true; // there is another one by now
        if (!e || e.never) {
          if (e) chat.log(`${chat.id}: a change was turned down (${e.code || e.name})`);
          then();
          chat.store.keep(kept);
          if (c.card === card) return true;
          fails = 0;
          continue;
        }
        if (this.over) return false; // closeThread() has the last word
        if (e.gone) {
          this.failed(e);
          return true;
        }
        if (!fails) chat.log(`${chat.id}: couldn't change a message (${e.code || e.name})`);
        const ms = e.retryMs || Math.min(chat.ms.retry * 2 ** fails++, MOST_RETRY_MS);
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, ms);
          timer.unref?.();
          c.wake = () => { clearTimeout(timer); resolve(); };
        });
      }
    } finally {
      this.changes.delete(ref);
    }
  }

  // Replies that have changed since they were posted.
  async showGrown(talk) {
    const { chat: { service, store }, kept, session } = this;
    for (const r of talk) {
      const had = r.kind === "assistant" && kept.posts[r.id];
      if (!had || had.sum === digest(r.text)) continue;
      const parts = split(r.text, service.limits.text), sums = parts.map(digest);
      const right = (i) => {
        had.sums[i] = sums[i];
        if (sums.every((sum, j) => had.sums[j] === sum)) had.sum = digest(r.text);
      };
      for (const [i, part] of parts.entries()) {
        const card = textCard("tool", part, session), ref = had.refs[i];
        if (!ref) {
          had.refs[i] = (await this.put([card])).ref;
          right(i);
          store.keep(kept);
        } else if (had.sums[i] !== sums[i] || this.changes.has(ref)) this.change(ref, card, () => right(i));
      }
    }
  }

  // What came since the last time. `kept.last` is the last record that was dealt with, but for those in `kept.later`: steps that weren't over yet
  // and may turn out to have something for the person, and files that are still on their way.
  async showTalk(talk) {
    const { chat: { show, store }, kept, giving, session } = this;
    const resting = session.state !== "working", awaited = (r) => (r.kind === "tool" ? r.state === "running" : r.kind === "shown" && giving.has(r.id));
    let from = kept.last ? talk.findIndex((r) => r.id === kept.last) : -1, passed = from;
    // A new thread, or a conversation that was cleared or rewritten: not all of it, only the last answer, to go on from there. What was sent along
    // with that belongs to it.
    if (kept.last === null || (kept.last && from < 0)) {
      from = Math.max(-1, Math.min(talk.findLastIndex((r) => r.kind === "assistant"), talk.length) - 1);
      const before = talk.findLastIndex((r, i) => i <= from && r.kind !== "tool" && r.kind !== "shown"), sent = talk.findIndex((r, i) => i > before && i <= from && r.kind === "shown");
      if (sent >= 0) from = sent - 1;
    }
    const past = (r) => {
      const now = r ? talk.indexOf(r) : -1;
      if (show !== "alerts") kept.later = [...new Set([...kept.later || [], ...talk.slice(passed + 1, now + 1).filter(awaited).map((x) => x.id)])].slice(-MOST_LATER);
      passed = now;
      kept.last = r ? r.id : "";
      store.keep(kept);
    };
    for (const id of kept.later || []) {
      const r = this.record(id);
      if (r?.kind === "shown" && show !== "alerts") this.awaits(r);
      if (r && !awaited(r)) kept.later = kept.later.filter((x) => x !== id);
    }
    if (from < 0 && kept.last !== "") past(null);
    else if (talk[from] && talk[from].id !== kept.last) past(talk[from]);
    // What the tool says before it goes on working isn't its answer. It is held back until more is known.
    let held = null;
    const answer = async () => {
      const r = held;
      held = null;
      if (r && show !== "alerts" && !kept.posts[r.id]) kept.posts[r.id] = await this.post("tool", r.text);
    };
    for (const r of talk.slice(from + 1)) {
      if (r.kind === "assistant") {
        if (show === "all") await answer();
        held = r;
        continue;
      }
      if (r.kind === "tool") {
        if (show !== "all") continue;
        await answer();
        if (r.state === "running") return undefined; // it is shown once it has finished
        if (!r.pictures?.length) await this.post("step", this.did(r));
        else if (this.awaits(r)) return undefined;
      } else if (r.kind === "shown") {
        if (show === "alerts") continue;
        if (show === "all") await answer();
        if (this.awaits(r)) return undefined;
        if (show !== "all") continue; // what is held back may be the answer yet
      } else {
        await answer();
        await this.showOther(r);
      }
      past(r);
    }
    this.patience = 0;
    if (held && !resting && (show !== "all" || !this.complete(held))) return show === "all" ? this.soon(GROWN_MS) : undefined;
    await answer();
    if (talk.length && kept.last !== talk.at(-1).id && (resting || show === "all")) past(talk.at(-1));
    return undefined;
  }

  complete({ id, text }) {
    if (this.grew.id !== id || this.grew.text !== text) this.grew = { id, text, at: Date.now() };
    return Date.now() - this.grew.at >= GROWN_MS;
  }

  async showOther(r) {
    const { chat: { show }, session } = this;
    if (r.kind === "turn") {
      const words = !r.interrupted ? (show === "alerts" && !r.helpers ? [`${session.harness.who} is done.`] : [])
        : [r.helpers && "Its subagents go on.", !this.steered && `Write what ${session.harness.who} should do instead.`].filter(Boolean);
      if (words.length) await this.post("note", [r.interrupted && "Stopped.", ...words].filter(Boolean).join(" "));
      this.steered = false;
    } else if (show === "alerts") return;
    else if (r.kind === "note") await this.post("note", r.text, "slash-rc has a note for you."); // it can have a command in it, or a file's name
    else if (r.kind === "user" && !r.command && r.via !== "peer") {
      const mine = r.via === "phone" && !r.author && [...this.sent].find(([, text]) => text === r.text.trim());
      if (mine) this.sent.delete(mine[0]); // they wrote it here, so it is in the thread already
      else if (r.via === "chat") await this.post("note", `From another chat: ${quoted(r.text)}`);
      else await this.post(r.via === "phone" ? "phone" : "computer", r.author ? `${r.author}, sent on by ${this.chat.core.cloud?.account?.handle || "you"}:\n${whole(r)}` : whole(r)); // without an "@", which could call somebody else in this app
    }
  }

  async showAsks(recs) {
    const { chat: { service, store }, kept, view, session } = this, open = (r) => r.state === "open" && !this.asks.has(r.id);
    // With something else open here, only a reply says what somebody's words are about.
    const several = recs.filter(open).length > 1 || this.asking || (service.threads === false && this.chat.mine(this.person).length > 1);
    // Once its message says that it's over, that can be read.
    const over = (id) => () => {
      delete kept.asks[id];
      const a = this.asks.get(id);
      if (a) a.shut ??= Date.now();
    };
    for (const r of recs) {
      const had = this.asks.get(r.id);
      if (!had && r.state === "open") {
        const a = { rec: r, epoch: view.epoch, picked: (r.input?.questions || []).map(() => new Set()), done: false, reply: several };
        const room = service.limits.ask, why = r.ask === "question" && plainly(r, session, room); // what can't be answered from here is only pointed out
        // Some apps turn down a short text, too, if it has many lines or signs. Then there is less of it.
        const cards = why ? [] : r.ask === "question" ? [questionCard(r, session, a.picked, a.reply)] : [1, 3, 10].map((n) => askCard(r, session, room / n, a.reply)).filter((c, i, all) => !i || !isDeepStrictEqual(c, all[i - 1]));
        Object.assign(a, { card: cards[0] || null, done: !!why, why });
        this.asks.set(r.id, a); // before it is posted: a press can be quicker than the answer to that
        a.posting = this.put(why ? [textCard("note", why, session)] : cards, `${session.harness.who} needs you, for something that can't be shown here. Open slash-rc on your phone, or answer at the computer.`);
        try {
          const { ref, card } = await a.posting, shown = !why && card;
          Object.assign(a, { ref, there: Date.now(), ...(shown ? { card } : { card: null, done: true }) }); // what isn't shown can't be answered here, in words either
        } catch (e) {
          this.asks.delete(r.id);
          throw e;
        }
        if (a.card) kept.asks[r.id] = a.ref;
        else if (why) kept.elsewhere = [...(kept.elsewhere || []), a.ref].slice(-MOST_MINE);
        store.keep(kept);
      } else {
        const now = this.outcome(r);
        if (now) this.change(had.ref, now, over(r.id));
      }
    }
    // Asked before the daemon was started again, or gone meanwhile: nothing there can be answered any more.
    for (const [id, ref] of Object.entries(kept.asks)) {
      if (view.recs.has(id)) continue;
      const had = this.asks.get(id);
      if (had) had.done = true;
      if (!had?.how) this.change(ref, this.due.get(ref) || { kind: "done", title: had?.card.title || "A request", what: "", how: "Closed", good: false }, over(id));
    }
  }

  // The module has forgotten its forms.
  forgot() {
    for (const a of this.asks.values()) if (a.rec.ask === "question" && a.ref && !a.done) this.startAgain(a);
  }

  // What was chosen in this form isn't known any more. So it starts again, and until that can be seen, what they press or write is still
  // about the old one.
  startAgain(a) {
    Object.assign(a, { there: 0, again: true });
    this.change(a.ref, a.card, () => { a.there = Date.now(); });
  }

  // The card that says what became of a request, unless it says so already. Again if the computer turns out to have answered first: then
  // that counts, and not what was pressed here.
  outcome(r) {
    const had = r.kind === "ask" && this.asks.get(r.id);
    if (!(had?.card || had?.why) || r.state === "open" || had.how === r.how) return null;
    Object.assign(had, { done: true, how: r.how, by: r.by, after: r.after });
    if (had.card) return doneCard(had.card, r, this.person.id, had.said);
    const { who } = this.session.harness;
    return textCard("note", `${who} had a question that couldn't be answered here. ${doneCard({ title: "", who }, r, this.person.id).how}.`, this.session);
  }

  // Whether they can have read a request before they pressed or wrote that. Where the chat app says how long it had been there, by its
  // own clock, that is what counts.
  read(a, e) {
    const { readMs } = this.chat;
    return !readMs || (e.after === undefined ? !!a.there && e.at >= a.there + readMs : e.after >= readMs);
  }

  // Whether a request is still theirs to answer. What they have answered themselves is over for them, and what the computer says is over is, too,
  // also if the thread doesn't show that yet.
  isOpen(a) {
    return !!a.card && !a.done && !a.taken && !a.gone && this.view.recs.get(a.rec.id)?.state === "open";
  }

  get asking() {
    return [...this.asks.values()].some((a) => this.isOpen(a));
  }

  // Whether they wrote that while a request still looked open to them, though it was over: somebody else had answered it, or its time was up. One
  // that fell with its turn is another matter. The tool waits to hear what it should do instead, and that's what they wrote.
  justOver(a, e) {
    if (!a.card || a.taken || this.isOpen(a) || !this.read(a, e)) return false;
    const { how, by } = this.view.recs.get(a.rec.id) || a;
    return how !== "stopped" && by?.id !== this.person.id && e.at < (a.shut ?? Infinity) + this.chat.readMs;
  }

  // What became of a request, as a sentence of its own, if it's known.
  became(a) {
    const r = [this.view.recs.get(a.rec.id), a].find((x) => x?.how);
    return r ? ` ${doneCard(a.card, r, this.person.id).how}.` : "";
  }

  // A message of theirs that didn't get through. Only they can send it again.
  async showMsgs(recs) {
    for (const r of recs) {
      if (r.state !== "failed" && r.state !== "unknown") this.sent.set(r.id, r.text.trim()); // from before the daemon was started again, too
      else if (!this.told.has(r.id)) {
        if (r.state === "failed") await this.post("note", `Not delivered: ${quoted(r.text)}. Send it again if you still want to.`, LOST);
        else await this.post("note", `It isn't clear whether this arrived: ${quoted(r.text)}. See what ${this.session.harness.who} does before you send it again.`, "It isn't clear whether a message arrived.");
        this.told.add(r.id);
      }
    }
  }

  // ---- what the person does

  // While something is asked, what is written is about that: the answer to a question that takes one's own words, or what to do instead of what a
  // request is for. Never a yes. Somebody who writes that means the request, though, so it goes nowhere. It isn't about that if it was on its way
  // already, or if it replies to another message.
  async message(e) {
    const say = (text) => this.chat.say(e.reply, text), text = String(e.text || "").trim();
    if (!text) return say("Only text can be passed on.");
    if (/^stop[.!]?$/i.test(text)) return this.halt(e);
    if (this.isRest(e)) return this.theRest(e);
    const { app, who } = this.session?.harness || {}, wants = (a) => a.rec.ask !== "question";
    // The first message of the thread is about nothing in particular.
    const about = e.about && e.about !== this.kept.ref ? e.about : null;
    // What is asked can only be answered elsewhere, a password for one. Passed on, that would be a message, and the model would get it.
    const other = [...this.asks.values()].find((a) => a.why && a.ref && this.view.recs.get(a.rec.id)?.state === "open" && (about ? a.ref === about : this.read(a, e)));
    if (other || (about && this.kept.elsewhere?.includes(about))) {
      const qs = other?.rec.input?.questions, plain = other?.rec.cut || (qs?.length && !qs.some((q) => q.secret)); // only too long to show here
      return this.refuse(e, `What you wrote wasn't passed on.${plain ? "" : " If it was something secret, delete it here."} ${other ? other.why : "That question isn't open any more."}`);
    }
    const all = [...this.asks.values()].filter((a) => a.card && (!about || a.ref === about)), asks = all.filter((a) => this.isOpen(a));
    if (asks.some((a) => a.again && !this.read(a, { at: e.at }))) return this.refuse(e, "The form above had to start again, so what you wrote wasn't passed on. Choose once more, or send it again.");
    const over = all.filter((a) => this.justOver(a, e)), last = over.at(-1);
    if (last) return this.refuse(e, `That ${wants(last) ? "request" : "question"} isn't open here any more.${this.became(last)} ${this.nowhere}`, over);
    const open = asks.filter((a) => about || (a.ref && this.read(a, e))), one = open.length === 1 ? open[0] : null, form = one && !wants(one) ? one.card.questions : null;
    if (form?.length !== 1 || !form[0].typed) {
      const steers = !this.deaf && open.length < 2;
      if (VERDICT.test(text) && asks.some(wants)) return say(`Nothing was done: a yes or no in words doesn't count here. Use the buttons${steers ? `, or write what ${who} should do instead` : ""}.`);
      if (open.length > 1) return this.refuse(e, `${open.length} ${open.some(wants) ? "requests" : "questions"} are open, so it isn't clear which one that is about, and nothing was done. ${this.chat.service.replies ? "Reply to the one you mean, or use the buttons." : "Use the buttons first."}`);
      if (form) return this.refuse(e, form.length > 1 ? "The form is still open, so what you wrote wasn't passed on. Answer its questions first." : "The question takes only the answers that it shows, so what you wrote wasn't passed on. Use the buttons first.");
      if (one && this.deaf) return this.refuse(e, `This ${app} can't take messages from a phone, so nothing was done. Use the buttons.`);
    }
    const what = await this.pass(e, text, one);
    return what ? say(what) : undefined;
  }

  // Does with their words what they are for, one message after the other: some apps send a long text in parts. a: the request that they are about,
  // if there is one. A question takes them as its answer. Anything else is denied first, and they are passed on only if that counted: they may not
  // fit any more. Resolves to what to tell them.
  pass(e, text, a) {
    const id = digest(e.id).slice(0, 32), asked = a?.rec.ask === "question", decided = a && this.decide(a, asked ? { choices: [{ picked: [], other: text }] } : { decision: "deny" });
    const work = this.passing.then(async () => {
      const no = await decided;
      if (no) return this.refuse(e, no.code === "long" ? no.error : `${no.error} ${this.nowhere}`, a.gone ? [a] : []);
      if (asked) return undefined;
      if (!a && this.isRest(e)) return this.theRest(e);
      if (a) this.steered = !a.rec.agentOnly; // and so isn't asked for it once that has stopped
      const r = await this.api(`/api/sessions/${this.sid}/send`, { id, text });
      if (r.status !== 200) {
        this.steered = false;
        return this.refuse(e, `${a ? "Denied, but what you wrote wasn't passed on." : "Not sent."} ${r.body.error}`);
      }
      this.sent.set(id, text);
      if (this.sent.size > 20) this.sent.delete(this.sent.keys().next().value);
      if (this.session?.online === false) return `${a ? "Denied. " : ""}The session can't be reached right now. Your message waits until it can.`;
      return !a;
    });
    this.passing = work.catch(() => {});
    return work.then((what) => (what === true ? this.stillOpen() : what));
  }

  // What their words went past, which they may have meant. It can be on its way there, or on their screen already without the chat app having said
  // so. That is waited for, if not for long.
  async stillOpen() {
    const open = () => [...this.asks.values()].filter((a) => this.isOpen(a)), coming = open().filter((a) => !a.ref).map((a) => a.posting);
    if (coming.length) {
      let timer;
      await Promise.race([Promise.allSettled(coming), new Promise((r) => { timer = setTimeout(r, this.chat.ms.posted); })]);
      clearTimeout(timer);
    }
    const left = open().filter((a) => a.ref), [{ card } = {}] = left;
    return left.length > 1 ? `Passed on as a message. The ${left.length} requests are still open.` : card ? `Passed on as a message. The ${!card.questions ? "request" : card.questions.length > 1 ? "form" : "question"} is still open.` : "";
  }

  // Whether this tool takes no messages from a phone.
  get deaf() {
    return this.session?.inbox === false;
  }

  get nowhere() {
    return `What you wrote wasn't passed on.${this.deaf ? "" : " Send it again if it still fits."}`;
  }

  // Tells them why what they wrote goes nowhere. Then the rest of it goes nowhere either: whatever they wrote before they could have read this,
  // because some apps send a long text in parts. They hear that once. over: the requests that it was about, and that they know now to be over.
  async refuse(e, why, over = []) {
    this.unheard = this.heard = Infinity;
    await this.chat.say(e.reply, why);
    this.heard = Date.now();
    this.unheard = this.heard + this.chat.readMs;
    for (const a of over) a.shut ??= this.heard;
  }

  // until: when it was written at the latest, where that isn't known exactly.
  isRest({ at, until = at }) {
    return until < this.unheard;
  }

  // What stands below that word would look as if it had been passed on, though.
  theRest({ at, until = at, reply }) {
    return until <= this.heard ? undefined : this.chat.say(reply, "That wasn't passed on either.");
  }

  async halt(e) {
    this.steered = false;
    const r = await this.api(`/api/sessions/${this.sid}/interrupt`, {}), who = this.session?.harness.who || "It";
    return this.chat.say(e.reply, r.status !== 200 ? r.body.error : r.body.how === "idle" ? `${who} isn't working right now.` : `${r.body.how === "now" ? "Stopping." : `${who} stops before its next step.`}${r.body.helpers ? " Its subagents go on." : ""}`);
  }

  // value: "<request>:<what>", or "<request>:pick:<question>:<option>". A form's value is the request, with `choices` beside it.
  async press(e) {
    const [id, what, i, j] = String(e.value).split(":"), say = (text) => this.chat.say(e.reply, text);
    const a = this.asks.get(id);
    if (!a || a.done || !a.card) return say(`That request isn't open here any more.${a?.card ? this.became(a) : ""}`);
    // How far a form has come is only in the module, and this is one that it doesn't know any more: the hub was started again, say.
    if (a.rec.ask === "question" && !a.card.quick && !e.choices && what !== "leave" && this.chat.service.remembers) {
      if (a.ref) this.startAgain(a);
      return say("That form had to start again, so nothing was sent. Choose once more.");
    }
    if (!this.read(a, e)) return say("That request had only just appeared, so nothing was done. Choose again.");
    // Both can be filled in, and some apps don't let go of an option once it's chosen. Where one answer is wanted, the words count.
    if (e.choices) return this.answer(e, a, { choices: e.choices.map((c, n) => (c.other?.trim() && !a.rec.input?.questions?.[n]?.multiSelect ? { ...c, picked: [] } : c)) });
    if (what === "send") return a.picked.every((p) => p.size) ? this.answer(e, a, { choices: a.picked.map((p) => ({ picked: [...p] })) }) : say("Choose an answer to every question first.");
    if (what !== "pick") return this.answer(e, a, { decision: what });
    const q = a.rec.input?.questions?.[i], n = Number(j);
    if (!q?.options?.[n]) return undefined;
    if (a.card.quick) return this.answer(e, a, { choices: [{ picked: [n] }] });
    const had = a.picked[i].has(n);
    if (!q.multiSelect) a.picked[i].clear();
    if (had) a.picked[i].delete(n);
    else a.picked[i].add(n);
    a.card = questionCard(a.rec, this.session, a.picked, a.reply);
    return this.work.then(() => (a.done || !a.ref ? undefined : this.change(a.ref, a.card)));
  }

  async answer(e, a, body) {
    const no = await this.decide(a, body);
    return no ? this.chat.say(e.reply, no.error) : undefined;
  }

  // Resolves to why it didn't count, if so: { code, error }.
  async decide(a, body) {
    a.taken = true; // what they write next is a message again, also right after this: some apps send a long text in parts
    const r = await this.api(`/api/pending/${a.rec.id}`, { epoch: a.epoch, ...body }), { questions = [] } = a.rec.input || {};
    if (r.status !== 200) {
      a.taken = false;
      a.gone = ["resolved", "gone", "expired"].includes(r.body.code); // what became of it is heard of in a moment
      return r.body;
    }
    // Words that were meant for something else show at once, then.
    a.said = (body.choices || []).map(({ picked, other }, i) => [...picked.map((n) => questions[i]?.options?.[n]?.label), other?.trim()].filter(Boolean).join(", ")).join("; ");
    this.again(0);
    return null;
  }
}
