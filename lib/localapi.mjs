// The daemon's private side: HTTP over a Unix socket that only this user can open, for the slash-rc command, Claude Code's
// hooks, and the connections other tools' adapters keep open.
import http from "node:http";
import { CHATS } from "./chat/words.mjs";
import { CLOSED_MS, SCOPES } from "./core.mjs";
import { createCommand, pairedFor } from "./harness/command.mjs";
import { PROTOCOL, serveLine } from "./harness/line.mjs";
import { readBody, respond } from "./http.mjs";
import { safeId, whole } from "./paths.mjs";
import { handleOf } from "../web/guest.js";
import { needed, proven } from "./proof.mjs";
import { where } from "./where.mjs";

// What the account's door says when that has nothing to do with a phone there.
const NOBODY_THERE = /^(number|none|computer|over|phones|used|disk|often|later)$/;

const NO_GUESTS = "Guests come through slash-rc Cloud, with an account. This computer isn't in one.";

export function createLocalServer({ core, config, version, devices, pairLan, cloud = null, chats = null, onShutdown }) {
  let lastPair = null; // { sid, scope, expires, page }: what the /slash-rc hook showed, so the skill knows it is on screen

  // Every phone and everybody in a chat app. One that comes through Cloud as well, by a tap at home, is one phone: `away` is when it was there last, or true if it
  // hasn't been yet. own: it is the person's own, so it can see and end everything that is connected here while it comes through Cloud. by: the
  // phone that let it in, or "" if that one isn't here any more.
  const everybody = () => {
    const phones = new Map(core.phones.map((p) => [p.id, p])), more = ({ ways, far, own, by }) => ({ ...(ways.length > 1 ? { away: far.lastSeen || true } : {}), ...(own ? { own } : {}), ...(by ? { by: phones.get(by)?.name || "" } : {}) });
    return SCOPES.flatMap((via) => (devices[via]?.all || []).map((d) => ({ ...d, via, ...(CHATS[via] ? {} : more(phones.get(d.id))) })));
  };
  const shared = (s) => ({ ...core.summary(s), scopes: s.scopes, ...(devices.away?.all.length && core.open(s, "away") ? { away: true } : {}), ...(Object.keys(s.opened).length ? { opened: core.openers(s) } : {}) });

  const status = (workspace) => ({
    version,
    computer: core.computer,
    port: config.port,
    where: where({ pairFrom: config.pairFrom, workspace }),
    phones: core.phonesNow(),
    devices: everybody(),
    guests: core.guests.list(), // somebody else's phones, which see what is shared with them and no more
    sessions: core.live.map((s) => ({ ...shared(s), hears: core.reachable(s) })),
    closed: core.closed.map((s) => ({ ...shared(s), why: s.over.why, until: s.over.at + CLOSED_MS })), // but a phone can still read them, until then
    pairing: lastPair?.expires > Date.now() && lastPair.open() ? { sid: lastPair.sid, scope: lastPair.scope, expires: lastPair.expires, page: lastPair.page } : null,
    waits: core.numbers.good.length > 0, // a phone shows a number that somebody is to type here (lib/numbers.mjs). Nobody hears which one from this computer
    cloud: cloud?.status() || null,
    chats: chats?.status() || {},
  });

  // The chat app of that name, set up on this computer.
  function chat(id) {
    if (!chats?.open[id]) throw Object.assign(new Error(`${CHATS[id]} isn't set up on this computer.`), { status: 409 });
    return chats.open[id];
  }

  // Lets a new phone in, or somebody in a chat app, and remembers which session asked. command: what a person types there. from: what that
  // session says of itself, see where().
  async function pair(sid, scope, command, from) {
    const p = await (scope === "cloud" ? cloud.pair(command) : scope === "lan" ? pairLan(from) : chat(scope).pair(command));
    return showing(p, sid, scope);
  }
  const showing = (p, sid, scope) => {
    lastPair = { sid: sid || null, scope, expires: p.expires, page: p.page || "", open: p.open };
    return p;
  };
  // The same through Cloud, where somebody may have to sign in first, and where no code comes if a phone is paired and nobody asked for one.
  const begin = async (sid, how) => {
    const p = await cloud.begin({ ...how, sid: safeId(sid) || "" });
    return p.page ? showing(p, sid, "cloud") : p;
  };

  // The number a person typed: it belongs to a phone that scanned a Cloud code, to somebody who wrote to the bot in a chat app, or to a phone that is in already
  // and is to be their own (lib/numbers.mjs). Usually only one of them waits. If more do, the number says who is meant. One that nobody shows who waits here
  // can be that of a new phone at the door of this computer's account (lib/cloud/door.mjs). If it isn't, it counts as a wrong one for each who waits here.
  // sid: the session in which it was typed, if it was one. command: what they type for slash-rc there.
  async function confirm(text, { sid = "", command = "/slash-rc" } = {}) {
    // "@bob 482913": somebody else's phone, as a guest. That number is tried at the door of this guest alone, and one without a name never at a guest's.
    const [, whom] = /^(@\S*|[a-z0-9-]*[a-z][a-z0-9-]*(?=\s+\d))/i.exec(String(text || "").trim()) || [];
    if (whom) {
      const user = handleOf(whom), number = String(text).trim().slice(whom.length).replace(/[\s-]/g, "");
      if (!user || !/^\d{6}$/.test(number)) return { ok: false, message: `To let in a guest, type their user name and the 6-digit number that their phone shows, as in ${command} confirm @bob 123456.` };
      const { ok, message } = (await cloud?.atDoor(number, command, user)) || { ok: false, message: NO_GUESTS };
      return { ok, message };
    }
    const said = String(text || "").trim().toLowerCase(), number = said.replace(/\D/g, ""), { numbers } = core;
    const waiting = () => [cloud, ...Object.values(chats?.open || {})].filter((x) => x?.pairing && !x.pairing.known), all = () => (numbers.good.length ? [...waiting(), numbers] : waiting());
    // With a company's hub, the number is followed by a name, and that by whether it's right.
    const word = /^(?:y|yes)$/.test(said) ? "yes" : /^(?:n|no)$/.test(said) ? "no" : "", asked = waiting().find((x) => word && x.pairing.whose);
    const meant = asked || all().find((x) => x.has(number)), there = word || meant ? null : await cloud?.atDoor(number, command);
    if (there?.name) return { ok: there.ok, message: `${there.message}${there.ok ? unseen(sid && safeId(sid), command) : ""}`, over: !waiting().length };
    const here = all();
    if (!here.length) return { ok: false, message: there?.message || "Nobody is waiting to be let in. Start pairing again, or ask for a new number on your phone." };
    if (word && !asked) return { ok: false, message: "First type the 6-digit number." };
    let answer;
    for (const x of meant ? [meant] : here) if ((answer = await x.confirm(word || number)).ok || answer.ask) break;
    const { wrong, ...more } = answer, aboutThere = there && !more.ok && !more.ask && !NOBODY_THERE.test(there.code) && !(wrong && there.code === "wrong");
    return { ...more, ...(aboutThere ? { message: there.message } : {}), over: !waiting().length };
  }
  // A phone that is let in and sees nothing is a riddle.
  const unseen = (sid, command) => ((sid ? core.get(sid)?.scopes.cloud : core.live.some((s) => s.scopes.cloud)) ? ""
    : ` ${sid ? "This session isn't" : "Nothing is"} shared through Cloud yet. To see ${sid ? "it" : "a session"} there, type ${command} cloud${sid ? "" : " in it"}.`);

  async function handle(req, res, url) {
    const route = url.pathname, workspace = req.headers["x-workspace"] === "1";
    if (route === "/local/ping") return respond(res, 200, { ok: true, version, pid: process.pid, ...(whole() ? {} : { gone: true }) });
    if (route === "/local/status") return respond(res, 200, status(workspace));
    const body = req.method === "POST" ? await readBody(req) : {}; // before any answer, or whoever is still writing doesn't get to read it
    // Whoever has none runs slash-rc's files from before an update. Here that is Claude Code: the other tools have the line below.
    if (needed(route) && !proven(req.headers["x-proof"])) return respond(res, 403, { error: "slash-rc has been updated. Type /reload-plugins, then /slash-rc again. If you read this again after that, update its plugin in Claude Code." });
    const sid = body.sid || url.searchParams.get("sid");

    if (route === "/local/session/on") {
      const scope = SCOPES.includes(body.scope) ? body.scope : "lan";
      if (scope === "cloud" && !cloud?.configured) return respond(res, 409, { error: "slash-rc Cloud isn't set up on this computer." });
      if (CHATS[scope]) chat(scope);
      const s = core.turnOn({ ...body, proves: true }, scope), paired = pairedFor(devices, scope);
      return respond(res, 200, { nonce: s.driver.nonce, scopes: s.scopes, devices: paired.length, paired: paired.map((d) => ({ name: d.name, here: core.present(d) })), port: config.port, ...(scope === "lan" && cloud ? { away: cloud.reach(s, status(workspace).where.reach === "none") } : {}) });
    }
    if (route === "/local/session/cleared") return respond(res, 200, (await core.orders.cleared.says(body)) || {});
    if (route === "/local/session/off") {
      const off = core.turnOff(safeId(sid), { scope: SCOPES.includes(body.scope) ? body.scope : null, why: body.why || "turned off" });
      return respond(res, 200, { ok: true, unwritten: off === "unwritten" });
    }
    if (route === "/local/name") {
      const s = body.computer === true ? null : core.sessions.get(safeId(sid));
      if (s === undefined) return respond(res, 404, { error: "that session isn't shared any more" });
      return respond(res, 200, { name: s ? core.nameSession(s, body.name) : core.nameComputer(body.name) });
    }
    if (route === "/local/share" || route === "/local/unshare") {
      const s = core.sessions.get(safeId(sid)), guest = core.guests.list().find((g) => g.user === body.user);
      if (!s) return respond(res, 404, { error: "that session isn't shared any more" });
      if (!guest) return respond(res, 404, { error: `@${handleOf(body.user) || "that person"} isn't let in here` });
      if (route === "/local/unshare") return respond(res, 200, { ended: core.guests.end(s.sid, guest.id) });
      await cloud?.stillConnected(4e3);
      const { status: is, body: said } = core.guests.offer(s, guest.id, body.all === true);
      return respond(res, is, said);
    }
    if (route === "/local/pair") {
      const p = await pair(body.sid, "lan", undefined, { workspace });
      return respond(res, 200, { page: p.page, appUrl: p.appUrl, pairUrl: p.pairUrl, terminalQr: p.terminalQr, expires: p.expires });
    }
    if (route.startsWith("/local/cloud/")) {
      if (!cloud) return respond(res, 409, { error: "slash-rc Cloud isn't available in this version." });
      // A code, with `signIn` if somebody has to sign in first, or {} if a phone is paired and no code was asked for (code: false).
      if (route === "/local/cloud/pair") {
        const p = await begin(body.sid, { code: body.code !== false });
        return respond(res, 200, p.page ? { page: p.page, terminalQr: p.terminalQr, expires: p.expires, ...(p.signIn ? { signIn: p.signIn } : {}), ...(p.account ? { account: p.account } : {}) } : {});
      }
      if (route === "/local/cloud/leave") return respond(res, 200, await cloud.leave());
      if (route === "/local/cloud/off") return respond(res, 200, await cloud.off());
      if (route === "/local/cloud/reset") return respond(res, 200, await cloud.reset());
      return respond(res, 404, { error: "no such route" });
    }
    if (route === "/local/confirm") return respond(res, 200, await confirm(body.code, { sid: body.sid }));
    const [, id, what] = /^\/local\/chat\/([a-z]+)\/([a-z]+)$/.exec(route) || [];
    if (id) {
      if (!chats || !Object.hasOwn(CHATS, id)) return respond(res, 404, { error: "no such route" });
      if (what === "pair") return respond(res, 200, await pair(body.sid, id, body.command));
      if (what === "account") {
        await chats.setUp(id, body.account);
        return respond(res, 200, chats.status()[id]);
      }
      if (what === "join") {
        await chats.join(id, body.hub);
        return respond(res, 200, chats.status()[id]);
      }
      if (what === "forget") {
        await chats.forget(id);
        return respond(res, 200, { ok: true });
      }
      return respond(res, 404, { error: "no such route" });
    }
    if (route === "/local/revoke") {
      const id = String(body.id || ""), place = Object.keys(CHATS).find((k) => devices[k]?.all.some((p) => p.id === id)); // of somebody in a chat app
      const letIn = core.letInBy(id), [gone, closed] = core.closing(() => core.revoke(id));
      return respond(res, 200, { ok: !!gone, unwritten: gone === "unwritten", closed, ...(place ? { place } : {}), ...(letIn.length ? { letIn } : {}) });
    }
    if (route === "/local/shutdown") {
      respond(res, 200, { ok: true });
      setTimeout(onShutdown, 100);
      return;
    }

    const s = sid ? core.get(safeId(sid)) : null;
    if (!s) return respond(res, 200, { off: true, exit: true });
    if (s.driver.hook) return s.driver.hook(route, { body, query: url.searchParams, res, config, proof: req.headers["x-proof"] });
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
  const command = createCommand({ core, config, devices, cloud, chats, pair, begin, confirm });
  server.on("upgrade", (req, socket, head) => {
    if (req.url !== "/local/line" || req.headers.upgrade !== PROTOCOL) return socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: ${PROTOCOL}\r\n\r\n`);
    serveLine(socket, head, { core, command, version });
  });
  return server;
}
