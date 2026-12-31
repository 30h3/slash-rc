// The client's side of a relay: opening a connection and proving who is asking. Phones and computers share it; what they
// then say to each other is in channel.js, and the relay can't read it. docs/cloud/protocol.md has the messages.
import { fromB64u, toB64u } from "./encode.js";
import { concat } from "./noise.js";
import { ed25519, sha256 } from "./vendor/noble-cloud.js";

export const PROTOCOL = "slash-rc.v1";
export const FRAME = 65535; // the longest message a relay takes
const TALK = 8192; // the longest one it has reason to send itself
const FLAT = 8; // brackets in one of those. Deeply nested text can take over Node 26 before 26.15.1 (CVE-2026-143945), so more isn't even read
const JOIN_MS = 15e3; // for the relay to let this side in, and the other side to pick up
const MAX_EARLY = 8; // frames that may arrive before anyone asked for one

const utf8 = new TextEncoder();

// The key a phone or a computer shows a relay. It opens connections and nothing else: it can't read a session.
export function routeKey(seed = crypto.getRandomValues(new Uint8Array(32))) {
  return { seed, text: toB64u(ed25519.getPublicKey(seed)) };
}

// A computer's room is named after its key, so nobody else can open it.
export const roomOf = (key) => toB64u(sha256(concat(utf8.encode("slash-rc room v1\0"), fromB64u(key))).slice(0, 16));

// Where a relay is: wss://, or ws:// to this same computer for tests.
export function relayUrl(text) {
  let url;
  try { url = new URL(text); } catch { return null; }
  const here = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (!(url.protocol === "wss:" || (url.protocol === "ws:" && here)) || url.username || url.password || url.search || url.hash || url.pathname !== "/v1") return null;
  return { href: url.href, host: url.host };
}

// why: which limit it was, "day" or "calls", if a phone was turned away for one and the relay says so.
// `code` is the WebSocket close code: see the table in the protocol. 1006 is a connection that couldn't be made or was lost.
export class RelayError extends Error {
  constructor(code, why = "") {
    super(`the relay connection ended (${code})`);
    Object.assign(this, { code, why });
  }
}

// One connection to a relay, signed in. `ready` resolves when it can be used: at once for a computer's control connection
// ("host"), and when the other side has picked up for the rest, which then carry only encrypted frames.
//
// Whatever comes in is somebody else's: if handling it fails in a way nobody thought of, that ends this connection and goes to
// `onFault`, and nothing else.
export class Line {
  constructor(WebSocket, url, { as, room, key, c, invite }, options) {
    const at = relayUrl(url);
    Object.assign(this, { as, at, over: false, why: "", joined: false, early: [], onText: null, onFrame: null, onFault: (e) => console.error(e) });
    this.ready = new Promise((resolve, reject) => Object.assign(this, { resolve, reject }));
    this.ready.catch(() => {}); // whoever waits for it hears; nobody has to
    this.closed = new Promise((resolve) => { this.gone = resolve; }); // with the close code
    const ws = (this.ws = options ? new WebSocket(at.href, PROTOCOL, options) : new WebSocket(at.href, PROTOCOL));
    ws.binaryType = "arraybuffer";
    this.timer = setTimeout(() => this.end(1006), JOIN_MS);
    let step = "hello";
    const take = (data) => {
      if (typeof data !== "string") return this.joined && data.byteLength <= FRAME ? this.frame(new Uint8Array(data)) : this.end(4400);
      let m = null;
      if (data.length <= TALK && !(data.match(/[[{]/g)?.length > FLAT)) try { m = JSON.parse(data); } catch { /* not JSON */ }
      if (step === "hello" && m?.t === "hello" && m.v === 1 && /^[A-Za-z0-9_-]{16,64}$/.test(m.n)) {
        const signed = utf8.encode(["slash-rc relay v1", as, at.host, room, m.n, c || ""].join("\0"));
        ws.send(JSON.stringify({ t: "auth", as, room, key: key.text, sig: toB64u(ed25519.sign(signed, key.seed)), ...(c ? { c } : {}), ...(invite ? { invite } : {}) }));
        step = "in";
      } else if (step === "in" && m?.t === "ok") {
        step = "wait";
        if (as === "host") this.up(m);
      } else if (step === "wait" && as !== "host" && m?.t === "open" && !this.joined) {
        this.joined = true;
        this.up(m);
      } else if (step === "wait" && as === "host" && m) this.onText?.(m);
      else this.end(4400);
    };
    ws.onmessage = ({ data }) => {
      try {
        if (!this.over) take(data);
      } catch (e) {
        this.end(1006);
        this.onFault(e);
      }
    };
    ws.onerror = () => {}; // a close follows
    ws.onclose = (e) => { if (e.code === 4429 && (e.reason === "day" || e.reason === "calls")) this.why = e.reason; this.end(e.code || 1006, true); };
  }

  up(m) {
    clearTimeout(this.timer);
    this.resolve(m);
  }

  frame(data) {
    if (this.onFrame) return this.onFrame(data);
    if (this.early.length >= MAX_EARLY) return this.end(4400);
    this.early.push(data);
    this.waiting?.();
  }

  // The next frame, for the handshake, which goes one message at a time.
  async next() {
    while (!this.early.length) {
      if (this.over) throw new RelayError(this.code, this.why);
      await new Promise((resolve) => { this.waiting = resolve; });
    }
    return this.early.shift();
  }

  // From here on every frame goes to `take`, starting with any that came early.
  listen(take) {
    this.onFrame = take;
    for (const f of this.early.splice(0)) if (!this.over) take(f);
  }

  send(data) {
    if (!this.over) this.ws.send(data);
  }

  say(message) {
    this.send(JSON.stringify(message));
  }

  // Ends the connection. What was sent before still goes out.
  close() {
    this.end(1000);
  }

  end(code, closed = false) {
    if (this.over) return;
    this.over = true;
    this.code = code;
    clearTimeout(this.timer);
    if (!closed) try { this.ws.close(1000); } catch { /* not open yet: it won't be */ }
    this.reject(new RelayError(code, this.why));
    this.waiting?.();
    this.gone(code);
  }
}
