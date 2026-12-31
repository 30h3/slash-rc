// The pictures for the App Store, with made-up names. The button that shares a session is only there on a phone that manages a computer with slash-rc Cloud, so
// both people, the account service and the relay are here, all of them ours and on this computer. On a simulated iPhone that nothing else uses:
//   SLASH_RC_SIMULATOR=<id> node ios/test/pictures-store.mjs <folder>
import { execFileSync } from "node:child_process";
import path from "node:path";
import { sleep, tempDir, until } from "../../test/support/daemon.mjs";
import { Tool } from "../../test/support/tool.mjs";
import { GITHUB, signsIn } from "./accounts.mjs";
import { Phone } from "./phone.mjs";
import { build } from "./program.mjs";
import { scene } from "./scene.mjs";

const [out] = process.argv.slice(2), ends = [], CWD = "/home/dev/atlas", ANNA = { login: "anna-there", id: 583232 };
const VERSION = { question: "Which version should this be?", header: "Version", options: [{ label: "2.4.1", description: "Only fixes since the last one." }, { label: "2.5.0", description: "The new retry setting counts as a feature." }] };
let shown = null;
if (build()) throw new Error(build());
try {
  shown = await scene({ after: (run) => ends.unshift(run), test: async () => {} });
  const { h, a, d, rig, origin, answers, to, pairs } = shown;
  h.simctl("status_bar", "override", "--time", "9:41", "--batteryState", "discharging", "--batteryLevel", "100", "--wifiBars", "3", "--cellularBars", "4");
  const text = (words, ms = 15e3) => h.sees(words, ms, "text"), close = async () => { await h.tap("Close"); await h.gone("Close"); await sleep(500); };
  const press = async (name) => { await to(name); await h.press(name); };
  await pairs();
  // The computer comes into the account, and the phone manages it.
  await h.computer("studio");
  await press("Use it away from home");
  await answers("Tell them");
  await until(async () => (await d.call("GET", "/local/status")).cloud.state === "on", "the computer to be in the account", 30e3);
  await close();
  await h.tap("Connections");
  await press("Pick a user name");
  await h.write("ada", { name: "User name" });
  await h.tap("Take this name");
  await h.gone("Close");
  await press("Manage studio from this phone");
  const number = await until(async () => (await h.screen()).map((e) => /confirm (\d{6})/.exec(e.name)?.[1]).find(Boolean), "the number to type", 15e3);
  await d.call("POST", "/local/confirm", { code: number }, { timeoutMs: 25e3 });
  await h.gone("Manage studio from this phone", 20e3);
  await h.gone(/^This phone manages studio now/, 20e3); // the note about it, which would lie over the list
  await d.call("POST", "/local/session/off", { sid: "atlas" });
  await h.tap("Sessions");
  // In the order of ios/STORE.md: a tool whose name is nobody's, and the first one again at night.
  const clock = new Date().setHours(9, 40, 0, 0), then = Math.min(clock, Date.now()); // the bar says 9:41
  const tool = async (title, cwd, talk, busy = false, how = "on") => {
    const t = new Tool(d, { harness: { id: "copilot", app: "Agent", who: "Agent" }, title, cwd }); // the id says how a request is laid out. Nobody sees it
    t.recs = talk.map(([kind, more], i) => ({ kind, id: `r${i}`, ts: new Date(then - (talk.length - i) * 6e4).toISOString(), ...more }));
    t.busy = busy;
    ends.unshift(() => t.share.end("bye"));
    await t.share.command(how);
    return t;
  };
  const asks = async (t, id, ask, input, what) => {
    t.ask({ id, ask, tool: { permission: "bash", plan: "plan", question: "ask" }[ask], input, cwd: CWD });
    await h.sees("Answer at the computer");
    await what();
    t.open = [];
    t.share.settled(id, "computer");
    await h.gone("Answer at the computer");
  };
  const take = async (name, mode = "light") => {
    h.set("appearance", mode);
    await sleep(1500);
    const png = path.join(tempDir(), `${name}.png`);
    h.shot(png);
    execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "100", png, "--out", path.join(out, `${name}.jpg`)]); // the store takes nothing with transparency, and a PNG from here has room for it
    console.log(`${name}.jpg`);
  };
  const said = (text) => ["assistant", { text }], typed = (text) => ["user", { text, via: "terminal" }], COMMAND = { command: "make test && git push", description: "Run the tests, then push" };
  await tool("Upgrade the test runner", CWD, [typed("Upgrade the test runner"), said("I'm going through the changes since the last version.")], true);
  await tool("Release notes", "/home/dev/docs", [typed("Draft the release notes"), said("Here is a first draft."), ["turn", { ms: 9000 }]]);
  const t = await tool("Fix checkout retries", CWD, [
    typed("What's left before we can release?"), said("Two things:\n\n- retries hammer the API when it's down\n- the changelog needs an entry"), ["turn", { ms: 14000 }],
    typed("Fix the retries first."), ["assistant", { thought: true, text: "The wait has to grow with each try, or the API never gets a rest." }], ["tool", { name: "edit", input: { path: `${CWD}/src/retry.js` }, state: "done", out: "Added 9 lines, removed 2 lines" }],
    said("Done. `retry.js` now waits longer after each failed try, up to 30 seconds."), ["turn", { ms: 48000 }],
  ]);
  t.ask({ id: "list", ask: "permission", tool: "bash", input: COMMAND, cwd: CWD });
  await h.sees(/^make test/); await take("3-list");
  t.open = []; t.share.settled("list", "computer");
  await h.tap("Fix checkout retries", { part: true });
  await h.sees("Share this session", 15e3, "button");
  await h.sees(/^Done\. retry\.js/); await take("2-conversation");
  await asks(t, "command", "permission", COMMAND, async () => { await take("1-command"); await take("6-night", "dark"); h.set("appearance", "light"); });
  await asks(t, "question", "question", { questions: [VERSION] }, async () => { await h.tap("2.4.1", { part: true }); await take("4-question"); });
  await asks(t, "plan", "plan", { plan: "# Add a login page\n\n1. Move the form into its own page.\n2. Send people there when they aren't signed in.\n3. Cover both in tests.\n\n## What stays\n\n- the session cookie\n- the address of every page" }, () => take("5-plan"));
  await h.tap("Back to sessions");
  // One that somebody watches, with what they suggest.
  await tool("Plan the spring menu", CWD, [
    typed("Turn the notes into a menu page."), ["tool", { name: "edit", input: { path: `${CWD}/menu.html` }, state: "done", out: "Added 48 lines" }],
    said("The page is ready: four starters, five mains and two desserts, each with its price."), ["turn", { ms: 32000 }],
  ], false, "cloud");
  // Anna, who has an iPhone of their own there.
  const { fetch, visit } = a.s.github, plain = a.url.replace("https", "http"), anna = new Phone("iPhone app");
  a.s.github.fetch = (address, more) => fetch(String(address).replace(a.github, GITHUB), more);
  a.s.github.visit = (address, more) => visit.call(a.s.github, address.replace(a.github, GITHUB), more).replace(a.url, plain);
  ends.unshift(() => anna.do("stop waiting"));
  await anna.do("service", { at: plain, app: origin, relay: rig.url, name: "iPhone app" });
  a.jar = {};
  await Promise.all([anna.do("sign in"), signsIn(anna, a, 0, { as: ANNA.login, id: ANNA.id })]);
  await anna.do("pick a name", { name: "anna" });
  await anna.do("ask them", { name: "ada" });
  await h.tap("Sessions");
  await h.tap("Connections");
  await press("Accept");
  await h.gone("Accept");
  await to("Add someone by user name");
  await h.sees(/^@anna/, 5e3, "button");
  await h.tap("Sessions");
  await h.tap("Plan the spring menu", { part: true });
  await h.tap("Share this session");
  await press("Let in anna");
  await anna.do("wait at", { name: "ada" });
  const at = await until(async () => { const x = await anna.do("at the door"); return x?.number && x; }, "anna's number", 20e3);
  await h.write(at.number, { name: "Number on their phone" });
  await press("Let in");
  await text("anna is in", 30e3);
  await press("Share the session");
  await h.tap("Include everything so far", { part: true, kind: "any" });
  await press("Share with anna");
  await h.sees("Stop sharing with anna", 15e3, "button");
  await close();
  const shared = await until(async () => { const { shared: all } = await anna.do("own and shared"); return all.length && all; }, "what anna sees", 15e3);
  await anna.open(shared[0].id, (await anna.computers()).find((c) => c.sessions.some((x) => x.id === shared[0].id)).on);
  await h.sees(/anna is watching/);
  await anna.do("send", { text: "Mark the vegetarian dishes, too." });
  await text("Send this to the session?");
  await sleep(6000); // whatever has come up at the top is gone by then
  await take("7-share");
} catch (e) {
  shown?.h.shot(path.join(out, "stopped.png"));
  console.log("STOPPED", e.message.split("\n").slice(0, 6).join(" "));
  process.exitCode = 1;
} finally {
  for (const end of ends) await Promise.race([Promise.resolve(end()).catch(() => {}), sleep(15e3)]);
}
process.exit();
