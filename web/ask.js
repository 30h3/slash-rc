// What a session waits for: permission prompts, plans and questions.
//
// One of them is open, and the others stand below it in a line each. A request can be answered only while this phone is connected and up
// to date with the session, once, and never by itself: a choice that got no answer from the computer isn't repeated. What a request would
// do is shown whole, as plain text, and nothing can be allowed before all of it has been on the screen.
import { layOut, saysAll } from "./markdown.js";
import { describe, gist, inspect } from "./plain.js";
import { announce, el, icon, inView, shortPath } from "./ui.js";
import { outcome, wentOn } from "./words.js";

const ARM_MS = 600; // a card that just appeared, or moved, ignores taps meant for what was there before
const PAGED_MS = 1500; // and longer in the place of "Show the rest", which people tap again and again
const STAYS_MS = 2200, NEXT_MS = 1200; // how long what became of it stays, and how long if another one waits

// Text as it is, with a mark for whatever can't be seen or passes for something else.
export function exact(text) {
  const r = inspect(text);
  const nodes = r.parts.map((p) => (p.kind === "text" ? p.text : el("span", { class: { mark: "mark-hidden", odd: "mark-odd", gap: "mark-gap" }[p.kind], title: p.label }, p.kind === "gap" ? `… ${p.text} …` : p.text)));
  return { nodes, ...r };
}

// A request in a line or two, where it isn't open. Of a file's place the end counts.
export function inShort({ text, code }, n) {
  return el("span", { class: `gist${code ? " computer" : ""}` }, exact(code && /^[~/]\S*$/.test(text) ? shortPath(text, n) : text).nodes);
}

const scrolls = (box) => box.scrollHeight > box.clientHeight + 4 && getComputedStyle(box).overflowY !== "visible";

export class AskDock {
  // answer(record, body): sends it; resolves with { how } or rejects with a LinkError. stop(): stops the session, and says if it did. again(text, id, lost): puts
  // words back into the message box, which were for the request `id`; lost: it was over before they got there. onBox(): what that box is for
  // may have changed (see Card's `box`).
  constructor(root, { answer, stop, again, onSize = () => {}, onBox = () => {} }) {
    Object.assign(this, { root, answer, stop, again, onSize, onBox, cards: new Map(), current: null });
    this.others = el("section", { class: "others", "aria-label": "Other requests" });
    setInterval(() => this.current?.tick(), 1000);
    // Whatever changes the size of this, or of what it stands in, moves the buttons.
    const sizes = new ResizeObserver(() => this.moved());
    for (const box of [root, root.parentElement]) sizes.observe(box);
    document.addEventListener("visibilitychange", () => this.current?.arm(ARM_MS, true));
    document.addEventListener("close", () => this.current?.arm(), true); // a sheet was over it
    new ResizeObserver(() => requestAnimationFrame(() => this.current?.refresh())).observe(document.getElementById("toasts")); // or a notice
    root.addEventListener("scroll", () => this.current?.refresh(), { passive: true, capture: true }); // inside a card, too
    for (const how of ["resize", "scroll"]) visualViewport.addEventListener(how, () => this.moved()); // a keyboard on the screen, or somebody looks closer
  }

  // The rest of it waits for the next frame: a size that changes in answer to a change of size is an error in browsers.
  moved() {
    this.onSize();
    if (this.current) this.current.armed = false;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.current?.arm());
  }

  // The request that is open, unless it has been answered.
  get open() {
    return this.current && !this.current.over ? this.current : null;
  }

  // records: every prompt of the session on screen. ctx: { ready, round, status, project, computer, me, tool: { id, app, who } }. round:
  // counts the connections there have been. me: this phone's id.
  update(records, ctx) {
    this.ctx = ctx;
    const known = new Set(records.map((r) => r.id));
    for (const r of records) {
      let card = this.cards.get(r.id);
      if (card) card.record(r);
      else if (r.state === "open") { // if not, it was over before this phone saw it
        // One that can't be put on the screen mustn't take the others with it.
        try { card = new Card(this, r); } catch { card = new Card(this, { ...r, input: null, unshown: true }); }
        this.cards.set(r.id, card);
        announce(`${card.title} In ${ctx.project}.`);
      }
    }
    for (const [id, card] of this.cards) if (!known.has(id) && !card.over) card.end("computer");
    this.arrange();
    this.current?.refresh();
  }

  // Which one is open: the one that has waited longest, unless somebody chose another.
  arrange() {
    const waiting = [...this.cards.values()].filter((c) => !c.over), was = this.current;
    if (!was || !this.cards.has(was.rec.id)) this.current = waiting[0] || null;
    if (this.current !== was || !this.current?.el.isConnected) {
      const focused = was?.el.contains(document.activeElement);
      was?.el.remove();
      if (this.current) this.root.prepend(this.current.el);
      this.root.scrollTop = 0; // where the one before was scrolled to
      this.current?.arm(ARM_MS, true);
      if (focused) (this.current?.heading || document.getElementById("thread")).focus({ preventScroll: true });
    }
    const others = waiting.filter((c) => c !== this.current), is = others.map((c) => c.rec.id).join();
    if (is !== this.listed) {
      this.listed = is;
      this.others.replaceChildren(el("p", {}, others.length > 1 ? `${others.length} more requests wait` : "One more request waits"), ...others.map((c) => c.row()));
      if (others.length) this.root.append(this.others);
      else this.others.remove();
    }
    this.onBox();
  }

  choose(card) {
    this.current?.el.remove();
    this.current = card;
    this.arrange();
    card.heading.focus({ preventScroll: true });
  }

  // keep: another session is opened, and somebody may come back to this one.
  clear(keep = false) {
    for (const c of this.cards.values()) {
      clearTimeout(c.leaving);
      if (keep && !c.over) c.giveBack();
      c.el.remove();
    }
    this.cards.clear();
    this.current = null;
    this.arrange();
  }

  gone(card) {
    this.cards.delete(card.rec.id);
    this.arrange();
  }
}

class Card {
  constructor(dock, rec) {
    const { tool } = dock.ctx, { ask, id } = rec, whole = !rec.cut && !rec.unshown, questions = ask === "question" && whole ? rec.input.questions : [];
    Object.assign(this, { dock, rec, whole, questions, armed: false, sending: false, over: false, unsure: 0, folds: [], seen: false, reached: 0, laid: "", painted: null, paged: false, warned: false });
    this.about = ask === "question" ? null : describe(rec.tool, rec.input, { ...tool, server: rec.server });
    this.title = ask === "question" ? `${tool.who} has ${questions.length > 1 ? `${questions.length} questions` : "a question"}` : ask === "plan" ? "Start on this plan?" : this.about.title;
    this.heading = el("h2", { id: `ask-${id}`, tabindex: "-1" }, this.title);
    this.asked = el("div", { class: "asked", role: "region", "aria-label": "The request" });
    this.problem = el("p", { class: "error", role: "alert", hidden: true });
    this.words = el("span");
    this.status = el("p", { class: "when" }, el("span", { class: "dot well", "aria-hidden": "true" }), this.words);
    this.actions = el("div", { class: "actions" });
    this.foot = el("div", { class: "foot" }, this.problem, this.status, this.actions);
    this.el = el("section", { class: "ask", "aria-labelledby": `ask-${id}`, data: { pid: id, kind: ask } }, this.heading, this.asked, this.foot);
    if (ask === "question" && whole) this.question();
    else this.permission();
  }

  // One line for it while another request is open. A tap that comes as things move wasn't meant for it.
  row() {
    return el("button", { class: "other", type: "button", onclick: () => this.dock.current.armed && this.dock.choose(this) }, el("b", {}, this.title), inShort(gist(this.rec, this.dock.ctx.tool), 30), icon("chevron"));
  }

  // anew: it wasn't on the screen before.
  arm(ms = ARM_MS, anew = false) {
    if (this.over) return;
    this.armed = false;
    this.until = Math.max(this.until || 0, Date.now() + ms);
    if (anew) this.since = this.until;
    clearTimeout(this.arming);
    this.arming = setTimeout(() => { this.armed = true; this.refresh(); }, this.until - Date.now());
    this.refresh();
  }

  button(cls, what, words, body = { decision: what }) {
    return el("button", { class: `btn ${cls}`, type: "button", data: { d: what }, disabled: true, onclick: () => this.choose(body) }, words);
  }

  // ---- what is asked

  // A question comes here only if it can't be shown.
  permission() {
    const { rec, whole } = this, { tool, project } = this.dock.ctx, plan = rec.ask === "plan", blank = rec.ask === "question", d = this.about || { blocks: [], params: [] };
    let hidden = 0, odd = 0;
    const see = (text) => { const x = exact(text); hidden += x.hidden; odd += x.odd; return x; };
    const flags = [], warn = (...words) => flags.push(el("p", { class: "flag" }, icon("warn", "sign"), el("span", {}, ...words)));
    if (!whole) warn(`This ${blank ? "question" : "request"} ${rec.unshown ? "can't be shown here" : `is too long to show here (${Math.round(rec.cut / 1024)} KB)`}, so it can only be ${blank ? "answered" : "allowed"} at the computer.`);
    for (const n of rec.notes || []) warn(see(n).nodes);
    if (plan && !d.blocks.length) warn(`${tool.who} sent no plan with this request. Read its last reply before you decide.`);
    for (const p of d.params) if (p.warn) warn(see(p.label).nodes, p.text !== "yes" && [": ", see(p.text).nodes]);

    const blocks = d.blocks.map((b) => {
      const x = see(b.text), laid = plan && !x.hidden && !x.odd && layOut(el("div", { class: "plan md" }), b.text, true);
      if (laid && saysAll(laid, b.text)) return laid; // a plan is something to read
      const pre = el("pre", { class: `what fold${b.sign ? ` ${b.sign === "+" ? "add" : "cut"}` : ""}`, role: "group", "aria-label": b.label }, x.nodes.length ? x.nodes : el("span", { class: "mark-gap" }, "empty"));
      this.folds.push({ pre, lines: x.lines });
      return el("div", { class: "block" }, !d.bare && !plan && el("p", { class: "label" }, b.label), pre);
    });
    const code = blocks.filter((b) => b.className === "block");
    const params = d.params.filter((p) => !p.warn).map((p) => el("div", {}, el("dt", {}, see(p.label).nodes), el("dd", p.words ? { class: "words" } : {}, see(p.text).nodes)));
    const where = el("p", { class: "where" }, plan || blank ? "In " : [see(d.tool).nodes, d.server && [" from the ", see(d.server).nodes, " MCP server"], " in "], el("b", {}, project), rec.cwd && [", ", see(rec.cwd).nodes]);
    const by = rec.agent && el("p", { class: "where" }, "Asked by a subagent, ", see(rec.agent).nodes, rec.agentOnly ? ". Deny ends only that one." : ".");
    const rule = rec.rule && !plan && see(rec.rule).nodes;
    if (hidden) warn(`Has ${hidden === 1 ? "a character" : `${hidden} characters`} you couldn't see. ${hidden === 1 ? "It is" : "They are"} marked by number, like `, el("span", { class: "mark-hidden" }, "U+200B"), ".");
    if (odd) warn(`Has ${odd === 1 ? "a character that can pass for another one" : `${odd} characters that can pass for others`}, marked in the text.`);
    this.warned = flags.length > 0;
    this.asked.append(...[flags.length > 0 && el("div", { class: "flags" }, flags), ...blocks.filter((b) => !code.includes(b)), code.length > 0 && el("div", { class: "blocks" }, code), params.length > 0 && el("dl", { class: "params" }, params), where, by].filter(Boolean));

    const deny = this.button("", "deny", plan ? "Keep planning" : "Deny"), leave = (cls) => this.button(cls, "leave", "Answer at the computer");
    if (!whole) {
      this.seen = true;
      return this.actions.append(blank ? this.stopper("btn") : deny, leave("primary")); // most tools have no such answer to a question as Deny
    }
    this.yes = plan ? "Start" : "Allow once";
    this.main = el("button", { class: "btn primary", type: "button", disabled: true, onclick: () => (this.gate ? this.onward() : this.choose({ decision: "allow" })) }, this.yes);
    this.actions.append(deny, this.main);
    if (!rule) return this.foot.append(el("div", { class: "aside" }, leave("text")));
    return this.foot.append(...this.more([this.button("", "session", "Allow for this session"), el("p", { class: "rule" }, "Until the session ends, this also allows ", el("code", {}, rule), "."), leave("")]));
  }

  // The rarer choices, behind a button of their own.
  more(what) {
    const box = el("div", { class: "choices", id: `more-${this.rec.id}`, hidden: true }, what);
    const b = el("button", { class: "btn text", type: "button", "aria-expanded": "false", "aria-controls": box.id }, "More choices");
    b.addEventListener("click", () => {
      const open = box.hidden;
      box.hidden = !open;
      b.textContent = open ? "Fewer choices" : "More choices";
      b.setAttribute("aria-expanded", String(open));
      this.el.toggleAttribute("data-wide", open);
      this.arm();
      if (open) box.scrollIntoView({ block: "end" });
    });
    return [el("div", { class: "aside" }, b), box];
  }

  // ---- a question at a time

  question() {
    const qs = this.questions;
    if (!Array.isArray(qs) || !qs.length) throw new Error("no question");
    this.seen = true;
    Object.assign(this, { at: 0, picked: qs.map(() => new Set()), own: qs.map(() => "") });
    this.pages = qs.map((q, i) => this.page(q, i));
    this.back = el("button", { class: "btn", type: "button", onclick: () => this.turn(this.at - 1) }, "Back");
    this.next = el("button", { class: "btn primary", type: "button", onclick: () => this.turn(this.at + 1) }, "Next");
    this.send = el("button", { class: "btn primary", type: "button", data: { d: "answer" }, disabled: true, onclick: () => this.reply() }, `Send answer${qs.length > 1 ? "s" : ""}`);
    this.actions.append(this.back, this.next, this.send);
    this.foot.append(el("div", { class: "aside" }, this.button("text", "leave", "Answer at the computer"), this.stopper("btn text")));
    this.turn(0);
  }

  stopper(cls) {
    return el("button", { class: cls, type: "button", data: { d: "stop" }, disabled: true, onclick: () => this.stop() }, `Stop ${this.dock.ctx.tool.who}`);
  }

  // Whether it can be answered in one's own words: in the message box, or in a field that hides them.
  typed(q) {
    return q.other !== false || !q.options?.length;
  }

  page(q, i) {
    const { id } = this.rec, options = Array.isArray(q.options) ? q.options : [], many = this.questions.length;
    const opts = options.map((o, j) => {
      const input = el("input", { type: q.multiSelect ? "checkbox" : "radio", name: `q-${id}-${i}` });
      input.addEventListener("change", () => {
        if (!q.multiSelect) { this.picked[i].clear(); this.own[i] = ""; if (secret) secret.value = ""; }
        input.checked ? this.picked[i].add(j) : this.picked[i].delete(j);
        this.refresh();
      });
      const label = el("label", { class: "opt" }, input, el("span", {}, el("b", {}, exact(o.label).nodes), o.description && el("small", {}, exact(o.description).nodes)), o.preview && el("pre", { class: "preview" }, exact(o.preview).nodes));
      label.addEventListener("click", (e) => { if (!this.armed) e.preventDefault(); });
      return { input, label };
    });
    const secret = q.secret && this.typed(q) ? el("input", { class: "field", type: "password", autocomplete: "off", maxlength: "2000", "aria-labelledby": `q-${id}-${i}`, placeholder: "Type your answer" }) : null;
    secret?.addEventListener("input", () => { this.write(i, secret.value); this.refresh(); });
    const said = el("span"), own = el("p", { class: "own", hidden: true }, said, el("button", { class: "btn text", type: "button", onclick: () => { const text = this.own[i]; this.write(i, ""); this.refresh(); this.dock.again(text, id); document.getElementById("input").focus(); } }, "Change"));
    const head = [many > 1 && `${i + 1} of ${many}`, q.header && exact(q.header).nodes].filter(Boolean);
    const box = el("div", { class: "q", role: "group", "aria-labelledby": `q-${id}-${i}` }, head.length > 0 && el("p", { class: "qhead" }, head.length > 1 ? [head[0], ": ", head[1]] : head),
      el("p", { class: "qtext", id: `q-${id}-${i}` }, exact(q.question).nodes, q.multiSelect && el("span", { class: "muted" }, " Choose any that apply.")),
      el("div", { class: "opts" }, opts.map((o) => o.label), secret, own));
    return { box, show: () => { for (const [j, o] of opts.entries()) o.input.checked = this.picked[i].has(j); own.hidden = !this.own[i] || !!secret; said.replaceChildren(...exact(this.own[i]).nodes); } };
  }

  // One's own words for question `i`. Where one answer is wanted, they take the place of what was chosen.
  write(i, text) {
    this.own[i] = text;
    if (text.trim() && !this.questions[i].multiSelect) this.picked[i].clear();
  }

  // Words from the message box are the answer to the question that is on the screen. On the last one, everything goes.
  say(text) {
    this.write(this.at, text);
    if (this.at < this.questions.length - 1) return this.turn(this.at + 1);
    this.refresh();
    return this.reply(true);
  }

  answered(i) {
    return this.picked[i].size > 0 || !!this.own[i].trim();
  }

  // An answer in one's own words that didn't get there goes back into the message box. What nobody should read doesn't.
  giveBack(lost = false) {
    const words = (this.own || []).filter((w, i) => w.trim() && !this.questions[i].secret).join("\n\n");
    this.own = this.own?.map(() => "");
    if (words) this.dock.again(words, this.rec.id, lost);
  }

  turn(to) {
    this.at = to;
    this.asked.replaceChildren(this.pages[to].box);
    this.asked.scrollTop = 0;
    this.arm();
    if (this.questions.length > 1 && this.el.contains(document.activeElement)) this.heading.focus({ preventScroll: true });
  }

  reply(typed = false) {
    return this.choose({ choices: this.questions.map((_, i) => ({ picked: [...this.picked[i]].sort((a, b) => a - b), other: this.own[i].trim() })) }, typed);
  }

  // ---- what has been on the screen

  // What there is to do before this can be allowed; "" once all of it has been on the screen, and as long as nobody knows (see count).
  get gate() {
    if (!this.folds.length) return this.gated && !this.seen ? "Show the rest" : "";
    const { lines } = this.folds[0];
    return this.folds.length > 1 || lines < 3 ? "Show all of it" : `Show all ${lines} lines`;
  }

  look() {
    if (!this.drawn) return;
    const box = [this.asked, this.el, this.dock.root].find(scrolls);
    this.el.toggleAttribute("data-more", box === this.asked && box.scrollHeight - box.scrollTop - box.clientHeight > 4);
    if (box === this.asked) this.asked.tabIndex = 0; // so that it can be scrolled with a keyboard
    else this.asked.removeAttribute("tabindex");
    if (this.seen) return;
    this.folds = this.folds.filter(({ pre }) => pre.scrollHeight > pre.clientHeight + 4 || void pre.classList.remove("fold"));
    this.again = true;
    this.counting ||= requestAnimationFrame(() => this.count());
  }

  get drawn() {
    return !this.over && this.asked.clientHeight > 0 && document.visibilityState === "visible";
  }

  // What has been on the screen. It is measured when the browser is about to paint, and counts a frame later, if everything still has the same
  // size: at any other time the rest of the page may not have taken its room yet, and what is measured is never painted.
  count() {
    this.counting = 0;
    const was = this.painted, is = this.painted = this.drawn && !this.seen && !document.querySelector("dialog[open]") ? this.window() : null;
    if (!is) return;
    const still = was?.sizes === is.sizes, { again } = this;
    this.again = false;
    if (still) this.saw({ ...was, covered: was.covered || is.covered });
    if (this.seen || (still && !again)) this.painted = null;
    else this.counting ||= requestAnimationFrame(() => this.count());
  }

  saw({ all, laid, covered, from, to }) {
    if (laid !== this.laid) Object.assign(this, { laid, reached: 0 }); // it was laid out anew
    if (!covered && from <= this.reached + 1) this.reached = Math.max(this.reached, to); // what somebody jumps over hasn't been there
    const { gated } = this;
    this.seen = !this.folds.length && this.reached >= all - 2;
    this.gated ||= !this.seen;
    if (this.seen && gated) {
      this.arm(this.paged ? PAGED_MS : ARM_MS);
      announce(`That was all of it. The button is “${this.yes}” now.`);
    } else if (this.seen || !gated) this.refresh();
  }

  // What is asked is `all` pixels high, and of that the part between `from` and `to` is on the screen: neither scrolled away, nor under a
  // keyboard, nor outside of what somebody looks at closely. laid: how it is laid out; sizes: that, and how much room there is for it.
  // covered: a notice lies over it, or the button that goes to the end of the conversation.
  window() {
    const [top, bottom] = [this.asked.firstElementChild.getBoundingClientRect().top, this.asked.lastElementChild.getBoundingClientRect().bottom];
    const view = inView(), boxes = [this.asked, this.el, this.dock.root], all = bottom - top, edges = [...boxes.map((b) => b.getBoundingClientRect()), view];
    const laid = `${this.asked.clientWidth}x${Math.round(all)}`, from = Math.max(...edges.map((e) => e.top)), to = Math.min(...edges.map((e) => e.bottom));
    const covered = [...document.querySelectorAll(".toast, .jump:not([hidden])")].some((n) => { const b = n.getBoundingClientRect(); return b.top < to && b.bottom > from; });
    return { all, laid, covered, sizes: [laid, ...boxes.map((b) => b.clientHeight), Math.round(view.bottom - view.top)].join(), from: from - top, to: to - top };
  }

  // Shows more of it: what is folded away, or the next part of what hasn't been on the screen, a few lines before it included.
  onward() {
    const { from, covered } = this.window();
    if (covered) for (const t of document.querySelectorAll(".toast")) t.remove();
    if (this.folds.length) {
      const [{ pre }] = this.folds, above = pre.getBoundingClientRect().bottom - this.asked.firstElementChild.getBoundingClientRect().top;
      for (const f of this.folds) f.pre.classList.remove("fold");
      this.folds = [];
      Object.assign(this, { laid: this.window().laid, reached: Math.min(this.reached, above) }); // up to there it is as it was
    } else {
      this.paged = true;
      const box = [this.asked, this.el, this.dock.root].find(scrolls);
      if (!box) this.heading.scrollIntoView({ block: "start" }); // it fits, and only the view of it is too close
      else {
        const { top, bottom } = inView(), room = Math.min(box.clientHeight, bottom - top), line = Number.parseFloat(getComputedStyle(this.asked.querySelector(".what") || this.asked).lineHeight) || 24;
        box.scrollBy(0, this.reached - from - Math.min(Math.max(room * 0.15, line * 1.5), room / 2)); // a line that the edge cut in two is whole then
      }
    }
    this.refresh();
  }

  // ---- answering

  // Sends a choice, once. Resolves with what became of it, or with null if it didn't count. typed: it comes from the message box.
  async choose(body, typed = false) {
    if (!(typed ? this.told : this.can) || (/^(allow|session)$/.test(body.decision) && !this.seen)) return null;
    this.sending = true;
    this.problem.hidden = true;
    this.refresh();
    try {
      const r = await this.dock.answer(this.rec, body);
      this.sending = false;
      this.end(r.how, { mine: true });
      return r.how;
    } catch (e) {
      this.sending = false;
      if (e.code === "resolved") this.end(e.data?.how || "computer");
      else if (e.code === "gone" || e.code === "expired") this.end(e.code === "expired" ? "expired" : "computer");
      else {
        this.unsure = e.unsure ? this.dock.ctx.round : 0;
        this.problem.textContent = e.unsure ? "No answer from your computer, so it isn't clear whether your choice arrived. This phone is checking." : e.message;
        this.problem.hidden = false;
        this.refresh();
      }
      return null;
    }
  }

  // Stops the session, and with it what it asks. Until the computer has said that this is over, words can't go: they would still be an answer.
  async stop() {
    if (!this.can) return;
    this.sending = true;
    this.refresh();
    const open = () => { this.sending = false; this.refresh(); };
    if (await this.dock.stop()) setTimeout(open, STAYS_MS);
    else open();
  }

  get can() {
    return this.armed && this.free;
  }
  // The message box doesn't move with the card, so all it has to wait for is that somebody has seen the card.
  get told() {
    return Date.now() >= this.since && this.free;
  }
  // Whether what somebody begins to write now is about this. While a choice of theirs is on its way, it is about what comes after that.
  get wanted() {
    return Date.now() >= this.since && !this.sending;
  }
  get free() {
    return this.there && !this.sending;
  }
  get there() {
    return this.dock.ctx.ready && !this.over && !this.unsure;
  }

  // What the message box is for while this is open: { to, hint, line }. `line` says what sending does. to: "deny" (and say what to do
  // instead), "answer", or "" where words are no answer.
  get box() {
    const { who } = this.dock.ctx.tool, { ask, agentOnly } = this.rec;
    if (ask !== "question") return { to: "deny", hint: `Tell ${who} what to do instead`, line: ask === "plan" ? `Sending this turns the plan down and tells ${who} this.` : `Sending this denies the ${agentOnly ? "subagent's " : ""}request and tells ${who} this.` };
    if (!this.whole) return { to: "", hint: "Answer at the computer", line: `This question can't be answered here. ${who} waits for an answer at the computer.` };
    const q = this.questions[this.at];
    if (q.secret) return { to: "", hint: "Answer above", line: "Answer above, where nobody can read what you type." };
    if (!this.typed(q)) return { to: "", hint: "Choose above", line: "This question takes only the answers above." };
    const [one] = this.picked[this.at];
    return { to: "answer", hint: q.options?.length ? "Or answer in your own words" : "Type your answer", line: `Sending this answers the question${one === undefined ? " above" : q.multiSelect ? ", together with what you chose" : `, instead of “${String(q.options[one].label).slice(0, 60)}”`}.` };
  }

  // The computer's own word on this prompt.
  record(rec) {
    this.rec = rec.state === "open" ? this.rec : { ...this.rec, ...rec };
    if (rec.state !== "open") {
      const mine = this.how ? this.mine : !!rec.by?.id && rec.by.id === this.dock.ctx.me;
      this.end(rec.how, { mine, by: rec.by, sure: rec.sure });
    } else if (this.unsure && this.dock.ctx.ready && this.dock.ctx.round > this.unsure) {
      // Still open on a new connection: the choice never arrived, and the computer won't take it any more.
      this.unsure = 0;
      this.problem.textContent = "Your choice didn't reach the computer. Choose again.";
      this.problem.hidden = false;
    }
  }

  refresh() {
    if (this.over || !this.el.isConnected) return;
    this.look();
    const { gate } = this;
    if (this.main) {
      this.main.dataset.d = gate ? "more" : "allow";
      this.main.classList.toggle("primary", !!gate || !this.warned);
      if (this.main.textContent !== (gate || this.yes)) this.main.textContent = gate || this.yes;
    }
    if (this.pages) {
      const last = this.at === this.pages.length - 1;
      this.pages[this.at].show();
      this.back.hidden = this.at === 0;
      this.next.hidden = last;
      this.next.disabled = !this.answered(this.at);
      this.send.hidden = !last;
    }
    for (const b of this.el.querySelectorAll("button[data-d]")) {
      const { d } = b.dataset, show = d === "more"; // that needs no connection
      b.disabled = !show && (!this.there || (d === "session" && !this.seen) || (d === "answer" && !this.questions.every((_, i) => this.answered(i))));
      b.setAttribute("aria-disabled", String(!show && !(this.can && (d !== "allow" || this.seen)))); // a short wait leaves the focus where it is
      if (this.sending) b.setAttribute("aria-busy", "true");
      else b.removeAttribute("aria-busy");
    }
    this.tick();
    this.dock.onBox();
  }

  tick() {
    if (this.over) return;
    const { ready, status, computer } = this.dock.ctx, { ask, alone, expires } = this.rec, left = expires - Date.now();
    const soon = left < 5 * 60e3 ? ` You can answer here for another ${Math.max(0, Math.floor(left / 60e3))}:${String(Math.max(0, Math.floor((left % 60e3) / 1000))).padStart(2, "0")}.` : "";
    const words = this.sending ? "Sending your choice…"
      : ready ? `Connected to ${computer}.${ask === "question" && !this.whole ? "" : ` ${alone ? "It asks there once somebody uses it." : "It asks there too: the first answer counts."}${soon}`}`
        : `${status} ${alone ? "The computer asks this once somebody uses it." : "The computer is still asking."}`;
    this.status.dataset.live = ready ? "yes" : "no";
    if (this.words.textContent !== words) this.words.textContent = words;
  }

  // Shows what became of it, then goes.
  end(how, { mine = false, by, sure = true } = {}) {
    if (this.over && this.how === how && this.sure === sure) return;
    const corrected = this.over && this.how !== how, late = corrected && this.mine && this.how !== "left";
    Object.assign(this, { over: true, how, sure, mine: mine || this.mine });
    this.onEnd?.();
    this.onEnd = null;
    if (!this.mine || !/^(answered|left)$/.test(how)) this.giveBack(true);
    if (this.dock.current !== this) return this.dock.gone(this);
    const good = /^(allowed|answered)/.test(how), bad = /^(denied|stopped)/.test(how);
    const words = how === "timeout" ? `${outcome(how)}. ${wentOn(this.dock.ctx.tool.who, this.rec.after)}${late ? ". Your answer came too late" : ""}`
      : corrected ? `${outcome(how, by?.name, by?.app)}${how === "expired" ? ". Your answer came too late" : ", before your answer arrived"}` : this.mine ? outcome(how) : outcome(how, by?.name, by?.app);
    const here = this.el.contains(document.activeElement);
    this.el.replaceChildren(this.heading, el("p", { class: `ack ${good ? "good" : bad ? "bad" : ""}` }, icon(good ? "check" : bad ? "cross" : "computer"), el("span", {}, words)));
    announce(words);
    this.el.dataset.over = "yes";
    this.el.removeAttribute("data-wide");
    if (here) this.heading.focus({ preventScroll: true }); // the focus was on a button that has gone
    this.dock.arrange();
    clearTimeout(this.leaving);
    this.leaving = setTimeout(() => this.dock.gone(this), corrected || how === "timeout" ? 6000 : this.dock.cards.size > 1 ? NEXT_MS : STAYS_MS);
  }
}
