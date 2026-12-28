// Puts $slash-rc into Codex CLI for this user: an entry in its list of hooks, which takes the line that a person types, and a skill, so
// that Codex knows the name. The entry only points to ~/.slash-rc/current, and so follows slash-rc's updates. Codex runs a new hook
// only after the person has looked at it and said that they trust it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { P } from "../../lib/paths.mjs";
import { codexHome } from "./app-server.mjs";

export const app = "Codex CLI";

const EVENT = "UserPromptSubmit";
const SKILL = path.join("skills", "slash-rc"); // copied: Codex would follow a link to where it finds a plugin, and call it $slash-rc:slash-rc
const FILES = ["SKILL.md", path.join("agents", "openai.yaml")];
const at = (...p) => path.join(codexHome(), ...p);
const short = (file) => (file.startsWith(`${os.homedir()}${path.sep}`) ? `~${file.slice(os.homedir().length)}` : file);
const read = (file) => { try { return fs.readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return ""; throw e; } };

// As Codex shows it to the person who is to trust it, and runs it with their shell. Without slash-rc it does nothing.
function command() {
  const file = path.join(P.current, "adapters", "codex", "hook.sh");
  const word = /^[\w./~-]+$/.test(short(file)) ? short(file) : `'${file.replaceAll("'", `'\\''`)}'`; // a ~ in quotes would stay one
  return `test ! -x ${word} || ${word}`;
}
const ours = (hook) => typeof hook?.command === "string" && hook.command.includes("/adapters/codex/hook.sh");

// Codex's list of the person's hooks, and where slash-rc is in it: the number of the group, and of the hook in there.
function hooks() {
  const text = read(at("hooks.json"));
  let data;
  try { data = JSON.parse(text.trim() || "{}"); } catch { /* said below */ }
  const list = data?.hooks?.[EVENT] ?? [];
  if (!data || Array.isArray(data) || !Array.isArray(list)) throw new Error(`${short(at("hooks.json"))} isn't a list of hooks that Codex can read, so nothing was changed. Fix it first.`);
  const group = list.findIndex((g) => g?.hooks?.some?.(ours));
  return { text, data, list, group, hook: group < 0 ? -1 : list[group].hooks.findIndex(ours) };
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
    return hooks().group >= 0;
  } catch {
    return false;
  }
}

export function install() {
  if (!fs.existsSync(codexHome())) throw new Error(`There is no ${short(codexHome())} yet. Start Codex once, then run this again.`);
  const config = read(at("config.toml"));
  if (/^\s*\[plugins\."slash-rc@/m.test(config)) throw new Error("Codex has slash-rc as a plugin already, so nothing was changed. codex plugin remove slash-rc@slash-rc takes it out.");
  const h = hooks();
  const entry = { type: "command", command: command(), timeout: 30, statusMessage: "slash-rc" };
  if (h.group >= 0) h.list[h.group].hooks[h.hook] = entry;
  else {
    h.data.hooks ??= {};
    h.data.hooks[EVENT] = [...h.list, { hooks: [entry] }]; // the last one: Codex keeps what it trusts by number
  }
  save(h);

  for (const f of FILES) {
    fs.mkdirSync(path.dirname(at(SKILL, f)), { recursive: true });
    fs.copyFileSync(fileURLToPath(new URL(path.join(SKILL, f), import.meta.url)), at(SKILL, f));
  }
  return [
    `$slash-rc is in ${app} now:`,
    `  ${short(at("hooks.json"))}  one entry under ${EVENT}: it takes the lines that begin with $slash-rc`,
    `  ${short(at(SKILL))}  a skill, so that Codex knows the name`,
    "Start Codex, again if it is open. It asks once whether you trust the new hook, and doesn't run it before that.",
    "Then type $slash-rc in a session, and Enter twice: the first one only completes the word.",
    ...(/^\s*\[\[?hooks\.(?!state\b)/m.test(config) ? ["You have hooks in config.toml as well. Codex will mention that they are in two places. Both work."] : []),
  ];
}

export function uninstall() {
  const h = hooks(), gone = [];
  if (h.group >= 0) {
    const { hooks: group } = h.list[h.group], later = h.list.length - 1 > h.group;
    const trusted = forget(`${at("hooks.json")}:user_prompt_submit:${h.group}:${h.hook}`);
    group.splice(h.hook, 1);
    if (!group.length) h.list.splice(h.group, 1);
    if (!h.list.length) delete h.data.hooks[EVENT];
    if (!Object.keys(h.data.hooks).length) delete h.data.hooks;
    if (Object.keys(h.data).length) save(h);
    else fs.rmSync(at("hooks.json"));
    gone.push(`  ${short(at("hooks.json"))}  its entry${trusted ? ", and in config.toml that you trusted it" : ""}`);
    if (later) gone.push("  Codex numbers hooks, so it will ask again about the ones that came after it.");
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
