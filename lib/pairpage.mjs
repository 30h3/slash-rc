// The QR code on this computer: in the terminal, and on a page only this user can read. Neither is ever served over the
// network, because the link in the code carries the pairing key.
import fs from "node:fs";
import path from "node:path";
import { P } from "./paths.mjs";
import { encode, toSvg, toTerminal } from "./qr.mjs";

const web = (file) => new URL(`../web/${file}`, import.meta.url);
const inside = (file, type) => `data:${type};base64,${fs.readFileSync(web(file)).toString("base64")}`;

// The app's colours and typefaces, in the page itself: opened as a file, it can't load any others. Read once: an update can take the
// files away under a daemon that still runs.
const LOOK = fs.readFileSync(web("look.css"), "utf8").replace(/url\("([^"]+\.woff2)"\)/g, (_, file) => `url(${inside(file, "font/woff2")})`);
const MARK = inside("mark.png", "image/png");

// Two sides, as on the website: the computer's in graphite, the phone's in paper, and the slash between them. In a window that is too narrow
// for that, one below the other. What is written there grows with a large window.
const STYLE = `
* { box-sizing: border-box; }
html { font-size: clamp(100%, 0.6vw + 0.6vh, 150%); }
body { margin: 0; min-height: 100vh; background: var(--paper); color: var(--ink); font: 400 1.0625rem/1.5 var(--type); letter-spacing: -0.012em; }
h1, p { margin: 0; }
b { font-weight: 700; }
.name { white-space: nowrap; }
.how { padding: 2.25rem 2rem 2rem; background: var(--computer); color: var(--computer-soft); }
.how img { display: block; width: 4.6875rem; height: auto; margin-bottom: 1.75rem; }
h1 { max-width: 25rem; margin-bottom: 1.125rem; color: var(--on-computer); font-size: 2.5rem; font-weight: 700; line-height: 1.05; letter-spacing: -0.045em; text-wrap: balance; }
.how p, .link p, code { max-width: 29rem; }
.code { width: 23.75rem; max-width: 100%; padding: 2rem; color: var(--soft); font-size: 1rem; }
.code b { color: var(--ink); }
.code p + p { margin-top: 1rem; }
.qr { margin-bottom: 1.125rem; padding: 1.5rem; border: 1px solid var(--rule); border-radius: var(--r3); background: #fff; }
.qr svg { display: block; width: 100%; height: auto; }
.link { padding: 0 2rem 2rem; color: var(--soft); }
code { display: block; margin: 0.75rem 0 1rem; font: 400 0.8125rem/1.55 var(--mono); letter-spacing: 0; overflow-wrap: anywhere; user-select: all; }
button { min-height: 44px; padding: 0.5rem 1.125rem; border: 1px solid var(--edge); border-radius: var(--r2); background: none; color: var(--ink); font: 700 1rem/1.2 var(--type); letter-spacing: -0.02em; cursor: pointer; }
button:hover { border-color: currentColor; }
button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
@media (min-width: 60rem) and (min-height: 30rem) and (min-aspect-ratio: 6/5) {
  /* The slash has the angle that it has in the mark, 27 degrees from upright. */
  body { --at: 66vw; --half: 25.5vh; display: grid; grid-template: "how code" 1fr "link code" 1fr / minmax(0, 1fr) auto; }
  body::before, body::after { content: ""; position: fixed; z-index: -1; inset: 0; }
  body::before { background: var(--call); clip-path: polygon(0 0, calc(var(--at) + var(--half) + 2.75rem) 0, calc(var(--at) - var(--half) + 2.75rem) 100%, 0 100%); }
  body::after { background: var(--computer); clip-path: polygon(0 0, calc(var(--at) + var(--half)) 0, calc(var(--at) - var(--half)) 100%, 0 100%); }
  .how { grid-area: how; display: flex; flex-direction: column; justify-content: end; padding: 2rem 0 0 3.5rem; background: none; }
  .how img { margin-bottom: auto; }
  .how h1 { margin-top: 1.5rem; }
  .how p, .link p, code { max-width: min(29rem, 44vw); }
  .code { grid-area: code; align-self: center; width: 23.25rem; padding: 2rem 3.5rem 2rem 0; }
  .link { grid-area: link; padding: 1.125rem 0 2rem 3.5rem; color: var(--computer-soft); }
  .link button { color: var(--on-computer); }
  .link button:focus-visible { outline-color: var(--on-computer); }
}
`;

const SCRIPT = (expires) => `
const at = (id) => document.getElementById(id), link = at("pair-link"), copy = at("copy-pair");
copy.onclick = async () => {
  try { await navigator.clipboard.writeText(link.textContent); copy.textContent = "Copied"; }
  catch { getSelection().selectAllChildren(link); copy.textContent = "Selected. Press copy"; }
};
const over = () => {
  if (Date.now() < ${Number(expires)}) return;
  clearInterval(clock);
  document.title = "Expired · slash-rc";
  at("title").textContent = "This code has expired.";
  at("how").textContent = "Type the same command again for a new one. Then you can close this page.";
  for (const n of document.querySelectorAll(".live")) n.remove();
};
const clock = setInterval(over, 1000);
over();
`;

const named = (words) => words.replace(/[/$]?slash-rc(?! Cloud)/g, '<span class="name">$&</span>'); // the name in one piece

export class PairPage {
  constructor(file) {
    this.file = path.join(P.home, file);
    this.timer = null;
  }

  // title: the page's. how: what to do with the code. after: what else there is to know about it. All of it in our own words, as HTML.
  write({ url, expires, title, how, after }) {
    const qr = encode(url, { ecl: "M" });
    const until = new Date(expires).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>${LOOK}${STYLE}</style></head><body>
<header class="how"><img src="${MARK}" width="192" height="97" alt="slash-rc"><h1 id="title">Scan this with your phone.</h1><p id="how">${named(how)}</p></header>
<main class="code live"><div class="qr">${toSvg(qr, { border: 0 })}</div><p><b>Works once, until ${until}.</b> ${named(after)}</p></main>
<section class="link live" aria-label="The link"><p>No camera at hand, or the app on your Home Screen says it isn’t paired? Paste this link into it:</p>
<code id="pair-link">${url}</code><button type="button" id="copy-pair" aria-live="polite">Copy pairing link</button></section>
<script>${SCRIPT(expires)}</script></body></html>
`;
    fs.writeFileSync(this.file, html, { mode: 0o600 });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.remove(), Math.max(0, expires - Date.now()));
    this.timer.unref?.();
    return { page: this.file, link: url, terminalQr: toTerminal(qr) };
  }

  // The same page with no code on it, only what there is to know: head and how, as HTML. It goes after ten minutes.
  note({ title, head, how }) {
    fs.writeFileSync(this.file, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>${LOOK}${STYLE}</style></head><body>
<header class="how"><img src="${MARK}" width="192" height="97" alt="slash-rc"><h1 id="title">${named(head)}</h1><p id="how">${named(how)}</p></header>
</body></html>
`, { mode: 0o600 });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.remove(), 10 * 60e3);
    this.timer.unref?.();
    return { page: this.file };
  }

  remove() {
    clearTimeout(this.timer);
    fs.rmSync(this.file, { force: true });
  }
}
