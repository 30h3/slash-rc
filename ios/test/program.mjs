// rc-phone (ios/Kit/Sources/rc-phone): the iPhone app's own model without a screen, driven by lines of JSON.
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LinkError } from "../../web/link-base.js";

const KIT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "Kit");
const PROGRAM = path.join(KIT, ".build", "debug", "rc-phone");

// Builds it. Returns why it can't be, or null.
export function build() {
  if (process.platform !== "darwin") return "the iPhone app's code needs Apple's frameworks, so this runs on a Mac only";
  if (spawnSync("xcrun", ["--find", "swift"]).status !== 0) return "there is no Swift here: it comes with Xcode or its Command Line Tools";
  const r = spawnSync("xcrun", ["swift", "build", "--package-path", KIT, "-j", "4"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`the iPhone app's package doesn't build:\n${r.stdout}${r.stderr}`);
  return null;
}

let asked = 0;
export const used = () => asked + last;

// One answer, at once, for what the web app does without waiting.
export function ask(line) {
  asked++;
  const r = spawnSync(PROGRAM, { input: `${JSON.stringify({ id: 0, ...line })}\n`, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return answer(JSON.parse(r.stdout.split("\n").find((l) => l.startsWith('{"id":0'))));
}

function answer({ ok, error }) {
  if (error) throw new LinkError(error.message, error);
  return ok;
}

// One program for all the phones in a process. on(who, line): what it says of one of them.
const phones = new Map(), waiting = new Map();
export const playing = () => phones.size > 0;
let child = null, last = 0;

function start() {
  child = spawn(PROGRAM, { stdio: ["pipe", "pipe", "inherit", "pipe"] });
  child.on("exit", (code, signal) => { for (const w of waiting.values()) w.reject(new Error(`rc-phone ended: ${signal || code}`)); });
  child.stdin.on("error", () => {});
  let rest = "";
  child.stdout.setEncoding("utf8").on("data", (text) => {
    const lines = (rest + text).split("\n");
    rest = lines.pop();
    for (const l of lines) {
      const m = JSON.parse(l);
      if (m.id === undefined) { phones.get(m.as)?.(m); continue; }
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (!waiting.size) loose();
      try { w.resolve(answer(m)); } catch (e) { w.reject(e); }
    }
  });
  loose();
}
// It doesn't keep the tests from ending, unless one waits for an answer.
const loose = (how = "unref") => { for (const x of [child, child.stdin, child.stdout, child.stdio[3]]) x[how](); };

// What the program asks for in the middle of something, and stands still until it has it: a line of its own, on the fourth of its pipes.
export const tells = (value) => child.stdio[3].write(`${JSON.stringify(value)}\n`);

// How much memory the program has, in MB.
export const weighs = () => Number(spawnSync("/bin/ps", ["-o", "rss=", "-p", String(child.pid)], { encoding: "utf8" }).stdout) / 1024;

// Every phone in the program is put away for so many seconds: nothing of it runs. meanwhile: what happens to what was on its way.
export async function sleeps(seconds, meanwhile = () => {}) {
  child.kill("SIGSTOP");
  meanwhile();
  await new Promise((r) => { setTimeout(r, seconds * 1000); });
  child.kill("SIGCONT");
}

export class Player {
  constructor(on = () => {}) {
    this.who = String(phones.size);
    phones.set(this.who, on);
  }

  do(what, more = {}) {
    if (!child) start();
    const id = ++last;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      loose("ref");
      child.stdin.write(`${JSON.stringify({ id, as: this.who, do: what, ...more })}\n`);
    });
  }
}
