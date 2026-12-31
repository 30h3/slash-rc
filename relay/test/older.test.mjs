// slash-rc 0.5.0 and this version, one after the other on the same files, and a phone's app of 0.5.0 with a computer of today. The older one comes out of this
// repository, by its tag; where that isn't there, as in a clone without tags, these tests are skipped.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { WebSocket } from "ws";
import { RELAY_KEY } from "../../accounts/test/support.mjs";
import { Daemon, Phone, ROOT, sleep, tempDir, until } from "../../test/support/daemon.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { readCode } from "../../web/pair-code.js";
import { accounts } from "./accounts.mjs";
import { ORIGIN, Rig } from "./support.mjs";

const TAG = "v0.5.0", there = spawnSync("git", ["-C", ROOT, "rev-parse", "--verify", "-q", `${TAG}^{commit}`]).status === 0;
const BOB = "b".repeat(22), LINES = [user(1, "Hello"), say(2, "m2", "Hi there.")];

function older() {
  const dir = tempDir(), tar = path.join(dir, "it.tar");
  execFileSync("git", ["-C", ROOT, "archive", "-o", tar, TAG, "lib", "web", "bin", "package.json"]);
  execFileSync("tar", ["-xf", tar, "-C", dir]);
  return fs.realpathSync(dir);
}

test("a guest is none in slash-rc 0.5.0, and what it leaves behind makes nobody one again", { skip: !there }, async (t) => {
  const root = older(), rig = await Rig.start({ admission: { mode: "invite", maxRooms: 9 }, inviteKey: RELAY_KEY }), a = await accounts(), net = { relay: rig.url, WebSocket, origin: ORIGIN }, { ask } = a.s;
  a.s.ask = (method, url, ...more) => (url === "/v1/people" ? { status: 200, headers: new Headers({ "content-type": "application/json" }), text: JSON.stringify({ handle: "ada", people: [{ id: BOB, name: "bob" }] }) } : ask.call(a.s, method, url, ...more));
  // It begins with files of 0.5.0: a computer in an account, a phone, a session.
  const d = await Daemon.start({ cloud: { relay: rig.url, app: `${ORIGIN}/`, account: a.url } }, { root });
  t.after(async () => { await d.stop(); await a.stop(); await rig.stop(); });
  const app = a.s.webApp();
  await app.signIn({ id: 1, login: "octocat" });
  await app.account.addComputer(readCode(/id="pair-link">([^<]+)</.exec(fs.readFileSync((await d.call("POST", "/local/cloud/pair", {})).page, "utf8"))[1]));
  // The phone's app is that of 0.5.0 as well, with its own code.
  const { createLink: createCloudLink } = await import(pathToFileURL(path.join(root, "web", "link-cloud.js")).href), from = Phone.cloud;
  Phone.cloud = (at, options = {}) => new Phone("", { create: ({ base, ...o }) => createCloudLink({ ...o, relay: at.relay, WebSocket: at.WebSocket, socketOptions: { origin: at.origin, perMessageDeflate: false } }), ...options });
  t.after(() => { Phone.cloud = from; });
  const tablet = await d.cloudPhone(net, "Tablet");
  Phone.cloud = from;
  await d.session("atlas", { scope: "cloud", lines: LINES });
  await d.kill();

  // Today's.
  await d.up();
  await until(() => tablet.link.live && tablet.sessions.has("atlas"), "the older phone");
  await tablet.open("atlas");
  assert.equal(tablet.records("assistant")[0].text, "Hi there.");
  const { code } = await tablet.link.request("POST", "/api/guests", { person: BOB, user: "bob" }), bob = Phone.cloud(net);
  d.phones.push(bob);
  await bob.pair(code, "Bob");
  await bob.connect();
  await tablet.link.request("POST", "/api/sessions/atlas/name", { name: "The big one" });
  await tablet.link.request("POST", "/api/sessions/atlas/guests", { guest: BOB, on: true, all: true });
  await until(() => bob.sessions.has("atlas"));
  await until(() => tablet.sessions.get("atlas").title === "The big one", "the older phone to show the name");
  await tablet.send("From an older app");
  const kept = fs.readFileSync(path.join(d.dir, "guests.json"), "utf8"), { phones: [{ id, route, key }] } = JSON.parse(kept).people[0];
  await d.kill();

  // Back to 0.5.0.
  await d.up({ root });
  await until(() => tablet.link.live && tablet.sessions.get("atlas")?.title === "atlas", "the tablet with the older computer");
  bob.link.wake?.();
  await sleep(1500);
  assert.equal(bob.link.live, false, "the guest doesn't get in");
  const files = fs.readdirSync(d.dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && !["guests.json", "let-in.json"].includes(f.name) && path.relative(d.dir, f.parentPath).split(path.sep)[0] !== "current").map((f) => fs.readFileSync(path.join(f.parentPath, f.name), "utf8")).join("\n");
  for (const secret of [id, route, key, BOB]) assert.ok(!files.includes(secret), "nothing of them is in a file that it reads");
  assert.deepEqual((await d.call("GET", "/local/status")).devices.map((x) => x.name), ["Tablet"]);
  assert.equal(fs.readFileSync(path.join(d.dir, "guests.json"), "utf8"), kept);
  await d.call("POST", "/local/session/off", { sid: "atlas" });
  await d.session("atlas", { scope: "cloud", lines: LINES });
  await d.kill();

  // And today's again: still let in, but it is another sharing now.
  await d.up();
  await until(() => bob.link.live, "the guest");
  await until(() => bob.events.findLast((x) => x.e === "hello").d.guest);
  assert.deepEqual([bob.sessions.size, (await d.call("GET", "/local/status")).guests.map((g) => [g.user, g.sessions])], [0, [["bob", []]]]);
  await until(() => tablet.link.live && tablet.sessions.get("atlas")?.title === "The big one");
});
