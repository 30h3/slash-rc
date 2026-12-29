#!/usr/bin/env node
// Makes the four secrets of the account service and hands each straight to Cloudflare. Nobody gets to see them, also not whoever types this:
//
//   node accounts/keys.mjs seal      closes what somebody takes along to GitHub and back, and the links that computers show
//   node accounts/keys.mjs sign      signs the passes that the relay lets computers in by. Shows its public half, for the relay
//   node accounts/keys.mjs ticket    makes the number that stands for somebody in their passes
//   node accounts/keys.mjs github    asks for the client ID and the client secret that GitHub shows
//
// It does that only in a terminal. Anywhere else it stops: an AI tool that ran it would have the secret in its transcript. With a - after the name it
// prints the secret instead, wherever that goes, as in `node accounts/keys.mjs seal - | …`.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { toB64u } from "../web/encode.js";

const fail = (words) => { console.error(words); process.exit(1); };
const [what, more, extra] = process.argv.slice(2), { stdin, stdout, stderr } = process, print = more === "-";

// One line of what is typed or comes in. A secret isn't shown.
let rest = "";
async function line(words, secret) {
  if (stdin.isTTY) stderr.write(words);
  stdin.setRawMode?.(secret);
  while (!/[\r\n\x04]/.test(rest)) {
    const part = await new Promise((done) => { stdin.setEncoding("utf8").once("data", done).once("end", () => done("\n")).resume(); });
    if (part.includes("\x03")) { stdin.setRawMode?.(false); fail(""); }
    rest += part;
  }
  stdin.pause().removeAllListeners("end");
  if (secret && stdin.isTTY) { stdin.setRawMode(false); stderr.write("\n"); }
  const [found] = rest.split(/[\r\n\x04]/);
  rest = rest.slice(found.length).replace(/^\r?\n|^[\r\x04]/, "");
  return found.trim();
}

function hand(name, value) {
  if (print) { stdout.write(`${value}\n`); return true; }
  const wrangler = fileURLToPath(new URL("../site/cloudflare/node_modules/.bin/wrangler", import.meta.url));
  if (!fs.existsSync(wrangler)) fail("Cloudflare's tool isn't here yet: npm ci --prefix site/cloudflare");
  const { status } = spawnSync(wrangler, ["secret", "put", name], { cwd: fileURLToPath(new URL(".", import.meta.url)), input: value, stdio: ["pipe", "inherit", "inherit"] });
  process.exitCode = status ?? 1;
  return status === 0;
}

if ((more !== undefined && !print) || extra !== undefined) fail("Say seal, sign, ticket or github, and - after it only if the secret is to be printed.");
if (!print && !(stdin.isTTY && stdout.isTTY)) fail("This hands a secret to Cloudflare, and only in a terminal. Nothing was made. To have it printed instead, put - after the name.");
if (what === "seal" || what === "ticket") hand(what.toUpperCase(), toB64u(crypto.getRandomValues(new Uint8Array(32))));
else if (what === "sign") {
  const { kty, crv, x, d } = await crypto.subtle.exportKey("jwk", (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])).privateKey);
  if (hand("SIGN", JSON.stringify({ kty, crv, x, d }))) console.error(`For the relay, in INVITE_PUBLIC_KEY: ${x}`);
} else if (what === "github") {
  const id = await line("Client ID: ", false);
  if (!/^[A-Za-z0-9._-]{10,60}$/.test(id)) fail("That isn't a client ID, as GitHub shows it.");
  const secret = await line("Client secret (it isn't shown): ", true);
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(secret)) fail("That isn't a client secret. Copy it at GitHub, and nothing else.");
  hand("GITHUB", JSON.stringify({ id, secret }));
} else fail("Say seal, sign, ticket or github.");
