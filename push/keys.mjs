#!/usr/bin/env node
// Makes the two secrets of the push service, for `wrangler secret put`. They go from here to there and nowhere else:
//
//   node push/keys.mjs seal | … wrangler secret put SEAL
//   node push/keys.mjs apple --team ABCDE12345 --topic org.example.app production=AuthKey_XXXXXXXXXX.p8 | … wrangler secret put APPLE
//
// seal: a key that phones seal their addresses for. Its public half, which the app is built with, is shown. For a second one beside it,
// `seal 2`, as the secret SEAL_2.
// apple: what Apple knows the service by. A key's file has its id in its name, as Apple gives it out; development= is for apps from Xcode.
import fs from "node:fs";
import path from "node:path";

const fail = (words) => { console.error(words); process.exit(1); };
const [what, ...rest] = process.argv.slice(2);
if (process.stdout.isTTY) fail("This would put a private key on the screen. Send it on, as push/keys.mjs says at its top.");

if (what === "seal") {
  const n = Number(rest[0] ?? 1);
  if (!(Number.isInteger(n) && n >= 1 && n <= 255)) fail("The number of a key is one from 1 to 255.");
  const { privateKey } = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", privateKey);
  console.log(JSON.stringify({ [n]: { kty, crv, x, y, d } }));
  console.error(`For the app: ${n}.${Buffer.concat([Buffer.of(4), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]).toString("base64url")}`);
} else if (what === "apple") {
  const said = { team: "", topic: "" }, keys = {};
  for (let i = 0; i < rest.length; i++) {
    const flag = /^--(team|topic)$/.exec(rest[i])?.[1], file = /^(production|development)=(.+)$/.exec(rest[i]);
    if (flag) said[flag] = rest[++i] || "";
    else if (file) {
      const id = /^AuthKey_([A-Z0-9]{10})\.p8$/.exec(path.basename(file[2]))?.[1];
      if (!id) fail("Keep the name that Apple gave the file: AuthKey_, ten characters, .p8. They are the key's id.");
      keys[file[1]] = { id, key: fs.readFileSync(file[2], "utf8") };
    } else fail(`What is ${rest[i]}?`);
  }
  if (!/^[A-Z0-9]{10}$/.test(said.team) || !/^[A-Za-z0-9.-]+$/.test(said.topic) || !Object.keys(keys).length) fail("It takes --team (ten characters), --topic (the app's id) and a key's file.");
  console.log(JSON.stringify({ ...said, keys }));
} else fail("Say seal or apple.");
