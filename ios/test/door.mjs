// The iPhone app's two ends at the door in place of web/door.js, for the web app's own tests: hook.mjs puts it there. What the ends have around them, a
// service, a clock and all else, is the test's. door.mjs?phone has the phone's end from the iPhone app and the device's from web/door.js, and
// door.mjs?device the other way round.
import { Door as WebDoor, Opener as WebOpener } from "../../web/door.js";
import { fromB64u, toB64u } from "../../web/encode.js";
import { Player, ask, build, tells } from "./program.mjs";

export * from "../../web/door.js";

const why = build();
if (why) throw new Error(why);

const goes = (e) => ({ code: e.code === "away" ? "network" : e.code ?? "", message: e.message }); // the web app's word for it
const comes = (e) => Object.assign(new Error(e.message), { code: e.code === "network" ? "away" : e.code, data: e.data });

// Something of the iPhone app's that stands at the door.
class End extends Player {
  constructor(what, given) {
    if (!(given.store?.load && given.store.save)) throw new Error("this end needs a store");
    if (given.guest && !ask({ do: "two", guest: given.guest })) throw new Error("a guest's door needs two user names");
    super((m) => this[`on ${m.e}`](m));
    Object.assign(this, { store: given.store, given: { random: (n) => crypto.getRandomValues(new Uint8Array(n)), ...given }, open: new Map() });
    const { host, name, from, account, guest } = given;
    this.tell(what, { host, name, from, account, guest });
  }

  // Time stands still until the app has done with it whatever there is to do.
  tell(what, more) { crypto.subtle.digest("hold", this.do(what, more).catch((e) => { console.error(e); process.exitCode = 1; })); }

  "on now"({ what, count, it }) {
    const { given: { random, clock }, store } = this;
    if (what === "random") return tells(toB64u(random(count)));
    if (what === "clock") return tells(clock());
    if (what === "load") return tells(store.load() ?? null);
    try { store.save(it); } catch { return tells(false); }
    return tells(true);
  }

  async "on later"({ what, n, path, said, ms, name, person }) {
    const stops = new AbortController(), { signal } = stops, isOpen = () => this.open.delete(n);
    this.open.set(n, stops);
    try {
      const ok = await (what === "ask" ? this.given.ask(path, said, { signal }) : what === "sleep" ? this.given.sleep(ms, signal) : this.gives(name, person, signal));
      if (isOpen()) this.tell("answer", { n, ok: ok ?? null });
    } catch (e) {
      if (isOpen()) this.tell("answer", { n, error: goes(e) });
    }
  }
  "on enough"({ n }) {
    const stops = this.open.get(n);
    this.open.delete(n);
    stops?.abort();
  }

  "on end"({ ok, error }) {
    if (ok) this.ends.yes(ok); else if (error.code === "left") this.ends.no(null); else this.ends.no(comes(error));
  }
  ended() { return new Promise((yes, no) => { this.ends = { yes, no }; }); }
}

class PhoneDoor extends End {
  constructor(given = {}) { super("door", given); }
  stand({ tapped = false } = {}) {
    const ended = this.ended().catch((e) => { if (e) throw e; return null; });
    this.tell("stand", { tapped });
    return ended;
  }
  again() { this.tell("stand", { tapped: true }); }
  leave() { this.tell("leave the door"); }
  wake() { this.tell("wake"); }

  "on number"({ number }) { this.given.onNumber?.(number); }
  "on tried"({ n, asleep }) { this.given.onTried?.(n, { asleep }); }
  "on in"({ from, codes }) { this.given.onIn?.({ from, codes }); }
}

class PhoneOpener extends End {
  constructor(given = {}) { super("device", given); }
  letIn(number, give, { signal } = {}) {
    Object.assign(this, { give, failure: null, about: {} });
    signal?.addEventListener("abort", () => this.tell("stop letting in"));
    const ended = this.ended().then((got) => ({ ...got, ...this.about })).catch((e) => { throw this.failure ?? e ?? Object.assign(new Error("called off"), { code: "away" }); });
    this.tell("let in", { number: typeof number === "string" ? number : "" });
    return ended;
  }
  async gives(name, person, signal) {
    this.about = this.given.guest ? { guest: { id: person, as: this.given.guest.as } } : {};
    try { await this.give({ name, signal, ...this.about }, ({ codes = [], missing = [] }) => this.tell("more", { codes, missing })); } catch (e) { this.failure = e; throw e; }
  }
}

const { search } = new URL(import.meta.url);
export const Door = search === "?device" ? WebDoor : PhoneDoor;
export const Opener = search === "?phone" ? WebOpener : PhoneOpener;
