// slash-rc, the phone app: pair once, then follow and steer the sessions shared with /slash-rc.
//
// The computer decides everything. The app shows what it was sent, asks for what it is missing after a cursor (sync.js),
// and sends what you do, once. link.js is the only part that knows how the computer is reached: over the home network,
// or through a relay in the hosted app.
import { AskDock } from "./ask.js";
import { randomId } from "./encode.js";
import { createLink, kind, LinkError } from "./link.js";
import * as notify from "./notify.js";
import { SessionView } from "./sync.js";
import { Thread } from "./thread.js";
import { $, announce, confirmIt, el, shortPath, time, toast } from "./ui.js";

const CLOUD = kind === "cloud";
document.documentElement.dataset.link = kind;

const app = {
  sessions: new Map(), // sid -> summary
  device: null,
  computer: "",
  version: "",
  loaded: false, // the computer has said what is shared, at least once
  sid: null, // the session on screen
  view: null, // this phone's copy of it
  synced: false, // that copy is up to date on the connection that is open now
  round: 0, // counts the connections there have been
};
const views = new Map(); // copies of the sessions looked at lately, in memory only

const storage = (() => { try { localStorage.getItem("x"); return localStorage; } catch { return null; } })();
const session = (() => { try { sessionStorage.getItem("x"); return sessionStorage; } catch { return null; } })();

// id -> a message of this phone the computer hasn't confirmed: { id, sid, epoch, text, state, ts }. A page that is loaded again
// still has them, and asks the computer about those it sent and never heard of.
const OUTBOX = "slash-rc.outbox";
const outbox = new Map();
try {
  for (const m of JSON.parse(session?.getItem(OUTBOX)) || []) outbox.set(m.id, { ...m, state: m.state === "sending" || m.state === "accepted" ? "unsure" : m.state });
} catch { /* not ours */ }
function keepOutbox() {
  try { outbox.size ? session?.setItem(OUTBOX, JSON.stringify([...outbox.values()])) : session?.removeItem(OUTBOX); } catch { /* full */ }
}
const link = createLink({ storage, onEvent, onStatus, watching: () => app.view?.mark || null });

// ---------------------------------------------------------------- the connection

const REST = { connecting: "Connecting…", live: "Connected", retry: "Reconnecting…", down: "Not connected", elsewhere: "In use elsewhere", unpaired: "Not paired", idle: "Not paired" };

function onStatus({ state, detail }) {
  $("conn").dataset.state = state;
  $("conn-label").textContent = REST[state] || state;
  if (state !== "live") app.synced = false;
  const banner = $("banner");
  banner.hidden = !(state === "down" || state === "elsewhere");
  $("banner-text").textContent = state === "elsewhere" ? "slash-rc is open in another tab or window of this browser." : `${detail || "Can't reach your computer."}${CLOUD && !/awake/.test(detail || "") ? " It has to be awake and online." : ""}`;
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

function onEvent(e, d) {
  if (e === "hello") {
    if (!CLOUD && app.version && d.version !== app.version) toast("slash-rc was updated on your computer", "Tap to load the new version.", { onTap: () => location.reload() });
    Object.assign(app, { device: d.device, version: d.version, computer: d.computer || "", loaded: true, round: app.round + 1 });
    app.sessions = new Map(d.sessions.map((s) => [s.sid, s]));
    renderList();
    for (const sid of new Set([app.sid, ...views.keys(), ...[...outbox.values()].map((m) => m.sid)])) if (sid && !app.sessions.has(sid)) closed(sid);
    if (again) route(); // the old pairing works after all
    spare = null;
  } else if (e === "session") {
    app.sessions.set(d.sid, d);
    renderList();
  } else if (e === "gone") {
    app.sessions.delete(d.sid);
    renderList();
    closed(d.sid, d.why && `${d.why[0].toUpperCase()}${d.why.slice(1)}.`, d.left);
  } else if (e === "sync" && d.sid === app.sid) sync(d);
  else if (e === "notice") notice(d);
  refresh();
}

// This phone's own messages that the computer still has beside the conversation.
const mine = (v) => [...v?.recs.values() || []].filter((r) => r.kind === "msg" && r.by?.id === app.device?.id);
const OPEN = new Set(["sending", "accepted", "unsure"]); // messages only the computer that took them can tell about

function sync(d) {
  const before = d.reset && app.view.epoch && d.epoch !== app.view.epoch ? mine(app.view) : [];
  const change = app.view.apply(d);
  if (change.gap) return link.watch();
  app.synced = true;
  // The computer started again. It still has what was waiting. Of what it was handing over, only the conversation can tell.
  const here = (m) => app.view.recs.has(m.id) || change.put.some((r) => r.kind === "user" && r.via === "phone" && r.text.trim() === m.text.trim() && !(r.ts < m.ts));
  for (const m of before) if (!here(m)) outbox.set(m.id, { id: m.id, sid: app.sid, epoch: null, text: m.text, state: m.state === "failed" ? "failed" : "maybe", ts: m.ts });
  // Once the computer shows a message of this phone, or has shown it and it went into the conversation, its word counts.
  for (const r of d.put) outbox.delete(r.id);
  for (const id of d.del) outbox.delete(id);
  for (const m of [...outbox.values()]) {
    if (!d.reset || m.sid !== app.sid) continue;
    if (m.epoch !== d.epoch && OPEN.has(m.state)) m.state = "maybe"; // the computer restarted: it can't say any more
    else if (m.state === "accepted") outbox.delete(m.id);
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
  $("back").hidden = !session;
  if (!session) { $("title").textContent = "slash-rc"; $("subtitle").textContent = ""; }
}

// A session isn't shared any more. What this phone had written and nobody took goes back into its message field, should it be
// shared again. `left` is the computer's word on that; if this phone wasn't there to hear it, there is only what it last knew.
function closed(sid, why = "This session isn't shared any more.", left = null) {
  if (sid === app.sid) {
    toast("Session closed", why);
    go("#/");
  }
  const waiting = left || mine(sid === app.sid ? app.view : views.get(sid)).filter((m) => m.state === "queued");
  const out = [...outbox.values()].filter((m) => m.sid === sid);
  const lost = [...waiting, ...out.filter((m) => m.state !== "accepted" && !waiting.some((x) => x.id === m.id))];
  for (const m of out) outbox.delete(m.id);
  keepOutbox();
  views.delete(sid);
  if (!lost.length) return;
  const words = lost.map((m) => m.text).join("\n\n"), sure = lost.every((m) => left?.includes(m) || m.state === "notsent" || m.state === "failed");
  giveBack(sid, words);
  toast(`${lost.length > 1 ? `${lost.length} messages` : "Your message"} ${sure ? (lost.length > 1 ? "weren't" : "wasn't") : "may not have been"} delivered`, `“${words.length > 120 ? `${words.slice(0, 120)}…` : words}”`, { error: true });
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

function route() {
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
addEventListener("hashchange", route);
$("back").addEventListener("click", () => go("#/"));

// ---------------------------------------------------------------- pairing

const inSafari = () => notify.iPhone() && navigator.standalone !== true; // an iPhone or iPad's browser, not the app on its Home Screen

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "iPad";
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
    // A spent or expired code can't be tried again; a dropped connection or a clock that's off can.
    if (link.paired) {
      toast("Couldn't pair again", why, { error: true });
      link.start();
      return route();
    }
    if (!["offline", "clock", "network", "restart", "busy"].includes(e.code)) return showUnpaired(why);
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
  for (const k of Object.keys(session || {})) if (k.startsWith(DRAFT) || k === OUTBOX) session.removeItem(k);
  input.value = "";
  dock?.clear();
  thread?.clear();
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

const STATE = { working: "Working", waiting: "Needs you", computer: "Asking at the computer", idle: "Ready", offline: "Not reachable" };
const reachable = (s) => s.online || s.inbox === false || s.state === "waiting" || s.state === "computer"; // without an inbox there is no telling
const stateOf = (s) => (reachable(s) ? s.state : "offline");

function renderList() {
  const all = [...app.sessions.values()].sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0));
  $("list-empty").hidden = !app.loaded || all.length > 0;
  $("list-loading").hidden = app.loaded;
  $("sessions").replaceChildren(...all.map((s) => {
    const st = stateOf(s);
    return el("li", {}, el("a", { href: `#/s/${s.sid}`, "data-state": st }, el("span", { class: "name" }, s.title),
      el("span", { class: `pill ${st}` }, el("span", { class: "dot", "aria-hidden": "true" }), STATE[st] || st), el("span", { class: "path", title: s.cwd || "" }, `${toolOf(s).app} · ${shortPath(s.cwd, 30)}`)));
  }));
  updateBadge();
}

function updateBadge() {
  const n = [...app.sessions.values()].filter((s) => s.state === "waiting").length;
  document.title = n ? `(${n}) slash-rc` : "slash-rc";
  try { n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.(); } catch { /* not supported */ }
}

// ---------------------------------------------------------------- one session

const thread = new Thread($("thread"), { jump: $("jump"), act });
const dock = new AskDock($("pending"), {
  answer: (rec, body) => decisive("POST", `/api/pending/${rec.id}`, { sid: app.sid, epoch: app.view.epoch, ...body }),
  onSize: () => document.documentElement.style.setProperty("--dock-h", `${$("dock").offsetHeight}px`),
});

function open(sid) {
  keepDraft();
  if (app.sessions.has(app.sid)) views.set(app.sid, app.view);
  dock.clear();
  thread.clear();
  Object.assign(app, { sid, view: sid ? views.get(sid) || new SessionView(sid) : null, synced: false });
  while (views.size > 4) views.delete(views.keys().next().value);
  input.value = sid ? draftOf(sid) : "";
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
  const mine = [...outbox.values()].filter((m) => m.sid === app.sid).map((m) => ({ kind: "msg", ...m }));
  return [...app.view.recs.values()].filter(isTalk).sort((a, b) => a.o - b.o).concat(mine);
}

function show({ put = null, quiet = true }) {
  keepOutbox();
  if (!app.view || $("v-session").hidden) return;
  $("thread-loading").hidden = !!app.view.epoch;
  $("thread").hidden = !app.view.epoch;
  const all = records(), { kind, interrupted } = all.filter((r) => r.kind !== "msg" && r.kind !== "note").at(-1) || {};
  app.stopped = kind === "turn" && !!interrupted; // or a Deny, which ends the turn as well: it waits to be told what to do
  thread.show(all, { put: put && [...put, ...outbox.values()], older: app.view.older, quiet });
}

// Everything that depends on whether this phone is connected and up to date.
function refresh() {
  const s = app.sessions.get(app.sid);
  const tool = toolOf(s);
  const ready = link.live && app.synced;
  $("send").disabled = !ready || !input.value.trim();
  $("stop").disabled = !ready;
  if (!app.sid || !app.view) return;
  if (s) {
    thread.names(tool);
    const st = stateOf(s);
    $("title").textContent = s.title;
    const line = [tool.app, ` · ${STATE[st] || st}`, ...(st === "computer" ? [] : [` · ${shortPath(s.cwd, 24)}`])]; // a long one
    if ($("subtitle").textContent !== line.join("")) $("subtitle").replaceChildren(...line.map((x) => el("span", {}, x)));
    $("stop").hidden = s.state === "idle";
  }
  input.placeholder = $("input-label").textContent = s?.state === "idle" && app.stopped ? `What should ${tool.who} do instead?` : `Message ${tool.who}`;
  const note = $("session-note");
  const deaf = s?.inbox === false;
  note.hidden = !s || !ready || (reachable(s) && !deaf);
  note.textContent = deaf ? `This ${tool.app} can't take messages from a phone${tool.id === "claude" ? ": that needs version 2.1.224 or later" : ""}. You can follow it and answer its prompts.` : "The session isn't reachable right now: its terminal may be closed or still starting. Messages you send wait until it is.";
  input.disabled = deaf;
  dock.update([...app.view.recs.values()].filter((r) => r.kind === "ask").sort((a, b) => a.o - b.o), { ready, round: app.round, tool, project: s?.title || "this session", status: link.live ? "Catching up." : "This phone isn't connected." });
}

const say = (what, e) => toast(what, e instanceof LinkError ? e.message : "Something went wrong. Try again.", { error: true });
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
  // Taking a message back, or clearing one that didn't make it; "resend" sends it again as a new one.
  const local = outbox.get(id);
  const text = local?.text ?? v.recs.get(id)?.text;
  if (what === "resend" && !(link.live && app.synced)) { toast("Not connected", "Send it again once this phone is connected.", { error: true }); return show({}); }
  outbox.delete(id);
  if (!local) {
    try {
      await post("unsend", { id });
    } catch (e) {
      if (e.code !== "gone") say("Couldn't do that", e);
      else if (what === "resend") toast("Not sent again", "Your computer doesn't have it waiting any more: it arrived, or another phone took care of it.");
      return show({});
    }
  }
  if (what === "resend" && text) deliver(text, sid, v.epoch);
  show({});
}

// ---------------------------------------------------------------- writing to the session

const input = $("input");
const DRAFT = "slash-rc.draft.";
const draftOf = (sid) => session?.getItem(DRAFT + sid) || "";
function keepDraft() {
  if (!app.sid) return;
  if (input.value) session?.setItem(DRAFT + app.sid, input.value);
  else session?.removeItem(DRAFT + app.sid);
}
// Words that weren't sent go back where they can be changed, before what has been typed since.
function giveBack(sid, text) {
  const all = (typed) => (typed ? `${text}\n\n${typed}` : text);
  if (sid !== app.sid) return session?.setItem(DRAFT + sid, all(draftOf(sid)));
  input.value = all(input.value);
  keepDraft();
  return autosize();
}

function autosize() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight + 2, innerHeight * 0.4, 200)}px`;
}
addEventListener("resize", autosize);
input.addEventListener("input", () => { autosize(); keepDraft(); refresh(); });
input.addEventListener("keydown", (e) => {
  // A hardware keyboard sends with Enter (Shift+Enter for a new line); a touch keyboard's Return makes a new line.
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer: fine)").matches) { e.preventDefault(); $("compose").requestSubmit(); }
});
$("compose").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || !app.sid || !link.live || !app.synced) return;
  input.value = "";
  keepDraft();
  autosize();
  deliver(text);
  refresh();
});

// Sends a message once. If no answer comes back it is shown as unsure, and checked when the connection returns; sending it
// again is up to the person. One goes after another, so that they arrive in the order they were written.
let queue = Promise.resolve();
async function deliver(text, sid = app.sid, epoch = app.view.epoch) {
  const m = { id: randomId(), sid, epoch, text, state: "sending", ts: new Date().toISOString() };
  outbox.set(m.id, m);
  show({});
  thread.toEnd();
  try {
    const sent = queue.then(() => post("send", { id: m.id, text }, m.sid, m.epoch));
    queue = sent.catch(() => {});
    await sent;
    if (m.state === "sending") m.state = "accepted"; // the computer's own record of it is on its way
  } catch (e) {
    if (!outbox.has(m.id)) return; // it did arrive: the computer shows it
    if (e.unsure) m.state = m.state === "maybe" ? "maybe" : "unsure";
    else {
      outbox.delete(m.id); // the computer said no
      giveBack(m.sid, text);
      say("Not sent", e);
    }
  }
  checkUnsure();
  show({});
  refresh();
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
    for (const m of unsure) taken.includes(m.id) ? outbox.delete(m.id) : (m.state = "notsent");
  } catch (e) {
    if (e.code === "epoch") for (const m of unsure) m.state = "maybe";
    else again = 3000;
  }
  checking = null;
  show({});
  setTimeout(checkUnsure, again); // if there is still one, or a new one
}

$("stop").addEventListener("click", async () => {
  const b = $("stop");
  b.setAttribute("aria-busy", "true");
  try {
    const { who } = toolOf(app.sessions.get(app.sid));
    const sent = decisive("POST", `/api/sessions/${app.sid}/interrupt`, { epoch: app.view.epoch });
    queue = Promise.allSettled([queue, sent]); // what is written from here on goes after it, or it could be stopped as well
    const { how, helpers } = await sent;
    if (how === "idle") toast("Nothing to stop", `${who} isn't working right now.`);
    else toast("Stopping", `${how === "now" ? `${who} was told to stop.` : `${who} stops before its next step.`}${helpers ? " Its subagents go on." : ""}`);
  } catch (e) {
    say("Couldn't stop it", e);
  } finally {
    b.removeAttribute("aria-busy");
  }
});

// ---------------------------------------------------------------- settings

$("menu").addEventListener("click", async () => {
  const s = app.sessions.get(app.sid);
  const facts = [["Paired as", app.device?.name || (link.paired ? "—" : "Not paired")], ["Paired on", app.device ? new Date(app.device.created).toLocaleDateString() : "—"], ["Computer", app.computer || link.computer || location.host], ["Connection", CLOUD ? "Through Slash-RC Cloud, encrypted end to end" : "Home network, encrypted"], ["Version", app.version || "—"], ...(CLOUD ? [["App release", link.release]] : []), ...(s ? [["Session", s.cwd || s.title], ["Runs in", toolOf(s).app]] : [])];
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
  homescreen: ["On an iPhone they work once slash-rc is on your Home Screen: Share → Add to Home Screen, then open it from there.", null],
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
    await post("off", {}, sid);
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
    if (e.code !== "unpaired") toast("Unpaired here only", "Your computer couldn't be reached. Remove this phone there too: ~/.slash-rc/slash-rc devices, then revoke and its id.", { error: true });
  }
});

// ---------------------------------------------------------------- start

notify.registerWorker(() => toast("slash-rc has a new version", "Tap to load it.", { onTap: () => location.reload() }));
$("conn-label").textContent = link.paired ? REST.connecting : REST.idle;
route();
if (link.paired) link.start();
