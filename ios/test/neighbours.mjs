// Two people with user names: ada, who has computers and an iPhone that manages them, and bob with an iPhone. And Claude Code's mod, played by a test.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { prove } from "../../lib/proof.mjs";
import { until } from "../../test/support/daemon.mjs";
import { say, turn, user } from "../../test/support/transcripts.mjs";
import { OCTOCAT, Town } from "./town.mjs";

export const BOB = { id: 583232, login: "bob-there" };
export const now = (line) => ({ ...line, uuid: crypto.randomUUID(), timestamp: new Date().toISOString(), version: "2.1.358", entrypoint: "cli" });
export const MENU = {
  model: "claude-opus-5-6", models: ["default", "opus", "sonnet"],
  commands: [["compact", "builtin"], ["context", "builtin"], ["clear", "builtin"], ["exit", "builtin"], ["fix", "user"], ["docs:write", "plugin"]].map(([name, source]) => ({ name, source, description: `about ${name}` })),
};

export class Neighbours extends Town {
  // Each computer has the session "atlas" already. The first one has "work" as well, where the mod can answer.
  static async meet(t, ...names) {
    const w = await this.start(t, ...names);
    w.d = w.computers[names[0]];
    w.ada = await w.knows(await w.iPhone("iPhone app", OCTOCAT), ...names);
    w.on = w.ada.at[names[0]];
    w.bob = await w.iPhone("iPhone app", BOB);
    assert.deepEqual([await w.ada.do("pick a name", { name: "ada" }), await w.bob.do("pick a name", { name: "bob" })], [true, true]);
    await w.befriend();
    return w;
  }

  async befriend() {
    assert.equal(await this.ada.do("ask them", { name: "bob" }), "asked");
    await this.bob.do("people", { look: true });
    assert.equal(await this.bob.do("about them", { what: "accept", who: "@ada" }), true);
    await this.ada.do("people", { look: true });
    this.bobId = (await this.ada.do("people")).ids.bob;
  }

  // Bob's iPhone waits at Ada's door, and Ada types its number on their iPhone.
  async comes(bob = this.bob) {
    await bob.do("wait at", { name: "ada" });
    const { number } = await until(async () => { const at = await bob.do("at the door"); return at?.number && at; }, "bob's number", 20e3);
    const did = await this.ada.do("let a guest in", { name: "bob", number });
    return { did, door: await until(async () => { const at = await bob.do("at the door"); return ["in", "over"].includes(at?.is) && at; }, "bob to be in", 20e3) };
  }

  share(sid = "atlas", all = false, on = this.on) { return this.ada.do("share", { on, session: sid, guest: this.bobId, all }); }
  shared(check = (all) => all.length, what = "what bob sees") { return until(async () => { const { shared } = await this.bob.do("own and shared"); return check(shared) && shared; }, what, 10e3); }
  async bobOpens(sid = "atlas") {
    await this.shared((all) => all.some((s) => s.id === sid));
    const { visited } = await this.bob.do("own and shared");
    assert.ok(visited.length);
    this.at = (await this.bob.computers()).find((c) => c.sessions.some((s) => s.id === sid)).on;
    return this.bob.open(sid, this.at);
  }

  // A session of Claude Code's that rests, with the mod: `mod(more)` is one of its requests, and gives the answer.
  async work(sid = "work", d = this.d) {
    const s = await d.session(sid, { scope: "cloud", title: "Fix the retries", pid: process.pid, lines: [now(user(1, "Hello")), now(say(2, "m2", "Hi there.")), now(turn(3))] });
    s.mod = (more = {}) => new Promise((yes) => { // as the mod asks: with a proof, for as long as it takes
      const req = http.request({ socketPath: d.sock, method: "POST", path: "/local/mod", headers: { "content-type": "application/json", "x-proof": prove(d.sock) } }, async (res) => yes(JSON.parse(Buffer.concat(await res.toArray().catch(() => [Buffer.from("{}")])).toString() || "{}")));
      req.on("error", () => yes({}));
      req.end(JSON.stringify({ sid, mid: "m1", ...more }));
    });
    s.first = s.mod({ menu: MENU });
    return s;
  }
  own(check, what, p = this.ada) { return until(async () => { const { own } = await p.do("own and shared"); return check(own) && own; }, what, 10e3); }
}
