// A computer with a shared session, a phone of the iPhone app's that is paired with it, and what is between them.
import assert from "node:assert/strict";
import { Daemon, until } from "../../test/support/daemon.mjs";
import { say, user } from "../../test/support/transcripts.mjs";
import { ORIGIN, Rig } from "../../relay/test/support.mjs";
import { Phone } from "./phone.mjs";
import { wire } from "./wire.mjs";

const LINES = [user(1, "Hello"), say(2, "m2", "Hi there.")];

// What Claude Code writes when its model thinks something between two steps.
export const think = (n, id, thinking) => { const line = say(n, id, ""); line.message.content = [{ type: "thinking", thinking, signature: "c2ln" }]; return line; };

// A daemon whose computer has another name than this one: for Daemon.start and World.start.
export const named = (name) => ({ env: { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(`import os from 'node:os'; os.hostname = () => '${name}';`)}` } });

export const toast = (p, words) => until(async () => (await p.toasts()).find((x) => words.test(x.join(" "))), `a note that says ${words}`);

export class World {
  // away: at home, with a computer that has a relay as well. What is between them and that is `out`. accounts: the account service that both go by
  // (accounts.mjs).
  static async start(t, { cloud = false, away = false, rig = {}, config = {}, open = true, accounts = null } = {}) {
    const w = new World();
    t.after(() => w.stop());
    w.cloud = cloud;
    if (cloud || away) {
      // The relay's name is part of the encryption, so both ends know it by the address in between.
      w.rig = await Rig.start(rig);
      w.out = await wire(w.rig.port);
      w.rig.relay.config.host = `127.0.0.1:${w.out.port}`;
      await w.rig.restart();
      w.net = { relay: `ws://127.0.0.1:${w.out.port}/v1` };
      config = { ...config, cloud: { relay: w.net.relay, app: `${ORIGIN}/`, ...(accounts && { account: accounts.url }) } };
    }
    w.d = await Daemon.start(config);
    w.wire = cloud ? w.out : await wire(w.d.port);
    w.s = await w.session("atlas");
    w.p = new Phone();
    if (accounts) await w.p.do("service", { at: accounts.url });
    await w.phone(undefined, w.p);
    if (open) await w.p.open("atlas");
    return w;
  }

  session(sid, more = {}) { return this.d.session(sid, { scope: this.cloud ? "cloud" : "lan", lines: LINES, ...more }); }

  async code() {
    if (this.cloud) return this.d.cloudCode();
    const { pairUrl } = await this.d.call("POST", "/local/pair", {});
    return pairUrl.replace(/^http:\/\/[^/]+/, `http://127.0.0.1:${this.wire.port}`);
  }

  // Scans, and types the number at the computer.
  async phone(name, p = new Phone(name)) {
    p.number = null;
    const paired = p.pair(await this.code(), this.net);
    if (this.cloud) assert.equal((await this.d.call("POST", "/local/confirm", { code: await until(() => p.number, "the number") }, { timeoutMs: 15e3 })).ok, true);
    const { on } = await paired;
    await p.live(on);
    return p;
  }

  async restart(meanwhile = () => {}) {
    await this.d.kill();
    await until(async () => (await this.p.computer()).state !== "live", "the phone to notice");
    meanwhile();
    await this.d.up();
    await this.p.do("retry");
    await this.p.live();
  }

  // The phone gives up its connection and gets another.
  async reconnect() {
    const n = this.p.news.filter((m) => m.e === "hello").length;
    await this.p.do("retry");
    await until(() => this.p.news.filter((m) => m.e === "hello").length > n, "the phone to be back", 15e3);
  }

  async stop() {
    this.wire?.close();
    this.out?.close();
    await this.d?.stop();
    await this.rig?.stop();
  }
}
