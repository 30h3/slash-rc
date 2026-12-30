// Signing in on a phone: a new computer comes into an account by the code on its screen. Somebody scans it, signs in on that phone and says yes, and the same code
// then lets the phone in, with a number. The real account service (GitHub played by a stand-in), a real relay that takes only computers with a pass, a real
// daemon, the hooks as Claude Code runs them, and phones that run the web app's own code. test/sign-in.test.mjs has how this computer waits, answer by answer.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { RELAY_KEY } from "../../accounts/test/support.mjs";
import { Daemon, Phone, ROOT, sleep, until } from "../../test/support/daemon.mjs";
import { base, find, run } from "../../test/support/hook.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { toB64u } from "../../web/encode.js";
import { wordsOf } from "../../web/names.js";
import { claimOf, readCode } from "../../web/pair-code.js";
import { accounts } from "./accounts.mjs";
import { ORIGIN, Rig } from "./support.mjs";

const LINES = [user(1, "Hello"), say(2, "m2", "Hi there.")];

async function start(t, config = {}) {
  const rig = await Rig.start({ admission: { mode: "invite", maxRooms: 9 }, inviteKey: RELAY_KEY }), a = await accounts(), net = { relay: rig.url, WebSocket, origin: ORIGIN };
  const d = await Daemon.start({ cloud: { relay: rig.url, app: `${ORIGIN}/`, account: a.url }, ...config });
  t.after(async () => { await d.stop(); await a.stop(); await rig.stop(); });
  const page = path.join(d.dir, "pair-cloud.html");
  const typed = async (words, sid = "atlas") => { // at Claude Code's prompt, and what somebody reads there
    const { json } = await run(find("UserPromptExpansion", "command"), base(sid, "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: words }), { home: d.dir }).done;
    return json?.systemMessage || json?.reason || "";
  };
  const cli = (...args) => new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), ...args], { env: { PATH: process.env.PATH, HOME: d.dir, SLASH_RC_HOME: d.dir, SLASH_RC_NO_OPEN: "1" } }, (e, out) => r(out)); });
  const cloud = async () => (await d.call("GET", "/local/status")).cloud;
  return {
    rig, a, d, net, page, typed, cli, cloud,
    onScreen: () => /id="pair-link">([^<]+)</.exec(fs.readFileSync(page, "utf8"))[1],
    isIn: () => until(async () => (await cloud()).state === "on", "the computer to be in", 20e3),
    whose: () => a.s.db.rows("SELECT name FROM people, computers WHERE people.id = person ORDER BY name").map((r) => r.name),
    // Somebody who has signed in in the web app on their phone.
    somebody: async (login, id) => { const app = a.s.webApp(); await app.signIn({ id, login }); return app.account; },
    // The phone comes with the code, and tries again while the computer isn't at the relay yet.
    scans: async (code, name = "A phone", patience = 15e3) => {
      const p = Phone.cloud(net), t0 = Date.now();
      d.phones.push(p);
      p.paired = (async () => { for (;;) try { return await p.pair(code, name); } catch (e) { if (e.code !== "away" || Date.now() > t0 + patience) throw e; await sleep(300); } })().then(() => "in", (e) => e.message);
      await Promise.race([p.paired, until(() => p.number, "its number", 20e3)]);
      return p;
    },
    // Whether the phone gets nowhere with that code, while the computer is at the relay.
    leadsNowhere: async (code) => assert.equal((await Phone.cloud(net).pair(code, "Too late").then(() => ({ code: "in" }), (e) => e)).code, "away"),
  };
}
const LINK = /http:\/\/127\.0\.0\.1:\d+\/add\/[A-Za-z0-9_-]{86}/, wordsIn = (text) => /called (\w+ \w+)/.exec(text)?.[1];

test("a new computer by its code alone: scanned, signed in and said yes to on one phone, and with the number that it shows then it is in. The service learns nothing of it all", async (t) => {
  const { a, d, page, typed, cli, onScreen, somebody, scans, whose } = await start(t);
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const shown = await typed("cloud"), code = onScreen(), read = readCode(code), me = await somebody("octocat", 1);
  assert.equal(wordsOf(read.computer), wordsIn(shown), "the phone has the words that the terminal shows");
  await me.addComputer(read);
  const p = await scans(code, "iPad");
  assert.deepEqual([whose(), (await d.call("GET", "/local/status")).devices], [["octocat"], []], "being in an account lets no phone in");
  assert.match(await typed(`confirm ${p.number}`), /^slash-rc: Paired: iPad\. It can now see and steer what you share, .* This computer is in the slash-rc account of octocat \(GitHub\) now\. Not you\? \/slash-rc cloud leave$/);
  assert.equal(await p.paired, "in");
  await p.connect();
  assert.deepEqual([...p.sessions.keys()], ["atlas"]);

  // The code, and what it stands for at the service, are secrets: no log has them, and neither the terminal nor Claude gets more than the picture.
  const secret = toB64u(read.secret), claim = claimOf(read.secret), said = await cli("skill", "atlas", "cloud"), heard = a.heard.join("\n");
  for (const what of [secret, claim]) for (const text of [d.logText(), shown, said]) assert.ok(!text.includes(what));
  assert.ok(heard.includes(claim), "it has asked with that");
  for (const what of [secret, read.room, "atlas", "iPad", p.number, os.hostname().split(".")[0], page]) assert.ok(!heard.includes(what), `the service heard ${what}`);
});

test("the link while the code is open: the computer is in, and the same code lets a phone in that has no account. After a yes to the code the link leads nobody else to it", async (t) => {
  const { a, d, typed, onScreen, isIn, somebody, scans, whose } = await start(t);
  const link = LINK.exec(await typed("cloud"))[0], code = onScreen(), at = new URL(link).pathname, b = a.s.browser();
  await b.signIn(at, { id: 1, login: "octocat" });
  assert.equal((await b.press(at)).title, "Your computer is in");
  await isIn();
  const p = await scans(code, "No account");
  assert.match(await typed(`confirm ${p.number}`), /^slash-rc: Paired: No account\./);
  assert.equal(await p.paired, "in");

  await d.call("POST", "/local/cloud/leave");
  const other = LINK.exec(await typed("cloud"))[0], to = new URL(other).pathname, thief = a.s.browser();
  await (await somebody("octocat", 1)).addComputer(readCode(onScreen()));
  await isIn();
  await thief.signIn(to, { id: 2, login: "thief" });
  await thief.press(to);
  assert.deepEqual(whose(), ["octocat"]);
});

test("whoever photographed the code says yes first: the owner's phone hears it, whatever is typed here says whose account it is, and leaving ends that code. The next one is another", async (t) => {
  const { d, typed, cli, onScreen, isIn, somebody, scans, whose } = await start(t);
  await typed("cloud");
  const code = onScreen(), thief = await somebody("thief", 2), me = await somebody("octocat", 1);
  await thief.addComputer(readCode(code));
  await isIn();
  const theirs = await scans(code, "Their phone");
  await assert.rejects(me.addComputer(readCode(code)), { code: "taken" });
  const wrong = String((Number(theirs.number) + 1) % 1e6).padStart(6, "0");
  assert.match(await typed(`confirm ${wrong}`), /^slash-rc: That isn't the number on your phone\. .* This computer is in the slash-rc account of thief \(GitHub\) now\. Not you\? \/slash-rc cloud leave$/);
  await typed("cloud leave");
  await cli("skill", "atlas", "cloud leave");
  const { devices, pairing } = await d.call("GET", "/local/status");
  assert.notEqual(await theirs.paired, "in");
  assert.deepEqual([whose(), devices, pairing], [[], [], null]);

  await typed("cloud");
  assert.notEqual(readCode(onScreen()).computer, readCode(code).computer);
  await me.addComputer(readCode(onScreen()));
  const p = await scans(onScreen(), "iPad");
  assert.match(await typed(`confirm ${p.number}`), /Paired: iPad\. .* account of octocat \(GitHub\) now\./);
  assert.deepEqual(whose(), ["octocat"]);
});

test("an account that is full: the computer says so and goes on asking, and comes in once there is room", async (t) => {
  const { a, d, typed, onScreen, isIn, somebody, cloud } = await start(t), me = await somebody("octocat", 1), rows = (sql) => a.s.db.rows(sql);
  await typed("cloud");
  await me.addComputer(readCode(onScreen()));
  const [{ id }] = rows("SELECT id FROM people");
  for (let n = 0; n < 20; n++) rows(`INSERT INTO computers (key, person, since, last) VALUES ('made-up-${n}', '${id}', 1, 1)`);
  await until(async () => /can't come in yet/.test((await cloud()).text), "it to say so", 10e3);
  assert.equal((await cloud()).text, `Somebody has said yes to this computer, but it can't come in yet. Your slash-rc account has as many computers as it takes. Remove one there first: ${a.url}`);
  await sleep(3500);
  assert.equal(d.logText().match(/as many computers as it takes/g).length, 1, "once in the log");
  rows("DELETE FROM computers WHERE key = 'made-up-3'");
  await isIn();
});

test("the daemon started anew while the code waits: that code is over, and the next one works", async (t) => {
  const { d, typed, onScreen, isIn, somebody, scans, leadsNowhere, cloud, whose } = await start(t), me = await somebody("octocat", 1);
  await typed("cloud");
  const before = onScreen();
  await d.kill();
  await me.addComputer(readCode(before)); // said just then
  await d.up();
  await sleep(4000);
  assert.deepEqual([(await cloud()).state, whose()], ["off", []], "nobody here knows any more what it stood for");
  await typed("cloud");
  assert.notEqual(onScreen(), before);
  await me.addComputer(readCode(onScreen()));
  await isIn();
  await leadsNowhere(before);
  const p = await scans(onScreen(), "iPad");
  assert.match(await typed(`confirm ${p.number}`), /Paired: iPad\./);
});

test("the iPhone app's tap while the code is on the screen: that phone has signed in, so the tap works, and the code is over", async (t) => {
  const { a, d, typed, onScreen, isIn, leadsNowhere } = await start(t), app = a.s.phone();
  await d.session("atlas", { lines: LINES });
  await typed("cloud");
  const p = await d.iphone(), code = onScreen();
  await app.signIn({ id: 1, login: "octocat" });
  assert.ok((await p.tap({ claim: await app.claim() })).code);
  await isIn();
  await leadsNowhere(code);
});

test("as many phones as there is room for, and in no account: the code is there to sign in with, and lets no phone in", async (t) => {
  const { d, typed, onScreen, isIn, somebody, scans } = await start(t), me = await somebody("octocat", 1), file = path.join(d.dir, "cloud.json");
  await typed("cloud");
  await d.kill();
  const kept = JSON.parse(fs.readFileSync(file, "utf8")), [relay] = Object.values(kept.relays), key = toB64u(new Uint8Array(32).fill(7));
  relay.phones = Array.from({ length: 8 }, (_, n) => ({ id: `phone${n}`, name: `Phone ${n}`, ua: "", created: "2026-12-29T12:00:00.000Z", lastSeen: null, key, route: key, psk: key }));
  fs.writeFileSync(file, JSON.stringify(kept));
  await d.up();
  await typed("cloud");
  await me.addComputer(readCode(onScreen()));
  await isIn();
  const p = await scans(onScreen(), "The ninth");
  assert.match(await typed(`confirm ${p.number}`), /^slash-rc: 8 phones are paired through Cloud, which is as many as it takes\. Remove one first: /);
});
