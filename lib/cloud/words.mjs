// What people are told when somebody has to sign in before a session can be shared through slash-rc Cloud, and about a phone that comes in through it, in every tool
// and in the terminal.
import { canDo } from "../../web/words.js";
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
export const letIn = (phone, note = "") => `Paired: ${phone.name}. ${note}It can now ${CAN}. ${undo(phone)}`;
export const inAlready = (phone) => `${phone.name} is let in already. Open slash-rc on it. ${undo(phone)}`;
// For status, while a phone that is in already shows a number (lib/numbers.mjs).
export const WAITS = (command) => `A phone is waiting for its number. Only if it is your own: ${command} confirm <number>`;
export const yoursNow = (phone) => `${phone.name} counts as your own phone now: it can ${CAN}. ${undo(phone)}`;

// said: what cloud.signIn() gives. name: what they type for it, as in "/slash-rc cloud".
export function howToSignIn({ link, words, until, opened, code }, name) {
  const minutes = Math.max(1, Math.round((until - Date.now()) / 60e3)), called = `there this computer is called ${words}`;
  if (opened) {
    return [
      `Sign in to use slash-rc Cloud. The page has opened in your browser; ${called}.`,
      `It didn't open? ${link}`,
      `After that it goes on by itself${code ? ": the code for your phone comes up in the same browser" : ""}.`,
    ];
  }
  return [
    `Sign in to use slash-rc Cloud, on any device: ${link}`,
    `The link is good for ${minutes === 1 ? "a minute" : `${minutes} minutes`}. T${called.slice(1)}.`,
    code ? `Then type ${name} again for your phone's code.` : "After that it goes on by itself.",
  ];
}
