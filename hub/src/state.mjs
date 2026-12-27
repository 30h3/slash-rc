// What the hub keeps, in one folder: its secret, a small file for each linked computer, and which hub is at work. No text, no titles, and
// of people only the id they have in the chat app. If the folder is lost, people link their computers again.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readJSON, writeJSON } from "../../lib/paths.mjs";

const FILE = /^([0-9a-f]{16})\.json$/;

export class State {
  constructor(folder) {
    this.folder = folder;
  }

  at(name) {
    return path.join(this.folder, name);
  }

  // What references are signed with. It is made once, and with another one nothing that a computer knows would be worth anything.
  secret() {
    const file = this.at("secret"), read = () => { try { return fs.readFileSync(file, "utf8").trim(); } catch (e) { if (e.code === "ENOENT") return ""; throw e; } };
    if (!read()) fs.writeFileSync(file, `${crypto.randomBytes(32).toString("base64url")}\n`, { mode: 0o600 });
    const secret = read();
    if (!/^[\w-]{43}$/.test(secret)) throw new Error(`${file} isn't the hub's secret any more. Put it back from a copy. Without it, delete the whole folder: people then link again.`);
    return secret;
  }

  // ---- the linked computers: { id, app, user, team, key, name, created }

  // Both throw if the folder can't be read, or isn't the hub's any more: that says nothing about who is linked. A computer that is told it
  // isn't forgets its person, and a moment's trouble with a disk mustn't do that to everybody.
  get ids() {
    const files = fs.readdirSync(this.folder);
    if (!files.includes("secret")) throw new Error(`There's no hub in ${this.folder}.`);
    return files.map((f) => FILE.exec(f)?.[1]).filter(Boolean);
  }
  computer(id) {
    let c = null;
    try { c = JSON.parse(fs.readFileSync(this.at(`${id}.json`), "utf8")); } catch (e) { if (e.code !== "ENOENT" && !(e instanceof SyntaxError)) throw e; }
    return c?.app && c.user && c.key ? { ...c, id } : null;
  }
  keep({ id, ...c }) {
    writeJSON(this.at(`${id}.json`), c);
  }
  drop(id) {
    if (!FILE.test(`${id}.json`)) return false;
    try { fs.unlinkSync(this.at(`${id}.json`)); } catch (e) { if (e.code === "ENOENT") return false; throw e; }
    return true;
  }

  // ---- which hub is at work, { id, at, over }, and the last one that has let another take over. See Hub.begin().

  get atWork() {
    return readJSON(this.at("at-work.json"), null);
  }
  set atWork(is) {
    writeJSON(this.at("at-work.json"), is);
  }
  get replaced() {
    return readJSON(this.at("replaced.json"), {})?.id;
  }
  set replaced(id) {
    writeJSON(this.at("replaced.json"), { id });
  }
}
