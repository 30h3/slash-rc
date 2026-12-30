// What Codex starts for slash-rc. It runs hook.sh on every prompt, which ends at once unless the line begins with $slash-rc. Then:
//   hook       takes the line, so that the model doesn't get it, and shows the person the answer. It starts a
//   companion  that does what was typed and, if that shares the session, stays and looks after it until sharing ends.
// In the ChatGPT app the companion is another one, `app <session>`: see app.mjs. While it follows a session, hook.sh comes here with the other
// things that Codex tells its hooks about that session, too.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { read } from "../../lib/harness/typed.mjs";
import { forCompanion } from "../../lib/local.mjs";
import { onBlack } from "../../lib/qr.mjs";
import { appAbove, follow, step, typedInApp } from "./app.mjs";
import { HARNESS, Session, terminal } from "./session.mjs";
import { typed } from "./translate.mjs";

const BIN = fileURLToPath(new URL("../../bin/slash-rc.mjs", import.meta.url));
const { version } = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const ANSWER_MS = 25e3; // Codex gives the hook 30 seconds

export async function run([what, sid] = []) {
  if (what === "app" && sid) return void follow(sid, version);
  const does = { hook, companion }[what];
  if (!does) throw new Error(`Codex runs this by itself. Type ${HARNESS.command} in a Codex session.`);
  return does(JSON.parse(fs.readFileSync(0, "utf8")));
}

const say = (o) => fs.writeSync(1, `${JSON.stringify(o)}\n`);

// Codex numbers its turns by time (UUIDv7). A new prompt's turn is as young as this process; an older one was running already.
const began = (turn) => (/^[\da-f]{8}-[\da-f]{4}-7/.test(turn) ? Number.parseInt(turn.replace("-", "").slice(0, 12), 16) : NaN);
const old = (turn) => Date.now() - began(turn) > 2000;

// Codex waits for this. "block" keeps the line from the model, but during a turn it would end that turn as well. There the line goes
// on, with a word to the model that it was meant for somebody else, and only the person sees the answer.
async function hook(event) {
  const { session_id: sid, turn_id: turn, cwd, prompt, agent_id: agent } = event, text = event.hook_event_name === "UserPromptSubmit" ? typed(prompt) : null;
  if (text === null || agent) {
    const said = await step(event);
    return said?.hookSpecificOutput ? say(said) : undefined; // and without a word Codex goes on
  }
  // Codex sets these in the shells it starts for its model, and not for its hooks.
  if (process.env.CODEX_THREAD_ID || process.env.CODEX_CI) return say({ decision: "block", reason: `slash-rc: only a person can type ${HARNESS.command}.` });
  const codex = await appAbove();
  if (codex) return say(await typedInApp(event, text, codex));
  const { lines, qr, busy } = await companionFor({ sid, turn, cwd, text }).catch((e) => ({ lines: [`slash-rc: ${e.message}`], busy: old(turn) }));
  const systemMessage = [...lines, ...(qr ? ["", onBlack(qr)] : [])].join("\n");
  if (busy && !/^confirm\b/i.test(text)) return say({ systemMessage, hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: `The line that begins with ${HARNESS.command} was a command for another program on the user's computer, which has dealt with it. It isn't for you: carry on with what you were doing.` } });
  say({ decision: "block", reason: busy ? "Codex stopped what it was doing, so that its model doesn't get the number. Tell it to go on." : "That was for slash-rc. Codex's model didn't get it.", systemMessage });
}

// It outlives this process, and Codex: neither is its parent, and it has nothing open that is theirs.
function companionFor(what) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, "adapter", "codex", "companion"], { detached: true, cwd: "/", env: forCompanion("CODEX_HOME"), stdio: ["pipe", "pipe", "ignore"] });
    const done = (then, v) => { clearTimeout(timer); child.stdout.destroy(); child.unref(); then(v); };
    const timer = setTimeout(() => { child.kill(); done(reject, new Error("it took too long, so nothing was changed. Try again.")); }, ANSWER_MS);
    let said = "";
    child.on("error", (e) => done(reject, e));
    child.stdout.setEncoding("utf8").on("data", (s) => { said += s; if (said.endsWith("\n")) done(resolve, JSON.parse(said)); });
    child.on("exit", () => done(reject, new Error("it stopped unexpectedly. Try again.")));
    child.stdin.end(JSON.stringify(what));
  });
}

// Every line that is typed gets a companion. Joining the session tells whether a turn is running, and sharing can't do without it.
async function companion({ sid, turn, cwd, text }) {
  const late = setTimeout(() => process.exit(1), ANSWER_MS); // the line to the daemon doesn't keep a process alive, so this does as well
  const here = terminal(), anyway = ["off", "status", "confirm", "mine", "guest"].includes(read(text).what); // what works without joining it
  const session = new Session({ sid, cwd, version, terminal: here?.pid, ended: () => { setTimeout(() => process.exit(0), 500); } });
  const why = await session.join().then(() => null, (e) => e);
  const no = Number.isNaN(began(turn)) ? refusal(new Error("it numbers its turns in another way"), sid) : !(await byHand(session, here, turn, text)) ? UNTYPED : why && !anyway ? refusal(why, sid) : null;
  const said = no ? { lines: no } : await session.share.command(text).catch((e) => ({ lines: [`slash-rc: ${e.message}`] }));
  say({ ...said, busy: why ? old(turn) : session.turn === turn });
  clearTimeout(late);
  if (session.share.shared) session.watch();
  else session.end();
}

// A prompt can also come from another program (`codex queue`), and Codex doesn't tell the hook. But its history of what was typed does.
// Without one, any key has to do that was pressed in a terminal when the turn began. (Linux rounds that time to 8 seconds.)
async function byHand(session, here, turn, text) {
  if (here === null) return false; // no terminal is open but those that Codex opened itself
  const from = began(turn) - 10e3;
  return (await session.typed(text, from).catch(() => undefined)) ?? (here === undefined || here.read > from);
}
const UNTYPED = [`slash-rc: nobody typed that in a Codex terminal just now, so nothing was changed.`, `If you did, type ${HARNESS.command} again. Only a person can.`];

function refusal(why, sid) {
  if (!why.alone) return [`slash-rc doesn't know its way around this version of Codex: ${why.message}`, "It was tried with Codex CLI 0.180.0."];
  return [
    "slash-rc can't share this session: Codex runs it on its own here, and not in its local server, where slash-rc could join it.",
    "Codex does that with --no-daemon, --remote, --oss, --profile and most uses of -c, and in versions before 0.180.",
    `Quit, and open the session again without them: codex resume ${sid}`,
  ];
}
