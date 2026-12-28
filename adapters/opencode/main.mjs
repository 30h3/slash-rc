// What typing /slash-rc in OpenCode starts (tui.js): `slash-rc adapter opencode <session>`, with what was typed on its standard input.
//
// OpenCode's terminal is a client of a server that has the sessions, and this is a second client of it. It passes on what was typed,
// gives the answer back in one line, and if the session is shared now, it stays for as long as that is so. It isn't part of the
// terminal because a session isn't either: close the terminal, and the session goes on.
import { execFile } from "node:child_process";
import { Share } from "../../lib/harness/client.mjs";
import { OpenCode } from "./service.mjs";
import { Session } from "./session.mjs";

const HARNESS = { id: "opencode", app: "OpenCode", who: "OpenCode", command: "/slash-rc" };
const terminal = process.ppid;

// One column of the list of processes, by pid.
const column = (what) => new Promise((resolve, reject) => {
  execFile("ps", ["-A", "-ww", "-o", `pid=,${what}=`], { timeout: 5000, maxBuffer: 64e6 }, (e, out) => {
    if (!out) return reject(new Error("slash-rc needs the ps command, to see that a person typed this."));
    resolve(new Map([...out.matchAll(/^ *(\d+) +(.*?) *$/gm)].map(([, pid, value]) => [Number(pid), value])));
  });
});
const OPENCODE = /(^|\/)(opencode2?(\.exe)?|\.opencode-wrapp(ed)?)$/; // the last is what Nix makes of it

// Only what a person types in OpenCode's terminal may get here, and the terminal starts this directly. A command that the model runs
// has a session's id in its environment, and above it OpenCode's server, or the helper that runs commands for the server.
async function typedByAPerson() {
  if (process.env.OPENCODE_SESSION_ID) return false;
  const [parent, program, line] = await Promise.all(["ppid", "comm", "args"].map(column));
  if (!OPENCODE.test(program.get(terminal))) return false;
  for (let pid = terminal; pid > 1; pid = Number(parent.get(pid))) {
    if (/(^|\/)opencode-pty[^/]*$/.test(program.get(pid)) || (OPENCODE.test(program.get(pid)) && / serve( |$)/.test(line.get(pid)))) return false;
  }
  return true;
}

async function typed() {
  let text = "";
  for await (const chunk of process.stdin) if ((text += chunk).includes("\n")) break;
  return JSON.parse(text);
}

export async function run([sid]) {
  for (const s of [process.stdout, process.stderr]) s.on("error", () => {}); // the terminal hangs up after the answer
  let said, share, session;
  try {
    if (!(await typedByAPerson())) throw new Error("Only a person can share a session: type /slash-rc in OpenCode's terminal.");
    const { text, server } = await typed();
    session = new Session(OpenCode.find(server), sid, { over: () => setTimeout(() => process.exit(), 200) });
    await session.start();
    share = session.share = new Share({ harness: HARNESS, sid, ...session.about, pid: process.pid, can: { pictures: true } }, session.handlers);
    if (session.busy) share.began = new Date(session.began).toISOString(); // its turn can have been running for a while
    said = await share.command(text);
  } catch (e) {
    said = { lines: [e.message] };
  }
  await new Promise((done) => { process.stdout.write(`${JSON.stringify(said)}\n`, done); });
  if (!share?.shared) process.exit();
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => session.end("the session ended"));
  session.watch(terminal);
}
