// Pictures that a phone sends along with a message, or with an answer in somebody's own words.
//
// A picture comes in pieces. Once it is whole, it is a file in the folder of its session, and the tool there gets the path: natively where it has a
// way for that, else as a line behind the person's words (told), which is taken off again before a phone sees the conversation (parted).
//
// One that nobody has sent with anything yet has ".new" at the end of its name. So the folder says by itself what may go when, also after the
// daemon was started again.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { P, safeId } from "./paths.mjs";

export const PICTURES = { most: 6, bytes: 5 * 1024 * 1024, piece: 128 * 1024 }; // what a phone is told: with one message, of one, and of a piece of it
export const PICTURE_ID = /^[A-Za-z0-9_-]{12,40}$/; // made by the phone
const SMALL = 40 * 1024; // bytes of a preview
const BACK = 64 * 1024; // bytes of a piece on its way to a phone
const PIECES = 1000; // of one picture, at most
const UNUSED = 12; // how many of one phone may be here without a message that has them
const UNFINISHED_MS = 10 * 60e3, UNUSED_MS = 3600e3, KEPT_MS = 7 * 24 * 3600e3;
const ROOM = 200 * 1024 * 1024; // for all of them together

const TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };
const NAME = /^([A-Za-z0-9_-]{12,40})\.(jpg|png|webp|gif)(\.new)?$/;
const FILE = `${P.pictures.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/[A-Za-z0-9_-]{1,80}/([A-Za-z0-9_-]{12,40})\\.(jpg|png|webp|gif)`; // of any session: one can go on under another id
const PATH = new RegExp(`^${FILE}$`), LINE = new RegExp(`(?:^|\\n)\\[Picture from the user's phone\\. Look at it (?:with the Read tool )?before you answer: ${FILE}\\]$`);
const RETOLD = new RegExp(`(?:\\s|\\\\n)?\\[Picture from the user's phone\\. Look at it (?:with the Read tool )?before you answer: ${FILE}\\]`, "g");
export const LOOK = "Look at it before you answer"; // for a tool that has no name for that
// The tools that show their model one file and do nothing else, by the names that their adapters give them. Before the name of an MCP server's stands
// the server's own.
const LOOKS = new Set(["Read", "read", "read_file", "view", "view_image", "vision_analyze"]);

const yes = (body) => ({ status: 200, body });
const no = (status, code, error, more) => ({ status, body: { error, code, ...more } });
const odd = () => no(400, "picture", "Something is wrong with this picture. Take it out and add it again.");
const kB = (n) => `${Math.ceil(n / 1024).toLocaleString("en-US")} kB`;
const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
const stat = (file) => { try { return fs.lstatSync(file); } catch { return null; } };
const sum = (bytes) => crypto.createHash("sha256").update(bytes).digest("base64url");
const touch = (file) => { const now = new Date(); fs.utimesSync(file, now, now); };

// What it is by its first bytes, whatever the phone says that it is.
function kindOf(b) {
  const head = b.toString("latin1", 0, 12);
  if (head.startsWith("\xff\xd8\xff")) return "jpg";
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (/^GIF8[79]a/.test(head)) return "gif";
  return /^RIFF[\s\S]{4}WEBP$/.test(head) ? "webp" : "";
}

function bytesOf(data, most) {
  if (typeof data !== "string" || !data || data.length > Math.ceil((most * 4) / 3) || !/^[A-Za-z0-9_-]+$/.test(data)) return null;
  return Buffer.from(data, "base64url");
}

// Somebody's words with a line behind them for each picture, for a tool that takes nothing but words. look: what it should do, in its own terms.
export const told = (words, files, look = LOOK) => [words, ...files.map((file) => `[Picture from the user's phone. ${look}: ${file}]`)].filter(Boolean).join("\n");

// The other way round: the words without those lines, and the pictures that they name.
export function parted(text) {
  const pictures = [];
  for (let m; (m = LINE.exec(text)); text = text.slice(0, m.index)) pictures.unshift({ id: m[1], type: TYPES[m[2]] });
  return { text, ...(pictures.length ? { pictures } : {}) };
}

// Somebody's words, shortened if they are too long, but never the lines behind them.
export function clipped(text, cut) {
  const { text: words } = parted(text);
  return cut(words) + text.slice(words.length);
}

// Where a tool says again what it was told, in its output for example, such a line is only a word.
export const retold = (text) => text.replace(RETOLD, (line) => (line[0] === "[" ? "[picture]" : " [picture]"));

// Which picture this file is, for a tool that was given that itself: { id, type }, or null for any other file. Its name alone will do, too, where
// a tool keeps a copy of its own.
export function pictured(file) {
  const m = typeof file === "string" && (PATH.exec(file) || NAME.exec(file));
  return m && !m[3] ? { id: m[1], type: TYPES[m[2]] } : null;
}

export class Pictures {
  // held(): which ones a waiting message has, as "<session>/<id>". They stay, however old they are.
  constructor({ log = () => {}, held = () => [] } = {}) {
    Object.assign(this, { log, held, tidied: 0 });
    this.coming = new Map(); // "<session>/<id>" -> what is here of one that isn't whole
    this.unused = new Map(); // … -> the phone that one came from which nobody has sent with anything
    this.returned = new Set(); // … of those among them that a message had once
    this.made = new Map(); // … -> the checksum of what came from the phone
    this.has = new Map(); // … -> the ids of the messages and answers that have it, or may have
    this.sent = new Map(); // the path of one that the tool was told of -> when the file was changed last, which was here
  }

  dir(sid) {
    return path.join(P.pictures, safeId(sid));
  }

  // One that is whole: { id, type, size, file, at, unused }, or null. file: as the tool knows it. at: where it is now.
  find(sid, id) {
    if (typeof id !== "string" || !PICTURE_ID.test(id)) return null;
    for (const [ext, type] of Object.entries(TYPES)) {
      const file = path.join(this.dir(sid), `${id}.${ext}`);
      for (const at of [file, `${file}.new`]) {
        const st = stat(at);
        if (st?.isFile()) return { id, type, size: st.size, file, at, unused: at !== file };
      }
    }
    return null;
  }

  // The next piece of one. The answer says how many are here, so a phone whose connection broke goes on from there, and one that sends its
  // message again doesn't send a picture again that is still here.
  put(by, sid, { id, size, n, of, data, small }) {
    const name = `${sid}/${id}`, whole = this.find(sid, id);
    if (whole) {
      if (whole.size !== size) return odd();
      if (whole.unused) touch(whole.at);
      return yes({ id, ready: true });
    }
    let c = this.coming.get(name);
    if (c && (c.by !== by || c.size !== size || c.of !== of)) c = null; // it was begun in another way, so it begins again
    if (![size, n, of].every(Number.isInteger) || size < 1 || n < 0 || of < 1 || n >= of || of > PIECES) return odd();
    if (size > PICTURES.bytes) return no(413, "big", `This picture is too big: ${PICTURES.bytes / 1024 / 1024} MB at most.`);
    const have = c?.parts.length || 0;
    if (n < have) return yes({ id, have, of });
    if (n > have) return no(409, "piece", "A part of this picture didn't arrive. Try again.", { have });
    const part = bytesOf(data, PICTURES.piece);
    if (!part) return odd();
    if (!c) {
      const ext = kindOf(part), preview = small === undefined ? null : bytesOf(small, SMALL);
      if (!ext) return no(415, "kind", "That isn't a picture that can be sent. JPEG, PNG, WebP and GIF can.");
      if (small !== undefined && (!preview || kindOf(preview) !== "jpg")) return odd();
      const theirs = [...[...this.coming].map(([key, x]) => [key, x.by]), ...this.unused].filter(([key, who]) => key !== name && who === by && !this.returned.has(key));
      if (theirs.length >= UNUSED) return no(429, "many", "Too many pictures are waiting on your computer. Send some of them first.");
      c = { by, size, of, ext, small: preview, parts: [], got: 0 };
      this.coming.set(name, c);
    }
    c.parts.push(part);
    c.got += part.length;
    c.at = Date.now();
    if (n + 1 < of && c.got < size) return yes({ id, have: n + 1, of });
    this.coming.delete(name);
    if (n + 1 !== of || c.got !== size) return odd();
    return this.store(sid, id, c);
  }

  store(sid, id, { by, size, ext, small, parts }) {
    try {
      if (!this.tidy(size)) return no(507, "room", "Your computer has no room for more pictures right now.");
      const file = path.join(this.dir(sid), `${id}.${ext}.new`);
      fs.mkdirSync(this.dir(sid), { recursive: true, mode: 0o700 });
      if (small) fs.writeFileSync(path.join(this.dir(sid), `${id}.small`), small, { mode: 0o600 });
      fs.writeFileSync(`${file}.tmp`, Buffer.concat(parts), { mode: 0o600 });
      fs.renameSync(`${file}.tmp`, file);
    } catch (e) {
      this.log(`a picture couldn't be kept (${e.code || "error"})`);
      return no(507, "room", "Your computer couldn't keep this picture. Its disk may be full.");
    }
    this.unused.set(`${sid}/${id}`, by);
    this.made.set(`${sid}/${id}`, sum(Buffer.concat(parts)));
    this.log(`picture from a phone (${kB(size)})`);
    return yes({ id, ready: true });
  }

  // What a phone gets to see again: the preview, or with `n` a piece of the picture itself. as: what it would rather have. There is nothing in between.
  back(sid, { id, n, as }) {
    const p = this.find(sid, id);
    if (!p) return no(404, "gone", "This picture isn't on your computer any more.");
    const { type, size, at } = p, of = Math.ceil(size / BACK);
    if (n === undefined) {
      try { return yes({ id, type: TYPES.jpg, data: fs.readFileSync(path.join(this.dir(sid), `${id}.small`)).toString("base64url") }); } catch { return yes({ id, type, size }); }
    }
    if (!Number.isInteger(n) || n < 0 || n >= of) return odd();
    const part = Buffer.alloc(Math.min(BACK, size - n * BACK)), fd = fs.openSync(at, "r");
    try { fs.readSync(fd, part, 0, part.length, n * BACK); } finally { fs.closeSync(fd); }
    return yes({ id, type, n, of, data: part.toString("base64url"), ...(as === "middle" ? { whole: true } : {}) });
  }

  // A message or an answer has them now, by its id: the files get the names that the tool is told. Two can have the same one, as when a message is
  // sent again because nobody knows whether it arrived. Throws, and has none of them, if that can't be written.
  take(sid, m) {
    for (const { id } of m.pictures || []) {
      const p = this.find(sid, id), name = `${sid}/${id}`;
      if (!p) continue;
      if (!this.has.has(name)) this.has.set(name, new Set(p.unused ? [] : ["before"])); // this was started since then, and doesn't know who else has it
      try {
        if (p.unused) fs.renameSync(p.at, p.file);
      } catch (e) {
        this.free(sid, m);
        throw e;
      }
      this.has.get(name).add(m.id);
      this.unused.delete(name);
      this.returned.delete(name);
    }
  }

  // … and has them no more: it was taken back, or never got there. What nobody else has either can be sent again for a while. It waits for nobody,
  // though: the phone may have let go of it.
  free(sid, { id: who, phone, pictures = [] }) {
    for (const { id } of pictures) {
      const p = this.find(sid, id), name = `${sid}/${id}`, all = this.has.get(name);
      if (!p || !all?.delete(who) || all.size) continue;
      this.sent.delete(p.file);
      this.unused.set(name, phone);
      this.returned.add(name);
      try {
        touch(p.at);
        fs.renameSync(p.at, `${p.file}.new`);
      } catch (e) { this.log(`a picture couldn't be given back (${e.code || "error"})`); } // then it stays for as long as one that was sent
    }
  }

  // The tool is told of them now, and may look at them from here on (see given): at what came from the phone, and not at what somebody has put in its
  // place while it waited. For one that was here before this was started nobody can tell that any more. How long they stay counts from now.
  out(sid, pictures = []) {
    for (const { id } of pictures) {
      const p = this.find(sid, id), made = this.made.get(`${sid}/${id}`);
      try {
        if (!stat(p.file).isFile()) continue;
        touch(p.file);
        const { ctimeMs } = stat(p.file); // before it is read: whatever happens to it from here on changes that
        if (made && sum(fs.readFileSync(p.file)) === made) this.sent.set(p.file, ctimeMs);
      } catch { /* it has gone */ } // whatever isn't in `sent` somebody is asked about, as about any other file
    }
  }

  // As the tool gets them, with what somebody wrote: the files, or lines behind the words.
  files(sid, pictures = []) {
    return pictures.map(({ id }) => this.find(sid, id)).filter(Boolean).map(({ file, type }) => ({ path: file, type }));
  }

  behind(sid, words, pictures, look) {
    return told(words, this.files(sid, pictures).map((p) => p.path), look);
  }

  // Whether this is, to the letter, what the path of a picture for this session looks like.
  named(sid, file) {
    const m = typeof file === "string" && NAME.exec(path.basename(file));
    return !!m && !m[3] && file === path.join(this.dir(sid), m[0]);
  }

  // … and whether it is one that the session was told of, since this was started, and that nobody has touched since: no file that somebody else put
  // there, and no link to one.
  given(sid, file) {
    const st = this.named(sid, file) && this.sent.has(file) && stat(file);
    return !!st && st.isFile() && st.ctimeMs === this.sent.get(file);
  }

  // Whether this call in the conversation was a look at one, and not something else that was done with the file.
  looked(sid, { name, summary }) {
    return LOOKS.has(name) && this.named(sid, summary);
  }

  // ---- what goes

  // A phone was removed. What it hadn't sent with anything is nobody's now.
  forget(by) {
    for (const [name, c] of this.coming) if (c.by === by) this.coming.delete(name);
    for (const [name, x] of this.unused) if (x === by) this.remove(...name.split("/"));
  }

  // A session isn't shared any more.
  leave(sid) {
    for (const name of this.coming.keys()) if (name.startsWith(`${sid}/`)) this.coming.delete(name);
    for (const file of this.sent.keys()) if (this.named(sid, file)) this.sent.delete(file);
  }

  remove(sid, id) {
    for (const f of list(this.dir(sid)).filter((x) => x.startsWith(`${id}.`)).map((x) => path.join(this.dir(sid), x))) {
      fs.rmSync(f, { force: true });
      this.sent.delete(f);
    }
    for (const all of [this.unused, this.returned, this.made, this.has]) all.delete(`${sid}/${id}`);
  }

  // Now and then.
  sweep(now = Date.now()) {
    for (const [name, c] of this.coming) if (now - c.at > UNFINISHED_MS) this.coming.delete(name);
    if (now - this.tidied > UNUSED_MS / 4) this.tidy(0, now);
  }

  // What is old goes, and the oldest first if there isn't room for `more` bytes. False if there still isn't.
  tidy(more = 0, now = Date.now()) {
    this.tidied = now;
    const held = new Set(this.held()), all = new Map(); // "<session>/<id>" -> its files, taken together
    for (const sid of list(P.pictures).filter((d) => /^[A-Za-z0-9_-]{1,80}$/.test(d))) {
      for (const f of list(this.dir(sid))) {
        const [id, ...ends] = f.split("."), st = stat(path.join(this.dir(sid), f)), m = NAME.exec(f);
        if (!st?.isFile() || !PICTURE_ID.test(id) || !(m || /^(small|tmp)$/.test(ends.at(-1)))) continue; // somebody else put that there
        const p = all.get(`${sid}/${id}`) || { sid, id, size: 0, at: 0, kept: false };
        all.set(`${sid}/${id}`, { ...p, size: p.size + st.size, at: Math.max(p.at, st.mtimeMs), kept: p.kept || (!!m && !m[3]) });
      }
    }
    let room = ROOM - more, n = 0, freed = 0;
    for (const p of all.values()) room -= p.size;
    for (const [name, p] of [...all].sort(([, a], [, b]) => a.at - b.at)) {
      const old = now - p.at > (p.kept ? KEPT_MS : UNUSED_MS);
      if (held.has(name) || !(old || (room < 0 && p.kept))) continue;
      this.remove(p.sid, p.id);
      room += p.size;
      freed += p.size;
      n++;
    }
    for (const sid of new Set([...all.values()].map((p) => p.sid))) if (!list(this.dir(sid)).length) try { fs.rmdirSync(this.dir(sid)); } catch { /* something came just now */ }
    if (n) this.log(`${n} old picture${n > 1 ? "s" : ""} removed (${kB(freed)})`);
    return room >= 0;
  }
}
