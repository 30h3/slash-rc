// What the phone's two links share: a pairing kept in this browser, one connection held open for as long as the app wants
// it, and requests that say plainly when it isn't known whether they arrived.
//
// link-lan.js talks to the computer over the home network; link-cloud.js through a relay. The app uses either through
// this interface and never knows which.

// `unsure`: what was asked for may have been done. Only the computer's own refusal, sealed and with a code, says that it wasn't: one without a
// code is a fault there, which can come after the deed, and one in the clear can be from anybody on the way. Nothing here repeats a request;
// that is the person's decision.
export class LinkError extends Error {
  constructor(message, { code = "", status = 0, unsure = false, data = null } = {}) {
    super(message);
    Object.assign(this, { code, status, unsure, data });
  }
}

const QUIET_MS = 50e3; // the computer speaks at least every 20-25 s; silence past this means the connection is dead
const HERE_MS = 25e3; // how often an open, visible app says so
const CAP_MS = 20e3; // the longest wait between tries, before the random part
const SETUP_MS = 12e3; // for the computer to greet this phone
const SLEPT_MS = 20e3; // timers stop while a phone sleeps, so this long without a tick was a sleep

export class Link {
  // onEvent(name, data): from the computer. onStatus({ state, detail, code }): connecting, live, retry, down, elsewhere, unpaired, in words why, and what kind
  // of trouble that is (WHY in link-cloud.js). watching(): the session on screen and how much of it this phone has, or null.
  constructor({ storage, onEvent = () => {}, onStatus = () => {}, watching = () => null, random = Math.random } = {}) {
    Object.assign(this, { storage, onEvent, onStatus, watching, random });
    this.status = { state: "idle", detail: "", code: "" };
    this.wanted = false;
    this.running = false;
    this.tries = 0;
    this.lastHeard = 0;
    this.lastTick = 0;
    this.since = 0; // when this connection began, or this phone last woke up on it
    this.lastHere = 0;
    this.shown = true;
    this.watches = 0; // how often it has said which session is on screen
    this.ctl = null;
    this.wake = null;
  }

  get live() {
    return this.status.state === "live";
  }

  set(state, detail = "", code = "") {
    if (this.status.state === state && this.status.detail === detail) return;
    this.status = { state, detail, code };
    this.onStatus(this.status);
  }

  start() {
    if (!this.paired) return this.set("unpaired");
    this.wanted = true;
    this.ticker ??= setInterval(() => this.tick(), 5000);
    this.ticker.unref?.();
    this.lastTick = Date.now();
    this.run();
  }

  stop() {
    this.wanted = false;
    clearInterval(this.ticker);
    this.ticker = null;
    this.ctl?.abort();
    this.wake?.();
  }

  // Keeps one connection open. `connect` resolves or throws when it ends; each new try waits longer, up to a cap, by a random
  // amount so that many phones don't come back in step.
  async run() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.wanted && this.paired) {
        const ctl = (this.ctl = new AbortController());
        this.set(...(this.tries ? [this.tries > 3 ? "down" : "retry", this.status.detail, this.status.code] : ["connecting"]));
        let error = null;
        const setup = setTimeout(() => { if (!this.live) ctl.abort(); }, this.setupMs || SETUP_MS);
        try {
          await this.connect(ctl.signal);
        } catch (e) {
          error = e;
        }
        clearTimeout(setup);
        this.disconnected();
        if (!this.wanted || !this.paired) break;
        if (error?.code === "elsewhere") {
          this.wanted = false;
          this.set("elsewhere", error.message, error.code);
          break;
        }
        this.tries++;
        this.set(this.tries > 3 ? "down" : "retry", ...(error instanceof LinkError ? [error.message, error.code] : []));
        if (!this.hurry) await this.pause(Math.min(CAP_MS, 500 * 2 ** Math.min(this.tries, 8)) * (0.5 + this.random() * 0.5), error?.waitMs);
        this.hurry = false;
      }
    } finally {
      this.running = false;
    }
  }

  pause(ms, atLeast = 0) {
    return new Promise((resolve) => {
      const t = setTimeout(resolve, Math.max(ms, atLeast));
      this.wake = () => { clearTimeout(t); resolve(); };
    }).finally(() => { this.wake = null; });
  }

  // What a new connection asks to follow. By the time the computer answers, another session may be on screen.
  follow() {
    return (this.asked = this.watching());
  }

  // The connection is up: the computer has greeted this phone.
  connected() {
    this.tries = 0;
    this.lastHeard = this.lastHere = this.since = Date.now();
    this.set("live");
    if (this.asked?.sid !== this.watching()?.sid) this.watch();
  }

  // Overridden to fail whatever was waiting on the connection.
  disconnected() {}

  heard() {
    this.lastHeard = Date.now();
  }

  // Try again now: the network came back, the app was opened, or the connection has gone quiet.
  retry() {
    if (!this.wanted) return;
    if (this.wake) return this.wake();
    this.hurry = true;
    this.ctl?.abort();
  }

  tick() {
    const now = Date.now();
    const slept = now - this.lastTick > SLEPT_MS;
    this.lastTick = now;
    if (slept) this.since = now;
    if (!this.wanted) return;
    if (this.live && (now - this.lastHeard > QUIET_MS || (slept && now - this.lastHeard > HERE_MS))) return this.retry();
    if (this.live && this.shown && now - this.lastHere > HERE_MS) this.here();
  }

  // Whether this phone has been awake, on this connection, ever since then. If not, whoever wrote something then may not be looking any more,
  // and what has waited since doesn't go by itself.
  steady(then) {
    return this.live && this.since <= then && Date.now() - Math.max(this.lastTick, then) <= SLEPT_MS;
  }

  // The app came to the front, or left it.
  setVisible(shown) {
    this.shown = shown;
    if (!this.wanted) return;
    if (!this.live) return void (shown && this.wake?.());
    if (shown && Date.now() - this.lastHeard > HERE_MS) return this.retry();
    this.here();
  }

  // Nothing answered a request. If nothing else came in since either, the connection is dead. If something did, it's only slow,
  // and starting over would make it slower still.
  unanswered(e, asked) {
    if (e.code === "stream" || (e.unsure && this.lastHeard <= asked)) this.retry();
  }

  // Says the app is open, and proves the connection still carries.
  async here() {
    const asked = (this.lastHere = Date.now());
    try {
      await this.request("POST", "/api/here", { visible: this.shown }, { timeoutMs: 8000, leaving: !this.shown });
      this.heard();
    } catch (e) {
      this.unanswered(e, asked);
    }
  }

  // The session on screen changed: say so, and get what this phone doesn't have of it. Numbered, because requests can overtake
  // each other.
  async watch() {
    if (!this.live) return; // connected() does it
    const asked = Date.now();
    try {
      await this.request("POST", "/api/watch", { ...this.watching(), n: ++this.watches });
    } catch (e) {
      this.unanswered(e, asked);
    }
  }

  // Beside the keys of its pairing a browser keeps what the computer is called, since when they are paired and when they were last connected, to say so while it
  // isn't there: { computer, since, seen }. `slot` is where all of that is.
  note(what) {
    if (!this.saved) return;
    Object.assign(this.saved, what);
    try {
      const d = JSON.parse(this.storage.getItem(this.slot));
      if (d.id === this.saved.id) this.storage.setItem(this.slot, JSON.stringify({ ...d, ...what })); // else another tab has paired anew
    } catch { /* it keeps nothing */ }
  }

  get computer() {
    return this.saved?.computer || "";
  }

  // This phone isn't paired any more.
  lost(why = "") {
    this.ended = this.saved || this.ended; // whose it was, for what is said about it
    this.forget();
    this.stop();
    this.set("unpaired", why);
  }

  async unpair() {
    try {
      await this.request("DELETE", "/api/devices/me", {});
    } finally {
      this.lost("unpaired on the phone");
    }
  }
}
