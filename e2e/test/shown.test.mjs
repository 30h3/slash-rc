// What the tool shows, in the real app: pictures, films, files and pages in the conversation, and on the whole screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FILMS, png } from "../../test/support/pictures.mjs";
import { sleep, tempDir } from "../../test/support/daemon.mjs";
import { looked, pasted, published, result, say, sent, turn, use, user } from "../../test/support/transcripts.mjs";
import { CLOUD, ENGINE, card, drawn, live, suite, until, wire } from "../support.mjs";

const t = suite(test);
const RED = [220, 30, 30], BLUE = [30, 30, 220];
const halves = (w, h) => png(w, h, { at: (x) => (x < w / 2 ? RED : BLUE) });
const mac = fs.existsSync("/usr/bin/sips");
const PLAYS = ENGINE === "webkit" ? "mp4" : "webm"; // what this engine plays

const dir = tempDir("rc-shown-");
const put = (name, bytes) => { const file = path.join(dir, name); fs.writeFileSync(file, bytes); return { path: file, size: fs.statSync(file).size }; };
let n = 100;
// It sends these files, one call for all of them. Resolves once the phone has them.
async function sends(files, more = {}) {
  const id = `toolu_${n += 2}`;
  t.s.write(...sent(n, id, files, more));
  return shown(id);
}
async function shown(id) {
  const one = t.p.locator(`.msg.shown[data-id="${id}"]`);
  await one.waitFor({ state: "attached" });
  return one;
}
const named = (loc, role, name) => loc.getByRole(role, { name, exact: true }).count(); // what somebody hears who can't see it
const box = (loc) => loc.evaluate((x) => { const r = x.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
const come = (tile, wide) => until(() => tile.locator("img").evaluateAll((all, wide) => !!all[0]?.naturalWidth && (!wide || all[0].naturalWidth === wide), wide), "the picture");
const large = () => t.p.locator("#large[open]");
const closed = () => until(async () => !(await large().count()), "it to close");
const close = async () => { await t.p.keyboard.press("Escape"); await closed(); };
// What the phone has asked for since then. Through a relay nobody can tell.
function asked() {
  let many = 0;
  t.p.on("request", (r) => { if (/\/picture$/.test(r.url())) many++; });
  return () => many;
}

test("a picture that is sent takes the place of its step: as large as there is room for, with its caption, and nothing moves when it comes in", async () => {
  let w;
  await t.shared(undefined, { serviceWorkers: "block", before: async (p) => { w = await wire(p); w.which = /\/picture$/; } });
  const { p, s } = t, tall = put("home.png", halves(780, 1688)), [call, done] = sent(20, "toolu_1", [tall], { caption: "Home,\nat 390 px" });
  s.write(say(19, "m19", "Here it is:"), call);
  await p.locator(".calls > summary").focus();
  if (!CLOUD) w.hold();
  s.write(done);
  const one = await shown("toolu_1"), tile = one.locator(".pic");
  assert.deepEqual([await p.locator(".calls, .step").count(), await p.evaluate(() => document.activeElement.id), await one.locator(".caption").evaluate((x) => x.innerText)], [0, "thread", "Home,\nat 390 px"]);
  // 60 % of 844 pixels, and as wide as its shape makes it. The page is as high as the screen.
  const before = await box(tile);
  assert.ok(Math.abs(before[1] - 506) <= 1 && Math.abs(before[0] - 234) <= 1, `${before}`);
  assert.equal(await tile.getAttribute("aria-label"), "home.png, Picture");
  await until(async () => /^Claude shows home\.png, Home,\sat 390 px$/.test(await p.locator("#live").textContent()), "somebody who listens to hear of it");
  if (!CLOUD) w.release();
  await come(tile, 780);
  assert.deepEqual(await box(tile), before);
  // One that is small stays small, and a wide one is as wide as the column.
  const small = await sends([put("icon.png", png(64, 64))]), wide = await sends([put("wide.png", png(2400, 300))]), room = await p.locator("#thread").evaluate((x) => x.clientWidth - 32);
  await come(small.locator(".pic"));
  await come(wide.locator(".pic"));
  assert.deepEqual([await box(small.locator(".pic")), (await box(wide.locator(".pic")))[0]], [[64, 64], room]);
  assert.deepEqual(await wide.locator(".caption").count(), 0);
});

test("several stand side by side, cut off on the right and at the bottom; what can't be had says why", async () => {
  await t.shared();
  const { p } = t, all = Array.from({ length: 4 }, (_, i) => put(`${i}.png`, halves(400 + i, 900))), room = await p.locator("#thread").evaluate((x) => x.clientWidth - 32);
  for (const [many, across] of [[2, 2], [3, 3], [4, 2]]) {
    const one = await sends(all.slice(0, many)), tiles = one.locator(".pic");
    await until(async () => (await tiles.locator("img").count()) === many, "all of them");
    const [w, h] = await box(tiles.first());
    assert.ok(w === h && Math.abs(w - (room - (across - 1) * 8) / across) <= 1, `${many}: ${w} by ${h}`);
    assert.deepEqual([await tiles.last().getAttribute("aria-label"), await tiles.first().locator("img").evaluate((x) => parseFloat(getComputedStyle(x).objectPosition))], [`${many - 1}.png, Picture ${many} of ${many}`, 0]);
  }
  const lost = await sends([{ path: path.join(dir, "none.zip"), size: 48e6 }, ...Array.from({ length: 21 }, () => put("a.txt", "x"))]);
  assert.deepEqual([await lost.locator(".item.lost").innerText(), await lost.locator("button.item").count(), await lost.locator("p").innerText()], ["none.zip\nZIP · 48 MB. It isn't on your computer any more, or was changed since.", 19, "2 more are on your computer."]);
});

test("what steps looked at is one quiet row under their line: the newest end shows until somebody moves it, and an opened step shows it large", async () => {
  const look = (i, bytes = halves(300 + i, 200)) => [use(i, `m${i}`, `toolu_l${i}`, "Read", { file_path: `/work/atlas/${i}.png` }), looked(i, `toolu_l${i}`, bytes)];
  await t.shared([user(1, "Look at them"), ...look(2)]);
  const { p, s } = t, row = p.locator(".pics.looked"), end = () => row.evaluate((x) => x.scrollWidth - x.clientWidth - x.scrollLeft);
  await come(row.locator(".pic"));
  assert.deepEqual([(await box(row.locator(".pic")))[1], await row.locator(".pic").getAttribute("aria-label")], [64, "Picture"]);
  // By itself, that step shows it large, and then there is no small one.
  await p.locator(".solo > summary").click();
  await come(p.locator(".solo .pics.shown .pic"));
  assert.deepEqual([await row.isVisible(), await p.locator(".solo pre").count(), (await box(p.locator(".solo .pic")))[1]], [false, 0, 200]);
  await p.locator(".solo > summary").click();
  await row.locator(".pic").evaluate((x) => { x.mine = true; });
  for (let i = 3; i < 12; i++) s.write(...look(i));
  await until(async () => (await row.locator(".pic").count()) === 10, "all of them");
  await drawn(p);
  assert.deepEqual([await row.locator(".pic").first().evaluate((x) => x.mine), await row.locator(".pic").last().getAttribute("aria-label")], [true, "Picture 10 of 10"], "those that were there are the same ones");
  assert.ok((await end()) < 2, `${await end()} pixels from its end`);
  await row.evaluate((x) => { x.scrollLeft = 40; });
  await drawn(p);
  s.write(...look(12));
  await until(async () => (await row.locator(".pic").count()) === 11, "one more");
  await drawn(p);
  assert.equal(await row.evaluate((x) => x.scrollLeft), 40);
  s.write(say(13, "m13", "Done."), ...look(14));
  await until(async () => (await row.count()) === 2, "a row for the next ones");
  await p.locator(".calls > summary").first().click();
  assert.equal(await row.first().isVisible(), true, "it stays when the steps are open");
  // A tap shows it on the whole screen, among those of its row.
  await row.first().locator(".pic").nth(1).focus();
  await p.keyboard.press("Enter");
  await until(() => large().evaluate((x) => x.dataset.at === "1" && x.querySelectorAll("img")[1].naturalWidth === 303), "the second one");
  assert.equal(await p.locator("#large-says").innerText(), "2 of 11");
  await close();
  assert.equal(await row.first().locator(".pic").nth(1).evaluate((x) => x === document.activeElement), true, "whoever uses a keyboard goes on from there");
});

test("pasted at the computer: it looks like one from a phone", async () => {
  await t.shared([user(1, "Hello"), pasted(2, "[Image #1] What is this?", halves(300, 200)), pasted(3, "", png(50, 50), png(60, 60))]);
  const { p } = t, said = p.locator(".msg.user");
  await until(async () => (await said.locator(".pic img").count()) === 3, "all of them");
  assert.deepEqual([await box(said.nth(1).locator(".pic")), (await said.nth(1).innerText()).split("\n")[0], await said.nth(2).locator(".pic").count()], [[240, 160], "What is this?", 2]);
});

test("a film says how large it is and comes after a tap, plays on the whole screen, and needn't come twice", async () => {
  await t.shared();
  const { p } = t, many = asked(), one = await sends([put(`clip.${PLAYS}`, FILMS[PLAYS])]), tile = one.locator(".film"), size = `${FILMS[PLAYS].length} bytes`;
  assert.deepEqual([await tile.locator(".called").innerText(), await tile.locator(".about").innerText(), await named(one, "button", `clip.${PLAYS} Film · ${size} play`)], [`clip.${PLAYS}`, `Film · ${size}`, 1]);
  const stills = mac && PLAYS === "mp4" && (await tile.locator("img").waitFor({ timeout: 4000 }).then(() => true, () => false)) ? 1 : 0; // none where nobody is logged in
  if (!CLOUD) assert.equal(many(), stills);
  const playing = () => until(() => p.locator("#large video").evaluate((v) => v.videoWidth === 64 && v.src.startsWith("blob:")), "the film");
  await tile.click();
  await playing();
  assert.deepEqual([await p.locator("#large-h").innerText(), await p.locator("#large-foot").isVisible()], [`clip.${PLAYS}`, false]);
  await close();
  assert.match(await tile.locator(".about").innerText(), /· loaded$/);
  await tile.click();
  await playing();
  if (!CLOUD) assert.equal(many(), stills + 1);
  await close();
  // One that this browser can't play can still be kept.
  const other = await sends([put("broken.mp4", Buffer.concat([FILMS.mp4.subarray(0, 40), Buffer.alloc(400)]))]);
  await other.locator(".film").click();
  await p.waitForSelector("#large-says.bad");
  const [file] = await Promise.all([p.waitForEvent("download"), p.click("#large-save")]);
  assert.equal(file.suggestedFilename(), "broken.mp4");
  await close();
});

test("several films are squares that say their size, and more only when something went wrong", async () => {
  await t.shared();
  const { p } = t, one = await sends([put("a.webm", FILMS.webm), put("b.webm", Buffer.concat([FILMS.webm, Buffer.alloc(100_000)])), put("c.png", png(300, 300))], { caption: "Before and after" }), film = one.locator(".film");
  assert.deepEqual([await film.locator(".about").allInnerTexts(), await film.locator(".called").count(), await named(one, "button", "b.webm 101 kB play"), await named(one, "button", "c.png, Picture 3 of 3")], [["616 bytes", "101 kB"], 0, 1, 1]);
  const [w, h] = await box(film.first()), b = film.nth(1), copy = path.join(t.w.daemon.dir, "shown", t.s.sid, await b.getAttribute("data-pic"));
  assert.equal(w, h);
  // The computer can't read it right now.
  fs.chmodSync(copy, 0);
  await b.click();
  await b.locator(".called").waitFor();
  assert.match(await b.locator(".about").innerText(), /^.{20,}\.$/);
  assert.ok((await box(b))[0] > 300, "there is room for a sentence");
  assert.equal(await large().count(), 0);
  fs.chmodSync(copy, 0o600);
  await b.click();
  await large().waitFor();
  await close();
  assert.deepEqual([await b.locator(".about").innerText(), (await box(b))[0]], ["101 kB", w]);
  // It has gone for good: then it is no film any more, but a row that says so.
  fs.rmSync(path.join(dir, "a.webm"));
  fs.rmSync(path.join(path.dirname(copy), await film.first().getAttribute("data-pic")));
  await film.first().click();
  await one.locator(".item.lost").waitFor();
  assert.deepEqual([await one.locator(".item.lost").innerText(), await film.count()], ["a.webm\nFilm · 616 bytes. It isn't on your computer any more, or was changed since.", 1]);
});

test("a file with words in it opens in the app; whatever could be run is only ever saved, and never by its own type", async () => {
  const types = (page) => page.addInitScript(() => { window.types = []; const make = URL.createObjectURL; URL.createObjectURL = (b) => { window.types.push(b.type); return make.call(URL, b); }; });
  await t.shared(undefined, { before: types });
  const { p } = t, markup = '<h1 id="mine">Hello</h1><script>window.ran = true</script>', files = { "notes.md": `# Notes\n\n- one\n- **two**\n\n${markup}`, "run.py": `print("hi")\n\x1b[31mred\x1b[0m`, "page.html": markup, "pic.svg": `<svg xmlns="http://www.w3.org/2000/svg"><script>window.ran = true</script></svg>`, Makefile: "all:\n\ttrue\n", "empty.txt": "", "data.bin": Buffer.from([1, 2, 0, 255]), "long.log": "x".repeat(1_100_000) };
  const one = await sends(Object.entries(files).map(([name, bytes]) => put(name, bytes)), { caption: "All of it" }), row = (name) => one.locator(`.item:has-text("${name}")`);
  assert.deepEqual(await one.locator(".item .sr").allTextContents(), ["open", "open", "save", "save", "save", "open", "save", "save"]);
  const opened = async (name) => {
    await row(name).click();
    await large().waitFor();
    const says = await p.locator(".large-text").innerText();
    assert.equal(await p.locator("#large-h").innerText(), name);
    assert.equal(await p.locator(".large-text").evaluate((x) => x === document.activeElement || x.tabIndex === 0), true, "it can be scrolled with a keyboard");
    return says;
  };
  assert.match(await opened("notes.md"), /^Notes\n+one\ntwo\n+<h1/);
  assert.deepEqual([await p.locator(".large-text li").count(), await p.locator("#mine").count()], [2, 0]);
  await close();
  assert.equal((await opened("run.py")).trim(), 'print("hi")\nred');
  await close();
  assert.match(await opened("Makefile"), /^all:\s+true/, "its name says nothing, but what is in it does");
  await close();
  assert.equal(await opened("empty.txt"), "There is nothing in it.");
  await close();
  for (const name of ["page.html", "pic.svg", "data.bin", "long.log"]) {
    const [file] = await Promise.all([p.waitForEvent("download"), row(name).click()]);
    assert.equal(file.suggestedFilename(), name);
    assert.deepEqual(crypto.createHash("sha256").update(fs.readFileSync(await file.path())).digest("hex"), crypto.createHash("sha256").update(files[name]).digest("hex"), name);
    assert.equal(await large().count(), 0);
  }
  const made = await p.evaluate(() => window.types);
  assert.deepEqual([[...new Set(made)], await p.evaluate(() => window.ran)], [["application/octet-stream"], undefined]);
});

test("a file on its way says how far it is, stops at a tap, goes on from there at the next, and comes through a break by itself", async () => {
  let w;
  await t.shared(undefined, { serviceWorkers: "block", before: async (p) => { w = await wire(p); w.which = /\/picture$/; } });
  const { p } = t, many = asked(), bytes = Buffer.from(Array.from({ length: 9000 }, (_, i) => `${i} ${"word ".repeat(12)}\n`).join("")), one = await sends([put("long.txt", bytes)]), row = one.locator(".item"), pieces = Math.ceil(bytes.length / 65536);
  assert.ok(bytes.length < 1e6 && pieces > 8);
  w.hold();
  await row.click();
  await until(() => w.held, "it to begin");
  assert.equal(await named(one, "button", `long.txt 0 bytes of ${Math.round(bytes.length / 1000)} kB stop`), 1);
  await row.click();
  await until(async () => (await row.getAttribute("data-coming")) === null, "it to stop");
  w.release();
  await sleep(300);
  assert.equal(await large().count(), 0);
  if (!CLOUD) assert.equal(many(), 1, "nothing more was asked for");
  // It goes on, and the connection is lost under way: whoever waits for it needn't do anything.
  await row.click();
  await until(async () => /^\d+ of/.test(await row.locator(".about").innerText()) && Number(await row.evaluate((x) => parseFloat(x.style.getPropertyValue("--done")))) > 5, "some of it").catch(() => {}); // it may be here already
  await large().waitFor({ timeout: 20e3 });
  assert.equal((await p.locator(".large-text pre").textContent()).length, bytes.length);
  if (!CLOUD) assert.equal(many(), pieces, "no piece came twice");
  await close();
  const next = await sends([put("next.txt", bytes)]), other = next.locator(".item");
  w.lose = "answer";
  await other.click();
  await until(() => w.lost, "an answer to be lost");
  await large().waitFor({ timeout: 20e3 });
  assert.equal(await p.locator("#large-h").innerText(), "next.txt");
  await close();
  // Somebody does something else meanwhile: it doesn't open over that.
  const third = await sends([put("third.txt", bytes)]);
  w.hold();
  await third.locator(".item").click();
  await until(() => w.held > 1, "it to begin");
  await p.fill("#input", "");
  await p.focus("#input");
  await p.keyboard.type("Meanwhile");
  w.release();
  await until(async () => /loaded$/.test(await third.locator(".about").innerText()), "it to be here", 20e3);
  assert.deepEqual([await large().count(), await p.inputValue("#input")], [0, "Meanwhile"]);
  await third.locator(".item").click();
  await large().waitFor();
  await close();
  // Or Claude asks for something, and nobody has seen that yet.
  const fourth = await sends([put("fourth.txt", bytes)]), before = w.held;
  w.hold();
  await fourth.locator(".item").click();
  await until(() => w.held > before, "it to begin");
  const no = t.s.ask("Bash", { command: "git push" });
  const ask = await card(p);
  w.release();
  await until(async () => /loaded$/.test(await fourth.locator(".about").innerText()), "it to be here, too", 20e3);
  assert.equal(await large().count(), 0);
  await ask.getByRole("button", { name: "Deny", exact: true }).click();
  assert.equal((await no.answer).decision.behavior, "deny");
});

test("a page is a row that leads out of the app, and says where to unless that is claude.ai", async () => {
  await t.shared([user(1, "Publish it"), ...published(2, "toolu_a", { url: "https://claude.ai/artifact/x", title: "Launch <b>page</b>", version: 2, updated: true, path: "/work/atlas/page.html" })]);
  const { p } = t, link = p.locator("a.item");
  assert.deepEqual([await link.innerText(), await link.getAttribute("href"), await link.getAttribute("target"), await link.getAttribute("rel")], ["Launch <b>page</b>\nArtifact, updated", "https://claude.ai/artifact/x", "_blank", "noopener noreferrer"]);
  assert.equal(await p.locator(".step").count(), 0);
});

// ---- on the whole screen

// Fingers on a picture: each step says where they are, from the middle of the page. The browser's own gestures can't be played here.
const fingers = (at, ...steps) => t.p.evaluate(async ([at, steps, type]) => {
  const n = document.querySelectorAll("#large .page")[at], r = n.getBoundingClientRect(), down = new Set();
  const fire = (how, id, [x, y]) => n.dispatchEvent(new PointerEvent(how, { pointerId: id + 1, pointerType: type, clientX: r.left + r.width / 2 + x, clientY: r.top + r.height / 2 + y, bubbles: true, cancelable: true }));
  let last = [];
  for (const now of steps) {
    for (const [id, to] of now.entries()) { fire(down.has(id) ? "pointermove" : "pointerdown", id, to); down.add(id); }
    for (const id of [...down]) if (id >= now.length) { fire("pointerup", id, last[id]); down.delete(id); }
    last = now;
    await new Promise((r) => { setTimeout(r, 20); });
  }
}, [at, steps, "touch"]);
const seen = (at) => t.p.evaluate((at) => {
  const page = document.querySelectorAll("#large .page")[at], r = page.getBoundingClientRect(), i = page.querySelector("img").getBoundingClientRect();
  return { w: Math.round(i.width), h: Math.round(i.height), x: Math.round(i.left + i.width / 2 - r.left - r.width / 2), y: Math.round(i.top + i.height / 2 - r.top - r.height / 2) };
}, at);
const still = async (at) => { let was = ""; await until(async () => { const now = JSON.stringify(await seen(at)); if (now === was) return true; was = now; await sleep(40); return false; }, "it to stand still"); return seen(at); };

test("large: the next one, nearer until its own pixels are twice the screen's, moved, and pulled down to close", async () => {
  await t.shared();
  const { p } = t, one = await sends([put("a.png", halves(780, 1200)), put("b.png", halves(600, 300)), put("c.png", png(40, 40))]), says = p.locator("#large-says");
  await until(async () => (await one.locator(".pic img").count()) === 3, "all of them");
  await one.locator(".pic").first().click();
  const whole = (at, wide) => until(() => large().evaluate((x, [at, wide]) => x.dataset.at === String(at) && x.querySelectorAll("img")[at].naturalWidth === wide, [at, wide]), `picture ${at + 1}`);
  await whole(0, 780);
  assert.deepEqual([await says.innerText(), await p.locator("#large-h").innerText(), await p.locator("#large-prev").getAttribute("aria-disabled"), await p.locator("#large-next").getAttribute("aria-disabled")], ["1 of 3", "a.png", "true", "false"]);
  await p.click("#large-next");
  await whole(1, 600);
  await p.keyboard.press("ArrowRight");
  await whole(2, 40);
  assert.deepEqual([(await seen(2)).w, await says.innerText(), await p.locator("#large-h").innerText()], [40, "3 of 3", "c.png"], "a small one isn't blown up");
  await p.keyboard.press("ArrowRight");
  assert.equal(await says.innerText(), "3 of 3");
  // What a swipe does.
  await p.evaluate(() => { const n = document.querySelector("#large .pages"); n.scrollLeft = 0; });
  await whole(0, 780);
  assert.equal(await says.innerText(), "1 of 3");

  // Two taps: nearer, with what was there still in its place. Two more: all of it.
  const all = await still(0), page = await p.locator("#large .page").first().evaluate((n) => [n.clientWidth, n.clientHeight]), at = [60, -80];
  assert.ok(all.w === page[0] || all.h === page[1], JSON.stringify([all, page]));
  const taps = async (n) => { for (let i = 0; i < n; i++) await fingers(0, [at], []); };
  await taps(1);
  await sleep(500);
  assert.deepEqual(await seen(0), all, "one does nothing");
  await taps(2);
  const near = await still(0), by = near.w / all.w;
  assert.ok(by > 2 && by <= 2.51, `${by}`);
  assert.ok(Math.abs(at[0] - near.x - (at[0] - all.x) * by) < 3 && Math.abs(at[1] - near.y - (at[1] - all.y) * by) < 3, JSON.stringify([all, near]));
  assert.equal(await p.locator("#large .page.near").count(), 1);
  // A finger moves it, but not past its edges.
  await fingers(0, [[0, 0]], [[30, 0]], [[3000, 0]], []);
  const moved = await still(0);
  assert.equal(moved.x, Math.round((moved.w - page[0]) / 2));
  await sleep(700);
  await taps(2);
  assert.deepEqual(await still(0), all);
  // Two fingers: as large as they like, but no larger than two pixels of the screen for each of its own.
  await fingers(0, [[-20, 0]], [[-20, 0], [20, 0]], [[-30, 0], [30, 0]], []);
  assert.ok(Math.abs((await still(0)).w / all.w - 1.5) < 0.03);
  await fingers(0, [[-20, 0]], [[-20, 0], [20, 0]], [[-900, 0], [900, 0]], []);
  assert.equal((await still(0)).w, Math.round(Math.max(all.w * 2, 780 * 2)));
  await fingers(0, [[-150, 0]], [[-150, 0], [150, 0]], [[-1, 0], [1, 0]], []);
  assert.deepEqual(await still(0), all, "nor smaller than the screen");
  // A short pull goes back, a long one closes it.
  await sleep(700);
  await fingers(0, [[0, 0]], [[0, 20]], [[0, 25]], [[0, 25]], [[0, 25]], [[0, 25]], []);
  assert.deepEqual([await still(0), await large().count()], [all, 1]);
  await fingers(0, [[0, 0]], [[2, 20]], [[4, 150]], []);
  await closed();
  await sleep(100);
  await p.goBack();
  await p.waitForSelector("#v-list:not([hidden])");
});

test("large, with a mouse: a click brings it nearer, and it can be kept", async () => {
  await t.shared();
  const { p } = t, bytes = halves(1600, 1200), one = await sends([put("wide.png", bytes)]);
  await come(one.locator(".pic"));
  await one.locator(".pic").click();
  await until(() => p.locator("#large img").evaluate((x) => x.naturalWidth === 1600), "the whole one");
  assert.deepEqual([await p.locator("#large-next").isVisible(), await p.locator("#large-says").innerText()], [false, ""]);
  const all = await still(0);
  await p.mouse.click(200, 400);
  await until(async () => (await seen(0)).w > all.w * 2, "it to come nearer");
  await sleep(400);
  await p.mouse.click(200, 400);
  assert.deepEqual(await still(0), all);
  await p.keyboard.press("+");
  await until(async () => (await seen(0)).w > all.w, "a key to do that, too");
  const near = await still(0), to = Math.max(near.x - 80, -Math.round((near.w - (await p.locator("#large .page").evaluate((n) => n.clientWidth))) / 2));
  assert.ok(to < near.x);
  await p.keyboard.press("ArrowRight");
  await until(async () => Math.abs((await seen(0)).x - to) <= 1, "and others to move it");
  const [file] = await Promise.all([p.waitForEvent("download"), p.click("#large-save")]);
  assert.deepEqual([file.suggestedFilename(), fs.readFileSync(await file.path()).length], ["wide.png", bytes.length]);
  await close();
});

// A GIF whose bytes nobody can pack: every pixel is a code of nine bits.
function gif(width, height) {
  const out = [Buffer.from("GIF89a"), Buffer.from([width & 255, width >> 8, height & 255, height >> 8, 0xf7, 0, 0]), crypto.randomBytes(768), Buffer.from([0x2c, 0, 0, 0, 0, width & 255, width >> 8, height & 255, height >> 8, 0, 8])];
  const bytes = [];
  let held = 0, many = 0;
  const code = (c) => { held |= c << many; many += 9; while (many >= 8) { bytes.push(held & 255); held >>= 8; many -= 8; } };
  for (let i = 0; i < width * height; i++) { if (i % 250 === 0) code(256); code(Math.floor(Math.random() * 256)); } // it begins anew before a code would get longer
  code(257);
  if (many) bytes.push(held & 255);
  for (let i = 0; i < bytes.length; i += 255) { const part = bytes.slice(i, i + 255); out.push(Buffer.from([part.length, ...part])); }
  return Buffer.concat([...out, Buffer.from([0, 0x3b])]);
}

test("a picture that is large and can't be made smaller comes by itself at home; through Cloud a small one does, with the size, and a tap gets the other", { skip: !mac && "without a small one there is only its size" }, async () => {
  await t.shared();
  const { p } = t, bytes = gif(1300, 1100), one = await sends([put("moving.gif", bytes)]), tile = one.locator(".pic");
  assert.ok(bytes.length > 1.5e6 && bytes.length < 2e6, `${bytes.length}`);
  await come(tile, CLOUD ? 480 : 1300);
  if (CLOUD) {
    await until(async () => (await tile.innerText()) === `${(bytes.length / 1e6).toFixed(1)} MB`, "its size");
    assert.equal(await tile.getAttribute("aria-label"), `moving.gif, Picture, ${(bytes.length / 1e6).toFixed(1)} MB`);
  }
  await tile.click();
  await until(() => p.locator("#large img").evaluate((x) => x.naturalWidth === 1300), "the whole one", 40e3);
  await close();
  assert.equal(await tile.innerText(), "");
});

test("after a restart of the computer's side everything is there again, and what the phone had stays on its screen", async () => {
  await t.shared();
  const { p, s } = t, tile = (await sends([put("again.png", halves(500, 400))], { caption: "Again" })).locator(".pic");
  s.write(use(400, "m4", "toolu_s", "Bash", { command: "ls" }), result(401, "toolu_s", "a"), turn(402, 1000));
  await come(tile, 500);
  await tile.evaluate((x) => { x.mine = true; });
  await t.w.daemon.kill();
  await t.w.daemon.up();
  await until(() => p.evaluate(() => document.getElementById("conn").dataset.state === "live"), "the phone to be back", 20e3);
  await drawn(p);
  assert.deepEqual([await tile.count(), await tile.evaluate((x) => x.mine), await p.locator(".msg.shown .caption").innerText()], [1, true, "Again"]);
  await p.reload();
  await live(p);
  await come(p.locator(".msg.shown .pic"), 500);
});
