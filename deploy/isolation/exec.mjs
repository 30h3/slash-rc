// Runs a command and collects what it printed. Nothing goes through a shell.
import { execFile } from "node:child_process";

let halted = false;
export const halt = () => { halted = true; }; // from here on only cleaning up may start anything

export function run(cmd, args, { input, timeout = 60_000, env, cwd, allowFail = false, cleaning = false } = {}) {
  return new Promise((resolve, reject) => {
    if (halted && !cleaning) return reject(new Error("stopped"));
    const child = execFile(cmd, args, { timeout, cwd, maxBuffer: 1e8, env: { ...process.env, ...env } }, (error, out, err) => {
      if (error && !allowFail) {
        const why = (err || out || error.message).trim().split("\n").slice(-4).join(" | ");
        return reject(new Error(`${cmd} ${args.slice(0, 7).join(" ")} … failed: ${why}`));
      }
      resolve({ ok: !error, out, err });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? "");
  });
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(what, seconds, fn, every = 400) {
  const end = Date.now() + seconds * 1000;
  let why = "";
  for (;;) {
    const value = await fn().catch((e) => { why = `. ${e.message}`; return null; });
    if (value) return value;
    if (halted || Date.now() > end) throw new Error(`gave up after ${seconds}s waiting for ${what}${why}`);
    await sleep(every);
  }
}
