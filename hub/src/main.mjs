#!/usr/bin/env node
// The hub's command line, for whoever runs it. hub/README.md explains it.
import fs from "node:fs";
import path from "node:path";
import { cleanName } from "../../lib/auth.mjs";
import { CHATS, available, chatIds } from "../../lib/chat/words.mjs";
import { writeJSON } from "../../lib/paths.mjs";
import { State } from "./state.mjs";

const [cmd = "serve", ...args] = process.argv.slice(2);
const print = (s = "") => process.stdout.write(`${s}\n`);
const folder = () => new State(process.env.HUB_STATE || (() => { throw new Error("HUB_STATE has to say which folder the hub keeps its things in"); })());

// One line per event. What a hub handles is other people's, so there's never a word, a name, an address or anybody's id in it. A computer has
// a number of its own, for `unlink`.
const log = (event, more = {}) => print(JSON.stringify({ at: new Date().toISOString(), event, ...more }));
// What kind of error and where, never its message, which can quote what was being handled.
const describe = (e) => ({ error: e?.code || e?.name || "Error", where: String(e?.stack || "").split("\n").slice(1, 4).map((l) => /([^/\s(]+:\d+):\d+\)?$/.exec(l)?.[1]).filter(Boolean) });

const commands = {
  async serve() {
    const { readConfig } = await import("./config.mjs"), { Hub } = await import("./hub.mjs");
    const hub = new Hub(readConfig(), { log });
    process.on("unhandledRejection", (e) => log("error", describe(e)));
    process.on("uncaughtException", (e) => {
      log("stopped by an error", describe(e));
      process.exit(1);
    });
    log("listening", await hub.listen());
    let stopping = false;
    for (const why of ["SIGTERM", "SIGINT"]) process.on(why, async () => {
      if (stopping) return;
      stopping = true;
      log("stopping", { why });
      await hub.stop();
      log("stopped");
      process.exit(0);
    });
  },

  // Who is linked. The names are of computers; people are in here only by the id that the chat app has for them.
  list() {
    const state = folder(), all = state.ids.map((id) => state.computer(id)).filter(Boolean).sort((a, b) => a.app.localeCompare(b.app) || a.user.localeCompare(b.user));
    for (const c of all) print(`${c.id}  ${c.app.padEnd(8)}  ${c.user}  ${cleanName(c.name)}  linked ${String(c.created).slice(0, 10)}`);
    print(all.length ? `\n${all.length} computer${all.length === 1 ? "" : "s"}. To take one away: unlink <id>` : "No computer is linked.");
  },

  unlink() {
    if (!args[0]) return print("Usage: unlink <id>   (list shows them)");
    if (!folder().drop(args[0])) throw new Error("No computer with that id is linked.");
    return print("Unlinked. If the hub is running, it cuts that computer off within a minute.");
  },

  // Makes the account of a bot, with the steps that slash-rc also shows somebody who makes one of their own.
  async account() {
    const [id] = args;
    if (!available(id)) return print(`Usage: account <${chatIds().join(" | ")}>`);
    if (!process.stdin.isTTY) throw new Error("Run this in a terminal: it asks for the bot's keys.");
    const { newAccount } = await import("../../lib/chat/setup.mjs"), file = path.join((await import("./config.mjs")).accountsIn(process.env), `${id}.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    print(`A bot in ${CHATS[id]} for everybody who will use this hub. Where the steps say that each computer needs one, this one is for the hub.`);
    print();
    const { account, after } = await newAccount(id, { print, computer: "", command: "node hub/src/main.mjs account" });
    writeJSON(file, account);
    print(`${file} has the bot's keys. Nobody but the hub should be able to read it. Now start the hub, or start it again.`);
    if (after.length) print(["", "Tell everybody who will use it:", ...after].join("\n"));
  },
};

try {
  if (!Object.hasOwn(commands, cmd)) print("Usage: node hub/src/main.mjs [serve | list | unlink <id> | account <app>]");
  else await commands[cmd]();
} catch (e) {
  console.error(cmd === "serve" ? `The hub can't start: ${e.message}` : e.message);
  process.exitCode = 1;
  if (cmd === "serve") process.exit(1);
}
