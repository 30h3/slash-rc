// What typing /slash-rc in Hermes starts (plugin/__init__.py): `slash-rc adapter hermes`, with what was typed on its standard input.
//
// Hermes' terminals are clients of a gateway that has the sessions, and this is one more client of it. It passes on what was typed, gives
// the answer back in one line, and if the session is shared now, it stays for as long as that is so. It isn't part of the terminal because
// a session isn't either: close the terminal, and the session goes on.
import readline from "node:readline";
import { Share } from "../../lib/harness/client.mjs";
import { harmless } from "../../lib/harness/typed.mjs";
import { commandName, listOn } from "../../lib/paths.mjs";
import { inATool } from "../../lib/person.mjs";
import { onBlack } from "../../lib/qr.mjs";
import { byAPerson } from "./clients.mjs";
import { Gateway } from "./gateway.mjs";
import { PLUGIN, Session } from "./session.mjs";

const HARNESS = { id: "hermes", app: "Hermes Agent", who: "Hermes", command: "/slash-rc" };

// The ordinary terminal is a Python program. It keeps a request on the screen that a phone has answered, and takes the digits and the Enter
// of what is typed next for the answer. The other one, `hermes --tui`, takes it off. Hermes doesn't say which one this was typed in, so where
// both are open this has to be true in both.
const ORDINARY = /^\S*\/?(python[\d.]*|hermes)\s/i;
const HINT = [ // in short lines, because this terminal breaks long ones in the middle of a word
  "When you have allowed or denied something on the phone, press Enter in the",
  "ordinary terminal before you type anything else. The phone's answer counts,",
  "whatever the terminal says then. And what Hermes asks after a message from",
  "the phone shows only on the phone. hermes --tui does both better.",
];

// Hermes' gateway doesn't have to be started again for that, which would end what goes on in it: see install.mjs.
const UPDATED = `slash-rc was updated, but Hermes still has the part of it from before.\nType this in another window, and then /slash-rc here again: ${commandName()} install hermes`;

// The code comes last. In a window that is hardly higher than the code, it is all there right above the line to type in.
const screen = ({ lines, qr }) => [...lines, ...(qr ? ["", onBlack(qr.trimEnd())] : [])].join("\n");

export async function run() {
  for (const s of [process.stdout, process.stderr]) s.on("error", () => {}); // the plugin hangs up when Hermes ends
  let said, share, session, others = [];
  const typed = new Promise((resolve) => {
    let first = true; // then how many others have the session open and how long a question can wait, whenever that changes
    readline.createInterface({ input: process.stdin })
      .on("line", (line) => {
        if (first) { first = false; return resolve({ ...JSON.parse(line), when: Date.now() }); }
        const [others, patience] = JSON.parse(line);
        session.patience = patience;
        session.others(others);
      })
      .on("close", () => (first ? process.exit() : session?.others(null)));
  });
  try {
    const { version, text, sid, home, platform, patience, ...seen } = await typed;
    if (inATool()) throw new Error("Only a person can share a session: type /slash-rc in Hermes.");
    if (platform !== "local") throw new Error("Type /slash-rc at the computer that Hermes runs on, in Hermes' own terminal. It shares the session that is open there.");
    const gateway = new Gateway(home);
    session = new Session(gateway, sid, { over: () => setTimeout(() => process.exit(), 200) });
    session.patience = patience;
    if (!harmless(text)) { // the rest only needs the daemon: it works whatever state Hermes is in, and whoever sent it
      if (version !== PLUGIN) throw new Error(UPDATED);
      await session.start();
      others = await byAPerson(session, seen, listOn().filter((s) => s.harness?.id === "hermes").map((s) => s.pid));
    }
    share = session.share = new Share({ harness: HARNESS, sid, ...session.about, pid: process.pid, can: { pictures: gateway.pictures } }, session.handlers);
    if (session.began) share.began = new Date(session.began).toISOString(); // its turn can have been running for a while
    said = await share.command(text);
  } catch (e) {
    said = { lines: [e.code ? `Hermes' gateway doesn't let slash-rc follow this session: ${e.message}` : e.message] };
  }
  const stays = !!share?.shared;
  if (stays && others.some((how) => ORDINARY.test(how))) said.lines.push(...HINT);
  await new Promise((done) => { process.stdout.write(`${JSON.stringify({ say: screen(said), stays })}\n`, done); });
  if (!stays) process.exit();
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => session.end("the session ended"));
}
