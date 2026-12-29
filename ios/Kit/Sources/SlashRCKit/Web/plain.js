// Text shown exactly as it is, for something a person is about to approve: whitespace kept, and whatever can't be seen or
// could change how the rest reads turned into a visible mark. The caller puts the parts on the page as text, never markup.

const NAMES = {
  0x00: "NUL", 0x07: "BEL", 0x08: "backspace", 0x0b: "vertical tab", 0x0c: "form feed", 0x0d: "carriage return", 0x1b: "ESC", 0x7f: "DEL",
  0x85: "next line", 0xa0: "no-break space", 0xad: "soft hyphen", 0x61c: "Arabic letter mark", 0x200b: "zero-width space", 0x200c: "zero-width non-joiner",
  0x200d: "zero-width joiner", 0x200e: "left-to-right mark", 0x200f: "right-to-left mark", 0x2028: "line separator", 0x2029: "paragraph separator",
  0x202a: "left-to-right embedding", 0x202b: "right-to-left embedding", 0x202c: "end of direction change", 0x202d: "left-to-right override",
  0x202e: "right-to-left override", 0x2060: "word joiner", 0x2066: "left-to-right isolate", 0x2067: "right-to-left isolate", 0x2068: "first strong isolate",
  0x2069: "end of isolate", 0x2800: "blank Braille pattern", 0xfeff: "zero-width no-break space", 0xfffc: "object replacement character",
};

// An emoji sequence uses joiners and variation selectors legitimately.
const EMOJI = /\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}]?\uFE0F?(?:\u200D\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}]?\uFE0F?)*/uy;
const HIDDEN = /[\u2800\uFFFC\u{1D159}\u{13441}\u{13442}\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|(?! )\p{Zs}/uy;
const BLANK_LINES = /\n(?:[ \t]*\n){3,}/y; // a run that could push the rest out of sight
const SPACES = /[ \t]{16,}/y;
// Alphabets with letters drawn like Latin ones, which have no business right beside those.
const KIN = "\\p{Script=Cyrillic}\\p{Script=Greek}\\p{Script=Armenian}\\p{Script=Cherokee}\\p{Script=Coptic}\\p{Script=Lisu}";
const FOREIGN = new RegExp(`[${KIN}]`, "u"), LOOKALIKE = new RegExp(`\\p{Script=Latin}[${KIN}]|[${KIN}]\\p{Script=Latin}`, "u");
// Signs drawn like those an address or a path is taken apart by, in the middle of one: https://a.example\u2215@b.example goes to b.example.
const SIGN = /(?<=[!-~])[\u01c3\u2024\u2044\u2215\u2216\u2236\u29f5\u29f8\u29f9\ua789\ufe52\ufe55\ufe68\ufe6b\uff01-\uff5e](?=[!-~])/uy;
const OTHER = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;
// Letters drawn like Latin ones. A whole word of them, "\u0440\u0430\u0443\u0440\u0430", has no Latin neighbour to give it away.
const DOUBLE = "\u0430\u0435\u043e\u0440\u0441\u0443\u0445\u0456\u0458\u0455\u04bb\u04cf\u0501\u051b\u051d\u0410\u0412\u0415\u041a\u041c\u041d\u041e\u0420\u0421\u0422\u0423\u0425\u0405\u0406\u0408\u04c0\u050c\u051a\u051c\u03b1\u03b9\u03bd\u03bf\u03c1\u03c5\u0391\u0392\u0395\u0396\u0397\u0399\u039a\u039c\u039d\u039f\u03a1\u03a4\u03a5\u03a7\u03f2\u03f3";
const DOUBLES = new RegExp(`(?<![\\p{Script=Cyrillic}\\p{Script=Greek}])[${DOUBLE}]+(?![\\p{Script=Cyrillic}\\p{Script=Greek}])`, "gu");
const PLAINLY_OTHER = new RegExp(`(?![${DOUBLE}])[\\p{Script=Cyrillic}\\p{Script=Greek}]`, "u");

// Where such words are: always when Latin letters are part of the same path, address or name, and elsewhere unless the text is
// plainly written in that alphabet, where words like that are ordinary.
function disguised(s) {
  const at = new Set();
  if (!OTHER.test(s)) return at;
  const ordinary = PLAINLY_OTHER.test(s);
  for (const { 0: chunk, index } of s.matchAll(/[^\s"'`]+/g)) {
    if (!OTHER.test(chunk) || (ordinary && !/\p{Script=Latin}/u.test(chunk))) continue;
    for (const { 0: name, index: from } of chunk.matchAll(/[^/\\.:@?=&#,;|<>()[\]{}]+/g)) {
      if (PLAINLY_OTHER.test(name)) continue; // as in "\u043e-\u043d\u0430\u0441": nobody reads that as Latin
      for (const m of name.matchAll(DOUBLES)) for (let i = 0; i < m[0].length; i++) at.add(index + from + m.index + i);
    }
  }
  return at;
}

const code = (cp) => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;

// Whether a line begins with dozens of quote marks or bullets, one in the other. The library that reads Markdown takes many seconds for
// that, and nobody writes it on purpose. Such a text is shown as it is.
const DEEP = /^[ \t]*(?:>[ \t]*|(?:[-+*]|\d{1,9}[.)])[ \t]+){30}/m;
export const isDeep = (text) => DEEP.test(text);

// { parts: [{ kind: "text" | "mark" | "gap" | "odd", text, label? }], hidden, odd, lines }
//   mark  a character that can't be seen: `text` names it by number, `label` in words
//   gap   a long run of blank space, counted instead of shown
//   odd   a letter from another alphabet that passes for a Latin one, or a sign that passes for / or :
export function inspect(input) {
  const s = String(input ?? "");
  const parts = [], double = disguised(s);
  let hidden = 0, odd = 0, run = "";
  const flush = () => { if (run) parts.push({ kind: "text", text: run }); run = ""; };
  const add = (part) => { flush(); parts.push(part); };
  const at = (re, i) => { re.lastIndex = i; return re.exec(s)?.[0] || null; };
  for (let i = 0; i < s.length;) {
    const c = s[i];
    let m;
    if (c === "\n" && (m = at(BLANK_LINES, i))) {
      const n = m.split("\n").length - 2;
      run += "\n";
      add({ kind: "gap", text: `${n} blank lines`, label: `${n} blank lines` });
      run = "\n";
      i += m.length;
    } else if ((c === " " || c === "\t") && (m = at(SPACES, i))) {
      const indent = i === 0 || s[i - 1] === "\n";
      if (indent && m.length <= 40) run += m;
      else add({ kind: "gap", text: `${m.length} spaces`, label: `${m.length} spaces` });
      i += m.length;
    } else if (c === "\n" || c === "\t" || (c >= " " && c <= "~")) {
      run += c;
      i++;
    } else if ((m = at(EMOJI, i))) {
      run += m;
      i += m.length;
    } else if ((m = at(HIDDEN, i))) {
      const cp = m.codePointAt(0);
      hidden++;
      add({ kind: "mark", text: code(cp), label: NAMES[cp] || "hidden character" });
      i += m.length;
    } else {
      const ch = String.fromCodePoint(s.codePointAt(i));
      if (at(SIGN, i)) {
        odd++;
        add({ kind: "odd", text: ch, label: `${code(ch.codePointAt(0))}, not the sign it looks like` });
      } else if (double.has(i) || (FOREIGN.test(ch) && LOOKALIKE.test(s.slice(Math.max(0, i - 2), i + ch.length + 2)))) {
        odd++;
        add({ kind: "odd", text: ch, label: `${code(ch.codePointAt(0))}, not a Latin letter` });
      } else run += ch;
      i += ch.length;
    }
  }
  flush();
  return { parts, hidden, odd, lines: s ? s.split("\n").length : 0 };
}

// What a part of a request is, in words. `first`: comes before everything else, in a block of its own, with a `sign` if it is text that
// goes or comes. `warn`: deserves a second look. `per`: a time, and how many of its units make a second. `words`: something to read; anything
// else is a name, a place or a value, and counts character by character.
const IS = {
  command: { label: "Command", first: true }, code: { label: "Program", first: true }, file: { label: "File", first: true }, notebook: { label: "Notebook", first: true },
  cut: { label: "Remove", first: true, sign: "−" }, add: { label: "Add", first: true, sign: "+" }, whole: { label: "New contents", first: true }, cell: { label: "New contents", first: true, sign: "+" },
  patch: { label: "Changes", first: true }, plan: { label: "Plan", first: true }, address: { label: "Address", first: true }, reach: { label: "Address", first: true }, read: { label: "File", first: true },
  typed: { label: "Types into a running program", first: true }, granted: { label: "For the rest of this turn", first: true },
  about: { label: "%who says", words: true }, place: { label: "Runs in" }, prompt: { label: "Prompt", words: true }, task: { label: "Prompt", words: true }, query: { label: "Search" }, pattern: { label: "Pattern" }, path: { label: "Path" },
  ms: { label: "Time limit", per: 1000 }, seconds: { label: "Time limit", per: 1 }, most: { label: "Waits at most", per: 1000 }, wait: { label: "In the background after", per: 1000 }, waits: { label: "In the background after", per: 1 },
  background: { label: "Runs in the background", warn: true }, unboxed: { label: "Runs outside the sandbox", warn: true }, all: { label: "Replaces every match", warn: true },
  extra: { label: "Extra permissions", warn: true }, also: { label: "Also allows writing in", warn: true }, asker: { label: "Asked by" }, terminal: { label: "Terminal" }, where: { label: "Environment" },
  why: { label: "Why it asks", words: true }, details: { label: "Details", words: true }, would: { label: "What it would allow", words: true }, starts: { label: "Sets up" },
  known: { label: "To know about it", warn: true }, wrote: { label: "What the model wrote", warn: true }, made: { label: "Made up by the model", warn: true },
  asks: { label: "Asks for", first: true }, access: { label: "Asks for" }, script: { label: "The script that asks", first: true }, jobs: { label: "Jobs to add", first: true },
  leads: { label: "Leads to", warn: true }, does: { label: "What it does", words: true }, flagged: { label: "Flagged as", words: true }, stays: { label: "Goes on after the session", warn: true },
  effect: { label: "It would", words: true }, whom: { label: "To whom" }, as: { label: "As whom" }, undo: { label: "Can be undone", words: true }, unread: { label: "Not read by %who", warn: true },
};

// The question that a request puts, by what its tool does: the first of these parts that it has decides. Only for the tools below, whose
// parts are known: any other is asked for by name, and so is one that has something of the adapter's own before the call itself.
const QUESTIONS = {
  command: "Run this command?", code: "Run this program?", typed: "Type this into a running program?", granted: "Give %who these permissions?", patch: "Make these changes?", cut: "Make this change?",
  cell: "Change this notebook?", whole: "Write this file?", read: "Read this file?", address: "Open this address?", query: "Search the web for this?", task: "Start a subagent?",
};
const BEFORE = new Set(["asks", "script", "jobs"]);

// The names that each AI tool gives these parts in its own tools, in the order to show them, and the names inside a list of changes. Only
// what is in here gets a label: any other name may be one that the model has made up, so it stays as it is, and can't pose as the command.
// Under "" is what an adapter adds to any of its tool's requests. Where a name can mean different things, a function says which.
const CLAUDE = { command: "command", description: "about", timeout: "most", run_in_background: "background", dangerouslyDisableSandbox: "unboxed" };
const CLAUDE_EDIT = { old_string: "cut", new_string: "add", replace_all: "all" }, AGY_EDIT = { Target: "cut", Replacement: "add" };
const PAST = { dangerouslyDisableSandbox: "unboxed" }, COPILOT = { command: "command", description: "about", initial_wait: "waits", detach: "background", url: "address", path: "path", ...PAST }; // the last three are the adapter's
const CODEX = { description: "about", "extra permissions": "extra", environment: "where" }; // all but the command and what a server asks for are the adapter's names
const FIND = { pattern: "pattern", path: "path" };
const TOOLS = {
  claude: {
    Bash: CLAUDE, PowerShell: CLAUDE, Monitor: { command: "command", description: "about", timeout_ms: "ms" },
    Edit: { file_path: "file", ...CLAUDE_EDIT }, MultiEdit: { file_path: "file", edits: CLAUDE_EDIT }, Write: { file_path: "file", content: "whole" },
    NotebookEdit: { notebook_path: "notebook", new_source: "cell" }, Read: { file_path: "read" }, Grep: FIND, Glob: FIND,
    WebFetch: { url: "address", prompt: "prompt" }, WebSearch: { query: "query" }, Agent: { description: "about", prompt: "task" }, Workflow: { script: "code", description: "about" },
  },
  codex: {
    exec_command: { command: "command", ...CODEX }, "network access": { url: "reach", "asked by": "asker", ...CODEX }, write_stdin: { input: "typed", terminal: "terminal", ...CODEX },
    apply_patch: { patch: "patch", "also allows writing in": "also", description: "about" }, request_permissions: { "for the rest of this turn": "granted", ...CODEX },
  },
  copilot: {
    "": { "Asks for": "access" },
    bash: COPILOT, powershell: COPILOT, web_fetch: { url: "address", description: "about", ...PAST }, view: { path: "path", ...PAST },
    create: { path: "file", file_text: "whole", ...PAST }, edit: { path: "file", old_str: "cut", new_str: "add", ...PAST }, apply_patch: { patch: "patch", input: "patch", path: "file", ...PAST },
  },
  opencode: {
    // When its time is up, a command goes on in the background. One that was started there, or by a program, is stopped.
    shell: (i) => ({ command: "command", workdir: "place", timeout: i.background === true || own(i, "inside the program") ? "ms" : "wait", background: "background" }), execute: { code: "code" },
    edit: { path: "file", oldString: "cut", newString: "add", replaceAll: "all" }, write: { path: "file", content: "whole" }, patch: { patchText: "patch" },
    read: { path: "read" }, grep: FIND, glob: FIND, webfetch: { url: "address", timeout: "seconds" }, websearch: { query: "query" }, subagent: { description: "about", prompt: "task" },
  },
  antigravity: {
    run_command: { CommandLine: "command", toolSummary: "about", WaitMsBeforeAsync: "wait", IsDaemon: "background", BypassSandbox: "unboxed" },
    run_workflow: { Script: "code", ScriptPath: "file", Description: "about", Cwd: "place", WaitMsBeforeAsync: "wait" },
    edit_file: { Path: "file", ...AGY_EDIT, Edits: AGY_EDIT }, write_file: { Path: "file", Content: "whole" }, read_file: { Path: "read" },
  },
  openclaw: {
    "": {
      "why it asks": "why", "details of it": "details", "the plugin that asks": "asker", "what it would allow": "would", "sets up": "starts",
      "to know about it": "known", "what the model wrote": "wrote", "made up by the model": "made",
    },
    exec: { command: "command", title: "about", workdir: "place", timeoutSeconds: "seconds", yieldMs: "wait", background: "background", elevated: "unboxed" },
    process: { data: "typed", timeout: "ms" }, terminal: { data: "typed" }, web_fetch: { url: "address" }, apply_patch: { input: "patch" },
    write: { path: "file", content: "whole" }, edit: { path: "file", edits: { oldText: "cut", newText: "add" } }, read: { path: "read" }, ls: { path: "path" },
    file_write: { path: "file" }, file_fetch: { path: "read", timeoutMs: "ms" }, dir_fetch: { path: "path", timeoutMs: "ms" },
    sessions_spawn: { label: "about", task: "task", cwd: "place", runTimeoutSeconds: "seconds" }, sessions_send: { timeoutSeconds: "seconds" },
    message: { timeoutMs: "ms" }, gateway: { timeoutMs: "ms" }, automations: { timeoutMs: "ms" },
  },
  hermes: {
    "": {
      "asks for": "asks", "in the script": "script", "jobs to add": "jobs", "which is": "leads", "what it does": "does", "flagged as": "flagged", "why it asks": "why", "runs on": "where",
      "it would": "effect", "to whom": "whom", "as whom": "as", "can be undone": "undo", "not read by Hermes": "unread",
    },
    terminal: { command: "command", workdir: "place", timeout: "seconds", background: "background", persist_on_release: "stays" },
    execute_code: { code: "code" }, browser_exec: { code: "code", timeout_s: "seconds" }, process_manage: { timeout: "seconds" },
    write_file: { path: "file", content: "whole" }, patch: { path: "file", patch: "patch", ...CLAUDE_EDIT }, read_file: { path: "read" }, search_files: FIND,
    web_search: { query: "query" }, web_extract: { urls: "address" }, cronjob_manage: { prompt: "prompt", workdir: "place" },
  },
};
// What any other tool's adapter can call them, whatever its tools are called: see docs/harness.md.
const ANY = { ...CLAUDE, timeout: "ms", file_path: "file", ...CLAUDE_EDIT, edits: CLAUDE_EDIT, content: "whole", plan: "plan", url: "address" };
const LABELS = new Set(Object.values(IS).map((p) => p.label));
const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined); // a parameter can have any name, "constructor" too

const value = (v) => {
  if (typeof v === "string") return v;
  try { return JSON.stringify(v, null, 2) ?? String(v); } catch { return String(v); }
};

// Everything a request would do, in the order that matters: { title, tool, server, blocks: [{ label, text, sign? }],
// params: [{ label, text, warn, words? }], bare }. Every parameter the tool sent is in there under some label; nothing is dropped.
// `title` is the question it puts. `bare`: that says already what the one block is.
// `id` and `who`: whose tool it is, as the session says. `server`: the MCP server it comes from, where its name doesn't say so.
export function describe(tool, input, { id = "claude", who = "Claude", server = "" } = {}) {
  const i = input && typeof input === "object" && !Array.isArray(input) ? input : input == null ? {} : { input };
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool || "");
  const out = { tool: mcp ? mcp[2] : tool || "a tool", server: mcp ? mcp[1] : server, blocks: [], params: [] };
  // What an MCP server calls "timeout" or "description" is its own affair.
  const tools = own(TOOLS, id), its = out.server ? {} : !tools ? ANY : own(tools, tool || "") || (typeof i.plan === "string" ? { plan: "plan" } : {});
  const names = { ...(typeof its === "function" ? its(i) : its), ...tools?.[""] }; // the adapter's own words are about a server's tools, too
  const lay = (from, names, nth = "") => { // nth: which one in a list of changes
    const used = new Set();
    for (const [k, is] of Object.entries(names)) {
      const { first, label, sign } = IS[is] || {}, v = from[k];
      if (typeof is === "object" && Array.isArray(v)) v.forEach((e, n) => lay(e && typeof e === "object" ? e : { "": e }, is, `Change ${n + 1}: `));
      else if (first && (v !== undefined || nth)) out.blocks.push({ label: nth ? nth + label.toLowerCase() : label, text: v === undefined ? "" : value(v), ...(sign ? { sign } : {}) });
      else continue;
      used.add(k);
    }
    for (const [k, v] of Object.entries(from)) {
      if (used.has(k)) continue;
      const { label, per, warn, words } = IS[own(names, k)] || {}, yes = typeof v === "boolean", span = per && Number.isFinite(v);
      const text = yes ? (v ? "yes" : "no") : span ? `${v / per} second${v === per ? "" : "s"}` : value(v);
      out.params.push({ label: nth + (label ? label.replace("%who", () => who) : LABELS.has(k.replace(who, "%who")) ? `“${k}”` : k || "what else it says"), text, warn: !!warn && !!v, ...(yes || span || (words && typeof v === "string") ? { words: true } : {}) });
    }
  };
  lay(i, names);
  const known = !out.server && tools && own(tools, tool || ""), has = new Set();
  const look = (from, names) => { // which parts it has, those in a list of changes as well
    for (const [k, is] of Object.entries(names)) {
      if (typeof is === "object" && Array.isArray(from[k])) for (const e of from[k]) look(e && typeof e === "object" ? e : {}, is);
      else if (from[k] !== undefined) has.add(is);
    }
  };
  if (known) look(i, names);
  const kind = [...BEFORE].some((k) => has.has(k)) ? "" : Object.keys(QUESTIONS).find((k) => has.has(k)) || "";
  out.title = !kind ? `Allow ${out.tool}?` : out.blocks.filter((b) => b.sign === "−").length > 1 ? QUESTIONS.patch : QUESTIONS[kind].replace("%who", () => who);
  out.bare = !!kind && out.blocks.length === 1;
  return out;
}

// A request in a line or two, for the list of sessions. `code`: it is something that is on the computer, or would run there.
export function gist({ ask, tool, input, server }, names) {
  const short = (text) => String(text ?? "").split("\n").filter((l) => l.trim()).slice(0, 3).join("\n").slice(0, 300);
  if (ask === "question") return { text: short(input?.questions?.[0]?.question), code: false };
  if (ask === "plan") return { text: short(String(input?.plan ?? "").replace(/^[#\s]+/, "")), code: false };
  const d = describe(tool, input, { ...names, server });
  return { text: short((d.blocks[0] || d.params[0])?.text) || d.tool, code: true };
}
