// "/slash-rc confirm 482913": a new phone is signed in to this computer's account, waits at that account's door and shows those digits, and a person types them here.
// web/door.js finds out at the account service whether the two know the same number. Then this computer makes a code for that phone alone, which goes to it sealed.
// The service passes on what they say to each other, and hears neither the number nor the code.
//
// It can take a minute, for example if the phone is asleep. Whoever has typed the number sits at a prompt that doesn't wait that long. So they hear after 15
// seconds how things stand, and it goes on without them.
import { Opener } from "../../web/door.js";
import { describe } from "../http.mjs";
import { readJSON, writeJSON } from "../paths.mjs";
import { guestIn, letIn } from "./words.mjs";

const PATIENCE_MS = 15e3; // the prompt's hook takes 20 seconds at most
const ALMOST_MS = 5e3; // for a phone that is just getting its keys, though it has lost the door

const pause = (ms, signal) => new Promise((done) => { const t = setTimeout(done, ms); signal?.addEventListener("abort", () => { clearTimeout(t); done(); }, { once: true }); });
const LATER = "slash-rc Cloud can't be reached right now, so nobody was let in. Try again in a few minutes.", FAULT = "That didn't work on this computer, so nobody was let in. Try again.";
const BROKE = (name) => `That was the number of ${name}, but its connection broke off before it was in. Open slash-rc on it, get a new number there, and type that one.`;

export class DoorHere {
  // cloud: a Cloud, which makes the codes. account: its Account. from: what this computer is called, which only a phone of the person's own hears: a guest's hears whose computer it is. file: where it notes the numbers that
  // were typed in the last ten minutes, before anything goes out: each of them is one guess, also if the daemon starts anew. By then they are good for nothing.
  constructor({ cloud, account, from, file, log = () => {}, clock = () => Date.now(), sleep = pause }) {
    const store = { load: () => readJSON(file, null), save: (x) => writeJSON(file, x) };
    Object.assign(this, { cloud, account, from, store, log, clock, sleep, runs: new Map() });
  }

  // Somebody has typed this number. Gives { ok, code, name, message }. name: the phone that shows it, or "" if none does. code: "" once that phone is in, "waits" as
  // long as that may still come, and otherwise why nobody is, in door.js's words: "none" if no phone waits there. Typed twice, it is still one run.
  // guest: whose number it is, if it isn't a phone of the person's own, as they have said: { of, as }, their user name and the guest's. It is tried at that guest's door
  // and nowhere else, and whoever comes in by it is a guest.
  async open(number, guest = null) {
    const name = `${guest?.as || ""} ${number}`, run = this.runs.get(name) || this.begin(name, number, guest), said = new AbortController();
    const { ok, code, message } = await Promise.race([run.ends, this.sleep(PATIENCE_MS, said.signal)]) || { ok: false, code: "waits", message: run.name ? `${run.name} shows that number, and isn't in yet. Leave slash-rc open on it.` : "That phone hasn't answered yet: it may be asleep. Open slash-rc on it and leave it open. If it isn't in soon, type the number that it shows then." };
    said.abort();
    return { ok, code, name: run.name, message };
  }

  begin(name, number, guest) {
    const run = { stop: new AbortController(), name: "", p: null, guest };
    this.runs.set(name, run);
    run.ends = this.run(number, run).finally(() => this.runs.delete(name));
    run.ends.then(({ code }) => this.log("a number for the account's door:", code || "that phone is in"));
    return run;
  }

  async run(number, run) {
    const { account, from, store, clock, sleep } = this, { signal } = run.stop;
    let inside;
    const isIn = new Promise((r) => { inside = r; }), whenIn = () => run.p?.stored && { ok: true, code: "", message: (run.guest ? guestIn : letIn)(run.p.device, run.instead ? "The code that was shown here is over. " : "") };
    const give = async ({ name, signal: late, guest }, hand) => {
      run.name = run.guest ? `@${run.guest.as}` : name; // what a guest calls their phone is no news here
      const still = () => { if (late.aborted) throw Object.assign(new Error("Nobody waits for that code any more."), { code: "late" }); };
      Object.assign(run, await this.cloud.forItsNumber(name, still, run.guest && { person: guest?.id, user: run.guest.as })); // p, the code, and url and instead
      run.p.done.then((ok) => ok && inside());
      try { still(); } catch (e) { run.p.end("replaced"); throw e; } // it has taken too long, and nobody else has heard of this code
      hand({ codes: [run.url] });
    };
    try {
      const opener = new Opener({ ask: (path, said, how) => account.atDoor(path, said, how), host: account.host, from: run.guest ? `@${run.guest.of}` : from, account: account.name, ...(run.guest ? { guest: run.guest } : {}), store, clock, sleep });
      // A phone that has the code comes with it by itself, through the relay. Only then it is in.
      await Promise.race([isIn, opener.letIn(number, give, { signal }).then(() => run.p?.done)]);
      return whenIn() || this.failed(run, { code: "cut" });
    } catch (e) {
      if (run.p?.phone) await Promise.race([run.p.done, this.sleep(ALMOST_MS)]);
      return whenIn() || this.failed(run, e);
    }
  }

  // e: what went wrong, or { code: "cut" }. The code that the number was good for is over in any case, because the phone may have got it all the same.
  failed({ p, name, stop }, e) {
    const no = (code, message) => ({ ok: false, code, message }), { code = "fault", message } = e;
    p?.end("replaced");
    if (/^(computer|over)$/.test(code)) this.cloud.isOut(code);
    if (code === "fault") this.log("error:", describe(e));
    if (stop.signal.aborted) return no("off", "Cloud was turned off here meanwhile, so nobody was let in.");
    if (code !== "changed" && (p || /^(cut|late)$/.test(code))) return no(code, BROKE(name));
    return no(code, { later: LATER, fault: FAULT }[code] || message);
  }

  // Cloud is turned off, or this computer leaves its account: nobody gets in any more by a number that was typed before.
  close() {
    for (const { stop } of this.runs.values()) stop.abort();
  }
}
