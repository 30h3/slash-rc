// Whether a person typed /slash-rc. Hermes runs a command for whoever is connected to its gateway, and doesn't say who that was: the
// model only has to run `hermes` in a shell of its own to be a client like any other.
//
// So this looks at everybody who is connected. All of them have to be programs that a person started. One that the model started has the
// gateway above it, or Hermes' mark on what its turns start, which also goes where a process leaves its parent, as with tmux.
import { execFile } from "node:child_process";
import fs from "node:fs";
import { inATool } from "../../lib/person.mjs";

const ALSO = ["HERMES_DELEGATED_CHILD_CONTEXT", "HERMES_KANBAN_TASK"]; // besides what lib/person.mjs knows

const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);
const port = (address) => Number(/:(\d+)$/.exec(address)?.[1]);

// Three things about this computer: `connections` to a port as [from, to, pid], from both ends; `parents` as [pid, parent]; and how a
// process was `started`, which is its command, and its environment behind that. macOS has commands for them.
const run = (file, ...args) => new Promise((resolve) => { execFile(file, args, { timeout: 5000, maxBuffer: 64e6, env: { LC_ALL: "C" } }, (e, out) => resolve(out || "")); });
const mac = {
  connections: async (to) => {
    let pid = 0;
    return lines(await run("/usr/sbin/lsof", "-nP", `-iTCP:${to}`, "-sTCP:ESTABLISHED", "-Fpn")).flatMap((l) => {
      if (l[0] === "p") pid = Number(l.slice(1));
      return l[0] === "n" ? [[...l.slice(1).split("->").map(port), pid]] : [];
    });
  },
  parents: async () => lines(await run("/bin/ps", "-A", "-o", "pid=,ppid=")).map((l) => l.split(/\s+/).map(Number)),
  started: (pid) => run("/bin/ps", "-E", "-ww", "-o", "command=", "-p", String(pid)),
};

// Linux has files, and often none of the commands. What belongs to somebody else can't be read, and isn't asked for.
export const linux = (proc = "/proc") => {
  const mine = (how, at) => { try { return how(`${proc}/${at}`); } catch { return ""; } }, read = (at) => mine((f) => fs.readFileSync(f, "utf8"), at);
  const pids = () => fs.readdirSync(proc).filter((name) => /^\d+$/.test(name));
  const hex = (address) => parseInt(address.split(":")[1], 16);
  return {
    connections: async () => {
      const established = lines(`${read("net/tcp")}\n${read("net/tcp6")}`).map((l) => l.split(/\s+/)).filter((c) => c[3] === "01");
      const sockets = new Map(established.map((c) => [`socket:[${c[9]}]`, [hex(c[1]), hex(c[2])]]));
      return pids().flatMap((pid) => [...mine(fs.readdirSync, `${pid}/fd`)].flatMap((fd) => {
        const ends = sockets.get(mine(fs.readlinkSync, `${pid}/fd/${fd}`));
        return ends ? [[...ends, Number(pid)]] : [];
      }));
    },
    parents: async () => pids().map((pid) => [Number(pid), Number(read(`${pid}/stat`).replace(/^.*\)/s, "").trim().split(" ")[1])]), // after the name, which can be anything
    started: async (pid) => `${read(`${pid}/cmdline`)}\0${read(`${pid}/environ`)}`.replaceAll("\0", " "),
  };
};

const computer = process.platform === "linux" ? linux() : mac;

// Hermes gives AI_AGENT to its own terminals as well.
function byATool(text) {
  const env = Object.fromEntries([...text.matchAll(/(?:^|\s)([A-Z][A-Z0-9_]*)=(\S+)/g)].map(([, name, value]) => [name, value]));
  if (env.AI_AGENT === "hermes-agent") delete env.AI_AGENT;
  return ALSO.some((name) => env[name]) || inATool(env);
}

// Throws if one of them isn't a person's, or if that can't be told. `ours`: the pids of slash-rc's own. Returns how the others were started.
export async function onlyPeople(to, ours, { connections, parents, started } = computer) {
  const [all, above] = await Promise.all([connections(to), parents()]), parent = new Map(above);
  const gateway = new Set(all.filter((c) => c[0] === to).map((c) => c[2])), clients = new Set(all.filter((c) => c[1] === to).map((c) => c[2]));
  if (!clients.has(process.pid) || !gateway.size || !parent.has(process.pid)) throw new Error("slash-rc can't see who is connected to Hermes, so it can't tell whether a person typed this.");
  const others = [...clients].filter((pid) => !ours.includes(pid) && !gateway.has(pid));
  const how = await Promise.all(others.map((pid) => started(pid)));
  others.forEach((client, i) => {
    let made = byATool(how[i]);
    for (let pid = client; pid > 1 && !made; pid = parent.get(pid)) made = gateway.has(pid);
    if (made) throw new Error(`Only a person can share a session, and a program that an AI tool started is connected to Hermes right now (process ${client}). Type it again when that has ended.`);
  });
  return how;
}
