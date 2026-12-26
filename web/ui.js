// Small pieces of the screen everything shares.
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
  n.append(...kids.flat().filter((x) => x !== undefined && x !== null && x !== false));
  return n;
}

const PATHS = {
  chevron: "M9 6l6 6-6 6",
  check: "M5 13l4 4L19 7",
  cross: "M6 6l12 12M18 6L6 18",
  computer: "M4 5h16v11H4zM9 20h6M12 16v4",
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

export function toast(title, body = "", { onTap = null, error = false } = {}) {
  const box = $("toasts");
  const text = [el("b", {}, title), body];
  const t = el("div", { class: `toast${error ? " error" : ""}` }, onTap ? el("button", { type: "button", onclick: () => { t.remove(); onTap(); } }, text) : text);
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

export async function confirmIt(title, text, ok) {
  $("confirm-h").textContent = title;
  $("confirm-text").textContent = text;
  $("confirm-ok").textContent = ok;
  const dlg = $("confirm");
  dlg.returnValue = "";
  dlg.showModal();
  return new Promise((r) => dlg.addEventListener("close", () => r(dlg.returnValue === "ok"), { once: true }));
}

export const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const dur = (ms) => (ms < 60e3 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.floor(ms / 60e3)}m ${Math.round((ms % 60e3) / 1000)}s`);
// The end of a long path is the part that tells sessions apart.
export const shortPath = (p, n = 44) => (p && p.length > n ? `…${p.slice(-(n - 1))}` : p || "");

// What became of a prompt, in the words shown for it everywhere.
export function outcome(how, by) {
  const on = by ? ` on ${by}` : "";
  switch (how) {
    case "allowed": return `Allowed${on}`;
    case "allowed-session": return `Allowed for the session${on}`;
    case "denied": return `Denied${on}`;
    case "answered": return `Answered${on}`;
    case "stopped": return `Stopped${on}`;
    case "left": return "Left for the computer";
    case "expired": return "Only open at the computer now";
    case "allowed-computer": return "Allowed at the computer";
    case "denied-computer": return "Denied at the computer";
    case "answered-computer": return "Answered at the computer";
    case "off": return "Remote control was turned off";
    default: return "Closed at the computer";
  }
}
