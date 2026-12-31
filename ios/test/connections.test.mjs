// What is connected to a computer, as the iPhone app says it, and how it ends that: against a computer that is played, for the words, and against real ones. What a
// computer allows is tested in test/connections.test.mjs. The words for a line are compared with the web app's own.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { sleep, until } from "../../test/support/daemon.mjs";
import { chatLine, phoneLine } from "../../web/connections.js";
import { Accounts, WANTS_PASS, signsIn, computer } from "./accounts.mjs";
import { Phone } from "./phone.mjs";
import { build } from "./program.mjs";
import { taken } from "./somebody.mjs";
import { Town } from "./town.mjs";
import { World } from "./world.mjs";

const skip = build() || false, DAY = 864e5, ago = (ms) => new Date(Date.now() - ms).toISOString();
const PHONES = [
  { id: "me", name: "iPhone", me: true, own: true, here: true, ways: ["home", "cloud"], created: ago(40 * DAY), lastSeen: ago(0) },
  { id: "old", name: "Pixel", own: true, here: false, ways: ["cloud"], created: ago(400 * DAY), lastSeen: ago(DAY), by: { id: "me", name: "iPhone" } },
  { id: "twin", name: "Pixel", own: false, here: true, ways: ["home"], created: ago(3 * DAY), lastSeen: null, by: { gone: true } },
];
const CHATS = [
  { id: "slack", name: "Slack", state: "on", readers: "everybody in its workspace that you let read it", people: [{ id: "1", name: "sam", lastSeen: ago(0) }, { id: "2", name: "kim", lastSeen: null }] },
  { id: "telegram", name: "Telegram", state: "refused", readers: "you", people: [{ id: "1", name: "sam", lastSeen: null }] },
  { id: "discord", name: "Discord", state: "connecting", readers: "you", people: [] },
];
const shared = (sid, title, places, more) => ({ sid, title, cwd: `/work/${sid}`, places, sees: true, ...more });
const SAYS = { all: true, computer: "studio", version: "1", phones: PHONES, chats: CHATS, others: 0, sessions: [shared("s", "Retries", ["home", "cloud", "slack"], { opened: { slack: "me" } }), shared("b", "Notes", ["slack"], { opened: { slack: "old" }, sees: false })] };

// A phone on whose screen that stands. says: what the computer answers.
async function stands(t, says, does = () => {}) {
  const p = new Phone(), c = await taken(p, t, { on: (url, b, res) => (url === "/api/connections" ? { body: c.says } : /^\/api\/(devices\/|sessions|chats)/.test(url) ? does(url, b, res) : undefined), session: { title: "Retries" } });
  c.says = says;
  c.asked.length = 0;
  p.knows = async () => { await p.do("connections", { ask: true }); await sleep(150); return p.do("connections"); };
  p.first = await p.knows();
  return Object.assign(p, { c });
}
const lined = (all) => all.map(([, ...x]) => x);

test("each phone and chat app has a line, in the web app's words", { skip }, async (t) => {
  const p = await stands(t, SAYS), at = "Somebody";
  for (const says of [SAYS, { ...SAYS, others: 2 }, { ...SAYS, sessions: SAYS.sessions.slice(1) }, { ...SAYS, sessions: [] }, { ...SAYS, sessions: ["a", "b", "c", "d"].map((x) => shared(x, `Session ${x}`, ["home"])) },
    { ...SAYS, sessions: [...SAYS.sessions, shared("c", "A name that goes on and on and on and on and on and on", ["cloud"]), shared("d", "Third", ["cloud"])], others: 1 }]) {
    p.c.says = says;
    const { lines, note, others } = await p.knows();
    assert.deepEqual(lined(lines), [...says.phones.map((x) => [x.me ? "iPhone, this one" : x.name, phoneLine(x, says)]), ...says.chats.map((x) => [x.name, chatLine(x, says, at)])]);
    assert.equal(note, says.sessions.length || says.others ? null : "Nothing is shared right now.");
    assert.equal(others, says.others === 2 ? "2 more sessions are shared, but not through slash-rc Cloud. This phone doesn't see them." : says.others ? "One more session is shared, but not through slash-rc Cloud. This phone doesn't see it." : null);
  }
});

test("the sheet of a phone and of a chat app, and what this phone's own end would close", { skip }, async (t) => {
  const p = await stands(t, SAYS), thing = (id) => p.do("thing", { thing: id }), facts = async (id) => Object.fromEntries((await thing(id)).facts);
  const me = await thing("me");
  assert.deepEqual([me.title, me.ends], ["iPhone, this one", "Unpair this phone"]);
  assert.deepEqual((await facts("me")).Connects, ["At home and through slash-rc Cloud"]);
  assert.deepEqual([(await facts("old"))["Let in by"], (await facts("twin"))["Let in by"], (await facts("twin"))["Last here"], (await facts("twin")).Sessions], [["iPhone"], ["A phone that isn't connected any more"], ["Now"], ["Retries"]]);
  assert.deepEqual([(await thing("old")).note, (await thing("twin")).note, (await thing("old")).ends], ["It can see, open and end everything that is connected to Somebody, as this phone can.", null, "Remove Pixel from Somebody"]);
  const slack = await thing("chat-slack");
  assert.deepEqual([slack.ends, lined(slack.sessions)], ["Disconnect Slack from Somebody", [["Retries", "/work/s", "Disconnect"], ["Notes", "Not open on this phone", "Disconnect"]]]);
  assert.deepEqual((await facts("chat-slack"))["Let in"], ["sam, last here today", "kim"]);
  assert.deepEqual([(await thing("chat-telegram")).note, (await thing("chat-discord")).ends], ["To use it again, type /slash-rc telegram on Somebody. It says what to do.", null]);
  assert.equal(await thing("gone"), null);
  assert.equal(p.first.closing, "What it has opened in a chat app closes with it: Retries in Slack. Pixel stays in, though this phone let it in. Remove it first if it should go too.");
  // Nobody has said that this phone is theirs.
  p.c.says = { all: false, phones: PHONES.slice(0, 2).map(({ own, by, ...x }) => x), sessions: [] };
  const { lines, limited } = await p.knows(), old = await thing("old");
  assert.deepEqual([lines.length, limited, old.ends, old.note, old.command], [2, false, null, "To remove it, type this in a terminal on the computer:", "~/.slash-rc/slash-rc unpair old"], "at home alone a number would change nothing");
  assert.equal((await p.do("places", { sid: "s" })).note, "Somebody doesn't tell this phone where else this session is open.");
});

test("where a session is open, and what ends or opens it there: it is asked first, goes out once, and what comes of it is said", { skip }, async (t) => {
  const went = [], answers = [], p = await stands(t, SAYS, (url, { stream, ...b }) => { went.push([url, b]); return answers.shift(); }), at = { sid: "s" }, tap = (line, more) => p.do("tap a line", { ...at, line, ...more });
  assert.deepEqual((await p.do("places", at)), { note: null, lines: [
    ["phones", "Your phones", "This phone, Pixel and Pixel", "Disconnect"], ["slack", "Slack", "Threads for sam and kim, opened from this phone", "Disconnect"], ["telegram", "Telegram", "Telegram turned its bot away. Type /slash-rc telegram on Somebody.", null],
    ["discord", "Discord", "Nobody is let in. Type /slash-rc discord on Somebody.", null], ["rest", "Other chat apps", "Not set up yet. Type /slash-rc teams on Somebody, or gchat in its place.", null],
  ] });
  went.length = 0;
  assert.deepEqual(await tap("slack"), { title: "Disconnect Retries from Slack?", text: "It stays open on your phones. Claude keeps working on Somebody.", yes: "Disconnect" });
  assert.deepEqual(went, [], "nothing goes out before the yes");
  assert.deepEqual(await p.do("say yes", { sheet: true }), ["Disconnected", "Retries isn't open in Slack any more."]);
  assert.deepEqual(went, [["/api/sessions/s/places", { place: "slack", on: false }]]);
  assert.match((await tap("phones")).text, /^It stays open in Slack\. Claude keeps working on Somebody\. Nothing else there is open on your phones, so they can't reach Somebody again until you type \/slash-rc cloud there\.$/);
  answers.push({ body: { ok: true, unwritten: true } });
  assert.deepEqual(await p.do("say yes", { sheet: true }), ["Your computer couldn't write that down", "It's disconnected. It would be open there again after a restart of slash-rc. Is the disk full?"]);
  answers.push({ status: 404, body: { error: "That session isn't open any more.", code: "gone" } });
  await tap("slack");
  assert.deepEqual(await p.do("say yes", { sheet: true }), ["Couldn't disconnect it", "That session isn't open any more."]);

  // The button at the end of that page, and its question.
  assert.deepEqual(await p.do("stopping"), { button: "Stop sharing it everywhere", title: "Stop sharing this session?", text: "No phone and no chat app sees it any more. Claude keeps working on the computer. Type /slash-rc there to share it again." });
  p.c.says = { ...SAYS, all: false };
  await p.knows();
  assert.deepEqual(await p.do("stopping"), {
    button: "Stop sharing it at home", title: "Stop sharing this session at home?",
    text: "No phone sees it at home any more. If it is open in another way too, it stays open there. Claude keeps working on the computer. Type /slash-rc there to share it again.",
  });

  p.c.says = { ...SAYS, sessions: [shared("s", "Retries", ["home"])] };
  await p.knows();
  assert.deepEqual(await tap("slack"), { title: "Connect Retries to Slack?", yes: "Connect", text: "sam and kim will see its title, the last answer and everything from now on there, and can answer. What is posted stays there, and can be read by everybody in its workspace that you let read it. It closes there when you disconnect it, or unpair this phone." });
  await p.do("say yes");
  assert.deepEqual([went.at(-1), (await p.toasts()).at(-1)], [["/api/sessions/s/places", { place: "slack", on: true }], ["Connected", "Retries is open in Slack now."]], "a notice says it if no sheet does");
  assert.match((await p.do("tap a line", { thing: "chat-slack" })).text, /^Nobody can use slash-rc from Slack until somebody types \/slash-rc slack on Somebody\.$/);
  await p.do("say yes", { sheet: true });
  assert.deepEqual(went.at(-1), ["/api/chats/slack", { on: false }]);
});

test("a phone is removed, and then whoever that one has let in, if the person says so", { skip }, async (t) => {
  const went = [], answers = [{ body: { ok: true, closed: [{ sid: "b", title: "Notes", place: "slack" }], others: 1, letIn: [{ id: "twin", name: "Pixel" }] } }], p = await stands(t, SAYS, (url) => { went.push(url); return answers.shift(); });
  went.length = 0;
  const { title, text } = await p.do("tap a line", { thing: "old" });
  assert.equal(title, "Remove Pixel from Somebody?");
  assert.match(text, /^This is the one that was paired on .+, last here yesterday\. It won't see or control any session there until it is paired again with a new code\. What it has opened in a chat app closes with it: Notes in Slack\.$/);
  await p.do("say yes", { sheet: true });
  assert.deepEqual((await p.toasts()).at(-1), ["Removed", "Pixel can't see or control anything on Somebody any more. What it had opened in a chat app is closed there: Notes in Slack and 1 more that this phone doesn't see."]);
  await p.do("say yes");
  assert.deepEqual(went, ["/api/devices/old", "/api/devices/twin"]);
  await assert.rejects(p.do("say yes"), /Nothing was asked/);
});

test("an older slash-rc tells the names of its phones, and one that can't be reached is shown as it was", { skip }, async (t) => {
  const p = new Phone(), c = await taken(p, t, { on: (url) => (url === "/api/connections" ? { status: 404, body: { error: "No such thing.", code: "route" } } : url === "/api/devices" ? { body: { me: "me", devices: PHONES.map(({ id, name, created, lastSeen }) => ({ id, name, created, lastSeen })) } } : undefined) });
  await p.do("connections", { ask: true });
  const said = await until(async () => { const x = await p.do("connections"); return x.lines.length && x; }, "the phones");
  assert.deepEqual([said.lines.length, said.note, said.limited], [3, "slash-rc on Somebody is older than this app. Update it there to see everything that is connected, and to end it from here.", false]);
  assert.match(lined(said.lines)[1][1], /^atlas, last here yesterday, paired on /);
  await p.do("drop", { on: p.on });
  assert.match((await p.do("connections")).note, /^How it was at .+, when Somebody was connected:$/);
  assert.match((await p.do("places", { sid: "s" })).note, /^Somebody isn't connected, so it can't say where this session is open right now\.$/);
  assert.ok(c.base);
});

test("“Manage … from this phone”: the iPhone shows a number, and once that is typed it sees everything", { skip }, async (t) => {
  const a = await Accounts.start(t), w = await World.start(t, { away: true, open: false, accounts: a, rig: WANTS_PASS, config: computer("studio") }), { p, d } = w;
  await Promise.all([p.do("use away"), signsIn(p, a, 0)]);
  await until(async () => (await p.computers()).find((c) => c.from === p.on && c.state === "live"), "the way through Cloud", 15e3);
  const says = async (ask = true) => { await p.do("connections", { ask }); await sleep(200); return p.do("connections"); };
  assert.equal((await says()).limited, true);
  const rounds = async () => (await p.computers()).map((c) => c.round), before = await rounds();
  await p.do("own number");
  const { own } = await says();
  assert.match(own.number, /^\d{6}$/);
  assert.equal(own.says, "Waiting for studio… The number works once, for 10 minutes.");
  for (const wrong of [1, 2, 3]) await d.call("POST", "/local/confirm", { code: String((Number(own.number) + wrong) % 1e6).padStart(6, "0") }).catch(() => {});
  const over = await until(async () => { const x = await says(); return x.own.again && x; }, "the number to be over");
  assert.deepEqual(over.own, { number: null, says: "That number isn't good any more.", again: "Get a new number" });
  await p.do("own number");
  assert.equal((await d.call("POST", "/local/confirm", { code: (await says()).own.number }, { timeoutMs: 15e3 })).ok, true);
  await until(async () => !(await p.do("connections")).own, "the computer to say so by itself");
  assert.ok((await p.toasts()).some(([x]) => x === "This phone manages studio now"));
  assert.deepEqual([(await p.do("connections")).limited, (await p.do("places", { sid: "atlas" })).lines.map(([id]) => id)], [false, ["phones", "rest"]]);
  // What it may from now on came with an event, on both ways and on the connections that were there.
  await sleep(3500);
  assert.deepEqual([(await p.do("own and shared")).takes, await rounds(), (await p.computers()).every((c) => c.manages)], [[[true, true]], before, true]);
});

test("no number without a computer in the account, and a phone that another one has let in is said until somebody has looked, also after the app has started anew", { skip }, async (t) => {
  const w = await Town.start(t), p = await w.iPhone(), before = () => p.do("before a number");
  await p.do("want a number");
  assert.deepEqual([await before(), await p.do("at the door")], ["no computer", null]);
  await w.computer("studio");
  await w.web.account.addComputer((await import("../../web/pair-code.js")).readCode(await w.computers.studio.cloudCode()));
  await w.isIn("studio");
  await p.do("want a number");
  const { number } = await until(async () => { const x = await p.do("at the door"); return x?.number && x; }, "a number", 15e3);
  assert.equal(await before(), null);
  await w.typed("studio", number);
  const says = await until(async () => (await p.do("at the door"))?.says, "it to be in", 40e3);
  assert.equal(says, "This phone is in, on studio.");
  const [{ on }] = await p.computers();
  await p.live(on);
  await sleep(500);
  assert.deepEqual(await p.do("newcomers"), []);
  const { code } = await p.do("request", { on, method: "POST", path: "/api/devices", body: { name: "Tab" } }), { Phone: Web } = await import("../../test/support/daemon.mjs");
  const tab = Web.cloud(w.net);
  t.after(() => tab.drop());
  await tab.pair(code, "Tab");
  await tab.connect();
  await sleep(1500);
  assert.deepEqual(await p.do("newcomers"), [], "whom this phone let in, it knows");
  const third = Web.cloud(w.net);
  t.after(() => third.drop());
  await third.pair((await tab.link.request("POST", "/api/devices", { name: "Lent" })).code, "Lent");
  const [[name, line]] = await until(async () => { const all = await p.do("newcomers"); return all.length && all; }, "the news");
  assert.equal(name, "Lent");
  assert.match(line, /^was let in by Tab at .+, on studio\.$/);
  await p.do("newcomers", { seen: true });
  await p.do("connections", { on, ask: true });
  await sleep(500);
  assert.deepEqual(await p.do("newcomers"), []);
  await p.do("sign out");
});
