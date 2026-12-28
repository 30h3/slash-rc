// Hermes' gateway: the process that has the sessions, and that every terminal is a client of. This finds it, and is one more client.
//
// Hermes documents both, in gateway-internals.md under "Local control socket". A socket that only its user can open says where the
// gateway listens, and gives a ticket that lets one connection in, once, within half a minute. The ticket is a key, so it goes nowhere
// but into that connection.
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { WebSocket } from "../../lib/vendor/ws.mjs";

const { version } = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const ME = { name: "slash-rc", version, kind: "mobile" };
const OLD = "This Hermes is too old for slash-rc, which needs version 1.1 or later. To update it: hermes update";
const GONE = "Hermes' gateway isn't running, and slash-rc can only follow a session there.";

// Only what this user alone can change is believed.
function own(file, kind, others = 0o077) {
  const s = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!s) return false;
  if (!s[kind]() || s.uid !== process.getuid() || s.mode & others) throw new Error(`Somebody else could have changed ${file}, so slash-rc doesn't use it.`);
  return true;
}

// The socket of the gateway that belongs to this profile, if it has one. Where the path would be too long for a socket, a file says
// where it is instead.
function socketOf(home) {
  if (!fs.existsSync(home) || !own(home, "isDirectory", 0o022)) return null;
  const socket = path.join(home, "gateway.sock");
  if (own(socket, "isSocket")) return socket;
  if (!own(`${socket}.path`, "isFile")) return null;
  const elsewhere = fs.readFileSync(`${socket}.path`, "utf8").trim(), tag = crypto.createHash("sha256").update(home).digest("hex").slice(0, 16);
  if (!path.isAbsolute(elsewhere) || !elsewhere.endsWith(`/hermes-gw-${tag}/control.sock`)) throw new Error(`${socket}.path doesn't lead to Hermes' gateway.`);
  return own(path.dirname(elsewhere), "isDirectory") && own(elsewhere, "isSocket") ? elsewhere : null;
}

// One question, one answer.
function ask(socket, verb, params) {
  return new Promise((resolve, reject) => {
    const c = net.connect(socket, () => c.write(`${JSON.stringify({ protocol: 1, id: 1, verb, params })}\n`));
    let text = "";
    c.setEncoding("utf8");
    c.setTimeout(10e3, () => c.destroy(new Error("Hermes' gateway doesn't answer.")));
    c.on("data", (chunk) => { text += chunk; });
    c.on("error", reject);
    c.on("close", () => {
      let m = {};
      try { m = JSON.parse(text); } catch { /* it hung up */ }
      if (m.ok) resolve(m.result);
      else reject(new Error(/^unknown verb/.test(m.error) ? OLD : `Hermes' gateway doesn't let slash-rc in: ${m.error || "it hung up"}`));
    });
  });
}

// Its own gateway, or the one of the main profile, which can have the sessions of the others too.
async function find(home) {
  const homes = [home], [root, profiles, name] = [path.dirname(path.dirname(home)), path.basename(path.dirname(home)), path.basename(home)];
  if (profiles === "profiles" && !name.startsWith(".")) homes.push(root);
  for (const socket of homes.map(socketOf)) {
    if (!socket) continue;
    let at;
    try {
      at = await ask(socket, "resolve-profile", { home });
    } catch (e) {
      if (["ECONNREFUSED", "ENOENT"].includes(e.code)) continue; // left behind by one that crashed
      throw e;
    }
    if (at.reason_code === "profile_mismatch") continue;
    if (!at.attachable) throw new Error(`Hermes' gateway isn't ready: it says "${at.state}". Try again in a moment.`);
    return { socket, ...at.endpoint };
  }
  throw new Error(GONE);
}

export class Gateway {
  constructor(home) {
    Object.assign(this, { home: fs.existsSync(home) ? fs.realpathSync(home) : home, port: 0, able: {}, pictures: false, ws: null, calls: new Map(), n: 0 });
  }

  // Connects. `event` gets what happens, `request` what Hermes wants to know from a client, and `closed` is called when the connection ends.
  async open({ event, request, closed }) {
    const at = await find(this.home);
    const { ticket } = await ask(at.socket, "session-ticket", { profile_id: at.profile_id, instance_id: at.instance_id, purpose: "interactive" });
    const ws = new WebSocket(at.ws_url, [at.ws_protocol, at.ticket_protocol_prefix + ticket]);
    this.port = Number(new URL(at.ws_url).port);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error("Hermes' gateway doesn't answer.")); ws.terminate(); }, 10e3);
      ws.on("error", () => {}); // "close" follows
      ws.on("close", () => {
        clearTimeout(timer);
        reject(new Error("Hermes' gateway hung up."));
        for (const c of this.calls.values()) c.fail(new Error("Hermes' gateway hung up."));
        if (this.ws !== ws) return;
        this.ws = null;
        closed();
      });
      ws.on("message", (data) => {
        const m = JSON.parse(data);
        if (m.method === "event" && m.params?.type === "gateway.ready") { clearTimeout(timer); this.ws = ws; resolve(); }
        else if (m.method === "event") event(m.params);
        else if (m.method) request(m);
        else this.calls.get(m.id)?.done(m);
      });
    });
    // Without the first, Hermes keeps its questions from this client. The second is only for its records, and for plugins that ask. After the
    // third, a picture goes with the message that names it, and never with whichever comes next.
    this.able = await this.call("client.capabilities", { server_requests: true }).catch(() => ({}));
    await this.call("client.capabilities", { client: ME }).catch(() => {});
    this.pictures = await this.call("runtime.describe", {}).then(() => true, () => false);
  }

  // An error with a `code` is Hermes' answer: it won't. One without leaves open whether it did.
  call(method, params, ms = 10e3) {
    return new Promise((resolve, reject) => {
      if (!this.ws) return reject(Object.assign(new Error("Hermes' gateway isn't there."), { unsent: true }));
      const id = `${ME.name}-${++this.n}`;
      const over = () => { clearTimeout(timer); this.calls.delete(id); };
      const fail = (e) => { over(); reject(e); };
      const timer = setTimeout(() => fail(new Error(`Hermes' gateway doesn't answer to ${method}.`)), ms);
      this.calls.set(id, { fail, done: ({ error: e, result }) => { if (e) return fail(Object.assign(new Error(e.message), { code: e.code || 1, reason: e.data?.reason })); over(); resolve(result); } });
      this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  // "Not me": Hermes then waits for its other clients alone, as if this one weren't there.
  decline({ id }) {
    this.ws?.send(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "slash-rc can't show this" } }));
  }

  close() {
    const { ws } = this;
    this.ws = null;
    ws?.close();
  }
}
