// The service worker (web/sw.js): what it keeps, what a push shows, and where a tap on that goes. A browser registers it once for the app, and once more for each
// further computer it is paired with, for addresses that nobody opens. It runs here with stand-ins for all that a browser gives it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SOURCE = fs.readFileSync(new URL("../web/sw.js", import.meta.url), "utf8"), ROOM = "Ab3_dE-gH1jKlMnOpQrStU", APP = "https://app.example.org";

// scope: what it is registered for. open: the app's windows. network: whether a request gets through.
function worker(scope, { open = [], network = true, had = [], search = "" } = {}) {
  const on = {}, did = { shown: [], opened: [], said: [], fetched: [], skipped: 0, claimed: 0 }, stores = new Map(had.map((name) => [name, new Map()]));
  const store = (name) => stores.get(name) || stores.set(name, new Map()).get(name);
  const windows = open.map((url) => ({ url, postMessage: (m) => did.said.push(m), focus: async () => did.said.push("focus") }));
  const self = {
    registration: { scope: `${APP}${scope}`, showNotification: async (title, options) => did.shown.push({ title, ...options }) },
    addEventListener: (name, f) => { on[name] = f; }, skipWaiting: async () => { did.skipped++; },
    clients: { claim: async () => { did.claimed++; }, matchAll: async () => windows, openWindow: async (url) => did.opened.push(url) },
  };
  const caches = {
    open: async (name) => ({ addAll: async (all) => { for (const r of all) store(name).set(r.url, "kept"); }, put: async (path, res) => { store(name).set(path, res); } }),
    keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name), match: async (path, { cacheName }) => store(cacheName).get(path),
  };
  const fetch = async (r) => { did.fetched.push(r.url); if (!network) throw new Error("offline"); return { ok: true, redirected: false, clone: () => "copy" }; };
  vm.runInNewContext(SOURCE, { self, caches, fetch, URL, location: { origin: APP, search }, Request: class { constructor(url) { this.url = url; } }, Response: { error: () => "error" } });
  // Resolves with what the event is answered with, once all it waits for is done.
  const send = async (name, more = {}) => {
    const waits = [];
    let answer;
    on[name]?.({ ...more, waitUntil: (p) => waits.push(p), respondWith: (p) => { answer = p; } });
    const r = await answer;
    await Promise.all(waits);
    return r;
  };
  return { did, stores, send, get: (path) => send("fetch", { request: { url: `${APP}${path}`, method: "GET" } }), tap: () => send("notificationclick", { notification: { close: () => did.said.push("close") } }) };
}

test("the app's own worker keeps the files of this release and no other's, and gives them out when there is no network", async () => {
  const w = worker("/", { had: ["slash-rc-old", "somebody-elses"] });
  await w.send("install");
  assert.ok(w.stores.get("slash-rc-dev").has("/app.js") && w.stores.get("slash-rc-dev").has("/list.js"));
  await w.send("activate");
  assert.deepEqual([...w.stores.keys()], ["somebody-elses", "slash-rc-dev"]);
  assert.deepEqual([w.did.skipped, w.did.claimed], [1, 1]);
  assert.ok((await w.get("/app.js")).ok);
  assert.equal(await w.get("/api/sessions"), undefined, "what isn't a file of the app goes past it");
  const off = worker("/", { network: false });
  await off.send("install");
  off.stores.get("slash-rc-dev").set("/app.js", "kept");
  assert.equal(await off.get("/app.js"), "kept");
});

test("one for a further computer leaves the app's files alone, also when it is older than they are", async () => {
  const w = worker(`/c/${ROOM}/`, { had: ["slash-rc-newer"] });
  for (const name of ["install", "activate"]) await w.send(name);
  assert.deepEqual([[...w.stores.keys()], w.did.skipped, w.did.claimed], [["slash-rc-newer"], 1, 0], "it takes its place at once, and no page with it");
  assert.equal(await w.get("/app.js"), undefined);
  assert.deepEqual(w.did.fetched, []);
});

test("a push shows the same words whatever it carries, and one for each computer", async () => {
  const shown = [];
  for (const scope of ["/", `/c/${ROOM}/`]) {
    const w = worker(scope);
    await w.send("push", { data: { text: () => "something else", json: () => ({ title: "something else" }) } });
    shown.push(...w.did.shown);
  }
  assert.deepEqual(shown.map((n) => [n.title, n.body]), [["slash-rc", "A session needs your attention."], ["slash-rc", "A session needs your attention."]]);
  const guest = worker(`/c/${ROOM}/`, { search: "?guest" });
  await guest.send("push", { data: { text: () => "Release plan" } });
  assert.deepEqual(guest.did.shown.map((n) => n.body), ["Someone shared a session with you."], "at somebody else's computer this phone only watches");
  assert.deepEqual(shown.map((n) => n.tag), ["slash-rc", `slash-rc-${ROOM}`], "one from another computer doesn't take the place of this one");
});

test("a tap opens the app at what waits on the computer that it is from, or tells the one that is open", async () => {
  for (const [scope, next] of [["/", "next"], [`/c/${ROOM}/`, `next/${ROOM}`]]) {
    const closed = worker(scope, { open: ["https://other.example.org/"] });
    await closed.tap();
    assert.deepEqual([closed.did.opened, closed.did.said], [[`/#/${next}`], ["close"]]);
    const open = worker(scope, { open: [`${APP}/#/s/atlas`] });
    await open.tap();
    assert.deepEqual([open.did.opened, open.did.said], [[], ["close", next, "focus"]]);
  }
});

test("an address that only looks like a further computer's is the app's", async () => {
  for (const scope of ["/c/", "/c/short/", `/c/${ROOM}/more/`, `/x/${ROOM}/`, `/c/${ROOM}`]) {
    const w = worker(scope);
    await w.send("push");
    assert.equal(w.did.shown[0].tag, "slash-rc", scope);
  }
});

test("a further computer's worker has the words for what this phone is there, also where it was let in as something else before", async () => {
  const A = "Ab3_dE-gH1jKlMnOpQrStU", B = "Bb3_dE-gH1jKlMnOpQrStU", C = "Cb3_dE-gH1jKlMnOpQrStU", did = [];
  const reg = (place, search) => ({ scope: `${APP}/c/${place}/`, active: { scriptURL: `${APP}/sw.js${search}` }, update: async () => did.push(["update", place]) });
  const was = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { serviceWorker: { getRegistrations: async () => [reg(A, ""), reg(B, "?guest"), reg(C, "")], register: async (file, { scope }) => did.push([String(file), scope]) } } });
  globalThis.window = { isSecureContext: true };
  try {
    const { tidy } = await import("../web/notify.js");
    await tidy([{ place: "", guest: false }, { place: A, guest: true }, { place: B, guest: true }, { place: C, guest: false }]);
    assert.deepEqual(did, [["/sw.js?guest", `/c/${A}/`], ["update", B], ["update", C]]);
  } finally {
    delete globalThis.window;
    if (was) Object.defineProperty(globalThis, "navigator", was);
    else delete globalThis.navigator; // Node 20 has none
  }
});
