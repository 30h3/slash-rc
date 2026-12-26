// The chat apps a session can be shared with, and what people are told about them, in every tool and in the terminal.
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export const CHATS = { slack: "Slack", teams: "Teams", gchat: "Google Chat" };
export const moduleOf = (id) => new URL(`./${id}.mjs`, import.meta.url);
export const available = (id) => Object.hasOwn(CHATS, id) && fs.existsSync(fileURLToPath(moduleOf(id)));

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

// p: { bot, where, url, expires }. then: where to type the number.
export const howToPair = (app, p, then) => [
  `In ${app}, open your private chat with ${p.bot}${p.where ? ` (${p.where})` : ""}${p.url ? `: ${p.url}` : ""}`,
  "Send it any message. It answers with a 6-digit number.",
  `${then}. It works until ${clock(p.expires)}.`,
];

export const setUpFirst = (id, command) => (available(id)
  ? [`${CHATS[id]} isn't set up on this computer. In a terminal, ${command} ${id} setup walks you through it.`, `${CHATS[id]} and whoever runs your workspace can read what goes through it. The phone app is encrypted end to end; a chat isn't.`]
  : [`This version of slash-rc doesn't come with ${CHATS[id]}.`]);

export const whoIsPaired = (all) => (all.length ? `Paired: ${all.map((d) => d.name).join(", ")}.` : "Nobody is paired.");
