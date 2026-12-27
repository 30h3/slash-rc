// The line to Codex's own server. Codex's terminal is a client of that server, and slash-rc is another one for as long as a session
// is shared: JSON-RPC over a WebSocket, on a Unix socket in $CODEX_HOME that only its user can open.
// Described at https://learn.chatgpt.com/docs/app-server, in part as experimental.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "../../lib/vendor/ws.mjs";

const WAIT_MS = 10e3;

export const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), ".codex");

export class AppServer {
  // heard(method, params, id): what Codex says; one with an id waits for an answer, from whichever client is first.
  // gone(): the connection ended.
  static open({ heard, gone = () => {}, home = codexHome() }) {
    return new Promise((resolve, reject) => {
      // A link to a short path, because the socket's own can be too long to connect to.
      const sock = fs.realpathSync(path.join(home, "app-server-control", "app-server-control.sock"));
      const it = new AppServer();
      Object.assign(it, { calls: new Map(), last: 0, ws: new WebSocket(`ws+unix://${sock}:/`, { perMessageDeflate: false, handshakeTimeout: WAIT_MS }) });
      it.ws.on("error", reject);
      it.ws.on("open", () => resolve(it));
      it.ws.on("message", (data) => {
        const m = JSON.parse(data);
        if (m.method) return heard(m.method, m.params || {}, m.id);
        const call = it.calls.get(m.id);
        it.calls.delete(m.id);
        // refused: Codex said no, so it didn't do it. Any other failure leaves that open.
        if (m.error) call?.reject(Object.assign(new Error(m.error.message || "Codex refused"), { refused: true }));
        else call?.resolve(m.result);
      });
      it.ws.on("close", () => {
        for (const { reject: fail } of it.calls.values()) fail(new Error("Codex's server has gone"));
        it.calls.clear();
        gone();
      });
    });
  }

  call(method, params = {}) {
    if (this.ws.readyState !== WebSocket.OPEN) return Promise.reject(Object.assign(new Error("Codex's server has gone"), { refused: true }));
    return new Promise((resolve, reject) => {
      const id = ++this.last, timer = setTimeout(() => { this.calls.delete(id); reject(new Error(`Codex didn't answer ${method}`)); }, WAIT_MS);
      const done = (then) => (v) => { clearTimeout(timer); then(v); };
      this.calls.set(id, { resolve: done(resolve), reject: done(reject) });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  // Who we are, in Codex's words. It adds the name of the client that came last to what it calls itself towards the model's provider.
  async hello(version) {
    await this.call("initialize", { clientInfo: { name: "slash_rc", title: "slash-rc", version }, capabilities: { experimentalApi: true, requiredHumanApproval: true } });
    this.ws.send(JSON.stringify({ method: "initialized" }));
  }

  answer(id, result) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ id, result }));
  }

  close() {
    this.ws.close();
  }
}
