// Small pieces of the screen everything shares.
import { LinkError } from "./link-base.js";

export const $ = (id) => document.getElementById(id);

// Builds an element. Text always goes in as text.
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "data") Object.assign(n.dataset, v);
    else if (k === "onclick") n.addEventListener("click", v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat(Infinity).filter((x) => x !== undefined && x !== null && x !== false));
  return n;
}

// Changes its words only if they are others: what reads the page out would say the same ones again.
export const set = (n, text) => { if (n.textContent !== text) n.textContent = text; };

// Makes `want` the parent's children from place `from` on, moving as few nodes as it can.
export function order(parent, want, from = 0) {
  want.forEach((n, i) => { if (parent.children[from + i] !== n) parent.insertBefore(n, parent.children[from + i] || null); });
  while (parent.children.length > from + want.length) parent.lastElementChild.remove();
}

// The lines of a list, { key, tap, … } each. One stays the same node for as long as it is there: a tap on it, or the focus, mustn't get lost when something
// beside it changes. Returns whether the focus went with one that isn't there any more.
export function fill(list, all, make) {
  const had = (list.lines ??= new Map());
  let lost = false;
  for (const [key, li] of had) {
    if (all.some((x) => x.key === key)) continue;
    lost ||= li.contains(document.activeElement);
    had.delete(key);
  }
  order(list, all.map((x) => {
    if (!had.has(x.key)) {
      const line = make(() => line.tap());
      had.set(x.key, Object.assign(el("li", {}, line), { line }));
    }
    const li = had.get(x.key);
    li.line.tap = x.tap;
    li.line.paint(x);
    return li;
  }));
  return lost;
}

// What of the page is on the screen, from top to bottom: a keyboard covers part of it, or somebody looks closer at something. Safari goes on
// counting a keyboard that was there in another app, so a keyboard is only there while something can be typed into.
export function inView() {
  const { scale, offsetTop, height } = visualViewport;
  const [top, tall] = scale > 1.01 || document.activeElement?.matches("input, textarea") ? [offsetTop, height] : [0, document.documentElement.clientHeight];
  return { top, bottom: top + tall };
}

const PATHS = {
  chevron: "M9 6l6 6-6 6",
  down: "M6 9l6 6 6-6",
  check: "M5 13l4 4L19 7",
  cross: "M6 6l12 12M18 6L6 18",
  stop: "M7 7h10v10H7z",
  warn: "M12 4L2.5 20.5h19zM12 10v5M12 17.8v.2",
  computer: "M4 5h16v11H4zM9 20h6M12 16v4",
  picture: "M4 5h16v14H4zM4 16.5l4.5-4.5 4 4 2-2 5.5 5M15.5 9v.2",
  file: "M6 3h8l4 4v14H6zM14 3v4h4",
  page: "M3 5h18v14H3zM3 9.5h18",
  play: "M8 5.5v13l10.5-6.5z",
  save: "M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14",
  out: "M8 16l8-8M9.5 8H16v6.5",
};
export function icon(name, cls = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (cls) svg.setAttribute("class", cls);
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", PATHS[name]);
  svg.append(p);
  return svg;
}

// How the connection to a computer stands: { state, label }.
export function connection() {
  const label = el("span"), n = el("span", { class: "conn" }, el("span", { class: "dot", "aria-hidden": "true" }), label);
  return Object.assign(n, { paint: (x) => { if (n.dataset.state !== x.state) n.dataset.state = x.state; set(label, x.label); } });
}

// What is wrong with it, and a button that may help: { text, does, go }, or null. beside: what is enough of the text here, where its name and how its
// connection stands are right above.
export function remedy() {
  let now = null;
  const why = el("p"), b = el("button", { class: "btn", type: "button", onclick: () => now.go() }), n = el("div", { class: "why" }, why, b);
  return Object.assign(n, {
    paint(x) {
      n.hidden = !x;
      if (!x) return;
      now = x;
      set(why, x.beside || x.text);
      set(b, x.does);
    },
  });
}

export function toast(title, body = "", { onTap = null, error = false } = {}) {
  const box = $("toasts");
  const text = [el("b", {}, title), body];
  // It lies over the page, so a tap puts it away.
  const t = el("div", { class: `toast${error ? " error" : ""}`, onclick: () => t.remove() }, onTap ? el("button", { type: "button", onclick: onTap }, text) : [error && icon("warn", "sign"), el("div", {}, text)]);
  box.append(t);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => t.remove(), error ? 8000 : 5000);
}

// For screen readers: what changed, once.
export function announce(text) {
  const live = $("live");
  live.textContent = "";
  setTimeout(() => { live.textContent = text; }, 50);
}

// A sheet that isn't in the page from the beginning: { dialog, body, head(title), said(text, bad), open() }. What it holds goes into `body`, and `said` puts a line at
// its end: a notice would lie behind it.
export function sheet(id, ...what) {
  const h = el("h2", { id: `${id}-h`, tabindex: "-1", autofocus: true }), close = el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: () => dialog.close() }, icon("cross"));
  const line = el("p", { class: "muted", role: "status", hidden: true }), body = el("div", { class: "sheet-body" }, el("header", { class: "sheet-head" }, h, close), ...what, line), dialog = el("dialog", { class: "sheet", id, "aria-labelledby": `${id}-h` }, body);
  document.body.append(dialog);
  return {
    dialog, body, head: (text) => set(h, text),
    said(text = "", bad = false) {
      line.hidden = !text;
      line.className = bad ? "error" : "muted";
      set(line, text);
    },
    open() {
      if (!dialog.open) dialog.showModal();
    },
  };
}

// text: words, or a list of them and of elements. grave: whether it ends something.
export async function confirmIt(title, text, ok, grave = true) {
  $("confirm-h").textContent = title;
  $("confirm-text").replaceChildren(...[text].flat());
  $("confirm-ok").textContent = ok;
  $("confirm-ok").classList.toggle("danger", grave);
  $("confirm-ok").classList.toggle("primary", !grave);
  const dlg = $("confirm");
  dlg.returnValue = "";
  dlg.showModal();
  return new Promise((r) => dlg.addEventListener("close", () => r(dlg.returnValue === "ok"), { once: true }));
}

export const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
// A day, as a sentence has it: "today", "yesterday", "on December 26", with the year if that is another one. The app speaks English, and so does the month.
export function day(ts) {
  const then = new Date(ts), now = new Date(), days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(then).setHours(0, 0, 0, 0)) / 864e5);
  if (days === 0 || days === 1) return days ? "yesterday" : "today";
  const english = navigator.languages?.find((l) => /^en\b/i.test(l)) || "en";
  return `on ${then.toLocaleDateString(english, { month: "long", day: "numeric", year: then.getFullYear() === now.getFullYear() ? undefined : "numeric" })}`;
}
// The same with the time: "at 14:02", "yesterday at 14:02".
export const dayAndTime = (ts) => (day(ts) === "today" ? `at ${time(ts)}` : `${day(ts)} at ${time(ts)}`);
// Several things in a sentence: "A, B and C". Names can have commas of their own.
export const listed = (all, last = "and") => (all.length > 1 ? `${all.slice(0, -1).join(", ")} ${last} ${all.at(-1)}` : all[0] || "");
// What went wrong, in words.
export const reason = (e) => (e instanceof LinkError ? e.message : "Something went wrong. Try again.");
// A name that a person or a tool gave, where it stands between other words.
export const brief = (name, n = 80) => (name.length > n ? `${[...name].slice(0, n - 1).join("").trimEnd()}…` : name);
// The end of a path is what tells folders apart. Cut between two names where that leaves something to read.
export function shortPath(p, n = 44) {
  if (!p || p.length <= n) return p || "";
  const end = p.slice(-(n - 1)), at = end.indexOf("/");
  return `…${at >= 0 && at < end.length - 1 ? end.slice(at) : end}`;
}
