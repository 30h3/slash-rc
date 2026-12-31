// The user name, and the people whom somebody is connected with in slash-rc Cloud: that alone shares nothing. Before one of them can watch a session, their phone has to
// be let in once. It waits at the door of whoever shares, and shows a number (signin.js), and that is typed here, under the name of whom it is from.
//
// The account service is asked when somebody opens one of these pages, or the sheet that shares a session, and not before.
import { handleOf } from "./guest.js";
import { NAME, b, button, p, part, pause, put, quiet, renew, status } from "./leaf.js";
import { CONTACT } from "./config.js";
import { Report } from "./report.js";
import { $, announce, brief, confirmIt, day, el, icon, reason, sheet, toast } from "./ui.js";

const THERE_MS = 20e3, LOOK_MS = 300; // how long somebody's phone may take to a computer once it has the codes
const on = (date) => day(`${date}T12:00`), since = (date) => day(Math.min(new Date(`${date}T12:00`), Date.now())); // the service gives days, and there it can be tomorrow already
const NO = {
  handle: "Pick a user name of your own first.", self: "That's you.", person: "That isn't open any more.",
  bad: "A user name has 3 to 20 letters, digits and hyphens.",
  asked: "20 of your requests are open. Take one back first.", people: "You're connected with 50 people, and there is no room for more. End one first.", theirs: "They're connected with 50 people, and there is no room for more.",
};
const NOT = {
  bad: () => "It takes 3 to 20 letters, digits and hyphens, with no hyphen at an end or beside another.",
  taken: (about) => (about.why === "unfit" ? "That name can't be used. Pick another one." : "You can't have that one. Try another."), soon: ({ next }) => `You can change it again ${next ? on(next) : "in a few days"}.`,
};
const why = (e) => (e.code === "many" ? NO[e.data?.of] : NO[e.code]) || reason(e);

export class People {
  // account: see account.js. page: where these pages stand. app: as for signin.js, and share(c, sid): opens the sheet that shares a session. ways(why): the buttons to sign
  // in. waits(of, as): this phone waits at that person's door.
  constructor({ account, app, page, ways, waits }) {
    Object.assign(this, { account, app, page, ways, waits, at: null, data: null, failed: "", loading: false, busy: "", from: null, letIns: new Map(), said: ["", false] });
    this.one = sheet("person");
    this.report = new Report(this, CONTACT);
  }

  // ---------- what other pages ask

  get signedIn() { return !!this.account.who; }
  get known() { return !!this.data; }
  get handle() { return this.data ? this.data.handle : this.account.handle; }
  get connected() { return this.data?.people || []; }

  // Whether somebody can be reported from here, and the sheet for that.
  get reports() { return !!CONTACT; }
  reporting(name) { this.report.open(name); }

  // from: the session that somebody wants to share, to go back there.
  go(where, from = null) {
    this.from = from;
    this.app.go(`#/people${where && `/${where}`}`);
  }

  async load() {
    if (this.loading || !this.signedIn) return;
    this.loading = true;
    const whose = this.account.saved.token;
    try {
      const data = await this.account.people();
      if (this.account.saved?.token === whose) Object.assign(this, { data, failed: "" });
    } catch (e) {
      this.failed = reason(e);
    }
    this.loading = false;
    this.draw();
    this.app.drawn();
  }
  forget() {
    Object.assign(this, { data: null, failed: "", from: null, said: ["", false] });
  }

  // ---------- the pages

  // hash: the address. Gives whether it is one of these pages.
  comes(hash) {
    const [, where] = /^#\/people(?:\/(name|in\/[a-z0-9-]{3,20}))?$/.exec(hash) || [null, null];
    if (where === null) return false;
    const next = where || "list";
    if (this.at !== next) Object.assign(this, { at: next, said: ["", false], busy: "" });
    return true;
  }
  get title() {
    return this.at === "name" ? "User name" : this.at?.startsWith("in/") ? `Let in ${this.at.slice(3)}` : "People";
  }
  get back() {
    return this.at === "list" ? ["#/connections", "Back to connections"] : ["#/people", "Back to people"];
  }

  // The page is on the screen, or isn't any more.
  shows(is) {
    if (!is) {
      if (this.at) put(this.page);
      this.at = null;
      return;
    }
    if (!this.busy) this.load();
    this.draw(true);
  }

  // anew: somebody has just come here.
  draw(anew = false) {
    this.report.draw();
    if (!this.at) return;
    const { data, failed, account, said, busy } = this, as = JSON.stringify([this.at, account.who, data, failed, said, busy]);
    if (anew) renew(this.page, "", () => []);
    if (this.at.startsWith("in/") && this.signedIn && data?.handle) return this.lettingIn(this.at.slice(3));
    renew(this.page, as, () => [el("h2", { class: "sr", id: "people-h", tabindex: "-1" }, this.title), !this.signedIn ? this.signedOut() : !data ? (failed ? [el("p", { class: "error", role: "alert" }, failed), button("Try again", () => { this.failed = ""; this.load(); this.draw(); })] : status("Asking the account service…"))
      : this.at === "list" ? this.list(data) : this.naming(data)]);
    if (anew && matchMedia("(pointer: fine)").matches) this.page.querySelector("input")?.focus();
  }

  signedOut() {
    return [p("Connect with somebody by user name, and the two of you can share sessions. For that you have to be signed in."), this.ways("people")];
  }

  // What came of it, or went wrong, beside the field that it is about.
  line(id) {
    const [text, bad] = this.said;
    return el("p", { class: bad ? "error" : "muted", id, role: bad ? "alert" : "status", hidden: !text }, text);
  }

  list({ handle, people, asks, more, asked, blocked }) {
    const row = (name, says, ...keys) => el("li", {}, el("div", {}, el("span", { class: "one" }, b(name), " ", el("span", {}, says)), el("span", { class: "acts" }, ...keys)));
    const key = (what, name, words, about, kind = "", said = { name }) => el("button", { class: `btn ${kind}`.trim(), type: "button", "aria-label": about, "aria-disabled": this.busy ? "true" : null, "aria-busy": this.busy === `${what} ${name}` ? "true" : null, onclick: () => this.does(what, name, said) }, words);
    const mine = el("div", { class: "why flat" }, el("p", {}, handle ? ["Your user name: ", b(`@${handle}`)] : "To share a session with somebody, both of you need a user name."), el("button", { class: `btn ${handle ? "" : "primary"}`.trim(), type: "button", "aria-label": handle ? "Change your user name" : null, onclick: () => this.go("name", this.from) }, handle ? "Change" : "Pick a user name"));
    if (!handle) return mine;
    const rows = (id, title, all, ...below) => all.length > 0 && part(id, title, el("ul", { class: "places", role: "list" }, all), ...below);
    return [mine,
      rows("asks-h", asks.length === 1 ? "Asks to connect" : "Ask to connect", asks.map((x) => row(`@${x.name}`, `Asked ${since(x.since)}`, key("accept", x.name, "Accept", `Accept @${x.name}`, "primary"), key("decline", x.name, "Decline", `Decline @${x.name}`), key("block", x.name, "Block", `Block @${x.name}`), this.reports && el("button", { class: "btn text", type: "button", "aria-label": `Report @${x.name}`, "aria-haspopup": "dialog", onclick: () => this.reporting(x.name) }, "Report"))),
        quiet("Accept only whom you know: ask them yourself whether that is their name. Accepting shares nothing yet."), more > 0 && quiet(`${more} more have asked. They come up as you answer these.`)),
      people.length ? part("people-c", "Connected", el("div", { class: "group" }, el("ul", { role: "list" }, people.map((x) => el("li", {}, el("button", { type: "button", "aria-haspopup": "dialog", onclick: () => this.about(x) }, el("span", { class: "one" }, b(`@${x.name}`), " ", el("span", {}, `Since ${since(x.since).replace(/^on /, "")}`)), icon("chevron", "chev")))))))
        : !asks.length && !asked.length && quiet("Nobody yet. Connect with somebody, and the two of you can share sessions."),
      this.adding(),
      rows("asked-h", "You asked", asked.map((x) => row(`@${x.name}`, "They have to accept", key("cancel", x.name, "Take back", `Take back what you asked @${x.name}`))), quiet("You don't hear it if nobody has that name, or if they said no.")),
      rows("blocked-h", "Blocked", blocked.map((x) => row(x.name ? `@${x.name}` : "Deleted account", `Blocked ${since(x.since)}`, key("unblock", x.id, "Unblock", `Unblock ${x.name ? `@${x.name}` : "the deleted account"}`, "", { id: x.id })))),
    ];
  }

  adding() {
    const field = el("input", { class: "field", id: "add-person", name: "name", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", maxlength: "40", enterkeyhint: "send", "aria-describedby": "add-person-says add-person-hint" });
    const form = el("form", { class: "paste", novalidate: true }, el("label", { class: "field-label", for: "add-person" }, "Their user name"), field, el("button", { class: "btn", type: "submit", "aria-disabled": this.busy ? "true" : null, "aria-busy": this.busy.startsWith("ask ") ? "true" : null }, "Ask to connect"), this.line("add-person-says"));
    field.value = this.typed || "";
    field.addEventListener("input", () => { this.typed = field.value; });
    form.addEventListener("submit", (e) => { e.preventDefault(); this.ask(field.value); });
    return part("adds-h", "Add someone by user name", form, el("p", { class: "muted", id: "add-person-hint" }, "Type all of it. Nobody can be searched for here."));
  }
  async ask(text) {
    const name = handleOf(text);
    if (!name) return this.says(NO.bad, true, "add-person");
    await this.does("ask", name, { name });
    const field = $("add-person");
    if (!this.said[1]) this.typed = "";
    if (!this.typed && field) field.value = ""; // the page has been drawn already, with what was typed
    field?.focus();
  }
  says(text, bad = false, field = "") {
    this.said = [text, bad];
    this.draw();
    if (field) $(field)?.focus();
  }

  // One of the requests about somebody. Then the list is what the service says.
  // tells(words, bad): hears what came of it, in place of the page or a notice: a sheet lies over both.
  async does(what, key, said, tells) {
    if (this.busy) return;
    this.busy = `${what} ${key}`;
    this.said = ["", false];
    this.draw();
    let words = "", bad = false;
    try {
      const r = await this.account.person(what, said), who = `@${said.name}`;
      words = { ask: r?.is === "connected" ? `You're connected with ${who}.` : `Asked. ${who} has to accept.`, accept: `You're connected with ${who}.`, decline: `Declined. They aren't told.`, cancel: "Taken back.", block: `${who} is blocked. They aren't told.`, unblock: "Unblocked.", end: `You aren't connected with ${who} any more.` }[what];
      const data = await this.account.people().catch(() => null);
      if (data) this.data = data;
    } catch (e) {
      [words, bad] = [why(e), true];
      if (e.code === "person") this.load();
    }
    Object.assign(this, { busy: "", said: tells ? ["", false] : [words, bad] });
    if (tells) tells(words, bad);
    else if (this.at !== "list") toast(bad ? "That didn't work" : words, bad ? words : "", { error: bad });
    else if (!bad) announce(words);
    this.draw();
    this.app.drawn();
    return !bad;
  }

  // ---------- one's own name

  naming({ handle, next }) {
    if (next) return [p(handle ? ["Your user name is ", b(`@${handle}`), "."] : "You had a user name not long ago."), quiet(`You can ${handle ? "change it again" : "pick one"} ${on(next)}.`), button("Back", () => this.go("", this.from))];
    const field = el("input", { class: "field", id: "handle", name: "handle", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", maxlength: "40", enterkeyhint: "done", "aria-describedby": "handle-says handle-hint" });
    const form = el("form", { novalidate: true }, el("label", { class: "field-label", for: "handle" }, handle ? "New user name" : "User name"), field, el("p", { class: "muted", id: "handle-hint" }, "3 to 20 letters, digits and hyphens. Capital letters count as small ones."), this.line("handle-says"), el("button", { class: "btn lg primary", type: "submit", "aria-busy": this.busy ? "true" : null }, handle ? "Change it" : "Take this name"));
    field.value = this.typed || "";
    field.addEventListener("input", () => { this.typed = field.value; });
    form.addEventListener("submit", (e) => { e.preventDefault(); this.name(field.value); });
    return [p(handle ? ["Now it is ", b(`@${handle}`), ". The people you're connected with stay."] : "It's what somebody types to share a session with you."), form, button(handle ? "Keep it" : "Later", () => this.go("", this.from)), quiet("You can change it, once in 7 days, and have 5 names in 90 days. Nobody can search for it.")];
  }
  async name(text) {
    const handle = handleOf(text);
    if (this.busy) return;
    if (!handle) return this.says(NOT.bad(), true, "handle");
    this.busy = "name";
    this.draw();
    try {
      const { next } = await this.account.setHandle(handle);
      Object.assign(this, { busy: "", typed: "", data: { ...this.data, handle, next } });
      announce(`Your user name is ${handle}.`);
      if (this.at === "name") this.go("", this.from);
      this.app.drawn();
    } catch (e) {
      this.busy = "";
      this.says(NOT[e.code]?.(e.data || {}) || why(e), true, "handle");
    }
  }

  // ---------- one person

  about(x) {
    const who = `@${x.name}`, close = (go) => () => { this.one.dialog.close(); go(); };
    this.one.head(who);
    this.one.body.replaceChildren(this.one.body.firstChild,
      el("section", {}, el("h3", {}, "Share your sessions"), quiet(`Let their phone in once, by its number. ${x.name} sees nothing until you share a session.`), button(`Let ${brief(x.name, NAME)} in`, close(() => this.go(`in/${x.name}`)))),
      el("section", { class: "sheet-part" }, el("h3", {}, "Watch theirs"), quiet(`This phone shows a number, and ${x.name} types it on their side.`), button("Show a number", close(() => this.waits(x.name, this.handle)))),
      el("div", { class: "row-end sheet-part" }, button("End connection", close(() => this.ends(x)), "danger"), button("Block", close(() => this.blocks(x)), "danger"), this.reports && button("Report", close(() => this.reporting(x.name)))));
    this.one.open();
  }
  async ends({ name }) {
    if (await confirmIt(`End the connection with @${name}?`, "Neither of you can share with the other any more, and what you two share now ends.", "End connection")) this.does("end", name, { name });
  }
  // tells: see does.
  async blocks({ name }, tells) {
    if (await confirmIt(`Block @${name}?`, "That ends what you two share now, and they can't ask you again. They aren't told.", "Block")) this.does("block", name, { name }, tells);
  }

  // ---------- letting in a guest: the name first, then the number

  // The computers here that can have guests, and whether they are connected.
  able() {
    const all = this.app.computers().filter((c) => !c.guest);
    return { yes: all.filter((c) => c.link.live && c.shares), away: all.filter((c) => !c.link.live), no: all.filter((c) => c.link.live && !c.shares) };
  }

  lettingIn(name) {
    const who = this.connected.find((x) => x.name === name), { yes, away, no } = this.able(), called = (all) => this.app.calls(all), head = el("h2", { class: "sr", id: "people-h", tabindex: "-1" }, this.title);
    if (this.done?.name === name) return renew(this.page, JSON.stringify(this.done), () => this.isIn(this.done));
    renew(this.page, JSON.stringify([name, !!who, this.said, this.busy, yes.length, away.map((c) => c.name), no.map((c) => c.name)]), () => {
      if (!who) return [head, p(`You aren't connected with @${name}.`), button("Back", () => this.go(""))];
      const field = el("input", { class: "field digits", id: "guest-number", name: "number", inputmode: "numeric", autocomplete: "off", maxlength: "9", "aria-describedby": "guest-how guest-says" });
      const go = el("button", { class: "btn primary lg", type: "submit", disabled: !yes.length, "aria-busy": this.busy ? "true" : null }, this.busy || "Let in"), form = el("form", { novalidate: true, "aria-labelledby": "people-h" }, el("label", { class: "field-label", for: "guest-number" }, `Number on ${name}'s phone`), field, this.line("guest-says"), go);
      field.value = this.number || "";
      field.addEventListener("input", () => { this.number = field.value; });
      form.addEventListener("submit", (e) => { e.preventDefault(); this.lets(who, field.value); });
      return [head, el("p", { id: "guest-how" }, b(name), " opens slash-rc on their phone, taps you under People, and then “Show a number”. Ask them for it yourself, by phone or in person."), form,
        quiet("They come in as a guest. They see nothing until you share a session with them."),
        !yes.length && quiet(away.length ? "None of your computers is connected right now." : "slash-rc on your computers is too old for this. Update it there first."), yes.length > 0 && away.length > 0 && quiet(`Not on ${called(away)}: not connected right now.`), yes.length > 0 && no.length > 0 && quiet(`Not on ${called(no)}: slash-rc is too old there, or this phone doesn't manage it.`)];
    });
  }

  async lets({ id, name }, number) {
    if (this.busy) return;
    const from = Date.now(), given = [], refused = [];
    this.said = ["", false];
    this.busy = "Looking for that phone…";
    this.lettingIn(name);
    let bad = null;
    const give = async ({ signal, guest }, more) => {
      const { yes, away } = this.able();
      this.busy = `Letting ${brief(name, NAME)} in…`;
      this.draw();
      more({ missing: away.map((c) => this.app.called(c)) });
      await Promise.all(yes.map(async (c) => {
        try {
          if (guest.id !== id) throw new Error("the account service names two people by one name");
          const { code } = await c.decisive("POST", "/api/guests", { person: guest.id, user: guest.as });
          if (signal.aborted) return;
          given.push(c);
          more({ codes: [code] });
        } catch (e) {
          refused.push([c, reason(e)]);
          more({ missing: [this.app.called(c)] });
        }
      }));
    };
    try { await this.account.opener({ guest: { of: this.handle, as: name } }).letIn(number, give); } catch (e) { bad = e; }
    // Whether they came with the codes only the computers know, and they say it.
    const came = () => given.filter((c) => c.letIns.some((x) => x.kind === "guest" && x.name === name && x.heard >= from));
    for (const ends = Date.now() + (bad ? 3e3 : THERE_MS); given.length && came().length < given.length && Date.now() < ends;) await pause(LOOK_MS);
    const inside = came(), here = this.at === `in/${name}`;
    this.app.met(inside, name);
    for (const c of inside) this.app.ask(c);
    this.busy = "";
    if (!inside.length) {
      const text = bad ? reason(bad) : refused.length ? refused.map(([c, e]) => `${this.app.calls([c])}: ${e}`).join(" ") : "It was the right number, but that phone hasn't come to any of your computers. Ask for a new one, and type that.";
      if (!here) return toast(`${name} isn't in`, text, { error: true });
      return this.says(text, true, "guest-number");
    }
    this.number = "";
    const not = given.filter((c) => !inside.includes(c));
    this.done = { name, on: this.app.calls(inside), says: [...refused.map(([c, e]) => `Not on ${this.app.calls([c])}: ${e}`), not.length > 0 && `They haven't come to ${this.app.calls(not)} yet.`].filter(Boolean) };
    announce(`${name} was let in as a guest.`);
    if (!here) { this.done = null; return toast(`${name} was let in as a guest`, `On ${this.app.calls(inside)}.`); }
    this.draw();
    $("people-h").focus();
  }

  isIn({ name, on, says }) {
    const { from } = this, over = (go) => () => { this.done = null; go(); };
    return [el("h2", { id: "people-h", tabindex: "-1" }, `${name} is in`), p(`As a guest, on ${on}. They see nothing until you share a session with them.`), says.map((x) => quiet(x)),
      from && button("Share the session", over(() => this.app.share(from.c, from.sid)), "primary"), button("Done", over(() => this.go("")), from ? "" : "primary")];
  }
}
