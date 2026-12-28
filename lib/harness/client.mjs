// The adapter's half of a line to the daemon (docs/harness.md), for adapters written in JavaScript. It runs inside the tool, in
// Node or Bun, and does nothing at all until a person types /slash-rc.
//
//   const share = new Share({ harness: { id: "opencode", app: "OpenCode" }, sid, cwd, title }, {
//     conversation: () => [...],             every record so far: asked for whenever a connection is new
//     working: () => true,                   whether a turn is running
//     prompts: () => [...],                  the prompts open right now, as for ask()
//     message: async ({ id, text, by, pictures }) => {},      put it into the session as the person's own words; throw if that fails.
//                                            pictures: [{ path, type }], only with can: { pictures: true }
//     answer: (id, { how, answers, choices }) => {},   "none" or what a person chose; see docs/harness.md
//     stop: async () => "now",               stop the turn: "now", "next" if it stops before its next step, or "no" if it can't be
//     off: (why) => {},                      it isn't shared any more
//   });
//   const { lines, qr } = await share.command("cloud pair");    what the person typed after /slash-rc; show them the answer
//   share.put(record), turn("began"), ask({...}), settled(id, how, call, after), about({ title }), end(why)
import net from "node:net";
import { ensureDaemon, inWorkspace } from "../local.mjs";
import { P } from "../paths.mjs";
import { fromAfar } from "../where.mjs";

const RETRY_MS = 500, RETRY_MOST_MS = 15e3;

export class Share {
  constructor({ harness, sid, cwd = "", title = "", pid = process.pid, can }, handlers, { sock = P.sock, start = ensureDaemon } = {}) {
    Object.assign(this, { me: { harness, sid, cwd, title, pid, ...(can ? { can } : {}), ...(fromAfar() ? { afar: true } : {}), ...(inWorkspace() ? { workspace: true } : {}) }, handlers, sock, start, socket: null, opening: null, ends: 0, shared: false, began: null, key: null, said: null, retry: null, wait: RETRY_MS, commands: Promise.resolve() });
  }

  // One at a time, in the order they were typed.
  command(text = "") {
    const run = this.commands.then(() => this.run(String(text)));
    this.commands = run.catch(() => {});
    return run;
  }

  async run(text) {
    const { ends } = this, over = () => { if (ends !== this.ends) throw new Error("the session ended"); }; // meanwhile
    await this.start();
    over();
    if (!this.socket) await this.connect().catch((e) => { over(); throw e; });
    over();
    const said = await new Promise((resolve, reject) => {
      this.said = { resolve, reject, over: this.socket }; // one that was hung up before can still be closing
      this.say({ t: "command", text });
    }).finally(() => { this.said = null; });
    if (!this.shared) this.hangUp();
    return said;
  }

  put(rec) { if (this.shared) this.say({ t: "put", rec }); }
  // One that is said to begin while another runs is the same one, for a daemon that has to hear of it anew.
  turn(is) {
    this.began = is === "began" ? this.began || new Date().toISOString() : null;
    if (this.shared) this.say({ t: "turn", is, ...(this.began ? { at: this.began } : {}) });
  }
  ask(prompt) { if (this.shared) this.say({ t: "ask", ...prompt }); else return false; return true; }
  settled(id, how, call, after) { if (this.shared) this.say({ t: "settled", id, how, call, after }); }
  about(more) { Object.assign(this.me, more); if (this.shared) this.say({ t: "about", ...more }); }
  end(why = "the session ended") {
    this.ends++;
    if (this.shared) this.say({ t: "end", why });
    this.shared = false;
    this.said?.reject(new Error("the session ended"));
    this.hangUp();
  }

  // ---- the connection

  say(m) {
    if (this.socket?.writable) this.socket.write(`${JSON.stringify(m)}\n`);
  }

  // One that is only being made goes, too: it would share the session when it is there.
  hangUp() {
    clearTimeout(this.retry);
    const { socket, opening } = this;
    this.socket = this.opening = null;
    socket?.end();
    opening?.destroy();
  }

  connect() {
    clearTimeout(this.retry);
    return new Promise((resolve, reject) => {
      const socket = this.opening = net.connect(this.sock);
      let head = "", rest = "", open = false;
      const fail = (e) => { socket.destroy(); reject(e); };
      const timer = setTimeout(() => fail(new Error("the slash-rc daemon didn't answer")), 5000);
      socket.setEncoding("utf8");
      socket.unref?.(); // never the reason a tool stays open
      socket.on("connect", () => socket.write("GET /local/line HTTP/1.1\r\nHost: local\r\nConnection: Upgrade\r\nUpgrade: slash-rc/1\r\n\r\n"));
      socket.on("error", fail);
      socket.on("close", () => {
        clearTimeout(timer);
        if (this.opening === socket) this.opening = null;
        reject(new Error("the slash-rc daemon closed the connection"));
        if (this.said?.over === socket) this.said.reject(new Error("the slash-rc daemon stopped. Type it again."));
        if (this.socket === socket) this.lost();
      });
      socket.on("data", (chunk) => {
        if (!open) {
          head += chunk;
          const end = head.indexOf("\r\n\r\n");
          if (end < 0) return;
          if (!/^HTTP\/1\.1 101 /.test(head)) return fail(new Error("this slash-rc daemon is too old for this tool. Run: slash-rc restart"));
          open = true;
          chunk = head.slice(end + 4);
          this.socket = socket;
          this.opening = null;
          this.say({ t: "hello", ...this.me, ...(this.key ? { key: this.key } : {}) });
        }
        const lines = (rest + chunk).split("\n");
        rest = lines.pop();
        for (const text of lines) {
          if (!text) continue;
          const m = JSON.parse(text);
          if (m.t === "hello") { clearTimeout(timer); resolve(m); }
          if (m.t === "no" && m.to === "hello") { this.socket = null; fail(new Error(m.error)); }
          this.take(m).catch(() => {});
        }
      });
    });
  }

  // The daemon has gone, perhaps for an update. It has the session as it was when it is back, and a person's say is needed again
  // for anything that was waiting for one.
  lost() {
    this.socket = null;
    if (!this.shared) return;
    this.retry = setTimeout(() => {
      this.connect().then((m) => {
        this.wait = RETRY_MS;
        if (!m.shared) this.ended("turned off");
      }, () => this.lost());
    }, this.wait);
    this.retry.unref?.();
    this.wait = Math.min(this.wait * 2, RETRY_MOST_MS);
  }

  ended(why) {
    const was = this.shared;
    this.shared = false;
    this.key = null;
    if (was) this.handlers.off?.(why);
  }

  async take(m) {
    const { handlers: h } = this;
    switch (m.t) {
      case "on":
        this.shared = true;
        this.key = m.key;
        this.say({ t: "all", recs: h.conversation() });
        if (h.working()) this.say({ t: "turn", is: "began", at: this.began }); // null: before this was there to see it
        for (const p of h.prompts?.() || []) this.ask(p);
        return;
      case "said":
        return this.said?.resolve(m);
      case "no":
        if (m.to === "command" || m.to === "hello") this.said?.reject(new Error(m.error));
        return;
      case "off":
        this.ended(m.why);
        if (!this.said) this.hangUp();
        return;
      case "message": {
        const took = await Promise.resolve().then(() => h.message(m)).then(() => true, () => false);
        return this.say({ t: "took", [took ? "ids" : "failed"]: [m.id] });
      }
      case "answer":
        return h.answer(m.id, m);
      case "stop":
        return this.say({ t: "stopping", how: await h.stop() });
    }
  }
}
