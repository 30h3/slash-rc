// What was typed after /slash-rc in a tool, taken apart. The daemon does what it says, and an adapter decides by it whom it lets do that.
// So there is one reading of it, for both.
import { CHATS } from "../chat/words.mjs";
import { prove, proven } from "../proof.mjs";

export function read(typed) {
  const text = String(typed ?? "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, 200);
  const [first = "on", second = "on"] = text.toLowerCase().split(/\s+/).filter(Boolean);
  const elsewhere = first === "cloud" || Object.hasOwn(CHATS, first), what = elsewhere ? second : first;
  return { text, elsewhere, scope: elsewhere ? first : "lan", what: what === "stop" ? "off" : what };
}

// Whether it only ends the sharing, or asks about it. Anything else lets somebody in, or can: only a person may do that.
export const harmless = (typed) => ["off", "status"].includes(read(typed).what);

// So whoever hands such a line to another process of slash-rc's, over a socket, sends a proof with it, and the other one looks for that first.
export const proofFor = (typed, sock) => (typeof typed !== "string" || harmless(typed) ? {} : { proof: prove(sock) });
export const allowed = (typed, proof) => harmless(typed) || proven(proof);
