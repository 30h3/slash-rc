// The web app's copy of a session, next to the iPhone app's: the two have to make the same of everything the computer sends.
import assert from "node:assert/strict";
import { SessionView as Web } from "../../web/sync.js";
import { CHANGE } from "./link.mjs?lan";
import { ask, playing } from "./program.mjs";

const sorted = (change) => ({ ...change, del: change.del.toSorted() }); // what goes, goes in any order

export class SessionView extends Web {
  steps = [];

  apply(msg) {
    const change = super.apply(msg);
    if (msg[CHANGE]) assert.deepEqual(sorted(msg[CHANGE]), sorted(change));
    else if (!playing()) assert.deepEqual(sorted(this.other({ apply: msg })), sorted(change));
    return change;
  }

  prepend(page) {
    const put = super.prepend(page);
    if (!playing()) this.other({ prepend: page });
    return put;
  }

  // Without a phone in the test there is time to ask at once. The other copy is made again each time, of all there was.
  other(step) {
    this.steps.push(structuredClone(step));
    const { change, ...is } = ask({ do: "copy", steps: this.steps });
    assert.deepEqual(is, { mark: { ...this.mark, sid: "s" }, older: this.older || "none", first: this.first === Infinity ? null : this.first, records: [...this.recs.values()].sort((a, b) => a.o - b.o) });
    return change;
  }
}
