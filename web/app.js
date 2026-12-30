// slash-rc, the phone app: pair once, then follow and steer the sessions shared with /slash-rc.
//
// The computer decides everything. The app shows what it was sent, asks for what it is missing after a cursor (sync.js),
// and sends what you do, once. link.js is the only part that knows how the computer is reached: over the home network,
// or through a relay in the hosted app.
import { AskDock, inShort } from "./ask.js";
import { randomId } from "./encode.js";
import { Large } from "./large.js";
import { createLink, kind, LinkError } from "./link.js";
import * as notify from "./notify.js";
import { Album, along } from "./pictures.js";
import { gist } from "./plain.js";
import { Shown } from "./shown.js";
import { SessionView } from "./sync.js";
import { Thread } from "./thread.js";
import { $, announce, brief, confirmIt, el, inView, order, shortPath, time, toast } from "./ui.js";
import { STATES, VERDICT } from "./words.js";

const CLOUD = kind === "cloud";
document.documentElement.dataset.link = kind;

const app = {
  sessions: new Map(), // sid -> summary
  device: null,
  computer: "",
  version: "",
  pictures: null, // how many can go together, how big one and a piece of it can be; null if that computer takes none
  loaded: false, // the computer has said what is shared, at least once
  sid: null, // the session on screen
  view: null, // this phone's copy of it
  synced: false, // that copy is up to date on the connection that is open now
  round: 0, // counts the connections there have been
};
const views = new Map(); // copies of the sessions looked at lately, in memory only

const storage = (() => { try { localStorage.getItem("x"); return localStorage; } catch { return null; } })();
const session = (() => { try { sessionStorage.getItem("x"); return sessionStorage; } catch { return null; } })();

// id -> a message of this phone the computer hasn't confirmed, or may have let go of so that it can be sent again: { id, sid, epoch, text,
// pictures, state, ts, carried }. A page that is loaded again still has them, and asks the computer about those it sent and never heard of.
// pictures: [{ id, type }], if any go along. carried: how many of them the computer has, for as long as they are on their way; until then
// nothing else of the message has gone out.
const OUTBOX = "slash-rc.outbox";
const outbox = new Map();
try {
  for (const { carried, ...m } of JSON.parse(session?.getItem(OUTBOX)) || []) outbox.set(m.id, { ...m, state: carried !== undefined ? "notsent" : m.state === "sending" || m.state === "accepted" ? "unsure" : m.state });
} catch { /* not ours */ }
function keepOutbox() {
  try { outbox.size ? session?.setItem(OUTBOX, JSON.stringify([...outbox.values()])) : session?.removeItem(OUTBOX); } catch { /* full */ }
  album.shelve();
}

// sid -> the pictures that go along with what stands in its message box: [{ id, type, meant }]. One without a type is being made ready. meant: see
// openNow.
const chosen = new Map();
const picturesOf = (sid) => chosen.get(sid) || [];
const album = new Album({
  ask: async (method, sid, body) => {
    const r = await link.request(method, `/api/sessions/${sid}/picture`, body, { timeoutMs: 60e3 });
    link.heard(); // or a slow piece would look like a dead connection
    return r;
  },
  ready: () => link.live && app.synced,
  held: () => new Set([...chosen.values(), ...[...outbox.values()].map((m) => m.pictures || []), dock?.pictures || []].flat().map((p) => p.id)),
  most: CLOUD ? 1.5e6 : Infinity, // a relay lets 64 KiB a second through
});
const large = new Large(album), shown = new Shown({ album, large, asked: () => dock.open?.rec.id });
// What lies over a session is about that one: a picture, a question, the settings with "Stop sharing".
function uncover() {
  large.close();
  for (const id of ["confirm", "settings"]) $(id).close();
}
// Takes them to the computer. Through a relay in smaller pieces: on a slow line, what this phone says to prove that it is there has to wait for
// the piece before it.
const carry = (pictures, sid, epoch, told) => album.carry(pictures.map((p) => p.id), sid, epoch, Math.min(app.pictures?.piece ?? 40_000, CLOUD ? 40_000 : Infinity), told);
const link = createLink({ storage, onEvent, onStatus, watching: () => app.view?.mark || null });

// ---------------------------------------------------------------- the connection

const REST = { connecting: "Connecting…", live: "Connected", retry: "Reconnecting…", down: "Not connected", elsewhere: "In use elsewhere", unpaired: "Not paired", idle: "Not paired" };

function onStatus({ state, detail }) {
  $("conn").dataset.state = state;
  $("conn-label").textContent = REST[state] || state;
  if (state !== "live") app.synced = false;
  const banner = $("banner");
  banner.hidden = !(state === "down" || state === "elsewhere");
  $("banner-text").textContent = state === "elsewhere" ? "slash-rc is open in another tab or window of this browser." : `${detail || "Can't reach your computer."}${!CLOUD ? " Away from home it takes slash-rc Cloud or your own VPN." : /awake/.test(detail || "") ? "" : " It has to be awake and online."}`;
  $("banner-go").textContent = state === "elsewhere" ? "Use it here" : "Try now";
  if (state === "unpaired") onUnpaired(detail);
  // Through a relay, a computer that has forgotten this phone looks like one that is away. A new code from it may be the way
  // back, but an address alone doesn't replace a pairing: somebody has to say so.
  if (CLOUD && state === "retry" && spare) {
    offerAgain(spare);
    spare = null;
  }
  refresh();
}
$("banner-go").addEventListener("click", () => (link.status.state === "elsewhere" ? link.start() : link.retry()));
addEventListener("online", () => link.retry());
addEventListener("pageshow", (e) => e.persisted && link.retry());
document.addEventListener("visibilitychange", () => link.setVisible(document.visibilityState === "visible"));
// A key that is held down presses a button once, and not again and again: by then it may do something else.
document.addEventListener("keydown", (e) => { if (e.repeat && /^(Enter| )$/.test(e.key) && e.target.closest?.("button")) e.preventDefault(); });

function onEvent(e, d) {
  if (e === "hello") {
    if (!CLOUD && app.version && d.version !== app.version) toast("slash-rc was updated on your computer", "Tap to load the new version.", { onTap: () => location.reload() });
    Object.assign(app, { device: d.device, version: d.version, computer: d.computer || "", pictures: d.pictures || null, loaded: true, round: app.round + 1 });
    app.sessions = new Map(d.sessions.map((s) => [s.sid, heard(s)]));
    renderList();
    for (const sid of new Set([app.sid, ...views.keys(), ...[...outbox.values()].map((m) => m.sid)])) if (sid && !app.sessions.has(sid)) closed(sid);
    if (again) route(); // the old pairing works after all
    spare = null;
    toNext();
  } else if (e === "session") {
    app.sessions.set(d.sid, heard(d));
    renderList();
    toNext();
  } else if (e === "gone") {
    const { epoch } = app.sessions.get(d.sid) || {};
    if (!d.late) {
      app.sessions.delete(d.sid);
      renderList();
    }
    closed(d.sid, d, epoch);
  } else if (e === "sync" && d.sid === app.sid) sync(d);
  else if (e === "notice") notice(d);
  refresh();
}

// What the computer says of a session, and when the turn began that is running, by this phone's clock: from there it counts by itself. The news
// takes now longer and now shorter to get here, and the shortest was nearest to the truth.
function heard(s) {
  const at = s.turn == null ? null : Date.now() - s.turn, had = app.sessions.get(s.sid)?.began;
  return { ...s, began: at !== null && had && Math.abs(at - had) < 2000 ? Math.min(at, had) : at };
}

// This phone's own messages that the computer still has beside the conversation.
const mine = (v) => [...v?.recs.values() || []].filter((r) => r.kind === "msg" && r.by?.id === app.device?.id);
const OPEN = new Set(["sending", "accepted", "unsure"]); // messages only the computer that took them can tell about

function sync(d) {
  const before = d.reset && app.view.epoch && d.epoch !== app.view.epoch ? mine(app.view) : [];
  const change = app.view.apply(d);
  if (change.gap) return link.watch();
  app.synced = true;
  // The computer started again, and still has what was waiting. Or the session was closed meanwhile, and shared anew. Of what isn't there any more,
  // only the conversation can tell.
  const ids = (r) => (r.pictures || []).map((p) => p.id).join(), told = (r, m) => r.kind === "user" && r.via === "phone" && r.text.trim() === m.text.trim() && ids(r) === ids(m);
  const here = (m) => app.view.recs.has(m.id) || change.put.some((r) => told(r, m) && !(r.ts < m.ts));
  for (const m of before) if (!here(m)) outbox.set(m.id, { id: m.id, sid: app.sid, epoch: null, text: m.text, pictures: m.pictures, state: m.state === "failed" ? "failed" : "maybe", ts: m.ts });
  // One that it shows got there, also if its answer never comes. Gone from there again it is in the conversation, or somebody took it back.
  for (const [id, m] of underway) {
    const r = app.view.recs.get(id);
    if (r) m.there = r.state !== "failed";
    else if (d.del.includes(id)) {
      m.there = change.put.some((x) => told(x, m));
      underway.delete(id);
    }
  }
  // Once the computer shows a message of this phone, or has shown it and it went into the conversation, its word counts. One that waits here to
  // be sent again stays when the computer lets go of it, and until then: nobody else has its words by that time.
  for (const [id, m] of outbox) {
    const over = d.del.includes(id) && (OPEN.has(m.state) || change.put.some((r) => told(r, m)));
    if (over || (app.view.recs.has(id) && !ahead.has(id))) outbox.delete(id);
  }
  for (const m of [...outbox.values()]) {
    if (!d.reset || m.sid !== app.sid) continue;
    if (m.epoch !== d.epoch && OPEN.has(m.state) && m.carried === undefined) m.state = "maybe"; // that was in another run of it: the computer can't say any more
    else if (m.state === "accepted") outbox.delete(m.id);
    else m.anew = true; // see arrived
  }
  checkUnsure();
  show({ put: change.reset ? null : change.put, quiet: change.reset });
}

// The tool a session runs in: `app` is its name, `who` what it is called in a sentence.
const toolOf = (s) => ({ id: "claude", app: "Claude Code", who: "Claude", command: "/slash-rc", ...s?.harness });

// What the notices say. The words on a locked phone are fixed ones; these are for an open app.
const NOTICE = { permission: "wants permission", question: "has a question", plan: "has a plan ready", done: "is done", failed: "stopped on an error" };
function notice({ sid, what }) {
  if (document.visibilityState === "visible" && (sid === app.sid || !app.sid)) return; // it shows right there
  const s = app.sessions.get(sid);
  toast(`${toolOf(s).who} ${NOTICE[what] || "needs you"}`, s?.title || "", { onTap: () => go(`#/s/${sid}`) });
}

// ---------------------------------------------------------------- moving around

function go(hash) {
  if (location.hash !== hash) location.hash = hash;
  else route();
}

function view(id) {
  again = false;
  for (const v of document.querySelectorAll(".view")) v.hidden = v.id !== id;
  const session = id === "v-session";
  $("bar").classList.toggle("in", session);
  $("back").hidden = !session;
  $("mark").hidden = session;
  $("conn-to").hidden = session;
  if (!session) $("name").textContent = $("subtitle").textContent = "";
}

// The messages of this phone that a session's conversation never showed, now that it is closed, in the order in which they stand here. sure: whether
// the tool can't have one. The computer names those that it had (`gone` in docs/sync.md): what is in `left` surely isn't with the tool, what is in
// `maybe` may be. What else it had in this run of the session (`epoch`) has arrived, or somebody took it back. The others go by what this phone last
// knew: what the computer never had, or has forgotten since; all of them if this phone was away; and those that an older computer doesn't name,
// which only tells of what waited, and has no `maybe`.
const given = new Set(); // the ids of those that were given back: the computer can name them once more
function unshown(sid, { left, maybe, late }, epoch) {
  const v = sid === app.sid ? app.view : views.get(sid), named = new Map([...left || [], ...maybe || []].map((m) => [m.id, { ...m, sure: ["queued", "failed", undefined].includes(m.state) }]));
  const records = mine(v).sort((a, b) => a.o - b.o).map((r) => outbox.get(r.id) || { ...r, epoch: v.epoch, theirs: true });
  const all = (late ? [] : [...records, ...[...outbox.values()].filter((m) => m.sid === sid && !v?.recs.has(m.id))]).flatMap((m) => {
    const { state, theirs, carried } = m;
    if (named.has(m.id)) return named.get(m.id);
    if (maybe && m.epoch === epoch && (theirs || state === "accepted")) return [];
    return { ...m, ts: theirs && m.ts, sure: state === "failed" || state === "notsent" || carried !== undefined || (state === "sending" && ahead.has(m.id)) };
  });
  // What this phone doesn't know any more comes where it belongs by the computer's clock, and before all that the computer never had.
  for (const m of [...named.values()].reverse()) {
    if (all.some((x) => x.id === m.id)) continue;
    const i = all.findIndex((x) => !(x.ts < m.ts));
    all.splice(i < 0 ? all.length : i, 0, m);
  }
  return all.filter((m) => !given.has(m.id));
}

// A session isn't shared any more. What this phone had written there and the conversation never showed goes back into its message field, should it
// be shared again. word: what the computer says of it, if this phone was there to hear it. If that is `late`, the phone knows already that the
// session is closed, and this is only about what became of its messages.
function closed(sid, word = {}, epoch = null) {
  const lost = unshown(sid, word, epoch);
  if (!word.late) {
    if (sid === app.sid) {
      toast("Session closed", `${(word.why || "this session isn't shared any more").replace(/^(?!slash-rc)./, (c) => c.toUpperCase())}.`);
      go("#/");
      route(); // now, and not once the page has noticed: the next word that it's closed may be right behind this one
    }
    for (const [id, m] of outbox) if (m.sid === sid) outbox.delete(id);
    keepOutbox();
    views.delete(sid);
  }
  if (!lost.length) return;
  for (const m of lost) given.add(m.id);
  const words = lost.map((m) => m.text).filter(Boolean).join("\n\n"), sure = lost.every((m) => m.sure);
  const all = giveBack(sid, words, "", lost.flatMap((m) => m.pictures || []));
  toast(`${lost.length > 1 ? `${lost.length} messages` : "Your message"} ${sure ? (lost.length > 1 ? "weren't" : "wasn't") : "may not have been"} delivered`, [words && `“${words.length > 120 ? `${words.slice(0, 120)}…` : words}”`, !all && "Choose the pictures again."].filter(Boolean).join(" "), { error: true });
}

const clean = () => history.replaceState(null, "", "/#/"); // takes a used code out of the address and the history

const USED = "slash-rc.code"; // the id (not the key) of the code this app paired with
const SEEN = "slash-rc.codes"; // the ids of the last few codes it was opened with, and when it first was
const CODE_MS = 10 * 60e3; // how long a code lives
let spare = null; // a new code, kept while this app finds out whether its old pairing still works
let again = false; // asking whether to use it
let whyUnpaired = "";

// A Home Screen icon opens at the address it was made from, code and all, every time. A code is spent once this app has paired
// with it, or has known it for longer than codes live.
function spent({ id }) {
  if (id === storage?.getItem(USED)) return true;
  let seen = {};
  try { seen = JSON.parse(storage?.getItem(SEEN)) || {}; } catch { /* none, or not ours */ }
  seen[id] ??= Date.now();
  try { storage?.setItem(SEEN, JSON.stringify(Object.fromEntries(Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 5)))); } catch { /* private mode */ }
  return Date.now() - seen[id] > CODE_MS;
}

// A notification was tapped. It says only that something waits, so this looks for what has waited longest, for as long as it may take to
// hear from the computer. What is on the screen stays there if it waits itself, and so does a person who goes somewhere else meanwhile.
const LOOK_MS = 10e3;
let lookUntil = 0;
function toNext() {
  if (Date.now() > lookUntil || !link.live || !app.loaded) return;
  const waiting = inOrder().filter((s) => stateOf(s) === "waiting");
  if (!waiting.length) return;
  lookUntil = 0;
  if (!waiting.some((s) => s.sid === app.sid)) go(`#/s/${waiting[0].sid}`);
}

function route() {
  if (location.hash === "#/next") {
    clean();
    lookUntil = Date.now() + LOOK_MS;
    toNext();
  }
  const code = link.readCode(location.hash);
  if (code && link.paired && spent(code)) clean();
  else if (code) return offer(code);
  if (!link.paired) return showUnpaired(whyUnpaired);
  const sid = /^#\/s\/([A-Za-z0-9_-]{1,80})$/.exec(location.hash)?.[1] || null;
  if (sid !== app.sid) open(sid);
  view(sid ? "v-session" : "v-list");
  if (sid) { show({}); thread.toEnd(); }
  refresh();
}
addEventListener("hashchange", () => { lookUntil = 0; route(); });
$("back").addEventListener("click", () => go("#/"));

// ---------------------------------------------------------------- pairing

const inSafari = () => notify.iPhone() && navigator.standalone !== true; // an iPhone or iPad's browser, not the app on its Home Screen

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone web"; // the app for iPhone and iPad says "iPhone app": one phone can be paired as both
  if (/iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "iPad web";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  return /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows PC" : /Linux/.test(ua) ? "Linux PC" : "Phone";
}

// A code works once, so it is used only by the app on the Home Screen, which is what it was scanned for, or after a tap.
// In Safari on an iPhone it waits in the address: the Home Screen icon keeps that address, and has storage of its own.
function offer(code) {
  if (link.paired && link.knows?.(code) === false) return offerSwitch(code);
  if (link.paired && !inSafari()) {
    if (link.live) toast("Already paired", "This browser is already paired with that computer.");
    else spare = code; // if the computer turns this browser away, the new code is what to use
    clean();
    if (spare && CLOUD) link.retry();
    return route();
  }
  if (navigator.standalone === true) return pair(code);
  const where = inSafari() ? "home" : "offer";
  view(`v-${where}`);
  $(`${where}-here`).textContent = where === "offer" ? "Pair this browser" : link.paired ? "Continue in Safari" : "Use it in Safari instead";
  $(`${where}-here`).onclick = () => {
    if (link.paired) { clean(); return route(); }
    pair(code);
  };
  // The address holds the key, so it doesn't stay there past the code's own life.
  clearTimeout(offer.timer);
  offer.timer = setTimeout(() => {
    if (!link.readCode(location.hash)) return;
    clean();
    if (!link.paired) showUnpaired("That pairing code has expired. Codes last 10 minutes: get a new one on your computer.");
  }, CODE_MS);
}
for (const b of document.querySelectorAll("[data-copy-code]")) {
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      b.textContent = "Copied";
    } catch {
      toast("Couldn't copy it", "Copy the address from the address bar instead.", { error: true });
    }
    setTimeout(() => { b.textContent = "Copy pairing link"; }, 3000);
  });
}

// The code is from the computer this browser is paired with, which doesn't answer. The old pairing stays until the new one works.
function offerAgain(code) {
  view("v-switch");
  again = true;
  $("switch-h").textContent = "Pair with this computer again?";
  $("switch-text").textContent = `${link.computer || "Your computer"} isn't answering this phone. If you unpaired it there, and have just made a new code, pair it again.`;
  $("switch-keep").textContent = "Not now";
  $("switch-go").textContent = "Pair again";
  $("switch-keep").onclick = route;
  $("switch-go").onclick = () => {
    link.stop();
    pair(code);
  };
}

function offerSwitch(code) {
  view("v-switch");
  const now = link.computer || "another computer";
  $("switch-h").textContent = "Switch to another computer?";
  $("switch-text").textContent = `This browser is paired with ${now}. It can be paired with one computer at a time, so pairing it with the new one ends that. To keep both, use another browser for one of them.`;
  $("switch-keep").textContent = "Keep the current one";
  $("switch-go").textContent = "Unpair it and pair the new one";
  $("switch-keep").onclick = () => { clean(); route(); };
  $("switch-go").onclick = async () => {
    await notify.turnOff(link);
    await link.unpair().catch(() => {});
    pair(code);
  };
}

async function pair(code) {
  clean();
  view("v-pair");
  for (const id of ["pair-error", "pair-retry", "pair-number"]) $(id).hidden = true;
  $("pair-h").textContent = "Pairing…";
  $("pair-status").textContent = "Talking to your computer.";
  $("pair-status").hidden = false;
  try {
    await link.pair(code, {
      name: deviceName(),
      onNumber(digits) {
        $("pair-h").textContent = digits ? "Let this phone in" : "Pairing…";
        $("pair-status").hidden = !!digits;
        $("pair-number").hidden = !digits;
        if (!digits) return void ($("pair-status").textContent = "The connection was lost. Trying again: you'll get a new number.");
        $("pair-digits").textContent = `${digits.slice(0, 3)} ${digits.slice(3)}`;
        for (const n of document.querySelectorAll("[data-digits]")) n.textContent = digits;
        announce(`Type this number on your computer: ${[...digits].join(" ")}`);
      },
    });
    try { storage?.setItem(USED, code.id); } catch { /* private mode */ }
    whyUnpaired = "";
    link.start();
    announce("Paired.");
    route();
  } catch (e) {
    const why = e instanceof LinkError ? e.message : "Something went wrong. Get a new code on your computer and try again.";
    // A spent or expired code can't be tried again. After a dropped connection, with a clock that was off, or with a full disk there, it can.
    if (link.paired) {
      toast("Couldn't pair again", why, { error: true });
      link.start();
      return route();
    }
    if (!["offline", "clock", "network", "restart", "busy", "room"].includes(e.code)) return showUnpaired(why);
    $("pair-h").textContent = "Couldn't pair this phone";
    $("pair-status").hidden = $("pair-number").hidden = true;
    $("pair-error").textContent = why;
    $("pair-error").hidden = $("pair-retry").hidden = false;
    $("pair-retry").onclick = () => pair(code);
  }
}

function showUnpaired(why) {
  view("v-unpaired");
  $("unpaired-why").hidden = !why;
  if (why) $("unpaired-why").textContent = why;
}

const WHY = {
  unpaired: "This phone was unpaired, or its pairing was lost.",
  revoked: "This phone was unpaired on the computer.",
  "unpaired on the phone": "This phone is unpaired.",
};
function onUnpaired(why) {
  Object.assign(app, { sessions: new Map(), device: null, loaded: false, sid: null, view: null });
  views.clear();
  outbox.clear();
  chosen.clear();
  album.clear();
  for (const k of Object.keys(session || {})) if ([DRAFT, FOR, ALONG].some((x) => k.startsWith(x)) || k === OUTBOX) session.removeItem(k);
  input.value = "";
  dock?.clear();
  thread?.clear();
  uncover();
  notify.dropSubscription();
  updateBadge();
  whyUnpaired = WHY[why] || why;
  const code = spare;
  spare = null;
  if (code) offer(code);
  else if (!link.readCode(location.hash)) showUnpaired(whyUnpaired);
}

// The way in when a Home Screen app opened without its code: the pairing link pasted in.
$("pair-paste").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = link.readCode($("pair-link").value);
  $("pair-paste-error").hidden = !!code;
  if (!code) return $("pair-link").focus();
  $("pair-link").value = "";
  pair(code);
});

// ---------------------------------------------------------------- the list

const reachable = (s) => s.online || s.inbox === false || s.state === "waiting" || s.state === "computer"; // without an inbox there is no telling
const stateOf = (s) => (reachable(s) ? s.state : "offline");
const DOT = { waiting: "call", computer: "call", working: "busy", idle: "well" };

// What needs somebody comes first, and there what has waited longest. The rest follows, the latest first.
const inOrder = () => [...app.sessions.values()].sort((a, b) => (b.state === "waiting") - (a.state === "waiting") || (a.state === "waiting" && (a.waits?.since || 0) - (b.waits?.since || 0)) || (b.lastActivity || 0) - (a.lastActivity || 0));

const rows = new Map(); // sid -> its row in the list, which stays the same one: a tap on it, or the focus, mustn't get lost when something changes
function row(s) {
  const st = stateOf(s), { sid, title, waits } = s, { app: name } = toolOf(s), where = shortPath(s.cwd, 30), says = JSON.stringify([st, title, name, where, waits]);
  if (!rows.has(sid)) rows.set(sid, { li: el("li", {}, el("a", { href: `#/s/${sid}` })) });
  const r = rows.get(sid), a = r.li.firstChild;
  if (r.says === says) return r.li;
  r.says = says;
  a.dataset.state = st;
  a.replaceChildren(...[el("span", { class: "one" }, el("span", { class: "name" }, title), el("span", { class: "path", title: s.cwd || "" }, `${name} · `, el("span", {}, where))),
    el("span", { class: "state", data: { state: st } }, el("span", { class: `dot ${DOT[st] || "ring"}`, "aria-hidden": "true" }), STATES[st] || st),
    waits && inShort(waits, 60), waits?.count > 1 && el("span", { class: "path" }, `and ${waits.count - 1} more`)].filter(Boolean));
  return r.li;
}

function renderList() {
  const all = inOrder(), at = document.activeElement;
  $("list-empty").hidden = !app.loaded || all.length > 0;
  $("list-loading").hidden = app.loaded;
  for (const sid of rows.keys()) if (!app.sessions.has(sid)) rows.delete(sid);
  order($("sessions"), all.map(row));
  if (at?.isConnected && at !== document.activeElement) at.focus(); // it was moved
  updateBadge();
}

function updateBadge() {
  const n = [...app.sessions.values()].filter((s) => s.state === "waiting").length;
  document.title = n ? `(${n}) slash-rc` : "slash-rc";
  try { n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.(); } catch { /* not supported */ }
}

// ---------------------------------------------------------------- one session

const figures = (...pictures) => shown.pictures(app.sid, ...pictures);
const thread = new Thread($("thread"), { jump: $("jump"), act, figures, all: (n, rec) => shown.all(app.sid, n, rec) });
const dock = new AskDock($("pending"), {
  // The pictures first: until they are there, nothing has been answered. An answer counts on the connection it was given on, so if that is
  // lost meanwhile, or this phone has slept, it doesn't go.
  async answer(rec, { pictures = [], ...body }, told) {
    const { sid, view: { epoch } } = app, given = Date.now();
    if (pictures.length) {
      await carry(pictures, sid, epoch, (n) => link.steady(given) && told(n))
        .catch((e) => { throw e.unsure || e.code === "unwanted" ? new LinkError("Not sent: the pictures didn't reach your computer. Try again.") : e; });
    }
    return decisive("POST", `/api/pending/${rec.id}`, { sid, epoch, ...body });
  },
  stop,
  figures,
  again(text, pictures, id, lost) {
    giveBack(app.sid, text, id, pictures);
    if (lost) toast("Your answer wasn't sent", "The question had been answered already. What you wrote is in the message box.", { error: true });
    box();
  },
  onBox: () => box(),
  onSize: () => document.documentElement.style.setProperty("--dock-h", `${$("dock").offsetHeight}px`),
});

function open(sid) {
  keepDraft();
  if (app.sessions.has(app.sid)) views.set(app.sid, app.view);
  dock.clear(true);
  thread.clear();
  uncover();
  Object.assign(app, { sid, view: sid ? views.get(sid) || new SessionView(sid) : null, synced: false });
  while (views.size > 4) views.delete(views.keys().next().value);
  words = input.value = sid ? draftOf(sid) : "";
  meant = keptFor(sid);
  link.watch();
  if (sid) requestAnimationFrame(autosize);
}

// For what mustn't count once this phone has said that it didn't arrive: without an answer it starts a new connection, and the
// computer takes nothing any more that was sent on the old one.
async function decisive(...request) {
  try {
    return await link.request(...request);
  } catch (e) {
    if (e.unsure || e.code === "late") link.retry();
    throw e;
  }
}

const isTalk = (r) => r.kind !== "ask";
function records() {
  const mine = [...outbox.values()].filter((m) => m.sid === app.sid && !app.view.recs.has(m.id)).map((m) => ({ kind: "msg", ...m }));
  return [...app.view.recs.values()].filter(isTalk).sort((a, b) => a.o - b.o).concat(mine);
}

function show({ put = null, quiet = true }) {
  keepOutbox();
  if (!app.view || $("v-session").hidden) return;
  $("thread-loading").hidden = !!app.view.epoch;
  $("thread").hidden = !app.view.epoch;
  const all = records(), { kind, interrupted, helpers } = all.filter((r) => r.kind !== "msg" && r.kind !== "note").at(-1) || {};
  app.stopped = kind === "turn" && !!interrupted; // or a Deny, which ends the turn as well: it waits to be told what to do
  app.resting = kind === "turn" && !!helpers; // the turn is over, and only its subagents go on (see inTurn)
  thread.show(all, { put: put && [...put, ...outbox.values()], older: app.view.older, quiet });
}

// Whether a turn runs, and not only subagents that go on after one.
const inTurn = (s) => !app.resting || typeof s?.began === "number";

// Everything that depends on whether this phone is connected and up to date.
function refresh() {
  const computer = app.computer || link.computer;
  $("conn-to").textContent = link.live && computer ? ` to ${computer}` : "";
  if (!app.sid || !app.view || $("v-session").hidden) return;
  const s = app.sessions.get(app.sid), tool = toolOf(s);
  if (s) {
    thread.names(tool);
    const st = stateOf(s), now = STATES[st] || st, more = [tool.app, innerWidth >= 600 && shortPath(s.cwd, 40)].filter(Boolean).map((x) => ` · ${x}`);
    $("name").textContent = s.title;
    if ($("subtitle").textContent !== now + more.join("")) $("subtitle").replaceChildren(el("span", { class: "now", data: { state: st } }, now), el("span", { class: "more" }, more.map((x) => el("span", {}, x))));
  }
  album.fill();
  dock.update([...app.view.recs.values()].filter((r) => r.kind === "ask").sort((a, b) => a.o - b.o), { ready: link.live && app.synced, round: app.round, turn: inTurn(s) || s?.turn === undefined, tool, me: app.device?.id, project: brief(s?.title || "this session"), computer: computer || "your computer", status: link.live ? "This phone is catching up." : "This phone isn't connected." });
  const works = s?.state === "working", { helpers = 0, began = null } = s || {};
  thread.at(works && link.live && app.synced && !dock.open ? { turn: inTurn(s), began, helpers } : null, works);
  box();
}

// The message box, and what it is for: a message, or while a request is open an answer to that. typed: somebody is writing in it right now.
let stopping = false; // it was told to stop, and hasn't answered yet
// Ids of messages that go as soon as the computer has denied their request (see instead), or let go of them so that they can go again (see act).
// What is written next would overtake them.
const ahead = new Set();
// Right after words went out the box is empty, and the button under the finger stops what they began. So it takes no taps for a moment after it
// has changed what it does, and none that began before that. Only whoever writes something and sends it at once needn't wait: that change is
// their own.
const TURN_MS = 700, when = (e) => Math.min(e.timeStamp, performance.now());
let turned = -TURN_MS, down = 0, up = -TURN_MS; // when that was, and when a finger last went down and up
document.addEventListener("pointerdown", (e) => { down = when(e); }, true);
document.addEventListener("pointerup", (e) => { up = when(e); }, true);
$("send").addEventListener("click", (e) => {
  if ((when(e) - up < 500 ? down : when(e)) - turned < TURN_MS) return; // a key or a screen reader has no finger
  if ($("send").dataset.does === "stop") stop();
  else $("compose").requestSubmit();
});
function box(typed = false) {
  const s = app.sessions.get(app.sid);
  if (!s || !app.view) return;
  const { id, app: name, who } = toolOf(s), ready = link.live && app.synced, ask = dock.open?.box, text = input.value.trim();
  const pictures = picturesOf(app.sid), full = !!text || pictures.length > 0, why = noPictures(), many = roomLeft() < 0;
  const deaf = !!s.over || (s.inbox === false && ask?.to !== "answer"); // an answer doesn't go the way that messages go
  input.disabled = deaf;
  $("picture").hidden = !!why;
  $("picture").disabled = roomLeft() < 1;
  along($("along"), album, pictures, { open: (id) => large.pictures(app.sid, picturesOf(app.sid).filter((p) => p.type), id), out: (id) => takeOut(app.sid, id) });
  const hint = (!deaf && ask?.hint) || (s.state === "idle" && app.stopped ? `What should ${who} do instead?` : `Message ${who}`);
  // While a request is open the button only sends: what stops it is in the card. And Stop ends a turn, never the subagents that go on after it.
  const over = s.state === "idle" || !inTurn(s), send = $("send"), does = over || ask || (full && !deaf) ? "send" : "stop";
  if (typed && does === "send") turned = -TURN_MS;
  else if (send.dataset.does !== does) turned = performance.now();
  send.dataset.does = does;
  const waits = [...outbox.values()].some((m) => m.sid === app.sid && ahead.has(m.id));
  send.disabled = !ready || (does === "stop" ? stopping : !full || deaf || waits || (pictures.length > 0 && (!!why || many || pictures.some((p) => !p.type))) || (!!ask && !(ask.to && dock.open.told)));
  send.setAttribute("aria-label", does === "stop" ? `Stop ${who}` : { deny: "Deny and send", answer: "Send answer" }[ask?.to] || "Send");
  if (does === "stop" && stopping) send.setAttribute("aria-busy", "true");
  else send.removeAttribute("aria-busy");
  const note = $("note"), says = s.over ? "This session is closed: nothing can be sent to it." : deaf ? s.deaf || `This ${name} can't take messages from a phone${id === "claude" ? ": that needs version 2.1.224 or later" : ""}. You can follow it and answer its prompts.`
    : pictures.length && why ? why : pictures.length && many ? `${app.pictures.most} pictures at most can go together. Take some out, and send them after these.`
      : ask ? full && !dock.open.sending && ask.line : reachable(s) ? "" : "The session isn't reachable right now: its terminal may be closed or still starting. Messages you send wait until it is.";
  note.hidden = !ready || !says;
  if (note.textContent !== says) note.textContent = says;
  if (input.placeholder === hint) return;
  input.placeholder = $("input-label").textContent = hint;
  autosize(); // it can take two lines
}

const reason = (e) => (e instanceof LinkError ? e.message : "Something went wrong. Try again.");
const say = (what, e) => toast(what, reason(e), { error: true });
const post = (what, body = {}, sid = app.sid, epoch = app.view?.epoch) => link.request("POST", `/api/sessions/${sid}/${what}`, { epoch, ...body });

async function act(what, id) {
  const { sid, view: v } = app;
  if (what === "older") {
    try {
      v.prepend(await link.request("GET", `/api/sessions/${sid}/items`, { epoch: v.epoch, before: v.first }));
    } catch (e) {
      say("Couldn't load earlier messages", e);
    }
    return show({});
  }
  if (what === "output") {
    try {
      const r = await link.request("GET", `/api/sessions/${sid}/output`, { id });
      return r.output || "No output.";
    } catch (e) {
      say("Couldn't load the output", e);
      return null;
    }
  }
  // Taking a message back, or clearing one that didn't make it; "resend" sends it again as a new one. Returns whether that is done.
  const tapped = Date.now(), rec = v.recs.get(id), local = !rec && outbox.get(id), { text = "", pictures, state, ts } = rec || local || {};
  let goes = what === "resend" && !!(text || pictures);
  if (goes && !(link.live && app.synced)) { toast("Not connected", "Send it again once this phone is connected.", { error: true }); return show({}); }
  outbox.delete(id);
  if (underway.has(id)) underway.get(id).there = false; // what was written behind it was about something that nobody wants any more
  underway.delete(id);
  if (!local) {
    if (goes) { // the computer lets go of the old one first. Until that is certain its words are here as well: the page can end any time
      ahead.add(id);
      outbox.set(id, { id, sid, epoch: v.epoch, text, pictures, state, ts });
      keepOutbox();
      box();
    }
    const e = await decisive("POST", `/api/sessions/${sid}/unsend`, { epoch: v.epoch, id }).then(() => null, (x) => x);
    ahead.delete(id);
    // If the session itself is over, the event that says so puts the words back into the box. At home it can come after this answer, so they stay
    // here until then.
    const over = !!e?.data?.closed;
    if (!e?.unsure && !over) goes = outbox.delete(id);
    if (e) {
      if (e.code !== "gone") say("Couldn't do that", e);
      else if (what === "resend" && !over && app.sessions.has(sid)) toast("Not sent again", "Your computer doesn't have it waiting any more: it arrived, or another phone took care of it.");
      show({});
      box();
      return false;
    }
  }
  if (goes) deliver(outgoing(text, pictures, sid, v.epoch), tapped);
  else if (local?.carried !== undefined) giveBack(sid, text, "", pictures); // nothing of it had gone out but pictures
  show({});
  box();
  return true;
}

// ---------------------------------------------------------------- writing to the session

const input = $("input");
const DRAFT = "slash-rc.draft.", FOR = "slash-rc.for.", ALONG = "slash-rc.along.";
// What somebody begins to write now, or adds, is about this: the id of the request that is open, or "" if none is. It stays about that.
const openNow = () => (dock.open?.wanted ? dock.open.rec.id : "");
let meant = []; // the same for the words in the box: one, more if some came back to others there, or none if it is empty
let words = ""; // what stood there last
const draftOf = (sid) => session?.getItem(DRAFT + sid) || "", keptFor = (sid) => (draftOf(sid) ? (session.getItem(FOR + sid) || "").split(" ") : []);
function keep(sid, text, ids) {
  const pictures = picturesOf(sid).map((p) => `${p.id} ${p.meant}`).join();
  for (const [key, value] of [[DRAFT, text], [FOR, text && ids.join(" ")], [ALONG, pictures]]) value ? session?.setItem(key + sid, value) : session?.removeItem(key + sid);
  album.shelve();
}
function keepDraft() {
  words = input.value;
  if (app.sid) keep(app.sid, words, meant);
}
// What wasn't sent goes back where it can be changed, before what has been written since. id: the request that it was for. Returns whether that is
// all of it: a picture goes back only if this phone still has it.
function giveBack(sid, text, id = "", pictures = []) {
  const here = sid === app.sid, all = [text, here ? input.value : draftOf(sid)].filter(Boolean).join("\n\n"), ids = [...(text ? [id] : []), ...(here ? meant : keptFor(sid))];
  const have = pictures.filter((p) => album.get(p.id)?.whole).map((p) => ({ ...p, meant: id }));
  if (have.length) chosen.set(sid, [...have, ...picturesOf(sid)]);
  if (here) {
    input.value = all;
    meant = ids;
    keepDraft();
    autosize();
  } else keep(sid, all, ids);
  return have.length === pictures.length;
}

// Why no picture can go to this session at all, or "".
function neverPictures() {
  const s = app.sessions.get(app.sid);
  if (!app.pictures) return "slash-rc on your computer is too old to take pictures. Update it there first.";
  return s?.pictures === false ? `This ${toolOf(s).app} can't take pictures from a phone.` : "";
}
// Why none can go along with what is written now, or "".
function noPictures() {
  const never = neverPictures(), ask = dock.open?.box;
  if (never || ask?.pictures === false) return never || "This question takes no pictures.";
  return ask && !ask.to ? ask.line : ""; // a place for a secret, or one where words are no answer
}
// How many more can, with those in answers to the same request.
const roomLeft = () => (app.pictures?.most ?? 0) - picturesOf(app.sid).length - (dock.open?.pictures.length || 0);

// Adds pictures to what is written: chosen, pasted or dropped here. about: what was open when somebody went to do that (see openNow). If something
// else is by now, they are for later, and stand in the box also if none can go along with that: a line says why.
function add(files, about = openNow()) {
  const { sid } = app, why = about === (dock.open?.rec.id || "") ? noPictures() : neverPictures();
  if (!sid || !files.length) return;
  if (why) return toast("Couldn't add a picture", why, { error: true });
  const some = files.slice(0, Math.max(0, roomLeft())), { most, bytes } = app.pictures;
  if (some.length < files.length) toast(`No more than ${most} pictures`, "That is as many as go together. Send the others after them.", { error: true });
  if (!some.length) return;
  const here = some.map(() => ({ id: randomId(), type: "", meant: about }));
  chosen.set(sid, [...picturesOf(sid), ...here]);
  keepDraft();
  box(true);
  $("along").scrollLeft = 1e5; // to the new ones
  announce($("along").dataset.says);
  for (const [i, p] of here.entries()) {
    album.make(p.id, some[i], bytes).then((made) => {
      if (made) p.type = made.type;
      album.shelve();
    }, (e) => {
      if (!picturesOf(sid).includes(p)) return;
      takeOut(sid, p.id);
      say("Couldn't add a picture", e);
    }).then(() => box());
  }
}
function takeOut(sid, id) {
  const others = picturesOf(sid).filter((p) => p.id !== id);
  others.length ? chosen.set(sid, others) : chosen.delete(sid);
  if (sid === app.sid) {
    keepDraft();
    box();
  } else keep(sid, draftOf(sid), keptFor(sid));
}

const isPicture = (f) => /^image\//.test(f.type) || (!f.type && /\.(hei[cf]|jpe?g|png|webp|gif)$/i.test(f.name));
let chosenFor; // what was open when "+" was tapped: something else can come up behind the phone's own screen for pictures
$("picture").addEventListener("click", () => {
  chosenFor = openNow();
  $("file").click();
});
$("file").addEventListener("change", () => {
  add([...$("file").files], chosenFor);
  chosenFor = undefined;
  $("file").value = ""; // or the same one couldn't be chosen again
  if (matchMedia("(pointer: fine)").matches) input.focus();
});
// What was copied may be words with a picture of them, as from a spreadsheet: then the words are meant.
document.addEventListener("paste", (e) => {
  const files = [...e.clipboardData?.files || []].filter(isPicture);
  if (!files.length || e.clipboardData.types.includes("text/plain") || $("v-session").hidden || document.querySelector("dialog[open]")) return;
  e.preventDefault();
  add(files);
});
// A file that is dropped beside the box must not open in place of the app.
const dragged = (e) => e.dataTransfer?.types.includes("Files") && (e.preventDefault(), !$("v-session").hidden && !document.querySelector("dialog[open]"));
document.addEventListener("dragover", (e) => { if (dragged(e)) $("compose").toggleAttribute("data-over", !noPictures()); });
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("compose").removeAttribute("data-over"); });
document.addEventListener("drop", (e) => {
  $("compose").removeAttribute("data-over");
  if (!dragged(e)) return;
  const files = [...e.dataTransfer.files].filter(isPicture);
  if (files.length) add(files);
  else toast("Couldn't add a picture", "Only pictures can go along with a message.", { error: true });
});

function autosize() {
  input.style.height = "auto";
  const { lineHeight, paddingTop } = getComputedStyle(input), line = parseFloat(lineHeight), edge = parseFloat(paddingTop), all = input.scrollHeight;
  const tall = input.value ? all : Math.round((all - edge) / line) * line + 2 * edge; // Safari leaves out the edge below a hint of two lines
  input.style.height = `${Math.min(tall, document.body.clientHeight * 0.4, 200)}px`;
}
addEventListener("resize", () => { autosize(); refresh(); });

// A keyboard on the screen covers part of the page, and Safari moves the rest up until the field shows: the top of an open request would be
// out of sight. So the app makes itself as high as what is left of the screen, and goes where that is.
function fit() {
  if (visualViewport.scale > 1.01) return; // somebody looks closer at something: that stays where it is
  const { top, bottom } = inView(), { clientHeight, style } = document.documentElement, covered = clientHeight - (bottom - top) > 1;
  for (const [name, value] of [["--tall", `${bottom - top}px`], ["--down", `${top}px`], ["--safe-bottom", "0px"]]) style.setProperty(name, covered ? value : "");
}
for (const how of ["resize", "scroll"]) visualViewport.addEventListener(how, fit);
visualViewport.addEventListener("resize", () => { autosize(); thread.stay(); });
// Browsers that know "resizes-content" do that themselves. Safari 27.3 does too, but moves the page up as well, and leaves a gap.
const viewport = document.querySelector("meta[name=viewport]");
if (notify.iPhone()) viewport.content = viewport.content.replace(", interactive-widget=resizes-content", "");
input.addEventListener("input", () => {
  // Begun are words in an empty box, and those that somebody types over all that stood there, which begin with one letter. A phone that corrects
  // or dictates replaces all of it as well, but by more: "Teh" became "Use the ". It is still about the same then.
  const now = input.value, begun = !words || ([...now].length === 1 && ![words[0], words.at(-1)].some((c) => c.toLowerCase() === now.toLowerCase()));
  if (!now) meant = [];
  else if (begun) meant = [openNow()];
  autosize();
  keepDraft();
  box(true);
});
input.addEventListener("keydown", (e) => {
  // A hardware keyboard sends with Enter (Shift+Enter for a new line); a touch keyboard's Return makes a new line.
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer: fine)").matches) { e.preventDefault(); $("compose").requestSubmit(); }
});
$("compose").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value.trim(), pictures = picturesOf(app.sid), card = dock.open, to = card?.box.to;
  box();
  if (!app.sid || $("send").disabled || $("send").dataset.does !== "send") return;
  if (to === "deny" && VERDICT.test(text)) return toast("Nothing was sent", `A yes or no in words doesn't count here. Use the buttons, or write what ${who()} should do instead.`);
  const now = card?.rec.id || "", others = [...meant, ...pictures.map((p) => p.meant)].filter((id) => id !== now);
  if (others.length) return stillMeant(card, others.some(Boolean));
  emptied();
  if (to === "deny") instead(card, text, pictures);
  else if (card) card.say(text, pictures);
  else deliver(outgoing(text, pictures));
  box();
});
const who = () => toolOf(app.sessions.get(app.sid)).who;
function emptied() {
  chosen.delete(app.sid);
  input.value = "";
  meant = [];
  keepDraft();
  autosize();
}

// The words were begun for another request, or before one came up, or a picture beside them was added then, and by now sending them does something
// else. So that has to be said, and wanted. If it changes once more meanwhile, this comes again.
async function stillMeant(card, another) {
  const { sid } = app, now = card ? [el("b", {}, card.title), " ", inShort(gist(card.rec, toolOf(app.sessions.get(app.sid))), 60)] : [];
  const title = !card ? "That has been answered already" : `${another ? "Another" : "A"} ${card.rec.ask === "question" ? "question" : "request"} ${another ? "is open now" : "came up"}`;
  const yes = await confirmIt(title, [...now, card ? card.box.line : `Send this to ${who()} as a message?`], { deny: "Deny and send", answer: "Send answer" }[card?.box.to] || "Send", false);
  if (app.sid !== sid) return; // other words stand in the box now
  if (!yes) return input.focus();
  const id = card?.rec.id || "";
  if (input.value) meant = [id];
  for (const p of picturesOf(app.sid)) p.meant = id;
  keepDraft();
  $("compose").requestSubmit();
}

// What to do instead of what was asked for. The request is denied first, and the words go once the computer has confirmed that. Until then they
// stand in the conversation: something else may come back into the box, or be written there. If it was answered elsewhere, or nobody knows, they
// go back as well: they were meant for this request, and may not fit any more.
async function instead(card, text, pictures) {
  const m = outgoing(text, pictures), tapped = Date.now();
  const stays = () => toast("Your message wasn't sent", "The request had been answered already. The message is still in the box.", { error: true });
  ahead.add(m.id);
  const how = await card.choose({ decision: "deny" }, true);
  ahead.delete(m.id);
  if (!outbox.has(m.id)) return; // somebody has taken it back, or its session has closed
  if (how === "denied") {
    deliver(m, tapped);
    return box(); // from now on what is written next goes behind it
  }
  outbox.delete(m.id);
  giveBack(m.sid, text, card.rec.id, pictures);
  if (card.over) stays();
  else if (card.unsure) card.onEnd = stays; // whether it was denied isn't clear yet, and the words won't go by themselves
  show({});
  box();
}

// What is written goes after all that is on its way, so that it arrives in that order, and only if all of that gets there: "Go ahead" could be
// about a message that didn't. queue: whether it has. After something didn't, the next one is from somebody who can see that.
let queue = Promise.resolve(true);
const underway = new Map(); // id -> message, until the computer has answered. there: whether its records say that it has it, if they say so (see sync)
const there = (sent, m) => sent.then(() => m?.there !== false, () => !!m?.there);
function behind(all) {
  queue = all;
  all.then((ok) => { if (!ok && queue === all) queue = Promise.resolve(true); });
}

// A message of this phone, which the conversation shows from now on. Nothing of it has gone out yet.
function outgoing(text, pictures = [], sid = app.sid, epoch = app.view.epoch) {
  const m = { id: randomId(), sid, epoch, text, state: "sending", ts: new Date().toISOString(), ...(pictures.length && { pictures: pictures.map(({ id, type }) => ({ id, type })), carried: 0 }) };
  outbox.set(m.id, m);
  show({});
  if (sid === app.sid) thread.toEnd();
  return m;
}

// Sends a message once. If no answer comes back it is shown as unsure, and checked when the connection returns; sending it
// again is up to the person. Its pictures go before it. If it had to wait for them, or for something else, and this phone has lost the
// connection meanwhile or slept, it doesn't go any more. written: when somebody wanted it to go.
async function deliver(m, written = Date.now()) {
  const { sid, epoch, text, pictures } = m;
  underway.set(m.id, m);
  const still = () => outbox.has(m.id) && link.steady(written); // nobody has taken it back
  const send = async (ok) => {
    if (!ok || !still()) throw new LinkError("Not sent.", { code: "unwanted" });
    if (pictures) {
      await carry(pictures, sid, epoch, (n) => {
        if (!still()) return false;
        if (n === m.carried) return true;
        n === null ? delete m.carried : (m.carried = n);
        show({});
        return true;
      });
    }
    delete m.anew; // what was loaded before this can't have it
    return post("send", { id: m.id, text, ...(pictures && { pictures: pictures.map((p) => p.id) }) }, sid, epoch);
  };
  try {
    const sent = queue.then(send);
    behind(there(sent, m));
    await sent.finally(() => underway.delete(m.id));
    if (m.state === "sending") arrived(m);
  } catch (e) {
    if (!outbox.has(m.id)) return; // it did arrive, and the computer shows it, or somebody took it back
    const early = m.carried !== undefined || e.code === "unwanted"; // the words hadn't gone out yet
    delete m.carried;
    if (e.unsure || e.code === "unwanted") m.state = early ? "notsent" : m.state === "maybe" ? "maybe" : "unsure";
    else if (e.code === "gone") m.state = "notsent"; // its session is closed. The event that says so gives it back, together with what was written before and after it
    else {
      outbox.delete(m.id); // the computer said no
      const all = giveBack(sid, text, "", pictures), why = reason(e);
      toast("Not sent", all ? why : `${why.replace(/ Try again\.$/, "")} Choose the pictures again.`, { error: true });
    }
  }
  checkUnsure();
  show({});
  refresh();
}

// The computer has it. Its own record of it is on its way, or was there already when all was loaded anew: then nothing more comes.
function arrived(m) {
  if (m.anew) outbox.delete(m.id);
  else m.state = "accepted";
}

// Asks about messages that got no answer, until there is one. The computer won't take one it says it doesn't have, however late it
// arrives.
let checking = null;
async function checkUnsure() {
  const unsure = [...outbox.values()].filter((m) => m.state === "unsure" && m.sid === app.sid);
  if (checking || !unsure.length || !link.live || !app.synced) return;
  const { sid, epoch } = unsure[0];
  checking = post("check", { ids: unsure.map((m) => m.id) }, sid, epoch);
  let again = 0;
  try {
    const { taken } = await checking;
    for (const m of unsure) taken.includes(m.id) ? arrived(m) : (m.state = "notsent");
  } catch (e) {
    if (e.code === "epoch") for (const m of unsure) m.state = "maybe";
    else again = 3000;
  }
  checking = null;
  show({});
  setTimeout(checkUnsure, again); // if there is still one, or a new one
}

async function stop() {
  stopping = true;
  box();
  try {
    const { who } = toolOf(app.sessions.get(app.sid));
    const sent = decisive("POST", `/api/sessions/${app.sid}/interrupt`, { epoch: app.view.epoch });
    behind(Promise.all([queue, there(sent)]).then((all) => all.every(Boolean))); // or what is written from here on could be stopped as well
    const { how, helpers } = await sent;
    if (how === "idle") toast("Nothing to stop", `${who} isn't working right now.`);
    else toast("Stopping", `${how === "now" ? `${who} was told to stop.` : `${who} stops before its next step.`}${helpers ? " Its subagents go on." : ""}`);
    return how !== "idle";
  } catch (e) {
    say("Couldn't stop it", e);
    return false;
  } finally {
    stopping = false;
    box();
  }
}

// ---------------------------------------------------------------- settings

$("menu").addEventListener("click", async () => {
  const s = app.sessions.get(app.sid);
  const facts = [["Paired as", app.device?.name || (link.paired ? "—" : "Not paired")], ["Paired on", app.device ? new Date(app.device.created).toLocaleDateString() : "—"], ["Computer", app.computer || link.computer || location.host], ["Connection", CLOUD ? "Through slash-rc Cloud, encrypted end to end" : "Home network, encrypted"], ["Version", app.version || "—"], ...(CLOUD ? [["App release", link.release]] : []), ...(s ? [["Session", s.cwd || s.title], ["Runs in", toolOf(s).app]] : [])];
  $("facts").replaceChildren(...facts.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]));
  $("session-actions").hidden = !s;
  $("phone-actions").hidden = !link.paired;
  $("settings").showModal();
  renderPhones();
  renderNotify();
});

async function renderPhones() {
  $("phones").hidden = true;
  if (!link.live) return;
  const r = await link.request("GET", "/api/devices").catch(() => null);
  if (!r || r.devices.length < 2) return;
  $("phones").hidden = false;
  $("phone-list").replaceChildren(...r.devices.map((d) => el("li", {}, el("span", {}, d.id === r.me ? `${d.name} (this one)` : d.name), el("span", { class: "muted" }, d.lastSeen ? `last here ${new Date(d.lastSeen).toLocaleDateString()}, ${time(d.lastSeen)}` : "never connected"))));
}

const NOTIFY = {
  on: ["On. When a session needs you and this app is closed, this phone shows “A session needs your attention.” and nothing else.", "Turn off"],
  off: ["Off. When a session needs you and this app is closed, this phone can show “A session needs your attention.” Your work is never in it.", "Turn on"],
  denied: ["Blocked. Allow notifications for slash-rc in this phone's settings, then come back.", null],
  homescreen: ["On an iPhone they work once slash-rc is on your Home Screen. In Safari's menu: Share, View More, Add to Home Screen. Then open it from there.", null],
  unsupported: ["This browser doesn't support them.", null],
  insecure: ["Browsers allow them only on https pages, and this one comes straight from your computer over your own network. The README says how to use ntfy instead.", null],
  unavailable: ["Your computer can't be reached to set them up right now.", null],
};
let notifyState = null;
async function renderNotify(state = null) {
  $("notify").hidden = !link.paired;
  notifyState = state || (await notify.state(link));
  const [text, button] = NOTIFY[notifyState];
  $("notify-text").textContent = text;
  $("notify-go").hidden = !button;
  $("notify-go").textContent = button || "";
  $("notify-test").hidden = notifyState !== "on";
}
$("notify-go").addEventListener("click", async () => {
  const b = $("notify-go");
  b.disabled = true;
  try {
    renderNotify(await (notifyState === "on" ? notify.turnOff(link) : notify.turnOn(link)));
  } catch (e) {
    say("Couldn't change notifications", e);
    renderNotify();
  } finally {
    b.disabled = false;
  }
});
$("notify-test").addEventListener("click", async () => {
  try {
    await link.request("POST", "/api/push", { test: true });
    toast("Sent", "It should show on this phone in a few seconds.");
  } catch (e) {
    say("Couldn't send it", e);
  }
});

$("turn-off").addEventListener("click", async () => {
  const { sid } = app;
  const { who, command } = toolOf(app.sessions.get(sid));
  $("settings").close();
  if (!(await confirmIt("Stop sharing this session?", `Every phone stops seeing it. ${who} keeps working on the computer. Type ${command} there to share it again.`, "Stop sharing"))) return;
  try {
    const { unwritten } = await post("off", {}, sid);
    if (unwritten) toast("Your computer couldn't write that down", "The session is off. It would be on again after a restart of slash-rc. Is the disk full?", { error: true });
    if (app.sid === sid) go("#/");
  } catch (e) {
    say("Couldn't turn it off", e);
  }
});

$("unpair").addEventListener("click", async () => {
  $("settings").close();
  if (!(await confirmIt("Unpair this phone?", "It won't see or control your sessions until you pair it again with a new code.", "Unpair"))) return;
  try {
    await notify.turnOff(link);
    await link.unpair();
  } catch (e) {
    if (e.code !== "unpaired") toast("Unpaired here only", "Your computer couldn't be reached. Remove this phone there too: ~/.slash-rc/slash-rc devices, then unpair and its id.", { error: true });
  }
});

// ---------------------------------------------------------------- start

// An iPhone can be set to letters three times as large. Past twice, nothing fits beside anything else.
const MOST = 34;
function letters() {
  const { style } = document.documentElement;
  style.fontSize = "";
  if (parseFloat(getComputedStyle(document.documentElement).fontSize) > MOST) style.fontSize = `${MOST}px`;
}
letters();
document.addEventListener("visibilitychange", letters);

notify.registerWorker({ onNew: () => toast("slash-rc has a new version", "Tap to load it.", { onTap: () => location.reload() }), onNext: () => go("#/next") });
$("conn-label").textContent = link.paired ? REST.connecting : REST.idle;

// The pictures that were chosen before the page was loaded again, and those of messages that didn't get there.
for (const k of Object.keys(session || {})) if (k.startsWith(ALONG)) chosen.set(k.slice(ALONG.length), session.getItem(k).split(",").map((x) => { const [id, meant = ""] = x.split(" "); return { id, type: "", meant }; }));
const kept = [...chosen].flatMap(([sid, pictures]) => pictures.map((p) => [sid, p]));
album.restore([...album.held()]).then(() => {
  const lost = kept.filter(([, p]) => !(p.type = album.get(p.id)?.type || ""));
  for (const [sid, p] of lost) takeOut(sid, p.id);
  if (lost.length) toast(lost.length > 1 ? "Your pictures are gone" : "Your picture is gone", `This page was loaded again, and this browser hadn't kept what you chose. Choose ${lost.length > 1 ? "them" : "it"} again.`, { error: true });
  box();
});

route();
if (link.paired) link.start();
