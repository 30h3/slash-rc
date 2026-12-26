#!/usr/bin/env node
// Invites for a relay whose admission mode is "invite". Run it on your own computer: the signing key never goes to the relay,
// which only needs the public half.
//
//   node relay/tools/invite.mjs key <file>                         make the signing key; prints INVITE_PUBLIC_KEY
//   node relay/tools/invite.mjs make <file> [--days 30] [--computers 1] [--count 1]
//   node relay/tools/invite.mjs show <invite> [<public key>]       what an invite says, and whether that key signed it
import crypto from "node:crypto";
import fs from "node:fs";
import { publicKey, readInvite, signInvite } from "../src/admission.mjs";

const usage = "usage: invite.mjs key <file> | make <file> [--days N] [--computers N] [--count N] | show <invite> [<public key>]";
const textOf = (key) => crypto.createPublicKey(key).export({ format: "jwk" }).x;
const day = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";

function run([cmd, what, ...rest]) {
  const number = (name, fallback, most) => {
    if (!rest.includes(name)) return fallback;
    const n = Number(rest[rest.indexOf(name) + 1]);
    if (!Number.isSafeInteger(n) || n < 1 || n > most) throw new Error(`${name} has to be a whole number from 1 to ${most}`);
    return n;
  };
  if (cmd === "key" && what) {
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    fs.writeFileSync(what, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" }); // never over another key
    return console.log(`The signing key is in ${what}. Keep it off the relay and out of git.\nINVITE_PUBLIC_KEY=${textOf(privateKey)}`);
  }
  if (cmd === "make" && what) {
    const key = crypto.createPrivateKey(fs.readFileSync(what));
    if (key.asymmetricKeyType !== "ed25519") throw new Error(`${what} isn't a key this tool made`);
    const days = number("--days", 30, 366), rooms = number("--computers", 1, 100);
    for (let n = number("--count", 1, 200); n; n--) {
      const expires = Date.now() + days * 86400e3, { id, invite } = signInvite(key, { expires, rooms });
      console.log(`${invite}\n  id ${id} (put it in denyInvites to take this one back) · ${rooms} computer${rooms === 1 ? "" : "s"} at once · until ${day(expires)}`);
    }
    return undefined;
  }
  if (cmd === "show" && what) {
    const key = rest[0] ? publicKey(rest[0]) : null;
    if (rest[0] && !key) throw new Error("that isn't a public key");
    const i = key ? readInvite(what, key) : JSON.parse(Buffer.from(what.split(".")[1] || "", "base64url").toString("utf8"));
    if (!i) throw new Error("that key didn't sign this invite");
    const { id = i.i, expires = i.x * 1000, rooms = i.r } = i;
    return console.log(`id ${id} · ${rooms} computer${rooms === 1 ? "" : "s"} at once · until ${day(expires)}${expires < Date.now() ? " (over)" : ""}${key ? " · signed by that key" : " · signature not checked"}`);
  }
  throw new Error(usage);
}

try {
  run(process.argv.slice(2));
} catch (e) {
  console.error(e.code === "EEXIST" ? "That file exists already: choose another name." : e.message);
  process.exitCode = 1;
}
