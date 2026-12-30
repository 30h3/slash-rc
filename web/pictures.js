// Pictures that go along with what somebody writes, and this phone's copies of whatever a conversation shows (shown.js, large.js).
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
const AGAIN_MS = 1000; // until the next try for somebody who waits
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
const dropWhere = (which) => shelf((s) => { s.openCursor().onsuccess = ({ target: { result: c } }) => { if (c) { if (which(c.value)) c.delete(); c.continue(); } }; });

// ---------------------------------------------------------------- this phone's copies, and the way to the computer

export class Album {
  // ask(method, sid, body): a request about a picture of that session. ready(): whether there can be one now. held(): the ids of those that
  // haven't gone yet. most: how many bytes one may have that comes by itself. place: the computer's, see computer.js.
  constructor({ place = "", ask, ready, held, most = Infinity }) {
    Object.assign(this, { place, ask, ready, held, most, all: new Map(), needed: new Set(), making: Promise.resolve(), carrying: Promise.resolve(), restored: Promise.resolve(), shelved: new Set(), waits: new Set() });
  }

  get(id) {
    return this.all.get(id);
  }

  // Keeps what is known of one: { type, small, middle, whole } (blobs) and `shape`, its width by its height. Of a film: { still, whole }. The oldest go
  // when there are too many, but nothing that somebody looks at or waits for (`needed`).
  put(id, what) {
    const p = Object.assign(this.all.get(id) || { id }, what), held = this.held();
    const size = ({ small, middle, still, whole, parts = {} }) => [small, middle, still, whole, ...Object.values(parts).flat()].reduce((n, b) => n + (b?.size || 0), 0);
    this.all.delete(id);
    this.all.set(id, p);
    let sum = [...this.all.values()].reduce((n, x) => n + size(x), 0);
    for (const x of this.all.values()) {
      if (sum <= KEPT) break;
      if (x === p || held.has(x.id) || this.needed.has(x.id)) continue;
      sum -= size(x);
      this.drop(x.id);
    }
    return p;
  }

  drop(id) {
    for (const url of Object.values(this.all.get(id)?.urls || {})) URL.revokeObjectURL(url);
    this.all.delete(id);
  }

  // Where an <img> finds it: the small one, the middle one or the whole one, if this phone has that.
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

  // One to look at: what this phone has of it, or else what the computer still has. which: "small", "middle", which has 1200 pixels at most and is the
  // whole one where there is no such, "still", which is the middle one of a film, or "whole": a picture, a film or any other file. It comes in pieces, and
  // what is here of it stays for the next time. wanted(): whether somebody still waits for it. told(n): so many bytes are here now, or null while the computer can't be reached. With it,
  // that only makes it take longer. most: how many bytes a whole one may have. Returns whether it is here now.
  async look(sid, id, which, { wanted = () => true, told = null, most = Infinity } = {}) {
    await this.restored;
    const own = this.all.get(id);
    if (own?.[which] || (which === "middle" && own?.whole)) return true;
    if (which === "small") {
      const r = await this.piece(sid, { id }, wanted, told);
      if (!r?.data) return false;
      this.put(id, { small: new Blob([fromB64u(r.data)], { type: r.type }) });
      this.tell(id);
      return true;
    }
    const parts = (this.put(id, {}).parts ??= {});
    let kind = which, got = (parts[kind] ??= []);
    for (let n = 0; n < (got.of ?? 1); n++) {
      if (got[n]) continue;
      const r = wanted() && (await this.piece(sid, { id, n, ...(which !== "whole" && { as: "middle" }) }, wanted, told));
      if (!r || (r.whole && which === "still")) return false; // that would be the film
      if (r.whole) got = parts[(kind = "whole")] ??= []; // a part of that may be here already
      Object.assign(got, { of: r.of, type: r.type })[n] = new Blob([fromB64u(r.data)]);
      if (kind === "whole" && got.of * got[0].size > most) return false;
      told?.(got.reduce((sum, b) => sum + b.size, 0));
    }
    delete parts[kind];
    this.put(id, { [kind]: new Blob(got, { type: got.type }) });
    this.tell(id);
    return true;
  }

  // One piece. Asking for it again only reads, so whoever waits for it needn't do that themselves when the connection is lost for a while, or when the
  // computer takes no more requests right now. What it has refused isn't tried again.
  async piece(sid, body, wanted, told) {
    for (;;) {
      try {
        return await this.ask("GET", sid, body);
      } catch (e) {
        const lost = e instanceof LinkError && !e.status;
        if (!told || !(lost || e.code === "slow")) throw e;
        if (lost) told(null);
        do await new Promise((r) => { setTimeout(r, AGAIN_MS); }); while (wanted() && !this.ready());
        if (!wanted()) return null;
      }
    }
  }

  // Gets the whole of something that somebody has tapped on, and says how far it is wherever that stands. Returns whether it is here.
  async bring(sid, id) {
    const coming = { n: 0, waits: false }, mine = () => this.all.get(id)?.coming === coming;
    this.needed.add(id);
    this.put(id, { coming, trouble: "" });
    this.tell(id);
    try {
      return await this.look(sid, id, "whole", { wanted: mine, told: (n) => { Object.assign(coming, n === null ? { waits: true } : { n, waits: false }); this.tell(id); } });
    } catch (e) {
      if (mine()) this.put(id, { trouble: e instanceof LinkError ? e.message : "Something went wrong. Try again." });
      return false;
    } finally {
      if (mine()) this.stop(id);
    }
  }

  // Nobody waits for it any more. What is here of it stays.
  stop(id) {
    this.needed.delete(id);
    this.put(id, { coming: null });
    this.tell(id);
  }

  // There is news of one: whatever shows it is drawn anew.
  tell(id) {
    for (const n of document.querySelectorAll(`[data-pic="${CSS.escape(id)}"]`)) n.paint();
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
      Promise.all([p.whole.arrayBuffer(), p.small?.arrayBuffer()]).then(([whole, small]) => this.shelved.has(id) && shelf((s) => s.put({ id, type: p.type, shape: p.shape, whole, small, at: Date.now(), place: this.place })));
    }
    for (const id of this.shelved) {
      if (held.has(id)) continue;
      this.shelved.delete(id);
      shelf((s) => s.delete(id));
    }
  }

  // Brings back those with these ids, as far as they are still there.
  restore(ids) {
    return (this.restored = dropWhere((p) => !(p.at > Date.now() - DAY)).then(async () => {
      for (const id of ids) {
        const p = await shelf((s) => s.get(id), "readonly");
        if (!p) continue;
        this.shelved.add(id);
        this.put(id, { type: p.type, shape: p.shape, whole: new Blob([p.whole], { type: p.type }), small: p.small && new Blob([p.small], { type: "image/jpeg" }) });
      }
    }));
  }

  // This phone isn't paired with that computer any more.
  clear() {
    for (const id of [...this.all.keys()]) this.drop(id);
    this.shelved.clear();
    this.waits.clear();
    this.needed.clear();
    dropWhere((p) => (p.place || "") === this.place);
  }

  // ---- in the conversation

  // Those in sight come from the computer, one after another: a relay lets only so much through, and a long conversation may have many. A tile has
  // { sid, pic, which } and paint().
  get sight() {
    return (this.eye ??= new IntersectionObserver((all) => {
      for (const { target: b, isIntersecting } of all) {
        isIntersecting ? this.waits.add(b) : this.waits.delete(b);
        if (!b.isConnected) this.eye.unobserve(b); // its message has gone
      }
      this.fill();
    }));
  }

  // busy: something is on the whole screen, and that comes first.
  async fill(busy = this.busy) {
    this.busy = busy;
    if (this.filling || busy) return;
    this.filling = true;
    for (const b of this.waits) {
      if (!this.ready() || this.busy) break;
      try {
        if (b.isConnected) await this.show(b);
      } catch (e) {
        if (!e.status || e.code === "slow") { // no answer: the connection is lost, or slow
          clearTimeout(this.rest);
          this.rest = setTimeout(() => this.fill(), 3000);
          break;
        }
        if (e.code === "gone") this.put(b.pic, { gone: true });
      }
      b.paint();
      this.waits.delete(b);
      this.eye.unobserve(b);
    }
    this.filling = false;
  }

  // What a tile shows by itself. Where that would be too much for a relay it is the small one, and a tap gets the other. Where there is no small one, as
  // on Linux, the tile of one shows the whole one, if that is small enough to come instead.
  async show({ sid, pic, which }) {
    const { most } = this;
    if (which === "still") return this.look(sid, pic, which);
    if (which === "small") return (await this.look(sid, pic, which)) || this.look(sid, pic, "whole", { most: most / 5 });
    if (await this.look(sid, pic, which, { most }).catch((e) => { if (e.code !== "enough") throw e; })) return true;
    this.put(pic, { large: true });
    return this.look(sid, pic, "small");
  }
}

// ---------------------------------------------------------------- in the message box

// Shows which ones go along. pictures: { id, type }; one without a type is being made ready. open(id): shows one large. out(id): takes one out.
export function along(root, album, pictures, { open, out }) {
  const many = pictures.length, had = new Map([...root.children].map((n) => [n.pic, n]));
  root.hidden = !many;
  root.dataset.says = many === 1 ? "A picture goes along." : `${many} pictures go along.`; // where there is no room for more
  order(root, pictures.map(({ id, type }, i) => {
    let n = had.get(id);
    const name = many > 1 ? `picture ${i + 1} of ${many}` : "the picture";
    if (!n) {
      n = el("li", {}, el("button", { class: "pic", type: "button", onclick: () => open(id) }, el("span", { class: "dot busy" })), el("button", { class: "out", type: "button" }, icon("cross")));
      n.pic = id;
      n.lastChild.addEventListener("click", () => {
        const near = n.nextElementSibling || n.previousElementSibling, focused = document.activeElement === n.lastChild;
        out(id);
        if (focused) (near?.lastChild || $("picture")).focus();
      });
    }
    const [look, drop] = n.children, src = album.url(id, "small") || album.url(id, "whole");
    if (type && src && look.firstChild.nodeName !== "IMG") look.replaceChildren(el("img", { src, alt: "", draggable: "false" }));
    look.disabled = !type;
    for (const [b, says] of [[look, type ? `Look at ${name}` : `Getting ${name} ready`], [drop, `Take out ${name}`]]) if (b.getAttribute("aria-label") !== says) b.setAttribute("aria-label", says);
    return n;
  }));
}
