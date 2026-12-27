// The bridge: one per user, started on demand by /slash-rc.
//
// It puts the parts together: the rules and sessions (core.mjs), the hooks' private socket (localapi.mjs) and the
// transports that carry a phone's requests, over the home network (lan.mjs) and, only when it is asked for, through
// Slash-RC Cloud (cloud/) or a chat app (chat/).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Devices, Pairing } from "./auth.mjs";
import { Chats } from "./chat/index.mjs";
import { Cloud } from "./cloud/cloud.mjs";
import { Core } from "./core.mjs";
import { describe } from "./http.mjs";
import { createLanServer } from "./lan.mjs";
import { alive, launch } from "./local.mjs";
import { createLocalServer } from "./localapi.mjs";
import { preferredHost } from "./net.mjs";
import { PairPage } from "./pairpage.mjs";
import { P, ensureHome, installed, loadConfig, writeLauncher } from "./paths.mjs";
import { Push } from "./push.mjs";

const VERSION = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8")).version;
const log = (...a) => console.log(new Date().toISOString(), ...a);

ensureHome();
const config = loadConfig();
const computer = os.hostname().split(".")[0].slice(0, 60);
const cloud = new Cloud({ config, version: VERSION, computer, page: new PairPage("pair-cloud.html"), log });
const chats = new Chats({ config, computer, log });
const devices = { lan: new Devices(), ...(cloud.configured ? { cloud: cloud.devices } : {}), ...chats.devices };
const push = new Push({ config, log });
const pairing = new Pairing(config.pairCodeMinutes);
const page = new PairPage("pair.html");
const core = new Core({ config, version: VERSION, computer, log, devices, push });

// A new pairing code for the home network.
function pairLan() {
  const { pid, key, expires } = pairing.create();
  const appUrl = `http://${preferredHost().address}:${config.port}/`;
  const pairUrl = `${appUrl}#p=${pid}.${key}`;
  const shown = page.write({
    url: pairUrl, expires, title: "Pair your phone with slash-rc",
    lead: "Scan this with your phone's camera, on the same Wi-Fi as this computer. On an iPhone, add it to your Home Screen when it asks, then open it from there.",
    after: "It holds the key that encrypts everything between this computer and your phone, so don't share it.",
  });
  log("pairing code issued");
  return { ...shown, appUrl, pairUrl, expires, open: () => !!pairing.key(pid) };
}

let ready;
const lan = createLanServer({ core, config, devices: devices.lan, pairing, version: VERSION, log, onPaired: () => { if (!pairing.active) page.remove(); }, ready: new Promise((r) => { ready = r; }) });
const local = createLocalServer({ core, config, version: VERSION, devices, pairLan, cloud, chats, onShutdown: shutdown });

function shutdown() {
  core.saveAll();
  chats.stop();
  for (const c of core.conns.values()) c.close();
  cloud.stop();
  fs.rmSync(P.sock, { force: true });
  fs.rmSync(P.pid, { force: true });
  process.exit(0);
}
process.on("unhandledRejection", (e) => log("error:", describe(e)));

// Whoever takes slash-rc out expects that to be all, so this ends by itself then. Not at once: an update can take the files away for a
// moment. And as long as they are only marked, what is shared goes on: a session that is open still has its hooks.
const TAKEN_OUT = "slash-rc was taken off this computer";
let without = 0;
function stay() {
  const is = installed();
  without = is === "gone" || (is === "marked" && !core.sessions.size) ? without + 1 : 0;
  if (without !== 10) return;
  log(TAKEN_OUT);
  for (const sid of [...core.sessions.keys()]) core.turnOff(sid, { why: TAKEN_OUT });
  setTimeout(shutdown, 10e3); // a chat app has to hear of it, too
}

// There is one at a time. Whoever gets the port is it, and only then touches what is there for one: the socket, the sessions'
// files, the bot and the relay. A second one leaves everything as it is.
lan.on("error", (e) => {
  log(`can't listen on port ${config.port}: ${e.code || "error"}. ${e.code === "EADDRINUSE" ? "Another slash-rc may be running, or another program uses it. " : ""}Set "port" in ${P.config}.`);
  process.exit(1);
});
await new Promise((r) => { lan.listen(config.port, config.bind, r); });
if (await alive()) {
  log("another slash-rc is running already, on another port");
  process.exit(1);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
// Whoever counts on this is somewhere else, so another one takes over. Not when this one had only just started: that wouldn't end.
process.on("uncaughtException", (e) => {
  log("stopped by an error:", describe(e));
  try {
    core.saveAll();
    if (process.uptime() > 60) launch();
  } finally {
    process.exit(1);
  }
});

writeLauncher();
push.keepOnly(Object.values(devices).flatMap((d) => d.all.map((x) => x.id)));
await core.restore();
cloud.use(core);
await chats.use(core);
setInterval(() => { core.sweep(); stay(); }, 30e3).unref();

fs.rmSync(P.sock, { force: true });
local.on("error", (e) => { log(`can't open the local socket ${P.sock}: ${e.code || "error"}`); process.exit(1); });
local.listen(P.sock, () => fs.chmodSync(P.sock, 0o600));
fs.writeFileSync(P.pid, String(process.pid), { mode: 0o600 });
ready();
log(`slash-rc ${VERSION} listening: http ${config.bind}:${config.port}, local ${P.sock}`);
