// A connection to OpenClaw's gateway: requests with their answers, and events. OpenClaw describes it under docs/gateway/protocol.
import { WebSocket } from "../../lib/vendor/ws.mjs";

const PROTOCOL = 4;
const ANSWER_MS = 10e3;
// What OpenClaw has for programs of this computer's own that come with the gateway's token. Such a client needs no pairing, and leaves
// no entry in the list of paired devices.
const CLIENT = { id: "gateway-client", mode: "backend", displayName: "slash-rc", version: "1", platform: process.platform };

// `said`: the gateway itself refused. `unsent`: it never got it. Otherwise nobody knows whether it did what it was asked to.
const no = (message, more) => Object.assign(new Error(message), more);

export class Gateway {
  // Lets the gateway know what this client is for: `scopes` is what it may do, `caps` which events it takes. Resolves once it is in.
  static open({ host, port, auth }, { scopes, caps, event = () => {} }) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://${host}:${port}`, { perMessageDeflate: false, handshakeTimeout: ANSWER_MS, maxPayload: 64 * 1024 * 1024 });
      const gateway = new Gateway(ws, event);
      const timer = setTimeout(() => ws.terminate(), ANSWER_MS);
      gateway.enter = async () => {
        try {
          gateway.hello = await gateway.call("connect", { minProtocol: PROTOCOL, maxProtocol: PROTOCOL, client: CLIENT, role: "operator", scopes, caps, commands: [], permissions: {}, auth });
          clearTimeout(timer);
          gateway.listen(gateway.hello.policy?.tickIntervalMs || 30e3);
          resolve(gateway);
        } catch (e) {
          reject(e);
          ws.terminate();
        }
      };
      ws.on("error", () => {}).on("close", () => { clearTimeout(timer); reject(no("OpenClaw's gateway doesn't answer")); });
    });
  }

  constructor(ws, event) {
    Object.assign(this, { ws, event, hello: null, enter: null, waiting: new Map(), asked: 0, heard: Date.now(), timer: null });
    this.closed = new Promise((resolve) => {
      ws.on("close", () => {
        clearInterval(this.timer);
        for (const w of this.waiting.values()) w.reject(no("OpenClaw's gateway hung up"));
        this.waiting.clear();
        resolve();
      });
    });
    ws.on("message", (data) => { this.heard = Date.now(); this.take(JSON.parse(data)); });
  }

  take(m) {
    if (m.type === "event" && m.event === "connect.challenge") return this.enter();
    if (m.type === "event") return this.event(m.event, m.payload);
    const w = m.type === "res" && this.waiting.get(m.id);
    if (!w) return;
    this.waiting.delete(m.id);
    if (m.ok) w.resolve(m.payload); else w.reject(no(m.error?.message || "OpenClaw's gateway refused", { said: true, code: m.error?.code, details: m.error?.details }));
  }

  // It says something every so often. If it doesn't, the connection is dead, whatever it looks like.
  listen(every) {
    this.timer = setInterval(() => { if (Date.now() - this.heard > 2.5 * every) this.ws.terminate(); }, every);
  }

  call(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState !== WebSocket.OPEN) return reject(no("OpenClaw's gateway isn't there", { unsent: true }));
      const id = String(++this.asked);
      const timer = setTimeout(() => { this.waiting.delete(id); reject(no("OpenClaw's gateway gave no answer")); }, ANSWER_MS);
      const done = (then) => (value) => { clearTimeout(timer); then(value); };
      this.waiting.set(id, { resolve: done(resolve), reject: done(reject) });
      this.ws.send(JSON.stringify({ type: "req", id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }
}
