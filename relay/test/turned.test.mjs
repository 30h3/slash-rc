// What the web app says and does when the relay turns a phone away for a limit (close code 4429, web/link-cloud.js). The code is the same for many calls at once and for
// all that a computer may send in a day.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { WebSocket } from "ws";
import { Daemon, until } from "../../test/support/daemon.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { ORIGIN, Rig } from "./support.mjs";

test("many calls at once: again after 10 to 15 seconds. All that a computer may send in a day: it says so, and waits longer", async (t) => {
  const rig = await Rig.start(), d = await Daemon.start({ cloud: { relay: rig.url, app: `${ORIGIN}/` } });
  t.after(async () => { await d.stop(); await rig.stop(); });
  const s = await d.session("atlas", { scope: "cloud", lines: [user(1, "Hello"), say(2, "m2", "Hi.")] }), p = await d.cloudPhone({ relay: rig.url, WebSocket, origin: ORIGIN }), { link } = p;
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
