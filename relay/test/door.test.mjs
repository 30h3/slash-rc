// "/slash-rc confirm 482913" for a new phone that is signed in to this computer's account and waits at that account's door. First a real daemon, a real relay and the
// real account service (GitHub played by a stand-in), the hooks as Claude Code runs them, and phones that run the web app's own code. Then the computer's part alone,
// with time that goes by itself, for whatever can break off in between. What the two ends say to each other is in test/door.test.mjs.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { RELAY_KEY, service } from "../../accounts/test/support.mjs";
import { Account } from "../../lib/cloud/account.mjs";
import { DoorHere } from "../../lib/cloud/door.mjs";
import { Daemon, Phone, ROOT, sleep, tempDir, until } from "../../test/support/daemon.mjs";
import { base, find, run } from "../../test/support/hook.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { Tool } from "../../test/support/tool.mjs";
import { claimOf, readCode, writeCode } from "../../web/pair-code.js";
import { accounts } from "./accounts.mjs";
import { ORIGIN, Rig } from "./support.mjs";

const LINES = [user(1, "Hello"), say(2, "m2", "Hi there.")], OCTOCAT = { id: 1, login: "octocat" };
const other = (number, by = 1) => String((Number(number) + by) % 1e6).padStart(6, "0");

// ---------- a real daemon ----------

// A computer in octocat's account, with a tablet that is in already.
async function start(t) {
  const rig = await Rig.start({ admission: { mode: "invite", maxRooms: 9 }, inviteKey: RELAY_KEY }), a = await accounts(), net = { relay: rig.url, WebSocket, origin: ORIGIN }, phones = [];
  const d = await Daemon.start({ cloud: { relay: rig.url, app: `${ORIGIN}/`, account: a.url } });
  t.after(async () => { for (const p of phones) p.door.leave(); await d.stop(); await a.stop(); await rig.stop(); });
  const status = () => d.call("GET", "/local/status"), code = async () => /id="pair-link">([^<]+)</.exec(fs.readFileSync((await d.call("POST", "/local/cloud/pair", {})).page, "utf8"))[1];
  const app = a.s.webApp();
  await app.signIn(OCTOCAT);
  await app.account.addComputer(readCode(await code()));
  const tablet = await d.cloudPhone(net, "Tablet"); // asked for another code, it comes in at once
  // What somebody types at Claude Code's prompt, and reads there. sid: in which session.
  const typed = async (words, sid = "atlas") => {
    const { json } = await run(find("UserPromptExpansion", "command"), base(sid, "UserPromptExpansion", { command_name: "slash-rc:slash-rc", command_args: words }), { home: d.dir }).done;
    return (json?.systemMessage || json?.reason || "").replace(/^slash-rc: /, "");
  };
  // A new phone, as the web app has it: signed in, it shows a number at the door, and pairs with the code that comes. ends: "in", or why not.
  const comes = async (name, person = OCTOCAT) => {
    const web = a.s.webApp(), p = Phone.cloud(net), it = { web, p, shown: [], number: null, from: "", awake: Promise.resolve() }, { fetch } = web;
    web.fetch = async function (...all) { const res = await fetch.apply(this, all); await it.awake; return res; };
    await web.signIn(person);
    d.phones.push(p);
    phones.push(it);
    it.door = web.account.door({ name, onNumber: (n) => { it.number = n; if (n) it.shown.push(n); }, onIn: ({ from }) => { it.from = from; } });
    it.ends = it.door.stand().then(async (got) => {
      if (!got) return "left";
      [it.code] = got.codes;
      await p.pair(it.code, name);
      await p.connect();
      return "in";
    }).catch((e) => e.code || e.message);
    await until(() => it.number, "its number");
    return it;
  };
  const cli = (...args) => new Promise((r) => { execFile(process.execPath, [path.join(ROOT, "bin", "slash-rc.mjs"), ...args], { env: { PATH: process.env.PATH, HOME: d.dir, SLASH_RC_HOME: d.dir, SLASH_RC_NO_OPEN: "1" } }, (e, out) => r(out)); });
  return { rig, a, d, net, tablet, code, typed, comes, cli, status, names: async () => (await status()).devices.map((x) => x.name) };
}

test("a new phone gets in by the number that it shows, typed at the prompt. It is the person's own, and neither the service, the log nor Claude has heard the number, the code or a name", async (t) => {
  const { a, d, net, tablet, typed, comes, cli } = await start(t);
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const ipad = await comes("Ada's iPad"), { number } = ipad;
  assert.match(await cli("skill", "atlas", `confirm ${number}`), /^slash-rc: that phone was NOT let in\./, "Claude can't");
  assert.match(await cli("confirm", number), /^slash-rc: a person has to do this\./, "nor can a tool's shell");
  assert.equal(ipad.number, number, "and nobody has come to its door");

  assert.match(await typed(`confirm ${number}`), /^Paired: Ada's iPad\. It can now see and steer what you share.* Not your phone\? In a terminal: \S+ unpair \S+$/);
  assert.equal(await ipad.ends, "in");
  assert.deepEqual([[...ipad.p.sessions.keys()], ipad.from], [["atlas"], os.hostname().split(".")[0]]);
  const { all, phones } = await tablet.link.request("GET", "/api/connections");
  assert.deepEqual([all, phones.map((x) => [x.name, x.own, x.by])], [true, [["Tablet", true, undefined], ["Ada's iPad", true, undefined]]]);

  const secret = ipad.code.split(".").at(-1), claim = claimOf(readCode(ipad.code).secret), said = await cli("skill", "atlas", "status");
  assert.equal(secret.length, 43);
  for (const what of [number, secret, claim, "iPad"]) for (const [where, text] of Object.entries({ service: a.heard.join("\n"), log: d.logText(), ...(what === "iPad" ? {} : { Claude: said }) })) assert.ok(!text.includes(what), `${where} has ${what}`);
  assert.ok(!a.heard.join("\n").includes(ipad.from));
  assert.match(d.logText(), /a number for the account's door: that phone is in\n/);
  await assert.rejects(Phone.cloud(net).pair(ipad.code, "Somebody else"), "that code was for one phone");
});

test("a wrong number lets nobody in, is one guess, also for a daemon that has started anew, and the right one still works", async (t) => {
  const { d, typed, comes, names } = await start(t), ipad = await comes("iPad"), wrong = other(ipad.number);
  assert.match(await typed(`confirm ${wrong}`), /^That isn't the number of the phone that waits in octocat's account\. Look again, and type the one that it shows now\.$/);
  await d.kill();
  assert.equal(fs.statSync(path.join(d.dir, "door.json")).mode & 0o777, 0o600);
  await d.up();
  assert.match(await typed(`confirm ${wrong}`), /^That number has been tried already\./);
  assert.deepEqual(await names(), ["Tablet"]);
  assert.match(await typed(`confirm ${ipad.number}`), /^Paired: iPad\..* This session isn't shared through Cloud yet\. To see it there, type \/slash-rc cloud\.$/, "and it is said why that phone sees nothing");
  assert.equal(await ipad.ends, "in");
});

test("two phones wait in the account, one of them a stranger's who got into it: only the one gets in whose number was typed", async (t) => {
  const { d, typed, comes, names } = await start(t);
  await d.session("borealis", { scope: "cloud", lines: LINES });
  const thief = await comes("iPad"), ipad = await comes("iPad");
  assert.doesNotMatch(await typed(`confirm ${ipad.number}`, "borealis"), /shared through Cloud yet/, "that session is shared");
  assert.deepEqual([await ipad.ends, thief.code, await names()], ["in", undefined, ["Tablet", "iPad"]]);
});

test("whoever waits here comes first. If a number is nobody's here, it is looked for at the door, and if it isn't anybody's there either, it counts as a wrong one here", async (t) => {
  const { a, d, net, code, typed, comes, status } = await start(t), looks = () => a.heard.filter((h) => h.startsWith("POST /v1/look ")).length;
  assert.match(await typed("confirm 123456"), /^No phone is waiting in octocat's account\. Open slash-rc on the new phone, and sign in to that account\. It shows a number then\.$/);
  assert.match(await typed("confirm 12345"), /^Type the 6-digit number that the phone shows, as in \/slash-rc confirm 123456\.$/);
  const p = Phone.cloud(net), paired = p.pair(await code(), "Scanned").then(() => "in", (e) => e.message);
  d.phones.push(p);
  await until(() => p.number, "its number");
  for (const [n, says] of [[1, /^That isn't the number on your phone\. Look again: 2 tries are left\.$/], [2, /one try is left\.$/]]) assert.match(await typed(`confirm ${other(p.number, n)}`), says);
  const ipad = await comes("iPad"), before = looks();
  assert.match(await typed(`confirm ${p.number}`), /^Paired: Scanned\./);
  assert.deepEqual([await paired, looks()], ["in", before], "that number went nowhere else");

  // A code is on the screen, and the phone comes by the door all the same. A wrong number is about that phone then: nobody has scanned the code.
  await code();
  assert.ok((await status()).pairing);
  assert.match(await typed(`confirm ${other(ipad.number)}`), /^That isn't the number of the phone that waits in octocat's account\./);
  assert.match(await typed(`confirm ${ipad.number}`), /^Paired: iPad\. The code that was shown here is over\. /);
  assert.deepEqual([await ipad.ends, (await status()).pairing], ["in", null]);
});

test("the same number typed in another tool, and in no session at all. A computer in no account says what to do in place of that, and asks nobody", async (t) => {
  const { a, d, typed, comes } = await start(t), one = await comes("One"), tool = new Tool(d), looks = () => a.heard.filter((h) => h.startsWith("POST /v1/look ")).length;
  assert.match((await tool.share.command(`confirm ${one.number}`)).lines.join("\n"), /^Paired: One\..* To see it there, type \/slash-rc cloud\.$/);
  const two = await comes("Two");
  assert.match((await d.call("POST", "/local/confirm", { code: two.number }, { timeoutMs: 20e3 })).message, /^Paired: Two\..* Nothing is shared through Cloud yet\. To see a session there, type \/slash-rc cloud in it\.$/);
  const three = await comes("Three"), isnt = /^This computer isn't in a slash-rc account, so it can't let a phone in by that number\. Type \/slash-rc cloud, and scan the code with that phone\.$/;
  a.s.db.rows("DELETE FROM computers"); // on the account's page, and it hears of it now
  assert.match(await typed(`confirm ${three.number}`), isnt);
  await d.call("POST", "/local/cloud/leave");
  assert.match(await typed(`confirm ${three.number}`), isnt);
  await typed("cloud");
  assert.match(await typed(`confirm ${three.number}`), /^No phone has scanned the code yet\. Scan it first: your phone then shows a number\.$/);
  assert.equal(looks(), 3, "for the two that got in, and when it heard that it is out");
});

test("Cloud turned off, left or reset while the phone hasn't answered yet: whoever typed the number hears it, and nobody gets in by it any more", async (t) => {
  for (const how of ["off", "leave", "reset"]) {
    const { a, d, typed, comes, names } = await start(t), ipad = await comes("iPad"), visited = () => a.heard.some((h) => h.startsWith("POST /v1/visits "));
    let wakes;
    ipad.awake = new Promise((r) => { wakes = r; });
    const said = typed(`confirm ${ipad.number}`);
    await until(visited, "the number to be tried");
    await d.call("POST", `/local/cloud/${how}`, {}, { timeoutMs: 20e3 });
    assert.equal(await said, "Cloud was turned off here meanwhile, so nobody was let in.", how);
    assert.match(d.logText(), /a number for the account's door: off\n/);
    wakes();
    await sleep(1000);
    assert.deepEqual([ipad.code, (await names()).includes("iPad")], [undefined, false], how);
  }
});

test("as many phones as there is room for: that is said before the number goes anywhere, so it is still good once one of them is gone. The same on a full disk", async (t) => {
  const { a, d, typed, comes, names } = await start(t), file = path.join(d.dir, "cloud.json"), looks = () => a.heard.filter((h) => h.startsWith("POST /v1/look ")).length;
  await d.kill();
  const kept = JSON.parse(fs.readFileSync(file, "utf8")), [relay] = Object.values(kept.relays), key = "A".repeat(43);
  for (let n = 1; n < 8; n++) relay.phones.push({ id: `phone${n}`, name: `Phone ${n}`, ua: "", created: "2026-12-29T12:00:00.000Z", lastSeen: null, key, route: `${n}${key.slice(1)}`, psk: key });
  fs.writeFileSync(file, JSON.stringify(kept));
  await d.up();
  const ipad = await comes("iPad");
  assert.match(await typed(`confirm ${ipad.number}`), /^8 phones are paired through Cloud, which is as many as it takes\. Remove one first: /);
  await d.call("POST", "/local/revoke", { id: "phone1" });
  const full = path.join(d.dir, `door.json.${d.child.pid}.tmp`); // where the file is written first: it can't be, now
  fs.mkdirSync(full);
  assert.match(await typed(`confirm ${ipad.number}`), /^This device couldn't write down that a number was tried, and without that nothing is let in\./);
  fs.rmdirSync(full);
  assert.equal(looks(), 0);
  assert.match(await typed(`confirm ${ipad.number}`), /^Paired: iPad\./);
  assert.equal((await names()).at(-1), "iPad");
});

// ---------- the computer's part alone ----------

// What a phone does with the code that it got: it comes to the relay (`phone`), and gets its keys.
class Pairing {
  constructor(name) {
    Object.assign(this, { name, phone: null, device: null, stored: false, over: "", done: new Promise((r) => { this.settle = r; }) });
  }

  knocks() { this.phone = {}; }
  getsIn() { Object.assign(this, { phone: {}, device: { id: "abc", name: this.name }, stored: true }); this.end("paired"); }
  end(why) { if (!this.over) { this.over = why; this.settle(this.stored); } }
}

// A computer of octocat's at the account service, and what it does with a number. Time goes by itself (test/support/clock.mjs).
async function alone(more = {}) {
  const s = service(), { clock, sleep } = s.time, data = {}, log = [], made = [], out = [], file = path.join(tempDir(), "door.json");
  const store = { account: (host) => data[host] || {}, keepAccount: (host, more) => { data[host] = { ...data[host], ...more }; }, dropAccount: (host) => { delete data[host]; }, save() {} };
  const account = new Account({ url: s.env.ORIGIN, store, now: clock }), web = s.webApp();
  const it = { s, account, log, made, out, file, lost: null, makes: () => {}, ...more };
  account.post = async (what, body) => {
    if (it.lost?.(what, body)) throw Object.assign(new Error("away"), { code: "later" });
    const r = await s.api("POST", `/v1/${what}`, body);
    return { status: r.status, said: r.text ? JSON.parse(r.text) : null };
  };
  await web.signIn(OCTOCAT);
  await account.key;
  const secret = new Uint8Array(32).fill(7);
  await web.account.addComputer({ secret, computer: account.key.text.slice(0, 8) });
  await account.renew(undefined, { claim: claimOf(secret) });
  // As cloud.mjs has it. makes(): what happens before there is a code.
  const cloud = {
    isOut: (code) => out.push(code),
    forItsNumber: async (name, still) => {
      still();
      await it.makes();
      const p = new Pairing(name);
      made.push(p);
      return { p, url: writeCode("https://app.example.invalid/", "A".repeat(22), new Uint8Array(32).fill(made.length)), instead: false };
    },
  };
  it.here = (more) => new DoorHere({ cloud, account, from: "studio", file, log: (...all) => log.push(all.join(" ")), clock, sleep, ...more });
  // does(p): what the phone does once it has its code.
  it.phone = async (name, does = (p) => p.getsIn()) => {
    const app = s.webApp(), p = { app, number: null, tried: 0, awake: Promise.resolve() }, { fetch } = app;
    app.fetch = async function (...all) { const res = await fetch.apply(this, all); await p.awake; return res; };
    await app.signIn(OCTOCAT);
    p.door = app.account.door({ name, onNumber: (n) => { p.number = n; }, onTried: (n) => { p.tried = n; } });
    p.ends = p.door.stand().then((got) => { if (got) does(made.findLast((x) => x.name === name)); return got ? "has it" : "left"; }, (e) => e.code);
    while (!p.number) await sleep(100);
    return p;
  };
  return it;
}

test("a phone that is asleep: after 15 seconds whoever typed the number hears that, and it gets in once it is awake, without them", async () => {
  const it = await alone(), { s: { time }, log } = it, ipad = await it.phone("iPad"), here = it.here();
  let wakes;
  ipad.awake = new Promise((r) => { wakes = r; });
  const typed = time.now, said = await here.open(ipad.number);
  assert.deepEqual([said, time.now - typed], [{ ok: false, code: "waits", name: "", message: "That phone hasn't answered yet: it may be asleep. Open slash-rc on it and leave it open. If it isn't in soon, type the number that it shows then." }, 15000]);
  const again = here.open(ipad.number); // typed once more, it is still the same guess
  wakes();
  ipad.door.wake();
  assert.deepEqual([(await again).message.slice(0, 13), await ipad.ends, it.made.length], ["Paired: iPad.", "has it", 1]);
  assert.deepEqual(log, ["a number for the account's door: that phone is in"]);
});

test("the same number typed twice is one run, and two phones by two numbers at the same moment both get in", async () => {
  const it = await alone(), one = await it.phone("One"), two = await it.phone("Two"), here = it.here();
  const said = await Promise.all([one, one, two].map((p) => here.open(p.number)));
  assert.deepEqual([said.map((x) => [x.ok, x.name]), it.made.map((p) => p.name).sort()], [[[true, "One"], [true, "One"], [true, "Two"]], ["One", "Two"]]);
});

test("whatever keeps this computer from it is said, and nobody is let in: out of the account, the time over, no service, no room for one more phone, too slow", async () => {
  const cases = {
    "it was removed from the account": [(it) => it.s.db.rows("DELETE FROM computers"), "computer", /./, ["computer"]],
    "the account's time is over": [(it) => { it.lost = () => { throw Object.assign(new Error("Your time in slash-rc Cloud is over."), { code: "over" }); }; }, "over", /^Your time in slash-rc Cloud is over\.$/, ["over"]],
    "the service can't be reached": [(it) => { it.lost = () => true; }, "later", /^slash-rc Cloud can't be reached right now, so nobody was let in\. Try again in a few minutes\.$/, []],
    "it can't make a code": [(it) => { it.makes = () => { throw Object.assign(new Error("8 phones use your computer."), { code: "phones" }); }; }, "phones", /^8 phones use your computer\.$/, []],
    "it breaks": [(it) => { it.makes = () => { throw new TypeError("x is not a function"); }; }, "fault", /^That didn't work on this computer, so nobody was let in\. Try again\.$/, []],
    "the code comes too late": [(it) => { it.makes = () => it.s.time.sleep(21e3); }, "cut", /^That was the number of iPad, but its connection broke off before it was in\. /, []],
    "Cloud is turned off while a code is made": [(it, here) => { it.makes = () => here.close(); }, "off", /^Cloud was turned off here meanwhile, so nobody was let in\.$/, []],
  };
  for (const [name, [breaks, code, message, out]] of Object.entries(cases)) {
    const it = await alone(), ipad = await it.phone("iPad"), here = it.here(), before = ipad.number;
    breaks(it, here);
    let said = await here.open(before);
    if (said.code === "waits") said = await here.open(before); // typed once more, it is still the same guess
    assert.match(said.message, message, name);
    await it.s.time.sleep(60e3);
    assert.deepEqual([said.ok, said.code, it.out, it.made.every((p) => p.over && !p.stored), it.log.at(-1)], [false, code, out, true, `a number for the account's door: ${code}`], name);
  }
});

test("a phone that never answers: that is said, nobody gets in, and once it is awake the same number still works", async () => {
  const it = await alone(), ipad = await it.phone("iPad"), here = it.here(), { fetch } = ipad.app;
  ipad.app.fetch = () => Promise.reject(new TypeError("Failed to fetch")); // it has no network
  ipad.door.wake();
  assert.equal((await here.open(ipad.number)).code, "waits");
  await it.s.time.sleep(60e3);
  assert.deepEqual([it.log, it.made], [["a number for the account's door: silent"], []]);
  ipad.app.fetch = fetch;
  ipad.door.wake();
  assert.equal((await here.open(ipad.number)).ok, true);
});

test("the number was right, and then something breaks off: it is said so, and the code is over. A phone that is in all the same, is in", async () => {
  const BROKE = "That was the number of iPad, but its connection broke off before it was in. Open slash-rc on it, get a new number there, and type that one.", GETS_IN = (p) => p.getsIn();
  // breaks: "word", the phone's last word gets lost. "codes", the computer loses the service once it has made the code. "after", once it has passed that on.
  const cases = {
    "it gets the code and never comes with it": [null, () => {}, "cut"],
    "its last word is lost, and it never comes": ["word", () => {}, "cut"],
    "its last word is lost, and it is in": ["word", GETS_IN, ""],
    "its last word is lost, while it is just getting in": ["word", (p, { sleep }) => { p.knocks(); sleep(17e3).then(() => p.getsIn()); }, ""],
    "its last word is lost, and it comes and never gets in": ["word", (p) => p.knocks(), "cut"],
    "the computer loses the service once the code is made": ["codes", () => {}, "later"],
    "the computer loses the service once the phone has the code, and that is in": ["after", GETS_IN, ""],
  };
  for (const [name, [breaks, does, code]] of Object.entries(cases)) {
    const it = await alone(), { s: { time }, made } = it, ipad = await it.phone("iPad", (p) => does(p, time)), { fetch } = ipad.app;
    if (breaks === "word") ipad.app.fetch = function (address, ...more) { return address.endsWith("/v1/doors/leave") ? Promise.reject(new TypeError("Failed to fetch")) : fetch.call(this, address, ...more); };
    else if (breaks) it.lost = (what, { say }) => what === "visits" && made.length > 0 && (breaks === "codes" || !say.length);
    const said = await it.here().open(ipad.number);
    if (does === GETS_IN) assert.equal(said.ok, true, `${name}: whoever typed the number hears that at once`);
    if (said.code === "waits") assert.equal(said.message, "iPad shows that number, and isn't in yet. Leave slash-rc open on it.", name);
    else if (code) assert.equal(said.message, BROKE, name);
    await time.sleep(120e3);
    if (!breaks) made[0].end("expired"); // as every code does by itself
    await time.sleep(1);
    assert.deepEqual([it.log, made.map((p) => [p.stored, p.over])], [[`a number for the account's door: ${code || "that phone is in"}`], [[!code, code ? (breaks ? "replaced" : "expired") : "paired"]]], name);
  }
});

test("what it asks at the door may take as long as the service holds it, ends when nobody needs it any more, and may be as long as three doors can be full", async (t) => {
  let answers = () => {}, held = 0;
  const server = http.createServer((req, res) => { held++; req.resume().on("end", () => answers(res)); }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const kept = {}, account = new Account({ url: `http://127.0.0.1:${server.address().port}`, store: { account: () => kept, keepAccount: (host, more) => Object.assign(kept, more) } });
  const visits = (wait, how) => account.atDoor("visits", { say: [], have: [], wait }, how), asked = async (n) => { while (held < n) await sleep(5); };

  t.mock.timers.enable({ apis: ["setTimeout"] });
  let over = "";
  const long = visits(25).catch((e) => { over = e.code; });
  while (held < 1) await new Promise((r) => { setImmediate(r); });
  t.mock.timers.tick(34.9e3);
  await new Promise((r) => { setImmediate(r); });
  assert.equal(over, "", "the service says after 25 seconds that there is nothing new");
  t.mock.timers.tick(200);
  await long;
  assert.equal(over, "later");
  t.mock.timers.reset();

  const stop = new AbortController(), left = assert.rejects(visits(25, { signal: stop.signal }), { code: "later" });
  await asked(2);
  stop.abort();
  await left;
  await assert.rejects(visits(25, { signal: stop.signal }), { code: "later" });
  assert.equal(held, 2, "and then it isn't even asked");

  const said = Array.from({ length: 24 }, () => ["v".repeat(22), "A".repeat(4096)]);
  answers = (res) => res.end(JSON.stringify({ said, gone: [], full: [] }));
  assert.deepEqual((await visits(0)).said, said);
  answers = (res) => res.end(JSON.stringify({ said: [...said, ...said] }));
  await assert.rejects(visits(0), { code: "later" });
});
