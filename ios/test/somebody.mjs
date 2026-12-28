// Somebody at a computer's address who isn't slash-rc. With the key of a phone they can say anything under it, and without it anything in the
// clear.
import "../../test/support/home.mjs";
import { createServer } from "node:http";
import { randomId } from "../../web/encode.js";
import { open, seal } from "../../web/seal.js";

export const KEY = Buffer.alloc(32, 7);
export const entry = (base, name = "Somebody") => ({ v: 1, way: "home", name, base, id: "aaaaaaaaaaaa", key: KEY.toString("base64url") });

// answer(url, body, res). Returns where that is.
export async function somebody(t, answer) {
  const server = createServer(async (req, res) => {
    const body = await req.toArray().catch(() => null); // the phone has hung up in the middle of it
    if (body) answer(req.url, Buffer.concat(body).toString(), res);
  });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

// The stream that a phone asks for: what goes into it, sealed and numbered.
export function stream(url, body, res) {
  const { r } = open(KEY, url, body.split(".")[1]);
  let n = 0;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  return (e, d = {}) => `data: ${seal(KEY, `s:${r}`, { n: ++n, e, d })}\n\n`;
}

// A computer that was taken over, and a phone that is paired with it. hello, session, records: what it says that an honest one wouldn't.
// greet(sessions) does so again, and shares these.
// on(url, body, res): its answer to a request, { status, body }, or nothing for a plain yes, or whatever it writes into res itself.
export async function taken(p, t, { hello = {}, session = {}, records = [], on = () => {} } = {}) {
  const c = { asked: [] }, all = [{ sid: "s", epoch: "e", title: "atlas", cwd: "/work/atlas", online: true, inbox: true, state: "idle", harness: { id: "claude" }, ...session }], follow = (sid) => sid && c.say("sync", { sid: "s", epoch: "e", reset: true, from: 0, c: 1, put: records.map((x, i) => ({ o: i + 1, c: 1, ...x })), del: [], older: "none" });
  c.base = await somebody(t, async (url, body, res) => {
    const { r, b } = open(KEY, url, body.split(".")[1]);
    if (url === "/api/stream") {
      const event = stream(url, body, res);
      c.say = (e, d) => res.write(event(e, d));
      c.greet = (sessions) => c.say("hello", { version: "1", api: 1, computer: "Somebody", stream: randomId(), device: { id: "aaaaaaaaaaaa", name: "iPhone" }, pictures: { most: 6, bytes: 5 << 20, piece: 128 << 10 }, sessions, ...hello });
      c.greet(all);
      return follow(b.watch?.sid);
    }
    c.asked.push(url);
    const { status = 200, body: said = { ok: true } } = (await on(url, b, res)) ?? {};
    if (!res.headersSent) res.writeHead(status).end(seal(KEY, `r:${r}`, said));
    if (url === "/api/watch") follow(b.sid);
  });
  await p.do("add", { entry: entry(c.base) });
  p.on = p.news.findLast((n) => n.e === "added").on;
  await p.do("connect", { on: p.on });
  await p.open("s");
  return c;
}
