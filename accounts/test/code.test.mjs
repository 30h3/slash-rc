// A computer that is in no account, by the code alone: it shows its pairing code and asks every few seconds with the claim that is in there, and a phone that is
// signed in and has read the code brings it in. No page, and nothing else to carry.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { wordsOf } from "../../lib/cloud/names.mjs";
import { fingerprint } from "../../lib/cloud/proof.mjs";
import { claimOf, readCode, writeCode } from "../../web/pair-code.js";
import { publicKey, readInvite } from "../../relay/src/admission.mjs";
import { DAY, RELAY_KEY, household, random, service } from "./support.mjs";

// What a computer shows, and how it asks. code: what a phone makes of it.
function shows(computer, secret = new Uint8Array(crypto.randomBytes(32))) {
  const claim = claimOf(secret), code = readCode(writeCode("https://app.example.invalid/", "r".repeat(22), secret, computer.key));
  return { claim, code, asks: async (more) => { const r = await computer.ask("computers", { claim, ...more }); return r.status === 200 ? "in" : r.code; } };
}
const signedIn = async (s, person) => { const app = s.webApp(); await app.signIn(person); return app.account; };
const owner = (s, { key }) => s.db.rows("SELECT name FROM people, computers WHERE people.id = person AND key = ?", key)[0]?.name;
const THIEF = { id: 7, login: "thief" }, ME = { id: 583231, login: "octocat" };

test("a phone reads the code, its person says yes, and the computer that asks is in, with a pass that the relay takes", async () => {
  const s = service(), computer = s.computer(), { claim, code, asks } = shows(computer), me = await signedIn(s);
  assert.equal(wordsOf(code.computer), wordsOf(computer.key), "the phone can say what it is called there, before anything is sent");
  assert.equal(await asks(), "claim", "not before somebody said yes");
  assert.equal(await me.addComputer(code), undefined);
  const { json } = await computer.ask("computers", { claim });
  assert.deepEqual([readInvite(json.pass, publicKey(RELAY_KEY), s.now * 1000).good, json.until, json.name, json.by], [true, s.now + 3 * DAY, "octocat", "github"], "and it can say in whose account it is");
  assert.equal(await asks(), "in", "it asks once more, because an answer got lost");
  assert.deepEqual([owner(s, computer), (await me.me()).computers], ["octocat", 1]);
  await me.addComputer(code); // and the phone may say it again, too
  assert.equal((await computer.ask("pass")).status, 200);
});

test("the iPhone app says the same with its own sign-in, and what it asks for without a code is what it was", async () => {
  const s = service(), { phone } = await household(s), computer = s.computer(), { claim, code, asks } = shows(computer), said = { hash: await fingerprint(claim), key: code.computer };
  assert.deepEqual((await phone.ask("POST", "/v1/claims", said)).json, { until: s.now + 600 });
  assert.equal(await asks(), "in");
  assert.deepEqual(Object.keys((await phone.ask("POST", "/v1/claims", {})).json), ["claim", "until"]);
});

test("whoever says yes first has it, and a second one hears that, also once the computer is in", async () => {
  const s = service(), computer = s.computer(), { code, asks } = shows(computer), thief = await signedIn(s, THIEF), me = await signedIn(s, ME);
  await thief.addComputer(code);
  const hears = { code: "taken", status: 409, message: "Somebody else is adding this computer to their account. Type /slash-rc cloud leave on it, then /slash-rc cloud for a new code." };
  await assert.rejects(me.addComputer(code), hears);
  assert.equal(await asks(), "in");
  assert.equal(owner(s, computer), "thief", "the computer says so, and leaves it");
  await assert.rejects(me.addComputer(code), hears);
  assert.equal((await computer.ask("leave")).status, 204);

  const again = s.computer(), next = shows(again); // with another key, and so another code
  await me.addComputer(next.code);
  await assert.rejects(thief.addComputer(next.code), { code: "taken" });
  assert.equal(await next.asks(), "in");
  assert.equal(owner(s, again), "octocat");
  const both = shows(s.computer()), at = await Promise.allSettled([thief, me].map((one) => one.addComputer(both.code)));
  assert.deepEqual(at.map((one) => one.reason?.code ?? "yes").sort(), ["taken", "yes"], "two at once");
});

test("no other computer gets in with the claim, whoever photographed the code, and it stays good for the right one", async () => {
  const s = service(), computer = s.computer(), { claim, code, asks } = shows(computer), other = s.computer(), me = await signedIn(s);
  await me.addComputer(code);
  const r = await other.ask("computers", { claim });
  assert.deepEqual([r.status, r.code], [404, "claim"]);
  assert.equal(s.db.rows("SELECT * FROM computers").length, 0);
  assert.equal(await asks(), "in");
  assert.equal((await other.ask("computers", { claim })).code, "claim");
});

test("one request answers both: whether a phone said yes, and whether somebody said yes or no at the link", async () => {
  const s = service(), b = s.browser(), me = await signedIn(s);
  await b.signIn("/");
  const yes = s.computer(), one = shows(yes), link = await yes.link(), ask = link.split("/").pop();
  assert.equal(await one.asks({ as: { ask } }), "claim");
  await b.press(link);
  assert.equal(await one.asks({ as: { ask } }), "in", "a yes at the link, and no phone at all");

  const no = s.computer(), two = shows(no), refused = await no.link(), as = { ask: refused.split("/").pop() };
  await b.press(`${refused}/no`);
  assert.equal(await two.asks({ as }), "used");
  assert.equal(await two.asks(), "claim", "without the link it hears nothing of it");
  await me.addComputer(two.code);
  assert.equal(await two.asks({ as }), "in", "a yes on the phone counts more than a no at the link");

  const third = s.computer(), three = shows(third);
  assert.equal(await three.asks({ as }), "bad", "another computer's link");
  for (const bad of ["short", 5, [ask], null, `${ask}x`]) assert.equal(await three.asks({ as: { ask: bad } }), "bad", String(bad));
  const old = await third.link();
  await b.press(`${old}/no`);
  s.now += 601;
  assert.equal(await three.asks({ as: { ask: old.split("/").pop() } }), "claim", "a link whose time is over says nothing");
});

test("a computer that somebody added at the link meanwhile gets that account's pass, whoever has read its code", async () => {
  const s = service(), computer = s.computer(), { code, asks } = shows(computer), b = s.browser(), link = await computer.link();
  await (await signedIn(s, THIEF)).addComputer(code);
  await b.signIn(link, ME);
  await b.press(link);
  assert.equal(await asks(), "in");
  assert.equal(owner(s, computer), "octocat");
});

test("a computer that was removed doesn't come back by itself with the claim that brought it in", async () => {
  const s = service(), computer = s.computer(), { code, asks } = shows(computer), me = await signedIn(s), b = s.browser();
  await me.addComputer(code);
  assert.equal(await asks(), "in");
  await b.signIn("/");
  await b.press("/computers/remove", { key: computer.key });
  await me.addComputer(code); // nor if the phone says it once more
  assert.equal(await asks(), "claim");
  assert.equal(s.db.rows("SELECT * FROM computers").length, 0);
});

test("a yes is good for ten minutes, and ends with the sign-in that said it", async () => {
  const s = service(), first = shows(s.computer()), me = await signedIn(s);
  await me.addComputer(first.code);
  s.now += 599;
  await me.addComputer(first.code); // saying it again makes it no longer
  s.now += 1;
  assert.equal(await first.asks(), "claim");
  await me.addComputer(first.code); // it has run out, so it begins anew
  assert.equal(await first.asks(), "in");
  const second = shows(s.computer());
  await me.addComputer(second.code);
  await me.signOut();
  assert.equal(await second.asks(), "claim");
});

test("a full account: phone and computer both hear it, and the computer gets in once there is room", async () => {
  const s = service(), { phone } = await household(s), b = s.browser(), me = await signedIn(s), all = [];
  await b.signIn("/");
  for (let i = 1; i < 19; i++) { all.push(s.computer()); await all.at(-1).ask("computers", { claim: await phone.claim() }); }
  const last = shows(s.computer()), more = shows(s.computer());
  await me.addComputer(last.code);
  assert.equal(await last.asks(), "in", "the twentieth");
  await me.addComputer(last.code); // is no twenty-first
  await assert.rejects(me.addComputer(more.code), { code: "many", message: "Your account has as many computers as it takes. Remove one on your account's page, and this one comes in by itself." });
  assert.equal(await more.asks(), "many");
  await b.press("/computers/remove", { key: all[0].key });
  assert.equal(await more.asks(), "in");
});

test("only a claim's fingerprint and the beginning of a key are taken, and only from somebody who is signed in", async () => {
  const s = service(), { phone } = await household(s), hash = await fingerprint(random()), key = "abcdefgh", before = JSON.stringify(s.db.all());
  for (const bad of [{ hash }, { key }, { hash: "short", key }, { hash: `${hash}x`, key }, { hash: 5, key }, { hash: [hash], key }, { hash, key: "abcdefg" }, { hash, key: "abcdefghi" }, { hash, key: "abcdefg+" }, { hash, key: 5 }, { hash, key: null }, { hash: null, key: null }]) assert.equal((await phone.ask("POST", "/v1/claims", bad)).code, "bad", JSON.stringify(bad));
  assert.equal((await s.api("POST", "/v1/claims", { hash, key })).code, "signin");
  assert.equal((await s.api("POST", "/v1/claims", { hash, key, signin: random() })).code, "signin");
  assert.equal(JSON.stringify(s.db.all()), before);
  for (let i = 0; i < 12; i++) assert.equal((await phone.ask("POST", "/v1/claims", { hash: await fingerprint(random()), key })).status, 200);
  assert.equal(s.db.rows("SELECT * FROM once WHERE what = 'claim'").length, 10, "ten at a time for each person");
});

test("a computer that waits writes nothing down, and asks the database once each time", async () => {
  const s = service(), computer = s.computer(), { asks } = shows(computer), ask = (await computer.link()).split("/").pop(), before = JSON.stringify(s.db.all()), { batches } = s.db;
  for (let i = 0; i < 20; i++) { assert.equal(await asks({ as: { ask } }), "claim"); s.now += 3; }
  assert.deepEqual([JSON.stringify(s.db.all()), s.db.batches - batches], [before, 20]);
});
