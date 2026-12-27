// config.json: which relay Cloud goes to, and what somebody without an invite is told.
import { HOME } from "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { shut } from "../lib/cloud/host.mjs";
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
  assert.match(shut({ url: PUBLIC.relay, invite: "" }), new RegExp(`by invitation during the beta\\. ${PUBLIC.page} says how .*slash-rc cloud invite <code>$`));
  assert.match(shut({ url: own, invite: "" }), /^The relay wants an invite, or it is closed for now\. With a code from whoever runs it/);
  for (const url of [own, PUBLIC.relay]) assert.match(shut({ url, invite: "rc1.a.b" }), /doesn't take this computer's invite any more, or it is closed/);
});
