// Notifications on this phone while the app is closed (Web Push). The computer sends them itself, straight to the browser
// maker's push service, always with the same words and never with anything about your work. Asked for only by a tap.
//
// A browser has one subscription for each registration of a worker, and one is good for one computer's key. The first computer's comes over the worker that also
// keeps the app's files, as ever, and each further one has a registration of its own (sw.js). place: where this browser keeps the pairing, see computer.js.
import { fromB64u, toB64u } from "./encode.js";

// Where the hosted app's policy lets scripts come only from places named in advance (Trusted Types), this is one.
const FILES = { own: "/sw.js", guest: "/sw.js?guest" }; // the same file, which has other words for somebody who watches the sessions of another person
const policy = globalThis.trustedTypes?.createPolicy("slash-rc-worker", { createScriptURL: (which) => FILES[which] || FILES.own });
const worker = (guest = false) => { const which = guest ? "guest" : "own"; return policy ? policy.createScriptURL(which) : FILES[which]; };

export const iPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const scopeOf = (place) => (place ? `/c/${place}/` : "/");
const placeOf = (reg) => /^\/c\/([A-Za-z0-9_-]{22})\/$/.exec(new URL(reg.scope).pathname)?.[1] || "";

// The worker keeps the app's files. onNew(): a new release has just taken the place of the one this page runs, which can happen
// in an app that stays open for days: it looks for one whenever it comes to the front, once an hour at most. onNext(place): a notification
// from that computer was tapped.
export async function registerWorker({ onNew = () => {}, onNext = () => {} } = {}) {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.addEventListener("message", ({ data }) => { if (/^next(\/|$)/.test(data)) onNext(data.slice(5)); });
  const had = navigator.serviceWorker.controller;
  if (had) navigator.serviceWorker.addEventListener("controllerchange", onNew, { once: true });
  const reg = await navigator.serviceWorker.register(worker()).catch(() => null);
  let looked = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || Date.now() - looked < 3600e3) return;
    looked = Date.now();
    reg?.update().catch(() => {});
  });
}

// Whether that registration runs the worker with the right words. One that was made when the phone was let in as something else doesn't, and a computer where it is a
// guest could ring in the words of one's own.
const fits = (reg, guest) => { const { scriptURL } = reg.installing || reg.waiting || reg.active || {}; return !!scriptURL && new URL(scriptURL).search === (guest ? "?guest" : ""); };

// The registrations of further computers: those of `places`, [{ place, guest }], get the worker of this release, since nobody ever opens a page there, and the others end.
export async function tidy(places) {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  for (const reg of await navigator.serviceWorker.getRegistrations().catch(() => [])) {
    const place = placeOf(reg), one = place && places.find((x) => x.place === place);
    if (one) (fits(reg, one.guest) ? reg.update() : navigator.serviceWorker.register(worker(one.guest), { scope: scopeOf(place) })).catch(() => {});
    else if (place) dropSubscription(place);
  }
}

// The registration of that computer, or null. A browser that is asked for an address gives the one for the whole site if there is none of its own.
async function registration(place) {
  const reg = await navigator.serviceWorker.getRegistration(scopeOf(place));
  return reg && placeOf(reg) === place ? reg : null;
}

// The same, made if need be. It takes a subscription only once its worker is there.
async function registered(place, guest) {
  if (!place) return navigator.serviceWorker.ready;
  const had = await registration(place), reg = had && fits(had, guest) ? had : await navigator.serviceWorker.register(worker(guest), { scope: scopeOf(place) }), coming = reg.installing || reg.waiting;
  if (coming) {
    await new Promise((yes, no) => {
      const look = () => { if (/^activat/.test(coming.state)) yes(); else if (coming.state === "redundant") no(new Error("the browser didn't keep the worker")); };
      coming.addEventListener("statechange", look);
      look();
    });
  }
  return reg;
}

async function subscription(place) {
  return (await (await registration(place))?.pushManager.getSubscription()) || null;
}

// "insecure" | "homescreen" | "unsupported" | "denied" | "unavailable" | "off" | "on"
export async function state({ link, place }) {
  if (!window.isSecureContext) return "insecure";
  if (!supported()) return iPhone() && navigator.standalone === false ? "homescreen" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  const known = await link.request("GET", "/api/push").catch(() => null);
  if (!known?.key) return "unavailable";
  const sub = await subscription(place);
  return sub && known.on && Notification.permission === "granted" ? "on" : "off";
}

// The subscription for a computer's key.
async function subscribed(place, key, guest) {
  const { pushManager } = await registered(place, guest), had = await pushManager.getSubscription();
  if (had && toB64u(new Uint8Array(had.options.applicationServerKey || [])) === key) return had;
  await had?.unsubscribe(); // one made for another computer's key can't be used by this one
  return pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) });
}

// Has to run straight from the tap: browsers refuse to ask otherwise. A browser that doesn't do it for one more computer says so with "refused", and those that
// it does it for go on.
export async function turnOn({ link, place, guest }) {
  const answer = await Notification.requestPermission();
  if (answer !== "granted") return answer === "denied" ? "denied" : "off";
  const { key } = await link.request("GET", "/api/push");
  const sub = await subscribed(place, key, guest).catch(async (e) => {
    if (!place) throw e;
    await dropSubscription(place);
  });
  if (!sub) return "refused";
  try {
    await link.request("POST", "/api/push", { endpoint: sub.endpoint });
  } catch (e) {
    await sub.unsubscribe().catch(() => {});
    throw e;
  }
  return "on";
}

export async function turnOff({ link, place }) {
  await link.request("DELETE", "/api/push", {}).catch(() => {});
  await dropSubscription(place);
  return "off";
}

// Ends this browser's subscription without the computer's help, as when the phone was unpaired.
export async function dropSubscription(place) {
  if (!supported() || !window.isSecureContext) return;
  try { await (await subscription(place))?.unsubscribe(); } catch { /* already gone */ }
  if (place) await registration(place).then((reg) => reg?.unregister()).catch(() => {});
}
