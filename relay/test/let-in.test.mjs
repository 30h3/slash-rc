// How one more phone gets in without a code on a screen: a phone that manages this computer lets it in. A real daemon, a real relay, and phones that run the
// app's own link code. What the two phones say to each other before that is in test/door.test.mjs.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { Daemon, Phone, sleep, until } from "../../test/support/daemon.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { ORIGIN, Rig } from "./support.mjs";

const LINES = [user(1, "Hello"), say(2, "m2", "Hi there.")];

async function start(t, config = {}) {
  const rig = await Rig.start(), net = { relay: rig.url, WebSocket, origin: ORIGIN };
  const d = await Daemon.start({ cloud: { relay: rig.url, app: `${ORIGIN}/` }, ...config });
  t.after(async () => { await d.stop(); await rig.stop(); });
  await d.session("atlas", { scope: "cloud", lines: LINES });
  const comes = async (code, name) => { // a new phone with a code
    const p = Phone.cloud(net);
    d.phones.push(p);
    await p.pair(code, name);
    await p.connect();
    return p;
  };
  return { rig, d, net, comes, tablet: await d.cloudPhone(net, "Tablet") };
}
const ask = (p, method, route, body) => p.link.request(method, route, body), list = (p) => ask(p, "GET", "/api/connections");
const letIn = (p, name) => ask(p, "POST", "/api/devices", { name }), said = (promise) => promise.then((b) => b, (e) => `${e.status} ${e.code}`);
const cli = (d, ...args) => new Promise((resolve) => { execFile(process.execPath, [new URL("../../bin/slash-rc.mjs", import.meta.url).pathname, ...args], { env: { ...process.env, SLASH_RC_HOME: d.dir } }, (e, out) => resolve(out)); });

test("a phone that manages lets another one in, with a code for that one alone, and everybody sees which one it was", async (t) => {
  const { d, net, comes, tablet } = await start(t), asked = Date.now(), { code, expires, ...more } = await letIn(tablet, "iPad");
  assert.deepEqual([more, code.startsWith(`${ORIGIN}/#c=1.`), Math.round((expires - asked) / 60e3)], [{}, true, 3]);
  const ipad = await comes(code, "What it says itself"), { all, phones } = await list(ipad), { id } = tablet.link;
  assert.deepEqual([all, phones.map((p) => [p.name, p.own, p.by])], [true, [["Tablet", true, undefined], ["iPad", true, { id, name: "Tablet" }]]], "without a number, and it may do the same");
  assert.deepEqual((await ask(ipad, "GET", "/api/devices")).devices.map((x) => Object.keys(x)), Array(2).fill(["id", "name", "created", "lastSeen"]), "as ever");

  // Nobody else gets in with it.
  const other = Phone.cloud(net);
  d.phones.push(other);
  await assert.rejects(other.pair(code, "Somebody else"));

  // It lets in one more. Then the first one goes, and whoever takes it out hears of both that came by it, wherever they do.
  const phone = await comes((await letIn(ipad, "Old phone")).code), ids = [ipad, phone].map((p) => p.link.id);
  await d.kill();
  await d.up();
  await ipad.connect();
  await until(() => phone.link.live, "the other one");
  assert.match(await cli(d, "devices"), /iPad .*let in by Tablet\n.*Old phone .*let in by iPad\n/);
  const gone = await ask(phone, "DELETE", `/api/devices/${id}`, {});
  assert.deepEqual(gone.letIn, [{ id: ids[0], name: "iPad" }], "but not of itself");
  assert.deepEqual((await list(phone)).phones.map((p) => [p.name, p.by]), [["iPad", { gone: true }], ["Old phone", { id: ids[0], name: "iPad" }]]);
  assert.match(await cli(d, "devices"), /iPad .*let in by a phone that isn't paired any more\n/);
  assert.match(await cli(d, "unpair", ids[0]), new RegExp(`^Unpaired\\..*\\nIt had let in Old phone, which is still paired\\. If that wasn't you: \\S+ unpair ${ids[1]}\\n$`));
  assert.match(await cli(d, "unpair", ids[1], "nobody"), new RegExp(`^${ids[1]}: Unpaired\\..*\\nnobody: No phone with that id\\.\\n$`));
  assert.deepEqual((await d.call("GET", "/local/status")).devices, []);
});

test("who may let another phone in: one that manages, on its own open connection, and nobody while a code is on a screen", async (t) => {
  const { d, net, comes, tablet } = await start(t), older = await d.cloudPhone(net, "An app of before"), page = await d.phone("Kitchen browser"), iphone = await d.iphone();
  await d.kill();
  const file = path.join(d.dir, "cloud.json"), kept = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const p of Object.values(kept.relays).flatMap((r) => r.phones)) if (p.name === "An app of before") delete p.own;
  fs.writeFileSync(file, JSON.stringify(kept));
  await d.up();
  for (const p of [tablet, older, page, iphone]) await until(() => p.link.live, "them to be back");
  for (const p of [older, page, iphone]) assert.equal(await said(letIn(p, "iPad")), "403 manage");
  for (const name of [undefined, "", "  ", 5, { a: 1 }]) assert.equal(await said(letIn(tablet, name)), "400 name");

  const { page: shown } = await d.call("POST", "/local/cloud/pair", {});
  assert.equal(await said(letIn(tablet, "iPad")), "409 busy");
  assert.ok(fs.existsSync(shown), "and that code goes on");
  await d.call("POST", "/local/cloud/off");
  await d.session("borealis", { scope: "cloud", lines: LINES });
  await until(() => tablet.link.live, "the tablet to be back");

  // Whoever is removed takes their code along, also one that the relay doesn't know yet.
  const { code } = await letIn(tablet, "iPad");
  const other = await comes((await letIn(tablet, "Another tablet")).code), late = letIn(other, "One of theirs");
  await assert.rejects(comes(code, "iPad"), "a new code takes the place of the one before");
  const theirs = await late;
  await ask(tablet, "DELETE", `/api/devices/${other.link.id}`, {});
  await assert.rejects(comes(theirs.code, "One of theirs"));
  assert.deepEqual((await list(tablet)).phones.map((p) => p.name).sort(), ["Ada's iPhone", "An app of before", "Kitchen browser", "Tablet"]);
});

test("an iPhone at home that comes from anywhere, too, may let one in, and is named by what it is at home. Once it stays at home, its code is over", async (t) => {
  const { d, net, comes, tablet } = await start(t), iphone = await d.iphone(), { code } = await iphone.tap(), away = Phone.cloud(net);
  d.phones.push(away);
  await away.pair(code, "The same one");
  await until(() => iphone.cloud.mine, "the computer to have let it in");
  await away.connect();
  assert.deepEqual([await said(letIn(iphone, "iPad")), await said(letIn(away, "iPad"))], ["403 manage", "403 manage"], "a tap says nothing about whose it is");
  await d.call("POST", "/local/confirm", { code: (await ask(iphone, "POST", "/api/own")).number });
  const ipad = await comes((await letIn(iphone, "iPad")).code, ""), laptop = await comes((await letIn(away, "Laptop")).code, "");
  const { id } = iphone.link, more = await comes((await letIn(ipad, "One more")).code, "");
  assert.deepEqual((await list(tablet)).phones.filter((p) => p.by).map((p) => [p.name, p.by]).sort(), [["Laptop", { id, name: "Ada's iPhone" }], ["One more", { id: ipad.link.id, name: "iPad" }], ["iPad", { id, name: "Ada's iPhone" }]]);
  const late = await letIn(iphone, "Too late");
  await ask(iphone, "POST", "/api/cloud", { on: false });
  await assert.rejects(comes(late.code, ""));
  // Whoever is removed, the terminal says all that came by it, however many steps away, but none that has just gone as well.
  assert.match(await cli(d, "unpair", id, laptop.link.id), new RegExp(`\\nIt had let in iPad and One more, which are still paired\\. If that wasn't you: \\S+ unpair ${ipad.link.id} ${more.link.id}\\n$`));
});

test("a phone that is removed while it waits for its turn lets nobody in, and no more phones get in than there is room for", async (t) => {
  const { d, net, comes, tablet } = await start(t), laptop = await d.cloudPhone(net, "Laptop");
  const { code } = await letIn(tablet, "It takes its time"), waits = said(letIn(laptop, "One of theirs"));
  await sleep(100);
  await ask(tablet, "DELETE", `/api/devices/${laptop.link.id}`, {});
  assert.match(`${await waits}`, /^0 |^403 manage/);
  await sleep(8e3); // for as long as it would have waited
  await comes(code, ""); // nobody has taken its place
  assert.deepEqual((await list(tablet)).phones.map((p) => p.name), ["Tablet", "It takes its time"]);

  await d.kill();
  const file = path.join(d.dir, "cloud.json"), kept = JSON.parse(fs.readFileSync(file, "utf8")), [{ phones }] = Object.values(kept.relays);
  for (let n = phones.length; n < 20; n++) phones.push({ ...phones[0], id: `phone${n}`, name: `Phone ${n}`, });
  fs.writeFileSync(file, JSON.stringify(kept));
  await d.up();
  await until(() => tablet.link.live, "it to be back");
  assert.equal(await said(letIn(tablet, "One more")), "409 phones");
});

test("three phones that each let one in at the same moment: all get in, one after the other", async (t) => {
  const { d, net, comes, tablet } = await start(t), laptop = await d.cloudPhone(net, "Laptop"), watch = await d.cloudPhone(net, "Watch");
  await Promise.all([[tablet, "iPad"], [laptop, "Phone"], [watch, "TV"]].map(async ([p, name]) => comes((await letIn(p, name)).code)));
  assert.deepEqual((await list(tablet)).phones.filter((p) => p.by).map((p) => [p.name, p.by.name]).sort(), [["Phone", "Laptop"], ["TV", "Watch"], ["iPad", "Tablet"]]);
});
