// What agy's hooks run (plugin/hook.sh): `slash-rc adapter antigravity hook <agy's pid>`, with what agy says about the step on the
// standard input, and the answer to it on the standard output.
//
// A hook lives for one step, and a session has to be followed for longer. So a person's /slash-rc starts a process beside agy,
// `… follow <conversation>`, which has the line to the daemon (session.mjs), and the hooks ask that one. If it isn't there, they answer
// {}, and agy goes on as if slash-rc weren't installed. But not with a call that the phone was asked about: see unasked.mjs.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { allowed, proofFor } from "../../lib/harness/typed.mjs";
import { forCompanion } from "../../lib/local.mjs";
import { P, ensureHome, safeId } from "../../lib/paths.mjs";
import { inATool } from "../../lib/person.mjs";
import { outdated } from "../../lib/proof.mjs";
import { Bell } from "./bell.mjs";
import { PLAIN, prompt, prompts, typed, writtenSince } from "./records.mjs";
import { Session } from "./session.mjs";
import { NOBODY, atRest, unasked } from "./unasked.mjs";

const ASKED = "?"; // what the process beside agy says to a hook, in a line of its own, before the phone is asked
const START_MS = 10e3; // how long the process beside agy can take to be there
const SILENT = 4; // how many signs of life in a row can be missing until it counts as hanging
let signMs = 5e3; // how often it gives one to each hook that waits

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const ps = (...args) => new Promise((resolve) => { execFile("ps", args, { timeout: 5000, maxBuffer: 64e6 }, (e, out) => resolve(out || "")); });
const toPerson = (text) => ({ injectSteps: [{ errorMessage: { userMessage: PLAIN + text } }], terminationBehavior: "terminate" });

// Where the hooks of a conversation find who follows it. A socket's path has to be short, and P.sock leaves room for these few more letters.
const sockOf = (sid) => path.join(path.dirname(P.sock), `${safeId(sid).slice(0, 8)}.agy`);

// Whether a person typed something into this agy, as far as that can be told. A command that a model runs could start an agy of its own
// and give it a prompt. That one has another agy above it, or no terminal, or what an AI tool leaves in its shells. Resolves with why it
// doesn't count, or with nothing.
export async function notAPerson(agy) {
  const table = await ps("-A", "-o", "pid=,ppid=,tty=,comm=");
  if (!table) return "slash-rc needs the ps command, to see that a person typed this.";
  return !inATool() && atATerminal(agy, table) ? "" : "Only a person can share a session: type /slash-rc in a terminal that runs agy by itself, and not through agy server.";
}

export function atATerminal(agy, table) {
  const all = new Map([...table.matchAll(/^ *(\d+) +(\d+) +(\S+) +(.*?) *$/gm)].map(([, pid, parent, tty, program]) => [Number(pid), { parent: Number(parent), tty, program }]));
  if (!/\d/.test(all.get(agy)?.tty)) return false;
  for (let pid = all.get(agy).parent; pid > 1; pid = all.get(pid)?.parent) if (/(^|\/)agy$/.test(all.get(pid)?.program)) return false;
  return true;
}

// What the process beside agy answers: null if there is none, {} if it went away without an answer, ASKED if the phone was asked before that.
// One that hangs would hold agy up for good. So it is ended, and counts as none.
function ask(event) {
  const sid = event.rootConversationId || event.conversationId;
  return new Promise((resolve, reject) => {
    const socket = net.connect(sockOf(sid));
    let there = false, text = "", silent = 0;
    const timer = setInterval(() => { if (++silent === SILENT) socket.destroy(); }, signMs);
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      there = true;
      try { socket.write(`${JSON.stringify({ ...event, ...proofFor(event.command) })}\n`); } catch (e) { reject(e); socket.destroy(); }
    });
    socket.on("data", (chunk) => { text += chunk; silent = 0; });
    socket.on("error", () => {});
    socket.on("close", async () => {
      clearInterval(timer);
      const lines = text.split("\n"), asked = lines.includes(ASKED) && ASKED;
      if (silent >= SILENT) return resolve((await end(sid)) || asked || null);
      try { resolve(JSON.parse(lines.at(-1))); } catch { resolve(asked || (there ? {} : null)); }
    });
  });
}

// The next hook mustn't wait for it as well. That is why its socket goes first: a process that is stuck on a drive that doesn't answer can't
// be ended until that does.
async function end(sid) {
  fs.rmSync(sockOf(sid), { force: true });
  for (const line of (await ps("-xwwo", "pid=,command=")).split("\n")) {
    if (line.includes(` adapter antigravity follow ${sid} `)) try { process.kill(Number.parseInt(line, 10), "SIGKILL"); } catch { /* it has gone */ }
  }
  return null;
}

// It gets none of the session's variables, such as keys, and works in a folder of its own.
function start(sid) {
  ensureHome();
  spawn(process.execPath, [process.argv[1], "adapter", "antigravity", "follow", sid, String(signMs)], { detached: true, cwd: P.home, stdio: "ignore", env: forCompanion() }).unref();
}

// A call was refused because nobody had allowed it, and agy can't ask. The model could try it again, itself or by a subagent, when the process
// beside agy is gone or takes no part any more. So a file says it, for hook.sh as well, and until a person writes the next prompt nothing is
// done that the phone would be asked about, except what it allows.
function refused(event, said, agy) {
  const { conversationId: id, rootConversationId: root = id, hookEventName, toolCall } = event, file = path.join(P.home, "refused", `${safeId(root)}.json`), transcript = String(event.transcriptPath).replace(id, root);
  if (said?.reason?.startsWith(NOBODY)) {
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${agy} ${prompts(transcript)}\n`); } catch { /* this one is refused all the same */ }
    return said;
  }
  const at = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;
  if (!at) return said;
  if (said?.injectSteps?.some((s) => s.userMessage) || writtenSince(transcript, at)) fs.rmSync(file, { force: true });
  else if (hookEventName === "PreToolUse" && toolCall.name !== "ask_question" && !["deny", "auto_approve"].includes(said?.decision) && prompt(toolCall, event)) return { decision: "deny", reason: `${NOBODY} Nothing like it is done until the user writes the next prompt. Tell them.` };
  return said;
}

async function hook(agy) {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const event = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  let command = typed(event);
  for (let i = 0; i < 10 && command === undefined; i++) { await sleep(100); command = typed(event); }
  if (typeof command !== "string") {
    const its = await ask(event), said = refused(event, its === ASKED ? unasked(event, agy) : its, agy);
    if (said?.decision === "force_ask") await atRest(agy);
    // The session isn't shared any more. A bell that is still there ends now that a turn begins, so that agy's report about it is no turn by itself.
    if (!said && event.hookEventName === "PreInvocation" && !event.invocationNum && event.conversationId === event.rootConversationId) new Bell(event.conversationId).end();
    return said;
  }
  const why = await notAPerson(agy);
  if (why) return toPerson(why);
  const line = () => ask({ ...event, command, agy }).catch((e) => toPerson(e.message));
  let said = await line();
  if (!said) start(event.conversationId);
  for (const until = Date.now() + START_MS; !said && Date.now() < until; said = await line()) await sleep(50);
  return said || toPerson("slash-rc didn't start. Type it again, or look at what `slash-rc status` says in another terminal.");
}

function follow(sid) {
  const file = sockOf(sid);
  const session = new Session(sid, { over: () => { fs.rmSync(file, { force: true }); setTimeout(() => process.exit(), 200); } });
  const server = net.createServer((socket) => {
    let text = "";
    const step = { event: null, over: false, was: false, asked() { step.was = true; if (!step.over) socket.write(`${ASKED}\n`); }, answer(a) { if (!step.over) { step.over = true; socket.end(JSON.stringify(a)); } } };
    const broke = () => (step.was ? socket.destroy() : step.answer({})); // the hook knows what to do then
    const signs = setInterval(() => { if (!step.over) socket.write("\n"); }, signMs);
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      if (step.event || !(text += chunk).endsWith("\n")) return;
      try {
        step.event = JSON.parse(text);
        const { command, proof } = step.event;
        if (typeof command === "string" && !allowed(command, proof)) return step.answer(toPerson(outdated("Antigravity", "/slash-rc").join("\n")));
        Promise.resolve(session.take(step)).catch(broke);
      } catch {
        broke();
      }
    });
    socket.on("close", () => {
      clearInterval(signs);
      if (step.event && !step.over) { step.over = true; session.dropped(step); }
    });
  });
  fs.rmSync(file, { force: true });
  server.listen(file);
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => session.finish("the session ended"));
  setTimeout(() => { if (!session.share) session.finish(); }, START_MS);
}

// ms: another `signMs`, for tests.
export async function run([what, arg, ms = signMs]) {
  signMs = Number(ms);
  if (what === "follow") return follow(arg);
  const answer = await hook(Number(arg)).catch(() => null);
  await new Promise((done) => { process.stdout.write(JSON.stringify(answer || {}), done); });
  process.exit();
}
