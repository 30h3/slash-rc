// What the pages about an account are made of: signing in (signin.js), and people (people.js).
import { brief, el, listed } from "./ui.js";

export const NAME = 40; // letters of a name that stands between other words

export const p = (...what) => el("p", {}, ...what), quiet = (...what) => el("p", { class: "muted" }, ...what), b = (text) => el("b", {}, text), typed = (text) => el("b", { class: "nowrap" }, text);
export const status = (text) => el("p", { class: "muted", role: "status" }, text);
export const button = (text, go, kind = "") => el("button", { class: `btn lg ${kind}`.trim(), type: "button", onclick: go }, text);
export const part = (id, title, ...what) => el("section", { class: "part", "aria-labelledby": id }, el("h3", { id }, title), ...what);
export const names = (all) => listed(all.map((name) => brief(name, NAME)));
export const inCodex = () => ["In Codex, type a ", b("$"), " in place of the slash."];
export const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });
export const plain = (what) => what.map((x) => x.textContent ?? x).join("");

// Puts something else there. Whoever goes by the keyboard and was in it begins at its title.
export function put(n, ...what) {
  const inside = n.contains(document.activeElement);
  n.replaceChildren(...what.flat(Infinity).filter(Boolean));
  if (inside) n.querySelector("[tabindex]")?.focus();
}
// The same, unless that is there already. as: what tells it apart. what(): it.
const there = new WeakMap();
export function renew(n, as, what) {
  if (there.get(n) === as) return;
  there.set(n, as);
  put(n, what());
}
