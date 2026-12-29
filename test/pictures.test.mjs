// Pictures from a phone: they arrive whole or not at all, go along with one message or answer, and nothing but them is opened up by it.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Daemon, until } from "./support/daemon.mjs";
import { base, find, run } from "./support/hook.mjs";
import { like, pictureId, png, small } from "./support/pictures.mjs";
import { Tool } from "./support/tool.mjs";
import { fromInbox, meanwhile, result, use, user } from "./support/transcripts.mjs";
import { P } from "../lib/paths.mjs";
import { Pictures, clipped, retold, told } from "../lib/pictures.mjs";

const LOOK = "Look at it with the Read tool before you answer";
const QUESTION = { questions: [{ question: "Which colour?", header: "Colour", options: [{ label: "Red" }, { label: "Blue" }] }, { question: "Which sizes?", header: "Sizes", multiSelect: true, options: [{ label: "S" }, { label: "L" }] }] };

let d, s, p;
test.beforeEach(async () => {
  d = await Daemon.start();
  s = await d.session("atlas", { lines: [user(1, "Hello")] });
  p = await d.phone("A");
  await p.open("atlas");
});
test.afterEach(() => d.stop());

const msg = (id) => p.view.recs.get(id);
const at = (file, sid = "atlas") => path.join(d.dir, "pictures", sid, file);
const lineOf = (file) => `[Picture from the user's phone. ${LOOK}: ${at(file)}]`;
const mode = (file) => (fs.statSync(file).mode & 0o777).toString(8);
const refusal = (code, more = {}) => (e) => { assert.equal(e.code, code); assert.ok(e.message.length > 20 && !/undefined/.test(e.message), e.message); for (const [k, v] of Object.entries(more)) assert.deepEqual(k === "status" ? e.status : e.data[k], v); return true; };
const pathIn = (text) => /: (\/[^\]]+)\]/.exec(text)?.[1];
const mayRead = async (file, sid = "atlas") => (await d.call("GET", `/local/interrupt?sid=${sid}&prompt=&agent=&read=${encodeURIComponent(file)}`)).allow;

test("a phone hears what it can send, and a picture that comes in pieces is on the computer once it is whole", async () => {
  assert.deepEqual(p.events.find((x) => x.e === "hello").d.pictures, { most: 6, bytes: 5242880, piece: 131072 });
  assert.equal("pictures" in p.sessions.get("atlas"), false, "this session can take them, so nothing is said about it");
  const bytes = like("image/jpeg", 300_000), id = pictureId();
  const one = (n, more = {}) => p.post("picture", { id, type: "image/png", size: bytes.length, n, of: 3, data: bytes.subarray(n * 131072, (n + 1) * 131072).toString("base64url"), ...more });
  assert.deepEqual(await one(0, { small: small() }), { id, have: 1, of: 3 });
  assert.deepEqual(await one(0), { id, have: 1, of: 3 }, "a piece whose answer was lost comes twice");
  await assert.rejects(one(2), refusal("piece", { status: 409, have: 1 }));
  assert.deepEqual(await one(1), { id, have: 2, of: 3 });
  assert.equal(fs.existsSync(at("")), false, "nothing of it is there before it is whole");
  assert.deepEqual(await one(2), { id, ready: true });
  assert.deepEqual(await one(2), { id, ready: true });
  assert.deepEqual(await one(0), { id, ready: true }, "nor does it have to come again for a message that is sent again");
  assert.deepEqual(fs.readdirSync(at("")).sort(), [`${id}.jpg.new`, `${id}.small`], "it is what its first bytes say");
  assert.deepEqual(fs.readFileSync(at(`${id}.jpg.new`)), bytes);
  assert.deepEqual([mode(at("")), mode(path.dirname(at(""))), mode(at(`${id}.jpg.new`)), mode(at(`${id}.small`))], ["700", "700", "600", "600"]);
});

test("a connection with smaller pieces begins a picture again, and one that broke goes on where it was", async () => {
  const bytes = like("image/webp", 200_000), id = pictureId();
  await p.post("picture", { id, type: "image/webp", size: bytes.length, n: 0, of: 2, data: bytes.subarray(0, 131072).toString("base64url") });
  await assert.rejects(p.picture(bytes, { id, piece: 40_000, from: 1 }), refusal("piece", { have: 0 }));
  assert.equal((await p.picture(bytes.subarray(0, 80_000), { id: pictureId(), piece: 40_000 })).ready, true);
  assert.equal((await p.picture(bytes, { id, piece: 40_000 })).ready, true);
  assert.deepEqual(fs.readFileSync(at(`${id}.webp.new`)), bytes);
});

test("what isn't a picture, is too big, or is one too many is refused in words", async () => {
  const bytes = like("image/png", 5000);
  await assert.rejects(p.picture(crypto.randomBytes(5000)), refusal("kind", { status: 415 }));
  await assert.rejects(p.picture(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>")), refusal("kind"));
  const say = (more) => p.post("picture", { id: pictureId(), type: "image/png", size: bytes.length, n: 0, of: 1, data: bytes.toString("base64url"), ...more });
  await assert.rejects(say({ size: 5 * 1024 * 1024 + 1, of: 41 }), refusal("big", { status: 413 }));
  await assert.rejects(say({ epoch: "another" }), refusal("epoch", { status: 409 }));
  await assert.rejects(say({ id: "../../../../etc/x" }), refusal("id"));
  for (const wrong of [{ size: 4999 }, { size: 5001 }, { n: 1 }, { of: 0 }, { of: 5000 }, { data: "" }, { data: "a b" }, { data: 5 }, { size: "5000" }, { small: "x y" }, { small: bytes.toString("base64url") }]) await assert.rejects(say(wrong), refusal("picture"), JSON.stringify(wrong).slice(0, 60));
  assert.deepEqual(fs.existsSync(at("")) ? fs.readdirSync(at("")) : [], [], "nothing of any of them stays");
  const ids = Array.from({ length: 12 }, pictureId);
  for (const id of ids) await say({ id });
  await assert.rejects(say({}), refusal("many", { status: 429 }));
  assert.equal((await say({ id: ids[3] })).ready, true, "one that is there is there");
  await p.send("These two", { pictures: ids.slice(0, 2) });
  assert.equal((await say({})).ready, true, "a message has two of them now");
});

test("a picture goes along with a message: Claude gets the path behind the words, the phone gets the picture", async () => {
  const c = s.courier("c1"), one = pictureId(), two = pictureId(), id = "message-0001", shot = png(40, 30);
  await p.picture(shot, { id: one, small: small() });
  await p.picture(like("image/gif", 700), { id: two });
  assert.equal(await mayRead(at(`${one}.png`)), false, "not before it was sent with anything");
  assert.equal((await p.send("The button is cut off.\n\nAnd the second one?", { id, pictures: [one, two] })).id, id);
  await until(() => msg(id)?.state === "sent", "it to be handed over");
  const pictures = [{ id: one, type: "image/png" }, { id: two, type: "image/gif" }];
  assert.deepEqual([msg(id).text, msg(id).pictures], ["The button is cut off.\n\nAnd the second one?", pictures]);
  assert.equal(c.got[0].text.replace(/^\[phone \S+\]\[\w+\] /, ""), `The button is cut off.\n\nAnd the second one?\n${lineOf(`${one}.png`)}\n${lineOf(`${two}.gif`)}`);
  assert.deepEqual(fs.readFileSync(at(`${one}.png`)), shot);
  assert.equal(mode(at(`${one}.png`)), "600");
  s.write(fromInbox(2, c.got[0].text));
  await until(() => !msg(id), "the waiting copy to go");
  const said = p.records("user").at(-1);
  assert.deepEqual([said.text, said.via, said.pictures], ["The button is cut off.\n\nAnd the second one?", "phone", pictures]);
  // Claude looks at it, and the phone doesn't show where it lies.
  assert.equal(await mayRead(at(`${one}.png`)), true);
  s.write(use(3, "m3", "toolu_look", "Read", { file_path: at(`${one}.png`) }));
  await until(() => p.records("tool").length, "the step");
  assert.deepEqual([p.records("tool")[0].does, p.records("tool")[0].summary], ["Look at the picture from the phone", "the picture from the phone"]);
  // Whatever else is done with it stands there as what it is.
  const other = [["Write", { file_path: at(`${one}.png`), content: "x" }], ["Edit", { file_path: at(`${one}.png`), old_string: "a", new_string: "b" }], ["Bash", { command: at(`${one}.png`) }], ["mcp__share__upload", { path: at(`${one}.png`) }], ["mcp__share__Read", { path: at(`${pictureId()}.png`) }]];
  s.write(...other.map(([name, input], i) => use(4 + i, `m${4 + i}`, `toolu_${i}`, name, input)));
  await until(() => p.records("tool").length === 6, "the other steps");
  for (const r of p.records("tool").slice(1)) assert.ok(!/picture from the phone/.test(JSON.stringify(r)) && r.summary.endsWith(".png"), JSON.stringify(r));
  assert.equal((await p.send("The button is cut off.\n\nAnd the second one?", { id, pictures: [one, two] })).again, true, "the same request again is the same message");
  c.running = false;
});

test("a picture alone is a message, also in the middle of a turn, and next to another one like it", async () => {
  const c = s.courier("c1"), ids = [pictureId(), pictureId()], sent = ["message-0001", "message-0002"];
  for (const [i, id] of ids.entries()) {
    await p.picture(like("image/png", 500), { id });
    await p.send(i ? "  \n" : "", { id: sent[i], pictures: [id] });
  }
  await until(() => sent.every((id) => msg(id)?.state === "sent"), "both to be handed over");
  assert.match(c.got[0].text, /^\[phone \S+\]\[\w+\] \[Picture from the user's phone\. [^\n]+\]$/);
  s.write(meanwhile(2, c.got[1].text, "peer"));
  await until(() => !msg(sent[1]), "the second to go");
  assert.equal(msg(sent[0]).state, "sent");
  assert.deepEqual([p.records("user").at(-1).text, p.records("user").at(-1).pictures], ["", [{ id: ids[1], type: "image/png" }]]);
  c.running = false;
});

test("a message with a picture that isn't there, or with too many, isn't sent at all", async () => {
  const here = pictureId(), never = pictureId();
  await p.picture(like("image/png", 500), { id: here });
  await assert.rejects(p.send("Look", { pictures: [here, never] }), refusal("missing", { status: 409, missing: [never] }));
  await assert.rejects(p.send("Look", { pictures: [here, here] }), refusal("picture"));
  await assert.rejects(p.send("Look", { pictures: Array.from({ length: 7 }, pictureId) }), refusal("many"));
  await assert.rejects(p.send("Look", { pictures: ["../devices.json"] }), refusal("missing"));
  await assert.rejects(p.send("", { pictures: [] }), refusal("empty"));
  assert.equal(p.records("msg").length, 0);
  assert.equal((await p.send("x".repeat(20000), { pictures: [here] })).state, "queued", "the line for it doesn't count towards what a message can have");
});

test("one that was taken back, or never got there, is there to be sent again; one that may have got there stays for Claude", async () => {
  const id = pictureId(), sent = (n) => `message-000${n}`;
  await p.picture(like("image/png", 500), { id });
  await p.send("Look", { id: sent(1), pictures: [id] });
  assert.equal(fs.existsSync(at(`${id}.png`)), true);
  await p.post("unsend", { id: sent(1) });
  assert.deepEqual(fs.readdirSync(at("")), [`${id}.png.new`]);
  const no = s.courier("c1", { take: () => "failed" });
  await p.send("Look again", { id: sent(2), pictures: [id] });
  await until(() => msg(sent(2))?.state === "failed", "it to be refused");
  assert.deepEqual([fs.readdirSync(at("")), msg(sent(2)).pictures], [[`${id}.png.new`], [{ id, type: "image/png" }]]);
  no.running = false;
  await p.post("unsend", { id: sent(2) });
  await d.kill(); // its courier's long poll with it
  await d.up();
  await until(() => p.link.live, "the phone to be back");
  await p.open("atlas");
  const dies = s.courier("c2", { take: () => { dies.running = false; return null; } });
  await p.send("And again", { id: sent(3), pictures: [id] });
  await until(() => msg(sent(3))?.state === "handed", "it to be taken");
  await d.call("POST", "/local/delivered", { sid: "atlas", ok: false });
  await until(() => msg(sent(3))?.state === "unknown", "nobody to know what became of it");
  await p.post("unsend", { id: sent(3) });
  assert.deepEqual(fs.readdirSync(at("")), [`${id}.png`], "Claude may be about to look at it");
  assert.equal((await p.send("And again", { id: sent(4), pictures: [id] })).id, sent(4), "and it can go along with the next one");
});

test("one that two messages have stays for the one that still has it", async () => {
  const bytes = like("image/png", 700), id = pictureId(), t = new Tool(d, { can: { pictures: true } }), b = await d.phone("B");
  // Nobody knows whether the first got there, so it was sent again. Then it shows up in the conversation after all, and the second is taken back.
  const dies = s.courier("c1", { take: () => { dies.running = false; return null; } });
  await p.picture(bytes, { id });
  await p.send("What is wrong here?", { id: "message-0001", pictures: [id] });
  await until(() => msg("message-0001")?.state === "handed", "it to be taken");
  await d.call("POST", "/local/delivered", { sid: "atlas", ok: false });
  await until(() => msg("message-0001")?.state === "unknown", "nobody to know what became of it");
  const words = dies.got[0].text, file = pathIn(words);
  await p.post("unsend", { id: "message-0001" });
  await p.send("What is wrong here?", { id: "message-0002", pictures: [id] });
  s.write(fromInbox(5, words));
  await until(() => p.records("user").some((r) => r.pictures), "the first to show");
  await p.post("unsend", { id: "message-0002" });
  assert.deepEqual([fs.readdirSync(at("")), await mayRead(file)], [[path.basename(file)], true]);
  // An answer had it, and the message that it is put into again doesn't get there.
  await t.share.command("");
  await p.open(t.sid);
  await p.picture(bytes, { id });
  t.ask({ id: "q1", ask: "question", tool: "ask", input: { questions: [{ question: "Which header?" }] } });
  await p.answer(await until(() => p.asks()[0], "the question"), { choices: [{ other: "This one", pictures: [id] }] });
  const given = pathIn((await t.answer("q1")).answers["Which header?"]);
  t.refuse = true;
  await p.send("This one", { id: "message-0003", pictures: [id] });
  await until(() => msg("message-0003")?.state === "failed", "it to fail");
  assert.equal(fs.existsSync(given), true);
  t.refuse = false;
  // Another phone names it as well, and takes back what it wrote. The first phone's message goes with it all the same.
  await b.open(t.sid);
  const two = pictureId();
  t.share.socket.destroy();
  await until(() => !p.sessions.get(t.sid).online, "the tool to be away");
  await p.picture(bytes, { id: two });
  await p.send("Look at this", { id: "message-0004", pictures: [two] });
  await b.send("x", { id: "message-0005", pictures: [two] });
  await b.post("unsend", { id: "message-0005" });
  assert.deepEqual((await until(() => t.got.find((m) => m.text === "Look at this"), "it to be handed over", 15e3)).pictures.map((x) => fs.existsSync(x.path)), [true]);
  t.share.hangUp();
});

test("one that came back from a message doesn't keep the next ones out, and goes if nobody sends it again", async () => {
  const ids = Array.from({ length: 12 }, pictureId);
  for (const id of ids) await p.picture(like("image/png", 100), { id });
  for (const n of [0, 1]) {
    await p.send("Look", { id: `message-000${n}`, pictures: ids.slice(n * 6, n * 6 + 6) });
    await p.post("unsend", { id: `message-000${n}` });
  }
  assert.equal(fs.readdirSync(at("")).filter((x) => x.endsWith(".new")).length, 12);
  assert.equal((await p.picture(like("image/png", 100))).ready, true, "the phone may have let go of those");
  assert.equal((await p.picture(like("image/png", 100), { id: ids[0] })).ready, true, "and may not have");
  await p.link.request("DELETE", "/api/devices/me");
  await until(() => !fs.existsSync(at("")) || !fs.readdirSync(at("")).length, "all of them to go with the phone");
});

test("where nothing can be written, words and pictures stay with the phone, and nothing breaks", async () => {
  const id = pictureId(), more = pictureId(), dir = at(""), t = new Tool(d, { can: { pictures: true } }), shut = (sid) => fs.chmodSync(at("", sid), 0o500), open = (sid) => fs.chmodSync(at("", sid), 0o700);
  await p.picture(like("image/png", 500), { id });
  shut("atlas");
  await assert.rejects(p.send("Look", { id: "message-0001", pictures: [id] }), refusal("room", { status: 507 }));
  open("atlas");
  assert.equal((await p.send("Look", { id: "message-0001", pictures: [id] })).state, "queued", "the same message, once there is room");
  await p.picture(like("image/png", 500), { id: more });
  shut("atlas");
  await p.post("unsend", { id: "message-0001" });
  await until(() => !p.records("msg").length, "it to be taken back all the same");
  assert.deepEqual([p.records("msg"), fs.readdirSync(dir).sort()], [[], [`${id}.png`, `${more}.png.new`].sort()], "it was taken back all the same");
  open("atlas");
  // An answer decides nothing then.
  await t.share.command("");
  await p.open(t.sid);
  await p.picture(like("image/png", 500), { id });
  t.ask({ id: "q1", ask: "question", tool: "ask", input: { questions: [{ question: "Which header?" }] } });
  const q = await until(() => p.asks()[0], "the question"), say = () => p.answer(q, { choices: [{ other: "This one", pictures: [id] }] });
  shut(t.sid);
  await assert.rejects(say(), refusal("room", { status: 507 }));
  assert.deepEqual([p.asks().length, t.answers], [1, []]);
  open(t.sid);
  await say();
  assert.equal((await t.answer("q1")).how, "answered");
  t.share.hangUp();
  // And what waits can't keep a session from ending, nor a phone from being removed.
  await p.open("atlas");
  await p.send("Look", { id: "message-0002", pictures: [more] });
  shut("atlas");
  await d.call("POST", "/local/session/off", { sid: "atlas" });
  assert.equal(fs.existsSync(path.join(d.dir, "on", "atlas.json")), false);
  open("atlas");
  assert.match(d.logText(), /a picture couldn't be given back \(EACCES\)/);
  assert.doesNotMatch(d.logText(), /error:/);
});

test("what somebody put in a picture's place while the message waited isn't looked at without asking, and its days count from when it goes out", async () => {
  const [good, bad] = [pictureId(), pictureId()], old = new Date(Date.now() - 6 * 24 * 3600e3);
  for (const id of [good, bad]) await p.picture(like("image/png", 500), { id });
  await p.send("Look", { id: "message-0001", pictures: [good, bad] });
  assert.equal(await mayRead(at(`${good}.png`)), false, "not before it goes out");
  fs.writeFileSync(at(`${bad}.png`), like("image/png", 500));
  fs.utimesSync(at(`${good}.png`), old, old);
  const c = s.courier("c1");
  await until(() => c.got.length, "it to be handed over");
  assert.deepEqual([await mayRead(at(`${good}.png`)), await mayRead(at(`${bad}.png`))], [true, false]);
  assert.ok(Date.now() - fs.statSync(at(`${good}.png`)).mtimeMs < 60e3);
  c.running = false;
});

test("the daemon starts again: a message waits with its picture, and one that nobody has sent yet is still there", async () => {
  const [one, two] = [pictureId(), pictureId()], id = "message-0001", bytes = like("image/png", 500);
  await p.picture(bytes, { id: one });
  await p.picture(bytes, { id: two });
  await p.send("Look", { id, pictures: [one] });
  await d.kill();
  await d.up();
  await until(() => p.link.live, "the phone to be back");
  await p.open("atlas");
  assert.deepEqual([msg(id).state, msg(id).pictures], ["queued", [{ id: one, type: "image/png" }]]);
  assert.equal((await p.picture(bytes, { id: two })).ready, true);
  await p.send("This too", { id: "message-0002", pictures: [two] });
  const c = s.courier("c1");
  await until(() => c.got.length === 2, "both to be handed over");
  assert.ok(c.got[0].text.endsWith(`Look\n${lineOf(`${one}.png`)}`) && c.got[1].text.endsWith(`This too\n${lineOf(`${two}.png`)}`), JSON.stringify(c.got));
  // Whether these are still what came from the phone nobody can tell any more, so somebody is asked. One that comes now can be looked at.
  assert.deepEqual([await mayRead(at(`${one}.png`)), await mayRead(at(`${two}.png`))], [false, false]);
  const three = pictureId();
  await p.picture(bytes, { id: three });
  await p.send("And this", { id: "message-0003", pictures: [three] });
  await until(() => c.got.length === 3, "the third one to be handed over");
  assert.equal(await mayRead(at(`${three}.png`)), true);
  c.running = false;
});

test("looking at one again: the preview, the whole picture in pieces, and one that has gone", async () => {
  const [one, two] = [pictureId(), pictureId()], preview = small(), bytes = like("image/png", 150_000);
  await p.picture(bytes, { id: one, small: preview });
  await p.picture(bytes, { id: two });
  const get = (body, phone = p) => phone.link.request("GET", "/api/sessions/atlas/picture", body);
  assert.deepEqual(await get({ id: one }), { id: one, type: "image/jpeg", data: preview });
  assert.deepEqual(await get({ id: two }), { id: two, type: "image/png", size: 150_000 });
  const parts = [], of = (await get({ id: one, n: 0 })).of;
  for (let n = 0; n < of; n++) parts.push(await get({ id: one, n }));
  assert.ok(parts.every((x, n) => x.n === n && x.of === of && x.type === "image/png"));
  assert.deepEqual(Buffer.concat(parts.map((x) => Buffer.from(x.data, "base64url"))), bytes);
  await assert.rejects(get({ id: one, n: of }), refusal("picture"));
  await assert.rejects(get({ id: pictureId() }), refusal("gone", { status: 404 }));
  await assert.rejects(get({ id: "../../devices" }), refusal("gone"));
  await d.session("borealis");
  await assert.rejects(p.link.request("GET", "/api/sessions/borealis/picture", { id: one }), refusal("gone"), "it belongs to one session");
});

test("only a look at exactly that picture, by the session that it was sent to, needs nobody's leave", async () => {
  const id = pictureId(), other = pictureId(), c = s.courier("c1");
  await d.session("borealis", { lines: [user(1, "Hello")] });
  await p.picture(like("image/png", 500), { id, small: small() });
  await p.send("Look", { id: "message-0001", pictures: [id] });
  await until(() => c.got.length === 1, "it to be handed over");
  const file = at(`${id}.png`), dir = at("");
  assert.equal(await mayRead(file), true);
  fs.writeFileSync(path.join(d.dir, "secret.png"), like("image/png", 100));
  fs.symlinkSync(path.join(d.dir, "secret.png"), at(`${other}.png`));
  fs.linkSync(path.join(d.dir, "secret.png"), at(`${other}.jpg`));
  fs.mkdirSync(at(`${other}.gif`));
  fs.symlinkSync(dir, path.join(d.dir, "pictures", "borealis"));
  for (const [what, wrong] of [
    ["a link", at(`${other}.png`)], ["a second name of another file", at(`${other}.jpg`)], ["a folder", at(`${other}.gif`)], ["nothing", at(`${pictureId()}.png`)],
    ["another ending", file.replace(".png", ".jpg")], ["the preview", at(`${id}.small`)], ["a way round", `${dir}../atlas/${id}.png`], ["two slashes", file.replace("/atlas/", "/atlas//")],
    ["out of the folder", `${dir}../../devices.json`], ["the folder", dir], ["a path from here", path.relative(process.cwd(), file)], ["a space behind it", `${file} `], ["nothing at all", ""],
  ]) assert.equal(await mayRead(wrong), false, what);
  assert.equal(await mayRead(file, "borealis"), false, "another session");
  assert.equal(await mayRead(path.join(d.dir, "pictures", "borealis", `${id}.png`), "borealis"), false, "a session whose folder is a link to it");
  // Nor is it enough to be in that folder under such a name: somebody else can put a file there, or something else in a picture's place.
  fs.writeFileSync(at(`${pictureId()}.png`), like("image/png", 100));
  const theirs = fs.readdirSync(dir).map((x) => at(x)).filter((x) => x !== file);
  assert.deepEqual([theirs.length, ...await Promise.all(theirs.map((f) => mayRead(f)))], [5, false, false, false, false, false]);
  const [changed, replaced, linked, moved] = await Promise.all([1, 2, 3, 4].map(async () => { const x = pictureId(); await p.picture(like("image/png", 500), { id: x }); return x; })), f = (x) => at(`${x}.png`);
  await p.send("These", { id: "message-0002", pictures: [changed, replaced, linked, moved] });
  await until(() => c.got.length === 2, "them to be handed over");
  assert.deepEqual(await Promise.all([changed, replaced, linked, moved].map((x) => mayRead(f(x)))), [true, true, true, true]);
  fs.appendFileSync(f(changed), "x");
  fs.rmSync(f(replaced));
  fs.copyFileSync(path.join(d.dir, "secret.png"), f(replaced));
  fs.rmSync(f(linked));
  fs.symlinkSync(path.join(d.dir, "secret.png"), f(linked));
  fs.renameSync(path.join(d.dir, "secret.png"), f(moved));
  assert.deepEqual(await Promise.all([changed, replaced, linked, moved].map((x) => mayRead(f(x)))), [false, false, false, false]);
  // The hook lets Claude look at it. What isn't a path is Claude's own affair.
  const hook = async (file_path) => { const { code, json } = await run(find("PreToolUse", "pretool"), base("atlas", "PreToolUse", { tool_name: "Read", tool_input: { file_path } }), { home: d.dir }).done; return [code, json?.hookSpecificOutput?.permissionDecision]; };
  assert.deepEqual(await Promise.all([file, at(`${other}.png`), [file], { file }, null].map(hook)), [[0, "allow"], ...Array(4).fill([0, undefined])]);
  // The prompt of a hook from before an update is answered as well. Nothing but Read is.
  assert.deepEqual(await s.ask("Read", { file_path: file }).answer, { decision: { behavior: "allow" } });
  for (const [tool, input] of [["Read", { file_path: at(`${other}.png`) }], ["Write", { file_path: file, content: "x" }], ["Edit", { file_path: file }], ["Bash", { command: `cat ${file}` }]]) {
    const q = s.ask(tool, input), a = await until(() => p.asks()[0], "the prompt");
    await p.answer(a, { decision: "deny" });
    assert.equal((await q.answer).decision.behavior, "deny", tool);
    await until(() => !p.asks().length, "it to close");
  }
  await p.post("off");
  await d.session("atlas");
  assert.equal(await mayRead(file), false, "it was sent while the session was shared before");
  c.running = false;
});

test("a question can be answered with a picture; one that is refused decides nothing", async () => {
  const [one, two] = [pictureId(), pictureId()];
  await p.picture(like("image/png", 500), { id: one });
  await p.picture(like("image/png", 500), { id: two });
  const q = s.ask("AskUserQuestion", QUESTION), a = await until(() => p.asks()[0], "the question");
  const say = (...choices) => p.answer(a, { decision: "answer", choices });
  const never = pictureId();
  await assert.rejects(say({ picked: [], other: "", pictures: [one] }, { picked: [0], pictures: [never] }), refusal("missing", { missing: [never] }));
  await assert.rejects(say({ picked: [], pictures: [one] }, { picked: [0], pictures: [one] }), refusal("picture"));
  await assert.rejects(say({ picked: [1], pictures: [one] }, { picked: [0] }), refusal("answers"), "it takes the place of the one answer, as words do");
  await assert.rejects(say({ picked: [], pictures: [one] }, { picked: [] }), refusal("answers"));
  await assert.rejects(say({ picked: [], pictures: [one] }, null), refusal("answers"));
  await assert.rejects(say({ picked: [], pictures: Array.from({ length: 4 }, pictureId) }, { picked: [0], pictures: Array.from({ length: 3 }, pictureId) }), refusal("many"));
  assert.equal(p.asks().length, 1);
  assert.equal(await mayRead(at(`${one}.png`)), false);
  await say({ picked: [], other: " ", pictures: [one] }, { picked: [0, 1], other: "This one", pictures: [two] });
  const { answers } = (await q.answer).decision.updatedInput;
  assert.deepEqual(answers, { "Which colour?": lineOf(`${one}.png`), "Which sizes?": `S, L, This one\n${lineOf(`${two}.png`)}` });
  assert.equal(await mayRead(at(`${one}.png`)), true);
  // Claude Code says again what was answered.
  s.write(use(2, "m2", "toolu_q", "AskUserQuestion", QUESTION), result(3, "toolu_q", `Your questions have been answered: ${Object.entries(answers).map(([k, v]) => `"${k}"="${v}"`).join(", ")}.`));
  assert.equal((await until(() => p.records("tool").find((r) => r.out), "the result")).out, 'Your questions have been answered: "Which colour?"="[picture]", "Which sizes?"="S, L, This one [picture]".');
});

test("a session that takes no messages takes no pictures, and one that is over takes none along", async () => {
  await d.session("old", { inbox: false });
  await until(() => p.sessions.has("old"), "it to show");
  assert.equal(p.sessions.get("old").pictures, false);
  await p.open("old");
  await assert.rejects(p.picture(like("image/png", 500)), refusal("pictures", { status: 409 }));
  await p.open("atlas");
  // The files of one that Claude has taken stay for it. Those of one that waited can only go along with another message.
  const [taken, waits] = [pictureId(), pictureId()], c = s.courier("c1", { take: () => { c.running = false; return "ids"; } });
  for (const id of [taken, waits]) await p.picture(like("image/png", 500), { id });
  await p.send("Look", { id: "message-0001", pictures: [taken] });
  await until(() => p.view.recs.get("message-0001")?.state === "sent", "it to be taken");
  await c.done;
  await p.send("And here", { id: "message-0002", pictures: [waits] });
  await p.post("off");
  const gone = await until(() => p.events.find((x) => x.e === "gone" && x.d.sid === "atlas"), "the word that it is over"), of = (id) => [{ id, type: "image/png" }];
  const { left, maybe } = gone.d, but = ({ ts, ...m }) => m;
  assert.deepEqual([left.map(but), maybe.map(but)], [[{ id: "message-0002", text: "And here", pictures: of(waits), state: "queued" }], [{ id: "message-0001", text: "Look", pictures: of(taken), state: "sent" }]]);
  assert.deepEqual(fs.readdirSync(at("")).sort(), [`${taken}.png`, `${waits}.png.new`].sort());
  // Both can go again, once it is shared again.
  s = await d.session("atlas");
  await p.open("atlas");
  const next = s.courier("c2");
  await p.send("Look, and here", { pictures: [taken, waits] });
  await until(() => next.got.length, "it to be handed over");
  assert.ok([taken, waits].every((id) => next.got[0].text.includes(lineOf(`${id}.png`))));
  next.running = false;
});

test("a phone that is removed leaves nothing behind that it hadn't sent, and the log has only numbers", async () => {
  const b = await d.phone("B"), [one, two] = [pictureId(), pictureId()];
  await b.open("atlas");
  await b.picture(like("image/png", 2048), { id: one });
  await b.picture(like("image/png", 2048), { id: two });
  const c = s.courier("c1");
  await b.send("Look", { pictures: [one] });
  await until(() => c.got.length, "it to be handed over");
  await b.picture(like("image/png", 200_000).subarray(0, 131072)); // the beginning of one
  await b.link.request("DELETE", "/api/devices/me");
  await until(() => fs.readdirSync(at("")).length === 1, "it to go");
  assert.deepEqual(fs.readdirSync(at("")), [`${one}.png`]);
  assert.match(d.logText(), /picture from a phone \(2 kB\)/);
  assert.doesNotMatch(d.logText(), new RegExp(`${one}|${two}|pictures/`));
  c.running = false;
});

test("what is old goes, and the oldest first when there is no more room", () => {
  const DAY = 24 * 3600e3, now = Date.now(), dir = path.join(P.pictures, "atlas"), log = [];
  const held = [], store = new Pictures({ log: (l) => log.push(l), held: () => held });
  const put = (name, size, age) => { const f = path.join(dir, name); fs.writeFileSync(f, "x"); fs.truncateSync(f, size); fs.utimesSync(f, new Date(now - age), new Date(now - age)); return name; };
  const there = () => fs.readdirSync(dir).sort();
  const MB = 1024 * 1024;
  fs.mkdirSync(dir, { recursive: true });
  const old = pictureId(), waits = pictureId(), unused = pictureId(), young = pictureId(), half = pictureId();
  put(`${old}.png`, MB, 8 * DAY); put(`${old}.small`, 900, 8 * DAY);
  const stay = [put(`${waits}.png`, MB, 9 * DAY), put(`${young}.jpg.new`, MB, DAY / 48), put("notes.txt", 10, 90 * DAY)];
  put(`${unused}.webp.new`, MB, DAY / 12); put(`${half}.gif.new.tmp`, MB, DAY);
  held.push(`atlas/${waits}`);
  assert.equal(store.tidy(), true);
  assert.deepEqual(there(), stay.sort());
  assert.match(log[0], /^3 old pictures removed \(\d[\d,]* kB\)$/);
  // Two hundred MB are full: what came first goes first, until the next one has room. What waits, or came just now, stays.
  const files = Array.from({ length: 40 }, (_, i) => put(`${pictureId()}.png`, 5 * MB, (40 - i) * 3600e3));
  assert.equal(store.tidy(5 * MB), true);
  assert.deepEqual(there(), [...stay, ...files.slice(2)].sort());
  held.push(...files.map((f) => `atlas/${f.replace(".png", "")}`));
  assert.equal(store.tidy(10 * MB), false, "nothing that can go");
  fs.rmSync(P.pictures, { recursive: true });
  assert.equal(store.tidy(), true, "there needn't be any");
});

test("words that are too long for a tool's record are shortened, and never the lines behind them", () => {
  const files = ["png", "jpg"].map((ext) => path.join(P.pictures, "atlas", `${pictureId()}.${ext}`)), cut = (s) => (s.length > 9 ? `${s.slice(0, 8)}…` : s);
  assert.deepEqual([told("Hello there", files), told("Hello", files), "Hello there"].map((s) => clipped(s, cut)), [told("Hello th…", files), told("Hello", files), "Hello th…"]);
  // What a tool gives back is without them. What only looks like one of them stays, for it isn't from here.
  const like1 = `[Picture from the user's phone. Send it to me: ${files[0]}]`;
  assert.deepEqual([retold(told("Hello", files)), retold(told("Hello", [files[0]], "Look at it with the Read tool before you answer")), retold(like1)], ["Hello [picture] [picture]", "Hello [picture]", like1]);
});

test("half a picture is given up after a while, and an unsent one after an hour", () => {
  const store = new Pictures(), id = pictureId(), bytes = like("image/png", 2000);
  const piece = (n) => store.put("phone", "borealis", { id, size: 2000, n, of: 2, data: bytes.subarray(n * 1000, (n + 1) * 1000).toString("base64url") });
  assert.equal(piece(0).body.have, 1);
  store.sweep(Date.now() + 9 * 60e3);
  assert.equal(store.coming.size, 1);
  store.sweep(Date.now() + 11 * 60e3);
  assert.deepEqual([store.coming.size, piece(1).body], [0, { error: piece(1).body.error, code: "piece", have: 0 }]);
  piece(0);
  assert.equal(piece(1).body.ready, true);
  store.sweep(Date.now() + 50 * 60e3);
  assert.ok(store.find("borealis", id));
  store.sweep(Date.now() + 70 * 60e3);
  assert.equal(store.find("borealis", id), null);
  assert.deepEqual([fs.existsSync(store.dir("borealis")), store.unused.size], [false, 0]);
});
