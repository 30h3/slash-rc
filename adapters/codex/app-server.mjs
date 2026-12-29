// The line to Codex's own server. Codex's terminal is a client of that server, and slash-rc is another one for as long as a session
// is shared: JSON-RPC over a WebSocket, on a Unix socket in $CODEX_HOME that only its user can open.
// Described at https://learn.chatgpt.com/docs/app-server, in part as experimental.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { WebSocket } from "../../lib/vendor/ws.mjs";

const WAIT_MS = 10e3;

export const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), ".codex");

export class AppServer {
  // line: what carries the messages, { open, send(text), close() }.
  // heard(method, params, id): what Codex says; one with an id waits for an answer, from whichever client is first.
  // gone(): the connection ended.
  constructor(line, { heard = () => {}, gone = () => {} }) {
    Object.assign(this, { line, heard, gone, calls: new Map(), last: 0 });
  }

  static open({ heard, gone, home = codexHome() }) {
    return new Promise((resolve, reject) => {
      // A link to a short path, because the socket's own can be too long to connect to.
      const sock = fs.realpathSync(path.join(home, "app-server-control", "app-server-control.sock"));
      const ws = new WebSocket(`ws+unix://${sock}:/`, { perMessageDeflate: false, handshakeTimeout: WAIT_MS });
      const it = new AppServer({ get open() { return ws.readyState === WebSocket.OPEN; }, send: (text) => ws.send(text), close: () => ws.close() }, { heard, gone });
      ws.on("error", reject);
      ws.on("open", () => resolve(it));
      ws.on("message", (data) => it.take(data));
      ws.on("close", () => it.over());
    });
  }

  // A server of our own, for the moment until close(): the ChatGPT app speaks to its Codex over stdin and stdout, where nobody else can join, but
  // another one can read the same sessions and has the same queue. It doesn't get to know who is signed in, because nothing here needs that.
  static own(program, { home = codexHome() } = {}) {
    const child = spawn(program, ["-c", 'cli_auth_credentials_store="ephemeral"', "app-server"], { cwd: home, stdio: ["pipe", "pipe", "ignore"] });
    const it = new AppServer({
      open: true,
      send: (text) => child.stdin.write(`${text}\n`),
      close: () => { it.line.open = false; child.stdin.end(); setTimeout(() => child.kill("SIGKILL"), WAIT_MS).unref(); },
    }, {});
    const over = () => { it.line.open = false; it.over(); };
    child.stdin.on("error", () => {});
    child.on("error", over);
    child.on("exit", over);
    readline.createInterface({ input: child.stdout }).on("line", (text) => { if (text.startsWith("{")) it.take(text); });
    return it;
  }

  take(text) {
    const m = JSON.parse(text);
    if (m.method) return this.heard(m.method, m.params || {}, m.id);
    const call = this.calls.get(m.id);
    this.calls.delete(m.id);
    // refused: Codex said no, so it didn't do it. Any other failure leaves that open.
    if (m.error) call?.reject(Object.assign(new Error(m.error.message || "Codex refused"), { refused: true }));
    else call?.resolve(m.result);
  }

  over() {
    for (const { reject } of this.calls.values()) reject(new Error("Codex's server has gone"));
    this.calls.clear();
    this.gone();
  }

  call(method, params = {}) {
    if (!this.line.open) return Promise.reject(Object.assign(new Error("Codex's server has gone"), { refused: true }));
    return new Promise((resolve, reject) => {
      const id = ++this.last, timer = setTimeout(() => { this.calls.delete(id); reject(new Error(`Codex didn't answer ${method}`)); }, WAIT_MS);
      const done = (then) => (v) => { clearTimeout(timer); then(v); };
      this.calls.set(id, { resolve: done(resolve), reject: done(reject) });
      this.line.send(JSON.stringify({ id, method, params }));
    });
  }

  // Who we are, in Codex's words. It adds the name of the client that came last to what it calls itself towards the model's provider.
  async hello(version) {
    await this.call("initialize", { clientInfo: { name: "slash_rc", title: "slash-rc", version }, capabilities: { experimentalApi: true, requiredHumanApproval: true } });
    this.line.send(JSON.stringify({ method: "initialized" }));
  }

  answer(id, result) {
    if (this.line.open) this.line.send(JSON.stringify({ id, result }));
  }

  close() {
    this.line.close();
  }
}
