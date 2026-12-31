// Which user names nobody gets. Names that somebody has already stay with them.
import { FIRST, SECOND } from "../../web/names.js";
import { ALONE, ANYWHERE, FINE } from "./words.mjs";

const words = (text) => text.trim().split(/\s+/);
// Ours, those of the companies whose tools and sign-ins are around here, and what sounds as if somebody spoke for the service. These are gone as they are.
const RESERVED = new Set(words(`
  about abuse account accounts admin administrator anonymous anthropic api app apple billing bot chatgpt claude cloud codex contact copilot discord
  everybody everyone gemini github google guest hello help helpdesk hermes info legal login mail me microsoft moderator nobody none null official openai
  openclaw opencode owner payment payments phone postmaster press privacy relay root security service settings signin signup slack staff status support
  sysadmin system team teams telegram terms undefined unknown user username webmaster www you your-account 30h3
`));
// Nobody is called like that: one of these between hyphens is enough, whatever stands beside it.
const STRONG = new Set(words(`
  admin admins administrator administrators billing helpdesk moderator moderators official payments postmaster security staff support sysadmin verified webmaster
  kundendienst kundenservice offiziell officiel oficial soporte supporto suporte ufficiale
  anthropic chatgpt github google microsoft openai openclaw opencode slashrc
`));
// These can be a part of somebody's name (Claude is a first name, and there is apple-pie). They count if there is nothing else in it but the words after them.
const PARTS = new Set([...STRONG, ...words("abuse apple claude codex copilot discord gemini hermes legal owner service services slack team telegram")]);
const BESIDE = words(`
  account accounts agent ai api app apps assistant bot care center chat cloud code contact customer desk dev haiku help hq inc info labs login mail mod my online
  opus our phone pro real relay sales signin sonnet system tech the true user web your
`);
const ALL = [...PARTS, ...BESIDE];
// Ordinary words that would look like one of the above.
const ORDINARY = /(phil|mis|lyc|ther)anthropic|openair/g;
const firsts = new Set(FIRST), seconds = new Set(SECOND);

export function isReserved(handle) {
  if (RESERVED.has(handle) || /^slash-?rc(-|$)/.test(handle) || /^user-[0-9a-f]{8}$/.test(handle)) return true; // the last ones are what `accounts/people.mjs rename` gives
  const [first, second, ...more] = handle.split("-");
  return !more.length && firsts.has(first) && seconds.has(second); // two words of ours: a computer's, or the name of an account by Apple
}

// What a part says: a letter that is stretched is one letter, but for three k by themselves. And digits that stand for letters. A 1 is an i or an l, so there is one reading for each. A number that stands by itself is a number.
const LOOKS = { 0: "o", 3: "e", 4: "a", 5: "s", 6: "g", 7: "t", 8: "b", 9: "g" };
const plain = (part) => (/^\d\d+$/.test(part) ? part : part.replace(/[03-9]/g, (d) => LOOKS[d])).replace(/([a-z])\1\1+/g, (run, c, at, all) => (all === run && c === "k" ? "kkk" : c));
function* ones(parts, most = 6) {
  const at = parts.findIndex((part) => part.includes("1") && !/^\d\d+$/.test(part));
  if (at < 0 || !most) return yield parts;
  for (const letter of "il") yield* ones(parts.with(at, parts[at].replace("1", letter)), most - 1);
}
// Every way to read a name, as its parts between hyphens: with the digits as letters, and without those at the ends of a part, for they are mostly a number.
function* readings(handle) {
  for (const ends of [/^$/, /\d+$/, /^\d+/, /^\d+|\d+$/g]) {
    const parts = handle.split("-").map((part) => (/^\d+$/.test(part) ? part : part.replace(ends, "")));
    for (const read of ones(parts)) yield read.map(plain);
  }
}

// Whether a name passes for the service, for who works on it, or for one of the companies.
function poses(parts) {
  const all = parts.map((part) => part.replace(ORDINARY, ""));
  if (all.some((part) => /^admin|(?:admin|helpdesk|moderator|support)$|anthropic|chatgpt|openai|slashrc/.test(part))) return true;
  for (let from = 0; from < parts.length; from++) for (let to = from + 1; to <= parts.length; to++) if (STRONG.has(parts.slice(from, to).join(""))) return true;
  // Made of nothing but such words, with or without hyphens. At each place: 1 if they reach that far, 2 if one of PARTS is among them.
  const text = parts.filter((part) => !/^\d+$/.test(part)).join(""), reach = [1];
  for (let at = 0; at < text.length; at++) if (reach[at]) for (const word of ALL) if (text.startsWith(word, at)) reach[at + word.length] = Math.max(reach[at + word.length] || 0, PARTS.has(word) ? 2 : reach[at]);
  return reach[text.length] === 2;
}

// Whether one of the words that nobody wants to read is in it. Across hyphens it has to begin and end where a part does: there is nothing wrong with push-it.
function offends(parts) {
  if (parts.some((part) => ALONE.has(part)) || (parts.length > 1 && spelled(parts).some((word) => ALONE.has(word)))) return true;
  const clean = parts.map((part) => FINE.reduce((left, word) => left.replaceAll(word, "."), part));
  if (clean.some((part) => ANYWHERE.some((word) => part.includes(word)))) return true;
  for (let from = 0; from < parts.length; from++) for (let to = from + 2; to <= parts.length; to++) if (ANYWHERE.includes(clean.slice(from, to).join(""))) return true;
  return false;
}
// What is written letter by letter, a-b-c.
const spelled = (parts) => parts.map((part) => (part.length === 1 ? part : " ")).join("").split(" ").filter((word) => word.length > 1);

// Whether nobody can have this name, whoever asks.
export function isUnfit(handle) {
  if (isReserved(handle)) return true;
  for (const parts of readings(handle)) if (poses(parts) || offends(parts)) return true;
  return false;
}
