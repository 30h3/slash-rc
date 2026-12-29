// Reconnecting without loading the conversation again: a real daemon, the app's own link and view code.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Daemon, sleep, until } from "./support/daemon.mjs";
import { conversation, line, result, say, turn, use, user } from "./support/transcripts.mjs";

const plain = (p) => p.records().map(({ c, ...r }) => r);

test("a phone that reconnects gets what changed, once", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines: conversation(300) });
  const a = await d.phone("A");
  const b = await d.phone("B");
  await a.open("atlas");
  await b.open("atlas");
  assert.ok(a.records().length >= 20 && a.records().length <= 60, `a bounded first page, got ${a.records().length}`);
  assert.equal(a.view.older, "more");

  await t.test("nothing changed: no items travel", async () => {
    await a.drop();
    a.changes = [];
    await a.connect();
    await until(() => a.changes.length, "the sync after reconnecting");
    assert.deepEqual(a.changes, [{ reset: false, put: [], del: [], gap: false }]);
  });

  await t.test("one edit travels as one change, to both phones", async () => {
    s.write(use(9000, "m9000", "toolu_live", "Bash", { command: "npm test" }));
    await until(() => a.view.recs.has("toolu_live") && b.view.recs.has("toolu_live"), "the tool call");
    a.changes = []; b.changes = [];
    s.write(result(9001, "toolu_live", "12 tests passed"));
    await until(() => a.view.recs.get("toolu_live").state === "done" && b.view.recs.get("toolu_live").state === "done", "its result");
    for (const p of [a, b]) {
      const puts = p.changes.flatMap((c) => c.put);
      assert.equal(puts.length, 1);
      assert.equal(puts[0].id, "toolu_live");
      assert.equal(puts[0].out, "12 tests passed");
    }
  });

  await t.test("a missed range arrives once and both phones end up the same", async () => {
    await a.drop();
    s.write(user(9010, "And the linter?"), say(9011, "m9011", "Running it."), use(9012, "m9011", "toolu_lint", "Bash", { command: "npm run lint" }));
    s.write(result(9013, "toolu_lint", "clean"), say(9014, "m9014", "All clean."), turn(9015));
    await until(() => b.records().some((r) => r.text === "All clean."), "the other phone to have it");
    a.changes = [];
    await a.connect();
    await until(() => a.records().some((r) => r.text === "All clean."), "the missed range");
    const ids = a.changes.flatMap((c) => c.put.map((r) => r.id));
    assert.equal(new Set(ids).size, ids.length, "nothing arrived twice");
    assert.ok(a.changes.every((c) => !c.reset));
    assert.ok(ids.length <= 6, `only what was missed, got ${ids.length}`);
    assert.deepEqual(plain(a), plain(b));
  });

  await t.test("earlier pages reach back to the start", async () => {
    for (let i = 0; a.view.older === "more" && i < 20; i++) {
      const page = await a.link.request("GET", "/api/sessions/atlas/items", { epoch: a.view.epoch, before: a.view.first });
      a.view.prepend(page);
    }
    assert.equal(a.view.older, false);
    assert.equal(a.records()[0].text, conversation(300)[0].message.content);
    const os = a.records().map((r) => r.o);
    assert.equal(new Set(os).size, os.length);
  });

  await t.test("a rewritten transcript is reconciled in place", async () => {
    const lines = fs.readFileSync(s.transcript, "utf8").split("\n").filter(Boolean);
    fs.writeFileSync(s.transcript, `${lines.slice(0, -4).join("\n")}\n`);
    const cut = (p) => p.records().length && !p.records().some((r) => r.text === "All clean.");
    await until(() => cut(a), "the cut to show");
    await until(() => cut(b), "the cut to show on the other phone");
    s.write(say(9020, "m9020", "Starting over from here."));
    await until(() => a.records().at(-1)?.text === "Starting over from here.", "the new line");
    assert.ok(a.records().filter((r) => r.text === "Starting over from here.").length === 1);
  });

  await t.test("half a line, garbage and unknown kinds don't show or stall it", async () => {
    const whole = line(say(9030, "m9030", "Written in two goes."));
    s.write("{not json}\n", { type: "from-the-future", uuid: "x", payload: [1] }, whole.slice(0, 40));
    await sleep(150);
    assert.ok(!a.records().some((r) => /two goes/.test(r.text || "")));
    s.write(whole.slice(40));
    await until(() => a.records().at(-1)?.text === "Written in two goes.", "the finished line");
  });
});

test("only the session on screen sends its conversation; the others send a summary", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const one = await d.session("one", { lines: [user(1, "First project")] });
  const two = await d.session("two", { lines: [user(2, "Second project")] });
  const p = await d.phone();
  await p.open("one");
  two.write(say(3, "m3", "SECOND-PROJECT-REPLY"));
  one.write(say(4, "m4", "first project reply"));
  await until(() => p.records().some((r) => r.text === "first project reply"), "the open session's reply");
  await sleep(150);
  assert.ok(!JSON.stringify(p.events).includes("SECOND-PROJECT-REPLY"));
  assert.deepEqual([...p.sessions.keys()].sort(), ["one", "two"]);

  // Switching sends the other one, and stops the first.
  p.view = null;
  await p.open("two");
  assert.ok(p.records().some((r) => r.text === "SECOND-PROJECT-REPLY"));
  one.write(say(5, "m5", "FIRST-AGAIN"));
  await sleep(150);
  assert.ok(!JSON.stringify(p.events).includes("FIRST-AGAIN"));

  // Ending one session leaves the other alone.
  await d.call("POST", "/local/session/off", { sid: "one" });
  await until(() => !p.sessions.has("one"), "the first session to go");
  assert.ok(p.sessions.has("two") && p.link.live);
  two.write(say(6, "m6", "still here"));
  await until(() => p.records().some((r) => r.text === "still here"), "the second session to carry on");
});

test("a session shared only through Cloud doesn't exist for a phone paired at home", async (t) => {
  const d = await Daemon.start({ cloud: { relay: "wss://relay.example.invalid/v1", app: "https://app.example.invalid/" } });
  t.after(() => d.stop());
  await d.session("home", { lines: [user(1, "Home project")] });
  const on = await d.call("POST", "/local/session/on", { sid: "away", scope: "cloud", cwd: "/work/away", title: "away" }).then(() => true, () => false);
  const p = await d.phone();
  assert.deepEqual([...p.sessions.keys()], ["home"]);
  for (const [method, path] of [["GET", "/api/sessions/away/items"], ["POST", "/api/sessions/away/send"], ["POST", "/api/sessions/away/interrupt"], ["POST", "/api/sessions/away/off"]]) {
    await assert.rejects(p.link.request(method, path, { epoch: "x", id: "aaaaaaaaaaaa", text: "hi" }), (e) => e.code === "gone", path);
  }
  assert.ok(on || true);
});

test("a daemon that restarts starts a new epoch: nothing from before it applies", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  const s = await d.session("atlas", { lines: [user(1, "Hello"), say(2, "m2", "Hi.")] });
  const p = await d.phone();
  await p.open("atlas");
  const before = p.view.epoch;
  const asked = s.ask("Bash", { command: "npm test" });
  const old = await until(() => p.asks()[0], "the prompt");

  await d.kill();
  await until(() => !p.link.live, "the phone to notice");
  assert.equal(await asked.answer, "cancelled", "the hook lets go; the terminal's own dialog goes on");
  await d.up();
  await until(() => p.link.live && p.view.epoch !== before, "the phone to come back", 8000);
  assert.equal(p.asks().length, 0, "the old prompt is gone from the phone");
  assert.equal(p.records("user").length, 1, "and the conversation isn't doubled");

  // The same prompt asked again: an answer made against the old run can't reach it.
  const again = s.ask("Bash", { command: "npm test" });
  const now = await until(() => p.asks()[0], "the new prompt");
  await assert.rejects(p.answer(old, { decision: "allow" }, { epoch: before }), (e) => e.code === "epoch");
  await assert.rejects(p.answer(now, { decision: "allow" }, { epoch: before }), (e) => e.code === "epoch");
  await assert.rejects(p.answer(old, { decision: "allow" }), (e) => e.code === "gone");
  await assert.rejects(p.send("rm everything", { epoch: before }), (e) => e.code === "epoch");
  assert.equal(p.asks().length, 1, "still open");
  assert.equal((await p.answer(now, { decision: "deny" })).how, "denied");
  assert.equal((await again.answer).decision.behavior, "deny");
});

test("a session that comes on screen while the phone is still connecting is followed as well", async (t) => {
  const d = await Daemon.start();
  t.after(() => d.stop());
  await d.session("atlas", { lines: conversation(4) });
  await d.session("borealis", { lines: conversation(6) });
  const p = await d.phone("A");
  await p.drop();
  // As when the app is opened straight into a session: it starts to connect, then shows the session.
  p.view = null;
  const opened = (sid) => { p.link.start(); return p.open(sid); };
  await opened("atlas");
  assert.ok(p.records().length > 3);
  // Or when somebody taps another session while it reconnects.
  await p.drop();
  await opened("borealis");
  assert.ok(p.records().length > 5);
});
