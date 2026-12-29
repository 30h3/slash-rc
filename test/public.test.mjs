// slash-rc's own service for Cloud, before and after it opens: which addresses count, what people are told, and that a pass doesn't show.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { inspect } from "node:util";
import { PUBLIC, notSetUp, places } from "../lib/cloud/public.mjs";
import { P, loadConfig } from "../lib/paths.mjs";
import { outOfReach } from "../lib/where.mjs";

const OPEN = { relay: "wss://relay.example.org/v1", app: "https://app.example.org/", account: "https://account.example.org" };
const MINE = { relay: "wss://relay.example.net/v1", app: "https://app.example.net/" }, PASS = "rc1.a-made-up-pass.for-this-test";

test("while it isn't open there are no addresses but one's own, and the code says so", () => {
  assert.ok(PUBLIC === null || (Object.keys(PUBLIC).join() === "relay,app,account" && /^wss:/.test(PUBLIC.relay) && /^https:/.test(PUBLIC.app + PUBLIC.account)), "opening day changes this, and nothing else in lib/");
  assert.deepEqual({ ...places({}, null) }, { relay: "", app: "", account: "" });
  assert.deepEqual({ ...places(MINE, null) }, { ...MINE, account: "" });
});

test("once it's open, addresses of one's own count whole, and a pass of one's own needs no account", () => {
  assert.deepEqual({ ...places({}, OPEN) }, OPEN);
  assert.deepEqual({ ...places(MINE, OPEN) }, { ...MINE, account: "" }, "never somebody's own relay with this account service");
  assert.deepEqual({ ...places({ account: "https://account.example.net" }, OPEN) }, { relay: "", app: "", account: "https://account.example.net" }, "half of one's own is not set up, and not ours either");
  const own = places({ invite: PASS }, OPEN);
  assert.deepEqual([own.relay, own.app, own.account, own.invite], [OPEN.relay, OPEN.app, "", PASS], "with a pass of one's own nobody is asked to sign in");
  assert.deepEqual([places({ ...MINE, invite: PASS }, OPEN).invite, places({ ...MINE, invite: PASS }, OPEN).account], [PASS, ""]);
});

test("a pass is there to be used, not shown: the config printed or turned into JSON has none", () => {
  fs.mkdirSync(path.dirname(P.config), { recursive: true });
  fs.writeFileSync(P.config, JSON.stringify({ cloud: { ...MINE, invite: PASS } }));
  const config = loadConfig();
  assert.equal(config.cloud.invite, PASS);
  assert.equal(config.cloud.relay, MINE.relay);
  for (const shown of [JSON.stringify(config), inspect(config, { depth: 9 }), String(Object.values(config.cloud)), JSON.stringify({ ...config.cloud })]) assert.ok(!shown.includes("made-up-pass"), shown.slice(0, 80));
});

test("where Cloud isn't set up, people hear why, before it opens and after", () => {
  assert.match(notSetUp(null), /there is no public service yet/);
  assert.match(notSetUp(OPEN), /has addresses of its own, and not all that it takes/);
  assert.doesNotMatch(notSetUp(OPEN), /no public service/);
  const before = outOfReach("server", "/slash-rc", { open: null }), after = outOfReach("server", "/slash-rc", { open: OPEN });
  assert.match(before.at(-2), /which has no public service yet\.$/);
  assert.match(after.at(-2), /its addresses in config\.json aren't complete\.$/);
});

test("on a rented server, once Cloud works without setting anything up, /slash-rc names it first", () => {
  const lines = outOfReach("server", "/slash-rc", { cloud: !!places({}, OPEN).relay, open: OPEN });
  assert.equal(lines[1], "What works from here:");
  assert.match(lines[2], /^- \/slash-rc cloud: /);
  assert.ok(!lines.some((line) => /Not from here/.test(line)));
});
