// What stands in a conversation besides words: pictures, films, files and pages.
//
// Pictures, and how a film begins, come by themselves once they are in sight (Album in pictures.js). A film and a file come after a tap: they say how
// large they are before it and how far they are after it, and another tap stops them. A file with words in it opens in the app, a page in the browser,
// and anything else is saved.
import { el, icon, order } from "./ui.js";
import { aboutFile, aboutPage, andMore, bytes, isFilm, isPicture, soFar } from "./words.js";

const SHAPES = { given: [0.45, 1.6], shown: [0.45, 4], looked: [0.7, 1.6] }; // the width of a tile by its height: of something longer it shows a part
const WORDS = 1e6; // bytes of a file that opens in the app
const HAS_WORDS = /^(text\/(?!html)|application\/(json|xml|yaml)$)/, MAY_HAVE = "application/octet-stream"; // which of them do, by their types
const CALM = /^(image\/(jpeg|png|webp|gif)|video\/|application\/pdf$)/; // what no browser would run as a page

// How high a tile is doesn't depend on what it shows, so nothing moves when that comes in. by: its width by its height, if anybody knows.
function shape(n, as, by) {
  const [least, most] = SHAPES[as];
  if (by > 0) n.style.setProperty("--shape", Math.min(most, Math.max(least, by)));
}
// … and one that stands large isn't wider than its own pixels.
function sized(n, { w, h }) {
  if (!(w > 0 && h > 0)) return;
  shape(n, "shown", w / h);
  n.style.setProperty("--w", `${w}px`);
  n.classList.add("sized");
}

// How often somebody has touched the screen or a key. What was on its way meanwhile doesn't open over whatever they are doing by now, nor over a
// request that they may not have seen yet.
let touched = 0;
for (const how of ["pointerdown", "keydown"]) addEventListener(how, () => { touched++; }, true);

export class Shown {
  // large: what shows one on the whole screen. asked(): the id of the request that is open, if one is.
  constructor({ large, asked }) {
    Object.assign(this, { album: null, large, asked });
  }

  // album: this phone's copies of what the session on the screen shows. They are its computer's.
  of(album) {
    this.album = album;
    this.large.of(album);
  }

  // Everything that one record of the tool shows, in `n`: what can be seen at once, then the others in a row each, and its caption.
  all(sid, n, { files = [], more = 0, page = null, text = "" }) {
    const seen = files.filter((f) => !f.gone && (isPicture(f) || isFilm(f))), rows = new Map([...n.children].filter((c) => c.pic).map((c) => [c.pic, c]));
    n.seen = seen.length ? this.pictures(sid, seen, "shown", n.seen) : null;
    order(n, [n.seen, ...files.filter((f) => !seen.includes(f)).map((f) => {
      if (f.gone) return this.lost(f);
      const row = rows.get(f.id) || this.later(sid, f);
      row.file = f;
      row.paint();
      return row;
    }), page && this.page(page), more > 0 && el("p", { class: "muted" }, andMore(more)), text && el("p", { class: "caption" }, text)].filter(Boolean));
    n.hidden = !n.children.length;
  }

  // Pictures that stand together, and among those that the tool sent the films. as: "given" with a message, "shown" large, or "looked" in a quiet row
  // under the steps that looked at them. had: where they stood until now. Those that stay are the same nodes, so nothing flickers or loses the focus.
  pictures(sid, list, as = "given", had = null) {
    const box = had || el("div", { class: `pics ${as}` }), old = new Map([...box.children].map((n) => [n.pic, n])), many = list.length;
    if (as !== "looked") box.dataset.across = as === "shown" && (many === 2 || many === 4) ? 2 : Math.min(many, 3);
    box.list = list.filter((f) => !isFilm(f));
    order(box, list.map((f, i) => {
      const n = old.get(f.id) || (isFilm(f) ? this.later(sid, f) : this.tile(sid, f, as, box));
      Object.assign(n, { file: f, many: many > 1, nth: many > 1 ? `Picture ${i + 1} of ${many}` : "Picture" });
      if (n.paint() || n.sought) return n;
      n.sought = true; // once: what couldn't be had isn't asked for again whenever something else here changes
      this.album.sight.observe(n);
      return n;
    }));
    return box;
  }

  // ---- a picture

  tile(sid, { id }, as, box) {
    const { album } = this, large = as === "shown", which = large ? "middle" : "small";
    const n = el("button", { class: "pic", type: "button", data: { pic: id }, onclick: () => this.large.pictures(sid, box.list, id) });
    let img = null, bad = false, is = "";
    // Draws it with what this phone has of it. Returns whether nothing better is to come.
    const paint = () => {
      const p = album.get(id) || {}, { name, size, w, h } = n.file, best = (which === "small" ? ["small", "middle", "whole"] : ["middle", "whole", "small"]).find((x) => p[x]), src = best && album.url(id, best);
      if (large) sized(n, n.file);
      else shape(n, as, w > 0 && h > 0 ? w / h : p.shape);
      n.classList.toggle("tiny", large && Math.max(w, h) < 120); // it would be a blur in a square
      if (src && img?.src !== src) {
        img = el("img", { src, alt: "", draggable: "false" });
        img.addEventListener("load", ({ target: t }) => { p.shape = t.naturalWidth / t.naturalHeight; if (!w && !large) shape(n, as, p.shape); });
        img.addEventListener("error", () => { bad = true; paint(); });
      }
      const has = !!img && !bad, gone = !has && !!p.gone, says = bad ? "This browser can't show it" : gone ? "Not there any more" : p.large && !p.middle && !p.whole ? bytes(size || 0) : "";
      const label = [name, n.nth, says && says[0].toLowerCase() + says.slice(1)].filter(Boolean).join(", "), now = `${has && img.src} ${label}`;
      if (now !== is) {
        is = now;
        n.disabled = gone;
        n.setAttribute("aria-label", label);
        n.replaceChildren(has ? img : icon("picture"), says && el("span", { class: has ? "over" : "" }, says));
      }
      return !!best && (which === "small" || best !== "small");
    };
    return Object.assign(n, { sid, pic: id, which, paint });
  }

  // ---- a film and a file

  // A film is a tile that shows how it begins, if the computer has a still of it, and below that its name. Where several stand together there is only its
  // size in a corner. Any other file is a row.
  later(sid, f) {
    const { id } = f, { album } = this, film = isFilm(f), name = el("bdi"), about = el("span", { class: "about" }), act = el("span", { class: "sr" }), view = film ? el("span", { class: "view" }) : icon("file");
    const n = el("button", { class: film ? "film" : "item", type: "button", data: { pic: id } }, view, el("span", { class: "words" }, name, " ", about, act));
    let sign = null, still = null;
    // Returns whether nothing better is to come by itself.
    n.paint = () => {
      const { coming, whole, trouble, still: has } = album.get(id) || {}, { name: called, size, type, w } = n.file, small = n.many && !trouble;
      const does = coming ? "stop" : film ? "play" : HAS_WORDS.test(type) && size <= WORDS ? "chevron" : "save";
      const says = coming ? (coming.waits ? "Waiting for your computer…" : soFar(coming.n, size)) : trouble || (small && size >= 0 ? bytes(size) : [aboutFile(n.file).about, whole && "loaded"].filter(Boolean).join(" · "));
      if (sign?.does !== does) {
        const other = Object.assign(icon(does, "does"), { does });
        sign ? sign.replaceWith(other) : (film ? view : n).append(other);
        sign = other;
      }
      if (film && w > 0) sized(n, n.file);
      if (has && !still) view.prepend((still = el("img", { src: album.url(id, "still"), alt: "", draggable: "false" })));
      name.textContent = called;
      name.className = small ? "sr" : "called";
      about.textContent = says;
      act.textContent = { stop: "stop", play: "play", chevron: "open", save: "save" }[does];
      n.classList.toggle("small", small);
      n.toggleAttribute("data-coming", !!coming);
      n.style.setProperty("--done", `${coming && size ? Math.min(100, (100 * coming.n) / size) : 0}%`);
      return !film || !(w > 0) || !!has;
    };
    n.addEventListener("click", async () => {
      if (album.get(id)?.coming) return album.stop(id);
      const then = touched, ask = this.asked(), other = () => touched !== then || (this.asked() && this.asked() !== ask);
      if (!album.get(id)?.whole && (!(await album.bring(sid, id)) || other() || !n.isConnected || document.querySelector("dialog[open]"))) return;
      this.open(n.file, album.get(id).whole);
    });
    return Object.assign(n, { sid, pic: id, which: "still", file: f });
  }

  async open(f, blob) {
    if (isFilm(f)) return this.large.film(f, blob);
    const words = HAS_WORDS.test(f.type) || f.type === MAY_HAVE ? await wordsOf(blob) : null;
    if (words === null) save(blob, f.name);
    else this.large.text(f, words, blob);
  }

  lost(f) {
    const { about, gone } = aboutFile(f);
    return el("div", { class: "item lost" }, icon("file"), el("span", {}, el("bdi", { class: "called" }, f.name), el("span", { class: "about" }, `${about}. ${gone}`)));
  }

  // ---- a page

  page({ title, url, what, again }) {
    const about = [icon("page"), el("span", {}, el("bdi", { class: "called" }, title), el("span", { class: "about" }, aboutPage({ what, again, url })))];
    return /^https:\/\//.test(url) ? el("a", { class: "item", href: url, target: "_blank", rel: "noopener noreferrer" }, about, icon("out", "does")) : el("div", { class: "item lost" }, about);
  }
}

// The words of a file, or null if it has too many of them, or something else in it. Colours that are meant for a terminal are left out.
async function wordsOf(blob) {
  if (blob.size > WORDS) return null;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await blob.arrayBuffer()).replace(/\x1b\[[\d;]*m/g, "");
    return /[\0-\x08\x0e-\x1f]/.test(text) ? null : text;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- out of the app

// Saves it under its name. HTML, for example, never gets a type with which a browser that opens it instead would run it as a page of this app.
export function save(blob, name) {
  const url = URL.createObjectURL(CALM.test(blob.type) ? blob : new Blob([blob], { type: MAY_HAVE }));
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}

// Hands it to another app, on a phone or tablet whose browser can do that: over a home network without HTTPS none can.
const asFile = (blob, name) => new File([blob], name, { type: blob.type });
export const canShare = (blob, name) => matchMedia("(pointer: coarse)").matches && !!navigator.canShare?.({ files: [asFile(blob, name)] });
export const share = (blob, name) => navigator.share({ files: [asFile(blob, name)] });
