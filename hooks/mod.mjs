// The part of slash-rc that Claude Code (2.1.287 and later) runs inside itself: a mod, which is what it calls a hooks module. An older version leaves
// the entry in hooks.json alone.
//
// A mod can run a slash command, and to the hooks in hooks.json that looks as if somebody had typed it. What a person types after /slash-rc shares the
// session and lets phones in, so here it is refused to whatever isn't a person's own line. Claude Code says where a command comes from, and no mod can
// change that: "composer" is the prompt in a terminal, "sdk" the program that Claude Code runs in, such as Claude's desktop app, and "bridge" the person's
// own Remote Control. Whatever else there is, or will be, isn't one. The name comes with aliases resolved, and a changed one is refused, so there is one.
//
// It is no wall against a mod that means harm. That one can change what stands after /slash-rc in a line that a person did type, and it runs programs and
// writes files as this user, as any plugin's hooks do.
const PERSON = new Set(["composer", "sdk", "bridge"]);
const OURS = /(?:^|:)slash-rc$/i;
const NO = { text: "Only you can run /slash-rc, by typing it. Another plugin, or something on a schedule, tried to, and nothing was done.", isTextDisplayOnly: true };


// And the way for an order from a phone: another model, or one of the session's commands (lib/orders.mjs). Nothing of this runs before somebody has typed
// /slash-rc here, but for one look, when the session starts, whether it is shared already. While it is, one request waits at slash-rc's daemon, on the socket
// that only this user can open, and is asked again every 25 seconds.
const PAUSE_MS = 1000, LONGEST_MS = 30e3; // between two requests that didn't get there
let wake = () => {};
const nap = (ms) => new Promise((r) => { wake = r; setTimeout(r, ms); });
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const mid = hex(crypto.getRandomValues(new Uint8Array(8)));
let asking = false;

const homeOf = async ($) => (await $.env.get("SLASH_RC_HOME")) || `${await $.env.get("HOME")}/.slash-rc`;
const isShared = async ($, home) => $.fs.exists(`${home}/on/${(await $.session.id()).replace(/[^A-Za-z0-9_-]/g, "")}.json`);

// With a proof that this can write in slash-rc's folder, which a command of the model's in a sandbox can't (lib/proof.mjs). One that got nowhere, because the
// daemon was away, is for the next request, so no more than a few such files are left. sid: the session that this is about, which needn't be the one here any more.
const unused = [];
async function ask($, home, sid, body, route = "mod") {
  const proof = unused.pop() || hex(crypto.getRandomValues(new Uint8Array(32)));
  await $.fs.write(`${home}/proof/${hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(proof)))}`, "");
  const r = await $.http.fetch(`http://slash-rc/local/${route}`, {
    method: "POST", socketPath: `${home}/rcd.sock`, timeoutMs: 40e3, headers: { "content-type": "application/json", "x-proof": proof },
    body: JSON.stringify({ sid, mid, ...body }),
  }).catch((e) => { unused.push(proof); throw e; });
  if (!r.ok) throw new Error(`${r.status}`);
  return JSON.parse(r.text);
}

// idle, busy, or waiting for somebody at the computer. "" if this version doesn't tell (2.1.296 doesn't): then no command runs from here, for it could run late.
const stateOf = async ($) => { try { return (await $.session.info()).state?.status || ""; } catch { return ""; } };

const menuOf = async ($) => ({
  model: await $.session.model(), models: (await $.config.list()).find((r) => r.key === "model" && !r.isLocked)?.options || [],
  commands: (await stateOf($)) ? (await $.command.list()).map(({ name, description, source, plugin }) => ({ name, description: String(description || "").slice(0, 300), source, plugin })) : null,
});

// Only what the session has itself, by its name, with nothing behind it. And only now: a command that has to wait would run whenever Claude is ready, also hours
// later when somebody closes a dialog.
//
// And only in the session that it is for. The process can have gone on to another one since, by /clear, /branch or /resume: so that is the last look before it.
const MOVED = { error: "Another session is open at your computer now, in the place of this one. Nothing was changed." };
async function carryOut($, sid, { do: what, name, until }) {
  if (Date.now() > until) return { code: "busy" };
  if (what === "model") {
    if ((await $.session.id()) !== sid) return MOVED;
    const { value, deny } = await $.config.set({ key: "model", value: name });
    return deny ? { error: deny } : { ok: true, value: String(value), model: await $.session.model() };
  }
  // Of two with one name nobody knows which one runs, as in lib/orders.mjs: another one may have come since the phone got the list.
  const same = what === "command" && !/slash-rc/i.test(name) ? (await $.command.list()).filter((c) => c.name === name) : [];
  if (new Set(same.map((c) => `${c.source} ${c.plugin || ""}`)).size !== 1) return { error: "There is no such command." };
  if ((await stateOf($)) !== "idle") return { code: "busy" };
  if ((await $.session.id()) !== sid) return MOVED;
  const { text, context } = await $.command.run({ command: name });
  if (name === "clear" && (await $.session.id()) !== sid) return { was: sid };
  return { ok: true, text: text || (context || []).join("\n\n") };
}

// A phone's /clear has begun a new session here. If slash-rc shares that in the old one's place (lib/cleared.mjs), this goes on asking there.
async function moveOn($, home, id, was) {
  const { to } = await ask($, home, await $.session.id(), { id, was }, "session/cleared");
  for (let i = 0; to && asking && i < 100; i++) await new Promise((r) => setTimeout(r, 50)); // the old session's last request comes to its end
  if (to) await listen($, 5e3);
}

async function listen($, wait = 0) {
  if (asking) return wake(); // it has been waiting for a daemon that was away, and somebody has just typed /slash-rc
  asking = true;
  try {
    const home = await homeOf($);
    for (const end = Date.now() + wait; !(await isShared($, home)); await nap(500)) if (Date.now() >= end) return;
    for (let said = "", pause = PAUSE_MS; await isShared($, home);) {
      const sid = await $.session.id();
      let order;
      try {
        const menu = await menuOf($), now = JSON.stringify([sid, menu]), answer = await ask($, home, sid, now === said ? {} : { menu });
        if (answer.off) throw 0; // it doesn't know this session (yet), and it is still written down as shared
        if (answer.exit) return;
        [said, pause, order] = [now, PAUSE_MS, answer.order];
      } catch {
        said = ""; // whoever comes back there doesn't know it
        await nap(pause);
        pause = Math.min(pause * 2, LONGEST_MS);
      }
      if (order) void carryOut($, sid, order).catch((e) => ({ error: String(e?.message ?? e).slice(0, 500) })).then((did) => (did.was ? moveOn($, home, order.id, did.was) : ask($, home, sid, { did: { id: order.id, ...did } }))).catch(() => {});
    }
  } catch { /* the session has ended, or slash-rc isn't there any more */ } finally { asking = false; }
}

export const register = (on) => {
  on("command.run", ($, e, next) => {
    if (!OURS.test(e.command)) return next(e);
    if (!PERSON.has(e.origin?.kind)) return NO;
    void listen($, 20e3); // it is shared in a moment, or it was only a question
    return next(e);
  }).catch(($, e, next) => (next.called || !OURS.test(e.command) ? next(e) : NO));
  on("session.start", ($, e, next) => { void listen($); return next(e); });
};
