// What agy's hooks run (plugin/hook.sh): `slash-rc adapter antigravity hook <agy's pid>`, with what agy says about the step on the
// standard input, and the answer to it on the standard output.
//
// A hook lives for one step, and a session has to be followed for longer. So a person's /slash-rc starts a process beside agy,
// `… follow <conversation>`, which has the line to the daemon (session.mjs), and the hooks ask that one. If it isn't there, they answer
// {}, and agy goes on as if slash-rc weren't installed.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { P, ensureHome, safeId } from "../../lib/paths.mjs";
import { inATool } from "../../lib/person.mjs";
import { PLAIN, typed } from "./records.mjs";
import { Session } from "./session.mjs";

const START_MS = 10e3; // how long the process beside agy can take to be there

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const toPerson = (text) => ({ injectSteps: [{ errorMessage: { userMessage: PLAIN + text } }], terminationBehavior: "terminate" });

// Where the hooks of a conversation find who follows it. A socket's path has to be short, and P.sock leaves room for these few more letters.
const sockOf = (sid) => path.join(path.dirname(P.sock), `${safeId(sid).slice(0, 8)}.agy`);

// Whether a person typed something into this agy, as far as that can be told. A command that a model runs could start an agy of its own
// and give it a prompt. That one has another agy above it, or no terminal, or what an AI tool leaves in its shells.
export async function byAPerson(agy) {
  if (inATool()) return false;
  const table = await new Promise((resolve) => { execFile("ps", ["-A", "-o", "pid=,ppid=,tty=,comm="], { timeout: 5000, maxBuffer: 64e6 }, (e, out) => resolve(out || "")); });
  return atATerminal(agy, table);
}

export function atATerminal(agy, table) {
  const all = new Map([...table.matchAll(/^ *(\d+) +(\d+) +(\S+) +(.*?) *$/gm)].map(([, pid, parent, tty, program]) => [Number(pid), { parent: Number(parent), tty, program }]));
  if (!/\d/.test(all.get(agy)?.tty)) return false;
  for (let pid = all.get(agy).parent; pid > 1; pid = all.get(pid)?.parent) if (/(^|\/)agy$/.test(all.get(pid)?.program)) return false;
  return true;
}

// What the process beside agy answers: null if there is none, {} if it went away without an answer.
function ask(event) {
  return new Promise((resolve) => {
    const socket = net.connect(sockOf(event.rootConversationId || event.conversationId));
    let there = false, text = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => { there = true; socket.write(`${JSON.stringify(event)}\n`); });
    socket.on("data", (chunk) => { text += chunk; });
    socket.on("error", () => {});
    socket.on("close", () => { try { resolve(JSON.parse(text)); } catch { resolve(there ? {} : null); } });
  });
}

// It gets none of the session's variables, such as keys, and works in a folder of its own.
function start(sid) {
  ensureHome();
  const keep = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "SLASH_RC_HOME"].filter((k) => process.env[k] !== undefined);
  spawn(process.execPath, [process.argv[1], "adapter", "antigravity", "follow", sid], { detached: true, cwd: P.home, stdio: "ignore", env: Object.fromEntries(keep.map((k) => [k, process.env[k]])) }).unref();
}

async function hook(agy) {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const event = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  let command = typed(event);
  for (let i = 0; i < 10 && command === undefined; i++) { await sleep(100); command = typed(event); }
  if (typeof command !== "string") return ask(event);
  if (!(await byAPerson(agy))) return toPerson("Only a person can share a session: type /slash-rc in a terminal that runs agy by itself, and not through agy server.");
  Object.assign(event, { command, agy });
  let said = await ask(event);
  if (!said) start(event.conversationId);
  for (const end = Date.now() + START_MS; !said && Date.now() < end; said = await ask(event)) await sleep(50);
  return said || toPerson("slash-rc didn't start. Type it again, or look at what `slash-rc status` says in another terminal.");
}

function follow(sid) {
  const file = sockOf(sid);
  const session = new Session(sid, { over: () => { fs.rmSync(file, { force: true }); setTimeout(() => process.exit(), 200); } });
  const server = net.createServer((socket) => {
    let text = "";
    const step = { event: null, over: false, answer(a) { if (!step.over) { step.over = true; socket.end(JSON.stringify(a)); } } };
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      if (step.event || !(text += chunk).endsWith("\n")) return;
      try {
        step.event = JSON.parse(text);
        Promise.resolve(session.take(step)).catch(() => step.answer({}));
      } catch {
        step.answer({});
      }
    });
    socket.on("close", () => { if (step.event && !step.over) { step.over = true; session.dropped(step); } });
  });
  fs.rmSync(file, { force: true });
  server.listen(file);
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => session.finish("the session ended"));
  setTimeout(() => { if (!session.share) session.finish(); }, START_MS);
}

export async function run([what, arg]) {
  if (what === "follow") return follow(arg);
  const answer = await hook(Number(arg)).catch(() => null);
  await new Promise((done) => { process.stdout.write(JSON.stringify(answer || {}), done); });
  process.exit();
}
