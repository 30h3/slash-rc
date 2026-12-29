// The relay goes by the pass that a computer came with. In that pass's last day the computer comes back with the newest one, quietly: only
// while no phone is connected and nobody pairs. Over real time that takes a day; here it is the decision alone, with stand-ins.
import "./support/home.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Cloud } from "../lib/cloud/cloud.mjs";
import { RelayHost } from "../lib/cloud/host.mjs";

test("in a pass's last day the computer comes back with the newest pass, but not while a phone is on the line or somebody pairs", () => {
  let renewed = 0, again = 0;
  const host = (wanted = true) => ({ wanted, again: () => { again++; } });
  const cloud = (more = {}) => ({ account: { pass: "rc1.new", due: false }, host: host(), taken: { pass: "rc1.old", last: 100 }, now: () => 200, later: 0, tries: 0, pairing: null, renew: async () => { renewed++; }, log() {}, ...more });
  Cloud.prototype.tick.call(cloud());
  assert.equal(again, 1, "a newer pass, and the last day of the one it came with");
  for (const more of [{ taken: { pass: "rc1.new", last: 100 } }, { now: () => 50 }, { pairing: {} }, { host: host(false) }, { taken: null }]) Cloud.prototype.tick.call(cloud(more));
  assert.equal(again, 1, "not with the same pass, before the last day, while somebody pairs, when Cloud isn't wanted, or before it was connected");
  Cloud.prototype.tick.call(cloud({ account: { pass: "rc1.old", due: true } }));
  assert.deepEqual([renewed, again], [1, 1], "first a newer pass");

  const line = { closed: 0, close() { this.closed++; } };
  RelayHost.prototype.again.call({ state: "on", lines: new Map([["a phone", {}]]), line });
  RelayHost.prototype.again.call({ state: "connecting", lines: new Map(), line });
  assert.equal(line.closed, 0, "a phone on the line, or no line yet: it stays as it is");
  const free = { state: "on", lines: new Map(), line };
  RelayHost.prototype.again.call(free);
  assert.deepEqual([line.closed, free.anew], [1, true], "otherwise it hangs up, and the next connection takes the newest pass");
});
