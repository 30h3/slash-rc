// What people are told when somebody has to sign in before a session can be shared through slash-rc Cloud, and about a phone that comes in through it, in every tool
// and in the terminal.
import { canDo } from "../../web/words.js";
import { plainName } from "../auth.mjs";
import { commandName } from "../paths.mjs";

// For status: in whose account this computer is, and what it is called there. account: what cloud.status() has.
export const inAccount = ({ url, words, whose }) => `In ${whose ? `the account of ${whose}` : "your account"} as ${words}: ${url}`;

// Beside every code for a phone through Cloud, in every answer to the cloud command, and on the page after a sign-in: so that whoever is at this
// computer sees it when somebody else has said yes to its link first. account: what cloud.pair() has. command: what
// they type for slash-rc, as in "/slash-rc".
export const inWhose = ({ whose }) => `This computer is in ${whose ? `the slash-rc account of ${whose}` : "a slash-rc account"} now.`;
export const whoseNow = (account, command) => `${inWhose(account)} Not you? ${command} cloud leave`;

// Before somebody types the number that a phone shows, wherever it is asked for, and after. note: what else there is to say about it.
const CAN = canDo("this computer");
export const ONLY_YOURS = `Let in only a phone of your own: it can then ${CAN}.`;
const undo = ({ id }) => `Not your phone? In a terminal: ${commandName()} unpair ${id}`;
export const letIn = (phone, note = "") => `Paired: ${plainName(phone.name)}. ${note}It can now ${CAN}. ${undo(phone)}`;
export const inAlready = (phone) => `${plainName(phone.name)} is let in already. Open slash-rc on it. ${undo(phone)}`;
// Who may watch a session, for status. guests: as in its summary.
export const watchedBy = (guests) => `Shared with ${guests.map((g) => `@${g.user}${g.here ? " (watching now)" : ""}${g.all ? " (everything so far as well)" : ""}`).join(", ")}.`;
// The same for a guest, whom somebody has let in by name. as: their user name. id: who it is here.
export const guestIn = ({ user, guest }, note = "") => `Let in as a guest: @${user}. ${note}They see nothing yet: share a session with them from your phone, or with ${commandName()} share. They can watch it and suggest messages, no more. To let them in no longer: ${commandName()} unpair ${guest}`;
// When somebody types the number that a new phone shows at the door of its account (door.mjs), and this computer has no part in one.
export const NOT_IN = (command) => `This computer isn't in a slash-rc account, so it can't let a phone in by that number. Type ${command} cloud, and scan the code with that phone.`;
// For status, while a phone that is in already shows a number (lib/numbers.mjs).
export const WAITS = (command) => `A phone is waiting for its number. Only if it is your own: ${command} confirm <number>`;
export const yoursNow = (phone) => `${plainName(phone.name)} counts as your own phone now: it can ${CAN}. ${undo(phone)}`;

// Under the code of a computer that is in no account yet. The phone leads whoever has scanned it from there. signIn: what cloud.begin() gives. more: where else the
// number can be typed. name: what they type for slash-rc, as in "/slash-rc".
export const howToSignIn = ({ link, words }, name, more = []) => [
  `On your phone this computer is called ${words}.`,
  `Once it's in your account, your phone shows a 6-digit number. Type it here: ${name} confirm <number>`, ...more, ONLY_YOURS,
  `No phone at hand? Sign in with this link, on any device: ${link}`,
];
