// Puts $slash-rc into Codex for this user, which the terminal and the ChatGPT app share: entries in its list of hooks, and a skill, so that Codex
// knows the name. One of them takes the line that a person types. The other two are for the app, where a phone answers through them: see app.mjs.
// They only point to ~/.slash-rc/current, and so follow slash-rc's updates. Codex runs a new hook only after the person has looked at it and said
// that they trust it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { P } from "../../lib/paths.mjs";
import { codexHome } from "./app-server.mjs";

export const app = "Codex CLI";

const SKILL = path.join("skills", "slash-rc"); // copied: Codex would follow a link to where it finds a plugin, and call it $slash-rc:slash-rc
const FILES = ["SKILL.md", path.join("agents", "openai.yaml")];
const at = (...p) => path.join(codexHome(), ...p);
const short = (file) => (file.startsWith(`${os.homedir()}${path.sep}`) ? `~${file.slice(os.homedir().length)}` : file);
const read = (file) => { try { return fs.readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return ""; throw e; } };

// The entries, by event, as Codex shows them to the person who is to trust them, and runs them with their shell. Without slash-rc the first does
// nothing. The others come before each step of every session. So they look for the folder that is there only while one is shared from the app, and
// start nothing without it.
const word = (file) => (/^[\w./~-]+$/.test(short(file)) ? short(file) : `'${file.replaceAll("'", `'\\''`)}'`); // a ~ in quotes would stay one
const HOOK = word(path.join(P.current, "adapters", "codex", "hook.sh")), SHARED = word(path.join(P.home, "codex-app"));
const phone = (statusMessage) => ({ type: "command", command: `test ! -d ${SHARED} || ${HOOK}`, timeout: 3700, statusMessage }); // a phone has an hour to answer
const ENTRIES = {
  UserPromptSubmit: { type: "command", command: `test ! -x ${HOOK} || ${HOOK}`, timeout: 30, statusMessage: "slash-rc" },
  PreToolUse: phone("slash-rc: Stop, and questions, on your phone"),
  PermissionRequest: phone("slash-rc: asking on your phone"),
};
const key = (event) => event.replace(/(?<=.)[A-Z]/g, "_$&").toLowerCase(); // as config.toml has it
const ours = (hook) => typeof hook?.command === "string" && hook.command.includes("/adapters/codex/hook.sh");

// Codex's lists of the person's hooks, one for each event, and where slash-rc is in them: the number of the group, and of the hook in there.
function hooks() {
  const text = read(at("hooks.json"));
  let data;
  try { data = JSON.parse(text.trim() || "{}"); } catch { /* said below */ }
  const lists = Object.keys(ENTRIES).map((event) => ({ event, list: data?.hooks?.[event] ?? [] }));
  if (!data || Array.isArray(data) || !lists.every(({ list }) => Array.isArray(list))) throw new Error(`${short(at("hooks.json"))} isn't a list of hooks that Codex can read, so nothing was changed. Fix it first.`);
  for (const l of lists) {
    l.group = l.list.findIndex((g) => g?.hooks?.some?.(ours));
    l.hook = l.group < 0 ? -1 : l.list[l.group].hooks.findIndex(ours);
  }
  return { text, data, lists };
}

// Puts a file in the place of the old one, with the same permissions, and behind the link if it is one.
function write(file, text) {
  let real = file, mode = 0o600;
  try { real = fs.realpathSync(file); ({ mode } = fs.statSync(real)); } catch { /* a new one */ }
  const tmp = `${real}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.chmodSync(tmp, mode & 0o777);
  fs.renameSync(tmp, real);
}
const save = ({ text, data }) => write(at("hooks.json"), JSON.stringify(data, null, /^[ \t]+/m.exec(text)?.[0] ?? 2) + (text && !text.endsWith("\n") ? "" : "\n"));

export function installed() {
  try {
    return hooks().lists.some((l) => l.group >= 0);
  } catch {
    return false;
  }
}

export function install() {
  if (!fs.existsSync(codexHome())) throw new Error(`There is no ${short(codexHome())} yet. Start Codex once, then run this again.`);
  const config = read(at("config.toml"));
  if (/^\s*\[plugins\."slash-rc@/m.test(config)) throw new Error("Codex has slash-rc as a plugin already, so nothing was changed. codex plugin remove slash-rc@slash-rc takes it out.");
  const h = hooks();
  h.data.hooks ??= {};
  for (const { event, list, group, hook } of h.lists) {
    if (group >= 0) list[group].hooks[hook] = ENTRIES[event];
    else h.data.hooks[event] = [...list, { hooks: [ENTRIES[event]] }]; // the last one: Codex keeps what it trusts by number
  }
  save(h);

  for (const f of FILES) {
    fs.mkdirSync(path.dirname(at(SKILL, f)), { recursive: true });
    fs.copyFileSync(fileURLToPath(new URL(path.join(SKILL, f), import.meta.url)), at(SKILL, f));
  }
  return [
    `$slash-rc is in ${app} now:`,
    `  ${short(at("hooks.json"))}  an entry under UserPromptSubmit, which takes the lines that begin with $slash-rc,`,
    "    and one each under PreToolUse and PermissionRequest, for a phone's answers to the ChatGPT app",
    `  ${short(at(SKILL))}  a skill, so that Codex knows the name`,
    "In a terminal: start Codex, again if it is open. It asks once whether you trust the new hooks, and doesn't run them before that.",
    "Then type $slash-rc in a session, and Enter twice: the first one only completes the word.",
    "In the ChatGPT app, if you have it: quit it and open it again. In a Codex session the message field has a small hook with a yellow dot then,",
    "Review hooks: allow the ones of slash-rc there, once. Then type $slash-rc.",
    ...(/^\s*\[\[?hooks\.(?!state\b)/m.test(config) ? ["You have hooks in config.toml as well. Codex will mention that they are in two places. Both work."] : []),
  ];
}

export function uninstall() {
  const h = hooks(), gone = [], there = h.lists.filter((l) => l.group >= 0);
  if (there.length) {
    let trusted = false, later = false;
    for (const { event, list, group, hook } of there) {
      later ||= list.length - 1 > group;
      trusted = forget(`${at("hooks.json")}:${key(event)}:${group}:${hook}`) || trusted;
      list[group].hooks.splice(hook, 1);
      if (!list[group].hooks.length) list.splice(group, 1);
      if (!list.length) delete h.data.hooks[event];
    }
    if (!Object.keys(h.data.hooks).length) delete h.data.hooks;
    if (Object.keys(h.data).length) save(h);
    else fs.rmSync(at("hooks.json"));
    gone.push(`  ${short(at("hooks.json"))}  its entries${trusted ? ", and in config.toml that you trusted them" : ""}`);
    if (later) gone.push("  Codex numbers hooks, so it will ask again about the ones that came after them.");
  }
  if (fs.existsSync(at(SKILL, FILES[0]))) {
    for (const f of FILES) fs.rmSync(at(SKILL, f), { force: true });
    for (const dir of [path.join(SKILL, "agents"), SKILL, "skills"]) try { fs.rmdirSync(at(dir)); } catch { /* there is something else in it */ }
    gone.push(`  ${short(at(SKILL))}`);
  }
  return gone.length ? [`$slash-rc was taken out of ${app}:`, ...gone] : [`$slash-rc wasn't in ${app}.`];
}

// Codex writes down what a person trusts as tables in config.toml. This takes one out, and the heading above them if it was the only one.
function forget(key) {
  const lines = read(at("config.toml")).split("\n");
  const cut = (title) => {
    const from = lines.indexOf(title);
    if (from < 0) return false;
    let to = from + 1;
    while (/^\s*[\w-]+\s*=/.test(lines[to] ?? "")) to++;
    if (from && !lines[from - 1] && !lines[to]) to++; // and one of the empty lines around it
    lines.splice(from, to - from);
    return true;
  };
  if (!cut(`[hooks.state.${JSON.stringify(key)}]`)) return false;
  if (!lines.some((l) => l.startsWith("[hooks.state."))) cut("[hooks.state]");
  write(at("config.toml"), lines.join("\n"));
  return true;
}
