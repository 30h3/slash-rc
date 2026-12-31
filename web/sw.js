// slash-rc's service worker. It keeps the app's own files, so it opens at once and says plainly when the computer can't be
// reached, and it shows the one notification the computer can send. It never sees or keeps anything of a session: requests
// to the computer don't pass through a cache, and an address's fragment (a pairing code) never reaches a worker.
//
// Browsers run one only on a secure origin, so on a home network over plain HTTP there is none.
//
// A browser has one push subscription for each registration of a worker, and one is good for one computer's key. So this file is registered once more for
// each further computer, for addresses that nobody opens: /c/<its room>/. There it only shows notifications and opens them, and leaves the app's files alone.
const VERSION = "dev"; // the hosted build puts the release here, with the files' hashed names
const SHELL = ["/", "/app.js", "/computer.js", "/connections.js", "/share.js", "/steer.js", "/list.js", "/look.css", "/app.css", "/fonts/panel-reference-regular.woff2", "/fonts/panel-reference-bold.woff2", "/ui.js", "/ask.js", "/pictures.js", "/shown.js", "/large.js", "/plain.js", "/words.js", "/thread.js", "/sync.js", "/link.js", "/link-base.js", "/notify.js", "/markdown.js", "/seal.js", "/encode.js", "/vendor/marked.js", "/vendor/noble-ciphers/chacha.js", "/vendor/noble-ciphers/_arx.js", "/vendor/noble-ciphers/_poly1305.js", "/vendor/noble-ciphers/utils.js", "/manifest.webmanifest", "/icon-192.png", "/badge.png", "/mark.png"];
const CACHE = `slash-rc-${VERSION}`;
const ROOM = /^\/c\/([A-Za-z0-9_-]{22})\/$/.exec(new URL(self.registration.scope).pathname)?.[1] || "";
const GUEST = location.search === "?guest"; // that computer is somebody else's, and this phone only watches there
const NEXT = ROOM ? `next/${ROOM}` : "next"; // what waits longest there, see route in app.js

self.addEventListener("install", (e) => {
  if (ROOM) return void self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((path) => new Request(path, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  if (ROOM) return; // it can be of an older release than the files that are kept
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("slash-rc-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// The network comes first, so a new release is used the next time the app opens; the kept files are for when there is none.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (ROOM || e.request.method !== "GET" || url.origin !== location.origin) return;
  const path = url.pathname;
  if (!SHELL.includes(path)) return;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok && !res.redirected) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(path, copy))); }
    return res;
  }).catch(() => caches.match(path, { cacheName: CACHE }).then((hit) => hit || Response.error())));
});

// The words are fixed here, whatever the push carries: a computer sends none, so one's own phone can't tell a request from what somebody has suggested. A newer one takes the place of the one before from the same computer.
self.addEventListener("push", (e) => {
  e.waitUntil(self.registration.showNotification("slash-rc", { body: GUEST ? "Someone shared a session with you." : "A session needs your attention.", icon: "/icon-192.png", badge: "/badge.png", tag: ROOM ? `slash-rc-${ROOM}` : "slash-rc", renotify: true }));
});
// Opens the app at what has waited longest. It reconnects and catches up before anything can be answered, and finds out by itself what
// that is: the notification doesn't know.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((all) => {
    const open = all.find((c) => new URL(c.url).origin === location.origin);
    if (!open) return self.clients.openWindow(`/#/${NEXT}`);
    open.postMessage(NEXT);
    return open.focus();
  }));
});
