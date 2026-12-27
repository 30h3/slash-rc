// `slash-rc slack setup` and the like, in a terminal: what to do in the chat app, then the bot's keys, then pairing. The keys go
// from the person's keyboard to the daemon over its private socket and into chat-<app>.json (0600). They are never shown.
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

// `ask`, `get`, `start` and `send` are for tests.
export async function setUp(id, { print, command, computer, ask = read, get = load, start = ensureDaemon, send = call }) {
  const app = CHATS[id];
  if (!available(id)) return setUpFirst(id, command).forEach((l) => print(l));
  const { setup } = await get(id);
  print(`${READERS[id]} can read what goes through it: your messages, the answers, and permission prompts.`);
  print("If that isn't fine for what you work on, use the phone app instead. It is encrypted end to end.");
  print();
  for (const l of setup.steps({ computer, command })) print(l);
  print();
  let values;
  for (let account; !account;) {
    values = {};
    for (const f of setup.fields) {
      for (;;) {
        const v = await ask(f.label, !!f.secret);
        if (!v) throw new Error("Stopped. Nothing was changed.");
        if (!f.looks || f.looks.test(v)) { values[f.key] = v; break; }
        print(f.wrong || "That doesn't look right. Copy it again.");
      }
    }
    try {
      account = await setup.check(values, { say: print });
    } catch (e) {
      print(`That didn't work: ${e.message}`);
      print("Once it's solved, type them again. An empty line stops.");
      continue;
    }
    await start();
    await send("POST", `/local/chat/${id}/account`, { account }, { timeoutMs: 20e3 });
  }
  print(`${app} is set up.`);
  print();
  const p = await send("POST", `/local/chat/${id}/pair`, {});
  for (const l of howToPair(app, p, "Then type that number here")) print(l);
  for (;;) {
    const n = (await ask("Number", false)).replace(/\D/g, "");
    if (!n) return print(`Not paired yet. ${command} ${id} pair starts again.`);
    const r = await send("POST", "/local/confirm", { code: n });
    print(r.message);
    if (r.ok) {
      for (const l of setup.after?.(values) || []) print(l);
      return print(`Now type /slash-rc ${id} in a session you want to see there. In Codex it's $slash-rc ${id}.`);
    }
    if (Date.now() > p.expires) return print(`The time is up. ${command} ${id} pair starts again.`);
  }
}
