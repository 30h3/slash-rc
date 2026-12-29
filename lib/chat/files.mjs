// What a tool sends its person, on its way into a chat: pictures, films, other files, and pages that it published. A film can take minutes to get
// there. So all of that goes beside everything else that is new in a thread (bridge.mjs): a request never waits for it, and what comes after it in the
// conversation waits for a moment only.
//
// What a chat app takes differs (`limits.files` of its module). A picture that is too large for it goes as a smaller one, or else as a mere file. A
// text file goes as text where there is no other way. For the rest there's a line that says what it's called and where it is.
//
// What is there already is noted with the thread, file by file, so nothing is posted twice, also after slash-rc was started again.
import fs from "node:fs";
import { isFilm, isPicture } from "../kinds.mjs";
import { fileText, filesCard, leftOut, pageCard, split, textCard } from "./cards.mjs";

const OVER = Object.assign(new Error("over"), { code: "over" }); // there is no place any more to post it
const WHOLE = 0, SMALLER = 1, FILE = 2, NOT = 3; // how a file goes, best first
const TRIES = 3; // … and as often without getting through, it goes in the next way
const MIDDLE = 1200; // pixels of a smaller picture, where the app doesn't say
const AT_ONCE = 2; // messages with files on their way to a chat app. More would only share the line and all run out of time, and Teams has no room then for a request
export const INSTEAD = "Something can't be shown here. It's in slash-rc on your phone and at the computer.";

const kindOf = (type) => (isPicture(type) ? "picture" : isFilm(type) ? "film" : "file");
// Whether one can still read what a picture has, once its longer side is that short. A whole web page in one picture would be a thin strip.
const legible = ({ w, h }, px) => !w || !h || Math.min(w, h) * px >= Math.max(w, h) * 320 || px * 2 >= Math.max(w, h);

// One record's.
export class Sending {
  // t: the thread that it goes to. id: the record.
  constructor(t, id) {
    Object.assign(this, { t, id, thread: t.kept.ref, done: false, late: false, ways: new Map(), alone: false, lacks: "", wake: null, quit: new AbortController() });
    this.had = t.kept.posts[id] ??= { refs: [], files: [] }; // what is there already: { refs, files, said, part, page, done }
    this.work = this.run().catch((e) => {
      if (e === OVER) return;
      t.chat.log(`${t.chat.id}: something that was sent couldn't be posted (${e.code || e.name})`);
      this.finish(); // or it would be tried for ever
    });
  }

  finish() {
    const { t, id } = this;
    this.done = true;
    if (t.giving.get(id) !== this) return; // the session has another thread since, and one of these for that
    t.giving.delete(id);
    t.kept.posts[id] = { done: true };
    this.note();
    t.soon(0);
  }

  // Writes down with the thread what is there.
  note() {
    const { chat, kept } = this.t;
    try { chat.store.keep(kept); } catch { chat.log(`${chat.id}: what was posted couldn't be written down`); }
  }

  // What there is to post yet, by what the record says now: more can be known about a file than a moment ago.
  get left() {
    const { t, id, had } = this, r = t.record(id) || {}, step = r.kind === "tool", files = (step ? r.pictures : r.files) || [];
    return { step, words: had.said ? "" : step ? t.did(r) : String(r.text || "").trim(), files: files.filter((f) => !had.files.includes(f.id)), more: r.more || 0, page: had.page ? null : r.page };
  }

  async run() {
    const { t, had } = this, { text, files: can } = t.chat.service.limits;
    for (;;) {
      const { step, words, files } = this.left, group = await this.group(files, step);
      if (words && (!group.length || words.length > can.caption)) {
        await this.say(split(words, text), step ? "step" : "tool", step || !files.length ? undefined : filesCard("", files.map((f) => ({ as: kindOf(f.type) })), t.session).notice);
        had.said = true;
      } else if (group.length) {
        await this.put(filesCard(words, group.map(({ way, ...f }) => f), t.session, step), () => {
          had.said = true;
          had.files.push(...group.map((f) => f.id));
        }).catch((e) => this.other(group, e));
      } else break;
    }
    if (!this.left.step) await this.rest();
    this.finish();
  }

  // What can't go as a file, and a page.
  async rest() {
    const { t, had } = this, { who } = t.session.harness, { files, more, page } = this.left, lost = [];
    for (const f of files) {
      const { is, parts } = await this.words(f);
      if (parts) {
        await this.say(parts, "tool", `${who} sent a file.`);
        had.files.push(f.id);
      } else lost.push(f.gone || is ? f : { ...f, gone: "missing" });
    }
    if (lost.length || (more && !had.more)) {
      const n = lost.length + more, hint = lost.length && this.lacks && !t.kept.hinted ? ` ${this.lacks}` : "";
      await this.put(textCard("note", leftOut(lost, more, who, had.files.length > 0) + hint, t.session, `${who} sent ${n > 1 ? `${n} files` : "a file"}.`), () => {
        had.files.push(...lost.map((f) => f.id));
        had.more = true;
        if (hint) t.kept.hinted = true;
      });
    }
    if (page) await this.put(pageCard(page, t.session), () => { had.page = true; });
  }

  // ---- how a file goes

  // The ones that go into the next message: the first that can go as a file at all, and those after it that fit beside it.
  async group(files, step) {
    const { files: can } = this.t.chat.service.limits, out = [], single = (x) => !!can.alone?.includes(x.type);
    let bytes = 0;
    for (const f of can ? files : []) {
      const x = await this.way(f, Math.max(this.ways.get(f.id) || WHOLE, step ? SMALLER : WHOLE)), file = x?.as === "file";
      if (!x) continue;
      if (out.length && (this.alone || single(x) || single(out[0]) || out.length >= (file ? can.file.most || can.most : can.most) || bytes + x.size > (can.together || Infinity) || (!can.mixed && file !== (out[0].as === "file")))) break;
      out.push(x);
      bytes += x.size;
    }
    return out;
  }

  // The best way from this one on for a file: { id, as, name, type, size, w, h, path, way }, or null if there is none.
  async way(f, from) {
    const { t: { chat: { core, service }, sid } } = this, { files: can } = service.limits, is = !f.gone && from < NOT ? await core.shown.get(sid, f.id) : null;
    if (!is) return null;
    const as = kindOf(is.type), known = { w: is.w ?? f.w, h: is.h ?? f.h }, px = can.picture?.px || MIDDLE;
    const fits = (x, { types, bytes, px: most = Infinity } = {}) => !!types?.includes(x.type) && x.size > 0 && x.size <= bytes && (most === Infinity || Math.max(x.w, x.h) <= most);
    const one = (x, way, kind) => ({ id: f.id, as: kind, name: x.name || is.name, type: x.type, size: x.size, ...(x.w && x.h ? { w: x.w, h: x.h } : {}), path: x.path, way });
    if (from <= WHOLE && as !== "file" && fits({ ...is, ...known }, can[as])) return one({ ...is, ...known }, WHOLE, as);
    if (from <= SMALLER && as === "picture" && legible(known, px)) {
      const less = await core.shown.get(sid, f.id, can.picture?.px || "middle"), same = less?.path === is.path, x = same ? { ...known, ...less } : less;
      if (x && fits(x, can.picture) && !(same && this.ways.get(f.id) === SMALLER)) return one(x, SMALLER, as); // that one was turned down already
    }
    return can.file && is.size > 0 && is.size <= can.file.bytes ? one({ ...is, ...known }, FILE, "file") : null;
  }

  // The app didn't have these. Of several, one may be to blame, so each goes by itself. lacks: the bot may not post files, or none but pictures.
  other(group, e) {
    const { t: { chat } } = this;
    if (!e.never) throw e;
    chat.log(`${chat.id}: ${group.length > 1 ? "files were" : "a file was"} turned down (${e.code || e.name})`);
    if (e.lacks) this.lacks = e.lacks;
    if (group.length > 1 && !e.lacks) this.alone = true;
    else if (!e.lacks) this.ways.set(group[0].id, group[0].way + 1);
    else for (const f of this.left.files) if (!isPicture(f.type) || group.some((x) => isPicture(x.type))) this.ways.set(f.id, NOT);
  }

  // A text file as text: { is, parts }, without the parts if it can't go like that. is: whether it's there at all.
  async words({ id, gone }) {
    const { t: { chat: { core, service }, sid } } = this, { text } = service.limits, is = gone ? null : await core.shown.get(sid, id);
    if (!is || kindOf(is.type) !== "file" || is.size > 30 * text) return { is };
    const bytes = await fs.promises.readFile(is.path).catch(() => null);
    return { is: bytes && is, parts: bytes && fileText(is.name, bytes, text) };
  }

  // ---- posting

  // Text in as many messages as it takes.
  async say(parts, from, notice) {
    const { t, had } = this;
    for (had.part ??= 0; had.part < parts.length;) await this.put(textCard(from, parts[had.part], t.session, notice), () => { had.part++; });
    delete had.part;
  }

  // Posts a card. then: what that means for what is there.
  async put(card, then) {
    const { t, had } = this, { chat, session } = t;
    const refs = await this.post(card).catch((e) => {
      if (card.kind === "files" || !e.never) throw e;
      chat.log(`${chat.id}: a message was turned down (${e.code || e.name})`);
      return this.post(textCard("note", INSTEAD, session));
    }).catch((e) => {
      if (card.kind === "files" || !e.never) throw e;
      return [];
    });
    then();
    had.refs.push(...refs);
    t.owned(refs);
    this.note();
  }

  // Tries until it is there, and returns its references. Rejects if the app won't have it.
  async post(card) {
    const { t, thread, quit: { signal } } = this, { chat } = t, heavy = card.kind === "files" ? 1 : 0;
    for (let fails = 0, slow = 0; ;) {
      this.check();
      if (chat.state !== "on") {
        await this.pause();
        continue;
      }
      if (heavy && chat.sending >= AT_ONCE) {
        await this.pause(200);
        continue;
      }
      chat.sending += heavy;
      try {
        return [await chat.service.post(thread, card, { signal }).finally(() => { chat.sending -= heavy; })].flat();
      } catch (e) {
        this.check();
        if (e.never) throw e;
        if (e.gone) {
          t.failed(e);
          throw OVER;
        }
        if (card.kind === "files" && !e.retryMs && chat.state === "on" && ++slow === TRIES) throw Object.assign(e, { never: true });
        await this.pause(e.retryMs || Math.min(chat.ms.retry * 2 ** fails++, 300e3));
      }
    }
  }

  // Until then, or until something says that it's worth a try now.
  pause(ms) {
    return new Promise((resolve) => {
      const timer = ms && setTimeout(resolve, ms);
      timer?.unref?.();
      this.wake = () => { clearTimeout(timer); resolve(); };
    });
  }

  // Whether this thread is still the one, and somebody is there to post into it.
  check() {
    const { t } = this;
    if (t.over || t.kept.ref !== this.thread || t.giving.get(this.id) !== this) throw OVER;
  }

  // The session isn't shared any more. What is being posted just now gets so long to get there. Resolves to the files that didn't.
  async stop(ms) {
    let timer;
    await Promise.race([this.work, new Promise((r) => { timer = setTimeout(r, ms); })]);
    clearTimeout(timer);
    this.quit.abort("stopped");
    const { step, files } = this.left;
    return this.done || step ? [] : files;
  }
}
