// Pictures that go along with what somebody writes, and those that the conversation shows.
//
// One that somebody has chosen is written anew first: upright, 2000 pixels at most, and with nothing in it but what it shows, so where and when
// a photo was taken stays on the phone. It goes to the computer in pieces, ahead of its words, once somebody sends those. Nothing here sends
// anything again by itself: what didn't get there goes on from where it was when somebody sends it again.
import { fromB64u, toB64u } from "./encode.js";
import { LinkError } from "./link-base.js";
import { $, el, icon, order } from "./ui.js";

const LONGEST = 2000, PREVIEW = 480; // pixels
const PNG = 3 * 1024 * 1024, SMALL = 40e3; // bytes with which a PNG still stays one, and of a preview
const FILE = 100e6; // bytes of a file: a larger one may be more than a phone can open
const KEPT = 64 * 1024 * 1024; // bytes of pictures in memory
const DAY = 24 * 3600e3;
const TOO_BIG = "This picture is too big.";

// ---------------------------------------------------------------- making one ready

// What a file shows, as a new picture: { type, whole, small, shape }. most: bytes that the computer takes.
async function written(file, most) {
  if (file.size > FILE) throw new LinkError(TOO_BIG);
  const url = URL.createObjectURL(file), img = new Image(), sheet = document.createElement("canvas"), pen = sheet.getContext("2d");
  // clear: what is transparent stays so. In a JPEG nothing is, so there it lies on white.
  const draw = (longest, clear) => {
    const { naturalWidth: w, naturalHeight: h } = img, by = Math.min(1, longest / Math.max(w, h));
    sheet.width = Math.max(1, Math.round(w * by));
    sheet.height = Math.max(1, Math.round(h * by));
    pen.imageSmoothingQuality = "high";
    if (!clear) {
      pen.fillStyle = "white";
      pen.fillRect(0, 0, sheet.width, sheet.height);
    }
    pen.drawImage(img, 0, 0, sheet.width, sheet.height);
  };
  // The first of these qualities with which it is small enough.
  const jpeg = async (most, qualities) => {
    for (const q of qualities) {
      const b = await new Promise((yes) => { sheet.toBlob(yes, "image/jpeg", q); });
      if (b && b.size <= most) return b;
    }
    return null;
  };
  try {
    await new Promise((yes, no) => { img.onload = yes; img.onerror = no; img.src = url; }).then(() => img.naturalWidth || Promise.reject()).catch(() => {
      throw new LinkError("This browser can't read it. Pictures as JPEG, PNG, WebP or GIF work.");
    });
    let whole = null;
    if (file.type === "image/png") { // a screenshot keeps its letters sharp
      draw(LONGEST, true);
      whole = await new Promise((yes) => { sheet.toBlob(yes, "image/png"); });
      if (whole?.size > Math.min(PNG, most)) whole = null;
    }
    if (!whole) {
      draw(LONGEST);
      whole = await jpeg(most, [0.85, 0.6]);
    }
    if (!whole) throw new LinkError(TOO_BIG);
    draw(PREVIEW);
    return { type: whole.type, whole, small: await jpeg(SMALL, [0.7, 0.5, 0.3, 0.1]), shape: sheet.width / sheet.height };
  } finally {
    URL.revokeObjectURL(url);
    sheet.width = sheet.height = 0; // an iPhone gives a page only so much for these
  }
}

// ---------------------------------------------------------------- what hasn't gone yet, for when the page is loaded again

// Phones load a page again by themselves when somebody comes back to it. Pictures are too large for where drafts are, so they are in the
// browser's database until they have gone. If it has none, or no room, they are only in memory.
let opened = null;
const base = () => (opened ??= new Promise((yes) => {
  try {
    const r = indexedDB.open("slash-rc", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("pictures", { keyPath: "id" });
    r.onsuccess = () => { r.result.onclose = () => { opened = null; }; yes(r.result); };
    r.onerror = r.onblocked = () => yes(null);
  } catch { yes(null); }
}));
async function shelf(how, mode = "readwrite") {
  const db = await base();
  return db && new Promise((yes) => {
    try {
      const t = db.transaction("pictures", mode), r = how(t.objectStore("pictures"));
      t.oncomplete = () => yes(r?.result ?? null);
      t.onerror = t.onabort = () => yes(null);
    } catch { yes(null); }
  });
}
const dropOld = () => shelf((s) => { s.openCursor().onsuccess = ({ target: { result: c } }) => { if (c) { if (!(c.value.at > Date.now() - DAY)) c.delete(); c.continue(); } }; });

// ---------------------------------------------------------------- this phone's copies, and the way to the computer

export class Album {
  // ask(method, sid, body): a request about a picture of that session. ready(): whether there can be one now. held(): the ids of those that
  // haven't gone yet. open(sid, picture): somebody wants to see it large.
  constructor({ ask, ready, held, open }) {
    Object.assign(this, { ask, ready, held, open, all: new Map(), making: Promise.resolve(), carrying: Promise.resolve(), restored: Promise.resolve(), shelved: new Set(), waits: new Set() });
  }

  get(id) {
    return this.all.get(id);
  }

  // Keeps what is known of one: { type, small, whole } (blobs) and `shape`, its width by its height. The oldest go when there are too many.
  put(id, what) {
    const p = { ...this.all.get(id), id, ...what }, held = this.held(), size = (x) => (x.small?.size || 0) + (x.whole?.size || 0);
    this.all.delete(id);
    this.all.set(id, p);
    let sum = [...this.all.values()].reduce((n, x) => n + size(x), 0);
    for (const x of this.all.values()) {
      if (sum <= KEPT) break;
      if (x === p || held.has(x.id)) continue;
      sum -= size(x);
      this.drop(x.id);
    }
    return p;
  }

  drop(id) {
    for (const url of Object.values(this.all.get(id)?.urls || {})) URL.revokeObjectURL(url);
    this.all.delete(id);
  }

  // Where an <img> finds it: the small one or the whole one, if this phone has that.
  url(id, which) {
    const p = this.all.get(id);
    if (!p?.[which]) return null;
    p.urls ??= {};
    return (p.urls[which] ??= URL.createObjectURL(p[which]));
  }

  // Makes one ready that somebody has chosen, unless they have taken it out again meanwhile. One after another, since a photo takes a lot of
  // memory for a moment.
  make(id, file, most) {
    const made = this.making.then(async () => (this.held().has(id) ? this.put(id, await written(file, most)) : null));
    this.making = made.catch(() => {});
    return made;
  }

  // Takes pictures to the computer, a piece of `most` bytes after the other, and one lot of them after the other. Of one that is there already,
  // or a part of it, that part doesn't go again. told(i): the i-th is on its way, or null once all are there. If it returns false, this ends.
  carry(...lot) {
    const there = this.carrying.then(() => this.take(...lot));
    this.carrying = there.catch(() => {});
    return there;
  }

  async take(ids, sid, epoch, most, told) {
    await this.restored;
    const tell = (i) => { if (!told(i)) throw new LinkError("Not wanted any more.", { code: "unwanted" }); };
    for (const [i, id] of ids.entries()) {
      const own = this.all.get(id);
      if (!own?.whole) continue; // it went with an earlier message: the computer has it, or will say that it hasn't
      const [bytes, small] = await Promise.all([own.whole, own.small].map(async (b) => b && new Uint8Array(await b.arrayBuffer()))), of = Math.ceil(bytes.length / most);
      for (let n = 0, back = 0; n < of;) {
        tell(i);
        const piece = { epoch, id, type: own.type, size: bytes.length, n, of, data: toB64u(bytes.subarray(n * most, (n + 1) * most)), ...(n === 0 && small && { small: toB64u(small) }) };
        try {
          const r = await this.ask("POST", sid, piece);
          n = r.ready ? of : Math.max(n + 1, r.have || 0);
        } catch (e) {
          if (e.code !== "piece" || !(e.data?.have < n) || back++ > 2) throw e;
          n = e.data.have; // the computer has less of it than it had
        }
      }
    }
    tell(null);
  }

  // One to look at: what this phone has of it, or else what the computer still has. which: "small" or "whole". It may have no small one.
  // wanted(): whether somebody still waits for it.
  async look(sid, id, which, wanted = () => true) {
    await this.restored;
    if (this.all.get(id)?.[which]) return;
    if (which === "small") {
      const r = await this.ask("GET", sid, { id });
      return void this.put(id, r.data ? { small: new Blob([fromB64u(r.data)], { type: r.type }) } : {});
    }
    const parts = [];
    let type;
    for (let n = 0, of = 1; n < of; n++) {
      if (!wanted()) return;
      const r = await this.ask("GET", sid, { id, n });
      ({ of, type } = r);
      parts.push(fromB64u(r.data));
    }
    this.put(id, { whole: new Blob(parts, { type }) });
  }

  // ---- for when the page is loaded again

  // Keeps there what hasn't gone yet, and nothing else: once what is happening right now is over, since what leaves the box is a message then.
  shelve() {
    this.shelving ??= Promise.resolve().then(() => { this.shelving = null; this.shelveNow(); });
  }

  shelveNow() {
    const held = this.held();
    for (const id of held) {
      const p = this.all.get(id);
      if (!p?.whole || this.shelved.has(id)) continue;
      this.shelved.add(id);
      Promise.all([p.whole.arrayBuffer(), p.small?.arrayBuffer()]).then(([whole, small]) => this.shelved.has(id) && shelf((s) => s.put({ id, type: p.type, shape: p.shape, whole, small, at: Date.now() })));
    }
    for (const id of this.shelved) {
      if (held.has(id)) continue;
      this.shelved.delete(id);
      shelf((s) => s.delete(id));
    }
  }

  // Brings back those with these ids, as far as they are still there.
  restore(ids) {
    return (this.restored = dropOld().then(async () => {
      for (const id of ids) {
        const p = await shelf((s) => s.get(id), "readonly");
        if (!p) continue;
        this.shelved.add(id);
        this.put(id, { type: p.type, shape: p.shape, whole: new Blob([p.whole], { type: p.type }), small: p.small && new Blob([p.small], { type: "image/jpeg" }) });
      }
    }));
  }

  // This phone isn't paired any more.
  clear() {
    for (const id of [...this.all.keys()]) this.drop(id);
    this.shelved.clear();
    this.waits.clear();
    shelf((s) => s.clear());
  }

  // ---- in the conversation

  // The pictures of a message. How high they are doesn't depend on what they show, so nothing moves when one comes in.
  figures(sid, pictures) {
    const many = pictures.length;
    return el("div", { class: "pics", data: { across: Math.min(many, 3) } }, pictures.map(({ id }, i) => {
      const b = el("button", { class: "pic", type: "button", "aria-label": many > 1 ? `Picture ${i + 1} of ${many}` : "Picture", onclick: () => this.open(sid, id) }, icon("picture"));
      Object.assign(b, { sid, pic: id });
      if (!this.paint(b)) this.sight.observe(b);
      return b;
    }));
  }

  paint(b) {
    const url = this.url(b.pic, "small") || this.url(b.pic, "whole"), { shape } = this.all.get(b.pic) || {};
    if (!url) return false;
    const img = el("img", { src: url, alt: "", draggable: "false" }), as = (shape) => b.style.setProperty("--shape", Math.min(1.6, Math.max(0.45, shape)));
    if (shape) as(shape);
    else img.addEventListener("load", () => { const p = this.all.get(b.pic), shape = img.naturalWidth / img.naturalHeight; if (p) p.shape = shape; as(shape); });
    b.replaceChildren(img);
    return true;
  }

  // Those in sight come from the computer, one after another: a relay lets only so much through, and a long conversation may have many.
  get sight() {
    return (this.eye ??= new IntersectionObserver((all) => {
      for (const { target: b, isIntersecting } of all) {
        isIntersecting ? this.waits.add(b) : this.waits.delete(b);
        if (!b.isConnected) this.eye.unobserve(b); // its message has gone
      }
      this.fill();
    }));
  }

  async fill() {
    if (this.filling) return;
    this.filling = true;
    for (const b of this.waits) {
      if (!this.ready()) break;
      try {
        if (b.isConnected) await this.look(b.sid, b.pic, "small");
        this.paint(b);
      } catch (e) {
        if (!e.status) { // no answer: the connection is lost, or slow
          clearTimeout(this.rest);
          this.rest = setTimeout(() => this.fill(), 3000);
          break;
        }
        if (e.code === "gone") {
          b.disabled = true;
          b.setAttribute("aria-label", `${b.getAttribute("aria-label")}, not there any more`);
          b.append(el("span", {}, "Not there any more"));
        }
      }
      this.waits.delete(b);
      this.eye.unobserve(b);
    }
    this.filling = false;
  }
}

// ---------------------------------------------------------------- in the message box

// Shows which ones go along. pictures: { id, type }; one without a type is being made ready. out(id): takes one out. fixed: they are on their way.
export function along(root, album, pictures, { sid, out, fixed }) {
  const many = pictures.length, had = new Map([...root.children].map((n) => [n.pic, n]));
  root.hidden = !many;
  root.dataset.says = many === 1 ? "A picture goes along." : `${many} pictures go along.`; // where there is no room for more
  order(root, pictures.map(({ id, type }, i) => {
    let n = had.get(id);
    const name = many > 1 ? `picture ${i + 1} of ${many}` : "the picture";
    if (!n) {
      n = el("li", {}, el("button", { class: "pic", type: "button", onclick: () => album.open(sid, id) }, el("span", { class: "dot busy" })), el("button", { class: "out", type: "button" }, icon("cross")));
      n.pic = n.firstChild.pic = id;
      n.lastChild.addEventListener("click", () => {
        const near = n.nextElementSibling || n.previousElementSibling, focused = document.activeElement === n.lastChild;
        out(id);
        if (focused) (near?.lastChild || $("picture")).focus();
      });
    }
    const [look, drop] = n.children;
    if (type && look.firstChild.nodeName !== "IMG") album.paint(look);
    look.disabled = !type;
    drop.disabled = fixed;
    for (const [b, says] of [[look, type ? `Look at ${name}` : `Getting ${name} ready`], [drop, `Take out ${name}`]]) if (b.getAttribute("aria-label") !== says) b.setAttribute("aria-label", says);
    return n;
  }));
}

// ---------------------------------------------------------------- large

// One picture on the whole screen. A tap closes it, and so do Escape and the way back.
export class Large {
  constructor(album) {
    const box = $("large");
    Object.assign(this, { album, box, img: box.querySelector("img"), says: $("large-says") });
    box.addEventListener("click", () => this.close());
    box.addEventListener("close", () => {
      if (history.state?.picture) history.back();
      this.img.removeAttribute("src");
    });
    addEventListener("popstate", () => this.close());
  }

  close() {
    if (this.box.open) this.box.close();
  }

  async show(sid, id) {
    const { album, box, img, says } = this, at = (this.at = {});
    const paint = () => { const url = album.url(id, "whole") || album.url(id, "small"); img.hidden = !url; if (url) img.src = url; };
    paint();
    says.textContent = album.get(id)?.whole ? "" : "Loading…";
    says.classList.remove("error");
    box.showModal();
    history.pushState({ picture: true }, "");
    try {
      await album.look(sid, id, "whole", () => this.at === at && box.open);
      if (this.at !== at || !box.open) return;
      paint();
      says.textContent = "";
    } catch (e) {
      if (this.at !== at) return;
      says.textContent = e instanceof LinkError ? e.message : "Something went wrong. Open it again.";
      says.classList.add("error");
    }
  }
}
