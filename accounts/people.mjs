#!/usr/bin/env node
// What whoever runs the account service can do about somebody, for example after a report. docs/accounts.md says what comes of it.
//
//   node accounts/people.mjs rename <user name>    takes that name away for good. They get one from us, and can pick another one at once
//   node accounts/people.mjs shut <who>            shuts them out of Cloud, and ends their connections. Shows their ticket, for `denyInvites` at the relay
//   node accounts/people.mjs open <who>            takes that back, but for the connections
//
// who: a user name, or github: or apple: and their number there. It changes the database at Cloudflare, by way of wrangler. With a - at the end it only prints the SQL.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { handleOf } from "../web/guest.js";

const NEVER = 99999999; // a day that doesn't come
const ENDS = (them) => [
  `DELETE FROM doors WHERE owner IS NOT NULL AND (owner = (${them}) OR signin IN (SELECT hash FROM signins WHERE person = (${them})))`,
  `DELETE FROM connected WHERE person = (${them}) OR other = (${them})`, `DELETE FROM requests WHERE person = (${them})`,
];

// The statements for one of these, or "" if what was typed is none. Nothing gets into them but a user name or a number.
export function sqlFor(what, who = "") {
  const [, by, number] = /^(github|apple):([A-Za-z0-9.]{1,100})$/.exec(who) || [], name = by ? "" : handleOf(who);
  if (!(name || (by && what !== "rename"))) return "";
  const where = by ? `by = '${by}' AND who = '${number}'` : `handle = '${name}'`, them = `SELECT id FROM people WHERE ${where}`, shows = `SELECT by, who, handle, ticket FROM people WHERE ${where}`;
  const all = {
    // The fingerprint of the name stays, and says nobody's. Whoever asked for them by it, or has blocked them, doesn't have to go on reading it.
    rename: () => [
      `UPDATE handles SET until = ${NEVER}, person = NULL WHERE until IS NULL AND person = (${them})`, `DELETE FROM requests WHERE name = '${name}'`, `UPDATE blocked SET name = NULL WHERE name = '${name}'`,
      `UPDATE people SET handle = 'user-' || lower(hex(randomblob(4))), named = 0 WHERE ${where} RETURNING by, who, handle`,
    ],
    shut: () => [...ENDS(them), `UPDATE people SET until = 0 WHERE ${where}`, shows],
    open: () => [`UPDATE people SET until = NULL WHERE ${where} AND until = 0`, shows],
  };
  return Object.hasOwn(all, what) ? `${all[what]().join(";\n")};` : "";
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [what, who, more, extra] = process.argv.slice(2), sql = sqlFor(what, who), fail = (words) => { console.error(words); process.exit(1); };
  if (!sql || (more !== undefined && more !== "-") || extra !== undefined) fail("Say rename, shut or open, and a user name. For shut and open it can also be github: or apple: and their number there. A - at the end only prints the SQL.");
  if (more) console.log(sql);
  else {
    const wrangler = fileURLToPath(new URL("../site/cloudflare/node_modules/.bin/wrangler", import.meta.url));
    if (!fs.existsSync(wrangler)) fail("Cloudflare's tool isn't here yet: npm ci --prefix site/cloudflare");
    console.log("If nobody is shown below, there is nobody by that name.");
    process.exitCode = spawnSync(wrangler, ["d1", "execute", "slash-rc-accounts", "--remote", "--command", sql], { cwd: fileURLToPath(new URL(".", import.meta.url)), stdio: "inherit" }).status ?? 1;
  }
}
