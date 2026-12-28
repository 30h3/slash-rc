// What the tool shows: the files that it sends, and the pictures that it looks at or was given at the computer. They get to a phone as they were then, or
// it hears that they are gone.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Core } from "../lib/core.mjs";
import { filmShape, headOf, shapeOf, typeOf } from "../lib/kinds.mjs";
import { DEFAULTS, P, ensureHome } from "../lib/paths.mjs";
import { Shown, pageOf, place } from "../lib/shown.mjs";
import { aboutFile, aboutPage, andMore, bytes } from "../web/words.js";
import { Daemon, tempDir, until } from "./support/daemon.mjs";
import { FILMS, film, jpegHead, like, pictureId, png, webpHead } from "./support/pictures.mjs";
import { fromInbox, looked, pasted, published, sent, use, user } from "./support/transcripts.mjs";

ensureHome();
const SIPS = "/usr/bin/sips", mac = { skip: !fs.existsSync(SIPS) && "macOS has the program that makes pictures smaller" };
const sum = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const noise = (w, h) => png(w, h, { at: () => crypto.randomBytes(3) }); // one that can't be packed
let n = 0;

// One without a daemon. now(): the record as phones have it by now.
function shown(options = {}) {
  const sid = `s${++n}`, dir = tempDir(), log = [], x = new Shown({ log: (m) => log.push(m), changed: (s, id) => { if (x.sessions.has(s)) recs.set(id, x.dressed(s, recs.get(id))); }, ...options }), recs = new Map();
  const put = (rec, from, live = true) => { recs.set(rec.id, x.dressed(sid, { ts: new Date().toISOString(), ...rec }, from, live)); return recs.get(rec.id); };
  const now = async (id = "c1") => { await x.looking; await x.writing; return recs.get(id); };
  const file = (name, bytes) => { fs.writeFileSync(path.join(dir, name), bytes); return path.join(dir, name); };
  const kept = () => (fs.existsSync(path.join(P.shown, sid)) ? fs.readdirSync(path.join(P.shown, sid)).sort() : []);
  const whole = async (id, more = {}) => { // its data as a sum: a difference between two large ones takes more memory than there is
    const parts = [];
    for (let i = 0, of = 1; i < of; i++) {
      const { status, body } = await x.back(sid, { id, n: i, ...more });
      assert.equal(status, 200, JSON.stringify(body));
      ({ of } = body);
      parts.push(body);
    }
    const data = Buffer.concat(parts.map((p) => Buffer.from(p.data, "base64url")));
    return { ...parts[0], size: data.length, shape: shapeOf(parts[0].type, data), data: sum(data) };
  };
  return { x, sid, dir, log, put, now, file, kept, whole, back: (body) => x.back(sid, body) };
}

test("what a file is, its first bytes say; its ending counts only for what is neither a picture nor a film", () => {
  const kinds = [[png(3, 2), "image/png"], [jpegHead(3, 2), "image/jpeg"], [like("image/gif", 80), "image/gif"], [webpHead("VP8X", 3, 2), "image/webp"], [film(3, 2), "video/mp4"], [film(3, 2, { brand: "qt  " }), "video/quicktime"], [Buffer.from("\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\x82\x84webm", "latin1"), "video/webm"], [Buffer.from("%PDF-1.7"), "application/pdf"]];
  for (const [bytes, type] of kinds) assert.equal(typeOf("notes.txt", bytes.subarray(0, 64)), type);
  for (const [name, type] of [["a.png", "application/octet-stream"], ["a.mp4", "application/octet-stream"], ["a.MD", "text/markdown"], ["a.html", "text/html"], ["a.svg", "image/svg+xml"], ["a.py", "text/plain"], ["a.constructor", "application/octet-stream"], ["a", "application/octet-stream"], ["png", "application/octet-stream"]]) assert.equal(typeOf(name, Buffer.from("<svg>")), type, name);
  assert.equal(typeOf("a.jpg", film(3, 2, { brand: "heic" })), "application/octet-stream", "a kind of picture that a phone's browser can't show");
});

test("how large it is, as one sees it", async () => {
  const of = (type, bytes) => shapeOf(type, bytes.subarray(0, headOf(type)));
  assert.deepEqual(of("image/png", png(30, 20)), { w: 30, h: 20 });
  assert.deepEqual(of("image/jpeg", jpegHead(30, 20)), { w: 30, h: 20 });
  for (const little of [false, true]) assert.deepEqual(of("image/jpeg", jpegHead(30, 20, { turned: true, little })), { w: 20, h: 30 }, "a photo that was taken with the camera on its side");
  for (const kind of ["VP8X", "VP8L", "VP8 "]) assert.deepEqual(of("image/webp", webpHead(kind, 3000, 20)), { w: 3000, h: 20 }, kind);
  for (const [type, bytes] of [["image/png", png(30, 20).subarray(0, 20)], ["image/jpeg", jpegHead(30, 20).subarray(0, 40)], ["image/jpeg", Buffer.concat([jpegHead(30, 20).subarray(0, 2), Buffer.alloc(80)])], ["image/gif", Buffer.from("GIF89a")], ["image/webp", webpHead("VP9 ", 30, 20)], ["image/webp", Buffer.alloc(0)], ["text/plain", png(30, 20)]]) assert.equal(shapeOf(type, bytes), null, type);
  const read = (b) => (at, many) => b.subarray(at, at + many), size = (b) => filmShape(b.length, read(b));
  assert.deepEqual([await size(film(1920, 1080)), await size(film(1920, 1080, { turned: true }))], [{ w: 1920, h: 1080 }, { w: 1080, h: 1920 }]);
  for (const bytes of [film(1920, 1080).subarray(0, 3000), Buffer.alloc(100), Buffer.alloc(0)]) assert.equal(await size(bytes), null);
});

test("a page that nobody should open from there is none", () => {
  assert.deepEqual(pageOf({ title: " Launch\n\u202epage ", url: "https://claude.ai/artifact/x", what: "Artifact", again: true }), { title: "Launch page", url: "https://claude.ai/artifact/x", what: "Artifact", again: true });
  assert.deepEqual(pageOf({ url: "https://example.org", what: 5 }), { title: "example.org", url: "https://example.org/", what: "Page" });
  for (const url of ["http://claude.ai/x", "javascript:alert(1)", "file:///etc/hosts", "https://claude.ai@example.org/", "/artifact/x", "", null, `https://example.org/${"x".repeat(2000)}`]) assert.equal(pageOf({ title: "x", url }), null, String(url));
});

test("the words for all of these", () => {
  assert.deepEqual([0, 1, 640, 999, 1000, 692_988, 999_499, 999_500, 1_249_999, 9_940_000, 9_960_000, 38_400_000, 2_300_000_000].map(bytes), ["0 bytes", "1 byte", "640 bytes", "999 bytes", "1 kB", "693 kB", "999 kB", "1 MB", "1.2 MB", "9.9 MB", "10 MB", "38 MB", "2.3 GB"]);
  const about = (name, type, size, gone) => Object.values(aboutFile({ name, type, size, gone })).filter(Boolean).join(" | ");
  assert.deepEqual([about("a.png", "image/png", 5), about("a", "video/webm", 38e6), about("a.pdf", "application/pdf", 1.2e6), about("a.md", "text/markdown", 5000), about("a.htm", "text/html"), about("a.log", "text/plain", 7)], ["Picture · 5 bytes", "Film · 38 MB", "PDF · 1.2 MB", "Markdown · 5 kB", "Web page", "Text · 7 bytes"]);
  assert.deepEqual([about("a.tar.gz", "application/gzip", 1), about("data.csv", "text/csv"), about("Makefile", "application/octet-stream"), about("a.png", "application/octet-stream")], ["GZ · 1 byte", "CSV", "File", "PNG"]);
  assert.deepEqual([about("a.mov", "video/mp4", 2e8, "big"), about("a", "", undefined, "missing"), about("a", "", 1, "room"), about("a", "", 1, "what else")].map((x) => x.split(" | ")[1]), ["It's too big to send to a phone.", "It isn't on your computer any more, or was changed since.", "There was no room for it on your computer.", "It isn't on your computer any more, or was changed since."]);
  assert.deepEqual([{ what: "Artifact", url: "https://claude.ai/artifact/x" }, { what: "Artifact", again: true, url: "https://claude.ai/x" }, { what: "Report", again: true, url: "https://example.org/a" }, { what: "Artifact", url: "https://claude.ai.example.org" }, { what: "Artifact", url: "https://claude.ai:444/x" }].map(aboutPage), ["Artifact", "Artifact, updated", "Report, updated · example.org", "Artifact · claude.ai.example.org", "Artifact · claude.ai:444"]);
  assert.deepEqual([andMore(1), andMore(3)], ["1 more is on your computer.", "3 more are on your computer."]);
});

test("a file that is sent is there as it was then, whatever becomes of it, and has the same id after a restart", async () => {
  const t = shown(), one = png(300, 200), a = t.file("home.png", one), b = t.file("report.pdf", Buffer.from("%PDF-1.7 …"));
  assert.deepEqual(t.put({ kind: "shown", id: "c1", text: "Home" }, [{ path: a, size: one.length, type: "image/png", sha256: sum(one), w: 300, h: 200 }, { path: b }]).files.map(({ id, ...f }) => f), [{ name: "home.png", type: "image/png", size: one.length, w: 300, h: 200 }, { name: "report.pdf", type: "application/pdf" }]);
  const rec = await t.now(), [f, g] = rec.files;
  assert.deepEqual([rec.kind, rec.text, "more" in rec, g.size, Object.keys(f).sort()], ["shown", "Home", false, 12, ["h", "id", "name", "size", "type", "w"]]);
  assert.match(f.id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(JSON.stringify(rec).includes(t.dir), false, "a phone doesn't see where it is");
  assert.deepEqual(t.kept(), [f.id, g.id].sort());
  const mode = (file) => (fs.statSync(file).mode & 0o777).toString(8);
  assert.deepEqual([mode(P.shown), mode(path.join(P.shown, t.sid)), mode(path.join(P.shown, t.sid, f.id))], ["700", "700", "600"]);
  fs.writeFileSync(a, png(10, 10));
  fs.rmSync(b);
  assert.deepEqual([(await t.whole(f.id)).data, (await t.whole(g.id)).data], [sum(one), sum("%PDF-1.7 …")]);
  // Another daemon reads the same conversation.
  const later = new Shown({ sips: "" });
  const again = later.dressed(t.sid, { kind: "shown", id: "c1", ts: "2026-01-05T09:00:00Z" }, [{ path: a, size: one.length, sha256: sum(one) }, { path: b }], false);
  await later.looking;
  assert.deepEqual([again.files.map((x) => x.id), later.dressed(t.sid, { kind: "shown", id: "c1" }).files], [[f.id, g.id], rec.files]);
  assert.equal(sum((await later.back(t.sid, { id: f.id, n: 0 })).body.data), sum(one.subarray(0, 65536).toString("base64url")));
});

test("what isn't there, isn't what was sent any more, or can't be kept says so, and nothing of it stays", async (c) => {
  const t = shown(), bytes = png(30, 20), file = t.file("a.png", bytes), wrong = t.file("b.png", Buffer.from("<html>")), big = t.file("big.mov", "");
  fs.truncateSync(big, 100 * 1024 * 1024 + 1);
  execFileSync("mkfifo", [path.join(t.dir, "pipe")]); // opening one waits until somebody writes into it
  fs.symlinkSync(file, path.join(t.dir, "link.png"));
  t.put({ kind: "shown", id: "c1" }, [{ path: path.join(t.dir, "none") }, { path: t.dir }, { path: path.join(t.dir, "pipe") }, { path: file, size: bytes.length + 1 }, { path: file, size: bytes.length, sha256: sum("x") }, { path: big }, { path: big, size: 200e6 }, { path: wrong, type: "image/png" }, { path: path.join(t.dir, "link.png") }]);
  const { files } = await t.now();
  assert.deepEqual(files.map((f) => f.gone || f.type), ["missing", "missing", "missing", "missing", "missing", "big", "big", "application/octet-stream", "image/png"]);
  assert.deepEqual([files[5].size, files[6].size, files[0].name], [100 * 1024 * 1024 + 1, 200e6, "none"]);
  assert.deepEqual(t.kept(), [files[7].id, files[8].id].sort());
  for (const f of files.slice(0, 7)) assert.deepEqual([(await t.back({ id: f.id })).status, (await t.back({ id: f.id, n: 0 })).body.code], [404, "gone"]);
  assert.equal(await t.back({ id: pictureId() }), null, "somebody else may know that one");
  assert.deepEqual(t.log, [], "none of this is out of the ordinary");
  await c.test("the disk is full, or can't be written to", async () => {
    fs.chmodSync(path.join(P.shown, t.sid), 0o500);
    t.put({ kind: "shown", id: "c2" }, [{ path: file }]);
    assert.equal((await t.now("c2")).files[0].gone, "missing");
    fs.chmodSync(path.join(P.shown, t.sid), 0o700);
  });
});

test("one from before this computer knew of it: it is copied when somebody asks, if it hasn't been changed since", async () => {
  const t = shown(), old = new Date(Date.now() - 3600e3), sentAt = new Date(Date.now() - 1800e3).toISOString(), [a, b, c, d] = ["a", "b", "c", "d"].map((x) => t.file(`${x}.png`, png(30, 20, { text: x })));
  for (const file of [a, c, d]) fs.utimesSync(file, old, old);
  t.put({ kind: "shown", id: "c1", ts: sentAt }, [{ path: a }, { path: b }, { path: c, size: 5 }, { path: d, sha256: sum("x") }], false);
  const { files } = await t.now();
  assert.deepEqual([files.map((f) => f.gone || f.w), t.kept()], [[30, "missing", "missing", 30], []], "nothing is copied before");
  const [one, other] = await Promise.all([t.whole(files[0].id), t.whole(files[0].id)]);
  assert.deepEqual([one.data, other.data, t.kept()], [sum(fs.readFileSync(a)), sum(fs.readFileSync(a)), [files[0].id]]);
  assert.equal((await t.back({ id: files[3].id })).status, 404, "its sum is another one");
  assert.equal((await t.now()).files[3].gone, "missing", "and the phone hears of it");
});

test("a picture of more pixels than a phone's browser can take is a file to save, however small it is", async () => {
  const t = shown(), vast = png(1, 1), large = png(1, 1);
  for (const [b, w] of [[vast, 40_000], [large, 10_000]]) { b.writeUInt32BE(w, 16); b.writeUInt32BE(10_000, 20); }
  t.put({ kind: "shown", id: "c1" }, [{ path: t.file("map.png", vast), type: "image/png", w: 40_000, h: 10_000 }, { path: t.file("b.png", large) }, { data: vast, name: "c.png" }]);
  assert.deepEqual((await t.now()).files.map((f) => [f.type, f.w]), [["application/octet-stream", undefined], ["image/png", 10_000], ["application/octet-stream", undefined]]);
  assert.deepEqual([vast, large].map((b) => !!place("/tmp/t.jsonl", 0, b.toString("base64"))), [false, true]);
});

test("a picture in the middle of a transcript is read from there, and nothing of it is copied", async () => {
  const t = shown({ sips: "" }), all = [png(3, 2), noise(260, 200), like("image/webp", 70_001), jpegHead(400, 300)], file = path.join(t.dir, "t.jsonl");
  let text = `{"what":"ä€😀",`; // more bytes than letters
  const from = all.map((b, i) => { text += `"${i}":"`; const data = b.toString("base64"), x = place(file, Buffer.byteLength(text), data); text += `${data}",`; return x; });
  assert.deepEqual([place(file, 0, Buffer.from("no picture").toString("base64")), place(file, 0, ""), place(file, 0, "%%")], [null, null, null]);
  assert.ok(from.every((x) => JSON.stringify(x).length < 400), "only where it is");
  fs.writeFileSync(file, text);
  const { pictures } = t.put({ kind: "tool", id: "c1", name: "Read" }, from);
  assert.deepEqual(pictures.map(({ id, ...p }) => p), [{ type: "image/png", size: all[0].length, w: 3, h: 2 }, { type: "image/png", size: all[1].length, w: 260, h: 200 }, { type: "image/webp", size: 70_001 }, { type: "image/jpeg", size: all[3].length, w: 400, h: 300 }]);
  for (const [i, p] of pictures.entries()) assert.deepEqual((await t.whole(p.id)).data, sum(all[i]));
  assert.deepEqual([(await t.back({ id: pictures[1].id })).body, (await t.back({ id: pictures[0].id })).body.data], [{ id: pictures[1].id, type: "image/png", size: all[1].length }, all[0].toString("base64url")], "one that is small is its own small one");
  assert.deepEqual([t.kept(), (await t.back({ id: pictures[1].id, n: 3 })).status, (await t.back({ id: pictures[1].id, n: -1 })).body.code, (await t.back({ id: pictures[1].id, n: "0" })).body.code], [[], 400, "picture", "picture"]);
  // For a chat app it has to be a file.
  const got = await t.x.get(t.sid, pictures[1].id);
  assert.deepEqual([got.name, got.type, got.size, got.w, got.h, sum(fs.readFileSync(got.path))], ["picture.png", "image/png", all[1].length, 260, 200, sum(all[1])]);
  // The transcript was written anew.
  fs.writeFileSync(file, `x${text}`);
  assert.deepEqual((await t.back({ id: pictures[2].id, n: 0 })).body.code, "gone");
  fs.rmSync(file);
  assert.equal((await t.back({ id: pictures[2].id, n: 0 })).status, 404);
  assert.equal(await t.x.get(t.sid, pictures[2].id), null);
});

test("smaller ones, made on the computer once somebody asks", mac, async () => {
  const t = shown(), large = noise(1400, 700), flat = png(1300, 1000, { at: (x, y) => (x < 160 && y < 160 ? crypto.randomBytes(3) : [200, 210, 220]) }), tiny = png(500, 20), gif = like("image/gif", 300_000), broken = like("image/jpeg", 400_000), dense = noise(400, 300);
  t.put({ kind: "shown", id: "c1" }, [["large.png", large], ["flat.png", flat], ["tiny.png", tiny], ["move.gif", gif], ["broken.jpg", broken], ["dense.png", dense]].map(([name, b]) => ({ path: t.file(name, b) })));
  const [l, f, s, g, b, e] = (await t.now()).files.map((x) => x.id);
  assert.ok(flat.length < 200e3 && flat.length > 40_960, `the flat one has ${flat.length}`);
  for (const id of [l, f]) {
    const { body } = await t.back({ id }), data = Buffer.from(body.data, "base64url");
    assert.deepEqual([body.type, data.length <= 40_960, shapeOf("image/jpeg", data)], ["image/jpeg", true, id === l ? { w: 480, h: 240 } : { w: 480, h: 369 }]);
  }
  assert.equal((await t.back({ id: s })).body.type, "image/png");
  const middle = await t.whole(l, { as: "middle" });
  assert.deepEqual([middle.type, "whole" in middle, middle.shape, middle.size < large.length * 0.9], ["image/jpeg", false, { w: 1200, h: 600 }, true]);
  for (const [what, id, bytes] of [["flat", f, flat], ["tiny", s, tiny], ["gif", g, gif], ["broken", b, broken]]) { const x = await t.whole(id, { as: "middle" }); assert.deepEqual([x.whole, x.data], [true, sum(bytes)], what); }
  assert.deepEqual((await t.back({ id: b })).body, { id: b, type: "image/jpeg", size: broken.length });
  assert.equal(t.kept().some((x) => /tmp|raw/.test(x)), false, t.kept().join());
  // Somebody who can't take more than so many pixels gets no more, also if nothing is gained by it otherwise.
  const px = async (id, as) => { const x = await t.x.get(t.sid, id, as); return [x.name, x.type, x.w, x.h, fs.statSync(x.path).size === x.size]; };
  assert.deepEqual(await px(l, 1024), ["large.jpg", "image/jpeg", 1024, 512, true]);
  assert.deepEqual(await px(f, 1024), ["flat.jpg", "image/jpeg", 1024, 787, true]);
  assert.deepEqual(await px(f, 1300), ["flat.png", "image/png", 1300, 1000, true]);
  assert.deepEqual(await px(e, 1024), ["dense.png", "image/png", 400, 300, true]);
  assert.deepEqual((await px(g, 16)).slice(0, 2), ["move.gif", "image/gif"]);
  assert.deepEqual(await px(l, "middle"), ["large.jpg", "image/jpeg", 1200, 600, true]);
  assert.deepEqual(await px(l), ["large.png", "image/png", 1400, 700, true]);
  // Two at once are made once.
  const made = [];
  t.x.make = ((make) => (...a) => { made.push(a[1]); return make.apply(t.x, a); })(t.x.make);
  await Promise.all([1, 2, 3].map(() => t.back({ id: l, as: "middle", n: 0 })));
  await Promise.all([1, 2, 3].map(() => t.x.get(t.sid, l, 700)));
  assert.deepEqual(made, [700]);
  await t.back({ id: b });
  assert.deepEqual(made, [700], "what can't be made isn't tried again");
});

test("where there is no such program, the answers say so", async () => {
  const t = shown({ sips: "" }), bytes = noise(500, 400);
  t.put({ kind: "shown", id: "c1" }, [{ path: t.file("a.png", bytes) }, { path: t.file("b.mp4", film(640, 360, { bytes: 100_000 })) }]);
  const [a, b] = (await t.now()).files, got = await t.whole(a.id, { as: "middle" });
  assert.deepEqual([(await t.back({ id: a.id })).body, got.whole, got.data], [{ id: a.id, type: "image/png", size: bytes.length }, true, sum(bytes)]);
  assert.deepEqual([b.type, "w" in b, (await t.back({ id: b.id })).body], ["video/mp4", false, { id: b.id, type: "video/mp4", size: b.size }], "a film without a still says so by having no size");
  const is = async (...what) => (({ type, w, h }) => [type, w, h])(await t.x.get(t.sid, ...what));
  assert.deepEqual([await is(a.id, 300), await is(b.id, "middle")], [["image/png", 500, 400], ["video/mp4", 640, 360]], "and a chat app sees that it is too large for it");
});

// Stands in for the program that makes a film's still. It writes down that it was started, and then makes one, or does something else.
function drawer(does = "") {
  const dir = tempDir("rc-stills-"), program = path.join(dir, "stills"), log = path.join(dir, "log");
  fs.writeFileSync(path.join(dir, "still.png"), noise(640, 360));
  fs.writeFileSync(program, `#!/bin/sh\necho "$2" >> '${log}'\n${does || `cp '${dir}/still.png' "$7/$(basename "$8").png"`}\n`, { mode: 0o755 });
  return { program, runs: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []) };
}

test("a film gets a still once it is here, and that is the small and the middle one of it", mac, async () => {
  const { program, runs } = drawer(), t = shown({ stills: program }), clip = film(1920, 1080, { bytes: 90_000 }), at = [t.file("clip.mp4", clip), t.file("clip.mov", film(4, 2, { brand: "qt  " })), t.file("clip.webm", FILMS.webm)];
  assert.deepEqual(t.put({ kind: "shown", id: "c1" }, at.map((file) => ({ path: file }))).files.map((f) => f.w), [undefined, undefined, undefined]);
  await t.now();
  await t.x.drawing;
  const { files } = await t.now(), [{ id }, , webm] = files;
  assert.deepEqual([files.map((f) => [f.type, f.w, f.h]), runs()], [[["video/mp4", 640, 360], ["video/quicktime", 640, 360], ["video/webm", undefined, undefined]], ["public.mpeg-4", "com.apple.quicktime-movie"]]);
  const { body } = await t.back({ id }), little = Buffer.from(body.data, "base64url"), middle = await t.whole(id, { as: "middle" }), whole = await t.whole(id);
  assert.deepEqual([body.type, little.length <= 40_960, shapeOf("image/jpeg", little)], ["image/jpeg", true, { w: 480, h: 270 }]);
  assert.deepEqual([middle.type, "whole" in middle, middle.shape, whole.type, whole.data], ["image/jpeg", false, { w: 640, h: 360 }, "video/mp4", sum(clip)]);
  assert.deepEqual([(await t.back({ id, n: 99, as: "middle" })).status, (await t.back({ id: webm.id, n: 0, as: "middle" })).body.code, (await t.back({ id: webm.id })).body.type], [400, "picture", "video/webm"], "the film itself never comes instead");
  assert.deepEqual((({ type, w, h, size }) => [type, w, h, size])(await t.x.get(t.sid, id, 1024)), ["video/mp4", 1920, 1080, clip.length], "a chat app gets the film");
  assert.deepEqual(t.kept().filter((x) => x.startsWith(id)), [id, `${id}.small`, `${id}.still`]);
  // After a restart it is there, and nobody makes it again. If the copy has gone meanwhile, both of them come back.
  const later = new Shown({ stills: program }), say = (from) => later.dressed(t.sid, { kind: "shown", id: "c1", ts: new Date().toISOString() }, from, false).files[0].w;
  say(at.map((file) => ({ path: file })));
  await later.looking;
  await later.drawing;
  assert.deepEqual([say(), runs().length], [640, 2]);
  for (const f of t.kept()) fs.rmSync(path.join(P.shown, t.sid, f));
  assert.deepEqual([(await later.back(t.sid, { id })).body.type, runs().length], ["image/jpeg", 3]);
});

test("a film of which no still can be made has none, and nobody tries again; it can be had meanwhile", mac, async () => {
  for (const [how, does] of [["waits for good", "exec sleep 60"], ["makes none", "true"], ["makes something else", 'echo x > "$7/$(basename "$8").png"']]) {
    const { program, runs } = drawer(does), t = shown({ stills: program, stillMs: 700 }), clip = film(640, 360), from = [{ path: t.file("clip.mp4", clip) }];
    t.put({ kind: "shown", id: "c1" }, from);
    const [{ id }] = (await t.now()).files;
    let drawn = false;
    t.x.drawing.then(() => { drawn = true; });
    assert.deepEqual([(await t.whole(id)).data, how === "waits for good" && drawn], [sum(clip), false], how);
    await t.x.drawing;
    const later = new Shown({ stills: program });
    later.dressed(t.sid, { kind: "shown", id: "c1", ts: new Date().toISOString() }, from, false);
    await later.looking;
    await later.drawing;
    assert.deepEqual([(await t.now()).files[0].w, (await t.back({ id, n: 0, as: "middle" })).body.code, (await later.back(t.sid, { id })).body, runs().length, t.kept()], [undefined, "picture", { id, type: "video/mp4", size: clip.length }, 1, [id, `${id}.still`]], how);
  }
});

test("a still as macOS makes one", mac, async (c) => {
  const t = shown();
  t.put({ kind: "shown", id: "c1" }, [{ path: t.file("clip.mp4", FILMS.mp4) }]);
  await t.now();
  await t.x.drawing;
  const [{ id, w, h }] = (await t.now()).files;
  if (!w) return c.skip("it makes none here: that takes somebody who is logged in");
  assert.deepEqual([w, h, (await t.back({ id })).body.type], [64, 36, "image/jpeg"]);
});

test("bytes that an adapter sends are on the disk soon, and it needn't send them again", async () => {
  const t = shown({ sips: "" }), one = noise(200, 100), two = png(20, 10), id = (rec, i) => rec.pictures[i].id;
  const first = t.put({ kind: "tool", id: "c1", name: "shot" }, [{ data: one }, null, { data: two, name: "b.png" }, { data: Buffer.from("no picture") }]);
  assert.deepEqual(first.pictures.map(({ w, h }) => [w, h]), [[200, 100], [20, 10]]);
  await t.x.kept();
  assert.equal([...t.x.sessions.get(t.sid).ids.values()].some((e) => e.from.data), false, "nor are they in memory");
  assert.deepEqual([(await t.whole(id(first, 0))).data, (await t.whole(id(first, 1))).data], [sum(one), sum(two)]);
  assert.deepEqual(t.put({ kind: "tool", id: "c1", name: "shot" }, [{ again: true }, null, { again: true }]).pictures, first.pictures);
  // After a restart, places count as they were, and what has gone is left out.
  fs.rmSync(path.join(P.shown, t.sid, id(first, 0)));
  const later = new Shown({ sips: "" }), say = (rec, from) => later.dressed(t.sid, rec, from), tool = { kind: "tool", id: "c1", name: "shot" };
  say(tool, [{ again: true }, null, { again: true }, { again: true }]);
  say({ kind: "shown", id: "c9", text: "Gone" }, [{ again: true, name: "x.pdf" }]);
  await later.looking;
  assert.deepEqual([say(tool).pictures, say({ kind: "shown", id: "c9", text: "Gone" })], [first.pictures.slice(1), { kind: "shown", id: "c9", text: "Gone", files: [] }]);
});

test("somebody gave it nothing but pictures, and they have gone: the message says what it was, and shows one as soon as there is one", async () => {
  const at = path.join(tempDir("rc-pasted-"), "a.png"), rec = { kind: "user", id: "u1", text: "" }, given = [{ again: true }, null, { path: at }];
  const said = async (from, more = {}) => { const x = new Shown({ sips: "" }); x.dressed("s", { ...rec, ...more }, from); await x.looking; const { text, pictures } = x.dressed("s", { ...rec, ...more }); return [text, pictures?.map((p) => p.w)]; };
  assert.deepEqual([await said([{ again: true }]), await said(given), await said(given, { text: "Look" })], [["[Picture]", undefined], ["[2 pictures]", undefined], ["Look", undefined]]);
  fs.writeFileSync(at, png(3, 2));
  assert.deepEqual(await said(given), ["", [3]]);
});

test("more than a phone gets to see of one call: how many more there are", async () => {
  const t = shown({ sips: "" }), file = t.file("a.txt", "x");
  t.put({ kind: "shown", id: "c1" }, Array.from({ length: 23 }, () => ({ path: file })));
  const { files, more } = await t.now();
  assert.deepEqual([files.length, more, new Set(files.map((f) => f.id)).size, t.kept().length], [20, 3, 20, 20]);
  for (let i = 0; i < 1001; i++) t.put({ kind: "tool", id: `t${i}`, name: "shot" }, [{ data: png(1, 1) }]);
  assert.deepEqual([t.x.sessions.get(t.sid).calls.size, await t.back({ id: files[0].id })], [1000, null], "only so many are known at a time");
  await t.x.kept();
});

test("copies stay for a week, and there is room for so much of them; the oldest go first, but none that somebody is looking at", async () => {
  const t = shown({ sips: "" }), dir = path.join(P.shown, t.sid), day = 24 * 3600e3, now = Date.now();
  t.put({ kind: "shown", id: "c1" }, ["a", "b", "c", "d"].map((x) => ({ path: t.file(`${x}.txt`, x) })));
  const { files: [a, b, c, d] } = await t.now(), at = (f) => path.join(dir, f.id), age = (f, days) => fs.utimesSync(at(f), new Date(now - days * day), new Date(now - days * day));
  fs.writeFileSync(`${at(a)}.small`, "x");
  fs.writeFileSync(path.join(dir, "notes.txt"), "somebody else's");
  fs.writeFileSync(`${at(a)}.0011aabb.tmp`, "x");
  age(a, 8);
  fs.utimesSync(`${at(a)}.small`, new Date(now - 8 * day), new Date(now - 8 * day));
  age(b, 8);
  await t.back({ id: b.id, n: 0 });
  assert.equal(t.x.tidy(0, now), true);
  assert.deepEqual(t.kept(), [`${a.id}.0011aabb.tmp`, b.id, c.id, d.id, "notes.txt"].sort());
  assert.match(t.log.at(-1), /^1 old copy of what was shown removed$/);
  t.x.tidy(0, now + 2 * 3600e3);
  assert.equal(t.kept().some((x) => x === b.id || x.endsWith(".tmp")), false, "an hour later it goes, too");
  // Not enough room: they only look large.
  for (const [f, days, size] of [[c, 2, 300e6], [d, 1, 200e6]]) { fs.truncateSync(at(f), size); age(f, days); }
  t.x.used = Infinity;
  const large = t.file("large.bin", "");
  fs.truncateSync(large, 90e6);
  t.put({ kind: "shown", id: "c2" }, [{ path: large }]);
  assert.equal((await t.now("c2")).files[0].gone, undefined);
  assert.deepEqual([fs.existsSync(at(c)), fs.existsSync(at(d))], [false, true]);
  // And if somebody looks at all there is.
  fs.truncateSync(at(d), 450e6);
  t.x.asked.set(`${t.sid}/${d.id}`, Date.now());
  t.x.asked.set(`${t.sid}/${(await t.now("c2")).files[0].id}`, Date.now());
  t.x.used = Infinity;
  t.put({ kind: "shown", id: "c3" }, [{ path: large }]);
  assert.equal((await t.now("c3")).files[0].gone, "room");
});

test("however fast a file loads, an answer still gets through", async (c) => {
  const core = new Core({ config: structuredClone(DEFAULTS) }), sid = "fast", at = path.join(tempDir(), "a.zip"), dev = { id: "a", name: "a", via: "lan" };
  c.after(() => core.turnOff(sid));
  core.turnOn({ sid, title: "fast" }, "lan");
  fs.writeFileSync(at, "some words");
  const [{ id }] = core.shown.dressed(sid, { kind: "shown", id: "c1", ts: new Date().toISOString() }, [{ path: at }], true).files;
  let r = null;
  for (let i = 0; i < 1000 && r?.body.code !== "slow"; i++) r = await core.api(dev, "GET", `/api/sessions/${sid}/picture`, { id, n: 0 });
  assert.equal(r.body.code, "slow");
  assert.equal((await core.api(dev, "POST", "/api/pending/abcdef", { sid, epoch: "x" })).body.code, "late", "it was looked at");
});

test("through Cloud, whole ones leave room for requests and answers: enough for one day is enough, for all phones together, and never at home", async (c) => {
  const core = new Core({ config: structuredClone(DEFAULTS) }), sid = "much", at = path.join(tempDir(), "a.png");
  c.after(() => core.turnOff(sid));
  for (const scope of ["cloud", "lan"]) core.turnOn({ sid, title: "much" }, scope);
  fs.writeFileSync(at, noise(300, 200)); // more than a small one can have, and less than what a middle one is made of
  const [{ id }] = core.shown.dressed(sid, { kind: "shown", id: "c1", ts: new Date().toISOString() }, [{ path: at }], true).files;
  const ask = async (body, dev = "a", via = "cloud") => { const { status, body: r } = await core.api({ id: dev, name: dev, via }, "GET", `/api/sessions/${sid}/picture`, body); return r.code || [status, r.whole === true]; };
  assert.deepEqual([await ask({ id }), core.large.sent], [[200, false], 0], "a preview doesn't count");
  assert.deepEqual([await ask({ id, n: 0 }), await ask({ id, n: 0, as: "middle" }, "b")], [[200, false], [200, true]]);
  assert.equal(core.large.sent, 2 * Math.ceil((64 * 1024 * 4) / 3), "as many bytes as go over the relay");
  core.large.sent = 150 * 1024 * 1024 - 1;
  assert.deepEqual([await ask({ id, n: 1 }), await ask({ id, n: 2 }), await ask({ id, n: 0, as: "middle" }, "b"), await ask({ id })], [[200, false], "enough", "enough", [200, false]]);
  assert.equal(await ask({ id, n: 2 }, "d", "away"), "enough", "nor for an iPhone that one tap at home has let in");
  assert.deepEqual([await ask({ id, n: 2 }, "c", "lan"), await ask({ id: "x".repeat(22), n: 0 })], [[200, false], "gone"]);
  core.large.day -= 1;
  assert.deepEqual([await ask({ id, n: 2 }), core.large.day], [[200, false], Math.floor(Date.now() / 864e5)], "the next day begins with nothing");
});

// ---- all of it, with a phone

const refusal = (code, status) => (e) => { assert.deepEqual([e.code, e.status], [code, status]); return true; };

test("Claude Code: what it sends takes the place of the step, on every phone, and stays through a restart of the daemon", async (c) => {
  const d = await Daemon.start(), dir = tempDir();
  c.after(() => d.stop());
  const bytes = noise(300, 200), file = path.join(dir, "home.png"), seen = png(120, 80), typed = png(64, 48);
  fs.writeFileSync(file, bytes);
  const s = await d.session("atlas", { lines: [user(1, "Hello")] }), p = await d.phone("A");
  await p.open("atlas");
  const [call, done] = sent(2, "toolu_1", [{ path: file, size: bytes.length, isImage: true, media_type: "image/png", content_sha256: sum(bytes), image_width: 300, image_height: 200 }], { caption: "Home, at 390 px" });
  s.write(call);
  await until(() => p.records("tool").length, "the step");
  const { o } = p.records("tool")[0];
  s.write(done);
  const rec = await until(() => p.records("shown")[0], "what it sent");
  assert.deepEqual([rec.id, rec.o, rec.text, rec.files.length, p.records("tool").length], ["toolu_1", o, "Home, at 390 px", 1, 0]);
  fs.rmSync(file);
  const get = (body, sid = "atlas") => p.link.request("GET", `/api/sessions/${sid}/picture`, body), [{ id }] = rec.files;
  assert.equal((await get({ id, n: 0 })).type, "image/png");
  s.write(use(3, "msg_3", "toolu_2", "Read", { file_path: "/work/atlas/a.png" }), looked(4, "toolu_2", seen), pasted(5, "[Image #1] What is wrong here?", typed), ...published(6, "toolu_3", { url: "https://claude.ai/artifact/x", title: "Launch page", version: 2, updated: true, path: "/work/atlas/page.html" }));
  await until(() => p.records("shown").length === 2 && p.records("user").length === 2, "all of it");
  const look = p.records("tool")[0], said = p.records("user")[1];
  assert.deepEqual([look.name, look.pictures.length, look.pictures[0].w, said.text, said.pictures[0].w, p.records("shown")[1].page], ["Read", 1, 120, "What is wrong here?", 64, { title: "Launch page", url: "https://claude.ai/artifact/x", what: "Artifact", again: true }]);
  assert.deepEqual([(await get({ id: look.pictures[0].id })).data, (await get({ id: said.pictures[0].id })).data], [seen.toString("base64url"), typed.toString("base64url")]);
  await assert.rejects(get({ id: "../../devices" }), refusal("gone", 404));
  await d.session("borealis", { lines: [user(1, "Hello")] });
  await assert.rejects(get({ id }, "borealis"), refusal("gone", 404), "it belongs to one session");
  const before = p.records().map(({ c: _, o: __, ...r }) => r);
  await d.kill();
  await d.up();
  await until(() => p.link.live, "the phone to be back");
  await p.open("atlas");
  assert.deepEqual(p.records().map(({ c: _, o: __, ...r }) => r), before);
  assert.equal((await get({ id, n: 0 })).type, "image/png");
  assert.equal((await get({ id: look.pictures[0].id, as: "middle", n: 0 })).whole, true);
  assert.doesNotMatch(d.logText(), /home\.png|couldn't|error/);
});

test("a picture from a phone that Claude looks at is there once", async (c) => {
  const d = await Daemon.start();
  c.after(() => d.stop());
  const s = await d.session("atlas", { lines: [user(1, "Hello")] }), p = await d.phone("A"), bytes = png(40, 30);
  await p.open("atlas");
  const id = pictureId(), courier = s.courier("c1");
  await p.picture(bytes, { id });
  await p.send("Look", { pictures: [id] });
  const { text } = await until(() => courier.got[0], "the message"), file = /: (\/[^\]]+)\]/.exec(text)[1];
  courier.running = false;
  s.write(fromInbox(2, text), use(3, "msg_3", "toolu_1", "Read", { file_path: file }), looked(4, "toolu_1", bytes));
  const look = await until(() => p.records("tool").find((r) => r.state === "done"), "the look at it");
  assert.deepEqual([look.does, "pictures" in look, p.records("user")[1].pictures], ["Look at the picture from the phone", false, [{ id, type: "image/png" }]]);
  const whole = await p.link.request("GET", "/api/sessions/atlas/picture", { id, as: "middle", n: 0 });
  assert.deepEqual([whole.whole, whole.data], [true, bytes.toString("base64url")]);
});
