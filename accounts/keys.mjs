#!/usr/bin/env node
// Makes the three secrets of the account service, for `wrangler secret put`. They go from here to there and nowhere else:
//
//   node accounts/keys.mjs seal | … wrangler secret put SEAL
//   node accounts/keys.mjs sign | … wrangler secret put SIGN
//   pbpaste | node accounts/keys.mjs github CLIENT_ID | … wrangler secret put GITHUB
//
// seal: closes what somebody takes along to GitHub and back. A new one at any time: whoever is signing in just then has to begin again.
// sign: signs the passes that the relay lets computers in by. Its public half is shown, for the relay's INVITE_PUBLIC_KEY.
// github: the client secret that GitHub shows once, from the clipboard or typed in, where it isn't shown.
import { toB64u } from "../web/encode.js";

const fail = (words) => { console.error(words); process.exit(1); };
const [what, id = ""] = process.argv.slice(2);
if (process.stdout.isTTY) fail("This would put a secret on the screen. Send it on, as accounts/keys.mjs says at its top.");

// One line, without showing it while it's typed.
async function line(words) {
  const { stdin } = process;
  if (stdin.isTTY) { process.stderr.write(words); stdin.setRawMode(true); }
  let text = "";
  for await (const part of stdin.setEncoding("utf8")) {
    text += part;
    if (/\x03/.test(part)) fail("");
    if (/[\r\n\x04]/.test(part)) break;
  }
  if (stdin.isTTY) { stdin.setRawMode(false); process.stderr.write("\n"); }
  return text.split(/[\r\n\x04]/)[0].trim();
}

if (what === "seal") console.log(toB64u(crypto.getRandomValues(new Uint8Array(32))));
else if (what === "sign") {
  const { kty, crv, x, d } = await crypto.subtle.exportKey("jwk", (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])).privateKey);
  console.log(JSON.stringify({ kty, crv, x, d }));
  console.error(`For the relay: ${x}`);
} else if (what === "github") {
  if (!/^[A-Za-z0-9._-]{10,60}$/.test(id)) fail("It takes the client ID, as GitHub shows it: node accounts/keys.mjs github CLIENT_ID");
  const secret = await line("The client secret (it isn't shown): ");
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(secret)) fail("That isn't a client secret. Copy it at GitHub, and nothing else.");
  console.log(JSON.stringify({ id, secret }));
  process.exit(0);
} else fail("Say seal, sign or github.");
