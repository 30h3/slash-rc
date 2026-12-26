// slash-rc, the phone app: pair once, then follow and steer the Claude Code sessions that have /slash-rc on.
// Everything comes from the computer it was paired with; nothing loads from the internet.
import { esc, render } from "./markdown.js";
import { fromB64u, open, randomId, seal } from "./seal.js";

const $ = (id) => document.getElementById(id);
// This phone's pairing: its device id and key, from the computer's sealed answer to the pairing request.
const KEY = "slash-rc.device";
const store = {
  get device() { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } },
  set device(v) { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); localStorage.removeItem("slash-rc.token"); } catch { /* private mode: lasts this visit */ } },
};
const credFrom = (d) => { try { return d?.id && d.key ? { id: d.id, key: fromB64u(d.key) } : null; } catch { return null; } };
let cred = credFrom(store.device);

const state = {
  device: null,
  version: "",
  sessions: new Map(), // sid -> summary
  pending: new Map(), // id -> { sid, id, kind, data, expires }
  view: "list",
  sid: null,
  items: new Map(), // id -> item, for the open session
  queued: new Map(), // id -> { text, ts, status }
};

// ---------------------------------------------------------------- API

class ApiError extends Error {
  constructor(message, stale = false) { super(message); this.stale = stale; }
}

// Every call is a POST of "<id>.<sealed>" (see lib/daemon.mjs): the method it stands for, this phone's clock, a fresh
// request id and the body, sealed under this phone's key and bound to the path. The answer comes back sealed and
// bound to that request id; anything else is refused.
function envelope(as, path, method, body) {
  const r = randomId();
  return { r, body: `${as.id}.${seal(as.key, path, { m: method, t: Date.now(), r, b: body ?? null })}` };
}
const post = (path, env, signal) => fetch(path, { method: "POST", headers: { "content-type": "text/plain" }, body: env.body, signal, cache: "no-store" });

async function api(method, path, body, as = cred) {
  if (!as) { unpaired(); throw new ApiError("Not paired"); }
  const env = envelope(as, path, method, body);
  const res = await post(path, env);
  const text = await res.text().catch(() => "");
  let data = open(as.key, `r:${env.r}`, text);
  if (data === null) {
    if (res.ok) throw new ApiError("The computer's answer didn't check out. Try again.");
    // Refusals from before the request could be opened (not paired, throttled, clock off) come back in the clear.
    try { data = JSON.parse(text) || {}; } catch { data = {}; }
  }
  if (res.status === 401 && !data.stale && as === cred) {
    unpaired("This phone was unpaired, or its pairing was lost. Pair it again from your computer with /slash-rc pair.");
    throw new ApiError(data.error || "Not paired");
  }
  if (!res.ok) throw new ApiError(data.error || `The computer answered ${res.status}.`, !!data.stale);
  return data;
}

// ---------------------------------------------------------------- the event stream
// fetch() rather than EventSource, to send a sealed request. Each event is sealed, bound to this stream and numbered;
// one that doesn't open, or comes out of order, is dropped. Opened again when it drops, goes quiet past its
// keepalives, the network comes back, the page comes back into view, or the clock jumps (the phone slept).
const stream = {
  ctl: null, tries: 0, lastByte: 0, timer: null, wantOpen: false, warned: false, lastTick: Date.now(),
  start() { this.wantOpen = true; this.open(); },
  stop() { this.wantOpen = false; this.ctl?.abort(); clearTimeout(this.timer); },
  async open() {
    if (!this.wantOpen || !cred) return;
    this.ctl?.abort();
    const ctl = (this.ctl = new AbortController());
    setConn(this.tries ? "retry" : "idle", this.tries ? "Reconnecting…" : "Connecting…");
    const as = cred;
    try {
      const env = envelope(as, "/api/stream", "GET");
      const res = await post("/api/stream", env, ctl.signal);
      if (res.status === 401) {
        const d = await res.json().catch(() => ({}));
        if (!d.stale) return unpaired("This phone was unpaired. Pair it again from your computer with /slash-rc pair.");
        if (!this.warned) toast("Can't connect", d.error, null, true);
        this.warned = true;
        throw new Error("stale");
      }
      if (!res.ok || !res.body) throw new Error(String(res.status));
      this.warned = false;
      this.lastByte = Date.now();
      await refresh(); // what happened while the stream was down
      this.tries = 0;
      setConn("live", "Connected");
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "", n = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        this.lastByte = Date.now();
        buf += dec.decode(value, { stream: true });
        let at;
        while ((at = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, at);
          buf = buf.slice(at + 2);
          let data = "";
          for (const line of block.split("\n")) if (line.startsWith("data: ")) data += line.slice(6);
          const msg = data && open(as.key, `s:${env.r}`, data);
          if (!msg || !(msg.n > n)) continue;
          n = msg.n;
          try { onEvent(msg.e, msg.d); } catch (e) { console.error(e); }
        }
      }
      throw new Error("closed");
    } catch (e) {
      if (ctl.signal.aborted && !this.wantOpen) return;
      if (this.ctl !== ctl) return;
      this.tries++;
      setConn(this.tries > 3 ? "down" : "retry", this.tries > 3 ? "Can't reach your computer" : "Reconnecting…");
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.open(), Math.min(15000, 800 * 2 ** Math.min(this.tries, 5)));
    }
  },
  check() {
    const now = Date.now();
    const jumped = now - this.lastTick > 120e3;
    this.lastTick = now;
    if (!this.wantOpen) return;
    if (jumped || (this.lastByte && now - this.lastByte > 50e3)) { this.tries = Math.max(this.tries, 1); this.open(); }
  },
};
setInterval(() => stream.check(), 5000);
addEventListener("online", () => stream.wantOpen && stream.open());
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") stream.check(); });

function setConn(s, label) {
  $("conn").dataset.state = s;
  $("conn-label").textContent = label;
}

function onEvent(ev, d) {
  if (ev === "session") { state.sessions.set(d.sid, d); renderList(); if (d.sid === state.sid) renderSessionChrome(); }
  else if (ev === "gone") {
    state.sessions.delete(d.sid);
    for (const [id, p] of state.pending) if (p.sid === d.sid) state.pending.delete(id);
    if (state.sid === d.sid) { toast("Remote control is off", d.why || "This session is no longer shared."); go("#/"); }
    renderList();
  } else if (ev === "item" && d.sid === state.sid) addItem(d.item, d.update);
  else if (ev === "pending") { state.pending.set(d.req.id, { sid: d.sid, ...d.req }); renderPending(); renderList(); announcePending(d.sid, d.req); }
  else if (ev === "resolved") {
    const p = state.pending.get(d.id);
    state.pending.delete(d.id);
    renderPending();
    renderList();
    if (p && p.sid === state.sid && d.why) toast(p.kind === "permission" ? "Prompt closed" : "Question closed", `It was ${d.why}.`);
  }
  else if (ev === "delivered" && d.sid === state.sid) {
    for (const id of d.ids) {
      const q = state.queued.get(id);
      if (!q) continue;
      if (d.ok) { state.queued.delete(id); document.querySelector(`[data-qid="${CSS.escape(id)}"]`)?.remove(); }
      else { q.status = "failed"; renderQueued(id); }
    }
  } else if (ev === "notice") {
    if (d.sid !== state.sid || document.visibilityState !== "visible") toast(d.title, d.body, () => go(`#/s/${d.sid}`));
  }
  updateBadge();
}

async function refresh() {
  const st = await api("GET", "/api/state");
  state.device = st.device;
  state.version = st.version;
  state.sessions = new Map(st.sessions.map((s) => [s.sid, s]));
  state.pending = new Map(st.pending.map((p) => [p.id, p]));
  renderList();
  if (state.view === "session" && state.sid) await loadSession(state.sid, { keepScroll: true });
  updateBadge();
}

// ---------------------------------------------------------------- routing

function go(hash) {
  if (location.hash !== hash) location.hash = hash;
  else route();
}

function show(id) {
  for (const v of document.querySelectorAll(".view")) v.hidden = v.id !== id;
}

const PAIR_LINK = /#p=([A-Za-z0-9_-]{8,24})\.([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/;

async function route() {
  const pair = location.hash.match(PAIR_LINK);
  if (pair) {
    const code = { id: pair[1], key: fromB64u(pair[2]) };
    // In Safari on an iPhone the code waits for the Home Screen app: its icon keeps this exact address, code included,
    // and it has storage of its own, so it pairs itself when opened.
    if (navigator.standalone === false) return showAddToHome(code);
    if (!cred) return pairWith(code);
    history.replaceState(null, "", "/#/"); // already paired: the code isn't needed
  }
  if (!cred) return unpaired();
  const m = location.hash.match(/^#\/s\/([A-Za-z0-9_-]{1,80})$/);
  if (m) {
    state.view = "session";
    state.sid = m[1];
    show("v-session");
    $("back").hidden = false;
    await loadSession(m[1]);
  } else {
    state.view = "list";
    state.sid = null;
    show("v-list");
    bare();
    renderList();
  }
}
addEventListener("hashchange", route);
$("back").addEventListener("click", () => go("#/"));

// The header with no session open.
function bare() {
  $("back").hidden = true;
  $("title").textContent = "slash-rc";
  $("subtitle").textContent = "";
}

// ---------------------------------------------------------------- pairing

function guessName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android phone";
  return "Phone";
}

function showAddToHome(code) {
  show("v-home");
  bare();
  if (!cred) setConn("idle", "Not paired");
  const btn = $("home-here");
  btn.textContent = cred ? "Continue in Safari" : "Use it in Safari instead";
  btn.onclick = () => {
    history.replaceState(null, "", "/#/");
    if (cred) return route();
    pairWith(code);
  };
}

// The pairing request is sealed under the key from the QR code; the sealed answer gives this phone its own key.
async function pairWith(code) {
  show("v-pair");
  bare();
  setConn("idle", "Pairing");
  $("pair-h").textContent = "Pairing this phone…";
  $("pair-status").hidden = false;
  $("pair-error").hidden = true;
  $("pair-retry").hidden = true;
  try {
    const r = await api("POST", "/api/pair", { name: guessName() }, code);
    if (!r.id || !r.key) throw new ApiError("The computer's answer didn't check out. Run /slash-rc pair on your computer for a new code.");
    cred = credFrom(r);
    store.device = { id: r.id, key: r.key };
    history.replaceState(null, "", "/#/"); // the code is spent; keep it out of history
    try { await refresh(); } catch { /* the stream retries */ }
    stream.start();
    announce("Paired.");
    toast("Paired", "This phone can now follow your sessions while /slash-rc is on.");
    await route();
  } catch (err) {
    setConn("idle", "Not paired");
    $("pair-h").textContent = "Couldn't pair this phone";
    $("pair-status").hidden = true;
    const el = $("pair-error");
    el.textContent = err instanceof ApiError ? err.message : "Couldn't reach your computer. Is this phone on the same Wi-Fi?";
    el.hidden = false;
    // A spent or expired code can't be tried again; a dropped connection or a clock that's off can.
    const retry = $("pair-retry");
    retry.hidden = err instanceof ApiError && !err.stale;
    retry.onclick = () => pairWith(code);
  }
}

function unpaired(why) {
  cred = null;
  store.device = null;
  stream.stop();
  show("v-unpaired");
  bare();
  setConn("idle", "Not paired");
  if (why) $("unpaired-why").textContent = why;
}

// The fallback for a Home Screen app that opened without its code: the pairing link pasted in.
$("pair-paste").addEventListener("submit", (e) => {
  e.preventDefault();
  const m = $("pair-link").value.trim().match(PAIR_LINK);
  const err = $("pair-paste-error");
  if (!m) {
    err.textContent = "That doesn't look like a pairing link. Copy the whole link from the pairing page on your computer.";
    err.hidden = false;
    $("pair-link").focus();
    return;
  }
  err.hidden = true;
  $("pair-link").value = "";
  pairWith({ id: m[1], key: fromB64u(m[2]) });
});

// ---------------------------------------------------------------- session list

const STATE_LABEL = { working: "Working", waiting: "Needs you", idle: "Ready", offline: "Not reachable" };
// The end of a long path is the part that tells sessions apart.
const shortPath = (p, n = 44) => (p && p.length > n ? `…${p.slice(-(n - 1))}` : p || "");

function pillFor(s) {
  const st = s.online || s.state === "waiting" ? s.state : "offline";
  return `<span class="pill ${st}"><span class="dot" aria-hidden="true"></span>${STATE_LABEL[st] || esc(st)}</span>`;
}

function renderList() {
  const list = $("sessions");
  const all = [...state.sessions.values()].sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0));
  $("list-empty").hidden = all.length > 0;
  list.innerHTML = all.map((s) => `<li><a href="#/s/${esc(s.sid)}"${s.state === "waiting" ? " data-waiting" : ""}>
    <span class="name">${esc(s.title)}</span>${pillFor(s)}<span class="path" title="${esc(s.cwd || "")}">${esc(shortPath(s.cwd))}</span></a></li>`).join("");
}

function updateBadge() {
  const n = [...state.sessions.values()].filter((s) => s.state === "waiting").length;
  document.title = n ? `(${n}) slash-rc` : "slash-rc";
  try { n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.(); } catch { /* not supported */ }
}

// ---------------------------------------------------------------- one session

const thread = $("thread");
let stick = true;
thread.addEventListener("scroll", () => {
  stick = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
  $("jump").hidden = stick;
});
$("jump").addEventListener("click", () => { stick = true; scrollEnd(true); });
function scrollEnd(force = false) {
  if (stick || force) requestAnimationFrame(() => { thread.scrollTop = thread.scrollHeight; $("jump").hidden = true; });
}

async function loadSession(sid, { keepScroll = false } = {}) {
  const s = state.sessions.get(sid);
  if (!s && !keepScroll) {
    try { await refresh(); } catch { /* shown by the stream */ }
  }
  if (!state.sessions.get(sid)) {
    toast("Not found", "That session isn't under remote control any more.");
    return go("#/");
  }
  renderSessionChrome();
  let data;
  try {
    data = await api("GET", `/api/sessions/${encodeURIComponent(sid)}/items`);
  } catch (e) {
    if (e instanceof ApiError) toast("Couldn't load the conversation", e.message, null, true);
    return;
  }
  if (state.sid !== sid) return;
  state.items = new Map();
  thread.innerHTML = data.items.length ? "" : `<p class="older">Nothing here yet. Messages appear as Claude works.</p>`;
  if (data.items.length >= 300) thread.insertAdjacentHTML("afterbegin", `<p class="older">Earlier messages are on your computer.</p>`);
  for (const it of data.items) addItem(it, false, true);
  for (const q of data.queued || []) { state.queued.set(q.id, { ...q, status: "queued" }); renderQueued(q.id); }
  for (const p of data.pending) state.pending.set(p.id, { sid, ...p });
  renderPending();
  if (!keepScroll || stick) { stick = true; scrollEnd(true); }
}

function renderSessionChrome() {
  const s = state.sessions.get(state.sid);
  if (!s) return;
  $("title").textContent = s.title;
  const st = s.online || s.state === "waiting" ? s.state : "offline";
  $("subtitle").textContent = `${STATE_LABEL[st] || st} · ${shortPath(s.cwd, 32)}`;
  const working = s.state === "working" || s.state === "waiting";
  $("stop").hidden = !working;
  const note = $("session-note");
  if (!s.online) {
    note.hidden = false;
    note.className = "note warn";
    note.textContent = "The session isn't reachable right now (its terminal may be closed or still starting). Messages you send wait until it is.";
  } else note.hidden = true;
}

function addItem(it, update = false, quiet = false) {
  if (it.kind === "tool_result") return attachResult(it);
  let el = thread.querySelector(`[data-id="${CSS.escape(it.id)}"]`);
  const fresh = !el;
  if (!el) {
    thread.querySelector(".older:only-child")?.remove();
    el = document.createElement(it.kind === "tool_use" ? "details" : "div");
    el.dataset.id = it.id;
    if (it.kind === "tool_use") toolGroup().querySelector(".tlist").append(el);
    else thread.append(el);
  }
  state.items.set(it.id, it);
  if (it.kind === "user") {
    el.className = `msg user${it.via === "peer" ? " peer" : ""}`;
    const meta = it.via === "phone" ? "from this phone" : it.via === "peer" ? "from another session" : "typed at the computer";
    el.innerHTML = `${esc(it.text)}<span class="meta">${meta}${it.ts ? ` · ${time(it.ts)}` : ""}</span>`;
    if (it.via === "phone") dropQueuedMatching(it.text);
  } else if (it.kind === "assistant") {
    el.className = "msg assistant";
    el.innerHTML = render(it.text);
    if (!quiet && (fresh || update)) announce(`Claude: ${it.text.slice(0, 200)}`);
  } else if (it.kind === "tool_use") {
    el.className = "tool";
    el.dataset.state = el.dataset.state || "running";
    el.innerHTML = `<summary>${CHEV}<span class="tname">${esc(it.name)}</span><span class="tsum">${esc(it.summary || "")}</span><span class="tstate">${el.dataset.state === "running" ? "Running" : el.dataset.state === "error" ? "Failed" : ""}</span></summary><pre>${esc(el.dataset.result || "No output yet.")}</pre>`;
    groupState(el.closest(".tools"));
  } else if (it.kind === "turn_end") {
    el.className = "turn";
    el.textContent = it.interrupted ? "Stopped" : `Done${it.durationMs ? ` · ${dur(it.durationMs)}` : ""}`;
    for (const t of thread.querySelectorAll('.tool[data-state="running"]')) setToolState(t, "done");
  }
  if (fresh) scrollEnd();
}

function attachResult(r) {
  const el = thread.querySelector(`[data-id="${CSS.escape(r.toolUseId)}"]`);
  if (!el) return;
  el.dataset.result = r.text || "(no output)";
  setToolState(el, r.isError ? "error" : "done");
  el.querySelector("pre").textContent = el.dataset.result;
}

function setToolState(el, s) {
  el.dataset.state = s;
  const t = el.querySelector(".tstate");
  if (t) t.textContent = s === "error" ? "Failed" : s === "running" ? "Running" : "";
  groupState(el.closest(".tools"));
}

// Consecutive tool calls share one box: how many, the latest one and whether any is running or failed. It opens to
// the list of calls, each opening to its output; a lone call opens straight to its output.
const CHEV = `<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`;
function toolGroup() {
  const last = thread.lastElementChild;
  if (last?.classList.contains("tools")) return last;
  const g = document.createElement("details");
  g.className = "tools";
  g.innerHTML = `<summary>${CHEV}<span class="tcount"></span><span class="tlast"></span><span class="tstate"></span></summary><div class="tlist"></div>`;
  thread.append(g);
  return g;
}

function groupState(g) {
  if (!g) return;
  const calls = [...g.querySelectorAll(".tlist > .tool")];
  const n = calls.length, last = state.items.get(calls[n - 1]?.dataset.id) || {};
  const running = calls.some((c) => c.dataset.state === "running");
  const failed = calls.filter((c) => c.dataset.state === "error").length;
  if (n === 1) calls[0].open = true;
  else if (g.classList.contains("solo")) calls[0].open = false;
  g.classList.toggle("solo", n === 1);
  g.dataset.state = running ? "running" : failed ? "error" : "done";
  g.querySelector(".tcount").textContent = n > 1 ? `${n} steps` : "";
  g.querySelector(".tlast").innerHTML = `<span class="tname">${esc(last.name || "")}</span> <span class="tsum">${esc(last.summary || "")}</span>`;
  g.querySelector(":scope > summary > .tstate").textContent = running ? "Running" : !failed ? "" : n > 1 ? `${failed} failed` : "Failed";
}

function dropQueuedMatching(text) {
  for (const [id, q] of state.queued) {
    if (q.text.trim() === text.trim()) { state.queued.delete(id); document.querySelector(`[data-qid="${CSS.escape(id)}"]`)?.remove(); break; }
  }
}

function renderQueued(id) {
  const q = state.queued.get(id);
  if (!q) return;
  let el = thread.querySelector(`[data-qid="${CSS.escape(id)}"]`);
  if (!el) { el = document.createElement("div"); el.dataset.qid = id; thread.append(el); }
  el.className = `msg user ${q.status === "failed" ? "failed" : "queued"}`;
  const s = state.sessions.get(state.sid);
  const meta = q.status === "failed" ? "Not delivered. Claude Code didn't take it; it will be retried." : s?.online ? "Sending…" : "Waiting for the session";
  el.innerHTML = `${esc(q.text)}<span class="meta">${meta}</span>`;
  scrollEnd(true);
}

const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dur = (ms) => (ms < 60e3 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60e3)}m ${Math.round((ms % 60e3) / 1000)}s`);

// ---------------------------------------------------------------- composer

const input = $("input");
function autosize() { input.style.height = "auto"; input.style.height = `${Math.min(input.scrollHeight, innerHeight * 0.4)}px`; }
input.addEventListener("input", autosize);
input.addEventListener("keydown", (e) => {
  // A hardware keyboard sends with Enter (Shift+Enter for a new line); a touch keyboard's Return makes a new line.
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer: fine)").matches) { e.preventDefault(); $("compose").requestSubmit(); }
});
$("compose").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || !state.sid) return;
  const btn = $("send");
  btn.disabled = true;
  try {
    const r = await api("POST", `/api/sessions/${encodeURIComponent(state.sid)}/send`, { text });
    input.value = "";
    autosize();
    state.queued.set(r.id, { id: r.id, text, ts: new Date().toISOString(), status: "queued" });
    renderQueued(r.id);
  } catch (err) {
    toast("Not sent", err instanceof ApiError ? err.message : "Couldn't reach your computer. Your message is still in the box.", null, true);
  } finally {
    btn.disabled = false;
  }
});
$("stop").addEventListener("click", async () => {
  const btn = $("stop");
  btn.disabled = true;
  try {
    const r = await api("POST", `/api/sessions/${encodeURIComponent(state.sid)}/interrupt`);
    toast(r.how === "idle" ? "Nothing to stop" : "Stopping", r.how === "now" ? "Claude was told to stop." : r.how === "idle" ? "Claude isn't working right now." : "Claude stops before its next step.");
  } catch (err) {
    toast("Couldn't stop it", err.message, null, true);
  } finally {
    btn.disabled = false;
  }
});

// ---------------------------------------------------------------- permission prompts and questions

// Every line of an edit carries its mark, so a multi-line change reads as a diff.
const marked = (s, mark) => String(s ?? "").slice(0, 800).split("\n").map((l) => `${mark} ${l}`).join("\n");

function preview(tool, inp = {}) {
  const i = inp || {};
  if (tool === "Bash" || tool === "PowerShell") return i.command || "";
  if (tool === "Edit" || tool === "MultiEdit") return `${i.file_path || ""}\n\n${marked(i.old_string, "−")}\n${marked(i.new_string, "+")}`;
  if (tool === "Write") return `${i.file_path || ""}\n\n${String(i.content ?? "").slice(0, 1200)}`;
  if (tool === "WebFetch") return i.url || "";
  try { return JSON.stringify(i, null, 2).slice(0, 1500); } catch { return ""; }
}

function renderPending() {
  const box = $("pending");
  const mine = [...state.pending.values()].filter((p) => p.sid === state.sid).sort((a, b) => a.created - b.created);
  const keep = new Set(mine.map((p) => p.id));
  for (const el of [...box.children]) if (!keep.has(el.dataset.pid)) el.remove();
  for (const p of mine) {
    if (box.querySelector(`[data-pid="${CSS.escape(p.id)}"]`)) continue;
    const el = document.createElement("section");
    el.className = "ask";
    el.dataset.pid = p.id;
    el.setAttribute("aria-labelledby", `ask-${p.id}`);
    if (p.kind === "permission") permissionCard(el, p);
    else questionCard(el, p);
    box.append(el);
  }
  tickPending();
  document.documentElement.style.setProperty("--dock-h", `${$("dock").offsetHeight}px`);
}

function permissionCard(el, p) {
  const always = (p.data.suggestions || []).some((u) => u?.type === "addRules");
  el.innerHTML = `<h3 id="ask-${esc(p.id)}">Allow ${esc(p.data.tool || "this tool")}?</h3>
    <pre class="what">${esc(preview(p.data.tool, p.data.input))}</pre>
    <div class="actions">
      <button class="btn primary" type="button" data-d="allow">Allow</button>
      <button class="btn danger-ghost" type="button" data-d="deny">Deny</button>
      ${always ? `<button class="btn quiet wide" type="button" data-d="always">Allow, and don't ask again</button>` : ""}
    </div>
    <p class="when" data-when></p>`;
  el.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-d]");
    if (!b) return;
    for (const x of el.querySelectorAll("button")) x.disabled = true;
    b.setAttribute("aria-busy", "true");
    try {
      await api("POST", `/api/pending/${encodeURIComponent(p.id)}`, { decision: b.dataset.d });
      state.pending.delete(p.id);
      renderPending();
    } catch (err) {
      toast("Couldn't answer", err.message, null, true);
      for (const x of el.querySelectorAll("button")) x.disabled = false;
      b.removeAttribute("aria-busy");
    }
  });
}

function questionCard(el, p) {
  const qs = p.data.questions || [];
  const picked = qs.map(() => new Set());
  const other = qs.map(() => "");
  el.innerHTML = `<h3 id="ask-${esc(p.id)}">Claude has ${qs.length > 1 ? "questions" : "a question"}</h3>
    ${qs.map((q, i) => `<div class="q" data-q="${i}">
      ${q.header ? `<span class="qhead">${esc(q.header)}</span>` : ""}
      <p>${esc(q.question)}</p>
      <div class="opts" role="group" aria-label="${esc(q.question)}">
        ${(q.options || []).map((o, j) => `<button class="opt" type="button" aria-pressed="false" data-o="${j}">${esc(o.label)}${o.description ? `<small>${esc(o.description)}</small>` : ""}</button>`).join("")}
        <label class="sr" for="other-${esc(p.id)}-${i}">Other answer</label>
        <input class="field" id="other-${esc(p.id)}-${i}" data-other="${i}" placeholder="Other (type your own)" autocomplete="off">
      </div></div>`).join("")}
    <button class="btn primary lg" type="button" data-submit disabled>Send ${qs.length > 1 ? "answers" : "answer"}</button>
    <p class="when" data-when></p>`;
  const submit = el.querySelector("[data-submit]");
  const ready = () => { submit.disabled = !qs.every((_, i) => picked[i].size || other[i].trim()); };
  el.addEventListener("click", (e) => {
    const b = e.target.closest(".opt");
    if (!b) return;
    const qi = Number(b.closest(".q").dataset.q), oi = Number(b.dataset.o);
    const multi = !!qs[qi].multiSelect;
    if (!multi) { picked[qi].clear(); for (const x of b.parentElement.querySelectorAll(".opt")) x.setAttribute("aria-pressed", "false"); }
    if (picked[qi].has(oi)) { picked[qi].delete(oi); b.setAttribute("aria-pressed", "false"); }
    else { picked[qi].add(oi); b.setAttribute("aria-pressed", "true"); }
    ready();
  });
  el.addEventListener("input", (e) => { const i = e.target.dataset.other; if (i !== undefined) { other[Number(i)] = e.target.value; ready(); } });
  submit.addEventListener("click", async () => {
    const answers = {};
    qs.forEach((q, i) => {
      const labels = [...picked[i]].sort().map((j) => q.options[j].label);
      if (other[i].trim()) labels.push(other[i].trim());
      answers[q.question] = labels.join(", ");
    });
    submit.disabled = true;
    submit.setAttribute("aria-busy", "true");
    try {
      await api("POST", `/api/pending/${encodeURIComponent(p.id)}`, { answers });
      state.pending.delete(p.id);
      renderPending();
    } catch (err) {
      toast("Couldn't answer", err.message, null, true);
      submit.disabled = false;
      submit.removeAttribute("aria-busy");
    }
  });
}

function tickPending() {
  for (const el of document.querySelectorAll(".ask")) {
    const p = state.pending.get(el.dataset.pid);
    const w = el.querySelector("[data-when]");
    if (!p || !w) continue;
    const left = Math.max(0, p.expires - Date.now());
    const m = Math.floor(left / 60e3), s = Math.floor((left % 60e3) / 1000);
    w.textContent = left ? `If you don't answer, the terminal asks instead in ${m}:${String(s).padStart(2, "0")}.` : "Handed back to the terminal.";
  }
}
setInterval(tickPending, 1000);

function announcePending(sid, req) {
  const s = state.sessions.get(sid);
  const what = req.kind === "permission" ? `Claude wants to use ${req.data.tool}` : "Claude has a question";
  announce(`${what} in ${s?.title || "a session"}.`);
  if (sid !== state.sid) toast(what, s?.title || "", () => go(`#/s/${sid}`));
}

// ---------------------------------------------------------------- settings

$("menu").addEventListener("click", async () => {
  const d = state.device;
  const s = state.sessions.get(state.sid);
  $("facts").innerHTML = [
    ["This phone", d ? esc(d.name) : "Not paired"],
    ["Paired", d ? new Date(d.created).toLocaleDateString() : "—"],
    ["Computer", esc(location.host)],
    ["Version", esc(state.version || "—")],
    ...(s ? [["Session", esc(s.cwd || s.title)]] : []),
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  $("session-actions").hidden = !s;
  $("unpair").hidden = !cred;
  $("settings").showModal();
});

async function confirmIt(title, text, ok) {
  $("confirm-h").textContent = title;
  $("confirm-text").textContent = text;
  $("confirm-ok").textContent = ok;
  const dlg = $("confirm");
  dlg.returnValue = "";
  dlg.showModal();
  return new Promise((r) => dlg.addEventListener("close", () => r(dlg.returnValue === "ok"), { once: true }));
}

$("turn-off").addEventListener("click", async () => {
  $("settings").close();
  if (!(await confirmIt("Turn off remote control?", "This phone stops seeing this session. Type /slash-rc on the computer to turn it on again.", "Turn off"))) return;
  try { await api("POST", `/api/sessions/${encodeURIComponent(state.sid)}/off`); go("#/"); } catch (e) { toast("Couldn't turn it off", e.message, null, true); }
});

$("unpair").addEventListener("click", async () => {
  $("settings").close();
  if (!(await confirmIt("Unpair this phone?", "It won't be able to see or control your sessions until you pair it again on your home Wi-Fi.", "Unpair"))) return;
  try { await api("DELETE", "/api/devices/me"); } catch { /* unpair locally anyway */ }
  unpaired("This phone is unpaired. To pair it again, type /slash-rc pair in Claude Code on your computer.");
});

// ---------------------------------------------------------------- toasts and announcements

function toast(title, body, onTap, error = false) {
  const box = $("toasts");
  const el = document.createElement("div");
  el.className = `toast${error ? " error" : ""}`;
  el.innerHTML = onTap ? `<button type="button"><b>${esc(title)}</b>${esc(body || "")}</button>` : `<b>${esc(title)}</b>${esc(body || "")}`;
  if (onTap) el.querySelector("button").addEventListener("click", () => { el.remove(); onTap(); });
  box.append(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), error ? 8000 : 5000);
}

function announce(text) {
  const live = $("live");
  live.textContent = "";
  setTimeout(() => { live.textContent = text; }, 50);
}

// ---------------------------------------------------------------- start

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
if (cred) stream.start();
route();
