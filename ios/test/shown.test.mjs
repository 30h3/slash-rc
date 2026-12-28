// What the tool shows, as the iPhone app gets it: pictures, films, files and pages, from a real daemon at home and through a real relay, and from a
// computer that was made up and answers as an honest one wouldn't, or as an older one does.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { sleep, tempDir, until } from "../../test/support/daemon.mjs";
import { like, png } from "../../test/support/pictures.mjs";
import { looked, pasted, published, say, sent, turn, use, user } from "../../test/support/transcripts.mjs";
import { film } from "./hand.mjs";
import { Phone } from "./phone.mjs";
import { build } from "./program.mjs";
import { taken } from "./somebody.mjs";
import { World } from "./world.mjs";

const skip = build() || false, PIECE = 64 * 1024;
const speckled = () => [0, 1, 2].map(() => Math.random() * 256); // a colour that nothing can make smaller
const files = () => {
  const dir = tempDir();
  return (name, bytes) => { fs.writeFileSync(path.join(dir, name), bytes); return { path: path.join(dir, name), size: bytes.length }; };
};
// One that plays, and no less than so many bytes: what follows it in the file is no part of the film.
const walking = (least = 0) => {
  const dir = tempDir(), [picture, file] = ["page.png", "walk.mp4"].map((x) => path.join(dir, x));
  fs.writeFileSync(picture, png(640, 1400, { at: (x, y) => [x & 255, y & 255, 90] }));
  film(file, 1, picture);
  const bytes = fs.readFileSync(file), more = Buffer.alloc(Math.max(8, least - bytes.length));
  more.writeUInt32BE(more.length);
  more.write("free", 4);
  return Buffer.concat([bytes, more]);
};
// What is shown, once the computer has said all that it knows about it.
const shown = (p, name) => p.sees((x) => x.items.find((i) => i.shown && [...i.shown.scenes, ...i.shown.files].some((f) => f.name === name) && i.shown.scenes.every((f) => f.extent)), `what has ${name}`);
const whole = async (p, picture) => Buffer.from((await p.do("look", { picture, whole: true })).whole, "base64");

for (const way of ["at home", "through Cloud"]) {
  test(`what Claude sends stands where it was sent, and the phone gets every byte of it: ${way}`, { skip }, async (t) => {
    const { p, s } = await World.start(t, { cloud: way !== "at home" }), put = files();
    const shot = png(1600, 1000, { at: (x, y) => [x & 255, y & 255, (x * y) & 255] }), walk = walking(150_000), offer = Buffer.concat([Buffer.from("%PDF-1.7\n"), crypto.randomBytes(100_000)]), notes = Buffer.from("# Größe\n");
    const all = [put("shot.png", shot), put("walk.mp4", walk), put("Größe.md", notes), put("Offer.pdf", offer), put("empty.txt", Buffer.alloc(0)), { path: "/work/atlas/all.zip", size: 140e6 }];
    s.write(user(10, "Show me"), ...sent(11, "s1", all, { caption: "The **new** page." }), ...published(13, "s2", { url: "https://pages.example.org/report", title: "What changed", version: "2", updated: true, path: "/work/atlas/page.html" }), turn(15));
    const is = (await shown(p, "shot.png")).shown;
    const [, still] = is.scenes.map((f) => f.extent); // how the film begins, as large as the computer could make it
    assert.deepEqual([is.caption, is.scenes.map((f) => [f.name, f.kind, f.extent])], ["The **new** page.", [["shot.png", "picture", [1600, 1000]], ["walk.mp4", "film", still]]]);
    assert.deepEqual((await p.do("look", { picture: is.scenes[1].id, middle: true })).shown, still);
    assert.deepEqual(is.files.map((f) => [f.name, f.about, f.gone]), [["Größe.md", "Markdown · 10 bytes", ""], ["Offer.pdf", "PDF · 100 kB", ""], ["empty.txt", "Text · 0 bytes", ""], ["all.zip", "ZIP · 140 MB", "It's too big to send to a phone."]]);
    assert.deepEqual((await p.sees((x) => x.items.find((i) => i.shown?.page))).shown.page, { title: "What changed", url: "https://pages.example.org/report", about: "Artifact, updated · pages.example.org" });
    // Another one of that name is written meanwhile. This one is what was sent.
    put("shot.png", png(60, 40));
    const [picture] = is.scenes, seen = await p.do("look", { picture: picture.id, middle: true });
    assert.deepEqual([seen.shown, seen.whole], [[1200, 750], null]);
    assert.ok(seen.middle < shot.length, `${seen.middle} instead of ${shot.length}`);
    assert.deepEqual(await whole(p, picture.id), shot);
    for (const [name, bytes] of [["walk.mp4", walk], ["Größe.md", notes], ["Offer.pdf", offer], ["empty.txt", Buffer.alloc(0)]]) {
      const { path: at, told } = await p.do("fetch", { file: [...is.scenes, ...is.files].find((f) => f.name === name).id });
      assert.deepEqual([path.basename(at).normalize(), fs.readFileSync(at).equals(bytes), told.length, told.at(-1)], [name, true, Math.max(1, Math.ceil(bytes.length / PIECE)), bytes.length], name);
    }
  });

  test(`the phone is out of reach in the middle of a film: it goes on from there, however long that takes: ${way}`, { skip }, async (t) => {
    const { wire: w, p, s } = await World.start(t, { cloud: way !== "at home" }), walk = walking(1_200_000);
    s.write(...sent(10, "s1", [files()("walk.mp4", walk)]), turn(12));
    const [{ id }] = (await shown(p, "walk.mp4")).shown.scenes, before = w.sent, coming = p.do("fetch", { file: id });
    let isHere = false;
    coming.then(() => { isHere = true; }, () => {});
    while (w.sent - before < 2500) await sleep(1);
    w.cut();
    await until(async () => (await p.computer()).state !== "live", "the phone to notice");
    await sleep(3000);
    assert.equal(isHere, false);
    await w.mend();
    const { path: at, told } = await coming;
    assert.ok(fs.readFileSync(at).equals(walk));
    assert.deepEqual(told, Array.from({ length: Math.ceil(walk.length / PIECE) }, (_, i) => Math.min(walk.length, (i + 1) * PIECE)), "every piece once");
  });
}

test("pictures that Claude looked at belong to their steps, and those pasted at the computer to their message", { skip }, async (t) => {
  const { p, s } = await World.start(t), [one, two, three] = [1, 2, 3].map((i) => png(300 * i, 200, { at: () => [80 * i, 0, 0] }));
  const look = (n, bytes) => [use(n, `m${n}`, `t${n}`, "Read", { file_path: `shots/${n}.png` }), looked(n + 1, `t${n}`, bytes)];
  s.write(pasted(10, "", one), pasted(11, "Like this", one, two), ...look(12, two), ...look(14, three), say(16, "m16", "Both are fine."), turn(17));
  const { items } = await p.sees((x) => x.latest === "Both are fine." && x), users = items.filter((i) => i.kind === "user").slice(1), { calls } = items.find((i) => i.calls);
  assert.deepEqual(users.map((u) => [u.text, u.pictures.length]), [["", 1], ["Like this", 2]]);
  assert.deepEqual(calls.map((c) => c.pictures.length), [1, 1]);
  assert.deepEqual([await whole(p, users[0].pictures[0]), await whole(p, calls[1].pictures[0])], [one, three]);
  assert.deepEqual((await p.do("look", { picture: calls[1].pictures[0] })).shown, [900, 200]); // as small as it is, it comes as it is
});

test("what nobody has tapped comes through Cloud only if it is small", { skip }, async (t) => {
  const { p, s } = await World.start(t, { cloud: true }), put = files(), moving = like("image/gif", 1_800_000); // one that moves comes as it is
  moving.writeUInt16LE(600, 6);
  moving.writeUInt16LE(400, 8);
  s.write(...sent(10, "s1", [put("moving.gif", moving)]), turn(12));
  const [{ id }] = (await shown(p, "moving.gif")).shown.scenes, began = Date.now();
  await assert.rejects(p.do("look", { picture: id, middle: true, unasked: true }), { code: "large" });
  assert.ok(Date.now() - began < 2000);
  assert.deepEqual(await whole(p, id), moving); // a tap asks for it
});

// ---- a computer that was made up

const record = (more) => ({ id: "x1", ts: "2026-01-01T00:00:00Z", kind: "shown", ...more });
const asks = (c) => c.pieces.map((b) => b.n);
// It has one file of so many pieces. tricks(b, res, how often this piece has been asked for): its answer instead, or nothing.
async function holder(t, pieces, tricks = () => {}, file = {}) {
  const data = crypto.randomBytes(PIECE * pieces - 100), p = new Phone(), had = {}, asked = [];
  const c = await taken(p, t, {
    records: [record({ files: [{ id: "f1", name: "log.bin", type: "application/octet-stream", size: data.length, ...file }] })],
    on: (url, b, res) => {
      if (!url.endsWith("/picture")) return;
      asked.push(b);
      had[b.n] = (had[b.n] || 0) + 1;
      return tricks(b, res, had[b.n]) || (res.destroyed ? undefined : { body: { id: b.id, type: "application/octet-stream", n: b.n, of: pieces, data: data.subarray(b.n * PIECE, (b.n + 1) * PIECE).toString("base64url") } });
    },
  });
  return Object.assign(c, { p, data, pieces: asked, fetch: (more) => p.do("fetch", { file: "f1", ...more }) });
}

test("the way breaks off in the middle of a file: it goes on from there", { skip }, async (t) => {
  const c = await holder(t, 5, (b, res, n) => { if (b.n === 2 && n < 3) res.destroy(); });
  const { path: at, told } = await c.fetch();
  assert.ok(fs.readFileSync(at).equals(c.data));
  assert.deepEqual([asks(c), told], [[0, 1, 2, 2, 2, 3, 4], [1, 2, 3, 4, 5].map((n) => Math.min(c.data.length, n * PIECE))]);
});

test("somebody has had enough: nothing more is asked for", { skip }, async (t) => {
  const c = await holder(t, 40, () => { const until = Date.now() + 40; while (Date.now() < until); });
  await assert.rejects(c.fetch({ stop: 300 }));
  const n = c.pieces.length;
  await sleep(500);
  assert.ok(n > 1 && n < 20 && c.pieces.length === n, `${n}, then ${c.pieces.length}`);
});

test("the computer refuses: its sentence is what one reads, and nothing asks again by itself", { skip }, async (t) => {
  const enough = "Today's share for whole files through Cloud is used up. At home it works, and tomorrow here as well.";
  const c = await holder(t, 5, (b) => (b.n === 3 ? { status: 429, body: { error: enough, code: "enough" } } : null));
  await assert.rejects(c.fetch(), { code: "enough", message: enough });
  await sleep(900);
  assert.deepEqual(asks(c), [0, 1, 2, 3]);
  const gone = await holder(t, 5, () => ({ status: 404, body: { error: "This isn't on your computer any more.", code: "gone" } }));
  await assert.rejects(gone.fetch(), { code: "gone", message: "This isn't on your computer any more." });
  assert.deepEqual(asks(gone), [0]);
});

test("a computer that answers anything it likes: as much as was said, and nothing without an end", { skip }, async (t) => {
  const body = (b, more) => ({ body: { id: b.id, n: b.n, of: 5, data: crypto.randomBytes(PIECE).toString("base64url"), ...more } });
  for (const [what, tricks] of Object.entries({ "more than its size": (b) => body(b), "pieces with nothing in them": (b) => body(b, { data: "" }), "no end of pieces": (b) => body(b, { of: 1e9 }), "fewer pieces than there have been": (b) => body(b, { of: b.n }), "no piece at all": () => ({ body: { id: "f1", type: "x/y", size: 5 } }), "less than its size": (b) => body(b, { of: 1 }) })) {
    const c = await holder(t, 5, tricks);
    await assert.rejects(c.fetch(), { message: "Something in it didn't arrive as it was sent. Try again." }, what);
    assert.ok(c.pieces.length <= 6, `${what}: ${c.pieces.length}`);
  }
});

test("a computer as it was before all this, and one that is ahead of this app", { skip }, async (t) => {
  const small = png(120, 80), large = png(500, 300, { at: speckled }), asked = [], p = new Phone();
  await taken(p, t, {
    records: [record({ id: "u1", kind: "user", text: "Look", pictures: [{ id: "p1", type: "image/png" }] }), record({ id: "n1", kind: "later", text: "Something that this app doesn't know" }), record({ id: "e1", files: [] }), record({ id: "a1", kind: "assistant", text: "I see." })],
    on: (url, b) => {
      if (!url.endsWith("/picture")) return;
      asked.push(b);
      const of = Math.ceil(large.length / PIECE);
      return { body: b.n === undefined ? { id: b.id, type: "image/jpeg", data: small.toString("base64url") } : { id: b.id, type: "image/png", n: b.n, of, data: large.subarray(b.n * PIECE, (b.n + 1) * PIECE).toString("base64url") } };
    },
  });
  const { items, latest } = await p.screen();
  assert.deepEqual([items.filter((i) => i.text || i.shown?.files.length).map((i) => i.id), latest], [["u1", "a1"], "I see."]);
  assert.deepEqual((await p.do("look", { picture: "p1" })).shown, [120, 80]);
  assert.deepEqual(await whole(p, "p1"), large);
  assert.ok(asked.length > 2 && asked.every((b) => !("as" in b)));
});
