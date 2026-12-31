// People who watch: what they can ask and hear, from when on they see a session, and that nobody notices more of them than the person who shares it should.
import { tempDir } from "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fakeSession } from "./support/chat.mjs";
import { sleep, until } from "./support/daemon.mjs";
import { GuestStore, MOST_EACH } from "../lib/cloud/guests.mjs";
import { Core, EVENTS, ROUTES } from "../lib/core.mjs";
import { GUEST } from "../lib/guests.mjs";
import { Names } from "../lib/names.mjs";
import { DEFAULTS, ensureHome } from "../lib/paths.mjs";

ensureHome();
const ROOM = "r".repeat(43), person = (c) => c.repeat(22), BOB = person("b"), CY = person("c");
const phones = (...all) => ({ all, public: ({ own, ...d }) => d, isOwn: (id) => !!all.find((d) => d.id === id)?.own, letInBy: () => "", revoke: () => true, get: (id) => all.find((d) => d.id === id) });
const fresh = () => path.join(tempDir(), "guests.json");
const letIn = (store, who, user, n = 1) => store.add({ person: who, user, ua: "Phone", key: `key-${user}-${n}`, route: `route-${user}-${n}` });

// ada and home manage. bo's phone is paired, and manages nothing. bob and cy are guests.
function start(t, { file = fresh(), push = null, now = false } = {}) {
  const store = new GuestStore("relay.example.org", () => ROOM, file), rang = [];
  const core = new Core({ config: structuredClone(DEFAULTS), computer: "desk", names: new Names(path.join(tempDir(), "names.json")), push: push || { deliver: (id, what) => rang.push([id, what]), notify: (x) => rang.push(x), forget() {}, api: (dev) => ({ status: 200, body: { for: dev.id } }) },
    devices: { lan: phones({ id: "kitchen", name: "Kitchen browser", own: true }), cloud: phones({ id: "ada", name: "Ada's phone", own: true }, { id: "bo", name: "Bo's phone" }), guest: store } });
  t.after(() => { for (const sid of [...core.sessions.keys()]) core.turnOff(sid); });
  const c = { core, store, rang, guests: core.guests, file };
  if (!store.all.length && !now) { c.bobs = letIn(store, BOB, "bob"); c.cys = letIn(store, CY, "cyd"); }
  let n = 0;
  c.open = (dev, more = {}) => { const conn = { id: `c${++n}`, dev, got: [], closed: false, send(e, d) { this.got.push([e, structuredClone(d)]); }, close() { this.closed = true; } }; core.attach(conn, more); return conn; };
  c.own = (id) => c.open({ id, name: id, via: "cloud" });
  c.guest = (d, more) => c.open({ id: d.id, name: d.user, via: "guest", guest: d.guest }, more);
  c.ask = async (conn, route, body = {}) => { const [method, at] = route.split(" "); const r = await core.api(conn.dev, method, at, body, conn); core.budgets?.clear?.(); return r.status === 200 ? r.body : `${r.status} ${r.body.code}`; };
  c.heard = (conn, what) => conn.got.filter(([e]) => e === what).map(([, d]) => d);
  c.share = (conn, sid, guest = BOB, more = {}) => c.ask(conn, `POST /api/sessions/${sid}/guests`, { guest, on: true, ...more });
  return c;
}
const old = new Date(Date.now() - 3600e3).toISOString();
const put = (c, s, rec) => c.core.put(s, { ts: new Date().toISOString(), ...rec });

test("the list of what a guest may ask and hear is this one, and each of these is a decision that somebody has made", () => {
  assert.deepEqual([...GUEST.routes].sort(), [
    "DELETE /api/devices/me", "DELETE /api/push", "GET /api/push", "GET /api/sessions/:sid/items", "GET /api/sessions/:sid/output", "GET /api/sessions/:sid/picture", "GET /api/state",
    "POST /api/here", "POST /api/push", "POST /api/sessions/:sid/suggest", "POST /api/sessions/:sid/unsuggest", "POST /api/watch",
  ]);
  assert.deepEqual([...GUEST.events].sort(), ["bye", "gone", "hello", "session", "suggestions", "sync"]);
  assert.deepEqual([...GUEST.routes].filter((r) => !ROUTES.includes(r)), []);
  assert.deepEqual([...GUEST.events].filter((e) => !EVENTS.includes(e)), []);
  assert.deepEqual(Object.keys(GUEST.records).sort(), ["ask", "assistant", "note", "shown", "tool", "turn", "user"]);
});

test("every request there is: what isn't on the list is refused to a guest, whatever is shared with them, and changes nothing", async (t) => {
  const c = start(t), { s } = fakeSession(c.core, "atlas", {}, "cloud"), ada = c.own("ada"), bob = c.guest(c.bobs);
  assert.equal((await c.share(ada, "atlas", BOB, { all: true })).ok, true);
  const wait = c.core.ask(s, { id: "ask-one", ask: "permission", tool: "shell", input: { command: "SECRET" } }, 60), ask = [...s.asks.keys()][0];
  const before = () => JSON.stringify([[...s.asks.values()].map((a) => !!a.done), s.msgs.size, s.scopes, s.title, c.store.all, c.guests.who("atlas").map(({ user, all }) => [user, all]), c.core.names.computer]);
  const was = before(), LEAVE = "DELETE /api/devices/me", body = { epoch: s.log.epoch, sid: "atlas", id: "message-0001", text: "x", allow: true, decision: "allow", name: "Theirs", on: true, guest: CY, person: CY, user: "cyd", do: "send", scope: "cloud" };
  let refused = 0;
  for (const route of [...ROUTES.filter((x) => x !== LEAVE), "GET /api/new", "POST /api/sessions/:sid/new", "PATCH /api/state", "GET /api/devices/../state"]) {
    const at = route.replace(":sid", "atlas").replace(":ask", ask).replace(":chat", "slack").replace(":id", "ada"), said = await c.ask(bob, at, body);
    if (GUEST.routes.has(route)) { assert.notEqual(said, "403 guest", route); continue; }
    assert.equal(said, "403 guest", route);
    refused++;
  }
  assert.equal(refused, ROUTES.length - GUEST.routes.size + 4);
  assert.equal(before(), was);
  // That one is on the list, too. It is about themselves.
  await c.ask(bob, LEAVE);
  await until(() => !c.store.get(BOB));
  assert.deepEqual([c.guests.who("atlas"), c.store.all.map((g) => g.user), bob.closed], [[], ["cyd"], true]);
  assert.equal(await c.ask({ id: "x", dev: { id: "z", via: "new" } }, "GET /api/state"), "403 unpaired", "nor does a way in that nobody has thought of");
  c.core.turnOff("atlas");
  await wait;
});

test("every event there is: a guest's connection passes on what is on the list, and nothing that goes to all phones reaches it", async (t) => {
  const c = start(t), { s } = fakeSession(c.core, "atlas", {}, "cloud"), ada = c.own("ada"), bob = c.guest(c.bobs, {});
  await c.share(ada, "atlas", BOB, { all: true });
  await c.ask(bob, "POST /api/watch", { sid: "atlas" });
  bob.got.length = 0;
  for (const e of [...EVENTS, "something-new"]) c.core.emit(s, e, { SECRET: e });
  for (const e of [...EVENTS, "something-new"]) c.core.tellManagers(s, e, { SECRET: e });
  c.core.tellCloud();
  c.core.relist();
  assert.deepEqual(bob.got, []);
  for (const e of [...EVENTS, "something-new"]) bob.send(e, {});
  assert.deepEqual(bob.got.map(([e]) => e).sort(), [...GUEST.events].sort());
});

test("of a record a guest gets the fields on the list, and of a kind that isn't there nothing", async (t) => {
  const c = start(t), { s } = fakeSession(c.core, "atlas", {}, "cloud"), ada = c.own("ada"), bob = c.guest(c.bobs);
  await c.share(ada, "atlas", BOB, { all: true });
  await c.ask(bob, "POST /api/watch", { sid: "atlas" });
  for (const kind of [...Object.keys(GUEST.records), "msg", "new", "constructor"]) s.log.put({ kind, id: `x-${kind}`, text: "seen", secret: "SECRET", by: { name: "SECRET" }, rule: "SECRET", decided: { by: "SECRET" }, input: "SECRET", ts: new Date().toISOString(), created: Date.now(), at: Date.now() });
  await until(() => c.heard(bob, "sync").some((m) => m.put.some((r) => r.id === "x-note")));
  await sleep(150);
  const all = c.heard(bob, "sync").flatMap((m) => m.put);
  assert.deepEqual([...new Set(all.map((r) => r.kind))].sort(), Object.keys(GUEST.records).sort());
  assert.doesNotMatch(JSON.stringify(bob.got), /SECRET/);
});

// Everything that a guest can get of a session, by every way there is.
async function everything(c, bob, sid) {
  const got = [], say = (x) => got.push(x);
  say(bob.got);
  say(await c.ask(bob, "GET /api/state"));
  const { sessions: [sum] } = await c.ask(bob, "GET /api/state");
  if (!sum) return JSON.stringify(got);
  for (const before of [undefined, 1e9, 5, -1, "x"]) say(await c.ask(bob, `GET /api/sessions/${sid}/items`, { epoch: sum.epoch, before }));
  for (const mark of [{}, { epoch: sum.epoch, c: 0 }, { epoch: sum.epoch, c: 3 }, { epoch: "other", c: 1 }, { epoch: c.core.sessions.get(sid).log.epoch, c: 0 }]) {
    const again = c.guest(c.bobs, { watch: { sid, ...mark } });
    say(again.got);
    c.core.detach(again);
  }
  for (const id of ["old-tool", "old-shown", "old-text", "OLD", "old-late"]) say(await c.ask(bob, `GET /api/sessions/${sid}/output`, { id }));
  return JSON.stringify(got);
}

test("from now on: nothing from before comes out by any way, also not after a gap, a rewrite, a restart, or when it changes later", async (t) => {
  const c = start(t), { s } = fakeSession(c.core, "atlas", { title: "OLD title", cwd: "/OLD/folder" }, "cloud"), ada = c.own("ada");
  put(c, s, { kind: "user", id: "old-user", text: "OLD words", via: "terminal", ts: old });
  put(c, s, { kind: "tool", id: "old-tool", name: "OLD", summary: "OLD step", state: "running", out: "OLD", ts: old });
  s.driver.outputs.set("old-tool", { output: "OLD output", input: { a: "OLD" } });
  put(c, s, { kind: "assistant", id: "old-untimed", text: "OLD without a time", ts: null });
  put(c, s, { kind: "assistant", id: "old-odd", text: "OLD with a time that lies", ts: new Date(Date.now() + 1e7).toISOString() });
  const wait = c.core.ask(s, { ask: "permission", tool: "OLD-tool", input: { command: "OLD" } }, 60);
  await sleep(5);
  assert.deepEqual((({ ok, title, all }) => ({ ok, title, all }))(await c.share(ada, "atlas")), { ok: true, title: "Example Tool session", all: false });
  const bob = c.guest(c.bobs, { watch: { sid: "atlas" } });
  assert.deepEqual(c.heard(bob, "sync")[0].put.map((r) => [r.kind, r.state, "tool" in r]), [["ask", "open", false]], "that something waits, and no more of it");
  await sleep(5);
  put(c, s, { kind: "user", id: "new-user", text: "NEW words", via: "terminal" });
  put(c, s, { kind: "assistant", id: "new-untimed", text: "NEW without a time", ts: null });
  put(c, s, { kind: "tool", id: "new-tool", name: "shell", summary: "NEW step", state: "done", out: "NEW" });
  s.driver.outputs.set("new-tool", { output: "NEW output", input: { a: 1 } });
  put(c, s, { kind: "tool", id: "old-tool", name: "OLD", summary: "OLD step", state: "done", out: "OLD, finished later", ts: old });
  put(c, s, { kind: "assistant", id: "old-late", text: "OLD, read late", ts: old });
  put(c, s, { kind: "note", id: "new-note", text: "OLD: a helper from before is done" });
  s.title = "OLD title, made anew";
  c.core.changed(s);
  await until(() => c.heard(bob, "sync").some((m) => m.put.some((r) => r.id === "new-tool")));
  let all = await everything(c, bob, "atlas");
  assert.match(all, /NEW words/); assert.match(all, /NEW without a time/); assert.match(all, /NEW step/);
  assert.doesNotMatch(all, /OLD|SECRET|old-(?:user|tool|untimed|odd|late)/);
  assert.equal((await c.ask(bob, "GET /api/sessions/atlas/output", { id: "new-tool" })).output, "NEW output");

  // What they don't see is no news, and neither is its going.
  bob.got.length = 0;
  s.log.del("old-user");
  put(c, s, { kind: "assistant", id: "old-untimed", text: "OLD, more of it", ts: null });
  await sleep(200);
  assert.deepEqual(c.heard(bob, "sync"), []);

  // The tool rewrites the conversation: what comes back without a time is of unknown age.
  c.core.rewrite(s, [{ kind: "user", id: "old-user", text: "OLD words", ts: old }, { kind: "assistant", id: "old-odd", text: "OLD with a time that lies", ts: new Date(Date.now() + 1e7).toISOString() }, { kind: "assistant", id: "fresh-id", text: "OLD under another id", ts: null }, { kind: "user", id: "new-user", text: "NEW words", ts: new Date().toISOString() }]);
  await sleep(150);
  all = await everything(c, bob, "atlas");
  assert.match(all, /NEW words/); assert.doesNotMatch(all, /OLD/);

  // slash-rc starts again, with the session as the tool has it.
  c.core.detach(bob);
  const d = start(t, { file: c.file }), info = { title: "OLD title", cwd: "/OLD/folder", startedAt: s.startedAt }, two = fakeSession(d.core, "atlas", info, "cloud");
  d.bobs = d.store.phone(c.bobs.id);
  d.guests.restore();
  d.core.rewrite(two.s, [{ kind: "user", id: "old-user", text: "OLD words", ts: old }, { kind: "assistant", id: "old-odd", text: "OLD with a time that lies", ts: new Date(Date.now() + 1e7).toISOString() }, { kind: "assistant", id: "fresh-id", text: "OLD under another id", ts: null }, { kind: "user", id: "new-user", text: "NEW words", ts: new Date().toISOString() }]);
  all = await everything(d, d.guest(d.bobs, { watch: { sid: "atlas" } }), "atlas");
  assert.match(all, /NEW words/); assert.doesNotMatch(all, /OLD/);
  c.core.turnOff("atlas");
  await wait;
});

test("a page before says there is more only if there is more for them, and never where the sharing began", async (t) => {
  const c = start(t), { s } = fakeSession(c.core, "atlas", {}, "cloud"), ada = c.own("ada");
  for (let n = 0; n < 700; n++) put(c, s, { kind: "assistant", id: `old-${n}`, text: "x".repeat(200), ts: old });
  await c.share(ada, "atlas");
  await sleep(2);
  for (let n = 0; n < 3; n++) put(c, s, { kind: "assistant", id: `new-${n}`, text: "new" });
  const bob = c.guest(c.bobs, { watch: { sid: "atlas" } }), [first] = c.heard(bob, "sync");
  assert.deepEqual([first.put.map((r) => r.id), first.older], [["new-0", "new-1", "new-2"], false]);
  await c.share(ada, "atlas", BOB, { all: true });
  await until(() => c.heard(bob, "sync").length > 1);
  const next = c.heard(bob, "sync").at(-1);
  assert.deepEqual([next.reset, next.older, next.epoch !== first.epoch], [true, "more", true], "everything so far: from the beginning, in pages");
  const page = await c.ask(bob, "GET /api/sessions/atlas/items", { epoch: next.epoch, before: Math.min(...next.put.map((r) => r.o)) });
  assert.ok(page.put.length && page.put.every((r) => r.id.startsWith("old-")));
  assert.equal(await c.ask(bob, "GET /api/sessions/atlas/items", { epoch: first.epoch }), "409 epoch");
});

test("files and pictures: only of what they see", async (t) => {
  const c = start(t), { s } = fakeSession(c.core, "atlas", {}, "cloud"), ada = c.own("ada"), asked = [];
  c.core.shown.dressed = (sid, rec) => rec;
  c.core.shown.back = async (sid, { id }) => { asked.push(id); return { status: 200, body: { data: "AAAA" } }; };
  put(c, s, { kind: "shown", id: "old-shown", files: [{ id: "file-old", name: "x" }], ts: old });
  await sleep(2);
  await c.share(ada, "atlas");
  await sleep(2);
  put(c, s, { kind: "shown", id: "new-shown", files: [{ id: "file-new", name: "x" }] });
  const bob = c.guest(c.bobs);
  assert.equal(await c.ask(bob, "GET /api/sessions/atlas/picture", { id: "file-old" }), "404 gone");
  assert.equal(await c.ask(bob, "GET /api/sessions/atlas/picture", {}), "404 gone");
  assert.deepEqual(await c.ask(bob, "GET /api/sessions/atlas/picture", { id: "file-new" }), { data: "AAAA" });
  assert.deepEqual(asked, ["file-new"]);
});

test("with nothing shared a guest learns nothing, and one guest nothing of another", async (t) => {
  const c = start(t), a = fakeSession(c.core, "atlas", { title: "SECRET" }, "cloud"), ada = c.own("ada"), bob = c.guest(c.bobs), cy = c.guest(c.cys);
  a.says("SECRET");
  const hello = c.heard(bob, "hello")[0];
  assert.deepEqual([hello.sessions, hello.computer, hello.guest, hello.device.name], [[], "", true, "bob"]);
  assert.equal("cloud" in hello, false);
  for (const route of ["GET /api/sessions/atlas/items", "GET /api/sessions/atlas/output", "GET /api/sessions/atlas/picture", "POST /api/sessions/atlas/suggest", "POST /api/sessions/atlas/unsuggest"]) {
    const [there, not] = [await c.ask(bob, route), await c.ask(bob, route.replace("atlas", "nothing"))];
    assert.deepEqual([there, not], ["404 gone", "404 gone"], "nor whether it exists");
  }
  assert.deepEqual(await c.ask(bob, "POST /api/watch", { sid: "atlas" }), { ok: false });
  await c.share(ada, "atlas", CY, { all: true });
  await until(() => c.heard(cy, "session").length);
  await sleep(100);
  assert.doesNotMatch(JSON.stringify(bob.got), /SECRET|cyd|desk/);
  assert.doesNotMatch(JSON.stringify(c.heard(cy, "session")), /bob|guests/);
  assert.equal(await c.ask(cy, "GET /api/sessions/atlas/items", { epoch: "x" }), "409 epoch");
});

test("a guest never counts as present: nobody waits for them, and the person is told as if they weren't there", async (t) => {
  const c = start(t), { s } = fakeSession(c.core, "atlas", {}, "cloud"), ada = c.own("ada");
  await c.share(ada, "atlas", BOB, { all: true });
  c.core.detach(ada);
  const alone = [c.core.there(s).size, c.core.conns.size], bob = c.guest(c.bobs, { watch: { sid: "atlas" }, visible: true });
  assert.deepEqual([c.core.there(s).size, c.core.conns.size], alone);
  assert.deepEqual(c.core.visible(bob.dev), []);
  assert.deepEqual([c.core.sees(bob.dev, s), !!c.core.manages(bob.dev)], [false, false]);
  assert.equal(c.guests.who("atlas")[0].here, true, "whoever shares it sees that they watch");
});

test("only a phone that manages shares or ends it. It is said to all phones at once, and a guest who isn't looking gets a notification without a word about it", async (t) => {
  const c = start(t), { s } = fakeSession(c.core, "atlas", {}, "cloud"), ada = c.own("ada"), bo = c.own("bo");
  assert.equal(await c.share(bo, "atlas"), "403 manage");
  assert.equal(await c.share(ada, "nothing"), "404 gone");
  assert.equal(await c.share(ada, "atlas", person("z")), "404 unknown");
  assert.equal(await c.ask(ada, "POST /api/sessions/atlas/guests", { guest: BOB, on: true, all: "yes" }), "400 guest");
  assert.equal(await c.ask(ada, "POST /api/sessions/atlas/guests", { guest: BOB }), "400 guest");
  await c.share(ada, "atlas");
  assert.deepEqual(c.rang, [[c.bobs.id, "shared"]]);
  for (const who of [ada, bo]) await until(() => c.heard(who, "session").at(-1)?.guests?.[0].user === "bob");
  const bob = c.guest(c.bobs, { watch: { sid: "atlas" } }), { tag } = c.guests.of("atlas", BOB);
  await c.share(ada, "atlas");
  assert.equal(c.guests.of("atlas", BOB).tag, tag, "twice is once");
  assert.equal(c.rang.length, 1);
  assert.deepEqual(await c.ask(ada, "POST /api/sessions/atlas/guests", { guest: BOB, on: false }), { ok: true, unwritten: false });
  assert.equal(c.heard(bob, "gone").length, 1);
  assert.equal(await c.ask(bob, "GET /api/sessions/atlas/items", {}), "404 gone");
  bob.got.length = 0;
  put(c, s, { kind: "assistant", id: "later", text: "later" });
  await sleep(150);
  assert.deepEqual(bob.got, []);
  await until(() => !c.heard(ada, "session").at(-1).guests);
});

test("it ends with the session, with Cloud off for it, and when the guest is removed, also in the file", async (t) => {
  const c = start(t), ada = c.own("ada"), shared = () => Object.keys(JSON.parse(fs.readFileSync(c.file, "utf8")).shares);
  for (const [sid, end] of [["atlas", () => c.core.turnOff("atlas")], ["borealis", () => c.core.turnOff("borealis", { why: "the session ended" })], ["cirrus", () => c.guests.remove(BOB)]]) {
    fakeSession(c.core, sid, {}, "cloud");
    assert.equal((await c.share(ada, sid)).ok, true, sid);
    const bob = c.guest(c.bobs, { watch: { sid } });
    assert.deepEqual(shared(), [sid]);
    end();
    assert.deepEqual([shared(), c.guests.shares.size, c.heard(bob, "gone").length], [[], 0, 1], sid);
    if (sid === "cirrus") assert.deepEqual([bob.closed, c.heard(bob, "bye").length, c.store.phone(c.bobs.id)], [true, 1, null]);
  }
  // Cloud is turned off for a session that goes on at home. Nobody can share it then, until it is on again.
  const { s } = fakeSession(c.core, "drift", {}, "cloud");
  c.core.turnOn({ sid: "drift" }, "lan");
  letIn(c.store, BOB, "bob");
  assert.equal((await c.share(ada, "drift")).ok, true);
  c.core.turnOff("drift", { scope: "cloud" });
  assert.deepEqual([c.core.sessions.get("drift") === s, shared(), c.guests.who("drift")], [true, [], []]);
  assert.equal(c.guests.offer(s, BOB, false).body.code, "cloud");
  // Shared again after it was off, whoever watched before doesn't.
  fakeSession(c.core, "atlas", {}, "cloud");
  assert.deepEqual(c.guests.who("atlas"), []);
});

test("after a restart a share goes on only for the same session, and never for one that was turned off and shared anew by an older version", async (t) => {
  const c = start(t), ada = c.own("ada"), { s } = fakeSession(c.core, "atlas", {}, "cloud");
  await c.share(ada, "atlas");
  const kept = fs.readFileSync(c.file, "utf8"), again = (info) => { fs.writeFileSync(c.file, kept); const d = start(t, { file: c.file }); if (info) fakeSession(d.core, "atlas", info, "cloud"); d.guests.restore(); return d.guests.who("atlas").map((g) => g.user); };
  assert.deepEqual([again({ startedAt: s.startedAt }), again({ startedAt: new Date(1).toISOString() }), again(null)], [["bob"], [], []]);
});

test("another key for the computer, another relay, or a spoiled file: nobody is a guest any more", () => {
  const file = fresh(), store = new GuestStore("relay.example.org", () => ROOM, file), d = letIn(store, BOB, "bob");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(new GuestStore("relay.example.org", () => ROOM, file).byRoute(d.route).user, "bob");
  assert.deepEqual([new GuestStore("relay.example.org", () => "", file).all, new GuestStore("relay.example.org", () => "other", file).all, new GuestStore("other.example.org", () => ROOM, file).all], [[], [], []]);
  for (const bad of ["", "[]", "null", `{"at":{"relay":"relay.example.org","room":"${ROOM}"},"people":[{"id":"x"},null,7,{"id":"${BOB}","user":"\\u001b[2J","phones":[{}]}],"shares":[]}`]) {
    fs.writeFileSync(file, bad);
    assert.deepEqual(new GuestStore("relay.example.org", () => ROOM, file).phones(), [], bad);
  }
});

test("a name counts for one connection, and a person has so many phones and no more", () => {
  const store = new GuestStore("relay.example.org", () => ROOM, fresh());
  for (let n = 0; n < MOST_EACH; n++) letIn(store, BOB, "bob", n);
  assert.throws(() => letIn(store, BOB, "bob", 9), { code: "phones" });
  assert.throws(() => letIn(store, CY, "bob"), { code: "another" });
  assert.throws(() => letIn(store, BOB, "bobby"), { code: "renamed" });
  for (const user of ["", "Bob", "b", "-bob", "bob-", "a--b", "bob\n", "@bob", null, "x".repeat(21)]) assert.throws(() => letIn(store, CY, user), { code: "guest" }, String(user));
  assert.equal(store.all.length, 1);
});

test("when the disk is full nothing is shared, and an end that can't be written down still counts, and says so", async (t) => {
  const c = start(t), ada = c.own("ada");
  fakeSession(c.core, "atlas", {}, "cloud");
  fakeSession(c.core, "borealis", {}, "cloud");
  await c.share(ada, "atlas");
  const { file } = c.store;
  c.store.file = path.join(file, "nowhere", "guests.json");
  assert.equal(await c.share(ada, "borealis"), "507 room");
  assert.deepEqual(c.guests.who("borealis"), []);
  assert.deepEqual(await c.ask(ada, "POST /api/sessions/atlas/guests", { guest: BOB, on: false }), { ok: true, unwritten: true });
  assert.deepEqual(c.guests.who("atlas"), []);
  c.store.file = file;
  c.guests.late();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).shares, {});
});

