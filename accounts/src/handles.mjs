// Which user names nobody gets. Whoever asks for one hears that it's taken, as for any other.
import { FIRST, SECOND } from "../../web/names.js";

// Ours, those of the companies whose tools and sign-ins are around here, and what sounds as if somebody spoke for the service.
const RESERVED = new Set(`
  about abuse account accounts admin administrator anonymous anthropic api app apple billing bot chatgpt claude cloud codex contact copilot discord
  everybody everyone gemini github google guest hello help helpdesk hermes info legal login mail me microsoft moderator nobody none null official openai
  openclaw opencode owner payment payments phone postmaster press privacy relay root security service settings signin signup slack staff status support
  sysadmin system team teams telegram terms undefined unknown user username webmaster www you your-account 30h3
`.trim().split(/\s+/));
const firsts = new Set(FIRST), seconds = new Set(SECOND);

export function isReserved(handle) {
  if (RESERVED.has(handle) || /^slash-?rc(-|$)/.test(handle)) return true;
  const [first, second, ...more] = handle.split("-");
  return !more.length && firsts.has(first) && seconds.has(second); // two words of ours: a computer's, or the name of an account by Apple
}
