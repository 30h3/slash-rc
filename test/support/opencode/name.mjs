// Node 24 calls itself "MainThread" on Linux, and that is what ps says then. The real programs are called what their files are.
import fs from "node:fs";
import path from "node:path";

if (process.platform === "linux") fs.writeFileSync("/proc/self/comm", path.basename(process.argv0));
