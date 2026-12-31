// What the web app says and does when the relay turns a phone away for a limit (close code 4429, web/link-cloud.js). The code is the same for many calls at once and for
// all that a computer may send in a day, and since contract state 6 the relay says which it was.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { WebSocket } from "ws";
import { Daemon, until } from "../../test/support/daemon.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { ORIGIN, Rig } from "./support.mjs";

// The socket to a relay from before it said which limit it was.
class Silent extends WebSocket {
  set onclose(f) { super.onclose = ({ code }) => f({ code, reason: "" }); }
}

test("an older relay. Many calls at once: again after 10 to 15 seconds. All that a computer may send in a day: it says so, and waits longer", async (t) => {
  const rig = await Rig.start(), d = await Daemon.start({ cloud: { relay: rig.url, app: `${ORIGIN}/` } });
  t.after(async () => { await d.stop(); await rig.stop(); });
  const s = await d.session("atlas", { scope: "cloud", lines: [user(1, "Hello"), say(2, "m2", "Hi.")] }), p = await d.cloudPhone({ relay: rig.url, WebSocket: Silent, origin: ORIGIN }), { link } = p;
  // Turned away as it calls. What else it does stays as it is.
  const { open } = link, turned = () => ({ at: {}, ready: Promise.reject(Object.assign(new Error("closed"), { code: 4429 })), close() {} });
  const call = () => link.connect(new AbortController().signal).then(() => assert.fail("it got in"), (e) => e);
  assert.ok(link.setupMs > 15e3 + 5e3, "a line that opens late is still good");
  link.open = turned;
  for (let i = 0; i < 2; i++) {
    const e = await call();
    assert.deepEqual([e.message, e.code], ["Many connections at once. Trying again in a few seconds.", "limit"]);
    assert.ok(e.waitMs >= 10e3 && e.waitMs <= 15e3, `${e.waitMs}`);
  }
  const e = await call();
  assert.match(e.message, /^slash-rc Cloud still turns this phone away\. This computer may have sent all that it can today\./);
  assert.ok(e.waitMs >= 30e3 && e.waitMs <= 60e3);
  await assert.rejects(link.pair(link.readCode(await d.cloudCode()), { name: "x" }), { message: "Many connections at once. Try again in a few seconds." });

  // An open connection that is cut off for the day's traffic.
  link.open = open;
  assert.ok(link.live);
  rig.relay.L.ROOM_BYTES_PER_DAY = 1;
  s.write(say(3, "m3", "More."));
  await until(() => !link.live && link.spent, "cut off");
  assert.match((await call()).message, /^This computer has sent all that it can through slash-rc Cloud today\./);
});

test("a relay that says which limit it was: the day's, or that of calls. The words are the app's own", async (t) => {
  const rig = await Rig.start(), d = await Daemon.start({ cloud: { relay: rig.url, app: `${ORIGIN}/` } });
  t.after(async () => { await d.stop(); await rig.stop(); });
  const s = await d.session("atlas", { scope: "cloud", lines: [user(1, "Hello"), say(2, "m2", "Hi.")] }), { link } = await d.cloudPhone({ relay: rig.url, WebSocket, origin: ORIGIN });
  const call = () => link.connect(new AbortController().signal).then(() => assert.fail("it got in"), (e) => e), { ROOM_BYTES_PER_DAY } = rig.relay.L;
  const DAY = "This computer has sent all that it can through slash-rc Cloud today. It goes on after midnight UTC.", OFTEN = "This phone has connected too often. Trying again in a minute.";
  const said = [];
  link.set = ((set) => function (state, detail, ...more) { said.push(detail); return set.call(this, state, detail, ...more); })(link.set);
  rig.relay.L.ROOM_BYTES_PER_DAY = 1;
  s.write(say(3, "m3", "More."));
  await until(() => said.includes(DAY), "the phone to say so as it is cut off");
  link.stop();
  const e = await call();
  assert.deepEqual([e.message, e.code], [DAY, "limit"]);
  assert.ok(e.waitMs >= 150e3 && e.waitMs <= 300e3, `${e.waitMs}`);
  await assert.rejects(link.pair(link.readCode(await d.cloudCode()), { name: "x" }), { message: DAY });
  rig.relay.L.ROOM_BYTES_PER_DAY = ROOM_BYTES_PER_DAY;

  // The other one, and words that the app doesn't know: those of a relay don't get on the screen.
  const { open } = link, turned = (why) => { link.open = () => ({ at: {}, ready: Promise.reject(Object.assign(new Error("closed"), { code: 4429, why })), close() {} }); };
  turned("calls");
  for (let i = 0; i < 5; i++) {
    const x = await call();
    assert.equal(x.message, OFTEN);
    assert.ok(x.waitMs >= 60e3 && x.waitMs <= 75e3, `${x.waitMs}`);
  }
  await assert.rejects(link.pair(link.readCode(await d.cloudCode()), { name: "x" }), { message: "Too many tries with this code. Try again in a minute." });
  link.open = open;
  const { Line, routeKey } = await import("../../web/relay.js");
  for (const [reason, why] of [["day", "day"], ["calls", "calls"], ["Your account is closed", ""], ["", ""]]) {
    class Fake { constructor() { setTimeout(() => this.onclose({ code: 4429, reason }), 1); } close() {} }
    await assert.rejects(new Line(Fake, "ws://127.0.0.1:1/v1", { as: "phone", room: "r", key: routeKey() }).ready, (x) => x.code === 4429 && x.why === why);
  }
});
