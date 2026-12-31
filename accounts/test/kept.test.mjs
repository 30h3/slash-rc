// What is kept, what never is, and that nothing is ever half done.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { fingerprint } from "../../lib/cloud/proof.mjs";
import { APP, DAY, household, known, random, service } from "./support.mjs";

const id = () => crypto.randomBytes(16).toString("base64url");

// A person with everything that this service knows: a browser, a phone, the web app, computers by both ways, things begun and not finished, and a phone at the
// door to which a computer has come.
async function life(s) {
  const secrets = new Set(), b = s.browser(), phone = s.phone(), first = s.computer(), second = s.computer(), third = s.computer();
  const note = (...all) => { for (const one of all) secrets.add(one); };
  await b.signIn("/");
  note(b.cookies["__Host-in"], b.cookies["__Host-way"]);
  const verifier = random(), { code } = await phone.code(undefined, verifier);
  note(code, verifier);
  phone.token = (await s.api("POST", "/v1/signin", { code, verifier })).json.token;
  note(phone.token);
  const claim = await phone.claim(), open = await phone.claim();
  note(claim, open);
  note((await first.ask("computers", { claim })).json.pass);
  const link = await second.link(), waits = await third.link();
  note(link.slice(5), waits.slice(5));
  await b.press(link);
  note((await second.ask("pass")).json.pass);
  const unused = await phone.code();
  note(unused.code, unused.verifier);
  const app = s.webApp(), door = id(), visit = id();
  await app.signIn();
  note(JSON.parse(app.kept.get("slash-rc.account")).token);
  await app.account.ask("doors", { door });
  await first.visits({ say: [[door, visit, 0, "what-only-the-two-can-read".padEnd(44, "_")]], have: [], wait: 0 });
  await app.account.ask("doors/talk", { door, say: [[visit, 0, "neither-can-this-be-read"]], have: [], wait: 0 });
  return { b, phone, app, computers: [first, second, third], secrets };
}
const LIFE = { people: 1, computers: 2, signins: 3, once: 8, doors: 1, handles: 0, picked: 0, requests: 0, refused: 0, connected: 0, blocked: 0 };
const ALONE = { handles: 0, picked: 0, requests: 0, refused: 0, connected: 0, blocked: 0 };

test("after a whole life there is only what the page says, and no secret, address or email", async () => {
  const s = service();
  s.from = "2001:db8:77::1";
  const { secrets, computers } = await life(s), all = s.db.all(), text = JSON.stringify(all);
  assert.deepEqual(Object.fromEntries(Object.entries(all).map(([table, rows]) => [table, rows.length])), LIFE);
  for (const secret of [...secrets, s.env.SEAL, s.env.TICKET, JSON.parse(s.env.SIGN).d, JSON.parse(s.env.GITHUB).secret]) assert.ok(!text.includes(secret), "a secret is kept");
  for (const word of ["gho_", "ghr_", "mona", "Mona", "example.org", "Somewhere", "2001:", "db8:", "192.0.2"]) assert.ok(!text.includes(word), word); // with the colon, as no random text has it
  const today = Math.floor(s.now / DAY);
  for (const table of ["people", "computers", "signins"]) for (const row of all[table]) for (const day of ["since", "last"]) assert.equal(row[day], today, `${table}.${day} is a day, and no finer`);
  assert.deepEqual(all.once.map((row) => [row.what, row.data !== null, row.person !== null]).sort(), [["ask", false, true], ["claim", false, true], ["code", true, true], ["state", false, false], ["state", false, false], ["state", false, false], ["state", false, false], ["used", false, true]]);
  assert.ok([...all.once, ...all.doors].every((row) => row.until <= s.now + 600));
  assert.deepEqual(Object.values(JSON.parse(all.doors[0].visits)).map((one) => one.by), [computers[0].key]);
  assert.deepEqual(all.computers.map((row) => row.key).sort(), computers.slice(0, 2).map((c) => c.key).sort());
});

test("the page about what is kept leaves out no column", async () => {
  const s = service(), { b, phone } = await life(s);
  await phone.ask("POST", "/v1/handle", { handle: "octo-cat" });
  const page = (await b.open("/")).text, list = /<dl>([\s\S]*?)<\/dl>[\s\S]*?<\/p>/.exec(page)[0], [me] = s.db.rows("SELECT * FROM people");
  // Every column, with the words that tell of it. `id` and `person` say which rows belong together, `until` in people is shown once there is one.
  const TOLD = {
    "people.id": null, "people.by": "From GitHub", "people.who": "583231", "people.name": "octocat", "people.ticket": me.ticket, "people.since": "November 17, 2026", "people.handle": "@octo-cat", "people.named": "picked on November 17, 2026", "people.last": "Today", "people.until": null,
    "computers.key": "A key that it made for this account", "computers.person": null, "computers.since": "the day it was added", "computers.last": "the day it was last used",
    "signins.hash": "a fingerprint of its secret", "signins.person": null, "signins.what": "Browser, iPhone or web app", "signins.since": "its first", "signins.last": "its last day",
    "once.hash": "Links and codes", "once.what": "Links and codes", "once.person": null, "once.data": "Links and codes", "once.until": "For 20 minutes at most",
    "doors.id": null, "doors.signin": "While one of your devices lets in another", "doors.until": "For 20 minutes at most",
    "doors.owner": "at whose computers a guest’s phone waits", "doors.gone": null, "doors.news": null, "doors.visits": "what the two say to each other, which we can’t read",
    "handles.hash": "Names that you had before, for 90 days, as fingerprints", "handles.person": null, "handles.until": "for 90 days",
    "requests.person": null, "requests.name": "by which name", "requests.other": "have asked or been asked", "requests.open": "said no", "requests.since": "since which day",
    "picked.mark": "with a fingerprint of you", "picked.day": "The days on which you picked them",
    "refused.person": null, "refused.mark": "a fingerprint of them", "refused.until": "If you said no, that, for 30 days",
    "connected.person": null, "connected.other": "That you’re connected", "connected.id": "a random number, by which your computers know it", "connected.since": "since which day",
    "blocked.person": null, "blocked.id": null, "blocked.mark": "a fingerprint of them, which holds also after they sign up again", "blocked.other": "or blocked them", "blocked.name": "by which name", "blocked.since": "since which day",
  };
  const columns = Object.keys(LIFE).flatMap((table) => s.db.rows(`SELECT name FROM pragma_table_info('${table}')`).map(({ name }) => `${table}.${name}`));
  assert.deepEqual(columns.sort(), Object.keys(TOLD).sort());
  assert.deepEqual(s.db.rows("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name).sort(), Object.keys(LIFE).sort());
  for (const words of Object.values(TOLD).filter(Boolean)) assert.ok(list.includes(words), words);
  assert.ok(list.includes("Cloudflare runs this service and keeps logs of its own, with internet addresses, for up to 31 days."), "and what Cloudflare keeps");
  assert.ok(list.includes("A number that stands for you there; only we can tell whose it is"), "a ticket isn't random");
});

test("deleting takes everything of somebody's with it at once, and nothing of anybody else's", async () => {
  for (const way of ["browser", "phone"]) {
    const s = service(), other = await household(s, { id: 7, login: "somebody" }), before = JSON.stringify([s.db.rows("SELECT * FROM people"), s.db.rows("SELECT * FROM computers"), s.db.rows("SELECT * FROM signins")]);
    s.github.person = { id: 583231, login: "octocat" };
    const { b, phone } = await life(s), [mine] = s.db.rows("SELECT id FROM people WHERE name = 'octocat'"), used = s.db.rows("SELECT hash FROM once WHERE person <> ?", mine.id);
    assert.equal(s.db.all().once.filter((row) => row.person === mine.id).length, 4);
    if (way === "phone") assert.equal((await phone.ask("DELETE", "/v1/me")).status, 204);
    else {
      assert.equal((await b.open("/delete")).title, "Delete your account?");
      assert.equal(s.db.rows("SELECT * FROM people").length, 2, "the question alone deletes nothing");
      assert.equal((await b.press("/delete")).title, "Your account is deleted");
      assert.equal(b.cookies["__Host-in"], undefined);
    }
    assert.equal(JSON.stringify([s.db.rows("SELECT * FROM people"), s.db.rows("SELECT * FROM computers"), s.db.rows("SELECT * FROM signins")]), before);
    assert.ok(!JSON.stringify(s.db.all()).includes(mine.id));
    assert.deepEqual(s.db.rows("SELECT hash FROM once WHERE person IS NOT NULL"), used);
    assert.deepEqual(s.db.all().doors, []);
    assert.equal((await b.press("/delete")).title, "Sign in", "a second time there is nothing to delete");
    s.now += 600;
    await s.clears();
    assert.deepEqual(s.db.rows("SELECT * FROM once"), []);
    assert.equal((await other.computer.ask("pass")).status, 200);
    const again = await s.browser().signIn("/", { id: 583231, login: "octocat" });
    assert.match(again.text, /None yet\./, "who comes back begins anew");
  }
});

test("no answer, address, error or log has a secret in it that it doesn't hand out", async () => {
  const s = service(), logged = [], real = {};
  for (const name of ["log", "error", "warn", "info", "debug"]) { real[name] = console[name]; console[name] = (...all) => logged.push(all); }
  try {
    const { b, phone, computers, secrets } = await life(s);
    s.db.fails = () => true;
    for (const path of ["/", "/delete"]) assert.equal((await b.open(path)).status, 503);
    for (const press of ["/signout", "/delete", "/signout/others"]) assert.equal((await b.press(press)).title, "That didn’t work");
    assert.equal((await phone.ask("GET", "/v1/me")).code, "later");
    assert.equal((await computers[0].ask("pass")).code, "later");
    s.db.fails = null;
    const handsOut = { "/v1/signin": 1, "/v1/claims": 1, "/v1/computers": 1, "/v1/asks": 1, "/v1/pass": 1 };
    for (const { path, headers, text } of s.said) {
      const where = path.split("?")[0], own = path.split("/")[2]?.split("?")[0];
      for (const secret of [...secrets, s.env.SEAL, JSON.parse(s.env.SIGN).d, JSON.parse(s.env.GITHUB).secret, "gho_", "ghr_", "mona@", "192.0.2.10"]) {
        if (secret === own) continue; // a computer's link, on its own page
        if (!handsOut[where]) assert.ok(!text.includes(secret), `in what ${where} says`);
        assert.ok(!headers.split("\n").some((line) => line.includes(secret) && !/^set-cookie: __Host-(in|way)=/.test(line) && !(where === "/in/github/back" && (line === `location: ${APP}?code=${secret}` || line === `location: https://app.example.invalid/#in=${secret}`)) && line !== `location: /add/${secret}`), `in a header of ${where}`);
      }
    }
    for (const { text, status } of s.said) if (status >= 400) assert.doesNotMatch(text, /D1|SQL|SELECT|at .*\.mjs/, "nor what went wrong inside");
  } finally { Object.assign(console, real); }
  assert.deepEqual(logged, [], "it logs nothing at all");
  assert.ok(s.said.length > 20);
});

test("what has run out goes within ten minutes, and once a day what nobody has used for long: sign-ins, and after a year computers and accounts", async () => {
  const s = service(), tables = () => Object.fromEntries(Object.entries(s.db.all()).map(([table, rows]) => [table, rows.length])), day = Math.floor(s.now / DAY);
  const { phone, computers } = await life(s);
  await s.clears();
  assert.deepEqual(tables(), LIFE, "nothing goes too early");
  s.now += 600;
  await s.clears();
  const NOBODY = { doors: 0, ...ALONE };
  assert.deepEqual(tables(), { ...LIFE, once: 0, ...NOBODY });
  s.now = (day + 29) * DAY; await s.clears();
  assert.equal(tables().signins, 3);
  s.now = (day + 29) * DAY + 86000; await s.clears();
  assert.equal(tables().signins, 3);
  s.now = (day + 30) * DAY; await s.clears();
  assert.equal(tables().signins, 2, "the browser's");
  s.now += 180 * DAY + 600; await s.clears();
  assert.equal(tables().signins, 2, "only the first time in a day");
  s.now = (day + 30) * DAY;
  await computers[0].ask("pass");
  s.now = (day + 180) * DAY; await s.clears();
  assert.equal(tables().signins, 0, "the apps'");
  s.now = (day + 364) * DAY; await s.clears();
  assert.equal(tables().computers, 2);
  s.now = (day + 365) * DAY; await s.clears();
  assert.deepEqual(tables(), { people: 1, computers: 1, signins: 0, once: 0, ...NOBODY }, "the computer that never came back; the account was used later than that");
  s.now = (day + 30 + 364) * DAY; await s.clears();
  assert.equal(tables().people, 1);
  s.db.rows("UPDATE people SET until = ?", day + 400);
  s.now = (day + 400) * DAY; await s.clears();
  assert.deepEqual(tables(), { people: 1, computers: 0, signins: 0, once: 0, ...NOBODY }, "it stays while there is time left in it");
  s.now = (day + 401) * DAY; await s.clears();
  assert.equal(tables().people, 0);
  assert.equal((await phone.ask("GET", "/v1/me")).status, 401);
});

test("a database that fails at any point leaves nothing half done, and the same request works afterwards", async () => {
  const twenty = async (s) => { const home = await household(s); for (let i = 1; i < 19; i++) await s.computer().ask("computers", { claim: await home.phone.claim() }); return home; };
  // A phone at a door to which a computer has come, and more that wait.
  const door = async (s) => {
    const home = await household(s), at = id(), visit = id();
    for (let n = 0; n < 4; n++) { const one = s.phone(); await one.signIn(); await one.ask("POST", "/v1/doors", { door: id() }); }
    await home.phone.ask("POST", "/v1/doors", { door: at });
    await home.computer.visits({ say: [[at, visit, 0, "x".repeat(44)]], have: [], wait: 0 });
    return { ...home, at, visit, talks: (say) => home.phone.ask("POST", "/v1/doors/talk", { door: at, say, have: [], wait: 0 }) };
  };
  // Ada and Bob: strangers, or Ada has asked, or they are connected and Bob's phone waits at Ada's door.
  const two = async (s, how) => {
    const ada = await known(s, "ada", 1), bob = await known(s, "bob", 2);
    if (how) await ada.about("ask", "bob");
    if (how === "guest") { await bob.about("accept", "ada"); await bob.phone.ask("POST", "/v1/doors", { door: id(), of: "ada", as: "bob" }); }
    return { ada, bob };
  };
  // Each prepares something, and gives the one request that is then tried with the database failing, and whether that went well.
  const STEPS = {
    "a sign-in in a browser": async (s) => { const b = s.browser(); return async () => (await b.signIn("/")).title === "Your account"; },
    "a sign-in for the app": async (s) => { const code = await s.phone().code(); return async () => (await s.api("POST", "/v1/signin", code)).status === 200; },
    "a sign-in for the web app": async (s) => { const app = s.webApp(), { hash } = new URL(await app.goes()); return async () => (await app.account.finish(hash).catch(() => ({}))).name === "octocat"; },
    "waiting at a door": async (s) => { await door(s); const one = s.phone(), at = id(); await one.signIn(); await one.ask("POST", "/v1/doors", { door: id() }); return async () => (await one.ask("POST", "/v1/doors", { door: at })).status === 204; },
    "coming to a door": async (s) => { const { computer, at } = await door(s), say = [id(), id()].map((visit) => [at, visit, 0, "x".repeat(44)]); return async () => { const { gone, full } = (await computer.visits({ say, have: say.map(([, visit]) => [at, visit, 0]), wait: 0 })).json; return gone?.length + full?.length === 0; }; },
    "what a phone says at its door": async (s) => { const { talks, visit } = await door(s); return async () => (await talks([[visit, 0, "x"], [visit, 1, "y"]])).json.said?.length === 1; },
    "leaving a door": async (s) => { const { phone, at } = await door(s); return async () => (await phone.ask("POST", "/v1/doors/leave", { door: at })).status === 204; },
    "leaving a door with a last word": async (s) => { const { phone, at, visit } = await door(s); return async () => (await phone.ask("POST", "/v1/doors/leave", { door: at, say: [[visit, 0, "bye"]] })).status === 204; },
    "a claim": async (s) => { const { phone } = await household(s); return async () => (await phone.ask("POST", "/v1/claims")).status === 200; },
    "a computer by its claim": async (s) => { const { phone } = await twenty(s), claim = await phone.claim(), c = s.computer(); await c.link(); return async () => (await c.ask("computers", { claim })).status === 200; },
    "a yes": async (s) => { await twenty(s); const b = s.browser(), c = s.computer(), link = await c.link(); await c.link(); await b.signIn("/"); return async () => (await b.press(link)).title === "Your computer is in"; },
    "a no": async (s) => { const b = s.browser(), link = await s.computer().link(); await b.signIn("/"); return async () => (await b.press(`${link}/no`)).title === "Nothing was added"; },
    "a pass": async (s) => { const { computer } = await household(s); return async () => (await computer.ask("pass")).status === 200; },
    "taking a computer out": async (s) => { const { computer } = await household(s), b = s.browser(); await b.signIn("/"); return async () => /None yet/.test((await b.press("/computers/remove", { key: computer.key })).text); },
    "signing out": async (s) => { const b = s.browser(); await b.signIn("/"); return async () => (await b.press("/signout")).title === "Sign in"; },
    "signing out everywhere else": async (s) => { const { phone } = await household(s), b = s.browser(); await phone.claim(); await b.signIn("/"); return async () => { const page = await b.press("/signout/others"); return page.title === "Your account" && !page.text.includes("everywhere else"); }; },
    "the app signing out": async (s) => { const { phone } = await household(s); await phone.claim(); return async () => (await phone.ask("POST", "/v1/signout")).status === 204; },
    "deleting in a browser": async (s) => { await household(s); const b = s.browser(); await b.signIn("/"); return async () => (await b.press("/delete")).title === "Your account is deleted"; },
    "deleting in the app": async (s) => { const { phone } = await household(s); return async () => (await phone.ask("DELETE", "/v1/me")).status === 204; },
    "picking a user name": async (s) => { const { phone } = await household(s); return async () => (await phone.ask("POST", "/v1/handle", { handle: "ada" })).status === 200; },
    "another user name, with a guest at the door": async (s) => { const { ada, bob } = await two(s, "guest"); s.now += 7 * DAY; await bob.phone.ask("POST", "/v1/doors", { door: id(), of: "ada", as: "bob" }); return async () => (await ada.phone.ask("POST", "/v1/handle", { handle: "ada-l" })).status === 200; },
    "asking somebody": async (s) => { const { ada } = await two(s); return async () => await ada.about("ask", "bob") === "asked"; },
    "asking somebody who has asked": async (s) => { const { ada, bob } = await two(s); await bob.about("ask", "ada"); return async () => await ada.about("ask", "bob") === "connected"; },
    "accepting": async (s) => { const { ada, bob } = await two(s, "asked"); return async () => await bob.about("accept", "ada") === "done" && (await ada.people()).people?.length === 1; },
    "declining": async (s) => { const { bob } = await two(s, "asked"); return async () => await bob.about("decline", "ada") === "done"; },
    "taking a request back": async (s) => { const { ada } = await two(s, "asked"); return async () => await ada.about("cancel", "bob") === "done"; },
    "asking somebody who has said no": async (s) => { const { ada, bob } = await two(s, "asked"); await bob.about("decline", "ada"); await ada.about("cancel", "bob"); return async () => await ada.about("ask", "bob") === "asked"; },
    "ending it": async (s) => { const { ada } = await two(s, "guest"); return async () => await ada.about("end", "bob") === "done"; },
    "blocking": async (s) => { const { ada } = await two(s, "guest"); return async () => await ada.about("block", "bob") === "done"; },
    "unblocking": async (s) => { const { ada } = await two(s, "guest"); await ada.about("block", "bob"); return async () => await ada.about("unblock", "bob") === "done"; },
    "a guest at the door": async (s) => { const { bob } = await two(s, "guest"); return async () => (await bob.phone.ask("POST", "/v1/doors", { door: id(), of: "ada", as: "bob" })).status === 204; },
    "deleting with people around": async (s) => { const { ada } = await two(s, "guest"); return async () => (await ada.phone.ask("DELETE", "/v1/me")).status === 204; },
    "the clearing up": async (s) => { await life(s); s.now = (Math.floor(s.now / DAY) + 400) * DAY; return async () => { try { await s.clears(); return s.db.rows("SELECT * FROM people").length === 0; } catch { return false; } }; },
  };
  for (const [name, prepare] of Object.entries(STEPS)) {
    let failed = 0;
    for (let at = 0; ; at++) {
      const s = service(), step = await prepare(s), before = JSON.stringify(s.db.all());
      s.db.count = 0;
      s.db.fails = (sql, n) => n === at;
      const went = await step(), hit = s.db.count > at;
      s.db.fails = null;
      if (!hit) { assert.equal(went, true, name); break; }
      failed++;
      // What a page only looks up afterwards may fail once the change itself is done. Then all of it is done.
      if (JSON.stringify(s.db.all()) === before) assert.equal(await step(), true, `${name}, after failing at statement ${at}`);
      else {
        const done = JSON.stringify(s.db.all()), clean = service(), same = await prepare(clean);
        await same();
        const shape = (db) => Object.entries(db.all()).map(([table, rows]) => [table, rows.length, rows.map((r) => r.what ?? "").sort().join()]);
        assert.deepEqual(shape(s.db), shape(clean.db), `${name} is half done after failing at statement ${at}: ${done}`);
      }
    }
    assert.ok(failed > 0, `${name} never came to the database`);
  }
});

test("whoever is in gets a pass also when the database takes nothing more for today", async () => {
  const s = service(), { computer, phone } = await household(s), b = s.browser();
  await b.signIn("/");
  s.now += DAY;
  s.db.fails = (sql) => !sql.startsWith("SELECT");
  assert.equal((await computer.ask("pass")).status, 200);
  assert.deepEqual(s.db.rows("SELECT last FROM computers"), [{ last: Math.floor(s.now / DAY) - 1 }], "and the day is left as it was");
  assert.equal((await computer.ask("asks")).status, 200, "a link needs nothing written either");
  assert.equal((await phone.ask("GET", "/v1/me")).status, 200);
  assert.equal((await b.open("/")).title, "Your account");
  assert.equal((await phone.ask("POST", "/v1/claims")).code, "later");
});

test("an answer that is lost after everything was done costs nobody their computer", async () => {
  const s = service(), { phone } = await household(s), computer = s.computer(), claim = await phone.claim();
  s.db.lost = true;
  assert.equal((await computer.ask("computers", { claim })).code, "later");
  s.db.lost = false;
  assert.equal((await computer.ask("computers", { claim })).status, 200, "it asks again with the same claim, and is in");
  assert.equal((await computer.ask("pass")).status, 200);
  assert.equal((await s.computer().ask("computers", { claim })).code, "claim", "which has done its work, for anybody else");
});

test("no value is ever part of a query's text, and each query is the same every time", async () => {
  const s = service();
  await life(s);
  const queries = new Set(s.db.queries);
  s.now += DAY;
  s.github.person = { id: 99, login: "someone-else" };
  await life(s);
  assert.deepEqual([...s.db.queries].filter((sql) => !queries.has(sql) && !/SET last/.test(sql)), []);
  for (const sql of queries) assert.doesNotMatch(sql, /octocat|583231|"/);
});

test("a fingerprint is SHA-256, as text that fits in a link", async () => {
  assert.equal(await fingerprint("abc"), crypto.createHash("sha256").update("abc").digest("base64url"));
});
