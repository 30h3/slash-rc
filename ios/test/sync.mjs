// The web app's copy of a session, next to the iPhone app's: the two have to make the same of everything the computer sends.
import assert from "node:assert/strict";
import { SessionView as Web } from "../../web/sync.js";
import { CHANGE } from "./link.mjs?lan";

const sorted = (change) => ({ ...change, del: change.del.toSorted() }); // what goes, goes in any order

export class SessionView extends Web {
  apply(msg) {
    const change = super.apply(msg);
    if (msg[CHANGE]) assert.deepEqual(sorted(msg[CHANGE]), sorted(change));
    return change;
  }
}
