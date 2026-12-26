// The daemon's private side: HTTP over a Unix socket that only this user can open, for the session's hooks, its courier and
// the slash-rc command.
import http from "node:http";
import { readBody, respond } from "./http.mjs";
import { SCOPES } from "./core.mjs";
import { safeId } from "./paths.mjs";

export function createLocalServer({ core, config, version, devices, pairLan, cloud = null, onShutdown }) {
  let lastPair = null; // { sid, expires, page, cloud }: the code the /slash-rc hook showed, so the skill knows one is on screen

  const status = () => ({
    version,
    port: config.port,
    phones: core.phonesNow(),
    devices: SCOPES.flatMap((via) => (devices[via]?.all || []).map((d) => ({ ...d, via }))),
    sessions: [...core.sessions.values()].map((s) => ({ ...core.summary(s), scopes: s.scopes })),
    pairing: lastPair?.expires > Date.now() && lastPair.open() ? { sid: lastPair.sid, expires: lastPair.expires, page: lastPair.page, cloud: lastPair.cloud } : null,
    cloud: cloud?.status() || null,
  });

  async function handle(req, res, url) {
    const route = url.pathname;
    if (route === "/local/ping") return respond(res, 200, { ok: true, version, pid: process.pid });
    if (route === "/local/status") return respond(res, 200, status());
    const body = req.method === "POST" ? await readBody(req) : {};
    const sid = body.sid || url.searchParams.get("sid");

    if (route === "/local/session/on") {
      const scope = body.scope === "cloud" ? "cloud" : "lan";
      if (scope === "cloud" && !cloud?.configured) return respond(res, 409, { error: "Slash-RC Cloud isn't set up on this computer." });
      const s = core.turnOn(body, scope);
      return respond(res, 200, { nonce: s.nonce, scopes: s.scopes, devices: devices[scope]?.all.length || 0, phones: core.phonesNow(), port: config.port });
    }
    if (route === "/local/session/off") {
      core.turnOff(safeId(sid), { scope: SCOPES.includes(body.scope) ? body.scope : null, why: body.why || "turned off" });
      return respond(res, 200, { ok: true });
    }
    if (route === "/local/pair") {
      const p = pairLan();
      lastPair = { sid: body.sid || null, expires: p.expires, page: p.page, cloud: false, open: p.open };
      return respond(res, 200, { page: p.page, appUrl: p.appUrl, pairUrl: p.pairUrl, terminalQr: p.terminalQr, expires: p.expires });
    }
    if (route.startsWith("/local/cloud/")) {
      if (!cloud) return respond(res, 409, { error: "Slash-RC Cloud isn't available in this version." });
      if (route === "/local/cloud/pair") {
        const p = await cloud.pair();
        lastPair = { sid: body.sid || null, expires: p.expires, page: p.page, cloud: true, open: p.open };
        return respond(res, 200, { page: p.page, terminalQr: p.terminalQr, expires: p.expires });
      }
      if (route === "/local/cloud/confirm") return respond(res, 200, await cloud.confirm(String(body.code || "")));
      if (route === "/local/cloud/off") return respond(res, 200, await cloud.off());
      if (route === "/local/cloud/reset") return respond(res, 200, await cloud.reset());
      return respond(res, 404, { error: "no such route" });
    }
    if (route === "/local/revoke") return respond(res, 200, { ok: core.revoke(String(body.id || "")) });
    if (route === "/local/shutdown") {
      respond(res, 200, { ok: true });
      setTimeout(onShutdown, 100);
      return;
    }

    const s = sid ? core.get(safeId(sid)) : null;
    if (!s) return respond(res, 200, { off: true, exit: true });
    core.foundTranscript(s, body.transcript || url.searchParams.get("transcript"));

    if (route === "/local/courier") {
      core.knowProcess(s, Number(url.searchParams.get("pid")));
      const gone = core.courier(s, url.searchParams.get("cid") || "", (answer) => respond(res, 200, answer));
      if (gone) res.on("close", gone);
      return;
    }
    if (route === "/local/delivered") {
      if (body.ok === false) core.unaccounted(s); // a courier from before an update, which doesn't say which ones went
      else core.delivered(s, body);
      return respond(res, 200, { ok: true });
    }
    if (route === "/local/event") {
      core.event(s, body);
      return respond(res, 200, { ok: true });
    }
    if (route === "/local/interrupt") return respond(res, 200, { interrupt: core.takeStop(s) });
    if (route === "/local/permission") {
      const seconds = body.tool_name === "AskUserQuestion" ? config.questionTimeoutSec : config.permissionTimeoutSec;
      const a = core.ask(s, { tool: body.tool_name, input: body.tool_input, suggestions: body.permission_suggestions || [], cwd: body.cwd, agent: body.agent_id ? body.agent_type || "a subagent" : "" }, seconds);
      if (!a) return respond(res, 200, {}); // nobody to ask
      res.on("close", a.close); // the hook was cancelled: Esc, or Claude Code's own timeout
      return respond(res, 200, (await a.result) || {});
    }
    respond(res, 404, { error: "no such route" });
  }

  const server = http.createServer(async (req, res) => {
    try {
      await handle(req, res, new URL(req.url, "http://local"));
    } catch (e) {
      respond(res, e.status || 500, { error: e.message });
    }
  });
  server.requestTimeout = 0;
  return server;
}
