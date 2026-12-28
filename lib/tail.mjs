// Follows a file of JSON lines as a tool appends to it, and hands each whole line to a builder that turns them into records.
//
// These files aren't documented, so this is careful: a line that is only half written waits for its newline, and a file that
// was cut, replaced or rewritten is read again from its tail and compared with what is already known.
import crypto from "node:crypto";
import fs from "node:fs";

const MAX_LINE = 32 * 1024 * 1024; // a longer line is skipped rather than held in memory
const PRINT = 256; // bytes before the read position, compared to notice a rewritten file

export class Tail {
  // build(emit, signal): a new builder, with entry(line, at) and, if it keeps them, output(id), version and title. at: the byte of the file at
  // which the line begins. emit(record) adds or replaces a record by id; signal(event) says something happened.
  // onRecord(record): one was added or changed. onRewrite(records): everything in the file, when it is first read and when it was
  // replaced. onSignal(event): only what happens from now on.
  constructor(file, { build, onRecord = () => {}, onRewrite = () => {}, onSignal = () => {}, maxItems = 500, backlogBytes = 4 * 1024 * 1024 }) {
    Object.assign(this, { file, build, onRecord, onRewrite, onSignal, maxItems, backlogBytes });
    this.timer = null;
    this.watcher = null;
    this.reset();
  }

  reset() {
    this.ino = null;
    this.pos = 0;
    this.parts = []; // the bytes of a line whose newline hasn't been written yet
    this.partial = 0;
    this.skipping = false;
    this.print = null;
    this.fresh = true; // nothing read yet: collect, then hand over in one go
  }

  start({ pollMs = 400 } = {}) {
    this.timer = setInterval(() => this.read(), pollMs);
    this.read();
    return this;
  }

  // Says at once when something was added; the poll would find it as well. Tried again while the file isn't there yet.
  watch() {
    if (this.watcher || !this.timer) return;
    try {
      this.watcher = fs.watch(this.file, () => this.read());
      this.watcher.on("error", () => {});
    } catch {
      /* the poll carries on */
    }
  }

  stop() {
    clearInterval(this.timer);
    this.watcher?.close();
    this.timer = this.watcher = null;
  }

  // The full output of a tool call, for the phone that asked to see all of it.
  output(id) {
    return this.builder?.output?.(id) || null;
  }

  get version() {
    return this.builder?.version || "";
  }

  // What the session is called, if the file says so.
  get title() {
    return this.builder?.title || "";
  }

  read() {
    let fd;
    try {
      fd = fs.openSync(this.file, "r");
      const st = fs.fstatSync(fd);
      const replaced = this.ino !== null && (st.ino !== this.ino || st.size < this.pos || !this.printMatches(fd));
      if (replaced) {
        this.watcher?.close();
        this.watcher = null;
        this.reset();
      }
      this.watch();
      if (this.fresh) return this.first(fd, st);
      this.follow(fd, st.size);
      this.takePrint(fd);
    } catch {
      /* missing or unreadable for now */
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  // The recent part of a file seen for the first time, or seen again after it was replaced: the phone needs the recent
  // conversation, not all of it. What it says about tools is history, so no signals from here.
  first(fd, st) {
    this.ino = st.ino;
    this.pos = Math.max(0, st.size - this.backlogBytes);
    if (this.pos > 0) {
      const b = Buffer.alloc(1);
      fs.readSync(fd, b, 0, 1, this.pos - 1);
      this.skipping = b[0] !== 0x0a; // started mid-line
    }
    const found = new Map();
    const live = { emit: (rec) => this.onRecord(rec), signal: (e) => this.onSignal(e) };
    const sink = { emit: (rec) => { found.set(rec.id, rec); }, signal: () => {} };
    this.builder = this.build((rec) => sink.emit(rec), (e) => sink.signal(e));
    this.follow(fd, st.size);
    this.takePrint(fd);
    this.fresh = false;
    Object.assign(sink, live);
    this.onRewrite([...found.values()].slice(-this.maxItems));
  }

  follow(fd, size) {
    while (this.pos < size) {
      const chunk = Buffer.alloc(Math.min(1 << 20, size - this.pos));
      const n = fs.readSync(fd, chunk, 0, chunk.length, this.pos);
      if (n <= 0) return;
      const begins = this.pos;
      this.pos += n;
      let from = 0;
      for (let nl = chunk.indexOf(0x0a); nl >= 0 && nl < n; nl = chunk.indexOf(0x0a, from)) {
        // Split on bytes, then decode: a character that straddles two reads stays whole.
        const line = this.parts.length ? Buffer.concat([...this.parts, chunk.subarray(from, nl)]) : chunk.subarray(from, nl), at = begins + from - this.partial;
        this.parts = [];
        this.partial = 0;
        from = nl + 1;
        if (this.skipping) this.skipping = false;
        else if (line.length > 1) this.entry(line.toString("utf8"), at);
      }
      if (from < n && !this.skipping) {
        this.parts.push(chunk.subarray(from, n));
        this.partial += n - from;
        if (this.partial > MAX_LINE) { this.parts = []; this.partial = 0; this.skipping = true; }
      }
    }
  }

  // One entry that nobody has thought of is left out. It must not hold up the rest.
  entry(line, at) {
    try {
      this.builder.entry(line, at);
    } catch {
      /* not one this knows */
    }
  }

  // The bytes just before the read position. Appending never changes them; a rewrite in place almost surely does.
  slice(fd) {
    const n = Math.min(PRINT, this.pos);
    const b = Buffer.alloc(n);
    return crypto.createHash("sha256").update(b.subarray(0, fs.readSync(fd, b, 0, n, this.pos - n))).digest("base64");
  }
  takePrint(fd) {
    this.print = this.slice(fd);
  }
  printMatches(fd) {
    return this.print === null || this.slice(fd) === this.print;
  }
}
