// The cards for what a session is waiting on: permission prompts, plans and questions.
//
// A card can be answered only while this phone is connected and up to date with the session, once, and never by itself:
// a choice that got no answer from the computer isn't repeated. What a request would do is shown whole, as plain text.
import { describe, inspect } from "./plain.js";
import { announce, el, icon } from "./ui.js";
import { outcome, wentOn } from "./words.js";

const ARM_MS = 600; // a card that just appeared, or moved, ignores taps meant for what was there before

function exact(text) {
  const r = inspect(text);
  const nodes = r.parts.map((p) => (p.kind === "text" ? p.text : el("span", { class: p.kind, title: p.label }, p.kind === "odd" ? p.text : p.kind === "gap" ? `⋯ ${p.text} ⋯` : p.text)));
  return { nodes, ...r };
}

export class AskDock {
  // answer(record, body): sends it; resolves with { how } or rejects with a LinkError.
  constructor(root, { answer, onSize = () => {} }) {
    Object.assign(this, { root, answer, onSize });
    this.cards = new Map();
    setInterval(() => { for (const c of this.cards.values()) c.tick(); }, 1000);
    // Whatever changes the size of this, or of what it stands in, moves the buttons.
    const sizes = new ResizeObserver(() => this.moved());
    for (const box of [root, root.parentElement]) sizes.observe(box);
  }

  moved() {
    for (const c of this.cards.values()) c.arm();
  }

  // records: every prompt of the session on screen. ctx: { ready, round, status, project, tool: { id, app, who } }. round: counts
  // the connections there have been.
  update(records, ctx) {
    this.ctx = ctx;
    const known = new Set(records.map((r) => r.id));
    for (const r of records) {
      let card = this.cards.get(r.id);
      if (!card) {
        if (r.state !== "open") continue; // it was over before this phone saw it
        // One that can't be put on the screen mustn't take the others with it.
        try { card = new Card(this, r); } catch { card = new Card(this, { ...r, ask: "permission", input: null, unshown: true }); }
        this.cards.set(r.id, card);
        this.root.append(card.el);
        this.moved();
        announce(`${card.title} in ${ctx.project}.`);
      } else card.record(r);
      card.refresh();
    }
    for (const [id, card] of this.cards) if (!known.has(id) && !card.over) card.end("computer");
    this.onSize();
  }

  clear() {
    for (const c of this.cards.values()) c.el.remove();
    this.cards.clear();
    this.onSize();
  }

  gone(card) {
    const focused = card.el.contains(document.activeElement);
    card.el.remove();
    this.cards.delete(card.rec.id);
    this.moved();
    if (focused) document.getElementById("thread").focus({ preventScroll: true });
    this.onSize();
  }
}

class Card {
  constructor(dock, rec) {
    Object.assign(this, { dock, rec, armed: false, sending: false, over: false, unsure: 0 });
    const { tool } = dock.ctx;
    this.title = rec.ask === "question" ? `${tool.who} has ${rec.input?.questions?.length > 1 ? "questions" : "a question"}` : rec.ask === "plan" ? "Start on this plan?" : `Allow ${describe(rec.tool, null, tool).tool}?`;
    this.status = el("p", { class: "when" });
    this.problem = el("p", { class: "error", role: "alert", hidden: true });
    this.el = el("section", { class: "ask", "aria-labelledby": `ask-${rec.id}`, data: { pid: rec.id, kind: rec.ask } }, el("h2", { id: `ask-${rec.id}` }, this.title));
    if (rec.ask === "question") this.question();
    else this.permission();
    this.el.append(this.problem, this.status);
    this.arm();
  }

  arm() {
    if (this.over) return;
    this.armed = false;
    clearTimeout(this.arming);
    this.arming = setTimeout(() => { this.armed = true; this.refresh(); }, ARM_MS);
    this.refresh();
  }

  // ---- what is asked

  permission() {
    const { rec } = this, { tool } = this.dock.ctx;
    const d = describe(rec.tool, rec.input, { ...tool, server: rec.server });
    const fact = (k, v) => v && el("div", {}, el("dt", {}, k), el("dd", {}, exact(v).nodes));
    this.el.append(el("dl", { class: "about" }, fact("Session", this.dock.ctx.project), fact("Folder", rec.cwd), fact("Tool", d.server ? `${d.tool} (from the ${d.server} MCP server)` : d.tool), fact("Asked by", rec.agent && `a subagent, ${rec.agent}${rec.agentOnly ? ". Deny ends only that one" : ""}`)));

    let hidden = 0, odd = 0;
    if (rec.cut) this.el.append(el("p", { class: "flag" }, `This request is too long to show here (${Math.round(rec.cut / 1024)} KB), so it can only be allowed at the computer.`));
    if (rec.unshown) this.el.append(el("p", { class: "flag" }, "This request can't be shown here, so it can only be allowed at the computer."));
    for (const n of rec.notes || []) this.el.append(el("p", { class: "flag" }, exact(n).nodes));
    if (rec.ask === "plan" && !d.blocks.length) this.el.append(el("p", { class: "flag" }, `${tool.who} sent no plan with this request. Read its last reply before you decide.`));
    for (const b of d.blocks) {
      const x = exact(b.text);
      hidden += x.hidden; odd += x.odd;
      const pre = el("pre", { class: `what${b.sign ? ` ${b.sign === "+" ? "add" : "cut"}` : ""}`, tabindex: "0", role: "region", "aria-label": b.label }, x.nodes.length ? x.nodes : el("span", { class: "gap" }, "empty"));
      const more = el("button", { class: "btn quiet more", type: "button", hidden: true }, `Show all ${x.lines} lines`);
      more.addEventListener("click", () => { pre.classList.add("full"); more.remove(); this.dock.onSize(); });
      this.el.append(el("div", { class: "block" }, el("p", { class: "label" }, b.label), pre, more));
      this.long = [...(this.long || []), { pre, more }];
    }
    if (d.params.length) {
      this.el.append(el("dl", { class: "params" }, d.params.map((p) => {
        const x = exact(p.text), k = exact(p.label);
        hidden += x.hidden + k.hidden; odd += x.odd + k.odd;
        return el("div", p.warn ? { class: "warn" } : {}, el("dt", {}, k.nodes), el("dd", {}, x.nodes));
      })));
    }
    if (hidden) this.el.append(el("p", { class: "flag" }, `Has ${hidden === 1 ? "a character" : `${hidden} characters`} you couldn't see. ${hidden === 1 ? "It is" : "They are"} marked by number, like `, el("span", { class: "mark" }, "U+200B"), "."));
    if (odd) this.el.append(el("p", { class: "flag" }, `Has ${odd === 1 ? "a character that can pass for another one" : `${odd} characters that can pass for others`}, marked in the text.`));

    const button = (cls, what, words) => el("button", { class: `btn ${cls}`, type: "button", data: { d: what }, disabled: true, onclick: () => this.choose({ decision: what }) }, words);
    const plan = rec.ask === "plan", whole = !rec.cut && !rec.unshown;
    this.el.append(el("div", { class: "actions" }, button("danger-ghost", "deny", plan ? "Keep planning" : "Deny"), whole && button("primary", "allow", plan ? "Start" : "Allow once"),
      whole && rec.rule && !plan && el("div", { class: "wide" }, button("quiet", "session", "Allow for the rest of this session"), el("p", { class: "rule" }, "Until the session ends, this also allows ", el("code", {}, exact(rec.rule).nodes))),
      button("text wide", "leave", "Answer at the computer")));
  }

  question() {
    const qs = this.rec.input?.questions || [];
    const picked = qs.map(() => new Set());
    const other = qs.map(() => "");
    const submit = el("button", { class: "btn primary lg", type: "button", disabled: true, data: { d: "answer" } }, `Send ${qs.length > 1 ? "answers" : "answer"}`);
    this.complete = () => qs.length > 0 && qs.every((_, i) => picked[i].size || other[i].trim());
    qs.forEach((q, i) => {
      const options = Array.isArray(q.options) ? q.options : [];
      const buttons = options.map((o, j) => {
        const b = el("button", { class: "opt", type: "button", "aria-pressed": "false" }, el("span", {}, exact(o.label).nodes), o.description && el("small", {}, exact(o.description).nodes), o.preview && el("pre", { class: "preview" }, exact(o.preview).nodes));
        b.addEventListener("click", () => {
          if (!this.armed) return;
          const on = picked[i].has(j);
          if (!q.multiSelect) { none(); other[i] = field.value = ""; }
          on ? picked[i].delete(j) : picked[i].add(j);
          b.setAttribute("aria-pressed", String(!on));
          this.refresh();
        });
        return b;
      });
      const none = () => { picked[i].clear(); for (const x of buttons) x.setAttribute("aria-pressed", "false"); };
      const id = `other-${this.rec.id}-${i}`;
      const typed = q.other !== false || !options.length;
      const field = el("input", { class: "field", id, placeholder: options.length ? "Something else (type it)" : "Type your answer", autocomplete: "off", maxlength: "2000", ...(q.secret ? { type: "password" } : {}) });
      field.addEventListener("input", () => {
        other[i] = field.value;
        if (!q.multiSelect && field.value.trim()) none(); // one answer: what is typed takes the place of what was chosen
        this.refresh();
      });
      this.el.append(el("div", { class: "q", role: "group", "aria-labelledby": `q-${this.rec.id}-${i}` },
        el("p", { id: `q-${this.rec.id}-${i}` }, q.header && el("span", { class: "qhead" }, exact(q.header).nodes), " ", exact(q.question).nodes, q.multiSelect && el("small", { class: "muted" }, " Choose any that apply.")),
        el("div", { class: "opts" }, buttons, typed && [el("label", { class: "sr", for: id }, options.length ? "Another answer" : "Your answer"), field])));
    });
    submit.addEventListener("click", () => {
      this.choose({ choices: qs.map((_, i) => ({ picked: [...picked[i]].sort((a, b) => a - b), other: other[i].trim() })) });
    });
    const leave = el("button", { class: "btn text", type: "button", disabled: true, data: { d: "leave" }, onclick: () => this.choose({ decision: "leave" }) }, "Answer at the computer");
    this.el.append(submit, leave);
  }

  // ---- answering

  async choose(body) {
    if (!this.can) return;
    this.sending = true;
    this.problem.hidden = true;
    this.refresh();
    try {
      const r = await this.dock.answer(this.rec, body);
      this.sending = false;
      this.end(r.how, { mine: true });
    } catch (e) {
      this.sending = false;
      if (e.code === "resolved") return this.end(e.data?.how || "computer");
      if (e.code === "gone" || e.code === "expired") return this.end(e.code === "expired" ? "expired" : "computer");
      this.unsure = e.unsure ? this.dock.ctx.round : 0;
      this.problem.textContent = e.unsure ? "No answer from your computer, so it isn't clear whether your choice arrived. This phone is checking." : e.message;
      this.problem.hidden = false;
      this.refresh();
    }
  }

  get can() {
    return this.armed && this.open;
  }
  get open() {
    return this.dock.ctx.ready && !this.sending && !this.over && !this.unsure;
  }

  // The computer's own word on this prompt.
  record(rec) {
    this.rec = rec.state === "open" ? this.rec : { ...this.rec, ...rec };
    if (rec.state !== "open") {
      const mine = this.how && this.mine;
      this.end(rec.how, { mine, by: rec.by, sure: rec.sure });
    } else if (this.unsure && this.dock.ctx.ready && this.dock.ctx.round > this.unsure) {
      // Still open on a new connection: the choice never arrived, and the computer won't take it any more.
      this.unsure = 0;
      this.problem.textContent = "Your choice didn't reach the computer. Choose again.";
      this.problem.hidden = false;
    }
  }

  refresh() {
    if (this.over) return;
    for (const b of this.el.querySelectorAll("button[data-d]")) {
      b.disabled = !this.open || (b.dataset.d === "answer" && !this.complete());
      b.setAttribute("aria-disabled", String(!this.can)); // the short wait after a move leaves the focus where it is
      if (this.sending) b.setAttribute("aria-busy", "true");
      else b.removeAttribute("aria-busy");
    }
    for (const { pre, more } of this.long || []) if (more.isConnected && pre.clientHeight) more.hidden = pre.scrollHeight <= pre.clientHeight + 4;
    this.tick();
  }

  tick() {
    if (this.over) return;
    const { ready, status } = this.dock.ctx;
    const left = this.rec.expires - Date.now();
    const soon = left < 5 * 60e3 ? ` You can answer here for another ${Math.max(0, Math.floor(left / 60e3))}:${String(Math.max(0, Math.floor((left % 60e3) / 1000))).padStart(2, "0")}.` : "";
    this.status.dataset.live = ready ? "yes" : "no";
    this.status.textContent = this.sending ? "Sending your choice…" : ready ? `Connected. ${this.rec.alone ? "The computer asks this once somebody uses it." : "The computer is asking too: the first answer counts."}${soon}` : `${status} You can't answer from here until this phone is connected again. ${this.rec.alone ? "The computer asks this once somebody uses it." : "The computer is still asking."}`;
  }

  // Shows what became of it, then goes.
  end(how, { mine = false, by, sure = true } = {}) {
    if (this.over && this.how === how && this.sure === sure) return;
    const corrected = this.over && this.how !== how, answered = corrected && this.mine && this.how !== "left";
    Object.assign(this, { over: true, how, sure, mine: mine || this.mine });
    const good = /^(allowed|answered)/.test(how), bad = /^(denied|stopped)/.test(how);
    let words = corrected ? `${outcome(how, by?.name, by?.app)}${how === "expired" ? ". Your answer came too late" : ", before your answer arrived"}` : this.mine ? outcome(how) : outcome(how, by?.name, by?.app);
    if (how === "timeout") words = `${outcome(how)}. ${wentOn(this.dock.ctx.tool.who, this.rec.after)}${answered ? ". Your answer came too late" : ""}`;
    const ack = el("p", { class: `ack ${good ? "good" : bad ? "bad" : ""}`, role: "status" }, icon(good ? "check" : bad ? "cross" : "computer"), el("span", {}, words));
    this.el.replaceChildren(el("h2", { id: `ask-${this.rec.id}` }, this.title), ack);
    this.el.dataset.over = "yes";
    this.dock.moved();
    this.dock.onSize();
    clearTimeout(this.leaving);
    this.leaving = setTimeout(() => this.dock.gone(this), corrected || how === "timeout" ? 6000 : 2200);
  }
}
