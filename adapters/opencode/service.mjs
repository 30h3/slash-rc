// OpenCode's own server: one process per user, which every terminal is a client of. It says where it listens, and its password,
// in a file that only the user can read. That file changes whenever the server is started again, so it is read for every request.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readJSON } from "../../lib/paths.mjs";

const folder = () => path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"), "opencode");

export class OpenCode {
  constructor(file) {
    this.file = file;
  }

  // The server with this pid, which is the one the terminal talks to. A terminal can have another one than the shared one in the
  // background. That may have the same sessions on file, so asking for the session wouldn't tell them apart.
  static find(pid) {
    let files = [];
    try { files = fs.readdirSync(folder()).filter((f) => /^service(-[\w.-]+)?\.json$/.test(f)); } catch { /* none */ }
    const file = files.map((f) => path.join(folder(), f)).find((f) => pid && readJSON(f, {}).pid === pid);
    if (!file) throw new Error("This OpenCode doesn't use the shared server in the background, and slash-rc can only share sessions from that one. It is so when OpenCode was started with --standalone or --server, or when its service is disabled (opencode service set disabled).");
    return new OpenCode(file);
  }

  async request(method, route, body, signal) {
    const { url, password } = readJSON(this.file, {});
    if (!url) throw new Error("OpenCode's server isn't running");
    const headers = { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`, "accept-encoding": "identity" };
    if (body) headers["content-type"] = "application/json";
    const r = await fetch(new URL(route, url), { method, headers, signal, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (r.ok) return r;
    await r.body?.cancel();
    throw Object.assign(new Error(`OpenCode's server said ${r.status} to ${method} ${route.split("?")[0]}`), { status: r.status });
  }

  async get(route) {
    return (await (await this.request("GET", route, null, AbortSignal.timeout(10e3))).json()).data;
  }

  async send(method, route, body = {}) {
    const said = await (await this.request(method, route, body, AbortSignal.timeout(10e3))).text();
    return said.startsWith("{") ? JSON.parse(said) : {};
  }

  // What happens in it, as it happens, until the connection ends. The first event is server.connected; what happened before that,
  // or while nobody was connected, never comes.
  async *events(signal) {
    const { body } = await this.request("GET", "/api/event", null, signal);
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of body) {
      const parts = (text + decoder.decode(chunk, { stream: true })).split("\n\n");
      text = parts.pop();
      for (const part of parts) {
        const data = part.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join("\n");
        if (data) yield JSON.parse(data);
      }
    }
  }
}
