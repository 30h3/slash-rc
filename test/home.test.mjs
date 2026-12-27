// No test may touch the real state folder: whoever runs the tests may be sharing sessions from it right now.
import { HOME } from "./support/home.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { P } from "../lib/paths.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("everything that loads slash-rc's modules to test them loads a throwaway state folder first", () => {
  assert.equal(P.home, HOME);
  const files = ["test", "test/support", "e2e", "e2e/test", "relay/test", "tools"].flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith(".mjs")).map((f) => `${d}/${f}`));
  assert.ok(files.length > 20);
  for (const f of files) {
    const imports = [...fs.readFileSync(path.join(ROOT, f), "utf8").matchAll(/^(?:import|export)\b[^;]*?["']([^"']+)["'];/gm)].map((m) => m[1]);
    const own = imports.findIndex((i) => /\/(?:lib\/(?!vendor)|adapters\/|bin\/)/.test(i)), home = imports.findIndex((i) => /support\/(?:home|daemon)\.mjs$|^\.\/(?:home|daemon)\.mjs$/.test(i));
    if (own >= 0 && !f.startsWith("tools/")) assert.ok(home >= 0 && home < own, `${f} loads ${imports[own]} before test/support/home.mjs`);
  }
});
