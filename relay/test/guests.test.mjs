// Somebody else's phone, let in as a guest: a real daemon, a real relay, and phones that run the app's own link code. What the account service says about people is
// a stand-in's here, and test/guests.test.mjs has what a guest can ask and hear.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { RELAY_KEY } from "../../accounts/test/support.mjs";
import { Daemon, Phone, ROOT, sleep, until } from "../../test/support/daemon.mjs";
import { base, find, run } from "../../test/support/hook.mjs";
import { fromInbox, say, user } from "../../test/support/transcripts.mjs";
import { readCode } from "../../web/pair-code.js";
import { accounts } from "./accounts.mjs";
import { ORIGIN, Rig } from "./support.mjs";

const LINES = [user(1, "OLD words"), say(2, "m2", "OLD answer")], now = (l) => ({ ...l, timestamp: new Date().toISOString() }), BOB = "b".repeat(22), CY = "c".repeat(22);

async function start(t) {
  const rig = await Rig.start({ admission: { mode: "invite", maxRooms: 9 }, inviteKey: RELAY_KEY }), a = await accounts(), net = { relay: rig.url, WebSocket, origin: ORIGIN };
  // people: whom the person here is connected with. fails: the service has nothing to say to that. asked: how often it was.
  const it = { people: [{ id: BOB, name: "bob" }, { id: CY, name: "cyd" }], handle: "ada", fails: 0, asked: 0 }, { ask } = a.s;
  a.s.ask = async (method, url, ...more) => {
    if (url !== "/v1/people") return ask.call(a.s, method, url, ...more);
    it.asked++;
    return it.fails ? { status: it.fails, headers: new Headers(), text: JSON.stringify({ error: { code: "later" } }) } : { status: 200, headers: new Headers({ "content-type": "application/json" }), text: JSON.stringify({ handle: it.handle, people: it.people }) };
  };
  const d = await Daemon.start({ cloud: { relay: rig.url, app: `${ORIGIN}/`, account: a.url } });
  t.after(async () => { await d.stop(); await a.stop(); await rig.stop(); });
  const app = a.s.webApp();
  await app.signIn({ id: 1, login: "octocat" });
  await app.account.addComputer(readCode(/id="pair-link">([^<]+)</.exec(fs.readFileSync((await d.call("POST", "/local/cloud/pair", {})).page, "utf8"))[1]));
  const tablet = await d.cloudPhone(net, "Tablet"), status = () => d.call("GET", "/local/status");
  const asks = (p, method, route, body) => p.link.request(method, route, body), said = (promise) => promise.then((b) => b, (e) => `${e.status} ${e.code}`);
  const comes = async (person = BOB, name = "bob", calls = "I am the owner's phone") => {
    const { code } = await asks(tablet, "POST", "/api/guests", { person, user: name }), p = Phone.cloud(net);
    d.phones.push(p);
    await p.pair(code, calls);
    await p.connect();
    return Object.assign(p, { code });
  };
  const share = (p, sid, on = true, more = {}) => asks(tablet, "POST", `/api/sessions/${sid}/guests`, { guest: p, on, ...more });
  const cli = (...args) => new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), ...args], { env: { PATH: process.env.PATH, HOME: d.dir, SLASH_RC_HOME: d.dir, SLASH_RC_NO_OPEN: "1" } }, (e, out) => r(out)); });
  return { rig, a, d, net, it, tablet, status, asks, said, comes, share, cli };
}

test("a guest's phone gets in by a code of its own kind, whatever it says it is, sees nothing until something is shared, and then only what comes", async (t) => {
  const { d, tablet, asks, said, comes, share, cli, status } = await start(t), s = await d.session("atlas", { scope: "cloud", lines: LINES }), bob = await comes();
  const hello = () => bob.events.findLast((x) => x.e === "hello").d;
  assert.deepEqual([hello().guest, hello().computer, hello().sessions, hello().device.name, bob.link.computer?.name], [true, "", [], "bob", bob.link.computer?.name]);
  assert.doesNotMatch(JSON.stringify(bob.events), /atlas|OLD/);
  assert.deepEqual((await status()).devices.map((x) => x.name), ["Tablet"], "it isn't one of the phones here");
  for (const [method, route] of [["GET", "/api/devices"], ["GET", "/api/connections"], ["POST", "/api/guests"], ["POST", "/api/own"], ["POST", "/api/sessions/atlas/guests"], ["POST", "/api/sessions/atlas/send"]]) assert.equal(await said(asks(bob, method, route, { person: CY, user: "cyd" })), "403 guest", route);

  assert.deepEqual((({ ok, title }) => ({ ok, title }))(await share(BOB, "atlas")), { ok: true, title: "Claude Code session" });
  await until(() => bob.sessions.has("atlas"));
  const view = await bob.open("atlas");
  assert.deepEqual([bob.records(), view.older], [[], false]);
  s.write(...[user(3, "NEW words"), say(4, "m4", "NEW answer")].map(now));
  await until(() => bob.records("assistant").length);
  assert.doesNotMatch(JSON.stringify(bob.events), /OLD/);
  assert.match(await cli("status"), /Shared with @bob \(watching now\)\./);
  assert.match(await cli("devices"), /Guests, who see what is shared with them and no more \(1\):\n {2}\S+ {2}@bob .*1 shared/);

  // The daemon ends and comes back: the same phone, the same start.
  await d.kill();
  await d.up();
  await until(() => bob.link.live && bob.records("assistant").length === 1);
  assert.doesNotMatch(JSON.stringify(bob.events), /OLD/);
  await share(BOB, "atlas", false);
  await until(() => !bob.sessions.size);
  assert.match(await cli("unpair", BOB), /^Unpaired\./);
  await until(() => !bob.link.live);
  await sleep(100);
  assert.deepEqual(await asks(tablet, "GET", "/api/connections").then((r) => r.guests), []);
});

test("a suggestion goes in by the way that every phone's message goes, and Claude is told whose it is", async (t) => {
  const { d, tablet, asks, said, comes, share } = await start(t), s = await d.session("atlas", { scope: "cloud", lines: LINES }), bob = await comes();
  await share(BOB, "atlas");
  await until(() => bob.sessions.has("atlas"));
  assert.equal((await asks(bob, "POST", "/api/sessions/atlas/suggest", { id: "suggestion-01", text: "Try the\nother branch" })).state, "open");
  const [x] = (await until(() => tablet.events.findLast((e) => e.e === "suggestions")?.d.list.length && tablet.events.findLast((e) => e.e === "suggestions"))).d.list;
  await tablet.open("atlas");
  const send = () => asks(tablet, "POST", "/api/sessions/atlas/suggestion", { id: x.id, do: "send", epoch: tablet.view.epoch });
  assert.deepEqual([(await send()).state, (await send()).again], ["sent", true]);
  const m = await until(() => tablet.records("msg")[0]);
  assert.deepEqual([m.author, m.text], ["bob", "Try the\nother branch"]);
  // As Claude Code gets it, and as it stands in the transcript afterwards.
  const inbox = s.courier();
  t.after(() => { inbox.running = false; });
  const { text } = await until(() => inbox.got[0], "Claude's inbox");
  assert.equal(inbox.got.length, 1);
  assert.match(text, /^\[phone [\w-]+\].*\[Written by bob, whom the user has invited [^\n]*\]\n> Try the\n> other branch$/);
  s.write(now(fromInbox(3, text)));
  await until(() => tablet.records("user").some((r) => r.author === "bob" && r.text === "Try the\nother branch" && r.via === "phone"));
  await bob.open("atlas");
  assert.deepEqual(bob.records("user").map((r) => [r.author, r.text]), [["bob", "Try the\nother branch"]]);
  assert.equal(await said(asks(bob, "POST", "/api/sessions/atlas/suggestion", { id: x.id, do: "send" })), "403 guest");
});

test("whom the account service doesn't name any more is let in no more, and only its answer counts for that", async (t) => {
  const { d, it, tablet, asks, said, comes, share } = await start(t);
  await d.session("atlas", { scope: "cloud", lines: LINES });
  await comes();
  const guests = async () => (await asks(tablet, "GET", "/api/connections")).guests.map((g) => g.user);
  assert.deepEqual(await guests(), ["bob"]);
  it.people = [{ id: CY, name: "cyd" }];
  it.fails = 500;
  assert.equal((await share(BOB, "atlas")).ok, true, "the service can't be asked: what is known goes on");
  assert.deepEqual(await guests(), ["bob"]);
  assert.equal(await said(asks(tablet, "POST", "/api/guests", { person: CY, user: "cyd" })), "409 offline", "but nobody new");
  it.fails = 0;
  assert.equal(await said(share(BOB, "atlas")), "404 unknown");
  assert.deepEqual(await guests(), []);
  for (const [person, name, code] of [[BOB, "bob", "409 person"], [CY, "bob", "409 person"], [CY, "", "409 person"], [7, "cyd", "400 guest"]]) assert.equal(await said(asks(tablet, "POST", "/api/guests", { person, user: name })), code);
  it.handle = null;
  assert.equal(await said(asks(tablet, "POST", "/api/guests", { person: CY, user: "cyd" })), "409 handle");
});

test("a number with a name is tried at that guest's door alone, one without a name never there, and whoever isn't connected is no guest", async (t) => {
  const { d, it, a, cli } = await start(t);
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const typed = async (words) => { const { json } = await run(find("UserPromptExpansion", "command"), base("atlas", "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: words }), { home: d.dir }).done; return json?.reason || ""; };
  for (const words of ["confirm @bob", "confirm @b 123456", "confirm @bob 12345", "confirm @bob 1234567", "confirm @ 123456", "confirm @bob@cyd 123456"]) assert.match(await typed(words), /To let in a guest, type their user name and the 6-digit number that their phone shows, as in \/slash-rc confirm @bob 123456\./, words);
  a.heard.length = 0;
  assert.match(await typed("confirm @eve 123456"), /You aren't connected with @eve in slash-rc Cloud/);
  assert.match(await typed("confirm eve 123 456"), /You aren't connected with @eve/);
  assert.deepEqual(a.heard.filter((x) => /v1\/(look|visits)/.test(x)), [], "and no door was tried");
  it.people = [];
  assert.match(await cli("confirm", "@bob", "123456"), /a person has to do this/, "and a tool's shell can't");
  assert.match(await typed("confirm @bob 123456"), /You aren't connected with @bob/);
});

test("leaving the account lets go of its person's guests", async (t) => {
  const { d, comes, share } = await start(t);
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const bob = await comes();
  await share(BOB, "atlas");
  await d.call("POST", "/local/cloud/leave", {});
  await until(() => !bob.link.live);
  const kept = JSON.parse(fs.readFileSync(path.join(d.dir, "guests.json"), "utf8"));
  assert.deepEqual([kept.people, kept.shares], [[], {}]);
});
