// What is connected, and how to end it: at each computer the phones and the chat apps, and for one session where it is open.
//
// The computer says what there is, and it alone decides what a phone may end (lib/core.mjs). Nothing here happens by itself: what ends or opens something asks
// first and goes out once, and what came of it is what the computer says next. Of one that isn't connected this shows what it said last, and nothing to tap
// that can't work.
import { $, brief, confirmIt, connection, day, dayAndTime, el, fill, icon, listed, order, reason, remedy, set, shortPath, time, toast } from "./ui.js";
import { seesWhat } from "./share.js";
import { canDo, knownOf } from "./words.js";

// The chat apps that a session can be shared with, by what follows /slash-rc. A computer names only those that are set up there.
export const CHATS = { slack: "Slack", teams: "Teams", gchat: "Google Chat", discord: "Discord", telegram: "Telegram" };

const NAME = 40; // letters of a name that stands between other words
const STALE_MS = 15e3; // for how long the list on the screen counts as what is, as nobody says when a phone comes or goes
const COMMAND = "~/.slash-rc/slash-rc";
const many = (n, one, more) => (n === 1 ? one : more.replace("%", n));
const begun = (text) => text.replace(/^./u, (l) => l.toUpperCase()); // only for the app's own words: a name stays as it is

// ---------------------------------------------------------------- in words
// known: what a computer has said, { all, phones, chats, sessions, others }, see docs/sync.md.

// The sessions that somebody gets to who comes in these ways: a phone has "home" and "cloud", a chat app its id. hidden: whether there may be more. Of what this
// phone doesn't see the computer says only how many there are, and never that one of them is open through Cloud.
const reached = (ways, { sessions, others }) => ({ some: sessions.filter((s) => s.places.some((p) => ways.includes(p))), hidden: others > 0 && ways.some((w) => w !== "cloud") });

export function reaches(ways, known) {
  const { some, hidden } = reached(ways, known), n = some.length;
  if (n > 1 && n === known.sessions.length && !known.others) return n === 2 ? "Both sessions" : `All ${n} sessions`;
  const names = some.slice(0, 2).map((s) => brief(s.title, NAME)), rest = n - names.length;
  return names.length ? listed([...names, rest && `${rest} more`].filter(Boolean)) : hidden ? "No session that this phone sees" : "No session";
}

// The second line of a guest: what is shared with them, and whether they are there right now.
export function guestLine({ sessions = [], more = 0, here }, titles = () => "") {
  const names = sessions.map((s) => brief(titles(s.sid) || "a session", NAME)), n = names.length + more;
  return `Guest, ${!n ? "nothing is shared with them" : `sees ${n > 2 || more ? `${n} sessions` : listed(names)}`}${here ? ", here now" : ""}`;
}

const nothing = (known) => !known.sessions.length && !known.others;
const nameOf = (p) => (p.me ? `${p.name}, this one` : p.name);
const lastHere = (p) => (p.here ? "here now" : p.lastSeen ? `last here ${day(p.lastSeen)}` : "never connected");
const twins = (p, all) => all.some((x) => x !== p && x.name === p.name); // then the day of pairing tells them apart

// The second line of a phone, and of a chat app. at: what the computer is called.
export function phoneLine(p, known) {
  const none = nothing(known), says = [!none && reaches(p.ways, known), (none || !p.me) && lastHere(p), twins(p, known.phones) && `paired ${day(p.created)}`].filter(Boolean).join(", ");
  return none ? begun(says) : says;
}
export function chatLine({ id, name, state, people }, known, at) {
  if (state === "refused") return `${name} turned its bot away. Type /slash-rc ${id} on ${at}.`;
  if (!people.length) return `Nobody is let in. Type /slash-rc ${id} on ${at}.`;
  return `${reaches([id], known)}${state === "connecting" ? ", connecting…" : ""}`;
}

// What a phone has opened in chat apps, which is closed there with it. all: [{ title, place }].
const openedBy = (id, { sessions }) => sessions.flatMap((s) => Object.entries(s.opened || {}).filter(([, by]) => by === id).map(([place]) => ({ title: s.title, place })));
const inApps = (all, more = "") => listed([...all.map(({ title, place }) => `${brief(title, NAME)} in ${CHATS[place] || place}`), more].filter(Boolean));
// The same once it has happened, as the computer answers: others is how many this phone didn't know.
export const closedToo = ({ closed = [], others = 0 }) => (closed.length || others ? ` What it had opened in a chat app is closed there: ${inApps(closed, others && `${closed.length ? `${others} more` : many(others, "one session", "% sessions")} that this phone doesn't see`)}.` : "");

const WAY = { home: "at home", cloud: "through slash-rc Cloud" };
const STATE = { on: "Connected", connecting: "Connecting…", off: "Off, as long as no session is open there", refused: "Its bot was turned away" };
const several = (names) => listed([...names.slice(0, 3).map((n) => brief(n, NAME)), names.length > 3 && `${names.length - 3} more`].filter(Boolean));
const dateTime = (ts) => `${new Date(ts).toLocaleDateString()}, ${time(ts)}`;

function phoneFacts(p, known) {
  const { some, hidden } = reached(p.ways, known), sessions = some.map((s) => s.title);
  return [["Connects", begun(listed(p.ways.map((w) => WAY[w])))], ["Paired on", p.created && dateTime(p.created)], ["Let in by", p.by && (p.by.name || "A phone that isn't connected any more")], ["Last here", p.here ? "Now" : p.lastSeen ? dateTime(p.lastSeen) : "Never"], ["Sessions", sessions.length ? sessions : hidden ? "None that this phone sees" : "None right now"]];
}

const lastConnected = ({ link: { saved } }) => (saved?.seen ? `Last connected ${day(saved.seen)}` : "Not connected");
const sincePaired = ({ since }) => (since ? `Paired with this phone ${day(since)}` : "");

// ---------------------------------------------------------------- on the screen

// all: [name, value], and a value can be a list, with a line for each. What has none isn't there.
export function facts(list, all) {
  const says = JSON.stringify(all);
  if (list.says === says) return;
  list.says = says;
  list.replaceChildren(...all.filter(([, v]) => v).flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, Array.isArray(v) ? v.map((x) => el("p", {}, x)) : v)]));
}

// What a tap opens: a name, what there is to say about it, how its connection stands if it has one of its own, and a chevron.
export function opener(tap) {
  const name = el("b"), says = el("span"), conn = connection();
  return Object.assign(el("button", { type: "button", "aria-haspopup": "dialog", onclick: tap }, el("span", { class: "one" }, name, " ", says), " ", conn, icon("chevron", "chev")), {
    paint(x) {
      set(name, x.name);
      set(says, x.says || "");
      says.hidden = !x.says;
      conn.hidden = !x.conn;
      if (x.conn) conn.paint(x.conn);
    },
  });
}
// A line with a button of its own at the end, or none.
function acting(tap) {
  const name = el("b"), says = el("span"), b = el("button", { class: "btn", type: "button", onclick: tap });
  return Object.assign(el("div", {}, el("span", { class: "one" }, name, " ", says), b), {
    paint(x) {
      set(name, x.name);
      set(says, x.says);
      b.hidden = !x.does;
      if (!x.does) return;
      set(b, x.does);
      b.setAttribute("aria-label", `${x.does} ${x.name}`);
      waiting(b, x.busy);
    },
  });
}
// It keeps the focus while it waits for an answer, and does nothing (see does).
function waiting(b, busy) {
  for (const a of ["aria-busy", "aria-disabled"]) busy ? b.setAttribute(a, "true") : b.removeAttribute(a);
}

// Whether what had the focus is gone. Of something that isn't on the screen any more a browser takes it only a moment later, Safari last of all.
const lost = () => document.activeElement === document.body || !document.activeElement?.getClientRects().length;
// What had the focus may be gone from a sheet. Then its title has it, and not the page behind it.
function found(sheet) {
  if (sheet.open && lost() && !$("confirm").open) sheet.querySelector("h2").focus();
}

export class Connections {
  // way: how computers are reached here, "home" or "cloud". computers(): those that this browser is paired with, as they stand in the list. The app has the
  // rest: called(c), a computer's name between other words, and titled(c), where it stands alone. state(c), its connection: { state, label }. trouble(c), why it
  // can't be reached and what can be done, { text, does, go }, or null; `above` if that is said above all of them already. said(c): it has answered what is
  // connected. phone(), what this phone is called. tool(c, sid), what a session runs in: { who, command }. settings(c) and unpair(c) are a sheet and a question
  // that are there anyway. report(name): what opens the sheet that reports somebody, or nothing where there is none.
  constructor(app) {
    Object.assign(this, { app, groups: new Map(), sheet: null, session: null, own: null });
    $("place-own").addEventListener("click", () => this.number(this.session.c));
    $("own-again").addEventListener("click", () => this.number(this.own.c));
    $("own").addEventListener("close", () => { if (!$("own").open) this.owned(); });
    $("about-end").addEventListener("click", () => this.what()?.end?.go());
    $("about-report").addEventListener("click", () => {
      const go = this.what()?.report;
      $("about").close();
      go?.();
    });
    $("about").addEventListener("close", () => { if (!$("about").open) this.sheet = null; });
    $("settings").addEventListener("close", () => { if (!$("settings").open) this.session = null; });
    setInterval(() => { for (const c of this.app.computers()) if (!$("v-connections").hidden && this.shows(c) && Date.now() - c.told > STALE_MS) this.ask(c); }, STALE_MS / 3);
  }

  // Whether something of what a computer says of its connections stands on the screen.
  shows(c) {
    return document.visibilityState === "visible" && (!$("v-connections").hidden || this.session?.c === c);
  }

  // The screen came up, or to the front.
  look() {
    for (const c of this.app.computers()) if (this.shows(c)) this.ask(c);
    this.draw();
  }

  // Something of that computer is different. ask: only it knows what, or it is connected again.
  news(c, ask = false) {
    if (!this.shows(c)) return;
    if (ask) this.ask(c);
    this.draw();
  }

  // Asks what is connected there. Of an older slash-rc this phone makes do with the names of the phones, and with what it sees itself.
  async ask(c) {
    if (!c.link.live || c.guest) return; // somebody else's computer tells a guest nothing of that
    if (c.asking) return void (c.asking.again = true);
    const asking = (c.asking = { again: false }), { round } = c, askedAt = performance.now();
    let known = null, failed = "";
    try {
      known = await c.link.request("GET", "/api/connections").catch(async (e) => {
        if (e.code !== "route") throw e;
        const { devices, me } = await c.link.request("GET", "/api/devices");
        return { old: true, phones: devices.map((d) => ({ ...d, me: d.id === me, ways: [this.app.way] })) };
      });
    } catch (e) {
      failed = reason(e);
    }
    c.asking = null;
    if (!c.link.paired) return;
    if (c.round === round) { // else that was on a connection that has ended, and on the one that is open now it is asked for anew
      if (known) Object.assign(c, { known: knownOf(known), told: Date.now(), askedAt });
      c.failed = failed;
    }
    if (asking.again) this.ask(c);
    this.draw();
    this.app.said?.(c);
  }

  // What is known of a computer, or null. A phone that may not manage, and any phone of an older computer, isn't told where a session is open: those that this
  // phone sees are all there is then, open the way that it comes in. Their titles are always the ones of now. Who was there when the computer was last heard of
  // may have left since.
  known(c) {
    const { known, sessions: now } = c;
    if (!known) return null;
    const sessions = known.all ? known.sessions.map((s) => ({ ...s, title: now.get(s.sid)?.title || s.title })) : [...now.values()].map((s) => ({ sid: s.sid, title: s.title, cwd: s.cwd, sees: true, places: [this.app.way] }));
    const phones = c.link.live ? known.phones : known.phones.map((p) => (p.here ? { ...p, here: false, lastSeen: c.told } : p));
    return { chats: [], others: 0, ...known, phones, sessions };
  }

  // What closes when this phone is unpaired there, for the question before that.
  closing(c) {
    const known = this.known(c), me = known && this.mine(c, known).id, all = known ? openedBy(me, known) : [], stay = known?.phones.filter((p) => p.by?.id === me) || [], one = stay.length === 1;
    return [all.length && `What it has opened in a chat app closes with it: ${inApps(all)}.`,
      stay.length && `${several(stay.map((p) => p.name))} ${one ? "stays" : "stay"} in, though this phone let ${one ? "it" : "them"} in. Remove ${one ? "it" : "them"} first if ${one ? "it" : "they"} should go too.`].filter(Boolean).join(" ");
  }

  // What a computer is called at the beginning of a sentence. A name stays as it is there.
  named(c) {
    return c.name || begun(this.app.called(c));
  }

  // ---- the list

  draw() {
    if (!$("v-connections").hidden) {
      const all = this.app.computers();
      for (const c of this.groups.keys()) if (!all.includes(c)) this.groups.delete(c);
      order($("machines"), all.map((c) => this.group(c)));
    }
    if (this.own) this.owning();
    if (this.sheet) this.about();
    if (this.session) this.places();
  }

  // One computer: its name, with what is wrong or still to come, and a line for each phone and chat app. At home there is only the one that this page comes
  // from, and so it is the first line there.
  group(c) {
    const home = this.app.way === "home";
    let g = this.groups.get(c);
    if (!g) {
      const id = `machine-${(this.count = (this.count || 0) + 1)}`, head = home ? el("button", { class: "link", type: "button", "aria-haspopup": "dialog", onclick: () => $("another").showModal() }, "Pair another") : opener(() => this.app.settings(c));
      const trouble = remedy(), note = el("p", { class: "note" }), list = el("ul", { role: "list" }), more = el("p", { class: "note" }), own = remedy();
      g = { root: el("section", { class: "group", "aria-labelledby": id }, home ? el("header", {}, el("h3", { id }, "On this network"), head) : el("h3", { id }, head), trouble, note, list, more, own), head, trouble, note, list, more, own };
      own.querySelector("button").setAttribute("aria-haspopup", "dialog");
      this.groups.set(c, g);
    }
    const known = this.known(c), { live } = c.link, at = this.app.called(c), conn = this.app.state(c), title = this.app.titled(c);
    g.head.paint?.({ name: title, conn });
    if (c.guest) return this.theirs(c, g);
    const bad = this.app.trouble(c) || (live && c.failed && { text: c.failed, does: "Try again", go: () => this.ask(c) });
    g.trouble.paint(bad?.above ? null : bad);
    const says = live ? (!known ? !bad && `Asking ${at} what is connected…` : known.old ? `slash-rc on ${at} is older than this app. Update it there to see everything that is connected, and to end it from here.` : nothing(known) && `Nothing is shared ${known.all ? "" : "with this phone "}right now.`)
      : known && `How it was ${dayAndTime(c.told)}, when ${at} was connected:`;
    g.note.hidden = !says;
    set(g.note, says || "");
    const machine = { key: "computer", name: title, says: sincePaired(c), conn, tap: () => this.app.settings(c) };
    if (fill(g.list, [...(home ? [machine] : []), ...this.lines(c, known)], opener)) g.head.focus();
    g.more.hidden = !known?.others;
    set(g.more, many(known?.others || 0, "One more session is shared, but not through slash-rc Cloud. This phone doesn't see it.", "% more sessions are shared, but not through slash-rc Cloud. This phone doesn't see them."));
    g.own.paint(this.could(c) ? { text: `To see and end everything that is connected to ${at}, say there that this phone is yours.`, does: this.manage(c), go: () => this.number(c) } : null);
    return g.root;
  }

  // The same for a computer of somebody who lets this phone watch.
  theirs(c, g) {
    const bad = this.app.trouble(c), n = c.sessions.size;
    g.trouble.paint(bad?.above ? null : bad);
    g.note.hidden = !c.link.live;
    set(g.note, `You're a guest there. ${n ? `You see ${many(n, "one session", "% sessions")} that ${n === 1 ? "is" : "are"} shared with you.` : "Nothing is shared with you right now."}`);
    fill(g.list, [], opener);
    g.more.hidden = true;
    g.own.paint(null);
    return g.root;
  }

  // This phone, as the computer lists it, or as far as it knows itself.
  mine(c, known) {
    return known?.phones.find((p) => p.me) || { id: "me", name: c.device?.name || this.app.phone(), me: true };
  }

  lines(c, known) {
    const open = (key) => () => this.open(c, key);
    if (!known) return c.link.live ? [] : [{ key: "me", name: nameOf(this.mine(c)), says: lastConnected(c), tap: open("me") }];
    const phones = [...known.phones].sort((a, b) => !!b.me - !!a.me);
    return [
      ...phones.map((p) => ({ key: p.me ? "me" : p.id, name: nameOf(p), says: phoneLine(p, known), tap: open(p.me ? "me" : p.id) })),
      ...known.chats.map((a) => ({ key: `chat-${a.id}`, name: a.name, says: chatLine(a, known, this.app.called(c)), tap: open(`chat-${a.id}`) })),
      ...(known.guests || []).map((a) => ({ key: `guest-${a.id}`, name: a.user, says: guestLine(a, (sid) => c.sessions.get(sid)?.title), tap: open(`guest-${a.id}`) })),
    ];
  }

  // ---- "Manage … from this phone"

  // Whether there is more to see there. The computer tells this phone, which reaches it through Cloud, of no more than the phone's own sessions, because nobody has said
  // that the phone is theirs.
  could(c) {
    return this.app.way === "cloud" && c.link.live && !!c.known && !c.known.old && !c.known.all;
  }
  manage(c) {
    return `Manage ${brief(this.app.called(c), NAME)} from this phone`;
  }

  // Has that computer make a number for this phone, and shows what to type there. The number stands in this sheet and nowhere else on the phone. Whether it was
  // typed is what the computer says next of what is connected.
  async number(c) {
    const own = (this.own = { c, number: "", at: 0, error: "" });
    this.owning();
    if (!$("own").open) $("own").showModal();
    try {
      const { number = "" } = await c.decisive("POST", "/api/own", {});
      Object.assign(own, { number, at: performance.now() });
    } catch (e) {
      own.error = reason(e);
    }
    this.ask(c);
    if (this.own === own) this.owning();
  }

  // over: what the computer was asked after it had made the number doesn't have it any more. It was typed wrong three times, or its time is up.
  owning() {
    const { c, number, at, error } = this.own, { known } = c, name = brief(this.app.called(c), NAME), there = this.app.computers().includes(c);
    if (!there || known?.all) {
      this.owned();
      $("own").close();
      if (there) this.said($(this.session ? "place-said" : "about-said"), `This phone manages ${name} now`, "Everything that is connected to it shows here.");
      return this.refocus(c);
    }
    const over = !!number && c.askedAt > at && !known?.waits, good = !!number && !over;
    set($("own-h"), this.manage(c));
    set($("own-gives"), `Do this only with a phone of your own: it can then ${canDo(name)}.`);
    set($("own-where"), `Type this in a session on ${name}:`);
    const says = error || (over ? "That number isn't good any more." : !number ? `Asking ${name} for a number…` : c.link.live ? `Waiting for ${name}… The number works once, for 10 minutes.` : `${this.named(c)} isn't connected right now. The number counts all the same once it is typed there.`);
    this.says(good ? number : "", says);
    $("own-said").className = error ? "error" : "muted";
    $("own-again").hidden = !error && !over;
    set($("own-again"), over ? "Get a new number" : "Try again");
    found($("own"));
  }

  // The sheet is over, and the number goes from the page with it.
  owned() {
    this.own = null;
    this.says("", "");
  }

  // The number, where it is to be typed, and what there is to say about it. A screen reader hears it digit by digit.
  says(number, text) {
    $("own-number").hidden = !number;
    for (const n of document.querySelectorAll("[data-own]")) set(n, number);
    const line = $("own-said"), aloud = number && `The number is ${[...number].join(" ")}. `;
    if (line.textContent !== aloud + text) line.replaceChildren(el("span", { class: "sr" }, aloud), text);
  }

  // ---- the sheet of a phone or a chat app

  open(c, key) {
    this.sheet = { c, key };
    this.said($("about-said"));
    this.about();
    if (this.sheet) $("about").showModal();
  }

  // What the sheet is about: { title, facts, sessions, note, end }, or null if there is no such thing any more.
  what() {
    const { c, key } = this.sheet || {};
    if (!c) return null;
    const known = this.known(c), at = this.app.called(c), able = known?.all && c.link.live, away = `${this.named(c)} isn't connected, so nothing can be changed there right now.`;
    if (key === "me") {
      const p = this.mine(c, known), { since } = c.link.saved || {};
      return {
        title: nameOf(p), facts: [["Computer", this.app.titled(c)], ...(known ? phoneFacts(p, known) : [["Paired on", since && dateTime(since)], ["Connection", lastConnected(c)]])],
        end: { text: "Unpair this phone", go: () => this.app.unpair(c) },
      };
    }
    const guest = known?.guests?.find((a) => `guest-${a.id}` === key);
    if (guest) return this.guest(c, guest, able, away);
    const app = known?.chats.find((a) => `chat-${a.id}` === key), phone = known?.phones.find((p) => p.id === key);
    if (phone) {
      return {
        title: phone.name, facts: [["Computer", this.app.titled(c)], ...phoneFacts(phone, known)],
        note: able ? phone.own && phone.ways.includes("cloud") && `It can see, open and end everything that is connected to ${at}, as this phone can.` : known.all ? away : ["To remove it, type this in a terminal on the computer: ", el("code", {}, `${COMMAND} unpair ${phone.id}`)],
        end: able && { text: `Remove ${brief(phone.name, NAME)} from ${brief(at, NAME)}`, busy: c.busy.has(phone.id), go: () => this.remove(c, phone, known) },
      };
    }
    if (!app) return null;
    const { some, hidden } = reached([app.id], known), { people } = app;
    return {
      title: app.name,
      facts: [["Computer", this.app.titled(c)], ["Connection", STATE[app.state] || app.state], ["Let in", people.length ? people.map((p) => (p.lastSeen ? `${p.name}, ${lastHere(p)}` : p.name)) : "Nobody"], ["Who can read it", app.readers], ["Sessions", !some.length && (hidden ? "None that this phone sees" : "None right now")]],
      sessions: some.map((s) => ({ key: s.sid, name: s.title, says: s.sees ? shortPath(s.cwd, NAME) : "Not open on this phone", does: able && "Disconnect", busy: c.busy.has(`${s.sid} ${app.id}`), tap: () => this.leave(c, s, app) })),
      note: !c.link.live ? away : app.state === "refused" || !people.length ? `To use it again, type /slash-rc ${app.id} on ${at}. It says what to do.` : "",
      end: able && people.length > 0 && { text: `Disconnect ${app.name} from ${brief(at, NAME)}`, busy: c.busy.has(app.id), go: () => this.close(c, app, some, hidden) },
    };
  }

  // Somebody who may watch: what is shared with them, and the ways to end that.
  guest(c, { id, user, created, lastSeen, here, sessions, more }, able, away) {
    const at = this.app.called(c), who = brief(user, NAME);
    return {
      title: user, facts: [["Computer", this.app.titled(c)], ["Let in as a guest", created && dateTime(created)], ["Last here", here ? "Now" : lastSeen ? dateTime(lastSeen) : "Never"], ["Sees", !sessions.length && !more && "Nothing right now"]],
      listed: `Shared with ${who}`,
      sessions: sessions.map((s) => ({ key: s.sid, name: c.sessions.get(s.sid)?.title || "A session", says: seesWhat(s), does: able && "Stop", busy: c.busy.has(`${s.sid} ${id}`), tap: () => this.unshare(c, s.sid, id, who) })),
      note: !able ? away : [more > 0 && many(more, "One more is shared that this phone doesn't see.", "% more are shared that this phone doesn't see."), "Guests can watch what you share with them, and make suggestions."].filter(Boolean).join(" "),
      report: this.app.report(user), who,
      end: able && { text: `Remove ${who} from ${brief(at, NAME)}`, busy: c.busy.has(id), go: () => this.dismiss(c, id, who) },
    };
  }
  unshare(c, sid, id, who) {
    const what = brief(c.sessions.get(sid)?.title || "a session", NAME);
    return this.does(c, `${sid} ${id}`, {
      title: `Stop sharing ${what} with ${who}?`, ok: "Stop", request: ["POST", `/api/sessions/${sid}/guests`, { guest: id, on: false }], text: `${who} doesn't see it any more. The session goes on.`,
      done: () => ["Stopped", `${who} can't watch ${what} any more.`], undone: `${who} can't watch it any more. They could again after a restart of slash-rc.`, failed: "Couldn't stop sharing it",
    });
  }
  dismiss(c, id, who) {
    const at = brief(this.app.called(c), NAME);
    return this.does(c, id, {
      title: `Remove ${who} from ${at}?`, ok: "Remove", request: ["DELETE", `/api/guests/${id}`, {}], gone: true, text: "They're out at once, on all their phones, and see nothing there any more. To come back they need a new number.",
      done: () => ["Removed", `${who} sees nothing on ${at} any more.`], undone: `${who} is removed. They would be back after a restart of slash-rc.`, failed: `Couldn't remove ${who}`,
    });
  }

  // Draws it, or closes it if what it was about has gone.
  about() {
    const x = this.what(), { c } = this.sheet;
    if (!x) {
      this.sheet = null;
      $("about").close();
      return this.refocus(c);
    }
    set($("about-h"), x.title);
    facts($("about-facts"), x.facts);
    $("about-sessions").hidden = !x.sessions?.length;
    set($("about-sessions-h"), x.listed || "Sessions there");
    fill($("about-list"), x.sessions || [], acting);
    const parts = [x.note].flat().filter(Boolean), says = parts.map((n) => n.textContent ?? n).join(""), note = $("about-note"), b = $("about-end");
    note.hidden = !says;
    if (note.textContent !== says) note.replaceChildren(...parts);
    $("about-report").hidden = !x.report;
    if (x.report) set($("about-report"), `Report ${x.who}`);
    b.hidden = !x.end;
    if (x.end) {
      set(b, x.end.text);
      waiting(b, x.end.busy);
    }
    found($("about"));
  }

  // The line that had the focus is gone, and so is the sheet that it opened: the computer's heading has it then, and not the page.
  refocus(c) {
    if (lost() && !document.querySelector("dialog[open]")) this.groups.get(c)?.head.focus();
  }

  // ---- where one session is open, in its own sheet

  // Opens with that sheet, and goes with it.
  follow(c, sid) {
    this.session = { c, sid };
    this.said($("place-said"));
    this.ask(c);
    this.places();
  }

  places() {
    const { c, sid } = this.session, known = this.known(c), at = this.app.called(c), s = known?.sessions.find((x) => x.sid === sid), able = known?.all && c.link.live, { command } = this.app.tool(c, sid);
    const all = [], add = (key, name, says, does, tap) => all.push({ key, name, says, does: able && does, busy: c.busy.has(`${sid} ${key}`), tap });
    if (s && known.all) {
      const there = known.phones.filter((p) => p.ways.some((w) => s.places.includes(w))).sort((a, b) => !!b.me - !!a.me);
      add("phones", "Your phones", there.length ? several(there.map((p) => (p.me ? "This phone" : p.name))) : "Not open there", there.length > 0 && "Disconnect", () => this.leave(c, s, null));
      for (const a of known.chats) {
        const on = s.places.includes(a.id), can = a.state !== "refused" && a.people.length > 0, by = known.phones.find((p) => p.id === s.opened?.[a.id]);
        const thread = () => [`${many(a.people.length, "A thread", "Threads")} for ${several(a.people.map((p) => p.name))}`, by && `opened from ${by.me ? "this phone" : brief(by.name, NAME)}`, a.state === "connecting" && "connecting…"].filter(Boolean).join(", ");
        const says = !can ? chatLine(a, known, at).replace("/slash-rc", () => command) : on ? thread() : `Set up on ${at}`;
        add(a.id, a.name, says, on ? "Disconnect" : can && !s.over && "Connect", () => (on ? this.leave(c, s, a) : this.join(c, s, a)));
      }
      const [first, ...rest] = Object.keys(CHATS).filter((id) => !known.chats.some((a) => a.id === id));
      if (first && !s.over) add("rest", known.chats.length ? "Other chat apps" : "Chat apps", `Not set up yet. Type ${command} ${first} on ${at}${rest.length ? `, or ${listed(rest, "or")} in its place` : ""}.`);
    }
    fill($("place-list"), all, acting);
    $("place-list").hidden = !all.length;
    const says = !c.link.live ? `${this.named(c)} isn't connected, so ${all.length ? "nothing can be changed there" : "it can't say where this session is open"} right now.`
      : known?.old ? `slash-rc on ${at} is older than this app. Update it there to see where this session is open.` : all.length ? "" : c.failed || (known && !known.all ? `${this.named(c)} doesn't tell this phone where else this session is open.` : `Asking ${at} where it is open…`);
    $("place-note").hidden = !says;
    set($("place-note"), says);
    $("place-own").hidden = !this.could(c);
    set($("place-own"), this.manage(c));
    this.stops(c);
    found($("settings"));
  }

  // What the button at the end of that sheet does.
  stops(c) {
    set($("turn-off"), `Stop sharing it ${this.everywhere(c) ? "everywhere" : WAY[this.app.way]}`);
  }

  // Whether "Stop sharing" from this phone ends a session everywhere. An older slash-rc does that for any phone, and since then it takes one that may manage: from
  // another it ends only the way that this app comes in. At home the app is as old as the computer's slash-rc, and never may.
  everywhere(c) {
    return !!(c.known?.all || c.known?.old);
  }

  // ---- ending something, and opening a session in a chat app

  // What came of it, where it was done. What went wrong stands there until something else is done. That it worked is to be seen, so it is only said to a
  // screen reader. If the sheet has closed meanwhile, a notice says either.
  said(line, title = "", text = "", error = false) {
    if (title && !line.closest("dialog").open) return toast(title, text, { error });
    line.className = error ? "error" : "sr";
    line.replaceChildren(...(title ? [el("b", {}, title), ` ${text}`] : []));
  }

  // Asks first, then does it once, on the connection that is open now (decisive), and says what came of it. grave: whether it ends something. gone: the sheet
  // is about what ends here. request: one, or several that go one after the other. done(r): what to say then, r being the computer's answer. undone: what a restart
  // would bring back if a full disk kept it from being written down. Gives r.
  async does(c, key, { title, text, ok, grave = true, request, gone = false, done, undone, failed }) {
    if (c.busy.has(key) || !(await confirmIt(title, text, ok, grave))) return;
    const line = $(this.session ? "place-said" : "about-said");
    let r = null;
    this.said(line);
    c.busy.add(key);
    this.draw();
    try {
      for (const one of Array.isArray(request[0]) ? request : [request]) {
        const said = await c.decisive(...one);
        r = !r ? said : { unwritten: r.unwritten || said.unwritten, closed: [...r.closed, ...said.closed], others: r.others + said.others, letIn: [...(r.letIn || []), ...(said.letIn || [])] };
      }
      if (gone) $("about").close();
      if (r.unwritten) this.said(line, "Your computer couldn't write that down", `${undone} Is the disk full?`, true);
      else if (done) this.said(line, ...done(r));
    } catch (e) {
      this.said(line, failed, e.unsure ? `${reason(e)} Once this phone is connected again, it shows here what is.` : reason(e), true);
    }
    c.busy.delete(key);
    this.ask(c);
    this.draw();
    this.refocus(c);
    return r;
  }

  async remove(c, p, known) {
    const who = brief(p.name, NAME), at = brief(this.app.called(c), NAME), opened = openedBy(p.id, known);
    const r = await this.does(c, p.id, {
      title: `Remove ${who} from ${at}?`, ok: "Remove", request: ["DELETE", `/api/devices/${p.id}`, {}], gone: true,
      text: [twins(p, known.phones) && `This is the one that was paired ${day(p.created)}, ${lastHere(p)}.`, "It won't see or control any session there until it is paired again with a new code.", opened.length && `What it has opened in a chat app closes with it: ${inApps(opened)}.`].filter(Boolean).join(" "),
      done: (r) => ["Removed", `${who} can't see or control anything on ${at} any more.${closedToo(r)}`], undone: `${who} is removed. It would be back after a restart of slash-rc.`, failed: `Couldn't remove ${who}`,
    });
    if (r?.letIn?.length) await this.removeToo(c, who, r.letIn, known);
  }

  // The phones that one has let in stay when it is removed. Whoever has lost that one wants to be asked about them, as somebody else may have let them in.
  async removeToo(c, by, phones, known) {
    const at = brief(this.app.called(c), NAME), names = several(phones.map((p) => p.name)), one = phones.length === 1, [it, is] = one ? ["it", "It's"] : ["them", "They're"];
    const since = ({ id, name }) => { const p = known.phones.find((x) => x.id === id); return `${brief(name, NAME)}${p ? ` ${dayAndTime(p.created)}` : ""}`; };
    const r = await this.does(c, phones[0].id, {
      title: one ? `Remove ${names} too?` : `Remove ${phones.length} more phones?`, ok: "Remove", request: phones.map((p) => ["DELETE", `/api/devices/${p.id}`, {}]), gone: true,
      text: `${by} let in ${listed(phones.map(since))}. ${is} still in. If you removed ${by} because you've lost it, remove ${it} as well.`,
      done: (r) => ["Removed", `${names} can't see or control anything on ${at} any more.${closedToo(r)}`], undone: `${names}: removed. ${one ? "It" : "They"} would be back after a restart of slash-rc.`, failed: `Couldn't remove ${names}`,
    });
    if (r?.letIn?.length) await this.removeToo(c, names, r.letIn, known);
  }

  // app: the chat app, or null for the phones.
  leave(c, { sid, title, places }, app) {
    const what = brief(title, NAME), { who, command } = this.app.tool(c, sid), at = this.app.called(c);
    const known = this.known(c), onPhones = (s) => s.places.some((p) => p === "home" || p === "cloud"), last = !known.others && !known.sessions.some((s) => s.sid !== sid && onPhones(s));
    const stays = [app && onPhones({ places }) && "on your phones", ...known.chats.filter((a) => a.id !== app?.id && places.includes(a.id)).map((a) => `in ${a.name}`)].filter(Boolean);
    const back = last ? `Nothing else there is open on your phones, so they can't reach ${at} again until you type ${command} cloud there.` : `To have it on your phones again, type ${command} cloud there.`;
    return this.does(c, `${sid} ${app ? app.id : "phones"}`, {
      title: `Disconnect ${what} from ${app ? app.name : "your phones"}?`, ok: "Disconnect", request: ["POST", `/api/sessions/${sid}/places`, { place: app ? app.id : "phones", on: false }],
      text: [stays.length ? `It stays open ${listed(stays)}.` : "It isn't open anywhere else, so this ends sharing it.", `${who} keeps working on ${at}.`, !app && back].filter(Boolean).join(" "),
      done: app && (() => ["Disconnected", `${what} isn't open in ${app.name} any more.`]), undone: "It's disconnected. It would be open there again after a restart of slash-rc.", failed: "Couldn't disconnect it",
    });
  }

  join(c, { sid, title }, app) {
    const what = brief(title, NAME);
    return this.does(c, `${sid} ${app.id}`, {
      title: `Connect ${what} to ${app.name}?`, ok: "Connect", grave: false, request: ["POST", `/api/sessions/${sid}/places`, { place: app.id, on: true }],
      text: `${several(app.people.map((p) => p.name))} will see its title, the last answer and everything from now on there, and can answer. What is posted stays there, and can be read by ${app.readers}. It closes there when you disconnect it, or unpair this phone.`,
      done: () => ["Connected", `${what} is open in ${app.name} now.`], undone: "It's connected. It wouldn't be any more after a restart of slash-rc.", failed: "Couldn't connect it",
    });
  }

  // hidden: whether there may be sessions that this phone doesn't see.
  close(c, { id, name }, some, hidden) {
    const at = this.app.called(c), n = some.length, what = n === 1 ? brief(some[0].title, NAME) : `The ${n} sessions there`;
    const ends = n ? `${what} won't be open in ${name} any more${hidden ? ", and neither will any that this phone doesn't see" : ""}.` : hidden ? `If one is open there that this phone doesn't see, it won't be any more.` : "";
    return this.does(c, id, {
      title: `Disconnect ${name} from ${brief(at, NAME)}?`, ok: "Disconnect", request: ["POST", `/api/chats/${id}`, { on: false }],
      text: [ends && `${ends} Nothing stops on ${at}.`, `Nobody can use slash-rc from ${name} until somebody types /slash-rc ${id} on ${at}.`].filter(Boolean).join(" "),
      done: () => ["Disconnected", `Nobody gets to ${at} from ${name} any more.`], undone: `${name} is disconnected. It would be back after a restart of slash-rc.`, failed: `Couldn't disconnect ${name}`,
    });
  }
}
