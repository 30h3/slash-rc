// What a tool sends its person, in a chat app: pictures, films, other files, and pages. How each real one posts them is in its own tests.
import "./support/home.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { fileText, leftOut, received } from "../lib/chat/cards.mjs";
import { FILES, fakeSession, setUp } from "./support/chat.mjs";
import { sleep, tempDir, until } from "./support/daemon.mjs";
import { png } from "./support/pictures.mjs";

const thread = (app) => app.find("session")?.ref;
const texts = (app) => app.texts(thread(app)).slice(1); // without the first one, which says what session it is
const says = (app, ...all) => until(() => { const now = texts(app); return all.every((x) => now.some((y) => (typeof x === "string" ? x === y : x.test(y)))) && now; }, `${all.join(" and ")}, instead of ${JSON.stringify(texts(app))}`);
const quiet = async (app) => { for (let n = -1; n !== app.calls.length;) { n = app.calls.length; await sleep(300); } };
const sum = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");

// A session in which something has been said, and its thread.
async function start(t, { dir = tempDir(), service = {}, ...more } = {}) {
  const x = await setUp(t, { dir, ...more, options: { ...service } }), s = fakeSession(x.core);
  s.typed("Show me the page");
  s.works();
  await x.pair();
  await until(() => thread(x.app), "the thread");
  await quiet(x.app);
  return { ...x, dir, s, shown: x.core.shown };
}

test("a picture that was sent stands in the thread, with what the tool says about it, before the answer that comes after it", async (t) => {
  const { app, s, shown, store } = await start(t);
  s.says("I'll take a picture of it.");
  s.tool();
  const f = shown.add("home.png", { w: 751, h: 1568 }), id = s.shows([f], { text: "Home, at 390 px" });
  await says(app, "tool: [picture home.png] Home, at 390 px");
  const { card, sums } = app.find("files");
  assert.deepEqual([card.notice, card.text, card.files.map(({ path, ...x }) => x)], ["Example sent a picture.", "Home, at 390 px", [{ id: f.id, as: "picture", name: "home.png", type: "image/png", size: 500, w: 751, h: 1568 }]]);
  assert.deepEqual(sums, [sum(shown.all.get(f.id).is.path)]);
  s.says("There it is.");
  s.done();
  assert.deepEqual(await says(app, "tool: There it is."), ["computer: Show me the page", "tool: [picture home.png] Home, at 390 px", "tool: There it is."], "not what it said before it went on working");

  // The daemon finds out more about a file a little later, and says so with the same record.
  s.shows([{ ...f, w: 752 }], { text: "Home, at 390 px" }, id);
  s.shows([{ ...f, gone: "missing" }], { text: "Home, at 390 px" }, id);
  await quiet(app);
  assert.equal(texts(app).length, 3, "it isn't posted again");
  assert.ok(!JSON.stringify(store.data).includes("home.png") && !JSON.stringify(store.data).includes("390"), "nothing of it is kept but that it's there");
});

test("what was said last is the answer, also if a file was sent after that", async (t) => {
  const { app, s, shown } = await start(t);
  s.says("Here is the picture:");
  s.shows([shown.add("a.png")]);
  await says(app, "tool: [picture a.png]");
  s.done();
  assert.deepEqual(await says(app, "tool: Here is the picture:"), ["computer: Show me the page", "tool: [picture a.png]", "tool: Here is the picture:"]);
});

test("where somebody only wants to be alerted, nothing that was sent is posted", async (t) => {
  const { app, s, shown } = await start(t, { show: "alerts" });
  s.shows([shown.add("a.png")], { text: "Look" });
  s.shows([], { page: { title: "Launch page", url: "https://claude.ai/artifact/1", what: "Artifact" } });
  s.done();
  await says(app, "note: Example is done.");
  await quiet(app);
  assert.deepEqual([texts(app), shown.asked], [["note: Example is done."], []]);
});

test("several files go together as far as the chat app has room, in their order", async (t) => {
  const { app, s, shown } = await start(t), pic = (n, size) => shown.add(`${n}.png`, { size });
  s.shows([pic(1), pic(2), shown.add("film.mp4", { type: "video/mp4", size: 1500 }), pic(3, 600), pic(4), shown.add("a.zip", { type: "application/zip" }), shown.add("b.pdf", { type: "application/pdf" })], { text: "All of it" });
  await says(app, /b\.pdf/);
  assert.deepEqual(texts(app).slice(1), ["tool: [picture 1.png, picture 2.png, film film.mp4] All of it", "tool: [picture 3.png, picture 4.png]", "tool: [file a.zip, file b.pdf]"], "3000 bytes together, and files by themselves");
  assert.deepEqual([...app.posts.values()].filter((p) => p.card.kind === "files").map((p) => p.card.notice), ["Example sent 3 files.", "Example sent 2 pictures.", "Example sent 2 files."]);
  s.shows([1, 2, 3, 4, 5].map((n) => pic(n, 100)));
  await says(app, "tool: [picture 1.png, picture 2.png, picture 3.png, picture 4.png]", "tool: [picture 5.png]");
});

test("some apps take everything in one message", async (t) => {
  const { app, s, shown } = await start(t, { service: { limits: { text: 400, ask: 1200, files: { ...FILES, mixed: true } } } });
  s.shows([shown.add("a.zip", { type: "application/zip" }), shown.add("1.png"), shown.add("b.zip", { type: "application/zip" })]);
  await says(app, "tool: [file a.zip, picture 1.png, file b.zip]");
});

test("a picture that is too large goes as a smaller one, one that nobody could read then as a file, and for the rest a line says where it is", async (t) => {
  const { app, s, shown } = await start(t);
  s.shows([shown.add("photo.png", { size: 5000, w: 4000, h: 3000, less: { size: 900, w: 1200, h: 900 } })]);
  await says(app, "tool: [picture photo.jpg]");
  s.shows([shown.add("page.png", { size: 1400, w: 1280, h: 12000, less: { size: 300, w: 128, h: 1200 } })]);
  await says(app, "tool: [file page.png]");
  s.shows([shown.add("huge.png", { size: 12000, w: 1280, h: 12000, less: { size: 300, w: 128, h: 1200 } }), shown.add("small.png"), shown.add("film.mov", { type: "video/quicktime", size: 2400 })], { text: "Three" });
  await says(app, "tool: [picture small.png] Three", "note: Example also sent huge.png (12 kB) and film.mov (2 kB). They're on your computer and in the slash-rc app.");
  s.shows([shown.add("webp.webp", { type: "image/webp" }), shown.add("empty.txt", { type: "text/plain", bytes: Buffer.alloc(0) })]);
  await says(app, "tool: [file webp.webp]", "note: Example also sent empty.txt (0 bytes). It's on your computer and in the slash-rc app.");
  const [line] = [...app.posts.values()].filter((p) => p.card.from === "note").map((p) => p.card);
  assert.equal(line.notice, "Example sent 2 files.", "no name on a locked phone");
});

test("what isn't there is said, each kind in a sentence", async (t) => {
  const { app, s, shown } = await start(t), gone = (name, why, size = 2400) => shown.add(name, { type: "text/plain", size, gone: why });
  s.shows([gone("a.txt", "missing"), gone("b.mov", "big"), gone("c.mov", "room"), gone("d.txt", "eaten"), { ...shown.add("e.txt", { type: "text/plain" }), id: "nobodyKnowsThisOne-------" }], { text: "Five", more: 7 });
  await says(app, "tool: Five");
  const line = (await says(app, /^note/)).at(-1);
  assert.equal(line, "note: Example sent b.mov (2 kB). It's on your computer. Example also sent c.mov (2 kB). There was no room for it on your computer. Example also sent a.txt (2 kB), d.txt (2 kB) and e.txt (500 bytes). They aren't on your computer any more, or were changed since. Example also sent 7 more files. They're on your computer.");
  assert.equal(leftOut([{ name: "a.txt", gone: "missing" }], 0, "Claude"), "Claude sent a.txt. It isn't on your computer any more, or was changed since.");
  assert.equal(leftOut([], 1, "Claude", true), "Claude also sent 1 more file. It's on your computer.");
});

test("a page that was published is a link, with what it is, and where it leads if that isn't where such pages are", async (t) => {
  const { app, s } = await start(t), page = { title: "Launch page", url: "https://claude.ai/artifact/1", what: "Artifact" };
  s.shows([], { page });
  s.shows([], { page: { ...page, again: true } });
  s.shows([], { page: { title: "Q3", url: "https://example.org/q3", what: "Report" } });
  await says(app, "Artifact: Launch page <https://claude.ai/artifact/1>", "Artifact, updated: Launch page <https://claude.ai/artifact/1>", "Report · example.org: Q3 <https://example.org/q3>");
  assert.deepEqual([...app.posts.values()].filter((p) => p.card.kind === "page").map((p) => p.card.notice), ["Example has a page for you.", "Example updated a page.", "Example has a page for you."]);
});

test("where files can't be posted, one with text goes as text, under its name", async (t) => {
  const { app, s, shown } = await start(t, { service: { limits: { text: 400, ask: 1200, files: { most: 1, caption: 0, picture: FILES.picture } } } }), text = (name, words, type = "text/plain") => shown.add(name, { type, bytes: Buffer.from(words) });
  s.shows([text("report.md", "# Done\n\nAll **12** pass."), text("run.log", "\x1b[32mok\x1b[0m\r\n  1 of 1\n"), text("build.sh", "echo hi", "application/octet-stream")], { text: "What came of it" });
  assert.deepEqual((await says(app, /build\.sh/)).slice(1), ["tool: What came of it", "tool: `report.md`\n\n# Done\n\nAll **12** pass.", "tool: `run.log`\n```\nok\n  1 of 1\n```", "tool: `build.sh`\n```\necho hi\n```"]);
  s.shows([text("long.log", "0123456789\n".repeat(80)), text("too-long.log", "0123456789\n".repeat(300)), text("page.html", "<b>hi</b>", "text/html"), shown.add("a.zip", { type: "application/zip" }), text("fence.txt", "a\n```\nb")]);
  const all = await says(app, /^note/);
  assert.equal(all.at(-1), "note: Example also sent too-long.log (3 kB), page.html (9 bytes), a.zip (500 bytes) and fence.txt (7 bytes). They're on your computer and in the slash-rc app.");
  assert.deepEqual(all.filter((x) => /0123456789/.test(x)).length, 3, "a long one takes several messages, as an answer does");
  assert.equal(fileText("a.md", Buffer.from([0x61, 0xff]), 400), null, "not text after all");
});

test("a file that the app turns down goes in the next best way, and one bad one takes nothing else with it", async (t) => {
  const { app, s, shown } = await start(t), no = () => { throw Object.assign(new Error("no"), { code: "invalid", never: true }); };
  app.files = ({ files }) => files.some((f) => f.name === "bad.png") && no();
  s.shows([shown.add("1.png"), shown.add("bad.png", { less: { size: 300 } }), shown.add("2.png")], { text: "Look" });
  await says(app, "tool: [picture 2.png]");
  assert.deepEqual(texts(app).slice(1), ["tool: [picture 1.png] Look", "tool: [picture bad.jpg]", "tool: [picture 2.png]"]);
  app.files = ({ files }) => files.some((f) => f.as === "picture") && no();
  s.shows([shown.add("3.png")]);
  await says(app, "tool: [file 3.png]");
  app.files = no;
  s.shows([shown.add("4.png"), shown.add("5.png")], { text: "Two" });
  await says(app, "tool: Two", "note: Example sent 4.png (500 bytes) and 5.png (500 bytes). They're on your computer and in the slash-rc app.");
});

test("a bot that may not post files says once in a session what to do about it", async (t) => {
  const { app, s, shown } = await start(t);
  let tries = 0;
  app.files = () => { tries++; throw Object.assign(new Error("no"), { code: "missing_scope", never: true, lacks: "This bot may not post files. Whoever made it can allow that." }); };
  s.shows([shown.add("1.png"), shown.add("2.png")], { text: "Look" });
  await says(app, "tool: Look", "note: Example sent 1.png (500 bytes) and 2.png (500 bytes). They're on your computer and in the slash-rc app. This bot may not post files. Whoever made it can allow that.");
  assert.equal(tries, 1, "asked once for all of them");
  s.shows([shown.add("3.png")]);
  await says(app, "note: Example sent 3.png (500 bytes). It's on your computer and in the slash-rc app.");
  app.files = null;
  s.shows([shown.add("4.png")]);
  await says(app, "tool: [picture 4.png]");
});

test("nothing waits long for a file that takes its time: a request not at all, and an answer only for a moment", async (t) => {
  const { app, core, s, shown } = await start(t, { ms: { files: 500 } });
  let go;
  app.files = () => new Promise((r) => { go = r; });
  s.shows([shown.add("film.mp4", { type: "video/mp4", size: 1800 })]);
  await until(() => go, "the film to be on its way");
  const from = Date.now();
  s.asks({ input: { command: "npm publish" } });
  const ask = await until(() => app.find("ask"), "the request");
  assert.ok(Date.now() - from < 400, "it came at once");
  await app.press({ id: "U1", team: "T1", name: "Ada" }, ask, "Allow once");
  s.says("It's on its way to you.");
  s.done();
  await says(app, "tool: It's on its way to you.");
  assert.ok(Date.now() - from > 300);
  s.typed("Thanks");
  await says(app, "computer: Thanks");
  assert.equal(app.find("files"), undefined);
  go();
  await says(app, "tool: [film film.mp4]");
  await quiet(app);
  assert.equal(texts(app).filter((x) => /film/.test(x)).length, 1);
  assert.equal(core.sessions.size, 1);
});

test("a step that something else has overtaken can still turn out to have sent something", async (t) => {
  const { app, core, s, shown } = await start(t);
  s.tool("running", "call-1");
  s.typed("And one more thing");
  s.tool("running", "call-2");
  await says(app, "computer: And one more thing");
  s.says("Done.");
  s.done();
  await says(app, "tool: Done.");
  s.shows([shown.add("late.png")], {}, "call-1");
  s.tool("done", "call-2");
  await says(app, "tool: [picture late.png]");
  await quiet(app);
  assert.equal(texts(app).length, 4);
  assert.deepEqual(core.devices.slack.threads[0].kept.later, []);
});

test("a break or a restart repeats nothing and loses nothing", async (t) => {
  const dir = tempDir(), { app, chat, core, s, shown, store } = await start(t, { dir, ms: { retry: 30 } });
  const pics = [1, 2, 3, 4, 5].map((n) => shown.add(`${n}.png`)), tried = [];
  let fails = 2;
  app.files = ({ files }) => { tried.push(files.map((f) => f.name)); if (files.length === 1 && fails-- > 0) throw new Error("reset"); };
  s.shows(pics, { text: "Five" });
  await says(app, "tool: [picture 5.png]");
  assert.deepEqual(tried, [["1.png", "2.png", "3.png", "4.png"], ["5.png"], ["5.png"], ["5.png"]], "what is there isn't posted again");

  // Again, and this time slash-rc is started again in between.
  app.files = ({ files }) => { if (files.length === 1) throw Object.assign(new Error("wait"), { retryMs: 60e3 }); };
  s.shows(pics.map((_, n) => shown.add(`${n + 6}.png`)), { text: "Five more" });
  s.says("That's all.");
  s.done();
  await says(app, "tool: [picture 6.png, picture 7.png, picture 8.png, picture 9.png] Five more");
  await quiet(app);
  const before = texts(app);
  chat.stop();
  const again = await setUp(t, { dir, core, ms: { files: 200 } });
  again.app.files = null;
  await until(() => texts2(again.app, app).some((x) => /10\.png/.test(x)), "the last one");
  await quiet(again.app);
  assert.deepEqual(texts2(again.app, app).filter((x) => !before.includes(x)), ["tool: [picture 10.png]", "tool: That's all."]);
  assert.equal(store.id, "slack");
});
// After slash-rc was started again there is another stand-in, unless a hub is in between.
const texts2 = (app, before) => (app === before ? texts(app) : [...app.posts.values()].map((p) => (p.card.kind === "files" ? `${p.card.from}: [${p.card.files.map((f) => `${f.as} ${f.name}`).join(", ")}] ${p.card.text}`.trim() : p.card.kind === "text" ? `${p.card.from}: ${p.card.text}` : "")).filter(Boolean));

test("a file that doesn't get through though everything else does isn't tried for ever", async (t) => {
  const { app, s, shown } = await start(t, { ms: { retry: 10 } }), tried = [];
  app.files = ({ files: [f] }) => { tried.push([f.as, f.size]); throw Object.assign(new Error("timeout"), { code: "timeout" }); };
  s.shows([shown.add("a.png", { size: 900, less: { size: 200 } })]);
  await says(app, "note: Example sent a.png (900 bytes). It's on your computer and in the slash-rc app.");
  assert.deepEqual(tried, [["picture", 900], ["picture", 900], ["picture", 900], ["picture", 200], ["picture", 200], ["picture", 200], ["file", 900], ["file", 900], ["file", 900]]);
});

test("a session that ends says what didn't get into its thread any more", async (t) => {
  const { app, core, s, shown } = await start(t, { ms: { last: 100 } });
  let quit;
  app.files = (card, signal) => new Promise((_, no) => { signal.addEventListener("abort", () => { quit = true; no(new Error("aborted")); }); });
  s.shows([shown.add("film.mp4", { type: "video/mp4", size: 1800 })], { text: "The film" });
  s.shows([shown.add("b.png")]);
  await quiet(app);
  core.turnOff("atlas", "the session ended");
  await says(app, "note: film.mp4 (2 kB) and b.png (500 bytes) didn't get here any more. They're on your computer.");
  await until(() => app.find("session").card.over, "the goodbye");
  assert.ok(quit, "it isn't sent any further");
  await quiet(app);
  assert.equal(app.find("files"), undefined);
});

test("only two messages with files are on their way at once, and the others follow", async (t) => {
  const { app, s, shown } = await start(t, { ms: { files: 50 } });
  let now = 0, most = 0;
  app.files = async () => { most = Math.max(most, ++now); await sleep(150); now--; };
  for (let n = 1; n <= 6; n++) s.shows([shown.add(`${n}.png`)]);
  await says(app, ...[1, 2, 3, 4, 5, 6].map((n) => `tool: [picture ${n}.png]`));
  assert.ok(most <= 2, `${most} at once`); // through a hub it is one
});

test("files that aren't on the computer any more aren't said to be there when a session ends", async (t) => {
  const { app, core, s, shown } = await start(t, { ms: { last: 100 } });
  app.files = (card, signal) => new Promise((_, no) => { signal.addEventListener("abort", () => no(new Error("aborted"))); });
  s.shows([shown.add("film.mp4", { type: "video/mp4", size: 1800 }), shown.add("none.pdf", { type: "application/pdf", size: 1800, gone: "missing" })]);
  await quiet(app);
  core.turnOff("atlas", "the session ended");
  await says(app, "note: film.mp4 (2 kB) and none.pdf (2 kB) didn't get here any more.");
});

test("files that were on their way aren't posted where somebody only wants to be alerted since", async (t) => {
  const { app, chat, core, dir, s, shown } = await start(t, { ms: { files: 50 } });
  app.files = () => new Promise(() => {});
  s.shows([shown.add("a.png")]);
  s.says("There.");
  s.done();
  await says(app, "tool: There.");
  chat.stop();
  const again = await setUp(t, { dir, core, show: "alerts" });
  again.app.files = null;
  await quiet(again.app);
  assert.equal(again.app.find("files"), undefined);
});

test("one that is nearly there may still arrive when the session ends", async (t) => {
  const { app, core, s, shown } = await start(t, { ms: { last: 2000 } });
  app.files = () => sleep(150);
  s.shows([shown.add("a.png")]);
  await sleep(60);
  core.turnOff("atlas", "the session ended");
  await until(() => app.find("session").card.over, "the goodbye");
  assert.deepEqual(texts(app).slice(1), ["tool: [picture a.png]"]);
});

test("pictures that a step looked at are only there for who wants to see every step, and small", async (t) => {
  const { app, s, shown } = await start(t, { show: "all" });
  const look = (more = {}) => { const { id, type, w, h } = shown.add("x.png", { size: 900, w: 2000, h: 1500, less: { size: 300, w: 1200, h: 900 }, ...more }); return { id, type, w, h }; };
  s.tool("running", "look-1");
  s.tool("done", "look-1", { name: "Read", summary: "home.png", pictures: [look(), look()] });
  await says(app, "step: [picture x.jpg, picture x.jpg] Read: home.png");
  assert.equal(app.find("files").card.notice, "Example is working.");
  app.files = () => { throw Object.assign(new Error("no"), { code: "no", never: true, lacks: "Not allowed." }); };
  s.tool("done", "look-2", { name: "Read", summary: "b.png", pictures: [look()] });
  s.tool("error", "look-3", { name: "Read", summary: "c.png", pictures: [look()] });
  await says(app, "step: Read: b.png", "step: Read: c.png (failed)");
  assert.ok(!texts(app).some((x) => /note/.test(x)), "nobody misses them");

  const other = await start(t);
  other.s.tool("done", "look-1", { pictures: [{ id: "x", type: "image/png" }] });
  other.s.says("Looks good.");
  other.s.done();
  assert.deepEqual((await says(other.app, "tool: Looks good.")).length, 2);
});

test("a thread that somebody has removed starts anew, with what was sent along with the last answer", async (t) => {
  const { app, s, shown } = await start(t);
  s.shows([shown.add("old.png")]);
  s.says("The old one.");
  s.done();
  await says(app, "tool: The old one.");
  s.typed("Again, please");
  s.tool();
  s.shows([shown.add("new.png")], { text: "New" });
  s.tool();
  s.says("The new one.");
  s.done();
  await says(app, "tool: The new one.");
  await quiet(app);
  const before = thread(app);
  app.removed = new Set([before]);
  s.typed("One more");
  await until(() => thread(app) !== before, "another thread");
  await says(app, "computer: One more");
  assert.deepEqual(texts(app), ["tool: [picture new.png] New", "tool: The new one.", "computer: One more"]);
});

test("a message from the computer that is only pictures says so", async (t) => {
  const { app, s } = await start(t);
  s.typed("", "terminal", { pictures: [{ id: "a", type: "image/png" }] });
  await says(app, "computer: (with a picture)");
});

test("what the daemon has kept of a file is what gets into the chat, whatever became of the file since", async (t) => {
  const dir = tempDir(), { app, core, s } = await start(t, { dir, keeps: true, service: { limits: { text: 400, ask: 1200, files: { ...FILES, picture: { ...FILES.picture, bytes: 50e3 }, together: 1e6 } } } }), file = `${dir}/home.png`, bytes = png(60, 90);
  fs.writeFileSync(file, bytes);
  core.put(s.s, { kind: "shown", id: "toolu_1", ts: new Date().toISOString(), text: "Home", from: [{ path: file }, { path: `${dir}/none.pdf` }] });
  await core.shown.looking;
  fs.writeFileSync(file, png(10, 10));
  await says(app, "tool: [picture home.png] Home", "note: Example also sent none.pdf. It isn't on your computer any more, or was changed since.");
  const { card: { files: [f] }, sums } = app.find("files");
  assert.deepEqual([f.type, f.w, f.h, f.size, sums], ["image/png", 60, 90, bytes.length, [crypto.createHash("sha256").update(bytes).digest("hex")]]);
});

test("a hub takes such cards as they are made here, and nothing about where a file is", () => {
  const files = { kind: "files", from: "tool", text: "Look", notice: "Claude sent a picture.", title: "atlas", who: "Claude", files: [{ id: "abc", as: "picture", name: "a.png", type: "image/png", size: 5, w: 1, h: 1 }] };
  assert.deepEqual(received({ ...files, files: [{ ...files.files[0], path: "/etc/passwd" }] }), files);
  for (const wrong of [{ notice: "" }, { files: null }, { files: [{ ...files.files[0], as: "link" }] }, { files: [{ ...files.files[0], id: "../a" }] }, { from: "note" }]) assert.equal(received({ ...files, ...wrong }), null);
  const page = { kind: "page", from: "tool", what: "Artifact", name: "Launch page", url: "https://claude.ai/artifact/1", notice: "Claude has a page for you.", title: "atlas", who: "Claude" };
  assert.deepEqual(received(page), page);
  for (const url of ["http://example.org", "javascript:alert(1)", "https://claude.ai@example.org/", "https://example.org/ x"]) assert.equal(received({ ...page, url }), null, url);
});
