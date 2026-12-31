// The sessions that are shared with this browser. What needs somebody comes first, with what it asks.
//
// With one computer it is one list. With several, what needs somebody stands above all of them, from wherever it is, and then each computer has a heading of its
// own, with how its connection stands and the rest of its sessions: the same order as in the iPhone app.
import { inShort } from "./ask.js";
import { $, connection, el, order, remedy, set, shortPath } from "./ui.js";
import { STATES } from "./words.js";

// The tool a session runs in: `app` is its name, `who` what it is called in a sentence.
export const toolOf = (s) => ({ id: "claude", app: "Claude Code", who: "Claude", command: "/slash-rc", ...s?.harness });

export const reachable = (s) => s.online || s.inbox === false || s.state === "waiting" || s.state === "computer"; // without an inbox there is no telling
// mayAsk: it is working, or its tool asks at the computer, and nothing tells which.
export const stateOf = (s) => (!reachable(s) ? "offline" : s.state === "working" && s.mayAsk ? "mayAsk" : s.state);
// The same on the phone of a guest, who can't answer anything there. owner: whoever can.
const AT_GUEST = { working: "Working", waiting: "Waiting for %", computer: "Waiting for %", idle: "Ready", offline: "Not reachable" };
const DOT = { waiting: "call", computer: "call", working: "busy", mayAsk: "busy", idle: "well" };

export class SessionList {
  // computers(): in the order of their headings. The app has the rest: address(c, sid), where a session is. titled(c), state(c) and trouble(c): what a
  // computer is called, how its connection stands, and what is wrong with it, all as for connections.js.
  constructor(app) {
    Object.assign(this, { app, rows: new Map(), groups: new Map() });
  }

  // Whether nobody here can tell what the sessions of a computer do. With one computer the bar says that. With several, one that can't be reached mustn't stand
  // above the others as if it could be answered. Not at once: a phone that comes back to the app is connected a moment later.
  gone(c) {
    return this.app.computers().length > 1 && ["down", "elsewhere"].includes(c.link.status.state);
  }

  // All of them, or those of some computers: { c, s, needs }. First what needs somebody, and there what has waited longest. The rest follows, the latest first.
  all(computers = this.app.computers()) {
    const lines = computers.flatMap((c) => [...c.sessions.values()].map((s) => ({ c, s, needs: s.state === "waiting" && !s.guest && !this.gone(c) })));
    return lines.sort((a, b) => b.needs - a.needs || (a.needs && (a.s.waits?.since || 0) - (b.s.waits?.since || 0)) || (b.s.lastActivity || 0) - (a.s.lastActivity || 0));
  }

  draw() {
    const computers = this.app.computers(), several = computers.length > 1, all = this.all(), at = document.activeElement, [one] = computers;
    for (const key of this.rows.keys()) if (!all.some(({ c, s }) => this.app.address(c, s.sid) === key)) this.rows.delete(key);
    for (const c of this.groups.keys()) if (!several || !computers.includes(c)) this.groups.delete(c);
    const none = !several && !!one?.loaded && !all.length;
    $("list-empty").hidden = !none || one.guest;
    $("list-guest").hidden = !none || !one.guest;
    if (one?.guest) $("list-guest-says").textContent = `When ${one.link.saved?.guest || "somebody"} shares a session, it shows up here.`;
    $("list-loading").hidden = several || !!one?.loaded;
    order($("sessions"), all.filter((x) => !several || x.needs).map((x) => this.row(x, several)));
    order($("by-computer"), several ? computers.map((c) => this.group(c, all.filter((x) => x.c === c && !x.needs))) : []);
    if (at?.isConnected && at !== document.activeElement) at.focus(); // it was moved
  }

  // A session's row stays the same one: a tap on it, or the focus, mustn't get lost when something changes. named: it says which computer it is on.
  row({ c, s }, named = false) {
    const key = this.app.address(c, s.sid), gone = this.gone(c), st = gone ? "gone" : stateOf(s), { title } = s, waits = s.guest ? null : s.waits, where = s.guest ? "" : shortPath(s.cwd, 30), [idea] = s.guest ? [] : c.suggestions.get(s.sid) || [];
    const from = s.guest ? `Shared by ${s.owner || "somebody"}` : `${named ? `${this.app.titled(c)} · ` : ""}${toolOf(s).app}`, says = JSON.stringify([st, title, from, where, waits, idea?.id]);
    if (!this.rows.has(key)) this.rows.set(key, { li: el("li", {}, el("a", { href: key })) });
    const r = this.rows.get(key), a = r.li.firstChild;
    if (r.says === says) return r.li;
    r.says = says;
    a.dataset.state = s.guest && ["waiting", "computer"].includes(st) ? "elsewhere" : st;
    const path = (...what) => el("span", { class: "path", title: s.cwd || "" }, ...what), folder = el("span", {}, where);
    a.replaceChildren(...[el("span", { class: "one" }, el("span", { class: "name" }, title), named ? [path(from), " ", path(folder)] : s.guest ? path(from) : path(`${from} · `, folder)),
      el("span", { class: "state", data: { state: a.dataset.state } }, el("span", { class: `dot ${DOT[a.dataset.state] || "ring"}`, "aria-hidden": "true" }), gone ? "Not connected" : s.guest ? (AT_GUEST[st] || st).replace("%", s.owner || "them") : STATES[st] || st),
      idea && el("span", { class: "path idea-in" }, `${idea.user} suggested something`),
      !gone && waits && inShort(waits, 60), !gone && waits?.count > 1 && el("span", { class: "path" }, `and ${waits.count - 1} more`)].filter(Boolean));
    return r.li;
  }

  // One computer of several, and what it shares that stands nowhere above.
  group(c, rows) {
    let g = this.groups.get(c);
    if (!g) {
      const id = `shelf-${(this.count = (this.count || 0) + 1)}`, name = el("h3", { id }), conn = connection(), trouble = remedy(), list = el("ul", { class: "sessions", role: "list" }), note = el("p", { class: "note" });
      this.groups.set(c, (g = { root: el("section", { class: "group", "aria-labelledby": id }, el("header", {}, name, conn), trouble, list, note), name, conn, trouble, list, note }));
    }
    const bad = this.app.trouble(c), title = this.app.titled(c);
    set(g.name, title);
    g.conn.paint(this.app.state(c));
    g.trouble.paint(bad?.above ? null : bad);
    order(g.list, rows.map((x) => this.row(x)));
    const says = rows.length ? "" : c.sessions.size ? "Nothing else is shared." : bad ? "" : c.guest ? (c.loaded ? "Nothing is shared with you right now." : "Asking what is shared with you…") : c.loaded ? "No sessions are shared. In a session there, type /slash-rc cloud." : `Asking ${title} which sessions are shared…`;
    g.note.hidden = !says;
    set(g.note, says);
    return g.root;
  }
}
