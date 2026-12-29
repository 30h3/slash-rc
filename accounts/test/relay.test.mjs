// The service's passes at a real relay: three computers at a time get in with one person's, and nobody else's stops working for it.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { CLOSE } from "../../relay/src/relay.mjs";
import { Rig, refused, routeKey } from "../../relay/test/support.mjs";
import { DAY, RELAY_KEY, household, service } from "./support.mjs";

let rig;
after(() => rig?.stop());

test("three computers of one person are let in at once, a fourth isn't, and somebody else's is", async () => {
  rig = await Rig.start({ admission: { mode: "invite", maxRooms: 9 }, inviteKey: RELAY_KEY });
  const s = service(), enter = (invite) => refused(rig.line("host", routeKey(), { invite }));
  s.now = Math.floor(Date.now() / 1000);
  const { phone, added } = await household(s), passes = [added.json.pass];
  for (let i = 0; i < 3; i++) passes.push((await s.computer().ask("computers", { claim: await phone.claim() })).json.pass);
  for (const pass of passes.slice(0, 3)) assert.ok(await rig.computer({ invite: pass }));
  assert.equal(await enter(passes[3]), CLOSE.TAKEN);
  assert.ok(await rig.computer({ invite: (await household(s, { id: 7, login: "somebody" })).added.json.pass }));

  s.now -= 3 * DAY + 1;
  const { computer } = await household(s, { id: 8, login: "early" });
  assert.equal(await enter((await computer.ask("pass")).json.pass), CLOSE.SHUT, "one that has run out");
  s.now += 3 * DAY + 1;
  assert.ok(await rig.computer({ invite: (await computer.ask("pass")).json.pass }));
});

test("deleting the account and signing up again gives nobody more places at the relay", async (t) => {
  const relay = await Rig.start({ admission: { mode: "invite", maxRooms: 9 }, inviteKey: RELAY_KEY }), s = service(), passes = [];
  t.after(() => relay.stop());
  s.now = Math.floor(Date.now() / 1000);
  for (let round = 0; round < 2; round++) {
    const { phone, added } = await household(s, { id: 4, login: "four" });
    passes.push(added.json.pass);
    for (let n = 0; n < 2; n++) passes.push((await s.computer().ask("computers", { claim: await phone.claim() })).json.pass);
    assert.equal((await phone.ask("DELETE", "/v1/me")).status, 204);
  }
  for (const pass of passes.slice(0, 3)) assert.ok(await relay.computer({ invite: pass }));
  for (const pass of passes.slice(3)) assert.equal(await refused(relay.line("host", routeKey(), { invite: pass })), CLOSE.TAKEN, "the second account's passes count with the first one's");
});
