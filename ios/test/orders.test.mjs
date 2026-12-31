// Another model and the session's own commands, ordered from the iPhone: with a real computer and relay, and Claude Code's mod played by the test. What the phone
// asks before, that nothing goes twice, and where /clear leads. The computer's own side is in test/orders.test.mjs.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { sleep, until } from "../../test/support/daemon.mjs";
import { user } from "../../test/support/transcripts.mjs";
import { Neighbours, now } from "./neighbours.mjs";
import { build } from "./program.mjs";
import { toast } from "./world.mjs";

const skip = build() || false, CLEARS = "This empties the conversation, and you go on in a new one. Guests don't see that until you share it with them.";

// Ada's iPhone with "work" on the screen, and the mod in it.
async function start(t, { friends = false } = {}) {
  const w = friends ? await Neighbours.meet(t, "studio") : await Neighbours.start(t, "studio");
  if (!friends) { w.d = w.computers.studio; w.ada = await w.knows(await w.iPhone("iPhone app"), "studio"); w.on = w.ada.at.studio; }
  w.s = await w.work();
  const courier = w.s.courier();
  t.after(() => { courier.running = false; });
  await w.own((all) => all.find((x) => x.id === "work")?.orders === "ok", "the session to take orders");
  await w.ada.open("work", w.on);
  w.order = (state, name) => w.ada.sees((x) => x.orders.find((o) => o.name === name && o.state === state), `${name} to be ${state}`);
  w.did = (order, more) => w.s.mod({ did: { id: order.id, ok: true, ...more } });
  return w;
}

test("the model: what there is, what came of it, and what another plugin made of it", { skip }, async (t) => {
  const w = await start(t), { ada } = w;
  const menu = await ada.do("menu");
  assert.deepEqual([menu.model, menu.models, menu.commands.map((c) => c[0])], ["claude-opus-5-6", ["default", "opus", "sonnet"], ["compact", "context", "clear", "exit", "fix", "docs:write"]]);
  assert.deepEqual((await ada.do("menu", { typed: "c" })).commands.map((c) => c[0]), ["compact", "context", "clear", "docs:write"], "those that begin with it come first");
  assert.equal(await ada.do("use", { name: "sonnet" }), "done");
  const { order } = await w.s.first;
  assert.deepEqual([order.do, order.name], ["model", "sonnet"]);
  await w.order("runs", "sonnet");
  assert.match((await ada.do("use", { name: "opus" })).failed, /still on its way/);
  await w.did(order, { value: "sonnet", model: "claude-sonnet-5-6" });
  assert.deepEqual([(await w.order("done", "sonnet")).became, (await w.order("done", "sonnet")).other], ["sonnet", false]);
  const next = w.s.mod();
  await ada.do("use", { name: "opus" });
  await w.did((await next).order, { value: "haiku", model: "claude-haiku-5-5" });
  const other = await w.order("done", "opus");
  assert.deepEqual([other.other, other.became], [true, "haiku"]);
});

test("a command runs once; /clear and /exit ask first, in the computer's words", { skip }, async (t) => {
  const w = await start(t), { ada } = w;
  await ada.do("menu");
  assert.deepEqual(await ada.do("run", { name: "clear" }), { asks: CLEARS });
  assert.match((await ada.do("run", { name: "exit" })).asks, /^This ends Claude Code/);
  await sleep(300);
  assert.deepEqual((await ada.screen()).orders, [], "nothing has gone out");
  assert.equal(await ada.do("run", { name: "context" }), "done");
  const { order } = await w.s.first;
  await w.did(order, { text: "**3k** of 200k" });
  assert.equal((await w.order("done", "context")).text, "**3k** of 200k");
  // One that Claude is too busy for.
  await w.s.event("prompt", { prompt: "p9" });
  await until(async () => (await ada.do("own and shared")).own.find((x) => x.id === "work").state === "working", "Claude to work");
  assert.match((await ada.do("run", { name: "compact" })).failed, /busy/);
  assert.equal((await ada.screen()).orders.length, 1);
});

test("an order without an answer isn't given again: the next connection says what became of it", { skip }, async (t) => {
  const w = await start(t), { ada } = w;
  await ada.do("menu");
  w.d.child.kill("SIGSTOP");
  const running = ada.do("run", { name: "context" });
  await ada.sees((x) => x.orders[0]?.state === "sending", "it to be on its way");
  await ada.do("retry", { on: w.on });
  assert.ok((await running).failed);
  assert.equal((await ada.screen()).orders[0].state, "unsure");
  w.d.child.kill("SIGCONT");
  await ada.live(w.on);
  const [o, ...more] = await ada.sees((x) => x.ready && !["unsure", "sending"].includes(x.orders[0].state) && x.orders, "what became of it");
  assert.equal(more.length, 0);
  if (o.state === "failed") assert.equal(o.error, "It didn't reach your computer. Nothing was changed."); else assert.match(o.state, /waits|runs/);
  // The computer was started again while one ran: nobody knows, and nothing is repeated.
  const given = o.state === "failed" ? (await ada.do("run", { name: "compact" }), (await w.s.first).order) : (await w.s.first).order;
  await w.order("runs", given.name);
  await w.d.kill();
  await w.d.up();
  await ada.do("retry", { on: w.on });
  assert.match((await w.order("unknown", given.name)).error, /^Your computer didn't say how that went/);
});

// As Claude Code does it: the old session's hook says that it was cleared, one of the new one says so in the same process, and the mod names both.
async function clears(w, order, { shares = true } = {}) {
  await until(() => fs.existsSync(`${w.d.dir}/clearing`), "the computer to expect it");
  await w.s.event("end", { reason: "clear" });
  if (!shares) return;
  await sleep(400);
  const transcript = `${w.d.dir}/fresh.jsonl`;
  fs.writeFileSync(transcript, "");
  await Promise.all([w.d.call("POST", "/local/session/cleared", { sid: "fresh", pid: process.pid, transcript }, { timeoutMs: 10e3 }), w.d.call("POST", "/local/session/cleared", { sid: "fresh", mid: "m1", id: order.id, was: "work" }, { timeoutMs: 10e3 })]);
}

test("/clear leads to the new session: the old one stays with “Clearing…” until it is there, and what was written comes along", { skip }, async (t) => {
  const w = await start(t), { ada } = w;
  await ada.do("menu");
  await ada.do("type", { text: "And then" });
  assert.equal(await ada.do("run", { name: "clear", knows: true }), "done");
  const { order } = await w.s.first, done = clears(w, order);
  await ada.sees((x) => x.session === "work" && x.clearing && !x.ready, "Clearing…");
  await done;
  const fresh = await ada.sees((x) => x.session === "fresh" && x.ready && x, "the new session");
  assert.deepEqual([fresh.draft, fresh.clearing, fresh.items], ["And then", false, []]);
  await w.own((all) => all.map((s) => s.id).sort().join() === "atlas,fresh", "the new one in the list");
  assert.deepEqual((await ada.toasts()).filter((x) => /closed|cleared/i.test(x.join())), []);
});

test("/clear with the connection gone meanwhile: the next one says where it goes on", { skip }, async (t) => {
  const w = await start(t), { ada } = w;
  await ada.do("menu");
  await ada.do("run", { name: "clear", knows: true });
  const { order } = await w.s.first;
  await w.order("runs", "clear");
  await ada.do("drop", { on: w.on });
  await until(async () => (await ada.computer(w.on)).state !== "live", "the phone to be away");
  await clears(w, order);
  await ada.do("connect", { on: w.on });
  await ada.sees((x) => x.session === "fresh", "the new session", 30e3);
});

test("/clear without a session that goes on: after a while the list, and what to do", { skip }, async (t) => {
  const w = await start(t), { ada } = w;
  await ada.do("menu");
  await ada.do("within", { on: w.on, ms: 700 });
  await ada.do("run", { name: "clear", knows: true });
  const { order } = await w.s.first;
  await clears(w, order, { shares: false });
  assert.deepEqual((await toast(ada, /was cleared/)).slice(0, 2), ["The conversation was cleared.", "Type /slash-rc on your computer to go on here."]);
  assert.equal(await ada.screen(), null);
  // And one that somebody typed at the computer ends as ever.
  await ada.open("atlas", w.on);
  await w.d.call("POST", "/local/event", { sid: "atlas", event: "end", reason: "clear" });
  await toast(ada, /Session closed/);
  assert.equal(await ada.screen(), null);
});

test("a suggestion that is only a command runs as the owner's own, and /clear asks first there, too", { skip }, async (t) => {
  const w = await start(t, { friends: true }), { ada, bob } = w;
  await w.comes();
  await w.share("work");
  await w.bobOpens("work");
  await bob.do("send", { text: "/clear" });
  await bob.sees((x) => x.suggestions.length, "it to be open");
  const one = await ada.sees((x) => x.suggestions[0], "the suggestion");
  assert.equal(one.command, "clear");
  assert.deepEqual(await ada.do("accept", { text: "/clear" }), { asks: CLEARS });
  assert.equal((await bob.screen()).suggestions[0].state, "open");
  assert.equal(await ada.do("accept", { text: "/clear", knows: true }), "done");
  const { order } = await w.s.first;
  assert.equal(order.name, "clear");
  await clears(w, order);
  await ada.sees((x) => x.session === "fresh", "the phone to go along");
  await toast(bob, /^Not shared any more/);
  assert.deepEqual((await bob.do("own and shared")).shared, []);
});

test("a suggested command that didn't run is open again, is no news a second time, and a new tap is a new order", { skip }, async (t) => {
  const w = await start(t, { friends: true }), { ada, bob } = w;
  await w.comes();
  await w.share("work");
  await w.bobOpens("work");
  await bob.do("send", { text: "/context" });
  const one = await ada.sees((x) => x.suggestions[0], "the suggestion");
  assert.equal(await ada.do("accept", { text: "/context" }), "done");
  const { order } = await w.s.first;
  await ada.sees((x) => !x.suggestions.length, "it to be gone");
  const next = w.s.mod(), told = async () => (await ada.toasts()).filter((x) => /suggested something/.test(x[0])).length, before = await told();
  await w.s.mod({ did: { id: order.id, ok: false, error: "A dialog is open at the computer." } });
  await w.order("failed", "context");
  assert.equal((await ada.sees((x) => x.suggestions[0], "it once more")).id, one.id);
  await bob.sees((x) => x.suggestions[0]?.state === "open", "it to be open for bob, too");
  assert.ok(await told() <= before, "it is no news");
  assert.equal(await ada.do("accept", { text: "/context" }), "done");
  const again = (await next).order;
  assert.notEqual(again.id, order.id);
  await w.did(again, { text: "3k" });
  await w.order("done", "context");
});
