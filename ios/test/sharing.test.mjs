// Sharing a session on a simulated iPhone: the demo, which has somebody who watches and a session of somebody else's, and then the real thing, with ada's iPhone in
// the simulator and bob's played by the program that the other tests use. With a real computer, relay and account service, all on this Mac. It needs what
// signin.test.mjs needs, and forgets the same:   SLASH_RC_SIMULATOR=<its id> node --test ios/test/sharing.test.mjs     PICTURES, LETTERS, STEP: as there.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { Daemon, sleep, until } from "../../test/support/daemon.mjs";
import { GITHUB, computer, signsIn } from "./accounts.mjs";
import { BOB, Neighbours, now } from "./neighbours.mjs";
import { Phone } from "./phone.mjs";
import { build } from "./program.mjs";
import { readCode } from "../../web/pair-code.js";
import { pictures, scene, skip as noPhone } from "./scene.mjs";
import { Tool } from "../../test/support/tool.mjs";
import { say, user } from "../../test/support/transcripts.mjs";

const skip = noPhone || build() || false, SHARE = "Share this session", MENU = "Session menu";

test("sharing on the iPhone", { skip }, async (t) => {
  const { h, a, d, rig, origin, tls, cloud, step, to, shots, answers, pairs } = await scene(t);
  const text = (words, ms = 15e3) => h.sees(words, ms, "text"), closed = () => h.gone("Close"), close = async () => { await h.tap("Close"); await closed(); await sleep(500); };
  const press = async (name) => { await to(name); await h.press(name); }; // where the button is, and not in the middle of the line
  const settled = () => sleep(800); // a card takes no tap in its first half second

  await step("the demo has somebody who watches, and a suggestion that goes out as theirs", async () => {
    await press("Try it without a computer");
    await h.sees(/^Fix the test that fails sometimes/, 15e3);
    await shots("01-list");
    // With the largest letters the card is longer than its place. It opens where it says who suggests what.
    h.set("content_size", "accessibility-extra-extra-extra-large");
    const row = "Fix the test that fails sometimes";
    for (let i = 0; i < 12 && !(await h.screen()).some((e) => e.kind === "text" && e.name === row); i++) await h.do("swipe", { from: [0.5, 0.75], to: [0.5, 0.45], slow: true }); // the list makes a row once it is near
    await h.do("point", { at: await to(row, "text").then(({ x, y }) => [x, y]) });
    for (const words of ["Send this to the session?", "anna suggests"]) {
      const { at, in: shown } = await text(words);
      assert.ok(at[1] >= shown[0] && at[1] + at[3] <= shown[1], `${words} is in sight: ${at} in ${shown}`);
    }
    if (pictures) h.shot(path.join(pictures, "02-suggestion-opens-largest-light.png"));
    await h.tap("Back to sessions");
    h.set("content_size", "large");
    await sleep(1000);
    await h.tap("Fix the test that fails sometimes", { part: true });
    await h.sees(/Connected · anna is watching/);
    await text("Send this to the session?");
    await shots("02-suggestion", "Send", "button");
    await h.tap("From me");
    await text("It goes as if you had typed it.");
    await h.tap("From anna");
    await settled();
    await h.tap("Send");
    await h.sees(/anna, sent on by you/);
    await shots("03-sent-on");
  });

  await step("the demo: sharing it, stop that, and give it a name", async () => {
    await h.tap(SHARE);
    await text("Include everything so far");
    await h.sees("Stop sharing with anna", 5e3, "button");
    await shots("04-share");
    await press("Stop sharing with anna");
    await press("Share with anna");
    await h.sees("Stop sharing with anna", 5e3, "button");
    await press("Give it a name");
    await h.sees("Name", 5e3, "line");
    await shots("05-rename");
    await h.do("clear", { name: "Name", part: true, kind: "line" });
    await h.write("For Friday", { name: "Name" });
    await h.tap("Save");
    await closed();
    await h.sees(/^For Friday/);
  });

  await step("the demo: one opens the menu: another model, a command by /, and one that asks first", async () => {
    await h.tap(MENU);
    await text(/^Opus 5/);
    await shots("06-menu");
    await h.tap("Model", { part: true });
    await text("New sessions on this computer will start with it, too.");
    await shots("07-model");
    await h.tap("Sonnet", { part: true });
    await text("Sonnet 5 is in use now.");
    await close();
    await h.write("/", { name: "Message" });
    await h.sees(/^\/compact/);
    await shots("08-commands");
    await h.tap("/context", { part: true });
    await h.sees(/of the memory is in use/, 20e3);
    await shots("09-ran");
    await h.write("/", { name: "Message" });
    await h.tap("/clear", { part: true });
    await h.sees("Run /clear?");
    await shots("10-clear");
    await h.tap("Run it");
    await h.sees(/^This is the new conversation/, 20e3);
    await h.tap("Back to sessions");
  });

  await step("the demo: one watches a session of somebody else's in it, and suggests something", async () => {
    await to("Plan the summer trip", "button").catch(() => {});
    await h.tap("Plan the summer trip", { part: true });
    await h.sees(/^Shared by ben · live|Shared by ben · live/);
    await text("You see the session from here on");
    await shots("11-watching");
    await h.write("Is there a train as well?", { name: "Suggest something to ben" });
    await h.tap("Suggest");
    await h.sees(/Waiting for ben/);
    await shots("12-suggested");
    await h.sees(/you, sent on by ben/, 20e3); // in place of the card
    await h.tap(MENU);
    await text("From the beginning").catch(() => {});
    await shots("13-guest-menu", "Report ben");
    await press("Report ben");
    await h.sees("Report @ben");
    await text("ben is made up. This only shows how it works.");
    assert.ok(!(await h.screen()).some((e) => e.name === "Block"), "there is nobody to block");
    await shots("14-report-demo");
    await close();
    await h.tap("Back to sessions");
    await h.tap("Leave the demo");
  });

  // Nobody taps on the page that stands in for GitHub's when bob signs in.
  const visit = a.s.github.visit.bind(a.s.github);
  const fetched = a.s.github.fetch;
  a.s.github.fetch = (address, more) => fetched(String(address).replace(a.github, GITHUB), more);
  let plain = ""; // the way back, while bob signs in
  a.s.github.visit = (address, more) => { const back = visit(address.replace(a.github, GITHUB), more); return plain ? back.replace(a.url, plain) : back; };
  // Bob has an iPhone of their own there. The program doesn't take our certificate, so it reaches the account service without one.
  const open = a.url.replace("https", "http");
  const bob = new Phone("iPhone app");
  t.after(() => bob.do("stop waiting"));
  let s = null, den = null;

  let paired = null;
  const once = () => (paired ??= pairs());

  await step("a tool that may be asking at the computer: the list and the top say so, and nothing is to be pressed", async () => {
    await once();
    const tool = new Tool(d, { title: "Sort the photos" });
    await tool.share.command("");
    tool.ask({ id: "p1", ask: "permission", tool: "bash", input: { command: "ls photos" }, there: true });
    await h.sees(/^Sort the photos.*Running or asking there/);
    await shots("40-may-ask-list");
    await h.tap("Sort the photos", { part: true });
    await h.sees(/Connected · Running or asking there/);
    assert.ok(!(await h.screen()).some((e) => ["Allow", "Deny"].includes(e.name)), "nothing to press");
    await shots("41-may-ask");
    tool.share.settled("p1", "allowed-computer");
    await h.gone(/Running or asking there/);
    await h.tap("Back to sessions");
    // A notice while a sheet is open leaves its title and its close button free.
    await h.tap("Fix the retries", { part: true });
    await h.tap(MENU);
    const shut = await h.sees("Close", 5e3, "button");
    tool.ask({ id: "p2", ask: "permission", tool: "bash", input: { command: "rm old.jpg" } });
    const said = await h.sees(/Example wants permission/, 8e3);
    if (pictures) h.shot(path.join(pictures, "42-notice-light.png"));
    assert.ok(said.at[1] >= shut.at[1] + shut.at[3], "below the header");
    tool.share.settled("p2", "computer");
    await close();
    await h.tap("Back to sessions");
  });

  await step("first, ada: the computer goes into the account, and a user name is picked", async () => {
    await once();
    if ((await h.screen()).some((e) => e.name === "Back to sessions")) await h.tap("Back to sessions");
    s = await Neighbours.prototype.work.call({}, "work", d);
    const courier = s.courier();
    t.after(() => { courier.running = false; });
    await h.computer("studio");
    await press("Use it away from home");
    await answers("Tell them");
    await until(async () => (await d.call("GET", "/local/status")).cloud.state === "on", "the computer to be in the account", 30e3);
    await close();
    await h.tap("Connections");
    await to("Pick a user name");
    await shots("20-no-name", "Pick a user name");
    await press("Pick a user name");
    await h.write("ada", { name: "User name" });
    await shots("21-name");
    // With the largest letters the buttons lie behind the keyboard, and a swipe above it brings them up.
    h.set("content_size", "accessibility-extra-extra-extra-large");
    await sleep(1500);
    for (let i = 0; i < 4; i++) { await h.do("swipe", { from: [0.5, 0.6], to: [0.5, 0.25], slow: true }); await sleep(500); }
    const all = await h.screen(), [no, take] = ["Cancel", "Take this name"].map((name) => all.find((e) => e.kind === "button" && e.name === name).at), keys = all.find((e) => e.kind === "keyboard")?.at;
    for (const mode of pictures ? ["dark", "light"] : []) { h.set("appearance", mode); await sleep(2000); h.shot(path.join(pictures, `21-name-buttons-largest-${mode}.png`)); }
    assert.ok(take[1] >= no[1] + no[3] && (!keys || take[1] + take[3] <= keys[1]), `one below the other and above the keyboard: ${no}, ${take}, ${keys}`);
    h.set("content_size", "large");
    await sleep(1500);
    await h.tap("Take this name");
    await closed();
    await text("@ada");
    // Only a phone that manages the computer can share what is there.
    await press("Manage studio from this phone");
    const number = (await until(async () => (await h.screen()).map((e) => /confirm (\d{6})/.exec(e.name)?.[1]).find(Boolean), "the number to type", 15e3));
    await d.call("POST", "/local/confirm", { code: number }, { timeoutMs: 25e3 });
    await h.gone("Manage studio from this phone", 20e3);
  });

  await step("first, bob: asked by their user name, they say yes", async () => {
    await bob.do("service", { at: open, app: origin, relay: rig.url, name: "iPhone app" });
    [a.jar, plain] = [{}, open];
    await Promise.all([bob.do("sign in"), signsIn(bob, a, 0, { as: BOB.login, id: BOB.id })]);
    plain = "";
    assert.equal(await bob.do("pick a name", { name: "bob" }), true);
    await press("Add someone by user name");
    await h.write("bob", { name: "Their user name" });
    await h.tap("Ask to connect");
    await text("Asked. @bob has to accept.");
    await shots("22-asked");
    await close();
    await bob.do("people", { look: true });
    assert.equal(await bob.do("about them", { what: "accept", who: "@ada" }), true);
    await h.tap("Sessions");
    await h.tap("Connections");
    await to("Add someone by user name");
    await shots("23-people", "Add someone by user name");
  });

  await step("first bob is let in by a number, and a session is shared with them", async () => {
    await h.tap("Sessions");
    await h.tap("Fix the retries", { part: true });
    // Two sessions have that title: the one that takes orders is the one that can be shared.
    await h.tap(SHARE);
    await h.sees("Let in bob", 15e3, "button");
    await shots("24-not-in");
    await press("Let in bob");
    await bob.do("wait at", { name: "ada" });
    const { number } = await until(async () => { const at = await bob.do("at the door"); return at?.number && at; }, "bob's number", 20e3);
    await h.write(number, { name: "Number on their phone" });
    await shots("25-let-in");
    await press("Let in");
    await text("bob is in", 30e3);
    await shots("26-in");
    await press("Share the session");
    await h.sees("Share with bob", 15e3, "button");
    await press("Share with bob");
    await h.sees("Stop sharing with bob", 15e3, "button");
    await close();
    const shared = await until(async () => { const { shared } = await bob.do("own and shared"); return shared.length && shared; }, "what bob sees", 15e3);
    const on = (await bob.computers()).find((c) => c.sessions.some((x) => x.id === shared[0].id)).on;
    await bob.open(shared[0].id, on);
    await h.sees(/Connected · bob is watching/);
    await bob.do("send", { text: "Try it with a slow network, too." });
    await text("Send this to the session?");
    await settled();
    await h.tap("Dismiss");
    await h.gone("Send this to the session?");
    await bob.sees((x) => x.suggestions[0]?.state === "dismissed", "it to be dismissed");
    await h.tap("Back to sessions");
    await h.tap("Connections");
    await to("bob", "button").catch(() => {});
    await shots("27-connections");
    await h.tap("bob", { part: true });
    await text("Guests can watch what you share with them, and make suggestions.");
    await shots("28-guest");
    await shots("28-guest-report", "Report bob");
    await close();
  });

  await step("first at bob's door: a number for them, and then what they share is in the list", async () => {
    const { env } = computer("den");
    den = await Daemon.start({ env: { ...env, NODE_EXTRA_CA_CERTS: tls.file }, cloud: { ...cloud, account: a.url } });
    t.after(() => den.stop());
    const atlas = await den.session("atlas", { scope: "cloud", title: "Paint the shed", lines: [now(user(1, "Which colour?")), now(say(2, "m2", "Green."))] });
    const courier = atlas.courier();
    t.after(() => { courier.running = false; });
    const web = a.s.webApp();
    await web.signIn(BOB);
    await web.account.addComputer(readCode(await den.cloudCode()));
    await until(async () => (await den.call("GET", "/local/status")).cloud.state === "on", "bob's computer to be in their account", 20e3);
    bob.number = null;
    const pairing = bob.pair(await den.cloudCode(), { relay: rig.url, origin });
    assert.match((await den.call("POST", "/local/confirm", { code: await until(() => bob.number, "their number") }, { timeoutMs: 25e3 })).message, /^Paired: /);
    const { on } = await pairing;
    await bob.live(on);
    await h.sees(/^@bob/);
    await h.tap("@bob", { part: true });
    await h.sees("Show a number", 5e3, "button");
    await shots("29-person");
    await press("Show a number");
    const number = (await text(/^\d( \d){5}$/, 30e3)).name.replaceAll(" ", "");
    await shots("30-my-number");
    await bob.do("people", { look: true });
    await bob.do("let a guest in", { name: "ada", number });
    await text("You’re in.", 30e3).catch(() => {});
    const { ids } = await bob.do("people");
    await until(async () => (await bob.do("share", { on, session: "atlas", guest: ids.ada, all: true })) === "done", "bob to share it", 20e3);
    if ((await h.screen()).some((e) => e.kind === "button" && e.name === "Close")) await close();
    await h.tap("Sessions").catch(() => {});
    await h.sees(/^Paint the shed/, 20e3);
    await shots("31-list");
    await h.tap("Paint the shed", { part: true });
    await h.sees(/Shared by bob · live/);
    await text("You see the session from the beginning");
    assert.ok(!(await h.screen()).some((e) => [SHARE].includes(e.name)), "it can't be shared on");
    await h.write("Or blue?", { name: "Suggest something to bob" });
    await h.tap("Suggest");
    await until(async () => (await bob.do("own and shared")) && (await den.call("GET", "/local/status")), "it to go");
    await h.sees(/Waiting for bob/);
  });

  await step("somebody is reported from where they share, from their page and from their request, and blocked there", async () => {
    await h.tap(MENU);
    await shots("50-guest-menu", "Report bob");
    await press("Report bob");
    await h.sees("Report @bob");
    await text(/We can’t read sessions or suggestions/);
    await shots("51-report");
    await shots("52-report-block", "Block");
    // A simulated iPhone has no app for mail.
    await press("Write a mail");
    await h.sees(/^This iPhone couldn’t open an app for mail/);
    await shots("53-no-mail", "Copy the address");
    await press("Copy the address");
    await h.sees("Copied", 5e3, "button");
    assert.equal(h.simctl("pbpaste").trim(), "hello@slash-rc.ai");
    await close();
    await h.tap("Back to sessions");
    await h.tap("Connections");
    await h.tap("Shared by bob", { part: true });
    await to("Report bob");
    await shots("54-visited", "Report bob");
    await close();
    await to("Add someone by user name");
    await h.tap("@bob", { part: true });
    await h.sees("End connection", 5e3, "button");
    await shots("54-person", "Report");
    await press("Report");
    await h.sees("Report @bob");
    await close();
    // Somebody new asks.
    const cyd = new Phone("iPhone app"), CYD = { login: "cyd-there", id: 583299 };
    t.after(() => cyd.do("stop waiting"));
    await cyd.do("service", { at: open, app: origin, relay: rig.url, name: "iPhone app" });
    [a.jar, plain] = [{}, open];
    await Promise.all([cyd.do("sign in"), signsIn(cyd, a, 0, { as: CYD.login, id: CYD.id })]);
    plain = "";
    assert.equal(await cyd.do("pick a name", { name: "cyd" }), true);
    await cyd.do("ask them", { name: "ada" });
    await h.tap("Sessions");
    await h.tap("Connections");
    await to("Report");
    await shots("55-request", "Accept");
    // Side by side they would break in the middle of a word when the letters are large.
    h.set("content_size", "accessibility-extra-extra-extra-large");
    await sleep(1500);
    await to("Decline");
    const all = await h.screen(), [one, other] = ["Accept", "Decline"].map((name) => all.find((e) => e.kind === "button" && e.name === name).at);
    assert.ok(other[1] >= one[1] + one[3], `one below the other: ${one} and ${other}`);
    h.set("content_size", "large");
    await sleep(1500);
    await press("Report");
    await h.sees("Report @cyd");
    await press("Block");
    await text("Block @cyd?");
    if (pictures) h.shot(path.join(pictures, "56-block-light.png"));
    await h.press("Block");
    await text("@cyd is blocked.");
    await shots("57-blocked", "@cyd is blocked.", "text");
    await close();
    await h.gone("Accept");
  });
});
