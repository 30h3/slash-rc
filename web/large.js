// Something on the whole screen: the pictures that stand together, one beside the other, a film, or the words of a file. The cross, Escape and the way
// back close it, and on a phone so does a picture that is pulled down.
import { LinkError } from "./link-base.js";
import { layOut } from "./markdown.js";
import { canShare, save, share } from "./shown.js";
import { $, el, icon } from "./ui.js";
import { soFar } from "./words.js";

const SLOW_MS = 400; // until it says that something is loading
const LARGE = 1e6; // bytes of a picture of which one of 1200 pixels comes first
const TWICE_MS = 300, NEAR = 30, SLIP = 10; // two taps within this time and so many pixels are one gesture, and a finger that moves by so many doesn't tap
const PULL = 90, FLICK = 0.5; // how many pixels a picture has to be pulled down, or how many in a millisecond
const STEP = 80; // pixels that an arrow key moves one that is nearer
const within = (n, least, most) => Math.min(most, Math.max(least, n));

export class Large {
  constructor() {
    const [box, body, title, says, foot, prev, next, sharing, saving] = ["", "-body", "-h", "-says", "-foot", "-prev", "-next", "-share", "-save"].map((x) => $(`large${x}`));
    Object.assign(this, { album: null, box, body, title, says, foot, prev, next, sharing, saving, list: [], pages: [], at: -1, thing: null, far: el("span", { "aria-hidden": "true" }) });
    $("large-close").addEventListener("click", () => this.close());
    prev.addEventListener("click", () => this.go(this.at - 1));
    next.addEventListener("click", () => this.go(this.at + 1));
    saving.addEventListener("click", () => this.thing.blob && save(this.thing.blob, this.thing.name));
    sharing.addEventListener("click", () => share(this.thing.blob, this.thing.name).catch((e) => { if (e.name !== "AbortError") this.tell("It couldn't be shared. Save it instead.", { bad: true }); }));
    box.addEventListener("keydown", (e) => this.key(e));
    box.addEventListener("close", () => {
      if (box.open) return; // something else by now
      if (history.state?.picture) history.back();
      Object.assign(this, { list: [], pages: [], at: -1, thing: null });
      this.sizes.disconnect();
      this.body.replaceChildren();
      this.needs(null);
      this.album.fill(false);
    });
    addEventListener("popstate", () => this.close());
    this.sizes = new ResizeObserver(() => this.fit());
  }

  close() {
    if (this.box.open) this.box.close();
  }

  // Whose pictures it shows from now on. What it showed before may be another computer's.
  of(album) {
    if (album === this.album) return;
    this.needs(null);
    this.album?.fill(false);
    this.album = album;
  }

  // shows: "pictures", "film" or "text".
  open(shows, node) {
    this.box.dataset.shows = shows;
    this.body.replaceChildren(node);
    if (this.box.open) return;
    this.box.showModal();
    history.pushState({ picture: true }, "");
    this.album.fill(true);
  }

  // This phone keeps the one that is on the screen, whatever else comes in.
  needs(id) {
    if (this.needed) this.album.needed.delete(this.needed);
    this.needed = id;
    if (id) this.album.needed.add(id);
  }

  // What Save and Share are about. blob: what is in it, once that is here. type: what it will be.
  offer(name, blob, type = blob?.type) {
    this.thing = { name, blob };
    this.saving.disabled = this.sharing.disabled = !blob;
    this.sharing.hidden = !canShare(new Blob([], { type }), name);
  }

  // far: how far something is, which nobody wants to hear all the time.
  tell(words, { far = "", bad = false } = {}) {
    const many = this.list.length, says = [many > 1 && `${this.at + 1} of ${many}`, words].filter(Boolean).join(" · ");
    if (this.said !== says) this.says.replaceChildren((this.said = says), this.far);
    this.far.textContent = far && ` ${far}`;
    this.says.classList.toggle("bad", bad);
    this.foot.hidden = !says && this.box.dataset.shows !== "pictures"; // below pictures its room stays, so nothing moves when it says something
  }

  // ---- a film, and the words of a file

  film(f, blob) {
    const video = el("video", { src: this.album.url(f.id, "whole"), controls: true, playsinline: true });
    this.needs(f.id);
    this.open("film", video);
    this.title.textContent = f.name;
    this.offer(f.name, blob);
    this.tell("");
    video.addEventListener("error", () => this.tell("This browser can't play it. Save it, and open it in another app.", { bad: true }));
    video.play().catch(() => {}); // some browsers want another tap for that
  }

  text(f, words, blob) {
    const laid = f.type === "text/markdown", n = el("div", { class: `large-text${laid ? " md" : " code"}`, tabindex: "0", role: "region", "aria-labelledby": "large-h" });
    if (!words.trim()) n.append(el("p", {}, "There is nothing in it."));
    else if (laid) layOut(n, words);
    else n.append(el("pre", {}, words));
    this.open("text", n);
    this.title.textContent = f.name;
    this.offer(f.name, blob);
    this.tell("");
  }

  // ---- pictures

  // list: those that stand together. id: the one to begin with.
  pictures(sid, list, id) {
    const pages = list.map((f) => new Page(f, this.album, () => this.close())), row = el("div", { class: "pages", ...(list.length > 1 && { tabindex: "0", role: "group", "aria-label": "Pictures" }) }, pages.map((p) => p.box));
    row.addEventListener("scroll", () => { if (row.clientWidth === this.wide) this.turn(Math.round(row.scrollLeft / this.wide)); }, { passive: true });
    Object.assign(this, { sid, list, pages, row, at: -1 });
    this.open("pictures", row);
    this.sizes.disconnect();
    this.sizes.observe(row);
    this.go(Math.max(0, list.findIndex((f) => f.id === id)));
  }

  go(i) {
    if (!this.pages[i]) return;
    this.wide = this.row.clientWidth;
    this.row.scrollLeft = i * this.wide;
    this.turn(i);
  }

  // The screen was turned, or a window has another size.
  fit() {
    if (!this.pages[this.at]) return;
    this.wide = this.row.clientWidth;
    this.row.scrollLeft = this.at * this.wide;
    for (const p of this.pages) p.fit();
  }

  turn(i) {
    if (i === this.at || !this.pages[i]) return;
    this.pages[this.at]?.move(1, 0, 0);
    this.at = i;
    const f = this.list[i], type = f.type || "image/jpeg", name = f.name || `picture.${type.slice(6).replace("jpeg", "jpg")}`;
    this.title.textContent = f.name || "Picture";
    for (const [b, to] of [[this.prev, i - 1], [this.next, i + 1]]) {
      b.hidden = this.list.length < 2;
      b.setAttribute("aria-disabled", !this.pages[to]);
    }
    this.pages.forEach((p, j) => (Math.abs(j - i) > 1 ? p.clear() : p.paint()));
    this.box.dataset.at = i;
    this.needs(f.id);
    this.offer(name, null, type);
    this.load(f, name);
  }

  // What is here already stays on the screen until the whole one is.
  async load(f, name) {
    const { album, sid, at, list } = this, page = this.pages[at], wanted = () => this.list === list && this.at === at;
    let slow = false, words = "Loading…", far = "";
    const tell = () => { if (slow && wanted()) this.tell(words, { far }); }, timer = setTimeout(() => { slow = true; tell(); }, SLOW_MS);
    const told = (n) => { [words, far] = n === null ? ["Waiting for your computer…", ""] : ["Loading…", f.size ? soFar(n, f.size) : ""]; tell(); };
    this.tell("");
    try {
      if (f.size > LARGE && (await album.look(sid, f.id, "middle", { wanted, told: (n) => { if (n === null) told(n); } }))) page.paint();
      const here = await album.look(sid, f.id, "whole", { wanted, told });
      clearTimeout(timer);
      if (!here || !wanted()) return;
      page.paint();
      this.tell("");
      this.offer(name, album.get(f.id).whole);
      for (const near of [at + 1, at - 1]) {
        if (!list[near] || !wanted()) continue;
        await album.look(sid, list[near].id, "small").catch(() => {}); // it says so itself, once it is the one
        this.pages[near]?.paint();
      }
    } catch (e) {
      clearTimeout(timer);
      if (wanted()) this.tell(e instanceof LinkError ? e.message : "Something went wrong. Open it again.", { bad: true });
    }
  }

  key(e) {
    if (this.box.dataset.shows !== "pictures" || e.metaKey || e.ctrlKey || e.altKey) return;
    const page = this.pages[this.at], [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] || [0, 0], zooms = { "+": 1.5, "=": 1.5, "-": 1 / 1.5 }[e.key];
    if (page.z > 1 && (x || y)) page.move(page.z, page.x - x * STEP, page.y - y * STEP);
    else if (x) this.go(this.at + x);
    else if (zooms) page.zoom(page.z * zooms);
    else return;
    e.preventDefault();
  }
}

// One picture in its page. z: how much larger it is there than when all of it shows. x and y: how far its middle is from that of the page.
class Page {
  constructor(file, album, close) {
    const img = el("img", { alt: "", draggable: "false" }), box = el("div", { class: "page" }, icon("picture"), img);
    Object.assign(this, { file, album, close, img, box, fingers: new Map(), z: 1, x: 0, y: 0, most: 2 });
    img.hidden = true;
    img.addEventListener("load", () => this.fit());
    img.addEventListener("error", () => { img.hidden = true; });
    for (const [how, what] of [["pointerdown", this.down], ["pointermove", this.moved], ["pointerup", this.up], ["pointercancel", this.up]]) box.addEventListener(how, (e) => what.call(this, e));
    box.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
  }

  paint() {
    const { img, album, file: { id } } = this, best = ["whole", "middle", "small"].find((x) => album.get(id)?.[x]), src = best && album.url(id, best);
    if (!src || img.src === src) return;
    this.whole = best === "whole";
    img.src = src;
    img.hidden = false;
  }

  clear() {
    this.img.removeAttribute("src");
    this.img.hidden = true;
  }

  // All of it shows, and it is as large as its own pixels allow. The largest it gets is twice the screen's pixels for each of its own.
  fit() {
    const { img, box, file } = this, { naturalWidth, naturalHeight } = img, { clientWidth: W, clientHeight: H } = box, known = file.w > 0 && file.h > 0;
    if (!naturalWidth || !W) return;
    const [w, h] = known ? [file.w, file.h] : [naturalWidth, naturalHeight], by = Math.min(W / w, H / h, known || this.whole ? 1 : Infinity);
    Object.assign(this, { W, H, w: w * by, h: h * by, most: Math.max(2, 2 / devicePixelRatio / by) });
    box.classList.remove("ease");
    this.move(this.z, this.x, this.y);
  }

  move(z, x, y) {
    if (!this.w) return;
    z = within(z, 1, this.most);
    const { box, img, W, H, w, h } = this, room = (size, all) => Math.max(0, (size * z - all) / 2);
    Object.assign(this, { z, x: within(x, -room(w, W), room(w, W)), y: within(y, -room(h, H), room(h, H)) });
    box.classList.toggle("near", z > 1);
    this.lay(this.x, this.y);
    Object.assign(img.style, { width: `${w * z}px`, height: `${h * z}px` });
  }

  lay(x, y) {
    this.img.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
  }

  // Makes it z times as large, and what was at this place, from the middle of the page, stays there.
  zoom(z, px = 0, py = 0) {
    const by = within(z, 1, this.most) / this.z;
    this.box.classList.add("ease");
    this.move(this.z * by, px - (px - this.x) * by, py - (py - this.y) * by);
  }

  // From the middle of the page.
  place(x, y) {
    const r = this.box.getBoundingClientRect();
    return [x - r.left - r.width / 2, y - r.top - r.height / 2];
  }

  // ---- fingers, or a mouse. A finger that goes sideways while all of the picture shows is the browser's: it turns the page.

  down(e) {
    if (e.button) return;
    const mouse = e.pointerType === "mouse";
    if (mouse) this.box.setPointerCapture(e.pointerId);
    this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
    this.tap = this.fingers.size > 1 ? null : { x: e.clientX, y: e.clientY, at: e.timeStamp, mouse };
    this.pulls = false;
    this.box.classList.remove("ease");
    this.begin(e.timeStamp);
  }

  // Where they are, taken together, and how far apart.
  get hand() {
    const [a, b] = this.fingers.values();
    return b ? { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, apart: Math.hypot(a[0] - b[0], a[1] - b[1]) } : { x: a[0], y: a[1], apart: 0 };
  }

  begin(at) {
    this.from = { ...this.hand, z: this.z, left: this.x, top: this.y, at };
  }

  moved(e) {
    if (!this.fingers.has(e.pointerId)) return;
    this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
    const { from, hand } = this, dx = hand.x - from.x, dy = hand.y - from.y;
    if (hand.apart && from.apart) {
      const by = within((from.z * hand.apart) / from.apart, 1, this.most) / from.z, [px, py] = this.place(from.x, from.y);
      return this.move(from.z * by, px - (px - from.left) * by + dx, py - (py - from.top) * by + dy);
    }
    if (this.tap) {
      if (Math.hypot(dx, dy) < SLIP) return;
      this.pulls = this.z === 1 && !this.tap.mouse && dy > Math.abs(dx);
      this.tap = null;
    }
    if (this.pulls) this.lay(0, Math.max(0, dy));
    else if (this.z > 1) this.move(this.z, from.left + dx, from.top + dy);
  }

  up(e) {
    if (!this.fingers.delete(e.pointerId)) return;
    const { from, tap, last, pulls } = this, lost = e.type === "pointercancel", down = e.clientY - from.y;
    if (this.fingers.size) return this.begin(e.timeStamp); // the other one goes on from here
    if (pulls && !lost && (down > PULL || (down > 3 * SLIP && down / (e.timeStamp - from.at) > FLICK))) return this.close();
    if (pulls) {
      this.box.classList.add("ease");
      this.move(1, 0, 0);
    }
    this.last = null;
    if (!tap || lost || e.timeStamp - tap.at > 2 * TWICE_MS) return;
    // Two taps, or one click: what was there comes nearer, or all of it shows again.
    const again = !!last && tap.at - last.at < TWICE_MS && Math.hypot(tap.x - last.x, tap.y - last.y) < NEAR;
    if (!again) this.last = tap;
    if (again !== tap.mouse) this.zoom(this.z > 1 ? 1 : Math.min(this.most, 2.5), ...this.place(tap.x, tap.y));
  }

  wheel(e) {
    if (e.ctrlKey) this.zoom(this.z * Math.exp(-e.deltaY / 100), ...this.place(e.clientX, e.clientY));
    else if (this.z > 1) this.move(this.z, this.x - e.deltaX, this.y - e.deltaY);
    else return;
    this.box.classList.remove("ease");
    e.preventDefault();
  }
}
