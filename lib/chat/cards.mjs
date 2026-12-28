// What a session's records look like in a chat, before any one chat app's own format: small plain objects that each app's module
// (lib/chat/slack.mjs and the others) draws in its own way. Text that somebody is asked to allow is exact here, as it is on the
// phone: what can't be seen is written out, and where only its beginning fits, that says how much more there is.
import { describe, inspect } from "../../web/plain.js";
import { aboutPage, bytes as sized, outcome, STATES, wentOn } from "../../web/words.js";

const MOST_PARTS = 6; // messages one reply may take

// The first message of a session's thread. The bridge adds `over`, why it isn't shared any more.
export const sessionCard = (s) => ({ kind: "session", title: s.title, tool: s.harness.app, folder: s.cwd, state: STATES[s.online || !s.inbox || s.state === "waiting" ? s.state : "offline"] });

// What a notification says of a text, on a locked phone as well: that there is something, and not what. Notes are in the bridge's own
// words, unless it says otherwise.
const NOTICE = { tool: (who) => `${who} answered.`, step: (who) => `${who} is working.`, computer: () => "Something was typed at the computer.", phone: () => "Something was sent from elsewhere." };

// from: "tool" (what it said, Markdown), "step" (what it did), "computer" (typed there), "phone" (sent from another phone or chat), "note".
export const textCard = (from, text, s, notice = NOTICE[from]?.(s.harness.who) || text) => ({ kind: "text", from, text, notice, title: s.title, who: s.harness.who });

// A long text in pieces that a chat takes, cut between paragraphs, lines or words. A block of code goes on as one.
const REST = "The rest is too long to show here. It's in slash-rc on your phone and at the computer.";
export function split(text, most) {
  const out = [];
  let rest = text.trim(), fence = "";
  while (rest) {
    const room = most - (fence ? fence.length + 1 : 0) - 4;
    let part = rest;
    if (rest.length > room) {
      const cut = (mark) => { const at = rest.lastIndexOf(mark, room - mark.length); return at > room / 3 ? at + mark.length : 0; };
      part = rest.slice(0, cut("\n\n") || cut("\n") || cut(" ") || room);
    }
    rest = rest.slice(part.length);
    let open = fence;
    for (const [, mark] of part.matchAll(/^[ \t]*(```[^\n`]*)$/gm)) open = open ? "" : mark.trim();
    out.push(`${fence ? `${fence}\n` : ""}${part.trimEnd()}${open && rest ? "\n```" : ""}`);
    fence = open;
    if (out.length === MOST_PARTS && rest.trim()) {
      out[MOST_PARTS - 1] = REST;
      break;
    }
  }
  return out;
}

// ---- what a tool sends its person: files, and pages that it published

// Files in one message, with what the tool says about them (plain text). Each is { id, as, name, type, size, w, h }, with `path`, where it is on this
// computer. as: "picture" or "film", which the chat app shows, or "file". step: not sent, only looked at.
export function filesCard(text, files, s, step = false) {
  const { who } = s.harness, n = files.length, what = files.every((f) => f.as === files[0].as) ? files[0].as : "file";
  return { kind: "files", from: step ? "step" : "tool", text, notice: step ? NOTICE.step(who) : `${who} sent ${n > 1 ? `${n} ${what}s` : `a ${what}`}.`, title: s.title, who, files };
}

// A page by its title, which is a link. what: the word for it, and where it leads if that isn't where Claude's own pages are.
export function pageCard(page, s) {
  const { who } = s.harness;
  return { kind: "page", from: "tool", what: aboutPage(page), name: page.title, url: page.url, notice: page.again ? `${who} updated a page.` : `${who} has a page for you.`, title: s.title, who };
}

const several = (words) => words.join(", ").replace(/, ([^,]*)$/, " and $1");
const named = (files) => several(files.map((f) => `${f.name}${f.size === undefined ? "" : ` (${sized(f.size)})`}`));
// What was sent and can't be posted: what it's called and where it is. more: how many others there were. also: whether something else of it could be.
export function leftOut(files, more, who, also = false) {
  const why = (f) => (!f.gone ? "" : f.gone === "big" || f.gone === "room" ? f.gone : "missing"), of = (what) => files.filter((f) => why(f) === what);
  return [
    [of(""), "It's on your computer and in the slash-rc app.", "They're on your computer and in the slash-rc app."],
    [of("big"), "It's on your computer.", "They're on your computer."],
    [of("room"), "There was no room for it on your computer.", "There was no room for them on your computer."],
    [of("missing"), "It isn't on your computer any more, or was changed since.", "They aren't on your computer any more, or were changed since."],
    [more, "It's on your computer.", "They're on your computer."],
  ].filter(([x]) => x.length ?? x).map(([x, one, many], i) => {
    const n = x.length ?? x, what = x === more ? `${more} ${also || i ? "more " : ""}file${more > 1 ? "s" : ""}` : named(x);
    return `${who} ${also || i ? "also " : ""}sent ${what}. ${n > 1 ? many : one}`;
  }).join(" ");
}
// The same for what was on its way when the session ended. Where they are is only said if all of them are there.
export const cutOff = (files) => `${named(files)} didn't get here any more.${files.every((f) => !f.gone || f.gone === "big") ? ` ${files.length > 1 ? "They're" : "It's"} on your computer.` : ""}`;

// The words in a text file, for where files can't be posted: like an answer, under its name, in as many pieces. Null if it isn't text, or longer
// than an answer may be. What is made to be looked at in a browser isn't meant to be read like that.
export function fileText(name, bytes, most) {
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return null; }
  text = text.replace(/\x1b\[[\d;]*m/g, "").replace(/\r\n?/g, "\n").trimEnd();
  if (!text.trim() || /[\0-\x08\x0e-\x1f]/.test(text) || /\.(html?|svg)$/i.test(name)) return null;
  const head = `\`${name.replace(/`/g, "'")}\``, reads = /\.(md|markdown)$/i.test(name);
  if (!reads && /^[ \t]*```/m.test(text)) return null; // it would end the box
  const parts = split(reads ? `${head}\n\n${text}` : `${head}\n\`\`\`\n${text}\n\`\`\``, most);
  return parts.at(-1) === REST ? null : parts;
}

// Text with every character that can't be seen, or passes for another, written out.
function exact(text) {
  const r = inspect(text);
  return { text: r.parts.map((p) => (p.kind === "text" ? p.text : p.kind === "gap" ? `⟦${p.text}⟧` : p.kind === "odd" ? `${p.text}⟦${p.label}⟧` : `⟦${p.text} ${p.label}⟧`)).join(""), hidden: r.hidden, odd: r.odd };
}

// Lines with all of their blank space, for a place where an app would run it together, as a web page does: a space that stays for each but the last.
export const spaced = (text) => text.replace(/\t/g, "    ").replace(/^ +| (?= )/gm, (m) => "\u00a0".repeat(m.length));

// Hebrew, Arabic and others that run from right to left. They turn round the signs between them, and a chat app may show that:
// "cat A > B" as "cat B < A". The phone app keeps the order.
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

// Which session it is about, as pieces of a line: its name stands out.
const placed = (before, title, after = "") => [{ text: before }, { text: title, strong: true }, ...(after ? [{ text: after }] : [])];

// How much is missing, in words.
const further = (chars, lines) => [[chars, "character"], [lines, "line"]].filter(([n]) => n).map(([n, what]) => `${n} more ${what}${n === 1 ? "" : "s"}`).join(" and ");

// The beginning of a text that may have `most` characters, with how much more there is: { text, chars, lines }, chars of the line that it is cut in,
// if it isn't cut after one. A mark of ours stays whole and with what it is about, or goes with it.
function begin(text, most) {
  if (text.length <= most) return { text, chars: 0, lines: 0 };
  let head = text.slice(0, Math.max(0, most - 60)).replace(/⟦[^⟧]{0,80}$/, ""); // 60 for what is said about the rest
  if (text[head.length] === "⟦" && !head.endsWith("⟧")) head = head.slice(0, -1);
  head = head.replace(/[\ud800-\udbff]$/, "");
  const end = head.lastIndexOf("\n");
  if (end > head.length / 2) head = head.slice(0, end);
  const [cut, ...lines] = text.slice(head.length).split("\n");
  return { text: `${head}${cut ? " " : "\n"}⟦… and ${further(cut.length, lines.length)}⟧`, chars: cut.length, lines: lines.length };
}

// These parts of a request, in the order of their weight, in so many characters: { parts, chars, lines, size }. Short ones are whole, and the others share the
// room that is left. If there isn't enough for a few words of each, the last ones are missing, and count as lines. There is always something of the first.
const FEW = 120;
function fitted(all, room) {
  const size = all.reduce((n, p) => n + p.label.length + p.text.length, 0);
  if (size <= room) return { parts: all, chars: 0, lines: 0, size };
  let chars = 0, lines = 0, need = 0, left = room;
  const short = (text, most) => { const b = begin(text, most); chars += b.chars; lines += b.lines; return b.text; };
  const some = all.filter((p, i) => (need += Math.min(p.label.length, FEW) + Math.min(p.text.length, FEW)) <= room || !i).map((p) => ({ ...p, label: short(p.label, FEW) })), most = new Map();
  for (const p of some) left -= p.label.length;
  for (const [i, p] of [...some].sort((a, b) => a.text.length - b.text.length).entries()) {
    most.set(p, Math.min(p.text.length, Math.max(FEW, Math.floor(left / (some.length - i)))));
    left -= most.get(p);
  }
  for (const p of all.slice(some.length)) lines += p.text.split("\n").length;
  return { parts: some.map((p) => ({ ...p, text: short(p.text, most.get(p)) })), chars, lines, size: room - left };
}

// A permission prompt or a plan, in the order that the phone app has: DESIGN.md. `room`: how many characters the chat can show in one
// message. Of a longer one there is the beginning, and how much more it has. reply: something else is open there, too, see `way`.
export function askCard(rec, s, room, reply = false) {
  const d = describe(rec.tool, rec.input, { ...s.harness, server: rec.server }), plan = rec.ask === "plan", { app, who } = s.harness, unseen = !!rec.cut || !!rec.unshown;
  let hidden = 0, odd = 0;
  const show = (v) => { const x = exact(v); hidden += x.hidden; odd += x.odd; return x.text; };
  const line = (v) => show(v).replace(/\n/g, "⟦U+000A line break⟧"); // for what stands in one
  const tool = line(d.tool), ours = plan || d.title !== `Allow ${d.tool}?`; // whether the question is in our own words only
  const title = plan ? "Start on this plan?" : ours ? d.title : `Allow ${tool}?`;
  const place = placed(plan ? "In " : `${tool}${d.server ? ` from the ${line(d.server)} MCP server` : ""} in `, line(s.title), rec.cwd && `, ${line(rec.cwd)}`);
  const by = rec.agent && `Asked by a subagent, ${line(rec.agent)}.${rec.agentOnly ? " Deny ends only that one." : ""}`;
  const blocks = d.blocks.map((b) => ({ label: b.label, text: show(b.text), ...(b.sign ? { sign: b.sign } : {}) }));
  const params = d.params.map((p) => ({ label: line(p.label), text: show(p.text), ...(p.words ? { words: true } : {}), warn: p.warn }));
  // "Allow for this session" is for what the rule says, so it is there with all of the rule or not at all.
  const rule = rec.rule && !plan && exact(rec.rule).text.length <= room * 2 / 3 ? show(rec.rule) : "", notes = (rec.notes || []).map(show);
  const parts = [...blocks, ...params], free = room - [title, by || "", rule, ...notes, ...place.map((p) => p.text)].join("").length, whole = parts.reduce((n, p) => n + p.label.length + p.text.length, 0) <= free;
  const first = fitted(params.filter((p) => p.warn), whole ? free : free / 2), then = fitted([...blocks, ...params.filter((p) => !p.warn)], free - first.size);
  const chars = first.chars + then.chars, lines = first.lines + then.lines, rest = chars + lines;
  const flags = [
    rec.unshown ? "This request can't be shown here, so it can only be allowed at the computer." : rec.cut && "This request is too long to show in full, so it can only be allowed at the computer.",
    ...notes,
    plan && !blocks.length && !unseen && `${who} sent no plan with this request. Read its last reply before you decide.`,
    ...(unseen ? [] : first.parts.map((p) => (p.text === "yes" ? `${p.label}.` : `${p.label}: ${p.text}`))),
    hidden && `Has ${hidden === 1 ? "a character" : `${hidden} characters`} you couldn't see, written out in ⟦ ⟧${rest && !unseen ? ", here or in the rest" : ""}.`,
    !plan && [tool, rule, ...parts.flatMap((b) => [b.label, b.text])].some((v) => RIGHT_TO_LEFT.test(v)) && "Has letters that run from right to left. Around them, the order you see here can be another one than what runs. slash-rc on your phone shows the right one.",
    odd && `Has ${odd === 1 ? "a character that can pass for another one" : `${odd} characters that can pass for others`}, marked with ⟦ ⟧${rest && !unseen ? ", here or in the rest" : ""}.`,
    rest && !unseen && `${further(chars, lines)} ${rest === 1 ? "doesn't fit here. Read it" : "don't fit here. Read them"} in slash-rc on your phone, or at the computer.`,
  ].filter(Boolean);
  const button = (what, label, style = "") => ({ value: `${rec.id}:${what}`, label, style });
  return {
    kind: "ask", id: rec.id, title, notice: ours ? title : `${app} asks for permission.`, who, flags, bare: (d.bare || plan) && blocks.every((b) => b.text),
    ...(unseen ? { blocks: [], more: [], rule: "", what: "" } : { blocks: then.parts.filter((p) => !("warn" in p)), more: then.parts.filter((p) => "warn" in p).map(({ warn, ...p }) => p), rule, what: inOneLine(...blocks.map((b) => b.text)) }),
    place, ...(by ? { by } : {}), until: rec.expires, ...(rec.alone ? { alone: true } : {}), ...(reply ? { reply } : {}), ...(s.inbox === false ? { deaf: true } : {}),
    buttons: [button("deny", plan ? "Keep planning" : "Deny"), !unseen && button("allow", plan ? "Start" : "Allow once", "primary"), !unseen && rule && button("session", "Allow for this session"), button("leave", "Answer at the computer", unseen ? "primary" : "")].filter(Boolean),
  };
}

// How somebody's own words get to a request or a question. If it is all that is open, they just write. If not (`reply`), only a reply says which one they
// are for. replies: whether the chat app says what a message replies to. If it doesn't, words have to wait until one thing is left.
const way = ({ reply }, replies) => (!reply ? "here" : replies ? "reply" : "later");

// The small print under a request or a question, in the same words in every chat.
export function under(card, replies = true) {
  const { kind, who, alone, buttons, deaf, previews } = card, no = kind === "ask" && !deaf && buttons.find((b) => b.value.endsWith(":deny")).label;
  const or = { here: "Or write here", reply: "Or reply to this message with", later: "Or, once nothing else is asked here, write" }[way(card, replies)];
  return [
    no && `${or} what ${who} should do instead: that counts as “${no}”.`,
    previews && "The choices have previews that can't be shown here. You can see them in slash-rc on your phone, or at the computer.",
    `${who} asks at the computer${alone ? " once somebody uses it" : " too: the first answer counts"}.`,
  ].filter(Boolean);
}

// What a question says about words of one's own.
export const ownWords = (card, { options }, replies = true) => (options.length
  ? { here: "Or write an answer of your own here.", reply: "Or reply to this message with an answer of your own.", later: "Or, once nothing else is asked here, write an answer of your own." }
  : { here: "Write your answer here.", reply: "Reply to this message with your answer.", later: "Once nothing else is asked here, write your answer." })[way(card, replies)];

// Questions that can't be answered from a chat, in a sentence that says why: null for all others. `room`: as above.
export function plainly(rec, s, room) {
  const qs = rec.input?.questions, { who } = s.harness;
  if (!Array.isArray(qs) || !qs.length) return [`${who} has a question that ${rec.cut ? "is too long to show" : "can't be shown"} here, or in slash-rc on your phone. Answer at the computer.`, ...(rec.notes || []).map((n) => exact(n).text)].join(" ");
  if (qs.some((q) => q.secret)) return `${who} asks for something secret, and ${s.harness.app} isn't the only one who would read it here. Answer in slash-rc on your phone, or at the computer.`;
  const size = qs.flatMap((q) => [q.header, q.question, ...(q.options || []).flatMap((o) => [o.label, o.description])]).reduce((n, v) => n + (v ? exact(v).text.length : 0), 0);
  return size > room ? `${who} has a question that is too long to show here. Answer in slash-rc on your phone, or at the computer.` : null;
}

// picked: the numbers chosen so far, per question. One question with one answer needs no "Send". reply: as above.
export function questionCard(rec, s, picked, reply = false) {
  const qs = rec.input.questions, text = (v) => exact(v).text;
  const quick = qs.length === 1 && !qs[0].multiSelect;
  return {
    kind: "question", id: rec.id, title: `${s.harness.who} has ${qs.length > 1 ? `${qs.length} questions` : "a question"}`, who: s.harness.who, place: placed("In ", text(s.title)), until: rec.expires, ...(rec.alone ? { alone: true } : {}), ...(reply ? { reply } : {}), quick,
    ...(qs.some((q) => q.options?.some((o) => o.preview)) ? { previews: true } : {}),
    questions: qs.map((q, i) => ({
      header: q.header ? text(q.header) : "", text: text(q.question), several: !!q.multiSelect, typed: q.other !== false || !q.options?.length,
      options: (q.options || []).map((o, j) => ({ value: `${rec.id}:pick:${i}:${j}`, label: text(o.label), about: o.description ? text(o.description) : "", on: picked[i].has(j) })),
    })),
    buttons: [!quick && { value: `${rec.id}:send`, label: qs.length > 1 ? "Send answers" : "Send answer", style: "primary" }, { value: `${rec.id}:leave`, label: "Answer at the computer", style: "" }].filter(Boolean),
  };
}

// The first line of these texts that has something in it, and how much there is besides: alone, "cd build" would pass for all of what goes on with
// "rm -rf". A mark of ours isn't cut in two.
function inOneLine(...texts) {
  const [first = "", ...others] = texts.flatMap((v) => v.split("\n")).filter((l) => l.trim());
  const line = first.length > 200 ? first.slice(0, 200).replace(/[\ud800-\udbff]$|⟦[^⟧]*$/, "") : first, more = further(first.length - line.length, others.length);
  return `${line}${more && ` ⟦… and ${more}⟧`}`;
}

// The same message once it is over: what was asked, in a line, and what became of it. said: what this person answered.
export function doneCard(card, rec, me, said = "") {
  const by = rec.by && rec.by.id !== me ? rec.by : null;
  const more = rec.how === "timeout" ? `. ${wentOn(card.who, rec.after)}` : said && rec.how === "answered" && !by ? `: ${inOneLine(exact(said).text)}` : "";
  return { kind: "done", title: card.title, what: card.what ?? inOneLine(...(card.questions || []).slice(0, 1).map((q) => q.text)), how: `${outcome(rec.how, by?.name, by?.app)}${more}`, good: /^(allowed|answered)/.test(rec.how) };
}

// ---- at a company's hub, where cards come from other people's computers. The modules draw what the functions above make, so nothing else gets to them.
// What a card gets later on has to be a `maybe` here: some of the computers will have the version before.

const wrong = () => { throw new TypeError("not a card"); };
const text = (v) => (typeof v === "string" ? v : wrong()), flag = (v) => (typeof v === "boolean" ? v : wrong()), time = (v) => (Number.isFinite(v) ? v : wrong());
const id = (v) => (/^[\w-]{1,64}$/.test(text(v)) ? v : wrong());
const either = (...these) => (v) => (these.includes(v) ? v : wrong());
const sort = (v) => (/^[\w.+-]{1,80}\/[\w.+-]{1,120}$/.test(text(v)) ? v : wrong()); // a file's: it gets into the header of a request
const maybe = (one) => (v) => (v == null ? undefined : one(v));
const list = (one) => (v) => (Array.isArray(v) ? v.map((x) => one(x)) : wrong());
const thing = (fields) => (v) => (v && typeof v === "object" ? Object.fromEntries(Object.entries(fields).map(([k, one]) => [k, one(v[k])]).filter(([, x]) => x !== undefined)) : wrong());
const place = list(thing({ text, strong: maybe(flag) })), notice = (v) => text(v) || wrong(); // without one a locked phone would show the words
const buttons = list(thing({ value: text, label: text, style: either("primary", "") }));
const CARDS = {
  session: thing({ title: text, tool: text, folder: text, state: text, over: maybe(text) }),
  text: thing({ from: either(...Object.keys(NOTICE), "note"), text, notice, title: text, who: text, aloud: maybe(flag) }),
  ask: thing({
    id, title: text, notice, who: text, flags: list(text), bare: flag, blocks: list(thing({ label: text, text, sign: maybe(text) })), more: list(thing({ label: text, text, words: maybe(flag) })), rule: text, what: maybe(text),
    place, by: maybe(text), until: maybe(time), alone: maybe(flag), reply: maybe(flag), deaf: maybe(flag), buttons: (v) => { const all = buttons(v); return all.some((b) => b.value.endsWith(":deny")) ? all : wrong(); },
  }),
  question: thing({ id, title: text, who: text, place, until: maybe(time), alone: maybe(flag), reply: maybe(flag), previews: maybe(flag), quick: flag, questions: list(thing({ header: text, text, several: flag, typed: flag, options: list(thing({ value: text, label: text, about: text, on: flag })) })), buttons }),
  done: thing({ title: text, what: text, how: text, good: flag }),
  // Where a file is on that computer is nobody's business here, and least of all what is to be read there (docs/chat-hub.md).
  files: thing({ from: either("tool", "step"), text, notice, title: text, who: text, aloud: maybe(flag), files: list(thing({ id, as: either("picture", "film", "file"), name: text, type: sort, size: time, w: maybe(time), h: maybe(time) })) }),
  page: thing({ from: either("tool"), what: text, name: text, url: (v) => (/^https:\/\/[^\s@]+$/.test(text(v)) ? v : wrong()), notice, title: text, who: text, aloud: maybe(flag) }),
};

// A card as it is made here, from something that says it's one: without what isn't known here, or null if something is missing or is another thing than
// it should be. Its buttons can't stand for anything but itself.
export function received(v) {
  try {
    const card = Object.hasOwn(CARDS, v.kind) ? { kind: v.kind, ...CARDS[v.kind](v) } : wrong();
    for (const b of card.buttons || []) if (!["allow", "deny", "session", "leave", "send"].some((what) => b.value === `${card.id}:${what}`)) wrong();
    for (const [i, q] of (card.questions || []).entries()) for (const [j, o] of q.options.entries()) if (o.value !== `${card.id}:pick:${i}:${j}`) wrong();
    return card;
  } catch {
    return null;
  }
}
