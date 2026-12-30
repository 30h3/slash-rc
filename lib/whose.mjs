// Whose a phone is, for whoever says so at the computer: /slash-rc mine and /slash-rc guest in every tool, and slash-rc mine and guest in a terminal. One's own
// may see and end everything that is connected to this computer, a guest gets what is shared with it and nothing else: `phones` and `manages` in lib/core.mjs.
import { CHATS } from "./chat/words.mjs";

const two = (n) => String(n).padStart(2, "0");
const minute = (t) => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };

// The same name, however somebody has typed it: an iPhone writes ’ in its own.
const fold = (s) => String(s).normalize("NFKC").replace(/[‘’`´]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

// What to type for a phone: its name, or its id if another one has the same name or there is something odd in it. A phone chooses that itself, and what is said
// here can end up in a shell.
export const callOf = ({ id, name }, phones) => (/^[\p{L}\p{N}][\p{L}\p{N} .’-]*$/u.test(name) && phones.filter((p) => fold(p.name) === fold(name)).length < 2 ? name : id);

// Those that somebody means by what they typed: a name, or either id of a phone that has two ways.
export function meant(text, phones) {
  const said = String(text ?? "").trim().replace(/^["“'](.+)["”']$/u, "$1").trim(), one = phones.find((p) => p.id === said || p.far?.id === said);
  return one ? [one] : said ? phones.filter((p) => fold(p.name) === fold(said)) : [];
}

const paired = (phones) => (phones.length ? `Paired: ${phones.slice(0, 10).map((p) => p.name).join(", ")}${phones.length > 10 ? `, and ${phones.length - 10} more` : ""}.` : "No phone is paired.");
const FULL = " But that couldn't be written down. Is the disk full? After a restart of slash-rc it would be as before. Make room, then type this again.";
const MAY = { true: "It sees and steers what you share with it, and can see and end everything else that is connected to this computer.", false: "It sees and steers what you share with it, and nothing else." };
const AWAY = "“Use it away from home”"; // the button in the iPhone app
const counts = (own) => (own ? "counts as your own phone" : "counts as a guest");

// Behind a count of phones that come through Cloud: how many of them are guests.
export function guests(phones) {
  const n = phones.filter((p) => !p.own).length;
  return !n ? "" : n === phones.length ? `, as ${n === 1 ? "a guest" : "guests"}` : `, ${n === 1 ? "1 of them as a guest" : `${n} of them as guests`}`;
}

// A phone's name is its own words. This is what is left of them where the model may read it: letters, digits and little else.
export const plainName = (name) => name.replace(/[^\p{L}\p{N} '’().-]/gu, "").slice(0, 40);

// What was closed with a phone, which had opened that in a chat app, or with the last person in one (left: that chat app's id). closed: [{ title, place }], as
// `closing` in lib/core.mjs gives it.
export function closedToo(closed, left = "") {
  if (!closed?.length) return "";
  if (left) return ` Nobody is let in to ${CHATS[left]} now, so what was shared there isn't any more: ${closed.map(({ title }) => title).join(", ")}.`;
  return ` What it had opened in a chat app is closed there: ${closed.map(({ title, place }) => `${title} in ${CHATS[place]}`).join(", ")}.`;
}

// text: what they typed after it. own: whether they said "mine". command: what they type for slash-rc there. Returns { ok, message }.
export function whose(core, text, own, command = "/slash-rc") {
  const { phones } = core, found = meant(text, phones), typed = `${command} ${own ? "mine" : "guest"}`;
  if (!String(text ?? "").trim()) return { ok: false, message: `Which phone? Type its name after that, as in ${typed} ${phones.length ? callOf(phones[0], phones) : "iPhone web"}. ${paired(phones)}` };
  if (!found.length) return { ok: false, message: `No phone here has that name or id. ${paired(phones)}` };
  if (found.length > 1) return { ok: false, message: [`${found.length} phones are called ${found[0].name}. Type the id of the one that you mean, as in ${typed} ${found[0].id}`, ...found.map((p) => `  ${p.id}  paired ${minute(p.created)}, last here ${p.lastSeen ? minute(p.lastSeen) : "never"}`)].join("\n") };
  const [phone] = found, { name, far, app } = phone;
  if (own && !far && !app) return { ok: false, message: `${name} is paired at home only, in a browser. Such a phone sees what you share at home, and nothing else. To see and end everything else from it, let it in through slash-rc Cloud: ${command} cloud pair` };
  let changed, closed;
  try { [changed, closed] = core.closing(() => core.whose(phone, own)); } catch (e) { if (e.code !== "room") throw e; return { ok: false, message: `${e.message} Nothing has changed.` }; }
  const home = own ? `It sees and steers what you share at home. Once ${AWAY} is on in its app, it can also see and end everything else that is connected to this computer.` : `It sees and steers what you share at home, and nothing else.${app ? ` That stays so if somebody turns on ${AWAY} in its app.` : ""}`;
  return { ok: true, message: `${name} ${counts(own)} ${changed ? "now" : "already"}. ${far ? MAY[own] : home}${closedToo(closed)}${changed === "unwritten" ? FULL : ""}` };
}
