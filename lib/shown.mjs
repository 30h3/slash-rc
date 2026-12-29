// What the tool shows: files that it sends to its person, and pictures that it looks at, makes, or was given at the computer.
//
// A file that was sent is copied at once, because the next screenshot often has the name of the last one. A picture that stands in the tool's own
// record of the conversation stays there, and is read from it again when somebody wants to see it: a long session has hundreds of them. Smaller ones
// are made by a program that macOS has, once somebody asks for one, and kept beside the copies. Another one of its programs makes a film's still, a
// picture of how it begins, as soon as the film is here.
//
// A driver (lib/harness/) puts what a record shows into `from`, a list of
//   { path, name, type, size, sha256, w, h }     a file. All but its path is what the tool says about it, if it does
//   { data, name }                               the bytes themselves
//   { in, at, length, check, type, size, w, h }  as base64 in the middle of another file (place)
//   { again, name }                              what stood at this place of the list before, if its copy is still there
//   null                                         nothing, but it counts: an id is made from the session, the record's id and the place in this list
// and a phone gets an id for each instead. So the same thing has the same id after a restart.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { filmShape, headOf, isFilm, isPicture, kindOf, shapeOf, typeOf } from "./kinds.mjs";
import { P, safeId } from "./paths.mjs";

export const FILES = 20; // of one record
const BIG = 100 * 1024 * 1024; // bytes of a file that a phone can still get
const PIECE = 64 * 1024; // bytes on their way to a phone in one go
const LONGEST = { small: 480, middle: 1200 }; // pixels of the longer side
const SMALL = 40 * 1024; // bytes of a small one at most
const PLAIN = 200 * 1024; // … and of a picture that is its own middle one: nothing to gain
const PIXELS = 100e6; // of a picture, at most
const SIPS = "/usr/bin/sips", SIPS_MS = 15e3;
const STILLS = "/usr/bin/qlmanage", STILL_MS = 5e3; // it waits for good over a film that it doesn't understand
const KINDS = { "video/mp4": "public.mpeg-4", "video/quicktime": "com.apple.quicktime-movie" }; // by Apple's names: a copy has no ending that would tell it
const COPY_MS = 60e3;
const CALLS = 1000; // of one session, whose pictures and files can be asked for
const KEPT_MS = 7 * 24 * 3600e3, ASKED_MS = 3600e3, HALF_MS = 10 * 60e3; // how long a copy stays, for how long at least after somebody asked for it, and one that isn't whole
const ROOM = 500 * 1024 * 1024; // for all of them together

const { promises: fsp } = fs;
const NAME = /^([A-Za-z0-9_-]{22})(\.[a-z0-9]+){0,3}$/;
const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
const idOf = (...what) => crypto.createHash("sha256").update(JSON.stringify(what)).digest("base64url").slice(0, 22);
const nameOf = (name) => [...String(name || "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(-80).join(""); // its end says what it is
const called = ({ name, type }) => name || (isPicture(type) ? `picture.${type.slice(6)}` : isFilm(type) ? "film" : "file");
const yes = (body) => ({ status: 200, body });
const no = (status, code, error) => ({ status, body: { error, code } });
// Runs one of the programs, with a time limit.
const running = new Set();
process.on("exit", () => { for (const p of running) p.kill("SIGKILL"); }); // or one that waits for good would stay
const run = (program, args, timeout) => new Promise((resolve, reject) => {
  const p = execFile(program, args, { timeout, killSignal: "SIGKILL" }, (x) => { running.delete(p); if (x) reject(x); else resolve(); });
  running.add(p);
});
const late = (ms) => new Promise((resolve, reject) => { setTimeout(() => reject(Object.assign(new Error("took too long"), { code: "ETIMEDOUT" })), ms).unref(); });

async function withFile(file, what) {
  const f = await fsp.open(file, "r");
  try { return await what(f); } finally { await f.close(); }
}
async function bytes(f, at, n) {
  const b = Buffer.alloc(n), { bytesRead } = await f.read(b, 0, n, at);
  return b.subarray(0, bytesRead);
}

// A page that the tool published, as a phone gets it, or null if nobody should open that from there. what: the word for it. again: it was there before.
export function pageOf({ title, url, what, again }) {
  const words = (v, n) => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, n) : "");
  let at = null;
  try { at = new URL(url); } catch { return null; }
  if (at.protocol !== "https:" || at.username || at.password || at.href.length > 2000) return null;
  return { title: words(title, 200) || at.host, url: at.href, what: words(what, 40) || "Page", ...(again ? { again: true } : {}) };
}

const missing = (why) => Object.assign(new Error(why), { code: "ENOENT" });

// { type, w, h }. A picture of too many pixels can take a phone's browser down, however small its file is, so it is a file to save.
const vast = (shape) => !!shape && shape.w * shape.h > PIXELS;
const looks = (type, shape) => (isPicture(type) && vast(shape) ? { type: "application/octet-stream", w: undefined, h: undefined } : { type, ...shape });

// { size, type, w, h } of a file, by what is in it. name: what it was called. before: it may not have been changed since then.
async function about(file, name, before = Infinity) {
  const st = await fsp.stat(file), { size } = st;
  if (!st.isFile()) throw missing("not a file"); // opening something else could wait for good
  if (st.mtimeMs > before) throw missing("changed since");
  return withFile(file, async (f) => {
    const type = typeOf(name, await bytes(f, 0, 64));
    const shape = isPicture(type) ? shapeOf(type, await bytes(f, 0, Math.min(size, headOf(type)))) : isFilm(type) ? await filmShape(size, (at, n) => bytes(f, at, n)) : null;
    return { size, ...looks(type, shape) };
  });
}

// Writes a file, or does nothing: write(half) fills one beside it that then takes its name, unless that says false.
async function put(file, write) {
  const half = `${file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    if ((await write(half)) === false) return false;
    await fsp.chmod(half, 0o600);
    await fsp.rename(half, file);
    return true;
  } finally {
    await fsp.rm(half, { force: true });
  }
}
const filled = (data) => (half) => fsp.writeFile(half, data, { mode: 0o600 });

const sumOf = (file) => new Promise((resolve, reject) => {
  const sum = crypto.createHash("sha256");
  fs.createReadStream(file).on("error", reject).on("data", (b) => sum.update(b)).on("end", () => resolve(sum.digest("hex")));
});

// ---- a picture as base64 in the middle of a file

const checked = (ends) => crypto.createHash("sha256").update(ends).digest("base64url").slice(0, 16);

// Where this one stands in the file, if it is a picture that a phone can show: `data` begins at that byte. Nothing here holds on to the data.
export function place(file, at, data) {
  const head = Buffer.from(data.slice(0, 88), "base64"), type = kindOf(head);
  if (!isPicture(type)) return null;
  const need = headOf(type), shape = shapeOf(type, need > head.length ? Buffer.from(data.slice(0, Math.ceil(need / 3) * 4), "base64") : head);
  return vast(shape) ? null : { in: file, at, length: data.length, check: checked(data.slice(0, 256) + data.slice(-256)), type, size: Buffer.byteLength(data, "base64"), ...shape };
}

// So many bytes of it from there on, or an error if something else stands there by now.
const within = ({ in: file, at: start, length, check, size }, at, n) => withFile(file, async (f) => {
  const chars = async (from, many) => (await bytes(f, start + from, Math.min(many, length - from))).toString("latin1");
  if (checked((await chars(0, 256)) + (await chars(Math.max(0, length - 256), 256))) !== check) throw missing("something else is there");
  const from = Math.floor(at / 3) * 4, b = Buffer.from(await chars(from, Math.ceil((at + n) / 3) * 4 - from), "base64");
  return b.subarray(at % 3, (at % 3) + Math.min(n, size - at));
});

export class Shown {
  // changed(sid, call): something about what this record shows turned out to be otherwise. sips: the program that makes pictures smaller, or "".
  // stills: the one that makes a film's still, or "", and how long it may take.
  constructor({ log = () => {}, changed = () => {}, sips = fs.existsSync(SIPS) ? SIPS : "", stills = fs.existsSync(STILLS) ? STILLS : "", stillMs = STILL_MS } = {}) {
    Object.assign(this, { log, changed, sips, stills, stillMs, tidied: 0, used: Infinity }); // used: bytes that the copies take, once somebody has counted
    this.sessions = new Map(); // sid -> { calls: the id of a record -> what it shows, ids: … -> one of them }
    this.asked = new Map(); // the ones that somebody has asked for lately, as "<session>/<id>" -> when
    this.looking = this.writing = this.making = this.drawing = Promise.resolve(); // one after the other: files, bytes that came from an adapter, smaller pictures, stills
  }

  // is: what this one is itself, if it isn't what was sent, but a film's still.
  file({ sid, id, is = "" }, as = is) {
    return path.join(P.shown, safeId(sid), `${id}${as && `.${as}`}`);
  }

  // ---- what the records say

  // The record as a phone gets it. from: what it shows, as the driver has it, or nothing if this is about a record that has been here before. live: it
  // has just happened. Then files are copied now, and else when somebody asks for them.
  dressed(sid, rec, from, live = false) {
    if (from?.length) this.know(sid, rec, from, live);
    const { all, more, many } = this.sessions.get(sid)?.calls.get(rec.id) || {};
    if (!all) return rec;
    // How large a film's own pictures are is of no use to a phone. With `w` and `h` it has a still, and that is as large.
    const wire = ({ id, type, size, w, h, gone, still }) => ({ id, type, ...(size === undefined ? {} : { size }), ...(gone ? { gone } : isFilm(type) ? still && { w: still.w, h: still.h } : w && { w, h }) });
    if (rec.kind === "shown") return { ...rec, files: all.map((e) => ({ ...wire(e), name: called(e) })), ...(more > 0 ? { more } : {}) };
    const { pictures = [], ...rest } = rec, others = pictures.filter((p) => !all.some((e) => e.id === p.id)); // from a phone
    const now = [...others, ...all.filter((e) => isPicture(e.type) && !e.gone).map(wire)];
    if (now.length) return { ...rest, pictures: now };
    // Somebody gave it nothing but pictures, and none of them can be had any more.
    return rec.kind === "user" && !rec.text ? { ...rest, text: many > 1 ? `[${many} pictures]` : "[Picture]" } : rest;
  }

  know(sid, { id: call, ts }, from, live) {
    if (!this.sessions.has(sid)) this.sessions.set(sid, { calls: new Map(), ids: new Map() });
    const { calls, ids } = this.sessions.get(sid);
    const there = from.map((x, n) => ({ x, id: idOf(sid, call, n) })).filter(({ x, id }) => x && !(x.again && !ids.has(id) && !fs.existsSync(this.file({ sid, id }))));
    const all = there.slice(0, FILES).map(({ x, id }) => {
      const had = ids.get(id);
      if (had) {
        if (x.in) had.from = x; // the file may have been written anew
        return had;
      }
      const name = nameOf(x.name || (x.path && path.basename(x.path)));
      // What the tool says about a file is good enough to begin with. Then only its bytes make it a picture or a film.
      const e = { id, sid, call, name, type: x.type || typeOf(name, Buffer.alloc(0)), size: x.size, w: x.w, h: x.h, gone: x.size > BIG ? "big" : "", from: x };
      if (x.data) Object.assign(e, { size: x.data.length, ...looks(typeOf(name, x.data), shapeOf(kindOf(x.data), x.data)) });
      // Of one from earlier whose sum nobody knows, the time says whether it is still what was sent.
      if (x.path && !live && !x.sha256) e.before = Date.parse(ts) + 5000 || undefined;
      ids.set(id, e);
      if (!x.in && !e.gone) this.work(e, () => this.look(e, live));
      return e;
    });
    calls.set(call, { all, more: there.length - FILES, many: from.filter(Boolean).length });
    while (calls.size > CALLS) {
      const [old, { all: gone }] = calls.entries().next().value;
      calls.delete(old);
      for (const e of gone) ids.delete(e.id);
    }
  }

  // What there is to know about a file, from the copy if there is one.
  look(e, live) {
    return about(this.file(e), e.name).catch(async () => {
      if (live || !e.from.path) return this.copy(e);
      const is = await about(e.from.path, e.name, e.before);
      return e.from.size === undefined || is.size === e.from.size ? is : "missing";
    });
  }

  // Finds out about one: { size, type, w, h }, or why there is nothing, or nothing new. One after the other, and none for longer than a minute, as a
  // disk on the network may never answer. Whoever wants to see it meanwhile waits for that.
  work(e, what) {
    const lane = e.from.data ? "writing" : "looking";
    e.work = this[lane] = this[lane].then(() => Promise.race([what(), late(COPY_MS)])).catch(({ code = "error" }) => {
      if (/^(ENOENT|ENOTDIR|EACCES|EPERM|ELOOP)$/.test(code)) return "missing";
      this.log(`something that was sent couldn't be kept (${code})`);
      return /^(ENOSPC|EDQUOT|EROFS)$/.test(code) ? "room" : "missing";
    }).then((is) => {
      const was = JSON.stringify([e.type, e.size, e.w, e.h, e.gone]);
      if (typeof is === "string") e.gone = is;
      else Object.assign(e, is, is?.size > BIG ? { gone: "big" } : {});
      e.work = null;
      if (e.from.data) e.from = {}; // it is on the disk now
      if (JSON.stringify([e.type, e.size, e.w, e.h, e.gone]) !== was) this.changed(e.sid, e.call);
      this.still(e);
    });
    return e.work;
  }

  // How a film begins, as a picture of 1200 pixels at most, once its copy is here. Each film has one try, also if this is started again: then an empty
  // file says so.
  still(e) {
    const film = this.file(e), file = this.file(e, "still"), png = this.file(e, "png"), kind = KINDS[e.type];
    if (!kind || e.gone || !this.stills || !this.sips || !fs.existsSync(film) || (e.still && fs.existsSync(file))) return;
    e.drawn = this.drawing = this.drawing.then(async () => {
      if (!fs.existsSync(file)) {
        const made = await put(file, async (half) => {
          await run(this.stills, ["-c", kind, "-t", "-s", String(LONGEST.middle), "-o", path.dirname(film), film], this.stillMs); // it adds ".png" to the name
          await this.jpeg(png, half, 70);
        }).catch(() => false);
        if (!made) await put(file, filled(""));
        await fsp.rm(png, { force: true });
      }
      const { type, size, w, h } = await about(file, "");
      if (!w) return;
      e.still = { sid: e.sid, id: e.id, is: "still", type, size, w, h, from: {} };
      this.used += size;
      this.changed(e.sid, e.call);
    }).catch(() => {}); // it has none, then
  }

  // longest: no picture gets more pixels than that.
  jpeg(from, to, quality, longest) {
    return run(this.sips, ["-s", "format", "jpeg", "-s", "formatOptions", String(quality), ...(longest ? ["-Z", String(longest)] : []), from, "--out", to], SIPS_MS);
  }

  // ---- the copies

  // It counts only if it is still what was sent.
  async copy(e) {
    const { path: file, data, size, sha256 } = e.from, to = this.file(e);
    if (!file && !data) return "missing";
    const { size: n } = data ? e : await about(file, e.name, e.before);
    if (file && size !== undefined && n !== size) return "missing";
    if (n > BIG) return { size: n };
    if (this.used + n > ROOM && !this.tidy(n)) return "room";
    this.used += n;
    if (data) return void (await put(to, filled(data)));
    let is = null;
    const whole = await put(to, async (half) => {
      await fsp.copyFile(await fsp.realpath(file), half, fs.constants.COPYFILE_FICLONE);
      is = await about(half, e.name);
      if (is.size !== n || (sha256 && (await sumOf(half)) !== sha256)) return false;
      await fsp.utimes(half, new Date(), new Date()); // it stays for a week from now
    });
    return whole ? is : "missing";
  }

  // Once the bytes that have come in until now are on the disk, and no longer in memory.
  kept() {
    return this.writing;
  }

  // ---- what somebody gets to see

  // One that can be had, once its copy is there, or null.
  async there(sid, id) {
    const e = this.sessions.get(sid)?.ids.get(id);
    while (e?.work) await e.work;
    if (!e || e.gone) return null;
    this.asked.set(`${sid}/${id}`, Date.now());
    if (!e.from.in && !fs.existsSync(this.file(e))) await this.work(e, () => this.copy(e));
    return e.gone ? null : e;
  }

  // So many bytes of it.
  read(e, at, n) {
    return e.from.in ? within(e.from, at, n) : withFile(this.file(e), (f) => bytes(f, at, n));
  }

  // One that is smaller, a JPEG: { path, type, size }, or null if there is none. as: "small", "middle", or a number of pixels for somebody who can't
  // take a larger one: then only these count, and not what is gained by it. Only a small one of a GIF stands still.
  async smaller(e, as) {
    const px = as > 0;
    if (!isPicture(e.type) || (as !== "small" && e.type === "image/gif") || (as === "middle" && e.size <= PLAIN) || (px && !(Math.max(e.w, e.h) > as))) return null;
    const file = this.file(e, as), size = () => fsp.stat(file).then((st) => st.size, () => 0);
    if (!(await size())) {
      if (!this.sips || e.never?.[as] || e.w * e.h > PIXELS) return null;
      e.soon ??= {};
      await (e.soon[as] ??= this.make(e, as, file, as === "small" ? SMALL : px ? Infinity : e.size * 0.9).finally(() => { delete e.soon[as]; }));
    }
    const n = await size();
    return n ? { path: file, type: "image/jpeg", size: n } : null;
  }

  // most: its bytes. What can't be made isn't tried again.
  make(e, as, file, most) {
    const longest = Math.min(LONGEST[as] || as, Math.max(e.w, e.h) || Infinity), raw = this.file(e, "raw"); // this program would make a smaller one larger, too
    const made = this.making.then(async () => {
      if (e.from.in) await put(raw, filled(await this.read(e, 0, e.size)));
      return put(file, async (half) => {
        for (const quality of as === "small" ? [70, 50, 30, 10] : [70]) {
          await this.jpeg(e.from.in ? raw : this.file(e), half, quality, longest);
          const { size } = await fsp.stat(half);
          if (size > most) continue;
          this.used += size;
          return true;
        }
        return false;
      });
    }).catch(() => false).then(async (yes) => { // not a picture that this program can read, or it has gone
      if (!yes) (e.never ??= {})[as] = true;
      if (e.from.in) await fsp.rm(raw, { force: true });
    });
    this.making = made.catch(() => {});
    return this.making;
  }

  // For what isn't a phone, a chat app: { name, type, size, path, w, h }, a file that stays as it is for an hour at least, or null. as: "middle" for one of
  // 1200 pixels at most, or a number of them. If there is no such one it is the whole one, whose w and h say how large that is, if anybody knows.
  async get(sid, id, as = "") {
    const e = await this.there(sid, id), less = e && as ? await this.smaller(e, as) : null, file = e && this.file(e);
    if (!e) return null;
    if (less) return { ...less, name: `${called(e).replace(/\.[^.]*$/, "")}.jpg`, ...(await about(less.path, "")) };
    if (e.from.in && !fs.existsSync(file)) {
      const data = await this.read(e, 0, e.size).catch(() => null);
      if (!data) return null;
      await put(file, filled(data));
    }
    const { type, size, w, h } = e;
    return { name: called(e), type, size, path: file, ...(w ? { w, h } : {}) };
  }

  // What a phone gets: the small one, or with `n` a piece of the whole one, or with `as: "middle"` a piece of one of 1200 pixels at most. If there is no
  // such one, that is a piece of the whole one, and says so. Of a film the small and the middle one are its still, and nothing else ever goes instead of
  // that. Null if this never was one of these.
  async back(sid, { id, n, as }) {
    if (!this.sessions.get(sid)?.ids.has(id)) return null;
    const gone = () => no(404, "gone", "This isn't on your computer any more."), middle = as === "middle";
    try {
      const e = await this.there(sid, id), film = isFilm(e?.type);
      if (!e) return gone();
      if (film && (middle || n === undefined)) await e.drawn;
      const seen = film ? e.still : e; // what there is to look at
      if (n === undefined) {
        if (isPicture(seen?.type) && seen.size <= SMALL) return yes({ id, type: seen.type, data: (await this.read(seen, 0, seen.size)).toString("base64url") });
        const less = seen && (await this.smaller(seen, "small"));
        return yes(less ? { id, type: less.type, data: (await fsp.readFile(less.path)).toString("base64url") } : { id, type: e.type, size: e.size });
      }
      if (middle && !seen) return no(400, "picture", "There is no picture of this film.");
      const less = middle && !film ? await this.smaller(e, "middle") : null, it = middle ? seen : e, whole = less || it, of = Math.max(1, Math.ceil(whole.size / PIECE));
      if (!Number.isInteger(n) || n < 0 || n >= of) return no(400, "picture", "There is no such piece of it.");
      const part = less ? await withFile(less.path, (f) => bytes(f, n * PIECE, PIECE)) : await this.read(it, n * PIECE, PIECE);
      return yes({ id, type: whole.type, n, of, data: part.toString("base64url"), ...(middle && !film && !less ? { whole: true } : {}) });
    } catch (x) {
      if (x.code !== "ENOENT") throw x;
      return gone();
    }
  }

  // ---- what goes

  // A session isn't shared any more.
  leave(sid) {
    this.sessions.delete(sid);
  }

  // Now and then.
  sweep(now = Date.now()) {
    if (now - this.tidied > ASKED_MS / 4) this.tidy(0, now);
  }

  // What is old goes, and the oldest first if there isn't room for `more` bytes. False if there still isn't. What somebody has asked for lately stays:
  // they may be reading it.
  tidy(more = 0, now = Date.now()) {
    this.tidied = now;
    for (const [name, at] of this.asked) if (now - at > ASKED_MS) this.asked.delete(name);
    const all = new Map(); // "<session>/<id>" -> its files, taken together
    for (const sid of list(P.shown).filter((d) => /^[A-Za-z0-9_-]{1,80}$/.test(d))) {
      for (const f of list(path.join(P.shown, sid))) {
        const file = path.join(P.shown, sid, f), id = NAME.exec(f)?.[1];
        let st;
        try { st = id && fs.lstatSync(file); } catch { continue; }
        if (!st?.isFile()) continue; // somebody else put that there
        if (f.endsWith(".tmp")) {
          if (now - st.mtimeMs > HALF_MS && now - st.ctimeMs > HALF_MS) fs.rmSync(file, { force: true });
          continue;
        }
        const name = `${sid}/${id}`, one = all.get(name) || { size: 0, at: 0, files: [] };
        all.set(name, { size: one.size + st.size, at: Math.max(one.at, st.mtimeMs), files: [...one.files, file] });
      }
    }
    let room = ROOM - more, n = 0;
    for (const x of all.values()) room -= x.size;
    for (const [name, x] of [...all].sort(([, a], [, b]) => a.at - b.at)) {
      if (this.asked.has(name) || (now - x.at <= KEPT_MS && room >= 0)) continue;
      for (const f of x.files) try { fs.rmSync(f, { force: true }); } catch { /* it stays */ }
      room += x.size;
      n++;
    }
    for (const sid of new Set([...all.keys()].map((name) => name.split("/")[0]))) if (!this.sessions.has(sid) && !list(path.join(P.shown, sid)).length) try { fs.rmdirSync(path.join(P.shown, sid)); } catch { /* something came just now */ }
    if (n) this.log(`${n} old ${n > 1 ? "copies" : "copy"} of what was shown removed`);
    this.used = ROOM - more - room;
    return room >= 0;
  }
}
