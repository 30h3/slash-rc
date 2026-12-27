// Notifications on this phone while the app is closed (Web Push). The computer sends them itself, straight to the browser
// maker's push service, always with the same words and never with anything about your work. Asked for only by a tap.
import { fromB64u, toB64u } from "./encode.js";

// Where the hosted app's policy lets scripts come only from places named in advance (Trusted Types), this is one.
const WORKER = globalThis.trustedTypes?.createPolicy("slash-rc-worker", { createScriptURL: () => "/sw.js" }).createScriptURL("") || "/sw.js";

export const iPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

// The worker keeps the app's files. onNew(): a new release has just taken the place of the one this page runs, which can happen
// in an app that stays open for days: it looks for one whenever it comes to the front, once an hour at most. onNext(): a notification
// was tapped.
export async function registerWorker({ onNew = () => {}, onNext = () => {} } = {}) {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.addEventListener("message", (e) => e.data === "next" && onNext());
  const had = navigator.serviceWorker.controller;
  if (had) navigator.serviceWorker.addEventListener("controllerchange", onNew, { once: true });
  const reg = await navigator.serviceWorker.register(WORKER).catch(() => null);
  let looked = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || Date.now() - looked < 3600e3) return;
    looked = Date.now();
    reg?.update().catch(() => {});
  });
}

async function subscription() {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) || null;
}

// "insecure" | "homescreen" | "unsupported" | "denied" | "unavailable" | "off" | "on"
export async function state(link) {
  if (!window.isSecureContext) return "insecure";
  if (!supported()) return iPhone() && navigator.standalone === false ? "homescreen" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  const known = await link.request("GET", "/api/push").catch(() => null);
  if (!known?.key) return "unavailable";
  const sub = await subscription();
  return sub && known.on && Notification.permission === "granted" ? "on" : "off";
}

// Has to run straight from the tap: browsers refuse to ask otherwise.
export async function turnOn(link) {
  const answer = await Notification.requestPermission();
  if (answer !== "granted") return answer === "denied" ? "denied" : "off";
  const { key } = await link.request("GET", "/api/push");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // One made for another computer's key can't be used by this one.
  if (sub && toB64u(new Uint8Array(sub.options.applicationServerKey || [])) !== key) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) });
  try {
    await link.request("POST", "/api/push", { endpoint: sub.endpoint });
  } catch (e) {
    await sub.unsubscribe().catch(() => {});
    throw e;
  }
  return "on";
}

export async function turnOff(link) {
  await link?.request("DELETE", "/api/push", {}).catch(() => {});
  await dropSubscription();
  return "off";
}

// Ends this browser's subscription without the computer's help, as when the phone was unpaired.
export async function dropSubscription() {
  if (!supported() || !window.isSecureContext) return;
  try { await (await subscription())?.unsubscribe(); } catch { /* already gone */ }
}
