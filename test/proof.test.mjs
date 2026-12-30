// Whoever shares a session or lets somebody in shows that they can write in slash-rc's folder (lib/proof.mjs). Here with slash-rc's real daemon: each
// way in, without that, with a wrong one, with one that was used, and with the name of somebody else's file, which every program can read.
import { Daemon, until } from "./support/daemon.mjs";
import { HOME } from "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { Share } from "../lib/harness/client.mjs";
import { prove, proven } from "../lib/proof.mjs";

let d;
test.before(async () => { d = await Daemon.start(); });
test.after(() => d.stop());

const names = (dir = d.dir) => fs.readdirSync(path.join(dir, "proof"));

// What can be had without writing in that folder.
async function none() {
  const used = prove(d.sock);
  assert.match((await post("/local/confirm", used)).message, /^Nobody is waiting/);
  prove(d.sock); // somebody else is about to come for this one
  return { "nothing": undefined, "an empty one": "", "a wrong one": "0".repeat(64), "one that was used": used, "the name of a file": names()[0], "a way to one": `../proof/${names()[0]}` };
}

const ask = (method, route, proof, body = {}, late = 0) => new Promise((resolve, reject) => {
  const req = http.request({ socketPath: d.sock, method, path: route, headers: { "content-type": "application/json", ...(proof === undefined ? {} : { "x-proof": proof }) } }, async (res) => {
    let text = "";
    for await (const chunk of res) text += chunk;
    resolve({ status: res.statusCode, ...JSON.parse(text) });
  });
  req.on("error", reject);
  req.flushHeaders();
  setTimeout(() => req.end(method === "GET" ? undefined : JSON.stringify(body)), late);
});
const post = (...a) => ask("POST", ...a);

// The daemon is started again. phone: one that has a session open. old: a session that version 0.2.0 has shared, where nobody had to show anything.
const kept = (sid) => JSON.parse(fs.readFileSync(path.join(d.dir, "on", `${sid}.json`), "utf8"));
async function again({ phone, old } = {}) {
  await d.kill();
  if (old) {
    const { proves, ...was } = kept(old);
    assert.equal(proves, true);
    fs.writeFileSync(path.join(d.dir, "on", `${old}.json`), JSON.stringify(was));
  }
  const epoch = phone?.view.epoch;
  await d.up();
  if (phone) await until(() => phone.view.epoch && phone.view.epoch !== epoch, "the phone to be back");
}
const how = async () => { const { sessions, pairing, devices, chats } = await d.call("GET", "/local/status"); return { sessions: sessions.map((s) => s.sid), pairing, devices, chats: Object.values(chats).filter((c) => c.configured) }; };
const NOTHING = { sessions: [], pairing: null, devices: [], chats: [] };

test("a proof is an empty file whose name doesn't tell it, and good once", () => {
  const proof = prove(), [name] = names(HOME), dir = path.join(HOME, "proof");
  assert.notEqual(name, proof);
  assert.deepEqual([fs.statSync(path.join(dir, name)).size, fs.statSync(dir).mode & 0o777], [0, 0o700]);
  for (const no of [undefined, null, 5, {}, "", name, proof.slice(1), `${proof}\n`]) assert.equal(proven(no), false);
  assert.deepEqual([proven(proof), proven(proof)], [true, false]);
  assert.deepEqual(names(HOME), []);

  const left = prove(), long = new Date(Date.now() - 61e3);
  fs.utimesSync(path.join(dir, names(HOME)[0]), long, long);
  const fresh = prove();
  proven("another");
  assert.deepEqual([names(HOME).length, proven(left), proven(fresh)], [1, false, true], "what nobody has come for goes after a minute");
});

test("a folder that can't be written says so", { skip: process.getuid?.() === 0 && "root can write anywhere" }, async () => {
  const dir = path.join(d.dir, "proof");
  proven(prove(d.sock)); // so that it is there
  fs.chmodSync(dir, 0o500);
  try {
    await assert.rejects(d.call("POST", "/local/pair", {}), { status: 507, message: `slash-rc can't write in ${d.dir} (EACCES), so nothing was changed.` });
    assert.equal((await d.call("POST", "/local/session/off", { sid: "atlas" })).ok, true, "and turning it off works all the same");
  } finally {
    fs.chmodSync(dir, 0o700);
  }
});

test("the daemon lets nobody in, and shares nothing, without one", async () => {
  for (const [what, proof] of Object.entries(await none())) {
    for (const [route, body] of [["session/on", { sid: "atlas", scope: "lan", cwd: "/work/atlas" }], ["pair"], ["cloud/pair", { screen: {} }], ["cloud/leave"], ["cloud/reset"], ["confirm", { code: "123456" }], ["whose", { phone: "Kitchen browser", own: true }], ["whose", { phone: "Kitchen browser", own: false }], ["chat/slack/pair"], ["chat/slack/account", { account: {} }], ["chat/slack/join", { hub: "x" }]]) {
      const said = await post(`/local/${route}`, proof, body);
      assert.deepEqual([said.status, said.error?.split(". ").slice(0, 2).join(". ")], [403, "slash-rc has been updated. Type /reload-plugins, then /slash-rc again"], `${route}: ${what}`);
    }
  }
  assert.match((await post("/local/session/on", undefined, { sid: "atlas" }, 200)).error, /^slash-rc has been updated/, "and somebody who is slow to say it all still hears why");
  assert.deepEqual(await how(), NOTHING);

  assert.match((await post("/local/chat/slack/pair", prove(d.sock))).error, /^Slack isn't set up/);
  assert.ok((await post("/local/pair", prove(d.sock))).pairUrl);
  assert.equal((await post("/local/session/on", prove(d.sock), { sid: "atlas", cwd: "/work/atlas" })).status, 200);
  assert.deepEqual((await how()).sessions, ["atlas"]);
});

test("what only ends something, asks how things are, or belongs to a session that is shared goes without", async () => {
  for (const [route, body] of [["ping"], ["status"], ["event", { sid: "atlas", event: "prompt" }], ["revoke", { id: "none" }], ["session/off", { sid: "atlas" }]]) assert.equal((await post(`/local/${route}`, undefined, body)).status, 200, route);
  assert.deepEqual((await how()).sessions, []);
});

// ---- the line of the other tools

const HARNESS = { id: "aider", app: "Aider", who: "Aider", command: "/rc" };
const me = (sid) => ({ sid, harness: HARNESS, cwd: "/work/atlas", title: "atlas" });

// A program that says what an adapter says.
async function line(t, sid, more = {}) {
  const socket = net.connect(d.sock), heard = [];
  let text = "";
  t.after(() => socket.destroy());
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    const all = (text += chunk).split("\n");
    text = all.pop();
    for (const l of all) if (l.startsWith("{")) heard.push(JSON.parse(l));
  });
  const say = (m) => socket.write(`${JSON.stringify(m)}\n`), next = (what) => until(() => { const at = heard.findIndex((m) => m.t === what); return at >= 0 && heard.splice(at, 1)[0]; }, `"${what}"`);
  socket.write("GET /local/line HTTP/1.1\r\nHost: local\r\nConnection: Upgrade\r\nUpgrade: slash-rc/1\r\n\r\n");
  say({ t: "hello", ...me(sid), pid: process.pid, ...more });
  const { shared } = await next("hello");
  return Object.assign(async (words, proof) => { say({ t: "command", text: words, proof }); return next("said"); }, { shared, heard });
}

test("a tool's line does nothing without one, but tell how things are and turn it off", async (t) => {
  const typed = await line(t, "borealis");
  for (const [what, proof] of Object.entries(await none())) {
    for (const words of ["", "pair", "cloud", "cloud pair", "confirm 123456", "mine Kitchen browser", "guest Kitchen browser", "slack"]) {
      const said = await typed(words, proof);
      assert.deepEqual(said.lines, ["slash-rc has been updated. Type /rc off, then /rc again.", "If you read this again after that, update slash-rc in Aider too, and start Aider again."], `${words}: ${what}`);
      assert.equal(said.qr, undefined);
    }
  }
  assert.deepEqual({ ...(await how()), pairing: null }, NOTHING);
  assert.match((await typed("status")).lines[0], /^Remote control is off/);

  const on = await typed("", prove(d.sock));
  assert.match(on.lines[0], /^Remote control is on/);
  assert.ok(on.qr);
  assert.match((await typed("pair")).lines[0], /has been updated/);
  assert.deepEqual((await how()).sessions, ["borealis"], "what is shared stays shared");
  assert.match((await typed("off")).lines[0], /off/);
  assert.deepEqual((await how()).sessions, []);
});

test("a tool that runs slash-rc's files from before an update: what is shared stays shared, and somebody who types more reads what to do", async (t) => {
  class Old extends Share { say({ proof, ...m }) { super.say(this.old ? m : { ...m, proof }); } } // the version before didn't know about it
  const share = new Old(me("cygnus"), { conversation: () => [], message: async () => {}, answer: () => {}, stop: async () => "no", off: () => {} }, { sock: d.sock, start: async () => {} });
  t.after(() => share.end());
  assert.match((await share.command("")).lines[0], /^Remote control is on/);
  share.old = true;
  await again({ old: "cygnus" }); // as the update does it
  await until(() => share.socket, "it to be back");
  assert.deepEqual((await how()).sessions, ["cygnus"]);
  assert.match((await share.command("pair")).lines[0], /^slash-rc has been updated\. Type \/rc off, then \/rc again\.$/);
  assert.deepEqual([share.shared, (await how()).sessions, kept("cygnus").proves], [true, ["cygnus"], undefined]);

  // A tool that has loaded the new files and goes on with the same session, as Copilot does: from then on nobody else has it.
  share.old = false;
  share.socket.destroy();
  await until(() => kept("cygnus").proves, "it to be back with one");
  assert.equal((await line(t, "cygnus", { key: kept("cygnus").key, pid: process.ppid })).shared, false);
  assert.match((await share.command("off")).lines[0], /off/);
  assert.deepEqual((await how()).sessions, []);
});

test("the key of a shared session, which is in a file, isn't enough to go on with it: what a phone sends stays with the tool", async (t) => {
  const got = [], ended = [];
  const share = new Share(me("dorado"), { conversation: () => [], message: async ({ text }) => { got.push(text); }, answer: () => {}, stop: async () => "no", off: (why) => ended.push(why) }, { sock: d.sock, start: async () => {} });
  t.after(() => share.end());
  await share.command("");
  const p = await d.phone(), { key } = kept("dorado"), others = [];
  const theirs = async () => { for (const [what, proof] of Object.entries(await none())) { others.push(await line(t, "dorado", { key, proof, pid: process.ppid })); assert.equal(others.at(-1).shared, false, what); } };
  await p.open("dorado");
  await theirs();
  await p.send("For the tool");
  await until(() => got.length, "the message");
  await again({ phone: p });
  await theirs(); // before it is back itself, or just after
  await until(() => share.socket, "it to be back");
  await p.send("This too");
  await until(() => got.length > 1, "the next message");
  assert.deepEqual([got, ended, others.flatMap((o) => o.heard)], [["For the tool", "This too"], [], []]);
  await share.command("off");
});

// ---- Claude Code's courier, which puts what a phone sends into the session

const NOBODY = { status: 200, exit: true, reason: "no proof" };

test("what a phone sends to Claude Code goes to the session's own courier, and it alone says how that went", async () => {
  const s = await d.session("eridanus", { inbox: true }), p = await d.phone(), mine = s.courier("mine", { take: () => null }), state = () => p.view.recs.get("message-0001")?.state;
  const theirs = async () => {
    for (const [what, proof] of Object.entries(await none())) for (const cid of ["mine", "theirs"]) {
      assert.deepEqual(await ask("GET", `/local/courier?sid=eridanus&cid=${cid}&pid=${process.pid}`, proof), NOBODY, `${what}, as ${cid}`);
      assert.deepEqual(await post("/local/delivered", proof, { sid: "eridanus", ids: [], failed: ["message-0001"] }), NOBODY, what);
    }
  };
  await p.open("eridanus");
  await theirs();
  await p.send("For Claude", { id: "message-0001" });
  await until(() => mine.got.length, "the message");
  await until(() => state() === "handed", "it to be taken");
  await theirs();
  assert.equal(state(), "handed");
  await again({ phone: p });
  await theirs();
  await p.send("This too");
  await until(() => mine.got.length > 1, "the next message");
  assert.equal(mine.exit, null);
  mine.running = false;
  await d.call("POST", "/local/session/off", { sid: "eridanus" });
});

test("a courier from before the update goes on, until the first of the new ones is there", async () => {
  await d.session("fornax", { inbox: true });
  const p = await d.phone(), courier = (cid, proof) => ask("GET", `/local/courier?sid=fornax&cid=${cid}&pid=${process.pid}`, proof);
  await again({ old: "fornax" });
  await p.open("fornax");
  const first = courier("old");
  await p.send("For the old one");
  const { messages } = await first;
  assert.match(messages[0].text, /For the old one$/);
  await post("/local/delivered", undefined, { sid: "fornax", ids: [messages[0].id], failed: [] });
  const waiting = courier("old");
  await until(() => p.sessions.get("fornax").online, "it to wait");
  assert.deepEqual(await courier("another"), { status: 200, exit: true, reason: "another courier" });
  const now = courier("new", prove(d.sock));
  assert.deepEqual(await waiting, { status: 200, exit: true, reason: "another courier" });
  await p.send("For the new one");
  assert.match((await now).messages[0].text, /For the new one$/);
  assert.deepEqual(await courier("old"), NOBODY);
  await again();
  assert.deepEqual(await courier("old"), NOBODY);
  await d.call("POST", "/local/session/off", { sid: "fornax" });
});
