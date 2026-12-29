// Pictures from the phone, in the real app: from a file on the phone to a file on the computer, and what somebody sees of one meanwhile.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { png } from "../../test/support/pictures.mjs";
import { fromInbox } from "../../test/support/transcripts.mjs";
import { sleep } from "../../test/support/daemon.mjs";
import { card, CLOUD, drawn, live, openSession, reconnect, suite, until, wire } from "../support.mjs";

const t = suite(test);
const { shared } = t;

const RED = [220, 30, 30], BLUE = [30, 30, 220];
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 24);
const noise = (n) => png(n, n, { at: () => [0, 0, 0].map(() => Math.floor(Math.random() * 256)) }); // 3 n² bytes, whatever is done with it
const asFile = (buffer, name = "picture.png", mimeType = "image/png") => ({ name, mimeType, buffer });

// A photo as a camera leaves it: lying on its side, with a note in the file that says so, and another one of where it was taken. Seen upright its upper
// half is red and its lower half blue.
async function photo(width, height) {
  const jpeg = Buffer.from(await t.p.evaluate(async ([width, height, red, blue]) => {
    const c = Object.assign(document.createElement("canvas"), { width, height }), g = c.getContext("2d");
    for (const [x, colour] of [[0, red], [width / 2, blue]]) { g.fillStyle = `rgb(${colour})`; g.fillRect(x, 0, width / 2, height); }
    const bytes = new Uint8Array(await (await new Promise((done) => { c.toBlob(done, "image/jpeg", 0.9); })).arrayBuffer());
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }, [width, height, RED, BLUE]), "base64");
  const place = Buffer.from("12 Secret Street\0"), tiff = Buffer.alloc(38), head = Buffer.alloc(10);
  tiff.write("MM\0*", "latin1");
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(2, 8);
  tiff.set([0x01, 0x0e, 0, 2, 0, 0, 0, place.length, 0, 0, 0, tiff.length], 10);
  tiff.set([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0], 22); // to be turned to the right
  head.write("\xff\xe1\0\0Exif\0\0", "latin1");
  head.writeUInt16BE(8 + tiff.length + place.length, 2);
  return asFile(Buffer.concat([jpeg.subarray(0, 2), head, tiff, place, jpeg.subarray(2)]), "IMG_0001.JPG", "image/jpeg");
}

const choose = (...files) => t.p.setInputFiles("#file", files);
const tiles = (n, p = t.p) => until(async () => (await p.locator("#along .pic img").count()) === n && (await p.locator("#along li").count()) === n, `${n} chosen pictures`);
const send = () => t.p.click("#send:not([disabled])");
const toast = async (words) => { const n = t.p.locator(".toast", { hasText: words }); await n.waitFor(); await n.click(); };
// What Claude gets: { words, files }.
const LINE = /\n?\[Picture from the user's phone\. [^\]]*: (\/[^\]]+)\]/g;
const parts = ({ text }) => ({ words: text.replace(/^\[phone \S+\]\[\w+\] /, "").replace(LINE, ""), files: [...text.matchAll(LINE)].map((m) => m[1]) });
// How large a picture is, and its colours at some places: [x, y], from 0 to 1.
const seen = (bytes, ...places) => t.p.evaluate(async ([data, places]) => {
  const img = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))])), c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }), g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  return { width: img.width, height: img.height, colours: places.map(([x, y]) => [...g.getImageData(Math.floor(x * img.width), Math.floor(y * img.height), 1, 1).data.slice(0, 3)]) };
}, [bytes.toString("base64"), places]);
// The same as a person's hand would do, with files that only this page has.
const hand = (how, files, text = "") => t.p.evaluate(([how, files, text]) => {
  const d = new DataTransfer(), paste = how === "paste";
  for (const { name, mimeType, data, size } of files) d.items.add(new File([size ? new Uint8Array(size) : Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type: mimeType }));
  if (text) d.setData("text/plain", text);
  const e = paste ? new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true }) : new DragEvent(how, { dataTransfer: d, bubbles: true, cancelable: true });
  document.getElementById(paste ? "input" : "bar").dispatchEvent(e);
  return e.defaultPrevented;
}, [how, files.map(({ buffer, ...f }) => ({ ...f, data: buffer?.toString("base64") })), text]);

test("a photo goes along with a message: upright, smaller, and without what the camera wrote beside it", async () => {
  await shared();
  const { p, s } = t, c = s.courier();
  await choose(await photo(2600, 1300));
  await tiles(1);
  assert.deepEqual(await p.locator("#along button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label"))), ["Look at the picture", "Take out the picture"]);
  await p.fill("#input", "What is this?");
  await send();
  await until(() => c.got.length, "the message");
  const { words, files } = parts(c.got[0]), bytes = fs.readFileSync(files[0]), { width, height, colours } = await seen(bytes, [0.5, 0.2], [0.5, 0.8]);
  assert.deepEqual([words, files.length, path.extname(files[0]), width, height], ["What is this?", 1, ".jpg", 1000, 2000]);
  assert.ok(near(colours[0], RED) && near(colours[1], BLUE), JSON.stringify(colours));
  assert.ok(!bytes.includes("Secret"));
  const small = fs.readFileSync(files[0].replace(/jpg$/, "small")), look = await seen(small, [0.5, 0.2]);
  assert.ok(small.length <= 40e3 && look.width === 240 && look.height === 480 && near(look.colours[0], RED), `${small.length} ${JSON.stringify(look)}`);
  assert.deepEqual([await p.locator("#along").isVisible(), await p.inputValue("#input"), await p.locator(".msg .pic img").count()], [false, "", 1]);

  // It becomes a part of the conversation, and stays the same size meanwhile.
  const tall = () => p.locator(".msg .pic").evaluate((n) => { const r = n.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }), before = await tall();
  s.write(fromInbox(10, c.got[0].text));
  await p.waitForSelector("text=from a phone");
  assert.deepEqual([before, await tall(), await p.locator(".msg .pics").count(), /Secret|\/pictures\//.test(await p.locator("#thread").innerText())], [[80, 160], before, 1, false]);

  // Large, and back: by the way back, with a key, and with the cross. None of them leaves a trace in the history, and a tap doesn't close it.
  const large = p.locator("#large[open]"), one = p.locator(".msg .pic"), closed = () => until(async () => !(await large.count()), "it to close");
  await one.click();
  await until(() => large.locator("img").evaluate((n) => n.naturalHeight === 2000), "the whole picture");
  await p.goBack();
  await closed();
  await one.click();
  await large.waitFor();
  await p.keyboard.press("Escape");
  await closed();
  await sleep(100);
  await one.click();
  await large.locator("img").click();
  await sleep(700); // it might have been the first of two
  assert.equal(await large.count(), 1);
  await p.click("#large-close");
  await closed();
  await sleep(100);
  await p.goBack();
  await p.waitForSelector("#v-list:not([hidden])");
  c.running = false;
});

test("a screenshot stays as sharp as it was, and is a message by itself", async () => {
  await shared();
  const { p, s } = t, c = s.courier();
  await s.event("prompt"); // while Claude works, too
  await choose(asFile(png(390, 844, { text: "Secret", at: (x, y) => (y < 422 ? RED : BLUE) })));
  await tiles(1);
  assert.equal(await p.locator("#send").getAttribute("aria-label"), "Send");
  await send();
  await until(() => c.got.length, "the message");
  const { words, files } = parts(c.got[0]), bytes = fs.readFileSync(files[0]);
  assert.deepEqual([words, path.extname(files[0]), bytes.includes("Secret")], ["", ".png", false]);
  assert.deepEqual(await seen(bytes, [0, 0], [1 - 1e-6, 0.49], [0, 0.51]), { width: 390, height: 844, colours: [RED, RED, BLUE] });
  c.running = false;
});

test("a picture can be pasted and dropped; words that come with a picture of them are pasted as words, and nothing else can be dropped", async () => {
  await shared();
  const { p } = t, one = asFile(png(40, 30));
  const frame = () => p.evaluate(() => {
    const root = getComputedStyle(document.documentElement), box = getComputedStyle(document.getElementById("compose"));
    const hex = (v) => `rgb(${root.getPropertyValue(v).trim().match(/\w\w/g).map((x) => parseInt(x, 16)).join(", ")})`;
    return [box.outlineWidth, ["--ink", "--focus"].find((v) => hex(v) === box.outlineColor)];
  });
  await p.focus("#input");
  assert.deepEqual(await frame(), ["2px", "--ink"], "the box somebody writes in doesn't look as if it needed them");
  assert.equal(await hand("paste", [one]), true);
  await tiles(1);
  assert.equal(await hand("paste", [one], "A cell of a table"), false);
  assert.equal(await hand("dragover", [one]), true);
  assert.equal(await p.locator("#compose[data-over]").count(), 1);
  assert.deepEqual(await frame(), ["3px", "--focus"], "that a picture can be dropped here shows also while somebody writes");
  assert.equal(await hand("drop", [one, one]), true);
  await tiles(3);
  assert.equal(await p.locator("#compose[data-over]").count(), 0);
  assert.equal(await hand("drop", [asFile(Buffer.from("a,b"), "a.csv", "text/csv")]), true, "the browser doesn't leave the app to open it");
  await toast("Only pictures can go along with a message.");
  await p.click("#back");
  await p.waitForSelector("#v-list:not([hidden])");
  assert.equal(await hand("drop", [one]), true, "nor in the list of sessions");
  await openSession(p, t.s.sid);
  await tiles(3);
});

test("a tap in the middle of a chosen picture shows it large, and one on its cross takes it out", async () => {
  await shared();
  const { p } = t, large = p.locator("#large[open]"), pic = (n) => p.locator("#along .pic").nth(n), out = (n) => p.locator("#along .out").nth(n);
  await choose(...Array.from({ length: 6 }, (_, n) => asFile(png(60 + n, 60, { at: () => RED })))); // more than there is room for beside each other
  await tiles(6);
  // x and y: from the middle of picture n, which has 72 px. The sign is 20 px from there each way.
  const tap = async (n, x, y) => {
    await pic(n).scrollIntoViewIfNeeded();
    const b = await pic(n).boundingBox();
    await p.touchscreen.tap(b.x + b.width / 2 + x, b.y + b.height / 2 + y);
  };
  for (const [n, x, y] of [[5, 0, 0], [5, 8, -8], [0, 0, 0], [0, 32, 8], [0, -8, -32]]) {
    await tap(n, x, y);
    await until(() => large.evaluate((box, [n, wide]) => box.dataset.at === String(n) && box.querySelectorAll("img")[n].naturalWidth === wide, [n, 60 + n]), `picture ${n + 1}, tapped at ${x}, ${y}`);
    await p.keyboard.press("Escape");
    await until(async () => !(await large.count()), "it to close");
    await tiles(6);
  }
  // Whoever uses a keyboard sees which cross it is, all around the sign, also at both ends of the row.
  const ring = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--focus").trim().match(/\w\w/g).map((v) => parseInt(v, 16)));
  for (const n of [0, 5]) {
    await out(n).focus();
    const b = await out(n).locator("svg").boundingBox(), at = 13.5 / 40;
    const { colours } = await seen(await p.screenshot({ clip: { x: b.x + b.width / 2 - 20, y: b.y + b.height / 2 - 20, width: 40, height: 40 } }), [0.5 - at, 0.5], [0.5 + at, 0.5], [0.5, 0.5 - at], [0.5, 0.5 + at]);
    assert.ok(colours.every((c) => near(c, ring)), `picture ${n + 1}: ${JSON.stringify(colours)}, not ${ring}`);
  }
  // The sign itself, and as far from the corner as 44 px allow.
  for (const [left, n, x, y] of [[5, 5, 20, -20], [4, 0, 2, -34], [3, 0, 34, -2]]) {
    await tap(n, x, y);
    await tiles(left);
  }
  assert.equal(await large.count(), 0);
});

test("too many, too big, or none at all: it says so, and the others stay", async () => {
  await shared();
  const { p } = t, some = Array.from({ length: 8 }, () => asFile(png(60, 60)));
  await choose(...some);
  await toast("No more than 6 pictures");
  await tiles(6);
  assert.ok(await p.locator("#picture").isDisabled());
  await p.locator("#along .out").nth(1).focus();
  assert.equal(await p.evaluate(() => document.activeElement.getAttribute("aria-label")), "Take out picture 2 of 6");
  await p.keyboard.press("Enter");
  await tiles(5);
  assert.equal(await p.evaluate(() => document.activeElement.getAttribute("aria-label")), "Take out picture 2 of 5", "the focus goes to the next one");
  await choose(asFile(Buffer.concat([png(60, 60).subarray(0, 40), Buffer.alloc(500)])));
  await toast("This browser can't read it.");
  await hand("drop", [{ name: "map.png", mimeType: "image/png", size: 100e6 + 1 }]);
  await toast("This picture is too big.");
  await tiles(5);
  for (let n = 5; n; n--) { await p.locator("#along .out").first().click(); await tiles(n - 1); }
  assert.deepEqual([await p.locator("#along").isVisible(), await p.locator("#send").isDisabled(), await p.locator("#picture").isEnabled()], [false, true, true]);
});

test("one on its way can be taken back, and one that broke off goes on where it was, once somebody wants that", async () => {
  let w;
  await shared(undefined, { serviceWorkers: "block", before: async (p) => { w = await wire(p); } });
  const { p, s } = t, c = s.courier();
  w.which = /\/picture$/;
  await choose(asFile(noise(360)), asFile(noise(360))); // four pieces each at home, and more through a relay
  await tiles(2);
  await p.fill("#input", "Compare these");
  w.hold();
  await send();
  await p.waitForSelector(".msg:has-text('Sending 1 of 2…')");
  await until(() => w.held, "a piece on its way");
  await p.click("text=Take it back");
  assert.deepEqual([await p.locator(".msg .pic").count(), await p.inputValue("#input")], [0, "Compare these"]);
  await tiles(2);
  w.release();
  await sleep(400);
  assert.equal(c.got.length, 0);

  let pieces = 0;
  w.which = { test: (url) => /\/picture$/.test(url) && ++pieces === 6 };
  w.lose = "request";
  await send();
  await p.waitForSelector(".msg:has-text(\"didn't reach your computer\")");
  await live(p);
  await sleep(300);
  assert.deepEqual([c.got.length, await p.locator(".msg .pic img").count()], [0, 2], "nothing goes by itself");
  await p.click("text=Send again");
  await until(() => c.got.length, "the message");
  const { words, files } = parts(c.got[0]);
  assert.deepEqual([words, files.length, files.map((f) => fs.statSync(f).size > 393216)], ["Compare these", 2, [true, true]]);
  if (!CLOUD) assert.equal(pieces, 11, "one is whole on the computer, and of the other one the first piece is");
  await sleep(200);
  assert.deepEqual([c.got.length, await p.locator(".msg .pics").count()], [1, 1]);
  c.running = false;
});

test("with a request open they go along with what to do instead, or with the answer to a question", async () => {
  let w;
  await shared(undefined, { serviceWorkers: "block", before: async (p) => { w = await wire(p); } });
  const { p, s } = t, c = s.courier(), one = asFile(png(60, 40));
  const no = s.ask("Bash", { command: "git push" });
  await card(p);
  await choose(one);
  await tiles(1);
  await send();
  assert.equal((await no.answer).decision.behavior, "deny");
  await until(() => c.got.length, "the message");
  assert.deepEqual([parts(c.got[0]).words, parts(c.got[0]).files.length], ["", 1]);
  await until(async () => !(await p.locator(".ask").count()), "the card to go");

  // An answer. While its pictures are on their way it can still be changed.
  const question = (more = {}) => ({ questions: [{ question: "Which button do you mean?", header: "Button", options: [{ label: "Pay" }, { label: "Cancel" }], ...more }] });
  const yes = s.ask("AskUserQuestion", question());
  await card(p);
  await choose(one, one);
  await tiles(2);
  await p.fill("#input", "This one");
  w.which = /\/picture$/;
  w.hold();
  await send();
  await p.waitForSelector(".ask:has-text('Sending 1 of 2…')");
  assert.equal(await p.locator(".own .pic img").count(), 2);
  await p.click(".own >> text=Change");
  assert.equal(await p.inputValue("#input"), "This one");
  await tiles(2);
  w.release();
  await p.locator("#along .out").first().click();
  await tiles(1);
  await card(p);
  await send();
  const { decision } = await yes.answer, [said] = Object.values(decision.updatedInput.answers);
  assert.deepEqual([parts({ text: said }).words, parts({ text: said }).files.length, c.got.length], ["This one", 1, 1]);
  await until(async () => !(await p.locator(".ask").count()), "the card to go");

  // Somebody answers another one at the computer meanwhile: what was written goes back into the box, with its pictures.
  const late = s.ask("AskUserQuestion", question());
  await card(p);
  await choose(one);
  await tiles(1);
  await p.fill("#input", "The green one");
  w.hold();
  await send();
  await until(() => w.held, "a piece on its way");
  late.cancel();
  if (CLOUD) w.release(); // through a relay the news is held back as well
  await toast("Your answer wasn't sent");
  await tiles(1);
  assert.equal(await p.inputValue("#input"), "The green one");
  w.release();
  await sleep(300);
  assert.equal(c.got.length, 1, "and doesn't go by itself");
  c.running = false;
});

test("the words and each picture are about what was open when they were written or added: if that has changed for any of them, it asks", async () => {
  await shared();
  const { p, s } = t, asks = (question, ...labels) => s.ask("AskUserQuestion", { questions: [{ question, header: "Design", options: labels.map((label) => ({ label })) }] });
  const over = async (h) => { h.cancel(); await until(async () => !(await p.locator(".ask").count()), "the card to go"); }; // it is answered at the computer
  const sheet = p.locator("#confirm"), OVER = /That has been answered already\s+Send this to Claude as a message\?/;
  // A picture for a question that is over, and words for the next one.
  const one = asks("Which logo do you want?", "Round", "Square");
  await card(p);
  await p.fill("#input", "Like this");
  await choose(asFile(png(60, 40)));
  await tiles(1);
  one.cancel();
  const two = asks("Which list of customers may I send out?", "The old one", "The new one");
  let answered = null;
  two.answer.then((a) => { answered = a; });
  await p.waitForSelector(".ask:has-text('list of customers')");
  await card(p);
  await p.press("#input", "ControlOrMeta+a");
  await p.keyboard.type("Neither of them"); // letter by letter
  await send();
  assert.match(await sheet.innerText(), /Another question is open now/);
  await p.click("dialog[open] >> text=Cancel");
  await sleep(200);
  assert.deepEqual([answered, await p.inputValue("#input"), await p.locator("#along li").count()], [null, "Neither of them", 1]);
  await p.click("#along .out"); // the words by themselves are about this one
  await send();
  await until(() => answered, "the answer");
  assert.deepEqual(answered.decision.updatedInput.answers, { "Which list of customers may I send out?": "Neither of them" });
  await until(async () => !(await p.locator(".ask").count()), "the card to go");

  // A picture that was there before, and an answer to a question that takes none.
  await choose(asFile(png(60, 40)));
  await tiles(1);
  const three = s.ask("AskUserQuestion", { questions: [{ question: "How many?", pictures: false }] });
  await card(p);
  await p.focus("#input");
  await p.keyboard.type("3");
  await over(three);
  await send();
  assert.match(await sheet.innerText(), OVER);
  await p.click("dialog[open] >> text=Cancel");
  await p.press("#input", "Backspace");

  // A second picture, for a question that is over by now. A page that is loaded again still knows it.
  const four = asks("Which logo do you want?", "Round", "Square");
  await card(p);
  await choose(asFile(png(60, 40)));
  await tiles(2);
  await over(four);
  await p.reload();
  await live(p);
  await tiles(2);
  await send();
  assert.match(await sheet.innerText(), OVER);
  await p.click("#confirm-ok");
  await p.locator(".msg.user:has-text('Waiting for the session') .pic").nth(1).waitFor();
});

test("a picture is about what was open when somebody went to choose it, whatever has come up by the time they have", async () => {
  await shared();
  const { p, s } = t, c = s.courier();
  // The phone's own screen for pictures lies over the app, and this comes up behind it.
  const behind = async (tool, input) => {
    const [screen] = await Promise.all([p.waitForEvent("filechooser"), p.click("#picture")]), h = s.ask(tool, input);
    await card(p);
    await screen.setFiles([asFile(png(60, 40))]);
    await tiles(1);
    return { over: async () => { h.cancel(); await until(async () => !(await p.locator(".ask").count()), "the card to go"); } };
  };
  const request = await behind("Bash", { command: "git push" });
  await send();
  assert.match(await p.locator("#confirm").innerText(), /A request came up[^]*git push/);
  await p.click("dialog[open] >> text=Cancel");
  await request.over(); // it is answered at the computer
  await send();
  await until(() => c.got.length === 1, "the message, without another word");

  // A question that takes none: this one wasn't for that. It is there, and the line above it says why it can't go now.
  const question = await behind("AskUserQuestion", { questions: [{ question: "How many?", pictures: false }] });
  assert.deepEqual([await p.locator("#note").innerText(), await p.locator("#send").isDisabled(), await p.locator(".toast").count()], ["This question takes no pictures.", true, 0]);
  await question.over();
  await send();
  await until(() => c.got.length === 2, "the message, without another word");
  c.running = false;
});

test("an answer doesn't go on another connection than the one it was given on, once its pictures are there", async () => {
  let w;
  await shared(undefined, { serviceWorkers: "block", before: async (p) => { w = await wire(p); } });
  const { p, s } = t, asked = s.ask("AskUserQuestion", { questions: [{ question: "Which button do you mean?", header: "Button", options: [{ label: "Pay" }, { label: "Cancel" }] }] });
  let answered = null;
  asked.answer.then((a) => { answered = a; });
  await card(p);
  await choose(asFile(png(60, 40)));
  await tiles(1);
  await p.fill("#input", "This one");
  w.which = /\/picture$/;
  w.hold();
  await send();
  await until(() => w.held, "a piece on its way");
  await reconnect(p);
  w.release();
  await p.waitForSelector(".ask:has-text(\"Not sent: the pictures didn't reach your computer.\")");
  await live(p);
  await sleep(400);
  assert.equal(answered, null, "nothing goes by itself");
  assert.deepEqual([await p.locator(".own .pic img").count(), await p.locator(".own .said").innerText()], [1, "This one"], "and nothing of it is lost");
  await card(p); // it has moved, to make room for that line
  await p.click(".ask button >> text=Send answer"); // whoever still wants it
  await until(() => answered, "the answer");
  const said = parts({ text: Object.values(answered.decision.updatedInput.answers)[0] });
  assert.deepEqual([said.words, said.files.length], ["This one", 1]);
  await until(async () => !(await p.locator(".ask").count()), "the card to go");

  // Another choice while they are on their way: what was chosen before doesn't go any more.
  const again = s.ask("AskUserQuestion", { questions: [{ question: "Which button do you mean?", header: "Button", options: [{ label: "Pay" }, { label: "Cancel" }] }] });
  await card(p);
  await choose(asFile(png(60, 40)));
  await tiles(1);
  w.held = 0;
  w.hold();
  await send();
  await until(() => w.held, "a piece on its way");
  const other = p.locator(".ask .opt", { hasText: "Cancel" });
  await until(async () => { await other.click(); return other.locator("input").isChecked(); }, "another choice to count"); // the card has just moved
  w.release();
  await sleep(400);
  assert.equal(await p.locator(".ask:not([data-over])").count(), 1, "nothing goes until somebody sends it");
  await card(p);
  await p.click(".ask button >> text=Send answer");
  assert.deepEqual((await again.answer).decision.updatedInput.answers, { "Which button do you mean?": "Cancel" });
});

test("where none can go there is no button, and pasting one says why", async () => {
  await shared(undefined, {});
  const { p } = t, number = t.s.ask("AskUserQuestion", { questions: [{ question: "How many?", pictures: false }] }); // as from a tool that takes only a number there
  await card(p);
  await until(async () => !(await p.locator("#picture").isVisible()), "the button to go");
  await hand("paste", [asFile(png(40, 30))]);
  await toast("This question takes no pictures.");
  await p.fill("#input", "5");
  await send();
  assert.deepEqual((await number.answer).decision.updatedInput.answers, { "How many?": "5" });
  await until(() => p.locator("#picture").isVisible(), "the button to be back");
  await t.w.daemon.call("POST", "/local/session/on", { sid: t.s.sid, scope: CLOUD ? "cloud" : "lan", cwd: "/work/atlas", title: "atlas", transcript: t.s.transcript, inbox: false });
  await until(async () => !(await p.locator("#picture").isVisible()), "the button to go");
  await hand("paste", [asFile(png(40, 30))]);
  await toast("can't take pictures from a phone");
  assert.equal(await p.locator("#along li").count(), 0);
});

test("what was chosen is still there when the page is loaded again, and so is a message that was on its way", async () => {
  let w;
  await shared(undefined, { serviceWorkers: "block", before: async (p) => { w = await wire(p); } });
  const { p, s } = t, c = s.courier();
  await choose(asFile(noise(200)), asFile(png(60, 40)));
  await tiles(2);
  await p.fill("#input", "Not sent yet");
  await sleep(300);
  await p.reload();
  await live(p);
  await tiles(2);
  assert.equal(await p.inputValue("#input"), "Not sent yet");
  w.which = /\/picture$/;
  w.hold();
  await send();
  await until(() => w.held, "a piece on its way");
  await sleep(300);
  await p.reload();
  w.release();
  await live(p);
  await p.waitForSelector(".msg:has-text(\"didn't reach your computer\")");
  await until(async () => (await p.locator(".msg .pic img").count()) === 2, "its pictures");
  assert.deepEqual([await p.locator("#along li").count(), await p.inputValue("#input"), c.got.length], [0, "", 0]);
  await p.click("text=Send again");
  await until(() => c.got.length, "the message");
  assert.deepEqual([parts(c.got[0]).words, parts(c.got[0]).files.length], ["Not sent yet", 2]);
  // Nothing of it stays in the browser once it has gone.
  const kept = () => p.evaluate(() => new Promise((yes) => { const r = indexedDB.open("slash-rc", 1); r.onsuccess = () => { const all = r.result.transaction("pictures").objectStore("pictures").count(); all.onsuccess = () => { r.result.close(); yes(all.result); }; }; }));
  await until(async () => (await kept()) === 0, "the browser to forget them");
  c.running = false;
});

test("what a session took and never showed before it closed comes back with its picture, and both can go again", async () => {
  let w;
  await shared(undefined, { serviceWorkers: "block", before: async (p) => { w = await wire(p); } });
  const { p } = t, other = await t.w.session("production", { title: "production" }), { sid } = t.s, picture = png(60, 40); // or a computer has no reason to be at the relay
  let c = t.s.courier();
  await choose(asFile(picture));
  await tiles(1);
  await p.fill("#input", "Why is it cut off?");
  await send();
  await p.locator(".msg.user", { hasText: "Why is it cut off?" }).locator("text=Sent").waitFor();
  c.running = false;
  const [first] = parts(c.got[0]).files;
  await t.w.daemon.call("POST", "/local/session/off", { sid });
  await p.locator(".toast.error", { hasText: "Your message may not have been delivered" }).filter({ hasNotText: "Choose the pictures again." }).click();
  assert.ok(fs.existsSync(first), "Claude may yet look for it");
  t.s = await t.w.session(sid, { title: "atlas" });
  c = t.s.courier();
  await openSession(p, sid);
  await tiles(1);
  assert.equal(await p.inputValue("#input"), "Why is it cut off?");
  await sleep(800); // the button stopped Claude when it was last seen, and takes no taps right after it has changed
  // It closes once more, with the picture on its way: the words go after that, so they surely aren't there.
  w.which = /\/picture$/;
  w.hold();
  await send();
  await until(() => w.held, "the picture to be on its way");
  await t.w.daemon.call("POST", "/local/session/off", { sid });
  await toast("Your message wasn't delivered");
  w.release();
  t.s = await t.w.session(sid, { title: "atlas" });
  c = t.s.courier();
  await openSession(p, sid);
  await tiles(1);
  await send();
  await until(() => c.got.length, "the message");
  const { words, files } = parts(c.got[0]);
  assert.deepEqual([words, files], ["Why is it cut off?", [first]]);
  c.running = false;
  await t.w.daemon.call("POST", "/local/session/off", { sid: other.sid });
});

test("another phone shows them small, loads the large one when somebody wants it, and says what is gone", async () => {
  await shared();
  const { p, s } = t, c = s.courier();
  await choose(asFile(png(900, 600)), asFile(png(300, 300)));
  await tiles(2);
  await send();
  await until(() => c.got.length, "the message");
  s.write(fromInbox(10, c.got[0].text));
  await p.waitForSelector("text=from a phone");
  const q = await t.w.phone("android");
  let asked = 0;
  q.on("request", (r) => { if (/\/picture$/.test(r.url())) asked++; });
  await openSession(q, s.sid);
  await until(async () => (await q.locator(".msg .pic img").count()) === 2, "the previews");
  assert.deepEqual(await q.locator(".msg .pic").evaluateAll((all) => all.map((b) => [b.getAttribute("aria-label"), b.firstChild.naturalWidth])), [["Picture 1 of 2", 480], ["Picture 2 of 2", 300]]);
  if (!CLOUD) assert.equal(asked, 2);
  await q.locator(".msg .pic").first().click();
  await until(() => q.locator("#large img").first().evaluate((n) => n.naturalWidth === 900), "the whole one");
  await q.keyboard.press("Escape");
  fs.rmSync(path.dirname(parts(c.got[0]).files[0]), { recursive: true });
  await q.locator(".msg .pic").nth(1).click();
  await q.waitForSelector("#large-says.bad");
  await q.reload();
  await live(q);
  await until(async () => (await q.locator(".msg .pic:has-text('Not there any more')").count()) === 2, "it to say so");
  assert.deepEqual(q.problems, []);
  await q.context().close();
  c.running = false;
});
