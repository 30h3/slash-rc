// The conversation on screen. Nodes are kept by id and only what changed is touched, so catching up after a reconnect
// neither rebuilds the page nor moves what you were reading.
import { layOut } from "./markdown.js";
import { announce, dur, el, icon, order, time } from "./ui.js";
import { onTheWay, outcome } from "./words.js";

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
  maybe: "Not confirmed: your computer restarted, and it may already have it. Check above before you send it again.",
};
const AGAIN = new Set(["failed", "unknown", "notsent", "maybe"]);

const FOLDED = 6, FEW = 3; // lines that a long thought shows, and how many more than that aren't worth a tap

// Where a message came from, if it wasn't typed at the computer.
const FROM = { phone: "from a phone", chat: "from a chat app", peer: "from another session" };

export class Thread {
  // act(what, id): "older", "output", "resend", "discard". figures(pictures): what shows them.
  constructor(root, { act, jump, figures }) {
    Object.assign(this, { root, act, jump, figures, stick: true, height: 0, width: 0 });
    this.nodes = new Map(); // id -> { el, rec }
    this.groups = new Map(); // id of a run's first call -> its box
    this.top = el("p", { class: "older", hidden: true });
    this.tool = { app: "", who: "" }; // the one the session runs in
    this.empty = el("p", { class: "older", hidden: true });
    this.more = el("button", { class: "btn", type: "button", onclick: () => this.act("older") }, "Earlier messages");
    root.append(this.top, this.empty);
    root.addEventListener("scroll", () => this.place(), { passive: true });
    root.addEventListener("toggle", () => this.place(), true); // a step was opened to be read
    jump.addEventListener("click", () => this.toEnd());
    // A card or the keyboard took some room, or gave it back.
    new ResizeObserver(() => this.stay()).observe(root);
  }

  // The room for it changed. What showed the end goes on showing it.
  stay() {
    this.height = this.root.clientHeight;
    if (this.width !== this.root.clientWidth) this.fold();
    this.width = this.root.clientWidth;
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

  // The tool the session runs in, for what is said about it here.
  names(tool) {
    this.tool = tool;
    this.empty.textContent = `Nothing here yet. Messages appear as ${tool.who} works.`;
  }

  clear() {
    for (const { el: n } of this.nodes.values()) n.remove();
    for (const g of this.groups.values()) g.remove();
    this.nodes.clear();
    this.groups.clear();
    this.stick = true;
  }

  // records: the whole conversation in order; `put`: those that changed (null: all). `quiet`: say nothing to screen readers.
  show(records, { put = null, older = false, quiet = false } = {}) {
    const keep = this.anchor();
    const ids = new Set(records.map((r) => r.id));
    for (const [id, { el: n }] of this.nodes) if (!ids.has(id)) { n.remove(); this.nodes.delete(id); }
    const changed = put && new Set(put.map((r) => r.id));
    for (const rec of records) {
      const had = this.nodes.get(rec.id);
      if (had && changed && !changed.has(rec.id)) continue;
      if (had && same(had.rec, rec)) { had.rec = rec; continue; }
      const n = had?.el || el(rec.kind === "tool" ? "details" : "div", { data: { id: rec.id } });
      this.nodes.set(rec.id, { el: n, rec });
      this.paint(n, rec, had?.rec);
      if (!quiet && rec.kind === "assistant" && !rec.thought && rec.text !== had?.rec.text) announce(`${this.tool.who}: ${rec.text.slice(0, 200)}`);
    }
    this.layout(records);
    this.fold(put && put.map((r) => this.nodes.get(r.id)?.el));
    this.top.hidden = !older;
    this.top.replaceChildren(older === "more" ? this.more : "Earlier messages are on your computer.");
    this.more.disabled = false;
    this.empty.hidden = records.length > 0;
    this.restore(keep);
  }

  // Puts the nodes in order, consecutive tool calls together in one box.
  layout(records) {
    const want = [];
    const used = new Set();
    let run = null;
    for (const rec of records) {
      const n = this.nodes.get(rec.id).el;
      if (rec.kind !== "tool") { run = null; want.push(n); continue; }
      if (!run) {
        run = this.groups.get(rec.id) || this.group();
        this.groups.set(rec.id, run);
        used.add(rec.id);
        run.calls = [];
        want.push(run);
      }
      run.calls.push(rec);
    }
    for (const [id, g] of this.groups) if (!used.has(id)) { g.remove(); this.groups.delete(id); }
    for (const id of used) {
      const g = this.groups.get(id);
      order(g.list, g.calls.map((r) => this.nodes.get(r.id).el), 0);
      this.summarize(g);
    }
    order(this.root, want, 2);
  }

  group() {
    const g = el("details", { class: "tools" });
    g.count = el("span", { class: "tcount" });
    g.last = el("span", { class: "tlast" });
    g.state = el("span", { class: "tstate" });
    g.list = el("div", { class: "tlist" });
    g.sign = el("span");
    g.append(el("summary", {}, g.sign, g.count, g.last, g.state, icon("chevron", "chev")), g.list);
    return g;
  }

  // The box's own line: how many calls, the latest one, and whether any is running or failed. A lone call opens straight to
  // its output.
  summarize(g) {
    const { calls } = g;
    const last = calls.at(-1), running = calls.some((c) => c.state === "running"), failed = calls.filter((c) => signOf(c) === "error").length;
    const solo = calls.length === 1;
    const only = this.nodes.get(calls[0].id).el;
    if (solo) only.open = true;
    else if (g.classList.contains("solo")) only.open = false;
    g.classList.toggle("solo", solo);
    const state = solo ? signOf(calls[0]) : running ? "running" : failed ? "error" : "done";
    if (g.dataset.state !== state) g.sign.replaceWith(g.sign = sign(state));
    g.dataset.state = state;
    g.count.textContent = solo ? "" : `${calls.length} steps`;
    g.last.replaceChildren(el("span", { class: "tname" }, last.name || ""), " ", el("span", { class: "tsum" }, last.summary || ""));
    g.state.textContent = solo ? stateOf(calls[0]) : running ? "Running" : failed ? `${failed} failed` : "";
  }

  // A long thought shows how it begins, and how many lines that are depends on how wide the page is. nodes: the ones to look at (null: all).
  fold(nodes) {
    const thoughts = (nodes || [...this.nodes.values()].map((x) => x.el)).filter((n) => n?.words && n.isConnected);
    for (const n of thoughts) n.removeAttribute("data-shut");
    const long = thoughts.map(({ words }) => words.scrollHeight > (FOLDED + FEW + 0.5) * Number.parseFloat(getComputedStyle(words).lineHeight));
    for (const [i, n] of thoughts.entries()) {
      n.more.hidden = !long[i];
      n.toggleAttribute("data-shut", long[i] && !n.open);
    }
  }

  // Opened, it goes on where it was cut. Closed again, the button stays under the finger.
  unfold(n, open) {
    const at = n.more.getBoundingClientRect().top;
    n.open = open;
    n.more.textContent = open ? "Show less" : "Show all";
    n.more.setAttribute("aria-expanded", String(open));
    this.fold([n]);
    if (!open) this.root.scrollTop += n.more.getBoundingClientRect().top - at;
    this.place();
  }

  thought(n, text) {
    if (!n.words) {
      n.words = el("div", { class: "md" });
      n.more = el("button", { class: "btn text", type: "button", "aria-expanded": "false", hidden: true, onclick: () => this.unfold(n, !n.open) }, "Show all");
      n.append(n.words, n.more);
      // It scrolls only if somebody gets into the part that doesn't show: with a keyboard to a link there, or by searching the page.
      n.words.addEventListener("scroll", () => {
        const down = n.words.scrollTop;
        if (!down) return;
        this.unfold(n, true);
        this.root.scrollTop += down;
      });
    }
    layOut(n.words, text);
  }

  paint(n, rec, was) {
    if (rec.kind === "assistant") {
      n.className = `msg assistant ${rec.thought ? "thought" : "md"}`;
      if (rec.text !== was?.text) rec.thought ? this.thought(n, rec.text) : layOut(n, rec.text);
    } else if (rec.kind === "user") {
      n.className = `msg user${rec.via === "peer" ? " peer" : ""}`;
      const from = FROM[rec.via] || "typed at the computer";
      n.replaceChildren(this.shown(n, rec), rec.text, el("span", { class: "meta" }, `${from}${rec.ts ? ` · ${time(rec.ts)}` : ""}`));
    } else if (rec.kind === "tool") this.call(n, rec);
    else if (rec.kind === "turn") {
      n.className = "turn";
      // `helpers`: its subagents work in the background and go on.
      n.textContent = rec.interrupted ? `Stopped${rec.helpers ? ". Its subagents go on." : ""}` : `${rec.helpers ? "Subagents still work" : "Done"}${rec.ms ? ` · ${dur(rec.ms)}` : ""}`;
    } else if (rec.kind === "note") {
      n.className = "turn";
      n.textContent = rec.text;
    } else if (rec.kind === "msg") this.waiting(n, rec);
  }

  call(n, rec) {
    n.className = "tool";
    n.dataset.state = signOf(rec);
    const pre = el("pre", { tabindex: "0" }, rec.out || (rec.state === "running" ? "No output yet." : "No output."));
    const more = rec.more > 0 && el("button", { class: "btn", type: "button" }, "Show all output");
    if (more) {
      more.addEventListener("click", async () => {
        more.disabled = true;
        const full = await this.act("output", rec.id);
        if (full === null) more.disabled = false;
        else { pre.textContent = full; more.remove(); }
      });
    }
    n.replaceChildren(el("summary", {}, sign(signOf(rec)), el("span", { class: "tname" }, rec.name), el("span", { class: "tsum" }, rec.summary || ""), el("span", { class: "tstate" }, stateOf(rec)), icon("chevron", "chev")), pre, more || "");
  }

  // Its pictures, above its words. They stay the same nodes while anything else about it changes.
  shown(n, { pictures = [] }) {
    const ids = pictures.map((p) => p.id).join();
    if (n.ids !== ids) Object.assign(n, { ids, pictures: ids ? this.figures(pictures) : "" });
    return n.pictures;
  }

  waiting(n, rec) {
    const bad = AGAIN.has(rec.state), early = rec.carried !== undefined;
    n.className = `msg user ${bad ? "failed" : "queued"}`;
    const button = (what, words) => el("button", { class: "btn", type: "button", onclick: (e) => { e.currentTarget.disabled = true; this.act(what, rec.id); } }, words);
    n.replaceChildren(this.shown(n, rec), rec.text, el("span", { class: "meta" }, bad && icon("warn", "sign"), el("span", {}, early ? onTheWay(rec.carried, rec.pictures.length) : (WAITING[rec.state] || rec.state).replace("%app", this.tool.app).replace("%who", this.tool.who))),
      bad ? el("span", { class: "acts" }, button("resend", "Send again"), button("discard", "Remove")) : rec.state === "queued" || early ? el("span", { class: "acts" }, button("discard", "Take it back")) : "");
  }
}

// How a step went, as a sign before it. The words after it say the same, unless it simply went well. What a person denied didn't fail,
// and neither did what nobody answered in time.
const signOf = (rec) => (rec.state === "error" && /^(denied|stopped|timeout)/.test(rec.decided?.how || "") ? "stopped" : rec.state);
const sign = (state) => (state === "running" ? el("span", { class: "dot busy", "aria-hidden": "true" }) : icon({ error: "cross", stopped: "stop" }[state] || "check", `mark ${state}`));

function stateOf(rec) {
  if (rec.decided) return outcome(rec.decided.how, rec.decided.by, rec.decided.app);
  return rec.state === "error" ? "Failed" : rec.state === "running" ? "Running" : rec.state === "stopped" ? "Stopped" : "";
}

// The same thing on screen; where it sits and when it last changed don't show.
const same = (a, b) => a === b || JSON.stringify({ ...a, o: 0, c: 0 }) === JSON.stringify({ ...b, o: 0, c: 0 });
