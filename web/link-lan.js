// The phone's link over the home network (or the person's own VPN): sealed requests and a sealed event stream, straight to
// the computer that served this page. See lib/lan.mjs for the other half.
import { fromB64u, randomId } from "./encode.js";
import { Link, LinkError } from "./link-base.js";
import { open, seal } from "./seal.js";

export { LinkError };
export const kind = "lan";

const KEY = "slash-rc.device";
const CODE = /#p=([A-Za-z0-9_-]{8,24})\.([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/;
const UNREACHABLE = "Couldn't reach your computer. Is it awake, and is this phone on the same Wi-Fi?";

export const release = ""; // the computer serves its own
export const SignIn = null; // nobody signs in at home: this page comes over plain http, and works without an account
export const places = () => [""]; // there is one computer: the one that this page comes from

// The pairing code in an address's fragment or a pasted link.
export function readCode(text) {
  const m = CODE.exec(String(text || "").trim());
  return m ? { id: m[1], key: fromB64u(m[2]) } : null;
}

export function createLink(options) {
  return new LanLink(options);
}

class LanLink extends Link {
  constructor({ base = "", ...rest } = {}) {
    super(rest);
    Object.assign(this, { slot: KEY, base, stream: null });
    this.saved = this.read();
  }

  // ---- this phone's pairing: its device id and key, from the computer's sealed answer to the pairing request

  read() {
    try {
      const d = JSON.parse(this.storage?.getItem(KEY) || "null");
      return d?.id && d.key ? { ...d, key: fromB64u(d.key) } : null;
    } catch {
      return null;
    }
  }

  forget() {
    this.saved = null;
    try { this.storage?.removeItem(KEY); this.storage?.removeItem("slash-rc.token"); } catch { /* private mode */ }
  }

  get paired() {
    return !!this.saved;
  }

  get id() {
    return this.saved?.id || null;
  }

  readCode(text) {
    return readCode(text);
  }

  async pair(code, { name }) {
    const r = await this.post(code, "POST", "/api/pair", { name }, { timeoutMs: 15e3 }).catch((e) => {
      throw e instanceof LinkError && !e.unsure ? e : new LinkError(UNREACHABLE, { code: "offline" });
    });
    if (!r.id || !r.key) throw new LinkError("The computer's answer didn't check out. Type /slash-rc pair on your computer for a new code.", { code: "answer" });
    const d = { id: r.id, key: r.key, since: r.device?.created };
    this.saved = { ...d, key: fromB64u(r.key) };
    try { this.storage?.setItem(KEY, JSON.stringify(d)); } catch { /* private mode: lasts this visit */ }
    return r.device;
  }

  // ---- requests

  // Every call is a POST of "<id>.<sealed>": the method it stands for, this phone's clock, a fresh request id and the body,
  // sealed under this phone's key and bound to the path. The answer comes back sealed and bound to that request id.
  envelope(as, method, path, body) {
    const r = randomId();
    return { r, text: `${as.id}.${seal(as.key, path, { m: method, t: Date.now(), r, b: body ?? null })}` };
  }

  fetch(path, env, signal, keepalive = false) {
    return fetch(this.base + path, { method: "POST", headers: { "content-type": "text/plain" }, body: env.text, signal, cache: "no-store", keepalive });
  }

  async post(as, method, path, body, { timeoutMs, leaving = false }) {
    const env = this.envelope(as, method, path, body);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res, text;
    try {
      res = await this.fetch(path, env, ctl.signal, leaving);
      text = await res.text();
    } catch {
      throw new LinkError("Couldn't reach your computer.", { unsure: true, code: "network" });
    } finally {
      clearTimeout(timer);
    }
    const data = open(as.key, `r:${env.r}`, text);
    if (data && res.ok) return data;
    if (res.ok) throw new LinkError("The computer's answer didn't check out.", { unsure: true, code: "answer" });
    if (data) throw new LinkError(data.error || `The computer answered ${res.status}.`, { unsure: !data.code, code: data.code || "", status: res.status, data });
    // In the clear, as it has to be where the computer couldn't open the request: not paired, a spent code, a clock that is off. For a pairing
    // code there is no other answer. Anywhere else the next connection finds out.
    let said = {};
    try { said = JSON.parse(text) || {}; } catch { /* from something in between */ }
    const code = said.code || (said.stale ? "clock" : ""), pairing = as !== this.saved;
    throw new LinkError(said.error || `The computer answered ${res.status}.`, { unsure: !pairing, code: pairing || code === "unpaired" ? code : "", status: res.status });
  }

  request(method, path, body = {}, { timeoutMs = 15e3, leaving } = {}) {
    if (!this.saved) return Promise.reject(new LinkError("This phone isn't paired.", { code: "unpaired" }));
    return this.post(this.saved, method, path, { ...body, ...(this.stream ? { stream: this.stream } : {}) }, { timeoutMs, leaving });
  }

  // ---- the event stream
  // fetch() rather than EventSource, to send a sealed request. Each event is sealed, bound to this stream and numbered; one
  // that doesn't open, or comes out of order, ends the connection, and the next one catches up from what was applied.

  async connect(signal) {
    const as = this.saved;
    const env = this.envelope(as, "GET", "/api/stream", { watch: this.follow(), visible: this.shown, instead: this.given });
    let res;
    try {
      res = await this.fetch("/api/stream", env, signal);
    } catch {
      throw new LinkError(UNREACHABLE, { code: "network" });
    }
    if (!res.ok || !res.body) {
      const d = await res.json().catch(() => ({}));
      if (d.code === "unpaired") return this.lost("unpaired");
      throw Object.assign(new LinkError(d.error || `The computer answered ${res.status}.`, { code: d.stale ? "clock" : d.code, status: res.status }), { waitMs: 5000 });
    }
    this.heard();
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "", n = 0;
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ done: true }));
      if (done || signal.aborted) return;
      this.heard();
      buf += dec.decode(value, { stream: true });
      let at;
      while ((at = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, at);
        buf = buf.slice(at + 2);
        if (!block.startsWith("data: ")) continue; // a keepalive
        const msg = open(as.key, `s:${env.r}`, block.slice(6));
        if (msg?.n !== n + 1) return this.ctl.abort();
        n = msg.n;
        if (msg.e === "bye") return this.lost(msg.d?.why || "unpaired");
        if (msg.e === "hello") {
          this.stream = msg.d.stream;
          this.connected();
        }
        this.onEvent(msg.e, msg.d);
      }
    }
  }

  // The next connection names the one this phone has given up. What is still on its way with that then comes too late, and the
  // app may say that it didn't arrive.
  disconnected() {
    this.given = this.stream || this.given;
    this.stream = null;
  }
}
