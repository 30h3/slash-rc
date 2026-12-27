// The chat apps on this computer. Each has a module of its own here, loaded only once the person has set that app up, so that
// everybody else pays nothing for it.
import { Chat } from "./bridge.mjs";
import { ChatStore } from "./store.mjs";
import { CHATS, chatIds, moduleOf } from "./words.mjs";

export const load = (id) => import(moduleOf(id).href);

// All of them, for the daemon. `devices` has a store of paired people for each, as the core wants it.
export class Chats {
  constructor({ config, computer, log = () => {}, get = load, folder }) {
    Object.assign(this, { config, computer, log, get, core: null, open: {}, devices: {} });
    for (const id of Object.keys(CHATS)) this.devices[id] = new ChatStore(id, folder && `${folder}/chat-${id}.json`);
  }

  async use(core) {
    this.core = core;
    for (const [id, store] of Object.entries(this.devices)) if (store.account) await this.start(id).catch((e) => this.log(`${id}: couldn't be started (${e.code || e.name})`));
  }

  async start(id) {
    const { Service } = await this.get(id);
    const store = this.devices[id];
    this.open[id] = new Chat({ id, app: CHATS[id], Service, store, computer: this.computer, minutes: this.config.pairCodeMinutes, show: this.config.chat.show, aloud: this.config.chat.aloud === true, log: this.log });
    this.open[id].use(this.core);
  }

  // The person's own bot, as `slash-rc <app> setup` found it to work. With another bot, or in another place, nobody who was paired
  // is anybody, and no thread is there.
  async setUp(id, account) {
    const store = this.devices[id], had = store.account;
    if (had && (had.bot !== account.bot || had.team !== account.team)) await this.forget(id);
    else await this.close(id);
    store.account = account;
    await this.start(id);
  }

  // Ends sharing there and forgets the bot's keys, who was paired, and which threads there were.
  async forget(id) {
    const store = this.devices[id];
    for (const s of [...this.core.sessions.values()]) if (s.scopes[id]) this.core.turnOff(s.sid, { scope: id, why: `${CHATS[id]} was removed on the computer` });
    for (const p of store.all) this.core.revoke(p.id);
    await this.open[id]?.idle();
    await this.close(id);
    store.clear();
  }

  async close(id) {
    this.open[id]?.stop();
    delete this.open[id];
  }

  status() {
    return Object.fromEntries(chatIds().map((id) => [id, this.open[id]?.status() || { configured: false }]));
  }

  stop() {
    for (const c of Object.values(this.open)) c.stop();
  }
}
