// Whether a person typed /slash-rc. The model can bring Hermes to run it, too. It only has to run `hermes` in a shell of its own: then it is
// a client of Hermes' gateway like any other, and sends the command, or a message with it, or a /loop that comes to it later. Hermes
// doesn't say who it was.
//
// So when the command comes, the plugin notes whom the gateway serves, by their ports, and whether one of them sent it (clients() and
// sent() in plugin/__init__.py). All of them have to be there still when this looks, and to be programs that a person started. One that
// the model started has the gateway above it, or Hermes' mark on what its turns start, which also goes where a process leaves its parent,
// as with tmux. What can't be seen doesn't count as a person's.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { inATool } from "../../lib/person.mjs";
import { isCommand } from "./records.mjs";

const LOOP_MS = 15e3; // what a loop enters is there much sooner
const ALSO = ["HERMES_DELEGATED_CHILD_CONTEXT", "HERMES_KANBAN_TASK"]; // besides what lib/person.mjs knows

const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);
const port = (address) => Number(/:(\d+)$/.exec(address)?.[1]);

// Three things about this computer. `connections`: who has one, as [from, to, pid], from both ends, and who waits for some, as
// [port, 0, pid]. `programs`: [pid, parent, name]. And how one of them was `started`: [command, environment], where nothing that can be
// seen is "". macOS has commands for that. It keeps the environment of its own programs to itself, of perl or sh for example.
const run = (file, ...args) => new Promise((resolve) => { execFile(file, args, { timeout: 5000, maxBuffer: 64e6, env: { LC_ALL: "C" } }, (e, out) => resolve(e ? "" : out)); });
const mac = {
  connections: async () => {
    let pid = 0;
    return lines(await run("/usr/sbin/lsof", "-nP", "-iTCP", "-sTCP:ESTABLISHED,LISTEN", "-Fpn")).flatMap((l) => {
      if (l[0] === "p") pid = Number(l.slice(1));
      const [from, to = 0] = l.slice(1).split("->").map(port);
      return l[0] === "n" ? [[from, to, pid]] : [];
    });
  },
  programs: async () => lines(await run("/bin/ps", "-A", "-ww", "-o", "pid=,ppid=,comm=")).map((l) => l.split(/\s+/)).map(([pid, parent, ...name]) => [Number(pid), Number(parent), path.basename(name.join(" "))]),
  started: async (pid) => {
    const [command, all] = await Promise.all([[], ["-E"]].map(async (more) => (await run("/bin/ps", ...more, "-ww", "-o", "command=", "-p", String(pid))).trim()));
    return [command, command && all.startsWith(command) ? all.slice(command.length).trim() : ""];
  },
};

// Linux has files, and often none of the commands. What belongs to somebody else can't be read.
export const linux = (proc = "/proc") => {
  const mine = (how, at) => { try { return how(`${proc}/${at}`); } catch { return ""; } }, read = (at) => mine((f) => fs.readFileSync(f, "utf8"), at);
  const pids = () => fs.readdirSync(proc).filter((name) => /^\d+$/.test(name));
  const hex = (address) => parseInt(address.split(":")[1], 16);
  return {
    connections: async () => {
      const open = lines(`${read("net/tcp")}\n${read("net/tcp6")}`).map((l) => l.split(/\s+/)).filter((c) => c[3] === "01" || c[3] === "0A");
      const sockets = new Map(open.map((c) => [`socket:[${c[9]}]`, [hex(c[1]), hex(c[2])]]));
      return pids().flatMap((pid) => [...mine(fs.readdirSync, `${pid}/fd`)].flatMap((fd) => {
        const ends = sockets.get(mine(fs.readlinkSync, `${pid}/fd/${fd}`));
        return ends ? [[...ends, Number(pid)]] : [];
      }));
    },
    programs: async () => pids().map((pid) => { const [, name = "", parent] = /\((.*)\) \S+ (\d+)/s.exec(read(`${pid}/stat`)) || []; return [Number(pid), Number(parent), name]; }), // the name can be anything
    started: async (pid) => ["cmdline", "environ"].map((file) => read(`${pid}/${file}`).replaceAll("\0", " ").trim()),
  };
};

const computer = process.platform === "linux" ? linux() : mac;

// Hermes gives AI_AGENT to its own terminals as well.
function byATool(environment) {
  const env = Object.fromEntries([...environment.matchAll(/(?:^|\s)([A-Z][A-Z0-9_]*)=(\S+)/g)].map(([, name, value]) => [name, value]));
  if (env.AI_AGENT === "hermes-agent") delete env.AI_AGENT;
  return ALSO.some((name) => env[name]) || inATool(env);
}

// Throws if it may have been anything else than a person at a terminal. `pid`, `clients` and `sent` are what the plugin saw, and `when` is
// when. `ours`: the pids of slash-rc's own for other sessions. Returns the commands that started the clients.
export async function byAPerson(session, { pid, clients = [], sent, when }, ours) {
  const { gateway, sid, waiting } = session, no = (why) => new Error(`Only a person can share a session${why}`);
  if (clients.length && sent === false) throw no(": open it in Hermes' terminal, and type /slash-rc there.");
  // Hermes takes this command in many spellings, and under names that people give it. So any command in a message counts, and in a loop.
  if (waiting.some((m) => m.status === "started" && isCommand(m.text))) {
    throw no(". Hermes is at a message with a command in it right now, so this may have come from there. Type /slash-rc in Hermes' terminal when that is done.");
  }
  // A person's own terminal enters what is in a loop, whoever has set that.
  const { control: { loop } } = await gateway.call("session.control.read", { session_id: sid });
  if (isCommand(loop?.prompt) && when - loop.last_fired_at * 1000 < LOOP_MS) {
    throw no(". A /loop entered a command here just now, so this may have come from there. Type /slash-rc again in a moment, or after /loop stop.");
  }
  return onlyPeople({ port: gateway.port, pid }, clients, ours);
}

// Throws if one of the clients isn't a person's, or if that can't be told.
export async function onlyPeople(gateway, clients, ours, { connections, programs, started } = computer) {
  const no = (why, then) => new Error(`${why}, so it can't tell whether a person typed this. ${then}`);
  const [all, running] = await Promise.all([connections(), programs()]), about = new Map(running.map(([pid, parent, name]) => [pid, { parent, name }]));
  const at = (from, to) => all.filter((c) => c[0] === from && c[1] === to).map((c) => c[2]);
  const served = at(gateway.port, 0).some((pid) => pid === gateway.pid || about.get(pid)?.parent === gateway.pid); // with webapp.isolate_listener, a child waits there for it
  if (!clients.length || !served || !about.has(process.pid) || !all.some((c) => c[1] === gateway.port && c[2] === process.pid)) {
    throw no("slash-rc can't see who is connected to Hermes", "With plugins.isolation: host in Hermes' settings, that is always so.");
  }

  // Who is at the other end. Some pass on what others send, as `hermes serve` does: then also who is connected to those.
  const found = new Set();
  const meet = (from, to) => {
    const pids = at(from, to);
    if (!pids.length && at(to, from).length) throw no("Somebody is connected to Hermes whom slash-rc can't see, from another computer for example", "Type it again when that has ended.");
    if (!pids.length) throw no("A program hung up on Hermes when this was typed, and slash-rc can't see any more which one", "Type it again.");
    for (const pid of pids) {
      if (pid === gateway.pid || ours.includes(pid) || found.has(pid)) continue;
      found.add(pid);
      for (const [here, back] of all.filter((c) => c[2] === pid && c[1] && at(c[0], 0).includes(pid))) meet(back, here);
    }
  };
  for (const client of clients) meet(client, gateway.port);

  const others = [...found], how = await Promise.all(others.map(started));
  others.forEach((client, i) => {
    const [, environment] = how[i], who = `${about.get(client)?.name.replace(/[^\x20-\x7e]/g, "?").slice(0, 60) || "a program"} (process ${client})`;
    let made = byATool(environment);
    for (let pid = client; pid > 1 && !made; pid = about.get(pid)?.parent) made = pid === gateway.pid;
    if (made) throw new Error(`Only a person can share a session, and a program that an AI tool started is connected to Hermes right now: ${who}. Type it again when that has ended.`);
    if (!environment || !about.has(client)) throw no(`slash-rc can't see who started ${who}, which is connected to Hermes`, "Type it again when that has ended.");
  });
  return how.map(([command]) => command);
}
