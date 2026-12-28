// Claude's replies as safe HTML: marked (18.2.1, vendored, MIT) reads the markdown;
// raw HTML shows as the text it is, a link goes only to an http, https or mailto address, and no picture is fetched.
import { isDeep } from "./plain.js";
import { Marked, Renderer, Tokenizer } from "./vendor/marked.js";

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

// For each star or underscore that opens something, the library looks through all that follows for the one that closes it. So thousands
// that nothing closes would take it seconds. After 200 of them the rest are taken as they are.
const { emStrong } = Tokenizer.prototype, OPENS = /^(?:\*+(?![*\s])|_+(?![_\s]))/, IN_WORD = /[\p{L}\p{N}]/u;
export const tokenizer = {
  emStrong(rest, all, before) {
    const { lexer } = this, alone = lexer.alone || 0;
    if (alone >= 200) return undefined;
    const found = emStrong.call(this, rest, all, before);
    if (!found && OPENS.test(rest) && !(rest[0] === "_" && IN_WORD.test(before))) lexer.alone = alone + 1;
    return found;
  },
};

// A plan says what would run later, and there a star, an underscore, a tilde or a backslash is part of a name as often as it marks a word:
// build/*, __init__.py, ~/bin. So only two of them right around whole words do, as in **this**, and all others stay on the screen.
const WHOLE = /^(\*\*|~~)(?=[\p{L}\p{N}`"'“‘(])[^]*[\p{L}\p{N}`"'”’).,:;!?%…]\1$/u;
const whole = (found, rest, before) => (found && WHOLE.test(found.raw) && !/[^\s([{"'“‘—–:|]/.test(before) && !/^[\p{L}\p{N}_*~/\\$]|^[.,:]\S/u.test(rest.slice(found.raw.length)) ? found : undefined);
const planTokenizer = {
  emStrong(rest, all, before) { return rest[0] === "_" ? undefined : whole(tokenizer.emStrong.call(this, rest, all, before), rest, before); },
  del(rest, all, before) { return whole(Tokenizer.prototype.del.call(this, rest, all, before), rest, before); },
  escape() { return undefined; },
  br(rest) { return rest[0] === "\\" ? undefined : Tokenizer.prototype.br.call(this, rest); },
};

const base = Renderer.prototype;
const reader = (tokenizer) => new Marked({
  gfm: true,
  breaks: false,
  tokenizer,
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
    table(token) { return `<div class="md-table" tabindex="0" role="group" aria-label="Table">${base.table.call(this, token)}</div>\n`; },
  },
});

const md = reader(tokenizer), plans = reader(planTokenizer);

export function render(text, plan = false) {
  try {
    if (isDeep(String(text ?? ""))) return `<p class="md-raw">${esc(text)}</p>`;
    return (plan === true ? plans : md).parse(String(text ?? "").replace(/\r\n?/g, "\n"));
  } catch {
    return `<p>${esc(text)}</p>`;
  }
}

// Lays the words of a reply out in `node`. None of their own markup gets through, and where the hosted app's policy asks who may write
// markup into the page (Trusted Types), this is the only one.
const policy = globalThis.trustedTypes?.createPolicy("slash-rc-markdown", { createHTML: render });
export function layOut(node, text, plan = false) {
  node.innerHTML = policy ? policy.createHTML(text, plan) : render(text, plan);
  return node;
}

// The first words of what was laid out in `node`, without their marks: enough for a line.
export function beginning(node) {
  for (const block of node.querySelectorAll("p, li, pre, h3, h4, h5, h6, th, td")) {
    const own = [...block.childNodes].filter((n) => !n.matches?.("p, ul, ol, pre, blockquote, div")), text = own.map((n) => n.textContent).join("").replace(/\s+/g, " ").trim();
    if (text) return text.slice(0, 300);
  }
  return "";
}

// Whether what was laid out still has every word, and every sign that is no markup. Markdown has places whose words don't show, such as
// where a link goes.
const letters = (s) => s.replace(/[^\p{L}\p{N}_\\/$]+/gu, "");
export const saysAll = (node, text) => letters(node.textContent) === letters(String(text).replace(/^([>\s]*)\d{1,9}[.)](?=\s)/gm, "$1").replace(/^([>\s]*(?:`{3,}|~{3,}))[\w+#.-]*[ \t]*$/gm, "$1"));
