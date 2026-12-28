// The web app's two links as the tests know them, with the iPhone app's behind them.
import { once } from "node:events";
import http from "node:http";
import { fromB64u } from "../../web/encode.js";
import { LinkError } from "../../web/link-base.js";
import * as lan from "../../web/link-lan.js";
import * as cloud from "../../web/link-cloud.js";
import { keyPair } from "../../web/noise.js";
import { routeKey } from "../../web/relay.js";
import { Player, ask } from "./program.mjs";

export { LinkError };
export const kind = new URL(import.meta.url).search.slice(1);
export const CHANGE = Symbol.for("what the iPhone app made of it");
const KEY = kind === "lan" ? "slash-rc.device" : "slash-rc.cloud"; // where the web app keeps its keys
const web = kind === "lan" ? lan : cloud;

export const createLink = (options) => new Link(options);

class Link {
  constructor({ base = "", relay = "", storage, onEvent = () => {}, onStatus = () => {}, watching = () => null }) {
    Object.assign(this, { base, relay, storage, onEvent, onStatus, watching, tries: 0, stream: "", status: { state: "idle", detail: "" }, added: false, screen: undefined });
    this.player = new Player((m) => this.told(m));
    this.saved = this.read();
  }

  told({ e, entry, data, change, number, computer }) {
    if (e === "added") {
      const { way, name, base, origin, ...keys } = entry;
      this.origin = origin;
      this.storage.setItem(KEY, JSON.stringify(kind === "lan" ? { id: keys.id, key: keys.key } : { ...keys, computer: name }));
      this.saved = this.read();
      this.added = true;
    } else if (e === "facts") {
      Object.assign(this, { tries: data.tries, stream: data.stream });
      if (!data.paired) { this.saved = null; this.storage.removeItem(KEY); }
    } else if (e === "number") this.onNumber(number, computer);
    else if (e === "status") {
      if (data.state === "unpaired") { this.saved = null; this.storage.removeItem(KEY); } // the app deletes its own in the same step: pairing.test.mjs
      this.status = data;
      this.onStatus(data);
    } else this.onEvent(e, change ? Object.defineProperty(data, CHANGE, { value: change }) : data);
  }

  // ---- the keys

  read() {
    const d = JSON.parse(this.storage?.getItem(KEY) || "null");
    if (!d) return null;
    return kind === "lan" ? { id: d.id, key: fromB64u(d.key) } : { ...d, key: keyPair(fromB64u(d.key)), route: routeKey(fromB64u(d.route)), peer: fromB64u(d.peer), psk: fromB64u(d.psk) };
  }
  get entry() {
    const { computer = "", ...d } = JSON.parse(this.storage.getItem(KEY));
    return kind === "lan" ? { v: 1, way: "home", name: "", base: this.base, ...d } : { ...d, way: "cloud", name: computer, origin: this.origin || "https://app.example.invalid" };
  }
  get paired() { return !!this.saved; }
  get id() { return this.saved?.id || null; }
  get live() { return this.status.state === "live"; }

  readCode(text) {
    // A page at home knows its own address. The iPhone app has it from the code.
    const whole = String(text || "").trim().replace(/^#p=/, `${this.base}/$&`);
    return ask({ do: "isCode", code: whole }) ? { ...web.createLink({ base: this.base }).readCode(text), text: whole } : null;
  }

  async pair({ text }, { name, onNumber }) {
    this.onNumber = onNumber;
    await this.player.do("pair", { code: text.replace(/^https?:\/\/[^/]+(?=.*#p=)/, this.base), name, relay: this.relay || null });
    return { id: this.id, name };
  }
  unpair() { return this.player.do("forget"); }

  // ---- the connection

  async start() {
    if (!this.added) await this.player.do("add", { entry: this.entry });
    this.added = true;
    this.show();
    await this.player.do("connect");
  }
  stop() {
    if (this.added) this.player.do("drop").catch(() => {});
    if (this.live) this.status = { state: "idle", detail: "" };
  }
  retry() { this.player.do("retry"); }
  setVisible(visible) { this.player.do("visible", { visible }); }

  // Which session is on screen, and none of it here yet if the test has just begun with it.
  show() {
    const mark = this.watching(), same = mark?.sid === this.screen;
    if (same && (mark?.epoch || !mark)) return false;
    this.screen = mark?.sid;
    this.player.do("open", { session: mark?.sid, fresh: true });
    return true;
  }
  async watch() {
    await this.moving;
    this.show();
    await this.player.do("watch");
  }

  async request(method, path, body = {}) {
    await this.moving;
    return this.player.do("request", { method, path, body });
  }

  // ---- what tests do to it from the inside

  envelope(...about) { return web.createLink({}).envelope(...about); }
  disconnected() { this.player.do("given", { stream: this.stream }); }

  // Requests go through here once a test wants to hold one back.
  get fetch() { return this.own || ((to, options) => fetch(this.base + to, options)); }
  set fetch(own) {
    this.own = own;
    if (this.proxy) return;
    this.proxy = http.createServer(async (req, res) => {
      const body = Buffer.concat(await req.toArray()), left = new AbortController();
      res.on("close", () => left.abort());
      try {
        const answer = await this.fetch(req.url, { method: "POST", headers: { "content-type": "text/plain" }, body, signal: left.signal });
        res.writeHead(answer.status);
        for await (const part of answer.body) res.write(part);
        res.end();
      } catch { res.destroy(); }
    }).listen(0, "127.0.0.1").unref();
    this.moving = once(this.proxy, "listening").then(() => this.player.do("move", { base: `http://127.0.0.1:${this.proxy.address().port}` }));
  }
}
