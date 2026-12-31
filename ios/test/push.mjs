// A push service that doesn't exist, and whose keys are made here: for an iPhone app that was built with it, and for the tests to see what is in
// the addresses that the app gives to computers. They are opened with the real service's own code (push/).
import "../../test/support/home.mjs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { open } from "../../push/src/push.mjs";
import { ROOT, until } from "../../test/support/daemon.mjs";

export const HOST = "push.example.invalid", CONFIG = { notify: { service: HOST } }; // for the computers
export const seal = () => { const r = spawnSync(process.execPath, [path.join(ROOT, "push", "keys.mjs"), "seal"], { encoding: "utf8" }); return { keys: JSON.parse(r.stdout), line: /1\.\S+/.exec(r.stderr)[0] }; };
export const SERVICE = seal();

export const pushes = (d) => JSON.parse(fs.readFileSync(path.join(d.dir, "push.json"), "utf8"));
export const addresses = (d) => { try { return Object.values(pushes(d).phones); } catch { return []; } };
export const there = (d, n = 1) => until(() => addresses(d).length === n && addresses(d), `${n} addresses at the computer`);
// 1, or 2 where the phone is a guest.
export const kind = (address) => new RegExp(`^https://${HOST}/([12])/`).exec(address)[1];
export const inside = async ({ address }, keys = SERVICE.keys) => { const x = await open(address.replace(/^.*\//, ""), keys, kind(address)); return { ...x, whose: Buffer.from(x.whose).toString("hex"), mark: Buffer.from(x.mark).toString("base64url"), phone: Buffer.from(x.phone).toString("base64url") }; };
// What an address has of the computer that may use it.
export const signs = (d) => createHash("sha256").update(Buffer.from(pushes(d).vapid.publicKey, "base64url")).digest("hex").slice(0, 32);
