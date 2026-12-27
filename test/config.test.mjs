// config.json: which relay Cloud goes to, and what somebody hears whom it doesn't take.
import { HOME } from "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { why } from "../lib/cloud/host.mjs";
import { loadConfig, PUBLIC, saveConfig } from "../lib/paths.mjs";

const write = (c) => fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify(c));

test("Cloud goes to the public relay, unless config.json names another, and never to half of each", () => {
  const at = () => { const { relay, app, invite } = loadConfig().cloud; return [relay, app, invite]; }, all = [PUBLIC.relay, PUBLIC.app];
  assert.deepEqual(at(), [...all, ""]);
  assert.deepEqual([new URL(PUBLIC.relay).protocol, new URL(PUBLIC.relay).pathname, new URL(PUBLIC.app).protocol, new URL(PUBLIC.app).pathname], ["wss:", "/v1", "https:", "/"]);
  assert.notEqual(new URL(PUBLIC.app).host, new URL(PUBLIC.page).host, "the app has an origin of its own");
  saveConfig("cloud", { invite: "rc1.a.b" });
  assert.deepEqual(at(), [...all, "rc1.a.b"], "an invite doesn't need the addresses");
  const own = { relay: "wss://relay.example.org/v1", app: "https://app.example.org/" };
  write({ cloud: own });
  assert.deepEqual(at(), [own.relay, own.app, ""]);
  write({ cloud: { relay: own.relay } });
  assert.deepEqual(at(), [own.relay, "", ""], "the public app doesn't talk to somebody else's relay");
  write({ cloud: { relay: "" } });
  assert.deepEqual(at(), ["", "", ""], "off");
});

test("a computer that is turned away hears what to do about it", () => {
  const own = "wss://relay.example.org/v1";
  const open = { url: PUBLIC.relay, invite: "" }, theirs = { url: own, invite: "" };
  assert.equal(why(1013, open), "slash-rc Cloud is full right now. This computer tries again by itself.");
  assert.match(why(4430, open), /as many computers from your network as one network may have at a time\. This one tries again by itself\.$/);
  assert.match(why(4403, open), /^slash-rc Cloud isn't taking new computers right now\. This one tries again by itself\. If you have an invite: \S+ cloud invite <code>, in a terminal\.$/);
  assert.equal(why(1013, theirs), "The relay is full right now. Trying again later.");
  assert.match(why(4430, theirs), /as one invite, or one network, may have/);
  assert.match(why(4403, theirs), /^The relay wants an invite, or it is closed for now\. With a code from whoever runs it/);
  for (const url of [own, PUBLIC.relay]) assert.match(why(4403, { url, invite: "rc1.a.b" }), /doesn't take this computer's invite any more, or it is closed/);
  assert.equal(why(1006, open), undefined, "a connection that just broke");
});
