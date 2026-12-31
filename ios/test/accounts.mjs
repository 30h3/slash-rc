// The account service as the iPhone app and a computer meet it: the real one (accounts/src), on a port of this computer, with the stand-in for
// GitHub that its own tests have. And what somebody does in the window that the app opens for signing in.
import http from "node:http";
import https from "node:https";
import { handle } from "../../accounts/src/accounts.mjs";
import { APPLE, RELAY_KEY, WEB_APP, service } from "../../accounts/test/support.mjs";
import { freePort, sleep } from "../../test/support/daemon.mjs";
import { named } from "./world.mjs";

// Where the service calls the app back, as its Account.swift has it.
export const BACK = "ai.slash-rc.app://in";
// A relay that takes only computers with this service's pass.
export const WANTS_PASS = { admission: { mode: "invite", maxRooms: 9 }, inviteKey: RELAY_KEY };

// A computer that says where to sign in.
export const computer = (name) => ({ env: { NODE_OPTIONS: `${named(name).env.NODE_OPTIONS} --import=${new URL("./says-sign-in.mjs", import.meta.url).href}`, SLASH_RC_NO_OPEN: "1" } });

export const GITHUB = "https://github.com";
const PASSED_ON = /^(authorization|cookie|content-type|origin|sec-fetch-site|user-agent)$/;

// With a certificate, and at the same address without one, for a phone that is only a program and doesn't take ours. The address is part of what two devices say to
// each other, so it has to be the same for both.
function both(tls, serve) {
  const open = http.createServer(serve), server = https.createServer(tls, serve), [shut] = server.listeners("connection");
  server.removeAllListeners("connection");
  server.on("connection", (socket) => {
    socket.on("error", () => {});
    socket.once("readable", () => {
      const first = socket.read();
      if (!first) return;
      socket.unshift(first);
      if (first[0] === 0x16) shut.call(server, socket); else open.emit("connection", socket);
    });
  });
  return server;
}

export class Accounts {
  // isAway: nobody answers. lose: a request, such as "POST /v1/claims", that is done and whose answer gets lost. instead: what somebody else answers
  // to a request, by its name: (said, res) => void. first: what happens before one is answered. losesHalf: the first answer to each request gets lost, and the second one arrives. ahead: by how many
  // milliseconds its clock is. port, tls: for a window that shows pages itself, which takes this only over https. GitHub's page is one of ours then.
  static async start(t, { port, tls } = {}) {
    const a = new Accounts(), listen = async (serve, at = 0) => {
      const server = tls ? both(tls, serve) : http.createServer(serve);
      await new Promise((r) => { server.listen(at, "127.0.0.1", r); });
      t.after(() => { server.closeAllConnections(); server.close(); });
      return `${tls ? "https" : "http"}://127.0.0.1:${server.address().port}`;
    };
    port ??= await freePort();
    Object.assign(a, { github: tls ? await listen((req, res) => a.page(req, res)) : GITHUB, heard: [], said: [], open: new Map(), isAway: false, lose: "", losesHalf: false, asked: {}, ahead: 0, instead: {}, first: {}, jar: {} });
    a.url = await listen((req, res) => a.answer(req, res), port);
    a.s = service({ ORIGIN: a.url, APPS: { ios: BACK, web: WEB_APP }, GITHUB_SITE: a.github, APPLE });
    a.s.time = a.s.apple.time = { get now() { return Date.now() + a.ahead; }, clock: () => Date.now() + a.ahead, sleep };
    return a;
  }

  async answer(req, res) {
    const parts = [];
    for await (const part of req) parts.push(part);
    const body = Buffer.concat(parts).toString("utf8"), name = `${req.method} ${req.url.split("?")[0]}`, headers = Object.entries(req.headers).filter(([k]) => PASSED_ON.test(k));
    this.heard.push(name);
    this.said.push(`${name} ${JSON.stringify(req.headers)} ${body}`);
    if (this.isAway) return req.socket.destroy();
    this.open.set(req.socket, name);
    res.on("close", () => this.open.delete(req.socket));
    this.first[name]?.();
    if (this.instead[name]) return this.instead[name]({ body, headers: req.headers }, res);
    const later = [], request = new Request(`${this.url}${req.url}`, { method: req.method, headers: [...headers, ["cf-connecting-ip", "192.0.2.10"]], body: /GET|HEAD/.test(req.method) || !body ? undefined : body });
    const r = await handle(request, this.s.env, {
      now: this.s.time.now, clock: this.s.time.clock, sleep, fetch: (address, more) => (String(address).startsWith("https://appleid.apple.com/") ? this.s.apple.fetch(address, more) : this.s.github.fetch(String(address).replace(this.github, GITHUB), more)), wait: (promise) => later.push(promise),
    });
    await Promise.all(later);
    if (this.lose === name) { this.lose = ""; return req.socket.destroy(); }
    if (req.socket.destroyed) return null;
    if (this.losesHalf && (this.asked[name] = (this.asked[name] || 0) + 1) % 2) return req.socket.destroy();
    res.writeHead(r.status, [...r.headers].flat());
    return res.end(await r.text());
  }

  // In the place of GitHub's page: yes and no.
  page(req, res) {
    const url = new URL(req.url, GITHUB), says = url.searchParams.get("says"), to = (what) => `${url.pathname}?${url.searchParams}&says=${what}`.replaceAll("&", "&amp;");
    if (url.pathname !== "/login/oauth/authorize") return res.writeHead(404).end();
    url.searchParams.delete("says");
    if (says) return res.writeHead(302, { location: this.s.github.visit(url.href, { cancels: says === "no" }) }).end();
    return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!DOCTYPE html><html lang="en"><meta name="viewport" content="width=device-width"><title>A stand-in</title>
<body style="font: 20px/1.5 -apple-system; margin: 48px 24px"><h1 style="font-size: 28px">This page stands in for GitHub</h1><p>slash-rc Cloud wants to know who you are.</p><p><a href="${to("yes")}">Tell them</a></p><p><a href="${to("no")}">Don't tell them</a></p>`);
  }

  // Whoever has asked for that and still waits has lost the connection.
  cut(name) { for (const [socket, what] of this.open) if (what === name) socket.destroy(); }

  rows(sql, ...values) { return this.s.db.rows(sql, ...values); }
  // Who has which number of computers in their account.
  people() { return Object.fromEntries(this.rows("SELECT name, (SELECT count(*) FROM computers WHERE person = people.id) AS n FROM people ORDER BY name").map((r) => [r.name, r.n])); }

  // ---- somebody in front of the window

  get(address, from) {
    const cookie = Object.entries(this.jar).map((pair) => pair.join("=")).join("; ");
    return new Promise((yes, no) => {
      http.get(address, { headers: { "sec-fetch-site": from, ...(cookie && { cookie }) } }, async (res) => {
        const text = Buffer.concat(await res.toArray()).toString("utf8");
        for (const line of res.headers["set-cookie"] || []) { const [, name, value] = /^([^=]+)=([^;]*)/.exec(line); this.jar[name] = value; }
        yes({ to: res.headers.location, title: /<title>(.*?) · /.exec(text)?.[1] });
      }).on("error", no);
    });
  }

  // They say yes at GitHub, or no. Gives the address that the window is sent to in the end, or the page that it stays on.
  async goes(page, { as = "octocat", id = 583231, cancels = false } = {}) {
    this.s.github.person = { id, login: as };
    const { to } = await this.get(page, "none");
    const back = await this.get(this.s.github.visit(to, { cancels }), "cross-site");
    return back.to ?? back.title;
  }
}

// The windows that a phone has opened, and what somebody makes of one.
export const windows = (p) => p.news.filter((m) => m.e === "window");
export async function next(p, n = windows(p).length) {
  for (let i = 0; i < 400 && windows(p).length <= n; i++) await sleep(25);
  const w = windows(p)[n];
  if (!w) throw new Error("the phone opened no window to sign in");
  return w;
}
export const comes = (p, address) => p.do("came", { with: address ?? null });
// The whole way through it.
export async function signsIn(p, a, n, who) {
  const { page } = await next(p, n);
  await comes(p, await a.goes(page, who));
}
// With Apple there is no window: the phone's own sheet gives a code.
export async function signsInWithApple(p, a, n, person = "001234.0123456789abcdef0123456789abcdef.0930") {
  const { nonce } = await next(p, n);
  a.s.apple.person = person;
  await comes(p, a.s.apple.code({ nonce }));
}
