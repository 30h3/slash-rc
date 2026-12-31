// slash-rc, the phone app: pair once, then follow and steer the sessions shared with /slash-rc.
//
// The computer decides everything. The app shows what it was sent, asks for what it is missing after a cursor (sync.js),
// and sends what you do, once. link.js is the only part that knows how the computer is reached: over the home network,
// or through a relay in the hosted app.
import { AskDock, inShort } from "./ask.js";
import { Computer, local } from "./computer.js";
import { Connections, facts, opener } from "./connections.js";
import { randomId } from "./encode.js";
import { Large } from "./large.js";
import { kind, LinkError, places, readCode, release, SignIn } from "./link.js";
import { reachable, SessionList, stateOf, toolOf } from "./list.js";
import * as notify from "./notify.js";
import { along } from "./pictures.js";
import { gist } from "./plain.js";
import { Shown } from "./shown.js";
import { SessionView } from "./sync.js";
import { Thread } from "./thread.js";
import { Ideas, OPEN as IDEA_OPEN, Share, Suggested, watchedBy, watching } from "./share.js";
import { CLEARS_MS, Steer } from "./steer.js";
import { $, announce, brief, confirmIt, dayAndTime, el, fill, inView, listed, reason, set, shortPath, toast } from "./ui.js";
import { STATES, VERDICT, nameOf, sessionOf } from "./words.js";

const CLOUD = kind === "cloud";
document.documentElement.dataset.link = kind;

// What is on the screen. All else belongs to one computer, and is there (computer.js): `c` is always one of those.
const app = {
  at: null, // the computer of the session on screen
  sid: null, // that session
  view: null, // this phone's copy of it
  synced: false, // that copy is up to date on the connection that is open now
};
const onScreen = (c, sid) => c === app.at && sid === app.sid;

// The computers that this browser is paired with. At home there is one at most: the one that this page comes from.
const computerAt = (place) => new Computer({ place, onEvent, onStatus, watching: (c) => (c === app.at && app.view?.mark) || null, synced: (c) => c === app.at && app.synced, answers: (c) => (c === app.at && dock?.pictures) || [] });
const paired = (known = []) => places(local).filter((p) => !known.some((c) => c.place === p)).map(computerAt).filter((c) => c.link.paired);
const computers = paired(), several = () => computers.length > 1;

// Between other words. Of somebody else's computer a guest knows only whose it is: its name is "@ada".
const called = (c) => (c.guest ? `${ownerOf(c)}'s computer` : c.name || "your computer");
const ownerOf = (c) => c.owner || "whoever shares this";
// Where it stands alone: with what tells it from another one of that name.
const titled = (c) => `${c.name || "Your computer"}${c.since && computers.some((x) => x !== c && x.name.toLowerCase() === c.name.toLowerCase()) ? `, paired ${dayAndTime(c.since)}` : ""}`;
// In the order of their headings.
const inLine = () => [...computers].sort((a, b) => a.name.localeCompare(b.name) || a.since.localeCompare(b.since));
// Where a session is. Two computers can share one under the same id: somebody has carried its files over.
const address = (c, sid) => `#/s/${sid}${c.place && `@${c.place}`}`;

const large = new Large(), shown = new Shown({ large, asked: () => dock.open?.rec.id });
// What lies over a page is about what is there: a picture, a question, where a session is open, a phone that is connected.
function uncover() {
  large.close();
  for (const sheet of document.querySelectorAll("dialog.sheet[open]")) sheet.close();
}

// ---------------------------------------------------------------- the connection

const REST = { connecting: "Connecting…", live: "Connected", retry: "Reconnecting…", down: "Not connected", elsewhere: "In use elsewhere", unpaired: "Not paired", idle: "Not paired" };

function onStatus(c, { state, detail }) {
  if (c === app.at && state !== "live") app.synced = false;
  if (c.lived && state !== "live") c.link.note({ seen: Date.now() });
  c.lived = state === "live";
  if (state === "unpaired") onUnpaired(c, detail);
  // Through a relay, a computer that has forgotten this phone looks like one that is away. A new code from it may be the way
  // back, but an address alone doesn't replace a pairing: somebody has to say so.
  if (CLOUD && state === "retry" && spare?.c === c) {
    offerAgain(spare);
    spare = null;
  }
  if (state !== "live") share.draw();
  if (several()) renderList(); // there each says how its connection stands
  connections.news(c);
  refresh();
}
const connected = (c) => ({ state: c.link.status.state, label: REST[c.link.status.state] || c.link.status.state });

// What is about this phone or the relay, and not about one computer.
const COMMON = new Set(["network", "restart", "busy"]);
// Why a computer can't be reached and what somebody can do about it, or null. above: with several, that is wrong with all of them, and the banner says it once.
function trouble(c) {
  const { state, detail, code } = c.link.status, here = state !== "elsewhere";
  if (here && state !== "down") return null;
  const common = COMMON.has(code), above = several() && (!here || (common && !computers.some((x) => x.link.live)));
  if (!here) return { text: "slash-rc is open in another tab or window of this browser.", does: "Use it here", go: takeOver, above };
  const why = detail || "Can't reach your computer.", more = !CLOUD ? " Away from home it takes slash-rc Cloud or your own VPN." : common || code === "limit" || /awake/.test(why) ? "" : " It has to be awake and online.";
  const says = (t) => `${several() || c.guest ? t.replace(/\byour computer\b/i, () => called(c)) : t}${more}`;
  // beside: under its name, where "Not connected" stands already.
  return { text: says(why), beside: says(why.replace(/^Your computer isn't connected\. /, "")), does: "Try now", go: () => { for (const x of above ? computers : [c]) if (!x.link.live) x.link.retry(); }, above };
}
$("banner-go").addEventListener("click", () => barred()?.go());
addEventListener("online", () => { for (const c of computers) c.link.retry(); });
addEventListener("pageshow", (e) => {
  if (!e.persisted) return;
  reread();
  for (const c of computers) c.link.retry();
});
document.addEventListener("visibilitychange", () => {
  const seen = document.visibilityState === "visible";
  for (const c of computers) {
    c.link.setVisible(seen);
    if (!seen && c.link.live) c.link.note({ seen: Date.now() });
  }
  if (seen) connections.look();
});

// Another tab of this browser can pair it with one more computer, or unpair it from one. The newest tab has the connections, so this one leaves them there until
// somebody wants them here.
function reread() {
  for (const c of [...computers]) if (c.link.replaced) leave(c, "unpaired on the phone", true);
  for (const c of paired(computers)) {
    computers.push(c);
    CLOUD ? c.link.set("elsewhere") : c.link.start(); // which draws it, too
    if (!$("v-unpaired").hidden) route();
  }
}
addEventListener("storage", (e) => { if (e.storageArea === local) reread(); });
function takeOver() {
  reread();
  for (const c of computers) if (c.link.status.state === "elsewhere") c.link.start();
}
// A key that is held down presses a button once, and not again and again: by then it may do something else.
document.addEventListener("keydown", (e) => { if (e.repeat && /^(Enter| )$/.test(e.key) && e.target.closest?.("button")) e.preventDefault(); });
// Safari gives a button no focus when somebody taps it, so what that opens has nothing to give the focus back to when it closes, and whoever goes on by keyboard or
// VoiceOver has lost their place. Here the button has it before anything else happens, as in other browsers. A field that somebody writes in keeps it, or the phone's
// keyboard would go.
document.addEventListener("click", (e) => {
  const button = e.target.closest?.("button, summary"), at = document.activeElement;
  if (button && button !== at && !at?.matches("input, textarea")) button.focus({ preventScroll: true, focusVisible: false });
}, true);

function onEvent(c, e, d) {
  if (e === "hello") {
    if (!CLOUD && c.version && d.version !== c.version) toast("slash-rc was updated on your computer", "Tap to load the new version.", { onTap: () => location.reload() });
    Object.assign(c, { device: d.device && { ...d.device, name: nameOf(d.device.name, 60) }, version: d.version, called: d.computer || "", pictures: d.pictures || null, loaded: true, round: c.round + 1 });
    c.link.note({ seen: Date.now(), since: d.device?.created, ...(d.computer && { computer: d.computer }) });
    c.sessions = new Map(d.sessions.map((s) => [s.sid, heard(c, s)]));
    steer.hello(c, d);
    (c.guest ? ideas : suggested).hello(c, d);
    if (d.letin && !c.guest) signIn?.letIn(c, d.letin, true);
    renderList();
    for (const sid of new Set([c === app.at && app.sid, ...c.views.keys(), ...[...c.outbox.values()].map((m) => m.sid)])) if (sid && !c.sessions.has(sid)) closed(c, sid);
    if (again === c) route(); // the old pairing works after all
    if (spare?.c === c) spare = null;
    toNext();
  } else if (e === "session") {
    c.sessions.set(d.sid, heard(c, d));
    renderList();
    toNext();
  } else if (e === "gone") {
    const { epoch } = c.sessions.get(d.sid) || {};
    if (!d.late) {
      c.sessions.delete(d.sid);
      renderList();
    }
    closed(c, d.sid, d, epoch);
  } else if (e === "sync" && onScreen(c, d.sid)) sync(c, d);
  else if (e === "computer") renamed(c, d.computer);
  else if (c.guest && ["order", "letin", "notice", "manages"].includes(e)) return; // somebody else's computer has nothing of that to say
  else if (e === "order") steer.heard(c, d);
  else if (e === "letin") signIn?.letIn(c, [d]);
  else if (e === "manages") { // this phone may do more there from now on, or less, with what `hello` would have had
    steer.hello(c, d);
    suggested.hello(c, d);
    if (d.letin) signIn?.letIn(c, d.letin, true);
    renderList();
    if (onScreen(c, app.sid)) show({ put: [] });
  }
  else if (e === "suggestions") {
    const x = c.guest ? ideas.heard(c, d) : suggested.heard(c, d);
    renderList();
    if (x && !(document.visibilityState === "visible" && (onScreen(c, d.sid) || !$("v-list").hidden))) toast(`${x.user} suggested something`, `${c.sessions.get(d.sid)?.title || ""}${several() ? `, on ${called(c)}` : ""}`, { onTap: () => go(address(c, d.sid)) });
    if (onScreen(c, d.sid)) show({ put: [] });
  }
  else if (e === "notice") notice(c, d);
  if (e !== "sync") {
    const asks = e === "hello" || e === "connections" || e === "manages";
    if (asks && signIn && !connections.shows(c)) connections.ask(c); // whether a phone has come in that nobody has seen here yet
    connections.news(c, asks);
  }
  refresh();
}

// A computer has another name.
function renamed(c, name) {
  c.called = name || "";
  c.link.note({ computer: name });
  renderList();
  connections.draw();
}

// What the computer says of a session, and when the turn began that is running, by this phone's clock: from there it counts by itself. The news
// takes now longer and now shorter to get here, and the shortest was nearest to the truth.
function heard(c, s) {
  const at = s.turn == null ? null : Date.now() - s.turn, had = c.sessions.get(s.sid)?.began;
  return { ...sessionOf(s, c.owner), began: at !== null && had && Math.abs(at - had) < 2000 ? Math.min(at, had) : at };
}

// This phone's own messages that the computer still has beside the conversation.
const mine = (c, v) => [...v?.recs.values() || []].filter((r) => r.kind === "msg" && r.by?.id === c.device?.id);
const OPEN = new Set(["sending", "accepted", "unsure"]); // messages only the computer that took them can tell about

function sync(c, d) {
  const { outbox, underway } = c, before = d.reset && app.view.epoch && d.epoch !== app.view.epoch ? mine(c, app.view) : [];
  const change = app.view.apply(d);
  if (change.gap) return c.link.watch();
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
    if (over || (app.view.recs.has(id) && !c.ahead.has(id))) outbox.delete(id);
  }
  for (const m of [...outbox.values()]) {
    if (!d.reset || m.sid !== app.sid) continue;
    if (m.epoch !== d.epoch && OPEN.has(m.state) && m.carried === undefined) m.state = "maybe"; // that was in another run of it: the computer can't say any more
    else if (m.state === "accepted") outbox.delete(m.id);
    else m.anew = true; // see arrived
  }
  checkUnsure(c);
  show({ put: change.reset ? null : change.put, quiet: change.reset });
}

// What the notices say. The words on a locked phone are fixed ones; these are for an open app.
const NOTICE = { permission: "wants permission", question: "has a question", plan: "has a plan ready", done: "is done", failed: "stopped on an error" };
function notice(c, { sid, what }) {
  if (document.visibilityState === "visible" && (onScreen(c, sid) || !$("v-list").hidden)) return; // it shows right there
  const s = c.sessions.get(sid);
  toast(`${toolOf(s).who} ${NOTICE[what] || "needs you"}`, `${s?.title || ""}${several() ? `, on ${called(c)}` : ""}`, { onTap: () => go(address(c, sid)) });
}

// ---------------------------------------------------------------- moving around

function go(hash) {
  if (location.hash !== hash) location.hash = hash;
  else route();
}

function view(id) {
  again = null;
  for (const v of document.querySelectorAll(".view")) v.hidden = v.id !== id;
  const session = id === "v-session", people = id === "v-people", adds = id === "v-add" || people, tab = { "v-list": "#/", "v-connections": "#/connections" }[id]; // v-add: see signin.js
  $("tabs").hidden = !tab;
  for (const a of $("tabs").children) a.getAttribute("href") === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  $("bar").classList.toggle("in", session || adds);
  $("back").hidden = !session && !adds;
  $("back").setAttribute("aria-label", people ? signIn.people.back[1] : adds ? "Back to connections" : "Back to sessions");
  $("mark").hidden = session || adds;
  $("conn-to").hidden = session;
  if (!session) [$("name").textContent, $("subtitle").textContent] = [people ? signIn.people.title : adds ? "Add a phone" : "", ""];
  $("share").hidden = true; // see refresh
  signIn?.shows(id);
}

// The messages of this phone that a session's conversation never showed, now that it is closed, in the order in which they stand here. sure: whether
// the tool can't have one. The computer names those that it had (`gone` in docs/sync.md): what is in `left` surely isn't with the tool, what is in
// `maybe` may be. What else it had in this run of the session (`epoch`) has arrived, or somebody took it back. The others go by what this phone last
// knew: what the computer never had, or has forgotten since; all of them if this phone was away; and those that an older computer doesn't name,
// which only tells of what waited, and has no `maybe`.
function unshown(c, sid, { left, maybe, late }, epoch) {
  const { outbox } = c, v = onScreen(c, sid) ? app.view : c.views.get(sid), named = new Map([...left || [], ...maybe || []].map((m) => [m.id, { ...m, sure: ["queued", "failed", undefined].includes(m.state) }]));
  const records = mine(c, v).sort((a, b) => a.o - b.o).map((r) => outbox.get(r.id) || { ...r, epoch: v.epoch, theirs: true });
  const all = (late ? [] : [...records, ...[...outbox.values()].filter((m) => m.sid === sid && !v?.recs.has(m.id))]).flatMap((m) => {
    const { state, theirs, carried } = m;
    if (named.has(m.id)) return named.get(m.id);
    if (maybe && m.epoch === epoch && (theirs || state === "accepted")) return [];
    return { ...m, ts: theirs && m.ts, sure: state === "failed" || state === "notsent" || carried !== undefined || (state === "sending" && c.ahead.has(m.id)) };
  });
  // What this phone doesn't know any more comes where it belongs by the computer's clock, and before all that the computer never had.
  for (const m of [...named.values()].reverse()) {
    if (all.some((x) => x.id === m.id)) continue;
    const i = all.findIndex((x) => !(x.ts < m.ts));
    all.splice(i < 0 ? all.length : i, 0, m);
  }
  return all.filter((m) => !c.given.has(m.id));
}

// A session isn't shared any more. What this phone had written there and the conversation never showed goes back into its message field, should it
// be shared again. word: what the computer says of it, if this phone was there to hear it. If that is `late`, the phone knows already that the
// session is closed, and this is only about what became of its messages.
function closed(c, sid, word = {}, epoch = null) {
  const to = steer.to(c, sid);
  if (!word.late && !word.cleared && !to && word.why === CLEARED && onScreen(c, sid) && steer.clearing(c, sid)) return holds(c, sid, word, epoch);
  if (!word.late && holding?.c === c && holding.sid === sid) holding = clearTimeout(holding.timer) || null;
  const lost = unshown(c, sid, word, epoch);
  if (!word.late) {
    if (onScreen(c, sid) && to) {
      go(address(c, to));
      route();
      announce("This is the new conversation.");
    } else if (onScreen(c, sid)) {
      if (word.cleared) toast("The conversation was cleared", `Type ${toolOf(null).command} on your computer to go on here.`);
      else if (c.guest) toast("Not shared any more", `${ownerOf(c)} doesn't share this session with you now.`);
      else toast("Session closed", `${(word.why || "this session isn't shared any more").replace(/^(?!slash-rc)./, (c) => c.toUpperCase())}.`);
      go("#/");
      route(); // now, and not once the page has noticed: the next word that it's closed may be right behind this one
    }
    for (const [id, m] of c.outbox) if (m.sid === sid) c.outbox.delete(id);
    c.keepOutbox();
    c.views.delete(sid);
  }
  if (!lost.length) return;
  for (const m of lost) c.given.add(m.id);
  const words = lost.map((m) => m.text).filter(Boolean).join("\n\n"), sure = lost.every((m) => m.sure);
  const all = giveBack(c, to || sid, words, "", lost.flatMap((m) => m.pictures || []));
  toast(`${lost.length > 1 ? `${lost.length} messages` : "Your message"} ${sure ? (lost.length > 1 ? "weren't" : "wasn't") : "may not have been"} delivered`, [words && `“${words.length > 120 ? `${words.slice(0, 120)}…` : words}”`, !all && "Choose the pictures again."].filter(Boolean).join(" "), { error: true });
}

// This phone has told the session on the screen to start over. The old one has ended, and the new one is a moment away: until then the old one stays.
let holding = null;
const CLEARED = "the conversation was cleared"; // what the computer says then (docs/sync.md)
function holds(c, sid, word, epoch) {
  clearTimeout(holding?.timer);
  holding = { c, sid, word, epoch, timer: setTimeout(() => {
    steer.gaveUp(c, sid);
    closed(c, sid, { ...word, cleared: true }, epoch);
  }, CLEARS_MS) };
  show({ put: [] });
}

const clean = () => history.replaceState(null, "", "/#/"); // takes a used code out of the address and the history

const USED = "slash-rc.code"; // the id (not the key) of the code this app paired with
const SEEN = "slash-rc.codes"; // the ids of the last few codes it was opened with, and when it first was
const CODE_MS = 10 * 60e3; // how long a code lives
let spare = null; // { c, code }: a new code from a computer, kept while this app finds out whether its old pairing with that one still works
let again = null; // the computer about which it asks whether to use that
let whyUnpaired = "";

// A Home Screen icon opens at the address it was made from, code and all, every time. A code is spent once this app has paired
// with it, or has known it for longer than codes live.
function spent({ id }) {
  if (id === local?.getItem(USED) || computers.some((c) => c.link.saved?.code === id)) return true;
  let seen = {};
  try { seen = JSON.parse(local?.getItem(SEEN)) || {}; } catch { /* none, or not ours */ }
  seen[id] ??= Date.now();
  try { local?.setItem(SEEN, JSON.stringify(Object.fromEntries(Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 5)))); } catch { /* private mode */ }
  return Date.now() - seen[id] > CODE_MS;
}

// A notification was tapped. It says only that something waits on that computer, so this looks for what has waited longest there, for as long as it may take to
// hear from it. What is on the screen stays there if it waits itself, and so does a person who goes somewhere else meanwhile.
const LOOK_MS = 10e3, NEXT = /^#\/next(?:\/([A-Za-z0-9_-]{22}))?$/, SESSION = /^#\/s\/([A-Za-z0-9_-]{1,80})(?:@([A-Za-z0-9_-]{22}))?$/;
let lookUntil = 0, lookAt = "";
const placed = (place = "") => computers.find((c) => c.place === place);
function toNext() {
  const c = placed(lookAt);
  if (Date.now() > lookUntil || !c?.link.live || !c.loaded) return;
  // A guest is told that something was shared: the latest of that.
  const waiting = c.guest ? list.all([c]).sort((a, b) => String(b.s.since).localeCompare(String(a.s.since))) : list.all([c]).filter((x) => x.needs || c.suggestions.has(x.s.sid));
  if (!waiting.length) return;
  lookUntil = 0;
  if (!waiting.some(({ s }) => onScreen(c, s.sid))) go(address(c, waiting[0].s.sid));
}

function route() {
  if (signIn?.comes(location.hash)) return;
  const next = NEXT.exec(location.hash);
  if (next) {
    clean();
    [lookUntil, lookAt] = [Date.now() + LOOK_MS, next[1] || ""];
    toNext();
  }
  pairing?.abort(); // whoever goes somewhere else doesn't wait for a number any more
  const code = readCode(location.hash);
  if (code && computers.length && spent(code)) clean();
  else if (code) return offer(code);
  if (!computers.length && !(signIn?.people.signedIn && signIn.people.comes(location.hash))) return showUnpaired(whyUnpaired);
  const [, id, place] = SESSION.exec(location.hash) || [], c = (id && placed(place)) || null, sid = c && id;
  if (id && !c) clean(); // of a computer that this browser isn't paired with
  const to = sid ? "v-session" : location.hash === "#/connections" ? "v-connections" : signIn && location.hash === "#/phone" ? "v-add" : signIn?.people.comes(location.hash) ? "v-people" : "v-list";
  if (!onScreen(c, sid)) open(c, sid);
  else if ($(to).hidden) uncover();
  view(to);
  if (sid) { show({}); thread.toEnd(); }
  else if (to === "v-connections") connections.look();
  refresh();
}
addEventListener("hashchange", () => { lookUntil = 0; route(); });
addEventListener("popstate", () => { if (!$("v-pair").hidden) route(); }); // back from there, to an address that is the same without its code
$("back").addEventListener("click", () => go(app.sid ? "#/" : $("v-people").hidden ? "#/connections" : signIn.people.back[0]));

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
// pasted: it didn't come with the address.
function offer(code, pasted = false) {
  const had = whose(code);
  if (had && (pasted || !inSafari())) {
    if (had.link.live) toast("Already paired", `This browser is already paired with ${several() ? called(had) : "that computer"}.`);
    else spare = { c: had, code }; // if the computer turns this browser away, the new code is what to use
    clean();
    if (spare?.c === had && CLOUD) had.link.retry();
    return route();
  }
  // The address holds the key, so it doesn't stay there past the code's own life.
  clearTimeout(offer.timer);
  offer.timer = setTimeout(() => {
    if (!readCode(location.hash)) return;
    clean();
    if (!computers.length) showUnpaired("That pairing code has expired. Codes last 10 minutes: get a new one on your computer.");
    else if (!$("v-switch").hidden || !$("v-signin")?.hidden) route();
  }, CODE_MS);
  if (computers.length && !had) return offerMore(code);
  if (navigator.standalone === true || (signIn && code.computer && !inSafari())) return use(code);
  const where = inSafari() ? "home" : "offer";
  view(`v-${where}`);
  if (where === "home") signIn?.steps(code);
  $(`${where}-here`).textContent = where === "offer" ? "Pair this browser" : had ? "Continue in Safari" : "Use it in Safari instead";
  $(`${where}-here`).onclick = () => {
    if (had) { clean(); return route(); }
    use(code);
  };
}
// Somebody wants the computer here that a code is from. One that is in no account has to come into theirs first.
function use(code) {
  if (!signIn || !code.computer) return pair(code);
  signIn.stays = true; // on an iPhone, somebody has just said that they want it in this browser
  signIn.asks(code);
}
// The computer that a code is from, if this browser is paired with it. At home there is no other.
const whose = (code) => computers.find((c) => !CLOUD || c.link.knows(code));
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

// A question before a pairing. yes: what the button says that goes on with it.
function before(title, text, yes, code) {
  if (signIn && code.computer) return use(code); // which is a question as well
  open(null, null);
  view("v-switch");
  $("switch-h").textContent = title;
  $("switch-text").textContent = text;
  $("switch-go").textContent = yes;
  $("switch-go").onclick = () => pair(code);
  $("switch-keep").onclick = () => { clean(); route(); };
  $("switch-home").hidden = !inSafari() || !readCode(location.hash);
  refresh();
}

// The code is from a computer this browser is paired with, which doesn't answer. The old pairing stays until the new one works.
function offerAgain({ c, code }) {
  before("Pair with this computer again?", `${c.name || "Your computer"} isn't answering this phone. If you unpaired it there, and have just made a new code, pair it again.`, "Pair again", code);
  again = c;
}

// It is from another one. Both are in the app then.
function offerMore(code) {
  before("Pair one more computer?", `This browser is paired with ${listed(inLine().map(titled))}. That doesn't change: you'll see the sessions of ${several() ? "all of them" : "both"}.`, "Pair it too", code);
}

// A computer that isn't paired yet. The first one gets the place that every release knows, unless another tab has given it away meanwhile, or it is for one that is
// being paired beside it. What may be left there of one that was paired before is none of its business.
const coming = new Set();
function newComputer(code, guest) {
  const c = computerAt(guest || placed() || [...coming, ...paired(computers)].some((x) => !x.place) ? code.room : "");
  c.clear();
  return c;
}

// Pairs with the computer that a code is from, and puts it among those of this browser. patience: for how many milliseconds one that isn't there may still come. The
// rest is for link.pair. guest: the user name of whoever shares sessions with this phone from there, if it is a guest. The first place is for a computer of one's own then,
// and the worker of the place has the words for a guest (notify.js).
async function bring(code, { patience = 0, guest = "", ...how } = {}) {
  const had = whose(code), c = had || newComputer(code, guest), until = performance.now() + patience;
  coming.add(c);
  try {
    for (;;) {
      try { await c.link.pair(code, { name: deviceName(), ...how }); break; } catch (e) {
        if (e.code !== "away" || performance.now() >= until || how.signal?.aborted) throw e;
        await new Promise((r) => { setTimeout(r, 1000); });
      }
    }
  } finally {
    coming.delete(c);
  }
  if (!c.place) try { local?.setItem(USED, code.id); } catch { /* private mode */ }
  whyUnpaired = "";
  if (guest) c.link.note({ guest });
  if (!had) computers.push(c);
  c.keepOutbox();
  c.link.start();
  renderList();
  return c;
}

let pairing = null; // ends the pairing that is on the screen
async function pair(code, { patience = 0 } = {}) {
  const had = whose(code), ctl = new AbortController();
  clean();
  lookUntil = 0;
  open(null, null);
  pairing?.abort();
  pairing = ctl;
  had?.link.stop();
  view("v-pair");
  for (const id of ["pair-error", "pair-retry", "pair-number"]) $(id).hidden = true;
  $("pair-h").textContent = "Pairing…";
  $("pair-status").textContent = patience ? "Your computer is coming into your account. That takes a few seconds." : "Talking to your computer.";
  $("pair-status").hidden = false;
  $("pair-stop").textContent = "Cancel";
  $("pair-stop").hidden = !computers.length; // there is something to go back to
  refresh();
  try {
    const c = await bring(code, {
      patience,
      signal: ctl.signal,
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
    announce("Paired.");
    if (several()) toast(`Paired with ${titled(c)}`, "Its sessions are here too now.");
    route();
  } catch (e) {
    const why = !(e instanceof LinkError) ? "Something went wrong. Get a new code on your computer and try again."
      : code.computer && !signIn && e.code === "away" ? "That computer is in no slash-rc account yet. Open the link that it shows below the code, and sign in there. Then scan the code once more." : e.message;
    if (had) had.link.start(); // the old pairing may still work
    if (ctl.signal.aborted) return;
    // A spent or expired code can't be tried again. After a dropped connection, with a clock that was off, or with a full disk there, it can.
    if (had) {
      toast("Couldn't pair again", why, { error: true });
      return route();
    }
    const can = ["offline", "clock", "network", "restart", "busy", "room", patience && "away"].includes(e.code);
    if (!can && !computers.length) return showUnpaired(why);
    $("pair-h").textContent = "Couldn't pair this phone";
    $("pair-status").hidden = $("pair-number").hidden = true;
    $("pair-error").textContent = why;
    $("pair-error").hidden = false;
    $("pair-retry").hidden = !can;
    $("pair-retry").onclick = () => pair(code, { patience });
    $("pair-stop").textContent = "Back to sessions";
  }
}
$("pair-stop").addEventListener("click", route);

function showUnpaired(why) {
  if (signIn && !why && inSafari() && !signIn.here) { // what somebody signs in to there, the app on the Home Screen knows nothing of
    view("v-home");
    signIn.steps(null);
    $("home-here").textContent = "Use it in Safari instead";
    $("home-here").onclick = () => { signIn.stays = true; showUnpaired(""); };
    return refresh();
  }
  view("v-unpaired");
  $("unpaired-why").hidden = !why;
  if (why) $("unpaired-why").textContent = why;
}

const WHY = {
  unpaired: "This phone was unpaired, or its pairing was lost.",
  revoked: "This phone was unpaired on the computer.",
  "removed on another phone": "This phone was removed on another phone.",
  "unpaired on the phone": "This phone is unpaired.",
};
function onUnpaired(c, why) {
  const { code } = (spare?.c === c && spare) || {};
  if (code) spare = null;
  leave(c, why);
  if (code) offer(code);
}

// It isn't one of this browser's computers any more, so nothing of it stays here. there: another tab has ended the pairing, and may have made another one since,
// so what belongs to the browser as a whole is that tab's business.
function leave(c, why, there = false) {
  if (!computers.includes(c)) return; // the computer says it, and the answer to this phone's own request as well
  const last = computers.length === 1, name = titled(c), here = c === app.at, owner = c.guest && ownerOf(c);
  if (last || here || (c === about && $("settings").open) || connections.sheet?.c === c) uncover();
  if (here) {
    Object.assign(app, { at: null, sid: null, view: null });
    input.value = "";
    dock.clear();
    thread.clear();
  }
  c.link.stop();
  c.clear();
  computers.splice(computers.indexOf(c), 1);
  if (!there) notify.dropSubscription(c.place);
  renderList();
  connections.draw();
  if (owner) why = why === "unpaired on the phone" ? `You don't watch what ${owner} shares any more.` : `${owner}'s computer doesn't let this phone in any more.`;
  if (last) {
    whyUnpaired = WHY[why] || why;
    if (!readCode(location.hash) && $("v-pair").hidden) showUnpaired(whyUnpaired);
  } else {
    owner ? toast(why) : toast(`Unpaired from ${name}`, why === "unpaired on the phone" ? "" : WHY[why] || why);
    if (here) { go("#/"); route(); }
  }
  refresh();
}

// The way in when a Home Screen app opened without its code: the pairing link pasted in. And for one more computer, since a phone's camera opens the browser.
for (const [form, field] of [["pair-paste", "pair-link"], ["pair-more", "more-link"]]) {
  $(form).addEventListener("submit", (e) => {
    e.preventDefault();
    const code = readCode($(field).value);
    $(`${form}-error`).hidden = !!code;
    if (!code) return $(field).focus();
    $(field).value = "";
    $("another").close();
    whose(code) ? offer(code, true) : use(code);
  });
}

// ---------------------------------------------------------------- the list

const list = new SessionList({ computers: inLine, address, titled, state: connected, trouble });

function renderList() {
  list.draw();
  const n = list.all().filter((x) => x.needs || (!x.c.guest && x.c.suggestions.has(x.s.sid))).length;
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
    const { at: c, sid, view: { epoch } } = app, given = Date.now();
    if (pictures.length) {
      await c.carry(pictures, sid, epoch, (n) => c.link.steady(given) && told(n))
        .catch((e) => { throw e.unsure || e.code === "unwanted" ? new LinkError("Not sent: the pictures didn't reach your computer. Try again.") : e; });
    }
    return c.decisive("POST", `/api/pending/${rec.id}`, { sid, epoch, ...body });
  },
  stop,
  figures,
  again(text, pictures, id, lost) {
    giveBack(app.at, app.sid, text, id, pictures);
    if (lost) toast("Your answer wasn't sent", "The question had been answered already. What you wrote is in the message box.", { error: true });
    box();
  },
  onBox: () => box(),
  onSize: () => document.documentElement.style.setProperty("--dock-h", `${$("dock").offsetHeight}px`),
});

// Without a session it is the list that is on the screen.
function open(c, sid) {
  const was = app.at;
  keepDraft();
  if (was?.sessions.has(app.sid)) was.views.set(app.sid, app.view);
  dock.clear(true);
  thread.clear();
  uncover();
  Object.assign(app, { at: c, sid, view: sid ? c.views.get(sid) || new SessionView(sid) : null, synced: false });
  if (c) shown.of(c.album);
  for (const { views } of [was, c].filter(Boolean)) while (views.size > 4) views.delete(views.keys().next().value);
  words = input.value = sid ? c.draftOf(sid) : "";
  meant = sid ? c.keptFor(sid) : [];
  for (const x of new Set([was, c])) x?.link.watch();
  if (sid) requestAnimationFrame(autosize);
}

const isTalk = (r) => r.kind !== "ask" || app.at.guest; // a guest can't answer one, so it stands where it was asked
// What isn't among the computer's records and stands in the conversation all the same: what was ordered here, and what a guest has suggested.
const beside = () => [...steer.lines(app.at, app.sid), ...(app.at.guest ? ideas.lines(app.at, app.sid, [...app.view.recs.values()]) : [])];
function records() {
  const mine = [...app.at.outbox.values()].filter((m) => m.sid === app.sid && !app.view.recs.has(m.id)).map((m) => ({ kind: "msg", ...m }));
  const all = [...app.view.recs.values()].filter(isTalk).sort((a, b) => a.o - b.o).concat(mine);
  for (const x of beside()) {
    const i = IDEA_OPEN.has(x.state) && x.kind === "idea" ? -1 : all.findIndex((r) => r.ts && Date.parse(r.ts) > Date.parse(x.ts)); // what still waits stands at the end
    all.splice(i < 0 ? all.length : i, 0, x);
  }
  return all;
}
const TALK = new Set(["msg", "note", "order", "idea", "ask"]);

function show({ put = null, quiet = true }) {
  for (const c of computers) c.keepOutbox();
  if (!app.view || $("v-session").hidden) return;
  $("thread-loading").hidden = !!app.view.epoch;
  $("thread").hidden = !app.view.epoch;
  const all = records(), { kind, interrupted, helpers } = all.filter((r) => !TALK.has(r.kind)).at(-1) || {};
  app.stopped = kind === "turn" && !!interrupted; // or a Deny, which ends the turn as well: it waits to be told what to do
  app.resting = kind === "turn" && !!helpers; // the turn is over, and only its subagents go on (see inTurn)
  const s = app.at.sessions.get(app.sid);
  if (app.at.guest) app.sees = s ? (s.all ? "You see the session from the beginning" : "You see the session from here on") : app.sees; // for as long as it is on the screen
  thread.show(all, { put: put && [...put, ...app.at.outbox.values(), ...beside()], older: app.view.older, quiet, begins: app.at.guest ? app.sees || "" : "" });
}

// Whether a turn runs, and not only subagents that go on after one.
const inTurn = (s) => !app.resting || typeof s?.began === "number";

// What the banner says: in a session about its computer, else about all there are. In the list of connections each says it beside its name.
const barred = () => (app.at ? trouble(app.at) : several() ? computers.map(trouble).find((x) => x?.above) : $("v-connections").hidden && computers[0] && trouble(computers[0]));

// Everything that depends on whether this phone is connected and up to date.
function refresh() {
  const one = app.at || computers[0], { state, label } = one ? connected(one) : { state: "unpaired", label: REST.unpaired }, bad = barred();
  // In the lists each has its own, and a page about one more computer isn't about those that are there.
  $("conn").hidden = one ? !app.at && (several() || ["v-connections", "v-switch", "v-pair", "v-signin", "v-add", "v-people"].some((id) => $(id)?.hidden === false)) : !!signIn;
  if ($("conn").dataset.state !== state) $("conn").dataset.state = state;
  const s = app.sid ? app.at.sessions.get(app.sid) : null, guest = !!app.at?.guest;
  set($("conn-label"), guest && state === "live" && s ? `Shared by ${ownerOf(app.at)}` : label);
  set($("conn-to"), one?.link.live && one.name ? ` to ${one.name}` : "");
  $("banner").hidden = !bad;
  if (bad) {
    set($("banner-text"), bad.text);
    set($("banner-go"), bad.does);
  }
  drawComputers();
  signIn?.draw();
  const { at: c } = app;
  if (!app.sid || !app.view || $("v-session").hidden) return;
  const tool = toolOf(s), ready = c.link.live && app.synced;
  if (s) {
    thread.names(tool, guest ? { owner: ownerOf(c), me: c.device?.name } : null);
    const st = stateOf(s), there = watchedBy(watching(s)), now = !c.link.live ? "" : guest ? GUEST[st]?.replace("%", ownerOf(c)) || st : there && !["waiting", "computer", "mayAsk", "offline"].includes(st) ? there : STATES[st] || st, more = (now ? [tool.app, innerWidth >= 600 && shortPath(s.cwd, 40)] : []).filter(Boolean).map((x) => ` · ${x}`);
    $("name").textContent = s.title;
    if ($("subtitle").textContent !== (now && ` · ${now}`) + more.join("")) $("subtitle").replaceChildren(now && el("span", { class: "sep", "aria-hidden": "true" }, " · "), el("span", { class: "now", data: { state: guest || !now ? "" : st } }, now), el("span", { class: "more" }, more.map((x) => el("span", {}, x))));
  }
  $("share").hidden = !share.can({ c, s });
  c.album.fill();
  dock.update(guest ? [] : [...app.view.recs.values()].filter((r) => r.kind === "ask").sort((a, b) => a.o - b.o), { ready, round: c.round, turn: inTurn(s) || s?.turn === undefined, tool, me: c.device?.id, project: brief(s?.title || "this session"), computer: c.name || "your computer", status: c.link.live ? "This phone is catching up." : "This phone isn't connected." });
  const works = s?.state === "working", { helpers = 0, began = null } = s || {};
  thread.at(works && ready && !dock.open ? { turn: inTurn(s), began, helpers } : null, works);
  suggested.draw(!!dock.open);
  steer.models();
  share.draw();
  box();
}
const GUEST = { idle: "live", working: "working", waiting: "waiting for %", computer: "waiting for %", offline: "not reachable" };

// The message box, and what it is for: a message, or while a request is open an answer to that. typed: somebody is writing in it right now.
const stopping = new Set(); // the copies of sessions that were told to stop, and haven't answered yet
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
  const { at: c, sid } = app, s = c?.sessions.get(sid);
  if (!s && app.view) { // it has ended, and what comes in its place is on its way
    input.disabled = $("send").disabled = true;
    steer.list("", false);
    $("note").hidden = true;
  }
  if (!s || !app.view) return;
  if (c.guest) return boxOfGuest(c, s);
  const { id, app: name, who } = toolOf(s), ready = c.link.live && app.synced, ask = dock.open?.box, text = input.value.trim(), halts = stopping.has(app.view);
  const pictures = c.picturesOf(sid), full = !!text || pictures.length > 0, why = noPictures(), many = roomLeft() < 0;
  const deaf = !!s.over || (s.inbox === false && ask?.to !== "answer"); // an answer doesn't go the way that messages go
  input.disabled = deaf;
  $("picture").hidden = !!why;
  $("picture").disabled = roomLeft() < 1;
  along($("along"), c.album, pictures, { open: (id) => large.pictures(sid, c.picturesOf(sid).filter((p) => p.type), id), out: (id) => takeOut(c, sid, id) });
  const hint = (!deaf && ask?.hint) || (s.state === "idle" && app.stopped ? `What should ${who} do instead?` : `Message ${who}`);
  // While a request is open the button only sends: what stops it is in the card. And Stop ends a turn, never the subagents that go on after it.
  const over = s.state === "idle" || !inTurn(s), send = $("send"), does = over || ask || (full && !deaf) ? "send" : "stop";
  if (typed && does === "send") turned = -TURN_MS;
  else if (send.dataset.does !== does) turned = performance.now();
  send.dataset.does = does;
  const waits = [...c.outbox.values()].some((m) => m.sid === sid && c.ahead.has(m.id));
  send.disabled = !ready || (does === "stop" ? halts : !full || deaf || waits || (pictures.length > 0 && (!!why || many || pictures.some((p) => !p.type))) || (!!ask && !(ask.to && dock.open.told)));
  send.setAttribute("aria-label", does === "stop" ? `Stop ${who}` : { deny: "Deny and send", answer: "Send answer" }[ask?.to] || "Send");
  if (does === "stop" && halts) send.setAttribute("aria-busy", "true");
  else send.removeAttribute("aria-busy");
  const aside = steer.list(text, ready && !ask && !deaf && !pictures.length);
  const note = $("note"), says = s.over ? "This session is closed: nothing can be sent to it." : deaf ? s.deaf || `This ${name} can't take messages from a phone${id === "claude" ? ": that needs version 2.1.224 or later" : ""}. You can follow it and answer its prompts.`
    : aside ? aside
    : pictures.length && why ? why : pictures.length && many ? `${c.pictures.most} pictures at most can go together. Take some out, and send them after these.`
      : ask ? full && !dock.open.sending && ask.line : reachable(s) ? "" : "The session isn't reachable right now: its terminal may be closed or still starting. Messages you send wait until it is.";
  note.hidden = !ready || !says;
  if (note.textContent !== says) note.textContent = says;
  if (input.placeholder === hint) return;
  input.placeholder = $("input-label").textContent = hint;
  autosize(); // it can take two lines
}

// The same on the phone of somebody who watches: what they write is a suggestion.
function boxOfGuest(c, s) {
  const text = input.value.trim(), owner = ownerOf(c), wrong = text ? ideas.wrong(c, s.sid, text) : "", off = !s.suggest, send = $("send"), note = $("note"), hint = `Suggest something to ${owner}`;
  input.disabled = off;
  $("picture").hidden = $("along").hidden = true;
  send.dataset.does = "send";
  send.disabled = !c.link.live || !app.synced || off || !text || !!wrong;
  send.setAttribute("aria-label", "Suggest");
  const says = off ? "Nothing can be suggested here right now." : wrong;
  note.hidden = !c.link.live || !says;
  set(note, says);
  if (input.placeholder === hint) return;
  input.placeholder = $("input-label").textContent = hint;
  autosize();
}

const say = (what, e) => toast(what, reason(e), { error: true });

async function act(what, id) {
  const { at: c, sid, view: v } = app, { link, outbox, underway, ahead } = c;
  if (what === "unsuggest") return ideas.takeBack(c, sid, id);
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
      c.keepOutbox();
      box();
    }
    const e = await c.decisive("POST", `/api/sessions/${sid}/unsend`, { epoch: v.epoch, id }).then(() => null, (x) => x);
    ahead.delete(id);
    // If the session itself is over, the event that says so puts the words back into the box. At home it can come after this answer, so they stay
    // here until then.
    const over = !!e?.data?.closed;
    if (!e?.unsure && !over) goes = outbox.delete(id);
    if (e) {
      if (e.code !== "gone") say("Couldn't do that", e);
      else if (what === "resend" && !over && c.sessions.has(sid)) toast("Not sent again", "Your computer doesn't have it waiting any more: it arrived, or another phone took care of it.");
      show({});
      box();
      return false;
    }
  }
  if (goes) deliver(c, outgoing(c, sid, v.epoch, text, pictures), tapped);
  else if (local?.carried !== undefined) giveBack(c, sid, text, "", pictures); // nothing of it had gone out but pictures
  show({});
  box();
  return true;
}

// ---------------------------------------------------------------- writing to the session

const input = $("input");
// What somebody begins to write now, or adds, is about this: the id of the request that is open, or "" if none is. It stays about that.
const openNow = () => (dock.open?.wanted ? dock.open.rec.id : "");
let meant = []; // the same for the words in the box: one, more if some came back to others there, or none if it is empty
let words = ""; // what stood there last
function keepDraft() {
  words = input.value;
  if (app.sid) app.at.keep(app.sid, words, meant);
}
// What wasn't sent goes back where it can be changed, before what has been written since. id: the request that it was for. Returns whether that is
// all of it: a picture goes back only if this phone still has it.
function giveBack(c, sid, text, id = "", pictures = []) {
  const here = onScreen(c, sid), all = [text, here ? input.value : c.draftOf(sid)].filter(Boolean).join("\n\n"), ids = [...(text ? [id] : []), ...(here ? meant : c.keptFor(sid))];
  const have = pictures.filter((p) => c.album.get(p.id)?.whole).map((p) => ({ ...p, meant: id }));
  if (have.length) c.chosen.set(sid, [...have, ...c.picturesOf(sid)]);
  if (here) {
    input.value = all;
    meant = ids;
    keepDraft();
    autosize();
  } else c.keep(sid, all, ids);
  return have.length === pictures.length;
}

// Why no picture can go to this session at all, or "".
function neverPictures() {
  const s = app.at.sessions.get(app.sid);
  if (!app.at.pictures) return "slash-rc on your computer is too old to take pictures. Update it there first.";
  return s?.pictures === false ? `This ${toolOf(s).app} can't take pictures from a phone.` : "";
}
// Why none can go along with what is written now, or "".
function noPictures() {
  const never = neverPictures(), ask = dock.open?.box;
  if (never || ask?.pictures === false) return never || "This question takes no pictures.";
  return ask && !ask.to ? ask.line : ""; // a place for a secret, or one where words are no answer
}
// How many more can, with those in answers to the same request.
const roomLeft = () => (app.at.pictures?.most ?? 0) - app.at.picturesOf(app.sid).length - (dock.open?.pictures.length || 0);

// Adds pictures to what is written: chosen, pasted or dropped here. about: what was open when somebody went to do that (see openNow). If something
// else is by now, they are for later, and stand in the box also if none can go along with that: a line says why.
function add(files, about = openNow()) {
  const { at: c, sid } = app;
  if (!sid || !files.length) return;
  const why = about === (dock.open?.rec.id || "") ? noPictures() : neverPictures();
  if (why) return toast("Couldn't add a picture", why, { error: true });
  const some = files.slice(0, Math.max(0, roomLeft())), { most, bytes } = c.pictures;
  if (some.length < files.length) toast(`No more than ${most} pictures`, "That is as many as go together. Send the others after them.", { error: true });
  if (!some.length) return;
  const here = some.map(() => ({ id: randomId(), type: "", meant: about }));
  c.chosen.set(sid, [...c.picturesOf(sid), ...here]);
  keepDraft();
  box(true);
  $("along").scrollLeft = 1e5; // to the new ones
  announce($("along").dataset.says);
  for (const [i, p] of here.entries()) {
    c.album.make(p.id, some[i], bytes).then((made) => {
      if (made) p.type = made.type;
      c.album.shelve();
    }, (e) => {
      if (!c.picturesOf(sid).includes(p)) return;
      takeOut(c, sid, p.id);
      say("Couldn't add a picture", e);
    }).then(() => box());
  }
}
function takeOut(c, sid, id) {
  const others = c.picturesOf(sid).filter((p) => p.id !== id);
  others.length ? c.chosen.set(sid, others) : c.chosen.delete(sid);
  if (onScreen(c, sid)) {
    keepDraft();
    box();
  } else c.keep(sid, c.draftOf(sid), c.keptFor(sid));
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
  const { at: c, sid } = app;
  if (!sid) return;
  const text = input.value.trim(), pictures = c.picturesOf(sid), card = dock.open, to = card?.box.to;
  box();
  if ($("send").disabled || $("send").dataset.does !== "send") return;
  if (c.guest) {
    emptied();
    return void ideas.send(c, sid, text);
  }
  const command = !card && !pictures.length && steer.meant(text);
  if (command) return void steer.run(command);
  if (to === "deny" && VERDICT.test(text)) return toast("Nothing was sent", `A yes or no in words doesn't count here. Use the buttons, or write what ${who()} should do instead.`);
  const now = card?.rec.id || "", others = [...meant, ...pictures.map((p) => p.meant)].filter((id) => id !== now);
  if (others.length) return stillMeant(card, others.some(Boolean));
  emptied();
  if (to === "deny") instead(c, outgoing(c, sid, app.view.epoch, text, pictures), card);
  else if (card) card.say(text, pictures);
  else deliver(c, outgoing(c, sid, app.view.epoch, text, pictures));
  box();
});
const who = () => toolOf(app.at.sessions.get(app.sid)).who;
function emptied() {
  app.at.chosen.delete(app.sid);
  input.value = "";
  meant = [];
  keepDraft();
  autosize();
}

// The words were begun for another request, or before one came up, or a picture beside them was added then, and by now sending them does something
// else. So that has to be said, and wanted. If it changes once more meanwhile, this comes again.
async function stillMeant(card, another) {
  const { at: c, sid } = app, now = card ? [el("b", {}, card.title), " ", inShort(gist(card.rec, toolOf(c.sessions.get(sid))), 60)] : [];
  const title = !card ? "That has been answered already" : `${another ? "Another" : "A"} ${card.rec.ask === "question" ? "question" : "request"} ${another ? "is open now" : "came up"}`;
  const yes = await confirmIt(title, [...now, card ? card.box.line : `Send this to ${who()} as a message?`], { deny: "Deny and send", answer: "Send answer" }[card?.box.to] || "Send", false);
  if (!onScreen(c, sid)) return; // other words stand in the box now
  if (!yes) return input.focus();
  const id = card?.rec.id || "";
  if (input.value) meant = [id];
  for (const p of c.picturesOf(sid)) p.meant = id;
  keepDraft();
  $("compose").requestSubmit();
}

// What to do instead of what was asked for. The request is denied first, and the words go once the computer has confirmed that. Until then they
// stand in the conversation: something else may come back into the box, or be written there. If it was answered elsewhere, or nobody knows, they
// go back as well: they were meant for this request, and may not fit any more.
async function instead(c, m, card) {
  const tapped = Date.now();
  const stays = () => toast("Your message wasn't sent", "The request had been answered already. The message is still in the box.", { error: true });
  c.ahead.add(m.id);
  const how = await card.choose({ decision: "deny" }, true);
  c.ahead.delete(m.id);
  if (!c.outbox.has(m.id)) return; // somebody has taken it back, or its session has closed
  if (how === "denied") {
    deliver(c, m, tapped);
    return box(); // from now on what is written next goes behind it
  }
  c.outbox.delete(m.id);
  giveBack(c, m.sid, m.text, card.rec.id, m.pictures);
  if (card.over) stays();
  else if (card.unsure) card.onEnd = stays; // whether it was denied isn't clear yet, and the words won't go by themselves
  show({});
  box();
}

// Whether something that was sent got there. m: the message, if it is one.
const there = (sent, m) => sent.then(() => m?.there !== false, () => !!m?.there);

// A message of this phone, which the conversation shows from now on. Nothing of it has gone out yet.
function outgoing(c, sid, epoch, text, pictures = []) {
  const m = { id: randomId(), sid, epoch, text, state: "sending", ts: new Date().toISOString(), ...(pictures.length && { pictures: pictures.map(({ id, type }) => ({ id, type })), carried: 0 }) };
  c.outbox.set(m.id, m);
  show({});
  if (onScreen(c, sid)) thread.toEnd();
  return m;
}

// Sends a message once. If no answer comes back it is shown as unsure, and checked when the connection returns; sending it
// again is up to the person. Its pictures go before it. If it had to wait for them, or for something else, and this phone has lost the
// connection meanwhile or slept, it doesn't go any more. written: when somebody wanted it to go.
async function deliver(c, m, written = Date.now()) {
  const { sid, epoch, text, pictures } = m, { outbox, underway } = c;
  underway.set(m.id, m);
  const still = () => outbox.has(m.id) && c.link.steady(written); // nobody has taken it back
  const send = async (ok) => {
    if (!ok || !still()) throw new LinkError("Not sent.", { code: "unwanted" });
    if (pictures) {
      await c.carry(pictures, sid, epoch, (n) => {
        if (!still()) return false;
        if (n === m.carried) return true;
        n === null ? delete m.carried : (m.carried = n);
        show({});
        return true;
      });
    }
    delete m.anew; // what was loaded before this can't have it
    return c.post(sid, epoch, "send", { id: m.id, text, ...(pictures && { pictures: pictures.map((p) => p.id) }) });
  };
  try {
    const sent = c.queue.then(send);
    c.behind(there(sent, m));
    await sent.finally(() => underway.delete(m.id));
    if (m.state === "sending") arrived(c, m);
  } catch (e) {
    if (!outbox.has(m.id)) return; // it did arrive, and the computer shows it, or somebody took it back
    const early = m.carried !== undefined || e.code === "unwanted"; // the words hadn't gone out yet
    delete m.carried;
    if (e.unsure || e.code === "unwanted") m.state = early ? "notsent" : m.state === "maybe" ? "maybe" : "unsure";
    else if (e.code === "gone") m.state = "notsent"; // its session is closed. The event that says so gives it back, together with what was written before and after it
    else {
      outbox.delete(m.id); // the computer said no
      const all = giveBack(c, sid, text, "", pictures), why = reason(e);
      toast("Not sent", all ? why : `${why.replace(/ Try again\.$/, "")} Choose the pictures again.`, { error: true });
    }
  }
  checkUnsure(c);
  show({});
  refresh();
}

// The computer has it. Its own record of it is on its way, or was there already when all was loaded anew: then nothing more comes.
function arrived(c, m) {
  if (m.anew) c.outbox.delete(m.id);
  else m.state = "accepted";
}

// Asks about messages that got no answer, until there is one. The computer won't take one it says it doesn't have, however late it
// arrives.
async function checkUnsure(c) {
  const unsure = [...c.outbox.values()].filter((m) => m.state === "unsure" && onScreen(c, m.sid));
  if (c.checking || !unsure.length || !c.link.live || !app.synced) return;
  const { sid, epoch } = unsure[0];
  c.checking = true;
  let again = 0;
  try {
    const { taken } = await c.post(sid, epoch, "check", { ids: unsure.map((m) => m.id) });
    for (const m of unsure) taken.includes(m.id) ? arrived(c, m) : (m.state = "notsent");
  } catch (e) {
    if (e.code === "epoch") for (const m of unsure) m.state = "maybe";
    else again = 3000;
  }
  c.checking = false;
  show({});
  setTimeout(() => checkUnsure(c), again); // if there is still one, or a new one
}

async function stop() {
  const { at: c, sid, view: v } = app;
  stopping.add(v);
  box();
  try {
    const { who } = toolOf(c.sessions.get(sid));
    const sent = c.decisive("POST", `/api/sessions/${sid}/interrupt`, { epoch: v.epoch });
    c.behind(Promise.all([c.queue, there(sent)]).then((all) => all.every(Boolean))); // or what is written from here on could be stopped as well
    const { how, helpers } = await sent;
    if (how === "idle") toast("Nothing to stop", `${who} isn't working right now.`);
    else toast("Stopping", `${how === "now" ? `${who} was told to stop.` : `${who} stops before its next step.`}${helpers ? " Its subagents go on." : ""}`);
    return how !== "idle";
  } catch (e) {
    say("Couldn't stop it", e);
    return false;
  } finally {
    stopping.delete(v);
    box();
  }
}

// ---------------------------------------------------------------- settings

// What there is to know about a computer, and to set there. s: the session on the screen, which comes first: where it is open, and how to end that. At home a
// phone isn't told where else it is. title: if it is asked for by the computer's name. c is null if no computer is meant: there are several, or none.
let about = null; // the computer that this sheet is about
function settings(c, s = null, title = "Settings") {
  const { app: runs, who } = toolOf(s), day = (ts) => (ts ? new Date(ts).toLocaleDateString() : "—");
  about = c;
  const guest = !!c?.guest;
  $("settings-h").textContent = !s ? title : "This session";
  $("session-actions").hidden = !s || guest;
  $("place-h").hidden = !CLOUD;
  $("goes-on").textContent = `${who} keeps working on the computer.`;
  facts($("facts"), !c ? [["Paired as", !computers.length && "Not paired"], ["App release", release]] : [["Shared by", guest && ownerOf(c)], ["You see it", guest && s && (s.all ? "From the beginning" : `Since ${dayAndTime(s.since).replace(/^(at|on) /, "")}`)], ["Paired as", c.device?.name || "—"], ["Paired on", day(c.since)], ["Computer", !guest && title !== titled(c) && (c.name || location.host)], ["Connection", CLOUD ? "Through slash-rc Cloud, encrypted end to end" : "Home network, encrypted"], ["Version", c.version || "—"], ["App release", release], ["Session", s && !guest && (s.cwd || s.title)], ["Runs in", s && runs]]);
  $("phone-actions").hidden = !c;
  $("unpair").textContent = guest ? `Stop watching what ${ownerOf(c)} shares` : "Unpair this phone";
  $("report").hidden = !guest || !c.owner || !signIn?.people.reports;
  $("report").textContent = `Report ${c?.owner}`;
  $("rename-computer").hidden = !!s || !c?.steers || !c.link.live;
  if ($("settings").open) $("settings-h").focus(); // from the list of all computers, which is gone now
  else $("settings").showModal();
  drawDoes();
  if (guest) connections.session = null;
  else if (s && CLOUD) connections.follow(c, s.sid);
  else if (s) connections.stops(c);
  drawComputers();
  renderNotify();
}
// What one's own phone can do with the session that this sheet is about, or why it can't.
function drawDoes() {
  if (!$("settings").open || !app.sid) return;
  const { at: c, sid } = app, s = c.sessions.get(sid), can = !!s && !c.guest && c.steers && c.link.live, uses = can ? steer.uses(c, sid) : null;
  const lines = !can || about !== c || $("session-actions").hidden ? [] : [{ key: "name", name: "Rename session", says: s.title, tap: () => { $("settings").close(); steer.name(c, sid); } }, uses && !uses.why && { key: "model", name: "Model", says: uses.says, tap: () => { $("settings").close(); steer.choose(c, sid); } }].filter(Boolean);
  fill($("does-list"), lines, opener);
  $("session-does").hidden = !lines.length;
  $("does-note").hidden = !uses?.why;
  set($("does-note"), uses?.why || "");
}
$("rename-computer").addEventListener("click", () => { const c = about; $("settings").close(); steer.name(c); });
$("share").addEventListener("click", () => share.open());
$("menu").addEventListener("click", () => settings(app.at || (several() ? null : computers[0] || null), app.at?.sessions.get(app.sid)));
$("more").addEventListener("click", () => $("another").showModal());

// Each computer, in the sheet that is about none of them.
function drawComputers() {
  $("all-computers").hidden = !!about || !several();
  if (!$("settings").open || about) return;
  const line = (c) => ({ key: c.place || "first", name: titled(c), says: { on: "Notifications on", off: "Notifications off" }[c.notifies], conn: connected(c), tap: () => settings(c, null, titled(c)) });
  fill($("computer-list"), several() ? inLine().map(line) : [], opener);
}

// A browser's push has no words in it, so for one's own sessions there is one sentence (sw.js). What these say is the same on every phone; `told` puts in when it comes.
const NOTIFY = {
  on: ["On. When a session needs you and this app is closed, this phone shows “A session needs your attention.” and nothing else.", "Turn off"],
  off: ["Off. When a session needs you and this app is closed, this phone can show “A session needs your attention.” Your work is never in it.", "Turn on"],
  denied: ["Blocked. Allow notifications for slash-rc in this phone's settings, then come back.", null],
  homescreen: ["On an iPhone they work once slash-rc is on your Home Screen. In Safari's menu: Share, View More, Add to Home Screen. Then open it from there.", null],
  unsupported: ["This browser doesn't support them.", null],
  insecure: ["Browsers allow them only on https pages, and this one comes straight from your computer over your own network. The README says how to use ntfy instead.", null],
  unavailable: ["Your computer can't be reached to set them up right now.", null],
  refused: ["This browser didn't set them up for one more computer. Those of your other computers go on as they were.", "Try again"],
};
const told = (c, text) => (c.guest ? text.replace("a session needs you", `${ownerOf(c)} shares a session with you`).replace("A session needs your attention.", "Someone shared a session with you.")
  : c.shares ? text.replace("a session needs you", "a session needs you, or somebody suggests something for one,") : text);
// Each computer sends its own, so they are on or off for each. state: if that is known already.
async function renderNotify(state = null) {
  const c = about;
  $("notify").hidden = !c;
  if (!c) return void (await Promise.all(computers.map(async (x) => { x.notifies = await notify.state(x); drawComputers(); })));
  const now = (c.notifies = state || (await notify.state(c))), [text, button] = NOTIFY[now];
  if (c !== about) return;
  $("notify-text").textContent = told(c, text);
  $("notify-go").hidden = !button;
  $("notify-go").textContent = button || "";
  $("notify-test").hidden = now !== "on";
}
$("notify-go").addEventListener("click", async () => {
  const b = $("notify-go"), c = about, then = (state) => c === about && renderNotify(state);
  b.disabled = true;
  try {
    then(await (c.notifies === "on" ? notify.turnOff(c) : notify.turnOn(c)));
  } catch (e) {
    say("Couldn't change notifications", e);
    then();
  } finally {
    b.disabled = false;
  }
});
$("notify-test").addEventListener("click", async () => {
  try {
    await about.link.request("POST", "/api/push", { test: true });
    toast("Sent", "It should show on this phone in a few seconds.");
  } catch (e) {
    say("Couldn't send it", e);
  }
});

$("turn-off").addEventListener("click", async () => {
  const { at: c, sid, view: v } = app;
  const { who, command } = toolOf(c.sessions.get(sid));
  $("settings").close();
  const all = connections.everywhere(c), way = CLOUD ? "through slash-rc Cloud" : "at home";
  if (!(await confirmIt(`Stop sharing this session${all ? "" : ` ${way}`}?`, `${all ? "No phone and no chat app sees it any more." : `No phone sees it ${way} any more. If it is open in another way too, it stays open there.`} ${who} keeps working on the computer. Type ${command}${CLOUD ? " cloud" : ""} there to share it again.`, "Stop sharing"))) return;
  try {
    const { unwritten } = await c.post(sid, v.epoch, "off");
    if (unwritten) toast("Your computer couldn't write that down", "The session is off. It would be on again after a restart of slash-rc. Is the disk full?", { error: true });
    if (onScreen(c, sid)) go("#/");
  } catch (e) {
    say("Couldn't turn it off", e);
  }
});

async function unpair(c) {
  const { link } = c, many = several();
  for (const id of ["settings", "about"]) $(id).close();
  if (c.guest) {
    const owner = ownerOf(c);
    if (!(await confirmIt(`Stop watching what ${owner} shares?`, `${owner} has to let this phone in again before you see anything there, with a new number.`, "Stop watching"))) return;
  } else if (!(await confirmIt(many ? `Unpair this phone from ${brief(called(c), 40)}?` : "Unpair this phone?", `It won't see or control ${many ? "the sessions there" : "your sessions"} until you pair it again with a new code. ${connections.closing(c)}`.trim(), "Unpair"))) return;
  try {
    await notify.turnOff(c);
    await link.unpair();
  } catch (e) {
    if (e.code !== "unpaired") c.guest ? toast("Stopped here only", `${ownerOf(c)}'s computer couldn't be reached, and still lists you as a guest.`, { error: true }) : toast("Unpaired here only", "Your computer couldn't be reached. Remove this phone there too: ~/.slash-rc/slash-rc devices, then unpair and its id.", { error: true });
  }
}
$("unpair").addEventListener("click", () => unpair(about));
$("report").addEventListener("click", () => {
  $("settings").close();
  signIn.people.reporting(about.owner);
});

// ---------------------------------------------------------------- what is connected

const connections = new Connections({
  way: CLOUD ? "cloud" : "home", computers: inLine, called, titled, state: connected, trouble, unpair, phone: deviceName, report: (name) => signIn?.people.reports && (() => signIn.people.reporting(name)),
  settings: (c) => settings(c, null, titled(c)), tool: (c, sid) => toolOf(c.sessions.get(sid)), said(c) {
    if (c.known?.guests) c.shares = c.steers = true; // it was let in as somebody's own only now
    signIn?.heard(c);
    share.draw();
  },
});

// ---------------------------------------------------------------- names, models, commands, and people who watch

const now = () => (app.sid && app.view && !$("v-session").hidden ? { c: app.at, sid: app.sid, s: app.at.sessions.get(app.sid), view: app.view } : null);
function drawn() {
  if (app.sid) show({ put: [] });
  drawDoes();
  refresh();
}
const steer = new Steer({
  at: now, tool: (c, sid) => toolOf(c.sessions.get(sid)), called, drawn, emptied, renamed,
  cleared: (c, sid) => { if (holding?.c === c && holding.sid === sid) closed(c, sid, holding.word, holding.epoch); },
});
const share = new Share({ at: now, people: () => signIn?.people || null, ask: (c) => connections.ask(c), name: (c, sid) => steer.name(c, sid), drawn });
const suggested = new Suggested($("suggested"), {
  at: now, drawn, who: () => who(),
  // An order, if the text is a name alone and this tool takes any: { name, warn, asking }. Whether the session has such a command, the computer says once it is tapped.
  command({ c, sid, s }, text) {
    const [, name] = /^\/(\S+)$/.exec(text) || [];
    if (!name || !s?.orders || s.orders === "tool") return null;
    const menu = s.orders === "ok" ? steer.menu(c, sid) : {};
    return { name, warn: menu?.commands?.find((x) => x.name === name)?.warn || "", asking: !menu };
  },
  gives(c, sid, name) { steer.gives = { c, sid, name }; },
});
const ideas = new Ideas({ drawn, back: (c, sid, text) => giveBack(c, sid, text) });

// Signing in, and letting phones in by a number: only where there is an account service.
const signIn = SignIn && new SignIn({
  storage: local, computers: () => computers, called, phone: deviceName, safari: inSafari, clean, route, go, whose, bring, pair, known: (c) => connections.known(c),
  show(id) { open(null, null); view(id); refresh(); },
  // which: the id of a phone there, or a name: { guest } or { phone }.
  look(c, which) {
    go("#/connections");
    route();
    const { phones = [], guests = [] } = c.known || {}, id = typeof which === "string" ? which : which.guest ? guests.find((g) => g.user === which.guest) : phones.find((p) => p.name === which.phone);
    if (id) connections.open(c, typeof id === "string" ? id : which.guest ? `guest-${id.id}` : id.me ? "me" : id.id);
  },
  drawn, share(c, sid) { go(address(c, sid)); route(); share.open(); }, ask: (c) => connections.ask(c),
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

notify.registerWorker({ onNew: () => toast("slash-rc has a new version", "Tap to load it.", { onTap: () => location.reload() }), onNext: (place) => go(`#/next${place && `/${place}`}`) });
if (CLOUD) notify.tidy(computers.map(({ place, guest }) => ({ place, guest })));

Promise.all(computers.map(async (c) => (await c.restore()).map((x) => [c, ...x]))).then((all) => {
  const lost = all.flat();
  for (const [c, sid, id] of lost) takeOut(c, sid, id);
  if (lost.length) toast(lost.length > 1 ? "Your pictures are gone" : "Your picture is gone", `This page was loaded again, and this browser hadn't kept what you chose. Choose ${lost.length > 1 ? "them" : "it"} again.`, { error: true });
  box();
});

route();
for (const c of computers) c.link.start();
list.draw();
refresh();
