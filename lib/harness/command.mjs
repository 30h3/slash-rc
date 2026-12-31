// /slash-rc in every tool but Claude Code (which has bin/slash-rc.mjs and lib/hook.mjs): the adapter passes on what a person
// typed after it, and shows them what comes back. It is for their eyes: nothing of it has to go to a model.
import { plainName } from "../auth.mjs";
import { CHATS, chatWith, elsewheres, howToPair, setUpFirst, whoIsPaired } from "../chat/words.mjs";
import { notSetUp } from "../cloud/public.mjs";
import { ONLY_YOURS, WAITS, howToSignIn, inAccount, watchedBy, whoseNow } from "../cloud/words.mjs";
import { preferredHost } from "../net.mjs";
import { commandName } from "../paths.mjs";
import { howFar, outOfReach, where, why } from "../where.mjs";
import { read } from "./typed.mjs";

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const count = (n) => `${n} phone${n === 1 ? "" : "s"} paired`;

// Who can come in where. Through Cloud that is also a phone that was let in by a tap at home.
export const pairedFor = (devices, scope) => [scope, ...(scope === "cloud" ? ["away"] : [])].flatMap((k) => devices[k]?.all || []);

// Returns command(conn, hello, typed) -> { lines, qr?, page?, link?, expires? }. `qr` is a QR code in text, for a terminal; `page` a
// private page on this computer with the same code; `link` what is in the code, for a tool that draws codes itself.
export function createCommand({ core, config, devices, cloud, chats, pair, begin, confirm }) {
  const paired = (scope) => pairedFor(devices, scope).length;
  const at = ({ workspace }) => where({ pairFrom: config.pairFrom, workspace });
  const appAtHome = () => `http://${preferredHost(config.pairFrom).address}:${config.port}/`;
  const elsewhereToo = () => ({ cloud: !!cloud?.configured, chats: Object.keys(CHATS).filter((id) => chats?.open[id]) });

  // wanted: whether there is to be one even if a phone is paired.
  async function code(hello, scope, wanted = true) {
    const name = hello.harness.command;
    const p = await (scope === "cloud" ? begin(hello.sid, { command: name, code: wanted }) : pair(hello.sid, scope, name, hello));
    if (CHATS[scope]) return { lines: howToPair(CHATS[scope], p, `Type that number here: ${name} confirm <number>`) };
    if (!p.page) return null;
    return {
      qr: p.terminalQr, page: p.page, link: p.link, expires: p.expires,
      lines: p.signIn ? [
        `Scan this with your phone's camera, and sign in there. It works once, until ${clock(p.expires)}.`,
        ...howToSignIn(p.signIn, name, [`Or in another terminal: ${commandName()} confirm <number>`]),
        `If it doesn't scan, the same code is on this page: ${p.page}`,
      ] : [
        `Scan this with your phone's camera${scope === "cloud" ? "" : ", on the same Wi-Fi"}. It works once, until ${clock(p.expires)}.`,
        "On an iPhone: then Share → Add to Home Screen, and open slash-rc from there.",
        ...(scope === "cloud" ? [`Your phone then shows a 6-digit number. Type it here: ${name} confirm <number>`, `Or in another terminal: ${commandName()} confirm <number>`, ONLY_YOURS] : []),
        `If it doesn't scan, the same code is on this page: ${p.page}`,
        ...(scope === "cloud" ? (p.account ? [whoseNow(p.account, name)] : []) : [howFar(at(hello), name, { ...elsewhereToo(), afar: hello.afar })]),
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
    if (scope === "cloud") return { on: "through slash-rc Cloud", ready: !!cloud?.configured, status: () => cloud.status(), away: "It isn't connected to the relay, so a phone can't reach it yet", look: `Open ${cloud?.status().app} on your phone.` };
    return { on: `in ${CHATS[scope]}`, ready: !!chats?.open[scope], status: () => chats.open[scope].status(), away: `It isn't connected to ${CHATS[scope]} yet`, look: `Look for it in ${CHATS[scope]}, in ${chatWith(chats?.open[scope]?.status() || {})}.` };
  };

  return async function command(conn, hello, typed) {
    const { sid, harness: { command: name } } = hello;
    const { text, elsewhere, scope, what } = read(typed);
    const spoken = elsewhere ? `${name} ${scope}` : name;
    const here = place(scope);

    if (!elsewhere && what === "confirm") return { lines: [(await confirm(text.slice(what.length), { sid, command: name })).message] };
    if (what === "off") {
      const off = core.turnOff(sid, { scope: elsewhere ? scope : null, why: `turned off with ${name}` });
      const s = core.get(sid), still = s && Object.keys(s.scopes).filter((k) => s.scopes[k]).map((k) => place(k).on);
      return {
        lines: [
          still ? `This session is no longer shared ${here.on}. It still is ${still.join(" and ")}.` : "Remote control is off for this session.",
          ...(off === "unwritten" ? ["That couldn't be written down, though. Is the disk full? It would be on again after a restart of slash-rc. Type the same again once there is room."] : []),
        ],
      };
    }
    if (what === "status") {
      const s = core.get(sid), on = s && [...Object.keys(s.scopes).filter((k) => s.scopes[k]).map((k) => place(k).on), ...(!s.scopes.cloud && cloud?.reach(s) ? ["away from home"] : [])];
      const chat = Object.keys(CHATS).filter((id) => chats?.open[id]);
      return {
        lines: [
          s ? `Remote control is on for this session, ${on.join(" and ")}.${core.openers(s).map(({ place: k, name: phone }) => ` It was opened ${place(k).on} from ${plainName(phone)}.`).join("")}` : `Remote control is off for this session.${at(hello).reach === "none" && !paired("lan") ? "" : ` ${name} turns it on.`}`,
          ...(s && core.guests.who(sid).length ? [watchedBy(core.guests.who(sid))] : []),
          at(hello).reach === "none" ? why(at(hello).what) : `At home: ${appAtHome()} · ${count(paired("lan"))}`,
          ...(cloud?.configured ? [`slash-rc Cloud: ${(await settled(() => cloud.status())).text} ${cloud.status().app} · ${count(paired("cloud"))}`] : []),
          ...(core.numbers.good.length ? [WAITS(name)] : []),
          ...(cloud?.status().account ? [inAccount(cloud.status().account)] : []),
          ...(await Promise.all(chat.map(async (id) => `${CHATS[id]}: ${(await settled(() => chats.open[id].status())).text} ${whoIsPaired(devices[id].all)}`))),
        ],
      };
    }
    if (elsewhere && scope === "cloud" && what === "leave") return { lines: [here.ready ? (await cloud.leave()).message : notSetUp()] };
    if (what !== "on" && what !== "pair") return { lines: [`There is no "${text.slice(0, 40)}". You can type ${name}, ${name} off, ${name} pair or ${name} status, and the same after ${elsewheres()}, as in ${name} cloud off.`] };
    if (!here.ready && CHATS[scope]) return { lines: setUpFirst(scope, commandName()) };
    if (!here.ready) return { lines: [notSetUp(), ...(at(hello).reach === "none" ? outOfReach(at(hello).what, name, { ...elsewhereToo(), said: true }) : [`At home and over your own VPN, ${name} works without it.`])] };

    // Nobody could use a code for the home network here, and only that would let a phone in there.
    const { reach, what: site } = scope === "lan" ? at(hello) : {};
    if (reach === "none" && (what === "pair" || !paired("lan"))) {
      return { lines: [what === "pair" || core.get(sid) ? "There is no code for this." : "This session isn't shared.", ...outOfReach(site, name, elsewhereToo())] };
    }

    // Somebody has to sign in first. If they asked for it, the session is shared through Cloud from then on.
    const had = core.get(sid)?.scopes[scope];
    let made = null; // the code for a phone, if there is one by now
    if (scope === "cloud" && cloud.signedOut) {
      if (what === "on") conn.on(scope);
      try { made = await code(hello, scope, what === "pair" || !paired(scope)); } catch (e) {
        if (!e.status) throw e;
        return { lines: [e.message] };
      }
      if (made && cloud.signedOut) return { ...made, lines: [...(what === "on" ? [`Remote control is ${had ? "already " : ""}on for this session, ${here.on}, once you have signed in. ${spoken} off turns it off.`] : []), ...made.lines] };
    }
    if (what === "pair") {
      const p = made || (await code(hello, scope));
      return core.get(sid)?.scopes[scope] ? p : { ...p, lines: [...p.lines, `This session isn't shared yet: ${spoken} does that.`] };
    }
    conn.on(scope);
    const first = `Remote control is ${had ? "already " : ""}on for this session${elsewhere ? `, ${here.on}` : ""}. ${spoken} off turns it off.`;
    const whose = scope === "cloud" && cloud.status().account ? [whoseNow(cloud.status().account, name)] : []; // where no code comes with it
    if (here.status && (paired(scope) || scope === "cloud")) {
      const st = await settled(here.status);
      if (st.state !== "on") return { lines: [first, `${here.away}: ${st.text}`, ...(paired(scope) ? [] : [`No phone is paired. Once that is solved, ${spoken} pair shows a code for one.`]), ...whose] };
    }
    if (paired(scope)) {
      const none = reach === "none", away = (scope === "lan" && cloud?.reach(core.get(sid), none)) || "", only = none && !!away && site !== "offline"; // through Cloud and nowhere else
      return { lines: [first, ...(none && !only ? [why(site)] : []), ...(only ? [] : [here.look]), ...(away ? [away] : []), ...whose] };
    }
    const p = made || (await code(hello, scope));
    return { ...p, lines: [first, ...p.lines] };
  };
}
