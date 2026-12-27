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

// { parts: [{ kind: "text" | "mark" | "gap" | "odd", text, label? }], hidden, odd, lines }
//   mark  a character that can't be seen: `text` names it by number, `label` in words
//   gap   a long run of blank space, counted instead of shown
//   odd   a letter from another alphabet that passes for a Latin one, or a sign that passes for / or :
// Whether a line begins with dozens of quote marks or bullets, one in the other. The library that reads Markdown takes many seconds for
// that, and nobody writes it on purpose. Such a text is shown as it is.
const DEEP = /^[ \t]*(?:>[ \t]*|(?:[-+*]|\d{1,9}[.)])[ \t]+){30}/m;
export const isDeep = (text) => DEEP.test(text);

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

const NOTE = {
  description: "%who's description",
  timeout: "Time limit",
  run_in_background: "Runs in the background",
  dangerouslyDisableSandbox: "Runs outside the sandbox",
  replace_all: "Replaces every match",
  replaceAll: "Replaces every match",
  background: "Runs in the background",
  workdir: "Runs in",
  file_path: "File",
  notebook_path: "Notebook",
  url: "Address",
  prompt: "Prompt",
  query: "Search",
  pattern: "Pattern",
  path: "Path",
};
const named = (k) => (Object.hasOwn(NOTE, k) ? NOTE[k] : k); // a parameter can have any name, "constructor" too
const WARN = new Set(["dangerouslyDisableSandbox", "run_in_background", "replace_all", "background", "replaceAll"]);

// What comes first, by the names each tool gives its own requests: [parameter, label, sign]. A parameter that isn't here is
// still shown, under its own name.
const COMMAND = [["command", "Command"], ["cmd", "Command"], ["CommandLine", "Command"]];
const CHANGE = [
  ["file_path", "File"], ["path", "File"], ["Path", "File"],
  ["old_string", "Remove", "−"], ["old_str", "Remove", "−"], ["oldString", "Remove", "−"], ["Target", "Remove", "−"],
  ["new_string", "Add", "+"], ["new_str", "Add", "+"], ["newString", "Add", "+"], ["Replacement", "Add", "+"],
];
const WHOLE = [["file_path", "File"], ["path", "File"], ["Path", "File"], ["content", "New contents"], ["file_text", "New contents"], ["Content", "New contents"]];
const PATCH = [["patch", "Changes"], ["patchText", "Changes"], ["input", "Changes"], ["command", "Changes"], ...CHANGE];
const FIRST = {
  Bash: COMMAND, PowerShell: COMMAND, Monitor: COMMAND, bash: COMMAND, powershell: COMMAND, shell: COMMAND, exec_command: COMMAND, terminal: COMMAND, run_command: COMMAND,
  Edit: CHANGE, edit: CHANGE, edit_file: CHANGE,
  Write: WHOLE, write: WHOLE, create: WHOLE, write_file: WHOLE,
  apply_patch: PATCH, patch: PATCH,
  NotebookEdit: [["notebook_path", "Notebook"], ["new_source", "New contents", "+"]],
  WebFetch: [["url", "Address"]],
  ExitPlanMode: [["plan", "Plan"]],
};

const value = (v) => {
  if (typeof v === "string") return v;
  try { return JSON.stringify(v, null, 2) ?? String(v); } catch { return String(v); }
};

// Everything a request would do, in the order that matters: { tool, server, blocks: [{ label, text, sign? }],
// params: [{ label, text, warn }] }. Every parameter the tool sent is in there under some label; nothing is dropped.
// server: the MCP server the tool comes from, where its name doesn't say so.
export function describe(tool, input, { who = "Claude", server = "" } = {}) {
  const i = input && typeof input === "object" && !Array.isArray(input) ? input : input == null ? {} : { input };
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool || "");
  const out = { tool: mcp ? mcp[2] : tool || "a tool", server: mcp ? mcp[1] : server, blocks: [], params: [] };
  const used = new Set();
  const block = (key, label, sign) => {
    if (i[key] === undefined) return;
    used.add(key);
    out.blocks.push({ label, text: value(i[key]), ...(sign ? { sign } : {}) });
  };
  if (!out.server && Object.hasOwn(FIRST, tool || "")) for (const [key, label, sign] of FIRST[tool]) block(key, label, sign);
  else if (tool === "MultiEdit" && Array.isArray(i.edits)) {
    block("file_path", "File");
    used.add("edits");
    i.edits.forEach((e, n) => {
      const { old_string, new_string, ...rest } = e && typeof e === "object" ? e : { new_string: value(e) };
      out.blocks.push({ label: `Change ${n + 1}: remove`, text: value(old_string ?? ""), sign: "−" }, { label: `Change ${n + 1}: add`, text: value(new_string ?? ""), sign: "+" });
      for (const [k, v] of Object.entries(rest)) out.params.push({ label: `Change ${n + 1}: ${named(k)}`, text: value(v), warn: WARN.has(k) && !!v });
    });
  } else if (typeof i.plan === "string" && !out.server) block("plan", "Plan");
  // What an MCP server calls "timeout" or "description" is its own affair.
  const own = !out.server;
  for (const [k, v] of Object.entries(i)) {
    if (used.has(k)) continue;
    const plain = typeof v === "boolean" ? (v ? "yes" : "no") : own && k === "timeout" && Number.isFinite(v) ? `${v / 1000} seconds` : value(v);
    out.params.push({ label: own ? named(k).replace("%who", who) : k, text: plain, warn: own && WARN.has(k) && !!v });
  }
  return out;
}
