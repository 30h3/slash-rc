// What a test of the account's phones and computers has around them: the real account service, a real relay that takes only the computers in an account, and real computers.
import "../../test/support/home.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Daemon, Phone as WebPhone, until } from "../../test/support/daemon.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { ORIGIN, Rig } from "../../relay/test/support.mjs";
import { readCode } from "../../web/pair-code.js";
import { Accounts, WANTS_PASS, signsIn } from "./accounts.mjs";
import { Phone } from "./phone.mjs";
import { named } from "./world.mjs";

export const { WebSocket } = createRequire(new URL("../../relay/", import.meta.url))("ws");
export const LINES = [user(1, "Hello"), say(2, "m2", "Hi there.")], OCTOCAT = { id: 583231, login: "octocat" };

// Computers in octocat's account, each with a session that is open through Cloud, and what is between them and everybody's phones.
export class Town {
  static config = {}; // more for the computers

  static async start(t, ...names) {
    const w = Object.assign(new this(), { a: await Accounts.start(t), rig: await Rig.start(WANTS_PASS), computers: {}, ends: [] });
    t.after(async () => { for (const end of w.ends) await end(); await w.rig.stop(); });
    w.net = { relay: w.rig.url, WebSocket, origin: ORIGIN };
    w.web = w.a.s.webApp();
    await w.web.signIn(OCTOCAT);
    for (const name of names) await w.web.account.addComputer(readCode(await (await w.computer(name)).cloudCode()));
    for (const name of names) await w.isIn(name);
    return w;
  }

  // One that is in no account yet.
  async computer(name) {
    const d = this.computers[name] = await Daemon.start({ ...this.constructor.config, ...named(name), cloud: { relay: this.rig.url, app: `${ORIGIN}/`, account: this.a.url } });
    this.ends.push(() => d.stop());
    await d.session("atlas", { scope: "cloud", lines: LINES });
    return d;
  }
  isIn(name) { return until(async () => (await this.computers[name].call("GET", "/local/status")).cloud.state === "on", `${name} to be in the account`, 20e3); }

  // What somebody reads who types that number at a computer.
  async typed(name, number) { return (await this.computers[name].call("POST", "/local/confirm", { code: number }, { timeoutMs: 25e3 })).message; }
  async phones(name) { return (await this.computers[name].call("GET", "/local/status")).devices.map((x) => x.name); }

  // An iPhone with the app, and somebody who has signed in there.
  async iPhone(name = "iPhone", who = OCTOCAT) {
    const p = new Phone(name);
    this.ends.push(() => p.do("stop waiting"));
    await p.do("service", { at: this.a.url, relay: this.rig.url, name });
    this.a.jar = {};
    await Promise.all([p.do("sign in"), signsIn(p, this.a, 0, { as: who.login, id: who.id })]);
    return p;
  }

  // It is paired with these computers, by a code and a number, so it is its person's own.
  async knows(p, ...names) {
    p.at = {};
    for (const name of names) {
      p.number = null;
      const paired = p.pair(await this.computers[name].cloudCode(), this.net);
      assert.match(await this.typed(name, await until(() => p.number, "its number")), /^Paired: /);
      ({ on: p.at[name] } = await paired);
      await p.live(p.at[name]);
    }
    return p;
  }

  // The web app on a new phone, at the door. ends: "in", or why not. sees: the computers that it is paired with then.
  async webPhone(name, who = OCTOCAT) {
    const web = this.a.s.webApp(), it = { web, number: null, tried: 0, from: "", sees: [], missing: null };
    await web.signIn(who);
    it.door = web.account.door({ name, onNumber: (n) => { it.number = n; }, onTried: () => { it.tried++; }, onIn: ({ from }) => { it.from = from; } });
    this.ends.push(() => it.door.leave());
    it.ends = it.door.stand().then(async (got) => {
      for (const code of got?.codes ?? []) {
        const p = WebPhone.cloud(this.net);
        this.ends.push(() => p.drop());
        await p.pair(code, name);
        await p.connect();
        it.sees.push(p);
      }
      it.missing = got?.missing;
      return got ? "in" : "left";
    }).catch((e) => e.code || e.message);
    await until(() => it.number, "its number");
    return it;
  }
}
