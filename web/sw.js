// slash-rc's service worker: keeps the app's own files so it opens instantly and says so plainly when the
// computer can't be reached. The network comes first, so an update on the computer shows on the next open.
// Nothing under /api/ is ever cached. Browsers run a service worker only on a secure origin (localhost, say), so on
// the LAN over plain HTTP it isn't used at all.
const CACHE = "slash-rc-v2";
const SHELL = ["/", "/app.js", "/markdown.js", "/seal.js", "/vendor/marked.js", "/vendor/noble-ciphers/chacha.js", "/vendor/noble-ciphers/_arx.js", "/vendor/noble-ciphers/_poly1305.js", "/vendor/noble-ciphers/utils.js", "/app.css", "/manifest.webmanifest", "/icon.svg", "/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  const key = SHELL.includes(url.pathname) ? url.pathname : e.request.mode === "navigate" ? "/" : null;
  if (!key) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
      return res;
    }).catch(() => caches.match(key).then((hit) => hit || Response.error())),
  );
});
