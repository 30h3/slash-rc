// People who let each other in: what a user name can be, and what a guest's door says when it doesn't work. The account service, both apps and the computer share
// this file. The rest of the sentences are in words.js.
import { atDoor, userOf } from "./words.js";

export { handleOf } from "./words.js"; // the computer and the account service have it from here

// The mail that reports somebody, filled in and not sent: what a link to it is. to: the address of whoever runs the service. from: one's own user name, if there is one.
export function reportTo(to, whom, from = "") {
  const who = userOf(whom, "somebody"), lines = [`I want to report @${who}.`, from ? `My user name: @${from}` : "My user name, if I have one: ", "", "What happened, and when:", "", ""];
  return `mailto:${to}?subject=${encodeURIComponent(`Report: @${who}`)}&body=${encodeURIComponent(lines.join("\r\n"))}`;
}

// guest: { of, as }, the user names of whoever lets in and of the guest.
export function atGuestDoor(at, code, about = {}, { of = "", as = "" } = {}) {
  const { others, phone = "The phone" } = about, owner = `@${of}`, them = `@${as}`;
  const words = at === "phone" ? {
    tries: `Others keep coming to this phone with numbers that aren't its own. If that wasn't ${owner} mistyping, tell them. Then start again.`,
    nobody: `Nobody has typed this phone's number. Start again when ${owner} is at a computer or a phone of theirs.`,
    place: `This phone doesn't wait for ${owner} any more: another device of yours does, or you two aren't connected now. Look at your people, then start again.`,
    empty: `The number was right, but none of ${owner}'s computers could be reached. Start again with a new number when one is on.`,
    cut: `The connection to ${owner} broke off. Start again with a new number.`,
    renamed: "Your user name has changed. Look at your account, then start again.",
    stranger: `You aren't connected with ${owner}. Look at your people.`,
  } : {
    none: `No phone of ${them} is waiting for you. Ask them to open slash-rc on their phone and choose you there. It shows a number then.`,
    wrong: `That isn't the number on the phone of ${them}. Ask them to read it out again.`,
    silent: `The phone of ${them} didn't answer: it may be asleep. Ask them to open slash-rc, leave it open, and read out the number that it shows then.`,
    full: `Numbers were typed for that phone before, so it takes a new one now. Ask ${them} for the one that it shows next.`,
    gone: about.right ? `The phone of ${them} went away before it was in. Ask them for the number that it shows now.` : `The phone of ${them} has stopped waiting. Ask them for the number that it shows now.`,
    cut: `${phone} was let in, but it hasn't said that it got anything. Ask ${them}. If it isn't in, type the new number that it shows.`,
    renamed: "Your user name has changed, and this device had the old one. Try again in a moment.",
  };
  return Object.hasOwn(words, code) ? words[code] : atDoor(at, code, { ...about, others });
}
