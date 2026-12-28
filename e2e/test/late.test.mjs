// What can go wrong between a finger and the computer: lost, late, twice, for another session, or under another button.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { png } from "../../test/support/pictures.mjs";
import { fromInbox, result, say, use, user } from "../../test/support/transcripts.mjs";
import { sleep } from "../../test/support/daemon.mjs";
import { card, CLOUD, live, openSession, reconnect, SCOPE, stopper, suite, until, wire } from "../support.mjs";

const t = suite(test);
const { shared, text } = t;
const rule = (ruleContent) => ({ permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent }], behavior: "allow", destination: "localSettings" }] });
const message = (words) => t.p.locator(".msg.user", { hasText: words });

let w;
const wired = async () => {
  await shared(undefined, { serviceWorkers: "block", before: async (p) => { w = await wire(p); } }); // or Playwright can't get between the page and the network
};
// The page hears nothing more of the conversation while `held` is set: somebody in between holds that back. At home only.
const heard = () => {
  const { fetch } = window, open = async () => { while (window.held) await new Promise((r) => { setTimeout(r, 10); }); };
  window.fetch = async (...request) => {
    const r = await fetch(...request);
    if (!String(request[0]).endsWith("/api/stream")) return r;
    const { readable, writable } = new TransformStream({ async transform(chunk, to) { await open(); to.enqueue(chunk); } });
    r.body.pipeTo(writable).catch(() => {});
    return new Response(readable, { status: r.status, headers: r.headers });
  };
};
const holdNews = (on) => t.p.evaluate((v) => { window.held = v; }, on);
const wiredWithNews = (before = () => {}) => shared(undefined, { serviceWorkers: "block", before: async (p) => { await p.addInitScript(heard); w = await wire(p); await before(p); } });
const write = async (words) => { await t.p.fill("#input", words); await t.p.click("#send"); };
const tidy = async () => { while (await t.p.locator(".toast").count()) await t.p.locator(".toast").first().click(); }; // a tap puts one away: they lie over the list
const closings = () => t.p.locator(".toast", { hasText: "Session closed" });
// What says that something may be lost, or is: how sure that is, and its words.
const lost = (says, ...words) => words.reduce((l, x) => l.filter({ hasText: x }), t.p.locator(".toast.error", { hasText: `${says} delivered` }));
const again = async () => {
  t.s = await t.w.session(t.s.sid, { title: "atlas", lines: [user(1, "Hello")] });
  await openSession(t.p, t.s.sid);
};
// What a prompt has come to so far: null while it is open.
const outcome = (h) => { const o = { is: null }; h.answer.then((a) => { o.is = a; }); return o; };
const restart = async (meanwhile = () => {}) => {
  await t.w.daemon.kill();
  await t.p.waitForSelector('#conn:not([data-state="live"])', { state: "attached" });
  meanwhile();
  await t.w.daemon.up();
  await t.p.evaluate(() => dispatchEvent(new Event("online")));
  await live(t.p);
};

test("a choice that comes in late isn't used, and one that is lost can be made again", async () => {
  await wired();
  w.which = /\/pending\//;
  const h = t.s.ask("Bash", { command: "rm -rf ./data" }), is = outcome(h);
  await card(t.p);
  w.hold();
  await t.p.click('[data-d="allow"]');
  await until(() => w.held, "the choice to be on its way");
  await reconnect(t.p);
  w.release();
  await t.p.waitForSelector(".ask .error:has-text('Choose again.')");
  await sleep(200);
  assert.equal(is.is, null, "not allowed by what arrived after that");

  await card(t.p);
  w.lose = "request";
  await t.p.click('[data-d="allow"]');
  await until(() => w.lost === 1, "the choice to be lost");
  await t.p.waitForSelector(".ask .error:has-text(\"didn't reach the computer\")");
  assert.equal(is.is, null);
  await card(t.p);
  await t.p.click('[data-d="deny"]');
  assert.equal((await h.answer).decision.behavior, "deny");

  // One that did arrive, only the answer didn't.
  const next = t.s.ask("Bash", { command: "npm test" });
  await t.p.waitForSelector(".what:has-text('npm test')");
  await card(t.p);
  w.lose = "answer";
  await t.p.locator(".ask:not([data-over]) [data-d='allow']").click();
  assert.equal((await next.answer).decision.behavior, "allow");
  await t.p.waitForSelector(".ack:has-text('Allowed')");
});

test("a Stop that comes in late stops nothing", async () => {
  await wired();
  w.which = /\/interrupt$/;
  await t.s.event("prompt", { at: Date.now() });
  const stop = await stopper(t.p);
  w.hold();
  await stop.click();
  await until(() => w.held, "it to be on its way");
  await reconnect(t.p);
  const h = t.s.ask("Bash", { command: "npm test" }), is = outcome(h);
  await card(t.p);
  w.release();
  await t.p.waitForSelector(".toast:has-text(\"Couldn't stop it\")");
  await sleep(200);
  assert.equal(is.is, null);
  assert.equal((await t.w.daemon.call("GET", `/local/interrupt?sid=${t.s.sid}`)).interrupt, false);
  await t.p.click('[data-d="allow"]');
  assert.equal((await h.answer).decision.behavior, "allow");
});

test("what is written after a Stop goes after it, however slow that is", async () => {
  await wired();
  w.which = /\/interrupt$/;
  await t.s.event("prompt", { at: Date.now() });
  const stop = await stopper(t.p);
  w.hold();
  await stop.click();
  await until(() => w.held, "it to be on its way");
  await write("No, the other one");
  await message("No, the other one").waitFor();
  await sleep(300);
  const waits = async () => (await t.w.daemon.call("GET", "/local/status")).sessions.find((s) => s.sid === t.s.sid).queued;
  assert.equal(await waits(), 0, "it isn't there before the Stop");
  w.release();
  await until(async () => (await waits()) === 1, "the message");
  assert.equal((await t.w.daemon.call("GET", `/local/interrupt?sid=${t.s.sid}`)).interrupt, true);
});

test("what is written after Stop on a question isn't an answer to it", async () => {
  await wired();
  w.which = /\/interrupt$/;
  const h = t.s.ask("AskUserQuestion", { questions: [{ question: "Which region?", options: [{ label: "One" }, { label: "Two" }] }] });
  await card(t.p);
  w.hold();
  await t.p.click("text=Stop Claude");
  await until(() => w.held, "it to be on its way");
  await t.p.fill("#input", "Neither. Do the other thing first");
  await sleep(200);
  assert.ok(await t.p.locator("#send").isDisabled(), "not yet");
  w.release();
  assert.equal((await h.answer).decision.interrupt, true);
  await t.p.click("#send:not([disabled])");
  await message("Neither. Do the other thing first").waitFor();
});

test("what to do instead goes only once the request is known to be denied", async () => {
  await wired();
  w.which = /\/pending\//;
  const c = t.s.courier();
  // The answer to the Deny is lost. The words stay where they are, which the app says, and go when somebody sends them again as a message.
  const one = t.s.ask("Bash", { command: "git push" });
  await card(t.p);
  w.lose = "answer";
  await write("Not before Monday");
  assert.equal((await one.answer).decision.behavior, "deny");
  await t.p.waitForSelector(".ack:has-text('Denied')");
  await live(t.p);
  await sleep(200);
  assert.deepEqual([c.got.length, await t.p.inputValue("#input")], [0, "Not before Monday"]);
  await t.p.waitForSelector(".toast.error:has-text(\"wasn't sent\")");
  await t.p.locator(".toast").first().click();
  await t.p.click("#send:not([disabled])");
  assert.match(await t.p.locator("#confirm").innerText(), /answered already[^]*Send this to Claude as a message\?/);
  await t.p.click("#confirm-ok");
  await until(() => c.got.length === 1, "the message");
  // It is lost, and goes the second time: then nobody hears that it wasn't sent.
  t.s.ask("Bash", { command: "git push --tags" });
  await t.p.waitForSelector(".what:has-text('--tags')");
  await card(t.p);
  w.lose = "request";
  await write("Only the last one");
  await t.p.waitForSelector(".ask .error:has-text(\"didn't reach the computer\")");
  await live(t.p);
  await card(t.p);
  await t.p.click("#send:not([disabled])");
  await until(() => c.got.length === 2, "the message");
  await sleep(200);
  assert.deepEqual([await t.p.locator(".toast").count(), await t.p.inputValue("#input")], [0, ""]);
  // It never arrives.
  const two = t.s.ask("Bash", { command: "git push --force" }), is = outcome(two);
  await t.p.waitForSelector(".what:has-text('--force')");
  await card(t.p);
  w.lose = "request";
  await write("Never by force");
  await t.p.waitForSelector(".ask .error:has-text(\"didn't reach the computer\")");
  assert.deepEqual([is.is, c.got.length, await t.p.inputValue("#input")], [null, 2, "Never by force"]);
  // Somebody answers at the computer meanwhile: the words were meant for something that is over. What was written since stays below them.
  await live(t.p);
  await card(t.p);
  w.hold();
  await t.p.click("#send:not([disabled])");
  await until(() => w.held, "it to be on its way");
  await message("Never by force").locator("text=Sending…").waitFor();
  await t.p.focus("#input");
  await t.p.keyboard.type("Make a branch");
  assert.equal(await t.p.locator("#note").isVisible(), false, "these don't deny anything any more");
  t.s.write(use(5, "m5", "toolu_9", "Bash", { command: "git push --force" }), result(6, "toolu_9", "ok"));
  if (!CLOUD) await t.p.waitForSelector(".ack:has-text('Allowed at the computer')"); // through a relay the news is held back as well
  else await until(async () => is.is, "it to be over");
  w.release();
  await t.p.waitForSelector(".toast.error:has-text(\"wasn't sent\")");
  await sleep(200);
  assert.deepEqual([c.got.length, await message("Never by force").count(), await t.p.inputValue("#input")], [2, 0, "Never by force\n\nMake a branch"]);
  c.running = false;
});

test("a Deny with words didn't get there, and it is allowed instead: nothing more is said about the words, which are in the box", async () => {
  await wired();
  w.which = /\/pending\//;
  const one = t.s.ask("Bash", { command: "git push" });
  await card(t.p);
  w.lose = "request";
  await write("Not before Monday");
  await t.p.waitForSelector(".ask .error:has-text(\"didn't reach the computer\")");
  await live(t.p);
  await card(t.p);
  await t.p.click(".ask [data-d='allow']");
  assert.equal((await one.answer).decision.behavior, "allow");
  await t.p.waitForSelector(".ack:has-text('Allowed')");
  await sleep(200);
  assert.deepEqual([await t.p.locator(".toast").count(), await t.p.inputValue("#input")], [0, "Not before Monday"]);
});

test("what comes back into the box, or is written there, while a request is being denied stays there", { skip: CLOUD && "through a relay nothing can come between a request and its answer" }, async () => {
  await wired();
  const other = await t.w.daemon.phone();
  await other.open(t.s.sid);
  for (let i = 0; i < 20; i++) await other.send(`Waiting ${i}`); // as many as can wait, so the next one is refused
  w.which = /\/(send|pending\/[^/]+)$/;
  w.meanwhile = async () => { // its answer isn't there yet when a request comes up, and somebody says what to do instead
    t.s.ask("Bash", { command: "git push" });
    await card(t.p);
    w.hold();
    await write("Not before Monday");
    await until(() => w.held, "the Deny to be on its way");
  };
  await write("Ticket 4711 gets the old prices");
  await t.p.waitForSelector(".toast.error:has-text('Too many messages are waiting already.')");
  await message("Not before Monday").locator("text=Sending…").waitFor();
  await t.p.press("#input", "End");
  await t.p.keyboard.type(", and the old address");
  await other.post("unsend", { id: other.records("msg")[0].id });
  w.release();
  await message("Not before Monday").locator("text=Waiting for the session").waitFor();
  assert.equal(await t.p.inputValue("#input"), "Ticket 4711 gets the old prices, and the old address");
});

test("what is written next doesn't overtake the words that wait for their Deny", { skip: CLOUD && "through a relay the news comes with the answers" }, async () => {
  await wired();
  const other = await t.w.session("production", { title: "production", lines: [user(1, "Hello")] });
  const c = t.s.courier(), got = () => c.got.map((m) => m.text.split("] ")[1]), can = () => t.p.locator("#send").isEnabled();
  w.which = /\/pending\//;
  // The computer has denied the request, and its news of that is here before its answer is: from then on the box is for something else.
  const deny = async (command, words, then, picture = null) => {
    const between = async () => {
      await until(async () => !(await t.p.locator(".ask").count()), "the card to go");
      await message(words).locator("text=Sending").waitFor();
      await then();
    };
    t.s.ask("Bash", { command });
    await t.p.waitForSelector(`.what:has-text('${command}')`);
    await card(t.p);
    if (picture) {
      await t.p.setInputFiles("#file", { name: "map.png", mimeType: "image/png", buffer: picture });
      await t.p.locator("#along .pic img").waitFor();
    }
    const over = new Promise((ok, no) => { w.meanwhile = () => between().then(ok, no); });
    await Promise.all([over, write(words)]);
  };
  const next = async (words, before) => {
    await t.p.fill("#input", words);
    await t.p.click("#send", { force: true }); // a finger, whether the button takes it or not
    await sleep(300);
    assert.deepEqual([got(), await can(), await t.p.inputValue("#input")], [before, false, words]);
  };
  await deny("git push", "Don't push yet", () => next("Run the tests first", []));
  await until(() => c.got.length === 1, "the words");
  await t.p.click("#send:not([disabled])");
  await until(() => c.got.length === 2, "the next ones");

  // Another request comes up, and what to do instead of that is written.
  const two = ["Don't push yet", "Run the tests first"];
  await deny("git push --tags", "Nor the tags", async () => {
    t.s.ask("Bash", { command: "make install" });
    await t.p.waitForSelector(".what:has-text('make install')");
    await card(t.p);
    await next("Nor install it", two);
  });
  await until(() => c.got.length === 3, "the words");
  await t.p.click("#send:not([disabled])");
  await until(() => c.got.length === 4, "the next ones");
  assert.deepEqual(got(), [...two, "Nor the tags", "Nor install it"]);

  // It is only about that session, and only until somebody takes them back.
  await deny("git push --all", "Only this branch", async () => {
    await t.p.click("#back");
    await openSession(t.p, other.sid);
    await t.p.fill("#input", "Hello there");
    assert.equal(await can(), true);
    await t.p.click("#back");
    await openSession(t.p, t.s.sid);
    await t.p.fill("#input", "Or none");
    assert.equal(await can(), false);
    await message("Only this branch").locator("text=Take it back").click();
    assert.deepEqual([await t.p.inputValue("#input"), await can()], ["Only this branch\n\nOr none", true]);
  }, png(40, 30));
  await sleep(300);
  assert.equal(c.got.length, 4);
  c.running = false;
  await t.w.daemon.call("POST", "/local/session/off", { sid: other.sid });
});

test("a card that moves ignores taps until it has stood still, and keeps the focus", async () => {
  await shared();
  // The finger comes down at one spot as soon as cards come or go, and a few times more.
  const finger = (sel) => t.p.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    const taps = (window.taps = []);
    const tap = () => { const b = document.elementFromPoint(x, y)?.closest("button"); taps.push(b?.dataset.d || ""); b?.click(); };
    new MutationObserver((_, o) => { o.disconnect(); tap(); for (const ms of [20, 100, 250, 400]) setTimeout(tap, ms); }).observe(document.getElementById("pending"), { childList: true });
  }, sel);
  const taps = () => until(() => t.p.evaluate(() => window.taps.length === 5 && window.taps), "the taps");

  const one = t.s.ask("Bash", { command: "npm test" }, rule("npm test *")), first = outcome(one);
  await card(t.p);
  await t.p.focus('[data-d="deny"]');
  await finger('[data-d="deny"]');
  const two = t.s.ask("Bash", { command: "rm -rf ./data" }, rule("rm *")), second = outcome(two);
  await taps();
  await sleep(100);
  assert.deepEqual([first.is, second.is], [null, null]);
  assert.equal(await t.p.evaluate(() => `${document.activeElement.dataset.d} ${document.activeElement.closest(".ask").querySelector(".what").innerText}`), "deny npm test");

  // Tapped more than once: the first tap answers one of them, the others nothing, also when that card has gone.
  const allow = t.p.locator(".ask", { hasText: "npm test" }).locator('[data-d="allow"]'), next = t.p.locator(".ask .what", { hasText: "rm -rf" });
  await card(t.p);
  await allow.scrollIntoViewIfNeeded();
  const box = await allow.boundingBox();
  for (let i = 0; i < 8; i++) {
    await t.p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(40);
  }
  assert.equal((await one.answer).decision.behavior, "allow");
  await finger(".ask[data-over] .ack"); // the next one takes its place
  await next.waitFor();
  await taps();
  await sleep(100);
  assert.equal(second.is, null);
  await card(t.p);
  await t.p.click('[data-d="deny"]');
  assert.equal((await two.answer).decision.behavior, "deny");
});

test("Send again goes to the session it was written for, and nowhere if it has arrived", async () => {
  await wired();
  w.which = /\/unsend$/;
  const other = await t.w.session("production", { title: "production", lines: [user(1, "Hello")] }), there = other.courier("p1");
  let refuse = 1;
  const c = t.s.courier("c1", { take: () => (refuse-- > 0 ? "failed" : null) }); // refuses one, then takes them and doesn't say so
  await write("Restart staging");
  await t.p.waitForSelector("text=didn't take it.");
  w.hold();
  await t.p.click("text=Send again");
  await until(() => w.held, "it to be on its way");
  await t.p.click("#back");
  if (!CLOUD) await openSession(t.p, other.sid); // through a relay nothing gets out while it is held up
  w.release();
  await until(() => c.got.length === 2, "it to be sent again");
  assert.ok(c.got.every((m) => m.text.endsWith("] Restart staging")));

  await t.w.daemon.call("POST", "/local/delivered", { sid: t.s.sid, ids: [c.got[1].id], ok: false }); // as version 0.1.0 said that it wasn't sure
  if (!CLOUD) await t.p.click("#back");
  await openSession(t.p, t.s.sid);
  await t.p.waitForSelector("text=Not confirmed: it may have reached Claude.");
  w.held = 0;
  w.hold();
  await t.p.click("text=Send again");
  await until(() => w.held, "it to be on its way");
  t.s.write(fromInbox(40, `[phone ${t.s.nonce}] Restart staging`)); // it had arrived
  await t.p.waitForSelector("text=from a phone");
  assert.equal(await message("Restart staging").count(), 1);
  w.release();
  await t.p.waitForSelector(".toast:has-text('Not sent again')");
  await sleep(200);
  assert.deepEqual([c.got.length, there.got.length, await message("Restart staging").count()], [2, 0, 1]);
  c.running = there.running = false;
  await t.w.daemon.call("POST", "/local/session/off", { sid: other.sid });
});

test("Send again keeps the words for as long as nobody knows whether the computer has let go of them", async () => {
  await wired();
  w.which = /\/unsend$/;
  let refuse = 1;
  const c = t.s.courier("c1", { take: () => (refuse-- > 0 ? "failed" : "ids") }), it = message("Restart staging");
  await write("Restart staging");
  for (const [n, lose] of ["request", "answer"].entries()) {
    await it.locator("text=didn't take it.").waitFor();
    w.lose = lose;
    await it.locator("text=Send again").click();
    await t.p.locator(".toast.error", { hasText: "Couldn't do that" }).click();
    assert.equal(w.lost, n + 1);
    await live(t.p);
    await sleep(300);
    assert.deepEqual([await it.count(), c.got.length], [1, 1], lose);
  }
  await it.locator("text=Send again").click();
  await until(() => c.got.length === 2, "it to be sent again");
  await sleep(200);
  assert.equal(await it.count(), 1);
  c.running = false;
});

test("a message that is about to go again can't be removed meanwhile, and what is written next waits for it", async () => {
  await wired();
  w.which = /\/unsend$/;
  let refuse = 1, go;
  const c = t.s.courier("c1", { take: () => (refuse-- > 0 ? "failed" : "ids") }), it = message("Delete the old branches");
  const off = async () => [await it.count(), ...await it.locator(".acts button").evaluateAll((all) => all.map((b) => b.disabled)), await t.p.locator("#send").isDisabled()];
  await write("Delete the old branches");
  await it.locator("text=didn't take it.").waitFor();
  await t.p.fill("#input", "Go ahead");
  assert.deepEqual(await off(), [1, false, false, false]);
  w.hold();
  await it.locator("text=Send again").click();
  await until(() => w.held, "it to be on its way");
  await sleep(200);
  assert.deepEqual(await off(), [1, true, true, true]);
  if (CLOUD) w.release();
  else { // through a relay nothing gets out meanwhile, and the news comes with the answers
    // They look at the list, and so much happens that the computer sends all of it anew.
    await t.p.click("#back");
    await t.p.waitForSelector("#v-list:not([hidden])");
    t.s.write(...Array.from({ length: 210 }, (_, i) => user(50 + i, `Line ${i}`)));
    await sleep(300);
    await openSession(t.p, t.s.sid);
    await t.p.waitForSelector("text=Earlier messages");
    assert.deepEqual(await off(), [1, true, true, true]);
    // The computer has let go of the old one, and its answer isn't there yet.
    w.meanwhile = () => new Promise((r) => { go = r; });
    w.release();
    await until(() => go, "its answer to be on its way");
    await sleep(200);
    assert.deepEqual(await off(), [1, true, true, true]);
    go();
  }
  await t.p.click("#send:not([disabled])");
  await until(() => c.got.length === 3, "both");
  assert.deepEqual(c.got.slice(1).map((m) => m.text.split("] ")[1]), ["Delete the old branches", "Go ahead"]);
  c.running = false;
});

test("a page that ends while a message is about to go again still has it", { skip: CLOUD && "through a relay nothing can come between a request and its answer" }, async () => {
  await wired();
  w.which = /\/unsend$/;
  let refuse = 1, go;
  const c = t.s.courier("c1", { take: () => (refuse-- > 0 ? "failed" : "ids") }), it = message("Restart staging");
  await write("Restart staging");
  await it.locator("text=didn't take it.").waitFor();
  w.meanwhile = () => new Promise((r) => { go = r; });
  await it.locator("text=Send again").click();
  await until(() => go, "the computer to have let go of it");
  const kept = await t.p.evaluate(() => Object.entries(sessionStorage));
  await t.p.addInitScript((all) => { sessionStorage.clear(); for (const [k, v] of all) sessionStorage.setItem(k, v); }, kept); // here it could still write something there
  await t.p.reload();
  go();
  await live(t.p);
  await it.locator("text=Send again").click();
  await until(() => c.got.length === 2, "it to go once somebody wants that");
  await sleep(300);
  assert.deepEqual([c.got.length, await it.count()], [2, 1]);
  c.running = false;
});

test("two messages written in a row arrive in that order", async () => {
  await wired();
  const c = t.s.courier();
  w.hold();
  await write("Delete the old migrations");
  await until(() => w.held, "the first to be on its way");
  await write("Not those from this year");
  await sleep(200);
  if (!CLOUD) assert.equal(w.held, 1, "the second waits for the first");
  w.release();
  await until(() => c.got.length === 2, "both");
  assert.deepEqual(c.got.map((m) => m.text.split("] ")[1]), ["Delete the old migrations", "Not those from this year"]);
  c.running = false;
});

test("what was written behind a message doesn't go without it, or by itself on another connection", async () => {
  await wired();
  const c = t.s.courier(), got = () => c.got.map((m) => m.text.split("] ")[1]), gone = (words) => message(words).locator("text=Not sent: it didn't reach your computer.").waitFor();
  w.hold();
  await write("Delete only the branches on this list");
  await until(() => w.held, "the first to be on its way");
  await write("Go ahead");
  if (CLOUD) await reconnect(t.p); // it is lost with the connection
  else w.lose = "request";
  w.release();
  await gone("Delete only the branches on this list");
  await gone("Go ahead");
  await live(t.p);
  await sleep(300);
  assert.deepEqual(got(), [], "nothing goes by itself");
  await message("Go ahead").locator("text=Send again").click(); // they have seen what became of the other one
  await until(() => c.got.length, "it to go once somebody wants that");
  assert.deepEqual(got(), ["Go ahead"]);

  if (!CLOUD) { // the first one gets there, but on a connection that this phone has given up
    w.held = 0;
    w.hold();
    await write("Now the tags");
    await until(() => w.held, "it to be on its way");
    await write("And push");
    await reconnect(t.p);
    w.release();
    await gone("And push");
    await until(() => c.got.length === 2, "the first");
    await sleep(300);
    assert.deepEqual(got(), ["Go ahead", "Now the tags"]);
    await write("Without the tags"); // and what somebody writes now goes as ever
    await until(() => c.got.length === 3, "the next");
  }
  c.running = false;
});

test("what was written behind a message goes if that one got there, also when its answer is lost, but not if somebody took it back", { skip: CLOUD && "through a relay an answer is only lost with the connection" }, async () => {
  await wired();
  const waits = (words) => message(words).locator("text=Waiting for the session").waitFor(), gone = (words) => until(async () => !(await message(words).count()), "it to be gone");
  // The first of two: the computer has it, and then something becomes of it before its answer is lost, or comes after all.
  const two = async (one, other, then, answers = false) => {
    let over = false;
    if (!answers) w.lose = "answer";
    w.meanwhile = async () => { await write(other); await then(); over = true; };
    await write(one);
    await until(() => over, "what comes between");
  };
  const mine = () => message("Delete the old branches").locator("text=Take it back").click();
  const another = async () => {
    const p = await t.w.daemon.phone();
    await p.open(t.s.sid);
    await p.post("unsend", { id: p.records("msg")[0].id });
  };
  for (const [who, takesBack] of [["here", mine], ["elsewhere", another]]) for (const answers of [false, true]) {
    const next = `Go ahead (${who}, ${answers ? "answered" : "lost"})`;
    await two("Delete the old branches", next, async () => { await waits("Delete the old branches"); await takesBack(); await gone("Delete the old branches"); }, answers);
    await message(next).locator("text=Not sent: it didn't reach your computer.").waitFor();
  }
  const c = t.s.courier(), got = () => c.got.map((m) => m.text.split("] ")[1]);
  await sleep(200);
  assert.deepEqual(got(), []);

  await two("Now the tags", "And push", () => until(() => message("Now the tags").locator(".meta span:text-is('Sent')").count(), "it to show as sent"));
  await until(() => c.got.length === 2, "the one behind it");
  await two("Then the docs", "And publish them", async () => {
    await until(() => c.got.length === 3, "it to arrive");
    t.s.write(fromInbox(40, `[phone ${t.s.nonce}] Then the docs`));
    await message("Then the docs").locator("text=from a phone").waitFor();
  });
  await until(() => c.got.length === 4, "the one behind it");
  assert.deepEqual(got(), ["Now the tags", "And push", "Then the docs", "And publish them"]);
  c.running = false;
});

test("what waited for a Deny or for taking something back doesn't go by itself once the phone has slept", { skip: CLOUD && "through a relay nothing can come between a request and its answer" }, async () => {
  await shared(undefined, { serviceWorkers: "block", before: async (p) => { await p.clock.install(); w = await wire(p); } });
  let refuse = 1, ahead = 0;
  const c = t.s.courier("c1", { take: () => (refuse-- > 0 ? "failed" : "ids") }), lost = "text=Not sent: it didn't reach your computer.";
  // No timer has run when it wakes up and finds the answer. Its connection is still there, but whoever wrote this may not be looking any more.
  const sleeps = () => t.p.clock.setSystemTime(Date.now() + (ahead += 22e3));
  await write("Restart staging");
  await message("Restart staging").locator("text=didn't take it.").waitFor();
  w.which = /\/unsend$/;
  w.meanwhile = sleeps;
  await message("Restart staging").locator("text=Send again").click();
  await message("Restart staging").locator(lost).waitFor();
  await sleep(5500); // by then it knows that it has slept
  await live(t.p);
  w.which = /\/pending\//;
  w.meanwhile = sleeps;
  const asked = t.s.ask("Bash", { command: "git push" });
  await card(t.p);
  await write("Not before Monday");
  assert.equal((await asked.answer).decision.behavior, "deny");
  await message("Not before Monday").locator(lost).waitFor();
  await sleep(300);
  assert.equal(c.got.length, 1);
  await t.p.fill("#input", "And not on a Friday");
  await t.p.waitForSelector("#send:not([disabled])"); // nothing waits for a Deny any more
  await t.p.fill("#input", "");
  await message("Not before Monday").locator("text=Send again").click();
  await until(() => c.got.length === 2, "it to go once somebody wants that");
  assert.match(c.got[1].text, /\] Not before Monday$/);
  c.running = false;
});

test("what was chosen doesn't change on the screen while it is on its way", async () => {
  await wired();
  const { p, s } = t, asked = s.ask("AskUserQuestion", { questions: [{ question: "Where to?", header: "Target", options: [{ label: "Staging" }, { label: "Production" }] }] });
  w.which = /\/pending\//;
  await card(p);
  const pick = (label) => p.locator(".ask .opt", { hasText: label }), on = async (label) => pick(label).locator("input").isChecked();
  await pick("Staging").click();
  w.hold();
  await p.click(".ask button >> text=Send answer");
  await until(() => w.held, "the answer to be on its way");
  await pick("Production").click();
  await p.locator(".ask .opt input").last().press("Space");
  assert.deepEqual([await on("Staging"), await on("Production")], [true, false]);
  w.release();
  assert.deepEqual((await asked.answer).decision.updatedInput.answers, { "Where to?": "Staging" });
  await until(async () => !(await p.locator(".ask").count()), "the card to go");
});

test("whether a message arrived is asked until there is an answer", { skip: CLOUD && "through a relay the connection is lost with the question, and it is asked again on the next one" }, async () => {
  await wired();
  w.which = /\/(send|check)$/;
  w.lose = "answer";
  await write("Arrived after all");
  await until(() => w.lost === 1, "the answer to be lost");
  w.lose = "request";
  await until(() => w.lost === 2, "the question to be lost as well");
  await t.p.waitForSelector(".meta:has-text('Waiting for the session')");
  await until(async () => !(await t.p.locator("text=Checking whether it arrived").count()), "the next one to be answered");
  assert.equal(await message("Arrived after all").count(), 1);
});

test("a message whose answer was lost stays in view until the computer's own record of it is there, and is never there twice", { skip: CLOUD && "through a relay the answer is lost with the connection" }, async () => {
  await wiredWithNews();
  await holdNews(true);
  const checked = t.p.waitForResponse(/\/check$/);
  w.lose = "answer";
  await write("Delete the old branch");
  await checked;
  await message("Delete the old branch").locator("text=Sending…").waitFor();
  await sleep(300);
  assert.equal(await message("Delete the old branch").count(), 1);
  await holdNews(false);
  await message("Delete the old branch").locator("text=Waiting for the session").waitFor();
  assert.equal(await message("Delete the old branch").count(), 1);

  // The page is loaded again, and by then the conversation has it.
  const c = t.s.courier();
  await until(() => c.got.length === 1, "the first");
  let again = null;
  await holdNews(true);
  w.meanwhile = async () => {
    await until(() => c.got.length === 2, "it to arrive");
    t.s.write(fromInbox(40, `[phone ${t.s.nonce}] And its tag`));
    await sleep(200);
    again = t.p.waitForResponse(/\/check$/);
    await t.p.reload();
  };
  await write("And its tag");
  await until(() => again, "the page to be loaded again");
  await again;
  await message("And its tag").locator("text=from a phone").waitFor();
  await sleep(300);
  assert.equal(await message("And its tag").count(), 1);

  // The connection is a new one before the answer comes, and so much has happened that the computer sends all of it anew.
  await holdNews(true);
  w.meanwhile = async () => {
    await until(() => c.got.length === 3, "it to arrive");
    t.s.write(...Array.from({ length: 210 }, (_, i) => user(50 + i, `Line ${i}`)), fromInbox(300, `[phone ${t.s.nonce}] And push that`));
    await sleep(300);
    const back = reconnect(t.p);
    await holdNews(false);
    await back;
    await message("And push that").locator("text=from a phone").waitFor();
  };
  const answered = t.p.waitForResponse(/\/send$/);
  await write("And push that");
  await answered;
  await sleep(300);
  assert.equal(await message("And push that").count(), 1);
  c.running = false;
});

test("a message that hadn't gone out yet when all was read anew stays in view as well, until the computer's own record of it is there", { skip: CLOUD && "through a relay the news comes with the answers" }, async () => {
  await wiredWithNews();
  const both = ["Delete the branches on this map", "And the tags"]; // the first waits for its picture, and the other one for the first
  w.which = /\/picture$/;
  w.hold();
  await t.p.setInputFiles("#file", { name: "map.png", mimeType: "image/png", buffer: png(40, 30) });
  await write(both[0]);
  await until(() => w.held, "its picture to be on its way");
  await write(both[1]);
  // Meanwhile they look at the list, and so much happens that the computer sends all of it anew.
  await t.p.click("#back");
  await t.p.waitForSelector("#v-list:not([hidden])");
  t.s.write(...Array.from({ length: 210 }, (_, i) => user(50 + i, `Line ${i}`)));
  await sleep(300);
  await openSession(t.p, t.s.sid);
  await t.p.waitForSelector("text=Earlier messages");
  await holdNews(true);
  let answers = 0;
  t.p.on("requestfinished", (r) => { if (/\/send$/.test(r.url())) answers++; });
  w.release();
  await until(() => answers === 2, "the computer to have both");
  await sleep(300);
  for (const words of both) assert.equal(await message(words).locator("text=Sending…").count(), 1, words);
  await holdNews(false);
  for (const words of both) {
    await message(words).locator("text=Waiting for the session").waitFor();
    assert.equal(await message(words).count(), 1);
  }
});

test("a page that is loaded again still has what it was sending", async () => {
  await wired();
  w.hold();
  await write("Then update the changelog");
  await until(() => w.held, "it to be on its way");
  await t.p.reload();
  await live(t.p);
  await t.p.waitForSelector("text=Not sent: it didn't reach your computer.");
  assert.equal(await message("Then update the changelog").count(), 1);
  await t.p.click("text=Remove");
  await until(async () => !(await message("Then update the changelog").count()), "it to go");
  await t.p.reload();
  await live(t.p);
  await t.p.waitForSelector("#thread:not([hidden])");
  assert.equal(await message("Then update the changelog").count(), 0);

  // And what was to go once a request had been denied, when the phone ends the page just then.
  w.which = /\/pending\//;
  t.s.ask("Bash", { command: "git push" });
  await card(t.p);
  w.held = 0;
  w.hold();
  await write("Not before Monday");
  await until(() => w.held, "the Deny to be on its way");
  const kept = await t.p.evaluate(() => Object.entries(sessionStorage));
  await t.p.addInitScript((all) => { sessionStorage.clear(); for (const [k, v] of all) sessionStorage.setItem(k, v); }, kept); // here it could still write something there
  await t.p.reload();
  await live(t.p);
  await message("Not before Monday").locator("text=Not sent: it didn't reach your computer.").waitFor();
  assert.equal(await t.p.inputValue("#input"), "");
});

// The session is shared another way as well, so it goes on when only the one that this phone uses is turned off. At home that is through a relay
// where nobody is.
const alsoElsewhere = async (open = shared) => {
  const { daemon } = t.w, anew = async () => { await daemon.kill(); await daemon.up(); };
  if (!CLOUD) {
    daemon.config.cloud = { relay: "ws://127.0.0.1:9/v1", app: "https://app.example.org/" };
    await anew();
  }
  await open();
  const other = await t.w.session("production", { title: "production", lines: [user(1, "Hello")] }), { sid } = t.s; // or a computer has no reason to be at the relay
  const way = (on, scope = SCOPE) => daemon.call("POST", `/local/session/${on ? "on" : "off"}`, { sid, scope });
  await way(true, CLOUD ? "lan" : "cloud");
  return { way, async end() {
    for (const s of [sid, other.sid]) await daemon.call("POST", "/local/session/off", { sid: s });
    delete daemon.config.cloud;
    if (!CLOUD) await anew();
  } };
};
const RELOADED = "Not confirmed: this session was reloaded, and Claude may already have it. Check above before you send it again.";

test("the computer's slash-rc is started again: what waited goes on waiting, and what was on its way says so", async () => {
  await shared();
  await write("Then run the linter");
  await t.p.waitForSelector("text=Waiting for the session");
  await restart();
  await until(async () => /Waiting for the session/.test(await message("Then run the linter").innerText()), "it to be waiting still");
  const c = t.s.courier("c1", { take: () => { c.running = false; return null; } }); // takes it, and nothing more is heard
  await until(() => c.got.length, "it to be handed over");
  await t.p.waitForSelector("text=Handing it to Claude Code");
  await restart();
  await message("Then run the linter").locator(`text=${RELOADED}`).waitFor();
  assert.equal(await message("Then run the linter").count(), 1);
  assert.equal(c.got.length, 1);
});

test("a session that was closed and shared anew while this phone was away was reloaded, and nothing says that the computer had started again", { skip: CLOUD && "through a relay the news comes with the answers" }, async () => {
  await wiredWithNews();
  const c = t.s.courier();
  await write("Then run the linter");
  await message("Then run the linter").locator("text=Sent").waitFor();
  c.running = false;
  await holdNews(true);
  await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid });
  t.s = await t.w.session(t.s.sid, { title: "atlas", lines: [user(1, "Hello")] });
  const back = reconnect(t.p);
  await holdNews(false);
  await back;
  await message("Then run the linter").locator(`text=${RELOADED}`).waitFor();
  assert.equal(await t.p.locator(".toast").count(), 0);
});

test("a session that closes says what it didn't take, and gives the words back", async () => {
  await shared();
  const other = await t.w.session("production", { title: "production", lines: [user(1, "Hello")] }); // or a computer has no reason to be at the relay
  await write("Then run the linter");
  await t.p.waitForSelector("text=Waiting for the session");
  t.s.ask("Bash", { command: "git push" });
  await card(t.p);
  await t.p.fill("#input", "And one more th");
  await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid, why: "slash-rc was stopped" });
  assert.match(await t.p.locator(".toast:has-text('Session closed')").innerText(), /\bslash-rc was stopped\./); // the name begins no sentence with a capital
  await t.p.waitForSelector(".toast.error:has-text(\"Your message wasn't delivered\"):has-text('Then run the linter')");
  await t.p.waitForSelector("#v-list:not([hidden])");
  await tidy();
  // While this phone looks at the list, and while it is away.
  for (const away of [false, true]) {
    t.s = await t.w.session(t.s.sid, { title: "atlas", lines: [user(1, "Hello")] });
    await openSession(t.p, t.s.sid);
    assert.equal(await t.p.inputValue("#input"), "Then run the linter\n\nAnd one more th");
    await t.p.click("#send");
    if (!away) { // half of it was about that request
      assert.match(await t.p.locator("#confirm").innerText(), /That has been answered already\s+Send this to Claude as a message\?/);
      await t.p.click("#confirm-ok");
    }
    await t.p.waitForSelector("text=Waiting for the session");
    await t.p.click("#back");
    await t.p.waitForSelector("#v-list:not([hidden])");
    if (away) await restart(() => fs.rmSync(path.join(t.w.daemon.dir, "on", `${t.s.sid}.json`)));
    else await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid });
    await t.p.waitForSelector(`.toast.error:has-text("${away ? "may not have been delivered" : "wasn't delivered"}")`);
    await tidy();
  }
  await t.w.daemon.call("POST", "/local/session/off", { sid: other.sid });
});

test("a session that closes gives back what Claude refused as well, and what it took and never showed: the app says how sure that is", async () => {
  await wired();
  const other = await t.w.session("production", { title: "production", lines: [user(1, "Hello")] }), words = "Ticket 4711 gets the old prices"; // or a computer has no reason to be at the relay
  const off = () => t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid });
  for (const [take, state, says, how] of [
    ["failed", "didn't take it.", "wasn't delivered", off],
    ["ids", "Sent", "may not have been delivered", off],
    ["ids", "Sent", "may not have been delivered", () => restart(() => fs.rmSync(path.join(t.w.daemon.dir, "on", `${t.s.sid}.json`)))], // while this phone is away
    ["failed", "didn't take it.", "wasn't delivered", async () => { // while it is about to go again
      w.which = /\/unsend$/;
      w.hold();
      await message(words).locator("text=Send again").click();
      await until(() => w.held, "it to be on its way");
      await off();
    }],
  ]) {
    const c = t.s.courier("c1", { take: () => take });
    await write(words);
    await message(words).locator(`text=${state}`).waitFor();
    c.running = false;
    await how();
    await t.p.locator(".toast.error", { hasText: `Your message ${says}` }).filter({ hasText: words }).waitFor();
    assert.equal(await closings().count(), 1, "it says once that the session is closed");
    await t.p.waitForSelector("#v-list:not([hidden])");
    w.release();
    await sleep(300);
    assert.equal(await t.p.locator(".toast", { hasText: "Not sent again" }).count(), 0);
    await tidy();
    t.s = await t.w.session(t.s.sid, { title: "atlas", lines: [user(1, "Hello")] });
    await openSession(t.p, t.s.sid);
    assert.deepEqual([await t.p.inputValue("#input"), await message(words).count(), c.got.length], [words, 0, 1]);
  }
  await t.w.daemon.call("POST", "/local/session/off", { sid: other.sid });
});

test("the word that a session is closed can come after the answer to Send again", { skip: CLOUD && "through a relay the news comes with the answers" }, async () => {
  await wiredWithNews();
  const words = "Restart staging";
  for (const loaded of [false, true]) {
    const c = t.s.courier("c1", { take: () => "failed" }), answer = t.p.waitForResponse(/\/unsend$/);
    await write(words);
    await message(words).locator("text=didn't take it.").waitFor();
    c.running = false;
    await holdNews(true);
    await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid });
    await message(words).locator("text=Send again").click();
    await answer;
    await sleep(500);
    assert.deepEqual([await message(words).count(), await t.p.locator(".toast").count()], [1, 0]); // nobody says that it arrived
    if (loaded) await t.p.reload();
    else await holdNews(false);
    await t.p.locator(".toast.error", { hasText: "Your message wasn't delivered" }).filter({ hasText: words }).waitFor();
    await tidy();
    t.s = await t.w.session(t.s.sid, { title: "atlas", lines: [user(1, "Hello")] });
    await openSession(t.p, t.s.sid);
    assert.deepEqual([await t.p.inputValue("#input"), await message(words).count(), c.got.length], [words, 0, 1]);
  }
});

test("what was on its way when the session closed comes back in the order in which it was written, also if the computer's refusal is there before the word that it is closed", { skip: CLOUD && "through a relay the news comes with the answers" }, async () => {
  await wiredWithNews();
  const all = ["Delete the old branches", "Then deploy", "And tell the others"], refused = t.p.waitForResponse(/\/send$/);
  w.hold();
  for (const words of all) await write(words);
  await until(() => w.held, "the first to be on its way");
  await holdNews(true);
  await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid });
  w.release();
  await refused;
  await sleep(300);
  assert.deepEqual([await t.p.locator("#thread .msg.user", { hasText: "Not sent: it didn't reach your computer." }).count(), await t.p.locator(".toast").count(), await t.p.inputValue("#input")], [3, 0, ""]);
  await holdNews(false);
  await lost("3 messages weren't", ...all).waitFor();
  await tidy();
  await again();
  assert.equal(await t.p.inputValue("#input"), all.join("\n\n"));
});

test("while they look at the list, the computer's word counts: nothing is said of what has arrived, and what this phone doesn't know any more comes back as well", async () => {
  await shared();
  const other = await t.w.session("production", { title: "production", lines: [user(1, "Hello")] }), all = ["Run the tests", "Fix the first one", "And push that"]; // or a computer has no reason to be at the relay
  const read = async () => (await t.w.daemon.call("GET", "/local/status")).sessions.find((s) => s.sid === t.s.sid).lastActivity;
  for (const loaded of [false, true]) {
    const c = t.s.courier("c1", { take: (m) => { if (m.text.includes(all[1])) c.running = false; return "ids"; } });
    for (const [i, words] of all.entries()) {
      await write(words);
      await message(words).locator(`text=${i < 2 ? "Sent" : "Waiting for the session"}`).waitFor();
    }
    await t.p.click("#back");
    await t.p.waitForSelector("#v-list:not([hidden])");
    if (loaded) {
      await t.p.reload();
      await live(t.p);
      await t.p.waitForSelector(`a[href="#/s/${t.s.sid}"]`);
    }
    const before = await read();
    t.s.write(fromInbox(300, `[phone ${t.s.nonce}] ${all[0]}`));
    await until(async () => (await read()) !== before, "the first to be in the conversation");
    await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid });
    await lost("2 messages may not have been", all[1], all[2]).filter({ hasNotText: all[0] }).waitFor();
    assert.equal(await closings().count(), 0, "it wasn't on the screen");
    await tidy();
    await again();
    assert.equal(await t.p.inputValue("#input"), all.slice(1).join("\n\n"));
    await t.p.fill("#input", "");
  }
  await t.w.daemon.call("POST", "/local/session/off", { sid: other.sid });
});

test("what the computer had forgotten when it started again isn't lost without a word, should the session close before it is on the screen again", async () => {
  await shared();
  const c = t.s.courier();
  await write("Ticket 4711 gets the old prices");
  await message("Ticket 4711 gets the old prices").locator("text=Sent").waitFor();
  c.running = false;
  await t.p.click("#back");
  await t.p.waitForSelector("#v-list:not([hidden])");
  await restart();
  await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid });
  await lost("Your message may not have been", "Ticket 4711 gets the old prices").waitFor();
  await tidy();
  await again();
  assert.equal(await t.p.inputValue("#input"), "Ticket 4711 gets the old prices");
});

test("with an older computer, which only tells of what still waited, nothing goes without a word", async () => {
  const before = async (p) => {
    w = await wire(p);
    await p.addInitScript(() => {
      const { parse } = JSON;
      JSON.parse = (...a) => {
        const x = parse(...a);
        if (x?.d?.left) x.d = { ...x.d, maybe: undefined, left: x.d.left.filter((m) => m.state === "queued").map(({ state, ts, ...m }) => m) };
        return x;
      };
    });
  };
  await shared(undefined, { serviceWorkers: "block", before });
  const other = await t.w.session("production", { title: "production", lines: [user(1, "Hello")] }), words = "Ticket 4711 gets the old prices"; // or a computer has no reason to be at the relay
  for (const [take, state, says] of [["ids", "Sent", "may not have been"], ["failed", "didn't take it.", "wasn't"], [null, "Waiting for the session", "wasn't"]]) {
    const c = take && t.s.courier("c1", { take: () => take });
    await write(words);
    await message(words).locator(`text=${state}`).waitFor();
    if (c) c.running = false;
    await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid });
    await lost(`Your message ${says}`, words).waitFor();
    await tidy();
    await again();
    assert.equal(await t.p.inputValue("#input"), words);
  }
  await t.w.daemon.call("POST", "/local/session/off", { sid: other.sid });
});

test("where only the way that this phone comes in is turned off, it hears what becomes of its message once that is known, and once that the session is closed", async () => {
  const { way, end } = await alsoElsewhere(), { daemon } = t.w, { sid } = t.s, words = "Ticket 4711 gets the old prices";
  for (const [then, says] of [
    [(id) => daemon.call("POST", "/local/delivered", { sid, ids: [], failed: [id] }), "wasn't"],
    [() => daemon.call("POST", "/local/session/off", { sid }), "may not have been"],
  ]) {
    const c = t.s.courier("c1", { take: () => null }); // takes it, and nothing more is heard
    await write(words);
    await message(words).locator("text=Handing it to Claude Code").waitFor();
    c.running = false;
    await way(false);
    await closings().waitFor();
    await t.p.waitForSelector("#v-list:not([hidden])");
    await sleep(200);
    assert.equal(await t.p.locator(".toast.error").count(), 0, "nobody knows yet");
    await then(c.got[0].id);
    await lost(`Your message ${says}`, words).waitFor();
    assert.equal(await closings().count(), 1);
    await tidy();
    await again();
    assert.deepEqual([await t.p.inputValue("#input"), await message(words).count()], [words, 0]);
  }
  await end();
});

test("a message isn't gone without a word if this phone's way was off for a moment while it was away, nor given back twice if it wasn't", { skip: CLOUD && "through a relay the news comes with the answers" }, async () => {
  const noted = (p) => p.addInitScript(() => {
    const { parse } = JSON;
    window.gone = [];
    JSON.parse = (...a) => { const x = parse(...a); if (x?.e === "gone") window.gone.push(x.d); return x; };
  });
  const { way, end } = await alsoElsewhere(() => wiredWithNews(noted)), words = "Ticket 4711 gets the old prices", heardLate = () => t.p.evaluate(() => window.gone.some((d) => d.late));
  await write(words);
  await message(words).locator("text=Waiting for the session").waitFor();
  await holdNews(true);
  await way(false);
  await way(true);
  const back = reconnect(t.p);
  await holdNews(false);
  await back;
  await message(words).locator("text=Claude Code didn't take it.").waitFor();
  assert.deepEqual([await t.p.locator(".toast").count(), await heardLate()], [0, false]);
  // It hears of this one, but what it says next is lost with its connection. So the computer can't tell, and says it again on the next one.
  await message(words).locator("text=Remove").click();
  await message(words).waitFor({ state: "detached" });
  await write(words);
  await message(words).locator("text=Waiting for the session").waitFor();
  let lose = 1;
  await t.p.route(/\/api\/watch$/, (r) => (lose-- > 0 ? r.abort() : r.continue()));
  await way(false);
  await until(heardLate, "the computer to say it once more");
  await live(t.p);
  assert.deepEqual([await closings().count(), await t.p.locator(".toast.error").count(), await lost("Your message wasn't", words).count()], [1, 1, 1]);
  await tidy();
  await again();
  assert.deepEqual([await t.p.inputValue("#input"), await message(words).count()], [words, 0]);
  await end();
});

test("what waited for its Deny when the session closed wasn't delivered", async () => {
  await wired();
  const other = await t.w.session("production", { title: "production", lines: [user(1, "Hello")] });
  w.which = /\/pending\//;
  t.s.ask("Bash", { command: "git push" });
  await card(t.p);
  w.hold();
  await write("Not before Monday");
  await until(() => w.held, "the Deny to be on its way");
  await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid });
  await t.p.waitForSelector(".toast.error:has-text(\"Your message wasn't delivered\"):has-text('Not before Monday')");
  w.release();
  await t.w.daemon.call("POST", "/local/session/off", { sid: other.sid });
});

test("a question and the settings go with the session they are about, and nothing is sent in another one", async () => {
  await shared();
  const other = await t.w.session("production", { title: "production", lines: [user(1, "Hello")] }), went = (sid) => t.p.evaluate((to) => { location.hash = `#/s/${to}`; }, sid); // as a swipe back does
  const waits = async () => (await t.w.daemon.call("GET", "/local/status")).sessions.map((s) => s.queued);
  await went(other.sid);
  await t.p.waitForSelector("#name:has-text('production')");
  await t.p.fill("#input", "Draft, not finished:");
  await went(t.s.sid);
  const h = t.s.ask("Bash", { command: "git push" });
  await card(t.p);
  await t.p.fill("#input", "Not on a Friday");
  h.cancel(); // somebody answers it at the computer
  await until(async () => !(await t.p.locator(".ask").count()), "the card to go");
  await t.p.click("#send:not([disabled])");
  assert.match(await t.p.locator("#confirm").innerText(), /That has been answered already\s+Send this to Claude as a message\?/);
  await went(other.sid);
  await t.p.waitForSelector("#confirm:not([open])", { state: "attached" });
  await sleep(300);
  assert.deepEqual([await t.p.inputValue("#input"), await t.p.evaluate(() => document.activeElement.id === "input"), await waits()], ["Draft, not finished:", false, [0, 0]]);

  await t.p.click("#menu");
  await t.p.waitForSelector("#settings[open] #turn-off");
  await went(t.s.sid);
  await t.p.waitForSelector("#settings:not([open])", { state: "attached" });
  assert.equal(await t.p.inputValue("#input"), "Not on a Friday");
  await t.w.daemon.call("POST", "/local/session/off", { sid: other.sid });
});

test("a session that closes while this phone is away may have lost what the computer had just taken: the app says so, and gives the words back", { skip: CLOUD && "through a relay the news comes with the answers" }, async () => {
  await wiredWithNews();
  await holdNews(true);
  const answer = t.p.waitForResponse(/\/send$/);
  await write("Ticket 4711 gets the old prices");
  await answer;
  await sleep(200);
  await message("Ticket 4711 gets the old prices").locator("text=Sending…").waitFor(); // all it knows is that the computer has it
  await t.w.daemon.call("POST", "/local/session/off", { sid: t.s.sid });
  const back = reconnect(t.p);
  await holdNews(false);
  await back;
  await t.p.waitForSelector(".toast.error:has-text('Your message may not have been delivered'):has-text('Ticket 4711 gets the old prices')");
  await tidy();
  t.s = await t.w.session(t.s.sid, { title: "atlas", lines: [user(1, "Hello")] });
  await openSession(t.p, t.s.sid);
  assert.equal(await t.p.inputValue("#input"), "Ticket 4711 gets the old prices");
});

test("a question that takes one answer gets one", async () => {
  await shared();
  const ask = () => t.s.ask("AskUserQuestion", { questions: [{ question: "Which database?", header: "DB", options: [{ label: "PostgreSQL" }, { label: "SQLite" }] }] });
  const h = ask(), c = await card(t.p), picked = () => c.locator(".opt:has(:checked)").allInnerTexts();
  await c.locator(".opt", { hasText: "PostgreSQL" }).click();
  await c.locator(".opt", { hasText: "SQLite" }).click();
  assert.deepEqual(await picked(), ["SQLite"]);
  await t.p.fill("#input", "DuckDB");
  assert.equal(await text("#note"), "Sending this answers the question, instead of “SQLite”.");
  await sleep(100); // the line above the box has moved the card
  await (await card(t.p)).locator('[data-d="answer"]').click(); // sends what is marked, and leaves the words alone
  assert.deepEqual((await h.answer).decision.updatedInput.answers, { "Which database?": "SQLite" });
  assert.equal(await t.p.inputValue("#input"), "DuckDB");
  await until(async () => !(await t.p.locator(".ask").count()), "the card to go");
  const again = ask();
  await (await card(t.p)).locator(".opt", { hasText: "PostgreSQL" }).click();
  await t.p.click("#send:not([disabled])");
  await t.p.click("#confirm-ok"); // the words were begun for the one before
  assert.deepEqual((await again.answer).decision.updatedInput.answers, { "Which database?": "DuckDB" });
});

test("a prompt that was left to the computer is still a prompt", async () => {
  await shared([user(1, "Hello"), say(2, "m2", "Hi.")]);
  const c = t.s.courier();
  await t.s.event("prompt", { at: Date.now() });
  const h = t.s.ask("Bash", { command: "npm test" });
  await card(t.p);
  await t.p.click('[data-d="leave"]');
  await h.answer;
  await until(async () => /Asking at the computer/.test(await text("#subtitle")), "the session to say so");
  assert.equal(await t.p.getAttribute("#send", "aria-label"), "Stop Claude");
  await t.p.click("#back");
  await t.p.waitForSelector(".sessions .state:has-text('Asking at the computer')");
  t.s.write(use(3, "m3", "toolu_1", "Bash", { command: "npm test" }), result(4, "toolu_1", "ok"));
  await t.p.waitForSelector(".sessions .state:has-text('Working')");
  c.running = false;
});

test("turned sideways, a command that no longer fits says that there is more", async () => {
  await shared();
  t.s.ask("Bash", { command: Array.from({ length: 7 }, (_, i) => `echo step ${i + 1}`).join("\n") });
  const c = await card(t.p), all = () => c.evaluate((n) => { const e = n.querySelector(".asked"); return e.scrollHeight <= e.clientHeight + 4; });
  assert.deepEqual([await c.locator('[data-d="allow"]').count(), await all()], [1, true]);
  await t.p.setViewportSize({ width: 844, height: 390 });
  await until(() => c.getAttribute("data-more").then((x) => x !== null), "it to say so");
  assert.equal(await c.locator(".asked").getAttribute("tabindex"), "0", "it can be scrolled with a keyboard");
});
