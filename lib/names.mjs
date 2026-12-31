// What a person calls this computer and its sessions, if they have given them names of their own. A session's comes before the title that its tool has for it,
// and the tool's own files are never touched. It stays with the session's id: also when the session is turned off and shared again.
//
// The names are in a file of their own (names.json, 0600). They go to the phones that are paired here, sealed, a session's also into a chat app where the
// session is open, and nowhere else: not to the relay, the account service or the push service.
import path from "node:path";
import { cleanName, noRoom } from "./auth.mjs";
import { P, readJSON, writeJSON } from "./paths.mjs";

export const MOST = 60; // characters
const KEPT = 500; // sessions: of more, those that were named first are forgotten

// The name as it will be shown: on one line, without anything that can't be seen. Throws if it isn't one. "" is one, too: it gives the old name back.
export function nameFrom(text) {
  if (typeof text !== "string") throw Object.assign(new Error("Something is wrong with that request, so nothing was changed."), { status: 400, code: "name" });
  const name = cleanName(text.slice(0, 10000).toWellFormed(), Infinity, "");
  if ([...name].length > MOST) throw Object.assign(new Error(`That name is too long: ${MOST} characters at most.`), { status: 400, code: "long" });
  return name;
}

export class Names {
  constructor(file = path.join(P.home, "names.json")) {
    this.file = file;
    const { computer, sessions } = readJSON(file, null) || {}, good = (name) => { try { return nameFrom(name); } catch { return ""; } };
    this.computer = good(computer);
    this.sessions = new Map(Object.entries(sessions && typeof sessions === "object" ? sessions : {}).map(([sid, name]) => [sid, good(name)]).filter(([, name]) => name));
  }

  of(sid) {
    return this.sessions.get(sid) || "";
  }

  // Both say what the name is now, and throw if it can't be written down. Then it is what it was.
  callComputer(text) {
    const was = this.computer;
    this.computer = nameFrom(text);
    return this.save(() => { this.computer = was; }).computer;
  }
  callSession(sid, text) {
    const name = nameFrom(text), was = new Map(this.sessions);
    this.sessions.delete(sid); // the last one named is the last to be forgotten
    if (name) this.sessions.set(sid, name);
    while (this.sessions.size > KEPT) this.sessions.delete(this.sessions.keys().next().value);
    this.save(() => { this.sessions = was; });
    return name;
  }

  save(undo) {
    try {
      writeJSON(this.file, { v: 1, computer: this.computer, sessions: Object.fromEntries(this.sessions) });
    } catch {
      undo();
      throw noRoom("this name");
    }
    return this;
  }
}
