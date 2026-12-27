// /slash-rc in every tool but Claude Code (which has bin/slash-rc.mjs and lib/hook.mjs): the adapter passes on what a person
// typed after it, and shows them what comes back. It is for their eyes: nothing of it has to go to a model.
import { CHATS, chatWith, elsewheres, howToPair, setUpFirst, whoIsPaired } from "../chat/words.mjs";
import { preferredHost } from "../net.mjs";
import { commandName } from "../paths.mjs";

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const count = (n) => `${n} phone${n === 1 ? "" : "s"} paired`;

// Returns command(conn, hello, text) -> { lines, qr?, page?, link?, expires? }. `qr` is a QR code in text, for a terminal; `page` a
// private page on this computer with the same code; `link` what is in the code, for a tool that draws codes itself.
export function createCommand({ core, config, devices, cloud, chats, pair, confirm }) {
  const paired = (scope) => devices[scope]?.all.length || 0;
  const appAtHome = () => `http://${preferredHost().address}:${config.port}/`;

  async function code(hello, scope) {
    const name = hello.harness.command;
    const p = await pair(hello.sid, scope, name);
    if (CHATS[scope]) return { lines: howToPair(CHATS[scope], p, `Type that number here: ${name} confirm <number>`) };
    return {
      qr: p.terminalQr, page: p.page, link: p.link, expires: p.expires,
      lines: [
        `Scan this with your phone's camera${scope === "cloud" ? "" : ", on the same Wi-Fi"}. It works once, until ${clock(p.expires)}.`,
        "On an iPhone: then Share → Add to Home Screen, and open slash-rc from there.",
        ...(scope === "cloud" ? [`Your phone then shows a 6-digit number. Type it here: ${name} confirm <number>`, `Or in another terminal: ${commandName()} confirm <number>`] : []),
        `If it doesn't scan, the same code is on this page: ${p.page}`,
      ],
    };
  }

  // A new connection gets a moment to come up, so that what is said about it is true.
  async function settled(status) {
    for (const end = Date.now() + 4000; status().state === "connecting" && Date.now() < end;) await new Promise((r) => { setTimeout(r, 100); });
    return status();
  }

  // Each place a session can be shared in: what it is called after "shared", how to reach it, and whether it works right now.
  const place = (scope) => {
    if (scope === "lan") return { on: "at home", ready: true, look: `Open ${appAtHome()} on your phone.` };
    if (scope === "cloud") return { on: "through Slash-RC Cloud", ready: !!cloud?.configured, status: () => cloud.status(), away: "It isn't connected to the relay, so a phone can't reach it yet", look: `Open ${cloud?.status().app} on your phone.` };
    return { on: `in ${CHATS[scope]}`, ready: !!chats?.open[scope], status: () => chats.open[scope].status(), away: `It isn't connected to ${CHATS[scope]} yet`, look: `Look for it in ${CHATS[scope]}, in ${chatWith(chats?.open[scope]?.status() || {})}.` };
  };

  return async function command(conn, hello, text) {
    const { sid, harness: { command: name } } = hello;
    const [sub = "on", next = ""] = text.toLowerCase().split(/\s+/).filter(Boolean);
    const elsewhere = sub === "cloud" || Object.hasOwn(CHATS, sub);
    const scope = elsewhere ? sub : "lan", what = elsewhere ? next || "on" : sub, spoken = elsewhere ? `${name} ${sub}` : name;
    const here = place(scope);

    if (sub === "confirm") return { lines: [(await confirm(text.trim().slice(sub.length))).message] };
    if (what === "off" || what === "stop") {
      core.turnOff(sid, { scope: elsewhere ? scope : null, why: `turned off with ${name}` });
      const s = core.get(sid), still = s && Object.keys(s.scopes).filter((k) => s.scopes[k]).map((k) => place(k).on);
      return { lines: [still ? `This session is no longer shared ${here.on}. It still is ${still.join(" and ")}.` : "Remote control is off for this session."] };
    }
    if (what === "status") {
      const s = core.get(sid), on = s && Object.keys(s.scopes).filter((k) => s.scopes[k]).map((k) => place(k).on);
      const chat = Object.keys(CHATS).filter((id) => chats?.open[id]);
      return {
        lines: [
          s ? `Remote control is on for this session, ${on.join(" and ")}.` : `Remote control is off for this session. ${name} turns it on.`,
          `At home: ${appAtHome()} · ${count(paired("lan"))}`,
          ...(cloud?.configured ? [`Slash-RC Cloud: ${(await settled(() => cloud.status())).text} ${cloud.status().app} · ${count(paired("cloud"))}`] : []),
          ...(await Promise.all(chat.map(async (id) => `${CHATS[id]}: ${(await settled(() => chats.open[id].status())).text} ${whoIsPaired(devices[id].all)}`))),
        ],
      };
    }
    if (what !== "on" && what !== "pair") return { lines: [`There is no "${text.slice(0, 40)}". You can type ${name}, ${name} off, ${name} pair or ${name} status, and the same after ${elsewheres()}, as in ${name} cloud off.`] };
    if (!here.ready && CHATS[scope]) return { lines: setUpFirst(scope, commandName()) };
    if (!here.ready) return { lines: ["Slash-RC Cloud has no relay on this computer: an address in the \"cloud\" section of config.json is empty, missing or mistyped. Without that section it uses the public one.", `At home and over your own VPN, ${name} works without it.`] };

    if (what === "pair") {
      const p = await code(hello, scope);
      return core.get(sid)?.scopes[scope] ? p : { ...p, lines: [...p.lines, `This session isn't shared yet: ${spoken} does that.`] };
    }
    const had = core.get(sid)?.scopes[scope];
    conn.on(scope);
    const first = `Remote control is ${had ? "already " : ""}on for this session${elsewhere ? `, ${here.on}` : ""}. ${spoken} off turns it off.`;
    if (here.status && (paired(scope) || scope === "cloud")) {
      const st = await settled(here.status);
      if (st.state !== "on") return { lines: [first, `${here.away}: ${st.text}`, ...(paired(scope) ? [] : [`No phone is paired. Once that is solved, ${spoken} pair shows a code for one.`])] };
    }
    if (paired(scope)) return { lines: [first, here.look] };
    const p = await code(hello, scope);
    return { ...p, lines: [first, ...p.lines] };
  };
}
