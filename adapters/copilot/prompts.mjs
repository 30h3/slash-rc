// Copilot's prompts as cards for a phone, and what a phone answers in Copilot's own terms. What a card shows is what the request
// itself carries: the command, the file and its change, the path or the address as Copilot will use them, and the call's other
// parameters next to it. What Copilot says about the call is in the notes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { changes } from "./records.mjs";

const list = (names) => new Intl.ListFormat("en").format(names.map((n) => `\`${n}\``));
const object = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : v == null ? {} : { input: v });
const given = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""));

// What Copilot's own tools take. A model can add a parameter of any name, and Copilot passes over it without a word. So one that the tool
// doesn't have is in quotes: it is no more than what the call says, and can't pose as what Copilot says about it. What other tools take
// isn't known here. Theirs are in quotes if they don't look like the name of a parameter.
const SHELL = ["command", "description", "shellId", "mode", "detach", "initial_wait"];
const TAKES = new Map(Object.entries({
  bash: SHELL, powershell: SHELL, view: ["path", "view_range", "forceReadLargeFiles"], create: ["path", "file_text"], edit: ["path", "old_str", "new_str"],
  apply_patch: ["input"], web_fetch: ["url", "max_length", "start_index", "raw"],
}));
const NAME = /^(?!dangerouslyDisableSandbox$)[-_$a-z][\w$.-]*$/;
const own = (args, takes) => Object.fromEntries(Object.entries(object(args)).map(([k, v]) => [(takes ? takes.includes(k) : NAME.test(k)) ? k : `“${k}”`, v]));

// Where a path leads, step by step as the system goes: through links, also to what isn't there yet, and back up from where they lead.
function follow(file) {
  let links = 40; // the system gives up at about as many
  const walk = (p) => {
    const up = path.dirname(p);
    if (up === p) return p;
    const dir = walk(up), at = path.join(dir, path.basename(p));
    let to;
    try { to = fs.readlinkSync(at); } catch { return at; } // no link, or nothing there yet
    if (!links--) throw new Error("links without an end");
    return walk(path.isAbsolute(to) ? to : `${dir}${path.sep}${to}`);
  };
  return walk(file);
}

// A path as the call has it, and where that is if it isn't where it seems. Copilot decides by that place, but its terminal tells it only
// if the path itself is a link, not if a folder on the way is one. `folder` is the one on the card. `froms` are those the path can start
// from, and of several places the ones outside of `folder` count: Copilot doesn't ask about the others.
const spelled = (p) => p.replace(/^\/private(?=\/(?:tmp|var|etc)(?:\/|$))/, ""); // macOS has these under both names
const atHome = (p) => p.replace(/^(?:~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, () => os.homedir()); // a command can say it like this
function place(file, folder, froms = []) {
  if (typeof file !== "string") return undefined; // the rest of the request is still worth showing
  const named = /[→\n]/.test(file) ? `“${file}”` : file, full = atHome(file);
  let at = ["?"]; // if that can't be told
  try {
    if (/^[~$]/.test(full)) throw new Error("only the shell knows");
    const all = [...new Set((froms.length ? froms : [folder]).map((from) => follow(path.isAbsolute(full) ? full : `${path.resolve(from)}${path.sep}${full}`)))];
    const inside = follow(path.resolve(folder)) + path.sep, out = all.filter((p) => !(p + path.sep).startsWith(inside));
    at = out.length ? out : all;
  } catch { /* it says so */ }
  return at.length === 1 && spelled(at[0]) === spelled(path.resolve(folder, full)) ? named : `${named} → ${at.join(" or ")}`;
}

// One prompt for one file, even when a patch changes several.
function write(p, call, cwd) {
  const [{ before, after } = {}, more] = p.fileEdits || [], args = own(call.args, TAKES.get(call.name)), says = { "Asks to": p.intention };
  const { path: _, file_text, old_str: cut, new_str: add, input: patch, ...rest } = args;
  // A move takes a file away from where it was. Copilot doesn't ask about that place, not even if it is outside of the project.
  const files = [...new Set([before?.path, p.fileName])].map((f) => place(f, cwd)).filter(Boolean).join("\n");
  // Copilot can't say yet what will change in a file that its sandbox keeps it from reading. The call does.
  if (!p.diff) return { tool: call.name, input: { ...args, ...given({ path: files }) }, says };
  if (!before && after && !more) return { tool: "create", input: { path: place(after.path, cwd), file_text: after.content, ...rest } };
  if (before && after && !more && before.path === after.path && typeof cut === "string" && typeof add === "string" && before.content.replace(cut, () => add) === after.content) {
    return { tool: "edit", input: { path: place(after.path, cwd), old_str: cut, new_str: add, ...rest } };
  }
  return { tool: "apply_patch", input: given({ patch: changes(p.diff), path: files }), says };
}

// What is said about a call goes into notes, each one line of at most 1000 characters. What doesn't fit stands with the parameters, to its
// last word: none of the model's has such a name there.
const note = (said) => said.join(": ");
const fits = (said) => note(said).length <= 1000 && !/[\p{Cc}\p{Cf}]/u.test(note(said));
const SUMMARY = "Command summary (automatic, may be incomplete)";

// { tool, server?, input, notes, cwd?, session? }. session: what Copilot offers for the rest of the session, { rule, result }: the words
// of its own dialog that go on from "Until the session ends, this also allows", and the answer that stands for them. Only those
// that hold when an extension gives the answer are here.
export function permission({ permissionRequest: r = {}, promptRequest: p = r, commandSummary }, call = {}, cwd = "") {
  call = { name: "", args: {}, ...call };
  const parts = (Array.isArray(r.commandSegments) ? r.commandSegments : []).map(object), cwdOf = parts[0]?.workingDirectory || r.workingDirectory;
  const takes = TAKES.get(call.name) || (r.kind === "shell" ? SHELL : undefined), args = own(call.args, takes);
  const card = (tool, input, says, more) => {
    // The sandbox isn't there for what asks to go past it: a command, an address, or a file.
    const all = Object.entries(given({ ...says, "Why outside the sandbox": p.requestSandboxBypassReason }));
    return {
      tool: tool || p.kind,
      input: { ...Object.fromEntries(all.filter((s) => !fits(s))), ...input, ...(p.requestSandboxBypass ? { dangerouslyDisableSandbox: true } : {}) },
      notes: all.filter(fits).map(note), ...(cwdOf ? { cwd: cwdOf } : {}), ...more,
    };
  };
  const session = (rule, approval) => (p.managedApprovalRequired || p.requestSandboxBypass || p.canOfferSessionApproval === false ? {} : { session: { rule, result: { kind: "approve-for-session", ...approval } } });
  // What shows the model this one file and does nothing else. The daemon allows that by itself for a picture that somebody has just sent.
  const reads = (file) => (call.name === "view" && object(call.args).path === file && !p.managedApprovalRequired ? { reads: file } : {});
  const shell = r.shellType === "powershell" ? "powershell" : "bash";
  switch (p.kind) {
    case "commands":
      return card(shell, { ...args, ...given({ command: p.fullCommandText, description: p.intention }) }, { "Copilot warns": p.warning, [SUMMARY]: commandSummary },
        p.commandIdentifiers?.length ? session(`${list(p.commandIdentifiers)} (including after resume)`, { approval: { kind: "commands", commandIdentifiers: p.commandIdentifiers } }) : {});
    case "write": {
      const { tool, input, says } = write(p, call, cwd);
      return card(tool, input, says, session("all file operations (including after resume)", { approval: { kind: "write" } }));
    }
    case "read":
      return card(call.name, { ...args, path: place(p.path, cwd) }, { "Asks to": p.intention }, reads(p.path));
    case "path": {
      // After a `cd` each part of a command has another folder. What a `>` writes to isn't among the words of any part.
      const froms = (f) => { const its = parts.filter((s) => s.staticTokens?.includes(f)); return [...new Set((its.length ? its : parts).map((s) => s.workingDirectory).filter(Boolean))]; };
      const paths = (p.paths || []).map((f) => place(f, cwdOf || cwd, froms(f))).join("\n");
      const how = p.accessKind === "read" ? "read" : p.accessKind === "write" ? "write" : "read or write";
      return card(call.name || shell, { ...args, ...given({ command: p.fullCommandText, description: p.intention }), path: paths },
        { "Asks to": `${how} outside the paths currently allowed for this session`, [SUMMARY]: commandSummary },
        { ...session(`${p.paths?.length === 1 ? "this path" : "these paths"}: ${paths.replaceAll("\n", ", ")}`, {}), ...(p.accessKind === "read" && p.paths?.length === 1 ? reads(p.paths[0]) : {}) });
    }
    case "url": {
      const origin = URL.canParse(p.url) ? new URL(p.url).origin : "null";
      return card(call.name || (r.fullCommandText ? shell : "web_fetch"), { ...args, ...given({ command: r.fullCommandText, description: p.intention, url: p.url }) },
        { "Asks to": "access this URL", "Redirected from": p.redirectedFrom },
        origin === "null" ? {} : session(`all URLs from "${origin}" (including after resume)`, { domain: origin }));
    }
    case "mcp":
      return card(p.toolName, own(p.args), {}, { server: p.serverDisplayName || p.serverName, ...session(`tool "${p.toolTitle || p.toolName}" from server "${p.serverDisplayName || p.serverName}"`, { approval: { kind: "mcp", serverName: p.serverName, toolName: p.toolName } }) });
    case "hook":
      return card(p.toolName, own(p.toolArgs, TAKES.get(p.toolName)), { "A hook asks": p.hookMessage || "whether this may run" });
    case "custom-tool":
      return card(p.toolName, own(p.args));
    default: { // one that this version of slash-rc doesn't know, with all that it says. What it doesn't say could pose as part of it, so that is in quotes
      const { kind, toolCallId, canOfferSessionApproval, assistedApproval, requestSandboxBypass, requestSandboxBypassReason, ...rest } = p, its = given(rest);
      return card(call.name, { ...own(call.args, [...(takes || []), ...Object.keys(its)]), ...its }, { "Asks for": kind });
    }
  }
}

// Without a word of feedback a refusal ends the turn, or the agent that asked, and Copilot waits for what the person says next.
const REFUSED = { kind: "reject" };
export const DECISIONS = { allowed: { kind: "approve-once" }, denied: REFUSED, stopped: REFUSED };

// Starting on a plan from a phone never turns on Autopilot, which goes on without asking.
const START = { interactive: "Accept plan and continue in Interactive execution mode", exit_only: "Exit to Interactive execution mode without running the plan" };

export function plan({ actions = [], planContent, summary }) {
  const action = Object.keys(START).find((a) => actions.includes(a));
  return action ? { action, input: given({ plan: planContent || summary, summary: planContent && summary }), notes: [`“Start” means: ${START[action]}`] } : null;
}

// A form: Copilot's own question, or an MCP server's. Each field is a question. Null if only the computer can show it.
export function form({ message = "", requestedSchema: schema, mode, elicitationSource }) {
  const all = Object.entries(schema?.properties || {}), must = new Set(schema?.required);
  if (mode === "url" || !all.length) return null;
  const fields = all.map(([key, f]) => {
    const many = f.type === "array", of = (many && f.items) || f, number = f.type === "integer" || f.type === "number";
    const options = of.oneOf || of.anyOf ? (of.oneOf || of.anyOf).map((o) => ({ label: String(o.title ?? o.const), value: o.const }))
      : of.enum ? of.enum.map((v, i) => ({ label: String(of.enumNames?.[i] ?? v), value: v }))
      : f.type === "boolean" ? [{ label: "Yes", value: true }, { label: "No", value: false }] : [];
    const free = !options.length || !elicitationSource; // Copilot's own questions take another answer too
    const preset = [f.default ?? []].flat();
    if (!options.length) options.push(...preset.map((v) => ({ label: String(v), value: v })));
    for (const o of options) if (preset.includes(o.value)) o.description = "The default";
    if (all.length > 1 && !must.has(key)) options.push({ label: "Leave this out" });
    const range = [f.minimum !== undefined && `at least ${f.minimum}`, f.maximum !== undefined && `at most ${f.maximum}`].filter(Boolean).join(" and ");
    const kind = number ? `a${f.type === "integer" ? " whole" : ""} number${range ? `, ${range}` : ""}` : f.format || "";
    // The line with a picture's path is no number, and no address either. And an MCP server sees no picture by it, only a path of this computer.
    const shot = !elicitationSource && !kind && !f.maxLength && !f.pattern;
    return { key, title: f.title || key, about: f.description || "", many, number, kind, options, free, shot, schema: f };
  });
  return {
    fields,
    questions: (wrong = "") => fields.map((f, i) => {
      const words = [i === 0 && wrong, i === 0 && message, f.about, f.kind && `(${f.kind})`].filter(Boolean).join("\n");
      return { ...(words && { header: f.title }), question: words || f.title, options: f.options.map(({ value, ...o }) => o), multiSelect: f.many, other: f.free, ...(f.shot ? {} : { pictures: false }) };
    }),
  };
}

// The form as it was filled in on a phone: { content }, or { wrong } if Copilot couldn't use it.
export function filled({ fields }, choices = []) {
  const content = {};
  for (const [i, f] of fields.entries()) {
    const typed = String(choices[i]?.other || "").trim();
    const picked = (choices[i]?.picked || []).map((n) => f.options[n]?.value).filter((v) => v !== undefined);
    if (f.number && typed) {
      const n = Number(typed);
      if (!Number.isFinite(n) || (f.schema.type === "integer" && !Number.isInteger(n)) || n < f.schema.minimum || n > f.schema.maximum) return { wrong: `“${typed}” doesn't fit: ${f.title} has to be ${f.kind}.` };
      content[f.key] = n;
    } else if (f.many && (picked.length || typed)) content[f.key] = [...picked, ...(typed ? [typed] : [])];
    else if (typed) content[f.key] = [...picked, typed].join(", ");
    else if (picked.length) content[f.key] = picked[0];
  }
  return { content };
}
