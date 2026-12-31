// Letting somebody else watch a session, and what they suggest there: on the phone of whoever shares it, and on the other one's.
//
// The computer decides who sees what (lib/guests.mjs), and nothing that a guest writes gets to a session before somebody has tapped that here. What a guest wrote is
// shown as it is: no links, no Markdown, and a sign for each character that can't be seen.
import { exact } from "./ask.js";
import { randomId } from "./encode.js";
import { announce, brief, day, el, fill, icon, listed, reason, set, sheet, time, toast } from "./ui.js";
import { person } from "./words.js";

const ARM_MS = 500; // a card that has just appeared, or says or does something else now, takes no taps that were meant for what was there before
const LONGEST = 2000; // characters of a suggestion
export const OPEN = new Set(["sending", "open"]);

// Since when somebody sees it: "Sees everything", "Sees what comes since 9:41 AM".
export const seesWhat = ({ all, since }) => (all ? "Sees everything" : `Sees what comes since ${day(since) === "today" ? time(since) : `${day(since).replace(/^on /, "")}, ${time(since)}`}`);
export const watching = (s) => (s?.guests || []).filter((g) => g.here).map((g) => g.user);
export function watchedBy(names) {
  const some = names.length > 2 ? [names[0], `${names.length - 1} others`] : names;
  return some.length ? `${listed(some)} ${names.length > 1 ? "are" : "is"} watching` : "";
}

// ---------------------------------------------------------------- the sheet

export class Share {
  // at(): the session on the screen, { c, sid, s, view }, or null. people(): whom the person is connected with, as far as this phone knows (people.js), or null without an
  // account service. ask(c): asks the computer who is let in there. name(c, sid): the sheet that gives a session a name. drawn(): something of this has changed.
  constructor(app) {
    Object.assign(this, { app, on: null, busy: new Map(), listed: "" });
    const all = (this.all = el("input", { type: "checkbox", role: "switch", id: "share-all", "aria-describedby": "share-what" }));
    this.what = el("small", { id: "share-what" });
    this.name = el("div", { class: "why flat" }, el("p"), el("button", { class: "btn", type: "button", onclick: () => this.app.name(this.on.c, this.on.sid) }, "Give it a name"));
    this.list = el("ul", { class: "places", role: "list" });
    this.none = el("p", { class: "muted" });
    this.more = el("div", { class: "further" });
    this.sheet = sheet("share-it", el("p", { class: "muted" }, "They can watch and make suggestions. Nothing they suggest is sent until you say so."),
      el("label", { class: "switch", for: "share-all" }, el("span", {}, el("b", {}, "Include everything so far"), this.what), all), this.name, this.list, this.none, this.more);
    this.sheet.head("Share this session");
    all.addEventListener("change", () => this.draw());
    this.sheet.dialog.addEventListener("close", () => { if (!this.sheet.dialog.open) this.on = null; });
  }

  // Whether the session on the screen can be shared from here at all.
  can({ c, s } = {}) {
    return !!c?.shares && !!s && !s.over;
  }

  open() {
    const at = this.app.at();
    if (!at || !this.can(at)) return;
    this.on = { c: at.c, sid: at.sid };
    this.all.checked = false;
    this.sheet.said();
    this.app.ask(at.c);
    this.app.people()?.load();
    this.draw();
    this.sheet.open();
  }

  // One line for each person: those that the computer lets in, and those that could be.
  rows(c, s) {
    const now = new Map((s.guests || []).map((g) => [g.id, g])), here = new Map([...(c.known?.guests || []), ...now.values()].map((g) => [g.id, { id: g.id, user: g.user, let: true }]));
    for (const p of this.app.people()?.connected || []) if (!here.has(p.id)) here.set(p.id, { id: p.id, user: p.name, let: false });
    return [...here.values()].sort((a, b) => a.user.localeCompare(b.user)).map((p) => {
      const g = now.get(p.id), wait = this.busy.get(p.id), live = c.link.live;
      const says = wait || (!p.let ? "Not let in on this computer yet" : g ? `${g.here ? "Watching now. " : ""}${seesWhat(g)}` : "");
      return { key: p.id, name: p.user, says, does: g ? "Stop" : p.let ? "Share" : "Let in", label: g ? `Stop sharing with ${p.user}` : p.let ? `Share with ${p.user}` : `Let ${p.user} in`, main: !g, off: !live, busy: !!wait, tap: () => (g ? this.stop(p) : p.let ? this.share(p) : this.letIn(p)) };
    });
  }

  draw() {
    if (!this.on) return;
    const at = this.app.at(), { c, sid } = this.on, s = c.sessions.get(sid), people = this.app.people();
    if (!s || at?.sid !== sid || !this.can({ c, s })) return this.sheet.dialog.close();
    set(this.what, this.all.checked ? "On: they see the conversation from its beginning." : "Off: they see only what comes next.");
    this.name.hidden = !!s.name || this.all.checked;
    set(this.name.firstChild, `They see this session as “${s.harness?.app || "Claude Code"} session”.`);
    const rows = this.rows(c, s);
    if (fill(this.list, rows, line)) this.sheet.dialog.querySelector("h2").focus();
    this.list.hidden = !rows.length;
    const says = !c.link.live ? "This phone isn't connected to your computer, so nothing can be changed right now." : rows.length ? "" : people?.loading || !c.known ? "Asking whom you can share it with…" : "Nobody to share with yet.";
    this.none.hidden = !says;
    set(this.none, says);
    this.next(people);
  }

  // What comes below the people: somebody new, or what is missing for that.
  next(people) {
    const is = !people ? "" : !people.signedIn ? "in" : people.known && !people.handle ? "name" : people.failed || "add";
    if (this.listed === is) return;
    this.listed = is;
    const go = (where) => () => { const from = this.on; this.sheet.dialog.close(); people.go(where, from); };
    this.more.replaceChildren(...{
      "": () => [], in: () => [el("p", { class: "muted" }, "To share it with somebody new, sign in to slash-rc Cloud."), el("button", { class: "btn", type: "button", onclick: go("") }, "Sign in")],
      name: () => [el("p", { class: "muted" }, "To share a session with somebody new, you need a user name."), el("button", { class: "btn", type: "button", onclick: go("name") }, "Pick a user name")],
      add: () => [el("button", { class: "link", type: "button", onclick: go("") }, "Add someone by user name")],
    }[is]?.() || [el("p", { class: "muted" }, is), el("button", { class: "btn", type: "button", onclick: () => { people.load(); this.draw(); } }, "Try again")]);
  }

  letIn(p) {
    const from = this.on;
    this.sheet.dialog.close();
    this.app.people().go(`in/${p.user}`, from);
  }

  share(p) {
    const all = this.all.checked;
    return this.does(p, "Sharing…", { on: true, all }, () => `${p.user} can watch now.`, "It ends when slash-rc restarts there: that couldn't be written down.");
  }
  stop(p) {
    return this.does(p, "Stopping…", { on: false }, () => `${p.user} can't watch any more.`, "That couldn't be written down on your computer, so it may be shared again after a restart.");
  }

  // Once, on the connection that is open now. The computer may ask the account service first, which takes a few seconds.
  async does(p, says, body, done, undone) {
    const { c, sid } = this.on;
    if (this.busy.has(p.id)) return;
    this.busy.set(p.id, says);
    this.sheet.said();
    this.draw();
    let words = "", bad = false;
    try {
      const r = await c.decisive("POST", `/api/sessions/${sid}/guests`, { guest: p.id, ...body }), s = c.sessions.get(sid);
      // The summary that says so is behind this answer, or already here.
      if (s) c.sessions.set(sid, { ...s, guests: [...(s.guests || []).filter((g) => g.id !== p.id), ...(body.on ? [{ id: p.id, user: p.user, here: false, ...s.guests?.find((g) => g.id === p.id), all: r.all, since: r.since }] : [])] });
      words = r.unwritten ? undone : done();
      bad = !!r.unwritten;
    } catch (e) {
      words = `${body.on ? "It isn't shared." : "It's still shared."} ${reason(e)}`;
      if (e.unsure) words = `${reason(e)} Once this phone is connected again, it shows here what is.`;
      bad = true;
    }
    this.busy.delete(p.id);
    this.app.ask(c);
    if (this.on?.sid === sid) this.sheet.said(words, bad);
    else toast(bad ? "Couldn't change that" : words, bad ? words : "", { error: bad });
    this.app.drawn();
  }
}

// A person in that list.
function line(tap) {
  const name = el("b"), says = el("span"), b = el("button", { class: "btn", type: "button", onclick: () => { if (b.getAttribute("aria-disabled") !== "true") tap(); } });
  return Object.assign(el("div", {}, el("span", { class: "one" }, name, " ", says), b), {
    paint(x) {
      set(name, x.name);
      set(says, x.says);
      says.hidden = !x.says;
      set(b, x.does);
      b.classList.toggle("primary", x.main && x.does === "Share");
      b.setAttribute("aria-label", x.label);
      x.busy ? b.setAttribute("aria-busy", "true") : b.removeAttribute("aria-busy");
      x.busy || x.off ? b.setAttribute("aria-disabled", "true") : b.removeAttribute("aria-disabled");
    },
  });
}

// ---------------------------------------------------------------- what guests suggest

export class Suggested {
  // at() and drawn() as above. command(at, text): the command of the session that these words are, or null. gives(c, sid, name): it was accepted, and runs as an order of this phone. who(): what the tool there is called.
  constructor(root, app) {
    Object.assign(this, { root, app, now: "", as: new Map(), had: new Set(), busy: "", since: 0 });
  }

  hello(c, d) {
    c.shares = Array.isArray(d.suggestions);
    c.suggestions = new Map((d.suggestions || []).map((x) => [x.sid, x.list.map(person)]));
    for (const x of d.suggestions || []) for (const y of x.list) this.had.add(y.id);
  }

  // The whole list of one session. Gives the one that is new, if any is.
  heard(c, { sid, list: said }) {
    const { had } = this, list = said.map(person); // one whose command wasn't carried out is open again, and not new
    list.length ? c.suggestions.set(sid, list) : c.suggestions.delete(sid);
    const next = list.findLast((x) => !had.has(x.id)) || null;
    for (const x of list) had.add(x.id);
    return next;
  }

  // The one that has waited longest. first: a request is open, and comes before it.
  draw(first = false) {
    const at = this.app.at(), list = at?.s ? at.c.suggestions.get(at.sid) || [] : [], [x] = list, key = x ? JSON.stringify([x.id, first, list.length, this.as.get(x.id), this.busy, at.c.link.live, this.app.command(at, x.text)]) : "";
    if (this.now === key) return;
    const order = x && this.app.command(at, x.text), is = x && JSON.stringify([x.id, first, x.user, x.marked || x.text, order && [order.name, order.warn, order.asking]]), anew = is !== this.is;
    const other = x?.id !== this.id || first !== this.first, inside = this.root.contains(document.activeElement), on = inside && document.activeElement.dataset.on;
    Object.assign(this, { now: key, is, id: x?.id, first });
    if (anew) this.since = performance.now();
    this.root.hidden = !x;
    this.root.replaceChildren(...(!x ? [] : first ? [el("p", { class: "note" }, `${x.user} suggested something${list.length > 1 ? `, and ${list.length - 1} more wait` : ""}. It comes after this request.`)] : [this.card(at, x, list.length)]));
    if (other && x && !first) announce(`${x.user} suggests: ${x.text.slice(0, 200)}`);
    if (inside) (this.root.querySelector(on && !other ? `[data-on="${on}"]` : "h2") || document.getElementById("thread")).focus({ preventScroll: true });
  }

  card({ c }, x, many) {
    const order = this.app.command(this.app.at(), x.text), as = order ? "me" : this.as.get(x.id) || "them", { busy } = this, off = busy === x.id || !c.link.live;
    const text = exact(x.marked || x.text), choice = (value, words) => el("label", {}, el("input", { type: "radio", name: "suggested-as", value, checked: as === value, "data-on": value, onclick: () => { this.as.set(x.id, value); this.draw(); } }), el("span", {}, icon("check"), words));
    const button = (what, words, kind = "") => el("button", { class: `btn ${kind}`.trim(), type: "button", "data-on": what, "aria-disabled": off || (what === "send" && order?.asking) ? "true" : null, "aria-busy": busy === x.id && this.doing === what ? "true" : null, onclick: () => this.tap(x, what, as) }, words);
    return el("section", { class: "idea", "aria-labelledby": "idea-h" },
      el("h2", { id: "idea-h", tabindex: "-1" }, order ? "Run this in the session?" : "Send this to the session?"),
      el("p", { class: "from" }, `${x.user} suggests${many > 1 ? ` · 1 of ${many}` : ""}`),
      el("div", { class: "text", tabindex: "0", role: "group", "aria-label": "The suggestion" }, el("p", {}, text.nodes)),
      x.marked && el("p", { class: "muted small" }, "Characters that can't be seen are marked. They're taken out before it's sent."),
      order?.warn && el("p", { class: "muted small" }, order.warn),
      order ? el("p", { class: "muted small" }, order.asking ? "Asking your computer about this command…" : "Commands run as yours.")
        : el("fieldset", { class: "either" }, el("legend", { class: "sr" }, "Whose message it is"), choice("them", `From ${brief(x.user, 24)}`), choice("me", "From me")),
      !order && el("p", { class: "muted small" }, as === "them" ? `${this.app.who()} is told that ${x.user} wrote it and you sent it on.` : "It goes as if you had typed it."),
      el("div", { class: "actions" }, button("dismiss", "Dismiss"), button("send", order ? "Run" : "Send", "primary")));
  }

  async tap(x, what, as) {
    const { c, sid, view } = this.app.at(), order = this.app.command(this.app.at(), x.text);
    if (this.busy || (what === "send" && order?.asking) || !c.link.live || performance.now() - this.since < ARM_MS) return;
    Object.assign(this, { busy: x.id, doing: what });
    this.draw();
    this.app.gives(c, sid, what === "send" && order?.name);
    try {
      await c.decisive("POST", `/api/sessions/${sid}/suggestion`, { id: x.id, epoch: view.epoch, do: what, ...(what === "send" && { as }) });
      this.heard(c, { sid, list: (c.suggestions.get(sid) || []).filter((y) => y.id !== x.id) }); // the event that says so may still be on its way
      announce(what === "send" ? "Sent." : "Dismissed.");
    } catch (e) {
      if (e.code === "gone") this.heard(c, { sid, list: (c.suggestions.get(sid) || []).filter((y) => y.id !== x.id) });
      toast(what === "send" ? "Not sent" : "Not dismissed", e.unsure ? `${reason(e)} Once this phone is connected again, it shows here what is.` : reason(e), { error: true });
    }
    this.busy = "";
    this.app.drawn();
  }
}

// ---------------------------------------------------------------- on a guest's phone: their own

export class Ideas {
  // at() and drawn() as above. back(c, sid, text): the words go back into the message box.
  constructor(app) {
    this.app = app;
  }

  hello(c, d) {
    const was = c.ideas;
    c.ideas = new Map((d.suggestions || []).map((x) => [x.sid, x.list]));
    for (const [sid, list] of was) {
      for (const x of list) {
        if (x.state !== "sending" || c.ideas.get(sid)?.some((y) => y.id === x.id)) continue;
        if (!x.lost) this.put(c, sid, x); // its answer may still come
        else {
          this.app.back(c, sid, x.text);
          toast("Your suggestion wasn't sent", "It's in the box again.", { error: true });
        }
      }
    }
  }

  heard(c, { sid, list }) {
    const mine = (c.ideas.get(sid) || []).filter((x) => x.state === "sending" && !list.some((y) => y.id === x.id));
    for (const x of list) {
      const had = c.ideas.get(sid)?.find((y) => y.id === x.id);
      if (had && OPEN.has(had.state) && !OPEN.has(x.state)) announce(ideaSays(x, c.owner));
    }
    c.ideas.set(sid, [...list, ...mine]);
  }

  put(c, sid, x) {
    c.ideas.set(sid, [...(c.ideas.get(sid) || []).filter((y) => y.id !== x.id), x]);
  }
  drop(c, sid, id) {
    c.ideas.set(sid, (c.ideas.get(sid) || []).filter((y) => y.id !== id));
  }

  // What stands below the conversation. One that was sent stands in it, once the tool has it.
  lines(c, sid, records) {
    const sent = records.filter((r) => r.kind === "user" && r.author === c.device?.name), all = c.ideas.get(sid) || [], there = new Set();
    for (const x of all.filter((y) => y.state === "sent").sort((a, b) => a.at - b.at)) { // each message is one of them, also where two have the same words
      const i = sent.findIndex((r) => r.text.trim() === x.text.trim() && !(Date.parse(r.ts) < x.at));
      if (i < 0) continue;
      there.add(x.id);
      sent.splice(i, 1);
    }
    return all.filter((x) => !there.has(x.id)).map((x) => ({ ...x, kind: "idea", id: `idea-${x.id}`, ts: new Date(x.at).toISOString() }));
  }

  // Why this can't be suggested, or "".
  wrong(c, sid, text) {
    if ([...text].length > LONGEST) return `A suggestion can have up to ${LONGEST.toLocaleString("en")} characters. This has ${[...text].length.toLocaleString("en")}.`;
    return (c.ideas.get(sid) || []).filter((x) => OPEN.has(x.state)).length >= 5 ? "5 of your suggestions are open. Wait, or take one back." : "";
  }

  async send(c, sid, text) {
    const x = { id: randomId(), text, state: "sending", at: Date.now() };
    this.put(c, sid, x);
    this.app.drawn();
    try {
      await c.decisive("POST", `/api/sessions/${sid}/suggest`, { id: x.id, text });
      if (c.ideas.get(sid)?.some((y) => y === x)) this.put(c, sid, { ...x, state: "open" });
    } catch (e) {
      if (e.unsure) x.lost = true; // the next `hello` says whether it got there
      else {
        this.drop(c, sid, x.id);
        this.app.back(c, sid, text);
        toast("Not suggested", reason(e), { error: true });
      }
    }
    this.app.drawn();
  }

  async takeBack(c, sid, id) {
    try {
      await c.decisive("POST", `/api/sessions/${sid}/unsuggest`, { id });
      this.drop(c, sid, id);
      announce("Taken back.");
    } catch (e) {
      toast("Couldn't take it back", reason(e), { error: true });
      return false;
    } finally {
      this.app.drawn();
    }
    return true;
  }
}

export const ideaSays = ({ state }, owner = "") => {
  const who = owner || "whoever shares this";
  return { sending: "Sending…", open: `Waiting for ${who}`, sent: `${owner || "They"} sent it`, dismissed: `${owner || "They"} didn't send it`, over: "It ran out. You can suggest it again." }[state] || state;
};
