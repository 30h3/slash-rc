// Words that every place showing a session shares: the phone app, the iPhone app, and the daemon for chat apps.

// The same name, however somebody has typed it: an iPhone writes ’ in its own.
export const fold = (s) => String(s).normalize("NFKC").replace(/[‘’`´]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

// What to type for a phone at the computer: its name, or its id if another one has the same name or there is something odd in it. A phone chooses that itself,
// and what is said here can end up in a shell.
export const callOf = ({ id, name }, phones) => (/^[\p{L}\p{N}][\p{L}\p{N} .’-]*$/u.test(name) && phones.filter((p) => fold(p.name) === fold(name)).length < 2 ? name : id);

// What a session is doing.
export const STATES = { working: "Working", waiting: "Needs you", computer: "Asking at the computer", idle: "Ready", offline: "Not reachable" };

// A yes or no and nothing else, written where words go. Words never allow anything. While a request is open they say what to do instead, and
// nobody means that by "yes, go ahead": so these go nowhere, and whoever wrote them is told about the buttons.
const YES_OR_NO = "y|yes|yep|yeah|yup|n|no|nope|ok|okay|k|sure|fine|good|great|perfect|lgtm|go|allow|allowed|approve|approved|accept|proceed|continue|run|do|don['’]?t|deny|denied|reject|rejected|stop|once|always|never|not|please|thanks|si|sí|oui|non|ja|nein|sim|da|да|нет|👍|👎|👌|✅|❌";
const BESIDE = "sounds|looks|on|ahead|for|to|me|and|it|this|that|now"; // says neither by itself
const any = (words) => `(?:${words})\\p{Emoji_Modifier}?\\ufe0f?(?:[\\s,.!?]+|$|(?=\\p{Extended_Pictographic}))`;
export const VERDICT = new RegExp(`^(?:${any(BESIDE)})*${any(YES_OR_NO)}(?:${any(`${YES_OR_NO}|${BESIDE}`)})*$`, "iu");

// What became of a prompt.
// by: the phone it was done on or, with `app`, the person who did it in that chat app.
export function outcome(how, by, app) {
  const on = !by ? "" : app ? ` by ${by} in ${app}` : ` on ${by}`;
  switch (how) {
    case "allowed": return `Allowed${on}`;
    case "allowed-session": return `Allowed for the session${on}`;
    case "denied": return `Denied${on}`;
    case "answered": return `Answered${on}`;
    case "stopped": return `Stopped${on}`;
    case "timeout": return "Nobody answered in time";
    case "left": return "Left for the computer";
    case "expired": return "Only open at the computer now";
    case "allowed-computer": return "Allowed at the computer";
    case "denied-computer": return "Denied at the computer";
    case "answered-computer": return "Answered at the computer";
    case "ended": return "Still open when the session ended";
    case "off": return "Remote control was turned off";
    default: return "Closed at the computer";
  }
}

// Pictures on their way to the computer. n: how many of them are there.
export const onTheWay = (n, many) => (many === 1 ? "Sending the picture…" : `Sending ${n + 1} of ${many}…`);

// ---------------------------------------------------------------- what the tool shows: pictures, films, files and pages

// How large something is: "640 bytes", "693 kB", "1.2 MB", "38 MB".
export function bytes(n) {
  if (n < 1000) return `${n} byte${n === 1 ? "" : "s"}`;
  if (n < 999.5e3) return `${Math.round(n / 1e3)} kB`;
  const mega = n < 999.5e6, x = n / (mega ? 1e6 : 1e9);
  return `${x < 9.95 ? Number(x.toFixed(1)) : Math.round(x)} ${mega ? "MB" : "GB"}`;
}

// How far something is that is on its way: "12 of 38 MB", "300 kB of 1.2 MB".
export function soFar(n, size) {
  const [there, all] = [bytes(n), bytes(size)], unit = all.slice(all.indexOf(" "));
  return `${there.endsWith(unit) ? there.slice(0, -unit.length) : there} of ${all}`;
}

// By its type alone, which the computer has from the first bytes.
export const isPicture = ({ type }) => /^image\/(jpeg|png|webp|gif)$/.test(type), isFilm = ({ type }) => /^video\/(mp4|quicktime|webm)$/.test(type);

const KINDS = { "application/pdf": "PDF", "text/markdown": "Markdown", "text/html": "Web page", "text/plain": "Text" };
const GONE = { missing: "It isn't on your computer any more, or was changed since.", big: "It's too big to send to a phone.", room: "There was no room for it on your computer." };

// A file in a line below its name: "PDF · 1.2 MB". gone: why it can't be had, or "".
export function aboutFile({ name = "", type = "", size, gone }) {
  const kind = isPicture({ type }) ? "Picture" : isFilm({ type }) ? "Film" : KINDS[type] || /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toUpperCase() || "File";
  return { about: [kind, size >= 0 && bytes(size)].filter(Boolean).join(" · "), gone: gone ? GONE[gone] || GONE.missing : "" };
}

// The same for a page: "Artifact, updated". The tool chooses its title, so whoever would open it sees where it leads, unless that is claude.ai.
export function aboutPage({ what, again, url }) {
  const host = /^https:\/\/([^/?#]+)/.exec(url)?.[1] || "";
  return `${what}${again ? ", updated" : ""}${host && host !== "claude.ai" ? ` · ${host}` : ""}`;
}

// How many files of one message a phone doesn't get.
export const andMore = (n) => `${n} more ${n === 1 ? "is" : "are"} on your computer.`;

// ---------------------------------------------------------------- the quiet lines of a conversation

// For how long something goes on: "12s", "4m 05s", "1h 12m".
export function lasted(ms) {
  const s = Math.max(1, Math.round(ms / 1000)), m = Math.floor(s / 60), two = (n) => String(n).padStart(2, "0");
  return s < 60 ? `${s}s` : m < 60 ? `${m}m ${two(s % 60)}s` : `${Math.floor(m / 60)}h ${two(m % 60)}m`;
}

// How a step went: "running", "done", "error" or "stopped". What a person denied didn't fail, and neither did what nobody answered in time.
export const went = (rec) => (rec.state === "error" && /^(denied|stopped|timeout|ended)/.test(rec.decided?.how || "") ? "stopped" : rec.state);

// What a person decided about a step that asked, or nothing if nobody did.
export const decided = ({ decided: d }) => (d ? outcome(d.how, d.by, d.app) : "");

// What a line says that stands for steps which follow each other: first of all what went wrong, then how many they are and what the latest
// one does. open: each of them has a line of its own below it. sign: how they went, and aloud: the same for somebody who listens. bad: whether
// one failed. code: the call itself, where the tool has no words for what it does.
export function steps(calls, open) {
  const many = calls.length, last = calls[many - 1], signs = calls.map(went), of = (sign) => signs.filter((s) => s === sign).length, failed = of("error"), stopped = of("stopped");
  const alarm = !failed && !stopped ? "" : many > 1 ? `${failed || stopped} of ${many} ${failed ? "failed" : "stopped"}` : failed ? "Failed" : decided(last) || "Stopped";
  const sign = signs.includes("running") ? "running" : failed ? "error" : stopped ? "stopped" : "done", latest = many === 1 || !open;
  return {
    sign, aloud: sign === "running" ? "Running" : "", alarm, bad: failed > 0,
    words: [many > 1 && !alarm && `${many} steps`, latest && (last.does || last.name)].filter(Boolean).join(" · "),
    code: (latest && !last.does && last.summary) || "",
  };
}

// The same for what the model thinks between two steps. begins: its first words.
export const thought = (begins, open) => (open || !begins ? { words: "Thought" } : { aloud: "Thought", words: begins });

// What a session is at, for the last line of its conversation, and the same for somebody who listens. turn: whether one is running, or only
// subagents go on. ms: for how long it has been, or null if nobody knows. running: whether a step is.
export function atWork({ turn, ms, running, helpers }, who) {
  const others = helpers ? `${helpers} subagent${helpers === 1 ? "" : "s"} at work` : turn ? "" : "Subagents at work", join = (parts, by) => parts.filter(Boolean).join(by);
  return {
    words: join([turn && ms !== null && lasted(ms), turn && (running ? "Working…" : "Thinking…"), others], " · "),
    aloud: join([turn && `${who} is ${running ? "working" : "thinking"}`, others], ", "), // without the time, or it would be said again with every second
  };
}

// What a tool did that stopped waiting for an answer, for a place with room for a sentence. after: how many seconds it had waited.
export function wentOn(who, after) {
  const time = after < 120 ? `${after} seconds` : after < 7200 ? `${Math.round(after / 60)} minutes` : `${Math.round(after / 3600)} hours`;
  return `${who} ${after ? `waited ${time}, then ` : ""}went on without an answer`;
}
