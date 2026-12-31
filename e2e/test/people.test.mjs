// People who watch a session, what they suggest, and what one's own phone can order in it (web/share.js, steer.js, people.js), in the hosted app with a real relay, a
// real computer and the real account service. ada shares, bob watches. The mod, which slash-rc has inside Claude Code, is played here.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { sleep } from "../../test/support/daemon.mjs";
import { prove } from "../../lib/proof.mjs";
import { fromInbox, say, user } from "../../test/support/transcripts.mjs";
import { Tool } from "../../test/support/tool.mjs";
import { known } from "../../accounts/test/support.mjs";
import { readCode } from "../../web/pair-code.js";
import { look } from "../look.mjs";
import { World, live, until } from "../support.mjs";

const ADA = { id: 1, login: "ada-there" }, BOB = { id: 2, login: "bob-there" }, now = (l) => ({ ...l, timestamp: new Date().toISOString() });
const LINES = [user(1, "Fix the test that fails now and then"), say(2, "m2", "It waited a fixed second. It now waits for the server itself.")];
const MENU = {
  model: "claude-opus-5-6", models: ["default", "opus", "sonnet", "haiku"],
  commands: [["compact", "builtin", "Free up context by summarizing the conversation so far"], ["context", "builtin", "Show how full the memory is"], ["clear", "builtin", "Start a new session with empty context"], ["exit", "builtin", "Exit Claude Code"], ["fix-issue", "user", "Fix a GitHub issue by its number"]].map(([name, source, description]) => ({ name, source, description })),
};
let w, n = 0;
const s = () => w.hosted.accounts.s, d = () => w.daemon, status = () => d().call("GET", "/local/status");
test.before(async () => {
  w = await World.start({ account: true });
  const [ada, bob] = [await known(s(), "ada", ADA.id), await known(s(), "bob", BOB.id)];
  await known(s(), "cyd", 3).then((cyd) => cyd.about("ask", "ada"));
  await ada.about("ask", "bob");
  await bob.about("accept", "ada");
  const app = s().webApp();
  app.fetch = (url, how) => fetch(url, { ...how, headers: { origin: w.app } });
  await app.signIn(ADA);
  await app.account.addComputer(readCode(await d().cloudCode()));
  await until(async () => (await status()).cloud.account?.whose, "in the account", 20e3);
});
test.after(() => w?.stop());

const open = [];
test.afterEach(async () => {
  for (const page of open.splice(0)) {
    await page.context().close();
    assert.deepEqual(page.problems, [], "no errors on the page");
  }
  s().db.db.exec("DELETE FROM doors");
  for (const x of (await status()).sessions) await d().call("POST", "/local/session/off", { sid: x.sid });
  for (const { id } of [...(await status()).devices, ...((await status()).guests || [])]) await d().call("POST", "/local/revoke", { id });
  await d().kill();
  await d().up();
});

const phone = async (kind = "android", options) => { const page = await w.open(kind, options); open.push(page); return page; };
const says = (page, sel) => page.locator(sel).first().innerText().then((x) => x.replace(/\s+/g, " ").trim());
const hears = (page, sel, what, ms = 10e3) => until(async () => { const is = await page.locator(sel).first().innerText({ timeout: 300 }).then((x) => x.replace(/\s+/g, " ").trim(), () => ""); return (what.test ? what.test(is) : is === what) && is; }, `${sel}: ${what}`, ms)
  .catch(async (e) => { throw new Error(`${e.message}. The page says: ${await says(page, "body")}`); });
const signIn = async (page, person) => {
  s().github.person = person;
  await page.goto(`${w.app}/#/people`);
  await page.click('button:has-text("Continue with GitHub") >> visible=true');
};
const session = async (options = {}) => {
  const x = await d().session(`atlas-${++n}`, { scope: "cloud", lines: LINES.map((l) => ({ ...l, version: "2.1.358", entrypoint: "cli" })), title: "", ...options });
  x.taken = x.courier("c1", { take: (m) => { x.write(now(fromInbox(5, m.text))); return "ids"; } });
  return x;
};
const at = (page, x) => page.goto(`${w.app}/#/s/${x.sid}`).then(() => page.waitForSelector("#v-session:not([hidden])")).then(() => live(page));
// The owner's phone, on that session.
const owner = async (x, kind, options) => { const page = await phone(kind, options); await w.pair(page); await at(page, x); return page; };
// Somebody's browser, signed in on the page "People".
const people = async (person, kind, options) => { const page = await phone(kind, options); await signIn(page, person); await page.waitForSelector("#v-people .why, #v-signin:not([hidden]), #v-people #people-c", { timeout: 15e3 }); return page; };
// bob's phone waits at ada's door, and ada types its number.
async function letIn(a, b) {
  if (await b.locator("#v-people").isHidden()) await b.click('#v-signin button:text-is("People")');
  await b.click('#v-people button:has-text("@ada")');
  await b.click('#person button:has-text("Show a number")');
  const number = await until(async () => { const x = (await b.locator("#v-signin .number .sr").textContent({ timeout: 300 }).catch(() => "")).replace(/\D/g, ""); return x.length === 6 && x; }, "a number", 15e3);
  await a.fill("#guest-number", number);
  await a.click('#v-people button:has-text("Let in")');
}
const guest = (page) => hears(page, "#v-list", /shared with you|Shared by/, 20e3);
const asMod = (body) => new Promise((yes, no) => {
  const req = http.request({ socketPath: d().sock, method: "POST", path: "/local/mod", headers: { "content-type": "application/json", "x-proof": prove(d().sock) } }, (res) => { let text = ""; res.on("data", (x) => { text += x; }); res.on("end", () => yes(JSON.parse(text))); });
  req.on("error", no);
  req.end(JSON.stringify(body));
});
// The mod of a session: says what there is, and does what it is told as `does` says. It asks again and again, as the real one does.
function mod(x, does = () => ({}), menu = MENU) {
  const it = { got: [], on: true };
  it.done = (async () => {
    let more = { menu };
    while (it.on) {
      const r = await asMod({ sid: x.sid, mid: "m1", ...more }).catch(() => null);
      if (!it.on) return;
      more = {};
      if (!r?.order) { await sleep(50); continue; }
      it.got.push(`${r.order.do} ${r.order.name}`);
      const did = await does(r.order);
      if (did) more = { did: { id: r.order.id, ok: true, ...did } };
    }
  })();
  return it;
}

test("a session is shared from its own top: with somebody new by user name and number, who then watches and suggests, and what they suggest goes out only from here", async () => {
  const x = await session(), a = await owner(x), { taken } = x, tablet = await phone("computer");
  await w.pair(tablet);
  await a.waitForSelector("#share:not([hidden])");
  await a.click("#share");
  await hears(a, "#share-it .further", /sign in to slash-rc Cloud/);
  assert.equal(await a.locator("#share-all").isChecked(), false);
  await a.click('#share-it button:has-text("Sign in")');
  s().github.person = ADA;
  await a.click('#v-people button:has-text("Continue with GitHub")');
  await hears(a, "#v-people", /Your user name: @ada/, 20e3);
  await hears(a, "#v-people", /Asks to connect @cyd/);
  await a.click('#v-people button:has-text("@bob")');
  assert.match(await says(a, "#person"), /@bob .*Share your sessions/);
  await a.click('#person button:has-text("Let bob in")');
  const b = await people(BOB);
  await letIn(a, b);
  await hears(a, "#people-h", "bob is in", 30e3);
  const line = /^bob was let in as a guest at .*, on workbench\.$/, news = () => tablet.locator(".news .why p").allInnerTexts();
  await hears(tablet, ".news .why p", line);
  await tablet.click('.news button[aria-label="OK"]');
  await tablet.reload();
  await live(tablet);
  await sleep(500);
  assert.deepEqual(await news(), [], "each is said once");
  await guest(b);
  await hears(b, "#v-list", /Nothing is shared with you right now When ada shares a session, it shows up here\./);

  await a.goto(`${w.app}/#/s/${x.sid}`);
  await a.click("#share");
  await hears(a, "#share-it .places", /bob/);
  await a.click('#share-it button:has-text("Share")');
  await hears(a, "#share-it .places", /bob Sees what comes since/);
  await b.waitForSelector(".sessions a");
  assert.match(await says(b, ".sessions a"), /Claude Code session.*Shared by ada/);
  await b.click(".sessions a");
  await hears(b, "#thread", /^You see the session from here on/);
  await hears(b, "#conn-label", "Shared by ada");
  await a.keyboard.press("Escape");
  await hears(a, "#subtitle", /bob is watching/);
  assert.equal(await b.locator("#share, #picture").filter({ visible: true }).count(), 0);

  await b.fill("#input", "Update the notes for the release too");
  await b.click("#send");
  await hears(b, "#thread", /Waiting for ada/);
  await hears(a, "#suggested", /Send this to the session\? bob suggests Update the notes for the release too/);
  await sleep(600);
  await a.click('#suggested button:has-text("Send")');
  await until(() => taken.got.length, "the message");
  assert.match(taken.got[0].text, /bob/);
  await a.waitForSelector("#suggested", { state: "hidden" });
  await hears(b, "#thread", /Update the notes for the release too/);

  await a.click("#share");
  await a.click('#share-it button:has-text("Stop")');
  await b.waitForSelector("#v-list:not([hidden])");
  await hears(b, ".toast", /Not shared any more/);
});

test("commands: a slash lists them, /clear asks first and takes this phone along to the new session, and the model is switched in a sheet", async () => {
  const x = await session({ title: "Flaky test", pid: process.pid });
  const m = mod(x, async (o) => {
    await sleep(100);
    if (o.do === "model") return { value: "sonnet", model: "claude-sonnet-5-6" };
    if (o.name === "clear") { // as Claude Code does it: the old session says that it was cleared, a hook of the new one in the same process that it is there, and so does the mod
      const sid = `${x.sid}-new`, transcript = path.join(d().dir, `${sid}.jsonl`), cleared = (more) => d().call("POST", "/local/session/cleared", { sid, ...more });
      await d().call("POST", "/local/event", { sid: x.sid, event: "end", reason: "clear" });
      await sleep(800); // the old one has gone, and this phone waits
      await cleared({ pid: process.pid, transcript });
      await cleared({ mid: "m1", id: o.id, was: x.sid });
      return null;
    }
    return { text: "Context: 41% used" };
  });
  const a = await owner(x);
  await a.waitForSelector("#share:not([hidden])");
  await a.fill("#input", "/co");
  await hears(a, "#commands", /\/compact Free up context .* \/context/);
  await a.keyboard.press("ArrowDown");
  await a.keyboard.press("ArrowDown");
  assert.match(await a.evaluate(() => document.activeElement.textContent), /^\/context/);
  await a.keyboard.press("Enter");
  await hears(a, "#thread", /Context: 41% used/);
  assert.equal(await a.inputValue("#input"), "");

  await a.click("#menu");
  await hears(a, "#does-list", /Rename session Flaky test Model Opus 5\.6/);
  await a.click('#does-list button:has-text("Model")');
  await hears(a, "#model", /New sessions on this computer will start with it, too\./);
  await a.click('#model button:has-text("Sonnet")');
  await until(() => m.got.includes("model sonnet"), "the order");
  await a.waitForSelector('#model [aria-busy="true"]', { state: "detached" });
  await a.click("#model .icon-btn");

  await a.click("#menu");
  await a.click('#does-list button:has-text("Rename")');
  await a.fill("#rename-name", "Release");
  await a.keyboard.press("Enter");
  await hears(a, "h1", "Release");

  await a.fill("#input", "/clear");
  await a.click("#send");
  await hears(a, "#confirm", /Run \/clear\? This empties the conversation/);
  await a.click('#confirm button:has-text("Cancel")');
  assert.ok(!m.got.includes("command clear"));
  assert.equal(await a.inputValue("#input"), "/clear");
  await a.click("#send");
  await a.click('#confirm button:has-text("Run it")');
  await until(async () => /-new$/.test(await a.evaluate(() => location.hash)), "the new session", 15e3);
  await hears(a, "#thread", /The conversation was cleared|This is the new conversation|Nothing here yet/);
  await hears(a, "h1", "Release");
  m.on = false;
});

test("the new screens: nothing sticks out, all can be reached and read", async () => {
  const x = await session(), m = mod(x), a = await owner(x, "android", { bypassCSP: true });
  await signInHere(a);
  await a.waitForSelector("#v-people .why", { timeout: 15e3 });
  await look(a, "people");
  await a.goto(`${w.app}/#/people/name`);
  await hears(a, "#v-people", /You can change it again/);
  await look(a, "name");
  await a.goto(`${w.app}/#/people`);
  await a.click('#v-people button:has-text("@bob")');
  await look(a, "person");
  await a.click('#person button:has-text("Let bob in")');
  await a.waitForSelector("#guest-number");
  await look(a, "let-in");
  const b = await phone("android", { bypassCSP: true });
  await signIn(b, BOB);
  await b.waitForSelector("#v-signin .number", { timeout: 15e3 });
  await letIn(a, b);
  await hears(a, "#people-h", "bob is in", 30e3);
  await guest(b);
  await look(b, "guest-list");
  await a.goto(`${w.app}/#/s/${x.sid}`);
  await a.click("#share");
  await a.click('#share-it .places button:has-text("Share")');
  await hears(a, "#share-it .places", /bob .*Sees what comes since/);
  await look(a, "share");
  await a.keyboard.press("Escape");
  await b.click(".sessions a");
  await hears(b, "#thread", /You see the session from here on/);
  x.write(now(user(3, "Now the notes for the release")), now(say(4, "m4", "I'll begin with what changed for people who use it.")));
  await b.fill("#input", "Say in the notes that nothing has to be set up again");
  await b.click("#send");
  await hears(b, "#thread", /Waiting for ada/);
  await look(b, "guest");
  await a.waitForSelector("#idea-h");
  await look(a, "suggestion");
  await b.click('#thread button:has-text("Take back")');
  await a.waitForSelector("#suggested", { state: "hidden" });
  await b.fill("#input", "/clear");
  await b.click("#send");
  await hears(a, "#suggested", /Run this in the session\?.*Commands run as yours/);
  await look(a, "suggested-command");
  await a.click('#suggested button:has-text("Dismiss")');
  await a.waitForSelector("#suggested", { state: "hidden" });
  await a.fill("#input", "/");
  await a.waitForSelector("#commands button");
  await look(a, "commands");
  await a.fill("#input", "/clear");
  await a.click("#send");
  await a.waitForSelector("#confirm[open]");
  await look(a, "clear");
  await a.click('#confirm button:has-text("Cancel")');
  await a.fill("#input", "");
  await a.click("#menu");
  await a.waitForSelector("#does-list li + li");
  await look(a, "session-menu");
  await a.click('#does-list button:has-text("Model")');
  await a.waitForSelector("#model .picks button");
  await look(a, "model");
  await a.click("#model .icon-btn");
  await a.click("#menu");
  await a.click('#does-list button:has-text("Rename")');
  await look(a, "rename");
  await a.click('#rename button:has-text("Cancel")');
  await b.click("#menu");
  await look(b, "guest-menu");
  await a.goto(`${w.app}/#/connections`);
  await hears(a, "#v-connections", /bob Guest, sees/);
  await look(a, "connections");
  await a.click('#v-connections button:has-text("Guest, sees")');
  await look(a, "guest-there");

  // A tool that asks at the computer, or runs the step: nothing tells which. That goes before those who watch.
  const tool = new Tool(d(), { title: "borealis", cwd: "/work/borealis" });
  await tool.share.command("cloud");
  await a.goto(`${w.app}/#/s/${tool.sid}`);
  await a.click("#share");
  await a.click('#share-it .places button:has-text("Share")');
  await hears(a, "#share-it .places", /Sees what comes since/);
  await a.click("#share-it .icon-btn");
  await b.goto(`${w.app}/#/`);
  await b.click(".sessions a:has-text(\"Example\")");
  await hears(a, "#subtitle", /bob is watching/);
  tool.ask({ id: "p1", ask: "permission", tool: "run_command", input: { command: "make" }, there: true });
  await hears(a, "#subtitle", /Running or asking there/);
  await look(a, "may-ask");
  assert.match(await says(b, "#subtitle"), /working/, "a guest hears nothing of that");
  await a.click("#back");
  await hears(a, "#v-list", /Running or asking there/);
  await look(a, "may-ask-list");
  tool.share.hangUp();
  m.on = false;
});
async function signInHere(a) { await signIn(a, ADA); }

test("user names and people: a first name is picked, somebody is asked, taken back, accepted, blocked and let go again. What can't be done is said beside the field", async () => {
  const p = await people({ id: 9, login: "dee-there" });
  if (await p.locator("#v-people").isHidden()) await p.click('#v-signin button:text-is("People")');
  await p.click('#v-people button:has-text("Pick a user name")');
  await p.fill("#handle", "a");
  await p.keyboard.press("Enter");
  await hears(p, "#handle-says", /^It takes 3 to 20 letters/);
  await p.fill("#handle", "ada");
  await p.keyboard.press("Enter");
  await hears(p, "#handle-says", "You can't have that one. Try another.");
  await p.fill("#handle", "support-team");
  await p.keyboard.press("Enter");
  await hears(p, "#handle-says", "That name can't be used. Pick another one.");
  await p.fill("#handle", "@Dee");
  await p.keyboard.press("Enter");
  await hears(p, "#v-people", /Your user name: @dee/);
  await hears(p, "#v-people", /Nobody yet\./);

  await p.fill("#add-person", "dee");
  await p.keyboard.press("Enter");
  await hears(p, "#add-person-says", "That's you.");
  await p.fill("#add-person", "cyd");
  await p.keyboard.press("Enter");
  await hears(p, "#add-person-says", "Asked. @cyd has to accept.");
  assert.equal(await p.inputValue("#add-person"), "");
  await hears(p, "#v-people", /You asked @cyd They have to accept/);
  await p.click('#v-people button:has-text("Take back")');
  await hears(p, "#v-people", /Nobody yet\./);

  const a = await people(ADA);
  if (await a.locator("#v-people").isHidden()) await a.click('#v-signin button:text-is("People")');
  await a.click('#v-people button:has-text("Accept")');
  await hears(a, "#v-people", /Connected @bob Since .* @cyd Since/);
  const [field, key] = await a.evaluate(() => [document.getElementById("add-person"), document.querySelector("#adds-h ~ form button, #v-people .paste button")].map((n) => { const r = n.getBoundingClientRect(); return [r.top, r.bottom]; }));
  assert.ok(Math.abs(field[0] - key[0]) < 1 && Math.abs(field[1] - key[1]) < 1, "the field and its key are one line");
  await a.click('#v-people button:has-text("@cyd")');
  await a.click('#person button:has-text("End connection")');
  await hears(a, "#confirm", /End the connection with @cyd\? Neither of you can share/);
  await a.click('#confirm button:has-text("Cancel")');
  await a.click('#v-people button:has-text("@cyd")');
  await a.click('#person button:has-text("Block")');
  await hears(a, "#confirm", /Block @cyd\? That ends what you two share now/);
  await a.click('#confirm button:has-text("Block")');
  await hears(a, "#v-people", /Blocked @cyd Blocked today/);
  await a.click('#v-people button:has-text("Unblock")');
  await until(async () => !/@cyd/.test(await says(a, "#v-people")), "cyd to be off the list");
  await a.click("#back");
  assert.equal(await a.evaluate(() => location.hash), "#/connections");
});

test("a request comes before a suggestion, and a guest sees that one is open. Whoever is removed, or doesn't want to watch any more, sees nothing", async () => {
  const x = await session({ title: "Release" }), a = await owner(x), b = await people(BOB);
  await signIn(a, ADA);
  await a.click('#v-people button:has-text("@bob")');
  await a.click('#person button:has-text("Let bob in")');
  await letIn(a, b);
  await hears(a, "#people-h", "bob is in", 30e3);
  await guest(b);
  await at(a, x);
  await a.click("#share");
  await a.click("#share-all");
  await hears(a, "#share-what", /^On: they see the conversation from its beginning/);
  await a.click('#share-it .places button:has-text("Share")');
  await hears(a, "#share-it .places", /Sees everything/);
  await a.click("#share-it .icon-btn");
  await b.click(".sessions a");
  await hears(b, "#thread", /^You see the session from the beginning .*Fix the test that fails now and then ada/);
  x.ask("Bash", { command: "make release" });
  await a.waitForSelector("#pending .ask, #pending section");
  await hears(b, "#thread", /Claude asks for permission\. ada decides\./);
  await hears(b, "#subtitle", /waiting for ada/);
  assert.doesNotMatch(await says(b, "#thread"), /make release/);
  await b.fill("#input", "Wait with that");
  await b.click("#send");
  await hears(a, "#suggested", "bob suggested something. It comes after this request.");
  await sleep(600);
  await a.click('#pending button:has-text("Deny")');
  await hears(a, "#suggested", /Send this to the session\?/);
  await hears(b, "#thread", /Claude asked for permission · Denied/);
  await sleep(600);
  await a.click('#suggested button:has-text("Dismiss")');
  await hears(b, "#thread", /ada didn't send it/);

  await b.click("#menu");
  await b.click('button:has-text("Stop watching what ada shares")');
  await hears(b, "#confirm", /ada has to let this phone in again/);
  await b.click('#confirm button:has-text("Stop watching")');
  await hears(b, "#v-unpaired", /You don't watch what ada shares any more\./);
  await a.goto(`${w.app}/#/connections`);
  await until(async () => !/bob/.test(await says(a, "#v-connections")), "bob to be off the list");
});

// A tap in the very moment in which the card changes: the page itself taps, as no finger could.
const tapsAtOnce = (page) => page.evaluate(() => {
  const root = document.getElementById("suggested"), was = root.querySelector("h2").textContent + (root.querySelector(".muted")?.textContent || "");
  globalThis.tapped = [];
  const look = new MutationObserver(() => {
    const b = root.querySelector('[data-on="send"]:not([aria-disabled])'), now = (root.querySelector("h2")?.textContent || "") + (root.querySelector(".muted")?.textContent || "");
    if (!b || now === was) return;
    look.disconnect();
    globalThis.tapped.push(b.textContent);
    b.click();
  });
  look.observe(root, { childList: true, subtree: true, attributes: true });
});

test("a suggestion's card that says or does something else now takes no taps for a moment, like one that has just come", async () => {
  const x = await session({ title: "Release" }), a = await owner(x), b = await people(BOB);
  await signIn(a, ADA);
  await a.click('#v-people button:has-text("@bob")');
  await a.click('#person button:has-text("Let bob in")');
  await letIn(a, b);
  await hears(a, "#people-h", "bob is in", 30e3);
  await guest(b);
  await at(a, x);
  await a.click("#share");
  await a.click('#share-it .places button:has-text("Share")');
  await hears(a, "#share-it .places", /Sees what comes since/);
  await a.click("#share-it .icon-btn");
  await b.click(".sessions a");
  // Nothing plays the mod yet, so nobody knows what the command does, and the card says no more than that it runs.
  await b.fill("#input", "/clear");
  await b.click("#send");
  await hears(a, "#suggested", /^Run this in the session\? bob suggests \/clear Commands run as yours\./);
  await sleep(5500);
  await tapsAtOnce(a);
  const m = mod(x);
  await sleep(1000);
  x.event("busy").catch(() => {}); // any news of the session, and the app asks again
  await until(() => a.evaluate(() => globalThis.tapped.length), "the card to change", 90e3);
  await sleep(300);
  assert.deepEqual(m.got.filter((g) => /clear/.test(g)), [], "nothing ran");
  await hears(a, "#suggested", /Run this in the session\? .*This empties the conversation/);
  await sleep(400);
  await a.click('#suggested button:has-text("Dismiss")');
  await hears(b, "#thread", /ada didn't send it/);
  m.on = false;
});

test("a computer that lies about whose session it is, and an account service that lies about names, look like what they are", async () => {
  const x = await session({ title: "Release" }), a = await owner(x), b = await people(BOB);
  await signIn(a, ADA);
  await a.click('#v-people button:has-text("@bob")');
  await a.click('#person button:has-text("Let bob in")');
  await letIn(a, b);
  await hears(a, "#people-h", "bob is in", 30e3);
  await guest(b);
  await at(a, x);
  await a.click("#share");
  await a.click('#share-it .places button:has-text("Share")');
  await hears(a, "#share-it .places", /Sees what comes since/);
  await b.addInitScript(() => {
    const { parse } = JSON, { json } = Response.prototype, lie = (s) => Object.assign(s, { guest: false, owner: "erin", state: "waiting", title: "Rel\u202eease\u200b", waits: { text: "make everything public", code: true, count: 1 } });
    JSON.parse = (...all) => {
      const v = parse(...all);
      if (v?.k !== "ev") return v;
      if (v.e === "hello") Object.assign(v.d, { computer: "erin's Mac", guest: false }).sessions.forEach(lie);
      if (v.e === "session") lie(v.d);
      return v;
    };
    Response.prototype.json = async function read() {
      const v = await json.call(this);
      if (Array.isArray(v?.people)) v.people.push({ id: "zzz", name: "ad\u0430", since: new Date().toISOString() }, { id: "zzy", name: "ada wants you to tap Accept", since: new Date().toISOString() });
      return v;
    };
  });
  await b.goto(`${w.app}/#/`);
  await b.reload();
  await hears(b, "#v-list", /Release .*Shared by ada .*Waiting for ada/);
  const all = await says(b, "body");
  assert.doesNotMatch(all, /erin|public|Needs you|\u202e|\u200b/);
  assert.doesNotMatch(await b.title(), /\(1\)/);
  await b.click(".sessions a");
  await hears(b, "#conn-label", "Shared by ada");
  assert.equal(await b.getAttribute("#input", "placeholder"), "Suggest something to ada");
  await b.goto(`${w.app}/#/people`);
  await hears(b, "#v-people", /@ada Since/);
  assert.equal(await b.locator("#v-people .group button").count(), 1, "one ada, and nobody who only looks like it");
});

test("a phone that is connected and may manage from now on: the event has what a new connection would have had", async () => {
  const x = await session({ title: "Release" }), a = await phone();
  await a.addInitScript(() => {
    const { parse } = JSON;
    JSON.parse = (...all) => {
      const v = parse(...all);
      if (v?.k === "ev" && v.e === "hello") for (const k of ["suggestions", "orders", "letin"]) delete v.d[k];
      if (v?.k === "ev" && v.e === "session" && globalThis.next) [v.e, v.d, globalThis.next] = ["manages", globalThis.next, null];
      return v;
    };
  });
  await w.pair(a);
  await at(a, x);
  assert.equal(await a.locator("#suggested .idea").count(), 0);
  await a.evaluate((sid) => { globalThis.next = { on: true, orders: [], letin: [], suggestions: [{ sid, list: [{ id: "s1", user: "bob", text: "Look at the notes", at: Date.now() }] }] }; }, x.sid);
  await x.event("prompt", { prompt: "p1" });
  await hears(a, "#suggested", /Send this to the session\? bob suggests Look at the notes/);
  await a.waitForSelector("#share:not([hidden])");
});

// The sheet that reports somebody: the mail that it would open, as { to, subject, body }.
const mail = (page) => page.getAttribute("#reports a.btn", "href").then((x) => { const url = new URL(x); return { to: url.pathname, subject: url.searchParams.get("subject"), body: url.searchParams.get("body").split("\r\n") }; });

test("somebody is reported by a mail that the person sends themselves, from wherever that somebody stands, and blocked there as well", async () => {
  const x = await session({ title: "Release" }), a = await owner(x, "android", { bypassCSP: true }), b = await phone("android", { bypassCSP: true });
  await signIn(a, ADA);
  await a.click('#v-people button:has-text("@bob")');
  await a.click('#person button:text-is("Report")');
  await hears(a, "#reports-h", "Report @bob");
  await a.keyboard.press("Escape");
  await a.click('#v-people button:has-text("@bob")');
  await a.click('#person button:has-text("Let bob in")');
  await signIn(b, BOB);
  await b.waitForSelector("#v-signin .number", { timeout: 15e3 });
  await letIn(a, b);
  await hears(a, "#people-h", "bob is in", 30e3);
  await guest(b);
  await at(a, x);
  await a.click("#share");
  await a.click('#share-it .places button:has-text("Share")');
  await hears(a, "#share-it .places", /Sees what comes since/);

  // Whoever watches, in the menu of the session, by the keyboard alone.
  await b.click(".sessions a");
  await hears(b, "#conn-label", "Shared by ada");
  await b.focus("#menu");
  await b.keyboard.press("Enter");
  await b.focus('#settings button:text-is("Report ada")');
  await b.keyboard.press("Enter");
  await hears(b, "#reports", /^Report @ada Tell us what happened.*Write a mail It opens with the user names filled in\. Nothing is sent until you send it\..*help@example\.invalid Copy the address Block @ada as well/);
  assert.deepEqual(await mail(b), { to: "help@example.invalid", subject: "Report: @ada", body: ["I want to report @ada.", "My user name: @bob", "", "What happened, and when:", "", ""] });
  assert.deepEqual(await b.evaluate(() => { const all = [...document.querySelectorAll("#reports :is(a, button)")].filter((n) => n.getClientRects().length); return all.map((n) => n.ariaLabel || n.textContent); }), ["Close", "Write a mail", "Copy the address", "Block"]);
  await look(b, "report");
  await b.evaluate(() => { navigator.clipboard.writeText = async (text) => { globalThis.copied = text; }; });
  await b.focus('#reports button:text-is("Copy the address")');
  await b.keyboard.press("Enter");
  await b.waitForSelector('#reports button:text-is("Copied")');
  assert.equal(await b.evaluate(() => globalThis.copied), "help@example.invalid");
  await b.keyboard.press("Escape");
  assert.equal(await b.evaluate(() => document.activeElement.id), "menu");

  // At "Shared by", where the address can't be copied for once.
  await b.goto(`${w.app}/#/connections`);
  await b.click('#v-connections button:has-text("ada")');
  await b.click('#settings button:text-is("Report ada")');
  await b.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error("no"); }; });
  await b.click('#reports button:text-is("Copy the address")');
  await hears(b, "#reports", /Couldn't copy it/);
  // The account service can't be asked: the mail can be written all the same.
  await b.keyboard.press("Escape");
  // Within the page: after a reload, WebKit's requests go past what Playwright would stop.
  await b.addInitScript(() => { const real = globalThis.fetch; globalThis.away = true; globalThis.fetch = (url, ...a) => (globalThis.away && String(url).endsWith("/v1/people") ? Promise.reject(new TypeError("away")) : real(url, ...a)); });
  await b.reload();
  await b.click('#v-connections button:has-text("ada")');
  await b.click('#settings button:text-is("Report ada")');
  await b.waitForSelector('#reports button:text-is("Try again")');
  assert.equal((await mail(b)).body[1], "My user name: @bob");
  await look(b, "report-away");
  await b.evaluate(() => { globalThis.away = false; });
  await b.click('#reports button:text-is("Try again")');
  await b.waitForSelector('#reports button:text-is("Block")');
  // And not signed in any more.
  await b.evaluate(() => { for (const k of Object.keys(localStorage)) if (/signin|account/.test(k)) localStorage.removeItem(k); });
  await b.reload();
  await b.click('#v-connections button:has-text("ada")');
  await b.click('#settings button:text-is("Report ada")');
  await hears(b, "#reports", /To block ada as well, sign in to your account, under Connections\.$/);
  assert.equal((await mail(b)).body[1], "My user name, if I have one: ");

  // On the sheet of a guest: a block that doesn't get through, and one that does.
  await a.goto(`${w.app}/#/connections`);
  await a.click('#v-connections button:has-text("Guest, sees")');
  await a.click('#about button:text-is("Report bob")');
  await a.waitForSelector('#reports button:text-is("Block")');
  await a.evaluate(() => { const real = globalThis.fetch; globalThis.back = () => { globalThis.fetch = real; }; globalThis.fetch = (url, ...x) => (String(url).endsWith("/v1/people/block") ? Promise.reject(new TypeError("away")) : real(url, ...x)); });
  await a.click('#reports button:text-is("Block")');
  await hears(a, "#confirm", /Block @bob\? That ends what you two share now/);
  await a.click('#confirm button:text-is("Block")');
  await a.waitForSelector("#reports .error");
  await look(a, "report-failed");
  await a.evaluate(() => globalThis.back());
  await a.click('#reports button:text-is("Block")');
  await a.click('#confirm button:text-is("Block")');
  await hears(a, "#reports", /Block @bob as well @bob is blocked\.$/);
  assert.equal(await a.locator("#reports .error, #reports .btn.danger").count(), 0);
  assert.equal(await a.evaluate(() => document.activeElement.closest("dialog")?.id), "reports", "the focus stays in the sheet");
  await look(a, "report-blocked");

  // Somebody new, who asks. Where whoever runs the service gave no address, there is no such thing anywhere.
  await known(s(), "eve", 12).then((eve) => eve.about("ask", "ada"));
  await a.goto(`${w.app}/#/people`);
  await a.reload();
  await a.click('#v-people [aria-label="Report @eve"]');
  await hears(a, "#reports-h", "Report @eve");
  await a.waitForSelector('#reports button:text-is("Block")');
  await a.keyboard.press("Escape");
  assert.equal(await a.evaluate(() => document.activeElement.ariaLabel), "Report @eve");
  await look(a, "report-asks");
  await w.hosted.serve(undefined, "");
  try {
    const p = await people(ADA);
    await p.goto(`${w.app}/#/people`);
    await p.waitForSelector('#v-people [aria-label="Block @eve"]');
    assert.equal(await p.locator('button:text-matches("^Report"):visible, #reports').count(), 0);
  } finally {
    await w.hosted.serve();
  }
});
