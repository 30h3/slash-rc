// `npm test`: every test file, or those that are named, with half of the processors at a time. Some tests stand in for services that hang up
// if they get no answer for a second or two, and on a computer that does everything at once one can take that long. The limit is for a whole
// file as well.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url)), asked = process.argv.slice(2);
const files = asked.length ? asked : fs.readdirSync(here).filter((f) => f.endsWith(".test.mjs")).map((f) => here + f);
const { status } = spawnSync(process.execPath, ["--test", "--test-timeout=180000", `--test-concurrency=${Math.max(2, Math.floor(os.availableParallelism() / 2))}`, ...files], { stdio: "inherit" });
process.exitCode = status ?? 1;
