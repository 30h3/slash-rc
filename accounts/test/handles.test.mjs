// Which user names nobody can have, and what whoever runs the service can do about a name or a person. The words themselves aren't written out here either.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { sqlFor } from "../people.mjs";
import { isUnfit } from "../src/handles.mjs";
import { ALONE, ANYWHERE, FINE } from "../src/words.mjs";
import { Browser, DAY, connect, household, known, service } from "./support.mjs";

const TOOL = fileURLToPath(new URL("../people.mjs", import.meta.url)), list = (text) => text.trim().split(/\s+/);
const picks = async ({ phone }, handle) => { const { status, json } = await phone.ask("POST", "/v1/handle", { handle }); return status === 200 ? json.handle : [json.error.code, json.error.why, json.error.next].filter(Boolean).join(" "); };
const does = (s, what, who) => { for (const one of sqlFor(what, who).split(";\n")) s.db.rows(one.replace(/;$/, "")); };

test("nobody passes for the service, for who works on it, or for one of the companies", () => {
  for (const name of list(`
    admin admin1 admin-2 1admin 4dm1n adm1n-claude c1aude-adm1n anna-admin adminbob the-real-admin support-team supp0rt 5upport techsupport support-berlin customer-service helpdesk-24 soporte-tecnico kundendienst
    claude1 claude-code claude-support claudesupport my-claude claude-ai anthropic-official anthropicofficial anthropic-bob open-ai open-ai-bob openai-help chat-gpt git-hub-bob
    slash-rc-help slashrchelp sl4sh-rc my-slash-rc real-slashrc apple-support apple-id-support s-u-p-p-o-r-t user-0a1b2c3d
  `)) assert.equal(isUnfit(name), true, name);
});

test("ordinary names pass, also those with one of these words in them", () => {
  for (const name of list(`
    supportive-sam claudette claude-martin claude-m martin-claude philanthropic badminton openair-berlin open-air apple-pie gemini-girl hermes-paris slack-line team-blue bob-phone user-friendly
    push-it wish-it essex sussex-boy therapist grape-vine peacock hancock-1 canal-boat analyst arsene janus dominique disputa computadora cassandra classic harshita ishita akshit yamashita nazir
    van-dyke dick-martin cum-laude enrique-kike splash-rc bob-1 b0b l1sa ada-11 anna-455 max-1987 007 a-1-b mario1488x rio-negro 1-2-3
  `)) assert.equal(isUnfit(name), false, name);
  for (const word of FINE) for (const name of [word, `${word}-1`, `ada-${word}`.slice(0, 20)]) assert.equal(isUnfit(name), false, name);
});

test("the words nobody wants to read: as they are, with digits for letters, with hyphens and stretched. The short ones only by themselves", () => {
  const digits = { o: 0, i: 1, e: 3, a: 4, s: 5, t: 7 }, fits = (name) => name.length >= 3 && name.length <= 20 && (!/^\d+$/.test(name) || ALONE.has(name)); // a number is a number
  for (const word of [...ANYWHERE, ...ALONE]) {
    assert.match(word, /^([a-z]{3,20}|\d{3,20})$/, "as the note in words.mjs says");
    const named = /\d/.test(word) ? [word] : [word, word.replace(/[oieast]/g, (c) => digits[c]), `${word}7`, `${word[0].repeat(4)}${word.slice(1)}`, [...word].join("-")];
    for (const name of [...named, `ada-${word}`, ...(ANYWHERE.includes(word) ? [`x${word}x`, `${word.slice(0, 2)}-${word.slice(2)}`] : [])].filter(fits)) assert.equal(isUnfit(name), true, Buffer.from(name).toString("base64"));
  }
  const short = [...ALONE].filter((word) => /^[a-z]+$/.test(word) && !ANYWHERE.some((one) => word.includes(one)));
  assert.deepEqual(short.filter((word) => !isUnfit(`q${word}q`)).length, short.length);
});

test("the longest names are read quickly", () => {
  const from = performance.now();
  for (let i = 0; i < 100; i++) isUnfit("1l1i1-1a1b1-c1d1-e1f");
  assert.ok(performance.now() - from < 1500, `${performance.now() - from} ms for a hundred`);
});

test("whoever tries such a name hears one sentence, it counts as none of theirs, and who has one keeps it", async () => {
  const s = service(), ada = await household(s, { id: 1, login: "ada-there" });
  for (const name of ["support-team", "Admin1", ANYWHERE[0], "striped-ladder"]) assert.equal(await picks(ada, name), "taken unfit", "as before for older apps, and why");
  assert.deepEqual([s.db.all().handles, s.db.all().picked], [[], []]);
  const b = new Browser(s);
  await b.signIn("/");
  const page = await b.press("/name", { handle: "claude-support", to: "/account" });
  assert.equal(page.status, 409);
  assert.match(page.text, /That name can’t be used\. Pick another one\./);
  assert.equal(await picks(ada, "ada"), "ada");
  assert.equal(await picks(ada, "admin1"), "soon 2026-11-24", "when it is too soon, that comes first");
  s.db.rows("UPDATE people SET handle = 'support-team' WHERE handle = 'ada'"); // picked before there was this list
  s.now += 7 * DAY;
  assert.equal(await picks(ada, "support-team"), "support-team");
  assert.equal((await ada.phone.ask("GET", "/v1/me")).json.handle, "support-team");
});

test("a name is taken away: they get another one, keep their people, and pick the next one at once. Nobody has the old one again", async () => {
  const s = service(), [ada, bob, eve] = [await known(s, "ada", 1), await known(s, "bob", 2), await known(s, "eve", 3)];
  await connect(ada, bob);
  await eve.about("ask", "bob");
  await bob.about("ask", "zoe-nobody");
  does(s, "rename", "@Bob");
  const { handle } = await bob.people();
  assert.match(handle, /^user-[0-9a-f]{8}$/);
  assert.deepEqual([(await ada.people()).people.map((one) => one.name), (await eve.people()).asked, (await ada.computer.ask("people")).json.people[0].name], [[handle], [], handle]);
  assert.ok(!JSON.stringify(s.db.all()).replaceAll("bob-there", "").includes("bob"));
  assert.equal((await bob.phone.ask("GET", "/v1/me")).json.next, null);
  const b = new Browser(s);
  await b.signIn("/", { id: 2, login: "bob-there" });
  for (const at of ["/account", "/name"]) assert.match((await b.open(at)).text, /The user name that you had can’t be used here, so we gave you this one\./, at);
  assert.match((await b.open("/account")).text, /from us, in place of one that can’t be used/);

  assert.equal(await picks(bob, "bob"), "taken");
  assert.equal(await picks(bob, handle.replace(/.$/, (c) => (c === "0" ? "1" : "0"))), "taken unfit");
  assert.equal(await picks(bob, "robert"), "robert", "on the same day as the one before");
  assert.equal(await picks(bob, "bobby"), "soon 2026-11-24", "and from then on as always");
  assert.doesNotMatch((await b.open("/account")).text, /we gave you/);
  s.now += 400 * DAY;
  await s.clears();
  assert.equal(await picks(await household(s, { id: 9, login: "new" }), "bob"), "taken");
});

test("somebody is shut out: no pass, nobody to do with, no new name, and they hear nothing of it from others", async () => {
  const s = service(), [ada, bob, eve] = [await known(s, "ada", 1), await known(s, "bob", 2), await known(s, "eve", 3)];
  await connect(ada, bob);
  await bob.about("ask", "eve");
  does(s, "shut", "bob");
  assert.deepEqual([(await bob.computer.ask("pass")).code, (await ada.computer.ask("pass")).status], ["over", 200]);
  assert.deepEqual([(await ada.people()).people, (await eve.people()).asks, (await bob.people()).people], [[], [], []]);
  assert.equal(await bob.about("ask", "eve"), "asked");
  await eve.about("ask", "bob");
  assert.equal((await bob.phone.ask("POST", "/v1/people/accept", { name: "eve" })).code, "person");
  assert.equal(await bob.about("ask", "eve"), "asked");
  assert.deepEqual([(await eve.people()).asks, (await eve.people()).people], [[], []]);
  s.now += 8 * DAY;
  assert.equal(await picks(bob, "robert"), "taken unfit");
  const b = new Browser(s);
  await b.signIn("/", { id: 2, login: "bob-there" });
  assert.match((await b.open("/account")).text, /This account can’t use Cloud any more\./);
  does(s, "open", "github:2");
  assert.equal((await bob.computer.ask("pass")).status, 200);
  assert.equal(await bob.about("ask", "eve"), "connected");
});

test("the command takes a user name or a number and nothing else, and with a - it only says what it would do", () => {
  for (const [what, who] of [["rename", ""], ["rename", "a'; DROP TABLE people; --"], ["rename", "github:1"], ["shut", "github:1'"], ["shut", "gitlab:1"], ["shut", undefined], ["constructor", "ada"], [undefined, "ada"], ["delete", "ada"]]) assert.equal(sqlFor(what, who), "", `${what} ${who}`);
  assert.equal(execFileSync(process.execPath, [TOOL, "shut", "apple:001234.ab", "-"], { encoding: "utf8" }).trim(), sqlFor("shut", "apple:001234.ab"));
  for (const args of [[], ["rename"], ["rename", "a b", "-"], ["shut", "ada", "now"], ["shut", "ada", "-", "x"]]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8" });
    assert.deepEqual([status, stdout, /^Say rename, shut or open/.test(stderr)], [1, "", true]);
  }
});
