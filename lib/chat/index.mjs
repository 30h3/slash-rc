// The chat apps on this computer. Each has a module of its own here, loaded only once the person has set that app up, so that
// everybody else pays nothing for it.
import { Chat } from "./bridge.mjs";
import { ChatStore } from "./store.mjs";
import { CHATS, READERS, available, chatIds, moduleOf } from "./words.mjs";

export const load = (id) => import(moduleOf(id).href);

// All of them, for the daemon. `devices` has a store of paired people for each, as the core wants it.
export class Chats {
  constructor({ config, computer, log = () => {}, get = load, folder }) {
    Object.assign(this, { config, computer, log, get, core: null, open: {}, devices: {} });
    for (const id of Object.keys(CHATS)) this.devices[id] = new ChatStore(id, folder && `${folder}/chat-${id}.json`);
  }

  async use(core) {
    this.core = core;
    core.chats = this;
    for (const [id, store] of Object.entries(this.devices)) {
      // A company can put the address of its hub into config.json. What the person has set up here themselves counts more than that.
      const hub = available(id) && this.config.chat.hubs?.[id], had = store.account;
      try {
        if (hub && (!had || (had.given && had.hub !== hub))) await this.join(id, hub, { given: true });
        else if (had) await this.start(id);
      } catch (e) {
        this.log(`${id}: couldn't be started (${e.code || e.name})`);
      }
    }
  }

  async start(id) {
    const store = this.devices[id], { Service } = await this.get(store.account.hub ? "hub" : id);
    this.open[id] = new Chat({ id, app: CHATS[id], Service, store, computer: this.computer, minutes: this.config.pairCodeMinutes, show: this.config.chat.show, aloud: this.config.chat.aloud === true, log: this.log });
    this.open[id].use(this.core);
    this.open[id].lookBack();
    this.core.relist();
  }

  // The bot of a company, which a server of theirs has: all it takes is the server's address, and a key of this computer's own.
  async join(id, address, more = {}) {
    const { hubAt, newAccount } = await this.get("hub"), hub = hubAt(address);
    if (!hub) throw Object.assign(new Error("That isn't the address of a hub. It looks like https://hub.example.org."), { status: 400, code: "BAD_HUB" });
    if (this.devices[id].account?.hub !== hub || !this.open[id]) await this.setUp(id, { ...newAccount(hub), ...more });
  }

  // The person's own bot, as `slash-rc <app> setup` found it to work. With another bot, or in another place, nobody who was paired
  // is anybody, and no thread is there.
  async setUp(id, account) {
    const store = this.devices[id], had = store.account;
    if (had && ["bot", "team", "hub"].some((k) => had[k] !== account[k])) await this.forget(id);
    else await this.close(id);
    store.account = account;
    await this.start(id);
  }

  // Ends every session there and lets nobody in any more. The bot stays set up: /slash-rc slack, typed at the computer, pairs again. False if that couldn't
  // be written down.
  empty(id, why) {
    let written = true;
    try { this.core.turnAllOff(id, why); } catch { written = false; }
    this.open[id]?.pairing?.end("replaced"); // somebody was just about to be let in
    for (const p of this.devices[id].all) if (this.core.revoke(p.id, why) === "unwritten") written = false;
    return written;
  }

  // Ends sharing there and forgets the bot's keys, who was paired, and which threads there were.
  async forget(id) {
    const store = this.devices[id], linked = store.all.length > 0;
    this.empty(id, `${CHATS[id]} was removed on the computer`); // a disk that is full shows at the end
    await this.open[id]?.idle();
    if (linked) await this.open[id]?.service.leave?.();
    await this.close(id);
    store.clear();
  }

  async close(id) {
    this.open[id]?.stop();
    delete this.open[id];
    this.core?.relist();
  }

  // The apps that are set up here, for a phone that may know of them. How a connection stands is one word: what there is to say about it can have names and
  // addresses in it, and stays at the computer, like everything else that the app and its bot know.
  forPhone() {
    return Object.keys(CHATS).filter((id) => this.open[id]).map((id) => ({
      id, name: CHATS[id], state: this.open[id].state, readers: this.open[id].hub ? `${READERS[id]}, and whoever runs your company's hub` : READERS[id],
      people: this.devices[id].all.map(({ id: who, name, lastSeen }) => ({ id: who, name, lastSeen })),
    }));
  }

  status() {
    return Object.fromEntries(chatIds().map((id) => [id, this.open[id]?.status() || { configured: false }]));
  }

  stop() {
    for (const c of Object.values(this.open)) c.stop();
  }
}
