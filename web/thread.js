// The conversation on screen. Nodes are kept by id and only what changed is touched, so catching up after a reconnect
// neither rebuilds the page nor moves what you were reading.
import { beginning, layOut } from "./markdown.js";
import { announce, el, icon, order, time } from "./ui.js";
import { ideaSays } from "./share.js";
import { atWork, decided, lasted, nameOf, onTheWay, orderSays, outcome, steps, thought, went } from "./words.js";

const WAITING = {
  sending: "Sending…",
  accepted: "Sending…",
  queued: "Waiting for the session",
  handed: "Handing it to %app…",
  sent: "Sent",
  failed: "%app didn't take it.",
  unknown: "Not confirmed: it may have reached %who. Check above before you send it again.",
  unsure: "No answer from your computer. Checking whether it arrived…",
  notsent: "Not sent: it didn't reach your computer.",
  maybe: "Not confirmed: this session was reloaded, and %who may already have it. Check above before you send it again.",
};
const AGAIN = new Set(["failed", "unknown", "notsent", "maybe"]);

// Where a message came from, if it wasn't typed at the computer.
const FROM = { phone: "from a phone", chat: "from a chat app", peer: "from another session" };

export class Thread {
  // act(what, id): "older", "output", "resend", "discard"; the last two resolve with whether that is done. figures(pictures, as, had): what shows them.
  // all(n, rec): fills `n` with everything that one record of the tool shows (see Shown).
  constructor(root, { act, jump, figures, all }) {
    Object.assign(this, { root, act, jump, figures, all, stick: true, height: 0 });
    this.nodes = new Map(); // id -> { el, rec }
    this.runs = new Set(); // the lines for steps that follow each other
    this.busy = new Set(); // ids of messages of which a button was tapped, until that has failed
    this.top = el("p", { class: "older", hidden: true });
    this.tool = { app: "", who: "" }; // the one the session runs in
    this.empty = el("p", { class: "older", hidden: true });
    this.more = el("button", { class: "btn", type: "button", onclick: () => this.act("older") }, "Earlier messages");
    this.live = el("p", { class: "live", hidden: true }, el("span", { class: "dot busy", "aria-hidden": "true" }), el("span", { "aria-hidden": "true" }), el("span", { class: "sr" }));
    root.append(this.top, this.empty, this.live);
    root.addEventListener("scroll", () => this.place(), { passive: true });
    root.addEventListener("toggle", () => this.place(), true); // a line was opened to be read
    jump.addEventListener("click", () => this.toEnd());
    // A card or the keyboard took some room, or gave it back.
    new ResizeObserver(() => this.stay()).observe(root);
    this.sizes = new ResizeObserver((all) => { for (const { target: row } of all) { row.wide = 0; row.isConnected ? this.newest(row) : this.sizes.unobserve(row); } });
  }

  // The room for it changed. What showed the end goes on showing it.
  stay() {
    this.height = this.root.clientHeight;
    if (this.stick) this.toEnd();
    else this.place();
  }

  place() {
    // Only scrolling leaves the end; a change of size, which can come first, doesn't.
    if (this.root.clientHeight === this.height) this.stick = this.root.scrollHeight - this.root.scrollTop - this.height < 80;
    this.jump.hidden = this.stick || this.height < 90; // beside a long request there may be no room for it
  }

  toEnd() {
    this.stick = true;
    this.root.scrollTop = this.root.scrollHeight;
    this.jump.hidden = true;
  }

  // The first thing in view and where it sits, to put it back there after a change above it.
  anchor() {
    if (this.stick) return null;
    const top = this.root.getBoundingClientRect().top;
    for (const n of this.root.children) {
      const r = n.getBoundingClientRect();
      if (r.bottom > top && !n.hidden && n !== this.top) return { n, at: r.top };
    }
    return null;
  }

  restore(a) {
    if (!a) return this.toEnd();
    if (a.n.isConnected) this.root.scrollTop += a.n.getBoundingClientRect().top - a.at;
    this.place();
  }

  // The tool the session runs in, for what is said about it here. guest: on the phone of somebody who watches, whose session it is and who that is: { owner, me }.
  names(tool, guest = null) {
    this.tool = tool;
    this.guest = guest;
    this.empty.textContent = `Nothing here yet. Messages appear as ${tool.who} works.`;
  }

  clear() {
    for (const { el: n } of this.nodes.values()) n.remove();
    for (const run of this.runs) this.drop(run);
    this.nodes.clear();
    this.runs.clear();
    this.at(null);
    this.stick = true;
  }

  // records: the whole conversation in order; `put`: those that changed (null: all). `quiet`: say nothing to screen readers.
  // begins: what stands at the very beginning, if there is something to say.
  show(records, { put = null, older = false, quiet = false, begins = "" } = {}) {
    const keep = this.anchor();
    const ids = new Set(records.map((r) => r.id));
    for (const [id, { el: n }] of this.nodes) if (!ids.has(id)) { n.remove(); this.nodes.delete(id); }
    const changed = put && new Set(put.map((r) => r.id));
    for (const rec of records) {
      let had = this.nodes.get(rec.id);
      if (had && changed && !changed.has(rec.id)) continue;
      if (had && same(had.rec, rec)) { had.rec = rec; continue; }
      if (had && had.rec.kind !== rec.kind) { // a step turned out to be something that the tool shows
        this.away(had.el);
        had = null;
      }
      const n = had?.el || (rec.kind === "tool" || rec.thought ? line(rec.kind === "tool" ? "step" : "thought") : el("div"));
      n.dataset.id = rec.id;
      this.nodes.set(rec.id, { el: n, rec });
      this.paint(n, rec, had?.rec);
      if (!quiet && rec.kind === "assistant" && !rec.thought && rec.text !== had?.rec.text) announce(`${this.tool.who}: ${rec.text.slice(0, 200)}`);
      if (!quiet && rec.kind === "shown" && !had) announce(`${this.tool.who} shows ${[rec.page?.title, ...(rec.files || []).map((f) => f.name), rec.text?.slice(0, 200)].filter(Boolean).join(", ")}`);
    }
    this.layout(records);
    this.running = records.some((r) => r.kind === "tool" && r.state === "running");
    this.top.hidden = !older && !begins;
    this.top.replaceChildren(older === "more" ? this.more : begins || "Earlier messages are on your computer.");
    this.more.disabled = false;
    this.empty.hidden = records.length > 0;
    this.restore(keep);
  }

  // Puts the nodes in order. Steps that follow each other are one line, which stays the same one when more of them come in at either end. What they
  // looked at stands right behind it, whether that line is open or not.
  layout(records) {
    const want = [], used = new Set();
    let calls = null;
    const place = () => {
      if (!calls) return;
      const own = calls.map((r) => this.nodes.get(r.id).el), run = own.map((n) => n.run).find((x) => x && !used.has(x)) || line("calls");
      used.add(run);
      for (const n of own) n.run = run;
      order(run.body, own);
      this.sum(run, calls, own[0]);
      const looked = calls.flatMap((r) => r.pictures || []);
      if (looked.length) run.row = this.figures(looked, "looked", run.row);
      else if (run.row) {
        this.away(run.row);
        run.row = null;
      }
      want.push(run, ...(run.row ? [run.row] : []));
      calls = null;
    };
    for (const rec of records) {
      if (rec.kind === "tool") { (calls ??= []).push(rec); continue; }
      place();
      want.push(this.nodes.get(rec.id).el);
    }
    place();
    for (const run of this.runs) if (!used.has(run)) this.drop(run);
    this.runs = used;
    order(this.root, [...want, this.live], 2);
    for (const { row } of used) if (row) this.newest(row);
  }

  drop(run) {
    this.away(run);
    if (run.row) this.away(run.row);
  }

  // Takes one out. Whoever was there with the keyboard goes on from the conversation, and not from the top of the page.
  away(n) {
    const focused = n.contains(document.activeElement);
    n.remove();
    if (focused) this.root.focus({ preventScroll: true });
  }

  // The newest end of a row that scrolls sideways shows, until somebody has moved it.
  newest(row) {
    if (row.ends === undefined) {
      row.ends = true;
      row.addEventListener("scroll", () => { if (row.scrollWidth === row.wide) row.ends = row.scrollLeft + row.clientWidth > row.scrollWidth - 20; }, { passive: true });
      this.sizes.observe(row); // also from nothing to something, once it is on the screen
    }
    if (row.ends && row.scrollWidth !== row.wide) row.scrollLeft = row.scrollWidth;
    row.wide = row.scrollWidth;
  }

  // A line that stands for one step opens to what that shows. If it is open when the next one comes in, both of them stay open.
  sum(run, calls, first) {
    const solo = calls.length === 1;
    if (solo) first.open = true;
    else if (run.classList.contains("solo")) first.open = run.open;
    run.classList.toggle("solo", solo);
    say(run, steps(calls, false), solo ? null : steps(calls, true));
  }

  paint(n, rec, was) {
    if (rec.thought) {
      if (rec.text === was?.text) return;
      layOut(n.body, rec.text).classList.add("md");
      const begins = beginning(n.body);
      say(n, thought(begins, false), thought(begins, true));
    } else if (rec.kind === "assistant") {
      n.className = "msg assistant md";
      if (rec.text !== was?.text) layOut(n, rec.text);
    } else if (rec.kind === "user") {
      n.className = `msg user${rec.via === "peer" ? " peer" : ""}`;
      const { guest } = this, me = guest && rec.author === guest.me;
      n.classList.toggle("passed", !!rec.author);
      const from = rec.author ? `${me ? "you" : nameOf(rec.author, 60)}, sent on by ${guest?.owner || "you"}` : guest ? guest.owner : FROM[rec.via] || "typed at the computer";
      n.replaceChildren(this.pics(n, rec), rec.text, el("span", { class: "meta" }, `${from}${rec.ts ? ` · ${time(rec.ts)}` : ""}`));
    } else if (rec.kind === "tool") this.call(n, rec);
    else if (rec.kind === "shown") {
      n.className = "msg shown";
      this.all(n, rec);
    } else if (rec.kind === "turn") {
      n.className = "turn";
      // `helpers`: its subagents work in the background and go on.
      n.textContent = rec.interrupted ? `Stopped${rec.helpers ? ". Its subagents go on." : ""}` : `${rec.helpers ? "Subagents still work" : "Done"}${rec.ms ? ` · ${lasted(rec.ms)}` : ""}`;
    } else if (rec.kind === "note") {
      n.className = "turn";
      n.textContent = rec.text;
    } else if (rec.kind === "msg") this.waiting(n, rec);
    else if (rec.kind === "order") this.ordered(n, rec);
    else if (rec.kind === "idea") {
      n.className = `msg user ${["sending", "open"].includes(rec.state) ? "queued" : "passed"}`;
      n.replaceChildren(rec.text, el("span", { class: "meta" }, ideaSays(rec, this.guest?.owner)), rec.state === "open" ? el("span", { class: "acts" }, el("button", { class: "btn", type: "button", disabled: this.busy.has(rec.id), onclick: () => this.tapped("unsuggest", rec.id, rec.id.slice(5)) }, "Take back")) : "");
    } else if (rec.kind === "ask") {
      const owner = this.guest?.owner || "Somebody", what = { question: "asks a question", plan: "has a plan ready" }[rec.ask] || "asks for permission";
      n.className = "turn";
      n.textContent = rec.state === "open" ? `${this.tool.who} ${what}. ${owner} ${rec.ask === "question" ? "answers it" : "decides"}.` : `${this.tool.who} ${what.replace("asks", "asked").replace("has", "had")} · ${outcome(rec.how)}`;
    }
  }

  // An order from a phone, and what a command wrote.
  ordered(n, rec) {
    const { on, bad, words } = orderSays(rec);
    n.className = "ordered";
    n.replaceChildren(el("p", { class: `turn${bad ? " bad" : ""}` }, on && el("span", { class: "dot busy", "aria-hidden": "true" }), words), rec.text ? layOut(el("div", { class: "wrote md", tabindex: "0", role: "group", "aria-label": `What /${rec.name} wrote` }), rec.text) : "");
  }

  // A step. Opened, it shows what it looked at, the call itself, whatever its words said, and what came out.
  call(n, rec) {
    say(n, steps([rec], false));
    const pre = (rec.out || !rec.pictures) && el("pre", { tabindex: "0" }, rec.out || (rec.state === "running" ? "No output yet." : "No output."));
    const more = rec.more > 0 && el("button", { class: "btn", type: "button" }, "Show all output");
    if (more) {
      more.addEventListener("click", async () => {
        more.disabled = true;
        const full = await this.act("output", rec.id);
        if (full === null) more.disabled = false;
        else { pre.textContent = full; more.remove(); }
      });
    }
    n.body.replaceChildren(this.pics(n, rec, "shown"), el("div", { class: "ran" }, el("p", {}, el("span", { class: "tname" }, rec.name), rec.summary && el("span", { class: "tsum" }, rec.summary)), pre), went(rec) !== "stopped" && rec.decided ? el("p", { class: "by" }, decided(rec)) : "", more || "");
  }

  // Its pictures, above its words. They stay the same nodes while anything else about it changes.
  pics(n, { pictures = [] }, as = "given") {
    return (n.pictures = pictures.length ? this.figures(pictures, as, n.pictures || null) : "");
  }

  waiting(n, rec) {
    const bad = AGAIN.has(rec.state), early = rec.carried !== undefined;
    n.className = `msg user ${bad ? "failed" : "queued"}`;
    const button = (what, words) => el("button", { class: "btn", type: "button", disabled: this.busy.has(rec.id), onclick: () => this.tapped(what, rec.id) }, words);
    n.replaceChildren(this.pics(n, rec), rec.text, el("span", { class: "meta" }, bad && icon("warn", "sign"), el("span", {}, early ? onTheWay(rec.carried, rec.pictures.length) : `${rec.author ? `From ${rec.author} · ` : ""}${WAITING[rec.state] || rec.state}`.replace("%app", this.tool.app).replace("%who", this.tool.who))),
      bad ? el("span", { class: "acts" }, button("resend", "Send again"), button("discard", "Remove")) : rec.state === "queued" || early ? el("span", { class: "acts" }, button("discard", "Take it back")) : "");
  }

  // A button of a message. All of them are off until that is done, also when they are drawn anew meanwhile: "Remove" can't call back a "Send again"
  // that is on its way. Once it is done the message goes.
  async tapped(what, id, about = id) {
    const off = (is) => { for (const b of this.nodes.get(id)?.el.querySelectorAll(".acts .btn") || []) b.disabled = is; };
    this.busy.add(id);
    off(true);
    if (await this.act(what, about)) return;
    this.busy.delete(id);
    off(false);
  }

  // What the session is at, for the last line: { turn, began, helpers }, or null if it isn't at work, or nobody can tell. turn: whether one is
  // running, or only subagents go on. began: when it did, by this phone's clock, or null if the computer doesn't know. works: for as long as it
  // does, a screen reader hears that once.
  at(now, works = false) {
    if (!works) this.told = false;
    this.now = now && { ...now, running: this.running };
    this.live.hidden = !now;
    this.tick();
    if (this.stick) this.toEnd();
    if (!now || this.told) return;
    this.told = true;
    announce(this.live.lastChild.textContent);
  }

  // The time counts on by itself.
  tick() {
    clearTimeout(this.clock);
    if (!this.now) return;
    const { began } = this.now, ms = began === null ? null : Math.max(0, Date.now() - began), { words, aloud } = atWork({ ...this.now, ms }, this.tool.who), [, shown, heard] = this.live.children, longer = shown.textContent.length !== words.length;
    if (shown.textContent !== words) shown.textContent = words;
    if (heard.textContent !== aloud) heard.textContent = aloud;
    if (longer && this.stick) this.toEnd(); // it may take a second line now
    if (began !== null) this.clock = setTimeout(() => this.tick(), 1000 - (ms % 1000));
  }
}

// One quiet line, and what it opens to.
function line(what) {
  const n = el("details", { class: `line ${what}` });
  n.body = el("div", { class: "in" });
  n.append(el("summary", {}, "", icon("chevron", "chev")), n.body);
  return n;
}

// What the line says: a sign, its words, and right behind them the sign that it opens. shut and open: what it says then, if that differs. Only
// what changed is touched, so whoever is on it with a keyboard stays there, and the dot of one that runs goes on as it did.
function say(n, shut, open = null) {
  const is = JSON.stringify([shut, open]), at = n.firstChild;
  if (n.says === is) return;
  n.says = is;
  if (n.sign?.state !== shut.sign) {
    n.sign?.remove();
    n.sign = shut.sign ? Object.assign(signOf(shut.sign), { state: shut.sign }) : null;
    if (n.sign) at.prepend(n.sign);
  }
  for (const old of at.querySelectorAll(":scope > .says")) old.remove();
  const words = ({ aloud, alarm, bad, words, code }, cls) => el("span", { class: `says ${cls}` }, aloud && el("span", { class: "sr" }, `${aloud}, `), alarm && el("span", { class: bad ? "bad" : "" }, `${alarm}${words || code ? " · " : ""}`), words && el("bdi", {}, words), code && [" ", el("span", { class: "tsum" }, code)]);
  at.lastChild.before(...(open ? [words(shut, "shut"), words(open, "opened")] : [words(shut, "")]));
}

const signOf = (state) => (state === "running" ? el("span", { class: "dot busy", "aria-hidden": "true" }) : icon({ error: "cross", stopped: "stop" }[state] || "check", `mark ${state}`));

// The same thing on screen; where it sits and when it last changed don't show.
const same = (a, b) => a === b || JSON.stringify({ ...a, o: 0, c: 0 }) === JSON.stringify({ ...b, o: 0, c: 0 });
