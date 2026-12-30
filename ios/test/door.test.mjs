// A new phone gets in by the number that it shows, against the real account service, a real relay that takes only the computers in an account, and real
// computers. The iPhone app is the new phone, or the one that lets another in, or both, and the web app's own code is the other end. The rules that keep
// somebody else out are in test/door.test.mjs, which same.test.mjs runs on the iPhone app's code as well.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { Daemon, Phone as WebPhone, sleep, until } from "../../test/support/daemon.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { ORIGIN, Rig } from "../../relay/test/support.mjs";
import { readCode } from "../../web/pair-code.js";
import { wordsOf } from "../../web/names.js";
import { Accounts, WANTS_PASS, computer, next, comes, signsIn } from "./accounts.mjs";
import { Phone } from "./phone.mjs";
import { build, sleeps } from "./program.mjs";
import { World, named } from "./world.mjs";

const { WebSocket } = createRequire(new URL("../../relay/", import.meta.url))("ws");
const skip = build() || false;
const LINES = [user(1, "Hello"), say(2, "m2", "Hi there.")], OCTOCAT = { id: 583231, login: "octocat" };
const other = (number, by = 1) => String((Number(number) + by) % 1e6).padStart(6, "0");

// Computers in octocat's account, each with a session that is open through Cloud, and what is between them and everybody's phones.
class Town {
  static async start(t, ...names) {
    const w = Object.assign(new Town(), { a: await Accounts.start(t), rig: await Rig.start(WANTS_PASS), computers: {}, ends: [] });
    t.after(async () => { for (const end of w.ends) await end(); await w.rig.stop(); });
    w.net = { relay: w.rig.url, WebSocket, origin: ORIGIN };
    w.web = w.a.s.webApp();
    await w.web.signIn(OCTOCAT);
    for (const name of names) await w.web.account.addComputer(readCode(await (await w.computer(name)).cloudCode()));
    for (const name of names) await w.isIn(name);
    return w;
  }

  // One that is in no account yet.
  async computer(name) {
    const d = this.computers[name] = await Daemon.start({ ...named(name), cloud: { relay: this.rig.url, app: `${ORIGIN}/`, account: this.a.url } });
    this.ends.push(() => d.stop());
    await d.session("atlas", { scope: "cloud", lines: LINES });
    return d;
  }
  isIn(name) { return until(async () => (await this.computers[name].call("GET", "/local/status")).cloud.state === "on", `${name} to be in the account`, 20e3); }

  // What somebody reads who types that number at a computer.
  async typed(name, number) { return (await this.computers[name].call("POST", "/local/confirm", { code: number }, { timeoutMs: 25e3 })).message; }
  async phones(name) { return (await this.computers[name].call("GET", "/local/status")).devices.map((x) => x.name); }

  // An iPhone with the app, and somebody who has signed in there.
  async iPhone(name = "iPhone", who = OCTOCAT) {
    const p = new Phone(name);
    this.ends.push(() => p.do("stop waiting"));
    await p.do("service", { at: this.a.url, relay: this.rig.url, name });
    this.a.jar = {};
    await Promise.all([p.do("sign in"), signsIn(p, this.a, 0, { as: who.login, id: who.id })]);
    return p;
  }

  // It is paired with these computers, by a code and a number, so it is its person's own.
  async knows(p, ...names) {
    p.at = {};
    for (const name of names) {
      p.number = null;
      const paired = p.pair(await this.computers[name].cloudCode(), this.net);
      assert.match(await this.typed(name, await until(() => p.number, "its number")), /^Paired: /);
      ({ on: p.at[name] } = await paired);
      await p.live(p.at[name]);
    }
    return p;
  }

  // The web app on a new phone, at the door. ends: "in", or why not. sees: the computers that it is paired with then.
  async webPhone(name, who = OCTOCAT) {
    const web = this.a.s.webApp(), it = { web, number: null, tried: 0, from: "", sees: [], missing: null };
    await web.signIn(who);
    it.door = web.account.door({ name, onNumber: (n) => { it.number = n; }, onTried: () => { it.tried++; }, onIn: ({ from }) => { it.from = from; } });
    this.ends.push(() => it.door.leave());
    it.ends = it.door.stand().then(async (got) => {
      for (const code of got?.codes ?? []) {
        const p = WebPhone.cloud(this.net);
        this.ends.push(() => p.drop());
        await p.pair(code, name);
        await p.connect();
        it.sees.push(p);
      }
      it.missing = got?.missing;
      return got ? "in" : "left";
    }).catch((e) => e.code || e.message);
    await until(() => it.number, "its number");
    return it;
  }
}

const door = (p) => p.do("at the door");
const shows = (p, not) => until(async () => { const { number } = await door(p) ?? {}; return number !== not && number; }, "a number", 15e3);
// The computers come in the order in which they answer, so here they are by their names.
const ends = (p, ms = 40e3) => until(async () => { const d = await door(p); d.computers?.sort(); return /^(in|over)$/.test(d.is) && d; }, "the end of it", ms);
const waits = async (p, more) => { await p.do("wait at the door", more); return shows(p); };
const isIn = (from, computers, more) => ({ is: "in", from, computers: computers.toSorted(), missing: [], lost: 0, cut: false, tried: 0, trouble: null, ...more });

test("a new iPhone shows a number, and once somebody has typed it at a computer the iPhone is in, as its person's own. The account service has heard neither the number, nor the code, nor a name", { skip }, async (t) => {
  const w = await Town.start(t, "studio"), p = await w.iPhone("Ada's iPhone"), number = await waits(p);
  assert.match(number, /^\d{6}$/);
  assert.match(await w.typed("studio", number), /^Paired: Ada's iPhone\. .*It can now see and steer what you share/);
  assert.deepEqual(await ends(p), isIn("studio", ["studio"]));
  const [{ on, name, way }] = await p.computers();
  assert.deepEqual([name, way, p.number], ["studio", "cloud", null], "and it has shown no other number");
  await p.live(on);
  await p.open("atlas", on);
  const { all, phones } = await p.do("request", { on, path: "/api/connections" });
  assert.deepEqual([all, phones.map((x) => [x.name, x.own])], [true, [["Ada's iPhone", true]]]);
  const heard = w.a.said.join("\n");
  assert.match(heard, /POST \/v1\/doors\/talk .*POST \/v1\/visits /s);
  for (const what of [number, "Ada", "studio", "atlas"]) assert.ok(!heard.replaceAll(/"(user-agent|host)":"[^"]*"/g, "").includes(what), what);
});

test("typed on another phone, the web app's: the iPhone is in on every computer that one manages, and hears which one couldn't be reached", { skip }, async (t) => {
  const w = await Town.start(t, "studio", "attic"), p = await w.iPhone(), tablets = [];
  for (const d of Object.values(w.computers)) tablets.push(await d.cloudPhone(w.net, "Tablet"));
  const went = await w.web.account.opener({ from: "Tablet" }).letIn(await waits(p), async ({ name }, more) => {
    more({ missing: ["den"] });
    for (const x of tablets) more({ codes: [(await x.link.request("POST", "/api/devices", { name })).code] });
  });
  assert.deepEqual(went, { name: "iPhone", got: 2 });
  assert.deepEqual(await ends(p), isIn("Tablet", ["studio", "attic"], { missing: ["den"] }));
  assert.deepEqual([await w.phones("studio"), await w.phones("attic")], [["Tablet", "iPhone"], ["Tablet", "iPhone"]]);
});

test("the iPhone lets in another phone, which runs the web app: a code from each computer that it manages, and a name for each that can't. A number is typed once, also after the app has started anew", { skip }, async (t) => {
  const w = await Town.start(t, "studio", "attic", "den"), p = await w.knows(await w.iPhone(), "studio", "attic", "den"), pixel = await w.webPhone("Pixel"), wrong = other(pixel.number);
  assert.deepEqual(await p.do("who lets in"), { yes: ["attic", "den", "studio"], no: [], away: [] });
  assert.deepEqual(await p.do("let in another", { number: wrong }), { problem: "That isn't the number of the phone that waits in octocat's account. Look again, and type the one that it shows now." });
  await until(() => pixel.tried, "that phone to say so");
  await p.do("start", { relay: w.rig.url });
  for (const on of Object.values(p.at)) await p.live(on);
  const USED = "That number has been tried already. Get a new one on the phone, and type that.", looks = () => w.a.heard.filter((h) => h === "POST /v1/look").length, before = looks();
  assert.deepEqual([await p.do("let in another", { number: wrong }), await p.do("let in another", { number: "12345" }), looks()], [{ problem: USED }, { problem: "Type the six digits that the new phone shows." }, before]);
  // One is off. Another one shows a code to somebody.
  await w.computers.den.kill();
  await until(async () => (await p.do("who lets in")).away.length, "the iPhone to notice", 15e3);
  await w.computers.attic.cloudCode();
  const busy = "Your computer is showing a pairing code for Cloud right now. Try again once somebody has used that, or in 10 minutes.";
  assert.deepEqual(await p.do("let in another", { number: ` ${pixel.number.slice(0, 3)} ${pixel.number.slice(3)}` }), { phone: "Pixel", on: ["studio"], notOn: [], away: ["den"], refused: [["attic", busy]] });
  assert.deepEqual([await pixel.ends, pixel.from, pixel.missing, pixel.sees.map((x) => [...x.sessions.keys()])], ["in", "iPhone", ["den", "attic"], [["atlas"]]]);
  const { phones } = await p.do("request", { on: p.at.studio, path: "/api/connections" });
  assert.deepEqual(phones.map((x) => [x.name, x.own, x.by?.name]), [["iPhone", true, undefined], ["Pixel", true, "iPhone"]]);
});

test("from one iPhone to another", { skip }, async (t) => {
  const w = await Town.start(t, "studio", "attic"), old = await w.knows(await w.iPhone("Old iPhone"), "studio", "attic"), p = await w.iPhone("New iPhone"), number = await waits(p);
  assert.deepEqual(await old.do("let in another", { number }), { phone: "New iPhone", on: ["attic", "studio"], notOn: [], away: [], refused: [] });
  assert.deepEqual(await ends(p), isIn("Old iPhone", ["attic", "studio"]));
  // Once more: it is in there already, so nobody new comes to these computers.
  await p.do("wait at the door");
  assert.deepEqual(await old.do("let in another", { number: await shows(p, number) }), { phone: "New iPhone", on: [], notOn: ["attic", "studio"], away: [], refused: [] });
  assert.deepEqual([(await ends(p)).computers, (await p.computers()).length], [["attic", "studio"], 2]);
});

test("a computer that takes long holds up no other one: the new phone is on the rest at once, and both phones say which one it was", { skip }, async (t) => {
  const w = await Town.start(t, "attic", "studio"), old = await w.knows(await w.iPhone("Old iPhone"), "attic", "studio"), p = await w.iPhone("New iPhone"), number = await waits(p);
  w.a.first["POST /v1/look"] = () => w.computers.attic.child.kill("SIGSTOP"); // it has said that this phone manages it, and nothing after that
  const went = old.do("let in another", { number });
  await until(async () => (await p.computers()).length, "the new phone to be on studio", 10e3);
  assert.deepEqual(await went, { phone: "New iPhone", on: ["studio"], notOn: [], away: [], refused: [["attic", "No answer came back from your computer."]] });
  assert.deepEqual(await ends(p), isIn("Old iPhone", ["studio"], { missing: ["attic"] }));
});

test("a computer that goes by a relay of its own makes codes for another app: the iPhone passes none of them on, and says what to do there", { skip }, async (t) => {
  const w = await Town.start(t, "studio", "attic"), p = await w.knows(await w.iPhone(), "studio", "attic"), pixel = await w.webPhone("Pixel"), { attic } = w.computers;
  await attic.kill();
  attic.config.cloud.app = "https://app.example.org/";
  await attic.up();
  await p.live(p.at.attic);
  const why = "attic goes by a relay of its own. Pair the new phone there, with /slash-rc cloud pair.";
  assert.deepEqual(await p.do("let in another", { number: pixel.number }), { phone: "Pixel", on: ["studio"], notOn: [], away: [], refused: [["attic", why]] });
  assert.deepEqual([await pixel.ends, pixel.missing, pixel.sees.length], ["in", ["attic"], 1]);
});

test("an iPhone that may let nobody in anywhere says so before the number is used up", { skip }, async (t) => {
  const w = await Town.start(t, "studio"), p = await w.iPhone(), pixel = await w.webPhone("Pixel"), n = w.a.heard.length;
  assert.deepEqual(await p.do("let in another", { number: pixel.number }), { problem: "None of your computers that this phone may let another one in on is connected right now." });
  assert.equal(w.a.heard.length, n);
  await w.knows(p, "studio");
  assert.deepEqual((await p.do("let in another", { number: pixel.number })).on, ["studio"]);
});

test("asleep while its number is typed, for four minutes, with its connection gone: once it is awake it is in. Asleep for longer than a number is good, it shows another one", { skip }, async (t) => {
  const w = await Town.start(t, "studio"), p = await w.iPhone(), number = await waits(p), sleep4 = 4 * 60e3, sleep11 = 11 * 60e3;
  let typed;
  await p.do("ahead", { ms: sleep11 });
  await sleeps(2, () => { w.a.ahead += sleep11; w.a.cut("POST /v1/doors/talk"); });
  const second = await shows(p, number);
  await p.do("ahead", { ms: sleep4 });
  await sleeps(18, () => { w.a.ahead += sleep4; w.a.cut("POST /v1/doors/talk"); typed = w.typed("studio", second); });
  assert.equal(await typed, "That phone hasn't answered yet: it may be asleep. Open slash-rc on it and leave it open. If it isn't in soon, type the number that it shows then.");
  assert.deepEqual(await ends(p), isIn("studio", ["studio"]));
});

test("the first answer to every request gets lost: the iPhone is in all the same, and lets in another one, and nothing is done twice", { skip }, async (t) => {
  const w = await Town.start(t, "studio"), p = await w.iPhone(), pixel = await w.webPhone("Pixel");
  w.a.losesHalf = true;
  const typed = w.typed("studio", await waits(p));
  assert.deepEqual([await ends(p, 60e3), /^(Paired: iPhone|iPhone shows that number)/.test(await typed)], [isIn("studio", ["studio"]), true]);
  await p.live((await p.computers())[0].on);
  assert.deepEqual(await p.do("let in another", { number: pixel.number }), { phone: "Pixel", on: ["studio"], notOn: [], away: [], refused: [] });
  assert.deepEqual([await pixel.ends, pixel.tried, await w.phones("studio")], ["in", 1, ["iPhone", "Pixel"]], "the iPhone's number was one more that came to it");
  for (const path of ["doors", "doors/talk", "doors/leave", "look", "visits"]) assert.ok(w.a.asked[`POST /v1/${path}`] > 1, path);
});

test("two iPhones wait in the account, and one is a stranger's: only the one gets in whose number was typed. The other says that somebody has come with a number that isn't its own", { skip }, async (t) => {
  const w = await Town.start(t, "studio"), thief = await w.iPhone(), p = await w.iPhone(), theirs = await waits(thief);
  assert.match(await w.typed("studio", await waits(p)), /^Paired: iPhone\. /);
  assert.deepEqual([await ends(p), await w.phones("studio"), await thief.computers()], [isIn("studio", ["studio"]), ["iPhone"], []]);
  await until(async () => (await door(thief)).tried === 1, "the other one to say so", 20e3);
  assert.deepEqual(await door(thief), { is: "number", number: theirs, tried: 1, trouble: null });
});

test("three wrong numbers, and the iPhone takes another. How often that was outlasts the app, and after six numbers there is none for ten minutes unless somebody taps", { skip }, async (t) => {
  const w = await Town.start(t, "studio"), p = await w.iPhone(), number = await waits(p), kept = (instead) => p.do("keeps", { entry: "door", instead }), WRONG = /^That isn't the number of the phone that waits/;
  for (const n of [1, 2, 3]) assert.match(await w.typed("studio", other(number, n)), WRONG);
  await until(async () => (await door(p)).tried === 3, "the iPhone to say so", 20e3);
  const second = await shows(p, number), { numbers, at } = await kept();
  assert.deepEqual([numbers, Math.abs(at - Date.now()) < 60e3], [1, true]);
  assert.match(await w.typed("studio", other(second)), WRONG);
  await until(async () => (await kept()).numbers === 2, "it to be written down");
  await p.do("start", { relay: w.rig.url });
  await kept({ numbers: 6, at: Date.now() - 9 * 60e3 });
  await p.do("wait at the door");
  const why = "Others keep coming to this phone with numbers that aren't its own. If that isn't you, somebody else is signed in to octocat's account: sign out everywhere else on its page. Then start again.";
  assert.deepEqual(await ends(p), { is: "over", why, tried: 0, trouble: null });
  await p.do("ahead", { ms: 2 * 60e3 }); // since then ten minutes have gone by
  assert.match(await waits(p), /^\d{6}$/);
  await kept({ numbers: 6, at: Date.now() });
  await p.do("wait at the door", { tapped: true });
  assert.match(await w.typed("studio", await shows(p)), /^Paired: /);
  assert.deepEqual([(await ends(p)).computers, await kept()], [["studio"], null]);
});

test("whoever signs out, or goes elsewhere, waits at no door any more. Without the account service there is no number until it is back, and at once if somebody looks", { skip }, async (t) => {
  const w = await Town.start(t, "studio"), p = await w.iPhone(), doors = () => w.a.rows("SELECT * FROM doors").length, asked = () => w.a.heard.filter((h) => h === "POST /v1/doors").length;
  await waits(p);
  assert.equal(doors(), 1);
  await p.do("stop waiting");
  await until(() => !doors(), "it to be gone from there");
  w.a.isAway = true;
  const before = asked();
  await p.do("wait at the door");
  const NOBODY = "Couldn't reach the account service. Check this iPhone's internet connection, or try again in a minute.";
  assert.deepEqual(await until(async () => { const d = await door(p); return d.trouble && d; }, "it to say so"), { is: "opening", tried: 0, trouble: NOBODY });
  await until(() => asked() - before > 3, "it to ask a fourth time", 15e3); // and the next time in eight seconds
  w.a.isAway = false;
  for (const visible of [false, true]) await p.do("visible", { visible });
  const looks = Date.now();
  await shows(p);
  assert.deepEqual([Date.now() - looks < 4000, (await door(p)).trouble], [true, null]);
  await p.do("sign out");
  assert.equal(await door(p), null);
  await until(() => !doors(), "its door to be gone with the sign-in");
  // Signed out from elsewhere, it says so.
  const q = await w.iPhone("Other");
  await waits(q);
  w.a.rows("DELETE FROM signins");
  assert.deepEqual([await ends(q), (await q.do("account")).person], [{ is: "over", why: "You're signed out. Sign in again.", tried: 0, trouble: null }, null]);
});

// ---------------------------------------------------------------- a computer in no account

const ADDS = async (p) => { const said = await p.do("pairing"); return said?.asks && said; };
const failed = (p, ms = 30e3) => until(async () => (await p.do("pairing"))?.failed && p.do("pairing"), "it to fail", ms);

test("a computer that is in no account: the iPhone says what it is called, and once somebody has signed in there and said yes, the same code lets the iPhone in with a number", { skip }, async (t) => {
  const w = await Town.start(t), d = await w.computer("studio"), code = await d.cloudCode(), p = new Phone(), asks = { asks: wordsOf(readCode(code).computer) }, scan = () => p.do("scan", { code, relay: w.rig.url, name: "iPhone", times: 3 });
  assert.match(asks.asks, /^[a-z]+ [a-z]+$/);
  await p.do("service", { at: w.a.url, relay: w.rig.url, name: "iPhone" });
  await scan();
  assert.deepEqual([await ADDS(p), w.a.said.filter((x) => x.includes("claims"))], [asks, []], "it is asked, and nobody else has heard of it");
  await p.do("stop pairing");
  assert.equal(await p.do("pairing"), null);
  await scan();
  await p.do("add it");
  await next(p, 0);
  await comes(p, null); // somebody closes the window
  assert.deepEqual(await until(() => ADDS(p), "the question to be there again"), asks);
  await p.do("add it");
  await signsIn(p, w.a, 1, { as: OCTOCAT.login, id: OCTOCAT.id });
  const { number } = await until(async () => { const said = await p.do("pairing"); return said?.number && said; }, "its number", 25e3);
  assert.match(await w.typed("studio", number), /^Paired: iPhone\. .*This computer is in the slash-rc account of octocat \(GitHub\) now\./);
  await until(async () => (await p.do("pairing")) === null, "it to be paired");
  await p.live((await p.computers())[0].on);
  assert.deepEqual([w.a.people(), await w.phones("studio"), (await p.do("account")).person], [{ octocat: 1 }, ["iPhone"], "octocat (GitHub)"]);
  const heard = w.a.said.join("\n"), { secret, room } = readCode(code);
  for (const what of [Buffer.from(secret).toString("base64url"), room, number]) assert.ok(!heard.includes(what));
  // The same code again, a little later: it isn't asked about a second time.
  await sleep(3100);
  await scan();
  await until(async () => (await p.do("toasts")).some(([title]) => title === "Already paired"), "it to say so");
  assert.equal(await p.do("pairing"), null);
});

test("somebody else was quicker, the account is full, or the code is another app's: the iPhone says why, and what to do", { skip }, async (t) => {
  const w = await Town.start(t), d = await w.computer("studio"), code = await d.cloudCode(), p = await w.iPhone(), them = w.a.s.webApp(), scan = (code) => p.do("scan", { code, relay: w.rig.url, name: "iPhone" });
  const IN_NONE = "That computer is in no slash-rc account yet. Open the link that it shows below the code, and sign in there. Then scan the code once more.";
  const THEIRS = w.rig.relay.config.origin = "https://app.example.org";
  await scan(code.replace(ORIGIN, THEIRS));
  assert.deepEqual([await failed(p), w.a.heard.includes("POST /v1/claims")], [{ failed: IN_NONE, again: true }, false], "its account is at another service");
  w.rig.relay.config.origin = ORIGIN;
  for (let i = 0; i < 20; i++) w.a.rows("INSERT INTO computers (key, person, since, last) SELECT ?, id, 1, 1 FROM people WHERE name = 'octocat'", `key ${i}`);
  await scan(code);
  await p.do("add it");
  assert.deepEqual(await failed(p), { failed: "Your account has as many computers as it takes. Remove one on your account's page, and this one comes in by itself.", again: true });
  w.a.rows("DELETE FROM computers");
  await d.call("POST", "/local/cloud/leave");
  const second = await d.cloudCode();
  await them.signIn({ id: 7, login: "hubber" });
  await them.account.addComputer(readCode(second));
  await scan(second);
  await p.do("add it");
  assert.deepEqual(await failed(p), { failed: "Somebody else is adding this computer to their account. Type /slash-rc cloud leave on it, then /slash-rc cloud for a new code.", again: false });
});

// ---------------------------------------------------------------- at home

test("an iPhone that is paired at home and uses that away from home, too: at home it asks there, and over a VPN through Cloud", { skip }, async (t) => {
  const a = await Accounts.start(t), w = await World.start(t, { away: true, open: false, accounts: a, rig: WANTS_PASS, config: computer("studio") }), { p, d } = w, town = Object.assign(new Town(), { a, net: { ...w.net, WebSocket, origin: ORIGIN }, ends: [] });
  t.after(async () => { for (const end of town.ends) await end(); });
  await Promise.all([p.do("use away"), signsIn(p, a, 0)]);
  const far = await until(async () => (await p.computers()).find((c) => c.from === p.on && c.state === "live"), "the way through Cloud", 15e3);
  assert.deepEqual(await p.do("who lets in"), { yes: [], no: ["studio"], away: [] }, "a tap makes it nobody's own");
  const { number } = await p.do("request", { on: far.on, method: "POST", path: "/api/own", body: {} });
  assert.equal((await d.call("POST", "/local/confirm", { code: number }, { timeoutMs: 15e3 })).ok, true);
  const first = await town.webPhone("Pixel"), done = { phone: "Pixel", on: ["studio"], notOn: [], away: [], refused: [] };
  assert.deepEqual(await p.do("let in another", { number: first.number }), done);
  // By its address it isn't at home any more, and is connected both ways.
  await d.kill();
  d.config = { ...d.config, pairFrom: ["192.0.2.0/24"], allowFrom: ["127.0.0.1/32"] };
  await d.up();
  for (const on of [p.on, far.on]) { await p.do("retry", { on }); await p.live(on); }
  const second = await town.webPhone("Tab");
  assert.deepEqual(await p.do("let in another", { number: second.number }), { ...done, phone: "Tab" });
  assert.deepEqual([await first.ends, await second.ends], ["in", "in"]);
});
