// What one's own phone can do with a session beside writing to it: give it a name, switch the model and run a command.
//
// The computer says what there is to choose from (GET …/menu), and what became of each order (the event `order`): docs/sync.md. An order goes out once. If nobody
// says whether it arrived, it isn't sent again: the next `hello` has it, or it stays open what became of it.
import { randomId } from "./encode.js";
import { $, announce, confirmIt, el, icon, reason, set, sheet, toast } from "./ui.js";
import { modelName, orderSays } from "./words.js";

const MENU_MS = 60e3; // how long a menu is good for that was asked for already
export const CLEARS_MS = 15e3; // how long the old screen stays after /clear, until the new session is there
const OPEN = new Set(["waits", "runs"]);
const ASKS = { clear: ["Start over?", "Clear"], exit: ["End Claude Code?", "End it"] };
const HERE = { compact: "Shorten the conversation so far", context: "See how full the memory is", init: "Write a CLAUDE.md for this project", "code-review": "Look for mistakes in the changes", "security-review": "Look for security holes in the changes", simplify: "Make the changed code simpler", clear: "Start over in this session", exit: "End Claude Code on your computer" };
const FROM = { user: "From this project, or your own", plugin: "From a plugin", mcp: "From an MCP server" };

// Whether that is something else than a command: words, or a command with words behind it.
const typed = (text) => { const [, name, more] = /^\/(\S*)(\s*[^]*)$/.exec(text) || []; return name === undefined ? null : { name, more: more.trim() }; };
const whatItDoes = ({ name, what, from }) => (from === "claude" && HERE[name]) || what || FROM[from] || "";

export class Steer {
  // at(): what is on the screen, { c, sid, s, view }, or null. tool(c, sid) and called(c) as for connections.js. drawn(): something of this has changed. emptied():
  // what stood in the message box has gone out. cleared(c, sid): the session has ended, and `to` says which one goes on.
  constructor(app) {
    Object.assign(this, { app, on: null, shut: null, listed: "" });
    this.note = el("p", { class: "muted small" });
    this.rows = el("ul", { class: "picks", role: "list" });
    this.model = sheet("model", this.rows, this.note);
    this.model.head("Model");
    this.model.dialog.addEventListener("close", () => { this.on = null; });
    this.naming();
    $("commands").addEventListener("keydown", (e) => this.walk(e));
    $("input").addEventListener("keydown", (e) => {
      if ($("commands").hidden) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") [...$("commands").querySelectorAll("button")].at(e.key === "ArrowDown" ? 0 : -1).focus();
      else if (e.key === "Escape") this.close();
      else return;
      e.preventDefault();
    });
  }

  can(c, s) {
    return !!c?.steers && s?.orders === "ok" && !s.over;
  }

  // ---------- what the computer says

  hello(c, d) {
    c.steers = Array.isArray(d.orders);
    const said = new Map((d.orders || []).map(({ sid, order: o }) => [o.id, sid]));
    // One that went out on a connection that has ended: either it is among those, or it is lost or forgotten, and nobody can tell.
    for (const o of c.orders.values()) if (OPEN.has(o.state) && o.mine && !said.has(o.id)) Object.assign(o, { state: "unknown", error: "No answer came back. Look at the session before you try again." });
    for (const x of d.orders || []) this.heard(c, x, true);
  }

  heard(c, { sid, order: o }, quiet = false) {
    const had = c.orders.get(o.id);
    c.orders.set(o.id, { ...o, sid, mine: !!had?.mine });
    if (o.do === "model" && o.state === "done") c.menus.delete(sid);
    if (!OPEN.has(o.state) && had && OPEN.has(had.state) && !quiet) announce(orderSays(o).words);
    if (o.to) this.app.cleared(c, sid);
    this.draw();
  }

  // Whether this phone has told that session to start over, and the new one isn't there yet. to(): that one, once it is.
  clearing(c, sid) {
    return [...c.orders.values()].some((o) => o.sid === sid && o.mine && o.name === "clear" && o.do === "command" && OPEN.has(o.state) && Date.now() - o.sent < 2 * CLEARS_MS);
  }
  to(c, sid) {
    return [...c.orders.values()].findLast((o) => o.sid === sid && o.to)?.to || "";
  }

  // What stands in the conversation of what was ordered in it.
  lines(c, sid) {
    return [...c.orders.values()].filter((o) => o.sid === sid).map((o) => ({ ...o, kind: "order", id: `order-${o.id}`, ts: new Date(o.at).toISOString(), clears: o.name === "clear" && !c.sessions.has(sid) }));
  }

  // ---------- telling it

  menu(c, sid, fresh = false) {
    const had = c.menus.get(sid);
    if (had?.asking || (had && !fresh && Date.now() - had.at < MENU_MS)) return had.menu;
    const now = { menu: had?.menu || null, at: Date.now(), asking: true };
    c.menus.set(sid, now);
    c.link.request("GET", `/api/sessions/${sid}/menu`).catch((e) => ({ ok: false, code: e.code, error: reason(e) })).then((menu) => {
      Object.assign(now, { menu, at: Date.now() - (menu.ok ? 0 : MENU_MS - 5000), asking: false });
      this.draw();
    });
    return now.menu;
  }

  async order({ c, sid, view }, what, name) {
    const o = { id: randomId(), sid, do: what, name, state: "waits", at: Date.now(), sent: Date.now(), mine: true };
    c.orders.set(o.id, o);
    this.draw();
    try {
      const r = await c.decisive("POST", `/api/sessions/${sid}/order`, { id: o.id, epoch: view.epoch, do: what, name });
      if (OPEN.has(c.orders.get(o.id)?.state)) c.orders.set(o.id, { ...r.order, sid, sent: o.sent, mine: true });
    } catch (e) {
      if (!e.unsure) { // the computer has refused it, or it never went out
        c.orders.delete(o.id);
        if (e.code === "unknown") c.menus.delete(sid);
        const title = what === "model" ? "The model wasn't switched" : `/${name} wasn't run`;
        this.model.dialog.open ? this.model.said(`${title}. ${reason(e)}`, true) : toast(title, reason(e), { error: true });
      }
    }
    this.draw();
  }

  draw() {
    this.models();
    this.app.drawn();
  }

  // ---------- the model

  // What the menu of a session says beside "Model", or why there is none.
  uses(c, sid) {
    const s = c.sessions.get(sid);
    if (!c.steers || !s?.orders) return null;
    if (s.orders !== "ok") return { why: this.why(s, this.app.tool(c, sid)) };
    const menu = this.menu(c, sid);
    return { says: menu?.ok ? modelName(menu.model) : menu ? "" : "Asking…" };
  }
  why({ orders }, { app }) {
    return {
      tool: `Models and commands can't be used from here with ${app}.`, old: "To switch models and run commands from here, update Claude Code on your computer.",
      mods: "To switch models and run commands from here, plugins with mods have to be allowed in Claude Code.", soon: "Models and commands are there after the next message in this session.",
    }[orders] || "";
  }

  choose(c, sid) {
    this.on = { c, sid };
    this.model.said();
    this.menu(c, sid, true);
    this.models();
    this.model.open();
  }

  models() {
    if (!this.on) return;
    const { c, sid } = this.on, menu = c.menus.get(sid)?.menu, lately = [...c.orders.values()].filter((o) => o.sid === sid && o.do === "model"), now = lately.findLast((o) => OPEN.has(o.state)), done = lately.findLast((o) => o.state === "done"), at = this.app.at();
    if (!c.sessions.has(sid) || at?.sid !== sid) return this.model.dialog.close();
    const all = (menu?.ok && menu.models) || [], used = all.find((m) => done?.model === menu.model && done.became === m) || all.find((m) => m === menu.model) || all.find((m) => /^claude-/.test(menu.model) && modelName(menu.model).split(" ")[0] === modelName(m) && !/\[1m\]$/.test(menu.model));
    const key = JSON.stringify([all, used, menu?.model, now?.name, c.link.live]);
    if (this.drew !== key) {
      const focused = this.rows.contains(document.activeElement) ? [...this.rows.querySelectorAll("button")].indexOf(document.activeElement) : -1;
      this.drew = key;
      this.rows.replaceChildren(...all.map((m) => el("li", {}, el("button", { type: "button", "aria-current": m === used ? "true" : null, "aria-busy": m === now?.name ? "true" : null, "aria-disabled": now || !c.link.live ? "true" : null, onclick: () => this.pick(m, used) },
        el("span", { class: "one" }, el("b", {}, modelName(m)), (m === used || m === now?.name) && el("span", {}, m === used ? (modelName(menu.model) === modelName(m) ? "In use now" : `In use now: ${modelName(menu.model)}`) : "Switching…")), m === used && icon("check")))));
      if (focused >= 0) this.rows.querySelectorAll("button")[focused]?.focus();
    }
    const says = !menu ? "Asking your computer…" : !menu.ok ? menu.error : !all.length ? "Which model is used here is set by your organization." : `${used ? "" : `${modelName(menu.model)} is in use now. `}New sessions on this computer will start with it, too.`;
    set(this.note, says);
    if (now) this.told = now.id;
    else if (this.told) {
      const o = c.orders.get(this.told);
      this.told = null;
      if (o) this.model.said(orderSays(o).words, o.state !== "done");
    }
  }

  pick(name, used) {
    const at = this.app.at(), busy = [...at?.c.orders.values() || []].some((o) => o.sid === at.sid && o.do === "model" && OPEN.has(o.state));
    if (!at || busy || !at.c.link.live || name === used) return;
    this.model.said();
    this.order(at, "model", name);
  }

  // ---------- commands

  // For what stands in the message box: lists the commands that begin so, and gives what is to be said about it, or "". free: whether the box is for messages now.
  list(text, free) {
    const at = this.app.at(), is = typed(text), can = free && is && this.can(at?.c, at?.s) && text !== this.shut;
    if (this.shut !== null && text !== this.shut) this.shut = null;
    const { rows, note } = can ? this.found(at, is) : { rows: [], note: "" }, root = $("commands"), key = JSON.stringify(rows);
    if (this.listed !== key) {
      const focused = root.contains(document.activeElement);
      this.listed = key;
      root.replaceChildren(...rows.map((x) => el("li", {}, el("button", { type: "button", onclick: () => this.run(x) }, el("b", {}, `/${x.name}`), " ", el("span", {}, whatItDoes(x))))));
      root.scrollTop = 0;
      root.hidden = !rows.length;
      if (rows.length) announce(`${rows.length} command${rows.length > 1 ? "s" : ""}. Arrow keys go to them.`);
      else if (focused) $("input").focus();
    }
    return note;
  }

  found({ c, sid, s }, { name, more }) {
    if (s.state !== "idle") return { rows: [], note: more ? "" : "Commands can run when the session is ready." };
    const menu = this.menu(c, sid);
    if (!menu) return { rows: [], note: more ? "" : "Asking your computer for the commands…" };
    if (!menu.ok || !menu.commands.length) return { rows: [], note: more ? "" : menu.error || menu.note || "" };
    const known = menu.commands.find((x) => x.name === name);
    if (more) return { rows: [], note: known ? "A command goes without anything after it from here. Like this it is a message." : "" };
    const by = name.toLowerCase(), rows = menu.commands.filter((x) => x.name.toLowerCase().split(":").some((part) => part.startsWith(by)) || x.name.toLowerCase().startsWith(by));
    return { rows, note: rows.length ? "" : "No such command here. You can send it as a message all the same." };
  }

  // The command that the words in the box are, if they are one that can run now.
  meant(text) {
    const at = this.app.at(), is = typed(text);
    return is && !is.more && this.can(at?.c, at?.s) && at.s.state === "idle" ? at.c.menus.get(at.sid)?.menu?.commands?.find((x) => x.name === is.name) : undefined;
  }

  close() {
    this.shut = $("input").value.trim();
    this.app.drawn();
    $("input").focus();
  }

  walk(e) {
    const all = [...$("commands").querySelectorAll("button")], i = all.indexOf(document.activeElement);
    if (e.key === "Escape") this.close();
    else if (e.key === "ArrowDown") (all[i + 1] || $("input")).focus();
    else if (e.key === "ArrowUp") (all[i - 1] || $("input")).focus();
    else return;
    e.preventDefault();
  }

  async run({ name, warn }) {
    const at = this.app.at(), [title, yes] = ASKS[name] || [`Run /${name}?`, "Run it"];
    if (warn && !(await confirmIt(title, warn, yes))) return;
    const now = this.app.at();
    if (!now || now.c !== at.c || now.sid !== at.sid || !now.c.link.live) return;
    this.app.emptied();
    $("input").focus({ preventScroll: true });
    return this.order(now, "command", name);
  }

  // ---------- names

  naming() {
    const field = el("input", { class: "field", id: "rename-name", autocomplete: "off", maxlength: "200", enterkeyhint: "done", "aria-describedby": "rename-says rename-no" }), says = el("p", { class: "muted small", id: "rename-says" }), no = el("p", { class: "error", id: "rename-no", role: "alert", hidden: true });
    const own = el("button", { class: "link", type: "button", onclick: () => this.rename("") }, "Use its own name again"), go = el("button", { class: "btn primary lg", type: "submit" }, "Save");
    const form = el("form", { class: "naming", novalidate: true }, el("div", {}, el("label", { class: "field-label", for: "rename-name" }, "Name"), field), says, no, el("div", { class: "row-end" }, el("button", { class: "btn lg", type: "button", onclick: () => this.names.dialog.close() }, "Cancel"), go), own);
    form.addEventListener("submit", (e) => { e.preventDefault(); this.rename(field.value.trim()); });
    this.names = Object.assign(sheet("rename", form), { field, says, no, own, go });
  }

  // sid: of a session, or "" for the computer itself.
  name(c, sid = "") {
    const s = c.sessions.get(sid), { names } = this;
    this.names.on = { c, sid, had: sid ? s?.title || "" : c.name };
    names.head(sid ? "Rename session" : "Rename computer");
    names.field.value = names.on.had;
    set(names.says, sid ? `Only here, and for people who watch. Nothing changes in ${this.app.tool(c, sid).app}.` : "All your phones see it.");
    names.no.hidden = true;
    names.own.hidden = sid ? !s?.name : false;
    names.open();
    names.field.focus();
    names.field.select();
  }

  async rename(name) {
    const { names } = this, { c, sid, had } = names.on, bad = (text) => { names.no.hidden = false; set(names.no, text); names.field.focus(); };
    if (names.busy) return;
    if (name && name === had) return names.dialog.close();
    if ([...name].length > 60) return bad("A name can have up to 60 characters.");
    names.busy = true;
    names.go.setAttribute("aria-busy", "true");
    try {
      const r = await c.decisive("POST", sid ? `/api/sessions/${sid}/name` : "/api/computer", { name });
      const s = c.sessions.get(sid);
      if (s && !name) { c.sessions.set(sid, { ...s, name: undefined, called: undefined, title: r.title }); }
      else if (s) c.sessions.set(sid, { ...s, title: r.title, name: r.title, called: s.called || s.title });
      else if (!sid) this.app.renamed(c, r.computer);
      names.dialog.close();
      announce(`It's called ${sid ? r.title : r.computer} now.`);
    } catch (e) {
      bad(e.unsure ? `${reason(e)} Once this phone is connected again, it shows here what is.` : reason(e));
    }
    names.busy = false;
    names.go.removeAttribute("aria-busy");
    this.draw();
  }
}
