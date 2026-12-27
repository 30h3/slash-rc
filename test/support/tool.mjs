// A tool with an adapter in it, as far as the adapter's half of the connection can tell (docs/harness.md).
import "./home.mjs";
import { Share } from "../../lib/harness/client.mjs";
import { until } from "./daemon.mjs";

export const HARNESS = { id: "example", app: "Example Tool", who: "Example" };
let n = 0;

export class Tool {
  constructor(daemon, more = {}) {
    Object.assign(this, { sid: `ses_${++n}`, recs: [], busy: false, open: [], got: [], answers: [], heard: [], stops: 0, ended: null, how: "now", refuse: false });
    this.share = new Share({ harness: HARNESS, sid: this.sid, cwd: "/work/atlas", title: "atlas", ...more }, {
      conversation: () => this.recs,
      working: () => this.busy,
      prompts: () => this.open,
      message: async (m) => { if (this.refuse) throw new Error("no"); this.got.push(m); },
      answer: (id, a) => { this.answers.push({ ...a, id }); this.heard.push(a.how); },
      stop: async () => { this.stops++; this.heard.push("stop"); return this.how; },
      off: (why) => { this.ended = why; },
    }, { sock: daemon.sock, start: async () => {} });
  }

  say(rec) { this.recs.push(rec); this.share.put(rec); }
  ask(p) { this.open.push(p); this.share.ask(p); }
  answer(id) { return until(() => this.answers.find((a) => a.id === id), `the answer to ${id}`); }
}
