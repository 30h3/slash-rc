// The chat apps a session can be shared with, and what people are told about them, in every tool and in the terminal.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { commandName } from "../paths.mjs";

export const CHATS = { slack: "Slack", teams: "Teams", gchat: "Google Chat", discord: "Discord", telegram: "Telegram" };
// Who can read what goes through each.
export const READERS = { slack: "Slack and whoever runs your workspace", teams: "Microsoft and whoever runs your organization's Teams", gchat: "Google and whoever runs your organization's Workspace", discord: "Discord and whoever runs the server", telegram: "Telegram" };
export const moduleOf = (id) => new URL(`./${id}.mjs`, import.meta.url);
export const available = (id) => Object.hasOwn(CHATS, id) && fs.existsSync(fileURLToPath(moduleOf(id)));
// The chat apps this version comes with, and what can follow /slash-rc to share a session somewhere else than at home.
export const chatIds = () => Object.keys(CHATS).filter(available);
export const either = (words) => words.join(", ").replace(/, ([^,]*)$/, " or $1");
export const elsewheres = () => either(["cloud", ...chatIds()]);

// With its time zone: whoever reads it can be somewhere else than this computer, and a server's clock is often set to UTC.
export const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZoneName: "short" });

// Where sessions are, as the chat app's module describes it. p: { bot, chat }, whose: "your" or "the".
export const chatWith = (p, whose = "your") => p.chat || `${whose} private chat with ${p.bot}`;

// p: { bot, where, url, chat, ask, expires, hub }. then: where to type the number.
export const howToPair = (app, p, then) => [
  `In ${app}, open ${chatWith(p)}${p.where ? ` (${p.where})` : ""}${p.url ? `: ${p.url}` : ""}`,
  `${p.ask || "Send it any message"}. It answers with a 6-digit number${p.hub ? ", which works for ten minutes" : ""}.`,
  p.hub ? `${then}. Never type one that somebody else gave you.` : `${then}. It works until ${clock(p.expires)}.`,
];

export const setUpFirst = (id, command) => (available(id)
  ? [`${CHATS[id]} isn't set up on this computer. In a terminal, ${command} ${id} setup walks you through it. If your company has one bot for everybody, write to that instead: it says what to do.`, `${READERS[id]} can read what goes through it. The phone app is encrypted end to end; a chat isn't.`]
  : [`This version of slash-rc doesn't come with ${CHATS[id]}.`]);

// What a chat app's module says when its bot has stopped working and somebody has to do something. At a company's hub (hub) that is for
// whoever runs it, and it goes into the hub's log. So it has no name of a server or a channel there.
export const setUpAgain = (app, hub) => (hub ? `run “account ${app}” at the hub, and start it again` : `run ${commandName()} ${app} setup, in a terminal`);
export const tryAgain = (hub) => (hub ? "The hub tries again within ten minutes." : "Then share the session again.");

export const whoIsPaired = (all) => (all.length ? `Paired: ${all.map((d) => d.name).join(", ")}.` : "Nobody is paired.");
