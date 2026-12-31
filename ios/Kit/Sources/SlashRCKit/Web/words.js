// Words that every place showing a session shares: the phone app, the iPhone app, and the daemon for chat apps.

// What a phone of one's own can do. That is said wherever its number is to be typed at the computer, before and after: whoever may allow commands from a phone
// can do with them whatever the person can who sits at that computer. at: what that is called.
export const canDo = (at) => `see and steer what you share, allow commands, which run as you, and see, open and end everything else that is connected to ${at}`;

// What a session is doing.
export const STATES = { working: "Working", waiting: "Needs you", computer: "Asking at the computer", mayAsk: "Running or asking there", idle: "Ready", offline: "Not reachable" };

// A yes or no and nothing else, written where words go. Words never allow anything. While a request is open they say what to do instead, and
// nobody means that by "yes, go ahead": so these go nowhere, and whoever wrote them is told about the buttons.
const YES_OR_NO = "y|yes|yep|yeah|yup|n|no|nope|ok|okay|k|sure|fine|good|great|perfect|lgtm|go|allow|allowed|approve|approved|accept|proceed|continue|run|do|don['’]?t|deny|denied|reject|rejected|stop|once|always|never|not|please|thanks|si|sí|oui|non|ja|nein|sim|da|да|нет|👍|👎|👌|✅|❌";
const BESIDE = "sounds|looks|on|ahead|for|to|me|and|it|this|that|now"; // says neither by itself
const any = (words) => `(?:${words})\\p{Emoji_Modifier}?\\ufe0f?(?:[\\s,.!?]+|$|(?=\\p{Extended_Pictographic}))`;
export const VERDICT = new RegExp(`^(?:${any(BESIDE)})*${any(YES_OR_NO)}(?:${any(`${YES_OR_NO}|${BESIDE}`)})*$`, "iu");

// ---------------------------------------------------------------- names, before they are shown

// Computers, sessions, phones and tools are called what somebody else says. Here that is one line without what can't be seen or turns the letters around, and no longer
// than a name is: a name isn't a place for sentences.
const UNSEEN = /[\u2800\p{Cf}\p{Cs}\p{Co}\p{Default_Ignorable_Code_Point}]+/gu;
export function nameOf(text, most = 120) {
  const all = typeof text === "string" ? text.slice(0, 4000).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(UNSEEN, "").replace(/\s+/g, " ").trim() : "", letters = [...all];
  return letters.length > most ? `${letters.slice(0, most - 1).join("").trimEnd()}…` : all;
}

// A user name as somebody types it, "@Ada" too, or "" if it can't be one: 3 to 20 letters of the alphabet, digits and hyphens, and no hyphen at an
// end or beside another. Other letters can look the same, and are somebody else.
export function handleOf(text) {
  const name = typeof text === "string" ? text.trim().replace(/^@/, "") : "";
  return /^(?=.{3,20}$)[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(name) ? name.toLowerCase() : "";
}
// One that a computer or the account service gives, which have them as they are. none: what stands there for anything else.
export const userOf = (name, none = "") => (name && handleOf(name) === name ? name : none);
// Somebody who watches, or suggests. One whose name can't be a user name stays in the list, or nobody could take them out.
export const person = (x) => ({ ...x, user: userOf(x.user, "somebody") });

// What a computer says of a session, as the app goes by it. owner: who shares it with this phone, by the phone's own word from when it was let in, or "" at a computer of
// one's own. A computer that shares with a guest has no say in that, or it could put a request here that looks like one of the person's own.
export function sessionOf(s, owner = "") {
  const { app, who, command, ...h } = s.harness || {}, tool = s.harness && { ...h, ...Object.fromEntries(Object.entries({ app, who, command }).map(([k, v]) => [k, nameOf(v, 40)]).filter(([, v]) => v)) }; // what is missing is as with Claude Code
  return {
    ...s, title: nameOf(s.title) || tool?.app || "A session", name: nameOf(s.name), ...(tool && { harness: tool }), guest: !!owner, owner,
    ...(owner ? { waits: null, guests: [], cwd: "" } : s.guests && { guests: s.guests.map(person) }),
  };
}
// The same for all that is connected to it.
export function knownOf(known) {
  const phone = (p) => ({ ...p, name: nameOf(p.name, 60) || "A phone", ...(p.by && { by: { ...p.by, name: nameOf(p.by.name, 60) } }) });
  return {
    ...known, phones: (known.phones || []).map(phone), ...(known.guests && { guests: known.guests.map(person) }), ...(known.sessions && { sessions: known.sessions.map((s) => ({ ...s, title: nameOf(s.title) || "A session" })) }),
    ...(known.chats && { chats: known.chats.map((a) => ({ ...a, name: nameOf(a.name, 40), ...(a.people && { people: a.people.map(phone) }) })) }),
  };
}

// What became of a prompt.
// by: the phone it was done on or, with `app`, the person who did it in that chat app.
export function outcome(how, by, app) {
  by = nameOf(by, 60);
  const on = !by ? "" : app ? ` by ${by} in ${app}` : ` on ${by}`;
  switch (how) {
    case "allowed": return `Allowed${on}`;
    case "allowed-session": return `Allowed for the session${on}`;
    case "denied": return `Denied${on}`;
    case "answered": return `Answered${on}`;
    case "stopped": return `Stopped${on}`;
    case "timeout": return "Nobody answered in time";
    case "left": return "Left for the computer";
    case "expired": return "Only at the computer now";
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

// ---------------------------------------------------------------- at the door, where a new phone gets in by its number

// Why nobody is in, or why that isn't certain, and what to do. at: "phone", the one that wants in, or "device", the one on which its number was typed. code: as
// in docs/cloud/protocol.md, "At the door". The rest is what is known by then. account: the name of the account that this end is signed in to. from, phone: what
// the other end is called. missing: the computers that couldn't be reached. others: another phone has answered. right: the number was right.
export function atDoor(at, code, { account, from = "the other device", phone = "The phone", missing = [], others, right } = {}) {
  const its = account ? `${account}'s account` : "this account", out = "sign out everywhere else on its page";
  const changed = "Something between your devices changed what they said to each other", tell = "tell whoever runs the account service";
  const both = { disk: "This device couldn't write down that a number was tried, and without that nothing is let in. It may be full: make some room on it, then start again." };
  const words = at === "phone" ? {
    tries: `Others keep coming to this phone with numbers that aren't its own. If that isn't you, somebody else is signed in to ${its}: ${out}. Then start again.`,
    nobody: "Nobody has typed this phone's number. Start again when you have a device at hand that is in already.",
    place: `Too many devices are waiting in ${its}, so this phone has lost its place. If they aren't yours, ${out}. Then start again.`,
    empty: `The number was right, but ${from} couldn't reach any of your computers${missing.length ? `: ${missing.join(", ")}` : ""}. Turn one on, then start again with a new number.`,
    cut: `The connection to ${from} broke off. Start again with a new number.`,
    changed: `${changed}. Start again, and ${tell}.`,
    asleep: "A number was typed while this phone was asleep or offline. Here is a new one.", // no error: it stands beside that number
    ...both,
  } : {
    number: "Type the six digits that the new phone shows.",
    used: "That number has been tried already. Get a new one on the phone, and type that.",
    none: `No phone is waiting in ${its}. Open slash-rc on the new phone, and sign in to that account. It shows a number then.`,
    wrong: `That isn't the number of the phone that waits in ${its}. Look again, and type the one that it shows now.`,
    silent: others
      ? `One phone in ${its} answered, and that isn't its number. Another one didn't answer: it may be asleep. Open slash-rc on it, get a new number there, and type that one.`
      : `The phone that waits in ${its} didn't answer: it may be asleep. Open slash-rc on it, leave it open, and type the number that it shows then.`,
    full: `Numbers were typed for that phone before, so it takes a new one now. Type the one that it shows next. If that wasn't you, somebody else is signed in to ${its}: ${out}.`,
    two: `Two devices in ${its} show that number, so nobody was let in. Sign out everywhere else on its page. Then get a new number on the phone.`,
    gone: `${right ? "The phone went away before it was in" : "The phone has stopped waiting"}. Open slash-rc on it, and type the number that it shows now.`,
    cut: `${phone} was let in, but it hasn't said that it got anything. Look at it. If it isn't in, get a new number there, and type that one.`,
    changed: right ? `${changed}. If the phone isn't in, get a new number there, and ${tell}.` : `${changed}, so nobody was let in. Get a new number on the phone, and ${tell}.`,
    ...both,
  };
  return Object.hasOwn(words, code) ? words[code] : "";
}

// ---------------------------------------------------------------- models and commands

const MODELS = { default: "Default", best: "Best available", opusplan: "Opus for plans, Sonnet for the rest", opus: "Opus", sonnet: "Sonnet", haiku: "Haiku", fable: "Fable" };

// What a model is called, by a name to choose it by ("opus", "sonnet[1m]") or by its full one: "claude-opus-5-6" is "Opus 5.6". One that nobody here knows keeps its own.
export function modelName(id = "") {
  const name = id.replace(/\[1m\]$/, ""), [, family, major, minor] = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(name) || [], long = name !== id ? ", long memory" : "";
  if (family && Object.hasOwn(MODELS, family)) return `${MODELS[family]} ${major}${minor ? `.${minor}` : ""}${long}`;
  return `${Object.hasOwn(MODELS, name) ? MODELS[name] : name}${long}`;
}

// What became of an order from a phone (docs/sync.md). bad: whether it didn't happen, or nobody can tell. clears: the session has ended, and the new one isn't there yet.
export function orderSays({ do: what, name, state, became, ran, other, error = "", clears }) {
  const model = what === "model", cmd = `/${name}`, on = ["waits", "runs"].includes(state);
  if (on) return { on, words: model ? `Switching to ${modelName(name)}…` : clears ? "Clearing…" : `Running ${cmd}…` };
  if (state === "done") {
    if (model) return { words: other ? `Another plugin changed that: ${modelName(became)} is in use now, not ${modelName(name)}.` : `${modelName(became || name)} is in use now.` };
    return { words: other ? `Another plugin changed that: ${ran || "something else"} ran, not ${cmd}.` : `${cmd} ran.` };
  }
  const not = state === "unknown" ? (model ? `It isn't certain that the model is ${modelName(name)} now.` : `It isn't certain that ${cmd} ran.`) : model ? "The model wasn't switched." : `${cmd} didn't run.`;
  return { bad: true, words: `${not}${error && ` ${error}`}` };
}
