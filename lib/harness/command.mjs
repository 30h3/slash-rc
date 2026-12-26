// /slash-rc in every tool but Claude Code (which has bin/slash-rc.mjs and lib/hook.mjs): the adapter passes on what a person
// typed after it, and shows them what comes back. It is for their eyes: nothing of it has to go to a model.
import { preferredHost } from "../net.mjs";
import { commandName } from "../paths.mjs";

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const count = (n) => `${n} phone${n === 1 ? "" : "s"} paired`;

// Returns command(conn, hello, text) -> { lines, qr?, page? }. `qr` is a QR code in text, for a terminal; `page` a private page
// on this computer with the same code.
export function createCommand({ core, config, devices, cloud, pair }) {
  const paired = (scope) => devices[scope]?.all.length || 0;
  const appAtHome = () => `http://${preferredHost().address}:${config.port}/`;

  async function code(hello, scope) {
    const name = hello.harness.command;
    const p = await pair(hello.sid, scope === "cloud");
    return {
      qr: p.terminalQr, page: p.page,
      lines: [
        `Scan this with your phone's camera${scope === "cloud" ? "" : ", on the same Wi-Fi"}. It works once, until ${clock(p.expires)}.`,
        "On an iPhone: then Share → Add to Home Screen, and open slash-rc from there.",
        ...(scope === "cloud" ? [`Your phone then shows a 6-digit number. Type it here: ${name} confirm <number>`, `Or in another terminal: ${commandName()} confirm <number>`] : []),
        `If it doesn't scan, the same code is on this page: ${p.page}`,
      ],
    };
  }

  // A new connection to the relay gets a moment to come up, so that what is said about it is true.
  async function relay() {
    for (const end = Date.now() + 4000; cloud.status().state === "connecting" && Date.now() < end;) await new Promise((r) => { setTimeout(r, 100); });
    return cloud.status();
  }

  return async function command(conn, hello, text) {
    const { sid, harness: { command: name } } = hello;
    const [sub = "on", next = ""] = text.toLowerCase().split(/\s+/).filter(Boolean);
    const scope = sub === "cloud" ? "cloud" : "lan", what = sub === "cloud" ? next || "on" : sub;
    const configured = !!cloud?.configured;

    if (sub === "confirm") return { lines: [(await cloud.confirm(text.replace(/\D/g, ""))).message] };
    if (what === "off" || what === "stop") {
      core.turnOff(sid, { scope: scope === "cloud" ? "cloud" : null, why: `turned off with ${name}` });
      return { lines: [core.get(sid) ? "This session is no longer shared through Slash-RC Cloud. Phones paired at home still see it." : "Remote control is off for this session."] };
    }
    if (what === "status") {
      const s = core.get(sid), on = s && [s.scopes.lan && "at home", s.scopes.cloud && "through Slash-RC Cloud"].filter(Boolean).join(" and ");
      return {
        lines: [
          s ? `Remote control is on for this session, ${on}.` : `Remote control is off for this session. ${name} turns it on.`,
          `At home: ${appAtHome()} · ${count(paired("lan"))}`,
          ...(configured ? [`Slash-RC Cloud: ${(await relay()).text} ${cloud.status().app} · ${count(paired("cloud"))}`] : []),
        ],
      };
    }
    if (what !== "on" && what !== "pair") return { lines: [`There is no "${text.slice(0, 40)}". You can type ${name}, ${name} off, ${name} pair or ${name} status, and the same with cloud: ${name} cloud, ${name} cloud off, ${name} cloud pair.`] };
    if (scope === "cloud" && !configured) return { lines: ["Slash-RC Cloud isn't set up on this computer, and there is no public service yet. docs/cloud/self-hosting.md in the slash-rc repository says how to use a relay of your own.", `At home and over your own VPN, ${name} works without it.`] };

    if (what === "pair") {
      const p = await code(hello, scope);
      return core.get(sid)?.scopes[scope] ? p : { ...p, lines: [...p.lines, `This session isn't shared yet: ${name}${scope === "cloud" ? " cloud" : ""} does that.`] };
    }
    const had = core.get(sid)?.scopes[scope];
    conn.on(scope);
    const first = `Remote control is ${had ? "already " : ""}on for this session${scope === "cloud" ? ", through Slash-RC Cloud" : ""}. ${name} ${scope === "cloud" ? "cloud off" : "off"} turns it off.`;
    if (scope === "cloud") {
      const st = await relay();
      if (st.state !== "on") return { lines: [first, `It isn't connected to the relay, so a phone can't reach it yet: ${st.text}`, ...(paired(scope) ? [] : [`No phone is paired. Once that is solved, ${name} cloud pair shows a code for one.`])] };
    }
    if (paired(scope)) return { lines: [first, `Open ${scope === "cloud" ? cloud.status().app : appAtHome()} on your phone.`] };
    const p = await code(hello, scope);
    return { ...p, lines: [first, ...p.lines] };
  };
}
