// The account service (accounts/) behind a small server, for tests that need a real daemon and a real relay beside it. GitHub is a stand-in.
import http from "node:http";
import { service } from "../../accounts/test/support.mjs";
import { freePort, sleep } from "../../test/support/daemon.mjs";

// The account service as Cloudflare runs it, here. ahead: seconds that its clock is off. away: it doesn't answer. rule: a rule in front of it turns
// everybody away, with a page. lose: the address of a request
// whose answer gets lost after the service has done what it asks. hold: milliseconds that it waits before it does what a request to an address asks.
export async function accounts() {
  const port = await freePort(), s = service({ ORIGIN: `http://127.0.0.1:${port}` });
  const it = { s, url: `http://127.0.0.1:${port}`, heard: [], ahead: 0, away: false, lose: "", hold: {} }, now = () => Date.now() + it.ahead * 1000;
  s.time = { get now() { return now(); }, set now(ms) { it.ahead = Math.round((ms - Date.now()) / 1000); }, clock: now, sleep }; // real time, since the relay and the computer go by that
  it.server = http.createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    const body = Buffer.concat(parts).toString("utf8");
    it.heard.push(`${req.method} ${req.url} ${JSON.stringify(req.headers)} ${body}`);
    if (it.away) return req.socket.destroy();
    if (it.rule) return res.writeHead(429, { "content-type": "text/html", "retry-after": "10" }).end("<!DOCTYPE html><title>You are being rate limited</title>");
    if (it.hold[req.url]) await sleep(it.hold[req.url]);
    const r = await s.ask(req.method, req.url, { headers: req.headers["content-type"] ? { "content-type": req.headers["content-type"] } : {}, body: req.method === "GET" ? undefined : body });
    if (it.lose === req.url) { it.lose = ""; return req.socket.destroy(); }
    res.writeHead(r.status, { "content-type": r.headers.get("content-type") || "text/plain" }).end(r.text);
  });
  await new Promise((r) => { it.server.listen(port, "127.0.0.1", r); });
  it.stop = () => { it.server.closeAllConnections(); return new Promise((r) => { it.server.close(r); }); };
  return it;
}
