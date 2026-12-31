// The part of slash-rc that Claude Code (2.1.287 and later) runs inside itself: a mod, which is what it calls a hooks module. An older version leaves
// the entry in hooks.json alone.
//
// A mod can run a slash command, and to the hooks in hooks.json that looks as if somebody had typed it. What a person types after /slash-rc shares the
// session and lets phones in, so here it is refused to whatever isn't a person's own line. Claude Code says where a command comes from, and no mod can
// change that: "composer" is the prompt in a terminal, "sdk" the program that Claude Code runs in, such as Claude's desktop app, and "bridge" the person's
// own Remote Control. Whatever else there is, or will be, isn't one. The name comes with aliases resolved, and a changed one is refused, so there is one.
//
// It is no wall against a mod that means harm. That one can change what stands after /slash-rc in a line that a person did type, and it runs programs and
// writes files as this user, as any plugin's hooks do.
const PERSON = new Set(["composer", "sdk", "bridge"]);
const OURS = /(?:^|:)slash-rc$/i;
const NO = { text: "Only you can run /slash-rc, by typing it. Another plugin, or something on a schedule, tried to, and nothing was done.", isTextDisplayOnly: true };

export const register = (on) => {
  on("command.run", ($, e, next) => (OURS.test(e.command) && !PERSON.has(e.origin?.kind) ? NO : next(e)))
    .catch(($, e, next) => (next.called || !OURS.test(e.command) ? next(e) : NO));
};
