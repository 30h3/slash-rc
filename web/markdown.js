// Claude's replies as safe HTML: marked (18.2.1, vendored, MIT) reads the markdown;
// raw HTML shows as the text it is, a link goes only to an http, https or mailto address, and no picture is fetched.
import { isDeep } from "./plain.js";
import { Marked, Renderer } from "./vendor/marked.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const LINKS = new Set(["http:", "https:", "mailto:"]);
function linkTo(href) {
  try {
    const url = new URL(String(href ?? "").trim());
    return LINKS.has(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

const base = Renderer.prototype;
const md = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html({ text, block }) { return block ? `<p>${esc(String(text).trim())}</p>\n` : esc(text); },
    text(token) { return !token.tokens && token.escaped ? esc(token.text) : false; },
    link(token) {
      const words = token.tokens ? this.parser.parseInline(token.tokens) : esc(token.text);
      const url = linkTo(token.href);
      if (!url) return words;
      return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${words || esc(url.href)}</a>`;
    },
    image(token) { return esc(token.text || ""); },
    heading({ tokens, depth }) { const h = Math.min(6, depth + 2); return `<h${h}>${this.parser.parseInline(tokens)}</h${h}>\n`; },
    code({ text, lang }) {
      const l = String(lang || "").trim().split(/\s+/)[0];
      return `<pre tabindex="0"><code${l ? ` class="language-${esc(l)}"` : ""}>${esc(String(text).replace(/\n$/, ""))}</code></pre>\n`;
    },
    table(token) { return `<div class="md-table" tabindex="0" role="region" aria-label="Table">${base.table.call(this, token)}</div>\n`; },
  },
});

export function render(text) {
  try {
    if (isDeep(String(text ?? ""))) return `<p class="md-raw">${esc(text)}</p>`;
    return md.parse(String(text ?? "").replace(/\r\n?/g, "\n"));
  } catch {
    return `<p>${esc(text)}</p>`;
  }
}
