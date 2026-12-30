// How a simulated iPhone gets in with an account, what is connected, and how it lets in another phone. It needs what signin.test.mjs needs:
//   SLASH_RC_SIMULATOR=<its id> node --test ios/test/entering.test.mjs        PICTURES=<folder> LETTERS=… STEP=…
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { startChats } from "../../e2e/chats.mjs";
import { Phone as WebPhone, sleep, until } from "../../test/support/daemon.mjs";
import { say, turn, user } from "../../test/support/transcripts.mjs";
import { GITHUB } from "./accounts.mjs";
import { scene, skip } from "./scene.mjs";

const { WebSocket } = createRequire(new URL("../../relay/", import.meta.url))("ws");
const EXTRA = process.env.APPLE ? ["APPLE_SIGN_IN=YES"] : [];

test("getting in with an account, and what is connected", { skip }, async (t) => {
  const chats = await startChats(t), { h, a, d, rig, origin, step, to, press, shots, answers } = await scene(t, EXTRA, chats.config);
  const net = { relay: rig.url, WebSocket, origin }, text = (words, ms = 15e3) => h.sees(words, ms, "text"), types = async (on, code) => (await on.call("POST", "/local/confirm", { code }, { timeoutMs: 25e3 })).message;
  const pastes = async (code) => { h.copy(code); if (!(await h.screen()).some((e) => e.name === "Paste")) await press("Other ways"); await to("Paste"); await sleep(900); await h.tap("Paste"); };
  const number = async () => (await text(/^\d( \d){5}$/, 30e3)).name.replaceAll(" ", "");
  await d.call("POST", "/local/session/on", { sid: "atlas", title: "Fix the retries", scope: "cloud" });

  await step("first, no computer: signing in comes first, and without a computer in the account it says what to do", async () => {
    await text("All your computers on this phone", 30e3);
    const [screen, ...all] = await h.screen(), demo = all.find((e) => e.name === "Try it without a computer").at;
    assert.ok(demo[1] + demo[3] <= screen.at[3] - 34, `the demo is ${demo} on a screen of ${screen.at}: it has to be in sight at once`);
    await shots("01-start");
    await h.tap("Other ways");
    await h.sees("Paste");
    await shots("01b-other-ways", "Other ways");
    assert.deepEqual(a.heard, [], "nobody was asked anything yet");
    await press("Continue with GitHub");
    await answers("Tell them");
    await text("No computer is in octocat's account yet", 30e3);
    await shots("02-none", "Look again");
    await press("Back");
    await text("Let this phone in once. From then on it finds your computers by itself, on any network.");
    await shots("03-signed-in", "Show a number");
  });

  await step("a computer that is in no account: its two words, a yes, and a number for this phone", async () => {
    await pastes(await d.cloudCode());
    await text("Add this computer to octocat's account?", 30e3);
    await shots("04-asks", "Add it");
    await h.tap("Add it");
    const digits = await number();
    await shots("05-number-scanned", "Cancel");
    assert.match(await types(d, digits), /^Paired: /);
    await h.sees(/^Fix the retries/, 30e3);
    await shots("06-list");
  });

  await step("Connections: the phones and the chat apps by computer, each with a page of its own", async () => {
    await chats.letIn(d, "slack", "discord");
    const tablet = await d.cloudPhone(net, "Tablet");
    t.after(() => tablet.drop?.());
    const login = await d.session("login", { scope: "cloud", title: "Login page", cwd: "/work/login", lines: [user(1, "Hello"), say(2, "m3", "Hi."), turn(3)] }), courier = login.courier();
    t.after(() => { courier.running = false; });
    await h.tap("Connections");
    await h.sees(/^Tablet/, 20e3);
    await h.sees(/^Slack/, 20e3);
    await shots("07-connections", "Add a computer, a phone or a chat app");
    await h.tap("Tablet", { part: true });
    await h.sees(/^Remove Tablet from studio$/);
    await shots("08-phone", "Remove Tablet from studio");
    await h.tap("Close");
    await h.tap("Slack", { part: true });
    await h.sees("Disconnect Slack from studio");
    await shots("09-chat", "Disconnect Slack from studio");
    await h.tap("Close");
    await h.tap("studio", { part: true });
    await h.sees("Unpair this phone");
    await shots("10-computer", "Unpair this phone");
    await h.tap("Close");
    await press("Add a computer, a phone or a chat app");
    await text("Add a connection");
    await shots("11-add", "Show a number");
    await h.tap("Close");
  });

  await step("a session goes to Slack and away from it, after a question", async () => {
    await h.tap("Sessions");
    await h.tap("Fix the retries", { part: true });
    await h.tap("Settings");
    await h.sees("Connect Slack", 20e3, "button");
    await shots("12-places", "Stop sharing it everywhere");
    await to("Connect Slack");
    await h.tap("Connect Slack");
    await h.sees("Connect Fix the retries to Slack?");
    await sleep(700);
    await h.tap("Connect");
    await h.sees("Disconnect Slack", 20e3, "button");
    await h.tap("Disconnect Slack");
    await h.sees("Disconnect Fix the retries from Slack?");
    await h.tap("Disconnect");
    await h.sees("Connect Slack", 20e3, "button");
    await h.tap("Close");
    await h.tap("Back to sessions");
  });

  // The web app on a new phone, at the door.
  const webPhone = async (name) => {
    const web = a.s.webApp(), it = { number: null };
    a.s.env.GITHUB_SITE = GITHUB; // this one signs in without a window
    await web.signIn({ id: 583231, login: "octocat" });
    a.s.env.GITHUB_SITE = a.github;
    const door = web.account.door({ name, onNumber: (n) => { it.number = n; }, onIn: () => {} });
    t.after(() => door.leave());
    door.stand().then(async (got) => {
      for (const code of got?.codes ?? []) {
        const p = WebPhone.cloud(net);
        t.after(() => p.drop());
        await p.pair(code, name);
        await p.connect();
      }
    });
    await until(() => it.number, "its number");
    return it;
  };
  await step("it lets in another phone by the number that this one shows", async () => {
    const pixel = await webPhone("Pixel");
    await h.tap("Connections");
    await press("Add a computer, a phone or a chat app");
    await h.tap("Add a phone");
    await text(/^Only a phone of your own\./, 15e3);
    await shots("13-add-phone");
    await h.tap("Close");
    h.set("content_size", "accessibility-extra-extra-extra-large");
    await sleep(1500);
    await press("Add a computer, a phone or a chat app");
    await press("Add a phone");
    await h.sees(/^1$/, 15e3); // the keys
    await sleep(1200);
    const all = await h.screen(), field = all.find((e) => e.kind === "line").at, keys = all.find((e) => e.name === "1").at;
    assert.ok(field[1] >= 122 && field[1] + field[3] <= keys[1], `the field is at ${field}, and the keys begin at ${keys}`);
    if (process.env.PICTURES) h.shot(`${process.env.PICTURES}/13b-add-phone-opened-largest.png`);
    h.set("content_size", "large");
    await sleep(1500);
    await h.write(pixel.number, { name: "Number on the new phone" });
    await h.tap("Let it in");
    await text("Pixel is in", 40e3);
    await shots("14-added", "Done");
    await h.tap("Done");
    await h.sees(/^Pixel/, 15e3);
  });

  await step("unpaired, it gets in again by its own number", async () => {
    await h.tap("studio", { part: true });
    await press("Unpair this phone");
    await h.sees("Unpair this phone?");
    await h.tap("Unpair");
    await text("All your computers on this phone", 20e3);
    await press("Show a number");
    const digits = await number();
    await shots("15-number", "New number");
    assert.match(await types(d, digits), /^Paired: /);
    await h.sees("This phone is in, on studio.", 40e3);
    await shots("16-in");
    await h.tap("OK");
    await h.gone("This phone is in, on studio.");
  });
});
