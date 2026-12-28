// The hub's settings, from its environment. Anything malformed stops it at the start, with the reason. hub/README.md lists them.
import fs from "node:fs";
import path from "node:path";
import { hosted } from "../../lib/chat/gchat.mjs";
import { hubAt } from "../../lib/chat/hub.mjs";
import { available, chatIds } from "../../lib/chat/words.mjs";
import { proxyList } from "../../relay/src/limits.mjs";

export const LIMITS = {
  CONNECTIONS: 900, // open at once, in all. A computer has two for a moment, when one is replaced. Cloud Run takes 1000
  UNKNOWN: 300, // of those, that haven't said yet who they are
  STRANGERS: 100, // … and that aren't linked, or not yet
  COMPUTERS_PER_PERSON: 10,
  WRONG_NUMBERS: 30, // in ten minutes, in all: nobody gets through a million that way
  WRONG_NUMBERS_PER_ADDRESS: 9,
  CALLS_PER_SEC: 4, // that one computer may ask for, and a person with several of them twice that
  CALLS_AT_ONCE: 40, // under way for one person
  FILE_MB: 8, // files in one message, together. What is larger stays on its computer, and the chat says so. 0 for none at all
  FILES_MB: 24, // of those in the hub's memory at one moment. One person can have half of it
  FILE_KB_PER_SEC: 192, // of those from one computer, once it has sent 3 MB as fast as it could
};

// Where the accounts of the company's bots are: a file for each, from `account`.
export const accountsIn = (env) => env.HUB_ACCOUNTS || path.join(env.HUB_STATE || ".", "accounts");

export function readConfig(env = process.env) {
  const bad = [];
  const number = (name, fallback, min = 1, max = 1e6) => {
    if (env[name] === undefined || env[name] === "") return fallback;
    const n = Number(env[name]);
    if (!Number.isSafeInteger(n) || n < min || n > max) bad.push(`${name} has to be a whole number from ${min} to ${max}`);
    return n;
  };
  const address = hubAt(env.HUB_URL), folder = env.HUB_STATE || "", people = String(env.HUB_PEOPLE || "").toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (!address) bad.push("HUB_URL has to be the address people reach this hub at, as in https://hub.example.org");
  if (!folder || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) bad.push("HUB_STATE has to be a folder that is there and stays, for the hub's secret and the linked computers");

  // On Google Cloud, Google Chat needs nothing but its project's name.
  const apps = {}, accounts = accountsIn(env);
  for (const f of fs.existsSync(accounts) ? fs.readdirSync(accounts).filter((name) => name.endsWith(".json")) : []) {
    const id = f.slice(0, -5);
    if (!available(id)) { bad.push(`${path.join(accounts, f)} isn't named after a chat app this version has`); continue; }
    try { apps[id] = JSON.parse(fs.readFileSync(path.join(accounts, f), "utf8")); } catch { bad.push(`${path.join(accounts, f)} can't be read`); }
  }
  if (env.GCHAT_PROJECT) {
    const domains = String(env.GCHAT_DOMAINS || "").toLowerCase().split(/[\s,]+/).filter(Boolean);
    if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(env.GCHAT_PROJECT)) bad.push("GCHAT_PROJECT has to be the id of the bot's Google Cloud project");
    if (!domains.length || domains.some((d) => !/^(?=.*\.)[a-z0-9.-]+$/.test(d) || /^g(?:oogle)?mail\.com$/.test(d))) bad.push("GCHAT_DOMAINS has to be your organization's domain, or several with commas, as in example.org");
    apps.gchat = hosted({ project: env.GCHAT_PROJECT, name: env.GCHAT_NAME || "slash-rc", domains });
  }
  // The other apps know who belongs to the company. In Telegram anybody can write to any bot.
  if (apps.telegram && !people.length) bad.push("HUB_PEOPLE has to say who may link a computer in Telegram, as in @ada,@bob");
  if (people.some((p) => !/^(?:\*?@|[^\s@*]+@)[^\s@*]+$/.test(p))) bad.push("HUB_PEOPLE has to be addresses as the chat app has them, with commas: ada@example.org, @ada, or *@example.org for everybody there");
  if (!Object.keys(apps).length && !bad.length) bad.push(`there's no bot. "account <app>" makes ${path.join(accounts, "<app>.json")} (${chatIds().join(", ")}). For Google Chat, on Google Cloud, set GCHAT_PROJECT and GCHAT_DOMAINS instead`);

  let proxies = null;
  try { proxies = proxyList(env.TRUSTED_PROXIES); } catch (e) { bad.push(e.message); }
  const limits = Object.fromEntries(Object.entries(LIMITS).map(([k, v]) => [k, number(`LIMIT_${k}`, v, k === "FILE_MB" ? 0 : 1)]));
  const config = {
    address, folder, apps, people, limits, proxies, header: (env.CLIENT_IP_HEADER || "").trim().toLowerCase(), cloudRun: !!(env.K_SERVICE || env.CLOUD_RUN_INSTANCE),
    bind: env.BIND || "0.0.0.0", port: number("PORT", 8080, 0, 65535), renewMs: number("RENEW_MINUTES", 50, 1, 1440) * 60e3,
  };
  if (bad.length) throw new Error(bad.join("; "));
  return config;
}
