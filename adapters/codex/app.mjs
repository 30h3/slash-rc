// $slash-rc in the ChatGPT app, which runs a Codex of its own. This is what stands between that Codex's hooks and the session (app-session.mjs):
// whether it is the app that asks, whether a person typed the line, and the process that follows a shared session.
//
// A hook lives for one step, and a session has to be followed for longer. So $slash-rc starts a process of its own, `… app <session>`, which has the
// line to the daemon, and the hooks of that session ask it. If it isn't there they answer nothing, and Codex goes on as if slash-rc weren't installed.
// It takes nobody's word for who typed the line: a command of the model's could start it, too, and say what a hook says. So a line has to come with a
// proof (lib/proof.mjs), and whether somebody typed it, this looks up itself, in the file that Codex names.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { allowed, harmless, proofFor, read } from "../../lib/harness/typed.mjs";
import { forCompanion } from "../../lib/local.mjs";
import { P, ensureHome, safeId } from "../../lib/paths.mjs";
import { exists, startOf } from "../../lib/process.mjs";
import { outdated } from "../../lib/proof.mjs";
import { AppSession } from "./app-session.mjs";
import { turnOf } from "./rollout.mjs";

const NAME = "$slash-rc";
const START_MS = 10e3; // how long the process that follows a session can take to be there
const SIGN_MS = 5e3, SILENT = 4; // how often it gives a sign of life to a hook that waits, and how many can be missing until it counts as hanging
const FILE_MS = 1000; // how long to wait for the file to say what began the turn

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const run = (program, ...args) => new Promise((resolve) => { execFile(program, args, { timeout: 10e3, maxBuffer: 64e6, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LC_ALL: "C" } }, (e, out) => resolve(e ? null : out)); });

// ---- which Codex asks

// By these Apple knows the app, the helper of it that starts Codex, and OpenAI, who signed both.
const APP = "com.openai.codex", HELPER = "com.openai.codex.helper", TEAM = "2DC432GLL2";

const here = {
  processes: async () => new Map([...((await run("/bin/ps", "-axo", "pid=,ppid=,comm=")) || "").matchAll(/^ *(\d+) +(\d+) +(.*?) *$/gm)].map(([, pid, parent, program]) => [Number(pid), { pid: Number(pid), parent: Number(parent), program }])),
  words: async (pid) => (await run("/bin/ps", "-ww", "-o", "command=", "-p", String(pid))) || "",
  signed: async (pid, name) => (await run("/usr/bin/codesign", "-v", `-R=identifier "${name}" and anchor apple generic and certificate leaf[subject.OU] = "${TEAM}"`, String(pid))) !== null,
};

// The Codex that has started this process, however many shells are between them.
function codexAbove(all, from) {
  let p = all.get(all.get(from)?.parent);
  while (p && !/(^|\/)codex$/.test(p.program)) p = all.get(p.parent);
  return p;
}

// The app that has started a Codex, and its helper if that is between them, by the list of processes. Only a program that the system started counts as
// the app: a command could start one, too.
async function starter(all, codex, words) {
  const above = all.get(codex?.parent), top = all.get(above?.parent), app = above?.parent === 1 ? above : top?.parent === 1 ? top : null;
  if (!app || !/\/[^/]*(ChatGPT|Codex)[^/]*\.app\/Contents\//.test(app.program)) return null;
  return / app-server( |$)/.test(await words(codex.pid)) ? { app, helper: app === above ? null : above } : null; // it has another one for sessions elsewhere
}

// The pid of the app's Codex that has started this process, as far as the list says. null if it was another one, such as the terminal's.
export async function appAbove(from = process.pid, see = here) {
  if (process.platform !== "darwin" && see === here) return null;
  const all = await see.processes(), codex = codexAbove(all, from);
  return (await starter(all, codex, see.words)) ? codex.pid : null;
}

// The same Codex, if it is the app's for sure: { pid, born, program, app }, the last being the app's own process. Or else null.
export async function appOf(pid, see = here) {
  const all = await see.processes(), codex = all.get(pid), by = await starter(all, codex, see.words);
  const sure = by && (await Promise.all([see.signed(by.app.pid, APP), !by.helper || see.signed(by.helper.pid, HELPER)])).every(Boolean);
  return sure ? { pid, born: await startOf(pid), program: codex.program, app: by.app.pid } : null;
}

// Whether the app is in front, and when somebody last touched the mouse or a key of this computer. null if it doesn't say.
export async function used(app) {
  const [front, idle] = await Promise.all([run("/usr/bin/lsappinfo", "front").then((it) => it && run("/usr/bin/lsappinfo", "info", "-only", "pid", it.trim())), run("/usr/sbin/ioreg", "-c", "IOHIDSystem", "-d", "4", "-r", "-k", "HIDIdleTime")]);
  const pid = /pid"? *= *(\d+)/.exec(front || "")?.[1], ns = /"HIDIdleTime" = (\d+)/.exec(idle || "")?.[1];
  return front === null || !ns ? null : { front: Number(pid) === app, at: Date.now() - Number(ns) / 1e6 };
}

// ---- the hook's side

// Where the hooks of a session find who follows it. A socket's path has to be short, and P.sock leaves room for these few more letters. The marker
// is for hook.sh: while no session is shared there is no such folder, and Codex's hooks are over before anything is started.
const sockOf = (sid) => path.join(path.dirname(P.sock), `${safeId(sid).slice(-8)}.app`);
const MARKS = path.join(P.home, "codex-app"), markOf = (sid) => path.join(MARKS, safeId(sid));
function unmark(sid) {
  fs.rmSync(markOf(sid), { force: true });
  try { fs.rmdirSync(MARKS); } catch { /* there is another session, or none was there */ }
}

// What the process that follows the session answers: null if there is none, {} if it went away without an answer. One that hangs would hold Codex up
// for good. So it is ended, and counts as none.
function ask(sid, event) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(sockOf(sid));
    let there = false, text = "", silent = 0;
    const timer = setInterval(() => { if (++silent === SILENT) socket.destroy(); }, SIGN_MS);
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      there = true;
      try { socket.write(`${JSON.stringify({ ...event, ...proofFor(event.command) })}\n`); } catch (e) { reject(e); socket.destroy(); }
    });
    socket.on("data", (chunk) => { text += chunk; silent = 0; });
    socket.on("error", () => {});
    socket.on("close", async () => {
      clearInterval(timer);
      if (silent >= SILENT) return resolve(await end(sid));
      try { resolve(JSON.parse(text)); } catch { resolve(there ? {} : null); }
    });
  });
}

// The next hook mustn't wait for it as well, so its socket goes first.
async function end(sid) {
  fs.rmSync(sockOf(sid), { force: true });
  for (const line of ((await run("/bin/ps", "-xwwo", "pid=,command=")) || "").split("\n")) {
    if (line.endsWith(` adapter codex app ${sid}`)) try { process.kill(Number.parseInt(line, 10), "SIGKILL"); } catch { /* it has gone */ }
  }
  return null;
}

// Codex is about to do something in a session that is shared from the app, or asks for a yes. The same session can be open in the terminal as well,
// in a Codex of its own. That one has nothing to do with this.
export async function step(event, above = async () => codexAbove(await here.processes(), process.pid)?.pid) {
  const { session_id: sid } = event;
  if (!fs.existsSync(markOf(sid))) return null;
  const said = await ask(sid, { ...event, codex: await above() });
  if (!said) unmark(sid); // nobody follows it any more
  return said;
}

const UNTYPED = [`slash-rc: nobody typed that into the ChatGPT app's message field just now, so nothing was changed.`, `If you did, type ${NAME} again. Only a person can.`];
const DOUBT = ["slash-rc can't make sure that it is the ChatGPT app that runs this session, so nothing was changed.", "It was tried with version 26.1218 of the app."];

// The answer to a line of $slash-rc in the app, as Codex wants it from a hook. codex: the app's Codex, by its pid. The app shows nothing but the
// `reason`, and only of a line that is blocked. While Codex works a block would end that work. So the line goes on then, and Codex is to say
// what is to be said.
export async function typedInApp({ session_id: sid, turn_id: turn, transcript_path: file }, text, codex, { open = openPage } = {}) {
  const at = await turnIn(file, turn, sid), { what } = read(text), block = (lines) => ({ decision: "block", reason: lines.join("\n") });
  const goOn = (then) => ({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: `The line that begins with ${NAME} was for slash-rc, another program on the user's computer, and not for you. ${then}` } });
  if (at?.busy) {
    if (what === "confirm") return block([`slash-rc can't take that while Codex works. Codex stopped, so that its model doesn't get the number.`, `Type it again now, and then tell Codex to go on.`]);
    if (what !== "off") return goOn(`Nothing has come of it: slash-rc can only be used when you aren't working. Carry on with what you were doing. At the end of your next message to the user, ask them to type ${NAME} again once you are done.`);
    const { lines } = await answer();
    return goOn(`It has been dealt with: ${lines[0]} Carry on with what you were doing.`);
  }
  if (!at?.typed && !harmless(text)) return block(UNTYPED); // which the other process would say as well
  const { lines, page } = await answer();
  if (!page) return block(lines);
  const where = open(page) ? "The code is on a page that has just opened in your browser." : `The code is on this page: ${page}`;
  return block(lines.flatMap((l) => (l.startsWith("Scan this ") ? [where, l] : [l])));

  async function answer() {
    const line = () => ask(sid, { command: text, codex }).catch((e) => ({ lines: [e.message] }));
    let said = await line();
    if (!said) start(sid);
    for (const until = Date.now() + START_MS; !said && Date.now() < until; said = await line()) await sleep(50);
    return said?.lines ? said : { lines: [`slash-rc didn't start, so nothing was changed. Type ${NAME} again.`] };
  }
}

// How that turn stands. Codex has written it down by now, unless this computer is very busy.
async function turnIn(file, turn, sid) {
  for (const until = Date.now() + FILE_MS; ; await sleep(50)) {
    let at = null;
    try { at = turnOf(file, sid); } catch { /* it has none, or not yet */ }
    if (at?.turn === turn) return at;
    if (Date.now() > until) return null;
  }
}

function openPage(file) {
  if (process.env.SLASH_RC_NO_OPEN === "1") return false;
  execFile("/usr/bin/open", [file], () => {});
  return true;
}

// It gets none of the session's variables, such as keys, and works in a folder of its own.
function start(sid) {
  ensureHome();
  spawn(process.execPath, [process.argv[1], "adapter", "codex", "app", safeId(sid)], { detached: true, cwd: P.home, stdio: "ignore", env: forCompanion("CODEX_HOME") }).unref();
}

// ---- the process that follows a session

// `exit` and what comes after it are others in the tests.
export function follow(sid, version, { exit = () => process.exit(), see = here, ...more } = {}) {
  const file = sockOf(sid);
  let session = null, ready = null, there = true;
  const leave = () => { // and whatever is typed next gets a process of its own
    if (!there) return;
    there = false;
    fs.rmSync(file, { force: true });
    unmark(sid);
  };

  // The first line makes the session. The hook that started this process waits for the answer, and so the Codex above both can be found.
  async function begin() {
    const app = await appOf(await appAbove(process.pid, see), see);
    session = new AppSession({ sid, version, app: app || { pid: 0 }, there: () => used(app.app), ended: (rest) => { leave(); rest.then(() => setTimeout(exit, 200)); }, ...more });
    if (!app) return DOUBT;
    return session.join().then(() => null, (e) => [`slash-rc doesn't know its way around this version of the ChatGPT app: ${e.message}`, "It was tried with version 26.1218."]);
  }

  // What a person typed, if it was one. A line that only ends the sharing, or asks about it, always works.
  async function command({ command: text, codex }) {
    const known = !!ready, no = await (ready ??= begin());
    if (session.over) return {}; // that was the end of it
    if (harmless(text)) return session.command(text);
    if (no) return { lines: no };
    if (known) await session.look();
    const at = turnOf(session.file, sid);
    return at?.typed && codex === session.app.pid ? session.command(text, at.turn) : { lines: UNTYPED };
  }

  async function take(step) {
    const { event: e } = step;
    if (typeof e.command !== "string") {
      if (session && !session.over && e.codex === session.app.pid) return session.hook(step);
      step.answer({});
      if (session && e.codex) session.end("it was opened in another Codex"); // only one can have it open
      return undefined;
    }
    if (!allowed(e.command, e.proof)) return step.answer({ lines: outdated("the ChatGPT app", NAME) });
    const said = await command(e);
    step.answer(said);
    if (!session.share.shared) return session.end();
    fs.mkdirSync(MARKS, { recursive: true, mode: 0o700 });
    fs.writeFileSync(markOf(sid), String(process.pid));
    session.watch();
  }

  const server = net.createServer((socket) => {
    let text = "";
    const step = { event: null, over: false, answer(a) { if (!step.over) { step.over = true; socket.end(JSON.stringify(a)); } } };
    const signs = setInterval(() => { if (!step.over) socket.write("\n"); }, SIGN_MS);
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      if (step.event || !(text += chunk).endsWith("\n")) return;
      Promise.resolve().then(() => { step.event = JSON.parse(text); return take(step); }).catch(() => step.answer({}));
    });
    socket.on("close", () => {
      clearInterval(signs);
      if (step.event && !step.over) { step.over = true; session?.dropped(step); }
    });
  });
  // What others left behind that were ended without a chance to clean up.
  try { for (const f of fs.readdirSync(MARKS)) if (!exists(Number(fs.readFileSync(path.join(MARKS, f), "utf8")))) unmark(f); } catch { /* there is nothing */ }
  fs.rmSync(file, { force: true });
  server.listen(file);
  const nobody = () => { leave(); exit(); };
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => (session ? session.end("the session ended") : nobody()));
  setTimeout(() => { if (!ready) nobody(); }, START_MS).unref();
  return server;
}
