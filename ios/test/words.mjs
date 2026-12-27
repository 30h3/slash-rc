// The words on a card as the iPhone app has them: web/plain.js in JavaScriptCore, compared with the same file here.
import assert from "node:assert/strict";
import * as web from "../../web/plain.js";
import { ask } from "./program.mjs";

const same = (call) => (...args) => {
  const got = ask({ do: "words", call, arguments: JSON.stringify(args) });
  assert.deepEqual(got, JSON.parse(JSON.stringify(web[call](...args))));
  return got;
};
export const describe = same("describe"), gist = same("gist"), inspect = same("inspect"), isDeep = same("isDeep");
