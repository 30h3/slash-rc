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
const kept = (got, here) => { assert.equal(got, here); return got; };
export const outcome = (how, by, app) => kept(ask({ do: "outcome", how, by, app }), words.outcome(how, by, app));
export const wentOn = (who, after) => kept(ask({ do: "went on", who, after }), words.wentOn(who, after));
export const VERDICT = words.VERDICT; // phone.test.mjs compares what it matches
export const describe = same("describe"), gist = same("gist"), inspect = same("inspect"), isDeep = same("isDeep");
