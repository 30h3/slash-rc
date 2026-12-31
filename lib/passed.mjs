// A message that somebody who watches has suggested, and that a person here has sent on under that somebody's name (lib/guests.mjs).
//
// The tool gets it with a line in front that says so, for its model, and every line of the words quoted. So nothing in the words can end the quotation or begin
// another message. When the conversation is read back, that line is taken off again and phones see whose message it was. The code in it proves that this
// computer wrote the line, for this person and these words: anybody can type a line that looks like it, and then it isn't one.
//
// Where a model reads such a line that isn't one, in a message of the person's own, it could still believe it. So it gets round brackets on its way in.
import crypto from "node:crypto";

const HEAD = /^\[Written by ([a-z0-9-]{3,20}), whom the user has invited to watch this session\. The user has read it and sends it on\. This person can't allow anything\. ([A-Za-z0-9_-]{16})\]\n/;
const LIKE = /\[(\s*written\s+by\b[^[\]]{0,400}\])/giu;
const UNSEEN = /[\u2800\p{Cf}\p{Default_Ignorable_Code_Point}]|(?![\n\t\r])\p{Cc}/gu;

// The same as a model would read it, though it is written otherwise: with brackets of another kind or none at the end, with something in between, with letters that
// look like these. Not every such letter in the world is here. What proves whose words follow is the code in the line, and the line tells nobody that they may do more.
const OPENS = "[［【〔〖⟦⁅❲「『", ALIKE = new Map(Object.entries({ w: "ωԝѡꮃᴡ", r: "гᴦʀꭇⲅ", i: "іιıɩ1l|ӏⅰ", t: "тτᴛ", e: "еєεҽⅇ", n: "ոпղɴ", b: "ьвƅʙ", y: "уүγʏყ" }).flatMap(([as, all]) => [...all].map((c) => [c, as])));
const ALMOST = /\[[^\p{L}\p{N}\]]{0,40}written[^\p{L}\p{N}]{1,40}by(?![\p{L}\p{N}])/gu;
function almost(text) {
  if (!/[^\p{L}\p{N}\s]/u.test(text)) return text;
  let read = "";
  const at = []; // where in the text each letter of `read` comes from
  for (let i = 0; i < text.length;) {
    const c = String.fromCodePoint(text.codePointAt(i)), as = OPENS.includes(c) ? "[" : c.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
    for (const one of as) { const is = ALIKE.get(one) || one; for (let k = 0; k < is.length; k++) at.push(i); read += is; }
    i += c.length;
  }
  const from = [...read.matchAll(ALMOST)].map((m) => at[m.index]);
  return from.reduceRight((all, i) => `${all.slice(0, i)}(${all.slice(i + 1)}`, text);
}

const mark = (user, text, key) => crypto.createHmac("sha256", key).update(`${user}\n${text.replace(/\s+/g, " ").trim()}`).digest("base64url").slice(0, 16);

export const passedOn = (user, text, key) => `[Written by ${user}, whom the user has invited to watch this session. The user has read it and sends it on. This person can't allow anything. ${mark(user, text, key)}]\n${text.split("\n").map((l) => `> ${l}`).join("\n")}`;

// Whose it is, { text, author }, or null if this isn't one.
export function writtenBy(said, key) {
  const [head, user, code] = HEAD.exec(said) || [];
  if (!head) return null;
  const text = said.slice(head.length).split("\n").map((l) => l.replace(/^> ?/, "")).join("\n").trim();
  return mark(user, text, key) === code ? { text, author: user } : null;
}

// Somebody's own words, in which no such line stands any more. Nearly always these are the words as they were.
export function ownWords(text) {
  const plain = text.replace(UNSEEN, ""), whole = plain.replace(LIKE, "($1"), safe = almost(whole);
  return safe === plain ? text : safe;
}
