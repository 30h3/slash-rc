// What typing /slash-rc in OpenClaw starts (plugin/index.js): `slash-rc adapter openclaw`, with what was typed, and where, on its
// standard input.
//
// OpenClaw's sessions live in its gateway. Its terminal and its dashboard are clients of that, and this is one more. It passes on what
// was typed, gives the answer back in one line, and if the session is shared now, it stays for as long as that is so.
//
// A gateway keeps the plugin that it has loaded until it is started again. So after an update, an older plugin can start this.
import { execFile } from "node:child_process";
import fs from "node:fs";
import { Share } from "../../lib/harness/client.mjs";
import { harmless, read } from "../../lib/harness/typed.mjs";
import { inATool } from "../../lib/person.mjs";
import { Session } from "./session.mjs";

const HARNESS = { id: "openclaw", app: "OpenClaw", who: "OpenClaw", command: "/slash-rc" };
const LINUX = process.platform === "linux";
const ANSWER_MS = 55e3; // the plugin waits a little longer

const ask = (program, args) => new Promise((resolve) => {
  const env = { ...process.env, PATH: `${process.env.PATH}:/usr/sbin:/usr/bin:/sbin:/bin`, LC_ALL: "C" };
  execFile(program, args, { env, timeout: 5000, maxBuffer: 64e6 }, (e, out) => resolve(String(out || "")));
});

// Which process has which end of a connection between two ports of this computer: [port, the other port, pid]. ss puts a program's name
// before its number, and a program can call itself anything, "pid=1" too: only the last number of a line counts.
export const inSs = (out) => [...out.matchAll(/:(\d+) +\S+:(\d+) +users:\(\(.*\bpid=(\d+),fd=\d+\)\) *$/gm)].map((m) => m.slice(1).map(Number));
const inLsof = (out) => out.split(/^p/m).flatMap((p) => [...p.matchAll(/^n\S*:(\d+)->\S*:(\d+)$/gm)].map((m) => [Number(m[1]), Number(m[2]), parseInt(p, 10)]));
const ends = async (port) => (LINUX ? inSs(await ask("ss", ["-Htnp"])) : inLsof(await ask("lsof", ["-bwnP", "-a", `-iTCP:${port}`, "-sTCP:ESTABLISHED", "-Fpn"])));

// The environment that a process was started with, or null if this user can't see it or nothing is in it. macOS keeps that of its own
// programs to itself, and its ps shows none of a program that has given itself another name, as OpenClaw's terminal does. The system still
// tells, and the perl that comes with it can ask: sysctl(KERN_PROCARGS2). What that gives is a count, the program, so many arguments, the
// environment, and then some notes of the system's own. Those have names in small letters only, and no environment that a person works in
// is like that.
const PROCARGS = `my ($b, $n) = ("\\0" x 2**20, pack("Q", 2**20));
  exit if syscall(202, pack("i3", 1, 49, $ARGV[0]), 3, $b, $n, 0, 0);
  my ($c, $t) = unpack("ia*", substr($b, 0, unpack("Q", $n)));
  $t =~ s/^[^\\0]*\\0+(?:[^\\0]*\\0){$c}\\0*//;
  print $t`;
async function environment(pid) {
  const read = () => { try { return fs.readFileSync(`/proc/${pid}/environ`, "utf8"); } catch { return ""; } };
  const text = LINUX ? read() : await ask("/usr/bin/perl", ["-e", PROCARGS, String(pid)]);
  const env = Object.fromEntries(text.split("\0").map((line) => /^(\w+)=(.*)/s.exec(line)?.slice(1)).filter(Boolean));
  return Object.keys(env).some((name) => /[A-Z]/.test(name)) ? env : null;
}

// OpenClaw says that somebody at this computer typed it. A command that the model runs is at this computer too, and it could start a
// terminal of OpenClaw's as well as anybody. So this looks at the program at the other end of the connection it was typed in: it isn't
// a person's if the gateway started it, or if it, or what started it, has the mark of a shell of an AI tool. A terminal of which nothing
// can be seen doesn't count as a person's either. Browsers often show nothing, so for the dashboard that says nothing.
export async function typedByAPerson({ client, from, port }, gateway = process.ppid) {
  if (process.env.OPENCLAW_SHELL) return false;
  const [list, table] = await Promise.all([ends(from), ask("ps", ["-A", "-o", "pid=,ppid="])]);
  const at = (here, there) => list.find((e) => e[0] === here && e[1] === there)?.[2];
  const parent = new Map([...table.matchAll(/^ *(\d+) +(\d+) *$/gm)].map((m) => [Number(m[1]), Number(m[2])]));
  if (!(at(from, port) > 1) || !parent.has(at(from, port))) throw new Error(`slash-rc asks ${LINUX ? "ss" : "lsof"} and ps which program this was typed in, and got no answer. Nothing was shared.`);
  if (at(port, from) !== gateway) return false;
  const above = [];
  for (let pid = at(from, port); pid > 1 && !above.includes(pid); pid = parent.get(pid)) above.push(pid);
  if (above.includes(gateway)) return false;
  const started = await Promise.all(above.map(environment));
  if (started.some((env) => env && inATool(env))) return false;
  if (client === "openclaw-tui" && !started[0]) throw new Error("slash-rc can't see who started this terminal, so it can't tell whether a person typed this. Nothing was shared.");
  return true;
}

async function typed() {
  let text = "";
  for await (const chunk of process.stdin) if ((text += chunk).includes("\n")) break;
  return JSON.parse(text);
}

export async function run() {
  for (const s of [process.stdout, process.stderr]) s.on("error", () => {}); // the plugin hangs up after the answer
  const late = setTimeout(() => process.exit(1), ANSWER_MS); // this also keeps it going: the line to the daemon alone doesn't
  let said, share, session;
  try {
    const { text, busy, ...at } = await typed();
    if (!harmless(text) && !(await typedByAPerson(at))) throw new Error("Only a person can share a session, and this came from a command that an AI tool ran.");
    session = new Session(at, { gone: () => setTimeout(() => process.exit(), 200) });
    if (read(text).what === "on") await session.start(); // the rest, "off" for one, also works if it can't be joined any more
    share = session.share = new Share({ harness: HARNESS, sid: at.sid, ...session.about, pid: process.pid, can: { pictures: true } }, session.handlers);
    if (session.since) share.began = new Date(session.since).toISOString(); // its turn can have been running for a while
    const { lines, link, page, expires } = await share.command(text);
    said = !busy || !link ? { lines, link, expires } : { lines: [`The code can't be drawn here while OpenClaw works. It is on this page: ${page}`, "Or type /slash-rc pair when it is done.", ...lines] };
    if (busy) await session.line(said.lines);
  } catch (e) {
    said = { lines: [e.message] };
  }
  await new Promise((done) => { process.stdout.write(`${JSON.stringify(said)}\n`, done); });
  clearTimeout(late);
  if (!share?.shared) process.exit();
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => session.end("the session ended"));
  session.watch();
}
