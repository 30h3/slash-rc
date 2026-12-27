// `slash-rc slack setup` and the like, in a terminal: what to do in the chat app, then the bot's keys, then pairing. The keys go
// from the person's keyboard to the daemon over its private socket and into chat-<app>.json (0600). They are never shown.
// `slash-rc slack join <address>` is for somebody whose company has one bot for everybody (docs/chat-hub.md): it needs no keys.
import { createInterface } from "node:readline";
import { call, ensureDaemon } from "../local.mjs";
import { load } from "./index.mjs";
import { CHATS, READERS, available, howToPair, setUpFirst } from "./words.mjs";

// One line from the terminal. `hidden`: what is typed or pasted doesn't show.
function read(label, hidden) {
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 0 });
    let quiet = false;
    const write = rl._writeToOutput?.bind(rl);
    if (hidden && write) rl._writeToOutput = (s) => { if (!quiet) write(s); };
    rl.question(`${label}: `, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
    quiet = hidden;
    rl.on("SIGINT", () => { rl.close(); reject(new Error("Stopped. Nothing was changed.")); });
  });
}

// Walks through the steps for a bot, asks for its keys, and tries them. Returns the account to keep, and what is to be said once it works.
export async function newAccount(id, { print, command, computer, ask = read, get = load }) {
  const { setup } = await get(id);
  for (const l of setup.steps({ computer, command })) print(l);
  print();
  for (;;) {
    const values = {};
    for (const f of setup.fields) {
      for (;;) {
        const v = await ask(f.label, !!f.secret);
        if (!v) throw new Error("Stopped. Nothing was changed.");
        if (!f.looks || f.looks.test(v)) { values[f.key] = v; break; }
        print(f.wrong || "That doesn't look right. Copy it again.");
      }
    }
    try {
      return { account: await setup.check(values, { say: print }), after: setup.after?.(values) || [] };
    } catch (e) {
      print(`That didn't work: ${e.message}`);
      print("Once it's solved, type them again. An empty line stops.");
    }
  }
}

// The number that somebody typed. With a company's bot a name comes back first, and only they know whether that's them.
export async function confirm(code, ask = read, send = call) {
  const type = (x) => send("POST", "/local/confirm", { code: x }, { timeoutMs: 20e3 }), r = await type(code);
  return r.ask ? type(/^y(es)?$/i.test(await ask(`That is ${r.ask}. Is that you? (yes or no)`, false)) ? "yes" : "no") : r;
}

// Asks for the number until it's right, or there's no use in going on. after: what to say then.
async function askNumber(id, p, { print, command, ask, send = call, after = [] }) {
  for (;;) {
    const n = (await ask("Number", false)).replace(/\D/g, "");
    if (!n) return print(`Not paired yet. ${command} ${id} pair starts again.`);
    const r = await confirm(n, ask, send);
    print(r.message);
    if (r.ok) {
      for (const l of after) print(l);
      return print(`Now type /slash-rc ${id} in a session you want to see there. In Codex it's $slash-rc ${id}.`);
    }
    if (r.over) return undefined;
    if (Date.now() > p.expires) return print(`The time is up. ${command} ${id} pair starts again.`);
  }
}

// `ask`, `get`, `start` and `send` are for tests.
export async function setUp(id, { print, command, computer, ask = read, get = load, start = ensureDaemon, send = call }) {
  const app = CHATS[id];
  if (!available(id)) return setUpFirst(id, command).forEach((l) => print(l));
  print(`${READERS[id]} can read what goes through it: your messages, the answers, and permission prompts.`);
  print("If that isn't fine for what you work on, use the phone app instead. It is encrypted end to end.");
  print();
  const { account, after } = await newAccount(id, { print, command, computer, ask, get });
  await start();
  await send("POST", `/local/chat/${id}/account`, { account }, { timeoutMs: 20e3 });
  print(`${app} is set up.`);
  print();
  const p = await send("POST", `/local/chat/${id}/pair`, {});
  for (const l of howToPair(app, p, "Then type that number here")) print(l);
  return askNumber(id, p, { print, command, ask, send, after });
}

export async function join(id, address, { print, command, ask = read }) {
  const app = CHATS[id];
  if (!available(id)) return setUpFirst(id, command).forEach((l) => print(l));
  const { askHub, hubAt } = await load("hub"), hub = hubAt(address);
  if (!hub) throw new Error(`Copy the whole line from what the bot wrote to you: ${command} ${id} join https://…`);
  const { bot, where } = await askHub(hub, id);
  print(`This links this computer to ${bot}${where ? ` (${where})` : ""} in ${app}, through the server at ${hub}.`);
  print(`What you share there can be read by ${READERS[id]}, and by whoever runs that server: your messages, the answers, and permission prompts.`);
  print("Whoever runs it could also write to your sessions and answer prompts in your name. So go on only if it's your company's, and you'd trust them with that.");
  print("If that isn't fine for what you work on, use the phone app instead. It is encrypted end to end.");
  print();
  await ensureDaemon();
  const had = (await call("GET", "/local/status")).chats[id];
  if (had?.configured && had.hub !== hub) {
    if (!/^y(es)?$/i.test(await ask(`This computer already has ${had.hub ? `the bot of ${had.hub}` : "a bot of its own"} in ${app}. Forget that one? (yes or no)`, false))) return print("Nothing was changed.");
  }
  await call("POST", `/local/chat/${id}/join`, { hub }, { timeoutMs: 30e3 });
  const p = await call("POST", `/local/chat/${id}/pair`, {}, { timeoutMs: 15e3 });
  print(`Type the 6-digit number that ${bot} gave you in ${app}. None yet? ${p.ask}: it answers with one.`);
  return askNumber(id, p, { print, command, ask });
}
