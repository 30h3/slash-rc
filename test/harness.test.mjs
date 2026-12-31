// Tools other than Claude Code: what an adapter says over its connection (docs/harness.md), and what a phone makes of it.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { Core } from "../lib/core.mjs";
import { serveLine } from "../lib/harness/line.mjs";
import { harmless } from "../lib/harness/typed.mjs";
import { DEFAULTS, ensureHome } from "../lib/paths.mjs";
import { told } from "../lib/pictures.mjs";
import { stateOf } from "../web/list.js";
import { outcome, wentOn } from "../web/words.js";
import { Daemon, sleep, tempDir, until } from "./support/daemon.mjs";
import { like, pictureId, png } from "./support/pictures.mjs";
import { HARNESS, Tool as Any } from "./support/tool.mjs";

ensureHome();
let d;
const shares = [];
class Tool extends Any {
  constructor(more) { super(d, more); shares.push(this.share); }
}
test.before(async () => { d = await Daemon.start(); });
test.after(async () => { for (const x of shares) x.hangUp(); await d.stop(); });

const RUN = { ask: "permission", tool: "shell", input: { command: "npm test" } };

async function shared(more) {
  const t = new Tool(more);
  await t.share.command("");
  const p = await d.phone("Phone");
  await p.open(t.sid);
  return { t, p };
}
// The next prompt on this phone that no test has dealt with yet.
const seen = new Set();
async function prompt(p, what = () => true) {
  const r = await until(() => p.asks().find((x) => !seen.has(x.id) && what(x)), "the prompt");
  seen.add(r.id);
  return r;
}

test("nothing is shared until a person types /slash-rc; then a code is shown while no phone is paired", async () => {
  const t = new Tool();
  await t.share.connect();
  t.share.shared = true; // even if an adapter thinks so
  t.share.put({ kind: "user", id: "u1", text: "hello" });
  await until(() => t.ended, "to be told");
  assert.equal((await d.call("GET", "/local/status")).sessions.length, 0);

  t.recs = [{ kind: "user", id: "u1", text: "Run the tests", ts: "2026-12-26T10:00:00Z" }, { kind: "assistant", id: "a1", text: "**Done.**" }];
  const said = await t.share.command("");
  assert.match(said.lines[0], /^Remote control is on for this session\. \/slash-rc off turns it off\.$/);
  assert.match(said.lines[1], /on the same Wi-Fi/);
  assert.match(said.qr, /[▀▄█]/);
  assert.match(said.link, /^http:\/\/.+\/#p=\S{20,}$/, "for a tool that draws the code itself");
  assert.ok(said.expires > Date.now());
  const p = await d.phone("Phone");
  assert.deepEqual(p.sessions.get(t.sid).harness, { ...HARNESS, command: "/slash-rc" });
  const again = await t.share.command("on");
  assert.match(again.lines[0], /already on/);
  assert.match(again.lines[1], /^Open http:/);
  assert.equal(again.qr, undefined, "no code once a phone is paired");
  assert.match((await t.share.command("status")).lines.join("\n"), /on for this session, at home\.\nAt home: http.*1 phone paired/);
  assert.match((await t.share.command("cloud")).lines[0], /isn't set up on this computer/);
  assert.match((await t.share.command("nonsense <b>")).lines[0], /There is no "nonsense <b>"/);
  assert.match((await t.share.command("confirm 123456")).lines[0], /Nobody is waiting to be let in/);
  assert.match((await t.share.command("slack")).lines[0], /^(Slack isn't set up on this computer|This version of slash-rc doesn't come with Slack)/);
  assert.match((await t.share.command("pair")).qr, /[▀▄█]/);

  assert.deepEqual((await t.share.command("off")).lines, ["Remote control is off for this session."]);
  assert.equal(t.ended, "turned off with /slash-rc");
  assert.equal((await d.call("GET", "/local/status")).sessions.length, 0);
  // If it can't be written down that it's off.
  const folder = path.join(d.dir, "on"), next = new Tool();
  await next.share.command("on");
  fs.chmodSync(folder, 0o500); // first, or the daemon could put a new file in the place of the one that can't be written to
  fs.chmodSync(path.join(folder, `${next.sid}.json`), 0o400);
  const off = await next.share.command("off").finally(() => fs.chmodSync(folder, 0o700));
  assert.deepEqual([off.lines[0], /^That couldn't be written down, though\. Is the disk full\? It would be on again after a restart/.test(off.lines[1]), next.ended], ["Remote control is off for this session.", true, "turned off with /slash-rc"]);
  assert.equal((await next.share.command("off")).lines.length, 1);
});

// An adapter asks harmless() whether anybody may have this done, or only a person. The daemon must not read more into the same words.
test("what counts as harmless shares nothing and lets nobody in, however it is written", async () => {
  const far = " ".repeat(300);
  for (const text of ["off", " OFF ", "stop", "status", "cloud off", "slack status", "telegram\toff", "off pair", "status on", "\u200boff"]) assert.equal(harmless(text), true, JSON.stringify(text));
  const others = ["", "on", "pair", "pair off", "pair status", "on off", "on stop", "confirm 123456", "confirm off", "cloud", "cloud pair", "cloud on off", `cloud${far}off`, `slack${far}status`, `pair${far}off`, "o\u200bff", "o\u0000ff", "nonsense off"];
  for (const text of others) assert.equal(harmless(text), false, JSON.stringify(text));

  const t = new Tool();
  for (const text of ["off", "stop", "status", "cloud off", "slack status", "off pair", "status on", `off${far}pair`, `status${far}on`, "\u200boff", "off\u0000pair"]) {
    assert.equal(harmless(text), true, JSON.stringify(text));
    const said = await t.share.command(text);
    assert.ok(!said.qr && !said.link && !said.page, `a code for ${JSON.stringify(text)}`);
    assert.equal((await d.call("GET", "/local/status")).sessions.length, 0, `shared by ${JSON.stringify(text)}`);
  }
});

test("the conversation: records, a tool's output, and the state of the turn", async () => {
  const { t, p } = await shared();
  t.share.turn("began");
  t.say({ kind: "user", id: "u1", text: "Run the tests", via: "terminal" });
  t.say({ kind: "tool", id: "t1", name: "shell", input: { command: "npm   test" }, state: "running" });
  await until(() => p.sessions.get(t.sid).state === "working" && p.records("tool").length, "the call");
  assert.deepEqual([p.records("tool")[0].summary, p.records("tool")[0].state], ["npm test", "running"]);
  t.say({ kind: "tool", id: "t1", name: "shell", input: { command: "npm   test" }, state: "done", out: "x".repeat(5000) });
  t.say({ kind: "assistant", id: "a1", text: "All pass." });
  t.say({ kind: "turn", id: "e1", ms: 4200, helpers: true });
  t.share.turn("done");
  await until(() => p.sessions.get(t.sid).state === "idle" && p.records("turn").length, "the end of the turn");
  assert.deepEqual([p.records("turn")[0].ms, p.records("turn")[0].helpers], [4200, true]);
  const call = p.records("tool")[0];
  assert.deepEqual([call.out.length, call.more, call.input], [600, 4400, undefined]);
  const full = await p.link.request("GET", `/api/sessions/${t.sid}/output`, { id: "t1" });
  assert.equal(full.output.length, 5000);
  assert.match(full.input, /npm {3}test/);
  await until(() => p.notices().includes("done"), "the note that it is done");
  t.share.about({ title: "a better title" });
  await until(() => p.sessions.get(t.sid).title === "a better title", "the title");
  // Told again, whole and shorter: only what differs changes.
  t.recs = [t.recs[0], { kind: "assistant", thought: true, id: "th1", text: "x".repeat(7000) }, { kind: "note", id: "n1", text: "Summarized." }];
  t.share.say({ t: "all", recs: t.recs });
  await until(() => p.records("note").length, "the new version");
  assert.deepEqual(p.records().map((r) => r.id), ["u1", "th1", "n1"]);
  const [thought] = p.records("assistant");
  assert.deepEqual([thought.thought, thought.text.length < 6100], [true, true], "marked as a thought, and not all of a long one");
});

test("a phone's message reaches the session once, and leaves the waiting line when the conversation has it", async () => {
  const { t, p } = await shared();
  await p.send("Also the linter");
  const m = await until(() => t.got[0], "the message");
  assert.deepEqual([m.text, m.by], ["Also the linter", "Phone"]);
  await until(() => p.records("msg")[0]?.state === "sent", "the receipt");
  assert.equal(p.sessions.get(t.sid).state, "working");
  t.say({ kind: "user", id: "u9", text: "Also the linter (rewritten by the tool)", via: "phone", msg: m.id });
  await until(() => p.records("user").length && !p.records("msg").length, "the message in the conversation");
  assert.equal(p.records("user")[0].msg, undefined);
  t.refuse = true;
  await p.send("And this");
  await until(() => p.records("msg")[0]?.state === "failed", "the refusal");
  assert.equal(t.got.length, 1);
});

// The daemon of these tests runs in a process of its own, with a home of its own.
const kept = (t, id, ext = "png") => path.join(d.dir, "pictures", t.sid, `${id}.${ext}`);
async function picture(p, type) {
  const id = pictureId();
  await p.picture(like(type || "image/png", 700), { id });
  return id;
}

test("pictures go along with a message as files, and come back to the phone in the conversation, however the tool names them", async () => {
  const { t, p } = await shared({ can: { pictures: true } }), now = (id) => { const { text, pictures } = p.view.recs.get(id); return [text, pictures]; };
  assert.equal("pictures" in p.sessions.get(t.sid), false);
  const [one, two] = [await picture(p), await picture(p, "image/jpeg")], both = [{ id: one, type: "image/png" }, { id: two, type: "image/jpeg" }];
  await p.send("Like this", { pictures: [one, two] });
  const m = await until(() => t.got[0], "the message");
  assert.deepEqual([m.text, m.pictures], ["Like this", [{ path: kept(t, one), type: "image/png" }, { path: kept(t, two, "jpg"), type: "image/jpeg" }]]);
  for (const x of m.pictures) assert.equal(fs.statSync(x.path).size, 700);
  const others = ["/etc/hosts", "hosts.png", `${one}.png.new`, `${kept(t, one)}.new`, path.join(d.dir, "config.json"), path.join(d.dir, "pictures", t.sid, "..", "..", `${one}.png`), 7, null];
  t.say({ kind: "user", id: "u1", text: m.text, pictures: [...m.pictures.map((x) => x.path), ...others], via: "phone", msg: m.id });
  await until(() => p.view.recs.has("u1") && !p.records("msg").length, "the message in the conversation");
  assert.deepEqual(now("u1"), ["Like this", both]);

  await p.send("", { pictures: [await picture(p)] });
  const alone = await until(() => t.got[1], "a picture without a word");
  assert.deepEqual([alone.text, alone.pictures.length], ["", 1]);
  // A tool that takes nothing but words: the lines are for its model, and neither they nor the paths are for a phone.
  t.say({ kind: "user", id: "u2", text: told("y".repeat(20_000), m.pictures.map((x) => x.path)), via: "phone" });
  t.say({ kind: "tool", id: "t1", name: "ask", input: {}, out: `They said: ${told("Blue", [kept(t, one)])} and nothing else.` });
  await until(() => p.view.recs.has("t1"), "what the tool said");
  assert.deepEqual([now("u2"), p.view.recs.get("t1").out], [["y".repeat(20_000), both], "They said: Blue [picture] and nothing else."]);
  // One that keeps copies of its own knows them by their names. And where a tool can't say whose words these are, the lines do.
  t.say({ kind: "user", id: "u3", text: "By name", pictures: [`${one}.png`, `${two}.jpg`], via: "phone" });
  t.say({ kind: "user", id: "u4", text: told("Go on", [kept(t, one)]) });
  await until(() => p.view.recs.has("u4"), "both");
  assert.deepEqual([now("u3"), now("u4"), p.view.recs.get("u4").via], [["By name", both], ["Go on", both.slice(0, 1)], "phone"]);
});

test("what a tool sends and what its steps look at: by path or as bytes, and as what was there before once it has said so", async () => {
  const { t, p } = await shared({ can: { pictures: true } }), dir = tempDir(), at = (name, bytes) => { fs.writeFileSync(path.join(dir, name), bytes); return path.join(dir, name); };
  const [one, two, three] = [png(30, 20), png(40, 20), png(50, 20)], b64 = (b) => b.toString("base64"), rec = (id) => p.view.recs.get(id);
  const get = async (id, sid = t.sid) => (await p.link.request("GET", `/api/sessions/${sid}/picture`, { id, n: 0 })).data;
  const phones = await picture(p), report = at("report.md", "# Done");
  // A file and a page may stand by themselves, without a step before them.
  t.say({ kind: "shown", id: "s1", text: "All done", files: [{ path: report }, { data: b64(one), name: "home.png" }, { path: "report.md" }, 7], ts: "2026-01-05T09:00:00Z" });
  t.say({ kind: "shown", id: "s2", page: { title: "Launch page", url: "https://example.org/a b", what: "Report", again: 1 } });
  t.say({ kind: "tool", id: "t1", name: "shot", input: {}, pictures: [{ data: b64(two), type: "image/png" }, { data: "" }, { path: at("c.png", three) }, { data: b64(Buffer.from("no picture")) }] });
  t.say({ kind: "user", id: "u1", text: "Like these", pictures: [kept(t, phones), { path: kept(t, phones) }, { data: b64(three) }] });
  await until(() => rec("u1") && rec("s1").files[1].w && rec("t1").pictures?.length === 2, "all of it");
  assert.deepEqual([rec("s1").text, rec("s1").files.map((f) => [f.name, f.type, f.w ?? f.size]), rec("s2").page], ["All done", [["report.md", "text/markdown", 6], ["home.png", "image/png", 30]], { title: "Launch page", url: "https://example.org/a%20b", what: "Report", again: true }]);
  assert.deepEqual([rec("t1").pictures.map((x) => x.w), rec("u1").pictures.map((x) => x.w ?? x.id), rec("u1").via], [[40, 50], [phones, phones, 50], "terminal"]);
  const ids = [rec("s1").files[0].id, rec("s1").files[1].id, rec("t1").pictures[0].id, rec("t1").pictures[1].id, rec("u1").pictures[2].id], all = [Buffer.from("# Done"), one, two, three, three].map((b) => b.toString("base64url"));
  fs.writeFileSync(report, "# Something else");
  assert.deepEqual(await Promise.all(ids.map((id) => get(id))), all);
  // It says everything again when it comes back, but needn't bring the bytes with it. Places count, whatever stands there.
  const said = ["s1", "s2", "t1", "u1"].map((id) => { const { c, o, ...r } = rec(id); return r; });
  Object.assign(t.recs.find((r) => r.id === "s1"), { files: [{ again: true, name: "report.md" }, { again: true, name: "home.png" }] });
  Object.assign(t.recs.find((r) => r.id === "t1"), { pictures: [{ again: true }, { data: "" }, { again: true }, { again: true }] });
  Object.assign(t.recs.find((r) => r.id === "u1"), { pictures: [kept(t, phones), { path: kept(t, phones) }, { again: true }] });
  await d.kill();
  await d.up();
  await until(() => p.link.live && p.sessions.get(t.sid)?.online, "both to be back", 20e3);
  await p.open(t.sid);
  await until(() => rec("u1") && rec("s1").files[1]?.w && rec("t1").pictures?.length === 2 && rec("u1").pictures.length === 3, "what was there before");
  assert.deepEqual(["s1", "s2", "t1", "u1"].map((id) => { const { c, o, ...r } = rec(id); return r; }), said);
  assert.deepEqual(await Promise.all(ids.map((id) => get(id))), all);
});

test("many bytes in one line get to the disk, and what comes behind them to the phone", async () => {
  const { t, p } = await shared(), big = 1.5 * 1024 * 1024, recs = Array.from({ length: 4 }, (_, i) => ({ kind: "tool", id: `b${i}`, name: "shot", input: {}, pictures: [{ data: like("image/jpeg", big).toString("base64") }] }));
  t.share.say({ t: "all", recs });
  t.say({ kind: "note", id: "n1", text: "After that" });
  await until(() => p.view.recs.has("n1"), "what came after it", 15e3);
  const dir = path.join(d.dir, "shown", t.sid), whole = String(Array(4).fill(big));
  assert.equal(String(p.records("tool").map((r) => r.pictures[0].size)), whole);
  await until(() => String(fs.readdirSync(dir).map((f) => fs.statSync(path.join(dir, f)).size)) === whole, "all of them to be there");
});

test("nothing more is read from a tool until the many bytes that it has sent in one line are on the disk", async (t) => {
  const got = [], s = { scopes: {}, driver: { names: HARNESS, key: "k", attach(conn) { this.conn = conn; }, detach() {}, take: (m) => got.push(m.t) } };
  let written;
  const core = { get: () => s, turnOn: () => s, knowProcess() {}, shown: { kept: () => new Promise((r) => { written = r; }) } }, at = path.join(tempDir(), "s");
  const server = net.createServer((socket) => serveLine(socket, null, { core, version: "test" }));
  await new Promise((r) => { server.listen(at, r); });
  const tool = net.connect(at), say = (m) => tool.write(`${JSON.stringify(m)}\n`);
  t.after(() => { tool.destroy(); server.close(); });
  say({ t: "hello", sid: "atlas", key: "k", harness: HARNESS });
  say({ t: "many", data: "x".repeat(2 * 1024 * 1024) });
  await until(() => written, "them to be taken in");
  say({ t: "more" }); // what comes in one piece with the end of that line is read with it: this comes later
  await sleep(100);
  assert.deepEqual(got, ["many"]);
  written();
  await until(() => got.includes("more"), "the rest");
});

test("a long conversation is said again as far as it fits: its latest records, and the bytes of the latest pictures", async () => {
  const { t, p } = await shared(), MB = 1024 * 1024, shot = (id, size) => ({ kind: "tool", id, name: "shot", input: {}, pictures: [{ data: like("image/jpeg", size).toString("base64"), name: `${id}.jpg` }] });
  const back = async (id, what) => {
    const { epoch } = p.view;
    t.share.socket.destroy();
    await until(() => p.view.epoch !== epoch || t.share.socket, what, 15e3);
    t.say({ kind: "note", id, text: "It is back" });
    await until(() => p.view.recs.has(id), what, 15e3);
  };
  for (let i = 0; i < 4; i++) t.say(shot(`s${i}`, 6 * MB)); // 8 MB each, as text
  t.say(shot("s4", 19 * MB)); // never fits
  await until(() => p.view.recs.has("s4"), "all of them", 15e3);
  await back("n1", "all of it again");
  assert.deepEqual(t.recs.slice(0, 5).map(({ pictures: [{ data, ...e }] }) => [e, !!data]), ["s0", "s1", "s2", "s3", "s4"].map((id, i) => [{ name: `${id}.jpg`, ...(i % 4 ? {} : { again: true }) }, !!(i % 4)]), "it holds on to no more than that itself");
  assert.deepEqual(p.records("tool").map((r) => r.pictures?.[0].size), [...Array(4).fill(6 * MB), undefined]);
  for (let i = 0; i < 4; i++) t.say({ kind: "assistant", id: `a${i}`, text: "x".repeat(1e6) });
  await back("n2", "the end of it");
  assert.deepEqual(p.records().map((r) => r.id), ["a2", "a3", "n2"]);
});

test("a tool that asks before it reads: a look at a picture that was just sent to it needs nobody's leave, and nothing else gets through with that", async () => {
  const { t, p } = await shared({ can: { pictures: true } }), other = await shared({ can: { pictures: true } }), unsent = await picture(p);
  await p.send("Look", { pictures: [await picture(p)] });
  const [{ path: file }] = (await until(() => t.got[0], "the message")).pictures, read = (id, more) => ({ id, ask: "permission", tool: "read", input: { path: file }, ...more });
  t.ask(read("r1", { reads: file }));
  assert.equal((await t.answer("r1")).how, "allowed");
  const theirs = kept(t, pictureId()), wrong = [
    {}, { reads: "/etc/hosts" }, { reads: `${path.dirname(file)}/../${t.sid}/${path.basename(file)}` }, { reads: [file] }, { reads: `${kept(t, unsent)}.new` }, { reads: theirs },
    { reads: file, ask: "plan", input: { plan: "Look" } },
  ];
  fs.copyFileSync(file, theirs); // somebody else put that there
  for (const [i, more] of wrong.entries()) t.ask(read(`w${i}`, more));
  other.t.ask(read("o1", { reads: file }));
  await until(() => p.asks().length === wrong.length && other.p.asks().length, "a card for each of these");
  assert.deepEqual([t.answers.length, other.t.answers.length], [1, 0]);
});

test("a question can be answered with a picture where the tool says that it can, and no such answer decides anything where it can't", async () => {
  const { t, p } = await shared({ can: { pictures: true } }), id = await picture(p);
  t.ask({ id: "p1", ask: "question", tool: "ask", input: { questions: [{ question: "Which colour?" }, { question: "How many?", pictures: false }] } });
  const q = await prompt(p);
  await assert.rejects(p.answer(q, { choices: [{ other: "Red" }, { other: "5", pictures: [id] }] }), (e) => e.code === "pictures" && /send the words alone/.test(e.message));
  await p.answer(q, { choices: [{ other: "Like this", pictures: [id] }, { other: "5" }] });
  const { answers, choices } = await t.answer("p1"), words = told("Like this", [kept(t, id)]);
  assert.deepEqual([answers, choices], [{ "Which colour?": words, "How many?": "5" }, [{ other: words }, { other: "5" }]]);
});

test("a tool that can't take pictures says so before anything is sent; and no message goes without the pictures it had", async () => {
  const { t, p } = await shared(), no = (e) => e.status === 409 && e.code === "pictures" && e.message === "This Example Tool can't take pictures from a phone.";
  assert.equal(p.sessions.get(t.sid).pictures, false);
  await assert.rejects(picture(p), no);
  await assert.rejects(p.send("Like this", { pictures: [pictureId()] }), no);

  const it = await shared({ can: { pictures: true } }), [one, two] = [await picture(it.p), await picture(it.p)];
  it.t.share.socket.destroy(); // its adapter is away for a moment
  await until(() => !it.p.sessions.get(it.t.sid).online, "it to be away");
  await it.p.send("Like these", { pictures: [one, two] });
  fs.rmSync(kept(it.t, one)); // by somebody at the computer
  await it.p.send("And be quick");
  await until(() => it.t.got.length, "what can go", 10e3);
  await until(() => it.p.records("msg").find((m) => m.text === "Like these")?.state === "failed", "the phone to hear of the other");
  assert.deepEqual([t.got, it.t.got.map((m) => [m.text, m.pictures])], [[], [["And be quick", undefined]]]);
  await it.p.send("Then like this", { pictures: [two] });
  await until(() => it.t.got.length === 2, "the one that is still there");

  await d.kill();
  await d.up();
  await until(() => it.p.link.live && it.p.sessions.has(it.t.sid), "the phone to be back", 15e3);
  assert.equal("pictures" in it.p.sessions.get(it.t.sid), false, "known before the adapter is back");
  assert.equal(p.sessions.get(t.sid)?.pictures ?? false, false);
});

test("what a step does, in the tool's words or ours; and for how long the turn has been running, also after a break", async () => {
  const { t, p } = await shared(), ms = () => p.sessions.get(t.sid).turn;
  t.say({ kind: "tool", id: "t1", name: "shell", input: { command: "npm test", description: "Run the tests" }, state: "done" });
  t.say({ kind: "tool", id: "t2", name: "shell", input: { command: "make" }, does: "Build\nit all", state: "done" });
  t.say({ kind: "tool", id: "t3", name: "shell", input: { command: "ls" }, state: "done" });
  await until(() => p.records("tool").length === 3, "the calls");
  assert.deepEqual(p.records("tool").map((r) => [r.does, r.summary]), [["Run the tests", "npm test"], ["Build it all", "make"], [undefined, "ls"]]);
  assert.equal(ms(), null);
  t.share.turn("began");
  t.busy = true;
  await until(() => ms() !== null, "the turn");
  assert.ok(ms() < 1000);
  await sleep(1200);
  t.share.turn("began"); // the same one, told again
  t.share.socket.destroy(); // and once more after a break
  await until(() => p.sessions.get(t.sid).state === "idle" || ms() >= 1200, "the news", 15e3);
  await until(() => ms() >= 1200, "the time since it really began", 15e3);
  t.share.turn("done");
  t.busy = false;
  await until(() => ms() === null, "the end");
  // An adapter that wasn't there when it began doesn't know, and one that says nothing about it means now.
  t.share.say({ t: "turn", is: "began", at: null });
  await until(() => p.sessions.get(t.sid).state === "working", "the next one");
  assert.equal(ms(), null);
  t.share.say({ t: "turn", is: "began" });
  await until(() => ms() !== null, "one that began just now");
  assert.ok(ms() < 1000);
  t.share.turn("done");
});

test("prompts: allow, allow for the session, deny, a plan and questions, each answered once", async () => {
  const { t, p } = await shared();
  t.ask({ ...RUN, id: "p1", cwd: "/work/atlas/api", agent: "reviewer" });
  const one = await prompt(p);
  assert.deepEqual([one.tool, one.input, one.cwd, one.agent, one.rule], ["shell", { command: "npm test" }, "/work/atlas/api", "reviewer", undefined]);
  await assert.rejects(p.answer(one, { decision: "session" }), (e) => e.status === 400 && /Example Tool offered no rule/.test(e.message));
  await p.answer(one, { decision: "allow" });
  assert.deepEqual(await t.answer("p1"), { t: "answer", id: "p1", how: "allowed", by: "Phone" });
  await until(() => p.view.recs.get(one.id).sure === false, "it to be sent, and not confirmed yet");
  t.share.settled("p1", "applied", "t1");
  t.say({ kind: "tool", id: "t1", name: "shell", input: { command: "npm test" }, state: "done", out: "ok" });
  await until(() => p.view.recs.get(one.id).sure && p.records("tool")[0]?.decided, "the confirmation");
  assert.deepEqual(p.records("tool")[0].decided, { how: "allowed", by: "Phone" });

  t.ask({ ...RUN, id: "p2", rule: "npm test *" });
  const two = await prompt(p);
  assert.equal(two.rule, "npm test *");
  await p.answer(two, { decision: "session" });
  assert.equal((await t.answer("p2")).how, "allowed-session");
  t.ask({ ...RUN, id: "p3" });
  await p.answer(await prompt(p), { decision: "deny" });
  assert.equal((await t.answer("p3")).how, "denied");
  t.ask({ id: "p4", ask: "plan", tool: "plan", input: { plan: "1. Look\n2. Leap" } });
  await p.answer(await prompt(p, (r) => r.ask === "plan"), { decision: "allow" });
  assert.equal((await t.answer("p4")).how, "allowed");

  // What can't be shown is news all the same, and can be refused from here. What it is about stays there, however long that is.
  t.ask({ id: "p0", ask: "permission", tool: "write", input: { content: "a\n".repeat(120e3) }, rule: "write *", unshown: true, notes: ["It replaces a file."] });
  const zero = await prompt(p);
  assert.deepEqual([zero.unshown, zero.cut, zero.input, zero.notes, p.sessions.get(t.sid).state], [true, undefined, null, ["It replaces a file."], "waiting"]);
  for (const decision of ["allow", "session"]) await assert.rejects(p.answer(zero, { decision }), /^Error: This request can't be shown here, so it can only be allowed at the computer\.$/);
  await p.answer(zero, { decision: "deny" });
  assert.equal((await t.answer("p0")).how, "denied");

  const questions = [{ question: "Which one?", options: [{ label: "A" }, { label: "B" }], other: false }, { question: "What name?" }];
  t.ask({ id: "p5", ask: "question", tool: "ask", input: { questions } });
  const q = await prompt(p, (r) => r.ask === "question");
  await assert.rejects(p.answer(q, { choices: [{ other: "C" }, { other: "x" }] }), (e) => e.status === 400, "nothing of one's own where that isn't offered");
  await p.answer(q, { choices: [{ picked: [1] }, { other: " atlas " }] });
  assert.deepEqual(await t.answer("p5"), { t: "answer", id: "p5", how: "answered", answers: { "Which one?": "B", "What name?": "atlas" }, choices: [{ picked: [1] }, { other: " atlas " }], by: "Phone" });

  // One that can't be shown needn't say what it asks. Nobody can refuse it from here either.
  t.ask({ id: "p6", ask: "question", tool: "sudo", unshown: true, notes: ["It needs a password."] });
  const only = await prompt(p, (r) => r.tool === "sudo");
  assert.deepEqual([only.input, only.notes, p.sessions.get(t.sid).state], [null, ["It needs a password."], "waiting"]);
  for (const [body, why] of [[{ choices: [{ other: "hunter2" }] }, /can only be answered at the computer/], [{ decision: "allow" }, /can only be answered at the computer/], [{ decision: "deny" }, /can't be denied/]]) await assert.rejects(p.answer(only, body), why);
  await p.answer(only, { decision: "leave" });
  assert.equal((await t.answer("p6")).how, "none");
  assert.equal(new Set(t.answers.map((a) => a.id)).size, t.answers.length, "one answer each");
});

test("an answer in one's own words gets there whole, up to the length of a message; a question can't be denied", async () => {
  const { t, p } = await shared(), questions = [{ question: "What happened?" }], most = `${"It says so. ".repeat(2000).slice(0, 19999)}!`;
  t.ask({ id: "p1", ask: "question", tool: "ask", input: { questions } });
  const q = await prompt(p);
  await assert.rejects(p.answer(q, { choices: [{ other: `${most}!` }] }), (e) => e.code === "long" && e.message === "That answer is too long (20,000 characters at most).");
  await assert.rejects(p.answer(q, { decision: "deny" }), (e) => e.code === "question" && e.message === "A question can't be denied in Example Tool. Answer it at the computer, or stop Example.");
  await p.answer(q, { choices: [{ other: most }] });
  const { answers, choices } = await t.answer("p1");
  assert.deepEqual([answers, choices], [{ "What happened?": most }, [{ other: most }]]);

  t.ask({ id: "p2", ask: "question", tool: "ask", input: { questions: [{ question: "Which one?", options: [{ label: "A", description: "x".repeat(210 * 1024) }, { label: "B" }] }] } });
  const long = await prompt(p);
  assert.equal(long.input, null);
  await assert.rejects(p.answer(long, { choices: [{ picked: [0] }] }), (e) => e.code === "cut" && /can only be answered at the computer/.test(e.message));
  await assert.rejects(p.answer(long, { decision: "deny" }), (e) => e.code === "question");
  await p.post("interrupt");
  assert.equal((await t.answer("p2")).how, "stopped");
});

test("a tool that doesn't wait for long says until when, and a phone can answer until then", async () => {
  const { t, p } = await shared();
  const until = Date.now() + 90e3;
  t.ask({ ...RUN, id: "p1", until: new Date(until).toISOString() });
  const { expires } = await prompt(p);
  assert.ok(Math.abs(expires - until) < 100, `${expires - until} ms away`);
  for (const [i, at] of [new Date(until + 24 * 3600e3).toISOString(), "in a minute", undefined].entries()) {
    t.ask({ ...RUN, id: `p${i + 2}`, until: at });
    const a = await prompt(p);
    assert.equal(a.expires - a.created, 3600e3, "never longer than this computer's own limit");
  }
  t.ask({ ...RUN, id: "p5", until: new Date(Date.now() - 5000).toISOString() });
  assert.equal((await t.answer("p5")).how, "none", "too late already");
});

test("answered in the tool first: it closes on the phone, and an answer that came second is corrected", async () => {
  const { t, p } = await shared();
  t.ask({ ...RUN, id: "p1" });
  const one = await prompt(p);
  t.share.settled("p1", "denied-computer");
  await until(() => p.view.recs.get(one.id)?.how === "denied-computer", "it to close");
  assert.deepEqual(await t.answer("p1"), { t: "answer", id: "p1", how: "none" });
  await assert.rejects(p.answer(one, { decision: "allow" }), (e) => e.code === "resolved");

  t.ask({ ...RUN, id: "p2" });
  const two = await prompt(p);
  await p.answer(two, { decision: "allow" });
  await t.answer("p2");
  t.share.settled("p2", "denied-computer");
  const now = await until(() => { const r = p.view.recs.get(two.id); return r.sure && r; }, "the correction");
  assert.deepEqual([now.how, now.by], ["denied-computer", undefined]);

  // Prompts that nobody answered: one fell because another was refused, two closed with the turn, without a word from the adapter.
  for (const [id, close, how] of [["p3", () => t.share.settled("p3", "stopped"), "stopped"], ["p4", () => t.share.turn("stopped"), "stopped"], ["p5", () => t.share.turn("done"), "computer"]]) {
    t.share.turn("began");
    t.ask({ ...RUN, id });
    const it = await prompt(p);
    close();
    assert.equal((await until(() => { const r = p.view.recs.get(it.id); return r?.state === "done" && r; }, "it to close")).how, how);
    assert.equal((await t.answer(id)).how, "none");
  }
});

test("a tool that stops waiting for an answer: the phone says that, and not that somebody closed it", async () => {
  const { t, p } = await shared();
  const closed = (it) => until(() => { const r = p.view.recs.get(it.id); return r.state === "done" && r.how !== "expired" && r.how !== "allowed" && r; }, "it to close");
  t.share.turn("began");
  t.say({ kind: "tool", id: "t1", name: "shell", input: { command: "npm test" }, state: "running" });
  t.ask({ ...RUN, id: "p1" });
  const one = await prompt(p);
  t.share.settled("p1", "timeout", "t1", 299.7);
  const { how, after, sure } = await closed(one);
  assert.deepEqual([how, after, sure, p.sessions.get(t.sid).state], ["timeout", 300, true, "working"], "it isn't open at the computer either");
  assert.deepEqual(p.records("tool")[0].decided, { how: "timeout" });
  assert.equal((await t.answer("p1")).how, "none");
  await assert.rejects(p.answer(one, { decision: "allow" }), (e) => e.code === "resolved" && e.data.how === "timeout");
  // Just before an answer from the phone, and after this computer had stopped waiting for one.
  t.ask({ ...RUN, id: "p2" });
  const two = await prompt(p);
  await p.answer(two, { decision: "allow" });
  t.share.settled("p2", "timeout", undefined, -5);
  assert.deepEqual([(await closed(two)).by, (await closed(two)).after], [undefined, undefined]);
  t.ask({ ...RUN, id: "p3", until: new Date(Date.now() + 100).toISOString() });
  const three = await prompt(p);
  await until(() => p.view.recs.get(three.id).how === "expired", "the time to be over");
  t.share.settled("p3", "timeout", undefined, 90);
  assert.deepEqual([(await closed(three)).after, p.sessions.get(t.sid).state], [90, "working"]);

  assert.deepEqual([outcome("timeout"), ...[undefined, 90, 300, 3600, 7200].map((s) => wentOn("Example", s))], ["Nobody answered in time", ...["", "waited 90 seconds, then ", "waited 5 minutes, then ", "waited 60 minutes, then ", "waited 2 hours, then "].map((s) => `Example ${s}went on without an answer`)]);
});

test("a prompt that the tool keeps to itself while a phone has it: it opens there for whoever comes to the computer", async () => {
  const { t, p } = await shared();
  t.ask({ ...RUN, id: "p1", agent: "reviewer", agentOnly: true, alone: true, notes: ["A link takes this to ~/elsewhere."] });
  const one = await prompt(p);
  assert.deepEqual([one.alone, one.agentOnly, one.notes], [true, true, ["A link takes this to ~/elsewhere."]]);
  t.share.settled("p1", "expired");
  assert.deepEqual(await t.answer("p1"), { t: "answer", id: "p1", how: "none" });
  assert.equal((await until(() => { const r = p.view.recs.get(one.id); return r.state !== "open" && r; }, "it to close")).how, "expired");
  await assert.rejects(p.answer(one, { decision: "allow" }), (e) => e.code === "resolved");
  t.share.settled("p1", "allowed-computer");
  await until(() => p.view.recs.get(one.id).how === "allowed-computer", "what came of it");
  // Somebody touches a key there just as the phone answers: that answer came too late, and what counts is what they say there.
  t.ask({ ...RUN, id: "p2", alone: true });
  const two = await prompt(p);
  await p.answer(two, { decision: "allow" });
  await t.answer("p2");
  t.share.settled("p2", "expired");
  await until(() => p.view.recs.get(two.id).how === "expired", "the phone to say that it is open there");
  assert.deepEqual([p.view.recs.get(two.id).by, p.sessions.get(t.sid).state], [undefined, "computer"]);
  t.share.settled("p2", "denied-computer");
  const now = await until(() => { const r = p.view.recs.get(two.id); return r.how !== "expired" && r; }, "what they say");
  assert.deepEqual([now.how, now.sure, now.by, p.sessions.get(t.sid).state], ["denied-computer", true, undefined, "idle"]);
});

test("a prompt that only the computer has: a phone says so, and is asked nothing", async () => {
  const { t, p } = await shared(), state = () => stateOf(p.sessions.get(t.sid));
  t.ask({ ...RUN, id: "p1", there: true });
  assert.deepEqual(await t.answer("p1"), { t: "answer", id: "p1", how: "none" });
  await until(() => state() === "mayAsk", "the phone to say so");
  assert.equal(p.sessions.get(t.sid).state, "working", "what an app says that doesn't know of this");
  const [r] = p.records("ask");
  assert.deepEqual([p.asks().length, r.state, r.how, r.input], [0, "done", "expired", undefined]);
  await assert.rejects(p.answer(r, { decision: "allow" }), (e) => e.code === "resolved");
  t.share.settled("p1", "allowed-computer");
  await until(() => p.view.recs.get(r.id).how === "allowed-computer" && state() !== "mayAsk", "what came of it");

  // Nobody but the person can answer a question, so that one is asked.
  t.ask({ id: "q1", ask: "question", tool: "ask", input: { questions: [{ question: "Which one?", options: [{ label: "A" }, { label: "B" }] }] }, there: true });
  await until(() => state() === "computer", "the phone to say that");
  t.share.settled("q1", "answered-computer");
  await until(() => state() !== "computer", "the end of it");

  // One that a phone had, and a key at the computer has taken there.
  t.ask({ ...RUN, id: "p2", alone: true });
  const two = await prompt(p);
  t.share.settled("p2", "there");
  await until(() => state() === "mayAsk" && p.view.recs.get(two.id).how === "expired", "the phone to say so");
  t.share.settled("p2", "computer");
  await until(() => state() !== "mayAsk", "the end of that");
});

test("Stop: open prompts are refused, and the tool says when it stops", async () => {
  const { t, p } = await shared();
  assert.equal((await p.post("interrupt")).how, "idle");
  t.share.turn("began");
  await until(() => p.sessions.get(t.sid).state === "working", "work");
  assert.equal((await p.post("interrupt")).how, "now");
  t.how = "next";
  t.ask({ ...RUN, id: "p1" });
  await prompt(p);
  assert.equal((await p.post("interrupt")).how, "next");
  assert.equal((await t.answer("p1")).how, "stopped");
  assert.equal(t.stops, 2);
  assert.deepEqual(t.heard, ["stop", "stopped", "stop"], "a refused prompt before the Stop that refuses it");
  t.how = "no";
  await assert.rejects(p.post("interrupt"), /^Error: The session can't be reached right now, so nothing was stopped\.$/);
  t.share.hangUp();
  await until(() => p.sessions.get(t.sid).online === false, "the adapter to be gone");
  await assert.rejects(p.post("interrupt"), (e) => e.code === "away");
});

test("the daemon restarts: the adapter comes back by itself, and nothing is allowed or sent by that", async () => {
  const { t, p } = await shared();
  t.share.turn("began");
  t.busy = true;
  t.say({ kind: "user", id: "u1", text: "Run the tests" });
  t.ask({ ...RUN, id: "p1" });
  const old = await prompt(p), { epoch } = p.view;
  await d.kill();
  t.say({ kind: "assistant", id: "a1", text: "said while it was away" });
  await d.up();
  await until(() => p.view.epoch !== epoch && p.records("assistant").length && p.asks().length, "the session to be back", 15e3);
  assert.deepEqual(p.records().filter((r) => r.kind !== "ask").map((r) => r.id), ["u1", "a1"]);
  assert.equal(p.sessions.get(t.sid).state, "waiting");
  assert.deepEqual([t.answers, t.got, t.ended], [[], [], null]);
  await assert.rejects(p.answer(old, { decision: "allow" }, { epoch }), (e) => e.code === "epoch");
  await p.answer(await prompt(p), { decision: "allow" });
  assert.equal((await t.answer("p1")).how, "allowed");
});

test("the tool goes: its prompts close; started again, the session isn't shared until somebody asks", async () => {
  const { t, p } = await shared();
  t.ask({ ...RUN, id: "p1" });
  await prompt(p);
  t.share.hangUp();
  await until(() => !p.asks().length && p.sessions.get(t.sid)?.online === false, "the prompt to close");
  const again = new Tool({ sid: t.sid });
  again.sid = t.sid;
  const hello = await again.share.connect();
  assert.equal(hello.shared, false);
  await until(() => !p.sessions.has(t.sid), "the phone to be told");
  await again.share.command("");
  await until(() => p.sessions.get(t.sid)?.online, "it to be shared again");

  // Shared from a second place while the first is still there: the newer one has it.
  const second = new Tool({ sid: t.sid });
  await second.share.command("");
  await until(() => again.ended, "the first to be told");
  assert.match(again.ended, /somewhere else/);
  assert.equal(second.ended, null);
  await p.post("off", {}).catch(() => {});
  await until(() => second.ended, "the end");
  assert.equal(second.ended, "turned off from a phone");
  assert.equal(second.share.socket, null, "and it hung up");
  second.share.end();
});

test("what is typed while the tool is only coming back doesn't end the sharing; shared again there, that one has it", async () => {
  const { t, p } = await shared(), on = () => p.sessions.get(t.sid);
  // The daemon was started again, and the tool only tries again in a while.
  const away = async () => { t.share.wait = 1500; t.share.socket.destroy(); await until(() => on()?.online === false, "it to be away"); };
  const typed = (more) => Object.assign(new Tool({ sid: t.sid, pid: process.ppid, ...more }), { sid: t.sid }); // most tools have a process for each of these
  await away();
  assert.match((await typed().share.command("status")).lines[0], /^Remote control is on/);
  await until(() => on()?.online, "the tool to be back");
  assert.equal(t.ended, null);
  await away();
  const again = typed();
  await again.share.command("");
  await until(() => t.ended, "the first to hear that it isn't shared there any more");
  assert.deepEqual([again.ended, on().online], [null, true]);
  again.say({ kind: "assistant", id: "a1", text: "from the second" });
  await until(() => p.records("assistant").length, "what it says");

  // The process that shared it has gone: then the session was started again.
  const over = spawn("true"), gone = typed({ pid: over.pid });
  await once(over, "exit");
  await gone.share.command("");
  await until(() => again.ended, "the second to hear it");
  gone.share.hangUp();
  await until(() => on()?.online === false, "it to be gone");
  assert.equal((await typed().share.connect()).shared, false);
  await until(() => !on(), "the end");
});

test("a session that ends while the connection is still being made isn't shared after that", async (t) => {
  const early = new Tool(), held = [], slow = net.createServer((c) => { c.on("error", () => {}).resume(); held.push(c); }), at = path.join(d.dir, "slow.sock");
  await new Promise((r) => { slow.listen(at, r); });
  t.after(() => { for (const c of held) c.destroy(); slow.close(); });
  // The daemon is only being started.
  let go;
  early.share.start = () => new Promise((r) => { go = r; });
  let asked = early.share.command("");
  await until(() => go, "it to begin");
  early.share.end();
  go();
  await assert.rejects(asked, /^Error: the session ended$/);
  // It is there, and takes its time.
  Object.assign(early.share, { start: async () => {}, sock: at });
  asked = early.share.command("");
  await until(() => held.length === 1, "the connection");
  early.share.end();
  await assert.rejects(asked, /^Error: the session ended$/);
  await until(() => held[0].destroyed, "it to hang up", 1000);
  // It was away, and is coming back.
  const { t: late } = await shared();
  late.share.sock = at;
  late.share.socket.destroy();
  await until(() => held.length === 2, "the next connection");
  late.share.end();
  await until(() => held[1].destroyed, "it to hang up", 1000);
  await sleep(700);
  assert.deepEqual([early, late].map((x) => [x.share.shared, x.share.socket, x.share.opening]), [[false, null, null], [false, null, null]]);
  assert.equal(held.length, 2, "nobody tries again");
  assert.ok(!(await d.call("GET", "/local/status")).sessions.some((s) => s.sid === early.sid));
  // What is typed after that counts.
  early.share.sock = d.sock;
  assert.match((await early.share.command("")).lines[0], /^Remote control is on/);
  assert.ok(early.share.shared);
});

test("two commands in a row: the connection that the first one leaves behind doesn't end the second", async (t) => {
  const it = new Tool(), ways = [], at = path.join(d.dir, "two.sock");
  const between = net.createServer({ allowHalfOpen: true }, (c) => {
    const to = net.connect(d.sock), first = ways[0]?.c;
    ways.push({ c, to });
    c.on("error", () => {}).on("data", async (x) => {
      if (first && /"t":"command"/.test(x)) { first.end(); await sleep(50); } // it closes only now, with the second command on its way
      to.write(x);
    });
    to.on("error", () => {}).on("data", (x) => c.write(x));
  });
  await new Promise((r) => { between.listen(at, r); });
  t.after(() => { it.share.hangUp(); for (const { c, to } of ways) { c.destroy(); to.destroy(); } between.close(); });
  it.share.sock = at;
  const [, said] = await Promise.all([it.share.command("status"), it.share.command("")]);
  assert.match(said.lines[0], /^Remote control is on/);
  assert.deepEqual([it.share.shared, ways.length], [true, 2]);
});

test("a session of another tool, or of Claude Code, can't be taken over", async () => {
  const { t } = await shared();
  const other = new Tool({ sid: t.sid, harness: { ...HARNESS, id: "other" } });
  await assert.rejects(other.share.command(""), /another tool has a session with this id/);
  await d.session("claude-one");
  const fake = new Tool({ sid: "claude-one" });
  await assert.rejects(fake.share.command(""), /another tool/);
  await assert.rejects(new Tool({ harness: { ...HARNESS, id: "claude" } }).share.command(""), /harness needs/);
  assert.equal(t.ended, null);
});

test("what makes no sense is refused in words, and harms nothing", async () => {
  const { t, p } = await shared();
  const raw = await new Promise((resolve) => {
    const s = net.connect(d.sock);
    const got = [];
    s.setEncoding("utf8");
    s.on("data", (x) => got.push(x));
    s.on("close", () => { s.gone = true; });
    s.on("error", () => {});
    s.write("GET /local/line HTTP/1.1\r\nHost: local\r\nConnection: Upgrade\r\nUpgrade: slash-rc/1\r\n\r\n", () => resolve({ s, text: () => got.join("") }));
  });
  raw.s.write('{"t":"put","rec":{}}\nnot json\n\n{"t":"hello","sid":"../../etc","harness":{"id":"x","app":"X"}}\n');
  await until(() => raw.text().split("\n").filter((l) => l.startsWith("{")).length === 3, "three answers");
  for (const re of [/say hello first/, /not JSON/, /sid is 1 to 80/]) assert.match(raw.text(), re);
  raw.s.write("x".repeat(33 * 1024 * 1024));
  await until(() => raw.s.gone, "it to be hung up on");

  const refused = [];
  const take = t.share.take.bind(t.share);
  t.share.take = async (m) => (m.t === "no" ? refused.push(m) : take(m));
  for (const m of [{ t: "put" }, { t: "put", rec: { kind: "user", id: 5, text: "x" } }, { t: "put", rec: { kind: "secret", id: "a" } }, { t: "turn", is: "sideways" }, { t: "ask", id: "q", ask: "question", input: {} }, { t: "ask", id: "w", ask: "wish" }, { t: "all" }, { t: "FIXTURE-WORD" }, null, 7, { t: "ask", ...RUN, id: "p9" }]) t.share.say(m);
  await until(() => refused.length === 10 && p.asks().length === 1, "ten refusals and one prompt");
  t.share.settled("p9", "sideways");
  t.share.settled("never asked", "applied");
  t.share.put({ kind: "user", id: "long", text: "y".repeat(50_000), via: "elsewhere", ts: "yesterday" });
  const r = await until(() => p.view.recs.get("long"), "the long one");
  assert.ok(r.text.length < 20_100);
  assert.deepEqual([r.via, r.ts], ["terminal", null]);
  t.share.put({ kind: "user", id: "c1", text: "Hello", via: "chat" });
  assert.equal((await until(() => p.view.recs.get("c1"), "one from a chat app")).via, "chat");
  await sleep(50);
  assert.equal(p.asks().length, 1);
  assert.doesNotMatch(d.logText(), /FIXTURE|error/);
});

test("a prompt left to the computer closes when it is answered there, however late, or when the tool has gone", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const dev = { id: "a", name: "a", via: "lan" }, core = new Core({ config: structuredClone(DEFAULTS), devices: { lan: { all: [dev], public: (d) => d } } });
  for (const agent of [undefined, "helper"]) {
    const s = core.turnOn({ sid: `late-${agent}`, harness: HARNESS }, "lan"), line = s.driver, conn = { say() {} };
    t.after(() => core.turnOff(s.sid));
    const left = async (id) => {
      line.take({ t: "turn", is: "began" });
      line.take({ t: "ask", id, ask: "permission", tool: "shell", input: { command: "make" }, agent });
      const a = [...s.asks.values()].at(-1);
      core.settle(s, a, "left");
      await a.result;
      assert.equal(core.summary(s).state, "computer");
      return a;
    };
    line.attach(conn);
    line.take({ t: "all", recs: [] });
    const a = await left("p1");
    for (let i = 0; i < 25; i++) t.mock.timers.tick(60e3);
    line.take({ t: "settled", id: "p1", how: "allowed-computer" });
    assert.deepEqual([core.summary(s).state, a.how], ["working", "allowed-computer"]);
    const b = await left("p2");
    line.detach(conn);
    assert.deepEqual([core.summary(s).state === "computer", b.how], [false, "computer"]);
  }
});
