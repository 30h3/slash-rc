// config.json: which relay Cloud goes to, and what somebody hears whom it doesn't take.
import { HOME } from "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { Cloud } from "../lib/cloud/cloud.mjs";
import { why } from "../lib/cloud/host.mjs";
import { PUBLIC } from "../lib/cloud/public.mjs";
import { loadConfig, saveConfig } from "../lib/paths.mjs";

test("Cloud goes nowhere with half an address of one's own, and with none only once slash-rc's own service is open", () => {
  const on = (cloud) => {
    fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify(cloud ? { cloud } : {}));
    return !!new Cloud({ config: loadConfig(), version: "0.0.0", computer: "workbench", page: null, log() {} }).configured;
  };
  const relay = "wss://relay.example.org/v1", app = "https://app.example.org/";
  assert.deepEqual([on({ relay }), on({ app }), on({ relay, invite: "rc1.a.b" }), on({ account: "https://account.example.org" })], [false, false, false, false]);
  const open = PUBLIC !== null; // with nothing of one's own, slash-rc's own service, and its own relay for a pass of one's own
  assert.deepEqual([on(), on({ relay: "", app: "" }), on({ invite: "rc1.a.b" })], [open, open, open]);
  assert.equal(on({ relay, app }), true);
  saveConfig("cloud", { invite: "rc1.a.b" });
  const { cloud } = loadConfig();
  assert.deepEqual([cloud.relay, cloud.app, cloud.account, cloud.invite], [relay, app, "", "rc1.a.b"], "an invite goes to the addresses that are there, and needs no account");
});

test("networks written without the brackets of a list are meant as well", () => {
  const read = (config) => { fs.writeFileSync(path.join(HOME, "config.json"), JSON.stringify(config)); const { pairFrom, allowFrom } = loadConfig(); return [pairFrom, allowFrom]; };
  assert.deepEqual(read({}), [[], []]);
  assert.deepEqual(read({ pairFrom: "192.0.2.0/24 ", allowFrom: ["198.51.100.0/24", "203.0.113.0/24"] }), [["192.0.2.0/24"], ["198.51.100.0/24", "203.0.113.0/24"]]);
  assert.deepEqual(read({ pairFrom: "192.0.2.0/24, 100.64.0.0/10", allowFrom: ["198.51.100.0/24,203.0.113.0/24,"] }), [["192.0.2.0/24", "100.64.0.0/10"], ["198.51.100.0/24", "203.0.113.0/24"]]);
  assert.deepEqual(read({ pairFrom: "", allowFrom: null }), [[], []]);
  assert.deepEqual(read({ pairFrom: [7, "192.0.2.0/24"], allowFrom: {} }), [["192.0.2.0/24"], []], "what is no text can't be a network");
});

test("a computer that is turned away hears what to do about it", () => {
  assert.equal(why(1013, { invite: "" }), "The relay is full right now. Trying again later.");
  assert.match(why(4430, { invite: "" }), /as one invite, or one network, may have/);
  assert.match(why(4403, { invite: "" }), /^The relay wants an invite, or it is closed for now\. With a code from whoever runs it, in a terminal: \S+ cloud invite <code>$/);
  assert.match(why(4403, { invite: "rc1.a.b" }), /doesn't take this computer's invite any more, or it is closed/);
  assert.equal(why(1006, { invite: "" }), undefined, "a connection that just broke");
});
