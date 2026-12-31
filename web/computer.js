// One computer that this browser is paired with: the way to it, its sessions, and what somebody has written or chosen here for them.
//
// Everything that belongs to one computer is in here, also what this browser keeps of it, and nothing in here knows what is on the screen. So
// whatever goes out goes to the computer for which it was written, wherever somebody has gone meanwhile.
//
// place: where this browser keeps all of it. The first computer has "", as when there was no other, and each further one is named after its room (link-cloud.js).
import { createLink, kind } from "./link.js";
import { Album } from "./pictures.js";
import { nameOf } from "./words.js";

// What this browser keeps: for good, and for as long as this tab is there. Null if it doesn't.
const kept = (which) => { try { globalThis[which].getItem("x"); return globalThis[which]; } catch { return null; } };
export const local = kept("localStorage");
const tab = kept("sessionStorage");

const OUTBOX = "slash-rc.outbox";
const DRAFT = "slash-rc.draft.", FOR = "slash-rc.for.", ALONG = "slash-rc.along."; // and the session's id, after "<place>/" for a further computer
const FROM = "slash-rc.from"; // the id of the pairing that all of this is from
// Through a relay pictures go in smaller pieces: on a slow line, what this phone says to prove that it is there has to wait for the piece before it.
// And only smaller ones come by themselves: it lets 64 KiB a second through.
const [PIECE, MOST] = kind === "cloud" ? [40_000, 1.5e6] : [Infinity, Infinity];

export class Computer {
  // The page is told what this one says, and asked for what only it knows, each time with this computer first: watching(c), what a new connection
  // follows; synced(c), whether a session of it is on the screen and up to date; answers(c), the pictures in answers to one that haven't gone yet.
  constructor({ place = "", onEvent, onStatus, watching, synced, answers }) {
    Object.assign(this, {
      place, under: place && `${place}/`, boxAt: OUTBOX + (place && `.${place}`), fromAt: FROM + (place && `.${place}`),
      sessions: new Map(), // sid -> summary
      device: null, // this phone, as it is listed there
      called: "",
      version: "",
      pictures: null, // how many can go together, how big one and a piece of it can be; null if that computer takes none
      loaded: false, // it has said what is shared, at least once
      round: 0, // counts the connections there have been
      lived: false, // the last of them is still open
      // What it has said of all that is connected to it, and when. failed: why it couldn't be asked. asking: it is being asked. busy: what is being ended or
      // opened there right now (connections.js).
      known: null, told: 0, failed: "", asking: null, busy: new Set(),
      // steers: this phone may switch models, run commands and give names there. shares: that computer can have guests, and this phone lets them watch. orders: id -> what it was told to do in a session (steer.js). menus: sid -> what it can be told
      // there. suggestions: sid -> what guests suggest or, for a guest, what this phone has suggested (share.js). letIns: who was let in there (signin.js).
      steers: false, shares: false, orders: new Map(), menus: new Map(), suggestions: new Map(), ideas: new Map(), letIns: [],
      notifies: "", // whether this browser gets its notifications, once somebody has looked: see notify.js
      views: new Map(), // sid -> this phone's copy, of the sessions looked at lately. In memory only
      // id -> a message of this phone the computer hasn't confirmed, or may have let go of so that it can be sent again: { id, sid, epoch, text,
      // pictures, state, ts, carried }. A page that is loaded again still has them, and asks the computer about those it sent and never heard of.
      // pictures: [{ id, type }], if any go along. carried: how many of them the computer has, for as long as they are on their way; until then
      // nothing else of the message has gone out.
      outbox: new Map(),
      // sid -> the pictures that go along with what stands in its message box: [{ id, type, meant }]. One without a type is being made ready.
      // meant: see openNow in app.js.
      chosen: new Map(),
      given: new Set(), // the ids of messages that were given back: the computer can name them once more
      // Ids of messages that go as soon as the computer has denied their request (see instead in app.js), or let go of them so that they can go
      // again (see act there). What is written next would overtake them.
      ahead: new Set(),
      underway: new Map(), // id -> message, until the computer has answered. there: whether its records say that it has it, if they say so (see sync)
      queue: Promise.resolve(true), // see behind
      checking: false, // it is being asked about messages that got no answer
    });
    this.link = createLink({ place, storage: local, onEvent: (e, d) => onEvent(this, e, d), onStatus: (s) => onStatus(this, s), watching: () => watching(this) });
    // Another tab can have ended the pairing that this tab wrote it for, and put one with another computer in its place.
    if (![null, undefined, this.link.id].includes(tab?.getItem(this.fromAt))) this.wipe();
    try {
      for (const { carried, ...m } of JSON.parse(tab?.getItem(this.boxAt)) || []) this.outbox.set(m.id, { ...m, state: carried !== undefined ? "notsent" : m.state === "sending" || m.state === "accepted" ? "unsure" : m.state });
    } catch { /* not ours */ }
    this.album = new Album({
      place,
      ask: async (method, sid, body) => {
        const r = await this.link.request(method, `/api/sessions/${sid}/picture`, body, { timeoutMs: 60e3 });
        this.link.heard(); // or a slow piece would look like a dead connection
        return r;
      },
      ready: () => this.link.live && synced(this),
      held: () => new Set([...this.chosen.values(), ...[...this.outbox.values()].map((m) => m.pictures || []), answers(this)].flat().map((p) => p.id)),
      most: MOST,
    });
  }

  get name() {
    return this.guest ? `@${this.owner}` : nameOf(this.called, 60) || nameOf(this.link.computer, 60);
  }

  // Whether it is somebody else's, who shares sessions with this phone. That is known before it has said anything: the pairing has it.
  get guest() {
    return !!this.owner;
  }

  // Who shares them: the user name for which this phone waited at the door when it was let in, and never what that computer says now.
  get owner() {
    return (this.link.saved || this.link.ended)?.guest || "";
  }

  // Since when they are paired.
  get since() {
    return this.device?.created || this.link.saved?.since || "";
  }

  // ---- what goes out

  // Something about one session. epoch: the run of it that this is about.
  post(sid, epoch, what, body = {}) {
    return this.link.request("POST", `/api/sessions/${sid}/${what}`, { epoch, ...body });
  }

  // For what mustn't count once this phone has said that it didn't arrive: without an answer it starts a new connection, and the
  // computer takes nothing any more that was sent on the old one.
  async decisive(...request) {
    try {
      return await this.link.request(...request);
    } catch (e) {
      if (e.unsure || e.code === "late") this.link.retry();
      throw e;
    }
  }

  carry(pictures, sid, epoch, told) {
    return this.album.carry(pictures.map((p) => p.id), sid, epoch, Math.min(this.pictures?.piece ?? 40_000, PIECE), told);
  }

  // What is written goes after all that is on its way, so that it arrives in that order, and only if all of that gets there: "Go ahead" could be
  // about a message that didn't. queue: whether it has. After something didn't, the next one is from somebody who can see that.
  behind(all) {
    this.queue = all;
    all.then((ok) => { if (!ok && this.queue === all) this.queue = Promise.resolve(true); });
  }

  // ---- what this browser keeps

  keepOutbox() {
    try {
      tab?.setItem(this.fromAt, this.link.id || "");
      this.outbox.size ? tab?.setItem(this.boxAt, JSON.stringify([...this.outbox.values()])) : tab?.removeItem(this.boxAt);
    } catch { /* full */ }
    this.album.shelve();
  }

  picturesOf(sid) {
    return this.chosen.get(sid) || [];
  }

  // What stands in the message box of a session, and which requests its words are about (see openNow in app.js).
  draftOf(sid) {
    return tab?.getItem(DRAFT + this.under + sid) || "";
  }
  keptFor(sid) {
    return this.draftOf(sid) ? (tab.getItem(FOR + this.under + sid) || "").split(" ") : [];
  }
  keep(sid, text, ids) {
    const pictures = this.picturesOf(sid).map((p) => `${p.id} ${p.meant}`).join();
    tab?.setItem(this.fromAt, this.link.id || "");
    for (const [what, value] of [[DRAFT, text], [FOR, text && ids.join(" ")], [ALONG, pictures]]) value ? tab?.setItem(what + this.under + sid, value) : tab?.removeItem(what + this.under + sid);
    this.album.shelve();
  }

  // The sessions of which it keeps that. A session's id has no "/".
  kept(what) {
    const all = what + this.under;
    return Object.keys(tab || {}).filter((k) => k.startsWith(all) && !k.includes("/", all.length)).map((k) => k.slice(all.length));
  }

  // The pictures that were chosen before the page was loaded again, and those of messages that didn't get there. Resolves with the chosen ones that this
  // browser hadn't kept, as [sid, id].
  async restore() {
    for (const sid of this.kept(ALONG)) this.chosen.set(sid, tab.getItem(ALONG + this.under + sid).split(",").map((x) => { const [id, meant = ""] = x.split(" "); return { id, type: "", meant }; }));
    const all = [...this.chosen].flatMap(([sid, pictures]) => pictures.map((p) => [sid, p]));
    await this.album.restore([...this.album.held()]);
    return all.filter(([, p]) => !(p.type = this.album.get(p.id)?.type || "")).map(([sid, p]) => [sid, p.id]);
  }

  // This phone isn't paired with it any more, so nothing of it stays here.
  clear() {
    for (const all of [this.sessions, this.views, this.outbox, this.chosen, this.orders, this.menus, this.suggestions, this.ideas]) all.clear();
    Object.assign(this, { device: null, loaded: false, known: null, failed: "", steers: false, shares: false, letIns: [] });
    this.album.clear();
    this.wipe();
  }
  wipe() {
    for (const what of [DRAFT, FOR, ALONG]) for (const sid of this.kept(what)) tab.removeItem(what + this.under + sid);
    for (const key of [this.boxAt, this.fromAt]) tab?.removeItem(key);
  }
}
