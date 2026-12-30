// The words on a card as the iPhone app has them: web/plain.js and web/words.js in JavaScriptCore, compared with the same files here.
import assert from "node:assert/strict";
import * as web from "../../web/plain.js";
import * as words from "../../web/words.js";
import { ask } from "./program.mjs";

const same = (call) => (...args) => {
  const got = ask({ do: "words", call, arguments: JSON.stringify(args) });
  assert.deepEqual(got, JSON.parse(JSON.stringify(web[call](...args))));
  return got;
};
const kept = (got, here) => { assert.deepEqual(got, JSON.parse(JSON.stringify(here))); return got; };
export const outcome = (how, by, app) => kept(ask({ do: "outcome", how, by, app }), words.outcome(how, by, app));
export const wentOn = (who, after) => kept(ask({ do: "went on", who, after }), words.wentOn(who, after));
export const steps = (calls, open) => kept(ask({ do: "steps", calls, open }), words.steps(calls, open));
export const thought = (begins, open) => kept(ask({ do: "thought", begins, open }), words.thought(begins, open));
export const atWork = (live, who) => kept(ask({ do: "at work", ...live, who }), words.atWork(live, who));
export const lasted = (ms) => kept(ask({ do: "lasted", ms }), words.lasted(ms));
export const atDoor = (end, code, { account, ...about } = {}) => kept(ask({ do: "why at the door", end, code, account, about }), words.atDoor(end, code, { account, ...about }));
export const VERDICT = words.VERDICT; // phone.test.mjs compares what it matches
export const describe = same("describe"), gist = same("gist"), inspect = same("inspect"), isDeep = same("isDeep");
