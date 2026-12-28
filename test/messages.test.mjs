// Messages from a phone reach the session once, or say that they may not have.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Daemon, sleep, until } from "./support/daemon.mjs";
import { fromInbox, user } from "./support/transcripts.mjs";

let d, s, p;
test.beforeEach(async () => {
  d = await Daemon.start();
  s = await d.session("atlas", { lines: [user(1, "Hello")] });
  p = await d.phone("A");
  await p.open("atlas");
});
test.afterEach(() => d.stop());

const msg = (id) => p.view.recs.get(id);

test("a message waits for the session, is handed over once, and becomes part of the conversation", async () => {
  const id = "message-0001";
  assert.equal((await p.send("Run the linter too", { id })).state, "queued");
  await until(() => msg(id)?.state === "queued", "it to show as waiting");
  assert.equal((await p.send("Run the linter too", { id })).again, true, "the same request again is the same message");
  const c = s.courier("c1");
  await until(() => msg(id)?.state === "sent", "it to be handed over");
  assert.equal(c.got.length, 1);
  assert.match(c.got[0].text, new RegExp(`^\\[phone ${s.nonce}\\]\\[[0-9a-f]{6}\\] Run the linter too$`));
  assert.equal((await p.send("Run the linter too", { id })).again, true);
  s.write(fromInbox(2, c.got[0].text));
  await until(() => !msg(id), "the waiting copy to go");
  assert.equal(p.records("user").filter((r) => r.via === "phone" && r.text === "Run the linter too").length, 1);
  assert.equal((await p.send("Run the linter too", { id })).again, true, "even now");
  await sleep(100);
  assert.equal(c.got.length, 1);
  c.running = false;
});

// Claude Code drops a message that is the same as the one before it, for half a minute: "go on" twice in a row, or two times "yes".
test("the same words again are another message, for Claude Code and on the phone", async () => {
  const c = s.courier("c1"), ids = ["message-0001", "message-0002", "message-0003"];
  for (const id of ids) await p.send("Go on", { id });
  await until(() => ids.every((id) => msg(id)?.state === "sent"), "them to be handed over");
  assert.equal(new Set(c.got.map((m) => m.text)).size, 3, "no two of them look the same");
  // They needn't show up in that order, and one that Claude Code writes down differently is still the one that it is.
  s.write(fromInbox(2, c.got[1].text));
  await until(() => !msg(ids[1]), "the second to go");
  assert.deepEqual(ids.map((id) => msg(id)?.state), ["sent", undefined, "sent"]);
  s.write(fromInbox(3, c.got[2].text.replace("Go on", "Go  on (as it was written down)")));
  await until(() => !msg(ids[2]), "the third to go");
  assert.equal(msg(ids[0]).state, "sent");
  c.running = false;
});

test("a courier that dies with a message leaves it unknown; nothing sends it again by itself", async () => {
  const c = s.courier("c1", { take: () => { c.running = false; return null; } }); // takes it, never reports
  await until(() => p.sessions.get("atlas").online, "the session to be reachable");
  const id = "message-0002";
  await p.send("Deploy it", { id });
  await until(() => msg(id)?.state === "handed", "it to be taken");
  await c.done;
  await sleep(5100); // the first courier's seat is free after 5 s of silence
  const next = s.courier("c2");
  await until(() => msg(id)?.state === "unknown", "it to be marked unknown");
  await sleep(100);
  assert.equal(next.got.length, 0, "the next courier isn't given it");
  await p.post("unsend", { id });
  await until(() => !msg(id), "it to be cleared");
  await p.send("Deploy it", { id: "message-0003" }); // the person decides to send it again
  await until(() => next.got.length === 1, "the new message");
  next.running = false;
});

test("an inbox that refuses a message says so", async () => {
  const c = s.courier("c1", { take: () => "failed" });
  await p.send("Hello?", { id: "message-0004" });
  await until(() => msg("message-0004")?.state === "failed", "the refusal");
  await sleep(100);
  assert.equal(c.got.length, 1, "and isn't asked again");
  c.running = false;
});

test("a courier still running from version 0.1.0 can't say which message failed, so it isn't known", async () => {
  const c = s.courier("c1", { take: () => null });
  await p.send("Hello?", { id: "message-0005" });
  await until(() => c.got.length, "it to be taken");
  await d.call("POST", "/local/delivered", { sid: "atlas", ids: ["message-0005"], ok: false });
  await until(() => msg("message-0005")?.state === "unknown", "it to be marked unknown");
  c.running = false;
});

test("a waiting message can be taken back; one that was handed over can't", async () => {
  await p.send("Never mind", { id: "message-0005" });
  await p.post("unsend", { id: "message-0005" });
  const c = s.courier("c1");
  await until(() => p.sessions.get("atlas").online, "the session");
  await p.send("This one goes", { id: "message-0006" });
  await until(() => msg("message-0006")?.state === "sent", "it to go");
  assert.deepEqual(c.got.map((m) => m.id), ["message-0006"]);
  await assert.rejects(p.post("unsend", { id: "message-0006" }), (e) => e.code === "sent");
  c.running = false;
});

test("whoever takes a message back too late hears whether that message is gone, or its whole session", async () => {
  const { epoch } = p.view, back = () => p.link.request("POST", "/api/sessions/atlas/unsend", { epoch, id: "message-0001" });
  const gone = (closed) => (e) => { assert.deepEqual([e.code, !!e.data.closed], ["gone", closed]); return true; };
  await assert.rejects(back(), gone(false));
  await d.call("POST", "/local/session/off", { sid: "atlas" });
  await assert.rejects(back(), gone(true));
  await d.session("atlas");
  await assert.rejects(back(), gone(true), "it is shared again, and that is another one");
});

test("when a session closes, each phone gets back what the conversation hasn't shown, and hears how far each of them had got", async () => {
  const b = await d.phone("B"), does = { "Read this": "ids", "Refuse this": "failed", "Take this": "ids", "Take this from B": "ids" };
  await b.open("atlas");
  const c = s.courier("c1", { take: (m) => { if (/Lose this$/.test(m.text)) c.running = false; return does[m.text.split("] ")[1]] || null; } }), times = new Map();
  const send = async (from, text, state) => {
    const id = `message-${text.replace(/\W/g, "-")}`;
    await from.send(text, { id });
    times.set(id, (await until(() => { const m = from.view.recs.get(id); return m?.state === state && m; }, `${text}: ${state}`)).ts);
    return { id, text, state };
  };
  await send(p, "Read this", "sent");
  s.write(fromInbox(2, c.got[0].text));
  await until(() => !p.records("msg").length, "it to be in the conversation");
  const refused = await send(p, "Refuse this", "failed"), sent = await send(p, "Take this", "sent"), theirs = await send(b, "Take this from B", "sent"), unclear = await send(p, "Say nothing of this", "handed");
  await d.call("POST", "/local/delivered", { sid: "atlas", ids: [unclear.id], ok: false });
  await until(() => msg(unclear.id)?.state === "unknown", "nobody to know");
  const lost = await send(p, "Lose this", "handed");
  await c.done;
  const waits = await send(p, "Wait with this", "queued");
  await s.event("end", { reason: "exit" }); // Claude Code is closed at the computer
  const over = async (x) => (await until(() => x.events.find(({ e, d }) => e === "gone" && d.sid === "atlas"), "the word that it is over")).d;
  // An older app takes all of `left` for certain.
  const { left, maybe, ...rest } = await over(p), shown = (all) => all.map(({ ts, ...m }) => (assert.equal(ts, times.get(m.id)), m));
  assert.deepEqual([shown(left), shown(maybe), rest], [[refused, waits], [sent, { ...unclear, state: "unknown" }, lost], { sid: "atlas", why: "the session ended" }]);
  const of = await over(b);
  assert.deepEqual([of.left, shown(of.maybe)], [[], [theirs]]);
});

test("the queue is bounded, and empty or huge messages are refused", async () => {
  await assert.rejects(p.send("   "), (e) => e.code === "empty");
  await assert.rejects(p.send("x".repeat(20001)), (e) => e.code === "long");
  await assert.rejects(p.send("no id", { id: "short" }), (e) => e.code === "id");
  for (let i = 0; i < 20; i++) await p.send(`Message ${i}`);
  await assert.rejects(p.send("one more"), (e) => e.code === "queue");
});

test("a Claude Code without an inbox says so instead of keeping messages it can never hand over", async () => {
  const old = await d.session("old", { lines: [user(1, "Hello")], inbox: false });
  await p.open("old");
  await until(() => p.sessions.get("old")?.inbox === false, "it to say so");
  await assert.rejects(p.send("Hello?"), (e) => e.code === "inbox");
  old.ask("Bash", { command: "ls" });
  await until(() => p.asks().length, "its prompts still come through");
});

test("one courier per session: a second leaves while the first is there", async () => {
  const c = s.courier("c1");
  await until(() => p.sessions.get("atlas").online, "the first");
  const other = s.courier("c2");
  await other.done;
  assert.equal(other.exit, "another courier");
  c.running = false;
});

test("a request with no answer can be checked, in the run it was sent in", async () => {
  await p.send("First", { id: "message-0007" });
  assert.deepEqual((await p.post("check", { ids: ["message-0007", "message-0008"] })).taken, ["message-0007"]);
  await assert.rejects(p.send("Late", { id: "message-0008" }), (e) => e.code === "late", "one the phone was told isn't here can't turn up after all");
  const before = p.view.epoch;
  await d.kill();
  await d.up();
  await until(() => p.link.live && p.view.epoch !== before, "the phone to come back", 8000);
  await assert.rejects(p.post("check", { ids: ["message-0007"], epoch: before }), (e) => e.code === "epoch");
  assert.deepEqual(p.records("msg").map((m) => [m.id, m.state]), [["message-0007", "queued"]], "nobody had taken it, so it is still to be delivered");
  assert.equal((await p.send("First", { id: "message-0007" })).again, true, "and is the same message as ever");
});

test("a message is in the session's own file while it waits, and not a moment longer", async () => {
  const file = path.join(d.dir, "on", "atlas.json"), kept = () => JSON.parse(fs.readFileSync(file, "utf8")).waiting;
  await p.send("One", { id: "message-0009" });
  await p.send("Two", { id: "message-0010" });
  assert.deepEqual(kept().map((m) => m.text), ["One", "Two"]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  await p.post("unsend", { id: "message-0010" });
  assert.deepEqual(kept().map((m) => m.text), ["One"]);
  const c = s.courier("c1");
  await until(() => c.got.length === 1, "it to be handed over");
  assert.equal(kept(), undefined);
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /One|Two/);
  c.running = false;
});

test("on a full disk a message is taken all the same, and one that the session's file holds waits: it can't go twice, or after it was taken back", async () => {
  const file = path.join(d.dir, "on", "atlas.json"), kept = () => JSON.parse(fs.readFileSync(file, "utf8")).waiting?.map((m) => m.text), inTheWay = `${file}.${d.child.pid}.tmp`; // where its next state is written first
  await p.send("One", { id: "message-0011" });
  fs.mkdirSync(inTheWay);
  assert.equal((await p.send("Two", { id: "message-0012" })).state, "queued");
  await assert.rejects(p.post("unsend", { id: "message-0011" }), (e) => e.code === "room" && !e.unsure);
  const c = s.courier("c1");
  await until(() => p.sessions.get("atlas").online, "the session");
  await sleep(100);
  assert.deepEqual([c.got, kept(), msg("message-0011").state, msg("message-0012").state], [[], ["One"], "queued", "queued"]);

  fs.rmdirSync(inTheWay); // there is room again
  await p.send("Three", { id: "message-0013" });
  await until(() => msg("message-0013")?.state === "sent", "them to go");
  assert.deepEqual([c.got.map((m) => m.id), kept()], [["message-0011", "message-0012", "message-0013"], undefined]);

  fs.mkdirSync(inTheWay);
  await p.send("Four", { id: "message-0014" }); // the file knows nothing of this one, so it needn't wait
  await until(() => msg("message-0014")?.state === "sent", "it to go");
  assert.equal(c.got.length, 4);
  c.running = false;
  assert.match(d.logText(), /state couldn't be written down/);
});

test("a session that can't be written down isn't shared, and whoever wants it hears why", async () => {
  fs.mkdirSync(path.join(d.dir, "on", `other.json.${d.child.pid}.tmp`));
  await assert.rejects(d.session("other"), /Is the disk full/);
  assert.deepEqual((await d.call("GET", "/local/status")).sessions.map((x) => x.sid), ["atlas"]);
  assert.equal(p.sessions.has("other"), false);
});

test("a session that is turned off is over also where its file can't be deleted, and isn't on again after a restart", async () => {
  const folder = path.join(d.dir, "on"), file = path.join(folder, "atlas.json"), off = () => d.call("POST", "/local/session/off", { sid: "atlas" }), shared = async () => (await d.call("GET", "/local/status")).sessions.map((x) => x.sid);
  await p.send("This one waits", { id: "message-0015" });
  const h = s.ask("Bash", { command: "git push" });
  await until(() => p.asks().length, "the request");
  fs.chmodSync(folder, 0o500);
  try {
    assert.equal((await off()).unwritten, false);
  } finally { fs.chmodSync(folder, 0o700); }
  assert.deepEqual(await h.answer, {}, "whoever waits for an answer hears that there will be none");
  const { left } = (await until(() => p.events.find(({ e }) => e === "gone"), "the word that it is over")).d;
  assert.deepEqual([left.map((m) => [m.text, m.state]), await shared()], [[["This one waits", "queued"]], []]);
  await d.kill();
  await d.up();
  assert.deepEqual(await shared(), []);
  assert.equal((await d.call("GET", `/local/courier?sid=atlas&cid=c1&pid=${process.pid}`)).exit, true, "nobody has anything for Claude");

  // Not even what is in it can go. Whoever turns it off hears that, and can do it again later.
  s = await d.session("atlas");
  fs.chmodSync(file, 0o400);
  fs.chmodSync(folder, 0o500);
  try {
    assert.deepEqual([(await off()).unwritten, await shared(), (await off()).unwritten], [true, [], true]);
  } finally { fs.chmodSync(folder, 0o700); }
  assert.match(d.logText(), /session off \(turned off\), but that couldn't be written down/);
  assert.deepEqual([(await off()).unwritten, fs.existsSync(file)], [false, false]);
});
